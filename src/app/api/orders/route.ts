import { NextRequest, NextResponse } from "next/server";
import {
  CohortOrder,
  Side,
  buildCohortState,
  getServerCohortState,
  setServerCohortState,
} from "@/lib/cohort-engine";
import { getMarketConfig, resolveMarketId } from "@/lib/busan-markets";

export const dynamic = "force-dynamic";

function nowStr() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(
    now.getDate()
  ).padStart(2, "0")} ${String(now.getHours()).padStart(2, "0")}:${String(
    now.getMinutes()
  ).padStart(2, "0")}:${String(now.getSeconds()).padStart(2, "0")}`;
}

export async function POST(req: NextRequest) {
  let body: Record<string, unknown>;
  try {
    body = ((await req.json()) ?? {}) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "주문 처리 중 오류가 발생했습니다." }, { status: 400 });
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
    const state = getServerCohortState(marketId);

    if (state.phase !== "OPEN") {
      return NextResponse.json(
        { error: "모집이 마감된 회차입니다. 새 주문을 넣으려면 회차를 초기화하세요.", marketId },
        { status: 400 }
      );
    }

    const side: Side = body.side === "DOWN" ? "DOWN" : "UP";
    const amountKrw = Math.round(Math.max(100, Math.min(50000, Number(body.amountKrw) || 3000)));
    const role = body.role === "ANCHOR_LP" ? "ANCHOR_LP" : "RETAIL";
    const kycVerified = body.kycVerified !== false;
    const cancelEnabled = Boolean(body.cancelEnabled);
    // 기본 취소 한도: 오름 = 밴드 상단 −0.5%p, 내림 = 밴드 하단 +1.5%p (해운대 0~4 밴드에서 3.5 / 1.5 로 V4.1 과 동일)
    const defaultLimit = side === "UP" ? market.bandMaxPct - 0.5 : market.bandMinPct + 1.5;
    const requestedLimit = Number(body.cancelLimitPct);
    const cancelLimitPct = Number(
      (body.cancelLimitPct !== undefined && Number.isFinite(requestedLimit) ? requestedLimit : defaultLimit).toFixed(2)
    );
    const participant =
      String(body.participant || "").trim() ||
      (role === "ANCHOR_LP"
        ? `기관 캐리 앵커 #${state.orders.length + 1}`
        : `내 청약 주문 #${state.orders.length + 1}`);
    const walletOrAccount =
      String(body.walletOrAccount || "").trim() ||
      (kycVerified
        ? role === "ANCHOR_LP"
          ? "Inst...LP99 (KYC ✓)"
          : "User...41Kz (KYC ✓)"
        : "BRB8...FiH3 (비KYC ✕)");

    const ts = nowStr();

    // 비KYC 지갑이면 DefaultAccountState::Frozen 차단 로그 기록
    if (!kycVerified) {
      const nextLogs = [
        {
          id: `TX-GUARD-${state.transferLogs.length + 1}`,
          timestamp: ts,
          action: "MINT_NON_KYC" as const,
          from: "Operator Mint",
          to: walletOrAccount,
          amount: amountKrw,
          result: "BLOCKED" as const,
          errorCode: "0x11 Account is frozen",
          message: "비미국·비한국 KYC 미통과 지갑 · Token-2022 DefaultAccountState::Frozen 즉시 거부",
          computeUnits: 1412,
        },
        ...state.transferLogs,
      ];
      const blockedState = buildCohortState(
        state.orders,
        state.phase,
        state.observedIndexPct,
        nextLogs,
        state.auditTrail,
        marketId
      );
      setServerCohortState(blockedState, marketId);
      return NextResponse.json(
        {
          blocked: true,
          marketId,
          errorCode: "0x11 Account is frozen",
          message: "비KYC 지갑은 체인 기본 동결(DefaultAccountState::Frozen)에 의해 즉시 차단되었습니다.",
          state: blockedState,
        },
        { status: 200 }
      );
    }

    // 주문 번호: V4.1 형식(ORD-1xx) 유지, 마켓별 접두어 사용, 기존 번호와 겹치면 건너뜀
    const usedIds = new Set(state.orders.map((o) => o.id));
    let seq = 100 + state.orders.length + 1;
    while (usedIds.has(`${market.orderPrefix}-${seq}`)) seq += 1;

    const newOrder: CohortOrder = {
      id: `${market.orderPrefix}-${seq}`,
      participant,
      walletOrAccount,
      role,
      kycVerified: true,
      side,
      amountKrw,
      cancelEnabled,
      cancelLimitPct,
      createdAt: ts,
      txRef: `memo:order:${seq}`,
    };

    const nextOrders = [newOrder, ...state.orders];
    const nextState = buildCohortState(
      nextOrders,
      state.phase,
      state.observedIndexPct,
      state.transferLogs,
      state.auditTrail,
      marketId
    );
    setServerCohortState(nextState, marketId);

    return NextResponse.json({
      blocked: false,
      marketId,
      order: newOrder,
      state: nextState,
    });
  } catch {
    return NextResponse.json({ error: "주문 처리 중 오류가 발생했습니다.", marketId }, { status: 400 });
  }
}
