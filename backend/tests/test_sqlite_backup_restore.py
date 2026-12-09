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
from scripts.dry_run_test_migrations import dry_run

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

def test_migrates_exact_restore_copy_before_api_can_bootstrap_and_write(tmp_path, monkeypatch):
    backend = Path(__file__).resolve().parents[1]
    config = Config(str(backend / "alembic.ini"))
    config.set_main_option("script_location", str(backend / "alembic"))
    source = tmp_path / "QA-WORK-pre-scenario.sqlite"
    qa = tmp_path / "QA-WORK-upgrade-and-api.sqlite"
    old_revision = "0018_technical_decisions"
    system_id = "12345678123456781234567812345678"
    monkeypatch.setenv("DATABASE_URL", "sqlite:///" + str(source))
    command.upgrade(config, old_revision)
    with closing(sqlite3.connect(source)) as db, db:
        # The older baseline uses current ORM metadata; remove tables which
        # migration 0019 would not have added yet on a real old schema.
        db.execute("DROP TABLE IF EXISTS flow_scenario_steps")
        db.execute("DROP TABLE IF EXISTS flow_scenarios")
        db.execute(
            "INSERT INTO objects (id,kind,name,description,status,attributes) "
            "VALUES (?,'system','QA-WORK-Система из снимка','','active','{}')",
            (system_id,),
        )

    snapshot = backup(source, tmp_path / "snapshots")
    assert snapshot is not None
    copyfile(snapshot, qa)
    archived_bytes = snapshot.read_bytes()
    source_bytes = source.read_bytes()
    read_only_url = qa.as_uri() + "?mode=ro"

    def startup_schema():
        with closing(sqlite3.connect(read_only_url, uri=True)) as db:
            revision = db.execute("SELECT version_num FROM alembic_version").fetchone()[0]
            schema = db.execute(
                "SELECT type,name,tbl_name,sql FROM sqlite_master ORDER BY type,name"
            ).fetchall()
            return revision, schema

    report, code = check(qa)
    assert code == 2 and report["actual_revision"] == old_revision
    assert {"flow_scenarios", "flow_scenario_steps"}.issubset(report["missing_tables"])
    rehearsal, code = dry_run(qa)
    assert code == 0 and rehearsal["copy_revision"] == EXPECTED_REVISION, rehearsal
    assert qa.read_bytes() == archived_bytes
    assert startup_schema()[0] == old_revision

    # Upgrade the exact path that the isolated API will open, not the
    # private temporary clone that the dry-run has already deleted.
    qa_url = "sqlite:///" + str(qa)
    monkeypatch.setenv("DATABASE_URL", qa_url)
    command.upgrade(config, "head")
    preflight, code = check(qa)
    assert code == 0, preflight
    before_start = startup_schema()
    assert before_start[0] == EXPECTED_REVISION

    engine = create_engine(qa_url, connect_args={"check_same_thread": False})
    monkeypatch.setattr(api, "engine", engine)
    monkeypatch.setattr(api, "SessionLocal", sessionmaker(bind=engine))
    try:
        with TestClient(api.app, headers={"Authorization": "Bearer " + ADMIN}) as client:
            assert startup_schema() == before_start
            assert check(qa) == (preflight, 0)
            objects = client.get("/api/objects")
            assert objects.status_code == 200
            [system] = objects.json()
            assert system["id"].replace("-", "") == system_id
            assert system["name"] == "QA-WORK-Система из снимка"

            def create(path, payload):
                response = client.post("/api/" + path, json=payload)
                assert response.status_code == 201, response.text
                return response.json()["id"]

            nodes = [create("infra", {"kind": "vm", "system_id": system["id"], "name": label})
                     for label in ("QA-WORK-Отправитель", "QA-WORK-Получатель")]
            flow = create("flows", {"source_id": nodes[0], "target_id": nodes[1], "name": "QA-WORK-Поток"})
            scenario = create("flow-scenarios", {"name": "QA-WORK-Запись на мигрированной копии",
                                                  "steps": [{"flow_id": flow}]})
            readback = client.get("/api/flow-scenarios/" + scenario)
            assert readback.status_code == 200
            assert readback.json()["steps"][0]["flow_id"] == flow
    finally:
        engine.dispose()

    assert startup_schema() == before_start
    assert check(qa) == (preflight, 0)
    with closing(sqlite3.connect(read_only_url, uri=True)) as db:
        assert db.execute("SELECT COUNT(*) FROM flow_scenarios").fetchone()[0] == 1
    assert source.read_bytes() == source_bytes
    assert snapshot.read_bytes() == archived_bytes
