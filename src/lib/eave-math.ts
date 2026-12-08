export type Side = "up" | "down";

export interface PoolConfig {
  cityName: string;
  cohortId: string;
  grossTreasuryRate: number; // 3.75%
  protocolFeeShare: number; // 10% of yield
  netRate: number; // 3.375%
  settlementBand: number; // ±10.0%
  kMin: number; // 0.0%
  kMax: number; // +4.0%
  kExpected: number; // +2.0%
  bankAfterTaxRate: number; // 3.07%
}

export const HAEUNDAE_COHORT = {
  cityName: "부산 해운대구 아파트",
  cohortId: "HAEUNDAE-2027-Q1",
  grossTreasuryRate: 3.75,
  protocolFeeShare: 0.1,
  netRate: 3.375,
  settlementBand: 10.0,
  kMin: 0.0,
  kMax: 4.0,
  kExpected: 2.0,
  bankAfterTaxRate: 3.07,
  // Workspace engine aliases
  grossYieldPct: 3.75,
  feeShareOfYield: 0.1,
  netYieldPct: 3.375,
  settlementBandPct: 10.0,
  bandMinPct: 0.0,
  bandMaxPct: 4.0,
};

export function clip(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

export function calcMaturityRate(
  side: Side,
  houseReturnPct: number,
  clearingKPct: number,
  netRatePct = HAEUNDAE_COHORT.netRate,
  bandPct = HAEUNDAE_COHORT.settlementBand
): number {
  const t = clip((houseReturnPct - clearingKPct) / bandPct, -1, 1);
  return side === "up" ? netRatePct * (1 + t) : netRatePct * (1 - t);
}

export interface ClearingScenario {
  id: string;
  label: string;
  shortLabel: string;
  upDemandMan: number; // 만 원 단위 (예: 400000 = 40억)
  downDemandMan: number;
  anchorCarryMan: number;
  clearingK: number;
  fillRateUp: number;
  fillRateDown: number;
  note: string;
}

export const CLEARING_SCENARIOS: ClearingScenario[] = [
  {
    id: "balanced",
    label: "균형 마감 (+2.0%)",
    shortLabel: "균형 +2.0%",
    upDemandMan: 500000,
    downDemandMan: 500000,
    anchorCarryMan: 0,
    clearingK: 2.0,
    fillRateUp: 100,
    fillRateDown: 100,
    note: "오름 50억 · 내림 50억 1:1 완전 매칭 (환불 0원)",
  },
  {
    id: "mild",
    label: "완만 쏠림 (+2.3%)",
    shortLabel: "완만 +2.3%",
    upDemandMan: 400000,
    downDemandMan: 300000,
    anchorCarryMan: 0,
    clearingK: 2.3,
    fillRateUp: 75,
    fillRateDown: 100,
    note: "오름 40억 · 내림 30억 → 오름 75% 안분 배정, 10억 즉시 환불 (Devnet 데모 회차)",
  },
  {
    id: "bull_anchor",
    label: "강세 쏠림 + 앵커 (+3.8%)",
    shortLabel: "강세 +3.8%",
    upDemandMan: 850000,
    downDemandMan: 150000,
    anchorCarryMan: 350000,
    clearingK: 3.8,
    fillRateUp: 58.8,
    fillRateDown: 100,
    note: "개인 85:15 쏠림 → 기준선 +3.8% 이동 + 기관 캐리 앵커 35억 유입으로 체결률 30%→58.8% 개선",
  },
];

// Normal CDF approximation for honest expected-return & zero-interest probability display
function erf(x: number): number {
  const sign = x >= 0 ? 1 : -1;
  const ax = Math.abs(x);
  const t = 1 / (1 + 0.3275911 * ax);
  const y =
    1 -
    (((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t +
      0.254829592) *
      t) *
      Math.exp(-ax * ax);
  return sign * y;
}

export function normCdf(z: number): number {
  return 0.5 * (1 + erf(z / Math.SQRT2));
}

export function calcExpectedStats(
  side: Side,
  clearingKPct: number,
  expectedHousePct = 2.0,
  sigmaPct = 6.0,
  netRatePct = HAEUNDAE_COHORT.netRate,
  bandPct = HAEUNDAE_COHORT.settlementBand
) {
  // Numerical integration over R ~ N(expectedHousePct, sigmaPct^2)
  const steps = 800;
  const lo = expectedHousePct - 5 * sigmaPct;
  const hi = expectedHousePct + 5 * sigmaPct;
  const dx = (hi - lo) / steps;
  let expRate = 0;
  for (let i = 0; i < steps; i++) {
    const r = lo + (i + 0.5) * dx;
    const pdf =
      (1 / (sigmaPct * Math.sqrt(2 * Math.PI))) *
      Math.exp(-0.5 * Math.pow((r - expectedHousePct) / sigmaPct, 2));
    expRate += calcMaturityRate(side, r, clearingKPct, netRatePct, bandPct) * pdf * dx;
  }

  // Prob of hitting 0% interest and max 6.75% interest
  const probZero =
    side === "up"
      ? normCdf((clearingKPct - bandPct - expectedHousePct) / sigmaPct) * 100
      : (1 - normCdf((clearingKPct + bandPct - expectedHousePct) / sigmaPct)) * 100;

  const probMax =
    side === "up"
      ? (1 - normCdf((clearingKPct + bandPct - expectedHousePct) / sigmaPct)) * 100
      : normCdf((clearingKPct - bandPct - expectedHousePct) / sigmaPct) * 100;

  return {
    expectedRate: expRate,
    minRate: 0,
    maxRate: netRatePct * 2,
    probZero,
    probMax,
  };
}

export function computePayoff(houseReturnPct: number, clearingKPct: number) {
  return {
    upRatePct: calcMaturityRate("up", houseReturnPct, clearingKPct),
    downRatePct: calcMaturityRate("down", houseReturnPct, clearingKPct),
  };
}

export function estimateExpectedYieldAndZeroProb(
  clearingKPct: number,
  side: "UP" | "DOWN"
) {
  const s = calcExpectedStats(side === "UP" ? "up" : "down", clearingKPct);
  return {
    expectedYieldPct: s.expectedRate,
    zeroProbPct: s.probZero,
    maxProbPct: s.probMax,
  };
}

export function bankDepositAfterTaxPct(): number {
  return HAEUNDAE_COHORT.bankAfterTaxRate;
}

export function formatKrwMan(man: number): string {
  const rounded = Math.round(man);
  if (Math.abs(rounded) >= 10000) {
    const eok = Math.floor(rounded / 10000);
    const rem = rounded % 10000;
    return rem === 0 ? `${eok}억 원` : `${eok}억 ${rem.toLocaleString()}만 원`;
  }
  return `${rounded.toLocaleString()}만 원`;
}
