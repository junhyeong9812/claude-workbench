import { type KeyboardEvent, useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { type Job, JOB_NAMES, JOBS } from "./cast/adventurer";
import { PET_GROUPS, PET_NAMES, type Species } from "./cast/pet";
import type { Picture } from "./cast/dots";
import { pictureOf, pictureOfPet, WORK } from "./cast/stage";
import type { Cloak } from "./colors";
import { strokes } from "./hangul";
import { chooseLook, type Look, lookOf, unsavedWhy, watchLooks } from "./looks";
import { Portrait } from "./Portrait";
import { type Role, ROLE_NAMES, ROLES, speciesOf } from "./roles";
import type { Plate } from "./tags";
import { TavernDialog } from "./TavernDialog";

/** 고르는 칸: 캐릭터와 역할마다의 펫. */
type Slot = "job" | Role;
const SLOTS: Slot[] = ["job", ...ROLES];

const drawJob = (job: Job, cloak: Cloak) => pictureOf({ job, cloak, hair: 1, facing: "a+" }, { act: "stand", step: 0, armed: true });
/** 자동은 여섯 직업을 번갈아 보인다. */
const drawJobs = (job: Job | undefined, cloak: Cloak) => (job ? [job] : JOBS).map((j) => drawJob(j, cloak));

/** 이름에 `text`가 든 동물만 남긴 묶음. */
export function findPets(text: string): typeof PET_GROUPS {
  const wanted = strokes(text);
  return PET_GROUPS.map((g) => ({ ...g, species: g.species.filter((s) => strokes(PET_NAMES[s]).includes(wanted)) })).filter((g) => g.species.length);
}

/** 위쪽 칸에 번갈아 보이는 그림들: 고른 캐릭터(자동이면 모두), 또는 고른 펫이 일하는 모습. */
export const slotFrames = (slot: Slot, look: Look, cloak: Cloak): Picture[] =>
  slot === "job"
    ? drawJobs(look.job, cloak)
    : [0, 1, 2, 3].map((step) => pictureOfPet({ species: look[slot] ?? speciesOf(slot), cloak, facing: "a+" }, { ...WORK[slot], step }));
/** 위쪽 칸의 그림 크기(장면 px). 종이를 펴 놓고 보는 모습이 가장 넓다. */
export const SLOT_SIZE: Record<Slot, { w: number; h: number }> = {
  job: { w: 46, h: 48 },
  scout: { w: 46, h: 48 },
  review: { w: 54, h: 48 },
  build: { w: 46, h: 48 },
};

/** 이름표를 누른 프로젝트의 겉모습을 고르는 창. 고르면 바로 저장되고 주점에 나타난다. */
export function LookDialog({ plate, projects = plate.projects, onClose }: {
  plate: Plate;
  /** 지금 그 자리에 있는 프로젝트들. 누른 뒤에 모두 떠났으면 비어 있다. */
  projects?: Plate["projects"];
  onClose: () => void;
}) {
  const { shared, cloak, from } = plate;
  const id = useId();
  const [picked, setPicked] = useState(plate.projects[0]);
  const { repo } = picked;
  const [slot, setSlot] = useState<Slot>("job");
  const look = useSyncExternalStore(watchLooks, () => lookOf(repo));
  const why = useSyncExternalStore(watchLooks, () => unsavedWhy(repo));
  const [pressedX] = useState(() => {
    const { left, width } = from.getBoundingClientRect();
    return left + width / 2;
  });
  /** 고르던 프로젝트는 그새 떠났어도 남긴다. */
  const choices = projects.some((p) => p.repo === repo) ? projects : [picked, ...projects];

  const focusTab = () => document.getElementById(`${id}${slot}`)?.focus();
  useLayoutEffect(focusTab, []);

  /** 기본값은 고르지 않은 것으로 둔다. */
  const choose = (value: Job | Species | undefined) => {
    const { [slot]: _, ...rest } = lookOf(repo);
    chooseLook(repo, value ? { ...rest, [slot]: value } : rest);
  };

  return (
    <TavernDialog
      title="겉모습 고르기"
      subject={
        shared ? (
          <select aria-label="프로젝트" title={repo} value={repo} onChange={(e) => setPicked(choices.find((p) => p.repo === e.target.value)!)}>
            {choices.map((p) => (
              <option key={p.repo} value={p.repo}>
                {p.name}
              </option>
            ))}
          </select>
        ) : (
          <span title={repo}>{picked.name}</span>
        )
      }
      cloak={cloak}
      pressedX={pressedX}
      from={from}
      className="tavern-look"
      onClose={onClose}
    >
      <Slots id={id} look={look} cloak={cloak} slot={slot} onSlot={setSlot} />
      <div className="tavern-look-panel" role="tabpanel" id={`${id}panel`} aria-labelledby={`${id}${slot}`}>
        {slot === "job" ? (
          <JobChoices look={look} cloak={cloak} onChoose={choose} />
        ) : (
          <PetChoices key={`${slot} ${repo}`} role={slot} look={look} cloak={cloak} onChoose={choose} />
        )}
      </div>
      <footer className="tavern-look-foot">
        {why === null ? (
          <span>고르면 이 프로젝트에 바로 적용됩니다.</span>
        ) : (
          <span className="tavern-look-unsaved" role="alert">
            저장하지 못했습니다. 앱을 끄면 고른 것이 사라집니다. 다른 것을 고르면 다시 저장합니다. ({why})
          </span>
        )}
        <button
          className="toolbar-btn"
          disabled={!Object.keys(look).length}
          onClick={() => {
            chooseLook(repo, {});
            focusTab(); // 이 단추는 누를 수 없게 되어 초점을 잃는다
          }}
        >
          모두 기본값으로
        </button>
      </footer>
    </TavernDialog>
  );
}

/** 칸마다 지금 고른 것. 누르면 아래에서 그 칸을 고른다. */
function Slots({ id, look, cloak, slot, onSlot }: { id: string; look: Look; cloak: Cloak; slot: Slot; onSlot: (slot: Slot) => void }) {
  const [beat, setBeat] = useState(0);
  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const timer = window.setInterval(() => setBeat((n) => n + 1), 500);
    return () => window.clearInterval(timer);
  }, []);
  const move = (e: KeyboardEvent<HTMLDivElement>) => {
    const at = SLOTS.indexOf(slot);
    const to = { ArrowLeft: at - 1, ArrowRight: at + 1, Home: 0, End: SLOTS.length - 1 }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    const next = (to + SLOTS.length) % SLOTS.length;
    onSlot(SLOTS[next]);
    e.currentTarget.querySelectorAll<HTMLElement>("[role=tab]")[next].focus();
  };
  return (
    <div className="tavern-look-slots" role="tablist" aria-label="고를 것" onKeyDown={move}>
      {SLOTS.map((s) => {
        const species = s === "job" ? undefined : (look[s] ?? speciesOf(s));
        const name = species ? PET_NAMES[species] : look.job ? JOB_NAMES[look.job] : "자동";
        return (
          <button key={s} id={`${id}${s}`} role="tab" aria-selected={s === slot} aria-controls={`${id}panel`} tabIndex={s === slot ? 0 : -1} onClick={() => onSlot(s)}>
            <b>{s === "job" ? "캐릭터" : ROLE_NAMES[s]}</b>
            <Portrait
              of={`${s} ${name} ${cloak}`}
              frames={() => slotFrames(s, look, cloak)}
              {...SLOT_SIZE[s]}
              beat={beat}
            />
            <span>
              {name}{" "}
              {!look[s] && <small>기본</small>}
            </span>
          </button>
        );
      })}
    </div>
  );
}

