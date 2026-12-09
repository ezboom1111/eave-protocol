# eave_vault — Eave V4.1 Anchor PDA 코호트 볼트 (참조 구현)

> **투명성 고지**
> 해커톤 Devnet 라이브 검증은 운영자 서명 네이티브 Token-2022 8단계로 실행하며, 본 `programs/eave_vault`는 메인넷 전환 및 외부 보안 감사(Audit) 대비용 Anchor PDA 볼트 참조 구현입니다(미감사·Devnet 미배포).

| 항목 | 상태 |
|---|---|
| 프레임워크 | Anchor `0.31.1` (Rust 2021), `anchor-spl` `token_2022` |
| 감사 | **미감사** — 외부 감사 전 메인넷 사용 금지 |
| 배포 | **Devnet·Mainnet 모두 미배포** (`declare_id!`는 `anchor init` 기본 자리표시자) |
| 단위 테스트 | 22개 (`math` 17 + `token2022_ext` 5), 결과는 [7장](#7-테스트와-재현-방법) |
| 통합 테스트 | 없음 (LiteSVM/bankrun 통합 테스트는 감사 전 과제) |

데모 화면과 Devnet 증명(`scripts/run-devnet-9steps.mjs`)은 커스텀 프로그램 없이 네이티브 Token-2022 확장과 운영자 서명으로 돌아간다. 이 폴더는 그 운영자 서명 단계를 **PDA가 규칙대로만 움직이는 온체인 프로그램**으로 바꿀 때의 설계와 코드다.

---

## 1. 아키텍처

```mermaid
flowchart LR
    subgraph Users["KYC 통과 지갑 (비미국·비한국)"]
        U1["오름 청약자"]
        U2["내림 청약자"]
    end

    subgraph Program["eave_vault (Anchor)"]
        CV["CohortVault PDA<br/>seeds: cohort · authority · cohort_id"]
        DB["DemandBook PDA<br/>취소 한계 히스토그램 (0.1%p × 최대 81칸)"]
        UO["UserOrder PDA<br/>seeds: order · cohort · index"]
        ES["Escrow 토큰 계정 PDA<br/>담보(토큰화 국채)"]
    end

    subgraph T22["Token-2022 지분 민트"]
        UP["eaveUP<br/>DefaultAccountState=Frozen<br/>PausableConfig(authority=PDA)"]
        DN["eaveDOWN<br/>DefaultAccountState=Frozen<br/>PausableConfig(authority=PDA)"]
    end

    SQ["Squads v4 볼트<br/>(authority)"] -->|clear · pause · settle| CV
    OR["Oracle authority<br/>(운영 권한과 분리)"] -->|최초 확정치 1회| CV
    ACL["sRFC 37 Token ACL<br/>MintConfig PDA = freeze authority<br/>Gate: ABL 허용목록"] -.->|KYC 지갑 해동| UP & DN
    U1 & U2 -->|submit_order| UO
    U1 & U2 -->|담보 예치| ES
    CV -->|mint authority| UP & DN
    CV -->|Pause/Resume CPI ·  O(1)| UP & DN
    CV -->|수수료| TR["Treasury"]
```

```text
 상태 기계 (CohortPhase)

 Open ──clear_cohort──▶ Cleared ──enter_observation_pause──▶ PausedObservation
  │                       │ finalize_order × N                     │
  │                       │ (배정·초과분 환불·지분 1:1 발행)          │ post_first_confirmed_oracle
  └─(최소 규모 미달)─▶ Cancelled ─finalize_order─▶ 전액 환불          ▼ (1회, 재기록 불가)
                                    Settled ◀──settle_cohort── OraclePosted
                                      │   (7일 경과 → Resume → 보존식 강제)
                                      ▼
                                redeem_shares (지분 소각 → 원금+이자)
```

권한은 세 갈래로 나눴다.

- **Squads v4 볼트(authority)**: 마감 제안, 관측월 정지, 정산 실행. 직접 자금을 옮길 수는 없다.
- **코호트 PDA**: 에스크로 소유자, 지분 민트의 mint·pause authority. 프로그램 규칙을 통과한 경우에만 서명한다.
- **Oracle authority**: 최초 확정 공표치 1회 게시만 할 수 있다.

---

## 2. 인스트럭션 (핵심 6 + 주문 단위 보조 2)

| # | 인스트럭션 | 서명자 | 단계 전이 | 핵심 검증 |
|---|---|---|---|---|
| ① | `initialize_cohort` | Squads | → `Open` | 밴드 0.1%p 눈금 정렬·최대 81칸, 정산 밴드 `0 < B ≤ 10000`, 수수료 ≤ 이자의 20%(공시 10%), 이의제기 ≥ 7일, 지분 민트 TLV 허용목록·`Frozen`·pause authority = PDA, 담보 TransferFee 금지, `market_id` 24바이트 |
| ② | `submit_order` | 청약자 | `Open` 유지 | 마감 시각 전, `order_index == order_count`, 최소 금액, 지분 계정 해동(KYC) 확인, 취소 한계는 밴드 안 0.1%p 눈금. **철회 인스트럭션 없음** |
| ③ | `clear_cohort` | Squads | `Open → Cleared / Cancelled` | `band_min ≤ K* ≤ band_max`, 히스토그램으로 **K*를 온체인에서 다시 계산해 일치 확인**, 매칭액 < 최소 규모면 `Cancelled`, `input_sha256` 기록 |
| ④ | `enter_observation_pause` | Squads | `Cleared → PausedObservation` | 전 주문 `finalize_order` 완료, eaveUP·eaveDOWN에 `Pause` CPI(`[44, 1]`), CPI 뒤 민트 데이터에서 `paused == true` 재확인 |
| ⑤ | `post_first_confirmed_oracle` | Oracle | `PausedObservation → OraclePosted` | 이미 게시됐으면 `OracleAlreadyImmutable`, 수익률 ±100% 범위, 공표 원문 해시 기록, `oracle_posted_ts = now` |
| ⑥ | `settle_cohort` | Squads (이의제기 종료 + 30일 뒤엔 누구나) | `OraclePosted → Settled` | `now ≥ oracle_posted_ts + dispute_window_secs`, `Resume` CPI(`[44, 2]`) 뒤 `paused == false` 확인, `math::compute_conservation_settlement`, `require!(up + down + fee == total_pool)`, 수수료 트레저리 이체 |
| ⓐ | `finalize_order` | 누구나(크랭크) | `Cleared`/`Cancelled` 안에서 | 자격 판정 → `floor(신청 × 매칭 / 자격 총액)` 배정, 나머지 환불, 지분 발행. 배정 합 ≤ 매칭액 방어 검사 |
| ⓑ | `redeem_shares` | 지분 보유자 | `Settled` 안에서 | 지분 소각 → `floor(남은 지급액 × 소각량 / 현재 공급량)` 지급, 마지막 상환자가 잔액 전부 수령 |

보조 인스트럭션을 둔 이유: 주문 수에 상한이 없어 한 트랜잭션에서 모든 주문을 배정·환불할 수 없다. 자금은 주문 소유자 계정으로만 가므로 크랭크 실행자에게 권한이 필요 없다.

**모집 중 철회를 일부러 막았다.** 마감 직전 수요를 보고 빠지는 스나이핑을 막으려는 것이다. 대신 청약 시점에 "기준선이 X를 넘으면(오름)/밑돌면(내림) 자동 취소·전액 환불" 한계를 온체인에 남긴다.

---

## 3. 보존 불변식과 dust 처리

부동소수점은 쓰지 않는다. 비율은 bps(1/10,000) 정수, 금액은 `u64` base unit, 중간 곱은 `u128`이다.

```rust
// G = total_pool − (P_up + P_down)  ≥ 0 인 경우
let fee_base   = G * fee_share_bps / 10_000;            // 이자에서만 뗀다
let net        = G - fee_base;                          // = 2 × r_net × 매칭액
let d          = clamp(R - K, -B, +B);                  // bps
let up_i       = net * (B + d) / (2 * B);               // r_UP   = r_net × (1 + d/B)
let down_i     = net * (B - d) / (2 * B);               // r_DOWN = r_net × (1 − d/B)
let dust       = net - up_i - down_i;                   // 항상 0 또는 1
let protocol_fee = fee_base + dust;
// up_payout = P_up + up_i,  down_payout = P_down + down_i
require!(up_payout + down_payout + protocol_fee == total_pool);   // 온체인 강제
```

| 반올림 지점 | 규칙 | 잔여가 가는 곳 |
|---|---|---|
| 수수료 `floor(G × fee / 10000)` | 수수료 쪽을 버림 | 사용자 순이자에 남음 |
| 이자 분할 두 번의 `floor` | 잔여는 수학적으로 0 또는 1 | 어느 쪽 편도 들지 않도록 트레저리(수수료 버킷) |
| 담보 부족 시 원금 비례 분배 | 수수료 0, 이자 0 | 잔여(0 또는 1)는 같은 규칙으로 트레저리 |
| 주문 배정 `floor(신청 × 매칭 / 자격 총액)` | 배정 합 ≤ 매칭액 | 해당 주문의 환불액에 포함 |
| 상환 체감 잔액 | 마지막 상환자가 남은 금액 전부 | 각 방향 풀이 정확히 0으로 끝남 |

**오버플로 한계.** `net < 2^64`, `(B ± d) ≤ 2B ≤ 20,000 < 2^15`이므로 곱은 `2^79` 미만이다. 원금 비례 분배의 `pool × P`는 `(2^64 − 1)^2 < 2^128`이다. 모든 곱은 `checked_mul`로 한 번 더 막고, 원금 합이 `u64`를 넘는 입력(온체인에서는 불가능)은 입구에서 거절한다. 릴리스 프로필도 `overflow-checks = true`다.

**담보 손실 분기.** 정산 시점 에스크로 잔액이 배정 원금보다 작으면(담보 국채·발행사 신용 사건 등) 수수료와 이자는 0이 되고 남은 잔액을 원금 비율로 나눈다. 이 구조에도 담보 신용위험이 있다는 뜻이며, 코드는 그 경우를 숨기지 않고 `principal_shortfall`로 기록한다.

---

## 4. 공모 밴드 마감을 온체인에서 다시 계산

`submit_order`가 취소 한계를 `DemandBook`의 0.1%p 눈금 히스토그램에 더해 둔다. `clear_cohort`는 밴드 전체를 O(눈금 수)로 스캔한다.

- 오름 자격(K) = 무조건 오름 + Σ{한계 ≥ K} (접미 합)
- 내림 자격(K) = 무조건 내림 + Σ{한계 ≤ K} (접두 합)
- 매칭(K) = min(오름 자격, 내림 자격) 최대 → 동률이면 밴드 중앙에 가까운 K → 그래도 같으면 낮은 K

이 규칙은 웹 워크스페이스 엔진 `src/lib/cohort-engine.ts`의 `computeElasticClearing`과 같다. 테스트 `onchain_band_scan_reproduces_workspace_engine_k_plus_2_3_pct`가 워크스페이스 기본 장부 7건으로 **K\* = +2.3%, 오름 자격 15,000 · 내림 자격 10,500 · 매칭 10,500**이 나오는지 확인한다. 운영자가 다른 K\*를 제안하면 `ClearingKNotOptimal`로 실패한다.

---

## 5. Devnet 네이티브 데모와 메인넷 Anchor 볼트 비교

| 항목 | 해커톤 Devnet 데모 (실행함) | 메인넷 Anchor 볼트 (이 폴더, 미배포) |
|---|---|---|
| 실행 주체 | 운영자 키 서명 스크립트 8단계 | Anchor 프로그램 PDA, 규칙 통과 시에만 서명 |
| 담보 보관 | 운영자 토큰 계정 | 코호트 PDA 소유 에스크로 |
| 기준선 K\* | 오프체인 엔진 계산 → 메모 기록 | 히스토그램으로 온체인 재계산·일치 검증 |
| 청약 기록 | Memo Program 문자열 | `UserOrder` PDA (금액·취소 한계·배정·환불) |
| 관측월 정지 | 운영자 키로 `PausableConfig::Pause` | 코호트 PDA가 CPI로 Pause, 뒤이어 상태 재확인 |
| 공표치 | 메모 1건 | `post_first_confirmed_oracle` 1회 불변 기록 + 원문 해시 |
| 이의제기 7일 | 메모로 고지 | `settle_cohort`가 시계로 강제 |
| 보존 정산 | 스크립트에서 계산한 고정 금액 이체 | `math` 정수 정산 + `require!` 보존식 |
| KYC | 운영자 키로 Thaw | sRFC 37 Token ACL 게이트(허용목록)로 해동 |
| 운영 권한 | 단일 키 | Squads v4 멀티시그 + 공표 권한 분리 |
| 감사 | 해당 없음 (데모) | 미감사, 외부 감사 대상 |

---

## 6. PermissionedBurn 미사용 이유

지분 민트에는 `DefaultAccountState::Frozen`과 `PausableConfig`만 둔다. 프로그램은 `PermissionedBurn`(확장 번호 28)이 붙은 민트를 초기화 단계에서 거절하고, 테스트 `permissioned_burn_and_other_privileged_extensions_are_rejected`가 이를 확인한다.

1. **필요가 없다.** 소각은 정산 뒤 `redeem_shares`에서 보유자 본인 서명으로만 일어난다. 관측월 동안은 `Pause`가 전송·발행·소각을 한꺼번에 막는다(Devnet 실측 `0x43`). 소각 권한 키를 하나 더 두면 감사할 특권 키만 늘어난다.
2. **조합성.** 12-08 레드팀 점검에서 Kamino klend `constraints.rs`(2026-02-26 기준)의 허용 확장 목록을 확인했다. `DefaultAccountState`·`Pausable`은 들어 있고 `PermissionedBurn`은 없었다. 대출 프로토콜 담보로 쓸 가능성을 닫지 않으려고 뺐다.
3. **O(1) 정지.** 계정 수천 개를 하나씩 동결하는 대신 민트 단위 스위치 하나로 정지한다. 네이티브 데모 실측은 Pause 명령 1개 약 1,683 CU다.

같은 이유로 `PermanentDelegate`(12)·`TransferHook`(14)·`TransferFeeConfig`(1)도 허용목록 밖이다. 허용목록은 `DefaultAccountState`(6)·`PausableConfig`(26)·`MetadataPointer`(18)·`TokenMetadata`(19) 네 개뿐이다.

Pause/Resume 명령 바이트 `[44, 1]`/`[44, 2]`와 확장 번호는 저장소 `node_modules/@solana/spl-token`(0.4.15)의 `TokenInstruction.PausableExtension = 44`, `ExtensionType.PausableConfig = 26`, `PermissionedBurn = 28`과 대조했다. anchor-spl 0.31에는 Pausable CPI 빌더가 없어 `invoke_signed`로 직접 조립한다.

---

## 7. 테스트와 재현 방법

### 순수 모듈만 (`rustc --test`, Anchor 없이 몇 초)

`math`·`token2022_ext`는 `src/lib.rs`의 `BEGIN PURE MODULES` ~ `END PURE MODULES` 구간에 있고 외부 크레이트를 쓰지 않는다.

```bash
cd programs/eave_vault
sed -n '/==== BEGIN PURE MODULES/,/==== END PURE MODULES/p' src/lib.rs > /tmp/eave_pure.rs
rustc --edition 2021 --test /tmp/eave_pure.rs -o /tmp/eave_pure_tests
/tmp/eave_pure_tests
```

Windows GNU 툴체인에서 사용자 경로에 한글이 있으면 링커가 라이브러리를 못 찾을 수 있다. 그럴 땐 `-C linker=<영문 경로의 gcc.exe>`를 붙인다.

### 전체 크레이트 (`cargo test`, Anchor 0.31.1 포함)

```bash
cd programs/eave_vault
cargo test --lib
```

### 실행 결과 (2026-12-09, rustc 1.99.1 · x86_64-pc-windows-gnu)

- `rustc --test` 순수 모듈: **22 passed, 0 failed**
- `cargo test --lib` 전체 크레이트(anchor-lang·anchor-spl 0.31.1 실제 컴파일): **23 passed, 0 failed** (22개 + `declare_id!`가 만드는 `test_id`)
- `cargo test --lib --features idl-build`: **34 passed** (Anchor가 계정·이벤트·타입마다 만드는 IDL 빌드 테스트 포함)
- `cargo build --release`(overflow-checks 켬): 성공
- `cargo clippy --lib --tests`: 이 크레이트 코드 경고 0 (아래 부록의 Anchor 매크로 경고 1건 제외)
- **실행하지 못한 것**: `anchor build` / `cargo build-sbf`(이 PC에 Solana·Anchor CLI 없음), 온체인 통합 테스트

| 과업 요구 | 테스트 |
|---|---|
| 극단 하락 −30% | `extreme_down_minus_30_pct_up_interest_zero_principal_returned` |
| 보합 0% | `flat_zero_pct_return` |
| 데모 +5.1%, K\* +2.3% | `demo_plus_5_1_pct_vs_k_2_3_pct_matches_devnet_ledger` (31,296 / 30,729 / 225) |
| 극단 급등 +30% | `extreme_up_plus_30_pct_down_interest_zero_principal_returned` |
| 국채 금리 0% | `zero_treasury_rate_means_zero_fee_and_fee_never_touches_principal` |
| 홀수 금액 dust | `odd_amount_dust_is_bounded_and_routed_to_protocol_bucket` |
| 1억 단위 대형 풀 | `one_eok_token_pool_uses_u128_without_overflow`, `near_u64_max_pool_stays_exact` |
| 담보 부족 | `collateral_shortfall_shares_loss_pro_rata_with_no_fee` |
| 무작위 1만 건 | `deterministic_fuzz_10k_cases_conservation_dust_and_monotonicity` (보존식·dust ≤ 1·이자 바닥 0·R 단조성) |
| 공모 밴드 마감 | `onchain_band_scan_reproduces_workspace_engine_k_plus_2_3_pct`, `band_scan_tie_prefers_band_center`, `clearing_validation_band_optimality_and_min_size` |
| 취소 한계·배정 | `eligibility_cancel_limits_and_grid_rules` |
| 상환 | `declining_balance_redemption_drains_side_pool_exactly` |
| 설정·공표치 범위 | `config_and_oracle_sanity_checks` |
| 멀티 마켓 ID | `multi_market_ids_fit_24_bytes` (`busan-markets.ts` 7종) |
| Token-2022 확장 | `token2022_ext::tests` 5개 |

---

## 8. 감사 체크리스트

### Squads v4

- [x] `authority`는 서명자(Signer)로만 받고 `has_one = authority`로 묶음. Squads 볼트 PDA가 vault transaction으로 서명하는 구성을 가정
- [x] 공표치 게시 권한(`oracle_authority`)을 운영 권한과 분리
- [x] 운영자 부재 대비: 이의제기 종료 + 30일(`PERMISSIONLESS_SETTLE_GRACE_SECS`) 뒤 누구나 `settle_cohort` 실행 가능
- [ ] 멀티시그 임계값·타임락·멤버 구성 결정과 문서화
- [ ] Squads config authority 처리(비활성화 여부) 결정

### sRFC 37 Token ACL

- [x] 지분 민트 `DefaultAccountState = Frozen` 필수, `submit_order`에서 지분 계정 해동 여부 확인
- [ ] 지분 민트 freeze authority를 Token ACL MintConfig PDA로 이전 ([Solana 문서](https://solana.com/developers/guides/advanced/acl): Token ACL은 freeze authority를 MintConfig PDA로 옮기고 Gate 프로그램 승인 시 사용자가 스스로 해동)
- [ ] Gate 프로그램 선택: ABL(Allow Block List) 허용목록 모드 + 비미국·비한국 KYC 기준
- [ ] 청약 뒤 계정이 다시 동결되면 `finalize_order`·`redeem_shares`가 막힘. 제재 동결 시 처리 절차 필요

### 이의제기 7일

- [x] `MIN_DISPUTE_WINDOW_SECS = 604_800` 미만 설정 거절
- [x] `settle_cohort`가 `oracle_posted_ts + dispute_window_secs`를 `checked_add`로 계산해 시계로 강제
- [x] 공표치 재기록 시도는 `OracleAlreadyImmutable`
- [ ] 이의가 받아들여졌을 때의 처리 경로(예: 멀티시그 승인 무효화 → 중립 정산) 미구현. 지금은 정산을 늦추는 효과뿐

### 코드에 반영한 항목

- [x] PDA seeds·bump 저장, 토큰 프로그램 소유 확인(`mint::token_program`, `token::token_program`)
- [x] 지분 민트 확장 허용목록, 공급량 0·mint authority = PDA·소수 자릿수 일치
- [x] K\* 온체인 재계산, 배정 합 ≤ 매칭액, 보존식 `require!`
- [x] 정산 기준 공급량을 민트 계정에서 직접 읽음: 누가 지분을 임의 소각해도 정산이 멈추지 않음
- [x] Pause/Resume CPI 뒤 민트 원본 데이터로 상태 재확인

### 남은 과제 (감사 전 필수)

- [ ] LiteSVM 또는 bankrun 통합 테스트 (지금은 순수 함수 단위 테스트만 있음)
- [ ] `anchor build`(SBF) 빌드, IDL 생성, 프로그램 ID 확정
- [ ] `Cleared` 뒤 운영자가 정지를 실행하지 않을 때의 탈출 경로(타임락 취소)
- [ ] 정산 뒤 에스크로로 들어온 토큰 회수 경로
- [ ] 담보 민트의 다른 Token-2022 확장(PermanentDelegate 등) 정책
- [ ] `order_index` 순번 방식은 동시 청약 시 한쪽이 재시도해야 함. 처리량 목표에 맞춰 재검토
- [ ] 외부 보안 감사

---

## 9. 파일

```text
programs/eave_vault/
├── Cargo.toml     # anchor-lang / anchor-spl =0.31.1 고정, overflow-checks
├── README.md
└── src/lib.rs     # 프로그램 + math + token2022_ext (+ 단위 테스트)
```

UI 메타데이터: `src/lib/anchor-contract-meta.ts` (Solana 탭에서 계정 구조·인스트럭션·보존식 스니펫·테스트 결과를 보여 줄 때 쓰는 정적 데이터).

---

## 부록: cargo test 결과

2026-12-09, rustc 1.99.1 (x86_64-pc-windows-gnu), anchor-lang·anchor-spl `=0.31.1`, spl-token-2022 6.0.0.

```text
running 23 tests
test math::tests::band_scan_tie_prefers_band_center ... ok
test math::tests::clearing_validation_band_optimality_and_min_size ... ok
test math::tests::collateral_shortfall_shares_loss_pro_rata_with_no_fee ... ok
test math::tests::config_and_oracle_sanity_checks ... ok
test math::tests::declining_balance_redemption_drains_side_pool_exactly ... ok
test math::tests::demo_plus_5_1_pct_vs_k_2_3_pct_matches_devnet_ledger ... ok
test math::tests::deterministic_fuzz_10k_cases_conservation_dust_and_monotonicity ... ok
test math::tests::eligibility_cancel_limits_and_grid_rules ... ok
test math::tests::extreme_down_minus_30_pct_up_interest_zero_principal_returned ... ok
test math::tests::extreme_up_plus_30_pct_down_interest_zero_principal_returned ... ok
test math::tests::flat_zero_pct_return ... ok
test math::tests::multi_market_ids_fit_24_bytes ... ok
test math::tests::near_u64_max_pool_stays_exact ... ok
test math::tests::odd_amount_dust_is_bounded_and_routed_to_protocol_bucket ... ok
test math::tests::one_eok_token_pool_uses_u128_without_overflow ... ok
test math::tests::onchain_band_scan_reproduces_workspace_engine_k_plus_2_3_pct ... ok
test math::tests::zero_treasury_rate_means_zero_fee_and_fee_never_touches_principal ... ok
test test_id ... ok
test token2022_ext::tests::malformed_and_base_only_layouts ... ok
test token2022_ext::tests::missing_or_misconfigured_extensions_are_rejected ... ok
test token2022_ext::tests::pausable_instruction_bytes_match_spl_token_js ... ok
test token2022_ext::tests::permissioned_burn_and_other_privileged_extensions_are_rejected ... ok
test token2022_ext::tests::valid_share_mint_frozen_default_plus_pausable_passes ... ok

test result: ok. 23 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out
```

남은 컴파일 경고 1건은 Anchor 0.31.1 `#[program]` 매크로가 생성한 코드의 `AccountInfo::realloc` 사용 경고(solana-program 2.x에서 deprecated)이며 이 크레이트 코드에서 나온 것이 아니다.

작업 중 테스트가 잡아낸 것: 원금 합이 `u64`를 넘는 입력에서 부족분 필드가 넘치는 경로가 있었다. 온체인에서는 생길 수 없는 입력이지만, 계산 도중이 아니라 입구에서 `Overflow`로 거절하도록 고쳤다(`near_u64_max_pool_stays_exact`).
