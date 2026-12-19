//! Multi-step Agent runtime with built-in workspace tools, Fast Apply edits,
//! automatic shadow checkpoints, and safe workspace command execution.

pub mod approval;
mod context_budget;
pub mod diagnostics;
pub mod mcp;
mod mock;
mod prompts;
pub mod rules;
mod runner;
pub mod sandbox;
mod tool_loop;
mod tools;

pub use approval::ApprovalRegistry;
pub use diagnostics::DiagnosticsRegistry;
pub use runner::AgentRunner;
