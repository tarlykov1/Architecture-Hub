"""Read-only, permission-scoped architecture dossier from canonical registers."""
from __future__ import annotations

import hashlib
import re
from datetime import datetime, timezone
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import JSONResponse
from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from .access import ROLE_ACCESS
from .main import (ArchitectureObject, InfrastructureItem, DataFlow, NetworkInterface,
                   NetworkSegment, CmdbRecord, BusinessProcess, ProcessSystem,
                   Relation, SystemTechnology, db_session, _catalog_classes)
from .process_passports import ProcessPassport
from .knowledge import KnowledgeLink

router = APIRouter(prefix="/api/systems", tags=["systems"])


def cell(value) -> str:
    """Plain text in Markdown: neutralize explicit Markdown and HTML syntax."""
    if value is None or value == "":
        return "—"
    text = " ".join(str(value).split())
    # Character references render literal Markdown punctuation rather than
    # permitting table delimiters, links, images, raw HTML or heading syntax.
    return re.sub(r"[&<>\\|`\[\]!*_#~()]", lambda match: f"&#{ord(match[0])};", text)


def table(lines: list[str], title: str, headers: list[str], rows: list[list]):
    lines.extend(["", "## " + title, ""])
    if not rows:
        lines.append("Нет записей в доступном реестре. Это не подтверждает их отсутствие в инфраструктуре.")
        return
    lines.extend(["| " + " | ".join(headers) + " |",
                  "| " + " | ".join(["---"] * len(headers)) + " |"])
    lines.extend("| " + " | ".join(cell(value) for value in row) + " |" for row in rows)


def denied(lines: list[str], name: str):
    lines.extend(["", "## " + name, "", "Не включено: недостаточно прав на чтение соответствующего реестра."])


def timestamp(value: datetime | None):
    if not value:
        return None
    return (value if value.tzinfo else value.replace(tzinfo=timezone.utc)).isoformat()


