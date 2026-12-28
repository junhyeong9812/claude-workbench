/**
 * 터미널의 클립보드 두 길 — 사용자의 붙여넣기와, 안의 프로그램이 보내는 복사 신호(OSC 52).
 */
import type { Terminal } from "@xterm/xterm";
import { bracketedPaste } from "../state/promptRefine";

/**
 * 붙여넣기를 xterm보다 먼저 받아 {@link bracketedPaste} 바이트로 `send`에 한 번 넘긴다.
 *
 * xterm의 기본 처리는 붙여넣은 글을 `onData`로 내보내는데, Claude 터미널은 한글 입력
 * 중복 때문에 `onData`의 비ASCII를 버린다 — 한글이 한 글자라도 있으면 전부 사라진다.
 * `canWrite`는 붙여넣는 순간에 묻는다(조종 창은 열린 뒤에도 바뀐다).
 */
export function attachPaste(
  textarea: HTMLTextAreaElement,
  { canWrite, send }: { canWrite: () => boolean; send: (data: string) => void },
): () => void {
  const onPaste = (e: ClipboardEvent) => {
    // 쓸 수 없는 창에서도 막는다 — 놓아두면 xterm이나 웹뷰가 같은 글을 넣는다.
    e.preventDefault();
    e.stopImmediatePropagation();
    if (!e.clipboardData || !canWrite()) return;
    send(bracketedPaste(e.clipboardData.getData("text/plain")));
    // 우클릭은 선택한 글을 textarea에 넣고 모두 선택해 둔다 — 그대로 두면 다음 글자가 그것을
    // 덮는다. 값을 비우거나 줄이면 xterm이 지우기로 보고 DEL을 보내므로 선택만 푼다.
    textarea.setSelectionRange(textarea.value.length, textarea.value.length);
  };
  // capture — xterm의 리스너(같은 textarea, bubble)보다 먼저 돈다.
  textarea.addEventListener("paste", onPaste, true);
  return () => textarea.removeEventListener("paste", onPaste, true);
}

/**
 * OSC 52(`Pc ; base64`) 쓰기를 `writeClipboard`로 넘긴다. `allowWrite`가 false면 아무것도
 * 걸지 않는다 — xterm은 스스로 OSC 52를 처리하지 않는다.
 *
 * **부른 뒤에 `term.write`한 출력에만** 듣는다. `write`는 큐라 부르는 순간에는 앞서 쓴
 * 출력이 아직 해석되지 않았을 수 있어, 처리기도 같은 큐를 거쳐 건다. 그래서 세션을 다시
 * 열 때 재생하는 지난 출력을 쓴 뒤에 부르면 옛 복사 신호가 지금의 클립보드를 덮지 않는다.
 *
 * `writeClipboard`는 던지지 않아야 한다 — 처리기가 던지면 xterm의 출력이 멈춘다.
 */
export function attachOsc52(
  term: Terminal,
  { allowWrite, writeClipboard }: { allowWrite: boolean; writeClipboard: (text: string) => void },
): () => void {
  if (!allowWrite) return () => {};
  let detached = false;
  let handler: { dispose(): void } | undefined;
  term.write("", () => {
    if (detached) return;
    handler = term.parser.registerOscHandler(52, (data) => {
      const text = decodeOsc52(data);
      if (text != null) writeClipboard(text);
      return true;
    });
  });
  return () => {
    detached = true;
    handler?.dispose();
  };
}

/** 쓰기 신호의 글. 깨진 신호와 읽기 요청(`?` — base64가 아니다)은 null이다. */
function decodeOsc52(data: string): string | null {
  const sep = data.indexOf(";");
  if (sep === -1) return null;
  try {
    const bytes = Uint8Array.from(atob(data.slice(sep + 1)), (c) => c.charCodeAt(0));
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}

/** {@link attachOsc52}의 `writeClipboard` — 실패는 던지지 않고 경고로 남긴다. */
export async function writeSystemClipboard(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
  } catch (e) {
    console.warn("OSC 52: clipboard write failed", e);
  }
}
