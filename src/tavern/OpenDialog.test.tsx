import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useAppStore } from "../state/store";
import { OpenDialog } from "./OpenDialog";
import type { OpenCheck } from "./openPast";
import type { PastListing, PastRow } from "./openSession";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => {}), emit: vi.fn(async () => {}) }));
vi.mock("@tauri-apps/api/window", () => ({ getCurrentWindow: () => ({ label: "main" }) }));

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const SHOP = "/work/shop";
const MAP = "/work/map";
const row = (uuid: string, more: Partial<PastRow> = {}): PastRow => ({ uuid, title: `${uuid}의 일`, cwd: SHOP, modified: 1_798_000_000, blocked: null, open_in_app: null, ...more });
const listing = (sessions: PastRow[], no_start: PastListing["no_start"] = null): PastListing => ({ sessions, no_start });

let root: Root;
/** 명령마다의 답. */
let answers: { list: (repo: string) => Promise<PastListing>; check: () => Promise<OpenCheck> };

beforeEach(() => {
  localStorage.clear();
  answers = { list: async () => listing([row("가")]), check: async () => ({ kind: "free" }) };
  invoke.mockReset().mockImplementation(async (name: string, args: { repo: string }) => {
    if (name === "claude_past_sessions") return answers.list(args.repo);
    if (name === "claude_check_past") return answers.check();
    return name === "detect_project_types" ? [] : null;
  });
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  useAppStore.setState({
    projects: [],
    activeProject: null,
    projectModes: { [SHOP]: "dev" },
    devUuids: {},
    mode: "tavern",
    sessionResumeRequest: { primary: null, secondary: null },
    claudeOpenRequest: { primary: null, secondary: null },
  });
  root = createRoot(document.body.appendChild(document.createElement("div")));
});
afterEach(() => {
  act(() => root.unmount());
  document.body.replaceChildren();
});

const show = (props: { fixed?: string; places?: string[] } = { fixed: SHOP }) =>
  act(async () => root.render(<OpenDialog places={[SHOP, MAP]} cloak="red" pressedX={0} from={null} onClose={() => {}} {...props} />));
const text = () => document.querySelector("dialog")!.textContent!;
const rows = () => [...document.querySelectorAll<HTMLButtonElement>("dialog li button")];
const startNew = () => [...document.querySelectorAll<HTMLButtonElement>("dialog button")].find((b) => b.textContent === "새로 열기")!;
/** 누르고, 이어지는 물음과 답이 모두 끝날 때까지 기다린다. */
const press = (...buttons: HTMLElement[]) =>
  act(async () => {
    buttons.forEach((b) => b.click());
    await new Promise((r) => setTimeout(r));
  });
/** 꺼져 있지만 초점은 받는다. */
const off = (b: HTMLButtonElement) => !b.disabled && b.getAttribute("aria-disabled") === "true";
const asked = () => useAppStore.getState().sessionResumeRequest.primary;
const mode = () => useAppStore.getState().mode;

it("막힌 세션은 누를 수 없고 까닭이 보이며, 앱이 열어 둔 세션은 그 탭으로 간다", async () => {
  answers.list = async () => listing([row("가", { blocked: "undecidable" }), row("나", { blocked: "open_elsewhere", open_in_app: MAP })]);
  answers.check = async () => ({ kind: "open_in_app", project: MAP });
  await show();
  const [blocked, inApp] = rows();
  expect(off(blocked)).toBe(true);
  expect(blocked.textContent).toContain("열려 있는지 알 수 없어 막았습니다");
  await press(blocked);
  expect([asked(), mode(), document.querySelector("[role=status]")!.textContent]).toEqual([null, "tavern", ""]);
  expect(invoke.mock.calls.filter(([name]) => name === "claude_check_past")).toEqual([]);

  expect([off(inApp), inApp.textContent?.includes("열려 있는 탭으로 가기")]).toEqual([false, true]);
  await press(inApp);
  expect(asked()).toMatchObject({ uuid: "나", project: MAP });
  expect([useAppStore.getState().activeProject, mode()]).toEqual([MAP, "workspace"]);
});

