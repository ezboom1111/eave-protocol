"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Building2,
  CircleCheck,
  CircleX,
  House,
  LoaderCircle,
  ShieldAlert,
  ShieldCheck,
  Store,
} from "lucide-react";
import { formatKrwMan } from "@/lib/eave-math";
import {
  formatKPct,
  resolveBusanRegion,
  type BusanMarketSummary,
  type BusanOracleTier,
  type BusanRegionKey,
  type BusanTenor,
} from "./BusanDistrictMap";

/* =====================================================================
 * 오라클 표본 안전 게이트 규칙 & 공용 Export (기존 모듈 호환성 100% 유지)
 * ===================================================================== */

export type GateAssetType =
  | "APT_DISTRICT"
  | "RETAIL_CORRIDOR"
  | "OFFICE_HUB"
  | "SINGLE_SHOP"
  | "VILLA_LOCAL"
  | "OFFICETEL_LOCAL";

export const GATE_ASSET_LABEL: Record<GateAssetType, string> = {
  APT_DISTRICT: "구·권역 아파트 지수",
  RETAIL_CORRIDOR: "상권 단위 상가 공식 패널",
  OFFICE_HUB: "오피스 권역 공식 패널",
  SINGLE_SHOP: "개별 상가 1곳",
  VILLA_LOCAL: "소규모 빌라 단지",
  OFFICETEL_LOCAL: "국지 오피스텔 건물",
};

export interface GateSimRules {
  residentialMinSample: number;
  commercialPanelMinSample: number;
  absoluteMinSample: number;
  maxRevisionLagMonths: number;
  structurallyBlocked: GateAssetType[];
  approvedAssetTiers: Partial<Record<GateAssetType, BusanOracleTier>>;
}

export const LOCAL_ORACLE_GATE_RULES: GateSimRules = {
  residentialMinSample: 300,
  commercialPanelMinSample: 150,
  absoluteMinSample: 150,
  maxRevisionLagMonths: 6,
  structurallyBlocked: ["SINGLE_SHOP", "VILLA_LOCAL", "OFFICETEL_LOCAL"],
  approvedAssetTiers: { APT_DISTRICT: "TIER_1", RETAIL_CORRIDOR: "TIER_2", OFFICE_HUB: "TIER_2" },
};

export function minSampleForAsset(
  assetType: GateAssetType,
  rules: GateSimRules = LOCAL_ORACLE_GATE_RULES
): number {
  if (assetType === "RETAIL_CORRIDOR" || assetType === "OFFICE_HUB")
    return rules.commercialPanelMinSample;
  if (assetType === "SINGLE_SHOP") return rules.absoluteMinSample;
  return rules.residentialMinSample;
}

export interface GateSimInput {
  indexName: string;
  publisherName: string;
  assetType: GateAssetType;
  officialProvider: boolean;
  quarterlySampleCount: number;
  revisionLagMonths: number;
}

export type GateSimDecision = "APPROVED" | "REJECTED";

export interface GateSimResult {
  decision: GateSimDecision;
  tier: BusanOracleTier | null;
  reasons: string[];
  minSampleRequired: number;
  singleTradeWeightPct: number;
  tradesToControl10PctOfSample: number;
  source: "SERVER" | "LOCAL_FALLBACK";
  fallbackNote?: string;
}

const STRUCTURAL_REASON: Partial<Record<GateAssetType, string>> = {
  SINGLE_SHOP:
    "개별 상가 1곳은 건물주와 임차인 한두 명이 자전거래나 허위 임대차로 값 자체를 만들 수 있어, 표본 수와 상관없이 받지 않습니다.",
  VILLA_LOCAL:
    "소규모 빌라 단지는 분기 거래가 수십 건이라 가족·지인 간 거래 몇 건으로 지수가 움직여, 구조적으로 받지 않습니다.",
  OFFICETEL_LOCAL:
    "국지 오피스텔은 한 건물 안 소수 호실 거래가 지수를 좌우해, 구조적으로 받지 않습니다.",
};

export function gateTradeStats(sampleCount: number) {
  const n = Math.max(0, Math.floor(sampleCount));
  return {
    singleTradeWeightPct: Number((100 / Math.max(n, 1)).toFixed(3)),
    tradesToControl10PctOfSample: Math.max(1, Math.ceil(n * 0.1)),
  };
}

