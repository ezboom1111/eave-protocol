"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { ArrowRight, ChevronLeft, Shield, Sparkles, X } from "lucide-react";
import { bankDepositAfterTaxPct, calcExpectedStats, HAEUNDAE_COHORT } from "@/lib/eave-math";
import {
  formatKPct,
  resolveBusanRegion,
  type BusanMarketSummary,
  type BusanRegionKey,
} from "./BusanDistrictMap";

/* =====================================================================
 * 타입
 * ===================================================================== */

export interface PersonaRecommendation {
  marketId: string;
  side: "UP" | "DOWN";
  /** 만 원 단위 (예: 3000 = 3,000만 원). 기존 /api/orders 의 amountKrw 관례와 같다 */
  amountKrw: number;
  cancelLimitPct: number;
  reason: string;
}

export type PersonaId = "HOME_BUYER" | "JEONSE" | "SHOP_FOUNDER" | "OWNER" | "SAFE_YIELD";

interface PersonaDef {
  id: PersonaId;
  emoji: string;
  title: string;
  desc: string;
  regions: BusanRegionKey[];
  side: "UP" | "DOWN" | "AUTO";
  regionPrompt: string;
}

export const PERSONAS: PersonaDef[] = [
  {
    id: "HOME_BUYER",
    emoji: "🏠",
    title: "1~2년 뒤 부산 내 집 마련 계약금 대기",
    desc: "계약금을 모으는 동안 사려는 동네 아파트 흐름에 이자를 붙여 보고 싶어요.",
    regions: ["HAEUNDAE", "SUYEONG_NAM"],
    side: "UP",
    regionPrompt: "집을 보고 있는 권역",
  },
  {
    id: "JEONSE",
    emoji: "🔑",
    title: "전세 만기·갱신 자금 1년 보관",
    desc: "1년 뒤 쓸 보증금을 동네 하나가 아니라 부산 전체 흐름에 맡겨 보고 싶어요.",
    regions: ["BUSAN_ALL", "BUSANJIN_DONGNAE"],
    side: "UP",
    regionPrompt: "관심 권역",
  },
  {
    id: "SHOP_FOUNDER",
    emoji: "🏪",
    title: "부산 상가 창업·임차 준비 자영업자",
    desc: "서면·센텀 상권의 임대·수익 흐름에 연결된 회차가 궁금해요.",
    regions: ["RETAIL_PIN"],
    side: "UP",
    regionPrompt: "관심 상권",
  },
  {
    id: "OWNER",
    emoji: "🏢",
    title: "이미 부산에 1주택/상가 보유 중",
    desc: "가진 자산과 반대 방향으로 이자를 받아 시장이 주춤할 때를 대비하고 싶어요.",
    regions: ["HAEUNDAE"],
    side: "DOWN",
    regionPrompt: "보유 중인 권역",
  },
  {
    id: "SAFE_YIELD",
    emoji: "💼",
    title: "목돈 안전 수익 추구 (부산 외 거주)",
    desc: "부산에 살지 않지만, 이자 범위가 정해진 상품에 목돈을 맡겨 보고 싶어요.",
    regions: ["OFFICE_PIN", "GANGSEO"],
    side: "AUTO",
    regionPrompt: "관심 시장",
  },
];

const AMOUNT_MIN = 500;
const AMOUNT_MAX = 10000;
const AMOUNT_CHIPS = [500, 1000, 3000, 5000, 10000];

/** 기존 시뮬레이터와 같은 가정: 1년 지수 변동 평균 +2.0%, 표준편차 6.0% */
const ASSUMED_MEAN_PCT = 2.0;
const ASSUMED_SIGMA_PCT = 6.0;

function formatMan(man: number): string {
  if (man >= 10000) {
    const eok = Math.floor(man / 10000);
    const rest = Math.round(man - eok * 10000);
    return rest === 0 ? `${eok}억 원` : `${eok}억 ${rest.toLocaleString()}만 원`;
  }
  const r = Math.round(man * 10) / 10;
  return `${r.toLocaleString(undefined, { maximumFractionDigits: 1 })}만 원`;
}

function clamp(v: number, lo: number, hi: number) {
  return Math.max(lo, Math.min(hi, v));
}

