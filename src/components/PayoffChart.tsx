"use client";

import React from "react";
import { Side, calcMaturityRate, HAEUNDAE_COHORT } from "@/lib/eave-math";

interface PayoffChartProps {
  side: Side;
  clearingK: number;
  houseReturn: number;
}

export function PayoffChart({ side, clearingK, houseReturn }: PayoffChartProps) {
  const W = 620;
  const H = 210;
  const padL = 48;
  const padR = 72;
  const padT = 22;
  const padB = 30;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const xMin = -10;
  const xMax = 15;
  const yMin = 0;
  const yMax = 7.4;

  const sx = (x: number) => padL + ((x - xMin) / (xMax - xMin)) * plotW;
  const sy = (y: number) => padT + plotH - ((y - yMin) / (yMax - yMin)) * plotH;

  const activeColor = side === "up" ? "#F04452" : "#3182F6";
  const otherColor = side === "up" ? "#3182F6" : "#F04452";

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

  const curX = sx(houseReturn);
  const curY = sy(calcMaturityRate(side, houseReturn, clearingK));
  const curRate = calcMaturityRate(side, houseReturn, clearingK);
  const kX = sx(clearingK);
  const bankY = sy(HAEUNDAE_COHORT.bankAfterTaxRate);

  const gridYs = [0, 3.375, 6.75];
  const gridXs = [-10, -5, 0, 5, 10, 15];

  return (
    <div className="w-full rounded-[16px] border border-[#E5E8EB] bg-white p-4">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs">
        <span className="font-mono text-[11px] font-semibold uppercase tracking-[0.06em] text-[#8B95A1]">
          MATURITY YIELD CURVE · B = ±10%
        </span>
        <div className="flex items-center gap-3 text-[11px] font-medium text-[#4E5968]">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: activeColor }} />
            {side === "up" ? "▲ 오름 쪽 (선택)" : "▼ 내림 쪽 (선택)"}
          </span>
          <span className="inline-flex items-center gap-1.5 text-[#8B95A1]">
            <span className="h-0.5 w-3 border-t border-dashed border-[#8B95A1]" />
            예금 세후 3.07%
          </span>
        </div>
      </div>

      <svg viewBox={`0 0 ${W} ${H}`} className="h-[195px] w-full overflow-visible">
        <defs>
          <linearGradient id="eaveAreaGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={activeColor} stopOpacity="0.15" />
            <stop offset="100%" stopColor={activeColor} stopOpacity="0.0" />
          </linearGradient>
        </defs>

        {/* Horizontal dashed grid */}
        {gridYs.map((y) => (
          <g key={y}>
            <line
              x1={padL}
              y1={sy(y)}
              x2={W - padR}
              y2={sy(y)}
              stroke="#E5E8EB"
              strokeDasharray="3 4"
              strokeWidth="1"
            />
            <text
              x={padL - 8}
              y={sy(y) + 4}
              textAnchor="end"
              fontSize="11"
              fill="#8B95A1"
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
            fontSize="11"
            fill="#8B95A1"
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
          stroke="#8B95A1"
          strokeDasharray="5 4"
          strokeWidth="1.2"
        />
        <g transform={`translate(${W - padR + 6}, ${bankY - 10})`}>
          <rect width="62" height="20" rx="5" fill="#F2F4F6" stroke="#D1D6DB" strokeWidth="1" />
          <text
            x="31"
            y="13.5"
            textAnchor="middle"
            fontSize="10"
            fontWeight="600"
            fill="#4E5968"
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
          stroke="#191F28"
          strokeDasharray="2 3"
          strokeOpacity="0.35"
          strokeWidth="1.2"
        />
        <text
          x={kX}
          y={padT - 6}
          textAnchor="middle"
          fontSize="10.5"
          fontWeight="700"
          fill="#191F28"
          fontFamily="JetBrains Mono, monospace"
        >
          기준선 +{clearingK.toFixed(1)}%
        </text>

        {/* Counterparty subtle curve */}
        <polyline
          fill="none"
          stroke={otherColor}
          strokeWidth="1.5"
          strokeOpacity="0.22"
          points={otherPts.join(" ")}
        />

        {/* Selected side area + crisp line */}
        <path d={areaPath} fill="url(#eaveAreaGrad)" />
        <polyline
          fill="none"
          stroke={activeColor}
          strokeWidth="2.8"
          strokeLinecap="round"
          strokeLinejoin="round"
          points={activePts.join(" ")}
        />

        {/* Current slider marker */}
        <line
          x1={curX}
          y1={padT}
          x2={curX}
          y2={padT + plotH}
          stroke="#191F28"
          strokeOpacity="0.18"
          strokeWidth="1"
        />
        <circle cx={curX} cy={curY} r="6" fill={activeColor} stroke="#FFFFFF" strokeWidth="2.5" />

        {/* Ondo-style bordered mono callout tag */}
        <g transform={`translate(${Math.min(W - padR - 66, Math.max(padL + 4, curX - 33))}, ${Math.max(padT + 2, curY - 30)})`}>
          <rect width="66" height="22" rx="6" fill="#191F28" />
          <text
            x="33"
            y="14.5"
            textAnchor="middle"
            fontSize="11"
            fontWeight="700"
            fill="#FFFFFF"
            fontFamily="JetBrains Mono, monospace"
          >
            연 {curRate.toFixed(2)}%
          </text>
        </g>
      </svg>
    </div>
  );
}
