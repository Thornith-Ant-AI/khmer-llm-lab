import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as d3 from 'd3';
import {
  Cpu,
  Zap,
  DollarSign,
  TrendingUp,
  Layers,
  Award,
  BarChart3
} from 'lucide-react';
import { useLanguage } from '../contexts/LanguageContext';
import type { ComputePrecision, PricingModel } from '../types';

type GpuGen = 'A100' | 'H100' | 'B200';
type KhmerArchId = 'khmer_1_5b' | 'khmer_3b' | 'khmer_7b' | 'khmer_13b';
type ChartView = 'bar' | 'scaling_curve';

interface KhmerArchProfile {
  id: KhmerArchId;
  label: string;
  labelKm: string;
  paramsB: number;
  tokensB: number;
  seqLen: number;
  gqaRatio: string;
  attnOverheadFactor: number; // Higher seq/GQA penalizes older HBM/interconnect more
  note: string;
  noteKm: string;
}

const KHMER_ARCH_PROFILES: Record<KhmerArchId, KhmerArchProfile> = {
  khmer_1_5b: {
    id: 'khmer_1_5b',
    label: 'Khmer-Foundation 1.5B (GQA 4:1 · 4k)',
    labelKm: 'មូលដ្ឋានខ្មែរ 1.5B (GQA 4:1 · 4k)',
    paramsB: 1.5,
    tokensB: 45,
    seqLen: 4096,
    gqaRatio: '4:1',
    attnOverheadFactor: 1.0,
    note: 'Fits easily within 40GB–192GB HBM; compute-bound on all GPU generations.',
    noteKm: 'សមល្មមក្នុង VRAM 40GB–192GB យ៉ាងងាយ; ពឹងផ្អែកលើល្បឿនគណនា Compute។'
  },
  khmer_3b: {
    id: 'khmer_3b',
    label: 'Khmer-Bilingual 3.0B (GQA 4:1 · 8k)',
    labelKm: 'ខ្មែរ-ទ្វេភាសា 3.0B (GQA 4:1 · 8k)',
    paramsB: 3.0,
    tokensB: 80,
    seqLen: 8192,
    gqaRatio: '4:1',
    attnOverheadFactor: 1.08,
    note: '8k context benefits from H100/B200 FlashAttention-3 & higher HBM3 bandwidth.',
    noteKm: 'បរិបទ 8k ទទួលបានផលចំណេញពី FlashAttention-3 និងល្បឿន HBM3 លើ H100/B200។'
  },
  khmer_7b: {
    id: 'khmer_7b',
    label: 'Khmer-Enterprise 7.0B (GQA 8:1 · 8k)',
    labelKm: 'ខ្មែរ-សហគ្រាស 7.0B (GQA 8:1 · 8k)',
    paramsB: 7.0,
    tokensB: 150,
    seqLen: 8192,
    gqaRatio: '8:1',
    attnOverheadFactor: 1.18,
    note: 'Cross-node FSDP AllReduce & activation checkpointing penalize 40GB A100 nodes.',
    noteKm: 'ការធ្វើសមកាលកម្ម FSDP ឆ្លងណូដ និង Activation Checkpointing បន្ថយល្បឿន A100 40GB។'
  },
  khmer_13b: {
    id: 'khmer_13b',
    label: 'Khmer-Reasoning 13B (GQA 8:1 · 16k)',
    labelKm: 'ខ្មែរ-វិភាគ 13B (GQA 8:1 · 16k)',
    paramsB: 13.0,
    tokensB: 260,
    seqLen: 16384,
    gqaRatio: '8:1',
    attnOverheadFactor: 1.32,
    note: '16k long-context Pali/legal reasoning favors B200 192GB HBM3e & NVLink 5.',
    noteKm: 'បរិបទវែង 16k ផ្តល់ប្រៀបខ្លាំងដល់ B200 192GB HBM3e និង NVLink 5។'
  }
};

