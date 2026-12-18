import { describe, expect, it, vi } from "vitest";
import {
  DEFAULT_REFINE_MODEL,
  PROMPT_FENCE,
  REFINE_KIND,
  applyBlockReason,
  bracketedPaste,
  extractLatestPromptBlock,
  extractPromptBlock,
  injectDeliveryDecision,
  injectWrite,
  isRefineParams,
  REFINE_SUBMIT_CONFIRM_MS,
  SEED_READY_DELAY,
  SEED_READY_SETTLE,
  clearPendingSeed,
  makeSeedGate,
  reinjectSeedFlow,
  seedToCarry,
  makeSeedScheduler,
  seedFireLog,
  stashPendingSeed,
  takePendingSeed,
  seedHoldLog,
  REFINE_SUBMIT_CR_DELAY,
  openPromptRefine,
  makeSubmitProbe,
  makeTurnClaims,
  submitBody,
  refineCloseDecision,
  refineCloseFailure,
  refineClosePhase,
  refineMemoLocked,
  refineExitAction,
  refineMemoStoreKey,
  refinePanelId,
  refineSeedPrompt,
  refineViewStyle,
  resolveApplyAck,
  sendBlockReason,
  shouldNavPanes,
  submitBytes,
  submitPasteBytes,
  singleLineSubmitBytes,
  terminalSafe,
  type RefineDock,
} from "./promptRefine";
import { commitReviewSeed, fileReviewSeed, testGenSeed } from "./seedPrompts";

/** 최소 dock 스텁 — addPanel은 호출 인자를 기록하고 패널 목록에 반영한다. */
function fakeDock(initial: { id: string; params?: unknown }[] = []) {
  const added: Parameters<RefineDock["addPanel"]>[0][] = [];
  const setActive = vi.fn();
  const close = vi.fn();
  type FakePanel = { id: string; params?: unknown; api: { setActive: () => void; close: () => void } };
  const panels: FakePanel[] = initial.map((p) => ({ ...p, api: { setActive, close } }));
  const dock: RefineDock = {
    getPanel: (id) => panels.find((p) => p.id === id),
    addPanel: (opts) => {
      added.push(opts);
      panels.push({ id: opts.id, params: opts.params, api: { setActive, close } });
      return null;
    },
  };
  return { dock, added, setActive };
}

const args = {
  sourcePanelId: "claudeterm-m-1-1",
  targetUuid: "u-main",
  workdir: "/tmp/claude-workbench-refine",
  sessionUuid: "u-refine",
  model: DEFAULT_REFINE_MODEL,
  title: "작업 A",
  sourceProject: "/home/u/proj",
};

describe("openPromptRefine — 우측 배치 · 탭당 1개", () => {
  it("없으면 결정적 id로 원 탭 오른쪽에 claudeterm을 연다", () => {
    const { dock, added } = fakeDock([{ id: args.sourcePanelId, params: { kind: "claudeterm" } }]);
    expect(openPromptRefine(dock, args)).toBe("opened");
    expect(added).toHaveLength(1);
    expect(added[0].id).toBe(refinePanelId(args.sourcePanelId));
    // 컴포넌트는 claudeterm 그대로 — 세션 수명 경로를 물려받아야 PTY가 새지 않는다.
    expect(added[0].component).toBe("claudeterm");
    expect(added[0].position).toEqual({ referencePanel: args.sourcePanelId, direction: "right" });
    expect(added[0].params).toMatchObject({
      kind: "claudeterm",
      refineKind: REFINE_KIND,
      project: args.workdir,
      loadSessionId: args.sessionUuid,
      model: "opus",
      sourcePanelId: args.sourcePanelId,
      targetUuid: args.targetUuid,
    });
    // 격리: cwd는 프로젝트가 아니라 스크래치 디렉토리여야 한다.
    expect((added[0].params as { project: string }).project).toContain("refine");
    // 시드는 기계 추출 규약(```prompt)을 반드시 포함한다.
    expect((added[0].params as { seed: string }).seed).toContain(`${PROMPT_FENCE}prompt`);
  });

  it("같은 탭에서 다시 열면 새로 만들지 않고 기존 패널을 포커스한다", () => {
    const { dock, added, setActive } = fakeDock([
      { id: args.sourcePanelId, params: { kind: "claudeterm" } },
    ]);
    openPromptRefine(dock, args);
    added.length = 0;
    expect(openPromptRefine(dock, args)).toBe("focused");
    expect(added).toHaveLength(0);
    expect(setActive).toHaveBeenCalledTimes(1);
  });

  it("다른 탭은 별도 패널", () => {
    const { dock, added } = fakeDock();
    openPromptRefine(dock, args);
    openPromptRefine(dock, { ...args, sourcePanelId: "claudeterm-m-1-2" });
    expect(added.map((a) => a.id)).toEqual([
      refinePanelId("claudeterm-m-1-1"),
      refinePanelId("claudeterm-m-1-2"),
    ]);
  });

  it("모델은 고른 값이 그대로 실린다", () => {
    const { dock, added } = fakeDock();
    openPromptRefine(dock, { ...args, model: "fable" });
    expect(added[0].params).toMatchObject({ model: "fable" });
  });

  it("강도는 넘긴 값만 실리고, 없으면 키 자체가 없다 (플래그 미부착)", () => {
    const { dock, added } = fakeDock();
    openPromptRefine(dock, { ...args, effort: "xhigh" });
    expect(added[0].params).toMatchObject({ effort: "xhigh" });

    const fresh = fakeDock();
    openPromptRefine(fresh.dock, args); // effort 없음
    expect("effort" in (fresh.added[0].params as Record<string, unknown>)).toBe(false);
    // 빈 문자열도 미지정 취급 — `--effort ""`가 되는 경로가 없어야 한다.
    const blank = fakeDock();
    openPromptRefine(blank.dock, { ...args, effort: "" });
    expect("effort" in (blank.added[0].params as Record<string, unknown>)).toBe(false);
  });
});

describe("isRefineParams", () => {
  it("refineKind로만 판정한다 (kind는 claudeterm 그대로)", () => {
    expect(isRefineParams({ kind: "claudeterm", refineKind: REFINE_KIND })).toBe(true);
    expect(isRefineParams({ kind: "claudeterm" })).toBe(false);
    expect(isRefineParams({ kind: REFINE_KIND })).toBe(false);
    expect(isRefineParams(undefined)).toBe(false);
    expect(isRefineParams(null)).toBe(false);
    expect(isRefineParams("promptrefine")).toBe(false);
  });
});

describe("extractPromptBlock — 마지막으로 닫힌 prompt 블록", () => {
  it("실계약: 4중 fence 안의 3중 코드블록이 최종본을 자르지 않는다", () => {
    const text = [
      "정리했어.",
      "",
      "````prompt",
      "아래 코드를 고쳐라:",
      "```ts",
      "const x = 1;",
      "```",
      "완료 기준: 테스트 green.",
      "````",
      "",
      "어때?",
    ].join("\n");
    expect(extractPromptBlock(text)).toBe(
      "아래 코드를 고쳐라:\n```ts\nconst x = 1;\n```\n완료 기준: 테스트 green.",
    );
  });

  it("시드가 요구한 형식(PROMPT_FENCE)으로 쓴 최종본을 읽는다", () => {
    const text = `${PROMPT_FENCE}prompt\n본문\n${PROMPT_FENCE}`;
    expect(extractPromptBlock(text)).toBe("본문");
  });

  it("**3중 fence는 인정하지 않는다** — 규약 미준수 응답은 최종본 없음으로 본다", () => {
    // 받아 주면 본문의 코드 예제 ```에서 잘린 프롬프트를 최종본이라 부르게 된다.
    expect(extractPromptBlock("```prompt\n로그인 버그를 고쳐라.\n재현: 1) …\n```")).toBeNull();
    expect(
      extractLatestPromptBlock(new Map([[1, "```prompt\n3중으로 낸 최종본\n```"]])),
    ).toBeNull();
  });

  it("5중 이상으로 더 크게 열어도 인정한다(하한만 강제)", () => {
    expect(extractPromptBlock("`````prompt\n본문\n`````")).toBe("본문");
  });

  it("여러 개면 **마지막** 것을 고른다 (수정 라운드마다 새 블록이 붙으므로)", () => {
    const text = [
      "1차:",
      "````prompt",
      "첫 번째",
      "````",
      "2차로 다듬었다:",
      "````prompt",
      "두 번째",
      "````",
    ].join("\n");
    expect(extractPromptBlock(text)).toBe("두 번째");
  });

  it("prompt가 아닌 펜스는 무시한다", () => {
    expect(extractPromptBlock("```ts\nconst x = 1;\n```\n```\nplain\n```")).toBeNull();
  });

  it("더 긴 펜스로 감싼 예시 안의 prompt 블록은 열림으로 오인하지 않는다", () => {
    const text = [
      "`````markdown",
      "````prompt",
      "예시일 뿐 최종본이 아님",
      "````",
      "`````",
      "",
      "진짜 최종본:",
      "````prompt",
      "진짜",
      "````",
    ].join("\n");
    expect(extractPromptBlock(text)).toBe("진짜");
  });

  it("바깥이 긴 펜스 하나뿐이면(안쪽만 prompt) 아무것도 추출하지 않는다", () => {
    const text = ["`````markdown", "````prompt", "예시", "````", "`````"].join("\n");
    expect(extractPromptBlock(text)).toBeNull();
  });

  it("**닫히지 않은 블록은 최종본이 아니다** (스트리밍 중 반쪽 적용 차단)", () => {
    expect(extractPromptBlock("````prompt\n쓰는 중인 프롬프트")).toBeNull();
    // 앞의 닫힌 블록이 있으면 그쪽이 남는다 — 미완 블록이 그것을 덮지 않는다.
    const text = ["````prompt", "완성본", "````", "다시 쓰는 중:", "````prompt", "반쪽"].join(
      "\n",
    );
    expect(extractPromptBlock(text)).toBe("완성본");
  });

  it("블록 없음 · 빈 블록 · 빈 입력은 null (적용 버튼이 비활성으로 남는 신호)", () => {
    expect(extractPromptBlock("설명만 있고 블록이 없다")).toBeNull();
    expect(extractPromptBlock("````prompt\n\n````")).toBeNull();
    expect(extractPromptBlock("````prompt\n   \n````")).toBeNull();
    expect(extractPromptBlock("")).toBeNull();
    expect(extractPromptBlock(null)).toBeNull();
    expect(extractPromptBlock(undefined)).toBeNull();
  });

  it("들여쓴 펜스(목록 안)도 인식하고 본문 들여쓰기는 보존한다", () => {
    expect(extractPromptBlock("  ````prompt\n  들여쓴 본문\n    더 들여씀\n  ````")).toBe(
      "  들여쓴 본문\n    더 들여씀",
    );
  });

  it("info string에 꼬리말이 붙어도 prompt로 본다", () => {
    expect(extractPromptBlock("````prompt (최종)\n본문\n````")).toBe("본문");
  });

  it("info string에 백틱이 섞인 줄은 펜스가 아니다", () => {
    expect(extractPromptBlock("````prompt `x`\n본문\n````")).toBeNull();
  });

  it("병리적 입력에서도 즉시 끝난다(정규식 백트래킹 완화)", () => {
    const pathological = "`".repeat(3) + "a".repeat(20000) + " ";
    const t0 = Date.now();
    expect(extractPromptBlock(pathological)).toBeNull();
    expect(Date.now() - t0).toBeLessThan(500);
  });
});

