import { useEffect, useMemo, useRef, useState } from "react";
import { EditorView, basicSetup } from "codemirror";
import { EditorState } from "@codemirror/state";
import { useAppStore } from "../state/store";
import { langFor, fileName } from "./cmLang";
import { ViewModeToggle } from "./ViewModeToggle";
import { cmThemeExt } from "./cmTheme";
import { MarkdownText } from "./TimelineView";
import { isMarkdownPath } from "./markdown";
import { formatJson, isJsonPath } from "./jsonView";
import { handleScrollKey } from "./scrollKeys";
import { useFileText } from "../hooks/useFileText";
import type { DroppedFileView } from "./droppedFiles";

/**
 * Read-only file viewer — the content of a viewer tab (`ViewerPanel`); the
 * folder tree drives which file the preview tab shows (Enter to open, ↑/↓ to
 * follow). For a markdown file it renders the same 뷰모드 as the change-detail
 * pane (`MarkdownText` — marked+DOMPurify) and `v` toggles to the raw CodeMirror
 * source; a `.json` file's 뷰모드 is the same read-only CodeMirror holding the
 * JSON re-indented (`formatJson` — on screen only, the file is not changed; the
 * fold gutter comes with `basicSetup`); other files always show raw source.
 * `Esc` → `onEscape`; `Ctrl+E` → `onEditor` (open the file on disk in the
 * editor); `Ctrl+←` → `onBack` (focus back to the tree)
 * — what each does is the tab's call (preview or pinned).
 *
 * `memory` 소스(작업 영역 OS 드롭 — workarea-drop-view): 디스크 경로 없이
 * 메모리 텍스트/이미지 데이터 URL을 표시한다. 이때 파일 읽기·Ctrl+E(에디터)
 * 는 비활성이다. 완전 읽기 전용.
 */
/** `acp_read_file` 이 파일이 없을 때 주는 오류의 끝(`commands.rs` 의 `io_message` — NotFound). */
const NOT_FOUND = "path not found";

/** 소스는 디스크 경로 XOR 메모리 콘텐츠 — 둘 다 없거나 둘 다 있는 호출을
 * 타입에서 차단한다(리뷰 W4). */
type PeekSource =
  | { path: string; memory?: undefined }
  | {
      path?: undefined;
      /** 드롭된 파일의 메모리 콘텐츠 (경로 없음 — 읽기 전용 표시만). */
      memory: DroppedFileView;
    };

