"""AH-05: isolated planning of changes to existing registered architecture."""
from uuid import uuid4

from fastapi.testclient import TestClient

from app.main import app
from app.password_auth import PasswordAuthConfig, make_password_hash

ADMIN = {"Authorization": "Bearer ci-admin-token-123456789012345678901234"}


def created(client, path, data):
    response = client.post(path, json=data)
    assert response.status_code == 201, response.text
    return response.json()


def infrastructure(client):
    suffix = str(uuid4())[:12]
    system = created(client, "/api/objects", {
        "kind": "system", "name": "QA-WORK-DecisionScope-" + suffix,
    })
    remote = created(client, "/api/objects", {
        "kind": "system", "name": "QA-WORK-RemoteScope-" + suffix,
    })
    source = created(client, "/api/infra", {
        "kind": "vm", "name": "QA-WORK-ExistingVM-" + suffix,
        "system_id": system["id"], "description": "Before design",
    })
    external = created(client, "/api/infra", {
        "kind": "vm", "name": "QA-WORK-ExternalVM-" + suffix,
        "system_id": remote["id"],
    })
    existing_flow = created(client, "/api/flows", {
        "name": "QA-WORK-LiveExchange-" + suffix,
        "source_id": source["id"], "target_id": external["id"],
        "protocol": "HTTPS", "port": "443", "security": "TLS",
    })
    decision = created(client, "/api/technical-decisions", {
        "title": "QA-WORK-ModifyExisting-" + suffix, "system_id": system["id"],
    })
    return system, remote, source, external, existing_flow, decision


def put(client, decision, changes, **other):
    return client.put("/api/technical-decisions/" + decision["id"], json={
        "title": decision["title"],
        "expected_revision": decision["revision"],
        "existing_changes": changes,
        **other,
    })


def test_existing_vm_flow_update_saved_as_before_after_without_touching_live_register():
    with TestClient(app, headers=ADMIN) as client:
        system, _, vm, _, flow, decision = infrastructure(client)
        changes = [
            {
                "kind": "vm", "action": "update", "id": vm["id"],
                "fields": {
                    "name": "QA-WORK-TargetVM",
                    "description": "New purpose", "environment": "prod",
                },
            },
            {
                "kind": "flow", "action": "update", "id": flow["id"],
                "fields": {
                    "name": "QA-WORK-TargetFlow", "port": "8443",
                    "protocol": "HTTPS", "security": "mTLS",
                    "data_description": "Reference identifiers only",
                },
            },
        ]
        updated = put(client, decision, changes)
        assert updated.status_code == 200, updated.text
        saved = updated.json()
        assert saved["revision"] == decision["revision"] + 1
        assert saved["existing_changes_count"] == 2
        first, second = saved["existing_changes"]
        assert first["before"]["name"] == vm["name"]
        assert first["after"]["name"] == "QA-WORK-TargetVM"
        assert first["before"]["environment"] == ""
        assert second["before"]["port"] == "443"
        assert second["after"]["port"] == "8443"
        assert second["after"]["security"] == "mTLS"
        assert first["id"] == vm["id"]
        assert second["id"] == flow["id"]

        # Persisted changes do not change active infrastructure or registered flows.
        actual_vm = next(v for v in client.get("/api/infra").json() if v["id"] == vm["id"])
        actual_flow = next(f for f in client.get("/api/flows").json() if f["id"] == flow["id"])
        assert actual_vm["name"] == vm["name"]
        assert actual_vm["description"] == "Before design"
        assert actual_flow["port"] == "443"
        assert actual_flow["security"] == "TLS"

        # Old clients may omit the new field; this must preserve proposed changes.
        legacy = client.put("/api/technical-decisions/" + saved["id"], json={
            "title": saved["title"], "description": "Legacy UI edit",
            "expected_revision": saved["revision"],
        })
        assert legacy.status_code == 200, legacy.text
        assert legacy.json()["existing_changes"] == saved["existing_changes"]

        submitted = client.post(
            "/api/technical-decisions/" + saved["id"] + "/submit",
            json={"expected_revision": legacy.json()["revision"]},
        )
        assert submitted.status_code == 200, submitted.text
        assert submitted.json()["status"] == "in_review"
        assert submitted.json()["base_changed"] is False

        # Comment is attached to the registered object being changed.
        comment = client.post(
            "/api/technical-decisions/" + saved["id"] + "/comments",
            json={"anchor_kind": "vm", "anchor_id": vm["id"],
                  "body": "QA-WORK-Need infrastructure review"},
        )
        assert comment.status_code == 201, comment.text
        assert comment.json()["comments"][-1]["anchor_id"] == vm["id"]

        final = client.get("/api/technical-decisions/" + saved["id"]).json()
        assert final["existing_changes"][1]["after"]["port"] == "8443"
        assert any(v["id"] == vm["id"] and v["name"] == vm["name"]
                   for v in client.get("/api/infra").json())


