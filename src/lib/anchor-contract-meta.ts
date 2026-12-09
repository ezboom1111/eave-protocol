// Anchor `eave_vault` 참조 구현 메타데이터 — UI Solana 탭 표시용 정적 데이터.
//
// 원본: programs/eave_vault/src/lib.rs, programs/eave_vault/README.md
// 프로그램 상수·테스트 값이 바뀌면 이 파일도 함께 고친다. Node 전용 모듈을 쓰지 않으므로
// 서버·클라이언트 어디서나 import 할 수 있다.

export const ANCHOR_DISCLAIMER =
  "해커톤 Devnet 라이브 검증은 운영자 서명 네이티브 Token-2022 8단계로 실행하며, 본 `programs/eave_vault`는 메인넷 전환 및 외부 보안 감사(Audit) 대비용 Anchor PDA 볼트 참조 구현입니다(미감사·Devnet 미배포).";

export type OnchainCohortPhase =
  | "Open"
  | "Cleared"
  | "Cancelled"
  | "PausedObservation"
  | "OraclePosted"
  | "Settled";

export interface AnchorFieldMeta {
  name: string;
  type: string;
  note: string;
}

export interface AnchorAccountMeta {
  name: string;
  seeds: string;
  summary: string;
  fields: AnchorFieldMeta[];
}

export interface AnchorInstructionMeta {
  order: string; // "①".."⑥" 핵심, "ⓐ" "ⓑ" 보조
  kind: "CORE" | "AUX";
  name: string;
  title: string;
  signer: string;
  phaseFrom: OnchainCohortPhase[];
  phaseTo: OnchainCohortPhase[];
  checks: string[];
  cpi?: string;
}

/** 금액은 모두 base unit (tUSDY 소수 6자리: 1 tUSDY = 1,000,000) */
export interface ConservationCaseMeta {
  id: string;
  label: string;
  rustTest: string;
  observedReturnBps: number;
  clearingKBps: number;
  settlementBandBps: number;
  feeShareBps: number;
  upPrincipal: number;
  downPrincipal: number;
  totalPool: number;
  upPayout: number;
  downPayout: number;
  protocolFee: number;
  dust: number;
}

export const TUSDY_DECIMALS = 6;

export const ANCHOR_PROGRAM = {
  name: "eave_vault",
  path: "programs/eave_vault",
  framework: "Anchor 0.31.1 (Rust 2021) · anchor-spl token_2022",
  status: "REFERENCE_UNAUDITED_NOT_DEPLOYED" as const,
  statusLabel: "참조 구현 · 미감사 · Devnet 미배포",
  programIdNote: "declare_id!는 anchor init 기본 자리표시자 — 배포 시 anchor keys sync로 교체",
  constants: {
    clearingTickBps: 10, // 공모 밴드 스캔 눈금 0.1%p
    maxBandTicks: 81,
    minDisputeWindowSecs: 604_800, // 7일
    permissionlessSettleGraceSecs: 2_592_000, // 이의제기 종료 + 30일
    maxFeeShareBps: 2_000, // 상한: 이자의 20% (V4.1 공시값 1,000 = 이자의 10%)
    maxAbsReturnBps: 10_000,
  },
} as const;

export const TOKEN_EXTENSIONS = {
  allowed: [
    { id: 6, name: "DefaultAccountState", note: "Frozen 필수 — KYC 통과 지갑만 해동(sRFC 37 Token ACL)" },
    { id: 26, name: "PausableConfig", note: "authority = 코호트 PDA, Pause [44,1] / Resume [44,2] CPI" },
    { id: 18, name: "MetadataPointer", note: "표시용 메타데이터" },
    { id: 19, name: "TokenMetadata", note: "표시용 메타데이터" },
  ],
  rejected: [
    { id: 28, name: "PermissionedBurn", note: "미사용: 소각은 보유자 본인 서명 상환 때만, 관측월엔 Pause가 소각까지 차단" },
    { id: 12, name: "PermanentDelegate", note: "보유자 동의 없는 이동 권한 — 허용목록 밖" },
    { id: 14, name: "TransferHook", note: "외부 프로그램 호출 경로 — 허용목록 밖" },
    { id: 1, name: "TransferFeeConfig", note: "예치액과 수령액이 달라져 원장 불일치 — 허용목록 밖" },
  ],
  source: "@solana/spl-token 0.4.15 enum 대조 (TokenInstruction.PausableExtension = 44)",
} as const;

