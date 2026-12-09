"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  Code2,
  Database,
  Download,
  ExternalLink,
  Lock,
  PauseCircle,
  Play,
  RefreshCw,
  RotateCcw,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Zap,
} from "lucide-react";
import type { CohortPhase, CohortState, Side } from "@/lib/cohort-engine";
import type { MarketId } from "@/lib/busan-markets";
import {
  HAEUNDAE_COHORT,
  bankDepositAfterTaxPct,
  computePayoff,
  estimateExpectedYieldAndZeroProb,
  formatKrwMan,
} from "@/lib/eave-math";
import { PayoffChart } from "./PayoffChart";
import BandClearingChart from "./BandClearingChart";
import WhiteLabelMtsView from "./WhiteLabelMtsView";
import BusanDistrictMap, { type BusanMarketSummary } from "./BusanDistrictMap";
import ForwardCurvePanel from "./ForwardCurvePanel";
import PersonaWizardModal, { type PersonaRecommendation } from "./PersonaWizardModal";
import { ANCHOR_VERIFICATION, TOKEN_EXTENSIONS } from "@/lib/anchor-contract-meta";

type AppMode = "SOLANA_PROTOCOL" | "KR_B2B_WHITELABEL";
type WorkspaceTab = "BUSAN_MAP" | "ORDERBOOK" | "SIMULATOR" | "LIFECYCLE" | "DEVNET";

interface DevnetLiveInfo {
  rpcEndpoint: string;
  rpcOnline: boolean;
  liveSlot: number | null;
  operatorPubkey: string;
  operatorSol: number | null;
  proofs: {
    mode: string;
    network: string;
    steps: Array<{
      step: number;
      title: string;
      status: string;
      summary: string;
      signature: string;
      explorerUrl: string;
      errorCode?: string;
    }>;
    settlementCheck: {
      upReturnPct: number;
      downReturnPct: number;
      diff: number;
    };
  };
  checkedAt: string;
}

const PHASE_META: Record<
  CohortPhase,
  { label: string; short: string; pillClass: string; dotClass: string }
> = {
  OPEN: {
    label: "모집 중",
    short: "01 OPEN",
    pillClass: "border-[#10E5A0]/35 bg-[#10E5A0]/12 text-[#70FFC0]",
    dotClass: "bg-[#10E5A0]",
  },
  CLEARED: {
    label: "기준선 K* 확정",
    short: "02 CLEARED",
    pillClass: "border-[#5B9BFF]/35 bg-[#5B9BFF]/12 text-[#AAC7FF]",
    dotClass: "bg-[#5B9BFF]",
  },
  PAUSED_OBSERVATION: {
    label: "관측월 일시정지",
    short: "03 PAUSED",
    pillClass: "border-[#F5B942]/40 bg-[#F5B942]/12 text-[#F5B942]",
    dotClass: "bg-[#F5B942]",
  },
  ORACLE_POSTED: {
    label: "확정치 게시 (이의제기 7일)",
    short: "04 ORACLE",
    pillClass: "border-[#A78BFA]/40 bg-[#A78BFA]/12 text-[#C4B5FD]",
    dotClass: "bg-[#A78BFA]",
  },
  SETTLED: {
    label: "전원 정산 완료",
    short: "05 SETTLED",
    pillClass: "border-white/20 bg-white/10 text-white",
    dotClass: "bg-[#10E5A0]",
  },
};

const NAV_TABS: Array<{ id: WorkspaceTab; label: string }> = [
  { id: "BUSAN_MAP", label: "부산 지도" },
  { id: "ORDERBOOK", label: "청약 오더북" },
  { id: "SIMULATOR", label: "수익 계산기" },
  { id: "LIFECYCLE", label: "정산 원장" },
  { id: "DEVNET", label: "Solana 증명" },
];

const FIVE_RULES = [
  {
    num: "01",
    title: "모집 중 철회 금지 · 마감 때 기준선 확정",
    body: "공모주 희망 밴드처럼 마감 시점에 1:1 매칭이 가장 큰 기준선을 확정합니다. 허수 예치 후 막판 철회 조작을 원천 차단합니다.",
  },
  {
    num: "02",
    title: "남는 쪽은 비례 배정, 초과분 즉시 환불",
    body: "한쪽 쏠림 시 기준선이 먼저 움직여 반대편 앵커를 부르고, 그래도 남는 초과분은 안분 배정·즉시 환불합니다.",
  },
  {
    num: "03",
    title: "공식 지수 최초 확정치만 사용 + 표본 안전 게이트",
    body: "후속 소급 수정 분쟁을 막기 위해 최초 확정 공표치만 고정하고, 표본이 얇은 개별 상가·빌라는 오라클 안전 게이트에서 자동 차단합니다.",
  },
  {
    num: "04",
    title: "관측월 시작 전 O(1) 전송 일시정지",
    body: "실거래 신고 시차 선행매매 봇을 막기 위해 Token-2022 PausableConfig 단일 명령(약 1,683 CU)으로 민트 전체 전송을 멈춥니다.",
  },
  {
    num: "05",
    title: "이자 바닥 0% · 수수료는 발생 이자의 10%",
    body: "고정 bp 대신 발생 이자의 10%만 비례 수취해 저금리 국면 원금 침식을 막습니다. 최소 규모 미달 시 회차 취소·전액 환불합니다.",
  },
];

function fmtSigned(v: number, digits = 1): string {
  return `${v >= 0 ? "+" : ""}${v.toFixed(digits)}%`;
}

