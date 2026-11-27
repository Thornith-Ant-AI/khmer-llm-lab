import React, { useMemo, useState } from 'react';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Cell
} from 'recharts';
import {
  Cpu,
  Zap,
  Gauge,
  Layers,
  CheckCircle2,
  AlertTriangle,
  ArrowUpRight
} from 'lucide-react';
import { useLanguage } from '../contexts/LanguageContext';
import { ComputePrecision } from '../types';

export type GpuHardwareId =
  | 'h100_sxm5'
  | 'h100_pcie'
  | 'a100_80gb'
  | 'a100_40gb'
  | 'l40s_48gb'
  | 'tpu_v4';

interface HardwareSpec {
  id: GpuHardwareId;
  shortName: string;
  fullName: string;
  cloudInstanceId: string;
  bf16Tflops: number;
  hbmBandwidthGBs: number;
  vramGB: number;
  interconnectScore: number; // 0.85..1.0 scaling efficiency across nodes
  int8Multiplier: number;
  accentColor: string;
  interconnectLabel: string;
}

const HARDWARE_SPECS: Record<GpuHardwareId, HardwareSpec> = {
  h100_sxm5: {
    id: 'h100_sxm5',
    shortName: 'H100 SXM5',
    fullName: 'NVIDIA H100 SXM5 (80GB HBM3)',
    cloudInstanceId: 'gcp_a3_h100',
    bf16Tflops: 750,
    hbmBandwidthGBs: 3350,
    vramGB: 80,
    interconnectScore: 0.96,
    int8Multiplier: 1.78,
    accentColor: '#fbbf24',
    interconnectLabel: 'NVLink 4.0 (900 GB/s) · 3.2 Tbps IB'
  },
  h100_pcie: {
    id: 'h100_pcie',
    shortName: 'H100 PCIe',
    fullName: 'NVIDIA H100 PCIe (80GB HBM2e)',
    cloudInstanceId: 'lambda_h100_node',
    bf16Tflops: 510,
    hbmBandwidthGBs: 2000,
    vramGB: 80,
    interconnectScore: 0.9,
    int8Multiplier: 1.72,
    accentColor: '#f59e0b',
    interconnectLabel: 'PCIe Gen5 · NVLink Bridge'
  },
  a100_80gb: {
    id: 'a100_80gb',
    shortName: 'A100 80GB',
    fullName: 'NVIDIA A100 SXM4 (80GB HBM2e)',
    cloudInstanceId: 'aws_p4de_24xlarge',
    bf16Tflops: 312,
    hbmBandwidthGBs: 2039,
    vramGB: 80,
    interconnectScore: 0.91,
    int8Multiplier: 1.58,
    accentColor: '#22d3ee',
    interconnectLabel: 'NVLink 3.0 (600 GB/s) · 400G EFA'
  },
  a100_40gb: {
    id: 'a100_40gb',
    shortName: 'A100 40GB',
    fullName: 'NVIDIA A100 SXM4 (40GB HBM2e)',
    cloudInstanceId: 'aws_p4d_24xlarge',
    bf16Tflops: 312,
    hbmBandwidthGBs: 1555,
    vramGB: 40,
    interconnectScore: 0.89,
    int8Multiplier: 1.55,
    accentColor: '#38bdf8',
    interconnectLabel: 'NVLink 3.0 · 40GB Ceiling'
  },
  l40s_48gb: {
    id: 'l40s_48gb',
    shortName: 'L40S 48GB',
    fullName: 'NVIDIA L40S (48GB GDDR6)',
    cloudInstanceId: 'aws_p4d_24xlarge',
    bf16Tflops: 362,
    hbmBandwidthGBs: 864,
    vramGB: 48,
    interconnectScore: 0.84,
    int8Multiplier: 1.65,
    accentColor: '#a78bfa',
    interconnectLabel: 'PCIe Gen4 · No NVLink'
  },
  tpu_v4: {
    id: 'tpu_v4',
    shortName: 'TPU v4',
    fullName: 'Google Cloud TPU v4 (32GB HBM)',
    cloudInstanceId: 'gcp_tpu_v4_16',
    bf16Tflops: 275,
    hbmBandwidthGBs: 1200,
    vramGB: 32,
    interconnectScore: 0.95,
    int8Multiplier: 1.45,
    accentColor: '#34d399',
    interconnectLabel: '3D Optical Torus Interconnect'
  }
};

type GqaRatio = 1 | 4 | 8 | 16;

