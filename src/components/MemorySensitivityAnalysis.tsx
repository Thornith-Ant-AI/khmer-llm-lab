import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as d3 from 'd3';
import {
  SlidersHorizontal,
  Layers,
  AlertTriangle,
  CheckCircle2,
  Cpu
} from 'lucide-react';
import { useLanguage } from '../contexts/LanguageContext';
import { ComputePrecision } from '../types';

type ActivationCheckpointMode = 'none' | 'selective' | 'full';
type SweepAxisMode = 'hidden_dim' | 'gqa_heads';

interface MemoryBreakdownGB {
  weightsSharded: number;
  gradientsSharded: number;
  optimizerSharded: number;
  activationsNonKv: number;
  kvAttentionBuffer: number;
  totalPerGpuGB: number;
}

interface SweepPoint {
  xLabel: string;
  xNumeric: number;
  totalPerGpuGB: number;
  kvAndActGB: number;
  statesGB: number;
  isCurrent: boolean;
}

interface MemorySensitivityAnalysisProps {
  modelParamsB: number;
  seqLength: number;
  gpuCount: number;
  precision: ComputePrecision;
  vramPerGpuGB: number;
}

const QUERY_HEAD_OPTIONS = [16, 24, 32, 48, 64] as const;
const HIDDEN_DIM_OPTIONS = [1536, 2048, 2560, 3072, 4096, 5120] as const;

function computeMemoryForArchitecture(params: {
  baseModelParamsB: number;
  queryHeads: number;
  kvHeads: number;
  hiddenDim: number;
  seqLength: number;
  microBatch: number;
  gpuCount: number;
  precision: ComputePrecision;
  ckptMode: ActivationCheckpointMode;
}): MemoryBreakdownGB & { effectiveParamsB: number; numLayers: number; gqaRatio: number } {
  const safeGpus = Math.max(1, params.gpuCount);
  const gqaRatio = Math.max(1, Math.round(params.queryHeads / Math.max(1, params.kvHeads)));

  // Infer baseline hidden dim from model scale (e.g. 1.5B -> 2048, 3B -> 2560, 7B -> 4096)
  const baselineHidden =
    params.baseModelParamsB <= 1.0
      ? 1536
      : params.baseModelParamsB <= 2.2
      ? 2048
      : params.baseModelParamsB <= 4.5
      ? 2560
      : 4096;

  const baseLayers =
    params.baseModelParamsB <= 1.0
      ? 18
      : params.baseModelParamsB <= 2.2
      ? 24
      : params.baseModelParamsB <= 4.5
      ? 32
      : 36;

  // Scaling hidden dimension scales parameter footprint quadratically in attention/MLP (plus GQA KV projection weight savings)
  const hiddenScale = params.hiddenDim / baselineHidden;
  const gqaWeightFactor = 0.86 + 0.14 * (params.kvHeads / params.queryHeads);
  const effectiveParamsB = Number(
    (params.baseModelParamsB * Math.pow(hiddenScale, 1.45) * gqaWeightFactor).toFixed(2)
  );

  const bytesPerWeight = params.precision === 'int8' ? 1.15 : 2.0;
  const bytesPerGrad = params.precision === 'int8' ? 2.0 : 2.0;

  // FSDP Stage 3 shards weights, gradients, and FP32 AdamW optimizer states (master + m + v = 12 bytes) across GPUs
  const weightsSharded = Number(((effectiveParamsB * bytesPerWeight) / safeGpus).toFixed(2));
  const gradientsSharded = Number(((effectiveParamsB * bytesPerGrad) / safeGpus).toFixed(2));
  const optimizerSharded = Number(((effectiveParamsB * 12) / safeGpus).toFixed(2));

  // Activation memory scales with batch * seq * layers * hiddenDim, modulated by activation checkpointing
  const ckptFactor =
    params.ckptMode === 'full' ? 0.34 : params.ckptMode === 'selective' ? 0.62 : 1.0;

  // Non-KV MLP/residual activation memory per micro-batch step
  const actFactorBytes = 10.5 * ckptFactor;
  const rawActGB =
    (baseLayers *
      params.microBatch *
      params.seqLength *
      params.hiddenDim *
      actFactorBytes) /
    1e9;
  const activationsNonKv = Number(Math.max(0.4, rawActGB).toFixed(2));

  // Attention + KV state overhead during forward/backward pass scales directly with kvHeads / queryHeads
  const attnKvScale = 0.18 + 0.82 * (params.kvHeads / params.queryHeads);
  const rawKvGB =
    ((baseLayers *
      params.microBatch *
      params.seqLength *
      params.hiddenDim *
      6.4 *
      attnKvScale *
      (params.ckptMode === 'full' ? 0.48 : 1.0)) /
      1e9) *
    (params.seqLength >= 4096 ? 1.18 : 1.0);
  const kvAttentionBuffer = Number(Math.max(0.25, rawKvGB).toFixed(2));

  const totalPerGpuGB = Number(
    (
      weightsSharded +
      gradientsSharded +
      optimizerSharded +
      activationsNonKv +
      kvAttentionBuffer
    ).toFixed(2)
  );

  return {
    weightsSharded,
    gradientsSharded,
    optimizerSharded,
    activationsNonKv,
    kvAttentionBuffer,
    totalPerGpuGB,
    effectiveParamsB,
    numLayers: baseLayers,
    gqaRatio
  };
}

