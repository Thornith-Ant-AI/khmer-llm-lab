import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Terminal,
  Play,
  Pause,
  RotateCcw,
  HardDrive,
  Cpu,
  AlertTriangle,
  Copy,
  Check,
  Zap,
  ArrowDownToLine,
  BellRing,
  Mail,
  Webhook,
  CheckCircle2,
  Loader2
} from 'lucide-react';
import { useLanguage } from '../contexts/LanguageContext';
import type { CheckpointModelId } from './TrainingDynamics';
import {
  AlertDispatchResponse,
  AlertTriggerReason,
  dispatchMockAlertNotification
} from '../utils/mockAlertApi';

type LogCategory = 'METRICS' | 'HARDWARE' | 'CHECKPOINT' | 'ALERT';
type LogFilter = 'ALL' | LogCategory;
type PlaybackSpeed = 1 | 2 | 4;

interface ConsoleLogEntry {
  id: number;
  timestamp: string;
  step: number;
  category: LogCategory;
  message: string;
  detail?: string;
}

interface TrainingConsoleProps {
  selectedCheckpoint: CheckpointModelId;
}

const MODEL_CONSOLE_CONFIGS: Record<
  CheckpointModelId,
  {
    label: string;
    cluster: string;
    batchTokensM: number;
    baseLoss: number;
    targetLoss: number;
    basePpl: number;
    baseTps: number;
    ckptSizeGB: number;
    baseGpuUtil: number;
    baseMfu: number;
    spikeChance: number;
  }
> = {
  khmer_1_5b_spm32k: {
    label: 'khmer-foundation-1.5b-spm32k',
    cluster: '16x H100 SXM5 (FSDP)',
    batchTokensM: 2.1,
    baseLoss: 3.12,
    targetLoss: 1.98,
    basePpl: 22.6,
    baseTps: 196000,
    ckptSizeGB: 14.2,
    baseGpuUtil: 94.2,
    baseMfu: 44.8,
    spikeChance: 0.08
  },
  khmer_3_0b_bilingual: {
    label: 'khmer-bilingual-3.0b-gqa-64k',
    cluster: '32x H100 SXM5 (FSDP)',
    batchTokensM: 3.15,
    baseLoss: 2.94,
    targetLoss: 1.79,
    basePpl: 18.9,
    baseTps: 242000,
    ckptSizeGB: 26.8,
    baseGpuUtil: 95.1,
    baseMfu: 46.2,
    spikeChance: 0.1
  },
  khmer_7_0b_enterprise: {
    label: 'khmer-enterprise-7.0b-gqa',
    cluster: '64x H100 SXM5 (TP=2, FSDP)',
    batchTokensM: 4.2,
    baseLoss: 2.78,
    targetLoss: 1.66,
    basePpl: 16.1,
    baseTps: 318000,
    ckptSizeGB: 54.6,
    baseGpuUtil: 92.8,
    baseMfu: 43.4,
    spikeChance: 0.16
  },
  baseline_byte_bpe: {
    label: 'naive-byte-bpe-1.5b-baseline',
    cluster: '16x A100 80GB (FSDP)',
    batchTokensM: 2.1,
    baseLoss: 3.65,
    targetLoss: 2.54,
    basePpl: 38.4,
    baseTps: 84000,
    ckptSizeGB: 15.1,
    baseGpuUtil: 86.4,
    baseMfu: 34.1,
    spikeChance: 0.25
  }
};

function formatClockTime(offsetSeconds: number): string {
  const baseMs = Date.UTC(2026, 10, 26, 9, 14, 0) + offsetSeconds * 1000;
  const d = new Date(baseMs);
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const mm = String(d.getUTCMinutes()).padStart(2, '0');
  const ss = String(d.getUTCSeconds()).padStart(2, '0');
  const ms = String(Math.floor((offsetSeconds * 317) % 1000)).padStart(3, '0');
  return `${hh}:${mm}:${ss}.${ms}`;
}

