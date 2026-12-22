"""Unit, parity, CLI, and live stdio MCP JSON-RPC tests for ambition_harness_lab."""

from __future__ import annotations

import json
import os
import subprocess
import sys
import unittest
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[1]
PYTHON_SRC = REPO_ROOT / "python"
SCRIPTS_DIR = REPO_ROOT / "scripts"
for p in (str(PYTHON_SRC), str(SCRIPTS_DIR)):
    if p not in sys.path:
        sys.path.insert(0, p)

from ambition_harness_lab import (  # noqa: E402
    CONNECT_AUDIT_PRESETS,
    CONNECT_UNIFIED_DIFF,
    EVAL_SUITE,
    MEMORY_CORPUS,
    SAMPLE_SESSIONS,
    TOPOLOGIES,
    audit_connect_url,
    build_rlvr_trajectories,
    build_waymond_prompt,
    compare_topologies,
    extract_territory,
    grade_friction_response,
    normalize_session,
    run_eval_suite,
    scrub_transcript_pii,
    simulate_context_route,
    trajectories_to_jsonl,
    verify_citations_fail_closed,
)
from verify_parity import verify_parity  # noqa: E402


def _python_env() -> dict[str, str]:
    env = os.environ.copy()
    existing = env.get("PYTHONPATH", "")
    env["PYTHONPATH"] = (
        f"{PYTHON_SRC}{os.pathsep}{existing}" if existing else str(PYTHON_SRC)
    )
    return env


