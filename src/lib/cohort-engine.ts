import crypto from "crypto";
import { HAEUNDAE_COHORT, computePayoff } from "./eave-math";

export type Side = "UP" | "DOWN";

export type CohortPhase =
  | "OPEN"
  | "CLEARED"
  | "PAUSED_OBSERVATION"
  | "ORACLE_POSTED"
  | "SETTLED";

export interface CohortOrder {
  id: string;
  participant: string;
  walletOrAccount: string;
  role: "RETAIL" | "ANCHOR_LP";
  kycVerified: boolean;
  side: Side;
  amountKrw: number; // 원금 (만 원 단위, 예: 3000 = 3,000만 원)
  cancelEnabled: boolean;
  cancelLimitPct: number; // UP: K* > limit 이면 취소, DOWN: K* < limit 이면 취소
  createdAt: string;
  txRef: string;
}

export interface OrderAllocation {
  orderId: string;
  participant: string;
  walletOrAccount: string;
  role: "RETAIL" | "ANCHOR_LP";
  side: Side;
  requestedKrw: number;
  status: "ALLOCATED" | "AUTO_CANCELLED" | "KYC_BLOCKED";
  allocatedKrw: number;
  refundedKrw: number;
  fillRatePct: number;
  // 정산 시 채워짐
  yieldRatePct: number;
  interestKrw: number;
  payoutKrw: number;
}

export interface ClearingSnapshot {
  clearingKPct: number;
  eligibleUpKrw: number;
  eligibleDownKrw: number;
  matchedPerSideKrw: number;
  totalMatchedKrw: number;
  upFillRatePct: number;
  downFillRatePct: number;
  autoCancelledCount: number;
  autoCancelledKrw: number;
  bandScan: Array<{
    kPct: number;
    upDemandKrw: number;
    downDemandKrw: number;
    matchedPerSideKrw: number;
  }>;
  allocations: OrderAllocation[];
  inputSha256: string;
}

export interface TransferAttemptLog {
  id: string;
  timestamp: string;
  action: "MINT_NON_KYC" | "TRANSFER_WHILE_PAUSED" | "TRANSFER_KYC_OPEN";
  from: string;
  to: string;
  amount: number;
  result: "BLOCKED" | "ALLOWED";
  errorCode: string;
  message: string;
  computeUnits: number;
}

export interface SettlementSummary {
  observedIndexPct: number;
  upRatePct: number;
  downRatePct: number;
  totalPrincipalKrw: number;
  grossTreasuryInterestKrw: number;
  protocolFeeKrw: number;
  netInterestPoolKrw: number;
  totalUpPayoutKrw: number;
  totalDownPayoutKrw: number;
  conservationDiffKrw: number;
  oracleSnapshotHash: string;
}

export interface CohortState {
  cohortId: string;
  title: string;
  indexName: string;
  phase: CohortPhase;
  bandMinPct: number;
  bandMaxPct: number;
  settlementBandPct: number;
  grossYieldPct: number;
  feeShareOfYield: number;
  netYieldPct: number;
  pausedOnchain: boolean;
  observedIndexPct: number | null;
  orders: CohortOrder[];
  clearing: ClearingSnapshot;
  settlement: SettlementSummary | null;
  transferLogs: TransferAttemptLog[];
  auditTrail: Array<{
    step: number;
    phase: CohortPhase;
    timestamp: string;
    label: string;
    detail: string;
    hash: string;
  }>;
  updatedAt: string;
}

