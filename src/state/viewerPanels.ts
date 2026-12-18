/**
 * 파일 뷰어 탭 — 트리·검색·아카이브·OS 드롭·커밋 파일 목록이 여는 읽기 전용 뷰가
 * dock 의 탭으로 열리는 규칙(T06 — 예전에는 작업 영역을 통째로 덮는 덮개였다).
 *
 * - **미리보기 탭은 표면마다 하나.** 훑는 동안(트리 클릭·↑↓·검색 결과·커밋 파일
 *   목록) 다른 것을 고르면 새 탭을 만들지 않고 그 탭의 내용이 바뀐다. 제목은 기울임.
 * - **고정 탭.** 미리보기 탭을 더블클릭하면 고정 탭이 되고, 그 뒤의 미리보기는 새
 *   미리보기 탭을 쓴다. OS 드롭은 처음부터 고정 탭이다(파일마다 하나).
 * - **같은 주소는 같은 탭.** 이미 고정 탭으로 열린 것을 다시 고르면 그 탭을 활성화한다.
 *   주소 = 파일 경로 / 커밋·파일 / 드롭 키 — 검색 결과의 줄 번호는 주소가 아니다.
 *
 * 미리보기인지는 params 의 `preview` 로만 정한다(패널 id 는 주소가 아니다) — 고정은
 * 그 칸을 지우는 것뿐이라 패널을 다시 만들지 않는다.
 */
import type { DroppedFileView } from "../components/droppedFiles";
import type { SurfaceId } from "./surfaceContext";
import { basename } from "../utils/path";

/** dock 패널 종류 이름(레이아웃에 직렬화되는 식별자). */
export const VIEWER_KIND = "viewer";

/** 뷰어 탭이 보여주는 것 — 레이아웃에 저장되므로 주소만 담는다(본문은 담지 않는다). */
export type ViewerSource =
  /** 디스크의 파일. `line` = 검색 결과에서 연 줄(1부터). */
  | { kind: "file"; path: string; line?: number }
  /** 커밋 하나의 파일 하나(그 커밋의 diff / 그 시점 원본). */
  | { kind: "commit"; root: string; commit: string; path: string }
  /** OS 에서 끌어다 놓은 파일 — 본문은 이 창의 메모리에만 있다({@link keepDropped}). */
  | { kind: "dropped"; key: string; name: string };

/** 뷰어 탭의 params. `preview: true` = 미리보기 탭. */
export interface ViewerParams {
  kind: typeof VIEWER_KIND;
  source: ViewerSource;
  preview?: true;
}

/** 뷰어를 열어 달라는 요청(표면 슬롯 `viewerRequest` 의 값). */
export interface ViewerRequest {
  sources: ViewerSource[];
  /** 고정 탭으로 연다(드롭). 없으면 미리보기 탭에 연다. */
  pin?: boolean;
  /** 연 뒤 포커스를 뷰어로 옮긴다(Enter·Ctrl+→). 없으면 포커스는 제자리(훑기). */
  focus?: boolean;
}

/** 디스크 파일 하나를 미리보기 탭에 여는 요청(트리·검색·아카이브). */
export function fileViewerRequest(path: string, opts: { line?: number; focus?: boolean } = {}): ViewerRequest {
  return {
    sources: [{ kind: "file", path, ...(opts.line != null ? { line: opts.line } : {}) }],
    ...(opts.focus ? { focus: true } : {}),
  };
}

/** OS 드롭 — 파일마다 고정 탭. 본문은 메모리에 두고 탭은 그 키만 든다. */
export function droppedViewerRequest(files: DroppedFileView[]): ViewerRequest {
  return { sources: files.map(keepDropped), pin: true };
}

/** 파일을 떨군 자리의 표면 — 부 표면 프레임(`.dual-secondary`) 안이면 그 표면. */
export function surfaceOfDrop(target: EventTarget | null): SurfaceId {
  return target instanceof Element && target.closest(".dual-secondary") ? "secondary" : "primary";
}

export function isViewerParams(params: unknown): params is ViewerParams {
  const p = params as { kind?: unknown; source?: unknown } | null | undefined;
  return p?.kind === VIEWER_KIND && typeof p.source === "object" && p.source !== null;
}

/** 미리보기 탭인가 — 레이아웃 복원 때 닫히는 대상(`ephemeralPanels`). */
export function isPreviewParams(params: unknown): boolean {
  return isViewerParams(params) && params.preview === true;
}

/** OS 드롭 탭인가 — 본문이 메모리에만 있어 창을 넘지 못하는 대상(`ephemeralPanels`). */
export function isDroppedParams(params: unknown): boolean {
  return isViewerParams(params) && params.source.kind === "dropped";
}

