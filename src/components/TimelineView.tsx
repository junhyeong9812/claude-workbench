/** One Claude session's change timeline (B3/B4) — the right column of a Claude
 * tab: one continuous list of every tool call grouped by turn. Clicking an item
 * calls `onSelect`; the owning ClaudeTermPanel shows that item's content in a viewer
 * that splits the chat area (left), keeping this list as a single column.
 * Presentational; ClaudeTermPanel feeds it the items/turns for *its* session. */

import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { isMarkdownPath, Markdown } from "./markdown";
import type { TimelineItem } from "../types";

// P6 D3: TimelineItem은 src/types 소유(상태 모듈의 컴포넌트 역의존 해소) —
// 기존 소비처 호환을 위해 재수출.
export type { TimelineItem } from "../types";
import { groupItemsByTurn, sliceRecentTurns } from "./timelineIndex";
import type { SubagentView } from "../hooks/useClaudeTimeline";
import { useFileText } from "../hooks/useFileText";
import { turnReviewSession, type TimelineReviewTarget } from "../state/reviewScope";

/** P1: 한 번에 렌더하는 최근 턴 수 (더 보기로 확장). */
const TURN_RENDER_CAP = 30;

/** Sanitized markdown for tool/session 뷰모드. Media tags are blocked here (unlike
 * the study viewer, which renders local images) — tool output may contain remote
 * `![](https://…)` that would make the webview fetch a URL on open. */
export function MarkdownText({ text }: { text: string }) {
  return <Markdown text={text} className="study-md tl-markdown" blockMedia />;
}


export const KIND_ICON: Record<string, string> = {
  read: "📖",
  edit: "✎",
  delete: "🗑",
  move: "↪",
  search: "🔍",
  execute: "▶",
  think: "💭",
  fetch: "🌐",
  question: "❓",
  plan: "📋",
  other: "•",
};

/** Short uppercase work-type label shown in the timeline row's fixed-width first
 * column (P3) — replaces the emoji so rows read like an aligned activity log. The
 * detail pane keeps the emoji (KIND_ICON). */
export const KIND_LABEL: Record<string, string> = {
  read: "READ",
  edit: "EDIT",
  delete: "DEL",
  move: "MOVE",
  search: "FIND",
  execute: "RUN",
  think: "THINK",
  fetch: "WEB",
  question: "ASK",
  plan: "PLAN",
  other: "·",
};

export const AGENT_BADGE: Record<string, string> = {
  pending: "…",
  in_progress: "▶",
  completed: "✓",
  failed: "✗",
  canceled: "⊘",
};

/** Light path normalization for the worktree-label compare — strips trailing
 * slashes so `/repo` and `/repo/` don't read as different worktrees. (Symlink
 * canonicalization isn't available in the webview; same-spelling absolute paths,
 * which is the normal case, compare correctly.) */
const normPath = (p: string) => p.replace(/\/+$/, "");

/** "diff로 보기" (T04) — a small button on an edit row or a turn head. Clicking
 * it does not select the row (the row's own click does that). */
export function TimelineReviewButton({ title, onClick }: { title: string; onClick: () => void }) {
  return (
    <button
      type="button"
      className="timeline-review-btn"
      title={title}
      aria-label={title}
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
    >
      diff
    </button>
  );
}