export function createInitialOrders(): CohortOrder[] {
  return [
    {
      id: "ORD-101",
      participant: "해운대 신혼 청약대기 #1",
      walletOrAccount: "CRfc...j7Pr (KYC ✓)",
      role: "RETAIL",
      kycVerified: true,
      side: "UP",
      amountKrw: 3000,
      cancelEnabled: true,
      cancelLimitPct: 3.5,
      createdAt: "2026-12-08 10:12",
      txRef: "memo:commit:101",
    },
    {
      id: "ORD-102",
      participant: "센텀 전세갱신 준비 #2",
      walletOrAccount: "8xKm...92Aq (KYC ✓)",
      role: "RETAIL",
      kycVerified: true,
      side: "UP",
      amountKrw: 4500,
      cancelEnabled: true,
      cancelLimitPct: 3.0,
      createdAt: "2026-12-08 11:05",
      txRef: "memo:commit:102",
    },
    {
      id: "ORD-103",
      participant: "마린시티 매수대기 #3",
      walletOrAccount: "5vRt...44Lp (KYC ✓)",
      role: "RETAIL",
      kycVerified: true,
      side: "UP",
      amountKrw: 5000,
      cancelEnabled: true,
      cancelLimitPct: 2.5,
      createdAt: "2026-12-08 12:30",
      txRef: "memo:commit:103",
    },
    {
      id: "ORD-104",
      participant: "광안리 실거주 적립 #4",
      walletOrAccount: "9pLw...18Zx (KYC ✓)",
      role: "RETAIL",
      kycVerified: true,
      side: "UP",
      amountKrw: 2500,
      cancelEnabled: false,
      cancelLimitPct: 4.0,
      createdAt: "2026-12-08 13:15",
      txRef: "memo:commit:104",
    },
    {
      id: "ORD-201",
      participant: "해운대 1주택 보유자 #5",
      walletOrAccount: "2GQJ...p7q (KYC ✓)",
      role: "RETAIL",
      kycVerified: true,
      side: "DOWN",
      amountKrw: 3500,
      cancelEnabled: true,
      cancelLimitPct: 1.0,
      createdAt: "2026-12-08 10:48",
      txRef: "memo:commit:201",
    },
    {
      id: "ORD-202",
      participant: "금리 보수적 저축자 #6",
      walletOrAccount: "7nQs...61Vm (KYC ✓)",
      role: "RETAIL",
      kycVerified: true,
      side: "DOWN",
      amountKrw: 2500,
      cancelEnabled: true,
      cancelLimitPct: 1.5,
      createdAt: "2026-12-08 12:02",
      txRef: "memo:commit:202",
    },
    {
      id: "ORD-203",
      participant: "글로벌 캐리 앵커 LP #1",
      walletOrAccount: "Anch...88Lp (KYC ✓)",
      role: "ANCHOR_LP",
      kycVerified: true,
      side: "DOWN",
      amountKrw: 4500,
      cancelEnabled: true,
      cancelLimitPct: 2.3,
      createdAt: "2026-12-08 14:20",
      txRef: "memo:commit:203",
    },
  ];
}

function isOrderEligibleAtK(order: CohortOrder, kPct: number): boolean {
  if (!order.kycVerified) return false;
  if (!order.cancelEnabled) return true;
  if (order.side === "UP") {
    return kPct <= order.cancelLimitPct + 1e-9;
  }
  return kPct >= order.cancelLimitPct - 1e-9;
}