def test_staged_only_removals_and_dependency_guard_protect_live_records():
    with TestClient(app, headers=ADMIN) as client:
        _, _, vm, _, flow, decision = infrastructure(client)
        blocked = put(client, decision, [{
            "kind": "vm", "action": "remove", "id": vm["id"],
        }])
        assert blocked.status_code == 422, blocked.text
        changes = [
            {"kind": "flow", "action": "remove", "id": flow["id"]},
            {"kind": "vm", "action": "remove", "id": vm["id"]},
        ]
        staged = put(client, decision, changes)
        assert staged.status_code == 200, staged.text
        assert staged.json()["existing_changes"][0]["after"] is None
        assert staged.json()["existing_changes"][1]["after"] is None
        review = client.post(
            "/api/technical-decisions/" + decision["id"] + "/submit",
            json={"expected_revision": staged.json()["revision"]},
        )
        assert review.status_code == 200, review.text
        assert review.json()["status"] == "in_review"
        assert any(row["id"] == vm["id"] for row in client.get("/api/infra").json())
        assert any(row["id"] == flow["id"] for row in client.get("/api/flows").json())


def test_invalid_scope_duplicate_actions_ports_endpoints_are_rejected_atomically():
    with TestClient(app, headers=ADMIN) as client:
        _, _, vm, external, flow, decision = infrastructure(client)
        cases = [
            [{"kind": "vm", "action": "update", "id": external["id"],
              "fields": {"name": "Cannot edit outside IS"}}],
            [{"kind": "vm", "action": "update", "id": vm["id"],
              "fields": {"unknown_field": "unsafe"}}],
            [{"kind": "flow", "action": "update", "id": flow["id"],
              "fields": {"port": "999999"}}],
            [{"kind": "flow", "action": "update", "id": flow["id"],
              "fields": {"source_id": str(uuid4())}}],
            [{"kind": "vm", "action": "remove", "id": vm["id"],
              "fields": {"name": "Invalid"}}],
            [{"kind": "flow", "action": "update", "id": flow["id"],
              "fields": {"port": "443"}}],  # No actual difference
            [
                {"kind": "vm", "action": "update", "id": vm["id"],
                 "fields": {"name": "First"}},
                {"kind": "vm", "action": "remove", "id": vm["id"]},
            ],
        ]
        for changes in cases:
            response = put(client, decision, changes)
            assert response.status_code in (409, 422), (changes, response.status_code, response.text)
            after = client.get("/api/technical-decisions/" + decision["id"]).json()
            assert after["revision"] == decision["revision"]
            assert after["existing_changes"] == []


def test_stale_live_architecture_blocks_staged_edit_and_review():
    with TestClient(app, headers=ADMIN) as client:
        _, _, _, _, flow, decision = infrastructure(client)
        staged = put(client, decision, [{
            "kind": "flow", "action": "update", "id": flow["id"],
            "fields": {"port": "8443"},
        }])
        assert staged.status_code == 200, staged.text
        external = client.put("/api/flows/" + flow["id"], json={
            "name": flow["name"], "source_id": flow["source_id"],
            "target_id": flow["target_id"], "protocol": "HTTPS",
            "port": "8080", "security": "TLS",
        })
        assert external.status_code == 200, external.text

        pending = client.post(
            "/api/technical-decisions/" + decision["id"] + "/submit",
            json={"expected_revision": staged.json()["revision"]},
        )
        assert pending.status_code == 409, pending.text
        changed = client.put("/api/technical-decisions/" + decision["id"], json={
            "title": decision["title"],
            "expected_revision": staged.json()["revision"],
            "existing_changes": staged.json()["existing_changes"],
        })
        assert changed.status_code == 409
        assert client.get("/api/technical-decisions/" + decision["id"]).json()["status"] == "draft"



