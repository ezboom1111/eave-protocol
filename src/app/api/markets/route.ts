import { NextRequest, NextResponse } from "next/server";
import { buildBusanForwardCurve, getAllMarketSummaries } from "@/lib/cohort-engine";
import {
  DEFAULT_MARKET_ID,
  DEMO_DATA_DISCLOSURE,
  EAVE_INVARIANTS,
  ORACLE_GATE_PRESETS,
  ORACLE_GATE_RULES,
  evaluateOracleSafetyGate,
  validateOracleGateInput,
} from "@/lib/busan-markets";

export const dynamic = "force-dynamic";

// GET: 부산 7개 마켓 실시간 요약 + 부산 광역 선도곡선 + 오라클 게이트 프리셋(판정 포함)
export async function GET() {
  const markets = getAllMarketSummaries();
  return NextResponse.json({
    generatedAt: new Date().toISOString(),
    defaultMarketId: DEFAULT_MARKET_ID,
    invariants: EAVE_INVARIANTS,
    marketCount: markets.length,
    markets,
    busanForwardCurve: buildBusanForwardCurve(markets),
    oracleGateRules: ORACLE_GATE_RULES,
    oracleGatePresets: ORACLE_GATE_PRESETS.map((preset) => ({
      ...preset,
      result: evaluateOracleSafetyGate(preset.input),
    })),
    isDemoData: true,
    dataDisclosure: DEMO_DATA_DISCLOSURE,
  });
}

// POST: 자산군·분기 표본·발표기관·공표 지연을 받아 오라클 안전 게이트를 실시간 판정
// body: { assetType, quarterlySampleCount, officialProvider, revisionLagMonths } 또는 { presetId }
export async function POST(req: NextRequest) {
  let body: Record<string, unknown>;
  try {
    body = ((await req.json()) ?? {}) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "JSON 본문을 읽을 수 없습니다." }, { status: 400 });
  }

  if (typeof body.presetId === "string" && body.presetId.trim() !== "") {
    const preset = ORACLE_GATE_PRESETS.find((p) => p.id === body.presetId);
    if (!preset) {
      return NextResponse.json(
        {
          error: `알 수 없는 presetId 입니다: ${body.presetId}`,
          validPresetIds: ORACLE_GATE_PRESETS.map((p) => p.id),
        },
        { status: 400 }
      );
    }
    return NextResponse.json({
      presetId: preset.id,
      label: preset.label,
      result: evaluateOracleSafetyGate(preset.input),
      warnings: [],
    });
  }

  const validation = validateOracleGateInput(body);
  if (!validation.ok) {
    return NextResponse.json({ error: "입력값을 확인해 주세요.", details: validation.errors }, { status: 400 });
  }

  return NextResponse.json({
    result: evaluateOracleSafetyGate(validation.input),
    warnings: validation.warnings,
  });
}