export function TimelineView({
  items,
  turns,
  answers,
  dates,
  subagents,
  onExpandAgent,
  selectedId,
  selectedTurn,
  selectedScope,
  scope = "live",
  followBottom = false,
  sessionCwd,
  onSelect,
  onSelectTurn,
  onReview,
}: {
  items: TimelineItem[];
  turns: Map<number, string>;
  answers: Map<number, string>;
  dates: Map<number, string>;
  /** 서브에이전트 프레임(B1). 부모 Agent 아이템 밑에 재귀 중첩되고, 부모를 모르면
   * 자기 턴 밑에 붙는다. 완료 에이전트는 본문이 payload에 없다(`loaded: false`) —
   * 펼칠 때 `onExpandAgent`가 조회한다. */
  subagents?: SubagentView[];
  /** 완료 서브에이전트 본문 요청(펼침·재시도). 없으면 완료 그룹은 접힌 채 남는다. */
  onExpandAgent?: (agentId: string, force?: boolean) => void;
  selectedId: string | null;
  /** The turn whose question/answer is selected (highlights its head), or null.
   * Distinct from `selectedId` (a tool item) — they are mutually exclusive. */
  selectedTurn?: number | null;
  /** Which timeline owns the turn selection. Turn numbers repeat across the live
   * session and each previous task, so a turn is "selected here" only when this
   * view's `scope` matches `selectedScope` — otherwise the same number would
   * highlight/anchor nav in the wrong list. (Tool ids are globally unique, so
   * `selectedId` needs no scope.) */
  selectedScope?: string;
  scope?: string;
  /** When true, scroll the shared container to the bottom as new content arrives
   * (the live timeline). Previous-task lists leave this false. */
  followBottom?: boolean;
  /** The session's own cwd (project). An item whose `cwd` differs ran in another
   * worktree (a subagent isolation worktree) — labeled in the row. */
  sessionCwd?: string;
  onSelect: (item: TimelineItem) => void;
  /** Select a turn (Q&A): view its prompt + full answer in the detail pane.
   * Used by ↑/↓ landing on a question head and by clicking the head/answer. */
  onSelectTurn?: (turn: number) => void;
  /** "diff로 보기" (T04): open an edit item, or a turn's edits, in a review tab.
   * Without it no such button shows (e.g. a timeline whose record the review
   * tab cannot read). Shown only where there is an edit. */
  onReview?: (target: TimelineReviewTarget) => void;
}) {
  // Subagent group folds (B1), keyed by agentId. 값이 없으면 기본은 "본문이
  // 있으면 펼침, 없으면 접힘" — 완료 에이전트는 본문이 lazy라, 기본 펼침으로
  // 두면 세션의 모든 완료 에이전트를 동시에 조회하게 되어 lazy의 의미가 없다.
  const [agentFolds, setAgentFolds] = useState<Map<string, boolean>>(new Map());
  const agentCollapsed = (a: SubagentView) => agentFolds.get(a.id) ?? !a.loaded;
  const toggleAgent = (a: SubagentView) => {
    const next = !agentCollapsed(a); // 새 collapsed 값
    setAgentFolds((prev) => new Map(prev).set(a.id, next));
    // 펼치는 순간 본문을 요청한다(이미 있으면 no-op).
    if (!next && !a.loaded) onExpandAgent?.(a.id);
  };

  // Collapsed turns: fold a whole Q&A (question + answer + its tool items) to its
  // head. The head stays as a ↑/↓ stop (unlike a collapsed *date*, which hides its
  // turns entirely). Keyed by turn number.
  const [collapsedTurns, setCollapsedTurns] = useState<Set<number>>(new Set());
  // The turn a tool item belongs to (searches top-level items and every subagent
  // group). Used to keep keyboard selection valid when a turn is collapsed.
  const itemTurn = (id: string): number | null => {
    for (const it of items) if (it.tool_call_id === id) return it.turn;
    for (const a of subagents ?? [])
      for (const it of a.items) if (it.tool_call_id === id) return a.turn;
    return null;
  };
  const toggleTurn = (turn: number) => {
    const collapsing = !collapsedTurns.has(turn);
    // If the selected item is about to be hidden, promote selection to the turn
    // head so ↑/↓ keeps a valid anchor (else findIndex→-1 jumps to the list end).
    if (collapsing && selectedId && itemTurn(selectedId) === turn) onSelectTurn?.(turn);
    setCollapsedTurns((prev) => {
      const next = new Set(prev);
      if (next.has(turn)) next.delete(turn);
      else next.add(turn);
      return next;
    });
  };

  // Subagents indexed by parent tool-call id (for nesting) and, for those with
  // no known parent, by turn (fallback).
  const agentsByParent = new Map<string, SubagentView[]>();
  const orphanAgentsByTurn = new Map<number, SubagentView[]>();
  for (const a of subagents ?? []) {
    if (a.parent) {
      const arr = agentsByParent.get(a.parent) ?? [];
      arr.push(a);
      agentsByParent.set(a.parent, arr);
    } else {
      const arr = orphanAgentsByTurn.get(a.turn) ?? [];
      arr.push(a);
      orphanAgentsByTurn.set(a.turn, arr);
    }
  }

  // Render-pass cycle/dup guards: the same self-referential subagent graph that
  // could overflow the nav builder would overflow the recursive render below — and
  // also duplicate React keys. Each item/agent renders at most once per pass.
  const renderSeenItem = new Set<string>();
  const renderSeenAgent = new Set<string>();
  // One tool item + (recursively) any subagent groups spawned by it.
  // `agent`: the subagent whose transcript holds this item (none = the session's own).
  const renderItem = (it: TimelineItem, sub: boolean, agent?: string): React.ReactNode => {
    if (renderSeenItem.has(it.tool_call_id)) return null;
    renderSeenItem.add(it.tool_call_id);
    return (
    <Fragment key={it.tool_call_id}>
      <div
        data-tcid={it.tool_call_id}
        className={`timeline-item ${sub ? "timeline-item-sub" : ""} ${
          it.kind === "think" ? "timeline-item-think" : ""
        } ts-${it.agent_status} ${selectedId === it.tool_call_id ? "timeline-item-sel" : ""}`}
        title={it.locations.join("\n")}
        onClick={() => {
          onSelect(it);
          listRef.current?.focus();
        }}
      >
        <span className={`timeline-kind${it.kind === "delete" ? " timeline-kind-del" : ""}`}>
          {KIND_LABEL[it.kind] ?? "·"}
        </span>
        <span className="timeline-title">{it.title || it.kind}</span>
        {it.project_label && <span className="timeline-label">{it.project_label}</span>}
        {it.cwd && sessionCwd && normPath(it.cwd) !== normPath(sessionCwd) && (
          <span className="timeline-worktree" title={`다른 워크트리에서 실행:\n${it.cwd}`}>
            ⌥ {it.cwd.replace(/\/$/, "").split("/").pop()}
          </span>
        )}
        {it.diffs.length > 0 && <span className="timeline-diff">±{it.diffs.length}</span>}
        {onReview && it.diffs.length > 0 && (
          <TimelineReviewButton
            title="이 수정을 diff로 보기"
            onClick={() => onReview({ kind: "item", item: it, agent })}
          />
        )}
        {it.write_status === "written" && <span className="timeline-write">💾</span>}
        <span className={`timeline-status ts-${it.agent_status}`}>
          {AGENT_BADGE[it.agent_status] ?? ""}
        </span>
      </div>
      {(agentsByParent.get(it.tool_call_id) ?? []).map((a) => renderAgent(a))}
    </Fragment>
    );
  };

  // A collapsible subagent group; its items render recursively (agent-in-agent).
  const renderAgent = (a: SubagentView): React.ReactNode => {
    if (renderSeenAgent.has(a.id)) return null;
    renderSeenAgent.add(a.id);
    const collapsed = agentCollapsed(a);
    // Progress over this group's *direct* items only (not nested agents) — keeps
    // the count free of the cycle/dup concerns the recursive render guards against.
    // 카운트는 **메타**에서 온다 — 본문이 lazy라 아직 없어도 진행도는 같은 값이다.
    const { total, completed: done } = a;
    const pct = total > 0 ? Math.round((done / total) * 100) : 0;
    return (
      <div key={a.id} className="timeline-agent">
        <div className="timeline-agent-rail" title={`${done}/${total} 완료`}>
          <div className="timeline-agent-rail-fill" style={{ width: `${pct}%` }} />
        </div>
        <div
          className="timeline-agent-head"
          onClick={() => toggleAgent(a)}
          title={collapsed ? "펼치기" : "접기"}
        >
          <span className="timeline-date-caret">{collapsed ? "▸" : "▾"}</span>
          서브에이전트 {a.id.slice(0, 8)}
          <span className="timeline-agent-count">
            {done}/{total}
          </span>
        </div>
        {!collapsed && a.loaded && a.items.map((it) => renderItem(it, true, a.id))}
        {/* 본문 lazy — 도착 전/실패를 명시한다(빈 그룹으로 보이면 안 된다).
            조회 중이 아닌 미도착 상태(실패, 또는 조회 중 에이전트가 재활성해
            요청이 무효가 된 경우)는 **클릭 가능한 안내**로 둔다 — "불러오는 중"인
            척하며 영영 오지 않는 화면을 만들지 않는다. */}
        {!collapsed && !a.loaded && (
          <div
            className="timeline-agent-lazy timeline-detail-empty"
            onClick={a.loading ? undefined : () => onExpandAgent?.(a.id, true)}
            title={a.loading ? undefined : "본문 불러오기"}
          >
            {a.loading
              ? "불러오는 중…"
              : a.failed
                ? "불러오지 못했습니다 — 클릭해 다시 시도"
                : "본문 불러오기 (클릭)"}
          </div>
        )}
      </div>
    );
  };
  // Every turn shows, even one with no tool calls (a plain Q&A): derive the
  // turn list from the union of prompts, answers, and items (B3). Chronological —
  // oldest at top, newest at the bottom (chat-like); the view follows new content
  // downward so the latest is always at the bottom.
  const turnNos = [
    ...new Set<number>([...turns.keys(), ...answers.keys(), ...items.map((it) => it.turn)]),
  ].sort((a, b) => a - b);

  // P1 렌더 캡: 장세션 DOM 폭증(1만+ 노드) 방지 — 최근 N턴만 그리고 "이전
  // 더 보기"로 확장. nav와 렌더가 같은 visible 목록을 쓴다(화면 일치 원칙).
  const [turnLimit, setTurnLimit] = useState(TURN_RENDER_CAP);
  // 세션이 바뀌면 확장분 리셋(spec §2 — 듀얼 리뷰 #12). 인스턴스는 현재 세션당
  // 패널 1개(실확인)지만, 패널 재사용으로 scope/sessionCwd가 바뀌는 미래
  // 경로에서 이전 세션의 확장이 새 장세션에 이월되는 것을 방어한다.
  useEffect(() => {
    setTurnLimit(TURN_RENDER_CAP);
  }, [scope, sessionCwd]);
  const { visible: visibleTurnNos, hiddenCount } = sliceRecentTurns(turnNos, turnLimit);
  // 선택(아이템/턴 헤드)이 캡 밖으로 밀리면 그 턴까지 자동 확장(#13) — 창이
  // "최근 N턴"이라 새 턴 유입만으로 선택이 미렌더 되면 하이라이트·↑/↓ 앵커가
  // 화면과 어긋난다. 수렴 조건: needed > turnLimit일 때만 set(1회로 안정).
  useEffect(() => {
    const turn =
      selectedId != null
        ? itemTurn(selectedId)
        : selectedScope === scope
          ? (selectedTurn ?? null)
          : null;
    if (turn == null) return;
    const idx = turnNos.indexOf(turn);
    if (idx < 0) return;
    const needed = turnNos.length - idx;
    if (needed > turnLimit) setTurnLimit(needed);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId, selectedTurn, selectedScope, scope, turnNos.length, turnLimit]);

  // 턴 → 아이템(seq 오름차순) 인덱스 — nav 경로와 렌더 경로가 공유한다.
  // 기존의 턴별 filter+sort(렌더마다 O(T×I)×2)와 결과 동일(특성테스트
  // timelineIndex.test.ts), items 변경 시에만 1회 O(I) 재빌드 (P0 F1).
  const itemsByTurn = useMemo(() => groupItemsByTurn(items), [items]);

  // Collapsed date groups (B8): clicking a date header folds/unfolds its turns.
  const [collapsedDates, setCollapsedDates] = useState<Set<string>>(new Set());
  const toggleDate = (date: string) =>
    setCollapsedDates((prev) => {
      const next = new Set(prev);
      if (next.has(date)) next.delete(date);
      else next.add(date);
      return next;
    });

  // Unified ↑/↓ navigation order (matches the rendered order exactly: newest turn
  // first; within a turn the question head, then each tool item, then the subagent
  // items nested under it — recursively). Skips collapsed date groups (B8) and
  // collapsed subagent groups (B1), mirroring what is actually on screen. A turn
  // head is a `turn` entry; tool/agent items are `item` entries.
  type Nav = { kind: "turn"; turn: number } | { kind: "item"; item: TimelineItem };
  const navEntries: Nav[] = [];
  // Cycle/dup guards: a corrupt or self-referential subagent graph (an item whose
  // spawned agent's items lead back to it) would otherwise recurse forever and
  // overflow the stack — crashing the whole panel to a black screen. Each item and
  // each agent is visited at most once.
  const seenItem = new Set<string>();
  const seenAgent = new Set<string>();
  // Push an item then (recursively) the items of any non-collapsed subagent it spawned.
  const pushItemTree = (it: TimelineItem) => {
    if (seenItem.has(it.tool_call_id)) return;
    seenItem.add(it.tool_call_id);
    navEntries.push({ kind: "item", item: it });
    for (const a of agentsByParent.get(it.tool_call_id) ?? []) pushAgentItems(a);
  };
  function pushAgentItems(a: SubagentView) {
    if (agentCollapsed(a)) return; // collapsed group hides its rows
    if (seenAgent.has(a.id)) return; // cycle guard
    seenAgent.add(a.id);
    // 본문 미도착 그룹은 화면에 행이 없다 — nav도 같은 목록을 쓴다(화면 일치).
    for (const it of a.items) pushItemTree(it);
  }
  for (const turn of visibleTurnNos) {
    if (collapsedDates.has(dates.get(turn) ?? "")) continue;
    navEntries.push({ kind: "turn", turn });
    if (collapsedTurns.has(turn)) continue; // folded turn: head is the only stop
    for (const it of itemsByTurn.get(turn) ?? []) {
      pushItemTree(it);
    }
    for (const a of orphanAgentsByTurn.get(turn) ?? []) pushAgentItems(a);
  }

  const listRef = useRef<HTMLDivElement>(null);

  // A turn is selected *in this view* only when this view owns the turn selection
  // (scope match) — turn numbers repeat across the live session and prior tasks.
  const turnSelected = (turn: number) => selectedTurn === turn && selectedScope === scope;

  // Keep the selected row (a tool item or a question head) scrolled into view as
  // the user arrows through it.
  useEffect(() => {
    if (!listRef.current) return;
    const sel = selectedId
      ? `[data-tcid="${CSS.escape(selectedId)}"]`
      : selectedTurn != null && selectedScope === scope
        ? `[data-turn="${selectedTurn}"]`
        : null;
    if (sel) listRef.current.querySelector(sel)?.scrollIntoView({ block: "nearest" });
    // turnLimit dep: 캡 밖 선택이 자동 확장으로 다음 렌더에 나타나면 그때
    // 스크롤이 재실행돼야 한다(감사 #13 후속 — 확장 전 렌더엔 대상 DOM이 없다).
  }, [selectedId, selectedTurn, selectedScope, scope, turnLimit]);

  // New content arrives at the bottom — follow it down so the latest is in view.
  // Only the live timeline follows (followBottom). The stacked lists share one
  // scroll container, so we scroll that container (the first overflow ancestor),
  // not the content-sized inner list. Fires on *any* content growth (items stream
  // within a turn too), via rAF so layout is settled. Behavior: jump to bottom on
  // first load; afterwards stick to bottom only when already near it, so a manual
  // scroll-up to read history isn't yanked back down.
  // stickBottomRef starts true so a freshly opened (or reopened) timeline lands at
  // the bottom; the scroll listener flips it off when the user scrolls up to read
  // history and back on when they return near the bottom.
  const stickBottomRef = useRef(true);
  // Attach a scroll listener to the shared scroll container to track stickiness.
  useEffect(() => {
    if (!followBottom) return;
    let sc: HTMLElement | null = listRef.current?.parentElement ?? null;
    while (sc) {
      const oy = getComputedStyle(sc).overflowY;
      if (oy === "auto" || oy === "scroll") break;
      sc = sc.parentElement;
    }
    if (!sc) return;
    const el = sc;
    const onScroll = () => {
      stickBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 160;
    };
    el.addEventListener("scroll", onScroll, { passive: true });
    return () => el.removeEventListener("scroll", onScroll);
  }, [followBottom]);
  // Follow content growth to the bottom while sticking. A ResizeObserver on the
  // content catches EVERY height change — new turns, items streaming within a turn,
  // answer text growing, detail rows expanding, async/font layout — not just the
  // [items, turnNos] deps a plain effect would see (which miss text/async growth,
  // the cause of the timeline not scrolling down as content streams). It also fires
  // once on observe, so a freshly opened timeline lands at the bottom. Setting
  // scrollTop doesn't change content size, so there's no observer feedback loop.
  useEffect(() => {
    if (!followBottom) return;
    const content = listRef.current;
    if (!content) return;
    let sc: HTMLElement | null = content.parentElement;
    while (sc) {
      const oy = getComputedStyle(sc).overflowY;
      if (oy === "auto" || oy === "scroll") break;
      sc = sc.parentElement;
    }
    if (!sc) return;
    const el = sc;
    const ro = new ResizeObserver(() => {
      if (stickBottomRef.current) el.scrollTop = el.scrollHeight;
    });
    ro.observe(content);
    return () => ro.disconnect();
  }, [followBottom]);

  // "더 보기"는 목록 위쪽에 DOM을 prepend한다 — 브라우저는 scrollTop을 유지해
  // 보던 위치가 아래로 점프하고, followBottom이 살아 있으면 다음 emit에서 즉시
  // 하단 복귀해 버튼이 무효처럼 보인다(#14). 확장 전 scrollHeight를 기록해
  // 높이차만큼 보정하고, 하단 추종은 해제한다(위 히스토리를 보려는 조작).
  const moreAnchorRef = useRef<{ el: HTMLElement; h: number; top: number } | null>(null);
  const findScroller = (): HTMLElement | null => {
    let sc: HTMLElement | null = listRef.current?.parentElement ?? null;
    while (sc) {
      const oy = getComputedStyle(sc).overflowY;
      if (oy === "auto" || oy === "scroll") break;
      sc = sc.parentElement;
    }
    return sc;
  };
  const showMore = () => {
    const el = findScroller();
    if (el) moreAnchorRef.current = { el, h: el.scrollHeight, top: el.scrollTop };
    stickBottomRef.current = false;
    setTurnLimit((l) => l + TURN_RENDER_CAP);
  };
  useLayoutEffect(() => {
    const a = moreAnchorRef.current;
    if (!a) return;
    moreAnchorRef.current = null;
    a.el.scrollTop = a.top + (a.el.scrollHeight - a.h);
  }, [turnLimit]);

  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    // Enter/Space folds the selected turn head (keyboard reach for the caret).
    if (e.key === "Enter" || e.key === " ") {
      if (selectedTurn != null && selectedScope === scope) {
        e.preventDefault();
        toggleTurn(selectedTurn);
      }
      return;
    }
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    if (navEntries.length === 0) return;
    e.preventDefault();
    const idx = navEntries.findIndex((n) =>
      n.kind === "item" ? n.item.tool_call_id === selectedId : turnSelected(n.turn),
    );
    let next: number;
    if (idx === -1) next = e.key === "ArrowDown" ? 0 : navEntries.length - 1;
    else if (e.key === "ArrowDown") next = Math.min(idx + 1, navEntries.length - 1);
    else next = Math.max(idx - 1, 0);
    const n = navEntries[next];
    if (n.kind === "item") onSelect(n.item);
    else onSelectTurn?.(n.turn);
  };

  // Insert a date divider whenever the date changes between turns (B6). Turns
  // are oldest-first, so dates read oldest→newest down the list.
  let prevDate: string | null = null;
  const turnRows = visibleTurnNos.map((turn) => {
    const date = dates.get(turn) ?? "";
    const showDate = date !== "" && date !== prevDate;
    prevDate = date;
    return { turn, date, showDate };
  });

  return (
    <div className="timeline-list" ref={listRef} tabIndex={0} onKeyDown={onKeyDown}>
      {turnNos.length === 0 && (
        <div className="timeline-empty">에이전트에게 질문하면 여기에 쌓입니다.</div>
      )}
      {hiddenCount > 0 && (
        <button
          className="timeline-more"
          title="오래된 턴은 성능을 위해 접혀 있습니다 — 클릭해 더 렌더"
          onClick={showMore}
        >
          이전 {Math.min(TURN_RENDER_CAP, hiddenCount)}턴 더 보기 (숨김 {hiddenCount})
        </button>
      )}
      {turnRows.map(({ turn, date, showDate }) => {
        const collapsed = collapsedDates.has(date);
        const turnItems = itemsByTurn.get(turn) ?? [];
        const prompt = turns.get(turn);
        const answer = answers.get(turn);
        return (
          <Fragment key={turn}>
            {showDate && (
              <div
                className="timeline-date"
                onClick={() => toggleDate(date)}
                title={collapsed ? "펼치기" : "접기"}
              >
                <span className="timeline-date-caret">{collapsed ? "▸" : "▾"}</span>
                {date}
              </div>
            )}
            {!collapsed && (() => {
              const tCollapsed = collapsedTurns.has(turn);
              const diffCount = turnItems.reduce((a, it) => a + it.diffs.length, 0);
              // A turn that spawned subagents may hold their edits (not in the payload).
              const reviewSession = onReview
                ? turnReviewSession(
                    turnItems,
                    turnItems.some((it) => agentsByParent.has(it.tool_call_id)) ||
                      (orphanAgentsByTurn.get(turn)?.length ?? 0) > 0,
                  )
                : null;
              return (
          <div className="timeline-turn">
            <div
              data-turn={turn}
              className={`timeline-turn-head${
                turnSelected(turn) ? " timeline-turn-head-sel" : ""
              }`}
              title={prompt ?? ""}
              onClick={() => {
                onSelectTurn?.(turn);
                listRef.current?.focus();
              }}
              style={{ cursor: onSelectTurn ? "pointer" : undefined }}
            >
              <span
                className="timeline-turn-caret"
                role="button"
                aria-expanded={!tCollapsed}
                title={tCollapsed ? "펼치기" : "접기"}
                onClick={(e) => {
                  e.stopPropagation();
                  toggleTurn(turn);
                }}
              >
                {tCollapsed ? "▸" : "▾"}
              </span>
              <span className="timeline-turn-q">Q{turn}</span>
              <span className="timeline-turn-prompt">{prompt ?? "(질문)"}</span>
              {tCollapsed && (turnItems.length > 0 || diffCount > 0) && (
                <span className="timeline-turn-sum">
                  {diffCount > 0 ? `±${diffCount} · ` : ""}
                  {turnItems.length} tools
                </span>
              )}
              {onReview && reviewSession && (
                <TimelineReviewButton
                  title={`턴 ${turn}의 수정을 diff로 보기`}
                  onClick={() => onReview({ kind: "turn", session: reviewSession, turn })}
                />
              )}
            </div>
            {!tCollapsed && answer && (
              <div
                className="timeline-answer"
                title="클릭하면 전체 답변 보기"
                onClick={() => onSelectTurn?.(turn)}
                style={{ cursor: onSelectTurn ? "pointer" : undefined }}
              >
                {answer.length > 140 ? `${answer.slice(0, 140)}…` : answer}
              </div>
            )}
            {!tCollapsed && turnItems.map((it) => renderItem(it, false))}
            {!tCollapsed &&
              (orphanAgentsByTurn.get(turn) ?? []).map((a) => renderAgent(a))}
          </div>
              );
            })()}
          </Fragment>
        );
      })}
    </div>
  );
}

