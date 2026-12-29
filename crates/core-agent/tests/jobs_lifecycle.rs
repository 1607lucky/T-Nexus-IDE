#[cfg(unix)]
mod unix_tests {
    use serde_json::json;
    use tokio_util::sync::CancellationToken;

    use tnexus_agent::jobs::{
        await_job, clear_finished_jobs, kill_job, list_jobs, start_job, write_job_stdin,
    };

    #[tokio::test]
    async fn lifecycle_start_stdin_await_kill_and_clear() {
        let dir = std::env::temp_dir();
        assert!(start_job(&dir, &json!({ "command": "   " })).await.is_err());

        let started = start_job(
            &dir,
            &json!({ "command": "while IFS= read -r line; do echo \"GOT:$line\"; done" }),
        )
        .await
        .expect("start_job");
        let job_id = started
            .strip_prefix("Started background job ")
            .expect("job id prefix")
            .to_string();

        let wrote = write_job_stdin(&json!({ "job_id": job_id, "input": "你好世界\n" }))
            .await
            .expect("write_job_stdin");
        assert!(wrote.contains("bytes"));

        let cancel = CancellationToken::new();
        let waited = await_job(&json!({ "job_id": job_id, "wait_secs": 3 }), &cancel)
            .await
            .expect("await_job");
        assert!(
            waited.contains("GOT:你好世界"),
            "unexpected output: {waited}"
        );

        let list = list_jobs().await;
        let entry = list.iter().find(|j| j.id == job_id).expect("job in list");
        assert!(entry.running);
        assert!(entry.pid.is_some());

        let after_kill = kill_job(&job_id).await.expect("kill_job");
        let killed = after_kill
            .iter()
            .find(|j| j.id == job_id)
            .expect("killed job in list");
        assert!(!killed.running);
        assert_eq!(killed.exit_code, Some(-1));

        let stdin_err = write_job_stdin(&json!({ "job_id": job_id, "input": "again\n" }))
            .await
            .expect_err("stdin on exited job should fail");
        assert!(stdin_err.to_string().contains("already exited"));

        let remaining = clear_finished_jobs().await;
        assert!(!remaining.iter().any(|j| j.id == job_id));
    }

    #[tokio::test]
    async fn kill_on_already_exited_job_preserves_exit_code_and_await_respects_cancel() {
        let dir = std::env::temp_dir();
        let started = start_job(&dir, &json!({ "command": "echo done" }))
            .await
            .expect("start_job");
        let job_id = started
            .strip_prefix("Started background job ")
            .expect("job id prefix")
            .to_string();

        let cancel = CancellationToken::new();
        let out = await_job(&json!({ "job_id": job_id, "wait_secs": 3 }), &cancel)
            .await
            .expect("await_job");
        assert!(out.contains("exited 0"));

        let after_kill = kill_job(&job_id).await.expect("kill_job on exited");
        let entry = after_kill
            .iter()
            .find(|j| j.id == job_id)
            .expect("job present");
        assert_eq!(entry.exit_code, Some(0));

        let sleeping = start_job(&dir, &json!({ "command": "sleep 30" }))
            .await
            .expect("start sleep");
        let sleep_id = sleeping
            .strip_prefix("Started background job ")
            .expect("sleep id")
            .to_string();
        let pre_cancel = CancellationToken::new();
        pre_cancel.cancel();
        let t0 = std::time::Instant::now();
        let cancelled_out = await_job(&json!({ "job_id": sleep_id, "wait_secs": 30 }), &pre_cancel)
            .await
            .expect("cancelled await_job");
        assert!(cancelled_out.contains("still running"));
        assert!(t0.elapsed() < std::time::Duration::from_secs(2));

        let _ = kill_job(&sleep_id).await;
        let _ = clear_finished_jobs().await;
    }

    #[tokio::test]
    async fn await_returns_immediately_when_unread_output_exists() {
        let dir = std::env::temp_dir();
        let started = start_job(&dir, &json!({ "command": "echo READY && sleep 20" }))
            .await
            .expect("start_job");
        let job_id = started
            .strip_prefix("Started background job ")
            .expect("job id")
            .to_string();

        tokio::time::sleep(std::time::Duration::from_millis(250)).await;
        let t0 = std::time::Instant::now();
        let cancel = CancellationToken::new();
        let out = await_job(&json!({ "job_id": job_id, "wait_secs": 10 }), &cancel)
            .await
            .expect("await_job");
        assert!(out.contains("READY"), "unexpected output: {out}");
        assert!(
            t0.elapsed() < std::time::Duration::from_secs(2),
            "await_job waited unnecessarily: {:?}",
            t0.elapsed()
        );

        let _ = kill_job(&job_id).await;
        let _ = clear_finished_jobs().await;
    }
}
