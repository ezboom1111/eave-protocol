#!/usr/bin/env node
// Eave V4.1 부산 멀티마켓 수학 불변식 검증
//
// 실제 TypeScript 원본(src/lib/*.ts)을 프로젝트의 typescript 패키지로 임시 폴더에 변환한 뒤 그대로 불러와 검사한다.
// (수식을 이 스크립트에 다시 적지 않으므로 원본이 바뀌면 검증도 함께 바뀐다.)
//
//   node scripts/verify-invariants.mjs                       # 엔진 검증
//   node scripts/verify-invariants.mjs --api http://localhost:3000   # + 실행 중인 서버의 HTTP API 검증
//
// 하나라도 FAIL 이면 종료 코드 1.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(path.join(ROOT, "package.json"));
const ts = require("typescript");

const apiIdx = process.argv.indexOf("--api");
const API_BASE = apiIdx > -1 ? (process.argv[apiIdx + 1] || "http://localhost:3000").replace(/\/$/, "") : null;

// ---------------------------------------------------------------------------
// 0. TS 원본 변환 → 임시 ESM 모듈
// ---------------------------------------------------------------------------

const LIB_FILES = ["eave-math", "busan-markets", "cohort-engine"];
const outDir = fs.mkdtempSync(path.join(os.tmpdir(), "eave-verify-"));
for (const name of LIB_FILES) {
  const src = fs.readFileSync(path.join(ROOT, "src", "lib", `${name}.ts`), "utf8");
  let js = ts.transpileModule(src, {
    compilerOptions: { module: ts.ModuleKind.ES2022, target: ts.ScriptTarget.ES2022 },
    fileName: `${name}.ts`,
  }).outputText;
  js = js.replace(/from\s+(["'])\.\/([\w-]+)\1/g, 'from "./$2.mjs"');
  fs.writeFileSync(path.join(outDir, `${name}.mjs`), js);
}
const math = await import(pathToFileURL(path.join(outDir, "eave-math.mjs")).href);
const mk = await import(pathToFileURL(path.join(outDir, "busan-markets.mjs")).href);
const eng = await import(pathToFileURL(path.join(outDir, "cohort-engine.mjs")).href);

// ---------------------------------------------------------------------------
// 출력 도우미
// ---------------------------------------------------------------------------

const results = [];
let currentSection = "";
function section(title) {
  currentSection = title;
  console.log(`\n=== ${title}`);
}
function check(label, ok, detail = "") {
  results.push({ section: currentSection, label, ok: Boolean(ok), detail });
  if (!ok || process.env.VERBOSE) {
    console.log(`  ${ok ? "PASS" : "FAIL"}  ${label}${detail ? `  — ${detail}` : ""}`);
  }
  return Boolean(ok);
}
function sectionSummary() {
  const rows = results.filter((r) => r.section === currentSection);
  const fails = rows.filter((r) => !r.ok).length;
  console.log(`  ${fails === 0 ? "PASS" : "FAIL"}  ${rows.length - fails}/${rows.length} checks`);
}

const EPS = 1e-9;
const won = (man) => Math.round(man * 10_000); // 만 원 → 원 (정수)
const near = (a, b, eps = EPS) => Math.abs(a - b) <= eps;
const clip = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

// 과장·금지 문구 (base64 로 보관해 이 파일 자체에는 문구가 없다)
const BANNED = [
  "7JuQ6riIIDEwMCUg67O07J6l",
  "7IaQ7IukIDDsm5A=",
  "7KeR6rCSIOuwqe2MqA==",
  "7KO86rGwIO2XpOyngA==",
  "7J6Q67O4IOqwgOuPmeuloCAxMDAl",
  "6riw64yA7IiY7J2166WgIDEyfjE4JQ==",
  "7IiY7IiY66OMIOyXhuydtCDrsJTroZwg7YyU6riw",
  "OeuLqOqzhA==",
].map((b) => Buffer.from(b, "base64").toString("utf8"));
const squash = (s) => s.replace(/\s+/g, "");
function bannedHits(text) {
  const flat = squash(text);
  return BANNED.filter((p) => flat.includes(squash(p)));
}

// ---------------------------------------------------------------------------
// 기대값 (작업 명세)
// ---------------------------------------------------------------------------

const SPEC = {
  "BUSAN-ALL-1Y": { tier: "TIER_1", cat: "RESIDENTIAL", band: [-0.5, 3.5], k: 1.8, curve: [0.9, 1.8, 3.4], n: 4800 },
  "HAEUNDAE-1Y": { tier: "TIER_1", cat: "RESIDENTIAL", band: [0.0, 4.0], k: 2.3, curve: [1.1, 2.3, 4.5], n: 1120 },
  "SUYEONG-NAM-1Y": { tier: "TIER_1", cat: "RESIDENTIAL", band: [0.0, 4.0], k: 2.6, curve: [1.3, 2.6, 5.1], n: 890 },
  "BUSANJIN-DONGNAE-1Y": { tier: "TIER_1", cat: "RESIDENTIAL", band: [-0.5, 3.5], k: 1.6, curve: [0.8, 1.6, 3.1], n: 1050 },
  "GANGSEO-EDC-1Y": { tier: "TIER_1", cat: "RESIDENTIAL", band: [-1.0, 4.0], k: 2.1, curve: [1.0, 2.1, 4.8], n: 740 },
  "SEOMYEON-RETAIL-1Y": { tier: "TIER_2", cat: "COMMERCIAL_RETAIL", band: [-2.0, 3.0], k: 0.6, curve: [0.3, 0.6, 1.5], n: null },
  "BIFC-OFFICE-1Y": { tier: "TIER_2", cat: "COMMERCIAL_OFFICE", band: [-1.0, 3.5], k: 1.4, curve: [0.7, 1.4, 2.9], n: null },
};
const STRESS_R = [-30, -10, 0, 2.3, 5.1, 30];
// V4.1 회귀 기준 (변경 전 엔진으로 측정한 해운대 값)
const V41 = {
  inputSha256: "a19917036ea78aa9ddb83b75",
  oracleSnapshotHash: "537718dfd099784727d8fa8b",
  settle51: { up: 4.32, down: 2.43, principal: 21000, gross: 787.5, fee: 78.75, net: 708.75, upPay: 10953.6, downPay: 10755.15 },
  alloc51: {
    "ORD-101": [2100, 90.72, 2190.72],
    "ORD-102": [3150, 136.08, 3286.08],
    "ORD-103": [3500, 151.2, 3651.2],
    "ORD-104": [1750, 75.6, 1825.6],
    "ORD-201": [3500, 85.05, 3585.05],
    "ORD-202": [2500, 60.75, 2560.75],
    "ORD-203": [4500, 109.35, 4609.35],
  },
};

// 정산 1건의 불변식을 모두 검사 (stateLike = { clearing, settlement }, econ = 기대 경제변수)
function assertSettlementInvariants(tag, clearing, s, econ = { gross: 3.75, fee: 0.1, band: 10 }) {
  const net = econ.gross * (1 - econ.fee);
  const R = s.observedIndexPct;
  const K = clearing.clearingKPct;
  const t = clip((Math.round(R * 100) - Math.round(K * 100)) / (econ.band * 100), -1, 1);
  const expUp = net * (1 + t);
  const expDown = net * (1 - t);
  let ok = true;
  ok &= check(`${tag} r_UP 공식 = net×(1+t)`, near(s.upRateExactPct, expUp, 1e-6), `${s.upRateExactPct} vs ${expUp}`);
  ok &= check(`${tag} r_DOWN 공식 = net×(1−t)`, near(s.downRateExactPct, expDown, 1e-6), `${s.downRateExactPct} vs ${expDown}`);
  ok &= check(`${tag} r_UP + r_DOWN = 2×r_net (정밀)`, near(s.upRateExactPct + s.downRateExactPct, 2 * net), `${s.upRateExactPct}+${s.downRateExactPct}`);
  ok &= check(`${tag} r_UP + r_DOWN = 2×r_net (표시 2자리)`, near(s.upRatePct + s.downRatePct, 2 * net), `${s.upRatePct}+${s.downRatePct}`);
  ok &= check(`${tag} 이율 범위 [0, 2×net]`, s.upRatePct >= 0 && s.downRatePct >= 0 && s.upRatePct <= 2 * net + EPS && s.downRatePct <= 2 * net + EPS);
  ok &= check(`${tag} 보존 오차 0.000000`, s.conservationDiffKrw.toFixed(6) === "0.000000", s.conservationDiffKrw.toFixed(6));
  ok &= check(`${tag} 정수 원장 오차 0`, s.exactLedgerDiffAtoms === "0", s.exactLedgerDiffAtoms);
  ok &= check(`${tag} 주문별 원장 오차 0`, s.orderLevelConservationDiffKrw === 0 && s.poolConservationDiffKrw === 0);
  ok &= check(`${tag} 반올림 잔차 ≤ 1원`, Math.abs(s.roundingResidualKrw) <= 0.0001 + EPS, String(s.roundingResidualKrw));

  // 엔진 출력 숫자만으로 독립 검산 (원 단위 정수)
  const gross = won(s.grossTreasuryInterestKrw);
  const fee = won(s.protocolFeeKrw);
  const principal = won(s.totalPrincipalKrw);
  ok &= check(`${tag} 원금 = 2 × 매칭액`, principal === 2 * won(clearing.matchedPerSideKrw));
  ok &= check(`${tag} 총이자 = 원금 × gross`, gross === Math.round((principal * econ.gross) / 100));
  ok &= check(`${tag} 수수료 = 발생 이자의 ${econ.fee * 100}%`, fee === Math.round(gross * econ.fee));
  ok &= check(`${tag} 쪽별 총지급 + 수수료 = 원금 + 총이자`, won(s.totalUpPayoutKrw) + won(s.totalDownPayoutKrw) + fee === principal + gross);
  let orderPay = 0;
  let orderPrincipal = 0;
  for (const a of clearing.allocations) {
    if (a.status !== "ALLOCATED") {
      ok &= check(`${tag} ${a.orderId} 미배정 주문 전액 환불`, a.allocatedKrw === 0 && a.payoutKrw === 0 && won(a.refundedKrw) === won(a.requestedKrw));
      continue;
    }
    orderPay += won(a.payoutKrw);
    orderPrincipal += won(a.allocatedKrw);
    if (won(a.allocatedKrw) + won(a.refundedKrw) !== won(a.requestedKrw)) {
      ok &= check(`${tag} ${a.orderId} 배정 + 환불 = 신청액`, false);
    }
  }
  ok &= check(`${tag} 전 주문 지급 합계 + 수수료 = 원금 + 총이자`, orderPay + fee === principal + gross, `${orderPay + fee - (principal + gross)}원`);
  ok &= check(`${tag} 전 주문 배정 합계 = 원금`, orderPrincipal === principal);
  return ok;
}

// ---------------------------------------------------------------------------
// 1. 마켓 정의와 V4.1 불변식
// ---------------------------------------------------------------------------

section("1. 7개 부산 마켓 정의 · V4.1 수학 불변식");
check("마켓 수 = 7", mk.BUSAN_MARKETS.length === 7);
check("marketId 중복 없음", new Set(mk.BUSAN_MARKETS.map((m) => m.marketId)).size === 7);
check("기본 마켓 = HAEUNDAE-1Y", mk.DEFAULT_MARKET_ID === "HAEUNDAE-1Y");
for (const m of mk.BUSAN_MARKETS) {
  const spec = SPEC[m.marketId];
  const id = m.marketId;
  check(`${id} 명세에 있는 마켓`, Boolean(spec));
  if (!spec) continue;
  check(`${id} grossYieldPct = 3.75`, m.grossYieldPct === 3.75);
  check(`${id} feeShareOfYield = 0.10`, m.feeShareOfYield === 0.1);
  check(`${id} netYieldPct = 3.375`, m.netYieldPct === 3.375);
  check(`${id} net = gross × (1 − fee)`, near(m.grossYieldPct * (1 - m.feeShareOfYield), m.netYieldPct));
  check(`${id} settlementBandPct = 10.0`, m.settlementBandPct === 10);
  check(`${id} tier = ${spec.tier}`, m.oracleTier === spec.tier);
  check(`${id} assetCategory = ${spec.cat}`, m.assetCategory === spec.cat);
  check(`${id} 밴드 ${spec.band.join(" ~ ")}`, m.bandMinPct === spec.band[0] && m.bandMaxPct === spec.band[1]);
  check(`${id} 시드 기준선 = ${spec.k}`, m.seedBaselinePct === spec.k);
  if (spec.n !== null) check(`${id} 분기 표본 ${spec.n}`, m.quarterlySampleCount === spec.n);
  check(`${id} 데모 수치 라벨`, m.isDemoData === true && m.dataDisclosure.includes("데모"));
  check(`${id} 한국부동산원 지수`, m.indexProvider === "한국부동산원" && m.indexName.includes("한국부동산원"));
  if (spec.cat !== "RESIDENTIAL") {
    check(`${id} 상업용부동산 임대동향조사 표기`, m.indexName.includes("상업용부동산 임대동향조사"));
  }
}
sectionSummary();

// ---------------------------------------------------------------------------
// 2. 초기 오더북 → K*, 밴드 스캔, 선도곡선
// ---------------------------------------------------------------------------

section("2. 초기 오더북 K* · 밴드 전 구간 스캔 · 선도곡선 6M/1Y/2Y");
const initialK = {};
for (const m of mk.BUSAN_MARKETS) {
  const id = m.marketId;
  const spec = SPEC[id];
  const state = eng.createFreshMarketState(id);
  const c = state.clearing;
  initialK[id] = { k: c.clearingKPct, matched: c.totalMatchedKrw, up: c.upFillRatePct, down: c.downFillRatePct, orders: state.orders.length };
  check(`${id} 초기 K* = ${mk.formatSignedPct(spec.k)}`, c.clearingKPct === spec.k, `got ${c.clearingKPct}`);
  check(`${id} 초기 주문 7건`, state.orders.length === 7);
  check(`${id} state 신규 필드`, state.marketId === id && state.assetCategory === spec.cat && state.oracleTier === spec.tier &&
    typeof state.districtLabel === "string" && state.districtLabel.length > 0 && state.quarterlySampleCount === m.quarterlySampleCount);
  check(`${id} state 불변식 필드`, state.grossYieldPct === 3.75 && state.feeShareOfYield === 0.1 && state.netYieldPct === 3.375 && state.settlementBandPct === 10);
  const scan = c.bandScan;
  const expectLen = Math.round((spec.band[1] - spec.band[0]) * 10) + 1;
  check(`${id} 밴드 스캔 시작 = bandMin`, scan[0].kPct === spec.band[0], `${scan[0].kPct}`);
  check(`${id} 밴드 스캔 끝 = bandMax`, scan[scan.length - 1].kPct === spec.band[1], `${scan[scan.length - 1].kPct}`);
  check(`${id} 밴드 스캔 ${expectLen}칸 (0.1%p 간격)`, scan.length === expectLen && scan.every((p, i) => i === 0 || near(p.kPct - scan[i - 1].kPct, 0.1, 1e-9)));
  check(`${id} 음의 영(-0) 없음`, scan.every((p) => !Object.is(p.kPct, -0)));
  const maxMatched = Math.max(...scan.map((p) => p.matchedPerSideKrw));
  check(`${id} K* 가 매칭 최대 지점`, c.matchedPerSideKrw === maxMatched);
  check(`${id} K* 가 밴드 안`, c.clearingKPct >= spec.band[0] && c.clearingKPct <= spec.band[1]);
  const fc = state.forwardCurve;
  check(`${id} 선도곡선 6M/1Y/2Y`, fc.length === 3 && fc.map((p) => p.tenor).join() === "6M,1Y,2Y");
  check(`${id} 선도곡선 값 ${spec.curve.join(" / ")}`, fc.every((p, i) => p.baselinePct === spec.curve[i]), fc.map((p) => p.baselinePct).join(" / "));
  check(`${id} 1Y = 실시간 K* · 체결액`, fc[1].baselinePct === c.clearingKPct && fc[1].matchedVolumeKrw === c.totalMatchedKrw && fc[1].source === "LIVE_CLEARING");
  check(`${id} 선도곡선 만기 순 상승`, fc[0].baselinePct < fc[1].baselinePct && fc[1].baselinePct < fc[2].baselinePct);
}
// 해운대 V4.1 회귀
const hae = eng.createFreshMarketState("HAEUNDAE-1Y");
check("HAEUNDAE-1Y 입력 해시 V4.1 동일", hae.clearing.inputSha256 === V41.inputSha256, hae.clearing.inputSha256);
check("HAEUNDAE-1Y 주문 ID V4.1 동일", hae.orders.map((o) => o.id).join() === "ORD-101,ORD-102,ORD-103,ORD-104,ORD-201,ORD-202,ORD-203");
check("HAEUNDAE-1Y 체결 오름 70% / 내림 100%", hae.clearing.upFillRatePct === 70 && hae.clearing.downFillRatePct === 100);
check("createInitialOrders() = HAEUNDAE 7건", JSON.stringify(eng.createInitialOrders()) === JSON.stringify(mk.createInitialOrdersForMarket("HAEUNDAE-1Y")));
sectionSummary();

// ---------------------------------------------------------------------------
// 3. 극단 지수 변동률 × 7개 마켓
// ---------------------------------------------------------------------------

section(`3. 극단 집값·상가지수 R ∈ {${STRESS_R.join(", ")}}% × 7개 마켓`);
const stressTable = [];
for (const m of mk.BUSAN_MARKETS) {
  const id = m.marketId;
  const orders = mk.createInitialOrdersForMarket(id);
  for (const R of STRESS_R) {
    const st = eng.buildCohortState(orders, "SETTLED", R, [], undefined, id);
    const s = st.settlement;
    assertSettlementInvariants(`${id} R=${R}`, st.clearing, s);
    stressTable.push({ id, R, up: s.upRatePct, down: s.downRatePct, diff: s.conservationDiffKrw.toFixed(6) });
    if (R <= st.clearing.clearingKPct - 10) check(`${id} R=${R} 하단 클립 (오름 0 / 내림 6.75)`, s.upRatePct === 0 && s.downRatePct === 6.75);
    if (R >= st.clearing.clearingKPct + 10) check(`${id} R=${R} 상단 클립 (오름 6.75 / 내림 0)`, s.upRatePct === 6.75 && s.downRatePct === 0);
  }
  // R = K* 이면 양쪽 모두 순이자율
  const atK = eng.buildCohortState(orders, "SETTLED", SPEC[id].k, [], undefined, id).settlement;
  check(`${id} R = K* → 양쪽 정밀 이율 3.375`, atK.upRateExactPct === 3.375 && atK.downRateExactPct === 3.375);
}
// 촘촘한 R 스윕 (-35 ~ +35, 0.05%p) — "어느 R 에서도"
let sweepCount = 0;
let sweepFail = 0;
for (const m of mk.BUSAN_MARKETS) {
  const id = m.marketId;
  const base = eng.createFreshMarketState(id).clearing;
  for (let i = -700; i <= 700; i++) {
    const R = i / 20;
    const c = eng.computeElasticClearing(mk.createInitialOrdersForMarket(id), m.bandMinPct, m.bandMaxPct, R, { cohortId: m.cohortId });
    const s = eng.computeSettlementSummary(c, R, { cohortId: m.cohortId });
    sweepCount++;
    const orderPay = c.allocations.reduce((acc, a) => acc + (a.status === "ALLOCATED" ? won(a.payoutKrw) : 0), 0);
    const ok =
      near(s.upRateExactPct + s.downRateExactPct, 6.75) &&
      near(s.upRatePct + s.downRatePct, 6.75) &&
      s.conservationDiffKrw === 0 &&
      s.exactLedgerDiffAtoms === "0" &&
      orderPay + won(s.protocolFeeKrw) === won(s.totalPrincipalKrw) + won(s.grossTreasuryInterestKrw) &&
      c.clearingKPct === base.clearingKPct;
    if (!ok) sweepFail++;
  }
}
check(`R 스윕 ${sweepCount.toLocaleString()}건 전부 합계 6.75% · 보존 오차 0`, sweepFail === 0, `실패 ${sweepFail}건`);
// V4.1 엔진이 0.0001 오차를 내던 지점 (해운대 R=0) 과 6.76 표시가 나던 지점 (R=K*)
const r0 = eng.buildCohortState(eng.createInitialOrders(), "SETTLED", 0).settlement;
check("HAEUNDAE R=0 보존 오차 0.000000 (V4.1 부동소수 엔진은 0.000100)", r0.conservationDiffKrw.toFixed(6) === "0.000000");
const rk = eng.buildCohortState(eng.createInitialOrders(), "SETTLED", 2.3).settlement;
check("HAEUNDAE R=K* 표시 합 6.75 (V4.1 엔진은 3.38+3.38=6.76)", near(rk.upRatePct + rk.downRatePct, 6.75), `${rk.upRatePct}+${rk.downRatePct}`);
sectionSummary();

// ---------------------------------------------------------------------------
// 4. 무작위 홀수 오더북 (안분 배정 반올림 스트레스)
// ---------------------------------------------------------------------------

section("4. 무작위 홀수 금액 오더북 1,400개 · 주문별 원 단위 보존");
let seed = 20261209;
const rand = () => {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
  return seed / 2 ** 32;
};
let fuzzFail = 0;
let fuzzCount = 0;
for (const m of mk.BUSAN_MARKETS) {
  for (let b = 0; b < 200; b++) {
    const n = 3 + Math.floor(rand() * 12);
    const orders = [];
    for (let j = 0; j < n; j++) {
      const side = rand() < 0.5 ? "UP" : "DOWN";
      const limitTenths = Math.round((m.bandMinPct + rand() * (m.bandMaxPct - m.bandMinPct)) * 10);
      orders.push({
        id: `FZ-${j}`, participant: `fuzz ${j}`, walletOrAccount: "fuzz", role: rand() < 0.15 ? "ANCHOR_LP" : "RETAIL",
        kycVerified: rand() > 0.08, side, amountKrw: 100 + Math.floor(rand() * 9900),
        cancelEnabled: rand() < 0.7, cancelLimitPct: limitTenths / 10, createdAt: "fuzz", txRef: "fuzz",
      });
    }
    const R = Math.round((rand() * 80 - 40) * 100) / 100;
    const st = eng.buildCohortState(orders, "SETTLED", R, [], undefined, m.marketId);
    const s = st.settlement;
    fuzzCount++;
    const c = st.clearing;
    let pay = 0;
    let alloc = 0;
    let sideAlloc = { UP: 0, DOWN: 0 };
    let refundsOk = true;
    for (const a of c.allocations) {
      if (won(a.allocatedKrw) + won(a.refundedKrw) !== won(a.requestedKrw)) refundsOk = false;
      if (a.status === "ALLOCATED") {
        pay += won(a.payoutKrw);
        alloc += won(a.allocatedKrw);
        sideAlloc[a.side] += won(a.allocatedKrw);
      }
    }
    const ok =
      refundsOk &&
      sideAlloc.UP === won(c.matchedPerSideKrw) &&
      sideAlloc.DOWN === won(c.matchedPerSideKrw) &&
      alloc === won(s.totalPrincipalKrw) &&
      pay + won(s.protocolFeeKrw) === won(s.totalPrincipalKrw) + won(s.grossTreasuryInterestKrw) &&
      s.conservationDiffKrw === 0 &&
      s.exactLedgerDiffAtoms === "0" &&
      near(s.upRateExactPct + s.downRateExactPct, 6.75) &&
      c.clearingKPct >= m.bandMinPct && c.clearingKPct <= m.bandMaxPct;
    if (!ok) {
      fuzzFail++;
      if (fuzzFail <= 3) console.log(`    fuzz fail ${m.marketId} #${b} R=${R}`, JSON.stringify({ sideAlloc, matched: c.matchedPerSideKrw, diff: s.conservationDiffKrw }));
    }
  }
}
check(`무작위 오더북 ${fuzzCount.toLocaleString()}개: 쪽별 배정 = 매칭액, 배정+환불 = 신청, 전원 지급 보존`, fuzzFail === 0, `실패 ${fuzzFail}개`);
sectionSummary();

// ---------------------------------------------------------------------------
// 5. 0% 국채 금리
// ---------------------------------------------------------------------------

section("5. 0% 국채 금리 (gross 0%) × 7개 마켓");
for (const m of mk.BUSAN_MARKETS) {
  const id = m.marketId;
  const opts = { cohortId: m.cohortId, economics: { grossYieldPct: 0 } };
  for (const R of [-30, 0, 30]) {
    const c = eng.computeElasticClearing(mk.createInitialOrdersForMarket(id), m.bandMinPct, m.bandMaxPct, R, opts);
    const s = eng.computeSettlementSummary(c, R, opts);
    check(`${id} R=${R} 이자·수수료 0`, s.grossTreasuryInterestKrw === 0 && s.protocolFeeKrw === 0 && s.netInterestPoolKrw === 0);
    check(`${id} R=${R} 이율 0 · 합 = 2×0`, s.upRatePct === 0 && s.downRatePct === 0 && s.rateSumPct === 0);
    check(`${id} R=${R} 지급 = 배정 원금`, c.allocations.every((a) => a.payoutKrw === a.allocatedKrw && a.interestKrw === 0));
    check(`${id} R=${R} 보존 오차 0.000000`, s.conservationDiffKrw.toFixed(6) === "0.000000" && s.exactLedgerDiffAtoms === "0");
  }
}
sectionSummary();

// ---------------------------------------------------------------------------
// 6. 100:0 극단 쏠림
// ---------------------------------------------------------------------------

section("6. 100:0 극단 쏠림 (한쪽 주문만) × 7개 마켓");
function mkOrder(id, side, amountKrw, cancelEnabled = false, cancelLimitPct = 0, extra = {}) {
  return {
    id, participant: id, walletOrAccount: `${id} (KYC ✓)`, role: "RETAIL", kycVerified: true, side, amountKrw,
    cancelEnabled, cancelLimitPct, createdAt: "2026-12-09 09:00", txRef: `memo:${id}`, ...extra,
  };
}
for (const m of mk.BUSAN_MARKETS) {
  const id = m.marketId;
  const center = (m.bandMinPct + m.bandMaxPct) / 2;
  for (const side of ["UP", "DOWN"]) {
    const orders = [mkOrder("X1", side, 5000), mkOrder("X2", side, 3000), mkOrder("X3", side, 2000)];
    const st = eng.buildCohortState(orders, "SETTLED", 5.1, [], undefined, id);
    const c = st.clearing;
    const tag = `${id} ${side === "UP" ? "100:0" : "0:100"}`;
    check(`${tag} 매칭 0 · 체결률 0%`, c.totalMatchedKrw === 0 && c.upFillRatePct === 0 && c.downFillRatePct === 0);
    check(`${tag} 전액 환불`, c.allocations.every((a) => a.allocatedKrw === 0 && a.refundedKrw === a.requestedKrw && a.payoutKrw === 0));
    check(`${tag} K* = 밴드 중앙 눈금`, Math.abs(c.clearingKPct - center) <= 0.05 + EPS, `K*=${c.clearingKPct}, 중앙=${center}`);
    check(`${tag} 원금·이자 0 · 보존 오차 0`, st.settlement.totalPrincipalKrw === 0 && st.settlement.grossTreasuryInterestKrw === 0 && st.settlement.conservationDiffKrw === 0);
  }
}
sectionSummary();

// ---------------------------------------------------------------------------
// 7. 85:15 쏠림 + 기관 캐리 앵커
// ---------------------------------------------------------------------------

section("7. 85:15 쏠림 + 기관 캐리 앵커 × 7개 마켓");
const bull = math.CLEARING_SCENARIOS.find((s) => s.id === "bull_anchor");
const anchorTable = [];
for (const m of mk.BUSAN_MARKETS) {
  const id = m.marketId;
  const limit = Number((m.bandMaxPct - 0.2).toFixed(1)); // 내림 쪽이 높은 기준선을 요구
  const skew = [
    mkOrder("U1", "UP", 4000), mkOrder("U2", "UP", 3000), mkOrder("U3", "UP", 1500),
    mkOrder("D1", "DOWN", 1500, true, limit),
  ];
  const before = eng.buildCohortState(skew, "OPEN", null, [], undefined, id).clearing;
  const withAnchor = [...skew, mkOrder("A1", "DOWN", 3500, true, limit, { role: "ANCHOR_LP" })];
  const after = eng.buildCohortState(withAnchor, "OPEN", null, [], undefined, id).clearing;
  const tag = `${id} 85:15`;
  check(`${tag} K* 가 강세 쪽으로 이동 (${limit} > 시드 ${m.seedBaselinePct})`, before.clearingKPct === limit && limit > m.seedBaselinePct);
  check(`${tag} 앵커 전 오름 체결률 17.6%`, before.upFillRatePct === 17.6 && before.matchedPerSideKrw === 1500);
  check(`${tag} 앵커 후 오름 체결률 58.8% · 매칭 5,000`, after.upFillRatePct === 58.8 && after.matchedPerSideKrw === 5000);
  check(`${tag} 앵커 전액 배정`, after.allocations.find((a) => a.orderId === "A1").allocatedKrw === 3500);
  check(`${tag} 앵커 후 K* 유지`, after.clearingKPct === limit);
  anchorTable.push({ id, k: after.clearingKPct, before: before.upFillRatePct, after: after.upFillRatePct });
  for (const R of STRESS_R) {
    const st = eng.buildCohortState(withAnchor, "SETTLED", R, [], undefined, id);
    assertSettlementInvariants(`${tag}+앵커 R=${R}`, st.clearing, st.settlement);
  }
}
const haeAnchor = anchorTable.find((r) => r.id === "HAEUNDAE-1Y");
check(`HAEUNDAE 85:15+앵커 = V4.1 시나리오 (K* ${bull.clearingK}, 체결 ${bull.fillRateUp}%)`, haeAnchor.k === bull.clearingK && haeAnchor.after === bull.fillRateUp);
sectionSummary();

// ---------------------------------------------------------------------------
// 8. 비KYC 차단
// ---------------------------------------------------------------------------

section("8. 비KYC 지갑 차단 × 7개 마켓");
for (const m of mk.BUSAN_MARKETS) {
  const id = m.marketId;
  const base = eng.createFreshMarketState(id).clearing;
  const orders = [
    mkOrder("NK-UP", "UP", 50000, false, 0, { kycVerified: false }),
    mkOrder("NK-DN", "DOWN", 50000, false, 0, { kycVerified: false }),
    ...mk.createInitialOrdersForMarket(id),
  ];
  const st = eng.buildCohortState(orders, "SETTLED", 5.1, [], undefined, id);
  const c = st.clearing;
  const blocked = c.allocations.filter((a) => a.orderId.startsWith("NK-"));
  check(`${id} 비KYC 주문 KYC_BLOCKED`, blocked.length === 2 && blocked.every((a) => a.status === "KYC_BLOCKED"));
  check(`${id} 비KYC 배정 0 · 전액 환불 · 이자 0`, blocked.every((a) => a.allocatedKrw === 0 && a.refundedKrw === 50000 && a.interestKrw === 0 && a.payoutKrw === 0));
  check(`${id} 비KYC 5억씩 넣어도 K*·매칭액 불변`, c.clearingKPct === base.clearingKPct && c.matchedPerSideKrw === base.matchedPerSideKrw);
  check(`${id} 비KYC 는 밴드 스캔 수요에서 제외`, c.bandScan.every((p, i) => p.upDemandKrw === base.bandScan[i].upDemandKrw && p.downDemandKrw === base.bandScan[i].downDemandKrw));
  assertSettlementInvariants(`${id} 비KYC 포함 R=5.1`, c, st.settlement);
}
sectionSummary();

// ---------------------------------------------------------------------------
// 9. 오라클 표본 안전 게이트
// ---------------------------------------------------------------------------

section("9. 오라클 표본 안전 게이트 (프리셋 6개 + 경계값)");
check("프리셋 6개", mk.ORACLE_GATE_PRESETS.length === 6);
const gateTable = [];
for (const p of mk.ORACLE_GATE_PRESETS) {
  const r = mk.evaluateOracleSafetyGate(p.input);
  gateTable.push({ id: p.id, verdict: r.verdict, tier: r.tier, risk: r.manipulationRisk, n: p.input.quarterlySampleCount });
  check(`${p.id} → ${p.expectedVerdict}${p.expectedTier ? ` ${p.expectedTier}` : ""}`, r.verdict === p.expectedVerdict && r.tier === p.expectedTier, `${r.verdict} ${r.tier}`);
  if (r.verdict === "REJECTED") {
    check(`${p.id} 조작 리스크 사유 있음 · HIGH`, r.reasons.length > 0 && r.manipulationRisk === "HIGH");
  } else {
    check(`${p.id} 승인 시 사유 없음 · 체크 전부 통과`, r.reasons.length === 0 && r.checks.every((c) => c.passed));
  }
}
for (const m of mk.BUSAN_MARKETS) {
  const r = mk.evaluateOracleSafetyGate(mk.getMarketOracleGateInput(m));
  check(`${m.marketId} 자기 지수 게이트 승인 ${m.oracleTier}`, r.verdict === "APPROVED" && r.tier === m.oracleTier);
  check(`${m.marketId} state.oracleGate 반영`, eng.createFreshMarketState(m.marketId).oracleGate.verdict === "APPROVED");
}
const G = (assetType, quarterlySampleCount, officialProvider, revisionLagMonths = 2) =>
  mk.evaluateOracleSafetyGate({ assetType, quarterlySampleCount, officialProvider, revisionLagMonths });
const edges = [
  ["APT 공식 N=300 → TIER_1", G("APT_DISTRICT", 300, true), "APPROVED", "TIER_1"],
  ["APT 공식 N=299 → 거부", G("APT_DISTRICT", 299, true), "REJECTED", null],
  ["APT 공식 N=200 (상업용 기준은 넘지만 주거 기준 미달) → 거부", G("APT_DISTRICT", 200, true), "REJECTED", null],
  ["상가 패널 공식 N=150 → TIER_2", G("RETAIL_CORRIDOR", 150, true, 3), "APPROVED", "TIER_2"],
  ["상가 패널 공식 N=149 → 거부", G("RETAIL_CORRIDOR", 149, true, 3), "REJECTED", null],
  ["오피스 패널 공식 N=150 → TIER_2", G("OFFICE_HUB", 150, true, 3), "APPROVED", "TIER_2"],
  ["오피스 패널 비공식 N=5,000 → 거부", G("OFFICE_HUB", 5000, false, 1), "REJECTED", null],
  ["APT 비공식 N=10,000 → 거부", G("APT_DISTRICT", 10000, false), "REJECTED", null],
  ["개별 상가 공식 N=10,000 → 거부 (구조적 차단)", G("SINGLE_SHOP", 10000, true, 0), "REJECTED", null],
  ["소규모 빌라 공식 N=5,000 → 거부 (구조적 차단)", G("VILLA_LOCAL", 5000, true), "REJECTED", null],
  ["국지 오피스텔 공식 N=800 → 거부 (구조적 차단)", G("OFFICETEL_LOCAL", 800, true), "REJECTED", null],
  ["APT 공식 N=1,000 지연 6개월 → TIER_1", G("APT_DISTRICT", 1000, true, 6), "APPROVED", "TIER_1"],
  ["APT 공식 N=1,000 지연 7개월 → 거부", G("APT_DISTRICT", 1000, true, 7), "REJECTED", null],
];
for (const [label, r, verdict, tier] of edges) {
  check(label, r.verdict === verdict && r.tier === tier, `${r.verdict} ${r.tier} · ${r.reasons[0] ?? r.summary}`);
}
const shop = G("SINGLE_SHOP", 3, false, 0);
check("개별 상가: 거래 1건 비중 33.333% 로 조작 위험 정량화", shop.singleTradeWeightPct === 33.333 && shop.tradesToControl10PctOfSample === 1);
const haeGate = G("APT_DISTRICT", 1120, true);
check("해운대 지수: 거래 1건 비중 0.089% · 표본 10% 장악에 112건 필요", haeGate.singleTradeWeightPct === 0.089 && haeGate.tradesToControl10PctOfSample === 112);
const bad = mk.validateOracleGateInput({ assetType: "CASTLE", quarterlySampleCount: -1, officialProvider: "maybe" });
check("입력 검증: 잘못된 자산군·음수 표본·불명확 기관 거부", !bad.ok && bad.errors.length === 3);
const good = mk.validateOracleGateInput({ assetType: "apt_district", quarterlySampleCount: "1120", officialProvider: "true" });
check("입력 검증: 소문자·문자열 숫자 허용, 지연 미입력은 경고", good.ok && good.input.assetType === "APT_DISTRICT" && good.input.quarterlySampleCount === 1120 && good.warnings.length === 1);
sectionSummary();

// ---------------------------------------------------------------------------
// 10. 마켓별 독립 서버 상태 · 하위 호환
// ---------------------------------------------------------------------------

section("10. 마켓별 독립 상태 · marketId 없는 호출 하위 호환");
for (const m of mk.BUSAN_MARKETS) eng.resetServerCohortState(m.marketId);
check("getServerCohortState() 기본 = HAEUNDAE-1Y · K* 2.3", eng.getServerCohortState().marketId === "HAEUNDAE-1Y" && eng.getServerCohortState().clearing.clearingKPct === 2.3);
check("resolveMarketId(undefined) → HAEUNDAE-1Y 기본값", mk.resolveMarketId(undefined).ok && mk.resolveMarketId(undefined).marketId === "HAEUNDAE-1Y" && mk.resolveMarketId("").marketId === "HAEUNDAE-1Y");
check("resolveMarketId(소문자) 허용", mk.resolveMarketId("bifc-office-1y").ok);
check("resolveMarketId(모르는 값) 거부", !mk.resolveMarketId("SEOUL-1Y").ok && !mk.resolveMarketId(42).ok);
{
  const bifc = eng.getServerCohortState("BIFC-OFFICE-1Y");
  const cleared = eng.buildCohortState(bifc.orders, "CLEARED", null, bifc.transferLogs, bifc.auditTrail, "BIFC-OFFICE-1Y");
  eng.setServerCohortState(cleared, "BIFC-OFFICE-1Y");
  check("BIFC 를 CLEARED 로 바꿔도 해운대는 OPEN", eng.getServerCohortState("BIFC-OFFICE-1Y").phase === "CLEARED" && eng.getServerCohortState("HAEUNDAE-1Y").phase === "OPEN");
  const summaries = eng.getAllMarketSummaries();
  check("getAllMarketSummaries 7개 · 순서·ID 일치", summaries.length === 7 && summaries.map((s) => s.marketId).join() === mk.MARKET_IDS.join());
  check("요약에 BIFC CLEARED 반영 · 나머지 OPEN", summaries.filter((s) => s.phase === "CLEARED").map((s) => s.marketId).join() === "BIFC-OFFICE-1Y");
  check("요약 불변식 7개 전부 3.75 / 0.10 / 3.375 / 10.0", summaries.every((s) => s.invariants.grossYieldPct === 3.75 && s.invariants.feeShareOfYield === 0.1 && s.invariants.netYieldPct === 3.375 && s.invariants.settlementBandPct === 10));
  let threw = false;
  try {
    eng.setServerCohortState(cleared, "HAEUNDAE-1Y");
  } catch {
    threw = true;
  }
  check("다른 마켓 키로 저장 시도 차단 (교차 오염 방지)", threw && eng.getServerCohortState("HAEUNDAE-1Y").marketId === "HAEUNDAE-1Y");
  eng.resetServerCohortState("BIFC-OFFICE-1Y");
  check("resetServerCohortState(BIFC) → OPEN · K* 1.4", eng.getServerCohortState("BIFC-OFFICE-1Y").phase === "OPEN" && eng.getServerCohortState("BIFC-OFFICE-1Y").clearing.clearingKPct === 1.4);
  const curve = eng.buildBusanForwardCurve();
  check("부산 광역 선도곡선: 기준 BUSAN-ALL · 매트릭스 7개 · 가중 곡선 3만기", curve.benchmarkMarketId === "BUSAN-ALL-1Y" && curve.matrix.length === 7 && curve.residentialWeighted.length === 3 && curve.commercialWeighted.length === 3);
}
// V4.1 해운대 정산 회귀 (marketId 없이 호출)
{
  const st = eng.buildCohortState(eng.createInitialOrders(), "SETTLED", 5.1);
  const s = st.settlement;
  const e = V41.settle51;
  check("marketId 없는 buildCohortState = HAEUNDAE-1Y", st.marketId === "HAEUNDAE-1Y" && st.title === "부산 해운대구 아파트 1년 회차");
  check("V4.1 R=+5.1% 정산 수치 동일 (4.32 / 2.43 / 수수료 78.75)", s.upRatePct === e.up && s.downRatePct === e.down && s.totalPrincipalKrw === e.principal && s.grossTreasuryInterestKrw === e.gross && s.protocolFeeKrw === e.fee && s.netInterestPoolKrw === e.net && s.totalUpPayoutKrw === e.upPay && s.totalDownPayoutKrw === e.downPay);
  check("V4.1 오라클 스냅샷 해시 동일", s.oracleSnapshotHash === V41.oracleSnapshotHash, s.oracleSnapshotHash);
  check("V4.1 주문별 배정·이자·지급 동일", st.clearing.allocations.every((a) => {
    const x = V41.alloc51[a.orderId];
    return x && a.allocatedKrw === x[0] && a.interestKrw === x[1] && a.payoutKrw === x[2];
  }));
  check("V4.1 개설 감사 로그 문구 동일", st.auditTrail[0].label === "회차 개설 · 기준선 밴드 +0.0% ~ +4.0% 공시");
}
sectionSummary();

// ---------------------------------------------------------------------------
// 11. 금지 문구
// ---------------------------------------------------------------------------

section("11. 금지 문구 0개 (담당 파일 + API 응답 내용)");
const OWNED = [
  "src/lib/busan-markets.ts",
  "src/lib/cohort-engine.ts",
  "src/app/api/state/route.ts",
  "src/app/api/orders/route.ts",
  "src/app/api/cohort/step/route.ts",
  "src/app/api/markets/route.ts",
  "scripts/verify-invariants.mjs",
];
for (const f of OWNED) {
  const hits = bannedHits(fs.readFileSync(path.join(ROOT, f), "utf8"));
  check(`${f} 금지 문구 0개`, hits.length === 0, hits.join(", "));
}
{
  const payload = JSON.stringify({
    states: mk.BUSAN_MARKETS.map((m) => eng.buildCohortState(mk.createInitialOrdersForMarket(m.marketId), "SETTLED", 5.1, [], undefined, m.marketId)),
    summaries: eng.getAllMarketSummaries(),
    curve: eng.buildBusanForwardCurve(),
    gates: mk.ORACLE_GATE_PRESETS.map((p) => mk.evaluateOracleSafetyGate(p.input)),
    markets: mk.BUSAN_MARKETS,
  });
  const hits = bannedHits(payload);
  check("엔진이 만드는 API 응답 내용 금지 문구 0개", hits.length === 0, hits.join(", "));
}
sectionSummary();

// ---------------------------------------------------------------------------
// 12. (선택) 실행 중인 서버의 HTTP API
// ---------------------------------------------------------------------------

if (API_BASE) {
  section(`12. HTTP API (${API_BASE})`);
  const call = async (method, url, body) => {
    const res = await fetch(`${API_BASE}${url}`, {
      method,
      headers: body ? { "Content-Type": "application/json" } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
    let data = null;
    try {
      data = await res.json();
    } catch {
      data = null;
    }
    return { status: res.status, data };
  };
  try {
    for (const id of mk.MARKET_IDS) await call("DELETE", `/api/state?marketId=${id}`);
    let r = await call("GET", "/api/state");
    check("GET /api/state (marketId 없음) → HAEUNDAE-1Y · K* 2.3 · 7건", r.status === 200 && r.data.marketId === "HAEUNDAE-1Y" && r.data.clearing.clearingKPct === 2.3 && r.data.orders.length === 7);
    for (const id of mk.MARKET_IDS) {
      r = await call("GET", `/api/state?marketId=${id}`);
      check(`GET /api/state?marketId=${id} → K* ${SPEC[id].k}`, r.status === 200 && r.data.marketId === id && r.data.clearing.clearingKPct === SPEC[id].k && r.data.forwardCurve.length === 3);
    }
    r = await call("GET", "/api/state?marketId=SEOUL-1Y");
    check("GET /api/state?marketId=모르는값 → 400 + 유효 목록", r.status === 400 && Array.isArray(r.data.validMarketIds) && r.data.validMarketIds.length === 7);

    r = await call("POST", "/api/orders", { side: "UP", amountKrw: 1000, kycVerified: true });
    check("POST /api/orders (marketId 없음) → 해운대 8건 · ORD-108", r.status === 200 && r.data.state.marketId === "HAEUNDAE-1Y" && r.data.state.orders.length === 8 && r.data.order.id === "ORD-108");
    r = await call("POST", "/api/orders", { marketId: "BIFC-OFFICE-1Y", side: "DOWN", amountKrw: 2000, kycVerified: true });
    check("POST /api/orders marketId=BIFC → BIFC 8건 · BFO-108", r.status === 200 && r.data.state.marketId === "BIFC-OFFICE-1Y" && r.data.state.orders.length === 8 && r.data.order.id === "BFO-108");
    r = await call("GET", "/api/state?marketId=SUYEONG-NAM-1Y");
    check("다른 마켓 주문이 수영·남구에 섞이지 않음", r.data.orders.length === 7);
    r = await call("POST", "/api/orders", { marketId: "SEOMYEON-RETAIL-1Y", side: "UP", amountKrw: 50000, kycVerified: false });
    check("POST /api/orders 비KYC → blocked · 0x11 · 주문 미추가", r.status === 200 && r.data.blocked === true && r.data.errorCode.startsWith("0x11") && r.data.state.orders.length === 7 && r.data.state.clearing.clearingKPct === 0.6);
    r = await call("POST", "/api/orders", { marketId: "NOPE", side: "UP", amountKrw: 1000 });
    check("POST /api/orders marketId=모르는값 → 400", r.status === 400);

    // 상가 마켓 전 과정 (R = -30%)
    const life = [["CLEAR"], ["PAUSE"], ["SIMULATE_TRANSFER"], ["POST_ORACLE", { observedIndexPct: -30 }], ["SETTLE"]];
    let last = null;
    for (const [action, extra] of life) {
      last = await call("POST", "/api/cohort/step", { marketId: "SEOMYEON-RETAIL-1Y", action, ...(extra || {}) });
      if (action === "SIMULATE_TRANSFER") check("관측월 전송 시도 → BLOCKED 0x43", last.data.attempt.result === "BLOCKED" && last.data.attempt.errorCode.startsWith("0x43"));
    }
    check("상가 마켓 전 과정 → SETTLED · 오름 0 / 내림 6.75 · 오차 0.000000", last.status === 200 && last.data.state.phase === "SETTLED" && last.data.state.settlement.upRatePct === 0 && last.data.state.settlement.downRatePct === 6.75 && last.data.state.settlement.conservationDiffKrw.toFixed(6) === "0.000000");
    r = await call("GET", "/api/state");
    check("상가 정산 중에도 해운대는 OPEN", r.data.phase === "OPEN" && r.data.marketId === "HAEUNDAE-1Y");

    // 해운대 기본 경로 (marketId 없음) R = +5.1%
    await call("DELETE", "/api/state");
    for (const [action, extra] of [["CLEAR"], ["PAUSE"], ["POST_ORACLE", { observedIndexPct: 5.1 }], ["SETTLE"]]) {
      last = await call("POST", "/api/cohort/step", { action, ...(extra || {}) });
    }
    check("POST /api/cohort/step (marketId 없음) 해운대 정산 4.32 / 2.43 · 오차 0", last.data.state.marketId === "HAEUNDAE-1Y" && last.data.state.settlement.upRatePct === 4.32 && last.data.state.settlement.downRatePct === 2.43 && last.data.state.settlement.conservationDiffKrw === 0);
    r = await call("POST", "/api/cohort/step", { marketId: "GANGSEO-EDC-1Y", action: "POST_ORACLE", observedIndexPct: "abc" });
    check("POST_ORACLE 숫자 아닌 R → 400", r.status === 400);

    r = await call("GET", "/api/markets");
    check("GET /api/markets → 7개 마켓 · 프리셋 6개 · 선도곡선", r.status === 200 && r.data.markets.length === 7 && r.data.oracleGatePresets.length === 6 && r.data.busanForwardCurve.matrix.length === 7);
    check("GET /api/markets 프리셋 판정 = 기대값", r.data.oracleGatePresets.every((p) => p.result.verdict === p.expectedVerdict && p.result.tier === p.expectedTier));
    check("GET /api/markets 실시간 반영 (해운대 SETTLED)", r.data.markets.find((m) => m.marketId === "HAEUNDAE-1Y").phase === "SETTLED");
    r = await call("POST", "/api/markets", { assetType: "SINGLE_SHOP", quarterlySampleCount: 4, officialProvider: false, revisionLagMonths: 0 });
    check("POST /api/markets 개별 상가 → REJECTED + 사유", r.status === 200 && r.data.result.verdict === "REJECTED" && r.data.result.reasons.length > 0);
    r = await call("POST", "/api/markets", { assetType: "OFFICE_HUB", quarterlySampleCount: 162, officialProvider: true, revisionLagMonths: 3 });
    check("POST /api/markets 오피스 공식 패널 → APPROVED TIER_2", r.status === 200 && r.data.result.verdict === "APPROVED" && r.data.result.tier === "TIER_2");
    r = await call("POST", "/api/markets", { presetId: "PRESET-VILLA-LOCAL" });
    check("POST /api/markets presetId → 프리셋 판정", r.status === 200 && r.data.result.verdict === "REJECTED");
    r = await call("POST", "/api/markets", { assetType: "CASTLE", quarterlySampleCount: 10 });
    check("POST /api/markets 잘못된 입력 → 400 + 상세", r.status === 400 && Array.isArray(r.data.details));
    const all = await call("GET", "/api/markets");
    const hits = bannedHits(JSON.stringify(all.data));
    check("HTTP 응답 금지 문구 0개", hits.length === 0, hits.join(", "));
  } catch (err) {
    check(`HTTP API 호출 (${API_BASE})`, false, String(err?.message || err));
  } finally {
    for (const id of mk.MARKET_IDS) {
      try {
        await call("DELETE", `/api/state?marketId=${id}`);
      } catch {
        // 서버가 없으면 무시
      }
    }
  }
  sectionSummary();
}

// ---------------------------------------------------------------------------
// 요약
// ---------------------------------------------------------------------------

console.log("\n=== 마켓별 초기 K* (1:1 매칭 총액 · 체결률)");
for (const [id, v] of Object.entries(initialK)) {
  console.log(`  ${id.padEnd(21)} K* ${mk.formatSignedPct(v.k).padStart(6)}  매칭 ${v.matched.toLocaleString().padStart(6)}만 원  오름 ${String(v.up).padStart(5)}% / 내림 ${String(v.down).padStart(5)}%  (${v.orders}건)`);
}
console.log("\n=== 85:15 + 앵커");
for (const r of anchorTable) console.log(`  ${r.id.padEnd(21)} K* ${mk.formatSignedPct(r.k).padStart(6)}  오름 체결 ${r.before}% → ${r.after}%`);
console.log("\n=== 오라클 게이트 프리셋");
for (const g of gateTable) console.log(`  ${g.id.padEnd(24)} N=${String(g.n).padStart(5)}  ${g.verdict.padEnd(8)} ${String(g.tier ?? "-").padEnd(6)} 조작위험 ${g.risk}`);
const maxDiff = stressTable.reduce((a, r) => Math.max(a, Number(r.diff)), 0);
console.log(`\n=== 극단 R 정산 ${stressTable.length}건 최대 보존 오차 ${maxDiff.toFixed(6)}`);

const failed = results.filter((r) => !r.ok);
console.log(`\n${failed.length === 0 ? "ALL PASS" : "FAILED"}: ${results.length - failed.length}/${results.length} checks passed`);
if (failed.length) {
  for (const f of failed.slice(0, 40)) console.log(`  FAIL [${f.section}] ${f.label}${f.detail ? ` — ${f.detail}` : ""}`);
}
// Node 24 + Windows 한글 경로에서 fs.rmSync({ recursive }) 가 프로세스를 조용히 죽이므로(종료 코드 127)
// 임시 파일을 하나씩 지운다.
try {
  for (const name of fs.readdirSync(outDir)) fs.unlinkSync(path.join(outDir, name));
  fs.rmdirSync(outDir);
} catch {
  // 임시 폴더 정리 실패는 검증 결과와 무관
}
process.exit(failed.length === 0 ? 0 : 1);
