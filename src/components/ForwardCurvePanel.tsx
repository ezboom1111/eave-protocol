"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Building2,
  ChartLine,
  CircleCheck,
  CircleX,
  Database,
  House,
  Landmark,
  LoaderCircle,
  Server,
  Shield,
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
 * 오라클 표본 안전 게이트 규칙 (로컬 폴백과 화면 설명에 같이 쓰임)
 * 기준값은 busan-markets.ts 의 evaluateOracleSafetyGate 와 같게 맞췄지만,
 * 그 파일을 import 하지 않고 여기서 따로 들고 있다 (모듈 간 강결합 방지).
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

export function minSampleForAsset(assetType: GateAssetType, rules: GateSimRules = LOCAL_ORACLE_GATE_RULES): number {
  if (assetType === "RETAIL_CORRIDOR" || assetType === "OFFICE_HUB") return rules.commercialPanelMinSample;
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
  /** 분기 표본에서 거래 1건이 차지하는 비중 (%) */
  singleTradeWeightPct: number;
  /** 표본의 10%를 채우는 데 필요한 거래 수 */
  tradesToControl10PctOfSample: number;
  source: "SERVER" | "LOCAL_FALLBACK";
  /** 서버 판정을 못 받았을 때 이유 */
  fallbackNote?: string;
}

const STRUCTURAL_REASON: Partial<Record<GateAssetType, string>> = {
  SINGLE_SHOP: "개별 상가 1곳은 건물주와 임차인 한두 명이 자전거래나 허위 임대차로 값 자체를 만들 수 있어, 표본 수와 상관없이 받지 않습니다.",
  VILLA_LOCAL: "소규모 빌라 단지는 분기 거래가 수십 건이라 가족·지인 간 거래 몇 건으로 지수가 움직여, 구조적으로 받지 않습니다.",
  OFFICETEL_LOCAL: "국지 오피스텔은 한 건물 안 소수 호실 거래가 지수를 좌우해, 구조적으로 받지 않습니다.",
};

export function gateTradeStats(sampleCount: number) {
  const n = Math.max(0, Math.floor(sampleCount));
  return {
    singleTradeWeightPct: Number((100 / Math.max(n, 1)).toFixed(3)),
    tradesToControl10PctOfSample: Math.max(1, Math.ceil(n * 0.1)),
  };
}

