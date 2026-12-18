/**
 * A session already open in the dev layer's dock (DevView — the dev session) is
 * this window's session: "이어서" for its uuid (the review tab's "이어서 열기", the
 * archive's) brings the dev layer forward on that tab instead of opening a second
 * tab of the same uuid in the integrated dock (two `claude --resume` on one
 * transcript), and a focus request for it lands on its terminal. Mounted for real:
 * MainArea and DevView over real dockviews, as the app keeps them.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { act, useEffect, useRef } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { DockviewApi, IDockviewPanelProps } from "dockview-react";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => {}), emit: vi.fn(async () => {}) }));
vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: () => ({
    label: "main",
    listen: vi.fn(async () => () => {}),
    onCloseRequested: vi.fn(async () => () => {}),
    onFocusChanged: vi.fn(async () => () => {}),
    isFocused: vi.fn(async () => false),
  }),
  getAllWindows: vi.fn(async () => []),
  cursorPosition: vi.fn(async () => ({ x: 0, y: 0 })),
}));
vi.mock("@tauri-apps/api/webviewWindow", () => ({ WebviewWindow: class {} }));
// A Claude tab: like the real one it takes focus when it becomes active (and only then).
vi.mock("./ClaudeTermPanel", () => ({
  ClaudeTermPanel: function ClaudeTermPanel({ api }: IDockviewPanelProps) {
    const ref = useRef<HTMLTextAreaElement>(null);
    useEffect(() => {
      const d = api.onDidActiveChange(() => {
        if (api.isActive) ref.current?.focus();
      });
      return () => d.dispose();
    }, [api]);
    return <textarea className="stub-claude" data-panel={api.id} ref={ref} />;
  },
}));

import { MainArea } from "./MainArea";
import { DevView } from "./DevView";
import { SurfaceProvider } from "../state/surfaceContext";
import { useAppStore } from "../state/store";
import { surfaceDock } from "../state/surfaceRegistry";
import { resolveLayerMode } from "../state/layerRouting";

beforeAll(() => {
  (globalThis as unknown as { ResizeObserver?: unknown }).ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

const P = "/p";
const DEV = "11111111-2222-3333-4444-555555555555";
const OTHER = "99999999-8888-7777-6666-555555555555";

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  invoke.mockReset();
  invoke.mockImplementation(async () => null);
  localStorage.clear();
  useAppStore.setState({
    projects: [{ path: P, name: "p", project_types: [], tree_state: { expanded: [] } }],
    activeProject: P,
    activeSurfaceId: "primary",
    projectModes: { [P]: "dev" },
    devUuids: { [P]: DEV },
    sessionResumeRequest: { primary: null, secondary: null },
    focusSessionRequest: null,
  });
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const settle = () =>
  act(async () => {
    for (let i = 0; i < 5; i++) await Promise.resolve();
    for (let i = 0; i < 3; i++) await new Promise((r) => requestAnimationFrame(() => r(null)));
  });

/** The integrated layer and the dev layer (mounted: the project is in dev mode), then
 * back to integrated — the dev layer stays mounted behind it, as in the app. */
async function mountLayers() {
  await act(async () =>
    root.render(
      <>
        <SurfaceProvider surfaceId="primary" project={P}>
          <MainArea />
        </SurfaceProvider>
        <DevView project={P} />
      </>,
    ),
  );
  await settle();
  await act(async () => useAppStore.getState().setProjectMode(P, "integrated"));
  await settle();
}
const mode = () => resolveLayerMode(useAppStore.getState().projectModes, P);

const sessionPanels = (api: DockviewApi | null, uuid: string) =>
  (api?.panels ?? []).filter((p) => {
    const prm = p.params as { sessionUuid?: string; loadSessionId?: string } | undefined;
    return prm?.sessionUuid === uuid || prm?.loadSessionId === uuid;
  });
const devTabs = () => [...host.querySelectorAll(".dev-session-dock .stub-claude")];

describe("resuming a session that is open in the dev layer", () => {
  it("does not open a second tab of it in the integrated dock — the dev layer comes forward on it", async () => {
    await mountLayers();
    expect(devTabs()).toHaveLength(1);
    await act(async () =>
      useAppStore.getState().requestSessionResume({ uuid: DEV, project: P, title: "개발 세션" }, "primary"),
    );
    await settle();
    expect(sessionPanels(surfaceDock("primary"), DEV)).toHaveLength(0);
    expect(devTabs()).toHaveLength(1);
    expect(mode()).toBe("dev");
    expect(useAppStore.getState().sessionResumeRequest.primary).toBeNull();
  });

  it("a session not open anywhere still opens in the integrated dock (unchanged)", async () => {
    await mountLayers();
    await act(async () =>
      useAppStore.getState().requestSessionResume({ uuid: OTHER, project: P, title: "s" }, "primary"),
    );
    await settle();
    expect(sessionPanels(surfaceDock("primary"), OTHER)).toHaveLength(1);
    expect(mode()).toBe("integrated");
  });
});

describe("a focus request for the dev session", () => {
  it("brings the dev layer forward and focuses its terminal", async () => {
    await mountLayers();
    document.body.focus();
    await act(async () => useAppStore.getState().requestFocusSession(DEV));
    await settle();
    expect(mode()).toBe("dev");
    expect(document.activeElement).toBe(devTabs()[0]);
  });

  it("a session that also has a tab in the integrated dock (an older duplicate) is the integrated layer's — one consumer", async () => {
    await mountLayers();
    await act(async () => {
      surfaceDock("primary")!.addPanel({
        id: "claude-dup",
        component: "claudeterm",
        params: { kind: "claudeterm", loadSessionId: DEV, project: P },
      });
    });
    await act(async () => useAppStore.getState().setProjectMode(P, "dev"));
    document.body.focus();
    await act(async () => useAppStore.getState().requestFocusSession(DEV));
    await settle();
    expect(mode()).toBe("integrated");
    // the dev layer (now behind) did not take the focus into its copy
    expect(host.querySelector(".dev-session-dock")!.contains(document.activeElement)).toBe(false);
  });
});
