//! # eave_vault — Eave Protocol V4.1 Anchor PDA 코호트 볼트 (참조 구현)
//!
//! > **투명성 고지**: 해커톤 Devnet 라이브 검증은 운영자 서명 네이티브 Token-2022 8단계로
//! > 실행하며, 본 `programs/eave_vault`는 메인넷 전환 및 외부 보안 감사(Audit) 대비용
//! > Anchor PDA 볼트 참조 구현입니다(미감사·Devnet 미배포).
//!
//! ## 모듈 구성
//! - [`eave_vault`]     : 6대 핵심 인스트럭션 + 주문 단위 보조 인스트럭션 2개 (Anchor 0.31 규약)
//! - [`math`]           : 순수 Rust 정수 보존 정산·공모 밴드 마감 모듈 (Anchor 의존 0, 부동소수점 0)
//! - [`token2022_ext`]  : Token-2022 민트 확장(TLV) 검증. `DefaultAccountState::Frozen` +
//!   `PausableConfig`만 허용하고 `PermissionedBurn`·`PermanentDelegate` 등은 거절
//!
//! `math`·`token2022_ext`는 `BEGIN PURE MODULES` ~ `END PURE MODULES` 구간에 모여 있어
//! 이 구간만 잘라 `rustc --edition 2021 --test`로 단독 컴파일·테스트할 수 있다 (README 참고).
//!
//! ## 상태 기계
//! ```text
//!  Open ──clear_cohort──▶ Cleared ──enter_observation_pause──▶ PausedObservation
//!   │                        │ (finalize_order: 배정·환불·지분 발행)   │
//!   │                        ▼                                       │ post_first_confirmed_oracle
//!   └──(최소 규모 미달)──▶ Cancelled ─finalize_order─▶ 전액 환불        ▼ (1회 불변 기록)
//!                                     Settled ◀──settle_cohort── OraclePosted
//!                                        │      (7일 이의제기 경과 + Resume + 보존식 강제)
//!                                        ▼
//!                                  redeem_shares (지분 소각 → 원금+이자 수령)
//! ```

#![allow(clippy::result_large_err)]

use anchor_lang::prelude::*;
use anchor_lang::solana_program::instruction::{AccountMeta, Instruction};
use anchor_lang::solana_program::program::invoke_signed;
use anchor_lang::solana_program::program_option::COption;
use anchor_spl::token_2022::Token2022;
use anchor_spl::token_interface::{
    self, Burn, Mint, MintTo, TokenAccount, TokenInterface, TransferChecked,
};

// 자리표시자 프로그램 ID (`anchor init` 기본값). 미배포 상태이며, 배포 시 `anchor keys sync`로 교체한다.
declare_id!("Fg6PaFpoGXkYsidMpWTK6W2BeZ7FEfcYkg476zPFsLnS");

// ---------------------------------------------------------------------------
// 상수
// ---------------------------------------------------------------------------

pub const COHORT_SEED: &[u8] = b"cohort";
pub const BOOK_SEED: &[u8] = b"book";
pub const ESCROW_SEED: &[u8] = b"escrow";
pub const ORDER_SEED: &[u8] = b"order";

/// 이의제기 기간 하한: 7일 (604,800초). 초기화 시 이보다 짧게 설정할 수 없다.
pub const MIN_DISPUTE_WINDOW_SECS: i64 = 604_800;
/// 운영자(Squads) 부재 대비 탈출구: 이의제기 종료 + 30일이 지나면 누구나 정산을 실행할 수 있다.
pub const PERMISSIONLESS_SETTLE_GRACE_SECS: i64 = 2_592_000;
/// 프로토콜 수수료 상한: 발생 이자의 20%. (V4.1 공시값은 1,000 bps = 이자의 10%)
pub const MAX_FEE_SHARE_BPS: u16 = 2_000;

pub use math::{CLEARING_TICK_BPS, MAX_BAND_TICKS};

// ---------------------------------------------------------------------------
// 프로그램
// ---------------------------------------------------------------------------

#[program]
pub mod eave_vault {
    use super::*;

    /// ① 코호트 초기화 — 멀티 마켓(`market_id`) + 공모 밴드·정산 밴드·수수료(이자의 10%)·
    /// 최소 규모·7일 이의제기 기간을 고정하고, 지분 민트 2종의 확장 구성을 온체인에서 검증한다.
    ///
    /// 지분 민트(eaveUP/eaveDOWN)는 클라이언트가 미리 만든다:
    /// mint authority = 코호트 PDA, `PausableConfig` authority = 코호트 PDA,
    /// `DefaultAccountState = Frozen`, freeze authority = sRFC 37 Token ACL MintConfig PDA
    /// (전환 전 임시로 Squads v4 볼트). 이 함수는 그 구성을 확인만 하고 바꾸지 않는다.
    pub fn initialize_cohort(
        ctx: Context<InitializeCohort>,
        params: InitializeCohortParams,
    ) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;

        math::validate_cohort_config(
            params.band_min_bps,
            params.band_max_bps,
            params.settlement_band_bps,
            params.fee_share_bps,
        )
        .map_err(ErrorCode::from)?;
        require!(params.fee_share_bps <= MAX_FEE_SHARE_BPS, ErrorCode::InvalidFeeShare);
        require!(
            params.dispute_window_secs >= MIN_DISPUTE_WINDOW_SECS,
            ErrorCode::InvalidDisputeWindow
        );
        require!(params.subscription_close_ts > now, ErrorCode::InvalidTimestamp);
        require!(
            params.min_matched_per_side > 0 && params.min_order_amount > 0,
            ErrorCode::ZeroAmount
        );
        require_keys_neq!(
            params.oracle_authority,
            Pubkey::default(),
            ErrorCode::InvalidOracleAuthority
        );
        require!(params.market_id[0] != 0, ErrorCode::InvalidMarketId);

        let cohort_key = ctx.accounts.cohort.key();
        let up_key = ctx.accounts.up_mint.key();
        let down_key = ctx.accounts.down_mint.key();
        let collateral_key = ctx.accounts.collateral_mint.key();
        require_keys_neq!(up_key, down_key, ErrorCode::InvalidShareMint);
        require_keys_neq!(up_key, collateral_key, ErrorCode::InvalidShareMint);
        require_keys_neq!(down_key, collateral_key, ErrorCode::InvalidShareMint);

        let collateral_decimals = ctx.accounts.collateral_mint.decimals;
        validate_share_mint_account(&ctx.accounts.up_mint, &cohort_key, collateral_decimals)?;
        validate_share_mint_account(&ctx.accounts.down_mint, &cohort_key, collateral_decimals)?;

        // 담보가 Token-2022 민트라면 TransferFee 확장 금지 (예치 요청액 ≠ 에스크로 수령액 → 원장 불일치)
        {
            let collateral_info = ctx.accounts.collateral_mint.to_account_info();
            if *collateral_info.owner == Token2022::id() {
                let data = collateral_info.try_borrow_data()?;
                let has_fee =
                    token2022_ext::has_extension(&data, token2022_ext::EXT_TRANSFER_FEE_CONFIG)
                        .map_err(ErrorCode::from)?;
                require!(!has_fee, ErrorCode::CollateralTransferFeeNotAllowed);
            }
        }

        let escrow_key = ctx.accounts.escrow.key();
        let treasury_key = ctx.accounts.treasury.key();
        let authority_key = ctx.accounts.authority.key();

        let cohort = &mut ctx.accounts.cohort;
        cohort.cohort_id = params.cohort_id;
        cohort.market_id = params.market_id;
        cohort.authority = authority_key;
        cohort.oracle_authority = params.oracle_authority;
        cohort.collateral_mint = collateral_key;
        cohort.up_mint = up_key;
        cohort.down_mint = down_key;
        cohort.escrow = escrow_key;
        cohort.treasury = treasury_key;
        cohort.band_min_bps = params.band_min_bps;
        cohort.band_max_bps = params.band_max_bps;
        cohort.settlement_band_bps = params.settlement_band_bps;
        cohort.fee_share_bps = params.fee_share_bps;
        cohort.clearing_k_bps = 0;
        cohort.observed_return_bps = 0;
        cohort.phase = CohortPhase::Open;
        cohort.subscription_close_ts = params.subscription_close_ts;
        cohort.paused_ts = 0;
        cohort.oracle_posted_ts = 0;
        cohort.dispute_window_secs = params.dispute_window_secs;
        cohort.min_order_amount = params.min_order_amount;
        cohort.min_matched_per_side = params.min_matched_per_side;
        cohort.matched_per_side = 0;
        cohort.input_sha256 = [0u8; 32];
        cohort.oracle_print_sha256 = [0u8; 32];
        cohort.bump = ctx.bumps.cohort;

        let book = &mut ctx.accounts.demand_book;
        book.cohort = cohort_key;
        book.bump = ctx.bumps.demand_book;