it("이어서 열면 시작한 폴더의 통합 작업 화면으로 가고, 두 번 눌러도 한 번만 연다", async () => {
  await show({ fixed: MAP });
  const [one] = rows();
  await press(one, one);
  expect(invoke.mock.calls.filter(([name]) => name === "claude_check_past")).toEqual([["claude_check_past", { uuid: "가", cwd: SHOP }]]);
  expect(asked()).toMatchObject({ uuid: "가", project: SHOP, title: "가의 일", resumePast: true, nonce: 1 });
  const { activeProject, projectModes } = useAppStore.getState();
  expect([activeProject, projectModes, mode()]).toEqual([SHOP, {}, "workspace"]);
});

it("여는 순간에 막히면 주점에 남아 까닭을 보인다", async () => {
  await show();
  answers.check = async () => ({ kind: "blocked", reason: "open_elsewhere" });
  await press(rows()[0]);
  expect(text()).toContain("열지 않았습니다. 다른 곳에 열려 있습니다.");
  expect([asked(), mode()]).toEqual([null, "tavern"]);
});

it("확인하는 사이에 창을 닫으면 열지 않는다", async () => {
  let answer!: (check: OpenCheck) => void;
  answers.check = () => new Promise((r) => (answer = r));
  await show();
  await press(rows()[0]);
  act(() => root.render(null));
  await act(async () => answer({ kind: "free" }));
  expect([asked(), mode()]).toEqual([null, "tavern"]);
});

it("이 세션의 탭이 다른 프로젝트에 남아 있으면 그 프로젝트로 간다", async () => {
  const layout = { panels: { t: { id: "t", params: { project: MAP, spawnCwd: SHOP, loadSessionId: "가" } } } };
  useAppStore.setState({ projects: [{ path: MAP, name: "map", project_types: [], tree_state: { expanded: [] }, layout }] });
  await show();
  await press(rows()[0]);
  expect([useAppStore.getState().activeProject, asked()?.uuid]).toEqual([MAP, "가"]);
});

it("새로 열기는 그 프로젝트에서 열고, 코드가 없는 저장소에서는 까닭을 적고 끈다", async () => {
  answers.list = async (repo) => listing([], repo === MAP ? "bare" : null);
  await show({ fixed: MAP });
  expect([off(startNew()), text().includes("코드가 없는 git 저장소")]).toEqual([true, true]);
  act(() => root.render(null));
  await show();
  await press(startNew());
  expect(useAppStore.getState().claudeOpenRequest.primary).toMatchObject({ project: SHOP });
  expect([useAppStore.getState().activeProject, mode()]).toEqual([SHOP, "workspace"]);
});

