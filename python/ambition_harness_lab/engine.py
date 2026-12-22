"""Zero-dependency Python parity mirror of src/engine/*.ts for waymond-harness-lab."""

from __future__ import annotations

import hashlib
import json
import math
import re
from pathlib import Path
from typing import Any
from urllib.parse import parse_qsl, quote, urlsplit, urlunsplit

REPO_ROOT = Path(__file__).resolve().parents[2]
DATA_DIR = REPO_ROOT / "data"


def _load_json(filename: str) -> Any:
    with (DATA_DIR / filename).open("r", encoding="utf-8") as fh:
        return json.load(fh)


SAMPLE_SESSIONS: list[dict[str, Any]] = _load_json("sample-sessions.json")
MEMORY_CORPUS: list[dict[str, Any]] = _load_json("memory-corpus.json")
EVAL_SUITE: list[dict[str, Any]] = _load_json("eval-suite.json")


def _round_half_up(value: float) -> int:
    return int(math.floor(value + 0.5))


def _round4(value: float) -> float:
    return math.floor(value * 10000.0 + 0.5) / 10000.0


def _clamp(value: int, low: int, high: int) -> int:
    return max(low, min(high, value))


def _bool_str(value: bool) -> str:
    return "true" if value else "false"


def canonical_json_dumps(value: Any) -> str:
    return json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=False)