/** 같은 탭인지 가르는 주소. 순수 함수 — 줄 번호 같은 위치 정보는 넣지 않는다. */
export function viewerAddress(source: ViewerSource): string {
  switch (source.kind) {
    case "file":
      return `file:${source.path}`;
    case "commit":
      return `commit:${source.root}:${source.commit}:${source.path}`;
    case "dropped":
      return `drop:${source.key}`;
  }
}

/** 탭 제목. 커밋 파일은 어느 커밋인지 짧은 해시를 붙인다. */
export function viewerTitle(source: ViewerSource): string {
  switch (source.kind) {
    case "file":
      return basename(source.path);
    case "commit":
      return `${basename(source.path)} @${source.commit.slice(0, 7)}`;
    case "dropped":
      return source.name;
  }
}

/** 이 모듈이 쓰는 패널의 최소 표면(실제 인자는 dockview 패널). */
interface ViewerTabPanel {
  id: string;
  params?: unknown;
  group?: { activePanel?: { params?: unknown } | undefined } | null;
  api: {
    setActive(): void;
    close(): void;
    setTitle(title: string): void;
    updateParameters(params: Record<string, unknown>): void;
  };
}

/** 이 모듈이 쓰는 dock api 의 최소 표면(테스트에서는 가짜). */
export interface ViewerDock {
  readonly panels: readonly ViewerTabPanel[];
  addPanel(opts: {
    id: string;
    component: string;
    title: string;
    params: ViewerParams;
    position?: { referencePanel: string; direction: "within" };
  }): unknown;
}

/** 이 dock 의 미리보기 탭(없으면 undefined). */
export function findPreview(dock: ViewerDock): ViewerTabPanel | undefined {
  return dock.panels.find((p) => isPreviewParams(p.params));
}

/**
 * 요청을 `dock` 에 연다 — 반환값은 마지막으로 연(또는 활성화한) 탭의 id.
 * `newId` 는 새 탭의 id 를 만든다(dock 마다 겹치지 않게 — 부르는 쪽 소유).
 *
 * 놓는 자리: 미리보기 탭이 있으면 **그 그룹 안**(미리보기는 그 탭 자체를 다시 쓰고,
 * 고정 탭은 그 옆 탭이 된다), 없으면 dockview 가 새 탭을 놓는 자리(활성 그룹의 탭).
 * 파일을 열 때마다 화면이 쪼개지지 않게 분할은 만들지 않는다 — 사용자가 탭을 끌어
 * 분할해 두면 미리보기가 계속 그 자리에 열린다.
 */
export function openViewer(dock: ViewerDock, req: ViewerRequest, newId: () => string): string | null {
  let last: string | null = null;
  // 드롭 탭은 늘 고정 탭이다 — 다른 요청에 얹혀 온 드롭({@link carryDropped})도.
  for (const source of req.sources) last = openOne(dock, source, req.pin === true || source.kind === "dropped", newId);
  return last;
}

/**
 * 슬롯에서 아직 열리지 않은 요청 `pending` 이 `next` 로 덮일 때(또는 표면이 닫혀 버려질
 * 때 — `next` 는 넘겨받을 슬롯의 값) 그 드롭 파일을 `next` 앞에 얹는다. 드롭 본문은 이
 * 창의 메모리에만 있어 다시 열 길이 없으므로, 밀려나면 탭 없이 사라지고 본문(이미지
 * objectURL 포함)은 메모리에 남는다. 다른 출처(파일·커밋 파일)는 다시 고르면 되므로 덮인다.
 */
export function carryDropped(pending: ViewerRequest | null, next: ViewerRequest | null): ViewerRequest | null {
  const drops = pending?.sources.filter((s) => s.kind === "dropped") ?? [];
  if (drops.length === 0) return next;
  if (!next) return { sources: drops, pin: true };
  return { ...next, sources: [...drops, ...next.sources] };
}

function openOne(dock: ViewerDock, source: ViewerSource, pin: boolean, newId: () => string): string {
  const address = viewerAddress(source);
  const pinned = dock.panels.find(
    (p) => isViewerParams(p.params) && !p.params.preview && viewerAddress(p.params.source) === address,
  );
  if (pinned) {
    // 같은 파일의 다른 줄(검색 결과)이면 그 줄로 옮긴다.
    if (JSON.stringify((pinned.params as ViewerParams).source) !== JSON.stringify(source)) {
      pinned.api.updateParameters({ source });
    }
    pinned.api.setActive();
    return pinned.id;
  }
  const preview = findPreview(dock);
  if (preview && !pin) {
    preview.api.updateParameters({ source });
    preview.api.setTitle(viewerTitle(source));
    preview.api.setActive();
    return preview.id;
  }
  const id = newId();
  dock.addPanel({
    id,
    component: VIEWER_KIND,
    title: viewerTitle(source),
    params: { kind: VIEWER_KIND, source, ...(pin ? {} : { preview: true as const }) },
    ...(preview ? { position: { referencePanel: preview.id, direction: "within" as const } } : {}),
  });
  return id;
}

