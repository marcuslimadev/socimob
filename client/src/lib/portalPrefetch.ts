/**
 * Pré-busca da lista de imóveis do portal público.
 *
 * Sem isto a requisição só começava depois do bundle, do /config e do chunk da página carregarem em
 * série (~2 s depois da abertura), e a home inteira ficava num spinner esperando por ela. Aqui ela
 * dispara no boot (main.tsx), em paralelo com o /config, e a página consome o resultado.
 */
import api from '@/lib/api';

type PrefetchResponse = Awaited<ReturnType<typeof api.get>>;

let pending: Promise<PrefetchResponse> | null = null;

/** Rotas que renderizam o portal público (o mesmo que o Router do App.tsx usa para "/"). */
function isPortalHome(): boolean {
  if (typeof window === 'undefined') return false;
  const { hostname, pathname } = window.location;
  if (hostname === 'socimob.com' || hostname === 'www.socimob.com') return false;
  return pathname === '/' || pathname === '/portal' || pathname === '/portal/';
}

export function startPortalPrefetch(): void {
  if (pending || !isPortalHome()) return;
  pending = api.get('/portal/imoveis');

  // O hero é o maior elemento da primeira dobra: começa a baixar já, sem esperar a página montar.
  const link = document.createElement('link');
  link.rel = 'preload';
  link.as = 'image';
  link.href = '/images/portal-hero.jpg';
  link.setAttribute('fetchpriority', 'high');
  document.head.appendChild(link);
  // Evita "unhandled rejection" se a página nunca consumir; quem consome trata o erro.
  pending.catch(() => {});
}

/** Entrega (uma única vez) a requisição pré-iniciada, ou null se não houver. */
export function takePortalPrefetch(): Promise<PrefetchResponse> | null {
  const request = pending;
  pending = null;
  return request;
}
