"use client";

import React, { useMemo, useState } from "react";
import { Building2, House, Layers, Shield, Store } from "lucide-react";
import { formatKrwMan } from "@/lib/eave-math";

/* =====================================================================
 * 공용 타입 (ForwardCurvePanel · PersonaWizardModal 에서 type-import)
 * ===================================================================== */

export type BusanAssetCategory = "RESIDENTIAL" | "COMMERCIAL_RETAIL" | "COMMERCIAL_OFFICE";
export type BusanOracleTier = "TIER_1" | "TIER_2";
export type BusanTenor = "6M" | "1Y" | "2Y";

export interface BusanForwardPoint {
  tenor: BusanTenor;
  baselinePct: number;
  matchedVolumeKrw: number;
}

export interface BusanMarketSummary {
  marketId: string;
  title: string;
  shortLabel: string;
  districtLabel: string;
  assetCategory: BusanAssetCategory;
  oracleTier: BusanOracleTier;
  indexName: string;
  quarterlySampleCount: number;
  clearingKPct: number;
  totalMatchedKrw: number;
  upFillRatePct: number;
  downFillRatePct: number;
  phase: string;
  bandMinPct: number;
  bandMaxPct: number;
  forwardCurve: BusanForwardPoint[];
}

export type MarketSummaryItem = BusanMarketSummary;

export type BusanRegionKey =
  | "BUSAN_ALL"
  | "GANGSEO"
  | "BUSANJIN_DONGNAE"
  | "SUYEONG_NAM"
  | "HAEUNDAE"
  | "RETAIL_PIN"
  | "OFFICE_PIN";

export function resolveBusanRegion(m: BusanMarketSummary): BusanRegionKey | null {
  if (m.assetCategory === "COMMERCIAL_RETAIL") return "RETAIL_PIN";
  if (m.assetCategory === "COMMERCIAL_OFFICE") return "OFFICE_PIN";
  const hay = `${m.marketId} ${m.title} ${m.shortLabel} ${m.districtLabel}`.toUpperCase();
  if (hay.includes("해운대") || hay.includes("HAEUNDAE")) return "HAEUNDAE";
  if (hay.includes("수영") || hay.includes("남구") || hay.includes("SUYEONG") || hay.includes("NAMGU"))
    return "SUYEONG_NAM";
  if (hay.includes("강서") || hay.includes("에코델타") || hay.includes("GANGSEO") || hay.includes("ECO"))
    return "GANGSEO";
  if (hay.includes("부산진") || hay.includes("동래") || hay.includes("BUSANJIN") || hay.includes("DONGNAE"))
    return "BUSANJIN_DONGNAE";
  if (hay.includes("전체") || hay.includes("ALL") || hay.includes("CITY") || hay.includes("광역"))
    return "BUSAN_ALL";
  return null;
}

export function formatKPct(v: number, digits = 1): string {
  return `${v >= 0 ? "+" : ""}${v.toFixed(digits)}%`;
}

export const BUSAN_PHASE_LABEL: Record<string, string> = {
  OPEN: "모집 중",
  CLEARED: "기준선 확정",
  PAUSED_OBSERVATION: "관측월 일시정지",
  ORACLE_POSTED: "확정치 게시",
  SETTLED: "정산 완료",
};

export function phaseLabel(phase: string): string {
  return BUSAN_PHASE_LABEL[phase] ?? phase;
}

export const CATEGORY_LABEL: Record<BusanAssetCategory, string> = {
  RESIDENTIAL: "아파트",
  COMMERCIAL_RETAIL: "중대형 상가",
  COMMERCIAL_OFFICE: "오피스",
};

/* =====================================================================
 * 나노바나나3 부산 지형도(busan-topo-dark.jpg) 위 7개 권역 정밀 좌표 (%)
 * ===================================================================== */

const REGION_COORDS: Record<
  BusanRegionKey,
  { leftPct: number; topPct: number; mapShort: string; subTag: string }
> = {
  BUSAN_ALL: { leftPct: 19, topPct: 16, mapShort: "부산 전체", subTag: "광역 지수" },
  GANGSEO: { leftPct: 22, topPct: 72, mapShort: "강서·에코델타", subTag: "서부산 신도시" },
  BUSANJIN_DONGNAE: { leftPct: 53, topPct: 23, mapShort: "부산진·동래", subTag: "도심 주거" },
  RETAIL_PIN: { leftPct: 44, topPct: 44, mapShort: "서면·센텀 상가", subTag: "상가 패널" },
  OFFICE_PIN: { leftPct: 57, topPct: 68, mapShort: "문현 BIFC", subTag: "오피스 패널" },
  SUYEONG_NAM: { leftPct: 69, topPct: 52, mapShort: "수영·남구", subTag: "광안·대연" },
  HAEUNDAE: { leftPct: 77, topPct: 33, mapShort: "해운대", subTag: "센텀·마린" },
};

