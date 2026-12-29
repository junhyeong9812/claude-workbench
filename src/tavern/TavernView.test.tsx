import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { RunningSession } from "../state/runningSessions";
import { boxOf } from "./cast/stage";
import { createGuests } from "./guests";
import { TABLES, tableSet, toScreen, VIEW } from "./layout";
import type { Cast } from "./tavern";
import { TavernView } from "./TavernView";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
/** 화면이 주점에 넘긴 이들. jsdom에는 WebGL이 없어 그리는 일만 가짜로 한다. */
let cast: Cast;
vi.mock("./tavern", () => ({
  startTavern: (_canvas: unknown, _now: unknown, given: Cast) => {
    cast = given;
    return { setSeats() {}, dispose() {} };
  },
}));

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const session = (id: string, description: string): RunningSession => ({
  pid: 1, session_id: id, name: id, status: "idle", last_prompt: null, cwd: "/work/shop", repo: "/work/shop", remote: false,
  subagents: [{ agent_id: `${id}-1`, agent_type: "general-purpose", description, state: "finished", active_at: 0 }],
});
const SESSIONS = [session("하루", "화면 구현"), session("소담", "문서 정리")];

let root: Root;
/** 아무 일도 하지 않는 그림 도구. */
const pen = new Proxy({}, { get: () => () => {} }) as never;
const draw = () => cast.draw(pen, pen, 0, { x: 0, y: 0, scale: 1, seen: VIEW });
const ledger = () => document.querySelector("dialog")?.textContent;

