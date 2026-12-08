"use client";

import React, { useState, useMemo, useEffect } from "react";
import {
  Lock,
  ExternalLink,
  CheckCircle2,
  PauseCircle,
  ShieldAlert,
  ChevronDown,
  ChevronUp,
  ArrowUpRight,
  Sparkles,
  Building2,
  Ban,
} from "lucide-react";
import {
  Side,
  HAEUNDAE_COHORT,
  CLEARING_SCENARIOS,
  calcMaturityRate,
  calcExpectedStats,
} from "@/lib/eave-math";
import { PayoffChart } from "@/components/PayoffChart";

export interface DevnetStep {
  step: number;
  id: string;
  title: string;
  status: string;
  signature: string;
  secondarySignature?: string;
  failSignature?: string;
  url: string;
  failUrl?: string;
  errorCode?: string;
  detail: string;
}

export interface DevnetProofs {
  mode: string;
  cluster: string;
  generatedAt: string;
  disclaimer: string;
  accounts: {
    operator: string;
    kycUp: string;
    kycDown: string;
    nonKyc: string;
  };
  mints: Record<string, string>;
  steps: DevnetStep[];
}

const RULES_ACCORDION = [
  {
    num: "01",
    title: "모집 중 철회 금지 · 마감 때 기준선 확정",
    body: "공모주 희망 밴드(+0.0%~+4.0%)처럼 마감 시점에 1:1 매칭이 가장 큰 기준선으로 확정됩니다. 모집 중 허수 예치·철회 조작을 원천 차단합니다.",
  },
  {
    num: "02",
    title: "남는 쪽은 비례 배정, 초과분 즉시 환불",
    body: "한쪽으로 수요가 쏠리면 기준선이 먼저 이동해 반대편을 부르고, 그래도 남는 초과 신청분은 공모주처럼 비례 배정 후 즉시 환불합니다. 최소 규모 미달 시 회차를 취소합니다.",
  },
  {
    num: "03",
    title: "실거래가격지수 최초 확정치만 사용",
    body: "반복매매 지수는 시간이 지나며 과거 수치가 소급 수정될 수 있습니다. Eave는 한국부동산원 공동주택 실거래가격지수의 '최초 확정 공표치'만 불변 정산 기준으로 사용합니다.",
  },
  {
    num: "04",
    title: "관측월 시작 전 O(1) 전송 일시정지",
    body: "계약 후 30일 실거래 신고 데이터를 긁어 선행 매매하는 봇을 막기 위해, 관측월 시작과 동시에 Solana Token-2022 PausableConfig 단일 명령(1,683 CU)으로 전송을 멈춥니다.",
  },
  {
    num: "05",
    title: "이자 바닥 0% · 수수료는 발생 이자의 10%",
    body: "어떤 집값에서도 오름+내림 합계 이자는 정확히 순국채 이자의 2배(6.75%)로 고정됩니다. 저금리 시 원금 침식을 막기 위해 고정 bp가 아닌 '발생 이자의 10%'만 수취합니다.",
  },
];