def test_review_diff_names_affected_business_processes_and_exchange_scenarios():
    with TestClient(app, headers=ADMIN) as client:
        _, _, _, _, flow, decision = infrastructure(client)
        suffix = uuid4().hex[:9]
        category = created(client, "/api/business/categories", {
            "name": "QA-WORK-DecisionImpactCategory-" + suffix,
        })
        process = created(client, "/api/business/processes", {
            "category_id": category["id"], "name": "QA-WORK-Onboarding-" + suffix,
        })
        passport_url = "/api/business/process-passports/" + process["id"]
        saved_passport = client.put(passport_url, json={
            "expected_revision": 0, "steps": [{
                "name": "QA-WORK-TransferIdentity",
                "flow_id": flow["id"],
            }],
        })
        assert saved_passport.status_code == 200, saved_passport.text
        scenario = created(client, "/api/flow-scenarios", {
            "name": "QA-WORK-ExchangeScenario-" + suffix,
            "process_id": process["id"],
            "steps": [{"flow_id": flow["id"]}],
        })
        attribute = created(client, "/api/data-attributes", {
            "code": "qa.work.decision." + suffix,
            "name": "QA-WORK-ReferenceData",
        })
        mapping = created(client, "/api/flow-data-uses", {
            "flow_id": flow["id"], "attribute_id": attribute["id"],
            "process_id": process["id"], "verification": "draft",
        })
        stage = put(client, decision, [{
            "kind": "flow", "action": "update", "id": flow["id"],
            "fields": {"port": "8443"},
        }])
        assert stage.status_code == 200, stage.text
        staged = stage.json()
        impact = staged["existing_changes"][0]["impacts"]
        assert any("QA-WORK-Onboarding-" in x and "QA-WORK-TransferIdentity" in x
                   for x in impact)
        assert any("QA-WORK-ExchangeScenario-" in x for x in impact)
        assert any(attribute["code"] in x and process["name"] in x for x in impact)
        assert len(impact) == 3

        # Changing the flow's documented business usage after planning must
        # be visible to reviewers, even if protocol/port did not change.
        removal = client.put(passport_url, json={
            "expected_revision": saved_passport.json()["revision"],
            "steps": [],
        })
        assert removal.status_code == 200, removal.text
        submitted = client.post(
            "/api/technical-decisions/" + decision["id"] + "/submit",
            json={"expected_revision": staged["revision"]},
        )
        assert submitted.status_code == 409, submitted.text
        assert "Business dependencies" in submitted.text

        # Existing scenario reference remains documented and unchanged.
        assert any(s["id"] == scenario["id"]
                   for s in client.get("/api/flow-scenarios").json())



def test_proposed_vm_retirement_can_reroute_existing_flow_without_live_mutation():
    with TestClient(app, headers=ADMIN) as client:
        system, _, vm, external, flow, decision = infrastructure(client)
        new_source = created(client, "/api/infra", {
            "kind": "vm", "name": "QA-WORK-ReplacementVM-" + uuid4().hex[:8],
            "system_id": system["id"],
        })
        staged = put(client, decision, [
            {
                "kind": "flow", "action": "update", "id": flow["id"],
                "fields": {"source_id": new_source["id"]},
            },
            {
                "kind": "vm", "action": "remove", "id": vm["id"],
                "fields": {},
            },
        ])
        assert staged.status_code == 200, staged.text
        planned = staged.json()["existing_changes"]
        assert planned[0]["before"]["source_id"] == vm["id"]
        assert planned[0]["after"]["source_id"] == new_source["id"]
        assert planned[1]["action"] == "remove"
        assert planned[1]["after"] is None
        assert next(f for f in client.get("/api/flows").json()
                    if f["id"] == flow["id"])["source_id"] == vm["id"]
        assert any(c["id"] == vm["id"] for c in client.get("/api/infra").json())
        review = client.post(
            "/api/technical-decisions/" + decision["id"] + "/submit",
            json={"expected_revision": staged.json()["revision"]},
        )
        assert review.status_code == 200, review.text
        assert review.json()["status"] == "in_review"


