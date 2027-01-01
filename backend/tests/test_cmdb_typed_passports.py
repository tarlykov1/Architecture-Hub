"""Canonical flow/segment metadata must obey the owning registry grant."""
from urllib.parse import quote
from uuid import uuid4

from fastapi.testclient import TestClient

from app.main import app
from test_cmdb_registry import ADMIN, VIEWER, create, metadata

def test_typed_passports_preserve_canonical_data_and_role_boundaries():
    suffix = uuid4().hex
    role_headers = {role: {"Authorization": f"Bearer typed-{role}-{suffix}"}
                    for role in ("architect", "engineer", "security", "business_owner")}
    original_keys = app.state.arch_hub_keys
    original_open = app.state.arch_hub_open_access
    app.state.arch_hub_keys = {**(original_keys or {}), **{
        header["Authorization"][7:]: role for role, header in role_headers.items()
    }}
    app.state.arch_hub_open_access = False
    try:
        with TestClient(app) as client:
            system = create(client, "/api/objects", {"kind": "system", "name": "Typed CI " + suffix})
            a = create(client, "/api/infra", {"kind": "vm", "system_id": system["id"], "name": "A " + suffix})
            b = create(client, "/api/infra", {"kind": "vm", "system_id": system["id"], "name": "B " + suffix})
            flow = create(client, "/api/flows", {"source_id": a["id"], "target_id": b["id"],
                                                 "name": "Exchange " + suffix, "verification": "draft", "protocol": "HTTPS"})
            segs = [create(client, "/api/networks", {"kind": kind, "name": kind + suffix, "verification": "assumed"})
                    for kind in ("zone", "vlan", "vrf")]
            typed = [("flow:" + flow["id"], "technical_flow", role_headers["architect"])]
            typed += [("segment:" + item["id"], "network_segment", role_headers["engineer"]) for item in segs]
            keys = {key for key, _, _ in typed}
            for key, kind, writer in typed:
                url = "/api/cmdb/records/" + quote(key, safe="")
                empty = client.get(url, headers=writer)
                assert empty.status_code == 200, empty.text
                assert empty.json()["ci_id"] == key and empty.json()["ci_class"] == kind
                expected_kind = "technical_flow" if key.startswith("flow:") else next(
                    item["kind"] for item in segs if key == "segment:" + item["id"])
                assert empty.json()["registry_kind"] == expected_kind
                assert empty.json()["revision"] == 0 and empty.json()["verification_status"] == "unverified"
                for denied in (VIEWER, role_headers["business_owner"]):
                    assert client.get(url, headers=denied).status_code == 403
                    assert client.get(url + "/history", headers=denied).status_code == 403
                    assert client.put(url, headers=denied, json=metadata()).status_code == 403
                    assert client.post(url + "/verify", headers=denied, json={"expected_revision": 0, "evidence": "Forbidden proof"}).status_code == 403
                readonly = role_headers["engineer"] if key.startswith("flow:") else role_headers["architect"]
                assert client.get(url, headers=readonly).status_code == 200
                assert client.put(url, headers=readonly, json=metadata()).status_code == 403
                assert client.post(url + "/verify", headers=readonly, json={"expected_revision": 0, "evidence": "Forbidden proof"}).status_code == 403
                save = client.put(url, headers=writer, json=metadata(source_record_id=key, notes="Typed test " + suffix))
                assert save.status_code == 200, save.text
                assert save.json()["revision"] == 1
                assert client.put(url, headers=writer, json=metadata()).status_code == 409
                verify = client.post(url + "/verify", headers=writer,
                                     json={"expected_revision": 1, "evidence": "Synthetic source reviewed"})
                assert verify.status_code == 200, verify.text
                assert verify.json()["revision"] == 2 and verify.json()["verification_status"] == "verified"
                history = client.get(url + "/history", headers=readonly).json()
                assert [row["action"] for row in history] == ["verification", "update"]
                assert all(row["after"]["source_record_id"] == key for row in history)
            # New metadata must never be exposed in an old systems-only
            # scorecard/export and must not add edges/nodes to impact graphs.
            for denied in (VIEWER, role_headers["business_owner"]):
                quality = client.get("/api/cmdb/quality", headers=denied).json()
                assert not keys & {row["ci_id"] for row in quality["items"]}
                assert suffix not in " ".join(row["name"] for row in quality["items"] if row["ci_id"].startswith(("flow:", "segment:")))
            for permitted in (ADMIN, role_headers["engineer"], role_headers["security"], role_headers["architect"]):
                quality = client.get("/api/cmdb/quality", headers=permitted).json()
                matching = {row["ci_id"]: row for row in quality["items"] if row["ci_id"] in keys}
                assert matching.keys() == keys
                assert all(row["verified"] and row["completeness_percent"] == 100
                           and row["technology_claims"] is None for row in matching.values())
            graph = client.get("/api/cmdb/graph", headers=ADMIN).json()
            assert not keys & {row["id"] for row in graph["nodes"]}
            edge = next(row for row in graph["edges"] if row["id"] == "flow:" + flow["id"])
            assert edge["verification"] == "draft" and not edge["verified"]
            assert next(row for row in client.get("/api/flows", headers=ADMIN).json() if row["id"] == flow["id"]) == flow
            for seg in segs:
                assert next(row for row in client.get("/api/networks", headers=ADMIN).json() if row["id"] == seg["id"]) == seg
            # The metadata class is stable for the segment's canonical ID
            # while its separately controlled technical kind can change.
            changed = client.put("/api/networks/" + segs[0]["id"], headers=ADMIN,
                                 json={**segs[0], "kind": "vrf"})
            assert changed.status_code == 200, changed.text
            after = client.get("/api/cmdb/records/segment:" + segs[0]["id"], headers=ADMIN).json()
            assert after["ci_class"] == "network_segment" and after["registry_kind"] == "vrf"
            assert after["revision"] == 2 and after["verification_status"] == "verified"
            assert changed.json()["verification"] == "assumed"
            # Prefix must not silently resolve across entity classes, even if an ID exists.
            assert client.get("/api/cmdb/records/segment:" + flow["id"], headers=ADMIN).status_code == 404
            assert client.get("/api/cmdb/records/flow:" + segs[0]["id"], headers=ADMIN).status_code == 404
            assert client.get("/api/cmdb/records/flow:" + str(uuid4()), headers=VIEWER).status_code == 403
    finally:
        app.state.arch_hub_keys = original_keys
        app.state.arch_hub_open_access = original_open
