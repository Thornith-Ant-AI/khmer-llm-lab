import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as d3 from 'd3';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  GitCompare,
  Sliders,
  Sparkles
} from 'lucide-react';
import { useLanguage } from '../contexts/LanguageContext';
import type { CheckpointModelId } from './TrainingDynamics';

type SimArchId = '1.5b_gqa' | '3b_gqa' | '7b_gqa';

interface SimArchPreset {
  id: SimArchId;
  label: string;
  labelKm: string;
  defaultWarmupSteps: number;
  defaultPeakLrE4: number; // in units of 1e-4
  optimalPeakLrE4: number;
  lossStart: number;
  lossFloor: number;
}

const SIM_PRESETS: Record<SimArchId, SimArchPreset> = {
  '1.5b_gqa': {
    id: '1.5b_gqa',
    label: '1.5B GQA',
    labelKm: '១.៥B GQA',
    defaultWarmupSteps: 2000,
    defaultPeakLrE4: 3.0,
    optimalPeakLrE4: 3.0,
    lossStart: 9.8,
    lossFloor: 1.98
  },
  '3b_gqa': {
    id: '3b_gqa',
    label: '3B GQA',
    labelKm: '៣B GQA',
    defaultWarmupSteps: 2800,
    defaultPeakLrE4: 2.2,
    optimalPeakLrE4: 2.2,
    lossStart: 9.6,
    lossFloor: 1.79
  },
  '7b_gqa': {
    id: '7b_gqa',
    label: '7B GQA',
    labelKm: '៧B GQA',
    defaultWarmupSteps: 3500,
    defaultPeakLrE4: 1.5,
    optimalPeakLrE4: 1.5,
    lossStart: 9.4,
    lossFloor: 1.66
  }
};

function mapCheckpointToPreset(checkpoint?: CheckpointModelId): SimArchId {
  if (checkpoint === 'khmer_3_0b_bilingual') return '3b_gqa';
  if (checkpoint === 'khmer_7_0b_enterprise') return '7b_gqa';
  return '1.5b_gqa';
}

type OptimizerOverlayMode = 'overlay_both' | 'adamw_only' | 'lion_only';
type LionLrScalingMode = 'auto_0_3x' | 'unscaled_1x';

interface SimPoint {
  step: number;
  stepK: number;
  lrE4: number;
  lossWarmupCosine: number;
  lossLion: number;
  adamwJitter: number;
  lionJitter: number;
  lossNoWarmup: number;
  lossConstantLr: number;
  phase: 'warmup' | 'cosine';
}

const TOTAL_SIM_STEPS = 50000;

interface SimulatedLossScheduleChartProps {
  selectedCheckpoint?: CheckpointModelId;
}