describe("extractLatestPromptBlock — 턴 역방향 탐색", () => {
  it("최종본 뒤에 확인 턴이 더 붙어도 직전 최종본을 찾는다", () => {
    const answers = new Map<number, string>([
      [1, "질문부터 할게요."],
      [2, "````prompt\n최종본 A\n````"],
      [3, "이대로 적용하시겠어요?"],
    ]);
    expect(extractLatestPromptBlock(answers)).toBe("최종본 A");
  });

  it("여러 턴에 블록이 있으면 가장 큰 턴 번호 쪽", () => {
    const answers: [number, string][] = [
      [2, "````prompt\n구버전\n````"],
      [5, "````prompt\n신버전\n````"],
      [3, "````prompt\n중간\n````"],
    ];
    expect(extractLatestPromptBlock(answers)).toBe("신버전");
  });

  it("어디에도 닫힌 블록이 없으면 null", () => {
    expect(extractLatestPromptBlock(new Map([[1, "설명뿐"]]))).toBeNull();
    expect(extractLatestPromptBlock(new Map())).toBeNull();
  });
});

describe("applyBlockReason — [적용] 게이트", () => {
  const ok = {
    block: "본문",
    targetUuid: "u-main",
    targetBlocked: false,
    slotBusy: false,
    pending: false,
  };

  it("모든 조건이 맞으면 막지 않는다", () => {
    expect(applyBlockReason(ok)).toBeNull();
  });

  it("대상 세션이 blocked면 거부한다 (페이스트가 키 입력으로 소비되는 경로 차단)", () => {
    const reason = applyBlockReason({ ...ok, targetBlocked: true });
    expect(reason).toContain("입력을 기다리는 상태");
    expect(reason).toContain("키 입력");
  });

  it("최종본 없음 · 대상 없음 · 슬롯 점유 · 이미 대기 중을 각각 구분해 안내한다", () => {
    expect(applyBlockReason({ ...ok, block: null })).toContain("최종본이 없습니다");
    expect(applyBlockReason({ ...ok, targetUuid: null })).toContain("찾을 수 없습니다");
    expect(applyBlockReason({ ...ok, slotBusy: true })).toContain("아직 처리되지 않았습니다");
    expect(applyBlockReason({ ...ok, pending: true })).toContain("기다리는 중");
  });

  it("우선순위: 대기 중 > 최종본 없음 > 대상 없음 > blocked > 슬롯 점유", () => {
    expect(applyBlockReason({ ...ok, pending: true, block: null })).toContain("기다리는 중");
    expect(applyBlockReason({ ...ok, block: null, targetBlocked: true })).toContain(
      "최종본이 없습니다",
    );
    expect(applyBlockReason({ ...ok, targetBlocked: true, slotBusy: true })).toContain(
      "입력을 기다리는 상태",
    );
  });
});

describe("bracketedPaste — 제출 금지 불변식", () => {
  const ESC = "\x1b";

  it("본문을 페이스트 시퀀스로 감싸고 **CR을 절대 붙이지 않는다**", () => {
    const out = bracketedPaste("첫 줄\n둘째 줄");
    expect(out).toBe(`${ESC}[200~첫 줄\n둘째 줄${ESC}[201~`);
    // 실측(2026-08-05): claude TUI는 `\r`만 제출로 읽는다 — 한 글자도 있으면 안 된다.
    expect(out).not.toContain("\r");
    expect(out.endsWith("~")).toBe(true);
  });

  it("본문의 CRLF/CR는 LF로 정규화한다", () => {
    expect(bracketedPaste("a\r\nb\rc")).toBe(`${ESC}[200~a\nb\nc${ESC}[201~`);
  });

  it("본문에 숨어 있는 페이스트 시퀀스는 보이는 글자가 된다(붙여넣기 조기 종료 방지)", () => {
    const evil = `앞${ESC}[201~ 뒤${ESC}[200~`;
    const out = bracketedPaste(evil);
    expect(out).toBe(`${ESC}[200~앞␛[201~ 뒤␛[200~${ESC}[201~`);
    expect(out.split(`${ESC}[201~`)).toHaveLength(2);
  });

  it("빈 본문도 시퀀스 형태는 지킨다", () => {
    expect(bracketedPaste("")).toBe(`${ESC}[200~${ESC}[201~`);
  });
});

describe("refineSeedPrompt — 기계 추출 규약", () => {
  it("추출기가 읽는 펜스(4중)를 시드가 그대로 명시한다 — 계약이 한 상수로 묶인다", () => {
    expect(refineSeedPrompt()).toContain(`${PROMPT_FENCE}prompt`);
    expect(PROMPT_FENCE).toBe("````");
  });

  it("한 줄이다 — 실측상 여러 줄 버퍼는 CR로 제출되지 않으므로 시드는 접혀 있어야 한다", () => {
    expect(refineSeedPrompt()).not.toContain("\n");
  });

  it("시드 자체가 추출 대상이 되지 않는다(정리 세션 첫 답변 전 [적용] 오작동 방지)", () => {
    expect(extractPromptBlock(refineSeedPrompt())).toBeNull();
  });
});

describe("injectDeliveryDecision — 미배달과 소비를 가르는 규칙", () => {
  const base = {
    request: { id: "r1", uuid: "u-main" },
    myUuid: "u-main",
    isDriver: true,
    sessionOpen: true,
    blocked: false,
    handledId: null,
  };

  it("조건이 다 맞으면 쓴다", () => {
    expect(injectDeliveryDecision(base)).toBe("write");
  });

  it("남의 세션 요청·요청 없음·내 uuid 미확정은 무시", () => {
    expect(injectDeliveryDecision({ ...base, request: null })).toBe("ignore");
    expect(injectDeliveryDecision({ ...base, myUuid: null })).toBe("ignore");
    expect(injectDeliveryDecision({ ...base, request: { id: "r1", uuid: "other" } })).toBe(
      "ignore",
    );
  });

  it("이미 착수한 요청은 무시 (리마운트·deps 재평가로 두 번 쓰지 않는다)", () => {
    expect(injectDeliveryDecision({ ...base, handledId: "r1" })).toBe("ignore");
    // 다른 id면 새 요청이니 쓴다.
    expect(injectDeliveryDecision({ ...base, handledId: "r0" })).toBe("write");
  });

  it("미러·세션 미오픈은 **defer** — 요청을 소비하지 않는다", () => {
    expect(injectDeliveryDecision({ ...base, isDriver: false })).toBe("defer");
    expect(injectDeliveryDecision({ ...base, sessionOpen: false })).toBe("defer");
  });

  it("blocked면 쓰기 직전이라도 **defer** — 페이스트가 키 입력으로 소비되는 것을 막는다", () => {
    expect(injectDeliveryDecision({ ...base, blocked: true })).toBe("defer");
    // 해소되면 (호출부의 deps가 다시 물어) 바로 쓴다.
    expect(injectDeliveryDecision({ ...base, blocked: false })).toBe("write");
  });

  it("defer는 착수 여부보다 우선한다 — 보류 중인 요청이 '처리됨'으로 굳지 않는다", () => {
    expect(injectDeliveryDecision({ ...base, blocked: true, handledId: "r1" })).toBe("defer");
  });
});

describe("resolveApplyAck — 내 요청 id의 결과만 신뢰", () => {
  it("id가 맞고 ok면 배달 확인", () => {
    expect(resolveApplyAck("r1", [{ id: "r1", ok: true }])).toEqual({ kind: "delivered" });
  });

  it("id가 맞고 실패면 사유와 함께 실패 (정리 세션 보존)", () => {
    expect(resolveApplyAck("r1", [{ id: "r1", ok: false, reason: "권한 없음" }])).toEqual({
      kind: "failed",
      reason: "권한 없음",
    });
    expect(resolveApplyAck("r1", [{ id: "r1", ok: false }])).toEqual({
      kind: "failed",
      reason: "알 수 없는 이유",
    });
  });

  it("남의 id·결과 없음·대기 id 없음은 계속 대기", () => {
    expect(resolveApplyAck("r1", [{ id: "r2", ok: true }])).toEqual({ kind: "wait" });
    expect(resolveApplyAck("r1", [])).toEqual({ kind: "wait" });
    expect(resolveApplyAck(null, [{ id: "r1", ok: true }])).toEqual({ kind: "wait" });
  });

  it("남의 성공 결과를 내 성공으로 오인하지 않는다 (슬롯 추론 회귀 방지)", () => {
    expect(resolveApplyAck("mine", [{ id: "dev-seed", ok: true }]).kind).toBe("wait");
  });

  it("무소식은 영원히 wait — 자동 조치(타임아웃·재시도)가 없다는 계약", () => {
    // at-least-once + 수동 재시도로 재슬라이스한 결과다: 배달 보장을 코드로
    // 흉내내는 대신 사용자가 [다시 적용]을 누른다. 중복 배달은 자동 제출이 없는
    // "입력창 채우기"라 무해하다(보이면 지우면 된다).
    expect(resolveApplyAck("mine", []).kind).toBe("wait");
  });

  it("수동 재시도는 새 id — 이전 시도의 ack가 새 대기를 끝내지 않는다", () => {
    const acks = [{ id: "try-1", ok: false, reason: "권한 없음" }];
    // 사용자가 [다시 적용]을 누르면 새 요청 id가 발급된다.
    expect(resolveApplyAck("try-2", acks).kind).toBe("wait");
    // 그 뒤 새 id의 결과가 오면 그때 끝난다.
    expect(resolveApplyAck("try-2", [...acks, { id: "try-2", ok: true }])).toEqual({
      kind: "delivered",
    });
  });

  it("다른 주입의 결과가 섞여 있어도 내 것을 찾아낸다 (단일 슬롯 덮임 회귀 방지)", () => {
    const acks = [
      { id: "dev-seed", ok: true },
      { id: "mine", ok: false, reason: "권한 없음" },
      { id: "other", ok: true },
    ];
    expect(resolveApplyAck("mine", acks)).toEqual({ kind: "failed", reason: "권한 없음" });
    expect(resolveApplyAck("dev-seed", acks)).toEqual({ kind: "delivered" });
  });
});

