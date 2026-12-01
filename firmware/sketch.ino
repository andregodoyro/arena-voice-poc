/*
  =============================================================================
  ARENA VOICE — FIRMWARE v0.6.0 (Local Show Mode / ADR-028 + ADR-029)
  Subsistema de Hardware Oficial da Banca de Jurados (Cadeiras #1 a #5)
  =============================================================================

  Conformidade Arquitetural:
  - ADR-001 (Backend Authoritative)
  - ADR-013 (Authoritative Timers & Voting Lockout)
  - ADR-015 (Decoupled Judge Identity)
  - ADR-016 (Offline-First Persistence Strategy)
  - ADR-028 (Firmware Architecture & Hardware Integration Strategy)
  - ADR-029 (Local Show Mode & ESP32 Device Registry)

  Conexão de Hardware (ESP32 DevKit C V4):
  - GPIO 18 -> Botão Arcade Industrial (Terminal NO)
  - GND     -> Botão Arcade Industrial (Terminal COM)
  - GPIO 2  -> LED Azul de Feedback IHM (Embutido)

  Transmissão:
  - Prioridade 1: mDNS "arena-voice.local" (UDP 5353)
  - Prioridade 2: DNS-SD "_arena-voice._tcp.local"
  - Prioridade 3: Fallback determinístico para BACKEND_FALLBACK_IP
  - Auth: Header HTTP "X-Device-Key" (DEVICE_API_KEY)
  - Handshake: POST /api/devices/initialize -> Estado READY
  - Heartbeat: POST /api/devices/heartbeat a cada 10s
  - Voto: POST /api/chair-press (Fail-Fast <= 1.000 ms)
  =============================================================================
*/

#include <Arduino.h>
#include "config.h"
#include "DeviceIdentity.h"
#include "LedController.h"
#include "ArenaNetworkManager.h"
#include "ButtonController.h"
#include "HttpTransport.h"
#include "Telemetry.h"
#include "HandshakeManager.h"
#include "HeartbeatManager.h"

// -----------------------------------------------------------------------------
// INSTÂNCIAS DOS CONTROLADORES MODULARES
// -----------------------------------------------------------------------------
DeviceIdentity      identity;
LedController       led;
ArenaNetworkManager network;
ButtonController    button;
HttpTransport       transport;
TelemetryManager    telemetry;
HandshakeManager    handshake;
HeartbeatManager    heartbeat;

String backendBaseUrl;
bool wasWifiDisconnected = false;

// =============================================================================
// SETUP (INICIALIZAÇÃO DO MICROCONTROLADOR)
// =============================================================================
void setup() {
    Serial.begin(SERIAL_BAUD_RATE);
    delay(500);

    Serial.println();
    Serial.println("=============================================================");
    Serial.println("   ARENA VOICE — FIRMWARE v0.6.0 (LOCAL SHOW MODE)          ");
    Serial.println("   Subsistema de Hardware Oficial da Banca de Jurados        ");
    Serial.println("=============================================================");

    // 1. Inicialização dos Periféricos de Hardware
    led.init(LED_PIN);
    button.init(BUTTON_PIN, DEBOUNCE_MS, LOCKOUT_MS);
    transport.init(HTTP_TIMEOUT_MS);

    Serial.print("[HARDWARE] Botao Arcade configurado no pino GPIO ");
    Serial.print(BUTTON_PIN);
    Serial.println(" com pull-up interno.");
    Serial.print("[HARDWARE] LED de status configurado no pino GPIO ");
    Serial.println(LED_PIN);

    // 2. Inicialização da Identidade Estruturada do Dispositivo
    initDeviceIdentity(identity, CHAIR_ID, FIRMWARE_VERSION, HARDWARE_REVISION);

    // 2.1 Validação explícita de configuração local (sem expor secrets)
    if (HttpTransport::isPlaceholderOrEmpty(WIFI_SSID, "YOUR_WIFI_SSID")) {
        Serial.println("[CONFIG][AVISO] WIFI_SSID esta usando placeholder padrao. Defina em config_secrets.h.");
    }
    bool deviceKeyValid = transport.hasConfiguredDeviceApiKey();
    if (!deviceKeyValid) {
        Serial.println("[CONFIG][ERRO] DEVICE_API_KEY ausente ou usando placeholder em config_secrets.h.");
        Serial.println("               Copie config_secrets.h.example -> config_secrets.h e defina ARENA_DEVICE_API_KEY.");
        network.setState(NET_AUTH_ERROR);
        led.triggerError();
    }

    // 3. Conexão à Rede Wi-Fi Local (2.4 GHz)
    network.init(BACKEND_PORT, BACKEND_PATH);
    bool wifiOk = network.connectWiFi(WIFI_SSID, WIFI_PASSWORD, led);

    if (wifiOk) {
        // 4. Resolução de Endereço do Servidor (mDNS / DNS-SD com Fallback)
        bool hostResolved = network.resolveBackendHost(MDNS_TARGET_HOST, BACKEND_FALLBACK_IP, MDNS_TIMEOUT_MS, identity.deviceTag);
        if (hostResolved) {
            backendBaseUrl = network.getBackendBaseURL();
            if (!deviceKeyValid) {
                network.setState(NET_AUTH_ERROR);
                led.triggerError();
                Serial.println("[AUTH] Handshake bloqueado: configure DEVICE_API_KEY antes de operar.");
            } else {
                network.setState(NET_REGISTERING);

                // 5. Handshake com Device Registry (ADR-029)
                bool handshakeOk = handshake.performHandshake(backendBaseUrl, identity, transport);
                if (handshakeOk) {
                    network.setState(NET_READY);
                    heartbeat.enable();
                    Serial.println("[HANDSHAKE] Device Registry ativo. Heartbeat habilitado.");
                } else if (handshake.isAuthRejected()) {
                    network.setState(NET_AUTH_ERROR);
                    led.triggerError();
                } else {
                    network.setState(NET_OFFLINE);
                    Serial.println("[HANDSHAKE] Backend indisponivel no boot. Tentara registrar ao recuperar link.");
                }
            }
        }
    } else {
        wasWifiDisconnected = true;
    }

    Serial.println("-------------------------------------------------------------");
    Serial.print("[IDENTITY] Cadeira Atribuida: #");
    Serial.println(identity.chairId);
    Serial.print("[IDENTITY] Tag do Dispositivo: ");
    Serial.println(identity.deviceTag);
    Serial.print("[IDENTITY] Firmware:           ");
    Serial.println(identity.firmwareVersion);
    Serial.print("[IDENTITY] MAC Address:        ");
    Serial.println(identity.macAddress);
    Serial.print("[NETWORK]  Estado Inicial:     ");
    Serial.println(network.getStateName());
    Serial.print("[NETWORK]  Backend Alvo:       ");
    Serial.println(network.getBackendURL());
    Serial.println("=============================================================");
    Serial.println(">>> ARENA VOICE INICIALIZADO.");
    Serial.println();

    // 6. Inicialização de Telemetria (Stubs para Fase 7)
    telemetry.init();
}

