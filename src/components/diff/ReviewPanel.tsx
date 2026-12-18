import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { invoke } from "@tauri-apps/api/core";
import type { IDockviewPanelProps } from "dockview-react";
import { DiffView } from "./DiffView";
import {
  compareFile,
  compareFiles,
  useComparePair,
  type CompareFile,
  type CompareList,
  type ComparePair,
} from "./compare";
import { shouldAutoFetch, useAutoFetch, type Fetched } from "../../state/autoFetch";
import { onRerequest } from "../../state/diffPanels";
import {
  changeId,
  isTimelineScope,
  relistOn,
  type GitScope,
  type RelistEvent,
  type ReviewParams,
  type ReviewScope,
} from "../../state/reviewScope";
import { changePair, loadChangeItems, timelineChanges, type TimelineChange } from "./timelineChanges";
import { changeReference, type DiffSelection, type ReferenceSource } from "./changeReference";
import {
  askTarget,
  cancelFill,
  startFill,
  stillOpen,
  useAskNotes,
  watchFill,
  type AskSession,
  type AskTarget,
  type DockPanelLike,
} from "./askSession";
import { devDockPanels, findDevSessionPanel, findSessionPanel, surfaceDock } from "../../state/surfaceRegistry";
import type { SurfaceId } from "../../state/surfaceContext";
import { rememberArea } from "../../state/panelFocus";
import { labelOfSession } from "../../state/claudeStatus";
import { useAppStore } from "../../state/store";

/**
 * One answer for a scope. A git scope: its changed files (both sides pinned) +
 * a commit's subject / the branch. A timeline scope: the recorded edit
 * fragments, texts included up to the backend's body budget — a call past it
 * comes without its texts and is read by address when chosen.
 */
type ReviewList =
  | {
      kind: "git";
      list: CompareList;
      /** Commit scope only: the first line of the message. */
      subject: string | null;
      /** Branch scope only: the checked-out branch ("" when HEAD is detached). */
      branch: string | null;
    }
  | {
      kind: "timeline";
      changes: TimelineChange[];
      /** Subagent records left out of a turn because their turn is unknown. */
      unattributed: number;
      /** The body budget the answer was held to (bytes). */
      budget: number;
    };

/** The list of `scope`: git's changed files, or the session record's edits. */
async function loadReview(cwd: string, scope: ReviewScope): Promise<ReviewList> {
  if (isTimelineScope(scope)) {
    // `cwd` of a timeline scope is the session's project (its snapshot's key).
    const got = await loadChangeItems(cwd, scope);
    return {
      kind: "timeline",
      changes: timelineChanges(scope.session, got.items),
      unattributed: got.unattributed_agents,
      budget: got.body_budget ?? 0,
    };
  }
  return loadGitReview(cwd, scope);
}

/** The changed files of a git scope — the three scopes are the backend's `CompareTarget`. */
async function loadGitReview(cwd: string, scope: GitScope): Promise<ReviewList> {
  const list = await compareFiles(cwd, scope);
  // The subject only labels the header; a failure to read it leaves the short
  // hash alone there (the file list — what is reviewed — is unaffected).
  const subject =
    scope.kind === "commit"
      ? await invoke<string>("git_commit_message", { cwd, hash: scope.hash }).then(
          (m) => m.split("\n")[0] ?? "",
          () => null,
        )
      : null;
  // Like the subject, the branch name only labels the header (a failure or a
  // detached HEAD shows HEAD's short hash instead).
  const branch =
    scope.kind === "branch"
      ? await invoke<{ current: string }>("git_branches", { cwd }).then(
          (b) => b.current,
          () => null,
        )
      : null;
  return { kind: "git", list, subject, branch };
}

/** A pinned side's short hash, or null when it is not a commit. */
const shortRev = (r: CompareList["left"] | undefined): string | null =>
  r?.kind === "commit" ? r.hash.slice(0, 8) : null;

/** git's status letters in words (tooltips). */
const STATUS_TITLE: Record<string, string> = {
  A: "추가",
  D: "삭제",
  M: "수정",
  R: "이름변경",
  C: "복사",
  T: "타입변경",
  U: "충돌",
};

