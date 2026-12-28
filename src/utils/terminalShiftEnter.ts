import type { Terminal } from "@xterm/xterm";

/**
 * Shift+Enter를 줄바꿈 신호(ESC CR)로 바꿔 보낸다. xterm은 Shift를 보지 않아 Enter와
 * 같은 CR을 내보내고, Claude CLI는 그것을 전송으로 받는다.
 *
 * `attachCustomKeyEventHandler` 안에서 부른다. true면 xterm은 이 이벤트를 처리하지 않아야 한다.
 */
export function handleShiftEnter(term: Terminal, e: KeyboardEvent): boolean {
  // key가 아니라 keyCode로 가른다 — 입력기가 가져간 Enter(후보 확정 등)는 key가 "Enter"여도
  // keyCode가 229다. 그것은 줄바꿈이 아니라서 xterm의 조합 처리에 그대로 맡긴다.
  if (e.keyCode !== 13 || !e.shiftKey || e.ctrlKey || e.altKey || e.metaKey) return false;
  if (e.type === "keyup") return false;
  // xterm은 keypress로도 CR을 보내고, 웹뷰는 숨은 textarea에 줄바꿈을 넣는다 — 둘 다 막는다.
  e.preventDefault();
  e.stopPropagation();
  // input()은 onData를 지난다 — 조종 창·잠금 검사와 화면 내리기가 다른 키와 같다.
  if (e.type === "keydown") term.input("\x1b\r");
  return true;
}
