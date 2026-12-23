use std::path::Path;

use serde::{Deserialize, Serialize};

use crate::mcp::config::load_mcp_config;
use crate::prompts::AGENT_SYSTEM_PROMPT;
use crate::rules::load_workspace_rules;
use crate::skills::load_skills;
use crate::tools::subagent::{subagent_prompt, subagent_tool_definitions};
use crate::tools::{read_only_tool_definitions, tool_definitions};

/// One line in the context usage report.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ContextCategory {
    pub label: String,
    /// Estimated tokens for this category.
    pub tokens: u64,
}

/// Full context usage report for the composer context ring popover.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ContextReport {
    pub max_tokens: u64,
    pub used_tokens: u64,
    pub categories: Vec<ContextCategory>,
}

const CONTEXT_WINDOW_TOKENS: u64 = 128_000;

fn estimate_tokens(text: &str) -> u64 {
    (text.chars().count() as u64).div_ceil(4)
}

fn estimate_json_tokens(value: &serde_json::Value) -> u64 {
    estimate_tokens(&value.to_string())
}

/// Builds a static breakdown of the prompt/tool context that will be sent to the model.
pub fn build_context_report(
    workspace_root: &Path,
    context_window_tokens: Option<u64>,
) -> ContextReport {
    let system_prompt = estimate_tokens(AGENT_SYSTEM_PROMPT);

    let unbound = crate::sandbox::is_unbound_workspace(workspace_root);
    let tool_definitions_tokens = if unbound {
        crate::tools::unbound_tool_definitions(false)
            .iter()
            .map(estimate_json_tokens)
            .sum()
    } else {
        let tool_tokens: u64 = tool_definitions().iter().map(estimate_json_tokens).sum();
        let read_only_tokens: u64 = read_only_tool_definitions()
            .iter()
            .map(estimate_json_tokens)
            .sum();
        tool_tokens.max(read_only_tokens)
    };

    let rules_tokens = estimate_tokens(&load_workspace_rules(workspace_root));
    let (skills_body, _) = load_skills(workspace_root, None);
    let skills_tokens = estimate_tokens(&skills_body);

    let mcp_tokens = if unbound {
        0
    } else {
        estimate_mcp_tokens(workspace_root)
    };

    let subagent_tokens = estimate_tokens(subagent_prompt())
        + subagent_tool_definitions()
            .iter()
            .map(estimate_json_tokens)
            .sum::<u64>();

    let categories = vec![
        ContextCategory {
            label: "System prompt".into(),
            tokens: system_prompt,
        },
        ContextCategory {
            label: "Tool definitions".into(),
            tokens: tool_definitions_tokens,
        },
        ContextCategory {
            label: "Rules".into(),
            tokens: rules_tokens,
        },
        ContextCategory {
            label: "Skills".into(),
            tokens: skills_tokens,
        },
        ContextCategory {
            label: "MCP & dynamic tools".into(),
            tokens: mcp_tokens,
        },
        ContextCategory {
            label: "Subagent definitions".into(),
            tokens: subagent_tokens,
        },
        ContextCategory {
            label: "Conversation".into(),
            tokens: 0,
        },
    ];

    let static_used: u64 = categories.iter().map(|c| c.tokens).sum();
    ContextReport {
        max_tokens: context_window_tokens.unwrap_or(CONTEXT_WINDOW_TOKENS),
        used_tokens: static_used,
        categories,
    }
}

fn estimate_mcp_tokens(workspace_root: &Path) -> u64 {
    let Ok(Some(cfg)) = load_mcp_config(workspace_root) else {
        return 0;
    };
    let mut total = 0u64;
    for (name, server) in &cfg.mcp_servers {
        if server.disabled {
            continue;
        }
        total += estimate_tokens(name);
        total += estimate_tokens(&server.command);
        for arg in &server.args {
            total += estimate_tokens(arg);
        }
    }
    total
}
