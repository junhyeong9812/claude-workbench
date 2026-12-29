//! 저장 스냅샷·원문 detail·세션 CRUD 커맨드 — P5 B-c 분할. 절단은 IPC 반환
//! 경계만(P1 계약 — cap_content는 timeline 소유).

use core_lib::jsonl::agent_transcripts;
use core_lib::TimelineItem;
use serde::Serialize;
use tauri::{AppHandle, Manager};

use crate::commands::{io_message, AppError};

/// P1: 절단된 아이템의 원문 상세 — 전문 스냅샷 우선, 부재 시 원본 JSONL
/// (+서브에이전트 transcript)에서 재추출(read-only, mapper 결정적 — spec
/// 가정②). 뷰어가 `content_truncated` 아이템 선택 시 lazy 호출.
#[derive(Serialize)]
pub struct ItemDetail {
    pub content_text: Option<String>,
    pub raw_input: Option<serde_json::Value>,
}

#[tauri::command]
pub async fn claude_item_detail(
    app: AppHandle,
    project: String,
    uuid: String,
    tool_call_id: String,
) -> Result<ItemDetail, AppError> {
    // 커맨드 경계에서 uuid를 명시 검증(#6) — 아래 경로 탐색(find_session_jsonl·
    // 서브에이전트 dir join)에 통제 밖 문자열이 들어가지 않게 한 줄로 막는다.
    if !core_lib::snapshot::is_safe_uuid(&uuid) {
        return Err(AppError::new("Invalid session id"));
    }
    tauri::async_runtime::spawn_blocking(move || {
        let detail_of = |it: &TimelineItem| ItemDetail {
            content_text: it.content_text.clone(),
            raw_input: it.raw_input.clone(),
        };
        // 1) 스냅샷 우선(#3·#20) — 디스크 본문은 전문이므로 대부분 여기서 끝난다
        //    (수 MB 파싱 1회, transcript 수십 MB 재파싱 회피). 구버전(절단 저장)
        //    스냅샷의 아이템은 content_truncated가 남아 있으므로 폴백으로 넘긴다.
        if let Ok(base) = app.path().app_data_dir() {
            if let Some(snap) = core_lib::snapshot::load(&base, &project, &uuid) {
                if let Some(it) = snap
                    .items
                    .iter()
                    .find(|i| i.tool_call_id == tool_call_id && !i.content_truncated)
                {
                    return Ok(detail_of(it));
                }
            }
        }
        // 2) 원본 JSONL 폴백 — 스냅샷 부재/미포함(서브에이전트 아이템 등).
        let root = core_lib::jsonl::claude_projects_root()
            .ok_or_else(|| AppError::new("Cannot locate the Claude projects root"))?;
        let jsonl = core_lib::jsonl::find_session_jsonl(&root, &uuid)
            .map_err(|e| AppError::new(io_message("Locate transcript", &e)))?
            .ok_or_else(|| AppError::new("Session transcript not found"))?;
        // 본 세션 transcript 전체 재파싱(온디맨드 1회 — 클릭당 수십~수백 ms).
        let mut t = core_lib::jsonl::SessionTail::new(project.clone(), uuid.clone(), jsonl.clone());
        t.poll().map_err(|e| AppError::new(io_message("Read transcript", &e)))?;
        if let Some(it) = t.timeline().items().iter().find(|i| i.tool_call_id == tool_call_id) {
            return Ok(detail_of(it));
        }
        // 서브에이전트 transcript들 (poll 루프와 동일 규칙: <jsonl stem>/subagents/*.jsonl).
        let sub_dir = jsonl.with_extension("").join("subagents");
        if let Ok(entries) = std::fs::read_dir(&sub_dir) {
            for entry in entries.flatten() {
                let f = entry.path();
                if f.extension().and_then(|e| e.to_str()) != Some("jsonl") {
                    continue;
                }
                let aid = f
                    .file_stem()
                    .and_then(|s| s.to_str())
                    .map(|s| s.trim_start_matches("agent-").to_string())
                    .unwrap_or_default();
                let mut st = core_lib::jsonl::SessionTail::new(project.clone(), aid, f);
                let _ = st.poll();
                if let Some(it) =
                    st.timeline().items().iter().find(|i| i.tool_call_id == tool_call_id)
                {
                    return Ok(detail_of(it));
                }
            }
        }
        Err(AppError::new("Timeline item not found in the transcript"))
    })
    .await
    .map_err(|_| AppError::new("Detail lookup task failed"))?
}

/// 메모리 1단계 B: 서브에이전트 하나가 한 일과 마지막 답 — 펼칠 때만 조회한다.
///
/// 폴 payload는 완료 에이전트의 메타(진행도·상태)만 싣는다(`SubagentFrame`).
/// 본문의 정본은 서브에이전트의 전사이므로 여기서 그때그때 재파싱한다 —
/// `claude_item_detail`과 같은 lazy 패턴이고, 절단도 같은 IPC 경계 규칙
/// (`cap_content`)을 따른다.
#[tauri::command]
pub async fn claude_subagent_items(
    project: String,
    uuid: String,
    agent_id: String,
) -> Result<core_lib::jsonl::SubagentRecord, AppError> {
    // uuid·agent_id 둘 다 경로 조각이 된다 — 커맨드 경계에서 형식을 못박는다
    // (`claude_item_detail`과 동일한 방어선).
    if !core_lib::snapshot::is_safe_uuid(&uuid) || !core_lib::snapshot::is_safe_uuid(&agent_id) {
        return Err(AppError::new("Invalid session id"));
    }
    tauri::async_runtime::spawn_blocking(move || {
        let root = core_lib::jsonl::claude_projects_root()
            .ok_or_else(|| AppError::new("Cannot locate the Claude projects root"))?;
        let mut record = core_lib::jsonl::read_subagent(&root, &project, &uuid, &agent_id)
            .map_err(|e| AppError::new(io_message("Read subagent transcript", &e)))?
            .ok_or_else(|| AppError::new("Subagent transcript not found"))?;
        super::timeline::cap_content(&mut record.items);
        Ok(record)
    })
    .await
    .map_err(|_| AppError::new("Subagent lookup task failed"))?
}

/// List the saved Claude (A) sessions for `project`, newest first (for the
/// "+ Claude(A)" reopen picker).
#[tauri::command]
pub fn claude_sessions(app: AppHandle, project: String) -> Vec<core_lib::snapshot::SnapshotSummary> {
    let Ok(base) = app.path().app_data_dir() else {
        return vec![];
    };
    core_lib::snapshot::list(&base, &project)
}

/// Sessions of `project` that exist as CLI transcripts but have **no snapshot**
/// here — i.e. started from a terminal, outside the app. The picker offers them
/// for adoption (`--resume`).
///
/// Difference-only: adopting one makes the poll thread write a snapshot, which
/// removes it from this list on the next call. Nothing is persisted about the
/// adoption itself (`core::external`).
///
/// The one thing that *is* persisted is the user's dismissals: sessions deleted
/// through [`claude_delete`] come back in the `hidden` bucket instead of the
/// visible list (`core::hidden`), because deleting the snapshot is precisely
/// what puts a session back into the difference.
///
/// Runs off the UI thread — it stats every transcript in the projects root and
/// walks `/proc` for the liveness verdict (~0.2 s on a 340-transcript corpus).
#[tauri::command]
pub async fn claude_external_sessions(
    app: AppHandle,
    project: String,
) -> core_lib::external::ExternalListing {
    tauri::async_runtime::spawn_blocking(move || {
        let (Ok(base), Some(projects_root)) =
            (app.path().app_data_dir(), core_lib::jsonl::claude_projects_root())
        else {
            eprintln!("claude_external_sessions: app data dir 또는 Claude projects root를 찾을 수 없어 목록을 비웁니다");
            return core_lib::external::ExternalListing::default();
        };
        core_lib::external::list_external(
            &projects_root,
            &base,
            &project,
            std::path::Path::new("/proc"),
            // Our own pid: the app tails transcripts and spawns `claude` with the
            // uuid on the command line, so counting ourselves would report every
            // session we drive as "busy elsewhere".
            std::process::id(),
        )
    })
    .await
    .unwrap_or_else(|e| {
        // An empty list is indistinguishable from "no external sessions" in the
        // UI, so a panicked/cancelled task must not vanish without a word.
        eprintln!("claude_external_sessions: 조회 태스크 실패 — 빈 목록으로 응답합니다 ({e})");
        core_lib::external::ExternalListing::default()
    })
}

/// Every Claude session running on this machine, wherever it was opened
/// (`core::session_registry`). Runs off the UI thread — it reads transcripts from
/// the end and starts `ps` and `git` (~0.1 s for three sessions).
#[tauri::command]
pub async fn claude_running_sessions(
) -> Result<Vec<core_lib::session_registry::RegisteredSession>, AppError> {
    tauri::async_runtime::spawn_blocking(|| {
        let projects_root = core_lib::jsonl::claude_projects_root()
            .ok_or_else(|| AppError::new("Claude home not found"))?;
        core_lib::session_registry::list_sessions(
            &projects_root.with_file_name("sessions"),
            &projects_root,
            core_lib::session_registry::is_session_process,
        )
        .map_err(|e| {
            eprintln!("claude_running_sessions: 도는 세션을 확인하지 못했습니다 ({e})");
            AppError::new(io_message("Running session lookup", &e))
        })
    })
    .await
    .map_err(|_| AppError::new("Running session lookup task failed"))?
}

/// One row of [`PastListing`].
#[derive(Serialize)]
pub struct PastRow {
    #[serde(flatten)]
    session: core_lib::past::PastSession,
    /// The project of the tab this app has it open in: go there instead.
    open_in_app: Option<String>,
}

