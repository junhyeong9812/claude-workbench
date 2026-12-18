import { useAppStore } from "../state/store";
import { droppedViewerRequest, surfaceOfDrop } from "../state/viewerPanels";
import {
  classifyDrops,
  decodeStrict,
  DROP_MAX_BYTES,
  DROP_MAX_FILES,
  type DroppedFileView,
} from "./droppedFiles";

/**
 * 창의 OS 파일 드롭 처리를 건다(App 이 한 번) — 반환값은 해제.
 *
 * ①전역 네비게이션 가드: OS 파일 드래그가 앱 어디에 떨어져도 웹뷰가 그
 * 파일로 이동해버리는 기본 동작을 막는다. `Files` 타입에만 개입 — 앱 내부
 * HTML5 드래그(트리 DnD·탭 정렬·창 분리)는 Files가 없어 무관 (spec §2).
 * ②작업 영역(.pane-main) 드롭 수집: 내용을 읽어 파일마다 고정 뷰어 탭으로 연다 —
 * 떨군 자리가 부 표면이면 그 표면의 dock 에. 본문은 메모리에만 둔다(keepDropped —
 * 탭이 닫히면 놓아주고 이미지 objectURL 도 그때 해제한다).
 */
export function installWorkareaDrop(): () => void {
  // 드롭 처리 직렬화 — 연속 드롭이 겹쳐 절반 상태를 만들지 않게.
  let busy = false;
  const isFileDrag = (e: DragEvent) => !!e.dataTransfer?.types.includes("Files");
  const guard = (e: DragEvent) => {
    if (isFileDrag(e)) e.preventDefault();
  };
  const onDrop = (e: DragEvent) => {
    if (!isFileDrag(e)) return;
    e.preventDefault();
    const pane = document.querySelector(".pane-main");
    if (!pane || !(e.target instanceof Node) || !pane.contains(e.target)) return;
    const surfaceId = surfaceOfDrop(e.target);
    const files = Array.from(e.dataTransfer?.files ?? []);
    if (files.length === 0) return;
    if (busy) {
      alert("이전 드롭을 처리하는 중입니다 — 잠시 후 다시 시도하세요."); // 무음 폐기 금지 (리뷰 W3)
      return;
    }
    busy = true;
    void (async () => {
      try {
        const plans = classifyDrops(files.map((f) => ({ name: f.name, size: f.size })));
        const notes: string[] = [];
        const loaded: DroppedFileView[] = [];
        for (let i = 0; i < files.length; i++) {
          const f = files[i];
          const kind = plans[i].kind;
          if (kind === "too-large") {
            notes.push(`${f.name}: ${DROP_MAX_BYTES / 1024 / 1024}MB 초과 — 건너뜀`);
            continue;
          }
          if (kind === "over-limit") {
            notes.push(`${f.name}: 한 번에 최대 ${DROP_MAX_FILES}개 — 건너뜀`);
            continue;
          }
          try {
            if (kind === "image") {
              // P3: base64 data URL(파일 크기 ×1.33이 상태에 상주 — 최대
              // 수십 MB) 대신 objectURL — Blob은 브라우저가 관리, 탭이 닫힐 때
              // revoke(forgetDropped)로 해제.
              loaded.push({ name: f.name, imageUrl: URL.createObjectURL(f) });
            } else {
              // 엄격 디코드 — File.text()는 바이너리도 조용히 치환해버린다 (리뷰 W1).
              const text = decodeStrict(await f.arrayBuffer());
              if (text == null) {
                notes.push(`${f.name}: 텍스트로 표시할 수 없는 파일 — 건너뜀`);
                continue;
              }
              loaded.push({ name: f.name, text });
            }
          } catch {
            notes.push(`${f.name}: 읽기 실패`);
          }
        }
        if (loaded.length > 0) {
          useAppStore.getState().requestViewer(droppedViewerRequest(loaded), surfaceId);
        }
        if (notes.length > 0) alert(notes.join("\n"));
      } finally {
        busy = false; // 예기치 못한 throw에도 영구 잠금 금지 (리뷰 W3)
      }
    })();
  };
  window.addEventListener("dragover", guard);
  window.addEventListener("drop", onDrop);
  return () => {
    window.removeEventListener("dragover", guard);
    window.removeEventListener("drop", onDrop);
  };
}
