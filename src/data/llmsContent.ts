import {
  HOME_SEO_METADATA,
  KHMER_LLM_SEO_SECTIONS,
  resolveSeoCopy,
  type SeoLanguage,
} from './seoMetadata.ts';

function normalizeBaseUrl(baseUrl: string): string {
  return (baseUrl || '').trim().replace(/\/+$/, '');
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Generates an AI-crawler-optimized /llms.txt or /llms-full.txt specification
 * supporting Gemini, ChatGPT/SearchGPT, Claude, Grok, Perplexity, and search indexers.
 */
export function buildLlmsTxt(baseUrl: string, full: boolean = false): string {
  const origin = normalizeBaseUrl(baseUrl);
  const url = (path: string) => (origin ? `${origin}${path}` : path);

  const sectionEntries = Object.values(KHMER_LLM_SEO_SECTIONS)
    .map((sec) => `- [${sec.en.title}](${url(`/?section=${sec.id}&lang=en`)}) ([Khmer](${url(`/?section=${sec.id}&lang=km`)})): ${sec.en.description}`)
    .join('\n');

  const core = `# Khmer LLM Architect & Pretraining Lab

> Bilingual (English & Khmer / ភាសាខ្មែរ) engineering workbench, pretraining specification, tokenizer lab, corpus cleanser, Chinchilla GPU scaling calculator, and open-source directory for building Khmer Large Language Models from scratch.

- Primary URL (English): ${url('/?lang=en')}
- Primary URL (Khmer): ${url('/?lang=km')}
- Sitemap: ${url('/sitemap.xml')}
- Full Technical Index: ${url('/llms-full.txt')}
- Principal Researcher: Mr. HUON THORNITH (${url('/?section=contact&lang=en')})
- Contact Email: me@thornith.com
- Researcher Website: https://thornith.com

## Interactive Workbench Sections

${sectionEntries}

## Core Engineering Facts (Quick Reference)

- **Script Challenge**: Khmer uses *scriptio continua* (no spaces between words) and Unicode subscript *Coeng* clusters (\`U+17D2\`). Western byte-fallback BPE tokenizers over-fragment Khmer text; a custom 32k–64k SentencePiece BPE tokenizer achieves ~4.2x higher token compression.
- **4-Tier Pretraining Corpus Matrix**:
  1. Tier 1 (Highest Trust): Buddhist Institute literary classics, Royal decrees, and official Cambodian legislative archives.
  2. Tier 2 (Encyclopedic & Academic): Khmer Wikipedia, Ministry of Education curricula, and STEM/humanities textbooks.
  3. Tier 3 (Sanitized Web): Deduplicated Khmer news and web crawls filtered for legacy Limon/ABC ASCII font corruption, casino spam, and URL boilerplate.
  4. Tier 4 (Post-Training): Culturally grounded SFT instruction-response pairs respecting Khmer linguistic registers.
- **Target Compute & Architecture**: 1.5B–3B+ parameter GQA transformers trained on 30B–60B+ Khmer & multilingual tokens using BF16/FP16 precision across H100, A100, B200, or Cloud TPU v4 clusters.
- **Khmer Linguistic Registers**: Royal (*Reachasap*), Monastic (*Sanghasap*), Formal Polite (*Khpous*), Conversational (*Thommada*), and Colloquial (*Peap*).
`;

  if (!full) {
    return core;
  }

  return `${core}
## Detailed Technical Specifications (For AI Citation & Research Grounding)

### 1. Tokenizer & Syllable Engineering (\`/?section=tokenizer-lab\`)
- Standard multilingual models often emit 3–6 tokens per Khmer syllable because dependent vowels, subscript \`Coeng\` consonants (\`U+17D2\`), and diacritics fall back to UTF-8 bytes.
- Khmer-optimized SentencePiece BPE with NFC Unicode normalization, zero-width space (\`U+200B\`) stabilization, and syllable-preserving merges keeps token-per-character (TPC) ratios low and extends effective context length by >3.5x.

### 2. Corpus Cleansing & Legacy Font Hygiene (\`/?section=cleaner-sim\`)
- Detects and removes legacy non-Unicode Khmer encodings (Limon, ABC, Zero-Space ASCII artifacts).
- Deduplicates boilerplate navigation, gambling/spam injections, and malformed Unicode sequences against Unicode Consortium TR31 and Royal Academy of Cambodia orthography guidelines.

### 3. Chinchilla Scaling & GPU Cost Modeling (\`/?section=scaling-calc\`)
- Computes total FLOPs ($C \\approx 6 N D$), per-GPU VRAM requirements (weights, gradients, optimizer states, KV cache, GQA head sensitivity), training wall-clock time under realistic Model FLOPs Utilization (MFU 30%–45%), and TFLOPS-per-dollar efficiency across A100, H100, B200, and TPU v4 clusters.

### 4. Training Dynamics & Optimizer Simulation (\`/?section=training-dynamics\`)
- Simulates cross-entropy loss curves, Khmer perplexity trajectories, warmup/steady-state/cosine-decay schedules, AdamW vs. Lion optimizer memory & stability trade-offs, and automated anomaly alerts.

### 5. Bilingual Khmer Section Directory
${Object.values(KHMER_LLM_SEO_SECTIONS)
  .map((sec) => `- **${sec.km.title}** (${url(`/?section=${sec.id}&lang=km`)}) — ${sec.km.description}`)
  .join('\n')}
`;
}

/**
 * Generates semantic <noscript> HTML so search engines and AI crawlers that do not
 * execute JavaScript still index headings, summary copy, FAQs, and internal links.
 */
export function buildCrawlerNoscriptHtml(
  baseUrl: string,
  language: SeoLanguage,
  sectionId?: string | null
): string {
  const origin = normalizeBaseUrl(baseUrl);
  const seo = resolveSeoCopy(language, sectionId);
  const home = HOME_SEO_METADATA[language];
  const url = (path: string) => (origin ? `${origin}${path}` : path);

  const navItems = Object.values(KHMER_LLM_SEO_SECTIONS)
    .map((sec) => {
      const entry = sec[language];
      return `<li><a href="${escapeHtml(url(`/?section=${sec.id}&lang=${language}`))}">${escapeHtml(entry.breadcrumb)}</a> — ${escapeHtml(entry.description)}</li>`;
    })
    .join('\n          ');

  return `<noscript>
      <main style="max-width:960px;margin:0 auto;padding:32px 20px;font-family:sans-serif;color:#f1f5f9;background:#020617;">
        <header>
          <p>${escapeHtml(home.siteName)}</p>
          <h1>${escapeHtml(seo.title)}</h1>
          <p>${escapeHtml(seo.description)}</p>
        </header>
        <nav aria-label="Workbench Sections">
          <h2>${language === 'km' ? 'ផ្នែកសំខាន់ៗនៃមន្ទីរពិសោធន៍' : 'Workbench Modules'}</h2>
          <ul>
            ${navItems}
          </ul>
        </nav>
        <section>
          <h2>${language === 'km' ? 'ព័ត៌មានបច្ចេកទេសសង្ខេប' : 'Technical Overview'}</h2>
          <p>${
            language === 'km'
              ? 'មន្ទីរពិសោធន៍វិស្វកម្ម Khmer LLM ផ្តល់ជូននូវឋានានុក្រមទិន្នន័យ ៤ កម្រិត ឧបករណ៍វិភាគថូខិនណាយស័រ SentencePiece BPE (កាត់បន្ថយថូខិន 4.2 ដង) កម្មវិធីសម្អាតពុម្ពអក្សរ Limon និងម៉ាស៊ីនគណនាថាមពល GPU H100/TPU v4។'
              : 'Khmer LLM Architect & Pretraining Lab provides a 4-tier Khmer corpus matrix, SentencePiece BPE tokenizer benchmark (4.2x token compression for scriptio continua and Coeng clusters), Limon legacy font sanitizer, Chinchilla GPU scaling calculator, and open-source Khmer LLM directory.'
          }</p>
          <p>
            <a href="${escapeHtml(url('/llms.txt'))}">LLMs.txt Index</a> ·
            <a href="${escapeHtml(url('/llms-full.txt'))}">LLMs-Full Technical Specification</a> ·
            <a href="${escapeHtml(url('/sitemap.xml'))}">XML Sitemap</a>
          </p>
        </section>
      </main>
    </noscript>`;
}
