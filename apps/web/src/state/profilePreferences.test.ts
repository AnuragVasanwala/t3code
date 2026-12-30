import { describe, expect, it } from "vite-plus/test";

import { switchProfilePreferences, type ProfilePreferences } from "./profilePreferences";

const empty: ProfilePreferences = { shown: null, saved: {}, baseline: null };

describe("switchProfilePreferences", () => {
  it("keeps each profile's own preferences", () => {
    const work = switchProfilePreferences(empty, { theme: "ocean" }, "work");
    expect(work.live).toEqual({ theme: "ocean" });

    const personal = switchProfilePreferences(work.state, { theme: "comfort" }, "personal");
    // A profile shown for the first time starts from what was on screen.
    expect(personal.live).toEqual({ theme: "comfort" });

    const back = switchProfilePreferences(personal.state, { theme: "monokai" }, "work");
    expect(back.live).toEqual({ theme: "comfort" });
    expect(switchProfilePreferences(back.state, back.live, "personal").live).toEqual({
      theme: "monokai",
    });
  });

  it("applies a change made for every profile to all of them, and only that change", () => {
    const state: ProfilePreferences = {
      shown: "work",
      saved: { personal: { theme: "monokai", contrast: "100" } },
      baseline: null,
    };
    const all = switchProfilePreferences(state, { theme: "ocean", contrast: "100" }, null);
    expect(all.live).toEqual({ theme: "ocean", contrast: "100" });

    const next = switchProfilePreferences(all.state, { theme: "ocean", contrast: "120" }, "work");
    expect(next.live).toEqual({ theme: "ocean", contrast: "120" });
    expect(switchProfilePreferences(next.state, next.live, "personal").live).toEqual({
      theme: "monokai",
      contrast: "120",
    });
  });
});
