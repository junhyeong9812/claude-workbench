import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { errText } from "../utils/error";
import { Markdown, isMarkdownPath } from "./markdown";
import { handleScrollKey } from "./scrollKeys";
import { DiffView } from "./diff/DiffView";
import { compareFile, compareFiles, useComparePair, type CompareList } from "./diff/compare";

type Mode = "diff" | "content";

/**
 * One file of one commit as a line diff: the commit's first parent ↔ the
 * commit (nothing on the left for a root commit or an added file; nothing on
 * the right for a deleted one). The commit's file list (`git_compare_files`)
 * pins both sides and gives a renamed file's old path; it is fetched once per
 * commit while the sidebar's ↑/↓ browse its files.
 */
function CommitFileDiff({ root, commit, path }: { root: string; commit: string; path: string }) {
  const listRef = useRef<{ key: string; list: CompareList } | null>(null);
  const load = useCallback(async () => {
    const key = `${root}\0${commit}`;
    let list = listRef.current?.key === key ? listRef.current.list : null;
    if (!list) {
      list = await compareFiles(root, { kind: "commit", hash: commit });
      listRef.current = { key, list };
    }
    const file = list.files.find((f) => f.path === path);
    return compareFile(root, list.left, list.right, path, file?.old_path ?? null);
  }, [root, commit, path]);
  const { pair, error, reload } = useComparePair(load);
  return <DiffView path={path} pair={pair} error={error} onRefresh={reload} />;
}

/**
 * Peek-style view of one file in one commit (opened from the commit-files
 * sidebar). Like the change-detail viewer: opens over the main area, closes on
 * Esc/✕. Two modes — the commit's per-file diff (default, the line diff view),
 * or the file's full content at that commit ("원본"); a markdown file renders
 * as HTML or raw.
 */
export function CommitFileView(props: {
  root: string;
  commit: string;
  path: string;
  onClose: () => void;
}) {
  const { root, commit, path } = props;
  const [mode, setMode] = useState<Mode>("diff");
  const [asHtml, setAsHtml] = useState(true);
  const [text, setText] = useState("");
  const [note, setNote] = useState("");
  const ref = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const isMd = isMarkdownPath(path);

  // NOTE: intentionally does NOT auto-focus — the commit-files sidebar keeps focus
  // so ↑/↓ keep browsing files (this view updates live). Click this view to focus
  // it (then Esc closes it); while the sidebar holds focus, Esc closes everything.

  // Load the content for the current file ("원본" mode; the diff loads itself).
  useEffect(() => {
    if (mode !== "content") return;
    let alive = true;
    setNote("");
    setText("");
    invoke<string>("git_commit_file_content", { cwd: root, hash: commit, path })
      .then((t) => alive && setText(t))
      .catch((e) => alive && setNote(errText(e)));
    return () => {
      alive = false;
    };
  }, [root, commit, path, mode]);

  // Reset scroll on new content (so a deep scroll into a previous file can't
  // leave a shorter one blank).
  useEffect(() => {
    if (bodyRef.current) bodyRef.current.scrollTop = 0;
  }, [text, mode]);

  const base = path.split("/").pop() || path;

  return (
    <div
      className="commit-file-view"
      ref={ref}
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          props.onClose();
          return;
        }
        // Ctrl+← : hand focus back to the commit-files sidebar (Ctrl+→ comes here).
        if (e.key === "ArrowLeft" && (e.ctrlKey || e.metaKey)) {
          e.preventDefault();
          document.querySelector<HTMLElement>(".commit-files")?.focus();
          return;
        }
        // ↑/↓/PageUp/PageDown scroll the body so a long file is readable while the
        // view holds focus (the sidebar's ↑/↓ browse files; this view scrolls).
        // The diff scrolls inside its editor (split: the two-side container).
        const scroller =
          mode === "diff"
            ? (ref.current?.querySelector<HTMLElement>(".cm-mergeView") ??
              ref.current?.querySelector<HTMLElement>(".cm-scroller") ??
              null)
            : bodyRef.current;
        if (handleScrollKey(e, scroller)) return;
      }}
    >
      <div className="commit-file-view-head">
        <span className="commit-file-view-title" title={path}>
          {base}
        </span>
        <span className="commit-file-view-sub" title={`${commit}\n${path}`}>
          {commit.slice(0, 8)} · {path}
        </span>
        <span className="commit-file-view-spacer" />
        <button
          className={`git-btn${mode === "diff" ? " active" : ""}`}
          title="이 커밋의 변경 diff"
          onClick={() => setMode("diff")}
        >
          diff
        </button>
        <button
          className={`git-btn${mode === "content" ? " active" : ""}`}
          title="이 커밋 시점의 파일 원본"
          onClick={() => setMode("content")}
        >
          원본
        </button>
        {mode === "content" && isMd && (
          <button
            className="git-btn"
            title={asHtml ? "원본 텍스트로 보기" : "HTML로 보기"}
            onClick={() => setAsHtml((v) => !v)}
          >
            {asHtml ? "txt" : "html"}
          </button>
        )}
        <span className="commit-file-view-x" title="닫기 (Esc)" onClick={props.onClose}>
          ✕
        </span>
      </div>
      {mode === "diff" ? (
        <div className="commit-file-view-diff">
          <CommitFileDiff root={root} commit={commit} path={path} />
        </div>
      ) : (
        <div className="commit-file-view-body" ref={bodyRef}>
          {note && <div className="git-clean">{note}</div>}
          {!note && isMd && asHtml && <Markdown className="commit-file-md" text={text} blockMedia />}
          {!note && !(isMd && asHtml) && <pre className="commit-file-raw">{text}</pre>}
        </div>
      )}
    </div>
  );
}
