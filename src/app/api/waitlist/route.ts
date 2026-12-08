import { NextRequest, NextResponse } from "next/server";
import { Side, getWaitlistStore } from "@/lib/cohort-engine";

export const dynamic = "force-dynamic";

export async function GET() {
  const store = getWaitlistStore();
  return NextResponse.json({ count: store.length + 14 });
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const email = String(body.email || "").trim();
    if (!email || !email.includes("@")) {
      return NextResponse.json({ error: "올바른 이메일을 입력해 주세요." }, { status: 400 });
    }
    const side: Side = body.side === "DOWN" ? "DOWN" : "UP";
    const amountKrw = Number(body.amountKrw) || 3000;
    const store = getWaitlistStore();
    store.push({
      email,
      side,
      amountKrw,
      createdAt: new Date().toISOString(),
    });
    return NextResponse.json({
      ok: true,
      count: store.length + 14,
      message: "사전 알림 등록이 완료되었습니다 (실제 청약·판매가 아닌 출시 알림 신청).",
    });
  } catch {
    return NextResponse.json({ error: "요청 처리 실패" }, { status: 400 });
  }
}