// ---- 3뷰 스와톱: 숨기는 방법이 계약이다 ------------------------------------

describe("refineViewStyle — 숨김은 display:none만", () => {
  it("보이는 뷰는 폭을 다 쓰고, 나머지는 display:none이다", () => {
    expect(refineViewStyle("memo", "memo")).toEqual({ flex: "1 1 0" });
    expect(refineViewStyle("memo", "term")).toEqual({ display: "none" });
    expect(refineViewStyle("timeline", "timeline")).toEqual({ flex: "1 1 0" });
  });

  it("**크기로 숨기지 않는다** — 0px 높이는 PTY를 2×1로 실제 축소시킨다", () => {
    // 숨김 스타일에 height/flex 같은 크기 속성이 섞이는 순간 xterm FitAddon이
    // computed height "0px"를 읽어 cols=2,rows=1을 계산하고 claude_resize가
    // 그대로 나간다(claude TUI 파괴). 숨김은 오직 display:none이어야 한다.
    for (const self of ["memo", "timeline", "term"] as const) {
      const hidden = refineViewStyle(self === "memo" ? "term" : "memo", self);
      expect(Object.keys(hidden)).toEqual(["display"]);
      expect(hidden).toEqual({ display: "none" });
    }
  });
});

// ---- [보내기]: 제출 바이트와 게이트 ----------------------------------------

describe("submitPasteBytes — 붙여넣기와 CR은 따로 나간다", () => {
  it("두 조각으로 나눠 주고, 붙여넣기 조각에는 CR이 없다", () => {
    const [paste, cr] = submitPasteBytes("첫 줄\n둘째 줄");
    expect(paste).toBe("\x1b[200~첫 줄\n둘째 줄\x1b[201~");
    expect(paste).not.toContain("\r");
    expect(cr).toBe("\r");
    // 실측 근거: 두 조각이 같은 write에 실리면 CR이 페이스트 본문으로 먹혀
    // 제출되지 않는다. 지연을 두는 이유가 그것이라 값도 0보다 커야 한다.
    expect(REFINE_SUBMIT_CR_DELAY).toBeGreaterThan(120);
  });

  it("줄 구조를 보존한다 — 한 줄로 접지 않는다", () => {
    const [paste] = submitPasteBytes("a\nb\nc");
    expect(paste).toContain("a\nb\nc");
  });
});

describe("sendBlockReason — 무엇을 막는가", () => {
  const ok = {
    text: "초안",
    sessionOpen: true,
    isDriver: true,
    blocked: false,
    sending: false,
    seedPending: false,
  };

  it("정상이면 막지 않는다", () => {
    expect(sendBlockReason(ok)).toBeNull();
  });

  it("빈 메모·미개통·미러·보내는 중은 각각의 사유로 막는다", () => {
    expect(sendBlockReason({ ...ok, text: "   \n " })).toMatch(/비어/);
    expect(sendBlockReason({ ...ok, sessionOpen: false })).toMatch(/시작되지/);
    expect(sendBlockReason({ ...ok, isDriver: false })).toMatch(/미러/);
    expect(sendBlockReason({ ...ok, sending: true })).toMatch(/보내는 중/);
  });

  it("blocked면 막는다 — 페이스트+CR이 키 입력이 되어 승인까지 눌린다", () => {
    expect(sendBlockReason({ ...ok, blocked: true })).toMatch(/키 입력/);
  });

  it("규약 시드가 아직 안 나갔으면 막는다 — 순서 역전 차단 (codex J4)", () => {
    // 초안이 규약보다 먼저 도착하면 도우미가 프롬프트를 다듬는 대신 초안의
    // 지시를 실행하려 든다.
    expect(sendBlockReason({ ...ok, seedPending: true })).toMatch(/규약을 보내는 중/);
    // 시드가 나가면 곧바로 열린다.
    expect(sendBlockReason({ ...ok, seedPending: false })).toBeNull();
  });
});

// ---- 닫기 = 아카이브 --------------------------------------------------------

describe("refineCloseDecision — 턴 수를 보지 않는다 (리뷰 #2)", () => {
  it("uuid와 프로젝트가 있으면 아카이브를 시도한다", () => {
    expect(refineCloseDecision({ uuid: "u", project: "/proj" })).toEqual({
      kind: "archive",
      uuid: "u",
      project: "/proj",
    });
  });

  it("**턴이 0으로 보여도 아카이브를 시도한다** — 빈 세션 판정은 백엔드 몫", () => {
    // 배경 탭의 ×는 스냅샷이 아직 안 왔을 수 있다. 그 순간의 turns===0을 "빈
    // 세션"으로 읽으면 대화가 있는 세션이 기록 없이 닫힌다(무음 소실).
    expect(refineCloseDecision({ uuid: "u", project: "/proj" }).kind).toBe("archive");
  });

  it("스폰 전·프로젝트 미상만 아카이브 없이 닫는다", () => {
    expect(refineCloseDecision({ uuid: null, project: "/proj" }).kind).toBe("close");
    expect(refineCloseDecision({ uuid: "u", project: null }).kind).toBe("close");
  });
});

describe("refineCloseFailure — 실패했으면 닫지 않는다", () => {
  it("in_flight·전사 미존재·쓰기 실패는 패널을 남기고 재시도를 준다", () => {
    for (const msg of [
      "이 프로젝트는 이미 아카이브 진행 중입니다",
      "Session transcript not found",
      "Cannot write archive: 권한 없음",
      "아카이브 부분 실패: 메모 동봉 실패",
      "",
    ]) {
      expect(refineCloseFailure(msg, false)).toEqual({
        kind: "ask",
        retryable: true,
        reason: msg,
      });
    }
  });

  it("대화 없음 + 빈 메모 = 남길 것이 없다 — 그냥 닫는다", () => {
    expect(refineCloseFailure("아카이브할 대화가 없습니다", true)).toEqual({ kind: "close" });
  });

  it("대화 없음 + 메모 있음 = 조용히 닫지 않는다 (초안 무단 폐기 금지)", () => {
    const v = refineCloseFailure("아카이브할 대화가 없습니다", false);
    expect(v.kind).toBe("ask");
    // 재시도해도 결과가 같으므로 [다시 닫기]는 주지 않는다 — [그래도 닫기]만.
    expect(v).toMatchObject({ retryable: false });
    if (v.kind === "ask") expect(v.reason).toMatch(/메모는 정리 스크래치/);
  });
});

describe("refineExitAction — 종료 경로 정책표 (리뷰 #1)", () => {
  it("사용자가 이 작업을 끝낸 세 경로는 아카이브한다", () => {
    // [적용] 성공이 여기 있는 것이 이 표의 요점이다 — 기능이 **성공**했을 때
    // 기록이 남지 않던 것이 실결함이었다.
    expect(refineExitAction("tab-close")).toBe("archive");
    expect(refineExitAction("apply-delivered")).toBe("archive");
    expect(refineExitAction("source-removed")).toBe("archive");
  });

  it("사용자가 끝낸 것이 아닌 세 경로는 그냥 놓아준다", () => {
    // 복원 뒷정리를 아카이브하면 프로젝트 탭 왕복마다 기록이 쌓인다(초안은
    // 파일로 남으므로 잃는 것이 없다). 모델 재시작은 대화 파기에 이미 합의했다.
    expect(refineExitAction("source-missing-at-mount")).toBe("detach");
    expect(refineExitAction("layout-restore")).toBe("detach");
    expect(refineExitAction("model-restart")).toBe("detach");
  });
});

describe("제출 확인 · 키 라우팅 (리뷰 #7·#8)", () => {
  it("확인 시점은 CR을 보낸 뒤여야 한다", () => {
    // 확인이 CR보다 먼저 돌면 언제나 "제출 못 함"으로 오보한다.
    expect(REFINE_SUBMIT_CONFIRM_MS).toBeGreaterThan(REFINE_SUBMIT_CR_DELAY);
  });

  it("에디터 안의 Ctrl+←/→는 패널 이동이 아니다 — 단어 이동을 뺏지 않는다", () => {
    expect(shouldNavPanes({ inEditor: true, isRefine: true, view: "memo" })).toBe(false);
    // 정리 세션이 아닌 곳(프로젝트 메모 패널)의 에디터도 마찬가지.
    expect(shouldNavPanes({ inEditor: true, isRefine: false, view: "term" })).toBe(false);
    // 메모 뷰면 포커스가 에디터 밖(헤더)이어도 옮겨 갈 pane이 없다.
    expect(shouldNavPanes({ inEditor: false, isRefine: true, view: "memo" })).toBe(false);
  });

  it("터미널·타임라인 뷰와 일반 세션에서는 그대로 패널 이동이다", () => {
    expect(shouldNavPanes({ inEditor: false, isRefine: true, view: "term" })).toBe(true);
    expect(shouldNavPanes({ inEditor: false, isRefine: true, view: "timeline" })).toBe(true);
    expect(shouldNavPanes({ inEditor: false, isRefine: false, view: "memo" })).toBe(true);
  });
});

describe("refineMemoStoreKey — 초안은 세션이 아니라 정리 작업에 딸린다 (리뷰 #9)", () => {
  it("소스 패널 id로 키를 만든다 — 모델 재시작을 가로질러 같다", () => {
    const before = refineMemoStoreKey({ sourcePanelId: "claudeterm-1", sessionUuid: "u-old" });
    // 모델을 바꾸면 세션이 재스폰되어 uuid가 바뀌지만 소스 패널은 그대로다.
    const after = refineMemoStoreKey({ sourcePanelId: "claudeterm-1", sessionUuid: "u-new" });
    expect(before).toBe(after);
    expect(before).toBe(refinePanelId("claudeterm-1"));
  });

  it("소스 탭이 다르면 초안도 다르다", () => {
    expect(refineMemoStoreKey({ sourcePanelId: "a" })).not.toBe(
      refineMemoStoreKey({ sourcePanelId: "b" }),
    );
  });

  it("소스 패널 id가 없으면 세션 uuid로 떨어진다 (초안을 못 쓰게 하느니)", () => {
    expect(refineMemoStoreKey({ sessionUuid: "u-1" })).toBe("u-1");
    expect(refineMemoStoreKey({ loadSessionId: "u-2" })).toBe("u-2");
    expect(refineMemoStoreKey({ sourcePanelId: "   ", loadSessionId: "u-2" })).toBe("u-2");
  });

  it("아무것도 없으면 null — 저장할 곳이 없다", () => {
    expect(refineMemoStoreKey({})).toBeNull();
    expect(refineMemoStoreKey(null)).toBeNull();
  });
});