export function evaluateGateLocally(
  input: GateSimInput,
  rules: GateSimRules = LOCAL_ORACLE_GATE_RULES
): GateSimResult {
  const n = Math.max(0, Math.floor(input.quarterlySampleCount));
  const required = minSampleForAsset(input.assetType, rules);
  const blocked = rules.structurallyBlocked.includes(input.assetType);
  const stats = gateTradeStats(n);
  const reasons: string[] = [];

  const structural = STRUCTURAL_REASON[input.assetType];
  if (blocked && structural) reasons.push(structural);
  if (!input.officialProvider) {
    reasons.push(
      "공식 통계 기관이 아닌 출처는 표본과 산식을 바꿔도 밖에서 알 수 없어, 정산 직전 조작을 막을 수 없습니다."
    );
  }
  if (n < required) {
    reasons.push(
      `분기 표본 ${n.toLocaleString()}건은 기준 ${required.toLocaleString()}건보다 적습니다. 거래 ${stats.tradesToControl10PctOfSample.toLocaleString()}건만 만들어도 표본의 10%를 차지합니다.`
    );
  }
  if (input.revisionLagMonths > rules.maxRevisionLagMonths) {
    reasons.push(
      `공표 지연 ${input.revisionLagMonths}개월은 한도 ${rules.maxRevisionLagMonths}개월을 넘어 1년 회차 관측 기간과 겹칩니다.`
    );
  }

  if (reasons.length > 0) {
    return {
      decision: "REJECTED",
      tier: null,
      reasons,
      minSampleRequired: required,
      ...stats,
      source: "LOCAL_FALLBACK",
    };
  }
  const tier = rules.approvedAssetTiers[input.assetType] ?? "TIER_2";
  return {
    decision: "APPROVED",
    tier,
    reasons: [
      tier === "TIER_1"
        ? `구·권역 아파트 실거래 지수이고 분기 표본이 ${required.toLocaleString()}건 이상이라 일반 회차로 열 수 있습니다.`
        : `상업용 공식 패널은 표본이 수백 동 단위라 Tier 2로 보고, 회차 규모를 줄여 엽니다.`,
    ],
    minSampleRequired: required,
    ...stats,
    source: "LOCAL_FALLBACK",
  };
}

function normalizeTier(v: unknown): BusanOracleTier | null {
  if (typeof v === "number") return v === 1 ? "TIER_1" : v === 2 ? "TIER_2" : null;
  if (typeof v !== "string") return null;
  const s = v.toUpperCase();
  if (s.includes("1")) return "TIER_1";
  if (s.includes("2")) return "TIER_2";
  return null;
}

function asRecord(v: unknown): Record<string, unknown> | null {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}

function numOr(v: unknown, fallback: number): number {
  return typeof v === "number" && Number.isFinite(v) ? v : fallback;
}

function parseServerGate(
  data: unknown,
  httpOk: boolean,
  local: GateSimResult
): Omit<GateSimResult, "source" | "fallbackNote"> | null {
  const root = asRecord(data);
  if (!root) return null;
  const nested =
    asRecord(root.gate) ??
    asRecord(root.oracleGate) ??
    asRecord(root.result) ??
    asRecord(root.validation);
  const src = nested ?? root;
  const market = asRecord(src.market) ?? asRecord(root.market);

  let decision: GateSimDecision | null = null;
  const status = String(src.verdict ?? src.status ?? src.decision ?? "").toUpperCase();
  if (status.includes("APPROV") || status === "ACCEPTED") decision = "APPROVED";
  else if (status.includes("REJECT") || status.includes("DENI") || status.includes("BLOCK"))
    decision = "REJECTED";
  if (!decision && typeof src.approved === "boolean")
    decision = src.approved ? "APPROVED" : "REJECTED";
  if (!decision && httpOk && market && typeof market.oracleTier === "string") decision = "APPROVED";
  if (!decision) return null;

  const reasons: string[] = [];
  const rawReasons = src.reasons ?? src.reason ?? src.message;
  if (Array.isArray(rawReasons)) {
    for (const r of rawReasons) if (typeof r === "string" && r.trim()) reasons.push(r);
  } else if (typeof rawReasons === "string" && rawReasons.trim()) {
    reasons.push(rawReasons);
  }
  if (reasons.length === 0 && typeof src.summary === "string" && src.summary.trim())
    reasons.push(src.summary);

  return {
    decision,
    tier: decision === "APPROVED" ? normalizeTier(src.tier ?? src.oracleTier ?? market?.oracleTier) : null,
    reasons: reasons.length ? reasons : local.reasons,
    minSampleRequired: numOr(src.minSampleRequired, local.minSampleRequired),
    singleTradeWeightPct: numOr(src.singleTradeWeightPct, local.singleTradeWeightPct),
    tradesToControl10PctOfSample: numOr(
      src.tradesToControl10PctOfSample,
      local.tradesToControl10PctOfSample
    ),
  };
}

