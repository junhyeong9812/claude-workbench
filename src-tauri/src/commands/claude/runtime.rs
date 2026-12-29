//! 세션 수명·드라이버 전이(멀티윈도우 미러, P6) — P5 B-c 분할: 전이표는
//! [`ClaudeRuntime`] 순수 메서드(B-b), 커맨드는 그 호출 + 락 해제 후 부수효과.

use std::collections::{HashMap, HashSet};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

use core_lib::live::LiveProbe;
use core_lib::past::{OpenCheck, Refusal};
use core_lib::SessionManager;
use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, State, Window};

use crate::commands::{io_message, AppError};

/// One live Claude session shared across windows (multiwindow mirror, P6). A
/// session is ONE PTY (`id`) + JSONL (`uuid`); multiple windows can render it,
/// but only the `driver` window may type into it (single-writer). `attached` is
/// the windows currently viewing, in attach order — when the driver detaches,
/// the next in order takes over. `rev` monotonically tags driver changes so the
/// frontend can drop stale `claude-driver-changed` events.
struct Sess {
    project: String,
    uuid: String,
    attached: Vec<String>,
    driver: String,
    rev: u64,
    /// Poll-thread stop flag (set on real close / PTY death).
    stop: Arc<AtomicBool>,
}

/// All live Claude sessions, behind ONE lock so `live`/`by_id` never tear
/// (review R7-3). Mutations + the *actions* to run after unlocking (PTY remove,
/// event emit) are computed under the lock; the side effects run after release.
#[derive(Default)]
pub(super) struct ClaudeRuntime {
    /// (project, uuid) -> live PTY id, so a 2nd window finds the running session.
    live: HashMap<(String, String), u64>,
    /// PTY id -> session.
    by_id: HashMap<u64, Sess>,
    /// uuid -> 띄우기 직전에 확인할 세션. 주점에서 작업 화면으로 가면 저장된 탭이 어느
    /// 화면에서든 먼저 되살아나 스스로 열 수 있어, 화면이 아니라 여기에서 기억한다.
    /// 열리면 지운다.
    to_check: HashMap<String, Doubt>,
}

/// 띄우기 직전의 확인이 무엇을 막는가.
#[derive(Clone, Copy, PartialEq, Debug)]
enum Doubt {
    /// 주점에서 고른 지난 세션 — 열려 있는지 알 수 없어도 막는다.
    Any,
    /// 주점을 떠날 때 다른 곳에 열려 있던 세션 — 아직 그것이 확실할 때만 막는다.
    Certain,
}

/// 여는 요청에서 띄우기 전까지의 판단에 쓰는 것.
struct Opening<'a> {
    project: &'a str,
    uuid: Option<&'a str>,
    /// PTY를 띄울 폴더. 인수한 세션은 `project`와 다르다.
    cwd: &'a str,
    label: &'a str,
    /// 화면이 확인을 부탁했다.
    resume_past: bool,
}

impl<'a> Opening<'a> {
    /// 화면이 보낸 인자에서. 폴더가 없으면 열 수 없다.
    fn asked(
        project: &'a str,
        uuid: Option<&'a str>,
        cwd: Option<&'a str>,
        label: &'a str,
        resume_past: Option<bool>,
    ) -> Result<Self, AppError> {
        let cwd = cwd.ok_or_else(|| AppError::new("Claude requires an active project"))?;
        Ok(Opening { project, uuid, cwd, label, resume_past: resume_past.unwrap_or(false) })
    }
}

/// [`ClaudeRuntime::open`]의 결과.
enum Opened<T> {
    Attached { id: u64, driver: String, rev: u64, handoff: Option<(String, u64)> },
    Spawned(T),
}

/// T1/T2(open_or_attach의 live 분기) 계산 결과 — 부수효과 없음(P5 B-b).
enum AttachLive {
    /// live 항목 없음(또는 uuid 미지정) — 신규 스폰(T3) 경로로.
    NotLive,
    /// live PTY에 attach(미러, 또는 고아 드라이버 승격 시 handoff Some).
    Attached {
        id: u64,
        driver: String,
        rev: u64,
        handoff: Option<(String, u64)>,
    },
    /// stale live 정리됨(PTY 소멸, T2) — 신규 스폰 경로로 낙하.
    Cleaned,
}

/// T5(detach) 계산 결과 — 부수효과(PTY remove·emit)는 락 해제 후 호출부가.
enum DetachAct {
    None,
    Close(Arc<AtomicBool>),
    Handoff(String, u64),
}

/// P5 B-b: 드라이버 전이표(조사 §2-3 T1~T7)를 **순수 메서드**로 — 락 안에서
/// 계산만 하고 부수효과(emit·mgr.remove)는 호출부가 락 해제 후 수행한다(I4).
/// 유일한 외부 판정이던 `mgr.exists`는 `pty_alive` 클로저로 주입 — 전 전이가
/// tauri 무의존이 되어 특성테스트가 커버리지 0이던 전이를 전수 고정한다.
impl ClaudeRuntime {
    /// T1/T2 — live uuid attach. 불변식: live↔by_id 동시 갱신(I1),
    /// 고아 드라이버(전송 창 I3의 복구) 승격 시 rev+1(I2).
    fn attach_live(
        &mut self,
        project: &str,
        uuid: Option<&str>,
        label: &str,
        pty_alive: impl FnOnce(u64) -> bool,
    ) -> AttachLive {
        let Some(u) = uuid else { return AttachLive::NotLive };
        let key = (project.to_string(), u.to_string());
        let Some(&id) = self.live.get(&key) else { return AttachLive::NotLive };
        if pty_alive(id) {
            if let Some(sess) = self.by_id.get_mut(&id) {
                if !sess.attached.iter().any(|l| l == label) {
                    sess.attached.push(label.to_string());
                }
                let mut handoff = None;
                if !sess.attached.iter().any(|l| l == &sess.driver) {
                    sess.driver = label.to_string();
                    sess.rev += 1;
                    handoff = Some((sess.driver.clone(), sess.rev));
                }
                return AttachLive::Attached {
                    id,
                    driver: sess.driver.clone(),
                    rev: sess.rev,
                    handoff,
                };
            }
        }
        // Stale live entry (PTY gone): clean BOTH maps + stop flag so
        // `claude_live_uuids` can't keep reporting it (review P6-impl #3).
        if let Some(s) = self.by_id.remove(&id) {
            s.stop.store(true, Ordering::Relaxed);
        }
        self.live.remove(&key);
        AttachLive::Cleaned
    }

    /// [`Self::attach_live`]로 붙고, 붙지 못했는데 같은 세션이 다른 프로젝트의 탭에
    /// 열려 있으면 거절한다. `live`의 열쇠에는 프로젝트가 들어 있어 그 탭은 붙을
    /// 대상으로 보이지 않는데, 그대로 띄우면 두 claude가 한 기록에 쓴다.
    fn attach_or_refuse(
        &mut self,
        project: &str,
        uuid: Option<&str>,
        label: &str,
        pty_alive: impl Fn(u64) -> bool,
    ) -> Result<AttachLive, AppError> {
        let attached = self.attach_live(project, uuid, label, &pty_alive);
        if let (AttachLive::NotLive | AttachLive::Cleaned, Some(uuid)) = (&attached, uuid) {
            if let Some(other) = self.open_sessions(pty_alive).get(uuid) {
                return Err(open_in_project(other));
            }
        }
        Ok(attached)
    }