export function computeElasticClearing(
  orders: CohortOrder[],
  bandMinPct = 0.0,
  bandMaxPct = 4.0,
  observedIndexPct: number | null = null
): ClearingSnapshot {
  const bandScan: ClearingSnapshot["bandScan"] = [];
  const centerK = (bandMinPct + bandMaxPct) / 2;

  let bestK = centerK;
  let bestMatched = -1;
  let bestDistToCenter = Number.POSITIVE_INFINITY;

  // 0.1%p 단위로 공모주 밴드 전체 스캔 -> 1:1 매칭 금액 최대화 K* 탐색 (동률 시 밴드 중앙 우선)
  const steps = Math.round((bandMaxPct - bandMinPct) * 10);
  for (let i = 0; i <= steps; i++) {
    const k = Number((bandMinPct + i * 0.1).toFixed(1));
    let upDemand = 0;
    let downDemand = 0;
    for (const o of orders) {
      if (!isOrderEligibleAtK(o, k)) continue;
      if (o.side === "UP") upDemand += o.amountKrw;
      else downDemand += o.amountKrw;
    }
    const matched = Math.min(upDemand, downDemand);
    bandScan.push({
      kPct: k,
      upDemandKrw: upDemand,
      downDemandKrw: downDemand,
      matchedPerSideKrw: matched,
    });

    const dist = Math.abs(k - centerK);
    if (matched > bestMatched + 1e-6 || (Math.abs(matched - bestMatched) <= 1e-6 && dist < bestDistToCenter)) {
      bestMatched = matched;
      bestK = k;
      bestDistToCenter = dist;
    }
  }

  let eligibleUpKrw = 0;
  let eligibleDownKrw = 0;
  let autoCancelledCount = 0;
  let autoCancelledKrw = 0;

  for (const o of orders) {
    if (!o.kycVerified) continue;
    if (isOrderEligibleAtK(o, bestK)) {
      if (o.side === "UP") eligibleUpKrw += o.amountKrw;
      else eligibleDownKrw += o.amountKrw;
    } else {
      autoCancelledCount += 1;
      autoCancelledKrw += o.amountKrw;
    }
  }

  const matchedPerSideKrw = Math.min(eligibleUpKrw, eligibleDownKrw);
  const upFillRatio = eligibleUpKrw > 0 ? matchedPerSideKrw / eligibleUpKrw : 0;
  const downFillRatio = eligibleDownKrw > 0 ? matchedPerSideKrw / eligibleDownKrw : 0;

  const payoff = observedIndexPct !== null ? computePayoff(observedIndexPct, bestK) : null;

  const allocations: OrderAllocation[] = orders.map((o) => {
    if (!o.kycVerified) {
      return {
        orderId: o.id,
        participant: o.participant,
        walletOrAccount: o.walletOrAccount,
        role: o.role,
        side: o.side,
        requestedKrw: o.amountKrw,
        status: "KYC_BLOCKED",
        allocatedKrw: 0,
        refundedKrw: o.amountKrw,
        fillRatePct: 0,
        yieldRatePct: 0,
        interestKrw: 0,
        payoutKrw: 0,
      };
    }

    if (!isOrderEligibleAtK(o, bestK)) {
      return {
        orderId: o.id,
        participant: o.participant,
        walletOrAccount: o.walletOrAccount,
        role: o.role,
        side: o.side,
        requestedKrw: o.amountKrw,
        status: "AUTO_CANCELLED",
        allocatedKrw: 0,
        refundedKrw: o.amountKrw,
        fillRatePct: 0,
        yieldRatePct: 0,
        interestKrw: 0,
        payoutKrw: 0,
      };
    }

    const ratio = o.side === "UP" ? upFillRatio : downFillRatio;
    const allocatedKrw = Number((o.amountKrw * ratio).toFixed(2));
    const refundedKrw = Number((o.amountKrw - allocatedKrw).toFixed(2));
    const yieldRatePct = payoff
      ? o.side === "UP"
        ? payoff.upRatePct
        : payoff.downRatePct
      : 0;
    const interestKrw = payoff ? Number(((allocatedKrw * yieldRatePct) / 100).toFixed(4)) : 0;
    const payoutKrw = payoff ? Number((allocatedKrw + interestKrw).toFixed(4)) : allocatedKrw;

    return {
      orderId: o.id,
      participant: o.participant,
      walletOrAccount: o.walletOrAccount,
      role: o.role,
      side: o.side,
      requestedKrw: o.amountKrw,
      status: "ALLOCATED",
      allocatedKrw,
      refundedKrw,
      fillRatePct: Number((ratio * 100).toFixed(1)),
      yieldRatePct: Number(yieldRatePct.toFixed(2)),
      interestKrw,
      payoutKrw,
    };
  });

  const digestSource = JSON.stringify({
    cohortId: HAEUNDAE_COHORT.cohortId,
    clearingKPct: bestK,
    matchedPerSideKrw,
    orders: orders.map((o) => [o.id, o.side, o.amountKrw, o.cancelEnabled, o.cancelLimitPct]),
  });
  const inputSha256 = crypto.createHash("sha256").update(digestSource).digest("hex").slice(0, 24);

  return {
    clearingKPct: bestK,
    eligibleUpKrw,
    eligibleDownKrw,
    matchedPerSideKrw,
    totalMatchedKrw: matchedPerSideKrw * 2,
    upFillRatePct: Number((upFillRatio * 100).toFixed(1)),
    downFillRatePct: Number((downFillRatio * 100).toFixed(1)),
    autoCancelledCount,
    autoCancelledKrw,
    bandScan,
    allocations,
    inputSha256,
  };
}

export function computeSettlementSummary(
  clearing: ClearingSnapshot,
  observedIndexPct: number
): SettlementSummary {
  const payoff = computePayoff(observedIndexPct, clearing.clearingKPct);
  const totalPrincipalKrw = clearing.totalMatchedKrw;
  const grossTreasuryInterestKrw = Number(
    ((totalPrincipalKrw * HAEUNDAE_COHORT.grossYieldPct) / 100).toFixed(4)
  );
  const protocolFeeKrw = Number(
    (grossTreasuryInterestKrw * HAEUNDAE_COHORT.feeShareOfYield).toFixed(4)
  );
  const netInterestPoolKrw = Number((grossTreasuryInterestKrw - protocolFeeKrw).toFixed(4));

  const totalUpPayoutKrw = Number(
    (clearing.matchedPerSideKrw * (1 + payoff.upRatePct / 100)).toFixed(4)
  );
  const totalDownPayoutKrw = Number(
    (clearing.matchedPerSideKrw * (1 + payoff.downRatePct / 100)).toFixed(4)
  );
  const conservationDiffKrw = Number(
    Math.abs(
      totalUpPayoutKrw + totalDownPayoutKrw + protocolFeeKrw - (totalPrincipalKrw + grossTreasuryInterestKrw)
    ).toFixed(6)
  );

  const oracleSnapshotHash = crypto
    .createHash("sha256")
    .update(`FIRST_CONFIRMED_PRINT|${HAEUNDAE_COHORT.cohortId}|${observedIndexPct.toFixed(2)}%|${clearing.inputSha256}`)
    .digest("hex")
    .slice(0, 24);

  return {
    observedIndexPct,
    upRatePct: Number(payoff.upRatePct.toFixed(2)),
    downRatePct: Number(payoff.downRatePct.toFixed(2)),
    totalPrincipalKrw,
    grossTreasuryInterestKrw,
    protocolFeeKrw,
    netInterestPoolKrw,
    totalUpPayoutKrw,
    totalDownPayoutKrw,
    conservationDiffKrw,
    oracleSnapshotHash,
  };
}

