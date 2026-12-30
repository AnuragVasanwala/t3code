import { useGT } from "gt-react";
import { LayersIcon, UserRoundIcon } from "lucide-react";

import { ProfileAvatar } from "./ProfileAvatar";
import type { ProfileView } from "./profileView";

/** Names a profile, or all of them together for null. */
export function useProfileName() {
  const gt = useGT();
  return (view: ProfileView | null) =>
    view === null
      ? gt`All profiles`
      : (view.label ?? gt({ context: "the profile that runs without a name" })`Default`);
}

export function ProfileGlyph({
  view,
  className = "",
}: {
  view: ProfileView | null;
  className?: string;
}) {
  if (view === null) return <LayersIcon aria-hidden className={className} />;
  if (view.label === null) return <UserRoundIcon aria-hidden className={className} />;
  return (
    <ProfileAvatar label={view.label} color={view.color} icon={view.icon} className={className} />
  );
}