interface GpuBenchmarkingSimulatorProps {
  modelParamsB: number;
  targetTokensB: number;
  seqLength: number;
  gpuCount: number;
  precision: ComputePrecision;
  onApplyHardware?: (cloudInstanceId: string, gpuCount: number, mfu: number) => void;
}

function deriveGqaTopology(paramsB: number, gqaRatio: GqaRatio) {
  if (paramsB >= 6.5) {
    const queryHeads = 32;
    return {
      layers: 36,
      hiddenDim: 4096,
      queryHeads,
      kvHeads: Math.max(1, Math.round(queryHeads / gqaRatio)),
      headDim: 128
    };
  }
  if (paramsB >= 2.6) {
    const queryHeads = 24;
    return {
      layers: 32,
      hiddenDim: 3072,
      queryHeads,
      kvHeads: Math.max(1, Math.round(queryHeads / gqaRatio)),
      headDim: 128
    };
  }
  const queryHeads = 16;
  return {
    layers: 24,
    hiddenDim: 2048,
    queryHeads,
    kvHeads: Math.max(1, Math.round(queryHeads / gqaRatio)),
    headDim: 128
  };
}

function predictThroughputForHardware(params: {
  spec: HardwareSpec;
  modelParamsB: number;
  seqLength: number;
  gpuCount: number;
  precision: ComputePrecision;
  gqaRatio: GqaRatio;
  microBatchSize: number;
  flashAttnEnabled: boolean;
}) {
  const {
    spec,
    modelParamsB,
    seqLength,
    gpuCount,
    precision,
    gqaRatio,
    microBatchSize,
    flashAttnEnabled
  } = params;

  const topo = deriveGqaTopology(modelParamsB, gqaRatio);

  // FLOPs per token: 6*N dense MLP/Proj + attention quadratic term
  const denseFlopsPerToken = 6 * modelParamsB * 1e9;
  const attnFlopsPerToken = 12 * topo.layers * topo.hiddenDim * seqLength;
  const totalFlopsPerToken = denseFlopsPerToken + attnFlopsPerToken;

  // Precision multiplier
  const precMult =
    precision === 'int8'
      ? spec.int8Multiplier
      : precision === 'fp16'
      ? 0.94
      : 1.0;

  // GQA saves KV cache + activation bandwidth, raising MFU on attention-bound sequences
  const kvReductionPct = Number(((1 - 1 / gqaRatio) * 100).toFixed(1));
  const gqaEfficiencyLift =
    gqaRatio === 1 ? 0.91 : gqaRatio === 4 ? 1.0 : gqaRatio === 8 ? 1.04 : 1.055;

  // Memory-bandwidth & FlashAttention adjustment
  const bwNormalized = Math.min(1.06, 0.78 + (spec.hbmBandwidthGBs / 3350) * 0.28);
  const flashBonus = flashAttnEnabled
    ? seqLength >= 4096
      ? 1.24
      : 1.12
    : seqLength >= 4096
    ? 0.78
    : 0.9;

  // Micro-batch Tensor Core saturation
  const microBatchSat = 0.76 + 0.24 * (1 - Math.exp(-0.75 * microBatchSize));

  // Multi-node AllReduce scaling efficiency
  const nodeCount = Math.max(1, gpuCount / 8);
  const multiNodePenalty =
    nodeCount <= 1 ? 1.0 : Math.pow(spec.interconnectScore, Math.log2(nodeCount));

  // Base MFU anchored around 42–49% for modern H100 vs 33–39% for A100
  const baseMfu = spec.id.startsWith('h100') ? 0.45 : spec.id === 'tpu_v4' ? 0.43 : 0.37;
  const effectiveMfu = Math.min(
    0.66,
    Math.max(0.18, baseMfu * gqaEfficiencyLift * bwNormalized * flashBonus * microBatchSat * multiNodePenalty)
  );

  // Per-GPU VRAM footprint estimation (Weights + Grad + AdamW sharded + GQA activations)
  const shardedStateGb = (16 * modelParamsB) / Math.max(1, gpuCount);
  const kvBytesPerToken = 2 * topo.layers * topo.kvHeads * topo.headDim * 2; // BF16 K+V
  const actGbPerMicroSeq =
    ((topo.layers * topo.hiddenDim * seqLength * (flashAttnEnabled ? 8 : 16) +
      kvBytesPerToken * seqLength) /
      1024 ** 3) *
    (precision === 'int8' ? 0.72 : 1.0);
  const vramUsedGb = Number((shardedStateGb + microBatchSize * actGbPerMicroSeq).toFixed(1));
  const isOom = vramUsedGb > spec.vramGB * 0.95;

  const effectiveTflopsPerGpu = spec.bf16Tflops * precMult * effectiveMfu;
  const effectiveClusterTflops = effectiveTflopsPerGpu * gpuCount;

  // Actual throughput = Effective FLOPs/sec / FLOPs per token
  const rawTokensPerSec = (effectiveClusterTflops * 1e12) / totalFlopsPerToken;
  // OOM spills to host CPU offload (~45% penalty)
  const tokensPerSec = Math.round(isOom ? rawTokensPerSec * 0.55 : rawTokensPerSec);
  const tokensPerSecPerGpu = Math.round(tokensPerSec / Math.max(1, gpuCount));

  return {
    spec,
    topo,
    kvReductionPct,
    effectiveMfuPct: Number((effectiveMfu * 100).toFixed(1)),
    effectiveClusterTflops: Math.round(effectiveClusterTflops),
    tokensPerSec,
    tokensPerSecPerGpu,
    vramUsedGb,
    isOom
  };
}