// =============================================================================
// LOOP PRINCIPAL (100% NÃO-BLOQUEANTE)
// =============================================================================
void loop() {
    // 1. Atualização Contínua da IHM de LED
    led.update();

    // 2. Monitoramento de Reconexão Wi-Fi e Recuperação de Handshake
    if (!network.isConnected()) {
        if (!wasWifiDisconnected) {
            wasWifiDisconnected = true;
            heartbeat.disable();
            handshake.reset();
            network.setState(NET_OFFLINE);
            Serial.println("[WIFI] Conexao perdida. Aguardando reconexao automatica...");
        }
        led.triggerSearching();
        delay(10);
        return;
    }

    if (wasWifiDisconnected || (!handshake.isReady() && !handshake.isAuthRejected() && network.getState() != NET_READY && network.getState() != NET_AUTH_ERROR)) {
        wasWifiDisconnected = false;
        if (!transport.hasConfiguredDeviceApiKey()) {
            network.setState(NET_AUTH_ERROR);
            led.triggerError();
        } else if (network.resolveBackendHost(MDNS_TARGET_HOST, BACKEND_FALLBACK_IP, MDNS_TIMEOUT_MS, identity.deviceTag)) {
            backendBaseUrl = network.getBackendBaseURL();
            network.setState(NET_REGISTERING);
            if (handshake.performHandshake(backendBaseUrl, identity, transport)) {
                network.setState(NET_READY);
                heartbeat.enable();
                led.triggerOff();
            } else if (handshake.isAuthRejected()) {
                network.setState(NET_AUTH_ERROR);
                led.triggerError();
            }
        }
    }

    // 3. Bloqueio de envio de voto se dispositivo não completou Handshake (READY)
    if (button.pollButtonPress()) {
        if (network.getState() != NET_READY) {
            Serial.print("[VOTE] Botao acionado, mas dispositivo nao esta READY (estado atual: ");
            Serial.print(network.getStateName());
            Serial.println("). Acionamento ignorado.");
            led.triggerError();
            return;
        }

        Serial.println();
        Serial.println("-------------------------------------------------------------");
        Serial.print("[VOTE] Botao fisico pressionado — Cadeira #");
        Serial.println(identity.chairId);

        String payload = buildChairPayload(identity);
        String targetUrl = network.getBackendURL();

        TransportStatus status = transport.sendChairPress(targetUrl, payload, led);

        if (status == STATUS_SUCCESS_200) {
            button.markTriggerSuccess();
        } else if (status == STATUS_LOCKOUT_409) {
            Serial.println("[VOTE] Voto bloqueado pelas regras de negocio do evento.");
        } else if (status == STATUS_AUTH_FAILURE) {
            network.setState(NET_AUTH_ERROR);
            heartbeat.disable();
        } else if (status == STATUS_NETWORK_FAILURE) {
            Serial.println("[NETWORK] Falha de conexao com o backend.");
            if (transport.getConsecutiveFailures() >= 2) {
                network.invalidateCache(MDNS_TARGET_HOST, BACKEND_FALLBACK_IP, MDNS_TIMEOUT_MS, identity.deviceTag);
                backendBaseUrl = network.getBackendBaseURL();
                transport.resetFailures();
            }
        }
    }

    // 4. Heartbeat periódico ao Device Registry (ADR-029)
    if (network.isConnected() && network.getState() == NET_READY) {
        heartbeat.tick(backendBaseUrl, identity, transport);
    }

    // 5. Processamento de Telemetria (Stubs Fase 7)
    telemetry.processTelemetry(identity);

    delay(5);
}