interface GpuClusterSpec {
  id: string;
  generation: GpuGen;
  label: string;
  shortLabel: string;
  provider: string;
  bf16TflopsPerGpu: number;
  fp8TflopsPerGpu: number;
  vramPerGpuGB: number;
  hbmBandwidthTBps: number;
  nvlinkGBps: number;
  baseMfu: number;
  onDemandPerGpuHr: number;
  spotPerGpuHr: number;
  reservedPerGpuHr: number;
  color: string;
}

const GPU_CLUSTERS: GpuClusterSpec[] = [
  {
    id: 'b200_hgx',
    generation: 'B200',
    label: 'NVIDIA B200 SXM 192GB (Blackwell HGX)',
    shortLabel: 'B200 192GB (HGX)',
    provider: 'AI Cloud HGX',
    bf16TflopsPerGpu: 2250,
    fp8TflopsPerGpu: 4500,
    vramPerGpuGB: 192,
    hbmBandwidthTBps: 8.0,
    nvlinkGBps: 1800,
    baseMfu: 0.55,
    onDemandPerGpuHr: 7.5,
    spotPerGpuHr: 4.8,
    reservedPerGpuHr: 5.4,
    color: '#fbbf24'
  },
  {
    id: 'h100_lambda',
    generation: 'H100',
    label: 'NVIDIA H100 SXM5 80GB (Bare-Metal Cloud)',
    shortLabel: 'H100 80GB (Bare-Metal)',
    provider: 'Lambda / RunPod',
    bf16TflopsPerGpu: 989,
    fp8TflopsPerGpu: 1979,
    vramPerGpuGB: 80,
    hbmBandwidthTBps: 3.35,
    nvlinkGBps: 900,
    baseMfu: 0.49,
    onDemandPerGpuHr: 2.99,
    spotPerGpuHr: 2.35,
    reservedPerGpuHr: 2.19,
    color: '#10b981'
  },
  {
    id: 'h100_gcp',
    generation: 'H100',
    label: 'NVIDIA H100 SXM5 80GB (GCP A3 High)',
    shortLabel: 'H100 80GB (GCP A3)',
    provider: 'Google Cloud',
    bf16TflopsPerGpu: 989,
    fp8TflopsPerGpu: 1979,
    vramPerGpuGB: 80,
    hbmBandwidthTBps: 3.35,
    nvlinkGBps: 900,
    baseMfu: 0.48,
    onDemandPerGpuHr: 3.85,
    spotPerGpuHr: 1.54,
    reservedPerGpuHr: 2.5,
    color: '#22d3ee'
  },
  {
    id: 'a100_80_aws',
    generation: 'A100',
    label: 'NVIDIA A100 SXM4 80GB (AWS p4de)',
    shortLabel: 'A100 80GB (AWS p4de)',
    provider: 'AWS EC2',
    bf16TflopsPerGpu: 312,
    fp8TflopsPerGpu: 624,
    vramPerGpuGB: 80,
    hbmBandwidthTBps: 2.04,
    nvlinkGBps: 600,
    baseMfu: 0.41,
    onDemandPerGpuHr: 5.12,
    spotPerGpuHr: 1.79,
    reservedPerGpuHr: 3.14,
    color: '#a78bfa'
  },
  {
    id: 'a100_40_aws',
    generation: 'A100',
    label: 'NVIDIA A100 SXM4 40GB (AWS p4d)',
    shortLabel: 'A100 40GB (AWS p4d)',
    provider: 'AWS EC2',
    bf16TflopsPerGpu: 312,
    fp8TflopsPerGpu: 624,
    vramPerGpuGB: 40,
    hbmBandwidthTBps: 1.56,
    nvlinkGBps: 600,
    baseMfu: 0.38,
    onDemandPerGpuHr: 4.1,
    spotPerGpuHr: 1.43,
    reservedPerGpuHr: 2.51,
    color: '#94a3b8'
  }
];

interface ClusterMetricRow {
  spec: GpuClusterSpec;
  hourlyPerGpu: number;
  hourlyClusterCost: number;
  effectiveMfu: number;
  rawTflopsPerDollar: number;
  effectiveTflopsPerDollar: number;
  effectiveClusterTflops: number;
  estTrainingHours: number;
  estTrainingCostUSD: number;
}

