import type { DockviewApi } from "dockview-react";
import type { SurfaceId } from "./surfaceContext";
import { useAppStore } from "./store";
import { devIsFront, resolveLayerMode } from "./layerRouting";

/**
 * 창 내 dock surface 레지스트리 (project-dual-surface 리뷰 D3·D4).
 *
 * 주(primary)/부(secondary) surface가 각자의 dockview api를 등록해, 세션
 * 중복 attach 방지(openOrActivateSession)와 closeRequest 소유 판정이
 * "수신 측 추측"이 아니라 **모든 surface를 아우르는 조회**로 동작한다.
 * 모듈 스코프 = 창별 싱글턴(각 웹뷰 독립).
 */
const apis = new Map<string, DockviewApi>();

export function registerSurface(key: string, api: DockviewApi): void {
  apis.set(key, api);
}

/** 등록 해제 — `api`를 주면 그 api가 현재 등록본일 때만 지운다(리마운트로
 * 새 api가 이미 등록된 뒤 옛 인스턴스의 늦은 cleanup이 덮지 않게). */
export function unregisterSurface(key: string, api?: DockviewApi): void {
  if (!api || apis.get(key) === api) apis.delete(key);
}

/** 이 surface 의 dock api (없으면 null) — 요청을 보내기 전에 그 dock 에서 어느 탭에
 * 닿을지 알아야 하는 쪽(🤖 리뷰의 referencePanelId)이 쓴다. */
export function surfaceDock(key: string): DockviewApi | null {
  return apis.get(key) ?? null;
}

/**
 * 개발 레이어(주 표면 전용 — `DevView`)의 dock. 위의 표면 목록과 따로 둔다 — 세션 중복
 * 조회·닫기 소유 판정(`findSessionPanel`·`findPanelById`)은 지금처럼 표면의 dock 만 본다.
 */
let devDock: DockviewApi | null = null;

export function registerDevDock(api: DockviewApi): void {
  devDock = api;
}

/** `api` 가 지금 등록본일 때만 지운다(`unregisterSurface` 와 같은 이유). */
export function unregisterDevDock(api: DockviewApi): void {
  if (devDock === api) devDock = null;
}

/**
 * 이 표면에서 지금 뷰어 탭이 열리는 dock — 주 표면이고 그 프로젝트가 개발 모드(개발
 * 레이어가 앞)면 개발 dock, 아니면 그 표면의 dock. 미리보기를 읽고 닫는 쪽(트리·커밋 파일
 * 목록)이 dock 을 고르는 한 곳이고, 뷰어 요청을 소비하는 쪽(MainArea·DevView)이 각자
 * 거는 레이어 조건(`integratedIsFront`·`devIsFront`)과 같은 규칙이다.
 */
export function viewerDock(surfaceId: SurfaceId): DockviewApi | null {
  if (surfaceId === "primary") {
    const s = useAppStore.getState();
    if (devIsFront(resolveLayerMode(s.projectModes, s.activeProject))) return devDock;
  }
  return surfaceDock(surfaceId);
}

/**
 * 이 표면에서 뷰어 탭이 있을 수 있는 dock 전부 — 앞 레이어든 가려진 레이어든(주 표면이면
 * 통합 dock + 개발 dock). 모드를 바꾸기 전에 연 미리보기가 가려진 쪽에 남아 있을 수 있어,
 * 그것까지 정리해야 하는 쪽(커밋 파일 목록의 미리보기 닫기)이 쓴다. 새로 여는 dock 은
 * {@link viewerDock} 하나다.
 */
export function viewerDocks(surfaceId: SurfaceId): DockviewApi[] {
  const docks = [surfaceDock(surfaceId), surfaceId === "primary" ? devDock : null];
  return docks.filter((d, i): d is DockviewApi => d != null && docks.indexOf(d) === i);
}

/** `api` 에서 uuid 세션을 소유한 패널 (없거나 dispose 된 api 면 null). */
function sessionPanelIn(api: DockviewApi, uuid: string) {
  try {
    return (
      api.panels.find((pl) => {
        const prm = pl.params as { sessionUuid?: string; loadSessionId?: string } | undefined;
        return prm?.sessionUuid === uuid || prm?.loadSessionId === uuid;
      }) ?? null
    );
  } catch {
    return null; // disposed api — skip
  }
}

/** uuid 세션을 소유한 패널을 전 surface에서 찾는다 (없으면 null).
 * dispose 직후의 stale api가 남아 있을 수 있어 조회는 방어적으로. */
export function findSessionPanel(uuid: string) {
  for (const api of apis.values()) {
    const p = sessionPanelIn(api, uuid);
    if (p) return p;
  }
  return null;
}

/**
 * uuid 세션을 소유한 개발 dock 의 패널 (없으면 null) — {@link findSessionPanel} 과 따로 둔다
 * (그쪽은 닫기 소유·중복 부착 판정에도 쓰여 표면의 dock 만 본다). 이 창에 이미 열린 세션을
 * 찾는 쪽(리뷰 탭의 "묻기", 이어서 열기의 중복 막기, 개발 dock 의 포커스 요청 소비)이 함께 본다.
 */
export function findDevSessionPanel(uuid: string) {
  return devDock ? sessionPanelIn(devDock, uuid) : null;
}

/** 개발 dock 의 패널들 (개발 레이어가 마운트돼 있지 않으면 빈 배열). */
export function devDockPanels() {
  try {
    return devDock ? [...devDock.panels] : [];
  } catch {
    return []; // disposed api
  }
}

/** 패널 id 소유 surface 조회 (closeRequest 고아 백스톱용). */
export function findPanelById(id: string) {
  for (const api of apis.values()) {
    try {
      const p = api.getPanel(id);
      if (p) return p;
    } catch {
      /* disposed api — skip */
    }
  }
  return null;
}
