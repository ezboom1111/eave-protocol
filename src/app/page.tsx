import EaveWorkspaceApp from "@/components/EaveWorkspaceApp";
import { getServerCohortState } from "@/lib/cohort-engine";

export const dynamic = "force-dynamic";

export default function HomePage() {
  const initialState = getServerCohortState();
  return <EaveWorkspaceApp initialState={initialState} />;
}
