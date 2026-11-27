import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as d3 from 'd3';
import {
  BarChart3,
  Cpu,
  Cloud,
  Server,
  TrendingDown,
  Info
} from 'lucide-react';
import { useLanguage } from '../contexts/LanguageContext';
import { ComputePrecision } from '../types';

type UnitMode = 'per_1b' | 'per_1m';

interface InfrastructureCostProfile {
  id: string;
  category: 'local_h100' | 'cloud_spot';
  label: string;
  labelKm: string;
  shortLabel: string;
  providerTag: string;
  acceleratorDesc: string;
  bf16TflopsPerGpu: number;
  int8Multiplier: number;
  baseMfu: number;
  multiNodeDecay: number;
  // For local CapEx clusters
  capexPer8GpuNodeUSD?: number;
  powerKwPer8GpuNode?: number;
  // For cloud spot instances
  spotHourlyPer8GpuNodeUSD?: number;
  storageEgressOverheadPct: number;
}

const INFRA_PROFILES: InfrastructureCostProfile[] = [
  {
    id: 'local_h100_36m',
    category: 'local_h100',
    label: 'Local H100 SXM5 Cluster (Owned Facility)',
    labelKm: 'ចង្កោម H100 SXM5 ផ្ទាល់ខ្លួន (មជ្ឈមណ្ឌលផ្ទាល់)',
    shortLabel: 'Local H100 (Owned)',
    providerTag: 'On-Prem HGX · IB RDMA',
    acceleratorDesc: '8× H100 SXM5 80GB · 400Gbps NDR InfiniBand · Owned Power ($0.11/kWh, PUE 1.25)',
    bf16TflopsPerGpu: 750,
    int8Multiplier: 1.78,
    baseMfu: 0.47,
    multiNodeDecay: 0.975,
    capexPer8GpuNodeUSD: 285000,
    powerKwPer8GpuNode: 10.2,
    storageEgressOverheadPct: 1.5
  },
  {
    id: 'local_h100_colo',
    category: 'local_h100',
    label: 'Local H100 SXM5 Cluster (Colocation Rack)',
    labelKm: 'ចង្កោម H100 SXM5 ផ្ទាល់ខ្លួន (Colocation)',
    shortLabel: 'Local H100 (Colo)',
    providerTag: 'On-Prem Colo · 1.38 PUE',
    acceleratorDesc: '8× H100 SXM5 80GB · Tier-3 Colocation + Cross-Connect · Zero Preemption',
    bf16TflopsPerGpu: 750,
    int8Multiplier: 1.78,
    baseMfu: 0.46,
    multiNodeDecay: 0.97,
    capexPer8GpuNodeUSD: 295000,
    powerKwPer8GpuNode: 12.6,
    storageEgressOverheadPct: 2.0
  },
  {
    id: 'gcp_a3_spot',
    category: 'cloud_spot',
    label: 'GCP A3 HighGPU 8g (Spot / Preemptible)',
    labelKm: 'GCP A3 HighGPU 8g (Spot / អាចផ្អាក)',
    shortLabel: 'GCP A3 H100 Spot',
    providerTag: 'Google Cloud Spot',
    acceleratorDesc: '8× H100 80GB · Preemptible Spot + GCS Checkpoint Sync',
    bf16TflopsPerGpu: 750,
    int8Multiplier: 1.78,
    baseMfu: 0.43,
    multiNodeDecay: 0.96,
    spotHourlyPer8GpuNodeUSD: 18.48,
    storageEgressOverheadPct: 6.5
  },
  {
    id: 'azure_nd_h100_spot',
    category: 'cloud_spot',
    label: 'Azure ND96isr H100 v5 (Spot)',
    labelKm: 'Azure ND96isr H100 v5 (Spot)',
    shortLabel: 'Azure H100 Spot',
    providerTag: 'Microsoft Azure Spot',
    acceleratorDesc: '8× H100 80GB · NDR InfiniBand · Spot Eviction Checkpoint Buffer',
    bf16TflopsPerGpu: 750,
    int8Multiplier: 1.78,
    baseMfu: 0.44,
    multiNodeDecay: 0.96,
    spotHourlyPer8GpuNodeUSD: 24.6,
    storageEgressOverheadPct: 7.0
  },
  {
    id: 'aws_p4de_a100_spot',
    category: 'cloud_spot',
    label: 'AWS p4de.24xlarge (A100 80GB Spot)',
    labelKm: 'AWS p4de.24xlarge (A100 80GB Spot)',
    shortLabel: 'AWS A100 80G Spot',
    providerTag: 'AWS EC2 Spot',
    acceleratorDesc: '8× A100 80GB · EFA 400Gbps · S3 Checkpoint Overhead',
    bf16TflopsPerGpu: 312,
    int8Multiplier: 1.58,
    baseMfu: 0.37,
    multiNodeDecay: 0.945,
    spotHourlyPer8GpuNodeUSD: 14.34,
    storageEgressOverheadPct: 6.5
  },
  {
    id: 'aws_p5_h100_spot',
    category: 'cloud_spot',
    label: 'AWS p5.48xlarge (H100 Spot)',
    labelKm: 'AWS p5.48xlarge (H100 Spot)',
    shortLabel: 'AWS p5 H100 Spot',
    providerTag: 'AWS EC2 Spot',
    acceleratorDesc: '8× H100 80GB · 3200Gbps EFAv2 · Enterprise Spot Rate',
    bf16TflopsPerGpu: 750,
    int8Multiplier: 1.78,
    baseMfu: 0.45,
    multiNodeDecay: 0.965,
    spotHourlyPer8GpuNodeUSD: 39.32,
    storageEgressOverheadPct: 6.5
  }
];

