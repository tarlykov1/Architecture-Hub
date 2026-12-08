"""A published plan can be checked against the registry without applying it."""
from uuid import UUID, uuid4

from fastapi.testclient import TestClient
from sqlalchemy import func, select

from app.main import BoardAudit, ProcessSystem, SessionLocal, app
from test_existing_decision_changes import ADMIN, created, infrastructure, network_scope, put
from test_new_decision_business_links import advance, fixture, identities, registry

VIEWER = {"Authorization": "Bearer ci-viewer-token-123456789012345678901234"}


def audit_count():
    with SessionLocal() as db:
        return db.scalar(select(func.count()).select_from(BoardAudit))


def finish(client, monkeypatch, decision):
    named = identities(client, monkeypatch)
    submitted = advance(client, "submit", decision)
    assert submitted.status_code == 200, submitted.text
    approved = advance(client, "review", submitted.json(), named["business_owner"], verdict="approved")
    assert approved.status_code == 200, approved.text
    published = advance(client, "publish", approved.json(), named["architect"])
    assert published.status_code == 200, published.text
    return published.json()


def rows(client, uri, revision, **kwargs):
    response = client.get(uri + "/reconciliation", **kwargs)
    assert response.status_code == 200, response.text
    assert response.headers["cache-control"] == "private, no-store"
    report = response.json()
    assert set(report) == {"revision", "checks"}
    assert report["revision"] == revision
    return {entry["id"]: entry for entry in report["checks"]}


def test_published_reconciliation_tracks_registry_without_writing(monkeypatch):
    with TestClient(app, headers=ADMIN) as client:
        system, _, vm, _, flow, decision = infrastructure(client)
        uri = "/api/technical-decisions/" + decision["id"]
        assert client.get(uri + "/reconciliation").status_code == 409
        draft = put(client, decision, [
            {"id": system["id"], "kind": "system", "action": "update", "fields": {"description": "Planned system"}},
            {"id": vm["id"], "kind": "vm", "action": "update",
             "fields": {"name": "QA-WORK-New-" + uuid4().hex, "description": "Planned VM"}},
            {"id": flow["id"], "kind": "flow", "action": "remove"},
        ], required_services=["business_owner"])
        assert draft.status_code == 200, draft.text
        published = finish(client, monkeypatch, draft.json())
        rev = published["revision"]
        audit = audit_count()
        observed = rows(client, uri, rev)
        assert observed[system["id"]]["result"] == "unchanged"
        assert observed[vm["id"]]["result"] == "unchanged"
        assert observed[flow["id"]]["result"] == "present"
        assert observed[flow["id"]]["fields"] == []
        assert audit_count() == audit
        viewer = rows(client, uri, rev, headers=VIEWER)
        assert viewer == {system["id"]: observed[system["id"]]}
        planned_name = next(f["planned"] for f in observed[vm["id"]]["fields"] if f["key"] == "name")
        assert client.put("/api/infra/" + vm["id"], json={
            "system_id": system["id"], "kind": "vm", "name": planned_name, "description": vm["description"],
        }).status_code == 200
        assert rows(client, uri, rev)[vm["id"]]["result"] == "differs"
        assert client.put("/api/infra/" + vm["id"], json={
            "system_id": system["id"], "kind": "vm", "name": planned_name, "description": "Planned VM",
        }).status_code == 200
        matched = rows(client, uri, rev)[vm["id"]]
        assert matched["result"] == "matches"
        assert matched["fields"] == [
            {"key": "description", "before": vm["description"], "planned": "Planned VM", "actual": "Planned VM"},
            {"key": "name", "before": vm["name"], "planned": planned_name, "actual": planned_name},
        ]
        for entry, path in [(flow, "/api/flows/"), (vm, "/api/infra/")]:
            deleted = client.delete(path + entry["id"])
            assert deleted.status_code in (200, 204), deleted.text
        # A same-name VM is not the selected object, even if all its fields match.
        created(client, "/api/infra", {"system_id": system["id"], "kind": "vm",
                                      "name": planned_name, "description": "Planned VM"})
        audit = audit_count()
        final = rows(client, uri, rev)
        assert final[vm["id"]]["result"] == "missing"
        assert all(item["actual"] is None for item in final[vm["id"]]["fields"])
        assert final[flow["id"]]["result"] == "absent"
        assert audit_count() == audit
        saved = client.get(uri).json()
        assert saved["existing_changes"] == published["existing_changes"]
        assert saved["status"] == "published" and saved["revision"] == rev
        assert saved["updated_at"] == published["updated_at"]


