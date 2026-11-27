import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as d3 from 'd3';
import {
  Clock,
  Play,
  Pause,
  RotateCcw,
  Cpu,
  TrendingDown,
  Zap
} from 'lucide-react';
import { useLanguage } from '../contexts/LanguageContext';
import type { CheckpointModelId } from './TrainingDynamics';

type TrainingStageId = 'warmup' | 'steady_state' | 'decay';

interface TimelineStageMeta {
  id: TrainingStageId;
  label: string;
  labelKm: string;
  stepRange: [number, number];
  defaultStep: number;
  summary: string;
  summaryKm: string;
}

const TIMELINE_STAGES: TimelineStageMeta[] = [
  {
    id: 'warmup',
    label: 'Warmup (0–2.5k)',
    labelKm: 'កម្តៅម៉ាស៊ីន (0–2.5k)',
    stepRange: [0, 2500],
    defaultStep: 1250,
    summary:
      'Linear LR ramp from 0 to peak; AdamW second-moment buffers stabilize while FlashAttention/FSDP kernels compile and warm HBM3 caches.',
    summaryKm:
      'ដំឡើងអត្រារៀន (LR) ជាលីនេអ៊ែរពី 0 ដល់កំពូល ខណៈស្ថានភាព AdamW ចាប់ផ្ដើមមានស្ថិរភាព និង HBM3 cache កំពុងដំណើរការកម្តៅ។'
  },
  {
    id: 'steady_state',
    label: 'Steady-State (2.5k–38k)',
    labelKm: 'ស្ថិរភាពបង្វឹក (2.5k–38k)',
    stepRange: [2500, 38000],
    defaultStep: 20000,
    summary:
      'Sustained peak MFU and SM utilization across clean Khmer text batches; smooth power-law loss decay with low gradient variance.',
    summaryKm:
      'កម្រិត MFU និងការប្រើប្រាស់ GPU ឡើងដល់ចំណុចខ្ពស់បំផុតប្រកបដោយស្ថិរភាព; តម្លៃ Loss ចុះថយជាលំដាប់ជាមួយរំញ័រ Gradient ទាប។'
  },
  {
    id: 'decay',
    label: 'Cosine Decay (38k–50k)',
    labelKm: 'ការបន្ថយ Cosine (38k–50k)',
    stepRange: [38000, 50000],
    defaultStep: 45000,
    summary:
      'Cosine annealing drops LR toward 10% floor while high-tier Khmer legal/academic annealing data sharpens final perplexity.',
    summaryKm:
      'Cosine annealing បន្ថយ LR ចុះមកត្រឹម 10% ខណៈទិន្នន័យគុណភាពខ្ពស់ជួយបង្រួម Perplexity ភាសាខ្មែរចុងក្រោយឱ្យកាន់តែទាប។'
  }
];

interface TimelineSnapshot {
  step: number;
  progressPct: number;
  stage: TimelineStageMeta;
  tokensSeenB: number;
  trainLoss: number;
  valLoss: number;
  perplexity: number;
  learningRate: number;
  gradNorm: number;
  gpuSmUtilPct: number;
  mfuPct: number;
  hbmPressureGB: number;
  tokensPerSec: number;
  allReduceMs: number;
}

const CHECKPOINT_TIMELINE_PARAMS: Record<
  CheckpointModelId,
  {
    label: string;
    totalTokensB: number;
    initLoss: number;
    finalTrainLoss: number;
    finalValLoss: number;
    peakLr: number;
    peakMfu: number;
    peakSmUtil: number;
    baseTps: number;
    peakHbmGB: number;
    gradBaseline: number;
  }
