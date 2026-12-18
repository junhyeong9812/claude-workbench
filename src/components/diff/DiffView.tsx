import { useEffect, useRef, type ReactNode } from "react";
import { EditorView, basicSetup } from "codemirror";
import { EditorState, type Extension, type StateCommand } from "@codemirror/state";
import { MergeView, goToNextChunk, goToPreviousChunk, unifiedMergeView } from "@codemirror/merge";
import { useAppStore } from "../../state/store";
import { langFor } from "../cmLang";
import { cmThemeExt } from "../cmTheme";
import type { ComparePair, FileSide } from "./compare";
import type { DiffSelection } from "./changeReference";
import { DIFF_MAX_LINES, lineCount, lineDiff } from "./lineDiff";

/** What the view shows for a pair: a drawn diff, or a sentence saying why not. */
export type DiffContent =
  | {
      kind: "draw";
      left: string;
      right: string;
      /** One side does not exist — compared against an empty side; or line
       * endings changed too (the editor normalizes them, so it cannot show it). */
      note: string | null;
    }
  | { kind: "message"; text: string };

const EOL_NOTE = "줄 끝(CRLF/LF)도 바뀌었습니다";
const lf = (s: string) => s.replace(/\r\n/g, "\n");

const fmtSize = (n: number): string =>
  n < 1024 ? `${n}B` : n < 1024 * 1024 ? `${(n / 1024).toFixed(1)}KB` : `${(n / 1024 / 1024).toFixed(1)}MB`;

/** One side in words, for the "not drawn" sentences. */
function sideText(s: FileSide): string {
  switch (s.kind) {
    case "absent":
      return "없음";
    case "text":
      return "텍스트";
    case "binary":
      return `이진 ${fmtSize(s.size)}`;
    case "too_large":
      // Reading stopped at limit + 1 — the true size is at least this.
      return `${fmtSize(s.size)}${s.size === s.limit + 1 ? " 이상" : ""} (상한 ${fmtSize(s.limit)})`;
  }
}

/**
 * Decide what to show for `pair` — never an empty diff in place of something the
 * view could not compare (missing, binary, over a limit), and an explicit
 * "변경 없음" when both sides are equal. Pure — tested.
 */
export function diffContent(pair: ComparePair, absentLeftNote = "새 파일"): DiffContent {
  const { left, right } = pair;
  const both = `왼쪽(이전): ${sideText(left)} · 오른쪽(이후): ${sideText(right)}`;
  if (left.kind === "too_large" || right.kind === "too_large")
    return { kind: "message", text: `파일이 너무 커서 불러오지 않았습니다 — ${both}` };
  if (left.kind === "binary" || right.kind === "binary")
    return { kind: "message", text: `이진 파일이라 내용을 비교하지 않습니다 — ${both}` };
  if (left.kind === "absent" && right.kind === "absent")
    return { kind: "message", text: "양쪽 어디에도 파일이 없습니다" };
  const l = left.kind === "text" ? left.text : "";
  const r = right.kind === "text" ? right.text : "";
  const absentNote = left.kind === "absent" ? absentLeftNote : right.kind === "absent" ? "삭제된 파일" : null;
  if (absentNote && l === "" && r === "")
    return { kind: "message", text: `${absentNote} — 내용이 비어 있습니다` };
  if (!absentNote && l === r) return { kind: "message", text: "변경 없음 — 두 쪽 내용이 같습니다" };
  // The editor reads \r\n and \n alike, so an ending-only change would draw as
  // "nothing changed" while git lists the file as modified — say it instead.
  if (!absentNote && lf(l) === lf(r))
    return { kind: "message", text: "줄 끝(CRLF/LF)만 다릅니다 — 내용은 같습니다" };
  // 단순화: an ending change is noticed when one side has CRLF and the other has
  // none; a mixed-ending file whose endings change only on some lines is not
  // flagged (those lines draw as unchanged). Fix by comparing endings per
  // aligned line if mixed-ending files show up in review.
  const note =
    absentNote ?? (l.includes("\r\n") !== r.includes("\r\n") ? EOL_NOTE : null);
  const nl = lineCount(l);
  const nr = lineCount(r);
  if (nl > DIFF_MAX_LINES || nr > DIFF_MAX_LINES)
    return {
      kind: "message",
      text:
        `너무 커서 비교를 그리지 않습니다 — 왼쪽 ${nl.toLocaleString()}줄 · 오른쪽 ` +
        `${nr.toLocaleString()}줄 (상한 ${DIFF_MAX_LINES.toLocaleString()}줄)`,
    };
  return { kind: "draw", left: l, right: r, note };
}

/**
 * The selected lines of `state` (one side's editor), or null when nothing is
 * selected (a bare cursor). A selection that ends at the start of a line does
 * not take that line. Pure — tested.
 */
export function selectionOf(state: EditorState, side: DiffSelection["side"]): DiffSelection | null {
  const r = state.selection.main;
  if (r.empty) return null;
  const from = state.doc.lineAt(r.from).number;
  const end = state.doc.lineAt(r.to);
  const to = end.from === r.to && end.number > from ? end.number - 1 : end.number;
  return { side, fromLine: from, toLine: to, text: state.sliceDoc(r.from, r.to) };
}

/** Unchanged stretches longer than this fold away (3 lines kept around a change). */
const COLLAPSE = { margin: 3, minSize: 4 };

