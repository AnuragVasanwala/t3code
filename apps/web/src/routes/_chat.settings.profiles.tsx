import { createFileRoute } from "@tanstack/react-router";

import { ProfilesSettingsPanel } from "../components/settings/ProfilesSettingsPanel";

export const Route = createFileRoute("/_chat/settings/profiles")({
  component: ProfilesSettingsPanel,
});