interface GatePreset {
  id: string;
  label: string;
  region: BusanRegionKey | null;
  input: GateSimInput;
  rejectExample?: boolean;
  icon: typeof House;
}

const GATE_PRESETS: GatePreset[] = [
  {
    id: "haeundae-apt",
    label: "해운대구 아파트",
    region: "HAEUNDAE",
    icon: House,
    input: {
      indexName: "한국부동산원 공동주택 실거래가격지수 (해운대구)",
      publisherName: "한국부동산원",
      assetType: "APT_DISTRICT",
      officialProvider: true,
      quarterlySampleCount: 1120,
      revisionLagMonths: 2,
    },
  },
  {
    id: "seomyeon-centum-retail",
    label: "서면·센텀 상가",
    region: "RETAIL_PIN",
    icon: Store,
    input: {
      indexName: "한국부동산원 상업용부동산 임대동향조사 · 중대형 상가 (서면·센텀)",
      publisherName: "한국부동산원",
      assetType: "RETAIL_CORRIDOR",
      officialProvider: true,
      quarterlySampleCount: 186,
      revisionLagMonths: 3,
    },
  },
  {
    id: "munhyeon-bifc-office",
    label: "문현 BIFC 오피스",
    region: "OFFICE_PIN",
    icon: Building2,
    input: {
      indexName: "한국부동산원 상업용부동산 임대동향조사 · 오피스 (문현 BIFC·센텀)",
      publisherName: "한국부동산원",
      assetType: "OFFICE_HUB",
      officialProvider: true,
      quarterlySampleCount: 162,
      revisionLagMonths: 3,
    },
  },
  {
    id: "single-shop",
    label: "개별 상가 1채 (거부)",
    region: null,
    icon: Store,
    rejectExample: true,
    input: {
      indexName: "해운대 ○○상가 1층 점포 1채 임대료·호가",
      publisherName: "건물주 직접 제출",
      assetType: "SINGLE_SHOP",
      officialProvider: false,
      quarterlySampleCount: 3,
      revisionLagMonths: 0,
    },
  },
  {
    id: "villa-town",
    label: "소규모 빌라 (거부)",
    region: null,
    icon: House,
    rejectExample: true,
    input: {
      indexName: "○○동 소규모 빌라 단지 실거래 묶음",
      publisherName: "실거래 신고 공개 자료",
      assetType: "VILLA_LOCAL",
      officialProvider: true,
      quarterlySampleCount: 24,
      revisionLagMonths: 2,
    },
  },
];

const TENORS: BusanTenor[] = ["6M", "1Y", "2Y"];

function curveVal(m: BusanMarketSummary | undefined, t: BusanTenor): number | null {
  if (!m) return null;
  const pt = m.forwardCurve?.find((p) => p.tenor === t);
  if (pt) return pt.baselinePct;
  if (t === "1Y") return m.clearingKPct;
  return null;
}

export interface ForwardCurvePanelProps {
  markets: BusanMarketSummary[];
  selectedMarketId: string;
  onSelectMarket?: (marketId: string) => void;
  mode?: "BOTH" | "CURVE_ONLY" | "GATE_ONLY";
}

