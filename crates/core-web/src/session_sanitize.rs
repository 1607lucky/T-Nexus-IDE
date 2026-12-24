use std::collections::HashSet;

use serde_json::Value;

use crate::sessions::SavedSession;

pub fn hydrate_tabs_messages(data: &mut Value, sessions: &[SavedSession]) {
    let Some(tabs) = data.get_mut("tabs").and_then(Value::as_array_mut) else {
        return;
    };
    for tab in tabs.iter_mut() {
        let Some(obj) = tab.as_object_mut() else {
            continue;
        };
        let has_messages = obj
            .get("messages")
            .and_then(Value::as_array)
            .is_some_and(|items| !items.is_empty());
        if has_messages {
            continue;
        }
        let Some(id) = obj.get("id").and_then(Value::as_str) else {
            continue;
        };
        if let Some(session) = sessions.iter().find(|item| item.id == id) {
            if session
                .messages
                .as_array()
                .is_some_and(|items| !items.is_empty())
            {
                obj.insert("messages".into(), session.messages.clone());
            }
        }
    }
}

pub fn sanitize_tabs_data(data: &mut Value, active_ids: &HashSet<String>) -> bool {
    let Some(tabs) = data.get_mut("tabs").and_then(Value::as_array_mut) else {
        return false;
    };
    let mut changed = false;
    for tab in tabs.iter_mut() {
        let Some(obj) = tab.as_object_mut() else {
            continue;
        };
        if let Some(active_id) = find_active_request(obj, active_ids) {
            if obj.get("busy").and_then(Value::as_bool) != Some(true) {
                obj.insert("busy".into(), Value::Bool(true));
                changed = true;
            }
            if obj.get("activeRequestId").and_then(Value::as_str) != Some(active_id.as_str()) {
                obj.insert("activeRequestId".into(), Value::String(active_id));
                changed = true;
            }
        } else if obj.get("busy").and_then(Value::as_bool).unwrap_or(false)
            || obj.get("activeRequestId").is_some_and(|v| !v.is_null())
        {
            obj.insert("busy".into(), Value::Bool(false));
            obj.insert("activeRequestId".into(), Value::Null);
            changed = true;
        }
        if let Some(msgs) = obj.get_mut("messages") {
            if sanitize_messages_value(msgs, active_ids) {
                changed = true;
            }
        }
    }
    changed
}

fn find_active_request(
    obj: &serde_json::Map<String, Value>,
    active_ids: &HashSet<String>,
) -> Option<String> {
    if let Some(id) = obj.get("activeRequestId").and_then(Value::as_str) {
        if active_ids.contains(id) {
            return Some(id.to_string());
        }
    }
    let messages = obj.get("messages").and_then(Value::as_array)?;
    for msg in messages {
        if msg.get("streaming").and_then(Value::as_bool) != Some(true) {
            continue;
        }
        if let Some(id) = msg.get("id").and_then(Value::as_str) {
            if active_ids.contains(id) {
                return Some(id.to_string());
            }
        }
    }
    None
}

pub fn sanitize_messages_value(messages: &mut Value, active_ids: &HashSet<String>) -> bool {
    let Some(msgs) = messages.as_array_mut() else {
        return false;
    };
    let mut changed = false;
    for msg in msgs.iter_mut() {
        let is_active = msg
            .get("id")
            .and_then(Value::as_str)
            .is_some_and(|id| active_ids.contains(id));
        if is_active {
            continue;
        }
        if sanitize_interrupted_message(msg) {
            changed = true;
        }
    }
    changed
}

fn sanitize_interrupted_message(msg: &mut Value) -> bool {
    let Some(obj) = msg.as_object_mut() else {
        return false;
    };
    let mut changed = false;
    if obj
        .get("streaming")
        .and_then(Value::as_bool)
        .unwrap_or(false)
    {
        obj.insert("streaming".into(), Value::Bool(false));
        let finished = now_ms();
        obj.insert("finishedAt".into(), Value::from(finished));
        if let Some(started) = obj.get("startedAt").and_then(Value::as_u64) {
            obj.insert(
                "durationMs".into(),
                Value::from(finished.saturating_sub(started)),
            );
        }
        if obj.get("error").is_none() {
            obj.insert(
                "error".into(),
                Value::String("服务已重启，该轮对话已中断，可点击重试。".into()),
            );
        }
        changed = true;
    }
    if let Some(approvals) = obj.get_mut("approvals").and_then(Value::as_array_mut) {
        for apr in approvals.iter_mut() {
            if let Some(a) = apr.as_object_mut() {
                if a.get("decision").is_none() {
                    a.insert("decision".into(), Value::String("rejected".into()));
                    changed = true;
                }
            }
        }
    }
    if let Some(questions) = obj.get_mut("questions").and_then(Value::as_array_mut) {
        for question in questions.iter_mut() {
            if let Some(q) = question.as_object_mut() {
                if q.get("answer").is_none_or(Value::is_null) {
                    q.insert("answer".into(), Value::String("已中断".into()));
                    changed = true;
                }
            }
        }
    }
    changed
}