export const ANCHOR_ACCOUNTS: AnchorAccountMeta[] = [
  {
    name: "CohortVault",
    seeds: '["cohort", authority, cohort_id]',
    summary: "회차 설정·단계·정산 결과. 에스크로 소유자이자 지분 민트의 mint·pause authority",
    fields: [
      { name: "cohort_id", type: "[u8; 32]", note: "회차 ID (예: HAEUNDAE-2027-Q1)" },
      { name: "market_id", type: "[u8; 24]", note: "마켓 ID (HAEUNDAE-1Y · BUSAN-ALL-1Y · SEOMYEON-RETAIL-1Y · BIFC-OFFICE-1Y 등)" },
      { name: "authority", type: "Pubkey", note: "Squads v4 멀티시그 볼트" },
      { name: "oracle_authority", type: "Pubkey", note: "공표치 게시 권한 (운영 권한과 분리)" },
      { name: "collateral_mint", type: "Pubkey", note: "담보(토큰화 국채)" },
      { name: "up_mint / down_mint", type: "Pubkey", note: "Token-2022 지분 민트 2종" },
      { name: "band_min_bps / band_max_bps", type: "i32", note: "공모 밴드 (0 ~ 400 = +0.0% ~ +4.0%)" },
      { name: "settlement_band_bps", type: "i32", note: "정산 밴드 B (1000 = ±10%)" },
      { name: "fee_share_bps", type: "u16", note: "수수료 (1000 = 발생 이자의 10%)" },
      { name: "clearing_k_bps", type: "i32", note: "확정 기준선 K*" },
      { name: "observed_return_bps", type: "i32", note: "최초 확정 공표 수익률 R (1회 기록)" },
      { name: "phase", type: "CohortPhase", note: "Open → Cleared/Cancelled → PausedObservation → OraclePosted → Settled" },
      { name: "oracle_posted_ts", type: "i64", note: "공표치 게시 시각 (이의제기 시작)" },
      { name: "dispute_window_secs", type: "i64", note: "604800 = 7일 이상" },
      { name: "matched_per_side", type: "u64", note: "방향별 1:1 매칭액" },
      { name: "input_sha256", type: "[u8; 32]", note: "마감 입력 해시" },
      { name: "bump", type: "u8", note: "PDA bump" },
    ],
  },
  {
    name: "DemandBook",
    seeds: '["book", cohort]',
    summary: "취소 한계 히스토그램 (0.1%p × 최대 81칸) — 마감 때 K*를 온체인에서 다시 계산",
    fields: [
      { name: "up_no_cancel / down_no_cancel", type: "u64", note: "취소 조건 없는 청약 합계" },
      { name: "up_cancel_at_tick", type: "[u64; 81]", note: "오름: K* > 한계면 취소" },
      { name: "down_cancel_at_tick", type: "[u64; 81]", note: "내림: K* < 한계면 취소" },
    ],
  },
  {
    name: "UserOrder",
    seeds: '["order", cohort, order_index]',
    summary: "청약 1건 — 신청·배정·환불 기록",
    fields: [
      { name: "owner / cohort", type: "Pubkey", note: "소유자·회차" },
      { name: "side", type: "Side", note: "Up / Down" },
      { name: "requested_amount", type: "u64", note: "신청액" },
      { name: "allocated_amount", type: "u64", note: "floor(신청 × 매칭 / 자격 총액)" },
      { name: "refunded_amount", type: "u64", note: "신청 − 배정 (버림 잔여 포함)" },
      { name: "cancel_enabled / cancel_limit_bps", type: "bool / i32", note: "자동 취소 한계" },
      { name: "settled", type: "bool", note: "배정·환불·지분 발행 완료 (만기 상환은 지분 토큰 기준)" },
    ],
  },
];

