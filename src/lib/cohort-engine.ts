import crypto from "crypto";
import { HAEUNDAE_COHORT } from "./eave-math";
import {
  BUSAN_MARKETS,
  DEFAULT_MARKET_ID,
  EAVE_INVARIANTS,
  TENORS,
  createInitialOrdersForMarket,
  evaluateOracleSafetyGate,
  formatSignedPct,
  getMarketConfig,
  getMarketOracleGateInput,
  type AssetCategory,
  type BusanMarket,
  type MarketId,
  type OracleGateVerdict,
  type OracleTier,
  type Tenor,
} from "./busan-markets";

export type { AssetCategory, MarketId, OracleTier, Tenor } from "./busan-markets";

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
  bandMinPct: number;
  bandMaxPct: number;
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
  upRatePct: number; // 표시용 2자리 (내림 = 2×순이자율 − 오름 으로 보정해 합이 정확히 맞음)
  downRatePct: number;
  upRateExactPct: number; // 정밀값 (소수 6자리)
  downRateExactPct: number;
  rateSumPct: number; // 항상 2 × netYieldPct
  totalPrincipalKrw: number;
  grossTreasuryInterestKrw: number;
  protocolFeeKrw: number;
  netInterestPoolKrw: number;
  totalUpPayoutKrw: number;
  totalDownPayoutKrw: number;
  conservationDiffKrw: number; // 아래 세 오차 중 최댓값 (만 원)
  poolConservationDiffKrw: number; // 원 단위 표시 원장 기준
  orderLevelConservationDiffKrw: number; // 주문별 지급 합계 기준
  exactLedgerDiffAtoms: string; // 정수 원장(BigInt) 기준, 항상 "0"
  roundingResidualKrw: number; // 원 단위 반올림 잔차 (최대 1원 = 0.0001만 원)
  grossYieldPct: number;
  feeShareOfYield: number;
  netYieldPct: number;
  settlementBandPct: number;
  oracleSnapshotHash: string;
}

export interface CohortForwardPoint {
  tenor: Tenor;
  baselinePct: number;
  matchedVolumeKrw: number;
  source: "LIVE_CLEARING" | "INDICATIVE_SEED";
}

