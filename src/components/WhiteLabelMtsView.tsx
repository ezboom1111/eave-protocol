"use client";

import React, { useMemo, useState } from "react";
import {
  Building2,
  CheckCircle2,
  ChevronLeft,
  Code2,
  Landmark,
  ShieldAlert,
  ShieldCheck,
  Wifi,
} from "lucide-react";
import { CohortState } from "@/lib/cohort-engine";
import { computePayoff, formatKrwMan } from "@/lib/eave-math";

interface WhiteLabelMtsViewProps {
  state: CohortState;
}

export default function WhiteLabelMtsView({ state }: WhiteLabelMtsViewProps) {
  const [brandPreset, setBrandPreset] = useState<"OBSIDIAN_PB" | "CLEAN_LIGHT">("OBSIDIAN_PB");
  const [issueSizeBillion, setIssueSizeBillion] = useState<number>(200);
  const [mtsSide, setMtsSide] = useState<"UP" | "DOWN">("UP");
  const [mtsAmount, setMtsAmount] = useState<number>(3000);
  const [mtsChangePct, setMtsChangePct] = useState<number>(5.1);
  const [mtsCancelToggle, setMtsCancelToggle] = useState<boolean>(true);
  const [mtsSubmitted, setMtsSubmitted] = useState<boolean>(false);

  const liveK = state.clearing.clearingKPct;
  const assetLabel =
    state.assetCategory === "COMMERCIAL_RETAIL"
      ? "상가 수익률 연동"
      : state.assetCategory === "COMMERCIAL_OFFICE"
      ? "오피스 임대 연동"
      : "집값 연동";

  const mtsPayoff = useMemo(
    () => computePayoff(mtsChangePct, liveK),
    [mtsChangePct, liveK]
  );

  const selectedRate = mtsSide === "UP" ? mtsPayoff.upRatePct : mtsPayoff.downRatePct;
  const interestMan = (mtsAmount * selectedRate) / 100;
  const totalMan = mtsAmount + interestMan;

  const fixedLicenseMan = 6750;
  const bpsFeeMan = Math.round(issueSizeBillion * 10000 * 0.0005);
  const totalB2bAnnualMan = fixedLicenseMan + bpsFeeMan * 4;

  const dlbTermSheetJson = useMemo(
    () =>
      JSON.stringify(
        {
          productType: "KRW_PRINCIPAL_RETURN_DLB_WHITE_LABEL",
          status: "PROPOSED_B2B_SPEC_2027_PLUS",
          issuerRole: "Licensed KR Securities Firm (2027~ B2B 협의 대상)",
          eaveRole: "White-Label UI Widget + Solana Clearing Baseline Feed + Settlement Engine",
          blockchainInKorea: false,
          marketId: state.marketId,
          assetCategory: state.assetCategory,
          underlyingIndex: state.indexName,
          solanaOracleFeed: {
            sourceCohort: state.cohortId,
            liveClearingBaselineK: `${liveK >= 0 ? "+" : ""}${liveK.toFixed(1)}%`,
            bandRange: `${state.bandMinPct >= 0 ? "+" : ""}${state.bandMinPct.toFixed(1)}% ~ ${
              state.bandMaxPct >= 0 ? "+" : ""
            }${state.bandMaxPct.toFixed(1)}%`,
            settlementBand: `±${state.settlementBandPct}%`,
            inputSha256: state.clearing.inputSha256,
          },
          dlbTerms: {
            issueCapKrwBillion: issueSizeBillion,
            tenorMonths: 12,
            floorRatePct: 0.0,
            capRatePct: 6.75,
            conservationInvariant: "UP_RATE + DOWN_RATE = 2 * r_net (Issuer Direction Risk = 0)",
          },
        },
        null,
        2
      ),
    [
      issueSizeBillion,
      liveK,
      state.assetCategory,
      state.bandMaxPct,
      state.bandMinPct,
      state.clearing.inputSha256,
      state.cohortId,
      state.indexName,
      state.marketId,
      state.settlementBandPct,
    ]
  );

  const isLightPhone = brandPreset === "CLEAN_LIGHT";

  return (
    <div className="grid gap-8 lg:grid-cols-12 items-start">
      {/* Left 7 cols: Institutional B2B Securities Desk Console */}
      <div className="space-y-6 lg:col-span-7">
        {/* Editorial Hero Card with Nano Banana 3 Busan Skyline */}
        <section className="glass-panel overflow-hidden rounded-[22px]">
          <div className="relative h-44 w-full overflow-hidden">
            <img
              src="/images/busan-skyline-luxury.jpg"
              alt="부산 마린시티와 광안대교 블루아워 야경"
              className="h-full w-full object-cover opacity-85"
            />
            <div
              className="absolute inset-0"
              style={{
                background:
                  "linear-gradient(180deg, rgba(6,8,13,0.25) 0%, rgba(12,16,24,0.82) 72%, rgba(12,16,24,1) 100%)",
              }}
            />
            <div className="absolute bottom-4 left-6 right-6 flex flex-wrap items-end justify-between gap-3">
              <div>
                <div className="inline-flex items-center gap-1.5 rounded-full border border-[#5B9BFF]/40 bg-[#06080D]/80 px-3 py-1 font-mono text-[10.5px] font-semibold text-[#AAC7FF] backdrop-blur-md">
                  <Building2 className="h-3.5 w-3.5" />
                  KR B2B WHITE-LABEL ENGINE · 2027~ 협의 대상
                </div>
                <h1 className="mt-2 text-[22px] font-semibold tracking-[-0.02em] text-[#F1F5F9] sm:text-[25px]">
                  증권사 앱(MTS) 안에 올리는 원금지급형 DLB 엔진
                </h1>
              </div>
              <span className="font-mono text-[10px] text-[#94A3B8]/80">
                AI-GENERATED EDITORIAL VISUAL
              </span>
            </div>
          </div>

          <div className="p-6 pt-3">
            <p className="text-[13.5px] leading-[1.65] text-[#94A3B8]">
              한국 사용자는 별도 앱이나 코인 지갑을 설치하지 않습니다. 국내 인가 증권사가 원금지급형
              DLB를 직접 발행하고, Eave는{" "}
              <strong className="font-semibold text-[#F1F5F9]">
                글로벌 솔라나 풀에서 형성된 기준선(K*) 피드와 임베디드 UI·정산 SW
              </strong>
              만 B2B 라이선스로 공급합니다.
            </p>

            {/* Controls Row */}
            <div className="mt-5 grid gap-4 rounded-[16px] border border-white/[0.07] bg-[#070A11] p-4 sm:grid-cols-2">
              <div>
                <div className="text-[11.5px] font-medium text-[#94A3B8]">MTS 화이트라벨 테마</div>
                <div className="mt-2 grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setBrandPreset("OBSIDIAN_PB")}
                    className={`rounded-[10px] border px-3 py-2 text-[12px] font-semibold transition ${
                      brandPreset === "OBSIDIAN_PB"
                        ? "border-[#10E5A0]/45 bg-[#10E5A0]/12 text-[#70FFC0]"
                        : "border-white/[0.08] bg-[#0D121C] text-[#94A3B8] hover:text-white"
                    }`}
                  >
                    PB 다크 MTS
                  </button>
                  <button
                    type="button"
                    onClick={() => setBrandPreset("CLEAN_LIGHT")}
                    className={`rounded-[10px] border px-3 py-2 text-[12px] font-semibold transition ${
                      brandPreset === "CLEAN_LIGHT"
                        ? "border-[#5B9BFF]/50 bg-[#5B9BFF]/15 text-[#AAC7FF]"
                        : "border-white/[0.08] bg-[#0D121C] text-[#94A3B8] hover:text-white"
                    }`}
                  >
                    리테일 라이트 MTS
                  </button>
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between text-[11.5px] font-medium text-[#94A3B8]">
                  <span>증권사 1회차 특판 발행 규모</span>
                  <span className="font-mono font-semibold tabular-nums text-[#F1F5F9]">
                    {issueSizeBillion}억 원
                  </span>
                </div>
                <div className="mt-2 grid grid-cols-3 gap-2">
                  {[100, 200, 300].map((v) => (
                    <button
                      key={v}
                      type="button"
                      onClick={() => setIssueSizeBillion(v)}
                      className={`rounded-[10px] border py-2 font-mono text-[12px] font-semibold tabular-nums transition ${
                        issueSizeBillion === v
                          ? "border-[#10E5A0]/45 bg-[#10E5A0]/12 text-[#70FFC0]"
                          : "border-white/[0.08] bg-[#0D121C] text-[#94A3B8] hover:text-white"
                      }`}
                    >
                      {v}억
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* 3 Institutional KPI Tiles */}
            <div className="mt-4 grid gap-3 sm:grid-cols-3">
              <div className="rounded-[14px] border border-white/[0.07] bg-[#090D15] p-4">
                <div className="text-[11px] font-medium text-[#94A3B8]">솔라나 실시간 기준선</div>
                <div className="mt-1 font-mono text-[22px] font-semibold tabular-nums text-[#70FFC0]">
                  {liveK >= 0 ? "+" : ""}
                  {liveK.toFixed(1)}%
                </div>
                <div className="mt-0.5 text-[11px] text-[#64748B]">오더북 변경 즉시 반영</div>
              </div>
              <div className="rounded-[14px] border border-white/[0.07] bg-[#090D15] p-4">
                <div className="text-[11px] font-medium text-[#94A3B8]">증권사 방향 위험</div>
                <div className="mt-1 font-mono text-[22px] font-semibold tabular-nums text-[#F1F5F9]">
                  0원
                </div>
                <div className="mt-0.5 text-[11px] text-[#64748B]">오름+내림 연 6.75% 고정</div>
              </div>
              <div className="rounded-[14px] border border-white/[0.07] bg-[#090D15] p-4">
                <div className="text-[11px] font-medium text-[#94A3B8]">B2B 추정 연 매출 (연 4회)</div>
                <div className="mt-1 font-mono text-[22px] font-semibold tabular-nums text-[#AAC7FF]">
                  {formatKrwMan(totalB2bAnnualMan)}
                </div>
                <div className="mt-0.5 text-[11px] text-[#64748B]">고정 $50K + 회당 5bp (추정)</div>
              </div>
            </div>
          </div>
        </section>

        {/* Live B2B JSON Term Sheet Terminal */}
        <section className="glass-panel rounded-[20px] p-5">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="h-2 w-2 rounded-full bg-[#10E5A0] animate-pulse" />
              <Code2 className="h-4 w-4 text-[#70FFC0]" />
              <span className="font-mono text-[11.5px] font-semibold uppercase tracking-[0.06em] text-[#CBD5E1]">
                LIVE K* ORACLE FEED · /api/state → DLB TERM SHEET
              </span>
            </div>
            <span className="rounded-full border border-[#10E5A0]/35 bg-[#10E5A0]/10 px-2.5 py-0.5 font-mono text-[10.5px] font-semibold text-[#70FFC0]">
              SYNCED K* {liveK >= 0 ? "+" : ""}
              {liveK.toFixed(1)}%
            </span>
          </div>
          <pre className="max-h-[250px] overflow-auto rounded-[14px] border border-white/[0.06] bg-[#05070B] p-4 font-mono text-[11.5px] leading-[1.65] text-[#CBD5E1]">
            {dlbTermSheetJson}
          </pre>
        </section>

        {/* Legal Boundary Summary */}
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="glass-panel-subtle rounded-[18px] p-4">
            <div className="flex items-center gap-2 text-[13px] font-semibold text-[#F1F5F9]">
              <Landmark className="h-4 w-4 text-[#5B9BFF]" />
              한국 법적 정합성 근거
            </div>
            <ul className="mt-2.5 space-y-1.5 text-[12px] leading-[1.6] text-[#94A3B8]">
              <li>· 한국 상품에 퍼블릭 블록체인 미사용 (전자증권법 준수)</li>
              <li>· 자본시장법 제10조②: 인가 증권사 발행 시 도박죄 배제</li>
              <li>· 금소법 제22조: 독자 청약 중개 대신 증권사 앱 내 화이트라벨 SW</li>
            </ul>
          </div>
          <div className="rounded-[18px] border border-[#FF6B78]/25 bg-[#FF6B78]/[0.05] p-4">
            <div className="flex items-center gap-2 text-[13px] font-semibold text-[#FF8A95]">
              <ShieldAlert className="h-4 w-4" />
              하지 않는 것 (원천 차단)
            </div>
            <ul className="mt-2.5 space-y-1.5 text-[12px] leading-[1.6] text-[#CBD5E1]/85">
              <li>· 한국인·미국인에게 글로벌 솔라나 풀 직접 개방</li>
              <li>· 원금 절대 보장이나 무손실 같은 과장 문구 사용</li>
              <li>· DB증권을 기존 제휴사로 표기 (2027년 이후 협의 대상 명시)</li>
            </ul>
          </div>
        </div>
      </div>

      {/* Right 5 cols: Stitch-Grade Floating iPhone 16 Pro Frame */}
      <div className="flex flex-col items-center lg:col-span-5 lg:items-end">
        <div className="relative w-full max-w-[376px] rounded-[46px] border border-white/15 bg-[#1B1F2A] p-[11px] shadow-[0_36px_80px_rgba(0,0,0,0.75)]">
          {/* Inner Phone Display */}
          <div
            className={`flex w-full flex-col overflow-hidden rounded-[36px] border transition-colors duration-200 ${
              isLightPhone
                ? "border-black/10 bg-[#F7F8FA] text-[#111827]"
                : "border-white/[0.08] bg-[#080B12] text-[#F1F5F9]"
            }`}
          >
            {/* Dynamic Island & Status Bar */}
            <div className="flex items-center justify-between px-6 pb-2 pt-3.5">
              <span className="font-mono text-[11px] font-semibold tabular-nums">9:41</span>
              <div className="flex h-6 w-24 items-center justify-end rounded-full bg-black px-2.5">
                <span className="h-2 w-2 rounded-full bg-[#1C2230]" />
              </div>
              <div className="flex items-center gap-1.5 opacity-80">
                <Wifi className="h-3.5 w-3.5" />
                <span className="font-mono text-[10px] font-bold">5G</span>
              </div>
            </div>

            {/* MTS Navigation Bar */}
            <div
              className={`flex items-center justify-between border-b px-5 py-3 ${
                isLightPhone ? "border-black/[0.06]" : "border-white/[0.06]"
              }`}
            >
              <div className="flex items-center gap-1.5">
                <ChevronLeft className="h-4 w-4 opacity-60" />
                <span className="text-[12px] font-semibold opacity-80">
                  국내 인가 증권사 · MTS
                </span>
              </div>
              <span
                className={`rounded-full px-2.5 py-0.5 font-mono text-[10px] font-semibold ${
                  isLightPhone
                    ? "bg-[#111827]/8 text-[#374151]"
                    : "bg-white/[0.07] text-[#CBD5E1]"
                }`}
              >
                DLB
              </span>
            </div>

            {/* Embedded DLB Content */}
            <div className="space-y-4 p-5">
              {/* Product Title */}
              <div>
                <div className="flex items-center gap-1.5">
                  <span className="h-2 w-2 rounded-full bg-[#10E5A0]" />
                  <span
                    className={`font-mono text-[11px] font-semibold ${
                      isLightPhone ? "text-[#059669]" : "text-[#70FFC0]"
                    }`}
                  >
                    Eave Inside · 화이트라벨 예시
                  </span>
                </div>
                <h2 className="mt-1 text-[18px] font-semibold tracking-[-0.02em]">
                  {state.shortLabel} {assetLabel} 1년 DLB
                </h2>
                <p className={`mt-0.5 text-[12px] ${isLightPhone ? "text-[#6B7280]" : "text-[#94A3B8]"}`}>
                  만기 원금 지급형 · 솔라나 기준선{" "}
                  <strong className="font-mono">
                    K* {liveK >= 0 ? "+" : ""}
                    {liveK.toFixed(1)}%
                  </strong>
                </p>
              </div>

              {/* Direction Switch */}
              <div
                className={`grid grid-cols-2 gap-1.5 rounded-[12px] p-1 ${
                  isLightPhone ? "bg-[#E5E7EB]/70" : "border border-white/[0.07] bg-[#0D111A]"
                }`}
              >
                <button
                  type="button"
                  onClick={() => {
                    setMtsSide("UP");
                    setMtsSubmitted(false);
                  }}
                  className={`rounded-[9px] py-2 text-[12px] font-semibold transition ${
                    mtsSide === "UP"
                      ? isLightPhone
                        ? "bg-white text-[#059669] shadow-sm"
                        : "bg-[#10E5A0]/15 text-[#70FFC0] shadow-[inset_0_0_0_1px_rgba(16,229,160,0.4)]"
                      : "opacity-60 hover:opacity-100"
                  }`}
                >
                  ▲ 오름형 DLB
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMtsSide("DOWN");
                    setMtsSubmitted(false);
                  }}
                  className={`rounded-[9px] py-2 text-[12px] font-semibold transition ${
                    mtsSide === "DOWN"
                      ? isLightPhone
                        ? "bg-white text-[#2563EB] shadow-sm"
                        : "bg-[#5B9BFF]/18 text-[#AAC7FF] shadow-[inset_0_0_0_1px_rgba(91,155,255,0.45)]"
                      : "opacity-60 hover:opacity-100"
                  }`}
                >
                  ▼ 내림형 DLB
                </button>
              </div>

              {/* Yield Highlight Card */}
              <div
                className={`rounded-[16px] border p-4 ${
                  isLightPhone
                    ? "border-black/[0.06] bg-white shadow-sm"
                    : "border-white/[0.08] bg-[#0F1420]"
                }`}
              >
                <div className="flex items-baseline justify-between">
                  <span className={`text-[12px] ${isLightPhone ? "text-[#6B7280]" : "text-[#94A3B8]"}`}>
                    예상 연 수익률 (세전)
                  </span>
                  <span
                    className={`font-mono text-[24px] font-semibold tabular-nums ${
                      mtsSide === "UP"
                        ? isLightPhone
                          ? "text-[#059669]"
                          : "text-[#10E5A0]"
                        : isLightPhone
                        ? "text-[#2563EB]"
                        : "text-[#5B9BFF]"
                    }`}
                  >
                    연 {selectedRate.toFixed(2)}%
                  </span>
                </div>

                <div
                  className={`my-3 h-px ${isLightPhone ? "bg-black/[0.06]" : "bg-white/[0.06]"}`}
                />

                <div className="space-y-2 text-[12.5px]">
                  <div className="flex items-center justify-between">
                    <span className={isLightPhone ? "text-[#6B7280]" : "text-[#94A3B8]"}>
                      청약 금액
                    </span>
                    <span className="font-mono font-semibold tabular-nums">
                      {formatKrwMan(mtsAmount)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className={isLightPhone ? "text-[#6B7280]" : "text-[#94A3B8]"}>
                      만기 예상 수령액
                    </span>
                    <span className="font-mono font-semibold tabular-nums">
                      {formatKrwMan(Math.round(totalMan))}
                    </span>
                  </div>
                </div>

                {/* Amount Quick Chips */}
                <div className="mt-3.5 grid grid-cols-4 gap-1.5">
                  {[500, 1000, 3000, 5000].map((v) => (
                    <button
                      key={v}
                      type="button"
                      onClick={() => setMtsAmount(v)}
                      className={`rounded-[8px] py-1.5 font-mono text-[11px] font-semibold transition ${
                        mtsAmount === v
                          ? isLightPhone
                            ? "bg-[#111827] text-white"
                            : "bg-[#10E5A0]/15 text-[#70FFC0] shadow-[inset_0_0_0_1px_rgba(16,229,160,0.35)]"
                          : isLightPhone
                          ? "bg-[#F3F4F6] text-[#4B5563]"
                          : "bg-white/[0.04] text-[#94A3B8]"
                      }`}
                    >
                      {v >= 1000 ? `${v / 1000}천만` : `${v}만`}
                    </button>
                  ))}
                </div>

                {/* Live Index Slider */}
                <div className="mt-4">
                  <div className="flex items-center justify-between text-[11.5px]">
                    <span className={isLightPhone ? "text-[#6B7280]" : "text-[#94A3B8]"}>
                      1년 뒤 {state.shortLabel} 지수
                    </span>
                    <span className="font-mono font-semibold tabular-nums">
                      {mtsChangePct >= 0 ? "+" : ""}
                      {mtsChangePct.toFixed(1)}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={-12}
                    max={14}
                    step={0.1}
                    value={mtsChangePct}
                    onChange={(e) => setMtsChangePct(Number(e.target.value))}
                    className={`${mtsSide === "UP" ? "eave-slider" : "eave-slider-blue"} mt-2 w-full`}
                  />
                  <div className="mt-1 flex justify-between font-mono text-[10px] opacity-55">
                    <span>-12%</span>
                    <span>기준 {liveK >= 0 ? "+" : ""}{liveK.toFixed(1)}%</span>
                    <span>+14%</span>
                  </div>
                </div>
              </div>

              {/* Auto Cancel Toggle */}
              <label
                className={`flex cursor-pointer items-center justify-between rounded-[12px] border px-3.5 py-2.5 text-[11.5px] ${
                  isLightPhone
                    ? "border-black/[0.07] bg-white"
                    : "border-white/[0.07] bg-[#0E131D]"
                }`}
              >
                <span className="font-medium">
                  확정 기준선 {(liveK + 1.2).toFixed(1)}% 초과 시 자동 취소
                </span>
                <input
                  type="checkbox"
                  checked={mtsCancelToggle}
                  onChange={(e) => setMtsCancelToggle(e.target.checked)}
                  className="h-4 w-4 accent-[#10E5A0]"
                />
              </label>

              {/* CTA */}
              {mtsSubmitted ? (
                <div
                  className={`flex items-center gap-2 rounded-[14px] border p-3.5 text-[12px] font-semibold ${
                    isLightPhone
                      ? "border-[#10B981]/35 bg-[#ECFDF5] text-[#047857]"
                      : "border-[#10E5A0]/40 bg-[#10E5A0]/12 text-[#70FFC0]"
                  }`}
                >
                  <CheckCircle2 className="h-4 w-4 shrink-0" />
                  <span>
                    모의 청약 조건 확인 완료 ({mtsSide === "UP" ? "오름형" : "내림형"}{" "}
                    {formatKrwMan(mtsAmount)}). 실제 거래는 발생하지 않습니다.
                  </span>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setMtsSubmitted(true)}
                  className={`w-full rounded-[14px] py-3.5 text-[13.5px] font-semibold transition active:scale-[0.99] ${
                    mtsSide === "UP"
                      ? "bg-[#10E5A0] text-[#042317] shadow-[0_0_24px_rgba(16,229,160,0.22)] hover:brightness-110"
                      : "bg-[#5B9BFF] text-[#041835] shadow-[0_0_24px_rgba(91,155,255,0.24)] hover:brightness-110"
                  }`}
                >
                  {formatKrwMan(mtsAmount)} 모의 청약 조건 확인
                </button>
              )}

              <p
                className={`text-[10px] leading-[1.55] ${
                  isLightPhone ? "text-[#6B7280]" : "text-[#64748B]"
                }`}
              >
                만기에 원금을 돌려받는 원금지급형 DLB 구조 예시이며 발행 증권사 신용위험이
                존재하고 예금자보호 대상이 아닙니다. 중도상환 시 원금 손실이 발생할 수 있습니다.
                DB증권은 2027년 이후 B2B 협의 대상입니다.
              </p>
            </div>

            {/* Home Indicator */}
            <div className="flex justify-center pb-2.5 pt-1">
              <div
                className={`h-1 w-28 rounded-full ${
                  isLightPhone ? "bg-black/15" : "bg-white/20"
                }`}
              />
            </div>
          </div>
        </div>

        <div className="mt-3 flex items-center gap-1.5 text-[11.5px] text-[#94A3B8]">
          <ShieldCheck className="h-3.5 w-3.5 text-[#10E5A0]" />
          오더북에서 주문을 추가하면 모바일 MTS의 기준선 K*도 즉시 동기화됩니다.
        </div>
      </div>
    </div>
  );
}
