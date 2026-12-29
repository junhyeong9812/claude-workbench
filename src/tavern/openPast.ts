/** 지난 세션을 여는 일의 판단 — 순수 함수. 형은 `core/src/past.rs`와 같다. */

export type Refusal =
  | "open_elsewhere"
  | "undecidable"
  | "written_since_start"
  | "folder_gone"
  | "no_transcript";

export interface PastSession {
  uuid: string;
  title: string;
  /** 세션이 시작된 폴더 — 여기에서만 이어진다. */
  cwd: string;
  /** 마지막으로 쓴 시각(unix 초). */
  modified: number;
  /** 열 수 있으면 null. */
  blocked: Refusal | null;
}

/** 여는 순간의 확인이 준 답. */
export type OpenCheck =
  | { kind: "free" }
  /** 이 앱이 `project`의 탭에 열어 두었다. */
  | { kind: "open_in_app"; project: string }
  | { kind: "blocked"; reason: Refusal };

export type OpenStep =
  /** `project`의 작업 화면에서 이어서 연다. `resumePast`: 띄우기 직전에 다시 확인한다. */
  | { kind: "resume"; uuid: string; project: string; title: string; resumePast: true }
  /** 이미 있는 탭으로 간다. */
  | { kind: "focus"; uuid: string; project: string }
  | { kind: "refuse"; reason: Refusal };

export function openPast({ uuid, cwd, title }: PastSession, check: OpenCheck): OpenStep {
  switch (check.kind) {
    case "free":
      return { kind: "resume", uuid, project: cwd, title, resumePast: true };
    case "open_in_app":
      return { kind: "focus", uuid, project: check.project };
    case "blocked":
      return { kind: "refuse", reason: check.reason };
  }
}
