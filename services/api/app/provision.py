"""Provision guardian credentials: `python -m app.provision`.

Creates missing guardians and mints a token for every guardian whose key is not
yet sealed under its own token. Prints {guardian_id: token} as JSON once; the
database keeps only keys sealed under those tokens, so store the output safely
(scripts/stack.sh writes it to .guardian-tokens, mode 600) and hand each token
to its guardian.
"""

from __future__ import annotations

import json
import sys

from .config import Settings
from .db import Database
from .guardians import GuardianService
from .sealing import parse_master_key


def main() -> int:
    settings = Settings()
    if not settings.guardian_master_key:
        print("GUARDIAN_MASTER_KEY is required", file=sys.stderr)
        return 2
    db = Database(settings.database_url, min_size=1, max_size=2)
    db.open()
    try:
        db.migrate()
        service = GuardianService(db, parse_master_key(settings.guardian_master_key), settings.guardian_count)
        service.seal_legacy_keys()
        print(json.dumps(service.provision(), indent=2))
    finally:
        db.close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
