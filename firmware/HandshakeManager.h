#pragma once

#include <Arduino.h>
#include <WiFi.h>
#include "config.h"
#include "DeviceIdentity.h"
#include "HttpTransport.h"

// =============================================================================
// ARENA VOICE — HANDSHAKE MANAGER (ADR-029 / Local Show Mode)
// Realiza o registro inicial do dispositivo no Device Registry do backend.
// =============================================================================

class HandshakeManager {
private:
    bool _isReady;
    bool _authRejected;
    uint8_t _attempts;
    static const uint8_t MAX_HANDSHAKE_ATTEMPTS = 5;

public:
    HandshakeManager() : _isReady(false), _authRejected(false), _attempts(0) {}

    bool isReady() const { return _isReady; }
    bool isAuthRejected() const { return _authRejected; }

    void reset() {
        _isReady = false;
        _authRejected = false;
        _attempts = 0;
    }

    bool performHandshake(const String &backendBaseUrl, const DeviceIdentity &identity, HttpTransport &transport) {
        _attempts = 0;
        _isReady = false;
        _authRejected = false;

        Serial.println();
        Serial.println("-------------------------------------------------------------");
        Serial.println("[HANDSHAKE] Iniciando registro no Device Registry...");

        String url = backendBaseUrl + "/api/devices/initialize";

        String payload = "{";
        payload += "\"chairId\":" + String(identity.chairId) + ",";
        payload += "\"macAddress\":\"" + String(identity.macAddress) + "\",";
        payload += "\"deviceTag\":\"" + String(identity.deviceTag) + "\",";
        payload += "\"firmwareVersion\":\"" + String(identity.firmwareVersion) + "\",";
        payload += "\"hardwareRevision\":\"" + String(identity.hardwareRevision) + "\",";
        payload += "\"rssiDbm\":" + String(WiFi.RSSI()) + ",";
        payload += "\"uptimeMs\":" + String(millis());
        payload += "}";

        while (_attempts < MAX_HANDSHAKE_ATTEMPTS) {
            _attempts++;
            Serial.print("[HANDSHAKE] Tentativa ");
            Serial.print(_attempts);
            Serial.print(" de ");
            Serial.print(MAX_HANDSHAKE_ATTEMPTS);
            Serial.println("...");

            int code = transport.sendPost(url, payload);

            if (code >= 200 && code <= 299) {
                _isReady = true;
                Serial.println(">>> [HANDSHAKE] Dispositivo registrado. Status: READY");
                Serial.println("-------------------------------------------------------------");
                return true;
            } else if (code == 401 || code == 403) {
                _authRejected = true;
                Serial.println(">>> [AUTH] X-Device-Key rejeitada no handshake (401/403). Verifique DEVICE_API_KEY.");
                break;
            } else {
                Serial.print("[HANDSHAKE] Codigo HTTP: ");
                Serial.print(code);
                Serial.println(". Aguardando 2s antes de nova tentativa...");
                delay(2000);
            }
        }

        Serial.println(">>> [HANDSHAKE] Nao foi possivel registrar no Device Registry.");
        Serial.println("-------------------------------------------------------------");
        return false;
    }
};
