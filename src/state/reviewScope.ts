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
 * 리뷰할 범위. 세 갈래는 백엔드 `CompareTarget`(`core/src/git/history.rs`)과 같은
 * 모양이라 그대로 `git_compare_files` 에 넘어간다. 범위를 더할 때는 여기 갈래를
 * 하나 더하고 {@link changeId} 의 switch 를 채운다(빠뜨리면 타입 검사가 잡는다).
 */
export type ReviewScope =
  /** 미커밋 변경 전체 — HEAD ↔ 작업트리. */
  | { kind: "worktree" }
  /** 커밋 하나 — 첫 부모 ↔ 그 커밋. */
  | { kind: "commit"; hash: string }
  /** 지금 브랜치 — 기준 브랜치와의 merge-base ↔ HEAD. 기준은 백엔드가 고른다. */
  | { kind: "branch" };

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
 * `range:<root>:<base>..<head>`(브랜치 범위 = `range:<root>:@{base}..HEAD`).
 * 순수 함수 — 주소만 읽는다.
 */
export function changeId(root: string, scope: ReviewScope): string {
  switch (scope.kind) {
    case "worktree":
      return `worktree:${root}`;
    case "commit":
      return `commit:${root}:${scope.hash}`;
    case "branch":
      return `range:${root}:${DEFAULT_BASE}..HEAD`;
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
 * does not. A commit is a fixed change and is never re-read. Pure — the answer
 * (empty, failed, same) is deliberately not an input: a trigger that looks at
 * the content is the auto-fetch loop (`autoFetch.ts`).
 */
export function relistOn(scope: ReviewScope, event: RelistEvent): boolean {
  if (scope.kind === "commit") return false;
  return event.type === "rerequest" || event.isVisible;
}
