"""Command-line interface for ambition_harness_lab."""

from __future__ import annotations

import argparse
import json
import sys
from typing import Sequence

from .engine import (
    DEFAULT_BACKEND_CONFIG_URL,
    audit_connect_url,
    build_rlvr_trajectories,
    run_eval_suite,
    scrub_transcript_pii,
    trajectories_to_jsonl,
)
from .mcp_server import serve_stdio


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="python -m ambition_harness_lab",
        description="Waymond Harness Lab CLI, deterministic eval runner, and stdio MCP server.",
    )
    sub = parser.add_subparsers(dest="command", required=True)

    sub.add_parser("eval", help="Run the 60-case deterministic eval suite and print JSON summary.")

    scrub_parser = sub.add_parser("scrub", help="Scrub PII and secrets from input text.")
    scrub_parser.add_argument("--text", required=True, help="Raw transcript or text to scrub.")

    audit_parser = sub.add_parser("audit", help="Audit an Ambition connect.html query string.")
    audit_parser.add_argument("--query", required=True, help="Query string (e.g. '?login=...').")
    audit_parser.add_argument(
        "--backend-url",
        default=DEFAULT_BACKEND_CONFIG_URL,
        help="Runtime __AMBITION_CONFIG__.VITE_BACKEND_URL value.",
    )

    sub.add_parser("export-rlvr", help="Export verified DPO/RLVR preference trajectories as JSONL.")
    sub.add_parser("mcp", help="Run newline-delimited JSON-RPC 2.0 stdio MCP server.")
    return parser


def main(argv: Sequence[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)

    if args.command == "eval":
        summary = run_eval_suite()
        sys.stdout.write(json.dumps(summary, indent=2, ensure_ascii=False) + "\n")
        return 0 if summary["failed"] == 0 else 1

    if args.command == "scrub":
        result = scrub_transcript_pii(args.text)
        sys.stdout.write(json.dumps(result, indent=2, ensure_ascii=False) + "\n")
        return 0 if result["clean"] else 1

    if args.command == "audit":
        result = audit_connect_url(args.query, args.backend_url)
        sys.stdout.write(json.dumps(result, indent=2, ensure_ascii=False) + "\n")
        return 0

    if args.command == "export-rlvr":
        records = build_rlvr_trajectories()
        sys.stdout.write(trajectories_to_jsonl(records) + "\n")
        return 0

    if args.command == "mcp":
        return serve_stdio()

    parser.print_help()
    return 2