it("늦게 온 앞 프로젝트의 답이 지금 고른 프로젝트의 목록을 덮지 않는다", async () => {
  const waiting: Record<string, (l: PastListing) => void> = {};
  answers.list = (repo) => new Promise((r) => (waiting[repo] = r));
  await show({ fixed: undefined });
  const select = document.querySelector<HTMLSelectElement>("dialog select")!;
  await act(async () => {
    select.value = MAP;
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await act(async () => waiting[MAP](listing([row("지도")])));
  await act(async () => waiting[SHOP](listing([row("가게")])));
  expect(rows().map((r) => r.querySelector("span")!.textContent)).toEqual(["지도의 일"]);
});

it("읽지 못하면 빈 목록이 아니라 읽지 못했다고 알리고, 다시 읽을 수 있다", async () => {
  answers.list = () => Promise.reject({ message: "권한 없음" });
  await show();
  expect([text().includes("읽지 못했습니다"), text().includes("권한 없음"), text().includes("지난 세션이 없습니다")]).toEqual([true, true, false]);
  answers.list = async () => listing([row("가")]);
  await press([...document.querySelectorAll<HTMLElement>("dialog button")].find((b) => b.textContent === "다시 읽기")!);
  expect([rows().length, text().includes("읽지 못했습니다")]).toEqual([1, false]);
});

it("그 프로젝트의 개발 세션이면 개발 화면으로 가고, 통합 화면에 탭을 만들지 않는다", async () => {
  useAppStore.setState({ devUuids: { [SHOP]: "가" }, projectModes: {} });
  await show();
  await press(rows()[0]);
  const { activeProject, projectModes } = useAppStore.getState();
  expect([asked(), activeProject, projectModes[SHOP], mode()]).toEqual([null, SHOP, "dev", "workspace"]);
});

it("시작한 폴더가 탭의 프로젝트와 다르면 그 폴더도 넘긴다", async () => {
  await show();
  await press(rows()[0]);
  expect(asked()).not.toHaveProperty("spawnCwd");

  act(() => root.render(null));
  answers.list = async () => listing([row("나", { open_in_app: MAP })]);
  answers.check = async () => ({ kind: "open_in_app", project: MAP });
  await show();
  await press(rows()[0]);
  expect(asked()).toMatchObject({ uuid: "나", project: MAP, spawnCwd: SHOP });
});

it("다른 곳에 열린 세션을 적은 뒤에 그 프로젝트로 간다", async () => {
  for (const go of [() => startNew(), () => rows()[0]]) {
    const activeThen: unknown[] = [];
    useAppStore.setState({ activeProject: null });
    const answer = invoke.getMockImplementation()!;
    invoke.mockImplementation(async (name, args) => {
      if (name !== "claude_note_open_elsewhere") return answer(name, args);
      await new Promise((r) => setTimeout(r));
      activeThen.push(useAppStore.getState().activeProject);
    });
    await show();
    await press(go());
    await press();
    expect([activeThen, useAppStore.getState().activeProject]).toEqual([[null], SHOP]);
    act(() => root.render(null));
  }
});

it.each(["claude_note_open_elsewhere", "detect_project_types"])("새로 열기도 이어서 열기도 %s의 답을 기다리는 사이에 창을 닫으면 열지 않는다", async (slow) => {
  for (const go of [() => startNew(), () => rows()[0]]) {
    useAppStore.setState({ projects: [] });
    let answer!: (got: unknown) => void;
    const others = invoke.getMockImplementation()!;
    invoke.mockImplementation((name, args) => (name === slow ? new Promise((r) => (answer = r)) : others(name, args)));
    await show();
    await press(go());
    act(() => root.render(null));
    await act(async () => answer([]));
    // 닫힌 뒤에 새로 시작하는 일이 없다
    if (slow === "claude_note_open_elsewhere") expect(useAppStore.getState().projects).toEqual([]);
    expect([asked(), useAppStore.getState().claudeOpenRequest.primary, mode()]).toEqual([null, null, "tavern"]);
  }
});

it("누른 것이 꺼지거나 사라져도 초점은 창 안에 남는다", async () => {
  const focused = () => document.activeElement!;
  await show();
  // 막혀서 꺼진 줄
  answers.check = async () => ({ kind: "blocked", reason: "open_elsewhere" });
  answers.list = async () => listing([row("가", { blocked: "open_elsewhere" })]);
  await press(rows()[0]);
  expect([off(rows()[0]), focused()]).toEqual([true, rows()[0]]);
  act(() => root.render(null));

  // 다시 읽은 목록에서 빠진 줄
  answers.list = async () => listing([row("가")]);
  await show();
  answers.list = async () => listing([]);
  await press(rows()[0]);
  expect([rows().length, focused().className]).toEqual([0, "tavern-look-list"]);
  act(() => root.render(null));

  // 꺼진 "새로 열기"
  await show();
  const answer = invoke.getMockImplementation()!;
  invoke.mockImplementation((name, args) => (name === "claude_note_open_elsewhere" ? Promise.reject({ message: "멈춤" }) : answer(name, args)));
  answers.list = async () => listing([], "folder_gone");
  await press(startNew());
  expect([off(startNew()), focused(), text().includes("멈춤")]).toEqual([true, startNew(), true]);
  act(() => root.render(null));

  // 성공해서 사라진 "다시 읽기"
  answers.list = () => Promise.reject({ message: "권한 없음" });
  await show();
  answers.list = async () => listing([row("가")]);
  await press([...document.querySelectorAll<HTMLElement>("dialog button")].find((b) => b.textContent === "다시 읽기")!);
  expect([rows().length, focused().className]).toEqual([1, "tavern-look-list"]);
});
