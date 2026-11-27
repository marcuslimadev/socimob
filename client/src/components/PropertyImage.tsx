import type { ImgHTMLAttributes } from 'react';
import { reportImageFailure } from '@/lib/propertyImages';

/**
 * <img> de foto de imóvel. Se a foto falhar (404, host fora do ar, formato inválido), ela é registrada
 * como quebrada e some das listas que usam dropFailedImages(); nunca fica o ícone de imagem quebrada.
 */
export function PropertyImage({ src, onError, ...rest }: ImgHTMLAttributes<HTMLImageElement> & { src: string }) {
  return (
    <img
      {...rest}
      src={src}
      decoding="async"
      onError={(event) => {
        reportImageFailure(src);
        onError?.(event);
      }}
    />
  );
}

/** Placeholder para imóvel sem nenhuma foto utilizável. */
export function PropertyImagePlaceholder({ className = '' }: { className?: string }) {
  return (
    <div className={`flex h-full w-full flex-col items-center justify-center gap-1 bg-slate-100 text-slate-400 ${className}`}>
      <svg viewBox="0 0 24 24" className="h-8 w-8" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
        <rect x="3" y="4" width="18" height="16" rx="2" />
        <circle cx="9" cy="10" r="1.5" />
        <path d="m21 16-5-5-8 8" />
      </svg>
      <span className="text-[11px] font-medium">Foto indisponível</span>
    </div>
  );
}
