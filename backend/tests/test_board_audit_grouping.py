from uuid import uuid4

from fastapi.testclient import TestClient
from app.main import app

ADMIN_TOKEN = "qa-grouped-board-admin-token-123456789"
OTHER_TOKEN = "qa-grouped-board-other-token-123456789"
ADMIN = {"Authorization": f"Bearer {ADMIN_TOKEN}"}
OTHER = {"Authorization": f"Bearer {OTHER_TOKEN}"}


def grouping_setup(client):
    def api(method, path, *, status=200, headers=ADMIN, **kwargs):
        response = client.request(method, "/api/" + path, headers=headers, **kwargs)
        assert response.status_code == status, response.text
        return response.json()

    def create_system():
        return api("POST", "objects", status=201, json={
            "kind": "system", "name": f"QA-WORK-grouping-{uuid4()}",
        })["id"]

    return api, create_system


def test_grouping_preserves_raw_audit_and_is_filters(monkeypatch):
    monkeypatch.setitem(app.state._state, "arch_hub_keys", {ADMIN_TOKEN: "admin", OTHER_TOKEN: "admin"})
    with TestClient(app) as client:
        api, create_system = grouping_setup(client)
        a, b = create_system(), create_system()
        va, vb = str(uuid4()), str(uuid4())
        saved = api("POST", "board/commit", json={
            "reason": "QA-WORK grouped batch", "layout_system_id": a,
            "changes": [{"action": "create_vm", "id": vm, "system_id": system,
                         "name": "QA-WORK grouped component", "kind": "vm"}
                        for vm, system in [(va, a), (vb, b)]],
        })
        receipt = saved["layout_receipt"]
        assert receipt["audit_id"] == saved["audit_id"]
        assert all("_layout_receipt" not in change for change in saved["changes"])
        payload = {"positions": {va: {"x": 100, "y": 230}}, "commit_receipt": receipt}

        def history(**params):
            return api("GET", "board/audit", params=params)

        assert len(history(grouped="true", system_id=a)) == 1
        api("PUT", f"board/layout/{a}", json=payload)
        raw = history(system_id=a)
        assert len(raw) == 2 and raw[1]["id"] == saved["audit_id"]
        assert all(not key.startswith("_layout_") for row in raw for change in row["changes"] for key in change)
        assert receipt["proof"] not in str(history())
        grouped = history(grouped="true", system_id=a, limit=1)
        assert len(grouped) == 1
        assert grouped[0]["audit_ids"] == [raw[1]["id"], raw[0]["id"]]
        assert [(item["action"], item["id"]) for item in grouped[0]["changes"]] == [
            ("create_vm", va), ("update_layout", va),
        ]
        in_b = history(grouped="true", system_id=b, limit=1)
        assert "audit_ids" not in in_b[0]
        assert [item["id"] for item in in_b[0]["changes"]] == [vb]
        all_groups = history(grouped="true", limit=1)
        assert all_groups[0]["audit_ids"] == grouped[0]["audit_ids"]
        assert [item["id"] for item in all_groups[0]["changes"]] == [va, vb, va]
        assert history(system_id=a) == raw

        api("PUT", f"board/layout/{a}", json=payload)  # exact no-op retry
        assert history(system_id=a) == raw
        payload["positions"][va]["x"] += 10
        api("PUT", f"board/layout/{a}", status=409, json=payload)
        assert history(system_id=a) == raw
        assert api("GET", f"board/layout/{a}")["positions"][va]["x"] == 100
        del payload["commit_receipt"]
        api("PUT", f"board/layout/{a}", json=payload)
        records = history(grouped="true", system_id=a, limit=2)
        assert len(records) == 2 and "audit_ids" not in records[0]
        assert records[1]["audit_ids"] == grouped[0]["audit_ids"]


