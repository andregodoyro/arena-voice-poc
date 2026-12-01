#pragma once

#include <Arduino.h>
#include <HTTPClient.h>
#include <string.h>
#include "config.h"
#include "LedController.h"

// =============================================================================
// ARENA VOICE — HTTP TRANSPORT (FW-01 / ADR-028 / ADR-029)
// Transporte REST Atômico com Autenticação X-Device-Key e Fail-Fast (<= 1.000 ms)
// =============================================================================

enum TransportStatus {
    STATUS_SUCCESS_200,         // Voto computado e persistido no backend
    STATUS_LOCKOUT_409,         // Voto bloqueado pelo backend (VotingOpen ou timer pausado)
    STATUS_BAD_REQUEST_400,     // Payload inválido ou chairId fora de 1..5
    STATUS_SERVER_ERROR_500,    // Falha interna do servidor
    STATUS_AUTH_FAILURE,        // HTTP 401/403 — X-Device-Key ausente ou inválida
    STATUS_NETWORK_FAILURE      // Timeout, conexão recusada ou link down
};

class HttpTransport {
private:
    uint32_t _httpTimeoutMs;
    uint8_t _consecutiveFailures;

public:
    HttpTransport() : _httpTimeoutMs(2000), _consecutiveFailures(0) {}

    void init(uint32_t timeoutMs) {
        _httpTimeoutMs = timeoutMs;
        _consecutiveFailures = 0;
    }

    uint8_t getConsecutiveFailures() const {
        return _consecutiveFailures;
    }

    void resetFailures() {
        _consecutiveFailures = 0;
    }

    static bool isPlaceholderOrEmpty(const char* value, const char* placeholder1, const char* placeholder2 = nullptr) {
        if (value == nullptr || value[0] == '\0') return true;
        if (placeholder1 != nullptr && strcmp(value, placeholder1) == 0) return true;
        if (placeholder2 != nullptr && strcmp(value, placeholder2) == 0) return true;
        return false;
    }

    bool hasConfiguredDeviceApiKey() const {
#ifdef DEVICE_API_KEY
        return !isPlaceholderOrEmpty(DEVICE_API_KEY, "YOUR_DEVICE_API_KEY", "your-device-api-key-here");
#else
        return false;
#endif
    }

    int sendPost(const String &url, const String &payload) {
        if (!hasConfiguredDeviceApiKey()) {
            Serial.println("[AUTH] DEVICE_API_KEY ausente ou placeholder em config_secrets.h. Requisicao bloqueada.");
            return 401;
        }
        HTTPClient http;
        http.begin(url);
        http.addHeader("Content-Type", "application/json");
        http.setTimeout(_httpTimeoutMs);
        http.addHeader("X-Device-Key", DEVICE_API_KEY);
        int code = http.POST(payload);
        http.end();
        return code;
    }

