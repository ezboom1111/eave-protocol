"use client";

import React, { useMemo, useState } from "react";
import {
  Building2,
  CheckCircle2,
  Code2,
  Landmark,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
} from "lucide-react";
import { CohortState } from "@/lib/cohort-engine";
import { computePayoff, formatKrwMan } from "@/lib/eave-math";

interface WhiteLabelMtsViewProps {
  state: CohortState;
}

export default function WhiteLabelMtsView({ state }: WhiteLabelMtsViewProps) {
  const [brandPreset, setBrandPreset] = useState<"DB_BLUE" | "NEUTRAL_DARK">("DB_BLUE");
  const [issueSizeBillion, setIssueSizeBillion] = useState<number>(200); // 200억 원 특판 회차
  const [mtsSide, setMtsSide] = useState<"UP" | "DOWN">("UP");
  const [mtsAmount, setMtsAmount] = useState<number>(3000); // 만 원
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

  // B2B 라이선스 수익 추정: 연간 고정 $50K (~6,750만 원) + 발행액 5bp
  const fixedLicenseMan = 6750;
  const bpsFeeMan = Math.round(issueSizeBillion * 10000 * 0.0005); // 5bp
  const totalB2bAnnualMan = fixedLicenseMan + bpsFeeMan * 4; // 분기 1회(연 4회) 가정

  const accentBg = brandPreset === "DB_BLUE" ? "bg-[#004EA2]" : "bg-[#191F28]";
  const accentText = brandPreset === "DB_BLUE" ? "text-[#004EA2]" : "text-[#191F28]";

  const dlbTermSheetJson = useMemo(
    () =>
      JSON.stringify(
        {
          productType: "KRW_PRINCIPAL_PROTECTED_DLB_WHITE_LABEL",
          status: "PROPOSED_B2B_SPEC_2027_PLUS",
          issuerRole: "Licensed KR Securities Firm (e.g. DB증권 협의 대상)",
          eaveRole: "White-Label UI Widget + Solana Clearing Baseline Feed + Settlement Engine",
          blockchainInKorea: false,
          marketId: state.marketId,
          assetCategory: state.assetCategory,
          underlyingIndex: state.indexName,
          solanaOracleFeed: {
            sourceCohort: state.cohortId,
            liveClearingBaselineK: `${liveK >= 0 ? "+" : ""}${liveK.toFixed(1)}%`,
            bandRange: `${state.bandMinPct >= 0 ? "+" : ""}${state.bandMinPct.toFixed(1)}% ~ ${state.bandMaxPct >= 0 ? "+" : ""}${state.bandMaxPct.toFixed(1)}%`,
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
    [issueSizeBillion, liveK, state.clearing.inputSha256, state.cohortId, state.settlementBandPct]
  );

  return (
    <div className="grid gap-5 lg:grid-cols-12">
      {/* Left 7 cols: B2B Securities Desk Console */}
      <div className="space-y-5 lg:col-span-7">
        {/* Header Card */}
        <div className="rounded-[20px] border border-[#E5E8EB] bg-white p-6">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <div className="inline-flex items-center gap-1.5 rounded-full bg-[#3182F6]/10 px-2.5 py-1 text-[11px] font-bold text-[#3182F6]">
                <Building2 className="h-3.5 w-3.5" />
                한국 B2B 화이트라벨 SW 콘솔 (2027~ 협의 대상)
              </div>
              <h2 className="mt-2.5 text-[22px] font-bold tracking-[-0.02em] text-[#191F28]">
                증권사 앱(MTS) 안에 올리는 원금지급형 DLB 엔진
              </h2>
              <p className="mt-1 text-[13.5px] leading-[1.6] text-[#4E5968]">
                한국 사용자는 새 앱이나 코인 지갑을 깔지 않습니다. 인가 증권사가 원금지급형 DLB를 직접
                발행하고, Eave는 <strong>솔라나에서 형성된 기준선(K*) 피드와 임베디드 UI·정산 SW</strong>를
                공급합니다.
              </p>
            </div>
            <img
              src="/images/busan-finance.jpg"
              alt="부산 금융 스카이라인"
              className="hidden h-16 w-24 shrink-0 rounded-[12px] object-cover sm:block"
            />
          </div>

          {/* Controls */}
          <div className="mt-5 grid gap-4 rounded-[16px] border border-[#E5E8EB] bg-[#F9FAFB] p-4 sm:grid-cols-2">
            <div>
              <div className="text-[12px] font-semibold text-[#4E5968]">화이트라벨 테마 미리보기</div>
              <div className="mt-2 grid grid-cols-2 gap-2">
                <button
                  onClick={() => setBrandPreset("DB_BLUE")}
                  className={`rounded-[10px] px-3 py-2 text-[12px] font-bold transition ${
                    brandPreset === "DB_BLUE"
                      ? "bg-[#004EA2] text-white"
                      : "border border-[#E5E8EB] bg-white text-[#4E5968]"
                  }`}
                >
                  증권사 블루 (예시)
                </button>
                <button
                  onClick={() => setBrandPreset("NEUTRAL_DARK")}
                  className={`rounded-[10px] px-3 py-2 text-[12px] font-bold transition ${
                    brandPreset === "NEUTRAL_DARK"
                      ? "bg-[#191F28] text-white"
                      : "border border-[#E5E8EB] bg-white text-[#4E5968]"
                  }`}
                >
                  다크 화이트라벨
                </button>
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between text-[12px] font-semibold text-[#4E5968]">
                <span>증권사 1회차 특판 발행 규모</span>
                <span className="font-mono font-bold text-[#191F28]">{issueSizeBillion}억 원</span>
              </div>
              <div className="mt-2 grid grid-cols-3 gap-2">
                {[100, 200, 300].map((v) => (
                  <button
                    key={v}
                    onClick={() => setIssueSizeBillion(v)}
                    className={`rounded-[10px] py-2 font-mono text-[12px] font-bold transition ${
                      issueSizeBillion === v
                        ? "bg-[#191F28] text-white"
                        : "border border-[#E5E8EB] bg-white text-[#4E5968]"
                    }`}
                  >
                    {v}억
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Live Link from Solana Clearing Engine */}
          <div className="mt-4 grid gap-3 sm:grid-cols-3">
            <div className="rounded-[14px] border border-[#E5E8EB] bg-white p-3.5">
              <div className="text-[11px] font-semibold text-[#8B95A1]">솔라나 실시간 연동 기준선</div>
              <div className="mt-1 font-mono text-[22px] font-bold text-[#03B26C]">
                +{liveK.toFixed(1)}%
              </div>
              <div className="text-[11px] text-[#8B95A1]">오더북 변경 시 즉시 반영</div>
            </div>
            <div className="rounded-[14px] border border-[#E5E8EB] bg-white p-3.5">
              <div className="text-[11px] font-semibold text-[#8B95A1]">증권사 방향 위험 (보존식)</div>
              <div className="mt-1 font-mono text-[22px] font-bold text-[#191F28]">0원</div>
              <div className="text-[11px] text-[#8B95A1]">오름+내림 합계 연 6.75% 고정</div>
            </div>
            <div className="rounded-[14px] border border-[#E5E8EB] bg-white p-3.5">
              <div className="text-[11px] font-semibold text-[#8B95A1]">Eave B2B 추정 연 매출 (연 4회)</div>
              <div className="mt-1 font-mono text-[22px] font-bold text-[#3182F6]">
                {formatKrwMan(totalB2bAnnualMan)}
              </div>
              <div className="text-[11px] text-[#8B95A1]">고정 $50K + 회당 5bp (모델 추정)</div>
            </div>
          </div>
        </div>

        {/* Live Term Sheet JSON Feed */}
        <div className="rounded-[20px] border border-[#E5E8EB] bg-[#0A0A0E] p-5 text-white">
          <div className="mb-3 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Code2 className="h-4 w-4 text-[#03B26C]" />
              <span className="font-mono text-[12px] font-bold text-white">
                LIVE B2B API PAYLOAD · /api/state → DLB TERM SHEET
              </span>
            </div>
            <span className="rounded-full bg-[#03B26C]/15 px-2.5 py-0.5 font-mono text-[10.5px] font-bold text-[#03B26C]">
              SYNCED K* +{liveK.toFixed(1)}%
            </span>
          </div>
          <pre className="max-h-[250px] overflow-auto rounded-[12px] bg-black/50 p-3.5 font-mono text-[11.5px] leading-[1.6] text-white/80">
            {dlbTermSheetJson}
          </pre>
        </div>

        {/* Legal Boundary Summary */}
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="rounded-[16px] border border-[#E5E8EB] bg-white p-4">
            <div className="flex items-center gap-2 text-[13px] font-bold text-[#191F28]">
              <Landmark className="h-4 w-4 text-[#3182F6]" />
              한국 법적 정합성 근거
            </div>
            <ul className="mt-2 space-y-1.5 text-[12px] leading-[1.55] text-[#4E5968]">
              <li>· 한국 상품에 퍼블릭 블록체인 미사용 (전자증권법 준수)</li>
              <li>· 자본시장법 제10조②: 인가 증권사 발행 시 도박죄 배제</li>
              <li>· 금소법 제22조: 독자 청약 중개 대신 증권사 앱 내 화이트라벨 SW</li>
            </ul>
          </div>
          <div className="rounded-[16px] border border-[#F04452]/25 bg-[#F04452]/[0.03] p-4">
            <div className="flex items-center gap-2 text-[13px] font-bold text-[#F04452]">
              <ShieldAlert className="h-4 w-4" />
              하지 않는 것 (원천 차단)
            </div>
            <ul className="mt-2 space-y-1.5 text-[12px] leading-[1.55] text-[#4E5968]">
              <li>· 한국인·미국인에게 솔라나 풀 직접 개방</li>
              <li>· &ldquo;원금 100% 보장 · 손실 0원&rdquo; 과장 광고</li>
              <li>· DB증권을 기존 파트너로 표기 (2027~ 협의 대상 명시)</li>
            </ul>
          </div>
        </div>
      </div>

      {/* Right 5 cols: Interactive Embedded Korean Securities MTS Mobile Preview */}
      <div className="flex flex-col items-center lg:col-span-5">
        <div className="w-full max-w-[390px] overflow-hidden rounded-[36px] border-[8px] border-[#191F28] bg-[#F2F4F6] shadow-xl">
          {/* Phone Status Bar + MTS App Header */}
          <div className={`${accentBg} px-5 pb-4 pt-3 text-white`}>
            <div className="flex items-center justify-between font-mono text-[10.5px] text-white/75">
              <span>9:41</span>
              <span className="flex items-center gap-1">
                <Smartphone className="h-3 w-3" /> MTS EMBEDDED PREVIEW
              </span>
            </div>
            <div className="mt-3 flex items-center justify-between">
              <div>
                <div className="text-[11px] font-medium text-white/75">
                  증권사 특판 원금지급형 DLB (화이트라벨 예시)
                </div>
                <div className="text-[16px] font-bold tracking-tight">
                  {state.shortLabel} {assetLabel} 1년 DLB
                </div>
              </div>
              <span className="rounded-md bg-white/15 px-2 py-1 font-mono text-[10px] font-bold">
                Eave Inside
              </span>
            </div>
          </div>

          {/* Mobile Body */}
          <div className="space-y-3 p-4">
            {/* Hero Mini Card */}
            <div className="rounded-[18px] bg-white p-4 shadow-sm">
              <div className="flex items-center gap-3">
                <img
                  src="/images/hero-haeundae.jpg"
                  alt="해운대"
                  className="h-11 w-11 rounded-[10px] object-cover"
                />
                <div className="min-w-0 flex-1">
                  <div className="text-[12px] font-semibold text-[#8B95A1]">
                    솔라나 풀 연동 확정 기준선
                  </div>
                  <div className="flex items-baseline gap-2">
                    <span className="font-mono text-[22px] font-bold text-[#191F28]">
                      {liveK >= 0 ? "+" : ""}{liveK.toFixed(1)}%
                    </span>
                    <span className="text-[11px] font-semibold text-[#03B26C]">
                      밴드 {state.bandMinPct >= 0 ? "+" : ""}{state.bandMinPct.toFixed(1)}~+{state.bandMaxPct.toFixed(1)}% · 1년
                    </span>
                  </div>
                </div>
              </div>

              {/* Direction Switch */}
              <div className="mt-3.5 grid grid-cols-2 gap-2">
                <button
                  onClick={() => {
                    setMtsSide("UP");
                    setMtsSubmitted(false);
                  }}
                  className={`rounded-[12px] border p-2.5 text-left transition ${
                    mtsSide === "UP"
                      ? "border-[#F04452] bg-[#F04452]/5"
                      : "border-[#E5E8EB] bg-[#F9FAFB]"
                  }`}
                >
                  <div className="text-[12px] font-bold text-[#F04452]">▲ 오름형 DLB</div>
                  <div className="mt-0.5 text-[10.5px] text-[#4E5968]">
                    기준선보다 더 오르면 최대 6.75%
                  </div>
                </button>
                <button
                  onClick={() => {
                    setMtsSide("DOWN");
                    setMtsSubmitted(false);
                  }}
                  className={`rounded-[12px] border p-2.5 text-left transition ${
                    mtsSide === "DOWN"
                      ? "border-[#3182F6] bg-[#3182F6]/5"
                      : "border-[#E5E8EB] bg-[#F9FAFB]"
                  }`}
                >
                  <div className="text-[12px] font-bold text-[#3182F6]">▼ 내림형 DLB</div>
                  <div className="mt-0.5 text-[10.5px] text-[#4E5968]">
                    주춤·하락하면 최대 6.75%
                  </div>
                </button>
              </div>
            </div>

            {/* Interactive Slider inside MTS */}
            <div className="rounded-[18px] bg-white p-4 shadow-sm">
              <div className="flex items-center justify-between">
                <span className="text-[12px] font-semibold text-[#4E5968]">청약 금액</span>
                <span className="font-mono text-[15px] font-bold text-[#191F28]">
                  {formatKrwMan(mtsAmount)}
                </span>
              </div>
              <div className="mt-2 grid grid-cols-4 gap-1.5">
                {[500, 1000, 3000, 5000].map((v) => (
                  <button
                    key={v}
                    onClick={() => setMtsAmount(v)}
                    className={`rounded-[8px] py-1.5 text-[11px] font-bold ${
                      mtsAmount === v
                        ? `${accentBg} text-white`
                        : "bg-[#F2F4F6] text-[#4E5968]"
                    }`}
                  >
                    {v >= 1000 ? `${v / 1000}천만` : `${v}만`}
                  </button>
                ))}
              </div>

              <div className="mt-4">
                <div className="flex items-center justify-between text-[12px]">
                  <span className="font-semibold text-[#4E5968]">1년 뒤 {state.shortLabel} 지수 변화</span>
                  <span
                    className={`font-mono font-bold ${
                      mtsChangePct >= 0 ? "text-[#F04452]" : "text-[#3182F6]"
                    }`}
                  >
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
                  className="mt-1.5 w-full"
                />
              </div>

              {/* Result Box */}
              <div className="mt-3 rounded-[12px] bg-[#F9FAFB] p-3">
                <div className="flex items-baseline justify-between">
                  <span className="text-[11.5px] font-semibold text-[#4E5968]">만기 예상 수령액 (세전)</span>
                  <span className={`font-mono text-[12px] font-bold ${accentText}`}>
                    연 {selectedRate.toFixed(2)}%
                  </span>
                </div>
                <div className="mt-1 font-mono text-[22px] font-bold text-[#191F28]">
                  {formatKrwMan(Math.round(totalMan))}
                </div>
                <div className="mt-1 grid grid-cols-3 gap-1.5 border-t border-[#E5E8EB] pt-2 text-center font-mono text-[10.5px]">
                  <div>
                    <div className="text-[#8B95A1]">최저</div>
                    <div className="font-bold text-[#191F28]">0.00%</div>
                  </div>
                  <div>
                    <div className="text-[#8B95A1]">예금(세후)</div>
                    <div className="font-bold text-[#4E5968]">3.07%</div>
                  </div>
                  <div>
                    <div className="text-[#8B95A1]">최대</div>
                    <div className="font-bold text-[#191F28]">6.75%</div>
                  </div>
                </div>
              </div>

              {/* Auto cancel toggle */}
              <label className="mt-3 flex cursor-pointer items-center justify-between rounded-[10px] border border-[#E5E8EB] px-3 py-2">
                <span className="text-[11px] font-semibold text-[#4E5968]">
                  확정 기준선 +3.5% 초과 시 자동 취소
                </span>
                <input
                  type="checkbox"
                  checked={mtsCancelToggle}
                  onChange={(e) => setMtsCancelToggle(e.target.checked)}
                  className="h-4 w-4 accent-[#191F28]"
                />
              </label>

              {/* CTA */}
              <button
                onClick={() => setMtsSubmitted(true)}
                className={`mt-3 w-full rounded-[12px] py-3 text-[13px] font-bold text-white transition ${accentBg}`}
              >
                {mtsSubmitted
                  ? "✓ 모의 청약 조건 확인 완료 (실제 판매 아님)"
                  : `${formatKrwMan(mtsAmount)} 모의 청약 조건 확인`}
              </button>

              {mtsSubmitted && (
                <div className="mt-2 flex items-start gap-1.5 rounded-[10px] bg-[#03B26C]/10 p-2.5 text-[11px] font-medium text-[#03B26C]">
                  <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  <span>
                    화이트라벨 위젯이 증권사 MTS 주문 API로 조건(기준선 +{liveK.toFixed(1)}%, 방향{" "}
                    {mtsSide === "UP" ? "오름" : "내림"})을 전달하는 모의 흐름입니다.
                  </span>
                </div>
              )}

              <p className="mt-2.5 text-[10px] leading-[1.45] text-[#8B95A1]">
                * 만기에 원금을 돌려받는 원금지급형 DLB 구조 예시이며 발행 증권사 신용위험이 존재하고
                예금자보호 대상이 아닙니다. 중도상환 시 원금 손실이 발생할 수 있습니다. DB증권은 2027년
                이후 B2B 협의 대상입니다.
              </p>
            </div>
          </div>
        </div>

        <div className="mt-3 flex items-center gap-1.5 text-[11.5px] font-medium text-[#8B95A1]">
          <ShieldCheck className="h-3.5 w-3.5 text-[#03B26C]" />
          오더북에서 주문을 추가하면 위 모바일 MTS의 기준선 K*도 즉시 바뀝니다.
        </div>
      </div>
    </div>
  );
}