    /// 붙거나, 확인한 뒤 띄운다. 띄운 것의 등록(T3)은 호출부가 한다.
    ///
    /// `prepare`는 띄우기로 한 뒤의 준비, `check`는 `(uuid, cwd)`의 확인이다. 확인과
    /// `spawn` 사이에는 아무것도 하지 않는다.
    fn open<T>(
        &mut self,
        what: &Opening,
        pty_alive: impl Fn(u64) -> bool,
        prepare: impl FnOnce() -> Result<(), AppError>,
        check: impl FnOnce(&str, &str) -> Result<OpenCheck, AppError>,
        spawn: impl FnOnce() -> Result<T, AppError>,
    ) -> Result<Opened<T>, AppError> {
        let opened = match self.attach_or_refuse(what.project, what.uuid, what.label, pty_alive)? {
            AttachLive::Attached { id, driver, rev, handoff } => Opened::Attached { id, driver, rev, handoff },
            AttachLive::NotLive | AttachLive::Cleaned => {
                prepare()?;
                let remembered = what.uuid.and_then(|uuid| self.to_check.get(uuid).copied());
                let doubt = if what.resume_past { Some(Doubt::Any) } else { remembered };
                let verdict = match (doubt, what.uuid) {
                    (None, _) => OpenCheck::Free,
                    (Some(_), None) => return Err(AppError::new("이어서 열 세션이 정해지지 않았습니다.")),
                    (Some(Doubt::Any), Some(uuid)) => check(uuid, what.cwd)?,
                    (Some(Doubt::Certain), Some(uuid)) => match check(uuid, what.cwd) {
                        Ok(open @ OpenCheck::Blocked { reason: Refusal::OpenElsewhere }) => open,
                        _ => OpenCheck::Free,
                    },
                };
                Opened::Spawned(spawn_past(verdict, spawn)?)
            }
        };
        if let Some(uuid) = what.uuid {
            self.to_check.remove(uuid);
        }
        Ok(opened)
    }

    /// 주점에서 고른 세션의 답(`check`)을 돌려준다. 열 수 있으면 그 세션을 기억한다.
    fn chosen(&mut self, uuid: String, check: OpenCheck) -> OpenCheck {
        if check == OpenCheck::Free {
            self.to_check.insert(uuid, Doubt::Any);
        }
        check
    }

    /// 주점을 떠날 때 돌고 있는 것(`probe`)이 열어 둔 세션들을 기억한다. 이 앱이 열어 둔 것은 뺀다.
    fn open_elsewhere(&mut self, probe: &LiveProbe, pty_alive: impl Fn(u64) -> bool) {
        let ours = self.open_sessions(pty_alive);
        for uuid in core_lib::past::open_now(probe).into_iter().filter(|uuid| !ours.contains_key(uuid)) {
            self.to_check.entry(uuid).or_insert(Doubt::Certain);
        }
    }

    /// T3 — 신규 스폰 등록(driver=label, rev=0, 양 맵 동시).
    fn register(&mut self, id: u64, project: String, uuid: String, label: String, stop: Arc<AtomicBool>) {
        self.live.insert((project.clone(), uuid.clone()), id);
        self.by_id.insert(
            id,
            Sess { project, uuid, attached: vec![label.clone()], driver: label, rev: 0, stop },
        );
    }

    /// T4 — 인수(테이크오버). None = 세션 없음. Some((driver, rev)):
    /// attach된 비드라이버만 실제 전이(rev+1); 그 외는 현재값 그대로(emit은
    /// 호출부가 `driver == label`일 때만 — I7 비대칭 보존).
    fn set_driver(&mut self, id: u64, label: &str) -> Option<(String, u64)> {
        match self.by_id.get_mut(&id) {
            Some(s) if s.attached.iter().any(|l| l == label) && s.driver != label => {
                s.driver = label.to_string();
                s.rev += 1;
                Some((s.driver.clone(), s.rev))
            }
            Some(s) => Some((s.driver.clone(), s.rev)), // already driver / not attached
            None => None,
        }
    }

    /// T5 — detach. None = 세션 없음. (a) 마지막 뷰어+close_if_last → Close
    /// (양 맵 제거) (b) 마지막 뷰어+전송 중 → None(PTY·driver 유지, I6)
    /// (c) 드라이버 이탈+잔여 → Handoff(attached[0], rev+1).
    fn detach(&mut self, id: u64, label: &str, close_if_last: bool) -> Option<(DetachAct, String, u64)> {
        let sess = self.by_id.get_mut(&id)?;
        sess.attached.retain(|l| l != label);
        if sess.attached.is_empty() {
            if close_if_last {
                let key = (sess.project.clone(), sess.uuid.clone());
                let stop = sess.stop.clone();
                self.by_id.remove(&id);
                self.live.remove(&key);
                Some((DetachAct::Close(stop), String::new(), 0))
            } else {
                // Transfer in progress: keep the PTY (target will attach); leave
                // driver as-is (target will set_driver).
                Some((DetachAct::None, sess.driver.clone(), sess.rev))
            }
        } else if sess.driver == label {
            sess.driver = sess.attached[0].clone();
            sess.rev += 1;
            Some((DetachAct::Handoff(sess.driver.clone(), sess.rev), sess.driver.clone(), sess.rev))
        } else {
            Some((DetachAct::None, sess.driver.clone(), sess.rev))
        }
    }

    /// 지금 이 앱이 열어 둔 세션(uuid)과 그 탭의 프로젝트. PTY가 사라졌는데 남은
    /// 항목은 열려 있는 것이 아니다.
    fn open_sessions(&self, pty_alive: impl Fn(u64) -> bool) -> HashMap<String, String> {
        let open = self.by_id.iter().filter(|(id, _)| pty_alive(**id));
        open.map(|(_, s)| (s.uuid.clone(), s.project.clone())).collect()
    }

    /// T6/T7 — 강제 제거(양 맵). stop 플래그를 돌려준다 — T6(claude_close)는
    /// store 후 PTY remove, T7(poll 자연사)는 존재 여부만 쓴다.
    pub(super) fn remove_session(&mut self, id: u64) -> Option<Arc<AtomicBool>> {
        self.by_id.remove(&id).map(|s| {
            self.live.remove(&(s.project, s.uuid));
            s.stop
        })
    }
}

/// Managed state: all live Claude sessions (single lock).
#[derive(Default)]
pub struct ClaudeState {
    pub(super) rt: Mutex<ClaudeRuntime>,
}

/// The sessions this app has open now, with the project of each one's tab.
pub(super) fn open_sessions(app: &AppHandle) -> Result<HashMap<String, String>, AppError> {
    let claude = app.state::<ClaudeState>();
    let rt = claude.rt.lock().map_err(|_| AppError::new("Claude state unavailable"))?;
    let mgr = app.state::<SessionManager>();
    Ok(rt.open_sessions(|id| mgr.exists(id)))
}

