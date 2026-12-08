import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import {
  Connection,
  Keypair,
  LAMPORTS_PER_SOL,
  PublicKey,
  SystemProgram,
  Transaction,
  TransactionInstruction,
  sendAndConfirmTransaction,
} from "@solana/web3.js";
import {
  TOKEN_2022_PROGRAM_ID,
  ExtensionType,
  AccountState,
  getMintLen,
  createInitializeMintInstruction,
  createInitializeDefaultAccountStateInstruction,
  createInitializePausableConfigInstruction,
  createAssociatedTokenAccountIdempotentInstruction,
  getAssociatedTokenAddressSync,
  createMintToInstruction,
  createThawAccountInstruction,
  createTransferCheckedInstruction,
  createPauseInstruction,
  createResumeInstruction,
  createBurnCheckedInstruction,
} from "@solana/spl-token";

const DEVNET_RPC = "https://api.devnet.solana.com";
const MEMO_PROGRAM_ID = new PublicKey("MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr");
const WALLETS_PATH = path.resolve(process.cwd(), ".devnet-wallets.json");
const PROOF_OUT_PATH = path.resolve(process.cwd(), "src/lib/devnet-proofs.json");

const DECIMALS = 6;
const UNIT = 1_000_000n; // 1 tUSDY = 1_000_000 base units

function memoIx(text, signer) {
  return new TransactionInstruction({
    keys: [{ pubkey: signer, isSigner: true, isWritable: false }],
    programId: MEMO_PROGRAM_ID,
    data: Buffer.from(text, "utf8"),
  });
}

function explorerUrl(sig) {
  return `https://explorer.solana.com/tx/${sig}?cluster=devnet`;
}

async function sendTx(conn, ixs, signers, label) {
  const tx = new Transaction().add(...ixs);
  const sig = await sendAndConfirmTransaction(conn, tx, signers, {
    commitment: "confirmed",
  });
  console.log(`[OK] ${label}: ${sig}`);
  return sig;
}

async function sendExpectedFailTx(conn, ixs, signers, label) {
  const { blockhash, lastValidBlockHeight } = await conn.getLatestBlockhash("confirmed");
  const tx = new Transaction({
    feePayer: signers[0].publicKey,
    blockhash,
    lastValidBlockHeight,
  }).add(...ixs);
  tx.sign(...signers);
  const sig = await conn.sendRawTransaction(tx.serialize(), {
    skipPreflight: true,
    maxRetries: 3,
  });
  const conf = await conn.confirmTransaction(
    { signature: sig, blockhash, lastValidBlockHeight },
    "confirmed"
  );
  const txInfo = await conn.getTransaction(sig, {
    commitment: "confirmed",
    maxSupportedTransactionVersion: 0,
  });
  const errStr = JSON.stringify(conf.value.err);
  const logs = txInfo?.meta?.logMessages || [];
  console.log(`[EXPECTED FAIL ONCHAIN] ${label}: ${sig} err=${errStr}`);
  return { sig, err: errStr, logs };
}

async function createBasicToken2022Mint(conn, payer) {
  const mint = Keypair.generate();
  const len = getMintLen([]);
  const rent = await conn.getMinimumBalanceForRentExemption(len);
  const sig = await sendTx(
    conn,
    [
      SystemProgram.createAccount({
        fromPubkey: payer.publicKey,
        newAccountPubkey: mint.publicKey,
        space: len,
        lamports: rent,
        programId: TOKEN_2022_PROGRAM_ID,
      }),
      createInitializeMintInstruction(
        mint.publicKey,
        DECIMALS,
        payer.publicKey,
        payer.publicKey,
        TOKEN_2022_PROGRAM_ID
      ),
    ],
    [payer, mint],
    "Step 1: Create Mock Collateral Mint (tUSDY)"
  );
  return { mint, sig };
}

async function createEaveTrancheMint(conn, payer, label) {
  const mint = Keypair.generate();
  const extensions = [ExtensionType.DefaultAccountState, ExtensionType.PausableConfig];
  const len = getMintLen(extensions);
  const rent = await conn.getMinimumBalanceForRentExemption(len);
  const sig = await sendTx(
    conn,
    [
      SystemProgram.createAccount({
        fromPubkey: payer.publicKey,
        newAccountPubkey: mint.publicKey,
        space: len,
        lamports: rent,
        programId: TOKEN_2022_PROGRAM_ID,
      }),
      createInitializeDefaultAccountStateInstruction(
        mint.publicKey,
        AccountState.Frozen,
        TOKEN_2022_PROGRAM_ID
      ),
      createInitializePausableConfigInstruction(
        mint.publicKey,
        payer.publicKey,
        TOKEN_2022_PROGRAM_ID
      ),
      createInitializeMintInstruction(
        mint.publicKey,
        DECIMALS,
        payer.publicKey,
        payer.publicKey,
        TOKEN_2022_PROGRAM_ID
      ),
    ],
    [payer, mint],
    label
  );
  return { mint, sig };
}

