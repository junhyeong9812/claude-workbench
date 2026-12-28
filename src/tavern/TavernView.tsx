import { useEffect, useRef, useState } from "react";
import { startTavern } from "./tavern";

/** 주점 화면. 떠나면 그리기와 WebGL 컨텍스트를 함께 내린다. */
export function TavernView() {
  const hostRef = useRef<HTMLDivElement>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    // 컨텍스트를 버린 캔버스는 다시 쓸 수 없어서 열 때마다 새로 만든다.
    const canvas = document.createElement("canvas");
    hostRef.current?.append(canvas);
    let tavern: ReturnType<typeof startTavern> | undefined;
    try {
      tavern = startTavern(canvas, () => new Date());
    } catch (e) {
      console.error("주점을 열지 못했습니다", e);
      setError(e instanceof Error ? e.message : String(e));
    }
    return () => {
      tavern?.dispose();
      canvas.remove();
    };
  }, []);

  if (error !== null)
    return <div className="tavern-note">주점을 그릴 수 없습니다. 이 화면에는 WebGL2가 필요합니다. ({error})</div>;
  return <div className="tavern-view" ref={hostRef} />;
}
