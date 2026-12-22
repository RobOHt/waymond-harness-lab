"""Newline-delimited JSON-RPC 2.0 stdio MCP server for waymond-harness-lab."""

from __future__ import annotations

import json
import sys
from typing import Any, TextIO

from .engine import (
    DEFAULT_BACKEND_CONFIG_URL,
    audit_connect_url,
    extract_territory,
    normalize_session,
    run_eval_suite,
    scrub_transcript_pii,
    simulate_context_route,
    verify_citations_fail_closed,
)

MCP_PROTOCOL_VERSION = "2024-11-05"
SERVER_INFO = {
    "name": "ambition-harness-lab",
    "version": "1.0.0",
}

TOOL_DEFINITIONS: list[dict[str, Any]] = [
    {
        "name": "normalize_harness_session",
        "description": "Parse and PII-scrub a coding-agent session transcript from Claude Code, Codex, Pi, Oh My Pi, T3 Code, Hermes, or plain text into canonical turns.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "id": {"type": "string"},
                "harness": {
                    "type": "string",
                    "enum": ["claude_code", "codex", "pi", "oh_my_pi", "t3code", "hermes"],
                },
                "projectName": {"type": "string"},
                "rawTranscript": {"type": "string"},
            },
            "required": ["id", "harness", "projectName", "rawTranscript"],
        },
    },
    {
        "name": "scrub_transcript_pii",
        "description": "Deterministically redact JWTs, API keys, Bearer headers, emails, POSIX/Windows home paths, phone numbers, and IPv4 addresses with residual leak verification.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "text": {"type": "string"},
            },
            "required": ["text"],
        },
    },
    {
        "name": "extract_knowledge_territory",
        "description": "Normalize a harness transcript and extract grounded Knowledge Territory cards citing only real in-session turn IDs, delegation gap scores, and productive-friction checks.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "id": {"type": "string"},
                "harness": {
                    "type": "string",
                    "enum": ["claude_code", "codex", "pi", "oh_my_pi", "t3code", "hermes"],
                },
                "projectName": {"type": "string"},
                "rawTranscript": {"type": "string"},
            },
            "required": ["id", "harness", "projectName", "rawTranscript"],
        },
    },
    {
        "name": "route_memory_capsule",
        "description": "Simulate Waymond/Coach context routing across harness topologies with personal_private firewall, outcome_scoped pruning, hard-negative retrieval gating, and UTF-8 capsule byte packing.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "query": {"type": "string"},
                "targetSurface": {"type": "string", "enum": ["waymond_personal", "coach_group"]},
                "topologyId": {
                    "type": "string",
                    "enum": ["pi_minimal", "oh_my_pi_ide", "hermes_loop", "ambition_hybrid"],
                },
                "memoryPolicy": {"type": "string", "enum": ["accumulate_all", "outcome_scoped"]},
                "retrievalMode": {
                    "type": "string",
                    "enum": ["lexical_fts", "naive_vector", "scoped_hybrid_gate"],
                },
                "maxCapsuleBytes": {"type": "integer"},
                "activePursuitId": {"type": "string"},
                "appFilter": {"type": "string"},
                "domainFilter": {"type": "string"},
            },
            "required": [
                "query",
                "targetSurface",
                "topologyId",
                "memoryPolicy",
                "retrievalMode",
                "maxCapsuleBytes",
                "activePursuitId",
            ],
        },
    },
    {
        "name": "verify_citations_fail_closed",
        "description": "Enforce Passage fail-closed grounded citation contract (1..4 claims, <=280 chars each, non-blank, strictly citing allowed session IDs).",
        "inputSchema": {
            "type": "object",
            "properties": {
                "allowedIds": {"type": "array", "items": {"type": "string"}},
                "claims": {
                    "type": "array",
                    "items": {
                        "type": "object",
                        "properties": {
                            "text": {"type": "string"},
                            "citedIds": {"type": "array", "items": {"type": "string"}},
                        },
                        "required": ["text", "citedIds"],
                    },
                },
            },
            "required": ["allowedIds", "claims"],
        },
    },
    {
        "name": "audit_connect_url",
        "description": "Compare live Ambition connect.html HEAD URL validation against patched host-allowlisted and VITE_BACKEND_URL-backed validation.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "query": {"type": "string"},
                "backendConfigUrl": {"type": "string"},
            },
            "required": ["query"],
        },
    },
    {
        "name": "run_harness_eval_suite",
        "description": "Execute the full 60-case deterministic eval suite across all 5 suites and return pass counts plus canonical SHA-256 parity digest.",
        "inputSchema": {
            "type": "object",
            "properties": {},
        },
    },
]