        emit!(CohortInitialized {
            cohort: cohort_key,
            market_id: params.market_id,
            band_min_bps: params.band_min_bps,
            band_max_bps: params.band_max_bps,
            settlement_band_bps: params.settlement_band_bps,
            fee_share_bps: params.fee_share_bps,
            dispute_window_secs: params.dispute_window_secs,
        });
        Ok(())
    }

    /// ② 청약 — 모집 중(`Open`)·마감 시각 전에만 허용.
    ///
    /// **모집 중 철회 인스트럭션은 의도적으로 제공하지 않는다.** 마감 직전에 수요를 보고 빠지는
    /// 스나이핑을 막기 위해서이며, 대신 사용자는 청약 시점에 "기준선이 X를 넘으면/밑돌면 자동
    /// 취소·전액 환불" 한계(`cancel_limit_bps`)를 온체인에 남긴다. 그 한계는 수요 장부
    /// (`DemandBook`) 히스토그램에 반영되어 `clear_cohort`의 온체인 마감 계산에 그대로 쓰인다.
    pub fn submit_order(
        ctx: Context<SubmitOrder>,
        order_index: u64,
        side: Side,
        amount: u64,
        cancel_enabled: bool,
        cancel_limit_bps: i32,
    ) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let cohort_key = ctx.accounts.cohort.key();
        let order_key = ctx.accounts.order.key();
        let owner_key = ctx.accounts.owner.key();

        let (band_min, band_max, expected_share_mint) = {
            let c = &ctx.accounts.cohort;
            require!(c.phase == CohortPhase::Open, ErrorCode::InvalidPhase);
            require!(now < c.subscription_close_ts, ErrorCode::SubscriptionClosed);
            require!(order_index == c.order_count, ErrorCode::InvalidOrderIndex);
            require!(amount >= c.min_order_amount, ErrorCode::AmountBelowMinimum);
            (c.band_min_bps, c.band_max_bps, c.side_mint(side))
        };

        // KYC 게이트: 지분 계정이 해당 방향 민트이고, 이미 해동(Thaw)된 상태여야 한다.
        // (DefaultAccountState::Frozen → KYC 통과 지갑만 Token ACL/멀티시그가 해동)
        require_keys_eq!(
            ctx.accounts.owner_share_account.mint,
            expected_share_mint,
            ErrorCode::InvalidShareMint
        );
        require!(
            !ctx.accounts.owner_share_account.is_frozen(),
            ErrorCode::ShareAccountFrozen
        );

        let tick = if cancel_enabled {
            Some(
                math::cancel_limit_tick_index(band_min, band_max, cancel_limit_bps)
                    .map_err(ErrorCode::from)?,
            )
        } else {
            None
        };

        // 담보 예치: 사용자 → 코호트 에스크로 (PDA 소유 토큰 계정)
        token_interface::transfer_checked(
            CpiContext::new(
                ctx.accounts.collateral_token_program.to_account_info(),
                TransferChecked {
                    from: ctx.accounts.owner_collateral.to_account_info(),
                    mint: ctx.accounts.collateral_mint.to_account_info(),
                    to: ctx.accounts.escrow.to_account_info(),
                    authority: ctx.accounts.owner.to_account_info(),
                },
            ),
            amount,
            ctx.accounts.collateral_mint.decimals,
        )?;

        let book = &mut ctx.accounts.demand_book;
        match (side, tick) {
            (Side::Up, None) => book.up_no_cancel = add_u64(book.up_no_cancel, amount)?,
            (Side::Down, None) => book.down_no_cancel = add_u64(book.down_no_cancel, amount)?,
            (Side::Up, Some(i)) => {
                book.up_cancel_at_tick[i] = add_u64(book.up_cancel_at_tick[i], amount)?
            }
            (Side::Down, Some(i)) => {
                book.down_cancel_at_tick[i] = add_u64(book.down_cancel_at_tick[i], amount)?
            }
        }

        let cohort = &mut ctx.accounts.cohort;
        match side {
            Side::Up => cohort.requested_up_total = add_u64(cohort.requested_up_total, amount)?,
            Side::Down => {
                cohort.requested_down_total = add_u64(cohort.requested_down_total, amount)?
            }
        }
        cohort.order_count = add_u64(cohort.order_count, 1)?;

        let order = &mut ctx.accounts.order;
        order.owner = owner_key;
        order.cohort = cohort_key;
        order.order_index = order_index;
        order.side = side;
        order.requested_amount = amount;
        order.allocated_amount = 0;
        order.refunded_amount = 0;
        order.cancel_enabled = cancel_enabled;
        order.cancel_limit_bps = if cancel_enabled { cancel_limit_bps } else { 0 };
        order.submitted_ts = now;
        order.settled = false;
        order.bump = ctx.bumps.order;

        emit!(OrderSubmitted {
            cohort: cohort_key,
            order: order_key,
            owner: owner_key,
            side,
            amount,
            cancel_enabled,
            cancel_limit_bps: order.cancel_limit_bps,
        });
        Ok(())
    }

    /// ③ 마감 — 공모 밴드 안에서 1:1 매칭 금액이 최대인 기준선 K*를 확정한다.
    ///
    /// 1. `band_min_bps <= K* <= band_max_bps` 범위 검증
    /// 2. 수요 장부 히스토그램으로 밴드 전체(0.1%p 간격)를 **온체인에서 다시 스캔**하여
    ///    제안된 K*가 최대 매칭 지점인지 검증 (동률: 밴드 중앙 우선 → 그래도 같으면 낮은 K)
    /// 3. 매칭액이 최소 규모 미만이면 `Cancelled`, 아니면 `Cleared` + 입력 해시 기록
    pub fn clear_cohort(
        ctx: Context<ClearCohort>,
        proposed_k_bps: i32,
        input_sha256: [u8; 32],
    ) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let cohort_key = ctx.accounts.cohort.key();
        let book = &ctx.accounts.demand_book;
        let cohort = &mut ctx.accounts.cohort;

        require!(cohort.phase == CohortPhase::Open, ErrorCode::InvalidPhase);
        require!(
            now >= cohort.subscription_close_ts,
            ErrorCode::SubscriptionStillOpen
        );

        let scan = math::scan_clearing_band(
            cohort.band_min_bps,
            cohort.band_max_bps,
            book.up_no_cancel,
            book.down_no_cancel,
            &book.up_cancel_at_tick,
            &book.down_cancel_at_tick,
        )
        .map_err(ErrorCode::from)?;

        let decision = math::evaluate_clearing(
            cohort.band_min_bps,
            cohort.band_max_bps,
            proposed_k_bps,
            &scan,
            cohort.min_matched_per_side,
        )
        .map_err(ErrorCode::from)?;

        cohort.clearing_k_bps = proposed_k_bps;
        cohort.eligible_up_total = scan.eligible_up;
        cohort.eligible_down_total = scan.eligible_down;
        cohort.input_sha256 = input_sha256;

        match decision {
            math::ClearingDecision::Cleared { matched_per_side } => {
                cohort.matched_per_side = matched_per_side;
                cohort.phase = CohortPhase::Cleared;
            }
            math::ClearingDecision::Cancelled => {
                cohort.matched_per_side = 0;
                cohort.phase = CohortPhase::Cancelled;
            }
        }

        emit!(CohortCleared {
            cohort: cohort_key,
            clearing_k_bps: proposed_k_bps,
            eligible_up: scan.eligible_up,
            eligible_down: scan.eligible_down,
            matched_per_side: cohort.matched_per_side,
            cancelled: cohort.phase == CohortPhase::Cancelled,
            input_sha256,
        });
        Ok(())
    }

    /// ④ 관측월 개시 일시정지 — `PausedObservation` 전이 + 지분 민트 2종에
    /// Token-2022 `PausableConfig::Pause`를 CPI로 호출한다 (민트당 명령 1개, O(1)).
    ///
    /// 계정 수천 개를 하나씩 동결(Freeze)하는 대신 민트 단위 스위치 하나로 전송·발행·소각을
    /// 모두 막아, 느린 실거래가지수의 공표 지연을 노린 선행 정보거래를 차단한다.
    /// Devnet 실측(네이티브 스크립트): Pause 명령 1개 ≈ 1,683 CU, 정지 중 전송은 `0x43`으로 실패.
    pub fn enter_observation_pause(ctx: Context<ObservationPause>) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let cohort_key = ctx.accounts.cohort.key();
        {
            let c = &ctx.accounts.cohort;
            require!(c.phase == CohortPhase::Cleared, ErrorCode::InvalidPhase);
            // 모든 주문의 배정·환불·지분 발행이 끝난 뒤에만 정지 (정지 중에는 발행도 막히므로)
            require!(c.finalized_count == c.order_count, ErrorCode::OrdersNotFinalized);
        }

        let authority_key = ctx.accounts.cohort.authority;
        let cohort_id = ctx.accounts.cohort.cohort_id;
        let bump = [ctx.accounts.cohort.bump];
        let seeds: &[&[u8]] = &[COHORT_SEED, authority_key.as_ref(), cohort_id.as_ref(), &bump];
        let signer = &[seeds];

        let token_program = ctx.accounts.token_2022_program.to_account_info();
        let cohort_info = ctx.accounts.cohort.to_account_info();
        for mint in [
            ctx.accounts.up_mint.to_account_info(),
            ctx.accounts.down_mint.to_account_info(),
        ] {
            invoke_pausable(
                token2022_ext::PAUSABLE_PAUSE,
                &token_program,
                &mint,
                &cohort_info,
                signer,
            )?;
            require!(read_mint_paused(&mint)?, ErrorCode::PauseStateMismatch);
        }

        let cohort = &mut ctx.accounts.cohort;
        cohort.phase = CohortPhase::PausedObservation;
        cohort.paused_ts = now;

        emit!(ObservationPaused {
            cohort: cohort_key,
            paused_ts: now,
        });
        Ok(())
    }

    /// ⑤ 최초 확정 공표치 게시 — `observed_return_bps`를 **단 1회** 기록한다.
    ///
    /// 이미 게시된 뒤 다시 쓰려 하면 `OracleAlreadyImmutable`로 실패한다. 공표 기관의 후속 소급
    /// 수정(revision)은 반영하지 않으며(First Confirmed Print Only), 게시 시각부터 이의제기
    /// 기간(기본 7일)이 시작된다. 공표 원문 스냅샷의 해시(`print_sha256`)를 함께 남긴다.
    pub fn post_first_confirmed_oracle(
        ctx: Context<PostOracle>,
        observed_return_bps: i32,
        print_sha256: [u8; 32],
    ) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let cohort_key = ctx.accounts.cohort.key();
        let cohort = &mut ctx.accounts.cohort;

        // 소급 수정 원천 차단: 게시 이후 단계에서는 어떤 경로로도 재기록 불가
        require!(
            cohort.oracle_posted_ts == 0
                && cohort.phase != CohortPhase::OraclePosted
                && cohort.phase != CohortPhase::Settled,
            ErrorCode::OracleAlreadyImmutable
        );
        require!(
            cohort.phase == CohortPhase::PausedObservation,
            ErrorCode::InvalidPhase
        );
        math::validate_observed_return(observed_return_bps).map_err(ErrorCode::from)?;

        cohort.observed_return_bps = observed_return_bps;
        cohort.oracle_print_sha256 = print_sha256;
        cohort.oracle_posted_ts = now;
        cohort.phase = CohortPhase::OraclePosted;

        emit!(OraclePosted {
            cohort: cohort_key,
            observed_return_bps,
            oracle_posted_ts: now,
            print_sha256,
        });
        Ok(())
    }

    /// ⑥ 정산 — 7일 이의제기 경과 검증 → `PausableConfig::Resume` 재개·확인 →
    /// `math::compute_conservation_settlement` → `up + down + fee == total_pool` 온체인 강제.
    ///
    /// `total_pool`은 정산 시점의 에스크로 잔액(배정 원금 + 운용 이자 입금분)이다.
    /// 서명자는 운영자(Squads)여야 하며, 이의제기 종료 후 30일이 지나면 누구나 실행할 수 있다.
    pub fn settle_cohort(ctx: Context<SettleCohort>) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let cohort_key = ctx.accounts.cohort.key();
        {
            let c = &ctx.accounts.cohort;
            require!(c.phase == CohortPhase::OraclePosted, ErrorCode::InvalidPhase);
            let dispute_end = c
                .oracle_posted_ts
                .checked_add(c.dispute_window_secs)
                .ok_or(ErrorCode::MathOverflow)?;
            require!(now >= dispute_end, ErrorCode::DisputeWindowActive);
            if ctx.accounts.caller.key() != c.authority {
                let grace_end = dispute_end
                    .checked_add(PERMISSIONLESS_SETTLE_GRACE_SECS)
                    .ok_or(ErrorCode::MathOverflow)?;
                require!(now >= grace_end, ErrorCode::SettlementAuthorityRequired);
            }
        }

        let authority_key = ctx.accounts.cohort.authority;
        let cohort_id = ctx.accounts.cohort.cohort_id;
        let bump = [ctx.accounts.cohort.bump];
        let seeds: &[&[u8]] = &[COHORT_SEED, authority_key.as_ref(), cohort_id.as_ref(), &bump];
        let signer = &[seeds];

        // Resume: 정지 중에는 소각도 막히므로(0x43) 상환 전에 반드시 재개하고 결과를 확인한다.
        let token_program = ctx.accounts.token_2022_program.to_account_info();
        let cohort_info = ctx.accounts.cohort.to_account_info();
        for mint in [
            ctx.accounts.up_mint.to_account_info(),
            ctx.accounts.down_mint.to_account_info(),
        ] {
            invoke_pausable(
                token2022_ext::PAUSABLE_RESUME,
                &token_program,
                &mint,
                &cohort_info,
                signer,
            )?;
            require!(!read_mint_paused(&mint)?, ErrorCode::PauseStateMismatch);
        }

        let total_pool = ctx.accounts.escrow.amount;
        let input = {
            let c = &ctx.accounts.cohort;
            math::SettlementInput {
                up_principal: c.allocated_up_total,
                down_principal: c.allocated_down_total,
                total_pool,
                fee_share_bps: c.fee_share_bps,
                clearing_k_bps: c.clearing_k_bps,
                observed_return_bps: c.observed_return_bps,
                settlement_band_bps: c.settlement_band_bps,
            }
        };
        let s = math::compute_conservation_settlement(&input).map_err(ErrorCode::from)?;

        // 보존 불변식 온체인 강제 (u128로 합산해 합산 자체의 오버플로도 배제)
        require!(
            (s.up_payout as u128) + (s.down_payout as u128) + (s.protocol_fee as u128)
                == total_pool as u128,
            ErrorCode::ConservationViolated
        );

        if s.protocol_fee > 0 {
            token_interface::transfer_checked(
                CpiContext::new_with_signer(
                    ctx.accounts.collateral_token_program.to_account_info(),
                    TransferChecked {
                        from: ctx.accounts.escrow.to_account_info(),
                        mint: ctx.accounts.collateral_mint.to_account_info(),
                        to: ctx.accounts.treasury.to_account_info(),
                        authority: ctx.accounts.cohort.to_account_info(),
                    },
                    signer,
                ),
                s.protocol_fee,
                ctx.accounts.collateral_mint.decimals,
            )?;
        }

        let up_supply = ctx.accounts.up_mint.supply;
        let down_supply = ctx.accounts.down_mint.supply;
        let cohort = &mut ctx.accounts.cohort;
        cohort.total_pool_at_settle = total_pool;
        cohort.up_payout_total = s.up_payout;
        cohort.down_payout_total = s.down_payout;
        cohort.up_payout_remaining = s.up_payout;
        cohort.down_payout_remaining = s.down_payout;
        cohort.protocol_fee = s.protocol_fee;
        cohort.settlement_dust = s.dust;
        cohort.settled_ts = now;
        cohort.phase = CohortPhase::Settled;

        emit!(CohortSettled {
            cohort: cohort_key,
            total_pool,
            up_payout: s.up_payout,
            down_payout: s.down_payout,
            protocol_fee: s.protocol_fee,
            dust: s.dust,
            gross_yield: s.gross_yield,
            principal_shortfall: s.principal_shortfall,
            clipped_delta_bps: s.clipped_delta_bps,
            up_share_supply: up_supply,
            down_share_supply: down_supply,
        });
        Ok(())
    }

    // -----------------------------------------------------------------------
    // 주문 단위 보조 인스트럭션 (주문 수에 상한이 없으므로 한 트랜잭션에 모을 수 없다)
    // -----------------------------------------------------------------------

    /// 보조 ⓐ 배정 확정 (누구나 실행 가능한 크랭크) — 마감 후 주문 하나씩:
    /// - `Cleared`: 취소 한계 대비 자격 판정 → `floor(신청액 × 매칭액 / 해당 방향 자격 총액)` 배정,
    ///   나머지 즉시 환불, 배정액만큼 지분(eaveUP/eaveDOWN) 1:1 발행
    /// - `Cancelled`: 전액 환불
    ///
    /// 자금은 주문 소유자의 계정으로만 이동하므로 크랭크 실행자에게 권한이 필요 없다.
    pub fn finalize_order(ctx: Context<FinalizeOrder>) -> Result<()> {
        let cohort_key = ctx.accounts.cohort.key();
        let order_key = ctx.accounts.order.key();

        let (allocated, refund, side) = {
            let c = &ctx.accounts.cohort;
            let o = &ctx.accounts.order;
            require!(!o.settled, ErrorCode::OrderAlreadyFinalized);
            match c.phase {
                CohortPhase::Cleared => {
                    let eligible = math::is_order_eligible(
                        o.side.into(),
                        o.cancel_enabled,
                        o.cancel_limit_bps,
                        c.clearing_k_bps,
                    );
                    let side_total = match o.side {
                        Side::Up => c.eligible_up_total,
                        Side::Down => c.eligible_down_total,
                    };
                    let alloc = if eligible {
                        math::pro_rata_allocation(
                            o.requested_amount,
                            c.matched_per_side,
                            side_total,
                        )
                        .map_err(ErrorCode::from)?
                    } else {
                        0
                    };
                    let refund = o
                        .requested_amount
                        .checked_sub(alloc)
                        .ok_or(ErrorCode::MathOverflow)?;
                    (alloc, refund, o.side)
                }
                CohortPhase::Cancelled => (0, o.requested_amount, o.side),
                _ => return err!(ErrorCode::InvalidPhase),
            }
        };

        let authority_key = ctx.accounts.cohort.authority;
        let cohort_id = ctx.accounts.cohort.cohort_id;
        let bump = [ctx.accounts.cohort.bump];
        let seeds: &[&[u8]] = &[COHORT_SEED, authority_key.as_ref(), cohort_id.as_ref(), &bump];
        let signer = &[seeds];

        if refund > 0 {
            token_interface::transfer_checked(
                CpiContext::new_with_signer(
                    ctx.accounts.collateral_token_program.to_account_info(),
                    TransferChecked {
                        from: ctx.accounts.escrow.to_account_info(),
                        mint: ctx.accounts.collateral_mint.to_account_info(),
                        to: ctx.accounts.owner_collateral.to_account_info(),
                        authority: ctx.accounts.cohort.to_account_info(),
                    },
                    signer,
                ),
                refund,
                ctx.accounts.collateral_mint.decimals,
            )?;
        }

        if allocated > 0 {
            token_interface::mint_to(
                CpiContext::new_with_signer(
                    ctx.accounts.token_2022_program.to_account_info(),
                    MintTo {
                        mint: ctx.accounts.share_mint.to_account_info(),
                        to: ctx.accounts.owner_share_account.to_account_info(),
                        authority: ctx.accounts.cohort.to_account_info(),
                    },
                    signer,
                ),
                allocated,
            )?;
        }

        let cohort = &mut ctx.accounts.cohort;
        match side {
            Side::Up => {
                cohort.allocated_up_total = add_u64(cohort.allocated_up_total, allocated)?;
                // 방어적 불변식: floor 배정의 합은 매칭액을 넘을 수 없다
                require!(
                    cohort.allocated_up_total <= cohort.matched_per_side,
                    ErrorCode::AllocationInvariantViolated
                );
            }
            Side::Down => {
                cohort.allocated_down_total = add_u64(cohort.allocated_down_total, allocated)?;
                require!(
                    cohort.allocated_down_total <= cohort.matched_per_side,
                    ErrorCode::AllocationInvariantViolated
                );
            }
        }
        cohort.finalized_count = add_u64(cohort.finalized_count, 1)?;

        let order = &mut ctx.accounts.order;
        order.allocated_amount = allocated;
        order.refunded_amount = refund;
        order.settled = true;

        emit!(OrderFinalized {
            cohort: cohort_key,
            order: order_key,
            side,
            allocated,
            refunded: refund,
        });
        Ok(())
    }

    /// 보조 ⓑ 지분 상환 — 정산 완료 후 보유자가 지분을 소각하고 원금+이자를 받는다.
    ///
    /// 지급액 = `floor(남은 지급 총액 × 소각량 / 현재 지분 공급량)` (체감 잔액 방식).
    /// 마지막 상환자는 남은 금액 전부를 받으므로 각 방향 풀은 정확히 0으로 끝난다.
    /// 공급량은 민트 계정에서 직접 읽으므로, 누군가 지분을 임의 소각해도 정산이 멈추지 않는다.
    pub fn redeem_shares(ctx: Context<RedeemShares>, side: Side, amount: u64) -> Result<()> {
        let cohort_key = ctx.accounts.cohort.key();
        let holder_key = ctx.accounts.holder.key();
        require!(amount > 0, ErrorCode::ZeroAmount);

        let remaining_payout = {
            let c = &ctx.accounts.cohort;
            require!(c.phase == CohortPhase::Settled, ErrorCode::InvalidPhase);
            match side {
                Side::Up => c.up_payout_remaining,
                Side::Down => c.down_payout_remaining,
            }
        };
        let supply_before = ctx.accounts.share_mint.supply;
        let payout = math::redemption_payout(remaining_payout, supply_before, amount)
            .map_err(ErrorCode::from)?;

        token_interface::burn(
            CpiContext::new(
                ctx.accounts.token_2022_program.to_account_info(),
                Burn {
                    mint: ctx.accounts.share_mint.to_account_info(),
                    from: ctx.accounts.holder_share_account.to_account_info(),
                    authority: ctx.accounts.holder.to_account_info(),
                },
            ),
            amount,
        )?;

        let authority_key = ctx.accounts.cohort.authority;
        let cohort_id = ctx.accounts.cohort.cohort_id;
        let bump = [ctx.accounts.cohort.bump];
        let seeds: &[&[u8]] = &[COHORT_SEED, authority_key.as_ref(), cohort_id.as_ref(), &bump];
        let signer = &[seeds];

        if payout > 0 {
            token_interface::transfer_checked(
                CpiContext::new_with_signer(
                    ctx.accounts.collateral_token_program.to_account_info(),
                    TransferChecked {
                        from: ctx.accounts.escrow.to_account_info(),
                        mint: ctx.accounts.collateral_mint.to_account_info(),
                        to: ctx.accounts.holder_collateral.to_account_info(),
                        authority: ctx.accounts.cohort.to_account_info(),
                    },
                    signer,
                ),
                payout,
                ctx.accounts.collateral_mint.decimals,
            )?;
        }

        let cohort = &mut ctx.accounts.cohort;
        match side {
            Side::Up => {
                cohort.up_payout_remaining = cohort
                    .up_payout_remaining
                    .checked_sub(payout)
                    .ok_or(ErrorCode::MathOverflow)?
            }
            Side::Down => {
                cohort.down_payout_remaining = cohort
                    .down_payout_remaining
                    .checked_sub(payout)
                    .ok_or(ErrorCode::MathOverflow)?
            }
        }

        emit!(SharesRedeemed {
            cohort: cohort_key,
            holder: holder_key,
            side,
            burned: amount,
            payout,
        });
        Ok(())
    }
}