def test_staged_system_properties_are_scoped_server_authored_and_never_applied_on_publish(monkeypatch):
    monkeypatch.setitem(app.state._state, "arch_hub_password_auth",
                        PasswordAuthConfig(make_password_hash("local-qa-fixture-only"), b"x" * 48))
    with TestClient(app, headers=ADMIN) as client:
        system, remote, _, _, _, decision = infrastructure(client)
        suffix = uuid4().hex[:8]
        category = created(client, "/api/business/categories", {"name": "QA-WORK-System category " + suffix})
        process = created(client, "/api/business/processes", {
            "category_id": category["id"], "name": "QA-WORK-linked process " + suffix,
        })
        created(client, "/api/business/system-links", {
            "process_id": process["id"], "system_id": system["id"],
        })
        staged_edit = {
            "kind": "system", "action": "update", "id": system["id"],
            "fields": {"name": "QA-WORK-RenamedIS", "description": "Planned purpose"},
            "before": {"name": "Client text is not registered data"},
            "after": {"name": "Client text is not canonical"},
        }
        for invalid in (
            {**staged_edit, "id": remote["id"]},
            {**staged_edit, "action": "remove", "fields": {}},
            {**staged_edit, "fields": {"status": "inactive"}},
            {**staged_edit, "fields": {"name": "  "}},
        ):
            response = put(client, decision, [invalid])
            assert response.status_code == 422, response.text
        staged = put(client, decision, [staged_edit], required_services=["engineer"])
        assert staged.status_code == 200, staged.text
        saved = staged.json()
        change = saved["existing_changes"][0]
        assert change["kind"] == "system"
        assert change["before"] == {"name": system["name"], "description": system["description"]}
        assert change["after"] == staged_edit["fields"]
        assert change["impacts"] == ["БП: " + process["name"]]
        assert next(row for row in client.get("/api/objects").json() if row["id"] == system["id"]) == system
        uri = "/api/technical-decisions/" + decision["id"]
        comment = client.post(uri + "/comments", json={
            "anchor_kind": "system", "anchor_id": system["id"], "body": "QA-WORK proposed IS rename",
        })
        assert comment.status_code == 201, comment.text
        blocked_comment = client.post(uri + "/comments", json={
            "anchor_kind": "system", "anchor_id": remote["id"], "body": "Outside this decision",
        })
        assert blocked_comment.status_code == 422
        submitted = client.post(uri + "/submit", json={"expected_revision": saved["revision"]})
        assert submitted.status_code == 200, submitted.text

        def identity(role):
            username = role + uuid4().hex[:12]
            password = "Local-QA-only!" + uuid4().hex
            created(client, "/api/auth/users", {
                "username": username, "password": password, "role": role, "display_name": "QA decision user",
            })
            login = client.post("/api/auth/login", json={"username": username, "password": password})
            assert login.status_code == 200, login.text
            return {"Authorization": "Bearer " + login.json()["access_token"]}

        reviewed = client.post(uri + "/review", headers=identity("engineer"), json={
            "expected_revision": submitted.json()["revision"], "verdict": "approved",
        })
        assert reviewed.status_code == 200, reviewed.text
        published = client.post(uri + "/publish", headers=identity("architect"), json={
            "expected_revision": reviewed.json()["revision"],
        })
        assert published.status_code == 200, published.text
        assert published.json()["status"] == "published"
        assert published.json()["existing_changes"][0] == change
        rows = client.get("/api/objects").json()
        assert next(row for row in rows if row["id"] == system["id"]) == system
        assert next(row for row in rows if row["id"] == remote["id"]) == remote


def test_staged_system_snapshot_rejects_reuse_after_registered_name_changes():
    with TestClient(app, headers=ADMIN) as client:
        system, _, _, _, _, decision = infrastructure(client)
        change = {"kind": "system", "id": system["id"], "action": "update",
                  "fields": {"description": "Proposal text"}}
        staged = put(client, decision, [change])
        assert staged.status_code == 200, staged.text
        saved = staged.json()
        changed = client.put("/api/objects/" + system["id"], json={
            "name": system["name"] + " changed", "kind": "system", "description": system["description"],
        })
        assert changed.status_code == 200, changed.text
        conflict = put(client, saved, [change])
        assert conflict.status_code == 409, conflict.text
        result = client.get("/api/technical-decisions/" + decision["id"]).json()
        assert result["revision"] == saved["revision"]
        assert result["existing_changes"] == saved["existing_changes"]


