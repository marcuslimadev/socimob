import { createRoot } from "react-dom/client";
import App from "./App";
import "./index.css";
import { fetchPortalConfigPayload } from "./lib/tenantBranding";
import { startPortalPrefetch } from "./lib/portalPrefetch";

const TENANT_HOST = typeof window !== "undefined" ? window.location.hostname : "default";
const TENANT_BRANDING_CACHE_KEY = `tenant_branding_cache:${TENANT_HOST}`;
const LEGACY_BRANDING_CACHE_KEY = "tenant_branding_cache";
const EXCLUSIVA_HOSTS = new Set([
  "exclusivalarimoveis.com",
  "www.exclusivalarimoveis.com",
  "exclusivalarimoveis.com.br",
  "www.exclusivalarimoveis.com.br",
]);
const EXCLUSIVA_GOOGLE_SITE_VERIFICATION = "daGiw9u34wtS7Jiizz0xPq5_Z03he3yi9ic2zEzmIhQ";

declare global {
  interface Window {
    deferredPwaInstallPrompt?: Event;
  }
}

const applyTenantMetaTags = () => {
  if (typeof document === "undefined") return;

  const existingTag = document.querySelector("meta[name='google-site-verification']") as HTMLMetaElement | null;

  if (!EXCLUSIVA_HOSTS.has(TENANT_HOST)) {
    existingTag?.remove();
    return;
  }

  const verificationTag = existingTag || document.createElement("meta");
  verificationTag.setAttribute("name", "google-site-verification");
  verificationTag.setAttribute("content", EXCLUSIVA_GOOGLE_SITE_VERIFICATION);

  if (!existingTag) {
    document.head.appendChild(verificationTag);
  }
};

const applyBrandingToDocument = (data: any) => {
  if (!data || typeof document === "undefined") return;

  if (data?.name) {
    document.title = data.name;

    const appleTitle = document.querySelector("meta[name='apple-mobile-web-app-title']") as HTMLMetaElement | null;
    if (appleTitle) {
      appleTitle.content = data.name;
    }
  }

  const faviconUrl = data?.favicon_url || data?.logo_url || data?.logo;
  if (faviconUrl) {
    let faviconLink = document.querySelector("link[rel~='icon']") as HTMLLinkElement | null;
    if (!faviconLink) {
      faviconLink = document.createElement("link");
      faviconLink.rel = "icon";
      document.head.appendChild(faviconLink);
    }
    faviconLink.href = faviconUrl;
  }

  const root = document.documentElement;

  if (data?.primary_color) {
    root.style.setProperty("--primary", data.primary_color);
    root.style.setProperty("--sidebar-primary", data.primary_color);
    root.style.setProperty("--ring", data.primary_color);
    root.style.setProperty("--chart-3", data.primary_color);
    root.style.setProperty("--chart-4", data.primary_color);

    const themeColor = document.querySelector("meta[name='theme-color']") as HTMLMetaElement | null;
    if (themeColor) {
      themeColor.content = data.primary_color;
    }
  }
  if (data?.secondary_color) {
    root.style.setProperty("--secondary", data.secondary_color);
    root.style.setProperty("--accent", data.secondary_color);
    root.style.setProperty("--chart-1", data.secondary_color);
    root.style.setProperty("--chart-2", data.secondary_color);
  }

  if (data?.font_primary) {
    root.style.setProperty("--font-primary", data.font_primary);
  }
  if (data?.font_secondary) {
    root.style.setProperty("--font-secondary", data.font_secondary);
  }

  if (data?.font_url) {
    let fontLink = document.querySelector("link[data-tenant-font]") as HTMLLinkElement | null;
    if (!fontLink) {
      fontLink = document.createElement("link");
      fontLink.rel = "stylesheet";
      fontLink.setAttribute("data-tenant-font", "true");
      document.head.appendChild(fontLink);
    }
    fontLink.href = data.font_url;
  }
};

const applyTenantBranding = async () => {
  try {
    // Apply cached branding instantly to avoid flicker.
    const cached =
      localStorage.getItem(TENANT_BRANDING_CACHE_KEY) || localStorage.getItem(LEGACY_BRANDING_CACHE_KEY);
    if (cached) {
      try {
        const cachedData = JSON.parse(cached);
        applyBrandingToDocument(cachedData);
      } catch {
        // ignore cache parsing errors
      }
    }

    const payload = await fetchPortalConfigPayload();
    if (!payload) return;
    const data = payload?.data || payload?.tenant || payload;

    applyBrandingToDocument(data);
    localStorage.setItem(TENANT_BRANDING_CACHE_KEY, JSON.stringify(data));

    if (localStorage.getItem(LEGACY_BRANDING_CACHE_KEY)) {
      localStorage.removeItem(LEGACY_BRANDING_CACHE_KEY);
    }
  } catch {
    // No-op: keep default branding if request fails.
  }
};

if (typeof document !== "undefined") {
  applyTenantMetaTags();
}

if (typeof window !== "undefined" && "serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker
      .register("/sw.js")
      .then((registration) => registration.update())
      .catch(() => {
        // PWA support is progressive; keep the app usable if registration fails.
      });
  });
}

if (typeof window !== "undefined") {
  window.addEventListener("beforeinstallprompt", (event) => {
    event.preventDefault();
    window.deferredPwaInstallPrompt = event;
    window.dispatchEvent(new CustomEvent("socimob:pwa-install-ready"));
  });

  const chunkReloadFlag = "socimob:chunk-reload";

  const reloadOnceForChunkError = () => {
    try {
      if (sessionStorage.getItem(chunkReloadFlag) === "1") {
        return;
      }

      sessionStorage.setItem(chunkReloadFlag, "1");
      window.location.reload();
    } catch {
      window.location.reload();
    }
  };

  window.addEventListener("load", () => {
    try {
      sessionStorage.removeItem(chunkReloadFlag);
    } catch {
      // ignore sessionStorage failures
    }
  });

  window.addEventListener("vite:preloadError", (event) => {
    event.preventDefault();
    reloadOnceForChunkError();
  });

  window.addEventListener("error", (event) => {
    const target = event.target as HTMLScriptElement | null;
    const message = event.message || "";
    const isModuleAssetError =
      !!target &&
      target.tagName === "SCRIPT" &&
      target.src.includes("/assets/");

    if (isModuleAssetError || message.includes("Failed to load module script")) {
      reloadOnceForChunkError();
    }
  }, true);

  window.addEventListener("unhandledrejection", (event) => {
    const reasonMessage = String((event.reason as Error | undefined)?.message || event.reason || "");
    if (reasonMessage.includes("Failed to fetch dynamically imported module")) {
      reloadOnceForChunkError();
    }
  });
}

const bootstrap = async () => {
  const tenantBootstrapTimeoutMs = 2500;

  // Lista de imóveis em paralelo com o /config (a home só aparece depois que ela chega).
  startPortalPrefetch();

  await Promise.race([
    applyTenantBranding(),
    new Promise((resolve) => setTimeout(resolve, tenantBootstrapTimeoutMs)),
  ]);

  createRoot(document.getElementById("root")!).render(<App />);
};

bootstrap();
