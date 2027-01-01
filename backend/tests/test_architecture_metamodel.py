"""P0 metamodel: public logical-IS relation semantics and server enforcement."""
from uuid import UUID, uuid4

from fastapi.testclient import TestClient
from app.architecture_metamodel import get_logical_relation_types, logical_relation_validation_error, summarize_legacy_relations
from app.main import app, SessionLocal, Relation

ADMIN = {"Authorization": "Bearer ci-admin-token-123456789012345678901234"}
VIEWER = {"Authorization": "Bearer ci-viewer-token-123456789012345678901234"}


def _object(client: TestClient, kind="system") -> str:
    result = client.post(
        "/api/objects", headers=ADMIN,
        json={"kind": kind, "name": "QA-WORK-IS-" + str(uuid4())},
    )
    assert result.status_code == 201, result.text
    return result.json()["id"]


def test_relation_type_catalog_covers_legacy_and_is_not_a_transport_graph():
    registry = get_logical_relation_types()
    assert {row["kind"] for row in registry} == {
        "integrates_with", "depends_on", "data_flow",
    }
    assert all(row["source_kind"] == row["target_kind"] == "system" for row in registry)
    assert all(row["technical_flow"] is False for row in registry)
    assert next(item for item in registry if item["kind"] == "data_flow")["deprecated"] is True
    assert logical_relation_validation_error("integrates_with", "system", "system") is None
    assert logical_relation_validation_error("data_flow", "system", "system") is not None
    assert logical_relation_validation_error("depends_on", "system", "vm")
    assert logical_relation_validation_error("made_up_link", "system", "system")


def test_relation_catalog_is_readonly_and_uses_existing_system_permissions():
    with TestClient(app) as client:
        result = client.get("/api/metamodel/relation-types", headers=VIEWER)
        assert result.status_code == 200, result.text
        assert len(result.json()) == 3
        assert client.post("/api/metamodel/relation-types", headers=ADMIN, json={}).status_code in (403, 405)
        assert client.get("/api/metamodel/relation-types").status_code == 401


def test_relation_writes_validate_types_and_direction_without_changing_existing_rows():
    with TestClient(app) as client:
        source, target = _object(client), _object(client)
        non_system = _object(client, "vm")
        url = "/api/relations"
        base = {"source_id": source, "target_id": target, "kind": "integrates_with"}

        unknown = client.post(url, json={**base, "kind": "arbitrary_fact"}, headers=ADMIN)
        assert unknown.status_code == 422
        deprecated = client.post(url, json={**base, "kind": "data_flow"}, headers=ADMIN)
        assert deprecated.status_code == 422
        invalid_source = client.post(
            url, json={**base, "source_id": non_system}, headers=ADMIN,
        )
        assert invalid_source.status_code == 422
        invalid_target = client.post(
            url, json={**base, "target_id": non_system}, headers=ADMIN,
        )
        assert invalid_target.status_code == 422
        assert client.post(url, json={**base, "target_id": source}, headers=ADMIN).status_code == 422
        assert client.post(url, json={**base, "target_id": str(uuid4())}, headers=ADMIN).status_code == 422

        created = client.post(url, json=base, headers=ADMIN)
        assert created.status_code == 201, created.text
        assert created.json()["id"]
        duplicate = client.post(url, json=base, headers=ADMIN)
        assert duplicate.status_code == 409, duplicate.text

        # Directed relations are not silently made symmetric.
        reverse = client.post(url, json={**base, "source_id": target, "target_id": source}, headers=ADMIN)
        assert reverse.status_code == 201, reverse.text

        rows = client.get(url, headers=VIEWER)
        assert rows.status_code == 200
        assert sum(row["source_id"] == source and row["target_id"] == target
                   and row["kind"] == "integrates_with" for row in rows.json()) == 1
        assert client.post(url, json=base, headers=VIEWER).status_code == 403


