# Feature Spec: 037 — Agent Run 断链自愈（Stuck-Session Self-Healing)

- **Status**: Implemented
- **Owner**: Agent
- **Affected Crates / Packages**: `core-protocol`, `core-daemon`, `core-web`, `core-llm`, `packages/webview-ui`, `docs/PROTOCOL.md`, `packages/shared-protocol/generated.ts`

## 1. Goal & Non-Goals

- **Goal**: 消除「会话永久卡在 streaming」这一类故障。任何一条 agent/chat run 无论经历
  LLM 流中断、daemon↔host TCP 断连、host 重启，UI 都能在有限时间内收到终止事件
  （`error` + `done`）并解除 busy 状态。
- **Non-Goals**: 不做断线续传（不重放丢失的 delta 事件）；不做多 daemon 冗余。

## 2. Protocol & Public Interfaces

1. 新 RPC `agent/activeRequests`（无参数）→ `AgentActiveRequestsResult`：
   ```ts
   export type AgentActiveRequestsResult = { request_ids: Array<string>, };
   ```
   daemon 返回当前注册表中仍可取消的 request_id 列表。
2. 新宿主通知 `agent/requestsDropped`（host → webview）：
   ```ts
   export type AgentRequestsDroppedPayload = { request_ids: Array<string>, reason: string, };
   ```
   daemon 断连/重启对账后，host 对每个「曾活跃但已消失」的 request 广播合成
   `agent/event`(error+done)（带 session_id/request_id/seq），再广播本通知以便 UI 复位。

## 3. Module Decomposition

- `core-daemon/src/cancel.rs`：`CancellationRegistry` 增加 `active_ids()`（列出未结束请求）。
- `core-daemon/src/handlers/agent.rs`：新增 `handle_active_requests`；`handle_run` 内 LLM 事件
  循环异常路径已有 emit；不变。
- `core-daemon/src/handlers/mod.rs`：路由 `"agent/activeRequests"`。
- `core-llm/src/stream_tools.rs`：`consume_tool_sse_stream` 在 SSE **提前 EOF**（未收到
  `[DONE]` 且已产出部分内容）时返回错误而非当成功结束；累计器记录 `saw_done`。
- `core-llm/src/anthropic_sse.rs`：同理，未收到 `message_stop` 的提前 EOF 报错。
- `core-web/src/daemon.rs`：`DaemonClient::connect` 后由 forwarder 触发对账（新增回调通道）；
  `request()` 写失败时清除陈旧 client，使下次调用重连。
- `core-web/src/http.rs`：`spawn_daemon_forwarder` 检测 daemon 连接更替/读循环退出 →
  调 `agent/activeRequests` 对账：host `active` 集合中不在 daemon 列表者，向 UI 广播合成
  error+done 事件与 `agent/requestsDropped`。
- `packages/webview-ui/src/hooks/sessionEvents.ts`：处理 `agent/requestsDropped`：对每个
  request_id 走既有 `reconcileActive(id,false)`/finalize 路径。
- `packages/shared-protocol/generated.ts`、`docs/PROTOCOL.md`：同步契约。

## 4. Failure Modes, Cancellation & Security

- 对账 RPC 失败 → 仅 `warn!`，不打断 forwarder 循环（下轮 2s 重试再试）。
- 合成事件沿用 `EventSequencer` 正常发号，UI 的 seq-gap 检测仍有效。
- `agent/activeRequests` 只回 request_id，无敏感数据；仍然仅 loopback TCP。
- LLM 提前 EOF 的错误经既有 `emit_llm_failure` → `error`+`done`，watchdog 兜底不变。

## 5. Test Plan

- `core-daemon`: `active_ids_lists_and_removes`（register→list→drop→list）。
- `core-llm`: `early_eof_without_done_is_error`（mock body stream 无 `[DONE]` 即断）。
- `core-web`: 既有 sanitize 测试保持通过；对账逻辑纯函数 `diff_dropped()` 单测。
- 手动验证：杀 daemon 子进程模拟 TCP 断连，UI 在 ≤5s 收到 error+done。
