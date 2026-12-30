import "./iconColors.css";

import { readEnhancedColors, subscribeToEnhancedColors } from "../state/localIcons";

/** Turns the icon colors on for the whole window, from its first paint. */
function applyIconColors() {
  document.documentElement.toggleAttribute("data-enhanced-colors", readEnhancedColors());
}

applyIconColors();
subscribeToEnhancedColors(applyIconColors);
