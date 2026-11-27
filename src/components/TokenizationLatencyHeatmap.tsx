import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as d3 from 'd3';
import {
  Gauge,
  Flame,
  Cpu,
  Zap,
  ArrowRight
} from 'lucide-react';
import { useLanguage } from '../contexts/LanguageContext';

interface ComplexityTier {
  id: string;
  labelEn: string;
  labelKm: string;
  coengDensityPct: number;
  avgStackDepth: number;
  sampleText: string;
  baseSpeedFactor: number; // Relative to standard non-Coeng text (1.0)
}

interface TokenizerEngineCol {
  id: string;
  labelEn: string;
  labelKm: string;
  peakTokensPerMs: number;
  coengSensitivity: number; // Higher = slower when Coeng density rises
  notesEn: string;
  notesKm: string;
}

interface LatencyCell {
  rowId: string;
  colId: string;
  rowIdx: number;
  colIdx: number;
  tokensPerMs: number;
  coengOverheadPct: number; // % speed drop relative to 0%-Coeng baseline for that engine
  msPerMillionTokens: number;
}

const COMPLEXITY_TIERS: ComplexityTier[] = [
  {
    id: 'baseline_simple',
    labelEn: 'Standard Non-Coeng Text',
    labelKm: 'អត្ថបទសាមញ្ញ (គ្មានជើង 0%)',
    coengDensityPct: 0,
    avgStackDepth: 1.0,
    sampleText: 'កុមារទៅសាលា និងរៀនអានសៀវភៅរាល់ថ្ងៃ។',
    baseSpeedFactor: 1.0,
  },
  {
    id: 'prose_light',
    labelEn: 'Everyday Khmer Prose (~9% Coeng)',
    labelKm: 'សំណេរប្រចាំថ្ងៃ (ជើង ~9%)',
    coengDensityPct: 9,
    avgStackDepth: 1.25,
    sampleText: 'ថ្ងៃនេះអាកាសធាតុល្អណាស់ យើងទៅទស្សនាប្រាសាទអង្គរវត្ត។',
    baseSpeedFactor: 0.9,
  },
  {
    id: 'journalistic_zwsp',
    labelEn: 'News + Split Vowels (~17% Coeng)',
    labelKm: 'ព័ត៌មាន + ស្រៈផ្សំ (ជើង ~17%)',
    coengDensityPct: 17,
    avgStackDepth: 1.55,
    sampleText: 'សេដ្ឋកិច្ចឌីជីថលនៅកម្ពុជាកំពុងរីកចម្រើនយ៉ាងឆាប់រហ័សក្នុងវិស័យបច្ចេកវិទ្យា។',
    baseSpeedFactor: 0.78,
  },
  {
    id: 'dense_single_coeng',
    labelEn: 'Dense Coeng Clusters (~29% Coeng)',
    labelKm: 'ជើងព្យញ្ជនៈច្រើន (ជើង ~29%)',
    coengDensityPct: 29,
    avgStackDepth: 2.05,
    sampleText: 'ក្រសួងប្រៃសណីយ៍ផ្សព្វផ្សាយគម្រោងស្រាវជ្រាវស្តង់ដារអក្សរខ្មែរ។',
    baseSpeedFactor: 0.64,
  },
  {
    id: 'double_coeng_pali',
    labelEn: 'Double-Coeng Pali/Royal (~42% Coeng)',
    labelKm: 'បាលី-រាជសព្ទជើងត្រួត (ជើង ~42%)',
    coengDensityPct: 42,
    avgStackDepth: 2.7,
    sampleText: 'សាស្ត្រាចារ្យព្រះរាជាណាចក្រកម្ពុជាប្រកាសសង្គ្រាមប្រឆាំងអក្ខរាវិរុទ្ធខុសឆ្គង។',
    baseSpeedFactor: 0.51,
  },
];

