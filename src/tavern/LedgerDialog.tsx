import { Component, createRef, type ReactNode, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { AGENT_BADGE, KIND_LABEL } from "../components/TimelineView";
import { fetchSubagentRecord, type RunningSession, type Subagent, type SubagentRecord } from "../state/runningSessions";
import type { TimelineItem } from "../types";
import { errText } from "../utils/error";
import { pictureOfPet } from "./cast/stage";
import type { Cloak } from "./colors";
import { strokes } from "./hangul";
import { lookOf, watchLooks } from "./looks";
import { Portrait } from "./Portrait";
import { type Role, ROLE_NAMES, roleOf, ROLES, speciesOf } from "./roles";
import { jobOf, nameOf, repoNames } from "./tags";
import { TavernDialog } from "./TavernDialog";

/** 처음에 보이는 줄의 수이자, 더 볼 때마다 늘어나는 수. */
const PAGE = 50;
/** 한 줄의 내역에서 한 번에 보이는 한 일의 수. */
const CALLS = 200;

type State = Subagent["state"];
const STATE_NAMES: Record<State, string> = { running: "하는 중", finished: "끝남", stopped: "중단됨" };
const STATES = Object.keys(STATE_NAMES) as State[];
const CALL_STATES: Record<string, string> = { pending: "기다리는 중", in_progress: "하는 중", completed: "됨", failed: "실패", canceled: "취소됨" };

type Props = {
  /** 마지막으로 읽은 세션 전부. 2초마다 새것으로 바뀐다. */
  sessions: RunningSession[];
  /** 수첩의 주인인 세션의 `session_id`. */
  owner: string;
  /** 세션 목록을 새로 읽지 못한 까닭. 읽었으면 null. */
  failed: string | null;
  onClose: () => void;
  /** 프로젝트의 색. */
  cloak?: Cloak;
  /** 누른 곳의 가로 자리(창 안의 CSS px). */
  pressedX?: number;
  /** 닫으면 초점이 돌아갈 곳. 그림을 눌러 열었으면 없다. */
  from?: HTMLElement | null;
};

/** 모험가 하나가 맡긴 일의 목록. 한 줄은 단추 하나이고, 누르면 그 서브에이전트가 한 일과 마지막 답이 나온다. */
export const LedgerDialog = (props: Props) => <Ledger key={props.owner} {...props} />;

function Ledger({ sessions, owner, failed, onClose, cloak = "red", pressedX = 0, from = null }: Props) {
  const id = useId();
  const now = sessions.find((s) => s.session_id === owner);
  /** 마지막으로 제대로 읽은 것. 세션이 끝나거나 읽지 못해도 남는다. */
  const [kept, setKept] = useState(now);
  if (now && now !== kept && !now.subagents_error) setKept(now);

  const [text, setText] = useState("");
  const [role, setRole] = useState<Role | "">("");
  const [state, setState] = useState<State | "">("");
  const [open, setOpen] = useState<string | null>(null);
  const agents = kept?.subagents;
  const jobs = useMemo(() => inOrder(agents ?? []), [agents]);
  const matching = useMemo(
    () => findJobs(jobs.filter((a) => (!role || roleOf(a) === role) && (!state || a.state === state)), text),
    [jobs, role, state, text],
  );
  // 펼친 줄은 읽는 사이에 상태가 바뀌어 거르는 조건에서 벗어나도 남는다
  const found = useMemo(() => {
    const kept = new Set(matching);
    return jobs.filter((a) => kept.has(a) || a.agent_id === open);
  }, [jobs, matching, open]);

  const asked = JSON.stringify([role, state, text]);
  /** 보이는 마지막 줄. 위에 새 줄이 생겨도 보던 줄이 목록에서 밀려나지 않게 수가 아니라 줄로 기억한다. */
  const [end, setEnd] = useState({ asked, last: found[PAGE - 1]?.agent_id });
  if (end.asked !== asked) {
    setEnd({ asked, last: matching[PAGE - 1]?.agent_id });
    if (!matching.some((a) => a.agent_id === open)) setOpen(null);
  }
  const placeOf = (agentId: string | null | undefined) => found.findIndex((a) => a.agent_id === agentId) + 1;
  const count = Math.min(found.length, Math.max(PAGE, placeOf(end.last), placeOf(open)));
  const rest = found.length - count;

  const listRef = useRef<HeldList>(null);
  const showMore = () => {
    setEnd({ asked, last: found[Math.min(found.length, count + PAGE) - 1].agent_id });
    // 다 보이면 이 단추가 사라지므로, 새로 보인 첫 줄에서 이어 가게 한다
    if (rest <= PAGE) requestAnimationFrame(() => listRef.current?.focusRow(count));
  };

  const [reading, readAgain] = useRecord(kept, jobs.find((a) => a.agent_id === open));
  const look = useSyncExternalStore(watchLooks, () => lookOf(kept?.repo ?? ""));
  const notice = noticeOf(!now, failed, now?.subagents_error, jobs.length > 0);

  const findRef = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => findRef.current?.focus(), []);

  return (
    <TavernDialog
      title="의뢰 수첩"
      subject={kept && <span title={kept.repo}>{`${nameOf(kept)} · ${repoNames([...sessions.map((s) => s.repo), kept.repo]).get(kept.repo)}`}</span>}
      cloak={cloak}
      pressedX={pressedX}
      from={from}
      className="tavern-ledger"
      onClose={onClose}
    >
      {jobs.length > 0 && (
        <div className="tavern-ledger-find">
          {/* type="search"면 맥의 웹뷰가 Esc를 칸을 비우는 데 써서 창이 닫히지 않는다 */}
          <input ref={findRef} className="search-input" type="text" placeholder="맡은 일" aria-label="맡은 일의 낱말로 찾기" value={text} onChange={(e) => setText(e.target.value)} />
          <select aria-label="역할" value={role} onChange={(e) => setRole(e.target.value as Role | "")}>
            <option value="">모든 역할</option>
            {ROLES.map((r) => (
              <option key={r} value={r}>
                {ROLE_NAMES[r]}
              </option>
            ))}
          </select>
          <select aria-label="상태" value={state} onChange={(e) => setState(e.target.value as State | "")}>
            <option value="">모든 상태</option>
            {STATES.map((s) => (
              <option key={s} value={s}>
                {STATE_NAMES[s]}
              </option>
            ))}
          </select>
          <span role="status">{found.length.toLocaleString()}개</span>
        </div>
      )}
      <HeldList ref={listRef} asked={asked} open={open}>
        {!found.length && (jobs.length > 0 || !notice) && <p>{jobs.length ? "찾는 일이 없습니다." : "이 세션이 맡긴 일이 없습니다."}</p>}
        <ul className="tavern-ledger-rows">
          {found.slice(0, count).map((a) => {
            const isOpen = a.agent_id === open;
            const species = look[roleOf(a)] ?? speciesOf(roleOf(a));
            return (
              <li key={a.agent_id} data-row={a.agent_id} data-place={sortKey(a)}>
                <button tabIndex={0} className="tavern-ledger-row" aria-expanded={isOpen} aria-controls={isOpen ? `${id}record` : undefined} onClick={() => setOpen(isOpen ? null : a.agent_id)}>
                  <Portrait of={`${species} ${cloak}`} frames={() => [pictureOfPet({ species, cloak, facing: "a+" }, { act: "stand", step: 0 })]} w={34} h={40} scale={1} />
                  <span className="tavern-ledger-job">{jobOf(a)}</span>{" "}
                  <span className="tavern-ledger-notes">
                    <b className={`tavern-ledger-${a.state}`}>{STATE_NAMES[a.state]}</b> <span>{ROLE_NAMES[roleOf(a)]}</span> <When at={a.active_at} />
                  </span>
                </button>
                {isOpen && (
                  <div id={`${id}record`} className="tavern-ledger-record">
                    <Record state={a.state} reading={reading?.id === a.agent_id ? reading : undefined} onAgain={readAgain} />
                  </div>
                )}
              </li>
            );
          })}
        </ul>
        {rest > 0 && (
          <button tabIndex={0} className="timeline-more" onClick={showMore}>
            {Math.min(PAGE, rest)}개 더 보기 (남은 일 {rest.toLocaleString()}개)
          </button>
        )}
      </HeldList>
      {/* 아래에 두어, 알림이 나타나도 읽던 줄이 밀리지 않는다 */}
      <div className="tavern-ledger-notice" role="status">
        {notice}
      </div>
    </TavernDialog>
  );
}