def _dispatch_tool(name: str, arguments: dict[str, Any]) -> Any:
    if name == "normalize_harness_session":
        return normalize_session(
            {
                "id": arguments["id"],
                "harness": arguments["harness"],
                "projectName": arguments["projectName"],
                "rawTranscript": arguments["rawTranscript"],
            }
        )
    if name == "scrub_transcript_pii":
        return scrub_transcript_pii(str(arguments["text"]))
    if name == "extract_knowledge_territory":
        return extract_territory(
            {
                "id": arguments["id"],
                "harness": arguments["harness"],
                "projectName": arguments["projectName"],
                "rawTranscript": arguments["rawTranscript"],
            }
        )
    if name == "route_memory_capsule":
        return simulate_context_route(arguments)
    if name == "verify_citations_fail_closed":
        return verify_citations_fail_closed(
            list(arguments["allowedIds"]),
            list(arguments["claims"]),
        )
    if name == "audit_connect_url":
        backend_url = arguments.get("backendConfigUrl") or DEFAULT_BACKEND_CONFIG_URL
        return audit_connect_url(str(arguments["query"]), str(backend_url))
    if name == "run_harness_eval_suite":
        return run_eval_suite()
    raise KeyError(f"Unknown tool: {name}")


def handle_jsonrpc_message(message: dict[str, Any]) -> dict[str, Any] | None:
    msg_id = message.get("id")
    method = message.get("method")
    params = message.get("params") or {}

    # Notifications (no id) do not receive responses
    if msg_id is None and isinstance(method, str) and method.startswith("notifications/"):
        return None

    if method == "initialize":
        return {
            "jsonrpc": "2.0",
            "id": msg_id,
            "result": {
                "protocolVersion": MCP_PROTOCOL_VERSION,
                "capabilities": {
                    "tools": {"listChanged": False},
                },
                "serverInfo": SERVER_INFO,
            },
        }

    if method == "ping":
        return {"jsonrpc": "2.0", "id": msg_id, "result": {}}

    if method == "tools/list":
        return {
            "jsonrpc": "2.0",
            "id": msg_id,
            "result": {
                "tools": TOOL_DEFINITIONS,
            },
        }

    if method == "tools/call":
        tool_name = params.get("name")
        arguments = params.get("arguments") or {}
        if not isinstance(tool_name, str):
            return {
                "jsonrpc": "2.0",
                "id": msg_id,
                "error": {"code": -32602, "message": "Missing or invalid tool name"},
            }
        try:
            payload = _dispatch_tool(tool_name, arguments)
            return {
                "jsonrpc": "2.0",
                "id": msg_id,
                "result": {
                    "content": [
                        {
                            "type": "text",
                            "text": json.dumps(payload, ensure_ascii=False),
                        }
                    ],
                    "structuredContent": payload,
                    "isError": False,
                },
            }
        except KeyError as exc:
            return {
                "jsonrpc": "2.0",
                "id": msg_id,
                "error": {"code": -32602, "message": str(exc)},
            }
        except Exception as exc:
            return {
                "jsonrpc": "2.0",
                "id": msg_id,
                "result": {
                    "content": [{"type": "text", "text": f"Tool execution error: {exc}"}],
                    "isError": True,
                },
            }

    return {
        "jsonrpc": "2.0",
        "id": msg_id,
        "error": {"code": -32601, "message": f"Method not found: {method}"},
    }


def serve_stdio(stdin: TextIO | None = None, stdout: TextIO | None = None) -> int:
    in_stream = sys.stdin if stdin is None else stdin
    out_stream = sys.stdout if stdout is None else stdout

    for raw_line in in_stream:
        line = raw_line.strip()
        if not line:
            continue
        try:
            message = json.loads(line)
        except json.JSONDecodeError as exc:
            error_resp = {
                "jsonrpc": "2.0",
                "id": None,
                "error": {"code": -32700, "message": f"Parse error: {exc}"},
            }
            out_stream.write(json.dumps(error_resp, ensure_ascii=False) + "\n")
            out_stream.flush()
            continue

        if not isinstance(message, dict):
            error_resp = {
                "jsonrpc": "2.0",
                "id": None,
                "error": {"code": -32600, "message": "Invalid Request"},
            }
            out_stream.write(json.dumps(error_resp, ensure_ascii=False) + "\n")
            out_stream.flush()
            continue

        response = handle_jsonrpc_message(message)
        if response is not None:
            out_stream.write(json.dumps(response, ensure_ascii=False) + "\n")
            out_stream.flush()

    return 0
