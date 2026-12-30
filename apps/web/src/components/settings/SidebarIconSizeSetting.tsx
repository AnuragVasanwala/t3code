import { T, useGT } from "gt-react";

import {
  setEnhancedColors,
  setSidebarIconSize,
  setSidebarUsageLimitsShown,
  useEnhancedColors,
  useSidebarIconSize,
  useSidebarUsageLimitsShown,
} from "~/state/localIcons";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Switch } from "../ui/switch";
import { SettingResetButton, SettingsRow } from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";

/** Kept on this device, like the thread icons and project images it sizes. */
export function SidebarIconSizeSetting() {
  const gt = useGT();
  const setting = useSearchableSetting();
  const size = useSidebarIconSize();
  const labels = { standard: gt`Standard`, large: gt`Large` } as const;
  return (
    <SettingsRow
      {...setting("sidebar-icon-size")}
      description={<T>Size of project, thread and profile icons in the sidebar.</T>}
      resetAction={
        size === "large" ? null : (
          <SettingResetButton
            ariaLabel={gt`Reset icon size to default`}
            onClick={() => setSidebarIconSize("large")}
          />
        )
      }
      control={
        <Select
          value={size}
          onValueChange={(value) => {
            if (value === "standard" || value === "large") setSidebarIconSize(value);
          }}
        >
          <SelectTrigger
            size="sm"
            className="w-full sm:w-auto sm:min-w-44!"
            aria-label={gt`Icon size`}
          >
            <SelectValue>{labels[size]}</SelectValue>
          </SelectTrigger>
          <SelectPopup align="end" alignItemWithTrigger={false}>
            <SelectItem hideIndicator value="standard">
              {labels.standard}
            </SelectItem>
            <SelectItem hideIndicator value="large">
              {labels.large}
            </SelectItem>
          </SelectPopup>
        </Select>
      }
    />
  );
}

/** Kept on this device, like the icon size. */
export function EnhancedColorsSetting() {
  const gt = useGT();
  const setting = useSearchableSetting();
  const enabled = useEnhancedColors();
  return (
    <SettingsRow
      {...setting("enhanced-colors")}
      description={
        <T>
          Color icons by what they stand for, such as folders, Git, agents and devices, and mark
          each project folder and its threads with the project's color.
        </T>
      }
      resetAction={
        enabled ? (
          <SettingResetButton
            ariaLabel={gt`Reset enhanced colors to default`}
            onClick={() => setEnhancedColors(false)}
          />
        ) : null
      }
      control={
        <Switch
          checked={enabled}
          onCheckedChange={(checked) => setEnhancedColors(Boolean(checked))}
          aria-label={gt`Enhanced colors`}
        />
      }
    />
  );
}

/** Kept on this device. The overview follows the shown profile, so it applies to all of them. */
export function SidebarUsageLimitsSetting() {
  const gt = useGT();
  const setting = useSearchableSetting();
  const shown = useSidebarUsageLimitsShown();
  return (
    <SettingsRow
      {...setting("sidebar-usage-limits")}
      description={
        <T>
          Show what is left of each connected provider's limits, and when they reset, at the top of
          the sidebar.
        </T>
      }
      resetAction={
        shown ? null : (
          <SettingResetButton
            ariaLabel={gt`Reset usage limits in the sidebar to default`}
            onClick={() => setSidebarUsageLimitsShown(true)}
          />
        )
      }
      control={
        <Switch
          checked={shown}
          onCheckedChange={(checked) => setSidebarUsageLimitsShown(Boolean(checked))}
          aria-label={gt`Usage limits in the sidebar`}
        />
      }
    />
  );
}
