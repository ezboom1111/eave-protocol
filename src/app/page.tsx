import EaveWorkspaceApp from "@/components/EaveWorkspaceApp";
import { getAllMarketSummaries, getServerCohortState } from "@/lib/cohort-engine";
import { DEFAULT_MARKET_ID } from "@/lib/busan-markets";

export const dynamic = "force-dynamic";

export default function HomePage() {
  const initialState = getServerCohortState(DEFAULT_MARKET_ID);
  const initialMarkets = getAllMarketSummaries();
  return <EaveWorkspaceApp initialState={initialState} initialMarkets={initialMarkets} />;
}
