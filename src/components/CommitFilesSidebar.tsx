import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { errText } from "../utils/error";
import { useAppStore, type ReviewDiffSpec } from "../state/store";
import { diffTabId } from "../state/diffPanels";
import { resolveVisibleDual } from "../state/dualSurface";
import { surfaceDock, viewerDocks } from "../state/surfaceRegistry";
import { closePreview } from "../state/viewerPanels";
import { commitReviewSeed } from "../state/seedPrompts";
import { loadAgentOptions, spawnOptionFields } from "../state/agentOptions";

interface CommitFile {
  path: string;
  status: string;
}

const STATUS_LABEL: Record<string, string> = {
  M: "수정",
  A: "추가",
  D: "삭제",
  R: "이름변경",
  C: "복사",
  T: "타입변경",
};

const NO_ROOT = "저장소 루트를 모르는 채 연 히스토리입니다 — Git 패널에서 커밋을 다시 눌러 여세요";

/** The review-tab request for one commit (커밋 리뷰 and 🤖 리뷰 open the same tab). */
const commitReview = (root: string, commit: string): ReviewDiffSpec => ({
  title: `커밋 ${commit.slice(0, 8)}`,
  cwd: root,
  scope: { kind: "commit", hash: commit },
});

/**
 * Second sidebar: lists the changed files of the commit selected in the Git panel.
 * Navigable with ↑/↓ (focus stays here); a click / ↑↓ shows the file in the preview
 * viewer tab of the surface that opened the history. The top file auto-opens so
 * the tab is populated immediately. ✕ / Esc close the history view (and the
 * preview of its file).
 */