export default function ForwardCurvePanel({
  markets,
  selectedMarketId,
  onSelectMarket,
  mode = "BOTH",
}: ForwardCurvePanelProps) {
  const showCurve = mode === "BOTH" || mode === "CURVE_ONLY";
  const showGate = mode === "BOTH" || mode === "GATE_ONLY";
  const selectedMarket = useMemo(
    () => markets.find((m) => m.marketId === selectedMarketId) ?? markets[0],
    [markets, selectedMarketId]
  );

  const retailMarket = useMemo(
    () => markets.find((m) => resolveBusanRegion(m) === "RETAIL_PIN"),
    [markets]
  );
  const officeMarket = useMemo(
    () => markets.find((m) => resolveBusanRegion(m) === "OFFICE_PIN"),
    [markets]
  );

  // Volume-weighted Busan average across all markets per tenor
  const busanWeighted = useMemo(() => {
    return TENORS.map((t) => {
      let wSum = 0;
      let vSum = 0;
      for (const m of markets) {
        const val = curveVal(m, t);
        if (val !== null) {
          const w = Math.max(1, m.totalMatchedKrw);
          wSum += val * w;
          vSum += w;
        }
      }
      return vSum > 0 ? Number((wSum / vSum).toFixed(2)) : 0;
    });
  }, [markets]);

  const series = useMemo(() => {
    const list: Array<{
      id: string;
      label: string;
      color: string;
      glow?: boolean;
      dashed?: boolean;
      values: number[];
      marketId?: string;
    }> = [];

    if (selectedMarket) {
      list.push({
        id: "selected",
        label: selectedMarket.shortLabel,
        color: selectedMarket.assetCategory === "RESIDENTIAL" ? "#10E5A0" : "#5B9BFF",
        glow: true,
        values: TENORS.map((t) => curveVal(selectedMarket, t) ?? selectedMarket.clearingKPct),
        marketId: selectedMarket.marketId,
      });
    }

    list.push({
      id: "busan-avg",
      label: "부산 가중평균",
      color: "#AAC7FF",
      dashed: true,
      values: busanWeighted,
    });

    if (retailMarket && retailMarket.marketId !== selectedMarket?.marketId) {
      list.push({
        id: "retail",
        label: "서면·센텀 상가",
        color: "#F5B942",
        values: TENORS.map((t) => curveVal(retailMarket, t) ?? retailMarket.clearingKPct),
        marketId: retailMarket.marketId,
      });
    }

    if (officeMarket && officeMarket.marketId !== selectedMarket?.marketId) {
      list.push({
        id: "office",
        label: "문현 BIFC 오피스",
        color: "#8B95A1",
        values: TENORS.map((t) => curveVal(officeMarket, t) ?? officeMarket.clearingKPct),
        marketId: officeMarket.marketId,
      });
    }

    return list;
  }, [busanWeighted, officeMarket, retailMarket, selectedMarket]);

  // SVG chart bounds
  const allVals = series.flatMap((s) => s.values);
  const minY = Math.min(0, Math.floor((Math.min(...allVals, 0) - 0.4) * 2) / 2);
  const maxY = Math.max(3.5, Math.ceil((Math.max(...allVals, 3) + 0.5) * 2) / 2);

  const W = 600;
  const H = 152;
  const padL = 42;
  const padR = 24;
  const padT = 16;
  const padB = 20;
  const xPos = [padL + 10, (padL + (W - padR)) / 2, W - padR - 10];
  const yOf = (v: number) => padT + (1 - (v - minY) / Math.max(0.5, maxY - minY)) * (H - padT - padB);

  const primarySeries = series[0];
  const avgSeries = series[1];

  // Oracle Safety Gate Simulator State
  const [activePresetId, setActivePresetId] = useState<string>("haeundae-apt");
  const [gateInput, setGateInput] = useState<GateSimInput>(GATE_PRESETS[0].input);
  const [gateLoading, setGateLoading] = useState<boolean>(false);
  const [gateResult, setGateResult] = useState<GateSimResult>(() =>
    evaluateGateLocally(GATE_PRESETS[0].input)
  );
  const reqSeqRef = useRef<number>(0);

  const runServerGate = useCallback(async (input: GateSimInput) => {
    const seq = ++reqSeqRef.current;
    const local = evaluateGateLocally(input);
    setGateResult(local);
    setGateLoading(true);
    try {
      const res = await fetch("/api/markets", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          indexName: input.indexName,
          publisherName: input.publisherName,
          assetType: input.assetType,
          officialProvider: input.officialProvider,
          quarterlySampleCount: input.quarterlySampleCount,
          revisionLagMonths: input.revisionLagMonths,
        }),
      });
      const json = await res.json().catch(() => null);
      if (seq !== reqSeqRef.current) return;
      const parsed = parseServerGate(json, res.ok, local);
      if (parsed) {
        setGateResult({ ...parsed, source: "SERVER" });
      }
    } catch {
      // keep local fallback
    } finally {
      if (seq === reqSeqRef.current) setGateLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!showGate) return;
    const timer = setTimeout(() => {
      runServerGate(gateInput);
    }, 180);
    return () => clearTimeout(timer);
  }, [gateInput, runServerGate, showGate]);

  const handleSelectPreset = (p: GatePreset) => {
    setActivePresetId(p.id);
    setGateInput({ ...p.input });
  };

  return (
    <div className="space-y-5">
      {/* 1. Forward Yield Curve Card (Stitch Screen 1 Bottom) */}
      {showCurve && (
      <section className="glass-panel rounded-[20px] p-5 md:p-6">
        <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="text-[16px] font-semibold tracking-[-0.01em] text-[#F1F5F9]">
              만기별 시장 기대 선도곡선 (Forward K* Curve)
            </h3>
            <p className="mt-0.5 text-[12.5px] text-[#94A3B8]">
              {selectedMarket?.shortLabel ?? "해운대"} 기준 6개월 · 1년 · 2년 확정 기준선(K*) 비교 (데모 가정치)
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3 text-[11.5px] font-medium">
            {series.map((s) => (
              <button
                key={s.id}
                type="button"
                onClick={() => s.marketId && onSelectMarket?.(s.marketId)}
                className={`inline-flex items-center gap-1.5 transition ${
                  s.marketId ? "cursor-pointer hover:opacity-100" : "cursor-default"
                } ${s.id === "selected" ? "text-[#F1F5F9]" : "text-[#94A3B8]"}`}
              >
                <span
                  className="h-0.5 w-3 rounded-full"
                  style={{ backgroundColor: s.color }}
                />
                <span>{s.label}</span>
              </button>
            ))}
          </div>
        </div>

        {/* Clean SVG Forward Curve */}
        <div className="relative h-[160px] w-full">
          <svg viewBox={`0 0 ${W} ${H}`} className="h-full w-full overflow-visible">
            <defs>
              <linearGradient id="forwardPrimaryFill" x1="0" y1="0" x2="0" y2="1">
                <stop
                  offset="0%"
                  stopColor={primarySeries?.color ?? "#10E5A0"}
                  stopOpacity="0.22"
                />
                <stop
                  offset="100%"
                  stopColor={primarySeries?.color ?? "#10E5A0"}
                  stopOpacity="0.0"
                />
              </linearGradient>
            </defs>

            {/* Horizontal grid lines */}
            {[minY, (minY + maxY) / 2, maxY].map((yv, idx) => (
              <g key={idx}>
                <line
                  x1={padL}
                  y1={yOf(yv)}
                  x2={W - padR}
                  y2={yOf(yv)}
                  stroke="rgba(255,255,255,0.06)"
                  strokeDasharray="3 4"
                />
                <text
                  x={padL - 8}
                  y={yOf(yv) + 4}
                  textAnchor="end"
                  className="fill-[#64748B] font-mono text-[10px]"
                >
                  {formatKPct(yv, 1)}
                </text>
              </g>
            ))}

            {/* Primary area under selected curve */}
            {primarySeries && (
              <path
                d={`M ${xPos[0]} ${yOf(primarySeries.values[0])} L ${xPos[1]} ${yOf(
                  primarySeries.values[1]
                )} L ${xPos[2]} ${yOf(primarySeries.values[2])} L ${xPos[2]} ${H - padB} L ${
                  xPos[0]
                } ${H - padB} Z`}
                fill="url(#forwardPrimaryFill)"
              />
            )}

            {/* Series lines */}
            {series.map((s) => (
              <g key={s.id}>
                <polyline
                  fill="none"
                  stroke={s.color}
                  strokeWidth={s.glow ? 2.4 : 1.5}
                  strokeOpacity={s.glow ? 1 : 0.65}
                  strokeDasharray={s.dashed ? "4 4" : undefined}
                  strokeLinejoin="round"
                  strokeLinecap="round"
                  points={s.values.map((v, i) => `${xPos[i]},${yOf(v)}`).join(" ")}
                />
                {s.values.map((v, i) => (
                  <circle
                    key={i}
                    cx={xPos[i]}
                    cy={yOf(v)}
                    r={s.glow ? (i === 1 ? 4.8 : 3.6) : 2.6}
                    fill={s.color}
                    stroke="#06080D"
                    strokeWidth={s.glow ? 1.8 : 1}
                  />
                ))}
              </g>
            ))}
          </svg>
        </div>

        {/* Minimal 3-Column Tabular Readout */}
        <div className="mt-2 grid grid-cols-3 border-t border-white/[0.06] pt-3 font-mono text-[12px] tabular-nums">
          {TENORS.map((t, idx) => {
            const pVal = primarySeries?.values[idx] ?? 0;
            const aVal = avgSeries?.values[idx] ?? 0;
            const is1Y = t === "1Y";
            const matchedPt = selectedMarket?.forwardCurve?.find((p) => p.tenor === t);
            return (
              <div
                key={t}
                className={
                  idx === 0 ? "text-left" : idx === 1 ? "text-center" : "text-right"
                }
              >
                <span className={is1Y ? "font-semibold text-[#F1F5F9]" : "text-[#94A3B8]"}>
                  {t} {is1Y ? "(활성)" : ""}
                </span>
                <span
                  className="ml-2 font-semibold"
                  style={{ color: primarySeries?.color ?? "#70FFC0" }}
                >
                  {formatKPct(pVal)}
                </span>
                <span className="ml-1.5 hidden text-[#AAC7FF]/80 sm:inline">
                  평균 {formatKPct(aVal)}
                </span>
                {matchedPt && (
                  <div className="mt-0.5 text-[10px] text-[#64748B]">
                    풀 {formatKrwMan(matchedPt.matchedVolumeKrw)}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </section>
      )}

      {/* 2. Oracle Safety Gate Simulator (Why residential districts & official commercial panels pass, while single shops/villas are rejected) */}
      {showGate && (
        <section className="glass-panel rounded-[20px] p-5 md:p-6">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <div className="flex items-center gap-2">
                <span className="font-mono text-[10.5px] font-semibold uppercase tracking-[0.08em] text-[#84958A]">
                  ORACLE SAFETY GATE · POST /api/markets
                </span>
                {gateLoading && (
                  <LoaderCircle className="h-3.5 w-3.5 animate-spin text-[#10E5A0]" />
                )}
              </div>
              <h3 className="mt-1 text-[16px] font-semibold text-[#F1F5F9]">
                기초 지수 상장 안전 게이트 (조작 방어 검증)
              </h3>
              <p className="mt-0.5 text-[12.5px] text-[#94A3B8]">
                표본이 얇은 개별 상가 1채나 소규모 빌라는 자전거래 조작 위험으로 자동 차단하고,
                공식 구·상권 지수만 허용합니다.
              </p>
            </div>
            <span
              className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 font-mono text-[11px] font-semibold ${
                gateResult.decision === "APPROVED"
                  ? "border-[#10E5A0]/40 bg-[#10E5A0]/12 text-[#70FFC0]"
                  : "border-[#FF6B78]/40 bg-[#FF6B78]/12 text-[#FF8A95]"
              }`}
            >
              {gateResult.decision === "APPROVED" ? (
                <>
                  <ShieldCheck className="h-3.5 w-3.5" />
                  APPROVED · {gateResult.tier}
                </>
              ) : (
                <>
                  <ShieldAlert className="h-3.5 w-3.5" />
                  REJECTED · 상장 차단
                </>
              )}
            </span>
          </div>

          {/* 5 Presets */}
          <div className="mt-4 flex flex-wrap gap-2">
            {GATE_PRESETS.map((p) => {
              const Icon = p.icon;
              const isAct = activePresetId === p.id;
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => handleSelectPreset(p)}
                  className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-[12px] font-medium transition ${
                    isAct
                      ? p.rejectExample
                        ? "border-[#FF6B78]/50 bg-[#FF6B78]/12 text-[#FF99A2]"
                        : "border-[#10E5A0]/45 bg-[#10E5A0]/12 text-[#70FFC0]"
                      : "border-white/[0.08] bg-[#0B0F17] text-[#94A3B8] hover:border-white/20 hover:text-[#E1E2EA]"
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  {p.label}
                </button>
              );
            })}
          </div>

          {/* Interactive Controls + Verdict Split */}
          <div className="mt-4 grid gap-4 lg:grid-cols-12">
            <div className="space-y-4 rounded-[14px] border border-white/[0.07] bg-[#080B12] p-4 lg:col-span-6">
              <div>
                <div className="flex items-center justify-between text-[12px]">
                  <span className="text-[#94A3B8]">분기 표본 수 (거래·패널 건수)</span>
                  <span className="font-mono font-semibold tabular-nums text-[#F1F5F9]">
                    {gateInput.quarterlySampleCount.toLocaleString()}건
                    <span className="ml-1.5 text-[11px] text-[#64748B]">
                      (최소 {gateResult.minSampleRequired}건)
                    </span>
                  </span>
                </div>
                <input
                  type="range"
                  min={10}
                  max={2000}
                  step={10}
                  value={Math.min(2000, Math.max(10, gateInput.quarterlySampleCount))}
                  onChange={(e) => {
                    setActivePresetId("custom");
                    setGateInput((prev) => ({
                      ...prev,
                      quarterlySampleCount: Number(e.target.value),
                    }));
                  }}
                  className="eave-slider mt-2.5 w-full"
                />
                <div className="mt-1.5 flex justify-between font-mono text-[10px] text-[#64748B]">
                  <span>10건 (조작 취약)</span>
                  <span>150건 (상업 기준)</span>
                  <span>300건 (주거 기준)</span>
                  <span>2,000건</span>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/[0.06] pt-3">
                <div>
                  <div className="text-[12px] font-medium text-[#E1E2EA]">
                    자산 유형 · 공식 통계 기관 여부
                  </div>
                  <div className="mt-0.5 text-[11px] text-[#64748B]">
                    {GATE_ASSET_LABEL[gateInput.assetType]} · {gateInput.publisherName}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setActivePresetId("custom");
                    setGateInput((prev) => ({
                      ...prev,
                      officialProvider: !prev.officialProvider,
                    }));
                  }}
                  className={`rounded-full border px-3 py-1 text-[11.5px] font-semibold transition ${
                    gateInput.officialProvider
                      ? "border-[#10E5A0]/40 bg-[#10E5A0]/12 text-[#70FFC0]"
                      : "border-[#FF6B78]/40 bg-[#FF6B78]/12 text-[#FF8A95]"
                  }`}
                >
                  {gateInput.officialProvider ? "공식 통계 기관 ✓" : "비공식 자체 출처 ✕"}
                </button>
              </div>
            </div>

            {/* Verdict Card */}
            <div
              className={`flex flex-col justify-between rounded-[14px] border p-4 lg:col-span-6 ${
                gateResult.decision === "APPROVED"
                  ? "border-[#10E5A0]/30 bg-[#10E5A0]/[0.05]"
                  : "border-[#FF6B78]/30 bg-[#FF6B78]/[0.05]"
              }`}
            >
              <div>
                <div className="flex items-center gap-2 text-[13px] font-semibold">
                  {gateResult.decision === "APPROVED" ? (
                    <>
                      <CircleCheck className="h-4 w-4 text-[#10E5A0]" />
                      <span className="text-[#70FFC0]">
                        상장 가능 ({gateResult.tier === "TIER_1" ? "Tier 1 일반 회차" : "Tier 2 제한 회차"})
                      </span>
                    </>
                  ) : (
                    <>
                      <CircleX className="h-4 w-4 text-[#FF6B78]" />
                      <span className="text-[#FF8A95]">상장 거부 (오라클 조작 위험 차단)</span>
                    </>
                  )}
                </div>
                <ul className="mt-2.5 space-y-1.5 text-[12px] leading-[1.55] text-[#CBD5E1]">
                  {gateResult.reasons.map((r, idx) => (
                    <li key={idx}>· {r}</li>
                  ))}
                </ul>
              </div>

              <div className="mt-3 grid grid-cols-2 gap-2 border-t border-white/[0.06] pt-3 font-mono text-[11px] tabular-nums">
                <div>
                  <div className="text-[#64748B]">거래 1건 비중</div>
                  <div className="mt-0.5 font-semibold text-[#F1F5F9]">
                    {gateResult.singleTradeWeightPct}%
                  </div>
                </div>
                <div>
                  <div className="text-[#64748B]">표본 10% 영향 건수</div>
                  <div className="mt-0.5 font-semibold text-[#F1F5F9]">
                    {gateResult.tradesToControl10PctOfSample.toLocaleString()}건 필요
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>
      )}
    </div>
  );
}
