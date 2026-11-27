import { useEffect, useMemo, useState } from 'react';
import { motion } from 'framer-motion';
import { useLocation, useRoute } from 'wouter';
import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  ArrowUpRight,
  Bath,
  BedDouble,
  Car,
  Eye,
  Heart,
  ImageIcon,
  MapPin,
  MessageCircle,
  Share2,
  Square,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import api from '@/lib/api';
import { fetchTenantBranding, TenantBranding } from '@/lib/tenantBranding';
import { collectPropertyImages, dropFailedImages, fixImageUrl, isVideoUrl, useImageFailures } from '@/lib/propertyImages';
import { PropertyImage } from '@/components/PropertyImage';

const PORTAL_RETURN_STATE_KEY = 'portal:return-state';

interface Property {
  id: number;
  unavailable?: boolean;
  message?: string;
  titulo: string;
  tipo_negocio?: string;
  tipo_imovel: string;
  valor_venda?: number;
  valor_aluguel?: number;
  preco?: string;
  cidade: string;
  bairro: string;
  estado: string;
  quartos?: number;
  dormitorios?: number;
  banheiros?: number;
  suites?: number;
  vagas_garagem?: number;
  area_total?: number;
  area_util?: number;
  area_privativa?: number;
  ano_construcao?: number;
  renda_sugerida_compra?: number;
  vantagens?: string[];
  lazer?: string[];
  proximidades?: string[];
  descricao?: string;
  destaque?: boolean;
  active?: boolean;
  fotos?: Array<{ url: string; destaque: boolean }>;
  imagens?: string[];
  imagem_destaque?: string;
  finalidade_imovel?: string;
  codigo?: string;
  condominio?: number;
  iptu?: number;
  endereco_publico?: string;
}

/** Mídia do imóvel (fotos e vídeos): host corrigido, sem duplicatas e sem as fotos que já falharam. */
function normalizeImages(propertyData: Property): Array<{ url: string; destaque: boolean }> {
  const cover = fixImageUrl(propertyData.imagem_destaque);
  return dropFailedImages(collectPropertyImages(propertyData, { includeVideos: true }))
    .map((url) => ({ url, destaque: url === cover }));
}

function fixMojibake(value: string): string {
  if (!/[ÃÂ�]/.test(value)) return value;

  try {
    const bytes = Uint8Array.from(Array.from(value), (char) => char.charCodeAt(0) & 0xff);
    const decoded = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
    const beforeScore = (value.match(/[ÃÂ�]/g) || []).length;
    const afterScore = (decoded.match(/[ÃÂ�]/g) || []).length;
    return afterScore < beforeScore ? decoded : value;
  } catch {
    return value;
  }
}

function normalizeTextFields<T>(value: T): T {
  if (typeof value === 'string') return fixMojibake(value) as T;
  if (Array.isArray(value)) return value.map((item) => normalizeTextFields(item)) as T;
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([key, item]) => [key, normalizeTextFields(item)]),
    ) as T;
  }
  return value;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

type PurposeKind = 'venda' | 'aluguel' | 'venda_aluguel' | 'imovel';

function getPurposeKind(property: Property): PurposeKind {
  const value = `${property.tipo_negocio || ''} ${property.finalidade_imovel || ''}`.toLowerCase();
  const hasSale = value.includes('vend');
  const hasRent = value.includes('alug') || value.includes('loca');

  if (hasSale && hasRent) return 'venda_aluguel';
  if (hasRent) return 'aluguel';
  if (hasSale) return 'venda';
  return 'imovel';
}

function getPriceValue(property: Property): number {
  const fromString = property.preco ? Number(property.preco.replace(/[^\d]/g, '')) : 0;
  const purpose = getPurposeKind(property);
  if (purpose === 'aluguel') {
    return Number(property.valor_aluguel || property.valor_venda || fromString || 0);
  }
  return Number(property.valor_venda || property.valor_aluguel || fromString || 0);
}

