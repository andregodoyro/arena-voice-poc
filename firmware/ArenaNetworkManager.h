#pragma once

#include <Arduino.h>
#include <WiFi.h>
#include <ESPmDNS.h>
#include "LedController.h"

// =============================================================================
// ARENA VOICE — ARENA NETWORK MANAGER (FW-01 / ADR-028 / ADR-029)
// Máquina de Estados de Rede, Resolução mDNS (arena-voice.local / _arena-voice._tcp) e Fallback IP
// Renomeada para ArenaNetworkManager para compatibilidade com ESP32 Core 3.x (que define NetworkManager em Network.h).
// =============================================================================

enum DeviceNetworkState {
    NET_BOOTING,
    NET_WIFI_CONNECTING,
    NET_SERVER_DISCOVERING,
    NET_REGISTERING,
    NET_READY,
    NET_AUTH_ERROR,
    NET_OFFLINE
};

class ArenaNetworkManager {
private:
    IPAddress _resolvedIP;
    bool _isMdnsResolved;
    bool _isFallbackActive;
    uint16_t _backendPort;
    String _backendPath;
    DeviceNetworkState _state;

public:
    ArenaNetworkManager()
        : _isMdnsResolved(false),
          _isFallbackActive(false),
          _backendPort(5000),
          _backendPath("/api/chair-press"),
          _state(NET_BOOTING) {}

    void init(uint16_t port, const char* path) {
        _backendPort = port;
        _backendPath = path;
        _state = NET_BOOTING;
    }

    DeviceNetworkState getState() const { return _state; }

    void setState(DeviceNetworkState newState) {
        if (_state != newState) {
            _state = newState;
            Serial.print("[STATE] Dispositivo -> ");
            Serial.println(getStateName());
        }
    }

    const char* getStateName() const {
        switch (_state) {
            case NET_BOOTING: return "BOOTING";
            case NET_WIFI_CONNECTING: return "WIFI_CONNECTING";
            case NET_SERVER_DISCOVERING: return "SERVER_DISCOVERING";
            case NET_REGISTERING: return "REGISTERING";
            case NET_READY: return "READY";
            case NET_AUTH_ERROR: return "AUTH_ERROR";
            case NET_OFFLINE: return "OFFLINE";
            default: return "UNKNOWN";
        }
    }

    bool connectWiFi(const char* ssid, const char* password, LedController &led) {
        if (WiFi.status() == WL_CONNECTED) {
            return true;
        }

        setState(NET_WIFI_CONNECTING);
        Serial.println();
        Serial.println("=============================================================");
        Serial.print("[WIFI] Conectando ao SSID: ");
        Serial.println(ssid);

        WiFi.mode(WIFI_STA);
        WiFi.setAutoReconnect(true);
        WiFi.begin(ssid, password);

        led.triggerSearching();

        int tentativas = 0;
        const int maxTentativas = 40; // 40 * 250ms = 10 segundos limite no boot

        while (WiFi.status() != WL_CONNECTED && tentativas < maxTentativas) {
            delay(250);
            led.update();
            Serial.print(".");
            tentativas++;
        }
        Serial.println();

        if (WiFi.status() == WL_CONNECTED) {
            led.triggerOff();
            Serial.println(">>> [WIFI] CONECTADO COM SUCESSO!");
            Serial.print(">>> [WIFI] IP do ESP32: ");
            Serial.println(WiFi.localIP());
            Serial.print(">>> [WIFI] Gateway:    ");
            Serial.println(WiFi.gatewayIP());
            Serial.print(">>> [WIFI] Sinal RSSI: ");
            Serial.print(WiFi.RSSI());
            Serial.println(" dBm");
            return true;
        } else {
            led.triggerError();
            setState(NET_OFFLINE);
            Serial.println(">>> [WIFI] FALHA: Nao foi possivel conectar a rede dentro do tempo limite.");
            Serial.println("    O dispositivo continuara tentando reconectar em segundo plano.");
            return false;
        }
    }