function JobChoices({ look, cloak, onChoose }: { look: Look; cloak: Cloak; onChoose: (job: Job | undefined) => void }) {
  const name = useId();
  return (
    <div className="tavern-look-list" role="radiogroup" aria-label="캐릭터" onKeyDown={moveByRow}>
      <p>고르면 이 프로젝트의 세션이 모두 그 캐릭터가 됩니다. 자동은 세션마다 다릅니다.</p>
      <div className="tavern-look-jobs">
        {[undefined, ...JOBS].map((job) => (
          <Choice key={job ?? "auto"} group={name} name={job ? JOB_NAMES[job] : "자동"} usual={!job} checked={look.job === job} onChoose={() => onChoose(job)}>
            {job ? <Portrait of={`${job} ${cloak}`} frames={() => drawJobs(job, cloak)} w={40} h={46} /> : (
              <span className="tavern-look-auto">
                {JOBS.slice(0, 4).map((j) => (
                  <Portrait key={j} of={`${j} ${cloak}`} frames={() => drawJobs(j, cloak)} w={40} h={46} scale={1} />
                ))}
              </span>
            )}
          </Choice>
        ))}
      </div>
    </div>
  );
}

function PetChoices({ role, look, cloak, onChoose }: { role: Role; look: Look; cloak: Cloak; onChoose: (species: Species | undefined) => void }) {
  const name = useId();
  const listRef = useRef<HTMLDivElement>(null);
  const [text, setText] = useState("");
  const usual = speciesOf(role);
  const groups = findPets(text);
  const count = groups.reduce((n, g) => n + g.species.length, 0);
  useLayoutEffect(() => {
    listRef.current!.querySelector("input:checked")?.scrollIntoView({ block: "center" });
  }, []);
  return (
    <>
      <div className="tavern-look-find">
        {/* type="search"면 맥의 웹뷰가 Esc를 칸을 비우는 데 써서 창이 닫히지 않는다 */}
        <input className="search-input" type="text" placeholder="동물 이름" aria-label="동물 이름으로 찾기" value={text} onChange={(e) => setText(e.target.value)} />
        <span role="status">{count ? `${count}마리` : "없음"}</span>
      </div>
      <div className="tavern-look-groups" role="group" aria-label="묶음으로 가기">
        {groups.map((g, i) => (
          <button
            key={g.name}
            className="git-mini"
            onClick={() => {
              const section = listRef.current!.querySelectorAll("section")[i];
              section.scrollIntoView({ block: "start" });
              section.querySelector("input")!.focus({ preventScroll: true });
            }}
          >
            {g.name}
          </button>
        ))}
      </div>
      <div ref={listRef} className="tavern-look-list" role="radiogroup" aria-label={`${ROLE_NAMES[role]} 펫`} onKeyDown={moveByRow}>
        {!count && <p>이름에 ‘{text.trim()}’ 글자가 든 동물이 없습니다.</p>}
        {groups.map((g) => (
          <section key={g.name} role="group" aria-label={g.name}>
            <h3>{g.name}</h3>
            <div className="tavern-look-pets">
              {g.species.map((s) => (
                <Choice key={s} group={name} name={PET_NAMES[s]} usual={s === usual} checked={(look[role] ?? usual) === s} onChoose={() => onChoose(s === usual ? undefined : s)}>
                  <Portrait of={`${s} ${cloak}`} frames={() => [pictureOfPet({ species: s, cloak, facing: "a+" }, { act: "stand", step: 0 })]} w={34} h={40} />
                </Choice>
              ))}
            </div>
          </section>
        ))}
      </div>
    </>
  );
}

