// 부산 광역 멀티마켓 정의 (주거 5권역 + 상가·오피스 2종)
//
// 이 파일은 서버·클라이언트 양쪽에서 import 할 수 있도록 Node 전용 모듈(crypto 등)을 쓰지 않는다.
// 모든 기준선·선도곡선·표본 수·거래대금은 시연용 데모 가정치이며 한국부동산원 실제 공표치가 아니다.

import type { CohortOrder } from "./cohort-engine";
import { HAEUNDAE_COHORT } from "./eave-math";

// ---------------------------------------------------------------------------
// 공통 타입
// ---------------------------------------------------------------------------

export const MARKET_IDS = [
  "BUSAN-ALL-1Y",
  "HAEUNDAE-1Y",
  "SUYEONG-NAM-1Y",
  "BUSANJIN-DONGNAE-1Y",
  "GANGSEO-EDC-1Y",
  "SEOMYEON-RETAIL-1Y",
  "BIFC-OFFICE-1Y",
] as const;

export type MarketId = (typeof MARKET_IDS)[number];

export const DEFAULT_MARKET_ID: MarketId = "HAEUNDAE-1Y";

export type AssetCategory = "RESIDENTIAL" | "COMMERCIAL_RETAIL" | "COMMERCIAL_OFFICE";
export type OracleTier = "TIER_1" | "TIER_2";
export type Tenor = "6M" | "1Y" | "2Y";

export const TENORS: readonly Tenor[] = ["6M", "1Y", "2Y"] as const;

export type OracleAssetType =
  | "APT_DISTRICT"
  | "RETAIL_CORRIDOR"
  | "OFFICE_HUB"
  | "SINGLE_SHOP"
  | "VILLA_LOCAL"
  | "OFFICETEL_LOCAL";

export const ORACLE_ASSET_TYPES: readonly OracleAssetType[] = [
  "APT_DISTRICT",
  "RETAIL_CORRIDOR",
  "OFFICE_HUB",
  "SINGLE_SHOP",
  "VILLA_LOCAL",
  "OFFICETEL_LOCAL",
] as const;

export interface ForwardCurvePoint {
  tenor: Tenor;
  baselinePct: number;
  matchedVolumeKrw: number; // 만 원 단위
}

// V4.1 수학 불변식: 모든 마켓 공통. 마켓별로 바꾸지 않는다.
export const EAVE_INVARIANTS = {
  grossYieldPct: HAEUNDAE_COHORT.grossYieldPct, // 3.75
  feeShareOfYield: HAEUNDAE_COHORT.feeShareOfYield, // 발생 이자의 10%
  netYieldPct: HAEUNDAE_COHORT.netYieldPct, // 3.375
  settlementBandPct: HAEUNDAE_COHORT.settlementBandPct, // ±10.0%p
} as const;

export const DEMO_DATA_DISCLOSURE =
  "데모 수치: 기준선·선도곡선·분기 표본 수·거래대금은 시연용 가정치이며 한국부동산원 실제 공표치가 아닙니다.";

export interface BusanMarket {
  marketId: MarketId;
  cohortId: string;
  orderPrefix: string;
  title: string;
  shortLabel: string;
  districtLabel: string;
  zoneLabel: string;
  assetCategory: AssetCategory;
  oracleTier: OracleTier;
  indexProvider: string;
  indexName: string;
  indexSeries: string;
  oracleAssetType: Extract<OracleAssetType, "APT_DISTRICT" | "RETAIL_CORRIDOR" | "OFFICE_HUB">;
  officialProvider: boolean;
  quarterlySampleCount: number;
  sampleNote: string;
  revisionLagMonths: number;
  bandMinPct: number;
  bandMaxPct: number;
  seedBaselinePct: number; // 초기 오더북이 확정하는 K* (1Y)
  forwardCurveSeed: ForwardCurvePoint[]; // 6M / 1Y / 2Y 데모 시드
  demoObservedPct: number; // 오라클 입력이 없을 때 쓰는 시연용 R
  grossYieldPct: number;
  feeShareOfYield: number;
  netYieldPct: number;
  settlementBandPct: number;
  isDemoData: true;
  dataDisclosure: string;
}

const APT_INDEX = "한국부동산원 공동주택 실거래가격지수";
const RETAIL_INDEX = "한국부동산원 상업용부동산 임대동향조사 · 중대형 상가 투자수익률 지수";
const OFFICE_INDEX = "한국부동산원 상업용부동산 임대동향조사 · 오피스 임대가격·투자수익률 지수";

function curve(m6: number, y1: number, y2: number, v6: number, v1: number, v2: number): ForwardCurvePoint[] {
  return [
    { tenor: "6M", baselinePct: m6, matchedVolumeKrw: v6 },
    { tenor: "1Y", baselinePct: y1, matchedVolumeKrw: v1 },
    { tenor: "2Y", baselinePct: y2, matchedVolumeKrw: v2 },
  ];
}

const COMMON = {
  ...EAVE_INVARIANTS,
  indexProvider: "한국부동산원",
  officialProvider: true,
  isDemoData: true as const,
};

