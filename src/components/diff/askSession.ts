import { create } from "zustand";
import { isTimelineScope, type ReviewScope } from "../../state/reviewScope";
import { isRefineParams } from "../../state/promptRefine";
import { isWriteBlocked, labelOfSession, useClaudeStatus } from "../../state/claudeStatus";
import { useAppStore } from "../../state/store";

/**
 * "이 변경에 대해 묻기" (T05): which Claude session a review tab's reference goes
 * to, and filling it into that session's input through the app's one fill path
 * (`claudeInjectRequest` mode `"fill"` — a bracketed paste, never a submit).
 */

/** The parts of a dock panel read here (a dockview panel has them). */
export interface DockPanelLike {
  id: string;
  title?: string;
  params?: unknown;
}

/** An open Claude session a reference can go to. */
export interface AskSession {
  /** The uuid its panel answers fill requests by (`sessionUuid ?? loadSessionId`). */
  uuid: string;
  panelId: string;
  label: string;
  project: string | null;
}

/** The Claude session of a panel, or null — a codex tab, a prompt-refine session,
 * any other panel, or a Claude tab whose session has no uuid yet. */
export function claudeSessionOf(panel: DockPanelLike): AskSession | null {
  const p = panel.params as
    | { kind?: string; sessionUuid?: string; loadSessionId?: string; project?: string; title?: string }
    | undefined;
  if (p?.kind !== "claudeterm" || isRefineParams(p)) return null;
  // The same key the panel's fill consumer matches requests by (ClaudeTermPanel `myInjectUuid`).
  const uuid = p.sessionUuid ?? p.loadSessionId;
  if (!uuid) return null;
  return {
    uuid,
    panelId: panel.id,
    label: labelOfSession(uuid) ?? panel.title ?? p.title ?? uuid.slice(0, 8),
    project: p.project ?? null,
  };
}

const trimSlash = (p: string): string => p.replace(/\/+$/, "") || "/";

/** Does a session opened in `project` work on the repository at `root`? The same
 * folder, or one inside the other (a project inside a repo, a repo nested in a project). */
export function sameRepo(project: string | null, root: string): boolean {
  if (!project) return false;
  const a = trimSlash(project);
  const b = trimSlash(root);
  return a === b || a.startsWith(`${b}/`) || b.startsWith(`${a}/`);
}

/** Where a review tab's reference goes. */
export type AskTarget =
  /** One session — fill it. */
  | { kind: "session"; session: AskSession }
  /** Several sessions of this repository — the user picks (never a silent guess). */
  | { kind: "choose"; sessions: AskSession[] }
  /** A timeline change whose session has no open tab in this window. */
  | { kind: "closed"; uuid: string }
  /** A git change and no Claude session of this repository on this surface. */
  | { kind: "none" };

/**
 * The session a change's reference goes to (pure — the panels are passed in).
 * A timeline change: the session that made it (`scope.session` — for a
 * subagent's edit too, its parent: the conversation is with the session). A git
 * change has no session: the Claude sessions of that repository on this tab's
 * surface — one is the target, several are the user's choice. Codex sessions are
 * not targets.
 */
export function askTarget(
  cwd: string,
  scope: ReviewScope,
  panels: {
    /** The panel of session `uuid` in this window (any surface, or the dev layer), or null. */
    sessionPanel: (uuid: string) => DockPanelLike | null;
    /** This tab's surface's panels (the primary surface's include the dev layer's). */
    surfacePanels: readonly DockPanelLike[];
  },
): AskTarget {
  if (isTimelineScope(scope)) {
    const panel = panels.sessionPanel(scope.session);
    const session = panel ? claudeSessionOf(panel) : null;
    return session ? { kind: "session", session } : { kind: "closed", uuid: scope.session };
  }
  const seen = new Set<string>();
  const sessions: AskSession[] = [];
  for (const p of panels.surfacePanels) {
    const s = claudeSessionOf(p);
    if (!s || !sameRepo(s.project, cwd) || seen.has(s.uuid)) continue;
    seen.add(s.uuid);
    sessions.push(s);
  }
  if (sessions.length === 0) return { kind: "none" };
  return sessions.length === 1 ? { kind: "session", session: sessions[0] } : { kind: "choose", sessions };
}

/** `picked` (from a list shown earlier — a snapshot) as it is on `panels` now, or
 * null when its session is no longer an open Claude tab there. */
export function stillOpen(picked: AskSession, panels: readonly DockPanelLike[]): AskSession | null {
  for (const p of panels) {
    const s = claudeSessionOf(p);
    if (s?.uuid === picked.uuid) return s;
  }
  return null;
}

/** The outcome of asking to fill. */
export type FillStart = { ok: true; id: string } | { ok: false; reason: string };

