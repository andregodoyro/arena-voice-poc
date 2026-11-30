import { request, getBackendUrl } from './apiClient';

/**
 * devicesApi — Cliente REST para o Device Registry & Local Show Mode (ADR-029).
 */
export const devicesApi = {
  getDevices: () => request('/api/devices'),
  getStatus: async () => {
    const baseUrl = getBackendUrl().replace(/\/+$/, '');
    const res = await fetch(`${baseUrl}/api/devices/status`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.json();
  },
};

export default devicesApi;
