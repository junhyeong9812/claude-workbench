import { invoke } from "@tauri-apps/api/core";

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
}

/** 이 PC에서 도는 Claude 세션 전부. 조회에 실패하면 reject한다 — 빈 목록은
 * "도는 세션이 없다"는 뜻이다. */
export const fetchRunningSessions = (): Promise<RunningSession[]> =>
  invoke<RunningSession[]>("claude_running_sessions");