function formatPrice(property: Property): string {
  const currency = (value: number) => new Intl.NumberFormat('pt-BR', {
    style: 'currency',
    currency: 'BRL',
    maximumFractionDigits: 0,
  }).format(value);

  const fromString = property.preco ? Number(property.preco.replace(/[^\d]/g, '')) : 0;
  const salePrice = Number(property.valor_venda) || 0;
  const rentPrice = Number(property.valor_aluguel) || 0;
  const purpose = getPurposeKind(property);

  if (purpose === 'venda_aluguel' && salePrice && rentPrice) {
    return `Venda ${currency(salePrice)} | Aluguel ${currency(rentPrice)}/mês`;
  }

  if (purpose === 'aluguel') {
    const value = rentPrice || salePrice || fromString;
    return value ? `${currency(value)}/mês` : 'Sob consulta';
  }

  if (purpose === 'venda_aluguel') {
    const value = salePrice || rentPrice || fromString;
    return value ? `Venda ou aluguel: ${currency(value)}` : 'Sob consulta';
  }

  const value = salePrice || rentPrice || fromString;
  return value ? currency(value) : 'Sob consulta';
}

function formatDescription(raw: string): string {
  const textarea = document.createElement('textarea');
  textarea.innerHTML = fixMojibake(raw);
  let text = textarea.value;

  text = text.replace(/<br\s*\/?>/gi, '\n');
  text = text.replace(/<[^>]+>/g, '');
  text = text.replace(/\u00A0/g, ' ');

  const lines = text
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0);

  const htmlParts: string[] = [];
  let currentList: string[] = [];

  const flushList = () => {
    if (currentList.length === 0) return;
    htmlParts.push(
      '<ul class="list-disc list-inside space-y-1 my-3">' +
        currentList.map((item) => `<li>${escapeHtml(item)}</li>`).join('') +
      '</ul>',
    );
    currentList = [];
  };

  for (const line of lines) {
    if (/^\*\s+/.test(line) || /^-\s+/.test(line)) {
      currentList.push(line.replace(/^[\*\-]\s+/, ''));
      continue;
    }

    flushList();
    htmlParts.push(`<p class="mb-2">${escapeHtml(line)}</p>`);
  }

  flushList();
  return htmlParts.join('');
}

function businessLabel(property: Property): string {
  const purpose = getPurposeKind(property);
  if (purpose === 'venda_aluguel') return 'Venda ou Aluguel';
  if (purpose === 'aluguel') return 'Aluguel';
  if (purpose === 'venda') return 'Venda';
  return property.tipo_negocio || 'Imovel';
}

function getPublicLocation(property: Property): string {
  return property.endereco_publico || [property.bairro, property.cidade].filter(Boolean).join(', ') || 'Localização sob consulta';
}

function formatFeatureLabel(value: string): string {
  const labels: Record<string, string> = {
    energia_fotovoltaica: 'Energia fotovoltaica',
    painel_solar: 'Painel solar',
    aquecimento: 'Aquecimento',
    misturador_agua_quente_fria: 'Misturador de água quente e fria',
    carregamento_carro_eletrico: 'Carregamento para carro elétrico',
    piscina: 'Piscina',
    piscina_aquecida: 'Piscina aquecida',
    piscina_privativa: 'Piscina privativa',
    espaco_gourmet: 'Espaço gourmet',
    quadra_poliesportiva: 'Quadra poliesportiva',
    quadra_areia: 'Quadra de areia',
    sauna: 'Sauna',
    salao_festas: 'Salão de festas',
    sala_jogos: 'Sala de jogos',
    brinquedoteca: 'Brinquedoteca',
    academia: 'Academia',
    jardim: 'Jardim',
    pista_caminhada: 'Pista de caminhada',
    permite_animais: 'Permite animais',
    playground: 'Playground',
    portaria_24_horas: 'Portaria 24 horas',
    sacolao_acougue: 'Sacolão/açougue',
    supermercado: 'Supermercado',
    shopping: 'Shopping',
    banco: 'Banco',
    escolas: 'Escolas',
    faculdades: 'Faculdades',
    farmacias: 'Farmácias',
    hospital: 'Hospital',
    ponto_onibus: 'Ponto de ônibus',
    posto_saude: 'Posto de saúde',
  };

  return labels[value] || value.replace(/_/g, ' ');
}

