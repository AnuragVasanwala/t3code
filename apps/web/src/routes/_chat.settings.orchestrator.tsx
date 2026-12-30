import { createFileRoute } from "@tanstack/react-router";

import { OrchestratorSettingsPanel } from "../components/settings/OrchestratorSettingsPanel";

export const Route = createFileRoute("/_chat/settings/orchestrator")({
  component: OrchestratorSettingsPanel,
});
