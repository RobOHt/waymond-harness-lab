"""Cross-language parity verifier: TypeScript vs zero-dependency Python mirror."""

from __future__ import annotations

import json
import shutil
import subprocess
import sys
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[1]
PYTHON_SRC = REPO_ROOT / "python"
if str(PYTHON_SRC) not in sys.path:
    sys.path.insert(0, str(PYTHON_SRC))

from ambition_harness_lab.engine import run_eval_suite  # noqa: E402


def run_ts_eval() -> dict:
    npx_bin = shutil.which("npx") or shutil.which("npx.cmd") or "npx"
    proc = subprocess.run(
        [npx_bin, "tsx", "scripts/run_ts_eval.ts"],
        cwd=str(REPO_ROOT),
        capture_output=True,
        text=True,
        encoding="utf-8",
        check=False,
    )
    if proc.returncode != 0:
        raise RuntimeError(
            f"TypeScript eval failed (exit {proc.returncode}):\nSTDOUT:\n{proc.stdout}\nSTDERR:\n{proc.stderr}"
        )
    return json.loads(proc.stdout)


def verify_parity() -> dict:
    ts_summary = run_ts_eval()
    py_summary = run_eval_suite()

    if ts_summary["total"] != 60 or ts_summary["passed"] != 60 or ts_summary["failed"] != 0:
        raise AssertionError(
            f"TypeScript eval did not achieve 60/60: {ts_summary['passed']}/{ts_summary['total']}"
        )

    if py_summary["total"] != 60 or py_summary["passed"] != 60 or py_summary["failed"] != 0:
        raise AssertionError(
            f"Python eval did not achieve 60/60: {py_summary['passed']}/{py_summary['total']}"
        )

    mismatches: list[str] = []
    for ts_res, py_res in zip(ts_summary["results"], py_summary["results"]):
        if (
            ts_res["id"] != py_res["id"]
            or ts_res["passed"] != py_res["passed"]
            or ts_res["actualSummary"] != py_res["actualSummary"]
        ):
            mismatches.append(
                f"{ts_res['id']}: TS=({ts_res['passed']}, {ts_res['actualSummary']!r}) != "
                f"PY=({py_res['passed']}, {py_res['actualSummary']!r})"
            )

    if mismatches:
        raise AssertionError("Per-case parity mismatches:\n" + "\n".join(mismatches))

    ts_digest = ts_summary["canonicalDigestSha256"]
    py_digest = py_summary["canonicalDigestSha256"]
    if ts_digest != py_digest:
        raise AssertionError(f"SHA-256 parity mismatch!\n  TS: {ts_digest}\n  PY: {py_digest}")

    return {
        "tsPassed": ts_summary["passed"],
        "pyPassed": py_summary["passed"],
        "total": ts_summary["total"],
        "canonicalDigestSha256": ts_digest,
        "bySuite": py_summary["bySuite"],
    }


def main() -> int:
    report = verify_parity()
    print(f"TypeScript eval suite: {report['tsPassed']}/{report['total']} passed")
    print(f"Python eval suite:     {report['pyPassed']}/{report['total']} passed")
    print(f"Parity SHA-256 digest: {report['canonicalDigestSha256']}")
    print("Byte-for-byte TypeScript <-> Python parity VERIFIED.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
