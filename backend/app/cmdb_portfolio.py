"""Explicit portfolio assessment on the versioned CMDB metadata overlay.

No inferred fit, redundancy, or lifecycle from legacy names, statuses, paths
or process links. A field with incompatible semantics is unavailable rather
than reinterpreted. The optional schema template does not update CI values.
"""
from __future__ import annotations

from typing import Any

PORTFOLIO_FIELDS = (
    {"key": "portfolio_technical_fit", "label": "Техническое соответствие",
     "type": "choice", "options": ["Соответствует", "Частично соответствует", "Не соответствует"]},
    {"key": "portfolio_functional_fit", "label": "Функциональное соответствие",
     "type": "choice", "options": ["Соответствует", "Частично соответствует", "Не соответствует"]},
    {"key": "portfolio_redundancy", "label": "Дублирование функций",
     "type": "choice", "options": ["Не выявлено", "Возможное дублирование", "Подтверждённое дублирование"]},
)


def portfolio_schema(definition: dict[str, Any]) -> dict[str, Any]:
    existing = {field["key"]: field for field in definition["fields"]}
    fields = []
    for field in PORTFOLIO_FIELDS:
        current = existing.get(field["key"])
        if not definition["enabled"]:
            state = "disabled"
        elif current is None:
            state = "missing"
        elif (current.get("type") == field["type"]
              and current.get("label") == field["label"]
              and set(current.get("options", [])) == set(field["options"])):
            state = "ready"
        else:
            state = "conflict"
        fields.append({**field, "state": state})
    missing = sum(field["state"] == "missing" for field in fields)
    can_install = (definition["enabled"] and missing > 0
                   and not any(field["state"] == "conflict" for field in fields)
                   and len(existing) + missing <= 30)
    return {"revision": definition["revision"], "enabled": definition["enabled"],
            "fields": fields, "can_install": can_install}


def portfolio_row(system: Any, metadata: dict[str, Any], schema: dict[str, Any]) -> dict[str, Any]:
    values = metadata["custom_values"]
    assessed = {}
    for field in schema["fields"]:
        value = values.get(field["key"])
        assessed[field["key"]] = value if field["state"] == "ready" and value in field["options"] else None
    lifecycle = metadata["lifecycle"] if metadata["lifecycle"] in {
        "planned", "active", "maintenance", "retired"} else None
    criticality = metadata["criticality"] if metadata["criticality"] in {
        "low", "medium", "high", "critical"} else None
    fields = {"lifecycle": lifecycle, "criticality": criticality, **assessed}
    missing = [key for key, value in fields.items() if value is None]
    verified = bool(metadata["verification_status"] == "verified"
                    and metadata["schema_revision"] == schema["revision"]
                    and metadata["verified_at"] and schema["enabled"])
    return {"ci_id": "system:" + str(system.id), "name": system.name, **fields,
            "missing": missing, "complete": not missing, "verified": verified,
            "verified_at": metadata["verified_at"], "revision": metadata["revision"]}