// ---- 종료 중 초안 잠금 (감사 I1) -------------------------------------------

describe("refineClosePhase / refineMemoLocked — 되돌릴 수 없는 구간만 잠근다", () => {
  it("아카이브가 도는 동안 초안이 잠긴다", () => {
    const phase = refineClosePhase({ closing: true, blocked: false });
    expect(phase).toBe("archiving");
    // 그 창에서 친 글자는 갈 곳이 없다 — 동봉 본문은 이미 결정됐고, 성공하면
    // 스크래치 초안 파일이 지워진다(무음 소실).
    expect(refineMemoLocked(phase)).toBe(true);
  });

  it("실패해서 패널이 남으면(keep) 곧바로 풀린다 — 초안은 여전히 사용자 것", () => {
    const phase = refineClosePhase({ closing: false, blocked: true });
    expect(phase).toBe("blocked");
    expect(refineMemoLocked(phase)).toBe(false);
  });

  it("평상시엔 잠기지 않는다", () => {
    expect(refineMemoLocked(refineClosePhase({ closing: false, blocked: false }))).toBe(false);
  });

  it("사유 배너를 띄운 채 [다시 닫기]를 누르면 다시 잠긴다", () => {
    // 재시도는 blocked 상태에서 시작되므로 closing이 이겨야 한다.
    expect(refineClosePhase({ closing: true, blocked: true })).toBe("archiving");
    expect(refineMemoLocked(refineClosePhase({ closing: true, blocked: true }))).toBe(true);
  });
});

// ---- 제출 확인 기준선 (감사 I2) --------------------------------------------

describe("makeSubmitProbe — 내가 보낸 그 본문이 새 턴으로 나타났는가", () => {
  const TEXT = "이 커밋을 함께 코드리뷰하자. 커밋 abc1234 를 봐줘";

  it("보내기 전에 잡으면 그 뒤에 생긴 내 턴을 제출로 읽는다", () => {
    const turns = new Map<number, string>([[1, "이전 질문"]]);
    const probe = makeSubmitProbe(() => turns, TEXT);
    probe.capture(); // ← 바이트를 쓰기 전
    turns.set(2, TEXT);
    expect(probe.observed()).toBe(true);
  });

  it("**남의 턴이 늘어난 것은 내 제출이 아니다** (codex J3)", () => {
    // 일반 세션에서는 사용자가 직접 타이핑한 턴이 그 사이에 들어올 수 있다.
    // 개수만 세면 제출되지 않은 요청이 "확인됨"으로 읽힌다.
    const turns = new Map<number, string>([[1, "이전 질문"]]);
    const probe = makeSubmitProbe(() => turns, TEXT);
    probe.capture();
    turns.set(2, "사용자가 직접 친 다른 질문");
    expect(probe.observed()).toBe(false);
  });

  it("기준선에 이미 있던 턴은 — 본문이 같아도 — 내 것이 아니다", () => {
    // 같은 요청을 연달아 보내는 경우: 앞선 턴이 새 제출을 확인해 주면 안 된다.
    const turns = new Map<number, string>([[1, TEXT]]);
    const probe = makeSubmitProbe(() => turns, TEXT);
    probe.capture();
    expect(probe.observed()).toBe(false);
    turns.set(2, TEXT); // 이번 제출이 도착
    expect(probe.observed()).toBe(true);
  });

  it("**보낸 뒤에 잡으면** 아주 빠른 턴을 놓쳐 성공을 실패로 오보한다", () => {
    const turns = new Map<number, string>([[1, "이전 질문"]]);
    turns.set(2, TEXT); // 제출이 즉시 반영됐다
    const late = makeSubmitProbe(() => turns, TEXT);
    late.capture(); // ← 늦게 잡은 기준선
    expect(late.observed()).toBe(false);
  });

  it("공백 차이는 무시한다 (전사와 우리 문자열의 줄바꿈 처리가 갈릴 수 있다)", () => {
    const turns = new Map<number, string>();
    const probe = makeSubmitProbe(() => turns, "첫 줄\n둘째 줄\n셋째 줄이 꽤 길게 이어진다 여기까지");
    probe.capture();
    turns.set(1, "첫 줄 둘째 줄 셋째 줄이 꽤 길게 이어진다 여기까지");
    expect(probe.observed()).toBe(true);
  });

  it("증가가 없으면 미관측이다", () => {
    const turns = new Map<number, string>();
    const probe = makeSubmitProbe(() => turns, TEXT);
    probe.capture();
    expect(probe.observed()).toBe(false);
  });

  it("기준선을 잡지 않았으면 판정하지 않는다 — 모르는 것을 실패로 보고하지 않는다", () => {
    expect(makeSubmitProbe(() => new Map(), TEXT).observed()).toBe(true);
  });

  // ---- 턴 클레임 (codex K1) ----

  it("같은 문안 2연속 제출: 턴이 2개면 각각 자기 턴으로 확인된다", () => {
    const turns = new Map<number, string>();
    const claims = makeTurnClaims();
    const a = makeSubmitProbe(() => turns, TEXT, { claims });
    a.capture();
    const b = makeSubmitProbe(() => turns, TEXT, { claims });
    b.capture();
    turns.set(1, TEXT);
    turns.set(2, TEXT);
    expect(a.observed()).toBe(true);
    expect(b.observed()).toBe(true);
  });

  it("**턴이 1개뿐이면 두 번째는 미확인이다** — 하나가 둘을 만족시키면 안 된다", () => {
    const turns = new Map<number, string>();
    const claims = makeTurnClaims();
    const a = makeSubmitProbe(() => turns, TEXT, { claims });
    a.capture();
    const b = makeSubmitProbe(() => turns, TEXT, { claims });
    b.capture();
    turns.set(1, TEXT); // 하나만 도착했다 = 하나는 안 들어갔다
    expect(a.observed()).toBe(true);
    expect(b.observed()).toBe(false); // 안내가 떠야 한다
    // 뒤늦게 두 번째가 도착하면 그때 확인된다.
    turns.set(2, TEXT);
    expect(b.observed()).toBe(true);
  });

  it("앞 40자만 같은 다른 문안끼리도 턴을 나눠 갖는다", () => {
    // 앞 40자(정규화 후)가 **정확히 같아야** 이 테스트가 클레임을 시험한다 —
    // 짧으면 needle이 서로 달라져서 클레임과 무관하게 통과한다(자체 점검에서 발견).
    const head = "아주 긴 공통 머리말이 사십 자를 확실히 넘도록 길게 이어지는 문장입니다 그리고 여기서 갈린다";
    const turns = new Map<number, string>();
    const claims = makeTurnClaims();
    const a = makeSubmitProbe(() => turns, `${head} 첫째`, { claims });
    a.capture();
    const b = makeSubmitProbe(() => turns, `${head} 둘째`, { claims });
    b.capture();
    turns.set(1, `${head} 첫째`);
    expect(a.observed()).toBe(true);
    expect(b.observed()).toBe(false);
  });

  it("확인은 멱등이다 — 다시 물어도 남의 턴을 더 집지 않는다", () => {
    const turns = new Map<number, string>();
    const claims = makeTurnClaims();
    const a = makeSubmitProbe(() => turns, TEXT, { claims });
    a.capture();
    turns.set(1, TEXT);
    expect(a.observed()).toBe(true);
    expect(a.observed()).toBe(true);
    expect(claims.size).toBe(1); // 두 번 물었다고 두 턴을 먹지 않는다
  });

  // ---- 비교 정규화 (codex K2) ----

  it("붙여넣기가 지우는 제어열이 앞부분에 있어도 오경고가 없다", () => {
    // 전송되는 것은 정리된 본문이다. probe가 원문과 대조하면 어긋나서, 제출에
    // 성공하고도 "확인 못 함"이 뜬다.
    const raw = "\x1b[201~붙여넣기 탈출을 흉내 낸 머리말과 그 뒤의 본문 내용";
    const turns = new Map<number, string>();
    const probe = makeSubmitProbe(() => turns, raw, { source: "user" });
    probe.capture();
    // 전사에는 정리된 본문이 남는다 = submitBody가 만드는 그것.
    turns.set(1, submitBody(raw, "user"));
    expect(probe.observed()).toBe(true);
  });

  it("submitBody는 실제로 보내는 알맹이와 같다", () => {
    const raw = "첫 줄\r\n둘째 줄\x1b[200~";
    // user 경로: 붙여넣기 껍데기 안에 들어가는 본문과 일치해야 한다.
    expect(submitBytes(raw, "user")[0]).toBe(bracketedPaste(submitBody(raw, "user")));
    // app 단일행: CR 앞의 본문과 일치.
    expect(submitBytes("한 줄", "app")[0]).toBe(`${submitBody("한 줄", "app")}\r`);
  });
});

// ---- 시드 제출 바이트 (후속 A: injectSeed LF 실결함) -----------------------