function Choice({ group, name, usual, checked, onChoose, children }: { group: string; name: string; usual: boolean; checked: boolean; onChoose: () => void; children: React.ReactNode }) {
  return (
    <label className={`tavern-look-choice${checked ? " tavern-look-on" : ""}`}>
      <input type="radio" name={group} checked={checked} onChange={onChoose} />
      {children}
      <span>{name}</span>{" "}
      {usual && <small>기본</small>}
    </label>
  );
}

/** 위아래 화살표로 바로 윗줄과 아랫줄의 가장 가까운 칸을 고른다. 왼쪽과 오른쪽은 브라우저가 옮긴다. */
function moveByRow(e: KeyboardEvent<HTMLDivElement>) {
  if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
  e.preventDefault();
  const down = e.key === "ArrowDown" ? 1 : -1;
  const here = (e.target as HTMLElement).getBoundingClientRect();
  let best: { cost: number; radio?: HTMLInputElement } = { cost: Infinity };
  for (const radio of e.currentTarget.querySelectorAll<HTMLInputElement>("input[type=radio]")) {
    const { left, top } = radio.getBoundingClientRect();
    const rows = (top - here.top) * down;
    const cost = rows * 1000 + Math.abs(left - here.left);
    if (rows > 1 && cost < best.cost) best = { cost, radio };
  }
  best.radio?.focus();
  best.radio?.click();
}
