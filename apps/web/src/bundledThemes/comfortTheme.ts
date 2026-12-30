import type { BundledTheme } from "./bundledThemes";

/**
 * Made for long sessions: no pure black or white, calm surfaces, and one contrast target for
 * everything. Text and code reach 7:1, secondary text 4.5:1 or more, control outlines 3:1. Code
 * colors differ in lightness as well as hue, so they stay apart with red-green color blindness.
 * bundledThemes.test.ts checks these figures.
 */
export const COMFORT_THEME: BundledTheme = {
  id: "comfort",
  // oxlint-disable-next-line t3code/no-untranslated-copy -- a theme name, like Grove or Ocean
  label: "Comfort",
  appearance: "light",
  colors: {
    canvas: "#f8f7f2",
    chrome: "#f8f7f2",
    toolbar: "#f8f7f2",
    toolbarForeground: "#23272c",
    toolbarBorder: "#d9d7d3",
    toolbarControl: "#fdfcf7",
    toolbarControlForeground: "#23272c",
    toolbarControlHover: "#edebe7",
    surface: "#fdfbf7",
    surfaceRaised: "#fdfbf7",
    surfaceOverlay: "#fefcf8",
    text: "#23272c",
    textMuted: "#4d5159",
    border: "#d6d4d0",
    input: "#88867f",
    focus: "#075a8e",
    accent: "#075a8e",
    accentForeground: "#fefcf8",
    secondary: "#eeede8",
    secondaryForeground: "#23272c",
    muted: "#eeede8",
    mutedForeground: "#4a4f56",
    placeholder: "#4d5159",
    secondaryLabel: "#4a4f56",
    iconMuted: "#51565d",
    error: "#b02b27",
    errorForeground: "#901e1c",
    errorSurface: "#fce5e2",
    warning: "#9a6418",
    warningForeground: "#6a440b",
    warningSurface: "#f8ecd3",
    update: "#075a8e",
    updateForeground: "#005182",
    updateSurface: "#dcecfa",
    accentSurface: "#e0e7ee",
    accentSurfaceForeground: "#1e2228",
    messageSurface: "#e3ebf1",
    messageForeground: "#23272c",
    messageAction: "#075a8e",
    messageActionForeground: "#fefcf8",
    messageActionHover: "#014b79",
    codeBackground: "#fdfbf7",
    codeForeground: "#23272c",
    searchMatchBackground: "#f6dd90",
    searchMatchForeground: "#1e2228",
    searchMatchActiveBackground: "#efb146",
    searchMatchActiveForeground: "#171b20",
    sidebar: "#f0eeea",
    sidebarForeground: "#23272c",
    sidebarMutedForeground: "#494d55",
    sidebarControlSurface: "#f8f7f2",
    sidebarRowHover: "#e8e6e2",
    sidebarRowActive: "#e1dfdb",
    sidebarRowSelected: "#d2dee9",
    sidebarBorder: "#d2d1cd",
    terminalBackground: "#fcfaf6",
    terminalForeground: "#23272c",
    terminalCursor: "#075a8e",
    terminalSelection: "#c5d7e7",
    terminalScrollbar: "#bfbeb9",
    terminalScrollbarHover: "#9a9894",
  },
  variants: {
    dark: {
      canvas: "#1b1e24",
      chrome: "#1b1e24",
      toolbar: "#1b1e24",
      toolbarForeground: "#dce0e5",
      toolbarBorder: "#34383e",
      toolbarControl: "#22252b",
      toolbarControlForeground: "#dce0e5",
      toolbarControlHover: "#2a2e34",
      surface: "#21252a",
      surfaceRaised: "#25292f",
      surfaceOverlay: "#25292f",
      text: "#dce0e5",
      textMuted: "#b1b6be",
      border: "#393d44",
      input: "#6d7279",
      focus: "#7bb9e5",
      accent: "#7bb9e5",
      accentForeground: "#13161c",
      secondary: "#272a30",
      secondaryForeground: "#dce0e5",
      muted: "#25292f",
      mutedForeground: "#b4b9c1",
      placeholder: "#b4b9c1",
      secondaryLabel: "#b4b9c1",
      iconMuted: "#adb1b9",
      error: "#f07f77",
      errorForeground: "#faa29f",
      errorSurface: "#442322",
      warning: "#e8c270",
      warningForeground: "#ecce83",
      warningSurface: "#3c2e14",
      update: "#7bb9e5",
      updateForeground: "#9ecef1",
      updateSurface: "#193043",
      accentSurface: "#283039",
      accentSurfaceForeground: "#e5e8ed",
      messageSurface: "#242f3b",
      messageForeground: "#e1e5ea",
      messageAction: "#7bb9e5",
      messageActionForeground: "#13161c",
      messageActionHover: "#94ccf3",
      codeBackground: "#1f2329",
      codeForeground: "#dce0e5",
      searchMatchBackground: "#6a5514",
      searchMatchForeground: "#f7f5ef",
      searchMatchActiveBackground: "#f0ba59",
      searchMatchActiveForeground: "#13161c",
      sidebar: "#15181e",
      sidebarForeground: "#d9dce2",
      sidebarMutedForeground: "#b1b6be",
      sidebarControlSurface: "#22252b",
      sidebarRowHover: "#1f2329",
      sidebarRowActive: "#272a30",
      sidebarRowSelected: "#28313b",
      sidebarBorder: "#2d3137",
      terminalBackground: "#171b20",
      terminalForeground: "#dce0e5",
      terminalCursor: "#9ecef1",
      terminalSelection: "#324457",
      terminalScrollbar: "#494d54",
      terminalScrollbarHover: "#656970",
    },
  },
  syntax: {
    light: {
      comment: {
        color: "#59676e",
        font_style: "italic",
      },
      string: {
        color: "#0c4829",
      },
      "string.escape": {
        color: "#794800",
      },
      "string.regex": {
        color: "#794800",
      },
      number: {
        color: "#794800",
      },
      boolean: {
        color: "#794800",
      },
      constant: {
        color: "#794800",
      },
      keyword: {
        color: "#533778",
      },
      "keyword.declaration": {
        color: "#533778",
      },
      "keyword.import": {
        color: "#533778",
      },
      operator: {
        color: "#494d54",
      },
      function: {
        color: "#0955a1",
      },
      type: {
        color: "#005960",
      },
      variable: {
        color: "#23272c",
      },
      "variable.parameter": {
        color: "#234155",
      },
      "variable.special": {
        color: "#533778",
        font_style: "italic",
      },
      property: {
        color: "#234155",
      },
      punctuation: {
        color: "#494d54",
      },
      tag: {
        color: "#8e244d",
      },
      attribute: {
        color: "#794800",
      },
      namespace: {
        color: "#005960",
      },
      title: {
        color: "#0955a1",
        font_weight: 700,
      },
      emphasis: {
        font_style: "italic",
      },
      "emphasis.strong": {
        font_weight: 700,
      },
      link_uri: {
        color: "#0955a1",
      },
      "text.literal": {
        color: "#0c4829",
      },
      "diff.plus": {
        color: "#0c4829",
      },
      "diff.minus": {
        color: "#8e244d",
      },
      foreground: {
        color: "#23272c",
      },
    },
    dark: {
      comment: {
        color: "#92a1a9",
        font_style: "italic",
      },
      string: {
        color: "#86ca8c",
      },
      "string.escape": {
        color: "#e6a960",
      },
      "string.regex": {
        color: "#e6a960",
      },
      number: {
        color: "#e6a960",
      },
      boolean: {
        color: "#e6a960",
      },
      constant: {
        color: "#e6a960",
      },
      keyword: {
        color: "#b2aaff",
      },
      "keyword.declaration": {
        color: "#b2aaff",
      },
      "keyword.import": {
        color: "#b2aaff",
      },
      operator: {
        color: "#b0b4bc",
      },
      function: {
        color: "#a6d4fb",
      },
      type: {
        color: "#5cc3cb",
      },
      variable: {
        color: "#dce0e5",
      },
      "variable.parameter": {
        color: "#c0d4e3",
      },
      "variable.special": {
        color: "#b2aaff",
        font_style: "italic",
      },
      property: {
        color: "#c0d4e3",
      },
      punctuation: {
        color: "#b0b4bc",
      },
      tag: {
        color: "#ffc0ba",
      },
      attribute: {
        color: "#e6a960",
      },
      namespace: {
        color: "#5cc3cb",
      },
      title: {
        color: "#a6d4fb",
        font_weight: 700,
      },
      emphasis: {
        font_style: "italic",
      },
      "emphasis.strong": {
        font_weight: 700,
      },
      link_uri: {
        color: "#a6d4fb",
      },
      "text.literal": {
        color: "#86ca8c",
      },
      "diff.plus": {
        color: "#86ca8c",
      },
      "diff.minus": {
        color: "#ffc0ba",
      },
      foreground: {
        color: "#dce0e5",
      },
    },
  },
  terminal: {
    light: [
      "#23272c",
      "#a12628",
      "#325916",
      "#785214",
      "#075a8e",
      "#763790",
      "#006262",
      "#606369",
      "#51555c",
      "#ba2b2e",
      "#3e7329",
      "#8f611e",
      "#166daf",
      "#8e49aa",
      "#00787d",
      "#45484d",
    ],
    dark: [
      "#494d54",
      "#f7857d",
      "#86ca8c",
      "#e8c270",
      "#73b1e6",
      "#c89bea",
      "#5cc3cb",
      "#ced1d6",
      "#82868e",
      "#ffaba5",
      "#a4e4ac",
      "#f6dd90",
      "#a6d4fb",
      "#e0befa",
      "#90e1e6",
      "#eff2f6",
    ],
  },
};
