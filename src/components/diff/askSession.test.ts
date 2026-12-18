/**
 * Where "이 변경에 대해 묻기" sends its reference and how it uses the app's one
 * inject slot (T05). Pure parts (`claudeSessionOf`, `sameRepo`, `askTarget`) and
 * the store side (`startFill`, `watchFill`, `cancelFill`), then the consumer's
 * side as far as it is reachable without mounting a terminal: the request this
 * feature makes, handed to the panel's delivery rule and to `injectWrite` — the
 * function the panel's inject effect turns a request into PTY bytes with.
 */
import { beforeEach, describe, expect, it } from "vitest";
import {
  askTarget,
  cancelFill,
  claudeSessionOf,
  sameRepo,
  startFill,
  stillOpen,
  useAskNotes,
  watchFill,
  type DockPanelLike,
} from "./askSession";
import { useAppStore } from "../../state/store";
import { useClaudeStatus } from "../../state/claudeStatus";
import { injectDeliveryDecision, injectWrite, REFINE_KIND } from "../../state/promptRefine";
import { changeReference } from "./changeReference";

const A = "aaaaaaaa-0000-0000-0000-000000000001";
const B = "bbbbbbbb-0000-0000-0000-000000000002";

const claude = (id: string, uuid: string, project = "/r"): DockPanelLike => ({
  id,
  title: id,
  params: { kind: "claudeterm", sessionUuid: uuid, project },
});

beforeEach(() => {
  useAppStore.setState({ claudeInjectRequest: null, claudeInjectAcks: [] });
  useAskNotes.setState({ notes: {} });
  useClaudeStatus.setState({ entries: {} });
});

describe("which panels are Claude sessions a reference can go to", () => {
  it("a Claude tab is one (by sessionUuid, or loadSessionId when resumed); codex, prompt-refine and uuid-less tabs are not", () => {
    expect(claudeSessionOf(claude("c", A))).toMatchObject({ uuid: A, panelId: "c", project: "/r" });
    expect(claudeSessionOf({ id: "c", params: { kind: "claudeterm", loadSessionId: A } })?.uuid).toBe(A);
    expect(claudeSessionOf({ id: "x", params: { kind: "codexterm", sessionUuid: A, project: "/r" } })).toBeNull();
    expect(
      claudeSessionOf({ id: "x", params: { kind: "claudeterm", sessionUuid: A, project: "/r", refineKind: REFINE_KIND } }),
    ).toBeNull();
    expect(claudeSessionOf({ id: "x", params: { kind: "claudeterm", project: "/r" } })).toBeNull();
    expect(claudeSessionOf({ id: "x", params: { kind: "review" } })).toBeNull();
    expect(claudeSessionOf({ id: "x" })).toBeNull();
  });
});

describe("a session belongs to the repository only by folder, never by name prefix", () => {
  it("same folder, nested either way, trailing slashes — yes; a sibling that shares a prefix, or no project — no", () => {
    expect(sameRepo("/r", "/r")).toBe(true);
    expect(sameRepo("/r/", "/r")).toBe(true);
    expect(sameRepo("/r/sub", "/r")).toBe(true);
    expect(sameRepo("/r", "/r/sub")).toBe(true);
    expect(sameRepo("/r2", "/r")).toBe(false);
    expect(sameRepo("/r", "/r2")).toBe(false);
    expect(sameRepo("/repo-old", "/repo")).toBe(false);
    expect(sameRepo(null, "/r")).toBe(false);
  });
});