describe("submitBytes — 본문 모양이 바이트를 정한다", () => {
  it("사용자 본문은 **길이와 무관하게** 붙여넣기로 감싼다 (codex J1)", () => {
    // 한 줄짜리 메모라고 raw로 흘리면 그 안의 제어문자가 키 입력이 된다 —
    // 보호가 본문 길이에 따라 있다 없다 하면 안 된다.
    const one = submitBytes("한 줄 메모", "user");
    expect(one).toHaveLength(2);
    expect(one[0]).toBe(bracketedPaste("한 줄 메모"));
    expect(one[1]).toBe("\r");
    // 멀티라인도 같은 모양(정책이 길이에 의존하지 않는다).
    expect(submitBytes("a\nb", "user")).toEqual(submitPasteBytes("a\nb"));
    // 붙여넣기 종료 시퀀스를 본문에 넣어도 빠져나올 수 없다.
    expect(submitBytes("탈출\x1b[201~시도", "user")[0]).not.toContain("\x1b[201~탈출");
  });

  it("앱 시드는 단일행이면 CR 한 조각 — LF가 아니다", () => {
    // 예전 구현은 `text + "\n"`이었다. LF는 제출이 아니라 소프트 개행이라
    // 시드가 입력창에 앉아만 있고 대화가 시작되지 않았다.
    expect(submitBytes("이 파일 검토해줘")).toEqual(["이 파일 검토해줘\r"]);
    expect(submitBytes("한 줄")[0]).not.toContain("\n");
  });

  it("앱 시드 멀티라인은 붙여넣기 + CR 두 조각 — 순서대로 따로 써야 한다", () => {
    const body = "이 커밋 리뷰하자\n- a.rs\n- b.rs";
    expect(submitBytes(body)).toEqual(submitPasteBytes(body));
    const parts = submitBytes(body);
    expect(parts).toHaveLength(2);
    expect(parts[0]).not.toContain("\r"); // 붙여넣기 조각엔 CR이 없다
    expect(parts[1]).toBe("\r");
  });

  it("꼬리 개행은 떼고 판정한다 — 안 그러면 단일행이 멀티라인 버퍼가 된다", () => {
    // "한 줄\n"을 그대로 보내면 LF가 줄을 하나 더 만들고, 멀티라인 버퍼에서는
    // CR이 제출로 동작하지 않는다 = 조용한 미제출.
    expect(submitBytes("한 줄\n")).toEqual(["한 줄\r"]);
    expect(submitBytes("한 줄   \n\n")).toEqual(["한 줄\r"]);
    // 본문 **중간**의 개행은 그대로 멀티라인이다.
    expect(submitBytes("첫 줄\n둘째 줄\n")).toHaveLength(2);
  });

  it("시드 주입 폴백 지연은 실측 준비 임계(1.8s<t≤2.0s)보다 위다", () => {
    // 1800ms는 임계 바로 아래라 시드가 통째로 사라졌다(실측 재현). 감지가
    // 깨져 폴백만 남아도 이 값은 그 임계 위여야 한다.
    expect(SEED_READY_DELAY).toBeGreaterThan(2000);
  });
});

// ---- 준비 신호 vs 폴백: 먼저 오는 쪽이 한 번만 -----------------------------

// ---- 못 쏜 시드의 마운트 간 인계 (codex N3) --------------------------------

describe("pendingSeed 보관함", () => {
  const U = "sess-1";
  const SEED = "이 커밋 리뷰하자";
  // 모듈 상태라 케이스마다 정리한다.
  const reset = () => {
    clearPendingSeed(U);
    clearPendingSeed("sess-2");
  };

  it("맡긴 시드를 다음 마운트가 가져간다", () => {
    reset();
    stashPendingSeed(U, SEED);
    expect(takePendingSeed(U)).toBe(SEED);
  });

  it("읽기가 곧 소비 — 두 번째 마운트가 같은 시드를 또 쏘지 않는다", () => {
    reset();
    stashPendingSeed(U, SEED);
    expect(takePendingSeed(U)).toBe(SEED);
    expect(takePendingSeed(U)).toBeNull();
  });

  it("이어받은 마운트가 또 보류하면 다시 맡길 수 있다 (탭 왕복 반복)", () => {
    reset();
    stashPendingSeed(U, SEED);
    const first = takePendingSeed(U);
    stashPendingSeed(U, first!); // 언마운트 — 아직 못 쐈다
    expect(takePendingSeed(U)).toBe(SEED);
  });

  it("세션마다 따로 — 남의 시드를 가져오지 않는다", () => {
    reset();
    stashPendingSeed(U, SEED);
    expect(takePendingSeed("sess-2")).toBeNull();
    expect(takePendingSeed(U)).toBe(SEED);
  });

  it("맡긴 적 없으면 null (일반적인 마운트는 아무 영향 없다)", () => {
    reset();
    expect(takePendingSeed(U)).toBeNull();
  });

  it("clear = 주입 성공·세션 종료 뒤엔 이어받을 것이 없다", () => {
    reset();
    stashPendingSeed(U, SEED);
    clearPendingSeed(U);
    expect(takePendingSeed(U)).toBeNull();
  });

  it("uuid가 없으면 조용히 무시 — 열리지 않은 세션에 맡길 곳은 없다", () => {
    expect(() => stashPendingSeed(null, SEED)).not.toThrow();
    expect(takePendingSeed(null)).toBeNull();
    expect(takePendingSeed(undefined)).toBeNull();
    expect(() => clearPendingSeed(undefined)).not.toThrow();
  });
});

// ---- 발사 직전 blocked 게이트 (권한·trust 대화) ---------------------------

describe("makeSeedGate", () => {
  /** 스토어 구독 흉내 — 리스너 목록 + 수동 통지. */
  const makeBus = () => {
    const listeners = new Set<() => void>();
    return {
      subscribe: (fn: () => void) => {
        listeners.add(fn);
        return () => listeners.delete(fn);
      },
      notify: () => [...listeners].forEach((fn) => fn()),
      get count() {
        return listeners.size;
      },
    };
  };
  const setup = (blockedAtFire: boolean) => {
    const bus = makeBus();
    const inject = vi.fn();
    const onHold = vi.fn();
    let blocked = blockedAtFire;
    let t = 1000;
    const gate = makeSeedGate({
      blocked: () => blocked,
      inject,
      subscribe: bus.subscribe,
      onHold,
      now: () => t,
    });
    return {
      gate,
      bus,
      inject,
      onHold,
      setBlocked: (v: boolean) => (blocked = v),
      tick: (ms: number) => (t += ms),
    };
  };
  const INFO = { path: "ready", elapsedMs: 2203 } as const;

  it("안 막혀 있으면 즉시 주입 — 구독도 남기지 않는다", () => {
    const s = setup(false);
    s.gate.fire(INFO);
    expect(s.inject).toHaveBeenCalledWith(INFO);
    expect(s.onHold).not.toHaveBeenCalled();
    expect(s.bus.count).toBe(0);
  });

  it("blocked면 **주입하지 않고** 보류한다", () => {
    const s = setup(true);
    s.gate.fire(INFO);
    expect(s.inject).not.toHaveBeenCalled();
    expect(s.onHold).toHaveBeenCalledTimes(1);
    expect(s.bus.count).toBe(1); // 해소를 기다린다
  });

  it("보류 중 상태가 안 풀리면 통지가 와도 그대로 보류", () => {
    const s = setup(true);
    s.gate.fire(INFO);
    s.bus.notify();
    s.bus.notify();
    expect(s.inject).not.toHaveBeenCalled();
    expect(s.bus.count).toBe(1);
  });

  it("해소되면 자동 발사 — 보류 시간(heldMs)을 달고, 구독은 스스로 푼다", () => {
    const s = setup(true);
    s.gate.fire(INFO);
    s.tick(4500);
    s.setBlocked(false);
    s.bus.notify();
    expect(s.inject).toHaveBeenCalledTimes(1);
    expect(s.inject).toHaveBeenCalledWith(INFO, 4500);
    expect(s.bus.count).toBe(0); // 영구 구독 아님
  });

  it("해소 후 통지가 더 와도 두 번 주입하지 않는다", () => {
    const s = setup(true);
    s.gate.fire(INFO);
    s.setBlocked(false);
    s.bus.notify();
    s.bus.notify();
    s.bus.notify();
    expect(s.inject).toHaveBeenCalledTimes(1);
  });

  it("cancel = 보류를 접고 영영 주입하지 않는다 (언마운트)", () => {
    const s = setup(true);
    s.gate.fire(INFO);
    s.gate.cancel();
    expect(s.bus.count).toBe(0);
    s.setBlocked(false);
    s.bus.notify();
    expect(s.inject).not.toHaveBeenCalled();
    // 구독을 끊는 것만으로는 부족하다 — 래치가 닫혀야 한다. 안 그러면 취소된
    // 게이트가 재발사 하나에 죽은 세션으로 주입한다(구독 해제만 한 변이가
    // 이 줄 없이는 통과했다).
    s.gate.fire(INFO);
    expect(s.inject).not.toHaveBeenCalled();
  });

  it("취소 뒤에는 안 막혀 있어도 발사하지 않는다", () => {
    const s = setup(false);
    s.gate.cancel();
    s.gate.fire(INFO);
    expect(s.inject).not.toHaveBeenCalled();
  });

  it("보류 중 재발사는 무시 — 구독이 겹치지 않는다", () => {
    const s = setup(true);
    s.gate.fire(INFO);
    s.gate.fire(INFO);
    expect(s.bus.count).toBe(1);
    expect(s.onHold).toHaveBeenCalledTimes(1);
    s.setBlocked(false);
    s.bus.notify();
    expect(s.inject).toHaveBeenCalledTimes(1);
  });
});

// ---- [시드 재주입]의 순서 (codex O1) --------------------------------------

describe("reinjectSeedFlow", () => {
  it("소비 → 재스캔 → 판정 → 쓰기 순서로만 진행한다", async () => {
    const log: string[] = [];
    await reinjectSeedFlow({
      consumeAutoPath: () => log.push("consume"),
      rescan: () => log.push("rescan"),
      blocked: () => (log.push("blocked?"), false),
      write: async () => void log.push("write"),
      onBlocked: () => log.push("onBlocked"),
    });
    expect(log).toEqual(["consume", "rescan", "blocked?", "write"]);
  });

  it("막혀 있으면 쓰지 않는다 — 소비는 이미 끝난 뒤다", async () => {
    const log: string[] = [];
    await reinjectSeedFlow({
      consumeAutoPath: () => log.push("consume"),
      rescan: () => log.push("rescan"),
      blocked: () => true,
      write: async () => void log.push("write"),
      onBlocked: () => log.push("onBlocked"),
    });
    expect(log).toEqual(["consume", "rescan", "onBlocked"]);
  });

  /**
   * 실결함 재현 — 재스캔이 스토어를 쓰면 보류 중인 게이트의 구독이 **동기로**
   * 울린다. 진짜 {@link makeSeedGate}를 물려 두 순서를 나란히 돌린다.
   */
  describe("재스캔이 게이트 구독을 동기 실행할 때", () => {
    const wire = () => {
      const listeners = new Set<() => void>();
      let blocked = true;
      const autoInject = vi.fn();
      const gate = makeSeedGate({
        blocked: () => blocked,
        inject: autoInject,
        subscribe: (fn) => (listeners.add(fn), () => listeners.delete(fn)),
      });
      gate.fire({ path: "ready", elapsedMs: 2000 }); // 보류 진입
      const manualWrite = vi.fn(async () => {});
      // 재스캔 = "대화가 사라졌다"를 스토어에 쓰는 것 = 구독 동기 호출.
      const rescan = () => {
        blocked = false;
        [...listeners].forEach((fn) => fn());
      };
      return { gate, autoInject, manualWrite, rescan, isBlocked: () => blocked };
    };

    it("고친 순서(소비 선행) — 자동 주입 0회, 수동 쓰기 1회", async () => {
      const w = wire();
      await reinjectSeedFlow({
        consumeAutoPath: () => w.gate.cancel(),
        rescan: w.rescan,
        blocked: w.isBlocked,
        write: w.manualWrite,
        onBlocked: () => {},
      });
      expect(w.autoInject).not.toHaveBeenCalled();
      expect(w.manualWrite).toHaveBeenCalledTimes(1);
    });

    it("옛 순서(재스캔 선행)였다면 이중 제출 — 이 테스트가 지키는 것", () => {
      // 고친 순서의 반대를 손으로 밟아 위험이 실재함을 고정한다.
      const w = wire();
      w.rescan(); // 여기서 게이트가 이미 자동 주입해 버린다
      expect(w.autoInject).toHaveBeenCalledTimes(1);
      w.gate.cancel(); // 뒤늦은 소비는 아무것도 못 막는다
      void w.manualWrite();
      expect(w.manualWrite).toHaveBeenCalledTimes(1); // 합계 2번 나갔다
    });
  });
});

