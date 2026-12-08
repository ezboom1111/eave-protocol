import { NextResponse } from "next/server";
import { getServerCohortState, resetServerCohortState } from "@/lib/cohort-engine";

export const dynamic = "force-dynamic";

export async function GET() {
  return NextResponse.json(getServerCohortState());
}

export async function DELETE() {
  const fresh = resetServerCohortState();
  return NextResponse.json(fresh);
}