> = {
  khmer_1_5b_spm32k: {
    label: '1.5B · SPM-32k',
    totalTokensB: 45,
    initLoss: 6.45,
    finalTrainLoss: 1.98,
    finalValLoss: 2.09,
    peakLr: 3.0e-4,
    peakMfu: 44.8,
    peakSmUtil: 95.4,
    baseTps: 196000,
    peakHbmGB: 49.6,
    gradBaseline: 0.34
  },
  khmer_3_0b_bilingual: {
    label: '3.0B · Bilingual 64k',
    totalTokensB: 80,
    initLoss: 6.18,
    finalTrainLoss: 1.79,
    finalValLoss: 1.91,
    peakLr: 2.5e-4,
    peakMfu: 46.2,
    peakSmUtil: 96.2,
    baseTps: 242000,
    peakHbmGB: 61.8,
    gradBaseline: 0.39
  },
  khmer_7_0b_enterprise: {
    label: '7.0B · GQA',
    totalTokensB: 150,
    initLoss: 5.95,
    finalTrainLoss: 1.66,
    finalValLoss: 1.82,
    peakLr: 1.8e-4,
    peakMfu: 43.4,
    peakSmUtil: 93.8,
    baseTps: 318000,
    peakHbmGB: 71.4,
    gradBaseline: 0.44
  },
  baseline_byte_bpe: {
    label: '1.5B · Byte-BPE Baseline',
    totalTokensB: 45,
    initLoss: 7.25,
    finalTrainLoss: 2.54,
    finalValLoss: 2.71,
    peakLr: 3.0e-4,
    peakMfu: 34.1,
    peakSmUtil: 87.2,
    baseTps: 84000,
    peakHbmGB: 54.2,
    gradBaseline: 0.72
  }
};

function evaluateTimelineAtStep(
  step: number,
  checkpoint: CheckpointModelId
): TimelineSnapshot {
  const p = CHECKPOINT_TIMELINE_PARAMS[checkpoint];
  const clampedStep = Math.max(0, Math.min(50000, step));
  const progress = clampedStep / 50000;

  const stage =
    clampedStep <= 2500
      ? TIMELINE_STAGES[0]
      : clampedStep <= 38000
      ? TIMELINE_STAGES[1]
      : TIMELINE_STAGES[2];

  // Loss follows power-law drop + subtle annealing improvement during decay stage
  const decayFactor = Math.pow(Math.max(0.008, progress), 0.34);
  const annealingDrop = clampedStep > 38000 ? ((clampedStep - 38000) / 12000) * 0.11 : 0;
  const trainLoss = Number(
    Math.max(
      p.finalTrainLoss,
      p.initLoss - (p.initLoss - p.finalTrainLoss) * decayFactor - annealingDrop
    ).toFixed(3)
  );
  const valGap = p.finalValLoss - p.finalTrainLoss + 0.04 * (1 - progress);
  const valLoss = Number((trainLoss + valGap).toFixed(3));
  const perplexity = Number(Math.exp(valLoss).toFixed(2));

  // Learning rate: linear warmup 0 -> 2500, cosine decay 2500 -> 50000 to 10% min
  let learningRate: number;
  if (clampedStep <= 2500) {
    learningRate = p.peakLr * Math.max(0.05, clampedStep / 2500);
  } else {
    const decayProg = (clampedStep - 2500) / (50000 - 2500);
    const cos = 0.5 * (1 + Math.cos(Math.PI * decayProg));
    learningRate = p.peakLr * (0.1 + 0.9 * cos);
  }

  // Gradient norm settles from warmup spike down into steady state & quiet decay
  const warmupPulse = clampedStep < 2500 ? 0.55 * (1 - clampedStep / 2500) : 0;
  const decayCalm = clampedStep > 38000 ? -0.07 * ((clampedStep - 38000) / 12000) : 0;
  const ripple = Math.sin(clampedStep / 1800) * (checkpoint === 'baseline_byte_bpe' ? 0.14 : 0.04);
  const gradNorm = Number(Math.max(0.18, p.gradBaseline + warmupPulse + decayCalm + ripple).toFixed(2));

  // Hardware utilization curve across stages:
  // Warmup ramps from ~76% -> steady plateau; Decay dips slightly during dense eval checkpoints
  let hwRamp = 1.0;
  if (clampedStep < 2500) {
    hwRamp = 0.78 + 0.22 * (clampedStep / 2500);
  } else if (clampedStep > 38000) {
    hwRamp = 0.975 - 0.025 * ((clampedStep - 38000) / 12000);
  }

  const gpuSmUtilPct = Number((p.peakSmUtil * hwRamp).toFixed(1));
  const mfuPct = Number((p.peakMfu * hwRamp).toFixed(1));
  const hbmPressureGB = Number(
    (p.peakHbmGB * (clampedStep < 1500 ? 0.86 + 0.14 * (clampedStep / 1500) : 1.0)).toFixed(1)
  );
  const tokensPerSec = Math.round(p.baseTps * hwRamp);
  const allReduceMs = Number(
    (checkpoint === 'khmer_7_0b_enterprise' ? 24.8 : 17.2) * (clampedStep < 2500 ? 1.24 : 1.0)
  ).toFixed(1);

  return {
    step: clampedStep,
    progressPct: Number((progress * 100).toFixed(1)),
    stage,
    tokensSeenB: Number((p.totalTokensB * progress).toFixed(2)),
    trainLoss,
    valLoss,
    perplexity,
    learningRate,
    gradNorm,
    gpuSmUtilPct,
    mfuPct,
    hbmPressureGB,
    tokensPerSec,
    allReduceMs: Number(allReduceMs)
  };
}