// ---------------------------------------------------------------------------
// 내부 도우미
// ---------------------------------------------------------------------------

fn add_u64(a: u64, b: u64) -> Result<u64> {
    a.checked_add(b).ok_or_else(|| error!(ErrorCode::MathOverflow))
}

/// 지분 민트 구성 검증: mint authority = 코호트 PDA, freeze authority 존재(DefaultAccountState
/// 필수 조건), 공급량 0, 담보와 같은 소수 자릿수, 확장 허용목록(TLV) 통과.
fn validate_share_mint_account(
    mint: &InterfaceAccount<'_, Mint>,
    cohort: &Pubkey,
    collateral_decimals: u8,
) -> Result<()> {
    require!(
        mint.mint_authority == COption::Some(*cohort),
        ErrorCode::InvalidShareMint
    );
    require!(mint.freeze_authority.is_some(), ErrorCode::InvalidShareMint);
    require!(mint.supply == 0, ErrorCode::InvalidShareMint);
    require!(mint.decimals == collateral_decimals, ErrorCode::InvalidShareMint);
    let info = mint.to_account_info();
    let data = info.try_borrow_data()?;
    token2022_ext::validate_share_mint(&data, &cohort.to_bytes()).map_err(ErrorCode::from)?;
    Ok(())
}

/// Token-2022 `PausableExtension` CPI 빌더.
///
/// 명령 데이터 `[44, op]` — `TokenInstruction::PausableExtension = 44`,
/// `PausableInstruction::{Pause = 1, Resume = 2}` (`@solana/spl-token 0.4.15`
/// `createPauseInstruction`/`createResumeInstruction`과 같은 바이트, 저장소 `node_modules`로 대조).
/// 계정: `[writable] mint`, `[signer] pause authority(= 코호트 PDA)`.
/// anchor-spl 0.31에는 Pausable 빌더가 없어 명령을 직접 조립한다.
fn invoke_pausable<'info>(
    op: u8,
    token_2022_program: &AccountInfo<'info>,
    mint: &AccountInfo<'info>,
    pause_authority: &AccountInfo<'info>,
    signer_seeds: &[&[&[u8]]],
) -> Result<()> {
    let ix = Instruction {
        program_id: *token_2022_program.key,
        accounts: vec![
            AccountMeta::new(*mint.key, false),
            AccountMeta::new_readonly(*pause_authority.key, true),
        ],
        data: token2022_ext::pausable_ix_data(op).to_vec(),
    };
    invoke_signed(
        &ix,
        &[mint.clone(), pause_authority.clone(), token_2022_program.clone()],
        signer_seeds,
    )?;
    Ok(())
}

/// CPI 이후 민트 원본 데이터에서 `PausableConfig.paused`를 다시 읽는다.
fn read_mint_paused(mint: &AccountInfo) -> Result<bool> {
    let data = mint.try_borrow_data()?;
    match token2022_ext::pausable_state(&data).map_err(ErrorCode::from)? {
        Some(state) => Ok(state.paused),
        None => err!(ErrorCode::PausableConfigMissing),
    }
}

// ---------------------------------------------------------------------------
// 계정 상태
// ---------------------------------------------------------------------------

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, PartialEq, Eq, Debug, InitSpace)]
pub enum CohortPhase {
    /// 모집 중: 청약만 가능, 철회 불가
    Open,
    /// 마감 완료: 주문별 배정·환불·지분 발행(finalize_order) 진행
    Cleared,
    /// 최소 규모 미달: finalize_order로 전액 환불
    Cancelled,
    /// 관측월: 지분 민트 2종 Pausable 정지 (전송·발행·소각 모두 차단)
    PausedObservation,
    /// 최초 확정 공표치 1회 기록 완료, 이의제기 기간 진행
    OraclePosted,
    /// 정산 완료: redeem_shares로 상환
    Settled,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, PartialEq, Eq, Debug, InitSpace)]
pub enum Side {
    /// 오름: 집값이 기준선 K*보다 오르면 이자를 더 받는 쪽
    Up,
    /// 내림: 집값이 기준선 K*보다 덜 오르거나 내리면 이자를 더 받는 쪽
    Down,
}

impl From<Side> for math::OrderSide {
    fn from(side: Side) -> Self {
        match side {
            Side::Up => math::OrderSide::Up,
            Side::Down => math::OrderSide::Down,
        }
    }
}

/// 코호트 볼트 PDA — seeds = `["cohort", authority, cohort_id]`
#[account]
#[derive(InitSpace)]
pub struct CohortVault {
    /// 회차 ID (예: `HAEUNDAE-2027-Q1`, ASCII 0 패딩)
    pub cohort_id: [u8; 32],
    /// 기초 마켓 ID (예: `HAEUNDAE-1Y`, `BUSAN-ALL-1Y`, `SEOMYEON-RETAIL-1Y`, `BIFC-OFFICE-1Y`)
    pub market_id: [u8; 24],
    /// 운영 권한: Squads v4 멀티시그 볼트 PDA
    pub authority: Pubkey,
    /// 공표치 게시 권한 (운영 권한과 분리)
    pub oracle_authority: Pubkey,
    /// 담보(토큰화 국채) 민트
    pub collateral_mint: Pubkey,
    /// 오름 지분 민트 (Token-2022: DefaultAccountState::Frozen + PausableConfig)
    pub up_mint: Pubkey,
    /// 내림 지분 민트 (Token-2022: DefaultAccountState::Frozen + PausableConfig)
    pub down_mint: Pubkey,
    /// 담보 에스크로 토큰 계정 (PDA 소유, seeds = `["escrow", cohort]`)
    pub escrow: Pubkey,
    /// 프로토콜 수수료 수령 토큰 계정
    pub treasury: Pubkey,
    /// 공모 밴드 하한 (bps, 예: 0 = +0.0%)
    pub band_min_bps: i32,
    /// 공모 밴드 상한 (bps, 예: 400 = +4.0%)
    pub band_max_bps: i32,
    /// 정산 밴드 B (bps, 1000 = ±10%)
    pub settlement_band_bps: i32,
    /// 프로토콜 수수료 (발생 이자 대비 bps, 1000 = 이자의 10%)
    pub fee_share_bps: u16,
    /// 확정 기준선 K* (bps)
    pub clearing_k_bps: i32,
    /// 최초 확정 공표 수익률 R (bps)
    pub observed_return_bps: i32,
    pub phase: CohortPhase,
    pub subscription_close_ts: i64,
    pub paused_ts: i64,
    pub oracle_posted_ts: i64,
    /// 이의제기 기간 (604800 = 7일 이상)
    pub dispute_window_secs: i64,
    pub settled_ts: i64,
    pub min_order_amount: u64,
    /// 최소 규모: 1:1 매칭액이 이보다 작으면 회차 취소
    pub min_matched_per_side: u64,
    /// 방향별 1:1 매칭액
    pub matched_per_side: u64,
    pub order_count: u64,
    pub finalized_count: u64,
    pub requested_up_total: u64,
    pub requested_down_total: u64,
    pub eligible_up_total: u64,
    pub eligible_down_total: u64,
    pub allocated_up_total: u64,
    pub allocated_down_total: u64,
    pub total_pool_at_settle: u64,
    pub up_payout_total: u64,
    pub down_payout_total: u64,
    pub up_payout_remaining: u64,
    pub down_payout_remaining: u64,
    pub protocol_fee: u64,
    pub settlement_dust: u64,
    /// 마감 입력(주문 장부 스냅샷)의 SHA-256 — 오프체인 엔진과 온체인 결과 대조용
    pub input_sha256: [u8; 32],
    /// 최초 확정 공표 원문 스냅샷의 SHA-256
    pub oracle_print_sha256: [u8; 32],
    pub bump: u8,
}

impl CohortVault {
    pub fn side_mint(&self, side: Side) -> Pubkey {
        match side {
            Side::Up => self.up_mint,
            Side::Down => self.down_mint,
        }
    }
}

/// 수요 장부 PDA — seeds = `["book", cohort]`.
/// 취소 한계를 0.1%p 눈금 히스토그램으로 모아, 마감 시 밴드 전체를 O(눈금 수)로 온체인 스캔한다.
#[account]
#[derive(InitSpace)]
pub struct DemandBook {
    pub cohort: Pubkey,
    /// 취소 조건 없는 오름 청약 합계
    pub up_no_cancel: u64,
    /// 취소 조건 없는 내림 청약 합계
    pub down_no_cancel: u64,
    /// 오름: "K*가 한계 L을 넘으면 취소" — L = band_min + i × 10bps 인 청약 합계
    pub up_cancel_at_tick: [u64; MAX_BAND_TICKS],
    /// 내림: "K*가 한계 L을 밑돌면 취소" — L = band_min + i × 10bps 인 청약 합계
    pub down_cancel_at_tick: [u64; MAX_BAND_TICKS],
    pub bump: u8,
}

/// 청약 주문 PDA — seeds = `["order", cohort, order_index(le u64)]`
#[account]
#[derive(InitSpace)]
pub struct UserOrder {
    pub owner: Pubkey,
    pub cohort: Pubkey,
    pub order_index: u64,
    pub side: Side,
    pub requested_amount: u64,
    pub allocated_amount: u64,
    pub refunded_amount: u64,
    pub cancel_enabled: bool,
    /// UP: K* > 한계면 취소 / DOWN: K* < 한계면 취소 (bps)
    pub cancel_limit_bps: i32,
    pub submitted_ts: i64,
    /// 배정·초과분 환불·지분 발행 정산 완료 여부 (finalize_order에서 true).
    /// 만기 상환은 지분 토큰 기준(redeem_shares)이라 주문 계정과 분리된다.
    pub settled: bool,
    pub bump: u8,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone)]
pub struct InitializeCohortParams {
    pub cohort_id: [u8; 32],
    pub market_id: [u8; 24],
    pub oracle_authority: Pubkey,
    pub band_min_bps: i32,
    pub band_max_bps: i32,
    pub settlement_band_bps: i32,
    pub fee_share_bps: u16,
    pub min_matched_per_side: u64,
    pub min_order_amount: u64,
    pub subscription_close_ts: i64,
    pub dispute_window_secs: i64,
}

// ---------------------------------------------------------------------------
// 계정 컨텍스트
// ---------------------------------------------------------------------------