def test_readonly_mapping_report_distinguishes_duplicates_legacy_and_bad_endpoint_types():
    a, b, vm = str(uuid4()), str(uuid4()), str(uuid4())
    rows = [
        {"id": "1", "kind": "integrates_with", "source_id": a, "target_id": b},
        {"id": "2", "kind": "integrates_with", "source_id": a, "target_id": b},
        {"id": "3", "kind": "data_flow", "source_id": b, "target_id": a},
        {"id": "4", "kind": "depends_on", "source_id": vm, "target_id": b},
        {"id": "5", "kind": "unsupported", "source_id": a, "target_id": str(uuid4())},
    ]
    report = summarize_legacy_relations({a: "system", b: "system", vm: "vm"}, rows)
    assert report["read_only"] is True
    assert report["objects"] == 3 and report["relations"] == 5
    assert report["active_logical_duplicates"] == 1
    assert report["logical_unique_index_ready"] is False
    assert report["issues"] == {
        "unknown_kind": 1, "invalid_endpoints": 1,
        "orphan_endpoints": 1, "duplicate_direction": 1,
        "deprecated_data_flow": 1, "self_connection": 0,
    }
    assert len(report["samples"]) == 4
    assert report["object_kinds"] == {"system": 2, "vm": 1}


def test_readonly_relation_audit_uses_system_reader_permission():
    with TestClient(app) as client:
        result = client.get("/api/metamodel/relation-audit", headers=VIEWER)
        assert result.status_code == 200, result.text
        assert result.json()["read_only"] is True
        assert isinstance(result.json()["logical_unique_index_ready"], bool)
        assert "issues" in result.json() and "relation_kinds" in result.json()
        assert client.get("/api/metamodel/relation-audit").status_code == 401
        assert client.put("/api/metamodel/relation-audit", headers=ADMIN, json={}).status_code in (403, 405)


def test_historical_logical_relation_records_remain_readable_without_rewrites():
    """The new write contract must not retroactively erase older types."""
    with TestClient(app) as client:
        source, target = _object(client), _object(client)
        legacy_id = uuid4()
        with SessionLocal() as db:
            db.add(Relation(
                id=legacy_id, source_id=UUID(source), target_id=UUID(target),
                kind="data_flow", description="QA-WORK historical logical edge"
            ))
            db.commit()
        response = client.get("/api/relations", headers=VIEWER)
        assert response.status_code == 200
        assert any(row["id"] == str(legacy_id) and row["kind"] == "data_flow"
                   for row in response.json())
        # Only new writes are blocked; existing historical rows are untouched.
        rejected = client.post("/api/relations", headers=ADMIN, json={
            "source_id": source, "target_id": target, "kind": "data_flow",
        })
        assert rejected.status_code == 422
        response_again = client.get("/api/relations", headers=VIEWER)
        assert any(row["id"] == str(legacy_id)
                   for row in response_again.json())


def test_edit_relation_preserves_id_and_obeys_permissions_and_conflicts():
    with TestClient(app) as client:
        a, b = _object(client), _object(client)
        original = {"source_id": a, "target_id": b, "kind": "depends_on", "description": "Заметка"}
        reverse = {**original, "source_id": b, "target_id": a}
        created = client.post("/api/relations", json=original, headers=ADMIN)
        assert created.status_code == 201, created.text
        relation_id = created.json()["id"]
        url = f"/api/relations/{relation_id}"
        assert client.put(url, json=reverse, headers=VIEWER).status_code == 403
        assert client.put(url, json={**original, "target_id": a}, headers=ADMIN).status_code == 422
        saved = client.put(url, json=reverse, headers=ADMIN)
        assert saved.status_code == 200, saved.text
        assert saved.json() == {**reverse, "id": relation_id}
        assert client.post("/api/relations", json=original, headers=ADMIN).status_code == 201
        assert client.put(url, json=original, headers=ADMIN).status_code == 409
        integration = {**original, "kind": "integrates_with"}
        changed = client.put(url, json=integration, headers=ADMIN)
        assert changed.status_code == 200, changed.text
        assert changed.json() == {**integration, "id": relation_id}


