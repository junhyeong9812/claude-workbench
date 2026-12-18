/**
 * 묶음 리뷰의 **범위**와 그 **변경 id** — 리뷰 탭(`diff/ReviewPanel`)이 무엇을
 * 보여주는지, 그리고 같은 변경을 다시 열면 같은 탭이 되는 근거.
 *
 * 변경 id 는 **주소에서만** 만든다(명세 §2 "변경 식별의 안정성"): 저장소 root 와
 * 범위의 이름(커밋 해시 등)뿐이고, 목록 길이·내용·시각 같은 가변 값은 들어가지
 * 않는다 — 자동 조회의 잠금 키와 같은 원칙(`autoFetch.ts` 계약 1). 그래서 이 id 가
 * 리뷰 탭의 dock 패널 id·중복 판정 키·목록 조회의 잠금 키를 함께 맡는다.
 */

/**
 * 리뷰할 범위. git 세 갈래({@link GitScope})는 백엔드 `CompareTarget`
 * (`core/src/git/history.rs`)과 같은 모양이라 그대로 `git_compare_files` 에 넘어간다.
 * 범위를 더할 때는 여기 갈래를 하나 더하고 {@link changeId} 의 switch 를 채운다
 * (빠뜨리면 타입 검사가 잡는다).
 */
export type ReviewScope = GitScope | TimelineScope;

/** git 이 답하는 범위 — 목록과 두 쪽을 `git_compare_*` 로 읽는다. */
export type GitScope =
  /** 미커밋 변경 전체 — HEAD ↔ 작업트리. */
  | { kind: "worktree" }
  /** 커밋 하나 — 첫 부모 ↔ 그 커밋. */
  | { kind: "commit"; hash: string }
  /** 지금 브랜치 — 기준 브랜치와의 merge-base ↔ HEAD. 기준은 백엔드가 고른다. */
  | { kind: "branch" };

/**
 * 타임라인이 답하는 범위(T04) — 에이전트의 수정 툴 호출이 남긴 **조각**(`diffs`)을
 * 본다. 목록과 두 쪽은 git 이 아니라 세션 기록에서 주소로 읽는다
 * (`claude_change_items`). `session` 은 세션 **uuid**(전사 파일 이름이자 아이템의
 * `session_id`) — 웹뷰 로컬 숫자 id 가 아니라서 재시작·다른 창에서도 같은 기록을 찾는다.
 */
export type TimelineScope =
  /** 수정 항목 하나. `agent` = 서브에이전트의 항목이면 그 에이전트 id(기록을 찾을 곳). */
  | { kind: "item"; session: string; toolCallId: string; agent?: string }
  /** 한 턴(본 세션)의 수정 전체. */
  | { kind: "turn"; session: string; turn: number };

/** 이 범위가 타임라인에서 오나(아니면 git). */
export function isTimelineScope(scope: ReviewScope): scope is TimelineScope {
  return scope.kind === "item" || scope.kind === "turn";
}

/** dock 패널 종류 이름(레이아웃에 직렬화되는 식별자). */
export const REVIEW_KIND = "review";

/** 리뷰 탭의 params — **범위의 주소뿐**(창 간 이동·레이아웃 복원이 이것만으로 다시 연다). */
export interface ReviewParams {
  kind: typeof REVIEW_KIND;
  cwd: string;
  scope: ReviewScope;
}

/**
 * 브랜치 범위의 기준 자리 표시. 기준 ref 는 백엔드가 응답에서 알려 주므로(`base_ref`)
 * 주소에는 이름 대신 이 표기를 쓴다. `@{` 는 git 이 ref 이름에 허락하지 않는
 * 글자라(`git check-ref-format`) 나중에 기준을 골라 실제 이름이 들어와도 겹치지 않는다.
 */
const DEFAULT_BASE = "@{base}";

/**
 * 범위의 변경 id: `worktree:<root>` · `commit:<root>:<hash>` ·
 * `range:<root>:<base>..<head>`(브랜치 범위 = `range:<root>:@{base}..HEAD`) ·
 * `<session>:<tool_call_id>`(타임라인 항목) · `turn:<session>:<n>`(턴).
 * 타임라인 범위의 id 에는 root 가 들어가지 않는다 — 세션 uuid 와 tool_call id 가
 * 이미 전역에서 하나다. 서브에이전트 id(`agent`)도 넣지 않는다 — 어디서 읽을지의
 * 힌트일 뿐 변경의 이름이 아니다. 순수 함수 — 주소만 읽는다.
 */