export function buildCohortState(
  orders: CohortOrder[],
  phase: CohortPhase = "OPEN",
  observedIndexPct: number | null = null,
  transferLogs: TransferAttemptLog[] = [],
  auditTrail?: CohortState["auditTrail"]
): CohortState {
  const effectiveObserved = phase === "ORACLE_POSTED" || phase === "SETTLED" ? observedIndexPct ?? 5.1 : null;
  const clearing = computeElasticClearing(
    orders,
    HAEUNDAE_COHORT.bandMinPct,
    HAEUNDAE_COHORT.bandMaxPct,
    effectiveObserved
  );
  const settlement =
    effectiveObserved !== null ? computeSettlementSummary(clearing, effectiveObserved) : null;

  const defaultAudit: CohortState["auditTrail"] = auditTrail ?? [
    {
      step: 1,
      phase: "OPEN",
      timestamp: "2026-12-08 09:00:00",
      label: "회차 개설 · 기준선 밴드 +0.0% ~ +4.0% 공시",
      detail: "Token-2022 DefaultAccountState::Frozen + PausableConfig 민트 활성화",
      hash: clearing.inputSha256,
    },
  ];

  return {
    cohortId: HAEUNDAE_COHORT.cohortId,
    title: "부산 해운대구 아파트 1년 회차",
    indexName: "한국부동산원 공동주택 실거래가격지수 (최초 확정 공표치)",
    phase,
    bandMinPct: HAEUNDAE_COHORT.bandMinPct,
    bandMaxPct: HAEUNDAE_COHORT.bandMaxPct,
    settlementBandPct: HAEUNDAE_COHORT.settlementBandPct,
    grossYieldPct: HAEUNDAE_COHORT.grossYieldPct,
    feeShareOfYield: HAEUNDAE_COHORT.feeShareOfYield,
    netYieldPct: HAEUNDAE_COHORT.netYieldPct,
    pausedOnchain: phase === "PAUSED_OBSERVATION" || phase === "ORACLE_POSTED",
    observedIndexPct: effectiveObserved,
    orders,
    clearing,
    settlement,
    transferLogs,
    auditTrail: defaultAudit,
    updatedAt: new Date().toISOString(),
  };
}

// 싱글턴 서버 상태 (Node 런타임 유지 + 클라이언트 로컬 상태 백업과 동기화)
const globalStore = globalThis as unknown as {
  __eaveCohortState?: CohortState;
  __eaveWaitlist?: Array<{ email: string; side: Side; amountKrw: number; createdAt: string }>;
};

export function getServerCohortState(): CohortState {
  if (!globalStore.__eaveCohortState) {
    globalStore.__eaveCohortState = buildCohortState(createInitialOrders(), "OPEN", null, [
      {
        id: "TX-GUARD-01",
        timestamp: "2026-12-08 09:04:12",
        action: "MINT_NON_KYC",
        from: "Operator Mint",
        to: "BRB8...FiH3 (비KYC 지갑)",
        amount: 1000,
        result: "BLOCKED",
        errorCode: "0x11 Account is frozen",
        message: "DefaultAccountState::Frozen 규칙으로 미인증 지갑 발행 체인 차단",
        computeUnits: 1412,
      },
    ]);
  }
  return globalStore.__eaveCohortState;
}

export function setServerCohortState(next: CohortState): CohortState {
  globalStore.__eaveCohortState = next;
  return next;
}

export function resetServerCohortState(): CohortState {
  globalStore.__eaveCohortState = undefined;
  return getServerCohortState();
}

export function getWaitlistStore() {
  if (!globalStore.__eaveWaitlist) {
    globalStore.__eaveWaitlist = [];
  }
  return globalStore.__eaveWaitlist;
}
