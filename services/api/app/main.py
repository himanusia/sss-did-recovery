"""Entrypoint: `python -m app.main` (or `uv run uvicorn app.main:app`)."""

from __future__ import annotations

import os
import secrets
from dataclasses import replace

import uvicorn

from .api import build_app
from .chain import Web3Registry
from .config import Settings
from .db import Database
from .guardians import GuardianService
from .sealing import parse_master_key


def create() -> object:
    settings = Settings()
    if not settings.contract_address:
        raise SystemExit("CONTRACT_ADDRESS is required (deploy with packages/contracts/scripts/deploy.ts)")
    if not settings.guardian_master_key:
        raise SystemExit("GUARDIAN_MASTER_KEY is required (32-byte hex; scripts/stack.sh generates one)")
    try:
        master_key = parse_master_key(settings.guardian_master_key)
    except ValueError as error:
        raise SystemExit(str(error)) from error
    if not settings.guardian_console_token:
        settings = replace(settings, guardian_console_token=secrets.token_urlsafe(24))
        print(f"[api] GUARDIAN_CONSOLE_TOKEN not set; generated for this run: {settings.guardian_console_token}")

    db = Database(settings.database_url)
    db.open()
    applied = db.migrate()
    if applied:
        print(f"[api] applied migrations: {', '.join(applied)}")

    adapter = Web3Registry(
        rpc_url=settings.rpc_url,
        contract_address=settings.contract_address,
        relayer_private_key=settings.relayer_private_key,
        deploy_block=settings.registry_deploy_block,
    )

    guardians = GuardianService(db, master_key, settings.guardian_count)
    sealed = guardians.seal_legacy_keys()
    if sealed:
        print(f"[api] sealed {sealed} legacy plaintext guardian keys at rest")
    guardians.seed()

    app = build_app(adapter, db, guardians, settings)
    app.state.db = db
    print(
        f"[api] chain {adapter.chain_id} | registry {adapter.registry_address} | "
        f"relayer {adapter.relayer_address} | recovery delay {adapter.recovery_delay}s "
        f"(window {adapter.recovery_window}s) | "
        f"guardians {settings.guardian_count}"
    )
    return app


app = create()

if __name__ == "__main__":
    uvicorn.run(
        "app.main:app",
        host=os.environ.get("HOST", "127.0.0.1"),
        port=Settings().port,
        log_level="info",
    )
