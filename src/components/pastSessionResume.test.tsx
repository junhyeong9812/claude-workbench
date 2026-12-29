/**
 * 주점에서 고른 지난 세션이 띄우기 직전의 확인(`resumePast`)을 달고 열린다: 요청에서
 * `claude_open_or_attach`의 인자까지 넘어가고, 열리면 지워지고, 열지 못하면 남는다.
 * MainArea와 Claude 탭을 실제 dockview 위에 올리고, 터미널의 그리기만 가짜로 한다.
 */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";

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

import { MainArea } from "./MainArea";
import { SurfaceProvider } from "../state/surfaceContext";
import { useAppStore } from "../state/store";
import { surfaceDock } from "../state/surfaceRegistry";

const P = "/work/shop";
const PAST = "11111111-2222-3333-4444-555555555555";

let root: Root;
/** `claude_open_or_attach`에 넘어간 인자들. */
const opened = () => invoke.mock.calls.filter(([name]) => name === "claude_open_or_attach").map(([, args]) => args);
const tabs = () => surfaceDock("primary")!.panels.map((p) => p.params as { sessionUuid?: string; resumePast?: boolean });

beforeEach(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.stubGlobal("ResizeObserver", class {
    observe() {}
    unobserve() {}
    disconnect() {}
  });
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }));
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
  localStorage.clear();
  invoke.mockReset().mockImplementation(async (name: string, args: { uuid: string }) => {
    if (name === "claude_open_or_attach") return { id: 7, session_uuid: args.uuid, role: "driver", driver: "main", rev: 0 };
    if (name === "terminal_snapshot") return { data: "", last_seq: 0 };
    return null;
  });
  root = createRoot(document.body.appendChild(document.createElement("div")));
});
afterEach(() => {
  act(() => root.unmount());
  document.body.replaceChildren();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/** 주점에서 고른 뒤 작업 화면이 생긴다: 요청이 먼저 있고 dock이 나중에 온다. */
async function arrive(layout?: unknown, more: { spawnCwd?: string } = {}) {
  useAppStore.setState({
    projects: [{ path: P, name: "shop", project_types: [], tree_state: { expanded: [] }, layout }],
    activeProject: P,
    activeSurfaceId: "primary",
    projectModes: {},
    sessionResumeRequest: { primary: null, secondary: null },
  });
  useAppStore.getState().requestSessionResume({ uuid: PAST, project: P, title: "지난 세션", resumePast: true, ...more });
  await act(async () =>
    root.render(
      <SurfaceProvider surfaceId="primary" project={P}>
        <MainArea />
      </SurfaceProvider>,
    ),
  );
  await act(async () => void (await new Promise((r) => setTimeout(r, 50))));
}

it("고른 세션은 확인을 달고 시작한 폴더에서 열리고, 열린 뒤에는 표시가 지워진다", async () => {
  await arrive();
  expect(opened()).toMatchObject([{ uuid: PAST, project: P, cwd: P, adopt: false, resumePast: true }]);
  expect(tabs()).toMatchObject([{ sessionUuid: PAST }]);
  expect(tabs()[0].resumePast).toBeUndefined();
});

it("열지 못하면 까닭을 보이고, 다음에 열 때도 확인하도록 표시가 남는다", async () => {
  const answer = invoke.getMockImplementation()!;
  invoke.mockImplementation((name, args) => (name === "claude_open_or_attach" ? Promise.reject({ message: "다른 곳에 열려 있습니다" }) : answer(name, args)));
  await arrive();
  expect(document.querySelector(".xterm-rows")!.textContent).toContain("다른 곳에 열려 있습니다");
  expect(tabs()).toMatchObject([{ resumePast: true }]);
});

it("그 세션의 탭이 남아 있으면 되살아나 열릴 때부터 확인하고, 탭을 더 만들지 않는다", async () => {
  await arrive();
  const layout = surfaceDock("primary")!.toJSON();
  act(() => root.unmount());
  invoke.mockClear();
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await arrive(layout);
  expect(opened()).toMatchObject([{ uuid: PAST, resumePast: true }]);
  expect(tabs()).toHaveLength(1);
  expect(tabs()[0].resumePast).toBeUndefined();
});

it("다른 폴더에서 시작한 세션은 그 폴더에서 열리고, 앱을 다시 켜도 그렇다", async () => {
  await arrive(undefined, { spawnCwd: "/work/map" });
  expect(opened()).toMatchObject([{ uuid: PAST, project: P, cwd: "/work/map" }]);
  expect(surfaceDock("primary")!.toJSON().panels).toMatchObject({ [surfaceDock("primary")!.panels[0].id]: { params: { spawnCwd: "/work/map" } } });
});
