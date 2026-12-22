"""Entry point for `python -m ambition_harness_lab`."""

from __future__ import annotations

import sys

from .cli import main

if __name__ == "__main__":
    raise SystemExit(main())
