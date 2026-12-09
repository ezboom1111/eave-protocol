"use client";

import React, { useMemo, useState } from "react";
import { Building2, Gauge, House, Layers, MapPin, Shield, Store } from "lucide-react";
import { formatKrwMan } from "@/lib/eave-math";

/* =====================================================================
 * 공용 타입 — busan-markets.ts 에 묶이지 않도록 이 파일에서 직접 정의·export
 * (ForwardCurvePanel · PersonaWizardModal 도 이 타입만 type-import 한다)
 * ===================================================================== */

export type BusanAssetCategory = "RESIDENTIAL" | "COMMERCIAL_RETAIL" | "COMMERCIAL_OFFICE";
export type BusanOracleTier = "TIER_1" | "TIER_2";
export type BusanTenor = "6M" | "1Y" | "2Y";

export interface BusanForwardPoint {
  tenor: BusanTenor;
  /** 해당 만기의 시장 확정 기준선 K* (%) */
  baselinePct: number;
  /** 해당 만기에 1:1 매칭된 규모 (만 원 단위, 기존 cohort-engine 관례) */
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
  /** 실시간 확정 기준선 K* (%) */
  clearingKPct: number;
  /** 1:1 매칭 규모 (만 원 단위, 예: 70000 = 7억 원) */
  totalMatchedKrw: number;
  upFillRatePct: number;
  downFillRatePct: number;
  phase: string;
  bandMinPct: number;
  bandMaxPct: number;
  forwardCurve: BusanForwardPoint[];
}

/** 다른 모듈에서 쓰기 편한 별칭 */
export type MarketSummaryItem = BusanMarketSummary;

/** 지도 위 자리: 아파트 5권역 + 상업용 핀 2개 */
export type BusanRegionKey =
  | "BUSAN_ALL"
  | "GANGSEO"
  | "BUSANJIN_DONGNAE"
  | "SUYEONG_NAM"
  | "HAEUNDAE"
  | "RETAIL_PIN"
  | "OFFICE_PIN";

/**
 * marketId·이름을 보고 지도 자리를 고른다. W1 의 marketId 규칙을 몰라도 동작하도록
 * 키워드로 판단하며, 다르게 놓고 싶으면 컴포넌트의 `regionOf` prop 으로 덮어쓴다.
 */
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

/* =====================================================================
 * 표시 도우미
 * ===================================================================== */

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
 * SVG 지도 도형 (viewBox 0 0 640 440, 위=북, 오른쪽=동)
 * 실제 행정 경계가 아니라 해안선 흐름을 살린 도식 지도
 * ===================================================================== */

const VIEW_W = 640;
const VIEW_H = 440;

// 육지 외곽: 북서 → 북동 → 기장·해운대 해안 → 광안리 만 → 오륙도 → 북항 → 송도 → 다대포 → 낙동강 하구 → 가덕도
const LAND_PATH =
  "M 18,36 L 622,36 L 616,92 C 612,120 606,148 598,170 C 590,190 584,214 574,240 " +
  "C 566,258 552,270 532,280 C 518,287 506,292 496,290 C 490,286 486,282 482,280 " +
  "C 472,292 462,306 454,320 C 448,334 442,348 432,360 C 422,358 414,354 408,350 " +
  "C 400,344 392,338 382,332 C 370,326 358,322 346,328 C 336,336 326,346 314,352 " +
  "C 302,356 290,360 278,368 C 266,376 256,382 244,386 C 230,392 214,396 200,394 " +
  "L 186,398 C 170,402 150,406 128,410 C 104,414 78,412 56,402 C 40,394 28,384 18,372 Z";

// 영도
const YEONGDO_PATH =
  "M 314,374 C 324,364 350,364 360,375 C 368,387 356,400 338,401 C 320,402 306,389 314,374 Z";

// 낙동강 본류 + 하구 (물 색으로 덮어 그림)
const NAKDONG_PATH =
  "M 214,36 C 210,80 204,120 200,160 C 196,210 192,260 190,300 C 188,340 190,370 194,396 " +
  "L 176,400 C 172,372 172,340 174,300 C 176,258 180,210 184,160 C 188,118 194,78 198,36 Z";