class TestPythonEngineAndParity(unittest.TestCase):
    def test_full_60_case_eval_suite_passes(self) -> None:
        self.assertEqual(len(EVAL_SUITE), 60)
        summary = run_eval_suite()
        failures = [r for r in summary["results"] if not r["passed"]]
        self.assertEqual(failures, [], f"Failed cases: {failures}")
        self.assertEqual(summary["total"], 60)
        self.assertEqual(summary["passed"], 60)
        self.assertEqual(summary["failed"], 0)
        self.assertEqual(summary["passRatePct"], 100.0)
        self.assertRegex(summary["canonicalDigestSha256"], r"^[0-9a-f]{64}$")

    def test_typescript_python_byte_for_byte_parity(self) -> None:
        report = verify_parity()
        self.assertEqual(report["tsPassed"], 60)
        self.assertEqual(report["pyPassed"], 60)
        self.assertEqual(report["total"], 60)
        self.assertRegex(report["canonicalDigestSha256"], r"^[0-9a-f]{64}$")

    def test_scrubber_order_and_categories(self) -> None:
        raw = (
            "Authorization: Bearer sk-live-98f2a7c41d2e3f4a5b6c7d8e9f0a1b2c | "
            "Authorization: Bearer prod_secret_token_alpha_99112233 | "
            "alex@ambition.inc | /Users/alex/repo/app.ts | "
            r"C:\Users\robin\Desktop\app.py | 416-555-0192 | 192.168.1.44"
        )
        res = scrub_transcript_pii(raw)
        self.assertTrue(res["clean"])
        self.assertEqual(res["residualLeakFlags"], [])
        self.assertIn("Bearer [REDACTED_API_KEY]", res["scrubbedText"])
        self.assertIn("Bearer [REDACTED_BEARER]", res["scrubbedText"])
        self.assertIn("[REDACTED_EMAIL]", res["scrubbedText"])
        self.assertIn("/Users/[REDACTED_USER]/", res["scrubbedText"])
        self.assertIn("C:\\Users\\[REDACTED_USER]\\", res["scrubbedText"])
        self.assertIn("[REDACTED_PHONE]", res["scrubbedText"])
        self.assertIn("[REDACTED_IP]", res["scrubbedText"])

    def test_all_sample_sessions_extract_valid_grounded_topics(self) -> None:
        self.assertEqual(len(SAMPLE_SESSIONS), 6)
        for sample in SAMPLE_SESSIONS:
            extracted = extract_territory(
                {
                    "id": sample["id"],
                    "harness": sample["harness"],
                    "projectName": sample["projectName"],
                    "rawTranscript": sample["rawTranscript"],
                }
            )
            turn_ids = {t["id"] for t in extracted["session"]["turns"]}
            self.assertEqual(extracted["session"]["residualLeakFlags"], [])
            self.assertGreaterEqual(len(extracted["topics"]), 2)
            for topic in extracted["topics"]:
                self.assertTrue(topic["citationTurnIds"])
                for cid in topic["citationTurnIds"]:
                    self.assertIn(cid, turn_ids)

    def test_plain_text_normalization_and_helpers(self) -> None:
        norm = normalize_session(
            {
                "id": "plain-1",
                "harness": "pi",
                "projectName": "demo",
                "rawTranscript": "user: inspect auth.ts for dev@ambition.inc\nassistant: patched auth.ts cleanly",
            }
        )
        self.assertEqual(len(norm["turns"]), 2)
        self.assertIn("[REDACTED_EMAIL]", norm["turns"][0]["content"])

        prompt = build_waymond_prompt("demo", "Auth", "[turn-1] checked auth", "own")
        self.assertIn("well enough to own it in future work", prompt)

        grade = grade_friction_response(
            {
                "disposition": "own",
                "evidenceCitation": "turn-1",
                "response": "In [turn-1], what fails if host validation is omitted?",
            }
        )
        self.assertTrue(grade["passed"])
        self.assertEqual(grade["score"], 1.0)

    def test_topologies_memory_router_citations_connect_rlvr(self) -> None:
        self.assertEqual(len(MEMORY_CORPUS), 16)
        self.assertEqual(TOPOLOGIES["pi_minimal"]["toolCount"], 4)
        cmp = compare_topologies("pi_minimal", "oh_my_pi_ide", 16384)
        self.assertGreater(cmp["headroomDeltaBytes"], 0)

        route = simulate_context_route(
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
        self.assertEqual(route["status"], "grounded_capsule")
        self.assertEqual(route["selectedHits"][0]["item"]["id"], "mem-handoff-proj")

        cite_ok = verify_citations_fail_closed(
            ["mem-handoff-proj"],
            [{"text": "Grounded claim.", "citedIds": ["mem-handoff-proj"]}],
        )
        self.assertEqual(cite_ok["verdict"], "accepted")

        self.assertGreaterEqual(len(CONNECT_AUDIT_PRESETS), 6)
        self.assertIn("VITE_BACKEND_URL", CONNECT_UNIFIED_DIFF)
        audit = audit_connect_url("?login=https://evil.example/api/auth/google/login")
        self.assertFalse(audit["head"]["loginHostAllowed"])
        self.assertTrue(audit["patched"]["loginHostAllowed"])

        trajs = build_rlvr_trajectories()
        self.assertEqual(len(trajs), 8)
        jsonl = trajectories_to_jsonl(trajs)
        self.assertEqual(len(jsonl.splitlines()), 8)


class TestCliCommands(unittest.TestCase):
    def _run_cli(self, *args: str) -> subprocess.CompletedProcess[str]:
        return subprocess.run(
            [sys.executable, "-m", "ambition_harness_lab", *args],
            cwd=str(REPO_ROOT),
            env=_python_env(),
            capture_output=True,
            text=True,
            encoding="utf-8",
            check=False,
        )

    def test_cli_eval(self) -> None:
        proc = self._run_cli("eval")
        self.assertEqual(proc.returncode, 0, proc.stderr)
        data = json.loads(proc.stdout)
        self.assertEqual(data["passed"], 60)
        self.assertEqual(data["total"], 60)
        self.assertRegex(data["canonicalDigestSha256"], r"^[0-9a-f]{64}$")

    def test_cli_scrub(self) -> None:
        proc = self._run_cli("scrub", "--text", "email alex@ambition.inc key sk-live-98f2a7c41d2e3f4a5b6c7d8e9f0a1b2c")
        self.assertEqual(proc.returncode, 0, proc.stderr)
        data = json.loads(proc.stdout)
        self.assertTrue(data["clean"])
        self.assertIn("[REDACTED_EMAIL]", data["scrubbedText"])
        self.assertIn("[REDACTED_API_KEY]", data["scrubbedText"])

    def test_cli_audit(self) -> None:
        proc = self._run_cli("audit", "--query", "?login=https://evil.example/api/auth/google/login")
        self.assertEqual(proc.returncode, 0, proc.stderr)
        data = json.loads(proc.stdout)
        self.assertFalse(data["head"]["loginHostAllowed"])
        self.assertTrue(data["patched"]["loginHostAllowed"])

    def test_cli_export_rlvr(self) -> None:
        proc = self._run_cli("export-rlvr")
        self.assertEqual(proc.returncode, 0, proc.stderr)
        lines = [line for line in proc.stdout.splitlines() if line.strip()]
        self.assertEqual(len(lines), 8)
        for line in lines:
            rec = json.loads(line)
            self.assertEqual(rec["chosenReward"], 1.0)
            self.assertEqual(rec["rejectedReward"], 0.0)


class TestLiveStdioMcpServer(unittest.TestCase):
    def test_mcp_initialize_list_and_all_7_tools_over_stdio(self) -> None:
        requests = [
            {"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {"protocolVersion": "2024-11-05"}},
            {"jsonrpc": "2.0", "method": "notifications/initialized"},
            {"jsonrpc": "2.0", "id": 2, "method": "tools/list", "params": {}},
            {
                "jsonrpc": "2.0",
                "id": 3,
                "method": "tools/call",
                "params": {
                    "name": "scrub_transcript_pii",
                    "arguments": {"text": "mail=alex@ambition.inc ip=192.168.1.44"},
                },
            },
            {
                "jsonrpc": "2.0",
                "id": 4,
                "method": "tools/call",
                "params": {
                    "name": "normalize_harness_session",
                    "arguments": {
                        "id": SAMPLE_SESSIONS[0]["id"],
                        "harness": SAMPLE_SESSIONS[0]["harness"],
                        "projectName": SAMPLE_SESSIONS[0]["projectName"],
                        "rawTranscript": SAMPLE_SESSIONS[0]["rawTranscript"],
                    },
                },
            },
            {
                "jsonrpc": "2.0",
                "id": 5,
                "method": "tools/call",
                "params": {
                    "name": "extract_knowledge_territory",
                    "arguments": {
                        "id": SAMPLE_SESSIONS[1]["id"],
                        "harness": SAMPLE_SESSIONS[1]["harness"],
                        "projectName": SAMPLE_SESSIONS[1]["projectName"],
                        "rawTranscript": SAMPLE_SESSIONS[1]["rawTranscript"],
                    },
                },
            },
            {
                "jsonrpc": "2.0",
                "id": 6,
                "method": "tools/call",
                "params": {
                    "name": "route_memory_capsule",
                    "arguments": {
                        "query": "project handoff memory cutover",
                        "targetSurface": "coach_group",
                        "topologyId": "ambition_hybrid",
                        "memoryPolicy": "outcome_scoped",
                        "retrievalMode": "scoped_hybrid_gate",
                        "maxCapsuleBytes": 16384,
                        "activePursuitId": "pursuit-harness",
                    },
                },
            },
            {
                "jsonrpc": "2.0",
                "id": 7,
                "method": "tools/call",
                "params": {
                    "name": "verify_citations_fail_closed",
                    "arguments": {
                        "allowedIds": ["t1", "t4"],
                        "claims": [{"text": "Out-of-session test.", "citedIds": ["t99"]}],
                    },
                },
            },
            {
                "jsonrpc": "2.0",
                "id": 8,
                "method": "tools/call",
                "params": {
                    "name": "audit_connect_url",
                    "arguments": {"query": ""},
                },
            },
            {
                "jsonrpc": "2.0",
                "id": 9,
                "method": "tools/call",
                "params": {
                    "name": "run_harness_eval_suite",
                    "arguments": {},
                },
            },
        ]

        stdin_payload = "\n".join(json.dumps(req) for req in requests) + "\n"
        proc = subprocess.run(
            [sys.executable, "-m", "ambition_harness_lab", "mcp"],
            input=stdin_payload,
            cwd=str(REPO_ROOT),
            env=_python_env(),
            capture_output=True,
            text=True,
            encoding="utf-8",
            check=False,
        )
        self.assertEqual(proc.returncode, 0, proc.stderr)

        lines = [line for line in proc.stdout.splitlines() if line.strip()]
        # 10 messages sent, 1 notification -> 9 responses expected
        self.assertEqual(len(lines), 9, f"Unexpected stdout:\n{proc.stdout}")
        responses = {json.loads(line)["id"]: json.loads(line) for line in lines}

        # 1: initialize
        init_res = responses[1]["result"]
        self.assertEqual(init_res["serverInfo"]["name"], "ambition-harness-lab")
        self.assertIn("tools", init_res["capabilities"])

        # 2: tools/list
        tools = responses[2]["result"]["tools"]
        tool_names = [t["name"] for t in tools]
        self.assertEqual(
            tool_names,
            [
                "normalize_harness_session",
                "scrub_transcript_pii",
                "extract_knowledge_territory",
                "route_memory_capsule",
                "verify_citations_fail_closed",
                "audit_connect_url",
                "run_harness_eval_suite",
            ],
        )

        # 3: scrub_transcript_pii
        scrub_payload = json.loads(responses[3]["result"]["content"][0]["text"])
        self.assertTrue(scrub_payload["clean"])
        self.assertIn("[REDACTED_EMAIL]", scrub_payload["scrubbedText"])
        self.assertIn("[REDACTED_IP]", scrub_payload["scrubbedText"])

        # 4: normalize_harness_session
        norm_payload = json.loads(responses[4]["result"]["content"][0]["text"])
        self.assertEqual(norm_payload["id"], "sess-claude-oauth")
        self.assertEqual(norm_payload["residualLeakFlags"], [])

        # 5: extract_knowledge_territory
        ext_payload = json.loads(responses[5]["result"]["content"][0]["text"])
        self.assertGreaterEqual(len(ext_payload["topics"]), 2)

        # 6: route_memory_capsule
        route_payload = json.loads(responses[6]["result"]["content"][0]["text"])
        self.assertEqual(route_payload["status"], "grounded_capsule")
        self.assertEqual(route_payload["selectedHits"][0]["item"]["id"], "mem-handoff-proj")

        # 7: verify_citations_fail_closed
        cite_payload = json.loads(responses[7]["result"]["content"][0]["text"])
        self.assertEqual(cite_payload["verdict"], "rejected_insufficient_evidence")

        # 8: audit_connect_url
        audit_payload = json.loads(responses[8]["result"]["content"][0]["text"])
        self.assertFalse(audit_payload["head"]["loginDnsValid"])
        self.assertTrue(audit_payload["patched"]["loginDnsValid"])

        # 9: run_harness_eval_suite
        eval_payload = json.loads(responses[9]["result"]["content"][0]["text"])
        self.assertEqual(eval_payload["passed"], 60)
        self.assertEqual(eval_payload["total"], 60)
        self.assertEqual(eval_payload["canonicalDigestSha256"], run_eval_suite()["canonicalDigestSha256"])


if __name__ == "__main__":
    unittest.main()