// ---- 종료된 세션의 시드는 맡기지 않는다 (codex O2) --------------------------

describe("seedToCarry", () => {
  it("살아 있는 세션 — 대기 시드를 그대로 맡긴다", () => {
    expect(seedToCarry("리뷰하자", false)).toBe("리뷰하자");
  });

  it("**종료된 세션 — 맡기지 않는다**", () => {
    // 종료 통지가 보관함을 비운 뒤 cleanup이 다시 맡기면 죽은 세션의 시드가
    // 부활해 영영 남는다(codex O2).
    expect(seedToCarry("리뷰하자", true)).toBeNull();
  });

  it("맡길 것이 없으면 어느 쪽이든 null", () => {
    expect(seedToCarry(null, false)).toBeNull();
    expect(seedToCarry(null, true)).toBeNull();
  });
});

// ---- 로깅: 경로 가시화 (버전 드리프트) ------------------------------------

describe("seedFireLog / seedHoldLog", () => {
  it("경로 2종이 문자열에서 구분된다", () => {
    expect(seedFireLog({ path: "ready", elapsedMs: 2203 })).toBe(
      "[seed] fired via ready-signal +2203ms",
    );
    expect(seedFireLog({ path: "fallback", elapsedMs: 3001 })).toBe(
      "[seed] fired via fallback +3001ms",
    );
  });

  it("보류를 거쳤으면 대기 시간이 붙는다", () => {
    expect(seedFireLog({ path: "ready", elapsedMs: 2203 }, 4500)).toContain("held 4500ms");
  });

  it("로그에 시드 본문이 들어갈 수 없다 — 인자가 경로·시간뿐", () => {
    // 계약을 문자열로 고정: 어떤 입력에도 본문이 실릴 자리가 없다.
    const line = seedFireLog({ path: "fallback", elapsedMs: 3000 });
    expect(line).not.toMatch(/[가-힣]/); // 본문(한글 시드)이 새면 여기서 걸린다
    expect(seedHoldLog().startsWith("[seed] held")).toBe(true);
  });
});

describe("makeSeedScheduler", () => {
  const setup = () => {
    vi.useFakeTimers();
    const fire = vi.fn();
    return { fire, s: makeSeedScheduler(fire) };
  };
  const teardown = () => vi.useRealTimers();

  it("신호가 없으면 폴백 시각에 정확히 한 번 — 그 전에는 안 쏜다", () => {
    const { fire, s } = setup();
    vi.advanceTimersByTime(SEED_READY_DELAY - 1);
    expect(fire).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(fire).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(10_000);
    expect(fire).toHaveBeenCalledTimes(1);
    s.cancel();
    teardown();
  });

  it("신호를 보면 신호 + 여유에 쏘고, 폴백은 다시 쏘지 않는다", () => {
    const { fire, s } = setup();
    vi.advanceTimersByTime(1000);
    s.signalReady();
    vi.advanceTimersByTime(SEED_READY_SETTLE - 1);
    expect(fire).not.toHaveBeenCalled(); // 여유를 다 채우기 전엔 안 쏜다
    vi.advanceTimersByTime(1);
    expect(fire).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(SEED_READY_DELAY); // 폴백 시각 통과
    expect(fire).toHaveBeenCalledTimes(1);
    teardown();
  });

  it("신호가 빨라도 폴백보다 이르게 쏘는 것이 이 기능의 전부다", () => {
    const { fire, s } = setup();
    s.signalReady();
    vi.advanceTimersByTime(SEED_READY_SETTLE);
    expect(fire).toHaveBeenCalledTimes(1);
    expect(SEED_READY_SETTLE).toBeLessThan(SEED_READY_DELAY);
    teardown();
  });

  it("신호가 폴백 직전이면 폴백이 이긴다 — 감지 전과 같은 시점(회귀 아님)", () => {
    const { fire, s } = setup();
    vi.advanceTimersByTime(SEED_READY_DELAY - 100);
    s.signalReady(); // 신호 + 300ms = 폴백 + 200ms
    vi.advanceTimersByTime(100);
    expect(fire).toHaveBeenCalledTimes(1); // 폴백 시각에 쐈다
    vi.advanceTimersByTime(1000);
    expect(fire).toHaveBeenCalledTimes(1); // 뒤늦은 여유 타이머는 무시
    teardown();
  });

  it("신호 반복은 첫 신호만 — 여유가 매번 다시 시작되지 않는다", () => {
    const { fire, s } = setup();
    s.signalReady();
    vi.advanceTimersByTime(SEED_READY_SETTLE - 50);
    s.signalReady();
    s.signalReady();
    vi.advanceTimersByTime(50);
    expect(fire).toHaveBeenCalledTimes(1);
    teardown();
  });

  it("cancel = 영영 안 쏜다 (언마운트 뒤 죽은 세션 쓰기 차단)", () => {
    const { fire, s } = setup();
    s.cancel();
    vi.advanceTimersByTime(10_000);
    expect(fire).not.toHaveBeenCalled();
    s.signalReady(); // 취소 뒤의 신호도 무효
    vi.advanceTimersByTime(10_000);
    expect(fire).not.toHaveBeenCalled();
    teardown();
  });

  it("경로 보고: 신호로 쐈으면 ready, 폴백으로 쐈으면 fallback", () => {
    const a = setup();
    a.s.signalReady();
    vi.advanceTimersByTime(SEED_READY_SETTLE);
    expect(a.fire.mock.calls[0][0].path).toBe("ready");
    a.s.cancel();
    teardown();

    const b = setup();
    vi.advanceTimersByTime(SEED_READY_DELAY);
    expect(b.fire.mock.calls[0][0].path).toBe("fallback");
    b.s.cancel();
    teardown();
  });

  it("신호가 폴백 직전이면 경로도 fallback — **이긴 타이머**가 경로다", () => {
    // 신호를 보긴 했지만 여유를 못 채우고 폴백이 이겼다. 로그가 ready라고
    // 하면 드리프트 판독이 거꾸로 된다(감지는 됐는데 시점은 예전 그대로).
    const { fire, s } = setup();
    vi.advanceTimersByTime(SEED_READY_DELAY - 100);
    s.signalReady();
    vi.advanceTimersByTime(100);
    expect(fire.mock.calls[0][0].path).toBe("fallback");
    teardown();
  });

  it("경과 ms를 함께 보고한다 (로그용)", () => {
    const { fire, s } = setup();
    vi.advanceTimersByTime(1000);
    s.signalReady();
    vi.advanceTimersByTime(SEED_READY_SETTLE);
    expect(fire.mock.calls[0][0].elapsedMs).toBe(1000 + SEED_READY_SETTLE);
    teardown();
  });

  it("신호를 받은 뒤 cancel — 여유 타이머도 함께 죽는다", () => {
    const { fire, s } = setup();
    s.signalReady();
    vi.advanceTimersByTime(SEED_READY_SETTLE - 1);
    s.cancel();
    vi.advanceTimersByTime(10_000);
    expect(fire).not.toHaveBeenCalled();
    teardown();
  });
});

// ---- 회귀 방지: "채우기만" 계약은 건드리지 않았다 --------------------------

describe("[적용] 채우기 경로 무접촉 (회귀 고정)", () => {
  it("bracketedPaste는 여전히 CR을 만들지 않는다", () => {
    // 제출 경로를 고치면서 채우기 경로에 CR이 새면, 사용자가 누른 적 없는
    // 프롬프트가 원본 세션에서 실행된다.
    const filled = bracketedPaste("첫 줄\n둘째 줄\n");
    expect(filled).not.toContain("\r");
    expect(filled.endsWith("\x1b[201~")).toBe(true);
  });

  it("submitBytes와 bracketedPaste는 다른 것을 만든다", () => {
    const body = "a\nb";
    expect(bracketedPaste(body)).not.toContain("\r");
    expect(submitBytes(body).join("")).toContain("\r");
  });
});

// ---- 주입 슬롯의 요청 → PTY 에 쓰일 것 (ClaudeTermPanel 소비 effect 의 분기) ----