export const BUSAN_MARKETS: readonly BusanMarket[] = [
  {
    ...COMMON,
    marketId: "BUSAN-ALL-1Y",
    cohortId: "BUSAN-ALL-2027-Q1",
    orderPrefix: "BSA",
    title: "부산광역시 전체 아파트 1년 회차",
    shortLabel: "부산 전체",
    districtLabel: "부산광역시 전체",
    zoneLabel: "권역 대표",
    assetCategory: "RESIDENTIAL",
    oracleTier: "TIER_1",
    indexName: `${APT_INDEX} · 부산광역시 (최초 확정 공표치)`,
    indexSeries: "공동주택 실거래가격지수 (아파트)",
    oracleAssetType: "APT_DISTRICT",
    quarterlySampleCount: 4800,
    sampleNote: "분기 실거래 표본 약 4,800건 (데모 가정치)",
    revisionLagMonths: 2,
    bandMinPct: -0.5,
    bandMaxPct: 3.5,
    seedBaselinePct: 1.8,
    forwardCurveSeed: curve(0.9, 1.8, 3.4, 11400, 19000, 6600),
    demoObservedPct: 3.2,
    dataDisclosure: DEMO_DATA_DISCLOSURE,
  },
  {
    ...COMMON,
    marketId: "HAEUNDAE-1Y",
    cohortId: HAEUNDAE_COHORT.cohortId, // "HAEUNDAE-2027-Q1" (V4.1 해시 호환)
    orderPrefix: "ORD",
    title: "부산 해운대구 아파트 1년 회차",
    shortLabel: "해운대구",
    districtLabel: "부산 해운대구",
    zoneLabel: "동부산 핵심",
    assetCategory: "RESIDENTIAL",
    oracleTier: "TIER_1",
    indexName: `${APT_INDEX} (최초 확정 공표치)`,
    indexSeries: "공동주택 실거래가격지수 (아파트)",
    oracleAssetType: "APT_DISTRICT",
    quarterlySampleCount: 1120,
    sampleNote: "분기 실거래 표본 약 1,120건 (데모 가정치)",
    revisionLagMonths: 2,
    bandMinPct: HAEUNDAE_COHORT.bandMinPct, // 0.0
    bandMaxPct: HAEUNDAE_COHORT.bandMaxPct, // 4.0
    seedBaselinePct: 2.3,
    forwardCurveSeed: curve(1.1, 2.3, 4.5, 12600, 21000, 7400),
    demoObservedPct: 5.1,
    dataDisclosure: DEMO_DATA_DISCLOSURE,
  },
  {
    ...COMMON,
    marketId: "SUYEONG-NAM-1Y",
    cohortId: "SUYEONG-NAM-2027-Q1",
    orderPrefix: "SYN",
    title: "부산 수영·남구(광안·대연) 아파트 1년 회차",
    shortLabel: "수영·남구",
    districtLabel: "부산 수영구·남구 (광안·대연)",
    zoneLabel: "해안 주거벨트",
    assetCategory: "RESIDENTIAL",
    oracleTier: "TIER_1",
    indexName: `${APT_INDEX} · 수영구·남구 권역 (최초 확정 공표치)`,
    indexSeries: "공동주택 실거래가격지수 (아파트)",
    oracleAssetType: "APT_DISTRICT",
    quarterlySampleCount: 890,
    sampleNote: "분기 실거래 표본 약 890건 (데모 가정치)",
    revisionLagMonths: 2,
    bandMinPct: 0.0,
    bandMaxPct: 4.0,
    seedBaselinePct: 2.6,
    forwardCurveSeed: curve(1.3, 2.6, 5.1, 12600, 21000, 7400),
    demoObservedPct: 4.4,
    dataDisclosure: DEMO_DATA_DISCLOSURE,
  },
  {
    ...COMMON,
    marketId: "BUSANJIN-DONGNAE-1Y",
    cohortId: "BUSANJIN-DONGNAE-2027-Q1",
    orderPrefix: "BJD",
    title: "부산진·동래구(서면·온천) 아파트 1년 회차",
    shortLabel: "부산진·동래",
    districtLabel: "부산 부산진구·동래구 (서면·온천)",
    zoneLabel: "도심·학군",
    assetCategory: "RESIDENTIAL",
    oracleTier: "TIER_1",
    indexName: `${APT_INDEX} · 부산진구·동래구 권역 (최초 확정 공표치)`,
    indexSeries: "공동주택 실거래가격지수 (아파트)",
    oracleAssetType: "APT_DISTRICT",
    quarterlySampleCount: 1050,
    sampleNote: "분기 실거래 표본 약 1,050건 (데모 가정치)",
    revisionLagMonths: 2,
    bandMinPct: -0.5,
    bandMaxPct: 3.5,
    seedBaselinePct: 1.6,
    forwardCurveSeed: curve(0.8, 1.6, 3.1, 10800, 18000, 6300),
    demoObservedPct: 0.9,
    dataDisclosure: DEMO_DATA_DISCLOSURE,
  },
  {
    ...COMMON,
    marketId: "GANGSEO-EDC-1Y",
    cohortId: "GANGSEO-EDC-2027-Q1",
    orderPrefix: "GSE",
    title: "부산 강서구(명지·에코델타시티) 아파트 1년 회차",
    shortLabel: "강서·에코델타",
    districtLabel: "부산 강서구 (명지·에코델타시티)",
    zoneLabel: "서부산 신도시",
    assetCategory: "RESIDENTIAL",
    oracleTier: "TIER_1",
    indexName: `${APT_INDEX} · 강서구 권역 (최초 확정 공표치)`,
    indexSeries: "공동주택 실거래가격지수 (아파트)",
    oracleAssetType: "APT_DISTRICT",
    quarterlySampleCount: 740,
    sampleNote: "분기 실거래 표본 약 740건 (데모 가정치)",
    revisionLagMonths: 2,
    bandMinPct: -1.0,
    bandMaxPct: 4.0,
    seedBaselinePct: 2.1,
    forwardCurveSeed: curve(1.0, 2.1, 4.8, 10800, 18000, 6300),
    demoObservedPct: -1.4,
    dataDisclosure: DEMO_DATA_DISCLOSURE,
  },
  {
    ...COMMON,
    marketId: "SEOMYEON-RETAIL-1Y",
    cohortId: "SEOMYEON-RETAIL-2027-Q1",
    orderPrefix: "SMR",
    title: "서면·센텀 중대형 상가 1년 회차",
    shortLabel: "서면·센텀 상가",
    districtLabel: "부산 서면·센텀 상권",
    zoneLabel: "상업용 부동산",
    assetCategory: "COMMERCIAL_RETAIL",
    oracleTier: "TIER_2",
    indexName: `${RETAIL_INDEX} · 서면·센텀 상권 (최초 확정 공표치)`,
    indexSeries: "상업용부동산 임대동향조사 (중대형 상가 · 투자수익률)",
    oracleAssetType: "RETAIL_CORRIDOR",
    quarterlySampleCount: 186,
    sampleNote: "표본 상권 2개 · 공식 패널 표본 186동 (데모 가정치)",
    revisionLagMonths: 3,
    bandMinPct: -2.0,
    bandMaxPct: 3.0,
    seedBaselinePct: 0.6,
    forwardCurveSeed: curve(0.3, 0.6, 1.5, 9600, 16000, 5600),
    demoObservedPct: -0.8,
    dataDisclosure: `${DEMO_DATA_DISCLOSURE} 상가 지수는 상업용부동산 임대동향조사 기반 표기입니다.`,
  },
  {
    ...COMMON,
    marketId: "BIFC-OFFICE-1Y",
    cohortId: "BIFC-OFFICE-2027-Q1",
    orderPrefix: "BFO",
    title: "문현(BIFC)·센텀 오피스 1년 회차",
    shortLabel: "문현·센텀 오피스",
    districtLabel: "부산 문현(BIFC)·센텀 오피스 권역",
    zoneLabel: "오피스 임대/투자",
    assetCategory: "COMMERCIAL_OFFICE",
    oracleTier: "TIER_2",
    indexName: `${OFFICE_INDEX} · 문현·센텀 권역 (최초 확정 공표치)`,
    indexSeries: "상업용부동산 임대동향조사 (오피스 · 임대가격지수/투자수익률)",
    oracleAssetType: "OFFICE_HUB",
    quarterlySampleCount: 162,
    sampleNote: "공식 오피스 패널 표본 162동 (데모 가정치)",
    revisionLagMonths: 3,
    bandMinPct: -1.0,
    bandMaxPct: 3.5,
    seedBaselinePct: 1.4,
    forwardCurveSeed: curve(0.7, 1.4, 2.9, 10800, 18000, 6300),
    demoObservedPct: 2.2,
    dataDisclosure: `${DEMO_DATA_DISCLOSURE} 오피스 지수는 상업용부동산 임대동향조사 기반 표기입니다.`,
  },
];