/* =====================================================================
 * 추천 계산 (순수 함수, 테스트·다른 화면에서도 재사용 가능)
 * ===================================================================== */

export interface PersonaRecommendationDetail extends PersonaRecommendation {
  market: BusanMarketSummary;
  expectedRatePct: number;
  minRatePct: number;
  maxRatePct: number;
  zeroProbPct: number;
  bankRatePct: number;
}

export function buildPersonaRecommendation(
  personaId: PersonaId,
  amountMan: number,
  markets: BusanMarketSummary[],
  preferredMarketId: string | null,
  regionOf: (m: BusanMarketSummary) => BusanRegionKey | null = resolveBusanRegion
): PersonaRecommendationDetail | null {
  if (markets.length === 0) return null;
  const persona = PERSONAS.find((p) => p.id === personaId) ?? PERSONAS[0];

  const preferred = preferredMarketId ? markets.find((m) => m.marketId === preferredMarketId) : undefined;
  let market = preferred;
  if (!market) {
    for (const r of persona.regions) {
      market = markets.find((m) => regionOf(m) === r);
      if (market) break;
    }
  }
  if (!market) market = markets[0];

  const netRate = HAEUNDAE_COHORT.netRate;
  const band = HAEUNDAE_COHORT.settlementBand;
  const statsOf = (side: "up" | "down") =>
    calcExpectedStats(side, market!.clearingKPct, ASSUMED_MEAN_PCT, ASSUMED_SIGMA_PCT, netRate, band);

  let side: "UP" | "DOWN";
  if (persona.side === "AUTO") {
    const up = statsOf("up");
    const down = statsOf("down");
    side = down.probZero + 1e-9 < up.probZero ? "DOWN" : "UP";
  } else {
    side = persona.side;
  }
  const stats = statsOf(side === "UP" ? "up" : "down");

  const rawLimit = side === "UP" ? market.clearingKPct + 1.0 : market.clearingKPct - 1.0;
  const cancelLimitPct =
    Math.round(clamp(rawLimit, market.bandMinPct, Math.max(market.bandMinPct, market.bandMaxPct)) * 10) / 10;

  const k = formatKPct(market.clearingKPct);
  const sideText = side === "UP" ? "▲ 오름" : "▼ 내림";
  const chosen = preferred ? "고르신 " : "";
  let reason: string;
  switch (persona.id) {
    case "HOME_BUYER":
      reason = `${chosen}${market.shortLabel} ${sideText}: 집을 보고 있는 권역의 아파트 지수가 기준선 ${k}보다 더 오르면 이자가 커지는 쪽입니다. 계약금을 모으는 1~2년 동안 시장 흐름에 맞춰 보너스 이자를 받는 구조이며, 집값 상승분 자체를 메워 주지는 않습니다.`;
      break;
    case "JEONSE":
      reason = `${chosen}${market.shortLabel} ${sideText}: 1년 뒤 쓸 보증금을 동네 하나에 걸지 않고 넓은 지수에 연결합니다. 기준선 ${k}보다 오르면 이자가 커지고, 내리면 이자가 줄어 최저 0%가 됩니다.`;
      break;
    case "SHOP_FOUNDER":
      reason = `${chosen}${market.shortLabel} ${sideText}: 상가 임대·수익 흐름을 담은 공식 지수에 연결됩니다. 상권이 살아나 지수가 기준선 ${k}보다 오르면 이자가 커져, 창업을 준비하는 동안 상권 흐름을 이자로 체감해 볼 수 있습니다.`;
      break;
    case "OWNER":
      reason = `${chosen}${market.shortLabel} ${sideText}: 이미 가진 집·상가는 시세가 오르면 자산이 늘어납니다. 이자는 반대로 받아 시장이 기준선 ${k}보다 주춤하거나 내릴 때 이자가 커지도록 짠 보수적 예시입니다.`;
      break;
    default:
      reason = `${chosen}${market.shortLabel} ${sideText}: 부산에 살지 않아도 공식 지수 하나에 연결된 회차입니다. 이자는 연 0%~${(netRate * 2).toFixed(2)}% 안에서 정해지며, 두 방향 중 이자 0% 가능성이 더 낮은 쪽을 골랐습니다.`;
  }

  return {
    marketId: market.marketId,
    side,
    amountKrw: Math.round(clamp(amountMan, AMOUNT_MIN, AMOUNT_MAX)),
    cancelLimitPct,
    reason,
    market,
    expectedRatePct: stats.expectedRate,
    minRatePct: stats.minRate,
    maxRatePct: stats.maxRate,
    zeroProbPct: stats.probZero,
    bankRatePct: bankDepositAfterTaxPct(),
  };
}