interface TrainingTimelineScrubberProps {
  selectedCheckpoint: CheckpointModelId;
}

export const TrainingTimelineScrubber: React.FC<TrainingTimelineScrubberProps> = ({
  selectedCheckpoint
}) => {
  const { language, isKm, tr } = useLanguage();
  const [scrubStep, setScrubStep] = useState<number>(20000);
  const [isPlaying, setIsPlaying] = useState<boolean>(false);

  const svgRef = useRef<SVGSVGElement | null>(null);

  useEffect(() => {
    if (!isPlaying) return;
    const timer = window.setInterval(() => {
      setScrubStep((prev) => (prev >= 50000 ? 0 : prev + 500));
    }, 160);
    return () => window.clearInterval(timer);
  }, [isPlaying]);

  const trajectoryPoints = useMemo(() => {
    const pts: TimelineSnapshot[] = [];
    for (let s = 0; s <= 50000; s += 1000) {
      pts.push(evaluateTimelineAtStep(s, selectedCheckpoint));
    }
    return pts;
  }, [selectedCheckpoint]);

  const current = useMemo(
    () => evaluateTimelineAtStep(scrubStep, selectedCheckpoint),
    [scrubStep, selectedCheckpoint]
  );

  // D3 Dual Sparkline (Val Loss vs GPU SM Utilization across 0 -> 50k steps)
  useEffect(() => {
    if (!svgRef.current || trajectoryPoints.length === 0) return;

    const svg = d3.select(svgRef.current);
    svg.selectAll('*').remove();

    const width = 760;
    const height = 215;
    const margin = { top: 28, right: 54, bottom: 34, left: 50 };
    const innerWidth = width - margin.left - margin.right;
    const innerHeight = height - margin.top - margin.bottom;

    svg.attr('viewBox', `0 0 ${width} ${height}`);

    const g = svg
      .append('g')
      .attr('transform', `translate(${margin.left},${margin.top})`);

    const x = d3.scaleLinear().domain([0, 50000]).range([0, innerWidth]);

    const yLoss = d3
      .scaleLinear()
      .domain([1.4, d3.max(trajectoryPoints, (d) => d.valLoss) ?? 7.0])
      .nice()
      .range([innerHeight, 0]);

    const yUtil = d3.scaleLinear().domain([60, 100]).range([innerHeight, 0]);

    // Stage background bands: Warmup (0-2.5k), Steady-State (2.5k-38k), Decay (38k-50k)
    const stageBands = [
      { id: 'warmup', x0: 0, x1: 2500, color: 'rgba(251, 191, 36, 0.12)', label: tr('WARMUP', 'កម្តៅ') },
      { id: 'steady', x0: 2500, x1: 38000, color: 'rgba(34, 211, 238, 0.06)', label: tr('STEADY-STATE', 'ស្ថិរភាព') },
      { id: 'decay', x0: 38000, x1: 50000, color: 'rgba(16, 185, 129, 0.10)', label: tr('COSINE DECAY', 'បន្ថយ COSINE') }
    ];

    stageBands.forEach((b) => {
      const bx = x(b.x0);
      const bw = x(b.x1) - bx;
      g.append('rect')
        .attr('x', bx)
        .attr('y', 0)
        .attr('width', bw)
        .attr('height', innerHeight)
        .attr('fill', b.color);

      g.append('text')
        .attr('x', bx + bw / 2)
        .attr('y', -10)
        .attr('text-anchor', 'middle')
        .attr('fill', '#94a3b8')
        .attr('font-size', '9.5px')
        .attr('font-weight', '700')
        .attr('font-family', isKm ? 'Kantumruy Pro, sans-serif' : 'JetBrains Mono, monospace')
        .text(b.label);
    });

    // Loss Line
    const lossLine = d3
      .line<TimelineSnapshot>()
      .x((d) => x(d.step))
      .y((d) => yLoss(d.valLoss))
      .curve(d3.curveMonotoneX);

    g.append('path')
      .datum(trajectoryPoints)
      .attr('fill', 'none')
      .attr('stroke', '#38bdf8')
      .attr('stroke-width', 2.4)
      .attr('d', lossLine);

    // GPU SM Utilization Line
    const utilLine = d3
      .line<TimelineSnapshot>()
      .x((d) => x(d.step))
      .y((d) => yUtil(d.gpuSmUtilPct))
      .curve(d3.curveMonotoneX);

    g.append('path')
      .datum(trajectoryPoints)
      .attr('fill', 'none')
      .attr('stroke', '#34d399')
      .attr('stroke-width', 2)
      .attr('stroke-dasharray', '5,3')
      .attr('d', utilLine);

    // Active Scrubber Vertical Cursor & Dots
    const cx = x(current.step);
    g.append('line')
      .attr('x1', cx)
      .attr('x2', cx)
      .attr('y1', 0)
      .attr('y2', innerHeight)
      .attr('stroke', '#fbbf24')
      .attr('stroke-width', 2);

    g.append('circle')
      .attr('cx', cx)
      .attr('cy', yLoss(current.valLoss))
      .attr('r', 5)
      .attr('fill', '#38bdf8')
      .attr('stroke', '#020617')
      .attr('stroke-width', 1.8);

    g.append('circle')
      .attr('cx', cx)
      .attr('cy', yUtil(current.gpuSmUtilPct))
      .attr('r', 5)
      .attr('fill', '#34d399')
      .attr('stroke', '#020617')
      .attr('stroke-width', 1.8);

    // Axes
    g.append('g')
      .attr('transform', `translate(0,${innerHeight})`)
      .call(
        d3
          .axisBottom(x)
          .ticks(6)
          .tickFormat((d) => `${Number(d) / 1000}k`)
      )
      .call((axis) => axis.select('.domain').attr('stroke', '#334155'))
      .call((axis) => axis.selectAll('.tick text').attr('fill', '#94a3b8').attr('font-size', '10px').attr('font-family', 'JetBrains Mono, monospace'));

    g.append('g')
      .call(d3.axisLeft(yLoss).ticks(4))
      .call((axis) => axis.select('.domain').attr('stroke', '#334155'))
      .call((axis) => axis.selectAll('.tick text').attr('fill', '#7dd3fc').attr('font-size', '10px').attr('font-family', 'JetBrains Mono, monospace'));

    g.append('g')
      .attr('transform', `translate(${innerWidth},0)`)
      .call(
        d3
          .axisRight(yUtil)
          .ticks(4)
          .tickFormat((d) => `${d}%`)
      )
      .call((axis) => axis.select('.domain').attr('stroke', '#334155'))
      .call((axis) => axis.selectAll('.tick text').attr('fill', '#6ee7b7').attr('font-size', '10px').attr('font-family', 'JetBrains Mono, monospace'));
  }, [trajectoryPoints, current, language, isKm, tr]);

  return (
    <section className="p-6 rounded-2xl border border-slate-800 bg-slate-900/50 space-y-5">
      {/* Header & Stage Presets */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-b border-slate-800 pb-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <Clock className="w-5 h-5 text-amber-400 shrink-0" />
            <h3 className={`text-lg font-bold text-white ${isKm ? 'font-khmer' : ''}`}>
              {tr(
                'Training Timeline: Interactive Stage Scrubber (Warmup → Steady-State → Decay)',
                'ខ្សែពេលវេលាបង្វឹក៖ ការអូសពិនិត្យតាមដំណាក់កាល (កម្តៅ → ស្ថិរភាព → បន្ថយ Cosine)'
              )}
            </h3>
          </div>
          <p className={`text-xs text-slate-400 max-w-2xl ${isKm ? 'font-khmer' : ''}`}>
            {tr(
              'Scrub smoothly across 50,000 optimization steps to observe how loss convergence, learning rate, gradient norms, and GPU utilization evolve across training phases.',
              'អូសពិនិត្យតាមជំហានបង្វឹកចំនួន ៥០,០០០ ជំហាន ដើម្បីមើលការវិវត្តនៃតម្លៃ Loss អត្រារៀន Gradient Norm និងការប្រើប្រាស់ GPU តាមដំណាក់កាលនីមួយៗ។'
            )}
          </p>
        </div>

        {/* Playback Controls */}
        <div className="flex flex-wrap items-center gap-2 shrink-0 self-start lg:self-auto">
          <button
            type="button"
            onClick={() => setIsPlaying((v) => !v)}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-mono font-bold transition-colors ${
              isPlaying
                ? 'bg-amber-400 text-slate-950'
                : 'bg-emerald-400 text-slate-950 hover:bg-emerald-300'
            }`}
          >
            {isPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
            <span>{isPlaying ? tr('Pause Scrub', 'ផ្អាក') : tr('Play Timeline', 'លេងតាមពេល')}</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setIsPlaying(false);
              setScrubStep(0);
            }}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-800 bg-slate-950 text-xs font-mono text-slate-300 hover:text-white transition-colors"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>0k</span>
          </button>
        </div>
      </div>

      {/* Stage Quick-Jump Tabs & Interactive Scrubber */}
      <div className="p-4 rounded-xl bg-slate-950/80 border border-slate-800 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1.5">
            {TIMELINE_STAGES.map((st) => {
              const isActive = current.stage.id === st.id;
              return (
                <button
                  key={st.id}
                  type="button"
                  onClick={() => {
                    setIsPlaying(false);
                    setScrubStep(st.defaultStep);
                  }}
                  className={`px-3 py-1.5 rounded-lg text-xs font-mono font-semibold transition-colors whitespace-nowrap ${
                    isActive
                      ? st.id === 'warmup'
                        ? 'bg-amber-400 text-slate-950 font-bold'
                        : st.id === 'steady_state'
                        ? 'bg-cyan-400 text-slate-950 font-bold'
                        : 'bg-emerald-400 text-slate-950 font-bold'
                      : 'bg-slate-900 border border-slate-800 text-slate-400 hover:text-white'
                  }`}
                >
                  <span className={isKm ? 'font-khmer font-sans' : ''}>
                    {isKm ? st.labelKm : st.label}
                  </span>
                </button>
              );
            })}
          </div>

          <div className="font-mono text-xs text-slate-300 tabular-nums">
            <span className="text-amber-300 font-bold">step {current.step.toLocaleString()}</span>
            <span className="text-slate-500"> / 50,000</span>
            <span className="text-slate-600"> · </span>
            <span className="text-cyan-300">{current.progressPct}%</span>
            <span className="text-slate-600"> · </span>
            <span>{current.tokensSeenB}B {tr('tok', 'ថូខិន')}</span>
          </div>
        </div>

        {/* Continuous Range Scrubber */}
        <div className="space-y-1.5">
          <input
            type="range"
            min={0}
            max={50000}
            step={250}
            value={scrubStep}
            onChange={(e) => {
              setIsPlaying(false);
              setScrubStep(Number(e.target.value));
            }}
            aria-label={tr('Training timeline step scrubber', 'របារអូសជំហាននៃការបង្វឹក')}
            className="w-full accent-amber-400 cursor-pointer"
          />
          <div className="flex justify-between text-[10px] font-mono text-slate-500 tabular-nums">
            <span>0k ({tr('Init', 'ចាប់ផ្ដើម')})</span>
            <span>2.5k ({tr('Warmup End', 'ចប់កម្តៅ')})</span>
            <span>25k ({tr('Mid-Run', 'ពាក់កណ្ដាល')})</span>
            <span>38k ({tr('Anneal Start', 'ចាប់ផ្ដើម Cosine')})</span>
            <span>50k ({tr('Final', 'បញ្ចប់')})</span>
          </div>
        </div>

        {/* Active Stage Operational Narrative */}
        <div className="p-3 rounded-lg bg-slate-900/70 border border-slate-800 text-xs text-slate-300">
          <strong className="text-amber-300 font-mono mr-2">
            [{isKm ? current.stage.labelKm : current.stage.label}]
          </strong>
          <span className={isKm ? 'font-khmer leading-relaxed' : ''}>
            {isKm ? current.stage.summaryKm : current.stage.summary}
          </span>
        </div>
      </div>

      {/* Live Metrics & Hardware Utilization Snapshot Grid */}
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3 font-mono tabular-nums">
        <div className="p-3.5 rounded-xl bg-slate-950/75 border border-slate-800 space-y-1">
          <div className="text-[10px] text-slate-400 flex items-center gap-1">
            <TrendingDown className="w-3 h-3 text-cyan-400" />
            <span>{tr('VAL / TRAIN LOSS', 'VAL / TRAIN LOSS')}</span>
          </div>
          <div className="text-lg font-bold text-cyan-300">{current.valLoss}</div>
          <div className="text-[10.5px] text-slate-500">train={current.trainLoss}</div>
        </div>

        <div className="p-3.5 rounded-xl bg-slate-950/75 border border-slate-800 space-y-1">
          <div className="text-[10px] text-slate-400">{tr('KHMER PERPLEXITY', 'PERPLEXITY ខ្មែរ')}</div>
          <div className="text-lg font-bold text-white">{current.perplexity}</div>
          <div className="text-[10.5px] text-slate-500">exp(Val Loss)</div>
        </div>

        <div className="p-3.5 rounded-xl bg-slate-950/75 border border-slate-800 space-y-1">
          <div className="text-[10px] text-slate-400">{tr('LEARNING RATE', 'អត្រារៀន (LR)')}</div>
          <div className="text-lg font-bold text-amber-300">
            {current.learningRate.toExponential(2)}
          </div>
          <div className="text-[10.5px] text-slate-500">grad={current.gradNorm}</div>
        </div>

        <div className="p-3.5 rounded-xl bg-slate-950/75 border border-slate-800 space-y-1">
          <div className="text-[10px] text-slate-400 flex items-center gap-1">
            <Cpu className="w-3 h-3 text-emerald-400" />
            <span>{tr('GPU SM UTIL', 'ការប្រើ GPU SM')}</span>
          </div>
          <div className="text-lg font-bold text-emerald-400">{current.gpuSmUtilPct}%</div>
          <div className="text-[10.5px] text-slate-500">MFU={current.mfuPct}%</div>
        </div>

        <div className="p-3.5 rounded-xl bg-slate-950/75 border border-slate-800 space-y-1">
          <div className="text-[10px] text-slate-400 flex items-center gap-1">
            <Zap className="w-3 h-3 text-amber-400" />
            <span>{tr('THROUGHPUT', 'ល្បឿនថូខិន')}</span>
          </div>
          <div className="text-lg font-bold text-white">
            {(current.tokensPerSec / 1000).toFixed(1)}k
          </div>
          <div className="text-[10.5px] text-slate-500">tok/s</div>
        </div>

        <div className="p-3.5 rounded-xl bg-slate-950/75 border border-slate-800 space-y-1">
          <div className="text-[10px] text-slate-400">{tr('HBM / ALLREDUCE', 'HBM / ALLREDUCE')}</div>
          <div className="text-lg font-bold text-slate-200">{current.hbmPressureGB} GB</div>
          <div className="text-[10.5px] text-slate-500">{current.allReduceMs}ms sync</div>
        </div>
      </div>

      {/* D3 Timeline Trajectory Sparkline */}
      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono text-slate-400">
          <div className="flex items-center gap-4">
            <span className="flex items-center gap-1.5 text-sky-300">
              <span className="w-3 h-0.5 bg-sky-400 inline-block" />
              <span>{tr('Validation Loss (Left Axis)', 'Validation Loss (អ័ក្សឆ្វេង)')}</span>
            </span>
            <span className="flex items-center gap-1.5 text-emerald-300">
              <span className="w-3 h-0.5 bg-emerald-400 inline-block" />
              <span>{tr('GPU SM Utilization % (Right Axis)', 'ការប្រើ GPU SM % (អ័ក្សស្ដាំ)')}</span>
            </span>
          </div>
          <span>{CHECKPOINT_TIMELINE_PARAMS[selectedCheckpoint].label}</span>
        </div>

        <div className="w-full overflow-x-auto rounded-xl bg-slate-950/85 border border-slate-800 p-3 flex justify-center">
          <svg
            ref={svgRef}
            className="w-full max-w-4xl h-auto"
            style={{ minWidth: '560px' }}
          />
        </div>
      </div>
    </section>
  );
};
