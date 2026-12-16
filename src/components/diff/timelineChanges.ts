import { invoke } from "@tauri-apps/api/core";
import { errText } from "../../utils/error";
import { changeId, type TimelineScope } from "../../state/reviewScope";
import type { ComparePair } from "./compare";
import { lineStat } from "./lineDiff";

/** Wire type of `claude_change_items` (`src-tauri/src/commands/claude/store.rs` `ChangeItem`). */
export interface ChangeItem {
  tool_call_id: string;
  turn: number;
  seq: number;
  title: string;
  diffs: { path: string; old_text: string | null; new_text: string }[];
  /** Set when a subagent made this edit: its id, and the spawning call's description. */
  agent?: string;
  agent_label?: string;
  /** Past the answer's body budget: no `diffs`, only each fragment's file
   * (`paths`) and the call's body size — read the call by its address to see it. */
  deferred?: boolean;
  paths?: string[];
  body_bytes?: number;
}

/** Wire type of the `claude_change_items` answer (`ChangeItems`). */
export interface ChangeItems {
  items: ChangeItem[];
  /** Turn lookup: subagent records of the session whose turn is unknown (left out). */
  unattributed_agents: number;
  /** The body budget the answer was held to (bytes). */
  body_budget?: number;
}

/**
 * One row of a timeline review: one fragment an edit call wrote. An Edit is
 * one fragment, a MultiEdit one per edit, a Write its whole content (no prior
 * text). The two texts are the call's own strings — a piece of the file, not
 * the file (spec §8 assumption 2) — so the diff of a row is a fragment diff.
 */
export interface TimelineChange {
  /** Row identity in the list: `<tool_call_id>#<fragment index>`. */
  key: string;
  /** The edit call's change id `<session>:<tool_call_id>` (spec §0) — what a
   * question about this row refers to (T05). */
  changeId: string;
  toolCallId: string;
  /** Position of the call in the list, from 1 (time order). */
  order: number;
  /** This fragment's index in its call, and how many the call has. */
  fragment: number;
  fragments: number;
  /** The tool, read off the fragment's shape (see {@link timelineChanges}). */
  tool: "Edit" | "MultiEdit" | "Write";
  path: string;
  /** null = no prior text (a Write). */
  oldText: string | null;
  newText: string;
  /** Lines added / removed by this fragment; null when too large to count. */
  stat: { added: number; removed: number } | null;
  /** The subagent that made it (null = the session itself), and its spawning call's description. */
  agent: string | null;
  agentLabel: string | null;
  /** Its body was left out of the answer (budget) — `oldText`/`newText` are empty;
   * the call is read by address when chosen. `bodyBytes` = the call's body size. */
  deferred: boolean;
  bodyBytes: number | null;
}

/**
 * The tool of a deferred call (its fragments' shape is not in the answer).
 * 단순화: read off the title's first word ("Edit /path"), else "Edit" — only a
 * label; the fetched fragments carry the real shape.
 */
const toolOfTitle = (title: string): TimelineChange["tool"] => {
  const w = title.split(" ")[0];
  return w === "Write" || w === "MultiEdit" ? w : "Edit";
};

/**
 * The rows of a timeline review from the recorded calls (pure): calls in the
 * order the record gives them — a turn's answer already has each subagent's
 * edits right after the call that spawned it, and `seq` only orders calls of
 * one transcript, so it must not reorder across them — each call's fragments
 * in its own order. A file edited several
 * times stays several rows — each row is one change, not the file's net change
 * (that is the uncommitted review's job). A call without fragments is no row.
 *
 * 단순화: the tool name is read off the shape — no prior text = Write, several
 * fragments = MultiEdit, else Edit (the only tools whose input becomes `diffs`,
 * `core/src/jsonl/map/extract.rs`). A MultiEdit of one edit reads as "Edit".
 * Carry the tool name in `ChangeItem` if that label matters.
 */
export function timelineChanges(session: string, items: readonly ChangeItem[]): TimelineChange[] {
  const out: TimelineChange[] = [];
  let order = 0;
  for (const it of items) {
    if (it.deferred) {
      order++;
      const id = changeId("", { kind: "item", session, toolCallId: it.tool_call_id });
      const paths = it.paths ?? [];
      paths.forEach((path, i) => {
        out.push({
          key: `${it.tool_call_id}#${i}`,
          changeId: id,
          toolCallId: it.tool_call_id,
          order,
          fragment: i + 1,
          fragments: paths.length,
          tool: toolOfTitle(it.title),
          path,
          oldText: null,
          newText: "",
          stat: null,
          agent: it.agent ?? null,
          agentLabel: it.agent_label ?? null,
          deferred: true,
          bodyBytes: it.body_bytes ?? null,
        });
      });
      continue;
    }
    if (it.diffs.length === 0) continue;
    order++;
    const id = changeId("", { kind: "item", session, toolCallId: it.tool_call_id });
    it.diffs.forEach((d, i) => {
      out.push({
        key: `${it.tool_call_id}#${i}`,
        changeId: id,
        toolCallId: it.tool_call_id,
        order,
        fragment: i + 1,
        fragments: it.diffs.length,
        tool: d.old_text == null ? "Write" : it.diffs.length > 1 ? "MultiEdit" : "Edit",
        path: d.path,
        oldText: d.old_text,
        newText: d.new_text,
        stat: lineStat(d.old_text ?? "", d.new_text),
        agent: it.agent ?? null,
        agentLabel: it.agent_label ?? null,
        deferred: false,
        bodyBytes: null,
      });
    });
  }
  return out;
}

/** The two sides of a row for the diff view: no prior text is an absent left side. */
export function changePair(c: TimelineChange): ComparePair {
  return {
    left: c.oldText == null ? { kind: "absent" } : { kind: "text", text: c.oldText },
    right: { kind: "text", text: c.newText },
  };
}

/** The backend's lookup failures in words — "not found" is said, never an empty list. */
const LOOKUP_ERRORS: Record<string, string> = {
  "Session transcript not found":
    "세션 기록을 찾을 수 없습니다 — 기록 파일이 지워졌고 저장된 스냅샷도 없습니다",
  "Subagent transcript not found": "서브에이전트 기록을 찾을 수 없습니다 — 기록 파일이 지워졌습니다",
  "Timeline item not found in the transcript":
    "이 수정 항목을 세션 기록에서 찾지 못했습니다 — 기록이 바뀌었거나 지워졌습니다",
  "Turn not found in the transcript": "이 턴을 세션 기록에서 찾지 못했습니다 — 기록이 바뀌었거나 지워졌습니다",
};

/**
 * The recorded edit calls of a timeline scope, read by address from the
 * session's record (`claude_change_items` — transcript, else the saved
 * snapshot). `project` is the session's project (where the snapshot lives).
 */
export async function loadChangeItems(project: string, scope: TimelineScope): Promise<ChangeItems> {
  try {
    return await invoke<ChangeItems>("claude_change_items", {
      project,
      uuid: scope.session,
      agentId: scope.kind === "item" ? (scope.agent ?? null) : null,
      toolCallId: scope.kind === "item" ? scope.toolCallId : null,
      turn: scope.kind === "turn" ? scope.turn : null,
    });
  } catch (e) {
    const msg = errText(e, "수정 내용을 가져오지 못했습니다");
    const unreadable = /^Read subagent records: (.*)$/.exec(msg);
    if (unreadable) throw new Error(`서브에이전트 기록을 읽지 못했습니다 — ${unreadable[1]}`);
    throw new Error(LOOKUP_ERRORS[msg] ?? msg);
  }
}