interface ComputedBarRow {
  profile: InfrastructureCostProfile;
  effectiveHourlyPerNode: number;
  effectiveMfu: number;
  clusterTokensPerSec: number;
  trainingHours: number;
  totalRunCostUSD: number;
  costPerBillionTokensUSD: number;
  costPerMillionTokensUSD: number;
  preemptionPenaltyUSD: number;
}

interface CostPerTokenComparisonChartProps {
  modelParamsB: number;
  targetTokensB: number;
  precision: ComputePrecision;
  gpuCount: number;
}

export const CostPerTokenComparisonChart: React.FC<CostPerTokenComparisonChartProps> = ({
  modelParamsB,
  targetTokensB,
  precision,
  gpuCount
}) => {
  const { language, isKm, tr } = useLanguage();

  const [unitMode, setUnitMode] = useState<UnitMode>('per_1b');
  const [localUtilizationPct, setLocalUtilizationPct] = useState<number>(82);
  const [amortizationMonths, setAmortizationMonths] = useState<24 | 36 | 48>(36);
  const [spotPreemptionPenaltyPct, setSpotPreemptionPenaltyPct] = useState<number>(9);
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const svgRef = useRef<SVGSVGElement | null>(null);

  const safeClusterGpus = Math.max(8, Math.round((gpuCount || 16) / 8) * 8);
  const nodeCount = Math.max(1, safeClusterGpus / 8);

  const { rows, bestLocal, cheapestSpot, gapPct, breakevenUtilizationPct } = useMemo(() => {
    const safeParams = Math.max(0.5, modelParamsB || 1.5);
    const safeTokens = Math.max(1, targetTokensB || 45);
    const totalFlops = 6 * (safeParams * 1e9) * (safeTokens * 1e9);

    const hoursPerMonth = 730;
    const utilRatio = Math.max(0.25, Math.min(0.98, localUtilizationPct / 100));
    const nodeSteps = Math.max(0, Math.log2(safeClusterGpus / 8));

    const computed: ComputedBarRow[] = INFRA_PROFILES.map((profile) => {
      const precMult =
        precision === 'int8'
          ? profile.int8Multiplier
          : precision === 'fp16'
          ? 0.94
          : 1.0;

      const rawMfu = profile.baseMfu * Math.pow(profile.multiNodeDecay, nodeSteps);
      const effectiveMfu = Number(
        (
          profile.category === 'cloud_spot'
            ? rawMfu * (1 - spotPreemptionPenaltyPct / 220)
            : rawMfu
        ).toFixed(3)
      );

      const clusterEffectiveTflops =
        profile.bf16TflopsPerGpu * precMult * safeClusterGpus * effectiveMfu;
      const trainingSeconds = totalFlops / (clusterEffectiveTflops * 1e12);
      const baseTrainingHours = trainingSeconds / 3600;

      const preemptionRestartMultiplier =
        profile.category === 'cloud_spot' ? 1 + spotPreemptionPenaltyPct / 100 : 1;
      const trainingHours = Number((baseTrainingHours * preemptionRestartMultiplier).toFixed(1));
      const clusterTokensPerSec = Math.round((safeTokens * 1e9) / trainingSeconds);

      let effectiveHourlyPerNode = 0;
      if (profile.category === 'local_h100') {
        const capexHourly =
          (profile.capexPer8GpuNodeUSD || 285000) /
          (amortizationMonths * hoursPerMonth * utilRatio);
        const facilityPowerHourly = (profile.powerKwPer8GpuNode || 10.2) * 1.25 * 0.11;
        effectiveHourlyPerNode = Number((capexHourly + facilityPowerHourly).toFixed(2));
      } else {
        effectiveHourlyPerNode = profile.spotHourlyPer8GpuNodeUSD || 20;
      }

      const rawComputeCost = trainingHours * nodeCount * effectiveHourlyPerNode;
      const preemptionPenaltyUSD =
        profile.category === 'cloud_spot'
          ? Math.round(rawComputeCost * (1 - 1 / preemptionRestartMultiplier))
          : 0;
      const totalRunCostUSD = Math.round(
        rawComputeCost * (1 + profile.storageEgressOverheadPct / 100)
      );

      const costPerBillionTokensUSD = Number((totalRunCostUSD / safeTokens).toFixed(2));
      const costPerMillionTokensUSD = Number((costPerBillionTokensUSD / 1000).toFixed(4));

      return {
        profile,
        effectiveHourlyPerNode,
        effectiveMfu,
        clusterTokensPerSec,
        trainingHours,
        totalRunCostUSD,
        costPerBillionTokensUSD,
        costPerMillionTokensUSD,
        preemptionPenaltyUSD
      };
    });

    computed.sort((a, b) => a.costPerBillionTokensUSD - b.costPerBillionTokensUSD);

    const localRows = computed.filter((r) => r.profile.category === 'local_h100');
    const spotRows = computed.filter((r) => r.profile.category === 'cloud_spot');
    const bestLoc = localRows[0];
    const bestSpt = spotRows[0];

    const gap =
      bestLoc && bestSpt
        ? Number(
            (
              ((bestSpt.costPerBillionTokensUSD - bestLoc.costPerBillionTokensUSD) /
                bestSpt.costPerBillionTokensUSD) *
              100
            ).toFixed(1)
          )
        : 0;

    // Solve approximate utilization threshold where local_h100_36m equals cheapest spot $/hr normalized for MFU/overhead
    const owned = INFRA_PROFILES[0];
    const spotTarget = bestSpt;
    const targetHourlyEquiv =
      spotTarget.effectiveHourlyPerNode *
      (1 + spotPreemptionPenaltyPct / 100) *
      (1 + spotTarget.profile.storageEgressOverheadPct / 100) *
      (owned.baseMfu / spotTarget.effectiveMfu);
    const powerHr = (owned.powerKwPer8GpuNode || 10.2) * 1.25 * 0.11;
    const denom = Math.max(1, targetHourlyEquiv - powerHr);
    const solvedUtil =
      ((owned.capexPer8GpuNodeUSD || 285000) / (amortizationMonths * hoursPerMonth * denom)) *
      100;
    const breakeven = Math.min(99, Math.max(18, Math.round(solvedUtil)));

    return {
      rows: computed,
      bestLocal: bestLoc,
      cheapestSpot: bestSpt,
      gapPct: gap,
      breakevenUtilizationPct: breakeven
    };
  }, [
    modelParamsB,
    targetTokensB,
    precision,
    safeClusterGpus,
    nodeCount,
    localUtilizationPct,
    amortizationMonths,
    spotPreemptionPenaltyPct
  ]);

  // Render D3 horizontal comparative bar chart
  useEffect(() => {
    if (!svgRef.current || rows.length === 0) return;

    const svg = d3.select(svgRef.current);
    svg.selectAll('*').remove();

    const width = 780;
    const rowH = 54;
    const margin = { top: 44, right: 112, bottom: 44, left: 175 };
    const innerHeight = rows.length * rowH;
    const height = innerHeight + margin.top + margin.bottom;
    const innerWidth = width - margin.left - margin.right;

    svg.attr('viewBox', `0 0 ${width} ${height}`);

    const g = svg
      .append('g')
      .attr('transform', `translate(${margin.left},${margin.top})`);

    const getVal = (r: ComputedBarRow) =>
      unitMode === 'per_1b' ? r.costPerBillionTokensUSD : r.costPerMillionTokensUSD;

    const maxVal = d3.max(rows, getVal) ?? 100;

    const x = d3
      .scaleLinear()
      .domain([0, maxVal * 1.15])
      .range([0, innerWidth])
      .nice();

    const y = d3
      .scaleBand()
      .domain(rows.map((r) => r.profile.shortLabel))
      .range([0, innerHeight])
      .padding(0.28);

    // Grid lines
    g.append('g')
      .attr('class', 'grid-lines')
      .selectAll('line')
      .data(x.ticks(5))
      .enter()
      .append('line')
      .attr('x1', (d) => x(d))
      .attr('x2', (d) => x(d))
      .attr('y1', 0)
      .attr('y2', innerHeight)
      .attr('stroke', 'rgba(148, 163, 184, 0.14)')
      .attr('stroke-dasharray', '3,3');

    // Reference vertical line at Cheapest Spot baseline to highlight gap
    if (cheapestSpot) {
      const spotVal = getVal(cheapestSpot);
      const spotX = x(spotVal);

      g.append('line')
        .attr('x1', spotX)
        .attr('x2', spotX)
        .attr('y1', -12)
        .attr('y2', innerHeight + 4)
        .attr('stroke', '#38bdf8')
        .attr('stroke-width', 1.5)
        .attr('stroke-dasharray', '4,4');

      g.append('text')
        .attr('x', spotX)
        .attr('y', -18)
        .attr('text-anchor', 'middle')
        .attr('fill', '#38bdf8')
        .attr('font-size', '10px')
        .attr('font-weight', '700')
        .attr('font-family', 'JetBrains Mono, monospace')
        .text(
          isKm
            ? `Spot ទាបបំផុត (${unitMode === 'per_1b' ? `$${spotVal}/1B` : `$${spotVal.toFixed(3)}/1M`})`
            : `Cheapest Spot (${unitMode === 'per_1b' ? `$${spotVal}/1B` : `$${spotVal.toFixed(3)}/1M`})`
        );
    }

    // Efficiency gap bracket between Best Local H100 and Cheapest Spot
    if (bestLocal && cheapestSpot) {
      const localX = x(getVal(bestLocal));
      const spotX = x(getVal(cheapestSpot));
      const midX = (localX + spotX) / 2;
      const bracketY = -30;

      if (Math.abs(spotX - localX) > 12) {
        g.append('line')
          .attr('x1', Math.min(localX, spotX))
          .attr('x2', Math.max(localX, spotX))
          .attr('y1', bracketY)
          .attr('y2', bracketY)
          .attr('stroke', gapPct >= 0 ? '#10b981' : '#f59e0b')
          .attr('stroke-width', 2);

        g.append('text')
          .attr('x', midX)
          .attr('y', bracketY - 5)
          .attr('text-anchor', 'middle')
          .attr('fill', gapPct >= 0 ? '#34d399' : '#fbbf24')
          .attr('font-size', '10.5px')
          .attr('font-weight', '700')
          .attr('font-family', 'JetBrains Mono, monospace')
          .text(
            gapPct >= 0
              ? isKm
                ? `គម្លាតប្រសិទ្ធភាព: Local ចំណេញ ${gapPct}%`
                : `Efficiency Gap: Local saves ${gapPct}%`
              : isKm
              ? `គម្លាត: Cloud Spot ចំណេញ ${Math.abs(gapPct)}%`
              : `Gap: Spot saves ${Math.abs(gapPct)}%`
          );
      }
    }

    // Bar groups
    const barGroups = g
      .selectAll('.cost-bar-row')
      .data(rows)
      .enter()
      .append('g')
      .attr('class', 'cost-bar-row')
      .style('cursor', 'pointer')
      .on('mouseenter', (_e, d) => setSelectedId(d.profile.id))
      .on('click', (_e, d) => setSelectedId(d.profile.id));

    barGroups
      .append('rect')
      .attr('x', 0)
      .attr('y', (d) => y(d.profile.shortLabel) ?? 0)
      .attr('width', (d) => Math.max(6, x(getVal(d))))
      .attr('height', y.bandwidth())
      .attr('rx', 6)
      .attr('fill', (d) => {
        if (d.profile.category === 'local_h100') {
          return d.profile.id === 'local_h100_36m' ? '#10b981' : '#14b8a6';
        }
        if (d.profile.id === 'aws_p5_h100_spot') return '#f59e0b';
        if (d.profile.id === 'aws_p4de_a100_spot') return '#8b5cf6';
        return '#06b6d4';
      })
      .attr('fill-opacity', (d) =>
        selectedId && selectedId !== d.profile.id ? 0.52 : 0.92
      )
      .attr('stroke', (d) =>
        selectedId === d.profile.id ? '#ffffff' : 'rgba(255,255,255,0.08)'
      )
      .attr('stroke-width', (d) => (selectedId === d.profile.id ? 1.8 : 1));

    // Inner subtle sub-label inside bar if wide enough
    barGroups
      .append('text')
      .attr('x', 10)
      .attr('y', (d) => (y(d.profile.shortLabel) ?? 0) + y.bandwidth() / 2 + 3.5)
      .attr('fill', '#020617')
      .attr('font-size', '10px')
      .attr('font-weight', '700')
      .attr('font-family', 'JetBrains Mono, monospace')
      .text((d) => {
        const w = x(getVal(d));
        if (w < 135) return '';
        return d.profile.category === 'local_h100'
          ? `CAPEX+PWR · ${(d.effectiveMfu * 100).toFixed(0)}% MFU`
          : `SPOT · +${spotPreemptionPenaltyPct}% PREEMPT`;
      });

    // Right value label outside bar
    barGroups
      .append('text')
      .attr('x', (d) => x(getVal(d)) + 8)
      .attr('y', (d) => (y(d.profile.shortLabel) ?? 0) + y.bandwidth() / 2 + 4)
      .attr('fill', (d) =>
        d.profile.category === 'local_h100' ? '#6ee7b7' : '#e2e8f0'
      )
      .attr('font-size', '11.5px')
      .attr('font-weight', '700')
      .attr('font-family', 'JetBrains Mono, monospace')
      .text((d) =>
        unitMode === 'per_1b'
          ? `$${d.costPerBillionTokensUSD.toFixed(1)}/1B`
          : `$${d.costPerMillionTokensUSD.toFixed(3)}/1M`
      );

    // Y Axis (Cluster / Instance Names)
    g.append('g')
      .call(d3.axisLeft(y))
      .call((axis) => axis.select('.domain').attr('stroke', '#334155'))
      .call((axis) => axis.selectAll('.tick line').remove())
      .call((axis) =>
        axis
          .selectAll('.tick text')
          .attr('fill', (label) =>
            String(label).startsWith('Local') ? '#6ee7b7' : '#cbd5e1'
          )
          .attr('font-size', '11px')
          .attr('font-weight', '700')
          .attr('font-family', 'JetBrains Mono, monospace')
      );

    // Bottom X Axis
    g.append('g')
      .attr('transform', `translate(0,${innerHeight})`)
      .call(
        d3
          .axisBottom(x)
          .ticks(5)
          .tickFormat((val) =>
            unitMode === 'per_1b' ? `$${val}` : `$${Number(val).toFixed(2)}`
          )
      )
      .call((axis) => axis.select('.domain').attr('stroke', '#334155'))
      .call((axis) => axis.selectAll('.tick line').attr('stroke', '#334155'))
      .call((axis) =>
        axis
          .selectAll('.tick text')
          .attr('fill', '#94a3b8')
          .attr('font-size', '10.5px')
          .attr('font-family', 'JetBrains Mono, monospace')
      );

    // Axis Title
    svg
      .append('text')
      .attr('x', margin.left + innerWidth / 2)
      .attr('y', height - 8)
      .attr('text-anchor', 'middle')
      .attr('fill', '#64748b')
      .attr('font-size', '10px')
      .attr(
        'font-family',
        isKm ? 'Kantumruy Pro, sans-serif' : 'JetBrains Mono, monospace'
      )
      .text(
        unitMode === 'per_1b'
          ? isKm
            ? 'ថ្លៃដើមគណនាសុទ្ធក្នុង ១ ពាន់លានថូខិន ($ / 1B Tokens · ទាបជាងគឺល្អជាង)'
            : 'EFFECTIVE COST PER 1 BILLION TOKENS ($ USD · LOWER IS BETTER)'
          : isKm
          ? 'ថ្លៃដើមគណនាសុទ្ធក្នុង ១ លានថូខិន ($ / 1M Tokens · ទាបជាងគឺល្អជាង)'
          : 'EFFECTIVE COST PER 1 MILLION TOKENS ($ USD · LOWER IS BETTER)'
      );
  }, [rows, unitMode, bestLocal, cheapestSpot, gapPct, selectedId, spotPreemptionPenaltyPct, language, isKm]);

  const inspectedRow =
    rows.find((r) => r.profile.id === selectedId) || bestLocal || rows[0];

  return (
    <div className="p-6 rounded-2xl border border-slate-800 bg-slate-900/50 space-y-5">
      {/* Header & Unit Mode Toggle */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-b border-slate-800 pb-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <BarChart3 className="w-5 h-5 text-emerald-400" />
            <h3 className={`text-lg font-bold text-white ${isKm ? 'font-khmer' : ''}`}>
              {tr(
                'Cost-per-Token Efficiency Gap: Local H100 vs. Cloud Spot',
                'គម្លាតប្រសិទ្ធភាពថ្លៃដើមក្នុងមួយថូខិន៖ Local H100 ធៀប Cloud Spot'
              )}
            </h3>
          </div>
          <p className={`text-xs text-slate-400 max-w-2xl ${isKm ? 'font-khmer' : ''}`}>
            {tr(
              'D3 comparative bar chart benchmarking amortized on-premise H100 SXM5 clusters (CapEx + power + zero preemption) against major cloud Spot GPU instances.',
              'តារាងប្រៀបធៀប D3 វាស់ស្ទង់ចង្កោម H100 SXM5 ផ្ទាល់ខ្លួន (CapEx + អគ្គិសនី + គ្មានការផ្អាក Spot) ធៀបនឹងម៉ាស៊ីន Spot លើពពកធំៗ។'
            )}
          </p>
        </div>

        {/* Unit & Amortization Controls */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center rounded-xl bg-slate-950 border border-slate-800 p-1 font-mono text-xs">
            {(
              [
                { id: 'per_1b', label: '$/1B tok' },
                { id: 'per_1m', label: '$/1M tok' }
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setUnitMode(opt.id)}
                className={`px-3 py-1 rounded-lg font-bold transition-colors whitespace-nowrap ${
                  unitMode === opt.id
                    ? 'bg-emerald-400 text-slate-950'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <div className="flex items-center rounded-xl bg-slate-950 border border-slate-800 p-1 font-mono text-xs">
            {([24, 36, 48] as const).map((mo) => (
              <button
                key={mo}
                type="button"
                onClick={() => setAmortizationMonths(mo)}
                className={`px-2.5 py-1 rounded-lg font-bold transition-colors whitespace-nowrap ${
                  amortizationMonths === mo
                    ? 'bg-amber-400 text-slate-950'
                    : 'text-slate-400 hover:text-white'
                }`}
                title={tr('CapEx depreciation window', 'រយៈពេលរំលោះ CapEx')}
              >
                {mo}m
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Top Efficiency Summary Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="p-4 rounded-xl bg-slate-950/75 border border-slate-800 space-y-1">
          <div className={`text-[11px] font-mono text-emerald-400 flex items-center gap-1.5 ${isKm ? 'font-khmer' : ''}`}>
            <Server className="w-3.5 h-3.5" />
            <span>{tr('BEST LOCAL H100 UNIT COST', 'ថ្លៃដើម Local H100 ទាបបំផុត')}</span>
          </div>
          <div className="text-2xl font-bold font-mono text-white tabular-nums">
            {unitMode === 'per_1b'
              ? `$${bestLocal?.costPerBillionTokensUSD.toFixed(1)}`
              : `$${bestLocal?.costPerMillionTokensUSD.toFixed(4)}`}
            <span className="text-xs font-normal text-slate-400">
              {' '}
              / {unitMode === 'per_1b' ? '1B tok' : '1M tok'}
            </span>
          </div>
          <div className="text-[11px] font-mono text-slate-400 tabular-nums">
            ${bestLocal?.effectiveHourlyPerNode.toFixed(2)}/node-hr · {localUtilizationPct}% util · {amortizationMonths}m CapEx
          </div>
        </div>

        <div className="p-4 rounded-xl bg-slate-950/75 border border-slate-800 space-y-1">
          <div className={`text-[11px] font-mono text-cyan-400 flex items-center gap-1.5 ${isKm ? 'font-khmer' : ''}`}>
            <Cloud className="w-3.5 h-3.5" />
            <span>{tr('CHEAPEST CLOUD SPOT', 'Cloud Spot ថោកបំផុត')}</span>
          </div>
          <div className="text-2xl font-bold font-mono text-white tabular-nums">
            {unitMode === 'per_1b'
              ? `$${cheapestSpot?.costPerBillionTokensUSD.toFixed(1)}`
              : `$${cheapestSpot?.costPerMillionTokensUSD.toFixed(4)}`}
            <span className="text-xs font-normal text-slate-400">
              {' '}
              / {unitMode === 'per_1b' ? '1B tok' : '1M tok'}
            </span>
          </div>
          <div className="text-[11px] font-mono text-slate-400 truncate">
            {cheapestSpot?.profile.shortLabel} (+{spotPreemptionPenaltyPct}% {tr('preempt loss', 'ខាត Spot')})
          </div>
        </div>

        <div className="p-4 rounded-xl bg-slate-950/75 border border-slate-800 space-y-1">
          <div className={`text-[11px] font-mono flex items-center gap-1.5 ${gapPct >= 0 ? 'text-emerald-400' : 'text-amber-400'} ${isKm ? 'font-khmer' : ''}`}>
            <TrendingDown className="w-3.5 h-3.5" />
            <span>{tr('NET EFFICIENCY GAP', 'គម្លាតប្រសិទ្ធភាពសុទ្ធ')}</span>
          </div>
          <div className={`text-2xl font-bold font-mono tabular-nums ${gapPct >= 0 ? 'text-emerald-300' : 'text-amber-300'}`}>
            {gapPct >= 0 ? `${gapPct}%` : `+${Math.abs(gapPct)}%`}
            <span className="text-xs font-normal text-slate-400">
              {' '}
              {gapPct >= 0 ? tr('Local savings', 'សន្សំលើ Local') : tr('Spot advantage', 'Spot ថោកជាង')}
            </span>
          </div>
          <div className="text-[11px] font-mono text-slate-400 tabular-nums">
            {tr('Breakeven duty cycle:', 'កម្រិតប្រើប្រាស់ស្មើដើម៖')} {breakevenUtilizationPct}%
          </div>
        </div>
      </div>

      {/* Interactive Economic Drivers */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="p-4 rounded-xl bg-slate-950/70 border border-slate-800 space-y-2">
          <div className="flex items-center justify-between text-xs">
            <span className={`text-slate-300 font-semibold flex items-center gap-1.5 ${isKm ? 'font-khmer' : ''}`}>
              <Cpu className="w-3.5 h-3.5 text-emerald-400" />
              <span>{tr('Local H100 Cluster Utilization Rate', 'អត្រាប្រើប្រាស់ចង្កោម H100 ផ្ទាល់ខ្លួន')}</span>
            </span>
            <span className="font-mono font-bold text-emerald-300 tabular-nums">
              {localUtilizationPct}%
            </span>
          </div>
          <input
            type="range"
            min={35}
            max={96}
            step={1}
            value={localUtilizationPct}
            onChange={(e) => setLocalUtilizationPct(Number(e.target.value))}
            className="w-full accent-emerald-400 cursor-pointer"
          />
          <p className={`text-[11px] text-slate-500 ${isKm ? 'font-khmer' : ''}`}>
            {tr(
              `Amortizes hardware CapEx over active monthly GPU hours. Local H100 beats Spot above ${breakevenUtilizationPct}% utilization.`,
              `រំលោះថ្លៃផ្នែករឹង CapEx តាមម៉ោងប្រើប្រាស់ប្រចាំខែ។ Local H100 ឈ្នះ Spot ពេលប្រើលើស ${breakevenUtilizationPct}%។`
            )}
          </p>
        </div>

        <div className="p-4 rounded-xl bg-slate-950/70 border border-slate-800 space-y-2">
          <div className="flex items-center justify-between text-xs">
            <span className={`text-slate-300 font-semibold flex items-center gap-1.5 ${isKm ? 'font-khmer' : ''}`}>
              <Cloud className="w-3.5 h-3.5 text-amber-400" />
              <span>{tr('Cloud Spot Preemption & Restart Loss', 'ការខាតបង់ដោយសារផ្អាក Spot និងចាប់ផ្ដើមឡើងវិញ')}</span>
            </span>
            <span className="font-mono font-bold text-amber-300 tabular-nums">
              +{spotPreemptionPenaltyPct}%
            </span>
          </div>
          <input
            type="range"
            min={0}
            max={22}
            step={1}
            value={spotPreemptionPenaltyPct}
            onChange={(e) => setSpotPreemptionPenaltyPct(Number(e.target.value))}
            className="w-full accent-amber-400 cursor-pointer"
          />
          <p className={`text-[11px] text-slate-500 ${isKm ? 'font-khmer' : ''}`}>
            {tr(
              'Captures wasted compute between checkpoints, eviction queue delays, and S3/GCS state reload overhead on Spot VMs.',
              'រាប់បញ្ចូលការបាត់បង់ពេលគណនារវាងចំណុចរក្សាទុក និងការផ្ទុកទិន្នន័យ S3/GCS ឡើងវិញលើ Spot VMs។'
            )}
          </p>
        </div>
      </div>

      {/* Legend Strip */}
      <div className="flex flex-wrap items-center justify-between gap-3 text-xs font-mono">
        <div className="flex flex-wrap items-center gap-4">
          <span className="flex items-center gap-1.5 text-emerald-300">
            <span className="w-3 h-3 rounded bg-emerald-500 inline-block" />
            <span>{tr('Local H100 Clusters (Owned / Colo)', 'ចង្កោម H100 ផ្ទាល់ខ្លួន')}</span>
          </span>
          <span className="flex items-center gap-1.5 text-cyan-300">
            <span className="w-3 h-3 rounded bg-cyan-500 inline-block" />
            <span>{tr('Cloud H100 Spot (GCP / Azure)', 'Cloud H100 Spot (GCP / Azure)')}</span>
          </span>
          <span className="flex items-center gap-1.5 text-amber-300">
            <span className="w-3 h-3 rounded bg-amber-500 inline-block" />
            <span>{tr('Cloud Spot Premium / A100', 'Cloud Spot ផ្សេងទៀត')}</span>
          </span>
        </div>

        <span className="text-[11px] text-slate-400 tabular-nums">
          {safeClusterGpus}× GPUs ({nodeCount} nodes) · {modelParamsB}B · {targetTokensB}B tok · {precision.toUpperCase()}
        </span>
      </div>

      {/* D3 Comparative Bar Chart SVG */}
      <div className="w-full overflow-x-auto rounded-xl bg-slate-950/85 border border-slate-800 p-3 flex justify-center">
        <svg
          ref={svgRef}
          className="w-full max-w-4xl h-auto"
          style={{ minWidth: '580px' }}
        />
      </div>

      {/* Selected Row Breakdown */}
      {inspectedRow && (
        <div className="p-4 rounded-xl bg-slate-950/80 border border-slate-800 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2 text-xs font-mono">
              <Info className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
              <span className={`font-bold text-white ${isKm ? 'font-khmer font-sans' : ''}`}>
                {isKm ? inspectedRow.profile.labelKm : inspectedRow.profile.label}
              </span>
              <span className="text-slate-500">·</span>
              <span className="text-slate-400">{inspectedRow.profile.providerTag}</span>
            </div>
            <p className="text-[11px] text-slate-400 font-mono">
              {inspectedRow.profile.acceleratorDesc}
            </p>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 text-xs font-mono tabular-nums shrink-0">
            <div>
              <div className="text-slate-500 text-[10px]">{tr('Node Rate', 'តម្លៃ/ណូដ')}</div>
              <div className="text-white font-bold">${inspectedRow.effectiveHourlyPerNode.toFixed(2)}/hr</div>
            </div>
            <div>
              <div className="text-slate-500 text-[10px]">{tr('Throughput', 'ល្បឿន')}</div>
              <div className="text-cyan-300 font-bold">
                {(inspectedRow.clusterTokensPerSec / 1000).toFixed(1)}k tok/s
              </div>
            </div>
            <div>
              <div className="text-slate-500 text-[10px]">{tr('Run Time', 'រយៈពេល')}</div>
              <div className="text-slate-200 font-bold">{inspectedRow.trainingHours}h</div>
            </div>
            <div>
              <div className="text-slate-500 text-[10px]">{tr('Total Budget', 'ថវិកាសរុប')}</div>
              <div className="text-emerald-300 font-bold">
                ${inspectedRow.totalRunCostUSD.toLocaleString()}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
