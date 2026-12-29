import { invoke } from "@tauri-apps/api/core";
import { loadAgentOptions, spawnOptionFields } from "../state/agentOptions";
import { hasSessionTab } from "../state/savedTabs";
import { useAppStore } from "../state/store";
import { type OpenCheck, openPast, type PastSession, type Refusal } from "./openPast";

export interface PastRow extends PastSession {
  /** 이 앱이 지금 열어 둔 세션이면 그 탭의 프로젝트. */
  open_in_app: string | null;
}
export interface PastListing {
  /** 최근에 쓴 차례. */
  sessions: PastRow[];
  /** 새로 열 수 없는 까닭. 열 수 있으면 null. */
  no_start: "folder_gone" | "bare" | null;
}

/** `repo`를 마지막으로 고친 지난 세션들. */
export const fetchPastSessions = (repo: string) => invoke<PastListing>("claude_past_sessions", { repo });

/**
 * 작업 화면은 주점을 떠나야 생긴다. 요청을 먼저 두면 그 프로젝트의 dock이 생기면서 받아 간다.
 * 준비하는 사이에 `wanted`가 거짓이 되면 가지 않는다.
 */
async function goTo(project: string, wanted: () => boolean, request: () => void) {
  const { addProject, setProjectMode, setMode } = useAppStore.getState();
  // 그 프로젝트에 저장된 탭들도 되살아난다. 분리한 창에서는 addProject가 부르는 순간부터다
  await invoke("claude_note_open_elsewhere");
  if (!wanted()) return;
  await addProject(project);
  if (!wanted()) return;
  setProjectMode(project, "integrated");
  request();
  setMode("workspace");
}

/** `repo`에서 세션을 새로 열고 작업 화면으로 간다. 그 사이에 `wanted`가 거짓이 되면 열지 않는다. */
export const openNew = (repo: string, wanted: () => boolean) =>
  goTo(repo, wanted, () => useAppStore.getState().requestClaudeOpen({ project: repo, ...spawnOptionFields(loadAgentOptions("claude")) }));

/**
 * 지난 세션을 지금 열어도 되는지 확인하고, 그 세션의 탭이 있는 작업 화면으로 간다. 막히면 가지 않고 까닭을 돌려준다.
 * 확인하는 사이에 `wanted`가 거짓이 되면 아무것도 하지 않는다.
 */
export async function openPastSession(session: PastSession, wanted: () => boolean): Promise<Refusal | null> {
  const { uuid, cwd } = session;
  const step = openPast(session, await invoke<OpenCheck>("claude_check_past", { uuid, cwd }));
  if (step.kind === "refuse") return step.reason;
  if (!wanted()) return null;

  const { projects, devUuids, requestSessionResume } = useAppStore.getState();
  const hasTab = (project: string) => hasSessionTab(projects.find((p) => p.path === project)?.layout, uuid);
  let project = step.project;
  if (!hasTab(project)) {
    if (devUuids[project] === uuid) {
      await goTo(project, wanted, () => useAppStore.getState().setProjectMode(project, "dev"));
      return null;
    }
    // 다른 프로젝트에 이 세션의 탭이 남아 있으면 그 탭에서 연다. 새 탭을 만들면 그 프로젝트로 갈 때 둘이 열린다
    if (step.kind === "resume") project = projects.find((p) => hasTab(p.path))?.path ?? project;
  }
  await goTo(project, wanted, () =>
    requestSessionResume({
      uuid,
      project: step.project,
      title: session.title,
      resumePast: true,
      ...(cwd === step.project ? {} : { spawnCwd: cwd }),
    }),
  );
  return null;
}