/// The answer for the past session that the user chose. One that is free is remembered:
/// whichever tab opens it first checks it again.
pub(super) fn chosen(app: &AppHandle, uuid: String, check: OpenCheck) -> Result<OpenCheck, AppError> {
    let claude = app.state::<ClaudeState>();
    let mut rt = claude.rt.lock().map_err(|_| AppError::new("Claude state unavailable"))?;
    Ok(rt.chosen(uuid, check))
}

/// The user leaves the tavern for a project, whose saved tabs come back with it: note the
/// sessions that are open outside this app, so that such a tab does not open one again.
#[tauri::command]
pub async fn claude_note_open_elsewhere(app: AppHandle) -> Result<(), AppError> {
    tauri::async_runtime::spawn_blocking(move || {
        let (_, sessions) = super::store::claude_dirs()?;
        let probe = core_lib::past::probe(&sessions, &HashSet::new());
        let claude = app.state::<ClaudeState>();
        let mgr = app.state::<SessionManager>();
        let mut rt = claude.rt.lock().map_err(|_| AppError::new("Claude state unavailable"))?;
        rt.open_elsewhere(&probe, |id| mgr.exists(id));
        Ok(())
    })
    .await
    .map_err(|_| AppError::new("다른 곳에 열린 세션을 확인하지 못했습니다."))?
}

/// Result of opening a Claude session: whether we attached to an already-running
/// PTY (mirror) or started a fresh one (driver), plus the current driver/rev.
#[derive(Serialize)]
pub struct ClaudeOpened {
    id: u64,
    session_uuid: String,
    /// "driver" (we started it / first viewer) or "mirror" (read-only viewer).
    role: String,
    driver: String,
    rev: u64,
}

/// Broadcast on `claude-driver-changed` + returned by driver-changing commands.
#[derive(Clone, Serialize)]
pub struct ClaudeDriver {
    id: u64,
    driver: String,
    rev: u64,
}

/// Result of `claude_detach`: whether the PTY was actually closed (last viewer)
/// and the resulting driver/rev.
#[derive(Serialize)]
pub struct ClaudeDetached {
    closed: bool,
    driver: String,
    rev: u64,
}

/// Refuse to take over a transcript that something else is — or might be —
/// already running, checked at the last possible moment before the PTY starts.
///
/// The picker's verdict is a snapshot of `/proc` from when it was opened; a user
/// can leave it sitting while they go and resume that same session in a
/// terminal, and the adopt would then append to a transcript another CLI owns
/// (review #1: time-of-check/time-of-use). Re-establishing it here shrinks that
/// window to the spawn itself.
///
/// **Only the adopt path calls this.** The app's own sessions must never be
/// checked: we spawn them with `--resume <uuid>` on our own command line, so the
/// very act of running one makes it read as `Live` — a reopen after a crash, or
/// any path that races its own leftover process, would block itself forever.
///
/// Every failure here is a refusal, never a pass. In particular a **missing**
/// transcript is fatal on this path: adopt means continuing a session that
/// exists, and `spawn_claude` falls back to `--session-id` when it can't find
/// the file — so letting a missing transcript through would quietly create a
/// brand-new session wearing the id of the one the user clicked (audit B2).
///
/// Two questions are asked here, and both must be answered **before** the spawn:
///
/// 1. *Is this still an adoptable external session of this project?*
///    `core::external::candidate_mtime` re-derives it from the same candidate set
///    the picker listed. This is checked **eagerly** — deliberately not folded
///    into the liveness check. Threading it through the classifier's lazy mtime
///    closure looked equivalent and was not: with no un-pinned `claude` running,
///    the closure is never called, so a session that had meanwhile stopped being
///    a candidate (the projects root became unreadable, a snapshot appeared, the
///    transcript moved out of this project) sailed through as `Free` (audit M2).
///    The picker's list path keeps the lazy form for a reason that does not apply
///    here: there the mtime is already in the row, so asking costs nothing.
/// 2. *Is anything else on it right now?* — the liveness signals, fed the mtime
///    from (1).
///
/// Anything that cannot be established is a refusal, never a fallback value.
fn recheck_adoptable(
    app: &AppHandle,
    project: &str,
    uuid: &str,
    cwd: &str,
) -> Result<(), AppError> {
    let Some(root) = core_lib::jsonl::claude_projects_root() else {
        return Err(AppError::new("Claude 전사 디렉토리를 찾을 수 없어 세션을 열지 않았습니다."));
    };
    let jsonl = match core_lib::jsonl::find_session_jsonl(&root, uuid) {
        Ok(Some(p)) => p,
        Ok(None) => {
            return Err(AppError::new(
                "이 세션의 전사를 찾을 수 없습니다 — 그 사이 지워졌거나 옮겨진 것 같습니다. \
                 목록을 다시 열어 확인하세요.",
            ))
        }
        Err(e) => {
            return Err(AppError::new(io_message("이 세션의 전사를 찾지 못했습니다", &e)))
        }
    };
    // (1) Still a candidate? Eager — see the doc comment on why this must not
    // ride along with the liveness check.
    let base = app
        .path()
        .app_data_dir()
        .map_err(|_| AppError::new("앱 데이터 경로를 찾을 수 없어 세션을 열지 않았습니다."))?;
    let Some(modified) = core_lib::external::candidate_mtime(&root, &base, project, uuid) else {
        return Err(AppError::new(
            "이 세션은 지금 이 프로젝트의 '외부 세션'이 아닙니다 — 그 사이 앱이 이미 열었거나, \
             전사가 옮겨졌거나, 전사 목록을 읽지 못했습니다. 목록을 다시 열어 확인하세요.",
        ));
    };

    // (2) Anything on it right now?
    let jsonl = jsonl.canonicalize().unwrap_or(jsonl);
    let dir = std::fs::canonicalize(cwd).unwrap_or_else(|_| std::path::PathBuf::from(cwd));
    let targets = std::iter::once(jsonl.clone()).collect();
    let probe = core_lib::live::LiveProbe::gather(
        std::path::Path::new("/proc"),
        &targets,
        std::process::id(),
    );
    let verdict = probe.classify(uuid, &jsonl, &dir, || Some(modified));
    use core_lib::live::{BlockReason, Liveness};
    match (verdict.live, verdict.reason) {
        (Liveness::Free, _) => Ok(()),
        (Liveness::Live, _) => Err(AppError::new(
            "이 세션은 지금 다른 곳에서 열려 있습니다 — 그 창을 닫은 뒤 다시 시도하세요. \
             (같은 전사에 두 프로세스가 쓰면 세션이 깨집니다)",
        )),
        // The two Unknowns mean different things to the user: one says "this
        // session, for now", the other says "nothing here, until that process
        // goes away". Telling them apart is the whole reason the reason exists.
        (Liveness::Unknown, Some(BlockReason::WrittenSinceStart)) => Err(AppError::new(
            "이 세션이 열려 있는지 확인할 수 없어 열지 않았습니다 — 이 디렉토리에서 \
             세션을 특정할 수 없는 claude가 돌고 있고, 이 전사는 그 claude가 시작된 뒤에 \
             쓰였습니다. (그 전에 마지막으로 쓰인 세션은 그대로 열 수 있습니다)",
        )),
        (Liveness::Unknown, _) => Err(AppError::new(
            "지금은 어떤 외부 세션도 열 수 없습니다 — 어디서 도는지 알 수 없는 프로세스가 \
             있어(또는 실행 중인 claude의 시작 시각을 확인할 수 없어) 어느 세션이 물려 \
             있는지 특정할 수 없습니다. 잠시 뒤 다시 시도하세요.",
        )),
    }
}