def test_logical_preview_and_save_reject_the_same_non_system_endpoint():
    with TestClient(app) as client:
        src, dst = _object(client), _object(client)
        legacy = _object(client, "vm")
        check = "/api/cmdb/relationships/check"
        before = client.get("/api/relations", headers=VIEWER).json()
        for kind in ("integrates_with", "depends_on"):
            for source, target in ((legacy, dst), (src, legacy)):
                payload = {"source_id": source, "target_id": target, "kind": kind}
                denied = client.post("/api/relations", json=payload, headers=ADMIN)
                assert denied.status_code == 422
                preview = client.get(check, headers=VIEWER, params={
                    "source_id": "system:" + source, "target_id": "system:" + target,
                    "relation_kind": kind,
                })
                assert preview.status_code == 422, preview.text
                assert preview.json()["detail"] == denied.json()["detail"]
        assert client.get("/api/relations", headers=VIEWER).json() == before

        for kind in ("integrates_with", "depends_on"):
            preview = client.get(check, headers=VIEWER, params={
                "source_id": "system:" + src, "target_id": "system:" + dst,
                "relation_kind": kind,
            })
            assert preview.status_code == 200 and preview.json()["allowed"] is True
            created = client.post("/api/relations", headers=ADMIN, json={
                "source_id": src, "target_id": dst, "kind": kind,
            })
            assert created.status_code == 201, created.text
            pair = {"source_id": src, "target_id": legacy, "kind": kind}
            rejected = client.put("/api/relations/" + created.json()["id"], headers=ADMIN, json=pair)
            assert rejected.status_code == 422
            assert client.get(check, headers=VIEWER, params={
                "source_id": "system:" + src,
                "target_id": "system:" + src.replace("-", "").upper(), "relation_kind": kind,
            }).status_code == 422

        # Technical component IDs are a different registry, including VMs.
        components = []
        for system in (src, dst):
            result = client.post("/api/infra", headers=ADMIN, json={
                "system_id": system, "name": "QA-WORK-component-" + str(uuid4()), "kind": "vm",
            })
            assert result.status_code == 201, result.text
            components.append(result.json()["id"])
        technical = client.get(check, headers=VIEWER, params={
            "source_id": "component:" + components[0],
            "target_id": "component:" + components[1], "relation_kind": "supplies_data_to",
        })
        assert technical.status_code == 200 and technical.json()["allowed"] is True
        flow = client.post("/api/flows", headers=ADMIN, json={
            "source_id": components[0], "target_id": components[1], "name": "QA-WORK-technical-flow",
        })
        assert flow.status_code == 201, flow.text
        cross = client.get(check, headers=VIEWER, params={
            "source_id": "component:" + components[0],
            "target_id": "system:" + dst, "relation_kind": "depends_on",
        })
        assert cross.status_code == 422


def test_readonly_audit_reports_historical_self_link_without_rewriting():
    with TestClient(app) as client:
        source = _object(client)
        legacy_id = uuid4()
        before = client.get("/api/metamodel/relation-audit", headers=VIEWER).json()
        with SessionLocal() as db:
            db.add(Relation(id=legacy_id, source_id=UUID(source), target_id=UUID(source),
                            kind="depends_on", description="QA-WORK historical self-link"))
            db.commit()
        snapshot = next(row for row in client.get("/api/relations", headers=VIEWER).json()
                        if row["id"] == str(legacy_id))
        report = client.get("/api/metamodel/relation-audit", headers=VIEWER).json()
        assert report["issues"]["self_connection"] == before["issues"].get("self_connection", 0) + 1
        assert report["active_logical_duplicates"] == before["active_logical_duplicates"]
        assert report["logical_unique_index_ready"] == before["logical_unique_index_ready"]
        # The public API returns at most 20 categorized samples; the exact-ID
        # unit test below proves inclusion before the cap.
        assert client.post("/api/relations", headers=ADMIN, json={
            "source_id": source, "target_id": source, "kind": "depends_on",
        }).status_code == 422
        assert next(row for row in client.get("/api/relations", headers=VIEWER).json()
                    if row["id"] == str(legacy_id)) == snapshot


def test_self_link_is_not_a_duplicate_direction():
    sid, rid = str(uuid4()), str(uuid4())
    report = summarize_legacy_relations({sid: "system"}, [
        {"id": rid, "kind": "depends_on", "source_id": sid, "target_id": sid}
    ])
    assert report["issues"]["self_connection"] == 1
    assert report["active_logical_duplicates"] == 0
    assert report["logical_unique_index_ready"] is True
    assert report["samples"] == [{"relation_id": rid, "issues": "self_connection"}]
