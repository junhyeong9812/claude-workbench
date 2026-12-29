import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useAppStore } from "../state/store";
import { errText } from "../utils/error";
import type { Cloak } from "./colors";
import { When } from "./LedgerDialog";
import type { Refusal } from "./openPast";
import { fetchPastSessions, openNew, openPastSession, type PastListing, type PastRow } from "./openSession";
import { repoNames } from "./tags";
import { TavernDialog } from "./TavernDialog";

const REFUSALS: Record<Refusal, string> = {
  open_elsewhere: "다른 곳에 열려 있습니다. 그쪽을 닫으면 이어서 열 수 있습니다.",
  undecidable: "다른 곳에 열려 있는지 알 수 없어 막았습니다. 돌고 있는 Claude를 닫으면 이어서 열 수 있습니다.",
  written_since_start: "다른 곳에 열려 있는지 알 수 없어 막았습니다. 돌고 있는 Claude를 닫으면 이어서 열 수 있습니다.",
  folder_gone: "시작한 폴더가 없어져 이어서 열 수 없습니다.",
  no_transcript: "이 폴더에서 시작한 기록을 찾지 못했습니다.",
};
const NO_STARTS: Record<NonNullable<PastListing["no_start"]>, string> = {
  folder_gone: "폴더가 없어져 새로 열 수 없습니다.",
  bare: "코드가 없는 git 저장소(bare)라 새로 열 수 없습니다. 작업 화면에서 worktree 폴더를 연 뒤 그 폴더를 고르세요.",
};

/** 세션을 새로 열거나 지난 세션을 이어서 여는 창. 열면 작업 화면으로 간다. */
export function OpenDialog({ fixed, places, cloak, pressedX, from, onClose }: {
  /** 누른 의자가 있는 테이블의 프로젝트. 없으면 창에서 고른다. */
  fixed?: string;
  /** 주점에 있는 프로젝트들. 앞의 것이 고르는 칸의 위에 온다. */
  places: string[];
  cloak: Cloak;
  pressedX: number;
  from: HTMLElement | null;
  onClose: () => void;
}) {
  const projects = useAppStore((s) => s.projects);
  const active = useAppStore((s) => s.activeProject);
  const [picked, setPicked] = useState(() => fixed ?? places[0] ?? active ?? projects[0]?.path);
  /** 고르던 프로젝트는 주점에서 그새 떠났어도 남긴다. */
  const choices = [...new Set([...places, ...projects.map((p) => p.path), ...(picked === undefined ? [] : [picked])])];
  const called = repoNames(choices);

  return (
    <TavernDialog
      title="세션 열기"
      subject={
        fixed !== undefined ? (
          <span title={fixed}>{called.get(fixed)}</span>
        ) : (
          picked !== undefined && (
            <select aria-label="프로젝트" title={picked} value={picked} onChange={(e) => setPicked(e.target.value)}>
              {choices.map((repo) => (
                <option key={repo} value={repo}>
                  {called.get(repo)}
                </option>
              ))}
            </select>
          )
        )
      }
      cloak={cloak}
      pressedX={pressedX}
      from={from}
      className="tavern-open"
      onClose={onClose}
    >
      {picked !== undefined ? (
        <Sessions key={picked} repo={picked} />
      ) : (
        <div className="tavern-look-list">
          <p>고를 프로젝트가 없습니다. 작업 화면에서 폴더를 먼저 여세요.</p>
        </div>
      )}
    </TavernDialog>
  );
}

