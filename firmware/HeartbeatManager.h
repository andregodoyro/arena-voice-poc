#pragma once

#include <Arduino.h>
#include <WiFi.h>
#include "config.h"
#include "DeviceIdentity.h"
#include "HttpTransport.h"

// =============================================================================
// ARENA VOICE — HEARTBEAT MANAGER (ADR-029 / Local Show Mode)
// Envia heartbeat periódico ao backend a cada HEARTBEAT_INTERVAL_MS ms.
// Não-bloqueante: usa millis() internamente.
// =============================================================================

#ifndef HEARTBEAT_INTERVAL_MS
#define HEARTBEAT_INTERVAL_MS 10000  // 10 segundos por padrão
#endif

class HeartbeatManager {
private:
    unsigned long _lastHeartbeatMs;
    bool _enabled;
    uint8_t _consecutiveFailures;

public:
    HeartbeatManager() : _lastHeartbeatMs(0), _enabled(false), _consecutiveFailures(0) {}

    void enable() {
        _enabled = true;
        _consecutiveFailures = 0;
        _lastHeartbeatMs = millis();
    }

    void disable() { _enabled = false; }
    bool isEnabled() const { return _enabled; }
    uint8_t getConsecutiveFailures() const { return _consecutiveFailures; }

    // Chama no loop(). Envia heartbeat se intervalo expirou.
    // Retorna true se tentou enviar e obteve sucesso; false caso contrário ou não devido.
    bool tick(const String &backendBaseUrl, const DeviceIdentity &identity, HttpTransport &transport) {
        if (!_enabled) return false;

        unsigned long now = millis();
        if (now - _lastHeartbeatMs < HEARTBEAT_INTERVAL_MS) return false;

        _lastHeartbeatMs = now;

        String url = backendBaseUrl + "/api/devices/heartbeat";
        String payload = "{";
        payload += "\"macAddress\":\"" + String(identity.macAddress) + "\",";
        payload += "\"rssiDbm\":" + String(WiFi.RSSI()) + ",";
        payload += "\"uptimeMs\":" + String(millis());
        payload += "}";

        int code = transport.sendPost(url, payload);

        if (code >= 200 && code <= 299) {
            _consecutiveFailures = 0;
            Serial.print("[HEARTBEAT] OK (");
            Serial.print(code);
            Serial.print(") — RSSI: ");
            Serial.print(WiFi.RSSI());
            Serial.print(" dBm | Uptime: ");
            Serial.print(millis() / 1000);
            Serial.println("s");
            return true;
        } else {
            _consecutiveFailures++;
            Serial.print("[HEARTBEAT] Falha — Codigo: ");
            Serial.println(code);
            return false;
        }
    }
};