/** What the review is of, in one line (the panel header). */
function heading(scope: ReviewScope, got: ReviewList | null): string {
  const git = got?.kind === "git" ? got : null;
  const changes = got?.kind === "timeline" ? got.changes : null;
  switch (scope.kind) {
    case "worktree":
      return "미커밋 변경";
    case "commit":
      return `커밋 ${scope.hash.slice(0, 8)}${git?.subject ? ` ${git.subject}` : ""}`;
    case "branch": {
      // What it compares now, all from the answer — never a guess: the branch
      // (or HEAD's short hash), the base actually used, merge-base..HEAD.
      const base = git?.list.base_ref?.name;
      if (!git || !base) return "브랜치 — 기준 브랜치 대비";
      const head = shortRev(git.list.right);
      const mb = shortRev(git.list.left);
      return `브랜치 ${git.branch || head} — ${base} 대비 · ${mb}..${head}`;
    }
    case "item": {
      const first = changes?.[0];
      return first ? `${first.tool} ${first.path}` : "수정 항목";
    }
    case "turn": {
      if (!changes) return `턴 ${scope.turn}`;
      const calls = changes.length === 0 ? 0 : changes[changes.length - 1].order;
      return `턴 ${scope.turn} · 수정 ${calls}건`;
    }
  }
}

/** The "nothing changed" sentence for a scope — an empty list is said, not left blank. */
function emptyText(scope: ReviewScope, got: ReviewList): string {
  switch (scope.kind) {
    case "worktree":
      return "변경 없음 — 커밋하지 않은 변경이 없습니다";
    case "commit":
      return "변경 없음 — 이 커밋이 바꾼 파일이 없습니다";
    case "branch":
      return `변경 없음 — ${(got.kind === "git" && got.list.base_ref?.name) || "기준 브랜치"} 대비 바뀐 파일이 없습니다`;
    case "item":
      return "수정 조각 없음 — 이 항목은 파일을 고친 기록이 없습니다";
    case "turn":
      return "변경 없음 — 이 턴에는 (서브에이전트를 포함해) 파일을 고친 항목이 없습니다";
  }
}

/** Says a timeline review shows fragments, not files (spec §8 assumption 2). */
export const FRAGMENT_NOTE =
  "조각 비교 — 이 수정이 바꾼 부분만 보입니다. 줄 번호는 파일의 줄이 아닙니다 · 파일 전체 맥락은 미커밋 리뷰에서";
/** Says what a Write row's right side is. */
export const WRITE_NOTE =
  "Write — 이 호출이 쓴 파일 전체 내용입니다. 이전 내용은 기록에 없어 빈 왼쪽과 견줍니다 — 이미 있던 파일을 덮어썼을 수도 있습니다";
/** The diff view's word for a timeline row's absent left side (not "새 파일"). */
const NO_PRIOR_TEXT = "이전 내용 기록 없음";
/**
 * Says what a turn's list had to leave out: subagent records whose turn is
 * unknown (no meta, a broken parent chain, a spawning call not in the session's
 * transcript — the reason is not said because it varies). The backend counts
 * them over the whole session, not this turn.
 */
export const unattributedNote = (n: number): string =>
  `어느 턴의 것인지 알 수 없는 서브에이전트 기록 ${n}개는 빠졌습니다 — 이 세션 전체에서 센 수입니다(이 턴의 것일 수도 있습니다)`;

/**
 * Review tab (dock panel kind `review`): every changed file of one scope —
 * uncommitted work, one commit, or the current branch against its base — in a
 * list on the left, the selected file's line diff on the right. A timeline
 * scope (one edit item, or one turn's edits) lists edit fragments instead, read
 * from the session's record. Params are the scope's address only, so a
 * restored or transferred tab reopens from them.
 */
export function ReviewPanel(props: IDockviewPanelProps<ReviewParams>) {
  const { cwd, scope } = props.params;
  return <ReviewView cwd={cwd} scope={scope} panelApi={props.api} />;
}

/** The parts of a dockview panel api the review listens to (absent in an old tab / tests). */
interface ReviewPanelApi {
  onDidVisibilityChange?: (cb: (e: { isVisible: boolean }) => void) => { dispose(): void };
}