/**
 * Ask session `uuid` to fill `text` into its input — mode `"fill"` only, so the
 * consumer writes a bracketed paste and no submit key. Refused (with the reason)
 * when another fill/inject is still pending (taking the slot would drop it) or
 * when the session waits on a prompt (a paste there becomes key presses — the
 * same gate as prompt-refine [적용]).
 */
export function startFill(uuid: string, text: string): FillStart {
  const st = useAppStore.getState();
  if (st.claudeInjectRequest)
    return { ok: false, reason: "다른 입력 채우기가 아직 끝나지 않았습니다 — 잠시 뒤 다시 눌러 주세요." };
  if (isWriteBlocked(useClaudeStatus.getState().entries[uuid]))
    return {
      ok: false,
      reason:
        "세션이 입력을 기다리는 상태입니다(권한 승인·선택 프롬프트 등) — 지금 채우면 참조가 그 화면의 " +
        "키 입력이 됩니다. 그 프롬프트를 처리한 뒤 다시 눌러 주세요.",
    };
  const req = { id: crypto.randomUUID(), uuid, text, mode: "fill" as const };
  st.requestClaudeInject(req);
  return { ok: true, id: req.id };
}

/** What a review tab says about its last ask. */
export type AskNote =
  | { kind: "pending"; id: string; label: string }
  | { kind: "filled"; label: string }
  /** `id`: set when the failure is "our request was replaced in the slot" — the
   * consumer may already have been writing it, so that request's late ack still
   * decides the note. */
  | { kind: "failed"; text: string; id?: string }
  | { kind: "info"; text: string }
  | { kind: "choose"; sessions: AskSession[] }
  | { kind: "closed"; uuid: string }
  | { kind: "none" };

/**
 * Each review tab's last ask note, by the tab's change id. Outside the tab's
 * React tree on purpose: activating the target session can hide the tab (same
 * dock group) and unmount it — the delivery result must still land and be
 * there when the tab shows again.
 */
export const useAskNotes = create<{
  notes: Record<string, AskNote>;
  set: (key: string, note: AskNote | null) => void;
}>((set) => ({
  notes: {},
  set: (key, note) =>
    set((s) => {
      const notes = { ...s.notes };
      if (note) notes[key] = note;
      else delete notes[key];
      return { notes };
    }),
}));

/** Said when our waiting request was replaced in the slot (it may never be written). */
export const DISPLACED_TEXT = "다른 입력 요청이 자리를 차지해 채우지 못했습니다 — 다시 눌러 주세요.";

/**
 * Wait for fill request `id`'s delivery result (the consumer's ack — whether the
 * bytes reached the session) and record it as tab `key`'s note. No timer: an
 * undelivered request stays pending (the session tab is not mounted, or this
 * window is not its driver) and the note says so until it lands or the user
 * cancels.
 *
 * The slot holds one request and other producers overwrite it without asking
 * (dev mode ✓확인). So the slot showing ANOTHER request while ours has no ack
 * ends the wait as a failure — ours may never be written. An emptied slot does
 * not: the consumer clears its own request first and reports the ack right after
 * (ClaudeTermPanel's inject effect), so empty-without-ack is the normal moment
 * between the two. A consumer that was already writing ours when it was replaced
 * still reports ours — that late ack replaces the failure.
 */
export function watchFill(key: string, id: string, label: string): void {
  const ours = (note: AskNote | undefined): boolean =>
    (note?.kind === "pending" || note?.kind === "failed") && note.id === id;
  const settle = (ack: { ok: boolean; reason?: string }) => {
    useAppStore.getState().clearClaudeInjectAck(id);
    // A newer ask (or a cancel / dismiss) replaced this one — its result is not news.
    if (!ours(useAskNotes.getState().notes[key])) return;
    useAskNotes
      .getState()
      .set(
        key,
        ack.ok
          ? { kind: "filled", label }
          : { kind: "failed", text: `채우지 못했습니다 — ${ack.reason ?? "알 수 없는 이유"}` },
      );
  };
  const check = (s: ReturnType<typeof useAppStore.getState>): boolean => {
    const ack = s.claudeInjectAcks.find((a) => a.id === id);
    if (ack) {
      settle(ack);
      return true;
    }
    const note = useAskNotes.getState().notes[key];
    const slot = s.claudeInjectRequest;
    if (note?.kind === "pending" && slot && slot.id !== id)
      useAskNotes.getState().set(key, { kind: "failed", text: DISPLACED_TEXT, id });
    return false;
  };
  if (check(useAppStore.getState())) return;
  const off = useAppStore.subscribe((s) => {
    if (!ours(useAskNotes.getState().notes[key])) return off(); // replaced / cancelled / dismissed
    if (check(s)) off();
  });
}

/** Cancel a pending fill: take the request back if it is still waiting (a request
 * already being written cannot be stopped — its result is then not shown). */
export function cancelFill(key: string, id: string): void {
  const st = useAppStore.getState();
  if (st.claudeInjectRequest?.id === id) st.requestClaudeInject(null);
  useAskNotes.getState().set(key, null);
}