#[derive(Accounts)]
#[instruction(params: InitializeCohortParams)]
pub struct InitializeCohort<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    /// Squads v4 멀티시그 볼트 PDA (멀티시그 승인 후 vault 트랜잭션으로 서명)
    pub authority: Signer<'info>,
    #[account(
        init,
        payer = payer,
        space = 8 + CohortVault::INIT_SPACE,
        seeds = [COHORT_SEED, authority.key().as_ref(), params.cohort_id.as_ref()],
        bump
    )]
    pub cohort: Box<Account<'info, CohortVault>>,
    #[account(
        init,
        payer = payer,
        space = 8 + DemandBook::INIT_SPACE,
        seeds = [BOOK_SEED, cohort.key().as_ref()],
        bump
    )]
    pub demand_book: Box<Account<'info, DemandBook>>,
    #[account(mint::token_program = collateral_token_program)]
    pub collateral_mint: Box<InterfaceAccount<'info, Mint>>,
    #[account(
        init,
        payer = payer,
        seeds = [ESCROW_SEED, cohort.key().as_ref()],
        bump,
        token::mint = collateral_mint,
        token::authority = cohort,
        token::token_program = collateral_token_program
    )]
    pub escrow: Box<InterfaceAccount<'info, TokenAccount>>,
    #[account(
        token::mint = collateral_mint,
        token::token_program = collateral_token_program
    )]
    pub treasury: Box<InterfaceAccount<'info, TokenAccount>>,
    #[account(mint::token_program = token_2022_program)]
    pub up_mint: Box<InterfaceAccount<'info, Mint>>,
    #[account(mint::token_program = token_2022_program)]
    pub down_mint: Box<InterfaceAccount<'info, Mint>>,
    pub collateral_token_program: Interface<'info, TokenInterface>,
    pub token_2022_program: Program<'info, Token2022>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
#[instruction(order_index: u64)]
pub struct SubmitOrder<'info> {
    #[account(mut)]
    pub owner: Signer<'info>,
    #[account(
        mut,
        seeds = [COHORT_SEED, cohort.authority.as_ref(), cohort.cohort_id.as_ref()],
        bump = cohort.bump,
        has_one = collateral_mint,
        has_one = escrow
    )]
    pub cohort: Box<Account<'info, CohortVault>>,
    #[account(
        mut,
        seeds = [BOOK_SEED, cohort.key().as_ref()],
        bump = demand_book.bump
    )]
    pub demand_book: Box<Account<'info, DemandBook>>,
    #[account(
        init,
        payer = owner,
        space = 8 + UserOrder::INIT_SPACE,
        seeds = [ORDER_SEED, cohort.key().as_ref(), order_index.to_le_bytes().as_ref()],
        bump
    )]
    pub order: Box<Account<'info, UserOrder>>,
    #[account(mint::token_program = collateral_token_program)]
    pub collateral_mint: Box<InterfaceAccount<'info, Mint>>,
    #[account(
        mut,
        token::mint = collateral_mint,
        token::authority = owner,
        token::token_program = collateral_token_program
    )]
    pub owner_collateral: Box<InterfaceAccount<'info, TokenAccount>>,
    #[account(mut)]
    pub escrow: Box<InterfaceAccount<'info, TokenAccount>>,
    /// 해당 방향 지분 계정 (KYC 해동 여부 확인용, 이 단계에서는 발행하지 않음)
    #[account(
        token::authority = owner,
        token::token_program = token_2022_program
    )]
    pub owner_share_account: Box<InterfaceAccount<'info, TokenAccount>>,
    pub collateral_token_program: Interface<'info, TokenInterface>,
    pub token_2022_program: Program<'info, Token2022>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct ClearCohort<'info> {
    pub authority: Signer<'info>,
    #[account(
        mut,
        seeds = [COHORT_SEED, cohort.authority.as_ref(), cohort.cohort_id.as_ref()],
        bump = cohort.bump,
        has_one = authority
    )]
    pub cohort: Box<Account<'info, CohortVault>>,
    #[account(
        seeds = [BOOK_SEED, cohort.key().as_ref()],
        bump = demand_book.bump
    )]
    pub demand_book: Box<Account<'info, DemandBook>>,
}

#[derive(Accounts)]
pub struct FinalizeOrder<'info> {
    #[account(
        mut,
        seeds = [COHORT_SEED, cohort.authority.as_ref(), cohort.cohort_id.as_ref()],
        bump = cohort.bump,
        has_one = collateral_mint,
        has_one = escrow
    )]
    pub cohort: Box<Account<'info, CohortVault>>,
    #[account(
        mut,
        seeds = [ORDER_SEED, cohort.key().as_ref(), order.order_index.to_le_bytes().as_ref()],
        bump = order.bump,
        has_one = cohort
    )]
    pub order: Box<Account<'info, UserOrder>>,
    #[account(mint::token_program = collateral_token_program)]
    pub collateral_mint: Box<InterfaceAccount<'info, Mint>>,
    #[account(mut)]
    pub escrow: Box<InterfaceAccount<'info, TokenAccount>>,
    #[account(
        mut,
        token::mint = collateral_mint,
        token::authority = order.owner,
        token::token_program = collateral_token_program
    )]
    pub owner_collateral: Box<InterfaceAccount<'info, TokenAccount>>,
    #[account(
        mut,
        constraint = share_mint.key() == cohort.side_mint(order.side) @ ErrorCode::InvalidShareMint,
        mint::token_program = token_2022_program
    )]
    pub share_mint: Box<InterfaceAccount<'info, Mint>>,
    #[account(
        mut,
        token::mint = share_mint,
        token::authority = order.owner,
        token::token_program = token_2022_program
    )]
    pub owner_share_account: Box<InterfaceAccount<'info, TokenAccount>>,
    pub collateral_token_program: Interface<'info, TokenInterface>,
    pub token_2022_program: Program<'info, Token2022>,
}

#[derive(Accounts)]
pub struct ObservationPause<'info> {
    pub authority: Signer<'info>,
    #[account(
        mut,
        seeds = [COHORT_SEED, cohort.authority.as_ref(), cohort.cohort_id.as_ref()],
        bump = cohort.bump,
        has_one = authority,
        has_one = up_mint,
        has_one = down_mint
    )]
    pub cohort: Box<Account<'info, CohortVault>>,
    /// Pause CPI 대상 (주소는 has_one, 소유 프로그램은 mint::token_program으로 검증)
    #[account(mut, mint::token_program = token_2022_program)]
    pub up_mint: Box<InterfaceAccount<'info, Mint>>,
    #[account(mut, mint::token_program = token_2022_program)]
    pub down_mint: Box<InterfaceAccount<'info, Mint>>,
    pub token_2022_program: Program<'info, Token2022>,
}

#[derive(Accounts)]
pub struct PostOracle<'info> {
    pub oracle_authority: Signer<'info>,
    #[account(
        mut,
        seeds = [COHORT_SEED, cohort.authority.as_ref(), cohort.cohort_id.as_ref()],
        bump = cohort.bump,
        has_one = oracle_authority
    )]
    pub cohort: Box<Account<'info, CohortVault>>,
}

#[derive(Accounts)]
pub struct SettleCohort<'info> {
    /// 운영자(Squads) — 이의제기 종료 + 30일 이후에는 누구나
    pub caller: Signer<'info>,
    #[account(
        mut,
        seeds = [COHORT_SEED, cohort.authority.as_ref(), cohort.cohort_id.as_ref()],
        bump = cohort.bump,
        has_one = up_mint,
        has_one = down_mint,
        has_one = collateral_mint,
        has_one = escrow,
        has_one = treasury
    )]
    pub cohort: Box<Account<'info, CohortVault>>,
    #[account(mut, mint::token_program = token_2022_program)]
    pub up_mint: Box<InterfaceAccount<'info, Mint>>,
    #[account(mut, mint::token_program = token_2022_program)]
    pub down_mint: Box<InterfaceAccount<'info, Mint>>,
    #[account(mint::token_program = collateral_token_program)]
    pub collateral_mint: Box<InterfaceAccount<'info, Mint>>,
    #[account(mut)]
    pub escrow: Box<InterfaceAccount<'info, TokenAccount>>,
    #[account(mut)]
    pub treasury: Box<InterfaceAccount<'info, TokenAccount>>,
    pub collateral_token_program: Interface<'info, TokenInterface>,
    pub token_2022_program: Program<'info, Token2022>,
}

#[derive(Accounts)]
#[instruction(side: Side)]
pub struct RedeemShares<'info> {
    pub holder: Signer<'info>,
    #[account(
        mut,
        seeds = [COHORT_SEED, cohort.authority.as_ref(), cohort.cohort_id.as_ref()],
        bump = cohort.bump,
        has_one = collateral_mint,
        has_one = escrow
    )]
    pub cohort: Box<Account<'info, CohortVault>>,
    #[account(
        mut,
        constraint = share_mint.key() == cohort.side_mint(side) @ ErrorCode::InvalidShareMint,
        mint::token_program = token_2022_program
    )]
    pub share_mint: Box<InterfaceAccount<'info, Mint>>,
    #[account(
        mut,
        token::mint = share_mint,
        token::authority = holder,
        token::token_program = token_2022_program
    )]
    pub holder_share_account: Box<InterfaceAccount<'info, TokenAccount>>,
    #[account(mint::token_program = collateral_token_program)]
    pub collateral_mint: Box<InterfaceAccount<'info, Mint>>,
    #[account(
        mut,
        token::mint = collateral_mint,
        token::authority = holder,
        token::token_program = collateral_token_program
    )]
    pub holder_collateral: Box<InterfaceAccount<'info, TokenAccount>>,
    #[account(mut)]
    pub escrow: Box<InterfaceAccount<'info, TokenAccount>>,
    pub collateral_token_program: Interface<'info, TokenInterface>,
    pub token_2022_program: Program<'info, Token2022>,
}

// ---------------------------------------------------------------------------
// 이벤트
// ---------------------------------------------------------------------------

#[event]
pub struct CohortInitialized {
    pub cohort: Pubkey,
    pub market_id: [u8; 24],
    pub band_min_bps: i32,
    pub band_max_bps: i32,
    pub settlement_band_bps: i32,
    pub fee_share_bps: u16,
    pub dispute_window_secs: i64,
}

#[event]
pub struct OrderSubmitted {
    pub cohort: Pubkey,
    pub order: Pubkey,
    pub owner: Pubkey,
    pub side: Side,
    pub amount: u64,
    pub cancel_enabled: bool,
    pub cancel_limit_bps: i32,
}

#[event]
pub struct CohortCleared {
    pub cohort: Pubkey,
    pub clearing_k_bps: i32,
    pub eligible_up: u64,
    pub eligible_down: u64,
    pub matched_per_side: u64,
    pub cancelled: bool,
    pub input_sha256: [u8; 32],
}

#[event]
pub struct OrderFinalized {
    pub cohort: Pubkey,
    pub order: Pubkey,
    pub side: Side,
    pub allocated: u64,
    pub refunded: u64,
}

#[event]
pub struct ObservationPaused {
    pub cohort: Pubkey,
    pub paused_ts: i64,
}

#[event]
pub struct OraclePosted {
    pub cohort: Pubkey,
    pub observed_return_bps: i32,
    pub oracle_posted_ts: i64,
    pub print_sha256: [u8; 32],
}

#[event]
pub struct CohortSettled {
    pub cohort: Pubkey,
    pub total_pool: u64,
    pub up_payout: u64,
    pub down_payout: u64,
    pub protocol_fee: u64,
    pub dust: u64,
    pub gross_yield: u64,
    pub principal_shortfall: u64,
    pub clipped_delta_bps: i32,
    pub up_share_supply: u64,
    pub down_share_supply: u64,
}

#[event]
pub struct SharesRedeemed {
    pub cohort: Pubkey,
    pub holder: Pubkey,
    pub side: Side,
    pub burned: u64,
    pub payout: u64,
}

// ---------------------------------------------------------------------------
// 오류
// ---------------------------------------------------------------------------

#[error_code]
pub enum ErrorCode {
    #[msg("Instruction not allowed in the current cohort phase")]
    InvalidPhase,
    #[msg("Subscription window is closed")]
    SubscriptionClosed,
    #[msg("Subscription window is still open")]
    SubscriptionStillOpen,
    #[msg("order_index must equal cohort.order_count")]
    InvalidOrderIndex,
    #[msg("Order amount is below the cohort minimum")]
    AmountBelowMinimum,
    #[msg("Amount must be greater than zero")]
    ZeroAmount,
    #[msg("Cancel limit must lie inside the clearing band on the 10 bps grid")]
    InvalidCancelLimit,
    #[msg("Share token account is frozen (KYC thaw required)")]
    ShareAccountFrozen,
    #[msg("Invalid clearing band configuration")]
    InvalidBandConfig,
    #[msg("Invalid settlement band")]
    InvalidSettlementBand,
    #[msg("Invalid protocol fee share")]
    InvalidFeeShare,
    #[msg("Dispute window must be at least 7 days")]
    InvalidDisputeWindow,
    #[msg("Invalid timestamp")]
    InvalidTimestamp,
    #[msg("Oracle authority must be set")]
    InvalidOracleAuthority,
    #[msg("Market id must be non-empty ASCII")]
    InvalidMarketId,
    #[msg("Clearing strike K* is outside the disclosed band")]
    ClearingKOutOfBand,
    #[msg("Clearing strike K* is not the max-matching strike recomputed on-chain")]
    ClearingKNotOptimal,
    #[msg("All orders must be finalized before the observation pause")]
    OrdersNotFinalized,
    #[msg("Order already finalized")]
    OrderAlreadyFinalized,
    #[msg("First confirmed oracle print is immutable and cannot be rewritten")]
    OracleAlreadyImmutable,
    #[msg("Observed return is outside the sanity range")]
    OracleValueOutOfRange,
    #[msg("Dispute window has not elapsed")]
    DisputeWindowActive,
    #[msg("Only the cohort authority can settle before the grace period ends")]
    SettlementAuthorityRequired,
    #[msg("Mint pause state does not match the expected state after CPI")]
    PauseStateMismatch,
    #[msg("PausableConfig extension missing on share mint")]
    PausableConfigMissing,
    #[msg("Pause authority must be the cohort PDA")]
    PauseAuthorityMismatch,
    #[msg("DefaultAccountState extension missing on share mint")]
    DefaultAccountStateMissing,
    #[msg("Share mint default account state must be Frozen")]
    DefaultAccountStateNotFrozen,
    #[msg("Share mint carries an extension outside the allowlist")]
    MintExtensionNotAllowed,
    #[msg("Malformed Token-2022 extension data")]
    MalformedMintExtensions,
    #[msg("Collateral mint with TransferFee extension is not allowed")]
    CollateralTransferFeeNotAllowed,
    #[msg("Invalid share mint")]
    InvalidShareMint,
    #[msg("Conservation invariant violated: up + down + fee != total_pool")]
    ConservationViolated,
    #[msg("Sum of allocations exceeds matched amount")]
    AllocationInvariantViolated,
    #[msg("Invalid redeem amount")]
    InvalidRedeemAmount,
    #[msg("Settlement principal is zero")]
    ZeroPrincipal,
    #[msg("Arithmetic overflow")]
    MathOverflow,
}

