/**
 * A restored layout or a transferred panel reopens by component name — the
 * review kind must be registered, or dockview's fromJSON / addPanel cannot
 * build it (spec §2 cross-cutting contract: a new panel kind meets layout
 * restore and window transfer).
 */
import { describe, expect, it, vi } from "vitest";

// The terminal panels load xterm, which needs a canvas jsdom lacks — irrelevant here.
vi.mock("./TerminalPanel", () => ({ TerminalPanel: () => null }));
vi.mock("./ClaudeTermPanel", () => ({ ClaudeTermPanel: () => null }));
import { components } from "./panelRegistry";
import { ReviewPanel } from "./diff/ReviewPanel";
import { DiffPanel } from "./DiffPanel";
import { REVIEW_KIND } from "../state/reviewScope";

describe("panel registry — the review tab is a known component", () => {
  it("the review kind is built by ReviewPanel, the old diff kind still by DiffPanel", () => {
    const reg = components as Record<string, unknown>;
    expect(REVIEW_KIND).toBe("review");
    expect(reg[REVIEW_KIND]).toBe(ReviewPanel);
    expect(reg.diff).toBe(DiffPanel);
  });
});

describe("panel registry — the viewer tab is a known component (T06)", () => {
  it("the viewer kind is built by ViewerPanel", async () => {
    const { ViewerPanel } = await import("./ViewerPanel");
    const { VIEWER_KIND } = await import("../state/viewerPanels");
    expect(VIEWER_KIND).toBe("viewer");
    expect((components as Record<string, unknown>)[VIEWER_KIND]).toBe(ViewerPanel);
  });
});
