"""Existing registry snapshots in proposals must not bypass layer grants."""
from uuid import uuid4

from fastapi.testclient import TestClient

from app.main import app
from app.access import ROLE_ACCESS
from test_existing_decision_changes import ADMIN, created, network_scope, put


def test_staged_registry_snapshots_and_comments_respect_grants(monkeypatch):
    with TestClient(app, headers=ADMIN) as client:
        decision, nic, segments = network_scope(client)
        category = created(client, "/api/business/categories", {"name": "QA " + uuid4().hex})
        process = created(client, "/api/business/processes", {
            "category_id": category["id"], "name": "QA process " + uuid4().hex})
        link = created(client, "/api/business/system-links", {
            "system_id": decision["system_id"], "process_id": process["id"], "role": "supporting"})
        flow = next(f for f in client.get("/api/flows").json() if f["source_id"] == nic["item_id"])
        changes = [
            {"kind": "system", "id": decision["system_id"], "action": "update", "fields": {"description": "Planned IS"}},
            {"kind": "vm", "id": nic["item_id"], "action": "update", "fields": {"description": "Private VM plan"}},
            {"kind": "flow", "id": flow["id"], "action": "update", "fields": {"data_description": "Private exchange plan"}},
            {"kind": "segment", "id": segments["vlan"]["id"], "action": "update", "fields": {"description": "Private network plan"}},
            {"kind": "business_link", "id": link["id"], "action": "update", "fields": {"role": "Private business plan"}},
        ]
        saved = put(client, decision, changes).json()
        assert len(saved["existing_changes"]) == len(changes), saved
        uri = "/api/technical-decisions/" + decision["id"]
        for change in changes:
            response = client.post(uri + "/comments", json={
                "anchor_kind": change["kind"], "anchor_id": change["id"], "body": "QA anchor " + change["id"]})
            assert response.status_code == 201, response.text
        for role, expected in (
            ("engineer", {"system", "vm", "flow", "segment"}),
            ("business_owner", {"system", "business_link"}),
            ("viewer", {"system", "business_link"}),
        ):
            token = "local-qa-scope-" + uuid4().hex
            monkeypatch.setitem(app.state.arch_hub_keys, token, role)
            headers = {"Authorization": "Bearer " + token}
            row = client.get(uri, headers=headers)
            assert row.status_code == 200
            assert {c["kind"] for c in row.json()["existing_changes"]} == expected
            assert row.json()["existing_changes_count"] == len(expected)
            assert row.json()["registry_scope_limited"] is True
            listing = client.get("/api/technical-decisions", headers=headers)
            assert listing.status_code == 200
            assert next(item for item in listing.json() if item["id"] == decision["id"])["existing_changes_count"] == len(expected)
            assert {c["anchor_kind"] for c in row.json()["comments"]} == expected
            for change in changes:
                if change["kind"] not in expected:
                    assert change["id"] not in row.text
            if role == "engineer":
                assert process["name"] not in row.text
                assert client.post(uri + "/comments", headers=headers, json={
                    "anchor_kind": "business_link", "anchor_id": link["id"], "body": "Denied"}).status_code == 403
        # Simulate lost grants on an architect who may still edit the document.
        token = "local-qa-restricted-editor-" + uuid4().hex
        monkeypatch.setitem(app.state.arch_hub_keys, token, "architect")
        monkeypatch.setitem(ROLE_ACCESS, "architect", {"systems": "read", "decisions": "write"})
        headers = {"Authorization": "Bearer " + token}
        body = {"title": saved["title"], "expected_revision": saved["revision"]}
        for incoming in ([], changes[:1], changes):
            rejected = client.put(uri, headers=headers, json={**body, "existing_changes": incoming})
            assert rejected.status_code == 403, rejected.text
            assert client.get(uri).json()["existing_changes"] == saved["existing_changes"]