impl From<math::MathError> for ErrorCode {
    fn from(e: math::MathError) -> Self {
        use math::MathError as M;
        match e {
            M::Overflow => ErrorCode::MathOverflow,
            M::InvalidBandConfig => ErrorCode::InvalidBandConfig,
            M::InvalidSettlementBand => ErrorCode::InvalidSettlementBand,
            M::InvalidFeeShare => ErrorCode::InvalidFeeShare,
            M::ClearingKOutOfBand => ErrorCode::ClearingKOutOfBand,
            M::ClearingKNotOptimal => ErrorCode::ClearingKNotOptimal,
            M::InvalidCancelLimit => ErrorCode::InvalidCancelLimit,
            M::ReturnOutOfRange => ErrorCode::OracleValueOutOfRange,
            M::ZeroPrincipal => ErrorCode::ZeroPrincipal,
            M::InvalidRedeemAmount => ErrorCode::InvalidRedeemAmount,
            M::ConservationViolated => ErrorCode::ConservationViolated,
            M::InvalidMarketId => ErrorCode::InvalidMarketId,
        }
    }
}

impl From<token2022_ext::ExtError> for ErrorCode {
    fn from(e: token2022_ext::ExtError) -> Self {
        use token2022_ext::ExtError as X;
        match e {
            X::Malformed | X::NotAMint => ErrorCode::MalformedMintExtensions,
            X::ExtensionNotAllowed(_) => ErrorCode::MintExtensionNotAllowed,
            X::DefaultStateMissing => ErrorCode::DefaultAccountStateMissing,
            X::DefaultStateNotFrozen => ErrorCode::DefaultAccountStateNotFrozen,
            X::PausableMissing => ErrorCode::PausableConfigMissing,
            X::PauseAuthorityMismatch => ErrorCode::PauseAuthorityMismatch,
            X::AlreadyPaused => ErrorCode::PauseStateMismatch,
        }
    }
}

// ===========================================================================
// ==== BEGIN PURE MODULES (Anchor/Solana 의존 0 — rustc --test 단독 실행 가능) ====
// ===========================================================================

/// 순수 Rust 보존 정산·공모 밴드 마감 모듈.
///
/// - 부동소수점 0: 모든 비율은 bps(1/10,000) 정수, 금액은 u64 base unit, 중간 곱은 u128.
/// - 보존 불변식: `up_payout + down_payout + protocol_fee == total_pool` (모든 입력에서 정확히 성립).
/// - 반올림 잔여(dust) 규칙
///   1. 수수료 `floor(이자 × fee_bps / 10_000)` — 수수료 쪽 버림 잔여는 사용자 순이자로 남는다.
///   2. 이자 분할 `floor(N×(B+d)/2B)`, `floor(N×(B−d)/2B)` — 두 번의 버림으로 생기는 잔여는
///      항상 0 또는 1 base unit이며, 어느 한쪽 편을 들지 않도록 프로토콜 정산 버킷(트레저리)에 합산한다.
///   3. 원금 부족(담보 가치 하락) 시 원금 비례 분배 — 잔여(0 또는 1)는 같은 규칙으로 트레저리.
///   4. 주문 배정 `floor(신청 × 매칭 / 자격 총액)` — 버림 잔여는 해당 주문의 환불액에 포함되어 소유자에게 돌아간다.
///   5. 상환 체감 잔액 방식 — 마지막 상환자가 남은 금액 전부를 받아 각 방향 풀이 정확히 0으로 끝난다.
pub mod math {
    /// bps 분모 (100% = 10,000)
    pub const BPS: u64 = 10_000;
    /// 공모 밴드 스캔 눈금 = 0.1%p (TS 엔진 `computeElasticClearing`과 같은 간격)
    pub const CLEARING_TICK_BPS: i32 = 10;
    /// 밴드 눈금 수 상한 (예: 0.0%~+8.0% = 81칸). 기본 공시 밴드 0.0%~+4.0%는 41칸.
    pub const MAX_BAND_TICKS: usize = 81;
    /// 공표 수익률·밴드 경계의 안전 범위 (±100%) — 오입력 방지용
    pub const MAX_ABS_RETURN_BPS: i32 = 10_000;
    /// 정산 밴드 B 상한 (±100%)
    pub const MAX_SETTLEMENT_BAND_BPS: i32 = 10_000;
    /// 마켓 ID 길이 (CohortVault.market_id)
    pub const MARKET_ID_LEN: usize = 24;

    #[derive(Debug, Clone, Copy, PartialEq, Eq)]
    pub enum MathError {
        Overflow,
        InvalidBandConfig,
        InvalidSettlementBand,
        InvalidFeeShare,
        ClearingKOutOfBand,
        ClearingKNotOptimal,
        InvalidCancelLimit,
        ReturnOutOfRange,
        ZeroPrincipal,
        InvalidRedeemAmount,
        ConservationViolated,
        InvalidMarketId,
    }

    #[derive(Debug, Clone, Copy, PartialEq, Eq)]
    pub enum OrderSide {
        Up,
        Down,
    }

    /// 마켓 ID 문자열(예: `"HAEUNDAE-1Y"`)을 24바이트 ASCII 0 패딩 배열로 바꾼다.
    pub fn encode_market_id(id: &str) -> Result<[u8; MARKET_ID_LEN], MathError> {
        let bytes = id.as_bytes();
        if bytes.is_empty()
            || bytes.len() > MARKET_ID_LEN
            || !bytes
                .iter()
                .all(|b| b.is_ascii_uppercase() || b.is_ascii_digit() || *b == b'-' || *b == b'_')
        {
            return Err(MathError::InvalidMarketId);
        }
        let mut out = [0u8; MARKET_ID_LEN];
        out[..bytes.len()].copy_from_slice(bytes);
        Ok(out)
    }

    /// 코호트 공시 파라미터 검증.
    pub fn validate_cohort_config(
        band_min_bps: i32,
        band_max_bps: i32,
        settlement_band_bps: i32,
        fee_share_bps: u16,
    ) -> Result<(), MathError> {
        if band_min_bps > band_max_bps
            || band_min_bps < -MAX_ABS_RETURN_BPS
            || band_max_bps > MAX_ABS_RETURN_BPS
            || band_min_bps.rem_euclid(CLEARING_TICK_BPS) != 0
            || band_max_bps.rem_euclid(CLEARING_TICK_BPS) != 0
            || band_tick_count(band_min_bps, band_max_bps) > MAX_BAND_TICKS
        {
            return Err(MathError::InvalidBandConfig);
        }
        if settlement_band_bps <= 0 || settlement_band_bps > MAX_SETTLEMENT_BAND_BPS {
            return Err(MathError::InvalidSettlementBand);
        }
        if fee_share_bps as u64 > BPS {
            return Err(MathError::InvalidFeeShare);
        }
        Ok(())
    }

    /// 밴드 눈금 수 (양 끝 포함). 호출 전 band_min <= band_max, 눈금 정렬을 가정한다.
    pub fn band_tick_count(band_min_bps: i32, band_max_bps: i32) -> usize {
        (((band_max_bps as i64 - band_min_bps as i64) / CLEARING_TICK_BPS as i64) + 1) as usize
    }

    /// 취소 한계를 히스토그램 칸 번호로 바꾼다. 한계는 밴드 안, 0.1%p 눈금 위여야 한다.
    pub fn cancel_limit_tick_index(
        band_min_bps: i32,
        band_max_bps: i32,
        cancel_limit_bps: i32,
    ) -> Result<usize, MathError> {
        if cancel_limit_bps < band_min_bps
            || cancel_limit_bps > band_max_bps
            || (cancel_limit_bps - band_min_bps).rem_euclid(CLEARING_TICK_BPS) != 0
        {
            return Err(MathError::InvalidCancelLimit);
        }
        Ok(((cancel_limit_bps - band_min_bps) / CLEARING_TICK_BPS) as usize)
    }

    /// 주문 자격: UP은 K* <= 한계일 때, DOWN은 K* >= 한계일 때 유지 (경계값은 자격 유지).
    pub fn is_order_eligible(
        side: OrderSide,
        cancel_enabled: bool,
        cancel_limit_bps: i32,
        k_bps: i32,
    ) -> bool {
        if !cancel_enabled {
            return true;
        }
        match side {
            OrderSide::Up => k_bps <= cancel_limit_bps,
            OrderSide::Down => k_bps >= cancel_limit_bps,
        }
    }

    #[derive(Debug, Clone, Copy, PartialEq, Eq)]
    pub struct ClearingScan {
        pub best_k_bps: i32,
        pub eligible_up: u64,
        pub eligible_down: u64,
        pub matched_per_side: u64,
    }

    /// 공모 밴드 전체를 0.1%p 간격으로 스캔해 1:1 매칭액 `min(UP 자격, DOWN 자격)`이 최대인 K*를 찾는다.
    ///
    /// - UP 자격(K) = 무조건 UP + Σ{한계 ≥ K} — K가 오를수록 줄어듦 (접미 합)
    /// - DOWN 자격(K) = 무조건 DOWN + Σ{한계 ≤ K} — K가 오를수록 늘어남 (접두 합)
    /// - 동률: 밴드 중앙에 더 가까운 K, 그래도 같으면 먼저 스캔된 낮은 K
    ///   (TS 엔진 `computeElasticClearing`의 `matched > best || (같음 && dist < bestDist)`와 동일)
    pub fn scan_clearing_band(
        band_min_bps: i32,
        band_max_bps: i32,
        up_no_cancel: u64,
        down_no_cancel: u64,
        up_cancel_at_tick: &[u64],
        down_cancel_at_tick: &[u64],
    ) -> Result<ClearingScan, MathError> {
        if band_min_bps > band_max_bps {
            return Err(MathError::InvalidBandConfig);
        }
        let n = band_tick_count(band_min_bps, band_max_bps);
        if n > MAX_BAND_TICKS || up_cancel_at_tick.len() < n || down_cancel_at_tick.len() < n {
            return Err(MathError::InvalidBandConfig);
        }

        let mut up_suffix: u128 = up_cancel_at_tick[..n].iter().map(|v| *v as u128).sum();
        let mut down_prefix: u128 = 0;
        let center2 = band_min_bps as i64 + band_max_bps as i64; // 중앙의 2배 (분수 회피)

        let mut best: Option<(ClearingScan, i64)> = None;
        for j in 0..n {
            let k = band_min_bps + (j as i32) * CLEARING_TICK_BPS;
            down_prefix += down_cancel_at_tick[j] as u128;
            let up_elig = up_no_cancel as u128 + up_suffix;
            let down_elig = down_no_cancel as u128 + down_prefix;
            let matched = up_elig.min(down_elig);
            let dist2 = (2 * k as i64 - center2).abs();

            let candidate = ClearingScan {
                best_k_bps: k,
                eligible_up: u64::try_from(up_elig).map_err(|_| MathError::Overflow)?,
                eligible_down: u64::try_from(down_elig).map_err(|_| MathError::Overflow)?,
                matched_per_side: u64::try_from(matched).map_err(|_| MathError::Overflow)?,
            };
            let better = match &best {
                None => true,
                Some((b, b_dist2)) => {
                    candidate.matched_per_side > b.matched_per_side
                        || (candidate.matched_per_side == b.matched_per_side && dist2 < *b_dist2)
                }
            };
            if better {
                best = Some((candidate, dist2));
            }
            // 다음 K부터는 한계 = 현재 K인 UP 청약이 자격을 잃는다
            up_suffix -= up_cancel_at_tick[j] as u128;
        }
        best.map(|(scan, _)| scan).ok_or(MathError::InvalidBandConfig)
    }

    #[derive(Debug, Clone, Copy, PartialEq, Eq)]
    pub enum ClearingDecision {
        Cleared { matched_per_side: u64 },
        Cancelled,
    }

    /// 마감 판정: (1) 밴드 범위 (2) 온체인 재계산 K*와 일치 (3) 최소 규모.
    pub fn evaluate_clearing(
        band_min_bps: i32,
        band_max_bps: i32,
        proposed_k_bps: i32,
        scan: &ClearingScan,
        min_matched_per_side: u64,
    ) -> Result<ClearingDecision, MathError> {
        if proposed_k_bps < band_min_bps || proposed_k_bps > band_max_bps {
            return Err(MathError::ClearingKOutOfBand);
        }
        if proposed_k_bps != scan.best_k_bps {
            return Err(MathError::ClearingKNotOptimal);
        }
        if scan.matched_per_side < min_matched_per_side || scan.matched_per_side == 0 {
            return Ok(ClearingDecision::Cancelled);
        }
        Ok(ClearingDecision::Cleared {
            matched_per_side: scan.matched_per_side,
        })
    }

    /// 안분 배정: 작은 쪽(자격 총액 ≤ 매칭액)은 전액, 큰 쪽은 `floor(신청 × 매칭 / 자격 총액)`.
    /// 모든 주문 배정의 합은 매칭액을 넘지 않는다 (Σ floor ≤ floor Σ).
    pub fn pro_rata_allocation(
        requested: u64,
        matched_per_side: u64,
        eligible_side_total: u64,
    ) -> Result<u64, MathError> {
        if requested > eligible_side_total {
            return Err(MathError::Overflow);
        }
        if eligible_side_total == 0 {
            return Ok(0);
        }
        if matched_per_side >= eligible_side_total {
            return Ok(requested);
        }
        let alloc = (requested as u128)
            .checked_mul(matched_per_side as u128)
            .ok_or(MathError::Overflow)?
            / eligible_side_total as u128;
        u64::try_from(alloc).map_err(|_| MathError::Overflow)
    }

    /// 공표 수익률 안전 범위 검증 (±100%).
    pub fn validate_observed_return(observed_return_bps: i32) -> Result<(), MathError> {
        if !(-MAX_ABS_RETURN_BPS..=MAX_ABS_RETURN_BPS).contains(&observed_return_bps) {
            return Err(MathError::ReturnOutOfRange);
        }
        Ok(())
    }

    /// `d = clip(R − K*, −B, +B)` (bps). i64로 계산해 i32 차이의 오버플로를 배제한다.
    pub fn clipped_delta_bps(
        observed_return_bps: i32,
        clearing_k_bps: i32,
        settlement_band_bps: i32,
    ) -> Result<i64, MathError> {
        if settlement_band_bps <= 0 || settlement_band_bps > MAX_SETTLEMENT_BAND_BPS {
            return Err(MathError::InvalidSettlementBand);
        }
        let band = settlement_band_bps as i64;
        Ok((observed_return_bps as i64 - clearing_k_bps as i64).clamp(-band, band))
    }

