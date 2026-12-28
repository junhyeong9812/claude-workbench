import { invoke } from "@tauri-apps/api/core";
import type { TimelineItem } from "../types";

/** `claude_running_sessions` 백엔드 행 — 이 PC에서 도는 Claude 세션 하나. */
export interface RunningSession {
  pid: number;
  session_id: string;
  /** CLI가 붙인 이름. 아직 없으면 null. */
  name: string | null;
  /** CLI가 적은 상태 원문. 지금까지 본 값은 `idle`·`busy`·`waiting`·`shell`이고,
   * 시작 직후에는 null이다. 모르는 값이 올 수 있다. */
  status: string | null;
  /** 사용자가 마지막으로 입력한 글의 원문. 여러 줄일 수 있다 — 한 줄로 줄이는
   * 것은 화면이 한다. 없으면 null. */
  last_prompt: string | null;
  /** 세션이 시작된 디렉토리. */
  cwd: string;
  /** 마지막으로 고친 파일의 원래 저장소(worktree는 원래 저장소로 친다).
   * 고친 것이 없으면 시작 디렉토리의 저장소, 저장소가 아니면 `cwd`. */
  repo: string;
  /** Remote Control로 연결되어 있다. */
  remote: boolean;
  /** 이 세션이 부른 서브에이전트. 서브에이전트가 부른 것과 이미 끝난 것까지 모두 있다. */
  subagents: Subagent[];
  /** 서브에이전트의 기록을 읽지 못한 까닭. 읽었으면 없다 — 없으면 빈 `subagents`는 맡긴 일이 없다는 뜻이다. */
  subagents_error?: string;
}

/** 세션이 부른 서브에이전트 하나. 같은 `agent_id`가 끝난 뒤에 다시 불려 `running`으로 돌아올 수 있다. */
export interface Subagent {
  agent_id: string;
  /** 종류 원문(`general-purpose`·`explorer` 등). */
  agent_type: string;
  /** 부를 때 붙인 한 줄 설명. */
  description: string;
  /** `finished`만 일을 마친 것이다. `stopped`는 마치지 못하고 멈춘 것(중단·실패·끊긴 세션)이다. */
  state: "running" | "finished" | "stopped";
  /** 마지막으로 움직인 시각(epoch ms). */
  active_at: number;
}

/** 서브에이전트 하나가 한 일(도구 호출과 생각)과 마지막 답. 답한 뒤에 더 할 일이 생겼거나 답 없이 멈췄으면 답이 null이다. */
export interface SubagentRecord {
  items: TimelineItem[];
  last_answer: string | null;
}

/** 서브에이전트 하나의 기록을 읽는다. `project`는 세션이 시작된 디렉토리, `uuid`는 세션의 id다. */
export const fetchSubagentRecord = (project: string, uuid: string, agentId: string): Promise<SubagentRecord> =>
  invoke<SubagentRecord>("claude_subagent_items", { project, uuid, agentId });

/** 이 PC에서 도는 Claude 세션 전부. 조회에 실패하면 reject한다 — 빈 목록은
 * "도는 세션이 없다"는 뜻이다. */
export const fetchRunningSessions = (): Promise<RunningSession[]> =>
  invoke<RunningSession[]>("claude_running_sessions");

/** 조회 주기. 답이 온 뒤부터 잰다 — 한 번에 0.1초쯤 걸린다. */
const POLL_MS = 2000;

/**
 * 멈출 때까지 세션 목록을 되풀이해 읽는다. 창이 가려진 동안은 읽지 않는다.
 * `refresh`는 기다리지 않고 바로 새로 읽는다.
 */
export function watchRunningSessions(on: {
  read(sessions: RunningSession[]): void;
  fail(error: unknown): void;
}): { refresh(): void; stop(): void } {
  let stopped = false;
  let timer: number | undefined;
  let asking = false;
  /** 묻는 사이에 `refresh`가 왔다 — 오는 답은 옛것이라 버리고 다시 묻는다. */
  let again = false;

  // setInterval이 아니라 매번 다시 건다 — 느린 조회가 겹쳐 쌓이지 않게.
  const later = () => {
    timer = window.setTimeout(ask, POLL_MS);
  };
  const ask = async () => {
    window.clearTimeout(timer);
    if (document.hidden) return later();
    asking = true;
    let tell: () => void;
    try {
      const sessions = await fetchRunningSessions();
      tell = () => on.read(sessions);
    } catch (e) {
      tell = () => on.fail(e);
    }
    asking = false;
    if (stopped) return;
    if (again) {
      again = false;
      void ask();
      return;
    }
    later();
    tell();
  };
  void ask();

  return {
    refresh() {
      if (asking) again = true;
      else void ask();
    },
    stop() {
      stopped = true;
      window.clearTimeout(timer);
    },
  };
}