def network_scope(client):
    system, _, vm, other, _, decision = infrastructure(client)
    segments = {}
    for kind in ("zone", "vrf", "vlan", "remote", "layout"):
        segments[kind] = created(client, "/api/networks", {
            "name": f"QA-WORK-{kind}-{uuid4().hex[:8]}",
            "kind": kind if kind in ("zone", "vrf", "vlan") else "vlan",
            "description": "Original description",
        })
    nic = created(client, "/api/network-interfaces", {
        "item_id": vm["id"], "name": "local test",
        **{f"{kind}_id": segments[kind]["id"] for kind in ("zone", "vrf", "vlan")},
    })
    created(client, "/api/network-interfaces", {
        "item_id": other["id"], "name": "remote test", "vlan_id": segments["remote"]["id"],
    })
    layout = client.put("/api/board/layout/" + system["id"], json={
        "positions": {"network:" + segments["layout"]["id"]: {"x": 0, "y": 0, "width": 360, "height": 240}},
    })
    assert layout.status_code == 200, layout.text
    return decision, nic, segments


def test_shared_segment_change_is_description_only_for_typed_local_interfaces(monkeypatch):
    monkeypatch.setitem(app.state._state, "arch_hub_password_auth",
                        PasswordAuthConfig(make_password_hash("local-qa-fixture-only"), b"x" * 48))
    with TestClient(app, headers=ADMIN) as client:
        decision, nic, segments = network_scope(client)
        network = segments["vlan"]
        remote = next(n for n in client.get("/api/network-interfaces").json() if n["vlan_id"] == segments["remote"]["id"])
        created(client, "/api/network-interfaces", {"item_id": remote["item_id"], "name": "shared network", "vlan_id": network["id"]})
        segment = {"kind": "segment", "id": network["id"], "action": "update",
                   "fields": {"description": "Description proposed for review"},
                   "before": {"description": "Fabricated input"}, "after": {"kind": "zone"}}
        uri = "/api/technical-decisions/" + decision["id"]
        assert {s["id"] for s in client.get(uri).json()["eligible_segments"]} == {
            segments[k]["id"] for k in ("zone", "vrf", "vlan")
        }
        for invalid in (
            {**segment, "id": segments["remote"]["id"]},
            {**segment, "id": segments["layout"]["id"]},
            {**segment, "action": "remove", "fields": {}},
            *({**segment, "fields": {f: "changed"}} for f in ("name", "kind", "cidr", "vlan_id", "verification")),
            {**segment, "fields": {"description": "я" * 2001}},
        ):
            rejected = put(client, decision, [invalid])
            assert rejected.status_code == 422, rejected.text
        staged = put(client, decision, [segment], required_services=["engineer"])
        assert staged.status_code == 200, staged.text
        saved = staged.json()
        diff = saved["existing_changes"][0]
        assert diff["before"] == {k: network[k] for k in ("name", "description", "kind", "verification")}
        assert diff["after"] == {**diff["before"], **segment["fields"]}
        assert client.get(uri).json()["existing_changes"] == [diff]
        for target, code in ((network["id"], 201), (segments["remote"]["id"], 422)):
            comment = client.post(uri + "/comments", json={
                "anchor_kind": "segment", "anchor_id": target, "body": "Review description only",
            })
            assert comment.status_code == code, comment.text

        def identity(role):
            username = role + uuid4().hex[:12]
            password = "Local-QA-only!" + uuid4().hex
            created(client, "/api/auth/users", {
                "username": username, "password": password, "role": role, "display_name": "QA decision user",
            })
            login = client.post("/api/auth/login", json={"username": username, "password": password})
            assert login.status_code == 200, login.text
            return {"Authorization": "Bearer " + login.json()["access_token"]}

        submitted = client.post(uri + "/submit", json={"expected_revision": saved["revision"]})
        assert submitted.status_code == 200, submitted.text
        reviewed = client.post(uri + "/review", headers=identity("engineer"), json={
            "expected_revision": submitted.json()["revision"], "verdict": "approved",
        })
        assert reviewed.status_code == 200, reviewed.text
        published = client.post(uri + "/publish", headers=identity("architect"), json={
            "expected_revision": reviewed.json()["revision"],
        })
        assert published.status_code == 200, published.text
        assert published.json()["status"] == "published"
        assert published.json()["existing_changes"] == [diff]
        current = {s["id"]: s for s in client.get("/api/networks").json()}
        assert all(current[s["id"]] == s for s in segments.values())
        assert next(x for x in client.get("/api/network-interfaces").json() if x["id"] == nic["id"]) == nic