    #[derive(Debug, Clone, Copy, PartialEq, Eq)]
    pub struct SettlementInput {
        /// 오름 쪽 배정 원금 합계 (base units)
        pub up_principal: u64,
        /// 내림 쪽 배정 원금 합계 (base units)
        pub down_principal: u64,
        /// 정산 시점 에스크로 잔액 = 원금 + 운용 이자 (base units)
        pub total_pool: u64,
        /// 발생 이자 대비 수수료 (bps)
        pub fee_share_bps: u16,
        pub clearing_k_bps: i32,
        pub observed_return_bps: i32,
        pub settlement_band_bps: i32,
    }

    #[derive(Debug, Clone, Copy, PartialEq, Eq)]
    pub struct Settlement {
        pub up_payout: u64,
        pub down_payout: u64,
        /// 기본 수수료 + 분할 dust (트레저리로 이동)
        pub protocol_fee: u64,
        /// 이자 분할(또는 원금 비례 분배)에서 생긴 반올림 잔여 (0 또는 1)
        pub dust: u64,
        pub gross_yield: u64,
        pub net_yield: u64,
        pub up_interest: u64,
        pub down_interest: u64,
        /// 담보 가치가 원금보다 작을 때 부족분 (그 외 0)
        pub principal_shortfall: u64,
        pub clipped_delta_bps: i32,
    }

    /// 보존 정산.
    ///
    /// 이자 G = total_pool − (P_up + P_down) ≥ 0 인 경우:
    /// ```text
    ///   fee_base = floor(G × fee_bps / 10_000)          // 이자에서만 떼므로 원금은 건드리지 않음
    ///   N        = G − fee_base                          // 순이자 (= 2 × r_net × 매칭액)
    ///   d        = clip(R − K*, −B, +B)
    ///   up_i     = floor(N × (B + d) / 2B)               // r_UP   = r_net × (1 + d/B)
    ///   down_i   = floor(N × (B − d) / 2B)               // r_DOWN = r_net × (1 − d/B)
    ///   dust     = N − up_i − down_i ∈ {0, 1}  → protocol_fee = fee_base + dust
    /// ```
    /// 이자 G < 0 (담보 손실) 인 경우: 수수료 0, 이자 0, total_pool을 원금 비율로 분배.
    ///
    /// 오버플로 한계: N < 2^64, (B ± d) ≤ 2B ≤ 20,000 < 2^15 → 곱 < 2^79 ≪ 2^128.
    /// 원금 비례 분배의 곱 pool × P ≤ (2^64 − 1)^2 < 2^128. 모든 곱은 checked_mul로 한 번 더 막는다.
    pub fn compute_conservation_settlement(
        input: &SettlementInput,
    ) -> Result<Settlement, MathError> {
        if input.fee_share_bps as u64 > BPS {
            return Err(MathError::InvalidFeeShare);
        }
        let d = clipped_delta_bps(
            input.observed_return_bps,
            input.clearing_k_bps,
            input.settlement_band_bps,
        )?;
        let band = input.settlement_band_bps as u128;
        let up_principal = input.up_principal as u128;
        let down_principal = input.down_principal as u128;
        let principal = up_principal + down_principal; // u64 + u64 < 2^65, u128에서 안전
        if principal == 0 {
            return Err(MathError::ZeroPrincipal);
        }
        // 전제: 원금 합은 에스크로에 실제로 들어온 토큰이므로 토큰 공급량(u64) 이하다.
        // 이 전제를 벗어난 입력은 계산 도중이 아니라 입구에서 명시적으로 거절한다.
        if principal > u64::MAX as u128 {
            return Err(MathError::Overflow);
        }
        let pool = input.total_pool as u128;
        let to_u64 = |v: u128| u64::try_from(v).map_err(|_| MathError::Overflow);

        let s = if pool >= principal {
            let gross = pool - principal;
            let fee_base = gross
                .checked_mul(input.fee_share_bps as u128)
                .ok_or(MathError::Overflow)?
                / BPS as u128;
            let net = gross - fee_base;
            let up_weight = (band as i128 + d as i128) as u128; // 0 ..= 2B
            let down_weight = (band as i128 - d as i128) as u128; // 0 ..= 2B
            let up_i = net.checked_mul(up_weight).ok_or(MathError::Overflow)? / (2 * band);
            let down_i = net.checked_mul(down_weight).ok_or(MathError::Overflow)? / (2 * band);
            let dust = net - up_i - down_i;
            Settlement {
                up_payout: to_u64(up_principal + up_i)?,
                down_payout: to_u64(down_principal + down_i)?,
                protocol_fee: to_u64(fee_base + dust)?,
                dust: to_u64(dust)?,
                gross_yield: to_u64(gross)?,
                net_yield: to_u64(net)?,
                up_interest: to_u64(up_i)?,
                down_interest: to_u64(down_i)?,
                principal_shortfall: 0,
                clipped_delta_bps: d as i32,
            }
        } else {
            let up_pay =
                pool.checked_mul(up_principal).ok_or(MathError::Overflow)? / principal;
            let down_pay =
                pool.checked_mul(down_principal).ok_or(MathError::Overflow)? / principal;
            let dust = pool - up_pay - down_pay;
            Settlement {
                up_payout: to_u64(up_pay)?,
                down_payout: to_u64(down_pay)?,
                protocol_fee: to_u64(dust)?,
                dust: to_u64(dust)?,
                gross_yield: 0,
                net_yield: 0,
                up_interest: 0,
                down_interest: 0,
                principal_shortfall: to_u64(principal - pool)?,
                clipped_delta_bps: d as i32,
            }
        };

        if s.up_payout as u128 + s.down_payout as u128 + s.protocol_fee as u128 != pool {
            return Err(MathError::ConservationViolated);
        }
        Ok(s)
    }

    /// 보존 불변식 검사 (UI·감사 스크립트용 공개 함수).
    pub fn conservation_holds(s: &Settlement, total_pool: u64) -> bool {
        s.up_payout as u128 + s.down_payout as u128 + s.protocol_fee as u128 == total_pool as u128
    }

    /// 체감 잔액 상환: `floor(남은 지급액 × 소각량 / 현재 공급량)`, 소각량 == 공급량이면 남은 전액.
    pub fn redemption_payout(
        remaining_payout: u64,
        current_supply: u64,
        burn_amount: u64,
    ) -> Result<u64, MathError> {
        if burn_amount == 0 || current_supply == 0 || burn_amount > current_supply {
            return Err(MathError::InvalidRedeemAmount);
        }
        if burn_amount == current_supply {
            return Ok(remaining_payout);
        }
        let v = (remaining_payout as u128)
            .checked_mul(burn_amount as u128)
            .ok_or(MathError::Overflow)?
            / current_supply as u128;
        u64::try_from(v).map_err(|_| MathError::Overflow)
    }

    #[cfg(test)]
    mod tests {
        use super::*;

        /// tUSDY 소수 6자리 (Devnet 스크립트 `DECIMALS = 6`과 동일)
        const UNIT: u64 = 1_000_000;

        /// Devnet 8단계 데모 회차: 방향별 매칭 30,000 tUSDY, 국채 이자 3.75% = 2,250 tUSDY
        fn demo_input(observed_return_bps: i32) -> SettlementInput {
            SettlementInput {
                up_principal: 30_000 * UNIT,
                down_principal: 30_000 * UNIT,
                total_pool: 62_250 * UNIT,
                fee_share_bps: 1_000,
                clearing_k_bps: 230,
                observed_return_bps,
                settlement_band_bps: 1_000,
            }
        }

        fn assert_conserved(s: &Settlement, pool: u64) {
            assert!(conservation_holds(s, pool), "보존 불변식 위반: {:?} vs {}", s, pool);
            assert!(s.dust <= 1, "dust는 최대 1 base unit: {:?}", s);
        }

        // ---- 1. 정산 시나리오 -------------------------------------------------

        #[test]
        fn demo_plus_5_1_pct_vs_k_2_3_pct_matches_devnet_ledger() {
            // R=+5.1%, K*=+2.3%, B=±10% → d=+280bps
            // UP 31,296 (연 4.32%) + DOWN 30,729 (연 2.43%) + 수수료 225 = 62,250 tUSDY
            let s = compute_conservation_settlement(&demo_input(510)).unwrap();
            assert_eq!(s.clipped_delta_bps, 280);
            assert_eq!(s.gross_yield, 2_250 * UNIT);
            assert_eq!(s.net_yield, 2_025 * UNIT);
            assert_eq!(s.up_interest, 1_296 * UNIT);
            assert_eq!(s.down_interest, 729 * UNIT);
            assert_eq!(s.up_payout, 31_296 * UNIT);
            assert_eq!(s.down_payout, 30_729 * UNIT);
            assert_eq!(s.protocol_fee, 225 * UNIT);
            assert_eq!(s.dust, 0);
            assert_conserved(&s, 62_250 * UNIT);
        }

        #[test]
        fn extreme_down_minus_30_pct_up_interest_zero_principal_returned() {
            // R=−30% → d=clip(−3,230)=−1,000 → UP 이자 0, DOWN이 순이자 전부(연 6.75%)
            let s = compute_conservation_settlement(&demo_input(-3_000)).unwrap();
            assert_eq!(s.clipped_delta_bps, -1_000);
            assert_eq!(s.up_interest, 0);
            assert_eq!(s.up_payout, 30_000 * UNIT);
            assert_eq!(s.down_interest, 2_025 * UNIT);
            assert_eq!(s.down_payout, 32_025 * UNIT);
            assert_eq!(s.protocol_fee, 225 * UNIT);
            assert_conserved(&s, 62_250 * UNIT);
        }

        #[test]
        fn flat_zero_pct_return() {
            // R=0% → d=−230 → UP = 2,025 × 770/2,000 = 779.625, DOWN = 2,025 × 1,230/2,000 = 1,245.375
            let s = compute_conservation_settlement(&demo_input(0)).unwrap();
            assert_eq!(s.clipped_delta_bps, -230);
            assert_eq!(s.up_interest, 779_625_000);
            assert_eq!(s.down_interest, 1_245_375_000);
            assert_eq!(s.up_payout, 30_779_625_000);
            assert_eq!(s.down_payout, 31_245_375_000);
            assert_eq!(s.protocol_fee, 225 * UNIT);
            assert_eq!(s.dust, 0);
            assert_conserved(&s, 62_250 * UNIT);
        }

        #[test]
        fn extreme_up_plus_30_pct_down_interest_zero_principal_returned() {
            let s = compute_conservation_settlement(&demo_input(3_000)).unwrap();
            assert_eq!(s.clipped_delta_bps, 1_000);
            assert_eq!(s.up_payout, 32_025 * UNIT);
            assert_eq!(s.down_interest, 0);
            assert_eq!(s.down_payout, 30_000 * UNIT);
            assert_eq!(s.protocol_fee, 225 * UNIT);
            assert_conserved(&s, 62_250 * UNIT);
        }

        #[test]
        fn zero_treasury_rate_means_zero_fee_and_fee_never_touches_principal() {
            // 국채 금리 0% → 이자 0 → 수수료 0, 양쪽 모두 원금 그대로 (수수료는 이자에서만 뗀다)
            for r in [-3_000, -230, 0, 230, 510, 3_000] {
                let mut input = demo_input(r);
                input.total_pool = 60_000 * UNIT;
                let s = compute_conservation_settlement(&input).unwrap();
                assert_eq!(s.gross_yield, 0);
                assert_eq!(s.protocol_fee, 0);
                assert_eq!(s.up_payout, 30_000 * UNIT);
                assert_eq!(s.down_payout, 30_000 * UNIT);
                assert_conserved(&s, 60_000 * UNIT);
            }
        }

        #[test]
        fn odd_amount_dust_is_bounded_and_routed_to_protocol_bucket() {
            // P=1 tUSDY씩, 이자 1,112 base units, R=+3.33%, K*=0, B=±10%
            // fee_base = floor(1,112 × 0.1) = 111 → N = 1,001
            // up_i = floor(1,001 × 1,333 / 2,000) = 667, down_i = floor(1,001 × 667 / 2,000) = 333
            // dust = 1,001 − 667 − 333 = 1 → protocol_fee = 112
            let input = SettlementInput {
                up_principal: UNIT,
                down_principal: UNIT,
                total_pool: 2 * UNIT + 1_112,
                fee_share_bps: 1_000,
                clearing_k_bps: 0,
                observed_return_bps: 333,
                settlement_band_bps: 1_000,
            };
            let s = compute_conservation_settlement(&input).unwrap();
            assert_eq!(s.net_yield, 1_001);
            assert_eq!(s.up_interest, 667);
            assert_eq!(s.down_interest, 333);
            assert_eq!(s.dust, 1);
            assert_eq!(s.protocol_fee, 112);
            assert_eq!(s.up_payout, 1_000_667);
            assert_eq!(s.down_payout, 1_000_333);
            assert_conserved(&s, 2 * UNIT + 1_112);

            // d=0 이고 N이 홀수 → 정확히 반으로 못 나눔 → dust 1
            let mut even = input;
            even.observed_return_bps = 0;
            let s2 = compute_conservation_settlement(&even).unwrap();
            assert_eq!((s2.up_interest, s2.down_interest, s2.dust), (500, 500, 1));
            assert_conserved(&s2, 2 * UNIT + 1_112);
        }

        #[test]
        fn one_eok_token_pool_uses_u128_without_overflow() {
            // 방향별 1억 tUSDY (= 10^14 base units), 이자 3.75% = 750만 tUSDY
            let p = 100_000_000 * UNIT;
            let input = SettlementInput {
                up_principal: p,
                down_principal: p,
                total_pool: 2 * p + 7_500_000 * UNIT,
                fee_share_bps: 1_000,
                clearing_k_bps: 230,
                observed_return_bps: 510,
                settlement_band_bps: 1_000,
            };
            let s = compute_conservation_settlement(&input).unwrap();
            assert_eq!(s.protocol_fee, 750_000 * UNIT);
            assert_eq!(s.up_interest, 4_320_000 * UNIT); // 연 4.32%
            assert_eq!(s.down_interest, 2_430_000 * UNIT); // 연 2.43%
            assert_eq!(s.up_payout, 104_320_000 * UNIT);
            assert_eq!(s.down_payout, 102_430_000 * UNIT);
            assert_conserved(&s, 2 * p + 7_500_000 * UNIT);
        }