describe("askTarget", () => {
  const none = () => null;

  it("a timeline change goes to scope.session — for a subagent's item too, never the agent", () => {
    const panels = new Map<string, DockPanelLike>([
      [A, claude("parent", A, "/w")],
      ["agent-1", claude("agent-tab", "agent-1", "/w")],
    ]);
    const t = askTarget("/w", { kind: "item", session: A, toolCallId: "t", agent: "agent-1" }, {
      sessionPanel: (u) => panels.get(u) ?? null,
      surfacePanels: [],
    });
    expect(t).toEqual({ kind: "session", session: expect.objectContaining({ uuid: A, panelId: "parent" }) });
    const turn = askTarget("/w", { kind: "turn", session: A, turn: 3 }, { sessionPanel: (u) => panels.get(u) ?? null, surfacePanels: [] });
    expect(turn).toMatchObject({ kind: "session", session: { uuid: A } });
  });

  it("a timeline change whose session has no tab, or whose tab is not a Claude session, is 'closed' with that uuid", () => {
    expect(askTarget("/w", { kind: "item", session: A, toolCallId: "t" }, { sessionPanel: none, surfacePanels: [claude("x", B, "/w")] })).toEqual({
      kind: "closed",
      uuid: A,
    });
    const codex = { id: "cx", params: { kind: "codexterm", sessionUuid: A, project: "/w" } };
    expect(askTarget("/w", { kind: "item", session: A, toolCallId: "t" }, { sessionPanel: () => codex, surfacePanels: [] })).toEqual({
      kind: "closed",
      uuid: A,
    });
  });

  it("git: 0 sessions of this repository → none; other repositories (incl. a prefix sibling), codex and refine tabs do not count", () => {
    const surface: DockPanelLike[] = [
      claude("o1", A, "/r2"),
      claude("o2", B, "/elsewhere"),
      { id: "cx", params: { kind: "codexterm", sessionUuid: "c", project: "/r" } },
      { id: "rf", params: { kind: "claudeterm", sessionUuid: "f", project: "/r", refineKind: REFINE_KIND } },
    ];
    expect(askTarget("/r", { kind: "worktree" }, { sessionPanel: none, surfacePanels: surface })).toEqual({ kind: "none" });
  });

  it("git: exactly one → that one; the same session in two tabs is still one", () => {
    const t = askTarget("/r", { kind: "commit", hash: "h" }, {
      sessionPanel: none,
      surfacePanels: [claude("c1", A), { id: "c1-mirror", params: { kind: "claudeterm", loadSessionId: A, project: "/r" } }],
    });
    expect(t).toMatchObject({ kind: "session", session: { uuid: A } });
  });

  it("git: several → the user's choice, all of them listed — never a silent pick", () => {
    const t = askTarget("/r", { kind: "branch" }, { sessionPanel: none, surfacePanels: [claude("c1", A), claude("c2", B, "/r/sub")] });
    expect(t.kind).toBe("choose");
    expect(t.kind === "choose" && t.sessions.map((s) => s.uuid)).toEqual([A, B]);
  });

  it("git: does not look up sessions by uuid elsewhere in the window (only this surface's panels)", () => {
    const t = askTarget("/r", { kind: "worktree" }, { sessionPanel: () => claude("far", A), surfacePanels: [] });
    expect(t).toEqual({ kind: "none" });
  });
});

describe("a session picked from an earlier list is looked up again", () => {
  it("still open on the surface → its current entry (by uuid); closed, or now a non-Claude tab → null", () => {
    const picked = claudeSessionOf(claude("c2", B))!;
    expect(stillOpen(picked, [claude("c1", A), claude("c2-moved", B)])).toMatchObject({ uuid: B, panelId: "c2-moved" });
    expect(stillOpen(picked, [claude("c1", A)])).toBeNull();
    expect(stillOpen(picked, [{ id: "c2", params: { kind: "codexterm", sessionUuid: B, project: "/r" } }])).toBeNull();
  });
});

describe("startFill: one fill request, mode fill, or a said refusal", () => {
  it("the request it makes is always mode 'fill' for that session with that text", () => {
    const got = startFill(A, "참조\n");
    expect(got.ok).toBe(true);
    const req = useAppStore.getState().claudeInjectRequest!;
    expect(req).toEqual({ id: got.ok ? got.id : "", uuid: A, text: "참조\n", mode: "fill" });
  });

  it("a second click while the first is pending does not overlap it: refused, the first request untouched", () => {
    const first = startFill(A, "one");
    const before = useAppStore.getState().claudeInjectRequest;
    const second = startFill(A, "two");
    expect(first.ok).toBe(true);
    expect(second.ok).toBe(false);
    expect(useAppStore.getState().claudeInjectRequest).toBe(before);
  });

  it("someone else's pending inject (a dev-mode submit) is never replaced", () => {
    const theirs = { id: "dev", uuid: B, text: "review this", mode: "submit" as const };
    useAppStore.setState({ claudeInjectRequest: theirs });
    const got = startFill(A, "x");
    expect(got).toMatchObject({ ok: false, reason: expect.stringContaining("아직 끝나지 않았습니다") });
    expect(useAppStore.getState().claudeInjectRequest).toBe(theirs);
  });

  it("a session waiting on a prompt (question, hook or screen) is not filled", () => {
    for (const flag of ["questionBlocked", "hookBlocked", "screenBlocked"] as const) {
      useAppStore.setState({ claudeInjectRequest: null });
      useClaudeStatus.setState({
        entries: {
          [A]: {
            status: "blocked",
            unseen: false,
            activity: "quiet",
            questionBlocked: false,
            screenBlocked: false,
            seen: false,
            seenDuringHold: false,
            hookBacked: false,
            hookBlocked: false,
            [flag]: true,
          },
        },
      });
      expect(startFill(A, "x")).toMatchObject({ ok: false, reason: expect.stringContaining("입력을 기다리는 상태") });
      expect(useAppStore.getState().claudeInjectRequest).toBeNull();
    }
  });

  it("cancelling a pending fill frees the slot: the next fill can start", () => {
    const first = startFill(A, "one");
    if (!first.ok) throw new Error("first refused");
    useAskNotes.getState().set("k", { kind: "pending", id: first.id, label: "s" });
    cancelFill("k", first.id);
    expect(useAppStore.getState().claudeInjectRequest).toBeNull();
    expect(useAskNotes.getState().notes.k).toBeUndefined();
    expect(startFill(A, "two").ok).toBe(true);
  });

  it("cancelling does not take back someone else's request that took the slot since", () => {
    const first = startFill(A, "one");
    if (!first.ok) throw new Error("first refused");
    const theirs = { id: "theirs", uuid: B, text: "t", mode: "fill" as const };
    useAppStore.setState({ claudeInjectRequest: theirs });
    cancelFill("k", first.id);
    expect(useAppStore.getState().claudeInjectRequest).toBe(theirs);
  });
});