/// What can be opened at one table of the tavern.
#[derive(Serialize)]
pub struct PastListing {
    sessions: Vec<PastRow>,
    /// Why no new session can be started in the folder; `null` when one can.
    no_start: Option<core_lib::past::NoStart>,
}

/// Where the sessions' transcripts are, and where the CLI says which it has open.
pub(super) fn claude_dirs() -> Result<(std::path::PathBuf, std::path::PathBuf), AppError> {
    let projects = core_lib::jsonl::claude_projects_root()
        .ok_or_else(|| AppError::new("Claude 전사 디렉토리를 찾을 수 없습니다."))?;
    let sessions = projects.with_file_name("sessions");
    Ok((projects, sessions))
}

/// The past sessions of the project whose folder is `repo` (`core::past`). Runs off
/// the UI thread — the first call reads every transcript back to its last edit.
#[tauri::command]
pub async fn claude_past_sessions(app: AppHandle, repo: String) -> Result<PastListing, AppError> {
    tauri::async_runtime::spawn_blocking(move || {
        let (projects, sessions) = claude_dirs()?;
        let base = app
            .path()
            .app_data_dir()
            .map_err(|_| AppError::new("앱 데이터 경로를 찾을 수 없습니다."))?;
        let listed = core_lib::past::list_past(&projects, &base, &repo, |paths| {
            core_lib::past::probe(&sessions, paths)
        })
        .map_err(|e| {
            eprintln!("claude_past_sessions: 지난 세션을 읽지 못했습니다 ({e})");
            AppError::new(match e.kind() {
                std::io::ErrorKind::PermissionDenied => "Claude 기록 폴더를 볼 권한이 없습니다.",
                _ => "Claude 기록 폴더를 읽을 수 없습니다.",
            })
        })?;
        let mut open = super::runtime::open_sessions(&app)?;
        let sessions = listed
            .into_iter()
            .map(|session| PastRow { open_in_app: open.remove(&session.uuid), session })
            .collect();
        Ok(PastListing { sessions, no_start: core_lib::past::no_start(&repo) })
    })
    .await
    .map_err(|_| AppError::new("지난 세션을 읽는 일이 중간에 멈췄습니다."))?
}

/// May past session `uuid`, started in `cwd`, be opened now? Asked when its row is
/// pressed; [`super::runtime::claude_open_or_attach`] asks once more.
#[tauri::command]
pub async fn claude_check_past(
    app: AppHandle,
    uuid: String,
    cwd: String,
) -> Result<core_lib::past::OpenCheck, AppError> {
    tauri::async_runtime::spawn_blocking(move || {
        let (projects, sessions) = claude_dirs()?;
        let open = super::runtime::open_sessions(&app)?;
        let check = core_lib::past::check_past(&projects, &uuid, &cwd, open.get(&uuid).map(String::as_str), |paths| {
            core_lib::past::probe(&sessions, paths)
        });
        // Before the answer: the screen may change as soon as it is there.
        if check == core_lib::past::OpenCheck::Free {
            super::runtime::remember_chosen(&app, uuid)?;
        }
        Ok(check)
    })
    .await
    .map_err(|_| AppError::new("세션을 확인하는 일이 중간에 멈췄습니다."))?
}

/// Load a saved session's full timeline snapshot, to seed the panel on reopen.
#[tauri::command]
pub fn claude_session_snapshot(
    app: AppHandle,
    project: String,
    uuid: String,
) -> Option<core_lib::snapshot::SessionSnapshot> {
    let base = app.path().app_data_dir().ok()?;
    let mut snap = core_lib::snapshot::load(&base, &project, &uuid)?;
    // P1(#3): 절단은 IPC 반환 경계에서만 — 디스크 본문은 전문 유지.
    super::timeline::cap_content(&mut snap.items);
    Some(snap)
}

/// Rename a saved session (persists in its snapshot; the poll thread reads the
/// name back so it isn't clobbered).
#[tauri::command]
pub fn claude_rename(
    app: AppHandle,
    project: String,
    uuid: String,
    name: String,
) -> Result<(), AppError> {
    let base = app
        .path()
        .app_data_dir()
        .map_err(|_| AppError::new("Cannot resolve app data directory"))?;
    // Write only the name override file — decoupled from the timeline body the
    // poll thread writes, so neither clobbers the other (codex F1).
    core_lib::snapshot::save_name(&base, &project, &uuid, &name)
        .map_err(|e| AppError::new(io_message("Cannot rename session", &e)))
}

/// Delete a saved session's snapshot (the `삭제` action). The live session, if
/// any, should be closed separately via `claude_close`.
///
/// The transcript is **not** touched — deleting a session has never meant
/// deleting the CLI's own record of it, and it must not start meaning that now.
/// But that leaves the session in the external-sessions difference (transcripts
/// minus snapshots), so it would reappear in the picker one refresh after the
/// user deleted it. The uuid is therefore recorded as dismissed
/// (`core::hidden`); the picker's "숨긴 세션" toggle can still bring it back, and
/// adopting it clears the dismissal.
///
/// Recording the dismissal is best-effort: the delete itself already succeeded,
/// so failing the command afterwards would report a delete that did happen as an
/// error. The cost of the failure is a row coming back, and it is logged.
#[tauri::command]
pub fn claude_delete(app: AppHandle, project: String, uuid: String) -> Result<(), AppError> {
    let base = app
        .path()
        .app_data_dir()
        .map_err(|_| AppError::new("Cannot resolve app data directory"))?;
    core_lib::snapshot::delete(&base, &project, &uuid)
        .map_err(|e| AppError::new(io_message("Cannot delete session", &e)))?;
    // The transcripts root is passed so that, if this project's dismissal list is
    // ever at its cap, tombstones (dismissals whose transcript is gone) are what
    // gets evicted rather than a dismissal that is still doing its job.
    let root = core_lib::jsonl::claude_projects_root();
    if let Err(e) = core_lib::hidden::hide(&base, &project, &uuid, root.as_deref()) {
        eprintln!(
            "claude_delete: 숨김 목록 기록 실패 — 이 세션이 '외부 세션'으로 다시 보일 수 있습니다 ({e})"
        );
    }
    Ok(())
}


/// 리뷰 탭(T04)이 보는 타임라인 수정 하나 — 아이템 가운데 diff 에 필요한 것만.
///
/// `TimelineItem` 을 통째로 돌려주지 않는 이유: 탭이 쓰는 것은 조각(`diffs`)과
/// 순서·제목뿐이고, 출력(`content_text`)·입력(`raw_input`)까지 실으면 IPC 가
/// 그만큼 커진다(이 앱의 메모리 사고 유형 — 본문을 필요 이상으로 싣는 것).
#[derive(Debug, Serialize, PartialEq)]
pub struct ChangeItem {
    pub tool_call_id: String,
    pub turn: u64,
    pub seq: u64,
    pub title: String,
    pub diffs: Vec<core_lib::FileDiff>,
    /// 서브에이전트가 한 수정이면 그 에이전트 id(없으면 본 세션의 수정).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub agent: Option<String>,
    /// 그 에이전트를 띄운 호출의 설명(`meta.json` 의 `description`) — 목록 표시용.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub agent_label: Option<String>,
    /// 본문 예산을 넘어 조각 본문을 싣지 않았다([`apply_budget`]) — `diffs` 는 비고
    /// `paths`(조각마다 파일)와 `body_bytes` 만 있다. 화면은 고를 때 항목 조회로 받는다.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub deferred: bool,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub paths: Vec<std::path::PathBuf>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub body_bytes: Option<u64>,
}

/// 한 응답에 싣는 조각 본문(이전 + 이후 텍스트)의 상한 — git 비교가 한 쪽에 싣는
/// 상한(`core::git::history::COMPARE_MAX_BYTES`, 5MB)과 같은 값. 턴 하나가 비교
/// 한 번이 실을 수 있는 만큼까지만 웹뷰로 보낸다(이벤트 payload 에 본문을 싣다
/// 웹뷰가 5.22GB 까지 자란 사고의 종류를 막는다).
const CHANGE_BODY_BUDGET: u64 = 5 * 1024 * 1024;

/// 순서대로 본문을 채우다 예산을 넘는 **호출**부터는(그 뒤 전부) 본문 없이 주소·
/// 파일·순서·누가만 남긴다 (순수). 한 호출의 조각은 함께 실리거나 함께 빠진다.
fn apply_budget(items: &mut [ChangeItem], budget: u64) {
    let mut used: u64 = 0;
    let mut over = false;
    for it in items.iter_mut() {
        let bytes: u64 = it
            .diffs
            .iter()
            .map(|d| (d.old_text.as_ref().map_or(0, String::len) + d.new_text.len()) as u64)
            .sum();
        over = over || used + bytes > budget;
        if over {
            it.paths = it.diffs.iter().map(|d| d.path.clone()).collect();
            it.diffs = Vec::new();
            it.body_bytes = Some(bytes);
            it.deferred = true;
        } else {
            used += bytes;
        }
    }
}

/// `claude_change_items` 의 응답.
#[derive(Debug, Serialize, PartialEq)]
pub struct ChangeItems {
    pub items: Vec<ChangeItem>,
    /// 턴 조회에서, 어느 턴의 것인지 알 수 없어 빠진 서브에이전트 기록 수(이 세션
    /// 전체 기준 — `meta.json` 이 없거나 부모 체인이 본 세션의 호출에 닿지 않는 것).
    /// 화면이 "빠졌다"고 말하게 한다(무음 유실 금지). 항목 조회에서는 0.
    pub unattributed_agents: usize,
    /// 이 응답의 본문 예산([`CHANGE_BODY_BUDGET`]) — 화면이 "상한 N" 을 말하는 데 쓴다.
    pub body_budget: u64,
}

