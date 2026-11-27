/**
 * Fotos de imóveis no portal público: coleta, higieniza e descarta sozinhas as que falham.
 *
 * Por que existe: fotos vêm de várias origens (upload do CRM, CDN do Imobibrasil) e qualquer uma pode
 * sumir, mudar de host ou ser um vídeo no campo de fotos. Sem tratamento central, cada tela mostrava o
 * ícone de imagem quebrada ("?"). Regra do sistema: TODA <img> de foto de imóvel usa <PropertyImage> e
 * toda lista de fotos passa por collectPropertyImages() + useImageFailures().
 */
import { useSyncExternalStore } from 'react';

const VIDEO_RE = /\.(mp4|mov|m4v|avi|webm|mkv)(\?.*)?$/i;

/** Hosts que só têm TLS válido sem o "www." (espelha App\Support\PropertyMedia no backend). */
const HOST_REWRITES: Record<string, string> = {
  'www.exclusivalarimoveis.com': 'exclusivalarimoveis.com',
};

export function isVideoUrl(url: string): boolean {
  return VIDEO_RE.test(url);
}

/** Força https e corrige hosts sem certificado. Devolve '' para valor vazio/inválido. */
export function fixImageUrl(url: unknown): string {
  if (typeof url !== 'string') return '';
  let value = url.trim();
  if (!value) return '';

  if (value.startsWith('http://')) value = `https://${value.slice(7)}`;
  else if (value.startsWith('//')) value = `https:${value}`;

  try {
    const parsed = new URL(value);
    const replacement = HOST_REWRITES[parsed.hostname.toLowerCase()];
    if (replacement) {
      parsed.hostname = replacement;
      value = parsed.toString();
    }
  } catch {
    // URL relativa: segue como está.
  }

  return value;
}

type PropertyWithMedia = {
  imagem_destaque?: string | null;
  fotos?: Array<{ url: string }> | null;
  imagens?: string[] | null;
};

/**
 * Todas as URLs de foto do imóvel, sem duplicatas, na ordem: capa, fotos, imagens.
 * Vídeos ficam de fora, a menos que includeVideos seja true (galeria de detalhe).
 */
export function collectPropertyImages(property: PropertyWithMedia, options: { includeVideos?: boolean } = {}): string[] {
  const raw: unknown[] = [
    property.imagem_destaque,
    ...(property.fotos ?? []).map((item) => item?.url),
    ...(property.imagens ?? []),
  ];

  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of raw) {
    const url = fixImageUrl(item);
    if (!url || seen.has(url)) continue;
    if (!options.includeVideos && isVideoUrl(url)) continue;
    seen.add(url);
    result.push(url);
  }
  return result;
}

// ---- Registro de fotos que falharam (compartilhado por todos os cards da página) ----

const STORAGE_KEY = 'portal:failed-images:v1';
const failed = new Set<string>();
const listeners = new Set<() => void>();
let version = 0;
let notifyTimer: ReturnType<typeof setTimeout> | null = null;

try {
  const saved = sessionStorage.getItem(STORAGE_KEY);
  if (saved) (JSON.parse(saved) as string[]).forEach((url) => failed.add(url));
} catch {
  // sessionStorage indisponível: o registro vale só enquanto a página estiver aberta.
}

function persist() {
  try {
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify(Array.from(failed).slice(-2000)));
  } catch {
    // ignorado
  }
}

/** Marca uma foto como quebrada. Notifica em lote para não re-renderizar a página a cada falha. */
export function reportImageFailure(url: string) {
  if (!url || failed.has(url)) return;
  failed.add(url);
  persist();

  if (notifyTimer) return;
  notifyTimer = setTimeout(() => {
    notifyTimer = null;
    version += 1;
    listeners.forEach((listener) => listener());
  }, 60);
}

export function isImageFailed(url: string): boolean {
  return failed.has(url);
}

/** Remove da lista as fotos que já falharam nesta sessão. */
export function dropFailedImages(urls: string[]): string[] {
  return urls.filter((url) => !failed.has(url));
}

/** Faz o componente re-renderizar quando alguma foto falha (use junto de dropFailedImages). */
export function useImageFailures(): number {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => version,
    () => 0,
  );
}