interface QOption {
  label?: string;
  description?: string;
}
interface QQuestion {
  question?: string;
  header?: string;
  multiSelect?: boolean;
  options?: QOption[];
}

/** Detail body for an `AskUserQuestion` item: each question with its full option
 * list, and the option(s) the user chose highlighted (matched against the tool
 * result text). The raw result is shown below as ground truth. */
function QuestionDetail({ item }: { item: TimelineItem }) {
  const raw = (item.raw_input ?? null) as { questions?: QQuestion[] } | null;
  const questions = Array.isArray(raw?.questions) ? (raw!.questions as QQuestion[]) : [];
  const chosen = item.content_text ?? "";
  // Whether an option was chosen, matched against the result text. Precise on
  // purpose: a bare substring would mark "auto" selected when the answer is
  // "autonomous". Accept a quoted label (the AskUserQuestion result wraps answers
  // in quotes) or a whole line equal to the label.
  const isSel = (label?: string) => {
    const l = label?.trim();
    if (!l) return false;
    if (chosen.includes(`"${l}"`)) return true;
    return chosen.split(/\r?\n/).some((line) => line.trim() === l);
  };
  return (
    <div className="timeline-detail">
      <div className="timeline-detail-head">
        {KIND_ICON.question} {item.title || "질문"}
      </div>
      {questions.length === 0 && (
        <div className="timeline-detail-empty">질문 내용을 해석할 수 없습니다.</div>
      )}
      {questions.map((q, qi) => (
        <div key={qi} className="timeline-diff-block">
          {q.header && <div className="timeline-detail-label">{q.header}</div>}
          {q.question && <div className="tl-question-text">{q.question}</div>}
          <div className="tl-options">
            {(q.options ?? []).map((o, oi) => (
              <div key={oi} className={`tl-option${isSel(o.label) ? " tl-option-sel" : ""}`}>
                <div className="tl-option-label">
                  {isSel(o.label) ? "✓ " : ""}
                  {o.label}
                </div>
                {o.description && <div className="tl-option-desc">{o.description}</div>}
              </div>
            ))}
          </div>
        </div>
      ))}
      {chosen !== "" && (
        <div className="timeline-diff-block" tabIndex={-1}>
          <div className="timeline-detail-label">선택 (응답)</div>
          <pre className="timeline-detail-text">{chosen}</pre>
        </div>
      )}
    </div>
  );
}

