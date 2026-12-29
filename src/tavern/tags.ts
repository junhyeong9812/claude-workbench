import { boxOf, type Box, petBoxOf } from "./cast/stage";
import { placeLabel } from "./cast/labels";
import { type Cloak, CLOAKS, TABLE_CLOAKS } from "./colors";
import type { RunningSession, Subagent } from "../state/runningSessions";
import { type Guest, type Guests, markOf } from "./guests";
import type { Pet, Pets } from "./pets";
import { ROLE_NAMES, roleOf } from "./roles";
import { isHidden, type Seat, STOOLS, TABLES, tableSet, toScreen } from "./layout";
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
/** 이름표의 테두리 밖으로 이만큼(px)까지 눌린다 — App.css의 `.tavern-plate::after`. */
const PLATE_EDGE = 4;
/** 카운터 이름표에 적는 프로젝트의 수. */
const LISTED = 3;
/** 테이블 위. 이름표가 되도록 덮지 않는다. */
const TOPS: Box[] = TABLES.map((t) => {
  const { x, y } = toScreen(t.a, t.b);
  return { x: x - 20, y: y - 24, w: 40, h: 22 };
});

/** 의자가 차지하는 자리: 바닥에서 등받이 끝까지. 카운터의 의자는 등받이가 없다. */
const chairBox = ({ a, b, h }: Seat, back: number): Box => {
  const { x, y } = toScreen(a, b);
  return { x: x - 9, y: y - h - back, w: 18, h: h + back + 4 };
};

export const hex = (color: number) => `#${color.toString(16).padStart(6, "0")}`;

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
export const nameOf = (session: RunningSession) => oneLine(session.name) || "이름 없는 세션";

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

/** 펫이 맡은 일 한 줄. */
export const jobOf = (agent: Subagent) => oneLine(agent.description) || "맡은 일이 적혀 있지 않습니다";
const STAGES: Record<Pet["stage"], string> = { out: "맡은 일을 하러 가는 중", work: "일하는 중", back: "결과를 가져오는 중", check: "점검받는 중", gone: "떠나는 중" };
/** 주인의 설명과 낭독기의 목록에 적는 펫의 일의 수. */
const JOBS_LISTED = 3;
const listed = (jobs: string[]) => [...jobs.slice(0, JOBS_LISTED), ...(jobs.length > JOBS_LISTED ? [`외 ${jobs.length - JOBS_LISTED}`] : [])];

/** 낭독기가 읽을 세션마다의 한 줄: 프로젝트, 이름, 상태, 마지막 입력, 도는 펫의 수와 맡은 일. */
export function linesOf(sessions: RunningSession[]): string[] {
  const called = repoNames(sessions.map((s) => s.repo));
  return sessions.map((s) => {
    const mark = markOf(s.status);
    const doing = mark ? [] : [s.status === "busy" ? "일하는 중" : "쉬는 중"];
    const prompt = oneLine(s.last_prompt);
    const jobs = s.subagents.filter((a) => a.state === "running").map((a) => `${jobOf(a)}(${ROLE_NAMES[roleOf(a)]})`);
    const pets = jobs.length ? [`펫 ${jobs.length}마리가 일하는 중: ${listed(jobs).join(", ")}`] : [];
    return [called.get(s.repo), nameOf(s), ...doing, ...statesOf(s, mark), prompt ? `마지막 입력: ${prompt}` : NO_PROMPT, ...pets].join(", ");
  });
}

