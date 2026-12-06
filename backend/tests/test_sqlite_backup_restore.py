"""Recover a synthetic SQLite backup into a different application database."""
from contextlib import closing
from pathlib import Path
from shutil import copyfile
import sqlite3

from alembic import command
from alembic.config import Config
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app import main as api
from scripts.backup_db import backup
from scripts.check_test_schema import EXPECTED_REVISION, check

ADMIN = "ci-admin-token-123456789012345678901234"


def test_backup_restores_committed_wal_and_can_write_to_isolated_copy(tmp_path, monkeypatch):
    source = tmp_path / "QA-WORK-source.sqlite"
    restored = tmp_path / "QA-WORK-restored.sqlite"
    backend = Path(__file__).resolve().parents[1]
    config = Config(str(backend / "alembic.ini"))
    config.set_main_option("script_location", str(backend / "alembic"))
    monkeypatch.setenv("DATABASE_URL", "sqlite:///" + str(source))
    monkeypatch.setenv("ARCH_HUB_ACCESS_KEYS", '{"%s":"admin"}' % ADMIN)
    command.upgrade(config, "head")

    def isolated_client(path):
        engine = create_engine(
            "sqlite:///" + str(path), connect_args={"check_same_thread": False}
        )
        monkeypatch.setattr(api, "engine", engine)
        monkeypatch.setattr(api, "SessionLocal", sessionmaker(bind=engine))
        return engine, TestClient(api.app, headers={"Authorization": "Bearer " + ADMIN})

    def create(client, path, payload):
        result = client.post("/api/" + path, json=payload)
        assert result.status_code == 201, result.text
        return result.json()

    with closing(sqlite3.connect(source)) as writer:
        assert writer.execute("PRAGMA journal_mode=WAL").fetchone()[0] == "wal"
        # Retain WAL pages so the recovery proves the SQLite backup API
        # captured committed WAL data rather than copying the main file.
        writer.execute("BEGIN")
        writer.execute("SELECT version_num FROM alembic_version").fetchone()
        engine, app = isolated_client(source)
        try:
            with app as client:
                system = create(client, "objects", {"kind": "system", "name": "QA-WORK-Система"})
                origin = create(client, "infra", {"kind": "vm", "system_id": system["id"], "name": "QA-WORK-А"})
                target = create(client, "infra", {"kind": "vm", "system_id": system["id"], "name": "QA-WORK-Б"})
                flow = create(client, "flows", {"source_id": origin["id"], "target_id": target["id"], "name": "QA-WORK-Поток"})
                graph = {"name": "QA-WORK-Сценарий до копии", "steps": [{"flow_id": flow["id"]}]}
                existing = create(client, "flow-scenarios", graph)
                assert source.with_name(source.name + "-wal").stat().st_size > 0
                snapshot = backup(source, tmp_path / "snapshots")
                assert snapshot is not None
                later = create(client, "flow-scenarios", {**graph, "name": "QA-WORK-Сценарий после копии"})
        finally:
            engine.dispose()

    snapshot_bytes = snapshot.read_bytes()
    copyfile(snapshot, restored)
    report, status = check(restored)
    assert status == 0, report
    with closing(sqlite3.connect(f"{restored.as_uri()}?mode=ro", uri=True)) as db:
        assert db.execute("SELECT version_num FROM alembic_version").fetchone()[0] == EXPECTED_REVISION
        assert db.execute("PRAGMA foreign_key_check").fetchall() == []
    engine, app = isolated_client(restored)
    try:
        with app as client:
            response = client.get("/api/flow-scenarios/" + existing["id"])
            assert response.status_code == 200
            assert response.json() == existing
            assert client.get("/api/flow-scenarios/" + later["id"]).status_code == 404
            new = create(client, "flow-scenarios", {**graph, "name": "QA-WORK-Новый на восстановленной БД"})
            assert client.get("/api/flow-scenarios/" + new["id"]).json() == new
    finally:
        engine.dispose()

    assert snapshot.read_bytes() == snapshot_bytes
    with closing(sqlite3.connect(f"{source.as_uri()}?mode=ro", uri=True)) as original:
        names = {row[0] for row in original.execute("SELECT name FROM flow_scenarios")}
    assert names == {existing["name"], later["name"]}
