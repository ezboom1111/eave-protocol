import { NextResponse } from "next/server";
import proofs from "@/lib/devnet-proofs.json";

export const dynamic = "force-dynamic";

const OPERATOR_PUBKEY = "3EYJEEKyLbmVi6gvg8jtmgin5vD4WUxGBpzJuSUVpkGk";
const DEVNET_RPC = "https://api.devnet.solana.com";

async function rpcCall(method: string, params: unknown[] = []) {
  const res = await fetch(DEVNET_RPC, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    signal: AbortSignal.timeout(4500),
  });
  return res.json();
}

export async function GET() {
  let slot: number | null = null;
  let operatorSol: number | null = null;
  let rpcOnline = false;

  try {
    const [slotRes, balRes] = await Promise.all([
      rpcCall("getSlot"),
      rpcCall("getBalance", [OPERATOR_PUBKEY]),
    ]);
    if (typeof slotRes?.result === "number") {
      slot = slotRes.result;
      rpcOnline = true;
    }
    if (typeof balRes?.result?.value === "number") {
      operatorSol = Number((balRes.result.value / 1e9).toFixed(4));
    }
  } catch {
    rpcOnline = false;
  }

  return NextResponse.json({
    rpcEndpoint: DEVNET_RPC,
    rpcOnline,
    liveSlot: slot,
    operatorPubkey: OPERATOR_PUBKEY,
    operatorSol,
    proofs,
    checkedAt: new Date().toISOString(),
  });
}
