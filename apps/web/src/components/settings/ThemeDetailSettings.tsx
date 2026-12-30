import { T, useGT } from "gt-react";

import {
  setFileIconChoice,
  useFileIconChoice,
  type FileIconSetId,
} from "~/bundledThemes/fileIconSet";
import {
  DEFAULT_CODE_CONTRAST,
  setCodeContrast,
  useCodeContrast,
  type CodeContrast,
} from "~/bundledThemes/readableSyntax";
import { refreshTheme, useTheme } from "~/hooks/useTheme";
import { PierreEntryIcon } from "../chat/PierreEntryIcon";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { SettingResetButton, SettingsRow } from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";

/** Kept on this device, like the custom themes whose code colors it adjusts. */
export function CodeContrastSetting() {
  const gt = useGT();
  const setting = useSearchableSetting();
  const level = useCodeContrast();
  const labels: Readonly<Record<CodeContrast, string>> = {
    original: gt`Theme's own colors`,
    aa: gt`At least 4.5:1`,
    aaa: gt`At least 7:1`,
  };
  const choose = (next: CodeContrast) => {
    setCodeContrast(next);
    refreshTheme();
  };
  return (
    <SettingsRow
      {...setting("code-contrast")}
      description={
        <T>
          Lighten or darken code colors that are hard to read against the theme. Each keeps its hue.
        </T>
      }
      resetAction={
        level === DEFAULT_CODE_CONTRAST ? null : (
          <SettingResetButton
            ariaLabel={gt`Reset code contrast to default`}
            onClick={() => choose(DEFAULT_CODE_CONTRAST)}
          />
        )
      }
      control={
        <Select
          value={level}
          onValueChange={(value) => {
            if (value === "original" || value === "aa" || value === "aaa") choose(value);
          }}
        >
          <SelectTrigger
            size="sm"
            className="w-full sm:w-auto sm:min-w-44!"
            aria-label={gt`Code contrast`}
          >
            <SelectValue>{labels[level]}</SelectValue>
          </SelectTrigger>
          <SelectPopup align="end" alignItemWithTrigger={false}>
            <SelectItem hideIndicator value="original">
              {labels.original}
            </SelectItem>
            <SelectItem hideIndicator value="aa">
              {labels.aa}
            </SelectItem>
            <SelectItem hideIndicator value="aaa">
              {labels.aaa}
            </SelectItem>
          </SelectPopup>
        </Select>
      }
    />
  );
}

const SAMPLE_FILES = ["app.tsx", "main.py", "style.css", "data.json", "README.md", "photo.png"];

/** Kept on this device, like the sidebar's icon size. */
export function FileIconsSetting() {
  const gt = useGT();
  const setting = useSearchableSetting();
  const { resolvedTheme } = useTheme();
  const choice = useFileIconChoice();
  const labels: Readonly<Record<FileIconSetId, string>> = {
    default: gt`T3 Code`,
    vscode: gt`VS Code Modern`,
    seti: gt`VS Code Seti`,
  };
  return (
    <SettingsRow
      {...setting("file-icons")}
      description={<T>Icons for files in the file tree, diffs, chat and search.</T>}
      resetAction={
        choice === "default" ? null : (
          <SettingResetButton
            ariaLabel={gt`Reset file icons to default`}
            onClick={() => setFileIconChoice("default")}
          />
        )
      }
      control={
        <div className="flex w-full items-center gap-3 sm:w-auto">
          <div aria-hidden className="flex shrink-0 items-center gap-1.5">
            {SAMPLE_FILES.map((file) => (
              <PierreEntryIcon key={file} kind="file" pathValue={file} theme={resolvedTheme} />
            ))}
          </div>
          <Select
            value={choice}
            onValueChange={(value) => {
              if (value === "default" || value === "vscode" || value === "seti")
                setFileIconChoice(value);
            }}
          >
            <SelectTrigger
              size="sm"
              className="w-full sm:w-auto sm:min-w-44!"
              aria-label={gt`File icons`}
            >
              <SelectValue>{labels[choice]}</SelectValue>
            </SelectTrigger>
            <SelectPopup align="end" alignItemWithTrigger={false}>
              <SelectItem hideIndicator value="default">
                {labels.default}
              </SelectItem>
              <SelectItem hideIndicator value="vscode">
                {labels.vscode}
              </SelectItem>
              <SelectItem hideIndicator value="seti">
                {labels.seti}
              </SelectItem>
            </SelectPopup>
          </Select>
        </div>
      }
    />
  );
}
