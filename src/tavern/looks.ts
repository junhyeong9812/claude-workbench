import { errText } from "../utils/error";
import { type Job, JOBS } from "./cast/adventurer";
import { SPECIES, type Species } from "./cast/pet";
import { type Role, ROLES } from "./roles";

/** 프로젝트 하나에서 고른 겉모습: 캐릭터와, 역할마다의 동물. 고르지 않은 칸은 없고, 그 칸은 기본 모습이다. */
export type Look = { job?: Job } & Partial<Record<Role, Species>>;

const KEY = "tavernLooks";
/** 고른 것이 없는 프로젝트의 겉모습. 화면이 바뀐 것을 견줄 수 있게 늘 같은 객체다. */
const USUAL: Look = {};

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null;

/** 이 PC에 저장된 것 그대로. 읽지 못하면 비어 있다. */
function saved(): Map<string, unknown> {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(KEY) ?? "{}");
    return new Map(isRecord(v) ? Object.entries(v) : []);
  } catch {
    return new Map();
  }
}
/** 쓸 수 있는 칸만 남긴다. */
function usable(v: unknown): Look {
  const look: Look = {};
  if (!isRecord(v)) return look;
  if (JOBS.includes(v.job as Job)) look.job = v.job as Job;
  for (const role of ROLES) if (SPECIES.includes(v[role] as Species)) look[role] = v[role] as Species;
  return look;
}

/** 골랐지만 저장하지 못한 것과 그 까닭. 다음에 고를 때 함께 다시 저장한다. */
const unsaved = new Map<string, { look: Look; why: string }>();
let looks = new Map<string, Look>();
const watchers = new Set<() => void>();
function show(rows: Map<string, unknown>) {
  looks = new Map([...rows].map(([repo, v]) => [repo, usable(v)]));
  for (const [repo, { look }] of unsaved) looks.set(repo, look);
  for (const tell of watchers) tell();
}
show(saved());
// 앱의 다른 창에서 고른 것
window.addEventListener("storage", (e) => {
  if (e.key === KEY || e.key === null) show(saved());
});

/** 프로젝트(세션의 `repo`)에서 고른 겉모습. 저장된 값 가운데 쓸 수 없는 칸은 고르지 않은 것으로 본다. */
export const lookOf = (repo: string): Look => looks.get(repo) ?? USUAL;

/** 그 프로젝트의 겉모습을 통째로 바꾸고 이 PC에 저장한다. `{}`이면 기본으로 되돌린다. */
export function chooseLook(repo: string, look: Look): void {
  unsaved.set(repo, { look, why: "" });
  // 저장은 모든 창이 함께 쓴다. 그새 다른 창이 고른 것을 지우지 않게 새로 읽어 이 프로젝트의 것만 바꾼다
  const rows = saved();
  for (const [r, { look }] of unsaved) {
    if (Object.keys(look).length) rows.set(r, look);
    else rows.delete(r);
  }
  try {
    localStorage.setItem(KEY, JSON.stringify(Object.fromEntries(rows)));
    unsaved.clear();
  } catch (e) {
    for (const row of unsaved.values()) row.why = errText(e);
  }
  show(rows);
}

/** 그 프로젝트에서 고른 것을 저장하지 못한 까닭. 저장되어 있으면 null. */
export const unsavedWhy = (repo: string): string | null => unsaved.get(repo)?.why ?? null;

/** 고른 것이 바뀔 때마다 부른다. 돌려준 것을 부르면 그만둔다. */
export function watchLooks(tell: () => void): () => void {
  watchers.add(tell);
  return () => {
    watchers.delete(tell);
  };
}
