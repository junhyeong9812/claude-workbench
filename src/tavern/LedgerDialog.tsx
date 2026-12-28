import type { RunningSession } from "../state/runningSessions";

/** 모험가 하나가 맡긴 일의 목록. 한 줄은 단추 하나이고, 누르면 그 서브에이전트가 한 일과 마지막 답이 나온다. */
export function LedgerDialog(_: {
  /** 마지막으로 읽은 세션 전부. 2초마다 새것으로 바뀐다. */
  sessions: RunningSession[];
  /** 수첩의 주인인 세션의 `session_id`. */
  owner: string;
  /** 세션 목록을 새로 읽지 못한 까닭. 읽었으면 null. */
  failed: string | null;
  onClose: () => void;
}) {
  return <dialog aria-label="의뢰 수첩" />;
}
