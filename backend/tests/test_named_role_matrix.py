"""AH-ACC-012: independent expected grants through named sessions and real routes."""
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient

from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app import main
from app.main import app
from test_existing_decision_changes import ADMIN, created, infrastructure
from test_password_auth import configured

ROLES = [
    ("admin",          "write", "write", "write", "write", "write"),
    ("architect",      "write", "write", "read",  "write", "write"),
    ("engineer",       "read",  "write", "write", None,    "read"),
    ("security",       "read",  "read",  "write", None,    "read"),
    ("business_owner", "read",  None,    None,    "write", None),
    ("viewer",         "read",  None,    None,    "read",  None),
]


@pytest.fixture
def isolated_role_database(monkeypatch, tmp_path):
    # A named admin must not survive into the suite that verifies the last admin.
    engine = create_engine("sqlite:///" + str(tmp_path / "role-matrix.sqlite3"),
                           connect_args={"check_same_thread": False})
    monkeypatch.setattr(main, "engine", engine)
    monkeypatch.setattr(main, "SessionLocal", sessionmaker(bind=engine))
    try:
        yield
    finally:
        engine.dispose()


@pytest.mark.parametrize("role,systems,infra,networks,business,flows", ROLES)
def test_named_role_read_write_matrix(monkeypatch, isolated_role_database, role, systems, infra, networks, business, flows):
    with TestClient(app) as client, TestClient(app, headers=ADMIN) as admin:
        configured(monkeypatch)
        # Separate account setup from every request issued as the named user.
        username = "qa-" + role + "-" + uuid4().hex[:8]
        password = "Local-QA-only!" + uuid4().hex
        account = created(admin, "/api/auth/users", {
            "username": username, "password": password, "role": role,
        })
        signed_in = client.post("/api/auth/login", json={"username": username, "password": password})
        assert signed_in.status_code == 200 and signed_in.headers["cache-control"] == "no-store"
        headers = {"Authorization": "Bearer " + signed_in.json()["access_token"]}
        profile = client.get("/api/auth/me", headers=headers).json()
        assert (profile["id"], profile["role"], profile["auth_kind"]) == (account["id"], role, "named_user")

        system, _, source, target, _, _ = infrastructure(admin)
        category = created(admin, "/api/business/categories", {"name": "QA-WORK-" + uuid4().hex})
        label = "QA-WORK-" + uuid4().hex
        requests = [
            ("systems", systems, "/api/objects", {"kind": "system", "name": label}),
            ("infrastructure", infra, "/api/infra", {"system_id": system["id"], "name": label, "kind": "vm"}),
            ("networks", networks, "/api/networks", {"name": label, "kind": "vlan"}),
            ("business", business, "/api/business/processes", {"name": label, "category_id": category["id"]}),
            ("flows", flows, "/api/flows", {"name": label, "source_id": source["id"], "target_id": target["id"]}),
        ]
        for permission, grant, path, body in requests:
            assert profile["permissions"].get(permission) == grant
            assert client.get(path).status_code == 401
            read = client.get(path, headers=headers)
            assert read.status_code == (200 if grant else 403), path
            before = len(admin.get(path).json())
            write = client.post(path, headers=headers, json=body)
            assert write.status_code == (201 if grant == "write" else 403), path
            assert len(admin.get(path).json()) == before + int(grant == "write"), path
