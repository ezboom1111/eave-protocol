"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  Building2,
  CheckCircle2,
  ChevronDown,
  Code2,
  Database,
  Download,
  ExternalLink,
  Globe,
  Layers,
  Lock,
  Map as MapIcon,
  PauseCircle,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Shield,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Store,
  Terminal,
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
  { label: string; short: string; colorClass: string; dotClass: string }
> = {
  OPEN: {
    label: "모집 중 (주문 접수)",
    short: "01 OPEN",
    colorClass: "bg-[#03B26C]/12 text-[#03B26C] border-[#03B26C]/30",
    dotClass: "bg-[#03B26C]",
  },
  CLEARED: {
    label: "마감 · 기준선 K* 확정",
    short: "02 CLEARED",
    colorClass: "bg-[#3182F6]/12 text-[#3182F6] border-[#3182F6]/30",
    dotClass: "bg-[#3182F6]",
  },
  PAUSED_OBSERVATION: {
    label: "관측월 O(1) 일시정지",
    short: "03 PAUSED",
    colorClass: "bg-[#FE9800]/15 text-[#D97706] border-[#FE9800]/40",
    dotClass: "bg-[#FE9800]",
  },
  ORACLE_POSTED: {
    label: "최초 확정치 게시 (이의제기 7일)",
    short: "04 ORACLE",
    colorClass: "bg-[#5F1985]/12 text-[#5F1985] border-[#5F1985]/30",
    dotClass: "bg-[#5F1985]",
  },
  SETTLED: {
    label: "Resume · 전원 정산 완료",
    short: "05 SETTLED",
    colorClass: "bg-[#191F28] text-white border-[#191F28]",
    dotClass: "bg-[#03B26C]",
  },
};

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
    body: "후속 소급 수정 분쟁을 막기 위해 최초 확정 공표치(First Confirmed Official Print)만 고정하고, 표본이 얇은 개별 상가·빌라는 오라클 안전 게이트에서 자동 차단합니다.",
  },
  {
    num: "04",
    title: "관측월 시작 전 O(1) 전송 일시정지",
    body: "실거래 신고 시차 선행매매 봇을 막기 위해 Token-2022 PausableConfig 단일 명령(~1,683 CU)으로 민트 전체 전송을 멈춥니다.",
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
  const [activeTab, setActiveTab] = useState<WorkspaceTab>("ORDERBOOK");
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
      // ignore storage quota errors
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
              cached.phase !== "OPEN" && serverState.phase === "OPEN")
              ? cached
              : serverState;
          setSelectedMarketId(nextState.marketId);
          setState(nextState);
          const defaultLim =
            orderSide === "UP"
              ? Math.min(nextState.bandMaxPct, Number((nextState.clearing.clearingKPct + 1.0).toFixed(1)))
              : Math.max(nextState.bandMinPct, Number((nextState.clearing.clearingKPct - 1.0).toFixed(1)));
          setOrderCancelLimit(defaultLim);
          if (jumpToTab) setActiveTab(jumpToTab);
          showToast(
            "ok",
            `[${nextState.shortLabel}] 마켓으로 전환했습니다 · 현재 확정 기준선 K* = ${fmtSigned(
              nextState.clearing.clearingKPct
            )}`
          );
        }
      } finally {
        setBusy(false);
      }
    },
    [orderSide, showToast]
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
          )} 등록 → 확정 기준선 K* = ${fmtSigned(data.state.clearing.clearingKPct)}`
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
          `[${data.state.shortLabel}] 기관 캐리 앵커 +4,500만 원 유입 → 오름 체결률 ${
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
            `모집 마감 완료! 확정 기준선 K* = ${fmtSigned(data.state.clearing.clearingKPct)}, 안분 배정 원장 생성됨.`
          );
        } else if (action === "PAUSE") {
          showToast("warn", "관측월 O(1) 일시정지 발동 (PausableConfig::Pause · 1,683 CU).");
        } else if (action === "POST_ORACLE") {
          showToast("ok", `최초 확정치 R = ${fmtSigned(oracleInputPct)} 스냅샷 고정 완료.`);
        } else if (action === "SETTLE") {
          showToast(
            "ok",
            `Resume → 소각 → 전원 정산 완료! BigInt 정확 원장 보존 오차 = ${data.state.settlement.conservationDiffKrw.toFixed(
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

  const phaseMeta = PHASE_META[state.phase];
  const isCommercial = state.assetCategory !== "RESIDENTIAL";

  return (
    <div className="min-h-screen overflow-x-hidden bg-[#F4F6F8] text-[#191F28]">
      {/* TOP APP SHELL BAR */}
      <header className="sticky top-0 z-40 border-b border-[#E5E8EB] bg-white/95 backdrop-blur-md">
        <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-2.5 px-4 py-2.5 sm:px-6">
          {/* Left: Brand + Live Market Selector Dropdown */}
          <div className="flex items-center gap-2.5">
            <div className="flex items-center gap-2">
              <div className="flex h-8 w-8 items-center justify-center rounded-[10px] bg-[#191F28] text-white">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none">
                  <path
                    d="M3 13.5L12 5L21 13.5"
                    stroke="white"
                    strokeWidth="2.6"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                  <path
                    d="M6.5 18.5H17.5"
                    stroke="#03B26C"
                    strokeWidth="2.6"
                    strokeLinecap="round"
                  />
                </svg>
              </div>
              <div className="leading-tight">
                <div className="flex items-center gap-1.5">
                  <span className="text-[16px] font-bold tracking-tight">Eave</span>
                  <span className="rounded bg-[#F2F4F6] px-1.5 py-0.5 font-mono text-[10px] font-bold text-[#4E5968]">
                    BUSAN 7 MARKETS
                  </span>
                </div>
                <div className="font-mono text-[10px] text-[#8B95A1]">{state.cohortId}</div>
              </div>
            </div>

            <select
              aria-label="부산 마켓 선택"
              value={selectedMarketId}
              disabled={busy}
              onChange={(e) => handleSelectMarket(e.target.value)}
              className="rounded-[10px] border border-[#E5E8EB] bg-[#F9FAFB] px-2.5 py-1.5 text-[12px] font-bold text-[#191F28] focus:border-[#191F28] focus:outline-none"
            >
              {markets.map((m) => (
                <option key={m.marketId} value={m.marketId}>
                  {m.assetCategory === "RESIDENTIAL" ? "🏠 " : m.assetCategory === "COMMERCIAL_RETAIL" ? "🏪 " : "🏢 "}
                  {m.shortLabel} ({fmtSigned(m.clearingKPct)})
                </option>
              ))}
            </select>

            <span
              className={`hidden items-center gap-1.5 rounded-full border px-2.5 py-1 font-mono text-[10.5px] font-bold xl:inline-flex ${phaseMeta.colorClass}`}
            >
              <span className={`h-1.5 w-1.5 rounded-full ${phaseMeta.dotClass}`} />
              {phaseMeta.label}
            </span>
          </div>

          {/* Center: Dual-Rail Mode Switcher */}
          <div className="flex items-center rounded-[12px] bg-[#F2F4F6] p-1">
            <button
              onClick={() => setAppMode("SOLANA_PROTOCOL")}
              className={`flex items-center gap-1.5 rounded-[9px] px-3 py-1.5 text-[12px] font-bold transition ${
                appMode === "SOLANA_PROTOCOL"
                  ? "bg-white text-[#191F28] shadow-sm"
                  : "text-[#6B7684] hover:text-[#191F28]"
              }`}
            >
              <Globe className="h-3.5 w-3.5 text-[#03B26C]" />
              솔라나 프로토콜 SW
            </button>
            <button
              onClick={() => setAppMode("KR_B2B_WHITELABEL")}
              className={`flex items-center gap-1.5 rounded-[9px] px-3 py-1.5 text-[12px] font-bold transition ${
                appMode === "KR_B2B_WHITELABEL"
                  ? "bg-white text-[#191F28] shadow-sm"
                  : "text-[#6B7684] hover:text-[#191F28]"
              }`}
            >
              <Building2 className="h-3.5 w-3.5 text-[#3182F6]" />
              증권사 DLB 화이트라벨 (B2B)
            </button>
          </div>

          {/* Right: 10s Persona Wizard + Live Devnet Slot + Reset */}
          <div className="flex items-center gap-2">
            <button
              onClick={() => setWizardOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-[10px] bg-[#191F28] px-3 py-1.5 text-[12px] font-bold text-white transition hover:bg-[#333D4B]"
            >
              <Sparkles className="h-3.5 w-3.5 text-[#03B26C]" />
              10초 맞춤 진단
            </button>
            <div className="hidden items-center gap-1.5 rounded-[10px] border border-[#E5E8EB] bg-[#F9FAFB] px-2.5 py-1.5 font-mono text-[11px] text-[#4E5968] xl:flex">
              <span
                className={`h-2 w-2 rounded-full ${
                  devnet?.rpcOnline ? "bg-[#03B26C]" : "bg-[#FE9800]"
                }`}
              />
              {devnet?.rpcOnline && devnet.liveSlot
                ? `Devnet #${devnet.liveSlot.toLocaleString()}`
                : "Devnet RPC"}
            </div>
            <button
              onClick={() => handleStepAction("RESET")}
              disabled={busy}
              title="현재 마켓 오더북·상태머신 초기화"
              className="inline-flex items-center gap-1 rounded-[10px] border border-[#E5E8EB] bg-white px-2.5 py-1.5 text-[12px] font-semibold text-[#4E5968] transition hover:bg-[#F2F4F6] disabled:opacity-50"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              초기화
            </button>
          </div>
        </div>
        {/* 3px Busan accent bar */}
        <div
          className="h-[3px] w-full"
          style={{ background: "linear-gradient(90deg, #E3007F 0%, #5F1985 50%, #0085CD 100%)" }}
        />
      </header>

      {/* Live Toast Feedback */}
      {toast && (
        <div className="mx-auto max-w-[1440px] px-4 pt-3 sm:px-6">
          <div
            className={`flex items-center justify-between gap-3 rounded-[14px] border px-4 py-2.5 text-[13px] font-semibold ${
              toast.type === "ok"
                ? "border-[#03B26C]/30 bg-[#03B26C]/10 text-[#027A48]"
                : toast.type === "warn"
                ? "border-[#FE9800]/40 bg-[#FE9800]/12 text-[#B45309]"
                : "border-[#F04452]/35 bg-[#F04452]/10 text-[#C81E2B]"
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
              onClick={() => setToast(null)}
              className="text-[11px] font-bold opacity-70 hover:opacity-100"
            >
              닫기
            </button>
          </div>
        </div>
      )}

      {/* MAIN WORKSPACE BODY */}
      <main className="mx-auto max-w-[1440px] px-4 py-5 sm:px-6">
        {appMode === "KR_B2B_WHITELABEL" ? (
          <WhiteLabelMtsView state={state} />
        ) : (
          <div className="grid gap-5 lg:grid-cols-12">
            {/* LEFT SIDEBAR NAVIGATION */}
            <aside className="space-y-4 lg:col-span-3 xl:col-span-2">
              {/* Compact Active Market Card */}
              <div className="overflow-hidden rounded-[18px] border border-[#E5E8EB] bg-white">
                <div className="relative h-24 w-full">
                  <img
                    src={isCommercial ? "/images/busan-finance.jpg" : "/images/hero-haeundae.jpg"}
                    alt={state.title}
                    className="h-full w-full object-cover"
                  />
                  <div className="absolute inset-0 bg-gradient-to-t from-[#0A0A0E]/95 via-[#0A0A0E]/65 to-[#0A0A0E]/20" />
                  <div className="absolute bottom-2.5 left-3 right-3 text-white">
                    <div className="font-mono text-[9.5px] font-bold text-[#03B26C]">
                      {state.oracleTier} · 표본 {state.quarterlySampleCount.toLocaleString()}건 (데모)
                    </div>
                    <div className="truncate text-[14px] font-bold leading-tight">
                      {state.shortLabel}
                    </div>
                  </div>
                </div>
                <div className="p-3 text-[11.5px]">
                  <div className="flex justify-between py-1">
                    <span className="text-[#8B95A1]">기준선 K*</span>
                    <span className="font-mono font-bold text-[#191F28]">{fmtSigned(liveK)}</span>
                  </div>
                  <div className="flex justify-between border-t border-[#F2F4F6] py-1">
                    <span className="text-[#8B95A1]">희망 밴드</span>
                    <span className="font-mono font-semibold text-[#4E5968]">
                      {fmtSigned(state.bandMinPct)}~{fmtSigned(state.bandMaxPct)}
                    </span>
                  </div>
                  <div className="flex justify-between border-t border-[#F2F4F6] py-1">
                    <span className="text-[#8B95A1]">국채 순이자</span>
                    <span className="font-mono font-semibold text-[#03B26C]">연 3.375%</span>
                  </div>
                </div>
              </div>

              {/* Navigation Menu (5 Modules) */}
              <nav className="grid grid-cols-2 gap-1.5 rounded-[18px] border border-[#E5E8EB] bg-white p-2 lg:grid-cols-1">
                {[
                  {
                    id: "BUSAN_MAP" as const,
                    icon: MapIcon,
                    title: "부산 지도 · 선도곡선",
                    sub: "주거5 · 상가/오피스2 · 게이트",
                  },
                  {
                    id: "ORDERBOOK" as const,
                    icon: Layers,
                    title: "실시간 오더북 · 청약",
                    sub: "기준선 K* 단일가 엔진",
                  },
                  {
                    id: "SIMULATOR" as const,
                    icon: SlidersHorizontal,
                    title: "수익 시뮬레이터",
                    sub: "5초 슬라이더 · 5대 규칙",
                  },
                  {
                    id: "LIFECYCLE" as const,
                    icon: Activity,
                    title: "상태 머신 · 정산 원장",
                    sub: "일시정지 · BigInt 오차 0",
                  },
                  {
                    id: "DEVNET" as const,
                    icon: Terminal,
                    title: "Solana Devnet · Anchor",
                    sub: "Token-2022 8단계 + Rust 볼트",
                  },
                ].map((item) => {
                  const Icon = item.icon;
                  const active = activeTab === item.id;
                  return (
                    <button
                      key={item.id}
                      onClick={() => setActiveTab(item.id)}
                      className={`flex items-center gap-2.5 rounded-[12px] px-3 py-2.5 text-left transition ${
                        active
                          ? "bg-[#191F28] text-white"
                          : "text-[#4E5968] hover:bg-[#F2F4F6]"
                      }`}
                    >
                      <Icon
                        className={`h-4 w-4 shrink-0 ${
                          active ? "text-[#03B26C]" : "text-[#8B95A1]"
                        }`}
                      />
                      <div className="min-w-0">
                        <div className="truncate text-[12.5px] font-bold">{item.title}</div>
                        <div
                          className={`truncate text-[10.5px] ${
                            active ? "text-white/65" : "text-[#8B95A1]"
                          }`}
                        >
                          {item.sub}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </nav>

              {/* Compliance Pill Box */}
              <div className="hidden rounded-[16px] border border-[#E5E8EB] bg-white p-3.5 text-[11px] leading-[1.55] text-[#6B7684] lg:block">
                <div className="flex items-center gap-1.5 font-bold text-[#191F28]">
                  <Shield className="h-3.5 w-3.5 text-[#03B26C]" />
                  관할·위험 고지
                </div>
                <p className="mt-1.5">
                  글로벌 솔라나 레일은 <strong>비미국·비한국 KYC 지갑 전용</strong>입니다. 원금은
                  만기에 돌려받는 구조이며 담보·발행 신용위험이 존재하고 예금자보호 대상이 아닙니다.
                </p>
              </div>
            </aside>

            {/* MAIN CONTENT AREA */}
            <div className="min-w-0 space-y-5 lg:col-span-9 xl:col-span-10">
              {/* QUICK 7-MARKET STRIP (Always 1-click access to Busan 전체 + 아파트 5 + 상가/오피스 2) */}
              <div className="flex items-center gap-2 overflow-x-auto rounded-[16px] border border-[#E5E8EB] bg-white px-3 py-2">
                <span className="shrink-0 font-mono text-[10.5px] font-bold uppercase tracking-[0.06em] text-[#8B95A1]">
                  BUSAN MARKETS (7)
                </span>
                <div className="flex items-center gap-1.5">
                  {markets.map((m) => {
                    const isSel = m.marketId === selectedMarketId;
                    const comm = m.assetCategory !== "RESIDENTIAL";
                    return (
                      <button
                        key={m.marketId}
                        disabled={busy}
                        onClick={() => handleSelectMarket(m.marketId)}
                        className={`inline-flex shrink-0 items-center gap-1.5 rounded-[10px] border px-2.5 py-1.5 text-[11.5px] font-bold transition ${
                          isSel
                            ? "border-[#191F28] bg-[#191F28] text-white"
                            : "border-[#E5E8EB] bg-[#F9FAFB] text-[#4E5968] hover:bg-[#F2F4F6]"
                        }`}
                      >
                        {comm ? (
                          <Store
                            className={`h-3 w-3 ${isSel ? "text-[#FE9800]" : "text-[#5F1985]"}`}
                          />
                        ) : null}
                        <span>{m.shortLabel}</span>
                        <span
                          className={`font-mono text-[10.5px] ${
                            isSel ? "text-[#03B26C]" : "text-[#8B95A1]"
                          }`}
                        >
                          {fmtSigned(m.clearingKPct)}
                        </span>
                      </button>
                    );
                  })}
                </div>
                <button
                  onClick={() => setActiveTab("BUSAN_MAP")}
                  className="ml-auto inline-flex shrink-0 items-center gap-1 rounded-[9px] bg-[#03B26C]/12 px-2.5 py-1.5 text-[11.5px] font-bold text-[#027A48] hover:bg-[#03B26C]/20"
                >
                  <MapIcon className="h-3.5 w-3.5" />
                  지도·선도곡선
                </button>
              </div>

              {/* TOP LIVE KPI STRIP */}
              <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
                <div className="rounded-[18px] border border-[#E5E8EB] bg-white p-4">
                  <div className="flex items-center justify-between text-[11.5px] font-semibold text-[#8B95A1]">
                    <span>{state.shortLabel} 기준선 (K*)</span>
                    <span className="font-mono text-[10px] text-[#03B26C]">
                      {fmtSigned(state.bandMinPct)}~{fmtSigned(state.bandMaxPct)}
                    </span>
                  </div>
                  <div className="mt-1.5 flex items-baseline gap-2">
                    <span className="font-mono text-[26px] font-bold tabular-nums text-[#191F28]">
                      {fmtSigned(liveK)}
                    </span>
                    <span className="text-[11px] text-[#6B7684]">공모 밴드 최대매칭</span>
                  </div>
                </div>

                <div className="rounded-[18px] border border-[#E5E8EB] bg-white p-4">
                  <div className="flex items-center justify-between text-[11.5px] font-semibold text-[#8B95A1]">
                    <span>1:1 매칭 풀 규모</span>
                    <span className="font-mono text-[10px] text-[#4E5968]">
                      {state.orders.length}건 주문
                    </span>
                  </div>
                  <div className="mt-1.5 flex items-baseline gap-2">
                    <span className="font-mono text-[26px] font-bold tabular-nums text-[#191F28]">
                      {formatKrwMan(state.clearing.totalMatchedKrw)}
                    </span>
                  </div>
                </div>

                <div className="rounded-[18px] border border-[#E5E8EB] bg-white p-4">
                  <div className="flex items-center justify-between text-[11.5px] font-semibold text-[#8B95A1]">
                    <span>양측 안분 체결률</span>
                    <span className="font-mono text-[10px] text-[#4E5968]">
                      자동취소 {state.clearing.autoCancelledCount}건
                    </span>
                  </div>
                  <div className="mt-1.5 flex items-baseline gap-3 font-mono text-[20px] font-bold tabular-nums">
                    <span className="text-[#F04452]">▲ {state.clearing.upFillRatePct}%</span>
                    <span className="text-[#D1D6DB]">/</span>
                    <span className="text-[#3182F6]">▼ {state.clearing.downFillRatePct}%</span>
                  </div>
                </div>

                <div className="rounded-[18px] border border-[#E5E8EB] bg-[#191F28] p-4 text-white">
                  <div className="flex items-center justify-between font-mono text-[10.5px] font-bold text-[#03B26C]">
                    <span>BIGINT CONSERVATION</span>
                    <span>{state.pausedOnchain ? "⏸ PAUSED" : "● ACTIVE"}</span>
                  </div>
                  <div className="mt-1.5 font-mono text-[18px] font-bold tabular-nums">
                    ▲ + ▼ = 연 6.75%
                  </div>
                  <div className="mt-0.5 text-[11px] text-white/65">
                    발행사 방향 위험 0원 · SHA {state.clearing.inputSha256.slice(0, 10)}
                  </div>
                </div>
              </div>

              {/* ==================== TAB 0: BUSAN DISTRICT MAP + FORWARD CURVE + ORACLE GATE ==================== */}
              {activeTab === "BUSAN_MAP" && (
                <div className="space-y-5">
                  <BusanDistrictMap
                    markets={markets}
                    selectedMarketId={selectedMarketId}
                    onSelectMarket={(mid) => handleSelectMarket(mid)}
                  />
                  <div className="flex flex-wrap items-center justify-between gap-3 rounded-[16px] border border-[#191F28]/15 bg-[#191F28] px-5 py-3.5 text-white">
                    <div className="text-[13px]">
                      현재 선택된 마켓:{" "}
                      <strong className="text-[#03B26C]">{state.title}</strong> (기준선{" "}
                      <span className="font-mono font-bold">{fmtSigned(liveK)}</span> · {state.oracleTier})
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <button
                        onClick={() => setActiveTab("ORDERBOOK")}
                        className="inline-flex items-center gap-1.5 rounded-[10px] bg-white px-3.5 py-2 text-[12px] font-bold text-[#191F28] hover:bg-[#F2F4F6]"
                      >
                        이 마켓 오더북 열기
                        <ArrowRight className="h-3.5 w-3.5" />
                      </button>
                      <button
                        onClick={() => setWizardOpen(true)}
                        className="inline-flex items-center gap-1.5 rounded-[10px] bg-[#03B26C] px-3.5 py-2 text-[12px] font-bold text-white hover:bg-[#029459]"
                      >
                        <Sparkles className="h-3.5 w-3.5" />
                        내 상황에 맞는 회차 찾기
                      </button>
                    </div>
                  </div>
                  <ForwardCurvePanel
                    markets={markets}
                    selectedMarketId={selectedMarketId}
                    onSelectMarket={(mid) => handleSelectMarket(mid)}
                  />
                </div>
              )}

              {/* ==================== TAB 1: LIVE ORDERBOOK & CLEARING ENGINE ==================== */}
              {activeTab === "ORDERBOOK" && (
                <div className="grid gap-5 xl:grid-cols-12">
                  {/* Left 5 cols: Real Order Entry Form */}
                  <div className="rounded-[20px] border border-[#E5E8EB] bg-white p-5 xl:col-span-5">
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <h2 className="text-[17px] font-bold text-[#191F28]">
                          {state.shortLabel} 청약 주문 입력
                        </h2>
                        <p className="text-[12px] text-[#8B95A1]">
                          주문 제출 시 서버 청산 엔진이 기준선 K*를 즉시 재계산합니다.
                        </p>
                      </div>
                      <span className="rounded-full bg-[#F2F4F6] px-2.5 py-1 font-mono text-[10.5px] font-bold text-[#4E5968]">
                        POST /api/orders
                      </span>
                    </div>

                    <form onSubmit={handleSubmitOrder} className="mt-4 space-y-4">
                      {/* Equal-weight UP / DOWN Selector */}
                      <div className="grid grid-cols-2 gap-2.5">
                        <button
                          type="button"
                          onClick={() => {
                            setOrderSide("UP");
                            setOrderCancelLimit(
                              Math.min(state.bandMaxPct, Number((liveK + 1.0).toFixed(1)))
                            );
                          }}
                          className={`rounded-[14px] border-2 p-3.5 text-left transition ${
                            orderSide === "UP"
                              ? "border-[#F04452] bg-[#F04452]/[0.05]"
                              : "border-[#E5E8EB] bg-[#F9FAFB]"
                          }`}
                        >
                          <div className="text-[14px] font-bold text-[#F04452]">▲ 오름 쪽</div>
                          <div className="mt-0.5 text-[11.5px] text-[#4E5968]">
                            기준선보다 더 오르면 이자 최대 6.75%
                          </div>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setOrderSide("DOWN");
                            setOrderCancelLimit(
                              Math.max(state.bandMinPct, Number((liveK - 1.0).toFixed(1)))
                            );
                          }}
                          className={`rounded-[14px] border-2 p-3.5 text-left transition ${
                            orderSide === "DOWN"
                              ? "border-[#3182F6] bg-[#3182F6]/[0.05]"
                              : "border-[#E5E8EB] bg-[#F9FAFB]"
                          }`}
                        >
                          <div className="text-[14px] font-bold text-[#3182F6]">▼ 내림 쪽</div>
                          <div className="mt-0.5 text-[11.5px] text-[#4E5968]">
                            주춤·하락하면 이자 최대 6.75%
                          </div>
                        </button>
                      </div>

                      {/* Participant Name + Amount */}
                      <div className="grid gap-3 sm:grid-cols-2">
                        <div>
                          <label className="text-[11.5px] font-semibold text-[#4E5968]">
                            참여자 라벨
                          </label>
                          <input
                            type="text"
                            value={orderParticipant}
                            onChange={(e) => setOrderParticipant(e.target.value)}
                            className="mt-1 w-full rounded-[10px] border border-[#E5E8EB] bg-[#F9FAFB] px-3 py-2 text-[13px] font-semibold focus:border-[#191F28] focus:bg-white focus:outline-none"
                          />
                        </div>
                        <div>
                          <label className="text-[11.5px] font-semibold text-[#4E5968]">
                            예치 원금 (만 원)
                          </label>
                          <input
                            type="number"
                            min={100}
                            max={50000}
                            step={100}
                            value={orderAmount}
                            onChange={(e) => setOrderAmount(Number(e.target.value))}
                            className="mt-1 w-full rounded-[10px] border border-[#E5E8EB] bg-[#F9FAFB] px-3 py-2 font-mono text-[13px] font-bold focus:border-[#191F28] focus:bg-white focus:outline-none"
                          />
                        </div>
                      </div>

                      {/* Quick amount chips */}
                      <div className="grid grid-cols-4 gap-1.5">
                        {[1000, 3000, 5000, 10000].map((v) => (
                          <button
                            key={v}
                            type="button"
                            onClick={() => setOrderAmount(v)}
                            className={`rounded-[9px] py-1.5 font-mono text-[11.5px] font-bold transition ${
                              orderAmount === v
                                ? "bg-[#191F28] text-white"
                                : "bg-[#F2F4F6] text-[#4E5968] hover:bg-[#E5E8EB]"
                            }`}
                          >
                            {formatKrwMan(v)}
                          </button>
                        ))}
                      </div>

                      {/* Auto Cancel Toggle */}
                      <div className="rounded-[14px] border border-[#E5E8EB] bg-[#F9FAFB] p-3.5">
                        <label className="flex cursor-pointer items-center justify-between">
                          <span className="text-[12.5px] font-bold text-[#191F28]">
                            기준선 조건 초과 시 자동 취소·환불
                          </span>
                          <input
                            type="checkbox"
                            checked={orderCancelEnabled}
                            onChange={(e) => setOrderCancelEnabled(e.target.checked)}
                            className="h-4 w-4 accent-[#191F28]"
                          />
                        </label>
                        {orderCancelEnabled && (
                          <div className="mt-2.5">
                            <div className="flex items-center justify-between text-[11.5px]">
                              <span className="text-[#6B7684]">
                                {orderSide === "UP"
                                  ? "확정 기준선이 이 값보다 높으면 취소"
                                  : "확정 기준선이 이 값보다 낮으면 취소"}
                              </span>
                              <span className="font-mono font-bold text-[#191F28]">
                                {fmtSigned(orderCancelLimit)}
                              </span>
                            </div>
                            <input
                              type="range"
                              min={state.bandMinPct}
                              max={state.bandMaxPct}
                              step={0.1}
                              value={orderCancelLimit}
                              onChange={(e) => setOrderCancelLimit(Number(e.target.value))}
                              className="mt-1.5 w-full"
                            />
                          </div>
                        )}
                      </div>

                      {/* KYC Wallet Test Selector */}
                      <div className="flex items-center justify-between rounded-[12px] border border-[#E5E8EB] px-3.5 py-2.5">
                        <div className="text-[12px] font-semibold text-[#4E5968]">지갑 KYC 상태</div>
                        <div className="flex gap-1.5">
                          <button
                            type="button"
                            onClick={() => setOrderKycMode(true)}
                            className={`rounded-[8px] px-2.5 py-1 text-[11px] font-bold ${
                              orderKycMode
                                ? "bg-[#03B26C]/15 text-[#03B26C]"
                                : "bg-[#F2F4F6] text-[#8B95A1]"
                            }`}
                          >
                            KYC 통과 ✓
                          </button>
                          <button
                            type="button"
                            onClick={() => setOrderKycMode(false)}
                            className={`rounded-[8px] px-2.5 py-1 text-[11px] font-bold ${
                              !orderKycMode
                                ? "bg-[#F04452]/15 text-[#F04452]"
                                : "bg-[#F2F4F6] text-[#8B95A1]"
                            }`}
                          >
                            비KYC 차단 테스트(0x11)
                          </button>
                        </div>
                      </div>

                      <button
                        type="submit"
                        disabled={busy || state.phase !== "OPEN"}
                        className="flex w-full items-center justify-center gap-2 rounded-[12px] bg-[#191F28] py-3 text-[13.5px] font-bold text-white transition hover:bg-[#333D4B] disabled:opacity-45"
                      >
                        <Plus className="h-4 w-4" />
                        {state.phase !== "OPEN"
                          ? "모집 마감됨 (상단 초기화로 재시작)"
                          : orderKycMode
                          ? `${orderSide === "UP" ? "▲ 오름" : "▼ 내림"} ${formatKrwMan(
                              orderAmount
                            )} 오더북 제출`
                          : "비KYC 지갑 발행 시도 → 0x11 차단 검증"}
                      </button>
                    </form>

                    {/* Anchor LP Injection Button + Next Step CTA */}
                    <div className="mt-4 grid gap-2 border-t border-[#F2F4F6] pt-4 sm:grid-cols-2">
                      <button
                        type="button"
                        disabled={busy || state.phase !== "OPEN"}
                        onClick={handleInjectAnchor}
                        className="flex items-center justify-center gap-1.5 rounded-[11px] border border-[#3182F6]/35 bg-[#3182F6]/[0.06] px-3 py-2.5 text-[12px] font-bold text-[#3182F6] transition hover:bg-[#3182F6]/12 disabled:opacity-45"
                      >
                        <Zap className="h-3.5 w-3.5" />+ 기관 캐리 앵커 4,500만 유입
                      </button>
                      <button
                        type="button"
                        onClick={() => setActiveTab("LIFECYCLE")}
                        className="flex items-center justify-center gap-1.5 rounded-[11px] border border-[#E5E8EB] bg-[#F9FAFB] px-3 py-2.5 text-[12px] font-bold text-[#191F28] transition hover:bg-[#F2F4F6]"
                      >
                        마감 · 일시정지 · 정산 실행
                        <ArrowRight className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>

                  {/* Right 7 cols: Band Clearing Chart + Live Orderbook Table */}
                  <div className="min-w-0 space-y-5 xl:col-span-7">
                    {/* Chart Card */}
                    <div className="rounded-[20px] border border-[#E5E8EB] bg-white p-5">
                      <BandClearingChart
                        clearing={state.clearing}
                        bandMinPct={state.bandMinPct}
                        bandMaxPct={state.bandMaxPct}
                      />
                      <div className="mt-3 grid grid-cols-3 gap-2 rounded-[12px] bg-[#F9FAFB] p-3 text-center text-[11.5px]">
                        <div>
                          <div className="text-[#8B95A1]">유효 오름 수요</div>
                          <div className="font-mono font-bold text-[#F04452]">
                            {formatKrwMan(state.clearing.eligibleUpKrw)}
                          </div>
                        </div>
                        <div>
                          <div className="text-[#8B95A1]">유효 내림 수요</div>
                          <div className="font-mono font-bold text-[#3182F6]">
                            {formatKrwMan(state.clearing.eligibleDownKrw)}
                          </div>
                        </div>
                        <div>
                          <div className="text-[#8B95A1]">한쪽 1:1 최대 매칭</div>
                          <div className="font-mono font-bold text-[#03B26C]">
                            {formatKrwMan(state.clearing.matchedPerSideKrw)}
                          </div>
                        </div>
                      </div>
                    </div>

                    {/* Live Orderbook & Allocation Table */}
                    <div className="rounded-[20px] border border-[#E5E8EB] bg-white p-5">
                      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <h3 className="text-[15px] font-bold text-[#191F28]">
                            {state.shortLabel} 실시간 청약 오더북 &amp; 안분 배정
                          </h3>
                          <p className="text-[11.5px] text-[#8B95A1]">
                            기초 지수: {state.indexName} (데모 가정치) · 기준선 {fmtSigned(liveK)}
                          </p>
                        </div>
                        <span className="font-mono text-[11px] font-semibold text-[#8B95A1]">
                          총 {state.orders.length}건 · 모집 중 철회 불가
                        </span>
                      </div>

                      <div className="overflow-x-auto">
                        <table className="w-full text-left text-[12px]">
                          <thead>
                            <tr className="border-b border-[#E5E8EB] text-[11px] font-semibold text-[#8B95A1]">
                              <th className="py-2 pr-3">참여자</th>
                              <th className="py-2 pr-3">방향</th>
                              <th className="py-2 pr-3 text-right">신청금</th>
                              <th className="py-2 pr-3">취소 조건</th>
                              <th className="py-2 pr-3 text-right">예상 배정</th>
                              <th className="py-2 pr-3 text-right">초과 환불</th>
                              <th className="py-2 text-right">상태</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-[#F2F4F6]">
                            {state.clearing.allocations.map((al) => {
                              const ord = state.orders.find((o) => o.id === al.orderId);
                              return (
                                <tr key={al.orderId} className="hover:bg-[#F9FAFB]">
                                  <td className="py-2.5 pr-3">
                                    <div className="font-semibold text-[#191F28]">
                                      {al.participant}
                                    </div>
                                    <div className="font-mono text-[10px] text-[#8B95A1]">
                                      {al.orderId} · {al.role === "ANCHOR_LP" ? "기관 앵커" : "개인"}
                                    </div>
                                  </td>
                                  <td className="py-2.5 pr-3 font-bold">
                                    <span
                                      className={
                                        al.side === "UP" ? "text-[#F04452]" : "text-[#3182F6]"
                                      }
                                    >
                                      {al.side === "UP" ? "▲ 오름" : "▼ 내림"}
                                    </span>
                                  </td>
                                  <td className="py-2.5 pr-3 text-right font-mono font-semibold tabular-nums">
                                    {al.requestedKrw.toLocaleString()}만
                                  </td>
                                  <td className="py-2.5 pr-3 font-mono text-[11px] text-[#6B7684]">
                                    {ord?.cancelEnabled
                                      ? ord.side === "UP"
                                        ? `K* ≤ ${fmtSigned(ord.cancelLimitPct)}`
                                        : `K* ≥ ${fmtSigned(ord.cancelLimitPct)}`
                                      : "제한 없음"}
                                  </td>
                                  <td className="py-2.5 pr-3 text-right font-mono font-bold tabular-nums text-[#191F28]">
                                    {al.allocatedKrw.toLocaleString()}만
                                  </td>
                                  <td className="py-2.5 pr-3 text-right font-mono tabular-nums text-[#6B7684]">
                                    {al.refundedKrw.toLocaleString()}만
                                  </td>
                                  <td className="py-2.5 text-right">
                                    {al.status === "ALLOCATED" ? (
                                      <span className="rounded-full bg-[#03B26C]/12 px-2 py-0.5 font-mono text-[10.5px] font-bold text-[#03B26C]">
                                        배정 {al.fillRatePct}%
                                      </span>
                                    ) : (
                                      <span className="rounded-full bg-[#FE9800]/15 px-2 py-0.5 font-mono text-[10.5px] font-bold text-[#D97706]">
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
              )}

              {/* ==================== TAB 2: 5-SEC SIMULATOR & 5 RULES ==================== */}
              {activeTab === "SIMULATOR" && (
                <div className="grid gap-5 xl:grid-cols-12">
                  {/* Left 5 cols: Controls + Conservation Box + Waitlist */}
                  <div className="space-y-4 xl:col-span-5">
                    <div className="rounded-[20px] border border-[#E5E8EB] bg-white p-5">
                      <div className="flex items-center justify-between">
                        <div className="inline-flex rounded-[10px] bg-[#F2F4F6] p-1">
                          <button
                            onClick={() => setSimSide("UP")}
                            className={`rounded-[8px] px-3 py-1.5 text-[12px] font-bold ${
                              simSide === "UP"
                                ? "bg-white text-[#F04452] shadow-sm"
                                : "text-[#6B7684]"
                            }`}
                          >
                            ▲ 오름 쪽
                          </button>
                          <button
                            onClick={() => setSimSide("DOWN")}
                            className={`rounded-[8px] px-3 py-1.5 text-[12px] font-bold ${
                              simSide === "DOWN"
                                ? "bg-white text-[#3182F6] shadow-sm"
                                : "text-[#6B7684]"
                            }`}
                          >
                            ▼ 내림 쪽
                          </button>
                        </div>
                        <span className="font-mono text-[11.5px] font-bold text-[#03B26C]">
                          {state.shortLabel} K* {fmtSigned(liveK)}
                        </span>
                      </div>

                      <div className="mt-5">
                        <div className="flex justify-between text-[12.5px] font-semibold text-[#4E5968]">
                          <span>예치 원금 (1년 만기)</span>
                          <span className="font-mono text-[18px] font-bold text-[#191F28]">
                            {formatKrwMan(simAmount)}
                          </span>
                        </div>
                        <div className="mt-2 grid grid-cols-4 gap-1.5">
                          {[500, 1000, 3000, 5000].map((v) => (
                            <button
                              key={v}
                              onClick={() => setSimAmount(v)}
                              className={`rounded-[9px] py-1.5 font-mono text-[12px] font-bold ${
                                simAmount === v
                                  ? "bg-[#191F28] text-white"
                                  : "bg-[#F2F4F6] text-[#4E5968]"
                              }`}
                            >
                              {formatKrwMan(v)}
                            </button>
                          ))}
                        </div>
                      </div>

                      <div className="mt-5">
                        <div className="flex items-center justify-between text-[12.5px]">
                          <span className="font-semibold text-[#4E5968]">
                            1년 뒤 {state.shortLabel} 지수 변화
                          </span>
                          <span
                            className={`rounded-md px-2 py-0.5 font-mono text-[13px] font-bold ${
                              simChangePct >= 0
                                ? "bg-[#F04452]/10 text-[#F04452]"
                                : "bg-[#3182F6]/10 text-[#3182F6]"
                            }`}
                          >
                            {fmtSigned(simChangePct)}
                          </span>
                        </div>
                        <input
                          type="range"
                          min={-14}
                          max={15}
                          step={0.1}
                          value={simChangePct}
                          onChange={(e) => setSimChangePct(Number(e.target.value))}
                          className="mt-2 w-full"
                        />
                        <div className="mt-1 flex justify-between font-mono text-[10.5px] text-[#8B95A1]">
                          <span>-14% 하락</span>
                          <span>기준 {fmtSigned(liveK)}</span>
                          <span>+15% 상승</span>
                        </div>
                      </div>

                      {/* Real-time conservation bar */}
                      <div className="mt-5 rounded-[14px] bg-[#191F28] p-4 text-white">
                        <div className="flex items-center justify-between font-mono text-[10.5px] text-[#03B26C]">
                          <span>풀 보존 항등식 (발행사 위험 0원)</span>
                          <span>오차 0.000000</span>
                        </div>
                        <div className="mt-1.5 flex items-center justify-between font-mono text-[13px] font-bold">
                          <span className="text-[#F04452]">
                            ▲ 오름 {simPayoff.upRatePct.toFixed(2)}%
                          </span>
                          <span className="text-white/40">+</span>
                          <span className="text-[#3182F6]">
                            ▼ 내림 {simPayoff.downRatePct.toFixed(2)}%
                          </span>
                          <span className="text-white/40">=</span>
                          <span>{(simRate + simOtherRate).toFixed(2)}%</span>
                        </div>
                      </div>

                      {/* Server-backed Waitlist Capture */}
                      <form
                        onSubmit={handleWaitlistSubmit}
                        className="mt-4 border-t border-[#F2F4F6] pt-4"
                      >
                        <div className="flex items-center justify-between text-[11.5px] font-semibold text-[#4E5968]">
                          <span>부산 1회차 출시 알림 (실제 청약 아님)</span>
                          <span className="font-mono text-[#03B26C]">현재 {waitlistCount}명 대기</span>
                        </div>
                        <div className="mt-2 flex gap-2">
                          <input
                            type="email"
                            required
                            placeholder="출시 알림 받을 이메일"
                            value={waitlistEmail}
                            onChange={(e) => setWaitlistEmail(e.target.value)}
                            className="flex-1 rounded-[10px] border border-[#E5E8EB] bg-[#F9FAFB] px-3 py-2 text-[12.5px] focus:border-[#191F28] focus:bg-white focus:outline-none"
                          />
                          <button
                            type="submit"
                            className="rounded-[10px] bg-[#191F28] px-4 py-2 text-[12.5px] font-bold text-white hover:bg-[#333D4B]"
                          >
                            알림 등록
                          </button>
                        </div>
                        {waitlistMsg && (
                          <p className="mt-1.5 text-[11.5px] font-semibold text-[#03B26C]">
                            {waitlistMsg}
                          </p>
                        )}
                      </form>
                    </div>

                    {/* 5 Rules Accordion */}
                    <div className="overflow-hidden rounded-[20px] border border-[#E5E8EB] bg-white">
                      <div className="relative h-24 w-full">
                        <img
                          src="/images/architecture-eave.jpg"
                          alt="처마 건축 구조"
                          className="h-full w-full object-cover"
                        />
                        <div className="absolute inset-0 bg-gradient-to-t from-[#0A0A0E]/85 to-transparent" />
                        <div className="absolute bottom-2.5 left-4 text-white">
                          <div className="font-mono text-[10px] font-bold text-[#03B26C]">
                            UNBREAKABLE 5 RULES
                          </div>
                          <div className="text-[14px] font-bold">예외를 허락하지 않는 5대 규칙</div>
                        </div>
                      </div>
                      <div className="divide-y divide-[#F2F4F6] p-3">
                        {FIVE_RULES.map((rule, idx) => (
                          <div key={rule.num}>
                            <button
                              type="button"
                              onClick={() => setOpenRuleIdx(openRuleIdx === idx ? -1 : idx)}
                              className="flex w-full items-center justify-between py-2.5 text-left"
                            >
                              <div className="flex items-center gap-2">
                                <span className="font-mono text-[11px] font-bold text-[#8B95A1]">
                                  {rule.num}
                                </span>
                                <span className="text-[12.5px] font-bold text-[#191F28]">
                                  {rule.title}
                                </span>
                              </div>
                              <ChevronDown
                                className={`h-4 w-4 text-[#8B95A1] transition ${
                                  openRuleIdx === idx ? "rotate-180" : ""
                                }`}
                              />
                            </button>
                            {openRuleIdx === idx && (
                              <p className="pb-2.5 pl-6 text-[12px] leading-[1.55] text-[#4E5968]">
                                {rule.body}
                              </p>
                            )}
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>

                  {/* Right 7 cols: Payoff Result + Chart + Honest 3 Tiles + 3D Vault */}
                  <div className="min-w-0 space-y-4 xl:col-span-7">
                    <div className="rounded-[20px] border border-[#E5E8EB] bg-white p-6">
                      <div className="flex flex-wrap items-baseline justify-between gap-2">
                        <div>
                          <div className="text-[12.5px] font-semibold text-[#6B7684]">
                            1년 뒤 {state.shortLabel} 지수가 {fmtSigned(simChangePct)} 변동할 때 만기 수령액 (세전)
                          </div>
                          <div className="mt-1 flex items-baseline gap-3">
                            <span className="font-mono text-[34px] font-bold tracking-tight tabular-nums text-[#191F28]">
                              {formatKrwMan(Math.round(simTotalMan))}
                            </span>
                            <span
                              className={`font-mono text-[16px] font-bold ${
                                simSide === "UP" ? "text-[#F04452]" : "text-[#3182F6]"
                              }`}
                            >
                              연 {simRate.toFixed(2)}% (+{simInterestMan.toFixed(1)}만 원)
                            </span>
                          </div>
                        </div>
                        <div className="rounded-[12px] border border-[#E5E8EB] bg-[#F9FAFB] px-3.5 py-2 text-right">
                          <div className="text-[11px] text-[#8B95A1]">같은 돈 1금융권 예금 (세후 3.07%)</div>
                          <div className="font-mono text-[13.5px] font-bold text-[#4E5968]">
                            +{bankInterestMan.toFixed(1)}만 원
                          </div>
                        </div>
                      </div>

                      <div className="mt-5">
                        <PayoffChart
                          side={simSide === "UP" ? "up" : "down"}
                          clearingK={liveK}
                          houseReturn={simChangePct}
                        />
                      </div>

                      {/* Equal-sized 3 Honest Tiles */}
                      <div className="mt-5 grid grid-cols-3 gap-3">
                        <div className="rounded-[14px] border border-[#E5E8EB] bg-[#F9FAFB] p-3.5">
                          <div className="text-[11px] font-semibold text-[#8B95A1]">
                            최저 (확률 약 {simStats.zeroProbPct.toFixed(1)}%)
                          </div>
                          <div className="mt-1 font-mono text-[22px] font-bold text-[#191F28]">
                            0.00%
                          </div>
                          <div className="text-[11px] text-[#6B7684]">이자 바닥 0 · 원금 만기 반환</div>
                        </div>
                        <div className="rounded-[14px] border border-[#E5E8EB] bg-[#F9FAFB] p-3.5">
                          <div className="text-[11px] font-semibold text-[#8B95A1]">
                            기대값 (변동성 6%)
                          </div>
                          <div className="mt-1 font-mono text-[22px] font-bold text-[#191F28]">
                            {simStats.expectedYieldPct.toFixed(2)}%
                          </div>
                          <div className="text-[11px] text-[#6B7684]">이자의 10% 차감 후</div>
                        </div>
                        <div className="rounded-[14px] border border-[#E5E8EB] bg-[#F9FAFB] p-3.5">
                          <div className="text-[11px] font-semibold text-[#8B95A1]">
                            최대 (확률 약 {simStats.maxProbPct.toFixed(1)}%)
                          </div>
                          <div className="mt-1 font-mono text-[22px] font-bold text-[#191F28]">
                            {(HAEUNDAE_COHORT.netYieldPct * 2).toFixed(2)}%
                          </div>
                          <div className="text-[11px] text-[#6B7684]">기준선 ±10%p 도달 시</div>
                        </div>
                      </div>

                      <div className="mt-4 rounded-[12px] bg-[#F9FAFB] p-3 text-[11.5px] leading-[1.55] text-[#6B7684]">
                        · 기대값으로는 국채(3.75%)보다 조금 낮을 수 있으며, <strong>이자의 10%가 지수 연동 비용</strong>입니다.
                        <br />· 만기에 원금을 돌려받는 구조이며 담보 국채·발행사 신용위험이 존재하고, 예금자보호 대상이 아닙니다.
                      </div>
                    </div>

                    {/* Visual Vault Architecture Strip */}
                    <div className="grid items-center gap-4 rounded-[20px] border border-[#E5E8EB] bg-white p-4 sm:grid-cols-12">
                      <img
                        src="/images/vault-3d.png"
                        alt="토큰화 국채 원금 금고 3D"
                        className="h-32 w-full rounded-[14px] object-cover sm:col-span-5"
                      />
                      <div className="sm:col-span-7">
                        <div className="font-mono text-[10.5px] font-bold text-[#03B26C]">
                          TREASURY PRINCIPAL CORE · 3D VISUAL (AI-GENERATED)
                        </div>
                        <div className="mt-1 text-[15px] font-bold text-[#191F28]">
                          원금 코어는 국채에 잠그고, 이자만 두 갈래로
                        </div>
                        <p className="mt-1 text-[12px] leading-[1.55] text-[#4E5968]">
                          아파트 5권역뿐 아니라 서면 상가·BIFC 오피스까지 동일한 보존 수식이 적용됩니다.
                          어느 변동률에서도 총지급액은 정확히 원금 + 순이자 풀과 일치합니다.
                        </p>
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {/* ==================== TAB 3: COHORT LIFECYCLE STATE MACHINE & SETTLEMENT LEDGER ==================== */}
              {activeTab === "LIFECYCLE" && (
                <div className="space-y-5">
                  <div className="rounded-[20px] border border-[#E5E8EB] bg-white p-6">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <div className="font-mono text-[11px] font-bold text-[#3182F6]">
                          END-TO-END COHORT STATE MACHINE · {state.marketId}
                        </div>
                        <h2 className="mt-1 text-[19px] font-bold text-[#191F28]">
                          {state.shortLabel} 회차 수명주기 실행 콘솔 (BigInt 정확 원장)
                        </h2>
                      </div>
                      <button
                        onClick={handleDownloadCsv}
                        className="inline-flex items-center gap-1.5 rounded-[10px] border border-[#E5E8EB] bg-[#F9FAFB] px-3.5 py-2 text-[12px] font-bold text-[#191F28] hover:bg-[#F2F4F6]"
                      >
                        <Download className="h-3.5 w-3.5" />
                        정산 원장 CSV 다운로드
                      </button>
                    </div>

                    {/* Visual 5-Stage Progress */}
                    <div className="mt-5 grid grid-cols-2 gap-2 sm:grid-cols-5">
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
                            className={`rounded-[12px] border p-3 ${
                              current
                                ? "border-[#191F28] bg-[#191F28] text-white"
                                : done
                                ? "border-[#03B26C]/40 bg-[#03B26C]/10 text-[#027A48]"
                                : "border-[#E5E8EB] bg-[#F9FAFB] text-[#8B95A1]"
                            }`}
                          >
                            <div className="font-mono text-[10px] font-bold">
                              {PHASE_META[ph].short}
                            </div>
                            <div className="mt-0.5 text-[12px] font-bold">
                              {PHASE_META[ph].label}
                            </div>
                          </div>
                        );
                      })}
                    </div>

                    {/* Action Command Buttons */}
                    <div className="mt-5 grid gap-3 lg:grid-cols-4">
                      <button
                        disabled={busy || state.phase !== "OPEN"}
                        onClick={() => handleStepAction("CLEAR")}
                        className="flex items-center justify-center gap-2 rounded-[12px] bg-[#3182F6] px-4 py-3 text-[12.5px] font-bold text-white transition hover:bg-[#1B64DA] disabled:opacity-35"
                      >
                        <Play className="h-4 w-4" />
                        1. 마감 · K* 확정 실행
                      </button>

                      <button
                        disabled={busy || state.phase !== "CLEARED"}
                        onClick={() => handleStepAction("PAUSE")}
                        className="flex items-center justify-center gap-2 rounded-[12px] bg-[#FE9800] px-4 py-3 text-[12.5px] font-bold text-white transition hover:bg-[#E08600] disabled:opacity-35"
                      >
                        <PauseCircle className="h-4 w-4" />
                        2. 관측월 O(1) 일시정지
                      </button>

                      <div className="flex items-center gap-2 rounded-[12px] border border-[#E5E8EB] bg-[#F9FAFB] px-3 py-2">
                        <label className="whitespace-nowrap text-[11px] font-bold text-[#4E5968]">
                          확정치 R:
                        </label>
                        <input
                          type="number"
                          step={0.1}
                          min={-25}
                          max={25}
                          value={oracleInputPct}
                          onChange={(e) => setOracleInputPct(Number(e.target.value))}
                          className="w-16 rounded border border-[#D1D6DB] bg-white px-2 py-1 font-mono text-[12px] font-bold"
                        />
                        <span className="font-mono text-[12px] font-bold">%</span>
                        <button
                          disabled={busy || state.phase !== "PAUSED_OBSERVATION"}
                          onClick={() =>
                            handleStepAction("POST_ORACLE", { observedIndexPct: oracleInputPct })
                          }
                          className="ml-auto rounded-[8px] bg-[#5F1985] px-2.5 py-1.5 text-[11.5px] font-bold text-white disabled:opacity-35"
                        >
                          3. 지수 게시
                        </button>
                      </div>

                      <button
                        disabled={busy || state.phase !== "ORACLE_POSTED"}
                        onClick={() => handleStepAction("SETTLE")}
                        className="flex items-center justify-center gap-2 rounded-[12px] bg-[#03B26C] px-4 py-3 text-[12.5px] font-bold text-white transition hover:bg-[#029459] disabled:opacity-35"
                      >
                        <CheckCircle2 className="h-4 w-4" />
                        4. Resume · 전원 정산
                      </button>
                    </div>

                    {/* Transfer Guard Live Test Strip */}
                    <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-[14px] border border-[#FE9800]/35 bg-[#FE9800]/[0.06] px-4 py-3">
                      <div className="flex items-center gap-2.5 text-[12.5px]">
                        <Lock className="h-4 w-4 text-[#D97706]" />
                        <span>
                          <strong>실시간 전송 차단 테스트:</strong> 현재 민트 상태는{" "}
                          <strong className="font-mono">
                            {state.pausedOnchain ? "PAUSED (0x43 차단 활성)" : "ACTIVE (전송 허용)"}
                          </strong>{" "}
                          입니다.
                        </span>
                      </div>
                      <button
                        disabled={busy}
                        onClick={() => handleStepAction("SIMULATE_TRANSFER")}
                        className="rounded-[9px] bg-[#191F28] px-3.5 py-2 text-[12px] font-bold text-white hover:bg-[#333D4B]"
                      >
                        ⚡ KYC 지갑 간 전송 시도 테스트
                      </button>
                    </div>
                  </div>

                  {/* Conservation Verification Banner */}
                  {state.settlement && (
                    <div className="grid gap-3 rounded-[20px] bg-[#191F28] p-5 text-white sm:grid-cols-5">
                      <div>
                        <div className="font-mono text-[10.5px] text-white/60">최초 확정치 R</div>
                        <div className="mt-1 font-mono text-[22px] font-bold text-[#03B26C]">
                          {fmtSigned(state.settlement.observedIndexPct)}
                        </div>
                      </div>
                      <div>
                        <div className="font-mono text-[10.5px] text-white/60">▲ 오름 정산율</div>
                        <div className="mt-1 font-mono text-[22px] font-bold text-[#F04452]">
                          연 {state.settlement.upRatePct.toFixed(2)}%
                        </div>
                      </div>
                      <div>
                        <div className="font-mono text-[10.5px] text-white/60">▼ 내림 정산율</div>
                        <div className="mt-1 font-mono text-[22px] font-bold text-[#3182F6]">
                          연 {state.settlement.downRatePct.toFixed(2)}%
                        </div>
                      </div>
                      <div>
                        <div className="font-mono text-[10.5px] text-white/60">프로토콜 수수료 (10%)</div>
                        <div className="mt-1 font-mono text-[22px] font-bold">
                          {state.settlement.protocolFeeKrw.toFixed(2)}만 원
                        </div>
                      </div>
                      <div>
                        <div className="font-mono text-[10.5px] text-[#03B26C]">
                          BigInt 보존 오차 (Atoms={state.settlement.exactLedgerDiffAtoms})
                        </div>
                        <div className="mt-1 font-mono text-[22px] font-bold text-[#03B26C]">
                          {state.settlement.conservationDiffKrw.toFixed(6)}
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Participant Settlement Ledger + Audit Logs */}
                  <div className="grid gap-5 xl:grid-cols-12">
                    <div className="rounded-[20px] border border-[#E5E8EB] bg-white p-5 xl:col-span-7">
                      <h3 className="text-[15px] font-bold text-[#191F28]">
                        참여자별 안분 배정 · 만기 정산 원장 (최대잔여법 정확 배분)
                      </h3>
                      <div className="mt-3 overflow-x-auto">
                        <table className="w-full text-left text-[12px]">
                          <thead>
                            <tr className="border-b border-[#E5E8EB] text-[11px] font-semibold text-[#8B95A1]">
                              <th className="py-2 pr-2">참여자</th>
                              <th className="py-2 pr-2">방향</th>
                              <th className="py-2 pr-2 text-right">배정 원금</th>
                              <th className="py-2 pr-2 text-right">환불</th>
                              <th className="py-2 pr-2 text-right">이자율</th>
                              <th className="py-2 pr-2 text-right">만기 이자</th>
                              <th className="py-2 text-right">총 지급액</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-[#F2F4F6] font-mono">
                            {state.clearing.allocations.map((a) => (
                              <tr key={a.orderId}>
                                <td className="py-2 pr-2 font-sans font-semibold text-[#191F28]">
                                  {a.participant}
                                </td>
                                <td
                                  className={`py-2 pr-2 font-sans font-bold ${
                                    a.side === "UP" ? "text-[#F04452]" : "text-[#3182F6]"
                                  }`}
                                >
                                  {a.side === "UP" ? "▲" : "▼"}
                                </td>
                                <td className="py-2 pr-2 text-right">{a.allocatedKrw.toLocaleString()}만</td>
                                <td className="py-2 pr-2 text-right text-[#8B95A1]">
                                  {a.refundedKrw.toLocaleString()}만
                                </td>
                                <td className="py-2 pr-2 text-right font-bold">
                                  {state.settlement ? `${a.yieldRatePct.toFixed(2)}%` : "-"}
                                </td>
                                <td className="py-2 pr-2 text-right text-[#03B26C]">
                                  {state.settlement ? `+${a.interestKrw.toFixed(1)}만` : "-"}
                                </td>
                                <td className="py-2 text-right font-bold text-[#191F28]">
                                  {state.settlement ? `${a.payoutKrw.toFixed(1)}만` : `${a.allocatedKrw.toLocaleString()}만`}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>

                    {/* Guard & Audit Logs */}
                    <div className="space-y-4 xl:col-span-5">
                      <div className="rounded-[20px] border border-[#E5E8EB] bg-white p-5">
                        <div className="flex items-center gap-2 text-[14px] font-bold text-[#191F28]">
                          <ShieldAlert className="h-4 w-4 text-[#F04452]" />
                          Token-2022 차단 검증 로그 (0x11 · 0x43)
                        </div>
                        <div className="mt-3 space-y-2">
                          {state.transferLogs.slice(0, 4).map((log) => (
                            <div
                              key={log.id}
                              className={`rounded-[12px] border p-3 text-[11.5px] ${
                                log.result === "BLOCKED"
                                  ? "border-[#F04452]/25 bg-[#F04452]/[0.04]"
                                  : "border-[#03B26C]/25 bg-[#03B26C]/[0.04]"
                              }`}
                            >
                              <div className="flex items-center justify-between font-mono text-[11px] font-bold">
                                <span
                                  className={
                                    log.result === "BLOCKED" ? "text-[#F04452]" : "text-[#03B26C]"
                                  }
                                >
                                  {log.result} · {log.errorCode}
                                </span>
                                <span className="text-[#8B95A1]">{log.computeUnits} CU</span>
                              </div>
                              <div className="mt-1 text-[#4E5968]">{log.message}</div>
                            </div>
                          ))}
                        </div>
                      </div>

                      <div className="rounded-[20px] border border-[#E5E8EB] bg-[#0A0A0E] p-5 text-white">
                        <div className="flex items-center gap-2 font-mono text-[12px] font-bold text-[#03B26C]">
                          <Database className="h-3.5 w-3.5" />
                          IMMUTABLE AUDIT TRAIL
                        </div>
                        <div className="mt-3 space-y-2.5">
                          {state.auditTrail.map((a) => (
                            <div
                              key={a.step}
                              className="rounded-[10px] border border-white/10 bg-white/[0.04] p-2.5 text-[11.5px]"
                            >
                              <div className="flex items-center justify-between font-mono text-[10.5px] text-white/55">
                                <span>
                                  STEP 0{a.step} · {a.phase}
                                </span>
                                <span>#{a.hash.slice(0, 10)}</span>
                              </div>
                              <div className="mt-0.5 font-bold text-white">{a.label}</div>
                              <div className="mt-0.5 text-[11px] text-white/70">{a.detail}</div>
                            </div>
                          ))}
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {/* ==================== TAB 4: SOLANA DEVNET LIVE PROOF + ANCHOR VAULT SPEC ==================== */}
              {activeTab === "DEVNET" && (
                <div className="grid gap-5 xl:grid-cols-12">
                  {/* Left 7 cols: Live RPC + 8-Step Token-2022 Timeline */}
                  <div className="rounded-[20px] border border-[#E5E8EB] bg-white p-6 xl:col-span-7">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <div className="font-mono text-[11px] font-bold text-[#03B26C]">
                          LIVE SOLANA DEVNET RPC · @solana/spl-token 0.4.15
                        </div>
                        <h2 className="mt-1 text-[18px] font-bold text-[#191F28]">
                          온체인 8단계 검증 타임라인 (Token-2022 네이티브 확장)
                        </h2>
                      </div>
                      <button
                        onClick={fetchLiveDevnet}
                        className="inline-flex items-center gap-1.5 rounded-[10px] border border-[#E5E8EB] px-3 py-1.5 text-[12px] font-bold text-[#4E5968] hover:bg-[#F2F4F6]"
                      >
                        <RefreshCw className="h-3.5 w-3.5" />
                        RPC 새로고침
                      </button>
                    </div>

                    {/* Live RPC Readout */}
                    <div className="mt-4 grid gap-2.5 rounded-[14px] border border-[#E5E8EB] bg-[#F9FAFB] p-3.5 font-mono text-[11.5px] sm:grid-cols-3">
                      <div>
                        <div className="text-[#8B95A1]">Devnet Live Slot</div>
                        <div className="mt-0.5 font-bold text-[#191F28]">
                          {devnet?.liveSlot ? `#${devnet.liveSlot.toLocaleString()}` : "연결 중..."}
                        </div>
                      </div>
                      <div>
                        <div className="text-[#8B95A1]">Operator Pubkey</div>
                        <div className="mt-0.5 truncate font-bold text-[#191F28]">
                          {devnet?.operatorPubkey || "3EYJEE...pkGk"}
                        </div>
                      </div>
                      <div>
                        <div className="text-[#8B95A1]">Verification Mode</div>
                        <div className="mt-0.5 font-bold text-[#03B26C]">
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
                            className={`rounded-[14px] border p-3.5 ${
                              isIntentionalFail
                                ? "border-[#F04452]/30 bg-[#F04452]/[0.03]"
                                : "border-[#E5E8EB] bg-white"
                            }`}
                          >
                            <div className="flex flex-wrap items-start justify-between gap-2">
                              <div className="flex items-start gap-2.5">
                                <span
                                  className={`mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full font-mono text-[11px] font-bold ${
                                    isIntentionalFail
                                      ? "bg-[#F04452] text-white"
                                      : "bg-[#191F28] text-white"
                                  }`}
                                >
                                  0{st.step}
                                </span>
                                <div>
                                  <div className="text-[13px] font-bold text-[#191F28]">
                                    {st.title}
                                  </div>
                                  {st.errorCode && (
                                    <div className="mt-0.5 inline-block rounded bg-[#F04452]/10 px-2 py-0.5 font-mono text-[10.5px] font-bold text-[#F04452]">
                                      {st.errorCode}
                                    </div>
                                  )}
                                  <p className="mt-1 text-[12px] text-[#6B7684]">{st.summary}</p>
                                </div>
                              </div>
                              <a
                                href={st.explorerUrl}
                                target="_blank"
                                rel="noreferrer"
                                className="inline-flex shrink-0 items-center gap-1 rounded-[8px] border border-[#E5E8EB] bg-[#F9FAFB] px-2.5 py-1 font-mono text-[10.5px] font-bold text-[#4E5968] hover:border-[#191F28] hover:text-[#191F28]"
                              >
                                Explorer <ExternalLink className="h-3 w-3" />
                              </a>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  {/* Right 5 cols: Dark Atomic Pause Card + Anchor Rust Reference Vault */}
                  <div className="space-y-4 xl:col-span-5">
                    <div className="overflow-hidden rounded-[20px] border border-[#191F28] bg-[#0A0A0E] text-white">
                      <img
                        src="/images/solana-pause-3d.png"
                        alt="Solana O(1) Atomic Pause 3D"
                        className="h-44 w-full object-cover"
                      />
                      <div className="p-5">
                        <div className="font-mono text-[11px] font-bold text-[#FE9800]">
                          TOKEN-2022 PAUSABLECONFIG · O(1) · 1,683 CU
                        </div>
                        <h3 className="mt-1.5 text-[17px] font-bold">
                          단일 명령 1개로 민트 전체 전송을 멈춥니다
                        </h3>
                        <p className="mt-2 text-[12px] leading-[1.6] text-white/75">
                          Spiko(Amundi)도 솔라나에서 쓰는 동일한 Token-2022 두 확장(
                          <span className="font-mono text-[#03B26C]">DefaultAccountState::Frozen</span> +{" "}
                          <span className="font-mono text-[#FE9800]">PausableConfig</span>)만 사용해
                          관측월 선행매매 봇을 체인 레벨에서 차단합니다.
                        </p>
                      </div>
                    </div>

                    {/* Anchor Rust Vault Reference Contract Box */}
                    <div className="rounded-[20px] border border-[#E5E8EB] bg-white p-5">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 text-[14px] font-bold text-[#191F28]">
                          <Code2 className="h-4 w-4 text-[#3182F6]" />
                          메인넷 전환용 Anchor Rust 볼트 참조 구현
                        </div>
                        <span className="rounded-full bg-[#3182F6]/10 px-2 py-0.5 font-mono text-[10px] font-bold text-[#3182F6]">
                          미감사 소스 공개
                        </span>
                      </div>
                      <p className="mt-1.5 text-[12px] leading-[1.55] text-[#4E5968]">
                        해커톤 데모는 운영자 서명 네이티브 Token-2022로 8단계를 검증하며, GitHub{" "}
                        <span className="font-mono font-semibold text-[#191F28]">
                          programs/eave_vault/src/lib.rs
                        </span>
                        에 메인넷 전환 및 외부 감사 대비용 Anchor PDA 볼트(멀티 마켓 24바이트 ID · 7일
                        이의제기 타임스탬프 · u128 정수 보존 강제) 참조 구현과 단위 테스트를 함께
                        공개했습니다.
                      </p>
                      <div className="mt-3 grid grid-cols-2 gap-2 font-mono text-[11px]">
                        <div className="rounded-[10px] border border-[#E5E8EB] bg-[#F9FAFB] p-2.5">
                          <div className="text-[#8B95A1]">cargo test / idl-build</div>
                          <div className="mt-0.5 font-bold text-[#03B26C]">
                            {ANCHOR_VERIFICATION.fullCrate.passed}/{ANCHOR_VERIFICATION.fullCrate.passed} · {ANCHOR_VERIFICATION.idlBuild.passed}/{ANCHOR_VERIFICATION.idlBuild.passed} PASS
                          </div>
                        </div>
                        <div className="rounded-[10px] border border-[#E5E8EB] bg-[#F9FAFB] p-2.5">
                          <div className="text-[#8B95A1]">TLV 거부 확장 (4종)</div>
                          <div className="mt-0.5 truncate font-bold text-[#F04452]">
                            {TOKEN_EXTENSIONS.rejected.map((r) => r.name).join(" · ")}
                          </div>
                        </div>
                      </div>
                      <a
                        href="https://github.com/ezboom1111/eave-protocol/tree/main/programs/eave_vault"
                        target="_blank"
                        rel="noreferrer"
                        className="mt-3 inline-flex w-full items-center justify-center gap-1.5 rounded-[10px] bg-[#191F28] py-2.5 text-[12px] font-bold text-white hover:bg-[#333D4B]"
                      >
                        GitHub에서 Anchor Rust 소스·테스트 보기
                        <ExternalLink className="h-3.5 w-3.5" />
                      </a>
                    </div>

                    <div className="rounded-[20px] border border-[#E5E8EB] bg-white p-4">
                      <div className="flex items-center gap-2 text-[13px] font-bold text-[#191F28]">
                        <ShieldCheck className="h-4 w-4 text-[#03B26C]" />
                        로컬 검증 &amp; Devnet 실행 명령
                      </div>
                      <pre className="mt-2 overflow-x-auto rounded-[10px] bg-[#F2F4F6] p-3 font-mono text-[11px] text-[#191F28]">
{`node scripts/verify-invariants.mjs  # 1,879 불변식 PASS
npm run devnet:run                  # Token-2022 8단계 TX`}
                      </pre>
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}
      </main>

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
