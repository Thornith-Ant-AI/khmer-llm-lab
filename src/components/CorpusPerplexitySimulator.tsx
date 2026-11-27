import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as d3 from 'd3';
import {
  TrendingDown,
  Sparkles,
  ShieldCheck,
  AlertTriangle,
  Sliders
} from 'lucide-react';
import { useLanguage } from '../contexts/LanguageContext';

interface CorpusPerplexitySimulatorProps {
  targetCorpusB: number;
  tier1Weight: number;
  tier2Weight: number;
  tier3Weight: number;
  tier4Weight: number;
}

interface PerplexityPoint {
  tokensB: number;
  pplCurrentMix: number;
  pplTier1Gold: number;
  pplTier2Editorial: number;
  pplRawUncleaned: number;
  qualityDividendPpl: number;
}

const TOKEN_SCALE_AXIS_B = [5, 10, 15, 20, 30, 40, 50, 65, 80, 100, 120];

function computeProjectedPerplexity(
  tokensB: number,
  irreducibleLoss: number,
  scaleCoeff: number,
  decayAlpha: number,
  purityFactor: number
): number {
  const effectiveTokens = Math.max(1, tokensB * Math.max(0.25, purityFactor));
  // Lower purity inflates entropy floor due to broken Unicode / spam hallucinations
  const noiseFloorPenalty = (1 - purityFactor) * 0.68;
  const crossEntropyLoss =
    irreducibleLoss + noiseFloorPenalty + scaleCoeff / Math.pow(effectiveTokens, decayAlpha);
  return Number(Math.min(32, Math.exp(crossEntropyLoss)).toFixed(2));
}