function noticeOf(ended: boolean, failed: string | null, unread: string | undefined, some: boolean): string | null {
  const last = some ? " 마지막으로 읽은 목록입니다." : "";
  if (ended) return `세션이 끝났습니다.${last}`;
  if (failed !== null) return `세션을 읽지 못했습니다.${last} (${failed})`;
  if (unread !== undefined) return `이 세션이 맡긴 일을 읽지 못했습니다.${last} (${unread})`;
  return null;
}

/** 줄의 차례를 정하는 값. 하는 중인 일은 움직일 때마다 자리를 바꾸지 않게 시각을 보지 않는다. */
const sortKey = (a: Subagent) => (a.state === "running" ? "running" : String(a.active_at));
/** 하는 중인 일이 맨 위이고 나머지는 최근 순이다. */
function inOrder(agents: Subagent[]): Subagent[] {
  const time = (a: Subagent) => (a.state === "running" ? Infinity : a.active_at);
  return [...agents].sort((a, b) => (time(a) === time(b) ? (a.agent_id < b.agent_id ? -1 : 1) : time(b) - time(a)));
}

/** 맡은 일에 낱말이 모두 든 것. */
function findJobs(jobs: Subagent[], text: string): Subagent[] {
  const words = text.split(/\s+/).filter(Boolean).map(strokes);
  return words.length ? jobs.filter((a) => words.every((w) => strokes(jobOf(a)).includes(w))) : jobs;
}