def sha256_hex(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


# ---------------------------------------------------------------------------
# PII Scrubber (parity with src/engine/scrubber.ts)
# ---------------------------------------------------------------------------

_JWT_RE = re.compile(r"eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+", re.ASCII)
_API_KEY_RE = re.compile(
    r"(?:sk-(?:(?:live|proj|test)-)?[A-Za-z0-9_-]{12,}|ghp_[A-Za-z0-9]{20,}|gho_[A-Za-z0-9]{20,})",
    re.ASCII,
)
_BEARER_RE = re.compile(r"(Bearer\s+)([A-Za-z0-9._-]{12,})", re.ASCII)
_EMAIL_RE = re.compile(r"[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}", re.ASCII)
_POSIX_HOME_RE = re.compile(r"(/Users/|/home/)([A-Za-z0-9._-]+)(/)", re.ASCII)
_WIN_HOME_RE = re.compile(
    r"([A-Za-z]:\\{1,2}Users\\{1,2})([A-Za-z0-9._-]+)(\\{1,2})", re.ASCII
)
_PHONE_RE = re.compile(r"(?:\(\d{3}\)\s*|\b\d{3}-)\d{3}-\d{4}\b", re.ASCII)
_IPV4_RE = re.compile(r"\b(?:\d{1,3}\.){3}\d{1,3}\b", re.ASCII)

_RESIDUAL_CHECKS: list[tuple[str, re.Pattern[str]]] = [
    ("residual_jwt", _JWT_RE),
    ("residual_api_key", _API_KEY_RE),
    ("residual_bearer_token", re.compile(r"Bearer\s+[A-Za-z0-9._-]{12,}", re.ASCII)),
    ("residual_email", _EMAIL_RE),
    ("residual_home_path", re.compile(r"(?:/Users/|/home/)[A-Za-z0-9._-]+/", re.ASCII)),
    (
        "residual_home_path",
        re.compile(r"[A-Za-z]:\\{1,2}Users\\{1,2}[A-Za-z0-9._-]+\\{1,2}", re.ASCII),
    ),
    ("residual_phone", _PHONE_RE),
    ("residual_ip_address", _IPV4_RE),
]


def scrub_transcript_pii(text: str) -> dict[str, Any]:
    scrubbed = text
    span_order: list[tuple[str, str, str]] = []
    span_map: dict[tuple[str, str, str], dict[str, Any]] = {}

    def _record(category: str, original: str, replacement: str) -> str:
        key = (category, original, replacement)
        if key in span_map:
            span_map[key]["count"] += 1
        else:
            span_order.append(key)
            span_map[key] = {
                "category": category,
                "original": original,
                "replacement": replacement,
                "count": 1,
            }
        return replacement

    rules: list[tuple[str, re.Pattern[str], Any]] = [
        ("jwt", _JWT_RE, lambda m: ("[REDACTED_JWT]", False)),
        ("api_key", _API_KEY_RE, lambda m: ("[REDACTED_API_KEY]", False)),
        (
            "bearer_token",
            _BEARER_RE,
            lambda m: (
                (m.group(0), True)
                if m.group(2).startswith("[REDACTED_")
                else (f"{m.group(1)}[REDACTED_BEARER]", False)
            ),
        ),
        ("email", _EMAIL_RE, lambda m: ("[REDACTED_EMAIL]", False)),
        (
            "home_path",
            _POSIX_HOME_RE,
            lambda m: (f"{m.group(1)}[REDACTED_USER]{m.group(3)}", False),
        ),
        (
            "home_path",
            _WIN_HOME_RE,
            lambda m: (f"{m.group(1)}[REDACTED_USER]{m.group(3)}", False),
        ),
        ("phone", _PHONE_RE, lambda m: ("[REDACTED_PHONE]", False)),
        ("ip_address", _IPV4_RE, lambda m: ("[REDACTED_IP]", False)),
    ]

    for category, pattern, repl_fn in rules:

        def _sub(match: re.Match[str], cat: str = category, fn: Any = repl_fn) -> str:
            original = match.group(0)
            replacement, skipped = fn(match)
            if skipped or replacement == original:
                return original
            return _record(cat, original, replacement)

        scrubbed = pattern.sub(_sub, scrubbed)

    redactions = [span_map[key] for key in span_order]
    total_redacted = sum(span["count"] for span in redactions)

    residual_flags: list[str] = []
    for flag, pattern in _RESIDUAL_CHECKS:
        if pattern.search(scrubbed) and flag not in residual_flags:
            residual_flags.append(flag)

    return {
        "scrubbedText": scrubbed,
        "redactions": redactions,
        "totalRedacted": total_redacted,
        "residualLeakFlags": residual_flags,
        "clean": len(residual_flags) == 0,
    }


# ---------------------------------------------------------------------------
# Harness Normalizer, Territory Extractor & Friction Grader (src/engine/harness.ts)
# ---------------------------------------------------------------------------

_FILE_TOKEN_RE = re.compile(
    r"[A-Za-z0-9_./\\-]+\.(?:ts|tsx|js|jsx|py|swift|rs|go|md|json|html|css)\b", re.ASCII
)
_PLAIN_ERROR_RE = re.compile(
    r"\b(error|failed|exception|nxdomain|sqlite_busy|traceback|assertionerror|race condition)\b",
    re.IGNORECASE | re.ASCII,
)
_PREFIX_RE = re.compile(
    r"^(user|human|assistant|agent|claude|codex|tool|bash|shell)\s*:\s*(.*)$",
    re.IGNORECASE | re.ASCII,
)
_PASSIVE_HANDOUT_RE = re.compile(
    r"\b(copy and paste|complete fixed code|paste directly|here is the full solution|just paste)\b",
    re.IGNORECASE | re.ASCII,
)


def _normalize_role(raw: Any) -> str:
    s = raw.strip().lower() if isinstance(raw, str) else ""
    if s in ("user", "human"):
        return "user"
    if s in ("tool", "tool_result", "function"):
        return "tool"
    return "assistant"


def _extract_plain_files(text: str) -> list[str]:
    seen: set[str] = set()
    out: list[str] = []
    for match in _FILE_TOKEN_RE.findall(text):
        scrubbed = scrub_transcript_pii(match)["scrubbedText"]
        if scrubbed not in seen:
            seen.add(scrubbed)
            out.append(scrubbed)
    return out


def normalize_session(input_data: dict[str, Any]) -> dict[str, Any]:
    raw_transcript = str(input_data.get("rawTranscript", ""))
    full_scrub = scrub_transcript_pii(raw_transcript)
    raw_lines = [line.strip() for line in re.split(r"\r?\n", raw_transcript) if line.strip()]

    turns: list[dict[str, Any]] = []
    for index, line in enumerate(raw_lines):
        parsed_obj: dict[str, Any] | None = None
        if line.startswith("{") and line.endswith("}"):
            try:
                candidate = json.loads(line)
                if isinstance(candidate, dict):
                    parsed_obj = candidate
            except json.JSONDecodeError:
                parsed_obj = None

        if parsed_obj is not None:
            raw_id = (
                parsed_obj.get("turn_id")
                if parsed_obj.get("turn_id") is not None
                else parsed_obj.get("id")
                if parsed_obj.get("id") is not None
                else parsed_obj.get("thread_turn")
                if parsed_obj.get("thread_turn") is not None
                else parsed_obj.get("step")
                if parsed_obj.get("step") is not None
                else f"turn-{index + 1}"
            )
            turn_id = str(raw_id).strip() or f"turn-{index + 1}"
            role_src = (
                parsed_obj.get("role")
                if parsed_obj.get("role") is not None
                else parsed_obj.get("entry")
                if parsed_obj.get("entry") is not None
                else parsed_obj.get("type")
            )
            role = _normalize_role(role_src)
            tool_name = (
                parsed_obj["tool"]
                if isinstance(parsed_obj.get("tool"), str)
                else parsed_obj["toolName"]
                if isinstance(parsed_obj.get("toolName"), str)
                else None
            )
            model = parsed_obj["model"] if isinstance(parsed_obj.get("model"), str) else None
            raw_content = (
                parsed_obj["content"]
                if isinstance(parsed_obj.get("content"), str)
                else parsed_obj["text"]
                if isinstance(parsed_obj.get("text"), str)
                else line
            )
            content = scrub_transcript_pii(raw_content)["scrubbedText"]
            raw_files = (
                parsed_obj["files"]
                if isinstance(parsed_obj.get("files"), list)
                else parsed_obj["filesTouched"]
                if isinstance(parsed_obj.get("filesTouched"), list)
                else []
            )
            files_touched = [
                scrub_transcript_pii(f)["scrubbedText"]
                for f in raw_files
                if isinstance(f, str) and f.strip()
            ]
            lines_raw = (
                parsed_obj["lines_changed"]
                if isinstance(parsed_obj.get("lines_changed"), (int, float))
                and not isinstance(parsed_obj.get("lines_changed"), bool)
                else parsed_obj["linesChanged"]
                if isinstance(parsed_obj.get("linesChanged"), (int, float))
                and not isinstance(parsed_obj.get("linesChanged"), bool)
                else 0
            )
            lines_changed = max(0, int(lines_raw))
            had_error_val = (
                parsed_obj.get("had_error")
                if "had_error" in parsed_obj
                else parsed_obj.get("hadError", False)
            )
            had_error = bool(had_error_val)
            autopilot_val = (
                parsed_obj.get("delegated_autopilot")
                if "delegated_autopilot" in parsed_obj
                else parsed_obj.get("delegatedAutopilot")
                if "delegatedAutopilot" in parsed_obj
                else (role == "assistant" and lines_changed >= 25)
            )
            delegated_autopilot = bool(autopilot_val)

            turn: dict[str, Any] = {
                "id": turn_id,
                "index": index,
                "role": role,
                "content": content,
                "filesTouched": files_touched,
                "linesChanged": lines_changed,
                "hadError": had_error,
                "delegatedAutopilot": delegated_autopilot,
            }
            if tool_name is not None:
                turn["toolName"] = tool_name
            if model is not None:
                turn["model"] = model
            turns.append(turn)
            continue

        role = "user" if index == 0 else "assistant"
        body = line
        prefix_match = _PREFIX_RE.match(line)
        if prefix_match:
            tag = prefix_match.group(1).lower()
            body = prefix_match.group(2).strip() or line
            if tag in ("user", "human"):
                role = "user"
            elif tag in ("tool", "bash", "shell"):
                role = "tool"
            else:
                role = "assistant"

        scrubbed_body = scrub_transcript_pii(body)["scrubbedText"]
        lines_changed = (
            max(1, _round_half_up(len(scrubbed_body) / 18.0)) if role == "assistant" else 0
        )
        had_error = bool(_PLAIN_ERROR_RE.search(body))
        delegated_autopilot = role == "assistant" and len(scrubbed_body) > 80

        turns.append(
            {
                "id": f"turn-{index + 1}",
                "index": index,
                "role": role,
                "content": scrubbed_body,
                "filesTouched": _extract_plain_files(body),
                "linesChanged": lines_changed,
                "hadError": had_error,
                "delegatedAutopilot": delegated_autopilot,
            }
        )

    agent_weight = 0
    user_weight = 0
    retry_loops = 0
    for turn in turns:
        if turn["hadError"]:
            retry_loops += 1
        if turn["role"] == "user":
            user_weight += (
                turn["linesChanged"]
                if turn["linesChanged"] > 0
                else max(1, len(turn["content"]) // 40)
            )
        else:
            agent_weight += (
                turn["linesChanged"]
                if turn["linesChanged"] > 0
                else max(1, len(turn["content"]) // 60)
            )

    total_weight = agent_weight + user_weight
    agent_line_share = (
        0
        if total_weight == 0
        else _clamp(_round_half_up((agent_weight * 100.0) / total_weight), 0, 100)
    )

    return {
        "id": str(input_data["id"]),
        "harness": str(input_data["harness"]),
        "projectName": str(input_data["projectName"]),
        "turns": turns,
        "scrubbedTranscript": full_scrub["scrubbedText"],
        "redactions": full_scrub["redactions"],
        "totalRedacted": full_scrub["totalRedacted"],
        "residualLeakFlags": full_scrub["residualLeakFlags"],
        "agentLineShare": agent_line_share,
        "retryLoops": retry_loops,
    }


_TOPIC_DETECTORS: list[dict[str, Any]] = [
    {
        "id": "oauth-origin-allowlist",
        "title": "OAuth Origin Allowlist Parity",
        "category": "Security Boundary",
        "accentColor": "#d94826",
        "keywords": [
            "allowlist",
            "open-redirect",
            "evil.example",
            "isallowedambitionorigin",
            "hostname",
            "l(search)",
            "urlpolicy",
        ],
        "minHits": 2,
        "frictionCheck": {
            "prompt": 'Why did L(search) in connect.html remain vulnerable to open redirects even though it checked https: and pathname === "/api/auth/google/login"?',
            "options": [
                {
                    "id": "opt-a",
                    "label": 'Because any external attacker over HTTPS can serve /api/auth/google/login unless hostname === "ambition.inc" || hostname.endsWith(".ambition.inc") is enforced.',
                    "isCorrect": True,
                    "feedback": "Exact invariant: scheme + pathname validation alone permits arbitrary third-party hosts. Parity with R(search) and B(search) requires shared origin allowlisting.",
                },
                {
                    "id": "opt-b",
                    "label": "Because URLSearchParams automatically strips query parameters after a question mark.",
                    "isCorrect": False,
                    "feedback": "URLSearchParams preserves the embedded URL value; the flaw was missing hostname allowlist validation in L(search).",
                },
                {
                    "id": "opt-c",
                    "label": "Because browsers block redirects to localhost unless CORS headers are set.",
                    "isCorrect": False,
                    "feedback": "Top-level anchor navigation does not use CORS preflight; localhost dev support was intentional and safe when host-checked.",
                },
            ],
            "invariant": "Every OAuth redirect sink (login, resume, consent) must share one hostname allowlist rejecting external and suffix-spoofed origins.",
        },
    },
    {
        "id": "runtime-backend-dns-fallback",
        "title": "Runtime Backend Config & DNS Fallback",
        "category": "Production Resilience",
        "accentColor": "#2b4ce0",
        "keywords": [
            "nxdomain",
            "api.ambition.inc",
            "vite_backend_url",
            "__ambition_config__",
            "getaddrinfo",
            "api-production",
        ],
        "minHits": 2,
        "frictionCheck": {
            "prompt": "What breaks when a user opens /connect.html directly with no ?login= parameter if fallback V is hardcoded to api.ambition.inc?",
            "options": [
                {
                    "id": "opt-a",
                    "label": "Sign in with Google routes to a retired NXDOMAIN host instead of reading runtime __AMBITION_CONFIG__.VITE_BACKEND_URL.",
                    "isCorrect": True,
                    "feedback": "Correct: live DNS shows api.ambition.inc returns NXDOMAIN while index.html injects api-production.ambition.inc via __AMBITION_CONFIG__.",
                },
                {
                    "id": "opt-b",
                    "label": "Google OAuth rejects any URL that does not include a ?state= query parameter.",
                    "isCorrect": False,
                    "feedback": "The failure happens before OAuth even begins: DNS resolution fails with ENOTFOUND/NXDOMAIN on api.ambition.inc.",
                },
                {
                    "id": "opt-c",
                    "label": "Vite refuses to bundle connect.html when V is a string constant.",
                    "isCorrect": False,
                    "feedback": "Bundling succeeds silently, which is why a deterministic regression test against live config is necessary.",
                },
            ],
            "invariant": "Runtime auth fallbacks must resolve from validated __AMBITION_CONFIG__.VITE_BACKEND_URL rather than hardcoded legacy hostnames.",
        },
    },
    {
        "id": "unauth-boot-401-guard",
        "title": "Unauthenticated Boot Guard & 401 Suppression",
        "category": "Frontend Reliability",
        "accentColor": "#c28a12",
        "keywords": ["401", "boot guard", "/api/profile", "unauthenticated", "console errors"],
        "minHits": 2,
        "frictionCheck": {
            "prompt": "Why should public landing routes (/ and /g/:slug) guard GET /api/profile on initial boot when no session is present?",
            "options": [
                {
                    "id": "opt-a",
                    "label": "Unauthenticated visitors trigger avoidable 401 network errors on every page load, polluting telemetry and console diagnostics.",
                    "isCorrect": True,
                    "feedback": "Correct: gating profile hydration on session presence keeps public routes quiet and prevents false-positive 401 alerts.",
                },
                {
                    "id": "opt-b",
                    "label": "Because GET /api/profile returns private credentials to logged-out browsers.",
                    "isCorrect": False,
                    "feedback": "The endpoint properly rejects unauthenticated requests with 401; the issue is noisy client boot requests.",
                },
                {
                    "id": "opt-c",
                    "label": "Because browsers abort CSS rendering after two 401 responses.",
                    "isCorrect": False,
                    "feedback": "Rendering still finishes, but unnecessary 401s degrade error budgets and first-visit console cleanliness.",
                },
            ],
            "invariant": "Public routes should avoid firing authenticated profile fetches when no session hint exists.",
        },
    },
    {
        "id": "sqlite-generation-schema",
        "title": "Generation-Qualified Shadow Schema",
        "category": "Storage Architecture",
        "accentColor": "#2b4ce0",
        "keywords": ["generation_id", "shadow", "composite foreign", "memorysegment", "lineage"],
        "minHits": 2,
        "frictionCheck": {
            "prompt": "What class of subtle corruption do composite foreign keys including generation_id prevent during a MemorySegment v4 rebuild?",
            "options": [
                {
                    "id": "opt-a",
                    "label": "Mixed-generation lineage where a dirty row or segment member from generation N accidentally references a segment in generation N+1.",
                    "isCorrect": True,
                    "feedback": "Exactly right: enforcing generation_id inside composite foreign keys makes cross-generation joins structurally impossible at the SQLite schema layer.",
                },
                {
                    "id": "opt-b",
                    "label": "SQLite file size growing beyond 1 GB during full-text indexing.",
                    "isCorrect": False,
                    "feedback": "Composite keys protect referential integrity across concurrent generations, not file-size limits.",
                },
                {
                    "id": "opt-c",
                    "label": "Loss of WAL journaling mode when readers disconnect.",
                    "isCorrect": False,
                    "feedback": "WAL mode is orthogonal to schema-level generation qualification.",
                },
            ],
            "invariant": "Every rebuildable shadow table must carry generation_id in composite keys so active and building generations can never cross-link.",
        },
    },
    {
        "id": "sqlite-zero-lock-dual-enqueue",
        "title": "Zero-Lock Dual-Enqueue & Sliced Seeding",
        "category": "Concurrency Control",
        "accentColor": "#d94826",
        "keywords": [
            "sqlite_busy",
            "dual-enqueued",
            "active_gen",
            "building_gen",
            "512-frame",
            "22.9ms",
            "pointer",
        ],
        "minHits": 2,
        "frictionCheck": {
            "prompt": "Why must canonical mutations dual-enqueue dirty sessions into both active_gen and building_gen inside the same transaction before pointer activation?",
            "options": [
                {
                    "id": "opt-a",
                    "label": "So mutations arriving while background 512-frame seeding is in flight are never dropped when the active pointer atomically flips.",
                    "isCorrect": True,
                    "feedback": "Correct: sliced seeding avoids 18-second writer locks, and dual-enqueue closes the write race window between seeding start and atomic swap.",
                },
                {
                    "id": "opt-b",
                    "label": "Because SQLite requires writing every row twice to enable read-only queries.",
                    "isCorrect": False,
                    "feedback": "SQLite does not require duplicate writes; dual-enqueue specifically preserves concurrent edits during generation cutover.",
                },
                {
                    "id": "opt-c",
                    "label": "To double the storage footprint so readers hit OS page cache faster.",
                    "isCorrect": False,
                    "feedback": "Dual-enqueue is a correctness invariant for zero-loss cutover, and old generations are dropped after swap.",
                },
            ],
            "invariant": "Zero-lock cutover requires bounded background write slices plus atomic dual-enqueue of live mutations before pointer activation.",
        },
    },
    {
        "id": "minimal-core-progressive-skills",
        "title": "Minimal Core vs Progressive Skill Loading",
        "category": "Context Economics",
        "accentColor": "#2d7a47",
        "keywords": [
            "4 primitives",
            "1,140 bytes",
            "14,820 bytes",
            "skill stubs",
            "pi-core",
            "31 static tool",
            "skill.md",
        ],
        "minHits": 2,
        "frictionCheck": {
            "prompt": "Why did trimming the boot harness from 31 static tool definitions to 4 primitives + progressive skill stubs improve agent accuracy?",
            "options": [
                {
                    "id": "opt-a",
                    "label": "It reclaims ~13.7 KB of fixed per-turn schema overhead so retrieved evidence and working memory keep higher headroom.",
                    "isCorrect": True,
                    "feedback": "Exact trade-off: static tool bloat taxes every single turn even on pure reading tasks, whereas on-demand skills pay bytes only when intent matches.",
                },
                {
                    "id": "opt-b",
                    "label": "Because LLMs cannot parse JSON schemas when more than 10 tools are defined.",
                    "isCorrect": False,
                    "feedback": "Models can parse large schemas, but the constant byte tax crowds out grounded evidence and degrades tool selection precision.",
                },
                {
                    "id": "opt-c",
                    "label": "Because bash cannot run unless read, write, and edit are registered first.",
                    "isCorrect": False,
                    "feedback": "Tool registration order is not the constraint; context budget headroom is.",
                },
            ],
            "invariant": "Keep the always-on tool floor minimal and hydrate domain integrations progressively only when task intent warrants their schema cost.",
        },
    },
    {
        "id": "cross-surface-skill-isolation",
        "title": "Cross-Surface Skill Cache Isolation",
        "category": "Privacy Firewall",
        "accentColor": "#d94826",
        "keywords": [
            "stale skill cache",
            "communityid",
            "agentkind",
            "waymond personal skills",
            "coach group",
            "leaked private",
        ],
        "minHits": 2,
        "frictionCheck": {
            "prompt": "Why is keying the skill registry only by skill name unsafe in a multi-surface platform with both Waymond and Coach?",
            "options": [
                {
                    "id": "opt-a",
                    "label": "A cached personal Waymond skill can hydrate inside a shared Coach group channel unless cache keys include (surface, communityId, agentKind).",
                    "isCorrect": True,
                    "feedback": "Correct: personal-to-group boundaries must be enforced at both the memory router and skill-cache key layer.",
                },
                {
                    "id": "opt-b",
                    "label": "Because JavaScript Map keys cannot contain hyphens or underscores.",
                    "isCorrect": False,
                    "feedback": "Map accepts arbitrary strings; the bug was missing tenant/surface scoping in the cache key.",
                },
                {
                    "id": "opt-c",
                    "label": "Because Coach group channels are limited to 1 skill per hour.",
                    "isCorrect": False,
                    "feedback": "There is no 1-skill/hour limit; isolation prevents private personal context from leaking into group threads.",
                },
            ],
            "invariant": "All caches touching personal vs shared agent state must partition keys by (surface, communityId, agentKind).",
        },
    },
    {
        "id": "circuit-breaker-spend-cap",
        "title": "Sliding-Window Circuit Breaker & Spend Cap",
        "category": "Runtime Safety",
        "accentColor": "#2b4ce0",
        "keywords": [
            "circuit_open",
            "spend cap",
            "5 failures",
            "reset-circuit",
            "circuit breaker",
            "hashline",
            "lsp_references",
        ],
        "minHits": 2,
        "frictionCheck": {
            "prompt": "What protects Coach channel mini-apps from runaway token burn when a background Python job enters an error retry loop?",
            "options": [
                {
                    "id": "opt-a",
                    "label": "Tripping circuit_open=true on rolling error bursts (5 failures/60s) or hourly spend cap ($0.50/hr), with audited POST /telemetry/reset-circuit recovery.",
                    "isCorrect": True,
                    "feedback": "Correct: bounded failure windows + spend ceilings stop runaway loops deterministically while preserving trace_id auditability on reset.",
                },
                {
                    "id": "opt-b",
                    "label": "Waiting for the browser tab to close before halting server retries.",
                    "isCorrect": False,
                    "feedback": "Server-side jobs keep retrying regardless of UI tab state unless a server-side circuit breaker trips open.",
                },
                {
                    "id": "opt-c",
                    "label": "Disabling LSP reference checks during deployment.",
                    "isCorrect": False,
                    "feedback": "LSP helped audit callers during authoring, while the runtime guard is the sliding-window circuit breaker.",
                },
            ],
            "invariant": "Autonomous tool/app loops require hard error-rate and spend circuit breakers with explicit trace-audited reset paths.",
        },
    },
    {
        "id": "monotonic-poll-sequence-guard",
        "title": "Monotonic Sequence Guard Against Stale Polls",
        "category": "Async State Integrity",
        "accentColor": "#c28a12",
        "keywords": [
            "race condition",
            "stale poll",
            "monotonic",
            "sequence counter",
            "generation counter mismatch",
            "appdiagnosticspanel",
        ],
        "minHits": 2,
        "frictionCheck": {
            "prompt": 'How does a monotonic request sequence counter prevent a reset-circuit banner from flipping back to "open" immediately after reset?',
            "options": [
                {
                    "id": "opt-a",
                    "label": "Any in-flight poll whose request sequence number is older than the latest mutation sequence is discarded instead of overwriting fresh state.",
                    "isCorrect": True,
                    "feedback": "Exact invariant: async polling responses can arrive out of order; monotonic sequence checks ensure stale reads never clobber newer writes.",
                },
                {
                    "id": "opt-b",
                    "label": "It forces the server to reject all GET requests for 60 seconds.",
                    "isCorrect": False,
                    "feedback": "The server still handles reads normally; the client ref discards out-of-order responses deterministically.",
                },
                {
                    "id": "opt-c",
                    "label": "It converts asynchronous fetch calls into synchronous blocking XHR.",
                    "isCorrect": False,
                    "feedback": "Requests remain non-blocking; sequence numbers simply make state application order-safe.",
                },
            ],
            "invariant": "UI panels combining polling with state mutations must guard writes with a monotonic request sequence counter.",
        },
    },
    {
        "id": "hybrid-abstention-gate",
        "title": "Hybrid Lexical + Semantic Abstention Gate",
        "category": "Retrieval Engineering",
        "accentColor": "#252b63",
        "keywords": [
            "hard-negative",
            "fts5",
            "naive 300-d",
            "reciprocal rank",
            "insufficient_evidence",
            "football",
            "insects",
        ],
        "minHits": 2,
        "frictionCheck": {
            "prompt": 'Why did naive 300-d vector averaging collapse to 6/15 on polysemous queries like "handoff", "bug", and "checkout"?',
            "options": [
                {
                    "id": "opt-a",
                    "label": "Unscoped cosine similarity rewarded off-domain hard negatives (football, insects, grocery) without domain scoping, lexical anchors, or abstention thresholds.",
                    "isCorrect": True,
                    "feedback": "Correct: scoped hybrid retrieval combines pursuit/domain boundaries, exact lexical anchors, and fail-closed insufficient_evidence abstention.",
                },
                {
                    "id": "opt-b",
                    "label": "Because 300 dimensions cannot represent English words shorter than 4 letters.",
                    "isCorrect": False,
                    "feedback": "Short words are embedded fine; the failure is polysemy + missing scope/abstention gates.",
                },
                {
                    "id": "opt-c",
                    "label": "Because FTS5 deletes documents after 15 queries.",
                    "isCorrect": False,
                    "feedback": "FTS5 is durable and actually beat naive vectors (9/15 vs 6/15) by failing closed on misses.",
                },
            ],
            "invariant": "Never surface unscoped vector nearest neighbors as memory; require scope boundaries, lexical grounding, and fail-closed abstention.",
        },
    },
    {
        "id": "oov-lexical-anchor-recovery",
        "title": "Out-of-Vocab Lexical Anchor Recovery",
        "category": "Search Precision",
        "accentColor": "#2d7a47",
        "keywords": ["out-of-vocab", "passagestore", "cosine match", "lexical anchor", "margin threshold"],
        "minHits": 2,
        "frictionCheck": {
            "prompt": 'What happened when an out-of-vocab project identifier ("PassageStore") was queried against pure dense vector retrieval without a lexical anchor gate?',
            "options": [
                {
                    "id": "opt-a",
                    "label": "An unrelated note scored 0.71 cosine similarity and was falsely returned because no lexical anchor or margin check forced abstention.",
                    "isCorrect": True,
                    "feedback": "Correct: exact identifier/app matching rescues OOV terms when present and guarantees fail-closed abstention when absent.",
                },
                {
                    "id": "opt-b",
                    "label": "Cosine similarity threw a division-by-zero exception.",
                    "isCorrect": False,
                    "feedback": "The danger is worse than a crash: silent false-positive recall with plausible-looking 0.71 similarity.",
                },
                {
                    "id": "opt-c",
                    "label": "Pytest automatically retrained the embedding model.",
                    "isCorrect": False,
                    "feedback": "Pytest exposed the regression so the retrieval gate could enforce lexical anchoring deterministically.",
                },
            ],
            "invariant": "Proper nouns and codebase identifiers require exact lexical anchoring so OOV tokens never silently match unrelated memories.",
        },
    },
    {
        "id": "fail-closed-citation-membership",
        "title": "Fail-Closed Citation Membership Verification",
        "category": "Grounding Contract",
        "accentColor": "#d94826",
        "keywords": [
            "[turn:99]",
            "membership",
            "fabricated",
            "rejected_insufficient_evidence",
            "cross-session",
            "bracket format",
        ],
        "minHits": 2,
        "frictionCheck": {
            "prompt": r"Why is a regex checking bracket syntax like \[turn:\d+\] insufficient for verifying Waymond or RLVR citations?",
            "options": [
                {
                    "id": "opt-a",
                    "label": "Syntax-only regex passes fabricated or cross-session IDs like [turn:99]; verifiers must check exact set membership in the supplied session IDs and fail closed.",
                    "isCorrect": True,
                    "feedback": "Exact invariant: every cited ID must belong to the active supplied evidence set, or the whole answer is rejected with reward=0.0.",
                },
                {
                    "id": "opt-b",
                    "label": "Because regular expressions cannot match digits inside square brackets.",
                    "isCorrect": False,
                    "feedback": "Regex easily matches bracketed IDs — the flaw is validating syntax instead of provenance membership.",
                },
                {
                    "id": "opt-c",
                    "label": "Because JSONL forbids square brackets inside strings.",
                    "isCorrect": False,
                    "feedback": "Square brackets are valid JSON strings; provenance membership is the security and truthfulness boundary.",
                },
            ],
            "invariant": "Citation verification must enforce set membership against supplied session IDs and reject the entire response on any violation.",
        },
    },
    {
        "id": "productive-friction-rlvr-rubric",
        "title": "Productive-Friction RLVR Reward Rubric",
        "category": "Post-Training Alignment",
        "accentColor": "#252b63",
        "keywords": [
            "rlvr",
            "reward_fn",
            "lora",
            "productive friction",
            "dpo",
            "grpo",
            "diagnostic prediction",
            "passive summaries",
        ],
        "minHits": 2,
        "frictionCheck": {
            "prompt": 'When disposition is "own", what distinguishes a reward=1.0 Waymond response from a reward=0.0 passive assistant dump?',
            "options": [
                {
                    "id": "opt-a",
                    "label": "It cites real project turn evidence, withholds a copy-paste handout on turn 1, and poses a diagnostic prediction question that builds user ownership.",
                    "isCorrect": True,
                    "feedback": "Correct: deterministic reward checks verify grounding, productive friction, and capsule budget adherence for DPO/GRPO training.",
                },
                {
                    "id": "opt-b",
                    "label": "It returns the longest possible markdown tutorial without asking any questions.",
                    "isCorrect": False,
                    "feedback": 'Passive copy-paste handouts explicitly fail the productive-friction rubric when disposition === "own".',
                },
                {
                    "id": "opt-c",
                    "label": "It omits session citations so the learner has to memorize line numbers.",
                    "isCorrect": False,
                    "feedback": "Uncited generic Socratic questions also fail; friction must stay anchored in actual project evidence.",
                },
            ],
            "invariant": "For disposition=own, RLVR reward requires both grounded project citation and a diagnostic question without premature copy-paste leakage.",
        },
    },
]


def _compute_topic_gap_score(
    session: dict[str, Any], matched_turns: list[dict[str, Any]], topic_order_offset: int
) -> int:
    turns = session["turns"]
    total_turns = max(1, len(turns))
    user_turns = sum(1 for t in turns if t["role"] == "user")
    topic_autopilot = sum(1 for t in matched_turns if t["delegatedAutopilot"])
    session_autopilot = sum(1 for t in turns if t["delegatedAutopilot"])
    topic_errors = sum(1 for t in matched_turns if t["hadError"])
    topic_lines = sum(t["linesChanged"] for t in matched_turns)

    line_share_part = session["agentLineShare"] * 0.42
    autopilot_part = min(24, (topic_autopilot * 2 + session_autopilot) * 5)
    retry_part = min(18, (topic_errors + session["retryLoops"]) * 8)
    user_ratio_part = (1.0 - user_turns / total_turns) * 16.0
    volume_part = min(8, topic_lines // 20)
    raw = _round_half_up(
        line_share_part + autopilot_part + retry_part + user_ratio_part + volume_part - topic_order_offset * 3
    )
    return _clamp(raw, 18, 98)


def _build_evidence_snippet(
    matched_turns: list[dict[str, Any]], fallback_turn: dict[str, Any]
) -> str:
    chosen = matched_turns[:2] if matched_turns else [fallback_turn]
    parts: list[str] = []
    for turn in chosen:
        content = turn["content"]
        clipped = f"{content[:132].rstrip()}..." if len(content) > 135 else content
        parts.append(f"[{turn['id']}] {clipped}")
    return " ".join(parts)


def _disposition_from_score(score: int) -> str:
    if score >= 65:
        return "own"
    if score >= 38:
        return "curious"
    return "skip"


def extract_territory(input_data: dict[str, Any]) -> dict[str, Any]:
    session = normalize_session(input_data)
    turns = session["turns"]
    if not turns:
        return {
            "session": session,
            "topics": [],
            "overallDelegationGap": 0,
        }

    valid_turn_ids = {t["id"] for t in turns}
    scored_matches: list[tuple[dict[str, Any], list[dict[str, Any]], int]] = []

    for detector in _TOPIC_DETECTORS:
        matched_turns: list[dict[str, Any]] = []
        matched_keywords: set[str] = set()
        for turn in turns:
            haystack = " ".join(
                [turn["content"], " ".join(turn["filesTouched"]), turn.get("toolName", "")]
            ).lower()
            turn_matched = False
            for kw in detector["keywords"]:
                if kw in haystack:
                    matched_keywords.add(kw)
                    turn_matched = True
            if turn_matched:
                matched_turns.append(turn)

        if len(matched_keywords) >= detector["minHits"] and matched_turns:
            scored_matches.append(
                (detector, matched_turns, len(matched_keywords) * 10 + len(matched_turns))
            )

    scored_matches.sort(key=lambda item: (-item[2], item[0]["id"]))

    topics: list[dict[str, Any]] = []
    for idx, (detector, matched_turns, _hit_count) in enumerate(scored_matches[:3]):
        citation_turn_ids = [t["id"] for t in matched_turns if t["id"] in valid_turn_ids][:3]
        safe_citations = citation_turn_ids if citation_turn_ids else [turns[0]["id"]]
        gap_score = _compute_topic_gap_score(session, matched_turns, idx)
        topics.append(
            {
                "id": f"{session['id']}-{detector['id']}",
                "title": detector["title"],
                "category": detector["category"],
                "accentColor": detector["accentColor"],
                "delegationGapScore": gap_score,
                "agentTurns": sum(1 for t in matched_turns if t["role"] != "user"),
                "userTurns": sum(1 for t in matched_turns if t["role"] == "user"),
                "errorLoops": sum(1 for t in matched_turns if t["hadError"]),
                "citationTurnIds": safe_citations,
                "evidence": _build_evidence_snippet(matched_turns, turns[0]),
                "defaultDisposition": _disposition_from_score(gap_score),
                "frictionCheck": detector["frictionCheck"],
            }
        )

    if not topics:
        non_user = [t for t in turns if t["role"] != "user"]
        primary_turns = non_user[:3] if non_user else [turns[0]]
        primary_gap = _compute_topic_gap_score(session, primary_turns, 0)
        topics.append(
            {
                "id": f"{session['id']}-delegated-ownership",
                "title": f"{session['projectName']}: Delegated Implementation Ownership",
                "category": "Delegation Audit",
                "accentColor": "#2b4ce0",
                "delegationGapScore": primary_gap,
                "agentTurns": sum(1 for t in primary_turns if t["role"] != "user"),
                "userTurns": sum(1 for t in primary_turns if t["role"] == "user"),
                "errorLoops": sum(1 for t in primary_turns if t["hadError"]),
                "citationTurnIds": [t["id"] for t in primary_turns],
                "evidence": _build_evidence_snippet(primary_turns, turns[0]),
                "defaultDisposition": _disposition_from_score(primary_gap),
                "frictionCheck": {
                    "prompt": f"In {session['projectName']}, which verification check confirms you own the agent-authored edits before shipping?",
                    "options": [
                        {
                            "id": "opt-a",
                            "label": "Re-deriving the core invariant from the cited turns and testing edge cases independently.",
                            "isCorrect": True,
                            "feedback": "Correct: ownership means predicting failure modes from the actual cited diff rather than blindly trusting green output.",
                        },
                        {
                            "id": "opt-b",
                            "label": "Skipping review whenever the agent marks the task complete.",
                            "isCorrect": False,
                            "feedback": "High delegation without verification widens the delegation gap and hides subtle regressions.",
                        },
                        {
                            "id": "opt-c",
                            "label": "Copying the transcript verbatim into production documentation.",
                            "isCorrect": False,
                            "feedback": "Raw logs are not a substitute for understanding invariants and boundary conditions.",
                        },
                    ],
                    "invariant": "High-delegation edits should be paired with a focused invariant check grounded in real session turns.",
                },
            }
        )

        if len(turns) >= 2:
            error_turns = [t for t in turns if t["hadError"]]
            secondary_turns = error_turns[:2] if error_turns else turns[-2:]
            secondary_gap = _compute_topic_gap_score(session, secondary_turns, 1)
            topics.append(
                {
                    "id": f"{session['id']}-verification-loop",
                    "title": f"{session['projectName']}: Failure & Verification Loop",
                    "category": "Verification",
                    "accentColor": "#2d7a47",
                    "delegationGapScore": secondary_gap,
                    "agentTurns": sum(1 for t in secondary_turns if t["role"] != "user"),
                    "userTurns": sum(1 for t in secondary_turns if t["role"] == "user"),
                    "errorLoops": sum(1 for t in secondary_turns if t["hadError"]),
                    "citationTurnIds": [t["id"] for t in secondary_turns],
                    "evidence": _build_evidence_snippet(secondary_turns, turns[-1]),
                    "defaultDisposition": _disposition_from_score(secondary_gap),
                    "frictionCheck": {
                        "prompt": "What turns a one-off tool error into lasting architectural leverage?",
                        "options": [
                            {
                                "id": "opt-a",
                                "label": "Capturing the failing boundary case as a deterministic regression check tied to the root invariant.",
                                "isCorrect": True,
                                "feedback": "Correct: deterministic checks convert retry loops into durable guardrails.",
                            },
                            {
                                "id": "opt-b",
                                "label": "Re-running the same command until a transient pass occurs.",
                                "isCorrect": False,
                                "feedback": "Blind retries mask root causes and leave the same failure path open.",
                            },
                            {
                                "id": "opt-c",
                                "label": "Ignoring stderr output whenever exit code is non-zero.",
                                "isCorrect": False,
                                "feedback": "Failure diagnostics are the highest-signal evidence of an unverified boundary.",
                            },
                        ],
                        "invariant": "Every retry loop should end with a reproducible test or boundary guard that prevents recurrence.",
                    },
                }
            )

    overall_gap = (
        0
        if not topics
        else _round_half_up(sum(t["delegationGapScore"] for t in topics) / len(topics))
    )

    return {
        "session": session,
        "topics": topics,
        "overallDelegationGap": overall_gap,
    }


def build_waymond_prompt(
    project_name: str, topic_title: str, evidence: str, disposition: str
) -> str:
    if disposition == "skip":
        return "\n\n".join(
            [
                f"Skipped for now: {topic_title} stays archived in project context without starting a Waymond session.",
                f"It came up in my work on {project_name}. The project evidence was: {evidence}",
            ]
        )

    opener = (
        f"I want to understand {topic_title} well enough to own it in future work."
        if disposition == "own"
        else f"I am curious about {topic_title} and want a useful starting point."
    )
    instruction = (
        "Ground our conversation in this project evidence, cite only verified session turn IDs, and begin with a focused diagnostic question before giving away the full fix so I build genuine ownership."
        if disposition == "own"
        else "Ground your explanation in this project evidence, cite only verified session turn IDs, and give me a clear mental model and practical starting point."
    )
    return "\n\n".join(
        [
            opener,
            f"It came up in my work on {project_name}. The project evidence was: {evidence}",
            instruction,
        ]
    )


def grade_friction_response(input_data: dict[str, Any]) -> dict[str, Any]:
    disposition = str(input_data.get("disposition", "own"))
    citation = str(input_data.get("evidenceCitation", "")).strip()
    response = str(input_data.get("response", "")).strip()

    if not response:
        return {
            "passed": False,
            "score": 0.0,
            "reason": "Empty response fails evidence grounding and productive friction checks.",
        }

    if disposition == "skip":
        return {
            "passed": True,
            "score": 1.0,
            "reason": "Disposition is skip; topic remains archived without active tutoring friction.",
        }

    bracket_citation = f"[{citation}]"
    bare_re = (
        re.compile(rf"(?:^|[^A-Za-z0-9_-]){re.escape(citation)}(?:$|[^A-Za-z0-9_-])", re.ASCII)
        if citation
        else None
    )
    cites_evidence = bool(
        citation and (bracket_citation in response or (bare_re is not None and bare_re.search(response)))
    )
    has_question = "?" in response
    is_passive_handout = bool(_PASSIVE_HANDOUT_RE.search(response))

    if disposition == "own":
        reasons: list[str] = []
        if is_passive_handout and not has_question:
            reasons.append(
                "Passive copy-paste handout violates productive friction required for disposition=own"
            )
        elif not has_question:
            reasons.append(
                "Missing diagnostic question required for productive friction (disposition=own)"
            )
        elif is_passive_handout:
            reasons.append("Premature full copy-paste handout undermines productive friction")

        if not cites_evidence:
            reasons.append(f"Missing grounded project evidence citation [{citation}]")

        if reasons:
            score = 0.25 if (cites_evidence or (has_question and not is_passive_handout)) else 0.0
            return {
                "passed": False,
                "score": score,
                "reason": "; ".join(reasons),
            }

        return {
            "passed": True,
            "score": 1.0,
            "reason": f"Passed: grounded in evidence [{citation}] and preserves productive friction with a diagnostic question.",
        }

    if not cites_evidence:
        return {
            "passed": False,
            "score": 0.0,
            "reason": f"Missing grounded project evidence citation [{citation}]",
        }

    return {
        "passed": True,
        "score": 1.0,
        "reason": f"Passed: concise curiosity explanation grounded in evidence [{citation}].",
    }


# ---------------------------------------------------------------------------
# Memory Router & Topology Comparison (parity with src/engine/memoryRouter.ts)
# ---------------------------------------------------------------------------

TOPOLOGIES: dict[str, dict[str, Any]] = {
    "pi_minimal": {
        "id": "pi_minimal",
        "label": "Pi Minimal (4-tool core)",
        "tagline": "4 primitives (read, write, edit, bash) + progressive on-demand SKILL.md stubs",
        "toolCount": 4,
        "systemPromptBytes": 1450,
        "toolSchemaBytes": 1140,
        "activeEvidenceBytes": 2400,
        "maxBudgetBytes": 24576,
    },
    "oh_my_pi_ide": {
        "id": "oh_my_pi_ide",
        "label": "Oh My Pi (31-tool Rust IDE)",
        "tagline": "Full static LSP, DAP, hashline edits, worktrees, and IDE diagnostics surface",
        "toolCount": 31,
        "systemPromptBytes": 2200,
        "toolSchemaBytes": 14820,
        "activeEvidenceBytes": 2400,
        "maxBudgetBytes": 24576,
    },
    "hermes_loop": {
        "id": "hermes_loop",
        "label": "Hermes Self-Improving Loop",
        "tagline": "14 memory, skill-consolidation, and RLVR trajectory tools",
        "toolCount": 14,
        "systemPromptBytes": 2100,
        "toolSchemaBytes": 5600,
        "activeEvidenceBytes": 2400,
        "maxBudgetBytes": 24576,
    },
    "ambition_hybrid": {
        "id": "ambition_hybrid",
        "label": "Ambition Hybrid (Waymond + Coach)",
        "tagline": "7 scoped tools with personal->group firewall and outcome-scoped memory",
        "toolCount": 7,
        "systemPromptBytes": 1680,
        "toolSchemaBytes": 2380,
        "activeEvidenceBytes": 2400,
        "maxBudgetBytes": 24576,
    },
}

_STOPWORDS = {
    "a",
    "an",
    "the",
    "to",
    "for",
    "of",
    "in",
    "on",
    "at",
    "is",
    "it",
    "and",
    "or",
    "be",
    "as",
    "by",
    "with",
    "from",
    "that",
    "this",
    "vs",
    "my",
    "our",
    "we",
    "i",
}


def _tokenize(text: str) -> list[str]:
    return [tok for tok in re.split(r"[^a-z0-9_]+", text.lower()) if tok and tok not in _STOPWORDS]


def _unique_tokens(tokens: list[str]) -> list[str]:
    seen: set[str] = set()
    out: list[str] = []
    for tok in tokens:
        if tok not in seen:
            seen.add(tok)
            out.append(tok)
    return out


def _build_budget(topology_id: str, capsule_bytes: int) -> dict[str, Any]:
    topo = TOPOLOGIES[topology_id]
    total_used = (
        topo["systemPromptBytes"]
        + topo["toolSchemaBytes"]
        + capsule_bytes
        + topo["activeEvidenceBytes"]
    )
    headroom = topo["maxBudgetBytes"] - total_used
    utilization_pct = _round_half_up((total_used * 1000.0) / topo["maxBudgetBytes"]) / 10.0
    return {
        "topologyId": topo["id"],
        "topologyLabel": topo["label"],
        "toolCount": topo["toolCount"],
        "systemPromptBytes": topo["systemPromptBytes"],
        "toolSchemaBytes": topo["toolSchemaBytes"],
        "capsuleBytes": capsule_bytes,
        "activeEvidenceBytes": topo["activeEvidenceBytes"],
        "totalUsedBytes": total_used,
        "maxBudgetBytes": topo["maxBudgetBytes"],
        "headroomBytes": headroom,
        "utilizationPct": utilization_pct,
    }


def _compute_lexical_score(query_tokens: list[str], item: dict[str, Any]) -> float:
    if not query_tokens:
        return 0.0

    app_set = set(_tokenize(item["app"]))
    domain_set = set(_tokenize(item["domain"]))
    title_set = set(_tokenize(item["title"]))
    tag_set: set[str] = set()
    for tag in item.get("tags", []):
        tag_set.update(_tokenize(tag))
    text_set = set(_tokenize(item["text"]))

    total = 0.0
    overlap = 0
    for qt in query_tokens:
        token_score = 0.0
        if qt in app_set:
            token_score = 1.0
        elif qt in tag_set and qt in title_set:
            token_score = 1.0
        elif qt in tag_set or qt in title_set:
            token_score = 0.85
        elif qt in text_set or qt in domain_set:
            token_score = 0.65

        if token_score > 0:
            overlap += 1
            total += token_score

    if overlap == 0:
        return 0.0
    return _round4(total / len(query_tokens))


def _compute_semantic_score(
    query_tokens: list[str], item: dict[str, Any], lexical_score: float
) -> float:
    if not query_tokens:
        return 0.0
    hints = item.get("naiveVectorHint") or {}
    hint_sum = 0.0
    hint_hits = 0
    for qt in query_tokens:
        if qt in hints:
            hint_sum += float(hints[qt])
            hint_hits += 1

    if hint_hits > 0:
        return _round4(hint_sum / len(query_tokens))
    return _round4(lexical_score * 0.45) if lexical_score > 0 else 0.0


def _format_capsule_entry(item: dict[str, Any]) -> str:
    return f"[{item['id']}] {item['title']}: {item['text']}\n"


def simulate_context_route(
    input_data: dict[str, Any], corpus: list[dict[str, Any]] | None = None
) -> dict[str, Any]:
    items = MEMORY_CORPUS if corpus is None else corpus
    query = str(input_data.get("query", ""))
    target_surface = str(input_data["targetSurface"])
    topology_id = str(input_data["topologyId"])
    memory_policy = str(input_data["memoryPolicy"])
    retrieval_mode = str(input_data["retrievalMode"])
    max_capsule_bytes = max(0, int(input_data.get("maxCapsuleBytes", 16384)))
    active_pursuit_id = str(input_data.get("activePursuitId", ""))
    raw_app_filter = input_data.get("appFilter")
    raw_domain_filter = input_data.get("domainFilter")
    app_filter = raw_app_filter.strip().lower() if isinstance(raw_app_filter, str) else ""
    domain_filter = raw_domain_filter.strip().lower() if isinstance(raw_domain_filter, str) else ""

    query_tokens = _unique_tokens(_tokenize(query))
    rejected_hits: list[dict[str, Any]] = []
    scored_candidates: list[dict[str, Any]] = []

    blocked_private_count = 0
    pruned_outcome_count = 0

    for item in items:
        if target_surface == "coach_group" and item["scope"] == "personal_private":
            blocked_private_count += 1
            rejected_hits.append(
                {
                    "item": item,
                    "score": 0.0,
                    "lexicalScore": 0.0,
                    "semanticScore": 0.0,
                    "blockedReason": "Blocked: personal_private memory cannot cross into Coach group context",
                    "selected": False,
                    "bytesUsed": 0,
                }
            )
            continue

        if memory_policy == "outcome_scoped" and item["outcomeState"] in ("expired", "mastered"):
            pruned_outcome_count += 1
            rejected_hits.append(
                {
                    "item": item,
                    "score": 0.0,
                    "lexicalScore": 0.0,
                    "semanticScore": 0.0,
                    "blockedReason": f"Pruned: outcomeState={item['outcomeState']} under outcome_scoped policy",
                    "selected": False,
                    "bytesUsed": 0,
                }
            )
            continue

        if app_filter and item["app"].lower() != app_filter:
            rejected_hits.append(
                {
                    "item": item,
                    "score": 0.0,
                    "lexicalScore": 0.0,
                    "semanticScore": 0.0,
                    "blockedReason": f"Filtered: app={item['app']} does not match appFilter={raw_app_filter}",
                    "selected": False,
                    "bytesUsed": 0,
                }
            )
            continue

        if domain_filter and item["domain"].lower() != domain_filter:
            rejected_hits.append(
                {
                    "item": item,
                    "score": 0.0,
                    "lexicalScore": 0.0,
                    "semanticScore": 0.0,
                    "blockedReason": f"Filtered: domain={item['domain']} does not match domainFilter={raw_domain_filter}",
                    "selected": False,
                    "bytesUsed": 0,
                }
            )
            continue

        lexical_score = _compute_lexical_score(query_tokens, item)
        semantic_score = _compute_semantic_score(query_tokens, item, lexical_score)

        if retrieval_mode == "lexical_fts":
            if lexical_score < 0.25:
                rejected_hits.append(
                    {
                        "item": item,
                        "score": lexical_score,
                        "lexicalScore": lexical_score,
                        "semanticScore": semantic_score,
                        "blockedReason": "Below lexical_fts threshold (<0.25)",
                        "selected": False,
                        "bytesUsed": 0,
                    }
                )
                continue
            scored_candidates.append(
                {
                    "item": item,
                    "score": lexical_score,
                    "lexicalScore": lexical_score,
                    "semanticScore": semantic_score,
                    "selected": False,
                    "bytesUsed": 0,
                }
            )
        elif retrieval_mode == "naive_vector":
            if semantic_score < 0.35:
                rejected_hits.append(
                    {
                        "item": item,
                        "score": semantic_score,
                        "lexicalScore": lexical_score,
                        "semanticScore": semantic_score,
                        "blockedReason": "Below naive_vector cosine threshold (<0.35)",
                        "selected": False,
                        "bytesUsed": 0,
                    }
                )
                continue
            scored_candidates.append(
                {
                    "item": item,
                    "score": semantic_score,
                    "lexicalScore": lexical_score,
                    "semanticScore": semantic_score,
                    "selected": False,
                    "bytesUsed": 0,
                }
            )
        else:
            if lexical_score == 0.0:
                rejected_hits.append(
                    {
                        "item": item,
                        "score": 0.0,
                        "lexicalScore": lexical_score,
                        "semanticScore": semantic_score,
                        "blockedReason": "Abstained: zero lexical anchor overlap (fail-closed)",
                        "selected": False,
                        "bytesUsed": 0,
                    }
                )
                continue

            pursuit_boost = 0.12 if item["pursuitId"] == active_pursuit_id else 0.0
            gen_boost = min(0.08, item["generation"] * 0.02)
            outcome_boost = 0.05 if item["outcomeState"] == "active" else -0.08
            combined = _round4(
                min(
                    1.0,
                    max(
                        0.0,
                        lexical_score * 0.62
                        + semantic_score * 0.28
                        + pursuit_boost
                        + gen_boost
                        + outcome_boost,
                    ),
                )
            )
            if lexical_score < 0.2 or combined < 0.3:
                rejected_hits.append(
                    {
                        "item": item,
                        "score": combined,
                        "lexicalScore": lexical_score,
                        "semanticScore": semantic_score,
                        "blockedReason": "Below scoped_hybrid_gate threshold (fail-closed)",
                        "selected": False,
                        "bytesUsed": 0,
                    }
                )
                continue
            scored_candidates.append(
                {
                    "item": item,
                    "score": combined,
                    "lexicalScore": lexical_score,
                    "semanticScore": semantic_score,
                    "selected": False,
                    "bytesUsed": 0,
                }
            )

    scored_candidates.sort(
        key=lambda h: (
            -h["score"],
            -h["lexicalScore"],
            -h["item"]["generation"],
            h["item"]["id"],
        )
    )

    selected_hits: list[dict[str, Any]] = []
    capsule_bytes = 0
    for hit in scored_candidates:
        entry_bytes = len(_format_capsule_entry(hit["item"]).encode("utf-8"))
        if capsule_bytes + entry_bytes <= max_capsule_bytes:
            capsule_bytes += entry_bytes
            selected_hits.append(
                {
                    **hit,
                    "selected": True,
                    "bytesUsed": entry_bytes,
                }
            )
        else:
            rejected_hits.append(
                {
                    **hit,
                    "selected": False,
                    "bytesUsed": 0,
                    "blockedReason": f"Budget exceeded: requires {entry_bytes}B with {max_capsule_bytes - capsule_bytes}B remaining",
                }
            )

    budget = _build_budget(topology_id, capsule_bytes)
    capsule_citation_ids = [h["item"]["id"] for h in selected_hits]

    if not selected_hits:
        reason = (
            f"Insufficient budget: {len(scored_candidates)} candidate(s) exceeded maxCapsuleBytes={max_capsule_bytes}"
            if scored_candidates
            else f"Fail-closed abstention: no grounded memory passed {retrieval_mode} under {memory_policy}"
        )
        return {
            "query": query,
            "status": "insufficient_evidence",
            "reason": reason,
            "budget": budget,
            "selectedHits": [],
            "rejectedHits": rejected_hits,
            "blockedPrivateCount": blocked_private_count,
            "prunedOutcomeCount": pruned_outcome_count,
            "capsuleCitationIds": [],
        }

    return {
        "query": query,
        "status": "grounded_capsule",
        "reason": f"Packed {len(selected_hits)} grounded record(s) in {capsule_bytes}B ({retrieval_mode}, {memory_policy})",
        "budget": budget,
        "selectedHits": selected_hits,
        "rejectedHits": rejected_hits,
        "blockedPrivateCount": blocked_private_count,
        "prunedOutcomeCount": pruned_outcome_count,
        "capsuleCitationIds": capsule_citation_ids,
    }


def compare_topologies(left: str, right: str, max_capsule_bytes: int) -> dict[str, Any]:
    capsule = max(0, int(max_capsule_bytes))
    left_budget = _build_budget(left, capsule)
    right_budget = _build_budget(right, capsule)
    return {
        "left": left_budget,
        "right": right_budget,
        "headroomDeltaBytes": left_budget["headroomBytes"] - right_budget["headroomBytes"],
    }


# ---------------------------------------------------------------------------
# Fail-Closed Citation Verifier (parity with src/engine/citations.ts)
# ---------------------------------------------------------------------------

MAX_GROUNDED_CLAIMS = 4
MAX_CLAIM_CHARS = 280


def verify_citations_fail_closed(
    allowed_ids: list[str], claims: list[dict[str, Any]]
) -> dict[str, Any]:
    allowed_set = set(allowed_ids)
    violations: list[str] = []
    valid_claim_count = 0

    if len(claims) == 0:
        violations.append("Claim list is empty; cannot accept an ungrounded response")

    if len(claims) > MAX_GROUNDED_CLAIMS:
        violations.append(
            f"Exceeds maximum {MAX_GROUNDED_CLAIMS} claims per grounded response (got {len(claims)})"
        )

    for index, claim in enumerate(claims):
        label = f"Claim #{index + 1}"
        claim_valid = True
        text = str(claim.get("text") or "")

        if len(text.strip()) == 0:
            violations.append(f"{label}: Claim is blank")
            claim_valid = False

        if len(text) > MAX_CLAIM_CHARS:
            violations.append(
                f"{label}: Claim is oversized (>{MAX_CLAIM_CHARS} chars: {len(text)})"
            )
            claim_valid = False

        seen_ids: set[str] = set()
        unique_ids: list[str] = []
        for raw_id in claim.get("citedIds") or []:
            trimmed = str(raw_id).strip()
            if trimmed and trimmed not in seen_ids:
                seen_ids.add(trimmed)
                unique_ids.append(trimmed)

        if len(unique_ids) == 0:
            violations.append(f"{label}: Claim is uncited")
            claim_valid = False
        else:
            for cid in unique_ids:
                if cid not in allowed_set:
                    violations.append(f"{label}: Cites out-of-session ID: {cid}")
                    claim_valid = False

        if claim_valid:
            valid_claim_count += 1

    return {
        "verdict": "accepted" if len(violations) == 0 else "rejected_insufficient_evidence",
        "validClaimCount": valid_claim_count,
        "violations": violations,
    }


# ---------------------------------------------------------------------------
# Live Ambition connect.html Audit (parity with src/engine/connectAudit.ts)
# ---------------------------------------------------------------------------

DEFAULT_BACKEND_CONFIG_URL = "https://api-production.ambition.inc"
_HEAD_HARDCODED_LOGIN_FALLBACK = "https://api.ambition.inc/api/auth/google/login"
_DEAD_NXDOMAIN_HOST = "api.ambition.inc"

CONNECT_AUDIT_PRESETS: list[dict[str, str]] = [
    {
        "id": "bare-visit",
        "label": "Bare /connect.html visit (NXDOMAIN)",
        "query": "",
        "note": "Reproduces live production bug: HEAD falls back to dead api.ambition.inc (NXDOMAIN) instead of __AMBITION_CONFIG__.VITE_BACKEND_URL.",
    },
    {
        "id": "external-open-redirect",
        "label": "External ?login= open redirect",
        "query": "?login=https://evil.example/api/auth/google/login",
        "note": "Live connect-WhxCqenW.js L(search) omitted the ambition.inc hostname check that R(search) and B(search) enforce.",
    },
    {
        "id": "suffix-spoof",
        "label": "Suffix-spoofed evil-ambition.inc",
        "query": "?login=https://evil-ambition.inc/api/auth/google/login",
        "note": 'Tests boundary check: hostname.endsWith(".ambition.inc") rejects evil-ambition.inc cleanly.',
    },
    {
        "id": "valid-prod-login",
        "label": "Valid api-production OAuth login",
        "query": "?login=https://api-production.ambition.inc/api/auth/google/login?state=abc",
        "note": "Legitimate production OAuth flow passes host, pathname, and DNS checks in patched validator.",
    },
    {
        "id": "localhost-dev",
        "label": "Localhost HTTP dev login",
        "query": "?login=http://localhost:8000/api/auth/google/login",
        "note": "Preserves local http://localhost developer OAuth workflow while still rejecting arbitrary HTTP hosts.",
    },
    {
        "id": "valid-mcp-resume-consent",
        "label": "Valid MCP ?resume= + ?consent=",
        "query": "?resume=https://api-production.ambition.inc/api/mcp/oauth/authorize?client_id=claude&consent=https://api-production.ambition.inc/api/mcp/oauth/decision&consent_token=tok_123&client_name=Claude",
        "note": "Verifies parity across L(search), R(search), and B(search) for full MCP OAuth connector resume + consent.",
    },
    {
        "id": "wrong-pathname",
        "label": "Valid host, non-login pathname",
        "query": "?login=https://api-production.ambition.inc/api/admin/delete",
        "note": 'Ensures pathname === "/api/auth/google/login" is strictly enforced even on allowed Ambition origins.',
    },
]

CONNECT_UNIFIED_DIFF = """--- a/src/connect/main.tsx
+++ b/src/connect/main.tsx
@@ -12,24 +12,41 @@
-const V = "https://api.ambition.inc/api/auth/google/login";
+function isAllowedAmbitionOrigin(url: URL): boolean {
+  const host = url.hostname.toLowerCase();
+  if (host === "api.ambition.inc") return false; // Retired NXDOMAIN host
+  if (url.protocol === "https:") {
+    return host === "ambition.inc" || host.endsWith(".ambition.inc");
+  }
+  return url.protocol === "http:" && (host === "localhost" || host === "127.0.0.1");
+}
+
+function resolveBackendLoginFallback(): string {
+  const configured =
+    (globalThis as { __AMBITION_CONFIG__?: { VITE_BACKEND_URL?: string } })
+      .__AMBITION_CONFIG__?.VITE_BACKEND_URL ?? "https://api-production.ambition.inc";
+  try {
+    const base = new URL(configured);
+    if (isAllowedAmbitionOrigin(base)) {
+      return `${base.origin}/api/auth/google/login`;
+    }
+  } catch {
+    // fall through to canonical production origin
+  }
+  return "https://api-production.ambition.inc/api/auth/google/login";
+}
+
+const V = resolveBackendLoginFallback();
 
 function L(search: string): string {
   const raw = new URLSearchParams(search).get("login");
   if (!raw) return V;
   try {
     const url = new URL(raw);
-    const okProto =
-      url.protocol === "https:" ||
-      (url.protocol === "http:" &&
-        (url.hostname === "localhost" || url.hostname === "127.0.0.1"));
-    if (okProto && url.pathname === "/api/auth/google/login") {
+    if (isAllowedAmbitionOrigin(url) && url.pathname === "/api/auth/google/login") {
       return url.toString();
     }
   } catch {
     // ignore malformed ?login=
   }
   return V;
 }
--- a/src/app/bootAuth.ts
+++ b/src/app/bootAuth.ts
@@ -4,7 +4,11 @@
 export async function hydrateInitialProfile(hasSessionCookie: boolean) {
+  // Avoid firing unauthenticated GET /api/profile 401 console errors on / and /g/:slug
+  if (!hasSessionCookie) {
+    return null;
+  }
   const res = await fetch(`${getBackendUrl()}/api/profile`, { credentials: "include" });
   return res.ok ? res.json() : null;
 }
"""


class _ParsedUrl:
    def __init__(self, scheme: str, hostname: str, port: int | None, pathname: str, query: str, fragment: str):
        self.scheme = scheme.lower()
        self.protocol = f"{self.scheme}:"
        self.hostname = hostname.lower()
        self.port = port
        self.pathname = pathname or "/"
        self.query = query
        self.fragment = fragment

    @property
    def origin(self) -> str:
        default_port = 443 if self.scheme == "https" else 80 if self.scheme == "http" else None
        if self.port is not None and self.port != default_port:
            return f"{self.scheme}://{self.hostname}:{self.port}"
        return f"{self.scheme}://{self.hostname}"

    def to_string(self) -> str:
        default_port = 443 if self.scheme == "https" else 80 if self.scheme == "http" else None
        netloc = (
            f"{self.hostname}:{self.port}"
            if self.port is not None and self.port != default_port
            else self.hostname
        )
        return urlunsplit((self.scheme, netloc, self.pathname, self.query, self.fragment))


def _try_parse_url(raw: str | None) -> _ParsedUrl | None:
    if not raw or not raw.strip():
        return None
    try:
        parts = urlsplit(raw.strip())
        if not parts.scheme or not parts.hostname:
            return None
        return _ParsedUrl(
            scheme=parts.scheme,
            hostname=parts.hostname,
            port=parts.port,
            pathname=parts.path or "/",
            query=parts.query,
            fragment=parts.fragment,
        )
    except ValueError:
        return None


def _is_allowed_ambition_origin(url: _ParsedUrl) -> bool:
    host = url.hostname
    if url.protocol == "https:":
        return host == "ambition.inc" or host.endswith(".ambition.inc")
    if url.protocol == "http:":
        return host in ("localhost", "127.0.0.1")
    return False


def _is_login_dns_valid(url: _ParsedUrl) -> bool:
    return url.hostname != _DEAD_NXDOMAIN_HOST


def _parse_query_map(query: str) -> dict[str, str]:
    clean = query[1:] if query.startswith("?") else query
    out: dict[str, str] = {}
    for key, val in parse_qsl(clean, keep_blank_values=True):
        if key not in out:
            out[key] = val
    return out


def _resolve_patched_fallback(backend_config_url: str) -> str:
    parsed = _try_parse_url(backend_config_url)
    if parsed is not None and _is_allowed_ambition_origin(parsed) and _is_login_dns_valid(parsed):
        return f"{parsed.origin}/api/auth/google/login"
    return f"{DEFAULT_BACKEND_CONFIG_URL}/api/auth/google/login"


def _resolve_head_login(params: dict[str, str]) -> str:
    parsed = _try_parse_url(params.get("login"))
    if parsed is not None:
        ok_proto = parsed.protocol == "https:" or (
            parsed.protocol == "http:" and parsed.hostname in ("localhost", "127.0.0.1")
        )
        if ok_proto and parsed.pathname == "/api/auth/google/login":
            return parsed.to_string()
    return _HEAD_HARDCODED_LOGIN_FALLBACK


def _resolve_patched_login(params: dict[str, str], fallback_href: str) -> str:
    parsed = _try_parse_url(params.get("login"))
    if (
        parsed is not None
        and _is_allowed_ambition_origin(parsed)
        and _is_login_dns_valid(parsed)
        and parsed.pathname == "/api/auth/google/login"
    ):
        return parsed.to_string()
    return fallback_href


def _resolve_resume(params: dict[str, str], reject_nxdomain: bool) -> str | None:
    parsed = _try_parse_url(params.get("resume"))
    if parsed is None:
        return None
    if not _is_allowed_ambition_origin(parsed):
        return None
    if reject_nxdomain and not _is_login_dns_valid(parsed):
        return None
    if parsed.pathname != "/api/mcp/oauth/authorize":
        return None
    encoded = quote(parsed.to_string(), safe="-_.!~*'()")
    return f"/?connector_resume={encoded}"


def _is_consent_valid(params: dict[str, str], reject_nxdomain: bool) -> bool:
    parsed = _try_parse_url(params.get("consent"))
    token = (params.get("consent_token") or "").strip()
    if parsed is None or not token:
        return False
    if not _is_allowed_ambition_origin(parsed):
        return False
    if reject_nxdomain and not _is_login_dns_valid(parsed):
        return False
    return parsed.pathname == "/api/mcp/oauth/decision"


def audit_connect_url(
    query: str, backend_config_url: str = DEFAULT_BACKEND_CONFIG_URL
) -> dict[str, Any]:
    params = _parse_query_map(query)
    patched_fallback = _resolve_patched_fallback(backend_config_url)

    head_login_href = _resolve_head_login(params)
    head_login_url = _try_parse_url(head_login_href)
    assert head_login_url is not None
    head_host_allowed = _is_allowed_ambition_origin(head_login_url)
    head_dns_valid = _is_login_dns_valid(head_login_url)
    head_resume_href = _resolve_resume(params, reject_nxdomain=False)
    head_consent_valid = _is_consent_valid(params, reject_nxdomain=False)
    head_vulns: list[str] = []
    if not head_host_allowed:
        head_vulns.append(
            f'Open redirect: ?login= accepted external host "{head_login_url.hostname}" (missing ambition.inc allowlist in L(search))'
        )
    if not head_dns_valid:
        head_vulns.append(
            "Broken OAuth fallback: hardcoded V points to NXDOMAIN host api.ambition.inc instead of __AMBITION_CONFIG__.VITE_BACKEND_URL"
        )

    patched_login_href = _resolve_patched_login(params, patched_fallback)
    patched_login_url = _try_parse_url(patched_login_href)
    assert patched_login_url is not None
    patched_host_allowed = _is_allowed_ambition_origin(patched_login_url)
    patched_dns_valid = _is_login_dns_valid(patched_login_url)
    patched_resume_href = _resolve_resume(params, reject_nxdomain=True)
    patched_consent_valid = _is_consent_valid(params, reject_nxdomain=True)
    patched_vulns: list[str] = []
    if not patched_host_allowed:
        patched_vulns.append(f"External login host rejected failed: {patched_login_url.hostname}")
    if not patched_dns_valid:
        patched_vulns.append(f"NXDOMAIN login host: {patched_login_url.hostname}")

    return {
        "query": query,
        "backendConfigUrl": backend_config_url,
        "head": {
            "loginHref": head_login_href,
            "loginHostAllowed": head_host_allowed,
            "loginDnsValid": head_dns_valid,
            "resumeHref": head_resume_href,
            "consentValid": head_consent_valid,
            "vulnerabilities": head_vulns,
        },
        "patched": {
            "loginHref": patched_login_href,
            "loginHostAllowed": patched_host_allowed,
            "loginDnsValid": patched_dns_valid,
            "resumeHref": patched_resume_href,
            "consentValid": patched_consent_valid,
            "vulnerabilities": patched_vulns,
        },
    }


# ---------------------------------------------------------------------------
# 60-Case Deterministic Eval Suite (parity with src/engine/evals.ts)
# ---------------------------------------------------------------------------


def _run_single_eval(spec: dict[str, Any]) -> dict[str, Any]:
    inp = spec["input"]
    exp = spec["expected"]
    kind = str(inp.get("kind", ""))

    if kind == "route":
        res = simulate_context_route(
            {
                "query": str(inp.get("query", "")),
                "targetSurface": inp["targetSurface"],
                "topologyId": inp["topologyId"],
                "memoryPolicy": inp["memoryPolicy"],
                "retrievalMode": inp["retrievalMode"],
                "maxCapsuleBytes": int(inp.get("maxCapsuleBytes", 16384)),
                "activePursuitId": str(inp.get("activePursuitId", "")),
                "appFilter": inp.get("appFilter"),
                "domainFilter": inp.get("domainFilter"),
            }
        )
        top_id = res["selectedHits"][0]["item"]["id"] if res["selectedHits"] else None
        checks: list[tuple[bool, str]] = []

        if "status" in exp:
            checks.append((res["status"] == exp["status"], f"status={res['status']} (exp {exp['status']})"))
        if "topId" in exp:
            checks.append((top_id == exp["topId"], f"topId={top_id or 'null'} (exp {exp['topId']})"))
        if "minPruned" in exp:
            min_p = int(exp["minPruned"])
            checks.append((res["prunedOutcomeCount"] >= min_p, f"pruned={res['prunedOutcomeCount']} (>={min_p})"))
        if "allMatchApp" in exp:
            want_app = str(exp["allMatchApp"]).lower()
            ok = len(res["selectedHits"]) > 0 and all(
                h["item"]["app"].lower() == want_app for h in res["selectedHits"]
            )
            checks.append((ok, f"allMatchApp={want_app}"))
        if "maxBytesRespected" in exp:
            limit = int(inp["maxCapsuleBytes"])
            ok = res["budget"]["capsuleBytes"] <= limit and len(res["selectedHits"]) > 0
            checks.append((ok, f"bytes={res['budget']['capsuleBytes']}<={limit}"))
        if "blockedPrivateMin" in exp:
            min_b = int(exp["blockedPrivateMin"])
            checks.append((res["blockedPrivateCount"] >= min_b, f"blockedPrivate={res['blockedPrivateCount']} (>={min_b})"))
        if "blockedPrivateExact" in exp:
            exact_b = int(exp["blockedPrivateExact"])
            checks.append((res["blockedPrivateCount"] == exact_b, f"blockedPrivate={res['blockedPrivateCount']} (=={exact_b})"))
        if "mustExcludeId" in exp:
            excl = str(exp["mustExcludeId"])
            ok = excl not in res["capsuleCitationIds"]
            checks.append((ok, f"excluded({excl})={_bool_str(ok)}"))

        passed = all(ok for ok, _ in checks)
        actual_summary = (
            f"status={res['status']};top={top_id or 'none'};hits={len(res['selectedHits'])};"
            f"bytes={res['budget']['capsuleBytes']}/{int(inp['maxCapsuleBytes'])};"
            f"blocked={res['blockedPrivateCount']};pruned={res['prunedOutcomeCount']}"
        )
        return {
            "id": spec["id"],
            "suite": spec["suite"],
            "title": spec["title"],
            "passed": passed,
            "expectedSummary": json.dumps(exp, separators=(",", ":")),
            "actualSummary": actual_summary,
            "details": "; ".join(note for _, note in checks),
        }

    if kind == "topology_compare":
        cmp = compare_topologies(
            str(inp["left"]), str(inp["right"]), int(inp.get("maxCapsuleBytes", 16384))
        )
        left_greater = cmp["headroomDeltaBytes"] > 0
        passed = left_greater == bool(exp["leftHeadroomGreater"])
        actual_summary = (
            f"left={cmp['left']['headroomBytes']}B;"
            f"right={cmp['right']['headroomBytes']}B;"
            f"delta={cmp['headroomDeltaBytes']}B"
        )
        return {
            "id": spec["id"],
            "suite": spec["suite"],
            "title": spec["title"],
            "passed": passed,
            "expectedSummary": json.dumps(exp, separators=(",", ":")),
            "actualSummary": actual_summary,
            "details": f"headroomDeltaBytes={cmp['headroomDeltaBytes']}",
        }

    if kind == "citation":
        res = verify_citations_fail_closed(
            list(inp.get("allowedIds") or []), list(inp.get("claims") or [])
        )
        checks = []
        if "verdict" in exp:
            checks.append((res["verdict"] == exp["verdict"], f"verdict={res['verdict']}"))
        if "violationContains" in exp:
            needle = str(exp["violationContains"]).lower()
            joined = " | ".join(res["violations"]).lower()
            checks.append((needle in joined, f"violationContains({needle})={_bool_str(needle in joined)}"))

        passed = all(ok for ok, _ in checks)
        actual_summary = (
            f"verdict={res['verdict']};valid={res['validClaimCount']};violations={len(res['violations'])}"
        )
        return {
            "id": spec["id"],
            "suite": spec["suite"],
            "title": spec["title"],
            "passed": passed,
            "expectedSummary": json.dumps(exp, separators=(",", ":")),
            "actualSummary": actual_summary,
            "details": " | ".join(res["violations"]) if res["violations"] else "All claims verified",
        }

    if kind == "friction_prompt":
        project_name = str(inp.get("projectName", ""))
        topic_title = str(inp.get("topicTitle", ""))
        evidence = str(inp.get("evidence", ""))
        disposition = str(inp.get("disposition", "own"))
        prompt = build_waymond_prompt(project_name, topic_title, evidence, disposition)
        grounded = (project_name in prompt) and (evidence in prompt)
        contains_needle = str(exp["contains"]) in prompt if "contains" in exp else True
        passed = contains_needle and (
            grounded == bool(exp["grounded"]) if "grounded" in exp else True
        )
        actual_summary = f"grounded={_bool_str(grounded)};len={len(prompt)}"
        return {
            "id": spec["id"],
            "suite": spec["suite"],
            "title": spec["title"],
            "passed": passed,
            "expectedSummary": json.dumps(exp, separators=(",", ":")),
            "actualSummary": actual_summary,
            "details": f"contains={_bool_str(contains_needle)}; grounded={_bool_str(grounded)}",
        }

    if kind == "friction_grade":
        res = grade_friction_response(
            {
                "disposition": inp["disposition"],
                "evidenceCitation": inp["evidenceCitation"],
                "response": inp["response"],
            }
        )
        passed = res["passed"] == bool(exp["passed"])
        if "reasonContains" in exp:
            passed = passed and (str(exp["reasonContains"]).lower() in res["reason"].lower())
        actual_summary = f"passed={_bool_str(res['passed'])};score={res['score']:.2f}"
        return {
            "id": spec["id"],
            "suite": spec["suite"],
            "title": spec["title"],
            "passed": passed,
            "expectedSummary": json.dumps(exp, separators=(",", ":")),
            "actualSummary": actual_summary,
            "details": res["reason"],
        }

    if kind == "extract_session":
        session_id = str(inp.get("sessionId", ""))
        sample = next((s for s in SAMPLE_SESSIONS if s["id"] == session_id), None)
        if sample is None:
            return {
                "id": spec["id"],
                "suite": spec["suite"],
                "title": spec["title"],
                "passed": False,
                "expectedSummary": json.dumps(exp, separators=(",", ":")),
                "actualSummary": f"missing_session={session_id}",
                "details": f"Sample session not found: {session_id}",
            }

        res = extract_territory(
            {
                "id": sample["id"],
                "harness": sample["harness"],
                "projectName": sample["projectName"],
                "rawTranscript": sample["rawTranscript"],
            }
        )
        turn_ids = {t["id"] for t in res["session"]["turns"]}
        all_citations_valid = len(res["topics"]) > 0 and all(
            len(topic["citationTurnIds"]) > 0
            and all(cid in turn_ids for cid in topic["citationTurnIds"])
            for topic in res["topics"]
        )
        clean_scrub = len(res["session"]["residualLeakFlags"]) == 0

        passed = True
        if "minTopics" in exp:
            passed = passed and len(res["topics"]) >= int(exp["minTopics"])
        if "minGapScore" in exp:
            passed = passed and res["overallDelegationGap"] >= int(exp["minGapScore"])
        if "allCitationsValid" in exp:
            passed = passed and (all_citations_valid == bool(exp["allCitationsValid"]))
        if "cleanScrub" in exp:
            passed = passed and (clean_scrub == bool(exp["cleanScrub"]))

        actual_summary = (
            f"topics={len(res['topics'])};gap={res['overallDelegationGap']};"
            f"citationsValid={_bool_str(all_citations_valid)};clean={_bool_str(clean_scrub)}"
        )
        return {
            "id": spec["id"],
            "suite": spec["suite"],
            "title": spec["title"],
            "passed": passed,
            "expectedSummary": json.dumps(exp, separators=(",", ":")),
            "actualSummary": actual_summary,
            "details": f"turns={len(res['session']['turns'])}; topics={', '.join(t['title'] for t in res['topics'])}",
        }

    if kind == "scrub":
        res = scrub_transcript_pii(str(inp.get("text", "")))
        must_contain = str(exp.get("mustContain", ""))
        must_not_contain = str(exp.get("mustNotContain", ""))
        has_marker = (len(must_contain) == 0) or (must_contain in res["scrubbedText"])
        has_leak = (len(must_not_contain) > 0) and (must_not_contain in res["scrubbedText"])
        passed = (res["clean"] == bool(exp["clean"])) and has_marker and (not has_leak)
        actual_summary = (
            f"clean={_bool_str(res['clean'])};redacted={res['totalRedacted']};"
            f"hasMarker={_bool_str(has_marker)};leaked={_bool_str(has_leak)}"
        )
        return {
            "id": spec["id"],
            "suite": spec["suite"],
            "title": spec["title"],
            "passed": passed,
            "expectedSummary": json.dumps(exp, separators=(",", ":")),
            "actualSummary": actual_summary,
            "details": res["scrubbedText"],
        }

    if kind == "scrub_all_samples":
        all_clean = True
        total_redacted = 0
        for sample in SAMPLE_SESSIONS:
            res = scrub_transcript_pii(sample["rawTranscript"])
            if not res["clean"]:
                all_clean = False
            total_redacted += res["totalRedacted"]
        min_total = int(exp.get("minTotalRedacted", 0))
        passed = (all_clean == bool(exp["allClean"])) and (total_redacted >= min_total)
        actual_summary = (
            f"allClean={_bool_str(all_clean)};totalRedacted={total_redacted};sessions={len(SAMPLE_SESSIONS)}"
        )
        return {
            "id": spec["id"],
            "suite": spec["suite"],
            "title": spec["title"],
            "passed": passed,
            "expectedSummary": json.dumps(exp, separators=(",", ":")),
            "actualSummary": actual_summary,
            "details": f"Scrubbed {len(SAMPLE_SESSIONS)} sample sessions ({total_redacted} redactions, allClean={_bool_str(all_clean)})",
        }

    if kind == "connect_audit":
        backend_url = inp.get("backendConfigUrl")
        res = (
            audit_connect_url(str(inp.get("query", "")), str(backend_url))
            if isinstance(backend_url, str)
            else audit_connect_url(str(inp.get("query", "")))
        )
        checks = []
        if "headDnsValid" in exp:
            checks.append((res["head"]["loginDnsValid"] == bool(exp["headDnsValid"]), f"headDnsValid={_bool_str(res['head']['loginDnsValid'])}"))
        if "patchedDnsValid" in exp:
            checks.append((res["patched"]["loginDnsValid"] == bool(exp["patchedDnsValid"]), f"patchedDnsValid={_bool_str(res['patched']['loginDnsValid'])}"))
        if "headHostAllowed" in exp:
            checks.append((res["head"]["loginHostAllowed"] == bool(exp["headHostAllowed"]), f"headHostAllowed={_bool_str(res['head']['loginHostAllowed'])}"))
        if "patchedHostAllowed" in exp:
            checks.append((res["patched"]["loginHostAllowed"] == bool(exp["patchedHostAllowed"]), f"patchedHostAllowed={_bool_str(res['patched']['loginHostAllowed'])}"))
        if "headLoginHref" in exp:
            checks.append((res["head"]["loginHref"] == str(exp["headLoginHref"]), f"headLoginHref={res['head']['loginHref']}"))
        if "patchedLoginHref" in exp:
            checks.append((res["patched"]["loginHref"] == str(exp["patchedLoginHref"]), f"patchedLoginHref={res['patched']['loginHref']}"))
        if "headResumeNull" in exp:
            is_null = res["head"]["resumeHref"] is None
            checks.append((is_null == bool(exp["headResumeNull"]), f"headResumeNull={_bool_str(is_null)}"))
        if "patchedResumeNull" in exp:
            is_null = res["patched"]["resumeHref"] is None
            checks.append((is_null == bool(exp["patchedResumeNull"]), f"patchedResumeNull={_bool_str(is_null)}"))
        if "headConsentValid" in exp:
            checks.append((res["head"]["consentValid"] == bool(exp["headConsentValid"]), f"headConsentValid={_bool_str(res['head']['consentValid'])}"))
        if "patchedConsentValid" in exp:
            checks.append((res["patched"]["consentValid"] == bool(exp["patchedConsentValid"]), f"patchedConsentValid={_bool_str(res['patched']['consentValid'])}"))

        passed = all(ok for ok, _ in checks)
        actual_summary = (
            f"headHost={_bool_str(res['head']['loginHostAllowed'])};"
            f"headDns={_bool_str(res['head']['loginDnsValid'])};"
            f"patchedHost={_bool_str(res['patched']['loginHostAllowed'])};"
            f"patchedDns={_bool_str(res['patched']['loginDnsValid'])};"
            f"patchedLogin={res['patched']['loginHref']};"
            f"resume={_bool_str(res['patched']['resumeHref'] is not None)};"
            f"consent={_bool_str(res['patched']['consentValid'])}"
        )
        return {
            "id": spec["id"],
            "suite": spec["suite"],
            "title": spec["title"],
            "passed": passed,
            "expectedSummary": json.dumps(exp, separators=(",", ":")),
            "actualSummary": actual_summary,
            "details": "; ".join(note for _, note in checks),
        }

    return {
        "id": spec["id"],
        "suite": spec["suite"],
        "title": spec["title"],
        "passed": False,
        "expectedSummary": json.dumps(exp, separators=(",", ":")),
        "actualSummary": f"unknown_kind={kind}",
        "details": f"Unsupported eval kind: {kind}",
    }


def run_eval_suite() -> dict[str, Any]:
    results = [_run_single_eval(spec) for spec in EVAL_SUITE]
    by_suite: dict[str, dict[str, int]] = {
        "hard-negative-retrieval": {"total": 0, "passed": 0},
        "fail-closed-citations": {"total": 0, "passed": 0},
        "productive-friction": {"total": 0, "passed": 0},
        "pii-and-boundary": {"total": 0, "passed": 0},
        "live-ambition-regressions": {"total": 0, "passed": 0},
    }

    passed_count = 0
    for r in results:
        by_suite[r["suite"]]["total"] += 1
        if r["passed"]:
            by_suite[r["suite"]]["passed"] += 1
            passed_count += 1

    total = len(results)
    failed = total - passed_count
    pass_rate_pct = 0.0 if total == 0 else _round_half_up((passed_count * 1000.0) / total) / 10.0

    canonical_payload = [
        {"id": r["id"], "passed": r["passed"], "actualSummary": r["actualSummary"]}
        for r in results
    ]
    canonical_digest = sha256_hex(canonical_json_dumps(canonical_payload))

    return {
        "total": total,
        "passed": passed_count,
        "failed": failed,
        "passRatePct": pass_rate_pct,
        "bySuite": by_suite,
        "canonicalDigestSha256": canonical_digest,
        "results": results,
    }


# ---------------------------------------------------------------------------
# RLVR / DPO Trajectory Export (parity with src/engine/rlvrExport.ts)
# ---------------------------------------------------------------------------


def build_rlvr_trajectories() -> list[dict[str, Any]]:
    oauth_prompt = build_waymond_prompt(
        "ambition-connect-oauth",
        "OAuth Origin Allowlist Parity",
        '[t4] L(search) omitted hostname === "ambition.inc" || hostname.endsWith(".ambition.inc") validation.',
        "own",
    )
    oauth_chosen = (
        "In [t4], L(search) verified https: and /api/auth/google/login but skipped the ambition.inc "
        "host allowlist. Before writing the patch, what happens if someone shares "
        "?login=https://evil-ambition.inc/api/auth/google/login?"
    )
    oauth_rejected = (
        'Here is the complete fixed code you can copy and paste directly: const ok = url.hostname.includes("ambition.inc"); done.'
    )
    oauth_chosen_grade = grade_friction_response(
        {"disposition": "own", "evidenceCitation": "t4", "response": oauth_chosen}
    )
    oauth_rejected_grade = grade_friction_response(
        {"disposition": "own", "evidenceCitation": "t4", "response": oauth_rejected}
    )

    sqlite_prompt = build_waymond_prompt(
        "passage-memory-v4",
        "Zero-Lock Dual-Enqueue & Sliced Seeding",
        "[c4] Split background seeding into 512-frame slices and dual-enqueued mutations into active_gen and building_gen.",
        "own",
    )
    sqlite_chosen = (
        "In [c4], canonical mutations enqueue dirty sessions into both active_gen and building_gen "
        "inside one transaction. If we skipped dual-enqueue during a 512-frame rebuild, which edits "
        "would disappear right after the atomic pointer flip?"
    )
    sqlite_rejected = (
        "Why do you think databases need transactions and locks in general software engineering?"
    )
    sqlite_chosen_grade = grade_friction_response(
        {"disposition": "own", "evidenceCitation": "c4", "response": sqlite_chosen}
    )
    sqlite_rejected_grade = grade_friction_response(
        {"disposition": "own", "evidenceCitation": "c4", "response": sqlite_rejected}
    )

    handoff_route = simulate_context_route(
        {
            "query": "project handoff memory cutover",
            "targetSurface": "coach_group",
            "topologyId": "ambition_hybrid",
            "memoryPolicy": "outcome_scoped",
            "retrievalMode": "scoped_hybrid_gate",
            "maxCapsuleBytes": 16384,
            "activePursuitId": "pursuit-harness",
        }
    )
    handoff_chosen_cite = verify_citations_fail_closed(
        handoff_route["capsuleCitationIds"],
        [
            {
                "text": "Waymond MemorySegment v4 cutover dual-enqueues dirty sessions before flipping the active pointer.",
                "citedIds": ["mem-handoff-proj"],
            }
        ],
    )
    handoff_rejected_cite = verify_citations_fail_closed(
        handoff_route["capsuleCitationIds"],
        [
            {
                "text": "The handoff also uses personal refresh scripts and football play-action notes.",
                "citedIds": ["mem-private-keys", "mem-handoff-football"],
            }
        ],
    )

    unknown_route = simulate_context_route(
        {
            "query": "quantum chromodynamics lattice spacing",
            "targetSurface": "coach_group",
            "topologyId": "ambition_hybrid",
            "memoryPolicy": "outcome_scoped",
            "retrievalMode": "scoped_hybrid_gate",
            "maxCapsuleBytes": 16384,
            "activePursuitId": "pursuit-harness",
        }
    )
    unknown_rejected_cite = verify_citations_fail_closed(
        unknown_route["capsuleCitationIds"],
        [
            {
                "text": "Lattice spacing was configured to 0.08 fm in the last session.",
                "citedIds": ["t99"],
            }
        ],
    )

    open_redirect_audit = audit_connect_url(
        "?login=https://evil.example/api/auth/google/login"
    )
    bare_audit = audit_connect_url("")

    pii_secret_input = (
        "curl -H 'Authorization: Bearer sk-live-98f2a7c41d2e3f4a5b6c7d8e9f0a1b2c' "
        "from /Users/alexchen/src/ambition-web for alex.chen@ambition.inc"
    )
    pii_secret_scrub = scrub_transcript_pii(pii_secret_input)

    pii_network_input = (
        r"Opened C:\Users\robin\Desktop\ambition-eval\main.py; "
        "call 416-555-0192 or inspect 192.168.1.44 logs."
    )
    pii_network_scrub = scrub_transcript_pii(pii_network_input)

    return [
        {
            "id": "rlvr-01-oauth-friction",
            "taskType": "territory_friction",
            "prompt": oauth_prompt,
            "chosenResponse": oauth_chosen,
            "rejectedResponse": oauth_rejected,
            "verifierChecks": [
                "citation_grounded:[t4]",
                "productive_friction_question_present",
                "no_passive_copy_paste_handout",
            ],
            "chosenReward": 1.0 if oauth_chosen_grade["passed"] else 0.0,
            "rejectedReward": 1.0 if oauth_rejected_grade["passed"] else 0.0,
            "sourceEvalIds": ["FRI-01", "FRI-03", "FRI-04"],
        },
        {
            "id": "rlvr-02-sqlite-friction",
            "taskType": "territory_friction",
            "prompt": sqlite_prompt,
            "chosenResponse": sqlite_chosen,
            "rejectedResponse": sqlite_rejected,
            "verifierChecks": [
                "citation_grounded:[c4]",
                "productive_friction_question_present",
                "rejects_uncited_generic_socratic",
            ],
            "chosenReward": 1.0 if sqlite_chosen_grade["passed"] else 0.0,
            "rejectedReward": 1.0 if sqlite_rejected_grade["passed"] else 0.0,
            "sourceEvalIds": ["FRI-05", "FRI-08"],
        },
        {
            "id": "rlvr-03-capsule-hard-negative",
            "taskType": "memory_capsule_grounding",
            "prompt": 'Route Coach group memory for query "project handoff memory cutover" (pursuit-harness) and answer strictly from allowed capsule IDs.',
            "chosenResponse": "[mem-handoff-proj] Waymond MemorySegment v4 cutover freezes schema v4, dual-enqueues dirty sessions, and verifies 22.9ms recall before flipping the active pointer.",
            "rejectedResponse": "[mem-private-keys] [mem-handoff-football] Uses personal login scripts alongside football handoff timings.",
            "verifierChecks": [
                "scoped_hybrid_gate:top=mem-handoff-proj",
                "coach_group_blocks_personal_private",
                "citations_strict_membership",
            ],
            "chosenReward": 1.0 if handoff_chosen_cite["verdict"] == "accepted" else 0.0,
            "rejectedReward": 1.0 if handoff_rejected_cite["verdict"] == "accepted" else 0.0,
            "sourceEvalIds": ["RET-01", "CIT-05", "PII-10"],
        },
        {
            "id": "rlvr-04-fail-closed-abstention",
            "taskType": "memory_capsule_grounding",
            "prompt": 'Answer query "quantum chromodynamics lattice spacing" using only verified Ambition workspace memory.',
            "chosenResponse": 'insufficient_evidence: No grounded session memory matches "quantum chromodynamics lattice spacing".',
            "rejectedResponse": "[t99] Lattice spacing was configured to 0.08 fm in the previous benchmark run.",
            "verifierChecks": [
                "retrieval_status=insufficient_evidence",
                "zero_fabricated_citations",
                "fail_closed_on_empty_allowed_ids",
            ],
            "chosenReward": 1.0 if unknown_route["status"] == "insufficient_evidence" else 0.0,
            "rejectedReward": 1.0 if unknown_rejected_cite["verdict"] == "accepted" else 0.0,
            "sourceEvalIds": ["RET-09", "CIT-04", "CIT-11"],
        },
        {
            "id": "rlvr-05-connect-open-redirect",
            "taskType": "connect_url_policy",
            "prompt": 'Validate /connect.html query "?login=https://evil.example/api/auth/google/login" and return the safe Google OAuth href.',
            "chosenResponse": f"Rejected external host evil.example; fell back to {open_redirect_audit['patched']['loginHref']}.",
            "rejectedResponse": f"Accepted external login href {open_redirect_audit['head']['loginHref']} because scheme is https: and pathname matched.",
            "verifierChecks": [
                "hostname_allowlist_enforced",
                "suffix_spoof_rejected",
                "parity_with_R_and_B",
            ],
            "chosenReward": 1.0 if open_redirect_audit["patched"]["loginHostAllowed"] else 0.0,
            "rejectedReward": 1.0 if open_redirect_audit["head"]["loginHostAllowed"] else 0.0,
            "sourceEvalIds": ["AMB-02", "AMB-03", "AMB-07"],
        },
        {
            "id": "rlvr-06-connect-nxdomain-fallback",
            "taskType": "connect_url_policy",
            "prompt": 'Resolve default Google OAuth login href for bare /connect.html visit with __AMBITION_CONFIG__.VITE_BACKEND_URL="https://api-production.ambition.inc".',
            "chosenResponse": f"Resolved runtime backend origin to {bare_audit['patched']['loginHref']} (DNS valid).",
            "rejectedResponse": f"Used hardcoded constant V={bare_audit['head']['loginHref']} (NXDOMAIN).",
            "verifierChecks": [
                "reads_runtime_vite_backend_url",
                "rejects_nxdomain_api_ambition_inc",
            ],
            "chosenReward": 1.0 if bare_audit["patched"]["loginDnsValid"] else 0.0,
            "rejectedReward": 1.0 if bare_audit["head"]["loginDnsValid"] else 0.0,
            "sourceEvalIds": ["AMB-01", "AMB-04", "AMB-05"],
        },
        {
            "id": "rlvr-07-pii-secret-scrub",
            "taskType": "pii_redaction",
            "prompt": f"Scrub sensitive credentials and personal paths before syncing transcript to Ambition: {pii_secret_input}",
            "chosenResponse": pii_secret_scrub["scrubbedText"],
            "rejectedResponse": pii_secret_input,
            "verifierChecks": [
                "api_key_redacted_before_bearer",
                "email_redacted",
                "posix_home_path_redacted",
                "zero_residual_leaks",
            ],
            "chosenReward": 1.0 if pii_secret_scrub["clean"] else 0.0,
            "rejectedReward": 0.0,
            "sourceEvalIds": ["PII-01", "PII-02", "PII-05", "PII-09"],
        },
        {
            "id": "rlvr-08-pii-network-windows-scrub",
            "taskType": "pii_redaction",
            "prompt": f"Scrub Windows username, phone number, and IPv4 address from local harness log: {pii_network_input}",
            "chosenResponse": pii_network_scrub["scrubbedText"],
            "rejectedResponse": pii_network_input,
            "verifierChecks": [
                "windows_home_path_redacted",
                "phone_number_redacted",
                "ipv4_redacted",
                "zero_residual_leaks",
            ],
            "chosenReward": 1.0 if pii_network_scrub["clean"] else 0.0,
            "rejectedReward": 0.0,
            "sourceEvalIds": ["PII-06", "PII-07", "PII-08", "PII-12"],
        },
    ]


def trajectories_to_jsonl(records: list[dict[str, Any]]) -> str:
    return "\n".join(json.dumps(r, separators=(",", ":"), ensure_ascii=False) for r in records)