fn open_in_project(project: &str) -> AppError {
    AppError::new(format!(
        "이 세션은 이미 이 앱의 다른 프로젝트({project}) 탭에 열려 있어 여기서는 열지 않았습니다. \
         그 프로젝트의 탭에서 이어 쓰거나, 그 탭을 닫은 뒤 다시 여세요. \
         (두 곳에서 함께 쓰면 대화 기록이 깨집니다)"
    ))
}

/// Run `spawn` only when the past session may be opened; otherwise say why not.
fn spawn_past<T>(
    check: OpenCheck,
    spawn: impl FnOnce() -> Result<T, AppError>,
) -> Result<T, AppError> {
    let why = match check {
        OpenCheck::Free => return spawn(),
        OpenCheck::OpenInApp { project } => return Err(open_in_project(&project)),
        OpenCheck::Blocked { reason } => match reason {
            Refusal::OpenElsewhere => {
                "이 세션은 지금 다른 곳에 열려 있습니다. 그쪽을 닫은 뒤 다시 여세요. \
                 (두 곳에서 함께 쓰면 대화 기록이 깨집니다)"
            }
            Refusal::Undecidable | Refusal::WrittenSinceStart => {
                "이 세션이 다른 곳에 열려 있는지 알 수 없어 열지 않았습니다. \
                 어느 세션을 열었는지 알 수 없는 Claude 가 돌고 있으면 닫은 뒤 다시 여세요."
            }
            Refusal::FolderGone => "이 세션을 시작한 폴더가 없어졌습니다. 세션은 그 폴더에서만 이어집니다.",
            Refusal::NoTranscript => "이 폴더에서 시작한 이 세션의 기록을 찾지 못했습니다.",
        },
    };
    Err(AppError::new(format!("{why} 이 탭을 닫고 주점에서 다시 열면 최신 상태로 다시 확인합니다.")))
}

/// Open a Claude session for THIS window: if its PTY is already live (another
/// window started it), attach as a read-only **mirror**; otherwise start a fresh
/// PTY and become the **driver**. Atomic under the runtime lock so two windows
/// can't both start the same session (review R7-2/R7-3). `uuid` None = brand new.
///
/// Refused when a tab of **another project** has the session open: the runtime keys
/// a session by its project too, so that tab cannot be attached to from here.
///
/// `adopt` marks the one path that takes over a transcript the app never drove
/// (the picker's external-session section). Only that path re-checks liveness
/// here; see [`recheck_adoptable`].
///
/// `resume_past` marks a past session chosen in the tavern, which the app may have
/// opened before. It is checked right before the spawn too (`core::past::check_past`),
/// and so is one that [`ClaudeRuntime::to_check`] remembers, from whichever tab.
///
/// `model`/`effort` are passed straight through to the spawn (`--model` /
/// `--effort`), and are therefore meaningful **only on the driver path**:
/// attaching to an already-running PTY cannot change the model or effort it was
/// started with, so the mirror branch above ignores both. Callers that set them
/// (the new-session options popover, prompt refine, and the surfaces that
/// inherit the last-used options) open a brand new uuid, which never takes the
/// mirror branch. Both are `Option`: omitted or blank = the flag is not passed,
/// so an old frontend (or a panel restored from a pre-options layout) spawns
/// exactly as before.
#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub fn claude_open_or_attach(
    window: Window,
    app: AppHandle,
    mgr: State<'_, SessionManager>,
    claude: State<'_, ClaudeState>,
    project: String,
    uuid: Option<String>,
    cwd: Option<String>,
    name: Option<String>,
    adopt: Option<bool>,
    resume_past: Option<bool>,
    model: Option<String>,
    effort: Option<String>,
    cols: u16,
    rows: u16,
) -> Result<ClaudeOpened, AppError> {
    let label = window.label().to_string();
    let what = Opening::asked(&project, uuid.as_deref(), cwd.as_deref(), &label, resume_past)?;
    let mut rt = claude.rt.lock().map_err(|_| AppError::new("Claude state unavailable"))?;

    let adopting = adopt.unwrap_or(false);
    let prepare = || {
        // 이 프로젝트에 아카이브 지식이 있으면 .mcp.json 등록을 보장 — 새로 뜨는
        // claude가 지식 서버(search_knowledge)를 바로 쓸 수 있게 (best-effort).
        //
        // /tmp 스크래치 cwd(프롬프트 정리 세션)는 제외한다: 그 디렉토리는 프로젝트가
        // 아니라 격리용 빈 폴더이고, 등록이 성사되면 거기에 `.mcp.json`이 남는다
        // (spec ②·survey R2-3). 지식 디렉토리가 없어 실제로도 조기 반환하겠지만,
        // "정리 세션은 어떤 프로젝트 파일도 건드리지 않는다"는 불변식은 우연이 아니라
        // 명시적 조건이어야 한다.
        if !core_lib::claude_cli::is_scratch_dir(std::path::Path::new(what.cwd)) {
            crate::commands::archive::ensure_mcp_registration(&app, what.cwd);
        }

        // Adopt only: the liveness verdict the picker showed was computed when the
        // picker opened, and the user may have sat on it for minutes — long enough to
        // go start that very session in a terminal. Re-establish it here, *after* the
        // side work above and immediately before the spawn, so nothing runs between
        // the check and the PTY (review #1, audit B2). The runtime lock is held
        // throughout. One /proc pass, measured at ~0.12 s.
        match uuid.as_deref() {
            Some(uuid) if adopting => recheck_adoptable(&app, &project, uuid, what.cwd),
            _ => Ok(()),
        }
    };
    // The same for a past session chosen in the tavern. Its window has asked already,
    // but the screen changed and the tab was made since.
    let check = |uuid: &str, cwd: &str| {
        let (projects, sessions) = super::store::claude_dirs()?;
        // No tab of this app has it open: that was settled before, under the same lock.
        Ok(core_lib::past::check_past(&projects, uuid, cwd, None, |paths| {
            core_lib::past::probe(&sessions, paths)
        }))
    };
    // Driver: start a fresh PTY (lock held so a concurrent open can't double-start).
    let spawn = || {
        super::spawn::spawn_claude(
            &app,
            &mgr,
            project.clone(),
            what.cwd.to_string(),
            uuid.clone(),
            name.unwrap_or_else(|| "Claude".to_string()),
            model,
            effort,
            cols,
            rows,
        )
    };
    let (id, session_uuid, stop) = match rt.open(&what, |id| mgr.exists(id), prepare, check, spawn)? {
        Opened::Spawned(spawned) => spawned,
        // Mirror: attached to the running PTY (T1/T2 — 전이는 ClaudeRuntime 순수 메서드,
        // 승격 emit은 락 해제 후. P6-impl #1/#3/#5).
        //
        // NOTE: this early return skips both the adopt recheck and the un-hide
        // below, and should: attaching as a mirror means the session is already
        // running **in this app**, so it is not an external transcript being
        // taken over and cannot be a dismissed external row either. `adopt` on
        // this branch is a leftover flag from the click, not a takeover.
        Opened::Attached { id, driver, rev, handoff } => {
            let role = if driver == label { "driver" } else { "mirror" };
            let opened = ClaudeOpened {
                id,
                session_uuid: uuid.clone().unwrap_or_default(),
                role: role.into(),
                driver,
                rev,
            };
            drop(rt);
            if let Some((driver, rev)) = handoff {
                let _ = app.emit("claude-driver-changed", ClaudeDriver { id, driver, rev });
            }
            return Ok(opened);
        }
    };
    // Adopting a session the user had deleted spends the dismissal: they just
    // reopened it, so it belongs in the normal list again (`core::hidden`).
    // Only after the spawn actually succeeded — a refused adopt must leave the
    // hidden list exactly as it was.
    if adopting {
        if let Ok(base) = app.path().app_data_dir() {
            if let Err(e) = core_lib::hidden::unhide(&base, &project, &session_uuid) {
                eprintln!("claude_open_or_attach: 숨김 해제 실패 — 이 세션은 숨김 목록에 남습니다 ({e})");
            }
        }
    }
    rt.register(id, project, session_uuid.clone(), label.clone(), stop); // T3
    Ok(ClaudeOpened { id, session_uuid, role: "driver".into(), driver: label, rev: 0 })
}

