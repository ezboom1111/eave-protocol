import { NextRequest, NextResponse } from "next/server";
import { getServerCohortState, resetServerCohortState } from "@/lib/cohort-engine";
import { resolveMarketId } from "@/lib/busan-markets";

export const dynamic = "force-dynamic";

// ?marketId= 가 없으면 HAEUNDAE-1Y (V4.1 하위 호환)
function marketFromQuery(req: NextRequest) {
  return resolveMarketId(req.nextUrl.searchParams.get("marketId"));
}

export async function GET(req: NextRequest) {
  const market = marketFromQuery(req);
  if (!market.ok) {
    return NextResponse.json(
      { error: market.error, validMarketIds: market.validMarketIds },
      { status: 400 }
    );
  }
  return NextResponse.json(getServerCohortState(market.marketId));
}

export async function DELETE(req: NextRequest) {
  const market = marketFromQuery(req);
  if (!market.ok) {
    return NextResponse.json(
      { error: market.error, validMarketIds: market.validMarketIds },
      { status: 400 }
    );
  }
  const fresh = resetServerCohortState(market.marketId);
  return NextResponse.json(fresh);
}
