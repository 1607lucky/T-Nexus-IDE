# Contributing to T-Nexus IDE

Thank you for contributing to **T-Nexus IDE**! To keep quality consistent across human contributors, autonomous agents, and different AI IDEs, please follow this workflow.

## 1. Read the Single Source of Truth

Before coding, read:
- [AGENTS.md](./AGENTS.md) — Core invariants, layer boundaries, and forbidden patterns
- [docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md) — Crate DAG & runtime isolation
- [docs/PROTOCOL.md](./docs/PROTOCOL.md) — JSON-RPC 2.0 contract

## 2. Environment Setup

```bash
rustup default stable
npm install
```

## 3. Formatting & Quality Gate

Run auto-formatting whenever needed:

```bash
npm run fmt
```

Before committing or opening a Pull Request, **always run the full verification gate**:

```bash
npm run verify
```

## 4. Commit Convention

Use [Conventional Commits](https://www.conventionalcommits.org/):
- `feat(core-index): ...`
- `fix(core-edit): ...`
- `refactor(extension): ...`
- `docs(protocol): ...`
- `chore(ci): ...`