const MARKET_BY_ID = new Map<MarketId, BusanMarket>(BUSAN_MARKETS.map((m) => [m.marketId, m]));

export function isMarketId(value: unknown): value is MarketId {
  return typeof value === "string" && MARKET_BY_ID.has(value as MarketId);
}

export function getMarketConfig(marketId: MarketId = DEFAULT_MARKET_ID): BusanMarket {
  const market = MARKET_BY_ID.get(marketId);
  if (!market) {
    throw new Error(`알 수 없는 marketId: ${String(marketId)}`);
  }
  return market;
}

export type MarketIdResolution =
  | { ok: true; marketId: MarketId; defaulted: boolean }
  | { ok: false; error: string; validMarketIds: readonly MarketId[] };

// 요청에 marketId 가 없으면 HAEUNDAE-1Y 로 하위 호환, 있는데 모르는 값이면 오류.
export function resolveMarketId(raw: unknown): MarketIdResolution {
  if (raw === undefined || raw === null || (typeof raw === "string" && raw.trim() === "")) {
    return { ok: true, marketId: DEFAULT_MARKET_ID, defaulted: true };
  }
  const candidate = typeof raw === "string" ? raw.trim().toUpperCase() : raw;
  if (isMarketId(candidate)) {
    return { ok: true, marketId: candidate, defaulted: false };
  }
  return {
    ok: false,
    error: `지원하지 않는 marketId 입니다: ${String(raw)}`,
    validMarketIds: MARKET_IDS,
  };
}

export function formatSignedPct(value: number, digits = 1): string {
  const fixed = value.toFixed(digits);
  // -0.0 같은 음의 영 표기를 막는다.
  const normalized = Number(fixed) === 0 ? (0).toFixed(digits) : fixed;
  return `${Number(normalized) >= 0 ? "+" : ""}${normalized}%`;
}

// ---------------------------------------------------------------------------
// 초기 오더북 시드
// ---------------------------------------------------------------------------
// 설계 규칙: 오름 주문의 취소 한도는 모두 목표 K* 이상, 마지막 내림 앵커의 한도가 정확히 목표 K*.
// 그래서 K* 미만에서는 앵커가 빠져 매칭액이 줄고, K* 이상 구간에서 매칭액이 최대가 되며,
// 동률이면 밴드 중앙에 가장 가까운 K* (= 목표값) 가 선택된다.

interface SeedOrder {
  code: string; // 101~104 오름, 201~203 내림
  participant: string;
  role: CohortOrder["role"];
  side: CohortOrder["side"];
  amountKrw: number;
  cancelEnabled: boolean;
  cancelLimitPct: number;
  createdAt: string;
}

const BASE58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