export const ANCHOR_INSTRUCTIONS: AnchorInstructionMeta[] = [
  {
    order: "①",
    kind: "CORE",
    name: "initialize_cohort",
    title: "회차 초기화",
    signer: "Squads v4",
    phaseFrom: [],
    phaseTo: ["Open"],
    checks: [
      "밴드 0.1%p 눈금·최대 81칸, 정산 밴드 0 < B ≤ 10000",
      "수수료 ≤ 이자의 20%, 이의제기 ≥ 7일",
      "지분 민트: 확장 허용목록 · DefaultAccountState=Frozen · pause authority = PDA · 공급량 0",
      "담보 TransferFee 확장 금지",
    ],
  },
  {
    order: "②",
    kind: "CORE",
    name: "submit_order",
    title: "청약 (철회 인스트럭션 없음)",
    signer: "청약자",
    phaseFrom: ["Open"],
    phaseTo: ["Open"],
    checks: ["마감 시각 전", "지분 계정 해동(KYC) 확인", "취소 한계는 밴드 안 0.1%p 눈금", "수요 장부 히스토그램 갱신"],
  },
  {
    order: "③",
    kind: "CORE",
    name: "clear_cohort",
    title: "공모 밴드 마감",
    signer: "Squads v4",
    phaseFrom: ["Open"],
    phaseTo: ["Cleared", "Cancelled"],
    checks: [
      "band_min_bps ≤ K* ≤ band_max_bps",
      "히스토그램으로 K* 온체인 재계산·일치 (불일치 시 ClearingKNotOptimal)",
      "최소 규모 미달 → Cancelled",
      "input_sha256 기록",
    ],
  },
  {
    order: "④",
    kind: "CORE",
    name: "enter_observation_pause",
    title: "관측월 일시정지",
    signer: "Squads v4",
    phaseFrom: ["Cleared"],
    phaseTo: ["PausedObservation"],
    checks: ["전 주문 finalize_order 완료", "CPI 뒤 민트 데이터에서 paused == true 재확인"],
    cpi: "Token-2022 PausableConfig::Pause [44, 1] × 2 (eaveUP, eaveDOWN) · PDA 서명",
  },
  {
    order: "⑤",
    kind: "CORE",
    name: "post_first_confirmed_oracle",
    title: "최초 확정 공표치 1회 기록",
    signer: "Oracle authority",
    phaseFrom: ["PausedObservation"],
    phaseTo: ["OraclePosted"],
    checks: ["재기록 시도 → OracleAlreadyImmutable", "수익률 ±100% 범위", "공표 원문 해시 기록"],
  },
  {
    order: "⑥",
    kind: "CORE",
    name: "settle_cohort",
    title: "보존 정산",
    signer: "Squads v4 (이의제기 종료 + 30일 뒤엔 누구나)",
    phaseFrom: ["OraclePosted"],
    phaseTo: ["Settled"],
    checks: [
      "Clock ≥ oracle_posted_ts + dispute_window_secs",
      "Resume CPI 뒤 paused == false 확인",
      "math::compute_conservation_settlement",
      "require!(up + down + fee == total_pool)",
    ],
    cpi: "Token-2022 PausableConfig::Resume [44, 2] × 2 · 수수료 transfer_checked",
  },
  {
    order: "ⓐ",
    kind: "AUX",
    name: "finalize_order",
    title: "주문별 배정·환불·지분 발행 (크랭크)",
    signer: "누구나",
    phaseFrom: ["Cleared", "Cancelled"],
    phaseTo: ["Cleared", "Cancelled"],
    checks: ["자격 판정 → floor 배정", "배정 합 ≤ 매칭액", "Cancelled면 전액 환불"],
    cpi: "transfer_checked(환불) · mint_to(지분)",
  },
  {
    order: "ⓑ",
    kind: "AUX",
    name: "redeem_shares",
    title: "지분 상환",
    signer: "지분 보유자",
    phaseFrom: ["Settled"],
    phaseTo: ["Settled"],
    checks: ["floor(남은 지급액 × 소각량 / 현재 공급량)", "마지막 상환자가 잔액 전부 → 풀 0으로 종료"],
    cpi: "burn(지분) · transfer_checked(지급)",
  },
];

