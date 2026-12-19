## Summary

<!-- Briefly describe what changed and why. -->

## Architectural & Quality Checklist

- [ ] Read and followed `AGENTS.md` (Rust owns heavy logic; `packages/extension` & `webview-ui` stay thin)
- [ ] No `println!` / `stdout` logging added in Rust crates (JSON-RPC stream integrity preserved)
- [ ] If JSON-RPC contracts changed, updated `crates/core-protocol`, `crates/core-daemon`, `packages/extension`, and `docs/PROTOCOL.md` together
- [ ] Passed `npm run verify` (`cargo fmt`, `cargo clippy -D warnings`, `cargo test`, TS typecheck, build, Prettier)