export const SimulatedLossScheduleChart: React.FC<SimulatedLossScheduleChartProps> = ({
  selectedCheckpoint
}) => {
  const { language, isKm, tr } = useLanguage();

  const [archId, setArchId] = useState<SimArchId>(() =>
    mapCheckpointToPreset(selectedCheckpoint)
  );
  const [warmupSteps, setWarmupSteps] = useState<number>(
    SIM_PRESETS[mapCheckpointToPreset(selectedCheckpoint)].defaultWarmupSteps
  );
  const [peakLrE4, setPeakLrE4] = useState<number>(
    SIM_PRESETS[mapCheckpointToPreset(selectedCheckpoint)].defaultPeakLrE4
  );
  const [minLrRatio, setMinLrRatio] = useState<0.1 | 0.01>(0.1);
  const [showBaselines, setShowBaselines] = useState<boolean>(true);
  const [optimizerMode, setOptimizerMode] = useState<OptimizerOverlayMode>('overlay_both');
  const [lionLrScaling, setLionLrScaling] = useState<LionLrScalingMode>('auto_0_3x');
  const [weightDecay, setWeightDecay] = useState<0.1 | 0.3 | 1.0>(0.3);
  const [inspectedIndex, setInspectedIndex] = useState<number | null>(null);

  useEffect(() => {
    if (selectedCheckpoint) {
      const next = mapCheckpointToPreset(selectedCheckpoint);
      setArchId(next);
      setWarmupSteps(SIM_PRESETS[next].defaultWarmupSteps);
      setPeakLrE4(SIM_PRESETS[next].defaultPeakLrE4);
    }
  }, [selectedCheckpoint]);

  const preset = SIM_PRESETS[archId];

  const handleSelectArch = (next: SimArchId) => {
    setArchId(next);
    setWarmupSteps(SIM_PRESETS[next].defaultWarmupSteps);
    setPeakLrE4(SIM_PRESETS[next].defaultPeakLrE4);
    setInspectedIndex(null);
  };

  // Generate physically grounded simulated loss + LR curves
  const { simData, stabilityAssessment } = useMemo(() => {
    const numPoints = 101; // every 500 steps from 0 to 50,000
    const points: SimPoint[] = [];

    const lrRatioToOptimal = peakLrE4 / preset.optimalPeakLrE4;
    const minLrE4 = peakLrE4 * minLrRatio;

    // Early warmup inadequacy risk (too short warmup + high LR causes gradient spike)
    const warmupDeficit = Math.max(0, 1 - warmupSteps / Math.max(800, preset.defaultWarmupSteps * 0.6));
    const lrExcess = Math.max(0, lrRatioToOptimal - 1.15);

    for (let i = 0; i < numPoints; i++) {
      const step = Math.round((i / (numPoints - 1)) * TOTAL_SIM_STEPS);
      const stepK = Number((step / 1000).toFixed(1));
      const progress = step / TOTAL_SIM_STEPS;

      // 1. Learning rate at step (Linear warmup -> Cosine annealing)
      let lrE4 = peakLrE4;
      const phase: 'warmup' | 'cosine' = warmupSteps > 0 && step <= warmupSteps ? 'warmup' : 'cosine';
      if (warmupSteps > 0 && step <= warmupSteps) {
        lrE4 = peakLrE4 * (step / warmupSteps);
      } else {
        const decayDenom = Math.max(1, TOTAL_SIM_STEPS - warmupSteps);
        const decayProgress = Math.min(1, Math.max(0, (step - warmupSteps) / decayDenom));
        const cosFactor = 0.5 * (1 + Math.cos(Math.PI * decayProgress));
        lrE4 = minLrE4 + (peakLrE4 - minLrE4) * cosFactor;
      }

      // 2. Baseline smooth power-law + cosine-annealed convergence curve
      const span = preset.lossStart - preset.lossFloor;
      const powerDecay = Math.pow(1 + step / 1450, -0.56);
      const lateCosineGain =
        progress > 0.35 ? 0.16 * Math.sin(((progress - 0.35) / 0.65) * (Math.PI / 2)) : 0;

      // Early spike penalty if user dials warmup too low or LR too aggressive
      const earlyWindow = Math.exp(-Math.pow((step - 1100) / 850, 2));
      const warmupCosineSpike =
        earlyWindow * (warmupDeficit * (1.25 + lrExcess * 1.4) + lrExcess * 0.65);

      // Slow under-training penalty if LR is set way too low
      const underLrPenalty =
        lrRatioToOptimal < 0.7 ? (0.7 - lrRatioToOptimal) * 0.55 * (1 - 0.3 * progress) : 0;

      // Over-LR noise in late training
      const lateInstability =
        lrRatioToOptimal > 1.35
          ? (lrRatioToOptimal - 1.35) * 0.42 * (0.4 + 0.35 * Math.sin(step / 900))
          : 0;

      // AdamW weight decay penalty if overly aggressive (wd=1.0 on AdamW slightly slows convergence)
      const adamwWdOffset = weightDecay === 1.0 ? 0.04 : 0;
      const adamwJitter = Number(
        (0.028 + lrExcess * 0.09 + warmupDeficit * 0.06 * Math.exp(-progress * 3)).toFixed(3)
      );

      const lossWarmupCosine = Number(
        Math.max(
          preset.lossFloor - 0.04,
          preset.lossFloor +
            span * powerDecay -
            lateCosineGain * (1 - minLrRatio * 2.5) +
            warmupCosineSpike +
            underLrPenalty +
            lateInstability +
            adamwWdOffset
        ).toFixed(3)
      );

      // 2b. Lion (EvoLved Sign Momentum) simulated trajectory:
      // - Faster early-to-mid descent via uniform sign-momentum magnitude
      // - Sensitive to LR scale: requires ~0.3x AdamW LR and >=0.3 weight decay
      const lionEffectiveRatio =
        lionLrScaling === 'auto_0_3x' ? lrRatioToOptimal : lrRatioToOptimal * 2.6;
      const lionFastDescent =
        lionLrScaling === 'auto_0_3x'
          ? -0.085 * Math.exp(-Math.pow((progress - 0.25) / 0.28, 2))
          : -0.04 * Math.exp(-progress * 4);
      const lionWdStabilizer = weightDecay >= 0.3 ? -0.025 : 0.06;
      const lionExcessLr = Math.max(0, lionEffectiveRatio - 1.12);
      const lionSignOscillation =
        lionExcessLr > 0
          ? lionExcessLr *
            (0.18 + 0.14 * Math.sin(step / 520) + 0.08 * Math.cos(step / 230)) *
            (0.65 + 0.5 * progress)
          : 0;
      const lionEarlyOvershoot =
        lionExcessLr > 0.3
          ? earlyWindow * lionExcessLr * 0.55
          : 0;

      const lionJitter = Number(
        Math.min(
          0.42,
          0.036 +
            lionExcessLr * 0.15 +
            (weightDecay === 0.1 ? 0.035 : 0) +
            warmupDeficit * 0.05 * Math.exp(-progress * 3)
        ).toFixed(3)
      );

      const lossLion = Number(
        Math.max(
          preset.lossFloor - 0.06,
          preset.lossFloor +
            span * Math.pow(1 + step / 1380, -0.565) -
            lateCosineGain * (1 - minLrRatio * 2.3) +
            warmupCosineSpike * 0.9 +
            underLrPenalty * 0.85 +
            lionFastDescent +
            lionWdStabilizer +
            lionSignOscillation +
            lionEarlyOvershoot
        ).toFixed(3)
      );

      // 3. No-Warmup Baseline (exhibits early Adam second-moment divergence spike around 500-2500 steps)
      const noWarmupEarlySpike =
        2.15 * Math.exp(-Math.pow((step - 1250) / 1050, 2)) * Math.max(0.85, lrRatioToOptimal);
      const residualShock = 0.14 * Math.exp(-step / 14000);
      const lossNoWarmup = Number(
        (preset.lossFloor + span * powerDecay - lateCosineGain * 0.8 + noWarmupEarlySpike + residualShock).toFixed(3)
      );

      // 4. Constant LR (No Cosine Decay): converges fast early, stalls ~0.22-0.32 higher due to gradient ball oscillation
      const constantLrPlateauPenalty = 0.24 * (1 - Math.exp(-progress * 3.2)) * Math.max(0.75, lrRatioToOptimal);
      const constantLrNoise = 0.035 * Math.sin(step / 650) * Math.max(0.6, lrRatioToOptimal);
      const lossConstantLr = Number(
        Math.max(
          preset.lossFloor + 0.14,
          preset.lossFloor + span * powerDecay + constantLrPlateauPenalty + constantLrNoise
        ).toFixed(3)
      );

      points.push({
        step,
        stepK,
        lrE4: Number(lrE4.toFixed(3)),
        lossWarmupCosine,
        lossLion,
        adamwJitter,
        lionJitter,
        lossNoWarmup,
        lossConstantLr,
        phase
      });
    }

    const finalLoss = points[points.length - 1]?.lossWarmupCosine ?? preset.lossFloor;
    const finalLionLoss = points[points.length - 1]?.lossLion ?? preset.lossFloor;
    const peakEarlySpike = d3.max(points.slice(1, 12), (p) => p.lossWarmupCosine) ?? 0;
    const maxLionJitter = d3.max(points, (p) => p.lionJitter) ?? 0;

    let verdict: 'OPTIMAL' | 'EARLY_SPIKE' | 'HIGH_LR_NOISE' | 'UNDERTRAINED' | 'LION_OSCILLATION' = 'OPTIMAL';
    if (warmupSteps < 600 || peakEarlySpike > 6.6) {
      verdict = 'EARLY_SPIKE';
    } else if (optimizerMode !== 'adamw_only' && (lionLrScaling === 'unscaled_1x' || maxLionJitter > 0.14)) {
      verdict = 'LION_OSCILLATION';
    } else if (lrRatioToOptimal > 1.35) {
      verdict = 'HIGH_LR_NOISE';
    } else if (lrRatioToOptimal < 0.65) {
      verdict = 'UNDERTRAINED';
    }

    const paramsB = archId === '7b_gqa' ? 7 : archId === '3b_gqa' ? 3 : 1.5;
    const adamwMomentsGB = Number((paramsB * 8).toFixed(1));
    const lionMomentsGB = Number((paramsB * 4).toFixed(1));

    return {
      simData: points,
      stabilityAssessment: {
        verdict,
        finalLoss,
        finalLionLoss,
        adamwMomentsGB,
        lionMomentsGB,
        cosineGainVsConstant: Number(
          ((points[points.length - 1]?.lossConstantLr ?? finalLoss) - finalLoss).toFixed(3)
        )
      }
    };
  }, [preset, archId, warmupSteps, peakLrE4, minLrRatio, lionLrScaling, weightDecay, optimizerMode]);

  const svgRef = useRef<SVGSVGElement | null>(null);

  useEffect(() => {
    if (!svgRef.current || simData.length === 0) return;

    const svg = d3.select(svgRef.current);
    svg.selectAll('*').remove();

    const width = 780;
    const height = 340;
    const margin = { top: 28, right: 64, bottom: 48, left: 56 };
    const innerWidth = width - margin.left - margin.right;
    const innerHeight = height - margin.top - margin.bottom;

    const g = svg
      .append('g')
      .attr('transform', `translate(${margin.left},${margin.top})`);

    const x = d3.scaleLinear().domain([0, 50]).range([0, innerWidth]);

    const maxLoss = Math.min(
      11,
      Math.max(6.5, d3.max(simData, (d) => Math.max(d.lossWarmupCosine, d.lossNoWarmup)) || 10)
    );
    const yLoss = d3.scaleLinear().domain([1.4, maxLoss]).range([innerHeight, 0]);
    const yLr = d3.scaleLinear().domain([0, Math.max(4, peakLrE4 * 1.15)]).range([innerHeight, 0]);

    // Horizontal gridlines keyed to Loss axis
    g.append('g')
      .call(
        d3
          .axisLeft(yLoss)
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

    // Warmup Phase Highlight Band
    const warmupK = warmupSteps / 1000;
    if (warmupK > 0) {
      g.append('rect')
        .attr('x', x(0))
        .attr('y', 0)
        .attr('width', Math.max(2, x(warmupK) - x(0)))
        .attr('height', innerHeight)
        .attr('fill', 'rgba(34, 211, 238, 0.08)');

      g.append('line')
        .attr('x1', x(warmupK))
        .attr('x2', x(warmupK))
        .attr('y1', 0)
        .attr('y2', innerHeight)
        .attr('stroke', '#22d3ee')
        .attr('stroke-width', 1.4)
        .attr('stroke-dasharray', '4,3');

      g.append('text')
        .attr('x', Math.min(innerWidth - 70, x(warmupK) + 5))
        .attr('y', 13)
        .attr('fill', '#67e8f9')
        .attr('font-size', '10px')
        .attr('font-family', 'JetBrains Mono, monospace')
        .text(`Warmup (${warmupK.toFixed(1)}k)`);
    }

    // LR Area + Curve (Right Y Axis)
    const lrArea = d3
      .area<SimPoint>()
      .x((d) => x(d.stepK))
      .y0(innerHeight)
      .y1((d) => yLr(d.lrE4))
      .curve(d3.curveMonotoneX);

    g.append('path')
      .datum(simData)
      .attr('fill', 'rgba(34, 211, 238, 0.09)')
      .attr('d', lrArea);

    const lrLine = d3
      .line<SimPoint>()
      .x((d) => x(d.stepK))
      .y((d) => yLr(d.lrE4))
      .curve(d3.curveMonotoneX);

    g.append('path')
      .datum(simData)
      .attr('fill', 'none')
      .attr('stroke', '#22d3ee')
      .attr('stroke-width', 2)
      .attr('d', lrLine);

    // Optional Baseline Comparison Loss Curves
    if (showBaselines) {
      const noWarmupLine = d3
        .line<SimPoint>()
        .x((d) => x(d.stepK))
        .y((d) => yLoss(Math.min(maxLoss, d.lossNoWarmup)))
        .curve(d3.curveMonotoneX);

      g.append('path')
        .datum(simData)
        .attr('fill', 'none')
        .attr('stroke', '#fb7185')
        .attr('stroke-width', 1.8)
        .attr('stroke-dasharray', '5,4')
        .attr('opacity', 0.85)
        .attr('d', noWarmupLine);

      const constantLine = d3
        .line<SimPoint>()
        .x((d) => x(d.stepK))
        .y((d) => yLoss(Math.min(maxLoss, d.lossConstantLr)))
        .curve(d3.curveMonotoneX);

      g.append('path')
        .datum(simData)
        .attr('fill', 'none')
        .attr('stroke', '#a78bfa')
        .attr('stroke-width', 1.8)
        .attr('stroke-dasharray', '2,3')
        .attr('opacity', 0.85)
        .attr('d', constantLine);
    }

    // Primary Simulated AdamW Loss Curve & Variance Band
    if (optimizerMode !== 'lion_only') {
      const adamwBand = d3
        .area<SimPoint>()
        .x((d) => x(d.stepK))
        .y0((d) => yLoss(Math.max(1.4, Math.min(maxLoss, d.lossWarmupCosine - d.adamwJitter))))
        .y1((d) => yLoss(Math.min(maxLoss, d.lossWarmupCosine + d.adamwJitter)))
        .curve(d3.curveMonotoneX);

      g.append('path')
        .datum(simData)
        .attr('fill', 'rgba(251, 191, 36, 0.11)')
        .attr('d', adamwBand);

      const lossLine = d3
        .line<SimPoint>()
        .x((d) => x(d.stepK))
        .y((d) => yLoss(Math.min(maxLoss, d.lossWarmupCosine)))
        .curve(d3.curveMonotoneX);

      g.append('path')
        .datum(simData)
        .attr('fill', 'none')
        .attr('stroke', '#fbbf24')
        .attr('stroke-width', 2.8)
        .attr('d', lossLine);
    }

    // Lion Optimizer Overlay Curve & Stability Envelope
    if (optimizerMode !== 'adamw_only') {
      const lionUnstable = lionLrScaling === 'unscaled_1x';
      const lionBand = d3
        .area<SimPoint>()
        .x((d) => x(d.stepK))
        .y0((d) => yLoss(Math.max(1.4, Math.min(maxLoss, d.lossLion - d.lionJitter))))
        .y1((d) => yLoss(Math.min(maxLoss, d.lossLion + d.lionJitter)))
        .curve(d3.curveMonotoneX);

      g.append('path')
        .datum(simData)
        .attr('fill', lionUnstable ? 'rgba(251, 113, 133, 0.13)' : 'rgba(52, 211, 153, 0.12)')
        .attr('d', lionBand);

      const lionLine = d3
        .line<SimPoint>()
        .x((d) => x(d.stepK))
        .y((d) => yLoss(Math.min(maxLoss, d.lossLion)))
        .curve(d3.curveMonotoneX);

      g.append('path')
        .datum(simData)
        .attr('fill', 'none')
        .attr('stroke', lionUnstable ? '#f43f5e' : '#34d399')
        .attr('stroke-width', 2.6)
        .attr('stroke-dasharray', lionUnstable ? '6,3' : 'none')
        .attr('d', lionLine);
    }

    // Active Inspection Marker (Hairline + Dots)
    const activeIdx = inspectedIndex !== null ? inspectedIndex : simData.length - 1;
    const pt = simData[activeIdx];
    if (pt) {
      g.append('line')
        .attr('x1', x(pt.stepK))
        .attr('x2', x(pt.stepK))
        .attr('y1', 0)
        .attr('y2', innerHeight)
        .attr('stroke', 'rgba(248, 250, 252, 0.35)')
        .attr('stroke-width', 1);

      if (optimizerMode !== 'lion_only') {
        g.append('circle')
          .attr('cx', x(pt.stepK))
          .attr('cy', yLoss(Math.min(maxLoss, pt.lossWarmupCosine)))
          .attr('r', 5)
          .attr('fill', '#fbbf24')
          .attr('stroke', '#020617')
          .attr('stroke-width', 2);
      }

      if (optimizerMode !== 'adamw_only') {
        g.append('circle')
          .attr('cx', x(pt.stepK))
          .attr('cy', yLoss(Math.min(maxLoss, pt.lossLion)))
          .attr('r', 5)
          .attr('fill', lionLrScaling === 'unscaled_1x' ? '#f43f5e' : '#34d399')
          .attr('stroke', '#020617')
          .attr('stroke-width', 2);
      }

      g.append('circle')
        .attr('cx', x(pt.stepK))
        .attr('cy', yLr(pt.lrE4))
        .attr('r', 4.5)
        .attr('fill', '#22d3ee')
        .attr('stroke', '#020617')
        .attr('stroke-width', 2);
    }

    // X Axis
    g.append('g')
      .attr('transform', `translate(0,${innerHeight})`)
      .call(d3.axisBottom(x).ticks(10).tickFormat((d) => `${d}k`))
      .call((axis) => axis.select('.domain').attr('stroke', '#334155'))
      .call((axis) =>
        axis
          .selectAll('.tick text')
          .attr('fill', '#94a3b8')
          .attr('font-size', '11px')
          .attr('font-family', 'JetBrains Mono, monospace')
      );

    // Left Y Axis (Simulated Loss)
    g.append('g')
      .call(d3.axisLeft(yLoss).ticks(6))
      .call((axis) => axis.select('.domain').attr('stroke', '#334155'))
      .call((axis) =>
        axis
          .selectAll('.tick text')
          .attr('fill', '#fbbf24')
          .attr('font-size', '10px')
          .attr('font-family', 'JetBrains Mono, monospace')
      );

    // Right Y Axis (Learning Rate ×1e-4)
    g.append('g')
      .attr('transform', `translate(${innerWidth},0)`)
      .call(d3.axisRight(yLr).ticks(5).tickFormat((d) => `${Number(d).toFixed(1)}e-4`))
      .call((axis) => axis.select('.domain').attr('stroke', '#334155'))
      .call((axis) =>
        axis
          .selectAll('.tick text')
          .attr('fill', '#22d3ee')
          .attr('font-size', '10px')
          .attr('font-family', 'JetBrains Mono, monospace')
      );

    // Axis Labels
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
          ? 'ជំហាននៃការបណ្តុះបណ្តាល (OPTIMIZATION STEPS 0 → 50K)'
          : 'PRETRAINING OPTIMIZATION STEPS (0K → 50K)'
      );

    svg
      .append('text')
      .attr('x', 12)
      .attr('y', 16)
      .attr('fill', '#fbbf24')
      .attr('font-size', '10px')
      .attr('font-family', 'JetBrains Mono, monospace')
      .text(isKm ? 'SIMULATED LOSS' : 'SIMULATED TRAIN LOSS');

    svg
      .append('text')
      .attr('x', width - 10)
      .attr('y', 16)
      .attr('text-anchor', 'end')
      .attr('fill', '#22d3ee')
      .attr('font-size', '10px')
      .attr('font-family', 'JetBrains Mono, monospace')
      .text(isKm ? 'LEARNING RATE' : 'LEARNING RATE SCHEDULE');

    // Interactive Scrub Overlay
    const bisect = d3.bisector<SimPoint, number>((d) => d.stepK).left;
    g.append('rect')
      .attr('width', innerWidth)
      .attr('height', innerHeight)
      .attr('fill', 'transparent')
      .style('cursor', 'crosshair')
      .on('mousemove', (event) => {
        const [mx] = d3.pointer(event);
        const targetK = x.invert(mx);
        const idx = Math.min(simData.length - 1, Math.max(0, bisect(simData, targetK)));
        setInspectedIndex(idx);
      })
      .on('mouseleave', () => setInspectedIndex(null));
  }, [simData, warmupSteps, peakLrE4, showBaselines, optimizerMode, lionLrScaling, inspectedIndex, language, isKm]);

  const inspectedPoint =
    inspectedIndex !== null ? simData[inspectedIndex] : simData[simData.length - 1];

  return (
    <div className="p-6 rounded-2xl border border-slate-800 bg-slate-900/50 space-y-5">
      {/* Header & Architecture Switcher */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-b border-slate-800 pb-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <Sparkles className="w-5 h-5 text-amber-400" />
            <h3 className={`text-lg font-bold text-white ${isKm ? 'font-khmer' : ''}`}>
              {tr(
                'Simulated Loss vs. Warmup & Cosine Decay Stability (D3)',
                'ការក្លែងធ្វើខ្សែកោង Loss ធៀបនឹង Warmup & Cosine Decay (D3)'
              )}
            </h3>
          </div>
          <p className={`text-xs text-slate-400 max-w-2xl ${isKm ? 'font-khmer' : ''}`}>
            {tr(
              'Explore how linear learning rate warmup stabilizes early Khmer subword gradients and how cosine annealing lowers final loss floor compared to constant LR or unwarmed starts.',
              'ពិនិត្យមើលពីរបៀបដែល Warmup រក្សាលំនឹង Gradient ដំបូងនៃអក្សរខ្មែរ និងរបៀបដែល Cosine Decay បន្ទាប Loss ចុងក្រោយធៀបនឹង LR ថេរ។'
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {(['1.5b_gqa', '3b_gqa', '7b_gqa'] as SimArchId[]).map((key) => (
            <button
              key={key}
              type="button"
              onClick={() => handleSelectArch(key)}
              className={`px-3 py-1.5 rounded-xl border text-xs font-bold transition-colors ${
                archId === key
                  ? 'bg-amber-400/20 border-amber-400/70 text-amber-300'
                  : 'bg-slate-950/60 border-slate-800 text-slate-400 hover:text-white'
              }`}
            >
              <span className={isKm ? 'font-khmer' : 'font-mono'}>
                {isKm ? SIM_PRESETS[key].labelKm : SIM_PRESETS[key].label}
              </span>
            </button>
          ))}
        </div>
      </div>

      {/* Interactive Schedule Parameter Sliders */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {/* Warmup Steps Slider */}
        <div className="p-4 rounded-xl bg-slate-950/70 border border-slate-800 space-y-2.5">
          <div className="flex items-center justify-between text-xs">
            <span className={`text-slate-300 font-semibold flex items-center gap-1.5 ${isKm ? 'font-khmer' : ''}`}>
              <Sliders className="w-3.5 h-3.5 text-cyan-400" />
              <span>{tr('Warmup Duration', 'រយៈពេលកម្តៅ Warmup')}</span>
            </span>
            <span className="font-mono font-bold text-cyan-300 tabular-nums">
              {warmupSteps.toLocaleString()} {tr('steps', 'ជំហាន')}
            </span>
          </div>
          <input
            type="range"
            min={0}
            max={5000}
            step={200}
            value={warmupSteps}
            onChange={(e) => setWarmupSteps(Number(e.target.value))}
            className="w-full accent-cyan-400 cursor-pointer"
          />
          <div className="flex justify-between text-[10px] font-mono text-slate-500">
            <span>0 ({tr('No Warmup', 'គ្មាន')})</span>
            <span>{tr('Rec:', 'ណែនាំ៖')} {preset.defaultWarmupSteps}</span>
            <span>5,000</span>
          </div>
        </div>

        {/* Peak LR Slider */}
        <div className="p-4 rounded-xl bg-slate-950/70 border border-slate-800 space-y-2.5">
          <div className="flex items-center justify-between text-xs">
            <span className={`text-slate-300 font-semibold flex items-center gap-1.5 ${isKm ? 'font-khmer' : ''}`}>
              <Activity className="w-3.5 h-3.5 text-amber-400" />
              <span>{tr('Peak Learning Rate', 'អត្រារៀនកំពូល (Peak LR)')}</span>
            </span>
            <span className="font-mono font-bold text-amber-300 tabular-nums">
              {peakLrE4.toFixed(1)}e-4
            </span>
          </div>
          <input
            type="range"
            min={1.0}
            max={5.5}
            step={0.1}
            value={peakLrE4}
            onChange={(e) => setPeakLrE4(Number(e.target.value))}
            className="w-full accent-amber-400 cursor-pointer"
          />
          <div className="flex justify-between text-[10px] font-mono text-slate-500">
            <span>1.0e-4</span>
            <span>{tr('Opt:', 'ល្អបំផុត៖')} {preset.optimalPeakLrE4.toFixed(1)}e-4</span>
            <span>5.5e-4</span>
          </div>
        </div>

        {/* Cosine Floor & Baseline Comparison Controls */}
        <div className="p-4 rounded-xl bg-slate-950/70 border border-slate-800 flex flex-col justify-between gap-2.5">
          <div className="flex items-center justify-between text-xs">
            <span className={`text-slate-300 font-semibold ${isKm ? 'font-khmer' : ''}`}>
              {tr('Cosine Min LR Floor', 'កម្រិត LR អប្បបរមា')}
            </span>
            <div className="flex items-center rounded-lg bg-slate-900 border border-slate-800 p-0.5 font-mono text-[11px]">
              {([0.1, 0.01] as const).map((ratio) => (
                <button
                  key={ratio}
                  type="button"
                  onClick={() => setMinLrRatio(ratio)}
                  className={`px-2 py-0.5 rounded transition-colors ${
                    minLrRatio === ratio
                      ? 'bg-cyan-500/20 text-cyan-300 font-bold'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  {ratio * 100}%
                </button>
              ))}
            </div>
          </div>

          <button
            type="button"
            onClick={() => setShowBaselines((v) => !v)}
            className={`w-full flex items-center justify-center gap-2 px-3 py-1.5 rounded-lg border text-xs font-semibold transition-colors ${
              showBaselines
                ? 'bg-rose-500/15 border-rose-500/40 text-rose-300'
                : 'bg-slate-900 border-slate-800 text-slate-400 hover:text-white'
            }`}
          >
            <GitCompare className="w-3.5 h-3.5" />
            <span className={isKm ? 'font-khmer' : ''}>
              {showBaselines
                ? tr('Showing Instability Baselines', 'កំពុងបង្ហាញខ្សែកោងគ្មាន Warmup/Cosine')
                : tr('Compare Unwarmed & Constant LR', 'ប្រៀបធៀបខ្សែកោងគ្មាន Warmup/Cosine')}
            </span>
          </button>
        </div>
      </div>

      {/* Optimizer Stability Overlay Controls (AdamW vs. Lion) */}
      <div className="p-4 rounded-xl bg-slate-950/75 border border-slate-800 grid grid-cols-1 lg:grid-cols-3 gap-4 items-center">
        <div className="space-y-1.5">
          <div className={`text-xs font-semibold text-slate-300 ${isKm ? 'font-khmer' : ''}`}>
            {tr('Optimizer Stability Overlay', 'ការប្រៀបធៀបស្ថិរភាព Optimizer')}
          </div>
          <div className="grid grid-cols-3 gap-1 p-1 rounded-lg bg-slate-900 border border-slate-800 font-mono text-[11px]">
            {(
              [
                { id: 'overlay_both', label: tr('AdamW + Lion', 'ទាំងពីរ') },
                { id: 'adamw_only', label: 'AdamW' },
                { id: 'lion_only', label: 'Lion' }
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setOptimizerMode(opt.id)}
                className={`py-1.5 px-2 rounded font-bold transition-colors truncate ${
                  optimizerMode === opt.id
                    ? 'bg-emerald-400 text-slate-950'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-xs">
            <span className={`text-slate-300 font-semibold ${isKm ? 'font-khmer' : ''}`}>
              {tr('Lion Sign-Momentum LR Scale', 'កម្រិត LR សម្រាប់ Lion')}
            </span>
            <span className="font-mono text-[11px] text-emerald-300 tabular-nums">
              {lionLrScaling === 'auto_0_3x'
                ? `${(peakLrE4 * 0.3).toFixed(2)}e-4 (0.3×)`
                : `${peakLrE4.toFixed(1)}e-4 (1.0×)`}
            </span>
          </div>
          <div className="grid grid-cols-2 gap-1 p-1 rounded-lg bg-slate-900 border border-slate-800 font-mono text-[11px]">
            <button
              type="button"
              onClick={() => setLionLrScaling('auto_0_3x')}
              className={`py-1.5 px-2 rounded font-bold transition-colors truncate ${
                lionLrScaling === 'auto_0_3x'
                  ? 'bg-emerald-400 text-slate-950'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              {tr('Scaled 0.3× (Stable)', 'កែសម្រួល 0.3× (នឹងនរ)')}
            </button>
            <button
              type="button"
              onClick={() => setLionLrScaling('unscaled_1x')}
              className={`py-1.5 px-2 rounded font-bold transition-colors truncate ${
                lionLrScaling === 'unscaled_1x'
                  ? 'bg-rose-500 text-white'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              {tr('Unscaled 1.0× (Noisy)', 'មិនកែសម្រួល 1.0× (រំញ័រ)')}
            </button>
          </div>
        </div>

        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-xs">
            <span className={`text-slate-300 font-semibold ${isKm ? 'font-khmer' : ''}`}>
              {tr('Decoupled Weight Decay (λ)', 'កម្រិត Weight Decay (λ)')}
            </span>
            <span className="font-mono text-[11px] text-amber-300 tabular-nums">
              {tr('Lion VRAM:', 'VRAM Lion៖')} {stabilityAssessment.lionMomentsGB} GB vs {stabilityAssessment.adamwMomentsGB} GB
            </span>
          </div>
          <div className="grid grid-cols-3 gap-1 p-1 rounded-lg bg-slate-900 border border-slate-800 font-mono text-[11px]">
            {([0.1, 0.3, 1.0] as const).map((wd) => (
              <button
                key={wd}
                type="button"
                onClick={() => setWeightDecay(wd)}
                className={`py-1.5 px-2 rounded font-bold tabular-nums transition-colors ${
                  weightDecay === wd
                    ? 'bg-amber-400 text-slate-950'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                wd={wd}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Legend + Stability Verdict Strip */}
      <div className="flex flex-wrap items-center justify-between gap-3 text-xs font-mono">
        <div className="flex flex-wrap items-center gap-4">
          {optimizerMode !== 'lion_only' && (
            <span className="flex items-center gap-1.5 text-amber-300">
              <span className="w-3 h-0.5 bg-amber-400 inline-block" />
              <span>{tr('AdamW (β1=0.9, β2=0.95)', 'AdamW (β1=0.9, β2=0.95)')}</span>
            </span>
          )}
          {optimizerMode !== 'adamw_only' && (
            <span className={`flex items-center gap-1.5 ${lionLrScaling === 'unscaled_1x' ? 'text-rose-300' : 'text-emerald-300'}`}>
              <span
                className={`w-3 h-0.5 inline-block ${
                  lionLrScaling === 'unscaled_1x'
                    ? 'border-b-2 border-dashed border-rose-400'
                    : 'bg-emerald-400'
                }`}
              />
              <span>
                {lionLrScaling === 'unscaled_1x'
                  ? tr('Lion Unscaled (Sign Oscillation)', 'Lion មិនកែសម្រួល (រំញ័រ)')
                  : tr('Lion Overlay (β1=0.9, β2=0.99)', 'ខ្សែកោង Lion (β1=0.9, β2=0.99)')}
              </span>
            </span>
          )}
          <span className="flex items-center gap-1.5 text-cyan-300">
            <span className="w-3 h-0.5 bg-cyan-400 inline-block" />
            <span>{tr('LR Schedule (×1e-4)', 'កាលវិភាគ LR (×1e-4)')}</span>
          </span>
          {showBaselines && (
            <>
              <span className="flex items-center gap-1.5 text-rose-300/80">
                <span className="w-3 h-0.5 border-b-2 border-dashed border-rose-400 inline-block" />
                <span>{tr('No Warmup', 'គ្មាន Warmup')}</span>
              </span>
              <span className="flex items-center gap-1.5 text-violet-300">
                <span className="w-3 h-0.5 border-b-2 border-dotted border-violet-400 inline-block" />
                <span>{tr('Constant LR', 'LR ថេរ')}</span>
              </span>
            </>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          {stabilityAssessment.verdict === 'OPTIMAL' ? (
            <span className="inline-flex items-center gap-1.5 text-emerald-300 font-bold">
              <CheckCircle2 className="w-3.5 h-3.5" />
              <span className={isKm ? 'font-khmer font-sans' : ''}>
                {tr('STABLE CONVERGENCE', 'ការរួមបញ្ចូលមានស្ថិរភាព')}
              </span>
            </span>
          ) : (
            <span className="inline-flex items-center gap-1.5 text-rose-300 font-bold">
              <AlertTriangle className="w-3.5 h-3.5" />
              <span className={isKm ? 'font-khmer font-sans' : ''}>
                {stabilityAssessment.verdict === 'EARLY_SPIKE'
                  ? tr('EARLY WARMUP SPIKE RISK', 'ហានិភ័យហក់ឡើងដំបូង (Warmup ខ្លីពេក)')
                  : stabilityAssessment.verdict === 'LION_OSCILLATION'
                  ? tr('LION SIGN-UPDATE OSCILLATION', 'រំញ័រ Lion (ត្រូវការ 0.3× LR)')
                  : stabilityAssessment.verdict === 'HIGH_LR_NOISE'
                  ? tr('LATE-STAGE LR OSCILLATION', 'រំញ័រចុងក្រោយ (Peak LR ខ្ពស់ពេក)')
                  : tr('SLOW CONVERGENCE (LOW LR)', 'រៀនយឺត (Peak LR ទាបពេក)')}
              </span>
            </span>
          )}
        </div>
      </div>

      {/* D3 SVG Canvas */}
      <div className="w-full overflow-x-auto rounded-xl bg-slate-950/85 border border-slate-800 p-3 flex justify-center">
        <svg
          ref={svgRef}
          viewBox="0 0 780 340"
          className="w-full max-w-4xl h-auto"
          style={{ minWidth: '540px' }}
        />
      </div>

      {/* Interactive Scrubbed Step Telemetry Bar */}
      {inspectedPoint && (
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 p-4 rounded-xl bg-slate-950/75 border border-slate-800 font-mono text-xs">
          <div>
            <span className={`text-[10px] text-slate-500 block ${isKm ? 'font-khmer font-sans' : ''}`}>
              {tr('STEP & SCHEDULE PHASE', 'ជំហាន និងដំណាក់កាល')}
            </span>
            <span className="text-sm font-bold text-white tabular-nums">
              {inspectedPoint.stepK.toFixed(1)}k / 50k
            </span>
            <span className="block text-[10px] text-cyan-300">
              {inspectedPoint.phase === 'warmup'
                ? tr('Linear Warmup', 'កម្តៅដំបូង (Warmup)')
                : tr('Cosine Annealing', 'Cosine Annealing')}
            </span>
          </div>

          <div>
            <span className={`text-[10px] text-slate-500 block ${isKm ? 'font-khmer font-sans' : ''}`}>
              {tr('ADAMW LOSS (±σ)', 'LOSS ADAMW (±σ)')}
            </span>
            <span className="text-sm font-bold text-amber-300 tabular-nums">
              {inspectedPoint.lossWarmupCosine.toFixed(3)}
            </span>
            <span className="block text-[10px] text-slate-400 tabular-nums">
              ±{inspectedPoint.adamwJitter.toFixed(3)} · {stabilityAssessment.adamwMomentsGB}GB
            </span>
          </div>

          <div>
            <span className={`text-[10px] text-slate-500 block ${isKm ? 'font-khmer font-sans' : ''}`}>
              {tr('LION LOSS (±σ)', 'LOSS LION (±σ)')}
            </span>
            <span className={`text-sm font-bold tabular-nums ${lionLrScaling === 'unscaled_1x' ? 'text-rose-300' : 'text-emerald-300'}`}>
              {inspectedPoint.lossLion.toFixed(3)}
            </span>
            <span className="block text-[10px] text-slate-400 tabular-nums">
              ±{inspectedPoint.lionJitter.toFixed(3)} · {stabilityAssessment.lionMomentsGB}GB
            </span>
          </div>

          <div>
            <span className={`text-[10px] text-slate-500 block ${isKm ? 'font-khmer font-sans' : ''}`}>
              {tr('NO-WARMUP BASELINE', 'គ្មាន WARMUP')}
            </span>
            <span className="text-sm font-bold text-rose-300 tabular-nums">
              {inspectedPoint.lossNoWarmup.toFixed(3)}
            </span>
          </div>

          <div>
            <span className={`text-[10px] text-slate-500 block ${isKm ? 'font-khmer font-sans' : ''}`}>
              {tr('LION VRAM SAVINGS', 'សន្សំ VRAM LION')}
            </span>
            <span className="text-sm font-bold text-emerald-300 tabular-nums">
              -50% states
            </span>
            <span className="block text-[10px] text-cyan-300 tabular-nums">
              Cosine -{stabilityAssessment.cosineGainVsConstant.toFixed(3)}
            </span>
          </div>
        </div>
      )}
    </div>
  );
};