export const CONSERVATION_RUST_SNIPPET = `// programs/eave_vault/src/lib.rs — math::compute_conservation_settlement (요약)
let gross    = pool - principal;                       // 운용 이자 G (u128)
let fee_base = gross * fee_share_bps as u128 / 10_000; // 이자에서만 뗀다
let net      = gross - fee_base;                       // = 2 × r_net × 매칭액
let d        = clamp(R - K, -B, B);                    // bps, i64
let up_i     = net * (B + d) as u128 / (2 * B);        // r_UP   = r_net × (1 + d/B)
let down_i   = net * (B - d) as u128 / (2 * B);        // r_DOWN = r_net × (1 − d/B)
let dust     = net - up_i - down_i;                    // 항상 0 또는 1 → 트레저리
let protocol_fee = fee_base + dust;

// settle_cohort — 온체인 강제
require!(
    (s.up_payout as u128) + (s.down_payout as u128) + (s.protocol_fee as u128)
        == total_pool as u128,
    ErrorCode::ConservationViolated
);`;

export const DUST_RULES = [
  { where: "수수료 floor(G × fee / 10000)", rule: "버림 잔여는 사용자 순이자로 남음" },
  { where: "이자 분할 두 번의 floor", rule: "잔여 0 또는 1 → 한쪽 편을 들지 않도록 트레저리" },
  { where: "담보 부족 시 원금 비례 분배", rule: "수수료 0·이자 0, 잔여 0 또는 1 → 트레저리" },
  { where: "주문 배정 floor", rule: "배정 합 ≤ 매칭액, 잔여는 해당 주문 환불에 포함" },
  { where: "상환 체감 잔액", rule: "마지막 상환자가 남은 금액 전부 → 각 방향 풀 0으로 종료" },
] as const;

const U = 1_000_000;

/** Rust 단위 테스트와 같은 값. demo는 Devnet 8단계 정산(31,296 / 30,729 / 225)과 일치 */
export const CONSERVATION_CASES: ConservationCaseMeta[] = [
  {
    id: "demo",
    label: "데모 R +5.1% · K* +2.3%",
    rustTest: "demo_plus_5_1_pct_vs_k_2_3_pct_matches_devnet_ledger",
    observedReturnBps: 510,
    clearingKBps: 230,
    settlementBandBps: 1_000,
    feeShareBps: 1_000,
    upPrincipal: 30_000 * U,
    downPrincipal: 30_000 * U,
    totalPool: 62_250 * U,
    upPayout: 31_296 * U,
    downPayout: 30_729 * U,
    protocolFee: 225 * U,
    dust: 0,
  },
  {
    id: "down30",
    label: "극단 하락 −30%",
    rustTest: "extreme_down_minus_30_pct_up_interest_zero_principal_returned",
    observedReturnBps: -3_000,
    clearingKBps: 230,
    settlementBandBps: 1_000,
    feeShareBps: 1_000,
    upPrincipal: 30_000 * U,
    downPrincipal: 30_000 * U,
    totalPool: 62_250 * U,
    upPayout: 30_000 * U,
    downPayout: 32_025 * U,
    protocolFee: 225 * U,
    dust: 0,
  },
  {
    id: "flat",
    label: "보합 0%",
    rustTest: "flat_zero_pct_return",
    observedReturnBps: 0,
    clearingKBps: 230,
    settlementBandBps: 1_000,
    feeShareBps: 1_000,
    upPrincipal: 30_000 * U,
    downPrincipal: 30_000 * U,
    totalPool: 62_250 * U,
    upPayout: 30_779_625_000,
    downPayout: 31_245_375_000,
    protocolFee: 225 * U,
    dust: 0,
  },
  {
    id: "up30",
    label: "극단 급등 +30%",
    rustTest: "extreme_up_plus_30_pct_down_interest_zero_principal_returned",
    observedReturnBps: 3_000,
    clearingKBps: 230,
    settlementBandBps: 1_000,
    feeShareBps: 1_000,
    upPrincipal: 30_000 * U,
    downPrincipal: 30_000 * U,
    totalPool: 62_250 * U,
    upPayout: 32_025 * U,
    downPayout: 30_000 * U,
    protocolFee: 225 * U,
    dust: 0,
  },
  {
    id: "zeroRate",
    label: "국채 금리 0% (수수료 0)",
    rustTest: "zero_treasury_rate_means_zero_fee_and_fee_never_touches_principal",
    observedReturnBps: 510,
    clearingKBps: 230,
    settlementBandBps: 1_000,
    feeShareBps: 1_000,
    upPrincipal: 30_000 * U,
    downPrincipal: 30_000 * U,
    totalPool: 60_000 * U,
    upPayout: 30_000 * U,
    downPayout: 30_000 * U,
    protocolFee: 0,
    dust: 0,
  },
  {
    id: "oddDust",
    label: "홀수 금액 dust 1",
    rustTest: "odd_amount_dust_is_bounded_and_routed_to_protocol_bucket",
    observedReturnBps: 333,
    clearingKBps: 0,
    settlementBandBps: 1_000,
    feeShareBps: 1_000,
    upPrincipal: U,
    downPrincipal: U,
    totalPool: 2 * U + 1_112,
    upPayout: 1_000_667,
    downPayout: 1_000_333,
    protocolFee: 112,
    dust: 1,
  },
  {
    id: "oneEok",
    label: "방향별 1억 tUSDY 대형 풀",
    rustTest: "one_eok_token_pool_uses_u128_without_overflow",
    observedReturnBps: 510,
    clearingKBps: 230,
    settlementBandBps: 1_000,
    feeShareBps: 1_000,
    upPrincipal: 100_000_000 * U,
    downPrincipal: 100_000_000 * U,
    totalPool: 207_500_000 * U,
    upPayout: 104_320_000 * U,
    downPayout: 102_430_000 * U,
    protocolFee: 750_000 * U,
    dust: 0,
  },
  {
    id: "shortfall",
    label: "담보 부족 (원금 비례 분배)",
    rustTest: "collateral_shortfall_shares_loss_pro_rata_with_no_fee",
    observedReturnBps: 510,
    clearingKBps: 230,
    settlementBandBps: 1_000,
    feeShareBps: 1_000,
    upPrincipal: 30_000 * U,
    downPrincipal: 30_000 * U,
    totalPool: 59_400 * U,
    upPayout: 29_700 * U,
    downPayout: 29_700 * U,
    protocolFee: 0,
    dust: 0,
  },
];

