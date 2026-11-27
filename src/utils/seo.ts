import { Language } from '../contexts/LanguageContext';
import {
  HOME_SEO_METADATA,
  KHMER_LLM_SEO_SECTIONS,
  resolveSeoCopy,
  buildSchemaOrgJsonLd,
  SectionSeoEntry,
} from '../data/seoMetadata';

export { HOME_SEO_METADATA, KHMER_LLM_SEO_SECTIONS, resolveSeoCopy };
export type { SectionSeoEntry };

function upsertMetaTag(
  attribute: 'name' | 'property',
  key: string,
  content: string
) {
  let el = document.querySelector(`meta[${attribute}="${key}"]`) as HTMLMetaElement | null;
  if (!el) {
    el = document.createElement('meta');
    el.setAttribute(attribute, key);
    document.head.appendChild(el);
  }
  el.setAttribute('content', content);
}

function upsertLinkTag(rel: string, href: string, hreflang?: string) {
  const selector = hreflang
    ? `link[rel="${rel}"][hreflang="${hreflang}"]`
    : `link[rel="${rel}"]:not([hreflang])`;
  let el = document.querySelector(selector) as HTMLLinkElement | null;
  if (!el) {
    el = document.createElement('link');
    el.setAttribute('rel', rel);
    if (hreflang) el.setAttribute('hreflang', hreflang);
    document.head.appendChild(el);
  }
  el.setAttribute('href', href);
}

/**
 * Dynamically synchronizes title, meta description, keywords, OpenGraph,
 * Twitter cards, hreflang alternates, canonical URL, and Schema.org JSON-LD
 * for both English and Khmer across all Khmer LLM studio sections.
 */
export function applyBilingualSeo(language: Language, activeTab: string): void {
  if (typeof document === 'undefined' || typeof window === 'undefined') return;

  const section = KHMER_LLM_SEO_SECTIONS[activeTab] || KHMER_LLM_SEO_SECTIONS['data-matrix'];
  const localized = language === 'km' ? section.km : section.en;
  const home = HOME_SEO_METADATA[language];

  const basePath = `${window.location.origin}${window.location.pathname}`;
  const canonicalUrl = `${basePath}?section=${encodeURIComponent(section.id)}&lang=${language}`;
  const enAlternateUrl = `${basePath}?section=${encodeURIComponent(section.id)}&lang=en`;
  const kmAlternateUrl = `${basePath}?section=${encodeURIComponent(section.id)}&lang=km`;
  const xDefaultUrl = `${basePath}?section=${encodeURIComponent(section.id)}`;
  const ogImageUrl = `${window.location.origin}/og-khmer-llm.jpg`;

  // 1. HTML lang & document title
  document.documentElement.lang = language === 'km' ? 'km' : 'en';
  document.title = localized.title;

  // 2. Standard SEO & Search/AI Crawler meta tags
  upsertMetaTag('name', 'description', localized.description);
  upsertMetaTag('name', 'keywords', localized.keywords);
  upsertMetaTag('name', 'robots', 'index, follow, max-image-preview:large, max-snippet:-1, max-video-preview:-1');
  upsertMetaTag('name', 'googlebot', 'index, follow, max-image-preview:large, max-snippet:-1, max-video-preview:-1');
  upsertMetaTag('name', 'bingbot', 'index, follow, max-image-preview:large, max-snippet:-1, max-video-preview:-1');

  // 3. OpenGraph bilingual tags (Facebook, LinkedIn, Telegram, WhatsApp, Discord)
  upsertMetaTag('property', 'og:type', 'website');
  upsertMetaTag('property', 'og:site_name', home.siteName);
  upsertMetaTag('property', 'og:title', localized.title);
  upsertMetaTag('property', 'og:description', localized.description);
  upsertMetaTag('property', 'og:url', canonicalUrl);
  upsertMetaTag('property', 'og:image', ogImageUrl);
  upsertMetaTag('property', 'og:image:secure_url', ogImageUrl);
  upsertMetaTag('property', 'og:image:type', 'image/jpeg');
  upsertMetaTag('property', 'og:image:width', '1200');
  upsertMetaTag('property', 'og:image:height', '630');
  upsertMetaTag('property', 'og:image:alt', home.imageAlt);
  upsertMetaTag('property', 'og:locale', language === 'km' ? 'km_KH' : 'en_US');
  upsertMetaTag(
    'property',
    'og:locale:alternate',
    language === 'km' ? 'en_US' : 'km_KH'
  );

  // 4. Twitter / X cards
  upsertMetaTag('name', 'twitter:card', 'summary_large_image');
  upsertMetaTag('name', 'twitter:title', localized.title);
  upsertMetaTag('name', 'twitter:description', localized.description);
  upsertMetaTag('name', 'twitter:image', ogImageUrl);
  upsertMetaTag('name', 'twitter:image:alt', home.imageAlt);

  // 5. Canonical & Bilingual hreflang links
  upsertLinkTag('canonical', canonicalUrl);
  upsertLinkTag('alternate', enAlternateUrl, 'en');
  upsertLinkTag('alternate', kmAlternateUrl, 'km');
  upsertLinkTag('alternate', xDefaultUrl, 'x-default');

  // 6. Schema.org Structured Data (JSON-LD)
  const jsonLdPayload = buildSchemaOrgJsonLd(
    language,
    section.id,
    window.location.origin,
    ogImageUrl
  );

  let ldScript = document.getElementById('khmer-llm-schema') as HTMLScriptElement | null;
  if (!ldScript) {
    ldScript = document.createElement('script');
    ldScript.id = 'khmer-llm-schema';
    ldScript.type = 'application/ld+json';
    document.head.appendChild(ldScript);
  }
  ldScript.textContent = JSON.stringify(jsonLdPayload);
}
