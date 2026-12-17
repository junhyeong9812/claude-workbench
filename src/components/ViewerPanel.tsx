import { useEffect } from "react";
import {
  DockviewDefaultTab,
  type IDockviewPanelHeaderProps,
  type IDockviewPanelProps,
} from "dockview-react";
import { useAppStore } from "../state/store";
import { useSurfaceIdOrNull } from "../state/surfaceContext";
import { droppedFile, isPreviewParams, pinViewer, type ViewerParams } from "../state/viewerPanels";
import { FilePeekViewer } from "./FilePeekViewer";
import { CommitFileView } from "./CommitFileView";

/**
 * 뷰어 탭 — 파일 / 커밋 파일 / 드롭한 파일을 읽기 전용으로 보여주는 dock 패널.
 * 내용은 예전 덮개의 컴포넌트(`FilePeekViewer`·`CommitFileView`)를 그대로 쓰고,
 * 이 패널은 키의 뜻만 정한다:
 *
 * - `Esc` — 미리보기 탭은 닫고 이전 자리(트리 / 커밋 파일 목록)로 포커스를 돌린다.
 *   고정 탭은 닫지 않고 포커스만 돌린다(고정은 "남겨 둔다"는 뜻이다).
 * - `Ctrl+←` — 닫지 않고 포커스만 이전 자리로.
 * - `Ctrl+E` — 그 파일을 에디터 탭으로 열고 이 탭은 닫는다(덮개 때와 같다). 팝아웃 창의
 *   탭(표면 밖)에는 없다 — 그 창에는 에디터 요청을 받는 곳이 없다.
 *
 * 숨은 탭은 dockview 의 기본 렌더 방식(`onlyWhenVisible`)대로 언마운트된다 — 본문을
 * 들고 있지 않고, 다시 보일 때 다시 읽는다.
 */
export function ViewerPanel({ params, api }: IDockviewPanelProps<ViewerParams>) {
  // 팝아웃 창으로 옮겨진 고정 탭은 표면 밖이다(null) — 돌아갈 트리가 없다.
  const surfaceId = useSurfaceIdOrNull();
  const setPreviewPath = useAppStore((s) => s.setPreviewPath);
  const requestEditorOpen = useAppStore((s) => s.requestEditorOpen);
  const source = params.source;
  const preview = params.preview === true;
  const previewFile = preview && source.kind === "file" ? source.path : null;

  // 화면에 떠 있는 미리보기의 파일을 표면에 알린다 — 트리가 그 행을 칠한다.
  useEffect(() => {
    if (!previewFile || !surfaceId) return;
    setPreviewPath(previewFile, surfaceId);
    return () => {
      if (useAppStore.getState().previewPath[surfaceId] === previewFile) setPreviewPath(null, surfaceId);
    };
  }, [previewFile, surfaceId, setPreviewPath]);

  /** 이전 자리 — 커밋 파일은 커밋 파일 목록, 나머지는 이 표면의 트리. */
  const back = () => {
    const target =
      source.kind === "commit"
        ? document.querySelector<HTMLElement>(".commit-files")
        : surfaceId
          ? document.getElementById(surfaceId === "secondary" ? "folder-tree-secondary" : "folder-tree")
          : null;
    target?.focus();
  };
  const escape = () => {
    if (preview) api.close();
    // 닫은 **뒤에** 돌린다 — dockview 가 대신 앞에 내놓는 탭(터미널·Claude·에디터)은
    // 활성화되며 스스로 포커스를 잡는다(onDidActiveChange). 순서가 바뀌면 그 탭이 이긴다.
    back();
  };

  let body;
  if (source.kind === "commit") {
    body = <CommitFileView root={source.root} commit={source.commit} path={source.path} onEscape={escape} />;
  } else if (source.kind === "dropped") {
    const file = droppedFile(source.key);
    body = file ? (
      <FilePeekViewer memory={file} onEscape={escape} onBack={back} />
    ) : (
      <div className="peek-err">
        드롭한 파일 「{source.name}」의 내용은 그 창의 메모리에만 있었습니다 — 다시 끌어다 놓으세요.
      </div>
    );
  } else {
    const path = source.path;
    // 표면 밖(팝아웃 창)에는 에디터 요청을 받을 곳이 없다 — Ctrl+E 를 끈다(키와 힌트).
    body = (
      <FilePeekViewer
        path={path}
        line={source.line}
        onEscape={escape}
        onBack={back}
        onEditor={
          surfaceId
            ? () => {
                requestEditorOpen(path, surfaceId);
                api.close();
              }
            : undefined
        }
      />
    );
  }
  return (
    <div className="peek-panel" data-viewer-id={api.id}>
      {body}
    </div>
  );
}

/** 뷰어 탭의 머리 — 미리보기는 제목이 기울임이고, 더블클릭하면 고정 탭이 된다. */
export function ViewerTab(props: IDockviewPanelHeaderProps) {
  const preview = isPreviewParams(props.params);
  return (
    <DockviewDefaultTab
      {...props}
      {...(preview ? { "data-viewer-preview": "" } : {})}
      onDoubleClick={() => {
        if (preview) pinViewer(props.api);
      }}
    />
  );
}
