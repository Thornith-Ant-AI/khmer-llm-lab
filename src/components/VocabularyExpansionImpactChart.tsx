import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as d3 from 'd3';
import {
  Sparkles,
  TrendingUp,
  Layers,
  CheckCircle2,
  Cpu
} from 'lucide-react';
import { useLanguage } from '../contexts/LanguageContext';

type DomainMix = 'balanced' | 'literary_legal' | 'web_social';
type CandidateVocabK = 16 | 32 | 48 | 64 | 96;

interface DiscoveryCurvePoint {
  corpusTokensB: number;
  newUniquePerB: number; // New unique Khmer tokens discovered per 1B tokens (in thousands)
  cumulativeUniqueK: number; // Cumulative unique Khmer subwords discovered (in thousands)
  byteFallbackPct: number; // % of syllables needing byte fallback at selected vocab size
  charsPerToken: number;
}

const CORPUS_SCALE_TICKS_B = [1, 2, 5, 10, 15, 20, 30, 45, 60, 80, 100, 120] as const;
const CANDIDATE_VOCABS_K: CandidateVocabK[] = [16, 32, 48, 64, 96];

const DOMAIN_PARAMS: Record<
  DomainMix,
  {
    labelEn: string;
    labelKm: string;
    kScale: number;
    alpha: number;
    paliWeight: string;
  }
> = {
  balanced: {
    labelEn: 'Balanced Khmer + Code / EN',
    labelKm: 'ភាសាខ្មែរលាយ កូដ និងអង់គ្លេស',
    kScale: 19.5,
    alpha: 0.31,
    paliWeight: 'Moderate',
  },
  literary_legal: {
    labelEn: 'Literary & Legal (High Pali/Coeng)',
    labelKm: 'អក្សរសិល្ប៍ និងច្បាប់ (បាលី/ជើងច្រើន)',
    kScale: 24.2,
    alpha: 0.34,
    paliWeight: 'High',
  },
  web_social: {
    labelEn: 'Web Crawl & News (High Neologisms)',
    labelKm: 'ព័ត៌មានវេប និងបណ្ដាញសង្គម',
    kScale: 22.0,
    alpha: 0.36,
    paliWeight: 'Dynamic',
  },
};

