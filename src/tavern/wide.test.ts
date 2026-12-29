import { describe, expect, it, vi } from "vitest";
import type { RunningSession } from "../state/runningSessions";
import { type Box, boxOf, drawGuest, drawPet, petBoxOf } from "./cast/stage";
import { createGuests } from "./guests";
import { CELL, DOOR, PILLARS, ROOM, STOOLS, TABLES, tableSet, toScreen, type View, viewFor, WALL_H } from "./layout";
import { Builder, slant } from "./paint";
import { createPets } from "./pets";
import { PixelBuf } from "./pixelcore/gfx/pixelbuf.js";
import type { Batch, Fx } from "./pixelcore/gfx/renderer.js";
import { paintRoom } from "./room";
import { type Cast, type Frame, startTavern } from "./tavern";
import { wildTrees } from "./wilds";
import { paintYard } from "./yard";

/** 만든 엔진마다의 크기. jsdom에는 WebGL이 없어 엔진만 가짜로 한다. */
const built = vi.hoisted((): { width: number; height: number; scale: number }[] => []);
vi.mock("./pixelcore/gfx/renderer.js", () => ({
  createRenderer: (_canvas: unknown, { width, height }: { width: number; height: number }) => {
    const own = { width, height, scale: 0 };
    built.push(own);
    const pen = new Proxy({}, { get: () => () => {} });
    return new Proxy({}, { get: (_, key) => (key === "batch" || key === "fx" ? pen : key === "setScale" ? (scale: number) => void (own.scale = scale) : () => {}) });
  },
}));

/** 주점이 그려지는 자리(기기 px). 앱의 창에서 탭과 툴바를 뺀 것이다. */
const CANVASES = {
  "아주 작은 창": [420, 300],
  "작고 넓은 창": [500, 345],
  "작고 긴 창": [401, 733],
  "작은 창 900×600": [900, 525],
  "1200×800": [1200, 725],
  "1920×1080": [1920, 1005],
  "2560×1440": [2560, 1365],
  "아주 넓은 창": [3440, 625],
  "세로로 긴 창": [800, 1325],
  "1440×900의 2배 화면": [2880, 1650],
};
const EACH = Object.entries(CANVASES).map(([name, [w, h]]) => ({ name, w, h, view: viewFor(w, h) }));

/** 엔진이 그리는 배율. 1보다 작은 배율은 받지 않고 네모 전체를 캔버스 안에 넣는다. */
const drawnScale = (w: number, h: number, view: View) => (view.scale < 1 ? Math.min(w / view.w, h / view.h) : view.scale);
/** 캔버스에 보이는 네모(장면 px). */
const seenIn = ({ w, h, view }: (typeof EACH)[number]): Box => {
  const scale = drawnScale(w, h, view);
  const [wide, tall] = [w / scale, h / scale];
  return { x: view.x + (view.w - wide) / 2, y: view.y + (view.h - tall) / 2, w: wide, h: tall };
};
/** 엔진은 기기 px에 맞추느라 한 px까지 비켜 놓는다. */
const isInside = (b: Box, of: Box, slack = 1) => b.x >= of.x - slack && b.y >= of.y - slack && b.x + b.w <= of.x + of.w + slack && b.y + b.h <= of.y + of.h + slack;

const paint = (view: View) => {
  const pb = new PixelBuf(view.w, view.h);
  const s = new Builder(pb, view);
  paintYard(s, wildTrees(view));
  paintRoom(s);
  return pb;
};

const session = (id: string, status: string, repo: string, jobs: number, state: "running" | "stopped" = "running"): RunningSession => ({
  pid: 1, session_id: id, name: id, status, last_prompt: null, cwd: repo, repo, remote: true,
  subagents: Array.from({ length: jobs }, (_, i) => ({ agent_id: `${id}-${i}`, agent_type: i % 2 ? "explorer" : "general-purpose", description: `일 ${i}`, state, active_at: 0 })),
});