beforeEach(async () => {
  invoke.mockReset().mockResolvedValue(SESSIONS);
  vi.stubGlobal("matchMedia", () => ({ matches: true }));
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () => root.render(<TavernView />));
  draw();
});
afterEach(() => {
  act(() => root.unmount());
  document.body.replaceChildren();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/** 같은 목록이면 같은 자리에 앉는다. */
const seats = () => {
  const guests = createGuests();
  guests.catchUp(SESSIONS);
  return guests.list().map((g) => {
    const { x, y, w, h } = boxOf(g);
    return { id: g.id, x: x + w / 2, y: y + h / 2 };
  });
};
const press = (el: Element, { x, y }: { x: number; y: number }) => act(() => void el.dispatchEvent(new MouseEvent("click", { bubbles: true, clientX: x, clientY: y })));
const close = () => act(() => document.querySelector<HTMLElement>("dialog button")!.click());

it("모험가를 누르면 그 세션의 수첩이 열린다", () => {
  const canvas = document.querySelector("canvas")!;
  press(canvas, { x: 1, y: 1 });
  expect(ledger()).toBeUndefined();
  const jobs = Object.fromEntries(
    seats().map((seat) => {
      press(canvas, seat);
      const text = ledger()!;
      close();
      return [seat.id, SESSIONS.flatMap((s) => s.subagents.map((a) => a.description)).filter((d) => text.includes(d))];
    }),
  );
  expect(jobs).toEqual({ 하루: ["화면 구현"], 소담: ["문서 정리"] });
});

it("이름표를 누르면 밑에 모험가가 있어도 겉모습 고르기만 열린다", () => {
  press(document.querySelector(".tavern-plate:not([hidden])")!, seats()[0]);
  expect([...document.querySelectorAll("dialog h2")].map((h) => h.textContent)).toEqual(["겉모습 고르기"]);
});

it("세션이 끝나 떠나는 모험가는 눌러도 열리지 않는다", async () => {
  vi.useFakeTimers();
  try {
    // 화면을 다시 열어 조회의 시계도 가짜로 한다
    act(() => root.unmount());
    root = createRoot(document.body.appendChild(document.createElement("div")));
    await act(async () => root.render(<TavernView />));
    const [gone, stays] = seats();
    invoke.mockResolvedValue(SESSIONS.filter((s) => s.session_id !== gone.id));
    await act(async () => void (await vi.advanceTimersByTimeAsync(4500)));
    draw();
    const canvas = document.querySelector("canvas")!;
    press(canvas, gone);
    expect(ledger()).toBeUndefined();
    press(canvas, stays);
    expect(ledger()).toContain(stays.id);
  } finally {
    vi.useRealTimers();
  }
});

/** 테이블의 의자 가운데 아무도 앉지 않은 것의 자리. */
const emptyChairs = (table: number) => {
  const guests = createGuests();
  guests.catchUp(SESSIONS);
  const taken = guests.list().map((g) => g.at);
  return tableSet(TABLES[table], 4).seats.filter((s) => !taken.some((t) => t.a === s.a && t.b === s.b)).map(({ a, b, h }) => toScreen(a, b, h));
};
/** 지난 세션이 없는 PC. */
const noPast = () => invoke.mockImplementation(async (name: string) => (name === "claude_past_sessions" ? { sessions: [], no_start: null } : SESSIONS));

it("빈 의자를 누르면 그 테이블의 프로젝트에서 세션을 여는 창이 열리고, 테이블이 비었으면 창에서 고른다", async () => {
  noPast();
  const canvas = document.querySelector("canvas")!;
  const [mine, nobodys] = [emptyChairs(0), emptyChairs(1)];
  expect([mine.length, nobodys.length]).toEqual([2, 4]);
  for (const chair of mine) {
    await act(async () => press(canvas, chair));
    expect([ledger()?.includes("세션 열기"), ledger()?.includes("shop"), options()]).toEqual([true, true, []]);
    close();
  }
  await act(async () => press(canvas, nobodys[0]));
  expect(options()).toEqual(["shop"]);
});

it("세션 열기 단추로도 같은 창이 열린다", async () => {
  noPast();
  await act(async () => document.querySelector<HTMLElement>(".tavern-open-button")!.click());
  expect([...document.querySelectorAll("dialog h2")].map((h) => h.textContent)).toEqual(["세션 열기"]);
  expect(options()).toEqual(["shop"]);
});

/** 테이블 넷과 카운터를 쓰는 여섯 프로젝트. 뒤의 둘이 카운터다. */
const CROWD = ["하나", "둘", "셋", "넷", "다섯", "여섯"].map((name) => ({ ...session(name, "할 일"), cwd: `/work/${name}`, repo: `/work/${name}` }));
const plates = () => [...document.querySelectorAll<HTMLElement>(".tavern-plate")];
const options = () => [...document.querySelectorAll("dialog option")].map((o) => o.textContent);
/** 조회의 시계를 가짜로 한 채 `sessions`로 화면을 다시 연다. */
const reopen = async (sessions: RunningSession[]) => {
  act(() => root.unmount());
  invoke.mockResolvedValue(sessions);
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () => root.render(<TavernView />));
  await act(async () => void (await vi.advanceTimersByTimeAsync(4500)));
  draw();
};
/** `sessions`만 남기고 나머지가 걸어 나갈 때까지 둔다. 이름표는 다음에 그릴 때 바뀐다. */
const leaveOnly = async (sessions: RunningSession[]) => {
  invoke.mockResolvedValue(sessions);
  await act(async () => void (await vi.advanceTimersByTimeAsync(4500)));
  for (let i = 0; i < 6000; i++) cast.update(1 / 60);
  await act(async () => void (await vi.advanceTimersByTimeAsync(2500)));
};

it("카운터의 창을 연 채 프로젝트가 떠나면 선택지에서도 빠진다", async () => {
  vi.useFakeTimers();
  try {
    await reopen(CROWD);
    act(() => plates()[4].click());
    expect(options()).toEqual(["다섯", "여섯"]);
    await leaveOnly(CROWD.slice(0, 5));
    expect(options()).toEqual(["다섯"]);
  } finally {
    vi.useRealTimers();
  }
});

it("카운터가 막 빈 순간에 이름표를 눌러도 누른 프로젝트의 창이 열린다", async () => {
  vi.useFakeTimers();
  try {
    await reopen(CROWD);
    await leaveOnly(CROWD.slice(0, 4));
    expect(plates()[4].hidden).toBe(false);
    act(() => plates()[4].click());
    expect(options()).toEqual(["다섯"]);
  } finally {
    vi.useRealTimers();
  }
});

it("창을 닫을 때 이름표가 하나도 없으면 초점이 주점에 있다", () => {
  act(() => plates().find((p) => !p.hidden)!.click());
  for (const plate of plates()) plate.hidden = true;
  close();
  expect(document.activeElement).toBe(document.querySelector(".tavern-view"));
});

it("그림을 누르지 않아도 세션 목록에서 수첩을 열 수 있고, 연 곳이 사라져도 초점을 잃지 않는다", async () => {
  const button = [...document.querySelectorAll<HTMLElement>(".tavern-list button")].find((b) => b.textContent!.includes("소담"))!;
  act(() => button.click());
  expect(ledger()).toContain("문서 정리");
  button.remove();
  close();
  expect(document.activeElement).toBe(document.querySelector(".tavern-plate:not([hidden])"));
});

it("조회가 실패하면 열린 수첩도 읽지 못했다고 알린다", async () => {
  vi.useFakeTimers();
  try {
    await reopen(SESSIONS);
    act(() => document.querySelector<HTMLElement>(".tavern-list button")!.click());
    expect(ledger()).not.toContain("읽지 못했습니다");
    invoke.mockRejectedValue("Permission denied");
    await act(async () => void (await vi.advanceTimersByTimeAsync(2500)));
    expect(ledger()).toContain("읽지 못했습니다");
  } finally {
    vi.useRealTimers();
  }
});

it("수첩의 색은 의자가 없거나 떠난 모험가의 것도 그 프로젝트의 색이다", async () => {
  vi.useFakeTimers();
  try {
    const nine = Array.from({ length: 9 }, (_, i) => session(`세션${i}`, "할 일"));
    await reopen(nine);
    const color = () => document.querySelector<HTMLElement>("dialog header i")!.style.background;
    const ledgers = [...document.querySelectorAll<HTMLElement>(".tavern-list button")].map((b) => {
      act(() => b.click());
      const seen = color();
      close();
      return seen;
    });
    expect(ledgers).toHaveLength(9);
    expect(new Set(ledgers).size).toBe(1);
    act(() => document.querySelector<HTMLElement>(".tavern-list button")!.click());
    await leaveOnly([]);
    expect(ledger()).toContain("세션이 끝났습니다");
    expect(color()).toBe(ledgers[0]);
  } finally {
    vi.useRealTimers();
  }
});

it("장면을 다시 짓느라 오래 멈춰도 화면이 가려졌던 것으로 치지 않는다", () => {
  const clock = vi.spyOn(performance, "now");
  const reads = () => invoke.mock.calls.length;
  const from = performance.now();
  const before = reads();
  clock.mockReturnValue(from + 5000);
  cast.rebuilt();
  draw();
  expect(reads()).toBe(before);
  // 견줄 것: 다시 지은 것이 아니면 가려졌던 것이라 바로 다시 읽는다
  clock.mockReturnValue(from + 10000);
  draw();
  expect(reads()).toBe(before + 1);
});
