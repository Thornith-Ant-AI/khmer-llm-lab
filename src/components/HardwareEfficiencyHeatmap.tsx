import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as d3 from 'd3';
import {
  Flame,
  DollarSign,
  Clock,
  CheckCircle2,
  AlertTriangle,
  Sparkles,
  ArrowUpRight
} from 'lucide-react';
import { useLanguage } from '../contexts/LanguageContext';
import { ComputePrecision, PricingModel } from '../types';

type GpuFamilyTag = 'A100' | 'H100' | 'B200';
type ColorMetricMode = 'efficiency' | 'cost' | 'time';

interface CloudGpuTierSpec {
  id: string;
  family: GpuFamilyTag;
  shortLabel: string;
  fullName: string;
  cloudInstanceId: string;
  bf16TflopsPerGpu: number;
  int8Multiplier: number;
  baseMfu: number;
  multiNodeDecay: number;
  onDemandHourlyPerGpu: number;
  spotHourlyPerGpu: number;
  reservedHourlyPerGpu: number;
  vramPerGpuGB: number;
}

const CLOUD_GPU_TIERS: CloudGpuTierSpec[] = [
  {
    id: 'a100_40gb',
    family: 'A100',
    shortLabel: 'A100 40GB',
    fullName: 'NVIDIA A100 SXM4 40GB (AWS p4d)',
    cloudInstanceId: 'aws_p4d_24xlarge',
    bf16TflopsPerGpu: 312,
    int8Multiplier: 1.55,
    baseMfu: 0.35,
    multiNodeDecay: 0.94,
    onDemandHourlyPerGpu: 4.1,
    spotHourlyPerGpu: 1.43,
    reservedHourlyPerGpu: 2.51,
    vramPerGpuGB: 40
  },
  {
    id: 'a100_80gb',
    family: 'A100',
    shortLabel: 'A100 80GB',
    fullName: 'NVIDIA A100 SXM4 80GB (AWS p4de)',
    cloudInstanceId: 'aws_p4de_24xlarge',
    bf16TflopsPerGpu: 312,
    int8Multiplier: 1.58,
    baseMfu: 0.37,
    multiNodeDecay: 0.95,
    onDemandHourlyPerGpu: 5.12,
    spotHourlyPerGpu: 1.79,
    reservedHourlyPerGpu: 3.14,
    vramPerGpuGB: 80
  },
  {
    id: 'h100_pcie',
    family: 'H100',
    shortLabel: 'H100 PCIe',
    fullName: 'NVIDIA H100 PCIe 80GB (Lambda / Bare-Metal)',
    cloudInstanceId: 'lambda_h100_node',
    bf16TflopsPerGpu: 510,
    int8Multiplier: 1.72,
    baseMfu: 0.42,
    multiNodeDecay: 0.93,
    onDemandHourlyPerGpu: 2.99,
    spotHourlyPerGpu: 2.19,
    reservedHourlyPerGpu: 2.19,
    vramPerGpuGB: 80
  },
  {
    id: 'h100_sxm5',
    family: 'H100',
    shortLabel: 'H100 SXM5',
    fullName: 'NVIDIA H100 SXM5 80GB (GCP A3 / AWS p5)',
    cloudInstanceId: 'gcp_a3_h100',
    bf16TflopsPerGpu: 750,
    int8Multiplier: 1.78,
    baseMfu: 0.46,
    multiNodeDecay: 0.97,
    onDemandHourlyPerGpu: 3.85,
    spotHourlyPerGpu: 1.95,
    reservedHourlyPerGpu: 2.5
  ,
    vramPerGpuGB: 80
  },
  {
    id: 'b200_hgx',
    family: 'B200',
    shortLabel: 'B200 192GB',
    fullName: 'NVIDIA B200 HGX 192GB HBM3e (Blackwell)',
    cloudInstanceId: 'aws_p5_48xlarge',
    bf16TflopsPerGpu: 1800,
    int8Multiplier: 1.85,
    baseMfu: 0.49,
    multiNodeDecay: 0.98,
    onDemandHourlyPerGpu: 6.25,
    spotHourlyPerGpu: 3.9,
    reservedHourlyPerGpu: 4.45,
    vramPerGpuGB: 192
  },
  {
    id: 'b200_nvl',
    family: 'B200',
    shortLabel: 'B200 NVL Pod',
    fullName: 'NVIDIA GB200 / B200 NVL72 Rack Pod',
    cloudInstanceId: 'gcp_a3_h100',
    bf16TflopsPerGpu: 2250,
    int8Multiplier: 1.9,
    baseMfu: 0.52,
    multiNodeDecay: 0.985,
    onDemandHourlyPerGpu: 7.4,
    spotHourlyPerGpu: 4.8,
    reservedHourlyPerGpu: 5.3,
    vramPerGpuGB: 192
  }
];

