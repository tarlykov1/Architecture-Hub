"""Portfolio is explicitly assessed, not inferred or copied into canonical IS."""
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.main import app, Base, db_session
from app.cmdb_portfolio import PORTFOLIO_FIELDS

ADMIN = {"Authorization": "Bearer ci-admin-token-123456789012345678901234"}
VIEWER = {"Authorization": "Bearer ci-viewer-token-123456789012345678901234"}
ARCHITECT = {"Authorization": "Bearer portfolio-architect-fixture-12345678901234567890"}
TEMPLATE = "/api/cmdb/classes/application/portfolio-template"
REPORT = "/api/cmdb/portfolio"
CLASS = "/api/cmdb/classes/application"


@pytest.fixture
def client(tmp_path):
    # The class policy is global; isolate this test so parallel/other CMDB
    # acceptance cases cannot be invalidated by a template opt-in.
    engine = create_engine("sqlite:///" + str(tmp_path / "portfolio.db"),
                           connect_args={"check_same_thread": False})
    Base.metadata.create_all(engine)
    maker = sessionmaker(bind=engine)
    def override():
        with maker() as db:
            yield db
    old = app.dependency_overrides.get(db_session)
    keys = app.state.arch_hub_keys
    app.dependency_overrides[db_session] = override
    app.state.arch_hub_keys = {**(keys or {}), ARCHITECT["Authorization"][7:]: "architect"}
    try:
        with TestClient(app) as c:
            yield c
    finally:
        if old is None:
            app.dependency_overrides.pop(db_session, None)
        else:
            app.dependency_overrides[db_session] = old
        app.state.arch_hub_keys = keys
        engine.dispose()


def create(client, path, data):
    r = client.post(path, headers=ADMIN, json=data)
    assert r.status_code == 201, r.text
    return r.json()


def schema(client):
    return next(row for row in client.get("/api/cmdb/classes", headers=VIEWER).json()["classes"]
                if row["id"] == "application")


def change_class(client, **changes):
    old = schema(client)
    payload = {key: old[key] for key in ["label", "layer", "required", "fields", "enabled"]}
    return client.put(CLASS, headers=ADMIN, json={**payload,
        "expected_revision": old["revision"], "reason": "Synthetic schema review", **changes})


def install(client, **changes):
    return client.post(TEMPLATE, headers=ADMIN, json={
        "expected_revision": schema(client)["revision"],
        "reason": "Explicit portfolio assessment opt-in", **changes})


def metadata(revision=0, **changes):
    return {"expected_revision": revision, "lifecycle": "active", "owner": "Owner",
        "technical_owner": "Platform", "criticality": "critical",
        "reason": "Explicit architecture assessment", **changes}


def item(report, ci_id):
    return next(row for row in report["items"] if row["ci_id"] == ci_id)