type CategoryFilter = "ALL" | "RESIDENTIAL" | "COMMERCIAL";

export interface BusanDistrictMapProps {
  markets: BusanMarketSummary[];
  selectedMarketId: string;
  onSelectMarket: (marketId: string) => void;
  regionOf?: (m: BusanMarketSummary) => BusanRegionKey | null;
  compact?: boolean;
}

export default function BusanDistrictMap({
  markets,
  selectedMarketId,
  onSelectMarket,
  regionOf = resolveBusanRegion,
  compact = false,
}: BusanDistrictMapProps) {
  const [filter, setFilter] = useState<CategoryFilter>("ALL");

  const filteredMarkets = useMemo(() => {
    if (filter === "ALL") return markets;
    if (filter === "RESIDENTIAL") return markets.filter((m) => m.assetCategory === "RESIDENTIAL");
    return markets.filter((m) => m.assetCategory !== "RESIDENTIAL");
  }, [filter, markets]);

  const selectedMarket = useMemo(
    () => markets.find((m) => m.marketId === selectedMarketId) ?? markets[0],
    [markets, selectedMarketId]
  );

  const totalBusanMatchedKrw = useMemo(
    () => markets.reduce((acc, m) => acc + m.totalMatchedKrw, 0),
    [markets]
  );

  const residentialCount = useMemo(
    () => markets.filter((m) => m.assetCategory === "RESIDENTIAL").length,
    [markets]
  );
  const commercialCount = markets.length - residentialCount;

  return (
    <section className="glass-panel relative overflow-hidden rounded-[20px] p-5 md:p-6">
      {/* Top Header Row */}
      <div className="relative z-10 flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-mono text-[10.5px] font-semibold uppercase tracking-[0.08em] text-[#84958A]">
              BUSAN REAL ESTATE INDEX · 7 LIVE MARKETS
            </span>
            <span className="inline-flex items-center gap-1.5 rounded-full border border-[#10E5A0]/30 bg-[#10E5A0]/10 px-2.5 py-0.5 font-mono text-[10px] font-semibold text-[#70FFC0]">
              <span className="h-1.5 w-1.5 rounded-full bg-[#10E5A0] animate-pulse" />
              LIVE CLEARING
            </span>
          </div>
          <h2 className="mt-1 text-[21px] font-semibold tracking-[-0.02em] text-[#F1F5F9]">
            부산 권역별 K* 청산 기준 지수
          </h2>
        </div>

        {/* Minimal Filter Segmented Control */}
        <div className="inline-flex items-center rounded-full border border-white/[0.08] bg-[#06080D]/80 p-1 text-[11.5px] font-medium">
          {(
            [
              { id: "ALL", label: `전체 ${markets.length}` },
              { id: "RESIDENTIAL", label: `아파트 ${residentialCount}` },
              { id: "COMMERCIAL", label: `상가·오피스 ${commercialCount}` },
            ] as const
          ).map((tab) => {
            const active = filter === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFilter(tab.id)}
                className={`rounded-full px-3 py-1 transition-all duration-150 ${
                  active
                    ? "bg-[#10E5A0]/15 text-[#70FFC0] shadow-[inset_0_0_0_1px_rgba(16,229,160,0.35)]"
                    : "text-[#94A3B8] hover:text-[#E1E2EA]"
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Nano Banana 3 Topographic Busan Map Canvas */}
      <div className="relative mt-4 h-[330px] w-full overflow-hidden rounded-[16px] border border-white/[0.08] bg-[#06080D] select-none sm:h-[370px]">
        {/* Actual Busan dark cartography generated by Nano Banana 3 */}
        <img
          src="/images/busan-topo-dark.jpg"
          alt="부산 해안선·광안대교·낙동강 다크 토포그래피 지형도"
          className="h-full w-full object-cover opacity-90 transition-transform duration-700"
        />

        {/* Subtle editorial vignette & atmospheric depth */}
        <div
          className="pointer-events-none absolute inset-0"
          style={{
            background:
              "radial-gradient(ellipse at 65% 42%, rgba(16,229,160,0.06) 0%, rgba(6,8,13,0.28) 55%, rgba(6,8,13,0.78) 100%)",
          }}
        />

        {/* Subtle SVG Bridge Arc & Corridor Links */}
        <svg
          viewBox="0 0 1000 560"
          className="pointer-events-none absolute inset-0 h-full w-full"
          preserveAspectRatio="none"
        >
          {/* Gwangandaegyo optical arc between Suyeong (680, 302) and Haeundae (810, 185) */}
          <path
            d="M 676 300 Q 748 262 805 192"
            fill="none"
            stroke="#10E5A0"
            strokeWidth="1.6"
            strokeDasharray="4 4"
            strokeOpacity="0.65"
          />
          {/* Seomyeon to BIFC commercial corridor link */}
          <path
            d="M 455 246 L 520 356"
            fill="none"
            stroke="#5B9BFF"
            strokeWidth="1.2"
            strokeDasharray="3 4"
            strokeOpacity="0.55"
          />
          <text
            x="764"
            y="264"
            fill="rgba(148,163,184,0.78)"
            fontSize="12"
            fontFamily="Pretendard, Inter, sans-serif"
            textAnchor="middle"
          >
            광안대교
          </text>
          <text
            x="284"
            y="476"
            fill="rgba(148,163,184,0.5)"
            fontSize="11"
            fontFamily="Pretendard, Inter, sans-serif"
            textAnchor="middle"
          >
            낙동강 하구
          </text>
        </svg>

        {/* Interactive Floating Glass Markers for all 7 Busan Markets */}
        {markets.map((m) => {
          const region = regionOf(m);
          if (!region) return null;
          const coord = REGION_COORDS[region];
          const isSelected = m.marketId === selectedMarketId;
          const isCommercial = m.assetCategory !== "RESIDENTIAL";
          const matchesFilter =
            filter === "ALL" ||
            (filter === "RESIDENTIAL" && !isCommercial) ||
            (filter === "COMMERCIAL" && isCommercial);

          return (
            <button
              key={m.marketId}
              type="button"
              onClick={() => onSelectMarket(m.marketId)}
              style={{ left: `${coord.leftPct}%`, top: `${coord.topPct}%` }}
              className={`group absolute -translate-x-1/2 -translate-y-1/2 transition-all duration-200 focus:outline-none ${
                isSelected ? "z-30 scale-[1.06]" : "z-20 hover:z-30 hover:scale-[1.04]"
              } ${matchesFilter ? "opacity-100" : "opacity-30 hover:opacity-80"}`}
            >
              <span
                className={`relative flex items-center gap-1 whitespace-nowrap rounded-full px-2 py-1 text-[10px] font-medium backdrop-blur-md transition-all sm:gap-1.5 sm:px-3 sm:py-1.5 sm:text-[11.5px] ${
                  isSelected
                    ? isCommercial
                      ? "border border-[#5B9BFF]/70 bg-[#080C15]/95 text-[#F1F5F9] shadow-[0_0_24px_rgba(91,155,255,0.38)]"
                      : "border border-[#10E5A0]/70 bg-[#070E0E]/95 text-[#F1F5F9] shadow-[0_0_26px_rgba(16,229,160,0.38)]"
                    : "border border-white/15 bg-[#0A0E17]/88 text-[#CBD5E1] hover:border-white/30 hover:text-white"
                }`}
              >
                <span className="relative flex h-2 w-2 shrink-0 items-center justify-center">
                  {isSelected && (
                    <span
                      className={`absolute inline-flex h-full w-full animate-ping rounded-full opacity-75 ${
                        isCommercial ? "bg-[#5B9BFF]" : "bg-[#10E5A0]"
                      }`}
                    />
                  )}
                  <span
                    className={`relative inline-flex h-1.5 w-1.5 rounded-full ${
                      isCommercial ? "bg-[#5B9BFF]" : "bg-[#10E5A0]"
                    }`}
                  />
                </span>
                <span className="font-semibold tracking-[-0.01em]">{coord.mapShort}</span>
                <span
                  className={`font-mono text-[9.5px] font-semibold tabular-nums sm:text-[11px] ${
                    isCommercial ? "text-[#AAC7FF]" : "text-[#70FFC0]"
                  }`}
                >
                  {isSelected ? `K* ${formatKPct(m.clearingKPct)}` : formatKPct(m.clearingKPct)}
                </span>
              </span>
            </button>
          );
        })}

        {/* Bottom-left minimal legend inside map */}
        <div className="pointer-events-none absolute bottom-3 left-3.5 z-10 flex items-center gap-3 rounded-full border border-white/[0.08] bg-[#06080D]/80 px-3 py-1 text-[10.5px] text-[#94A3B8] backdrop-blur-md">
          <span className="flex items-center gap-1.5">
            <span className="h-1.5 w-1.5 rounded-full bg-[#10E5A0]" /> 주거 아파트 (Tier 1)
          </span>
          <span className="h-2.5 w-px bg-white/10" />
          <span className="flex items-center gap-1.5">
            <span className="h-1.5 w-1.5 rounded-full bg-[#5B9BFF]" /> 상가·오피스 (Tier 2)
          </span>
        </div>

        {/* Bottom-right active district quick chip */}
        {selectedMarket && (
          <div className="pointer-events-none absolute bottom-3 right-3.5 z-10 hidden items-center gap-2 rounded-full border border-white/[0.1] bg-[#06080D]/85 px-3 py-1 font-mono text-[10.5px] text-[#E1E2EA] backdrop-blur-md sm:flex">
            <span className="text-[#94A3B8]">표본</span>
            <span className="font-semibold text-[#70FFC0]">
              {selectedMarket.quarterlySampleCount.toLocaleString()}건/분기
            </span>
            <span className="text-white/20">·</span>
            <span className="text-[#94A3B8]">매칭</span>
            <span className="font-semibold text-white">
              {formatKrwMan(selectedMarket.totalMatchedKrw)}
            </span>
          </div>
        )}
      </div>

      {/* Map Telemetry Footer (Stitch Style) */}
      <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-white/[0.06] pt-3.5 text-[11.5px] text-[#94A3B8]">
        <div className="flex flex-wrap items-center gap-5">
          <span>
            부산 7개 풀 합계{" "}
            <strong className="ml-1 font-mono font-semibold tabular-nums text-[#F1F5F9]">
              {formatKrwMan(totalBusanMatchedKrw)}
            </strong>
          </span>
          {selectedMarket && (
            <span>
              선택 회차{" "}
              <strong className="ml-1 font-semibold text-[#70FFC0]">
                {selectedMarket.shortLabel} ({phaseLabel(selectedMarket.phase)})
              </strong>
            </span>
          )}
        </div>
        <span className="text-[11px] text-[#64748B]">
          한국부동산원 공식 지수 최초 확정치 기준 (데모 가정치 · 도식 지도)
        </span>
      </div>

      {/* Compact Market Selector Row (if not compact, show clean hairline grid of filtered markets) */}
      {!compact && (
        <div className="mt-4 grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
          {filteredMarkets.map((m) => {
            const isSel = m.marketId === selectedMarketId;
            const isComm = m.assetCategory !== "RESIDENTIAL";
            const Icon =
              m.assetCategory === "COMMERCIAL_RETAIL"
                ? Store
                : m.assetCategory === "COMMERCIAL_OFFICE"
                ? Building2
                : House;
            return (
              <button
                key={m.marketId}
                type="button"
                onClick={() => onSelectMarket(m.marketId)}
                className={`group flex flex-col justify-between rounded-[14px] border p-3.5 text-left transition-all duration-150 ${
                  isSel
                    ? isComm
                      ? "border-[#5B9BFF]/50 bg-[#5B9BFF]/[0.08]"
                      : "border-[#10E5A0]/45 bg-[#10E5A0]/[0.07]"
                    : "border-white/[0.07] bg-[#0B0F17]/70 hover:border-white/[0.16] hover:bg-[#101622]"
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-[9px] border ${
                        isComm
                          ? "border-[#5B9BFF]/30 bg-[#5B9BFF]/10 text-[#AAC7FF]"
                          : "border-[#10E5A0]/25 bg-[#10E5A0]/10 text-[#70FFC0]"
                      }`}
                    >
                      <Icon className="h-3.5 w-3.5" />
                    </span>
                    <div className="min-w-0">
                      <div className="truncate text-[13px] font-semibold text-[#F1F5F9]">
                        {m.shortLabel}
                      </div>
                      <div className="truncate text-[10.5px] text-[#64748B]">
                        {CATEGORY_LABEL[m.assetCategory]} · {m.oracleTier === "TIER_1" ? "Tier 1" : "Tier 2"}
                      </div>
                    </div>
                  </div>
                  <div className="text-right">
                    <div
                      className={`font-mono text-[14px] font-semibold tabular-nums ${
                        isComm ? "text-[#AAC7FF]" : "text-[#70FFC0]"
                      }`}
                    >
                      {formatKPct(m.clearingKPct)}
                    </div>
                    <div className="font-mono text-[9.5px] text-[#64748B]">K*</div>
                  </div>
                </div>
                <div className="mt-2.5 flex items-center justify-between border-t border-white/[0.05] pt-2 font-mono text-[10.5px] text-[#94A3B8]">
                  <span>{formatKrwMan(m.totalMatchedKrw)}</span>
                  <span className="inline-flex items-center gap-1 text-[#64748B]">
                    <Shield className="h-3 w-3 text-[#10E5A0]/70" />
                    표본 {m.quarterlySampleCount.toLocaleString()}건
                  </span>
                </div>
              </button>
            );
          })}
        </div>
      )}
    </section>
  );
}

// Keep Layers referenced to preserve clean icon imports if extended
export const _MAP_ICON_REF = Layers;
