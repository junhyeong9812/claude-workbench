import { type ReactNode, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { type Cloak, CLOAKS } from "./colors";
import { hex } from "./tags";

/** 누르면 키보드가 이어져야 하는 것. 맥의 웹뷰는 마우스로 누른 단추와 고르는 칸에 초점을 주지 않는다. */
const PRESSABLE = "button, input, summary";

/**
 * 주점에서 누른 것의 창. 누른 곳의 반대쪽에 서고, 창이 열린 동안에도 주점은 움직인다.
 * Esc, 창 밖, 닫기 단추로 닫힌다. 처음 초점은 첫 단추에 있다 — 다른 곳이면 쓰는 쪽의 `useLayoutEffect`에서 옮긴다.
 */
export function TavernDialog({ title, subject, cloak, pressedX, from, className = "", onClose, children }: {
  title: string;
  /** 무엇의 창인가: 프로젝트나 모험가의 이름. */
  subject: ReactNode;
  cloak: Cloak;
  /** 누른 곳의 가로 자리(창 안의 CSS px). */
  pressedX: number;
  /** 닫으면 초점이 돌아갈 곳. 없거나 그새 사라졌으면 남아 있는 이름표, 그것도 없으면 주점으로 간다. */
  from: HTMLElement | null;
  className?: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const id = useId();
  const ref = useRef<HTMLDialogElement>(null);
  const [side] = useState(() => (pressedX > window.innerWidth / 2 ? "left" : "right"));

  useLayoutEffect(() => {
    const dialog = ref.current!;
    if (!dialog.open) dialog.showModal();
    // 앱의 단축키가 창 뒤에서 움직이지 않게 한다. 초점이 창 밖에 있으면 키가 창을 거치지 않으므로 맨 앞에서 막는다
    const hold = (e: KeyboardEvent) => {
      if (!dialog.contains(e.target as Node)) e.stopPropagation();
    };
    window.addEventListener("keydown", hold, true);
    return () => window.removeEventListener("keydown", hold, true);
  }, []);
  useEffect(
    () => () => {
      const back = from?.isConnected && !from.hidden ? from : document.querySelector<HTMLElement>(".tavern-plate:not([hidden])");
      (back ?? document.querySelector<HTMLElement>(".tavern-view"))?.focus();
    },
    [from],
  );

  return (
    <dialog
      ref={ref}
      className={`tavern-dialog tavern-dialog-${side} ${className}`}
      aria-labelledby={`${id}title ${id}subject`}
      onClose={onClose}
      onKeyDown={(e) => e.stopPropagation()}
      // 누른 것이 초점을 다른 곳으로 옮기면 그쪽이 이기도록 먼저 준다
      onClickCapture={(e) => (e.target as Element).closest<HTMLElement>(PRESSABLE)?.focus({ preventScroll: true })}
      onMouseDown={(e) => {
        const r = e.currentTarget.getBoundingClientRect();
        const outside = e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
        if (e.target !== e.currentTarget || !outside) return;
        e.preventDefault(); // 초점이 누른 곳으로 가지 않게 한다
        onClose();
      }}
    >
      <header className="tavern-dialog-head">
        <i style={{ background: hex(CLOAKS[cloak][2]) }} />
        <h2 id={`${id}title`}>{title}</h2>
        <div id={`${id}subject`} className="tavern-dialog-subject">
          {subject}
        </div>
        <button className="toolbar-btn" onClick={onClose}>
          닫기
        </button>
      </header>
      {children}
    </dialog>
  );
}