export default function EaveWorkspaceApp({
  initialState,
  initialMarkets,
}: {
  initialState: CohortState;
  initialMarkets: BusanMarketSummary[];
}) {
  const [appMode, setAppMode] = useState<AppMode>("SOLANA_PROTOCOL");
  const [activeTab, setActiveTab] = useState<WorkspaceTab>("BUSAN_MAP");
  const [markets, setMarkets] = useState<BusanMarketSummary[]>(initialMarkets);
  const [selectedMarketId, setSelectedMarketId] = useState<MarketId>(initialState.marketId);
  const [state, setState] = useState<CohortState>(initialState);
  const [devnet, setDevnet] = useState<DevnetLiveInfo | null>(null);
  const [busy, setBusy] = useState<boolean>(false);
  const [wizardOpen, setWizardOpen] = useState<boolean>(false);
  const [toast, setToast] = useState<{ type: "ok" | "warn" | "err"; text: string } | null>(null);

  // Order Form State
  const [orderSide, setOrderSide] = useState<Side>("UP");
  const [orderAmount, setOrderAmount] = useState<number>(3000);
  const [orderParticipant, setOrderParticipant] = useState<string>("내 부산 청약 주문");
  const [orderCancelEnabled, setOrderCancelEnabled] = useState<boolean>(true);
  const [orderCancelLimit, setOrderCancelLimit] = useState<number>(3.5);
  const [orderKycMode, setOrderKycMode] = useState<boolean>(true);

  // Simulator State
  const [simSide, setSimSide] = useState<Side>("UP");
  const [simAmount, setSimAmount] = useState<number>(3000);
  const [simChangePct, setSimChangePct] = useState<number>(5.1);
  const [openRuleIdx, setOpenRuleIdx] = useState<number>(0);
  const [waitlistEmail, setWaitlistEmail] = useState<string>("");
  const [waitlistCount, setWaitlistCount] = useState<number>(14);
  const [waitlistMsg, setWaitlistMsg] = useState<string | null>(null);

  // Lifecycle Oracle Input State
  const [oracleInputPct, setOracleInputPct] = useState<number>(5.1);

  const STORAGE_KEY = "eave_v42_market_cache_v1";

  const persistStateLocal = useCallback((next: CohortState) => {
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      const map = raw ? (JSON.parse(raw) as Record<string, CohortState>) : {};
      map[next.marketId] = next;
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(map));
    } catch {
      // ignore
    }
  }, []);

  const clearStateLocal = useCallback((marketId: string) => {
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (!raw) return;
      const map = JSON.parse(raw) as Record<string, CohortState>;
      delete map[marketId];
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(map));
    } catch {
      // ignore
    }
  }, []);

  const readStateLocal = useCallback((marketId: string): CohortState | null => {
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (!raw) return null;
      const map = JSON.parse(raw) as Record<string, CohortState>;
      return map[marketId] ?? null;
    } catch {
      return null;
    }
  }, []);

  const showToast = useCallback((type: "ok" | "warn" | "err", text: string) => {
    setToast({ type, text });
  }, []);

  const refreshMarkets = useCallback(async () => {
    try {
      const res = await fetch("/api/markets", { cache: "no-store" });
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data.markets)) {
          setMarkets(data.markets);
        }
      }
    } catch {
      // ignore
    }
  }, []);

  const handleSelectMarket = useCallback(
    async (marketId: string, jumpToTab?: WorkspaceTab) => {
      setBusy(true);
      try {
        const res = await fetch(`/api/state?marketId=${encodeURIComponent(marketId)}`, {
          cache: "no-store",
        });
        if (res.ok) {
          const serverState = (await res.json()) as CohortState;
          const cached = readStateLocal(serverState.marketId);
          const nextState =
            cached &&
            (cached.orders.length > serverState.orders.length ||
              (cached.phase !== "OPEN" && serverState.phase === "OPEN"))
              ? cached
              : serverState;
          setSelectedMarketId(nextState.marketId);
          setState(nextState);
          const defaultLim =
            orderSide === "UP"
              ? Math.min(nextState.bandMaxPct, Number((nextState.clearing.clearingKPct + 1.0).toFixed(1)))
              : Math.max(nextState.bandMinPct, Number((nextState.clearing.clearingKPct - 1.0).toFixed(1)));
          setOrderCancelLimit(defaultLim);
          if (jumpToTab) {
            setAppMode("SOLANA_PROTOCOL");
            setActiveTab(jumpToTab);
          }
          showToast(
            "ok",
            `[${nextState.shortLabel}] 마켓 전환 완료 · 실시간 확정 기준선 K* = ${fmtSigned(
              nextState.clearing.clearingKPct
            )}`
          );
        }
      } finally {
        setBusy(false);
      }
    },
    [orderSide, readStateLocal, showToast]
  );

  const fetchLiveDevnet = useCallback(async () => {
    try {
      const res = await fetch("/api/devnet/status", { cache: "no-store" });
      if (res.ok) {
        const data = (await res.json()) as DevnetLiveInfo;
        setDevnet(data);
      }
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    const cached = readStateLocal(initialState.marketId);
    if (
      cached &&
      (cached.orders.length > initialState.orders.length ||
        (cached.phase !== "OPEN" && initialState.phase === "OPEN"))
    ) {
      setState(cached);
    }
    fetchLiveDevnet();
    fetch("/api/waitlist")
      .then((r) => r.json())
      .then((d) => {
        if (typeof d?.count === "number") setWaitlistCount(d.count);
      })
      .catch(() => {});
  }, [fetchLiveDevnet, initialState.marketId, initialState.orders.length, initialState.phase, readStateLocal]);

  const handleApplyPersona = async (rec: PersonaRecommendation) => {
    setWizardOpen(false);
    setOrderSide(rec.side);
    setOrderAmount(rec.amountKrw);
    setOrderCancelEnabled(true);
    setOrderCancelLimit(rec.cancelLimitPct);
    setSimSide(rec.side);
    setSimAmount(rec.amountKrw);
    await handleSelectMarket(rec.marketId, "SIMULATOR");
    showToast(
      "ok",
      `10초 맞춤 진단 적용 완료 · ${rec.side === "UP" ? "▲ 오름" : "▼ 내림"} ${formatKrwMan(
        rec.amountKrw
      )} (자동취소 ${fmtSigned(rec.cancelLimitPct)})`
    );
  };

  const handleSubmitOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const res = await fetch("/api/orders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          marketId: selectedMarketId,
          side: orderSide,
          amountKrw: orderAmount,
          participant: orderParticipant,
          cancelEnabled: orderCancelEnabled,
          cancelLimitPct: orderCancelLimit,
          kycVerified: orderKycMode,
          role: "RETAIL",
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        showToast("err", data.error || "주문 등록에 실패했습니다.");
      } else if (data.blocked) {
        setState(data.state);
        persistStateLocal(data.state);
        showToast(
          "err",
          `[${data.errorCode}] 비KYC 지갑은 DefaultAccountState::Frozen 규칙으로 즉시 차단되었습니다.`
        );
      } else {
        setState(data.state);
        persistStateLocal(data.state);
        refreshMarkets();
        showToast(
          "ok",
          `[${data.state.shortLabel}] ${orderSide === "UP" ? "▲ 오름" : "▼ 내림"} ${formatKrwMan(
            orderAmount
          )} 제출 완료 · 확정 기준선 K* = ${fmtSigned(data.state.clearing.clearingKPct)}`
        );
      }
    } catch {
      showToast("err", "네트워크 요청 중 오류가 발생했습니다.");
    } finally {
      setBusy(false);
    }
  };

  const handleInjectAnchor = async () => {
    setBusy(true);
    try {
      const anchorLimit = Number(
        Math.min(state.bandMaxPct, Math.max(state.bandMinPct, state.clearing.clearingKPct)).toFixed(1)
      );
      const res = await fetch("/api/orders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          marketId: selectedMarketId,
          side: "DOWN",
          amountKrw: 4500,
          participant: `기관 캐리 앵커 LP #${state.orders.filter((o) => o.role === "ANCHOR_LP").length + 1}`,
          cancelEnabled: true,
          cancelLimitPct: anchorLimit,
          kycVerified: true,
          role: "ANCHOR_LP",
        }),
      });
      const data = await res.json();
      if (res.ok && data.state) {
        setState(data.state);
        persistStateLocal(data.state);
        refreshMarkets();
        showToast(
          "ok",
          `[${data.state.shortLabel}] 기관 캐리 앵커 +4,500만 원 유입 · 오름 체결률 ${
            data.state.clearing.upFillRatePct
          }%, K* = ${fmtSigned(data.state.clearing.clearingKPct)}`
        );
      } else {
        showToast("warn", data.error || "모집 중 상태에서만 앵커 유입이 가능합니다.");
      }
    } finally {
      setBusy(false);
    }
  };

  const handleStepAction = async (
    action: "CLEAR" | "PAUSE" | "SIMULATE_TRANSFER" | "POST_ORACLE" | "SETTLE" | "RESET",
    extra?: Record<string, unknown>
  ) => {
    setBusy(true);
    try {
      const res = await fetch("/api/cohort/step", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ marketId: selectedMarketId, action, ...extra }),
      });
      const data = await res.json();
      if (res.ok && data.state) {
        setState(data.state);
        persistStateLocal(data.state);
        refreshMarkets();
        if (action === "SIMULATE_TRANSFER" && data.attempt) {
          showToast(
            data.attempt.result === "BLOCKED" ? "warn" : "ok",
            `[${data.attempt.errorCode}] ${data.attempt.message}`
          );
        } else if (action === "RESET") {
          clearStateLocal(selectedMarketId);
          showToast("ok", `[${data.state.shortLabel}] 오더북과 상태 머신을 초기화했습니다.`);
        } else if (action === "CLEAR") {
          showToast(
            "ok",
            `모집 마감 완료 · 확정 기준선 K* = ${fmtSigned(data.state.clearing.clearingKPct)}, 안분 배정 원장 생성됨.`
          );
        } else if (action === "PAUSE") {
          showToast("warn", "관측월 O(1) 일시정지 발동 (PausableConfig::Pause · 1,683 CU).");
        } else if (action === "POST_ORACLE") {
          showToast("ok", `최초 확정치 R = ${fmtSigned(oracleInputPct)} 스냅샷 고정 완료.`);
        } else if (action === "SETTLE") {
          showToast(
            "ok",
            `Resume · 소각 · 전원 정산 완료 · BigInt 보존 오차 = ${data.state.settlement.conservationDiffKrw.toFixed(
              6
            )}`
          );
        }
      }
    } finally {
      setBusy(false);
    }
  };

  const handleDownloadCsv = () => {
    const header = [
      "MarketID",
      "OrderID",
      "Participant",
      "Role",
      "Side",
      "Requested_KRW_Man",
      "Status",
      "Allocated_KRW_Man",
      "Refunded_KRW_Man",
      "FillRate_Pct",
      "YieldRate_Pct",
      "Interest_KRW_Man",
      "TotalPayout_KRW_Man",
    ].join(",");
    const rows = state.clearing.allocations.map((a) =>
      [
        state.marketId,
        a.orderId,
        `"${a.participant}"`,
        a.role,
        a.side,
        a.requestedKrw,
        a.status,
        a.allocatedKrw,
        a.refundedKrw,
        a.fillRatePct,
        a.yieldRatePct,
        a.interestKrw,
        a.payoutKrw,
      ].join(",")
    );
    const csv = "\uFEFF" + [header, ...rows].join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `eave_${state.marketId}_${state.phase}_ledger.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  const handleWaitlistSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await fetch("/api/waitlist", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: waitlistEmail, side: simSide, amountKrw: simAmount }),
    });
    const data = await res.json();
    if (res.ok) {
      setWaitlistCount(data.count);
      setWaitlistMsg(data.message);
      setWaitlistEmail("");
    } else {
      setWaitlistMsg(data.error || "이메일을 확인해 주세요.");
    }
  };

  // Simulator derived values linked to LIVE clearing K*
  const liveK = state.clearing.clearingKPct;
  const simPayoff = useMemo(() => computePayoff(simChangePct, liveK), [simChangePct, liveK]);
  const simStats = useMemo(
    () => estimateExpectedYieldAndZeroProb(liveK, simSide),
    [liveK, simSide]
  );
  const simRate = simSide === "UP" ? simPayoff.upRatePct : simPayoff.downRatePct;
  const simOtherRate = simSide === "UP" ? simPayoff.downRatePct : simPayoff.upRatePct;
  const simInterestMan = (simAmount * simRate) / 100;
  const simTotalMan = simAmount + simInterestMan;
  const bankAfterTaxPct = bankDepositAfterTaxPct();
  const bankInterestMan = (simAmount * bankAfterTaxPct) / 100;
  const bankSpread = simRate - bankAfterTaxPct;

  const phaseMeta = PHASE_META[state.phase];

  // Shared Stitch-grade Subscription Ticket (used in Busan Map hero 38% column & Orderbook tab)
  const renderSubscriptionTicket = (compactMode: boolean) => (
    <div
      className={`glass-panel flex flex-col justify-between rounded-[20px] p-5 md:p-6 ${
        orderSide === "UP" ? "emerald-glow" : "blue-glow"
      }`}
    >
      <div className="space-y-5">
        {/* Header */}
        <div className="flex items-start justify-between gap-3">
          <div>
            <div className="font-mono text-[10.5px] font-semibold uppercase tracking-[0.08em] text-[#84958A]">
              COHORT SUBSCRIPTION · POST /api/orders
            </div>
            <h2 className="mt-1 text-[21px] font-semibold tracking-[-0.02em] text-[#F1F5F9]">
              {state.shortLabel} 1Y 코호트
            </h2>
          </div>
          <div className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-[#10E5A0]/35 bg-[#10E5A0]/10 px-2.5 py-1 font-mono text-[12px] tabular-nums">
            <span className="h-1.5 w-1.5 rounded-full bg-[#10E5A0] animate-pulse" />
            <span className="text-[#94A3B8]">K*</span>
            <span className="font-semibold text-[#70FFC0]">{fmtSigned(liveK)}</span>
          </div>
        </div>

        {/* UP / DOWN Segmented Control */}
        <div className="grid grid-cols-2 gap-1.5 rounded-[12px] border border-white/[0.08] bg-[#06080D] p-1">
          <button
            type="button"
            onClick={() => {
              setOrderSide("UP");
              setOrderCancelLimit(
                Math.min(state.bandMaxPct, Number((liveK + 1.0).toFixed(1)))
              );
            }}
            className={`rounded-[9px] py-2.5 text-[13px] font-semibold transition-all duration-150 ${
              orderSide === "UP"
                ? "border border-[#10E5A0]/45 bg-[#10E5A0]/15 text-[#70FFC0]"
                : "border border-transparent text-[#94A3B8] hover:text-white"
            }`}
          >
            ▲ UP (오름 쪽)
          </button>
          <button
            type="button"
            onClick={() => {
              setOrderSide("DOWN");
              setOrderCancelLimit(
                Math.max(state.bandMinPct, Number((liveK - 1.0).toFixed(1)))
              );
            }}
            className={`rounded-[9px] py-2.5 text-[13px] font-semibold transition-all duration-150 ${
              orderSide === "DOWN"
                ? "border border-[#5B9BFF]/50 bg-[#5B9BFF]/18 text-[#AAC7FF]"
                : "border border-transparent text-[#94A3B8] hover:text-white"
            }`}
          >
            ▼ DOWN (내림 쪽)
          </button>
        </div>

        {/* Form Fields */}
        <form onSubmit={handleSubmitOrder} className="space-y-4">
          {/* Amount Well */}
          <div className="space-y-2">
            <div className="flex items-center justify-between text-[12px]">
              <label htmlFor="order-amount-input" className="text-[#94A3B8]">
                예치 원금 (만 원 · 국채 담보)
              </label>
              <span className="font-mono text-[11.5px] tabular-nums text-[#64748B]">
                체결률{" "}
                <strong className="text-[#CBD5E1]">
                  ▲{state.clearing.upFillRatePct}% / ▼{state.clearing.downFillRatePct}%
                </strong>
              </span>
            </div>
            <div className="flex items-center rounded-[11px] border border-white/[0.08] bg-[#06080D] px-4 py-2.5 focus-within:border-[#10E5A0]/55">
              <span className="font-mono text-[13px] text-[#64748B]">₩</span>
              <input
                id="order-amount-input"
                type="number"
                min={100}
                max={50000}
                step={100}
                value={orderAmount}
                onChange={(e) => setOrderAmount(Number(e.target.value))}
                className="w-full bg-transparent text-right font-mono text-[19px] font-semibold tabular-nums text-[#F1F5F9] focus:outline-none"
              />
              <span className="ml-1.5 shrink-0 text-[12px] text-[#64748B]">만 원</span>
            </div>
            <div className="grid grid-cols-4 gap-1.5">
              {[1000, 3000, 5000, 10000].map((v) => {
                const isSel = orderAmount === v;
                return (
                  <button
                    key={v}
                    type="button"
                    onClick={() => setOrderAmount(v)}
                    className={`rounded-[8px] border py-1.5 font-mono text-[11.5px] font-medium tabular-nums transition ${
                      isSel
                        ? orderSide === "UP"
                          ? "border-[#10E5A0]/40 bg-[#10E5A0]/12 text-[#70FFC0]"
                          : "border-[#5B9BFF]/45 bg-[#5B9BFF]/15 text-[#AAC7FF]"
                        : "border-white/[0.07] bg-[#0D111A] text-[#94A3B8] hover:border-white/20 hover:text-white"
                    }`}
                  >
                    {v === 10000 ? "1억" : `${v.toLocaleString()}만`}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Participant Label (compact inline) */}
          {!compactMode && (
            <div>
              <label className="text-[11.5px] text-[#94A3B8]">참여자 라벨</label>
              <input
                type="text"
                value={orderParticipant}
                onChange={(e) => setOrderParticipant(e.target.value)}
                className="mt-1.5 w-full rounded-[10px] border border-white/[0.08] bg-[#06080D] px-3.5 py-2 text-[13px] text-[#F1F5F9] focus:border-[#10E5A0]/50 focus:outline-none"
              />
            </div>
          )}

          {/* Auto-Cancel Limit Slider */}
          <div className="space-y-2 rounded-[12px] border border-white/[0.06] bg-[#080C14] p-3.5">
            <label className="flex cursor-pointer items-center justify-between text-[12px]">
              <span className="font-medium text-[#CBD5E1]">기준선 초과 시 자동 취소·환불</span>
              <div className="flex items-center gap-2">
                {orderCancelEnabled && (
                  <span
                    className={`font-mono text-[12px] font-semibold tabular-nums ${
                      orderSide === "UP" ? "text-[#70FFC0]" : "text-[#AAC7FF]"
                    }`}
                  >
                    {fmtSigned(orderCancelLimit)}{" "}
                    {orderSide === "UP" ? "초과 시" : "미만 시"}
                  </span>
                )}
                <input
                  type="checkbox"
                  checked={orderCancelEnabled}
                  onChange={(e) => setOrderCancelEnabled(e.target.checked)}
                  className="h-4 w-4 accent-[#10E5A0]"
                />
              </div>
            </label>
            {orderCancelEnabled && (
              <>
                <input
                  type="range"
                  min={state.bandMinPct}
                  max={state.bandMaxPct}
                  step={0.1}
                  value={orderCancelLimit}
                  onChange={(e) => setOrderCancelLimit(Number(e.target.value))}
                  className={`${orderSide === "UP" ? "eave-slider" : "eave-slider-blue"} w-full`}
                />
                <div className="flex justify-between font-mono text-[10px] text-[#64748B] tabular-nums">
                  <span>{fmtSigned(state.bandMinPct)}</span>
                  <span className="text-[#94A3B8]">현재 K* {fmtSigned(liveK)}</span>
                  <span>{fmtSigned(state.bandMaxPct)}</span>
                </div>
              </>
            )}
          </div>

          {/* KYC Wallet Toggle (Token-2022 0x11 proof) */}
          <div className="flex items-center justify-between rounded-[11px] border border-white/[0.07] bg-[#080C14] px-3.5 py-2.5">
            <span className="text-[11.5px] text-[#94A3B8]">지갑 KYC 상태</span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setOrderKycMode(true)}
                className={`rounded-full px-2.5 py-1 text-[11px] font-semibold transition ${
                  orderKycMode
                    ? "bg-[#10E5A0]/15 text-[#70FFC0] shadow-[inset_0_0_0_1px_rgba(16,229,160,0.35)]"
                    : "text-[#64748B] hover:text-[#CBD5E1]"
                }`}
              >
                KYC 통과 ✓
              </button>
              <button
                type="button"
                onClick={() => setOrderKycMode(false)}
                className={`rounded-full px-2.5 py-1 text-[11px] font-semibold transition ${
                  !orderKycMode
                    ? "bg-[#FF6B78]/15 text-[#FF8A95] shadow-[inset_0_0_0_1px_rgba(255,107,120,0.4)]"
                    : "text-[#64748B] hover:text-[#CBD5E1]"
                }`}
              >
                비KYC 차단 (0x11)
              </button>
            </div>
          </div>

          {/* Glowing Conservation Badge (Stitch signature) */}
          <div className="flex items-center justify-between gap-2 rounded-[12px] border border-[#10E5A0]/28 bg-[#10E5A0]/[0.07] px-3.5 py-3">
            <div className="flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 shrink-0 text-[#10E5A0]" />
              <span className="font-mono text-[12px] font-medium tabular-nums text-[#E1E2EA]">
                ▲ + ▼ = 연 6.75% · 오차 0.000000
              </span>
            </div>
            <span className="shrink-0 font-mono text-[10.5px] font-semibold text-[#70FFC0]">
              보존 검증
            </span>
          </div>

          {/* Primary Action Button */}
          <button
            type="submit"
            disabled={busy || state.phase !== "OPEN"}
            className={`flex w-full items-center justify-center gap-2 rounded-[12px] py-3.5 text-[13.5px] font-semibold transition-all duration-150 active:scale-[0.99] disabled:opacity-40 ${
              !orderKycMode
                ? "bg-[#FF6B78] text-[#1A0508] hover:brightness-110"
                : orderSide === "UP"
                ? "bg-[#10E5A0] text-[#042317] shadow-[0_0_28px_rgba(16,229,160,0.22)] hover:brightness-110"
                : "bg-[#5B9BFF] text-[#041835] shadow-[0_0_28px_rgba(91,155,255,0.24)] hover:brightness-110"
            }`}
          >
            <span>
              {state.phase !== "OPEN"
                ? "모집 마감됨 (상단 초기화로 재시작)"
                : orderKycMode
                ? `${state.shortLabel} ${orderSide === "UP" ? "UP" : "DOWN"} ${formatKrwMan(
                    orderAmount
                  )} 청약 제출`
                : "비KYC 지갑 발행 시도 · 0x11 차단 검증"}
            </span>
            <ArrowRight className="h-4 w-4" />
          </button>
        </form>
      </div>

      {/* Footer Quick Actions + Honest Disclosure */}
      <div className="mt-4 space-y-3 border-t border-white/[0.06] pt-4">
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            disabled={busy || state.phase !== "OPEN"}
            onClick={handleInjectAnchor}
            className="flex items-center justify-center gap-1.5 rounded-[10px] border border-[#5B9BFF]/30 bg-[#5B9BFF]/[0.08] px-3 py-2 text-[11.5px] font-semibold text-[#AAC7FF] transition hover:bg-[#5B9BFF]/15 disabled:opacity-35"
          >
            <Zap className="h-3.5 w-3.5" />
            기관 앵커 +4,500만
          </button>
          <button
            type="button"
            onClick={() => setActiveTab(compactMode ? "ORDERBOOK" : "LIFECYCLE")}
            className="flex items-center justify-center gap-1.5 rounded-[10px] border border-white/[0.09] bg-white/[0.03] px-3 py-2 text-[11.5px] font-semibold text-[#CBD5E1] transition hover:border-white/20 hover:text-white"
          >
            {compactMode ? "오더북·배정표 열기" : "마감·일시정지·정산"}
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
        </div>
        <p className="text-center text-[10.5px] leading-[1.5] text-[#64748B]">
          만기 원금 반환 구조 · 담보 국채·발행사 신용위험 존재 · 비미국·비한국 KYC 전용
        </p>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen overflow-x-hidden bg-[#06080D] text-[#E1E2EA]">
      {/* Subtle Ambient Top Radial Glow */}
      <div
        className="pointer-events-none fixed inset-x-0 top-0 h-[420px] opacity-60"
        style={{
          background:
            "radial-gradient(ellipse 65% 50% at 50% -10%, rgba(16, 229, 160, 0.10), transparent 70%)",
        }}
      />

      {/* 1. TOP SLIM 56px GLASS HEADER (Stitch Design System, Zero Sidebar Clutter) */}
      <header className="sticky top-0 z-40 h-14 w-full border-b border-white/[0.07] bg-[#06080D]/85 backdrop-blur-xl">
        <div className="mx-auto flex h-14 max-w-[1360px] items-center justify-between gap-4 px-4 md:px-8">
          {/* Left: Minimal Geometric Brand Mark + Wordmark */}
          <div className="flex items-center gap-6">
            <button
              type="button"
              onClick={() => {
                setAppMode("SOLANA_PROTOCOL");
                setActiveTab("BUSAN_MAP");
              }}
              className="group flex items-center gap-2.5 focus:outline-none"
            >
              <div className="flex h-7 w-7 items-center justify-center rounded-[8px] border border-white/[0.1] bg-[#0F1420] transition group-hover:border-[#10E5A0]/45">
                <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
                  <path
                    d="M2.5 11.5L8 3.5L13.5 11.5H10.7L8 7.4L5.3 11.5H2.5Z"
                    fill="#10E5A0"
                  />
                  <path d="M6.2 12.6H9.8L8 10.1L6.2 12.6Z" fill="#5B9BFF" />
                </svg>
              </div>
              <span className="text-[17px] font-semibold tracking-[-0.02em] text-[#F1F5F9]">
                Eave
              </span>
              <span className="hidden rounded-full border border-white/[0.08] bg-white/[0.03] px-2 py-0.5 font-mono text-[10px] font-medium text-[#94A3B8] lg:inline-block">
                BUSAN 7
              </span>
            </button>

            {/* Center-Left: 5 Clean Underline Navigation Tabs */}
            <nav className="hidden h-14 items-center gap-6 md:flex">
              {NAV_TABS.map((tab) => {
                const isActive = appMode === "SOLANA_PROTOCOL" && activeTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => {
                      setAppMode("SOLANA_PROTOCOL");
                      setActiveTab(tab.id);
                    }}
                    className={`relative flex h-14 items-center text-[13px] font-medium transition-colors ${
                      isActive ? "text-[#70FFC0]" : "text-[#94A3B8] hover:text-[#F1F5F9]"
                    }`}
                  >
                    {tab.label}
                    {isActive && (
                      <span className="absolute inset-x-0 bottom-0 h-[2px] rounded-full bg-[#10E5A0] shadow-[0_0_12px_rgba(16,229,160,0.8)]" />
                    )}
                  </button>
                );
              })}
            </nav>
          </div>

          {/* Right: Devnet Live Dot + B2B Switch + 10s Wizard CTA + Reset */}
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setAppMode("SOLANA_PROTOCOL");
                setActiveTab("DEVNET");
              }}
              title="Solana Devnet 실시간 슬롯 상태"
              className="hidden items-center gap-1.5 rounded-full border border-white/[0.08] bg-[#0D111A] px-2.5 py-1 font-mono text-[10.5px] text-[#94A3B8] transition hover:border-white/20 hover:text-white xl:inline-flex"
            >
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  devnet?.rpcOnline ? "bg-[#10E5A0] animate-pulse" : "bg-[#F5B942]"
                }`}
              />
              {devnet?.rpcOnline && devnet.liveSlot
                ? `Devnet #${devnet.liveSlot.toLocaleString()}`
                : "Devnet Live"}
            </button>

            <button
              type="button"
              onClick={() =>
                setAppMode(
                  appMode === "KR_B2B_WHITELABEL" ? "SOLANA_PROTOCOL" : "KR_B2B_WHITELABEL"
                )
              }
              className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-[12px] font-medium transition active:scale-95 ${
                appMode === "KR_B2B_WHITELABEL"
                  ? "border-[#5B9BFF]/60 bg-[#5B9BFF]/18 text-[#AAC7FF]"
                  : "border-white/[0.1] bg-[#0F1420] text-[#CBD5E1] hover:border-white/25 hover:text-white"
              }`}
            >
              <span className="h-1.5 w-1.5 rounded-full bg-[#5B9BFF]" />
              <span>증권사 B2B</span>
            </button>

            <button
              type="button"
              onClick={() => setWizardOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-full border border-[#10E5A0]/45 bg-[#10E5A0]/15 px-3.5 py-1.5 text-[12px] font-semibold text-[#70FFC0] transition hover:bg-[#10E5A0] hover:text-[#042317] active:scale-95"
            >
              <Sparkles className="h-3.5 w-3.5" />
              <span>10초 진단</span>
            </button>

            <button
              type="button"
              disabled={busy}
              onClick={() => handleStepAction("RESET")}
              title="현재 마켓 오더북·상태 머신 초기화"
              className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-white/[0.08] bg-[#0D111A] text-[#94A3B8] transition hover:border-white/25 hover:text-white disabled:opacity-40"
            >
              <RotateCcw className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </header>

      {/* Mobile Compact Navigation Bar */}
      <div className="border-b border-white/[0.07] bg-[#080B12] md:hidden">
        <div className="no-scrollbar flex items-center gap-1 overflow-x-auto px-4 py-2">
          {NAV_TABS.map((tab) => {
            const isActive = appMode === "SOLANA_PROTOCOL" && activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  setAppMode("SOLANA_PROTOCOL");
                  setActiveTab(tab.id);
                }}
                className={`shrink-0 rounded-full px-3 py-1 text-[12px] font-medium transition ${
                  isActive
                    ? "bg-[#10E5A0]/15 text-[#70FFC0] shadow-[inset_0_0_0_1px_rgba(16,229,160,0.4)]"
                    : "text-[#94A3B8]"
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* 2. SLEEK SINGLE-ROW 7-MARKET TICKER STRIP (Stitch Signature) */}
      <div className="w-full border-b border-white/[0.06] bg-[#080B12]/90">
        <div className="mx-auto max-w-[1360px] px-4 md:px-8">
          <div className="no-scrollbar flex items-center gap-1 overflow-x-auto py-2">
            {markets.map((m, idx) => {
              const isSel = m.marketId === selectedMarketId;
              const isComm = m.assetCategory !== "RESIDENTIAL";
              return (
                <React.Fragment key={m.marketId}>
                  {idx > 0 && <span className="h-3.5 w-px shrink-0 bg-white/[0.08]" />}
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => handleSelectMarket(m.marketId)}
                    className={`inline-flex shrink-0 items-center gap-2 rounded-full px-3 py-1 text-[12px] transition-all ${
                      isSel
                        ? isComm
                          ? "border border-[#5B9BFF]/45 bg-[#5B9BFF]/12 font-semibold text-[#F1F5F9]"
                          : "border border-[#10E5A0]/38 bg-[#10E5A0]/10 font-semibold text-[#F1F5F9]"
                        : "border border-transparent text-[#94A3B8] hover:text-[#F1F5F9]"
                    }`}
                  >
                    {isSel && (
                      <span
                        className={`h-1.5 w-1.5 rounded-full animate-pulse ${
                          isComm ? "bg-[#5B9BFF]" : "bg-[#10E5A0]"
                        }`}
                      />
                    )}
                    <span>{m.shortLabel}</span>
                    <span
                      className={`font-mono text-[11.5px] font-semibold tabular-nums ${
                        isComm ? "text-[#AAC7FF]" : "text-[#70FFC0]"
                      }`}
                    >
                      {fmtSigned(m.clearingKPct)}
                    </span>
                  </button>
                </React.Fragment>
              );
            })}
            <span
              className={`ml-auto hidden shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-0.5 font-mono text-[10.5px] font-semibold lg:inline-flex ${phaseMeta.pillClass}`}
            >
              <span className={`h-1.5 w-1.5 rounded-full ${phaseMeta.dotClass}`} />
              {phaseMeta.label}
            </span>
          </div>
        </div>
      </div>

      {/* Live Floating Glass Toast Feedback (Zero Layout Shift) */}
      {toast && (
        <div className="fixed bottom-5 right-5 z-50 max-w-[440px]">
          <div
            className={`flex items-center justify-between gap-3 rounded-[14px] border px-4 py-3 text-[12.5px] font-medium shadow-[0_16px_48px_rgba(0,0,0,0.65)] backdrop-blur-xl ${
              toast.type === "ok"
                ? "border-[#10E5A0]/40 bg-[#071512]/92 text-[#70FFC0]"
                : toast.type === "warn"
                ? "border-[#F5B942]/45 bg-[#171207]/92 text-[#FCD34D]"
                : "border-[#FF6B78]/45 bg-[#180A0D]/92 text-[#FF99A2]"
            }`}
          >
            <div className="flex items-center gap-2">
              {toast.type === "ok" ? (
                <CheckCircle2 className="h-4 w-4 shrink-0" />
              ) : (
                <AlertTriangle className="h-4 w-4 shrink-0" />
              )}
              <span>{toast.text}</span>
            </div>
            <button
              type="button"
              onClick={() => setToast(null)}
              className="shrink-0 text-[11px] font-semibold opacity-75 hover:opacity-100"
            >
              닫기
            </button>
          </div>
        </div>
      )}

      {/* 3. MAIN WORKSPACE CONTAINER (max-w-1360px, generous breathing room) */}
      <main className="relative z-10 mx-auto max-w-[1360px] px-4 py-6 md:px-8 md:py-7">
        {appMode === "KR_B2B_WHITELABEL" ? (
          <WhiteLabelMtsView state={state} />
        ) : (
          <>
            {/* ==================== TAB 1 (DEFAULT): BUSAN MAP + FORWARD CURVE + LIVE SUBSCRIPTION TICKET (Stitch Screen 1) ==================== */}
            {activeTab === "BUSAN_MAP" && (
              <div className="space-y-6">
                {/* Asymmetric 62% / 38% Hero Workspace */}
                <div className="flex flex-col items-start gap-6 lg:flex-row">
                  <div className="flex w-full flex-col gap-6 lg:w-[62%]">
                    <BusanDistrictMap
                      markets={markets}
                      selectedMarketId={selectedMarketId}
                      onSelectMarket={(mid) => handleSelectMarket(mid)}
                      compact
                    />
                    <ForwardCurvePanel
                      markets={markets}
                      selectedMarketId={selectedMarketId}
                      onSelectMarket={(mid) => handleSelectMarket(mid)}
                      mode="CURVE_ONLY"
                    />
                  </div>
                  <aside className="w-full lg:sticky lg:top-20 lg:w-[38%]">
                    {renderSubscriptionTicket(true)}
                  </aside>
                </div>

                {/* Oracle Safety Gate (manipulation-defense proof) */}
                <ForwardCurvePanel
                  markets={markets}
                  selectedMarketId={selectedMarketId}
                  onSelectMarket={(mid) => handleSelectMarket(mid)}
                  mode="GATE_ONLY"
                />
              </div>
            )}

            {/* ==================== TAB 2: LIVE ORDERBOOK & ELASTIC CLEARING ENGINE ==================== */}
            {activeTab === "ORDERBOOK" && (
              <div className="space-y-6">
                {/* Sleek 4-Metric Telemetry Strip */}
                <div className="grid grid-cols-2 gap-3.5 xl:grid-cols-4">
                  <div className="glass-panel rounded-[16px] p-4">
                    <div className="flex items-center justify-between text-[11.5px] text-[#94A3B8]">
                      <span>{state.shortLabel} 기준선 (K*)</span>
                      <span className="font-mono text-[10.5px] text-[#70FFC0]">
                        {fmtSigned(state.bandMinPct)}~{fmtSigned(state.bandMaxPct)}
                      </span>
                    </div>
                    <div className="mt-1.5 flex items-baseline gap-2">
                      <span className="font-mono text-[26px] font-semibold tabular-nums text-[#F1F5F9]">
                        {fmtSigned(liveK)}
                      </span>
                      <span className="text-[11px] text-[#64748B]">최대 1:1 매칭점</span>
                    </div>
                  </div>

                  <div className="glass-panel rounded-[16px] p-4">
                    <div className="flex items-center justify-between text-[11.5px] text-[#94A3B8]">
                      <span>1:1 매칭 풀 규모</span>
                      <span className="font-mono text-[10.5px] text-[#64748B]">
                        {state.orders.length}건 주문
                      </span>
                    </div>
                    <div className="mt-1.5 font-mono text-[26px] font-semibold tabular-nums text-[#F1F5F9]">
                      {formatKrwMan(state.clearing.totalMatchedKrw)}
                    </div>
                  </div>

                  <div className="glass-panel rounded-[16px] p-4">
                    <div className="flex items-center justify-between text-[11.5px] text-[#94A3B8]">
                      <span>양측 안분 체결률</span>
                      <span className="font-mono text-[10.5px] text-[#64748B]">
                        자동취소 {state.clearing.autoCancelledCount}건
                      </span>
                    </div>
                    <div className="mt-1.5 flex items-baseline gap-2.5 font-mono text-[21px] font-semibold tabular-nums">
                      <span className="text-[#70FFC0]">▲ {state.clearing.upFillRatePct}%</span>
                      <span className="text-white/20">/</span>
                      <span className="text-[#AAC7FF]">▼ {state.clearing.downFillRatePct}%</span>
                    </div>
                  </div>

                  <div className="rounded-[16px] border border-[#10E5A0]/30 bg-[#10E5A0]/[0.07] p-4">
                    <div className="flex items-center justify-between font-mono text-[10.5px] font-semibold text-[#70FFC0]">
                      <span>BIGINT CONSERVATION</span>
                      <span>{state.pausedOnchain ? "⏸ PAUSED" : "● ACTIVE"}</span>
                    </div>
                    <div className="mt-1.5 font-mono text-[19px] font-semibold tabular-nums text-[#F1F5F9]">
                      ▲ + ▼ = 연 6.75%
                    </div>
                    <div className="mt-0.5 font-mono text-[10.5px] text-[#94A3B8]">
                      방향 위험 0원 · SHA {state.clearing.inputSha256.slice(0, 10)}
                    </div>
                  </div>
                </div>

                {/* Split Order Entry + Clearing Curve & Live Ledger */}
                <div className="grid gap-6 xl:grid-cols-12">
                  <div className="xl:col-span-5">{renderSubscriptionTicket(false)}</div>

                  <div className="min-w-0 space-y-6 xl:col-span-7">
                    <div className="glass-panel rounded-[20px] p-5 md:p-6">
                      <BandClearingChart
                        clearing={state.clearing}
                        bandMinPct={state.bandMinPct}
                        bandMaxPct={state.bandMaxPct}
                      />
                      <div className="mt-4 grid grid-cols-3 gap-3 rounded-[12px] border border-white/[0.06] bg-[#070A11] p-3.5 text-center">
                        <div>
                          <div className="text-[11px] text-[#94A3B8]">유효 오름 수요</div>
                          <div className="mt-0.5 font-mono text-[14px] font-semibold tabular-nums text-[#70FFC0]">
                            {formatKrwMan(state.clearing.eligibleUpKrw)}
                          </div>
                        </div>
                        <div>
                          <div className="text-[11px] text-[#94A3B8]">유효 내림 수요</div>
                          <div className="mt-0.5 font-mono text-[14px] font-semibold tabular-nums text-[#AAC7FF]">
                            {formatKrwMan(state.clearing.eligibleDownKrw)}
                          </div>
                        </div>
                        <div>
                          <div className="text-[11px] text-[#94A3B8]">한쪽 1:1 최대 매칭</div>
                          <div className="mt-0.5 font-mono text-[14px] font-semibold tabular-nums text-[#F1F5F9]">
                            {formatKrwMan(state.clearing.matchedPerSideKrw)}
                          </div>
                        </div>
                      </div>
                    </div>

                    {/* Live Orderbook Table */}
                    <div className="glass-panel rounded-[20px] p-5 md:p-6">
                      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <h3 className="text-[15.5px] font-semibold text-[#F1F5F9]">
                            {state.shortLabel} 실시간 청약 오더북 &amp; 안분 배정
                          </h3>
                          <p className="mt-0.5 text-[11.5px] text-[#64748B]">
                            기초 지수: {state.indexName} (데모 가정치) · 기준선 {fmtSigned(liveK)}
                          </p>
                        </div>
                        <span className="font-mono text-[11px] text-[#94A3B8]">
                          총 {state.orders.length}건 · 모집 중 철회 불가
                        </span>
                      </div>

                      <div className="overflow-x-auto">
                        <table className="w-full text-left text-[12px]">
                          <thead>
                            <tr className="border-b border-white/[0.07] font-mono text-[10.5px] uppercase tracking-[0.04em] text-[#64748B]">
                              <th className="py-2.5 pr-3">참여자</th>
                              <th className="py-2.5 pr-3">방향</th>
                              <th className="py-2.5 pr-3 text-right">신청금</th>
                              <th className="py-2.5 pr-3">취소 조건</th>
                              <th className="py-2.5 pr-3 text-right">예상 배정</th>
                              <th className="py-2.5 pr-3 text-right">초과 환불</th>
                              <th className="py-2.5 text-right">상태</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-white/[0.04]">
                            {state.clearing.allocations.map((al) => {
                              const ord = state.orders.find((o) => o.id === al.orderId);
                              return (
                                <tr
                                  key={al.orderId}
                                  className="transition-colors hover:bg-white/[0.02]"
                                >
                                  <td className="py-3 pr-3">
                                    <div className="font-medium text-[#F1F5F9]">
                                      {al.participant}
                                    </div>
                                    <div className="font-mono text-[10px] text-[#64748B]">
                                      {al.orderId} · {al.role === "ANCHOR_LP" ? "기관 앵커" : "개인"}
                                    </div>
                                  </td>
                                  <td className="py-3 pr-3 font-semibold">
                                    <span
                                      className={
                                        al.side === "UP" ? "text-[#70FFC0]" : "text-[#AAC7FF]"
                                      }
                                    >
                                      {al.side === "UP" ? "▲ 오름" : "▼ 내림"}
                                    </span>
                                  </td>
                                  <td className="py-3 pr-3 text-right font-mono tabular-nums text-[#CBD5E1]">
                                    {al.requestedKrw.toLocaleString()}만
                                  </td>
                                  <td className="py-3 pr-3 font-mono text-[11px] text-[#94A3B8]">
                                    {ord?.cancelEnabled
                                      ? ord.side === "UP"
                                        ? `K* ≤ ${fmtSigned(ord.cancelLimitPct)}`
                                        : `K* ≥ ${fmtSigned(ord.cancelLimitPct)}`
                                      : "제한 없음"}
                                  </td>
                                  <td className="py-3 pr-3 text-right font-mono font-semibold tabular-nums text-[#F1F5F9]">
                                    {al.allocatedKrw.toLocaleString()}만
                                  </td>
                                  <td className="py-3 pr-3 text-right font-mono tabular-nums text-[#64748B]">
                                    {al.refundedKrw.toLocaleString()}만
                                  </td>
                                  <td className="py-3 text-right">
                                    {al.status === "ALLOCATED" ? (
                                      <span className="rounded-full border border-[#10E5A0]/30 bg-[#10E5A0]/10 px-2.5 py-0.5 font-mono text-[10.5px] font-semibold text-[#70FFC0]">
                                        배정 {al.fillRatePct}%
                                      </span>
                                    ) : (
                                      <span className="rounded-full border border-[#F5B942]/35 bg-[#F5B942]/12 px-2.5 py-0.5 font-mono text-[10.5px] font-semibold text-[#F5B942]">
                                        자동취소
                                      </span>
                                    )}
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* ==================== TAB 3: 5-SECOND PAYOFF SIMULATOR (Stitch Screen 2 Craft) ==================== */}
            {activeTab === "SIMULATOR" && (
              <div className="grid items-start gap-8 lg:grid-cols-12">
                {/* Left 7 Cols: High-Contrast Display Readout + Precision Payoff Curve + Slider + 3 Honest Tiles */}
                <section className="space-y-6 lg:col-span-7">
                  {/* Hero Readout */}
                  <div className="space-y-2.5">
                    <div className="inline-flex items-center gap-2 rounded-full border border-[#10E5A0]/30 bg-[#10E5A0]/10 px-3 py-0.5 font-mono text-[11px] font-semibold text-[#70FFC0]">
                      5-SECOND PAYOFF SIMULATOR · {state.shortLabel} 1Y 코호트
                    </div>
                    <div className="flex flex-wrap items-baseline gap-x-3.5 gap-y-1">
                      <h1 className="font-mono text-[38px] font-semibold tracking-[-0.03em] tabular-nums text-[#F1F5F9] sm:text-[48px]">
                        {formatKrwMan(Math.round(simTotalMan))}
                      </h1>
                      <span className="text-[28px] text-white/25">·</span>
                      <span
                        className={`font-mono text-[34px] font-semibold tracking-[-0.03em] tabular-nums sm:text-[44px] ${
                          simSide === "UP"
                            ? "text-[#10E5A0] ambient-emerald-text"
                            : "text-[#5B9BFF] ambient-blue-text"
                        }`}
                      >
                        연 {simRate.toFixed(2)}%
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-3 text-[13.5px] text-[#94A3B8]">
                      <span>
                        1금융권 예금 세후 {bankAfterTaxPct.toFixed(2)}% (+{bankInterestMan.toFixed(1)}만 원)
                      </span>
                      <span className="text-white/20">•</span>
                      <span
                        className={`font-mono font-medium tabular-nums ${
                          bankSpread >= 0 ? "text-[#70FFC0]" : "text-[#94A3B8]"
                        }`}
                      >
                        {bankSpread >= 0
                          ? `+${bankSpread.toFixed(2)}%p 초과 (+${simInterestMan.toFixed(1)}만 원 세전)`
                          : `${bankSpread.toFixed(2)}%p (이자 ${simInterestMan.toFixed(1)}만 원 · 원금 만기 반환)`}
                      </span>
                    </div>
                  </div>

                  {/* Payoff Curve Glass Card */}
                  <div className="glass-panel rounded-[20px] p-5 md:p-6">
                    <PayoffChart
                      side={simSide === "UP" ? "up" : "down"}
                      clearingK={liveK}
                      houseReturn={simChangePct}
                    />
                  </div>

                  {/* Interactive Index Slider Card */}
                  <div className="glass-panel rounded-[20px] p-5 md:p-6">
                    <div className="flex items-center justify-between gap-2">
                      <label
                        htmlFor="sim-index-slider"
                        className="text-[14px] font-medium text-[#F1F5F9]"
                      >
                        1년 뒤 {state.shortLabel} 지수 변동률
                      </label>
                      <span
                        className={`rounded-full border px-3 py-1 font-mono text-[13px] font-semibold tabular-nums ${
                          simChangePct >= liveK
                            ? "border-[#10E5A0]/40 bg-[#10E5A0]/12 text-[#70FFC0]"
                            : "border-[#5B9BFF]/40 bg-[#5B9BFF]/12 text-[#AAC7FF]"
                        }`}
                      >
                        {fmtSigned(simChangePct)}
                      </span>
                    </div>
                    <div className="mt-4">
                      <input
                        id="sim-index-slider"
                        type="range"
                        min={-14}
                        max={15}
                        step={0.1}
                        value={simChangePct}
                        onChange={(e) => setSimChangePct(Number(e.target.value))}
                        className={`${simSide === "UP" ? "eave-slider" : "eave-slider-blue"} w-full`}
                      />
                      <div className="mt-2.5 flex justify-between font-mono text-[11px] text-[#64748B] tabular-nums">
                        <span>-14% 하락</span>
                        <span>0%</span>
                        <span className="text-[#70FFC0]">K* {fmtSigned(liveK)}</span>
                        <span>+15% 상승</span>
                      </div>
                    </div>
                  </div>

                  {/* 3 Honest Range Stat Tiles (Stitch Screen 2 Bottom) */}
                  <div className="grid gap-3.5 sm:grid-cols-3">
                    <div className="glass-panel rounded-[16px] p-5">
                      <div className="text-[12px] text-[#94A3B8]">
                        최저 수익률 (확률 약 {simStats.zeroProbPct.toFixed(1)}%)
                      </div>
                      <div className="mt-1.5 font-mono text-[24px] font-semibold tabular-nums text-[#F1F5F9]">
                        0.00%
                      </div>
                      <div className="mt-1 text-[11.5px] text-[#64748B]">
                        이자 바닥 0 · 원금 만기 반환
                      </div>
                    </div>
                    <div className="glass-panel rounded-[16px] border-[#10E5A0]/25 p-5">
                      <div className="text-[12px] text-[#94A3B8]">기대 수익률 (변동성 6%)</div>
                      <div className="mt-1.5 font-mono text-[24px] font-semibold tabular-nums text-[#70FFC0]">
                        {simStats.expectedYieldPct.toFixed(2)}%
                      </div>
                      <div className="mt-1 text-[11.5px] text-[#64748B]">
                        발생 이자의 10% 차감 후
                      </div>
                    </div>
                    <div className="glass-panel rounded-[16px] p-5">
                      <div className="text-[12px] text-[#94A3B8]">
                        최대 수익률 (확률 약 {simStats.maxProbPct.toFixed(1)}%)
                      </div>
                      <div className="mt-1.5 font-mono text-[24px] font-semibold tabular-nums text-[#F1F5F9]">
                        {(HAEUNDAE_COHORT.netYieldPct * 2).toFixed(2)}%
                      </div>
                      <div className="mt-1 text-[11.5px] text-[#64748B]">
                        기준선 ±10%p 도달 시
                      </div>
                    </div>
                  </div>

                  <p className="rounded-[14px] border border-white/[0.06] bg-white/[0.02] px-4 py-3 text-[11.5px] leading-[1.6] text-[#94A3B8]">
                    · 기대값으로는 국채(3.75%)보다 조금 낮을 수 있으며,{" "}
                    <strong className="text-[#E1E2EA]">발생 이자의 10%가 지수 연동 비용</strong>
                    입니다.
                    <br />· 만기에 원금을 돌려받는 구조이며 담보 국채·발행사 신용위험이 존재하고,
                    예금자보호 대상이 아닙니다.
                  </p>
                </section>

                {/* Right 5 Cols: Position Controls + Conservation Identity + Nano Banana 3 Vault Visual + 5 Rules + Waitlist */}
                <aside className="space-y-5 lg:col-span-5">
                  <div className="glass-panel space-y-5 rounded-[20px] p-5">
                    {/* Side & Amount Selector */}
                    <div className="grid grid-cols-2 gap-1.5 rounded-[11px] border border-white/[0.08] bg-[#06080D] p-1">
                      <button
                        type="button"
                        onClick={() => setSimSide("UP")}
                        className={`rounded-[8px] py-2 text-[12.5px] font-semibold transition ${
                          simSide === "UP"
                            ? "border border-[#10E5A0]/45 bg-[#10E5A0]/15 text-[#70FFC0]"
                            : "text-[#94A3B8] hover:text-white"
                        }`}
                      >
                        ▲ 오름 쪽
                      </button>
                      <button
                        type="button"
                        onClick={() => setSimSide("DOWN")}
                        className={`rounded-[8px] py-2 text-[12.5px] font-semibold transition ${
                          simSide === "DOWN"
                            ? "border border-[#5B9BFF]/50 bg-[#5B9BFF]/18 text-[#AAC7FF]"
                            : "text-[#94A3B8] hover:text-white"
                        }`}
                      >
                        ▼ 내림 쪽
                      </button>
                    </div>

                    <div>
                      <div className="flex items-center justify-between text-[12px] text-[#94A3B8]">
                        <span>예치 원금 (1년 만기)</span>
                        <span className="font-mono text-[16px] font-semibold tabular-nums text-[#F1F5F9]">
                          {formatKrwMan(simAmount)}
                        </span>
                      </div>
                      <div className="mt-2 grid grid-cols-4 gap-1.5">
                        {[500, 1000, 3000, 5000].map((v) => (
                          <button
                            key={v}
                            type="button"
                            onClick={() => setSimAmount(v)}
                            className={`rounded-[9px] border py-1.5 font-mono text-[11.5px] font-medium transition ${
                              simAmount === v
                                ? "border-[#10E5A0]/45 bg-[#10E5A0]/12 text-[#70FFC0]"
                                : "border-white/[0.07] bg-[#0D111A] text-[#94A3B8] hover:text-white"
                            }`}
                          >
                            {formatKrwMan(v)}
                          </button>
                        ))}
                      </div>
                    </div>

                    {/* Live Conservation Identity Bar */}
                    <div className="rounded-[14px] border border-[#10E5A0]/25 bg-[#060B0E] p-4">
                      <div className="flex items-center justify-between font-mono text-[10.5px] text-[#70FFC0]">
                        <span>풀 보존 항등식 (발행사 위험 0원)</span>
                        <span>오차 0.000000</span>
                      </div>
                      <div className="mt-2 flex items-center justify-between font-mono text-[13.5px] font-semibold tabular-nums">
                        <span className="text-[#70FFC0]">
                          ▲ {simPayoff.upRatePct.toFixed(2)}%
                        </span>
                        <span className="text-white/30">+</span>
                        <span className="text-[#AAC7FF]">
                          ▼ {simPayoff.downRatePct.toFixed(2)}%
                        </span>
                        <span className="text-white/30">=</span>
                        <span className="text-[#F1F5F9]">
                          {(simRate + simOtherRate).toFixed(2)}%
                        </span>
                      </div>
                    </div>

                    {/* Waitlist Capture */}
                    <form
                      onSubmit={handleWaitlistSubmit}
                      className="border-t border-white/[0.06] pt-4"
                    >
                      <div className="flex items-center justify-between text-[11.5px]">
                        <span className="text-[#94A3B8]">부산 1회차 출시 알림 (모의 대기)</span>
                        <span className="font-mono text-[#70FFC0]">현재 {waitlistCount}명</span>
                      </div>
                      <div className="mt-2 flex gap-2">
                        <input
                          type="email"
                          required
                          placeholder="출시 알림 받을 이메일"
                          value={waitlistEmail}
                          onChange={(e) => setWaitlistEmail(e.target.value)}
                          className="flex-1 rounded-[10px] border border-white/[0.08] bg-[#06080D] px-3 py-2 text-[12.5px] text-[#F1F5F9] placeholder:text-[#475569] focus:border-[#10E5A0]/50 focus:outline-none"
                        />
                        <button
                          type="submit"
                          className="rounded-[10px] bg-[#10E5A0] px-4 py-2 text-[12px] font-semibold text-[#042317] transition hover:brightness-110"
                        >
                          등록
                        </button>
                      </div>
                      {waitlistMsg && (
                        <p className="mt-1.5 text-[11.5px] text-[#70FFC0]">{waitlistMsg}</p>
                      )}
                    </form>
                  </div>

                  {/* Nano Banana 3 Hero Treasury Vault 3D Card */}
                  <div className="glass-panel overflow-hidden rounded-[20px]">
                    <div className="relative h-44 w-full bg-[#06080D]">
                      <img
                        src="/images/eave-hero-vault.jpg"
                        alt="국채 원금 금고에서 이자만 에메랄드와 아이스블루 두 갈래로 나뉘는 3D 오브제"
                        className="h-full w-full object-cover"
                      />
                      <div
                        className="absolute inset-0"
                        style={{
                          background:
                            "linear-gradient(180deg, rgba(6,8,13,0.05) 0%, rgba(12,16,24,0.88) 82%, rgba(12,16,24,1) 100%)",
                        }}
                      />
                      <div className="absolute bottom-3 left-5 right-5">
                        <div className="font-mono text-[10px] font-semibold uppercase tracking-[0.08em] text-[#70FFC0]">
                          TREASURY PRINCIPAL CORE · AI-GENERATED 3D
                        </div>
                        <div className="mt-0.5 text-[15.5px] font-semibold text-[#F1F5F9]">
                          원금은 국채 코어에 잠그고, 이자만 두 갈래로
                        </div>
                      </div>
                    </div>
                    <div className="px-5 pb-5 pt-1 text-[12px] leading-[1.6] text-[#94A3B8]">
                      강제 청산이 발생하는 레버리지 파생상품과 달리, 아파트 5권역과 서면 상가·BIFC
                      오피스 모두 동일한 이자 보존 수식으로 정산합니다.
                    </div>
                  </div>

                  {/* 5 Unbreakable Rules Accordion */}
                  <div className="glass-panel rounded-[20px] p-5">
                    <div className="mb-2 flex items-center justify-between">
                      <span className="font-mono text-[10.5px] font-semibold uppercase tracking-[0.08em] text-[#70FFC0]">
                        UNBREAKABLE 5 RULES
                      </span>
                      <span className="text-[11.5px] text-[#64748B]">예외 없는 5대 규칙</span>
                    </div>
                    <div className="divide-y divide-white/[0.06]">
                      {FIVE_RULES.map((rule, idx) => (
                        <div key={rule.num}>
                          <button
                            type="button"
                            onClick={() => setOpenRuleIdx(openRuleIdx === idx ? -1 : idx)}
                            className="flex w-full items-center justify-between py-2.5 text-left"
                          >
                            <div className="flex items-center gap-2.5">
                              <span className="font-mono text-[11px] font-semibold text-[#64748B]">
                                {rule.num}
                              </span>
                              <span className="text-[12.5px] font-medium text-[#E1E2EA]">
                                {rule.title}
                              </span>
                            </div>
                            <ChevronDown
                              className={`h-4 w-4 shrink-0 text-[#64748B] transition ${
                                openRuleIdx === idx ? "rotate-180 text-[#70FFC0]" : ""
                              }`}
                            />
                          </button>
                          {openRuleIdx === idx && (
                            <p className="pb-3 pl-7 text-[12px] leading-[1.6] text-[#94A3B8]">
                              {rule.body}
                            </p>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                </aside>
              </div>
            )}

            {/* ==================== TAB 4: 5-STAGE LIFECYCLE & BIGINT SETTLEMENT LEDGER ==================== */}
            {activeTab === "LIFECYCLE" && (
              <div className="space-y-6">
                <section className="glass-panel rounded-[20px] p-6">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <div className="font-mono text-[11px] font-semibold uppercase tracking-[0.08em] text-[#AAC7FF]">
                        END-TO-END COHORT STATE MACHINE · {state.marketId}
                      </div>
                      <h2 className="mt-1 text-[21px] font-semibold tracking-[-0.02em] text-[#F1F5F9]">
                        {state.shortLabel} 회차 수명주기 실행 콘솔 (BigInt 정확 원장)
                      </h2>
                    </div>
                    <button
                      type="button"
                      onClick={handleDownloadCsv}
                      className="inline-flex items-center gap-1.5 rounded-full border border-white/[0.12] bg-[#0E131D] px-4 py-2 text-[12px] font-semibold text-[#E1E2EA] transition hover:border-white/25 hover:text-white"
                    >
                      <Download className="h-3.5 w-3.5 text-[#70FFC0]" />
                      정산 원장 CSV 다운로드
                    </button>
                  </div>

                  {/* 5-Stage Progress Bar */}
                  <div className="mt-5 grid grid-cols-2 gap-2.5 sm:grid-cols-5">
                    {(
                      [
                        "OPEN",
                        "CLEARED",
                        "PAUSED_OBSERVATION",
                        "ORACLE_POSTED",
                        "SETTLED",
                      ] as CohortPhase[]
                    ).map((ph, idx) => {
                      const orderIdx = [
                        "OPEN",
                        "CLEARED",
                        "PAUSED_OBSERVATION",
                        "ORACLE_POSTED",
                        "SETTLED",
                      ].indexOf(state.phase);
                      const done = idx < orderIdx;
                      const current = idx === orderIdx;
                      return (
                        <div
                          key={ph}
                          className={`rounded-[13px] border p-3.5 transition ${
                            current
                              ? "border-[#10E5A0]/55 bg-[#10E5A0]/12 text-[#F1F5F9] shadow-[0_0_24px_rgba(16,229,160,0.12)]"
                              : done
                              ? "border-[#10E5A0]/25 bg-[#10E5A0]/[0.04] text-[#70FFC0]"
                              : "border-white/[0.06] bg-[#080B12] text-[#64748B]"
                          }`}
                        >
                          <div className="font-mono text-[10px] font-semibold">
                            {PHASE_META[ph].short}
                          </div>
                          <div className="mt-1 text-[12.5px] font-semibold">
                            {PHASE_META[ph].label}
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {/* 4 Stage Transition Commands */}
                  <div className="mt-5 grid gap-3 lg:grid-cols-4">
                    <button
                      type="button"
                      disabled={busy || state.phase !== "OPEN"}
                      onClick={() => handleStepAction("CLEAR")}
                      className="flex items-center justify-center gap-2 rounded-[12px] bg-[#5B9BFF] px-4 py-3 text-[12.5px] font-semibold text-[#041835] transition hover:brightness-110 disabled:opacity-30"
                    >
                      <Play className="h-4 w-4" />
                      1. 마감 · K* 확정 실행
                    </button>

                    <button
                      type="button"
                      disabled={busy || state.phase !== "CLEARED"}
                      onClick={() => handleStepAction("PAUSE")}
                      className="flex items-center justify-center gap-2 rounded-[12px] bg-[#F5B942] px-4 py-3 text-[12.5px] font-semibold text-[#1E1302] transition hover:brightness-110 disabled:opacity-30"
                    >
                      <PauseCircle className="h-4 w-4" />
                      2. 관측월 O(1) 일시정지
                    </button>

                    <div className="flex items-center gap-2 rounded-[12px] border border-white/[0.1] bg-[#080B12] px-3 py-2">
                      <label className="whitespace-nowrap text-[11.5px] font-medium text-[#94A3B8]">
                        확정치 R:
                      </label>
                      <input
                        type="number"
                        step={0.1}
                        min={-25}
                        max={25}
                        value={oracleInputPct}
                        onChange={(e) => setOracleInputPct(Number(e.target.value))}
                        className="w-16 rounded-[8px] border border-white/[0.1] bg-[#111622] px-2 py-1 font-mono text-[12px] font-semibold text-[#F1F5F9]"
                      />
                      <span className="font-mono text-[12px] text-[#94A3B8]">%</span>
                      <button
                        type="button"
                        disabled={busy || state.phase !== "PAUSED_OBSERVATION"}
                        onClick={() =>
                          handleStepAction("POST_ORACLE", { observedIndexPct: oracleInputPct })
                        }
                        className="ml-auto rounded-[8px] bg-[#A78BFA] px-2.5 py-1.5 text-[11.5px] font-semibold text-[#140B29] disabled:opacity-30"
                      >
                        3. 지수 게시
                      </button>
                    </div>

                    <button
                      type="button"
                      disabled={busy || state.phase !== "ORACLE_POSTED"}
                      onClick={() => handleStepAction("SETTLE")}
                      className="flex items-center justify-center gap-2 rounded-[12px] bg-[#10E5A0] px-4 py-3 text-[12.5px] font-semibold text-[#042317] transition hover:brightness-110 disabled:opacity-30"
                    >
                      <CheckCircle2 className="h-4 w-4" />
                      4. Resume · 전원 정산
                    </button>
                  </div>

                  {/* Live 0x43 Transfer Guard Strip */}
                  <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-[14px] border border-[#F5B942]/30 bg-[#F5B942]/[0.06] px-4 py-3">
                    <div className="flex items-center gap-2.5 text-[12.5px] text-[#E1E2EA]">
                      <Lock className="h-4 w-4 shrink-0 text-[#F5B942]" />
                      <span>
                        <strong>실시간 전송 차단 테스트:</strong> 현재 민트 상태는{" "}
                        <strong className="font-mono text-[#F5B942]">
                          {state.pausedOnchain ? "PAUSED (0x43 차단 활성)" : "ACTIVE (전송 허용)"}
                        </strong>{" "}
                        입니다.
                      </span>
                    </div>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => handleStepAction("SIMULATE_TRANSFER")}
                      className="rounded-full border border-[#F5B942]/45 bg-[#F5B942]/15 px-4 py-1.5 text-[12px] font-semibold text-[#FDE68A] transition hover:bg-[#F5B942] hover:text-[#1E1302]"
                    >
                      ⚡ KYC 지갑 간 전송 시도 테스트
                    </button>
                  </div>
                </section>

                {/* Settlement Conservation Banner */}
                {state.settlement && (
                  <div className="grid gap-4 rounded-[20px] border border-[#10E5A0]/35 bg-[#10E5A0]/[0.07] p-5 sm:grid-cols-5">
                    <div>
                      <div className="font-mono text-[10.5px] text-[#94A3B8]">최초 확정치 R</div>
                      <div className="mt-1 font-mono text-[22px] font-semibold text-[#70FFC0]">
                        {fmtSigned(state.settlement.observedIndexPct)}
                      </div>
                    </div>
                    <div>
                      <div className="font-mono text-[10.5px] text-[#94A3B8]">▲ 오름 정산율</div>
                      <div className="mt-1 font-mono text-[22px] font-semibold text-[#70FFC0]">
                        연 {state.settlement.upRatePct.toFixed(2)}%
                      </div>
                    </div>
                    <div>
                      <div className="font-mono text-[10.5px] text-[#94A3B8]">▼ 내림 정산율</div>
                      <div className="mt-1 font-mono text-[22px] font-semibold text-[#AAC7FF]">
                        연 {state.settlement.downRatePct.toFixed(2)}%
                      </div>
                    </div>
                    <div>
                      <div className="font-mono text-[10.5px] text-[#94A3B8]">프로토콜 수수료 (10%)</div>
                      <div className="mt-1 font-mono text-[22px] font-semibold text-[#F1F5F9]">
                        {state.settlement.protocolFeeKrw.toFixed(2)}만 원
                      </div>
                    </div>
                    <div>
                      <div className="font-mono text-[10.5px] text-[#70FFC0]">
                        BigInt 보존 오차 (Atoms={state.settlement.exactLedgerDiffAtoms})
                      </div>
                      <div className="mt-1 font-mono text-[22px] font-semibold text-[#10E5A0]">
                        {state.settlement.conservationDiffKrw.toFixed(6)}
                      </div>
                    </div>
                  </div>
                )}

                {/* Participant Settlement Ledger + Audit Logs */}
                <div className="grid gap-6 xl:grid-cols-12">
                  <div className="glass-panel rounded-[20px] p-5 md:p-6 xl:col-span-7">
                    <h3 className="text-[15.5px] font-semibold text-[#F1F5F9]">
                      참여자별 안분 배정 · 만기 정산 원장 (최대잔여법 정확 배분)
                    </h3>
                    <div className="mt-4 overflow-x-auto">
                      <table className="w-full text-left text-[12px]">
                        <thead>
                          <tr className="border-b border-white/[0.07] font-mono text-[10.5px] text-[#64748B]">
                            <th className="py-2.5 pr-2">참여자</th>
                            <th className="py-2.5 pr-2">방향</th>
                            <th className="py-2.5 pr-2 text-right">배정 원금</th>
                            <th className="py-2.5 pr-2 text-right">환불</th>
                            <th className="py-2.5 pr-2 text-right">이자율</th>
                            <th className="py-2.5 pr-2 text-right">만기 이자</th>
                            <th className="py-2.5 text-right">총 지급액</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-white/[0.04] font-mono">
                          {state.clearing.allocations.map((a) => (
                            <tr key={a.orderId} className="hover:bg-white/[0.02]">
                              <td className="py-2.5 pr-2 font-sans font-medium text-[#F1F5F9]">
                                {a.participant}
                              </td>
                              <td
                                className={`py-2.5 pr-2 font-sans font-semibold ${
                                  a.side === "UP" ? "text-[#70FFC0]" : "text-[#AAC7FF]"
                                }`}
                              >
                                {a.side === "UP" ? "▲" : "▼"}
                              </td>
                              <td className="py-2.5 pr-2 text-right tabular-nums text-[#CBD5E1]">
                                {a.allocatedKrw.toLocaleString()}만
                              </td>
                              <td className="py-2.5 pr-2 text-right tabular-nums text-[#64748B]">
                                {a.refundedKrw.toLocaleString()}만
                              </td>
                              <td className="py-2.5 pr-2 text-right font-semibold tabular-nums text-[#F1F5F9]">
                                {state.settlement ? `${a.yieldRatePct.toFixed(2)}%` : "-"}
                              </td>
                              <td className="py-2.5 pr-2 text-right tabular-nums text-[#70FFC0]">
                                {state.settlement ? `+${a.interestKrw.toFixed(1)}만` : "-"}
                              </td>
                              <td className="py-2.5 text-right font-semibold tabular-nums text-[#F1F5F9]">
                                {state.settlement
                                  ? `${a.payoutKrw.toFixed(1)}만`
                                  : `${a.allocatedKrw.toLocaleString()}만`}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>

                  {/* Guard & Immutable Audit Logs */}
                  <div className="space-y-5 xl:col-span-5">
                    <div className="glass-panel rounded-[20px] p-5">
                      <div className="flex items-center gap-2 text-[14px] font-semibold text-[#F1F5F9]">
                        <ShieldAlert className="h-4 w-4 text-[#FF6B78]" />
                        Token-2022 차단 검증 로그 (0x11 · 0x43)
                      </div>
                      <div className="mt-3 space-y-2.5">
                        {state.transferLogs.slice(0, 4).map((log) => (
                          <div
                            key={log.id}
                            className={`rounded-[12px] border p-3 text-[11.5px] ${
                              log.result === "BLOCKED"
                                ? "border-[#FF6B78]/30 bg-[#FF6B78]/[0.06]"
                                : "border-[#10E5A0]/28 bg-[#10E5A0]/[0.05]"
                            }`}
                          >
                            <div className="flex items-center justify-between font-mono text-[11px] font-semibold">
                              <span
                                className={
                                  log.result === "BLOCKED" ? "text-[#FF8A95]" : "text-[#70FFC0]"
                                }
                              >
                                {log.result} · {log.errorCode}
                              </span>
                              <span className="text-[#64748B]">{log.computeUnits} CU</span>
                            </div>
                            <div className="mt-1 text-[#CBD5E1]">{log.message}</div>
                          </div>
                        ))}
                      </div>
                    </div>

                    <div className="glass-panel rounded-[20px] p-5">
                      <div className="flex items-center gap-2 font-mono text-[11.5px] font-semibold uppercase tracking-[0.06em] text-[#70FFC0]">
                        <Database className="h-3.5 w-3.5" />
                        IMMUTABLE AUDIT TRAIL
                      </div>
                      <div className="mt-3 space-y-2.5">
                        {state.auditTrail.map((a) => (
                          <div
                            key={a.step}
                            className="rounded-[12px] border border-white/[0.06] bg-[#070A11] p-3 text-[11.5px]"
                          >
                            <div className="flex items-center justify-between font-mono text-[10.5px] text-[#64748B]">
                              <span>
                                STEP 0{a.step} · {a.phase}
                              </span>
                              <span>#{a.hash.slice(0, 10)}</span>
                            </div>
                            <div className="mt-1 font-semibold text-[#F1F5F9]">{a.label}</div>
                            <div className="mt-0.5 text-[11px] text-[#94A3B8]">{a.detail}</div>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* ==================== TAB 5: SOLANA DEVNET PROOF & ANCHOR RUST VAULT ==================== */}
            {activeTab === "DEVNET" && (
              <div className="grid items-start gap-6 xl:grid-cols-12">
                {/* Left 7 Cols: Live RPC + 8-Step Token-2022 Timeline */}
                <div className="glass-panel rounded-[20px] p-6 xl:col-span-7">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="font-mono text-[11px] font-semibold uppercase tracking-[0.08em] text-[#70FFC0]">
                        LIVE SOLANA DEVNET RPC · @solana/spl-token 0.4.15
                      </div>
                      <h2 className="mt-1 text-[20px] font-semibold tracking-[-0.02em] text-[#F1F5F9]">
                        온체인 8단계 검증 타임라인 (Token-2022 네이티브 확장)
                      </h2>
                    </div>
                    <button
                      type="button"
                      onClick={fetchLiveDevnet}
                      className="inline-flex items-center gap-1.5 rounded-full border border-white/[0.1] bg-[#0E131D] px-3.5 py-1.5 text-[12px] font-medium text-[#CBD5E1] transition hover:border-white/25 hover:text-white"
                    >
                      <RefreshCw className="h-3.5 w-3.5 text-[#70FFC0]" />
                      RPC 새로고침
                    </button>
                  </div>

                  {/* Live RPC Readout */}
                  <div className="mt-4 grid gap-3 rounded-[14px] border border-white/[0.07] bg-[#070A11] p-4 font-mono text-[11.5px] sm:grid-cols-3">
                    <div>
                      <div className="text-[#64748B]">Devnet Live Slot</div>
                      <div className="mt-1 font-semibold tabular-nums text-[#F1F5F9]">
                        {devnet?.liveSlot ? `#${devnet.liveSlot.toLocaleString()}` : "연결 중..."}
                      </div>
                    </div>
                    <div>
                      <div className="text-[#64748B]">Operator Pubkey</div>
                      <div className="mt-1 truncate font-semibold text-[#CBD5E1]">
                        {devnet?.operatorPubkey || "3EYJEE...pkGk"}
                      </div>
                    </div>
                    <div>
                      <div className="text-[#64748B]">Verification Mode</div>
                      <div className="mt-1 font-semibold text-[#70FFC0]">
                        {devnet?.operatorSol && devnet.operatorSol > 0
                          ? `Live (${devnet.operatorSol} SOL)`
                          : devnet?.rpcOnline
                          ? "RPC Live · 8-Step Script"
                          : "조회 중..."}
                      </div>
                    </div>
                  </div>

                  {/* 8-Step List */}
                  <div className="mt-4 space-y-2.5">
                    {(devnet?.proofs?.steps || []).map((st) => {
                      const isIntentionalFail = st.status === "INTENTIONAL_FAIL_VERIFIED";
                      return (
                        <div
                          key={st.step}
                          className={`rounded-[14px] border p-3.5 transition ${
                            isIntentionalFail
                              ? "border-[#FF6B78]/30 bg-[#FF6B78]/[0.05]"
                              : "border-white/[0.07] bg-[#090D15]"
                          }`}
                        >
                          <div className="flex flex-wrap items-start justify-between gap-2">
                            <div className="flex items-start gap-3">
                              <span
                                className={`mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full font-mono text-[11px] font-semibold ${
                                  isIntentionalFail
                                    ? "bg-[#FF6B78]/20 text-[#FF8A95]"
                                    : "bg-[#10E5A0]/15 text-[#70FFC0]"
                                }`}
                              >
                                0{st.step}
                              </span>
                              <div>
                                <div className="text-[13px] font-semibold text-[#F1F5F9]">
                                  {st.title}
                                </div>
                                {st.errorCode && (
                                  <div className="mt-1 inline-block rounded-full border border-[#FF6B78]/35 bg-[#FF6B78]/12 px-2 py-0.5 font-mono text-[10px] font-semibold text-[#FF8A95]">
                                    {st.errorCode}
                                  </div>
                                )}
                                <p className="mt-1 text-[12px] text-[#94A3B8]">{st.summary}</p>
                              </div>
                            </div>
                            <a
                              href={st.explorerUrl}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex shrink-0 items-center gap-1 rounded-full border border-white/[0.1] bg-[#0D111A] px-2.5 py-1 font-mono text-[10.5px] font-medium text-[#CBD5E1] transition hover:border-[#10E5A0]/45 hover:text-[#70FFC0]"
                            >
                              Explorer <ExternalLink className="h-3 w-3" />
                            </a>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Right 5 Cols: Nano Banana 3 Atomic Pause Visual + Anchor Rust Vault Reference */}
                <div className="space-y-5 xl:col-span-5">
                  <div className="glass-panel overflow-hidden rounded-[20px]">
                    <div className="relative h-52 w-full bg-[#06080D]">
                      <img
                        src="/images/solana-pause-dark.jpg"
                        alt="Solana Token-2022 O(1) 일시정지 암호화 링 3D 오브제"
                        className="h-full w-full object-cover"
                      />
                      <div
                        className="absolute inset-0"
                        style={{
                          background:
                            "linear-gradient(180deg, rgba(6,8,13,0.1) 0%, rgba(12,16,24,0.85) 78%, rgba(12,16,24,1) 100%)",
                        }}
                      />
                      <div className="absolute bottom-3 left-5 right-5">
                        <div className="font-mono text-[10.5px] font-semibold text-[#F5B942]">
                          TOKEN-2022 PAUSABLECONFIG · O(1) · 1,683 CU
                        </div>
                        <h3 className="mt-0.5 text-[17px] font-semibold text-[#F1F5F9]">
                          단일 명령 1개로 민트 전체 전송을 멈춥니다
                        </h3>
                      </div>
                    </div>
                    <div className="px-5 pb-5 pt-1 text-[12.5px] leading-[1.65] text-[#94A3B8]">
                      Spiko(Amundi)도 솔라나에서 쓰는 동일한 Token-2022 두 확장(
                      <span className="font-mono text-[#70FFC0]">DefaultAccountState::Frozen</span> +{" "}
                      <span className="font-mono text-[#F5B942]">PausableConfig</span>)만 사용해
                      관측월 선행매매 봇을 체인 레벨에서 차단합니다.
                    </div>
                  </div>

                  {/* Anchor Rust Reference Vault */}
                  <div className="glass-panel rounded-[20px] p-5">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 text-[14.5px] font-semibold text-[#F1F5F9]">
                        <Code2 className="h-4 w-4 text-[#5B9BFF]" />
                        메인넷 전환용 Anchor Rust 볼트 참조 구현
                      </div>
                      <span className="rounded-full border border-[#5B9BFF]/35 bg-[#5B9BFF]/12 px-2.5 py-0.5 font-mono text-[10px] font-semibold text-[#AAC7FF]">
                        미감사 소스 공개
                      </span>
                    </div>
                    <p className="mt-2 text-[12px] leading-[1.6] text-[#94A3B8]">
                      해커톤 데모는 운영자 서명 네이티브 Token-2022로 8단계를 검증하며, GitHub{" "}
                      <span className="font-mono text-[#E1E2EA]">
                        programs/eave_vault/src/lib.rs
                      </span>
                      에 멀티 마켓 PDA 볼트(7일 이의제기 타임스탬프 · u128 정수 보존 강제) 참조
                      구현과 단위 테스트를 함께 공개했습니다.
                    </p>
                    <div className="mt-3.5 grid grid-cols-2 gap-2.5 font-mono text-[11px]">
                      <div className="rounded-[12px] border border-white/[0.07] bg-[#070A11] p-3">
                        <div className="text-[#64748B]">cargo test / idl-build</div>
                        <div className="mt-1 font-semibold text-[#70FFC0]">
                          {ANCHOR_VERIFICATION.fullCrate.passed}/{ANCHOR_VERIFICATION.fullCrate.passed}{" "}
                          · {ANCHOR_VERIFICATION.idlBuild.passed}/{ANCHOR_VERIFICATION.idlBuild.passed}{" "}
                          PASS
                        </div>
                      </div>
                      <div className="rounded-[12px] border border-white/[0.07] bg-[#070A11] p-3">
                        <div className="text-[#64748B]">TLV 거부 확장 (4종)</div>
                        <div className="mt-1 truncate font-semibold text-[#FF8A95]">
                          {TOKEN_EXTENSIONS.rejected.map((r) => r.name).join(" · ")}
                        </div>
                      </div>
                    </div>
                    <a
                      href="https://github.com/ezboom1111/eave-protocol/tree/main/programs/eave_vault"
                      target="_blank"
                      rel="noreferrer"
                      className="mt-4 inline-flex w-full items-center justify-center gap-1.5 rounded-[11px] border border-white/[0.12] bg-white/[0.05] py-2.5 text-[12.5px] font-semibold text-[#F1F5F9] transition hover:border-[#10E5A0]/45 hover:text-[#70FFC0]"
                    >
                      GitHub에서 Anchor Rust 소스·테스트 보기
                      <ExternalLink className="h-3.5 w-3.5" />
                    </a>
                  </div>

                  {/* CLI Verification Card */}
                  <div className="glass-panel rounded-[20px] p-5">
                    <div className="flex items-center gap-2 text-[13px] font-semibold text-[#F1F5F9]">
                      <ShieldCheck className="h-4 w-4 text-[#10E5A0]" />
                      로컬 불변량 검증 &amp; Devnet 실행 명령
                    </div>
                    <pre className="mt-2.5 overflow-x-auto rounded-[12px] border border-white/[0.06] bg-[#05070B] p-3.5 font-mono text-[11px] leading-[1.6] text-[#CBD5E1]">
{`node scripts/verify-invariants.mjs  # 1,879 불변식 PASS
npm run devnet:run                  # Token-2022 8단계 TX`}
                    </pre>
                  </div>
                </div>
              </div>
            )}
          </>
        )}
      </main>

      {/* Subtle Institutional Compliance Footer */}
      <footer className="mt-10 border-t border-white/[0.06] bg-[#05070B]/80">
        <div className="mx-auto flex max-w-[1360px] flex-wrap items-center justify-between gap-3 px-4 py-5 text-[11px] text-[#64748B] md:px-8">
          <div className="flex items-center gap-2">
            <Shield className="h-3.5 w-3.5 text-[#10E5A0]/70" />
            <span>
              글로벌 솔라나 레일은 비미국·비한국 KYC 지갑 전용이며, 한국은 인가 증권사 B2B
              화이트라벨 DLB(2027년 이후 협의 대상)로 분리합니다.
            </span>
          </div>
          <span className="font-mono text-[10.5px]">
            Eave Protocol · Busan Blockchain Hackathon 2026
          </span>
        </div>
      </footer>

      {/* 10-Second Persona Recommendation Modal */}
      <PersonaWizardModal
        open={wizardOpen}
        onClose={() => setWizardOpen(false)}
        markets={markets}
        onApplyRecommendation={handleApplyPersona}
      />
    </div>
  );
}
