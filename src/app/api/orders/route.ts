import { NextRequest, NextResponse } from "next/server";
import {
  CohortOrder,
  Side,
  buildCohortState,
  getServerCohortState,
  setServerCohortState,
} from "@/lib/cohort-engine";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const state = getServerCohortState();

    if (state.phase !== "OPEN") {
      return NextResponse.json(
        { error: "모집이 마감된 회차입니다. 새 주문을 넣으려면 회차를 초기화하세요." },
        { status: 400 }
      );
    }

    const side: Side = body.side === "DOWN" ? "DOWN" : "UP";
    const amountKrw = Math.max(100, Math.min(50000, Number(body.amountKrw) || 3000));
    const role = body.role === "ANCHOR_LP" ? "ANCHOR_LP" : "RETAIL";
    const kycVerified = body.kycVerified !== false;
    const cancelEnabled = Boolean(body.cancelEnabled);
    const cancelLimitPct = Number(
      body.cancelLimitPct !== undefined ? body.cancelLimitPct : side === "UP" ? 3.5 : 1.5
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

    const now = new Date();
    const ts = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(
      now.getDate()
    ).padStart(2, "0")} ${String(now.getHours()).padStart(2, "0")}:${String(
      now.getMinutes()
    ).padStart(2, "0")}:${String(now.getSeconds()).padStart(2, "0")}`;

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
          message: "비미국·비한국 KYC 미통과 지갑 — Token-2022 DefaultAccountState::Frozen 즉시 거부",
          computeUnits: 1412,
        },
        ...state.transferLogs,
      ];
      const blockedState = buildCohortState(
        state.orders,
        state.phase,
        state.observedIndexPct,
        nextLogs,
        state.auditTrail
      );
      setServerCohortState(blockedState);
      return NextResponse.json(
        {
          blocked: true,
          errorCode: "0x11 Account is frozen",
          message: "비KYC 지갑은 체인 기본 동결(DefaultAccountState::Frozen)에 의해 즉시 차단되었습니다.",
          state: blockedState,
        },
        { status: 200 }
      );
    }

    const newOrder: CohortOrder = {
      id: `ORD-${100 + state.orders.length + 1}`,
      participant,
      walletOrAccount,
      role,
      kycVerified: true,
      side,
      amountKrw,
      cancelEnabled,
      cancelLimitPct,
      createdAt: ts,
      txRef: `memo:order:${100 + state.orders.length + 1}`,
    };

    const nextOrders = [newOrder, ...state.orders];
    const nextState = buildCohortState(
      nextOrders,
      state.phase,
      state.observedIndexPct,
      state.transferLogs,
      state.auditTrail
    );
    setServerCohortState(nextState);

    return NextResponse.json({
      blocked: false,
      order: newOrder,
      state: nextState,
    });
  } catch {
    return NextResponse.json({ error: "주문 처리 중 오류가 발생했습니다." }, { status: 400 });
  }
}
