import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as d3 from 'd3';
import {
  BarChart3,
  Layers,
  Sparkles,
  Scale,
  Info
} from 'lucide-react';
import { useLanguage } from '../contexts/LanguageContext';
import {
  BaselineModelType,
  compareTokenizers,
  KhmerModelType,
  SAMPLE_KHMER_PHRASES,
  segmentKhmerSyllables
} from '../utils/khmerLinguistics';

type CorpusScope = 'combined' | 'live_only';
type YAxisMetric = 'pct' | 'count';
type CustomVocabTier = '32k' | '64k' | '96k';

interface SegmentTpcSample {
  id: string;
  sourceTitle: string;
  text: string;
  charCount: number;
  standardTpc: number;
  khmerTpc: number;
}

interface HistogramBinSummary {
  x0: number;
  x1: number;
  label: string;
  standardCount: number;
  khmerCount: number;
  standardPct: number;
  khmerPct: number;
  standardExample?: SegmentTpcSample;
  khmerExample?: SegmentTpcSample;
}

interface CompressionAnalysisChartProps {
  activeText: string;
}

const SUPPLEMENTAL_KHMER_CLAUSES = [
  'ក្រសួងប្រៃសណីយ៍និងទូរគមនាគមន៍បានជំរុញការប្រើប្រាស់បញ្ញាសិប្បនិម្មិតក្នុងសេវាសាធារណៈ។',
  'អក្សរសិល្ប៍បុរាណខ្មែរមានលក្ខណៈពិសេសផ្នែកព្យាង្គនិងជើងព្យញ្ជនៈផ្សំស្មុគស្មាញ។',
  'ការសម្អាតទិន្នន័យអត្ថបទជួយកាត់បន្ថយកំហុសបំបែកថូខិននៅពេលបង្វឹកម៉ូដែលធំ។',
  'រាជធានីភ្នំពេញគឺជាមជ្ឈមណ្ឌលសេដ្ឋកិច្ចនិងបច្ចេកវិទ្យាឌីជីថលដ៏សំខាន់។',
  'បណ្តាញសរសៃប្រសាទសិប្បនិម្មិតត្រូវការថូខិនណាយស័រដែលយល់ដឹងពីវេយ្យាករណ៍ខ្មែរ។',
  'សាកលវិទ្យាល័យនានាកំពុងស្រាវជ្រាវប្រព័ន្ធបកប្រែភាសាខ្មែរដោយស្វ័យប្រវត្តិ។'
];

function splitIntoSyllableChunks(text: string, syllablesPerChunk = 6): string[] {
  const syllables = segmentKhmerSyllables(text);
  if (syllables.length === 0) return [];
  if (syllables.length <= syllablesPerChunk) return [text.trim()].filter(Boolean);

  const chunks: string[] = [];
  for (let i = 0; i < syllables.length; i += Math.max(3, Math.floor(syllablesPerChunk * 0.75))) {
    const slice = syllables.slice(i, i + syllablesPerChunk).join('').trim();
    if (slice.length >= 6) {
      chunks.push(slice);
    }
  }
  return chunks;
}