def test_wrong_receipt_leaves_layout_and_committed_registry_independent(monkeypatch):
    monkeypatch.setitem(app.state._state, "arch_hub_keys", {ADMIN_TOKEN: "admin", OTHER_TOKEN: "admin"})
    with TestClient(app) as client:
        api, create_system = grouping_setup(client)
        a, b = create_system(), create_system()
        vm = str(uuid4())
        batch = api("POST", "board/commit", json={
            "reason": "QA-WORK other scope", "layout_system_id": a,
            "changes": [{"action": "create_vm", "id": vm, "system_id": a,
                         "name": "QA-WORK component", "kind": "vm"}],
        })
        receipt = batch["layout_receipt"]
        data = {"positions": {vm: {"x": 7, "y": 10}}, "commit_receipt": receipt}
        api("PUT", f"board/layout/{b}", json=data, status=409)
        api("PUT", f"board/layout/{a}", json=data, status=409, headers=OTHER)
        api("PUT", f"board/layout/{a}", json={**data, "commit_receipt": {**receipt, "proof": "a" * 43}}, status=409)
        api("PUT", f"board/layout/{a}", json={**data, "positions": {str(uuid4()): {"x": 7, "y": 10}}}, status=422)
        assert api("GET", f"board/layout/{a}")["positions"] == {}
        assert api("GET", f"board/layout/{b}")["positions"] == {}
        assert any(entry["id"] == vm for entry in api("GET", "infra"))
        raw = api("GET", "board/audit", params={"system_id": a, "grouped": "true"})
        assert len(raw) == 1 and raw[0]["id"] == batch["audit_id"]
        assert "audit_ids" not in raw[0]
        api("PUT", f"board/layout/{a}", json=data)
        assert len(api("GET", "board/audit", params={"system_id": a, "grouped": "true"})[0]["audit_ids"]) == 2


def test_overlapping_saves_group_only_matching_receipts(monkeypatch):
    monkeypatch.setitem(app.state._state, "arch_hub_keys", {ADMIN_TOKEN: "admin"})
    with TestClient(app) as client:
        api, create_system = grouping_setup(client)
        system = create_system()
        vm_ids = [str(uuid4()), str(uuid4())]
        commits = [
            api("POST", "board/commit", json={
                "reason": f"QA-WORK parallel {i}", "layout_system_id": system,
                "changes": [{"action": "create_vm", "id": vm, "system_id": system,
                             "name": f"QA-WORK VM {i}", "kind": "vm"}],
            })
            for i, vm in enumerate(vm_ids)
        ]
        # Finish the more recent save before finishing the older one.
        positions = {}
        for i in [1, 0]:
            positions[vm_ids[i]] = {"x": i * 300, "y": 80}
            api("PUT", f"board/layout/{system}", json={
                "positions": positions, "commit_receipt": commits[i]["layout_receipt"],
            })
        rows = api("GET", "board/audit", params={"system_id": system, "grouped": "true", "limit": 2})
        by_id = {row["id"]: row for row in rows}
        assert set(by_id) == {item["audit_id"] for item in commits}
        for i, vm in enumerate(vm_ids):
            event = by_id[commits[i]["audit_id"]]
            assert len(event["audit_ids"]) == 2
            assert [(change["action"], change["id"]) for change in event["changes"]] == [
                ("create_vm", vm), ("update_layout", vm),
            ]


def test_linked_placement_scopes_only_the_exact_global_network(monkeypatch):
    monkeypatch.setitem(app.state._state, "arch_hub_keys", {ADMIN_TOKEN: "admin"})
    with TestClient(app) as client:
        api, create_system = grouping_setup(client)
        a, b = create_system(), create_system()
        placed, not_placed = str(uuid4()), str(uuid4())
        batch = api("POST", "board/commit", json={
            "reason": "QA-WORK global networks", "layout_system_id": a,
            "changes": [{"action": "create_network", "id": identifier, "kind": "vrf",
                         "name": "QA-WORK network " + identifier}
                        for identifier in [placed, not_placed]],
        })
        rectangle = "network:" + placed
        api("PUT", f"board/layout/{a}", json={
            "positions": {rectangle: {"x": 20, "y": 30, "width": 500, "height": 380}},
            "commit_receipt": batch["layout_receipt"],
        })
        grouped = api("GET", "board/audit", params={"system_id": a, "grouped": "true"})
        assert len(grouped) == 1 and grouped[0]["id"] == batch["audit_id"]
        assert [(op["action"], op["id"]) for op in grouped[0]["changes"]] == [
            ("create_network", placed), ("update_layout", rectangle),
        ]
        assert api("GET", "board/audit", params={"system_id": b, "grouped": "true"}) == []
        raw = api("GET", "board/audit", params={"system_id": a})
        assert len(raw) == 1 and raw[0]["id"] != batch["audit_id"]
