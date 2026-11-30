/**
 * deviceClient.js — Alias/wrapper compatível para Device Registry API (ADR-029).
 */
import { devicesApi } from '../api/devicesApi';
import { getBackendUrl } from '../api/apiClient';

export async function fetchDevices() {
  return devicesApi.getDevices();
}

export async function fetchShowModeStatus() {
  return devicesApi.getStatus();
}

export { getBackendUrl };