export const CorpusPerplexitySimulator: React.FC<CorpusPerplexitySimulatorProps> = ({
  targetCorpusB,
  tier1Weight,
  tier2Weight,
  tier3Weight,
  tier4Weight
}) => {
  const { language, isKm, tr } = useLanguage();

  const [cleaningPurityPct, setCleaningPurityPct] = useState<number>(92);
  const [showAllTierCurves, setShowAllTierCurves] = useState<boolean>(true);
  const [hoveredTokensIdx, setHoveredTokensIdx] = useState<number | null>(null);

  const svgRef = useRef<SVGSVGElement | null>(null);

  // Compute normalized quality mix and D3 curve points
  const { curveData, mixSummary } = useMemo(() => {
    const totalWeight = Math.max(1, tier1Weight + tier2Weight + tier3Weight + tier4Weight);
    const w1 = tier1Weight / totalWeight;
    const w2 = tier2Weight / totalWeight;
    const w3 = tier3Weight / totalWeight;
    const w4 = tier4Weight / totalWeight;

    // Weighted irreducible cross-entropy loss across the 4 data tiers
    // Tier 1 (Gold) = 1.66, Tier 4 (Synthetic SFT/Reasoning) = 1.78, Tier 2 = 1.96, Tier 3 = 2.28
    const mixIrreducibleLoss = w1 * 1.66 + w4 * 1.78 + w2 * 1.96 + w3 * 2.28;
    const mixScaleCoeff = w1 * 1.45 + w4 * 1.52 + w2 * 1.65 + w3 * 1.85;
    const userPurity = cleaningPurityPct / 100;

    // Effective clean token yield (Tier 3 loses more volume if poorly filtered)
    const effectivePurity = Math.min(
      0.99,
      userPurity * (1 - w3 * 0.18 * (1 - userPurity))
    );

    const points: PerplexityPoint[] = TOKEN_SCALE_AXIS_B.map((tokensB) => {
      const pplCurrentMix = computeProjectedPerplexity(
        tokensB,
        mixIrreducibleLoss,
        mixScaleCoeff,
        0.34,
        effectivePurity
      );
      const pplTier1Gold = computeProjectedPerplexity(tokensB, 1.62, 1.38, 0.36, 0.97);
      const pplTier2Editorial = computeProjectedPerplexity(tokensB, 1.92, 1.62, 0.32, 0.9);
      const pplRawUncleaned = computeProjectedPerplexity(tokensB, 2.42, 1.92, 0.21, 0.48);

      return {
        tokensB,
        pplCurrentMix,
        pplTier1Gold,
        pplTier2Editorial,
        pplRawUncleaned,
        qualityDividendPpl: Number(Math.max(0, pplRawUncleaned - pplCurrentMix).toFixed(2))
      };
    });

    // Nearest index to user's selected targetCorpusB
    let targetIdx = 0;
    let minDiff = Infinity;
    points.forEach((pt, idx) => {
      const diff = Math.abs(pt.tokensB - targetCorpusB);
      if (diff < minDiff) {
        minDiff = diff;
        targetIdx = idx;
      }
    });

    const atTarget = points[targetIdx];
    const cleanTokensEquivalentB = Number((targetCorpusB * effectivePurity).toFixed(1));
    const qualityScore = Math.round(
      Math.min(100, (w1 * 100 + w4 * 90 + w2 * 76 + w3 * 45) * (0.55 + 0.45 * userPurity))
    );

    return {
      curveData: points,
      mixSummary: {
        targetIdx,
        atTarget,
        cleanTokensEquivalentB,
        qualityScore,
        isHighQuality: qualityScore >= 72 && cleaningPurityPct >= 75
      }
    };
  }, [targetCorpusB, tier1Weight, tier2Weight, tier3Weight, tier4Weight, cleaningPurityPct]);

  useEffect(() => {
    if (!svgRef.current || curveData.length === 0) return;

    const svg = d3.select(svgRef.current);
    svg.selectAll('*').remove();

    const width = 760;
    const height = 320;
    const margin = { top: 26, right: 34, bottom: 48, left: 56 };
    const innerWidth = width - margin.left - margin.right;
    const innerHeight = height - margin.top - margin.bottom;

    const g = svg
      .append('g')
      .attr('transform', `translate(${margin.left},${margin.top})`);

    const x = d3.scaleLinear().domain([5, 120]).range([0, innerWidth]);

    const maxPpl = Math.min(
      32,
      Math.max(22, d3.max(curveData, (d) => Math.max(d.pplRawUncleaned, d.pplCurrentMix)) || 26)
    );
    const y = d3.scaleLinear().domain([5, maxPpl]).range([innerHeight, 0]);

    // Gridlines
    g.append('g')
      .call(
        d3
          .axisLeft(y)
          .ticks(6)
          .tickSize(-innerWidth)
          .tickFormat(() => '')
      )
      .call((axis) => axis.select('.domain').remove())
      .call((axis) =>
        axis
          .selectAll('.tick line')
          .attr('stroke', 'rgba(148, 163, 184, 0.12)')
          .attr('stroke-dasharray', '3,3')
      );

    // Shaded "Cleaning & Curation Dividend" area between Raw Uncleaned and Current Mix
    const dividendArea = d3
      .area<PerplexityPoint>()
      .x((d) => x(d.tokensB))
      .y0((d) => y(d.pplCurrentMix))
      .y1((d) => y(d.pplRawUncleaned))
      .curve(d3.curveMonotoneX);

    g.append('path')
      .datum(curveData)
      .attr('fill', 'rgba(251, 191, 36, 0.09)')
      .attr('d', dividendArea);

    // Reference Vertical Line for Target Corpus Budget (30B / 50B / 100B)
    const clampedTargetB = Math.min(120, Math.max(5, targetCorpusB));
    g.append('line')
      .attr('x1', x(clampedTargetB))
      .attr('x2', x(clampedTargetB))
      .attr('y1', 0)
      .attr('y2', innerHeight)
      .attr('stroke', 'rgba(251, 191, 36, 0.45)')
      .attr('stroke-width', 1.4)
      .attr('stroke-dasharray', '4,3');

    g.append('text')
      .attr('x', Math.min(innerWidth - 65, x(clampedTargetB) + 6))
      .attr('y', 13)
      .attr('fill', '#fde68a')
      .attr('font-size', '10px')
      .attr('font-family', 'JetBrains Mono, monospace')
      .text(`${targetCorpusB}B Budget`);

    // 1. Raw Uncleaned Web Crawl Curve (Rose dashed)
    const rawLine = d3
      .line<PerplexityPoint>()
      .x((d) => x(d.tokensB))
      .y((d) => y(d.pplRawUncleaned))
      .curve(d3.curveMonotoneX);

    g.append('path')
      .datum(curveData)
      .attr('fill', 'none')
      .attr('stroke', '#fb7185')
      .attr('stroke-width', 2)
      .attr('stroke-dasharray', '5,4')
      .attr('d', rawLine);

    if (showAllTierCurves) {
      // 2. Tier 2 Editorial Baseline (Cyan)
      const t2Line = d3
        .line<PerplexityPoint>()
        .x((d) => x(d.tokensB))
        .y((d) => y(d.pplTier2Editorial))
        .curve(d3.curveMonotoneX);

      g.append('path')
        .datum(curveData)
        .attr('fill', 'none')
        .attr('stroke', '#22d3ee')
        .attr('stroke-width', 1.8)
        .attr('opacity', 0.85)
        .attr('d', t2Line);

      // 3. Tier 1 Gold Benchmark Ceiling (Emerald)
      const t1Line = d3
        .line<PerplexityPoint>()
        .x((d) => x(d.tokensB))
        .y((d) => y(d.pplTier1Gold))
        .curve(d3.curveMonotoneX);

      g.append('path')
        .datum(curveData)
        .attr('fill', 'none')
        .attr('stroke', '#10b981')
        .attr('stroke-width', 2.1)
        .attr('d', t1Line);
    }

    // 4. Current User Mixture Curve (Amber Bold)
    const mixLine = d3
      .line<PerplexityPoint>()
      .x((d) => x(d.tokensB))
      .y((d) => y(d.pplCurrentMix))
      .curve(d3.curveMonotoneX);

    g.append('path')
      .datum(curveData)
      .attr('fill', 'none')
      .attr('stroke', '#fbbf24')
      .attr('stroke-width', 3)
      .attr('d', mixLine);

    // Highlight active inspected or target point
    const activeIdx = hoveredTokensIdx !== null ? hoveredTokensIdx : mixSummary.targetIdx;
    const pt = curveData[activeIdx];
    if (pt) {
      g.append('line')
        .attr('x1', x(pt.tokensB))
        .attr('x2', x(pt.tokensB))
        .attr('y1', 0)
        .attr('y2', innerHeight)
        .attr('stroke', 'rgba(248, 250, 252, 0.3)')
        .attr('stroke-width', 1);

      g.append('circle')
        .attr('cx', x(pt.tokensB))
        .attr('cy', y(pt.pplRawUncleaned))
        .attr('r', 4.5)
        .attr('fill', '#fb7185')
        .attr('stroke', '#020617')
        .attr('stroke-width', 1.8);

      if (showAllTierCurves) {
        g.append('circle')
          .attr('cx', x(pt.tokensB))
          .attr('cy', y(pt.pplTier1Gold))
          .attr('r', 4.5)
          .attr('fill', '#10b981')
          .attr('stroke', '#020617')
          .attr('stroke-width', 1.8);
      }

      g.append('circle')
        .attr('cx', x(pt.tokensB))
        .attr('cy', y(pt.pplCurrentMix))
        .attr('r', 6)
        .attr('fill', '#fbbf24')
        .attr('stroke', '#020617')
        .attr('stroke-width', 2);
    }

    // X Axis
    g.append('g')
      .attr('transform', `translate(0,${innerHeight})`)
      .call(d3.axisBottom(x).ticks(8).tickFormat((d) => `${d}B`))
      .call((axis) => axis.select('.domain').attr('stroke', '#334155'))
      .call((axis) =>
        axis
          .selectAll('.tick text')
          .attr('fill', '#94a3b8')
          .attr('font-size', '11px')
          .attr('font-family', 'JetBrains Mono, monospace')
      );

    // Y Axis (Projected Perplexity)
    g.append('g')
      .call(d3.axisLeft(y).ticks(6))
      .call((axis) => axis.select('.domain').attr('stroke', '#334155'))
      .call((axis) =>
        axis
          .selectAll('.tick text')
          .attr('fill', '#fbbf24')
          .attr('font-size', '10px')
          .attr('font-family', 'JetBrains Mono, monospace')
      );

    // Axis Titles
    svg
      .append('text')
      .attr('x', margin.left + innerWidth / 2)
      .attr('y', height - 8)
      .attr('text-anchor', 'middle')
      .attr('fill', '#64748b')
      .attr('font-size', '10px')
      .attr('font-family', isKm ? 'Kantumruy Pro, sans-serif' : 'JetBrains Mono, monospace')
      .text(
        isKm
          ? 'ទំហំឃ្លាំងទិន្នន័យបង្វឹក (៥ ពាន់លាន → ១២០ ពាន់លានថូខិន)'
          : 'PRETRAINING DATASET SIZE (5B → 120B TOKENS)'
      );

    svg
      .append('text')
      .attr('x', 12)
      .attr('y', 16)
      .attr('fill', '#fbbf24')
      .attr('font-size', '10px')
      .attr('font-family', 'JetBrains Mono, monospace')
      .text(isKm ? 'PROJECTED PPL (ទាបល្អ)' : 'PROJECTED KHMER PERPLEXITY (LOWER IS BETTER)');

    // Interactive Scrub Overlay
    const bisect = d3.bisector<PerplexityPoint, number>((d) => d.tokensB).left;
    g.append('rect')
      .attr('width', innerWidth)
      .attr('height', innerHeight)
      .attr('fill', 'transparent')
      .style('cursor', 'crosshair')
      .on('mousemove', (event) => {
        const [mx] = d3.pointer(event);
        const targetVal = x.invert(mx);
        const idx = Math.min(curveData.length - 1, Math.max(0, bisect(curveData, targetVal)));
        setHoveredTokensIdx(idx);
      })
      .on('mouseleave', () => setHoveredTokensIdx(null));
  }, [curveData, targetCorpusB, showAllTierCurves, hoveredTokensIdx, mixSummary.targetIdx, language, isKm]);

  const activePoint =
    hoveredTokensIdx !== null ? curveData[hoveredTokensIdx] : mixSummary.atTarget;

  return (
    <div className="p-6 rounded-2xl border border-slate-800 bg-slate-900/50 space-y-5">
      {/* Header & Cleaning Purity Control */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-b border-slate-800 pb-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <TrendingDown className="w-5 h-5 text-amber-400" />
            <h3 className={`text-lg font-bold text-white ${isKm ? 'font-khmer' : ''}`}>
              {tr(
                'Projected Perplexity vs. Dataset Size & Tier Quality (D3)',
                'ការព្យាករណ៍ Perplexity តាមទំហំទិន្នន័យ និងគុណភាពកម្រិត (D3)'
              )}
            </h3>
          </div>
          <p className={`text-xs text-slate-400 max-w-2xl ${isKm ? 'font-khmer' : ''}`}>
            {tr(
              'Simulates how increasing corpus scale and shifting weight toward cleaned Tier 1–2 data drastically lowers Khmer perplexity compared to noisy raw web crawls.',
              'បង្ហាញពីរបៀបដែលការបង្កើនទំហំទិន្នន័យ និងការផ្តោតលើទិន្នន័យកម្រិត ១-២ ដែលសម្អាតរួច បន្ទាប Perplexity ភាសាខ្មែរបានឆ្ងាយជាងទិន្នន័យវេបសាយឆៅ។'
            )}
          </p>
        </div>

        <button
          type="button"
          onClick={() => setShowAllTierCurves((v) => !v)}
          className={`flex items-center gap-2 px-3.5 py-2 rounded-xl border text-xs font-semibold transition-colors self-start lg:self-auto ${
            showAllTierCurves
              ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
              : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-white'
          }`}
        >
          <Sparkles className="w-3.5 h-3.5" />
          <span className={isKm ? 'font-khmer' : ''}>
            {showAllTierCurves
              ? tr('All Tier Benchmarks Shown', 'កំពុងបង្ហាញគ្រប់កម្រិត')
              : tr('Show Tier 1 & Tier 2 Curves', 'បង្ហាញខ្សែកោងកម្រិត ១ & ២')}
          </span>
        </button>
      </div>

      {/* Cleaning Rigor Slider & Live Quality Dividend Summary */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="lg:col-span-6 p-4 rounded-xl bg-slate-950/70 border border-slate-800 space-y-2.5">
          <div className="flex items-center justify-between text-xs">
            <span className={`text-slate-300 font-semibold flex items-center gap-1.5 ${isKm ? 'font-khmer' : ''}`}>
              <Sliders className="w-3.5 h-3.5 text-amber-400" />
              <span>{tr('Corpus Cleaning & Deduplication Purity', 'កម្រិតភាពស្អាត និងការសម្អាតទិន្នន័យ')}</span>
            </span>
            <span className="font-mono font-bold text-amber-300 tabular-nums">
              {cleaningPurityPct}%
            </span>
          </div>
          <input
            type="range"
            min={35}
            max={98}
            step={1}
            value={cleaningPurityPct}
            onChange={(e) => setCleaningPurityPct(Number(e.target.value))}
            className="w-full accent-amber-400 cursor-pointer"
          />
          <div className="flex justify-between text-[10px] font-mono text-slate-500">
            <span>35% ({tr('Limon + Casino Noise', 'មាន Limon & កាស៊ីណូ')})</span>
            <span>{tr('Effective Clean:', 'ថូខិនស្អាតពិត៖')} {mixSummary.cleanTokensEquivalentB}B / {targetCorpusB}B</span>
            <span>98% (TR31 + MinHash)</span>
          </div>
        </div>

        <div className="lg:col-span-6 p-4 rounded-xl bg-slate-950/70 border border-slate-800 flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-0.5">
            <span className={`text-[10px] font-mono text-slate-500 block ${isKm ? 'font-khmer font-sans' : ''}`}>
              {tr('COMPOSITE CORPUS QUALITY INDEX', 'សន្ទស្សន៍គុណភាពឃ្លាំងទិន្នន័យ')}
            </span>
            <div className="flex items-center gap-2">
              <span className="text-xl font-extrabold font-mono text-white tabular-nums">
                {mixSummary.qualityScore}/100
              </span>
              {mixSummary.isHighQuality ? (
                <span className="inline-flex items-center gap-1 text-xs font-mono text-emerald-300">
                  <ShieldCheck className="w-3.5 h-3.5" />
                  <span className={isKm ? 'font-khmer font-sans' : ''}>
                    {tr('Optimal Hygiene', 'អនាម័យទិន្នន័យល្អ')}
                  </span>
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 text-xs font-mono text-rose-300">
                  <AlertTriangle className="w-3.5 h-3.5" />
                  <span className={isKm ? 'font-khmer font-sans' : ''}>
                    {tr('Noise Plateau Risk', 'ហានិភ័យទិន្នន័យរំខាន')}
                  </span>
                </span>
              )}
            </div>
          </div>

          <div className="text-right font-mono">
            <span className={`text-[10px] text-slate-500 block ${isKm ? 'font-khmer font-sans' : ''}`}>
              {tr(`CURATION GAIN @ ${targetCorpusB}B`, `ផលចំណេញ @ ${targetCorpusB}B`)}
            </span>
            <span className="text-xl font-extrabold text-emerald-300 tabular-nums">
              -{mixSummary.atTarget.qualityDividendPpl.toFixed(2)} PPL
            </span>
          </div>
        </div>
      </div>

      {/* Legend Strip */}
      <div className="flex flex-wrap items-center justify-between gap-3 text-xs font-mono">
        <div className="flex flex-wrap items-center gap-4">
          <span className="flex items-center gap-1.5 text-amber-300">
            <span className="w-3 h-0.5 bg-amber-400 inline-block" />
            <span>{tr('Your Current Mixture', 'សមាមាត្របច្ចុប្បន្នរបស់អ្នក')}</span>
          </span>
          {showAllTierCurves && (
            <>
              <span className="flex items-center gap-1.5 text-emerald-300">
                <span className="w-3 h-0.5 bg-emerald-400 inline-block" />
                <span>{tr('Tier 1 Gold Benchmark', 'កម្រិត ១ ស្តង់ដារមាស')}</span>
              </span>
              <span className="flex items-center gap-1.5 text-cyan-300">
                <span className="w-3 h-0.5 bg-cyan-400 inline-block" />
                <span>{tr('Tier 2 News/Editorial', 'កម្រិត ២ ព័ត៌មាន/សិក្សា')}</span>
              </span>
            </>
          )}
          <span className="flex items-center gap-1.5 text-rose-300">
            <span className="w-3 h-0.5 border-b-2 border-dashed border-rose-400 inline-block" />
            <span>{tr('Raw Uncleaned Web (Noisy)', 'វេបសាយឆៅមិនបានសម្អាត')}</span>
          </span>
        </div>

        <span className="text-[11px] text-slate-400">
          {tr('T1:', 'ក១៖')} {tier1Weight}% · {tr('T2:', 'ក២៖')} {tier2Weight}% · {tr('T3:', 'ក៣៖')} {tier3Weight}% · {tr('T4:', 'ក៤៖')} {tier4Weight}%
        </span>
      </div>

      {/* D3 SVG Canvas */}
      <div className="w-full overflow-x-auto rounded-xl bg-slate-950/85 border border-slate-800 p-3 flex justify-center">
        <svg
          ref={svgRef}
          viewBox="0 0 760 320"
          className="w-full max-w-4xl h-auto"
          style={{ minWidth: '540px' }}
        />
      </div>

      {/* Interactive Scrubbed Telemetry Strip */}
      {activePoint && (
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 p-4 rounded-xl bg-slate-950/75 border border-slate-800 font-mono text-xs">
          <div>
            <span className={`text-[10px] text-slate-500 block ${isKm ? 'font-khmer font-sans' : ''}`}>
              {tr('CORPUS SCALE', 'ទំហំឃ្លាំងទិន្នន័យ')}
            </span>
            <span className="text-sm font-bold text-white tabular-nums">
              {activePoint.tokensB}B {tr('tokens', 'ថូខិន')}
            </span>
          </div>

          <div>
            <span className={`text-[10px] text-slate-500 block ${isKm ? 'font-khmer font-sans' : ''}`}>
              {tr('YOUR MIXTURE PPL', 'PPL សមាមាត្រអ្នក')}
            </span>
            <span className="text-sm font-bold text-amber-300 tabular-nums">
              {activePoint.pplCurrentMix.toFixed(2)} PPL
            </span>
          </div>

          <div>
            <span className={`text-[10px] text-slate-500 block ${isKm ? 'font-khmer font-sans' : ''}`}>
              {tr('TIER 1 GOLD CEILING', 'កម្រិត ១ ស្តង់ដារមាស')}
            </span>
            <span className="text-sm font-bold text-emerald-300 tabular-nums">
              {activePoint.pplTier1Gold.toFixed(2)} PPL
            </span>
          </div>

          <div>
            <span className={`text-[10px] text-slate-500 block ${isKm ? 'font-khmer font-sans' : ''}`}>
              {tr('RAW WEB BASELINE', 'វេបសាយឆៅ (មិនសម្អាត)')}
            </span>
            <span className="text-sm font-bold text-rose-300 tabular-nums">
              {activePoint.pplRawUncleaned.toFixed(2)} PPL
            </span>
          </div>

          <div>
            <span className={`text-[10px] text-slate-500 block ${isKm ? 'font-khmer font-sans' : ''}`}>
              {tr('CLEANING DIVIDEND', 'ផលចំណេញពីការសម្អាត')}
            </span>
            <span className="text-sm font-bold text-cyan-300 tabular-nums">
              -{activePoint.qualityDividendPpl.toFixed(2)} PPL
            </span>
          </div>
        </div>
      )}
    </div>
  );
};