def test_segment_change_detects_description_drift_and_detached_interface():
    for drift in ("description", "detached"):
        with TestClient(app, headers=ADMIN) as client:
            decision, nic, segments = network_scope(client)
            network = segments["vlan"]
            segment = {"kind": "segment", "id": network["id"], "action": "update",
                       "fields": {"description": "Proposal text"}}
            saved = put(client, decision, [segment])
            assert saved.status_code == 200, saved.text
            if drift == "description":
                edited = client.put("/api/networks/" + network["id"], json={
                    **network, "description": "Registry edited separately",
                })
            else:
                edited = client.delete("/api/network-interfaces/" + nic["id"])
            assert edited.status_code in (200, 204), edited.text
            uri = "/api/technical-decisions/" + decision["id"]
            edit = put(client, saved.json(), [segment])
            assert edit.status_code == 409, edit.text
            submit = client.post(uri + "/submit", json={"expected_revision": saved.json()["revision"]})
            assert submit.status_code == 409, submit.text
            assert client.get(uri).json()["existing_changes"] == saved.json()["existing_changes"]


def test_segment_candidates_do_not_bypass_network_permissions(monkeypatch):
    from app.access import ROLE_ACCESS
    with TestClient(app, headers=ADMIN) as client:
        decision, _, segments = network_scope(client)
        token = "local-architect-role-regression-fixture-only"
        monkeypatch.setitem(app.state.arch_hub_keys, token, "architect")
        headers = {"Authorization": "Bearer " + token}
        draft = client.post("/api/technical-decisions", headers=headers, json={
            "title": "QA-WORK-Network authorization", "system_id": decision["system_id"],
        })
        assert draft.status_code == 201, draft.text
        assert draft.json()["eligible_segments"]
        uri = "/api/technical-decisions/" + draft.json()["id"]
        viewer = client.get(uri, headers={
            "Authorization": "Bearer ci-viewer-token-123456789012345678901234",
        })
        assert viewer.status_code == 200 and "eligible_segments" not in viewer.json()
        # Simulate an existing author losing network access after creating the draft.
        monkeypatch.setitem(ROLE_ACCESS, "architect", {
            k: v for k, v in ROLE_ACCESS["architect"].items() if k != "networks"
        })
        body = {"title": draft.json()["title"], "expected_revision": draft.json()["revision"],
                "existing_changes": [{"kind": "segment", "action": "update", "id": segments["vlan"]["id"],
                                      "fields": {"description": "Should not be accepted"}}]}
        rejected = client.put(uri, headers=headers, json=body)
        assert rejected.status_code == 403, rejected.text
        assert "eligible_segments" not in client.get(uri, headers=headers).json()


def business_link_scope(client):
    system, remote, _, _, _, decision = infrastructure(client)
    category = created(client, "/api/business/categories", {"name": "QA business " + uuid4().hex})
    process = created(client, "/api/business/processes", {
        "name": "QA process " + uuid4().hex, "category_id": category["id"],
    })
    local_link, other_link = [
        created(client, "/api/business/system-links", {
            "process_id": process["id"], "system_id": item["id"], "role": "supporting",
        }) for item in (system, remote)
    ]
    return decision, process, local_link, other_link