        #[test]
        fn near_u64_max_pool_stays_exact() {
            // 원금 합 ≈ u64::MAX/2, 풀 = u64::MAX: 중간 곱이 u64를 넘어도 u128로 정확히 계산
            let p = u64::MAX / 4;
            for (r, fee) in [(510, 1_000u16), (-10_000, 2_000), (10_000, 0), (231, 10_000)] {
                let input = SettlementInput {
                    up_principal: p,
                    down_principal: p,
                    total_pool: u64::MAX,
                    fee_share_bps: fee,
                    clearing_k_bps: 230,
                    observed_return_bps: r,
                    settlement_band_bps: 1_000,
                };
                let s = compute_conservation_settlement(&input).unwrap();
                assert_conserved(&s, u64::MAX);
            }
            // 손실 분기: 원금 합 = u64::MAX − 1, 풀 ≈ 원금의 절반 → pool × P ≈ 2^126 도 정확
            let half = u64::MAX / 2;
            let loss = SettlementInput {
                up_principal: half,
                down_principal: half,
                total_pool: half + 1,
                fee_share_bps: 1_000,
                clearing_k_bps: 0,
                observed_return_bps: 0,
                settlement_band_bps: 1_000,
            };
            let s = compute_conservation_settlement(&loss).unwrap();
            assert_conserved(&s, half + 1);
            assert_eq!(s.protocol_fee, s.dust);
            assert_eq!(s.principal_shortfall, 2 * half - (half + 1));
            // 원금 합이 u64를 넘는 입력(온체인에서는 불가능)은 입구에서 거절
            let impossible = SettlementInput {
                up_principal: u64::MAX,
                down_principal: 1,
                ..loss
            };
            assert_eq!(
                compute_conservation_settlement(&impossible),
                Err(MathError::Overflow)
            );
        }

        #[test]
        fn collateral_shortfall_shares_loss_pro_rata_with_no_fee() {
            // 담보 가치가 원금보다 600 tUSDY 적은 경우: 이자·수수료 0, 원금 비율대로 분배
            let input = SettlementInput {
                up_principal: 30_000 * UNIT,
                down_principal: 30_000 * UNIT,
                total_pool: 59_400 * UNIT,
                fee_share_bps: 1_000,
                clearing_k_bps: 230,
                observed_return_bps: 510,
                settlement_band_bps: 1_000,
            };
            let s = compute_conservation_settlement(&input).unwrap();
            assert_eq!(s.principal_shortfall, 600 * UNIT);
            assert_eq!(s.gross_yield, 0);
            assert_eq!(s.up_payout, 29_700 * UNIT);
            assert_eq!(s.down_payout, 29_700 * UNIT);
            assert_eq!(s.protocol_fee, 0);
            assert_conserved(&s, 59_400 * UNIT);

            // 홀수 잔액: dust 1이 생겨도 보존식은 정확
            let mut odd = input;
            odd.total_pool = 60_000 * UNIT - 1;
            let s2 = compute_conservation_settlement(&odd).unwrap();
            assert_eq!(s2.up_payout, 29_999_999_999);
            assert_eq!(s2.down_payout, 29_999_999_999);
            assert_eq!(s2.dust, 1);
            assert_conserved(&s2, 60_000 * UNIT - 1);
        }

        #[test]
        fn deterministic_fuzz_10k_cases_conservation_dust_and_monotonicity() {
            // 외부 크레이트 없이 결정론적 LCG로 1만 건: 보존식·dust ≤ 1·이자 바닥 0·R 단조성
            let mut seed: u64 = 0x5EED_EA7E_2026_1208;
            let mut next = |m: u64| -> u64 {
                seed = seed
                    .wrapping_mul(6_364_136_223_846_793_005)
                    .wrapping_add(1_442_695_040_888_963_407);
                (seed >> 11) % m
            };
            for _ in 0..10_000 {
                let up = 1 + next(1_000_000_000_000_000);
                let down = 1 + next(1_000_000_000_000_000);
                let principal = up + down;
                let pool = if next(5) == 0 {
                    principal - next(principal) // 손실 분기
                } else {
                    principal + next(100_000_000_000_000) // 이자 분기
                };
                let input = SettlementInput {
                    up_principal: up,
                    down_principal: down,
                    total_pool: pool,
                    fee_share_bps: next(2_001) as u16,
                    clearing_k_bps: next(801) as i32 - 400,
                    observed_return_bps: next(20_001) as i32 - 10_000,
                    settlement_band_bps: 1 + next(10_000) as i32,
                };
                let s = compute_conservation_settlement(&input).unwrap();
                assert_conserved(&s, pool);
                if pool >= principal {
                    assert!(s.up_payout >= up && s.down_payout >= down, "이자 바닥은 0");
                    assert_eq!(s.up_interest + s.down_interest + s.dust, s.net_yield);
                    // R이 1bp 오르면 UP 이자는 줄지 않는다
                    if input.observed_return_bps < MAX_ABS_RETURN_BPS {
                        let mut higher = input;
                        higher.observed_return_bps += 1;
                        let s_hi = compute_conservation_settlement(&higher).unwrap();
                        assert!(s_hi.up_interest >= s.up_interest);
                        assert!(s_hi.down_interest <= s.down_interest);
                    }
                } else {
                    assert_eq!(s.gross_yield, 0);
                    assert_eq!(s.protocol_fee, s.dust);
                }
            }
        }

        // ---- 2. 공모 밴드 마감 ------------------------------------------------

        /// 웹 워크스페이스 기본 장부 (cohort-engine.ts `createInitialOrders`, 단위: 만 원)
        /// UP: 3,000@3.5% · 4,500@3.0% · 5,000@2.5% · 2,500 무조건
        /// DOWN: 3,500@1.0% · 2,500@1.5% · 4,500@2.3%
        fn workspace_book() -> ([u64; MAX_BAND_TICKS], [u64; MAX_BAND_TICKS], u64, u64) {
            let mut up = [0u64; MAX_BAND_TICKS];
            let mut down = [0u64; MAX_BAND_TICKS];
            up[cancel_limit_tick_index(0, 400, 350).unwrap()] += 3_000;
            up[cancel_limit_tick_index(0, 400, 300).unwrap()] += 4_500;
            up[cancel_limit_tick_index(0, 400, 250).unwrap()] += 5_000;
            down[cancel_limit_tick_index(0, 400, 100).unwrap()] += 3_500;
            down[cancel_limit_tick_index(0, 400, 150).unwrap()] += 2_500;
            down[cancel_limit_tick_index(0, 400, 230).unwrap()] += 4_500;
            (up, down, 2_500, 0)
        }

        #[test]
        fn onchain_band_scan_reproduces_workspace_engine_k_plus_2_3_pct() {
            // TS 엔진과 같은 규칙으로 K*=+2.3%, UP 자격 15,000 · DOWN 자격 10,500 → 매칭 10,500
            let (up, down, up_nc, down_nc) = workspace_book();
            let scan = scan_clearing_band(0, 400, up_nc, down_nc, &up, &down).unwrap();
            assert_eq!(scan.best_k_bps, 230);
            assert_eq!(scan.eligible_up, 15_000);
            assert_eq!(scan.eligible_down, 10_500);
            assert_eq!(scan.matched_per_side, 10_500);

            // 오름 쪽 70% 안분: 2,100 + 3,150 + 3,500 + 1,750 = 10,500 (환불 4,500)
            let allocs: Vec<u64> = [3_000u64, 4_500, 5_000, 2_500]
                .iter()
                .map(|r| pro_rata_allocation(*r, scan.matched_per_side, scan.eligible_up).unwrap())
                .collect();
            assert_eq!(allocs, vec![2_100, 3_150, 3_500, 1_750]);
            assert_eq!(allocs.iter().sum::<u64>(), 10_500);
            // 내림 쪽은 작은 쪽이라 전액 배정
            assert_eq!(pro_rata_allocation(4_500, 10_500, 10_500).unwrap(), 4_500);
        }

        #[test]
        fn band_scan_tie_prefers_band_center() {
            // 취소 조건 없는 UP 40,000 / DOWN 30,000 → 밴드 전 구간 매칭 30,000 동률 → 중앙 +2.0%
            let zero = [0u64; MAX_BAND_TICKS];
            let scan = scan_clearing_band(0, 400, 40_000, 30_000, &zero, &zero).unwrap();
            assert_eq!(scan.best_k_bps, 200);
            assert_eq!(scan.matched_per_side, 30_000);
            // Devnet 데모 배정: UP 40,000 중 30,000 배정, 10,000 즉시 환불
            assert_eq!(pro_rata_allocation(40_000, 30_000, 40_000).unwrap(), 30_000);

            // 동률 구간 0.1~0.3% 안에 중앙 0.2%가 있으면 중앙
            let mut up = [0u64; MAX_BAND_TICKS];
            let mut down = [0u64; MAX_BAND_TICKS];
            up[3] = 100; // UP: K ≤ 0.3%
            down[1] = 100; // DOWN: K ≥ 0.1%
            let scan2 = scan_clearing_band(0, 40, 0, 0, &up, &down).unwrap();
            assert_eq!(scan2.matched_per_side, 100);
            assert_eq!(scan2.best_k_bps, 20);

            // 밴드 0.0~0.3%(중앙 0.15%)에서 0.1%·0.2%가 동률이고 중앙과 거리도 같으면 낮은 K
            let mut up3 = [0u64; MAX_BAND_TICKS];
            let mut down3 = [0u64; MAX_BAND_TICKS];
            up3[2] = 100; // UP: K ≤ 0.2%
            down3[1] = 100; // DOWN: K ≥ 0.1%
            let scan3 = scan_clearing_band(0, 30, 0, 0, &up3, &down3).unwrap();
            assert_eq!(scan3.matched_per_side, 100);
            assert_eq!(scan3.best_k_bps, 10);
        }

        #[test]
        fn clearing_validation_band_optimality_and_min_size() {
            let (up, down, up_nc, down_nc) = workspace_book();
            let scan = scan_clearing_band(0, 400, up_nc, down_nc, &up, &down).unwrap();
            // 밴드 밖 K* 거절
            assert_eq!(
                evaluate_clearing(0, 400, 450, &scan, 1),
                Err(MathError::ClearingKOutOfBand)
            );
            assert_eq!(
                evaluate_clearing(0, 400, -10, &scan, 1),
                Err(MathError::ClearingKOutOfBand)
            );
            // 밴드 안이지만 최대 매칭 지점이 아니면 거절 (운영자 오입력·조작 방지)
            assert_eq!(
                evaluate_clearing(0, 400, 250, &scan, 1),
                Err(MathError::ClearingKNotOptimal)
            );
            // 최소 규모 미달 → 회차 취소
            assert_eq!(
                evaluate_clearing(0, 400, 230, &scan, 10_501),
                Ok(ClearingDecision::Cancelled)
            );
            // 통과
            assert_eq!(
                evaluate_clearing(0, 400, 230, &scan, 10_000),
                Ok(ClearingDecision::Cleared { matched_per_side: 10_500 })
            );
            // 수요 0 → 취소
            let zero = [0u64; MAX_BAND_TICKS];
            let empty = scan_clearing_band(0, 400, 0, 0, &zero, &zero).unwrap();
            assert_eq!(
                evaluate_clearing(0, 400, empty.best_k_bps, &empty, 1),
                Ok(ClearingDecision::Cancelled)
            );
        }

        #[test]
        fn eligibility_cancel_limits_and_grid_rules() {
            // UP: K* > 한계면 취소, DOWN: K* < 한계면 취소, 경계값은 유지
            assert!(is_order_eligible(OrderSide::Up, true, 230, 230));
            assert!(!is_order_eligible(OrderSide::Up, true, 220, 230));
            assert!(is_order_eligible(OrderSide::Down, true, 230, 230));
            assert!(!is_order_eligible(OrderSide::Down, true, 240, 230));
            assert!(is_order_eligible(OrderSide::Up, false, -9_999, 400));
            // 한계는 밴드 안 0.1%p 눈금 위만 허용
            assert_eq!(cancel_limit_tick_index(0, 400, 0), Ok(0));
            assert_eq!(cancel_limit_tick_index(0, 400, 400), Ok(40));
            assert_eq!(cancel_limit_tick_index(0, 400, 235), Err(MathError::InvalidCancelLimit));
            assert_eq!(cancel_limit_tick_index(0, 400, 410), Err(MathError::InvalidCancelLimit));
            assert_eq!(cancel_limit_tick_index(-200, 200, -200), Ok(0));
            // floor 배정 합은 매칭액을 넘지 않고, 잔여는 환불로 돌아간다
            let reqs = [1u64, 1, 1];
            let total: u64 = reqs.iter().map(|r| pro_rata_allocation(*r, 2, 3).unwrap()).sum();
            assert!(total <= 2);
            assert_eq!(pro_rata_allocation(4, 1, 3), Err(MathError::Overflow));
        }

        #[test]
        fn config_and_oracle_sanity_checks() {
            assert_eq!(validate_cohort_config(0, 400, 1_000, 1_000), Ok(()));
            assert_eq!(validate_cohort_config(400, 0, 1_000, 1_000), Err(MathError::InvalidBandConfig));
            assert_eq!(validate_cohort_config(0, 405, 1_000, 1_000), Err(MathError::InvalidBandConfig));
            assert_eq!(validate_cohort_config(0, 810, 1_000, 1_000), Err(MathError::InvalidBandConfig));
            assert_eq!(validate_cohort_config(0, 800, 1_000, 1_000), Ok(()));
            assert_eq!(validate_cohort_config(0, 400, 0, 1_000), Err(MathError::InvalidSettlementBand));
            assert_eq!(validate_cohort_config(0, 400, 1_000, 10_001), Err(MathError::InvalidFeeShare));
            assert_eq!(validate_observed_return(-10_000), Ok(()));
            assert_eq!(validate_observed_return(10_001), Err(MathError::ReturnOutOfRange));
            assert_eq!(
                compute_conservation_settlement(&SettlementInput {
                    up_principal: 0,
                    down_principal: 0,
                    total_pool: 1,
                    fee_share_bps: 1_000,
                    clearing_k_bps: 0,
                    observed_return_bps: 0,
                    settlement_band_bps: 1_000,
                }),
                Err(MathError::ZeroPrincipal)
            );
        }

        #[test]
        fn multi_market_ids_fit_24_bytes() {
            // busan-markets.ts MARKET_IDS 7종 전부 24바이트 안에 들어간다
            for id in [
                "BUSAN-ALL-1Y",
                "HAEUNDAE-1Y",
                "SUYEONG-NAM-1Y",
                "BUSANJIN-DONGNAE-1Y",
                "GANGSEO-EDC-1Y",
                "SEOMYEON-RETAIL-1Y",
                "BIFC-OFFICE-1Y",
            ] {
                let enc = encode_market_id(id).unwrap();
                assert_eq!(&enc[..id.len()], id.as_bytes());
                assert!(enc[id.len()..].iter().all(|b| *b == 0));
            }
            assert_eq!(encode_market_id(""), Err(MathError::InvalidMarketId));
            assert_eq!(
                encode_market_id("THIS-MARKET-ID-IS-WAY-TOO-LONG"),
                Err(MathError::InvalidMarketId)
            );
            assert_eq!(encode_market_id("haeundae"), Err(MathError::InvalidMarketId));
        }

