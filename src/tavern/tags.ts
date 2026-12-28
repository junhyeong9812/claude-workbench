import { boxOf, type Box } from "./cast/stage";
import { placeLabel } from "./cast/labels";
import { type Cloak, CLOAKS, TABLE_CLOAKS } from "./colors";
import type { RunningSession } from "../state/runningSessions";
import { type Guest, type Guests, markOf } from "./guests";
import { STOOLS, TABLES, toScreen, VIEW } from "./layout";
import type { Frame } from "./tavern";

/** 카운터까지 다섯 자리의 이름표(위쪽 가운데의 장면 px). `up`이면 아래쪽 가운데이고, 줄이 늘면 위로 자란다. */
const PLATES = [
  ...TABLES.map((t, i) => {
    const { x, y } = toScreen(t.a, t.b);
    // 둘째 테이블 앞은 문으로 가는 통로라 옆으로 비켜 둔다
    return { cloak: TABLE_CLOAKS[i], x: x + (i === 1 ? 56 : 0), y: y + (i === 1 ? 0 : 27), up: false };
  }),
  (() => {
    // 카운터의 이름은 뒤쪽 선반에 걸어서 앉은 이를 가리지 않는다
    const { x, y } = toScreen(STOOLS[2].a, 0);
    return { cloak: "red" as Cloak, x: x + 10, y: y - 46, up: true };
  })(),
];
/** 카운터 이름표에 적는 프로젝트의 수. */
const LISTED = 3;
/** 테이블 위. 이름표가 되도록 덮지 않는다. */
const TOPS: Box[] = TABLES.map((t) => {
  const { x, y } = toScreen(t.a, t.b);
  return { x: x - 20, y: y - 24, w: 40, h: 22 };
});

const hex = (color: number) => `#${color.toString(16).padStart(6, "0")}`;

/** 저장소마다의 이름: 폴더 이름. 같은 이름이 또 있으면 구별될 때까지 윗폴더를 붙인다. */
export function repoNames(repos: string[]): Map<string, string> {
  const parts = new Map([...new Set(repos)].map((r) => [r, r.split("/").filter(Boolean)]));
  const tail = (r: string, n: number) => parts.get(r)!.slice(-n).join("/") || r;
  return new Map([...parts.keys()].map((repo) => {
    let n = 1;
    while (n < parts.get(repo)!.length && [...parts.keys()].some((o) => o !== repo && tail(o, n) === tail(repo, n))) n++;
    return [repo, tail(repo, n)];
  }));
}

/** 여러 줄의 글을 한 줄로. 길면 화면이 끝을 줄인다. */
const oneLine = (text: string | null) => (text ?? "").replace(/[\s\p{Cc}]+/gu, " ").trim();
const nameOf = (session: RunningSession) => oneLine(session.name) || "이름 없는 세션";

const NO_PROMPT = "아직 입력한 글이 없습니다";
/** 마우스를 올린 이의 설명, 한 줄에 하나씩. */
function notesOf({ mark, session }: Guest, project: string): string[] {
  return [oneLine(session.last_prompt) || NO_PROMPT, project, ...statesOf(session, mark)];
}
function statesOf(session: RunningSession, mark: Guest["mark"]): string[] {
  const notes: string[] = [];
  if (mark === "!") notes.push("입력을 기다리는 중");
  if (mark === "?") notes.push("상태를 알 수 없음");
  if (session.status === "shell") notes.push("뒤에서 명령이 돌고 있음");
  if (session.remote) notes.push("원격으로 연결됨");
  return notes;
}

/** 낭독기가 읽을 세션마다의 한 줄: 프로젝트, 이름, 상태, 마지막 입력. */
export function linesOf(sessions: RunningSession[]): string[] {
  const called = repoNames(sessions.map((s) => s.repo));
  return sessions.map((s) => {
    const mark = markOf(s.status);
    const doing = mark ? [] : [s.status === "busy" ? "일하는 중" : "쉬는 중"];
    const prompt = oneLine(s.last_prompt);
    return [called.get(s.repo), nameOf(s), ...doing, ...statesOf(s, mark), prompt ? `마지막 입력: ${prompt}` : NO_PROMPT].join(", ");
  });
}

/** 글자 상자 하나. 크기는 글이 바뀔 때만 잰다. */
class Tag {
  private readonly el = document.createElement("div");
  private text = "";
  private size = { w: 0, h: 0 };
  spot = -1;
  constructor(layer: HTMLElement, className: string) {
    this.el.className = className;
    this.el.hidden = true;
    layer.append(this.el);
  }
  /** 세션 이름과 입력 글은 믿을 수 없는 글이라 글자로만 넣는다. */
  write(lines: string[], cloak: Cloak): { w: number; h: number } {
    this.el.hidden = false;
    const text = JSON.stringify([cloak, lines]);
    if (text !== this.text || !this.size.w) {
      this.text = text;
      this.el.replaceChildren(...lines.map((line) => {
        const row = document.createElement("div");
        row.textContent = line;
        return row;
      }));
      this.el.style.setProperty("--tavern-cloak", hex(CLOAKS[cloak][2]));
      this.size = { w: this.el.offsetWidth, h: this.el.offsetHeight };
    }
    return this.size;
  }
  move({ x, y }: { x: number; y: number }) {
    this.el.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
  }
  hide() {
    this.el.hidden = true;
  }
  remove() {
    this.el.remove();
  }
}