/* =====================================================================
 * 컴포넌트
 * ===================================================================== */

export interface PersonaWizardModalProps {
  open: boolean;
  onClose: () => void;
  markets: BusanMarketSummary[];
  onApplyRecommendation: (rec: PersonaRecommendation) => void;
  /** "modal"(기본): 화면 위에 띄움 · "inline": 페이지 안 카드로 항상 보임 (open 무시) */
  variant?: "modal" | "inline";
  regionOf?: (m: BusanMarketSummary) => BusanRegionKey | null;
  className?: string;
}

type Step = 1 | 2 | 3;

export default function PersonaWizardModal({
  open,
  onClose,
  markets,
  onApplyRecommendation,
  variant = "modal",
  regionOf = resolveBusanRegion,
  className = "",
}: PersonaWizardModalProps) {
  const [step, setStep] = useState<Step>(1);
  const [personaId, setPersonaId] = useState<PersonaId | null>(null);
  const [amountMan, setAmountMan] = useState<number>(3000);
  const [preferredMarketId, setPreferredMarketId] = useState<string | null>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  const isModal = variant === "modal";
  const visible = isModal ? open : true;

  // 다시 열면 처음 단계부터
  useEffect(() => {
    if (isModal && open) setStep(1);
  }, [isModal, open]);

  // ESC 닫기 · 배경 스크롤 잠금 · 첫 포커스
  useEffect(() => {
    if (!isModal || !open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    panelRef.current?.focus();
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = prevOverflow;
    };
  }, [isModal, open, onClose]);

  const persona = PERSONAS.find((p) => p.id === personaId) ?? null;

  const rec = useMemo(
    () =>
      personaId ? buildPersonaRecommendation(personaId, amountMan, markets, preferredMarketId, regionOf) : null,
    [personaId, amountMan, markets, preferredMarketId, regionOf]
  );

  // 2단계 권역 목록: 이 상황에 맞는 시장을 앞에
  const orderedMarkets = useMemo(() => {
    if (!persona) return markets;
    const rank = (m: BusanMarketSummary) => {
      const r = regionOf(m);
      const i = r ? persona.regions.indexOf(r) : -1;
      return i === -1 ? 99 : i;
    };
    return [...markets].sort((a, b) => rank(a) - rank(b));
  }, [markets, persona, regionOf]);

  if (!visible) return null;

  const pickPersona = (id: PersonaId) => {
    setPersonaId(id);
    setPreferredMarketId(null);
    setStep(2);
  };

  const apply = () => {
    if (!rec) return;
    onApplyRecommendation({
      marketId: rec.marketId,
      side: rec.side,
      amountKrw: rec.amountKrw,
      cancelLimitPct: rec.cancelLimitPct,
      reason: rec.reason,
    });
    if (isModal) onClose();
  };

  const body = (
    <div
      ref={panelRef}
      tabIndex={-1}
      className={`relative w-full bg-white outline-none ${
        isModal
          ? "max-h-[92vh] max-w-[760px] overflow-y-auto rounded-[24px] shadow-[0_24px_64px_rgba(10,10,14,0.35)]"
          : `overflow-hidden rounded-[20px] border border-[#E5E8EB] ${className}`
      }`}
    >
      {/* 헤더 (모달에서만 위에 붙어 있게) */}
      <div
        className={`border-b border-[#F2F4F6] bg-white/95 px-5 pb-3 pt-4 backdrop-blur sm:px-6 ${
          isModal ? "sticky top-0 z-10" : ""
        }`}
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-1.5 font-mono text-[10.5px] font-bold text-[#03B26C]">
              <Sparkles className="h-3.5 w-3.5" />
              10초 상황 진단
            </div>
            <h2 id="persona-wizard-title" className="mt-0.5 text-[18px] font-bold text-[#191F28]">
              내 상황에 맞는 부산 회차 찾기
            </h2>
          </div>
          {isModal && (
            <button
              onClick={onClose}
              aria-label="닫기"
              className="rounded-full p-1.5 text-[#8B95A1] transition hover:bg-[#F2F4F6] hover:text-[#191F28]"
            >
              <X className="h-5 w-5" />
            </button>
          )}
        </div>
        {/* 단계 표시 */}
        <ol className="mt-3 grid grid-cols-3 gap-1.5">
          {(["내 상황", "금액·권역", "맞춤 추천"] as const).map((label, i) => {
            const n = (i + 1) as Step;
            const done = step > n;
            const active = step === n;
            return (
              <li key={label}>
                <button
                  disabled={n === 1 ? false : !personaId}
                  onClick={() => personaId && setStep(n)}
                  className="w-full text-left disabled:cursor-not-allowed"
                >
                  <div
                    className={`h-1 rounded-full ${active || done ? "bg-[#191F28]" : "bg-[#E5E8EB]"}`}
                  />
                  <div
                    className={`mt-1.5 text-[11.5px] font-bold ${
                      active ? "text-[#191F28]" : done ? "text-[#4E5968]" : "text-[#8B95A1]"
                    }`}
                  >
                    <span className="font-mono">{n}</span> {label}
                  </div>
                </button>
              </li>
            );
          })}
        </ol>
      </div>

      <div className="px-5 py-5 sm:px-6">
        {/* ---------- 1단계 ---------- */}
        {step === 1 && (
          <div>
            <p className="text-[13px] text-[#4E5968]">지금 가장 가까운 상황 하나를 고르세요.</p>
            <div className="mt-3 grid gap-2">
              {PERSONAS.map((p) => {
                const active = personaId === p.id;
                return (
                  <button
                    key={p.id}
                    onClick={() => pickPersona(p.id)}
                    aria-pressed={active}
                    className={`flex items-center gap-3 rounded-[16px] border-2 p-3.5 text-left transition ${
                      active ? "border-[#191F28] bg-[#F9FAFB]" : "border-[#E5E8EB] hover:border-[#C9CED6]"
                    }`}
                  >
                    <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[14px] bg-[#F2F4F6] text-[22px]">
                      {p.emoji}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-[14px] font-bold text-[#191F28]">{p.title}</span>
                      <span className="mt-0.5 block text-[12px] text-[#8B95A1]">{p.desc}</span>
                    </span>
                    <span
                      className={`shrink-0 rounded-[8px] px-2 py-1 font-mono text-[11px] font-bold ${
                        p.side === "UP"
                          ? "bg-[#F04452]/10 text-[#F04452]"
                          : p.side === "DOWN"
                          ? "bg-[#3182F6]/10 text-[#3182F6]"
                          : "bg-[#F2F4F6] text-[#4E5968]"
                      }`}
                    >
                      {p.side === "UP" ? "▲ 오름" : p.side === "DOWN" ? "▼ 내림" : "자동"}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* ---------- 2단계 ---------- */}
        {step === 2 && persona && (
          <div className="space-y-5">
            <div className="flex items-center gap-2 rounded-[12px] bg-[#F9FAFB] px-3 py-2 text-[12.5px] text-[#4E5968]">
              <span className="text-[18px]">{persona.emoji}</span>
              <span className="font-bold text-[#191F28]">{persona.title}</span>
            </div>

            <div>
              <div className="flex items-center justify-between">
                <label htmlFor="persona-amount" className="text-[13px] font-bold text-[#191F28]">
                  맡겨 볼 목돈
                </label>
                <span className="font-mono text-[20px] font-bold tabular-nums text-[#191F28]">
                  {formatMan(amountMan)}
                </span>
              </div>
              <input
                id="persona-amount"
                type="range"
                min={AMOUNT_MIN}
                max={AMOUNT_MAX}
                step={100}
                value={amountMan}
                onChange={(e) => setAmountMan(Number(e.target.value))}
                className="mt-2 w-full accent-[#191F28]"
              />
              <div className="mt-2 grid grid-cols-5 gap-1.5">
                {AMOUNT_CHIPS.map((v) => (
                  <button
                    key={v}
                    onClick={() => setAmountMan(v)}
                    className={`rounded-[9px] py-1.5 font-mono text-[11.5px] font-bold transition ${
                      amountMan === v ? "bg-[#191F28] text-white" : "bg-[#F2F4F6] text-[#4E5968] hover:bg-[#E5E8EB]"
                    }`}
                  >
                    {v >= 10000 ? "1억" : `${v.toLocaleString()}만`}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <div className="text-[13px] font-bold text-[#191F28]">{persona.regionPrompt}</div>
              <div className="mt-2 grid gap-1.5 sm:grid-cols-2">
                <button
                  onClick={() => setPreferredMarketId(null)}
                  aria-pressed={preferredMarketId === null}
                  className={`rounded-[12px] border px-3 py-2.5 text-left transition sm:col-span-2 ${
                    preferredMarketId === null
                      ? "border-[#03B26C] bg-[#03B26C]/[0.06]"
                      : "border-[#E5E8EB] hover:border-[#C9CED6]"
                  }`}
                >
                  <span className="text-[12.5px] font-bold text-[#191F28]">추천에 맡기기</span>
                  <span className="ml-1.5 text-[11.5px] text-[#8B95A1]">상황에 맞는 회차를 골라 드려요</span>
                </button>
                {orderedMarkets.map((m) => {
                  const r = regionOf(m);
                  const fits = !!r && persona.regions.includes(r);
                  const active = preferredMarketId === m.marketId;
                  return (
                    <button
                      key={m.marketId}
                      onClick={() => setPreferredMarketId(m.marketId)}
                      aria-pressed={active}
                      className={`flex items-center justify-between gap-2 rounded-[12px] border px-3 py-2 text-left transition ${
                        active ? "border-[#191F28] bg-[#F9FAFB]" : "border-[#E5E8EB] hover:border-[#C9CED6]"
                      }`}
                    >
                      <span className="min-w-0">
                        <span className="flex items-center gap-1.5">
                          <span className="truncate text-[12.5px] font-bold text-[#191F28]">{m.shortLabel}</span>
                          {fits && (
                            <span className="rounded-[5px] bg-[#03B26C]/12 px-1 py-px text-[9.5px] font-bold text-[#03B26C]">
                              추천
                            </span>
                          )}
                        </span>
                        <span className="block truncate text-[10.5px] text-[#8B95A1]">{m.districtLabel}</span>
                      </span>
                      <span className="shrink-0 font-mono text-[12px] font-bold tabular-nums text-[#4E5968]">
                        {formatKPct(m.clearingKPct)}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="flex gap-2">
              <button
                onClick={() => setStep(1)}
                className="inline-flex items-center gap-1 rounded-[12px] border border-[#E5E8EB] px-3.5 py-2.5 text-[13px] font-bold text-[#4E5968] transition hover:bg-[#F2F4F6]"
              >
                <ChevronLeft className="h-4 w-4" />
                이전
              </button>
              <button
                onClick={() => setStep(3)}
                disabled={markets.length === 0}
                className="flex flex-1 items-center justify-center gap-1.5 rounded-[12px] bg-[#191F28] py-2.5 text-[13px] font-bold text-white transition hover:bg-[#333D4B] disabled:opacity-50"
              >
                맞춤 추천 보기
                <ArrowRight className="h-4 w-4" />
              </button>
            </div>
          </div>
        )}

        {/* ---------- 3단계 ---------- */}
        {step === 3 && persona && (
          <div>
            {rec ? (
              <ResultView rec={rec} amountMan={amountMan} onBack={() => setStep(2)} onApply={apply} />
            ) : (
              <div className="rounded-[14px] border border-dashed border-[#E5E8EB] p-6 text-center text-[12.5px] text-[#8B95A1]">
                추천할 부산 시장 데이터가 아직 없습니다.
              </div>
            )}
          </div>
        )}
      </div>

      {/* 고지 */}
      <div className="flex items-start gap-1.5 border-t border-[#F2F4F6] bg-[#F9FAFB] px-5 py-3 text-[11px] leading-[1.55] text-[#8B95A1] sm:px-6">
        <Shield className="mt-0.5 h-3.5 w-3.5 shrink-0" />
        <p>
          투자 자문이 아닌 상품 구조 체험용 시뮬레이션이며, 만기에 원금을 돌려받는 구조(담보·발행 신용위험
          존재, 예금자보호 비대상)입니다.
        </p>
      </div>
    </div>
  );

  if (!isModal) return body;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#0A0A0E]/60 p-3 backdrop-blur-[2px] sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-labelledby="persona-wizard-title"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      {body}
    </div>
  );
}

/* =====================================================================
 * 3단계 결과 화면
 * ===================================================================== */

function ResultView({
  rec,
  amountMan,
  onBack,
  onApply,
}: {
  rec: PersonaRecommendationDetail;
  amountMan: number;
  onBack: () => void;
  onApply: () => void;
}) {
  const up = rec.side === "UP";
  const sideColor = up ? "#F04452" : "#3182F6";
  const maxRate = rec.maxRatePct;
  const interestOf = (rate: number) => (amountMan * rate) / 100;
  const bankInterest = interestOf(rec.bankRatePct);
  const pos = (rate: number) => `${clamp(rate / maxRate, 0, 1) * 100}%`;

  return (
    <div className="space-y-4">
      {/* 추천 카드 */}
      <div className="overflow-hidden rounded-[18px] bg-[#0A0A0E] text-white">
        <div className="flex flex-wrap items-center justify-between gap-3 p-4">
          <div className="min-w-0">
            <div className="font-mono text-[10.5px] font-bold text-[#03B26C]">추천 회차</div>
            <div className="truncate text-[17px] font-bold">{rec.market.title}</div>
            <div className="truncate text-[11.5px] text-white/55">{rec.market.indexName}</div>
          </div>
          <div className="flex items-center gap-3">
            <div className="text-right">
              <div className="text-[10px] text-white/50">기준선 K*</div>
              <div className="font-mono text-[18px] font-bold tabular-nums">{formatKPct(rec.market.clearingKPct)}</div>
            </div>
            <div
              className="rounded-[12px] px-3 py-2 text-center"
              style={{ backgroundColor: `${sideColor}26`, color: sideColor }}
            >
              <div className="text-[15px] font-bold">{up ? "▲ 오름" : "▼ 내림"}</div>
              <div className="font-mono text-[10px] text-white/70">{formatMan(rec.amountKrw)}</div>
            </div>
          </div>
        </div>
        <p className="border-t border-white/10 px-4 py-3 text-[12.5px] leading-[1.65] text-white/80">{rec.reason}</p>
      </div>

      {/* 최저·기대·최대 */}
      <div>
        <div className="flex items-baseline justify-between">
          <div className="text-[13px] font-bold text-[#191F28]">1년 뒤 받을 이자 예시</div>
          <div className="text-[10.5px] text-[#8B95A1]">원금 {formatMan(amountMan)} 기준</div>
        </div>
        <div className="mt-2 grid grid-cols-3 gap-2">
          {[
            { label: "최저", rate: rec.minRatePct, note: "이자 0원, 원금은 만기 상환 구조" },
            { label: "기대", rate: rec.expectedRatePct, note: "아래 가정의 평균" },
            { label: "최대", rate: rec.maxRatePct, note: "정산 밴드 끝까지 맞을 때" },
          ].map((c) => (
            <div
              key={c.label}
              className={`rounded-[14px] border p-3 ${
                c.label === "기대" ? "border-[#191F28] bg-[#F9FAFB]" : "border-[#E5E8EB]"
              }`}
            >
              <div className="text-[11px] font-semibold text-[#8B95A1]">{c.label}</div>
              <div className="mt-0.5 font-mono text-[18px] font-bold tabular-nums text-[#191F28]">
                연 {c.rate.toFixed(2)}%
              </div>
              <div className="font-mono text-[12px] font-bold tabular-nums" style={{ color: sideColor }}>
                +{formatMan(interestOf(c.rate))}
              </div>
              <div className="mt-1 text-[10px] leading-[1.4] text-[#8B95A1]">{c.note}</div>
            </div>
          ))}
        </div>

        {/* 범위 막대: 0% ~ 최대, 기대와 예금 표시 */}
        <div className="mt-4 px-1">
          <div className="relative h-2.5 rounded-full bg-gradient-to-r from-[#F2F4F6] to-[#E5E8EB]">
            <div
              className="absolute inset-y-0 left-0 rounded-full"
              style={{ width: pos(rec.expectedRatePct), backgroundColor: sideColor, opacity: 0.85 }}
            />
            <div
              className="absolute top-1/2 h-5 w-0.5 -translate-y-1/2 bg-[#03B26C]"
              style={{ left: pos(rec.bankRatePct) }}
              title="예금 세후 금리"
            />
          </div>
          <div className="relative mt-1.5 h-4 font-mono text-[10px] tabular-nums">
            <span className="absolute left-0 text-[#8B95A1]">0%</span>
            <span className="absolute -translate-x-1/2 font-bold text-[#03B26C]" style={{ left: pos(rec.bankRatePct) }}>
              예금 {rec.bankRatePct.toFixed(2)}%
            </span>
            <span className="absolute right-0 text-[#8B95A1]">{maxRate.toFixed(2)}%</span>
          </div>
        </div>
      </div>

      {/* 예금 비교 */}
      <div className="grid gap-2 sm:grid-cols-2">
        <div className="rounded-[14px] border border-[#E5E8EB] p-3">
          <div className="text-[11px] font-semibold text-[#8B95A1]">같은 돈을 예금에 (세후 연 {rec.bankRatePct.toFixed(2)}%)</div>
          <div className="mt-0.5 font-mono text-[16px] font-bold tabular-nums text-[#191F28]">
            +{formatMan(bankInterest)}
          </div>
          <div className="text-[10.5px] text-[#8B95A1]">확정 이자 · 예금자보호 대상</div>
        </div>
        <div className="rounded-[14px] border border-[#E5E8EB] p-3">
          <div className="text-[11px] font-semibold text-[#8B95A1]">이 회차 기대 이자와 차이</div>
          <div
            className="mt-0.5 font-mono text-[16px] font-bold tabular-nums"
            style={{ color: rec.expectedRatePct >= rec.bankRatePct ? "#03B26C" : "#FE9800" }}
          >
            {rec.expectedRatePct >= rec.bankRatePct ? "+" : "−"}
            {formatMan(Math.abs(interestOf(rec.expectedRatePct) - bankInterest))}
          </div>
          <div className="text-[10.5px] text-[#8B95A1]">
            이자 0%가 될 가능성 약 {rec.zeroProbPct.toFixed(1)}%
          </div>
        </div>
      </div>

      <div className="rounded-[12px] bg-[#F9FAFB] px-3 py-2.5 text-[11.5px] leading-[1.6] text-[#4E5968]">
        <span className="font-bold text-[#191F28]">주문에 같이 들어가는 조건</span> · 자동 취소선{" "}
        <span className="font-mono font-bold">{formatKPct(rec.cancelLimitPct)}</span>
        {up ? " (확정 기준선이 이보다 높으면 취소·환불)" : " (확정 기준선이 이보다 낮으면 취소·환불)"}
        <br />
        기대 이자는 1년 지수 변동 평균 {formatKPct(ASSUMED_MEAN_PCT)}, 표준편차 {ASSUMED_SIGMA_PCT.toFixed(1)}%를 가정한
        계산이며 실제 결과는 다를 수 있습니다.
      </div>

      <div className="flex gap-2">
        <button
          onClick={onBack}
          className="inline-flex items-center gap-1 rounded-[12px] border border-[#E5E8EB] px-3.5 py-3 text-[13px] font-bold text-[#4E5968] transition hover:bg-[#F2F4F6]"
        >
          <ChevronLeft className="h-4 w-4" />
          조건 바꾸기
        </button>
        <button
          onClick={onApply}
          className="flex flex-1 items-center justify-center gap-1.5 rounded-[12px] bg-[#191F28] py-3 text-[13.5px] font-bold text-white transition hover:bg-[#333D4B]"
        >
          이 조건으로 시뮬레이터·오더북 바로 열기
          <ArrowRight className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
}
