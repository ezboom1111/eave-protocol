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

export interface PersonaRecommendation {
  marketId: string;
  side: "UP" | "DOWN";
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

  const preferred = preferredMarketId
    ? markets.find((m) => m.marketId === preferredMarketId)
    : undefined;
  let market = preferred;
  if (!market) {
    for (const r of persona.regions) {
      market = markets.find((m) => regionOf(m) === r);
      if (market) break;
    }
  }
  if (!market) market = markets[0];

  let side: "UP" | "DOWN";
  if (persona.side === "AUTO") {
    side = market.clearingKPct >= 2.0 ? "DOWN" : "UP";
  } else {
    side = persona.side;
  }

  const rawCancel =
    side === "UP" ? market.clearingKPct + 1.0 : market.clearingKPct - 1.0;
  const cancelLimitPct = Number(
    clamp(rawCancel, market.bandMinPct, market.bandMaxPct).toFixed(1)
  );

  const stats = calcExpectedStats(
    side === "UP" ? "up" : "down",
    market.clearingKPct,
    ASSUMED_MEAN_PCT,
    ASSUMED_SIGMA_PCT
  );

  const reason =
    side === "UP"
      ? `${market.shortLabel} 기준선 ${formatKPct(market.clearingKPct)}보다 지수가 더 오르면 이자가 최대 6.75%까지 커지고, ${formatKPct(
          cancelLimitPct
        )} 초과 시 자동 취소되도록 맞췄습니다.`
      : `${market.shortLabel} 기준선 ${formatKPct(market.clearingKPct)}보다 지수가 주춤하거나 내려갈수록 이자가 최대 6.75%까지 커져, 보유 자산과 반대 방향 이자 흐름을 만듭니다.`;

  return {
    marketId: market.marketId,
    side,
    amountKrw: clamp(Math.round(amountMan), AMOUNT_MIN, AMOUNT_MAX),
    cancelLimitPct,
    reason,
    market,
    expectedRatePct: stats.expectedRate,
    minRatePct: 0,
    maxRatePct: Number((HAEUNDAE_COHORT.netYieldPct * 2).toFixed(2)),
    zeroProbPct: stats.probZero,
    bankRatePct: bankDepositAfterTaxPct(),
  };
}

export interface PersonaWizardModalProps {
  open: boolean;
  onClose: () => void;
  markets: BusanMarketSummary[];
  onApplyRecommendation: (rec: PersonaRecommendation) => void;
  variant?: "modal" | "inline";
}