function evaluateClusterForArch(
  spec: GpuClusterSpec,
  arch: KhmerArchProfile,
  gpuCount: number,
  precision: ComputePrecision,
  pricing: PricingModel
): ClusterMetricRow {
  const hourlyPerGpu =
    pricing === 'spot'
      ? spec.spotPerGpuHr
      : pricing === 'reserved_1yr'
      ? spec.reservedPerGpuHr
      : spec.onDemandPerGpuHr;

  const isQuantized = precision === 'int8';
  const rawPerGpu =
    isQuantized && spec.generation !== 'A100'
      ? spec.fp8TflopsPerGpu * 0.88 // realistic FP8 effective peak scaling
      : isQuantized
      ? spec.bf16TflopsPerGpu * 1.48 // INT8 TensorCore on A100
      : precision === 'fp16'
      ? spec.bf16TflopsPerGpu * 0.94
      : spec.bf16TflopsPerGpu;

  // Architecture penalty for small VRAM (activation checkpointing recompute) and multi-node scaling
  const vramRecomputePenalty =
    spec.vramPerGpuGB <= 40 && arch.paramsB >= 7
      ? 0.82
      : spec.vramPerGpuGB <= 80 && arch.paramsB >= 13 && arch.seqLen >= 16384
      ? 0.91
      : 1.0;

  const scaleCommPenalty =
    gpuCount >= 64 && spec.generation === 'A100'
      ? 0.9
      : gpuCount >= 64 && spec.generation === 'H100'
      ? 0.95
      : gpuCount >= 64 && spec.generation === 'B200'
      ? 0.97
      : 1.0;

  const contextBonus =
    arch.seqLen >= 8192 && spec.generation === 'B200'
      ? 1.05
      : arch.seqLen >= 8192 && spec.generation === 'H100'
      ? 1.02
      : 1.0;

  const effectiveMfu = Math.min(
    0.66,
    Math.max(0.24, spec.baseMfu * vramRecomputePenalty * scaleCommPenalty * contextBonus)
  );

  const effectiveClusterTflops = rawPerGpu * gpuCount * effectiveMfu;
  const rawClusterTflops = rawPerGpu * gpuCount;
  const hourlyClusterCost = hourlyPerGpu * gpuCount;

  const rawTflopsPerDollar = Number((rawClusterTflops / hourlyClusterCost).toFixed(1));
  const effectiveTflopsPerDollar = Number(
    (effectiveClusterTflops / hourlyClusterCost).toFixed(1)
  );

  // Chinchilla 6 * N * D FLOPs
  const totalFlops = 6 * (arch.paramsB * 1e9) * (arch.tokensB * 1e9);
  const estTrainingHours = Math.max(
    0.5,
    Number((totalFlops / (effectiveClusterTflops * 1e12 * 3600)).toFixed(1))
  );
  const estTrainingCostUSD = Math.round(estTrainingHours * hourlyClusterCost);

  return {
    spec,
    hourlyPerGpu,
    hourlyClusterCost: Number(hourlyClusterCost.toFixed(2)),
    effectiveMfu,
    rawTflopsPerDollar,
    effectiveTflopsPerDollar,
    effectiveClusterTflops: Math.round(effectiveClusterTflops),
    estTrainingHours,
    estTrainingCostUSD
  };
}

interface GpuTflopsPerDollarChartProps {
  defaultParamsB?: number;
  defaultGpuCount?: number;
  defaultPrecision?: ComputePrecision;
  defaultPricingModel?: PricingModel;
}