def test_existing_business_link_plan_changes_role_only_and_never_writes_registry(monkeypatch):
    monkeypatch.setitem(app.state._state, "arch_hub_password_auth",
                        PasswordAuthConfig(make_password_hash("local-qa-fixture-only"), b"x" * 48))
    with TestClient(app, headers=ADMIN) as client:
        decision, process, link, other = business_link_scope(client)
        uri = "/api/technical-decisions/" + decision["id"]
        assert client.get(uri).json()["eligible_business_links"] == [
            {"id": link["id"], "name": process["name"], "role": "supporting"},
        ]
        viewer = client.get(uri, headers={
            "Authorization": "Bearer ci-viewer-token-123456789012345678901234",
        })
        assert viewer.status_code == 200 and "eligible_business_links" not in viewer.json()
        proposed = {"kind": "business_link", "id": link["id"], "action": "update",
                    "fields": {"role": " Система учёта "},
                    "before": {"role": "forged"}, "after": {"role": "forged"}}
        for invalid in (
            {**proposed, "id": other["id"]}, {**proposed, "id": str(uuid4())},
            {**proposed, "action": "remove", "fields": {}},
            *({**proposed, "fields": {"role": role}}
              for role in (" ", "a\nb", "я" * 101, " supporting ")),
            *({**proposed, "fields": {field: str(uuid4())}} for field in ("system_id", "process_id")),
        ):
            rejected = put(client, decision, [invalid])
            assert rejected.status_code == 422, rejected.text

        staged = put(client, decision, [proposed], required_services=["business_owner"])
        assert staged.status_code == 200, staged.text
        saved = staged.json()
        before = {"name": process["name"], "process_id": process["id"],
                  "system_id": decision["system_id"], "role": "supporting"}
        diff = saved["existing_changes"][0]
        assert diff["before"] == before
        assert diff["after"] == {**before, "role": "Система учёта"}
        assert diff["impacts"] == ["БП: " + process["name"]]
        for target, code in ((link["id"], 201), (other["id"], 422)):
            response = client.post(uri + "/comments", json={
                "anchor_kind": "business_link", "anchor_id": target, "body": "QA role review",
            })
            assert response.status_code == code, response.text

        def identity(role):
            username = role + uuid4().hex[:12]
            password = "Local-QA-only!" + uuid4().hex
            created(client, "/api/auth/users", {
                "username": username, "password": password, "role": role, "display_name": "QA decision user",
            })
            login = client.post("/api/auth/login", json={"username": username, "password": password})
            assert login.status_code == 200, login.text
            return {"Authorization": "Bearer " + login.json()["access_token"]}

        submitted = client.post(uri + "/submit", json={"expected_revision": saved["revision"]})
        assert submitted.status_code == 200, submitted.text
        reviewed = client.post(uri + "/review", headers=identity("business_owner"), json={
            "expected_revision": submitted.json()["revision"], "verdict": "approved",
        })
        assert reviewed.status_code == 200, reviewed.text
        published = client.post(uri + "/publish", headers=identity("architect"), json={
            "expected_revision": reviewed.json()["revision"],
        })
        assert published.status_code == 200, published.text
        assert published.json()["status"] == "published"
        assert published.json()["existing_changes"] == [diff]
        actual = {x["id"]: x for x in client.get("/api/business/system-links").json()}
        assert actual[link["id"]] == link and actual[other["id"]] == other


def test_business_link_scope_rejects_retargeted_deleted_and_edited_links():
    from uuid import UUID
    from app.main import ProcessSystem, SessionLocal
    for change in ("retarget", "delete", "role"):
        with TestClient(app, headers=ADMIN) as client:
            decision, _, link, other = business_link_scope(client)
            proposal = {"kind": "business_link", "id": link["id"], "action": "update",
                        "fields": {"role": "Proposed role"}}
            staged = put(client, decision, [proposal])
            assert staged.status_code == 200, staged.text
            with SessionLocal() as db:
                obj = db.get(ProcessSystem, UUID(link["id"]))
                if change == "retarget":
                    obj.system_id = UUID(other["system_id"])
                elif change == "delete":
                    db.delete(obj)
                else:
                    obj.role = "Registry changed"
                db.commit()
            saved = staged.json()
            rejected = put(client, saved, [proposal])
            assert rejected.status_code == 409, rejected.text
            uri = "/api/technical-decisions/" + decision["id"]
            submit = client.post(uri + "/submit", json={"expected_revision": saved["revision"]})
            assert submit.status_code == 409, submit.text
            assert client.get(uri).json()["existing_changes"] == saved["existing_changes"]


def test_existing_business_link_candidates_are_not_a_business_registry_bypass(monkeypatch):
    from app.access import ROLE_ACCESS
    with TestClient(app, headers=ADMIN) as client:
        decision, _, link, _ = business_link_scope(client)
        token = "local-test-role-business-layer-removal-fixture"
        monkeypatch.setitem(app.state.arch_hub_keys, token, "architect")
        monkeypatch.setitem(ROLE_ACCESS, "architect", {
            k: v for k, v in ROLE_ACCESS["architect"].items() if k != "business"
        })
        headers = {"Authorization": "Bearer " + token}
        draft = client.post("/api/technical-decisions", headers=headers, json={
            "title": "QA scoped metadata", "system_id": decision["system_id"],
        })
        assert draft.status_code == 201, draft.text
        assert "eligible_business_links" not in draft.json()
        revision = draft.json()
        rejected = client.put("/api/technical-decisions/" + revision["id"], headers=headers, json={
            "title": revision["title"], "expected_revision": revision["revision"],
            "existing_changes": [{"kind": "business_link", "id": link["id"], "action": "update",
                                  "fields": {"role": "Proposal"}}],
        })
        assert rejected.status_code == 403, rejected.text