/** 장면 위의 이름표를 `layer`에 놓는다. 매 프레임 `follow`를 부른다. */
export function createTags(layer: HTMLElement) {
  const plates = PLATES.map(() => new Tag(layer, "tavern-tag tavern-plate"));
  const names = new Map<string, Tag>();
  const tip = new Tag(layer, "tavern-tag tavern-tip");
  let tipOf = "";

  return {
    /** `mouse`는 `layer` 안의 자리(CSS px). 밖이면 null. */
    follow(guests: Guests, frame: Frame, mouse: { x: number; y: number } | null) {
      const css = (b: Box): Box => ({ x: frame.x + b.x * frame.scale, y: frame.y + b.y * frame.scale, w: b.w * frame.scale, h: b.h * frame.scale });
      const room: Box = { x: 2, y: 2, w: layer.clientWidth - 4, h: layer.clientHeight - 4 };

      const tables = guests.tables();
      const counter = guests.counter();
      const list = guests.list();
      const called = repoNames([...tables.flatMap((t) => (t ? [t.repo] : [])), ...counter.repos, ...list.map((g) => g.session.repo)]);
      const labels: Box[] = [];
      plates.forEach((plate, i) => {
        const used = i < tables.length ? tables[i] && { repos: [tables[i].repo], extra: tables[i].extra } : counter;
        if (!used?.repos.length) return plate.hide();
        const rest = used.repos.length - LISTED;
        const names = used.repos.slice(0, LISTED).map((r) => called.get(r)).join(" · ") + (rest > 0 ? ` 외 ${rest}` : "");
        const more = used.extra ? `+${used.extra}` : "";
        // 프로젝트가 여럿이면 `외 N`과 헷갈리지 않게 줄을 바꿔 무엇의 수인지 적는다
        const lines = more && used.repos.length > 1 ? [names, `세션 ${more}`] : [`${names} ${more}`.trim()];
        const { w, h } = plate.write(lines, PLATES[i].cloak);
        const at = css({ x: PLATES[i].x, y: PLATES[i].y, w: 0, h: 0 });
        const box = { x: Math.max(room.x, Math.min(room.x + room.w - w, at.x - w / 2)), y: Math.max(room.y, Math.min(room.y + room.h - h, PLATES[i].up ? at.y - h : at.y)), w, h };
        plate.move(box);
        labels.push(box);
      });

      const shown = list.map((g) => ({ g, box: boxOf(g) }))
        .filter(({ box: b }) => b.x + b.w / 2 > 0 && b.x + b.w / 2 < VIEW.w && b.y + b.h * 0.7 < VIEW.h)
        .map(({ g, box }) => ({ g, box: css(box) }));
      // 겹쳐 있으면 더 앞(아래)에 선 이
      const over = mouse && shown.filter(({ box: b }) => mouse.x > b.x && mouse.x < b.x + b.w && mouse.y > b.y && mouse.y < b.y + b.h)
        .reduce<(typeof shown)[number] | null>((p, q) => (p && p.box.y + p.box.h > q.box.y + q.box.h ? p : q), null);
      const tops = TOPS.map(css);
      const others = (g: Guest) => shown.filter((o) => o.g !== g).map((o) => o.box);

      const named = new Set<string>();
      for (const { g, box } of shown) {
        if (g.mark !== "!" || g === over?.g) continue;
        named.add(g.id);
        let tag = names.get(g.id);
        if (!tag) names.set(g.id, (tag = new Tag(layer, "tavern-tag tavern-name")));
        const at = placeLabel(box, tag.write([nameOf(g.session)], g.cloak), tag.spot, { room, others: others(g), labels, tops });
        tag.spot = at.spot;
        tag.move(at.box);
        labels.push(at.box);
      }
      for (const [id, tag] of names)
        if (!named.has(id)) {
          tag.remove();
          names.delete(id);
        }

      if (!over) {
        tipOf = "";
        return tip.hide();
      }
      if (tipOf !== over.g.id) tip.spot = -1;
      tipOf = over.g.id;
      const at = placeLabel(over.box, tip.write([nameOf(over.g.session), ...notesOf(over.g, called.get(over.g.session.repo)!)], over.g.cloak), tip.spot, { room, others: others(over.g), labels, tops: [] }, 6);
      tip.spot = at.spot;
      tip.move(at.box);
    },
  };
}
