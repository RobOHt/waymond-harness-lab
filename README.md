# Waymond Harness Lab

An interactive agent-harness, mental-model territory, memory-routing, and evaluation workbench built from a live audit of [Ambition](https://ambition.inc) (`ambition.inc` / `connect.html`) and its multi-harness coding-session architecture.

**Live demo:** <https://roboht.github.io/waymond-harness-lab/>

![Waymond Harness Lab — Session to Territory Workbench](docs/uat/01-bridge-territory.png)

## What it does

1. **Multi-Harness Session -> Mental-Model Territory (`Bridge`):**
   - Parses transcripts from **6 coding harnesses** (`Claude Code`, `Codex`, `Pi`, `Oh My Pi`, `T3 Code`, and `Hermes`, plus custom pasted logs) into one canonical event DAG.
   - Runs a deterministic **pre-egress PII & secret scrubber** (JWTs, `sk-` / `ghp_` API keys, Bearer headers, emails, macOS/Windows home paths, phones, IPv4 addresses) with zero-leak verification before any session leaves the local machine.
   - Computes per-concept **Delegation Gap scores**, cites only in-session turn IDs, lets you toggle `Own` / `Curious` / `Skip` dispositions (matching Ambition's coding-project territory flow), checks your mental model with a **Productive Friction** diagnostic question before emitting the grounded Waymond kickoff prompt, and lets you grade candidate Waymond responses against a deterministic friction rubric.

2. **Context & Memory Router (`Harness`):**
   - Compares **4 real harness topologies** (`Pi Minimal` 4-tool core vs `Oh My Pi` 31-tool IDE surface vs `Hermes` curated memory loop vs `Ambition Hybrid` bounded Memory Capsule) with live UTF-8 byte & headroom budgeting.
   - Reproduces hard-negative retrieval traps (polysemous `handoff`, `bug`, `checkout redesign`, `choose a desk to purchase`, and out-of-vocab app identifiers like `PassageStore`), contrasting `Naive Word Vectors` against `Scoped Hybrid + Hard-Negative Abstention Gate`.
   - Enforces the **Waymond -> Coach privacy boundary** (blocking `personal_private` memories fail-closed from entering shared group channels), **outcome-scoped memory pruning** (`expired` / `mastered` vs `active`), and a live **fail-closed citation verifier** rejecting uncited, oversized, or out-of-session claims with `insufficient_evidence`.

3. **60-Case Structured Eval Benchmark & RLVR Post-Training Data Engine (`Evals & RLVR`):**
   - Runs **60 deterministic evaluation cases** across 5 suites (`hard-negative-retrieval`, `fail-closed-citations`, `productive-friction`, `pii-and-boundary`, `live-ambition-regressions`) with **byte-for-byte SHA-256 parity** between the browser TypeScript engine and a zero-dependency Python reference mirror (`e3ba48a0feb2c35b1bd6d887e4481af5b2cfcb9274103417e278e589587158a9`).
   - Exports verifier-backed **DPO preference pairs & GRPO / RLVR trajectories** as downloadable JSONL directly derived from the deterministic verifiers.

4. **Live `ambition.inc` Production Audit & `connect.html` Fix Lab (`Live Audit`):**
   - Interactive HEAD-vs-Patched reproducer for two real bugs verified on `https://ambition.inc/connect.html` (and `assets/connect-WhxCqenW.js`) on 2026-12-22:
     - **Dead fallback DNS (`NXDOMAIN`):** `connect.html` injects `globalThis.__AMBITION_CONFIG__.VITE_BACKEND_URL = "https://api-production.ambition.inc"`, yet `connect-WhxCqenW.js` hardcodes `var V = "https://api.ambition.inc/api/auth/google/login"`, which fails DNS resolution.
     - **Missing hostname allowlist in `L(e)` (`?login=`):** While `R(e)` (`?resume=`) and `B(e)` (`?consent=`) enforce `hostname === "ambition.inc" || hostname.endsWith(".ambition.inc")`, `L(e)` omits the host check, allowing `?login=https://<untrusted>/api/auth/google/login` to rewrite the primary `"Sign in with Google"` button href.
   - Includes a clean drop-in unified diff covering both fixes plus an unauthenticated boot guard to stop the duplicate `401 Missing Bearer token` console errors on `/` and `/g/friends-of-ambition`.

5. **Zero-Dependency Python Reference CLI & Stdio MCP Server:**
   - `PYTHONPATH=python python -m ambition_harness_lab eval` — runs the 60-case suite and emits the parity SHA-256 digest.
   - `PYTHONPATH=python python -m ambition_harness_lab scrub --text "..."` — local PII/secret scrubber.
   - `PYTHONPATH=python python -m ambition_harness_lab audit --query "?login=https://evil.example/api/auth/google/login"` — live `connect.html` HEAD vs Patched audit.
   - `PYTHONPATH=python python -m ambition_harness_lab export-rlvr` — writes verifiable-reward JSONL trajectories.
   - `PYTHONPATH=python python -m ambition_harness_lab mcp` — stdio JSON-RPC 2.0 MCP server exposing 7 tools (`normalize_harness_session`, `scrub_transcript_pii`, `extract_knowledge_territory`, `route_memory_capsule`, `verify_citations_fail_closed`, `audit_connect_url`, `run_harness_eval_suite`).

## Scope and honest limitations

This is an isolated single-engineer workbench built against Ambition's public web surfaces (`ambition.inc`, `connect.html`, `catalyst.ambition.inc`) and public open-source context harnesses rather than Ambition's private invite-gated backend or macOS Tauri app. The retrieval and friction checks use deterministic lexical/hybrid heuristics and curated corpora rather than live LLM inference, production PostHog/LiveKit state, or full GPU post-training runs.

## How it was tested

```bash
# TypeScript unit tests (13/13) & production build
npm ci
npm test
npm run build

# Python unit, CLI, and live stdio MCP server tests (11/11)
python -m unittest discover -s tests -v

# Cross-language TypeScript <-> Python 60/60 SHA-256 parity check
python scripts/verify_parity.py
```

End-to-end UAT screenshots of the live deployed site (`https://roboht.github.io/waymond-harness-lab/`) are archived in [`docs/uat/`](docs/uat/).
