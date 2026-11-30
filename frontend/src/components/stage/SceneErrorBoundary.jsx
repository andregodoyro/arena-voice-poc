import React from 'react';

/**
 * SceneErrorBoundary — Isola subárvores opcionais da cena 3D (Fase 5E).
 * Garante que qualquer falha no carregamento do GLB, decoder ou WebGL
 * da plateia acione o fallback silencioso sem interromper palco, cadeiras ou votação.
 */
export class SceneErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error) {
    return { hasError: true, error };
  }

  componentDidCatch(error) {
    console.warn('[Phase 5E] Fallback ativado na camada da plateia 3D:', error?.message || error);
  }

  render() {
    if (this.state.hasError) {
      return this.props.fallback ?? null;
    }
    return this.props.children;
  }
}

export default SceneErrorBoundary;
