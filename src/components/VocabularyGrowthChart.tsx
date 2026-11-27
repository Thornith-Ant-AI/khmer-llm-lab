import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as d3 from 'd3';
import {
  TrendingUp,
  Layers,
  Sparkles,
  Database,
  Info
} from 'lucide-react';
import { useLanguage } from '../contexts/LanguageContext';

type GrowthViewMode = 'cumulative' | 'marginal';
type TokenizerStrategyId = 'khmer_syllable_spm' | 'bilingual_64k' | 'raw_bpe';

interface GrowthCurvePoint {
  datasetCharsB: number;
  corpusSizeGB: number;
  khmerSyllableVocabK: number;
  bilingualVocabK: number;
  rawBpeVocabK: number;
  marginalNewTokensK: number;
  compressionRatio: number;
  charsPerToken: number;
}

const DATASET_SIZES_B = [0.5, 1, 2, 4, 8, 12, 18, 25, 35, 50, 65, 80] as const;

export const VocabularyGrowthChart: React.FC = () => {
  const { language, isKm, tr } = useLanguage();

  const [viewMode, setViewMode] = useState<GrowthViewMode>('cumulative');
  const [strategy, setStrategy] = useState<TokenizerStrategyId>('khmer_syllable_spm');
  const [targetVocabCapK, setTargetVocabCapK] = useState<number>(32);
  const [hoveredIdx, setHoveredIdx] = useState<number>(5); // Default inspect ~12B chars

  const svgRef = useRef<SVGSVGElement | null>(null);

  const curveData = useMemo<GrowthCurvePoint[]>(() => {
    return DATASET_SIZES_B.map((charsB, idx) => {
      // UTF-8 Khmer averages ~2.7 bytes per char (including spaces/punctuation)
      const corpusSizeGB = Number((charsB * 2.7).toFixed(1));

      // Heaps' Law subword saturation profiles (in thousands of unique tokens)
      const khmerSyllableVocabK = Number(
        Math.min(72, 16.5 * Math.pow(charsB, 0.24) + 2.4).toFixed(1)
      );
      const bilingualVocabK = Number(
        Math.min(115, 25.0 * Math.pow(charsB, 0.29) + 4.0).toFixed(1)
      );
      const rawBpeVocabK = Number(
        Math.min(128, 11.2 * Math.pow(charsB, 0.44) + 1.8).toFixed(1)
      );

      const activeVocab =
        strategy === 'bilingual_64k'
          ? bilingualVocabK
          : strategy === 'raw_bpe'
          ? rawBpeVocabK
          : khmerSyllableVocabK;

      const prevCharsB = idx > 0 ? DATASET_SIZES_B[idx - 1] : 0.1;
      const prevVocab =
        idx === 0
          ? 8.5
          : strategy === 'bilingual_64k'
          ? 25.0 * Math.pow(prevCharsB, 0.29) + 4.0
          : strategy === 'raw_bpe'
          ? 11.2 * Math.pow(prevCharsB, 0.44) + 1.8
          : 16.5 * Math.pow(prevCharsB, 0.24) + 2.4;

      const deltaChars = Math.max(0.4, charsB - prevCharsB);
      const marginalNewTokensK = Number(
        Math.max(0.08, (activeVocab - prevVocab) / deltaChars).toFixed(2)
      );

      // Effective compression ratio improves with vocab coverage until saturation
      const cappedVocab = Math.min(activeVocab, targetVocabCapK);
      const vocabCoverageFactor = 1 - Math.exp(-cappedVocab / 18);
      const baseCompression =
        strategy === 'raw_bpe' ? 1.85 : strategy === 'bilingual_64k' ? 4.35 : 4.85;
      const compressionRatio = Number((1.4 + baseCompression * vocabCoverageFactor).toFixed(2));
      const charsPerToken = Number(
        (strategy === 'raw_bpe' ? 1.35 + vocabCoverageFactor * 0.9 : 1.7 + vocabCoverageFactor * 1.95).toFixed(2)
      );

      return {
        datasetCharsB: charsB,
        corpusSizeGB,
        khmerSyllableVocabK,
        bilingualVocabK,
        rawBpeVocabK,
        marginalNewTokensK,
        compressionRatio,
        charsPerToken
      };
    });
  }, [strategy, targetVocabCapK]);

  // Compute embedding footprint for 1.5B (d=2048) & 3B (d=2560) in BF16 (2 bytes * 2 tied/untied or input+lm_head)
  const embeddingFootprint = useMemo(() => {
    const vocabCount = targetVocabCapK * 1000;
    const paramsM_1_5b = Number(((vocabCount * 2048) / 1e6).toFixed(1));
    const memMB_1_5b = Number(((vocabCount * 2048 * 2 * 2) / (1024 * 1024)).toFixed(0)); // input embed + output head BF16
    const memPctOf1_5B = Number(((paramsM_1_5b * 2 / 1500) * 100).toFixed(1));
    return { paramsM_1_5b, memMB_1_5b, memPctOf1_5B };
  }, [targetVocabCapK]);

  // Optimal saturation dataset slice where marginal new tokens fall below 0.35k / B chars
  const optimalPoint = useMemo(() => {
    const elbow = curveData.find((p) => p.marginalNewTokensK <= 0.45);
    return elbow || curveData[Math.floor(curveData.length * 0.6)];
  }, [curveData]);

  // D3 Render Effect
  useEffect(() => {
    if (!svgRef.current || curveData.length === 0) return;

    const svg = d3.select(svgRef.current);
    svg.selectAll('*').remove();

    const width = 760;
    const height = 310;
    const margin = { top: 34, right: 58, bottom: 48, left: 58 };
    const innerWidth = width - margin.left - margin.right;
    const innerHeight = height - margin.top - margin.bottom;

    svg.attr('viewBox', `0 0 ${width} ${height}`);

    const g = svg
      .append('g')
      .attr('transform', `translate(${margin.left},${margin.top})`);

    const x = d3.scaleLinear().domain([0, 82]).range([0, innerWidth]);

    // Gridlines
    const yLeft = d3
      .scaleLinear()
      .domain(
        viewMode === 'cumulative'
          ? [0, 125]
          : [0, Math.max(4, (d3.max(curveData, (d) => d.marginalNewTokensK) ?? 8) * 1.15)]
      )
      .nice()
      .range([innerHeight, 0]);

    const yRight = d3.scaleLinear().domain([1.5, 7.0]).range([innerHeight, 0]);

    g.append('g')
      .selectAll('line')
      .data(yLeft.ticks(5))
      .enter()
      .append('line')
      .attr('x1', 0)
      .attr('x2', innerWidth)
      .attr('y1', (d) => yLeft(d))
      .attr('y2', (d) => yLeft(d))
      .attr('stroke', 'rgba(148, 163, 184, 0.14)')
      .attr('stroke-dasharray', '3,3');

    if (viewMode === 'cumulative') {
      // Shaded saturation zone beyond targetVocabCapK
      const capY = yLeft(targetVocabCapK);
      g.append('line')
        .attr('x1', 0)
        .attr('x2', innerWidth)
        .attr('y1', capY)
        .attr('y2', capY)
        .attr('stroke', '#fbbf24')
        .attr('stroke-width', 1.6)
        .attr('stroke-dasharray', '5,4');

      g.append('text')
        .attr('x', innerWidth - 4)
        .attr('y', Math.max(12, capY - 6))
        .attr('text-anchor', 'end')
        .attr('fill', '#fde68a')
        .attr('font-size', '10px')
        .attr('font-weight', '700')
        .attr('font-family', 'JetBrains Mono, monospace')
        .text(
          isKm
            ? `ដែនកំណត់វាក្យសព្ទគោលដៅ (${targetVocabCapK}k)`
            : `TARGET VOCAB CAP (${targetVocabCapK}k tokens)`
        );

      // 3 Strategy Vocab Growth Curves
      const makeLine = (accessor: (d: GrowthCurvePoint) => number) =>
        d3
          .line<GrowthCurvePoint>()
          .x((d) => x(d.datasetCharsB))
          .y((d) => yLeft(accessor(d)))
          .curve(d3.curveMonotoneX);

      // Raw Byte-BPE Curve (Rose)
      g.append('path')
        .datum(curveData)
        .attr('fill', 'none')
        .attr('stroke', '#f43f5e')
        .attr('stroke-width', strategy === 'raw_bpe' ? 2.8 : 1.6)
        .attr('stroke-opacity', strategy === 'raw_bpe' ? 1 : 0.45)
        .attr('stroke-dasharray', '4,3')
        .attr('d', makeLine((d) => d.rawBpeVocabK));

      // Bilingual 64k Curve (Cyan)
      g.append('path')
        .datum(curveData)
        .attr('fill', 'none')
        .attr('stroke', '#22d3ee')
        .attr('stroke-width', strategy === 'bilingual_64k' ? 2.8 : 1.8)
        .attr('stroke-opacity', strategy === 'bilingual_64k' ? 1 : 0.55)
        .attr('d', makeLine((d) => d.bilingualVocabK));

      // Khmer Syllable SPM Curve (Emerald)
      g.append('path')
        .datum(curveData)
        .attr('fill', 'none')
        .attr('stroke', '#10b981')
        .attr('stroke-width', strategy === 'khmer_syllable_spm' ? 3 : 2)
        .attr('stroke-opacity', strategy === 'khmer_syllable_spm' ? 1 : 0.6)
        .attr('d', makeLine((d) => d.khmerSyllableVocabK));
    } else {
      // Marginal New Unique Tokens Added per +1B chars (Bars)
      const barW = Math.max(12, innerWidth / curveData.length - 10);
      g.selectAll('.marginal-bar')
        .data(curveData)
        .enter()
        .append('rect')
        .attr('class', 'marginal-bar')
        .attr('x', (d) => x(d.datasetCharsB) - barW / 2)
        .attr('y', (d) => yLeft(d.marginalNewTokensK))
        .attr('width', barW)
        .attr('height', (d) => Math.max(2, innerHeight - yLeft(d.marginalNewTokensK)))
        .attr('rx', 4)
        .attr('fill', (d, i) =>
          i === hoveredIdx
            ? '#fbbf24'
            : d.marginalNewTokensK <= 0.45
            ? '#10b981'
            : '#0ea5e9'
        )
        .attr('fill-opacity', (_d, i) => (i === hoveredIdx ? 0.95 : 0.72));
    }

    // Right-axis Compression Gain Curve (dashed Amber)
    const compLine = d3
      .line<GrowthCurvePoint>()
      .x((d) => x(d.datasetCharsB))
      .y((d) => yRight(d.compressionRatio))
      .curve(d3.curveMonotoneX);

    g.append('path')
      .datum(curveData)
      .attr('fill', 'none')
      .attr('stroke', '#f59e0b')
      .attr('stroke-width', 2.2)
      .attr('stroke-dasharray', '6,3')
      .attr('d', compLine);

    // Interactive Hover / Click Slice Points
    const safeIdx = Math.min(curveData.length - 1, Math.max(0, hoveredIdx));
    const activePt = curveData[safeIdx];
    const activeX = x(activePt.datasetCharsB);

    g.append('line')
      .attr('x1', activeX)
      .attr('x2', activeX)
      .attr('y1', 0)
      .attr('y2', innerHeight)
      .attr('stroke', 'rgba(255, 255, 255, 0.35)')
      .attr('stroke-width', 1.4);

    // Invisible hit zones for smooth scrubbing across dataset sizes
    g.selectAll('.hit-zone')
      .data(curveData)
      .enter()
      .append('rect')
      .attr('x', (d) => x(d.datasetCharsB) - 22)
      .attr('y', 0)
      .attr('width', 44)
      .attr('height', innerHeight)
      .attr('fill', 'transparent')
      .style('cursor', 'pointer')
      .on('mouseenter', (_e, d) => {
        const idx = curveData.findIndex((p) => p.datasetCharsB === d.datasetCharsB);
        if (idx >= 0) setHoveredIdx(idx);
      })
      .on('click', (_e, d) => {
        const idx = curveData.findIndex((p) => p.datasetCharsB === d.datasetCharsB);
        if (idx >= 0) setHoveredIdx(idx);
      });

    // Axes
    g.append('g')
      .attr('transform', `translate(0,${innerHeight})`)
      .call(
        d3
          .axisBottom(x)
          .tickValues([1, 8, 18, 25, 35, 50, 65, 80])
          .tickFormat((d) => `${d}B`)
      )
      .call((axis) => axis.select('.domain').attr('stroke', '#334155'))
      .call((axis) => axis.selectAll('.tick text').attr('fill', '#94a3b8').attr('font-size', '10px').attr('font-family', 'JetBrains Mono, monospace'));

    g.append('g')
      .call(
        d3
          .axisLeft(yLeft)
          .ticks(5)
          .tickFormat((d) => `${d}k`)
      )
      .call((axis) => axis.select('.domain').attr('stroke', '#334155'))
      .call((axis) => axis.selectAll('.tick text').attr('fill', '#6ee7b7').attr('font-size', '10px').attr('font-family', 'JetBrains Mono, monospace'));

    g.append('g')
      .attr('transform', `translate(${innerWidth},0)`)
      .call(
        d3
          .axisRight(yRight)
          .ticks(5)
          .tickFormat((d) => `${d}×`)
      )
      .call((axis) => axis.select('.domain').attr('stroke', '#334155'))
      .call((axis) => axis.selectAll('.tick text').attr('fill', '#fcd34d').attr('font-size', '10px').attr('font-family', 'JetBrains Mono, monospace'));

    // Axis Titles
    svg
      .append('text')
      .attr('x', margin.left + innerWidth / 2)
      .attr('y', height - 10)
      .attr('text-anchor', 'middle')
      .attr('fill', '#64748b')
      .attr('font-size', '10px')
      .attr('font-family', isKm ? 'Kantumruy Pro, sans-serif' : 'JetBrains Mono, monospace')
      .text(
        isKm
          ? 'ទំហំសំណុំទិន្នន័យបង្វឹកខ្មែរ (ពាន់លានតួអក្សរ) · ចុច ឬដាក់ម៉ៅដើម្បីពិនិត្យចំណុច'
          : 'KHMER CORPUS DATASET SIZE (BILLION CHARACTERS) · HOVER OR CLICK TO INSPECT'
      );

    svg
      .append('text')
      .attr('transform', 'rotate(-90)')
      .attr('x', -(margin.top + innerHeight / 2))
      .attr('y', 16)
      .attr('text-anchor', 'middle')
      .attr('fill', '#6ee7b7')
      .attr('font-size', '10px')
      .attr('font-family', isKm ? 'Kantumruy Pro, sans-serif' : 'JetBrains Mono, monospace')
      .text(
        viewMode === 'cumulative'
          ? isKm
            ? 'ថូខិនប្លែកគ្នាសរុប (k)'
            : 'UNIQUE TOKENS DISCOVERED (k)'
          : isKm
          ? 'ថូខិនថ្មីបន្ថែម / 1B តួអក្សរ (k)'
          : 'NEW TOKENS ADDED / 1B CHARS (k)'
      );
  }, [curveData, viewMode, strategy, targetVocabCapK, hoveredIdx, language, isKm]);

  const inspected = curveData[Math.min(curveData.length - 1, Math.max(0, hoveredIdx))];
  const inspectedVocab =
    strategy === 'bilingual_64k'
      ? inspected.bilingualVocabK
      : strategy === 'raw_bpe'
      ? inspected.rawBpeVocabK
      : inspected.khmerSyllableVocabK;

  return (
    <section className="p-6 rounded-2xl border border-slate-800 bg-slate-900/50 space-y-5">
      {/* Header & View Mode Controls */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-b border-slate-800 pb-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <TrendingUp className="w-5 h-5 text-emerald-400 shrink-0" />
            <h3 className={`text-lg font-bold text-white ${isKm ? 'font-khmer' : ''}`}>
              {tr(
                'Vocabulary Growth vs. Dataset Size (Heaps’ Law Trade-Off)',
                'ការកើនឡើងវាក្យសព្ទ ធៀបនឹង ទំហំសំណុំទិន្នន័យ (តុល្យភាពទំហំ និងការបង្រួម)'
              )}
            </h3>
          </div>
          <p className={`text-xs text-slate-400 max-w-2xl ${isKm ? 'font-khmer' : ''}`}>
            {tr(
              'D3 curve modeling new unique Khmer subword tokens discovered as dataset size scales—helping balance compression gains against embedding parameter overhead.',
              'ក្រាហ្វ D3 បង្ហាញពីចំនួនថូខិនខ្មែរថ្មីៗដែលកើនឡើងតាមទំហំទិន្នន័យ ដើម្បីជួយអ្នកស្រាវជ្រាវថ្លឹងថ្លែងរវាងទំហំវាក្យសព្ទ និងប្រសិទ្ធភាពបង្រួម។'
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0 self-start lg:self-auto">
          <div className="flex items-center rounded-xl bg-slate-950 border border-slate-800 p-1 font-mono text-xs">
            <button
              type="button"
              onClick={() => setViewMode('cumulative')}
              className={`px-3 py-1 rounded-lg font-bold transition-colors whitespace-nowrap ${
                viewMode === 'cumulative'
                  ? 'bg-emerald-400 text-slate-950'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              {tr('Vocab Growth', 'ការកើនវាក្យសព្ទ')}
            </button>
            <button
              type="button"
              onClick={() => setViewMode('marginal')}
              className={`px-3 py-1 rounded-lg font-bold transition-colors whitespace-nowrap ${
                viewMode === 'marginal'
                  ? 'bg-amber-400 text-slate-950'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              {tr('Marginal Yield', 'ថូខិនថ្មីបន្ថែម')}
            </button>
          </div>
        </div>
      </div>

      {/* Strategy & Vocab Cap Controls */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="p-4 rounded-xl bg-slate-950/75 border border-slate-800 space-y-2">
          <div className={`text-xs font-semibold text-slate-300 flex items-center gap-1.5 ${isKm ? 'font-khmer' : ''}`}>
            <Layers className="w-3.5 h-3.5 text-cyan-400" />
            <span>{tr('Tokenizer Subword Strategy', 'យុទ្ធសាស្ត្របំបែកអនុពាក្យ Tokenizer')}</span>
          </div>
          <div className="grid grid-cols-3 gap-1.5 font-mono text-[11px]">
            {(
              [
                { id: 'khmer_syllable_spm', label: tr('Khmer Syllable SPM', 'SPM ព្យាង្គខ្មែរ') },
                { id: 'bilingual_64k', label: tr('Bilingual KH+EN', 'ទ្វេភាសា KH+EN') },
                { id: 'raw_bpe', label: tr('Unconstrained BPE', 'BPE ទូទៅ') }
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setStrategy(opt.id)}
                className={`py-1.5 px-2 rounded-lg font-semibold transition-colors truncate ${
                  strategy === opt.id
                    ? 'bg-cyan-400 text-slate-950 font-bold'
                    : 'bg-slate-900 border border-slate-800 text-slate-400 hover:text-white'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        <div className="p-4 rounded-xl bg-slate-950/75 border border-slate-800 space-y-2">
          <div className="flex items-center justify-between text-xs">
            <span className={`text-slate-300 font-semibold flex items-center gap-1.5 ${isKm ? 'font-khmer' : ''}`}>
              <Sparkles className="w-3.5 h-3.5 text-amber-400" />
              <span>{tr('Target Vocabulary Budget Cap', 'កម្រិតថវិកាវាក្យសព្ទគោលដៅ')}</span>
            </span>
            <span className="font-mono font-bold text-amber-300 tabular-nums">
              {targetVocabCapK},000 tokens
            </span>
          </div>
          <input
            type="range"
            min={16}
            max={96}
            step={4}
            value={targetVocabCapK}
            onChange={(e) => setTargetVocabCapK(Number(e.target.value))}
            className="w-full accent-amber-400 cursor-pointer"
          />
          <div className="flex justify-between text-[11px] font-mono text-slate-500 tabular-nums">
            <span>
              {tr('Embed params (1.5B):', 'ប៉ារ៉ាម៉ែត្រ Embed៖')} {embeddingFootprint.paramsM_1_5b}M ({embeddingFootprint.memPctOf1_5B}%)
            </span>
            <span>~{embeddingFootprint.memMB_1_5b} MB BF16</span>
          </div>
        </div>
      </div>

      {/* Legend */}
      <div className="flex flex-wrap items-center justify-between gap-3 text-xs font-mono">
        <div className="flex flex-wrap items-center gap-4">
          <span className="flex items-center gap-1.5 text-emerald-300">
            <span className="w-3 h-0.5 bg-emerald-400 inline-block" />
            <span>Khmer Syllable SPM</span>
          </span>
          <span className="flex items-center gap-1.5 text-cyan-300">
            <span className="w-3 h-0.5 bg-cyan-400 inline-block" />
            <span>Bilingual KH+EN</span>
          </span>
          <span className="flex items-center gap-1.5 text-rose-300">
            <span className="w-3 h-0.5 bg-rose-400 inline-block" />
            <span>Unconstrained BPE</span>
          </span>
          <span className="flex items-center gap-1.5 text-amber-300">
            <span className="w-3 h-0.5 bg-amber-400 inline-block" />
            <span>{tr('Compression (×)', 'ការបង្រួម (×)')}</span>
          </span>
        </div>

        <span className="text-[11px] text-slate-400 tabular-nums">
          {tr('Saturation elbow:', 'ចំណុចតិត្ថិភាព៖')} ~{optimalPoint.datasetCharsB}B {tr('chars', 'តួអក្សរ')}
        </span>
      </div>

      {/* D3 SVG Canvas */}
      <div className="w-full overflow-x-auto rounded-xl bg-slate-950/85 border border-slate-800 p-3 flex justify-center">
        <svg
          ref={svgRef}
          className="w-full max-w-4xl h-auto"
          style={{ minWidth: '560px' }}
        />
      </div>

      {/* Interactive Slice Inspector */}
      <div className="p-4 rounded-xl bg-slate-950/80 border border-slate-800 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex items-center gap-2.5 text-xs font-mono">
          <Database className="w-4 h-4 text-emerald-400 shrink-0" />
          <span className="text-white font-bold">
            {inspected.datasetCharsB}B {tr('Khmer Chars', 'តួអក្សរខ្មែរ')} ({inspected.corpusSizeGB} GB)
          </span>
          <span className="text-slate-600">·</span>
          <span className="text-slate-400 flex items-center gap-1">
            <Info className="w-3.5 h-3.5 text-amber-400" />
            <span>
              {tr('Marginal gain:', 'កំណើនថ្មី៖')} +{inspected.marginalNewTokensK}k/B
            </span>
          </span>
        </div>

        <div className="grid grid-cols-3 gap-4 text-xs font-mono tabular-nums shrink-0">
          <div>
            <div className="text-[10px] text-slate-500">{tr('Unique Tokens', 'ថូខិនប្លែកគ្នា')}</div>
            <div className="text-emerald-300 font-bold">{inspectedVocab}k</div>
          </div>
          <div>
            <div className="text-[10px] text-slate-500">{tr('Compression', 'ការបង្រួម')}</div>
            <div className="text-amber-300 font-bold">{inspected.compressionRatio}×</div>
          </div>
          <div>
            <div className="text-[10px] text-slate-500">{tr('Chars / Token', 'តួអក្សរ/ថូខិន')}</div>
            <div className="text-cyan-300 font-bold">{inspected.charsPerToken}</div>
          </div>
        </div>
      </div>
    </section>
  );
};
