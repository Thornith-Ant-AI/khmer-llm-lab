import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as d3 from 'd3';
import {
  Server,
  Cloud,
  CalendarClock,
  TrendingDown,
  DollarSign,
  Sliders
} from 'lucide-react';
import { useLanguage } from '../contexts/LanguageContext';

type CloudCommitment = 'on_demand' | 'reserved_1yr' | 'spot';
type DepreciationMethod = 'straight_line' | 'double_declining';

interface MonthlyTcoPoint {
  month: number;
  onPremCashTco: number;
  onPremNetEconomicTco: number;
  hardwareBookValue: number;
  awsTco: number;
  gcpTco: number;
  ociTco: number;
  lambdaTco: number;
}

const CLUSTER_GPU_COUNTS = [8, 16, 32, 64] as const;

const CLOUD_H100_HOURLY_PER_GPU: Record<
  'aws' | 'gcp' | 'oci' | 'lambda',
  {
    name: string;
    color: string;
    on_demand: number;
    reserved_1yr: number;
    spot: number;
  }
> = {
  aws: {
    name: 'AWS EC2 P5 (H100)',
    color: '#fb923c',
    on_demand: 6.88, // ~$55.04 / 8x H100 node hr
    reserved_1yr: 4.55,
    spot: 3.1,
  },
  gcp: {
    name: 'GCP A3 Mega (H100)',
    color: '#38bdf8',
    on_demand: 5.5,
    reserved_1yr: 3.72,
    spot: 2.55,
  },
  oci: {
    name: 'Oracle OCI BM.H100',
    color: '#c084fc',
    on_demand: 4.95,
    reserved_1yr: 3.4,
    spot: 2.35,
  },
  lambda: {
    name: 'Specialized Cloud (H100)',
    color: '#f472b6',
    on_demand: 2.99,
    reserved_1yr: 2.39,
    spot: 1.99,
  },
};