    bool resolveBackendHost(const char* targetHost, const char* fallbackIpStr, uint32_t timeoutMs, const char* localHostname = "esp32-chair") {
        if (WiFi.status() != WL_CONNECTED) {
            setState(NET_OFFLINE);
            Serial.println("[MDNS] Wi-Fi desconectado. Impossivel resolver host.");
            return false;
        }

        setState(NET_SERVER_DISCOVERING);
        Serial.println("-------------------------------------------------------------");
        Serial.print("[MDNS] Inicializando responder local como '");
        Serial.print(localHostname);
        Serial.println(".local'...");

        if (!MDNS.begin(localHostname)) {
            Serial.println("[MDNS] Erro ao inicializar responder mDNS local.");
        }

        // Prioridade 1: Consulta mDNS direta (arena-voice.local)
        Serial.print("[MDNS] Consultando host '");
        Serial.print(targetHost);
        Serial.println(".local'...");
        IPAddress hostIP = MDNS.queryHost(targetHost, timeoutMs);

        if (hostIP != INADDR_NONE && hostIP.toString() != "0.0.0.0") {
            _resolvedIP = hostIP;
            _isMdnsResolved = true;
            _isFallbackActive = false;
            Serial.print(">>> [MDNS] Host '");
            Serial.print(targetHost);
            Serial.print(".local' resolvido para: ");
            Serial.println(_resolvedIP);
            return true;
        }

        // Prioridade 2: Descoberta DNS-SD pelo servico _arena-voice._tcp
        Serial.println("[MDNS] Consultando servico '_arena-voice._tcp.local'...");
        int serviceCount = MDNS.queryService("arena-voice", "tcp");
        if (serviceCount > 0) {
            IPAddress svcIP = MDNS.address(0);
            uint16_t svcPort = MDNS.port(0);
            if (svcIP != INADDR_NONE && svcIP.toString() != "0.0.0.0") {
                _resolvedIP = svcIP;
                if (svcPort > 0) _backendPort = svcPort;
                _isMdnsResolved = true;
                _isFallbackActive = false;
                Serial.print(">>> [MDNS] Servico '_arena-voice._tcp' descoberto em: ");
                Serial.print(_resolvedIP);
                Serial.print(":");
                Serial.println(_backendPort);
                return true;
            }
        }

        // Prioridade 3: Fallback de Contingência Determinística (ADR-028 / ADR-029)
        Serial.print("[MDNS] Timeout de ");
        Serial.print(timeoutMs);
        Serial.println("ms excedido sem resposta multicast.");
        Serial.print(">>> [FALLBACK] Chaveando para IP fixo de contingencia: ");
        Serial.println(fallbackIpStr);

        if (_resolvedIP.fromString(fallbackIpStr)) {
            _isMdnsResolved = false;
            _isFallbackActive = true;
            return true;
        }

        setState(NET_OFFLINE);
        Serial.println("[ERROR] O IP de contingencia fornecido e invalido.");
        return false;
    }

    void invalidateCache(const char* targetHost, const char* fallbackIpStr, uint32_t timeoutMs, const char* localHostname = "esp32-chair") {
        Serial.println("[NETWORK] Invalidando cache de IP do backend devido a falhas consecutivas...");
        _isMdnsResolved = false;
        resolveBackendHost(targetHost, fallbackIpStr, timeoutMs, localHostname);
    }

    String getBackendBaseURL() const {
        return "http://" + _resolvedIP.toString() + ":" + String(_backendPort);
    }

    String getBackendURL() const {
        return getBackendBaseURL() + _backendPath;
    }

    IPAddress getResolvedIP() const {
        return _resolvedIP;
    }

    bool isConnected() const {
        return WiFi.status() == WL_CONNECTED;
    }

    bool isMdnsActive() const {
        return _isMdnsResolved;
    }

    bool isFallbackActive() const {
        return _isFallbackActive;
    }
};