const TOKENIZER_ENGINES: TokenizerEngineCol[] = [
  {
    id: 'regex_naive',
    labelEn: 'Regex Python Pre-Tok',
    labelKm: 'Regex Python ធម្មតា',
    peakTokensPerMs: 22.0,
    coengSensitivity: 1.35,
    notesEn:
      'Catastrophic regex backtracking on unspaced scriptio continua clauses and stacked U+17D2 sequences.',
    notesKm:
      'Regex Backtracking យឺតខ្លាំងលើឃ្លាសំណេរជាប់គ្នា និងជើងព្យញ្ជនៈ U+17D2 ត្រួតគ្នា។',
  },
  {
    id: 'llama_byte_bpe',
    labelEn: 'LLaMA-3 Byte BPE',
    labelKm: 'LLaMA-3 Byte BPE',
    peakTokensPerMs: 48.0,
    coengSensitivity: 1.15,
    notesEn:
      '3-byte UTF-8 decomposition triples symbol list length before BPE priority-queue merges.',
    notesKm:
      'ការបំបែក UTF-8 3-byte បង្កើនចំនួននិមិត្តសញ្ញាទ្វេដងមុនពេលផ្គុំ BPE។',
  },
  {
    id: 'spm_unnormalized',
    labelEn: 'SPM 32k (Raw Text)',
    labelKm: 'SPM 32k (មិនទាន់សម្អាត)',
    peakTokensPerMs: 92.0,
    coengSensitivity: 0.92,
    notesEn:
      'Inconsistent ZWSP & visual vowel ordering forces Viterbi lattice fallback paths on complex Coeng words.',
    notesKm:
      'ZWSP និងលំដាប់ស្រៈខុសទម្រង់បង្ខំឱ្យ Viterbi ស្វែងរកផ្លូវបម្រុងច្រើន។',
  },
  {
    id: 'khmer_spm_trie',
    labelEn: 'Khmer SPM (NFC+Trie)',
    labelKm: 'Khmer SPM (NFC+Trie)',
    peakTokensPerMs: 145.0,
    coengSensitivity: 0.58,
    notesEn:
      'Double-array Trie + NFC normalization resolves Coeng clusters in O(1) prefix lookups.',
    notesKm:
      'Double-array Trie និង NFC ដោះស្រាយចង្កោមជើងព្យញ្ជនៈក្នុងល្បឿន O(1)។',
  },
  {
    id: 'rust_simd_batch',
    labelEn: 'Rust SIMD (16-Thread)',
    labelKm: 'Rust SIMD (16-Thread)',
    peakTokensPerMs: 410.0,
    coengSensitivity: 0.42,
    notesEn:
      'Parallel AVX2/NEON batching keeps dataloader throughput above 250+ tokens/ms even on Pali double-Coeng.',
    notesKm:
      'ដំណើរការស្របគ្នា AVX2/NEON រក្សាល្បឿនលើស 250 tokens/ms សូម្បីលើពាក្យបាលីជើងត្រួត។',
  },
];

interface TokenizationLatencyHeatmapProps {
  activeText?: string;
  onSelectSampleText?: (text: string) => void;
}

