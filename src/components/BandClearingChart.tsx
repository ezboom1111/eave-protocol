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
  const height = 225;
  const padL = 54;
  const padR = 24;
  const padT = 26;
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
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="font-mono text-[11px] font-bold uppercase tracking-[0.07em] text-[#8B95A1]">
            ELASTIC CLEARING CURVE · BAND {bandMinPct >= 0 ? "+" : ""}{bandMinPct.toFixed(1)}% ~ {bandMaxPct >= 0 ? "+" : ""}{bandMaxPct.toFixed(1)}%
          </span>
        </div>
        <div className="flex items-center gap-3 text-[11px] font-semibold">
          <span className="flex items-center gap-1 text-[#F04452]">
            <span className="h-2 w-2 rounded-full bg-[#F04452]" /> 오름 수요
          </span>
          <span className="flex items-center gap-1 text-[#3182F6]">
            <span className="h-2 w-2 rounded-full bg-[#3182F6]" /> 내림 수요
          </span>
          <span className="flex items-center gap-1 text-[#03B26C]">
            <span className="h-2 w-2 rounded-sm bg-[#03B26C]/40 border border-[#03B26C]" /> 1:1 매칭량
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
          <linearGradient id="matchedFill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#03B26C" stopOpacity="0.24" />
            <stop offset="100%" stopColor="#03B26C" stopOpacity="0.03" />
          </linearGradient>
        </defs>

        {ticksY.map((v) => (
          <g key={v}>
            <line
              x1={padL}
              y1={yOf(v)}
              x2={width - padR}
              y2={yOf(v)}
              stroke={v === 0 ? "#D1D6DB" : "#E5E8EB"}
              strokeDasharray={v === 0 ? undefined : "4 4"}
              strokeWidth={1}
            />
            <text
              x={padL - 8}
              y={yOf(v) + 4}
              textAnchor="end"
              className="fill-[#8B95A1] font-mono text-[10px]"
            >
              {(v / 10000).toFixed(1)}억
            </text>
          </g>
        ))}

        {/* Matched 1:1 area */}
        <path d={matchedArea} fill="url(#matchedFill)" />

        {/* Demand curves */}
        <polyline
          fill="none"
          stroke="#F04452"
          strokeWidth={2.4}
          strokeLinejoin="round"
          points={upPoints}
        />
        <polyline
          fill="none"
          stroke="#3182F6"
          strokeWidth={2.4}
          strokeLinejoin="round"
          points={downPoints}
        />

        {/* Optimal Clearing K* vertical marker */}
        <line
          x1={kX}
          y1={padT - 4}
          x2={kX}
          y2={height - padB}
          stroke="#191F28"
          strokeWidth={1.6}
          strokeDasharray="3 3"
        />
        <circle cx={kX} cy={kY} r={5.5} fill="#03B26C" stroke="#FFFFFF" strokeWidth={2.5} />

        {/* Callout badge */}
        <g
          transform={`translate(${Math.min(Math.max(kX - 66, padL), width - padR - 134)}, ${Math.max(
            4,
            kY - 34
          )})`}
        >
          <rect width={134} height={24} rx={7} fill="#191F28" />
          <text
            x={67}
            y={15.5}
            textAnchor="middle"
            className="fill-white font-mono text-[10.5px] font-bold"
          >
            확정 K* {clearing.clearingKPct >= 0 ? "+" : ""}{clearing.clearingKPct.toFixed(1)}%
          </text>
        </g>

        {/* X axis ticks */}
        {ticksX.map((k) => (
          <text
            key={k}
            x={xOf(k)}
            y={height - 10}
            textAnchor="middle"
            className="fill-[#8B95A1] font-mono text-[10.5px]"
          >
            {k >= 0 ? "+" : ""}{k.toFixed(1)}%
          </text>
        ))}
      </svg>
    </div>
  );
}
