/**
 * 마우스를 쓰는 프로그램(마우스 모드) 위에서 Mac의 Option+드래그로 글자를 선택해
 * Cmd+C로 복사하게 한다. 마우스 모드가 아닐 때는 xterm의 기본 동작 그대로다.
 */
import type { Terminal } from "@xterm/xterm";

/** `host`는 `term.open(host)`에 넘긴 요소다. 돌려주는 함수로 푼다. */
export function attachMouseSelection(host: HTMLElement, term: Terminal): () => void {
  const inMouseMode = () => term.modes.mouseTrackingMode !== "none";

  // 두 옵션을 늘 켜 두면 셸의 Option+드래그(사각형 선택)와 Option+클릭(커서 이동)이
  // 바뀐다 — 누르는 순간의 모드에 맞춘다.
  const onMouseDown = () => {
    const mouse = inMouseMode();
    term.options.macOptionClickForcesSelection = mouse;
    // 마우스 모드에서 드래그 없는 Option+클릭이 화살표 키를 보내지 않게 한다.
    term.options.altClickMovesCursor = !mouse;
  };

  // ?1003h에서는 버튼을 누르지 않은 이동도 프로그램에 보내지는데, xterm은 그것을 사용자
  // 입력으로 보아 선택을 지운다. 선택이 있는 동안만 막는다. 드래그 중 이동은 선택을
  // 늘리는 데 쓰이므로 막지 않는다.
  const onMouseMove = (e: MouseEvent) => {
    if (!e.buttons && inMouseMode() && term.hasSelection()) e.stopPropagation();
  };

  // capture — host 안에 있는 xterm의 리스너보다 먼저 돈다.
  host.addEventListener("mousedown", onMouseDown, true);
  host.addEventListener("mousemove", onMouseMove, true);
  return () => {
    host.removeEventListener("mousedown", onMouseDown, true);
    host.removeEventListener("mousemove", onMouseMove, true);
  };
}
