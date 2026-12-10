import { useEffect, useState, type ImgHTMLAttributes } from 'react';
import { reportImageFailure } from '@/lib/propertyImages';
import { thumbnailUrl, type ThumbWidth } from '@/lib/thumbnail';

type PropertyImageProps = ImgHTMLAttributes<HTMLImageElement> & {
  src: string;
  /**
   * Largura da miniatura (160, 320 ou 640). Use em cards, tabelas e tiras de miniaturas: o servidor entrega
   * uma versão reduzida e em cache da foto em vez do original (PNGs de vários MB). Se a miniatura falhar,
   * cai para o original antes de a foto ser dada como quebrada.
   */
  thumb?: ThumbWidth;
  /** Foto acima da dobra (LCP): carrega já, com prioridade alta, em vez de lazy. */
  priority?: boolean;
};

/**
 * <img> de foto de imóvel. Se a foto falhar (404, host fora do ar, formato inválido), ela é registrada
 * como quebrada e some das listas que usam dropFailedImages(); nunca fica o ícone de imagem quebrada.
 */
export function PropertyImage({ src, thumb, priority, onError, loading, ...rest }: PropertyImageProps) {
  const [thumbFailed, setThumbFailed] = useState(false);

  useEffect(() => {
    setThumbFailed(false);
  }, [src, thumb]);

  const useThumb = Boolean(thumb) && !thumbFailed;
  const finalSrc = useThumb ? thumbnailUrl(src, thumb) : src;

  return (
    <img
      {...rest}
      src={finalSrc}
      decoding="async"
      loading={priority ? 'eager' : (loading ?? 'lazy')}
      fetchPriority={priority ? 'high' : rest.fetchPriority}
      onError={(event) => {
        // Miniatura indisponível (foto externa, servidor sem GD...): tenta o original uma vez.
        if (useThumb && finalSrc !== src) {
          setThumbFailed(true);
          return;
        }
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