/// 서브에이전트 하나의 `agent-<id>.meta.json` 가운데 턴 귀속에 쓰는 것.
#[derive(Debug, Clone, Default, PartialEq)]
struct AgentMeta {
    /// 이 에이전트를 띄운 Agent/Task 호출의 tool_use id.
    tool_use_id: Option<String>,
    /// 중첩이면 띄운 에이전트의 id(없으면 본 세션이 띄웠다).
    parent: Option<String>,
    label: Option<String>,
}

/// 서브에이전트 전사마다 그 meta(meta 파일이 없거나 깨졌으면 None — "귀속할 수
/// 없음"으로 센다). 읽기 실패는 [`agent_transcripts`] 그대로 오류다.
fn read_agent_metas(
    sub_dir: &std::path::Path,
) -> std::io::Result<std::collections::BTreeMap<String, Option<AgentMeta>>> {
    Ok(agent_transcripts(sub_dir)?
        .into_iter()
        .map(|(aid, path)| {
            let meta = std::fs::read_to_string(path.with_file_name(format!("agent-{aid}.meta.json")))
                .ok()
                .and_then(|t| serde_json::from_str::<serde_json::Value>(&t).ok())
                .map(|v| {
                    let s = |k: &str| v.get(k).and_then(serde_json::Value::as_str).map(str::to_string);
                    AgentMeta { tool_use_id: s("toolUseId"), parent: s("parentAgentId"), label: s("description") }
                });
            (aid, meta)
        })
        .collect())
}

/// 에이전트마다 그것이 속한 본 세션의 턴 (순수). 부모 체인(`parent`)을 따라 올라가
/// 본 세션이 띄운 에이전트의 `tool_use_id` 가 본 세션 아이템이면 그 아이템의 턴이다.
/// meta 가 없거나 체인이 끊기거나 닿지 않으면 None(어느 턴인지 모른다).
fn agent_turns(
    main: &[TimelineItem],
    metas: &std::collections::BTreeMap<String, Option<AgentMeta>>,
) -> std::collections::BTreeMap<String, Option<u64>> {
    let turn_of: std::collections::HashMap<&str, u64> =
        main.iter().map(|i| (i.tool_call_id.as_str(), i.turn)).collect();
    let root_turn = |aid: &str| -> Option<u64> {
        let mut cur = aid;
        // 체인 길이 상한 — 고장 난 meta 의 순환이 멈추게(실측 spawnDepth ≤ 2).
        for _ in 0..64 {
            let meta = metas.get(cur)?.as_ref()?;
            match &meta.parent {
                Some(p) => cur = p,
                None => return turn_of.get(meta.tool_use_id.as_deref()?).copied(),
            }
        }
        None
    };
    metas.keys().map(|aid| (aid.clone(), root_turn(aid))).collect()
}

/// 한 턴의 수정 조각을 화면 순서로 모은다 (순수).
///
/// 본 세션의 그 턴 아이템을 seq 순으로 두고, 각 아이템 바로 뒤에 그 호출이 띄운
/// 에이전트의 수정을(그 에이전트 전사의 seq 순, 중첩은 다시 그 호출 뒤에) 끼운다 —
/// 타임라인이 서브에이전트 그룹을 부모 항목 밑에 그리는 순서와 같다.
///
/// fork 에이전트는 부모의 대화를 이어받아 전사에 부모의 tool_use 를 **같은 id·같은
/// 입력으로** 다시 적는다(2026-12-15 실측: 140개 세션 폴더, 같은 세션 안 두 전사에
/// 나오는 id 1,177개 — 전부 fork 가 끼었고 입력이 전부 같다). 그 재기록은 그
/// 에이전트의 수정이 아니므로, 이미 본(본 세션 전체 또는 먼저 모은 전사의) id 는
/// 건너뛴다. 부모 호출을 찾지 못한 귀속 에이전트는 빠뜨리지 않고 끝에 둔다.
fn assemble_turn(
    main: &Recorded,
    n: u64,
    metas: &std::collections::BTreeMap<String, Option<AgentMeta>>,
    agents: &std::collections::BTreeMap<String, Vec<TimelineItem>>,
) -> Result<Vec<ChangeItem>, &'static str> {
    let known = main.turns.contains(&n) || main.items.iter().any(|i| i.turn == n);
    if !known {
        return Err("Turn not found in the transcript");
    }
    struct Acc<'a> {
        metas: &'a std::collections::BTreeMap<String, Option<AgentMeta>>,
        agents: &'a std::collections::BTreeMap<String, Vec<TimelineItem>>,
        /// (띄운 쪽 — None = 본 세션, 띄운 호출 id) → 에이전트들(id 순).
        children: std::collections::HashMap<(Option<String>, String), Vec<String>>,
        seen: std::collections::HashSet<String>,
        emitted: std::collections::HashSet<String>,
        out: Vec<ChangeItem>,
    }
    impl Acc<'_> {
        fn push(&mut self, it: &TimelineItem, agent: Option<&str>) {
            if it.diffs.is_empty() {
                return;
            }
            let label = agent
                .and_then(|a| self.metas.get(a).cloned().flatten())
                .and_then(|m| m.label);
            self.out.push(ChangeItem {
                tool_call_id: it.tool_call_id.clone(),
                turn: it.turn,
                seq: it.seq,
                title: it.title.clone(),
                diffs: it.diffs.clone(),
                agent: agent.map(str::to_string),
                agent_label: label,
                deferred: false,
                paths: Vec::new(),
                body_bytes: None,
            });
        }
        fn children_of(&mut self, owner: Option<&str>, call: &str) {
            let key = (owner.map(str::to_string), call.to_string());
            for aid in self.children.get(&key).cloned().unwrap_or_default() {
                self.agent(&aid);
            }
        }
        fn agent(&mut self, aid: &str) {
            if !self.emitted.insert(aid.to_string()) {
                return;
            }
            let mut items: Vec<&TimelineItem> = self.agents.get(aid).map(|v| v.iter().collect()).unwrap_or_default();
            items.sort_by_key(|i| i.seq);
            for it in items {
                if !self.seen.insert(it.tool_call_id.clone()) {
                    continue; // fork 의 재기록 — 원래 호출은 이미 그 자리에 있다
                }
                self.push(it, Some(aid));
                self.children_of(Some(aid), &it.tool_call_id);
            }
        }
    }
    // 넘겨받은 전사 가운데 이 턴의 에이전트만 — 호출부의 거름에 기대지 않는다.
    let turns = agent_turns(&main.items, metas);
    let agents: std::collections::BTreeMap<String, Vec<TimelineItem>> = agents
        .iter()
        .filter(|(aid, _)| turns.get(*aid).copied().flatten() == Some(n))
        .map(|(k, v)| (k.clone(), v.clone()))
        .collect();
    let agents = &agents;
    let mut children: std::collections::HashMap<(Option<String>, String), Vec<String>> =
        std::collections::HashMap::new();
    for aid in agents.keys() {
        if let Some(Some(m)) = metas.get(aid) {
            if let Some(t) = &m.tool_use_id {
                children.entry((m.parent.clone(), t.clone())).or_default().push(aid.clone());
            }
        }
    }
    let mut acc = Acc {
        metas,
        agents,
        children,
        seen: main.items.iter().map(|i| i.tool_call_id.clone()).collect(),
        emitted: std::collections::HashSet::new(),
        out: Vec::new(),
    };
    let mut turn_items: Vec<&TimelineItem> = main.items.iter().filter(|i| i.turn == n).collect();
    turn_items.sort_by_key(|i| i.seq);
    for it in turn_items {
        acc.push(it, None);
        acc.children_of(None, &it.tool_call_id);
    }
    for aid in agents.keys() {
        acc.agent(aid); // 띄운 호출을 기록에서 찾지 못한 귀속 에이전트 — 끝에 둔다
    }
    Ok(acc.out)
}

/// 한 기록(본 세션 또는 서브에이전트)의 아이템과 그 기록에 있는 턴 번호들.
struct Recorded {
    items: Vec<TimelineItem>,
    turns: Vec<u64>,
}

/// 전사 하나를 처음부터 읽는다(읽기 전용 — 폴 루프와 같은 매퍼).
fn read_transcript(project: &str, sid: &str, path: &std::path::Path) -> std::io::Result<Recorded> {
    let mut t = core_lib::jsonl::SessionTail::new(project.to_string(), sid.to_string(), path);
    t.poll()?;
    Ok(Recorded {
        items: t.timeline().items().to_vec(),
        turns: t.turns().keys().copied().collect(),
    })
}

/// 항목 하나를 고른다 (순수) — 조각이 없어도 돌려준다("수정 조각이 없다"를 화면이
/// 말하게). 기록에 없으면 오류(빈 목록으로 위장하지 않는다).
fn select_item(rec: &Recorded, id: &str) -> Result<Vec<ChangeItem>, &'static str> {
    rec.items
        .iter()
        .find(|i| i.tool_call_id == id)
        .map(|it| {
            vec![ChangeItem {
                tool_call_id: it.tool_call_id.clone(),
                turn: it.turn,
                seq: it.seq,
                title: it.title.clone(),
                diffs: it.diffs.clone(),
                agent: None,
                agent_label: None,
                deferred: false,
                paths: Vec::new(),
                body_bytes: None,
            }]
        })
        .ok_or("Timeline item not found in the transcript")
}

