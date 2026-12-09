"use client";

import React from "react";
import type { ClearingSnapshot } from "@/lib/cohort-engine";

interface BandClearingChartProps {
  clearing: ClearingSnapshot;
  bandMinPct: number;
  bandMaxPct: number;
}

export default function BandClearingChart({
  clearing,
  bandMinPct,
  bandMaxPct,
}: BandClearingChartProps) {
  const width = 620;
  const height = 230;
  const padL = 52;
  const padR = 24;
  const padT = 30;
  const padB = 34;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const maxDemand = Math.max(
    5000,
    ...clearing.bandScan.map((d) => Math.max(d.upDemandKrw, d.downDemandKrw))
  );
  const yMax = Math.ceil(maxDemand / 5000) * 5000;

  const xOf = (k: number) =>
    padL + ((k - bandMinPct) / Math.max(0.1, bandMaxPct - bandMinPct)) * plotW;
  const yOf = (val: number) => padT + (1 - val / yMax) * plotH;

  const upPoints = clearing.bandScan
    .map((d) => `${xOf(d.kPct).toFixed(1)},${yOf(d.upDemandKrw).toFixed(1)}`)
    .join(" ");
  const downPoints = clearing.bandScan
    .map((d) => `${xOf(d.kPct).toFixed(1)},${yOf(d.downDemandKrw).toFixed(1)}`)
    .join(" ");
  const matchedArea = [
    `M ${xOf(bandMinPct).toFixed(1)},${yOf(0).toFixed(1)}`,
    ...clearing.bandScan.map(
      (d) => `L ${xOf(d.kPct).toFixed(1)},${yOf(d.matchedPerSideKrw).toFixed(1)}`
    ),
    `L ${xOf(bandMaxPct).toFixed(1)},${yOf(0).toFixed(1)}`,
    "Z",
  ].join(" ");

  const kX = xOf(clearing.clearingKPct);
  const kY = yOf(clearing.matchedPerSideKrw);

  const ticksX = Array.from({ length: 5 }, (_, i) =>
    Number((bandMinPct + ((bandMaxPct - bandMinPct) * i) / 4).toFixed(1))
  );
  const ticksY = [0, yMax / 2, yMax];

  return (
    <div className="w-full">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <span className="font-mono text-[11px] font-semibold uppercase tracking-[0.07em] text-[#84958A]">
          ELASTIC CLEARING CURVE · BAND {bandMinPct >= 0 ? "+" : ""}
          {bandMinPct.toFixed(1)}% ~ {bandMaxPct >= 0 ? "+" : ""}
          {bandMaxPct.toFixed(1)}%
        </span>
        <div className="flex items-center gap-4 text-[11.5px] font-medium">
          <span className="flex items-center gap-1.5 text-[#70FFC0]">
            <span className="h-2 w-2 rounded-full bg-[#10E5A0]" /> 오름 수요
          </span>
          <span className="flex items-center gap-1.5 text-[#AAC7FF]">
            <span className="h-2 w-2 rounded-full bg-[#5B9BFF]" /> 내림 수요
          </span>
          <span className="flex items-center gap-1.5 text-[#94A3B8]">
            <span className="h-2 w-2 rounded-sm border border-[#10E5A0]/70 bg-[#10E5A0]/25" /> 1:1 매칭
          </span>
        </div>
      </div>

      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="h-auto w-full select-none overflow-visible"
        role="img"
        aria-label="공모주 밴드 기준선별 오름·내림 수요 및 1:1 최대 매칭량 곡선"
      >
        <defs>
          <linearGradient id="matchedFillDark" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#10E5A0" stopOpacity="0.22" />
            <stop offset="100%" stopColor="#10E5A0" stopOpacity="0.01" />
          </linearGradient>
          <filter id="clearingGlow" x="-50%" y="-50%" width="200%" height="200%">
            <feGaussianBlur stdDeviation="3.5" result="blur" />
            <feMerge>
              <feMergeNode in="blur" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
        </defs>

        {ticksY.map((v) => (
          <g key={v}>
            <line
              x1={padL}
              y1={yOf(v)}
              x2={width - padR}
              y2={yOf(v)}
              stroke={v === 0 ? "rgba(255,255,255,0.14)" : "rgba(255,255,255,0.06)"}
              strokeDasharray={v === 0 ? undefined : "3 4"}
              strokeWidth={1}
            />
            <text
              x={padL - 10}
              y={yOf(v) + 4}
              textAnchor="end"
              className="fill-[#64748B] font-mono text-[10.5px]"
            >
              {(v / 10000).toFixed(1)}억
            </text>
          </g>
        ))}

        {/* Matched 1:1 area */}
        <path d={matchedArea} fill="url(#matchedFillDark)" />

        {/* Demand curves */}
        <polyline
          fill="none"
          stroke="#10E5A0"
          strokeWidth={2.3}
          strokeLinejoin="round"
          strokeLinecap="round"
          points={upPoints}
        />
        <polyline
          fill="none"
          stroke="#5B9BFF"
          strokeWidth={2.3}
          strokeLinejoin="round"
          strokeLinecap="round"
          points={downPoints}
        />

        {/* Optimal Clearing K* vertical marker */}
        <line
          x1={kX}
          y1={padT - 4}
          x2={kX}
          y2={height - padB}
          stroke="rgba(16,229,160,0.45)"
          strokeWidth={1.3}
          strokeDasharray="3 3"
        />
        <circle cx={kX} cy={kY} r={10} fill="rgba(16,229,160,0.18)" />
        <circle
          cx={kX}
          cy={kY}
          r={5}
          fill="#10E5A0"
          stroke="#06080D"
          strokeWidth={2.2}
          filter="url(#clearingGlow)"
        />

        {/* Callout badge */}
        <g
          transform={`translate(${Math.min(Math.max(kX - 66, padL), width - padR - 134)}, ${Math.max(
            2,
            kY - 36
          )})`}
        >
          <rect
            width={134}
            height={25}
            rx={12.5}
            fill="#0C1018"
            stroke="rgba(16,229,160,0.45)"
            strokeWidth={1}
          />
          <text
            x={67}
            y={16}
            textAnchor="middle"
            className="fill-[#70FFC0] font-mono text-[10.5px] font-semibold"
          >
            확정 K* {clearing.clearingKPct >= 0 ? "+" : ""}
            {clearing.clearingKPct.toFixed(1)}%
          </text>
        </g>

        {/* X axis ticks */}
        {ticksX.map((k) => (
          <text
            key={k}
            x={xOf(k)}
            y={height - 10}
            textAnchor="middle"
            className="fill-[#64748B] font-mono text-[10.5px]"
          >
            {k >= 0 ? "+" : ""}
            {k.toFixed(1)}%
          </text>
        ))}
      </svg>
    </div>
  );
}
