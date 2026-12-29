import { useEffect, useRef, useState } from "react";
import { type RunningSession, watchRunningSessions } from "../state/runningSessions";
import { errText } from "../utils/error";
import { drawGuest, drawPet, drawThread } from "./cast/stage";
import { type Cloak, TABLE_CLOAKS } from "./colors";
import { createGuests } from "./guests";
import type { SeatCount } from "./layout";
import { LedgerDialog } from "./LedgerDialog";
import { LookDialog } from "./LookDialog";
import { OpenDialog } from "./OpenDialog";
import { checkedBy, createPets } from "./pets";
import { counterProjects, createTags, linesOf, type Plate, projectsIn } from "./tags";
import { startTavern, type Tavern } from "./tavern";

/** 화면을 떠났다 돌아와도 프로젝트의 테이블과 색이 그대로이도록 앱이 켜져 있는 동안 기억한다. */
const guests = createGuests();

/** 그리기가 이만큼(ms) 끊겼으면 화면이 가려졌던 것으로 본다. */
const BREAK = 1000;

type Reading = { state: "first" | "none" | "some" } | { state: "failed"; seen: boolean; why: string };

/** 주점 화면. 떠나면 조회와 그리기를 멈추고 WebGL 컨텍스트를 내린다. */
export function TavernView() {
  const hostRef = useRef<HTMLDivElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [reading, setReading] = useState<Reading>({ state: "first" });
  const [sessions, setSessions] = useState<RunningSession[]>([]);
  /** 겉모습을 고르려고 누른 이름표. */
  const [chosen, setChosen] = useState<Plate | null>(null);
  /** 의뢰 수첩을 연 모험가. 그림을 눌렀으면 초점이 돌아갈 요소가 없다. */
  const [ledger, setLedger] = useState<{ owner: string; pressedX: number; from: HTMLElement | null } | null>(null);

  /** 세션을 열려고 누른 의자나 단추. 테이블의 의자면 그 프로젝트가 `fixed`다. */
  const [opening, setOpening] = useState<{ fixed?: string; cloak: Cloak; pressedX: number; from: HTMLElement | null } | null>(null);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    // 컨텍스트를 버린 캔버스는 다시 쓸 수 없어서 열 때마다 새로 만든다.
    const canvas = document.createElement("canvas");
    // 아래 목록과 같은 내용이라 낭독기에는 목록만 읽힌다
    canvas.setAttribute("aria-hidden", "true");
    const layer = document.createElement("div");
    layer.className = "tavern-tags";
    host.append(canvas, layer);
    const leave = () => {
      canvas.remove();
      layer.remove();
    };

    const tags = createTags(layer, setChosen);
    // 펫은 열 때마다 새로 시작한다 — 화면을 떠난 사이에 끝난 일은 지나간 일이다
    const pets = createPets(guests);
    let mouse: { x: number; y: number } | null = null;
    const point = (e: PointerEvent) => {
      const box = host.getBoundingClientRect();
      mouse = e.type === "pointerleave" ? null : { x: e.clientX - box.left, y: e.clientY - box.top };
    };
    /** 그 자리에 있는, 수첩을 열 수 있는 모험가. 세션이 끝나 떠나는 이는 열 수 없다. */
    const openableAt = (at: { x: number; y: number }) => {
      const g = tags.guestAt(at);
      return g && guests.sessions().some((s) => s.session_id === g.id) ? g : undefined;
    };
    const press = (e: MouseEvent) => {
      if (e.target !== canvas) return; // 이름표를 누른 것이다
      const box = host.getBoundingClientRect();
      const at = { x: e.clientX - box.left, y: e.clientY - box.top };
      const g = openableAt(at);
      if (g) return setLedger({ owner: g.id, pressedX: e.clientX, from: null });
      const place = tags.chairAt(at);
      if (place === undefined) return;
      const fixed = guests.tables()[place]?.repo;
      setOpening({ fixed, cloak: fixed === undefined ? "red" : TABLE_CLOAKS[place], pressedX: e.clientX, from: null });
    };

    /** 이번에 연 뒤로 한 번이라도 읽었다. 그전의 모습은 옛것이라 그리지 않는다. */
    let seen = false;
    /** 다음에 읽으면 걸어가는 모습 없이 그 자리로 바로 옮긴다. */
    let behind = true;
    /** 알던 세션이 빠져 있어 다시 읽는 동안 들고 있는 앞의 목록. 끊기거나 실패하면 버리고 처음부터 두 번 읽는다. */
    let before: RunningSession[] | undefined;
    let lastFrame = 0;
    let seats = "";
    const calm = window.matchMedia("(prefers-reduced-motion: reduce)");

    let tavern: Tavern;
    try {
      tavern = startTavern(canvas, () => new Date(), {
        update(dt) {
          if (!seen) return;
          guests.update(dt);
          pets.update(dt);
        },
        draw(batch, fx, time, frame) {
          const now = performance.now();
          if (now - lastFrame > BREAK) {
            behind = true;
            before = undefined;
            watch.refresh();
          }
          lastFrame = now;
          if (!seen) return;
          const troop = pets.list();
          for (const g of guests.list()) drawGuest(batch, fx, g, time, calm.matches, checkedBy(g, troop));
          for (const p of troop) drawPet(batch, fx, p, time, calm.matches);
          for (const { g, p } of tags.follow(guests, pets, frame, mouse)) drawThread(batch, g, p, time, calm.matches);
          canvas.style.cursor = mouse && (openableAt(mouse) || tags.chairAt(mouse) !== undefined) ? "pointer" : "";
        },
        rebuilt() {
          lastFrame = performance.now();
        },
      });
    } catch (e) {
      console.error("주점을 열지 못했습니다", e);
      setError(errText(e));
      return leave;
    }
    lastFrame = performance.now(); // 장면을 짓느라 걸린 시간은 끊긴 것이 아니다
    const watch = watchRunningSessions({
      read(sessions) {
        if (!behind) {
          guests.follow(sessions);
          pets.follow(sessions);
        } else if (guests.catchUp(sessions, before)) pets.catchUp(sessions);
        else {
          before = sessions;
          return watch.refresh();
        }
        behind = false;
        seen = true;
        const now: SeatCount[] = guests.tables().map((t) => t?.seats ?? 4);
        if (now.join() !== seats) tavern.setSeats(now);
        seats = now.join();
        setSessions(guests.sessions());
        setReading({ state: sessions.length || guests.list().length ? "some" : "none" });
      },
      fail(e) {
        before = undefined;
        setReading({ state: "failed", seen, why: errText(e) });
      },
    });
    host.addEventListener("pointermove", point);
    host.addEventListener("pointerleave", point);
    host.addEventListener("click", press);

    return () => {
      watch.stop();
      host.removeEventListener("pointermove", point);
      host.removeEventListener("pointerleave", point);
      host.removeEventListener("click", press);
      tavern.dispose();
      leave();
    };
  }, []);

  if (error !== null)
    return <div className="tavern-note">주점을 그릴 수 없습니다. 이 화면에는 WebGL2가 필요합니다. ({error})</div>;
  const note = noteOf(reading);
  return (
    <div className="tavern-view" tabIndex={-1}>
      <div className="tavern-stage" ref={hostRef} />
      {sessions.length > 0 && (
        <ul className="tavern-list" aria-label="지금 도는 Claude 세션 — 누르면 의뢰 수첩이 열립니다">
          {linesOf(sessions).map((line, i) => (
            <li key={sessions[i].session_id}>
              {/* 맥의 웹뷰는 설정에 따라 단추에 Tab이 서지 않아, 서는 자리라고 적어 둔다 */}
              <button tabIndex={0} aria-haspopup="dialog" onClick={(e) => setLedger({ owner: sessions[i].session_id, pressedX: 0, from: e.currentTarget })}>
                {line}
              </button>
            </li>
          ))}
        </ul>
      )}
      <button
        tabIndex={0}
        className="tavern-open-button"
        aria-haspopup="dialog"
        title="세션을 새로 열거나 지난 세션을 이어서 엽니다"
        onClick={(e) => setOpening({ cloak: "red", pressedX: window.innerWidth, from: e.currentTarget })}
      >
        세션 열기
      </button>
      {note && (
        <div className={`tavern-status${reading.state === "failed" ? " tavern-status-failed" : ""}`} role="status">
          {note}
        </div>
      )}
      {ledger && (
        <LedgerDialog
          sessions={sessions}
          owner={ledger.owner}
          failed={reading.state === "failed" ? reading.why : null}
          onClose={() => setLedger(null)}
          cloak={guests.cloakOf(ledger.owner)}
          pressedX={ledger.pressedX}
          from={ledger.from}
        />
      )}
      {opening && <OpenDialog {...opening} places={projectsIn(guests)} onClose={() => setOpening(null)} />}
      {chosen && <LookDialog plate={chosen} projects={chosen.shared ? counterProjects(guests) : undefined} onClose={() => setChosen(null)} />}
    </div>
  );
}

function noteOf(r: Reading): string | null {
  if (r.state === "first") return "세션을 읽는 중…";
  if (r.state === "none") return "지금 도는 Claude 세션이 없습니다.";
  if (r.state === "failed") return `세션을 읽지 못했습니다${r.seen ? " — 마지막으로 읽은 모습입니다" : ""}. (${r.why})`;
  return null;
}