/** 정수(BigInt)로 보존식 확인: up + down + fee == total_pool */
export function conservationHolds(c: ConservationCaseMeta): boolean {
  return BigInt(c.upPayout) + BigInt(c.downPayout) + BigInt(c.protocolFee) === BigInt(c.totalPool);
}

export const DEVNET_VS_MAINNET = [
  { item: "실행 주체", devnet: "운영자 키 서명 스크립트 8단계", mainnet: "Anchor 프로그램 PDA (규칙 통과 시에만 서명)" },
  { item: "담보 보관", devnet: "운영자 토큰 계정", mainnet: "코호트 PDA 소유 에스크로" },
  { item: "기준선 K*", devnet: "오프체인 계산 → 메모", mainnet: "히스토그램으로 온체인 재계산·일치 검증" },
  { item: "관측월 정지", devnet: "운영자 키로 Pause", mainnet: "PDA가 CPI로 Pause 후 상태 재확인" },
  { item: "공표치", devnet: "메모 1건", mainnet: "1회 불변 기록 + 원문 해시" },
  { item: "이의제기 7일", devnet: "메모로 고지", mainnet: "settle_cohort가 시계로 강제" },
  { item: "보존 정산", devnet: "고정 금액 이체", mainnet: "정수 정산 + require! 보존식" },
  { item: "KYC", devnet: "운영자 키로 Thaw", mainnet: "sRFC 37 Token ACL 허용목록 게이트" },
  { item: "운영 권한", devnet: "단일 키", mainnet: "Squads v4 멀티시그 + 공표 권한 분리" },
] as const;

export const ANCHOR_VERIFICATION = {
  date: "2026-12-09",
  toolchain: "rustc 1.99.1 · x86_64-pc-windows-gnu · anchor-lang/anchor-spl =0.31.1",
  pureModules: { command: "rustc --edition 2021 --test (math + token2022_ext 구간)", passed: 22, failed: 0 },
  fullCrate: { command: "cargo test --lib", passed: 23, failed: 0, note: "22개 + declare_id!의 test_id" },
  idlBuild: { command: "cargo test --lib --features idl-build", passed: 34, failed: 0 },
  notRun: ["anchor build / cargo build-sbf (이 PC에 Solana·Anchor CLI 없음)", "온체인 통합 테스트 (LiteSVM/bankrun)", "외부 보안 감사"],
} as const;