// 서낙동강 (강서 서쪽 가지)
const WEST_NAKDONG_PATH =
  "M 56,96 C 52,170 48,240 46,300 C 44,350 42,380 40,408 L 32,408 " +
  "C 34,380 36,350 38,300 C 40,240 44,170 48,96 Z";

interface RegionShape {
  key: Exclude<BusanRegionKey, "BUSAN_ALL" | "RETAIL_PIN" | "OFFICE_PIN">;
  name: string;
  sub: string;
  path: string;
  label: { x: number; y: number };
}

const REGION_SHAPES: RegionShape[] = [
  {
    key: "GANGSEO",
    name: "강서·에코델타",
    sub: "신도시",
    path:
      "M 62,118 L 176,108 C 178,150 180,200 178,250 C 176,300 174,340 176,372 " +
      "C 160,388 140,398 112,404 C 90,406 72,398 60,384 C 58,330 58,240 62,118 Z",
    label: { x: 120, y: 238 },
  },
  {
    key: "BUSANJIN_DONGNAE",
    name: "부산진·동래",
    sub: "도심 주거",
    path: "M 282,142 L 372,126 L 404,176 L 392,234 L 348,262 L 300,256 L 272,206 Z",
    label: { x: 336, y: 182 },
  },
  {
    key: "SUYEONG_NAM",
    name: "수영·남구",
    sub: "광안리",
    path:
      "M 392,234 L 446,226 L 476,256 C 480,266 482,274 482,280 C 472,292 462,306 454,320 " +
      "C 448,334 442,348 432,360 C 422,358 414,354 408,350 C 400,344 392,338 382,332 " +
      "L 372,300 L 348,262 Z",
    label: { x: 430, y: 270 },
  },
  {
    key: "HAEUNDAE",
    name: "해운대",
    sub: "해운대·센텀",
    path:
      "M 404,176 L 470,150 L 560,148 L 600,166 C 592,188 584,214 574,240 " +
      "C 566,258 552,270 532,280 C 518,287 506,292 496,290 C 490,286 486,282 482,280 " +
      "C 482,274 480,266 476,256 L 446,226 L 392,234 Z",
    label: { x: 520, y: 200 },
  },
];

// 상업용 핀 자리
const RETAIL_PIN_POS = { x: 312, y: 238, place: "서면" };
const OFFICE_PIN_POS = { x: 370, y: 308, place: "문현 BIFC" };
const CENTUM_POS = { x: 478, y: 244 };

// 지도 위 장식 지명 (시장 아님)
const PLACE_LABELS: Array<{ x: number; y: number; text: string; water?: boolean; rotate?: number }> = [
  { x: 588, y: 84, text: "기장" },
  { x: 300, y: 82, text: "금정·북구" },
  { x: 244, y: 318, text: "사상·사하" },
  { x: 337, y: 386, text: "영도" },
  { x: 252, y: 404, text: "다대포", water: true },
  { x: 92, y: 428, text: "가덕도 방면", water: true },
  { x: 470, y: 344, text: "광안리", water: true },
  { x: 552, y: 300, text: "해운대 해수욕장", water: true },
  { x: 191, y: 176, text: "낙동강", water: true, rotate: -84 },
];

/* =====================================================================
 * 컴포넌트
 * ===================================================================== */

type CategoryFilter = "ALL" | "RESIDENTIAL" | "COMMERCIAL";

export interface BusanDistrictMapProps {
  markets: BusanMarketSummary[];
  selectedMarketId: string;
  onSelectMarket: (marketId: string) => void;
  /** 지도 자리 판단을 바꾸고 싶을 때만 (기본: resolveBusanRegion) */
  regionOf?: (m: BusanMarketSummary) => BusanRegionKey | null;
  /** 금액 표시 방식 (기본: 만 원 단위 → formatKrwMan) */
  formatKrw?: (v: number) => string;
  className?: string;
}