/**
 * The review itself, for a panel (or an old layout's commit-diff tab).
 *
 * Fetching: the list once per scope, through the auto-fetch primitive
 * (`state/autoFetch`) keyed by the change id — an address, never the list's
 * length or contents — so mounting reads it once, an empty or failed answer does
 * not refire. Re-reads: ↻ / 다시 시도, and — for a live scope — the tab being
 * asked for again or shown again (see the effect below). A file's two sides are
 * read only when that file is shown ({@link ReviewFileDiff}).
 */
export function ReviewView({
  cwd,
  scope,
  panelApi,
}: {
  cwd: string;
  scope: ReviewScope;
  /** The tab's panel api — its events re-read a live scope ({@link relistOn}). */
  panelApi?: object;
}) {
  const key = changeId(cwd, scope);
  const lists = useAutoFetch<ReviewList>();
  // The scope object may be rebuilt on each render (an old layout's tab builds
  // it inline); the call reads the latest one, the key decides when to call.
  const scopeRef = useRef(scope);
  scopeRef.current = scope;
  const fetchList = useCallback(
    () =>
      lists.run({
        key,
        fallback: "바뀐 파일 목록을 가져오지 못했습니다",
        call: () => loadReview(cwd, scopeRef.current),
      }),
    [lists, key, cwd],
  );
  useEffect(() => {
    if (shouldAutoFetch(lists.get(key))) fetchList();
  }, [lists, key, fetchList]);
  // Re-reads come from EVENTS only — the tab asked for again, or shown again —
  // and only for a live scope (relistOn). What the list said (empty, failed,
  // unchanged) never triggers one; a failure waits for the next event or a button.
  useEffect(() => {
    if (!panelApi) return;
    const on = (e: RelistEvent) => {
      if (relistOn(scopeRef.current, e)) fetchList();
    };
    const off = onRerequest(panelApi, () => on({ type: "rerequest" }));
    const sub = (panelApi as ReviewPanelApi).onDidVisibilityChange?.((e) =>
      on({ type: "visibility", isVisible: e.isVisible }),
    );
    return () => {
      off();
      sub?.dispose();
    };
  }, [panelApi, fetchList]);

  const got = lists.get(key);
  const value = got.value;
  const files = value?.kind === "git" ? value.list.files : null;
  const changes = value?.kind === "timeline" ? value.changes : null;
  // Rows by key: a file's path (git), a fragment's `<call>#<i>` (timeline).
  const keys = useMemo(
    () => files?.map((f) => f.path) ?? changes?.map((c) => c.key) ?? [],
    [files, changes],
  );
  const [selected, setSelected] = useState<string | null>(null);
  // The selection is a row key; a list refresh keeps it while the row is still
  // there, else falls back to the first row.
  const found = keys.indexOf(selected ?? "");
  const idx = found === -1 ? 0 : found;
  const currentKey = keys[idx] ?? null;
  /** The change the timeline review is showing — its `changeId` names it (T05). */
  const currentChange = changes?.[idx] ?? null;
  const noun = changes ? "수정" : "파일";

  // A turn's call whose body was left out of the answer (budget) is read by its
  // address when chosen — the choice is the trigger (one attempt per choice), the
  // lock key the call's change id. Only the chosen call's body is kept: choosing
  // another drops the rest (retain), so paging through big edits does not pile
  // them up in the webview.
  const bodies = useAutoFetch<TimelineChange[]>();
  const bodyKey = currentChange?.deferred && scope.kind === "turn" ? currentChange.changeId : null;
  const bodyEntry = bodyKey ? bodies.get(bodyKey) : null;
  const chosenRef = useRef(currentChange);
  chosenRef.current = currentChange;
  const fetchBody = useCallback(() => {
    const c = chosenRef.current;
    if (!c || scope.kind !== "turn") return;
    const item = { kind: "item" as const, session: scope.session, toolCallId: c.toolCallId };
    bodies.run({
      key: c.changeId,
      fallback: "수정 내용을 가져오지 못했습니다",
      call: () =>
        loadChangeItems(cwd, c.agent ? { ...item, agent: c.agent } : item).then((r) =>
          timelineChanges(scope.session, r.items),
        ),
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bodies, cwd, scope.kind, isTimelineScope(scope) ? scope.session : null]);
  useEffect(() => {
    bodies.retain((k) => k === bodyKey);
    if (bodyKey && shouldAutoFetch(bodies.get(bodyKey))) fetchBody();
  }, [bodies, bodyKey, bodyEntry, fetchBody]);

  // ---- 이 변경에 대해 묻기 (T05) ------------------------------------------
  // The user's selection in the shown diff, tagged with the row it was made in
  // (a selection never carries over to another row).
  const [selection, setSelection] = useState<{ key: string; sel: DiffSelection } | null>(null);
  const onSelection = (sel: DiffSelection | null) =>
    setSelection(sel && currentKey ? { key: currentKey, sel } : null);
  const shownSelection = selection && selection.key === currentKey ? selection.sel : null;
  /** The shown git file's two sides, as last loaded (read when asking). */
  const gitPairRef = useRef<{ path: string; pair: ComparePair | null } | null>(null);
  const note = useAskNotes((s) => s.notes[key]);
  const setNote = useAskNotes((s) => s.set);

  /** The reference to the shown change (and selection), or null when nothing is shown. */
  const reference = (): string | null => {
    let src: ReferenceSource | null = null;
    if (value?.kind === "git" && files?.[idx] && !isTimelineScope(scope)) {
      const file = files[idx];
      const shown = gitPairRef.current;
      src = {
        kind: "git",
        root: cwd,
        scope,
        list: value.list,
        file,
        branch: value.branch,
        pair: shown && shown.path === file.path ? shown.pair : null,
      };
    } else if (currentChange && isTimelineScope(scope)) {
      const budget = value?.kind === "timeline" ? value.budget : 0;
      const body = timelineBody(currentChange, bodyEntry, scope.kind === "turn", budget);
      src = { kind: "timeline", scope, edit: currentChange, body };
    }
    return src ? changeReference(src, shownSelection) : null;
  };

  /** This tab's surface (its dock holds this panel), and the panels there — on the
   * primary surface the dev layer's dock too (its sessions sit behind or in front of
   * the same surface; focusing one brings that layer forward — DevView). */
  const mySurface = (): { id: SurfaceId; panels: DockPanelLike[] } => {
    const panelId = (panelApi as { id?: string } | undefined)?.id;
    const docks = (["primary", "secondary"] as const).map((id) => ({ id, dock: surfaceDock(id) }));
    const mine = docks.find((d) => panelId && d.dock?.getPanel(panelId));
    // Not found (an old tab, a test): every dock of this window.
    const from = mine ? [mine] : docks;
    const id = mine?.id ?? "primary";
    const panels = from.flatMap((d) => (d.dock?.panels ?? []) as DockPanelLike[]);
    return { id, panels: id === "primary" ? [...panels, ...(devDockPanels() as DockPanelLike[])] : panels };
  };
  /** The panel of session `uuid` in this window — a surface's dock or the dev layer's. */
  const sessionPanel = (uuid: string) => findSessionPanel(uuid) ?? findDevSessionPanel(uuid);

  const ask = (chosen?: AskSession) => {
    const text = reference();
    if (!text) return;
    const surfacePanels = mySurface().panels;
    let target: AskTarget;
    if (chosen) {
      // The list it was chosen from is a snapshot — the session may have closed since.
      const open = stillOpen(chosen, surfacePanels);
      if (!open) {
        setNote(key, {
          kind: "failed",
          text: `고른 세션 ‘${chosen.label}’이(가) 이제 이 표면에 열려 있지 않습니다 — 채우지 못했습니다. 다시 눌러 주세요.`,
        });
        return;
      }
      target = { kind: "session", session: open };
    } else target = askTarget(cwd, scope, { sessionPanel, surfacePanels });
    if (target.kind !== "session") {
      setNote(key, target);
      return;
    }
    const s = target.session;
    const started = startFill(s.uuid, text);
    if (!started.ok) {
      setNote(key, { kind: "failed", text: started.reason });
      return;
    }
    setNote(key, { kind: "pending", id: started.id, label: s.label });
    watchFill(key, started.id, s.label);
    // Focus lands in the terminal when the tab activates (its restore reads this),
    // then the tab is brought forward — on whichever surface holds it (MainArea), or
    // in the dev layer, which then comes forward (DevView).
    rememberArea(s.panelId, "term");
    useAppStore.getState().requestFocusSession(s.uuid);
  };

  /** "이어서 열기": resume the change's session in this surface's dock (the archive's path). */
  const resume = (uuid: string) => {
    useAppStore
      .getState()
      .requestSessionResume(
        { uuid, project: cwd, title: labelOfSession(uuid) ?? `세션 ${uuid.slice(0, 8)}` },
        mySurface().id,
      );
    setNote(key, {
      kind: "info",
      text: "세션을 여는 중입니다 — 열리면 \"묻기\"를 다시 눌러 주세요(자동으로 채우지 않습니다).",
    });
  };

  const listRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    // jsdom has no scrollIntoView — the guard keeps tests honest, not the app.
    listRef.current?.querySelector<HTMLElement>(".diff-review-file.sel")?.scrollIntoView?.({ block: "nearest" });
  }, [currentKey]);

  const move = (delta: number) => {
    if (keys.length === 0) return;
    const next = Math.min(Math.max(idx + delta, 0), keys.length - 1);
    setSelected(keys[next]);
  };
  const onListKey = (e: KeyboardEvent) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    e.preventDefault();
    move(e.key === "ArrowDown" ? 1 : -1);
  };

  let body;
  if (!value) {
    body = got.error ? (
      <div className="diff-review-msg diff-review-err" role="alert">
        {got.error}
        <button className="git-btn" onClick={fetchList}>
          다시 시도
        </button>
      </div>
    ) : (
      <div className="diff-review-msg">불러오는 중…</div>
    );
  } else if (keys.length === 0) {
    body = <div className="diff-review-msg">{emptyText(scope, value)}</div>;
  } else {
    const pick = (k: string) => {
      setSelected(k);
      listRef.current?.focus();
    };
    body = (
      <div className="diff-review-row">
        {/* 단순화: every row is rendered (no virtualization) — like the commit
            sidebar's list, a few thousand plain rows stay responsive. Window the
            list if a review of tens of thousands of files shows up. */}
        <div
          className="diff-review-files"
          role="listbox"
          aria-label={changes ? "수정 목록" : "바뀐 파일"}
          tabIndex={0}
          ref={listRef}
          onKeyDown={onListKey}
        >
          {files?.map((f) => (
            <FileRow key={f.path} file={f} selected={f.path === currentKey} onSelect={() => pick(f.path)} />
          ))}
          {changes?.map((c) => (
            <ChangeRow key={c.key} change={c} selected={c.key === currentKey} onSelect={() => pick(c.key)} />
          ))}
        </div>
        <div className="diff-review-view" data-change-id={currentChange?.changeId}>
          {value.kind === "git" && files?.[idx] && (
            <ReviewFileDiff
              cwd={cwd}
              list={value.list}
              file={files[idx]}
              onSelection={onSelection}
              onPair={(pair) => {
                gitPairRef.current = { path: files[idx].path, pair };
              }}
            />
          )}
          {currentChange && (
            <ChangeDiff
              change={currentChange}
              body={bodyEntry}
              readsBodies={scope.kind === "turn"}
              budget={value.kind === "timeline" ? value.budget : 0}
              onRefresh={currentChange.deferred && bodyKey ? fetchBody : fetchList}
              onSelection={onSelection}
            />
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="diff-review">
      <div className="diff-review-head">
        <span
          className="diff-review-title"
          title={scope.kind === "commit" ? scope.hash : isTimelineScope(scope) ? key : cwd}
        >
          {heading(scope, value)}
        </span>
        {value && (
          <span className="diff-review-count">
            {keys.length}개 {changes ? "조각" : "파일"}
          </span>
        )}
        <span className="diff-review-spacer" />
        {keys.length > 0 && (
          <>
            <button
              className="git-btn"
              title={`이전 ${noun}`}
              aria-label={`이전 ${noun}`}
              disabled={idx <= 0}
              onClick={() => move(-1)}
            >
              ◂
            </button>
            <span className="diff-review-pos">
              {idx + 1}/{keys.length}
            </span>
            <button
              className="git-btn"
              title={`다음 ${noun}`}
              aria-label={`다음 ${noun}`}
              disabled={idx >= keys.length - 1}
              onClick={() => move(1)}
            >
              ▸
            </button>
          </>
        )}
        {keys.length > 0 && (
          <button
            className="git-btn"
            title={
              "이 변경을 가리키는 참조(변경 id · 파일:줄 · 바뀐 내용 발췌)를 세션 입력창에 채웁니다 — " +
              "보내지는 않습니다. 질문을 덧붙여 직접 보내세요." +
              (shownSelection ? " 선택한 줄만 가리킵니다." : " 줄을 선택하면 그 줄만 가리킵니다.")
            }
            disabled={note?.kind === "pending"}
            onClick={() => ask()}
          >
            {shownSelection ? "선택한 줄에 대해 묻기" : "이 변경에 대해 묻기"}
          </button>
        )}
        <button
          className="git-btn"
          title="목록 새로고침"
          aria-label="목록 새로고침"
          disabled={got.loading}
          onClick={fetchList}
        >
          ↻
        </button>
      </div>
      {/* A timeline review compares the fragments an edit call wrote — say so
          (and what a Write's side is, and what a turn leaves out). */}
      {isTimelineScope(scope) && (
        <div className="diff-review-note">
          <span>{FRAGMENT_NOTE}</span>
          {currentChange?.tool === "Write" && <span>{WRITE_NOTE}</span>}
          {scope.kind === "turn" && value?.kind === "timeline" && value.unattributed > 0 && (
            <span className="diff-review-err">{unattributedNote(value.unattributed)}</span>
          )}
        </div>
      )}
      {note && (
        <AskNoteLine
          note={note}
          onChoose={ask}
          onResume={resume}
          onDismiss={() => (note.kind === "pending" ? cancelFill(key, note.id) : setNote(key, null))}
        />
      )}
      {/* A refresh that failed keeps the list it had and says why. */}
      {value && got.error && (
        <div className="diff-review-msg diff-review-err" role="alert">
          {got.error}
          <button className="git-btn" onClick={fetchList}>
            다시 시도
          </button>
        </div>
      )}
      {body}
    </div>
  );
}

function FileRow({ file, selected, onSelect }: { file: CompareFile; selected: boolean; onSelect: () => void }) {
  const slash = file.path.lastIndexOf("/");
  const name = file.path.slice(slash + 1);
  const dir = slash === -1 ? "" : file.path.slice(0, slash);
  return (
    <div
      className={`diff-review-file${selected ? " sel" : ""}`}
      role="option"
      aria-selected={selected}
      title={file.old_path ? `${file.old_path} → ${file.path}` : file.path}
      onClick={onSelect}
    >
      <span className={`diff-review-status cfs-${file.status}`} title={STATUS_TITLE[file.status] ?? file.status}>
        {file.status}
      </span>
      <span className="diff-review-file-name">{name}</span>
      {dir && <span className="diff-review-file-dir">{dir}</span>}
      {file.old_path && <span className="diff-review-file-old">← {file.old_path}</span>}
    </div>
  );
}

/** One edit fragment of a timeline review: its call's order, the file, its ± lines. */
function ChangeRow({
  change,
  selected,
  onSelect,
}: {
  change: TimelineChange;
  selected: boolean;
  onSelect: () => void;
}) {
  const slash = change.path.lastIndexOf("/");
  const name = change.path.slice(slash + 1);
  const dir = slash === -1 ? "" : change.path.slice(0, slash);
  return (
    <div
      className={`diff-review-file${selected ? " sel" : ""}`}
      role="option"
      aria-selected={selected}
      title={`${change.tool} ${change.path}\n${change.changeId}${change.agent ? `\n서브에이전트 ${change.agent}` : ""}`}
      onClick={onSelect}
    >
      <span className="diff-review-order">
        {change.order}
        {change.fragments > 1 ? `.${change.fragment}` : ""}
      </span>
      <span className="diff-review-file-name">{name}</span>
      {change.agent && (
        <span className="diff-review-agent" title={`서브에이전트 ${change.agent}`}>
          ⤷ {change.agentLabel ?? change.agent.slice(0, 8)}
        </span>
      )}
      {change.deferred && <span className="diff-review-deferred">큰 수정 — 고르면 불러옵니다</span>}
      {change.stat && (
        <span className="diff-review-stat">
          <span className="diff-review-add">+{change.stat.added}</span>
          <span className="diff-review-del">−{change.stat.removed}</span>
        </span>
      )}
      {dir && <span className="diff-review-file-dir">{dir}</span>}
    </div>
  );
}

const fmtMB = (n: number): string => `${(n / 1024 / 1024).toFixed(1)}MB`;

/** What a row whose body was left out of the answer shows. */
export type DeferredView =
  /** Not read yet, or being read. */
  | { kind: "loading" }
  | { kind: "failed"; error: string }
  /** Read: the fragment to draw. */
  | { kind: "ready"; change: Pick<TimelineChange, "deferred" | "bodyBytes"> }
  /** Read again and this call alone is over the budget (or the scope reads no bodies). */
  | { kind: "tooBig"; bytes: number | null }
  /** Read, but the fragment is not in what came back. */
  | { kind: "missing" };

/**
 * Decide a deferred row's view (pure). `readsBodies` = this scope reads a left-out
 * call by address when chosen (a turn); an item tab does not — its answer IS that
 * call, so a deferred row there is over the budget alone. "Too big" is said only
 * when that is known: the call's own read came back deferred too.
 */
export function deferredView<C extends Pick<TimelineChange, "deferred" | "bodyBytes">>(
  row: { fragment: number; bodyBytes: number | null },
  body: Fetched<C[]> | null,
  readsBodies: boolean,
): DeferredView {
  if (!readsBodies) return { kind: "tooBig", bytes: row.bodyBytes };
  if (body?.value) {
    const got = body.value[row.fragment - 1];
    if (!got) return { kind: "missing" };
    return got.deferred ? { kind: "tooBig", bytes: got.bodyBytes } : { kind: "ready", change: got };
  }
  if (body?.error) return { kind: "failed", error: body.error };
  return { kind: "loading" };
}

/**
 * The shown edit fragment: the call's own two strings. A call left out of the
 * answer shows its fetched body (`body` — read by address when chosen), or,
 * past the budget even alone (or in an item tab, whose answer is that call), a
 * sentence with its size and the limit.
 */
function ChangeDiff({
  change,
  body,
  readsBodies,
  budget,
  onRefresh,
  onSelection,
}: {
  change: TimelineChange;
  body: Fetched<TimelineChange[]> | null;
  /** This scope reads a left-out call by address when chosen (a turn). */
  readsBodies: boolean;
  budget: number;
  onRefresh: () => void;
  onSelection: (sel: DiffSelection | null) => void;
}) {
  const view = change.deferred ? deferredView(change, body, readsBodies) : null;
  const shown = view ? (view.kind === "ready" ? (view.change as TimelineChange) : null) : change;
  const pair = useMemo(() => (shown ? changePair(shown) : null), [shown]);
  if (view?.kind === "missing")
    return <div className="diff-review-msg">다시 읽은 기록에서 이 조각을 찾지 못했습니다</div>;
  if (view?.kind === "tooBig") {
    return (
      <div className="diff-review-msg">
        본문이 너무 커서 불러오지 않습니다 — {view.bytes != null ? fmtMB(view.bytes) : "크기 모름"} (상한{" "}
        {fmtMB(budget)})
      </div>
    );
  }
  return (
    <DiffView
      path={change.path}
      pair={pair}
      error={view?.kind === "failed" ? view.error : null}
      onRefresh={onRefresh}
      absentLeftNote={NO_PRIOR_TEXT}
      onSelection={onSelection}
      title={
        <>
          {change.tool} {change.path}
        </>
      }
    />
  );
}

/**
 * The shown file's two sides at the list's pinned revisions. Its load changes
 * only with the address (pinned sides, path, old path), and `useComparePair`
 * keeps just the newest answer — fast ↑/↓ never paints an earlier file.
 */
function ReviewFileDiff({
  cwd,
  list,
  file,
  onSelection,
  onPair,
}: {
  cwd: string;
  list: CompareList;
  file: CompareFile;
  onSelection: (sel: DiffSelection | null) => void;
  /** Told the shown sides whenever they change (null while loading or failed). */
  onPair: (pair: ComparePair | null) => void;
}) {
  const { path, old_path } = file;
  const load = useCallback(
    () => compareFile(cwd, list.left, list.right, path, old_path),
    [cwd, list, path, old_path],
  );
  const { pair, error, reload } = useComparePair(load);
  const onPairRef = useRef(onPair);
  onPairRef.current = onPair;
  useEffect(() => {
    onPairRef.current(pair);
  }, [pair]);
  return (
    <DiffView
      path={path}
      pair={pair}
      error={error}
      onRefresh={reload}
      onSelection={onSelection}
      title={
        <>
          <span className={`cfs-${file.status}`}>{file.status}</span> {old_path ? `${old_path} → ${path}` : path}
        </>
      }
    />
  );
}

/**
 * The body a reference to a timeline row excerpts: the row's own strings, the
 * body read for a deferred row — or, when there is none to excerpt, why (the
 * reference then names the change by address only). Pure.
 */
export function timelineBody(
  change: TimelineChange,
  body: Fetched<TimelineChange[]> | null,
  readsBodies: boolean,
  budget: number,
): Extract<ReferenceSource, { kind: "timeline" }>["body"] {
  if (!change.deferred) return { oldText: change.oldText, newText: change.newText };
  const view = deferredView(change, body, readsBodies);
  switch (view.kind) {
    case "ready": {
      const got = view.change as TimelineChange;
      return { oldText: got.oldText, newText: got.newText };
    }
    case "loading":
      return { missing: "큰 수정이라 본문을 아직 불러오지 않았습니다 — 불러온 뒤 다시 누르면 발췌가 붙습니다" };
    case "failed":
      return { missing: `본문을 불러오지 못했습니다 (${view.error})` };
    case "tooBig":
      return {
        missing: `본문이 너무 커서 불러오지 않습니다 — ${view.bytes != null ? fmtMB(view.bytes) : "크기 모름"} (상한 ${fmtMB(budget)})`,
      };
    case "missing":
      return { missing: "다시 읽은 기록에서 이 조각을 찾지 못했습니다" };
  }
}

/** What the last "묻기" of this tab came to — said, never left silent. */
function AskNoteLine({
  note,
  onChoose,
  onResume,
  onDismiss,
}: {
  note: NonNullable<ReturnType<typeof useAskNotes.getState>["notes"][string]>;
  onChoose: (s: AskSession) => void;
  onResume: (uuid: string) => void;
  onDismiss: () => void;
}) {
  const close = (label = "닫기") => (
    <button className="git-btn" onClick={onDismiss}>
      {label}
    </button>
  );
  switch (note.kind) {
    case "pending":
      return (
        <div className="diff-review-msg" role="status">
          ‘{note.label}’ 세션 입력창에 채우는 중… — 세션 탭이 열리고 이 창이 입력 권한을 가지면 들어갑니다
          {close("취소")}
        </div>
      );
    case "filled":
      return (
        <div className="diff-review-msg" role="status">
          ‘{note.label}’ 세션 입력창에 참조를 채웠습니다 — 보내지 않았습니다. 질문을 덧붙여 직접 보내세요
          {close()}
        </div>
      );
    case "failed":
      return (
        <div className="diff-review-msg diff-review-err" role="alert">
          {note.text}
          {close()}
        </div>
      );
    case "info":
      return (
        <div className="diff-review-msg" role="status">
          {note.text}
          {close()}
        </div>
      );
    case "choose":
      return (
        <div className="diff-review-msg" role="group" aria-label="채울 세션 고르기">
          이 표면에 열린 이 저장소의 Claude 세션이 {note.sessions.length}개입니다 — 어느 세션에 채울까요?
          {note.sessions.map((s) => (
            <button key={s.uuid} className="git-btn" title={s.uuid} onClick={() => onChoose(s)}>
              {s.label}
            </button>
          ))}
          {close("취소")}
        </div>
      );
    case "closed":
      return (
        <div className="diff-review-msg diff-review-err" role="alert">
          이 변경을 만든 세션({note.uuid.slice(0, 8)})이 이 창에 열려 있지 않아 채우지 못했습니다
          <button className="git-btn" onClick={() => onResume(note.uuid)}>
            이어서 열기
          </button>
          {close()}
        </div>
      );
    case "none":
      return (
        <div className="diff-review-msg diff-review-err" role="alert">
          {/* A git change looks at this tab's surface only (askTarget) — say that range. */}
          이 표면에 이 저장소의 Claude 세션이 열려 있지 않습니다(다른 표면의 세션은 보지 않습니다) — 채우지 못했습니다
          {close()}
        </div>
      );
  }
}