export const ComputeCostAnalyzer: React.FC = () => {
  const { isKm, tr } = useLanguage();
  const svgRef = useRef<SVGSVGElement | null>(null);

  const [gpuCount, setGpuCount] = useState<number>(16);
  const [depreciationMonths, setDepreciationMonths] = useState<number>(36);
  const [depreciationMethod, setDepreciationMethod] = useState<DepreciationMethod>('straight_line');
  const [utilizationPct, setUtilizationPct] = useState<number>(80);
  const [cloudCommitment, setCloudCommitment] = useState<CloudCommitment>('reserved_1yr');
  const [hoveredMonth, setHoveredMonth] = useState<number>(24);

  // Compute installed CapEx & monthly OpEx for On-Premise H100 SXM5 Cluster
  const onPremModel = useMemo(() => {
    // Installed cost per H100 SXM5 (DGX/HGX share + NDR 400Gbps InfiniBand fabric + NVMe storage)
    const capexPerGpuUSD = 38500;
    const totalCapexUSD = gpuCount * capexPerGpuUSD;
    const salvageFloorUSD = totalCapexUSD * 0.15; // 15% residual hardware value at end of schedule

    // Power (1.05kW avg under load * 1.35 PUE * $0.14/kWh) + Colo Rack + Ops Maintenance
    const hoursPerMonth = 730;
    const activePowerKWh = gpuCount * 1.05 * 1.35 * hoursPerMonth * (0.35 + 0.65 * (utilizationPct / 100));
    const powerCostPerMonth = activePowerKWh * 0.14;
    const coloAndOpsPerMonth = Math.ceil(gpuCount / 8) * 1850 + 1600;
    const monthlyOpexUSD = Math.round(powerCostPerMonth + coloAndOpsPerMonth);

    return {
      capexPerGpuUSD,
      totalCapexUSD,
      salvageFloorUSD,
      monthlyOpexUSD,
    };
  }, [gpuCount, utilizationPct]);

  // Generate month-by-month TCO & hardware depreciation curves
  const monthlySeries = useMemo<MonthlyTcoPoint[]>(() => {
    const hoursPerMonth = 730 * (utilizationPct / 100);
    const points: MonthlyTcoPoint[] = [];

    for (let m = 0; m <= depreciationMonths; m++) {
      // Book value depreciation from totalCapexUSD down to salvageFloorUSD
      let bookValue = onPremModel.totalCapexUSD;
      if (m > 0) {
        if (depreciationMethod === 'straight_line') {
          const totalDepreciable = onPremModel.totalCapexUSD - onPremModel.salvageFloorUSD;
          bookValue = Math.max(
            onPremModel.salvageFloorUSD,
            onPremModel.totalCapexUSD - (totalDepreciable * m) / depreciationMonths
          );
        } else {
          // Double-declining balance capped at salvage floor
          const annualRate = 2 / Math.max(1, depreciationMonths / 12);
          const monthlyRate = annualRate / 12;
          bookValue = Math.max(
            onPremModel.salvageFloorUSD,
            onPremModel.totalCapexUSD * Math.pow(1 - monthlyRate, m)
          );
        }
      }

      const onPremCashTco = onPremModel.totalCapexUSD + onPremModel.monthlyOpexUSD * m;
      const onPremNetEconomicTco = onPremCashTco - bookValue;

      const awsTco = gpuCount * CLOUD_H100_HOURLY_PER_GPU.aws[cloudCommitment] * hoursPerMonth * m;
      const gcpTco = gpuCount * CLOUD_H100_HOURLY_PER_GPU.gcp[cloudCommitment] * hoursPerMonth * m;
      const ociTco = gpuCount * CLOUD_H100_HOURLY_PER_GPU.oci[cloudCommitment] * hoursPerMonth * m;
      const lambdaTco = gpuCount * CLOUD_H100_HOURLY_PER_GPU.lambda[cloudCommitment] * hoursPerMonth * m;

      points.push({
        month: m,
        onPremCashTco: Math.round(onPremCashTco),
        onPremNetEconomicTco: Math.round(onPremNetEconomicTco),
        hardwareBookValue: Math.round(bookValue),
        awsTco: Math.round(awsTco),
        gcpTco: Math.round(gcpTco),
        ociTco: Math.round(ociTco),
        lambdaTco: Math.round(lambdaTco),
      });
    }

    return points;
  }, [cloudCommitment, depreciationMethod, depreciationMonths, gpuCount, onPremModel, utilizationPct]);

  // Calculate Break-Even Month vs GCP A3 Mega and AWS P5
  const breakEven = useMemo(() => {
    const vsGcpCash = monthlySeries.find((p) => p.month > 0 && p.onPremCashTco <= p.gcpTco);
    const vsAwsCash = monthlySeries.find((p) => p.month > 0 && p.onPremCashTco <= p.awsTco);
    const vsLambdaCash = monthlySeries.find((p) => p.month > 0 && p.onPremCashTco <= p.lambdaTco);
    const finalPoint = monthlySeries[monthlySeries.length - 1];
    return {
      gcpMonth: vsGcpCash ? vsGcpCash.month : null,
      awsMonth: vsAwsCash ? vsAwsCash.month : null,
      lambdaMonth: vsLambdaCash ? vsLambdaCash.month : null,
      endOnPremCash: finalPoint?.onPremCashTco || 0,
      endOnPremNet: finalPoint?.onPremNetEconomicTco || 0,
      endGcp: finalPoint?.gcpTco || 0,
    };
  }, [monthlySeries]);

  const clampedHoveredMonth = Math.min(hoveredMonth, depreciationMonths);
  const inspectedPoint =
    monthlySeries.find((p) => p.month === clampedHoveredMonth) ||
    monthlySeries[monthlySeries.length - 1];

  // D3 Multi-Line TCO & Depreciation Render
  useEffect(() => {
    if (!svgRef.current || monthlySeries.length === 0) return;

    const width = 900;
    const height = 380;
    const margin = { top: 28, right: 32, bottom: 48, left: 78 };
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
      .domain([0, depreciationMonths])
      .range([0, innerW]);

    const maxCost =
      d3.max(monthlySeries, (d) =>
        Math.max(d.onPremCashTco, d.awsTco, d.gcpTco, d.ociTco, d.lambdaTco)
      ) || 1_000_000;

    const yScale = d3
      .scaleLinear()
      .domain([0, maxCost * 1.08])
      .nice()
      .range([innerH, 0]);

    // Gridlines
    g.append('g')
      .attr('stroke', '#1e293b')
      .attr('stroke-dasharray', '3,3')
      .call(
        d3
          .axisLeft(yScale)
          .ticks(6)
          .tickSize(-innerW)
          .tickFormat(() => '')
      )
      .call((s) => s.select('.domain').remove());

    // Helper for drawing curves
    const drawSeries = (
      accessor: (d: MonthlyTcoPoint) => number,
      stroke: string,
      strokeWidth: number,
      dashed: string | null = null
    ) => {
      const lineGen = d3
        .line<MonthlyTcoPoint>()
        .x((d) => xScale(d.month))
        .y((d) => yScale(accessor(d)))
        .curve(d3.curveMonotoneX);

      const path = g
        .append('path')
        .datum(monthlySeries)
        .attr('fill', 'none')
        .attr('stroke', stroke)
        .attr('stroke-width', strokeWidth)
        .attr('d', lineGen);

      if (dashed) {
        path.attr('stroke-dasharray', dashed);
      }
    };

    // Hardware residual value shaded area
    const bookArea = d3
      .area<MonthlyTcoPoint>()
      .x((d) => xScale(d.month))
      .y0(innerH)
      .y1((d) => yScale(d.hardwareBookValue))
      .curve(d3.curveMonotoneX);

    g.append('path')
      .datum(monthlySeries)
      .attr('fill', '#10b981')
      .attr('fill-opacity', 0.08)
      .attr('d', bookArea);

    // Curves: Cloud providers + On-Prem Cash TCO + On-Prem Net Economic TCO + Hardware Book Value
    drawSeries((d) => d.awsTco, CLOUD_H100_HOURLY_PER_GPU.aws.color, 2.1);
    drawSeries((d) => d.gcpTco, CLOUD_H100_HOURLY_PER_GPU.gcp.color, 2.1);
    drawSeries((d) => d.ociTco, CLOUD_H100_HOURLY_PER_GPU.oci.color, 1.9);
    drawSeries((d) => d.lambdaTco, CLOUD_H100_HOURLY_PER_GPU.lambda.color, 1.9);
    drawSeries((d) => d.hardwareBookValue, '#34d399', 1.6, '4,3');
    drawSeries((d) => d.onPremNetEconomicTco, '#fbbf24', 2.4, '6,3');
    drawSeries((d) => d.onPremCashTco, '#10b981', 3.0);

    // Break-even marker vs GCP if within timeline
    if (breakEven.gcpMonth !== null) {
      const bePoint = monthlySeries.find((p) => p.month === breakEven.gcpMonth);
      if (bePoint) {
        const bx = xScale(bePoint.month);
        const by = yScale(bePoint.onPremCashTco);
        g.append('circle')
          .attr('cx', bx)
          .attr('cy', by)
          .attr('r', 5.5)
          .attr('fill', '#fbbf24')
          .attr('stroke', '#020617')
          .attr('stroke-width', 2);

        g.append('text')
          .attr('x', Math.min(innerW - 70, Math.max(60, bx)))
          .attr('y', Math.max(14, by - 12))
          .attr('text-anchor', 'middle')
          .attr('fill', '#fbbf24')
          .attr('font-size', '10px')
          .attr('font-weight', '700')
          .attr('font-family', 'JetBrains Mono, monospace')
          .text(
            isKm
              ? `ចំណុចរួចដើម @ ខែទី ${bePoint.month}`
              : `Break-even vs GCP @ Mo ${bePoint.month}`
          );
      }
    }

    // Axes
    const xTickStep = depreciationMonths <= 24 ? 3 : 6;
    const xTicks = d3.range(0, depreciationMonths + 1, xTickStep);
    if (xTicks[xTicks.length - 1] !== depreciationMonths) {
      xTicks.push(depreciationMonths);
    }

    g.append('g')
      .attr('transform', `translate(0,${innerH})`)
      .call(
        d3
          .axisBottom(xScale)
          .tickValues(xTicks)
          .tickFormat((m) => `${m}m`)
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
      .call(
        d3
          .axisLeft(yScale)
          .ticks(6)
          .tickFormat((val) => {
            const num = Number(val);
            if (num >= 1_000_000) return `$${(num / 1_000_000).toFixed(1)}M`;
            if (num >= 1000) return `$${Math.round(num / 1000)}k`;
            return `$${num}`;
          })
      )
      .call((s) => s.select('.domain').attr('stroke', '#475569'))
      .call((s) =>
        s
          .selectAll('text')
          .attr('fill', '#94a3b8')
          .attr('font-size', '11px')
          .attr('font-family', 'JetBrains Mono, monospace')
      );

    // Axis Label
    g.append('text')
      .attr('x', innerW / 2)
      .attr('y', innerH + 38)
      .attr('text-anchor', 'middle')
      .attr('fill', '#94a3b8')
      .attr('font-size', '11px')
      .attr('font-family', isKm ? 'Kantumruy Pro, sans-serif' : 'JetBrains Mono, monospace')
      .text(
        isKm
          ? `រយៈពេលប្រើប្រាស់ និងរំលស់ផ្នែករឹង (០ – ${depreciationMonths} ខែ)`
          : `Hardware Depreciation & Cumulative Ownership Timeline (0 – ${depreciationMonths} Months)`
      );

    // Active hovered month vertical crosshair & highlight dots
    if (inspectedPoint) {
      const hx = xScale(inspectedPoint.month);
      g.append('line')
        .attr('x1', hx)
        .attr('x2', hx)
        .attr('y1', 0)
        .attr('y2', innerH)
        .attr('stroke', '#e2e8f0')
        .attr('stroke-width', 1.2)
        .attr('stroke-opacity', 0.55);

      const dotSpecs: Array<{ val: number; color: string }> = [
        { val: inspectedPoint.onPremCashTco, color: '#10b981' },
        { val: inspectedPoint.onPremNetEconomicTco, color: '#fbbf24' },
        { val: inspectedPoint.awsTco, color: CLOUD_H100_HOURLY_PER_GPU.aws.color },
        { val: inspectedPoint.gcpTco, color: CLOUD_H100_HOURLY_PER_GPU.gcp.color },
        { val: inspectedPoint.lambdaTco, color: CLOUD_H100_HOURLY_PER_GPU.lambda.color },
      ];

      dotSpecs.forEach((dot) => {
        g.append('circle')
          .attr('cx', hx)
          .attr('cy', yScale(dot.val))
          .attr('r', 4.5)
          .attr('fill', dot.color)
          .attr('stroke', '#020617')
          .attr('stroke-width', 1.5);
      });
    }

    // Interactive Mouse Overlay for Scrubbing Months
    g.append('rect')
      .attr('width', innerW)
      .attr('height', innerH)
      .attr('fill', 'transparent')
      .style('cursor', 'ew-resize')
      .on('mousemove', (event) => {
        const [mx] = d3.pointer(event);
        const m = Math.round(xScale.invert(mx));
        const clamped = Math.max(0, Math.min(depreciationMonths, m));
        setHoveredMonth(clamped);
      })
      .on('click', (event) => {
        const [mx] = d3.pointer(event);
        const m = Math.round(xScale.invert(mx));
        const clamped = Math.max(0, Math.min(depreciationMonths, m));
        setHoveredMonth(clamped);
      });
  }, [breakEven.gcpMonth, depreciationMonths, inspectedPoint, isKm, monthlySeries]);

  const formatUsd = (val: number) => {
    if (val >= 1_000_000) return `$${(val / 1_000_000).toFixed(2)}M`;
    return `$${val.toLocaleString()}`;
  };

  return (
    <section className="p-5 sm:p-6 rounded-2xl border border-slate-800 bg-slate-900/50 space-y-5">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-b border-slate-800 pb-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2 text-xs font-semibold text-amber-400 font-mono">
            <DollarSign className="w-4 h-4 shrink-0" />
            <span>
              {tr('Compute Cost Analyzer (D3)', 'កម្មវិធីវិភាគថ្លៃដើម TCO (D3)')}
            </span>
          </div>
          <h3 className={`text-lg font-bold text-white ${isKm ? 'font-khmer' : ''}`}>
            {tr(
              'On-Premise H100 Cluster TCO vs. Major Cloud Providers & Depreciation Timeline',
              'ការប្រៀបធៀប TCO ចង្កោម H100 ផ្ទាល់ខ្លួន ធៀបនឹងពពកធំៗ និងតារាងរំលស់ផ្នែករឹង'
            )}
          </h3>
          <p className={`text-xs text-slate-400 max-w-3xl ${isKm ? 'font-khmer' : ''}`}>
            {tr(
              'Models installed H100 SXM5 CapEx + InfiniBand fabric, PUE power/colocation OpEx, and hardware depreciation residual value against AWS, GCP, OCI, and specialized cloud rentals.',
              'គណនាថ្លៃដើមទិញម៉ាស៊ីន H100 SXM5 + បណ្តាញ InfiniBand ថ្លៃភ្លើង/ជួល Rack និងតម្លៃរំលស់ផ្នែករឹង ធៀបនឹងការជួល AWS, GCP, OCI និងពពកឯកទេស។'
            )}
          </p>
        </div>

        {/* Break-even Summary Badge */}
        <div className="p-3.5 rounded-xl bg-slate-950 border border-slate-800 shrink-0 space-y-1">
          <div className="flex items-center gap-1.5 text-[11px] font-mono text-slate-400">
            <CalendarClock className="w-3.5 h-3.5 text-amber-400 shrink-0" />
            <span>{tr('Cash Break-Even vs GCP A3', 'ចំណុចរួចដើមធៀបនឹង GCP A3')}</span>
          </div>
          <div className="text-lg font-bold font-mono tabular-nums text-emerald-400">
            {breakEven.gcpMonth !== null
              ? tr(`Month ${breakEven.gcpMonth}`, `ខែទី ${breakEven.gcpMonth}`)
              : tr(`> ${depreciationMonths} mos`, `> ${depreciationMonths} ខែ`)}
          </div>
        </div>
      </div>

      {/* Controls Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4 p-4 rounded-xl bg-slate-950/70 border border-slate-800">
        {/* Cluster GPU Count */}
        <div className="space-y-2">
          <div className="flex items-center gap-1.5 text-xs font-medium text-slate-300">
            <Server className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
            <span className={isKm ? 'font-khmer' : ''}>
              {tr('H100 Cluster Scale:', 'ទំហំចង្កោម H100៖')}
            </span>
          </div>
          <div className="grid grid-cols-4 gap-1.5">
            {CLUSTER_GPU_COUNTS.map((cnt) => (
              <button
                key={cnt}
                type="button"
                onClick={() => setGpuCount(cnt)}
                className={`py-1.5 rounded-lg text-xs font-mono transition-colors ${
                  gpuCount === cnt
                    ? 'bg-emerald-400 text-slate-950 font-bold'
                    : 'bg-slate-900 border border-slate-800 text-slate-300 hover:text-white'
                }`}
              >
                {cnt}×
              </button>
            ))}
          </div>
          <div className="text-[10px] font-mono text-slate-500 tabular-nums">
            CapEx: {formatUsd(onPremModel.totalCapexUSD)} · OpEx: {formatUsd(onPremModel.monthlyOpexUSD)}/mo
          </div>
        </div>

        {/* Interactive Hardware Depreciation Timeline Slider */}
        <div className="space-y-2">
          <div className="flex items-center justify-between text-xs">
            <span className={`text-slate-300 font-medium ${isKm ? 'font-khmer' : ''}`}>
              {tr('Depreciation Timeline:', 'រយៈពេលរំលស់ផ្នែករឹង៖')}
            </span>
            <span className="font-mono font-bold text-amber-400 tabular-nums">
              {depreciationMonths} {tr('mos', 'ខែ')}
            </span>
          </div>
          <input
            type="range"
            min={12}
            max={60}
            step={6}
            value={depreciationMonths}
            onChange={(e) => setDepreciationMonths(Number(e.target.value))}
            className="w-full accent-amber-400 cursor-pointer"
          />
          <div className="flex justify-between text-[10px] font-mono text-slate-500">
            <span>12m (1y)</span>
            <span>36m (3y)</span>
            <span>60m (5y)</span>
          </div>
        </div>

        {/* Utilization Slider */}
        <div className="space-y-2">
          <div className="flex items-center justify-between text-xs">
            <span className={`text-slate-300 font-medium ${isKm ? 'font-khmer' : ''}`}>
              {tr('Cluster Utilization:', 'អត្រាប្រើប្រាស់ចង្កោម៖')}
            </span>
            <span className="font-mono font-bold text-cyan-400 tabular-nums">
              {utilizationPct}%
            </span>
          </div>
          <input
            type="range"
            min={40}
            max={95}
            step={5}
            value={utilizationPct}
            onChange={(e) => setUtilizationPct(Number(e.target.value))}
            className="w-full accent-cyan-400 cursor-pointer"
          />
          <div className="flex justify-between text-[10px] font-mono text-slate-500">
            <span>40%</span>
            <span>70%</span>
            <span>95%</span>
          </div>
        </div>

        {/* Cloud Pricing & Depreciation Schedule */}
        <div className="space-y-2">
          <div className="flex items-center gap-1.5 text-xs font-medium text-slate-300">
            <Sliders className="w-3.5 h-3.5 text-sky-400 shrink-0" />
            <span className={isKm ? 'font-khmer' : ''}>
              {tr('Cloud Tier & Depreciation:', 'តម្លៃពពក និងវិធីរំលស់៖')}
            </span>
          </div>
          <div className="grid grid-cols-3 gap-1">
            {(
              [
                { id: 'on_demand', label: tr('On-Demand', 'តាមតម្រូវការ') },
                { id: 'reserved_1yr', label: tr('1Y Resv', 'កក់ ១ ឆ្នាំ') },
                { id: 'spot', label: tr('Spot', 'Spot') },
              ] as const
            ).map((tier) => (
              <button
                key={tier.id}
                type="button"
                onClick={() => setCloudCommitment(tier.id)}
                className={`py-1 px-1.5 rounded text-[11px] font-mono transition-colors ${
                  cloudCommitment === tier.id
                    ? 'bg-sky-400 text-slate-950 font-bold'
                    : 'bg-slate-900 border border-slate-800 text-slate-300 hover:text-white'
                }`}
              >
                {tier.label}
              </button>
            ))}
          </div>
          <div className="grid grid-cols-2 gap-1">
            <button
              type="button"
              onClick={() => setDepreciationMethod('straight_line')}
              className={`py-1 px-2 rounded text-[10px] font-mono transition-colors ${
                depreciationMethod === 'straight_line'
                  ? 'bg-slate-800 text-emerald-300 border border-emerald-500/50'
                  : 'bg-slate-900 text-slate-400 border border-slate-800'
              }`}
            >
              {tr('Straight-Line', 'រំលស់ស្មើ')}
            </button>
            <button
              type="button"
              onClick={() => setDepreciationMethod('double_declining')}
              className={`py-1 px-2 rounded text-[10px] font-mono transition-colors ${
                depreciationMethod === 'double_declining'
                  ? 'bg-slate-800 text-amber-300 border border-amber-500/50'
                  : 'bg-slate-900 text-slate-400 border border-slate-800'
              }`}
            >
              {tr('Double-Declining', 'រំលស់ថយចុះទ្វេ')}
            </button>
          </div>
        </div>
      </div>

      {/* D3 Cumulative TCO & Depreciation SVG */}
      <div className="rounded-xl border border-slate-800 bg-slate-950 p-3 overflow-x-auto">
        <svg
          ref={svgRef}
          className="w-full h-auto min-w-[640px]"
          aria-label={tr(
            'D3 Total Cost of Ownership comparison between On-Premise H100 cluster and cloud providers',
            'ក្រាហ្វ D3 ប្រៀបធៀប TCO រវាងចង្កោម H100 ផ្ទាល់ខ្លួន និងក្រុមហ៊ុនពពក'
          )}
        />
        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 px-2 border-t border-slate-800/80 text-[11px] font-mono text-slate-400">
          <div className="flex flex-wrap items-center gap-3">
            <span className="text-emerald-400">{tr('— On-Prem Cash TCO', '— ចំណាយសាច់ប្រាក់ផ្ទាល់ខ្លួន')}</span>
            <span className="text-amber-300">{tr('-- Net Economic TCO (less Book Value)', '-- TCO សេដ្ឋកិច្ចសុទ្ធ')}</span>
            <span className="text-emerald-300/80">{tr('-- Residual Hardware Value', '-- តម្លៃផ្នែករឹងនៅសល់')}</span>
            <span className="text-orange-400">AWS P5</span>
            <span className="text-sky-400">GCP A3</span>
            <span className="text-purple-400">OCI</span>
            <span className="text-pink-400">{tr('Specialized Cloud', 'ពពកឯកទេស')}</span>
          </div>
          <span className="text-slate-500">
            {tr('Move pointer along chart to inspect month', 'រំកិលទស្សន៍ទ្រនិចលើក្រាហ្វដើម្បីមើលតាមខែ')}
          </span>
        </div>
      </div>

      {/* Interactive Month Scrubbing Snapshot */}
      <div className="space-y-3">
        <div className="flex items-center justify-between text-xs font-mono">
          <div className="flex items-center gap-2 text-slate-300">
            <TrendingDown className="w-4 h-4 text-amber-400" />
            <span>
              {tr(
                `TCO & Depreciation Snapshot at Month ${inspectedPoint.month} (${gpuCount}× H100 @ ${utilizationPct}% util)`,
                `សង្ខេប TCO និងរំលស់នៅខែទី ${inspectedPoint.month} (${gpuCount}× H100 @ ${utilizationPct}%)`
              )}
            </span>
          </div>
          <span className="text-slate-400 tabular-nums">
            {tr('Residual Hardware Book Value:', 'តម្លៃបញ្ជីផ្នែករឹងនៅសល់៖')}{' '}
            <strong className="text-emerald-300">{formatUsd(inspectedPoint.hardwareBookValue)}</strong>
          </span>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
          <div className="p-3 rounded-xl bg-slate-950 border border-emerald-500/40 space-y-1">
            <div className="text-[10px] font-mono text-emerald-300">{tr('On-Prem Cash TCO', 'សាច់ប្រាក់ផ្ទាល់ខ្លួន')}</div>
            <div className="text-sm font-bold font-mono tabular-nums text-white">
              {formatUsd(inspectedPoint.onPremCashTco)}
            </div>
          </div>

          <div className="p-3 rounded-xl bg-slate-950 border border-amber-500/40 space-y-1">
            <div className="text-[10px] font-mono text-amber-300">{tr('Net Economic TCO', 'TCO សេដ្ឋកិច្ចសុទ្ធ')}</div>
            <div className="text-sm font-bold font-mono tabular-nums text-white">
              {formatUsd(inspectedPoint.onPremNetEconomicTco)}
            </div>
          </div>

          <div className="p-3 rounded-xl bg-slate-950 border border-slate-800 space-y-1">
            <div className="text-[10px] font-mono text-orange-300">AWS EC2 P5</div>
            <div className="text-sm font-bold font-mono tabular-nums text-white">
              {formatUsd(inspectedPoint.awsTco)}
            </div>
          </div>

          <div className="p-3 rounded-xl bg-slate-950 border border-slate-800 space-y-1">
            <div className="text-[10px] font-mono text-sky-300">GCP A3 Mega</div>
            <div className="text-sm font-bold font-mono tabular-nums text-white">
              {formatUsd(inspectedPoint.gcpTco)}
            </div>
          </div>

          <div className="p-3 rounded-xl bg-slate-950 border border-slate-800 space-y-1">
            <div className="text-[10px] font-mono text-purple-300">Oracle OCI BM</div>
            <div className="text-sm font-bold font-mono tabular-nums text-white">
              {formatUsd(inspectedPoint.ociTco)}
            </div>
          </div>

          <div className="p-3 rounded-xl bg-slate-950 border border-slate-800 space-y-1">
            <div className="text-[10px] font-mono text-pink-300">{tr('Specialized Cloud', 'ពពកឯកទេស')}</div>
            <div className="text-sm font-bold font-mono tabular-nums text-white">
              {formatUsd(inspectedPoint.lambdaTco)}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
};