export interface CohortState {
  cohortId: string;
  marketId: MarketId;
  assetCategory: AssetCategory;
  districtLabel: string;
  zoneLabel: string;
  shortLabel: string;
  oracleTier: OracleTier;
  quarterlySampleCount: number;
  oracleGate: { verdict: OracleGateVerdict; tier: OracleTier | null; summary: string };
  forwardCurve: CohortForwardPoint[];
  seedBaselinePct: number;
  isDemoData: true;
  dataDisclosure: string;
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

// ---------------------------------------------------------------------------
// 경제 변수 (기본값 = V4.1 불변식). 스트레스 테스트에서만 덮어쓴다.
// ---------------------------------------------------------------------------

export interface CohortEconomics {
  grossYieldPct: number;
  feeShareOfYield: number;
  settlementBandPct: number;
}

export interface EngineOptions {
  cohortId?: string;
  economics?: Partial<CohortEconomics>;
}

function resolveEconomics(override?: Partial<CohortEconomics>): CohortEconomics {
  return {
    grossYieldPct: override?.grossYieldPct ?? EAVE_INVARIANTS.grossYieldPct,
    feeShareOfYield: override?.feeShareOfYield ?? EAVE_INVARIANTS.feeShareOfYield,
    settlementBandPct: override?.settlementBandPct ?? EAVE_INVARIANTS.settlementBandPct,
  };
}

// ---------------------------------------------------------------------------
// 정수 원장 (온체인 u128 산술과 같은 방식)
// 금액은 1원 단위 BigInt, 비율은 ppm / bps / bp 정수로 바꿔 계산해 부동소수 오차를 없앤다.
// ---------------------------------------------------------------------------

const WON_PER_MAN = 10_000;

function manToWon(man: number): bigint {
  return BigInt(Math.round(man * WON_PER_MAN));
}

function wonToMan(won: bigint): number {
  return Number(won) / WON_PER_MAN;
}

function pctToBp(pct: number): bigint {
  return BigInt(Math.round(pct * 100));
}

function divRoundHalfUp(numerator: bigint, denominator: bigint): bigint {
  if (denominator <= 0n) throw new Error("divRoundHalfUp: denominator must be positive");
  if (numerator >= 0n) return (numerator * 2n + denominator) / (denominator * 2n);
  return -((-numerator * 2n + denominator) / (denominator * 2n));
}

function absBig(v: bigint): bigint {
  return v < 0n ? -v : v;
}

interface ScaledEconomics {
  grossPpm: bigint; // 3.75% → 37,500 (원금 대비 백만분율)
  feeBps: bigint; // 10% → 1,000 (이자 대비 만분율)
  bandBp: bigint; // 10.0%p → 1,000 (지수 변동률 bp)
  netNumer: bigint; // grossPpm × (10,000 − feeBps): 순이자율 × 10^10
}

function scaleEconomics(econ: CohortEconomics): ScaledEconomics {
  const grossPpm = BigInt(Math.round(econ.grossYieldPct * 10_000));
  const feeBps = BigInt(Math.round(econ.feeShareOfYield * 10_000));
  const bandBp = BigInt(Math.round(econ.settlementBandPct * 100));
  if (grossPpm < 0n) throw new Error("grossYieldPct must be >= 0");
  if (feeBps < 0n || feeBps > 10_000n) throw new Error("feeShareOfYield must be within [0, 1]");
  if (bandBp <= 0n) throw new Error("settlementBandPct must be > 0");
  return { grossPpm, feeBps, bandBp, netNumer: grossPpm * (10_000n - feeBps) };
}

export interface PoolLedger {
  matchedPerSideWon: bigint;
  deltaBp: bigint; // clip(R − K*, −밴드, +밴드) in bp
  upRateExactPct: number;
  downRateExactPct: number;
  upRatePct: number;
  downRatePct: number;
  netYieldPct: number;
  principalWon: bigint;
  grossWon: bigint;
  feeWon: bigint;
  netWon: bigint;
  upInterestWon: bigint;
  downInterestWon: bigint;
  exactDiffAtoms: bigint; // (원금 + 오름이자 + 내림이자 + 수수료) − (원금 + 총이자), 정확한 유리수 원장
  roundingResidualKrw: number;
}

// 1 atom = 1원 / F,  F = 10^6 (ppm) × 10^4 (bps) × bandBp  → 모든 항이 정수가 된다.
export function computePoolLedger(
  matchedPerSideKrw: number,
  observedIndexPct: number,
  clearingKPct: number,
  economics?: Partial<CohortEconomics>
): PoolLedger {
  const econ = resolveEconomics(economics);
  const s = scaleEconomics(econ);
  const m = manToWon(matchedPerSideKrw);
  const f = 1_000_000n * 10_000n * s.bandBp;

  const rawDelta = pctToBp(observedIndexPct) - pctToBp(clearingKPct);
  const d = rawDelta > s.bandBp ? s.bandBp : rawDelta < -s.bandBp ? -s.bandBp : rawDelta;

  const principalAtoms = 2n * m * f;
  const grossAtoms = 2n * m * s.grossPpm * 10_000n * s.bandBp;
  const feeAtoms = 2n * m * s.grossPpm * s.feeBps * s.bandBp;
  const upAtoms = m * s.netNumer * (s.bandBp + d);
  const downAtoms = m * s.netNumer * (s.bandBp - d);
  const exactDiffAtoms = principalAtoms + upAtoms + downAtoms + feeAtoms - (principalAtoms + grossAtoms);

  const grossWon = divRoundHalfUp(grossAtoms, f);
  const feeWon = divRoundHalfUp(feeAtoms, f);
  const netWon = grossWon - feeWon;
  let upInterestWon = divRoundHalfUp(upAtoms, f);
  if (upInterestWon > netWon) upInterestWon = netWon;
  if (upInterestWon < 0n) upInterestWon = 0n;
  const downInterestWon = netWon - upInterestWon;
  const residualAtoms = downInterestWon * f - downAtoms;

  // 이율(%) = netNumer × (band ± d) / (10^8 × band)
  const rateDen = 100_000_000 * Number(s.bandBp);
  const upRateExactPct = Number((Number(s.netNumer * (s.bandBp + d)) / rateDen).toFixed(6));
  const downRateExactPct = Number((Number(s.netNumer * (s.bandBp - d)) / rateDen).toFixed(6));
  const netYieldPct = Number((Number(s.netNumer) / 100_000_000).toFixed(6));
  const upRatePct = Number(upRateExactPct.toFixed(2));
  const downRatePct = Number((2 * netYieldPct - upRatePct).toFixed(2));

  return {
    matchedPerSideWon: m,
    deltaBp: d,
    upRateExactPct,
    downRateExactPct,
    upRatePct,
    downRatePct,
    netYieldPct,
    principalWon: 2n * m,
    grossWon,
    feeWon,
    netWon,
    upInterestWon,
    downInterestWon,
    exactDiffAtoms,
    roundingResidualKrw: Number((Number(residualAtoms) / Number(f) / WON_PER_MAN).toFixed(8)),
  };
}

// 최대 잔여 배분: 합계가 정확히 total 이 되도록 정수 몫을 나눈다 (동률은 입력 순서 우선).
function largestRemainder(weights: bigint[], total: bigint): bigint[] {
  const sumW = weights.reduce((a, b) => a + b, 0n);
  if (sumW === 0n || total <= 0n) return weights.map(() => 0n);
  const base = weights.map((w) => (w * total) / sumW);
  const order = weights
    .map((w, i) => ({ i, r: (w * total) % sumW }))
    .sort((a, b) => (a.r === b.r ? a.i - b.i : a.r > b.r ? -1 : 1));
  let left = total - base.reduce((a, b) => a + b, 0n);
  for (let k = 0; left > 0n; k++, left--) {
    base[order[k % order.length].i] += 1n;
  }
  return base;
}

// ---------------------------------------------------------------------------
// 초기 오더북 (V4.1 호환: HAEUNDAE-1Y 7건)
// ---------------------------------------------------------------------------

export function createInitialOrders(): CohortOrder[] {
  return createInitialOrdersForMarket(DEFAULT_MARKET_ID);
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
  observedIndexPct: number | null = null,
  options: EngineOptions = {}
): ClearingSnapshot {
  const minTenths = Math.round(bandMinPct * 10);
  const maxTenths = Math.round(bandMaxPct * 10);
  if (!(maxTenths > minTenths)) {
    throw new Error(`invalid band: ${bandMinPct} ~ ${bandMaxPct}`);
  }
  const bandScan: ClearingSnapshot["bandScan"] = [];
  const centerK = (minTenths + maxTenths) / 20;

  let bestK = minTenths / 10;
  let bestMatched = -1;
  let bestDistToCenter = Number.POSITIVE_INFINITY;

  // 0.1%p 단위로 마켓 밴드 [bandMin, bandMax] 전체를 정수 눈금으로 스캔
  // -> 1:1 매칭 금액 최대화 K* 탐색 (동률 시 밴드 중앙 우선, 그다음 낮은 K)
  for (let t = minTenths; t <= maxTenths; t++) {
    const k = t / 10 + 0; // +0: 음의 영 제거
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
    if (
      matched > bestMatched + 1e-6 ||
      (Math.abs(matched - bestMatched) <= 1e-6 && dist < bestDistToCenter - 1e-9)
    ) {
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

  // 안분 배정: 원 단위 최대 잔여 배분으로 쪽별 배정 합계 = 매칭액 (정확히)
  const matchedWon = manToWon(matchedPerSideKrw);
  const eligibleIdx: Record<Side, number[]> = { UP: [], DOWN: [] };
  orders.forEach((o, i) => {
    if (isOrderEligibleAtK(o, bestK)) eligibleIdx[o.side].push(i);
  });
  const allocatedWon = new Map<number, bigint>();
  for (const side of ["UP", "DOWN"] as const) {
    const idx = eligibleIdx[side];
    const parts = largestRemainder(
      idx.map((i) => manToWon(orders[i].amountKrw)),
      matchedWon
    );
    idx.forEach((i, j) => allocatedWon.set(i, parts[j]));
  }

  // 정산 이자: 쪽별 이자 풀을 배정액 비례로 원 단위 배분
  const ledger =
    observedIndexPct !== null
      ? computePoolLedger(matchedPerSideKrw, observedIndexPct, bestK, options.economics)
      : null;
  const interestWon = new Map<number, bigint>();
  if (ledger) {
    for (const side of ["UP", "DOWN"] as const) {
      const idx = eligibleIdx[side];
      const pool = side === "UP" ? ledger.upInterestWon : ledger.downInterestWon;
      const parts = largestRemainder(
        idx.map((i) => allocatedWon.get(i) ?? 0n),
        pool
      );
      idx.forEach((i, j) => interestWon.set(i, parts[j]));
    }
  }

  const allocations: OrderAllocation[] = orders.map((o, i) => {
    const base = {
      orderId: o.id,
      participant: o.participant,
      walletOrAccount: o.walletOrAccount,
      role: o.role,
      side: o.side,
      requestedKrw: o.amountKrw,
    };
    if (!o.kycVerified || !isOrderEligibleAtK(o, bestK)) {
      return {
        ...base,
        status: o.kycVerified ? "AUTO_CANCELLED" : "KYC_BLOCKED",
        allocatedKrw: 0,
        refundedKrw: o.amountKrw,
        fillRatePct: 0,
        yieldRatePct: 0,
        interestKrw: 0,
        payoutKrw: 0,
      };
    }

    const ratio = o.side === "UP" ? upFillRatio : downFillRatio;
    const alloc = allocatedWon.get(i) ?? 0n;
    const interest = interestWon.get(i) ?? 0n;
    const yieldRatePct = ledger ? (o.side === "UP" ? ledger.upRatePct : ledger.downRatePct) : 0;

    return {
      ...base,
      status: "ALLOCATED",
      allocatedKrw: wonToMan(alloc),
      refundedKrw: wonToMan(manToWon(o.amountKrw) - alloc),
      fillRatePct: Number((ratio * 100).toFixed(1)),
      yieldRatePct,
      interestKrw: ledger ? wonToMan(interest) : 0,
      payoutKrw: wonToMan(alloc + interest),
    };
  });

  const digestSource = JSON.stringify({
    cohortId: options.cohortId ?? HAEUNDAE_COHORT.cohortId,
    clearingKPct: bestK,
    matchedPerSideKrw,
    orders: orders.map((o) => [o.id, o.side, o.amountKrw, o.cancelEnabled, o.cancelLimitPct]),
  });
  const inputSha256 = crypto.createHash("sha256").update(digestSource).digest("hex").slice(0, 24);

  return {
    clearingKPct: bestK,
    bandMinPct: minTenths / 10 + 0,
    bandMaxPct: maxTenths / 10 + 0,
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
  observedIndexPct: number,
  options: EngineOptions = {}
): SettlementSummary {
  const econ = resolveEconomics(options.economics);
  const ledger = computePoolLedger(
    clearing.matchedPerSideKrw,
    observedIndexPct,
    clearing.clearingKPct,
    econ
  );
  const m = ledger.matchedPerSideWon;

  // 표시 원장(원 단위): (원금 + 오름이자 + 내림이자 + 수수료) − (원금 + 총이자)
  const poolDiffWon =
    ledger.principalWon + ledger.upInterestWon + ledger.downInterestWon + ledger.feeWon -
    (ledger.principalWon + ledger.grossWon);

  // 주문별 원장: 배정액을 다시 읽어 같은 규칙으로 이자를 배분한 뒤 전원 지급 합계를 검산
  let orderPayoutWon = 0n;
  let orderPrincipalWon = 0n;
  for (const side of ["UP", "DOWN"] as const) {
    const allocs = clearing.allocations.filter((a) => a.status === "ALLOCATED" && a.side === side);
    const weights = allocs.map((a) => manToWon(a.allocatedKrw));
    const pool = side === "UP" ? ledger.upInterestWon : ledger.downInterestWon;
    const parts = largestRemainder(weights, pool);
    weights.forEach((w, j) => {
      orderPrincipalWon += w;
      orderPayoutWon += w + parts[j];
    });
  }
  const orderDiffWon = orderPayoutWon + ledger.feeWon - (orderPrincipalWon + ledger.grossWon);
  const principalMismatchWon = orderPrincipalWon - ledger.principalWon;

  const f = 1_000_000n * 10_000n * BigInt(Math.round(econ.settlementBandPct * 100));
  const exactDiffWonCeil = absBig(ledger.exactDiffAtoms) === 0n ? 0n : absBig(ledger.exactDiffAtoms) / f + 1n;
  const worstWon = [absBig(poolDiffWon), absBig(orderDiffWon), absBig(principalMismatchWon), exactDiffWonCeil].reduce(
    (a, b) => (a > b ? a : b),
    0n
  );

  const cohortId = options.cohortId ?? HAEUNDAE_COHORT.cohortId;
  const oracleSnapshotHash = crypto
    .createHash("sha256")
    .update(`FIRST_CONFIRMED_PRINT|${cohortId}|${observedIndexPct.toFixed(2)}%|${clearing.inputSha256}`)
    .digest("hex")
    .slice(0, 24);

  return {
    observedIndexPct,
    upRatePct: ledger.upRatePct,
    downRatePct: ledger.downRatePct,
    upRateExactPct: ledger.upRateExactPct,
    downRateExactPct: ledger.downRateExactPct,
    rateSumPct: Number((ledger.upRateExactPct + ledger.downRateExactPct).toFixed(6)),
    totalPrincipalKrw: wonToMan(ledger.principalWon),
    grossTreasuryInterestKrw: wonToMan(ledger.grossWon),
    protocolFeeKrw: wonToMan(ledger.feeWon),
    netInterestPoolKrw: wonToMan(ledger.netWon),
    totalUpPayoutKrw: wonToMan(m + ledger.upInterestWon),
    totalDownPayoutKrw: wonToMan(m + ledger.downInterestWon),
    conservationDiffKrw: wonToMan(worstWon),
    poolConservationDiffKrw: wonToMan(absBig(poolDiffWon)),
    orderLevelConservationDiffKrw: wonToMan(absBig(orderDiffWon) + absBig(principalMismatchWon)),
    exactLedgerDiffAtoms: ledger.exactDiffAtoms.toString(),
    roundingResidualKrw: ledger.roundingResidualKrw,
    grossYieldPct: econ.grossYieldPct,
    feeShareOfYield: econ.feeShareOfYield,
    netYieldPct: ledger.netYieldPct,
    settlementBandPct: econ.settlementBandPct,
    oracleSnapshotHash,
  };
}

// 1Y 는 실시간 청산 K*, 6M·2Y 는 데모 시드에 1Y 재가격(K* − 시드 기준선)만큼 평행 이동한 참고 호가
export function buildForwardCurve(market: BusanMarket, clearing: ClearingSnapshot): CohortForwardPoint[] {
  const shift = clearing.clearingKPct - market.seedBaselinePct;
  return TENORS.map((tenor) => {
    const seed = market.forwardCurveSeed.find((p) => p.tenor === tenor);
    if (!seed) throw new Error(`forward curve seed missing: ${market.marketId} ${tenor}`);
    if (tenor === "1Y") {
      return {
        tenor,
        baselinePct: clearing.clearingKPct,
        matchedVolumeKrw: clearing.totalMatchedKrw,
        source: "LIVE_CLEARING" as const,
      };
    }
    return {
      tenor,
      baselinePct: Number((seed.baselinePct + shift).toFixed(1)) + 0,
      matchedVolumeKrw: seed.matchedVolumeKrw,
      source: "INDICATIVE_SEED" as const,
    };
  });
}

export function buildCohortState(
  orders: CohortOrder[],
  phase: CohortPhase = "OPEN",
  observedIndexPct: number | null = null,
  transferLogs: TransferAttemptLog[] = [],
  auditTrail?: CohortState["auditTrail"],
  marketId: MarketId = DEFAULT_MARKET_ID
): CohortState {
  const market = getMarketConfig(marketId);
  const options: EngineOptions = { cohortId: market.cohortId };
  const effectiveObserved =
    phase === "ORACLE_POSTED" || phase === "SETTLED" ? observedIndexPct ?? market.demoObservedPct : null;
  const clearing = computeElasticClearing(
    orders,
    market.bandMinPct,
    market.bandMaxPct,
    effectiveObserved,
    options
  );
  const settlement =
    effectiveObserved !== null ? computeSettlementSummary(clearing, effectiveObserved, options) : null;
  const gate = evaluateOracleSafetyGate(getMarketOracleGateInput(market));

  const defaultAudit: CohortState["auditTrail"] = auditTrail ?? [
    {
      step: 1,
      phase: "OPEN",
      timestamp: "2026-12-08 09:00:00",
      label: `회차 개설 · 기준선 밴드 ${formatSignedPct(market.bandMinPct)} ~ ${formatSignedPct(market.bandMaxPct)} 공시`,
      detail: "Token-2022 DefaultAccountState::Frozen + PausableConfig 민트 활성화",
      hash: clearing.inputSha256,
    },
  ];

  return {
    cohortId: market.cohortId,
    marketId: market.marketId,
    assetCategory: market.assetCategory,
    districtLabel: market.districtLabel,
    zoneLabel: market.zoneLabel,
    shortLabel: market.shortLabel,
    oracleTier: market.oracleTier,
    quarterlySampleCount: market.quarterlySampleCount,
    oracleGate: { verdict: gate.verdict, tier: gate.tier, summary: gate.summary },
    forwardCurve: buildForwardCurve(market, clearing),
    seedBaselinePct: market.seedBaselinePct,
    isDemoData: true,
    dataDisclosure: market.dataDisclosure,
    title: market.title,
    indexName: market.indexName,
    phase,
    bandMinPct: market.bandMinPct,
    bandMaxPct: market.bandMaxPct,
    settlementBandPct: market.settlementBandPct,
    grossYieldPct: market.grossYieldPct,
    feeShareOfYield: market.feeShareOfYield,
    netYieldPct: market.netYieldPct,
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

// ---------------------------------------------------------------------------
// 서버 상태: 마켓별로 독립 보관 (Node 런타임 유지 + 클라이언트 로컬 상태 백업과 동기화)
// ---------------------------------------------------------------------------

const MARKET_STORE_VERSION = 2;

interface MarketStore {
  version: number;
  states: Partial<Record<MarketId, CohortState>>;
}

const globalStore = globalThis as unknown as {
  __eaveMarketStore?: MarketStore;
  __eaveWaitlist?: Array<{ email: string; side: Side; amountKrw: number; createdAt: string }>;
};

function marketStore(): MarketStore {
  if (!globalStore.__eaveMarketStore || globalStore.__eaveMarketStore.version !== MARKET_STORE_VERSION) {
    globalStore.__eaveMarketStore = { version: MARKET_STORE_VERSION, states: {} };
  }
  return globalStore.__eaveMarketStore;
}

function initialGuardLogs(): TransferAttemptLog[] {
  return [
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
  ];
}

export function createFreshMarketState(marketId: MarketId = DEFAULT_MARKET_ID): CohortState {
  return buildCohortState(
    createInitialOrdersForMarket(marketId),
    "OPEN",
    null,
    initialGuardLogs(),
    undefined,
    marketId
  );
}

export function getServerCohortState(marketId: MarketId = DEFAULT_MARKET_ID): CohortState {
  const store = marketStore();
  const existing = store.states[marketId];
  if (existing) return existing;
  const fresh = createFreshMarketState(marketId);
  store.states[marketId] = fresh;
  return fresh;
}

export function setServerCohortState(next: CohortState, marketId?: MarketId): CohortState {
  const key = marketId ?? next.marketId ?? DEFAULT_MARKET_ID;
  if (next.marketId && next.marketId !== key) {
    throw new Error(`marketId mismatch: state=${next.marketId}, target=${key}`);
  }
  marketStore().states[key] = next;
  return next;
}

export function resetServerCohortState(marketId: MarketId = DEFAULT_MARKET_ID): CohortState {
  delete marketStore().states[marketId];
  return getServerCohortState(marketId);
}

export interface MarketSummary {
  marketId: MarketId;
  cohortId: string;
  title: string;
  shortLabel: string;
  districtLabel: string;
  zoneLabel: string;
  assetCategory: AssetCategory;
  oracleTier: OracleTier;
  indexName: string;
  quarterlySampleCount: number;
  oracleGate: CohortState["oracleGate"];
  phase: CohortPhase;
  bandMinPct: number;
  bandMaxPct: number;
  seedBaselinePct: number;
  clearingKPct: number;
  matchedPerSideKrw: number;
  totalMatchedKrw: number;
  upFillRatePct: number;
  downFillRatePct: number;
  orderCount: number;
  autoCancelledCount: number;
  observedIndexPct: number | null;
  settlement: Pick<
    SettlementSummary,
    "upRatePct" | "downRatePct" | "rateSumPct" | "conservationDiffKrw" | "protocolFeeKrw"
  > | null;
  forwardCurve: CohortForwardPoint[];
  invariants: {
    grossYieldPct: number;
    feeShareOfYield: number;
    netYieldPct: number;
    settlementBandPct: number;
  };
  isDemoData: true;
  dataDisclosure: string;
  updatedAt: string;
}

export function summarizeMarketState(state: CohortState): MarketSummary {
  return {
    marketId: state.marketId,
    cohortId: state.cohortId,
    title: state.title,
    shortLabel: state.shortLabel,
    districtLabel: state.districtLabel,
    zoneLabel: state.zoneLabel,
    assetCategory: state.assetCategory,
    oracleTier: state.oracleTier,
    indexName: state.indexName,
    quarterlySampleCount: state.quarterlySampleCount,
    oracleGate: state.oracleGate,
    phase: state.phase,
    bandMinPct: state.bandMinPct,
    bandMaxPct: state.bandMaxPct,
    seedBaselinePct: state.seedBaselinePct,
    clearingKPct: state.clearing.clearingKPct,
    matchedPerSideKrw: state.clearing.matchedPerSideKrw,
    totalMatchedKrw: state.clearing.totalMatchedKrw,
    upFillRatePct: state.clearing.upFillRatePct,
    downFillRatePct: state.clearing.downFillRatePct,
    orderCount: state.orders.length,
    autoCancelledCount: state.clearing.autoCancelledCount,
    observedIndexPct: state.observedIndexPct,
    settlement: state.settlement
      ? {
          upRatePct: state.settlement.upRatePct,
          downRatePct: state.settlement.downRatePct,
          rateSumPct: state.settlement.rateSumPct,
          conservationDiffKrw: state.settlement.conservationDiffKrw,
          protocolFeeKrw: state.settlement.protocolFeeKrw,
        }
      : null,
    forwardCurve: state.forwardCurve,
    invariants: {
      grossYieldPct: state.grossYieldPct,
      feeShareOfYield: state.feeShareOfYield,
      netYieldPct: state.netYieldPct,
      settlementBandPct: state.settlementBandPct,
    },
    isDemoData: true,
    dataDisclosure: state.dataDisclosure,
    updatedAt: state.updatedAt,
  };
}

export function getAllMarketSummaries(): MarketSummary[] {
  return BUSAN_MARKETS.map((m) => summarizeMarketState(getServerCohortState(m.marketId)));
}

export interface BusanForwardCurve {
  benchmarkMarketId: MarketId;
  benchmark: CohortForwardPoint[];
  residentialWeighted: Array<{ tenor: Tenor; baselinePct: number; matchedVolumeKrw: number }>;
  commercialWeighted: Array<{ tenor: Tenor; baselinePct: number; matchedVolumeKrw: number }>;
  matrix: Array<{
    marketId: MarketId;
    shortLabel: string;
    assetCategory: AssetCategory;
    points: CohortForwardPoint[];
  }>;
  note: string;
}

function weightedCurve(summaries: MarketSummary[]) {
  return TENORS.map((tenor) => {
    let volume = 0;
    let weighted = 0;
    for (const s of summaries) {
      const p = s.forwardCurve.find((x) => x.tenor === tenor);
      if (!p) continue;
      volume += p.matchedVolumeKrw;
      weighted += p.baselinePct * p.matchedVolumeKrw;
    }
    return {
      tenor,
      baselinePct: volume > 0 ? Number((weighted / volume).toFixed(2)) + 0 : 0,
      matchedVolumeKrw: volume,
    };
  });
}

export function buildBusanForwardCurve(summaries: MarketSummary[] = getAllMarketSummaries()): BusanForwardCurve {
  const benchmarkMarketId: MarketId = "BUSAN-ALL-1Y";
  const benchmark = summaries.find((s) => s.marketId === benchmarkMarketId)?.forwardCurve ?? [];
  return {
    benchmarkMarketId,
    benchmark,
    residentialWeighted: weightedCurve(summaries.filter((s) => s.assetCategory === "RESIDENTIAL")),
    commercialWeighted: weightedCurve(summaries.filter((s) => s.assetCategory !== "RESIDENTIAL")),
    matrix: summaries.map((s) => ({
      marketId: s.marketId,
      shortLabel: s.shortLabel,
      assetCategory: s.assetCategory,
      points: s.forwardCurve,
    })),
    note: "1Y = 실시간 청산 K*, 6M·2Y = 데모 시드에 1Y 재가격만큼 평행 이동한 참고 호가. 거래대금 가중 평균. 모든 수치는 데모 가정치.",
  };
}

export function getWaitlistStore() {
  if (!globalStore.__eaveWaitlist) {
    globalStore.__eaveWaitlist = [];
  }
  return globalStore.__eaveWaitlist;
}