export function changeId(root: string, scope: ReviewScope): string {
  switch (scope.kind) {
    case "worktree":
      return `worktree:${root}`;
    case "commit":
      return `commit:${root}:${scope.hash}`;
    case "branch":
      return `range:${root}:${DEFAULT_BASE}..HEAD`;
    case "item":
      return `${scope.session}:${scope.toolCallId}`;
    case "turn":
      return `turn:${scope.session}:${scope.turn}`;
  }
}

/** 리뷰 탭의 dock 패널 id — 변경 id 에서만 나온다(같은 범위 = 같은 탭). */
export function reviewPanelId(root: string, scope: ReviewScope): string {
  return `${REVIEW_KIND}:${changeId(root, scope)}`;
}

/** What can make a review tab read its list again — events, never the answer. */
export type RelistEvent =
  /** An entry point asked for this (already open) tab again. */
  | { type: "rerequest" }
  /** dockview's panel visibility changed. */
  | { type: "visibility"; isVisible: boolean };

/**
 * Should `event` read the list of `scope` again? Uncommitted work and the
 * current branch are live (the branch tab follows whatever branch is checked
 * out), so being asked for again or shown again re-reads them; being hidden
 * does not. A commit and a timeline item are fixed changes and are never
 * re-read. A turn is fixed once it is over, but the turn in progress grows — so
 * asking for it again ("diff로 보기" once more) re-reads it; merely showing the
 * tab does not (each read parses the session's transcript). Pure — the answer
 * (empty, failed, same) is deliberately not an input: a trigger that looks at
 * the content is the auto-fetch loop (`autoFetch.ts`).
 */
export function relistOn(scope: ReviewScope, event: RelistEvent): boolean {
  if (scope.kind === "commit" || scope.kind === "item") return false;
  if (scope.kind === "turn") return event.type === "rerequest";
  return event.type === "rerequest" || event.isVisible;
}

/** The last path segment (tab titles). */
const baseName = (p: string): string => p.replace(/\/+$/, "").split("/").pop() || p;

/** What a review request carries (structurally the store's `ReviewDiffSpec`). */
export interface ReviewRequest {
  title: string;
  cwd: string;
  scope: ReviewScope;
}

/**
 * The review request for one timeline edit item. `project` is the session's
 * project (where its saved snapshot lives — the fallback when the CLI has
 * deleted the transcript); `agent` is set for a subagent's item.
 */
export function itemReview(
  project: string,
  item: { session_id: string; tool_call_id: string; diffs: readonly { path: string }[] },
  agent?: string,
): ReviewRequest {
  const path = item.diffs[0]?.path;
  return {
    title: `diff · ${path ? baseName(path) : "수정"}`,
    cwd: project,
    scope: {
      kind: "item",
      session: item.session_id,
      toolCallId: item.tool_call_id,
      ...(agent ? { agent } : {}),
    },
  };
}

/** The review request for every edit of one turn of a session. */
export function turnReview(project: string, session: string, turn: number): ReviewRequest {
  return { title: `diff · 턴 ${turn}`, cwd: project, scope: { kind: "turn", session, turn } };
}

/**
 * The session a turn's "diff로 보기" opens, or null when the turn can have no
 * edit (no entry point then). A turn can have edits when one of its own items
 * edited a file, or when it spawned a subagent (`spawnedAgents`) — a finished
 * subagent's items are not in the payload, so whether it edited is learned only
 * by opening the review (an empty turn then says so). The turn's items all
 * belong to one session; its first item's `session_id` names it. Pure.
 */
export function turnReviewSession(
  turnItems: readonly { session_id: string; diffs: readonly unknown[] }[],
  spawnedAgents = false,
): string | null {
  if (turnItems.length === 0) return null;
  const edits = spawnedAgents || turnItems.some((it) => it.diffs.length > 0);
  return edits ? turnItems[0].session_id : null;
}

/**
 * What a timeline's "diff로 보기" asks for: one edit item (with its subagent id
 * when it is a subagent's), or a turn of a session.
 */
export type TimelineReviewTarget =
  | {
      kind: "item";
      item: { session_id: string; tool_call_id: string; diffs: readonly { path: string }[] };
      agent?: string;
    }
  | { kind: "turn"; session: string; turn: number };

/** The review request for a timeline target, in `project` (pure). */
export function timelineReview(project: string, target: TimelineReviewTarget): ReviewRequest {
  return target.kind === "item"
    ? itemReview(project, target.item, target.agent)
    : turnReview(project, target.session, target.turn);
}