export default function PersonaWizardModal({
  open,
  onClose,
  markets,
  onApplyRecommendation,
  variant = "modal",
}: PersonaWizardModalProps) {
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [personaId, setPersonaId] = useState<PersonaId>("HOME_BUYER");
  const [amountMan, setAmountMan] = useState<number>(3000);
  const [preferredMarketId, setPreferredMarketId] = useState<string | null>(null);
  const dialogRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open || variant !== "modal") return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose, variant]);

  const persona = useMemo(
    () => PERSONAS.find((p) => p.id === personaId) ?? PERSONAS[0],
    [personaId]
  );

  const rec = useMemo(
    () => buildPersonaRecommendation(personaId, amountMan, markets, preferredMarketId),
    [amountMan, markets, personaId, preferredMarketId]
  );

  if (variant === "modal" && !open) return null;

  const content = (
    <div
      ref={dialogRef}
      role="dialog"
      aria-modal={variant === "modal" ? "true" : undefined}
      className="relative w-full max-w-[580px] overflow-hidden rounded-[24px] border border-white/[0.12] bg-[#0B0F18]/95 text-[#F1F5F9] shadow-[0_32px_90px_rgba(0,0,0,0.8)] backdrop-blur-2xl"
    >
      {/* Top Bar */}
      <div className="flex items-center justify-between border-b border-white/[0.08] px-6 py-4">
        <div className="flex items-center gap-2.5">
          <span className="flex h-7 w-7 items-center justify-center rounded-full border border-[#10E5A0]/40 bg-[#10E5A0]/15 text-[#70FFC0]">
            <Sparkles className="h-3.5 w-3.5" />
          </span>
          <div>
            <div className="text-[14.5px] font-semibold">10초 맞춤 회차 진단</div>
            <div className="font-mono text-[10.5px] text-[#64748B]">
              STEP 0{step} / 03 · 7개 부산 시장 자동 매칭
            </div>
          </div>
        </div>
        {variant === "modal" && (
          <button
            type="button"
            onClick={onClose}
            aria-label="닫기"
            className="flex h-8 w-8 items-center justify-center rounded-full border border-white/[0.08] text-[#94A3B8] transition hover:border-white/20 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        )}
      </div>

      {/* Progress Bar */}
      <div className="h-[2px] w-full bg-white/[0.05]">
        <div
          className="h-full bg-[#10E5A0] transition-all duration-300"
          style={{ width: `${(step / 3) * 100}%` }}
        />
      </div>

      {/* Body */}
      <div className="p-6">
        {step === 1 && (
          <div className="space-y-3">
            <div className="text-[16px] font-semibold tracking-[-0.01em]">
              지금 자금의 목적에 가장 가까운 상황을 고르세요
            </div>
            <div className="space-y-2.5">
              {PERSONAS.map((p) => {
                const active = p.id === personaId;
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => {
                      setPersonaId(p.id);
                      setPreferredMarketId(null);
                      setStep(2);
                    }}
                    className={`flex w-full items-start gap-3.5 rounded-[14px] border p-3.5 text-left transition ${
                      active
                        ? "border-[#10E5A0]/50 bg-[#10E5A0]/[0.08]"
                        : "border-white/[0.07] bg-[#0F1420]/70 hover:border-white/20 hover:bg-[#131A29]"
                    }`}
                  >
                    <span className="mt-0.5 text-[18px]">{p.emoji}</span>
                    <div className="min-w-0 flex-1">
                      <div className="text-[13.5px] font-semibold text-[#F1F5F9]">{p.title}</div>
                      <div className="mt-0.5 text-[12px] text-[#94A3B8]">{p.desc}</div>
                    </div>
                    <ArrowRight className="mt-1 h-4 w-4 shrink-0 text-[#64748B]" />
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {step === 2 && (
          <div className="space-y-5">
            <div className="flex items-center justify-between">
              <button
                type="button"
                onClick={() => setStep(1)}
                className="inline-flex items-center gap-1 text-[12px] font-medium text-[#94A3B8] hover:text-white"
              >
                <ChevronLeft className="h-3.5 w-3.5" /> 이전
              </button>
              <span className="rounded-full border border-white/[0.08] bg-white/[0.04] px-2.5 py-0.5 text-[11px] text-[#CBD5E1]">
                {persona.emoji} {persona.title}
              </span>
            </div>

            <div>
              <div className="flex items-baseline justify-between">
                <span className="text-[14px] font-semibold">예치 예정 금액 (1년 만기)</span>
                <span className="font-mono text-[22px] font-semibold tabular-nums text-[#70FFC0]">
                  {formatMan(amountMan)}
                </span>
              </div>
              <input
                type="range"
                min={AMOUNT_MIN}
                max={AMOUNT_MAX}
                step={100}
                value={amountMan}
                onChange={(e) => setAmountMan(Number(e.target.value))}
                className="eave-slider mt-3 w-full"
              />
              <div className="mt-3 grid grid-cols-5 gap-1.5">
                {AMOUNT_CHIPS.map((v) => (
                  <button
                    key={v}
                    type="button"
                    onClick={() => setAmountMan(v)}
                    className={`rounded-[9px] border py-1.5 font-mono text-[11.5px] font-semibold transition ${
                      amountMan === v
                        ? "border-[#10E5A0]/45 bg-[#10E5A0]/15 text-[#70FFC0]"
                        : "border-white/[0.07] bg-[#0F1420] text-[#94A3B8] hover:text-white"
                    }`}
                  >
                    {v === 10000 ? "1억" : `${v.toLocaleString()}만`}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <div className="text-[13px] font-semibold text-[#E1E2EA]">
                {persona.regionPrompt} 선택
              </div>
              <div className="mt-2.5 grid grid-cols-2 gap-2">
                {markets.map((m) => {
                  const isPicked =
                    preferredMarketId === m.marketId ||
                    (!preferredMarketId && rec?.marketId === m.marketId);
                  return (
                    <button
                      key={m.marketId}
                      type="button"
                      onClick={() => setPreferredMarketId(m.marketId)}
                      className={`flex items-center justify-between rounded-[11px] border px-3 py-2 text-left text-[12px] transition ${
                        isPicked
                          ? "border-[#10E5A0]/50 bg-[#10E5A0]/12 text-[#F1F5F9]"
                          : "border-white/[0.07] bg-[#0F1420] text-[#94A3B8] hover:border-white/20"
                      }`}
                    >
                      <span className="truncate font-medium">{m.shortLabel}</span>
                      <span className="ml-2 shrink-0 font-mono text-[11px] text-[#70FFC0]">
                        {formatKPct(m.clearingKPct)}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            <button
              type="button"
              onClick={() => setStep(3)}
              className="flex w-full items-center justify-center gap-2 rounded-[12px] bg-[#10E5A0] py-3 text-[13.5px] font-semibold text-[#042317] transition hover:brightness-110"
            >
              맞춤 회차 결과 보기
              <ArrowRight className="h-4 w-4" />
            </button>
          </div>
        )}

        {step === 3 && rec && (
          <div className="space-y-5">
            <div className="flex items-center justify-between">
              <button
                type="button"
                onClick={() => setStep(2)}
                className="inline-flex items-center gap-1 text-[12px] font-medium text-[#94A3B8] hover:text-white"
              >
                <ChevronLeft className="h-3.5 w-3.5" /> 금액·권역 바꾸기
              </button>
              <span className="font-mono text-[11px] text-[#70FFC0]">
                {rec.market.oracleTier} · K* {formatKPct(rec.market.clearingKPct)}
              </span>
            </div>

            {/* Recommendation Summary Card */}
            <div className="rounded-[16px] border border-[#10E5A0]/35 bg-[#10E5A0]/[0.06] p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="text-[11.5px] font-medium text-[#94A3B8]">추천 회차 조합</div>
                  <div className="mt-0.5 text-[18px] font-semibold text-[#F1F5F9]">
                    {rec.market.shortLabel} ·{" "}
                    <span className={rec.side === "UP" ? "text-[#70FFC0]" : "text-[#AAC7FF]"}>
                      {rec.side === "UP" ? "▲ 오름 쪽" : "▼ 내림 쪽"}
                    </span>
                  </div>
                </div>
                <div className="text-right font-mono">
                  <div className="text-[11px] text-[#94A3B8]">예치 원금</div>
                  <div className="text-[17px] font-semibold text-[#F1F5F9]">
                    {formatMan(rec.amountKrw)}
                  </div>
                </div>
              </div>
              <p className="mt-3 text-[12.5px] leading-[1.6] text-[#CBD5E1]">{rec.reason}</p>
            </div>

            {/* 3 Honest Range Tiles vs Bank 3.07% */}
            <div className="grid grid-cols-3 gap-2.5 font-mono">
              <div className="rounded-[12px] border border-white/[0.07] bg-[#0F1420] p-3.5">
                <div className="font-sans text-[11px] text-[#94A3B8]">최저 이자</div>
                <div className="mt-1 text-[18px] font-semibold text-[#F1F5F9]">0.00%</div>
                <div className="mt-0.5 font-sans text-[10px] text-[#64748B]">
                  발생 확률 약 {rec.zeroProbPct.toFixed(1)}%
                </div>
              </div>
              <div className="rounded-[12px] border border-[#10E5A0]/25 bg-[#0F1420] p-3.5">
                <div className="font-sans text-[11px] text-[#94A3B8]">기대 수익률</div>
                <div className="mt-1 text-[18px] font-semibold text-[#70FFC0]">
                  {rec.expectedRatePct.toFixed(2)}%
                </div>
                <div className="mt-0.5 font-sans text-[10px] text-[#64748B]">
                  예금 세후 {rec.bankRatePct.toFixed(2)}%
                </div>
              </div>
              <div className="rounded-[12px] border border-white/[0.07] bg-[#0F1420] p-3.5">
                <div className="font-sans text-[11px] text-[#94A3B8]">최대 상한</div>
                <div className="mt-1 text-[18px] font-semibold text-[#F1F5F9]">
                  {rec.maxRatePct.toFixed(2)}%
                </div>
                <div className="mt-0.5 font-sans text-[10px] text-[#64748B]">±10%p 도달 시</div>
              </div>
            </div>

            <div className="flex items-start gap-2 rounded-[12px] border border-white/[0.06] bg-white/[0.02] p-3 text-[11px] leading-[1.55] text-[#94A3B8]">
              <Shield className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#10E5A0]" />
              <span>
                투자 권유가 아닌 구조 시뮬레이션입니다. 만기에 원금을 돌려받는 구조이며 담보
                국채·발행사 신용위험이 존재하고 예금자보호 대상이 아닙니다.
              </span>
            </div>

            <button
              type="button"
              onClick={() =>
                onApplyRecommendation({
                  marketId: rec.marketId,
                  side: rec.side,
                  amountKrw: rec.amountKrw,
                  cancelLimitPct: rec.cancelLimitPct,
                  reason: rec.reason,
                })
              }
              className="flex w-full items-center justify-center gap-2 rounded-[12px] bg-[#10E5A0] py-3.5 text-[13.5px] font-semibold text-[#042317] shadow-[0_0_24px_rgba(16,229,160,0.25)] transition hover:brightness-110"
            >
              이 조건으로 시뮬레이터·오더북 열기
              <ArrowRight className="h-4 w-4" />
            </button>
          </div>
        )}
      </div>
    </div>
  );

  if (variant === "inline") return content;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-md"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      {content}
    </div>
  );
}