/** 미리보기 탭을 고정 탭으로 바꾼다(탭 더블클릭). 이미 고정이면 아무 일도 없다. */
export function pinViewer(panelApi: { updateParameters(params: Record<string, unknown>): void }): void {
  // dockview 는 값이 undefined 인 키를 params 에서 지운다.
  panelApi.updateParameters({ preview: undefined });
}

/**
 * 트리의 ↑↓ 가 미리보기를 따라 옮겨야 하나 — 미리보기 탭이 디스크 파일을 보이고 있고,
 * 그 그룹에 지금 보이는 탭이 뷰어일 때(미리보기 자신이거나, 훑다 지나간 고정 탭). 다른
 * 탭(터미널 등)을 앞에 두었으면 따라가지 않는다 — 덮개가 닫혀 있을 때와 같다. 커밋 파일
 * 미리보기는 커밋 파일 목록의 것이라 트리가 바꾸지 않는다(덮개 시절에도 따로였다).
 */
export function previewFollowing(dock: ViewerDock | null): boolean {
  if (!dock) return false;
  const preview = findPreview(dock);
  if (!preview || (preview.params as ViewerParams).source.kind !== "file") return false;
  return isViewerParams(preview.group?.activePanel?.params);
}

/** 미리보기 탭을 닫는다 — `match` 를 주면 그 탭이 보여주는 것이 맞을 때만. */
export function closePreview(dock: ViewerDock | null, match?: (source: ViewerSource) => boolean): void {
  const preview = dock ? findPreview(dock) : undefined;
  if (!preview) return;
  if (match && !match((preview.params as ViewerParams).source)) return;
  preview.api.close();
}

// ---- OS 드롭 파일의 본문 (이 창의 메모리에만) ----
// 레이아웃(디스크)에 본문을 싣지 않는다 — 파일당 최대 5MB 가 저장 blob 으로 새지
// 않게. 탭이 닫히면 {@link forgetDropped} 가 지우고 이미지 objectURL 을 놓아준다.
const dropped = new Map<string, DroppedFileView>();
let dropSeq = 0;

/** 드롭한 파일 하나를 메모리에 두고 그것을 가리키는 주소를 돌려준다. */
export function keepDropped(file: DroppedFileView): ViewerSource {
  const key = `${Date.now()}-${++dropSeq}`;
  dropped.set(key, file);
  return { kind: "dropped", key, name: file.name };
}

/** 드롭 키의 본문(없으면 null — 재시작으로 메모리가 비었다). */
export function droppedFile(key: string): DroppedFileView | null {
  return dropped.get(key) ?? null;
}

/** 이 params 가 가리키는 드롭 본문이 아직 메모리에 있나. */
export function droppedPresent(params: unknown): boolean {
  return isViewerParams(params) && params.source.kind === "dropped" && dropped.has(params.source.key);
}

/** 닫힌 드롭 탭의 본문을 놓아준다(이미지 objectURL 해제 포함). 다른 탭이면 아무 일도 없다. */
export function forgetDropped(params: unknown): void {
  if (!isViewerParams(params) || params.source.kind !== "dropped") return;
  const file = dropped.get(params.source.key);
  if (file?.imageUrl?.startsWith("blob:")) URL.revokeObjectURL(file.imageUrl);
  dropped.delete(params.source.key);
}

/**
 * 뷰어 탭으로 포커스를 옮긴다 — 탭은 요청이 소비된 뒤 dockview 가 그려야 생기므로
 * 몇 프레임 다시 찾는다. 찾는 곳은 그 탭의 뿌리(`data-viewer-id`) 안에서 처음
 * 포커스 받는 요소(뷰어 본체).
 */
export function focusViewer(id: string): void {
  let tries = 0;
  const tick = () => {
    const root = [...document.querySelectorAll<HTMLElement>("[data-viewer-id]")].find(
      (el) => el.dataset.viewerId === id,
    );
    const target = root?.querySelector<HTMLElement>("[tabindex]");
    if (target) {
      target.focus();
      return;
    }
    if (tries++ < 10) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}