/** 글자 상자 하나. 크기는 글이 바뀔 때만 잰다. */
class Tag {
  protected readonly el: HTMLElement;
  private text = "";
  private size = { w: 0, h: 0 };
  spot = -1;
  constructor(layer: HTMLElement, className: string, kind: "div" | "button" = "div") {
    this.el = document.createElement(kind);
    this.el.className = className;
    this.el.hidden = true;
    // 같은 내용을 목록으로 읽어 주므로 글자뿐인 이름표는 낭독기에 읽히지 않는다
    if (kind === "div") this.el.setAttribute("aria-hidden", "true");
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

type Project = { repo: string; name: string };
/** 누른 이름표: 그 자리를 쓰는 프로젝트들과 색. `shared`면 여럿이 함께 쓰는 카운터다. */
export type Plate = { projects: Project[]; shared: boolean; cloak: Cloak; from: HTMLElement };

/** 주점에 있는 프로젝트마다의 이름. */
const namesIn = (guests: Guests) =>
  repoNames([...guests.tables().flatMap((t) => (t ? [t.repo] : [])), ...guests.counter().repos, ...guests.list().map((g) => g.session.repo)]);
/** 주점에 있는 프로젝트들. 카운터의 것이 먼저다. */
export const projectsIn = (guests: Guests): string[] => [
  ...new Set([...guests.counter().repos, ...guests.tables().flatMap((t) => (t ? [t.repo] : [])), ...guests.sessions().map((s) => s.repo)]),
];
/** 지금 카운터를 함께 쓰는 프로젝트들. */
export function counterProjects(guests: Guests): Project[] {
  const called = namesIn(guests);
  return guests.counter().repos.map((repo) => ({ repo, name: called.get(repo)! }));
}

/** 테이블과 카운터의 이름표. 누르면 그 프로젝트의 겉모습을 고른다. */
class PlateTag extends Tag {
  private projects: Project[] = [];
  constructor(layer: HTMLElement, { cloak, shared }: Pick<Plate, "cloak" | "shared">, press: (plate: Plate) => void) {
    super(layer, "tavern-tag tavern-plate", "button");
    this.el.title = "겉모습 고르기";
    this.el.setAttribute("aria-haspopup", "dialog");
    // 맥의 웹뷰는 설정에 따라 단추에 Tab이 서지 않아, 서는 자리라고 적어 둔다
    this.el.tabIndex = 0;
    this.el.onclick = () => press({ projects: this.projects, shared, cloak, from: this.el });
  }
  name(projects: Project[]) {
    this.projects = projects;
    const label = projects.map((p) => p.name).join(", ");
    if (this.el.getAttribute("aria-label") !== label) this.el.setAttribute("aria-label", label);
  }
}

/** 장면 위의 이름표를 `layer`에 놓는다. 매 프레임 `follow`를 부른다. `press`는 테이블이나 카운터의 이름표를 누르면 불린다. */
export function createTags(layer: HTMLElement, press: (plate: Plate) => void) {
  const plates = PLATES.map(({ cloak }, i) => new PlateTag(layer, { cloak, shared: i === TABLES.length }, press));
  const names = new Map<string, Tag>();
  const owners = new Map<string, Tag>();
  const tip = new Tag(layer, "tavern-tag tavern-tip");
  let tipOf = "";
  type Shown = { id: string; g?: Guest; p?: Pet; box: Box };
  /** 마지막 프레임에 화면에 있던 이들과 그 자리(CSS px). */
  let shown: Shown[] = [];
  /** 마지막 프레임의 테이블과 카운터 이름표의 자리. */
  let pressable: Box[] = [];
  /** 마지막 프레임의 의자. `place`는 테이블의 차례이고, 카운터면 `TABLES.length`다. */
  let chairs: { place: number; box: Box }[] = [];
  /** 떠나는 펫의 자리. 이름도 설명도 없지만 그 밑의 의자를 가린다. */
  let leaving: Box[] = [];
  const isIn = ({ x, y }: { x: number; y: number }, b: Box, edge = 0) => x > b.x - edge && x < b.x + b.w + edge && y > b.y - edge && y < b.y + b.h + edge;
  const isPlate = (at: { x: number; y: number }) => pressable.some((b) => isIn(at, b, PLATE_EDGE));
  /** 그 자리에 있는 이. 겹쳐 있으면 더 앞(아래)에 선 이. 이름표를 누를 자리에서는 밑에 누가 있어도 없는 것으로 친다. */
  const whoIsAt = (at: { x: number; y: number }) => {
    if (isPlate(at)) return null;
    return shown.filter((s) => isIn(at, s.box)).reduce<Shown | null>((p, q) => (p && p.box.y + p.box.h > q.box.y + q.box.h ? p : q), null);
  };

  return {
    /** `layer` 안의 자리(CSS px)에 있는 모험가. 이름표나 펫이 그 앞에 있으면 없다. */
    guestAt: (at: { x: number; y: number }): Guest | undefined => whoIsAt(at)?.g,
    /** 그 자리에 있는 빈 의자의 테이블(카운터면 `TABLES.length`). 이름표나, 떠나는 이라도 누가 그 앞에 있으면 없다. */
    chairAt(at: { x: number; y: number }): number | undefined {
      if (isPlate(at) || whoIsAt(at) || leaving.some((b) => isIn(at, b))) return undefined;
      return chairs.find((c) => isIn(at, c.box))?.place;
    },
    /**
     * `mouse`는 `layer` 안의 자리(CSS px). 밖이면 null.
     * 마우스를 올린 이와 이을 짝을 돌려준다: 주인이면 그의 펫 모두, 펫이면 그 주인.
     */
    follow(guests: Guests, pets: Pets, frame: Frame, mouse: { x: number; y: number } | null): { g: Guest; p: Pet }[] {
      const css = (b: Box): Box => ({ x: frame.x + b.x * frame.scale, y: frame.y + b.y * frame.scale, w: b.w * frame.scale, h: b.h * frame.scale });
      const room: Box = { x: 2, y: 2, w: layer.clientWidth - 4, h: layer.clientHeight - 4 };

      const tables = guests.tables();
      const counter = guests.counter();
      const list = guests.list();
      const called = namesIn(guests);
      const labels: Box[] = [];
      plates.forEach((plate, i) => {
        const used = i < tables.length ? tables[i] && { repos: [tables[i].repo], extra: tables[i].extra } : counter;
        if (!used?.repos.length) return plate.hide();
        plate.name(used.repos.map((repo) => ({ repo, name: called.get(repo)! })));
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
      pressable = [...labels];

      const sessions = new Map(guests.sessions().map((s) => [s.session_id, s]));
      const troop = pets.list().filter((p) => p.stage !== "gone" && sessions.has(p.owner));
      const { seen } = frame;
      shown = [
        ...list.filter((g) => !isHidden(g.at)).map((g): Shown => ({ id: g.id, g, box: boxOf(g) })),
        ...troop.filter((p) => !isHidden(p.at)).map((p): Shown => ({ id: p.id, p, box: petBoxOf(p) })),
      ]
        .filter(({ box: b }) => b.x + b.w / 2 > seen.x && b.x + b.w / 2 < seen.x + seen.w && b.y + b.h * 0.7 < seen.y + seen.h)
        .map((s) => ({ ...s, box: css(s.box) }));
      leaving = pets.list().filter((p) => !troop.includes(p)).map((p) => css(petBoxOf(p)));
      chairs = [...tables.map((t, i) => tableSet(TABLES[i], t?.seats ?? 4).seats), STOOLS].flatMap((seats, place) =>
        seats.map((s) => ({ place, box: css(chairBox(s, place < TABLES.length ? 13 : 1)) })),
      );
      const over = mouse && whoIsAt(mouse);
      const tops = TOPS.map(css);
      const others = (id: string) => shown.filter((o) => o.id !== id).map((o) => o.box);
      const tagFor = (tags: Map<string, Tag>, id: string, className: string) => {
        const tag = tags.get(id) ?? new Tag(layer, `tavern-tag ${className}`);
        tags.set(id, tag);
        return tag;
      };
      const drop = (tags: Map<string, Tag>, kept: Set<string>) => {
        for (const [id, tag] of tags)
          if (!kept.has(id)) {
            tag.remove();
            tags.delete(id);
          }
      };

      // 펫의 주인 이름은 늘 펫의 발밑에 있고, 모험가의 이름이 비켜 간다
      const owned = new Set<string>();
      for (const { p, box } of shown) {
        if (!p) continue;
        owned.add(p.id);
        const tag = tagFor(owners, p.id, "tavern-owner");
        const { w, h } = tag.write([nameOf(sessions.get(p.owner)!)], p.cloak);
        const [y, middle] = [Math.min(room.y + room.h - h, box.y + box.h), box.x + box.w / 2];
        let x = middle - w / 2;
        // 옆에 선 펫의 몸을 덮으면 반대쪽으로 민다. 걷는 펫은 잠깐 지나갈 뿐이라 보지 않는다
        if (!p.walking)
          for (const { p: o, box: b } of shown) {
            if (!o || o === p || o.walking || b.y >= y + h || b.y + b.h <= y || b.x >= x + w || b.x + b.w <= x) continue;
            x = b.x + b.w / 2 < middle ? b.x + b.w : b.x - w;
          }
        const at = { x: Math.max(room.x, Math.min(room.x + room.w - w, x)), y, w, h };
        tag.move(at);
        labels.push(at);
      }
      drop(owners, owned);

      const masters = new Set(troop.map((p) => p.owner));
      const named = new Set<string>();
      for (const { g, box } of shown) {
        if (!g || (g.mark !== "!" && !masters.has(g.id)) || g === over?.g) continue;
        named.add(g.id);
        const tag = tagFor(names, g.id, "tavern-name");
        const at = placeLabel(box, tag.write([nameOf(g.session)], g.cloak), tag.spot, { room, others: others(g.id), labels, tops });
        tag.spot = at.spot;
        tag.move(at.box);
        labels.push(at.box);
      }
      drop(names, named);

      if (!over) {
        tipOf = "";
        tip.hide();
        return [];
      }
      const { id, g, p, box } = over;
      if (tipOf !== id) tip.spot = -1;
      tipOf = id;
      const mine = g ? troop.filter((o) => o.owner === g.id) : [];
      const lines = g
        ? [nameOf(g.session), ...notesOf(g, called.get(g.session.repo)!), ...(mine.length ? [`펫 ${mine.length}마리`, ...listed(mine.map((o) => `· ${jobOf(o.agent)}`))] : [])]
        : [jobOf(p!.agent), `${nameOf(sessions.get(p!.owner)!)}의 펫`, `${ROLE_NAMES[p!.role]} · ${STAGES[p!.stage]}`];
      const at = placeLabel(box, tip.write(lines, (g ?? p!).cloak), tip.spot, { room, others: others(id), labels, tops: [] }, 6);
      tip.spot = at.spot;
      tip.move(at.box);
      if (g) return mine.map((p) => ({ g, p }));
      const owner = list.find((o) => o.id === p!.owner);
      return owner ? [{ g: owner, p: p! }] : [];
    },
  };
}