/// Driver-only input: write to the PTY only if `window` is the session's current
/// driver (single-writer — a mirror's stray input is a silent no-op, review
/// R7-1). Claude panels call this instead of `terminal_write`.
///
/// **Returns whether the bytes were actually written.** A mirror's write is
/// ignored, and that used to be reported as plain `Ok(())` — indistinguishable
/// from a real write. Keystrokes don't care, but the prompt-refine [적용] path
/// ends a session on the strength of the acknowledgement, so it needs the truth:
/// the frontend checks its own driver flag before calling, but that flag can be
/// one handover behind, and "the caller believed it was the driver" is not
/// evidence that anything landed (audit G1). Callers that don't care simply
/// ignore the value.
#[tauri::command]
pub fn claude_write(
    window: Window,
    mgr: State<'_, SessionManager>,
    claude: State<'_, ClaudeState>,
    id: u64,
    data: Vec<u8>,
) -> Result<bool, AppError> {
    let is_driver = {
        let rt = claude.rt.lock().map_err(|_| AppError::new("Claude state unavailable"))?;
        rt.by_id.get(&id).map(|s| s.driver == window.label()).unwrap_or(false)
    };
    if is_driver {
        mgr.write(id, &data).map_err(AppError::new)?;
        Ok(true)
    } else {
        Ok(false) // not the driver — ignored, and the caller is told so
    }
}

/// Driver-only resize (the PTY size is shared; only the driver drives it).
#[tauri::command]
pub fn claude_resize(
    window: Window,
    mgr: State<'_, SessionManager>,
    claude: State<'_, ClaudeState>,
    id: u64,
    cols: u16,
    rows: u16,
) -> Result<(), AppError> {
    let is_driver = {
        let rt = claude.rt.lock().map_err(|_| AppError::new("Claude state unavailable"))?;
        rt.by_id.get(&id).map(|s| s.driver == window.label()).unwrap_or(false)
    };
    if is_driver {
        mgr.resize(id, cols, rows).map_err(AppError::new)
    } else {
        Ok(())
    }
}

/// Take over input control of a session (mirror → driver). No-op if `window`
/// isn't attached. Bumps `rev` and broadcasts `claude-driver-changed` so every
/// window locks/unlocks accordingly (review R7-4).
#[tauri::command]
pub fn claude_set_driver(
    window: Window,
    app: AppHandle,
    claude: State<'_, ClaudeState>,
    id: u64,
) -> Result<ClaudeDriver, AppError> {
    let label = window.label().to_string();
    let changed = {
        let mut rt = claude.rt.lock().map_err(|_| AppError::new("Claude state unavailable"))?;
        rt.set_driver(id, &label) // T4 (전이표 순수 메서드)
    };
    match changed {
        Some((driver, rev)) => {
            if driver == label {
                let _ = app.emit("claude-driver-changed", ClaudeDriver { id, driver: driver.clone(), rev });
            }
            Ok(ClaudeDriver { id, driver, rev })
        }
        None => Err(AppError::new("no such session")),
    }
}

/// `window` stops viewing session `id`. Removes it from `attached`; when
/// `close_if_last` and no viewers remain, really closes the PTY (refcount). If
/// the leaver was the driver and viewers remain, the next-in-order takes over
/// (broadcast). Claude panels call this instead of `claude_close` (review R7-5/7).
#[tauri::command]
pub fn claude_detach(
    window: Window,
    app: AppHandle,
    mgr: State<'_, SessionManager>,
    claude: State<'_, ClaudeState>,
    id: u64,
    close_if_last: bool,
) -> Result<ClaudeDetached, AppError> {
    let label = window.label().to_string();
    let outcome = {
        let mut rt = claude.rt.lock().map_err(|_| AppError::new("Claude state unavailable"))?;
        rt.detach(id, &label, close_if_last) // T5 (전이표 순수 메서드)
    };
    let Some((act, driver, rev)) = outcome else {
        return Ok(ClaudeDetached { closed: false, driver: String::new(), rev: 0 });
    };
    match act {
        DetachAct::Close(stop) => {
            stop.store(true, Ordering::Relaxed);
            mgr.remove(id).map_err(AppError::new)?;
            Ok(ClaudeDetached { closed: true, driver, rev })
        }
        DetachAct::Handoff(d, r) => {
            let _ = app.emit("claude-driver-changed", ClaudeDriver { id, driver: d, rev: r });
            Ok(ClaudeDetached { closed: false, driver, rev })
        }
        DetachAct::None => Ok(ClaudeDetached { closed: false, driver, rev }),
    }
}

/// One live session's identity + the directory it runs in (its `project` = cwd,
/// which may be a git worktree). Read-only — for the worktree panel's session
/// badges (which worktree has a live session).
#[derive(Serialize)]
pub struct SessionCwd {
    uuid: String,
    cwd: String,
    /// The worktree root containing `cwd` (git-canonicalized), so the panel matches
    /// a session to its worktree even when the session runs in a subdirectory and
    /// without symlink/`..`/trailing-slash false-misses. Falls back to `cwd`.
    root: String,
}