@router.get("/{system_id}/architecture-document")
def architecture_document(system_id: UUID, request: Request, db: Session = Depends(db_session)):
    role = getattr(request.state, "role", None)
    def can_read(layer: str):
        return role is None or ROLE_ACCESS.get(role, {}).get(layer) in ("read", "write")

    if not can_read("systems"):
        raise HTTPException(403, "System register access required")
    connection = db.connection()
    # SQLite's legacy transaction mode does not start a DB read transaction
    # on SELECT. Hold a coherent read snapshot for the dossier, without writes.
    if connection.dialect.name == "sqlite" and not connection.connection.driver_connection.in_transaction:
        connection.exec_driver_sql("BEGIN")
    system = db.get(ArchitectureObject, system_id)
    if not system or system.kind != "system":
        raise HTTPException(404, "Information system not found")
    lines = ["# Архитектурное описание ИС: " + cell(system.name), "",
             "Снимок зарегистрированной архитектуры. Не является актом внедрения, "
             "результатом сканирования или утверждением фактической доступности.",
             "", "## Паспорт ИС", "",
             "- Канонический ID: " + str(system.id),
             "- Статус реестра: " + cell(system.status),
             "- Назначение: " + cell(system.description),
             "- Источник паспорта: реестр Architecture Hub."]
    items = (db.scalars(select(InfrastructureItem).where(InfrastructureItem.system_id==system.id)
                         .order_by(InfrastructureItem.name,InfrastructureItem.id)).all()
             if can_read("infrastructure") else [])
    local_ids = select(InfrastructureItem.id).where(InfrastructureItem.system_id==system.id)
    def by_ids(model, column, keys):
        # SQLite deployments may limit bind variables; use bounded batches.
        keys = sorted(set(keys), key=str)
        return {getattr(row,column.key):row for index in range(0,len(keys),250)
                for row in db.scalars(select(model).where(column.in_(keys[index:index+250])))}
    classes = {entry["id"]: entry["revision"] for entry in _catalog_classes(db)}
    system_ci = "system:"+str(system.id)
    records = by_ids(CmdbRecord,CmdbRecord.ci_id,[system_ci,*["component:"+str(item.id) for item in items]])
    def metadata(ci_id: str, ci_class: str):
        record = records.get(ci_id)
        if not record:
            return [0, "architecture_hub", "unverified", None]
        effective = ("unverified" if record.verification_status == "verified"
                     and record.schema_revision != classes.get(ci_class, 0)
                     else record.verification_status)
        return [record.revision, record.source_system, effective, timestamp(record.verified_at)]
    if system_record := records.get(system_ci):
        lines.extend(["- Жизненный цикл КЕ: "+cell(system_record.lifecycle),
                      "- Владелец: "+cell(system_record.owner),
                      "- Технический ответственный: "+cell(system_record.technical_owner),
                      "- Критичность: "+cell(system_record.criticality)])
    labels = ["Ревизия КЕ", "Источник КЕ", "Проверка КЕ", "Последняя проверка"]
    table(lines, "Достоверность паспорта", ["ID КЕ", *labels],
          [["system:"+str(system.id), *metadata("system:"+str(system.id), "application")]])

    # Logical relations are visible to system readers; retain orientation and
    # kind, but do not turn an ordinary integration into confirmed dependency.
    relations = db.scalars(select(Relation).where(or_(Relation.source_id==system.id,
        Relation.target_id==system.id)).order_by(Relation.id)).all()
    table(lines, "Логические связи ИС", ["ID связи","Источник (ID)","Получатель (ID)","Тип","Источник сведений"],
          [[r.id,r.source_id,r.target_id,r.kind,"Реестр логических связей; не проверка трафика"] for r in relations])

    if can_read("infrastructure"):
        table(lines,"Компоненты и размещение",["ID компонента","Название","Тип","Родитель (ID)","Контур",*labels],[
            [item.id,item.name,item.kind,item.parent_id,
             (item.details or {}).get("environment") if isinstance((item.details or {}).get("environment"),str) else None,
             *metadata("component:"+str(item.id),item.kind)] for item in items])
    else:
        denied(lines,"Компоненты и размещение")

    if can_read("infrastructure") and can_read("flows"):
        flows = db.scalars(select(DataFlow).where(or_(DataFlow.source_id.in_(local_ids),DataFlow.target_id.in_(local_ids)))
                           .order_by(DataFlow.name,DataFlow.id)).all()
        endpoints=by_ids(InfrastructureItem,InfrastructureItem.id,[key for flow in flows for key in (flow.source_id,flow.target_id)])
        def endpoint(key):
            row = endpoints.get(key)
            return f"{row.name} ({row.id})" if row else f"Не найден ({key})"
        table(lines,"Технические потоки",["ID потока","Название","Источник","Получатель","Протокол","Порт","Достоверность","Источник сведений"],[
            [flow.id,flow.name,endpoint(flow.source_id),endpoint(flow.target_id),
             flow.protocol,flow.port,flow.verification,"Реестр потоков"] for flow in flows])
    else:
        denied(lines,"Технические потоки")

    if can_read("infrastructure") and can_read("networks"):
        nics = db.scalars(select(NetworkInterface).where(NetworkInterface.item_id.in_(local_ids))
                          .order_by(NetworkInterface.name,NetworkInterface.id)).all()
        segments=by_ids(NetworkSegment,NetworkSegment.id,[key for nic in nics for key in (nic.zone_id,nic.vlan_id,nic.vrf_id) if key])
        def segment(key):
            row=segments.get(key)
            return f"{row.name} ({row.id}; {row.verification})" if row else (f"Не найден ({key})" if key else None)
        table(lines,"Интерфейсы и сегменты",["ID NIC","Компонент (ID)","Интерфейс","IP","Зона","VLAN","VRF"],[
            [nic.id,nic.item_id,nic.name,nic.ip_address,segment(nic.zone_id),segment(nic.vlan_id),segment(nic.vrf_id)]
            for nic in nics])
    else:
        denied(lines,"Интерфейсы и сегменты")

    if can_read("business"):
        links=db.execute(select(ProcessSystem,BusinessProcess).join(BusinessProcess,
            BusinessProcess.id==ProcessSystem.process_id).where(ProcessSystem.system_id==system.id)
            .order_by(BusinessProcess.name,ProcessSystem.id)).all()
        rows=[]
        passports=by_ids(ProcessPassport,ProcessPassport.process_id,[process.id for _,process in links])
        for link,process in links:
            passport=passports.get(process.id)
            rows.append([link.id,process.id,process.name,link.role,passport.revision if passport else 0,
                         passport.status if passport else "Не зарегистрирован",
                         "Реестр связей ИС с БП"])
        table(lines,"Бизнес-процессы",["ID связи","ID процесса","Процесс","Роль ИС","Ревизия паспорта","Статус паспорта","Источник"],rows)
    else:
        denied(lines,"Бизнес-процессы")

    tech=db.scalars(select(SystemTechnology).where(SystemTechnology.system_id==system.id)
                    .order_by(SystemTechnology.name,SystemTechnology.id)).all()
    table(lines,"Технологический стек",["ID записи","Технология","Версия","Среда","Статус","Достоверность","Источник"],[
        [item.id,item.name,item.version,item.environment,item.lifecycle,item.verification,item.source] for item in tech])
    if can_read("knowledge"):
        links=db.scalars(select(KnowledgeLink).where(KnowledgeLink.entity_type=="system",
            KnowledgeLink.entity_id==system.id).order_by(KnowledgeLink.title,KnowledgeLink.id)).all()
        table(lines,"Документация Wiki.js",["ID связи","Статья","ID страницы Wiki.js","Отношение"],[
            [link.id,link.title,link.wiki_page_id,link.relation_type] for link in links])
    else:
        denied(lines,"Документация Wiki.js")

    lines.extend(["","## Границы снимка","",
                  "Не включаются произвольные атрибуты, заметки, коммерческие условия, специальные поля секретов и значения передаваемых данных. Перед передачей проверьте свободные тексты и адреса.",
                  "Ревизии КЕ и паспортов не являются общей версией всей базы. Отпечаток относится только к видимому содержимому."])
    body="\n".join(lines)+"\n"
    fingerprint=hashlib.sha256(body.encode("utf-8")).hexdigest()
    generated=datetime.now(timezone.utc).isoformat()
    document=body+f"\n---\nСформировано (UTC): {generated}\n\nSHA-256 содержимого до служебного блока: `{fingerprint}`\n"
    return JSONResponse({"system_id":str(system.id),"generated_at":generated,"fingerprint":fingerprint,"markdown":document},
                        headers={"Cache-Control":"private, no-store"})