/** Detail body for an `ExitPlanMode` item: the proposed plan text (markdown). */
function PlanDetail({ item, markdown }: { item: TimelineItem; markdown: boolean }) {
  const raw = (item.raw_input ?? null) as { plan?: string } | null;
  const plan = typeof raw?.plan === "string" ? raw.plan : null;
  return (
    <div className="timeline-detail">
      <div className="timeline-detail-head">
        {KIND_ICON.plan} {item.title || "계획"}
      </div>
      <div className="timeline-diff-block" tabIndex={-1}>
        <div className="timeline-detail-label">계획</div>
        {plan != null ? (
          markdown ? (
            <MarkdownText text={plan} />
          ) : (
            <pre className="timeline-detail-text">{plan}</pre>
          )
        ) : (
          <div className="timeline-detail-empty">계획 내용이 없습니다.</div>
        )}
      </div>
      {item.content_text && (
        <div className="timeline-diff-block" tabIndex={-1}>
          <div className="timeline-detail-label">응답</div>
          <pre className="timeline-detail-text">{item.content_text}</pre>
        </div>
      )}
    </div>
  );
}

/** The viewer body for the selected item (B4): the tool input (명령/경로), file
 * diffs (이전→이후), its text content (read result, output, 작성 내용), and — for
 * a read with no inline content — the file itself, fetched on demand. */