export function evaluateGateLocally(input: GateSimInput, rules: GateSimRules = LOCAL_ORACLE_GATE_RULES): GateSimResult {
  const n = Math.max(0, Math.floor(input.quarterlySampleCount));
  const required = minSampleForAsset(input.assetType, rules);
  const blocked = rules.structurallyBlocked.includes(input.assetType);
  const stats = gateTradeStats(n);
  const reasons: string[] = [];

  const structural = STRUCTURAL_REASON[input.assetType];
  if (blocked && structural) reasons.push(structural);
  if (!input.officialProvider) {
    reasons.push("공식 통계 기관이 아닌 출처는 표본과 산식을 바꿔도 밖에서 알 수 없어, 정산 직전 조작을 막을 수 없습니다.");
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
    return { decision: "REJECTED", tier: null, reasons, minSampleRequired: required, ...stats, source: "LOCAL_FALLBACK" };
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

/**
 * POST /api/markets 응답을 느슨하게 읽는다 (verdict·status·approved, tier, reasons ...).
 * { gate | oracleGate | result | validation } 로 한 번 감싸도 읽는다. 판정을 못 읽으면 null → 로컬 폴백.
 */
function parseServerGate(
  data: unknown,
  httpOk: boolean,
  local: GateSimResult
): Omit<GateSimResult, "source" | "fallbackNote"> | null {
  const root = asRecord(data);
  if (!root) return null;
  const nested =
    asRecord(root.gate) ?? asRecord(root.oracleGate) ?? asRecord(root.result) ?? asRecord(root.validation);
  const src = nested ?? root;
  const market = asRecord(src.market) ?? asRecord(root.market);

  let decision: GateSimDecision | null = null;
  const status = String(src.verdict ?? src.status ?? src.decision ?? "").toUpperCase();
  if (status.includes("APPROV") || status === "ACCEPTED") decision = "APPROVED";
  else if (status.includes("REJECT") || status.includes("DENI") || status.includes("BLOCK")) decision = "REJECTED";
  if (!decision && typeof src.approved === "boolean") decision = src.approved ? "APPROVED" : "REJECTED";
  if (!decision && httpOk && market && typeof market.oracleTier === "string") decision = "APPROVED";
  if (!decision) return null;

  const reasons: string[] = [];
  const rawReasons = src.reasons ?? src.reason ?? src.message;
  if (Array.isArray(rawReasons)) {
    for (const r of rawReasons) if (typeof r === "string" && r.trim()) reasons.push(r);
  } else if (typeof rawReasons === "string" && rawReasons.trim()) {
    reasons.push(rawReasons);
  }
  if (reasons.length === 0 && typeof src.summary === "string" && src.summary.trim()) reasons.push(src.summary);

  return {
    decision,
    tier: decision === "APPROVED" ? normalizeTier(src.tier ?? src.oracleTier ?? market?.oracleTier) : null,
    reasons: reasons.length ? reasons : local.reasons,
    minSampleRequired: numOr(src.minSampleRequired, local.minSampleRequired),
    singleTradeWeightPct: numOr(src.singleTradeWeightPct, local.singleTradeWeightPct),
    tradesToControl10PctOfSample: numOr(src.tradesToControl10PctOfSample, local.tradesToControl10PctOfSample),
  };
}

/* =====================================================================
 * 게이트 프리셋 (표본 수는 데모 가정치)
 * ===================================================================== */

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
    label: "해운대구 아파트 지수",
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
    label: "서면·센텀 중대형 상가 지수",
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
    label: "문현 BIFC 오피스 지수",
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
    label: "해운대 개별 상가 1채 (거부 예시)",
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
    label: "소규모 빌라 동네 지수 (거부 예시)",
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

function assetTypeOfMarket(m: BusanMarketSummary): GateAssetType {
  const extra = (m as unknown as { oracleAssetType?: unknown }).oracleAssetType;
  if (typeof extra === "string" && extra in GATE_ASSET_LABEL) return extra as GateAssetType;
  if (m.assetCategory === "COMMERCIAL_RETAIL") return "RETAIL_CORRIDOR";
  if (m.assetCategory === "COMMERCIAL_OFFICE") return "OFFICE_HUB";
  return "APT_DISTRICT";
}

/* =====================================================================
 * 선도곡선 계산
 * ===================================================================== */

const TENORS: BusanTenor[] = ["6M", "1Y", "2Y"];
const TENOR_LABEL: Record<BusanTenor, string> = {
  "6M": "6개월 (6M)",
  "1Y": "1년 (1Y)",
  "2Y": "2년 (2Y)",
};

interface CurveSeries {
  id: string;
  label: string;
  color: string;
  width: number;
  dashed?: boolean;
  marketId?: string;
  values: Array<{ tenor: BusanTenor; value: number | null; volume: number }>;
}

function curveOf(m: BusanMarketSummary): CurveSeries["values"] {
  return TENORS.map((t) => {
    const p = m.forwardCurve.find((c) => c.tenor === t);
    return { tenor: t, value: p ? p.baselinePct : null, volume: p ? p.matchedVolumeKrw : 0 };
  });
}

function weightedAverageCurve(markets: BusanMarketSummary[]): CurveSeries["values"] {
  return TENORS.map((t) => {
    let sumW = 0;
    let sumWV = 0;
    let sumV = 0;
    let n = 0;
    for (const m of markets) {
      const p = m.forwardCurve.find((c) => c.tenor === t);
      if (!p) continue;
      sumW += p.matchedVolumeKrw;
      sumWV += p.baselinePct * p.matchedVolumeKrw;
      sumV += p.baselinePct;
      n += 1;
    }
    if (n === 0) return { tenor: t, value: null, volume: 0 };
    return { tenor: t, value: sumW > 0 ? sumWV / sumW : sumV / n, volume: sumW };
  });
}

const SERIES_COLORS = {
  selected: "#191F28",
  average: "#8B95A1",
  retail: "#5F1985",
  extra: "#E3007F",
};

/* =====================================================================
 * 컴포넌트
 * ===================================================================== */

export interface ForwardCurvePanelProps {
  markets: BusanMarketSummary[];
  selectedMarketId: string;
  onSelectMarket: (marketId: string) => void;
  /** 게이트 서버 주소 (기본 /api/markets) */
  gateEndpoint?: string;
  /** 게이트 기준 덮어쓰기 (기본 LOCAL_ORACLE_GATE_RULES) */
  gateRules?: GateSimRules;
  regionOf?: (m: BusanMarketSummary) => BusanRegionKey | null;
  formatKrw?: (v: number) => string;
  className?: string;
}

export default function ForwardCurvePanel({
  markets,
  selectedMarketId,
  onSelectMarket,
  gateEndpoint = "/api/markets",
  gateRules = LOCAL_ORACLE_GATE_RULES,
  regionOf = resolveBusanRegion,
  formatKrw = formatKrwMan,
  className = "",
}: ForwardCurvePanelProps) {
  return (
    <section className={`space-y-5 ${className}`}>
      <ForwardCurveChartCard
        markets={markets}
        selectedMarketId={selectedMarketId}
        onSelectMarket={onSelectMarket}
        regionOf={regionOf}
        formatKrw={formatKrw}
      />
      <OracleGateCard
        markets={markets}
        endpoint={gateEndpoint}
        rules={gateRules}
        regionOf={regionOf}
        onSelectMarket={onSelectMarket}
      />
    </section>
  );
}

/* ---------------------------------------------------------------------
 * 섹션 A: 부산 온체인 선도곡선
 * ------------------------------------------------------------------- */

function ForwardCurveChartCard({
  markets,
  selectedMarketId,
  onSelectMarket,
  regionOf,
  formatKrw,
}: {
  markets: BusanMarketSummary[];
  selectedMarketId: string;
  onSelectMarket: (id: string) => void;
  regionOf: (m: BusanMarketSummary) => BusanRegionKey | null;
  formatKrw: (v: number) => string;
}) {
  const [hoverTenor, setHoverTenor] = useState<BusanTenor | null>(null);

  const selected = markets.find((m) => m.marketId === selectedMarketId) ?? markets[0];

  const series = useMemo<CurveSeries[]>(() => {
    if (!selected) return [];
    const out: CurveSeries[] = [
      {
        id: selected.marketId,
        label: selected.shortLabel,
        color: SERIES_COLORS.selected,
        width: 3,
        marketId: selected.marketId,
        values: curveOf(selected),
      },
      {
        id: "__busan_avg",
        label: "부산 평균(가중)",
        color: SERIES_COLORS.average,
        width: 2,
        dashed: true,
        values: weightedAverageCurve(markets),
      },
    ];
    const used = new Set([selected.marketId]);
    const byRegion = (r: BusanRegionKey) => markets.find((m) => regionOf(m) === r && !used.has(m.marketId));
    const retail = byRegion("RETAIL_PIN");
    if (retail) {
      used.add(retail.marketId);
      out.push({
        id: retail.marketId,
        label: retail.shortLabel,
        color: SERIES_COLORS.retail,
        width: 2,
        marketId: retail.marketId,
        values: curveOf(retail),
      });
    }
    const extra = byRegion("OFFICE_PIN") ?? byRegion("BUSAN_ALL") ?? byRegion("HAEUNDAE");
    if (extra) {
      out.push({
        id: extra.marketId,
        label: extra.shortLabel,
        color: SERIES_COLORS.extra,
        width: 2,
        marketId: extra.marketId,
        values: curveOf(extra),
      });
    }
    return out;
  }, [markets, selected, regionOf]);

  // ----- 차트 좌표 -----
  const W = 640;
  const H = 280;
  const padL = 60;
  const padR = 136;
  const padT = 18;
  const padB = 40;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const allValues = series.flatMap((s) => s.values.map((v) => v.value).filter((v): v is number => v !== null));
  const bandMin = selected?.bandMinPct ?? 0;
  const bandMax = selected?.bandMaxPct ?? 4;
  const rawMin = Math.min(bandMin, ...(allValues.length ? allValues : [0]));
  const rawMax = Math.max(bandMax, ...(allValues.length ? allValues : [4]));
  const yMin = Math.floor((rawMin - 0.3) * 2) / 2;
  const yMax = Math.ceil((rawMax + 0.3) * 2) / 2;
  const ySpan = Math.max(0.5, yMax - yMin);
  const yStep = ySpan > 4 ? 1 : 0.5;
  const yTicks: number[] = [];
  for (let v = yMin; v <= yMax + 1e-9; v += yStep) yTicks.push(Math.round(v * 10) / 10);

  const xOf = (i: number) => padL + plotW * (0.1 + 0.4 * i);
  const yOf = (v: number) => padT + (1 - (v - yMin) / ySpan) * plotH;

  const linePath = (s: CurveSeries) => {
    let d = "";
    let pen = false;
    s.values.forEach((p, i) => {
      if (p.value === null) {
        pen = false;
        return;
      }
      d += `${pen ? "L" : "M"} ${xOf(i).toFixed(1)},${yOf(p.value).toFixed(1)} `;
      pen = true;
    });
    return d.trim();
  };

  // 오른쪽 끝 이름표: 겹치지 않게 14px 이상 띄운다
  const endLabels = (() => {
    const items = series
      .map((s) => {
        const last = [...s.values].reverse().find((v) => v.value !== null);
        return last && last.value !== null ? { s, value: last.value, y: yOf(last.value) } : null;
      })
      .filter((v): v is { s: CurveSeries; value: number; y: number } => v !== null)
      .sort((a, b) => a.y - b.y);
    for (let i = 1; i < items.length; i++) {
      if (items[i].y - items[i - 1].y < 15) items[i].y = items[i - 1].y + 15;
    }
    return items;
  })();

  const selCurve = selected ? curveOf(selected) : [];
  const avgCurve = series.find((s) => s.id === "__busan_avg")?.values ?? [];
  const first = selCurve.find((v) => v.value !== null)?.value ?? null;
  const last = [...selCurve].reverse().find((v) => v.value !== null)?.value ?? null;
  const slope = first !== null && last !== null ? last - first : null;

  const hoverIdx = hoverTenor ? TENORS.indexOf(hoverTenor) : -1;

  return (
    <div className="rounded-[20px] border border-[#E5E8EB] bg-white p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <ChartLine className="h-4 w-4 text-[#03B26C]" />
            <h2 className="text-[17px] font-bold text-[#191F28]">부산 온체인 부동산 선도곡선</h2>
          </div>
          <p className="mt-0.5 text-[12px] text-[#8B95A1]">
            6개월·1년·2년 회차에서 확정된 기준선 K*를 이으면, 시장이 기간별로 부산 부동산 흐름을 어떻게
            보는지가 곡선으로 남습니다.
          </p>
        </div>
        <span className="rounded-full bg-[#F2F4F6] px-2.5 py-1 font-mono text-[10.5px] font-bold text-[#4E5968]">
          6M · 1Y · 2Y
        </span>
      </div>

      {/* 시장 바로 바꾸기 */}
      <div className="mt-3 flex flex-wrap gap-1.5">
        {markets.map((m) => {
          const active = m.marketId === selected?.marketId;
          return (
            <button
              key={m.marketId}
              onClick={() => onSelectMarket(m.marketId)}
              aria-pressed={active}
              className={`rounded-[9px] px-2.5 py-1 text-[11.5px] font-bold transition ${
                active ? "bg-[#191F28] text-white" : "bg-[#F2F4F6] text-[#4E5968] hover:bg-[#E5E8EB]"
              }`}
            >
              {m.shortLabel}{" "}
              <span className={`font-mono tabular-nums ${active ? "text-[#03B26C]" : "text-[#8B95A1]"}`}>
                {formatKPct(m.clearingKPct)}
              </span>
            </button>
          );
        })}
      </div>

      {selected ? (
        <div className="mt-4 grid gap-5 xl:grid-cols-12">
          {/* 차트 */}
          <div className="xl:col-span-8">
            <div className="relative">
              <svg viewBox={`0 0 ${W} ${H}`} className="block h-auto w-full" role="img" aria-label="부산 선도곡선 비교 차트">
                {/* 선택 시장 공모 밴드 */}
                <rect
                  x={padL}
                  y={yOf(bandMax)}
                  width={plotW}
                  height={Math.max(0, yOf(bandMin) - yOf(bandMax))}
                  fill="#03B26C"
                  fillOpacity="0.06"
                />
                <text x={padL + 6} y={yOf(bandMax) + 12} fill="#03B26C" fontSize="10" fontWeight={700}>
                  {selected.shortLabel} 공모 밴드 {formatKPct(bandMin)} ~ {formatKPct(bandMax)}
                </text>

                {/* 격자 */}
                {yTicks.map((t) => (
                  <g key={t}>
                    <line x1={padL} x2={padL + plotW} y1={yOf(t)} y2={yOf(t)} stroke="#F2F4F6" />
                    <text
                      x={padL - 8}
                      y={yOf(t) + 3.5}
                      textAnchor="end"
                      fill="#8B95A1"
                      fontSize="10.5"
                      fontFamily='"JetBrains Mono", ui-monospace, monospace'
                    >
                      {formatKPct(t)}
                    </text>
                  </g>
                ))}
                <text x={10} y={padT + plotH / 2} fill="#8B95A1" fontSize="10" transform={`rotate(-90 10 ${padT + plotH / 2})`} textAnchor="middle">
                  기준선 K* (%)
                </text>

                {/* X축 */}
                {TENORS.map((t, i) => (
                  <g key={t}>
                    <line
                      x1={xOf(i)}
                      x2={xOf(i)}
                      y1={padT}
                      y2={padT + plotH}
                      stroke={hoverIdx === i ? "#C9CED6" : "#F2F4F6"}
                      strokeDasharray={hoverIdx === i ? "0" : "2 4"}
                    />
                    <text x={xOf(i)} y={H - 14} textAnchor="middle" fill="#4E5968" fontSize="11.5" fontWeight={700}>
                      {TENOR_LABEL[t]}
                    </text>
                  </g>
                ))}

                {/* 곡선 (뒤에서부터 그려 선택 시장이 맨 위) */}
                {[...series].reverse().map((s) => (
                  <g key={s.id}>
                    <path
                      d={linePath(s)}
                      fill="none"
                      stroke={s.color}
                      strokeWidth={s.width}
                      strokeDasharray={s.dashed ? "6 5" : undefined}
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                    {s.values.map((p, i) =>
                      p.value === null ? null : (
                        <circle
                          key={p.tenor}
                          cx={xOf(i)}
                          cy={yOf(p.value)}
                          r={s.id === selected.marketId ? 5 : 3.5}
                          fill={s.id === selected.marketId ? "#03B26C" : "#FFFFFF"}
                          stroke={s.color}
                          strokeWidth={s.id === selected.marketId ? 2.5 : 2}
                        />
                      )
                    )}
                  </g>
                ))}

                {/* 오른쪽 끝 이름표 */}
                {endLabels.map(({ s, value, y }) => (
                  <g
                    key={s.id}
                    style={{ cursor: s.marketId ? "pointer" : "default" }}
                    onClick={() => s.marketId && onSelectMarket(s.marketId)}
                  >
                    <circle cx={padL + plotW + 10} cy={y} r="3.5" fill={s.color} />
                    <text x={padL + plotW + 18} y={y + 3.5} fill={s.color} fontSize="10.5" fontWeight={700}>
                      {s.label.length > 10 ? `${s.label.slice(0, 10)}…` : s.label}
                    </text>
                    <text
                      x={W - 4}
                      y={y + 3.5}
                      textAnchor="end"
                      fill="#191F28"
                      fontSize="10.5"
                      fontWeight={700}
                      fontFamily='"JetBrains Mono", ui-monospace, monospace'
                    >
                      {formatKPct(value)}
                    </text>
                  </g>
                ))}

                {/* 마우스 감지 영역 */}
                {TENORS.map((t, i) => (
                  <rect
                    key={t}
                    x={Math.max(padL, xOf(i) - plotW * 0.2)}
                    y={padT}
                    width={Math.min(padL + plotW, xOf(i) + plotW * 0.2) - Math.max(padL, xOf(i) - plotW * 0.2)}
                    height={plotH}
                    fill="transparent"
                    onMouseEnter={() => setHoverTenor(t)}
                    onMouseLeave={() => setHoverTenor(null)}
                  />
                ))}
              </svg>

              {hoverTenor && hoverIdx >= 0 && (
                <div
                  className="pointer-events-none absolute top-2 z-10 w-[190px] -translate-x-1/2 rounded-[12px] border border-[#E5E8EB] bg-white/95 p-2.5 shadow-[0_6px_20px_rgba(25,31,40,0.12)] backdrop-blur"
                  style={{ left: `${(xOf(hoverIdx) / W) * 100}%` }}
                >
                  <div className="text-[11px] font-bold text-[#191F28]">{TENOR_LABEL[hoverTenor]} 기준선</div>
                  <div className="mt-1 space-y-0.5">
                    {series.map((s) => {
                      const v = s.values[hoverIdx];
                      return (
                        <div key={s.id} className="flex items-center justify-between gap-2 text-[11px]">
                          <span className="flex min-w-0 items-center gap-1.5 text-[#4E5968]">
                            <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: s.color }} />
                            <span className="truncate">{s.label}</span>
                          </span>
                          <span className="font-mono font-bold tabular-nums text-[#191F28]">
                            {v.value === null ? "-" : formatKPct(v.value, 2)}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>

            {/* 만기별 표 */}
            <div className="mt-3 overflow-hidden rounded-[14px] border border-[#E5E8EB]">
              <table className="w-full text-[12px]">
                <thead className="bg-[#F9FAFB] text-[11px] text-[#8B95A1]">
                  <tr>
                    <th className="px-3 py-2 text-left font-semibold">{selected.shortLabel}</th>
                    {TENORS.map((t) => (
                      <th key={t} className="px-3 py-2 text-right font-semibold">
                        {t}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="font-mono tabular-nums">
                  <tr className="border-t border-[#F2F4F6]">
                    <td className="px-3 py-2 font-sans text-[#4E5968]">기준선 K*</td>
                    {selCurve.map((v) => (
                      <td key={v.tenor} className="px-3 py-2 text-right font-bold text-[#191F28]">
                        {v.value === null ? "-" : formatKPct(v.value, 2)}
                      </td>
                    ))}
                  </tr>
                  <tr className="border-t border-[#F2F4F6]">
                    <td className="px-3 py-2 font-sans text-[#4E5968]">부산 평균과 차이</td>
                    {selCurve.map((v, i) => {
                      const a = avgCurve[i]?.value ?? null;
                      const d = v.value !== null && a !== null ? v.value - a : null;
                      return (
                        <td
                          key={v.tenor}
                          className={`px-3 py-2 text-right font-bold ${
                            d === null ? "text-[#8B95A1]" : d >= 0 ? "text-[#F04452]" : "text-[#3182F6]"
                          }`}
                        >
                          {d === null ? "-" : `${d >= 0 ? "+" : ""}${d.toFixed(2)}%p`}
                        </td>
                      );
                    })}
                  </tr>
                  <tr className="border-t border-[#F2F4F6]">
                    <td className="px-3 py-2 font-sans text-[#4E5968]">매칭 규모</td>
                    {selCurve.map((v) => (
                      <td key={v.tenor} className="px-3 py-2 text-right text-[#4E5968]">
                        {v.value === null ? "-" : formatKrw(v.volume)}
                      </td>
                    ))}
                  </tr>
                </tbody>
              </table>
            </div>

            {slope !== null && (
              <p className="mt-2.5 rounded-[12px] bg-[#F9FAFB] px-3 py-2 text-[12px] leading-[1.6] text-[#4E5968]">
                <span className="font-mono font-bold text-[#191F28]">
                  2Y − 6M = {slope >= 0 ? "+" : ""}
                  {slope.toFixed(2)}%p
                </span>{" "}
                {slope > 0.05
                  ? "곡선이 오른쪽 위로 올라갑니다. 길게 볼수록 더 오를 거라고 보는 사람이 많다는 뜻입니다."
                  : slope < -0.05
                  ? "곡선이 오른쪽 아래로 내려갑니다. 단기보다 장기 상승 기대가 낮다는 뜻입니다."
                  : "곡선이 거의 평평합니다. 기간에 따라 기대가 크게 다르지 않다는 뜻입니다."}
              </p>
            )}
          </div>

          {/* 왜 인프라인가 */}
          <div className="rounded-[16px] bg-[#0A0A0E] p-4 text-white xl:col-span-4 xl:self-start">
            <div className="font-mono text-[10.5px] font-bold text-[#03B26C]">WHY INFRA</div>
            <h3 className="mt-1 text-[15px] font-bold leading-snug">
              해커톤 데모로 끝나지 않고 선도곡선 인프라가 되는 이유
            </h3>
            <ol className="mt-3 space-y-3 text-[12px] leading-[1.6] text-white/75">
              <li className="flex gap-2.5">
                <span className="mt-0.5 font-mono text-[11px] font-bold text-[#03B26C]">01</span>
                <span>
                  <strong className="text-white">회차가 끝나도 숫자가 남습니다.</strong> 공모 밴드에서 확정된 K*가
                  온체인에 기록되어 누구나 같은 값을 다시 계산해 볼 수 있습니다.
                </span>
              </li>
              <li className="flex gap-2.5">
                <span className="mt-0.5 font-mono text-[11px] font-bold text-[#03B26C]">02</span>
                <span>
                  <strong className="text-white">기간이 쌓이면 곡선이 됩니다.</strong> 6개월·1년·2년 회차가 함께
                  돌면 부산 부동산에 대한 시장 기대가 기간별로 이어집니다.
                </span>
              </li>
              <li className="flex gap-2.5">
                <span className="mt-0.5 font-mono text-[11px] font-bold text-[#03B26C]">03</span>
                <span>
                  <strong className="text-white">주거·상가·오피스를 같은 규칙으로 잽니다.</strong> 권역과 자산을
                  나란히 놓고 비교할 수 있어 은행·증권사·시행사가 참고할 공개 신호가 됩니다.
                </span>
              </li>
            </ol>
            <div className="mt-4 grid grid-cols-2 gap-2 font-mono tabular-nums">
              <div className="rounded-[10px] bg-white/5 p-2.5">
                <div className="text-[10px] text-white/50">비교 곡선</div>
                <div className="text-[16px] font-bold">{series.length}개</div>
              </div>
              <div className="rounded-[10px] bg-white/5 p-2.5">
                <div className="text-[10px] text-white/50">부산 시장</div>
                <div className="text-[16px] font-bold">{markets.length}곳</div>
              </div>
            </div>
            <p className="mt-3 text-[10.5px] leading-[1.5] text-white/45">
              곡선 값은 데모 회차 데이터로 그린 예시이며, 투자 자문이 아닌 상품 구조 체험용입니다.
            </p>
          </div>
        </div>
      ) : (
        <div className="mt-4 rounded-[14px] border border-dashed border-[#E5E8EB] p-6 text-center text-[12px] text-[#8B95A1]">
          표시할 부산 시장 데이터가 아직 없습니다.
        </div>
      )}
    </div>
  );
}

/* ---------------------------------------------------------------------
 * 섹션 B: 오라클 표본 안전 게이트
 * ------------------------------------------------------------------- */

function OracleGateCard({
  markets,
  endpoint,
  rules,
  regionOf,
  onSelectMarket,
}: {
  markets: BusanMarketSummary[];
  endpoint: string;
  rules: GateSimRules;
  regionOf: (m: BusanMarketSummary) => BusanRegionKey | null;
  onSelectMarket: (id: string) => void;
}) {
  // 프리셋 1~3 은 실제 시장 데이터가 있으면 그 지수 이름·표본 수를 쓴다
  const presets = useMemo(
    () =>
      GATE_PRESETS.map((p) => {
        const m = p.region ? markets.find((x) => regionOf(x) === p.region) : undefined;
        if (!m) return { ...p, marketId: undefined as string | undefined };
        const lag = (m as unknown as { revisionLagMonths?: unknown }).revisionLagMonths;
        return {
          ...p,
          marketId: m.marketId as string | undefined,
          input: {
            ...p.input,
            indexName: m.indexName,
            assetType: assetTypeOfMarket(m),
            quarterlySampleCount: m.quarterlySampleCount,
            revisionLagMonths: typeof lag === "number" && Number.isFinite(lag) ? lag : p.input.revisionLagMonths,
          },
        };
      }),
    [markets, regionOf]
  );

  const [presetId, setPresetId] = useState<string>(GATE_PRESETS[0].id);
  const [input, setInput] = useState<GateSimInput>(presets[0].input);
  const [result, setResult] = useState<GateSimResult | null>(null);
  const [running, setRunning] = useState(false);
  const [httpStatus, setHttpStatus] = useState<number | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const local = useMemo(() => evaluateGateLocally(input, rules), [input, rules]);

  const runGate = useCallback(
    async (gateInput: GateSimInput) => {
      abortRef.current?.abort();
      const ctrl = new AbortController();
      abortRef.current = ctrl;
      setRunning(true);
      setHttpStatus(null);
      const localResult = evaluateGateLocally(gateInput, rules);
      try {
        const res = await fetch(endpoint, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "ORACLE_GATE",
            assetType: gateInput.assetType,
            quarterlySampleCount: gateInput.quarterlySampleCount,
            officialProvider: gateInput.officialProvider,
            revisionLagMonths: gateInput.revisionLagMonths,
            indexName: gateInput.indexName,
          }),
          signal: ctrl.signal,
        });
        setHttpStatus(res.status);
        let data: unknown = null;
        try {
          data = await res.json();
        } catch {
          data = null;
        }
        const parsed = parseServerGate(data, res.ok, localResult);
        setResult(
          parsed
            ? { ...parsed, source: "SERVER" }
            : {
                ...localResult,
                fallbackNote: `서버가 판정을 돌려주지 않아 (HTTP ${res.status}) 같은 규칙으로 화면에서 계산했습니다.`,
              }
        );
      } catch (e) {
        if ((e as { name?: string })?.name === "AbortError") return;
        setResult({ ...localResult, fallbackNote: "서버에 닿지 않아 같은 규칙으로 화면에서 계산했습니다." });
      } finally {
        if (abortRef.current === ctrl) setRunning(false);
      }
    },
    [endpoint, rules]
  );

  useEffect(() => () => abortRef.current?.abort(), []);

  const shown: GateSimResult = result ?? local;
  const hasResult = result !== null && !running;

  const applyPreset = (id: string) => {
    const p = presets.find((x) => x.id === id);
    if (!p) return;
    setPresetId(id);
    setInput(p.input);
    setResult(null);
    void runGate(p.input);
  };

  // 입력을 바꾸면 서버 결과를 비워 화면 미리 계산을 보여 준다
  const updateInput = (patch: Partial<GateSimInput>) => {
    abortRef.current?.abort();
    setRunning(false);
    setPresetId("custom");
    setResult(null);
    setInput((prev) => ({ ...prev, ...patch }));
  };

  const approved = shown.decision === "APPROVED";
  const activePreset = presets.find((p) => p.id === presetId);
  const required = minSampleForAsset(input.assetType, rules);
  const blocked = rules.structurallyBlocked.includes(input.assetType);
  // 슬라이더는 10~2,000건. 프리셋 '1채'처럼 10건 미만이면 숫자는 그대로 보여 준다
  const sliderValue = Math.min(2000, Math.max(10, input.quarterlySampleCount));
  const markerLeft = (v: number) => `${((Math.min(2000, Math.max(10, v)) - 10) / 1990) * 100}%`;

  const checks = [
    {
      ok: !blocked,
      text: blocked
        ? `${GATE_ASSET_LABEL[input.assetType]}: 단일 자산·국지 표본이라 구조적으로 차단`
        : `${GATE_ASSET_LABEL[input.assetType]}: 여러 자산을 묶은 권역 지수`,
    },
    { ok: input.officialProvider, text: "공식 통계 기관 발표치" },
    {
      ok: input.quarterlySampleCount >= required,
      text: `분기 표본 ${required.toLocaleString()}건 이상 (지금 ${input.quarterlySampleCount.toLocaleString()}건)`,
    },
    {
      ok: input.revisionLagMonths <= rules.maxRevisionLagMonths,
      text: `공표 지연 ${rules.maxRevisionLagMonths}개월 이하 (지금 ${input.revisionLagMonths}개월)`,
    },
  ];

  return (
    <div className="rounded-[20px] border border-[#E5E8EB] bg-white p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 text-[#03B26C]" />
            <h2 className="text-[17px] font-bold text-[#191F28]">오라클 표본 안전 게이트</h2>
          </div>
          <p className="mt-0.5 text-[12px] text-[#8B95A1]">
            왜 개별 상가·빌라는 바로 못 올리고 공식 지수만 받는지 직접 눌러 보세요. 표본이 적으면 거래 몇
            건으로 정산값이 바뀝니다.
          </p>
        </div>
        <span className="rounded-full bg-[#F2F4F6] px-2.5 py-1 font-mono text-[10.5px] font-bold text-[#4E5968]">
          POST {endpoint}
        </span>
      </div>

      <div className="mt-4 grid gap-5 xl:grid-cols-12">
        {/* 입력 */}
        <div className="space-y-4 xl:col-span-7">
          <div className="grid gap-1.5 sm:grid-cols-2">
            {presets.map((p) => {
              const Icon = p.icon;
              const active = presetId === p.id;
              return (
                <button
                  key={p.id}
                  onClick={() => applyPreset(p.id)}
                  aria-pressed={active}
                  className={`flex items-center gap-2 rounded-[12px] border px-3 py-2.5 text-left transition ${
                    active
                      ? p.rejectExample
                        ? "border-[#F04452] bg-[#F04452]/[0.05]"
                        : "border-[#191F28] bg-[#F9FAFB]"
                      : "border-[#E5E8EB] bg-white hover:border-[#C9CED6]"
                  }`}
                >
                  <Icon className="h-4 w-4 shrink-0" style={{ color: p.rejectExample ? "#F04452" : "#4E5968" }} />
                  <span className="min-w-0">
                    <span className="block truncate text-[12.5px] font-bold text-[#191F28]">{p.label}</span>
                    <span className="block truncate font-mono text-[10.5px] text-[#8B95A1]">
                      {p.input.officialProvider ? "공식" : "비공식"} ·{" "}
                      {p.input.quarterlySampleCount.toLocaleString()}건/분기
                    </span>
                  </span>
                </button>
              );
            })}
          </div>

          <div className="rounded-[14px] border border-[#E5E8EB] bg-[#F9FAFB] p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-[11px] font-semibold text-[#8B95A1]">검사할 지수</div>
              <span
                className={`rounded-[6px] px-1.5 py-0.5 text-[10.5px] font-bold ${
                  blocked ? "bg-[#F04452]/10 text-[#F04452]" : "bg-white text-[#4E5968]"
                }`}
              >
                {GATE_ASSET_LABEL[input.assetType]}
              </span>
            </div>
            <div className="mt-0.5 text-[13px] font-bold text-[#191F28]">{input.indexName}</div>
            <div className="text-[11px] text-[#8B95A1]">
              발표: {input.publisherName} · 공표 지연 {input.revisionLagMonths}개월
            </div>

            <div className="mt-4">
              <div className="flex items-center justify-between text-[12px]">
                <span className="font-semibold text-[#4E5968]">분기 표본 수</span>
                <span className="font-mono text-[15px] font-bold tabular-nums text-[#191F28]">
                  {input.quarterlySampleCount.toLocaleString()}건
                </span>
              </div>
              <input
                type="range"
                min={10}
                max={2000}
                step={10}
                value={sliderValue}
                onChange={(e) => updateInput({ quarterlySampleCount: Number(e.target.value) })}
                className="mt-2 w-full accent-[#191F28]"
                aria-label="분기 표본 수"
              />
              <div className="relative mt-1 h-4 font-mono text-[10px] text-[#8B95A1]">
                <span className="absolute left-0">10</span>
                <span className="absolute -translate-x-1/2 font-bold text-[#03B26C]" style={{ left: markerLeft(required) }}>
                  ▲기준 {required}
                </span>
                <span className="absolute right-0">2,000</span>
              </div>
              {blocked && (
                <p className="mt-1.5 text-[11px] text-[#F04452]">
                  이 종류는 표본을 2,000건까지 올려도 통과하지 않습니다. 값 자체를 몇 사람이 만들 수 있어서입니다.
                </p>
              )}
            </div>

            <label className="mt-3 flex cursor-pointer items-center justify-between rounded-[12px] border border-[#E5E8EB] bg-white px-3 py-2.5">
              <span className="flex items-center gap-2 text-[12.5px] font-bold text-[#191F28]">
                <Landmark className="h-4 w-4 text-[#4E5968]" />
                공식 통계 기관이 발표하는 지수
              </span>
              <input
                type="checkbox"
                checked={input.officialProvider}
                onChange={(e) => updateInput({ officialProvider: e.target.checked })}
                className="h-4 w-4 accent-[#191F28]"
              />
            </label>

            <button
              onClick={() => void runGate(input)}
              disabled={running}
              className="mt-3 flex w-full items-center justify-center gap-2 rounded-[12px] bg-[#191F28] py-2.5 text-[13px] font-bold text-white transition hover:bg-[#333D4B] disabled:opacity-60"
            >
              {running ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <Server className="h-4 w-4" />}
              게이트에 제출해 판정 받기
            </button>
          </div>
        </div>

        {/* 결과 */}
        <div className="space-y-3 xl:col-span-5">
          <div
            className={`rounded-[16px] border-2 p-4 ${
              approved ? "border-[#03B26C] bg-[#03B26C]/[0.06]" : "border-[#F04452] bg-[#F04452]/[0.05]"
            }`}
            aria-live="polite"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                {approved ? (
                  <ShieldCheck className="h-6 w-6 text-[#03B26C]" />
                ) : (
                  <ShieldAlert className="h-6 w-6 text-[#F04452]" />
                )}
                <div className="font-mono text-[18px] font-bold" style={{ color: approved ? "#03B26C" : "#F04452" }}>
                  {approved ? `APPROVED (${shown.tier === "TIER_1" ? "TIER 1" : "TIER 2"})` : "REJECTED"}
                </div>
              </div>
              {running && <LoaderCircle className="h-4 w-4 animate-spin text-[#8B95A1]" />}
            </div>
            <div className="mt-1 text-[12.5px] font-bold text-[#191F28]">
              {approved
                ? shown.tier === "TIER_1"
                  ? "공식 지수 · 일반 회차로 열 수 있습니다"
                  : "공식 패널 · 회차 규모를 줄여 보수적으로 엽니다"
                : "조작 위험 차단 · 회차를 열지 않습니다"}
            </div>
            <ul className="mt-2 space-y-1 text-[12px] leading-[1.55] text-[#4E5968]">
              {shown.reasons.map((r) => (
                <li key={r}>· {r}</li>
              ))}
            </ul>
            <div className="mt-3 flex flex-wrap items-center gap-1.5 font-mono text-[10.5px]">
              {result === null ? (
                <span className="inline-flex items-center gap-1 rounded-[6px] bg-white px-1.5 py-0.5 font-bold text-[#4E5968]">
                  <Database className="h-3 w-3" />
                  화면 미리 계산 · 제출 전
                </span>
              ) : shown.source === "SERVER" ? (
                <span className="inline-flex items-center gap-1 rounded-[6px] bg-[#03B26C]/12 px-1.5 py-0.5 font-bold text-[#03B26C]">
                  <Server className="h-3 w-3" />
                  서버 판정 · HTTP {httpStatus ?? "-"}
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 rounded-[6px] bg-[#FE9800]/15 px-1.5 py-0.5 font-bold text-[#D97706]">
                  <Database className="h-3 w-3" />
                  로컬 폴백 계산
                </span>
              )}
              {hasResult && approved && activePreset?.marketId && (
                <button
                  onClick={() => activePreset.marketId && onSelectMarket(activePreset.marketId)}
                  className="rounded-[6px] bg-[#191F28] px-1.5 py-0.5 font-bold text-white"
                >
                  이 시장 회차 보기 →
                </button>
              )}
            </div>
            {shown.fallbackNote && <p className="mt-1.5 text-[10.5px] text-[#8B95A1]">{shown.fallbackNote}</p>}
          </div>

          {/* 통과 조건 */}
          <div className="rounded-[14px] border border-[#E5E8EB] p-3.5">
            <div className="text-[11.5px] font-bold text-[#191F28]">통과 조건 4가지</div>
            <ul className="mt-2 space-y-1.5 text-[12px]">
              {checks.map((c) => (
                <li key={c.text} className="flex items-start gap-2">
                  {c.ok ? (
                    <CircleCheck className="mt-0.5 h-4 w-4 shrink-0 text-[#03B26C]" />
                  ) : (
                    <CircleX className="mt-0.5 h-4 w-4 shrink-0 text-[#F04452]" />
                  )}
                  <span className="text-[#4E5968]">{c.text}</span>
                </li>
              ))}
            </ul>
          </div>

          {/* 거래 1건의 무게 */}
          <div className="rounded-[14px] bg-[#0A0A0E] p-3.5 text-white">
            <div className="text-[11px] font-semibold text-white/60">거래 1건이 지수에서 차지하는 무게</div>
            <div className="mt-1 flex items-baseline gap-1.5">
              <span className="font-mono text-[26px] font-bold tabular-nums">
                {shown.singleTradeWeightPct >= 1
                  ? shown.singleTradeWeightPct.toFixed(1)
                  : shown.singleTradeWeightPct.toFixed(2)}
                %
              </span>
              <span className="text-[11px] text-white/55">표본 {input.quarterlySampleCount.toLocaleString()}건 기준</span>
            </div>
            <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-white/10">
              <div
                className="h-full rounded-full"
                style={{
                  width: `${Math.min(100, shown.singleTradeWeightPct * 10)}%`,
                  backgroundColor: approved ? "#03B26C" : "#F04452",
                }}
              />
            </div>
            <p className="mt-2 text-[11.5px] leading-[1.55] text-white/75">
              거래 <span className="font-mono font-bold text-white">{shown.tradesToControl10PctOfSample.toLocaleString()}건</span>만
              만들면 표본의 10%를 채웁니다.
            </p>
            <p className="mt-1.5 text-[10.5px] leading-[1.5] text-white/45">
              프리셋 표본 수는 시연용 가정치이며 한국부동산원 실제 공표치가 아닙니다.
            </p>
          </div>
        </div>
      </div>

      <div className="mt-4 flex items-start gap-1.5 border-t border-[#F2F4F6] pt-3 text-[11px] leading-[1.55] text-[#8B95A1]">
        <Shield className="mt-0.5 h-3.5 w-3.5 shrink-0" />
        <p>
          투자 자문이 아닌 상품 구조 체험 예시입니다. 만기에 원금을 돌려받는 구조이며 담보·발행 신용위험이
          있고, 예금자보호 대상이 아닙니다.
        </p>
      </div>
    </div>
  );
}