describe("넓은 화면의 주점", () => {
  it("장면이 캔버스를 빈틈없이 덮고, 1배가 들어가면 배율은 정수다", () => {
    for (const at of EACH) {
      const { name, view } = at;
      // 정수가 아닌 배율에서는 기기 px 하나까지 모자랄 수 있다
      const small = view.scale < 1;
      expect({ name, covered: isInside(seenIn(at), view, small ? 1 : 0) }).toEqual({ name, covered: true });
      if (!small) expect({ name, whole: Number.isInteger(view.scale) }).toEqual({ name, whole: true });
      const { aux } = paint(view);
      let empty = 0;
      for (let i = 0; i < aux.length; i += 4) if (!aux[i]) empty++;
      expect({ name, empty }).toEqual({ name, empty: 0 });
    }
  });

  it("방과 의자와 문, 걷다 기다리는 이, 마당에서 일하는 펫은 어떤 창에서도 모두 보인다", () => {
    const guests = createGuests();
    const pets = createPets(guests);
    // 한 줄에 열넷까지 따로 선다
    const sessions = Array.from({ length: 14 }, (_, i) => session(`s${i}`, "waiting", `/work/${i % 5}`, 1));
    guests.catchUp(sessions);
    pets.catchUp(sessions);
    const around = (a: number, b: number, h: number, half: number): Box => ({ x: toScreen(a, b).x - half, y: toScreen(a, b).y - h, w: half * 2, h });
    const wall = -7 / CELL;
    const must = {
      방: [around(wall, wall, WALL_H, 0), around(ROOM.a, 0, WALL_H, 0), around(0, ROOM.b, WALL_H, 0), around(ROOM.a, ROOM.b, 0, 0), ...PILLARS.map((p) => around(p.a, p.b, 49, 5))],
      의자: [...TABLES.flatMap((t) => tableSet(t, 8).seats), ...STOOLS].map((s) => around(s.a, s.b, 45, 12)),
      문: [around(DOOR.a, DOOR.b - DOOR.w / 2, 46, 4), around(DOOR.a, DOOR.b + DOOR.w / 2, 46, 4)],
      기다리는이: guests.list().map(boxOf),
      펫: pets.list().filter((p) => p.at.a > 0).map(petBoxOf),
    };
    expect([must.기다리는이.length, must.펫.length]).toEqual([14, 8]);
    for (const at of EACH) for (const [what, boxes] of Object.entries(must)) expect({ name: at.name, what, cut: boxes.filter((b) => !isInside(b, seenIn(at))) }).toEqual({ name: at.name, what, cut: [] });
  });

  it("배율은 옛 600×360 장면보다 작지 않다", () => {
    for (const { name, w, h, view } of EACH) {
      const fit = Math.min(w / 600, h / 360);
      expect({ name, smaller: drawnScale(w, h, view) < (fit < 1 ? fit : Math.floor(fit)) }).toEqual({ name, smaller: false });
    }
    expect(viewFor(1200, 725).scale).toBe(2);
  });

  it("들고 나는 이와 자리가 없는 펫은 어떤 창에서도 가려진 곳에서 나타나고 사라진다", () => {
    const guests = createGuests();
    const pets = createPets(guests);
    /** 나타난 순간과 사라지기 직전의 모습. */
    const edges: ((batch: Batch, fx: Fx) => void)[] = [];
    let last = new Map(guests.list().map((g) => [g.id, g]));
    const read = (sessions: RunningSession[], seconds: number) => {
      guests.follow(sessions);
      pets.follow(sessions);
      for (let i = 0; i <= seconds * 60; i++) {
        const now = new Map(guests.list().map((g) => [g.id, { ...g, at: { ...g.at } }]));
        for (const g of [...now.values()].filter((g) => !last.has(g.id))) edges.push((batch, fx) => drawGuest(batch, fx, g, 0, true));
        for (const g of [...last.values()].filter((g) => !now.has(g.id))) edges.push((batch, fx) => drawGuest(batch, fx, g, 0, true));
        last = now;
        guests.update(1 / 60);
        pets.update(1 / 60);
      }
    };
    const crew = (jobs: number, state?: "stopped") => [session("sits", "idle", "/work/a", jobs, state), session("walks", "busy", "/work/b", 0), session("asks", "waiting", "/work/c", 0)];
    read(crew(12), 60);
    expect(edges).toHaveLength(3);
    // 마당의 여덟 자리를 뺀 나머지가 안에서 일한다
    const inside = pets.list().filter((p) => p.at.a < 0);
    expect(inside).toHaveLength(4);
    edges.push(...inside.map((p) => (batch: Batch, fx: Fx) => drawPet(batch, fx, p, 0, true)));
    read(crew(12, "stopped"), 0);
    // 안에 있던 펫은 연기도 없이 바로 없어진다
    expect(pets.list().filter((p) => p.at.a < 0)).toEqual([]);
    for (let i = 0; i < 2; i++) read([], 60);
    expect(edges).toHaveLength(10);

    for (const at of EACH) {
      const { name, view } = at;
      const pb = paint(view);
      const seen = seenIn(at);
      let exposed = 0;
      let foot = 0;
      const batch: Batch = {
        style() {},
        pinZ: (_floor, row = 0) => void (foot = row),
        rect(x0, y0, w, h) {
          for (let y = y0; y < y0 + h; y++)
            for (let x = x0; x < x0 + w; x++) {
              if (!isInside({ x, y, w: 1, h: 1 }, seen, 0)) continue;
              if (pb.aux[((y - view.y) * view.w + x - view.x) * 4] >= slant.byte(foot - y)) exposed++;
            }
        },
      };
      const fx = { style() {}, ellipse() {} };
      for (const draw of edges) draw(batch, fx);
      expect({ name, exposed }).toEqual({ name, exposed: 0 });
    }
  });

  it("창의 크기를 끄는 동안에는 배율만 맞추고, 멈추면 한 번 다시 짓는다", () => {
    vi.useFakeTimers({ toFake: ["performance", "requestAnimationFrame", "cancelAnimationFrame", "setTimeout", "clearTimeout", "Date"] });
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
    const canvas = document.createElement("canvas");
    let size = { w: 900, h: 525 };
    canvas.getBoundingClientRect = () => ({ left: 0, top: 0, right: size.w, bottom: size.h }) as DOMRect;
    const frames: Frame[] = [];
    const cast: Cast = { update: vi.fn(), draw: (_batch, _fx, _time, frame) => void frames.push(frame), rebuilt: vi.fn() };
    const tavern = startTavern(canvas, () => new Date(2026, 0, 1, 13), cast);
    try {
      vi.advanceTimersByTime(300);
      expect([built.length, built[0].scale]).toEqual([1, 1]);
      for (let i = 0; i < 40; i++) {
        size = { w: size.w + 25, h: size.h + 12 };
        vi.advanceTimersByTime(16);
      }
      expect([built.length, built[0].scale]).toEqual([1, 2]);
      vi.advanceTimersByTime(400);
      const { w, h } = viewFor(size.w, size.h);
      expect(built.slice(1)).toEqual([{ width: w, height: h, scale: 2 }]);
      expect(cast.rebuilt).toHaveBeenCalledTimes(1);
      // 이름표와 누르는 자리의 기준: 네모의 가운데가 캔버스의 가운데다
      const isCentred = () => {
        const { x, y, scale } = frames[frames.length - 1];
        const view = viewFor(size.w, size.h);
        expect(scale).toBeCloseTo(drawnScale(size.w, size.h, view), 6);
        expect(Math.abs(x + (view.x + view.w / 2) * scale - size.w / 2)).toBeLessThanOrEqual(1);
        expect(Math.abs(y + (view.y + view.h / 2) * scale - size.h / 2)).toBeLessThanOrEqual(1);
      };
      isCentred();
      size = { w: 500, h: 345 };
      vi.advanceTimersByTime(400);
      isCentred();
    } finally {
      tavern.dispose();
      vi.useRealTimers();
      vi.restoreAllMocks();
    }
  });
});