fn now_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn sanitize_interrupted_message_marks_streaming_false_and_rejects_approvals() {
        let mut msg = json!({
            "id": "m1",
            "role": "assistant",
            "streaming": true,
            "startedAt": 1000,
            "approvals": [{ "approvalId": "a1" }, { "approvalId": "a2", "decision": "approved" }],
            "questions": [{ "questionId": "q1" }, { "questionId": "q2", "answer": "Option A" }]
        });
        assert!(sanitize_interrupted_message(&mut msg));
        assert_eq!(msg["streaming"], Value::Bool(false));
        assert!(msg["finishedAt"].as_u64().is_some());
        assert!(msg["durationMs"].as_u64().is_some());
        assert_eq!(
            msg["approvals"][0]["decision"],
            Value::String("rejected".into())
        );
        assert_eq!(
            msg["approvals"][1]["decision"],
            Value::String("approved".into())
        );
        assert_eq!(
            msg["questions"][0]["answer"],
            Value::String("已中断".into())
        );
        assert_eq!(
            msg["questions"][1]["answer"],
            Value::String("Option A".into())
        );
        assert!(!sanitize_interrupted_message(&mut msg));
    }

    #[test]
    fn keeps_streaming_message_when_request_is_active() {
        let active: HashSet<String> = ["req-active".to_string()].into_iter().collect();
        let mut msgs = json!([
            { "id": "req-active", "streaming": true },
            { "id": "req-old", "streaming": true }
        ]);
        assert!(sanitize_messages_value(&mut msgs, &active));
        assert_eq!(msgs[0]["streaming"], Value::Bool(true));
        assert_eq!(msgs[1]["streaming"], Value::Bool(false));
        assert!(msgs[1]["error"].is_string());
    }

    #[test]
    fn sanitize_tabs_preserves_busy_for_active_request() {
        let active: HashSet<String> = ["req-active".to_string()].into_iter().collect();
        let mut tabs = json!({
            "tabs": [
                { "id": "t1", "busy": false, "activeRequestId": null, "messages": [{ "id": "req-active", "streaming": true }] },
                { "id": "t2", "busy": true, "activeRequestId": "req-dead", "messages": [{ "id": "req-dead", "streaming": true }] }
            ]
        });
        assert!(sanitize_tabs_data(&mut tabs, &active));
        assert_eq!(tabs["tabs"][0]["busy"], Value::Bool(true));
        assert_eq!(tabs["tabs"][0]["activeRequestId"], "req-active");
        assert_eq!(
            tabs["tabs"][0]["messages"][0]["streaming"],
            Value::Bool(true)
        );
        assert_eq!(tabs["tabs"][1]["busy"], Value::Bool(false));
        assert_eq!(
            tabs["tabs"][1]["messages"][0]["streaming"],
            Value::Bool(false)
        );
    }

    #[test]
    fn hydrate_tabs_messages_restores_empty_tab_from_saved_session() {
        let session = SavedSession {
            id: "s1".into(),
            title: "t".into(),
            mode: "agent".into(),
            updated_at: 1,
            messages: json!([{ "id": "m1", "role": "user", "content": "hi" }]),
            pinned: false,
            target: None,
            permission_mode: None,
        };
        let mut tabs = json!({
            "tabs": [
                { "id": "s1", "messages": [] },
                { "id": "s2", "messages": [{ "id": "m2" }] }
            ]
        });
        hydrate_tabs_messages(&mut tabs, &[session]);
        assert_eq!(tabs["tabs"][0]["messages"][0]["content"], "hi");
        assert_eq!(tabs["tabs"][1]["messages"][0]["id"], "m2");
    }
}