/// T04: 타임라인 수정 항목 하나 또는 한 턴의 수정들 — 리뷰 탭이 **주소로** 조회한다.
///
/// 패널 params 에는 주소(세션 uuid · tool_call id 또는 턴 · 서브에이전트 id)만
/// 있고 본문은 여기서 그때그때 읽는다 — 그래서 재시작 복원·다른 창으로 옮긴 탭도
/// 같은 내용을 다시 연다(웹뷰 로컬 매핑에 기대지 않는다). 읽기 전용·가산: 폴 루프와
/// payload(`TimelineItem`)는 건드리지 않는다.
///
/// 출처: 서브에이전트(`agent_id`)는 그 전사. 본 세션은 **전사 우선**(스냅샷은 최대
/// 2초 늦게 저장되므로 진행 중인 턴이 빠질 수 있다), 전사가 없으면(CLI 가 지웠으면)
/// 저장 스냅샷(전문). 둘 다 없으면 오류.
///
/// 턴 조회는 그 턴의 호출이 띄운 서브에이전트(중첩 포함)의 수정도 담는다 — 귀속은
/// `subagents/agent-<id>.meta.json` 의 `toolUseId`·`parentAgentId` 로 하고([`agent_turns`]), 그 턴에 속한 에이전트의 전사만 읽는다. 어느 턴인지 모르는 에이전트
/// 수는 응답이 알린다.
///
/// `tool_call_id` 와 `turn` 은 정확히 하나만 준다. `agent_id` 와 `turn` 은 함께 받지
/// 않는다(서브에이전트 전사의 턴은 부모 턴과 번호가 다르다).
#[tauri::command]
pub async fn claude_change_items(
    app: AppHandle,
    project: String,
    uuid: String,
    agent_id: Option<String>,
    tool_call_id: Option<String>,
    turn: Option<u64>,
) -> Result<ChangeItems, AppError> {
    // 주소 검증이 먼저다 — uuid 는 아래 전사 찾기의 경로 조각이 된다.
    let addr = Lookup {
        project: &project,
        uuid: &uuid,
        agent_id: agent_id.as_deref(),
        tool_call_id: tool_call_id.as_deref(),
        turn,
        budget: CHANGE_BODY_BUDGET,
    };
    check_address(&addr).map_err(AppError::new)?;
    tauri::async_runtime::spawn_blocking(move || {
        let addr = Lookup {
            project: &project,
            uuid: &uuid,
            agent_id: agent_id.as_deref(),
            tool_call_id: tool_call_id.as_deref(),
            turn,
            budget: CHANGE_BODY_BUDGET,
        };
        let jsonl = match core_lib::jsonl::claude_projects_root() {
            Some(r) => core_lib::jsonl::find_session_jsonl(&r, &uuid)
                .map_err(|e| AppError::new(io_message("Locate transcript", &e)))?,
            None => None,
        };
        change_items_in(&addr, jsonl.as_deref(), || {
            let base = app
                .path()
                .app_data_dir()
                .map_err(|_| "Cannot resolve app data directory".to_string())?;
            Ok(core_lib::snapshot::load(&base, &project, &uuid)
                .map(|snap| Recorded { turns: snap.turns.iter().map(|(k, _)| *k).collect(), items: snap.items }))
        })
        .map_err(AppError::new)
    })
    .await
    .map_err(|_| AppError::new("Change lookup task failed"))?
}

/// `claude_change_items` 가 받는 주소.
struct Lookup<'a> {
    project: &'a str,
    uuid: &'a str,
    agent_id: Option<&'a str>,
    tool_call_id: Option<&'a str>,
    turn: Option<u64>,
    /// 응답 본문 예산(바이트) — 커맨드는 [`CHANGE_BODY_BUDGET`], 테스트는 작은 값.
    budget: u64,
}

/// 주소가 말이 되나 — uuid·agent_id 는 경로 조각이 되므로 안전한 id 여야 하고
/// (`claude_item_detail` 과 같은 방어선), 항목과 턴은 정확히 하나, 에이전트는 턴과
/// 함께 받지 않는다(서브에이전트 전사의 턴은 부모 턴과 번호가 다르다).
fn check_address(a: &Lookup<'_>) -> Result<(), String> {
    if !core_lib::snapshot::is_safe_uuid(a.uuid)
        || a.agent_id.is_some_and(|x| !core_lib::snapshot::is_safe_uuid(x))
    {
        return Err("Invalid session id".into());
    }
    if a.tool_call_id.is_some() == a.turn.is_some() || (a.agent_id.is_some() && a.turn.is_some()) {
        return Err("Invalid change address".into());
    }
    Ok(())
}

