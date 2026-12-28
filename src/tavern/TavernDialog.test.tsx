import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TavernDialog } from "./TavernDialog";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("주점에서 누른 것의 창", () => {
  let root: Root;
  let view: HTMLElement;
  let plates: HTMLButtonElement[];
  const arrow = vi.fn();
  const appKey = vi.fn();
  const dialog = () => document.querySelector("dialog");
  const press = (at: Element, key: string) => act(() => void at.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })));

  beforeEach(() => {
    // jsdom에는 창을 여는 일이 없다
    HTMLDialogElement.prototype.showModal = function () {
      this.open = true;
    };
    arrow.mockClear();
    appKey.mockClear();
    window.addEventListener("keydown", appKey);
    view = document.body.appendChild(document.createElement("div"));
    view.className = "tavern-view";
    view.tabIndex = -1;
    plates = [0, 1].map(() => {
      const plate = view.appendChild(document.createElement("button"));
      plate.className = "tavern-plate";
      return plate;
    });
    root = createRoot(view.appendChild(document.createElement("div")));
    act(() =>
      root.render(
        <TavernDialog title="제목" subject="하루" cloak="red" pressedX={0} from={plates[1]} onClose={() => root.render(null)}>
          <label onKeyDown={arrow}>
            <input type="radio" checked readOnly />
            그림
          </label>
        </TavernDialog>,
      ),
    );
  });
  afterEach(() => {
    window.removeEventListener("keydown", appKey);
    act(() => root.unmount());
    document.body.replaceChildren();
  });

  it("열려 있는 동안 초점이 어디에 있든 앱의 단축키는 듣지 않고, 창 안의 키는 듣는다", () => {
    press(document.body, "f");
    press(document.querySelector("input")!, "ArrowRight");
    expect(appKey).not.toHaveBeenCalled();
    expect(arrow).toHaveBeenCalledTimes(1);

    act(() => void dialog()!.dispatchEvent(new Event("close")));
    press(document.body, "f");
    expect(appKey).toHaveBeenCalledTimes(1);
  });

  it("Esc로 닫혀도 닫은 것이 된다", () => {
    // 브라우저는 Esc를 받으면 창을 스스로 닫고 close로 알린다
    act(() => void dialog()!.dispatchEvent(new Event("close")));
    expect(dialog()).toBeNull();
    expect(document.activeElement).toBe(plates[1]);
  });

  it("이미 고른 것을 마우스로 눌러도 키보드가 거기서 이어진다", () => {
    act(() => document.querySelector("label")!.click());
    expect(document.activeElement).toBe(document.querySelector("input"));
  });

  it("누른 이름표가 사라졌으면 보이는 이름표로, 하나도 없으면 주점으로 돌아간다", () => {
    plates[1].hidden = true;
    act(() => root.render(null));
    expect(document.activeElement).toBe(plates[0]);

    act(() =>
      root.render(
        <TavernDialog title="제목" subject="하루" cloak="red" pressedX={0} from={plates[1]} onClose={() => {}}>
          글
        </TavernDialog>,
      ),
    );
    plates[0].hidden = true;
    act(() => root.render(null));
    expect(document.activeElement).toBe(view);
  });
});