def test_portfolio_optional_schema_audit_and_exact_assessment(client):
    name = "Synthetic portfolio " + str(uuid4())
    a = create(client, "/api/objects", {"name": name, "status": "active"})
    b = create(client, "/api/objects", {"name": name, "status": "retired"})
    component = create(client, "/api/infra", {"name": name, "system_id": a["id"], "kind": "vm"})
    category = create(client, "/api/business/categories", {"name": name})
    process = create(client, "/api/business/processes", {"name": name, "category_id": category["id"]})
    key, other = "system:" + a["id"], "system:" + b["id"]
    path = "/api/cmdb/records/" + key
    before = client.get(REPORT, headers=VIEWER).json()
    assert before["total"] == 2 and before["complete"] == before["verified"] == 0
    assert {row["ci_id"] for row in before["items"]} == {key, other}
    assert item(before, key)["lifecycle"] is None
    assert item(before, other)["lifecycle"] is None
    assert not {component["id"], process["id"]} & {row["ci_id"].split(":")[1] for row in before["items"]}
    assert before["schema"]["can_install"] is True

    # Existing custom schema and its values survive template installation.
    base = schema(client)
    custom = {"key": "existing_field", "label": "Existing field", "type": "text", "options": []}
    assert change_class(client, fields=[custom], required=base["required"] + ["existing_field"]).status_code == 200
    assert client.put(path, headers=ADMIN, json=metadata(custom_values={"existing_field": "keep"})).status_code == 200
    assert client.post(path + "/verify", headers=ADMIN, json={
        "expected_revision": 1, "evidence": "Actual synthetic owner review"}).status_code == 200
    assert item(client.get(REPORT, headers=VIEWER).json(), key)["verified"] is True
    payload = {"expected_revision": 1, "reason": "Explicit portfolio assessment opt-in"}
    assert client.post(TEMPLATE, headers=VIEWER, json=payload).status_code == 403
    assert client.post(TEMPLATE, headers=ARCHITECT, json=payload).status_code == 403
    old_open = app.state.arch_hub_open_access
    app.state.arch_hub_open_access = True
    try:
        assert client.post(TEMPLATE, json=payload).status_code == 403
    finally:
        app.state.arch_hub_open_access = old_open
    assert install(client, expected_revision=0).status_code == 409
    installed = install(client)
    assert installed.status_code == 200, installed.text
    result = installed.json()
    assert result["revision"] == 2
    assert result["fields"] == [custom, *PORTFOLIO_FIELDS]
    assert result["required"] == base["required"] + ["existing_field"]
    assert install(client).status_code == 422
    events = client.get("/api/cmdb/schema/history", headers=VIEWER).json()
    assert any(e["resource_id"] == "application" and e["reason"] == payload["reason"] for e in events)
    after = client.get(REPORT, headers=VIEWER).json()
    assert after["schema"]["can_install"] is False
    assert all(f["state"] == "ready" for f in after["schema"]["fields"])
    assert item(after, key)["verified"] is False  # class revision invalidates verification
    assert item(after, key)["revision"] == 2
    unchanged = client.get(path, headers=VIEWER).json()
    assert unchanged["custom_values"] == {"existing_field": "keep"}
    assert unchanged["evidence"] == "Actual synthetic owner review"
    assert item(after, key)["missing"] == [f["key"] for f in PORTFOLIO_FIELDS]

    values = {"existing_field": "keep", **{f["key"]: f["options"][1] for f in PORTFOLIO_FIELDS}}
    assert client.put(path, headers=ADMIN, json=metadata(2, custom_values={
        **values, "portfolio_technical_fit": "Invalid fabricated choice"})).status_code == 422
    saved = client.put(path, headers=ADMIN, json=metadata(2, custom_values=values))
    assert saved.status_code == 200, saved.text
    declared = client.get(REPORT, headers=VIEWER).json()
    assert declared["complete"] == 1 and declared["verified"] == 0
    row = item(declared, key)
    assert row["complete"] and not row["verified"]
    assert row["portfolio_technical_fit"] == "Частично соответствует"
    assert row["portfolio_redundancy"] == "Возможное дублирование"
    assert row["criticality"] == "critical"
    assert item(declared, other)["missing"] == ["lifecycle", "criticality", *[f["key"] for f in PORTFOLIO_FIELDS]]
    assert client.post(path + "/verify", headers=ADMIN, json={
        "expected_revision": 3, "evidence": "Compared with synthetic owners"}).status_code == 200
    verified = client.get(REPORT, headers=VIEWER).json()
    assert verified["complete"] == verified["verified"] == 1
    assert item(verified, key)["revision"] == 4
    assert item(verified, key)["verified_at"]
    # Read-only portfolio cannot leak free text or alter the canonical passport.
    assert "evidence" not in item(verified, key) and "notes" not in item(verified, key)
    canonical = next(row for row in client.get("/api/objects", headers=VIEWER).json() if row["id"] == a["id"])
    assert canonical == a
    assert client.get(path, headers=VIEWER).json()["custom_values"] == values

    # Replacing a configured choice's semantics later must not reinterpret a
    # stored value even if the labels happen to include it.
    conflicting = {**PORTFOLIO_FIELDS[0], "label": "Different meaning"}
    assert change_class(client, fields=[custom, conflicting, *PORTFOLIO_FIELDS[1:]]).status_code == 200
    revised = client.get(REPORT, headers=VIEWER).json()
    assert revised["schema"]["fields"][0]["state"] == "conflict"
    assert item(revised, key)["portfolio_technical_fit"] is None
    assert not item(revised, key)["complete"] and not item(revised, key)["verified"]
    assert client.get(path, headers=VIEWER).json()["custom_values"] == values
    assert install(client).status_code == 422


def test_portfolio_template_refuses_existing_conflicts_disabled_and_capacity(client):
    conflict = {**PORTFOLIO_FIELDS[0], "type": "text", "options": []}
    assert change_class(client, fields=[conflict]).status_code == 200
    before = schema(client)
    assert install(client).status_code == 422
    assert schema(client) == before
    assert change_class(client, fields=[], enabled=False).status_code == 200
    before = schema(client)
    assert install(client).status_code == 422
    assert schema(client) == before
    fields = [{"key": f"field_{i}", "label": f"Field {i}", "type": "text", "options": []} for i in range(28)]
    assert change_class(client, fields=fields, enabled=True).status_code == 200
    before = schema(client)
    assert install(client).status_code == 422
    assert schema(client) == before
    # Partial **compatible** schema: append only missing fields, no duplicates.
    assert change_class(client, fields=[PORTFOLIO_FIELDS[0]]).status_code == 200
    assert install(client).status_code == 200
    assert schema(client)["fields"] == list(PORTFOLIO_FIELDS)