export const MemorySensitivityAnalysis: React.FC<MemorySensitivityAnalysisProps> = ({
  modelParamsB,
  seqLength,
  gpuCount,
  precision,
  vramPerGpuGB
}) => {
  const { language, isKm, tr } = useLanguage();

  const [queryHeads, setQueryHeads] = useState<number>(32);
  const [kvHeads, setKvHeads] = useState<number>(8);
  const [hiddenDim, setHiddenDim] = useState<number>(2048);
  const [microBatch, setMicroBatch] = useState<number>(4);
  const [ckptMode, setCkptMode] = useState<ActivationCheckpointMode>('selective');
  const [sweepAxis, setSweepAxis] = useState<SweepAxisMode>('gqa_heads');

  const svgRef = useRef<SVGSVGElement | null>(null);

  // Valid KV head divisors <= queryHeads
  const validKvHeadOptions = useMemo(() => {
    const candidates = [1, 2, 4, 8, 16, 24, 32, 48, 64];
    return candidates.filter((kv) => kv <= queryHeads && queryHeads % kv === 0);
  }, [queryHeads]);

  const effectiveKvHeads = validKvHeadOptions.includes(kvHeads)
    ? kvHeads
    : validKvHeadOptions[Math.max(0, Math.floor(validKvHeadOptions.length / 2))] || 1;

  const activeMem = useMemo(
    () =>
      computeMemoryForArchitecture({
        baseModelParamsB: modelParamsB || 1.5,
        queryHeads,
        kvHeads: effectiveKvHeads,
        hiddenDim,
        seqLength: seqLength || 4096,
        microBatch,
        gpuCount: gpuCount || 16,
        precision,
        ckptMode
      }),
    [modelParamsB, queryHeads, effectiveKvHeads, hiddenDim, seqLength, microBatch, gpuCount, precision, ckptMode]
  );

  // Compare against full MHA (kvHeads === queryHeads)
  const mhaBaselineMem = useMemo(
    () =>
      computeMemoryForArchitecture({
        baseModelParamsB: modelParamsB || 1.5,
        queryHeads,
        kvHeads: queryHeads,
        hiddenDim,
        seqLength: seqLength || 4096,
        microBatch,
        gpuCount: gpuCount || 16,
        precision,
        ckptMode
      }),
    [modelParamsB, queryHeads, hiddenDim, seqLength, microBatch, gpuCount, precision, ckptMode]
  );

  const vramSavedVsMhaGB = Number(
    Math.max(0, mhaBaselineMem.totalPerGpuGB - activeMem.totalPerGpuGB).toFixed(2)
  );
  const vramSavedPct =
    mhaBaselineMem.totalPerGpuGB > 0
      ? Number(((vramSavedVsMhaGB / mhaBaselineMem.totalPerGpuGB) * 100).toFixed(1))
      : 0;

  const sweepPoints = useMemo<SweepPoint[]>(() => {
    if (sweepAxis === 'gqa_heads') {
      return validKvHeadOptions.map((kv) => {
        const res = computeMemoryForArchitecture({
          baseModelParamsB: modelParamsB || 1.5,
          queryHeads,
          kvHeads: kv,
          hiddenDim,
          seqLength: seqLength || 4096,
          microBatch,
          gpuCount: gpuCount || 16,
          precision,
          ckptMode
        });
        const label = kv === queryHeads ? `${kv} KV (MHA)` : kv === 1 ? '1 KV (MQA)' : `${kv} KV`;
        return {
          xLabel: label,
          xNumeric: kv,
          totalPerGpuGB: res.totalPerGpuGB,
          kvAndActGB: Number((res.kvAttentionBuffer + res.activationsNonKv).toFixed(2)),
          statesGB: Number((res.weightsSharded + res.gradientsSharded + res.optimizerSharded).toFixed(2)),
          isCurrent: kv === effectiveKvHeads
        };
      });
    }

    return HIDDEN_DIM_OPTIONS.map((dim) => {
      const res = computeMemoryForArchitecture({
        baseModelParamsB: modelParamsB || 1.5,
        queryHeads,
        kvHeads: effectiveKvHeads,
        hiddenDim: dim,
        seqLength: seqLength || 4096,
        microBatch,
        gpuCount: gpuCount || 16,
        precision,
        ckptMode
      });
      return {
        xLabel: `${dim}d`,
        xNumeric: dim,
        totalPerGpuGB: res.totalPerGpuGB,
        kvAndActGB: Number((res.kvAttentionBuffer + res.activationsNonKv).toFixed(2)),
        statesGB: Number((res.weightsSharded + res.gradientsSharded + res.optimizerSharded).toFixed(2)),
        isCurrent: dim === hiddenDim
      };
    });
  }, [
    sweepAxis,
    validKvHeadOptions,
    modelParamsB,
    queryHeads,
    effectiveKvHeads,
    hiddenDim,
    seqLength,
    microBatch,
    gpuCount,
    precision,
    ckptMode
  ]);

  // Render D3 Stacked Sensitivity Bar & VRAM Ceiling Chart
  useEffect(() => {
    if (!svgRef.current || sweepPoints.length === 0) return;

    const svg = d3.select(svgRef.current);
    svg.selectAll('*').remove();

    const width = 760;
    const height = 285;
    const margin = { top: 34, right: 28, bottom: 48, left: 56 };
    const innerWidth = width - margin.left - margin.right;
    const innerHeight = height - margin.top - margin.bottom;

    svg.attr('viewBox', `0 0 ${width} ${height}`);

    const g = svg
      .append('g')
      .attr('transform', `translate(${margin.left},${margin.top})`);

    const x = d3
      .scaleBand()
      .domain(sweepPoints.map((p) => p.xLabel))
      .range([0, innerWidth])
      .padding(0.32);

    const maxMemory = Math.max(
      vramPerGpuGB * 1.12,
      d3.max(sweepPoints, (p) => p.totalPerGpuGB) ?? 40
    );

    const y = d3
      .scaleLinear()
      .domain([0, maxMemory * 1.08])
      .nice()
      .range([innerHeight, 0]);

    // Horizontal Gridlines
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

    // Bars (bottom = Sharded Model States, top = Activations + KV Attention Buffer)
    const barGroups = g
      .selectAll('.sens-bar')
      .data(sweepPoints)
      .enter()
      .append('g')
      .attr('class', 'sens-bar')
      .style('cursor', 'pointer')
      .on('click', (_e, d) => {
        if (sweepAxis === 'gqa_heads') {
          setKvHeads(d.xNumeric);
        } else {
          setHiddenDim(d.xNumeric);
        }
      });

    // Sharded Model States segment
    barGroups
      .append('rect')
      .attr('x', (d) => x(d.xLabel) ?? 0)
      .attr('y', (d) => y(d.statesGB))
      .attr('width', x.bandwidth())
      .attr('height', (d) => Math.max(0, innerHeight - y(d.statesGB)))
      .attr('fill', '#0284c7')
      .attr('fill-opacity', (d) => (d.isCurrent ? 0.95 : 0.62));

    // Activations + KV Buffer segment stacked on top
    barGroups
      .append('rect')
      .attr('x', (d) => x(d.xLabel) ?? 0)
      .attr('y', (d) => y(d.totalPerGpuGB))
      .attr('width', x.bandwidth())
      .attr('height', (d) => Math.max(0, y(d.statesGB) - y(d.totalPerGpuGB)))
      .attr('rx', 4)
      .attr('fill', (d) => (d.totalPerGpuGB > vramPerGpuGB ? '#f43f5e' : '#10b981'))
      .attr('fill-opacity', (d) => (d.isCurrent ? 0.95 : 0.68));

    // Highlight border on currently selected architecture point
    barGroups
      .filter((d) => d.isCurrent)
      .append('rect')
      .attr('x', (d) => (x(d.xLabel) ?? 0) - 2)
      .attr('y', (d) => y(d.totalPerGpuGB) - 2)
      .attr('width', x.bandwidth() + 4)
      .attr('height', (d) => Math.max(0, innerHeight - y(d.totalPerGpuGB)) + 4)
      .attr('rx', 5)
      .attr('fill', 'none')
      .attr('stroke', '#fbbf24')
      .attr('stroke-width', 2);

    // Value label above each bar
    barGroups
      .append('text')
      .attr('x', (d) => (x(d.xLabel) ?? 0) + x.bandwidth() / 2)
      .attr('y', (d) => y(d.totalPerGpuGB) - 7)
      .attr('text-anchor', 'middle')
      .attr('fill', (d) =>
        d.totalPerGpuGB > vramPerGpuGB ? '#fda4af' : d.isCurrent ? '#fde68a' : '#cbd5e1'
      )
      .attr('font-size', '10.5px')
      .attr('font-weight', '700')
      .attr('font-family', 'JetBrains Mono, monospace')
      .text((d) => `${d.totalPerGpuGB.toFixed(1)} GB`);

    // Hardware Per-GPU VRAM Ceiling Line
    const vramY = y(vramPerGpuGB);
    g.append('line')
      .attr('x1', 0)
      .attr('x2', innerWidth)
      .attr('y1', vramY)
      .attr('y2', vramY)
      .attr('stroke', '#f43f5e')
      .attr('stroke-width', 1.8)
      .attr('stroke-dasharray', '6,4');

    g.append('text')
      .attr('x', innerWidth - 4)
      .attr('y', Math.max(12, vramY - 6))
      .attr('text-anchor', 'end')
      .attr('fill', '#fda4af')
      .attr('font-size', '10px')
      .attr('font-weight', '700')
      .attr('font-family', 'JetBrains Mono, monospace')
      .text(
        isKm
          ? `ដែនកំណត់ VRAM ក្នុង ១ GPU (${vramPerGpuGB} GB)`
          : `GPU VRAM CEILING (${vramPerGpuGB} GB / chip)`
      );

    // Axes
    g.append('g')
      .attr('transform', `translate(0,${innerHeight})`)
      .call(d3.axisBottom(x))
      .call((axis) => axis.select('.domain').attr('stroke', '#334155'))
      .call((axis) => axis.selectAll('.tick line').remove())
      .call((axis) =>
        axis
          .selectAll('.tick text')
          .attr('fill', '#cbd5e1')
          .attr('font-size', '10.5px')
          .attr('font-weight', '600')
          .attr('font-family', 'JetBrains Mono, monospace')
      );

    g.append('g')
      .call(
        d3
          .axisLeft(y)
          .ticks(5)
          .tickFormat((d) => `${d} GB`)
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

    svg
      .append('text')
      .attr('x', margin.left + innerWidth / 2)
      .attr('y', height - 10)
      .attr('text-anchor', 'middle')
      .attr('fill', '#64748b')
      .attr('font-size', '10px')
      .attr(
        'font-family',
        isKm ? 'Kantumruy Pro, sans-serif' : 'JetBrains Mono, monospace'
      )
      .text(
        sweepAxis === 'gqa_heads'
          ? isKm
            ? `ការប្រែប្រួលចំនួន KV Heads (GQA) លើ ${queryHeads} Query Heads · ចុចលើរបារដើម្បីជ្រើសរើស`
            : `SWEEPING GQA KV HEAD COUNT (${queryHeads} QUERY HEADS) · CLICK BAR TO SELECT`
          : isKm
          ? 'ការប្រែប្រួលទំហំ Hidden Layer Dimension (d_model) · ចុចលើរបារដើម្បីជ្រើសរើស'
          : 'SWEEPING HIDDEN LAYER DIMENSION (d_model) · CLICK BAR TO SELECT'
      );
  }, [sweepPoints, sweepAxis, queryHeads, vramPerGpuGB, language, isKm]);

  const fitsVram = activeMem.totalPerGpuGB <= vramPerGpuGB;
  const headroomGB = Number((vramPerGpuGB - activeMem.totalPerGpuGB).toFixed(1));

  return (
    <section className="p-6 rounded-2xl border border-slate-800 bg-slate-900/50 space-y-5">
      {/* Header & Sweep Axis Switcher */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-b border-slate-800 pb-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <SlidersHorizontal className="w-5 h-5 text-cyan-400 shrink-0" />
            <h3 className={`text-lg font-bold text-white ${isKm ? 'font-khmer' : ''}`}>
              {tr(
                'Sensitivity Analysis: GQA Head Count & Hidden Dimension Memory Impact',
                'ការវិភាគភាពរសើប៖ ឥទ្ធិពលនៃចំនួនក្បាល GQA និងទំហំ Hidden Layer លើអង្គចងចាំ VRAM'
              )}
            </h3>
          </div>
          <p className={`text-xs text-slate-400 max-w-2xl ${isKm ? 'font-khmer' : ''}`}>
            {tr(
              'Simulates how Grouped-Query Attention (KV head ratio) and Transformer hidden width (d_model) shift per-GPU activation buffers, FSDP sharded states, and OOM headroom.',
              'ក្លែងធ្វើពីរបៀបដែល Grouped-Query Attention (ចំនួន KV heads) និងទទឹង Hidden Layer (d_model) ប៉ះពាល់ដល់អង្គចងចាំសកម្មភាព ស្ថានភាព FSDP និងគម្លាតសុវត្ថិភាព OOM។'
            )}
          </p>
        </div>

        <div className="flex items-center rounded-xl bg-slate-950 border border-slate-800 p-1 font-mono text-xs shrink-0 self-start lg:self-auto">
          <button
            type="button"
            onClick={() => setSweepAxis('gqa_heads')}
            className={`px-3 py-1.5 rounded-lg font-bold transition-colors whitespace-nowrap ${
              sweepAxis === 'gqa_heads'
                ? 'bg-cyan-400 text-slate-950'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            {tr('Sweep GQA KV Heads', 'ប្រែប្រួល KV Heads')}
          </button>
          <button
            type="button"
            onClick={() => setSweepAxis('hidden_dim')}
            className={`px-3 py-1.5 rounded-lg font-bold transition-colors whitespace-nowrap ${
              sweepAxis === 'hidden_dim'
                ? 'bg-amber-400 text-slate-950'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            {tr('Sweep Hidden Dim', 'ប្រែប្រួល Hidden Dim')}
          </button>
        </div>
      </div>

      {/* Architectural Parameter Controls */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
        {/* Query Heads */}
        <div className="p-4 rounded-xl bg-slate-950/75 border border-slate-800 space-y-2">
          <div className="flex items-center justify-between text-xs font-mono">
            <span className="text-slate-300">{tr('Query Heads (Nq)', 'Query Heads (Nq)')}</span>
            <span className="text-cyan-300 font-bold tabular-nums">{queryHeads}</span>
          </div>
          <div className="grid grid-cols-5 gap-1">
            {QUERY_HEAD_OPTIONS.map((qh) => (
              <button
                key={qh}
                type="button"
                onClick={() => setQueryHeads(qh)}
                className={`py-1 rounded text-[11px] font-mono transition-colors ${
                  queryHeads === qh
                    ? 'bg-cyan-400 text-slate-950 font-bold'
                    : 'bg-slate-900 text-slate-400 hover:text-white border border-slate-800'
                }`}
              >
                {qh}
              </button>
            ))}
          </div>
        </div>

        {/* KV Heads (GQA Ratio) */}
        <div className="p-4 rounded-xl bg-slate-950/75 border border-slate-800 space-y-2">
          <div className="flex items-center justify-between text-xs font-mono">
            <span className="text-slate-300">{tr('KV Heads (GQA)', 'KV Heads (GQA)')}</span>
            <span className="text-emerald-300 font-bold tabular-nums">
              {effectiveKvHeads} ({activeMem.gqaRatio}:1)
            </span>
          </div>
          <div className="flex flex-wrap gap-1">
            {validKvHeadOptions.map((kv) => (
              <button
                key={kv}
                type="button"
                onClick={() => setKvHeads(kv)}
                className={`px-2 py-1 rounded text-[11px] font-mono transition-colors ${
                  effectiveKvHeads === kv
                    ? 'bg-emerald-400 text-slate-950 font-bold'
                    : 'bg-slate-900 text-slate-400 hover:text-white border border-slate-800'
                }`}
              >
                {kv}
              </button>
            ))}
          </div>
        </div>

        {/* Hidden Dimension */}
        <div className="p-4 rounded-xl bg-slate-950/75 border border-slate-800 space-y-2">
          <div className="flex items-center justify-between text-xs font-mono">
            <span className="text-slate-300">{tr('Hidden Dim (d_model)', 'ទំហំ Hidden Dim')}</span>
            <span className="text-amber-300 font-bold tabular-nums">{hiddenDim}</span>
          </div>
          <div className="grid grid-cols-3 gap-1">
            {HIDDEN_DIM_OPTIONS.map((dim) => (
              <button
                key={dim}
                type="button"
                onClick={() => setHiddenDim(dim)}
                className={`py-1 rounded text-[11px] font-mono transition-colors ${
                  hiddenDim === dim
                    ? 'bg-amber-400 text-slate-950 font-bold'
                    : 'bg-slate-900 text-slate-400 hover:text-white border border-slate-800'
                }`}
              >
                {dim}
              </button>
            ))}
          </div>
        </div>

        {/* Micro-Batch & Activation Checkpointing */}
        <div className="p-4 rounded-xl bg-slate-950/75 border border-slate-800 space-y-2">
          <div className="flex items-center justify-between text-xs font-mono">
            <span className="text-slate-300">{tr('Micro-Batch / Ckpt', 'Micro-Batch / Ckpt')}</span>
            <span className="text-white font-bold tabular-nums">B={microBatch}</span>
          </div>
          <div className="grid grid-cols-4 gap-1">
            {[1, 2, 4, 8].map((b) => (
              <button
                key={b}
                type="button"
                onClick={() => setMicroBatch(b)}
                className={`py-1 rounded text-[11px] font-mono transition-colors ${
                  microBatch === b
                    ? 'bg-slate-200 text-slate-950 font-bold'
                    : 'bg-slate-900 text-slate-400 hover:text-white border border-slate-800'
                }`}
              >
                {b}×
              </button>
            ))}
          </div>
          <div className="grid grid-cols-3 gap-1 pt-0.5">
            {(['none', 'selective', 'full'] as const).map((mode) => (
              <button
                key={mode}
                type="button"
                onClick={() => setCkptMode(mode)}
                className={`py-0.5 rounded text-[10px] font-mono uppercase transition-colors ${
                  ckptMode === mode
                    ? 'bg-cyan-500/25 border border-cyan-400/50 text-cyan-200 font-bold'
                    : 'bg-slate-900 text-slate-500 border border-slate-800 hover:text-slate-300'
                }`}
              >
                {mode}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Live Memory Overhead KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 font-mono tabular-nums">
        <div className="p-4 rounded-xl bg-slate-950/75 border border-slate-800 space-y-1">
          <div className="text-[10px] text-slate-400">{tr('TOTAL VRAM / GPU', 'VRAM សរុបក្នុង ១ GPU')}</div>
          <div className={`text-2xl font-bold ${fitsVram ? 'text-emerald-400' : 'text-rose-400'}`}>
            {activeMem.totalPerGpuGB} GB
          </div>
          <div className="text-[11px] text-slate-400">
            {fitsVram
              ? `+${headroomGB} GB ${tr('headroom', 'នៅសល់')}`
              : `${Math.abs(headroomGB)} GB ${tr('OVER OOM LIMIT', 'លើសកម្រិត OOM')}`}
          </div>
        </div>

        <div className="p-4 rounded-xl bg-slate-950/75 border border-slate-800 space-y-1">
          <div className="text-[10px] text-slate-400">{tr('KV & ATTENTION BUFFER', 'បណ្ដោះអាសន្ន KV & Attention')}</div>
          <div className="text-2xl font-bold text-cyan-300">{activeMem.kvAttentionBuffer} GB</div>
          <div className="text-[11px] text-slate-400">
            +{activeMem.activationsNonKv} GB {tr('FFN activations', 'សកម្មភាព FFN')}
          </div>
        </div>

        <div className="p-4 rounded-xl bg-slate-950/75 border border-slate-800 space-y-1">
          <div className="text-[10px] text-slate-400">{tr('FSDP SHARDED STATES', 'ស្ថានភាពចែករំលែក FSDP')}</div>
          <div className="text-2xl font-bold text-white">
            {(activeMem.weightsSharded + activeMem.gradientsSharded + activeMem.optimizerSharded).toFixed(1)} GB
          </div>
          <div className="text-[11px] text-slate-400">
            {tr('Effective', 'ទំហំជាក់ស្ដែង')} {activeMem.effectiveParamsB}B · {gpuCount}× {tr('chips', 'ឈីប')}
          </div>
        </div>

        <div className="p-4 rounded-xl bg-slate-950/75 border border-slate-800 space-y-1">
          <div className="text-[10px] text-slate-400">{tr('GQA SAVING VS MHA (1:1)', 'ការសន្សំ GQA ធៀប MHA')}</div>
          <div className="text-2xl font-bold text-amber-300">
            −{vramSavedVsMhaGB} GB
          </div>
          <div className="text-[11px] text-emerald-400">
            {vramSavedPct}% {tr('lower VRAM overhead', 'កាត់បន្ថយ VRAM')}
          </div>
        </div>
      </div>

      {/* Legend */}
      <div className="flex flex-wrap items-center justify-between gap-3 text-xs font-mono">
        <div className="flex flex-wrap items-center gap-4">
          <span className="flex items-center gap-1.5 text-sky-300">
            <span className="w-3 h-3 rounded bg-sky-600 inline-block" />
            <span>{tr('FSDP Sharded Model States', 'ស្ថានភាពម៉ូដែល FSDP')}</span>
          </span>
          <span className="flex items-center gap-1.5 text-emerald-300">
            <span className="w-3 h-3 rounded bg-emerald-500 inline-block" />
            <span>{tr('KV Cache & Activations (Safe)', 'KV Cache & សកម្មភាព (សុវត្ថិភាព)')}</span>
          </span>
          <span className="flex items-center gap-1.5 text-rose-300">
            <span className="w-3 h-3 rounded bg-rose-500 inline-block" />
            <span>{tr('Exceeds Hardware VRAM (OOM)', 'លើសដែនកំណត់ VRAM (OOM)')}</span>
          </span>
        </div>

        <span className="text-[11px] text-slate-400 flex items-center gap-1.5">
          <Cpu className="w-3.5 h-3.5 text-slate-500" />
          <span>seq={seqLength} · {precision.toUpperCase()} · {ckptMode} ckpt</span>
        </span>
      </div>

      {/* D3 Stacked Sensitivity Chart */}
      <div className="w-full overflow-x-auto rounded-xl bg-slate-950/85 border border-slate-800 p-3 flex justify-center">
        <svg
          ref={svgRef}
          className="w-full max-w-4xl h-auto"
          style={{ minWidth: '560px' }}
        />
      </div>

      {/* Advisory Status Footer */}
      <div
        className={`p-3.5 rounded-xl border flex items-start gap-3 text-xs ${
          fitsVram
            ? 'border-emerald-800/60 bg-emerald-950/20 text-emerald-200'
            : 'border-rose-800/70 bg-rose-950/25 text-rose-200'
        }`}
      >
        {fitsVram ? (
          <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
        ) : (
          <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
        )}
        <div className={isKm ? 'font-khmer leading-relaxed' : ''}>
          {fitsVram ? (
            <>
              <Layers className="w-3.5 h-3.5 inline mr-1.5 text-emerald-400" />
              {tr(
                `With ${queryHeads}:${effectiveKvHeads} GQA (${activeMem.gqaRatio}:1) and d_model=${hiddenDim}, per-GPU memory stands at ${activeMem.totalPerGpuGB} GB—leaving ${headroomGB} GB safe headroom under the ${vramPerGpuGB} GB accelerator limit.`,
                `ជាមួយ GQA ${queryHeads}:${effectiveKvHeads} (${activeMem.gqaRatio}:1) និង d_model=${hiddenDim} ការប្រើប្រាស់ VRAM ក្នុង ១ GPU គឺ ${activeMem.totalPerGpuGB} GB ដោយនៅសល់ចន្លោះសុវត្ថិភាព ${headroomGB} GB ក្រោមដែនកំណត់ ${vramPerGpuGB} GB។`
              )}
            </>
          ) : (
            tr(
              `OOM Warning: d_model=${hiddenDim} at micro-batch=${microBatch} requires ${activeMem.totalPerGpuGB} GB/GPU (exceeding ${vramPerGpuGB} GB). Lower KV heads (higher GQA ratio), switch activation checkpointing to FULL, or halve micro-batch size.`,
              `ការព្រមាន OOM៖ d_model=${hiddenDim} នៅ micro-batch=${microBatch} ត្រូវការ ${activeMem.totalPerGpuGB} GB/GPU (លើសពី ${vramPerGpuGB} GB)។ សូមបន្ថយ KV heads, ប្តូរ checkpointing ទៅ FULL ឬបន្ថយ micro-batch។`
            )
          )}
        </div>
      </div>
    </section>
  );
};