export const GpuTflopsPerDollarChart: React.FC<GpuTflopsPerDollarChartProps> = ({
  defaultParamsB = 1.5,
  defaultGpuCount = 16,
  defaultPrecision = 'bf16',
  defaultPricingModel = 'on_demand'
}) => {
  const { language, isKm, tr } = useLanguage();

  const initialArch: KhmerArchId =
    defaultParamsB >= 10
      ? 'khmer_13b'
      : defaultParamsB >= 6
      ? 'khmer_7b'
      : defaultParamsB >= 2.5
      ? 'khmer_3b'
      : 'khmer_1_5b';

  const [archId, setArchId] = useState<KhmerArchId>(initialArch);
  const [gpuCount, setGpuCount] = useState<number>(
    [8, 16, 32, 64].includes(defaultGpuCount) ? defaultGpuCount : 16
  );
  const [precision, setPrecision] = useState<ComputePrecision>(defaultPrecision);
  const [pricingModel, setPricingModel] = useState<PricingModel>(defaultPricingModel);
  const [chartView, setChartView] = useState<ChartView>('bar');
  const [selectedClusterId, setSelectedClusterId] = useState<string>('b200_hgx');

  const svgRef = useRef<SVGSVGElement | null>(null);
  const activeArch = KHMER_ARCH_PROFILES[archId];

  const rows = useMemo<ClusterMetricRow[]>(() => {
    return GPU_CLUSTERS.map((spec) =>
      evaluateClusterForArch(spec, activeArch, gpuCount, precision, pricingModel)
    ).sort((a, b) => b.effectiveTflopsPerDollar - a.effectiveTflopsPerDollar);
  }, [activeArch, gpuCount, precision, pricingModel]);

  const scalingCurveData = useMemo(() => {
    const archOrder: KhmerArchId[] = ['khmer_1_5b', 'khmer_3b', 'khmer_7b', 'khmer_13b'];
    const repClusters = ['b200_hgx', 'h100_lambda', 'h100_gcp', 'a100_80_aws', 'a100_40_aws'];
    return repClusters.map((cid) => {
      const spec = GPU_CLUSTERS.find((g) => g.id === cid)!;
      return {
        spec,
        points: archOrder.map((aid) => {
          const a = KHMER_ARCH_PROFILES[aid];
          const res = evaluateClusterForArch(spec, a, gpuCount, precision, pricingModel);
          return {
            archId: aid,
            archLabel: `${a.paramsB}B (${a.seqLen / 1024}k)`,
            effectiveTflopsPerDollar: res.effectiveTflopsPerDollar
          };
        })
      };
    });
  }, [gpuCount, precision, pricingModel]);

  useEffect(() => {
    if (!svgRef.current) return;
    const svg = d3.select(svgRef.current);
    svg.selectAll('*').remove();

    const width = 760;
    const height = 310;
    const margin =
      chartView === 'bar'
        ? { top: 26, right: 92, bottom: 44, left: 175 }
        : { top: 28, right: 32, bottom: 48, left: 64 };
    const innerWidth = width - margin.left - margin.right;
    const innerHeight = height - margin.top - margin.bottom;

    svg.attr('viewBox', `0 0 ${width} ${height}`);

    const g = svg
      .append('g')
      .attr('transform', `translate(${margin.left},${margin.top})`);

    if (chartView === 'bar') {
      const maxVal = Math.max(
        100,
        d3.max(rows, (r) => Math.max(r.rawTflopsPerDollar, r.effectiveTflopsPerDollar)) || 400
      );
      const x = d3.scaleLinear().domain([0, maxVal * 1.1]).range([0, innerWidth]);
      const y = d3
        .scaleBand()
        .domain(rows.map((r) => r.spec.shortLabel))
        .range([0, innerHeight])
        .padding(0.28);

      // Vertical gridlines
      g.append('g')
        .selectAll('line')
        .data(x.ticks(6))
        .enter()
        .append('line')
        .attr('x1', (d) => x(d))
        .attr('x2', (d) => x(d))
        .attr('y1', 0)
        .attr('y2', innerHeight)
        .attr('stroke', 'rgba(148, 163, 184, 0.14)')
        .attr('stroke-dasharray', '3,3');

      // Raw Peak TFLOPS/$ Ghost Bar
      g.selectAll('.raw-bar')
        .data(rows)
        .enter()
        .append('rect')
        .attr('x', 0)
        .attr('y', (d) => y(d.spec.shortLabel) ?? 0)
        .attr('width', (d) => x(d.rawTflopsPerDollar))
        .attr('height', y.bandwidth())
        .attr('rx', 5)
        .attr('fill', (d) => d.spec.color)
        .attr('fill-opacity', 0.14)
        .attr('stroke', (d) => d.spec.color)
        .attr('stroke-opacity', 0.35)
        .attr('stroke-dasharray', '3,2');

      // Effective MFU-Adjusted TFLOPS/$ Bar
      g.selectAll('.eff-bar')
        .data(rows)
        .enter()
        .append('rect')
        .attr('x', 0)
        .attr('y', (d) => (y(d.spec.shortLabel) ?? 0) + 3)
        .attr('width', (d) => x(d.effectiveTflopsPerDollar))
        .attr('height', Math.max(8, y.bandwidth() - 6))
        .attr('rx', 4)
        .attr('fill', (d) => d.spec.color)
        .attr('fill-opacity', (d) => (d.spec.id === selectedClusterId ? 0.96 : 0.78))
        .attr('stroke', (d) => (d.spec.id === selectedClusterId ? '#ffffff' : 'none'))
        .attr('stroke-width', 1.5)
        .style('cursor', 'pointer')
        .on('click', (_e, d) => setSelectedClusterId(d.spec.id))
        .on('mouseenter', (_e, d) => setSelectedClusterId(d.spec.id));

      // Value labels
      g.selectAll('.val-label')
        .data(rows)
        .enter()
        .append('text')
        .attr('x', (d) => x(d.rawTflopsPerDollar) + 8)
        .attr('y', (d) => (y(d.spec.shortLabel) ?? 0) + y.bandwidth() / 2 + 4)
        .attr('fill', '#e2e8f0')
        .attr('font-size', '11px')
        .attr('font-weight', '700')
        .attr('font-family', 'JetBrains Mono, monospace')
        .text((d) => `${d.effectiveTflopsPerDollar.toFixed(0)} eff / ${d.rawTflopsPerDollar.toFixed(0)} peak`);

      // Y Axis (Cluster Labels)
      g.append('g')
        .call(d3.axisLeft(y).tickSize(0))
        .call((axis) => axis.select('.domain').attr('stroke', '#334155'))
        .call((axis) =>
          axis
            .selectAll('.tick text')
            .attr('fill', '#e2e8f0')
            .attr('font-size', '11px')
            .attr('font-family', 'JetBrains Mono, monospace')
            .attr('dx', '-6')
        );

      // X Axis
      g.append('g')
        .attr('transform', `translate(0,${innerHeight})`)
        .call(d3.axisBottom(x).ticks(6).tickFormat((d) => `${d}`))
        .call((axis) => axis.select('.domain').attr('stroke', '#334155'))
        .call((axis) =>
          axis
            .selectAll('.tick text')
            .attr('fill', '#94a3b8')
            .attr('font-size', '10px')
            .attr('font-family', 'JetBrains Mono, monospace')
        );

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
            ? 'ប្រសិទ្ធភាព TFLOPS ក្នុង ១ ដុល្លារ (Effective MFU vs Peak) · ចុចលើរបារដើម្បីពិនិត្យ'
            : 'EFFECTIVE TFLOPS PER DOLLAR (SOLID = ARCHITECTURE MFU · DASHED = PEAK) · CLICK TO INSPECT'
        );
    } else {
      // Multi-Line Architecture Scaling Curve (1.5B -> 3B -> 7B -> 13B)
      const xLabels = ['1.5B (4k)', '3B (8k)', '7B (8k)', '13B (16k)'];
      const x = d3.scalePoint<string>().domain(xLabels).range([0, innerWidth]).padding(0.25);
      const maxEff =
        d3.max(scalingCurveData, (s) => d3.max(s.points, (p) => p.effectiveTflopsPerDollar)) || 400;
      const y = d3.scaleLinear().domain([0, maxEff * 1.15]).nice().range([innerHeight, 0]);

      g.append('g')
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

      const lineGen = d3
        .line<{ archLabel: string; effectiveTflopsPerDollar: number }>()
        .x((d) => x(d.archLabel) ?? 0)
        .y((d) => y(d.effectiveTflopsPerDollar))
        .curve(d3.curveMonotoneX);

      scalingCurveData.forEach((series) => {
        const isSel = series.spec.id === selectedClusterId;
        g.append('path')
          .datum(series.points)
          .attr('fill', 'none')
          .attr('stroke', series.spec.color)
          .attr('stroke-width', isSel ? 3.2 : 2)
          .attr('stroke-opacity', isSel ? 1 : 0.65)
          .attr('d', lineGen);

        g.selectAll(`.dot-${series.spec.id}`)
          .data(series.points)
          .enter()
          .append('circle')
          .attr('cx', (d) => x(d.archLabel) ?? 0)
          .attr('cy', (d) => y(d.effectiveTflopsPerDollar))
          .attr('r', isSel ? 5 : 3.5)
          .attr('fill', series.spec.color)
          .attr('stroke', '#020617')
          .attr('stroke-width', 1.5)
          .style('cursor', 'pointer')
          .on('click', () => setSelectedClusterId(series.spec.id));
      });

      g.append('g')
        .attr('transform', `translate(0,${innerHeight})`)
        .call(d3.axisBottom(x))
        .call((axis) => axis.select('.domain').attr('stroke', '#334155'))
        .call((axis) =>
          axis
            .selectAll('.tick text')
            .attr('fill', '#e2e8f0')
            .attr('font-size', '11px')
            .attr('font-family', 'JetBrains Mono, monospace')
        );

      g.append('g')
        .call(d3.axisLeft(y).ticks(5))
        .call((axis) => axis.select('.domain').attr('stroke', '#334155'))
        .call((axis) =>
          axis
            .selectAll('.tick text')
            .attr('fill', '#94a3b8')
            .attr('font-size', '10px')
            .attr('font-family', 'JetBrains Mono, monospace')
        );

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
            ? 'ទំហំស្ថាបត្យកម្ម KHMER TRANSFORMER (ប៉ារ៉ាម៉ែត្រ និងបរិបទ)'
            : 'KHMER TRANSFORMER ARCHITECTURE SCALE (PARAMS & CONTEXT WINDOW)'
        );

      svg
        .append('text')
        .attr('transform', 'rotate(-90)')
        .attr('x', -(margin.top + innerHeight / 2))
        .attr('y', 18)
        .attr('text-anchor', 'middle')
        .attr('fill', '#fbbf24')
        .attr('font-size', '10px')
        .attr('font-family', 'JetBrains Mono, monospace')
        .text('EFF. TFLOPS / $');
    }
  }, [rows, scalingCurveData, chartView, selectedClusterId, language, isKm]);

  const bestCluster = rows[0];
  const inspected = rows.find((r) => r.spec.id === selectedClusterId) || bestCluster;

  return (
    <section className="p-6 rounded-2xl border border-slate-800 bg-slate-900/50 space-y-5">
      {/* Header & Chart View Switcher */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-b border-slate-800 pb-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <Cpu className="w-5 h-5 text-amber-400 shrink-0" />
            <h3 className={`text-lg font-bold text-white ${isKm ? 'font-khmer' : ''}`}>
              {tr(
                'GPU Generation TFLOPS-per-Dollar Efficiency (A100 vs. H100 vs. B200)',
                'ប្រសិទ្ធភាព TFLOPS ក្នុង ១ ដុល្លារតាមជំនាន់ GPU (A100 ធៀប H100 ធៀប B200)'
              )}
            </h3>
          </div>
          <p className={`text-xs text-slate-400 max-w-2xl ${isKm ? 'font-khmer' : ''}`}>
            {tr(
              'D3 benchmark comparing effective architecture-adjusted TFLOPS per dollar across Ampere (A100), Hopper (H100), and Blackwell (B200) clusters for Khmer transformer pretraining.',
              'ក្រាហ្វ D3 ប្រៀបធៀប TFLOPS មានប្រសិទ្ធភាពក្នុង ១ ដុល្លារ រវាងចង្កោម A100, H100 និង B200 សម្រាប់ការបង្វឹកស្ថាបត្យកម្ម Transformer ភាសាខ្មែរ។'
            )}
          </p>
        </div>

        <div className="flex items-center rounded-xl bg-slate-950 border border-slate-800 p-1 font-mono text-xs shrink-0 self-start lg:self-auto">
          <button
            type="button"
            onClick={() => setChartView('bar')}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-bold transition-colors whitespace-nowrap ${
              chartView === 'bar'
                ? 'bg-amber-400 text-slate-950'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            <BarChart3 className="w-3.5 h-3.5" />
            <span>{tr('Cluster Ranking', 'ចំណាត់ថ្នាក់ចង្កោម')}</span>
          </button>
          <button
            type="button"
            onClick={() => setChartView('scaling_curve')}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-bold transition-colors whitespace-nowrap ${
              chartView === 'scaling_curve'
                ? 'bg-cyan-400 text-slate-950'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            <TrendingUp className="w-3.5 h-3.5" />
            <span>{tr('Arch Scale Curve', 'ខ្សែកោងទំហំម៉ូដែល')}</span>
          </button>
        </div>
      </div>

      {/* Controls: Khmer Transformer Architecture, Precision, Cluster Scale, Pricing */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3">
        {/* Architecture Selector */}
        <div className="p-3.5 rounded-xl bg-slate-950/75 border border-slate-800 space-y-2">
          <div className={`text-[11px] font-semibold text-slate-300 flex items-center gap-1.5 ${isKm ? 'font-khmer' : ''}`}>
            <Layers className="w-3.5 h-3.5 text-amber-400" />
            <span>{tr('Khmer Architecture', 'ស្ថាបត្យកម្មខ្មែរ')}</span>
          </div>
          <select
            value={archId}
            onChange={(e) => setArchId(e.target.value as KhmerArchId)}
            className="w-full py-1.5 px-2.5 rounded-lg bg-slate-900 border border-slate-800 text-xs font-mono text-white focus:outline-none focus:border-amber-400"
          >
            {Object.values(KHMER_ARCH_PROFILES).map((arch) => (
              <option key={arch.id} value={arch.id}>
                {isKm ? arch.labelKm : arch.label}
              </option>
            ))}
          </select>
        </div>

        {/* Precision Selector */}
        <div className="p-3.5 rounded-xl bg-slate-950/75 border border-slate-800 space-y-2">
          <div className={`text-[11px] font-semibold text-slate-300 flex items-center gap-1.5 ${isKm ? 'font-khmer' : ''}`}>
            <Zap className="w-3.5 h-3.5 text-emerald-400" />
            <span>{tr('Compute Precision', 'ភាពជាក់លាក់គណនា')}</span>
          </div>
          <div className="grid grid-cols-3 gap-1 font-mono text-[11px]">
            {(['fp16', 'bf16', 'int8'] as ComputePrecision[]).map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => setPrecision(p)}
                className={`py-1.5 rounded-lg font-bold transition-colors ${
                  precision === p
                    ? 'bg-emerald-400 text-slate-950'
                    : 'bg-slate-900 border border-slate-800 text-slate-400 hover:text-white'
                }`}
              >
                {p === 'int8' ? 'FP8/INT8' : p.toUpperCase()}
              </button>
            ))}
          </div>
        </div>

        {/* Cluster GPU Count */}
        <div className="p-3.5 rounded-xl bg-slate-950/75 border border-slate-800 space-y-2">
          <div className={`text-[11px] font-semibold text-slate-300 ${isKm ? 'font-khmer' : ''}`}>
            {tr('Cluster GPU Count', 'ចំនួន GPU ក្នុងចង្កោម')}
          </div>
          <div className="grid grid-cols-4 gap-1 font-mono text-[11px]">
            {[8, 16, 32, 64].map((cnt) => (
              <button
                key={cnt}
                type="button"
                onClick={() => setGpuCount(cnt)}
                className={`py-1.5 rounded-lg font-bold tabular-nums transition-colors ${
                  gpuCount === cnt
                    ? 'bg-cyan-400 text-slate-950'
                    : 'bg-slate-900 border border-slate-800 text-slate-400 hover:text-white'
                }`}
              >
                {cnt}×
              </button>
            ))}
          </div>
        </div>

        {/* Pricing Tier */}
        <div className="p-3.5 rounded-xl bg-slate-950/75 border border-slate-800 space-y-2">
          <div className={`text-[11px] font-semibold text-slate-300 flex items-center gap-1.5 ${isKm ? 'font-khmer' : ''}`}>
            <DollarSign className="w-3.5 h-3.5 text-amber-400" />
            <span>{tr('Cloud Pricing Tier', 'កម្រិតតម្លៃពពក')}</span>
          </div>
          <div className="grid grid-cols-3 gap-1 font-mono text-[11px]">
            {(
              [
                { id: 'on_demand', label: tr('On-Demand', 'តាមតម្រូវការ') },
                { id: 'spot', label: 'Spot' },
                { id: 'reserved_1yr', label: '1-Yr' }
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setPricingModel(opt.id)}
                className={`py-1.5 px-1 rounded-lg font-bold truncate transition-colors ${
                  pricingModel === opt.id
                    ? 'bg-amber-400 text-slate-950'
                    : 'bg-slate-900 border border-slate-800 text-slate-400 hover:text-white'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Architecture Note & Top Winner */}
      <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
        <span className={`text-slate-400 ${isKm ? 'font-khmer' : ''}`}>
          {isKm ? activeArch.noteKm : activeArch.note}
        </span>
        <span className="inline-flex items-center gap-1.5 font-mono text-emerald-300 font-semibold tabular-nums">
          <Award className="w-3.5 h-3.5 text-amber-400" />
          <span>
            {tr('Best Efficiency:', 'ប្រសិទ្ធភាពខ្ពស់បំផុត៖')} {bestCluster.spec.shortLabel} ({bestCluster.effectiveTflopsPerDollar} TFLOPS/$)
          </span>
        </span>
      </div>

      {/* D3 SVG Visualization */}
      <div className="w-full overflow-x-auto rounded-xl bg-slate-950/85 border border-slate-800 p-3 flex justify-center">
        <svg
          ref={svgRef}
          className="w-full max-w-4xl h-auto"
          style={{ minWidth: '560px' }}
        />
      </div>

      {/* Inspected Cluster Telemetry Card */}
      <div className="p-4 rounded-xl bg-slate-950/80 border border-slate-800 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="space-y-0.5">
          <div className="flex items-center gap-2 text-xs font-bold text-white">
            <span
              className="w-2.5 h-2.5 rounded-full shrink-0"
              style={{ backgroundColor: inspected.spec.color }}
            />
            <span>{inspected.spec.label}</span>
            <span className="text-slate-500 font-mono font-normal">
              ({gpuCount}× GPUs · {inspected.spec.vramPerGpuGB}GB VRAM/GPU)
            </span>
          </div>
          <div className="text-[11px] font-mono text-slate-400 tabular-nums">
            NVLink: {inspected.spec.nvlinkGBps} GB/s · HBM: {inspected.spec.hbmBandwidthTBps} TB/s · Rate: ${inspected.hourlyPerGpu.toFixed(2)}/GPU/hr
          </div>
        </div>

        <div className="grid grid-cols-4 gap-4 text-xs font-mono tabular-nums shrink-0">
          <div>
            <div className="text-[10px] text-slate-500">{tr('EFF. TFLOPS/$', 'TFLOPS/$ ពិត')}</div>
            <div className="text-amber-300 font-bold">{inspected.effectiveTflopsPerDollar}</div>
          </div>
          <div>
            <div className="text-[10px] text-slate-500">{tr('ARCH MFU', 'MFU ជាក់ស្តែង')}</div>
            <div className="text-emerald-300 font-bold">{Math.round(inspected.effectiveMfu * 100)}%</div>
          </div>
          <div>
            <div className="text-[10px] text-slate-500">{tr('EST. TIME', 'រយៈពេលប៉ាន់ស្មាន')}</div>
            <div className="text-cyan-300 font-bold">{inspected.estTrainingHours}h</div>
          </div>
          <div>
            <div className="text-[10px] text-slate-500">{tr('RUN BUDGET', 'ថវិកាបង្វឹក')}</div>
            <div className="text-white font-bold">${inspected.estTrainingCostUSD.toLocaleString()}</div>
          </div>
        </div>
      </div>
    </section>
  );
};