/// All currently-live Claude sessions (any window) as (uuid, cwd, worktree root).
/// The worktree panel matches each worktree's path against `root` to badge "a
/// session runs here". The runtime lock is read-only and brief (just clone the
/// cwds); the per-session git `show-toplevel` runs *after* releasing the lock so a
/// subprocess never blocks session mutations.
#[tauri::command]
pub fn claude_session_cwds(claude: State<'_, ClaudeState>) -> Vec<SessionCwd> {
    let cwds: Vec<(String, String)> = claude
        .rt
        .lock()
        .map(|rt| {
            rt.by_id
                .values()
                .map(|s| (s.uuid.clone(), s.project.clone()))
                .collect()
        })
        .unwrap_or_default();
    // P0 B3(리뷰 재수정): cwd → worktree root 캐시. 세션 수명 동안 불변이
    // 전제(spec 가정①)이므로 ①**성공(Some) 결과만** 캐시(비-repo 폴백을
    // 캐시하면 이후 git init을 영구히 못 본다 — B1과 대칭) ②라이브 세션에
    // 없는 cwd 엔트리는 매 호출 prune — 캐시 수명이 세션 수명을 넘지 않는다.
    static ROOT_CACHE: std::sync::OnceLock<Mutex<HashMap<String, String>>> =
        std::sync::OnceLock::new();
    let cache = ROOT_CACHE.get_or_init(|| Mutex::new(HashMap::new()));
    let live: std::collections::HashSet<&String> = cwds.iter().map(|(_, c)| c).collect();
    if let Ok(mut c) = cache.lock() {
        c.retain(|k, _| live.contains(k));
    }
    cwds.into_iter()
        .map(|(uuid, cwd)| {
            let cached = cache.lock().ok().and_then(|c| c.get(&cwd).cloned());
            let root = match cached {
                Some(r) => r,
                None => match core_lib::git::worktree_root(&cwd) {
                    Some(r) => {
                        if let Ok(mut c) = cache.lock() {
                            c.insert(cwd.clone(), r.clone());
                        }
                        r
                    }
                    None => cwd.clone(), // 비-repo/실패 — 캐시하지 않고 매번 재시도
                },
            };
            SessionCwd { uuid, cwd, root }
        })
        .collect()
}

/// UUIDs of sessions currently live (any window) in `project` — lets the picker
/// mark "running in another window — open as mirror".
#[tauri::command]
pub fn claude_live_uuids(claude: State<'_, ClaudeState>, project: String) -> Vec<String> {
    claude
        .rt
        .lock()
        .map(|rt| {
            rt.by_id
                .values()
                .filter(|s| s.project == project)
                .map(|s| s.uuid.clone())
                .collect()
        })
        .unwrap_or_default()
}

/// Force-close a Claude session regardless of viewers: stop the poll thread and
/// kill the PTY (every attached window's relay ends). Used by "삭제" and as a
/// hard close; the normal per-window close is `claude_detach` (refcount). The
/// persisted timeline is kept unless separately deleted.
#[tauri::command]
pub fn claude_close(
    app: AppHandle,
    mgr: State<'_, SessionManager>,
    claude: State<'_, ClaudeState>,
    id: u64,
) -> Result<(), AppError> {
    let stop = {
        let mut rt = claude.rt.lock().map_err(|_| AppError::new("Claude state unavailable"))?;
        rt.remove_session(id) // T6 (전이표 순수 메서드)
    };
    if let Some(stop) = stop {
        stop.store(true, Ordering::Relaxed);
    }
    let res = mgr.remove(id).map_err(AppError::new);
    // Tell every window the session is gone so mirrors don't linger as dead UI
    // (review P6-impl #2).
    let _ = app.emit("claude-session-closed", id);
    res
}

#[cfg(test)]
mod transition_tests {
    use super::*;
    // ---- P5 B-b: 드라이버 전이표 특성테스트 (T1~T7 / I1~I7 — 조사 §2-3.
    // 이전 커버리지 0이던 전이를 순수 메서드로 고정) ----

    fn rt_with(id: u64, project: &str, uuid: &str, label: &str) -> (ClaudeRuntime, Arc<AtomicBool>) {
        let mut rt = ClaudeRuntime::default();
        let stop = Arc::new(AtomicBool::new(false));
        rt.register(id, project.into(), uuid.into(), label.into(), stop.clone());
        (rt, stop)
    }

    fn maps_consistent(rt: &ClaudeRuntime) -> bool {
        // I1: live의 모든 id가 by_id에 있고, by_id의 (project,uuid)가 live와 일치.
        rt.live.iter().all(|(k, id)| {
            rt.by_id.get(id).map(|s| (&s.project, &s.uuid) == (&k.0, &k.1)).unwrap_or(false)
        }) && rt.by_id.iter().all(|(id, s)| {
            rt.live.get(&(s.project.clone(), s.uuid.clone())) == Some(id)
        })
    }

    /// T3 + T1(미러 attach): 두 번째 창은 미러, 승격 없음, rev 불변.
    #[test]
    fn attach_live_second_window_is_mirror() {
        let (mut rt, _stop) = rt_with(1, "/p", "u1", "main");
        match rt.attach_live("/p", Some("u1"), "popout", |_| true) {
            AttachLive::Attached { id, driver, rev, handoff } => {
                assert_eq!((id, driver.as_str(), rev), (1, "main", 0));
                assert!(handoff.is_none());
            }
            _ => panic!("live 세션에 attach여야 한다"),
        }
        assert!(maps_consistent(&rt));
        assert_eq!(rt.by_id[&1].attached, vec!["main", "popout"]);
    }

    /// T1 고아 승격(I3 복구): driver가 attached에 없으면 새 뷰어가 승격 + rev+1
    /// + handoff(락 해제 후 emit 계약 — I4는 반환값으로 표현된다).
    #[test]
    fn attach_live_promotes_orphaned_driver() {
        let (mut rt, _stop) = rt_with(1, "/p", "u1", "main");
        // 전송 창: 드라이버가 detach(close_if_last=false)로 빠져 attached 비움(I6).
        let out = rt.detach(1, "main", false).unwrap();
        assert!(matches!(out.0, DetachAct::None));
        assert!(rt.by_id[&1].attached.is_empty());
        assert_eq!(rt.by_id[&1].driver, "main"); // driver 유지(전송 계약)
        match rt.attach_live("/p", Some("u1"), "popout", |_| true) {
            AttachLive::Attached { driver, rev, handoff, .. } => {
                assert_eq!(driver, "popout");
                assert_eq!(rev, 1); // I2 단조
                assert_eq!(handoff, Some(("popout".into(), 1)));
            }
            _ => panic!(),
        }
        assert!(maps_consistent(&rt));
    }

    /// T2: PTY 소멸 시 양 맵 동시 정리 + stop set → Cleaned(신규 스폰 낙하).
    #[test]
    fn attach_live_cleans_stale_entry() {
        let (mut rt, stop) = rt_with(1, "/p", "u1", "main");
        match rt.attach_live("/p", Some("u1"), "w2", |_| false) {
            AttachLive::Cleaned => {}
            _ => panic!("죽은 PTY는 Cleaned여야 한다"),
        }
        assert!(rt.live.is_empty() && rt.by_id.is_empty());
        assert!(stop.load(Ordering::Relaxed));
    }

    /// T1 uuid 미지정/미라이브 → NotLive(스폰 경로).
    #[test]
    fn attach_live_not_live_paths() {
        let (mut rt, _s) = rt_with(1, "/p", "u1", "main");
        assert!(matches!(rt.attach_live("/p", None, "w", |_| true), AttachLive::NotLive));
        assert!(matches!(rt.attach_live("/p", Some("u2"), "w", |_| true), AttachLive::NotLive));
        assert!(matches!(rt.attach_live("/q", Some("u1"), "w", |_| true), AttachLive::NotLive));
    }