export const VocabularyExpansionImpactChart: React.FC = () => {
  const { isKm, tr } = useLanguage();
  const svgRef = useRef<SVGSVGElement | null>(null);

  const [pretrainTargetB, setPretrainTargetB] = useState<number>(45);
  const [selectedVocabK, setSelectedVocabK] = useState<CandidateVocabK>(32);
  const [domainMix, setDomainMix] = useState<DomainMix>('balanced');
  const [hoveredIdx, setHoveredIdx] = useState<number>(7); // Default ~45B tokens

  const domainCfg = DOMAIN_PARAMS[domainMix];

  // Build Heaps' Law token discovery rate & saturation data
  const curveData = useMemo<DiscoveryCurvePoint[]>(() => {
    return CORPUS_SCALE_TICKS_B.map((tokensB) => {
      // Cumulative unique Khmer subwords discovered: V(N) = k * N^alpha
      const cumulativeUniqueK = Number(
        Math.min(135, domainCfg.kScale * Math.pow(tokensB, domainCfg.alpha)).toFixed(1)
      );

      // Derivative dV/dN = k * alpha * N^(alpha - 1), expressed in thousands of new unique tokens per 1B corpus tokens
      const newUniquePerB = Number(
        Math.max(
          0.08,
          domainCfg.kScale * domainCfg.alpha * Math.pow(tokensB, domainCfg.alpha - 1)
        ).toFixed(2)
      );

      // Byte-fallback fragmentation rate drops as selected vocab size covers discovered unique tokens
      const coverageRatio = Math.min(1, selectedVocabK / Math.max(12, cumulativeUniqueK));
      const byteFallbackPct = Number(
        Math.max(0.15, (1 - Math.pow(coverageRatio, 1.35)) * 14.5 + 0.18).toFixed(2)
      );

      // Effective chars/token improves with larger vocab before hitting diminishing returns
      const vocabBoost = Math.log2(selectedVocabK / 8) * 0.48;
      const corpusMaturity = Math.min(1, Math.log10(tokensB + 1) / 2.1);
      const charsPerToken = Number((1.95 + vocabBoost * (0.65 + 0.35 * corpusMaturity)).toFixed(2));

      return {
        corpusTokensB: tokensB,
        newUniquePerB,
        cumulativeUniqueK,
        byteFallbackPct,
        charsPerToken,
      };
    });
  }, [domainCfg, selectedVocabK]);

  // Recommend optimal vocabulary size based on pretraining target tokens & domain mix
  const recommendation = useMemo(() => {
    const projectedUniqueAtTarget =
      domainCfg.kScale * Math.pow(pretrainTargetB, domainCfg.alpha);
    let recommendedVocabK: CandidateVocabK = 32;
    if (projectedUniqueAtTarget <= 38) recommendedVocabK = 32;
    else if (projectedUniqueAtTarget <= 54) recommendedVocabK = 48;
    else if (projectedUniqueAtTarget <= 78) recommendedVocabK = 64;
    else recommendedVocabK = 96;

    if (pretrainTargetB <= 15 && domainMix !== 'literary_legal') {
      recommendedVocabK = 32;
    }

    // Embedding params overhead on a 1.5B model (d_model = 2048, tied/untied)
    const embedParamsM = Number(((recommendedVocabK * 1000 * 2048) / 1e6).toFixed(1));
    const embedSharePct = Number((((embedParamsM * 2) / 1500) * 100).toFixed(1));

    return {
      recommendedVocabK,
      projectedUniqueAtTarget: Number(projectedUniqueAtTarget.toFixed(1)),
      embedParamsM,
      embedSharePct,
    };
  }, [domainCfg, domainMix, pretrainTargetB]);

  const activePoint = curveData[Math.min(hoveredIdx, curveData.length - 1)] || curveData[0];

  // D3 Render Effect
  useEffect(() => {
    if (!svgRef.current || curveData.length === 0) return;

    const width = 880;
    const height = 340;
    const margin = { top: 28, right: 64, bottom: 48, left: 64 };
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

    const xScale = d3
      .scaleLinear()
      .domain([1, 120])
      .range([0, innerW]);

    const maxDiscovery = d3.max(curveData, (d) => d.newUniquePerB) || 8;
    const yLeft = d3
      .scaleLinear()
      .domain([0, Math.ceil(maxDiscovery * 1.15)])
      .nice()
      .range([innerH, 0]);

    const maxCumul = d3.max(curveData, (d) => d.cumulativeUniqueK) || 100;
    const yRight = d3
      .scaleLinear()
      .domain([0, Math.ceil(maxCumul * 1.15)])
      .nice()
      .range([innerH, 0]);

    // Horizontal grid lines
    g.append('g')
      .attr('stroke', '#1e293b')
      .attr('stroke-dasharray', '3,3')
      .call(
        d3
          .axisLeft(yLeft)
          .ticks(5)
          .tickSize(-innerW)
          .tickFormat(() => '')
      )
      .call((s) => s.select('.domain').remove());

    // Selected vocab cap horizontal threshold on right axis
    if (selectedVocabK <= yRight.domain()[1]) {
      const capY = yRight(selectedVocabK);
      g.append('line')
        .attr('x1', 0)
        .attr('x2', innerW)
        .attr('y1', capY)
        .attr('y2', capY)
        .attr('stroke', '#a78bfa')
        .attr('stroke-width', 1.4)
        .attr('stroke-dasharray', '5,4');

      g.append('text')
        .attr('x', innerW - 6)
        .attr('y', capY - 6)
        .attr('text-anchor', 'end')
        .attr('fill', '#c4b5fd')
        .attr('font-size', '10px')
        .attr('font-family', 'JetBrains Mono, monospace')
        .text(
          isKm
            ? `ដែនកំណត់វាក្យសព្ទ ${selectedVocabK}k`
            : `Selected Vocab Cap: ${selectedVocabK}k`
        );
    }

    // Target Pretraining Corpus Vertical Marker
    const targetX = xScale(pretrainTargetB);
    g.append('line')
      .attr('x1', targetX)
      .attr('x2', targetX)
      .attr('y1', 0)
      .attr('y2', innerH)
      .attr('stroke', '#f59e0b')
      .attr('stroke-width', 1.75)
      .attr('stroke-dasharray', '4,3');

    g.append('text')
      .attr('x', Math.min(innerW - 70, Math.max(40, targetX)))
      .attr('y', -10)
      .attr('text-anchor', 'middle')
      .attr('fill', '#fbbf24')
      .attr('font-size', '10.5px')
      .attr('font-weight', '700')
      .attr('font-family', 'JetBrains Mono, monospace')
      .text(
        isKm
          ? `គោលដៅបង្វឹក៖ ${pretrainTargetB}B ថូខិន`
          : `Pretrain Target: ${pretrainTargetB}B tokens`
      );

    // Gradient fill under New Unique Khmer Token Discovery curve
    const defs = svg.append('defs');
    const areaGrad = defs
      .append('linearGradient')
      .attr('id', 'vocab-discovery-area-grad')
      .attr('x1', '0%')
      .attr('y1', '0%')
      .attr('x2', '0%')
      .attr('y2', '100%');
    areaGrad.append('stop').attr('offset', '0%').attr('stop-color', '#34d399').attr('stop-opacity', 0.34);
    areaGrad.append('stop').attr('offset', '100%').attr('stop-color', '#34d399').attr('stop-opacity', 0.02);

    const areaGen = d3
      .area<DiscoveryCurvePoint>()
      .x((d) => xScale(d.corpusTokensB))
      .y0(innerH)
      .y1((d) => yLeft(d.newUniquePerB))
      .curve(d3.curveMonotoneX);

    g.append('path')
      .datum(curveData)
      .attr('fill', 'url(#vocab-discovery-area-grad)')
      .attr('d', areaGen);

    // Primary Curve: New Unique Khmer Token Discovery Rate (k / 1B tokens)
    const discoveryLine = d3
      .line<DiscoveryCurvePoint>()
      .x((d) => xScale(d.corpusTokensB))
      .y((d) => yLeft(d.newUniquePerB))
      .curve(d3.curveMonotoneX);

    g.append('path')
      .datum(curveData)
      .attr('fill', 'none')
      .attr('stroke', '#34d399')
      .attr('stroke-width', 2.8)
      .attr('d', discoveryLine);

    // Secondary Curve: Cumulative Unique Khmer Subwords (Right Axis)
    const cumulLine = d3
      .line<DiscoveryCurvePoint>()
      .x((d) => xScale(d.corpusTokensB))
      .y((d) => yRight(d.cumulativeUniqueK))
      .curve(d3.curveMonotoneX);

    g.append('path')
      .datum(curveData)
      .attr('fill', 'none')
      .attr('stroke', '#38bdf8')
      .attr('stroke-width', 2.2)
      .attr('stroke-dasharray', '6,3')
      .attr('d', cumulLine);

    // Axes
    g.append('g')
      .attr('transform', `translate(0,${innerH})`)
      .call(
        d3
          .axisBottom(xScale)
          .tickValues([1, 15, 30, 45, 60, 80, 100, 120])
          .tickFormat((d) => `${d}B`)
      )
      .call((s) => s.select('.domain').attr('stroke', '#475569'))
      .call((s) =>
        s
          .selectAll('text')
          .attr('fill', '#94a3b8')
          .attr('font-size', '11px')
          .attr('font-family', 'JetBrains Mono, monospace')
      );

    g.append('g')
      .call(d3.axisLeft(yLeft).ticks(5).tickFormat((d) => `${d}k`))
      .call((s) => s.select('.domain').attr('stroke', '#475569'))
      .call((s) =>
        s
          .selectAll('text')
          .attr('fill', '#6ee7b7')
          .attr('font-size', '11px')
          .attr('font-family', 'JetBrains Mono, monospace')
      );

    g.append('g')
      .attr('transform', `translate(${innerW},0)`)
      .call(d3.axisRight(yRight).ticks(5).tickFormat((d) => `${d}k`))
      .call((s) => s.select('.domain').attr('stroke', '#475569'))
      .call((s) =>
        s
          .selectAll('text')
          .attr('fill', '#7dd3fc')
          .attr('font-size', '11px')
          .attr('font-family', 'JetBrains Mono, monospace')
      );

    // Axis Titles
    g.append('text')
      .attr('x', innerW / 2)
      .attr('y', innerH + 38)
      .attr('text-anchor', 'middle')
      .attr('fill', '#94a3b8')
      .attr('font-size', '11px')
      .attr('font-family', isKm ? 'Kantumruy Pro, sans-serif' : 'JetBrains Mono, monospace')
      .text(
        isKm
          ? 'ទំហំសំណុំទិន្នន័យបង្វឹក (ពាន់លានថូខិន)'
          : 'Pretraining Corpus Size (Billion Tokens)'
      );

    g.append('text')
      .attr('transform', 'rotate(-90)')
      .attr('x', -innerH / 2)
      .attr('y', -46)
      .attr('text-anchor', 'middle')
      .attr('fill', '#34d399')
      .attr('font-size', '10.5px')
      .attr('font-family', 'JetBrains Mono, monospace')
      .text(
        isKm
          ? 'ថូខិនខ្មែរថ្មី / 1B ថូខិន'
          : 'New Unique Tokens / 1B Corpus'
      );

    g.append('text')
      .attr('transform', 'rotate(-90)')
      .attr('x', -innerH / 2)
      .attr('y', innerW + 50)
      .attr('text-anchor', 'middle')
      .attr('fill', '#38bdf8')
      .attr('font-size', '10.5px')
      .attr('font-family', 'JetBrains Mono, monospace')
      .text(
        isKm
          ? 'វាក្យសព្ទខ្មែរប្រមូលផ្តុំសរុប'
          : 'Cumulative Unique Khmer Tokens'
      );

    // Active hovered crosshair & dots
    if (activePoint) {
      const hx = xScale(activePoint.corpusTokensB);
      g.append('line')
        .attr('x1', hx)
        .attr('x2', hx)
        .attr('y1', 0)
        .attr('y2', innerH)
        .attr('stroke', '#cbd5e1')
        .attr('stroke-width', 1)
        .attr('stroke-opacity', 0.45);
    }

    // Interactive Data Points
    g.selectAll('.discovery-dot')
      .data(curveData)
      .join('circle')
      .attr('cx', (d) => xScale(d.corpusTokensB))
      .attr('cy', (d) => yLeft(d.newUniquePerB))
      .attr('r', (_d, i) => (i === hoveredIdx ? 6 : 3.5))
      .attr('fill', (_d, i) => (i === hoveredIdx ? '#fbbf24' : '#34d399'))
      .attr('stroke', '#020617')
      .attr('stroke-width', 1.5);

    g.selectAll('.cumul-dot')
      .data(curveData)
      .join('circle')
      .attr('cx', (d) => xScale(d.corpusTokensB))
      .attr('cy', (d) => yRight(d.cumulativeUniqueK))
      .attr('r', (_d, i) => (i === hoveredIdx ? 5.5 : 3))
      .attr('fill', (_d, i) => (i === hoveredIdx ? '#fbbf24' : '#38bdf8'))
      .attr('stroke', '#020617')
      .attr('stroke-width', 1.5);

    // Invisible hover hit-zones for smooth scrubbing across corpus ticks
    const stepW = innerW / curveData.length;
    g.selectAll('.hover-band')
      .data(curveData)
      .join('rect')
      .attr('x', (d) => Math.max(0, xScale(d.corpusTokensB) - stepW / 2))
      .attr('y', 0)
      .attr('width', stepW)
      .attr('height', innerH)
      .attr('fill', 'transparent')
      .style('cursor', 'crosshair')
      .on('mouseenter', (_event, d) => {
        const idx = curveData.findIndex((p) => p.corpusTokensB === d.corpusTokensB);
        if (idx >= 0) setHoveredIdx(idx);
      })
      .on('click', (_event, d) => {
        setPretrainTargetB(d.corpusTokensB);
      });
  }, [activePoint, curveData, hoveredIdx, isKm, pretrainTargetB, selectedVocabK]);

  return (
    <section className="p-5 sm:p-6 rounded-2xl border border-slate-800 bg-slate-900/50 space-y-5">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-b border-slate-800 pb-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2 text-xs font-semibold text-emerald-400 font-mono">
            <TrendingUp className="w-4 h-4 shrink-0" />
            <span>
              {tr('Vocabulary Expansion Impact (D3)', 'ឥទ្ធិពលនៃការពង្រីកវាក្យសព្ទ (D3)')}
            </span>
          </div>
          <h3 className={`text-lg font-bold text-white ${isKm ? 'font-khmer' : ''}`}>
            {tr(
              'New Unique Khmer Token Discovery vs. Pretraining Corpus Size',
              'ខ្សែកោងរកឃើញថូខិនខ្មែរថ្មីៗធៀបនឹងទំហំសំណុំទិន្នន័យបង្វឹក'
            )}
          </h3>
          <p className={`text-xs text-slate-400 max-w-3xl ${isKm ? 'font-khmer' : ''}`}>
            {tr(
              'Tracks diminishing returns in unique Khmer subword discovery as training tokens scale from 1B to 120B. Hover the curve to inspect marginal discovery, or click a point to set your pretraining budget.',
              'តាមដានអត្រាថយចុះនៃការរកឃើញថូខិនខ្មែរថ្មីនៅពេលទិន្នន័យកើនពី 1B ដល់ 120B ថូខិន ដើម្បីជ្រើសរើសទំហំវាក្យសព្ទល្អបំផុត។'
            )}
          </p>
        </div>

        {/* Recommendation Callout */}
        <div className="p-3.5 rounded-xl bg-slate-950 border border-emerald-500/40 shrink-0 space-y-1">
          <div className="flex items-center gap-1.5 text-[11px] font-mono text-emerald-300">
            <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
            <span>
              {tr(
                `Optimal Vocab @ ${pretrainTargetB}B Tokens`,
                `វាក្យសព្ទល្អបំផុត @ ${pretrainTargetB}B ថូខិន`
              )}
            </span>
          </div>
          <div className="text-xl font-bold font-mono tabular-nums text-white">
            {recommendation.recommendedVocabK}k{' '}
            <span className="text-xs font-normal text-slate-400">
              ({recommendation.embedSharePct}% {tr('of 1.5B params', 'នៃ 1.5B')})
            </span>
          </div>
        </div>
      </div>

      {/* Controls Row */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4 p-4 rounded-xl bg-slate-950/70 border border-slate-800">
        {/* Domain Mix */}
        <div className="space-y-2">
          <label className={`text-xs font-medium text-slate-300 block ${isKm ? 'font-khmer' : ''}`}>
            {tr('Corpus Domain Mix:', 'សមាសភាពប្រភេទអត្ថបទ៖')}
          </label>
          <select
            value={domainMix}
            onChange={(e) => setDomainMix(e.target.value as DomainMix)}
            className={`w-full px-3 py-2 rounded-lg bg-slate-900 border border-slate-800 text-xs text-white focus:outline-none focus:border-emerald-400 ${
              isKm ? 'font-khmer' : ''
            }`}
          >
            {Object.entries(DOMAIN_PARAMS).map(([key, cfg]) => (
              <option key={key} value={key}>
                {isKm ? cfg.labelKm : cfg.labelEn}
              </option>
            ))}
          </select>
        </div>

        {/* Pretraining Target Slider */}
        <div className="space-y-2">
          <div className="flex items-center justify-between text-xs">
            <span className={`text-slate-300 font-medium ${isKm ? 'font-khmer' : ''}`}>
              {tr('Pretraining Target:', 'គោលដៅទិន្នន័យបង្វឹក៖')}
            </span>
            <span className="font-mono font-bold text-amber-400 tabular-nums">
              {pretrainTargetB}B {tr('tokens', 'ថូខិន')}
            </span>
          </div>
          <input
            type="range"
            min={5}
            max={120}
            step={5}
            value={pretrainTargetB}
            onChange={(e) => setPretrainTargetB(Number(e.target.value))}
            className="w-full accent-amber-400 cursor-pointer"
          />
          <div className="flex justify-between text-[10px] font-mono text-slate-500">
            <span>5B</span>
            <span>30B</span>
            <span>60B</span>
            <span>120B</span>
          </div>
        </div>

        {/* Candidate Vocabulary Cap Selector */}
        <div className="space-y-2">
          <span className={`text-xs font-medium text-slate-300 block ${isKm ? 'font-khmer' : ''}`}>
            {tr('Evaluate Vocab Cap:', 'សាកល្បងទំហំវាក្យសព្ទ៖')}
          </span>
          <div className="grid grid-cols-5 gap-1">
            {CANDIDATE_VOCABS_K.map((cap) => (
              <button
                key={cap}
                type="button"
                onClick={() => setSelectedVocabK(cap)}
                className={`py-1.5 rounded-lg text-xs font-mono transition-colors ${
                  selectedVocabK === cap
                    ? 'bg-violet-400 text-slate-950 font-bold'
                    : 'bg-slate-900 border border-slate-800 text-slate-300 hover:text-white'
                }`}
              >
                {cap}k
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* D3 Chart SVG */}
      <div className="rounded-xl border border-slate-800 bg-slate-950 p-3 overflow-x-auto">
        <svg
          ref={svgRef}
          className="w-full h-auto min-w-[620px]"
          aria-label={tr(
            'D3 Vocabulary Expansion Impact Curve for Khmer Token Discovery',
            'ក្រាហ្វ D3 បង្ហាញឥទ្ធិពលនៃការពង្រីកវាក្យសព្ទខ្មែរ'
          )}
        />
        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 px-2 border-t border-slate-800/80 text-[11px] font-mono text-slate-400">
          <div className="flex flex-wrap items-center gap-4">
            <span className="text-emerald-300">
              {tr('— New Unique Tokens / 1B', '— ថូខិនថ្មី / 1B')}
            </span>
            <span className="text-sky-300">
              {tr('-- Cumulative Unique Subwords', '-- វាក្យសព្ទប្រមូលផ្តុំសរុប')}
            </span>
            <span className="text-violet-300">
              {tr(`-- ${selectedVocabK}k Vocab Cap`, `-- ដែនកំណត់ ${selectedVocabK}k`)}
            </span>
          </div>
          <span className="text-slate-500">
            {tr('Click any curve point to set target', 'ចុចលើចំណុចណាមួយដើម្បីកំណត់គោលដៅ')}
          </span>
        </div>
      </div>

      {/* Live Hovered Inspection Metrics */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="p-3.5 rounded-xl bg-slate-950 border border-slate-800 space-y-1">
          <div className="text-[11px] font-mono text-slate-400">
            {tr('INSPECTED CORPUS SCALE', 'ទំហំទិន្នន័យកំពុងមើល')}
          </div>
          <div className="text-lg font-bold font-mono tabular-nums text-white">
            {activePoint.corpusTokensB}B{' '}
            <span className="text-xs font-normal text-slate-400">{tr('tokens', 'ថូខិន')}</span>
          </div>
        </div>

        <div className="p-3.5 rounded-xl bg-slate-950 border border-slate-800 space-y-1">
          <div className="text-[11px] font-mono text-slate-400">
            {tr('MARGINAL DISCOVERY RATE', 'អត្រារកឃើញថូខិនថ្មី')}
          </div>
          <div className="text-lg font-bold font-mono tabular-nums text-emerald-400">
            +{activePoint.newUniquePerB}k{' '}
            <span className="text-xs font-normal text-slate-400">/ 1B</span>
          </div>
        </div>

        <div className="p-3.5 rounded-xl bg-slate-950 border border-slate-800 space-y-1">
          <div className="text-[11px] font-mono text-slate-400">
            {tr('CUMULATIVE UNIQUE KHMER', 'ថូខិនខ្មែរប្រមូលផ្តុំ')}
          </div>
          <div className="text-lg font-bold font-mono tabular-nums text-sky-400">
            {activePoint.cumulativeUniqueK}k{' '}
            <span className="text-xs font-normal text-slate-400">{tr('subwords', 'អនុពាក្យ')}</span>
          </div>
        </div>

        <div className="p-3.5 rounded-xl bg-slate-950 border border-slate-800 space-y-1">
          <div className="text-[11px] font-mono text-slate-400">
            {tr(`BYTE FALLBACK @ ${selectedVocabK}K`, `អត្រាបំបែកបៃ @ ${selectedVocabK}K`)}
          </div>
          <div className="text-lg font-bold font-mono tabular-nums text-amber-400">
            {activePoint.byteFallbackPct}%{' '}
            <span className="text-xs font-normal text-slate-400">
              ({activePoint.charsPerToken} ch/tok)
            </span>
          </div>
        </div>
      </div>

      {/* Researcher Takeaway Footer */}
      <div className={`flex items-start gap-2.5 p-3.5 rounded-xl bg-slate-950/60 border border-slate-800 text-xs text-slate-300 ${isKm ? 'font-khmer leading-relaxed' : ''}`}>
        <Sparkles className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
        <p>
          {isKm
            ? `សម្រាប់គោលដៅបង្វឹក ${pretrainTargetB}B ថូខិន វាក្យសព្ទសរុបកើនដល់ ~${recommendation.projectedUniqueAtTarget}k ទម្រង់ខ្មែរ។ ការជ្រើសរើសទំហំ ${recommendation.recommendedVocabK}k (${recommendation.embedParamsM}M input embedding params) ផ្តល់តុល្យភាពល្អបំផុតរវាងការបង្រួម Coeng និងថ្លៃគណនា Softmax។`
            : `At ${pretrainTargetB}B pretraining tokens, Khmer unique subword saturation approaches ~${recommendation.projectedUniqueAtTarget}k distinct units. Choosing a ${recommendation.recommendedVocabK}k vocabulary (${recommendation.embedParamsM}M input embedding parameters, ${recommendation.embedSharePct}% of a 1.5B model) balances Coeng syllable compression against output softmax FLOPs.`}
        </p>
      </div>
    </section>
  );
};