/** 한 프로젝트의 새로 열기 단추와 지난 세션. 프로젝트를 바꾸면 새로 만들어져, 앞 프로젝트의 늦은 답은 버려진다. */
function Sessions({ repo }: { repo: string }) {
  const [listing, setListing] = useState<PastListing>();
  /** 목록을 읽지 못한 까닭. 앞에 읽은 목록은 남는다. */
  const [unread, setUnread] = useState<string>();
  const [reads, setReads] = useState(0);
  useEffect(() => {
    let left = false;
    fetchPastSessions(repo).then(
      (got) => {
        if (left) return;
        setListing(got);
        setUnread(undefined);
      },
      (e) => {
        if (!left) setUnread(errText(e));
      },
    );
    return () => {
      left = true;
    };
  }, [repo, reads]);

  const here = useRef(false);
  useEffect(() => {
    here.current = true;
    return () => {
      here.current = false;
    };
  }, []);
  /** 여는 중이다. 화면이 바뀌기 전에 또 눌러도 한 번만 연다. */
  const opening = useRef(false);
  const [notice, setNotice] = useState<{ text: string; failed: boolean }>();
  const open = async (go: () => Promise<Refusal | null | void>) => {
    if (opening.current) return;
    opening.current = true;
    setNotice({ text: "여는 중…", failed: false });
    let failed: string | undefined;
    try {
      const refusal = await go();
      if (refusal) failed = `열지 않았습니다. ${REFUSALS[refusal]}`;
    } catch (e) {
      failed = `열지 못했습니다. (${errText(e)})`;
    }
    opening.current = false;
    if (!here.current) return;
    setNotice(failed === undefined ? undefined : { text: failed, failed: true });
    if (failed !== undefined) setReads((n) => n + 1); // 그새 바뀐 것이 줄에도 보이게 한다
  };

  const list = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    // 누른 것이 다시 읽은 뒤에 사라지면 초점이 창 밖으로 나가 키보드로 돌아오지 못한다
    if (!list.current!.closest("dialog")!.contains(document.activeElement)) list.current!.focus();
  }, [listing, unread]);

  const why = listing?.no_start;
  const waiting = !listing && unread === undefined;
  return (
    <>
      <div className="tavern-open-new">
        <Press className="toolbar-btn" off={waiting || !!why} onPress={() => void open(() => openNew(repo, () => here.current))}>
          새로 열기
        </Press>
        <span>{why ? NO_STARTS[why] : "이 폴더에서 새 세션을 시작합니다."}</span>
      </div>
      <div ref={list} className="tavern-look-list" tabIndex={-1} aria-busy={waiting}>
        <h3>지난 세션{listing && ` ${listing.sessions.length.toLocaleString()}개`}</h3>
        {unread !== undefined && (
          <p className="tavern-open-failed" role="alert">
            지난 세션을 읽지 못했습니다.{listing && " 마지막으로 읽은 목록입니다."} ({unread}){" "}
            <button tabIndex={0} className="git-mini" onClick={() => setReads((n) => n + 1)}>
              다시 읽기
            </button>
          </p>
        )}
        {waiting && <p>지난 세션을 읽는 중…</p>}
        {listing && !listing.sessions.length && <p>이 프로젝트를 마지막으로 고친 지난 세션이 없습니다.</p>}
        <ul>
          {listing?.sessions.map((s) => (
            <li key={s.uuid}>
              <Row session={s} onPress={() => void open(() => openPastSession(s, () => here.current))} />
            </li>
          ))}
        </ul>
      </div>
      <div className={`tavern-open-notice${notice?.failed ? " tavern-open-failed" : ""}`} role="status">
        {notice?.text}
      </div>
    </>
  );
}

/** 꺼져도 초점이 남는 단추. `disabled`로 끄면 초점이 창 밖으로 나가고, 막힌 까닭까지 키보드로 갈 수 없다. */
function Press({ off, onPress, className, children }: { off: boolean; onPress: () => void; className: string; children: ReactNode }) {
  return (
    <button tabIndex={0} className={className} aria-disabled={off} onClick={off ? undefined : onPress}>
      {children}
    </button>
  );
}

function Row({ session: s, onPress }: { session: PastRow; onPress: () => void }) {
  // 앱이 열어 둔 세션도 도는 세션이라 막힌 것으로 나오지만, 그 탭으로는 갈 수 있다
  const why = s.open_in_app === null && s.blocked ? REFUSALS[s.blocked] : null;
  return (
    <Press className="tavern-open-row" off={why !== null} onPress={onPress}>
      <span className="tavern-open-title">{s.title || "제목 없는 세션"}</span>{" "}
      <span className="tavern-open-notes">
        <span title={s.cwd}>{s.cwd}</span> <When at={s.modified * 1000} />
      </span>
      {why !== null && <span className="tavern-open-why"> {why}</span>}
      {s.open_in_app !== null && <span className="tavern-open-tab"> 열려 있는 탭으로 가기</span>}
    </Press>
  );
}