describe("injectWrite — 요청의 mode 가 쓰일 바이트를 정한다", () => {
  const ESC = "\x1b";
  const req = (text: string, mode?: "fill" | "submit") => ({ id: "r", uuid: "u", text, ...(mode ? { mode } : {}) });

  it('mode "fill" 은 한 번의 붙여넣기 바이트 — CR 이 없고 종료 표식으로 끝난다', () => {
    const w = injectWrite(req("첫 줄\n둘째 줄\n", "fill"));
    expect(w).toEqual({ kind: "fill", bytes: `${ESC}[200~첫 줄\n둘째 줄\n${ESC}[201~` });
    if (w.kind !== "fill") throw new Error("not fill");
    expect(w.bytes.includes("\r")).toBe(false);
    expect(w.bytes.endsWith(`${ESC}[201~`)).toBe(true);
    // 본문의 CR/CRLF 도 개행으로 바뀐다(제출 키가 되지 않는다).
    const cr = injectWrite(req("a\rb\r\n", "fill"));
    expect(cr.kind === "fill" && cr.bytes.includes("\r")).toBe(false);
  });

  it("mode 가 없거나 submit 이면 꺼내기 전과 같다 — 원문 그대로 제출 경로(submitSeed)로 가고, 그 바이트는 submitBytes(text, \"app\")", () => {
    // 꺼내기 전: `req.mode === "fill" ? fillInput(req.text) : submitSeed(req.text)` — fill 이 아니면 전부 submitSeed(req.text).
    for (const text of [fileReviewSeed("src/a.ts"), commitReviewSeed("abc1234", ["- a.rs (수정)"]), "끝 공백 \n"]) {
      expect(injectWrite(req(text))).toEqual({ kind: "submit", text });
      expect(injectWrite(req(text, "submit"))).toEqual({ kind: "submit", text });
    }
    // submitSeed → submitToSession(text, "app") → submitBytes(text, "app") 의 조각이 따로 쓰인다(이 바이트는 그대로).
    const one = fileReviewSeed("src/a.ts");
    expect(submitBytes(one, "app")).toEqual([`${one}\r`]);
    const multi = commitReviewSeed("abc1234", ["- a.rs (수정)"]);
    expect(submitBytes(multi, "app")).toEqual([`${ESC}[200~${multi.replace(/\s+$/, "")}${ESC}[201~`, "\r"]);
  });
});

// ---- 소비처 전수: **실제** 시드 문안이 제출 형태로 나가는가 --------------

describe("시드 소비처 4종 — 전부 제출된다 (실결함 회귀 고정)", () => {
  /** 소비처가 **실제로 부르는 생성기**를 그대로 부른다(사본 문자열이 아니라).
   * 문안이 바뀌면 — 특히 줄바꿈이 생기거나 사라지면 — 이 테스트가 깨져야 한다.
   * 사본을 검증하면 실제 문안이 멀티라인이 돼도 태연히 통과한다(codex J5). */
  const seeds: Record<string, string> = {
    "리뷰 모드 🤖 (CommitFilesSidebar)": commitReviewSeed("abc1234", [
      "- a.rs (수정)",
      "- b.rs (추가)",
    ]),
    "개발 모드 ✓확인 (DevView)": fileReviewSeed("src/a.ts"),
    "EditorPanel ✓확인": fileReviewSeed("src/b.ts"),
    "EditorPanel 🧪 테스트 생성": testGenSeed("src/c.ts", "src/c.test.ts"),
    "EditorPanel 🧪 (미러 경로 미상)": testGenSeed("src/c.ts", null),
  };

  it("모든 소비처의 마지막 조각이 CR이다 — LF로 끝나는 것은 하나도 없다", () => {
    for (const [who, text] of Object.entries(seeds)) {
      const parts = submitBytes(text);
      expect(parts[parts.length - 1], `${who}: 제출 키가 CR이어야 한다`).toBe(
        parts.length === 1 ? `${text}\r` : "\r",
      );
      expect(parts.join(""), `${who}: LF로 제출을 시도하면 안 된다`).not.toMatch(/\n$/);
    }
  });

  it("커밋 리뷰만 멀티라인(두 조각), 나머지는 단일행(한 조각)", () => {
    // 이 분류가 바뀌면 전송 방식이 바뀐다 — 문안 수정 시 여기서 걸린다.
    expect(submitBytes(seeds["리뷰 모드 🤖 (CommitFilesSidebar)"])).toHaveLength(2);
    for (const who of [
      "개발 모드 ✓확인 (DevView)",
      "EditorPanel ✓확인",
      "EditorPanel 🧪 테스트 생성",
      "EditorPanel 🧪 (미러 경로 미상)",
    ]) {
      expect(submitBytes(seeds[who]), `${who}는 단일행이어야 한다`).toHaveLength(1);
    }
  });

  it("DevView와 EditorPanel의 ✓확인은 같은 문안이다 (한 함수에서 나온다)", () => {
    expect(fileReviewSeed("같은/경로.ts")).toBe(fileReviewSeed("같은/경로.ts"));
    // 경로만 문안에 들어간다.
    expect(fileReviewSeed("src/x.ts")).toContain("`src/x.ts`");
  });

  it("단일행 시드의 본문은 손대지 않는다 (문안 불변 — 백틱·경로 포함)", () => {
    const text = fileReviewSeed("src/a.ts");
    expect(submitBytes(text)[0]).toBe(`${text}\r`);
  });

  it("멀티라인 시드의 줄 구조는 보존된다", () => {
    const [paste] = submitBytes(seeds["리뷰 모드 🤖 (CommitFilesSidebar)"]);
    expect(paste).toContain("변경 파일 2개:\n- a.rs (수정)\n- b.rs (추가)");
  });
});

// ---- 세션에 쓰는 글의 제어 문자 (붙여넣기 종료 표식 우회 차단) -------------

describe("세션에 쓰는 글의 제어 문자 — 모든 경로가 terminalSafe 를 지난다", () => {
  const ESC = "\x1b";
  const START = `${ESC}[200~`;
  const END = `${ESC}[201~`;
  /** 줄바꿈·탭을 뺀 C0, DEL, C1 — 본문에 날것으로 남으면 안 되는 것. */
  const CONTROL = /[\x00-\x08\x0b-\x1f\x7f-\x9f]/;

  /** 종료 표식을 n 겹으로 끼운 글 — 한 번 지우면 지운 자리에서 새 종료 표식이 조립된다. */
  const nested = (n: number): string => {
    let e = END;
    for (let i = 0; i < n; i++) e = `${ESC}[20${e}1~`;
    return e;
  };

  const hostile: Record<string, string> = {
    "겹친 종료 표식 1겹": `x${nested(1)}\ry`,
    "겹친 종료 표식 3겹": `x${nested(3)}\rrm -rf ~\r`,
    "시작 표식": `앞${START}뒤`,
    "단독 ESC": `a${ESC}b${ESC}`,
    "C1 CSI": "a\x9b201~\rb",
    "CR 과 CRLF": "a\rb\r\nc",
    "NUL·BEL·DEL": "a\x00b\x07c\x7fd",
  };

  /** 채우기 바이트가 지킬 모양 — 표식 둘, CR 없음, 본문에 제어 문자 없음. */
  function expectOnePaste(bytes: string) {
    expect(bytes.startsWith(START), "붙여넣기 시작 표식으로 시작").toBe(true);
    expect(bytes.endsWith(END), "종료 표식으로 끝남").toBe(true);
    expect(bytes.indexOf(END), "종료 표식은 맨 끝 한 번").toBe(bytes.length - END.length);
    expect(bytes.split(ESC).length - 1, "ESC 는 두 표식의 것뿐").toBe(2);
    expect(bytes.includes("\r"), "CR 없음").toBe(false);
    const body = bytes.slice(START.length, -END.length);
    expect(CONTROL.test(body), `본문의 제어 문자: ${JSON.stringify(body.match(CONTROL))}`).toBe(false);
  }

  it("겹쳐 쓴 종료 표식이 든 글도 붙여넣기 한 번으로 끝난다 (채우기)", () => {
    // 고치기 전: 1겹이 `ESC[200~x ESC[201~ \ry ESC[201~` 가 되어 \r 이 제출 키였다.
    expect(bracketedPaste(hostile["겹친 종료 표식 1겹"])).toBe(`${START}x␛[20␛[201~1~\ny${END}`);
    for (const [what, text] of Object.entries(hostile)) {
      const w = injectWrite({ text, mode: "fill" });
      if (w.kind !== "fill") throw new Error(what);
      expectOnePaste(w.bytes);
    }
  });

  it("여러 줄·사용자 글 제출의 붙여넣기 조각에도 제어 문자가 없다 — CR 은 따로 쓰는 하나뿐", () => {
    for (const [what, text] of Object.entries(hostile)) {
      for (const [src, input] of [
        ["user", text],
        ["app", `${text}\n둘째 줄`],
      ] as const) {
        const parts = submitBytes(input, src);
        expect(parts, `${what}/${src}`).toHaveLength(2);
        expectOnePaste(parts[0]);
        expect(parts[1]).toBe("\r");
      }
    }
  });

  it("제어 문자가 든 한 줄 시드는 중간에서 제출되지 않는다", () => {
    // CR 이 없는 한 줄: 한 조각, CR 은 맨 끝 하나, 본문에 제어 문자 0.
    const one = submitBytes("파일 `a\x1b[201~b\x07\x9bc` 검토", "app");
    expect(one).toEqual(["파일 `a␛[201~b␇�c` 검토\r"]);
    // CR 이 든 한 줄: 정리가 판정보다 먼저라 CR 은 줄바꿈이 되고, 붙여넣기 + 따로 쓰는 CR 로 간다.
    for (const text of Object.values(hostile)) {
      const parts = submitBytes(text, "app");
      const all = parts.join("");
      expect(all.indexOf("\r"), "CR 은 맨 끝 하나").toBe(all.length - 1);
      const body = parts.length === 1 ? parts[0].slice(0, -1) : parts[0].slice(START.length, -END.length);
      expect(CONTROL.test(body)).toBe(false);
      if (parts.length === 2) expectOnePaste(parts[0]);
    }
    expect(submitBytes("커밋 제목\r삭제해", "app")).toEqual([`${START}커밋 제목\n삭제해${END}`, "\r"]);
  });

  it("제출 확인 기준은 실제로 보낸 본문이다", () => {
    for (const text of [...Object.values(hostile), "한 줄", "끝 제어\x0b", "끝 CR\r", "a\nb  \n"]) {
      for (const src of ["user", "app"] as const) {
        const parts = submitBytes(text, src);
        const sent = parts.length === 1 ? parts[0].slice(0, -1) : parts[0].slice(START.length, -END.length);
        expect(submitBody(text, src), `${JSON.stringify(text)}/${src}`).toBe(sent);
      }
    }
    // probe: 전사에 남는 것(보낸 본문)과 대조해 확인된다.
    const raw = "\x1b[20\x1b[201~1~\r앞부분에 제어 문자가 든 시드와 그 뒤의 본문 내용";
    const turns = new Map<number, string>();
    const probe = makeSubmitProbe(() => turns, raw, { source: "app" });
    probe.capture();
    turns.set(1, submitBody(raw, "app"));
    expect(probe.observed()).toBe(true);
  });

  it("제어 문자는 사라지지 않고 보이는 글자로 남는다", () => {
    expect(terminalSafe("\x00\x07\x08\x0b\x0c\x1b\x1f\x7f\x80\x9b\x9f")).toBe("␀␇␈␋␌␛␟␡���");
    expect(terminalSafe("a\tb\nc\r\nd\re")).toBe("a\tb\nc\nd\ne"); // 탭·LF 그대로, CR → LF
    // 끝의 공백 제거는 정리 **뒤**라 끝에 붙은 제어 문자(\x0b·\x0c 는 JS \s)가 조용히 지워지지 않는다.
    expect(submitBytes("끝\x0b\x0c", "app")).toEqual(["끝␋␌\r"]);
    expect(submitBody("끝\x0b", "user")).toBe("끝␋");
  });

  it("제어 문자가 없는 글은 이전과 같은 바이트를 만든다", () => {
    // 이전 구현(b3402af)의 사본 — 비교 기준.
    const oldPasteBody = (t: string) => t.replace(/\x1b\[20[01]~/g, "").replace(/\r\n?/g, "\n");
    const oldPaste = (t: string) => `${START}${oldPasteBody(t)}${END}`;
    const oldSubmit = (t: string, src: "user" | "app") => {
      const body = t.replace(/\s+$/, "");
      // 합의된 동작 변경(2026-12-19): 탭이 든 한 줄은 붙여넣기로 — `|| body.includes("\t")`.
      return src === "user" || body.includes("\n") || body.includes("\t") ? [oldPaste(body), "\r"] : [`${body}\r`];
    };
    const oldBody = (t: string, src: "user" | "app") => {
      const body = t.replace(/\s+$/, "");
      // 합의된 동작 변경(2026-12-19): 탭이 든 한 줄은 붙여넣기로 — `|| body.includes("\t")`.
      return src === "user" || body.includes("\n") || body.includes("\t") ? oldPasteBody(body) : body;
    };
    const plain = [
      "",
      "한 줄",
      "한 줄   \n\n",
      "첫 줄\n둘째 줄\n",
      "탭\t들여쓰기\n  - 항목",
      "윈도 줄끝\r\n둘째\r\n",
      "nbsp\u00a0끝\u00a0",
      "줄 구분\u2028문단\u2029",
      "이모지 🤖 · 백틱 ```code```",
      fileReviewSeed("src/a.ts"),
      commitReviewSeed("abc1234", ["- a.rs (수정)", "- b.rs (추가)"]),
      testGenSeed("src/c.ts", "src/c.test.ts"),
    ];
    // 성질 기반: 제어 문자 없는(탭·LF·CRLF 만) 무작위 글.
    let seed = 7;
    const rnd = (n: number) => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) >>> 16) % n;
    const alphabet = ["a", "Z", " ", "\t", "\n", "\r\n", "가", "~", "[", "2", "0", "1", "\u00a0", "😀"];
    for (let i = 0; i < 300; i++) {
      let t = "";
      for (let k = rnd(20); k > 0; k--) t += alphabet[rnd(alphabet.length)];
      plain.push(t);
    }
    for (const t of plain) {
      expect(bracketedPaste(t), JSON.stringify(t)).toBe(oldPaste(t));
      for (const src of ["user", "app"] as const) {
        expect(submitBytes(t, src), `${JSON.stringify(t)}/${src}`).toEqual(oldSubmit(t, src));
        expect(submitBody(t, src)).toBe(oldBody(t, src));
      }
    }
  });

  it("어떤 글도 채우기에서 제출되지 않는다 — 무작위 적대적 입력", () => {
    let seed = 11;
    const rnd = (n: number) => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) >>> 16) % n;
    const alphabet = [ESC, "[", "2", "0", "1", "~", "\r", "\n", "\x9b", "\x00", "\x07", "\x7f", "\x85", "a", "가", " ", "\x0b"];
    for (let i = 0; i < 1500; i++) {
      let t = "";
      for (let k = rnd(30); k > 0; k--) t += alphabet[rnd(alphabet.length)];
      expectOnePaste(bracketedPaste(t));
      for (const src of ["user", "app"] as const) {
        const parts = submitBytes(t, src);
        const all = parts.join("");
        expect(all.indexOf("\r"), JSON.stringify(t)).toBe(all.length - 1);
        if (parts.length === 2) expectOnePaste(parts[0]);
        else expect(CONTROL.test(parts[0].slice(0, -1)) || parts[0].includes(ESC)).toBe(false);
      }
    }
  });
});