    /// T4: attach된 미러만 실전이(rev+1); 이미 드라이버/미attach는 현재값,
    /// 미존재는 None. (emit은 driver==label일 때만 — I7은 호출부 계약.)
    #[test]
    fn set_driver_transitions() {
        let (mut rt, _s) = rt_with(1, "/p", "u1", "main");
        rt.attach_live("/p", Some("u1"), "popout", |_| true);
        assert_eq!(rt.set_driver(1, "popout"), Some(("popout".into(), 1)));
        assert_eq!(rt.set_driver(1, "popout"), Some(("popout".into(), 1))); // 재호출 무전이
        assert_eq!(rt.set_driver(1, "ghost"), Some(("popout".into(), 1))); // 미attach 무전이
        assert_eq!(rt.set_driver(9, "main"), None);
        assert!(maps_consistent(&rt));
    }

    /// T5(a): 마지막 뷰어 + close_if_last → Close(양 맵 제거).
    #[test]
    fn detach_last_viewer_closes() {
        let (mut rt, stop) = rt_with(1, "/p", "u1", "main");
        let (act, driver, rev) = rt.detach(1, "main", true).unwrap();
        assert!(matches!(act, DetachAct::Close(_)));
        assert_eq!((driver.as_str(), rev), ("", 0));
        assert!(rt.live.is_empty() && rt.by_id.is_empty());
        // stop은 호출부가 store(I4 — 계산과 부수효과 분리): 여기선 아직 false.
        assert!(!stop.load(Ordering::Relaxed));
    }

    /// T5(c): 드라이버 이탈 + 잔여 → attached[0] 승계 + rev+1 + Handoff.
    #[test]
    fn detach_driver_hands_off_in_attach_order() {
        let (mut rt, _s) = rt_with(1, "/p", "u1", "main");
        rt.attach_live("/p", Some("u1"), "w2", |_| true);
        rt.attach_live("/p", Some("u1"), "w3", |_| true);
        let (act, driver, rev) = rt.detach(1, "main", true).unwrap();
        assert!(matches!(act, DetachAct::Handoff(ref d, 1) if d == "w2"));
        assert_eq!((driver.as_str(), rev), ("w2", 1));
        assert_eq!(rt.by_id[&1].attached, vec!["w2", "w3"]);
        assert!(maps_consistent(&rt));
    }

    /// T5(d): 비드라이버 이탈 → 무전이(None), rev 불변.
    #[test]
    fn detach_mirror_is_no_transition() {
        let (mut rt, _s) = rt_with(1, "/p", "u1", "main");
        rt.attach_live("/p", Some("u1"), "w2", |_| true);
        let (act, driver, rev) = rt.detach(1, "w2", true).unwrap();
        assert!(matches!(act, DetachAct::None));
        assert_eq!((driver.as_str(), rev), ("main", 0));
        assert!(maps_consistent(&rt));
    }

    /// T6/T7: 강제 제거 — 양 맵 동시, stop 반환(저장은 호출부), 미존재 None.
    #[test]
    fn remove_session_clears_both_maps() {
        let (mut rt, _s) = rt_with(1, "/p", "u1", "main");
        assert!(rt.remove_session(1).is_some());
        assert!(rt.live.is_empty() && rt.by_id.is_empty());
        assert!(rt.remove_session(1).is_none());
    }

    /// I2 종합: 전이 시퀀스에서 rev가 단조 증가한다.
    #[test]
    fn rev_is_monotonic_across_transitions() {
        let (mut rt, _s) = rt_with(1, "/p", "u1", "main");
        rt.attach_live("/p", Some("u1"), "w2", |_| true);
        // 값 단언(리뷰 P3-9: >=만 보면 rev가 영원히 0이어도 통과한다).
        assert_eq!(rt.set_driver(1, "w2").unwrap().1, 1);
        assert_eq!(rt.set_driver(1, "main").unwrap().1, 2);
        let (_, _, rev) = rt.detach(1, "main", true).unwrap(); // handoff
        assert_eq!(rev, 3);
    }

    /// 띄우기 직전의 확인이 막으면 claude를 띄우지 않고, 열 수 있을 때만 한 번 띄운다.
    #[test]
    fn a_past_session_that_may_not_be_opened_is_not_spawned() {
        let spawned = std::cell::Cell::new(0);
        let open = |check| {
            spawn_past(check, || {
                spawned.set(spawned.get() + 1);
                Ok(())
            })
        };
        for reason in [
            Refusal::OpenElsewhere,
            Refusal::Undecidable,
            Refusal::WrittenSinceStart,
            Refusal::FolderGone,
            Refusal::NoTranscript,
        ] {
            assert!(open(OpenCheck::Blocked { reason }).is_err(), "{reason:?}");
        }
        assert!(open(OpenCheck::OpenInApp { project: "/p".into() }).is_err());
        assert_eq!(spawned.get(), 0);
        assert!(open(OpenCheck::Free).is_ok());
        assert_eq!(spawned.get(), 1);
    }

    /// 이 앱이 열어 둔 세션은 PTY가 살아 있을 때만 그 탭의 프로젝트와 함께 나온다.
    #[test]
    fn open_sessions_are_the_ones_whose_pty_is_alive() {
        let (mut rt, _s) = rt_with(1, "/p", "u1", "main");
        rt.register(2, "/q".into(), "u2".into(), "main".into(), Arc::new(AtomicBool::new(false)));
        assert_eq!(rt.open_sessions(|id| id == 1), HashMap::from([("u1".into(), "/p".into())]));
    }

    /// 같은 세션이 다른 프로젝트의 탭에 열려 있으면 띄우지 않고 그 프로젝트를 알린다.
    /// 거절해도 열려 있는 쪽은 그대로다.
    #[test]
    fn a_session_open_in_another_project_is_refused() {
        let (mut rt, stop) = rt_with(1, "/p", "u1", "main");
        let Err(e) = rt.attach_or_refuse("/q", Some("u1"), "main", |_| true) else {
            panic!("다른 프로젝트에 열린 세션을 또 띄우게 했다")
        };
        assert!(e.message.contains("/p"), "{}", e.message);
        assert_eq!(rt.by_id[&1].attached, vec!["main"]);
        assert!(!stop.load(Ordering::Relaxed) && maps_consistent(&rt));

        // 다른 세션과 새 세션은 막지 않는다.
        for uuid in [Some("u2"), None] {
            assert!(matches!(rt.attach_or_refuse("/q", uuid, "main", |_| true), Ok(AttachLive::NotLive)));
        }
    }

    /// 다른 프로젝트의 탭이 남아 있어도 그 PTY가 끝났으면 띄운다. 같은 프로젝트에 죽은
    /// 항목이 있어 정리된 뒤에도 다른 프로젝트의 살아 있는 것을 본다.
    #[test]
    fn only_a_living_pty_of_another_project_refuses() {
        let (mut rt, _s) = rt_with(1, "/p", "u1", "main");
        assert!(matches!(rt.attach_or_refuse("/q", Some("u1"), "main", |_| false), Ok(AttachLive::NotLive)));

        rt.register(2, "/q".into(), "u1".into(), "main".into(), Arc::new(AtomicBool::new(false)));
        assert!(rt.attach_or_refuse("/q", Some("u1"), "main", |id| id == 1).is_err());
    }

    /// 같은 프로젝트의 탭이면 거절하지 않고 지금처럼 붙는다.
    #[test]
    fn a_session_open_in_the_same_project_is_attached() {
        let (mut rt, _s) = rt_with(1, "/p", "u1", "main");
        assert!(matches!(
            rt.attach_or_refuse("/p", Some("u1"), "popout", |_| true),
            Ok(AttachLive::Attached { id: 1, .. })
        ));
        assert_eq!(rt.by_id[&1].attached, vec!["main", "popout"]);
    }

