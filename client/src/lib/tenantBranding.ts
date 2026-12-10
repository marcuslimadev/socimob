export interface TenantBranding {
  name?: string;
  slogan?: string;
  logo?: string;
  logo_url?: string;
  tenant_id?: number;
  tenant_phone?: string;
  whatsapp_phone?: string;
  mascot_whatsapp_phone?: string;
  favicon_url?: string;
  mascot_url?: string;
  primary_color?: string;
  secondary_color?: string;
  theme?: string;
  portal_template?: string;
  font_primary?: string;
  font_secondary?: string;
  font_url?: string;
  contact_phone?: string;
  contact_email?: string;
  domain?: string;
  portal_finalidades?: string[];
  creci?: string;
  about_text?: string;
  services?: string[];
  endereco?: string;
  office_hours?: string;
}

let portalConfigRequest: { promise: Promise<any>; at: number } | null = null;

/**
 * Payload bruto de /api/portal/config. Requisições feitas em até 10 s compartilham a mesma resposta:
 * o boot (main.tsx) e a página pediam o mesmo endpoint duas vezes em série.
 */
export const fetchPortalConfigPayload = (): Promise<any> => {
  const now = Date.now();
  if (portalConfigRequest && now - portalConfigRequest.at < 10000) {
    return portalConfigRequest.promise;
  }

  const promise = fetch("/api/portal/config", {
    headers: {
      "X-Tenant-Domain": window.location.hostname,
    },
  })
    .then((response) => (response.ok ? response.json() : null))
    .catch(() => null)
    .then((payload) => {
      if (!payload && portalConfigRequest?.promise === promise) portalConfigRequest = null;
      return payload;
    });

  portalConfigRequest = { promise, at: now };
  return promise;
};

export const fetchTenantBranding = async (): Promise<TenantBranding | null> => {
  try {
    const payload = await fetchPortalConfigPayload();
    if (!payload) return null;
    const data = payload?.data || payload?.tenant || payload || null;

    // Ensure logo_url is properly set
    if (data && !data.logo_url && data.logo) {
      data.logo_url = data.logo;
    }

    return data;
  } catch (error) {
    console.warn('Failed to fetch tenant branding:', error);
    return null;
  }
};

export const hexToRgba = (hex: string, alpha: number) => {
  const cleaned = hex.replace("#", "");
  if (cleaned.length !== 6) return `rgba(0,0,0,${alpha})`;
  const r = parseInt(cleaned.slice(0, 2), 16);
  const g = parseInt(cleaned.slice(2, 4), 16);
  const b = parseInt(cleaned.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
};