export const TokenizationLatencyHeatmap: React.FC<TokenizationLatencyHeatmapProps> = ({
  activeText = '',
  onSelectSampleText,
}) => {
  const { isKm, tr } = useLanguage();
  const svgRef = useRef<SVGSVGElement | null>(null);

  const [batchChars, setBatchChars] = useState<number>(2048);
  const [nfcEnabled, setNfcEnabled] = useState<boolean>(true);
  const [selectedCell, setSelectedCell] = useState<{ rowId: string; colId: string }>({
    rowId: 'double_coeng_pali',
    colId: 'khmer_spm_trie',
  });

  // Analyze live input text Coeng density for comparison callout
  const liveProbe = useMemo(() => {
    const clean = activeText || '';
    const charCount = clean.length || 1;
    const coengMatches = (clean.match(/\u17D2/g) || []).length;
    const coengDensity = Number(((coengMatches / charCount) * 100).toFixed(1));
    const estimatedTier =
      coengDensity === 0
        ? COMPLEXITY_TIERS[0]
        : coengDensity < 12
        ? COMPLEXITY_TIERS[1]
        : coengDensity < 22
        ? COMPLEXITY_TIERS[2]
        : coengDensity < 34
        ? COMPLEXITY_TIERS[3]
        : COMPLEXITY_TIERS[4];
    return {
      coengMatches,
      coengDensity,
      estimatedTier,
    };
  }, [activeText]);

  // Simulate matrix of tokens/ms and Coeng latency overhead
  const matrix = useMemo<LatencyCell[]>(() => {
    const batchPenalty = batchChars <= 512 ? 1.04 : batchChars <= 2048 ? 1.0 : batchChars <= 8192 ? 0.93 : 0.84;
    const nfcGain = nfcEnabled ? 1.06 : 0.88;
    const cells: LatencyCell[] = [];

    COMPLEXITY_TIERS.forEach((tier, rowIdx) => {
      TOKENIZER_ENGINES.forEach((eng, colIdx) => {
        const baselineSpeed =
          eng.peakTokensPerMs *
          batchPenalty *
          (eng.id === 'khmer_spm_trie' || eng.id === 'rust_simd_batch' ? nfcGain : 1.0);

        // Coeng penalty scales non-linearly with stack depth & engine sensitivity
        const coengRatio = tier.coengDensityPct / 100;
        const penaltyFactor = Math.max(
          0.18,
          1 - coengRatio * eng.coengSensitivity * (0.85 + 0.15 * tier.avgStackDepth)
        );
        const tokensPerMs = Number((baselineSpeed * penaltyFactor).toFixed(1));
        const coengOverheadPct =
          tier.coengDensityPct === 0
            ? 0
            : Number((((baselineSpeed - tokensPerMs) / baselineSpeed) * 100).toFixed(1));
        const msPerMillionTokens = Number((1_000_000 / Math.max(0.5, tokensPerMs)).toFixed(0));

        cells.push({
          rowId: tier.id,
          colId: eng.id,
          rowIdx,
          colIdx,
          tokensPerMs,
          coengOverheadPct,
          msPerMillionTokens,
        });
      });
    });

    return cells;
  }, [batchChars, nfcEnabled]);

  const activeCell =
    matrix.find((c) => c.rowId === selectedCell.rowId && c.colId === selectedCell.colId) ||
    matrix[0];
  const activeTier =
    COMPLEXITY_TIERS.find((t) => t.id === activeCell.rowId) || COMPLEXITY_TIERS[0];
  const activeEngine =
    TOKENIZER_ENGINES.find((e) => e.id === activeCell.colId) || TOKENIZER_ENGINES[0];

  // D3 Heatmap Render
  useEffect(() => {
    if (!svgRef.current || matrix.length === 0) return;

    const width = 900;
    const height = 350;
    const margin = { top: 48, right: 28, bottom: 26, left: 235 };
    const innerW = width - margin.left - margin.right;
    const innerH = height - margin.top - margin.bottom;

    const svg = d3.select(svgRef.current);
    svg.selectAll('*').remove();

    svg
      .attr('viewBox', `0 0 ${width} ${height}`)
      .attr('preserveAspectRatio', 'xMidYMid meet');

    const g = svg
      .append('g')
      .attr('transform', `translate(${margin.left},${margin.top})`);

    const xBand = d3
      .scaleBand()
      .domain(TOKENIZER_ENGINES.map((e) => e.id))
      .range([0, innerW])
      .padding(0.08);

    const yBand = d3
      .scaleBand()
      .domain(COMPLEXITY_TIERS.map((t) => t.id))
      .range([0, innerH])
      .padding(0.1);

    // Log-compressed color scale so both 10 tok/ms and 400 tok/ms show rich perceptual contrast
    const colorScale = d3
      .scaleSequential((t) =>
        d3.interpolateRgbBasis(['#7f1d1d', '#b45309', '#0f766e', '#059669', '#06b6d4'])(t)
      )
      .domain([Math.log10(8), Math.log10(430)]);

    // Column Header Labels
    g.append('g')
      .selectAll('text')
      .data(TOKENIZER_ENGINES)
      .join('text')
      .attr('x', (d) => (xBand(d.id) || 0) + xBand.bandwidth() / 2)
      .attr('y', -14)
      .attr('text-anchor', 'middle')
      .attr('fill', (d) => (d.id === activeCell.colId ? '#fbbf24' : '#cbd5e1'))
      .attr('font-size', '11px')
      .attr('font-weight', (d) => (d.id === activeCell.colId ? '700' : '600'))
      .attr('font-family', isKm ? 'Kantumruy Pro, sans-serif' : 'JetBrains Mono, monospace')
      .text((d) => (isKm ? d.labelKm : d.labelEn));

    // Row Labels
    g.append('g')
      .selectAll('text')
      .data(COMPLEXITY_TIERS)
      .join('text')
      .attr('x', -12)
      .attr('y', (d) => (yBand(d.id) || 0) + yBand.bandwidth() / 2 + 4)
      .attr('text-anchor', 'end')
      .attr('fill', (d) => (d.id === activeCell.rowId ? '#fbbf24' : '#cbd5e1'))
      .attr('font-size', '11px')
      .attr('font-weight', (d) => (d.id === activeCell.rowId ? '700' : '500'))
      .attr('font-family', isKm ? 'Kantumruy Pro, sans-serif' : 'Plus Jakarta Sans, sans-serif')
      .text((d) => (isKm ? d.labelKm : d.labelEn));

    // Cells
    const cellGroups = g
      .selectAll('.latency-cell')
      .data(matrix)
      .join('g')
      .attr('transform', (d) => `translate(${xBand(d.colId) || 0},${yBand(d.rowId) || 0})`)
      .style('cursor', 'pointer')
      .on('mouseenter', (_event, d) => {
        setSelectedCell({ rowId: d.rowId, colId: d.colId });
      })
      .on('click', (_event, d) => {
        setSelectedCell({ rowId: d.rowId, colId: d.colId });
      });

    cellGroups
      .append('rect')
      .attr('width', xBand.bandwidth())
      .attr('height', yBand.bandwidth())
      .attr('rx', 7)
      .attr('fill', (d) => colorScale(Math.log10(Math.max(8, d.tokensPerMs))))
      .attr('fill-opacity', 0.82)
      .attr('stroke', (d) =>
        d.rowId === activeCell.rowId && d.colId === activeCell.colId ? '#fbbf24' : '#0f172a'
      )
      .attr('stroke-width', (d) =>
        d.rowId === activeCell.rowId && d.colId === activeCell.colId ? 2.5 : 1.5
      );

    // Primary tokens/ms text
    cellGroups
      .append('text')
      .attr('x', xBand.bandwidth() / 2)
      .attr('y', yBand.bandwidth() / 2 - 2)
      .attr('text-anchor', 'middle')
      .attr('fill', '#ffffff')
      .attr('font-size', '12.5px')
      .attr('font-weight', '700')
      .attr('font-family', 'JetBrains Mono, monospace')
      .text((d) => `${d.tokensPerMs} tok/ms`);

    // Secondary Coeng overhead delta
    cellGroups
      .append('text')
      .attr('x', xBand.bandwidth() / 2)
      .attr('y', yBand.bandwidth() / 2 + 13)
      .attr('text-anchor', 'middle')
      .attr('fill', (d) => (d.coengOverheadPct === 0 ? '#d1fae5' : '#fde68a'))
      .attr('font-size', '9.5px')
      .attr('font-family', 'JetBrains Mono, monospace')
      .text((d) =>
        d.coengOverheadPct === 0
          ? isKm
            ? 'មូលដ្ឋាន (0%)'
            : 'Baseline (0%)'
          : `-${d.coengOverheadPct}% Coeng`
      );
  }, [activeCell.colId, activeCell.rowId, isKm, matrix]);

  return (
    <section className="p-5 sm:p-6 rounded-2xl border border-slate-800 bg-slate-900/50 space-y-5">
      {/* Header & Controls */}
      <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4 border-b border-slate-800 pb-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2 text-xs font-semibold text-amber-400 font-mono">
            <Flame className="w-4 h-4 shrink-0" />
            <span>
              {tr('Tokenization Latency Heatmap (D3)', 'ផែនទីកម្ដៅល្បឿនថូខិន (D3)')}
            </span>
          </div>
          <h3 className={`text-lg font-bold text-white ${isKm ? 'font-khmer' : ''}`}>
            {tr(
              'Processing Speed (tokens/ms) & Coeng Subscript Overhead by Khmer Complexity',
              'ល្បឿនដំណើរការ (tokens/ms) និងបន្ទុកជើងព្យញ្ជនៈ (Coeng) តាមកម្រិតភាពស្មុគស្មាញ'
            )}
          </h3>
          <p className={`text-xs text-slate-400 max-w-3xl ${isKm ? 'font-khmer' : ''}`}>
            {tr(
              'Simulates throughput degradation as subscript Coeng stack density rises from 0% (monosyllabic prose) to 42% (Pali/Royal double-Coeng compounds). Hover cells to inspect dataloader latency.',
              'ក្លែងធ្វើការថយចុះល្បឿនដំណើរការនៅពេលកម្រិតជើងព្យញ្ជនៈ Coeng កើនពី 0% (អត្ថបទសាមញ្ញ) ដល់ 42% (ពាក្យបាលីជើងត្រួត)។'
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3 shrink-0">
          {/* Batch Window */}
          <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-950 border border-slate-800">
            {[512, 2048, 8192, 32768].map((sz) => (
              <button
                key={sz}
                type="button"
                onClick={() => setBatchChars(sz)}
                className={`px-2.5 py-1 rounded text-[11px] font-mono transition-colors ${
                  batchChars === sz
                    ? 'bg-amber-400 text-slate-950 font-bold'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                {sz >= 1024 ? `${sz / 1024}k` : sz}ch
              </button>
            ))}
          </div>

          {/* NFC Toggle */}
          <button
            type="button"
            onClick={() => setNfcEnabled((v) => !v)}
            className={`px-3 py-1.5 rounded-lg text-xs font-mono border transition-colors whitespace-nowrap shrink-0 ${
              nfcEnabled
                ? 'bg-emerald-950/40 border-emerald-500/50 text-emerald-300'
                : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-white'
            }`}
          >
            {nfcEnabled
              ? tr('NFC + ZWSP Strip: ON', 'NFC + សម្អាត ZWSP: បើក')
              : tr('NFC + ZWSP Strip: OFF', 'NFC + សម្អាត ZWSP: បិទ')}
          </button>
        </div>
      </div>

      {/* Live Input Coeng Complexity Probe */}
      {activeText.trim().length > 0 && (
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 p-3.5 rounded-xl bg-slate-950/80 border border-slate-800 text-xs">
          <div className={`flex items-center gap-2 text-slate-300 ${isKm ? 'font-khmer' : ''}`}>
            <Gauge className="w-4 h-4 text-cyan-400 shrink-0" />
            <span>
              {tr('Your active input sample contains', 'អត្ថបទសាកល្បងបច្ចុប្បន្នរបស់អ្នកមាន')}{' '}
              <strong className="font-mono text-amber-300 tabular-nums">
                {liveProbe.coengMatches}
              </strong>{' '}
              {tr('Coeng subscript joiners (U+17D2)', 'ជើងព្យញ្ជនៈ (U+17D2)')} ·{' '}
              <strong className="font-mono text-cyan-300 tabular-nums">
                {liveProbe.coengDensity}%
              </strong>{' '}
              {tr('density', 'ដង់ស៊ីតេ')}
            </span>
          </div>
          <span className="text-[11px] font-mono text-slate-400">
            {tr('Closest Tier:', 'កម្រិតជិតបំផុត៖')}{' '}
            <strong className="text-white">
              {isKm ? liveProbe.estimatedTier.labelKm : liveProbe.estimatedTier.labelEn}
            </strong>
          </span>
        </div>
      )}

      {/* D3 Heatmap SVG */}
      <div className="rounded-xl border border-slate-800 bg-slate-950 p-3 overflow-x-auto">
        <svg
          ref={svgRef}
          className="w-full h-auto min-w-[660px]"
          aria-label={tr(
            'D3 Tokenization Latency Heatmap showing tokens per millisecond across Khmer complexity tiers',
            'ផែនទីកម្ដៅ D3 បង្ហាញល្បឿនថូខិនក្នុងមួយមិល្លីវិនាទីតាមកម្រិតអត្ថបទខ្មែរ'
          )}
        />
        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 px-2 border-t border-slate-800/80 text-[11px] font-mono text-slate-400">
          <div className="flex items-center gap-2">
            <span>{tr('Throughput Scale:', 'កម្រិតល្បឿន៖')}</span>
            <span className="text-rose-400">{tr('Slow (<25 tok/ms)', 'យឺត (<25 tok/ms)')}</span>
            <span aria-hidden="true">→</span>
            <span className="text-amber-300">{tr('Moderate (50–100)', 'មធ្យម (50–100)')}</span>
            <span aria-hidden="true">→</span>
            <span className="text-cyan-300">{tr('Fast (150–400+ tok/ms)', 'លឿន (150–400+ tok/ms)')}</span>
          </div>
          <span className="text-slate-500">
            {tr('Hover any cell to inspect Coeng overhead', 'ដាក់ទស្សន៍ទ្រនិចលើក្រឡាណាមួយដើម្បីពិនិត្យ')}
          </span>
        </div>
      </div>

      {/* Selected Cell Inspection Strip */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 p-4 rounded-xl bg-slate-950 border border-slate-800 items-center">
        <div className="lg:col-span-7 space-y-2">
          <div className="flex flex-wrap items-center gap-2 text-xs font-mono">
            <span className="text-amber-400 font-semibold">
              {isKm ? activeTier.labelKm : activeTier.labelEn}
            </span>
            <span aria-hidden="true" className="text-slate-600">·</span>
            <span className="text-cyan-300 font-semibold">
              {isKm ? activeEngine.labelKm : activeEngine.labelEn}
            </span>
          </div>
          <p className={`text-xs text-slate-300 leading-relaxed ${isKm ? 'font-khmer' : ''}`}>
            {isKm ? activeEngine.notesKm : activeEngine.notesEn}
          </p>
          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <span className="text-xs font-khmer text-amber-200/90 truncate max-w-md">
              {activeTier.sampleText}
            </span>
            {onSelectSampleText && (
              <button
                type="button"
                onClick={() => onSelectSampleText(activeTier.sampleText)}
                className="inline-flex items-center gap-1.5 text-[11px] font-mono font-semibold text-emerald-400 hover:text-emerald-300 transition-colors shrink-0 cursor-pointer"
              >
                <span>{tr('Test Tier Sample Above', 'សាកល្បងអត្ថបទនេះ')}</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>

        <div className="lg:col-span-5 grid grid-cols-3 gap-2 text-center">
          <div className="p-2.5 rounded-lg bg-slate-900 border border-slate-800 space-y-0.5">
            <div className="flex items-center justify-center gap-1 text-[10px] font-mono text-slate-400">
              <Zap className="w-3 h-3 text-emerald-400" />
              <span>{tr('Speed', 'ល្បឿន')}</span>
            </div>
            <div className="text-base font-bold font-mono tabular-nums text-emerald-400">
              {activeCell.tokensPerMs}
            </div>
            <div className="text-[10px] font-mono text-slate-500">tok/ms</div>
          </div>

          <div className="p-2.5 rounded-lg bg-slate-900 border border-slate-800 space-y-0.5">
            <div className="flex items-center justify-center gap-1 text-[10px] font-mono text-slate-400">
              <Cpu className="w-3 h-3 text-amber-400" />
              <span>{tr('Coeng Penalty', 'បន្ទុកជើង')}</span>
            </div>
            <div className="text-base font-bold font-mono tabular-nums text-amber-300">
              -{activeCell.coengOverheadPct}%
            </div>
            <div className="text-[10px] font-mono text-slate-500">
              {tr('vs 0% Coeng', 'ធៀបគ្មានជើង')}
            </div>
          </div>

          <div className="p-2.5 rounded-lg bg-slate-900 border border-slate-800 space-y-0.5">
            <div className="text-[10px] font-mono text-slate-400">
              {tr('1M Tok Cost', 'រយៈពេល 1M')}
            </div>
            <div className="text-base font-bold font-mono tabular-nums text-cyan-300">
              {(activeCell.msPerMillionTokens / 1000).toFixed(1)}s
            </div>
            <div className="text-[10px] font-mono text-slate-500">
              {batchChars >= 1024 ? `${batchChars / 1024}k` : batchChars}ch batch
            </div>
          </div>
        </div>
      </div>
    </section>
  );
};