export const TrainingConsole: React.FC<TrainingConsoleProps> = ({
  selectedCheckpoint
}) => {
  const { isKm, tr } = useLanguage();
  const cfg = MODEL_CONSOLE_CONFIGS[selectedCheckpoint];

  const [isRunning, setIsRunning] = useState<boolean>(true);
  const [speed, setSpeed] = useState<PlaybackSpeed>(1);
  const [filter, setFilter] = useState<LogFilter>('ALL');
  const [autoScroll, setAutoScroll] = useState<boolean>(true);
  const [copied, setCopied] = useState<boolean>(false);

  const [step, setStep] = useState<number>(12000);
  const [tickCounter, setTickCounter] = useState<number>(0);
  const [logs, setLogs] = useState<ConsoleLogEntry[]>([]);

  // Alert & Thresholds state
  const [maxLossDeviation, setMaxLossDeviation] = useState<number>(0.22);
  const [minGpuUtilPct, setMinGpuUtilPct] = useState<number>(82);
  const [emailEnabled, setEmailEnabled] = useState<boolean>(true);
  const [emailAddress, setEmailAddress] = useState<string>('mlops-oncall@khmer-llm.org');
  const [webhookEnabled, setWebhookEnabled] = useState<boolean>(true);
  const [webhookUrl, setWebhookUrl] = useState<string>(
    'https://hooks.slack.com/services/T00/B00/khmer-ops'
  );
  const [inFlightCount, setInFlightCount] = useState<number>(0);
  const [alertDeliveries, setAlertDeliveries] = useState<AlertDispatchResponse[]>([]);
  const [expandedPayloadId, setExpandedPayloadId] = useState<string | null>(null);

  const viewportRef = useRef<HTMLDivElement | null>(null);
  const nextIdRef = useRef<number>(1);
  const lastAutoAlertStepRef = useRef<{ loss: number; gpu: number }>({ loss: -999, gpu: -999 });
  const thresholdRef = useRef({
    maxLossDeviation,
    minGpuUtilPct,
    emailEnabled,
    emailAddress,
    webhookEnabled,
    webhookUrl
  });

  useEffect(() => {
    thresholdRef.current = {
      maxLossDeviation,
      minGpuUtilPct,
      emailEnabled,
      emailAddress,
      webhookEnabled,
      webhookUrl
    };
  }, [
    maxLossDeviation,
    minGpuUtilPct,
    emailEnabled,
    emailAddress,
    webhookEnabled,
    webhookUrl
  ]);

  const fireAlertChannels = (
    reason: AlertTriggerReason,
    atStep: number,
    actualValue: number,
    thresholdValue: number,
    expectedBaseline?: number,
    severity: 'WARNING' | 'CRITICAL' = 'WARNING'
  ) => {
    const t = thresholdRef.current;
    const targets: Array<{ channel: 'email' | 'webhook'; recipient: string }> = [];
    if (t.emailEnabled && t.emailAddress.trim()) {
      targets.push({ channel: 'email', recipient: t.emailAddress.trim() });
    }
    if (t.webhookEnabled && t.webhookUrl.trim()) {
      targets.push({ channel: 'webhook', recipient: t.webhookUrl.trim() });
    }

    if (targets.length === 0) return;

    setInFlightCount((c) => c + targets.length);
    targets.forEach((target) => {
      dispatchMockAlertNotification({
        channel: target.channel,
        recipient: target.recipient,
        reason,
        modelLabel: cfg.label,
        step: atStep,
        actualValue,
        thresholdValue,
        expectedBaseline,
        severity
      })
        .then((res) => {
          setAlertDeliveries((prev) => [res, ...prev].slice(0, 14));
        })
        .finally(() => {
          setInFlightCount((c) => Math.max(0, c - 1));
        });
    });
  };

  const computeMetricsAtStep = (stepNum: number, spikeOverride = false) => {
    const progress = Math.min(1, Math.max(0.02, stepNum / 50000));
    const curve = 1 - Math.pow(progress, 0.42);
    const jitter = ((stepNum * 17) % 13) * 0.0028 - 0.014;
    const spikeBoost = spikeOverride ? 0.14 : 0;
    const loss = Number(
      Math.max(
        cfg.targetLoss,
        cfg.targetLoss + (cfg.baseLoss - cfg.targetLoss) * curve + jitter + spikeBoost
      ).toFixed(4)
    );
    const ppl = Number(Math.exp(loss).toFixed(2));
    const cosine = 0.5 * (1 + Math.cos(Math.PI * progress));
    const lrVal = Number((0.35e-4 + 2.65e-4 * cosine).toFixed(6));
    const gradNorm = spikeOverride
      ? Number((1.42 + ((stepNum % 7) * 0.08)).toFixed(2))
      : Number((0.28 + 0.18 * (1 - progress) + ((stepNum % 9) * 0.015)).toFixed(2));
    const gpuUtil = Number(
      Math.min(
        99.6,
        Math.max(
          74,
          cfg.baseGpuUtil + (spikeOverride ? 4.4 : ((stepNum % 11) - 5) * 0.45)
        )
      ).toFixed(1)
    );
    const hbmUsed = Number(
      (cfg.ckptSizeGB * 2.1 + 18.5 + (spikeOverride ? 5.2 : (stepNum % 5) * 0.4)).toFixed(1)
    );
    const tempC = Math.round(69 + (gpuUtil - 85) * 0.65 + (spikeOverride ? 5 : 0));
    const powerW = Math.round(610 + (gpuUtil - 80) * 5.2);
    const tokensB = Number(((stepNum * cfg.batchTokensM) / 1000).toFixed(2));

    return {
      loss,
      ppl,
      lrVal,
      gradNorm,
      gpuUtil,
      hbmUsed,
      tempC,
      powerW,
      tokensB
    };
  };

  // Seed initial realistic console entries whenever selectedCheckpoint changes or run resets
  const seedInitialLogs = (startStep = 12000) => {
    const seeded: ConsoleLogEntry[] = [];
    nextIdRef.current = 1;
    const baseSteps = [startStep - 100, startStep - 75, startStep - 50, startStep - 25, startStep];

    baseSteps.forEach((s, idx) => {
      const m = computeMetricsAtStep(s, idx === 2 && cfg.spikeChance > 0.14);
      seeded.push({
        id: nextIdRef.current++,
        timestamp: formatClockTime(idx * 4),
        step: s,
        category: 'METRICS',
        message: `step=${s.toLocaleString()} | tok=${m.tokensB}B | loss=${m.loss} | khmer_ppl=${m.ppl} | lr=${m.lrVal.toExponential(2)} | grad_norm=${m.gradNorm}`
      });

      if (idx === 1) {
        seeded.push({
          id: nextIdRef.current++,
          timestamp: formatClockTime(idx * 4 + 1),
          step: s,
          category: 'HARDWARE',
          message: `[HW/NVLINK] ${cfg.cluster} | SM_util=${m.gpuUtil}% | HBM=${m.hbmUsed}GB | temp=${m.tempC}°C | pwr=${m.powerW}W | throughput=${(cfg.baseTps / 1000).toFixed(1)}k tok/s`
        });
      }

      if (idx === 3) {
        seeded.push({
          id: nextIdRef.current++,
          timestamp: formatClockTime(idx * 4 + 2),
          step: s,
          category: 'CHECKPOINT',
          message: `[CKPT/FSDP] Async sharded state saved -> gs://khmer-llm-ckpts/${cfg.label}/step-${s} (${cfg.ckptSizeGB} GB in 3.6s, SHA256 OK)`
        });
      }
    });

    setStep(startStep);
    setTickCounter(20);
    setLogs(seeded);
  };

  useEffect(() => {
    seedInitialLogs(12000);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedCheckpoint]);

  // Live streaming simulation loop
  useEffect(() => {
    if (!isRunning) return;

    const intervalMs = speed === 4 ? 420 : speed === 2 ? 820 : 1450;
    const timer = window.setInterval(() => {
      setStep((prevStep) => {
        const nextStep = prevStep >= 50000 ? 1000 : prevStep + 25;
        setTickCounter((prevTick) => {
          const nextTick = prevTick + 1;
          const isSpike = Math.random() < cfg.spikeChance;
          const isLowUtilDip = Math.random() < (selectedCheckpoint === 'baseline_byte_bpe' ? 0.18 : 0.08);
          const isCheckpoint = nextStep % 500 === 0;
          const isHardwareEvent = nextTick % 3 === 0 || isSpike || isLowUtilDip;
          const baseMetrics = computeMetricsAtStep(nextStep, false);
          const m = computeMetricsAtStep(nextStep, isSpike);

          // Simulate occasional loss drift spike or GPU stall drop
          const simulatedLoss = isSpike
            ? Number((baseMetrics.loss + thresholdRef.current.maxLossDeviation + 0.09).toFixed(4))
            : m.loss;
          const simulatedGpuUtil = isLowUtilDip
            ? Number(Math.max(52, thresholdRef.current.minGpuUtilPct - 9.4).toFixed(1))
            : m.gpuUtil;
          const lossDelta = Number((simulatedLoss - baseMetrics.loss).toFixed(3));

          const newEntries: ConsoleLogEntry[] = [
            {
              id: nextIdRef.current++,
              timestamp: formatClockTime(nextTick * 2.4),
              step: nextStep,
              category: 'METRICS',
              message: `step=${nextStep.toLocaleString()} | tok=${m.tokensB}B | loss=${simulatedLoss} | khmer_ppl=${Number(
                Math.exp(simulatedLoss).toFixed(2)
              )} | lr=${m.lrVal.toExponential(2)} | grad_norm=${m.gradNorm}`
            }
          ];

          if (isHardwareEvent) {
            newEntries.push({
              id: nextIdRef.current++,
              timestamp: formatClockTime(nextTick * 2.4 + 0.4),
              step: nextStep,
              category: 'HARDWARE',
              message: `[HW/TELEM] SM_util=${simulatedGpuUtil}%${
                isLowUtilDip ? ' (UNDER-UTILIZED)' : isSpike ? ' (PEAK BURST)' : ''
              } | HBM=${m.hbmUsed}GB | temp=${m.tempC}°C | pwr=${m.powerW}W | MFU=${cfg.baseMfu}%`
            });
          }

          if (isSpike) {
            newEntries.push({
              id: nextIdRef.current++,
              timestamp: formatClockTime(nextTick * 2.4 + 0.7),
              step: nextStep,
              category: 'ALERT',
              message: `[STABILITY] Loss deviation Δ+${lossDelta.toFixed(
                3
              )} (observed=${simulatedLoss}, expected=${baseMetrics.loss}) & grad_norm=${
                m.gradNorm
              } -> clipped to 1.00`
            });
          }

          // Threshold monitor checks (cooldown of 75 steps for auto alerts)
          if (
            lossDelta > thresholdRef.current.maxLossDeviation &&
            Math.abs(nextStep - lastAutoAlertStepRef.current.loss) >= 75
          ) {
            lastAutoAlertStepRef.current.loss = nextStep;
            fireAlertChannels(
              'loss_deviation',
              nextStep,
              lossDelta,
              thresholdRef.current.maxLossDeviation,
              baseMetrics.loss,
              lossDelta > thresholdRef.current.maxLossDeviation * 1.5 ? 'CRITICAL' : 'WARNING'
            );
          }

          if (
            simulatedGpuUtil < thresholdRef.current.minGpuUtilPct &&
            Math.abs(nextStep - lastAutoAlertStepRef.current.gpu) >= 75
          ) {
            lastAutoAlertStepRef.current.gpu = nextStep;
            newEntries.push({
              id: nextIdRef.current++,
              timestamp: formatClockTime(nextTick * 2.4 + 0.9),
              step: nextStep,
              category: 'ALERT',
              message: `[GPU/SLA] Healthy GPU SM threshold breached (${simulatedGpuUtil}% < ${thresholdRef.current.minGpuUtilPct}% floor) -> dispatching webhook/email`
            });
            fireAlertChannels(
              'low_gpu_util',
              nextStep,
              simulatedGpuUtil,
              thresholdRef.current.minGpuUtilPct,
              cfg.baseGpuUtil,
              simulatedGpuUtil < thresholdRef.current.minGpuUtilPct - 12 ? 'CRITICAL' : 'WARNING'
            );
          }

          if (isCheckpoint) {
            newEntries.push({
              id: nextIdRef.current++,
              timestamp: formatClockTime(nextTick * 2.4 + 1.1),
              step: nextStep,
              category: 'CHECKPOINT',
              message: `[CKPT/FSDP] Async checkpoint step-${nextStep} uploaded -> gs://khmer-llm-ckpts/${cfg.label}/step-${nextStep} (${cfg.ckptSizeGB} GB, 0s stall)`
            });
          }

          setLogs((prevLogs) => [...prevLogs.slice(-90), ...newEntries]);
          return nextTick;
        });

        return nextStep;
      });
    }, intervalMs);

    return () => window.clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isRunning, speed, selectedCheckpoint]);

  // Auto-scroll terminal log viewport
  useEffect(() => {
    if (autoScroll && viewportRef.current) {
      viewportRef.current.scrollTop = viewportRef.current.scrollHeight;
    }
  }, [logs, autoScroll]);

  const triggerManualEvent = (
    kind: 'spike' | 'checkpoint' | 'throttle' | 'gpu_drop'
  ) => {
    const nextTick = tickCounter + 1;
    setTickCounter(nextTick);
    const baseM = computeMetricsAtStep(step, false);
    const m = computeMetricsAtStep(step, kind === 'spike');

    let entry: ConsoleLogEntry;
    if (kind === 'spike') {
      const dev = Number((maxLossDeviation + 0.16).toFixed(3));
      const spikedLoss = Number((baseM.loss + dev).toFixed(4));
      entry = {
        id: nextIdRef.current++,
        timestamp: formatClockTime(nextTick * 2.4),
        step,
        category: 'ALERT',
        message: `[SIMULATED LOSS DEVIATION] observed=${spikedLoss} vs expected=${baseM.loss} (Δ+${dev} > +${maxLossDeviation}) -> dispatching alert notifications`
      };
      fireAlertChannels('loss_deviation', step, dev, maxLossDeviation, baseM.loss, 'CRITICAL');
    } else if (kind === 'gpu_drop') {
      const droppedUtil = Number(Math.max(48, minGpuUtilPct - 14.5).toFixed(1));
      entry = {
        id: nextIdRef.current++,
        timestamp: formatClockTime(nextTick * 2.4),
        step,
        category: 'ALERT',
        message: `[SIMULATED GPU DROP] SM_util=${droppedUtil}% fell below healthy floor (${minGpuUtilPct}%) due to dataloader stall -> alerting on-call`
      };
      fireAlertChannels('low_gpu_util', step, droppedUtil, minGpuUtilPct, cfg.baseGpuUtil, 'CRITICAL');
    } else if (kind === 'checkpoint') {
      entry = {
        id: nextIdRef.current++,
        timestamp: formatClockTime(nextTick * 2.4),
        step,
        category: 'CHECKPOINT',
        message: `[CKPT/MANUAL] Snapshotted FSDP FULL_STATE_DICT + AdamW shards at step-${step} (${cfg.ckptSizeGB} GB) -> gs://khmer-llm-ckpts/${cfg.label}`
      };
    } else {
      entry = {
        id: nextIdRef.current++,
        timestamp: formatClockTime(nextTick * 2.4),
        step,
        category: 'HARDWARE',
        message: `[HW/BURST] AllReduce NVLink peak: SM_util=99.2% | HBM=${m.hbmUsed}GB | temp=${m.tempC + 3}°C | pwr=${m.powerW + 34}W | throttling=none`
      };
    }

    setLogs((prev) => [...prev.slice(-90), entry]);
  };

  const handleCopyLogs = async () => {
    if (logs.length === 0) return;
    const txt = logs.map((l) => `[${l.timestamp}] [${l.category}] ${l.message}`).join('\n');
    try {
      await navigator.clipboard.writeText(txt);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // Ignore clipboard failure
    }
  };

  const filteredLogs = useMemo(() => {
    if (filter === 'ALL') return logs;
    return logs.filter((l) => l.category === filter);
  }, [logs, filter]);

  const currentMetrics = computeMetricsAtStep(step, false);

  const getBadgeStyle = (category: LogCategory) => {
    switch (category) {
      case 'METRICS':
        return 'text-cyan-300 bg-cyan-950/60 border-cyan-800/60';
      case 'HARDWARE':
        return 'text-amber-300 bg-amber-950/60 border-amber-800/60';
      case 'CHECKPOINT':
        return 'text-emerald-300 bg-emerald-950/60 border-emerald-800/60';
      case 'ALERT':
        return 'text-rose-300 bg-rose-950/60 border-rose-800/60';
    }
  };

  return (
    <section className="p-6 rounded-2xl border border-slate-800 bg-slate-900/50 space-y-5">
      {/* Header & Controls */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-b border-slate-800 pb-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <Terminal className="w-5 h-5 text-emerald-400 shrink-0" />
            <h3 className={`text-lg font-bold text-white ${isKm ? 'font-khmer' : ''}`}>
              {tr(
                'Training Console: Live Pretraining Operations Stream',
                'កុងសូលបង្វឹក៖ លំហូរប្រតិបត្តិការបង្វឹកផ្ទាល់'
              )}
            </h3>
          </div>
          <p className={`text-xs text-slate-400 max-w-2xl ${isKm ? 'font-khmer' : ''}`}>
            {tr(
              'Simulates real-time distributed training logs—tracking loss convergence, GPU SM/HBM utilization bursts, gradient clipping events, and async FSDP checkpoint uploads.',
              'ក្លែងធ្វើកំណត់ហេតុប្រតិបត្តិការបង្វឹកចែកចាយផ្ទាល់៖ តាមដានតម្លៃ Loss ការកើនឡើងការប្រើប្រាស់ GPU/HBM ការកាត់ Gradient និងការរក្សាទុក Checkpoint FSDP។'
            )}
          </p>
        </div>

        {/* Stream Transport & Speed Controls */}
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setIsRunning((r) => !r)}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-mono font-bold transition-colors whitespace-nowrap shrink-0 ${
              isRunning
                ? 'bg-amber-400 text-slate-950 hover:bg-amber-300'
                : 'bg-emerald-400 text-slate-950 hover:bg-emerald-300'
            }`}
          >
            {isRunning ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
            <span>{isRunning ? tr('Pause Stream', 'ផ្អាក') : tr('Resume Stream', 'បន្ត')}</span>
          </button>

          <div className="flex items-center rounded-lg bg-slate-950 border border-slate-800 p-0.5 font-mono text-xs">
            {([1, 2, 4] as const).map((sp) => (
              <button
                key={sp}
                type="button"
                onClick={() => setSpeed(sp)}
                className={`px-2.5 py-1 rounded-md font-bold transition-colors ${
                  speed === sp
                    ? 'bg-slate-800 text-amber-300'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                {sp}×
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => seedInitialLogs(12000)}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-800 bg-slate-950 text-xs font-mono text-slate-300 hover:text-white transition-colors whitespace-nowrap shrink-0"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>{tr('Reset', 'ចាប់ផ្ដើមថ្មី')}</span>
          </button>
        </div>
      </div>

      {/* Live Operational Telemetry Summary Strip */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3 font-mono tabular-nums">
        <div className="p-3.5 rounded-xl bg-slate-950/75 border border-slate-800 space-y-1">
          <div className="text-[10px] text-slate-400">{tr('ACTIVE STEP / TOKENS', 'ជំហានបច្ចុប្បន្ន / ថូខិន')}</div>
          <div className="text-lg font-bold text-white">
            {step.toLocaleString()} <span className="text-xs font-normal text-slate-500">/ 50k</span>
          </div>
          <div className="text-[11px] text-cyan-400">{currentMetrics.tokensB}B tokens seen</div>
        </div>

        <div className="p-3.5 rounded-xl bg-slate-950/75 border border-slate-800 space-y-1">
          <div className="text-[10px] text-slate-400">{tr('TRAIN LOSS / KHMER PPL', 'តម្លៃ LOSS / PERPLEXITY')}</div>
          <div className="text-lg font-bold text-emerald-400">
            {currentMetrics.loss} <span className="text-xs font-normal text-slate-400">({currentMetrics.ppl} ppl)</span>
          </div>
          <div className="text-[11px] text-slate-400">grad_norm={currentMetrics.gradNorm}</div>
        </div>

        <div className="p-3.5 rounded-xl bg-slate-950/75 border border-slate-800 space-y-1">
          <div className="text-[10px] text-slate-400">{tr('CLUSTER UTILIZATION', 'ការប្រើប្រាស់ចង្កោម GPU')}</div>
          <div className="text-lg font-bold text-amber-300">
            {currentMetrics.gpuUtil}% <span className="text-xs font-normal text-slate-400">SM</span>
          </div>
          <div className="text-[11px] text-slate-400">
            {currentMetrics.hbmUsed} GB HBM · {currentMetrics.tempC}°C
          </div>
        </div>

        <div className="p-3.5 rounded-xl bg-slate-950/75 border border-slate-800 space-y-1">
          <div className="text-[10px] text-slate-400">{tr('LAST FSDP CHECKPOINT', 'CHECKPOINT ចុងក្រោយ')}</div>
          <div className="text-lg font-bold text-white">
            ckpt-{Math.floor(step / 500) * 500}
          </div>
          <div className="text-[11px] text-emerald-400">
            {cfg.ckptSizeGB} GB · {cfg.cluster}
          </div>
        </div>
      </div>

      {/* Filter Tabs & Fault/Event Injection Controls */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1 p-1 rounded-xl bg-slate-950 border border-slate-800 font-mono text-[11px]">
          {(
            [
              { id: 'ALL', label: tr('All Events', 'ទាំងអស់') },
              { id: 'METRICS', label: tr('Loss & PPL', 'Loss & PPL') },
              { id: 'HARDWARE', label: tr('HW Spikes', 'ការប្រើប្រាស់ GPU') },
              { id: 'CHECKPOINT', label: tr('Checkpoints', 'Checkpoints') },
              { id: 'ALERT', label: tr('Grad Alerts', 'ការព្រមាន Grad') }
            ] as const
          ).map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => setFilter(f.id)}
              className={`px-2.5 py-1 rounded-lg transition-colors whitespace-nowrap ${
                filter === f.id
                  ? 'bg-slate-800 text-white font-bold'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-1.5 font-mono text-[11px]">
          <button
            type="button"
            onClick={() => triggerManualEvent('spike')}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-rose-800/60 bg-rose-950/30 text-rose-300 hover:bg-rose-950/60 transition-colors whitespace-nowrap"
          >
            <AlertTriangle className="w-3 h-3" />
            <span>{tr('Inject Grad Spike', 'សាកល្បង Grad Spike')}</span>
          </button>

          <button
            type="button"
            onClick={() => triggerManualEvent('throttle')}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-amber-800/60 bg-amber-950/30 text-amber-300 hover:bg-amber-950/60 transition-colors whitespace-nowrap"
          >
            <Zap className="w-3 h-3" />
            <span>{tr('Trigger HW Burst', 'សាកល្បងកម្លាំង GPU')}</span>
          </button>

          <button
            type="button"
            onClick={() => triggerManualEvent('checkpoint')}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-emerald-800/60 bg-emerald-950/30 text-emerald-300 hover:bg-emerald-950/60 transition-colors whitespace-nowrap"
          >
            <HardDrive className="w-3 h-3" />
            <span>{tr('Save Checkpoint', 'រក្សាទុក Checkpoint')}</span>
          </button>
        </div>
      </div>

      {/* Scrolling Console Viewport */}
      <div className="rounded-xl border border-slate-800 bg-slate-950 overflow-hidden">
        {/* Console Window Bar */}
        <div className="px-4 py-2 bg-slate-900/90 border-b border-slate-800 flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono text-slate-400">
          <div className="flex items-center gap-2">
            <Cpu className="w-3.5 h-3.5 text-cyan-400" />
            <span className="text-slate-200 font-semibold">{cfg.label}</span>
            <span className="text-slate-600">·</span>
            <span>{cfg.cluster}</span>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setAutoScroll((v) => !v)}
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border transition-colors ${
                autoScroll
                  ? 'border-cyan-700/60 bg-cyan-950/40 text-cyan-300'
                  : 'border-slate-800 text-slate-400 hover:text-white'
              }`}
            >
              <ArrowDownToLine className="w-3 h-3" />
              <span>{autoScroll ? tr('Auto-Scroll', 'រំកិលស្វ័យប្រវត្តិ') : tr('Scroll Paused', 'ផ្អាករំកិល')}</span>
            </button>

            <button
              type="button"
              onClick={handleCopyLogs}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-slate-800 text-slate-300 hover:text-white transition-colors"
            >
              {copied ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
              <span>{copied ? tr('Copied', 'បានចម្លង') : tr('Copy', 'ចម្លង')}</span>
            </button>
          </div>
        </div>

        {/* Scrolling Log Rows */}
        <div
          ref={viewportRef}
          className="h-72 overflow-y-auto p-3 space-y-1.5 font-mono text-[11.5px] leading-relaxed tabular-nums"
        >
          {filteredLogs.length === 0 ? (
            <div className="h-full flex items-center justify-center text-slate-500 text-xs">
              {tr('No log events match the active filter.', 'គ្មានកំណត់ហេតុត្រូវនឹងតម្រងបច្ចុប្បន្នទេ។')}
            </div>
          ) : (
            filteredLogs.map((entry) => (
              <div
                key={entry.id}
                className="flex items-start gap-2.5 px-2 py-1 rounded hover:bg-slate-900/70 transition-colors"
              >
                <span className="text-slate-500 shrink-0 select-none">
                  [{entry.timestamp}]
                </span>
                <span
                  className={`px-1.5 py-0.2 rounded border text-[10px] font-bold shrink-0 ${getBadgeStyle(
                    entry.category
                  )}`}
                >
                  {entry.category}
                </span>
                <span
                  className={
                    entry.category === 'ALERT'
                      ? 'text-rose-200'
                      : entry.category === 'CHECKPOINT'
                      ? 'text-emerald-200'
                      : entry.category === 'HARDWARE'
                      ? 'text-amber-200'
                      : 'text-slate-200'
                  }
                >
                  {entry.message}
                </span>
              </div>
            ))
          )}
        </div>
      </div>

      {/* Alert & Thresholds Panel (Mock Email & Webhook Notification Simulator) */}
      <div className="p-5 rounded-xl border border-slate-800 bg-slate-950/75 space-y-5">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 border-b border-slate-800 pb-3.5">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <BellRing className="w-4 h-4 text-rose-400 shrink-0" />
              <h4 className={`text-sm font-bold text-white ${isKm ? 'font-khmer' : ''}`}>
                {tr(
                  'Alert & Thresholds (Simulated Email & Webhook Notifications)',
                  'ផ្ទាំងការជូនដំណឹង និងកម្រិតកំណត់ (ការក្លែងធ្វើ Email & Webhook)'
                )}
              </h4>
            </div>
            <p className={`text-xs text-slate-400 ${isKm ? 'font-khmer' : ''}`}>
              {tr(
                'Dispatches simulated async HTTP/SMTP alerts whenever training loss deviates from expected trajectory or GPU utilization falls below SLA.',
                'ផ្ញើការជូនដំណឹងតាម Email ឬ HTTP Webhook ក្លែងធ្វើ នៅពេលតម្លៃ Loss ប្រែប្រួលខុសប្រក្រតី ឬការប្រើប្រាស់ GPU ធ្លាក់ចុះក្រោមកម្រិតសុវត្ថិភាព។'
              )}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 font-mono text-[11px] shrink-0">
            <button
              type="button"
              onClick={() => triggerManualEvent('spike')}
              className="px-2.5 py-1.5 rounded-lg border border-rose-700/60 bg-rose-950/40 text-rose-200 hover:bg-rose-950/70 transition-colors whitespace-nowrap"
            >
              {tr('Simulate Loss Deviation', 'សាកល្បងការប្រែប្រួល Loss')}
            </button>
            <button
              type="button"
              onClick={() => triggerManualEvent('gpu_drop')}
              className="px-2.5 py-1.5 rounded-lg border border-amber-700/60 bg-amber-950/40 text-amber-200 hover:bg-amber-950/70 transition-colors whitespace-nowrap"
            >
              {tr('Simulate GPU Drop', 'សាកល្បងការធ្លាក់ចុះ GPU')}
            </button>
          </div>
        </div>

        {/* Threshold Sliders & Channel Endpoints */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {/* Threshold Guardrails */}
          <div className="p-4 rounded-xl bg-slate-900/60 border border-slate-800 space-y-4">
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <span className={`text-slate-300 font-semibold ${isKm ? 'font-khmer' : ''}`}>
                  {tr('Max Loss Deviation Tolerance (+ΔLoss)', 'កម្រិតអត់ឱនការប្រែប្រួល Loss អតិបរមា (+ΔLoss)')}
                </span>
                <span className="font-mono font-bold text-rose-300 tabular-nums">
                  +{maxLossDeviation.toFixed(2)}
                </span>
              </div>
              <input
                type="range"
                min={0.08}
                max={0.6}
                step={0.02}
                value={maxLossDeviation}
                onChange={(e) => setMaxLossDeviation(Number(e.target.value))}
                className="w-full accent-rose-400 cursor-pointer"
              />
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <span className={`text-slate-300 font-semibold ${isKm ? 'font-khmer' : ''}`}>
                  {tr('Min Healthy GPU SM Utilization Floor', 'កម្រិតប្រើប្រាស់ GPU SM អប្បបរមា')}
                </span>
                <span className="font-mono font-bold text-amber-300 tabular-nums">
                  {minGpuUtilPct}%
                </span>
              </div>
              <input
                type="range"
                min={55}
                max={94}
                step={1}
                value={minGpuUtilPct}
                onChange={(e) => setMinGpuUtilPct(Number(e.target.value))}
                className="w-full accent-amber-400 cursor-pointer"
              />
            </div>
          </div>

          {/* Email & Webhook Endpoints */}
          <div className="p-4 rounded-xl bg-slate-900/60 border border-slate-800 space-y-3">
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <label className="flex items-center gap-1.5 text-xs font-semibold text-slate-200">
                  <Mail className="w-3.5 h-3.5 text-cyan-400" />
                  <span>{tr('Email Alert Target (Mock SMTP)', 'គោលដៅជូនដំណឹង Email (Mock SMTP)')}</span>
                </label>
                <button
                  type="button"
                  onClick={() => setEmailEnabled((v) => !v)}
                  className={`px-2 py-0.5 rounded text-[10px] font-mono font-bold transition-colors ${
                    emailEnabled
                      ? 'bg-emerald-400/20 text-emerald-300 border border-emerald-500/40'
                      : 'bg-slate-800 text-slate-400'
                  }`}
                >
                  {emailEnabled ? tr('ENABLED', 'បើក') : tr('MUTED', 'បិទ')}
                </button>
              </div>
              <input
                type="email"
                value={emailAddress}
                onChange={(e) => setEmailAddress(e.target.value)}
                disabled={!emailEnabled}
                className="w-full px-3 py-1.5 rounded-lg bg-slate-950 border border-slate-800 text-xs font-mono text-white focus:outline-none focus:border-cyan-400 disabled:opacity-45"
              />
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <label className="flex items-center gap-1.5 text-xs font-semibold text-slate-200">
                  <Webhook className="w-3.5 h-3.5 text-amber-400" />
                  <span>{tr('Webhook URL (Slack / PagerDuty Mock)', 'អាសយដ្ឋាន Webhook (Slack / PagerDuty Mock)')}</span>
                </label>
                <button
                  type="button"
                  onClick={() => setWebhookEnabled((v) => !v)}
                  className={`px-2 py-0.5 rounded text-[10px] font-mono font-bold transition-colors ${
                    webhookEnabled
                      ? 'bg-emerald-400/20 text-emerald-300 border border-emerald-500/40'
                      : 'bg-slate-800 text-slate-400'
                  }`}
                >
                  {webhookEnabled ? tr('ENABLED', 'បើក') : tr('MUTED', 'បិទ')}
                </button>
              </div>
              <input
                type="url"
                value={webhookUrl}
                onChange={(e) => setWebhookUrl(e.target.value)}
                disabled={!webhookEnabled}
                className="w-full px-3 py-1.5 rounded-lg bg-slate-950 border border-slate-800 text-xs font-mono text-white focus:outline-none focus:border-amber-400 disabled:opacity-45"
              />
            </div>
          </div>
        </div>

        {/* Simulated Notification Delivery Receipts */}
        <div className="space-y-2">
          <div className="flex items-center justify-between text-xs font-mono">
            <span className="text-slate-300 font-semibold flex items-center gap-2">
              {inFlightCount > 0 ? (
                <Loader2 className="w-3.5 h-3.5 text-amber-400 animate-spin" />
              ) : (
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
              )}
              <span>
                {tr('MOCK API NOTIFICATION RECEIPTS', 'បង្កាន់ដៃផ្ញើការជូនដំណឹង API ក្លែងធ្វើ')}
              </span>
            </span>
            <span className="text-slate-500 tabular-nums">
              {alertDeliveries.length} {tr('dispatched', 'បានផ្ញើ')}
            </span>
          </div>

          {alertDeliveries.length === 0 ? (
            <div className="p-4 rounded-xl border border-slate-800/80 bg-slate-900/40 text-xs text-slate-400 font-mono">
              {tr(
                'Monitoring active thresholds. Notifications will appear here when +ΔLoss or low GPU utilization thresholds breach (or click a Simulate button above).',
                'កំពុងតាមដានកម្រិតកំណត់។ ការជូនដំណឹងនឹងបង្ហាញនៅទីនេះនៅពេល +ΔLoss ឬការប្រើប្រាស់ GPU ឆ្លងកាត់កម្រិតកំណត់។'
              )}
            </div>
          ) : (
            <div className="max-h-52 overflow-y-auto space-y-2 pr-1">
              {alertDeliveries.map((item) => {
                const isExpanded = expandedPayloadId === item.id;
                return (
                  <div
                    key={item.id}
                    className="p-3 rounded-xl border border-slate-800 bg-slate-900/60 space-y-2 text-xs font-mono"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                            item.severity === 'CRITICAL'
                              ? 'bg-rose-500/20 text-rose-300 border border-rose-500/40'
                              : 'bg-amber-500/20 text-amber-300 border border-amber-500/40'
                          }`}
                        >
                          HTTP {item.status} · {item.channel.toUpperCase()}
                        </span>
                        <span className="text-white font-semibold">
                          {item.reason === 'loss_deviation'
                            ? `Loss Δ+${item.actualValue.toFixed(3)} (> +${item.thresholdValue.toFixed(2)})`
                            : `GPU Util ${item.actualValue.toFixed(1)}% (< ${item.thresholdValue}%)`}
                        </span>
                        <span className="text-slate-500">→</span>
                        <span className="text-cyan-300 truncate max-w-[220px]">
                          {item.recipient}
                        </span>
                      </div>

                      <div className="flex items-center gap-2.5 text-[11px] text-slate-400 tabular-nums">
                        <span>step {item.step.toLocaleString()}</span>
                        <span>·</span>
                        <span>{item.latencyMs}ms</span>
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedPayloadId(isExpanded ? null : item.id)
                          }
                          className="text-amber-300 hover:text-white underline underline-offset-2"
                        >
                          {isExpanded ? tr('Hide JSON', 'លាក់ JSON') : tr('Payload', 'មើល JSON')}
                        </button>
                      </div>
                    </div>

                    {isExpanded && (
                      <pre className="p-2.5 rounded-lg bg-slate-950 border border-slate-800 text-[11px] text-emerald-300 overflow-x-auto">
                        {item.payloadPreview}
                      </pre>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </section>
  );
};
