import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RunningSession, Subagent } from "../state/runningSessions";
import { LedgerDialog } from "./LedgerDialog";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const NOON = Date.UTC(2026, 11, 28, 3);
const MINUTE = 60_000;

/** `ago`분 전에 마지막으로 움직인 서브에이전트. */
const agent = (id: string, description: string, state: Subagent["state"], ago = 0): Subagent => ({
  agent_id: id,
  agent_type: "general-purpose",
  description,
  state,
  active_at: NOON - ago * MINUTE,
});
const session = (id: string, subagents: Subagent[], more: Partial<RunningSession> = {}): RunningSession => ({
  pid: 1,
  session_id: id,
  name: id,
  status: "idle",
  last_prompt: null,
  cwd: "/work/shop",
  repo: "/work/shop",
  remote: false,
  subagents,
  ...more,
});

describe("의뢰 수첩", () => {
  let root: Root;
  /** 지금까지 보인 일. 화면에서 줄을 찾는 데 쓴다. */
  let jobs: Set<string>;

  /** 수첩을 열거나, 열린 수첩에 새로 읽은 목록을 넘긴다. */
  const show = (sessions: RunningSession[], owner = sessions[0].session_id, failed: string | null = null) => {
    for (const s of sessions) for (const a of s.subagents) jobs.add(a.description);
    act(() => root.render(<LedgerDialog sessions={sessions} owner={owner} failed={failed} onClose={() => {}} />));
  };
  /** 화면의 줄을 위에서부터. 줄은 맡은 일이 적힌, 누를 수 있는 것이다. */
  const rows = () =>
    [...document.querySelectorAll<HTMLElement>("button, summary, [role=button]")].flatMap((el) => {
      const text = el.textContent!;
      const job = [...jobs].find((j) => text.includes(j));
      return job === undefined ? [] : [{ el, job, states: ["하는 중", "끝남", "중단됨"].filter((s) => text.includes(s)) }];
    });
  const listed = () => rows().map((r) => r.job);

  beforeEach(() => {
    jobs = new Set();
    invoke.mockReset().mockReturnValue(new Promise(() => {}));
    // jsdom에 없는 것: 창을 여는 일, 매체 조회, 그림판, 스크롤
    vi.stubGlobal("matchMedia", () => ({ matches: true }));
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
    HTMLDialogElement.prototype.showModal = function () {
      this.open = true;
    };
    Element.prototype.scrollIntoView = () => {};
    root = createRoot(document.body.appendChild(document.createElement("div")));
  });
  afterEach(() => {
    act(() => root.unmount());
    document.body.replaceChildren();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("수첩에는 그 세션이 맡긴 일만 나온다(서브에이전트가 다시 맡긴 일 포함)", () => {
    // 같은 프로젝트의 두 세션. 다시 맡긴 일도 core가 그 세션의 `subagents`에 함께 넣는다
    const mine = session("mine", [agent("m1", "화면 구현", "running"), agent("m2", "호출처 찾기", "finished", 1), agent("m3", "다시 맡긴 조사", "stopped", 2)]);
    const other = session("other", [agent("o1", "문서 정리", "running"), agent("o2", "배포 점검", "finished", 1)]);
    show([other, mine], "mine");
    expect(listed().sort()).toEqual(["다시 맡긴 조사", "호출처 찾기", "화면 구현"]);
    // 다른 모험가를 누르면 그의 것으로 바뀐다
    show([other, mine], "other");
    expect(listed().sort()).toEqual(["문서 정리", "배포 점검"]);
  });

  it("하는 중인 일이 맨 위에 오고 나머지는 최근 순이다", () => {
    // 도는 일은 명령이 끝나기를 기다리느라 오래 조용할 수 있다
    show([
      session("s", [
        agent("a", "셋째 일", "stopped", 20),
        agent("b", "오래 조용한 일", "running", 90),
        agent("c", "다섯째 일", "finished", 40),
        agent("d", "둘째 일", "finished", 10),
        agent("e", "넷째 일", "stopped", 30),
      ]),
    ]);
    expect(listed()).toEqual(["오래 조용한 일", "둘째 일", "셋째 일", "넷째 일", "다섯째 일"]);
  });

  it("중단된 일은 끝난 일로 나오지 않는다", () => {
    show([session("s", [agent("a", "도는 일", "running"), agent("b", "마친 일", "finished", 1), agent("c", "끊긴 일", "stopped", 2)])]);
    expect(Object.fromEntries(rows().map((r) => [r.job, r.states]))).toEqual({
      "도는 일": ["하는 중"],
      "마친 일": ["끝남"],
      "끊긴 일": ["중단됨"],
    });
  });

  it("같은 서브에이전트를 다시 불러도 한 줄이다", () => {
    // 맡은 일의 글이 같아도 서브에이전트가 다르면 다른 줄이다
    const other = agent("other", "2차 리뷰", "stopped", 30);
    const states = (again: Subagent["state"], ago: number) => {
      show([session("s", [other, agent("again", "2차 리뷰", again, ago)])]);
      return rows().map((r) => r.states.join());
    };
    expect(states("finished", 20)).toEqual(["끝남", "중단됨"]);
    expect(states("running", 10)).toEqual(["하는 중", "중단됨"]);
    expect(states("finished", 0)).toEqual(["끝남", "중단됨"]);
  });

  it("일부만 보일 때는 남은 수를 알린다", () => {
    // 줄 밖의 글에서 수를 찾으므로 맡은 일에는 숫자를 쓰지 않는다
    const letters = (i: number) => [676, 26, 1].map((n) => String.fromCharCode(97 + (Math.floor(i / n) % 26))).join("");
    const [recent, old] = [300, 900];
    show([session("s", Array.from({ length: recent + old }, (_, i) => agent(`a${i}`, `${i < recent ? "새" : "옛"} 일 ${letters(i)}`, "finished", i)))]);
    /** 줄 밖의 글에 적힌 수. */
    const numbers = () => {
      const page = document.body.cloneNode(true) as HTMLElement;
      for (const el of page.querySelectorAll("button, summary, [role=button]")) if (/[새옛] 일 [a-z]{3}/.test(el.textContent!)) el.remove();
      return (page.textContent!.replace(/(\d),(?=\d{3})/g, "$1").match(/\d+/g) ?? []).map(Number);
    };

    const first = listed().length;
    expect(first).toBeGreaterThan(0);
    expect(first).toBeLessThan(recent + old);
    expect(numbers()).toContain(recent + old - first);

    // 찾기는 아직 보이지 않던 줄까지 찾고, 남은 수는 찾은 것 가운데의 수다
    const box = document.querySelector<HTMLInputElement>("input:not([type=radio], [type=checkbox])")!;
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(box, "옛");
      box.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const found = listed();
    expect(found.length).toBeGreaterThan(0);
    expect(found.filter((job) => !job.startsWith("옛"))).toEqual([]);
    if (found.length < old) expect(numbers()).toContain(old - found.length);
  });

  it("기록을 읽지 못하면 빈 수첩 대신 읽지 못했다고 알린다", async () => {
    const told = () => /읽지 못|읽을 수 없/.test(document.body.textContent!);
    const after = (...args: Parameters<typeof show>) => {
      show(...args);
      return told();
    };
    const one = session("s", [agent("a", "화면 구현", "finished")]);
    expect({
      "맡긴 일이 없다": after([session("s", [])]),
      "이 세션의 서브에이전트를 읽지 못했다": after([session("s", [], { subagents_error: "Permission denied" })]),
      "다시 읽었다": after([one]),
      "세션 목록을 새로 읽지 못했다": after([one], "s", "Permission denied"),
      "목록도 다시 읽었다": after([one]),
    }).toEqual({
      "맡긴 일이 없다": false,
      "이 세션의 서브에이전트를 읽지 못했다": true,
      "다시 읽었다": false,
      "세션 목록을 새로 읽지 못했다": true,
      "목록도 다시 읽었다": false,
    });

    // 한 줄의 내역. 읽는 동안에는 아직 실패가 아니다
    let fail!: (why: unknown) => void;
    invoke.mockReturnValue(new Promise((_, reject) => (fail = reject)));
    act(() => rows()[0].el.click());
    expect(told()).toBe(false);
    await act(async () => fail({ message: "Subagent transcript not found" }));
    expect(told()).toBe(true);
  });
});
