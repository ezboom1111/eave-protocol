import React from "react";
import proofsData from "@/lib/devnet-proofs.json";
import { EaveInteractiveApp, DevnetProofs } from "@/components/EaveInteractiveApp";

export default function HomePage() {
  return <EaveInteractiveApp proofs={proofsData as DevnetProofs} />;
}
