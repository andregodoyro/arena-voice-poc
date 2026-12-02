import { request } from './apiClient';

/**
 * experienceApi — Endpoints autoritativos de controle de Experiência do Stage (P6).
 */
export const experienceApi = {
  /**
   * Obtém o estado completo da experiência ativa e políticas de exibição do Standby.
   */
  getExperience: () => {
    return request('/api/experience');
  },

  /**
   * Atualiza o modo de controle, experiência ativa, presets, textos ou políticas de transição.
   * @param {Object} payload UpdateExperienceRequestDto
   */
  updateExperience: (payload) => {
    return request('/api/experience', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
  },
};

export default experienceApi;