// 시연용 지갑 표기 (FNV-1a 기반, 실제 주소 아님)
function demoWallet(seed: string, anchor: boolean): string {
  let h = 0x811c9dc5;
  let out = "";
  for (let round = 0; round < 8; round++) {
    for (let i = 0; i < seed.length; i++) {
      h ^= seed.charCodeAt(i) + round;
      h = Math.imul(h, 0x01000193) >>> 0;
    }
    out += BASE58[h % 58];
  }
  const head = anchor ? "Anch" : out.slice(0, 4);
  return `${head}...${out.slice(4, 8)} (KYC ✓)`;
}

function seedToOrder(market: BusanMarket, s: SeedOrder): CohortOrder {
  return {
    id: `${market.orderPrefix}-${s.code}`,
    participant: s.participant,
    walletOrAccount: demoWallet(`${market.marketId}:${s.code}`, s.role === "ANCHOR_LP"),
    role: s.role,
    kycVerified: true,
    side: s.side,
    amountKrw: s.amountKrw,
    cancelEnabled: s.cancelEnabled,
    cancelLimitPct: s.cancelLimitPct,
    createdAt: s.createdAt,
    txRef: `memo:commit:${s.code}`,
  };
}

// HAEUNDAE-1Y: V4.1 원본 7건 그대로 (K* = +2.3%, 입력 해시 호환)
function haeundaeOrders(): CohortOrder[] {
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

const SEED_BOOKS: Record<Exclude<MarketId, "HAEUNDAE-1Y">, SeedOrder[]> = {
  // 목표 K* +1.8% · 밴드 -0.5 ~ +3.5 (중앙 +1.5) · 오름 12,500 / 내림 9,500
  "BUSAN-ALL-1Y": [
    { code: "101", participant: "부산 무주택 청약 적립 #1", role: "RETAIL", side: "UP", amountKrw: 4000, cancelEnabled: true, cancelLimitPct: 3.0, createdAt: "2026-12-08 09:41" },
    { code: "102", participant: "사하구 실거주 이전 준비 #2", role: "RETAIL", side: "UP", amountKrw: 3000, cancelEnabled: true, cancelLimitPct: 2.5, createdAt: "2026-12-08 10:26" },
    { code: "103", participant: "북구 신혼 매수대기 #3", role: "RETAIL", side: "UP", amountKrw: 3500, cancelEnabled: true, cancelLimitPct: 2.2, createdAt: "2026-12-08 11:18" },
    { code: "104", participant: "연제구 갈아타기 대기 #4", role: "RETAIL", side: "UP", amountKrw: 2000, cancelEnabled: false, cancelLimitPct: 3.5, createdAt: "2026-12-08 12:47" },
    { code: "201", participant: "부산 다주택 보유자 #5", role: "RETAIL", side: "DOWN", amountKrw: 3000, cancelEnabled: true, cancelLimitPct: 0.5, createdAt: "2026-12-08 10:03" },
    { code: "202", participant: "은퇴 자산 보수 운용 #6", role: "RETAIL", side: "DOWN", amountKrw: 2500, cancelEnabled: true, cancelLimitPct: 1.0, createdAt: "2026-12-08 11:52" },
    { code: "203", participant: "광역 캐리 앵커 LP #1", role: "ANCHOR_LP", side: "DOWN", amountKrw: 4000, cancelEnabled: true, cancelLimitPct: 1.8, createdAt: "2026-12-08 14:05" },
  ],
  // 목표 K* +2.6% · 밴드 0.0 ~ +4.0 (중앙 +2.0) · 오름 12,500 / 내림 10,500
  "SUYEONG-NAM-1Y": [
    { code: "101", participant: "광안리 오션뷰 매수대기 #1", role: "RETAIL", side: "UP", amountKrw: 3500, cancelEnabled: true, cancelLimitPct: 3.5, createdAt: "2026-12-08 09:55" },
    { code: "102", participant: "대연동 학군 이주 준비 #2", role: "RETAIL", side: "UP", amountKrw: 4000, cancelEnabled: true, cancelLimitPct: 3.2, createdAt: "2026-12-08 10:44" },
    { code: "103", participant: "남천동 재건축 관심 #3", role: "RETAIL", side: "UP", amountKrw: 3000, cancelEnabled: true, cancelLimitPct: 2.8, createdAt: "2026-12-08 11:31" },
    { code: "104", participant: "민락동 신혼 적립 #4", role: "RETAIL", side: "UP", amountKrw: 2000, cancelEnabled: false, cancelLimitPct: 4.0, createdAt: "2026-12-08 13:02" },
    { code: "201", participant: "수영구 1주택 보유자 #5", role: "RETAIL", side: "DOWN", amountKrw: 3000, cancelEnabled: true, cancelLimitPct: 1.2, createdAt: "2026-12-08 10:15" },
    { code: "202", participant: "용호동 임대 보유자 #6", role: "RETAIL", side: "DOWN", amountKrw: 2500, cancelEnabled: true, cancelLimitPct: 2.0, createdAt: "2026-12-08 12:20" },
    { code: "203", participant: "해안벨트 캐리 앵커 LP #1", role: "ANCHOR_LP", side: "DOWN", amountKrw: 5000, cancelEnabled: true, cancelLimitPct: 2.6, createdAt: "2026-12-08 14:33" },
  ],
  // 목표 K* +1.6% · 밴드 -0.5 ~ +3.5 (중앙 +1.5) · 오름 11,500 / 내림 9,000
  "BUSANJIN-DONGNAE-1Y": [
    { code: "101", participant: "서면 직주근접 매수대기 #1", role: "RETAIL", side: "UP", amountKrw: 3000, cancelEnabled: true, cancelLimitPct: 2.8, createdAt: "2026-12-08 09:37" },
    { code: "102", participant: "동래 학군 전입 준비 #2", role: "RETAIL", side: "UP", amountKrw: 4500, cancelEnabled: true, cancelLimitPct: 2.4, createdAt: "2026-12-08 10:58" },
    { code: "103", participant: "온천동 신축 갈아타기 #3", role: "RETAIL", side: "UP", amountKrw: 2500, cancelEnabled: true, cancelLimitPct: 2.0, createdAt: "2026-12-08 11:40" },
    { code: "104", participant: "양정동 실거주 적립 #4", role: "RETAIL", side: "UP", amountKrw: 1500, cancelEnabled: false, cancelLimitPct: 3.5, createdAt: "2026-12-08 13:26" },
    { code: "201", participant: "부산진구 상가주택 보유자 #5", role: "RETAIL", side: "DOWN", amountKrw: 3500, cancelEnabled: true, cancelLimitPct: 0.8, createdAt: "2026-12-08 10:09" },
    { code: "202", participant: "명륜동 임대 보유자 #6", role: "RETAIL", side: "DOWN", amountKrw: 2000, cancelEnabled: true, cancelLimitPct: 1.2, createdAt: "2026-12-08 12:11" },
    { code: "203", participant: "도심 캐리 앵커 LP #1", role: "ANCHOR_LP", side: "DOWN", amountKrw: 3500, cancelEnabled: true, cancelLimitPct: 1.6, createdAt: "2026-12-08 14:12" },
  ],
  // 목표 K* +2.1% · 밴드 -1.0 ~ +4.0 (중앙 +1.5) · 오름 11,000 / 내림 9,000
  "GANGSEO-EDC-1Y": [
    { code: "101", participant: "에코델타 신혼 청약 #1", role: "RETAIL", side: "UP", amountKrw: 3500, cancelEnabled: true, cancelLimitPct: 3.5, createdAt: "2026-12-08 09:48" },
    { code: "102", participant: "명지 신도시 실거주 #2", role: "RETAIL", side: "UP", amountKrw: 3000, cancelEnabled: true, cancelLimitPct: 3.0, createdAt: "2026-12-08 10:37" },
    { code: "103", participant: "강서 산단 직주 이전 #3", role: "RETAIL", side: "UP", amountKrw: 2500, cancelEnabled: true, cancelLimitPct: 2.5, createdAt: "2026-12-08 11:24" },
    { code: "104", participant: "대저동 분양권 대기 #4", role: "RETAIL", side: "UP", amountKrw: 2000, cancelEnabled: false, cancelLimitPct: 4.0, createdAt: "2026-12-08 13:09" },
    { code: "201", participant: "명지 입주물량 경계 보유자 #5", role: "RETAIL", side: "DOWN", amountKrw: 3000, cancelEnabled: true, cancelLimitPct: 0.5, createdAt: "2026-12-08 10:21" },
    { code: "202", participant: "서부산 임대 보유자 #6", role: "RETAIL", side: "DOWN", amountKrw: 2000, cancelEnabled: true, cancelLimitPct: 1.5, createdAt: "2026-12-08 12:06" },
    { code: "203", participant: "신도시 캐리 앵커 LP #1", role: "ANCHOR_LP", side: "DOWN", amountKrw: 4000, cancelEnabled: true, cancelLimitPct: 2.1, createdAt: "2026-12-08 14:27" },
  ],
  // 목표 K* +0.6% · 밴드 -2.0 ~ +3.0 (중앙 +0.5) · 오름 10,000 / 내림 8,000
  "SEOMYEON-RETAIL-1Y": [
    { code: "101", participant: "서면 1번가 임차 소상공인 #1", role: "RETAIL", side: "UP", amountKrw: 2500, cancelEnabled: true, cancelLimitPct: 1.8, createdAt: "2026-12-08 09:52" },
    { code: "102", participant: "센텀 상가 매수검토 법인 #2", role: "RETAIL", side: "UP", amountKrw: 4000, cancelEnabled: true, cancelLimitPct: 1.2, createdAt: "2026-12-08 10:49" },
    { code: "103", participant: "전포 카페거리 임차인 #3", role: "RETAIL", side: "UP", amountKrw: 2000, cancelEnabled: true, cancelLimitPct: 0.9, createdAt: "2026-12-08 11:36" },
    { code: "104", participant: "상권 회복 적립 #4", role: "RETAIL", side: "UP", amountKrw: 1500, cancelEnabled: false, cancelLimitPct: 3.0, createdAt: "2026-12-08 13:14" },
    { code: "201", participant: "서면 중대형 상가 보유자 #5", role: "RETAIL", side: "DOWN", amountKrw: 3000, cancelEnabled: true, cancelLimitPct: -0.5, createdAt: "2026-12-08 10:18" },
    { code: "202", participant: "센텀 상가 임대 법인 #6", role: "RETAIL", side: "DOWN", amountKrw: 2000, cancelEnabled: true, cancelLimitPct: 0.0, createdAt: "2026-12-08 12:16" },
    { code: "203", participant: "상업용 캐리 앵커 LP #1", role: "ANCHOR_LP", side: "DOWN", amountKrw: 3000, cancelEnabled: true, cancelLimitPct: 0.6, createdAt: "2026-12-08 14:41" },
  ],
  // 목표 K* +1.4% · 밴드 -1.0 ~ +3.5 (중앙 +1.25) · 오름 10,500 / 내림 9,000
  "BIFC-OFFICE-1Y": [
    { code: "101", participant: "문현 금융단지 이전 검토사 #1", role: "RETAIL", side: "UP", amountKrw: 3000, cancelEnabled: true, cancelLimitPct: 2.6, createdAt: "2026-12-08 09:44" },
    { code: "102", participant: "센텀 IT 오피스 임차사 #2", role: "RETAIL", side: "UP", amountKrw: 3500, cancelEnabled: true, cancelLimitPct: 2.0, createdAt: "2026-12-08 10:52" },
    { code: "103", participant: "오피스 매수 검토 리츠 #3", role: "RETAIL", side: "UP", amountKrw: 2500, cancelEnabled: true, cancelLimitPct: 1.6, createdAt: "2026-12-08 11:45" },
    { code: "104", participant: "공유오피스 운영사 #4", role: "RETAIL", side: "UP", amountKrw: 1500, cancelEnabled: false, cancelLimitPct: 3.5, createdAt: "2026-12-08 13:19" },
    { code: "201", participant: "BIFC 인근 오피스 보유 법인 #5", role: "RETAIL", side: "DOWN", amountKrw: 3000, cancelEnabled: true, cancelLimitPct: 0.2, createdAt: "2026-12-08 10:12" },
    { code: "202", participant: "센텀 오피스 임대 펀드 #6", role: "RETAIL", side: "DOWN", amountKrw: 2500, cancelEnabled: true, cancelLimitPct: 0.8, createdAt: "2026-12-08 12:24" },
    { code: "203", participant: "오피스 캐리 앵커 LP #1", role: "ANCHOR_LP", side: "DOWN", amountKrw: 3500, cancelEnabled: true, cancelLimitPct: 1.4, createdAt: "2026-12-08 14:36" },
  ],
};

export function createInitialOrdersForMarket(marketId: MarketId = DEFAULT_MARKET_ID): CohortOrder[] {
  const market = getMarketConfig(marketId);
  if (market.marketId === "HAEUNDAE-1Y") {
    return haeundaeOrders();
  }
  return SEED_BOOKS[market.marketId].map((s) => seedToOrder(market, s));
}

// ---------------------------------------------------------------------------
// 오라클 표본 안전 게이트
// ---------------------------------------------------------------------------
// 공식 기관이 넓은 표본으로 공표하는 권역 지수만 정산 기준으로 쓴다.
// 개별 상가·소규모 빌라·국지 오피스텔은 거래 한두 건(자전거래, 허위 임대차, 가족 간 거래)으로
// 값 자체가 만들어지므로 표본 수와 무관하게 구조적으로 거부한다.

export interface OracleGateInput {
  assetType: OracleAssetType;
  quarterlySampleCount: number;
  officialProvider: boolean;
  revisionLagMonths: number;
}

export type OracleGateVerdict = "APPROVED" | "REJECTED";
export type ManipulationRisk = "LOW" | "MEDIUM" | "HIGH";

export interface OracleGateCheck {
  id: "ASSET_SCOPE" | "OFFICIAL_PROVIDER" | "SAMPLE_SIZE" | "REVISION_LAG";
  label: string;
  passed: boolean;
  detail: string;
}

export interface OracleGateResult {
  verdict: OracleGateVerdict;
  tier: OracleTier | null;
  input: OracleGateInput;
  minSampleRequired: number;
  checks: OracleGateCheck[];
  reasons: string[]; // 거부 사유 (조작 리스크 설명)
  warnings: string[];
  manipulationRisk: ManipulationRisk;
  singleTradeWeightPct: number; // 분기 표본에서 거래 1건이 차지하는 비중
  tradesToControl10PctOfSample: number; // 표본의 10%를 채우는 데 필요한 거래 수
  summary: string;
}

export const ORACLE_GATE_RULES = {
  residentialMinSample: 300,
  commercialPanelMinSample: 150,
  absoluteMinSample: 150,
  maxRevisionLagMonths: 6,
  warnRevisionLagMonths: 4,
  approvedAssetTiers: {
    APT_DISTRICT: "TIER_1",
    RETAIL_CORRIDOR: "TIER_2",
    OFFICE_HUB: "TIER_2",
  } as Record<"APT_DISTRICT" | "RETAIL_CORRIDOR" | "OFFICE_HUB", OracleTier>,
  structurallyBlocked: ["SINGLE_SHOP", "VILLA_LOCAL", "OFFICETEL_LOCAL"] as OracleAssetType[],
} as const;

const ASSET_TYPE_LABEL: Record<OracleAssetType, string> = {
  APT_DISTRICT: "구·권역 아파트 지수",
  RETAIL_CORRIDOR: "상권 단위 상가 공식 패널",
  OFFICE_HUB: "오피스 권역 공식 패널",
  SINGLE_SHOP: "개별 상가 1곳",
  VILLA_LOCAL: "소규모 빌라 단지",
  OFFICETEL_LOCAL: "국지 오피스텔 건물",
};

const STRUCTURAL_REASON: Partial<Record<OracleAssetType, string>> = {
  SINGLE_SHOP:
    "개별 상가 1곳은 소유주와 임차인 한두 명이 자전거래나 허위 임대차 계약으로 가격·수익률 자체를 만들 수 있어 정산 기준으로 쓸 수 없습니다.",
  VILLA_LOCAL:
    "소규모 빌라 단지는 분기 거래가 수십 건 이하라 가족·지인 간 거래나 업계약 몇 건으로 지수가 움직입니다.",
  OFFICETEL_LOCAL:
    "국지 오피스텔 건물은 같은 건물 안 소수 호실 거래가 지수를 좌우해, 분양·임대 사업자가 값을 끌어올리거나 내릴 수 있습니다.",
};

export function minSampleFor(assetType: OracleAssetType): number {
  if (assetType === "RETAIL_CORRIDOR" || assetType === "OFFICE_HUB") {
    return ORACLE_GATE_RULES.commercialPanelMinSample;
  }
  if (assetType === "SINGLE_SHOP") {
    return ORACLE_GATE_RULES.absoluteMinSample;
  }
  return ORACLE_GATE_RULES.residentialMinSample;
}

export function evaluateOracleSafetyGate(input: OracleGateInput): OracleGateResult {
  const n = Math.max(0, Math.floor(input.quarterlySampleCount));
  const lag = Math.max(0, input.revisionLagMonths);
  const normalized: OracleGateInput = {
    assetType: input.assetType,
    quarterlySampleCount: n,
    officialProvider: input.officialProvider === true,
    revisionLagMonths: lag,
  };

  const required = minSampleFor(normalized.assetType);
  const structurallyBlocked = ORACLE_GATE_RULES.structurallyBlocked.includes(normalized.assetType);
  const singleTradeWeightPct = Number((100 / Math.max(n, 1)).toFixed(3));
  const tradesToControl10PctOfSample = Math.max(1, Math.ceil(n * 0.1));

  const checks: OracleGateCheck[] = [
    {
      id: "ASSET_SCOPE",
      label: "권역·패널 단위 지수인가",
      passed: !structurallyBlocked,
      detail: structurallyBlocked
        ? `${ASSET_TYPE_LABEL[normalized.assetType]}: 단일 자산·국지 표본은 구조적으로 차단`
        : `${ASSET_TYPE_LABEL[normalized.assetType]}: 여러 자산을 묶은 권역 지수`,
    },
    {
      id: "OFFICIAL_PROVIDER",
      label: "공식 통계기관 발표치인가",
      passed: normalized.officialProvider,
      detail: normalized.officialProvider
        ? "공식 기관(한국부동산원 등) 발표 · 산식과 표본 변경이 공개됨"
        : "비공식 출처 · 산식·표본 변경을 외부에서 검증할 수 없음",
    },
    {
      id: "SAMPLE_SIZE",
      label: `분기 표본 ${required.toLocaleString()}건 이상인가`,
      passed: n >= required,
      detail: `분기 표본 ${n.toLocaleString()}건 / 기준 ${required.toLocaleString()}건 · 거래 1건 비중 ${singleTradeWeightPct}%`,
    },
    {
      id: "REVISION_LAG",
      label: `공표 지연 ${ORACLE_GATE_RULES.maxRevisionLagMonths}개월 이하인가`,
      passed: lag <= ORACLE_GATE_RULES.maxRevisionLagMonths,
      detail: `공표 지연 ${lag}개월 / 한도 ${ORACLE_GATE_RULES.maxRevisionLagMonths}개월`,
    },
  ];

  const reasons: string[] = [];
  const warnings: string[] = [];

  const structural = STRUCTURAL_REASON[normalized.assetType];
  if (structurallyBlocked && structural) {
    reasons.push(structural);
  }
  if (!normalized.officialProvider) {
    reasons.push(
      "공식 통계기관이 아닌 출처는 표본 구성과 산식을 바꿔도 외부에서 알 수 없어, 정산 직전 지수 조작을 막을 수 없습니다."
    );
  }
  if (n < required) {
    reasons.push(
      `분기 표본 ${n.toLocaleString()}건은 기준 ${required.toLocaleString()}건에 못 미칩니다. 거래 ${tradesToControl10PctOfSample.toLocaleString()}건만 만들어도 표본의 10%를 차지해 지수를 움직일 수 있습니다.`
    );
  }
  if (lag > ORACLE_GATE_RULES.maxRevisionLagMonths) {
    reasons.push(
      `공표 지연 ${lag}개월은 한도 ${ORACLE_GATE_RULES.maxRevisionLagMonths}개월을 넘어 1년 회차 관측 창과 겹치고 소급 수정 위험이 커집니다.`
    );
  } else if (lag >= ORACLE_GATE_RULES.warnRevisionLagMonths) {
    warnings.push(`공표 지연 ${lag}개월: 정산일이 늦어질 수 있어 최초 확정 공표치만 사용합니다.`);
  }

  const approved = checks.every((c) => c.passed);
  const tier: OracleTier | null = approved
    ? ORACLE_GATE_RULES.approvedAssetTiers[normalized.assetType as keyof typeof ORACLE_GATE_RULES.approvedAssetTiers] ?? null
    : null;

  let manipulationRisk: ManipulationRisk = "LOW";
  if (structurallyBlocked || !normalized.officialProvider || n < ORACLE_GATE_RULES.absoluteMinSample) {
    manipulationRisk = "HIGH";
  } else if (!approved || warnings.length > 0) {
    manipulationRisk = "MEDIUM";
  }

  const summary = approved
    ? `${tier} 승인 · ${ASSET_TYPE_LABEL[normalized.assetType]} · 공식 기관 · 분기 표본 ${n.toLocaleString()}건 ≥ ${required.toLocaleString()}건 (거래 1건 비중 ${singleTradeWeightPct}%)`
    : `거부 · ${ASSET_TYPE_LABEL[normalized.assetType]} · ${reasons[0] ?? "안전 조건 미충족"}`;

  return {
    verdict: approved ? "APPROVED" : "REJECTED",
    tier,
    input: normalized,
    minSampleRequired: required,
    checks,
    reasons,
    warnings,
    manipulationRisk,
    singleTradeWeightPct,
    tradesToControl10PctOfSample,
    summary,
  };
}

export type OracleGateInputValidation =
  | { ok: true; input: OracleGateInput; warnings: string[] }
  | { ok: false; errors: string[] };

// API 입력 검증: 문자열·숫자 혼입을 허용하되 의미가 불분명한 값은 거부한다.
export function validateOracleGateInput(raw: unknown): OracleGateInputValidation {
  const errors: string[] = [];
  const warnings: string[] = [];
  const body = (raw ?? {}) as Record<string, unknown>;

  const assetType = typeof body.assetType === "string" ? body.assetType.trim().toUpperCase() : "";
  if (!ORACLE_ASSET_TYPES.includes(assetType as OracleAssetType)) {
    errors.push(`assetType 은 ${ORACLE_ASSET_TYPES.join(" | ")} 중 하나여야 합니다.`);
  }

  const sample = Number(body.quarterlySampleCount);
  if (body.quarterlySampleCount === undefined || body.quarterlySampleCount === null || !Number.isFinite(sample) || sample < 0) {
    errors.push("quarterlySampleCount 는 0 이상의 숫자여야 합니다.");
  }

  let official: boolean | null = null;
  if (typeof body.officialProvider === "boolean") official = body.officialProvider;
  else if (body.officialProvider === "true") official = true;
  else if (body.officialProvider === "false") official = false;
  if (official === null) {
    errors.push("officialProvider 는 true 또는 false 여야 합니다.");
  }

  let lag = 0;
  if (body.revisionLagMonths === undefined || body.revisionLagMonths === null || body.revisionLagMonths === "") {
    warnings.push("revisionLagMonths 미입력: 0개월로 가정했습니다.");
  } else {
    lag = Number(body.revisionLagMonths);
    if (!Number.isFinite(lag) || lag < 0) {
      errors.push("revisionLagMonths 는 0 이상의 숫자여야 합니다.");
    }
  }

  if (errors.length > 0) return { ok: false, errors };
  return {
    ok: true,
    input: {
      assetType: assetType as OracleAssetType,
      quarterlySampleCount: Math.floor(sample),
      officialProvider: official as boolean,
      revisionLagMonths: lag,
    },
    warnings,
  };
}

export interface OracleGatePreset {
  id: string;
  label: string;
  description: string;
  input: OracleGateInput;
  expectedVerdict: OracleGateVerdict;
  expectedTier: OracleTier | null;
}

export const ORACLE_GATE_PRESETS: readonly OracleGatePreset[] = [
  {
    id: "PRESET-HAEUNDAE-APT",
    label: "해운대구 아파트 지수",
    description: "한국부동산원 공동주택 실거래가격지수 · 분기 표본 약 1,120건 (데모 가정치)",
    input: { assetType: "APT_DISTRICT", quarterlySampleCount: 1120, officialProvider: true, revisionLagMonths: 2 },
    expectedVerdict: "APPROVED",
    expectedTier: "TIER_1",
  },
  {
    id: "PRESET-SEOMYEON-RETAIL",
    label: "서면·센텀 중대형 상가 패널",
    description: "한국부동산원 상업용부동산 임대동향조사 · 표본 상권 2개 공식 패널 186동 (데모 가정치)",
    input: { assetType: "RETAIL_CORRIDOR", quarterlySampleCount: 186, officialProvider: true, revisionLagMonths: 3 },
    expectedVerdict: "APPROVED",
    expectedTier: "TIER_2",
  },
  {
    id: "PRESET-BIFC-OFFICE",
    label: "문현(BIFC)·센텀 오피스 패널",
    description: "한국부동산원 오피스 임대가격·투자수익률 · 공식 패널 162동 (데모 가정치)",
    input: { assetType: "OFFICE_HUB", quarterlySampleCount: 162, officialProvider: true, revisionLagMonths: 3 },
    expectedVerdict: "APPROVED",
    expectedTier: "TIER_2",
  },
  {
    id: "PRESET-SINGLE-SHOP",
    label: "서면 1층 개별 상가 1곳",
    description: "건물주가 직접 낸 임대료·호가 · 분기 거래 3건",
    input: { assetType: "SINGLE_SHOP", quarterlySampleCount: 3, officialProvider: false, revisionLagMonths: 0 },
    expectedVerdict: "REJECTED",
    expectedTier: null,
  },
  {
    id: "PRESET-VILLA-LOCAL",
    label: "동래구 소규모 빌라 단지",
    description: "실거래 신고 공개 자료이지만 분기 거래 24건뿐인 국지 표본",
    input: { assetType: "VILLA_LOCAL", quarterlySampleCount: 24, officialProvider: true, revisionLagMonths: 2 },
    expectedVerdict: "REJECTED",
    expectedTier: null,
  },
  {
    id: "PRESET-THIN-CORRIDOR",
    label: "기장 소형 상권 패널 (표본 부족)",
    description: "공식 패널이지만 분기 표본 96동 < 150동",
    input: { assetType: "RETAIL_CORRIDOR", quarterlySampleCount: 96, officialProvider: true, revisionLagMonths: 3 },
    expectedVerdict: "REJECTED",
    expectedTier: null,
  },
];

export function getMarketOracleGateInput(market: BusanMarket): OracleGateInput {
  return {
    assetType: market.oracleAssetType,
    quarterlySampleCount: market.quarterlySampleCount,
    officialProvider: market.officialProvider,
    revisionLagMonths: market.revisionLagMonths,
  };
}