def test_new_business_link_reconciliation_matches_exact_pair_and_hides_ambiguous_roles(monkeypatch):
    with TestClient(app, headers=ADMIN) as client:
        decision, process, existing, _, proposal = fixture(client)
        same_name = created(client, "/api/business/processes", {
            "category_id": process["category_id"], "name": process["name"],
        })
        alternate = created(client, "/api/business/system-links", {
            "process_id": same_name["id"], "system_id": decision["system_id"], "role": "Ведущая ИС",
        })
        draft = put(client, decision, [proposal, {
            "id": existing["id"], "kind": "business_link", "action": "update", "fields": {"role": "Target role"},
        }], required_services=["business_owner"])
        assert draft.status_code == 200, draft.text
        pub = finish(client, monkeypatch, draft.json())
        uri = "/api/technical-decisions/" + decision["id"]
        rev = pub["revision"]
        before = registry(client)
        audit = audit_count()
        # The exact process already has a link to another IS. The current IS
        # also has a link to a same-name process. Neither counts as this pair.
        result = rows(client, uri, rev, headers=VIEWER)
        assert set(result) == {existing["id"], process["id"]}
        assert result[existing["id"]]["result"] == "unchanged"
        assert result[process["id"]] == {
            "kind": "new_business_link", "id": process["id"], "name": process["name"],
            "action": "create", "result": "missing_link", "fields": [
                {"key": "role", "before": None, "planned": "Ведущая ИС", "actual": None},
            ],
        }
        assert alternate["id"] not in str(result)
        assert registry(client) == before and audit_count() == audit
        link = created(client, "/api/business/system-links", {
            "process_id": process["id"], "system_id": decision["system_id"], "role": "Другая роль",
        })
        differs = rows(client, uri, rev)[process["id"]]
        assert differs["result"] == "differs" and differs["fields"][0]["actual"] == "Другая роль"
        assert link["id"] not in str(differs)
        with SessionLocal() as db:
            db.get(ProcessSystem, UUID(link["id"])).role = "Ведущая ИС"
            db.commit()
        match = rows(client, uri, rev)[process["id"]]
        assert match["result"] == "matches" and match["fields"][0]["actual"] == "Ведущая ИС"
        # Create imported/legacy duplicates only in the isolated test database.
        # API create deduplicates this exact pair.
        with SessionLocal() as db:
            duplicate = ProcessSystem(process_id=UUID(process["id"]),
                                      system_id=UUID(decision["system_id"]), role="Не раскрывать дубликат")
            db.add(duplicate)
            db.flush()
            duplicate_id = str(duplicate.id)
            db.commit()
        before = registry(client)
        audit = audit_count()
        ambiguous = rows(client, uri, rev)[process["id"]]
        assert ambiguous["result"] == "ambiguous_link"
        assert ambiguous["fields"][0]["actual"] is None
        assert duplicate_id not in str(ambiguous) and link["id"] not in str(ambiguous)
        assert "Не раскрывать дубликат" not in str(ambiguous)
        assert registry(client) == before and audit_count() == audit
        saved = client.get(uri).json()
        assert saved["existing_changes"] == pub["existing_changes"]
        assert saved["status"] == pub["status"] == "published" and saved["revision"] == rev
        assert saved["updated_at"] == pub["updated_at"]

        username, password = "qa-engineer-" + uuid4().hex, "QA-only!" + uuid4().hex
        created(client, "/api/auth/users", {
            "username": username, "password": password, "role": "engineer", "display_name": "QA",
        })
        login = client.post("/api/auth/login", json={"username": username, "password": password})
        assert login.status_code == 200, login.text
        headers = {"Authorization": "Bearer " + login.json()["access_token"]}
        assert client.get("/api/business/system-links", headers=headers).status_code == 403
        assert rows(client, uri, rev, headers=headers) == {}


def test_reconciliation_checks_network_description_only_with_network_access(monkeypatch):
    with TestClient(app, headers=ADMIN) as client:
        decision, _, segments = network_scope(client)
        network = segments["vlan"]
        draft = put(client, decision, [{
            "id": network["id"], "kind": "segment", "action": "update", "fields": {"description": "Planned segment"},
        }], required_services=["business_owner"])
        assert draft.status_code == 200, draft.text
        pub = finish(client, monkeypatch, draft.json())
        uri = "/api/technical-decisions/" + decision["id"]
        result = rows(client, uri, pub["revision"])
        assert result[network["id"]]["result"] == "unchanged"
        assert result[network["id"]]["fields"] == [{
            "key": "description", "before": network["description"], "planned": "Planned segment",
            "actual": network["description"],
        }]
        assert rows(client, uri, pub["revision"], headers=VIEWER) == {}
