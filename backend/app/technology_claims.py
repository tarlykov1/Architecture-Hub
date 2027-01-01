"""Read-only reconciliation of explicit, source-reported technology facts.

Keep the newest *non-empty* claim per source and field, including contradictory
values with identical timestamps. Never infer identity from a name or promote
an observation to a verified passport fact. No external monitoring requests.
"""
from collections import defaultdict
from datetime import datetime, timedelta, timezone


def utc(value):
    return value.replace(tzinfo=timezone.utc) if value.tzinfo is None else value.astimezone(timezone.utc)


def technology_claims(technologies, observations, sources, links, now=None):
    now = now or datetime.now(timezone.utc)
    tech = {item.id: item for item in technologies}
    monitors = {source.id: source for source in sources}
    approved = {(link.source_id, link.target_type, link.target_id) for link in links
                if link.relation_kind == "monitors"}
    latest = defaultdict(list)
    for observation in observations:
        item = tech.get(observation.technology_id)
        if item is None or observation.system_id != item.system_id:
            continue
        at = utc(observation.observed_at)
        for field, value in (("version", observation.observed_version.strip()),
                             ("reachable", observation.reachable)):
            if value is None or value == "":
                continue
            key = (item.id, observation.source_id, field)
            saved = latest[key]
            if not saved or at > saved[0][0]:
                latest[key] = [(at, value, observation.id)]
            elif at == saved[0][0]:
                # Identical same-time repetitions do not manufacture a conflict.
                same = next((i for i, row in enumerate(saved) if row[1] == value), None)
                if same is None:
                    saved.append((at, value, observation.id))
                elif str(observation.id) < str(saved[same][2]):
                    saved[same] = (at, value, observation.id)
    grouped = defaultdict(list)
    for (tech_id, source_id, field), rows in latest.items():
        item = tech[tech_id]
        source = monitors.get(source_id)
        linked = ((source_id, "system", item.system_id) in approved or
                  (item.component_id is not None and (source_id, "component", item.component_id) in approved))
        active = bool(source and source.enabled and linked)
        for at, value, observation_id in rows:
            fresh = now - timedelta(days=7) <= at <= now + timedelta(minutes=5)
            grouped[tech_id].append({"field": field, "value": value, "source_id": str(source_id),
                "source_name": source.name if source else "", "observation_id": str(observation_id),
                "observed_at": at.isoformat(), "active": active, "fresh": fresh})
    result = {}
    for item in tech.values():
        claims = sorted(grouped[item.id], key=lambda row: (row["field"], row["source_name"].casefold(),
                        row["source_id"], str(row["value"]), row["observation_id"]))
        versions = {row["value"] for row in claims if row["field"] == "version" and row["active"] and row["fresh"]}
        reachability = {row["value"] for row in claims if row["field"] == "reachable" and row["active"] and row["fresh"]}
        result[str(item.id)] = {"claims": claims, "version_disagreement": len(versions) > 1,
            "reachability_disagreement": len(reachability) > 1,
            "passport_disagreement": bool(item.version.strip() and any(v != item.version.strip() for v in versions))}
    return result


def system_claim_coverage(technologies, claims):
    """Count each registered technology once by its exact owning system.

    Coverage means at least one active fresh nonblank field, not confirmation
    or complete scrutiny. No claims and no registered technologies are distinct.
    The conflict count includes disagreements with the declared passport value.
    """
    totals = defaultdict(lambda: {"registered": 0, "observed": 0, "conflicting": 0})
    for item in technologies:
        summary = totals[str(item.system_id)]
        summary["registered"] += 1
        entry = claims[str(item.id)]
        if any(c["active"] and c["fresh"] for c in entry["claims"]):
            summary["observed"] += 1
        if any(entry[key] for key in ("version_disagreement", "reachability_disagreement",
                                      "passport_disagreement")):
            summary["conflicting"] += 1
    return dict(totals)