    /// 무엇을 했는지 적으며 연다. `check`가 확인의 답이다.
    fn open_with(
        rt: &mut ClaudeRuntime,
        what: &Opening,
        check: OpenCheck,
    ) -> (Result<Opened<()>, AppError>, Vec<String>) {
        let did = std::cell::RefCell::new(Vec::new());
        let note = |what: String| did.borrow_mut().push(what);
        let opened = rt.open(
            what,
            |_| true,
            || {
                note("prepare".into());
                Ok(())
            },
            |uuid, cwd| {
                note(format!("check {uuid} in {cwd}"));
                Ok(check)
            },
            || {
                note("spawn".into());
                Ok(())
            },
        );
        (opened, did.into_inner())
    }

    fn opening(resume_past: bool) -> Opening<'static> {
        Opening { project: "/p", uuid: Some("u1"), cwd: "/started", label: "main", resume_past }
    }

    const ELSEWHERE: OpenCheck = OpenCheck::Blocked { reason: Refusal::OpenElsewhere };
    const UNSURE: OpenCheck = OpenCheck::Blocked { reason: Refusal::Undecidable };

    /// 화면이 부탁했거나 주점에서 고른 세션이면, 시작한 폴더로 확인한 바로 뒤에 띄운다.
    /// 다른 세션은 확인하지 않는다.
    #[test]
    fn a_past_session_is_checked_in_its_own_folder_right_before_the_spawn() {
        let checked = ["prepare", "check u1 in /started", "spawn"];
        let mut rt = ClaudeRuntime::default();
        assert_eq!(open_with(&mut rt, &opening(true), OpenCheck::Free).1, checked, "asked by the tab");

        rt.chosen("u1".into(), OpenCheck::Free);
        assert_eq!(open_with(&mut rt, &opening(false), OpenCheck::Free).1, checked, "remembered");
        // 열렸으므로 이제 앱의 다른 세션과 같다.
        assert_eq!(open_with(&mut rt, &opening(false), UNSURE).1, ["prepare", "spawn"]);
    }

    /// 고른 세션은 어느 탭에서 열든, 열릴 때까지 되풀이해 확인한다.
    #[test]
    fn a_chosen_session_that_was_refused_is_checked_again() {
        let mut rt = ClaudeRuntime::default();
        rt.chosen("u1".into(), OpenCheck::Free);
        for check in [ELSEWHERE, UNSURE, ELSEWHERE] {
            let (opened, did) = open_with(&mut rt, &opening(false), check);
            let Err(e) = opened else { panic!("막힌 세션을 띄웠다") };
            assert!(e.message.contains("주점에서 다시 열면"), "{}", e.message);
            assert_eq!(did, ["prepare", "check u1 in /started"]);
        }
        // 띄우다 실패해도 연 것이 아니다.
        let failed = rt.open(&opening(false), |_| true, || Ok(()), |_, _| Ok(OpenCheck::Free), || {
            Err::<(), _>(AppError::new("no claude"))
        });
        assert!(failed.is_err());
        assert_eq!(rt.to_check.get("u1"), Some(&Doubt::Any));

        // 이미 열린 탭에 붙으면 더 확인할 것이 없다.
        rt.register(1, "/p".into(), "u1".into(), "main".into(), Arc::new(AtomicBool::new(false)));
        let (opened, did) = open_with(&mut rt, &opening(false), UNSURE);
        assert!(matches!(opened, Ok(Opened::Attached { id: 1, .. })) && did.is_empty());
        assert!(rt.to_check.is_empty());
    }

    /// 다른 프로젝트의 탭에 열려 있으면 준비도, 확인도, 띄우기도 하지 않는다.
    #[test]
    fn nothing_is_done_for_a_session_open_in_another_project() {
        let (mut rt, _s) = rt_with(1, "/q", "u1", "main");
        let (opened, did) = open_with(&mut rt, &opening(true), OpenCheck::Free);
        assert!(opened.is_err_and(|e| e.message.contains("/q")));
        assert!(did.is_empty(), "{did:?}");
    }

    /// 주점을 떠날 때 다른 곳에 열려 있던 세션은 그것이 확실한 동안만 막는다. 앱이 열어 둔
    /// 세션은 적지 않고, 고른 세션의 확인을 느슨하게 하지 않는다.
    #[test]
    fn a_session_open_outside_is_refused_only_while_that_is_certain() {
        let [outside, ours, chosen] = [1, 2, 3].map(|n| format!("{n}aaaaaaa-1111-2222-3333-444444444444"));
        let (mut rt, _s) = rt_with(1, "/q", &ours, "main");
        rt.chosen(chosen.clone(), OpenCheck::Free);
        let procs = [&outside, &ours, &chosen].map(|uuid| core_lib::live::ProcInfo {
            pid: 101,
            cwd: None,
            argv: ["claude", "--resume", uuid].map(String::from).into(),
            opaque: false,
            started: None,
        });
        let scan = core_lib::live::ProcScan { procs: procs.into(), ok: true };
        rt.open_elsewhere(&LiveProbe { scan, holders: HashSet::new() }, |_| true);
        assert_eq!(rt.to_check, HashMap::from([(outside.clone(), Doubt::Certain), (chosen, Doubt::Any)]));

        let what = Opening { uuid: Some(&outside), ..opening(false) };
        assert!(open_with(&mut rt, &what, ELSEWHERE).0.is_err());
        assert!(open_with(&mut rt, &what, ELSEWHERE).0.is_err(), "still");
        assert!(open_with(&mut rt, &what, UNSURE).0.is_ok());
        assert!(!rt.to_check.contains_key(&outside));
    }

    /// 화면이 보낸 폴더와 확인의 부탁이 그대로 넘어간다. 폴더가 없으면 열지 않는다.
    #[test]
    fn what_the_tab_asks_for_reaches_the_opening() {
        let asked = |cwd, resume_past| Opening::asked("/p", Some("u1"), cwd, "main", resume_past);
        let Ok(what) = asked(Some("/started"), Some(true)) else { panic!("폴더가 있는데 거절했다") };
        assert_eq!((what.project, what.uuid, what.cwd, what.label), ("/p", Some("u1"), "/started", "main"));
        assert!(what.resume_past);
        assert!(asked(Some("/started"), None).is_ok_and(|what| !what.resume_past));
        assert!(asked(None, Some(true)).is_err());
    }

    /// 고른 세션은 열 수 있다고 답할 때만 기억하고, 답은 바꾸지 않는다.
    #[test]
    fn only_a_chosen_session_that_is_free_is_remembered() {
        let mut rt = ClaudeRuntime::default();
        for check in [ELSEWHERE, UNSURE, OpenCheck::OpenInApp { project: "/q".into() }] {
            assert_eq!(rt.chosen("u1".into(), check.clone()), check);
        }
        assert!(rt.to_check.is_empty());
        assert_eq!(rt.chosen("u1".into(), OpenCheck::Free), OpenCheck::Free);
        assert_eq!(rt.to_check, HashMap::from([("u1".into(), Doubt::Any)]));
    }
}