export default function PropertyDetail() {
  const [, params] = useRoute('/portal/imovel/:id');
  const [, navigate] = useLocation();
  const [property, setProperty] = useState<Property | null>(null);
  const [tenant, setTenant] = useState<TenantBranding | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedImage, setSelectedImage] = useState<string | null>(null);
  // Re-renderiza quando uma foto falha, para ela sair da galeria em vez de ficar como imagem quebrada.
  useImageFailures();
  const [viewerIndex, setViewerIndex] = useState<number | null>(null);
  const [isLiked, setIsLiked] = useState(false);

  const brandDark = '#0f172a';
  const brandAccent = '#b9935a';

  const handleBackToPortal = () => {
    if (typeof window !== 'undefined') {
      try {
        const rawState = sessionStorage.getItem(PORTAL_RETURN_STATE_KEY);
        if (rawState) {
          const state = JSON.parse(rawState) as { path?: string };
          if (state.path) {
            navigate(state.path);
            return;
          }
        }
      } catch {}
    }

    navigate('/portal');
  };

  useEffect(() => {
    const fetchData = async () => {
      if (!params?.id) return;

      try {
        setLoading(true);
        setError(null);
        const [propertyResp, tenantResp] = await Promise.all([
          api.get(`/portal/imoveis/${params.id}`),
          fetchTenantBranding(),
        ]);

        const propertyData = normalizeTextFields<Property>(propertyResp.data?.data || propertyResp.data);
        const images = normalizeImages(propertyData);
        setProperty(propertyData);
        setSelectedImage(images[0]?.url || null);
        setTenant(tenantResp);
      } catch (err: any) {
        setError(err?.message || 'Erro ao carregar detalhes do imovel');
      } finally {
        setLoading(false);
      }
    };

    fetchData();
  }, [params?.id]);

  const handleLike = async () => {
    if (!property) return;
    try {
      const response = await api.post(`/portal/likes/${property.id}`);
      if (response.data?.success) {
        setIsLiked(true);
        toast.success('Imovel adicionado aos favoritos');
      }
    } catch (err: any) {
      if (err?.response?.status === 401) {
        toast.error('Faça login para favoritar imóveis');
      } else {
        toast.error('Erro ao adicionar aos favoritos');
      }
    }
  };

  const handleShare = () => {
    if (!property) return;

    if (!tenant?.contact_phone) {
      toast.error('Nenhum número de WhatsApp cadastrado para compartilhamento');
      return;
    }

    const phone = tenant.contact_phone.replace(/\D/g, '');
    const message = encodeURIComponent(
      `Confira este imóvel: ${property.titulo}\n\n${window.location.href}`,
    );

    window.open(`https://wa.me/${phone}?text=${message}`, '_blank');
  };

  const handleWhatsApp = () => {
    if (!property || !tenant?.contact_phone) return;

    const phone = tenant.contact_phone.replace(/\D/g, '');
    const price = formatPrice(property);
    const location = getPublicLocation(property);
    const message = encodeURIComponent(
      `Olá! Tenho interesse no imóvel:\n\n` +
      `Título: ${property.titulo}\n` +
      `Localização: ${location}\n` +
      `Valor: ${price}\n` +
      `Link: ${window.location.href}\n\n` +
      `Gostaria de mais informações.`,
    );

    window.open(`https://wa.me/${phone}?text=${message}`, '_blank');
  };

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center" style={{ backgroundColor: '#0f172a' }}>
        <motion.div
          className="w-12 h-12 rounded-full border-4 border-white/20"
          style={{ borderTopColor: brandAccent }}
          animate={{ rotate: 360 }}
          transition={{ duration: 1.2, repeat: Infinity, ease: 'linear' }}
        />
      </div>
    );
  }

  if (error || !property) {
    return (
      <div className="min-h-screen flex items-center justify-center p-4" style={{ backgroundColor: '#f4efe8' }}>
        <div className="rounded-2xl border border-black/10 bg-white p-8 text-center max-w-md shadow-[0_12px_32px_rgba(15,23,42,0.10)]">
          <p className="text-red-600 mb-4">❌ {error || 'Imovel não encontrado'}</p>
          <button
            type="button"
            onClick={() => navigate('/portal')}
            className="px-4 py-2 rounded-lg text-white"
            style={{ backgroundColor: brandDark }}
          >
            Voltar ao portal
          </button>
        </div>
      </div>
    );
  }

  if (property.unavailable) {
    return (
      <div className="min-h-screen flex items-center justify-center p-4" style={{ backgroundColor: '#f4efe8' }}>
        <div className="rounded-2xl border border-black/10 bg-white p-8 text-center max-w-md shadow-[0_12px_32px_rgba(15,23,42,0.10)]">
          <p className="mb-2 text-lg font-semibold text-slate-900">Imóvel indisponível</p>
          <p className="mb-4 text-slate-600">{property.message || 'Este imóvel não está disponível no portal no momento.'}</p>
          <button
            type="button"
            onClick={handleBackToPortal}
            className="px-4 py-2 rounded-lg text-white"
            style={{ backgroundColor: brandDark }}
          >
            Voltar ao portal
          </button>
        </div>
      </div>
    );
  }

  const images = normalizeImages(property);
  const displayImage = (selectedImage && images.some((item) => item.url === selectedImage) ? selectedImage : images[0]?.url) || null;
  const displayIsVideo = displayImage ? isVideoUrl(displayImage) : false;
  const selectedIndex = Math.max(0, images.findIndex((item) => item.url === displayImage));
  const viewerImage = viewerIndex !== null ? images[viewerIndex] : null;
  const openViewer = (index: number) => {
    if (!images[index]) return;
    setSelectedImage(images[index].url);
    setViewerIndex(index);
  };
  const showPreviousImage = () => {
    setViewerIndex((current) => {
      if (current === null || images.length === 0) return current;
      const next = current === 0 ? images.length - 1 : current - 1;
      setSelectedImage(images[next].url);
      return next;
    });
  };
  const showNextImage = () => {
    setViewerIndex((current) => {
      if (current === null || images.length === 0) return current;
      const next = current === images.length - 1 ? 0 : current + 1;
      setSelectedImage(images[next].url);
      return next;
    });
  };
  const bedrooms = property.quartos ?? property.dormitorios;
  const area = property.area_util || property.area_privativa || property.area_total;
  const locationText = getPublicLocation(property);

  return (
    <div className="min-h-screen" style={{ backgroundColor: '#f4efe8' }}>
      <header className="sticky top-0 z-40 border-b border-white/10 bg-[#0b111f]/92 backdrop-blur-xl">
        <div className="mx-auto max-w-7xl px-4 lg:px-8 py-3 flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={handleBackToPortal}
            className="inline-flex items-center gap-2 text-sm text-white/85 hover:text-white transition-colors"
          >
            <ArrowLeft size={18} />
            Voltar aos imóveis
          </button>
          <div className="hidden sm:block text-[11px] uppercase tracking-[0.16em] text-white/70">
            onClick={handleBackToPortal}
          </div>
        </div>
      </header>

      <section className="relative overflow-hidden" style={{ background: 'linear-gradient(115deg, #0f172a 0%, #0a0d16 100%)' }}>
        {displayImage && !displayIsVideo && (
          <PropertyImage src={displayImage} alt={property.titulo} className="absolute inset-0 w-full h-full object-cover opacity-25" />
        )}
        <div className="absolute inset-0 bg-[radial-gradient(circle_at_20%_15%,rgba(255,255,255,0.16),transparent_34%)]" />

        <div className="relative mx-auto max-w-7xl px-4 lg:px-8 py-8 lg:py-14">
          <p className="inline-flex rounded-full border border-white/25 bg-white/10 px-3 py-1 text-[11px] uppercase tracking-[0.14em] text-white/85">
            {businessLabel(property)}
          </p>
          <h1 className="mt-3 text-2xl sm:text-3xl md:text-5xl leading-tight text-white max-w-4xl">{property.titulo}</h1>
          <p className="mt-2 text-sm sm:text-base text-white/75 flex items-center gap-2">
            <MapPin size={16} />
            {locationText}
          </p>
        </div>
      </section>

      <section className="mx-auto max-w-7xl px-4 lg:px-8 py-6 sm:py-8">
        <div className="grid grid-cols-1 xl:grid-cols-[1.1fr_0.9fr] gap-6 sm:gap-8">
          <div className="space-y-4 sm:space-y-5 order-2 xl:order-1">
            <motion.article
              initial={{ opacity: 0, y: 14 }}
              animate={{ opacity: 1, y: 0 }}
              className="overflow-hidden rounded-[28px] border border-black/10 bg-white shadow-[0_14px_40px_rgba(15,23,42,0.10)]"
            >
              <div className="relative h-[240px] sm:h-[420px] bg-slate-100">
                {displayImage ? (
                  displayIsVideo ? (
                    <video
                      src={displayImage}
                      controls
                      preload="metadata"
                      playsInline
                      className="w-full h-full object-contain bg-black"
                    />
                  ) : (
                    <button
                      type="button"
                      onClick={() => openViewer(selectedIndex)}
                      className="h-full w-full cursor-zoom-in"
                      aria-label="Abrir foto em tamanho grande"
                    >
                      <PropertyImage src={displayImage} alt={property.titulo} className="w-full h-full object-cover" />
                    </button>
                  )
                ) : (
                  <div className="w-full h-full flex flex-col items-center justify-center text-slate-500">
                    <ImageIcon size={36} />
                    <p className="mt-2 text-sm">Sem imagens disponíveis</p>
                  </div>
                )}

                {property.destaque && (
                  <span className="absolute top-4 right-4 rounded-full bg-[#111827]/78 border border-white/30 px-3 py-1 text-[11px] uppercase tracking-[0.12em] text-white">
                    Destaque
                  </span>
                )}
              </div>
            </motion.article>

            {[
              { title: 'Vantagens', items: property.vantagens },
              { title: 'Lazer', items: property.lazer },
              { title: 'Proximidades', items: property.proximidades },
            ].some((group) => group.items?.length) && (
              <motion.article
                initial={{ opacity: 0, y: 14 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: 0.25 }}
                className="rounded-2xl border border-black/10 bg-white p-4 sm:p-6 shadow-[0_10px_32px_rgba(15,23,42,0.08)]"
              >
                <h2 className="text-xl mb-4 text-slate-900">Diferenciais do imóvel</h2>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
                  {[
                    { title: 'Vantagens', items: property.vantagens },
                    { title: 'Lazer', items: property.lazer },
                    { title: 'Proximidades', items: property.proximidades },
                  ].map((group) => group.items?.length ? (
                    <div key={group.title}>
                      <h3 className="text-sm font-semibold text-slate-900 mb-2">{group.title}</h3>
                      <ul className="space-y-1.5 text-sm text-slate-600">
                        {group.items.map((item) => <li key={item}>• {formatFeatureLabel(item)}</li>)}
                      </ul>
                    </div>
                  ) : null)}
                </div>
              </motion.article>
            )}

            {images.length > 0 && (
              <motion.div
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                transition={{ delay: 0.15 }}
                className="flex gap-2 overflow-x-auto pb-1 sm:grid sm:grid-cols-5 sm:overflow-visible"
              >
                {images.slice(0, 10).map((foto, index) => (
                  <button
                    key={foto.url + index}
                    type="button"
                    onClick={() => openViewer(index)}
                    className={`relative h-20 w-24 shrink-0 sm:w-auto sm:h-24 rounded-xl overflow-hidden border transition ${
                      selectedImage === foto.url
                        ? 'border-slate-800'
                        : 'border-black/10 opacity-80 hover:opacity-100'
                    }`}
                  >
                    {isVideoUrl(foto.url) ? (
                      <div className="w-full h-full bg-slate-900 flex items-center justify-center">
                        <span className="text-white text-xs font-semibold">VIDEO</span>
                      </div>
                    ) : (
                      <PropertyImage src={foto.url} alt={`Foto ${index + 1}`} className="w-full h-full object-cover" />
                    )}
                  </button>
                ))}
                {images.length > 10 && (
                  <button
                    type="button"
                    onClick={() => openViewer(10)}
                    className="h-20 w-24 shrink-0 sm:w-auto sm:h-24 rounded-xl border border-black/10 bg-white flex flex-col items-center justify-center text-slate-500 transition hover:border-slate-800 hover:text-slate-900"
                    aria-label={`Abrir mais ${images.length - 10} fotos`}
                  >
                    <Eye size={16} />
                    <span className="text-[11px] mt-1">+{images.length - 10}</span>
                  </button>
                )}
              </motion.div>
            )}

            <motion.article
              initial={{ opacity: 0, y: 14 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: 0.2 }}
              className="rounded-2xl border border-black/10 bg-white p-4 sm:p-6 shadow-[0_10px_32px_rgba(15,23,42,0.08)]"
            >
              <h2 className="text-xl mb-4 text-slate-900">Descrição</h2>
              {property.descricao ? (
                <div
                  className="text-sm sm:text-base text-slate-600 leading-relaxed property-description"
                  dangerouslySetInnerHTML={{ __html: formatDescription(property.descricao) }}
                />
              ) : (
                <p className="text-slate-500">Sem descrição disponível.</p>
              )}
            </motion.article>
          </div>

          <div className="space-y-4 sm:space-y-5 order-1 xl:order-2">
            <motion.aside
              initial={{ opacity: 0, x: 18 }}
              animate={{ opacity: 1, x: 0 }}
              className="rounded-2xl border border-black/10 bg-white p-4 sm:p-6 shadow-[0_12px_36px_rgba(15,23,42,0.10)] xl:sticky xl:top-20"
            >
              <p className="text-[11px] uppercase tracking-[0.16em] text-slate-500">Valor do imóvel</p>
              <p className="mt-2 text-3xl sm:text-4xl leading-none text-slate-900">
                {formatPrice(property)}
              </p>

              <div className="mt-5 grid grid-cols-1 sm:grid-cols-2 gap-3">
                {bedrooms ? (
                  <div className="rounded-xl border border-black/10 bg-slate-50 p-3">
                    <p className="text-[11px] uppercase tracking-[0.12em] text-slate-500">Quartos</p>
                    <p className="mt-1 flex items-center gap-1.5 text-sm text-slate-800">
                      <BedDouble size={15} />
                      {bedrooms}
                    </p>
                  </div>
                ) : null}
                {property.banheiros ? (
                  <div className="rounded-xl border border-black/10 bg-slate-50 p-3">
                    <p className="text-[11px] uppercase tracking-[0.12em] text-slate-500">Banheiros</p>
                    <p className="mt-1 flex items-center gap-1.5 text-sm text-slate-800">
                      <Bath size={15} />
                      {property.banheiros}
                    </p>
                  </div>
                ) : null}
                {area ? (
                  <div className="rounded-xl border border-black/10 bg-slate-50 p-3">
                    <p className="text-[11px] uppercase tracking-[0.12em] text-slate-500">Área</p>
                    <p className="mt-1 flex items-center gap-1.5 text-sm text-slate-800">
                      <Square size={15} />
                      {area}m²
                    </p>
                  </div>
                ) : null}
                {property.vagas_garagem ? (
                  <div className="rounded-xl border border-black/10 bg-slate-50 p-3">
                    <p className="text-[11px] uppercase tracking-[0.12em] text-slate-500">Garagem</p>
                    <p className="mt-1 flex items-center gap-1.5 text-sm text-slate-800">
                      <Car size={15} />
                      {property.vagas_garagem}
                    </p>
                  </div>
                ) : null}
                {property.ano_construcao ? (
                  <div className="rounded-xl border border-black/10 bg-slate-50 p-3">
                    <p className="text-[11px] uppercase tracking-[0.12em] text-slate-500">Construção</p>
                    <p className="mt-1 text-sm text-slate-800">{property.ano_construcao}</p>
                  </div>
                ) : null}
              </div>

              {(property.condominio || property.iptu || property.codigo || property.renda_sugerida_compra) && (
                <div className="mt-5 rounded-xl border border-black/10 p-4 space-y-2">
                  {property.condominio ? (
                    <div className="flex items-center justify-between text-sm">
                      <span className="text-slate-500">Condomínio</span>
                      <span className="text-slate-800">R$ {property.condominio.toLocaleString('pt-BR')}</span>
                    </div>
                  ) : null}
                  {property.iptu ? (
                    <div className="flex items-center justify-between text-sm">
                      <span className="text-slate-500">IPTU</span>
                      <span className="text-slate-800">R$ {property.iptu.toLocaleString('pt-BR')}</span>
                    </div>
                  ) : null}
                  {property.codigo ? (
                    <div className="flex items-center justify-between text-sm">
                      <span className="text-slate-500">Código</span>
                      <span className="font-mono text-slate-800">{property.codigo}</span>
                    </div>
                  ) : null}
                  {property.renda_sugerida_compra ? (
                    <div className="flex items-center justify-between gap-4 text-sm">
                      <span className="text-slate-500">Renda sugerida</span>
                      <span className="text-right text-slate-800">
                        {new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(property.renda_sugerida_compra)}
                      </span>
                    </div>
                  ) : null}
                </div>
              )}

              <div className="mt-6 space-y-2.5">
                {tenant?.contact_phone ? (
                  <button
                    type="button"
                    onClick={handleWhatsApp}
                    className="w-full inline-flex items-center justify-center gap-2 rounded-xl px-4 py-3 text-sm font-semibold"
                    style={{ backgroundColor: brandAccent, color: '#111827' }}
                  >
                    <MessageCircle size={17} />
                    Falar com consultor
                  </button>
                ) : null}
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={handleLike}
                    className={`inline-flex items-center justify-center gap-2 rounded-xl px-4 py-2 text-sm border ${
                      isLiked
                        ? 'bg-red-500 border-red-500 text-white'
                        : 'bg-white border-black/10 text-slate-800'
                    }`}
                  >
                    <Heart size={16} className={isLiked ? 'fill-white' : ''} />
                    {isLiked ? 'Favoritado' : 'Favoritar'}
                  </button>
                  <button
                    type="button"
                    onClick={handleShare}
                    className="inline-flex items-center justify-center gap-2 rounded-xl px-4 py-2 text-sm border border-black/10 text-slate-800 bg-white"
                  >
                    <Share2 size={16} />
                    Compartilhar
                  </button>
                </div>
              </div>
            </motion.aside>

            <motion.article
              initial={{ opacity: 0, x: 18 }}
              animate={{ opacity: 1, x: 0 }}
              transition={{ delay: 0.1 }}
              className="rounded-2xl border border-black/10 bg-white p-5 shadow-[0_10px_32px_rgba(15,23,42,0.08)]"
            >
              <p className="text-[11px] uppercase tracking-[0.16em] text-slate-500">Próximo passo</p>
              <h3 className="mt-2 text-xl text-slate-900">Agende atendimento</h3>
              <p className="mt-2 text-sm text-slate-600">
                Envie uma mensagem para receber fotos adicionais, condições de negociação e análise de disponibilidade.
              </p>
              <button
                type="button"
                onClick={handleBackToPortal}
                className="mt-4 inline-flex items-center gap-2 text-sm text-slate-800 hover:text-black"
              >
                Voltar ao catálogo
                <ArrowUpRight size={15} />
              </button>
            </motion.article>
          </div>
        </div>
      </section>

      {viewerImage && (
        <div
          className="fixed inset-0 z-[80] bg-black/90 px-3 py-4 sm:px-6 sm:py-6"
          role="dialog"
          aria-modal="true"
          aria-label="Galeria de fotos"
        >
          <button
            type="button"
            onClick={() => setViewerIndex(null)}
            className="absolute right-4 top-4 z-10 flex h-11 w-11 items-center justify-center rounded-full bg-white/12 text-white transition hover:bg-white/20"
            aria-label="Fechar galeria"
          >
            <X size={22} />
          </button>

          {images.length > 1 && (
            <>
              <button
                type="button"
                onClick={showPreviousImage}
                className="absolute left-3 top-1/2 z-10 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full bg-white/12 text-white transition hover:bg-white/20 sm:left-6 sm:h-12 sm:w-12"
                aria-label="Foto anterior"
              >
                <ChevronLeft size={28} />
              </button>
              <button
                type="button"
                onClick={showNextImage}
                className="absolute right-3 top-1/2 z-10 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full bg-white/12 text-white transition hover:bg-white/20 sm:right-6 sm:h-12 sm:w-12"
                aria-label="Próxima foto"
              >
                <ChevronRight size={28} />
              </button>
            </>
          )}

          <div className="flex h-full flex-col items-center justify-center gap-4">
            <div className="max-h-[calc(100vh-8rem)] w-full">
              {isVideoUrl(viewerImage.url) ? (
                <video
                  src={viewerImage.url}
                  controls
                  autoPlay
                  playsInline
                  className="mx-auto max-h-[calc(100vh-8rem)] max-w-full rounded-lg bg-black object-contain"
                />
              ) : (
                <PropertyImage
                  src={viewerImage.url}
                  alt={`${property.titulo} - foto ${(viewerIndex || 0) + 1}`}
                  className="mx-auto max-h-[calc(100vh-8rem)] max-w-full rounded-lg object-contain"
                />
              )}
            </div>
            <div className="rounded-full bg-white/12 px-4 py-2 text-sm text-white">
              {(viewerIndex || 0) + 1} / {images.length}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