/// 커맨드 본문 — 경로는 인자로 받는다(테스트가 임시 폴더로 부른다).
/// `jsonl` = 본 세션 전사(없으면 None), `snapshot` = 전사가 없을 때만 부르는 폴백.
fn change_items_in(
    a: &Lookup<'_>,
    jsonl: Option<&std::path::Path>,
    snapshot: impl FnOnce() -> Result<Option<Recorded>, String>,
) -> Result<ChangeItems, String> {
    check_address(a)?;
    // 서브에이전트 전사가 있는 곳(본 세션 전사가 있을 때만).
    let sub_dir = jsonl.map(|j| j.with_extension("").join("subagents"));
    // 에이전트 id 로 연 항목은 누가 한 수정인지 응답에 싣는다(그 에이전트의 설명).
    let mut agent_label = None;
    let rec = if let Some(aid) = a.agent_id {
        let dir = sub_dir.as_ref().ok_or("Session transcript not found")?;
        let mut path = dir.join(format!("agent-{aid}.jsonl"));
        if !path.is_file() {
            // 워크플로가 띄운 에이전트는 한 층 아래에 있다.
            path = agent_transcripts(dir)
                .map_err(|e| io_message("Read subagent records", &e))?
                .remove(aid)
                .ok_or("Subagent transcript not found")?;
        }
        agent_label = std::fs::read_to_string(path.with_file_name(format!("agent-{aid}.meta.json")))
            .ok()
            .and_then(|t| serde_json::from_str::<serde_json::Value>(&t).ok())
            .and_then(|v| v.get("description").and_then(serde_json::Value::as_str).map(str::to_string));
        read_transcript(a.project, aid, &path).map_err(|e| io_message("Read subagent transcript", &e))?
    } else if let Some(path) = jsonl {
        read_transcript(a.project, a.uuid, path).map_err(|e| io_message("Read transcript", &e))?
    } else {
        snapshot()?.ok_or("Session transcript not found")?
    };
    let n = match (a.tool_call_id, a.turn) {
        (Some(id), _) => {
            let mut items = select_item(&rec, id)?;
            for it in &mut items {
                it.agent = a.agent_id.map(str::to_string);
                it.agent_label = agent_label.clone();
            }
            // 호출 하나가 예산을 넘으면(거대한 Write) 그것도 본문 없이 — 화면이 크기를 말한다.
            apply_budget(&mut items, a.budget);
            return Ok(ChangeItems { items, unattributed_agents: 0, body_budget: a.budget });
        }
        (None, Some(n)) => n,
        (None, None) => unreachable!("checked above"),
    };
    let (metas, paths) = match sub_dir.as_deref() {
        Some(d) => {
            let unreadable = |e: std::io::Error| io_message("Read subagent records", &e);
            (read_agent_metas(d).map_err(unreadable)?, agent_transcripts(d).map_err(unreadable)?)
        }
        None => Default::default(),
    };
    let turns = agent_turns(&rec.items, &metas);
    let unattributed_agents = turns.values().filter(|t| t.is_none()).count();
    let mut agents = std::collections::BTreeMap::new();
    for (aid, t) in &turns {
        if *t != Some(n) {
            continue; // 다른 턴(또는 모르는 턴)의 에이전트 전사는 읽지 않는다
        }
        let Some(path) = paths.get(aid) else { continue };
        let sub = read_transcript(a.project, aid, path).map_err(|e| io_message("Read subagent transcript", &e))?;
        agents.insert(aid.clone(), sub.items);
    }
    let mut items = assemble_turn(&rec, n, &metas, &agents)?;
    apply_budget(&mut items, a.budget);
    Ok(ChangeItems { items, unattributed_agents, body_budget: a.budget })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    /// 실 세션 기록과 같은 꼴의 전사 — Edit(조각) · Write(전체 내용, 이전 없음) ·
    /// MultiEdit(조각 여럿) · 같은 파일을 두 번 고친 Edit · 수정 아닌 Read, 두 턴.
    /// (2026-12-15 실측: 이 저장소의 최근 전사 6개 + 서브에이전트 전사 30개에서 Edit
    /// 1,010 · Write 136 — Edit 입력은 old_string/new_string 조각, Write 는 content
    /// 전체, 줄 번호는 입력에 없다.)
    fn fixture() -> String {
        let sid = "11111111-2222-3333-4444-555555555555";
        let user = |text: &str| {
            serde_json::json!({"type":"user","sessionId":sid,"message":{"role":"user","content":text}})
        };
        let tool = |id: &str, name: &str, input: serde_json::Value| {
            serde_json::json!({"type":"assistant","sessionId":sid,"message":{"role":"assistant","content":[
                {"type":"tool_use","id":id,"name":name,"input":input}
            ]}})
        };
        [
            user("first"),
            tool("t-edit", "Edit", serde_json::json!({"file_path":"/w/a.ts","old_string":"let a = 1;\n","new_string":"let a = 2;\n"})),
            tool("t-read", "Read", serde_json::json!({"file_path":"/w/a.ts"})),
            tool("t-write", "Write", serde_json::json!({"file_path":"/w/new.md","content":"# new\nbody\n"})),
            tool("t-edit2", "Edit", serde_json::json!({"file_path":"/w/a.ts","old_string":"let a = 2;\n","new_string":"let a = 3;\n"})),
            user("second"),
            tool("t-multi", "MultiEdit", serde_json::json!({"file_path":"/w/b.ts","edits":[
                {"old_string":"x","new_string":"y"},{"old_string":"p","new_string":"q"}
            ]})),
            user("third — no tools"),
        ]
        .iter()
        .map(|v| v.to_string() + "\n")
        .collect()
    }

    fn recorded() -> Recorded {
        // Tests run in parallel — each call its own file (a shared one races).
        static N: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);
        let k = N.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        let path = std::env::temp_dir().join(format!("cw-change-items-{}-{k}.jsonl", std::process::id()));
        std::fs::File::create(&path).unwrap().write_all(fixture().as_bytes()).unwrap();
        let rec = read_transcript("/w", "11111111-2222-3333-4444-555555555555", &path).unwrap();
        let _ = std::fs::remove_file(&path);
        rec
    }

    #[test]
    fn an_item_address_gives_that_items_fragments_as_recorded() {
        let rec = recorded();
        let got = select_item(&rec, "t-edit").unwrap();
        assert_eq!(got.len(), 1);
        let d = &got[0].diffs;
        assert_eq!(d.len(), 1);
        assert_eq!(d[0].old_text.as_deref(), Some("let a = 1;\n"));
        assert_eq!(d[0].new_text, "let a = 2;\n");
        // Write: no prior text — the call's whole content.
        let w = select_item(&rec, "t-write").unwrap();
        assert_eq!(w[0].diffs[0].old_text, None);
        assert_eq!(w[0].diffs[0].new_text, "# new\nbody\n");
        // MultiEdit: one fragment per edit, same path.
        let m = select_item(&rec, "t-multi").unwrap();
        assert_eq!(m[0].diffs.len(), 2);
    }

    #[test]
    fn an_item_that_is_not_in_the_record_is_an_error_not_an_empty_list() {
        assert!(select_item(&recorded(), "gone").is_err());
    }

    #[test]
    fn a_turn_gives_its_edits_in_order_keeping_repeat_edits_of_a_file_and_dropping_reads() {
        let got = assemble_turn(&recorded(), 1, &Default::default(), &Default::default()).unwrap();
        let ids: Vec<&str> = got.iter().map(|c| c.tool_call_id.as_str()).collect();
        assert_eq!(ids, ["t-edit", "t-write", "t-edit2"]);
        assert!(got.windows(2).all(|w| w[0].seq < w[1].seq));
    }

    #[test]
    fn a_turn_without_edits_is_empty_but_an_unknown_turn_is_an_error() {
        let rec = recorded();
        assert_eq!(assemble_turn(&rec, 3, &Default::default(), &Default::default()).unwrap(), vec![]);
        assert!(assemble_turn(&rec, 9, &Default::default(), &Default::default()).is_err());
    }

    // ---- 턴의 서브에이전트 수정 ----

    use std::collections::BTreeMap;

    /// 매퍼를 거치지 않은 아이템(순수 함수 테스트용) — `edit` 이면 조각 하나.
    fn ti(id: &str, turn: u64, seq: u64, edit: bool) -> TimelineItem {
        let diffs = if edit {
            serde_json::json!([{"path": format!("/w/{id}.ts"), "old_text": "o", "new_text": "n"}])
        } else {
            serde_json::json!([])
        };
        serde_json::from_value(serde_json::json!({
            "session_id": "s", "tool_call_id": id, "turn": turn, "seq": seq, "kind": "edit",
            "title": id, "locations": [], "project_label": null, "diffs": diffs,
            "content_text": null, "raw_input": null, "agent_status": "completed",
            "write_status": "none", "revision": 1
        }))
        .unwrap()
    }
    fn meta(tool: &str, parent: Option<&str>, label: &str) -> Option<AgentMeta> {
        Some(AgentMeta {
            tool_use_id: Some(tool.into()),
            parent: parent.map(Into::into),
            label: Some(label.into()),
        })
    }

    /// 본 세션 턴 1: 수정 · Agent(A) · Agent(D) · Agent(F) · 수정, 턴 2: Agent(E).
    /// A 는 수정과 Agent(B) 를 하고, B(중첩)는 수정한다. C 는 meta 가 없다. D 는 읽기만
    /// 한다. F 는 fork — 본 세션의 `m-edit` 을 같은 id 로 다시 적고 자기 수정을 한다.
    fn session() -> (Recorded, BTreeMap<String, Option<AgentMeta>>, BTreeMap<String, Vec<TimelineItem>>) {
        let main = Recorded {
            items: vec![
                ti("m-edit", 1, 1, true),
                ti("m-agentA", 1, 2, false),
                ti("m-agentD", 1, 3, false),
                ti("m-agentF", 1, 4, false),
                ti("m-edit2", 1, 5, true),
                ti("m-agentE", 2, 6, false),
            ],
            turns: vec![1, 2],
        };
        let metas: BTreeMap<_, _> = [
            ("A", meta("m-agentA", None, "구현 A")),
            ("B", meta("a-agentB", Some("A"), "중첩 B")),
            ("C", None),
            ("D", meta("m-agentD", None, "읽기 D")),
            ("E", meta("m-agentE", None, "턴2 E")),
            ("F", meta("m-agentF", None, "fork F")),
        ]
        .into_iter()
        .map(|(k, v)| (k.to_string(), v))
        .collect();
        let agents: BTreeMap<_, _> = [
            // seq 순이 아닌 채로 — 모을 때 seq 순으로 둔다.
            ("A", vec![ti("a-agentB", 1, 3, false), ti("a-edit", 1, 1, true), ti("a-read", 1, 2, false)]),
            ("B", vec![ti("b-edit", 1, 1, true)]),
            ("D", vec![ti("d-read", 1, 1, false)]),
            ("F", vec![ti("m-edit", 1, 1, true), ti("f-edit", 1, 2, true)]),
        ]
        .into_iter()
        .map(|(k, v)| (k.to_string(), v))
        .collect();
        (main, metas, agents)
    }

    #[test]
    fn an_agent_belongs_to_the_turn_of_the_call_that_spawned_it_nested_ones_through_their_parent() {
        let (main, metas, _) = session();
        let t = agent_turns(&main.items, &metas);
        assert_eq!(t["A"], Some(1));
        assert_eq!(t["B"], Some(1), "nested: B's parent A was spawned in turn 1");
        assert_eq!(t["D"], Some(1));
        assert_eq!(t["E"], Some(2));
        assert_eq!(t["C"], None, "no meta → turn unknown");
    }

    #[test]
    fn a_broken_or_cyclic_chain_has_no_turn() {
        let metas: BTreeMap<_, _> = [
            ("X".to_string(), meta("t", Some("Y"), "x")),
            ("Y".to_string(), meta("t", Some("X"), "y")),
            ("Z".to_string(), meta("t", Some("gone"), "z")),
            ("W".to_string(), meta("not-in-main", None, "w")),
        ]
        .into_iter()
        .collect();
        let t = agent_turns(&[ti("t", 1, 1, false)], &metas);
        assert!(t.values().all(Option::is_none), "{t:?}");
    }

    #[test]
    fn a_turn_puts_its_agents_edits_right_after_the_call_that_spawned_them_in_time_order() {
        let (main, metas, agents) = session();
        // Only the turn-1 agents' transcripts are passed (what the command reads).
        let agents: BTreeMap<_, _> = agents.into_iter().filter(|(k, _)| k != "E").collect();
        let got = assemble_turn(&main, 1, &metas, &agents).unwrap();
        let rows: Vec<(&str, Option<&str>, Option<&str>)> = got
            .iter()
            .map(|c| (c.tool_call_id.as_str(), c.agent.as_deref(), c.agent_label.as_deref()))
            .collect();
        assert_eq!(
            rows,
            [
                ("m-edit", None, None),
                ("a-edit", Some("A"), Some("구현 A")),
                ("b-edit", Some("B"), Some("중첩 B")),
                // D only read; F's copy of m-edit is a fork replay — only its own edit.
                ("f-edit", Some("F"), Some("fork F")),
                ("m-edit2", None, None),
            ]
        );
    }

    #[test]
    fn a_turn_whose_only_edits_are_a_subagents_is_not_empty() {
        let main = Recorded { items: vec![ti("m-agent", 1, 1, false)], turns: vec![1] };
        let metas: BTreeMap<_, _> = [("A".to_string(), meta("m-agent", None, "a"))].into_iter().collect();
        let agents: BTreeMap<_, _> = [("A".to_string(), vec![ti("a-edit", 1, 1, true)])].into_iter().collect();
        let got = assemble_turn(&main, 1, &metas, &agents).unwrap();
        assert_eq!(got.len(), 1);
        assert_eq!(got[0].agent.as_deref(), Some("A"));
    }

    #[test]
    fn an_attributed_agent_whose_spawning_call_is_missing_is_still_listed_last() {
        let main = Recorded { items: vec![ti("m-edit", 1, 1, true)], turns: vec![1] };
        // B's parent A is in the turn but A's transcript lacks the call that spawned B.
        let metas: BTreeMap<_, _> = [
            ("A".to_string(), meta("m-edit", None, "a")),
            ("B".to_string(), meta("lost-call", Some("A"), "b")),
        ]
        .into_iter()
        .collect();
        let agents: BTreeMap<_, _> = [
            ("A".to_string(), vec![]),
            ("B".to_string(), vec![ti("b-edit", 1, 1, true)]),
        ]
        .into_iter()
        .collect();
        let got = assemble_turn(&main, 1, &metas, &agents).unwrap();
        let ids: Vec<&str> = got.iter().map(|c| c.tool_call_id.as_str()).collect();
        assert_eq!(ids, ["m-edit", "b-edit"]);
    }

    #[test]
    fn metas_are_read_per_agent_transcript_and_a_missing_meta_is_none() {
        let dir = std::env::temp_dir().join(format!("cw-agent-metas-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("agent-a1.jsonl"), "").unwrap();
        std::fs::write(
            dir.join("agent-a1.meta.json"),
            r#"{"agentType":"general-purpose","description":"구현","toolUseId":"toolu_1","spawnDepth":1}"#,
        )
        .unwrap();
        std::fs::write(dir.join("agent-a2.jsonl"), "").unwrap();
        std::fs::write(
            dir.join("agent-a2.meta.json"),
            r#"{"description":"중첩","toolUseId":"toolu_2","parentAgentId":"a1"}"#,
        )
        .unwrap();
        std::fs::write(dir.join("agent-old.jsonl"), "").unwrap(); // no meta (older CLI)
        let m = read_agent_metas(&dir).unwrap();
        let _ = std::fs::remove_dir_all(&dir);
        assert_eq!(m.len(), 3);
        assert_eq!(m["a1"], meta("toolu_1", None, "구현"));
        assert_eq!(m["a2"], meta("toolu_2", Some("a1"), "중첩"));
        assert_eq!(m["old"], None);
    }

    // ---- 실 기록 모양의 세션 폴더로 (T04 테스트 워커) ----
    //
    // 위 테스트들은 매퍼를 거치지 않은 아이템(`ti`)으로 순수 함수를 본다. 여기서는
    // 실제 Claude Code 기록과 같은 모양 — 본 전사 `<sid>.jsonl`, `<sid>/subagents/
    // agent-<id>.jsonl` + `agent-<id>.meta.json`(실측 키: agentType · description ·
    // toolUseId · parentAgentId · spawnDepth · isFork), 레코드마다 parentUuid · uuid ·
    // isSidechain · agentId · sessionId(= 본 세션) · toolUseResult(originalFile 포함),
    // fork 전사의 첫 줄 `fork-context-ref` — 을 디스크에 두고 매퍼부터 지난다.
    // 커맨드 본문은 AppHandle 을 받아 테스트에서 부를 수 없으므로, 턴 조회는 커맨드의
    // 순서(메타 읽기 → 귀속 → 그 턴 에이전트만 읽기 → 모으기)를 그대로 밟는다.

    const SID: &str = "0f1e2d3c-4b5a-6978-8796-a5b4c3d2e1f0";

    /// 레코드 한 줄을 실 기록 모양으로. `agent` 가 있으면 사이드체인(서브에이전트 전사).
    fn rec_line(kind: &str, agent: Option<&str>, message: serde_json::Value, extra: serde_json::Value) -> String {
        static U: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);
        let u = U.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        let mut v = serde_json::json!({
            "parentUuid": format!("p-{u}"), "uuid": format!("u-{u}"), "type": kind,
            "isSidechain": agent.is_some(), "sessionId": SID, "session_id": SID,
            "cwd": "/w", "gitBranch": "main", "version": "2.1.0", "userType": "external",
            "timestamp": "2026-12-15T00:00:00.000Z", "message": message,
        });
        if let Some(a) = agent {
            v["agentId"] = a.into();
        }
        if let serde_json::Value::Object(m) = extra {
            for (k, x) in m {
                v[k] = x;
            }
        }
        v.to_string() + "\n"
    }
    fn prompt(agent: Option<&str>, text: &str) -> String {
        rec_line("user", agent, serde_json::json!({"role":"user","content":text}), serde_json::json!({}))
    }
    /// assistant tool_use + 그 tool_result(실 기록처럼 toolUseResult 에 파일 전체를 싣는다).
    fn call(agent: Option<&str>, id: &str, name: &str, input: serde_json::Value) -> String {
        let a = rec_line(
            "assistant",
            agent,
            serde_json::json!({"model":"claude-opus","id":format!("msg_{id}"),"type":"message","role":"assistant",
                "content":[{"type":"tool_use","id":id,"name":name,"input":input,"caller":{"type":"direct"}}],
                "stop_reason":"tool_use","usage":{"input_tokens":1,"output_tokens":1}}),
            serde_json::json!({"requestId":"req_1"}),
        );
        let r = rec_line(
            "user",
            agent,
            serde_json::json!({"role":"user","content":[{"tool_use_id":id,"type":"tool_result",
                "content":"SECRET-TOOL-RESULT-BODY"}]}),
            serde_json::json!({"toolUseResult":{"filePath":"/w/x","oldString":"o","newString":"n",
                "originalFile":"SECRET-ORIGINAL-FILE-BODY","structuredPatch":[],"userModified":false,"replaceAll":false},
                "sourceToolAssistantUUID":"x"}),
        );
        a + &r
    }
    fn edit(agent: Option<&str>, id: &str, path: &str, old: &str, new: &str) -> String {
        call(agent, id, "Edit", serde_json::json!({"file_path":path,"old_string":old,"new_string":new,"replace_all":false}))
    }
    fn spawn(agent: Option<&str>, id: &str, desc: &str) -> String {
        call(agent, id, "Agent", serde_json::json!({"description":desc,"prompt":"do it","subagent_type":"general-purpose"}))
    }

    /// 세션 폴더 하나. 본 세션:
    ///  턴 1: Edit m-e1 · Agent m-ag-A · Agent m-ag-F(fork) · Edit m-e2
    ///  턴 2: Read 만 · 턴 3: Agent m-ag-S(수정은 서브에이전트만) · 턴 4: 도구 없음
    /// 서브에이전트: A(수정 a-e1 · Agent a-ag-B · 수정 a-e2) · B(중첩 2단 — A 가 띄움, 수정 b-e1)
    /// · F(fork — 본 세션의 m-e1 과 자기를 띄운 m-ag-F 를 같은 id 로 다시 적고, 자기 수정 f-e1)
    /// · S(수정 s-e1) · N(meta 없음 — 옛 CLI, 수정 n-e1).
    struct Fixture {
        dir: std::path::PathBuf,
    }
    impl Drop for Fixture {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.dir);
        }
    }
    impl Fixture {
        fn main(&self) -> std::path::PathBuf {
            self.dir.join(format!("{SID}.jsonl"))
        }
        fn sub(&self) -> std::path::PathBuf {
            self.dir.join(SID).join("subagents")
        }
    }
    fn session_dir() -> Fixture {
        static N: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);
        let k = N.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        let dir = std::env::temp_dir().join(format!("cw-turn-record-{}-{k}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let f = Fixture { dir };
        std::fs::create_dir_all(f.sub()).unwrap();
        let main = [
            prompt(None, "one"),
            edit(None, "m-e1", "/w/a.ts", "let a = 1;\n", "let a = 2;\n"),
            spawn(None, "m-ag-A", "구현 A"),
            spawn(None, "m-ag-F", "fork F"),
            edit(None, "m-e2", "/w/a.ts", "let a = 2;\n", "let a = 3;\n"),
            prompt(None, "two"),
            call(None, "m-read", "Read", serde_json::json!({"file_path":"/w/a.ts"})),
            prompt(None, "three"),
            spawn(None, "m-ag-S", "서브만"),
            prompt(None, "four — no tools"),
        ]
        .concat();
        std::fs::write(f.main(), main).unwrap();
        let agent = |aid: &str, meta: Option<serde_json::Value>, body: String| {
            std::fs::write(f.sub().join(format!("agent-{aid}.jsonl")), body).unwrap();
            if let Some(m) = meta {
                std::fs::write(f.sub().join(format!("agent-{aid}.meta.json")), m.to_string()).unwrap();
            }
        };
        agent(
            "aA",
            Some(serde_json::json!({"agentType":"general-purpose","description":"구현 A","toolUseId":"m-ag-A","spawnDepth":1})),
            [
                prompt(Some("aA"), "do it"),
                edit(Some("aA"), "a-e1", "/w/b.ts", "b1\n", "b2\n"),
                spawn(Some("aA"), "a-ag-B", "중첩 B"),
                edit(Some("aA"), "a-e2", "/w/b.ts", "b2\n", "b3\n"),
            ]
            .concat(),
        );
        agent(
            "aB",
            Some(serde_json::json!({"agentType":"Explore","description":"중첩 B","toolUseId":"a-ag-B","parentAgentId":"aA","spawnDepth":2})),
            [prompt(Some("aB"), "nested"), edit(Some("aB"), "b-e1", "/w/c.ts", "c1\n", "c2\n")].concat(),
        );
        agent(
            "aF",
            Some(serde_json::json!({"agentType":"fork","isFork":true,"description":"fork F","toolUseId":"m-ag-F","spawnDepth":1})),
            [
                serde_json::json!({"type":"fork-context-ref","agentId":"aF"}).to_string() + "\n",
                prompt(Some("aF"), "one"),
                edit(Some("aF"), "m-e1", "/w/a.ts", "let a = 1;\n", "let a = 2;\n"), // 부모의 재기록
                spawn(Some("aF"), "m-ag-F", "fork F"),                                // 자기를 띄운 호출의 재기록
                edit(Some("aF"), "f-e1", "/w/f.ts", "f1\n", "f2\n"),
            ]
            .concat(),
        );
        agent(
            "aS",
            Some(serde_json::json!({"agentType":"general-purpose","description":"서브만","toolUseId":"m-ag-S","spawnDepth":1})),
            [prompt(Some("aS"), "only"), edit(Some("aS"), "s-e1", "/w/s.ts", "s1\n", "s2\n")].concat(),
        );
        agent("aN", None, [prompt(Some("aN"), "old"), edit(Some("aN"), "n-e1", "/w/n.ts", "n1\n", "n2\n")].concat());
        f
    }

    /// 턴 조회 — 커맨드 본문(`change_items_in`) 그대로.
    fn turn_lookup(f: &Fixture, n: u64) -> Result<ChangeItems, String> {
        let a = Lookup { project: "/w", uuid: SID, agent_id: None, tool_call_id: None, turn: Some(n), budget: CHANGE_BODY_BUDGET };
        change_items_in(&a, Some(&f.main()), || Ok(None))
    }
    fn rows(c: &ChangeItems) -> Vec<(String, Option<String>)> {
        c.items.iter().map(|i| (i.tool_call_id.clone(), i.agent.clone())).collect()
    }
    fn row(id: &str, agent: Option<&str>) -> (String, Option<String>) {
        (id.to_string(), agent.map(str::to_string))
    }

    #[test]
    fn a_recorded_turn_lists_main_and_subagent_edits_in_spawn_order_nested_two_deep() {
        let f = session_dir();
        let got = turn_lookup(&f, 1).unwrap();
        assert_eq!(
            rows(&got),
            [
                row("m-e1", None),
                row("a-e1", Some("aA")),
                row("b-e1", Some("aB")), // 중첩 2단 — A 의 a-ag-B 바로 뒤
                row("a-e2", Some("aA")),
                row("f-e1", Some("aF")), // fork 의 재기록(m-e1) 은 빠지고 자기 수정만
                row("m-e2", None),
            ]
        );
        assert_eq!(got.items[1].agent_label.as_deref(), Some("구현 A"));
        assert_eq!(got.items[2].agent_label.as_deref(), Some("중첩 B"));
        // 조각은 그 호출의 문자열 그대로.
        assert_eq!(got.items[2].diffs[0].old_text.as_deref(), Some("c1\n"));
        assert_eq!(got.items[2].diffs[0].new_text, "c2\n");
    }

    #[test]
    fn a_fork_replaying_its_parents_tool_use_does_not_make_that_edit_its_own_or_list_it_twice() {
        let f = session_dir();
        let got = turn_lookup(&f, 1).unwrap();
        let m_e1: Vec<_> = got.items.iter().filter(|i| i.tool_call_id == "m-e1").collect();
        assert_eq!(m_e1.len(), 1, "{:?}", rows(&got));
        assert_eq!(m_e1[0].agent, None, "the replayed call stays the session's own edit");
        let mut ids: Vec<&str> = got.items.iter().map(|i| i.tool_call_id.as_str()).collect();
        let n = ids.len();
        ids.sort();
        ids.dedup();
        assert_eq!(ids.len(), n, "a tool call id appears once");
    }

    #[test]
    fn a_recorded_turn_whose_edits_are_only_a_subagents_lists_them() {
        let f = session_dir();
        assert_eq!(rows(&turn_lookup(&f, 3).unwrap()), [row("s-e1", Some("aS"))]);
    }

    #[test]
    fn a_recorded_turn_counts_the_agent_records_it_could_not_place() {
        let f = session_dir();
        // aN has no meta — counted, and its edit appears in no turn.
        for n in 1..=4 {
            let got = turn_lookup(&f, n).unwrap();
            assert_eq!(got.unattributed_agents, 1, "turn {n}");
            assert!(got.items.iter().all(|i| i.tool_call_id != "n-e1"));
        }
    }

    #[test]
    fn a_recorded_turn_without_edits_is_empty_and_an_unknown_turn_is_an_error() {
        let f = session_dir();
        assert!(turn_lookup(&f, 2).unwrap().items.is_empty(), "read-only turn");
        assert!(turn_lookup(&f, 4).unwrap().items.is_empty(), "no-tool turn");
        assert_eq!(turn_lookup(&f, 9).err().as_deref(), Some("Turn not found in the transcript"));
    }

    #[test]
    fn an_item_is_found_in_its_own_transcript_and_a_subagents_item_only_in_the_agents() {
        let f = session_dir();
        let main = read_transcript("/w", SID, &f.main()).unwrap();
        let got = select_item(&main, "m-e2").unwrap();
        assert_eq!(got[0].diffs[0].old_text.as_deref(), Some("let a = 2;\n"));
        assert_eq!(got[0].turn, 1);
        // A subagent's edit is not in the session's transcript: asking there is an error,
        // asking the agent's transcript finds it.
        assert!(select_item(&main, "b-e1").is_err());
        let b = read_transcript("/w", "aB", &f.sub().join("agent-aB.jsonl")).unwrap();
        let got = select_item(&b, "b-e1").unwrap();
        assert_eq!((got[0].diffs[0].path.to_str(), got[0].diffs[0].new_text.as_str()), (Some("/w/c.ts"), "c2\n"));
        assert_eq!(select_item(&main, "gone"), Err("Timeline item not found in the transcript"));
    }

    #[test]
    fn the_answer_carries_only_the_fragments_not_the_records_other_bodies() {
        let f = session_dir();
        let main = read_transcript("/w", SID, &f.main()).unwrap();
        let item = ChangeItems { items: select_item(&main, "m-e1").unwrap(), unattributed_agents: 0, body_budget: 0 };
        let turn = turn_lookup(&f, 1).unwrap();
        for answer in [serde_json::to_value(&item).unwrap(), serde_json::to_value(&turn).unwrap()] {
            let text = answer.to_string();
            assert!(!text.contains("SECRET"), "a body leaked: {text}");
            for it in answer["items"].as_array().unwrap() {
                let mut keys: Vec<&str> = it.as_object().unwrap().keys().map(String::as_str).collect();
                keys.sort();
                keys.retain(|k| !matches!(*k, "agent" | "agent_label"));
                assert_eq!(keys, ["diffs", "seq", "title", "tool_call_id", "turn"]);
            }
        }
    }

    #[test]
    fn an_id_that_could_leave_the_record_folder_is_not_a_safe_id() {
        // The command's guard for `uuid` and `agent_id` (both become path pieces).
        for bad in ["../x", "..", "a/b", "a\\b", "", "agent-a.jsonl"] {
            assert!(!core_lib::snapshot::is_safe_uuid(bad), "{bad:?}");
        }
        assert!(core_lib::snapshot::is_safe_uuid(SID));
        assert!(core_lib::snapshot::is_safe_uuid("a92241e43e1eadad4"));
    }

    /// 결함 재현(고치지 않음 — 보고): 워크플로가 띄운 서브에이전트의 기록은
    /// `subagents/workflows/wf_<id>/agent-<id>.{jsonl,meta.json}` 에 있다(실측: 메타 6,129개 중
    /// 214개, 전부 workflow-subagent). `read_agent_metas` 는 `subagents/` 한 층만 읽으므로
    /// 이 기록은 귀속되지도, "빠졌다"고 세어지지도 않는다 — 무음 유실.
    #[test]
    fn a_workflow_agents_record_is_counted_as_left_out_when_it_cannot_be_placed() {
        let f = session_dir();
        let wf = f.sub().join("workflows").join("wf_0a1b2c3d-e4f");
        std::fs::create_dir_all(&wf).unwrap();
        std::fs::write(wf.join("agent-aW.jsonl"), edit(Some("aW"), "w-e1", "/w/w.ts", "w1\n", "w2\n")).unwrap();
        std::fs::write(wf.join("agent-aW.meta.json"), r#"{"agentType":"workflow-subagent","spawnDepth":1}"#).unwrap();
        // aN (no meta) + aW (workflow) — both are records the turn could not place.
        assert_eq!(turn_lookup(&f, 1).unwrap().unattributed_agents, 2);
    }

    // ---- K3: 커맨드 본문(경로를 인자로 받는 함수)을 직접 부른다 ----

    fn lookup<'a>(agent: Option<&'a str>, item: Option<&'a str>, turn: Option<u64>) -> Lookup<'a> {
        Lookup { project: "/w", uuid: SID, agent_id: agent, tool_call_id: item, turn, budget: CHANGE_BODY_BUDGET }
    }

    #[test]
    fn the_body_answers_a_turn_from_the_session_folder() {
        let f = session_dir();
        let got = change_items_in(&lookup(None, None, Some(3)), Some(&f.main()), || Ok(None)).unwrap();
        assert_eq!(rows(&got), [row("s-e1", Some("aS"))]);
        assert_eq!(got.unattributed_agents, 1);
    }

    #[test]
    fn a_turn_never_takes_an_agent_of_another_turn_even_when_handed_one() {
        let f = session_dir();
        let rec = read_transcript("/w", SID, &f.main()).unwrap();
        let metas = read_agent_metas(&f.sub()).unwrap();
        // aS belongs to turn 3 — handed to turn 1 it must still stay out.
        let mut agents = BTreeMap::new();
        for aid in ["aA", "aB", "aF", "aS"] {
            let path = f.sub().join(format!("agent-{aid}.jsonl"));
            agents.insert(aid.to_string(), read_transcript("/w", aid, &path).unwrap().items);
        }
        let got = assemble_turn(&rec, 1, &metas, &agents).unwrap();
        assert!(got.iter().all(|c| c.tool_call_id != "s-e1"), "{:?}", got.iter().map(|c| &c.tool_call_id).collect::<Vec<_>>());
    }

    #[test]
    fn without_a_transcript_the_body_falls_back_to_the_snapshot_and_without_both_it_says_so() {
        let snap = || Ok(Some(Recorded { items: vec![ti("s-1", 1, 1, true)], turns: vec![1] }));
        let got = change_items_in(&lookup(None, Some("s-1"), None), None, snap).unwrap();
        assert_eq!(got.items[0].tool_call_id, "s-1");
        let err = change_items_in(&lookup(None, Some("s-1"), None), None, || Ok(None)).unwrap_err();
        assert_eq!(err, "Session transcript not found");
    }

    #[test]
    fn a_subagent_item_without_its_transcript_is_an_error() {
        let f = session_dir();
        let err = change_items_in(&lookup(Some("aGone"), Some("x"), None), Some(&f.main()), || Ok(None)).unwrap_err();
        assert_eq!(err, "Subagent transcript not found");
    }

    #[test]
    fn a_bad_address_is_refused_before_anything_is_read() {
        for (l, why) in [
            (lookup(None, None, None), "neither item nor turn"),
            (lookup(None, Some("x"), Some(1)), "both"),
            (lookup(Some("aA"), None, Some(1)), "agent with a turn"),
            (Lookup { uuid: "../x", ..lookup(None, Some("x"), None) }, "unsafe uuid"),
            (lookup(Some("../x"), Some("x"), None), "unsafe agent"),
        ] {
            assert!(change_items_in(&l, None, || panic!("read for {why}")).is_err(), "{why}");
        }
    }

    // ---- K1: 서브에이전트 폴더 — 없음(정상)과 읽기 실패(에러)를 가른다 ----

    #[test]
    fn a_session_without_a_subagent_folder_has_no_agents() {
        let f = session_dir();
        std::fs::remove_dir_all(f.sub()).unwrap();
        let got = turn_lookup(&f, 1).unwrap();
        assert_eq!(rows(&got), [row("m-e1", None), row("m-e2", None)]);
        assert_eq!(got.unattributed_agents, 0);
    }

    #[test]
    fn an_unreadable_subagent_folder_is_an_error_not_an_empty_turn() {
        use std::os::unix::fs::PermissionsExt;
        let f = session_dir();
        std::fs::set_permissions(f.sub(), std::fs::Permissions::from_mode(0o000)).unwrap();
        let got = turn_lookup(&f, 1);
        std::fs::set_permissions(f.sub(), std::fs::Permissions::from_mode(0o755)).unwrap();
        let err = got.expect_err("an unreadable folder must not read as \"no subagents\"");
        assert!(err.starts_with("Read subagent records"), "{err}");
    }

    // ---- K5: workflows/ 아래의 서브에이전트 기록 ----

    /// 세션 폴더 + 워크플로 에이전트 하나(`subagents/workflows/wf_x/agent-<aid>`).
    fn with_workflow_agent(f: &Fixture, aid: &str, meta: serde_json::Value) {
        let wf = f.sub().join("workflows").join("wf_0a1b2c3d-e4f");
        std::fs::create_dir_all(&wf).unwrap();
        std::fs::write(wf.join(format!("agent-{aid}.jsonl")), edit(Some(aid), &format!("{aid}-e1"), "/w/w.ts", "w1\n", "w2\n"))
            .unwrap();
        std::fs::write(wf.join(format!("agent-{aid}.meta.json")), meta.to_string()).unwrap();
    }

    #[test]
    fn a_workflow_agent_with_a_spawning_call_is_placed_in_its_turn() {
        let f = session_dir();
        with_workflow_agent(&f, "aW", serde_json::json!({"agentType":"workflow-subagent","toolUseId":"m-ag-S","description":"wf"}));
        let got = turn_lookup(&f, 3).unwrap();
        assert_eq!(rows(&got), [row("s-e1", Some("aS")), row("aW-e1", Some("aW"))]);
        assert_eq!(got.unattributed_agents, 1, "only aN");
    }

    #[test]
    fn a_workflow_agents_item_is_found_by_its_agent_id() {
        let f = session_dir();
        with_workflow_agent(&f, "aW", serde_json::json!({"agentType":"workflow-subagent"}));
        let a = Lookup { project: "/w", uuid: SID, agent_id: Some("aW"), tool_call_id: Some("aW-e1"), turn: None, budget: CHANGE_BODY_BUDGET };
        let got = change_items_in(&a, Some(&f.main()), || Ok(None)).unwrap();
        assert_eq!(got.items[0].diffs[0].new_text, "w2\n");
    }

    // ---- K6: 서브에이전트 항목을 항목으로 열어도 누가 한 수정인지 싣는다 ----

    #[test]
    fn a_subagents_item_opened_by_itself_says_whose_it_is() {
        let f = session_dir();
        let a = Lookup { project: "/w", uuid: SID, agent_id: Some("aB"), tool_call_id: Some("b-e1"), turn: None, budget: CHANGE_BODY_BUDGET };
        let got = change_items_in(&a, Some(&f.main()), || Ok(None)).unwrap();
        assert_eq!((got.items[0].agent.as_deref(), got.items[0].agent_label.as_deref()), (Some("aB"), Some("중첩 B")));
        // The session's own item stays unattributed to any agent.
        let m = Lookup { agent_id: None, tool_call_id: Some("m-e1"), ..a };
        let got = change_items_in(&m, Some(&f.main()), || Ok(None)).unwrap();
        assert_eq!(got.items[0].agent, None);
    }

    // ---- K2: 턴 응답의 본문 예산 ----

    fn sized(id: &str, agent: Option<&str>, bodies: &[usize]) -> ChangeItem {
        ChangeItem {
            tool_call_id: id.into(),
            turn: 1,
            seq: 1,
            title: format!("Edit /w/{id}"),
            diffs: bodies
                .iter()
                .enumerate()
                .map(|(i, n)| core_lib::FileDiff {
                    path: format!("/w/{id}-{i}.ts").into(),
                    old_text: Some("o".repeat(*n / 2)),
                    new_text: "n".repeat(*n - *n / 2),
                })
                .collect(),
            agent: agent.map(Into::into),
            agent_label: None,
            deferred: false,
            paths: vec![],
            body_bytes: None,
        }
    }

    #[test]
    fn bodies_fill_the_budget_in_order_and_from_the_first_call_over_it_only_addresses_are_sent() {
        let mut items = vec![
            sized("c1", None, &[40]),
            sized("c2", Some("aA"), &[30, 20]), // 40 + 50 = 90 ≤ 100
            sized("c3", None, &[15]),           // 105 > 100 → deferred, and so is every call after
            sized("c4", None, &[1]),
        ];
        apply_budget(&mut items, 100);
        let state: Vec<(&str, bool, usize)> =
            items.iter().map(|c| (c.tool_call_id.as_str(), c.deferred, c.diffs.len())).collect();
        assert_eq!(state, [("c1", false, 1), ("c2", false, 2), ("c3", true, 0), ("c4", true, 0)]);
        // A deferred call keeps its address, files, order and who — not its bodies.
        assert_eq!(items[2].paths, [std::path::PathBuf::from("/w/c3-0.ts")]);
        assert_eq!(items[2].body_bytes, Some(15));
        assert_eq!(items[1].agent.as_deref(), Some("aA"));
    }

    #[test]
    fn a_calls_fragments_are_sent_or_deferred_together() {
        let mut items = vec![sized("c1", None, &[60, 60])];
        apply_budget(&mut items, 100);
        assert!(items[0].deferred);
        assert_eq!(items[0].paths.len(), 2);
        assert!(items[0].diffs.is_empty());
    }

    #[test]
    fn a_turn_answer_is_held_to_the_budget_and_says_it() {
        let f = session_dir();
        let got = turn_lookup(&f, 1).unwrap();
        assert_eq!(got.body_budget, CHANGE_BODY_BUDGET);
        assert!(got.items.iter().all(|c| !c.deferred), "the fixture is small");
        let wire = serde_json::to_value(&got).unwrap();
        assert!(wire["items"][0].get("deferred").is_none(), "unset flags stay off the wire");
    }

    // ---- P2: the budget held on the real lookup paths (transcript and snapshot) ----

    fn assert_deferred(c: &ChangeItem) {
        assert!(c.deferred, "{} should be deferred", c.tool_call_id);
        assert!(c.diffs.is_empty(), "{}: no fragment bodies", c.tool_call_id);
        assert!(!c.paths.is_empty() && c.body_bytes.is_some(), "{}: address, files, size stay", c.tool_call_id);
    }

    #[test]
    fn a_turn_read_from_the_transcript_defers_every_call_from_the_first_over_the_budget() {
        let f = session_dir();
        // m-e1 = 22 bytes, a-e1 = 6 → 28 ≤ 30; b-e1 (+6) passes it.
        let a = Lookup { budget: 30, ..lookup(None, None, Some(1)) };
        let got = change_items_in(&a, Some(&f.main()), || Ok(None)).unwrap();
        assert_eq!(got.body_budget, 30);
        assert_eq!(rows(&got)[..3], [row("m-e1", None), row("a-e1", Some("aA")), row("b-e1", Some("aB"))]);
        assert!(!got.items[0].deferred && !got.items[1].deferred);
        got.items[2..].iter().for_each(assert_deferred);
        assert_eq!(got.items[2].paths, [std::path::PathBuf::from("/w/c.ts")]);
        assert_eq!(got.items[2].body_bytes, Some(6));
    }

    #[test]
    fn an_item_read_from_the_transcript_over_the_budget_is_deferred() {
        let f = session_dir();
        let a = Lookup { budget: 10, ..lookup(None, Some("m-e1"), None) };
        let got = change_items_in(&a, Some(&f.main()), || Ok(None)).unwrap();
        assert_deferred(&got.items[0]);
        assert_eq!(got.items[0].body_bytes, Some(22));
    }

    #[test]
    fn the_snapshot_path_holds_the_budget_too() {
        let snap = || Ok(Some(Recorded { items: vec![ti("s-1", 1, 1, true), ti("s-2", 1, 2, true)], turns: vec![1] }));
        // Each fragment is "o" + "n" = 2 bytes.
        let turn = change_items_in(&Lookup { budget: 3, ..lookup(None, None, Some(1)) }, None, snap).unwrap();
        assert!(!turn.items[0].deferred);
        assert_deferred(&turn.items[1]);
        let item = change_items_in(&Lookup { budget: 1, ..lookup(None, Some("s-1"), None) }, None, snap).unwrap();
        assert_deferred(&item.items[0]);
    }
}
