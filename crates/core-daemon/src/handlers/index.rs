use std::path::PathBuf;
use tnexus_index::CodebaseIndex;
use tnexus_protocol::{IndexBuildParams, IndexSearchParams, IndexSearchResult, RpcRequest};

use crate::rpc::{send_err, send_ok, Outbox};

pub async fn handle_status(req: RpcRequest, tx: Outbox) {
    let params: IndexBuildParams = match serde_json::from_value(req.params) {
        Ok(p) => p,
        Err(err) => {
            send_err(&tx, req.id, -32602, format!("Invalid params: {err}"));
            return;
        }
    };
    let root = PathBuf::from(params.workspace_root);
    match tokio::task::spawn_blocking(move || CodebaseIndex::status(&root)).await {
        Ok(Some(stats)) => send_ok(&tx, req.id, &stats),
        Ok(None) => send_ok(&tx, req.id, &serde_json::json!({ "indexed": false })),
        Err(err) => send_err(&tx, req.id, -32000, format!("Index status panicked: {err}")),
    }
}

pub async fn handle_build(req: RpcRequest, tx: Outbox) {
    let params: IndexBuildParams = match serde_json::from_value(req.params) {
        Ok(p) => p,
        Err(err) => {
            send_err(&tx, req.id, -32602, format!("Invalid params: {err}"));
            return;
        }
    };

    let root = PathBuf::from(params.workspace_root);
    match tokio::task::spawn_blocking(move || CodebaseIndex::build_or_update(&root)).await {
        Ok(Ok(stats)) => send_ok(&tx, req.id, &stats),
        Ok(Err(err)) => send_err(&tx, req.id, -32000, format!("Index build failed: {err:#}")),
        Err(err) => send_err(&tx, req.id, -32000, format!("Index worker panicked: {err}")),
    }
}

pub async fn handle_search(req: RpcRequest, tx: Outbox) {
    let params: IndexSearchParams = match serde_json::from_value(req.params) {
        Ok(p) => p,
        Err(err) => {
            send_err(&tx, req.id, -32602, format!("Invalid params: {err}"));
            return;
        }
    };

    let root = PathBuf::from(params.workspace_root);
    let query = params.query;
    let top_k = params.top_k;

    match tokio::task::spawn_blocking(move || CodebaseIndex::search(&root, &query, top_k)).await {
        Ok(Ok(hits)) => send_ok(&tx, req.id, &IndexSearchResult { hits }),
        Ok(Err(err)) => send_err(&tx, req.id, -32000, format!("Index search failed: {err:#}")),
        Err(err) => send_err(
            &tx,
            req.id,
            -32000,
            format!("Search worker panicked: {err}"),
        ),
    }
}