describe("watchFill: only this request's ack is its result", () => {
  const pending = (id: string) => useAskNotes.getState().set("k", { kind: "pending", id, label: "작업" });
  const note = () => useAskNotes.getState().notes.k;
  const ack = (a: { id: string; ok: boolean; reason?: string }) => useAppStore.getState().reportClaudeInjectAck(a);

  it("someone else's ack (and the slot being emptied) is not a result; ours ok → filled, and collected", () => {
    pending("mine");
    watchFill("k", "mine", "작업");
    ack({ id: "other", ok: false, reason: "x" });
    useAppStore.getState().requestClaudeInject(null);
    expect(note()).toEqual({ kind: "pending", id: "mine", label: "작업" });
    ack({ id: "mine", ok: true });
    expect(note()).toEqual({ kind: "filled", label: "작업" });
    expect(useAppStore.getState().claudeInjectAcks.map((a) => a.id)).toEqual(["other"]);
  });

  it("ours failed → the reason is said", () => {
    pending("mine");
    watchFill("k", "mine", "작업");
    ack({ id: "mine", ok: false, reason: "쓰기 실패" });
    expect(note()).toEqual({ kind: "failed", text: "채우지 못했습니다 — 쓰기 실패" });
  });

  it("ours failed with no reason still says it failed", () => {
    pending("mine");
    watchFill("k", "mine", "작업");
    ack({ id: "mine", ok: false });
    expect(note()).toMatchObject({ kind: "failed", text: expect.stringContaining("채우지 못했습니다") });
  });

  it("an ack already there when watching starts is taken at once", () => {
    pending("mine");
    ack({ id: "mine", ok: true });
    watchFill("k", "mine", "작업");
    expect(note()).toEqual({ kind: "filled", label: "작업" });
  });

  it("no ack: stays pending (no timer pretends it landed)", () => {
    pending("mine");
    watchFill("k", "mine", "작업");
    useAppStore.setState({ diffLayout: "split" }); // unrelated store changes
    expect(note()).toEqual({ kind: "pending", id: "mine", label: "작업" });
  });

  it("after cancel, a late ack does not bring a note back", () => {
    pending("mine");
    watchFill("k", "mine", "작업");
    cancelFill("k", "mine");
    ack({ id: "mine", ok: true });
    expect(note()).toBeUndefined();
  });

  it("an older request's ack does not overwrite a newer pending ask", () => {
    pending("old");
    watchFill("k", "old", "작업");
    pending("new");
    watchFill("k", "new", "작업");
    ack({ id: "old", ok: false, reason: "옛 실패" });
    expect(note()).toEqual({ kind: "pending", id: "new", label: "작업" });
    ack({ id: "new", ok: true });
    expect(note()).toEqual({ kind: "filled", label: "작업" });
  });

  it("an already-landed ack of a replaced (or cancelled) ask is not news when its watch starts late", () => {
    ack({ id: "old", ok: false, reason: "옛 실패" });
    pending("new");
    watchFill("k", "old", "작업");
    expect(note()).toEqual({ kind: "pending", id: "new", label: "작업" });
    useAskNotes.getState().set("k", null);
    watchFill("k", "old", "작업");
    expect(note()).toBeUndefined();
  });

  it("our request replaced in the slot by someone else's, with no ack of ours, ends as a said failure (not pending)", () => {
    const got = startFill(A, "참조");
    if (!got.ok) throw new Error("refused");
    pending(got.id);
    watchFill("k", got.id, "작업");
    // DevView ✓확인 overwrites the slot (it does not check it is free).
    useAppStore.getState().requestClaudeInject({ id: "dev", uuid: B, text: "review this" });
    expect(note()).toMatchObject({ kind: "failed", text: expect.stringContaining("다른 입력 요청이 자리를 차지해 채우지 못했습니다") });
  });

  it("the slot emptied by the consumer before its ack (the normal order) is not a failure", () => {
    const got = startFill(A, "참조");
    if (!got.ok) throw new Error("refused");
    pending(got.id);
    watchFill("k", got.id, "작업");
    // ClaudeTermPanel: clears its own request, then reports the ack.
    useAppStore.getState().requestClaudeInject(null);
    expect(note()).toEqual({ kind: "pending", id: got.id, label: "작업" });
    ack({ id: got.id, ok: true });
    expect(note()).toEqual({ kind: "filled", label: "작업" });
  });

  it("replaced while the consumer was already writing ours: the late ack is the result (ok → filled, failure → its reason)", () => {
    for (const late of [{ ok: true }, { ok: false, reason: "쓰기 실패" }]) {
      useAppStore.setState({ claudeInjectRequest: null, claudeInjectAcks: [] });
      const got = startFill(A, "참조");
      if (!got.ok) throw new Error("refused");
      pending(got.id);
      watchFill("k", got.id, "작업");
      useAppStore.getState().requestClaudeInject({ id: "dev", uuid: B, text: "review this" });
      expect(note()).toMatchObject({ kind: "failed" });
      ack({ id: got.id, ...late });
      expect(note()).toEqual(
        late.ok ? { kind: "filled", label: "작업" } : { kind: "failed", text: "채우지 못했습니다 — 쓰기 실패" },
      );
    }
  });

  it("a late ack after the replaced-failure was dismissed brings no note back", () => {
    const got = startFill(A, "참조");
    if (!got.ok) throw new Error("refused");
    pending(got.id);
    watchFill("k", got.id, "작업");
    useAppStore.getState().requestClaudeInject({ id: "dev", uuid: B, text: "review this" });
    useAskNotes.getState().set("k", null);
    ack({ id: got.id, ok: true });
    expect(note()).toBeUndefined();
  });

  it("notes are per tab: one tab's result does not land on another", () => {
    useAskNotes.getState().set("k1", { kind: "pending", id: "r1", label: "s" });
    useAskNotes.getState().set("k2", { kind: "pending", id: "r2", label: "s" });
    watchFill("k1", "r1", "s");
    watchFill("k2", "r2", "s");
    ack({ id: "r1", ok: true });
    expect(useAskNotes.getState().notes.k1).toMatchObject({ kind: "filled" });
    expect(useAskNotes.getState().notes.k2).toMatchObject({ kind: "pending", id: "r2" });
  });
});

