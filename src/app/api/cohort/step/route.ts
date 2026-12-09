import { NextRequest, NextResponse } from "next/server";
import {
  buildCohortState,
  getServerCohortState,
  resetServerCohortState,
  setServerCohortState,
} from "@/lib/cohort-engine";
import { formatSignedPct, getMarketConfig, resolveMarketId } from "@/lib/busan-markets";

export const dynamic = "force-dynamic";

function nowStr() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(
    d.getDate()
  ).padStart(2, "0")} ${String(d.getHours()).padStart(2, "0")}:${String(
    d.getMinutes()
  ).padStart(2, "0")}:${String(d.getSeconds()).padStart(2, "0")}`;
}

// 오라클 입력 검증: 숫자가 아니거나 −100% 미만·+100% 초과면 거부
function parseObservedPct(raw: unknown, fallback: number): number | null {
  if (raw === undefined || raw === null || raw === "") return fallback;
  const value = Number(raw);
  if (!Number.isFinite(value) || value < -100 || value > 100) return null;
  return value;
}

export async function POST(req: NextRequest) {
  let body: Record<string, unknown>;
  try {
    body = ((await req.json()) ?? {}) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "상태 전이 처리 실패" }, { status: 400 });
  }

  // body.marketId 가 없으면 HAEUNDAE-1Y (V4.1 하위 호환)
  const resolved = resolveMarketId(body.marketId ?? req.nextUrl.searchParams.get("marketId"));
  if (!resolved.ok) {
    return NextResponse.json(
      { error: resolved.error, validMarketIds: resolved.validMarketIds },
      { status: 400 }
    );
  }
  const marketId = resolved.marketId;

  try {
    const market = getMarketConfig(marketId);
    const action = String(body.action || "");
    const state = getServerCohortState(marketId);

    if (action === "RESET") {
      const fresh = resetServerCohortState(marketId);
      return NextResponse.json({ marketId, state: fresh });
    }

    if (action === "CLEAR") {
      const next = buildCohortState(
        state.orders,
        "CLEARED",
        null,
        state.transferLogs,
        [
          ...state.auditTrail,
          {
            step: state.auditTrail.length + 1,
            phase: "CLEARED",
            timestamp: nowStr(),
            label: `모집 마감 · 기준선 K* = ${formatSignedPct(state.clearing.clearingKPct)} 확정`,
            detail: `1:1 매칭 ${state.clearing.totalMatchedKrw.toLocaleString()}만 원 · 오름 체결 ${state.clearing.upFillRatePct}% / 내림 체결 ${state.clearing.downFillRatePct}% · 자동취소 ${state.clearing.autoCancelledCount}건`,
            hash: state.clearing.inputSha256,
          },
        ],
        marketId
      );
      setServerCohortState(next, marketId);
      return NextResponse.json({ marketId, state: next });
    }

    if (action === "PAUSE") {
      const next = buildCohortState(
        state.orders,
        "PAUSED_OBSERVATION",
        null,
        state.transferLogs,
        [
          ...state.auditTrail,
          {
            step: state.auditTrail.length + 1,
            phase: "PAUSED_OBSERVATION",
            timestamp: nowStr(),
            label: "관측월 개시 · Token-2022 PausableConfig::Pause (O(1), 1,683 CU)",
            detail: "단일 명령으로 eaveUP / eaveDOWN 민트 전체 전송 일시정지 — 실거래 선행 봇 차단",
            hash: `pause:${state.clearing.inputSha256.slice(0, 16)}`,
          },
        ],
        marketId
      );
      setServerCohortState(next, marketId);
      return NextResponse.json({ marketId, state: next });
    }

    if (action === "SIMULATE_TRANSFER") {
      const isPaused = state.pausedOnchain;
      const attempt = {
        id: `TX-GUARD-${state.transferLogs.length + 1}`,
        timestamp: nowStr(),
        action: isPaused ? ("TRANSFER_WHILE_PAUSED" as const) : ("TRANSFER_KYC_OPEN" as const),
        from: "CRfc...j7Pr (KYC ✓)",
        to: "2GQJ...p7q (KYC ✓)",
        amount: 500,
        result: isPaused ? ("BLOCKED" as const) : ("ALLOWED" as const),
        errorCode: isPaused ? "0x43 Paused on this mint" : "0x00 OK",
        message: isPaused
          ? "관측월 O(1) 일시정지 상태 — KYC 지갑 간 전송도 체인 레벨에서 즉시 차단 (1,683 CU)"
          : "관측월 전(비정지 상태)이므로 KYC 허용 지갑 간 전송 허용",
        computeUnits: isPaused ? 1683 : 2104,
      };
      const next = buildCohortState(
        state.orders,
        state.phase,
        state.observedIndexPct,
        [attempt, ...state.transferLogs],
        state.auditTrail,
        marketId
      );
      setServerCohortState(next, marketId);
      return NextResponse.json({ marketId, attempt, state: next });
    }

    if (action === "POST_ORACLE") {
      const observedIndexPct = parseObservedPct(body.observedIndexPct, market.demoObservedPct);
      if (observedIndexPct === null) {
        return NextResponse.json(
          { error: "observedIndexPct 는 −100 ~ +100 사이 숫자여야 합니다.", marketId },
          { status: 400 }
        );
      }
      const temp = buildCohortState(
        state.orders,
        "ORACLE_POSTED",
        observedIndexPct,
        state.transferLogs,
        state.auditTrail,
        marketId
      );
      const next = buildCohortState(
        state.orders,
        "ORACLE_POSTED",
        observedIndexPct,
        state.transferLogs,
        [
          ...state.auditTrail,
          {
            step: state.auditTrail.length + 1,
            phase: "ORACLE_POSTED",
            timestamp: nowStr(),
            label: `최초 확정 ${market.assetCategory === "RESIDENTIAL" ? "실거래가격지수" : "상업용부동산 지수"} 공표 · R = ${formatSignedPct(observedIndexPct)}`,
            detail: `First Confirmed Official Print Only (후속 소급 수정 미반영) · 이의제기 7일 스냅샷 고정`,
            hash: temp.settlement?.oracleSnapshotHash ?? state.clearing.inputSha256,
          },
        ],
        marketId
      );
      setServerCohortState(next, marketId);
      return NextResponse.json({ marketId, state: next });
    }

    if (action === "SETTLE") {
      const r = state.observedIndexPct ?? parseObservedPct(body.observedIndexPct, market.demoObservedPct);
      if (r === null) {
        return NextResponse.json(
          { error: "observedIndexPct 는 −100 ~ +100 사이 숫자여야 합니다.", marketId },
          { status: 400 }
        );
      }
      const temp = buildCohortState(
        state.orders,
        "SETTLED",
        r,
        state.transferLogs,
        state.auditTrail,
        marketId
      );
      const s = temp.settlement!;
      const next = buildCohortState(
        state.orders,
        "SETTLED",
        r,
        state.transferLogs,
        [
          ...state.auditTrail,
          {
            step: state.auditTrail.length + 1,
            phase: "SETTLED",
            timestamp: nowStr(),
            label: "PausableConfig::Resume → 소각 → 보존 오차 0 정산 완료",
            detail: `오름 연 ${s.upRatePct.toFixed(2)}% · 내림 연 ${s.downRatePct.toFixed(2)}% · 수수료 ${s.protocolFeeKrw.toFixed(2)}만 원(이자의 10%) · 오차 ${s.conservationDiffKrw.toFixed(6)}`,
            hash: s.oracleSnapshotHash,
          },
        ],
        marketId
      );
      setServerCohortState(next, marketId);
      return NextResponse.json({ marketId, state: next });
    }

    return NextResponse.json({ error: "알 수 없는 상태 전이 요청입니다.", marketId }, { status: 400 });
  } catch {
    return NextResponse.json({ error: "상태 전이 처리 실패", marketId }, { status: 400 });
  }
}