        // ---- 3. 상환 ---------------------------------------------------------

        #[test]
        fn declining_balance_redemption_drains_side_pool_exactly() {
            // 지급 1,001 base units를 지분 1·1·1로 상환: 333 → 334 → 334 (합 1,001, 잔액 0)
            let (mut remaining, mut supply) = (1_001u64, 3u64);
            let mut paid = Vec::new();
            for _ in 0..3 {
                let p = redemption_payout(remaining, supply, 1).unwrap();
                paid.push(p);
                remaining -= p;
                supply -= 1;
            }
            assert_eq!(paid, vec![333, 334, 334]);
            assert_eq!(remaining, 0);

            // Devnet 데모 UP 풀 31,296 tUSDY를 홀수 지분 3명이 상환해도 정확히 0으로 끝남
            let mut remaining = 31_296 * UNIT;
            let mut supply = 30_000 * UNIT;
            for burn in [10_000 * UNIT + 1, 10_000 * UNIT + 7, 10_000 * UNIT - 8] {
                let p = redemption_payout(remaining, supply, burn).unwrap();
                remaining -= p;
                supply -= burn;
            }
            assert_eq!(supply, 0);
            assert_eq!(remaining, 0);

            assert_eq!(redemption_payout(10, 5, 0), Err(MathError::InvalidRedeemAmount));
            assert_eq!(redemption_payout(10, 5, 6), Err(MathError::InvalidRedeemAmount));
        }
    }
}

/// Token-2022 민트 확장(TLV) 읽기 — 순수 Rust, 의존성 0.
///
/// 민트 계정 레이아웃 (`@solana/spl-token 0.4.15` 상수와 대조):
/// `[0..82)` Mint 본체 · `[82..165)` 0 패딩 · `[165]` AccountType(1 = Mint) ·
/// `[166..)` TLV 반복 (type u16 LE, length u16 LE, value).
/// 확장 번호: TransferFeeConfig 1 · DefaultAccountState 6 · PermanentDelegate 12 ·
/// TransferHook 14 · MetadataPointer 18 · TokenMetadata 19 · PausableConfig 26 · PermissionedBurn 28.
pub mod token2022_ext {
    pub const BASE_MINT_LEN: usize = 82;
    pub const ACCOUNT_TYPE_OFFSET: usize = 165;
    pub const TLV_START: usize = 166;
    pub const ACCOUNT_TYPE_MINT: u8 = 1;
    const TLV_HEADER_LEN: usize = 4;

    pub const EXT_UNINITIALIZED: u16 = 0;
    pub const EXT_TRANSFER_FEE_CONFIG: u16 = 1;
    pub const EXT_DEFAULT_ACCOUNT_STATE: u16 = 6;
    pub const EXT_PERMANENT_DELEGATE: u16 = 12;
    pub const EXT_TRANSFER_HOOK: u16 = 14;
    pub const EXT_METADATA_POINTER: u16 = 18;
    pub const EXT_TOKEN_METADATA: u16 = 19;
    pub const EXT_PAUSABLE_CONFIG: u16 = 26;
    pub const EXT_PERMISSIONED_BURN: u16 = 28;

    /// 지분 민트 확장 허용목록. 그 밖의 확장(PermissionedBurn·PermanentDelegate·TransferHook·
    /// TransferFee·MintCloseAuthority·ConfidentialTransfer 등)은 모두 거절한다.
    pub const SHARE_MINT_ALLOWED_EXTENSIONS: [u16; 4] = [
        EXT_DEFAULT_ACCOUNT_STATE,
        EXT_PAUSABLE_CONFIG,
        EXT_METADATA_POINTER,
        EXT_TOKEN_METADATA,
    ];

    /// `AccountState::Frozen`
    pub const ACCOUNT_STATE_FROZEN: u8 = 2;
    /// PausableConfig = authority(32) + paused(1)
    pub const PAUSABLE_CONFIG_LEN: usize = 33;

    /// `TokenInstruction::PausableExtension`
    pub const IX_PAUSABLE_EXTENSION: u8 = 44;
    /// `PausableInstruction::Pause`
    pub const PAUSABLE_PAUSE: u8 = 1;
    /// `PausableInstruction::Resume`
    pub const PAUSABLE_RESUME: u8 = 2;

    #[derive(Debug, Clone, Copy, PartialEq, Eq)]
    pub enum ExtError {
        NotAMint,
        Malformed,
        ExtensionNotAllowed(u16),
        DefaultStateMissing,
        DefaultStateNotFrozen,
        PausableMissing,
        PauseAuthorityMismatch,
        AlreadyPaused,
    }

    #[derive(Debug, Clone, Copy, PartialEq, Eq)]
    pub struct PausableState {
        pub authority: [u8; 32],
        pub paused: bool,
    }

    /// Pause/Resume 명령 데이터 `[44, op]`.
    pub fn pausable_ix_data(op: u8) -> [u8; 2] {
        [IX_PAUSABLE_EXTENSION, op]
    }

    /// TLV 항목을 차례로 방문한다. 확장 없는 82바이트 민트는 항목 0개.
    fn for_each_extension<F>(data: &[u8], mut visit: F) -> Result<(), ExtError>
    where
        F: FnMut(u16, &[u8]) -> Result<(), ExtError>,
    {
        if data.len() == BASE_MINT_LEN {
            return Ok(());
        }
        if data.len() <= ACCOUNT_TYPE_OFFSET {
            return Err(ExtError::Malformed);
        }
        if data[ACCOUNT_TYPE_OFFSET] != ACCOUNT_TYPE_MINT {
            return Err(ExtError::NotAMint);
        }
        let mut i = TLV_START;
        while i + TLV_HEADER_LEN <= data.len() {
            let ext_type = u16::from_le_bytes([data[i], data[i + 1]]);
            if ext_type == EXT_UNINITIALIZED {
                break; // 나머지는 미사용 공간
            }
            let len = u16::from_le_bytes([data[i + 2], data[i + 3]]) as usize;
            let start = i + TLV_HEADER_LEN;
            let end = start.checked_add(len).ok_or(ExtError::Malformed)?;
            if end > data.len() {
                return Err(ExtError::Malformed);
            }
            visit(ext_type, &data[start..end])?;
            i = end;
        }
        Ok(())
    }

    pub fn has_extension(data: &[u8], ext: u16) -> Result<bool, ExtError> {
        let mut found = false;
        for_each_extension(data, |t, _| {
            if t == ext {
                found = true;
            }
            Ok(())
        })?;
        Ok(found)
    }

    pub fn pausable_state(data: &[u8]) -> Result<Option<PausableState>, ExtError> {
        let mut state = None;
        for_each_extension(data, |t, v| {
            if t == EXT_PAUSABLE_CONFIG {
                if v.len() != PAUSABLE_CONFIG_LEN || v[32] > 1 {
                    return Err(ExtError::Malformed);
                }
                let mut authority = [0u8; 32];
                authority.copy_from_slice(&v[..32]);
                state = Some(PausableState {
                    authority,
                    paused: v[32] == 1,
                });
            }
            Ok(())
        })?;
        Ok(state)
    }

    /// 지분 민트 확장 검증: 허용목록 밖 확장 0개, `DefaultAccountState == Frozen`,
    /// `PausableConfig.authority == 코호트 PDA`, 초기화 시점에는 정지 해제 상태.
    pub fn validate_share_mint(
        data: &[u8],
        expected_pause_authority: &[u8; 32],
    ) -> Result<(), ExtError> {
        let mut default_state: Option<u8> = None;
        for_each_extension(data, |t, v| {
            if !SHARE_MINT_ALLOWED_EXTENSIONS.contains(&t) {
                return Err(ExtError::ExtensionNotAllowed(t));
            }
            if t == EXT_DEFAULT_ACCOUNT_STATE {
                if v.len() != 1 {
                    return Err(ExtError::Malformed);
                }
                default_state = Some(v[0]);
            }
            Ok(())
        })?;
        match default_state {
            None => return Err(ExtError::DefaultStateMissing),
            Some(s) if s != ACCOUNT_STATE_FROZEN => return Err(ExtError::DefaultStateNotFrozen),
            _ => {}
        }
        let pausable = pausable_state(data)?.ok_or(ExtError::PausableMissing)?;
        if &pausable.authority != expected_pause_authority {
            return Err(ExtError::PauseAuthorityMismatch);
        }
        if pausable.paused {
            return Err(ExtError::AlreadyPaused);
        }
        Ok(())
    }

    #[cfg(test)]
    mod tests {
        use super::*;

        const PDA: [u8; 32] = [7u8; 32];

        /// 테스트용 Token-2022 민트 바이트: 본체 82 + 패딩 + AccountType + TLV
        fn mint_with(exts: &[(u16, Vec<u8>)]) -> Vec<u8> {
            let mut d = vec![0u8; ACCOUNT_TYPE_OFFSET];
            d[45] = 6; // decimals 위치 (형식상 값)
            d.push(ACCOUNT_TYPE_MINT);
            for (t, v) in exts {
                d.extend_from_slice(&t.to_le_bytes());
                d.extend_from_slice(&(v.len() as u16).to_le_bytes());
                d.extend_from_slice(v);
            }
            d
        }

        fn pausable(auth: [u8; 32], paused: bool) -> (u16, Vec<u8>) {
            let mut v = auth.to_vec();
            v.push(paused as u8);
            (EXT_PAUSABLE_CONFIG, v)
        }

        fn frozen_default() -> (u16, Vec<u8>) {
            (EXT_DEFAULT_ACCOUNT_STATE, vec![ACCOUNT_STATE_FROZEN])
        }

        #[test]
        fn valid_share_mint_frozen_default_plus_pausable_passes() {
            let d = mint_with(&[frozen_default(), pausable(PDA, false)]);
            assert_eq!(validate_share_mint(&d, &PDA), Ok(()));
            assert_eq!(
                pausable_state(&d).unwrap(),
                Some(PausableState { authority: PDA, paused: false })
            );
            // 정지 후 상태 읽기 (enter_observation_pause의 CPI 후 확인 경로)
            let paused = mint_with(&[frozen_default(), pausable(PDA, true)]);
            assert!(pausable_state(&paused).unwrap().unwrap().paused);
            // 메타데이터 확장은 허용
            let with_meta = mint_with(&[
                frozen_default(),
                pausable(PDA, false),
                (EXT_METADATA_POINTER, vec![0u8; 64]),
            ]);
            assert_eq!(validate_share_mint(&with_meta, &PDA), Ok(()));
        }

        #[test]
        fn permissioned_burn_and_other_privileged_extensions_are_rejected() {
            for forbidden in [
                EXT_PERMISSIONED_BURN,
                EXT_PERMANENT_DELEGATE,
                EXT_TRANSFER_HOOK,
                EXT_TRANSFER_FEE_CONFIG,
            ] {
                let d = mint_with(&[frozen_default(), pausable(PDA, false), (forbidden, vec![0u8; 32])]);
                assert_eq!(
                    validate_share_mint(&d, &PDA),
                    Err(ExtError::ExtensionNotAllowed(forbidden))
                );
            }
        }

        #[test]
        fn missing_or_misconfigured_extensions_are_rejected() {
            let no_default = mint_with(&[pausable(PDA, false)]);
            assert_eq!(validate_share_mint(&no_default, &PDA), Err(ExtError::DefaultStateMissing));

            let initialized_default =
                mint_with(&[(EXT_DEFAULT_ACCOUNT_STATE, vec![1]), pausable(PDA, false)]);
            assert_eq!(
                validate_share_mint(&initialized_default, &PDA),
                Err(ExtError::DefaultStateNotFrozen)
            );

            let no_pausable = mint_with(&[frozen_default()]);
            assert_eq!(validate_share_mint(&no_pausable, &PDA), Err(ExtError::PausableMissing));

            let wrong_auth = mint_with(&[frozen_default(), pausable([9u8; 32], false)]);
            assert_eq!(
                validate_share_mint(&wrong_auth, &PDA),
                Err(ExtError::PauseAuthorityMismatch)
            );

            let pre_paused = mint_with(&[frozen_default(), pausable(PDA, true)]);
            assert_eq!(validate_share_mint(&pre_paused, &PDA), Err(ExtError::AlreadyPaused));
        }

        #[test]
        fn malformed_and_base_only_layouts() {
            // 확장 없는 82바이트 민트: 확장 0개 → 지분 민트로는 거절
            let base = vec![0u8; BASE_MINT_LEN];
            assert_eq!(has_extension(&base, EXT_PAUSABLE_CONFIG), Ok(false));
            assert_eq!(validate_share_mint(&base, &PDA), Err(ExtError::DefaultStateMissing));
            // 길이가 TLV 범위를 넘는 항목
            let mut bad = mint_with(&[frozen_default()]);
            bad.extend_from_slice(&EXT_PAUSABLE_CONFIG.to_le_bytes());
            bad.extend_from_slice(&(200u16).to_le_bytes());
            assert_eq!(pausable_state(&bad), Err(ExtError::Malformed));
            // AccountType이 Mint(1)가 아님 (토큰 계정 = 2)
            let mut acct = mint_with(&[frozen_default()]);
            acct[ACCOUNT_TYPE_OFFSET] = 2;
            assert_eq!(has_extension(&acct, EXT_DEFAULT_ACCOUNT_STATE), Err(ExtError::NotAMint));
            // 82 < len <= 165 은 잘못된 길이
            assert_eq!(has_extension(&[0u8; 100], 6), Err(ExtError::Malformed));
            // 0 패딩 뒤 TLV 종료
            let mut padded = mint_with(&[frozen_default(), pausable(PDA, false)]);
            padded.extend_from_slice(&[0u8; 16]);
            assert_eq!(validate_share_mint(&padded, &PDA), Ok(()));
        }

        #[test]
        fn pausable_instruction_bytes_match_spl_token_js() {
            // @solana/spl-token 0.4.15: TokenInstruction.PausableExtension = 44, Pause = 1, Resume = 2
            assert_eq!(pausable_ix_data(PAUSABLE_PAUSE), [44, 1]);
            assert_eq!(pausable_ix_data(PAUSABLE_RESUME), [44, 2]);
        }
    }
}

// ===========================================================================
// ==== END PURE MODULES ====
// ===========================================================================
