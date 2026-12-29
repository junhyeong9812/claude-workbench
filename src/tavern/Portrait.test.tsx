import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { Portrait } from "./Portrait";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("그림 하나가 오류를 내도 나머지는 나오고, 오류는 밖으로 나온다", () => {
  const frames: (() => void)[] = [];
  vi.stubGlobal("requestAnimationFrame", (run: () => void) => frames.push(run));
  const fillRect = vi.fn();
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({ clearRect() {}, fillRect } as unknown as RenderingContext);
  const root = createRoot(document.createElement("div"));
  const dot = { runs: [{ x: 0, y: 0, w: 1, h: 1, color: 0 }] } as never;
  act(() =>
    root.render(
      <>
        <Portrait of="깨진 것" w={4} h={4} frames={() => { throw new Error("그림이 깨졌다"); }} />
        <Portrait of="성한 것" w={4} h={4} frames={() => [dot]} />
      </>,
    ),
  );
  expect(() => frames.shift()!()).toThrow("그림이 깨졌다");
  while (frames.length) frames.shift()!();
  expect(fillRect).toHaveBeenCalledTimes(1);
  act(() => root.unmount());
});