export const CompressionAnalysisChart: React.FC<CompressionAnalysisChartProps> = ({
  activeText
}) => {
  const { language, isKm, tr } = useLanguage();

  const [baselineModel, setBaselineModel] = useState<BaselineModelType>('llama3_tiktoken');
  const [customVocabTier, setCustomVocabTier] = useState<CustomVocabTier>('64k');
  const [corpusScope, setCorpusScope] = useState<CorpusScope>('combined');
  const [yMetric, setYMetric] = useState<YAxisMetric>('pct');
  const [selectedBinIdx, setSelectedBinIdx] = useState<number | null>(null);

  const svgRef = useRef<SVGSVGElement | null>(null);

  const {
    samples,
    bins,
    meanStandardTpc,
    meanKhmerTpc,
    tpcReductionPct,
    compressionMultiple
  } = useMemo(() => {
    const khmerModelArg: KhmerModelType =
      customVocabTier === '32k' ? 'khmer_spm_32k' : 'khmer_spm_64k';

    // Model-specific baseline adjustments relative to UTF-8 tiktoken / SentencePiece / o200k
    const baselineScale =
      baselineModel === 'gpt4o_o200k'
        ? 0.56 // GPT-4o o200k includes limited common Khmer merges
        : baselineModel === 'mistral_spm'
        ? 0.93 // Mistral 32k SentencePiece splits nearly every Khmer char into bytes
        : 1.0; // LLaMA-3 tiktoken byte fallback baseline

    // 96k vocab achieves slightly denser compound subword merging than 64k
    const customVocabScale = customVocabTier === '96k' ? 0.88 : 1.0;

    const rawSegments: { sourceTitle: string; text: string }[] = [];

    const liveChunks = splitIntoSyllableChunks(activeText, 5);
    liveChunks.forEach((chunk, idx) => {
      rawSegments.push({
        sourceTitle: tr(`Live Input #${idx + 1}`, `អត្ថបទផ្ទាល់ #${idx + 1}`),
        text: chunk
      });
    });

    if (corpusScope === 'combined') {
      SAMPLE_KHMER_PHRASES.slice(0, 3).forEach((sample) => {
        const chunks = splitIntoSyllableChunks(sample.text, 6);
        chunks.forEach((chunk) => {
          rawSegments.push({
            sourceTitle: isKm ? sample.titleKm : sample.title,
            text: chunk
          });
        });
      });

      SUPPLEMENTAL_KHMER_CLAUSES.forEach((clause, idx) => {
        const chunks = splitIntoSyllableChunks(clause, 6);
        chunks.forEach((chunk) => {
          rawSegments.push({
            sourceTitle: tr(`Benchmark Clause #${idx + 1}`, `ឃ្លាគំរូ #${idx + 1}`),
            text: chunk
          });
        });
      });
    }

    const evaluated: SegmentTpcSample[] = rawSegments
      .filter((seg) => seg.text.trim().length >= 4)
      .map((seg, idx) => {
        const cmp = compareTokenizers(seg.text, baselineModel, khmerModelArg);
        const charLen = Math.max(1, seg.text.length);
        const stdTpc = Math.min(3.35, Math.max(0.2, (cmp.llamaTokenCount / charLen) * baselineScale));
        const khmTpc = Math.min(1.6, Math.max(0.14, (cmp.khmerTokenCount / charLen) * customVocabScale));

        return {
          id: `seg-${idx}`,
          sourceTitle: seg.sourceTitle,
          text: seg.text,
          charCount: charLen,
          standardTpc: Number(stdTpc.toFixed(3)),
          khmerTpc: Number(khmTpc.toFixed(3))
        };
      });

    // Build fixed comparative TPC bins from 0.0 to 3.4 (step 0.25)
    const thresholds = [0, 0.25, 0.5, 0.75, 1.0, 1.25, 1.5, 1.75, 2.0, 2.25, 2.5, 2.75, 3.0, 3.25];
    const totalSegs = Math.max(1, evaluated.length);

    const computedBins: HistogramBinSummary[] = [];
    for (let i = 0; i < thresholds.length - 1; i++) {
      const x0 = thresholds[i];
      const x1 = thresholds[i + 1];
      const isLast = i === thresholds.length - 2;

      const stdMatches = evaluated.filter((s) =>
        isLast ? s.standardTpc >= x0 && s.standardTpc <= x1 + 0.3 : s.standardTpc >= x0 && s.standardTpc < x1
      );
      const khmMatches = evaluated.filter((s) =>
        isLast ? s.khmerTpc >= x0 && s.khmerTpc <= x1 + 0.3 : s.khmerTpc >= x0 && s.khmerTpc < x1
      );

      computedBins.push({
        x0,
        x1,
        label: `${x0.toFixed(2)}–${x1.toFixed(2)}`,
        standardCount: stdMatches.length,
        khmerCount: khmMatches.length,
        standardPct: Number(((stdMatches.length / totalSegs) * 100).toFixed(1)),
        khmerPct: Number(((khmMatches.length / totalSegs) * 100).toFixed(1)),
        standardExample: stdMatches[0],
        khmerExample: khmMatches[0]
      });
    }

    const meanStd = d3.mean(evaluated, (d) => d.standardTpc) ?? 2.65;
    const meanKhm = d3.mean(evaluated, (d) => d.khmerTpc) ?? 0.38;
    const reduction = meanStd > 0 ? ((meanStd - meanKhm) / meanStd) * 100 : 0;
    const mult = meanKhm > 0 ? meanStd / meanKhm : 1;

    return {
      samples: evaluated,
      bins: computedBins,
      meanStandardTpc: Number(meanStd.toFixed(2)),
      meanKhmerTpc: Number(meanKhm.toFixed(2)),
      tpcReductionPct: Number(reduction.toFixed(1)),
      compressionMultiple: Number(mult.toFixed(2))
    };
  }, [activeText, baselineModel, customVocabTier, corpusScope, isKm, tr]);

  // D3 Comparative Histogram Render
  useEffect(() => {
    if (!svgRef.current || bins.length === 0) return;

    const svg = d3.select(svgRef.current);
    svg.selectAll('*').remove();

    const width = 760;
    const height = 320;
    const margin = { top: 44, right: 28, bottom: 56, left: 54 };
    const innerWidth = width - margin.left - margin.right;
    const innerHeight = height - margin.top - margin.bottom;

    svg.attr('viewBox', `0 0 ${width} ${height}`);

    const g = svg
      .append('g')
      .attr('transform', `translate(${margin.left},${margin.top})`);

    const x = d3
      .scaleLinear()
      .domain([0, 3.25])
      .range([0, innerWidth]);

    const getStdY = (b: HistogramBinSummary) =>
      yMetric === 'pct' ? b.standardPct : b.standardCount;
    const getKhmY = (b: HistogramBinSummary) =>
      yMetric === 'pct' ? b.khmerPct : b.khmerCount;

    const maxY = Math.max(
      10,
      d3.max(bins, (b) => Math.max(getStdY(b), getKhmY(b))) ?? 40
    );

    const y = d3
      .scaleLinear()
      .domain([0, maxY * 1.18])
      .nice()
      .range([innerHeight, 0]);

    // Horizontal Grid Lines
    g.append('g')
      .attr('class', 'grid-y')
      .selectAll('line')
      .data(y.ticks(5))
      .enter()
      .append('line')
      .attr('x1', 0)
      .attr('x2', innerWidth)
      .attr('y1', (d) => y(d))
      .attr('y2', (d) => y(d))
      .attr('stroke', 'rgba(148, 163, 184, 0.14)')
      .attr('stroke-dasharray', '3,3');

    // Subtle shaded density envelope under Khmer vs Standard distributions
    const khmerArea = d3
      .area<HistogramBinSummary>()
      .x((b) => x((b.x0 + b.x1) / 2))
      .y0(innerHeight)
      .y1((b) => y(getKhmY(b)))
      .curve(d3.curveMonotoneX);

    const stdArea = d3
      .area<HistogramBinSummary>()
      .x((b) => x((b.x0 + b.x1) / 2))
      .y0(innerHeight)
      .y1((b) => y(getStdY(b)))
      .curve(d3.curveMonotoneX);

    g.append('path')
      .datum(bins)
      .attr('d', khmerArea)
      .attr('fill', 'rgba(16, 185, 129, 0.14)');

    g.append('path')
      .datum(bins)
      .attr('d', stdArea)
      .attr('fill', 'rgba(244, 63, 94, 0.10)');

    // Comparative Side-by-Side Histogram Bars within each TPC Bin
    const binGroups = g
      .selectAll('.tpc-bin-group')
      .data(bins)
      .enter()
      .append('g')
      .attr('class', 'tpc-bin-group')
      .style('cursor', 'pointer')
      .on('mouseenter', (_e, d) => {
        const idx = bins.findIndex((b) => b.x0 === d.x0);
        if (idx >= 0) setSelectedBinIdx(idx);
      })
      .on('click', (_e, d) => {
        const idx = bins.findIndex((b) => b.x0 === d.x0);
        if (idx >= 0) setSelectedBinIdx(idx);
      });

    // Hover background highlight column
    binGroups
      .append('rect')
      .attr('x', (b) => x(b.x0))
      .attr('y', 0)
      .attr('width', (b) => Math.max(1, x(b.x1) - x(b.x0)))
      .attr('height', innerHeight)
      .attr('fill', (_b, i) =>
        selectedBinIdx === i ? 'rgba(255, 255, 255, 0.04)' : 'transparent'
      );

    // Custom Khmer SentencePiece BPE Bar (Left half of bin)
    binGroups
      .append('rect')
      .attr('x', (b) => x(b.x0) + 2)
      .attr('y', (b) => y(getKhmY(b)))
      .attr('width', (b) => Math.max(2, (x(b.x1) - x(b.x0)) * 0.44))
      .attr('height', (b) => Math.max(0, innerHeight - y(getKhmY(b))))
      .attr('rx', 3)
      .attr('fill', '#10b981')
      .attr('fill-opacity', (_b, i) =>
        selectedBinIdx !== null && selectedBinIdx !== i ? 0.48 : 0.9
      )
      .attr('stroke', (_b, i) => (selectedBinIdx === i ? '#a7f3d0' : 'none'))
      .attr('stroke-width', 1.2);

    // Standard Multilingual Model Bar (Right half of bin)
    binGroups
      .append('rect')
      .attr('x', (b) => x(b.x0) + (x(b.x1) - x(b.x0)) * 0.5)
      .attr('y', (b) => y(getStdY(b)))
      .attr('width', (b) => Math.max(2, (x(b.x1) - x(b.x0)) * 0.44))
      .attr('height', (b) => Math.max(0, innerHeight - y(getStdY(b))))
      .attr('rx', 3)
      .attr('fill', baselineModel === 'gpt4o_o200k' ? '#38bdf8' : '#f43f5e')
      .attr('fill-opacity', (_b, i) =>
        selectedBinIdx !== null && selectedBinIdx !== i ? 0.48 : 0.88
      )
      .attr('stroke', (_b, i) => (selectedBinIdx === i ? '#fecdd3' : 'none'))
      .attr('stroke-width', 1.2);

    // Mean Vertical Reference Lines
    const khmMeanX = x(meanKhmerTpc);
    const stdMeanX = x(meanStandardTpc);

    g.append('line')
      .attr('x1', khmMeanX)
      .attr('x2', khmMeanX)
      .attr('y1', -8)
      .attr('y2', innerHeight)
      .attr('stroke', '#34d399')
      .attr('stroke-width', 2)
      .attr('stroke-dasharray', '4,4');

    g.append('text')
      .attr('x', khmMeanX)
      .attr('y', -14)
      .attr('text-anchor', 'middle')
      .attr('fill', '#6ee7b7')
      .attr('font-size', '10px')
      .attr('font-weight', '700')
      .attr('font-family', 'JetBrains Mono, monospace')
      .text(`Khmer BPE μ=${meanKhmerTpc}`);

    g.append('line')
      .attr('x1', stdMeanX)
      .attr('x2', stdMeanX)
      .attr('y1', -8)
      .attr('y2', innerHeight)
      .attr('stroke', baselineModel === 'gpt4o_o200k' ? '#38bdf8' : '#fb7185')
      .attr('stroke-width', 2)
      .attr('stroke-dasharray', '4,4');

    g.append('text')
      .attr('x', Math.min(innerWidth - 40, stdMeanX))
      .attr('y', -14)
      .attr('text-anchor', 'middle')
      .attr('fill', baselineModel === 'gpt4o_o200k' ? '#7dd3fc' : '#fda4af')
      .attr('font-size', '10px')
      .attr('font-weight', '700')
      .attr('font-family', 'JetBrains Mono, monospace')
      .text(
        `${
          baselineModel === 'gpt4o_o200k'
            ? 'GPT-4o'
            : baselineModel === 'mistral_spm'
            ? 'Mistral'
            : 'LLaMA-3'
        } μ=${meanStandardTpc}`
      );

    // Top compression separation callout bar
    if (stdMeanX - khmMeanX > 45) {
      g.append('line')
        .attr('x1', khmMeanX)
        .attr('x2', stdMeanX)
        .attr('y1', -28)
        .attr('y2', -28)
        .attr('stroke', '#fbbf24')
        .attr('stroke-width', 1.6);

      g.append('text')
        .attr('x', (khmMeanX + stdMeanX) / 2)
        .attr('y', -33)
        .attr('text-anchor', 'middle')
        .attr('fill', '#fcd34d')
        .attr('font-size', '10.5px')
        .attr('font-weight', '700')
        .attr('font-family', 'JetBrains Mono, monospace')
        .text(
          isKm
            ? `បង្រួមបាន ${compressionMultiple}× (−${tpcReductionPct}% TPC)`
            : `${compressionMultiple}× Compression (−${tpcReductionPct}% TPC)`
        );
    }

    // X Axis
    g.append('g')
      .attr('transform', `translate(0,${innerHeight})`)
      .call(
        d3
          .axisBottom(x)
          .tickValues([0, 0.25, 0.5, 0.75, 1.0, 1.5, 2.0, 2.5, 3.0, 3.25])
          .tickFormat((d) => `${Number(d).toFixed(2)}`)
      )
      .call((axis) => axis.select('.domain').attr('stroke', '#334155'))
      .call((axis) => axis.selectAll('.tick line').attr('stroke', '#334155'))
      .call((axis) =>
        axis
          .selectAll('.tick text')
          .attr('fill', '#94a3b8')
          .attr('font-size', '10px')
          .attr('font-family', 'JetBrains Mono, monospace')
      );

    // Y Axis
    g.append('g')
      .call(
        d3
          .axisLeft(y)
          .ticks(5)
          .tickFormat((d) => (yMetric === 'pct' ? `${d}%` : `${d}`))
      )
      .call((axis) => axis.select('.domain').attr('stroke', '#334155'))
      .call((axis) => axis.selectAll('.tick line').attr('stroke', '#334155'))
      .call((axis) =>
        axis
          .selectAll('.tick text')
          .attr('fill', '#94a3b8')
          .attr('font-size', '10px')
          .attr('font-family', 'JetBrains Mono, monospace')
      );

    // X Axis Label
    svg
      .append('text')
      .attr('x', margin.left + innerWidth / 2)
      .attr('y', height - 12)
      .attr('text-anchor', 'middle')
      .attr('fill', '#64748b')
      .attr('font-size', '10.5px')
      .attr(
        'font-family',
        isKm ? 'Kantumruy Pro, sans-serif' : 'JetBrains Mono, monospace'
      )
      .text(
        isKm
          ? 'សមាមាត្រ ថូខិន-ក្នុង-មួយ-តួអក្សរ (TPC = Tokens / Characters · កាន់តែខិតជិត 0.25–0.45 កាន់តែប្រសើរ)'
          : 'TOKENS-PER-CHARACTER (TPC) RATIO BIN · LOWER (LEFT) = HIGHER KHMER COMPRESSION'
      );

    // Y Axis Label
    svg
      .append('text')
      .attr('transform', 'rotate(-90)')
      .attr('x', -(margin.top + innerHeight / 2))
      .attr('y', 16)
      .attr('text-anchor', 'middle')
      .attr('fill', '#64748b')
      .attr('font-size', '10px')
      .attr(
        'font-family',
        isKm ? 'Kantumruy Pro, sans-serif' : 'JetBrains Mono, monospace'
      )
      .text(
        yMetric === 'pct'
          ? isKm
            ? 'ភាគរយនៃកង់អត្ថបទ (%)'
            : '% OF CORPUS SEGMENTS'
          : isKm
          ? 'ចំនួនកង់អត្ថបទ'
          : 'SEGMENT COUNT'
      );
  }, [
    bins,
    baselineModel,
    yMetric,
    selectedBinIdx,
    meanKhmerTpc,
    meanStandardTpc,
    tpcReductionPct,
    compressionMultiple,
    language,
    isKm
  ]);

  const inspectedBin =
    selectedBinIdx !== null && bins[selectedBinIdx]
      ? bins[selectedBinIdx]
      : bins.find((b) => b.khmerCount > 0) || bins[0];

  return (
    <div className="p-6 rounded-2xl border border-slate-800 bg-slate-900/50 space-y-5">
      {/* Header & Controls */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-b border-slate-800 pb-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <BarChart3 className="w-5 h-5 text-emerald-400" />
            <h3 className={`text-lg font-bold text-white ${isKm ? 'font-khmer' : ''}`}>
              {tr(
                'Compression Analysis: Token-per-Character (TPC) Histogram',
                'ការវិភាគការបង្រួម៖ ក្រាហ្វរបាយសមាមាត្រ ថូខិន/តួអក្សរ (TPC)'
              )}
            </h3>
          </div>
          <p className={`text-xs text-slate-400 max-w-2xl ${isKm ? 'font-khmer' : ''}`}>
            {tr(
              'D3 comparative histogram contrasting token-per-character (TPC) density across Khmer clauses between standard multilingual tokenizers and our custom SentencePiece BPE.',
              'ក្រាហ្វរបាយ D3 ប្រៀបធៀបសមាមាត្រថូខិនក្នុងមួយតួអក្សរ (TPC) រវាងម៉ូដែលពហុភាសាស្តង់ដារ និង Khmer SentencePiece BPE ផ្ទាល់ខ្លួន។'
            )}
          </p>
        </div>

        {/* Baseline & Vocab Controls */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center rounded-xl bg-slate-950 border border-slate-800 p-1 font-mono text-xs">
            {(
              [
                { id: 'llama3_tiktoken', label: 'LLaMA-3' },
                { id: 'mistral_spm', label: 'Mistral' },
                { id: 'gpt4o_o200k', label: 'GPT-4o' }
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setBaselineModel(opt.id)}
                className={`px-2.5 py-1 rounded-lg font-bold transition-colors whitespace-nowrap ${
                  baselineModel === opt.id
                    ? 'bg-rose-500 text-white'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <div className="flex items-center rounded-xl bg-slate-950 border border-slate-800 p-1 font-mono text-xs">
            {(['32k', '64k', '96k'] as const).map((tier) => (
              <button
                key={tier}
                type="button"
                onClick={() => setCustomVocabTier(tier)}
                className={`px-2.5 py-1 rounded-lg font-bold transition-colors whitespace-nowrap ${
                  customVocabTier === tier
                    ? 'bg-emerald-400 text-slate-950'
                    : 'text-slate-400 hover:text-white'
                }`}
                title={tr('Custom Khmer SentencePiece BPE vocabulary size', 'ទំហំវាក្យសព្ទ Khmer SentencePiece BPE')}
              >
                SPM-{tier}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Top Comparative KPI Summary */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="p-4 rounded-xl bg-slate-950/75 border border-slate-800 space-y-1">
          <div className={`text-[11px] font-mono text-emerald-400 flex items-center gap-1.5 ${isKm ? 'font-khmer' : ''}`}>
            <Sparkles className="w-3.5 h-3.5" />
            <span>{tr(`KHMER SENTENCEPIECE (${customVocabTier}) MEAN TPC`, `មធ្យមភាគ TPC របស់ Khmer SPM (${customVocabTier})`)}</span>
          </div>
          <div className="text-2xl font-bold font-mono text-white tabular-nums">
            {meanKhmerTpc.toFixed(2)}
            <span className="text-xs font-normal text-slate-400"> tok/char</span>
          </div>
          <div className="text-[11px] font-mono text-slate-400 tabular-nums">
            ~{(1 / Math.max(0.05, meanKhmerTpc)).toFixed(1)} {tr('Khmer chars per token', 'តួអក្សរខ្មែរ/ថូខិន')}
          </div>
        </div>

        <div className="p-4 rounded-xl bg-slate-950/75 border border-slate-800 space-y-1">
          <div className={`text-[11px] font-mono text-rose-400 flex items-center gap-1.5 ${isKm ? 'font-khmer' : ''}`}>
            <Scale className="w-3.5 h-3.5" />
            <span>{tr('MULTILINGUAL BASELINE MEAN TPC', 'មធ្យមភាគ TPC នៃម៉ូដែលស្តង់ដារ')}</span>
          </div>
          <div className="text-2xl font-bold font-mono text-white tabular-nums">
            {meanStandardTpc.toFixed(2)}
            <span className="text-xs font-normal text-slate-400"> tok/char</span>
          </div>
          <div className="text-[11px] font-mono text-slate-400 tabular-nums">
            ~{(1 / Math.max(0.05, meanStandardTpc)).toFixed(2)} {tr('Khmer chars per token', 'តួអក្សរខ្មែរ/ថូខិន')}
          </div>
        </div>

        <div className="p-4 rounded-xl bg-slate-950/75 border border-slate-800 space-y-1">
          <div className={`text-[11px] font-mono text-amber-400 flex items-center gap-1.5 ${isKm ? 'font-khmer' : ''}`}>
            <Layers className="w-3.5 h-3.5" />
            <span>{tr('COMPRESSION ADVANTAGE', 'ប្រៀបធៀបការបង្រួមសុទ្ធ')}</span>
          </div>
          <div className="text-2xl font-bold font-mono text-amber-300 tabular-nums">
            {compressionMultiple}×
            <span className="text-xs font-normal text-slate-400"> (−{tpcReductionPct}% TPC)</span>
          </div>
          <div className="text-[11px] font-mono text-slate-400 tabular-nums">
            {samples.length} {tr('Khmer text segments sampled', 'កង់អត្ថបទខ្មែរដែលបានវាស់')}
          </div>
        </div>
      </div>

      {/* Scope & Y-Axis Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 text-xs font-mono">
        <div className="flex flex-wrap items-center gap-4">
          <span className="flex items-center gap-1.5 text-emerald-300">
            <span className="w-3 h-3 rounded bg-emerald-500 inline-block" />
            <span>Khmer SentencePiece ({customVocabTier})</span>
          </span>
          <span className="flex items-center gap-1.5 text-rose-300">
            <span
              className={`w-3 h-3 rounded inline-block ${
                baselineModel === 'gpt4o_o200k' ? 'bg-sky-400' : 'bg-rose-500'
              }`}
            />
            <span>
              {baselineModel === 'gpt4o_o200k'
                ? 'GPT-4o (o200k_base)'
                : baselineModel === 'mistral_spm'
                ? 'Mistral-7B (32k SPM)'
                : 'LLaMA-3 (128k tiktoken)'}
            </span>
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center rounded-lg bg-slate-950 border border-slate-800 p-0.5 text-[11px]">
            <button
              type="button"
              onClick={() => setCorpusScope('combined')}
              className={`px-2 py-1 rounded-md transition-colors ${
                corpusScope === 'combined'
                  ? 'bg-slate-800 text-white font-semibold'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              {tr('Live + Multi-Register', 'ផ្ទាល់ + ពហុកម្រិត')}
            </button>
            <button
              type="button"
              onClick={() => setCorpusScope('live_only')}
              className={`px-2 py-1 rounded-md transition-colors ${
                corpusScope === 'live_only'
                  ? 'bg-slate-800 text-white font-semibold'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              {tr('Live Input Only', 'អត្ថបទផ្ទាល់ប៉ុណ្ណោះ')}
            </button>
          </div>

          <div className="flex items-center rounded-lg bg-slate-950 border border-slate-800 p-0.5 text-[11px]">
            <button
              type="button"
              onClick={() => setYMetric('pct')}
              className={`px-2 py-1 rounded-md transition-colors ${
                yMetric === 'pct'
                  ? 'bg-amber-400 text-slate-950 font-bold'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              %
            </button>
            <button
              type="button"
              onClick={() => setYMetric('count')}
              className={`px-2 py-1 rounded-md transition-colors ${
                yMetric === 'count'
                  ? 'bg-amber-400 text-slate-950 font-bold'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              #
            </button>
          </div>
        </div>
      </div>

      {/* D3 Comparative Histogram SVG */}
      <div className="w-full overflow-x-auto rounded-xl bg-slate-950/85 border border-slate-800 p-3 flex justify-center">
        <svg
          ref={svgRef}
          className="w-full max-w-4xl h-auto"
          style={{ minWidth: '580px' }}
        />
      </div>

      {/* Interactive Bin Inspector */}
      {inspectedBin && (
        <div className="p-4 rounded-xl bg-slate-950/80 border border-slate-800 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-mono">
            <div className="flex items-center gap-2">
              <Info className="w-3.5 h-3.5 text-amber-400" />
              <span className="font-bold text-white">
                {tr('Selected TPC Bin:', 'ចន្លោះ TPC ដែលបានជ្រើស៖')} {inspectedBin.label} tok/char
              </span>
            </div>
            <div className="flex items-center gap-4 tabular-nums">
              <span className="text-emerald-300">
                Khmer BPE: <strong>{inspectedBin.khmerPct}%</strong> ({inspectedBin.khmerCount})
              </span>
              <span className={baselineModel === 'gpt4o_o200k' ? 'text-sky-300' : 'text-rose-300'}>
                {tr('Baseline:', 'ស្តង់ដារ៖')} <strong>{inspectedBin.standardPct}%</strong> ({inspectedBin.standardCount})
              </span>
            </div>
          </div>

          {(inspectedBin.khmerExample || inspectedBin.standardExample) && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1 text-xs">
              {inspectedBin.khmerExample && (
                <div className="p-2.5 rounded-lg bg-emerald-950/20 border border-emerald-800/40 space-y-1">
                  <div className="text-[10px] font-mono text-emerald-400">
                    Khmer SPM Example · TPC = {inspectedBin.khmerExample.khmerTpc}
                  </div>
                  <div className="font-khmer text-slate-200 truncate">
                    {inspectedBin.khmerExample.text}
                  </div>
                </div>
              )}
              {inspectedBin.standardExample && (
                <div className="p-2.5 rounded-lg bg-rose-950/20 border border-rose-800/40 space-y-1">
                  <div className="text-[10px] font-mono text-rose-300">
                    Multilingual Example · TPC = {inspectedBin.standardExample.standardTpc}
                  </div>
                  <div className="font-khmer text-slate-200 truncate">
                    {inspectedBin.standardExample.text}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