/** 마지막으로 움직인 시각. 오늘이면 시각만 적는다. */
function When({ at }: { at: number }) {
  const [then, today] = [new Date(at), new Date()];
  const day: Intl.DateTimeFormatOptions = then.toDateString() === today.toDateString() ? {} : { month: "long", day: "numeric" };
  if (then.getFullYear() !== today.getFullYear()) day.year = "numeric";
  return (
    <time dateTime={then.toISOString()} title={`마지막으로 움직인 시각: ${then.toLocaleString("ko-KR")}`}>
      {then.toLocaleString("ko-KR", { ...day, hour: "2-digit", minute: "2-digit", hourCycle: "h23" })}
    </time>
  );
}

/** 읽은 기록과, 그것을 읽을 때의 서브에이전트의 모습. 새로 읽지 못하면 앞에 읽은 것을 남긴다. */
type Reading = { id: string; seen: string | null; record?: SubagentRecord; why?: string };

/** 펼친 줄의 기록을 읽고, 그 서브에이전트가 움직일 때마다 다시 읽는다. 앞의 읽기가 끝나야 다음을 읽는다. */
function useRecord(session: RunningSession | undefined, agent: Subagent | undefined): [Reading | undefined, () => void] {
  const [reading, setReading] = useState<Reading>();
  const asking = useRef<string>(undefined);
  const id = agent?.agent_id;
  const seen = agent ? `${agent.state} ${agent.active_at}` : null;
  useEffect(() => {
    if (!session || !id || asking.current === id || (reading?.id === id && reading.seen === seen)) return;
    asking.current = id;
    const answer = (got: Pick<Reading, "record" | "why">) => {
      if (asking.current !== id) return;
      asking.current = undefined;
      setReading((last) => ({ record: last?.id === id ? last.record : undefined, ...got, id, seen }));
    };
    fetchSubagentRecord(session.cwd, session.session_id, id).then(
      (record) => answer({ record }),
      (e) => answer({ why: errText(e) }),
    );
  }, [session, id, seen, reading]);
  return [reading, () => setReading((last) => last && { ...last, seen: null, why: undefined })];
}

/** 한 줄의 내역: 마지막 답과 한 일. 답은 믿을 수 없는 글이라 글자로만 넣는다. */
function Record({ state, reading, onAgain }: { state: State; reading: Reading | undefined; onAgain: () => void }) {
  const { record, why } = reading ?? {};
  return (
    <>
      {why !== undefined && (
        <p className="tavern-ledger-unread" role="alert">
          한 일을 읽지 못했습니다.{record && " 마지막으로 읽은 것입니다."} ({why}){" "}
          <button
            tabIndex={0}
            className="git-mini"
            onClick={(e) => {
              e.currentTarget.closest("li")!.querySelector("button")!.focus(); // 이 단추는 사라진다
              onAgain();
            }}
          >
            다시 읽기
          </button>
        </p>
      )}
      {!record && why === undefined && <p>한 일을 읽는 중…</p>}
      {record && (
        <>
          <Answer state={state} text={record.last_answer} />
          <h3>한 일 {record.items.length.toLocaleString()}개</h3>
          <Calls items={record.items} />
        </>
      )}
    </>
  );
}