export interface DiffViewProps {
  /** File path — picks the syntax highlighting (and nothing else). */
  path: string;
  /** The two sides; null while loading. */
  pair: ComparePair | null;
  /** Fetch failure — shown instead of the diff. */
  error: string | null;
  /** Fetch again (toolbar ↻ and the error's retry). */
  onRefresh: () => void;
  /** Left end of the toolbar (e.g. the panel title). */
  title?: ReactNode;
  /** What an absent left side means to this caller — "새 파일" (git) unless said
   * otherwise. A timeline Write has no prior text recorded, which is not a new file. */
  absentLeftNote?: string;
  /** Told the user's selection whenever it changes (null = none, or the drawn
   * diff went away). One column shows the after side, so it reports `right`. */
  onSelection?: (sel: DiffSelection | null) => void;
}

/**
 * Read-only line diff of two texts: one column (`unified` — deletions shown
 * above insertions) or two sides (`split`), toggled in the toolbar and
 * remembered app-wide. Syntax highlighting by `path`, unchanged stretches
 * folded, previous/next change buttons. A pair it cannot draw is described in
 * words ({@link diffContent}). A view, not a panel — callers own fetching.
 */
export function DiffView({ path, pair, error, onRefresh, title, absentLeftNote, onSelection }: DiffViewProps) {
  const layout = useAppStore((s) => s.diffLayout);
  const setLayout = useAppStore((s) => s.setDiffLayout);
  const theme = useAppStore((s) => s.theme);
  const hostRef = useRef<HTMLDivElement | null>(null);
  /** The editor the change buttons move in (the right side in `split`). */
  const navRef = useRef<EditorView | null>(null);
  // The latest listener, read by the editors (rebuilding them for a new callback would lose the selection).
  const onSelectionRef = useRef(onSelection);
  onSelectionRef.current = onSelection;

  const content = pair ? diffContent(pair, absentLeftNote) : null;
  const draw = content?.kind === "draw" ? content : null;

  useEffect(() => {
    const host = hostRef.current;
    if (!draw || !host) return;
    const common: Extension[] = [
      basicSetup,
      EditorState.readOnly.of(true),
      EditorView.editable.of(false),
      cmThemeExt(theme),
      ...langFor(path),
    ];
    const diffConfig = { override: lineDiff };
    const reportSelection = (side: DiffSelection["side"]) =>
      EditorView.updateListener.of((u) => {
        if (u.selectionSet) onSelectionRef.current?.(selectionOf(u.state, side));
      });
    let destroy: () => void;
    if (layout === "split") {
      const mv = new MergeView({
        a: { doc: draw.left, extensions: [...common, reportSelection("left")] },
        b: { doc: draw.right, extensions: [...common, reportSelection("right")] },
        parent: host,
        gutter: true,
        collapseUnchanged: COLLAPSE,
        diffConfig,
      });
      navRef.current = mv.b;
      destroy = () => mv.destroy();
    } else {
      const view = new EditorView({
        parent: host,
        state: EditorState.create({
          doc: draw.right,
          extensions: [
            ...common,
            reportSelection("right"),
            unifiedMergeView({
              original: draw.left,
              mergeControls: false,
              gutter: true,
              collapseUnchanged: COLLAPSE,
              diffConfig,
            }),
          ],
        }),
      });
      navRef.current = view;
      destroy = () => view.destroy();
    }
    return () => {
      navRef.current = null;
      destroy();
      onSelectionRef.current?.(null); // the selection went with the editors
    };
  }, [draw?.left, draw?.right, layout, theme, path]); // eslint-disable-line react-hooks/exhaustive-deps

  const move = (cmd: StateCommand) => {
    const v = navRef.current;
    if (v) cmd(v);
  };

  return (
    <div className="diff-view">
      <div className="diff-view-bar">
        {title != null && <span className="diff-view-title">{title}</span>}
        {draw?.note && <span className="diff-view-note">{draw.note}</span>}
        <span className="diff-view-spacer" />
        <div className="seg git-seg" role="group" aria-label="diff 표시 형태">
          <button
            className={`seg-item git-seg-item${layout === "unified" ? " seg-on" : ""}`}
            aria-pressed={layout === "unified"}
            title="한 줄로 (삭제 위 · 추가 아래)"
            onClick={() => setLayout("unified")}
          >
            한 줄
          </button>
          <button
            className={`seg-item git-seg-item${layout === "split" ? " seg-on" : ""}`}
            aria-pressed={layout === "split"}
            title="좌우로 (이전 · 이후)"
            onClick={() => setLayout("split")}
          >
            좌우
          </button>
        </div>
        <button
          className="git-btn"
          title="이전 변경"
          aria-label="이전 변경"
          disabled={!draw}
          onClick={() => move(goToPreviousChunk)}
        >
          ↑
        </button>
        <button
          className="git-btn"
          title="다음 변경"
          aria-label="다음 변경"
          disabled={!draw}
          onClick={() => move(goToNextChunk)}
        >
          ↓
        </button>
        <button className="git-btn" title="새로고침" aria-label="새로고침" onClick={onRefresh}>
          ↻
        </button>
      </div>
      {error ? (
        <div className="diff-view-msg diff-view-err" role="alert">
          {error}
          <button className="git-btn" onClick={onRefresh}>
            다시 시도
          </button>
        </div>
      ) : !content ? (
        <div className="diff-view-msg">불러오는 중…</div>
      ) : content.kind === "message" ? (
        <div className="diff-view-msg">{content.text}</div>
      ) : (
        <div className="diff-view-body" ref={hostRef} data-layout={layout} />
      )}
    </div>
  );
}
