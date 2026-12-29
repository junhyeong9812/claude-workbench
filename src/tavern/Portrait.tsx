import { useEffect, useRef } from "react";
import type { Picture } from "./cast/dots";
import { hex } from "./tags";

/** 주점이 끊기지 않게 한 프레임에 이만큼(ms)만 찍는다. */
const BUDGET = 4;
const waiting = new Set<() => void>();
function paintSome() {
  const start = performance.now();
  try {
    for (const paint of waiting) {
      waiting.delete(paint);
      paint();
      if (performance.now() - start > BUDGET) break;
    }
  } finally {
    // 그림 하나가 오류를 내도 나머지는 다음 프레임에 이어서 찍는다
    if (waiting.size) requestAnimationFrame(paintSome);
  }
}
/** 차례가 오면 찍는다. 돌려준 것을 부르면 그만둔다. */
function paintLater(paint: () => void): () => void {
  if (!waiting.size) requestAnimationFrame(paintSome);
  waiting.add(paint);
  return () => {
    waiting.delete(paint);
  };
}

/**
 * 창에 놓는 점그림 하나. 장면 1px이 화면의 `scale` px이다. `frames`를 모두 담는 자리의 가운데에 맞추고 `beat`번째를 보인다.
 * `of`는 무엇을 그렸는지를 가리는 이름이고, 바뀌면 다시 찍는다.
 */
export function Portrait({ of, frames, w, h, scale = 2, beat = 0 }: { of: string; frames: () => Picture[]; w: number; h: number; scale?: number; beat?: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(
    () =>
      paintLater(() => {
        const pen = ref.current?.getContext("2d");
        if (!pen) return;
        const all = frames();
        const runs = all.flatMap((p) => p.runs);
        const [left, right] = [Math.min(...runs.map((r) => r.x)), Math.max(...runs.map((r) => r.x + r.w))];
        const bottom = Math.max(...runs.map((r) => r.y + r.h));
        const [dx, dy] = [Math.round((w - left - right) / 2), h - 2 - bottom];
        pen.clearRect(0, 0, w, h);
        for (const r of all[beat % all.length].runs) {
          pen.fillStyle = hex(r.color);
          pen.fillRect(r.x + dx, r.y + dy, r.w, r.h);
        }
      }),
    [of, beat, w, h],
  );
  return <canvas ref={ref} width={w} height={h} style={{ width: w * scale, height: h * scale }} aria-hidden="true" />;
}
