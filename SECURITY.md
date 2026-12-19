# Security Policy — T-Nexus IDE

## Security Boundaries

Because **T-Nexus IDE** includes an autonomous Agent capable of reading/writing workspace files and executing commands, the following invariants are strictly enforced:

1. **Workspace Sandbox**: All Agent file operations are restricted to paths strictly inside the active workspace root (`crates/core-agent/src/sandbox.rs`). Absolute paths and `..` traversal are rejected.
2. **Pre-Edit Shadow Checkpoints**: Every Agent file modification creates a local snapshot under `.t-nexus/checkpoints/` before mutating disk.
3. **Local-First Indexing**: Codebase indexes are stored exclusively on local disk (`.t-nexus/index/`). No code is transmitted externally unless the user configures an external LLM endpoint.
4. **BYOK Secret Handling**: API keys configured via `tnexus.llm.apiKey` are never logged to `stderr` or written into `.t-nexus/` index/checkpoint files.

## Reporting a Vulnerability

Please **do not** open public GitHub issues for security vulnerabilities (such as sandbox escapes, command injection, or credential leakage).

Instead, report vulnerabilities privately via GitHub Security Advisories on this repository with:
- A description of the vulnerability and impact
- Minimal reproduction steps
- Affected version / commit hash

We aim to acknowledge reports within 48 hours.
