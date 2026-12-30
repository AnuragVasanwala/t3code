import { T, useGT } from "gt-react";

import { setEnhancedAnimations, useEnhancedAnimations } from "~/state/localIcons";
import { ThreadStatusIcon, type ThreadStatusState } from "../threadStatus/ThreadStatusIcon";
import { Switch } from "../ui/switch";
import { SettingResetButton, SettingsRow } from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";

/** Kept on this device, like the enhanced colors. */
export function EnhancedAnimationsSetting() {
  const gt = useGT();
  const setting = useSearchableSetting();
  const enabled = useEnhancedAnimations();
  const legend: ReadonlyArray<readonly [ThreadStatusState, string]> = [
    ["thinking", gt`Thinking`],
    ["command", gt`Working`],
    ["approval", gt`Needs you`],
    ["done", gt`Done`],
    ["failed", gt`Failed`],
    ["waiting", gt`Waiting`],
  ];
  return (
    <SettingsRow
      {...setting("enhanced-animations")}
      description={
        <T>
          Show what each task is doing with a colored, moving icon. Icons stay still while your
          system reduces motion.
        </T>
      }
      status={
        enabled ? (
          <span className="flex flex-wrap gap-x-4 gap-y-1.5 pt-1">
            {legend.map(([state, label]) => (
              <span key={state} className="inline-flex items-center gap-1.5">
                <ThreadStatusIcon state={state} />
                {label}
              </span>
            ))}
          </span>
        ) : null
      }
      resetAction={
        enabled ? null : (
          <SettingResetButton
            ariaLabel={gt`Reset enhanced animations to default`}
            onClick={() => setEnhancedAnimations(true)}
          />
        )
      }
      control={
        <Switch
          checked={enabled}
          onCheckedChange={(checked) => setEnhancedAnimations(Boolean(checked))}
          aria-label={gt`Enhanced animations`}
        />
      }
    />
  );
}