function Answer({ state, text }: { state: State; text: string | null }) {
  // 하는 중에 남긴 글은 아직 답이 아니다
  if (state === "running")
    return (
      <>
        <h3>마지막 답</h3>
        <p>아직 하는 중이라 마지막 답이 없습니다.</p>
      </>
    );
  return (
    <>
      <h3>{state === "stopped" && text !== null ? "중단되기 전에 남긴 글" : "마지막 답"}</h3>
      {text !== null ? <pre className="timeline-detail-text">{text}</pre> : <p>{state === "stopped" ? "답하기 전에 중단되었습니다." : "기록에 마지막 답이 없습니다."}</p>}
    </>
  );
}

/** 한 일을 차례대로. 길면 뒤쪽만 보이고, 새로 한 일은 아래에 붙는다. */
function Calls({ items }: { items: TimelineItem[] }) {
  const [first, setFirst] = useState(() => Math.max(0, items.length - CALLS));
  const listRef = useRef<HTMLOListElement>(null);
  return (
    <>
      {first > 0 && (
        <button
          tabIndex={0}
          className="timeline-more"
          onClick={() => {
            if (first <= CALLS) listRef.current!.focus({ preventScroll: true }); // 이 단추는 사라진다
            setFirst(Math.max(0, first - CALLS));
          }}
        >
          앞의 {Math.min(CALLS, first)}개 더 보기 (남은 {first.toLocaleString()}개)
        </button>
      )}
      <ol ref={listRef} tabIndex={-1}>
        {items.slice(first).map((it) => (
          <li key={it.tool_call_id} className={`timeline-item ts-${it.agent_status}${it.kind === "think" ? " timeline-item-think" : ""}`}>
            <span className="timeline-kind">{KIND_LABEL[it.kind] ?? "·"}</span>
            <span className="timeline-title" title={it.title}>
              {it.title || it.kind}
            </span>
            <span className={`timeline-status ts-${it.agent_status}`} role="img" aria-label={CALL_STATES[it.agent_status]}>
              {AGENT_BADGE[it.agent_status]}
            </span>
          </li>
        ))}
      </ol>
    </>
  );
}

type Place = { top: number; bottom: number; place: string };
/**
 * 스크롤되는 목록. 내용이 바뀌어도 읽던 줄이 화면의 같은 자리에 있게 한다: 초점이 있는 줄, 펼친 줄, 그도 아니면 보이는 줄 가운데
 * 차례가 그대로인 첫 줄. 맨 위를 보고 있으면 새로 생긴 줄이 보이게 둔다. 찾는 것이 바뀌면 맨 위로 간다.
 */
class HeldList extends Component<{ asked: string; open: string | null; children: ReactNode }> {
  private list = createRef<HTMLDivElement>();
  private rows = () => [...this.list.current!.querySelectorAll<HTMLElement>("[data-row]")];
  private places = () => new Map(this.rows().map((r): [string, Place] => [r.dataset.row!, { top: r.offsetTop, bottom: r.offsetTop + r.offsetHeight, place: r.dataset.place! }]));

  focusRow(n: number) {
    this.rows()[n]?.querySelector("button")!.focus();
  }
  getSnapshotBeforeUpdate() {
    const list = this.list.current!;
    const focused = document.activeElement?.closest<HTMLElement>("[data-row]");
    return { places: this.places(), top: list.scrollTop, focused: focused && list.contains(focused) ? focused.dataset.row! : null };
  }
  componentDidUpdate(prev: { asked: string }, _: unknown, was: ReturnType<HeldList["getSnapshotBeforeUpdate"]>) {
    const list = this.list.current!;
    if (prev.asked !== this.props.asked) {
      list.scrollTop = 0;
      return;
    }
    const now = this.places();
    const inView = (id: string | null) => {
      const p = id !== null && now.has(id) && was.places.get(id);
      return p && p.bottom > was.top && p.top < was.top + list.clientHeight;
    };
    const still = () => [...was.places.keys()].find((id) => inView(id) && was.places.get(id)!.place === now.get(id)!.place);
    const held = [was.focused, this.props.open].find(inView) ?? (was.top > 0 ? still() : undefined);
    if (held) list.scrollTop = was.top + now.get(held)!.top - was.places.get(held)!.top;
  }
  render() {
    return (
      <div ref={this.list} className="tavern-look-list tavern-ledger-list">
        {this.props.children}
      </div>
    );
  }
}