export function FilePeekViewer({
  path,
  onEscape,
  onBack,
  onEditor,
  line,
  memory,
}: PeekSource & {
  onEscape: () => void;
  onBack: () => void;
  /** Ctrl+E — absent for a dropped file (no disk path). */
  onEditor?: () => void;
  /** 1-based line to jump to (content-search result); forces raw source view. */
  line?: number;
}) {
  const theme = useAppStore((s) => s.theme);
  const hostRef = useRef<HTMLDivElement | null>(null);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  // The viewer renders the text either as markdown (뷰모드) or via CodeMirror
  // (raw), so the text lives in state (the shared read hook), not only in CM.
  // 메모리 소스면 디스크 읽기를 건너뛴다(null path).
  const { text: fileText, err } = useFileText(memory ? null : (path ?? null));
  const text = memory ? (memory.text ?? null) : fileText;
  /** 문법·마크다운 판별 기준 이름 — 디스크 경로 또는 드롭 파일명. */
  const nameForLang = memory ? memory.name : (path ?? "");
  const isImage = memory?.imageUrl != null;
  // Markdown and JSON files default to 뷰모드; `v` toggles to raw. Other files
  // ignore this and always show the CodeMirror source. A line jump forces raw —
  // the line is the original's (search), and only raw has it where it is.
  const [viewMode, setViewMode] = useState(line == null);
  const md = !isImage && isMarkdownPath(nameForLang);
  const json = !isImage && !md && isJsonPath(nameForLang);
  // JSON that cannot be indented (parse failure, over the line cap) shows the
  // original with the reason — the toggle then says raw, not 뷰모드.
  const jsonView = useMemo(() => (json && text != null ? formatJson(text) : null), [json, text]);
  const jsonPretty = viewMode && jsonView?.ok ? jsonView.text : null;
  const jsonNote =
    !viewMode || !jsonView
      ? null
      : !jsonView.ok
        ? jsonView.reason
        : jsonView.exact
          ? null
          : "보기용으로 다시 쓴 모습 — 숫자·이스케이프·중복 키 등의 표기가 원문과 다른 곳이 있습니다(원문은 v)";
  // Markdown 뷰모드 is the rendered HTML; everything else is CodeMirror.
  const showRaw = !md || !viewMode;
  const doc = jsonPretty ?? text;
  // 이미지 실제 디코드 실패(<img> 로드 실패) 표시 — 탭/소스 전환 시 초기화
  // (리뷰 W2 + 감사: 정상 이미지에 실패 표시가 남지 않게).
  const [imgErr, setImgErr] = useState(false);
  useEffect(() => {
    setImgErr(false);
  }, [memory?.imageUrl]);

  // Reset 뷰모드 when the peeked file (or jump target) changes.
  useEffect(() => {
    setViewMode(line == null);
  }, [path, line, memory?.name]);

  // Build the read-only CodeMirror view only when showing raw source (the host
  // div is only mounted then). Rebuilds on text/path/theme change.
  useEffect(() => {
    if (isImage || !showRaw || doc == null || !hostRef.current) return;
    const view = new EditorView({
      parent: hostRef.current,
      state: EditorState.create({
        doc,
        extensions: [
          basicSetup,
          EditorState.readOnly.of(true),
          EditorView.editable.of(false),
          cmThemeExt(theme),
          ...langFor(nameForLang),
        ],
      }),
    });
    // Jump to the search-result line: select it and center it in view — only in
    // the original text (the line number is the original's, not the indented one's).
    if (line != null && jsonPretty == null) {
      const clamped = Math.max(1, Math.min(line, view.state.doc.lines));
      const ln = view.state.doc.line(clamped);
      view.dispatch({
        selection: { anchor: ln.from, head: ln.to },
        effects: EditorView.scrollIntoView(ln.from, { y: "center" }),
      });
    }
    return () => view.destroy();
  }, [showRaw, doc, jsonPretty, theme, path, line, isImage, nameForLang]);

  return (
    <div
      className="peek-viewer"
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.stopPropagation();
          onEscape();
          return;
        }
        if (e.ctrlKey && e.key === "ArrowLeft") {
          // Ctrl+← hands focus back to the tree (mirror of Ctrl+→ in the tree).
          e.preventDefault();
          e.stopPropagation();
          onBack();
          return;
        }
        if (e.ctrlKey && (e.key === "e" || e.key === "E")) {
          e.preventDefault();
          e.stopPropagation();
          // 드롭된 메모리 파일은 디스크 경로가 없다 — 에디터 열기 비활성(onEditor 없음).
          onEditor?.();
          return;
        }
        if (
          (md || (json && jsonView?.ok)) &&
          (e.key === "v" || e.key === "V") &&
          !e.ctrlKey &&
          !e.metaKey
        ) {
          // 뷰모드 ↔ 원본 (same shortcut as the change-detail pane).
          e.preventDefault();
          setViewMode((v) => !v);
          return;
        }
        // ↑/↓/PageUp/PageDown/Home/End scroll the focused content — the markdown
        // container in 뷰모드, the CodeMirror scroller in raw (mirrors 변경상세).
        const scroller = showRaw
          ? (hostRef.current?.querySelector<HTMLElement>(".cm-scroller") ?? null)
          : bodyRef.current;
        handleScrollKey(e, scroller, { homeEnd: true });
      }}
    >
      <div className="peek-head">
        <span className="peek-title">{memory ? memory.name : fileName(path ?? "")}</span>
        <span className="peek-path">{memory ? "드롭된 파일 — 읽기 전용" : path}</span>
        {(md || json) && (
          <ViewModeToggle
            markdown={md ? viewMode : jsonPretty != null}
            disabled={json && jsonView?.ok === false}
            onToggle={() => setViewMode((v) => !v)}
          />
        )}
        <span className="peek-hint">
          {md || json ? "v 뷰/원본 · " : ""}↑↓ 스크롤 · Ctrl+← 트리 · Esc 나가기
          {onEditor ? " · Ctrl+E 에디터" : ""}
        </span>
      </div>
      {jsonNote && !err && <div className="peek-note">{jsonNote}</div>}
      {err ? (
        // 빈 화면이 아니라 어느 파일을 왜 못 읽었는지 말한다. 원인은 추측하지 않는다 —
        // "없다"는 읽기 명령이 그렇게 답했을 때만 말하고(복원한 고정 탭의 파일이 그사이
        // 옮겨지거나 지워진 경우), 그 밖(크기 상한·이진·권한)은 받은 오류를 그대로 보인다.
        <div className="peek-err">
          {err.includes(NOT_FOUND)
            ? "이 파일이 없습니다 — 옮겨졌거나 지워졌을 수 있습니다: "
            : "이 파일을 읽을 수 없습니다: "}
          {path}
          <br />
          {err}
        </div>
      ) : isImage ? (
        <div className="peek-body peek-img-body" ref={bodyRef}>
          {imgErr ? (
            <div className="peek-err">이미지를 표시할 수 없습니다 (손상되었거나 미지원 형식)</div>
          ) : (
            <img
              className="peek-img"
              src={memory!.imageUrl}
              alt={memory!.name}
              onError={() => setImgErr(true)}
            />
          )}
        </div>
      ) : showRaw ? (
        <div className="peek-body" ref={hostRef} />
      ) : (
        <div className="peek-body peek-md" ref={bodyRef}>
          {text != null && <MarkdownText text={text} />}
        </div>
      )}
    </div>
  );
}