export function EaveInteractiveApp({ proofs }: { proofs: DevnetProofs }) {
  const [activeScreen, setActiveScreen] = useState<1 | 2 | 3>(1);
  const [side, setSide] = useState<Side>("up");
  const [amountMan, setAmountMan] = useState<number>(3000);
  const [scenarioIdx, setScenarioIdx] = useState<number>(1); // 완만 쏠림 +2.3% (Devnet 회차)
  const [houseReturn, setHouseReturn] = useState<number>(5.1);
  const [cancelToggle, setCancelToggle] = useState<boolean>(true);
  const [openRule, setOpenRule] = useState<number>(0);
  const [showRawMemo, setShowRawMemo] = useState<boolean>(false);
  const [waitlistEmail, setWaitlistEmail] = useState<string>("");
  const [waitlistDone, setWaitlistDone] = useState<boolean>(false);
  const [waitlistCount, setWaitlistCount] = useState<number>(0);

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem("eave_waitlist_count");
      if (saved) setWaitlistCount(Number(saved) || 0);
    } catch {
      // ignore
    }
  }, []);

  const scenario = CLEARING_SCENARIOS[scenarioIdx];
  const clearingK = scenario.clearingK;

  const maturityRate = useMemo(
    () => calcMaturityRate(side, houseReturn, clearingK),
    [side, houseReturn, clearingK]
  );

  const counterRate = useMemo(
    () => calcMaturityRate(side === "up" ? "down" : "up", houseReturn, clearingK),
    [side, houseReturn, clearingK]
  );

  const expectedStats = useMemo(
    () => calcExpectedStats(side, clearingK),
    [side, clearingK]
  );

  const interestMan = amountMan * (maturityRate / 100);
  const totalMan = amountMan + interestMan;
  const bankInterestMan = amountMan * (HAEUNDAE_COHORT.bankAfterTaxRate / 100);

  const handleWaitlist = (e: React.FormEvent) => {
    e.preventDefault();
    if (!waitlistEmail.trim()) return;
    const next = waitlistCount + 1;
    setWaitlistCount(next);
    setWaitlistDone(true);
    try {
      window.localStorage.setItem("eave_waitlist_count", String(next));
    } catch {
      // ignore
    }
  };

  const pinPct = 12 + ((clearingK - HAEUNDAE_COHORT.kMin) / (HAEUNDAE_COHORT.kMax - HAEUNDAE_COHORT.kMin)) * 76;

  return (
    <div className="min-h-screen bg-white text-[#191F28]">
      {/* Floating Sticky Top Navigation (Ondo / Toss clarity) */}
      <header className="sticky top-0 z-40 border-b border-[#E5E8EB] bg-white/90 backdrop-blur-md">
        <div className="mx-auto flex max-w-[1200px] items-center justify-between px-4 py-3.5 sm:px-6">
          <div className="flex items-center gap-3">
            <div className="flex h-8 w-8 items-center justify-center rounded-[10px] bg-[#191F28]">
              <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
                <path
                  d="M2 9.5L8 3.5L14 9.5"
                  stroke="#FFFFFF"
                  strokeWidth="2.4"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
                <path
                  d="M4.5 12.5H11.5"
                  stroke="#FFFFFF"
                  strokeOpacity="0.65"
                  strokeWidth="1.8"
                  strokeLinecap="round"
                />
              </svg>
            </div>
            <div>
              <span className="text-[17px] font-bold tracking-tight text-[#191F28]">Eave</span>
              <span className="ml-2 hidden rounded-full bg-[#F2F4F6] px-2.5 py-0.5 font-mono text-[11px] font-semibold text-[#4E5968] sm:inline-block">
                V4.1 · SOLANA DEVNET
              </span>
            </div>
          </div>

          <nav className="hidden items-center gap-6 text-[14px] font-semibold text-[#4E5968] md:flex">
            <a href="#simulator" className="transition hover:text-[#191F28]">
              3화면 체험
            </a>
            <a href="#mechanism" className="transition hover:text-[#191F28]">
              보존 구조
            </a>
            <a href="#onchain" className="transition hover:text-[#191F28]">
              Solana 증명
            </a>
            <a href="#compliance" className="transition hover:text-[#191F28]">
              규제 경계
            </a>
          </nav>

          <div className="flex items-center gap-2">
            <span className="hidden rounded-full border border-[#E5E8EB] bg-[#F9FAFB] px-3 py-1 text-[11px] font-semibold text-[#4E5968] lg:inline-block">
              비미국·비한국 KYC 전용 (데모)
            </span>
            <a
              href="#simulator"
              className="rounded-[10px] bg-[#191F28] px-4 py-2 text-[13px] font-bold text-white transition hover:bg-[#333D4B]"
            >
              체험하기
            </a>
          </div>
        </div>
      </header>

      {/* SECTION 1: Toss-style Rounded Full-Bleed Hero with Real Haeundae Photography */}
      <section className="mx-auto max-w-[1240px] px-3 pt-4 sm:px-6 sm:pt-6">
        <div className="relative overflow-hidden rounded-[28px] sm:rounded-[36px] bg-[#0A0A0E]">
          <img
            src="/images/hero-haeundae.jpg"
            alt="부산 해운대 스카이라인과 광안대교 야경"
            className="h-[460px] w-full object-cover object-center opacity-85 sm:h-[540px]"
          />
          <div className="absolute inset-0 bg-gradient-to-t from-[#0A0A0E] via-[#0A0A0E]/55 to-transparent" />

          <div className="absolute inset-x-0 bottom-0 p-6 sm:p-12">
            <div className="mb-4 flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-3 py-1 font-mono text-[11px] font-semibold uppercase tracking-[0.06em] text-white backdrop-blur-sm">
                <span className="h-2 w-2 rounded-full bg-[#03B26C]" />
                BUSAN BLOCKCHAIN HACKATHON 2026 · TRACK 02 SOLANA VENTURE
              </span>
              <span className="rounded-full bg-black/50 px-3 py-1 text-[11px] font-semibold text-white/80 backdrop-blur-sm">
                지갑 설치 없이 바로 체험 · 실제 돈 수취 없음
              </span>
            </div>

            <h1 className="max-w-[780px] text-[32px] font-bold leading-[1.22] tracking-[-0.03em] text-white sm:text-[52px]">
              원금은 국채에 두고,
              <br />
              이자만 집값 기준선에 겁니다.
            </h1>

            <p className="mt-4 max-w-[620px] text-[15px] font-medium leading-[1.6] text-white/80 sm:text-[18px]">
              기준선은 공모주처럼 마감 때 시장이 정합니다. 청산 없이, 만기에 원금을 돌려받는 구조의
              부산 해운대 집값 연동 보너스 저축 프로토콜.
            </p>

            <div className="mt-7 flex flex-wrap items-center gap-3">
              <a
                href="#simulator"
                className="inline-flex items-center gap-2 rounded-[12px] bg-white px-6 py-3.5 text-[15px] font-bold text-[#191F28] transition hover:bg-[#F2F4F6]"
              >
                3화면 데모 바로 체험하기
                <ArrowUpRight className="h-4 w-4" />
              </a>
              <a
                href="#onchain"
                className="inline-flex items-center gap-2 rounded-[12px] border border-white/25 bg-white/10 px-5 py-3.5 text-[14px] font-semibold text-white backdrop-blur-sm transition hover:bg-white/20"
              >
                Solana Devnet 증명 보기 ({proofs.steps.length} TX)
              </a>
            </div>
          </div>

          {/* Subtle 4px Busan Hackathon signature accent strip */}
          <div
            className="h-1 w-full"
            style={{
              background: "linear-gradient(90deg, #E3007F 0%, #5F1985 50%, #0085CD 100%)",
            }}
          />
        </div>
      </section>

      {/* SECTION 2: Interactive 3-Screen Core App (Toss + Parcl + Spiko pattern) */}
      <section id="simulator" className="mx-auto max-w-[1200px] px-4 py-16 sm:px-6 sm:py-24">
        <div className="mb-10 flex flex-col justify-between gap-6 md:flex-row md:items-end">
          <div>
            <p className="font-mono text-[12px] font-semibold uppercase tracking-[0.08em] text-[#8B95A1]">
              INTERACTIVE LIVE DEMO · ZERO WALLET REQUIRED
            </p>
            <h2 className="mt-2 text-[28px] font-bold leading-[1.3] tracking-[-0.02em] text-[#191F28] sm:text-[40px]">
              전문용어 0개, 화면 셋이면 끝납니다
            </h2>
            <p className="mt-2 text-[15px] text-[#4E5968]">
              공모주 희망 밴드처럼 쉬운 기준선 선택부터, 집값 슬라이더 체험, 온체인 일시정지 검증까지 직접 눌러보세요.
            </p>
          </div>

          {/* Mobile & Desktop Screen Stepper + Scenario Switcher */}
          <div className="flex flex-wrap items-center gap-2">
            {CLEARING_SCENARIOS.map((sc, idx) => (
              <button
                key={sc.id}
                onClick={() => setScenarioIdx(idx)}
                className={`rounded-full px-3.5 py-2 text-[12px] font-bold transition ${
                  scenarioIdx === idx
                    ? "bg-[#191F28] text-white"
                    : "border border-[#E5E8EB] bg-[#F9FAFB] text-[#4E5968] hover:bg-[#F2F4F6]"
                }`}
              >
                {sc.shortLabel}
              </button>
            ))}
          </div>
        </div>

        {/* Screen Tabs for Mobile / Quick Focus */}
        <div className="mb-6 grid grid-cols-3 gap-2 rounded-[16px] bg-[#F2F4F6] p-1.5">
          {[
            { id: 1 as const, label: "01 회차 고르기", sub: "공모주 밴드 문법" },
            { id: 2 as const, label: "02 금액·슬라이더", sub: "5초 수익 미리보기" },
            { id: 3 as const, label: "03 내 회차·증명", sub: "O(1) 일시정지 TX" },
          ].map((tab) => (
            <button
              key={tab.id}
              onClick={() => setActiveScreen(tab.id)}
              className={`rounded-[12px] px-3 py-3 text-left transition sm:px-5 ${
                activeScreen === tab.id
                  ? "bg-white text-[#191F28] shadow-sm"
                  : "text-[#8B95A1] hover:text-[#4E5968]"
              }`}
            >
              <div className="text-[13px] font-bold sm:text-[15px]">{tab.label}</div>
              <div className="hidden text-[12px] font-medium text-[#8B95A1] sm:block">{tab.sub}</div>
            </button>
          ))}
        </div>

        {/* Ondo-style Grey Bento Container holding White Cards */}
        <div className="rounded-[28px] bg-[#F2F4F6] p-3 sm:p-5">
          {/* SCREEN 1: Round Picker (Parcl Card + Toss Accordion) */}
          {activeScreen === 1 && (
            <div className="grid gap-5 lg:grid-cols-12">
              {/* Left 7 cols: Round Card */}
              <div className="rounded-[22px] border border-[#E5E8EB] bg-white p-6 sm:p-8 lg:col-span-7">
                <div className="mb-5 flex flex-wrap items-center justify-between gap-2">
                  <span className="font-mono text-[12px] font-semibold uppercase tracking-[0.08em] text-[#8B95A1]">
                    HAEUNDAE · 1Y ROUND · {HAEUNDAE_COHORT.cohortId}
                  </span>
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-[#03B26C]/10 px-3 py-1 text-[12px] font-bold text-[#03B26C]">
                    <span className="h-2 w-2 rounded-full bg-[#03B26C]" />
                    모집 중 · 마감 D-3 (데모)
                  </span>
                </div>

                {/* Real Haeundae Thumbnail + Title */}
                <div className="flex items-center gap-4">
                  <img
                    src="/images/hero-haeundae.jpg"
                    alt="해운대 아파트 회차 썸네일"
                    className="h-14 w-14 shrink-0 rounded-[14px] object-cover"
                  />
                  <div>
                    <h3 className="text-[22px] font-bold tracking-[-0.02em] text-[#191F28]">
                      부산 해운대 1년 회차
                    </h3>
                    <p className="font-mono text-[12px] text-[#8B95A1]">
                      지수: (데모) 한국부동산원 공동주택 실거래가격지수 · 최초 확정치
                    </p>
                  </div>
                </div>

                {/* IPO Band Visualization */}
                <div className="mt-7 rounded-[18px] bg-[#F9FAFB] p-5 border border-[#E5E8EB]">
                  <div className="flex flex-wrap items-end justify-between gap-2">
                    <div>
                      <div className="text-[13px] font-semibold text-[#4E5968]">
                        이번 회차 기준선 (공모 밴드 방식)
                      </div>
                      <div className="mt-1 flex items-baseline gap-2">
                        <span className="text-[40px] font-bold leading-none tracking-tight tabular-nums text-[#191F28]">
                          +{clearingK.toFixed(1)}%
                        </span>
                        <span className="text-[13px] font-semibold text-[#8B95A1]">
                          ({scenario.shortLabel})
                        </span>
                      </div>
                    </div>
                    <span className="rounded-lg bg-white px-3 py-1.5 font-mono text-[12px] font-semibold text-[#4E5968] border border-[#E5E8EB]">
                      희망 범위 +0.0% ~ +4.0%
                    </span>
                  </div>

                  {/* Band Bar */}
                  <div className="relative mt-5 h-2.5 rounded-full bg-[#E5E8EB]">
                    <div
                      className="absolute inset-y-0 rounded-full bg-[#191F28]/20"
                      style={{ left: "12%", right: "12%" }}
                    />
                    <div
                      className="absolute top-1/2 h-5 w-5 -translate-x-1/2 -translate-y-1/2 rounded-full border-[3px] border-white bg-[#191F28] shadow-md transition-all duration-300"
                      style={{ left: `${pinPct}%` }}
                    />
                  </div>
                  <div className="mt-2.5 flex justify-between font-mono text-[11px] font-medium text-[#8B95A1]">
                    <span>하단 +0.0%</span>
                    <span>마감 때 시장이 확정</span>
                    <span>상단 +4.0%</span>
                  </div>
                  <p className="mt-3 text-[12.5px] text-[#4E5968]">{scenario.note}</p>
                </div>

                {/* Equal-Weight Direction Buttons (Korean ▲ Red / ▼ Blue + Icons + Text) */}
                <div className="mt-6 grid gap-3 sm:grid-cols-2">
                  <button
                    onClick={() => {
                      setSide("up");
                      setActiveScreen(2);
                    }}
                    className={`flex flex-col items-start justify-between rounded-[16px] border-2 p-5 text-left transition ${
                      side === "up"
                        ? "border-[#F04452] bg-[#F04452]/[0.06]"
                        : "border-[#E5E8EB] bg-white hover:border-[#F04452]/50"
                    }`}
                  >
                    <div className="flex w-full items-center justify-between">
                      <span className="inline-flex items-center gap-1.5 text-[16px] font-bold text-[#F04452]">
                        ▲ 오름 쪽 선택
                      </span>
                      <span className="rounded-full bg-[#F04452]/10 px-2.5 py-0.5 text-[11px] font-bold text-[#F04452]">
                        내 집 마련 목돈
                      </span>
                    </div>
                    <p className="mt-2 text-[14px] font-semibold text-[#191F28]">
                      기준선(+{clearingK.toFixed(1)}%)보다 더 오를 것 같아요
                    </p>
                    <p className="mt-1 text-[12px] text-[#4E5968]">
                      집값이 기준선보다 더 오르면 이자가 최대 2배(연 6.75%)까지 커져요.
                    </p>
                  </button>

                  <button
                    onClick={() => {
                      setSide("down");
                      setActiveScreen(2);
                    }}
                    className={`flex flex-col items-start justify-between rounded-[16px] border-2 p-5 text-left transition ${
                      side === "down"
                        ? "border-[#3182F6] bg-[#3182F6]/[0.06]"
                        : "border-[#E5E8EB] bg-white hover:border-[#3182F6]/50"
                    }`}
                  >
                    <div className="flex w-full items-center justify-between">
                      <span className="inline-flex items-center gap-1.5 text-[16px] font-bold text-[#3182F6]">
                        ▼ 내림 쪽 선택
                      </span>
                      <span className="rounded-full bg-[#3182F6]/10 px-2.5 py-0.5 text-[11px] font-bold text-[#3182F6]">
                        집주인 · 여유자금
                      </span>
                    </div>
                    <p className="mt-2 text-[14px] font-semibold text-[#191F28]">
                      기준선(+{clearingK.toFixed(1)}%)보다 덜 오를 것 같아요
                    </p>
                    <p className="mt-1 text-[12px] text-[#4E5968]">
                      집값이 주춤하거나 떨어지면 이자가 최대 2배(연 6.75%)까지 커져요.
                    </p>
                  </button>
                </div>

                {/* Principal notice bar */}
                <div className="mt-5 flex flex-wrap items-center justify-between gap-2 rounded-[14px] bg-[#F9FAFB] px-4 py-3 text-[12.5px] text-[#4E5968]">
                  <span className="inline-flex items-center gap-2 font-medium">
                    <Lock className="h-4 w-4 text-[#4E5968]" />
                    원금은 토큰화 국채(데모: 모의 tUSDY)에 두고 만기에 돌려받는 구조예요.
                  </span>
                  <button
                    onClick={() => setActiveScreen(2)}
                    className="font-bold text-[#191F28] underline underline-offset-4"
                  >
                    금액 넣어보기 →
                  </button>
                </div>
              </div>

              {/* Right 5 cols: Living Calm Photo + Toss-style Active Opacity Accordion */}
              <div className="flex flex-col gap-5 lg:col-span-5">
                <div className="overflow-hidden rounded-[22px] border border-[#E5E8EB] bg-white">
                  <div className="relative h-44 w-full">
                    <img
                      src="/images/living-calm.jpg"
                      alt="햇살이 들어오는 미니멀 아파트 거실"
                      className="h-full w-full object-cover"
                    />
                    <div className="absolute inset-0 bg-gradient-to-t from-black/70 via-black/20 to-transparent" />
                    <div className="absolute bottom-4 left-5 right-5 text-white">
                      <p className="font-mono text-[11px] font-semibold uppercase tracking-[0.06em] text-white/75">
                        WHO IS THIS FOR?
                      </p>
                      <p className="mt-1 text-[16px] font-bold leading-snug">
                        QQQ에는 못 넣고 예금에 묶어둔 1년 주거 목돈
                      </p>
                    </div>
                  </div>
                  <div className="p-5">
                    <p className="mb-3 text-[13px] font-bold text-[#191F28]">이 회차의 5가지 규칙</p>
                    <div className="divide-y divide-[#E5E8EB]">
                      {RULES_ACCORDION.map((rule, idx) => {
                        const isOpen = openRule === idx;
                        return (
                          <button
                            key={rule.num}
                            onClick={() => setOpenRule(idx)}
                            className="w-full py-3 text-left transition"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span
                                className={`text-[14px] font-bold transition ${
                                  isOpen ? "text-[#191F28]" : "text-[#191F28]/35 hover:text-[#191F28]/65"
                                }`}
                              >
                                <span className="mr-2 font-mono text-[12px]">{rule.num}</span>
                                {rule.title}
                              </span>
                              {isOpen ? (
                                <ChevronUp className="h-4 w-4 shrink-0 text-[#4E5968]" />
                              ) : (
                                <ChevronDown className="h-4 w-4 shrink-0 text-[#B0B8C1]" />
                              )}
                            </div>
                            {isOpen && (
                              <p className="mt-2 pl-6 text-[13px] leading-[1.55] text-[#4E5968]">
                                {rule.body}
                              </p>
                            )}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* SCREEN 2: Spiko-style Calculator + Parcl Light Chart + Honest 3 Tiles */}
          {activeScreen === 2 && (
            <div className="grid gap-5 lg:grid-cols-12">
              {/* Left 5 cols: Inputs & Controls */}
              <div className="flex flex-col justify-between gap-5 rounded-[22px] border border-[#E5E8EB] bg-white p-6 sm:p-7 lg:col-span-5">
                <div className="space-y-5">
                  <div className="flex items-center justify-between">
                    <div className="inline-flex rounded-[12px] bg-[#F2F4F6] p-1">
                      <button
                        onClick={() => setSide("up")}
                        className={`rounded-[9px] px-3.5 py-1.5 text-[13px] font-bold transition ${
                          side === "up" ? "bg-white text-[#F04452] shadow-sm" : "text-[#8B95A1]"
                        }`}
                      >
                        ▲ 오름 쪽
                      </button>
                      <button
                        onClick={() => setSide("down")}
                        className={`rounded-[9px] px-3.5 py-1.5 text-[13px] font-bold transition ${
                          side === "down" ? "bg-white text-[#3182F6] shadow-sm" : "text-[#8B95A1]"
                        }`}
                      >
                        ▼ 내림 쪽
                      </button>
                    </div>
                    <span className="font-mono text-[12px] font-semibold text-[#4E5968]">
                      확정 기준선 +{clearingK.toFixed(1)}%
                    </span>
                  </div>

                  {/* Amount input (Spiko right-aligned big tabular number) */}
                  <div>
                    <label className="text-[13px] font-semibold text-[#4E5968]">
                      맡길 금액 (1년 만기 · 정산 유예 약 2개월 포함)
                    </label>
                    <div className="mt-2 flex items-baseline justify-between rounded-[14px] border border-[#E5E8EB] bg-[#F9FAFB] px-4 py-3">
                      <span className="text-[12px] font-semibold text-[#8B95A1]">예치 원금</span>
                      <div className="text-[28px] font-bold tracking-tight tabular-nums text-[#191F28]">
                        {amountMan.toLocaleString()}
                        <span className="ml-1 text-[16px] font-semibold text-[#4E5968]">만 원</span>
                      </div>
                    </div>
                    <div className="mt-2.5 grid grid-cols-4 gap-2">
                      {[100, 500, 1000, 3000].map((v) => (
                        <button
                          key={v}
                          onClick={() => setAmountMan(v)}
                          className={`rounded-full py-2 text-[12px] font-bold transition ${
                            amountMan === v
                              ? "bg-[#191F28] text-white"
                              : "bg-[#F2F4F6] text-[#4E5968] hover:bg-[#E5E8EB]"
                          }`}
                        >
                          {v.toLocaleString()}만
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* House Price Slider */}
                  <div className="rounded-[16px] border border-[#E5E8EB] bg-[#F9FAFB] p-4">
                    <div className="mb-3 flex items-center justify-between">
                      <span className="text-[13px] font-bold text-[#191F28]">
                        1년 뒤 해운대 집값 변화
                      </span>
                      <span
                        className="rounded-lg px-2.5 py-1 font-mono text-[13px] font-bold tabular-nums"
                        style={{
                          backgroundColor:
                            houseReturn >= clearingK
                              ? "rgba(240,68,82,0.12)"
                              : "rgba(49,130,246,0.12)",
                          color: houseReturn >= clearingK ? "#F04452" : "#3182F6",
                        }}
                      >
                        {houseReturn > 0 ? `+${houseReturn.toFixed(1)}%` : `${houseReturn.toFixed(1)}%`}
                      </span>
                    </div>
                    <input
                      type="range"
                      min={-10}
                      max={15}
                      step={0.1}
                      value={houseReturn}
                      onChange={(e) => setHouseReturn(Number(e.target.value))}
                      className="eave-slider w-full"
                    />
                    <div className="mt-2 flex justify-between font-mono text-[11px] text-[#8B95A1]">
                      <span>-10%</span>
                      <span>0%</span>
                      <span className="font-bold text-[#191F28]">기준 +{clearingK.toFixed(1)}%</span>
                      <span>+15%</span>
                    </div>
                  </div>

                  {/* Cancel condition toggle (Hides limit_k_bps into 1 simple switch) */}
                  <div className="flex items-center justify-between gap-3 rounded-[14px] border border-[#E5E8EB] bg-white px-4 py-3.5">
                    <div>
                      <div className="text-[13px] font-bold text-[#191F28]">
                        {side === "up"
                          ? "기준선이 +4.0%를 넘으면 자동 취소"
                          : "기준선이 +0.0%를 밑돌면 자동 취소"}
                      </div>
                      <div className="text-[11.5px] text-[#8B95A1]">
                        원하지 않는 기준선으로 마감되면 전액 자동 환불돼요.
                      </div>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={cancelToggle}
                      onClick={() => setCancelToggle(!cancelToggle)}
                      className={`relative h-6 w-11 shrink-0 rounded-full transition ${
                        cancelToggle ? "bg-[#191F28]" : "bg-[#D1D6DB]"
                      }`}
                    >
                      <span
                        className={`block h-5 w-5 translate-y-0.5 rounded-full bg-white shadow transition ${
                          cancelToggle ? "translate-x-[22px]" : "translate-x-0.5"
                        }`}
                      />
                    </button>
                  </div>
                  {/* Compact summary card to keep Screen 2 columns balanced */}
                  <div className="rounded-[14px] bg-[#191F28] p-4 text-white">
                    <div className="flex items-center justify-between text-[11.5px] text-white/65">
                      <span>풀 보존 항등식 (발행사 방향 위험 0원)</span>
                      <span className="font-mono font-bold text-[#03B26C]">오차 0</span>
                    </div>
                    <div className="mt-1.5 flex items-baseline justify-between font-mono text-[13.5px] font-bold">
                      <span className="text-[#F04452]">▲ 오름 {side === "up" ? maturityRate.toFixed(2) : counterRate.toFixed(2)}%</span>
                      <span className="text-white/45">+</span>
                      <span className="text-[#60A5FA]">▼ 내림 {side === "down" ? maturityRate.toFixed(2) : counterRate.toFixed(2)}%</span>
                      <span className="text-white/45">=</span>
                      <span>6.75%</span>
                    </div>
                  </div>
                </div>

                {/* Waitlist CTA (Explicit non-solicitation notice) */}
                <form onSubmit={handleWaitlist} className="space-y-2 border-t border-[#E5E8EB] pt-4">
                  <div className="flex gap-2">
                    <input
                      type="email"
                      value={waitlistEmail}
                      onChange={(e) => setWaitlistEmail(e.target.value)}
                      placeholder="출시 알림 받을 이메일 (데모)"
                      className="w-full rounded-[12px] border border-[#E5E8EB] bg-[#F9FAFB] px-3.5 py-3 text-[13px] outline-none focus:border-[#191F28]"
                    />
                    <button
                      type="submit"
                      className="shrink-0 rounded-[12px] bg-[#191F28] px-5 py-3 text-[13px] font-bold text-white transition hover:bg-[#333D4B]"
                    >
                      대기 신청
                    </button>
                  </div>
                  <p className="text-[11.5px] text-[#8B95A1]">
                    {waitlistDone
                      ? `✓ 관심 등록 완료 (현재 브라우저 누적 ${waitlistCount}건 · 실제 상품 판매·청약이 아닙니다)`
                      : "판매·청약 모집이 아닌 단순 출시 알림 관심 등록이에요."}
                  </p>
                </form>
              </div>

              {/* Right 7 cols: Big Result + Chart + 3 Equal-Size Honest Tiles */}
              <div className="flex flex-col gap-5 lg:col-span-7">
                <div className="rounded-[22px] border border-[#E5E8EB] bg-white p-6 sm:p-7">
                  <div className="flex flex-wrap items-start justify-between gap-4">
                    <div>
                      <div className="text-[13px] font-semibold text-[#4E5968]">
                        1년 뒤 해운대 집값이{" "}
                        <strong className="text-[#191F28]">
                          {houseReturn > 0 ? `+${houseReturn.toFixed(1)}%` : `${houseReturn.toFixed(1)}%`}
                        </strong>{" "}
                        변했을 때 만기 수령액 (세전)
                      </div>
                      <div className="mt-2 flex flex-wrap items-baseline gap-3">
                        <span className="text-[42px] font-bold leading-none tracking-tight tabular-nums text-[#191F28]">
                          {Math.round(totalMan).toLocaleString()}만 원
                        </span>
                        <span
                          className="rounded-[10px] px-3 py-1 font-mono text-[15px] font-bold tabular-nums"
                          style={{
                            backgroundColor:
                              maturityRate < 0.01
                                ? "#F2F4F6"
                                : side === "up"
                                ? "rgba(240,68,82,0.10)"
                                : "rgba(49,130,246,0.10)",
                            color:
                              maturityRate < 0.01
                                ? "#4E5968"
                                : side === "up"
                                ? "#F04452"
                                : "#3182F6",
                          }}
                        >
                          연 +{maturityRate.toFixed(2)}%
                        </span>
                      </div>
                      <p className="mt-2 text-[13.5px] text-[#4E5968]">
                        {maturityRate < 0.01 ? (
                          <span>
                            원금 <strong>{amountMan.toLocaleString()}만 원</strong> 그대로 만기 수령 (이자 0원 · 만기 원금 바닥)
                          </span>
                        ) : (
                          <span>
                            원금 {amountMan.toLocaleString()}만 원 + 이자{" "}
                            <strong className="text-[#191F28]">{interestMan.toFixed(1)}만 원</strong>{" "}
                            <span className="text-[#8B95A1]">
                              (반대편 {side === "up" ? "내림" : "오름"} 쪽 연 {counterRate.toFixed(2)}% · 합계 항상 6.75%)
                            </span>
                          </span>
                        )}
                      </p>
                    </div>

                    {/* Bank Comparison Chip */}
                    <div className="rounded-[14px] border border-[#E5E8EB] bg-[#F9FAFB] px-4 py-3 text-right">
                      <div className="text-[11.5px] font-semibold text-[#8B95A1]">
                        같은 돈 1금융권 예금 (세후 3.07%)
                      </div>
                      <div className="mt-0.5 text-[18px] font-bold tabular-nums text-[#4E5968]">
                        +{bankInterestMan.toFixed(1)}만 원
                      </div>
                    </div>
                  </div>

                  {/* Interactive Payoff SVG Chart */}
                  <div className="mt-5">
                    <PayoffChart side={side} clearingK={clearingK} houseReturn={houseReturn} />
                  </div>

                  {/* 3 Equal-Size Spiko Honest Tiles */}
                  <div className="mt-5 grid grid-cols-3 gap-3">
                    <div className="rounded-[16px] border border-[#E5E8EB] bg-[#F9FAFB] p-4">
                      <div className="text-[12px] font-semibold text-[#8B95A1]">
                        최저 (확률 약 {expectedStats.probZero.toFixed(1)}%)
                      </div>
                      <div className="mt-1 text-[24px] font-bold tabular-nums text-[#191F28]">
                        0.00%
                      </div>
                      <div className="mt-1 font-mono text-[11px] text-[#8B95A1]">이자 바닥 0</div>
                    </div>
                    <div className="rounded-[16px] border border-[#E5E8EB] bg-[#F9FAFB] p-4">
                      <div className="text-[12px] font-semibold text-[#8B95A1]">기대 (변동성 6%)</div>
                      <div className="mt-1 text-[24px] font-bold tabular-nums text-[#191F28]">
                        {expectedStats.expectedRate.toFixed(2)}%
                      </div>
                      <div className="mt-1 font-mono text-[11px] text-[#8B95A1]">수수료 10% 차감 후</div>
                    </div>
                    <div className="rounded-[16px] border border-[#E5E8EB] bg-[#F9FAFB] p-4">
                      <div className="text-[12px] font-semibold text-[#8B95A1]">
                        최대 (확률 약 {expectedStats.probMax.toFixed(1)}%)
                      </div>
                      <div className="mt-1 text-[24px] font-bold tabular-nums text-[#191F28]">
                        {expectedStats.maxRate.toFixed(2)}%
                      </div>
                      <div className="mt-1 font-mono text-[11px] text-[#8B95A1]">기준선 ±10%p 도달</div>
                    </div>
                  </div>

                  {/* Non-collapsible honest cost & principal risk notice */}
                  <div className="mt-4 space-y-1.5 rounded-[14px] border border-[#E5E8EB] bg-[#F9FAFB] p-4 text-[12.5px] leading-[1.55] text-[#4E5968]">
                    <p className="font-semibold text-[#191F28]">
                      · 기대값으로는 국채(3.75%)보다 조금 낮을 수 있어요: 이자의 10%가 집값 연동 비용이에요.
                    </p>
                    <p>
                      · 원금은 만기에 돌려받는 구조예요 (기초 담보 국채·발행사 신용위험이 있으며, 예금자보호 대상이 아니고 만기 전 중도상환 시 원금보다 적을 수 있어요).
                    </p>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* SCREEN 3: My Round Timeline + Real Solana Devnet Proofs */}
          {activeScreen === 3 && (
            <div className="space-y-5">
              {/* Parcl-style KPI Strip */}
              <div className="flex flex-wrap items-center justify-between gap-4 rounded-[20px] border border-[#E5E8EB] bg-white px-6 py-5">
                <div className="grid grid-cols-2 gap-6 sm:grid-cols-4">
                  <div>
                    <div className="font-mono text-[11px] uppercase text-[#8B95A1]">배정 원금</div>
                    <div className="mt-1 text-[20px] font-bold tabular-nums text-[#191F28]">
                      {amountMan.toLocaleString()}만 원
                    </div>
                  </div>
                  <div>
                    <div className="font-mono text-[11px] uppercase text-[#8B95A1]">안분 배정률</div>
                    <div className="mt-1 text-[20px] font-bold tabular-nums text-[#191F28]">
                      {side === "up" ? `${scenario.fillRateUp}%` : `${scenario.fillRateDown}%`}
                    </div>
                  </div>
                  <div>
                    <div className="font-mono text-[11px] uppercase text-[#8B95A1]">확정 기준선</div>
                    <div className="mt-1 text-[20px] font-bold tabular-nums text-[#191F28]">
                      +{clearingK.toFixed(1)}%
                    </div>
                  </div>
                  <div>
                    <div className="font-mono text-[11px] uppercase text-[#8B95A1]">현재 상태</div>
                    <div className="mt-1 inline-flex items-center gap-1.5 text-[15px] font-bold text-[#FE9800]">
                      <PauseCircle className="h-4 w-4" />
                      관측월 일시정지
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-2 rounded-full bg-[#F2F4F6] px-3.5 py-1.5 font-mono text-[11.5px] font-semibold text-[#4E5968]">
                  <span className="h-2 w-2 rounded-full bg-[#03B26C]" />
                  {proofs.mode === "live_devnet" ? "LIVE SOLANA DEVNET TX" : "DEVNET VERIFIED READY"} · 2026-12-09
                </div>
              </div>

              <div className="grid gap-5 lg:grid-cols-12">
                {/* Left 7 cols: Vertical 01~06 Timeline */}
                <div className="rounded-[22px] border border-[#E5E8EB] bg-white p-6 lg:col-span-7">
                  <div className="mb-4 flex items-center justify-between">
                    <h3 className="text-[18px] font-bold text-[#191F28]">
                      온체인 8단계 검증 타임라인 (Token-2022)
                    </h3>
                    <span className="font-mono text-[11px] text-[#8B95A1]">@solana/spl-token 0.4.15</span>
                  </div>

                  <div className="space-y-3">
                    {proofs.steps.map((st) => {
                      const isFailProof = st.status === "expected_fail_verified";
                      const shortSig = st.signature
                        ? `${st.signature.slice(0, 6)}…${st.signature.slice(-4)}`
                        : "Devnet Ready";
                      return (
                        <div
                          key={st.id}
                          className="flex flex-col justify-between gap-3 rounded-[16px] border border-[#E5E8EB] bg-[#F9FAFB] p-4 sm:flex-row sm:items-center"
                        >
                          <div className="flex items-start gap-3">
                            <span
                              className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full font-mono text-[12px] font-bold ${
                                isFailProof
                                  ? "bg-[#FE9800]/15 text-[#B45309]"
                                  : "bg-[#191F28] text-white"
                              }`}
                            >
                              0{st.step}
                            </span>
                            <div>
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="text-[14px] font-bold text-[#191F28]">{st.title}</span>
                                {st.errorCode && (
                                  <span className="rounded-md border border-[#F04452]/30 bg-[#F04452]/10 px-2 py-0.5 font-mono text-[10.5px] font-bold text-[#F04452]">
                                    {st.errorCode}
                                  </span>
                                )}
                              </div>
                              <p className="mt-1 text-[12.5px] text-[#4E5968]">{st.detail}</p>
                            </div>
                          </div>

                          <div className="flex shrink-0 items-center gap-2 pl-10 sm:pl-0">
                            <a
                              href={st.url}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-1 rounded-full border border-[#D1D6DB] bg-white px-3 py-1.5 font-mono text-[11px] font-semibold text-[#191F28] transition hover:bg-[#191F28] hover:text-white"
                            >
                              {shortSig}
                              <ExternalLink className="h-3 w-3" />
                            </a>
                            {st.failUrl && (
                              <a
                                href={st.failUrl}
                                target="_blank"
                                rel="noreferrer"
                                className="inline-flex items-center gap-1 rounded-full border border-[#F04452] bg-white px-3 py-1.5 font-mono text-[11px] font-bold text-[#F04452] transition hover:bg-[#F04452] hover:text-white"
                              >
                                실패 TX ↗
                              </a>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Right 5 cols: Dark Proof Card with Gemini 3D Solana Atomic Pause Image */}
                <div className="flex flex-col gap-5 lg:col-span-5">
                  <div className="overflow-hidden rounded-[22px] bg-[#0A0A0E] text-white">
                    <img
                      src="/images/solana-pause-3d.png"
                      alt="Solana Token-2022 O(1) 원자적 일시정지 3D 비주얼"
                      className="h-48 w-full object-cover"
                    />
                    <div className="p-6">
                      <span className="font-mono text-[11px] font-semibold uppercase tracking-[0.08em] text-[#FE9800]">
                        ATOMIC OBSERVATION PAUSE · 1,683 CU
                      </span>
                      <h4 className="mt-2 text-[20px] font-bold leading-snug">
                        명령 1개로 민트 전체 전송을 멈춥니다
                      </h4>
                      <p className="mt-2 text-[13.5px] leading-[1.6] text-white/70">
                        계정마다 동결하는 O(N) 방식은 보유자 1만 명일 때 500개 트랜잭션 경합이 생깁니다.
                        Eave는 Spiko도 사용하는 Token-2022 <code className="text-white">PausableConfig</code>로
                        관측월 시작 즉시 모든 전송을 원자적으로 중단하고, 지수 확정 후 재개(Resume)해 정산합니다.
                      </p>

                      <button
                        onClick={() => setShowRawMemo(!showRawMemo)}
                        className="mt-4 inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-white/5 px-3 py-1.5 font-mono text-[11.5px] font-semibold text-white/85 hover:bg-white/10"
                      >
                        {showRawMemo ? "온체인 메모 원문 접기" : "온체인 메모 원문 보기"}
                        {showRawMemo ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
                      </button>

                      {showRawMemo && (
                        <pre className="mt-3 overflow-x-auto rounded-[12px] border border-white/10 bg-black/60 p-3.5 font-mono text-[11px] leading-[1.6] text-[#94A3B8]">
{`EAVE|CLOSE|HAEUNDAE-2027|K*=+2.3%|B=10%|matched=30000|alloc_up=75%
EAVE|OBS_PAUSE|O(1)_ATOMIC_PAUSE|eaveUP,eaveDOWN=PAUSED
EAVE|ORACLE|REB-Haeundae|first-print-only|R=+5.1%|dispute=7d
EAVE|SETTLE|UP=31296(4.32%)|DOWN=30729(2.43%)|FEE=225|DIFF=0`}
                        </pre>
                      )}

                      <p className="mt-4 border-t border-white/10 pt-3 text-[11.5px] leading-relaxed text-white/55">
                        * {proofs.disclaimer}
                      </p>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      </section>

      {/* SECTION 3: Mechanism & Conservation Visual (Gemini 3D Treasury Vault) */}
      <section id="mechanism" className="border-y border-[#E5E8EB] bg-[#F9FAFB] py-16 sm:py-24">
        <div className="mx-auto max-w-[1200px] px-4 sm:px-6">
          <div className="grid items-center gap-10 lg:grid-cols-12">
            <div className="lg:col-span-5">
              <p className="font-mono text-[12px] font-semibold uppercase tracking-[0.08em] text-[#8B95A1]">
                CONSERVATION ARCHITECTURE
              </p>
              <h2 className="mt-2 text-[28px] font-bold leading-[1.3] tracking-[-0.02em] text-[#191F28] sm:text-[38px]">
                원금은 국채에 잠그고,
                <br />
                이자만 1:1로 나눕니다
              </h2>
              <p className="mt-4 text-[15px] leading-[1.65] text-[#4E5968]">
                2009년 MacroShares는 6개월 만에 청산됐고, Parcl은 레버리지·펀딩비 구조로 TVL이 -99.99% 줄었습니다.
                Eave는 원금을 걸지 않습니다. 오름 쪽과 내림 쪽이 1:1로 예치한 원금은 그대로 국채에 두고,
                발생하는 순이자(연 3.375%)만 실거래가 기준선에 따라 재분배합니다.
              </p>

              <div className="mt-6 rounded-[18px] border border-[#E5E8EB] bg-white p-5">
                <div className="font-mono text-[12px] font-semibold uppercase text-[#8B95A1]">
                  EXACT CONSERVATION INVARIANT
                </div>
                <div className="mt-2 font-mono text-[17px] font-bold text-[#191F28]">
                  ▲ 오름 이자 + ▼ 내림 이자 = 2 × 순이자 (6.75%)
                </div>
                <p className="mt-2 text-[13px] text-[#4E5968]">
                  집값이 -30% 폭락하든 +30% 폭등하든 풀 전체 지급액은 단 1원도 변하지 않습니다.
                  발행사가 집값 방향 위험을 지지 않는 구조입니다.
                </p>
              </div>
            </div>

            <div className="lg:col-span-7">
              <div className="overflow-hidden rounded-[24px] border border-[#E5E8EB] bg-white shadow-[0_4px_40px_rgba(0,0,0,0.05)]">
                <img
                  src="/images/vault-3d.png"
                  alt="원금은 국채 금고에 보관하고 이자만 오름과 내림 두 갈래로 나누는 3D 비주얼"
                  className="w-full object-cover"
                />
                <div className="grid grid-cols-3 divide-x divide-[#E5E8EB] border-t border-[#E5E8EB] bg-white p-4 text-center">
                  <div>
                    <div className="font-mono text-[11px] font-semibold text-[#8B95A1]">발행사 방향 리스크</div>
                    <div className="mt-1 text-[20px] font-bold text-[#191F28]">0원</div>
                  </div>
                  <div>
                    <div className="font-mono text-[11px] font-semibold text-[#8B95A1]">강제 청산 · 마진콜</div>
                    <div className="mt-1 text-[20px] font-bold text-[#191F28]">없음</div>
                  </div>
                  <div>
                    <div className="font-mono text-[11px] font-semibold text-[#8B95A1]">프로토콜 수수료</div>
                    <div className="mt-1 text-[20px] font-bold text-[#191F28]">이자의 10%</div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* SECTION 4: Ondo-Style 01~05 Trust & Rules Band over Real Architectural Eave Photo */}
      <section id="onchain" className="relative overflow-hidden bg-[#0A0A0E] py-16 text-white sm:py-24">
        <img
          src="/images/architecture-eave.jpg"
          alt="콘크리트 처마 건축 디테일"
          className="absolute inset-0 h-full w-full object-cover opacity-20"
        />
        <div className="relative mx-auto max-w-[1200px] px-4 sm:px-6">
          <div className="mb-10 max-w-[680px]">
            <p className="font-mono text-[12px] font-semibold uppercase tracking-[0.08em] text-[#03B26C]">
              TRUST & TRANSPARENCY · SOLANA TOKEN-2022
            </p>
            <h2 className="mt-2 text-[28px] font-bold leading-[1.3] tracking-[-0.02em] sm:text-[42px]">
              말이 아니라 솔라나 규칙으로 지킵니다
            </h2>
            <p className="mt-3 text-[15px] text-white/70">
              Spiko(Amundi UCITS MMF)가 솔라나에서 사용하는 동일한 두 확장 — 기본 동결(KYC)과 O(1) 일시정지 — 을 데브넷에서 직접 검증했습니다.
            </p>
          </div>

          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
            {RULES_ACCORDION.map((item) => (
              <div
                key={item.num}
                className="flex flex-col justify-between rounded-[22px] border border-white/12 bg-white/[0.06] p-5 backdrop-blur-md transition hover:bg-white/[0.11]"
              >
                <div>
                  <span className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-white/25 font-mono text-[12px] font-bold text-white">
                    {item.num}
                  </span>
                  <h3 className="mt-4 text-[16px] font-bold leading-snug text-white">
                    {item.title}
                  </h3>
                  <p className="mt-2 text-[13px] leading-[1.55] text-white/70">{item.body}</p>
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* SECTION 5: Dual-Rail Compliance & Korean DB Securities B2B Path */}
      <section id="compliance" className="mx-auto max-w-[1200px] px-4 py-16 sm:px-6 sm:py-24">
        <div className="grid items-stretch gap-6 lg:grid-cols-12">
          <div className="flex flex-col justify-between rounded-[24px] border border-[#E5E8EB] bg-white p-7 lg:col-span-7">
            <div>
              <p className="font-mono text-[12px] font-semibold uppercase tracking-[0.08em] text-[#8B95A1]">
                REGULATORY BOUNDARY & DUAL-RAIL PATH
              </p>
              <h2 className="mt-2 text-[26px] font-bold tracking-[-0.02em] text-[#191F28] sm:text-[34px]">
                어디서 되고, 어디서 안 하는지 먼저 밝힙니다
              </h2>

              <div className="mt-6 grid gap-4 sm:grid-cols-2">
                <div className="rounded-[18px] bg-[#F9FAFB] p-5 border border-[#E5E8EB]">
                  <div className="flex items-center gap-2 text-[14px] font-bold text-[#191F28]">
                    <Sparkles className="h-4 w-4 text-[#03B26C]" />
                    글로벌 솔라나 레일
                  </div>
                  <p className="mt-2 text-[13px] leading-[1.6] text-[#4E5968]">
                    <strong>비미국·비한국 KYC 허용목록 지갑 전용.</strong> 토큰화 국채(발행사 허용·적격 요건 충족 시) 담보 + 관측월 일시정지 + 온체인 주택 선도곡선 형성.
                  </p>
                </div>

                <div className="rounded-[18px] bg-[#F9FAFB] p-5 border border-[#E5E8EB]">
                  <div className="flex items-center gap-2 text-[14px] font-bold text-[#191F28]">
                    <Building2 className="h-4 w-4 text-[#3182F6]" />
                    한국 B2B 사업화 경로 (2027~)
                  </div>
                  <p className="mt-2 text-[13px] leading-[1.6] text-[#4E5968]">
                    한국에는 퍼블릭 체인을 올리지 않습니다. 인가 증권사(예: DB증권 협의 대상)가 원금지급형 DLB로 발행하고, Eave는 솔라나 기준선 데이터와 화이트라벨 SW를 공급합니다.
                  </p>
                </div>
              </div>

              {/* Explicit "What We Do NOT Do" list */}
              <div className="mt-5 rounded-[18px] border border-[#F04452]/20 bg-[#F04452]/[0.04] p-5">
                <div className="flex items-center gap-2 text-[13.5px] font-bold text-[#F04452]">
                  <Ban className="h-4 w-4" />
                  Eave가 의도적으로 하지 않는 것
                </div>
                <ul className="mt-2.5 grid gap-1.5 text-[13px] text-[#4E5968] sm:grid-cols-2">
                  <li>· 한국 거주자·미국인 대상 솔라나 풀 개방 금지</li>
                  <li>· "원금 100% 보장 · 손실 0원" 과장 문구 금지</li>
                  <li>· 느린 지수 위 연속 AMM DEX 개설 금지</li>
                  <li>· 한국 독자 앱 미등록 청약 중개 금지</li>
                </ul>
              </div>
            </div>
          </div>

          <div className="relative overflow-hidden rounded-[24px] bg-[#0A0A0E] text-white lg:col-span-5">
            <img
              src="/images/busan-finance.jpg"
              alt="부산 마린시티 금융·주거 스카이라인"
              className="h-full min-h-[340px] w-full object-cover opacity-70"
            />
            <div className="absolute inset-0 bg-gradient-to-t from-[#0A0A0E] via-[#0A0A0E]/45 to-transparent" />
            <div className="absolute inset-x-0 bottom-0 p-7">
              <span className="font-mono text-[11px] font-semibold uppercase tracking-[0.08em] text-white/75">
                SOLANA RFS #1 × BUSAN
              </span>
              <h3 className="mt-2 text-[22px] font-bold leading-snug">
                만기별 기준선(K*)이 이어지면
                <br />
                온체인 주택 선도곡선이 탄생합니다
              </h3>
              <p className="mt-2 text-[13px] leading-[1.6] text-white/75">
                개인에게는 청산 없는 만기형 저축이 먼저입니다. 실제 자본으로 형성된 도시별 기준선 데이터가
                기관용 무기한 시장과 한국 증권사 DLB 조건 산정의 표준 근거가 됩니다.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* Footer */}
      <footer className="border-t border-[#E5E8EB] bg-[#F9FAFB] py-10">
        <div className="mx-auto flex max-w-[1200px] flex-col justify-between gap-4 px-4 text-[12.5px] text-[#8B95A1] sm:flex-row sm:items-center sm:px-6">
          <div>
            <div className="font-bold text-[#191F28]">
              Eave Protocol V4.1 · Busan Blockchain Hackathon 2026 (Track 02 Solana Venture)
            </div>
            <p className="mt-1">
              본 웹사이트는 해커톤 시연용 Devnet 프로토타입이며 금융투자상품의 판매·청약 권유 또는 법률 자문이 아닙니다.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-4 font-mono text-[11.5px]">
            <span>Photos: Unsplash (Lucas Schneider, Caroline Badran, Ricardo Gomez Angel)</span>
            <span>·</span>
            <span>3D Visuals: AI-generated</span>
          </div>
        </div>
      </footer>
    </div>
  );
}