// ---- 정리 세션의 규약 시드: 한 줄로 접어 붙여넣기 없이 제출하는 길 ------------

describe("singleLineSubmitBytes — 정리 세션 시드도 terminalSafe 를 지난다", () => {
  const ESC = "\x1b";
  const CONTROL = /[\x00-\x08\x0b-\x1f\x7f-\x9f]/;

  it("제어 문자가 든 시드도 CR 은 맨 끝 한 번이고 제어 문자는 보이는 글자로 남는다", () => {
    const hostile = [
      "앞\r뒤",
      `a${ESC}[201~b`,
      `x${ESC}[20${ESC}[201~1~\ry`,
      "a\x9b201~\rb",
      "a\x00b\x07c\x7fd",
    ];
    for (const t of hostile) {
      const out = singleLineSubmitBytes(t);
      expect(out.indexOf("\r"), JSON.stringify(t)).toBe(out.length - 1);
      expect(out.includes(ESC)).toBe(false);
      expect(CONTROL.test(out.slice(0, -1))).toBe(false);
      expect(out.includes("\n")).toBe(false);
    }
    expect(singleLineSubmitBytes(`x${ESC}[20${ESC}[201~1~\ry`)).toBe("x␛[20␛[201~1~ y\r");
    expect(singleLineSubmitBytes("a\x9b201~\x00\x07\x7f")).toBe("a�201~␀␇␡\r");
  });

  it("여러 줄 시드는 한 줄로 접힌다 — 앞뒤 공백 처리는 이전과 같다", () => {
    // 리터럴 = 변경 전 `${t.replace(/\s*\n\s*/g, " ")}\r` 의 실제 출력.
    expect(singleLineSubmitBytes("  앞 공백")).toBe("  앞 공백\r");
    expect(singleLineSubmitBytes("끝 공백  ")).toBe("끝 공백  \r");
    expect(singleLineSubmitBytes("a\nb")).toBe("a b\r");
    expect(singleLineSubmitBytes("a  \n\n  b\n")).toBe("a b \r");
    expect(singleLineSubmitBytes("a\r\nb")).toBe("a b\r");
    // 탭이 든 입력은 예외 — 아래 "탭은 공백으로 접힌다"(합의된 동작 변경, 2026-12-19).
    expect(singleLineSubmitBytes("\t탭\n")).toBe(" 탭 \r");
    expect(singleLineSubmitBytes("a\u00a0\nb")).toBe("a b\r");
  });

  it("실제 규약 시드의 바이트는 변경 전과 같다", () => {
    const seed = refineSeedPrompt();
    const old = (t: string) => `${t.replace(/\s*\n\s*/g, " ")}\r`;
    expect(seed.includes("\n")).toBe(false);
    expect(singleLineSubmitBytes(seed)).toBe(old(seed));
    expect(singleLineSubmitBytes(seed)).toBe(`${seed}\r`);
  });
});

// ---- 붙여넣기로 감싸지 않는 길의 탭: Tab 키가 되지 않는다 (2026-12-19 결정) -----

describe("탭이 든 한 줄 글은 Tab 키로 세션에 들어가지 않는다", () => {
  const ESC = "\x1b";
  const START = `${ESC}[200~`;
  const END = `${ESC}[201~`;
  /** 붙여넣기 껍데기 밖에 남은 글자 — 키 스트림으로 해석되는 부분. */
  const outsidePaste = (parts: string[]) =>
    parts.map((p) => (p.startsWith(START) && p.endsWith(END) ? "" : p)).join("");

  it("탭이 든 한 줄 앱 시드는 붙여넣기 + 따로 쓰는 CR 로 간다 — 탭은 글자로 보존된다", () => {
    const text = "파일 `a\tb.ts` 검토";
    expect(submitBytes(text, "app")).toEqual([bracketedPaste(text), "\r"]);
    expect(submitBody(text, "app")).toBe(text);
    expect(bracketedPaste(text)).toBe(`${START}${text}${END}`);
  });

  it("탭이 없는 한 줄 앱 시드는 여전히 한 조각이다", () => {
    expect(submitBytes("파일 `a b.ts` 검토", "app")).toEqual(["파일 `a b.ts` 검토\r"]);
  });

  it("실제 시드 생성기에 탭이 든 경로를 넣어도 날것의 탭은 붙여넣기 밖에 없다", () => {
    for (const seed of [fileReviewSeed("src/a\tb.ts"), testGenSeed("src/a\tb.ts", "src/a\tb.test.ts"), testGenSeed("src/\tc.ts", null)]) {
      const parts = submitBytes(seed, "app");
      expect(outsidePaste(parts).includes("\t"), JSON.stringify(parts)).toBe(false);
      expect(parts[parts.length - 1]).toBe("\r");
      expect(submitBody(seed, "app")).toBe(seed);
    }
  });

  it("한 조각 제출의 본문에는 탭이 없다 — 무작위 입력", () => {
    let seed = 23;
    // 윗자리를 쓴다 — LCG 의 아랫자리는 주기가 짧아 작은 n 에서 조합이 몇 개로 굳는다.
    const rnd = (n: number) => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) >>> 16) % n;
    const alphabet = ["\t", " ", "a", "가", "\x1b", "\r", "\x0b", "\u00a0"];
    for (let i = 0; i < 500; i++) {
      let t = "";
      for (let k = rnd(12); k > 0; k--) t += alphabet[rnd(alphabet.length)];
      const parts = submitBytes(t, "app");
      if (parts.length === 1) expect(parts[0].includes("\t"), JSON.stringify(t)).toBe(false);
      expect(outsidePaste(parts).includes("\t")).toBe(false);
    }
  });

  it("정리 세션 규약 시드는 탭을 공백으로 접는다 — 줄바꿈 접기와 같은 결(양옆 공백까지 하나로)", () => {
    expect(singleLineSubmitBytes("a\tb")).toBe("a b\r");
    expect(singleLineSubmitBytes("a \t\t b")).toBe("a b\r");
    expect(singleLineSubmitBytes("a\t\n\tb")).toBe("a b\r");
    expect(singleLineSubmitBytes("\t앞")).toBe(" 앞\r");
    for (const t of ["a\tb", "\t\t", "x\x1b\t\ry"]) expect(singleLineSubmitBytes(t).includes("\t")).toBe(false);
  });
});
