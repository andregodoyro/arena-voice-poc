import React, { useState } from 'react';
import { User } from 'lucide-react';
import { resolveMediaUrl } from '../utils/mediaResolver';

/**
 * JudgeAvatar — Avatar resiliente e offline-first para jurados.
 *
 * - Resolve URLs locais (/uploads/...) via resolveMediaUrl.
 * - Sem imagem definida (ou se a carga falhar uma vez via onError), renderiza
 *   apenas um container com cor sólida padrão, sem chamadas a serviços externos
 *   e sem loops de re-renderização ou novas requisições de rede.
 */
export function JudgeAvatar({
  avatarUrl,
  name = 'Jurado',
  sizeClass = 'w-10 h-10',
  roundedClass = 'rounded-full',
  borderClass = 'border border-white/10',
  imgExtraClass = '',
  iconClass = 'w-1/2 h-1/2 text-slate-400',
  fallbackColor = '#1e293b',
}) {
  const [failedUrl, setFailedUrl] = useState(null);
  const rawResolved = resolveMediaUrl(avatarUrl);
  // Caminhos legados /samples/judges/* não existem localmente; evita requisição 404/HTML desnecessária
  const resolvedUrl = rawResolved && rawResolved.startsWith('/samples/judges/') ? null : rawResolved;
  const showImage = Boolean(resolvedUrl) && failedUrl !== resolvedUrl;

  if (showImage) {
    return (
      <img
        src={resolvedUrl}
        alt={name}
        onError={() => setFailedUrl(resolvedUrl)}
        className={`${sizeClass} ${roundedClass} ${borderClass} object-cover shrink-0 transition-all ${imgExtraClass}`}
      />
    );
  }

  return (
    <div
      role="img"
      aria-label={name}
      style={{ backgroundColor: fallbackColor }}
      className={`${sizeClass} ${roundedClass} ${borderClass} shrink-0 flex items-center justify-center transition-all`}
    >
      <User className={iconClass} aria-hidden="true" />
    </div>
  );
}

export default JudgeAvatar;
