//! Multi-step Agent runtime with built-in workspace tools, Fast Apply edits,
//! automatic shadow checkpoints, and safe workspace command execution.

pub mod mcp;
mod mock;
mod prompts;
pub mod rules;
mod runner;
pub mod sandbox;
mod tools;

pub use runner::AgentRunner;