export function CommitFilesSidebar() {
  const gitHistory = useAppStore((s) => s.gitHistory);
  const closeGitHistoryStore = useAppStore((s) => s.closeGitHistory);
  const requestClaudeOpen = useAppStore((s) => s.requestClaudeOpen);
  const requestDiff = useAppStore((s) => s.requestDiff);
  const requestViewer = useAppStore((s) => s.requestViewer);

  const [files, setFiles] = useState<CommitFile[]>([]);
  // The file this list last opened (highlighted row, ↑/↓ start point).
  const [activePath, setActivePath] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const listRef = useRef<HTMLDivElement>(null);
  const root = gitHistory?.root ?? "";
  const commit = gitHistory?.commit ?? "";
  // The surface whose Git panel opened this history — its files and both review
  // buttons open there (a store value from before the field existed reads as
  // primary). If that secondary surface has closed since, no dock is left to take
  // the request — send it to the primary instead. Read when sending (a surface
  // closing does not re-render this sidebar).
  const target = (): "primary" | "secondary" => {
    const opened = gitHistory?.surfaceId ?? "primary";
    return opened === "secondary" && !surfaceDock("secondary") ? "primary" : opened;
  };
  // A review's id needs the repository root; a history opened before the Git
  // panel knew it carries the folder instead — no review from it (N4).
  const canReview = gitHistory?.rootIsRepo !== false;

  /** Show one of this commit's files in the viewer; `focus` hands focus to it. */
  const openFile = (r: string, c: string, path: string, focus?: boolean) => {
    setActivePath(path);
    requestViewer(
      { sources: [{ kind: "commit", root: r, commit: c, path }], ...(focus ? { focus } : {}) },
      target(),
    );
  };
  /** Close the history view — and the preview tab if it shows this commit's file
   * (the overlay used to close with it). A pinned commit-file tab stays. */
  const closeGitHistory = () => {
    // 두 레이어(통합·개발)의 dock 모두 — 모드를 바꾸기 전에 연 미리보기가 가려진 쪽에 남지 않게.
    for (const dock of viewerDocks(target()))
      closePreview(dock, (s) => s.kind === "commit" && s.root === root && s.commit === commit);
    closeGitHistoryStore();
  };
  // Load the commit's changed files; auto-open the top one into the file view, and
  // take focus so ↑/↓ work immediately. Keyed on the `gitHistory` *object* (a fresh
  // one per openGitHistory call) so re-clicking the same commit reloads + reopens.
  // Clearing `files` first avoids briefly showing the previous commit's list.
  useEffect(() => {
    if (!gitHistory) {
      setFiles([]);
      return;
    }
    const { root: r, commit: c } = gitHistory;
    // 앞 커밋의 파일을 보이던 미리보기는 닫는다 — 새 커밋이 파일 0개이거나 목록 읽기가
    // 실패하면 그 자리를 채울 것이 없어 앞 커밋의 파일이 이 커밋의 것처럼 남는다. 고정
    // 탭은 둔다. 가려진 레이어의 dock 도 본다(모드를 바꾸기 전에 연 것).
    for (const dock of viewerDocks(target()))
      closePreview(dock, (s) => s.kind === "commit" && (s.root !== r || s.commit !== c));
    let alive = true;
    setNote("");
    setFiles([]);
    setActivePath(null);
    listRef.current?.focus();
    invoke<CommitFile[]>("git_commit_files", { cwd: r, hash: c })
      .then((fs) => {
        if (!alive) return;
        setFiles(fs);
        if (fs.length > 0) openFile(r, c, fs[0].path);
      })
      .catch((e) => {
        if (alive) {
          setNote(errText(e));
          setFiles([]);
        }
      });
    return () => {
      alive = false;
    };
    // openFile reads only stable store actions + this history's surface.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gitHistory]);

  // ↑/↓ move the selection (and open it); Ctrl+→ hands focus to the file view;
  // Esc closes the whole view.
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") {
      e.preventDefault();
      closeGitHistory();
      return;
    }
    // Ctrl+→ : focus the file's viewer tab (Ctrl+← there returns focus here).
    if (e.key === "ArrowRight" && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      if (activePath) openFile(root, commit, activePath, true);
      return;
    }
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    e.preventDefault();
    if (files.length === 0) return;
    const cur = files.findIndex((f) => f.path === activePath);
    const next =
      e.key === "ArrowDown"
        ? Math.min((cur === -1 ? -1 : cur) + 1, files.length - 1)
        : Math.max((cur === -1 ? files.length : cur) - 1, 0);
    openFile(root, commit, files[next].path);
  };

  // Open a fresh review-dedicated Claude session seeded with this commit's
  // context. Claude reads the diff itself (`git show`) — we only point it at the
  // commit + the changed-file list, so the seed stays small.
  const startReview = () => {
    if (!gitHistory || files.length === 0 || !canReview) return;
    const seed = commitReviewSeed(
      commit,
      files.map((f) => `- ${f.path} (${STATUS_LABEL[f.status] ?? f.status})`),
    );
    // Open the commit's review tab (left) and the review-dedicated Claude
    // session to its right — genuine side-by-side. The session is placed beside
    // the tab `diffTabId` names — the same function the dock uses to pick the tab
    // it opens or activates (an old layout's commit-diff tab included), so the two
    // can never disagree. Close the history view.
    // 사이드바는 앱에 하나지만, 요청은 이 히스토리를 연 표면(target)의 dock 으로
    // 보낸다 — 리뷰 탭과 세션이 그 표면에 나란히 열린다.
    const review = commitReview(root, commit);
    const surfaceId = target();
    // 세션은 그 표면의 프로젝트 폴더에서 연다(그 표면의 dock 이 받는 프로젝트 — MainArea 의
    // 소비 게이트). 리뷰 탭의 주소·시드는 저장소 루트 그대로다. 프로젝트를 아직 모르면
    // (hydration 전) 저장소 루트.
    const st = useAppStore.getState();
    const surfaceProject =
      surfaceId === "secondary"
        ? resolveVisibleDual(st.dualProject, st.activeProject, st.projects.map((p) => p.path))
        : st.activeProject;
    requestDiff(review, surfaceId);
    requestClaudeOpen(
      {
        project: surfaceProject ?? root,
        seed,
        title: `리뷰 ${commit.slice(0, 8)}`,
        referencePanelId: diffTabId(surfaceDock(surfaceId), review),
        // 모델·강도는 마지막에 고른 설정을 상속한다 (옵션 UI는 주 표면 2곳에만).
        ...spawnOptionFields(loadAgentOptions("claude")),
      },
      surfaceId,
    );
    closeGitHistory();
  };

  if (!gitHistory) return null;
  const short = commit.slice(0, 8);

  return (
    <div className="commit-files" tabIndex={0} ref={listRef} onKeyDown={onKeyDown}>
      <div className="commit-files-head">
        <span className="commit-files-title" title={commit}>
          ⎇ {short}
        </span>
        <span className="commit-files-count">{files.length}개 파일</span>
        <button
          className="commit-review-btn"
          title={canReview ? "이 커밋의 바뀐 파일을 리뷰 탭에서 이어 보기" : NO_ROOT}
          disabled={!canReview}
          onClick={() => {
            requestDiff(commitReview(root, commit), target());
            closeGitHistory();
          }}
        >
          커밋 리뷰
        </button>
        <button
          className="commit-review-btn"
          title={canReview ? "이 커밋을 에이전트와 코드리뷰 (리뷰 전용 세션)" : NO_ROOT}
          disabled={files.length === 0 || !canReview}
          onClick={startReview}
        >
          🤖 리뷰
        </button>
        <span className="commit-files-x" title="닫기 (Esc)" onClick={closeGitHistory}>
          ✕
        </span>
      </div>
      <div className="commit-files-body">
        {files.map((f) => (
          <div
            key={f.path}
            className={`commit-file-row${f.path === activePath ? " sel" : ""}`}
            title={f.path}
            onClick={() => {
              openFile(root, commit, f.path);
              listRef.current?.focus();
            }}
          >
            <span className={`commit-file-status cfs-${f.status || "M"}`}>
              {STATUS_LABEL[f.status] ?? f.status}
            </span>
            <span className="commit-file-path">{f.path.split("/").pop()}</span>
            <span className="commit-file-dir">{f.path.split("/").slice(0, -1).join("/")}</span>
          </div>
        ))}
        {files.length === 0 && !note && <div className="git-clean">변경 파일 없음</div>}
        {note && <div className="git-clean">{note}</div>}
      </div>
    </div>
  );
}
