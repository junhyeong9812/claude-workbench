//! 저장 스냅샷·원문 detail·세션 CRUD 커맨드 — P5 B-c 분할. 절단은 IPC 반환
//! 경계만(P1 계약 — cap_content는 timeline 소유).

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

/// 메모리 1단계 B: 완료 서브에이전트의 아이템 본문 — 펼칠 때만 조회한다.
///
/// 폴 payload는 완료 에이전트의 메타(진행도·상태)만 싣는다(`SubagentFrame`).
/// 본문의 정본은 `<uuid>/subagents/agent-<id>.jsonl`이므로 여기서 그때그때
/// 재파싱한다 — `claude_item_detail`과 같은 lazy 패턴이고, 절단도 같은 IPC
/// 경계 규칙(`cap_content`)을 따른다.
#[tauri::command]
pub async fn claude_subagent_items(
    project: String,
    uuid: String,
    agent_id: String,
) -> Result<Vec<TimelineItem>, AppError> {
    // uuid·agent_id 둘 다 경로 조각이 된다 — 커맨드 경계에서 형식을 못박는다
    // (`claude_item_detail`과 동일한 방어선).
    if !core_lib::snapshot::is_safe_uuid(&uuid) || !core_lib::snapshot::is_safe_uuid(&agent_id) {
        return Err(AppError::new("Invalid session id"));
    }
    tauri::async_runtime::spawn_blocking(move || {
        let root = core_lib::jsonl::claude_projects_root()
            .ok_or_else(|| AppError::new("Cannot locate the Claude projects root"))?;
        let jsonl = core_lib::jsonl::find_session_jsonl(&root, &uuid)
            .map_err(|e| AppError::new(io_message("Locate transcript", &e)))?
            .ok_or_else(|| AppError::new("Session transcript not found"))?;
        // 폴 루프와 동일한 규칙: <jsonl stem>/subagents/agent-<id>.jsonl.
        let path = jsonl
            .with_extension("")
            .join("subagents")
            .join(format!("agent-{agent_id}.jsonl"));
        if !path.is_file() {
            return Err(AppError::new("Subagent transcript not found"));
        }
        let mut st = core_lib::jsonl::SessionTail::new(project, agent_id, path);
        st.poll().map_err(|e| AppError::new(io_message("Read subagent transcript", &e)))?;
        let mut items = st.timeline().items().to_vec();
        super::timeline::cap_content(&mut items);
        Ok(items)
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
}

/// 리뷰 탭이 가리키는 변경의 주소 — 항목 하나, 또는 한 턴.
#[derive(Debug, Clone, Copy, PartialEq)]
enum ChangeAddr<'a> {
    Item(&'a str),
    Turn(u64),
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

/// 주소가 가리키는 수정들을 고른다 (순수).
///
/// - 항목: 그 tool_call 하나(조각이 없어도 돌려준다 — "수정 조각이 없다"를 화면이
///   말하게). 기록에 없으면 오류.
/// - 턴: 그 턴의 조각 있는 아이템을 seq 순으로. 턴이 기록에 아예 없으면 오류 —
///   "수정 없음"(빈 목록)과 "찾지 못함"을 화면이 구분해 말해야 한다(무음 유실 금지).
fn select_changes(rec: &Recorded, addr: ChangeAddr<'_>) -> Result<Vec<ChangeItem>, &'static str> {
    let to_change = |it: &TimelineItem| ChangeItem {
        tool_call_id: it.tool_call_id.clone(),
        turn: it.turn,
        seq: it.seq,
        title: it.title.clone(),
        diffs: it.diffs.clone(),
    };
    match addr {
        ChangeAddr::Item(id) => rec
            .items
            .iter()
            .find(|i| i.tool_call_id == id)
            .map(|it| vec![to_change(it)])
            .ok_or("Timeline item not found in the transcript"),
        ChangeAddr::Turn(n) => {
            let known = rec.turns.contains(&n) || rec.items.iter().any(|i| i.turn == n);
            if !known {
                return Err("Turn not found in the transcript");
            }
            let mut out: Vec<ChangeItem> = rec
                .items
                .iter()
                .filter(|i| i.turn == n && !i.diffs.is_empty())
                .map(to_change)
                .collect();
            out.sort_by_key(|c| c.seq);
            Ok(out)
        }
    }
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
/// `tool_call_id` 와 `turn` 은 정확히 하나만 준다. 서브에이전트의 턴 묶음은 받지
/// 않는다(서브에이전트 전사의 턴은 부모 턴과 번호가 다르다).
#[tauri::command]
pub async fn claude_change_items(
    app: AppHandle,
    project: String,
    uuid: String,
    agent_id: Option<String>,
    tool_call_id: Option<String>,
    turn: Option<u64>,
) -> Result<Vec<ChangeItem>, AppError> {
    // uuid·agent_id 는 경로 조각이 된다 — claude_item_detail 과 같은 방어선.
    if !core_lib::snapshot::is_safe_uuid(&uuid)
        || agent_id.as_deref().is_some_and(|a| !core_lib::snapshot::is_safe_uuid(a))
    {
        return Err(AppError::new("Invalid session id"));
    }
    if tool_call_id.is_some() == turn.is_some() || (agent_id.is_some() && turn.is_some()) {
        return Err(AppError::new("Invalid change address"));
    }
    tauri::async_runtime::spawn_blocking(move || {
        let root = core_lib::jsonl::claude_projects_root();
        let jsonl = match &root {
            Some(r) => core_lib::jsonl::find_session_jsonl(r, &uuid)
                .map_err(|e| AppError::new(io_message("Locate transcript", &e)))?,
            None => None,
        };
        let rec = if let Some(aid) = &agent_id {
            let jsonl = jsonl.ok_or_else(|| AppError::new("Session transcript not found"))?;
            let path = jsonl
                .with_extension("")
                .join("subagents")
                .join(format!("agent-{aid}.jsonl"));
            if !path.is_file() {
                return Err(AppError::new("Subagent transcript not found"));
            }
            read_transcript(&project, aid, &path)
                .map_err(|e| AppError::new(io_message("Read subagent transcript", &e)))?
        } else if let Some(path) = jsonl {
            read_transcript(&project, &uuid, &path)
                .map_err(|e| AppError::new(io_message("Read transcript", &e)))?
        } else {
            let base = app
                .path()
                .app_data_dir()
                .map_err(|_| AppError::new("Cannot resolve app data directory"))?;
            let snap = core_lib::snapshot::load(&base, &project, &uuid)
                .ok_or_else(|| AppError::new("Session transcript not found"))?;
            Recorded { turns: snap.turns.iter().map(|(k, _)| *k).collect(), items: snap.items }
        };
        let addr = match (&tool_call_id, turn) {
            (Some(id), _) => ChangeAddr::Item(id),
            (None, Some(n)) => ChangeAddr::Turn(n),
            (None, None) => unreachable!("checked above"),
        };
        select_changes(&rec, addr).map_err(AppError::new)
    })
    .await
    .map_err(|_| AppError::new("Change lookup task failed"))?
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
        let path = std::env::temp_dir().join(format!("cw-change-items-{}.jsonl", std::process::id()));
        std::fs::File::create(&path).unwrap().write_all(fixture().as_bytes()).unwrap();
        let rec = read_transcript("/w", "11111111-2222-3333-4444-555555555555", &path).unwrap();
        let _ = std::fs::remove_file(&path);
        rec
    }

    #[test]
    fn an_item_address_gives_that_items_fragments_as_recorded() {
        let rec = recorded();
        let got = select_changes(&rec, ChangeAddr::Item("t-edit")).unwrap();
        assert_eq!(got.len(), 1);
        let d = &got[0].diffs;
        assert_eq!(d.len(), 1);
        assert_eq!(d[0].old_text.as_deref(), Some("let a = 1;\n"));
        assert_eq!(d[0].new_text, "let a = 2;\n");
        // Write: no prior text — the call's whole content.
        let w = select_changes(&rec, ChangeAddr::Item("t-write")).unwrap();
        assert_eq!(w[0].diffs[0].old_text, None);
        assert_eq!(w[0].diffs[0].new_text, "# new\nbody\n");
        // MultiEdit: one fragment per edit, same path.
        let m = select_changes(&rec, ChangeAddr::Item("t-multi")).unwrap();
        assert_eq!(m[0].diffs.len(), 2);
    }

    #[test]
    fn an_item_that_is_not_in_the_record_is_an_error_not_an_empty_list() {
        assert!(select_changes(&recorded(), ChangeAddr::Item("gone")).is_err());
    }

    #[test]
    fn a_turn_gives_its_edits_in_order_keeping_repeat_edits_of_a_file_and_dropping_reads() {
        let got = select_changes(&recorded(), ChangeAddr::Turn(1)).unwrap();
        let ids: Vec<&str> = got.iter().map(|c| c.tool_call_id.as_str()).collect();
        assert_eq!(ids, ["t-edit", "t-write", "t-edit2"]);
        assert!(got.windows(2).all(|w| w[0].seq < w[1].seq));
    }

    #[test]
    fn a_turn_without_edits_is_empty_but_an_unknown_turn_is_an_error() {
        let rec = recorded();
        assert_eq!(select_changes(&rec, ChangeAddr::Turn(3)).unwrap(), vec![]);
        assert!(select_changes(&rec, ChangeAddr::Turn(9)).is_err());
    }
}