    TransportStatus sendChairPress(const String &url, const String &payload, LedController &led) {
        if (!hasConfiguredDeviceApiKey()) {
            Serial.println(">>> [AUTH FALHA] DEVICE_API_KEY nao configurada (placeholder detectado).");
            Serial.println("    Configure DEVICE_API_KEY em config_secrets.h antes de operar.");
            led.triggerError();
            return STATUS_AUTH_FAILURE;
        }

        unsigned long windowStartTime = millis();
        int attempt = 1;
        const int maxAttempts = MAX_RETRY_ATTEMPTS;
        const unsigned long maxWindowMs = MAX_RETRY_WINDOW_MS; // Janela estrita de 1 segundo

        Serial.println();
        Serial.println("=============================================================");
        Serial.print("[HTTP POST] Disparando evento para: ");
        Serial.println(url);
        Serial.print("[HTTP POST] Payload: ");
        Serial.println(payload);

        led.triggerSolid();

        while (attempt <= maxAttempts) {
            // Verifica se a janela cênica de 1s expirou antes de nova tentativa
            if (millis() - windowStartTime > maxWindowMs) {
                Serial.println(">>> [FAIL-FAST] Janela maxima de 1.000ms expirou. Abortando retries.");
                break;
            }

            Serial.print("[TRANSPORT] Tentativa ");
            Serial.print(attempt);
            Serial.print(" de ");
            Serial.print(maxAttempts);
            Serial.println("...");

            HTTPClient http;
            http.begin(url);
            http.addHeader("Content-Type", "application/json");
#ifdef DEVICE_API_KEY
            http.addHeader("X-Device-Key", DEVICE_API_KEY);
#endif
            http.setTimeout(_httpTimeoutMs);

            unsigned long startPost = millis();
            int httpCode = http.POST(payload);
            unsigned long durationMs = millis() - startPost;

            Serial.print("[TRANSPORT] Codigo de Retorno HTTP: ");
            Serial.print(httpCode);
            Serial.print(" (duracao: ");
            Serial.print(durationMs);
            Serial.println(" ms)");

            // -----------------------------------------------------------------
            // CENÁRIO 1: HTTP 200 OK — Voto Aceito com Sucesso
            // -----------------------------------------------------------------
            if (httpCode >= 200 && httpCode <= 299) {
                String responseBody = http.getString();
                http.end();

                _consecutiveFailures = 0;
                led.triggerSuccess(); // Duplo pisca de confirmação cênica

                Serial.println(">>> [SUCESSO 200 OK] Voto aceito pelo backend!");
                Serial.print(">>> Resposta do Servidor: ");
                Serial.println(responseBody);
                Serial.println("=============================================================");
                return STATUS_SUCCESS_200;
            }

            // -----------------------------------------------------------------
            // CENÁRIO 2: HTTP 409 CONFLICT — Lockout Autoritativo de Negócio
            // -----------------------------------------------------------------
            if (httpCode == 409) {
                String responseBody = http.getString();
                http.end();

                _consecutiveFailures = 0;
                led.triggerOff(); // Apaga o LED (não emite duplo pisca)

                Serial.println(">>> [BLOQUEIO 409 CONFLICT] Voto rejeitado pelo Lockout do Backend.");
                Serial.println("    Motivo: Votacao nao esta aberta (VotingOpen) ou cronometro pausado.");
                Serial.print(">>> Detalhes do Servidor: ");
                Serial.println(responseBody);
                Serial.println("=============================================================");
                return STATUS_LOCKOUT_409;
            }

            // -----------------------------------------------------------------
            // CENÁRIO 3: HTTP 400 Bad Request
            // -----------------------------------------------------------------
            if (httpCode == 400) {
                String responseBody = http.getString();
                http.end();

                _consecutiveFailures = 0;
                led.triggerOff();

                Serial.println(">>> [ERRO 400 BAD REQUEST] Payload malformado ou chairId fora de 1..5.");
                Serial.println(responseBody);
                Serial.println("=============================================================");
                return STATUS_BAD_REQUEST_400;
            }

            // -----------------------------------------------------------------
            // CENÁRIO 4: HTTP 401/403 — Falha de Autenticação X-Device-Key
            // -----------------------------------------------------------------
            if (httpCode == 401 || httpCode == 403) {
                http.end();
                _consecutiveFailures++;
                led.triggerError();

                Serial.println(">>> [AUTH FALHA] X-Device-Key rejeitada pelo backend (401/403).");
                Serial.println("    Verifique DEVICE_API_KEY em config_secrets.h");
                Serial.println("=============================================================");
                return STATUS_AUTH_FAILURE;
            }

            // -----------------------------------------------------------------
            // CENÁRIO 5: Falha de Transporte / Timeout / Servidor Inacessível
            // -----------------------------------------------------------------
            http.end();
            Serial.print(">>> [FALHA DE TRANSPORTE] Erro: ");
            Serial.println(http.errorToString(httpCode));

            attempt++;

            // Se ainda dentro da janela, aguarda backoff curto antes da próxima tentativa
            if (attempt <= maxAttempts && (millis() - windowStartTime + RETRY_BACKOFF_MS <= maxWindowMs)) {
                delay(RETRY_BACKOFF_MS);
            }
        }

        // Falha persistente após esgotar retries dentro da janela de 1s
        _consecutiveFailures++;
        led.triggerError(); // 3 piscas longos de erro de link

        Serial.println(">>> [ERRO DE TRANSPORTE PERSISTENTE] O voto nao pode ser entregue.");
        Serial.println("    O operador da mesa tecnica deve acionar o Bypass Manual (Fase 7A).");
        Serial.println("=============================================================");
        return STATUS_NETWORK_FAILURE;
    }
};
