import { type KeyboardEvent, useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { type Job, JOB_NAMES, JOBS } from "./cast/adventurer";
import { PET_GROUPS, PET_NAMES, type Species } from "./cast/pet";
import { pictureOf, pictureOfPet, WORK } from "./cast/stage";
import { type Cloak, CLOAKS } from "./colors";
import { chooseLook, type Look, lookOf, unsavedWhy, watchLooks } from "./looks";
import { Portrait } from "./Portrait";
import { type Role, ROLE_NAMES, ROLES, speciesOf } from "./roles";
import { hex, type Plate } from "./tags";

/** 고르는 칸: 캐릭터와 역할마다의 펫. */
type Slot = "job" | Role;
const SLOTS: Slot[] = ["job", ...ROLES];

const drawJob = (job: Job, cloak: Cloak) => pictureOf({ job, cloak, hair: 1, facing: "a+" }, { act: "stand", step: 0, armed: true });
/** 자동은 여섯 직업을 번갈아 보인다. */
const drawJobs = (job: Job | undefined, cloak: Cloak) => (job ? [job] : JOBS).map((j) => drawJob(j, cloak));

/** 이름에 `text`가 든 동물만 남긴 묶음. 한글은 치는 동안 끝 글자가 아직 다른 글자라, 맞는 것이 없으면 마지막 낱자를 빼고 찾는다. */
export function findPets(text: string): typeof PET_GROUPS {
  const letters = (s: string) => s.replace(/\s/g, "").toLowerCase().normalize("NFD");
  const wanted = letters(text);
  const find = (part: string) =>
    PET_GROUPS.map((g) => ({ ...g, species: g.species.filter((s) => letters(PET_NAMES[s]).includes(part)) })).filter((g) => g.species.length);
  const found = find(wanted);
  return found.length || wanted.length < 2 ? found : find(wanted.slice(0, -1));
}

/** 이름표를 누른 프로젝트의 겉모습을 고르는 창. 고르면 바로 저장되고 주점에 나타난다. */
export function LookDialog({ plate, onClose }: { plate: Plate; onClose: () => void }) {
  const { projects, cloak, from } = plate;
  const id = useId();
  const [repo, setRepo] = useState(projects[0].repo);
  const [slot, setSlot] = useState<Slot>("job");
  const look = useSyncExternalStore(watchLooks, () => lookOf(repo));
  const why = useSyncExternalStore(watchLooks, () => unsavedWhy(repo));
  const dialogRef = useRef<HTMLDialogElement>(null);
  /** 누른 테이블을 가리지 않는 쪽. */
  const [side] = useState(() => {
    const { left, width } = from.getBoundingClientRect();
    return left + width / 2 > window.innerWidth / 2 ? "left" : "right";
  });

  const focusTab = () => dialogRef.current?.querySelector<HTMLElement>("[role=tab][aria-selected=true]")?.focus();
  useLayoutEffect(() => {
    if (!dialogRef.current!.open) dialogRef.current!.showModal();
    focusTab();
  }, []);
  // 맥의 웹뷰는 누른 단추에 초점을 주지 않아서, 돌아갈 곳을 창이 스스로 알지 못한다
  useEffect(() => () => from.focus(), [from]);

  /** 기본값은 고르지 않은 것으로 둔다. */
  const choose = (value: Job | Species | undefined) => {
    const { [slot]: _, ...rest } = lookOf(repo);
    chooseLook(repo, value ? { ...rest, [slot]: value } : rest);
  };

  return (
    <dialog
      ref={dialogRef}
      className={`tavern-look tavern-look-${side}`}
      aria-labelledby={`${id}title ${id}project`}
      onClose={onClose}
      // 앱의 단축키가 창 뒤에서 움직이지 않게 한다
      onKeyDown={(e) => e.stopPropagation()}
      onMouseDown={(e) => {
        const r = e.currentTarget.getBoundingClientRect();
        const outside = e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
        if (e.target !== e.currentTarget || !outside) return;
        e.preventDefault(); // 초점이 누른 곳으로 가지 않고 이름표로 돌아간다
        onClose();
      }}
    >
      <header className="tavern-look-head">
        <i style={{ background: hex(CLOAKS[cloak][2]) }} />
        <h2 id={`${id}title`}>겉모습 고르기</h2>
        {projects.length > 1 ? (
          <select id={`${id}project`} className="tavern-look-project" aria-label="프로젝트" title={repo} value={repo} onChange={(e) => setRepo(e.target.value)}>
            {projects.map((p) => (
              <option key={p.repo} value={p.repo}>
                {p.name}
              </option>
            ))}
          </select>
        ) : (
          <span id={`${id}project`} className="tavern-look-project" title={repo}>
            {projects[0].name}
          </span>
        )}
        <button className="toolbar-btn" onClick={onClose}>
          닫기
        </button>
      </header>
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
    </dialog>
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
              frames={() =>
                s === "job" || !species ? drawJobs(look.job, cloak) : [0, 1, 2, 3].map((step) => pictureOfPet({ species, cloak, facing: "a+" }, { ...WORK[s], step }))
              }
              w={46}
              h={46}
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
        <input className="search-input" type="search" placeholder="동물 이름" aria-label="동물 이름으로 찾기" value={text} onChange={(e) => setText(e.target.value)} />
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
