import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SPECIES } from "./cast/pet";
import { pictureOfPet, WORK } from "./cast/stage";
import { strokes } from "./hangul";
import { findPets, LookDialog, SLOT_SIZE, slotFrames } from "./LookDialog";
import { chooseLook, lookOf } from "./looks";
import { ROLES } from "./roles";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const [A, B] = ["/work/diary", "/work/bakery"];
const projects = [
  { repo: A, name: "diary" },
  { repo: B, name: "bakery" },
];

describe("겉모습 고르는 창", () => {
  let root: Root;
  let plate: HTMLButtonElement;
  const all = (selector: string) => [...document.querySelectorAll<HTMLElement>(selector)];
  const click = (selector: string, text: string) => act(() => all(selector).find((e) => e.textContent!.includes(text))!.click());
  const slots = () => all("[role=tab]").map((e) => e.textContent!.trim());

  /** 카운터의 창을 열거나, 열린 창에 지금 카운터에 있는 프로젝트를 넘긴다. */
  const show = (now: typeof projects) =>
    act(() => root.render(<LookDialog plate={{ projects: now, shared: true, cloak: "red", from: plate }} onClose={() => root.render(null)} />));

  beforeEach(() => {
    localStorage.clear();
    // jsdom에 없는 것: 창을 여는 일, 매체 조회, 그림판, 스크롤
    vi.stubGlobal("matchMedia", () => ({ matches: true }));
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
    HTMLDialogElement.prototype.showModal = function () {
      this.open = true;
    };
    Element.prototype.scrollIntoView = () => {};
    plate = document.body.appendChild(document.createElement("button"));
    root = createRoot(document.body.appendChild(document.createElement("div")));
    show(projects);
  });
  afterEach(() => {
    act(() => root.unmount());
    document.body.replaceChildren();
    for (const repo of [A, B]) chooseLook(repo, {});
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("칸 하나를 골라도 다른 칸은 그대로고, 기본값을 고르면 그 칸만 고르지 않은 것이 된다", () => {
    click(".tavern-look-choice", "기사");
    click("[role=tab]", "탐색");
    click(".tavern-look-choice", "펭귄");
    expect(lookOf(A)).toEqual({ job: "knight", scout: "penguin" });
    expect(slots()).toEqual(["캐릭터기사", "탐색펭귄", "리뷰와 검증펭귄 기본", "구현과 그 밖아기 용 기본"]);
    click(".tavern-look-choice", "여우");
    expect(lookOf(A)).toEqual({ job: "knight" });
    click("button", "모두 기본값으로");
    expect(lookOf(A)).toEqual({});
  });

  it("카운터에서는 고른 프로젝트의 겉모습만 바뀐다", () => {
    act(() => {
      const select = document.querySelector("select")!;
      select.value = B;
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    click(".tavern-look-choice", "성직자");
    expect([lookOf(A), lookOf(B)]).toEqual([{}, { job: "cleric" }]);
  });

  it("카운터의 프로젝트가 오가면 목록이 따라가고, 고르던 프로젝트는 떠나도 남는다", () => {
    const listed = () => [...document.querySelectorAll("option")].map((o) => o.textContent);
    show([projects[1], { repo: "/work/cinema", name: "cinema" }]);
    expect(listed()).toEqual(["diary", "bakery", "cinema"]);
    expect(document.querySelector("select")!.value).toBe(A);
    click(".tavern-look-choice", "기사");
    expect([lookOf(A), lookOf(B)]).toEqual([{ job: "knight" }, {}]);
    show([]);
    expect(listed()).toEqual(["diary"]);
  });

  it("저장하지 못하면 고른 것은 보이고 그렇다고 알린다", () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("자리가 없음");
    });
    click(".tavern-look-choice", "기사");
    expect(slots()[0]).toBe("캐릭터기사");
    expect(document.querySelector("[role=alert]")!.textContent).toContain("자리가 없음");
  });

  it("열면 초점이 창 안에 들어가고 닫으면 누른 이름표로 돌아간다", () => {
    expect(document.querySelector("dialog")!.contains(document.activeElement)).toBe(true);
    click("button", "닫기");
    expect(document.querySelector("dialog")).toBeNull();
    expect(document.activeElement).toBe(plate);
  });
});

it("역할의 칸은 고른 동물을 그리고, 어느 동물을 골라도 그림이 잘리지 않는다", () => {
  for (const role of ROLES)
    for (const species of SPECIES) {
      const frames = slotFrames(role, { [role]: species }, "red");
      expect(frames[0], `${role} ${species}`).toEqual(pictureOfPet({ species, cloak: "red", facing: "a+" }, { ...WORK[role], step: 0 }));
      const runs = frames.flatMap((p) => p.runs);
      const size = (at: "x" | "y", by: "w" | "h") => Math.max(...runs.map((r) => r[at] + r[by])) - Math.min(...runs.map((r) => r[at]));
      expect(size("x", "w"), `${role} ${species}`).toBeLessThanOrEqual(SLOT_SIZE[role].w);
      expect(size("y", "h"), `${role} ${species}`).toBeLessThanOrEqual(SLOT_SIZE[role].h - 2);
    }
});

describe("동물 찾기", () => {
  it("이름의 어느 부분으로도 찾고, 아직 치는 중인 글자로도 찾는다", () => {
    const found = (text: string) => findPets(text).flatMap((g) => g.species);
    // 글자가 없으면 모든 동물이 한 번씩 나온다
    expect(found("").sort()).toEqual([...SPECIES].sort());
    // "여우"와 "펭귄"을 치는 동안의 글자
    for (const text of ["여", "영", "여우"]) expect(found(text)).toContain("fox");
    for (const text of ["펭ㄱ", "펭구", "귄"]) expect(found(text)).toEqual(["penguin"]);
    expect(found("아기용")).toEqual(["dragon"]);
    expect(found("없는동물")).toEqual([]);
    // 첫 자음만 같은 것은 나오지 않는다
    for (const text of ["퓨", "얘"]) expect(found(text)).toEqual([]);
    // 겹모음과 겹받침도 치는 차례대로다
    for (const [typing, name] of [["주", "쥐"], ["도", "돼지"], ["달", "닭"], ["독ㅅ", "독수리"], ["PE", "pet"]])
      expect(strokes(name).startsWith(strokes(typing)), typing).toBe(true);
  });
});
