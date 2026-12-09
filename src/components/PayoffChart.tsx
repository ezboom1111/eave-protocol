"use client";

import React from "react";
import { Side, calcMaturityRate, HAEUNDAE_COHORT } from "@/lib/eave-math";

interface PayoffChartProps {
  side: Side;
  clearingK: number;
  houseReturn: number;
}

export function PayoffChart({ side, clearingK, houseReturn }: PayoffChartProps) {
  const W = 640;
  const H = 235;
  const padL = 50;
  const padR = 76;
  const padT = 26;
  const padB = 30;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const xMin = -14;
  const xMax = 15;
  const yMin = 0;
  const yMax = 7.4;

  const sx = (x: number) => padL + ((x - xMin) / (xMax - xMin)) * plotW;
  const sy = (y: number) => padT + plotH - ((y - yMin) / (yMax - yMin)) * plotH;

  const activeColor = side === "up" ? "#10E5A0" : "#5B9BFF";
  const activeText = side === "up" ? "#70FFC0" : "#AAC7FF";
  const otherColor = side === "up" ? "#5B9BFF" : "#10E5A0";
  const gradId = side === "up" ? "eavePayoffGradUp" : "eavePayoffGradDown";

  const activePts: string[] = [];
  const otherPts: string[] = [];
  const areaPts: string[] = [];

  for (let x = xMin; x <= xMax + 0.001; x += 0.25) {
    const yAct = calcMaturityRate(side, x, clearingK);
    const yOth = calcMaturityRate(side === "up" ? "down" : "up", x, clearingK);
    activePts.push(`${sx(x).toFixed(1)},${sy(yAct).toFixed(1)}`);
    otherPts.push(`${sx(x).toFixed(1)},${sy(yOth).toFixed(1)}`);
    areaPts.push(`${sx(x).toFixed(1)},${sy(yAct).toFixed(1)}`);
  }

  const areaPath = `M ${sx(xMin).toFixed(1)},${sy(0).toFixed(1)} L ${areaPts.join(" L ")} L ${sx(xMax).toFixed(1)},${sy(0).toFixed(1)} Z`;

  const clampedX = Math.max(xMin, Math.min(xMax, houseReturn));
  const curRate = calcMaturityRate(side, houseReturn, clearingK);
  const curX = sx(clampedX);
  const curY = sy(curRate);
  const kX = sx(clearingK);
  const bankY = sy(HAEUNDAE_COHORT.bankAfterTaxRate);

  const gridYs = [0, 3.375, 6.75];
  const gridXs = [-14, -5, 0, 5, 10, 15];

  return (
    <div className="w-full">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <span className="text-[12.5px] font-medium text-[#94A3B8]">
          만기 수익 구조 (Payoff Curve · 정산 밴드 ±10%p)
        </span>
        <div className="flex items-center gap-3 text-[11.5px] font-medium">
          <span className="inline-flex items-center gap-1.5" style={{ color: activeText }}>
            <span className="h-2 w-2 rounded-full" style={{ backgroundColor: activeColor }} />
            {side === "up" ? "▲ 오름 쪽 (선택)" : "▼ 내림 쪽 (선택)"}
          </span>
          <span className="inline-flex items-center gap-1.5 text-[#64748B]">
            <span className="h-0.5 w-3 border-t border-dashed border-[#64748B]" />
            예금 세후 3.07%
          </span>
        </div>
      </div>

      <svg viewBox={`0 0 ${W} ${H}`} className="h-[220px] w-full select-none overflow-visible">
        <defs>
          <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={activeColor} stopOpacity="0.26" />
            <stop offset="100%" stopColor={activeColor} stopOpacity="0.0" />
          </linearGradient>
          <filter id="payoffGlowDot" x="-50%" y="-50%" width="200%" height="200%">
            <feGaussianBlur stdDeviation="4" result="coloredBlur" />
            <feMerge>
              <feMergeNode in="coloredBlur" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
        </defs>

        {/* Horizontal grid */}
        {gridYs.map((y) => (
          <g key={y}>
            <line
              x1={padL}
              y1={sy(y)}
              x2={W - padR}
              y2={sy(y)}
              stroke={y === 0 ? "rgba(255,255,255,0.14)" : "rgba(255,255,255,0.06)"}
              strokeDasharray={y === 0 ? undefined : "3 4"}
              strokeWidth="1"
            />
            <text
              x={padL - 10}
              y={sy(y) + 4}
              textAnchor="end"
              fontSize="10.5"
              fill="#64748B"
              fontFamily="JetBrains Mono, monospace"
            >
              {y.toFixed(2)}%
            </text>
          </g>
        ))}

        {/* X-axis ticks */}
        {gridXs.map((x) => (
          <text
            key={x}
            x={sx(x)}
            y={H - 8}
            textAnchor="middle"
            fontSize="10.5"
            fill="#64748B"
            fontFamily="JetBrains Mono, monospace"
          >
            {x > 0 ? `+${x}%` : `${x}%`}
          </text>
        ))}

        {/* Bank deposit horizontal reference line */}
        <line
          x1={padL}
          y1={bankY}
          x2={W - padR}
          y2={bankY}
          stroke="rgba(148,163,184,0.35)"
          strokeDasharray="4 4"
          strokeWidth="1.1"
        />
        <g transform={`translate(${W - padR + 8}, ${bankY - 10})`}>
          <rect
            width="66"
            height="20"
            rx="10"
            fill="#121722"
            stroke="rgba(255,255,255,0.1)"
            strokeWidth="1"
          />
          <text
            x="33"
            y="13.5"
            textAnchor="middle"
            fontSize="9.5"
            fontWeight="600"
            fill="#94A3B8"
            fontFamily="JetBrains Mono, monospace"
          >
            예금 3.07%
          </text>
        </g>

        {/* Vertical clearing baseline K* */}
        <line
          x1={kX}
          y1={padT}
          x2={kX}
          y2={padT + plotH}
          stroke="rgba(16,229,160,0.4)"
          strokeDasharray="4 4"
          strokeWidth="1.2"
        />
        <text
          x={kX}
          y={padT - 8}
          textAnchor="middle"
          fontSize="10.5"
          fontWeight="600"
          fill="#70FFC0"
          fontFamily="JetBrains Mono, monospace"
        >
          K* {clearingK >= 0 ? "+" : ""}
          {clearingK.toFixed(1)}%
        </text>

        {/* Counterparty subtle curve */}
        <polyline
          fill="none"
          stroke={otherColor}
          strokeWidth="1.5"
          strokeOpacity="0.22"
          strokeDasharray="4 4"
          points={otherPts.join(" ")}
        />

        {/* Selected side area + crisp glowing line */}
        <path d={areaPath} fill={`url(#${gradId})`} />
        <polyline
          fill="none"
          stroke={activeColor}
          strokeWidth="2.6"
          strokeLinecap="round"
          strokeLinejoin="round"
          points={activePts.join(" ")}
        />

        {/* Active vertical guide & glowing dot */}
        <line
          x1={curX}
          y1={curY}
          x2={curX}
          y2={sy(0)}
          stroke={activeColor}
          strokeOpacity="0.35"
          strokeDasharray="2 3"
          strokeWidth="1.2"
        />
        <circle cx={curX} cy={curY} r="11" fill={activeColor} fillOpacity="0.18" />
        <circle
          cx={curX}
          cy={curY}
          r="5"
          fill={activeColor}
          stroke="#06080D"
          strokeWidth="2.2"
          filter="url(#payoffGlowDot)"
        />

        {/* Floating current rate badge */}
        <g
          transform={`translate(${Math.min(Math.max(curX - 42, padL), W - padR - 86)}, ${Math.max(
            padT + 2,
            curY - 32
          )})`}
        >
          <rect
            width="84"
            height="22"
            rx="11"
            fill="#0C1018"
            stroke={activeColor}
            strokeOpacity="0.55"
            strokeWidth="1"
          />
          <text
            x="42"
            y="14.5"
            textAnchor="middle"
            fontSize="10.5"
            fontWeight="700"
            fill={activeText}
            fontFamily="JetBrains Mono, monospace"
          >
            연 {curRate.toFixed(2)}%
          </text>
        </g>
      </svg>
    </div>
  );
}
