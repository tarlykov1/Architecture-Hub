"""A proposed business link belongs to the decision, not to the live registry."""
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient

from app.access import ROLE_ACCESS
from app.main import app
from app.password_auth import PasswordAuthConfig, make_password_hash
from test_existing_decision_changes import ADMIN, business_link_scope, created, put


def fixture(client):
    decision, linked_process, existing, remote = business_link_scope(client)
    process = created(client, "/api/business/processes", {
        "name": "QA candidate " + uuid4().hex,
        "category_id": linked_process["category_id"],
    })
    created(client, "/api/business/system-links", {
        "process_id": process["id"], "system_id": remote["system_id"], "role": "Remote role",
    })
    proposal = {"kind": "new_business_link", "id": process["id"], "action": "create",
                "fields": {"role": " Ведущая ИС "}}
    return decision, process, existing, remote, proposal


def decision_path(decision):
    return "/api/technical-decisions/" + decision["id"]


def registry(client):
    response = client.get("/api/business/system-links")
    assert response.status_code == 200
    return sorted(response.json(), key=lambda row: row["id"])


def identities(client, monkeypatch):
    monkeypatch.setitem(app.state._state, "arch_hub_password_auth",
                        PasswordAuthConfig(make_password_hash("local-qa-fixture-only"), b"x" * 48))
    result = {}
    for role in ("business_owner", "architect"):
        username = role + uuid4().hex[:12]
        password = "Local-QA-only!" + uuid4().hex
        created(client, "/api/auth/users", {
            "username": username, "password": password, "role": role, "display_name": "QA",
        })
        login = client.post("/api/auth/login", json={"username": username, "password": password})
        assert login.status_code == 200, login.text
        result[role] = {"Authorization": "Bearer " + login.json()["access_token"]}
    return result


def advance(client, endpoint, decision, actor=None, **extra):
    return client.post(decision_path(decision) + "/" + endpoint, headers=actor,
                       json={"expected_revision": decision["revision"], **extra})


def test_project_link_survives_reload_and_document_publication_only(monkeypatch):
    with TestClient(app, headers=ADMIN) as client:
        decision, process, linked, _, proposal = fixture(client)
        access = identities(client, monkeypatch)
        uri = decision_path(decision)
        candidates = client.get(uri).json()["eligible_business_processes"]
        assert {"id": process["id"], "name": process["name"]} in candidates
        assert linked["process_id"] not in {x["id"] for x in candidates}
        before = registry(client)
        staged = put(client, decision, [{**proposal, "before": {"name": "wrong"},
                                        "after": {"system_id": str(uuid4())}}],
                     required_services=["business_owner"])
        assert staged.status_code == 200, staged.text
        saved = staged.json()
        diff = saved["existing_changes"][0]
        assert diff["before"] == {}
        assert diff["after"] == {"name": process["name"], "process_id": process["id"],
                                 "system_id": decision["system_id"], "role": "Ведущая ИС"}
        assert diff["impacts"] == ["БП: " + process["name"]]
        assert client.get(uri).json()["existing_changes"] == [diff]
        assert registry(client) == before
        submitted = advance(client, "submit", saved)
        assert submitted.status_code == 200, submitted.text
        review = advance(client, "review", submitted.json(), access["business_owner"], verdict="approved")
        assert review.status_code == 200, review.text
        published = advance(client, "publish", review.json(), access["architect"])
        assert published.status_code == 200, published.text
        assert published.json()["status"] == "published"
        assert client.get(uri).json()["existing_changes"] == [diff]
        assert registry(client) == before


def test_project_link_requires_real_process_pair_and_role():
    with TestClient(app, headers=ADMIN) as client:
        decision, _, linked, _, proposal = fixture(client)
        before = registry(client)
        for changes in (
            [{**proposal, "id": str(uuid4())}],
            [{**proposal, "fields": {}}],
            [{**proposal, "fields": {"role": " "}}],
            [{**proposal, "fields": {"role": "first\nsecond"}}],
            [{**proposal, "fields": {"role": "role", "system_id": str(uuid4())}}],
            [{**proposal, "action": "update"}],
            [{**proposal, "kind": "business_link"}],
            [proposal, proposal],
        ):
            rejected = put(client, decision, changes)
            assert rejected.status_code == 422, rejected.text
        existing = put(client, decision, [{**proposal, "id": linked["process_id"]}])
        assert existing.status_code == 409, existing.text
        actual = client.get(decision_path(decision)).json()
        assert actual["revision"] == decision["revision"]
        assert actual["existing_changes"] == []
        assert registry(client) == before


@pytest.mark.parametrize("when", ["before_submit", "before_review", "before_publish"])
def test_new_registry_link_invalidates_proposal_without_overwrite(monkeypatch, when):
    with TestClient(app, headers=ADMIN) as client:
        decision, process, _, _, proposal = fixture(client)
        access = identities(client, monkeypatch)
        response = put(client, decision, [proposal], required_services=["business_owner"])
        assert response.status_code == 200, response.text
        saved = response.json()
        current = saved
        if when != "before_submit":
            response = advance(client, "submit", saved)
            assert response.status_code == 200, response.text
            current = response.json()
        if when == "before_publish":
            response = advance(client, "review", current, access["business_owner"], verdict="approved")
            assert response.status_code == 200, response.text
            current = response.json()
        row = created(client, "/api/business/system-links", {
            "process_id": process["id"], "system_id": decision["system_id"], "role": "Actual role",
        })
        if when == "before_submit":
            assert put(client, saved, [proposal]).status_code == 409
            rejected = advance(client, "submit", current)
        elif when == "before_review":
            rejected = advance(client, "review", current, access["business_owner"], verdict="approved")
        else:
            rejected = advance(client, "publish", current, access["architect"])
        assert rejected.status_code == 409, rejected.text
        actual = client.get(decision_path(decision)).json()
        assert actual["status"] == current["status"]
        assert actual["revision"] == current["revision"]
        assert actual["existing_changes"] == saved["existing_changes"]
        assert [x for x in registry(client) if x["process_id"] == process["id"]
                and x["system_id"] == decision["system_id"]] == [row]


def test_roles_without_business_cannot_read_or_replace_proposed_link(monkeypatch):
    with TestClient(app, headers=ADMIN) as client:
        decision, process, _, _, proposal = fixture(client)
        saved = put(client, decision, [proposal]).json()
        uri = decision_path(decision)
        editor = "qa-no-business-grant-for-architect"
        observer = "qa-engineer-without-business-grant"
        monkeypatch.setitem(app.state.arch_hub_keys, editor, "architect")
        monkeypatch.setitem(app.state.arch_hub_keys, observer, "engineer")
        monkeypatch.setitem(ROLE_ACCESS, "architect", {
            k: v for k, v in ROLE_ACCESS["architect"].items() if k != "business"
        })
        for token in (editor, observer):
            headers = {"Authorization": "Bearer " + token}
            for path in (uri, "/api/technical-decisions"):
                response = client.get(path, headers=headers)
                assert response.status_code == 200
                value = response.json()
                if isinstance(value, list):
                    value = next(x for x in value if x["id"] == decision["id"])
                assert value["existing_changes_count"] == 0
                assert not value.get("existing_changes")
                assert "eligible_business_processes" not in value
                assert process["name"] not in response.text and process["id"] not in response.text
        for changes in ([], [proposal]):
            response = client.put(uri, headers={"Authorization": "Bearer " + editor}, json={
                "title": saved["title"], "expected_revision": saved["revision"], "existing_changes": changes,
            })
            assert response.status_code == 403, response.text
        assert client.get(uri).json()["existing_changes"] == saved["existing_changes"]
