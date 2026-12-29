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
    /** 읽지 못했다고 알리는가, 맡긴 일이 없다고 하는가, 남은 줄. */
    const after = (...args: Parameters<typeof show>) => {
      show(...args);
      return [told(), document.body.textContent!.includes("맡긴 일이 없습니다"), listed().join()];
    };
    const one = session("s", [agent("a", "화면 구현", "finished")]);
    expect({
      "맡긴 일이 없다": after([session("s", [])]),
      "이 세션의 서브에이전트를 읽지 못했다": after([session("s", [], { subagents_error: "Permission denied" })]),
      "다시 읽었다": after([one]),
      "읽은 뒤에 서브에이전트를 읽지 못했다": after([session("s", [], { subagents_error: "Permission denied" })]),
      "세션 목록을 새로 읽지 못했다": after([one], "s", "Permission denied"),
      "목록도 다시 읽었다": after([one]),
    }).toEqual({
      "맡긴 일이 없다": [false, true, ""],
      "이 세션의 서브에이전트를 읽지 못했다": [true, false, ""],
      "다시 읽었다": [false, false, "화면 구현"],
      "읽은 뒤에 서브에이전트를 읽지 못했다": [true, false, "화면 구현"],
      "세션 목록을 새로 읽지 못했다": [true, false, "화면 구현"],
      "목록도 다시 읽었다": [false, false, "화면 구현"],
    });

    // 한 줄의 내역. 읽는 동안에는 아직 실패가 아니다
    let fail!: (why: unknown) => void;
    invoke.mockReturnValue(new Promise((_, reject) => (fail = reject)));
    act(() => rows()[0].el.click());
    expect(told()).toBe(false);
    await act(async () => fail({ message: "Subagent transcript not found" }));
    expect(told()).toBe(true);
  });

  /** 서브에이전트 하나의 기록. `titles`는 한 일이다. */
  const record = (titles: string[], last_answer: string | null) => ({
    last_answer,
    items: titles.map((title, i) => ({
      turn: 1, session_id: "s", tool_call_id: `t${i}`, seq: i, kind: "execute", title, locations: [], project_label: null,
      diffs: [], content_text: null, raw_input: null, agent_status: "completed", write_status: "none", revision: 1,
    })),
  });
  const page = () => document.body.textContent!;
  const press = (job: string) => act(async () => rows().find((r) => r.job === job)!.el.click());

  it("줄을 누르면 그 서브에이전트가 한 일과 마지막 답이 나온다", async () => {
    const work = (state: Subagent["state"], ago: number) => show([session("s", [agent("a", "화면 구현", state, ago), agent("b", "호출처 찾기", "finished", 5)])]);
    work("running", 1);
    invoke.mockResolvedValue(record(["cargo test"], "이제 고치겠습니다"));
    await press("화면 구현");
    expect(invoke).toHaveBeenLastCalledWith("claude_subagent_items", { project: "/work/shop", uuid: "s", agentId: "a" });
    expect(page()).toContain("cargo test");
    // 하는 중에 남긴 글은 마지막 답이 아니다
    expect(page()).not.toContain("이제 고치겠습니다");
    expect(page()).toMatch(/마지막 답이 없습니다/);

    // 펼쳐 둔 사이에 끝나면 새로 읽는다. 답은 글자로만 넣는다
    invoke.mockResolvedValue(record(["cargo test", "git diff"], "고쳤습니다 <b>굵게</b>"));
    await act(async () => work("finished", 0));
    expect(page()).toContain("git diff");
    expect(page()).toContain("고쳤습니다 <b>굵게</b>");

    // 새로 읽지 못해도 앞에 읽은 것은 남는다
    invoke.mockRejectedValue("Permission denied");
    await act(async () => work("finished", -1));
    expect(page()).toMatch(/읽지 못했습니다/);
    expect(page()).toContain("고쳤습니다");
  });

  it("줄마다 역할과 마지막으로 움직인 시각이 나온다", () => {
    vi.useFakeTimers({ toFake: ["Date"], now: NOON });
    show([session("s", [{ ...agent("a", "호출처 찾기", "finished", 1), agent_type: "explorer" }, agent("b", "2차 리뷰", "finished", 2), agent("c", "화면 구현", "stopped", 24 * 60)])]);
    const at = (ago: number) => [new Date(NOON - ago * MINUTE)].map((d) => `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`)[0];
    const texts = rows().map((r) => r.el.textContent!);
    vi.useRealTimers();
    expect(texts[0]).toContain(`탐색 ${at(1)}`);
    expect(texts[1]).toContain(`리뷰와 검증 ${at(2)}`);
    // 오늘이 아니면 날짜도 적는다
    expect(texts[2]).toContain(`구현과 그 밖 ${new Date(NOON - 24 * 60 * MINUTE).getMonth() + 1}월 ${new Date(NOON - 24 * 60 * MINUTE).getDate()}일 ${at(24 * 60)}`);
  });

  it("세션이 끝나면 마지막으로 읽은 목록을 남기고 끝났다고 알린다", () => {
    show([session("s", [agent("a", "화면 구현", "running")]), session("other", [])], "s");
    expect(page()).not.toContain("세션이 끝났습니다");
    show([session("other", [])], "s");
    expect(listed()).toEqual(["화면 구현"]);
    expect(page()).toContain("세션이 끝났습니다");
  });

  it("역할과 상태로 거르고, 펼친 줄은 읽는 사이에 상태가 바뀌어도 남는다", async () => {
    const choose = (label: string, value: string) =>
      act(() => {
        const select = document.querySelector<HTMLSelectElement>(`select[aria-label=${label}]`)!;
        select.value = value;
        select.dispatchEvent(new Event("change", { bubbles: true }));
      });
    const work = (state: Subagent["state"]) =>
      show([session("s", [agent("a", "화면 구현", state), agent("b", "2차 리뷰", "running", 1), agent("c", "1차 리뷰", "finished", 2), agent("d", "서버 구현", "running", 3)])]);
    work("running");
    choose("상태", "running");
    expect(listed()).toEqual(["화면 구현", "2차 리뷰", "서버 구현"]);
    choose("역할", "build");
    expect(listed()).toEqual(["화면 구현", "서버 구현"]);
    await press("화면 구현");
    work("finished");
    expect(listed()).toEqual(["서버 구현", "화면 구현"]);
    choose("역할", "");
    expect(listed()).toEqual(["2차 리뷰", "서버 구현"]);
  });

  it("낱말이 모두 든 일을 찾고, 아직 치는 중인 글자로도 찾는다", () => {
    show([session("s", [agent("a", "주문 화면 구현", "finished"), agent("b", "화면 점검", "finished", 1), agent("c", "주문 조사", "finished", 2)])]);
    const find = (text: string) => {
      const box = document.querySelector("input")!;
      act(() => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(box, text);
        box.dispatchEvent(new Event("input", { bubbles: true }));
      });
      return listed();
    };
    expect(find("구현 주문")).toEqual(["주문 화면 구현"]);
    // "화면"을 치는 동안의 글자
    for (const text of ["화", "홤", "화며", "화면"]) expect(find(text)).toEqual(["주문 화면 구현", "화면 점검"]);
    expect(find("없는 일")).toEqual([]);
  });

  it("보던 줄은 위에 새 줄이 생겨도 목록에서 밀려나지 않는다", () => {
    const letters = (i: number) => [676, 26, 1].map((n) => String.fromCharCode(97 + (Math.floor(i / n) % 26))).join("");
    const old = Array.from({ length: 300 }, (_, i) => agent(`o${i}`, `옛 일 ${letters(i)}`, "finished", 10 + i));
    show([session("s", old)]);
    const before = listed();
    show([session("s", [...Array.from({ length: 5 }, (_, i) => agent(`n${i}`, `새 일 ${letters(i)}`, "running")), ...old])]);
    expect(listed().slice(5)).toEqual(before);
  });

  it("한 번 보인 줄은 새 일이 생기거나 다시 불려도 목록과 초점에 남고, 찾는 것을 바꾸면 처음의 수로 돌아간다", () => {
    const letters = (i: number) => [676, 26, 1].map((n) => String.fromCharCode(97 + (Math.floor(i / n) % 26))).join("");
    const old = (n: number) => Array.from({ length: n }, (_, i) => agent(`o${i}`, `옛 일 ${letters(i)}`, "finished", 10 + i));
    const added = Array.from({ length: 5 }, (_, i) => agent(`n${i}`, `새 일 ${letters(i)}`, "running"));
    const again = (jobs: Subagent[], i: number) => jobs.map((a, k) => (k === i ? { ...a, state: "running" as const } : a));
    const more = () => [...document.querySelectorAll<HTMLElement>("button")].find((b) => b.textContent!.includes("더 보기"));
    /** `n`개의 일을 `pages`번 더 본 뒤 `next`로 바뀌면 사라진 줄과, 끝에서 둘째 줄에 둔 초점. */
    const lost = (n: number, pages: number, next: (seen: number) => Subagent[]) => {
      act(() => root.render(null));
      show([session("s", old(n))]);
      for (let i = 0; i < pages; i++) act(() => more()!.click());
      const before = listed();
      expect(before).toHaveLength(Math.min(n, 50 * (pages + 1)));
      const reading = rows()[before.length - 2];
      reading.el.focus();
      show([session("s", next(before.length))]);
      const now = new Set(listed());
      return [before.filter((job) => !now.has(job)), document.activeElement!.textContent!.includes(reading.job)];
    };
    expect({
      "50개를 넘었다": lost(48, 0, () => [...added, ...old(48)]),
      "마지막 줄이 다시 불렸다": lost(300, 3, (seen) => again(old(300), seen - 1)),
      "새 일이 생기고 마지막 줄도 다시 불렸다": lost(300, 3, (seen) => [...added, ...again(old(300), seen - 1)]),
    }).toEqual({ "50개를 넘었다": [[], true], "마지막 줄이 다시 불렸다": [[], true], "새 일이 생기고 마지막 줄도 다시 불렸다": [[], true] });

    act(() => {
      const box = document.querySelector("input")!;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(box, "옛");
      box.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(listed()).toHaveLength(50);
  });

  it("펼친 줄에는 그 줄의 기록만 나온다", async () => {
    show([session("s", [agent("a", "화면 구현", "finished"), agent("b", "호출처 찾기", "finished", 1)])]);
    invoke.mockResolvedValue(record(["cargo test"], "화면을 고쳤습니다"));
    await press("화면 구현");
    expect(page()).toContain("cargo test");
    let fail!: (why: unknown) => void;
    invoke.mockReturnValue(new Promise((_, reject) => (fail = reject)));
    await press("호출처 찾기");
    expect(page()).not.toMatch(/cargo test|화면을 고쳤습니다/);
    await act(async () => fail("Permission denied"));
    expect(page()).toContain("읽지 못했습니다");
    expect(page()).not.toMatch(/cargo test|화면을 고쳤습니다/);
  });

  const button = (text: string) => [...document.querySelectorAll<HTMLElement>("dialog button")].find((b) => b.textContent!.includes(text))!;

  it("읽지 못한 기록은 다시 읽을 수 있다", async () => {
    show([session("s", [agent("a", "화면 구현", "finished")])]);
    invoke.mockRejectedValue("Permission denied");
    await press("화면 구현");
    invoke.mockResolvedValue(record(["cargo test"], null));
    await act(async () => button("다시 읽기").click());
    expect(page()).toContain("cargo test");
    expect(page()).not.toContain("읽지 못했습니다");
  });

  it("한 일이 길면 앞부분을 줄였다고 알리고, 누르면 나온다", async () => {
    show([session("s", [agent("a", "화면 구현", "finished")])]);
    invoke.mockResolvedValue(record(Array.from({ length: 250 }, (_, i) => `명령 ${i}번`), null));
    await press("화면 구현");
    expect(page()).not.toContain("명령 49번");
    expect(page()).toContain("명령 50번");
    expect(button("앞의").textContent).toContain("50개");
    act(() => button("앞의").click());
    expect(page()).toContain("명령 0번");
  });

  it("세션이 끝나면 하던 일은 중단된 것이고, 남긴 글과 결과 없는 호출을 그렇게 적는다", async () => {
    const mine = session("s", [agent("a", "화면 구현", "running", 5), agent("b", "호출처 찾기", "finished", 1)]);
    const states = () => Object.fromEntries(rows().map((r) => [r.job, r.states.join()]));
    /** 마지막 한 일의 기호와 낭독기에 읽히는 이름. */
    const call = () => {
      const badge = document.querySelector("dialog ol li:last-child [role=img]")!;
      return [badge.textContent, badge.getAttribute("aria-label")];
    };
    const got = record(["cargo test", "git diff"], "여기까지 고쳤습니다");
    got.items[1].agent_status = "in_progress";
    invoke.mockResolvedValue(got);
    show([mine]);
    await press("화면 구현");
    expect(call()).toEqual(["▶", "하는 중"]);

    // 읽지 못한 것은 끝난 것이 아니다
    await act(async () => show([mine], "s", "Permission denied"));
    expect(states()).toEqual({ "화면 구현": "하는 중", "호출처 찾기": "끝남" });

    invoke.mockClear();
    await act(async () => show([session("other", [])], "s"));
    expect(states()).toEqual({ "호출처 찾기": "끝남", "화면 구현": "중단됨" });
    expect(listed()).toEqual(["호출처 찾기", "화면 구현"]);
    expect(page()).toMatch(/중단되기 전에 남긴 글여기까지 고쳤습니다/);
    expect(call()).toEqual(["–", "결과 없음"]);
    expect(invoke).toHaveBeenCalledTimes(1);

    // 끝난 일에 남은 결과 없는 호출도 같다
    await press("호출처 찾기");
    expect(page()).toMatch(/마지막 답여기까지 고쳤습니다/);
    expect(call()).toEqual(["–", "결과 없음"]);
  });

  it("펼쳐 읽던 곳은 답이나 알림이 생기고 사라져도 같은 자리에 있다", async () => {
    // jsdom에는 배치가 없어, 글 한 줄의 높이를 10으로 친다
    const LINE = 10;
    const LEAF = "button, h3, p, pre, ol > li";
    const leaves = () => [...document.querySelectorAll<HTMLElement>(".tavern-ledger-list :is(button, h3, p, pre, ol > li)")].filter((el) => !el.parentElement!.closest(LEAF));
    const tall = (els: HTMLElement[]) => els.reduce((sum, el) => sum + LINE * (el.tagName === "PRE" ? el.textContent!.split("\n").length : 1), 0);
    const fake = (key: string, get: (this: HTMLElement) => number) => vi.spyOn(HTMLElement.prototype, key as "offsetTop", "get").mockImplementation(get as () => number);
    fake("offsetTop", function () {
      return tall(leaves().filter((el) => el !== this && !this.contains(el) && el.compareDocumentPosition(this) & Node.DOCUMENT_POSITION_FOLLOWING));
    });
    fake("offsetHeight", function () {
      return tall(leaves().filter((el) => this.contains(el)));
    });
    vi.spyOn(Element.prototype, "clientHeight", "get").mockReturnValue(8 * LINE);

    const calls = Array.from({ length: 24 }, (_, i) => `명령 ${i}번`);
    const answer = Array.from({ length: 100 }, (_, i) => `답 ${i}`).join("\n");
    let ago = 0;
    const work = (state: Subagent["state"], got: unknown) => {
      if (typeof got === "string") invoke.mockRejectedValue(got);
      else invoke.mockResolvedValue(got);
      return act(async () => show([session("s", [agent("a", "화면 구현", state, --ago)])]));
    };
    const running = record(calls, null);
    const done = record(calls, answer);
    await work("running", running);
    await press("화면 구현");
    const list = document.querySelector<HTMLElement>(".tavern-ledger-list")!;
    /** 글이 `text`인 것이 화면의 위에서 몇 px에 있나. */
    const at = (text: string) => [...list.querySelectorAll<HTMLElement>("pre, ol > li")].find((el) => el.textContent!.includes(text))!.offsetTop - list.scrollTop;

    // 펼친 줄의 첫머리가 보이면 막 나온 답이 그 아래에 보인다
    await work("finished", done);
    expect(at("답 0")).toBeGreaterThan(0);
    expect(at("답 0")).toBeLessThan(8 * LINE);
    await work("running", running);

    list.scrollTop += at("명령 12번") - 50;
    const seen: Record<string, number> = {};
    for (const [name, state, got] of [["끝남", "finished", done], ["실패", "finished", "Permission denied"], ["다시 읽음", "finished", done], ["다시 불림", "running", running]] as const) {
      await work(state, got);
      seen[name] = at("명령 12번");
    }
    expect(seen).toEqual({ 끝남: 50, 실패: 50, "다시 읽음": 50, "다시 불림": 50 });

    // 답을 읽는 중에는 답을 붙잡고, 그 답이 사라지면 그 줄의 처음이 보인다. jsdom의 scrollTop은 0보다 작아질 수 있다
    await work("finished", done);
    list.scrollTop += at("답 0") + 40 * LINE;
    await work("finished", "Permission denied");
    expect(at("답 0")).toBe(-40 * LINE);
    await work("running", running);
    expect(list.scrollTop).toBeLessThanOrEqual(0);
  });

  it("제목에 마우스를 올리면 온전한 세션 이름과 저장소 경로가 나온다", () => {
    const name = "이름이 아주 긴 세션 ".repeat(8).trim();
    show([session("s", [], { name })]);
    expect(document.querySelector("dialog header [title]")!.getAttribute("title")).toBe(`${name}\n/work/shop`);
  });

  it("앱의 단축키는 새지 않고, 닫으면 연 곳으로 초점이 간다", () => {
    const heard = vi.fn();
    window.addEventListener("keydown", heard);
    const back = document.body.appendChild(document.createElement("button"));
    act(() => root.render(<LedgerDialog sessions={[session("s", [])]} owner="s" failed={null} onClose={() => root.render(null)} from={back} />));
    for (const el of [document.body, document.querySelector("dialog")!, document.querySelector("dialog button")!]) el.dispatchEvent(new KeyboardEvent("keydown", { key: "f", ctrlKey: true, bubbles: true }));
    expect(heard).not.toHaveBeenCalled();
    act(() => document.querySelector<HTMLElement>("dialog button")!.click());
    expect(document.activeElement).toBe(back);
    document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "f", bubbles: true }));
    expect(heard).toHaveBeenCalledTimes(1);
    window.removeEventListener("keydown", heard);
  });
});