export const GpuBenchmarkingSimulator: React.FC<GpuBenchmarkingSimulatorProps> = ({
  modelParamsB,
  targetTokensB,
  seqLength,
  gpuCount,
  precision,
  onApplyHardware
}) => {
  const { isKm, tr } = useLanguage();

  const [selectedGpuId, setSelectedGpuId] = useState<GpuHardwareId>('h100_sxm5');
  const [gqaRatio, setGqaRatio] = useState<GqaRatio>(4);
  const [microBatchSize, setMicroBatchSize] = useState<1 | 2 | 4 | 8>(4);
  const [flashAttnEnabled, setFlashAttnEnabled] = useState<boolean>(true);
  const [simGpuCount, setSimGpuCount] = useState<number>(gpuCount || 16);

  const benchmarks = useMemo(() => {
    return (Object.keys(HARDWARE_SPECS) as GpuHardwareId[]).map((id) =>
      predictThroughputForHardware({
        spec: HARDWARE_SPECS[id],
        modelParamsB: Math.max(0.5, modelParamsB || 1.5),
        seqLength: seqLength || 4096,
        gpuCount: Math.max(1, simGpuCount),
        precision,
        gqaRatio,
        microBatchSize,
        flashAttnEnabled
      })
    );
  }, [modelParamsB, seqLength, simGpuCount, precision, gqaRatio, microBatchSize, flashAttnEnabled]);

  const activeResult =
    benchmarks.find((b) => b.spec.id === selectedGpuId) || benchmarks[0];

  const mhaBaseline = useMemo(() => {
    return predictThroughputForHardware({
      spec: HARDWARE_SPECS[selectedGpuId],
      modelParamsB: Math.max(0.5, modelParamsB || 1.5),
      seqLength: seqLength || 4096,
      gpuCount: Math.max(1, simGpuCount),
      precision,
      gqaRatio: 1,
      microBatchSize,
      flashAttnEnabled
    });
  }, [selectedGpuId, modelParamsB, seqLength, simGpuCount, precision, microBatchSize, flashAttnEnabled]);

  const gqaSpeedupPct = Number(
    (
      ((activeResult.tokensPerSec - mhaBaseline.tokensPerSec) /
        Math.max(1, mhaBaseline.tokensPerSec)) *
      100
    ).toFixed(1)
  );

  const estDaysAtTarget = Number(
    (
      (Math.max(1, targetTokensB) * 1e9) /
      Math.max(1, activeResult.tokensPerSec) /
      86400
    ).toFixed(1)
  );

  const chartData = useMemo(
    () =>
      benchmarks.map((b) => ({
        name: b.spec.shortName,
        id: b.spec.id,
        tokensPerSec: b.tokensPerSec,
        tokensPerSecPerGpu: b.tokensPerSecPerGpu,
        mfu: b.effectiveMfuPct,
        color: b.spec.accentColor
      })),
    [benchmarks]
  );

  return (
    <div className="p-6 rounded-2xl border border-slate-800 bg-slate-900/50 space-y-6">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-b border-slate-800 pb-5">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <Gauge className="w-5 h-5 text-amber-400" />
            <h3 className={`text-lg font-bold text-white ${isKm ? 'font-khmer' : ''}`}>
              {tr('GPU Benchmarking Simulator (GQA Throughput Predictor)', 'កម្មវិធីពិសោធន៍វាស់ល្បឿន GPU (ព្យាករណ៍ Tokens/វិនាទី)')}
            </h3>
          </div>
          <p className={`text-xs text-slate-400 max-w-2xl ${isKm ? 'font-khmer' : ''}`}>
            {tr(
              'Select NVIDIA A100, H100, L40S, or Google TPU v4 hardware and tune Grouped-Query Attention (GQA) parameters to predict real training throughput in tokens/sec.',
              'ជ្រើសរើស GPU (A100, H100, L40S ឬ TPU v4) និងកែសម្រួលប៉ារ៉ាម៉ែត្រ GQA ដើម្បីព្យាករណ៍ល្បឿនបណ្តុះបណ្តាលពិតប្រាកដគិតជា tokens/វិនាទី។'
            )}
          </p>
        </div>

        {onApplyHardware && (
          <button
            type="button"
            onClick={() =>
              onApplyHardware(
                activeResult.spec.cloudInstanceId,
                simGpuCount,
                Number((activeResult.effectiveMfuPct / 100).toFixed(2))
              )
            }
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 font-bold text-xs transition-colors self-start lg:self-auto"
          >
            <span className={isKm ? 'font-khmer' : ''}>
              {tr('Apply Hardware to Calculator', 'អនុវត្តផ្នែករឹងនេះទៅម៉ាស៊ីនគណនា')}
            </span>
            <ArrowUpRight className="w-3.5 h-3.5" />
          </button>
        )}
      </div>

      {/* Hardware Selector Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
        {(Object.keys(HARDWARE_SPECS) as GpuHardwareId[]).map((id) => {
          const spec = HARDWARE_SPECS[id];
          const res = benchmarks.find((b) => b.spec.id === id);
          const isSelected = selectedGpuId === id;
          return (
            <button
              key={id}
              type="button"
              onClick={() => setSelectedGpuId(id)}
              className={`p-3 rounded-xl border text-left transition-all space-y-1.5 ${
                isSelected
                  ? 'bg-slate-800 border-amber-400/70 shadow-md'
                  : 'bg-slate-950/60 border-slate-800 hover:border-slate-700'
              }`}
            >
              <div className="flex items-center justify-between gap-1">
                <span className="text-xs font-bold font-mono text-white truncate">
                  {spec.shortName}
                </span>
                <span
                  className="w-2 h-2 rounded-full shrink-0"
                  style={{ backgroundColor: spec.accentColor }}
                />
              </div>
              <div className="text-[11px] font-mono text-slate-400 tabular-nums">
                {spec.vramGB}GB · {spec.bf16Tflops} TF
              </div>
              <div className="text-xs font-mono font-bold text-cyan-300 tabular-nums">
                {res ? `${(res.tokensPerSec / 1000).toFixed(1)}k tok/s` : ''}
              </div>
            </button>
          );
        })}
      </div>

      {/* GQA & Micro-Batch Controls */}
      <div className="grid grid-cols-1 md:grid-cols-4 gap-4 p-4 rounded-xl bg-slate-950/70 border border-slate-800 text-xs">
        {/* GQA Ratio */}
        <div className="space-y-2">
          <span className={`text-slate-400 font-semibold flex items-center gap-1.5 ${isKm ? 'font-khmer' : ''}`}>
            <Layers className="w-3.5 h-3.5 text-amber-400" />
            <span>{tr('GQA Query : KV Ratio', 'សមាមាត្រ GQA (Query : KV)')}</span>
          </span>
          <div className="flex items-center rounded-lg bg-slate-900 border border-slate-800 p-0.5 font-mono">
            {([1, 4, 8, 16] as GqaRatio[]).map((ratio) => (
              <button
                key={ratio}
                type="button"
                onClick={() => setGqaRatio(ratio)}
                className={`flex-1 py-1 rounded text-[11px] font-bold transition-colors ${
                  gqaRatio === ratio
                    ? 'bg-amber-400 text-slate-950'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                {ratio === 1 ? '1:1 MHA' : `${ratio}:1`}
              </button>
            ))}
          </div>
          <div className="text-[11px] font-mono text-slate-500">
            {activeResult.topo.layers}L · {activeResult.topo.queryHeads}Q / {activeResult.topo.kvHeads}KV
          </div>
        </div>

        {/* Micro-Batch Size */}
        <div className="space-y-2">
          <span className={`text-slate-400 font-semibold flex items-center gap-1.5 ${isKm ? 'font-khmer' : ''}`}>
            <Cpu className="w-3.5 h-3.5 text-cyan-400" />
            <span>{tr('Micro-Batch / GPU', 'Micro-Batch / GPU')}</span>
          </span>
          <div className="flex items-center rounded-lg bg-slate-900 border border-slate-800 p-0.5 font-mono">
            {([1, 2, 4, 8] as const).map((mb) => (
              <button
                key={mb}
                type="button"
                onClick={() => setMicroBatchSize(mb)}
                className={`flex-1 py-1 rounded text-[11px] font-bold transition-colors ${
                  microBatchSize === mb
                    ? 'bg-cyan-400 text-slate-950'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                {mb}×
              </button>
            ))}
          </div>
          <div className="text-[11px] font-mono text-slate-500">
            seq_len = {seqLength} · {precision.toUpperCase()}
          </div>
        </div>

        {/* Cluster Accelerator Count */}
        <div className="space-y-2">
          <span className={`text-slate-400 font-semibold flex items-center gap-1.5 ${isKm ? 'font-khmer' : ''}`}>
            <Zap className="w-3.5 h-3.5 text-emerald-400" />
            <span>{tr('Cluster Size (GPUs)', 'ចំនួន GPU ក្នុងចង្កោម')}</span>
          </span>
          <div className="flex items-center rounded-lg bg-slate-900 border border-slate-800 p-0.5 font-mono">
            {[8, 16, 32, 64].map((cnt) => (
              <button
                key={cnt}
                type="button"
                onClick={() => setSimGpuCount(cnt)}
                className={`flex-1 py-1 rounded text-[11px] font-bold transition-colors ${
                  simGpuCount === cnt
                    ? 'bg-emerald-400 text-slate-950'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                {cnt}×
              </button>
            ))}
          </div>
          <div className="text-[11px] font-mono text-slate-500">
            {activeResult.spec.interconnectLabel}
          </div>
        </div>

        {/* FlashAttention-2 Toggle */}
        <div className="space-y-2 flex flex-col justify-between">
          <span className={`text-slate-400 font-semibold ${isKm ? 'font-khmer' : ''}`}>
            {tr('Kernel Optimization', 'ការបង្កើនប្រសិទ្ធភាព Kernel')}
          </span>
          <button
            type="button"
            onClick={() => setFlashAttnEnabled((v) => !v)}
            className={`w-full py-2 px-3 rounded-lg border font-mono text-xs font-bold transition-colors ${
              flashAttnEnabled
                ? 'bg-emerald-500/15 border-emerald-500/50 text-emerald-300'
                : 'bg-slate-900 border-slate-700 text-slate-400'
            }`}
          >
            {flashAttnEnabled
              ? tr('FlashAttention-2: ON', 'FlashAttention-2: បើក')
              : tr('Standard Attention (No FA2)', 'Attention ធម្មតា')}
          </button>
          <div className="text-[11px] font-mono text-slate-500">
            {tr('Model:', 'ម៉ូដែល៖')} {modelParamsB}B params
          </div>
        </div>
      </div>

      {/* Predicted Throughput Metrics + Cross-Hardware Chart */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
        {/* Left: Predicted Metrics for Selected Hardware */}
        <div className="xl:col-span-5 grid grid-cols-2 gap-3">
          <div className="col-span-2 p-4 rounded-xl border border-amber-500/35 bg-amber-950/15 space-y-1">
            <div className="flex items-center justify-between text-[11px] font-mono text-amber-300">
              <span>{activeResult.spec.fullName}</span>
              <span>{simGpuCount}× GPUs</span>
            </div>
            <div className="text-3xl font-extrabold font-mono text-white tabular-nums">
              {activeResult.tokensPerSec.toLocaleString()}
              <span className="text-xs font-normal text-amber-300 ml-1.5">tokens/sec</span>
            </div>
            <div className="text-[11px] font-mono text-slate-400 tabular-nums">
              {activeResult.tokensPerSecPerGpu.toLocaleString()} tok/s/GPU ·{' '}
              {activeResult.effectiveClusterTflops.toLocaleString()} eff. TFLOPS
            </div>
          </div>

          <div className="p-3.5 rounded-xl border border-slate-800 bg-slate-950/60 space-y-1">
            <span className={`text-[10px] font-mono text-slate-500 block ${isKm ? 'font-khmer font-sans' : ''}`}>
              {tr('GQA KV CACHE SAVINGS', 'សន្សំ KV CACHE ដោយ GQA')}
            </span>
            <span className="text-lg font-bold font-mono text-emerald-300 tabular-nums">
              -{activeResult.kvReductionPct}%
            </span>
            <span className="text-[10px] font-mono text-slate-400 block">
              {gqaSpeedupPct >= 0 ? `+${gqaSpeedupPct}%` : `${gqaSpeedupPct}%`} vs 1:1 MHA
            </span>
          </div>

          <div className="p-3.5 rounded-xl border border-slate-800 bg-slate-950/60 space-y-1">
            <span className={`text-[10px] font-mono text-slate-500 block ${isKm ? 'font-khmer font-sans' : ''}`}>
              {tr('EST. HARDWARE MFU', 'ប្រសិទ្ធភាព MFU ប៉ាន់ស្មាន')}
            </span>
            <span className="text-lg font-bold font-mono text-cyan-300 tabular-nums">
              {activeResult.effectiveMfuPct}%
            </span>
            <span className="text-[10px] font-mono text-slate-400 block">
              ~{estDaysAtTarget}d {tr(`for ${targetTokensB}B tok`, `សម្រាប់ ${targetTokensB}B`)}
            </span>
          </div>

          <div className="col-span-2 p-3.5 rounded-xl border border-slate-800 bg-slate-950/60 flex items-center justify-between gap-3 text-xs font-mono">
            <div className="flex items-center gap-2">
              {activeResult.isOom ? (
                <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
              ) : (
                <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
              )}
              <span className={activeResult.isOom ? 'text-rose-300' : 'text-slate-300'}>
                {activeResult.isOom
                  ? tr('VRAM Exceeded — Reduce micro-batch or enable FSDP offload', 'លើស VRAM — បន្ថយ micro-batch ឬបើក CPU offload')
                  : tr('Fits comfortably in HBM without CPU offload', 'សមល្មមក្នុង HBM ដោយមិនបាច់ប្តូរទៅ CPU')}
              </span>
            </div>
            <span className="text-white font-bold tabular-nums whitespace-nowrap">
              {activeResult.vramUsedGb} / {activeResult.spec.vramGB} GB
            </span>
          </div>
        </div>

        {/* Right: Cross-Hardware Throughput Bar Comparison */}
        <div className="xl:col-span-7 p-4 rounded-xl border border-slate-800 bg-slate-950/70 space-y-2">
          <div className="flex items-center justify-between text-xs">
            <span className={`font-bold text-white ${isKm ? 'font-khmer' : ''}`}>
              {tr(
                `Predicted Throughput Across Accelerators (${simGpuCount}× GPUs, GQA ${gqaRatio}:1)`,
                `ការប្រៀបធៀបល្បឿន Tokens/វិនាទី លើផ្នែករឹងនីមួយៗ (${simGpuCount}× GPU, GQA ${gqaRatio}:1)`
              )}
            </span>
            <span className="font-mono text-[11px] text-slate-400">tokens/sec</span>
          </div>

          <div className="h-[220px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={chartData} margin={{ top: 10, right: 16, left: 0, bottom: 5 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
                <XAxis
                  dataKey="name"
                  stroke="#64748b"
                  tick={{ fill: '#cbd5e1', fontSize: 11, fontFamily: 'monospace' }}
                />
                <YAxis
                  stroke="#64748b"
                  tick={{ fill: '#94a3b8', fontSize: 11, fontFamily: 'monospace' }}
                  tickFormatter={(v) => `${Math.round(Number(v) / 1000)}k`}
                />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#020617',
                    borderColor: '#334155',
                    borderRadius: '0.75rem',
                    fontSize: '12px',
                    fontFamily: 'monospace'
                  }}
                  formatter={(value) => [`${Number(value ?? 0).toLocaleString()} tok/s`, 'Throughput']}
                />
                <Bar dataKey="tokensPerSec" radius={[6, 6, 0, 0]}>
                  {chartData.map((entry) => (
                    <Cell
                      key={entry.id}
                      fill={entry.color}
                      fillOpacity={entry.id === selectedGpuId ? 1 : 0.45}
                      stroke={entry.id === selectedGpuId ? '#ffffff' : 'none'}
                      strokeWidth={entry.id === selectedGpuId ? 1.5 : 0}
                    />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>
    </div>
  );
};
