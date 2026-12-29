/** 저장된 레이아웃(dockview JSON)에 있는 세션 탭 — 그 dock이 화면에 없을 때 본다. */

import type { OpenParams } from "./claudeTermParams";

type Saved = { panels?: Record<string, { params?: OpenParams & { sessionUuid?: string; loadSessionId?: string } }> };

/** 표면 조회(`surfaceRegistry`의 `findSessionPanel`)와 같은 조건이다. */
const tabsOf = (layout: unknown, uuid: string) =>
  Object.entries((layout as Saved | null | undefined)?.panels ?? {}).filter(
    ([, p]) => p.params?.sessionUuid === uuid || p.params?.loadSessionId === uuid,
  );

export const hasSessionTab = (layout: unknown, uuid: string): boolean => tabsOf(layout, uuid).length > 0;

/** 그 세션의 탭이 되살아나 열릴 때, 띄우기 직전에 확인하게 한 레이아웃. */
export function checkedOnOpen(layout: unknown, uuid: string): unknown {
  const marked = tabsOf(layout, uuid).map(([id, p]) => [id, { ...p, params: { ...p.params, resumePast: true } }]);
  if (!marked.length) return layout;
  return { ...(layout as Saved), panels: { ...(layout as Saved).panels, ...Object.fromEntries(marked) } };
}
