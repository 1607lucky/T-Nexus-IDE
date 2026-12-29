//! Multi-step Agent runtime with built-in workspace tools, Fast Apply edits,
//! automatic shadow checkpoints, and safe workspace command execution.

pub mod approval;
pub mod approval_desc;
pub mod buffers;
mod context_budget;
pub mod context_report;
mod detached;
pub mod diagnostics;
mod history;
mod history_budget;
mod history_compact;
mod hooks;
pub mod host_bridge;
mod host_tools;
pub mod jobs;
mod loop_guard;
pub mod mcp;
mod mock;
mod prompts;
mod questions;
pub mod rules;
pub mod runner;
mod runner_state;
pub mod safe_cmd;
pub mod sandbox;
mod skills;
mod steer;
mod subagent_pool;
mod todos;
mod tool_loop;
mod tool_parallel;
mod tool_support;
pub mod tools;

pub use approval::ApprovalRegistry;
pub use buffers::BufferStore;
pub use diagnostics::DiagnosticsRegistry;
pub use host_bridge::HostRegistry;
pub use questions::QuestionRegistry;
pub use runner::AgentRunner;
pub use steer::SteerRegistry;