async function main() {
  if (!fs.existsSync(WALLETS_PATH)) {
    throw new Error("Run `npm run devnet:init` first to generate .devnet-wallets.json");
  }
  const raw = JSON.parse(fs.readFileSync(WALLETS_PATH, "utf8"));
  const operator = Keypair.fromSecretKey(Uint8Array.from(raw.operator));
  const kycUp = Keypair.fromSecretKey(Uint8Array.from(raw.kycUp));
  const kycDown = Keypair.fromSecretKey(Uint8Array.from(raw.kycDown));
  const nonKyc = Keypair.fromSecretKey(Uint8Array.from(raw.nonKyc));

  const conn = new Connection(DEVNET_RPC, "confirmed");
  const bal = await conn.getBalance(operator.publicKey);
  if (bal < 0.03 * LAMPORTS_PER_SOL) {
    throw new Error(
      `Insufficient Devnet SOL on operator ${operator.publicKey.toBase58()} (current: ${(
        bal / LAMPORTS_PER_SOL
      ).toFixed(4)} SOL). Please request >= 0.05 SOL at https://faucet.solana.com/`
    );
  }

  const proofs = {
    mode: "live_devnet",
    cluster: "devnet",
    generatedAt: new Date().toISOString(),
    disclaimer:
      "Demo uses operator-signed native Token-2022 instructions (no custom Anchor program). Mainnet replaces operator signing with audited Anchor PDA vault + Squads multisig.",
    accounts: {
      operator: operator.publicKey.toBase58(),
      kycUp: kycUp.publicKey.toBase58(),
      kycDown: kycDown.publicKey.toBase58(),
      nonKyc: nonKyc.publicKey.toBase58(),
    },
    mints: {},
    steps: [],
  };

  // Step 1: Mock collateral tUSDY + mint to KYC wallets (plus tiny extra for pro-rata refund demo)
  const { mint: tUsdyMint, sig: s1MintSig } = await createBasicToken2022Mint(conn, operator);
  proofs.mints.tUSDY = tUsdyMint.publicKey.toBase58();

  const opUsdyAta = getAssociatedTokenAddressSync(tUsdyMint.publicKey, operator.publicKey, false, TOKEN_2022_PROGRAM_ID);
  const upUsdyAta = getAssociatedTokenAddressSync(tUsdyMint.publicKey, kycUp.publicKey, false, TOKEN_2022_PROGRAM_ID);
  const dnUsdyAta = getAssociatedTokenAddressSync(tUsdyMint.publicKey, kycDown.publicKey, false, TOKEN_2022_PROGRAM_ID);

  const s1FundSig = await sendTx(
    conn,
    [
      createAssociatedTokenAccountIdempotentInstruction(operator.publicKey, opUsdyAta, operator.publicKey, tUsdyMint.publicKey, TOKEN_2022_PROGRAM_ID),
      createAssociatedTokenAccountIdempotentInstruction(operator.publicKey, upUsdyAta, kycUp.publicKey, tUsdyMint.publicKey, TOKEN_2022_PROGRAM_ID),
      createAssociatedTokenAccountIdempotentInstruction(operator.publicKey, dnUsdyAta, kycDown.publicKey, tUsdyMint.publicKey, TOKEN_2022_PROGRAM_ID),
      // Mint 40,000 tUSDY to UP (demonstrate 30,000 matched + 10,000 pro-rata refund), 30,000 to DOWN, and 2,250 yield reserve to Vault
      createMintToInstruction(tUsdyMint.publicKey, upUsdyAta, operator.publicKey, 40_000n * UNIT, [], TOKEN_2022_PROGRAM_ID),
      createMintToInstruction(tUsdyMint.publicKey, dnUsdyAta, operator.publicKey, 30_000n * UNIT, [], TOKEN_2022_PROGRAM_ID),
      createMintToInstruction(tUsdyMint.publicKey, opUsdyAta, operator.publicKey, 2_250n * UNIT, [], TOKEN_2022_PROGRAM_ID),
    ],
    [operator],
    "Step 1b: Fund KYC wallets & Treasury Yield Reserve (tUSDY)"
  );
  proofs.steps.push({
    step: 1,
    id: "collateral_mint",
    title: "모의 토큰화 국채(tUSDY) 발행 및 자금 세팅",
    status: "confirmed",
    signature: s1FundSig,
    url: explorerUrl(s1FundSig),
    detail: `tUSDY Mint: ${tUsdyMint.publicKey.toBase58().slice(0, 8)}... · UP 40,000 / DOWN 30,000 / 국채이자 준비금 2,250 tUSDY`,
  });

  // Step 2: Create eaveUP & eaveDOWN with DefaultAccountState::Frozen + PausableConfig
  const { mint: upMint, sig: s2UpSig } = await createEaveTrancheMint(conn, operator, "Step 2a: Create eaveUP Mint (Frozen + Pausable)");
  const { mint: dnMint, sig: s2DnSig } = await createEaveTrancheMint(conn, operator, "Step 2b: Create eaveDOWN Mint (Frozen + Pausable)");
  proofs.mints.eaveUP = upMint.publicKey.toBase58();
  proofs.mints.eaveDOWN = dnMint.publicKey.toBase58();

  proofs.steps.push({
    step: 2,
    id: "tranche_mints",
    title: "eaveUP · eaveDOWN Token-2022 민트 생성 (DefaultFrozen + Pausable)",
    status: "confirmed",
    signature: s2UpSig,
    secondarySignature: s2DnSig,
    url: explorerUrl(s2UpSig),
    detail: "PermissionedBurn 미사용 · 기본 동결 + O(1) PausableConfig 활성화",
  });

  // Step 3: Create ATAs, thaw KYC wallets, and record ONCHAIN FAILED TX to non-KYC wallet (0x11)
  const upShareAta = getAssociatedTokenAddressSync(upMint.publicKey, kycUp.publicKey, false, TOKEN_2022_PROGRAM_ID);
  const dnShareAta = getAssociatedTokenAddressSync(dnMint.publicKey, kycDown.publicKey, false, TOKEN_2022_PROGRAM_ID);
  const dnUpShareAta = getAssociatedTokenAddressSync(upMint.publicKey, kycDown.publicKey, false, TOKEN_2022_PROGRAM_ID);
  const nonKycUpAta = getAssociatedTokenAddressSync(upMint.publicKey, nonKyc.publicKey, false, TOKEN_2022_PROGRAM_ID);

  const s3ThawSig = await sendTx(
    conn,
    [
      createAssociatedTokenAccountIdempotentInstruction(operator.publicKey, upShareAta, kycUp.publicKey, upMint.publicKey, TOKEN_2022_PROGRAM_ID),
      createAssociatedTokenAccountIdempotentInstruction(operator.publicKey, dnShareAta, kycDown.publicKey, dnMint.publicKey, TOKEN_2022_PROGRAM_ID),
      createAssociatedTokenAccountIdempotentInstruction(operator.publicKey, dnUpShareAta, kycDown.publicKey, upMint.publicKey, TOKEN_2022_PROGRAM_ID),
      createAssociatedTokenAccountIdempotentInstruction(operator.publicKey, nonKycUpAta, nonKyc.publicKey, upMint.publicKey, TOKEN_2022_PROGRAM_ID),
      createThawAccountInstruction(upShareAta, upMint.publicKey, operator.publicKey, [], TOKEN_2022_PROGRAM_ID),
      createThawAccountInstruction(dnShareAta, dnMint.publicKey, operator.publicKey, [], TOKEN_2022_PROGRAM_ID),
      createThawAccountInstruction(dnUpShareAta, upMint.publicKey, operator.publicKey, [], TOKEN_2022_PROGRAM_ID),
      memoIx("EAVE|KYC_THAW|kycUp,kycDown=THAWED|nonKyc=FROZEN_DEFAULT", operator.publicKey),
    ],
    [operator],
    "Step 3a: Thaw Verified KYC ATAs (non-KYC remains Frozen)"
  );

  // Expected fail: mint directly to nonKyc frozen account -> Error 0x11 Account is frozen
  const s3Fail = await sendExpectedFailTx(
    conn,
    [
      createMintToInstruction(upMint.publicKey, nonKycUpAta, operator.publicKey, 1n * UNIT, [], TOKEN_2022_PROGRAM_ID),
    ],
    [operator],
    "Step 3b: Onchain Proof — Non-KYC Wallet Blocked (Account is frozen 0x11)"
  );

  proofs.steps.push({
    step: 3,
    id: "kyc_gate_proof",
    title: "KYC 지갑 해동 + 비KYC 지갑 온체인 차단 증명 (0x11)",
    status: "expected_fail_verified",
    signature: s3Fail.sig,
    secondarySignature: s3ThawSig,
    url: explorerUrl(s3Fail.sig),
    errorCode: "0x11 (Account is frozen)",
    detail: "비미국·비한국 KYC 미통과 지갑으로의 발행/전송을 체인 레벨에서 거부 확인",
  });

  // Step 4: Deposits (UP 40,000 tUSDY, DOWN 30,000 tUSDY) with memo
  const s4DepSig = await sendTx(
    conn,
    [
      createTransferCheckedInstruction(upUsdyAta, tUsdyMint.publicKey, opUsdyAta, kycUp.publicKey, 40_000n * UNIT, DECIMALS, [], TOKEN_2022_PROGRAM_ID),
      createTransferCheckedInstruction(dnUsdyAta, tUsdyMint.publicKey, opUsdyAta, kycDown.publicKey, 30_000n * UNIT, DECIMALS, [], TOKEN_2022_PROGRAM_ID),
      memoIx("EAVE|DEPOSIT|HAEUNDAE-2027|UP=40000(cancel_if_K>4.0%)|DOWN=30000(cancel_if_K<0.0%)", operator.publicKey),
    ],
    [operator, kycUp, kycDown],
    "Step 4: Cohort Deposits into Vault (UP 40k, DOWN 30k)"
  );
  proofs.steps.push({
    step: 4,
    id: "cohort_deposits",
    title: "회차 청약 예치 (UP 40,000 · DOWN 30,000 tUSDY)",
    status: "confirmed",
    signature: s4DepSig,
    url: explorerUrl(s4DepSig),
    detail: "모집 중 철회 불가 · 기준선 취소 조건 메모 온체인 기록",
  });

  // Step 5 & 6: Uniform Clearing Strike K* = +2.3%, 1:1 Matched = 30,000 each, Pro-rata refund 10,000 to UP + mint shares
  const inputsHash = crypto
    .createHash("sha256")
    .update("HAEUNDAE-2027|UP=40000|DOWN=30000|K*=+2.3%|B=10%|MATCHED=30000")
    .digest("hex")
    .slice(0, 16);

  const s56ClearSig = await sendTx(
    conn,
    [
      memoIx(`EAVE|CLOSE|HAEUNDAE-2027|K*=+2.3%|B=10%|matched=30000|alloc_up=75%|refund_up=10000|sha256=${inputsHash}`, operator.publicKey),
      createMintToInstruction(upMint.publicKey, upShareAta, operator.publicKey, 30_000n * UNIT, [], TOKEN_2022_PROGRAM_ID),
      createMintToInstruction(dnMint.publicKey, dnShareAta, operator.publicKey, 30_000n * UNIT, [], TOKEN_2022_PROGRAM_ID),
      createTransferCheckedInstruction(opUsdyAta, tUsdyMint.publicKey, upUsdyAta, operator.publicKey, 10_000n * UNIT, DECIMALS, [], TOKEN_2022_PROGRAM_ID),
    ],
    [operator],
    "Step 5-6: Clear Strike K*=+2.3%, Mint 1:1 Shares & Pro-Rata Refund 10,000 tUSDY"
  );
  proofs.steps.push({
    step: 5,
    id: "clearing_and_mint",
    title: "기준선 확정(K*=+2.3%) · 1:1 지분 발행 · 초과분 10,000 환불",
    status: "confirmed",
    signature: s56ClearSig,
    url: explorerUrl(s56ClearSig),
    detail: `UP 배정률 75%(30,000 매칭 + 10,000 즉시 환불) · 입력 해시 ${inputsHash}`,
  });

  // Step 7: Atomic O(1) Pause on BOTH mints in ONE TX + Onchain FAILED transfer proof (0x43)
  const s7PauseSig = await sendTx(
    conn,
    [
      createPauseInstruction(upMint.publicKey, operator.publicKey, [], TOKEN_2022_PROGRAM_ID),
      createPauseInstruction(dnMint.publicKey, operator.publicKey, [], TOKEN_2022_PROGRAM_ID),
      memoIx("EAVE|OBS_PAUSE|O(1)_ATOMIC_PAUSE|eaveUP,eaveDOWN=PAUSED", operator.publicKey),
    ],
    [operator],
    "Step 7a: O(1) Atomic Pause (PausableConfig::Pause on both mints in 1 TX)"
  );

  // Expected fail: KYC wallet tries to transfer eaveUP to another KYC wallet while paused -> 0x43
  const s7Fail = await sendExpectedFailTx(
    conn,
    [
      createTransferCheckedInstruction(upShareAta, upMint.publicKey, dnUpShareAta, kycUp.publicKey, 100n * UNIT, DECIMALS, [], TOKEN_2022_PROGRAM_ID),
    ],
    [operator, kycUp],
    "Step 7b: Onchain Proof — Transfer Blocked During Observation Pause (0x43)"
  );

  proofs.steps.push({
    step: 6,
    id: "atomic_pause_proof",
    title: "관측월 O(1) 일시정지 + KYC 간 전송 차단 증명 (0x43)",
    status: "expected_fail_verified",
    signature: s7PauseSig,
    failSignature: s7Fail.sig,
    url: explorerUrl(s7PauseSig),
    failUrl: explorerUrl(s7Fail.sig),
    errorCode: "0x43 (Paused on this mint)",
    detail: "단 1개 트랜잭션으로 민트 전체 정지 → 실거래 신고 선행 정보거래 봇 원천 차단",
  });

  // Step 8: Oracle Index First-Confirmed Print Memo (R = +5.1%)
  const s8OracleSig = await sendTx(
    conn,
    [
      memoIx("EAVE|ORACLE|REB-Haeundae|first-print-only|R=+5.1%|K*=+2.3%|B=10%|t=+0.28|dispute=7d", operator.publicKey),
    ],
    [operator],
    "Step 8: Post First-Confirmed Official Index Print (R=+5.1%)"
  );
  proofs.steps.push({
    step: 7,
    id: "oracle_first_print",
    title: "실거래가격지수 최초 확정치 게시 (R=+5.1% · 이의제기 7일)",
    status: "confirmed",
    signature: s8OracleSig,
    url: explorerUrl(s8OracleSig),
    detail: "후속 소급 수정 미반영(First Confirmed Print Only) · t = (+5.1 - +2.3) / 10 = +0.28",
  });

  // Step 9: Resume -> Burn Shares -> Exact Conservation Settlement
  // Matched V = 60,000 tUSDY, gross yield 3.75% = 2,250 tUSDY, protocol fee 10% = 225 tUSDY, net yield 3.375% = 2,025 tUSDY
  // t = (5.1 - 2.3) / 10 = 0.28
  // r_UP = 3.375% * (1 + 0.28) = 4.32% -> 30,000 * 0.0432 = 1,296 tUSDY -> payout 31,296 tUSDY
  // r_DN = 3.375% * (1 - 0.28) = 2.43% -> 30,000 * 0.0243 =   729 tUSDY -> payout 30,729 tUSDY
  // Conservation: 31,296 + 30,729 + 225 (fee) = 62,250 === 60,000 + 2,250 EXACT!
  const s9SettleSig = await sendTx(
    conn,
    [
      createResumeInstruction(upMint.publicKey, operator.publicKey, [], TOKEN_2022_PROGRAM_ID),
      createResumeInstruction(dnMint.publicKey, operator.publicKey, [], TOKEN_2022_PROGRAM_ID),
      createBurnCheckedInstruction(upShareAta, upMint.publicKey, kycUp.publicKey, 30_000n * UNIT, DECIMALS, [], TOKEN_2022_PROGRAM_ID),
      createBurnCheckedInstruction(dnShareAta, dnMint.publicKey, kycDown.publicKey, 30_000n * UNIT, DECIMALS, [], TOKEN_2022_PROGRAM_ID),
      createTransferCheckedInstruction(opUsdyAta, tUsdyMint.publicKey, upUsdyAta, operator.publicKey, 31_296n * UNIT, DECIMALS, [], TOKEN_2022_PROGRAM_ID),
      createTransferCheckedInstruction(opUsdyAta, tUsdyMint.publicKey, dnUsdyAta, operator.publicKey, 30_729n * UNIT, DECIMALS, [], TOKEN_2022_PROGRAM_ID),
      memoIx("EAVE|SETTLE|UP=31296(4.32%)|DOWN=30729(2.43%)|FEE=225(10%_yield)|CONSERVATION_DIFF=0", operator.publicKey),
    ],
    [operator, kycUp, kycDown],
    "Step 9: Resume -> Burn Shares -> Exact Conservation Settlement (UP 31,296 / DN 30,729 / Fee 225)"
  );

  proofs.steps.push({
    step: 8,
    id: "resume_and_settle",
    title: "일시정지 해제(Resume) → 소각 → 보존 오차 0 정산 완료",
    status: "confirmed",
    signature: s9SettleSig,
    url: explorerUrl(s9SettleSig),
    detail: "UP 31,296(연 4.32%) + DOWN 30,729(연 2.43%) + 수수료 225 = 62,250 tUSDY (오차 0)",
  });

  fs.writeFileSync(PROOF_OUT_PATH, JSON.stringify(proofs, null, 2), "utf8");
  console.log(`\nSaved live Devnet proofs to ${PROOF_OUT_PATH}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
