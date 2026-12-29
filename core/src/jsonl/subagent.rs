//! One subagent's record: what it did and what it answered.

use std::io;
use std::path::Path;

use serde::Serialize;

use crate::jsonl::{agent_transcripts, find_session_jsonl, SessionTail};
use crate::timeline::TimelineItem;

#[derive(Debug, Serialize)]
pub struct SubagentRecord {
    /// Its tool calls and reasoning, in order.
    pub items: Vec<TimelineItem>,
    /// Its last answer. `None` while it still has something to do after what it
    /// last said, or when it ended without one.
    pub last_answer: Option<String>,
}

/// Read the transcript of subagent `agent_id` of session `session_id`, including one
/// that a workflow started. `Ok(None)` when there is no such transcript. `root` is
/// the session's working directory (for project labels).
///
/// Both ids become path parts: the caller checks them (`snapshot::is_safe_uuid`).
pub fn read_subagent(
    projects_root: &Path,
    root: &str,
    session_id: &str,
    agent_id: &str,
) -> io::Result<Option<SubagentRecord>> {
    let Some(main) = find_session_jsonl(projects_root, session_id)? else { return Ok(None) };
    let Some(path) = agent_transcripts(&main.with_extension("").join("subagents"))?.remove(agent_id)
    else {
        return Ok(None);
    };
    let mut tail = SessionTail::new(root, agent_id, path);
    tail.poll()?;
    Ok(Some(SubagentRecord {
        items: tail.timeline().items().to_vec(),
        last_answer: tail.last_answer().map(str::to_string),
    }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::{json, Value};

    const SESSION: &str = "aaaaaaaa-1111-2222-3333-444444444444";

    fn says(text: &str) -> Value {
        json!({ "type": "assistant", "message": { "role": "assistant", "content": [{ "type": "text", "text": text }] } })
    }
    fn asked(text: &str) -> Value {
        json!({ "type": "user", "message": { "role": "user", "content": text } })
    }
    /// A tool call and its result.
    fn calls(id: &str, name: &str, input: Value) -> [Value; 2] {
        [
            json!({ "type": "assistant", "message": { "role": "assistant", "content": [
                { "type": "tool_use", "id": id, "name": name, "input": input }
            ] } }),
            json!({ "type": "user", "message": { "role": "user", "content": [
                { "type": "tool_result", "tool_use_id": id, "content": "ok" }
            ] } }),
        ]
    }

    /// Read a subagent that wrote `lines` to `file` in the session's subagent folder.
    fn read(tag: &str, file: &str, lines: &[Value]) -> Option<SubagentRecord> {
        let root = std::env::temp_dir().join(format!("mt-subagent-{}-{tag}", std::process::id()));
        let path = root.join("-work").join(SESSION).join("subagents").join(file);
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(root.join(format!("-work/{SESSION}.jsonl")), "").unwrap();
        std::fs::write(path, lines.iter().map(|l| format!("{l}\n")).collect::<String>()).unwrap();
        let record = read_subagent(&root, "/work", SESSION, "a1");
        let _ = std::fs::remove_dir_all(&root);
        record.unwrap()
    }

    /// 마지막 답은 더 한 일이 없을 때의 마지막 글이거나, 부른 쪽에 넘긴 글이다
    #[test]
    fn the_last_answer_is_the_last_text_or_the_report_handed_back() {
        let [call, result] = calls("t1", "Bash", json!({ "command": "ls" }));
        let answer = |tag: &str, lines: &[Value]| read(tag, "agent-a1.jsonl", lines).unwrap().last_answer;
        let work = [asked("찾아 줘"), says("찾아보겠습니다"), call, result];
        assert_eq!(answer("working", &work), None, "said before a tool call");

        let done = [&work[..], &[says("찾았습니다"), says("두 곳입니다")]].concat();
        assert_eq!(answer("text", &done).as_deref(), Some("찾았습니다\n두 곳입니다"));

        let handed = [&work[..], &[says("넘기겠습니다")], &calls("t2", "SubagentHandback", json!({ "message": "보고" }))].concat();
        assert_eq!(answer("handback", &handed).as_deref(), Some("보고"));

        let repeated = [&handed[..], &[says("보고 전문")]].concat();
        assert_eq!(answer("repeated", &repeated).as_deref(), Some("보고 전문"), "the report said once more");

        let again = [&handed[..], &[asked("하나 더")]].concat();
        assert_eq!(answer("again", &again), None, "called again, not answered yet");
    }

    /// 중단되어도 그 전에 남긴 글은 남는다
    #[test]
    fn what_was_said_before_an_interruption_is_kept() {
        let lines = [asked("찾아 줘"), says("한 곳을 찾았습니다"), asked("[Request interrupted by user]")];
        let record = read("interrupted", "agent-a1.jsonl", &lines).unwrap();
        assert_eq!(record.last_answer.as_deref(), Some("한 곳을 찾았습니다"));
    }

    /// 워크플로가 띄운 서브에이전트의 기록도 읽는다
    #[test]
    fn a_subagent_started_by_a_workflow_is_read_too() {
        let lines = calls("t1", "Bash", json!({ "command": "ls" }));
        let record = read("workflow", "workflows/wf_1/agent-a1.jsonl", &lines).unwrap();
        assert_eq!(record.items.iter().map(|i| i.title.as_str()).collect::<Vec<_>>(), ["ls"]);
        assert!(read("other", "agent-a2.jsonl", &lines).is_none(), "no such subagent");
    }
}
