# Feature Spec: <Feature Name>

- **Status**: Draft | Approved | Implemented
- **Owner**: <Human / Agent>
- **Affected Crates / Packages**: `core-protocol`, `core-...`, `packages/...`

## 1. Goal & Non-Goals

- **Goal**: What problem does this solve?
- **Non-Goals**: What is explicitly out of scope?

## 2. Protocol & Public Interfaces

Define exact JSON-RPC methods, Rust `struct`/`trait` signatures, or TS interfaces before writing implementation code.

## 3. Module Decomposition

List files to create/modify and confirm every file stays under the 400-line limit with clear single responsibility.

## 4. Failure Modes, Cancellation & Security

- How are errors propagated (no silent catches)?
- How is cancellation / timeout handled?
- What path/command/resource bounds apply?

## 5. Test Plan

List deterministic unit and integration tests to add.