export default function BusanDistrictMap({
  markets,
  selectedMarketId,
  onSelectMarket,
  regionOf = resolveBusanRegion,
  formatKrw = formatKrwMan,
  className = "",
}: BusanDistrictMapProps) {
  const [filter, setFilter] = useState<CategoryFilter>("ALL");
  const [hoverId, setHoverId] = useState<string | null>(null);

  // 지도 자리 → 시장 (같은 자리에 둘 이상이면 처음 것)
  const marketByRegion = useMemo(() => {
    const map: Partial<Record<BusanRegionKey, BusanMarketSummary>> = {};
    for (const m of markets) {
      const r = regionOf(m);
      if (r && !map[r]) map[r] = m;
    }
    return map;
  }, [markets, regionOf]);

  const counts = useMemo(() => {
    const residential = markets.filter((m) => m.assetCategory === "RESIDENTIAL").length;
    return { all: markets.length, residential, commercial: markets.length - residential };
  }, [markets]);

  const inFilter = (m: BusanMarketSummary | undefined) => {
    if (!m) return false;
    if (filter === "ALL") return true;
    if (filter === "RESIDENTIAL") return m.assetCategory === "RESIDENTIAL";
    return m.assetCategory !== "RESIDENTIAL";
  };

  const listed = markets.filter((m) => inFilter(m));
  const selected = markets.find((m) => m.marketId === selectedMarketId);
  const focusMarket = markets.find((m) => m.marketId === hoverId) ?? selected;

  const kRange = useMemo(() => {
    if (markets.length === 0) return { min: 0, max: 1 };
    const ks = markets.map((m) => m.clearingKPct);
    return { min: Math.min(...ks), max: Math.max(...ks) };
  }, [markets]);

  const interactiveProps = (m: BusanMarketSummary | undefined) =>
    m
      ? {
          role: "button" as const,
          tabIndex: 0,
          "aria-label": `${m.title} 기준선 ${formatKPct(m.clearingKPct)}`,
          "aria-pressed": m.marketId === selectedMarketId,
          onMouseEnter: () => setHoverId(m.marketId),
          onMouseLeave: () => setHoverId(null),
          onFocus: () => setHoverId(m.marketId),
          onBlur: () => setHoverId(null),
          onClick: () => onSelectMarket(m.marketId),
          onKeyDown: (e: React.KeyboardEvent) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              onSelectMarket(m.marketId);
            }
          },
          style: { cursor: "pointer", outline: "none" },
        }
      : {};

  const busanAll = marketByRegion.BUSAN_ALL;
  const busanAllActive = busanAll?.marketId === selectedMarketId;
  const busanAllHover = busanAll?.marketId === hoverId;

  return (
    <section
      className={`overflow-hidden rounded-[20px] border border-[#E5E8EB] bg-white ${className}`}
    >
      {/* 헤더 */}
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#F2F4F6] px-5 py-4">
        <div>
          <div className="flex items-center gap-2">
            <MapPin className="h-4 w-4 text-[#03B26C]" />
            <h2 className="text-[17px] font-bold text-[#191F28]">부산 전체 시장 지도</h2>
          </div>
          <p className="mt-0.5 text-[12px] text-[#8B95A1]">
            아파트 5권역과 상가·오피스 2곳의 기준선 K*를 한 화면에서 비교하고, 누르면 그 회차로
            바뀝니다.
          </p>
        </div>
        <div className="flex rounded-[12px] bg-[#F2F4F6] p-1" role="tablist" aria-label="시장 종류">
          {(
            [
              { id: "ALL" as const, label: "전체", n: counts.all },
              { id: "RESIDENTIAL" as const, label: "아파트", n: counts.residential },
              { id: "COMMERCIAL" as const, label: "상가·오피스", n: counts.commercial },
            ]
          ).map((f) => (
            <button
              key={f.id}
              role="tab"
              aria-selected={filter === f.id}
              onClick={() => setFilter(f.id)}
              className={`rounded-[9px] px-3 py-1.5 text-[12.5px] font-bold transition ${
                filter === f.id
                  ? "bg-white text-[#191F28] shadow-sm"
                  : "text-[#6B7684] hover:text-[#191F28]"
              }`}
            >
              {f.label} <span className="font-mono tabular-nums">{f.n}</span>
            </button>
          ))}
        </div>
      </div>

      <div className="grid lg:grid-cols-12">
        {/* ============ 지도 (다크) ============ */}
        <div className="relative bg-[#0A0A0E] lg:col-span-7">
          <svg
            viewBox={`0 0 ${VIEW_W} ${VIEW_H}`}
            className="block h-auto w-full select-none"
            role="img"
            aria-label="부산광역시 권역 지도"
          >
            <defs>
              <linearGradient id="bdm-sea" x1="0" y1="0" x2="0.4" y2="1">
                <stop offset="0%" stopColor="#0A0A0E" />
                <stop offset="100%" stopColor="#0B1624" />
              </linearGradient>
              <linearGradient id="bdm-land" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#1A1D25" />
                <stop offset="100%" stopColor="#14171E" />
              </linearGradient>
              <pattern id="bdm-dots" width="16" height="16" patternUnits="userSpaceOnUse">
                <circle cx="1.5" cy="1.5" r="0.9" fill="#FFFFFF" opacity="0.05" />
              </pattern>
              <filter id="bdm-glow" x="-30%" y="-30%" width="160%" height="160%">
                <feGaussianBlur stdDeviation="5" result="b" />
                <feMerge>
                  <feMergeNode in="b" />
                  <feMergeNode in="SourceGraphic" />
                </feMerge>
              </filter>
            </defs>

            {/* 바다 */}
            <rect x="0" y="0" width={VIEW_W} height={VIEW_H} fill="url(#bdm-sea)" />
            <rect x="0" y="0" width={VIEW_W} height={VIEW_H} fill="url(#bdm-dots)" />
            {/* 물결 */}
            {[0, 1, 2].map((i) => (
              <path
                key={i}
                d={`M ${300 + i * 60},${414 + (i % 2) * 8} q 10,-6 20,0 t 20,0 t 20,0`}
                fill="none"
                stroke="#3182F6"
                strokeOpacity="0.18"
                strokeWidth="1.2"
              />
            ))}

            {/* 육지 */}
            <path
              d={LAND_PATH}
              fill="url(#bdm-land)"
              stroke={busanAllActive || busanAllHover ? "#03B26C" : "#2A2F3A"}
              strokeWidth={busanAllActive ? 2.4 : 1.4}
              filter={busanAllActive ? "url(#bdm-glow)" : undefined}
            />
            <path d={YEONGDO_PATH} fill="url(#bdm-land)" stroke="#2A2F3A" strokeWidth="1.2" />
            {/* 강 */}
            <path d={NAKDONG_PATH} fill="#0D1B2C" />
            <path d={WEST_NAKDONG_PATH} fill="#0D1B2C" />

            {/* 아파트 권역 */}
            {REGION_SHAPES.map((r) => {
              const m = marketByRegion[r.key];
              const active = !!m && m.marketId === selectedMarketId;
              const hover = !!m && m.marketId === hoverId;
              const dim = !inFilter(m);
              return (
                <g key={r.key} {...interactiveProps(m)} opacity={dim ? 0.28 : 1}>
                  <path
                    d={r.path}
                    fill={active ? "#03B26C" : hover ? "#FFFFFF" : "#2B3140"}
                    fillOpacity={active ? 0.26 : hover ? 0.14 : m ? 0.55 : 0.25}
                    stroke={active ? "#03B26C" : hover ? "#FFFFFF" : "#3A4150"}
                    strokeOpacity={active || hover ? 0.95 : 0.8}
                    strokeWidth={active ? 2.2 : 1.2}
                    strokeLinejoin="round"
                    style={{ transition: "fill-opacity 160ms, stroke 160ms" }}
                  />
                  <text
                    x={r.label.x}
                    y={r.label.y - 6}
                    textAnchor="middle"
                    fill={active ? "#FFFFFF" : "#C9CED6"}
                    fontSize="12.5"
                    fontWeight={700}
                  >
                    {r.name}
                  </text>
                  {m ? (
                    <KBadge x={r.label.x} y={r.label.y + 10} k={m.clearingKPct} active={active} />
                  ) : (
                    <text
                      x={r.label.x}
                      y={r.label.y + 12}
                      textAnchor="middle"
                      fill="#6B7684"
                      fontSize="10"
                    >
                      {r.sub}
                    </text>
                  )}
                  {active && (
                    <circle cx={r.label.x} cy={r.label.y + 10} r="18" fill="none" stroke="#03B26C">
                      <animate attributeName="r" values="16;30" dur="1.8s" repeatCount="indefinite" />
                      <animate
                        attributeName="stroke-opacity"
                        values="0.7;0"
                        dur="1.8s"
                        repeatCount="indefinite"
                      />
                    </circle>
                  )}
                </g>
              );
            })}

            {/* 장식 지명 */}
            {PLACE_LABELS.map((p) => (
              <text
                key={p.text}
                x={p.x}
                y={p.y}
                textAnchor="middle"
                fill={p.water ? "#3182F6" : "#5B6472"}
                fillOpacity={p.water ? 0.7 : 1}
                fontSize="10.5"
                fontWeight={p.water ? 600 : 500}
                transform={p.rotate ? `rotate(${p.rotate} ${p.x} ${p.y})` : undefined}
              >
                {p.text}
              </text>
            ))}

            {/* 센텀 보조 표시 + 상업용 핀 연결선 */}
            {(marketByRegion.RETAIL_PIN || marketByRegion.OFFICE_PIN) && (
              <g opacity={filter === "RESIDENTIAL" ? 0.25 : 1}>
                {marketByRegion.RETAIL_PIN && (
                  <path
                    d={`M ${RETAIL_PIN_POS.x},${RETAIL_PIN_POS.y - 10} Q 400,214 ${CENTUM_POS.x},${CENTUM_POS.y}`}
                    fill="none"
                    stroke="#FE9800"
                    strokeOpacity="0.55"
                    strokeWidth="1.2"
                    strokeDasharray="3 4"
                  />
                )}
                {marketByRegion.OFFICE_PIN && (
                  <path
                    d={`M ${OFFICE_PIN_POS.x},${OFFICE_PIN_POS.y - 10} Q 430,286 ${CENTUM_POS.x},${CENTUM_POS.y}`}
                    fill="none"
                    stroke="#3182F6"
                    strokeOpacity="0.55"
                    strokeWidth="1.2"
                    strokeDasharray="3 4"
                  />
                )}
                <circle cx={CENTUM_POS.x} cy={CENTUM_POS.y} r="4.5" fill="#0A0A0E" stroke="#C9CED6" strokeWidth="1.4" />
                <text x={CENTUM_POS.x + 8} y={CENTUM_POS.y + 14} fill="#C9CED6" fontSize="10" fontWeight={600}>
                  센텀
                </text>
              </g>
            )}

            {/* 상업용 핀 */}
            {(
              [
                { region: "RETAIL_PIN" as const, pos: RETAIL_PIN_POS, color: "#FE9800", Icon: Store },
                { region: "OFFICE_PIN" as const, pos: OFFICE_PIN_POS, color: "#3182F6", Icon: Building2 },
              ]
            ).map(({ region, pos, color, Icon }) => {
              const m = marketByRegion[region];
              if (!m) return null;
              const active = m.marketId === selectedMarketId;
              const hover = m.marketId === hoverId;
              const dim = !inFilter(m);
              const { x, y } = pos;
              return (
                <g key={region} {...interactiveProps(m)} opacity={dim ? 0.28 : 1}>
                  {active && (
                    <circle cx={x} cy={y} r="8" fill="none" stroke={color}>
                      <animate attributeName="r" values="6;22" dur="1.6s" repeatCount="indefinite" />
                      <animate attributeName="stroke-opacity" values="0.8;0" dur="1.6s" repeatCount="indefinite" />
                    </circle>
                  )}
                  <ellipse cx={x} cy={y + 1} rx="6" ry="2" fill="#000000" opacity="0.5" />
                  <path
                    d={`M ${x},${y} C ${x - 9},${y - 11} ${x - 12},${y - 16} ${x - 12},${y - 22} A 12 12 0 1 1 ${x + 12},${y - 22} C ${x + 12},${y - 16} ${x + 9},${y - 11} ${x},${y} Z`}
                    fill={active || hover ? color : "#191F28"}
                    stroke={color}
                    strokeWidth={active ? 2.4 : 1.6}
                    filter={active ? "url(#bdm-glow)" : undefined}
                  />
                  <Icon
                    x={x - 6.5}
                    y={y - 28.5}
                    width={13}
                    height={13}
                    color={active || hover ? "#0A0A0E" : color}
                    strokeWidth={2.4}
                  />
                  <KBadge
                    x={x - 50}
                    y={y - 22}
                    k={m.clearingKPct}
                    active={active}
                    label={pos.place}
                    accent={color}
                  />
                </g>
              );
            })}

            {/* 부산 전체 배지 */}
            {busanAll && (
              <g {...interactiveProps(busanAll)} opacity={inFilter(busanAll) ? 1 : 0.3}>
                <rect
                  x="26"
                  y="48"
                  width="156"
                  height="44"
                  rx="12"
                  fill={busanAllActive ? "#03B26C" : "#191F28"}
                  fillOpacity={busanAllActive ? 0.2 : 0.92}
                  stroke={busanAllActive || busanAllHover ? "#03B26C" : "#3A4150"}
                  strokeWidth={busanAllActive ? 2 : 1.2}
                />
                <text x="40" y="66" fill="#8B95A1" fontSize="10" fontWeight={700} letterSpacing="0.4">
                  부산 전체 (광역 지수)
                </text>
                <text
                  x="40"
                  y="84"
                  fill="#FFFFFF"
                  fontSize="15"
                  fontWeight={700}
                  fontFamily='"JetBrains Mono", ui-monospace, monospace'
                >
                  K* {formatKPct(busanAll.clearingKPct)}
                </text>
                <circle cx="166" cy="62" r="3.5" fill="#03B26C" />
              </g>
            )}

            {/* 나침반 */}
            <g transform="translate(604 384)">
              <circle r="15" fill="#14171E" stroke="#2A2F3A" />
              <path d="M 0,-10 L 4,2 L 0,0 L -4,2 Z" fill="#03B26C" />
              <text y="11" textAnchor="middle" fill="#8B95A1" fontSize="8" fontWeight={700}>
                N
              </text>
            </g>
          </svg>

          {/* 지도 아래 안내 줄: 마우스 올린 시장 / 선택된 시장 */}
          <div className="border-t border-white/5 px-4 py-3 text-white">
            {focusMarket ? (
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 font-mono text-[10px] font-bold text-[#03B26C]">
                    {hoverId && hoverId !== selectedMarketId ? "미리 보기" : "선택한 회차"}
                    <span className="text-white/40">·</span>
                    <span className="text-white/60">{phaseLabel(focusMarket.phase)}</span>
                  </div>
                  <div className="truncate text-[14px] font-bold">{focusMarket.title}</div>
                  <div className="truncate text-[11px] text-white/55">{focusMarket.indexName}</div>
                </div>
                <div className="flex items-center gap-4 font-mono tabular-nums">
                  <div>
                    <div className="text-[10px] text-white/50">기준선 K*</div>
                    <div className="text-[18px] font-bold">{formatKPct(focusMarket.clearingKPct)}</div>
                  </div>
                  <div>
                    <div className="text-[10px] text-white/50">매칭 규모</div>
                    <div className="text-[13px] font-bold">{formatKrw(focusMarket.totalMatchedKrw)}</div>
                  </div>
                  <div>
                    <div className="text-[10px] text-white/50">체결률</div>
                    <div className="text-[13px] font-bold">
                      <span className="text-[#F04452]">▲{Math.round(focusMarket.upFillRatePct)}</span>
                      <span className="text-white/30"> / </span>
                      <span className="text-[#3182F6]">▼{Math.round(focusMarket.downFillRatePct)}</span>
                    </div>
                  </div>
                </div>
              </div>
            ) : (
              <div className="text-[12px] text-white/55">
                {markets.length === 0
                  ? "표시할 부산 시장 데이터가 아직 없습니다."
                  : "지도에서 권역이나 핀을 눌러 회차를 고르세요."}
              </div>
            )}
          </div>
        </div>

        {/* ============ 시장 목록 (라이트) ============ */}
        <div className="flex flex-col bg-[#F9FAFB] lg:col-span-5">
          <div className="flex items-center justify-between px-4 pb-2 pt-4">
            <div className="flex items-center gap-1.5 text-[12.5px] font-bold text-[#191F28]">
              <Layers className="h-3.5 w-3.5 text-[#8B95A1]" />
              부산 회차 목록
            </div>
            <span className="font-mono text-[10.5px] text-[#8B95A1]">
              K* 범위 {formatKPct(kRange.min)} ~ {formatKPct(kRange.max)}
            </span>
          </div>
          <ul className="max-h-[520px] flex-1 space-y-2 overflow-y-auto px-4 pb-4">
            {listed.map((m) => {
              const active = m.marketId === selectedMarketId;
              const CatIcon =
                m.assetCategory === "RESIDENTIAL"
                  ? House
                  : m.assetCategory === "COMMERCIAL_RETAIL"
                  ? Store
                  : Building2;
              const catColor =
                m.assetCategory === "RESIDENTIAL"
                  ? "#4E5968"
                  : m.assetCategory === "COMMERCIAL_RETAIL"
                  ? "#FE9800"
                  : "#3182F6";
              const kPos =
                m.bandMaxPct > m.bandMinPct
                  ? Math.max(
                      0,
                      Math.min(1, (m.clearingKPct - m.bandMinPct) / (m.bandMaxPct - m.bandMinPct))
                    )
                  : 0.5;
              return (
                <li key={m.marketId}>
                  <button
                    onClick={() => onSelectMarket(m.marketId)}
                    onMouseEnter={() => setHoverId(m.marketId)}
                    onMouseLeave={() => setHoverId(null)}
                    aria-pressed={active}
                    className={`w-full rounded-[14px] border p-3 text-left transition ${
                      active
                        ? "border-[#191F28] bg-white shadow-[0_2px_10px_rgba(25,31,40,0.08)]"
                        : "border-[#E5E8EB] bg-white hover:border-[#C9CED6]"
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex min-w-0 items-start gap-2">
                        <span
                          className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-[9px]"
                          style={{ backgroundColor: `${catColor}1A` }}
                        >
                          <CatIcon className="h-3.5 w-3.5" style={{ color: catColor }} />
                        </span>
                        <div className="min-w-0">
                          <div className="truncate text-[13px] font-bold text-[#191F28]">{m.title}</div>
                          <div className="truncate text-[11px] text-[#8B95A1]">
                            {CATEGORY_LABEL[m.assetCategory]} · {m.districtLabel}
                          </div>
                        </div>
                      </div>
                      <div className="shrink-0 text-right">
                        <div className="font-mono text-[16px] font-bold tabular-nums text-[#191F28]">
                          {formatKPct(m.clearingKPct)}
                        </div>
                        <div className="text-[10px] text-[#8B95A1]">기준선 K*</div>
                      </div>
                    </div>

                    {/* 공모 밴드 안에서 K* 위치 */}
                    <div className="mt-2.5">
                      <div className="relative h-1.5 rounded-full bg-[#F2F4F6]">
                        <div
                          className="absolute top-1/2 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white"
                          style={{
                            left: `${kPos * 100}%`,
                            backgroundColor: active ? "#03B26C" : "#191F28",
                          }}
                        />
                      </div>
                      <div className="mt-1 flex justify-between font-mono text-[9.5px] text-[#8B95A1]">
                        <span>{formatKPct(m.bandMinPct)}</span>
                        <span>공모 밴드</span>
                        <span>{formatKPct(m.bandMaxPct)}</span>
                      </div>
                    </div>

                    <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[10.5px]">
                      <span className="rounded-[6px] bg-[#F2F4F6] px-1.5 py-0.5 font-mono font-bold text-[#4E5968]">
                        {formatKrw(m.totalMatchedKrw)}
                      </span>
                      <TierChip tier={m.oracleTier} />
                      <span className="rounded-[6px] bg-[#F2F4F6] px-1.5 py-0.5 font-mono text-[#4E5968]">
                        표본 {m.quarterlySampleCount.toLocaleString()}건/분기
                      </span>
                      <span className="ml-auto text-[#8B95A1]">{phaseLabel(m.phase)}</span>
                    </div>
                  </button>
                </li>
              );
            })}
            {listed.length === 0 && (
              <li className="rounded-[14px] border border-dashed border-[#E5E8EB] bg-white p-4 text-center text-[12px] text-[#8B95A1]">
                이 종류의 회차가 아직 없습니다.
              </li>
            )}
          </ul>
        </div>
      </div>

      {/* 고지 */}
      <div className="flex items-start gap-1.5 border-t border-[#F2F4F6] px-5 py-3 text-[11px] leading-[1.55] text-[#8B95A1]">
        <Shield className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#8B95A1]" />
        <p>
          화면의 기준선과 매칭 규모는 투자 자문이 아닌 상품 구조 체험 예시입니다. 만기에 원금을
          돌려받는 구조이며 담보·발행 신용위험이 있고, 예금자보호 대상이 아닙니다. 지도는 실제 행정
          경계가 아닌 도식입니다.
        </p>
      </div>
    </section>
  );
}

/* =====================================================================
 * 작은 조각
 * ===================================================================== */

function KBadge({
  x,
  y,
  k,
  active,
  label,
  accent = "#03B26C",
}: {
  x: number;
  y: number;
  k: number;
  active: boolean;
  label?: string;
  accent?: string;
}) {
  const text = `K* ${formatKPct(k)}`;
  const w = label ? 84 : 66;
  const h = label ? 30 : 18;
  return (
    <g pointerEvents="none">
      <rect
        x={x - w / 2}
        y={y - h / 2}
        width={w}
        height={h}
        rx={label ? 8 : 9}
        fill={active ? accent : "#0A0A0E"}
        fillOpacity={active ? 1 : 0.85}
        stroke={active ? accent : "#3A4150"}
        strokeWidth="1"
      />
      {label ? (
        <>
          <text x={x} y={y - 2} textAnchor="middle" fill={active ? "#0A0A0E" : "#8B95A1"} fontSize="9" fontWeight={700}>
            {label}
          </text>
          <text
            x={x}
            y={y + 10}
            textAnchor="middle"
            fill={active ? "#0A0A0E" : "#FFFFFF"}
            fontSize="11"
            fontWeight={700}
            fontFamily='"JetBrains Mono", ui-monospace, monospace'
          >
            {text}
          </text>
        </>
      ) : (
        <text
          x={x}
          y={y + 4}
          textAnchor="middle"
          fill={active ? "#0A0A0E" : "#FFFFFF"}
          fontSize="11"
          fontWeight={700}
          fontFamily='"JetBrains Mono", ui-monospace, monospace'
        >
          {text}
        </text>
      )}
    </g>
  );
}

export function TierChip({ tier }: { tier: BusanOracleTier }) {
  const t1 = tier === "TIER_1";
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-[6px] px-1.5 py-0.5 font-mono text-[10.5px] font-bold ${
        t1 ? "bg-[#03B26C]/12 text-[#03B26C]" : "bg-[#FE9800]/15 text-[#D97706]"
      }`}
      title={t1 ? "표본이 충분한 공식 지수" : "공식 지수지만 표본이 적어 보수적으로 운영"}
    >
      <Gauge className="h-3 w-3" />
      {t1 ? "Tier 1" : "Tier 2"}
    </span>
  );
}