const CLUSTER_SIZES = [8, 16, 32, 64, 128] as const;

interface HeatmapDatum {
  tier: CloudGpuTierSpec;
  gpuCount: number;
  clusterLabel: string;
  effectiveMfu: number;
  trainingHours: number;
  trainingDays: number;
  totalCostUSD: number;
  costPerBillionTokensUSD: number;
  withinSlaAndBudget: boolean;
  efficiencyScore: number;
  isParetoBest: boolean;
}

interface HardwareEfficiencyHeatmapProps {
  modelParamsB: number;
  targetTokensB: number;
  precision: ComputePrecision;
  pricingModel: PricingModel;
  storageOverheadPercent: number;
  onApplyCluster?: (gpuType: string, gpuCount: number, mfu: number) => void;
}

function formatCompactCurrency(usd: number): string {
  if (usd >= 1_000_000) return `$${(usd / 1_000_000).toFixed(2)}M`;
  if (usd >= 1000) return `$${(usd / 1000).toFixed(1)}k`;
  return `$${usd}`;
}

export const HardwareEfficiencyHeatmap: React.FC<HardwareEfficiencyHeatmapProps> = ({
  modelParamsB,
  targetTokensB,
  precision,
  pricingModel,
  storageOverheadPercent,
  onApplyCluster
}) => {
  const { language, isKm, tr } = useLanguage();

  const [familyFilter, setFamilyFilter] = useState<'ALL' | GpuFamilyTag>('ALL');
  const [colorMetric, setColorMetric] = useState<ColorMetricMode>('efficiency');
  const [maxBudgetUSD, setMaxBudgetUSD] = useState<number>(60000);
  const [maxDaysSLA, setMaxDaysSLA] = useState<number>(14);
  const [selectedCell, setSelectedCell] = useState<HeatmapDatum | null>(null);

  const svgRef = useRef<SVGSVGElement | null>(null);

  const visibleTiers = useMemo(
    () =>
      familyFilter === 'ALL'
        ? CLOUD_GPU_TIERS
        : CLOUD_GPU_TIERS.filter((t) => t.family === familyFilter),
    [familyFilter]
  );

  const { cells, paretoWinner, minCost, maxCost, minDays, maxDays } = useMemo(() => {
    const safeParams = Math.max(0.5, modelParamsB || 1.5);
    const safeTokens = Math.max(1, targetTokensB || 45);
    const totalFlops = 6 * (safeParams * 1e9) * (safeTokens * 1e9);

    const rawCells: HeatmapDatum[] = [];

    for (const tier of visibleTiers) {
      const precMult =
        precision === 'int8'
          ? tier.int8Multiplier
          : precision === 'fp16'
          ? 0.94
          : 1.0;

      const hourlyRatePerGpu =
        pricingModel === 'spot'
          ? tier.spotHourlyPerGpu
          : pricingModel === 'reserved_1yr'
          ? tier.reservedHourlyPerGpu
          : tier.onDemandHourlyPerGpu;

      for (const gpuCount of CLUSTER_SIZES) {
        const nodeSteps = Math.max(0, Math.log2(gpuCount / 8));
        const effectiveMfu = Number(
          Math.max(0.2, tier.baseMfu * Math.pow(tier.multiNodeDecay, nodeSteps)).toFixed(3)
        );
        const clusterEffectiveTflops =
          tier.bf16TflopsPerGpu * precMult * gpuCount * effectiveMfu;
        const trainingSeconds = totalFlops / (clusterEffectiveTflops * 1e12);
        const trainingHours = Math.max(0.2, Number((trainingSeconds / 3600).toFixed(1)));
        const trainingDays = Number((trainingHours / 24).toFixed(2));

        const computeUSD = trainingHours * gpuCount * hourlyRatePerGpu;
        const totalCostUSD = Math.round(computeUSD * (1 + (storageOverheadPercent || 6) / 100));
        const costPerBillionTokensUSD = Number((totalCostUSD / safeTokens).toFixed(1));
        const withinSlaAndBudget =
          totalCostUSD <= maxBudgetUSD && trainingDays <= maxDaysSLA;

        rawCells.push({
          tier,
          gpuCount,
          clusterLabel: `${gpuCount}× GPUs`,
          effectiveMfu,
          trainingHours,
          trainingDays,
          totalCostUSD,
          costPerBillionTokensUSD,
          withinSlaAndBudget,
          efficiencyScore: 0,
          isParetoBest: false
        });
      }
    }

    const minC = d3.min(rawCells, (d) => d.totalCostUSD) ?? 1;
    const maxC = d3.max(rawCells, (d) => d.totalCostUSD) ?? 100000;
    const minD = d3.min(rawCells, (d) => d.trainingDays) ?? 0.1;
    const maxD = d3.max(rawCells, (d) => d.trainingDays) ?? 60;

    let bestIdx = 0;
    let bestScore = -1;

    rawCells.forEach((cell, idx) => {
      const costNorm = maxC > minC ? 1 - (cell.totalCostUSD - minC) / (maxC - minC) : 1;
      const timeNorm = maxD > minD ? 1 - (cell.trainingDays - minD) / (maxD - minD) : 1;
      const slaBonus = cell.withinSlaAndBudget ? 18 : 0;
      const rawScore = (costNorm * 0.56 + timeNorm * 0.44) * 82 + slaBonus;
      cell.efficiencyScore = Math.round(Math.min(100, Math.max(5, rawScore)));

      if (cell.efficiencyScore > bestScore) {
        bestScore = cell.efficiencyScore;
        bestIdx = idx;
      }
    });

    if (rawCells[bestIdx]) {
      rawCells[bestIdx].isParetoBest = true;
    }

    return {
      cells: rawCells,
      paretoWinner: rawCells[bestIdx] || null,
      minCost: minC,
      maxCost: maxC,
      minDays: minD,
      maxDays: maxD
    };
  }, [
    visibleTiers,
    modelParamsB,
    targetTokensB,
    precision,
    pricingModel,
    storageOverheadPercent,
    maxBudgetUSD,
    maxDaysSLA
  ]);

  useEffect(() => {
    if (!svgRef.current || cells.length === 0) return;

    const svg = d3.select(svgRef.current);
    svg.selectAll('*').remove();

    const width = 780;
    const rowHeight = 52;
    const margin = { top: 34, right: 24, bottom: 44, left: 122 };
    const innerHeight = Math.max(180, visibleTiers.length * rowHeight);
    const height = innerHeight + margin.top + margin.bottom;
    const innerWidth = width - margin.left - margin.right;

    svg.attr('viewBox', `0 0 ${width} ${height}`);

    const g = svg
      .append('g')
      .attr('transform', `translate(${margin.left},${margin.top})`);

    const xLabels = CLUSTER_SIZES.map((s) => `${s}× GPUs`);
    const yLabels = visibleTiers.map((t) => t.shortLabel);

    const x = d3.scaleBand().domain(xLabels).range([0, innerWidth]).padding(0.08);
    const y = d3.scaleBand().domain(yLabels).range([0, innerHeight]).padding(0.12);

    const effColor = d3
      .scaleLinear<string>()
      .domain([25, 65, 95])
      .range(['#1e293b', '#0284c7', '#10b981'])
      .clamp(true);

    const costColor = d3
      .scaleLinear<string>()
      .domain([minCost, (minCost + maxCost) / 2, maxCost])
      .range(['#10b981', '#0284c7', '#be123c'])
      .clamp(true);

    const timeColor = d3
      .scaleLinear<string>()
      .domain([minDays, (minDays + maxDays) / 2, maxDays])
      .range(['#10b981', '#0ea5e9', '#9f1239'])
      .clamp(true);

    const cellGroups = g
      .selectAll('.gpu-heat-cell')
      .data(cells)
      .enter()
      .append('g')
      .attr('class', 'gpu-heat-cell')
      .attr(
        'transform',
        (d) => `translate(${x(d.clusterLabel) ?? 0},${y(d.tier.shortLabel) ?? 0})`
      )
      .style('cursor', 'pointer')
      .on('mouseenter', (_event, d) => setSelectedCell(d))
      .on('click', (_event, d) => setSelectedCell(d));

    cellGroups
      .append('rect')
      .attr('width', x.bandwidth())
      .attr('height', y.bandwidth())
      .attr('rx', 8)
      .attr('fill', (d) => {
        if (colorMetric === 'cost') return costColor(d.totalCostUSD);
        if (colorMetric === 'time') return timeColor(d.trainingDays);
        return d.withinSlaAndBudget ? effColor(d.efficiencyScore) : 'rgba(30, 41, 59, 0.72)';
      })
      .attr('fill-opacity', (d) =>
        colorMetric === 'efficiency' && !d.withinSlaAndBudget ? 0.55 : 0.9
      )
      .attr('stroke', (d) => {
        if (d.isParetoBest) return '#fbbf24';
        if (
          selectedCell &&
          selectedCell.tier.id === d.tier.id &&
          selectedCell.gpuCount === d.gpuCount
        ) {
          return '#ffffff';
        }
        return d.withinSlaAndBudget
          ? 'rgba(148, 163, 184, 0.25)'
          : 'rgba(244, 63, 94, 0.35)';
      })
      .attr('stroke-width', (d) =>
        d.isParetoBest ||
        (selectedCell &&
          selectedCell.tier.id === d.tier.id &&
          selectedCell.gpuCount === d.gpuCount)
          ? 2.2
          : 1
      );

    // Top line in cell: Total Cost
    cellGroups
      .append('text')
      .attr('x', x.bandwidth() / 2)
      .attr('y', y.bandwidth() / 2 - 3)
      .attr('text-anchor', 'middle')
      .attr('fill', '#f8fafc')
      .attr('font-size', '11.5px')
      .attr('font-weight', '700')
      .attr('font-family', 'JetBrains Mono, monospace')
      .text((d) => formatCompactCurrency(d.totalCostUSD));

    // Bottom line in cell: Training Time + Optimal marker
    cellGroups
      .append('text')
      .attr('x', x.bandwidth() / 2)
      .attr('y', y.bandwidth() / 2 + 12)
      .attr('text-anchor', 'middle')
      .attr('fill', (d) => (d.isParetoBest ? '#fde68a' : '#cbd5e1'))
      .attr('font-size', '10px')
      .attr('font-family', 'JetBrains Mono, monospace')
      .text((d) =>
        d.isParetoBest
          ? `${d.trainingDays}d · ★${d.efficiencyScore}`
          : `${d.trainingDays}d (${d.efficiencyScore})`
      );

    // Top X Axis (Cluster GPU Count)
    g.append('g')
      .call(d3.axisTop(x))
      .call((axis) => axis.select('.domain').remove())
      .call((axis) => axis.selectAll('.tick line').remove())
      .call((axis) =>
        axis
          .selectAll('.tick text')
          .attr('fill', '#cbd5e1')
          .attr('font-size', '11px')
          .attr('font-weight', '700')
          .attr('font-family', 'JetBrains Mono, monospace')
      );

    // Left Y Axis (A100 / H100 / B200 Instance Tiers)
    g.append('g')
      .call(d3.axisLeft(y))
      .call((axis) => axis.select('.domain').remove())
      .call((axis) => axis.selectAll('.tick line').remove())
      .call((axis) =>
        axis
          .selectAll('.tick text')
          .attr('fill', (label) => {
            const str = String(label);
            if (str.startsWith('B200')) return '#fde68a';
            if (str.startsWith('H100')) return '#67e8f9';
            return '#cbd5e1';
          })
          .attr('font-size', '11px')
          .attr('font-weight', '700')
          .attr('font-family', 'JetBrains Mono, monospace')
      );

    // Bottom Axis Caption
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
          ? 'កោសិកានីមួយៗបង្ហាញពី ថ្លៃដើមសរុប ($) · រយៈពេលហ្វឹកហាត់ (ថ្ងៃ) · ពិន្ទុប្រសិទ្ធភាព (/១០០)'
          : 'EACH CELL SHOWS: TOTAL BUDGET ($) · TRAINING TIME (DAYS) · PARETO EFFICIENCY SCORE (0–100)'
      );
  }, [
    cells,
    visibleTiers,
    colorMetric,
    selectedCell,
    minCost,
    maxCost,
    minDays,
    maxDays,
    language,
    isKm
  ]);

  const activeInspection = selectedCell || paretoWinner;

  return (
    <div className="p-6 rounded-2xl border border-slate-800 bg-slate-900/50 space-y-5">
      {/* Header & Family Filter */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-b border-slate-800 pb-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <Flame className="w-5 h-5 text-amber-400" />
            <h3 className={`text-lg font-bold text-white ${isKm ? 'font-khmer' : ''}`}>
              {tr(
                'Hardware Efficiency Heatmap (A100 vs. H100 vs. B200)',
                'ផែនទីកំដៅប្រសិទ្ធភាពផ្នែករឹង (A100 ធៀប H100 ធៀប B200)'
              )}
            </h3>
          </div>
          <p className={`text-xs text-slate-400 max-w-2xl ${isKm ? 'font-khmer' : ''}`}>
            {tr(
              'D3 matrix plotting training wall-clock time vs. total cloud cost across A100, H100, and Blackwell B200 clusters to pinpoint optimal budget allocation.',
              'ម៉ាទ្រីស D3 បង្ហាញរយៈពេលហ្វឹកហាត់ធៀបនឹងថ្លៃដើមពពកសម្រាប់ A100, H100 និង B200 ដើម្បីជួយជ្រើសរើសការវិនិយោគថវិកាល្អបំផុត។'
            )}
          </p>
        </div>

        {/* Family & Color Metric Toggles */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center rounded-xl bg-slate-950 border border-slate-800 p-1 font-mono text-xs">
            {(['ALL', 'A100', 'H100', 'B200'] as const).map((fam) => (
              <button
                key={fam}
                type="button"
                onClick={() => {
                  setFamilyFilter(fam);
                  setSelectedCell(null);
                }}
                className={`px-2.5 py-1 rounded-lg font-bold transition-colors ${
                  familyFilter === fam
                    ? 'bg-amber-400 text-slate-950'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                {fam}
              </button>
            ))}
          </div>

          <div className="flex items-center rounded-xl bg-slate-950 border border-slate-800 p-1 font-mono text-xs">
            {(
              [
                { id: 'efficiency', label: tr('Score', 'ពិន្ទុ') },
                { id: 'cost', label: tr('Cost $', 'ថ្លៃ $') },
                { id: 'time', label: tr('Time', 'ពេលវេលា') }
              ] as const
            ).map((mode) => (
              <button
                key={mode.id}
                type="button"
                onClick={() => setColorMetric(mode.id)}
                className={`px-2.5 py-1 rounded-lg font-bold transition-colors ${
                  colorMetric === mode.id
                    ? 'bg-cyan-400 text-slate-950'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                <span className={isKm ? 'font-khmer font-sans' : ''}>{mode.label}</span>
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Budget & Time SLA Guardrail Sliders */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="p-4 rounded-xl bg-slate-950/70 border border-slate-800 space-y-2">
          <div className="flex items-center justify-between text-xs">
            <span className={`text-slate-300 font-semibold flex items-center gap-1.5 ${isKm ? 'font-khmer' : ''}`}>
              <DollarSign className="w-3.5 h-3.5 text-emerald-400" />
              <span>{tr('Target Budget Ceiling', 'កម្រិតថវិកាគោលដៅអតិបរមា')}</span>
            </span>
            <span className="font-mono font-bold text-emerald-300 tabular-nums">
              ${maxBudgetUSD.toLocaleString()}
            </span>
          </div>
          <input
            type="range"
            min={5000}
            max={250000}
            step={5000}
            value={maxBudgetUSD}
            onChange={(e) => setMaxBudgetUSD(Number(e.target.value))}
            className="w-full accent-emerald-400 cursor-pointer"
          />
        </div>

        <div className="p-4 rounded-xl bg-slate-950/70 border border-slate-800 space-y-2">
          <div className="flex items-center justify-between text-xs">
            <span className={`text-slate-300 font-semibold flex items-center gap-1.5 ${isKm ? 'font-khmer' : ''}`}>
              <Clock className="w-3.5 h-3.5 text-cyan-400" />
              <span>{tr('Max Training Time SLA', 'រយៈពេលហ្វឹកហាត់អតិបរមា (SLA)')}</span>
            </span>
            <span className="font-mono font-bold text-cyan-300 tabular-nums">
              {maxDaysSLA} {tr('days', 'ថ្ងៃ')}
            </span>
          </div>
          <input
            type="range"
            min={1}
            max={45}
            step={1}
            value={maxDaysSLA}
            onChange={(e) => setMaxDaysSLA(Number(e.target.value))}
            className="w-full accent-cyan-400 cursor-pointer"
          />
        </div>
      </div>

      {/* Legend Strip */}
      <div className="flex flex-wrap items-center justify-between gap-3 text-xs font-mono">
        <div className="flex flex-wrap items-center gap-4">
          <span className="flex items-center gap-1.5 text-emerald-300">
            <span className="w-3 h-3 rounded bg-emerald-500 inline-block" />
            <span>{tr('High Efficiency / Optimal Zone', 'ប្រសិទ្ធភាពខ្ពស់ / សមស្រប')}</span>
          </span>
          <span className="flex items-center gap-1.5 text-amber-300">
            <span className="w-3 h-3 rounded border-2 border-amber-400 inline-block" />
            <span>{tr('★ Best Time-Budget Balance', '★ តុល្យភាពថវិកា និងពេលវេលាល្អបំផុត')}</span>
          </span>
          <span className="flex items-center gap-1.5 text-rose-300">
            <span className="w-3 h-3 rounded bg-slate-800 border border-rose-500/60 inline-block" />
            <span>{tr('Exceeds Budget or Time SLA', 'លើសថវិកា ឬរយៈពេល SLA')}</span>
          </span>
        </div>

        <span className="text-[11px] text-slate-400">
          {modelParamsB}B params · {targetTokensB}B tok · {precision.toUpperCase()} · {pricingModel.replace('_', ' ')}
        </span>
      </div>

      {/* D3 Heatmap SVG Canvas */}
      <div className="w-full overflow-x-auto rounded-xl bg-slate-950/85 border border-slate-800 p-3 flex justify-center">
        <svg
          ref={svgRef}
          className="w-full max-w-4xl h-auto"
          style={{ minWidth: '560px' }}
        />
      </div>

      {/* Selected / Pareto Optimal Cluster Inspector */}
      {activeInspection && (
        <div className="p-4 rounded-xl bg-slate-950/80 border border-slate-800 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2 text-xs font-mono">
              <Sparkles className="w-3.5 h-3.5 text-amber-400" />
              <span className="font-bold text-white">
                {activeInspection.gpuCount}× {activeInspection.tier.fullName}
              </span>
              {activeInspection.isParetoBest && (
                <span className="px-2 py-0.5 rounded bg-amber-400/20 text-amber-300 text-[10px] font-bold">
                  ★ {tr('PARETO OPTIMAL', 'ល្អបំផុត')}
                </span>
              )}
              {activeInspection.withinSlaAndBudget ? (
                <span className="inline-flex items-center gap-1 text-emerald-300 text-[11px]">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span className={isKm ? 'font-khmer font-sans' : ''}>
                    {tr('Within SLA & Budget', 'ក្នុងកម្រិត SLA និងថវិកា')}
                  </span>
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 text-rose-300 text-[11px]">
                  <AlertTriangle className="w-3.5 h-3.5" />
                  <span className={isKm ? 'font-khmer font-sans' : ''}>
                    {tr('Over Budget or Time Ceiling', 'លើសថវិកា ឬពេលវេលា')}
                  </span>
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-4 text-xs font-mono text-slate-300 pt-1">
              <span>
                {tr('Total Cost:', 'ថ្លៃសរុប៖')}{' '}
                <strong className="text-amber-300">
                  ${activeInspection.totalCostUSD.toLocaleString()}
                </strong>
              </span>
              <span>
                {tr('Time:', 'រយៈពេល៖')}{' '}
                <strong className="text-cyan-300">
                  {activeInspection.trainingDays}d ({activeInspection.trainingHours}h)
                </strong>
              </span>
              <span>
                {tr('$/1B Tokens:', '$/1B ថូខិន៖')}{' '}
                <strong className="text-white">${activeInspection.costPerBillionTokensUSD}</strong>
              </span>
              <span>
                MFU: <strong className="text-emerald-300">{(activeInspection.effectiveMfu * 100).toFixed(1)}%</strong>
              </span>
            </div>
          </div>

          {onApplyCluster && (
            <button
              type="button"
              onClick={() =>
                onApplyCluster(
                  activeInspection.tier.cloudInstanceId,
                  activeInspection.gpuCount,
                  Number(activeInspection.effectiveMfu.toFixed(2))
                )
              }
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 text-xs font-bold transition-colors shrink-0 self-start lg:self-auto"
            >
              <span className={isKm ? 'font-khmer' : ''}>
                {tr('Apply Cluster', 'ប្រើចង្កោមនេះ')}
              </span>
              <ArrowUpRight className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      )}
    </div>
  );
};