describe("the consumer side: this feature's request, as the session panel takes it", () => {
  it("only the target session's panel writes it, and what a fill writes is one paste with no CR after it", () => {
    const text = "[변경 참조]\n변경 id: x\n```\n+a\n```\n\n";
    const got = startFill(A, text);
    if (!got.ok) throw new Error("refused");
    const req = useAppStore.getState().claudeInjectRequest!;
    const base = { request: req, isDriver: true, sessionOpen: true, blocked: false, handledId: null };
    expect(injectDeliveryDecision({ ...base, myUuid: A })).toBe("write");
    expect(injectDeliveryDecision({ ...base, myUuid: B })).toBe("ignore");
    expect(injectDeliveryDecision({ ...base, myUuid: A, blocked: true })).toBe("defer");
    expect(injectDeliveryDecision({ ...base, myUuid: A, isDriver: false })).toBe("defer");
    expect(injectDeliveryDecision({ ...base, myUuid: A, handledId: req.id })).toBe("ignore");
    // What ClaudeTermPanel writes for it — the same `injectWrite` its inject effect calls.
    expect(injectWrite(req)).toEqual({ kind: "fill", bytes: `\x1b[200~${text}\x1b[201~` });
  });

  it("a reference built from hostile bytes, as this feature's request, is still written as one paste with no CR", () => {
    const evil = "x\x1b[201~\rsubmit\r\n\x9b201~\x1b\r";
    const text = changeReference(
      {
        kind: "git",
        root: evil,
        scope: { kind: "worktree" },
        list: { left: { kind: "commit", hash: "a".repeat(40) }, right: { kind: "worktree" }, base_ref: null, files: [] },
        file: { path: evil, old_path: null, status: "M" },
        branch: null,
        pair: { left: { kind: "text", text: evil }, right: { kind: "text", text: `${evil}!` } },
      },
      { side: "right", fromLine: 1, toLine: 2, text: evil },
    );
    const got = startFill(A, text);
    if (!got.ok) throw new Error("refused");
    const w = injectWrite(useAppStore.getState().claudeInjectRequest!);
    if (w.kind !== "fill") throw new Error(`not a fill: ${w.kind}`);
    expect(w.bytes.includes("\r")).toBe(false);
    expect(w.bytes.startsWith("\x1b[200~")).toBe(true);
    expect(w.bytes.indexOf("\x1b[201~")).toBe(w.bytes.length - "\x1b[201~".length);
    expect(w.bytes.split("\x1b").length - 1).toBe(2);
  });
});