def test_named_review_route_rejects_self_and_stale_votes_and_preserves_registry(monkeypatch):
    from app.password_auth import PasswordAuthConfig, make_password_hash
    monkeypatch.setitem(app.state._state, "arch_hub_password_auth",
                        PasswordAuthConfig(make_password_hash("local-qa-fixture-only"), b"x" * 48))
    with TestClient(app, headers=ADMIN) as client:
        decision, nic, segments = network_scope(client)
        users = {}
        for role in ("architect", "engineer", "security", "business_owner", "viewer"):
            username = role + uuid4().hex[:12]
            password = "Local-QA-only!" + uuid4().hex
            account = created(client, "/api/auth/users", {
                "username": username, "password": password, "role": role, "display_name": username})
            login = client.post("/api/auth/login", json={"username": username, "password": password})
            assert login.status_code == 200
            users[role] = (account["id"], {"Authorization": "Bearer " + login.json()["access_token"]})
        author = users["architect"][1]
        created_decision = client.post("/api/technical-decisions", headers=author,
                                      json={"title": "QA named route", "system_id": decision["system_id"]})
        assert created_decision.status_code == 201
        row = created_decision.json()
        uri = "/api/technical-decisions/" + row["id"]
        live_before = client.get("/api/infra")
        assert live_before.status_code == 200
        baseline = sorted(live_before.json(), key=lambda item: item["id"])
        assert any(item["id"] == nic["item_id"] for item in baseline)
        role_route = ["architect", "engineer", "security", "business_owner"]
        proposal = {"id": str(uuid4()), "system_id": row["system_id"], "kind": "vm",
                    "name": "QA new VM", "x": 10, "y": 20}
        def edit(value, route):
            result = client.put(uri, headers=author, json={
                "expected_revision": value["revision"], "title": value["title"],
                "proposed_vms": [proposal], "required_services": route})
            assert result.status_code == 200, result.text
            return result.json()
        def step(value, endpoint, role, **extra):
            return client.post(uri + "/" + endpoint, headers=users[role][1],
                               json={"expected_revision": value["revision"], **extra})
        row = edit(row, role_route)
        submitted = step(row, "submit", "architect")
        assert submitted.status_code == 200
        row = submitted.json()
        assert step(row, "review", "architect", verdict="approved").status_code == 403
        assert step(row, "review", "viewer", verdict="approved").status_code == 403
        first = step(row, "review", "engineer", verdict="approved")
        assert first.status_code == 200
        assert first.json()["status"] == "in_review"
        comment = client.post(uri + "/comments", headers=users["business_owner"][1], json={
            "anchor_kind": "vm", "anchor_id": proposal["id"], "body": "QA proposed component"})
        assert comment.status_code == 201
        assert comment.json()["comments"][-1]["anchor_id"] == proposal["id"]
        requested = step(row, "review", "security", verdict="changes_requested", note="QA security revision")
        assert requested.status_code == 200 and requested.json()["status"] == "changes_requested"
        updated = edit(requested.json(), ["engineer", "security", "business_owner"])
        resubmitted = step(updated, "submit", "architect")
        assert resubmitted.status_code == 200
        current = resubmitted.json()
        assert not current["approvals"] and len(current["review_history"]) == 2
        assert step(row, "review", "engineer", verdict="approved").status_code == 409
        for role in ("engineer", "security", "business_owner"):
            vote = step(current, "review", role, verdict="approved")
            assert vote.status_code == 200, vote.text
            current = vote.json()
        assert current["status"] == "approved"
        assert {v["actor"] for v in current["approvals"]} == {
            "user:" + users[role][0] for role in ("engineer", "security", "business_owner")}
        published = step(current, "publish", "architect")
        assert published.status_code == 200 and published.json()["status"] == "published"
        assert client.get(uri).json()["status"] == "published"
        live_after = client.get("/api/infra")
        assert live_after.status_code == 200
        assert sorted(live_after.json(), key=lambda item: item["id"]) == baseline
        assert proposal["id"] not in {i["id"] for i in live_after.json()}