export function ItemDetail({ item, markdown = true }: { item: TimelineItem; markdown?: boolean }) {
  // Bash (execute): show the command from raw_input prominently, then the output
  // (content_text), instead of a raw JSON dump.
  const bashCmd =
    item.kind === "execute"
      ? ((item.raw_input as { command?: string } | null)?.command ?? null)
      : null;
  const rawInput =
    item.raw_input != null && bashCmd == null ? JSON.stringify(item.raw_input, null, 2) : null;
  const firstPath = item.locations[0] ?? null;
  const hasContent = item.content_text != null && item.content_text !== "";
  // A read (or any location-only item) with no diff/content: show the file.
  const needsFile = item.diffs.length === 0 && !hasContent && firstPath != null;

  // Fetch the file only for a location-only item (read with no inline content).
  // refreshKey = tool_call_id so selecting a different item re-reads even when it
  // points at the same path (matches the original per-item reset/re-fetch).
  const { text: fileText, err: fileErr } = useFileText(
    needsFile ? firstPath : null,
    "읽기 실패",
    item.tool_call_id,
  );

  if (item.kind === "question") return <QuestionDetail item={item} />;
  if (item.kind === "plan") return <PlanDetail item={item} markdown={markdown} />;

  return (
    <div className="timeline-detail">
      <div className="timeline-detail-head">
        {KIND_ICON[item.kind] ?? "•"} {item.title || item.kind}
      </div>
      {bashCmd != null && (
        <div className="timeline-diff-block" tabIndex={-1}>
          <div className="timeline-detail-label">명령</div>
          <pre className="timeline-detail-text">{bashCmd}</pre>
        </div>
      )}
      {rawInput != null && (
        <div className="timeline-diff-block" tabIndex={-1}>
          <div className="timeline-detail-label">입력</div>
          <pre className="timeline-detail-text">{rawInput}</pre>
        </div>
      )}
      {item.diffs.map((d, i) => (
        <div key={i} className="timeline-diff-block" tabIndex={-1}>
          <div className="timeline-detail-path">{d.path}</div>
          {d.old_text != null && d.old_text !== "" && (
            <pre className="timeline-diff-old">{d.old_text}</pre>
          )}
          {markdown && isMarkdownPath(d.path) ? (
            <div className="timeline-diff-new-md">
              <MarkdownText text={d.new_text} />
            </div>
          ) : (
            <pre className="timeline-diff-new">{d.new_text}</pre>
          )}
        </div>
      ))}
      {hasContent && (
        <div className="timeline-diff-block" tabIndex={-1}>
          <div className="timeline-detail-label">내용</div>
          {markdown ? (
            <MarkdownText text={item.content_text!} />
          ) : (
            <pre className="timeline-detail-text">{item.content_text}</pre>
          )}
        </div>
      )}
      {needsFile && (
        <div className="timeline-diff-block" tabIndex={-1}>
          <div className="timeline-detail-path">{firstPath}</div>
          {fileText != null &&
            (markdown && !!firstPath && isMarkdownPath(firstPath) ? (
              <MarkdownText text={fileText} />
            ) : (
              <pre className="timeline-detail-text">{fileText}</pre>
            ))}
          {fileErr != null && <div className="timeline-detail-empty">{fileErr}</div>}
          {fileText == null && fileErr == null && (
            <div className="timeline-detail-empty">불러오는 중…</div>
          )}
        </div>
      )}
    </div>
  );
}
