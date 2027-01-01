from __future__ import annotations

import os
import base64
import binascii
import hashlib
import secrets
import json
from contextlib import asynccontextmanager
import re
import ipaddress
from datetime import date, datetime, timedelta, timezone
from typing import Any, Literal
from uuid import UUID, uuid4, uuid5

from fastapi import Depends, FastAPI, HTTPException, Query, Request
from fastapi.responses import JSONResponse
from fastapi.encoders import jsonable_encoder
from .access import access_middleware, configured_keys, ROLE_ACCESS
from .password_auth import configured_password_auth, check_password, issue_session, issue_user_session, login_allowed, record_login_attempt, SESSION_SECONDS, make_password_hash
from .cmdb import ci_graph, potential_impact, CI_CLASSES, FLOW_CI_CLASS, NETWORK_SEGMENT_CI_CLASS, SEGMENT_KINDS, LIFECYCLE_STATES, LIFECYCLE_TRANSITIONS, CRITICALITY_LEVELS, VERIFICATION_STATES
from .cmdb_catalog import validate_class_schema, validate_custom_values, missing_required, assess_relation, RELATION_KINDS
from .cmdb_portfolio import PORTFOLIO_FIELDS, portfolio_schema, portfolio_row
from .architecture_metamodel import get_logical_relation_types, logical_relation_validation_error, summarize_legacy_relations
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator
from sqlalchemy import Date, DateTime, ForeignKey, JSON, String, Uuid, Index, Boolean, UniqueConstraint, create_engine, select, update, text as sql_text
from sqlalchemy.orm import DeclarativeBase, Mapped, Session, mapped_column, sessionmaker
from sqlalchemy.exc import IntegrityError

DATABASE_URL = os.getenv("DATABASE_URL", "sqlite:///./architecture_hub.db")
engine = create_engine(DATABASE_URL, pool_pre_ping=True, connect_args={"check_same_thread": False} if DATABASE_URL.startswith("sqlite") else {})
SessionLocal = sessionmaker(bind=engine)


class Base(DeclarativeBase):
    pass


class AuthUser(Base):
    """Named Architecture Hub account; hashed verifier only, never plaintext."""
    __tablename__ = "auth_users"
    id: Mapped[UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid4)
    username: Mapped[str] = mapped_column(String(64), unique=True, index=True, nullable=False)
    display_name: Mapped[str] = mapped_column(String(120), default="")
    password_hash: Mapped[str] = mapped_column(String(255), nullable=False)
    role: Mapped[str] = mapped_column(String(32), nullable=False, default="viewer")
    enabled: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    session_version: Mapped[int] = mapped_column(nullable=False, default=1)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=lambda: datetime.now(timezone.utc))


class ArchitectureObject(Base):
    __tablename__ = "objects"
    id: Mapped[UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid4)
    kind: Mapped[str] = mapped_column(String(60), default="system")
    name: Mapped[str] = mapped_column(String(250), index=True)
    description: Mapped[str] = mapped_column(String(4000), default="")
    status: Mapped[str] = mapped_column(String(40), default="active")
    attributes: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)


class SystemContract(Base):
    """Commercial agreement about an IS; no passwords, licence keys or documents stored."""
    __tablename__ = "system_contracts"
    id: Mapped[UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid4)
    system_id: Mapped[UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("objects.id", ondelete="CASCADE"), index=True, nullable=False)
    title: Mapped[str] = mapped_column(String(250), nullable=False)
    contract_number: Mapped[str] = mapped_column(String(120), default="")
    agreement_type: Mapped[str] = mapped_column(String(32), default="purchase")
    vendor: Mapped[str] = mapped_column(String(250), default="")
    contractor: Mapped[str] = mapped_column(String(250), default="")
    start_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    end_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    renewal_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    automatic_renewal: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    notice_days: Mapped[int | None] = mapped_column(nullable=True)
    support_level: Mapped[str] = mapped_column(String(120), default="")
    support_window: Mapped[str] = mapped_column(String(120), default="")
    sla_response_hours: Mapped[float | None] = mapped_column(nullable=True)
    sla_availability_percent: Mapped[float | None] = mapped_column(nullable=True)
    support_contact: Mapped[str] = mapped_column(String(250), default="")
    notes: Mapped[str] = mapped_column(String(2000), default="")


class SystemLicense(Base):
    """A licensed entitlement; multiple rows may reference a single contract."""
    __tablename__ = "system_licenses"
    id: Mapped[UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid4)
    system_id: Mapped[UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("objects.id", ondelete="CASCADE"), index=True, nullable=False)
    contract_id: Mapped[UUID | None] = mapped_column(Uuid(as_uuid=True), ForeignKey("system_contracts.id"), index=True, nullable=True)
    product: Mapped[str] = mapped_column(String(250), nullable=False)
    license_type: Mapped[str] = mapped_column(String(36), default="named")
    quantity: Mapped[int] = mapped_column(nullable=False, default=1)
    valid_from: Mapped[date | None] = mapped_column(Date, nullable=True)
    valid_until: Mapped[date | None] = mapped_column(Date, nullable=True)
    notes: Mapped[str] = mapped_column(String(2000), default="")


class SystemTechnology(Base):
    """A technology/version deployed in one IS or one of its existing components.

    These records are descriptive and never create VMs, data flows, or software
    installations. Different versions in different environments remain separate.
    """
    __tablename__ = "system_technologies"
    id: Mapped[UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid4)
    system_id: Mapped[UUID] = mapped_column(
        Uuid(as_uuid=True), ForeignKey("objects.id", ondelete="CASCADE"), index=True, nullable=False)
    component_id: Mapped[UUID | None] = mapped_column(
        Uuid(as_uuid=True), ForeignKey("infrastructure_items.id"), index=True, nullable=True)
    name: Mapped[str] = mapped_column(String(250), nullable=False)
    category: Mapped[str] = mapped_column(String(36), nullable=False, default="other")
    version: Mapped[str] = mapped_column(String(120), nullable=False, default="")
    environment: Mapped[str] = mapped_column(String(24), nullable=False, default="unknown")
    vendor: Mapped[str] = mapped_column(String(250), nullable=False, default="")
    lifecycle: Mapped[str] = mapped_column(String(24), nullable=False, default="unknown")
    support_end_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    verification: Mapped[str] = mapped_column(String(24), nullable=False, default="unverified")
    source: Mapped[str] = mapped_column(String(500), nullable=False, default="")
    notes: Mapped[str] = mapped_column(String(2000), nullable=False, default="")


class SystemTechnologyObservation(Base):
    """Append-only, source-reported observation. Not evidence that Hub scanned a host."""
    __tablename__ = "system_technology_observations"
    id: Mapped[UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid4)
    system_id: Mapped[UUID] = mapped_column(
        Uuid(as_uuid=True), ForeignKey("objects.id", ondelete="CASCADE"), index=True, nullable=False)
    technology_id: Mapped[UUID] = mapped_column(
        Uuid(as_uuid=True), ForeignKey("system_technologies.id", ondelete="CASCADE"), index=True, nullable=False)
    source_id: Mapped[UUID] = mapped_column(
        Uuid(as_uuid=True), ForeignKey("monitoring_sources.id"), index=True, nullable=False)
    observed_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    observed_version: Mapped[str] = mapped_column(String(120), default="", nullable=False)
    reachable: Mapped[bool | None] = mapped_column(Boolean, nullable=True)
    notes: Mapped[str] = mapped_column(String(1000), default="", nullable=False)


class Relation(Base):
    __tablename__ = "relations"
    id: Mapped[UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid4)
    source_id: Mapped[UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("objects.id", ondelete="CASCADE"))
    target_id: Mapped[UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("objects.id", ondelete="CASCADE"))
    kind: Mapped[str] = mapped_column(String(60), default="integrates_with")
    description: Mapped[str] = mapped_column(String(4000), default="")


class Diagram(Base):
    __tablename__ = "diagrams"
    id: Mapped[UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid4)
    name: Mapped[str] = mapped_column(String(250))
    positions: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc))



class ArchitectureLayerRegion(Base):
    """Editable visual geometry for an existing business or network group."""
    __tablename__ = "architecture_layer_regions"
    group_key: Mapped[str] = mapped_column(String(130), primary_key=True)
    x: Mapped[float] = mapped_column(nullable=False)
    y: Mapped[float] = mapped_column(nullable=False)
    width: Mapped[float] = mapped_column(nullable=False)
    height: Mapped[float] = mapped_column(nullable=False)
    color: Mapped[str] = mapped_column(String(7), nullable=False)
    opacity: Mapped[float] = mapped_column(nullable=False, default=0.22)
    revision: Mapped[int] = mapped_column(nullable=False, default=1)
    members: Mapped[list[str]] = mapped_column(JSON, nullable=False, default=list)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc))


class BoardLayout(Base):
    """Saved component coordinates for one IS, independent of technical connections."""
    __tablename__ = "board_layouts"
    system_id: Mapped[UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("objects.id", ondelete="CASCADE"), primary_key=True)
    positions: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc))



class TechnicalDecision(Base):
    """Isolated proposed architecture; publishing does NOT alter live CMDB."""
    __tablename__ = "technical_decisions"
    id: Mapped[UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid4)
    title: Mapped[str] = mapped_column(String(250), nullable=False)
    description: Mapped[str] = mapped_column(String(4000), default="", nullable=False)
    system_id: Mapped[UUID] = mapped_column(
        Uuid(as_uuid=True), ForeignKey("objects.id"), index=True, nullable=False)
    status: Mapped[str] = mapped_column(String(30), default="draft", nullable=False)
    author: Mapped[str] = mapped_column(String(120), nullable=False)
    revision: Mapped[int] = mapped_column(default=1, nullable=False)
    base_hash: Mapped[str] = mapped_column(String(64), default="", nullable=False)
    proposed_vms: Mapped[list[dict[str, Any]]] = mapped_column(JSON, default=list, nullable=False)
    proposed_flows: Mapped[list[dict[str, Any]]] = mapped_column(JSON, default=list, nullable=False)
    required_services: Mapped[list[str]] = mapped_column(JSON, default=lambda: ["engineer", "security"], nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=lambda: datetime.now(timezone.utc), nullable=False)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=lambda: datetime.now(timezone.utc), nullable=False)
    published_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class TechnicalDecisionComment(Base):
    __tablename__ = "technical_decision_comments"
    id: Mapped[UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid4)
    decision_id: Mapped[UUID] = mapped_column(
        Uuid(as_uuid=True), ForeignKey("technical_decisions.id", ondelete="CASCADE"), index=True, nullable=False)
    actor: Mapped[str] = mapped_column(String(120), nullable=False)
    body: Mapped[str] = mapped_column(String(2000), nullable=False)
    anchor_kind: Mapped[str] = mapped_column(String(20), default="decision", nullable=False)
    anchor_id: Mapped[str] = mapped_column(String(100), default="", nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=lambda: datetime.now(timezone.utc), nullable=False)


class TechnicalDecisionReview(Base):
    __tablename__ = "technical_decision_reviews"
    id: Mapped[UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid4)
    decision_id: Mapped[UUID] = mapped_column(
        Uuid(as_uuid=True), ForeignKey("technical_decisions.id", ondelete="CASCADE"), index=True, nullable=False)
    revision: Mapped[int] = mapped_column(nullable=False)
    service: Mapped[str] = mapped_column(String(30), nullable=False)
    actor: Mapped[str] = mapped_column(String(120), nullable=False)
    verdict: Mapped[str] = mapped_column(String(30), nullable=False)
    note: Mapped[str] = mapped_column(String(2000), default="", nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=lambda: datetime.now(timezone.utc), nullable=False)


class InfrastructureItem(Base):
    __tablename__ = "infrastructure_items"
    id: Mapped[UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid4)
    system_id: Mapped[UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("objects.id"), index=True)
    parent_id: Mapped[UUID | None] = mapped_column(Uuid(as_uuid=True), ForeignKey("infrastructure_items.id"), nullable=True)
    kind: Mapped[str] = mapped_column(String(50))
    name: Mapped[str] = mapped_column(String(250))
    description: Mapped[str] = mapped_column(String(4000), default="")
    details: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)



class CmdbRecord(Base):
    """Versioned configuration metadata layered over canonical registry records."""
    __tablename__ = "cmdb_records"
    ci_id: Mapped[str] = mapped_column(String(90), primary_key=True)
    lifecycle: Mapped[str] = mapped_column(String(30), default="unknown")
    owner: Mapped[str] = mapped_column(String(180), default="")
    technical_owner: Mapped[str] = mapped_column(String(180), default="")
    criticality: Mapped[str] = mapped_column(String(24), default="unknown")
    source_system: Mapped[str] = mapped_column(String(120), default="architecture_hub")
    source_record_id: Mapped[str] = mapped_column(String(180), default="")
    verification_status: Mapped[str] = mapped_column(String(24), default="unverified")
    verified_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    evidence: Mapped[str] = mapped_column(String(2000), default="")
    notes: Mapped[str] = mapped_column(String(2000), default="")
    custom_values: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)
    schema_revision: Mapped[int] = mapped_column(default=0)
    revision: Mapped[int] = mapped_column(default=1)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc))


# Unique identity in a federated source. Empty IDs are not identities.
Index('ux_cmdb_external_identity', CmdbRecord.source_system, CmdbRecord.source_record_id,
      unique=True, sqlite_where=sql_text("source_record_id <> ''"),
      postgresql_where=sql_text("source_record_id <> ''"))




class CmdbClassPolicy(Base):
    """Editable schema overlay. Built-in definitions are fallback, never copied."""
    __tablename__ = "cmdb_class_policies"
    id: Mapped[str] = mapped_column(String(50), primary_key=True)
    label: Mapped[str] = mapped_column(String(120))
    layer: Mapped[str] = mapped_column(String(30))
    required: Mapped[list[str]] = mapped_column(JSON, default=list)
    fields: Mapped[list[dict[str, Any]]] = mapped_column(JSON, default=list)
    enabled: Mapped[bool] = mapped_column(Boolean, default=True)
    revision: Mapped[int] = mapped_column(default=1)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc))


class CmdbRelationshipRule(Base):
    """Opt-in directed validation per relation kind and CI source class."""
    __tablename__ = "cmdb_relationship_rules"
    __table_args__ = (UniqueConstraint("relation_kind", "source_class", "target_class",
                                      name="uq_cmdb_relation_classes"),)
    id: Mapped[UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid4)
    relation_kind: Mapped[str] = mapped_column(String(60))
    source_class: Mapped[str] = mapped_column(String(50))
    target_class: Mapped[str] = mapped_column(String(50))
    mode: Mapped[str] = mapped_column(String(20), default="advisory")
    enabled: Mapped[bool] = mapped_column(Boolean, default=True)
    description: Mapped[str] = mapped_column(String(1000), default="")
    revision: Mapped[int] = mapped_column(default=1)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc))



class CmdbSchemaAudit(Base):
    """Every catalog edit records the policy difference and reason."""
    __tablename__ = "cmdb_schema_audit"
    id: Mapped[UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid4)
    resource_kind: Mapped[str] = mapped_column(String(20))
    resource_id: Mapped[str] = mapped_column(String(90), index=True)
    before: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)
    after: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)
    actor_role: Mapped[str] = mapped_column(String(40))
    reason: Mapped[str] = mapped_column(String(1000))
    occurred_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc))


class CmdbRecordAudit(Base):
    """Immutable logical history; every update records before/after and reason."""
    __tablename__ = "cmdb_record_audit"
    id: Mapped[UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid4)
    ci_id: Mapped[str] = mapped_column(String(90), index=True)
    revision: Mapped[int] = mapped_column()
    action: Mapped[str] = mapped_column(String(24))
    actor_role: Mapped[str] = mapped_column(String(40))
    reason: Mapped[str] = mapped_column(String(1000))
    before: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)
    after: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)
    occurred_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc))


class DataFlow(Base):
    __tablename__ = "data_flows"
    id: Mapped[UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid4)
    source_id: Mapped[UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("infrastructure_items.id"))
    target_id: Mapped[UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("infrastructure_items.id"))
    name: Mapped[str] = mapped_column(String(250))
    data_description: Mapped[str] = mapped_column(String(4000), default="")
    protocol: Mapped[str] = mapped_column(String(80), default="")
    port: Mapped[str] = mapped_column(String(80), default="")
    security: Mapped[str] = mapped_column(String(80), default="unknown")
    schedule: Mapped[str] = mapped_column(String(160), default="")
    verification: Mapped[str] = mapped_column(String(30), default="draft")


class DataAttribute(Base):
    """Canonical description of a data element, never the sensitive value itself."""
    __tablename__ = "data_attributes"
    id: Mapped[UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid4)
    code: Mapped[str] = mapped_column(String(160), unique=True, index=True)
    name: Mapped[str] = mapped_column(String(250))
    description: Mapped[str] = mapped_column(String(4000), default="")
    data_type: Mapped[str] = mapped_column(String(80), default="string")
    sensitivity: Mapped[str] = mapped_column(String(40), default="unclassified")


class FlowDataUse(Base):
    """A flow may expose different attributes to different systems and BPs."""
    __tablename__ = "flow_data_uses"
    id: Mapped[UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid4)
    flow_id: Mapped[UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("data_flows.id"), index=True)
    attribute_id: Mapped[UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("data_attributes.id"), index=True)
    process_id: Mapped[UUID | None] = mapped_column(Uuid(as_uuid=True), ForeignKey("business_processes.id"), nullable=True)
    consumer_system_id: Mapped[UUID | None] = mapped_column(Uuid(as_uuid=True), ForeignKey("objects.id"), nullable=True)
    purpose: Mapped[str] = mapped_column(String(2000), default="")
    verification: Mapped[str] = mapped_column(String(30), default="draft")


class AttributeInput(BaseModel):
    code: str = Field(min_length=1, max_length=160, pattern=r"^[A-Za-z0-9_.-]+$")
    name: str = Field(min_length=1, max_length=250)
    description: str = Field(default="", max_length=4000)
    data_type: str = Field(default="string", max_length=80)
    sensitivity: str = Field(default="unclassified", pattern="^(unclassified|internal|personal|restricted)$")


class AttributeOutput(AttributeInput):
    model_config = ConfigDict(from_attributes=True)
    id: UUID


class FlowUseInput(BaseModel):
    flow_id: UUID
    attribute_id: UUID
    process_id: UUID | None = None
    consumer_system_id: UUID | None = None
    purpose: str = Field(default="", max_length=2000)
    verification: str = Field(default="draft", pattern="^(draft|assumed|verified)$")


class FlowUseOutput(FlowUseInput):
    model_config = ConfigDict(from_attributes=True)
    id: UUID


class InfraInput(BaseModel):
    system_id: UUID
    parent_id: UUID | None = None
    kind: str = Field(min_length=1, max_length=50)
    name: str = Field(min_length=1, max_length=250)
    description: str = Field(default="", max_length=4000)
    details: dict[str, Any] = Field(default_factory=dict)


class InfraOutput(InfraInput):
    model_config = ConfigDict(from_attributes=True)
    id: UUID


def _require_valid_flow_port(value: str) -> None:
    """Flow ports are a single optional TCP/UDP numeric port, never guessed."""
    port = value.strip()
    if port and (not re.fullmatch(r"[0-9]+", port) or not 1 <= int(port) <= 65535):
        raise HTTPException(status_code=422, detail="Порт должен быть числом от 1 до 65535 или пустым")


def _require_valid_interface_ip(value: str) -> None:
    """Accept IPv4/IPv6 hosts or a single CIDR interface, never malformed octets."""
    address = value.strip()
    if not address:
        return
    try:
        ipaddress.ip_interface(address)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail="Укажите корректный IPv4/IPv6-адрес, при необходимости с префиксом") from exc


class FlowInput(BaseModel):
    source_id: UUID
    target_id: UUID
    name: str = Field(min_length=1, max_length=250)
    data_description: str = Field(default="", max_length=4000)
    protocol: str = Field(default="", max_length=80)
    port: str = Field(default="", max_length=80)
    security: str = Field(default="unknown", max_length=80)
    schedule: str = Field(default="", max_length=160)
    verification: str = Field(default="draft", max_length=30)


class FlowOutput(FlowInput):
    model_config = ConfigDict(from_attributes=True)
    id: UUID


class NetworkSegment(Base):
    __tablename__ = "network_segments"
    id: Mapped[UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid4)
    name: Mapped[str] = mapped_column(String(250), unique=True)
    kind: Mapped[str] = mapped_column(String(30))
    description: Mapped[str] = mapped_column(String(2000), default="")
    verification: Mapped[str] = mapped_column(String(30), default="assumed")


class NetworkInterface(Base):
    __tablename__ = "network_interfaces"
    id: Mapped[UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid4)
    item_id: Mapped[UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("infrastructure_items.id"))
    name: Mapped[str] = mapped_column(String(100))
    ip_address: Mapped[str] = mapped_column(String(120), default="")
    zone_id: Mapped[UUID | None] = mapped_column(Uuid(as_uuid=True), ForeignKey("network_segments.id"), nullable=True)
    vlan_id: Mapped[UUID | None] = mapped_column(Uuid(as_uuid=True), ForeignKey("network_segments.id"), nullable=True)
    vrf_id: Mapped[UUID | None] = mapped_column(Uuid(as_uuid=True), ForeignKey("network_segments.id"), nullable=True)


class SegmentInput(BaseModel):
    name: str = Field(min_length=1, max_length=250)
    kind: str = Field(pattern="^(zone|vlan|vrf)$")
    description: str = Field(default="", max_length=2000)
    verification: str = Field(default="assumed", pattern="^(assumed|verified|draft)$")


class SegmentOutput(SegmentInput):
    model_config = ConfigDict(from_attributes=True)
    id: UUID


class NetworkAsset(Base):
    """Reusable network/security infrastructure object; never a statement of actual reachability."""
    __tablename__ = "network_assets"
    id: Mapped[UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid4)
    name: Mapped[str] = mapped_column(String(250), index=True)
    kind: Mapped[str] = mapped_column(String(40))
    description: Mapped[str] = mapped_column(String(2000), default="")
    address: Mapped[str] = mapped_column(String(120), default="")
    verification: Mapped[str] = mapped_column(String(30), default="draft")


class EquipmentLocation(Base):
    __tablename__ = "equipment_locations"
    __table_args__ = (UniqueConstraint("city", "site", "building", "room", "rack"),)
    id: Mapped[UUID] = mapped_column(Uuid, primary_key=True, default=uuid4)
    city: Mapped[str] = mapped_column(String(120))
    site: Mapped[str] = mapped_column(String(120))
    building: Mapped[str] = mapped_column(String(120))
    room: Mapped[str] = mapped_column(String(120))
    rack: Mapped[str] = mapped_column(String(120))


class EquipmentProfile(Base):
    __tablename__ = "equipment_profiles"
    asset_id: Mapped[UUID] = mapped_column(ForeignKey("network_assets.id"), primary_key=True)
    location_id: Mapped[UUID | None] = mapped_column(ForeignKey("equipment_locations.id"))
    inventory_number: Mapped[str] = mapped_column(String(120))
    serial_number: Mapped[str] = mapped_column(String(120))
    model: Mapped[str] = mapped_column(String(200))


class EquipmentComponent(Base):
    __tablename__ = "equipment_components"
    asset_id: Mapped[UUID] = mapped_column(ForeignKey("network_assets.id", ondelete="CASCADE"), primary_key=True)
    component_id: Mapped[UUID] = mapped_column(ForeignKey("infrastructure_items.id", ondelete="CASCADE"), primary_key=True)


class LocationInput(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True, str_max_length=120)
    city: str = ""
    site: str = ""
    building: str = ""
    room: str = ""
    rack: str = ""


class LocationOutput(LocationInput):
    model_config = ConfigDict(from_attributes=True)
    id: UUID


class EquipmentInput(BaseModel):
    location_id: UUID | None = None
    inventory_number: str = Field(default="", max_length=120)
    serial_number: str = Field(default="", max_length=120)
    model: str = Field(default="", max_length=200)
    component_ids: list[UUID] = Field(default_factory=list, max_length=500)


class FlowNetworkHop(Base):
    """Ordered declared passage via a network object, NOT automatically discovered routing."""
    __tablename__ = "flow_network_hops"
    id: Mapped[UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid4)
    flow_id: Mapped[UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("data_flows.id"), index=True)
    asset_id: Mapped[UUID | None] = mapped_column(Uuid(as_uuid=True), ForeignKey("network_assets.id"), index=True, nullable=True)
    segment_id: Mapped[UUID | None] = mapped_column(Uuid(as_uuid=True), ForeignKey("network_segments.id"), index=True, nullable=True)
    position: Mapped[int] = mapped_column(default=0)
    notes: Mapped[str] = mapped_column(String(2000), default="")
    verification: Mapped[str] = mapped_column(String(30), default="draft")


class NetworkAssetInput(BaseModel):
    equipment: EquipmentInput | None = None
    name: str = Field(min_length=1, max_length=250)
    kind: str = Field(pattern="^(subnet|dmz|firewall|waf|ptaf|router|switch|access_point|server|storage|gateway|load_balancer|vpn|other)$")
    description: str = Field(default="", max_length=2000)
    address: str = Field(default="", max_length=120)
    verification: str = Field(default="draft", pattern="^(draft|assumed|verified)$")


class EquipmentSystemLinks(BaseModel):
    previous_component_ids: list[UUID] = Field(max_length=500)
    component_ids: list[UUID] = Field(max_length=500)


class NetworkAssetOutput(NetworkAssetInput):
    model_config = ConfigDict(from_attributes=True)
    id: UUID


class NetworkHopInput(BaseModel):
    asset_id: UUID | None = None
    segment_id: UUID | None = None
    position: int = Field(ge=0, le=10000)
    notes: str = Field(default="", max_length=2000)
    verification: str = Field(default="draft", pattern="^(draft|assumed|verified)$")


class NetworkHopOutput(NetworkHopInput):
    model_config = ConfigDict(from_attributes=True)
    id: UUID
    flow_id: UUID


class NICInput(BaseModel):
    item_id: UUID
    name: str = Field(min_length=1, max_length=100)
    ip_address: str = Field(default="", max_length=120)
    zone_id: UUID | None = None
    vlan_id: UUID | None = None
    vrf_id: UUID | None = None


class NICOutput(NICInput):
    model_config = ConfigDict(from_attributes=True)
    id: UUID


class BusinessCategory(Base):
    __tablename__ = "business_categories"
    id: Mapped[UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid4)
    name: Mapped[str] = mapped_column(String(250), unique=True)


class BusinessProcess(Base):
    __tablename__ = "business_processes"
    id: Mapped[UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid4)
    category_id: Mapped[UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("business_categories.id"))
    name: Mapped[str] = mapped_column(String(250))
    description: Mapped[str] = mapped_column(String(2000), default="")


class ProcessSystem(Base):
    __tablename__ = "process_systems"
    id: Mapped[UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid4)
    process_id: Mapped[UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("business_processes.id"))
    system_id: Mapped[UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("objects.id"))
    role: Mapped[str] = mapped_column(String(100), default="supporting")


class CategoryInput(BaseModel):
    name: str = Field(min_length=1, max_length=250)


class CategoryOutput(CategoryInput):
    model_config = ConfigDict(from_attributes=True)
    id: UUID


class ProcessInput(BaseModel):
    category_id: UUID
    name: str = Field(min_length=1, max_length=250)
    description: str = Field(default="", max_length=2000)


class ProcessOutput(ProcessInput):
    model_config = ConfigDict(from_attributes=True)
    id: UUID


class ProcessSystemInput(BaseModel):
    process_id: UUID
    system_id: UUID
    role: str = Field(default="supporting", max_length=100)


class ProcessSystemOutput(ProcessSystemInput):
    model_config = ConfigDict(from_attributes=True)
    id: UUID


class SystemSecurityProfileInput(BaseModel):
    """Only classification metadata; personal records must never enter this field."""
    model_config = ConfigDict(extra="forbid")
    personal_data: Literal["unknown", "yes", "no"] = "unknown"
    pdn_level: Literal["", "UZ1", "UZ2", "UZ3", "UZ4"] = ""
    gis_class: Literal["", "K1", "K2", "K3", "not_applicable"] = ""
    internal_class: str = Field(default="", max_length=80)
    categories: list[Literal["general", "special", "biometric", "other"]] = Field(default_factory=list, max_length=4)
    verification: Literal["unverified", "verified"] = "unverified"
    notes: str = Field(default="", max_length=1000)

    @model_validator(mode="after")
    def validate_personal_data_consistency(self):
        if self.personal_data != "yes" and (self.pdn_level or self.categories):
            raise ValueError("PD protection level and categories are allowed only when personal data is processed")
        if len(set(self.categories)) != len(self.categories):
            raise ValueError("Duplicate personal data categories")
        return self


class ObjectCreate(BaseModel):
    kind: str = Field(default="system", max_length=60)
    name: str = Field(min_length=1, max_length=250)
    description: str = Field(default="", max_length=4000)
    status: str = Field(default="active", max_length=40)
    attributes: dict[str, Any] = Field(default_factory=dict)

    @model_validator(mode="after")
    def validate_security_profile(self):
        if "security_profile" not in self.attributes:
            return self
        if self.kind != "system":
            raise ValueError("Only information systems can have a security profile")
        SystemSecurityProfileInput.model_validate(self.attributes["security_profile"])
        return self

    @model_validator(mode="after")
    def validate_system_logo(self):
        """Keep uploaded IS icons small and self-contained; reject remote/SVG/HTML media."""
        if "system_logo" not in self.attributes:
            return self
        logo = self.attributes["system_logo"]
        if self.kind != "system":
            raise ValueError("Only information systems can have a logo")
        if not isinstance(logo, str):
            raise ValueError("System logo must be an image data URL")
        mime = next((media for media in ("png", "jpeg", "webp")
                     if logo.startswith(f"data:image/{media};base64,")), None)
        if mime is None or len(logo) > 140000:
            raise ValueError("System logo must be a small PNG, JPEG or WebP image")
        try:
            raw = base64.b64decode(logo.split(",", 1)[1], validate=True)
        except (binascii.Error, ValueError) as exc:
            raise ValueError("System logo has invalid base64 encoding") from exc
        signatures = {
            "png": raw.startswith(b"\x89PNG\r\n\x1a\n"),
            "jpeg": raw.startswith(b"\xff\xd8\xff"),
            "webp": raw.startswith(b"RIFF") and raw[8:12] == b"WEBP",
        }
        if not raw or len(raw) > 100000 or not signatures[mime]:
            raise ValueError("System logo image format or size is invalid")
        return self


class ObjectOut(ObjectCreate):
    model_config = ConfigDict(from_attributes=True)
    id: UUID


class ContractInput(BaseModel):
    title: str = Field(min_length=1, max_length=250)
    contract_number: str = Field(default="", max_length=120)
    agreement_type: Literal["purchase", "subscription", "support", "development", "other"] = "purchase"
    vendor: str = Field(default="", max_length=250)
    contractor: str = Field(default="", max_length=250)
    start_date: date | None = None
    end_date: date | None = None
    renewal_date: date | None = None
    automatic_renewal: bool = False
    notice_days: int | None = Field(default=None, ge=0, le=365)
    support_level: str = Field(default="", max_length=120)
    support_window: str = Field(default="", max_length=120)
    sla_response_hours: float | None = Field(default=None, ge=0, le=8760, allow_inf_nan=False)
    sla_availability_percent: float | None = Field(default=None, ge=0, le=100, allow_inf_nan=False)
    support_contact: str = Field(default="", max_length=250)
    notes: str = Field(default="", max_length=2000)

    @model_validator(mode="after")
    def validate_dates(self):
        if self.start_date and self.end_date and self.start_date > self.end_date:
            raise ValueError("Contract end date must not precede start date")
        return self


class ContractOutput(ContractInput):
    model_config = ConfigDict(from_attributes=True)
    id: UUID
    system_id: UUID


class LicenseInput(BaseModel):
    contract_id: UUID | None = None
    product: str = Field(min_length=1, max_length=250)
    license_type: Literal["named", "concurrent", "per_device", "per_core", "per_server", "site", "other"] = "named"
    quantity: int = Field(ge=1, le=100000000)
    valid_from: date | None = None
    valid_until: date | None = None
    notes: str = Field(default="", max_length=2000)

    @model_validator(mode="after")
    def validate_dates(self):
        if self.valid_from and self.valid_until and self.valid_from > self.valid_until:
            raise ValueError("License expiry must not precede start date")
        return self


class LicenseOutput(LicenseInput):
    model_config = ConfigDict(from_attributes=True)
    id: UUID
    system_id: UUID


class TechnologyInput(BaseModel):
    name: str = Field(min_length=1, max_length=250)
    category: Literal["language", "framework", "runtime", "database", "middleware",
                      "platform", "os", "integration", "tool", "other"] = "other"
    version: str = Field(default="", max_length=120)
    environment: Literal["prod", "test", "dev", "stage", "other", "unknown"] = "unknown"
    component_id: UUID | None = None
    vendor: str = Field(default="", max_length=250)
    lifecycle: Literal["current", "planned", "retired", "unknown"] = "unknown"
    support_end_date: date | None = None
    verification: Literal["verified", "unverified", "assumed"] = "unverified"
    source: str = Field(default="", max_length=500)
    notes: str = Field(default="", max_length=2000)

    @model_validator(mode="after")
    def validate_name(self):
        if not self.name.strip():
            raise ValueError("Technology name must not be blank")
        return self


class TechnologyOutput(TechnologyInput):
    model_config = ConfigDict(from_attributes=True)
    id: UUID
    system_id: UUID


class TechnologyObservationInput(BaseModel):
    source_id: UUID
    observed_at: datetime
    observed_version: str = Field(default="", max_length=120)
    reachable: bool | None = None
    notes: str = Field(default="", max_length=1000)

    @model_validator(mode="after")
    def validate_observation(self):
        if self.reachable is None and not self.observed_version.strip():
            raise ValueError("A monitoring observation needs reachability or observed version")
        if self.observed_at.tzinfo is None:
            raise ValueError("Monitoring observation timestamp needs a timezone")
        if self.observed_at > datetime.now(timezone.utc) + timedelta(minutes=5):
            raise ValueError("Monitoring observation cannot be timestamped in the future")
        # SQLite drops the offset, so normalize before persistence. Historical
        # naive timestamps cannot be repaired without their original offset.
        self.observed_at = self.observed_at.astimezone(timezone.utc)
        return self


class TechnologyObservationOutput(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: UUID
    system_id: UUID
    technology_id: UUID
    source_id: UUID
    observed_at: datetime
    observed_version: str
    reachable: bool | None
    notes: str

    @field_validator("observed_at", mode="before")
    @classmethod
    def normalize_sqlite_utc(cls, value):
        # SQLAlchemy SQLite DateTime strips offsets on persistence.
        # Inputs still require an explicit timezone, while saved UTC readings
        # must serialize accurately without treating them as local time.
        if isinstance(value, datetime) and value.tzinfo is None:
            return value.replace(tzinfo=timezone.utc)
        return value


class RelationCreate(BaseModel):
    source_id: UUID
    target_id: UUID
    kind: str = Field(default="integrates_with", max_length=60)
    description: str = Field(default="", max_length=4000)


class RelationOut(RelationCreate):
    model_config = ConfigDict(from_attributes=True)
    id: UUID


class LayerRegionGeometry(BaseModel):
    x: float = Field(ge=-100000, le=100000)
    y: float = Field(ge=-100000, le=100000)
    width: float = Field(ge=140, le=100000)
    height: float = Field(ge=80, le=100000)
    color: str = Field(pattern=r"^#[0-9a-fA-F]{6}$")
    opacity: float = Field(default=0.22, ge=0.05, le=0.85)
    members: list[UUID] = Field(max_length=500)


class LayerRegionInput(LayerRegionGeometry):
    expected_revision: int | None = Field(default=None, ge=1)


class LayerRegionOutput(LayerRegionGeometry):
    group_key: str
    revision: int


class LayerRegionWrite(LayerRegionInput):
    group_key: str = Field(min_length=1, max_length=130)


class LayerRegionBatch(BaseModel):
    regions: list[LayerRegionWrite] = Field(min_length=1, max_length=100)


class DiagramCreate(BaseModel):
    name: str = Field(min_length=1, max_length=250)
    positions: dict[str, Any] = Field(default_factory=dict)


class DiagramOut(DiagramCreate):
    model_config = ConfigDict(from_attributes=True)
    id: UUID




class CmdbFieldDef(BaseModel):
    key: str = Field(min_length=1, max_length=50, pattern=r"^[a-z][a-zA-Z0-9_]*$")
    label: str = Field(min_length=1, max_length=120)
    type: str = Field(pattern=r"^(text|number|boolean|choice)$")
    options: list[str] = Field(default_factory=list, max_length=30)


class CmdbClassInput(BaseModel):
    expected_revision: int = Field(ge=0)
    label: str = Field(min_length=1, max_length=120)
    layer: str = Field(pattern=r"^(application|platform|infrastructure|business|data|network)$")
    required: list[str] = Field(default_factory=list, max_length=40)
    fields: list[CmdbFieldDef] = Field(default_factory=list, max_length=30)
    enabled: bool = True
    reason: str = Field(min_length=5, max_length=1000)


class CmdbPortfolioTemplateInput(BaseModel):
    expected_revision: int = Field(ge=0)
    reason: str = Field(min_length=5, max_length=1000)


class CmdbRuleInput(BaseModel):
    relation_kind: str = Field(pattern=r"^(supplies_data_to|integrates_with|depends_on)$")
    source_class: str = Field(pattern=r"^[a-z][a-z0-9_]{1,49}$")
    target_class: str = Field(pattern=r"^[a-z][a-z0-9_]{1,49}$")
    mode: str = Field(default="advisory", pattern=r"^(advisory|enforced)$")
    enabled: bool = True
    description: str = Field(default="", max_length=1000)
    reason: str = Field(min_length=5, max_length=1000)


class CmdbRuleEdit(CmdbRuleInput):
    expected_revision: int = Field(ge=1)


class CmdbCheckInput(BaseModel):
    source_id: str = Field(min_length=1, max_length=90)
    target_id: str = Field(min_length=1, max_length=90)
    relation_kind: str = Field(pattern=r"^(supplies_data_to|integrates_with|depends_on)$")


class CmdbRecordInput(BaseModel):
    expected_revision: int = Field(ge=0)
    lifecycle: str = Field(pattern="^(planned|active|maintenance|retired)$")
    owner: str = Field(default="", max_length=180)
    technical_owner: str = Field(default="", max_length=180)
    criticality: str = Field(default="unknown", pattern="^(unknown|low|medium|high|critical)$")
    source_system: str = Field(default="architecture_hub", min_length=1, max_length=120)
    source_record_id: str = Field(default="", max_length=180)
    notes: str = Field(default="", max_length=2000)
    custom_values: dict[str, Any] | None = Field(default=None, max_length=30)
    reason: str = Field(min_length=5, max_length=1000)


class CmdbVerificationInput(BaseModel):
    expected_revision: int = Field(ge=1)
    evidence: str = Field(min_length=5, max_length=2000)


def db_session():
    with SessionLocal() as session:
        yield session


@asynccontextmanager
async def lifespan(app: FastAPI):
    # MVP bootstrap only: switch to Alembic before production rollout.
    Base.metadata.create_all(engine)
    yield


app = FastAPI(title="Architecture Hub API", version="0.7.0", lifespan=lifespan)
app.state.arch_hub_open_access = os.getenv("ARCH_HUB_OPEN_ACCESS", "").strip().lower() == "true"
app.state.arch_hub_keys = configured_keys()
app.state.arch_hub_password_auth = configured_password_auth()
app.middleware("http")(access_middleware)
app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:5173", "http://127.0.0.1:5173", "http://localhost:5174", "http://127.0.0.1:5174"],
    allow_credentials=False,
    allow_methods=["GET", "POST", "PUT", "DELETE"],
    allow_headers=["Content-Type", "Authorization"],
)


# Configuration items still live in the existing architecture tables.
# Metadata is a versioned overlay, never another copy of the VM / IS record.
_CM_FIELDS = ("lifecycle", "owner", "technical_owner", "criticality",
              "source_system", "source_record_id", "notes")


def _cmdb_data(db: Session) -> dict:
    graph = ci_graph(
        list(db.scalars(select(ArchitectureObject)).all()),
        list(db.scalars(select(InfrastructureItem)).all()),
        list(db.scalars(select(Relation)).all()),
        list(db.scalars(select(DataFlow)).all()),
        list(db.scalars(select(BusinessProcess)).all()),
        list(db.scalars(select(ProcessSystem)).all()),
    )
    overlays = {row.ci_id: row for row in db.scalars(select(CmdbRecord)).all()}
    catalog_revisions = {item["id"]: item["revision"] for item in _catalog_classes(db)}
    _apply_cmdb_overlays(graph["nodes"], overlays, catalog_revisions)
    return graph


def _apply_cmdb_overlays(nodes, overlays, catalog_revisions):
    for node in nodes:
        record = overlays.get(node["id"])
        node["verification_status"] = "unverified"
        node["revision"] = 0
        node["technical_owner"] = None
        # The legacy field is informational, NOT proof of a CMDB verification.
        node["verified_at"] = None
        if record:
            node.update({
                "lifecycle": record.lifecycle,
                "owner": record.owner or None,
                "technical_owner": record.technical_owner or None,
                "criticality": record.criticality,
                "verified_at": record.verified_at.isoformat() if record.verified_at else None,
                "verification_status": ("unverified" if record.verification_status == "verified"
                                        and record.schema_revision != catalog_revisions.get(node["ci_class"], 0)
                                        else record.verification_status),
                "source": record.source_system,
                "source_record_id": record.source_record_id or None,
                "revision": record.revision,
            })



def _cmdb_node(db: Session, ci_id: str) -> dict:
    try:
        kind, raw_id = ci_id.split(":", 1)
        if kind not in {"system", "component", "process"}:
            raise ValueError
        item_id = UUID(raw_id)
    except (ValueError, TypeError):
        raise HTTPException(404, "Configuration item not found")
    table = {"system": ArchitectureObject, "component": InfrastructureItem,
             "process": BusinessProcess}[kind]
    item = db.get(table, item_id)
    if item is None:
        raise HTTPException(404, "Configuration item not found")
    return {"ci_id": kind + ":" + str(item_id), "name": item.name,
            "ci_class": "application" if kind == "system" else
                        "business_process" if kind == "process" else item.kind}


def _lock_typed_registry_item(db: Session, model, item_id: UUID):
    """Serialize metadata writes and hard deletes of the same canonical row.

    PostgreSQL locks the exact registry row; SQLite needs a write transaction
    before the check, not a no-op UPDATE of technical fields. Called only
    at the beginning of a mutation in a fresh request session.
    """
    if db.get_bind().dialect.name == "sqlite":
        db.connection().exec_driver_sql("BEGIN IMMEDIATE")
    return db.scalar(select(model).where(model.id == item_id).with_for_update())


def _guard_governed_delete(db: Session, ci_id: str) -> None:
    if db.get(CmdbRecord, ci_id) is not None or db.scalar(
            select(CmdbRecordAudit.id).where(CmdbRecordAudit.ci_id == ci_id).limit(1)) is not None:
        raise HTTPException(409, "У записи есть паспорт КЕ или история проверки. "
                            "Удаление запрещено; отметьте КЕ выведенной из эксплуатации. "
                            "История остаётся доступной; архивирование отдельно не реализовано.")


def _metadata_node(db: Session, ci_id: str, request: Request) -> dict:
    """Resolve a typed metadata passport without adding new graph identities.

    Check the owning registry grant before looking up any ID, including
    history/verification. Existing system/component/process metadata remains
    on the old access contract and relationship-preview resolver.
    """
    prefix, _, raw_id = ci_id.partition(":")
    if prefix not in {"flow", "segment"}:
        return _cmdb_node(db, ci_id)
    layer = "flows" if prefix == "flow" else "networks"
    role = getattr(request.state, "role", "development")
    if role != "development":
        grant = ROLE_ACCESS.get(role, {}).get(layer)
        if grant not in {"read", "write"} or (request.method not in {"GET", "HEAD"} and grant != "write"):
            raise HTTPException(403, "Insufficient permissions for " + layer)
    try:
        item_id = UUID(raw_id)
    except (ValueError, TypeError):
        raise HTTPException(404, "Configuration item not found")
    model = DataFlow if prefix == "flow" else NetworkSegment
    item = (db.get(model, item_id) if request.method in {"GET", "HEAD"}
            else _lock_typed_registry_item(db, model, item_id))
    ci_class = FLOW_CI_CLASS if prefix == "flow" else NETWORK_SEGMENT_CI_CLASS if item and item.kind in SEGMENT_KINDS else None
    if item is None or ci_class is None:
        raise HTTPException(404, "Configuration item not found")
    return {"ci_id": prefix + ":" + str(item_id), "name": item.name, "ci_class": ci_class,
            "registry_kind": "technical_flow" if prefix == "flow" else item.kind}


def _additional_quality_nodes(db: Session, request: Request) -> list[dict]:
    """Only add exact flow/segment records readable by the current role.

    Do not add these to the impact graph: an exchange is an edge there and
    segment membership is not proof of a physical traffic path.
    """
    role = getattr(request.state, "role", "development")
    def allowed(layer):
        return role == "development" or ROLE_ACCESS.get(role, {}).get(layer) in {"read", "write"}

    nodes = []
    def add(prefix, item, ci_class):
        nodes.append({"id": prefix + ":" + str(item.id), "name": item.name,
                      "ci_class": ci_class, "lifecycle": "unknown", "owner": None,
                      "criticality": None, "source": "architecture_hub"})
    if allowed("flows"):
        for flow in db.scalars(select(DataFlow)):
            add("flow", flow, FLOW_CI_CLASS)
    if allowed("networks"):
        for segment in db.scalars(select(NetworkSegment)):
            if segment.kind in SEGMENT_KINDS:
                add("segment", segment, NETWORK_SEGMENT_CI_CLASS)
    return sorted(nodes, key=lambda node: (node["ci_class"], node["name"], node["id"]))


def _cmdb_snapshot(record: CmdbRecord | None) -> dict:
    if record is None:
        return {
            "lifecycle": "unknown", "owner": "", "technical_owner": "",
            "criticality": "unknown", "source_system": "architecture_hub",
            "source_record_id": "", "verification_status": "unverified",
            "verified_at": None, "evidence": "", "notes": "", "custom_values": {},
            "schema_revision": 0, "revision": 0, "updated_at": None,
        }
    return {
        "lifecycle": record.lifecycle, "owner": record.owner,
        "technical_owner": record.technical_owner, "criticality": record.criticality,
        "source_system": record.source_system,
        "source_record_id": record.source_record_id,
        "verification_status": record.verification_status,
        "verified_at": record.verified_at.isoformat() if record.verified_at else None,
        "evidence": record.evidence,
        "notes": record.notes, "custom_values": record.custom_values or {},
        "schema_revision": record.schema_revision, "revision": record.revision,
        "updated_at": record.updated_at.isoformat() if record.updated_at else None,
    }


def _cmdb_actor(request: Request) -> str:
    # Authoritative role comes from access middleware. No user-supplied actor
    # is accepted as an authenticated identity.
    return str(getattr(request.state, "role", "development"))



def _catalog_classes(db: Session) -> list[dict]:
    """Merge built-in defaults with DB overrides; do not change existing kind IDs."""
    defaults = {
        entry["id"]: {**entry, "fields": [], "enabled": True,
                      "revision": 0, "is_custom": False}
        for entry in CI_CLASSES
    }
    for row in db.scalars(select(CmdbClassPolicy)).all():
        defaults[row.id] = {
            "id": row.id, "label": row.label, "layer": row.layer,
            "required": row.required or [], "fields": row.fields or [],
            "enabled": row.enabled, "revision": row.revision,
            "is_custom": row.id not in {item["id"] for item in CI_CLASSES},
        }
    return sorted(defaults.values(), key=lambda entry: (entry["layer"], entry["label"]))


def _class_definition(db: Session, class_id: str) -> dict:
    definition = next((x for x in _catalog_classes(db) if x["id"] == class_id), None)
    if definition is None:
        return {"id": class_id, "label": class_id, "layer": "infrastructure",
                "required": ["technical_owner", "lifecycle"],
                "fields": [], "enabled": True, "revision": 0, "is_custom": True}
    return definition


def _schema_audit(db: Session, resource_kind: str, resource_id: str,
                  before: dict, after: dict, reason: str, request: Request):
    db.add(CmdbSchemaAudit(
        resource_kind=resource_kind, resource_id=resource_id,
        before=before, after=after,
        actor_role=_cmdb_actor(request), reason=reason.strip(),
        occurred_at=datetime.now(timezone.utc),
    ))


def _relation_policy(db: Session, relation_kind: str, source_class: str, target_class: str) -> dict:
    rules = db.scalars(select(CmdbRelationshipRule).where(
        CmdbRelationshipRule.relation_kind == relation_kind,
        CmdbRelationshipRule.source_class == source_class,
    )).all()
    return assess_relation(relation_kind, source_class, target_class, rules)


def _check_relation_allowed(db: Session, relation_kind: str,
                            source_class: str, target_class: str):
    policy = _relation_policy(db, relation_kind, source_class, target_class)
    if not policy["allowed"]:
        raise HTTPException(422, policy["message"])
    return policy


@app.put("/api/cmdb/classes/{class_id}")
def save_cmdb_class(class_id: str, payload: CmdbClassInput, request: Request,
                    db: Session = Depends(db_session)):
    if not class_id.isascii() or not re.fullmatch(r"[a-z][a-z0-9_]{1,49}", class_id):
        raise HTTPException(422, "Class ID must be stable lowercase snake_case")
    fields = [field.model_dump() for field in payload.fields]
    issue = validate_class_schema(payload.required, fields)
    if issue:
        raise HTTPException(422, issue)
    current = next((row for row in _catalog_classes(db) if row["id"] == class_id), None)
    current_revision = current["revision"] if current else 0
    if current_revision != payload.expected_revision:
        raise HTTPException(409, "Class definition changed, refresh before saving")
    # New policy can refine a built-in type or define a new infrastructure kind.
    previous = current or {}
    # Never silently orphan values already stored in managed CI passports.
    removed_keys = {field["key"] for field in previous.get("fields", [])} - {
        field["key"] for field in fields}
    if removed_keys:
        if class_id == "application":
            eligible = {"system:" + str(ci_id) for ci_id in db.scalars(
                select(ArchitectureObject.id)).all()}
        elif class_id == "business_process":
            eligible = {"process:" + str(ci_id) for ci_id in db.scalars(
                select(BusinessProcess.id)).all()}
        else:
            eligible = {"component:" + str(ci_id) for ci_id in db.scalars(
                select(InfrastructureItem.id).where(InfrastructureItem.kind == class_id)).all()}
        in_use = any(row.ci_id in eligible and any(key in (row.custom_values or {})
                     for key in removed_keys)
                     for row in db.scalars(select(CmdbRecord)).all())
        if in_use:
            raise HTTPException(422, "Cannot remove a field that is used by existing CIs; migrate their values first")
    now = datetime.now(timezone.utc)
    values = {
        "label": payload.label.strip(), "layer": payload.layer,
        "required": payload.required, "fields": fields, "enabled": payload.enabled,
    }
    row = db.get(CmdbClassPolicy, class_id)
    if row is None:
        row = CmdbClassPolicy(id=class_id, revision=1, updated_at=now, **values)
        db.add(row)
    else:
        updated = db.execute(update(CmdbClassPolicy).where(
            CmdbClassPolicy.id == class_id,
            CmdbClassPolicy.revision == payload.expected_revision,
        ).values(revision=payload.expected_revision+1, updated_at=now, **values))
        if updated.rowcount != 1:
            db.rollback()
            raise HTTPException(409, "Class definition changed concurrently")
    after = {"id": class_id, "revision": current_revision + 1,
             "is_custom": class_id not in {c["id"] for c in CI_CLASSES}, **values}
    _schema_audit(db, "class", class_id, previous, after, payload.reason, request)
    db.commit()
    return after


@app.post("/api/cmdb/classes/application/portfolio-template")
def install_portfolio_template(payload: CmdbPortfolioTemplateInput, request: Request,
                               db: Session = Depends(db_session)):
    """Explicit, audited, additive schema opt-in; never an anonymous action."""
    if getattr(request.state, "auth_kind", None) == "open_access":
        raise HTTPException(403, "Administrator login required to install portfolio fields")
    if _cmdb_actor(request) not in {"admin", "development"}:
        raise HTTPException(403, "Only admins may change CMDB schema")
    current = _class_definition(db, "application")
    if current["revision"] != payload.expected_revision:
        raise HTTPException(409, "Class definition changed, refresh before saving")
    schema = portfolio_schema(current)
    if not schema["can_install"]:
        raise HTTPException(422, "Portfolio template is not available; review the existing class schema")
    if len(payload.reason.strip()) < 5:
        raise HTTPException(422, "Describe the reason for the schema change")
    missing = {field["key"] for field in schema["fields"] if field["state"] == "missing"}
    try:
        # Keep every existing field, required flag, class label, and layer.
        # The existing class revision and audit mechanism handles the write.
        return save_cmdb_class("application", CmdbClassInput(
            expected_revision=payload.expected_revision, label=current["label"],
            layer=current["layer"], required=current["required"], enabled=current["enabled"],
            fields=[*current["fields"], *(field for field in PORTFOLIO_FIELDS if field["key"] in missing)],
            reason=payload.reason), request, db)
    except IntegrityError:
        db.rollback()
        raise HTTPException(409, "Class definition changed concurrently")


@app.get("/api/cmdb/portfolio")
def cmdb_portfolio(db: Session = Depends(db_session)):
    definition = _class_definition(db, "application")
    schema = portfolio_schema(definition)
    overlays = {row.ci_id: row for row in db.scalars(select(CmdbRecord).where(
        CmdbRecord.ci_id.like("system:%"))).all()}
    items = [portfolio_row(system, _cmdb_snapshot(overlays.get("system:" + str(system.id))), schema)
             for system in db.scalars(select(ArchitectureObject)).all()]
    return {"schema": schema, "total": len(items),
            "complete": sum(row["complete"] for row in items),
            "verified": sum(row["verified"] for row in items),
            "items": items}


@app.get("/api/cmdb/relationship-rules")
def list_cmdb_relation_rules(db: Session = Depends(db_session)):
    rows = db.scalars(select(CmdbRelationshipRule).order_by(
        CmdbRelationshipRule.relation_kind, CmdbRelationshipRule.source_class,
        CmdbRelationshipRule.target_class)).all()
    return [{
        "id": str(row.id), "relation_kind": row.relation_kind,
        "source_class": row.source_class, "target_class": row.target_class,
        "mode": row.mode, "enabled": row.enabled,
        "description": row.description, "revision": row.revision,
    } for row in rows]


def _rule_values(payload: CmdbRuleInput, db: Session) -> dict:
    known = {entry["id"] for entry in _catalog_classes(db)}
    if payload.source_class not in known or payload.target_class not in known:
        raise HTTPException(422, "Declare both CI classes before creating a rule")
    return {
        "relation_kind": payload.relation_kind,
        "source_class": payload.source_class,
        "target_class": payload.target_class, "mode": payload.mode,
        "enabled": payload.enabled, "description": payload.description.strip(),
    }


@app.post("/api/cmdb/relationship-rules", status_code=201)
def create_cmdb_rule(payload: CmdbRuleInput, request: Request,
                     db: Session = Depends(db_session)):
    values = _rule_values(payload, db)
    if db.scalars(select(CmdbRelationshipRule).where(
        CmdbRelationshipRule.relation_kind == values["relation_kind"],
        CmdbRelationshipRule.source_class == values["source_class"],
        CmdbRelationshipRule.target_class == values["target_class"])).first():
        raise HTTPException(409, "This source/target class rule already exists")
    row = CmdbRelationshipRule(**values, revision=1)
    db.add(row)
    try:
        db.flush()
        after = {"id": str(row.id), "revision": row.revision, **values}
        _schema_audit(db, "relationship_rule", str(row.id), {}, after, payload.reason, request)
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(409, "This source/target class rule already exists")
    return after


@app.put("/api/cmdb/relationship-rules/{rule_id}")
def update_cmdb_rule(rule_id: UUID, payload: CmdbRuleEdit, request: Request,
                     db: Session = Depends(db_session)):
    row = db.get(CmdbRelationshipRule, rule_id)
    if row is None:
        raise HTTPException(404, "Rule not found")
    if row.revision != payload.expected_revision:
        raise HTTPException(409, "Rule has changed, refresh before saving")
    values = _rule_values(payload, db)
    before = {"id": str(row.id), "revision": row.revision, "relation_kind": row.relation_kind,
              "source_class": row.source_class, "target_class": row.target_class,
              "mode": row.mode, "enabled": row.enabled, "description": row.description}
    result = db.execute(update(CmdbRelationshipRule).where(
        CmdbRelationshipRule.id == rule_id,
        CmdbRelationshipRule.revision == payload.expected_revision,
    ).values(**values, revision=row.revision + 1, updated_at=datetime.now(timezone.utc)))
    if result.rowcount != 1:
        db.rollback()
        raise HTTPException(409, "Rule changed concurrently")
    after = {"id": str(row.id), "revision": payload.expected_revision+1, **values}
    _schema_audit(db, "relationship_rule", str(row.id), before, after, payload.reason, request)
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(409, "This source/target class rule already exists")
    return after


@app.get("/api/cmdb/relationships/check")
def check_cmdb_relationship(source_id: str, target_id: str,
                            relation_kind: str = Query(pattern=r"^(supplies_data_to|integrates_with|depends_on)$"),
                            db: Session = Depends(db_session)):
    """Read-only endpoint/class-policy preview, not a reservation or duplicate check."""
    source, target = _cmdb_node(db, source_id), _cmdb_node(db, target_id)
    if relation_kind == "supplies_data_to":
        if source["ci_id"] == target["ci_id"]:
            raise HTTPException(422, "Self-connection is not supported")
        if not source_id.startswith("component:") or not target_id.startswith("component:"):
            raise HTTPException(422, "Data flow endpoints must be components")
    else:
        if not source_id.startswith("system:") or not target_id.startswith("system:"):
            raise HTTPException(422, "System relation endpoints must be systems")
        # A system: prefix is a lookup namespace, not proof of stored kind.
        # Use the same canonical constraints as the relation writer, without
        # changing legacy readers or converting old ArchitectureObject rows.
        _validate_logical_relation_endpoints(
            db, relation_kind, UUID(source["ci_id"].split(":", 1)[1]),
            UUID(target["ci_id"].split(":", 1)[1]),
        )
    return _relation_policy(db, relation_kind, source["ci_class"], target["ci_class"])


@app.get("/api/cmdb/schema/history")
def list_cmdb_schema_history(limit: int = Query(default=40, ge=1, le=100),
                             db: Session = Depends(db_session)):
    rows = db.scalars(select(CmdbSchemaAudit).order_by(
        CmdbSchemaAudit.occurred_at.desc()).limit(limit)).all()
    return [{
        "resource_kind": row.resource_kind, "resource_id": row.resource_id,
        "actor_role": row.actor_role, "reason": row.reason,
        "before": row.before, "after": row.after,
        "occurred_at": row.occurred_at.isoformat()
    } for row in rows]


@app.get("/api/cmdb/classes")
def cmdb_classes(db: Session = Depends(db_session)):
    """Editable class metadata merged with original, stable type definitions."""
    return {"classes": _catalog_classes(db), "lifecycle": LIFECYCLE_STATES,
            "criticality": CRITICALITY_LEVELS,
            "verification": VERIFICATION_STATES}


@app.get("/api/cmdb/graph")
def cmdb_graph(db: Session = Depends(db_session)):
    return _cmdb_data(db)


@app.get("/api/cmdb/impact")
def cmdb_impact(request: Request, ci_id: str = Query(min_length=1, max_length=120),
                depth: int = Query(default=3, ge=1, le=5),
                direction: Literal["downstream", "upstream"] = "downstream",
                include_context: bool = False,
                db: Session = Depends(db_session)):
    if include_context:
        connection = db.connection()
        if connection.dialect.name == "sqlite" and not connection.connection.driver_connection.in_transaction:
            connection.exec_driver_sql("BEGIN")
    try:
        result = potential_impact(_cmdb_data(db), ci_id, depth, direction)
    except KeyError:
        raise HTTPException(404, "Configuration item not found")
    if include_context:
        # Keep the existing CI graph contract; expansion of sensitive flow,
        # network and process details requires the corresponding layer grants.
        if getattr(request.state, "auth_kind", None) == "open_access":
            result["context"] = None
        else:
            from .impact_context import build_impact_context
            result["context"] = build_impact_context(db, result, getattr(request.state, "role", None))
        return JSONResponse(result, headers={"Cache-Control": "private, no-store"})
    return result


@app.get("/api/cmdb/records/{ci_id}")
def read_cmdb_record(ci_id: str, request: Request, db: Session = Depends(db_session)):
    node = _metadata_node(db, ci_id, request)
    record = db.get(CmdbRecord, node["ci_id"])
    snapshot = _cmdb_snapshot(record)
    if (record and record.verification_status == "verified" and
            record.schema_revision != _class_definition(db, node["ci_class"])["revision"]):
        snapshot["verification_status"] = "unverified"
        snapshot["verification_warning"] = "Class definition changed; re-verification required"
    return {**node, **snapshot}


@app.get("/api/cmdb/records/{ci_id}/history")
def cmdb_record_history(ci_id: str, request: Request, db: Session = Depends(db_session)):
    node = _metadata_node(db, ci_id, request)
    records = db.scalars(select(CmdbRecordAudit).where(
        CmdbRecordAudit.ci_id == node["ci_id"]
    ).order_by(CmdbRecordAudit.revision.desc()).limit(100)).all()
    return [
        {"revision": row.revision, "action": row.action, "actor_role": row.actor_role,
         "reason": row.reason, "before": row.before, "after": row.after,
         "occurred_at": row.occurred_at.isoformat()}
        for row in records
    ]


@app.put("/api/cmdb/records/{ci_id}")
def write_cmdb_record(ci_id: str, payload: CmdbRecordInput,
                      request: Request, db: Session = Depends(db_session)):
    node = _metadata_node(db, ci_id, request)
    key = node["ci_id"]
    record = db.get(CmdbRecord, key)
    previous = _cmdb_snapshot(record)
    if previous["revision"] != payload.expected_revision:
        raise HTTPException(409, "CMDB record revision changed. Reload before saving.")
    if payload.lifecycle not in LIFECYCLE_TRANSITIONS[previous["lifecycle"]]:
        raise HTTPException(422, "Invalid lifecycle transition")
    if payload.source_record_id.strip():
        conflict = db.scalars(select(CmdbRecord).where(
            CmdbRecord.source_system == payload.source_system.strip(),
            CmdbRecord.source_record_id == payload.source_record_id.strip(),
            CmdbRecord.ci_id != key,
        )).first()
        if conflict is not None:
            raise HTTPException(409, "External source identity already belongs to another CI")
    now = datetime.now(timezone.utc)
    values = {field: getattr(payload, field).strip() if isinstance(
        getattr(payload, field), str) else getattr(payload, field) for field in _CM_FIELDS}
    custom_values = (previous["custom_values"] if payload.custom_values is None
                     else payload.custom_values)
    class_def = _class_definition(db, node["ci_class"])
    issue = validate_custom_values(class_def["fields"], custom_values)
    if issue:
        raise HTTPException(422, issue)
    values["custom_values"] = custom_values
    changes = any(previous[field] != value for field, value in values.items())
    if not changes:
        return {**node, **previous}
    if record is None:
        record = CmdbRecord(ci_id=key, **values, verification_status="unverified",
                            verified_at=None, evidence="", revision=1, updated_at=now)
        db.add(record)
    else:
        # Atomic compare-and-swap for concurrent editors.
        result = db.execute(
            update(CmdbRecord).where(CmdbRecord.ci_id == key,
                                     CmdbRecord.revision == payload.expected_revision)
            .values(**values, revision=payload.expected_revision + 1,
                    verification_status="unverified", verified_at=None,
                    evidence="", updated_at=now))
        if result.rowcount != 1:
            db.rollback()
            raise HTTPException(409, "Concurrent CMDB update. Reload before saving.")
        db.expire(record)
    new_snapshot = _cmdb_snapshot(record)
    db.add(CmdbRecordAudit(ci_id=key, revision=new_snapshot["revision"],
                           action="update", actor_role=_cmdb_actor(request),
                           reason=payload.reason.strip(), before=previous,
                           after=new_snapshot, occurred_at=now))
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(409, "External source identity already belongs to another CI")
    return {**node, **new_snapshot}


@app.post("/api/cmdb/records/{ci_id}/verify")
def verify_cmdb_record(ci_id: str, payload: CmdbVerificationInput,
                       request: Request, db: Session = Depends(db_session)):
    node = _metadata_node(db, ci_id, request)
    key = node["ci_id"]
    record = db.get(CmdbRecord, key)
    if record is None:
        raise HTTPException(422, "Fill in configuration metadata before verification")
    previous = _cmdb_snapshot(record)
    if previous["revision"] != payload.expected_revision:
        raise HTTPException(409, "CMDB record revision changed. Reload before verifying.")
    if record.lifecycle == "retired":
        raise HTTPException(422, "Retired configuration items cannot be verified as active")
    policy = _class_definition(db, node["ci_class"])
    snapshot = {**node, **previous}
    issue = validate_custom_values(policy["fields"], previous["custom_values"])
    if issue:
        raise HTTPException(422, issue)
    missing = missing_required(snapshot, policy["required"], previous["custom_values"])
    if missing:
        raise HTTPException(422, "Missing required CMDB fields: " + ", ".join(missing))
    now = datetime.now(timezone.utc)
    result = db.execute(update(CmdbRecord).where(
        CmdbRecord.ci_id == key,
        CmdbRecord.revision == payload.expected_revision
    ).values(verification_status="verified", verified_at=now,
             evidence=payload.evidence.strip(), schema_revision=policy["revision"], updated_at=now,
             revision=payload.expected_revision + 1))
    if result.rowcount != 1:
        db.rollback()
        raise HTTPException(409, "Concurrent CMDB update. Reload before verifying.")
    db.expire(record)
    new_snapshot = _cmdb_snapshot(record)
    db.add(CmdbRecordAudit(ci_id=key, revision=new_snapshot["revision"],
                           action="verification", actor_role=_cmdb_actor(request),
                           reason=payload.evidence.strip(), before=previous,
                           after=new_snapshot, occurred_at=now))
    db.commit()
    return {**node, **new_snapshot}


@app.get("/api/cmdb/quality")
def cmdb_quality(request: Request, stale_days: int = Query(default=90, ge=1, le=3650),
                 db: Session = Depends(db_session)):
    graph = _cmdb_data(db)
    required = {item["id"]: item for item in _catalog_classes(db)}
    overlays = {row.ci_id: row for row in db.scalars(select(CmdbRecord)).all()}
    additional = _additional_quality_nodes(db, request)
    _apply_cmdb_overlays(additional, overlays, {key: cls["revision"] for key, cls in required.items()})
    graph["nodes"].extend(additional)
    now = datetime.now(timezone.utc)
    # Same existing systems read grant as the technology inventory, no
    # source names, values, links or credentials returned in the scorecard.
    from .monitoring import MonitoringSource, MonitoringLink
    from .technology_claims import technology_claims, system_claim_coverage
    technologies = db.scalars(select(SystemTechnology)).all()
    claims = technology_claims(technologies, db.scalars(select(SystemTechnologyObservation)).all(),
                               db.scalars(select(MonitoringSource)).all(),
                               db.scalars(select(MonitoringLink)).all(), now)
    coverage = system_claim_coverage(technologies, claims)
    items = []
    for node in graph["nodes"]:
        definition = required.get(node["ci_class"])
        needed = definition["required"] if definition else ["technical_owner", "lifecycle"]
        values = overlays[node["id"]].custom_values if node["id"] in overlays else {}
        metadata = _cmdb_snapshot(overlays[node["id"]]) if node["id"] in overlays else {}
        missing = missing_required({**node, **metadata}, needed, values or {})
        raw_date = node.get("verified_at")
        try:
            verified_time = datetime.fromisoformat(raw_date) if raw_date else None
            if verified_time and verified_time.tzinfo is None:
                verified_time = verified_time.replace(tzinfo=timezone.utc)
        except (ValueError, TypeError):
            verified_time = None
        verified = node["verification_status"] == "verified" and verified_time is not None
        stale = bool(verified and now - verified_time > timedelta(days=stale_days))
        field_labels = {
            "lifecycle": "Жизненный цикл", "owner": "Владелец",
            "technical_owner": "Технический ответственный", "criticality": "Критичность",
            "source_system": "Источник данных", "source_record_id": "ID в источнике",
            "notes": "Примечания",
            **{field["key"]: field["label"] for field in (definition or {}).get("fields", [])},
        }
        items.append({
            "ci_id": node["id"], "name": node["name"],
            "ci_class": node["ci_class"],
            "class_label": definition["label"] if definition else node["ci_class"],
            "missing": missing,
            "missing_labels": [field_labels.get(key, key) for key in missing],
            "verified_at": verified_time.isoformat() if verified_time else None,
            "completeness_percent": round(100 * (len(needed) - len(missing)) / len(needed)) if needed else 100,
            "required_fields": len(needed),
            "filled_required_fields": len(needed) - len(missing),
            "verified": verified, "stale": stale,
            # Technology observations are not evidence about other CI classes.
            "technology_claims": (
                coverage.get(node["id"][7:], {"registered": 0, "observed": 0, "conflicting": 0})
                if node["id"].startswith("system:") else None
            ),
            "verification_status": node["verification_status"],
            "source_system": node.get("source", "architecture_hub"),
        })
    return {
        "total": len(items),
        "verified": sum(item["verified"] for item in items),
        "stale": sum(item["stale"] for item in items),
        "missing_required": sum(bool(item["missing"]) for item in items),
        "stale_days": stale_days,
        "required_fields": sum(item["required_fields"] for item in items),
        "filled_required_fields": sum(item["filled_required_fields"] for item in items),
        "technology_claims": {
            "registered": sum(item["technology_claims"]["registered"] for item in items if item["technology_claims"]),
            "observed": sum(item["technology_claims"]["observed"] for item in items if item["technology_claims"]),
            "conflicting": sum(item["technology_claims"]["conflicting"] for item in items if item["technology_claims"]),
            "systems_with_conflicts": sum(bool(item["technology_claims"] and item["technology_claims"]["conflicting"]) for item in items),
            "systems_without_registered": sum(item["technology_claims"] is not None and not item["technology_claims"]["registered"] for item in items),
        },
        "items": items,
    }


class PasswordLoginInput(BaseModel):
    username: str = Field(default="", max_length=64)
    password: str = Field(min_length=1, max_length=256)


AUTH_ROLES = ("admin", "architect", "engineer", "security", "business_owner", "viewer")


def _safe_account(user: AuthUser) -> dict[str, Any]:
    return {"id": str(user.id), "username": user.username,
            "display_name": user.display_name, "role": user.role,
            "enabled": user.enabled, "created_at": user.created_at.isoformat() if user.created_at else None}


def _require_auth_admin(request: Request) -> None:
    # The legacy shared-password admin may bootstrap the first named user.
    if getattr(request.state, "role", None) != "admin":
        raise HTTPException(403, "Administrator privileges required")


def _prevent_last_admin(db: Session, account: AuthUser) -> None:
    if account.role != "admin" or not account.enabled:
        return
    others = db.scalars(select(AuthUser).where(
        AuthUser.role == "admin", AuthUser.enabled.is_(True),
        AuthUser.id != account.id)).first()
    if others is None:
        raise HTTPException(409, "Нельзя отключить или понизить роль последнего администратора")


class AuthUserCreate(BaseModel):
    username: str = Field(min_length=3, max_length=64,
                          pattern=r"^[a-z][a-z0-9._-]{2,63}$")
    display_name: str = Field(default="", max_length=120)
    password: str = Field(min_length=12, max_length=256)
    role: Literal["admin", "architect", "engineer", "security", "business_owner", "viewer"] = "viewer"


class AuthUserUpdate(BaseModel):
    display_name: str | None = Field(default=None, max_length=120)
    role: Literal["admin", "architect", "engineer", "security", "business_owner", "viewer"] | None = None
    enabled: bool | None = None


class AuthPasswordChange(BaseModel):
    password: str = Field(min_length=12, max_length=256)


class OwnPasswordChange(BaseModel):
    current_password: str = Field(min_length=1, max_length=256)
    new_password: str = Field(min_length=12, max_length=256)


@app.post("/api/auth/login")
def password_login(payload: PasswordLoginInput, request: Request,
                   db: Session = Depends(db_session)):
    """Exchange credentials for signed short-lived session; never return password hashes."""
    config = request.app.state.arch_hub_password_auth
    if config is None:
        raise HTTPException(503, "Вход по паролю ещё не настроен администратором")
    address = request.client.host if request.client else "unknown"
    if not login_allowed(address):
        raise HTTPException(429, "Слишком много попыток. Повторите позже.",
                            headers={"Retry-After": "120", "Cache-Control": "no-store"})
    username = payload.username.strip().lower()
    user = db.scalar(select(AuthUser).where(AuthUser.username == username)) if username else None
    if username:
        valid = bool(user and user.enabled and check_password(payload.password,
                     type(config)(password_hash=user.password_hash,
                                  signing_secret=config.signing_secret)))
    else:
        # Backwards-compatible entry point while team members migrate to accounts.
        valid = check_password(payload.password, config)
    record_login_attempt(address, success=valid)
    if not valid:
        raise HTTPException(401, "Неверный логин или пароль",
                            headers={"Cache-Control": "no-store"})
    token = (issue_user_session(config, str(user.id), user.session_version)
             if username and user else issue_session(config))
    return JSONResponse({"access_token": token, "token_type": "bearer",
                         "expires_in": SESSION_SECONDS},
                        headers={"Cache-Control": "no-store", "Pragma": "no-cache"})


@app.get("/api/auth/mode")
def auth_mode(request: Request):
    return JSONResponse({"open_access": request.app.state.arch_hub_open_access},
                        headers={"Cache-Control": "no-store"})


@app.get("/api/auth/me")
def auth_profile(request: Request):
    role = getattr(request.state, "role", "development")
    # The browser renders role-aware controls from this map, but authorization
    # remains enforced independently on every API request by access_middleware.
    permissions = dict(ROLE_ACCESS.get(role, ROLE_ACCESS["admin"] if role == "development" else {}))
    if role in ("admin", "architect"):
        permissions["board"] = "write"
    elif role in ("engineer", "security", "viewer"):
        permissions["board"] = "read"
    return {"id": getattr(request.state, "user_id", None),
            "username": getattr(request.state, "username", None),
            "display_name": getattr(request.state, "display_name", None),
            "role": role, "auth_kind": getattr(request.state, "auth_kind", "development"),
            "permissions": permissions}


@app.get("/api/auth/users")
def list_auth_users(request: Request, db: Session = Depends(db_session)):
    _require_auth_admin(request)
    return [_safe_account(u) for u in db.scalars(select(AuthUser).order_by(AuthUser.username)).all()]


@app.post("/api/auth/users", status_code=201)
def add_auth_user(payload: AuthUserCreate, request: Request, db: Session = Depends(db_session)):
    _require_auth_admin(request)
    if db.scalar(select(AuthUser.id).where(AuthUser.username == payload.username)):
        raise HTTPException(409, "Такой логин уже существует")
    user = AuthUser(username=payload.username, display_name=payload.display_name.strip(),
                    password_hash=make_password_hash(payload.password),
                    role=payload.role, enabled=True, session_version=1)
    db.add(user)
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(409, "Такой логин уже существует")
    db.refresh(user)
    return _safe_account(user)


@app.patch("/api/auth/users/{user_id}")
def update_auth_user(user_id: UUID, payload: AuthUserUpdate,
                     request: Request, db: Session = Depends(db_session)):
    _require_auth_admin(request)
    user = db.get(AuthUser, user_id)
    if user is None:
        raise HTTPException(404, "Пользователь не найден")
    next_role = payload.role if payload.role is not None else user.role
    next_enabled = payload.enabled if payload.enabled is not None else user.enabled
    if user.role == "admin" and user.enabled and (next_role != "admin" or not next_enabled):
        _prevent_last_admin(db, user)
    if payload.display_name is not None:
        user.display_name = payload.display_name.strip()
    if next_role != user.role or next_enabled != user.enabled:
        user.session_version += 1  # Invalidates previously issued sessions immediately.
    user.role = next_role
    user.enabled = next_enabled
    db.commit()
    db.refresh(user)
    return _safe_account(user)


@app.post("/api/auth/users/{user_id}/reset-password")
def reset_auth_user_password(user_id: UUID, payload: AuthPasswordChange,
                             request: Request, db: Session = Depends(db_session)):
    _require_auth_admin(request)
    user = db.get(AuthUser, user_id)
    if user is None:
        raise HTTPException(404, "Пользователь не найден")
    user.password_hash = make_password_hash(payload.password)
    user.session_version += 1
    db.commit()
    return {"status": "ok", "sessions_revoked": True}


@app.post("/api/auth/change-password")
def change_own_password(payload: OwnPasswordChange, request: Request,
                        db: Session = Depends(db_session)):
    uid = getattr(request.state, "user_id", None)
    if uid is None:
        raise HTTPException(403, "Изменение пароля доступно только личным учётным записям")
    user = db.get(AuthUser, UUID(uid))
    if user is None or not user.enabled:
        raise HTTPException(401, "Сеанс недействителен")
    if not check_password(payload.current_password, type(request.app.state.arch_hub_password_auth)(
            password_hash=user.password_hash,
            signing_secret=request.app.state.arch_hub_password_auth.signing_secret)):
        raise HTTPException(401, "Текущий пароль неверен")
    user.password_hash = make_password_hash(payload.new_password)
    user.session_version += 1
    db.commit()
    return {"status": "ok", "sessions_revoked": True}


@app.get("/api/auth/runtime-version")
def runtime_version(request: Request, db: Session = Depends(db_session)):
    _require_auth_admin(request)
    from .runtime_version import read_version
    return read_version(db.connection())


@app.get("/api/health")
def health():
    return {"status": "ok"}


@app.get("/api/objects", response_model=list[ObjectOut])
def list_objects(db: Session = Depends(db_session)):
    return db.scalars(select(ArchitectureObject).order_by(ArchitectureObject.name)).all()


@app.post("/api/objects", response_model=ObjectOut, status_code=201)
def add_object(payload: ObjectCreate, db: Session = Depends(db_session)):
    obj = ArchitectureObject(**payload.model_dump())
    db.add(obj)
    db.commit()
    db.refresh(obj)
    return obj


@app.put("/api/objects/{object_id}", response_model=ObjectOut)
def update_object(object_id: UUID, payload: ObjectCreate, db: Session = Depends(db_session)):
    obj = db.get(ArchitectureObject, object_id)
    if obj is None:
        raise HTTPException(status_code=404, detail="Object not found")
    for key, value in payload.model_dump().items():
        setattr(obj, key, value)
    db.commit()
    db.refresh(obj)
    return obj


def _contract_system(db: Session, system_id: UUID) -> ArchitectureObject:
    system = db.get(ArchitectureObject, system_id)
    if system is None or system.kind != "system":
        raise HTTPException(404, "Information system not found")
    return system


def _license_contract(db: Session, system_id: UUID, contract_id: UUID | None) -> None:
    if contract_id is not None:
        contract = db.get(SystemContract, contract_id)
        if contract is None or contract.system_id != system_id:
            raise HTTPException(422, "Contract must belong to the same information system")


@app.get("/api/systems/{system_id}/contracts", response_model=list[ContractOutput])
def list_system_contracts(system_id: UUID, db: Session = Depends(db_session)):
    _contract_system(db, system_id)
    return db.scalars(select(SystemContract).where(SystemContract.system_id == system_id).order_by(SystemContract.title, SystemContract.id)).all()


@app.post("/api/systems/{system_id}/contracts", response_model=ContractOutput, status_code=201)
def create_system_contract(system_id: UUID, payload: ContractInput, request: Request, db: Session = Depends(db_session)):
    _contract_system(db, system_id)
    row = SystemContract(system_id=system_id, **payload.model_dump())
    db.add(row); db.flush()
    audit_direct_edit(db, request, 'create_contract', row.id, None, payload.model_dump(), 'Создан договор ИС '+row.title)
    db.commit(); db.refresh(row)
    return row


@app.put("/api/systems/{system_id}/contracts/{contract_id}", response_model=ContractOutput)
def edit_system_contract(system_id: UUID, contract_id: UUID, payload: ContractInput, request: Request, db: Session = Depends(db_session)):
    _contract_system(db, system_id)
    row = db.get(SystemContract, contract_id)
    if not row or row.system_id != system_id:
        raise HTTPException(404, "Contract not found in this information system")
    before = ContractOutput.model_validate(row).model_dump(mode='json')
    for field, value in payload.model_dump().items():
        setattr(row, field, value)
    audit_direct_edit(db, request, 'update_contract', row.id, before, payload.model_dump(), 'Изменён договор ИС '+row.title)
    db.commit(); db.refresh(row)
    return row


@app.delete("/api/systems/{system_id}/contracts/{contract_id}", status_code=204)
def remove_system_contract(system_id: UUID, contract_id: UUID, request: Request, db: Session = Depends(db_session)):
    _contract_system(db, system_id)
    row = db.get(SystemContract, contract_id)
    if not row or row.system_id != system_id:
        raise HTTPException(404, "Contract not found in this information system")
    if db.scalar(select(SystemLicense.id).where(SystemLicense.contract_id == contract_id)):
        raise HTTPException(409, "Unlink associated licenses before removing the contract")
    audit_direct_edit(db, request, 'delete_contract', row.id, ContractOutput.model_validate(row).model_dump(mode='json'), None, 'Удалён договор ИС '+row.title)
    db.delete(row); db.commit()


@app.get("/api/systems/{system_id}/licenses", response_model=list[LicenseOutput])
def list_system_licenses(system_id: UUID, db: Session = Depends(db_session)):
    _contract_system(db, system_id)
    return db.scalars(select(SystemLicense).where(SystemLicense.system_id == system_id).order_by(SystemLicense.product, SystemLicense.id)).all()


@app.post("/api/systems/{system_id}/licenses", response_model=LicenseOutput, status_code=201)
def create_system_license(system_id: UUID, payload: LicenseInput, request: Request, db: Session = Depends(db_session)):
    _contract_system(db, system_id)
    _license_contract(db, system_id, payload.contract_id)
    row = SystemLicense(system_id=system_id, **payload.model_dump())
    db.add(row); db.flush()
    audit_direct_edit(db, request, 'create_license', row.id, None, payload.model_dump(), 'Создана лицензия '+row.product)
    db.commit(); db.refresh(row)
    return row


@app.put("/api/systems/{system_id}/licenses/{license_id}", response_model=LicenseOutput)
def edit_system_license(system_id: UUID, license_id: UUID, payload: LicenseInput, request: Request, db: Session = Depends(db_session)):
    _contract_system(db, system_id)
    row = db.get(SystemLicense, license_id)
    if not row or row.system_id != system_id:
        raise HTTPException(404, "License not found in this information system")
    _license_contract(db, system_id, payload.contract_id)
    before = LicenseOutput.model_validate(row).model_dump(mode='json')
    for field, value in payload.model_dump().items():
        setattr(row, field, value)
    audit_direct_edit(db, request, 'update_license', row.id, before, payload.model_dump(), 'Изменена лицензия '+row.product)
    db.commit(); db.refresh(row)
    return row


@app.delete("/api/systems/{system_id}/licenses/{license_id}", status_code=204)
def remove_system_license(system_id: UUID, license_id: UUID, request: Request, db: Session = Depends(db_session)):
    _contract_system(db, system_id)
    row = db.get(SystemLicense, license_id)
    if not row or row.system_id != system_id:
        raise HTTPException(404, "License not found in this information system")
    audit_direct_edit(db, request, 'delete_license', row.id, LicenseOutput.model_validate(row).model_dump(mode='json'), None, 'Удалена лицензия '+row.product)
    db.delete(row); db.commit()


def _validate_technology_component(db: Session, system_id: UUID,
                                   component_id: UUID | None) -> None:
    if component_id is None:
        return
    component = db.get(InfrastructureItem, component_id)
    if component is None or component.system_id != system_id:
        raise HTTPException(422, "Technology component must belong to the same information system")


def _check_technology_duplicate(db: Session, system_id: UUID, payload: TechnologyInput,
                                excluding: UUID | None = None) -> None:
    """Avoid accidental duplicate rows without merging versions or environments."""
    for record in db.scalars(
        select(SystemTechnology).where(SystemTechnology.system_id == system_id)
    ).all():
        if excluding is not None and record.id == excluding:
            continue
        if (record.name.strip().casefold() == payload.name.strip().casefold()
                and record.category == payload.category
                and record.version.strip().casefold() == payload.version.strip().casefold()
                and record.environment == payload.environment
                and record.component_id == payload.component_id):
            raise HTTPException(409, "Technology already exists in this environment and component")


@app.get("/api/systems/{system_id}/technologies", response_model=list[TechnologyOutput])
def list_system_technologies(system_id: UUID, db: Session = Depends(db_session)):
    _contract_system(db, system_id)
    return db.scalars(
        select(SystemTechnology).where(SystemTechnology.system_id == system_id)
        .order_by(SystemTechnology.category, SystemTechnology.name, SystemTechnology.version)
    ).all()


@app.post("/api/systems/{system_id}/technologies", response_model=TechnologyOutput, status_code=201)
def create_system_technology(system_id: UUID, payload: TechnologyInput, request: Request,
                             db: Session = Depends(db_session)):
    _contract_system(db, system_id)
    _validate_technology_component(db, system_id, payload.component_id)
    _check_technology_duplicate(db, system_id, payload)
    row = SystemTechnology(system_id=system_id, **payload.model_dump())
    db.add(row); db.flush()
    audit_direct_edit(db, request, "create_technology", row.id, None,
                      {"system_id":str(system_id), **payload.model_dump(mode="json")},
                      "Добавлена технология ИС "+row.name)
    db.commit(); db.refresh(row)
    return row


@app.put("/api/systems/{system_id}/technologies/{technology_id}", response_model=TechnologyOutput)
def update_system_technology(system_id: UUID, technology_id: UUID, payload: TechnologyInput,
                             request: Request, db: Session = Depends(db_session)):
    _contract_system(db, system_id)
    row = db.get(SystemTechnology, technology_id)
    if row is None or row.system_id != system_id:
        raise HTTPException(404, "Technology not found in this information system")
    _validate_technology_component(db, system_id, payload.component_id)
    _check_technology_duplicate(db, system_id, payload, excluding=row.id)
    before = TechnologyOutput.model_validate(row).model_dump(mode="json")
    for field, value in payload.model_dump().items():
        setattr(row, field, value)
    audit_direct_edit(db, request, "update_technology", row.id, before,
                      payload.model_dump(mode="json"), "Изменена технология ИС "+row.name)
    db.commit(); db.refresh(row)
    return row


@app.delete("/api/systems/{system_id}/technologies/{technology_id}", status_code=204)
def delete_system_technology(system_id: UUID, technology_id: UUID, request: Request,
                             db: Session = Depends(db_session)):
    _contract_system(db, system_id)
    row = db.get(SystemTechnology, technology_id)
    if row is None or row.system_id != system_id:
        raise HTTPException(404, "Technology not found in this information system")
    before = TechnologyOutput.model_validate(row).model_dump(mode="json")
    audit_direct_edit(db, request, "delete_technology", row.id, before, None,
                      "Удалена технология из паспорта ИС "+row.name)
    for observation in db.scalars(select(SystemTechnologyObservation)
                                  .where(SystemTechnologyObservation.technology_id == row.id)).all():
        db.delete(observation)
    db.delete(row); db.commit()


def _technology_monitor_link(db: Session, item: SystemTechnology, source_id: UUID) -> None:
    """Require an enabled, previously approved monitor for exactly this scope.

    The endpoint receives telemetry pushed by an authorized client and performs
    NO DNS, ICMP, HTTP, SSH, port scans or fetching of user-provided URLs.
    """
    from .monitoring import MonitoringSource, MonitoringLink
    source = db.get(MonitoringSource, source_id)
    if source is None or not source.enabled:
        raise HTTPException(422, "Monitoring source does not exist or is disabled")
    links = db.scalars(select(MonitoringLink).where(
        MonitoringLink.source_id == source_id,
        MonitoringLink.relation_kind == "monitors",
    )).all()
    approved = any(
        (link.target_type == "system" and link.target_id == item.system_id) or
        (link.target_type == "component" and item.component_id is not None
         and link.target_id == item.component_id)
        for link in links
    )
    if not approved:
        raise HTTPException(422, "Monitoring source has no approved monitoring link to this system or component")


@app.get("/api/systems/{system_id}/technology-observations", response_model=list[TechnologyObservationOutput])
def list_technology_observations(system_id: UUID, db: Session = Depends(db_session)):
    _contract_system(db, system_id)
    return db.scalars(select(SystemTechnologyObservation)
                      .where(SystemTechnologyObservation.system_id == system_id)
                      .order_by(SystemTechnologyObservation.observed_at.desc())
                      .limit(300)).all()


@app.post("/api/systems/{system_id}/technologies/{technology_id}/observations",
          response_model=TechnologyObservationOutput, status_code=201)
def record_technology_observation(system_id: UUID, technology_id: UUID,
                                  payload: TechnologyObservationInput,
                                  request: Request, db: Session = Depends(db_session)):
    _contract_system(db, system_id)
    item = db.get(SystemTechnology, technology_id)
    if item is None or item.system_id != system_id:
        raise HTTPException(404, "Technology does not belong to this system")
    _technology_monitor_link(db, item, payload.source_id)
    row = SystemTechnologyObservation(system_id=system_id, technology_id=technology_id,
                                      **payload.model_dump())
    db.add(row); db.flush()
    audit_direct_edit(db, request, "record_technology_observation", row.id, None,
                      {"technology_id":str(technology_id),"source_id":str(payload.source_id),
                       "observed_at":payload.observed_at.isoformat(),
                       "observed_version":payload.observed_version,
                       "reachable":payload.reachable},
                      "Получены сведения из разрешённого мониторинга")
    db.commit(); db.refresh(row)
    return row


@app.get("/api/systems/{system_id}/technology-source-claims")
def list_technology_source_claims(system_id: UUID, db: Session = Depends(db_session)):
    """Explicit latest claims per source/field; not the truncated observation history."""
    from .monitoring import MonitoringSource, MonitoringLink
    from .technology_claims import technology_claims
    _contract_system(db, system_id)
    technologies = db.scalars(select(SystemTechnology).where(SystemTechnology.system_id == system_id)).all()
    observations = db.scalars(select(SystemTechnologyObservation).where(
        SystemTechnologyObservation.system_id == system_id)).all()
    return technology_claims(technologies, observations, db.scalars(select(MonitoringSource)).all(),
                             db.scalars(select(MonitoringLink)).all())


@app.get("/api/technology-inventory")
def technology_inventory(q: str = Query(default="", max_length=200),
                         environment: str = Query(default="", max_length=24),
                         category: str = Query(default="", max_length=36),
                         conflicts_only: bool = Query(default=False),
                         db: Session = Depends(db_session)):
    """Cross-IS inventory for vulnerability triage – no host scans or CVE guesses.

    Observations are explicitly labelled as monitor-reported, not verified by Hub.
    """
    from .monitoring import MonitoringSource, MonitoringLink
    from .technology_claims import technology_claims, utc
    tech_rows = db.scalars(select(SystemTechnology).order_by(
        SystemTechnology.name, SystemTechnology.version, SystemTechnology.id)).all()
    systems = {row.id:row.name for row in db.scalars(select(ArchitectureObject)).all()}
    components = {row.id:row.name for row in db.scalars(select(InfrastructureItem)).all()}
    monitor_rows = db.scalars(select(MonitoringSource)).all()
    monitors = {row.id:row.name for row in monitor_rows}
    observations = db.scalars(select(SystemTechnologyObservation)
                              .order_by(SystemTechnologyObservation.observed_at.desc(),
                                        SystemTechnologyObservation.id.desc())).all()
    latest = {}
    for obs in observations:
        latest.setdefault(obs.technology_id, obs)
    source_claims = technology_claims(tech_rows, observations, monitor_rows,
                                     db.scalars(select(MonitoringLink)).all())
    today = datetime.now(timezone.utc).date()
    output = []
    for row in tech_rows:
        if environment and row.environment != environment:
            continue
        if category and row.category != category:
            continue
        obs = latest.get(row.id)
        claims = source_claims[str(row.id)]
        if conflicts_only and not any(claims[key] for key in ("version_disagreement", "reachability_disagreement", "passport_disagreement")):
            continue
        values = (row.name, row.version, row.category, row.environment,
                  systems.get(row.system_id, ""), components.get(row.component_id, ""),
                  obs.observed_version if obs else "",
                  *(claim["value"] for claim in claims["claims"] if claim["field"] == "version"))
        if q and q.strip().casefold() not in " ".join(str(value) for value in values).casefold():
            continue
        output.append({
            "id":str(row.id), "system_id":str(row.system_id),
            "system_name":systems.get(row.system_id, ""),
            "component_id":str(row.component_id) if row.component_id else None,
            "component_name":components.get(row.component_id, "") if row.component_id else "",
            "name":row.name, "category":row.category,
            "version":row.version, "environment":row.environment,
            "lifecycle":row.lifecycle, "verification":row.verification,
            "support_end_date":row.support_end_date.isoformat() if row.support_end_date else None,
            "out_of_support":bool(row.support_end_date and row.support_end_date < today),
            "observed_version":obs.observed_version if obs else "",
            "reachable":obs.reachable if obs else None,
            "observed_at":utc(obs.observed_at).isoformat() if obs else None,
            "observation_source":monitors.get(obs.source_id, "") if obs else "",
            "source_claims": claims,
            "version_mismatch":bool(obs and row.version and obs.observed_version
                                    and obs.observed_version != row.version),
        })
    return {"count":len(output), "items":output}


@app.delete("/api/objects/{object_id}", status_code=204)
def delete_object(object_id: UUID, db: Session = Depends(db_session)):
    obj = db.get(ArchitectureObject, object_id)
    if obj is None:
        raise HTTPException(status_code=404, detail="Object not found")
    if (db.scalar(select(SystemContract.id).where(SystemContract.system_id == object_id)) or
            db.scalar(select(SystemLicense.id).where(SystemLicense.system_id == object_id)) or
            db.scalar(select(SystemTechnology.id).where(SystemTechnology.system_id == object_id))):
        raise HTTPException(409, "Remove IS contract, licence and technology records before deleting the system")
    for rel in db.scalars(select(Relation).where((Relation.source_id == object_id) | (Relation.target_id == object_id))).all():
        db.delete(rel)
    # ProcessSystem and process steps reference the canonical IS identity.
    from .process_passports import ProcessStep
    if db.scalar(select(ProcessSystem.id).where(ProcessSystem.system_id == object_id)) or \
       db.scalar(select(ProcessStep.id).where(ProcessStep.system_id == object_id)):
        raise HTTPException(409, "System is used by business processes; unlink it first")
    # Diagram positions may contain orphan IDs; UI filters them on load.
    db.delete(obj)
    db.commit()


@app.get("/api/metamodel/relation-types")
def list_logical_relation_types():
    """Machine-readable contract for links on the logical IS architecture map."""
    return get_logical_relation_types()


@app.get("/api/metamodel/relation-audit")
def audit_legacy_relations(db: Session = Depends(db_session)):
    """Read-only inventory of legacy link kinds, duplicates and invalid endpoints.

    This endpoint does not migrate or modify source records.
    """
    kinds = {str(obj.id): obj.kind for obj in db.scalars(select(ArchitectureObject)).all()}
    rows = [
        {"id": str(row.id), "source_id": str(row.source_id),
         "target_id": str(row.target_id), "kind": row.kind}
        for row in db.scalars(select(Relation)).all()
    ]
    return summarize_legacy_relations(kinds, rows)


@app.get("/api/relations", response_model=list[RelationOut])
def list_relations(db: Session = Depends(db_session)):
    return db.scalars(select(Relation)).all()


@app.post("/api/relations", response_model=RelationOut, status_code=201)
def add_relation(payload: RelationCreate, db: Session = Depends(db_session)):
    _validate_logical_relation(payload, db)
    rel = Relation(**payload.model_dump())
    db.add(rel)
    return _commit_logical_relation(rel, db)


def _validate_logical_relation_endpoints(db: Session, kind: str, source_id: UUID, target_id: UUID):
    if source_id == target_id:
        raise HTTPException(status_code=422, detail="Self-connections are not supported in MVP")
    source = db.get(ArchitectureObject, source_id)
    target = db.get(ArchitectureObject, target_id)
    if source is None or target is None:
        raise HTTPException(status_code=422, detail="Both objects must exist")
    error = logical_relation_validation_error(kind, source.kind, target.kind)
    if error:
        raise HTTPException(status_code=422, detail=error)


def _validate_logical_relation(payload: RelationCreate, db: Session, exclude_id: UUID | None = None):
    _validate_logical_relation_endpoints(db, payload.kind, payload.source_id, payload.target_id)
    # Existing configurable CMDB class rules are applied after the static
    # canonical type contract. The generic IS map never stores technical flows.
    if payload.kind in RELATION_KINDS:
        _check_relation_allowed(db, payload.kind, "application", "application")
    query = select(Relation).where(
        Relation.source_id == payload.source_id,
        Relation.target_id == payload.target_id,
        Relation.kind == payload.kind,
    )
    if exclude_id is not None:
        query = query.where(Relation.id != exclude_id)
    if db.scalars(query).first() is not None:
        raise HTTPException(status_code=409, detail="Такая направленная связь ИС уже существует")


def _commit_logical_relation(rel: Relation, db: Session):
    try:
        db.commit()
    except IntegrityError as exc:
        # The partial DB unique index is authoritative when concurrent
        # requests pass the application-level duplicate check simultaneously.
        db.rollback()
        raise HTTPException(
            status_code=409, detail="Такая направленная связь ИС уже существует"
        ) from exc
    db.refresh(rel)
    return rel


@app.put("/api/relations/{relation_id}", response_model=RelationOut)
def update_relation(relation_id: UUID, payload: RelationCreate, db: Session = Depends(db_session)):
    rel = db.get(Relation, relation_id)
    if rel is None:
        raise HTTPException(status_code=404, detail="Relation not found")
    if rel.kind not in {"depends_on", "integrates_with"}:
        raise HTTPException(status_code=422, detail="Историческая связь доступна только для просмотра")
    _validate_logical_relation(payload, db, exclude_id=relation_id)
    for field, value in payload.model_dump().items():
        setattr(rel, field, value)
    return _commit_logical_relation(rel, db)


@app.delete("/api/relations/{relation_id}", status_code=204)
def delete_relation(relation_id: UUID, db: Session = Depends(db_session)):
    rel = db.get(Relation, relation_id)
    if rel is None:
        raise HTTPException(status_code=404, detail="Relation not found")
    db.delete(rel)
    db.commit()


def layer_region_output(region: ArchitectureLayerRegion) -> dict:
    return {"group_key": region.group_key, "x": region.x, "y": region.y,
            "width": region.width, "height": region.height, "color": region.color,
            "opacity": region.opacity, "revision": region.revision,
            "members": region.members}


@app.get("/api/diagrams/layer-regions", response_model=list[LayerRegionOutput])
def list_layer_regions(db: Session = Depends(db_session)):
    return [layer_region_output(region) for region in db.scalars(
        select(ArchitectureLayerRegion).order_by(ArchitectureLayerRegion.group_key)
    ).all()]


def _persist_layer_regions(
    writes: list[tuple[str, LayerRegionInput]], request: Request, db: Session,
) -> list[dict]:
    """Validate every region, then commit all geometry and audit entries atomically.

    A saved region must carry the version that the editor originally loaded.
    A compare-and-swap UPDATE protects against a concurrent writer after read.
    Geometric membership never writes canonical business or network relations.
    """
    keys = [group_key for group_key, _ in writes]
    if len(keys) != len(set(keys)):
        raise HTTPException(422, "Область не может повторяться в одном пакете")
    staged: list[tuple[str, LayerRegionInput, ArchitectureLayerRegion | None, dict | None, dict]] = []
    for group_key, payload in writes:
        if not re.fullmatch(r"(business|network):[a-zA-Z0-9:-]{1,110}", group_key):
            raise HTTPException(422, "Некорректный идентификатор слоя")
        try:
            if group_key.startswith("business:process:"):
                owner = db.get(BusinessProcess, UUID(group_key.removeprefix("business:process:")))
            elif group_key.startswith("business:"):
                owner = db.get(BusinessCategory, UUID(group_key.removeprefix("business:")))
            else:
                owner = db.get(NetworkSegment, UUID(group_key.removeprefix("network:")))
        except ValueError as exc:
            raise HTTPException(422, "Некорректный идентификатор слоя") from exc
        if owner is None:
            raise HTTPException(404, "Категория или сеть не найдена")

        members = list(dict.fromkeys(payload.members))
        if members:
            existing = set(db.scalars(select(ArchitectureObject.id).where(
                ArchitectureObject.id.in_(members),
                ArchitectureObject.kind == "system",
            )).all())
            if len(existing) != len(members):
                raise HTTPException(422, "В области допускаются только существующие информационные системы")
        region = db.get(ArchitectureLayerRegion, group_key)
        stored_revision = region.revision if region is not None else None
        if payload.expected_revision != stored_revision:
            raise HTTPException(
                409, "Область изменена другим пользователем. Обновите представление перед сохранением."
            )
        after = {
            "group_key": group_key,
            **payload.model_dump(exclude={"expected_revision"}),
            "members": [str(member) for member in members],
            "revision": 1 if region is None else region.revision + 1,
        }
        before = layer_region_output(region) if region is not None else None
        staged.append((group_key, payload, region, before, after))

    try:
        for group_key, payload, region, before, after in staged:
            geometry = {field: getattr(payload, field) for field in (
                "x", "y", "width", "height", "color", "opacity"
            )}
            geometry["members"] = after["members"]
            now = datetime.now(timezone.utc)
            if region is None:
                db.add(ArchitectureLayerRegion(
                    group_key=group_key, revision=1, updated_at=now, **geometry
                ))
            else:
                result = db.execute(update(ArchitectureLayerRegion).where(
                    ArchitectureLayerRegion.group_key == group_key,
                    ArchitectureLayerRegion.revision == payload.expected_revision,
                ).values(**geometry, revision=after["revision"], updated_at=now))
                if result.rowcount != 1:
                    db.rollback()
                    raise HTTPException(
                        409, "Область изменена другим пользователем. Обновите представление перед сохранением."
                    )
            db.add(BoardAudit(
                actor=board_actor(request),
                reason="Изменение визуальной архитектурной области",
                changes=[{
                    "action": "update_architecture_layer_region",
                    "id": group_key, "before": before, "after": after,
                }],
            ))
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(
            409, "Область изменена конкурентным запросом. Обновите представление."
        ) from exc
    return [after for _, _, _, _, after in staged]


@app.put("/api/diagrams/layer-regions", response_model=list[LayerRegionOutput])
def save_layer_regions_batch(payload: LayerRegionBatch, request: Request,
                             db: Session = Depends(db_session)):
    """All-or-nothing save for an architectural view containing many regions."""
    return _persist_layer_regions(
        [(item.group_key, item) for item in payload.regions], request, db
    )


@app.put("/api/diagrams/layer-regions/{group_key:path}", response_model=LayerRegionOutput)
def save_layer_region(group_key: str, payload: LayerRegionInput,
                      request: Request, db: Session = Depends(db_session)):
    """Single-region compatibility API, also subject to revision preconditions."""
    return _persist_layer_regions([(group_key, payload)], request, db)[0]

@app.get("/api/diagrams", response_model=list[DiagramOut])
def list_diagrams(db: Session = Depends(db_session)):
    return db.scalars(select(Diagram).order_by(Diagram.name)).all()


@app.post("/api/diagrams", response_model=DiagramOut, status_code=201)
def add_diagram(payload: DiagramCreate, db: Session = Depends(db_session)):
    diagram = Diagram(**payload.model_dump())
    db.add(diagram)
    db.commit()
    db.refresh(diagram)
    return diagram


@app.put("/api/diagrams/{diagram_id}", response_model=DiagramOut)
def save_diagram(diagram_id: UUID, payload: DiagramCreate, db: Session = Depends(db_session)):
    diagram = db.get(Diagram, diagram_id)
    if diagram is None:
        raise HTTPException(status_code=404, detail="Diagram not found")
    diagram.name = payload.name
    diagram.positions = payload.positions
    diagram.updated_at = datetime.now(timezone.utc)
    db.commit()
    db.refresh(diagram)
    return diagram


# Safe, repeatable import of demonstrational data based on essential_gsp_demo.xlsx.
# Existing user-created objects and diagrams are never removed or overwritten.
DEMO_SYSTEMS = [
    ("Naumen", "ITSM", "Управление заявками и ИТ-услугами"),
    ("1С ЗУП", "HRM", "Кадровый учёт, данные сотрудников"),
    ("DATAREON", "Интеграционная платформа", "Обмен данными между системами"),
    ("Active Directory", "Каталог", "Учётные записи и группы"),
    ("Bitrix24", "BPM / CRM", "Бизнес-процессы и задачи"),
    ("ЕИБД", "Реестр идентификаторов", "Единая идентификация и жизненный цикл идентификаторов сотрудников; детали уточняются"),
    ("Телефонный справочник", "Корпоративный справочник", "Каталог контактных данных сотрудников; состав и источники уточняются"),
]
DEMO_FLOWS = [
    ("1С ЗУП", "DATAREON", "Телефонный справочник · способ и периодичность уточнить"),
    ("DATAREON", "Naumen", "Данные справочника сотрудников · API (параметры уточнить)"),
    ("1С ЗУП", "Active Directory", "Данные сотрудников · 1 раз в час (проверить актуальность)"),
]


@app.post("/api/demo/load")
def load_demo(db: Session = Depends(db_session)):
    """Add sample systems/flows idempotently; leave existing real data untouched."""
    existing = db.scalars(select(ArchitectureObject)).all()
    by_name = {o.name.casefold(): o for o in existing}
    sample: dict[str, ArchitectureObject] = {}
    added_objects = 0
    added_relations = 0
    for name, subtype, description in DEMO_SYSTEMS:
        obj = by_name.get(name.casefold())
        if obj is None:
            obj = ArchitectureObject(
                name=name, kind="system", description=description, status="demo",
                attributes={"subtype": subtype, "origin": "demo", "verification": "requires_review"}
            )
            db.add(obj)
            db.flush()
            by_name[name.casefold()] = obj
            added_objects += 1
        sample[name] = obj
    existing_relations = db.scalars(select(Relation)).all()
    relation_keys = {(r.source_id, r.target_id, r.kind) for r in existing_relations}
    for source, target, description in DEMO_FLOWS:
        s_id, t_id = sample[source].id, sample[target].id
        key = (s_id, t_id, "data_flow")
        if key not in relation_keys:
            db.add(Relation(source_id=s_id, target_id=t_id, kind="data_flow", description=description))
            relation_keys.add(key)
            added_relations += 1
    diagram = db.scalars(select(Diagram).where(Diagram.name == "Демо · Архитектура ГСП")).first()
    if diagram is None:
        positions = {
            str(sample[name].id): {"x": x, "y": y}
            for name, x, y in [
                ("1С ЗУП", 35, 70), ("DATAREON", 335, 70),
                ("Naumen", 635, 60), ("Active Directory", 335, 255),
                ("Bitrix24", 635, 255), ("ЕИБД", 35, 255),
                ("Телефонный справочник", 335, 430)
            ]
        }
        diagram = Diagram(name="Демо · Архитектура ГСП", positions=positions)
        db.add(diagram)
        db.flush()
    db.commit()
    return {
        "diagram_id": str(diagram.id),
        "created_objects": added_objects,
        "created_relations": added_relations,
        "notice": "Демонстрационные сведения. Неподтверждённые параметры требуют уточнения."
    }


# Infrastructure is deliberately separate from logical systems.
# No assumptions about real IPs, VLANs or services are hardcoded.
@app.get("/api/infra", response_model=list[InfraOutput])
def list_infra(system_id: UUID | None = None, db: Session = Depends(db_session)):
    query = select(InfrastructureItem)
    if system_id:
        query = query.where(InfrastructureItem.system_id == system_id)
    return db.scalars(query.order_by(InfrastructureItem.name)).all()


@app.post("/api/infra", response_model=InfraOutput, status_code=201)
def create_infra(payload: InfraInput, request: Request, db: Session = Depends(db_session)):
    if not db.get(ArchitectureObject, payload.system_id):
        raise HTTPException(422, "System not found")
    if payload.parent_id:
        parent = db.get(InfrastructureItem, payload.parent_id)
        if not parent or parent.system_id != payload.system_id:
            raise HTTPException(422, "Parent must be in the same system")
    item = InfrastructureItem(**payload.model_dump())
    db.add(item)
    db.flush()
    audit_direct_edit(db, request, "create_vm", item.id, None,
                      payload.model_dump(), "Создан компонент " + item.name)
    db.commit()
    db.refresh(item)
    return item


class PlacementMove(BaseModel):
    id: UUID
    previous: UUID | None
    target: UUID | None


@app.put("/api/infra/placement/{system_id}", status_code=204)
def move_components(system_id: UUID, moves: list[PlacementMove], request: Request, db: Session = Depends(db_session)):
    if len({move.id for move in moves}) != len(moves):
        raise HTTPException(422, "Компонент указан несколько раз")
    for move in moves:
        item = db.get(InfrastructureItem, move.id)
        if not item or item.system_id != system_id or item.kind in {"vm", "server", "host", "storage", "switch", "router", "firewall", "gateway", "access_point", "vpn", "load_balancer"}:
            raise HTTPException(422, "Выберите компонент этой ИС")
        if move.target:
            host = db.get(InfrastructureItem, move.target)
            if not host or host.kind != "vm" or host.system_id != system_id:
                raise HTTPException(422, "Выберите ВМ этой ИС")
            seen = {item.id}
            while host:
                if host.id in seen:
                    raise HTTPException(422, "Циклическое размещение")
                seen.add(host.id)
                host = db.get(InfrastructureItem, host.parent_id) if host.parent_id else None
        result = db.execute(update(InfrastructureItem).where(
            InfrastructureItem.id == item.id, InfrastructureItem.parent_id == move.previous
        ).values(parent_id=move.target))
        if result.rowcount != 1:
            raise HTTPException(409, "Размещение изменилось. Обновите страницу")
        audit_direct_edit(db, request, "update_vm", item.id, {"parent_id": move.previous},
                          {"parent_id": move.target}, "Изменено размещение " + item.name)
    db.commit()


@app.put("/api/infra/{item_id}", response_model=InfraOutput)
def update_infra(item_id: UUID, payload: InfraInput, request: Request, db: Session = Depends(db_session)):
    item = db.get(InfrastructureItem, item_id)
    if not item:
        raise HTTPException(404, "Item not found")
    if not db.get(ArchitectureObject, payload.system_id):
        raise HTTPException(422, "System not found")
    if payload.parent_id:
        parent = db.get(InfrastructureItem, payload.parent_id)
        if not parent or parent.system_id != payload.system_id or parent.id == item_id:
            raise HTTPException(422, "Invalid parent")
        cursor = parent
        while cursor.parent_id:
            if cursor.parent_id == item_id:
                raise HTTPException(422, "Containment cycle")
            cursor = db.get(InfrastructureItem, cursor.parent_id)
            if cursor is None:
                break
    before = {key: getattr(item, key) for key in payload.model_fields}
    for k, v in payload.model_dump().items():
        setattr(item, k, v)
    after = payload.model_dump()
    if before != after:
        audit_direct_edit(db, request, "update_vm", item.id, before, after,
                          "Изменён компонент " + item.name)
    db.commit()
    db.refresh(item)
    return item


@app.post("/api/demo/attributes")
def seed_demo_attributes(db: Session = Depends(db_session)):
    """Add synthetic metadata for existing enterprise-demo flows; safe to repeat."""
    specs = [
        ("employee_id", "Идентификатор сотрудника", "string", "internal", "Стабильный ключ записи сотрудника"),
        ("full_name", "ФИО сотрудника", "string", "personal", "Отображаемое имя в справочнике"),
        ("department", "Подразделение", "string", "internal", "Организационная принадлежность"),
        ("position", "Должность", "string", "internal", "Должность в организационной структуре"),
        ("work_email", "Рабочая почта", "string", "personal", "Контактный адрес"),
        ("work_phone", "Рабочий телефон", "string", "personal", "Контактный номер"),
        ("employment_status", "Статус занятости", "enum", "internal", "Состояние трудовых отношений"),
        ("account_id", "Идентификатор учётной записи", "string", "internal", "Технический идентификатор пользователя"),
        ("login", "Логин", "string", "internal", "Имя учётной записи"),
        ("group_code", "Код группы доступа", "string", "restricted", "Идентификатор группы авторизации"),
        ("oidc_subject", "OIDC subject", "string", "internal", "Субъект токена идентификации, не сам токен"),
    ]
    existing = {a.code: a for a in db.scalars(select(DataAttribute)).all()}
    added_attributes = 0
    for code, name, dtype, sensitivity, description in specs:
        if code not in existing:
            row = DataAttribute(code=code, name=name, data_type=dtype,
                                sensitivity=sensitivity, description="ДЕМО: " + description)
            db.add(row)
            db.flush()
            existing[code] = row
            added_attributes += 1
    flows = {f.name: f for f in db.scalars(select(DataFlow)).all()
             if f.data_description.startswith("ДЕМО: ")}
    systems = {o.name: o for o in db.scalars(select(ArchitectureObject)).all()}
    mapping_specs = [
        ("Кадровые события", "DATAREON", ["employee_id", "full_name", "department", "position", "work_email", "work_phone", "employment_status"]),
        ("Обновление справочника", "Телефонный справочник", ["employee_id", "full_name", "department", "position", "work_email", "work_phone"]),
        ("Запись в API", "Телефонный справочник", ["employee_id", "full_name", "department", "position"]),
        ("Справочные данные в Naumen", "Naumen", ["employee_id", "full_name", "department", "work_email"]),
        ("Идентификаторы для процессов", "ЕИБД", ["employee_id", "account_id", "login"]),
        ("Сопоставление пользователей", "ЕИБД", ["employee_id", "account_id"]),
        ("Получение идентификаторов", "ЕИБД", ["employee_id", "account_id"]),
        ("Вход пользователей Bitrix24", "Keycloak", ["account_id", "login", "oidc_subject"]),
        ("Вход пользователей Naumen", "Keycloak", ["account_id", "login", "oidc_subject"]),
        ("Вход пользователей справочника", "Keycloak", ["account_id", "login", "oidc_subject"]),
        ("Федерация идентичностей", "Active Directory", ["account_id", "login", "group_code"]),
    ]
    existing_uses = {(u.flow_id, u.attribute_id, u.consumer_system_id)
                     for u in db.scalars(select(FlowDataUse)).all() if u.process_id is None}
    added_mappings = 0
    for flow_name, consumer, codes in mapping_specs:
        flow, system = flows.get(flow_name), systems.get(consumer)
        if flow is None or system is None:
            continue
        for code in codes:
            key = (flow.id, existing[code].id, system.id)
            if key in existing_uses:
                continue
            db.add(FlowDataUse(flow_id=flow.id, attribute_id=existing[code].id,
                               consumer_system_id=system.id, process_id=None,
                               purpose="ДЕМО: используется системой «" + consumer + "» в потоке «" + flow_name + "»",
                               verification="assumed"))
            existing_uses.add(key)
            added_mappings += 1
    db.commit()
    return {"added_attributes": added_attributes, "added_mappings": added_mappings,
            "total_demo_attributes": len(specs)}


@app.get("/api/data-attributes", response_model=list[AttributeOutput])
def list_data_attributes(db: Session = Depends(db_session)):
    return db.scalars(select(DataAttribute).order_by(DataAttribute.code)).all()


@app.post("/api/data-attributes", response_model=AttributeOutput, status_code=201)
def create_data_attribute(payload: AttributeInput, db: Session = Depends(db_session)):
    if db.scalars(select(DataAttribute).where(DataAttribute.code == payload.code)).first():
        raise HTTPException(409, "Attribute code already exists")
    item = DataAttribute(**payload.model_dump())
    db.add(item)
    db.commit()
    db.refresh(item)
    return item


@app.put("/api/data-attributes/{attribute_id}", response_model=AttributeOutput)
def update_data_attribute(attribute_id: UUID, payload: AttributeInput, db: Session = Depends(db_session)):
    item = db.get(DataAttribute, attribute_id)
    if item is None:
        raise HTTPException(404, "Attribute not found")
    conflict = db.scalars(select(DataAttribute).where(
        DataAttribute.code == payload.code, DataAttribute.id != attribute_id)).first()
    if conflict:
        raise HTTPException(409, "Attribute code already exists")
    for key, value in payload.model_dump().items():
        setattr(item, key, value)
    db.commit()
    db.refresh(item)
    return item


@app.get("/api/flow-data-uses", response_model=list[FlowUseOutput])
def list_flow_data_uses(flow_id: UUID | None = None, db: Session = Depends(db_session)):
    stmt = select(FlowDataUse).order_by(FlowDataUse.id)
    if flow_id is not None:
        stmt = stmt.where(FlowDataUse.flow_id == flow_id)
    return db.scalars(stmt).all()


@app.post("/api/flow-data-uses", response_model=FlowUseOutput, status_code=201)
def create_flow_data_use(payload: FlowUseInput, db: Session = Depends(db_session)):
    if db.get(DataFlow, payload.flow_id) is None:
        raise HTTPException(422, "Unknown flow")
    if db.get(DataAttribute, payload.attribute_id) is None:
        raise HTTPException(422, "Unknown attribute")
    if payload.process_id and db.get(BusinessProcess, payload.process_id) is None:
        raise HTTPException(422, "Unknown business process")
    if payload.consumer_system_id and db.get(ArchitectureObject, payload.consumer_system_id) is None:
        raise HTTPException(422, "Unknown consuming system")
    duplicate = db.scalars(select(FlowDataUse).where(
        FlowDataUse.flow_id == payload.flow_id,
        FlowDataUse.attribute_id == payload.attribute_id,
        FlowDataUse.process_id == payload.process_id,
        FlowDataUse.consumer_system_id == payload.consumer_system_id,
    )).first()
    if duplicate is not None:
        raise HTTPException(409, "Attribute is already mapped to this flow, process and system")
    mapping = FlowDataUse(**payload.model_dump())
    db.add(mapping)
    db.commit()
    db.refresh(mapping)
    return mapping


@app.delete("/api/flow-data-uses/{mapping_id}", status_code=204)
def delete_flow_data_use(mapping_id: UUID, db: Session = Depends(db_session)):
    mapping = db.get(FlowDataUse, mapping_id)
    if mapping is None:
        raise HTTPException(404, "Mapping not found")
    db.delete(mapping)
    db.commit()


@app.get("/api/flows/{flow_id}/data-map")
def flow_data_map(flow_id: UUID, db: Session = Depends(db_session)):
    flow = db.get(DataFlow, flow_id)
    if flow is None:
        raise HTTPException(404, "Flow not found")
    rows = db.scalars(select(FlowDataUse).where(FlowDataUse.flow_id == flow_id)).all()
    attributes = {a.id: a for a in db.scalars(select(DataAttribute).where(
        DataAttribute.id.in_([row.attribute_id for row in rows]))).all()} if rows else {}
    processes = {p.id: p for p in db.scalars(select(BusinessProcess).where(
        BusinessProcess.id.in_([row.process_id for row in rows if row.process_id]))).all()} if rows else {}
    systems = {x.id: x for x in db.scalars(select(ArchitectureObject).where(
        ArchitectureObject.id.in_([row.consumer_system_id for row in rows if row.consumer_system_id]))).all()} if rows else {}
    return {
        "flow_id": flow.id, "source_id": flow.source_id, "target_id": flow.target_id,
        "revision": _flow_map_revision(rows),
        "attributes": [
            {"id": row.id, "attribute_id": row.attribute_id,
             "code": attributes[row.attribute_id].code,
             "name": attributes[row.attribute_id].name,
             "data_type": attributes[row.attribute_id].data_type,
             "sensitivity": attributes[row.attribute_id].sensitivity,
             "process_id": row.process_id,
             "process_name": processes[row.process_id].name if row.process_id else None,
             "consumer_system_id": row.consumer_system_id,
             "consumer_system_name": systems[row.consumer_system_id].name if row.consumer_system_id else None,
             "purpose": row.purpose, "verification": row.verification}
            for row in rows
        ],
    }


# Reviewed changes to the metadata catalog of a saved data flow.
# This is separate from canvas/layout revisions; both use the same audit journal.
class FlowMapEdit(BaseModel):
    action: Literal["add", "update", "remove"]
    id: UUID | None = None
    attribute_id: UUID | None = None
    process_id: UUID | None = None
    consumer_system_id: UUID | None = None
    purpose: str = Field(default="", max_length=2000)
    verification: Literal["draft", "assumed", "verified"] = "draft"


class FlowMapEditBatch(BaseModel):
    expected_revision: str = Field(pattern=r"^[a-f0-9]{64}$")
    reason: str = Field(min_length=3, max_length=1000)
    operations: list[FlowMapEdit] = Field(min_length=1, max_length=50)


def _flow_map_details(row: FlowDataUse) -> dict[str, Any]:
    return {
        "attribute_id": str(row.attribute_id),
        "process_id": str(row.process_id) if row.process_id else None,
        "consumer_system_id": str(row.consumer_system_id) if row.consumer_system_id else None,
        "purpose": row.purpose,
        "verification": row.verification,
    }


def _flow_map_revision(rows: list[FlowDataUse]) -> str:
    """Deterministic optimistic token: direct/legacy edits also invalidate drafts."""
    payload = [
        {"id": str(row.id), **_flow_map_details(row)}
        for row in sorted(rows, key=lambda row: str(row.id))
    ]
    return hashlib.sha256(json.dumps(payload, sort_keys=True, ensure_ascii=False).encode("utf-8")).hexdigest()


def _apply_flow_map_edit(flow_id: UUID, payload: FlowMapEditBatch, db: Session) -> list[dict[str, Any]]:
    if db.get(DataFlow, flow_id) is None:
        raise HTTPException(404, "Flow not found")
    rows = db.scalars(select(FlowDataUse).where(FlowDataUse.flow_id == flow_id)).all()
    if _flow_map_revision(rows) != payload.expected_revision:
        raise HTTPException(409, "Flow data map changed. Reload and review the changes again")
    present = {row.id: row for row in rows}
    changes: list[dict[str, Any]] = []
    for operation in payload.operations:
        if operation.action == "remove":
            if operation.id is None or operation.id not in present:
                raise HTTPException(422, "Mapping to remove must belong to this flow")
            row = present.pop(operation.id)
            before = _flow_map_details(row)
            db.delete(row)
            changes.append({"action": "remove_flow_attribute", "id": str(row.id),
                            "before": before, "after": None})
            continue

        if operation.attribute_id is None:
            raise HTTPException(422, "Attribute is required for add/update")
        if db.get(DataAttribute, operation.attribute_id) is None:
            raise HTTPException(422, "Unknown attribute")
        if operation.process_id is not None and db.get(BusinessProcess, operation.process_id) is None:
            raise HTTPException(422, "Unknown business process")
        if operation.consumer_system_id is not None and db.get(ArchitectureObject, operation.consumer_system_id) is None:
            raise HTTPException(422, "Unknown consuming system")
        identity = (operation.attribute_id, operation.process_id, operation.consumer_system_id)
        if any((r.attribute_id, r.process_id, r.consumer_system_id) == identity
               for r in present.values() if r.id != operation.id):
            raise HTTPException(409, "Attribute already mapped in this business/process context")
        values = {
            "attribute_id": operation.attribute_id,
            "process_id": operation.process_id,
            "consumer_system_id": operation.consumer_system_id,
            "purpose": operation.purpose.strip(),
            "verification": operation.verification,
        }
        if operation.action == "add":
            if operation.id is not None:
                raise HTTPException(422, "New mapping must not specify an id")
            row = FlowDataUse(flow_id=flow_id, **values)
            db.add(row)
            db.flush()
            present[row.id] = row
            changes.append({"action": "add_flow_attribute", "id": str(row.id),
                            "before": None, "after": _flow_map_details(row)})
        else:
            if operation.id is None or operation.id not in present:
                raise HTTPException(422, "Mapping to update must belong to this flow")
            row = present[operation.id]
            before = _flow_map_details(row)
            for field, value in values.items():
                setattr(row, field, value)
            after = _flow_map_details(row)
            if before == after:
                raise HTTPException(422, "Mapping has no changes")
            changes.append({"action": "update_flow_attribute", "id": str(row.id),
                            "before": before, "after": after})
    db.flush()
    return changes


@app.post("/api/flows/{flow_id}/data-map/preview")
def preview_flow_data_edit(flow_id: UUID, payload: FlowMapEditBatch,
                           db: Session = Depends(db_session)):
    try:
        changes = _apply_flow_map_edit(flow_id, payload, db)
        return {"changes": changes, "count": len(changes), "review_required": True}
    finally:
        db.rollback()


@app.post("/api/flows/{flow_id}/data-map/commit")
def commit_flow_data_edit(flow_id: UUID, payload: FlowMapEditBatch, request: Request,
                          db: Session = Depends(db_session)):
    try:
        changes = _apply_flow_map_edit(flow_id, payload, db)
        audit = BoardAudit(reason=payload.reason.strip(), actor=board_actor(request), changes=changes)
        db.add(audit)
        db.commit()
        return {"audit_id": str(audit.id), "count": len(changes), "changes": changes}
    except Exception:
        db.rollback()
        raise


@app.get("/api/flows", response_model=list[FlowOutput])
def list_flows(db: Session = Depends(db_session)):
    return db.scalars(select(DataFlow).order_by(DataFlow.name)).all()


@app.post("/api/flows", response_model=FlowOutput, status_code=201)
def create_flow(payload: FlowInput, request: Request, db: Session = Depends(db_session)):
    _require_valid_flow_port(payload.port)
    if payload.source_id == payload.target_id:
        raise HTTPException(422, "Source and destination must differ")
    source = db.get(InfrastructureItem, payload.source_id)
    target = db.get(InfrastructureItem, payload.target_id)
    if not source or not target:
        raise HTTPException(422, "Both endpoints must exist")
    _check_relation_allowed(db, "supplies_data_to", source.kind, target.kind)
    flow = DataFlow(**payload.model_dump())
    db.add(flow)
    db.flush()
    audit_direct_edit(db, request, "create_flow", flow.id, None,
                      payload.model_dump(), "Создан поток " + flow.name)
    db.commit()
    db.refresh(flow)
    return flow


@app.put("/api/flows/{flow_id}", response_model=FlowOutput)
def update_flow(flow_id: UUID, payload: FlowInput, request: Request, db: Session = Depends(db_session)):
    _require_valid_flow_port(payload.port)
    flow = db.get(DataFlow, flow_id)
    if not flow:
        raise HTTPException(404, "Flow not found")
    if payload.source_id == payload.target_id:
        raise HTTPException(422, "Invalid endpoints")
    source = db.get(InfrastructureItem, payload.source_id)
    target = db.get(InfrastructureItem, payload.target_id)
    if not source or not target:
        raise HTTPException(422, "Invalid endpoints")
    _check_relation_allowed(db, "supplies_data_to", source.kind, target.kind)
    before = {key: getattr(flow, key) for key in payload.model_fields}
    for k, v in payload.model_dump().items():
        setattr(flow, k, v)
    after = payload.model_dump()
    if before != after:
        audit_direct_edit(db, request, "update_flow", flow.id, before, after,
                          "Изменён поток " + flow.name)
    db.commit()
    db.refresh(flow)
    return flow


def prune_deleted_board_references(db: Session, item_id: UUID, kind: str) -> None:
    """Remove orphan visual references, without touching other domain entities."""
    target = str(item_id)
    key = "network:" + target if kind == "network" else target
    for board in db.scalars(select(BoardLayout)).all():
        raw = board.positions if isinstance(board.positions, dict) else {}
        if raw.get("_layout_schema") == 2:
            positions = dict(raw.get("positions") or {})
            anchors = dict(raw.get("flow_anchors") or {})
            old_positions, old_anchors = dict(positions), dict(anchors)
            if kind == "flow":
                anchors.pop(target, None)
            else:
                positions.pop(key, None)
                if kind == "network":
                    positions = {name: ({k:v for k,v in point.items() if k != "parent_id"}
                                        if isinstance(point, dict) and point.get("parent_id") == key
                                        else point)
                                 for name,point in positions.items()}
            if positions != old_positions or anchors != old_anchors:
                board.positions = {**raw, "positions": positions, "flow_anchors": anchors}
        elif kind != "flow" and key in raw:
            board.positions = {name:point for name,point in raw.items() if name != key}


@app.delete("/api/flows/{flow_id}", status_code=204)
def delete_flow(flow_id: UUID, request: Request, db: Session = Depends(db_session)):
    flow = _lock_typed_registry_item(db, DataFlow, flow_id)
    if flow is None:
        raise HTTPException(status_code=404, detail="Flow not found")
    _guard_governed_delete(db, "flow:" + str(flow_id))
    # A scenario step is a reference to this canonical technical flow. Never
    # silently erase or leave a broken architecture sequence on flow deletion.
    from .flow_scenarios import FlowScenarioStep
    if db.scalar(select(FlowScenarioStep.id).where(FlowScenarioStep.flow_id == flow_id)):
        raise HTTPException(409, "Flow is referenced by an exchange scenario; unlink its steps first")
    from .process_passports import ProcessStep
    if db.scalar(select(ProcessStep.id).where(ProcessStep.flow_id == flow_id)):
        raise HTTPException(409, "Flow is referenced by business process steps; unlink it first")
    for use in db.scalars(select(FlowDataUse).where(FlowDataUse.flow_id == flow_id)).all():
        db.delete(use)
    for hop in db.scalars(select(FlowNetworkHop).where(FlowNetworkHop.flow_id == flow_id)).all():
        db.delete(hop)
    audit_direct_edit(db, request, "delete_flow", flow.id,
                      {"name":flow.name,"source_id":flow.source_id,"target_id":flow.target_id},
                      None, "Удалён поток " + flow.name)
    db.delete(flow)
    prune_deleted_board_references(db, flow_id, 'flow')
    db.commit()


@app.delete("/api/infra/{item_id}", status_code=204)
def delete_infra(item_id: UUID, request: Request, db: Session = Depends(db_session)):
    item = db.get(InfrastructureItem, item_id)
    if item is None:
        raise HTTPException(status_code=404, detail="Infrastructure item not found")
    if db.scalars(select(InfrastructureItem).where(InfrastructureItem.parent_id == item_id)).first():
        raise HTTPException(status_code=409, detail="Delete child components first")
    if db.scalars(select(DataFlow).where(
        (DataFlow.source_id == item_id) | (DataFlow.target_id == item_id)
    )).first():
        raise HTTPException(status_code=409, detail="Delete connected data flows first")
    if db.scalars(select(NetworkInterface).where(NetworkInterface.item_id == item_id)).first():
        raise HTTPException(status_code=409, detail="Delete network interfaces first")
    if db.scalar(select(SystemTechnology.id).where(SystemTechnology.component_id == item_id)):
        raise HTTPException(status_code=409, detail="Unlink technology inventory before deleting component")
    from .process_passports import ProcessStep
    if db.scalar(select(ProcessStep.id).where(ProcessStep.component_id == item_id)):
        raise HTTPException(409, "Component is referenced by a business-process step; unlink it first")
    if db.scalar(select(EquipmentComponent.asset_id).where(EquipmentComponent.component_id == item_id)):
        raise HTTPException(409, "Сначала снимите привязку оборудования в реестре")
    audit_direct_edit(db, request, "delete_vm", item.id,
                      {"name":item.name,"kind":item.kind,"system_id":item.system_id},
                      None, "Удалён компонент " + item.name)
    db.delete(item)
    prune_deleted_board_references(db, item_id, 'vm')
    db.commit()


# Fully synthetic scenario: never use these names or network notes as confirmed production topology.
ENTERPRISE_DEMO_KEY = "enterprise_demo_v1"


@app.post("/api/demo/enterprise")
def load_enterprise_demo(db: Session = Depends(db_session)):
    """Idempotent, additive demo with VMs, environments, EIBD tables and directed flows."""
    systems = [
        ("Телефонный справочник", "Корпоративный справочник"),
        ("Bitrix24", "Управление процессами и задачами"),
        ("Naumen", "ITSM платформа"),
        ("ЕИБД", "Единая база идентификаторов"),
        ("Keycloak", "Провайдер аутентификации OIDC"),
        ("Active Directory", "Корпоративный каталог пользователей"),
        ("1С ЗУП", "Источник кадровых данных"),
        ("DATAREON", "Интеграционная платформа"),
    ]
    original = {o.name.casefold(): o for o in db.scalars(select(ArchitectureObject)).all()}
    sys = {}
    new_systems = 0
    for name, descr in systems:
        obj = original.get(name.casefold())
        if obj is None:
            obj = ArchitectureObject(name=name, kind="system", description=descr, status="demo",
                                     attributes={"origin": ENTERPRISE_DEMO_KEY, "verification": "assumed"})
            db.add(obj)
            db.flush()
            new_systems += 1
        sys[name] = obj

    # Each component has its own deployment and network tags. These are fictional labels,
    # not real IPs, VLAN IDs, VRFs or routes.
    specs = []
    def add(system, name, kind, env, zone, vrf, role, parent=None):
        specs.append((system, name, kind, env, zone, vrf, role, parent))

    for i, role in enumerate(["Web / UI", "Backend API", "Сервис синхронизации"], 1):
        add("Телефонный справочник", f"DIR-PROD-VM-{i:02}", "vm", "PROD", "APP-ZONE", "VRF-APP", role)
    for i, role in enumerate(["Web / API", "Тестовая БД"], 1):
        add("Телефонный справочник", f"DIR-TEST-VM-{i:02}", "vm", "TEST", "TEST-ZONE", "VRF-TEST", role)
    for i, role in enumerate(["Frontend / Web", "Backend / Workers", "Database"], 1):
        add("Bitrix24", f"B24-PROD-VM-{i:02}", "vm", "PROD", "APP-ZONE" if i < 3 else "DB-ZONE", "VRF-APP" if i < 3 else "VRF-DATA", role)
    naumen_roles = [
        "Load balancer", "Frontend A", "Frontend B", "Application A", "Application B",
        "Integration API", "Worker A", "Worker B", "Message broker", "Database primary", "Database replica"
    ]
    for i, role in enumerate(naumen_roles, 1):
        zone = "DMZ-DEMO" if i == 1 else ("DB-ZONE" if i >= 10 else "APP-ZONE")
        vrf = "VRF-DMZ" if i == 1 else ("VRF-DATA" if i >= 10 else "VRF-APP")
        add("Naumen", f"NAU-PROD-VM-{i:02}", "vm", "PROD", zone, vrf, role)
    add("ЕИБД", "EIBD-DB-VM-01", "vm", "PROD", "ISOLATED-DATA-ZONE", "VRF-EIBD", "Единая БД идентификаторов")
    add("ЕИБД", "EIBD / PostgreSQL", "database", "PROD", "ISOLATED-DATA-ZONE", "VRF-EIBD", "Демо-хранилище ЕИБД", "EIBD-DB-VM-01")
    for table, purpose in [
        ("persons", "Псевдоним и учётные идентификаторы"),
        ("identifiers", "Соответствие идентификаторов систем"),
        ("system_accounts", "Учётные записи в прикладных системах"),
        ("employment_events", "События жизненного цикла"),
        ("access_mappings", "Соответствия прав и систем"),
    ]:
        add("ЕИБД", "EIBD.table." + table, "table", "PROD", "ISOLATED-DATA-ZONE", "VRF-EIBD", purpose, "EIBD / PostgreSQL")
    add("Keycloak", "KC-AUTH-VM-01", "vm", "PROD", "AUTH-ZONE", "VRF-AUTH", "OIDC identity provider")
    add("Active Directory", "AD-DC-VM-01", "vm", "PROD", "IDENTITY-ZONE", "VRF-IDENTITY", "LDAP / directory service")
    add("1С ЗУП", "HR-EXPORT-SVC", "service", "PROD", "APP-ZONE", "VRF-APP", "Экспорт кадровых событий")
    add("DATAREON", "DATAREON-ADAPTER", "service", "PROD", "INTEGRATION-ZONE", "VRF-INTEGRATION", "Адаптер интеграции")

    old_items = db.scalars(select(InfrastructureItem)).all()
    item_lookup = {(str(i.system_id), i.name): i for i in old_items}
    created_items = 0
    nodes = {}
    for system, name, kind, env, zone, vrf, role, parent in specs:
        owner = sys[system]
        item = item_lookup.get((str(owner.id), name))
        if item is None:
            item = InfrastructureItem(system_id=owner.id, name=name, kind=kind,
                description=role, details={
                    "environment": env, "security_zone": zone, "vrf": vrf,
                    "vlan": "уточнить", "demo": True, "verification": "assumed",
                    "network_notes": "СИНТЕТИЧЕСКИЙ ПРИМЕР – параметры не проверены"
                })
            db.add(item)
            db.flush()
            item_lookup[(str(owner.id), name)] = item
            created_items += 1
        nodes[name] = item
    for system, name, kind, env, zone, vrf, role, parent in specs:
        if parent and nodes[name].parent_id is None:
            nodes[name].parent_id = nodes[parent].id

    leg_specs = [
        ("HR-EXPORT-SVC", "DATAREON-ADAPTER", "Кадровые события", "Состав кадровых полей", "HTTPS", "443", "TLS"),
        ("DATAREON-ADAPTER", "DIR-PROD-VM-03", "Обновление справочника", "Контакты и подразделения", "HTTPS", "443", "TLS"),
        ("DIR-PROD-VM-03", "DIR-PROD-VM-02", "Запись в API", "Карточки сотрудников", "HTTPS", "443", "TLS"),
        ("DIR-PROD-VM-02", "NAU-PROD-VM-06", "Справочные данные в Naumen", "Сведения о сотрудниках", "HTTPS", "443", "mTLS"),
        ("B24-PROD-VM-02", "EIBD-DB-VM-01", "Идентификаторы для процессов", "Псевдонимы и идентификаторы", "HTTPS", "443", "private_connector"),
        ("NAU-PROD-VM-06", "EIBD-DB-VM-01", "Сопоставление пользователей", "Идентификаторы пользователей", "HTTPS", "443", "private_connector"),
        ("DIR-PROD-VM-02", "EIBD-DB-VM-01", "Получение идентификаторов", "Псевдонимы пользователей", "HTTPS", "443", "private_connector"),
        ("B24-PROD-VM-01", "KC-AUTH-VM-01", "Вход пользователей Bitrix24", "OIDC авторизация", "HTTPS", "443", "TLS"),
        ("NAU-PROD-VM-02", "KC-AUTH-VM-01", "Вход пользователей Naumen", "OIDC авторизация", "HTTPS", "443", "TLS"),
        ("DIR-PROD-VM-01", "KC-AUTH-VM-01", "Вход пользователей справочника", "OIDC авторизация", "HTTPS", "443", "TLS"),
        ("KC-AUTH-VM-01", "AD-DC-VM-01", "Федерация идентичностей", "LDAP / группы", "LDAPS", "636", "TLS"),
        ("NAU-PROD-VM-04", "NAU-PROD-VM-10", "Работа с основной БД Naumen", "Данные заявок", "TCP", "5432", "unknown"),
        ("NAU-PROD-VM-10", "NAU-PROD-VM-11", "Репликация БД", "Данные БД", "TCP", "5432", "unknown"),
        ("DIR-TEST-VM-01", "DIR-TEST-VM-02", "Тестовые запросы", "Синтетические тестовые данные", "TCP", "5432", "unknown"),
    ]
    existing = {(f.source_id, f.target_id, f.name) for f in db.scalars(select(DataFlow)).all()}
    created_flows = 0
    for s, t, name, payload, proto, port, sec in leg_specs:
        key = (nodes[s].id, nodes[t].id, name)
        if key not in existing:
            db.add(DataFlow(source_id=nodes[s].id, target_id=nodes[t].id,
                name=name, data_description="ДЕМО: " + payload,
                protocol=proto, port=port, security=sec, verification="assumed",
                schedule="Не установлено"))
            existing.add(key)
            created_flows += 1
    db.commit()
    return {"new_systems": new_systems, "new_components": created_items,
            "new_flows": created_flows, "systems": len(systems),
            "telephone_prod_vm": 3, "telephone_test_vm": 2,
            "bitrix_vm": 3, "naumen_vm": 11,
            "notice": "Все инфраструктурные имена, сети, роли и каналы демонстрационные."}


@app.get("/api/network-paths/usage")
def network_path_usage(db: Session = Depends(db_session)):
    """Reverse lookup: which data flows declare passage through each network object."""
    rows = db.scalars(select(FlowNetworkHop).order_by(FlowNetworkHop.position)).all()
    flow_ids = [row.flow_id for row in rows]
    by_id = {f.id: f for f in db.scalars(select(DataFlow).where(DataFlow.id.in_(flow_ids))).all()} if rows else {}
    return [
        {"flow_id": hop.flow_id, "flow_name": by_id[hop.flow_id].name,
         "asset_id": hop.asset_id, "segment_id": hop.segment_id,
         "position": hop.position, "verification": hop.verification}
        for hop in rows
    ]


@app.get("/api/network-assets/locations", response_model=list[LocationOutput])
def equipment_locations(db: Session = Depends(db_session)):
    return db.scalars(select(EquipmentLocation).order_by(
        EquipmentLocation.city, EquipmentLocation.site, EquipmentLocation.building,
        EquipmentLocation.room, EquipmentLocation.rack)).all()


@app.post("/api/network-assets/locations", response_model=LocationOutput, status_code=201)
def create_equipment_location(payload: LocationInput, db: Session = Depends(db_session)):
    fields = payload.model_dump()
    if not any(fields.values()):
        raise HTTPException(422, "Укажите хотя бы один уровень места")
    query = select(EquipmentLocation).filter_by(**fields)
    existing = db.scalar(query)
    if existing:
        return existing
    location = EquipmentLocation(**fields)
    db.add(location)
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        existing = db.scalar(query)
        if existing:
            return existing
        raise
    return location


def save_equipment_profile(db: Session, asset_id: UUID, data: EquipmentInput):
    if data.location_id and not db.get(EquipmentLocation, data.location_id):
        raise HTTPException(422, "Место не найдено")
    ids = set(data.component_ids)
    if ids and ids != set(db.scalars(select(InfrastructureItem.id).where(InfrastructureItem.id.in_(ids)))):
        raise HTTPException(422, "Компонент не найден")
    db.merge(EquipmentProfile(asset_id=asset_id, **data.model_dump(exclude={"component_ids"})))
    db.query(EquipmentComponent).filter_by(asset_id=asset_id).delete()
    db.add_all(EquipmentComponent(asset_id=asset_id, component_id=item) for item in ids)


def inventory_rows(db: Session, asset_id: UUID | None = None):
    query = select(NetworkAsset, EquipmentProfile).outerjoin(EquipmentProfile)
    links = select(EquipmentComponent)
    if asset_id:
        query = query.where(NetworkAsset.id == asset_id)
        links = links.where(EquipmentComponent.asset_id == asset_id)
    components = {}
    for link in db.scalars(links):
        components.setdefault(link.asset_id, []).append(link.component_id)
    result = []
    for asset, profile in db.execute(query.order_by(NetworkAsset.kind, NetworkAsset.name)):
        row = NetworkAssetOutput.model_validate(asset)
        if profile:
            row.equipment = EquipmentInput.model_validate(profile, from_attributes=True)
            row.equipment.component_ids = components.get(asset.id, [])
        result.append(row)
    return result


@app.get("/api/network-assets", response_model=list[NetworkAssetOutput])
def list_network_assets(db: Session = Depends(db_session)):
    return inventory_rows(db)


@app.post("/api/network-assets", response_model=NetworkAssetOutput, status_code=201)
def add_network_asset(payload: NetworkAssetInput, db: Session = Depends(db_session)):
    if db.scalars(select(NetworkAsset).where(NetworkAsset.name == payload.name, NetworkAsset.kind == payload.kind)).first():
        raise HTTPException(409, "Network object already exists")
    asset = NetworkAsset(**payload.model_dump(exclude={"equipment"}))
    db.add(asset)
    db.flush()
    if payload.equipment is not None:
        save_equipment_profile(db, asset.id, payload.equipment)
    db.commit()
    db.refresh(asset)
    return inventory_rows(db, asset.id)[0]


def lock_network_asset(db: Session, asset_id: UUID) -> NetworkAsset:
    # SQLite ignores SELECT FOR UPDATE. Take its write lock before reading links.
    if db.get_bind().dialect.name == "sqlite":
        db.execute(sql_text("BEGIN IMMEDIATE"))
    asset = db.scalar(select(NetworkAsset).where(NetworkAsset.id == asset_id).with_for_update())
    if asset is None:
        raise HTTPException(404, "Network object not found")
    return asset


@app.put("/api/network-assets/{asset_id}/system-links/{system_id}", response_model=NetworkAssetOutput)
def update_equipment_system_links(asset_id: UUID, system_id: UUID, payload: EquipmentSystemLinks,
                                  db: Session = Depends(db_session)):
    lock_network_asset(db, asset_id)
    system = db.get(ArchitectureObject, system_id)
    if system is None or system.kind != "system":
        raise HTTPException(404, "Информационная система не найдена")
    requested = set(payload.component_ids)
    members = select(InfrastructureItem.id).where(InfrastructureItem.system_id == system_id)
    if requested != set(db.scalars(members.where(InfrastructureItem.id.in_(requested)).with_for_update())):
        raise HTTPException(422, "Выберите компоненты указанной системы")
    linked = set(db.scalars(select(EquipmentComponent.component_id).where(EquipmentComponent.asset_id == asset_id)))
    current = set(db.scalars(members.where(InfrastructureItem.id.in_(linked)).with_for_update()))
    if current != set(payload.previous_component_ids):
        raise HTTPException(409, "Привязки изменились. Обновите данные перед сохранением")
    if len(linked - current) + len(requested) > 500:
        raise HTTPException(422, "Для оборудования допустимо до 500 компонентов")
    if requested and db.get(EquipmentProfile, asset_id) is None:
        db.add(EquipmentProfile(asset_id=asset_id, inventory_number="", serial_number="", model=""))
    if current - requested:
        db.query(EquipmentComponent).filter(EquipmentComponent.asset_id == asset_id,
                                           EquipmentComponent.component_id.in_(current - requested)).delete()
    db.add_all(EquipmentComponent(asset_id=asset_id, component_id=item) for item in requested - current)
    result = inventory_rows(db, asset_id)[0]
    db.commit()
    return result


@app.put("/api/network-assets/{asset_id}", response_model=NetworkAssetOutput)
def update_network_asset(asset_id: UUID, payload: NetworkAssetInput, db: Session = Depends(db_session)):
    asset = lock_network_asset(db, asset_id)
    if db.scalars(select(NetworkAsset).where(NetworkAsset.name == payload.name, NetworkAsset.kind == payload.kind, NetworkAsset.id != asset_id)).first():
        raise HTTPException(409, "Network object already exists")
    for key, value in payload.model_dump(exclude={"equipment"}).items():
        setattr(asset, key, value)
    if payload.equipment is not None:
        save_equipment_profile(db, asset.id, payload.equipment)
    db.commit()
    db.refresh(asset)
    return inventory_rows(db, asset.id)[0]


@app.delete("/api/network-assets/{asset_id}", status_code=204)
def delete_network_asset(asset_id: UUID, db: Session = Depends(db_session)):
    asset = lock_network_asset(db, asset_id)
    if db.scalars(select(FlowNetworkHop).where(FlowNetworkHop.asset_id == asset_id)).first():
        raise HTTPException(409, "Object is referenced by flow paths")
    db.query(EquipmentComponent).filter_by(asset_id=asset_id).delete()
    db.query(EquipmentProfile).filter_by(asset_id=asset_id).delete()
    db.delete(asset)
    db.commit()


@app.get("/api/flows/{flow_id}/network-path")
def flow_network_path(flow_id: UUID, db: Session = Depends(db_session)):
    flow = db.get(DataFlow, flow_id)
    if flow is None:
        raise HTTPException(404, "Flow not found")
    rows = db.scalars(select(FlowNetworkHop).where(FlowNetworkHop.flow_id == flow_id).order_by(FlowNetworkHop.position, FlowNetworkHop.id)).all()
    assets = {a.id: a for a in db.scalars(select(NetworkAsset).where(
        NetworkAsset.id.in_([row.asset_id for row in rows if row.asset_id]))).all()} if rows else {}
    segments = {a.id: a for a in db.scalars(select(NetworkSegment).where(
        NetworkSegment.id.in_([row.segment_id for row in rows if row.segment_id]))).all()} if rows else {}
    return {
        "flow_id": flow_id, "source_id": flow.source_id, "target_id": flow.target_id,
        "declared_only": True, "hops": [
            {"id": hop.id, "flow_id": hop.flow_id, "asset_id": hop.asset_id,
             "segment_id": hop.segment_id,
             "position": hop.position, "notes": hop.notes, "verification": hop.verification,
             "name": assets[hop.asset_id].name if hop.asset_id else segments[hop.segment_id].name,
             "kind": assets[hop.asset_id].kind if hop.asset_id else segments[hop.segment_id].kind,
             "address": assets[hop.asset_id].address if hop.asset_id else ""}
            for hop in rows
        ],
    }


@app.put("/api/flows/{flow_id}/network-path", response_model=list[NetworkHopOutput])
def replace_flow_network_path(flow_id: UUID, payload: list[NetworkHopInput], db: Session = Depends(db_session)):
    if db.get(DataFlow, flow_id) is None:
        raise HTTPException(404, "Flow not found")
    refs = [(row.asset_id, row.segment_id) for row in payload]
    if any((asset is None) == (segment is None) for asset, segment in refs):
        raise HTTPException(422, "Specify exactly one of asset_id or segment_id")
    if len(refs) != len(set(refs)):
        raise HTTPException(422, "Each network object can occur once in a flow path")
    positions = [row.position for row in payload]
    if sorted(positions) != list(range(len(payload))):
        raise HTTPException(422, "Positions must be consecutive from zero")
    for asset_id, segment_id in refs:
        if asset_id is not None and db.get(NetworkAsset, asset_id) is None:
            raise HTTPException(422, "Unknown network object")
        if segment_id is not None and db.get(NetworkSegment, segment_id) is None:
            raise HTTPException(422, "Unknown network segment")
    # Validate the entire path before mutating anything.
    for old in db.scalars(select(FlowNetworkHop).where(FlowNetworkHop.flow_id == flow_id)).all():
        db.delete(old)
    db.flush()
    new = [FlowNetworkHop(flow_id=flow_id, **row.model_dump()) for row in sorted(payload, key=lambda row: row.position)]
    db.add_all(new)
    db.commit()
    for row in new:
        db.refresh(row)
    return new


@app.get("/api/networks", response_model=list[SegmentOutput])
def get_networks(db: Session = Depends(db_session)):
    return db.scalars(select(NetworkSegment).order_by(NetworkSegment.kind, NetworkSegment.name)).all()


@app.post("/api/networks", response_model=SegmentOutput, status_code=201)
def add_network(payload: SegmentInput, request: Request, db: Session = Depends(db_session)):
    if db.scalars(select(NetworkSegment).where(NetworkSegment.name == payload.name)).first():
        raise HTTPException(409, "Network name exists")
    row = NetworkSegment(**payload.model_dump())
    db.add(row)
    db.flush()
    db.add(BoardAudit(reason="Создана сеть " + row.name, actor=board_actor(request),
                      changes=[{"action": "create_network", "id": str(row.id),
                                "before": None, "after": payload.model_dump(mode="json")}]))
    db.commit()
    db.refresh(row)
    return row


@app.put("/api/networks/{segment_id}", response_model=SegmentOutput)
def update_network(segment_id: UUID, payload: SegmentInput, request: Request, db: Session = Depends(db_session)):
    segment = db.get(NetworkSegment, segment_id)
    if segment is None:
        raise HTTPException(404, "Network not found")
    duplicate = db.scalars(select(NetworkSegment).where(NetworkSegment.name == payload.name, NetworkSegment.id != segment_id)).first()
    if duplicate:
        raise HTTPException(409, "Network name exists")
    if segment.kind != payload.kind:
        refs = db.scalars(select(NetworkInterface).where(
            (NetworkInterface.zone_id == segment_id) |
            (NetworkInterface.vlan_id == segment_id) |
            (NetworkInterface.vrf_id == segment_id)
        )).first()
        if refs or db.scalars(select(FlowNetworkHop).where(FlowNetworkHop.segment_id == segment_id)).first():
            raise HTTPException(409, "Cannot change kind of network referenced by interfaces or flow paths")
    after = payload.model_dump(mode="json")
    before = {field: getattr(segment, field) for field in after}
    for field, value in payload.model_dump().items():
        setattr(segment, field, value)
    if before != after:
        db.add(BoardAudit(reason="Изменена сеть " + segment.name, actor=board_actor(request),
                          changes=[{"action": "update_network", "id": str(segment.id),
                                    "before": before, "after": after}]))
    db.commit()
    db.refresh(segment)
    return segment


def require_distinct_interface_name(db: Session, item_id: UUID, name: str,
                                    interface_id: UUID | None = None) -> None:
    """Protect names within a component, without treating IP aliases as identities."""
    normalized = name.strip().casefold()
    if not normalized:
        raise HTTPException(422, "Укажите имя сетевого интерфейса")
    interfaces = db.scalars(select(NetworkInterface).where(NetworkInterface.item_id == item_id))
    if any(row.id != interface_id and row.name.strip().casefold() == normalized for row in interfaces):
        raise HTTPException(409, "У компонента уже есть интерфейс с таким именем")


@app.get("/api/network-interfaces", response_model=list[NICOutput])
def get_nics(db: Session = Depends(db_session)):
    return db.scalars(select(NetworkInterface)).all()


@app.post("/api/network-interfaces", response_model=NICOutput, status_code=201)
def add_nic(payload: NICInput, request: Request, db: Session = Depends(db_session)):
    _require_valid_interface_ip(payload.ip_address)
    if not db.get(InfrastructureItem, payload.item_id):
        raise HTTPException(422, "Unknown VM/component")
    for field, kind in [("zone_id", "zone"), ("vlan_id", "vlan"), ("vrf_id", "vrf")]:
        value = getattr(payload, field)
        if value:
            segment = db.get(NetworkSegment, value)
            if not segment or segment.kind != kind:
                raise HTTPException(422, "Invalid " + field)
    require_distinct_interface_name(db, payload.item_id, payload.name)
    row = NetworkInterface(**payload.model_dump())
    db.add(row)
    db.flush()
    audit_direct_edit(db, request, "create_interface", row.id, None,
                      payload.model_dump(), "Создан сетевой интерфейс " + row.name)
    db.commit()
    db.refresh(row)
    return row


@app.put("/api/network-interfaces/{interface_id}", response_model=NICOutput)
def update_nic(interface_id: UUID, payload: NICInput, request: Request, db: Session = Depends(db_session)):
    _require_valid_interface_ip(payload.ip_address)
    row = db.get(NetworkInterface, interface_id)
    if row is None:
        raise HTTPException(404, "Network interface not found")
    if not db.get(InfrastructureItem, payload.item_id):
        raise HTTPException(422, "Unknown VM/component")
    for field, kind in [("zone_id", "zone"), ("vlan_id", "vlan"), ("vrf_id", "vrf")]:
        segment_id = getattr(payload, field)
        if segment_id:
            segment = db.get(NetworkSegment, segment_id)
            if segment is None or segment.kind != kind:
                raise HTTPException(422, "Invalid " + field)
    # Existing historical duplicates may still have other fields corrected.
    if payload.item_id != row.item_id or payload.name.strip().casefold() != row.name.strip().casefold():
        require_distinct_interface_name(db, payload.item_id, payload.name, row.id)
    elif not payload.name.strip():
        raise HTTPException(422, "Укажите имя сетевого интерфейса")
    before = {field: getattr(row, field) for field in payload.model_fields}
    for field, value in payload.model_dump().items():
        setattr(row, field, value)
    after = payload.model_dump()
    if before != after:
        audit_direct_edit(db, request, "update_interface", row.id, before, after,
                          "Изменён сетевой интерфейс " + row.name)
    db.commit()
    db.refresh(row)
    return row


@app.delete("/api/network-interfaces/{interface_id}", status_code=204)
def delete_nic(interface_id: UUID, request: Request, db: Session = Depends(db_session)):
    row = db.get(NetworkInterface, interface_id)
    if row is None:
        raise HTTPException(status_code=404, detail="Network interface not found")
    audit_direct_edit(db, request, "delete_interface", row.id,
                      {"item_id":row.item_id,"name":row.name,
                       "zone_id":row.zone_id,"vlan_id":row.vlan_id,"vrf_id":row.vrf_id},
                      None, "Удалён сетевой интерфейс " + row.name)
    db.delete(row)
    db.commit()


@app.delete("/api/networks/{segment_id}", status_code=204)
def delete_network(segment_id: UUID, request: Request, db: Session = Depends(db_session)):
    segment = _lock_typed_registry_item(db, NetworkSegment, segment_id)
    if segment is None:
        raise HTTPException(status_code=404, detail="Network not found")
    _guard_governed_delete(db, "segment:" + str(segment_id))
    if db.scalars(select(NetworkInterface).where(
        (NetworkInterface.zone_id == segment_id) |
        (NetworkInterface.vlan_id == segment_id) |
        (NetworkInterface.vrf_id == segment_id)
    )).first():
        raise HTTPException(status_code=409, detail="Network is referenced by interfaces")
    if db.scalars(select(FlowNetworkHop).where(FlowNetworkHop.segment_id == segment_id)).first():
        raise HTTPException(409, "Network segment is referenced by flow paths")
    before = {"name": segment.name, "kind": segment.kind, "description": segment.description,
              "verification": segment.verification}
    db.delete(segment)
    prune_deleted_board_references(db, segment_id, 'network')
    db.add(BoardAudit(reason="Удалена сеть " + segment.name, actor=board_actor(request),
                      changes=[{"action": "delete_network", "id": str(segment_id),
                                "before": before, "after": None}]))
    db.commit()


@app.post("/api/demo/networks")
def seed_networks(db: Session = Depends(db_session)):
    # Additive synthetic data, no user objects overwritten.
    items = db.scalars(select(InfrastructureItem)).all()
    demo_items = [x for x in items if x.details.get("demo") is True]
    if not demo_items:
        return {"added_segments": 0, "added_interfaces": 0, "message": "Load enterprise demo first"}
    segments = {s.name: s for s in db.scalars(select(NetworkSegment)).all()}
    added_segments = 0
    added_interfaces = 0
    for item in demo_items:
        details = item.details or {}
        for kind, name in [("zone",details.get("security_zone")),("vrf",details.get("vrf"))]:
            if name and name not in segments:
                row = NetworkSegment(name=name, kind=kind, description="Синтетическая демонстрационная сеть", verification="assumed")
                db.add(row); db.flush(); segments[name] = row; added_segments += 1
    existing = {(n.item_id,n.name) for n in db.scalars(select(NetworkInterface)).all()}
    for item in demo_items:
        key = (item.id, "eth0")
        if item.kind not in ("vm", "service", "database") or key in existing:
            continue
        details = item.details or {}
        db.add(NetworkInterface(item_id=item.id, name="eth0",
            zone_id=segments[details["security_zone"]].id if details.get("security_zone") in segments else None,
            vrf_id=segments[details["vrf"]].id if details.get("vrf") in segments else None,
            ip_address=""))
        existing.add(key); added_interfaces += 1
    db.commit()
    return {"added_segments": added_segments, "added_interfaces": added_interfaces}

@app.get("/api/business/categories", response_model=list[CategoryOutput])
def categories(db: Session = Depends(db_session)):
    return db.scalars(select(BusinessCategory).order_by(BusinessCategory.name)).all()


@app.post("/api/business/categories", response_model=CategoryOutput, status_code=201)
def add_category(payload: CategoryInput, db: Session = Depends(db_session)):
    if db.scalars(select(BusinessCategory).where(BusinessCategory.name == payload.name)).first():
        raise HTTPException(409, "Category already exists")
    x = BusinessCategory(**payload.model_dump()); db.add(x); db.commit(); db.refresh(x); return x


@app.get("/api/business/processes", response_model=list[ProcessOutput])
def processes(db: Session = Depends(db_session)):
    return db.scalars(select(BusinessProcess).order_by(BusinessProcess.name)).all()


@app.post("/api/business/processes", response_model=ProcessOutput, status_code=201)
def add_process(payload: ProcessInput, db: Session = Depends(db_session)):
    if not db.get(BusinessCategory, payload.category_id):
        raise HTTPException(422, "Category not found")
    x = BusinessProcess(**payload.model_dump()); db.add(x); db.commit(); db.refresh(x); return x


@app.put("/api/business/processes/{process_id}", response_model=ProcessOutput)
def update_process(process_id: UUID, payload: ProcessInput, db: Session = Depends(db_session)):
    process = db.get(BusinessProcess, process_id)
    if not process:
        raise HTTPException(404, "Business process not found")
    if not db.get(BusinessCategory, payload.category_id):
        raise HTTPException(422, "Category not found")
    if process.category_id != payload.category_id:
        from .process_passports import ProcessPassport
        profile = db.get(ProcessPassport, process_id)
        has_parent = bool(profile and profile.parent_id)
        has_children = db.scalar(select(ProcessPassport.process_id).where(
            ProcessPassport.parent_id == process_id)) is not None
        if has_parent or has_children:
            raise HTTPException(409, "Unlink process hierarchy before changing its category")
    process.category_id = payload.category_id
    process.name = payload.name
    process.description = payload.description
    db.commit()
    db.refresh(process)
    return process


@app.get("/api/business/system-links", response_model=list[ProcessSystemOutput])
def business_links(db: Session = Depends(db_session)):
    return db.scalars(select(ProcessSystem)).all()


@app.post("/api/business/system-links", response_model=ProcessSystemOutput, status_code=201)
def add_business_link(payload: ProcessSystemInput, db: Session = Depends(db_session)):
    system = db.get(ArchitectureObject, payload.system_id)
    if not db.get(BusinessProcess, payload.process_id) or not system or system.kind != "system":
        raise HTTPException(422, "Business link requires an existing process and an information system")
    x = db.scalars(select(ProcessSystem).where(ProcessSystem.process_id == payload.process_id,ProcessSystem.system_id == payload.system_id)).first()
    if x: return x
    x = ProcessSystem(**payload.model_dump()); db.add(x); db.commit(); db.refresh(x); return x


@app.post("/api/demo/business")
def seed_business(db: Session = Depends(db_session)):
    specs = {
        "Управление персоналом": {"Приём сотрудника": ["1С ЗУП", "ЕИБД", "Active Directory", "Naumen", "Bitrix24"],
                                   "Обновление данных сотрудника": ["1С ЗУП", "Телефонный справочник", "DATAREON"]},
        "Управление ИТ-услугами": {"Обработка обращений": ["Naumen", "Active Directory"],
                                  "Управление доступами": ["Keycloak", "Active Directory", "ЕИБД"]},
    }
    systems = {o.name:o for o in db.scalars(select(ArchitectureObject)).all()}
    cats = {c.name:c for c in db.scalars(select(BusinessCategory)).all()}
    created = 0
    for category, processes in specs.items():
        c = cats.get(category)
        if not c:
            c=BusinessCategory(name=category);db.add(c);db.flush();created+=1
        for name,names in processes.items():
            p=db.scalars(select(BusinessProcess).where(BusinessProcess.category_id==c.id,BusinessProcess.name==name)).first()
            if not p:
                p=BusinessProcess(category_id=c.id,name=name,description="Демонстрационный процесс, требует проверки");db.add(p);db.flush();created+=1
            for system in names:
                if system not in systems:continue
                if not db.scalars(select(ProcessSystem).where(ProcessSystem.process_id==p.id,ProcessSystem.system_id==systems[system].id)).first():
                    db.add(ProcessSystem(process_id=p.id,system_id=systems[system].id,role="demo"));created+=1
    db.commit()
    return {"created":created,"notice":"All process links are illustrative."}


# Import after defining database models to avoid circular dependencies.
from .kis_import import router as kis_router
from . import kis_export  # registers export route before router is mounted
app.include_router(kis_router)

from .knowledge import router as knowledge_router
app.include_router(knowledge_router)

from .incidents import router as incident_router
app.include_router(incident_router)

from .views import router as views_router
app.include_router(views_router)

from .process_passports import router as process_passports_router
app.include_router(process_passports_router)

from .flow_scenarios import router as flow_scenarios_router
app.include_router(flow_scenarios_router)


# Board edits are applied as a single reviewed transaction. For existing interface
# assignments and flows the client supplies previous values (optimistic check).
class PreviousFlowValues(BaseModel):
    name: str
    protocol: str
    port: str
    security: str
    data_description: str
    schedule: str
    verification: str


class BoardChange(BaseModel):
    action: str = Field(pattern="^(create_vm|create_network|create_flow|update_flow|create_interface|move_interface|update_vm)$")
    id: UUID | None = None
    system_id: UUID | None = None
    name: str = Field(default="", max_length=250)
    kind: str = Field(default="vm", max_length=50)
    description: str = Field(default="", max_length=2000)
    source_id: UUID | None = None
    target_id: UUID | None = None
    protocol: str = Field(default="", max_length=80)
    port: str = Field(default="", max_length=80)
    security: str = Field(default="unknown", max_length=80)
    data_description: str = Field(default="", max_length=4000)
    schedule: str = Field(default="", max_length=160)
    verification: str = Field(default="draft", max_length=30)
    previous_flow: PreviousFlowValues | None = None
    previous_source_id: UUID | None = None
    previous_target_id: UUID | None = None
    interface_id: UUID | None = None
    item_id: UUID | None = None
    interface_name: str = Field(default="eth0", min_length=1, max_length=100)
    network_id: UUID | None = None
    previous_network_id: UUID | None = None
    previous_name: str | None = None
    previous_description: str | None = None
    details_patch: dict[str, str] = Field(default_factory=dict)
    previous_details: dict[str, Any] = Field(default_factory=dict)
    network_field: str = Field(default="zone_id", pattern="^(zone_id|vlan_id|vrf_id)$")

class BoardPoint(BaseModel):
    x: float = Field(ge=-100000, le=100000, allow_inf_nan=False)
    y: float = Field(ge=-100000, le=100000, allow_inf_nan=False)
    # Only network rectangle entries carry dimensions. VM positions keep x/y.
    width: float | None = Field(default=None, ge=140, le=100000, allow_inf_nan=False)
    height: float | None = Field(default=None, ge=90, le=100000, allow_inf_nan=False)
    # Explicit, confirmed architectural containment. This is NOT a routed SVI,
    # VLAN membership or a VM network-interface assignment.
    parent_id: str | None = Field(default=None, pattern=r"^network:[0-9a-fA-F-]{36}$")


# Eight reusable anchors per component: two on each side. These identify
# presentation geometry only, never infrastructure interfaces or network ports.
SOURCE_ANCHORS = {f"out-{side}-{index}" for side in ("top", "right", "bottom", "left") for index in (1, 2)}
TARGET_ANCHORS = {f"in-{side}-{index}" for side in ("top", "right", "bottom", "left") for index in (1, 2)}


class BoardFlowAnchor(BaseModel):
    source_handle: str = Field(min_length=5, max_length=20)
    target_handle: str = Field(min_length=5, max_length=20)


class BoardNote(BaseModel):
    # Presentation-only annotation: no CMDB, flow or network identity.
    id: UUID
    x: float = Field(ge=-100000, le=100000, allow_inf_nan=False)
    y: float = Field(ge=-100000, le=100000, allow_inf_nan=False)
    text: str = Field(min_length=1, max_length=2000)


class BoardCommitReceipt(BaseModel):
    audit_id: UUID
    proof: str = Field(min_length=43, max_length=43, pattern=r"^[A-Za-z0-9_-]+$")


class BoardLayoutInput(BaseModel):
    # Network rectangles are stored as "network:<segment UUID>".
    positions: dict[str, BoardPoint] = Field(default_factory=dict, max_length=1000)
    # An omitted field preserves the previously saved anchor choices for older clients.
    flow_anchors: dict[str, BoardFlowAnchor] | None = Field(default=None, max_length=1000)
    # Omitted notes preserve pre-existing annotations for older clients.
    notes: list[BoardNote] | None = Field(default=None, max_length=100)
    commit_receipt: BoardCommitReceipt | None = None


def unpack_board_layout(raw: dict[str, Any] | None) -> tuple[dict[str, Any], dict[str, Any]]:
    """Read legacy position maps and the v2 layout envelope without DB migrations."""
    if not isinstance(raw, dict):
        return {}, {}
    if raw.get("_layout_schema") == 2:
        return dict(raw.get("positions") or {}), dict(raw.get("flow_anchors") or {})
    return dict(raw), {}


@app.get("/api/board/layout/{system_id}")
def read_board_layout(system_id: UUID, db: Session = Depends(db_session)):
    if db.get(ArchitectureObject, system_id) is None:
        raise HTTPException(404, "System not found")
    stored = db.get(BoardLayout, system_id)
    positions, anchors = unpack_board_layout(stored.positions if stored else None)
    notes = list(stored.positions.get("notes") or []) if stored and isinstance(stored.positions, dict) and stored.positions.get("_layout_schema") == 2 else []
    return {"system_id": str(system_id), "positions": positions, "flow_anchors": anchors, "notes": notes}


@app.put("/api/board/layout/{system_id}")
def save_board_layout(system_id: UUID, payload: BoardLayoutInput,
                      request: Request, db: Session = Depends(db_session)):
    """Save presentation geometry without changing network-interface membership."""
    if db.get(ArchitectureObject, system_id) is None:
        raise HTTPException(404, "System not found")
    vm_ids: list[UUID] = []
    network_ids: list[UUID] = []
    for key, point in payload.positions.items():
        is_network = key.startswith("network:")
        try:
            target_id = UUID(key.removeprefix("network:") if is_network else key)
        except ValueError:
            raise HTTPException(422, "Invalid layout object id") from None
        if is_network:
            if point.width is None or point.height is None:
                raise HTTPException(422, "Network rectangle requires width and height")
            network_ids.append(target_id)
        else:
            if point.width is not None or point.height is not None:
                raise HTTPException(422, "Component position accepts x and y only")
            vm_ids.append(target_id)
    if vm_ids:
        known = set(db.scalars(select(InfrastructureItem.id).where(InfrastructureItem.id.in_(vm_ids))).all())
        if len(known) != len(set(vm_ids)):
            raise HTTPException(422, "Unknown component in layout")
    if network_ids:
        known = set(db.scalars(select(NetworkSegment.id).where(NetworkSegment.id.in_(network_ids))).all())
        if len(known) != len(set(network_ids)):
            raise HTTPException(422, "Unknown network in layout")
    # Validate the typed architectural hierarchy independently of displayed
    # rectangle overlaps: a move into a container is confirmed by the user,
    # not inferred by the API from coordinates.
    network_kinds = {str(row.id): row.kind for row in db.scalars(
        select(NetworkSegment).where(NetworkSegment.id.in_(network_ids))).all()} if network_ids else {}
    for key, point in payload.positions.items():
        if not point.parent_id:
            continue
        if point.parent_id == key or point.parent_id not in payload.positions or not point.parent_id.startswith("network:"):
            raise HTTPException(422, "Parent network must be on the same diagram")
        child_kind = network_kinds.get(key.removeprefix("network:")) if key.startswith("network:") else None
        parent_kind = network_kinds.get(point.parent_id.removeprefix("network:"))
        if parent_kind is None:
            raise HTTPException(422, "Parent must be a known network")
        if child_kind == "vrf" and parent_kind != "zone":
            raise HTTPException(422, "VRF can be nested in a zone, not in VRF/VLAN")
        if child_kind == "vlan" and parent_kind not in ("vrf", "zone"):
            raise HTTPException(422, "VLAN can be nested in VRF/zone, not another VLAN")
        if child_kind == "zone" and parent_kind != "zone":
            raise HTTPException(422, "Zone can only be nested in a zone")
        visited = {key}
        ancestor = point.parent_id
        while ancestor:
            if ancestor in visited:
                raise HTTPException(422, "Cyclic architectural containment is not allowed")
            visited.add(ancestor)
            ancestor = payload.positions[ancestor].parent_id
    positions = {key: point.model_dump(exclude_none=True) for key, point in payload.positions.items()}
    stored = db.get(BoardLayout, system_id)
    parent_id = None
    if payload.commit_receipt:
        receipt = payload.commit_receipt
        parent = db.get(BoardAudit, receipt.audit_id)
        metadata = board_audit_meta(parent, "_layout_receipt") if parent else None
        if (not metadata or parent.actor != board_actor(request)
                or metadata.get("system_id") != str(system_id)
                or not secrets.compare_digest(metadata.get("proof_hash", ""),
                                              hashlib.sha256(receipt.proof.encode()).hexdigest())):
            raise HTTPException(409, "Layout receipt does not match this architecture save")
        parent_id = parent.id
    before, previous_anchors = unpack_board_layout(stored.positions if stored else None)
    previous_notes = list(stored.positions.get("notes") or []) if stored and isinstance(stored.positions, dict) and stored.positions.get("_layout_schema") == 2 else []
    notes = previous_notes if payload.notes is None else [note.model_dump(mode="json") for note in payload.notes]
    if len({note["id"] for note in notes}) != len(notes):
        raise HTTPException(422, "Duplicate note IDs")
    anchors = previous_anchors.copy() if payload.flow_anchors is None else {
        key: item.model_dump() for key, item in payload.flow_anchors.items()
    }
    # Do not accept imaginary flow IDs or arbitrary port names. The selected
    # flow is already committed to the registry before saving its endpoints.
    flow_ids: list[UUID] = []
    for key, anchor in anchors.items():
        try:
            flow_id = UUID(key)
        except ValueError:
            raise HTTPException(422, "Invalid flow id in layout") from None
        if anchor["source_handle"] not in SOURCE_ANCHORS or anchor["target_handle"] not in TARGET_ANCHORS:
            raise HTTPException(422, "Invalid source or target anchor")
        flow_ids.append(flow_id)
    if flow_ids:
        present = set(db.scalars(select(DataFlow.id).where(DataFlow.id.in_(flow_ids))).all())
        if len(present) != len(set(flow_ids)):
            raise HTTPException(422, "Unknown flow in layout")
    if before == positions and previous_anchors == anchors and previous_notes == notes:
        return {"system_id": str(system_id), "positions": positions, "flow_anchors": anchors, "notes": notes}
    child_id = layout_audit_id(parent_id) if parent_id else None
    if child_id and db.get(BoardAudit, child_id):
        raise HTTPException(409, "Layout receipt was already used")
    # Reuse existing JSON column; annotations do not require schema migration.
    encoded = {"_layout_schema": 2, "positions": positions, "flow_anchors": anchors, "notes": notes}
    if stored is None:
        stored = BoardLayout(system_id=system_id, positions=encoded)
        db.add(stored)
    else:
        stored.positions = encoded
        stored.updated_at = datetime.now(timezone.utc)
    layout_changes = [
        {"action": "update_layout", "id": key, "before": before.get(key), "after": positions.get(key)}
        for key in sorted(set(before) | set(positions))
        if before.get(key) != positions.get(key)
    ] + [
        {"action": "update_flow_anchor", "id": key,
         "before": previous_anchors.get(key), "after": anchors.get(key)}
        for key in sorted(set(previous_anchors) | set(anchors))
        if previous_anchors.get(key) != anchors.get(key)
    ]
    layout_changes += [
        {"action": "update_note", "id": key,
         "before": {note["id"]: note for note in previous_notes}.get(key),
         "after": {note["id"]: note for note in notes}.get(key)}
        for key in sorted({note["id"] for note in previous_notes} | {note["id"] for note in notes})
        if {note["id"]: note for note in previous_notes}.get(key) != {note["id"]: note for note in notes}.get(key)
    ]
    if not layout_changes and previous_notes != notes:
        layout_changes.append({"action": "update_note_order", "id": str(system_id),
                               "before": [note["id"] for note in previous_notes],
                               "after": [note["id"] for note in notes]})
    # Layout belongs to the selected IS even when only a VRF or a note moved.
    # Include scope for immutable audit records and avoid guessing from global
    # network IDs (the same VRF may appear in multiple system diagrams).
    for change in layout_changes:
        change["system_ids"] = [str(system_id)]
    if layout_changes:
        audit = BoardAudit(reason="Сохранено оформление схемы, точки подключения и заметки",
                           actor=board_actor(request), changes=layout_changes)
        if child_id:
            audit.id = child_id
            layout_changes[0]["_layout_parent"] = {"id": str(parent_id)}
        db.add(audit)
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        if child_id and db.get(BoardAudit, child_id):
            raise HTTPException(409, "Layout receipt was already used") from None
        raise
    return {"system_id": str(system_id), "positions": positions, "flow_anchors": anchors, "notes": notes}


class BoardBatch(BaseModel):
    changes: list[BoardChange] = Field(min_length=1, max_length=100)
    reason: str = Field(min_length=3, max_length=1000)


class BoardCommit(BoardBatch):
    layout_system_id: UUID | None = None


class BoardAudit(Base):
    __tablename__ = "board_audit"
    id: Mapped[UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid4)
    timestamp: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc))
    reason: Mapped[str] = mapped_column(String(1000))
    actor: Mapped[str] = mapped_column(String(100), default="local-development")
    changes: Mapped[list[dict[str, Any]]] = mapped_column(JSON)


def board_audit_meta(row: BoardAudit, field: str) -> dict | None:
    if isinstance(row.changes, list) and row.changes and isinstance(row.changes[0], dict):
        value = row.changes[0].get(field)
        if isinstance(value, dict):
            return value
    return None


def layout_audit_id(commit_id: UUID) -> UUID:
    # One follow-up layout audit per save, including under concurrent retries.
    return uuid5(commit_id, "board-layout-receipt:v1")


def public_board_changes(changes: list) -> list:
    return [{key: value for key, value in change.items()
             if key not in {"_layout_receipt", "_layout_parent", "_implementation_mappings", "_adr_record"}}
            if isinstance(change, dict) else change for change in changes]


def audit_direct_edit(db: Session, request: Request, action: str,
                      resource_id: UUID, before: Any, after: Any, reason: str) -> None:
    """Append a direct form edit to the same immutable, transactional board history."""
    db.add(BoardAudit(reason=reason, actor=board_actor(request),
                      changes=[{"action": action, "id": str(resource_id),
                                "before": jsonable_encoder(before),
                                "after": jsonable_encoder(after)}]))


def authorize_board(payload: BoardBatch, request: Request) -> None:
    role = getattr(request.state, 'role', None)
    if role is None:  # Existing local development mode; not suitable for shared deployment.
        return
    grants = ROLE_ACCESS[role]
    for change in payload.changes:
        layer = 'networks' if change.action in ('create_network', 'create_interface', 'move_interface') else ('flows' if change.action in ('create_flow', 'update_flow') else 'infrastructure')
        if grants.get(layer) != 'write':
            raise HTTPException(403, f'Insufficient permission to modify {layer}')

def board_actor(request: Request) -> str:
    role = getattr(request.state, 'role', None)
    if role is None:
        return 'local-development'
    actor = getattr(request.state, 'actor', None)
    if actor:
        return actor
    token = request.headers.get('authorization', '').removeprefix('Bearer ')
    return role + ':' + hashlib.sha256(token.encode('utf-8')).hexdigest()[:16]

def apply_board_changes(payload: BoardBatch, db: Session) -> list[dict[str, Any]]:
    """Validate and stage all edits in the current SQLAlchemy transaction."""
    output: list[dict[str, Any]] = []
    ids_seen: set[UUID] = set()
    for change in payload.changes:
        if change.action in {"create_vm", "create_flow", "create_network", "create_interface"}:
            if change.id is None:
                raise HTTPException(422, "New objects require a stable UUID id")
            if change.id in ids_seen:
                raise HTTPException(422, "Duplicate UUID in batch")
            ids_seen.add(change.id)
        if change.action == "create_vm":
            if change.kind not in {"vm", "server", "host"} or not change.name.strip() or change.system_id is None:
                raise HTTPException(422, "VM requires system, name and supported kind")
            if db.get(InfrastructureItem, change.id):
                raise HTTPException(409, "VM already exists")
            if not db.get(ArchitectureObject, change.system_id):
                raise HTTPException(422, "Unknown system")
            vm = InfrastructureItem(id=change.id, system_id=change.system_id, kind=change.kind,
                                    name=change.name.strip(), description=change.description, details={})
            db.add(vm)
            output.append({"action": "create_vm", "id": str(vm.id), "after": {"name": vm.name, "system_id": str(vm.system_id)}, "before": None})
        elif change.action == "update_vm":
            if change.id is None:
                raise HTTPException(422, "Component id is required")
            vm = db.get(InfrastructureItem, change.id)
            if vm is None or vm.kind not in {"vm", "server", "host"}:
                raise HTTPException(404, "Component not found")
            if change.system_id is not None and vm.system_id != change.system_id:
                raise HTTPException(409, "Component has moved to another system")
            if change.previous_name is None or change.previous_description is None:
                raise HTTPException(422, "Expected previous values are required")
            if vm.name != change.previous_name or vm.description != change.previous_description:
                raise HTTPException(409, "Component changed since it was opened; refresh and review")
            if not change.name.strip():
                raise HTTPException(422, "Component name is required")
            if set(change.details_patch) - {"purpose", "environment"}:
                raise HTTPException(422, "Unsupported component detail field")
            if set(change.previous_details) != set(change.details_patch):
                raise HTTPException(422, "Expected previous detail fields are required")
            current_details = dict(vm.details or {})
            for key, expected in change.previous_details.items():
                if current_details.get(key) != expected:
                    raise HTTPException(409, "Component details changed since preview; refresh and review")
            before = {"name": vm.name, "description": vm.description,
                      "details": {key: current_details.get(key) for key in change.details_patch}}
            vm.name = change.name.strip()
            vm.description = change.description
            current_details.update(change.details_patch)
            vm.details = current_details
            output.append({"action": "update_vm", "id": str(vm.id), "before": before,
                           "after": {"name": vm.name, "description": vm.description,
                                     "details": {key: current_details[key] for key in change.details_patch}}})
        elif change.action == "create_network":
            if not change.name.strip() or change.kind not in {"zone", "vlan", "vrf"}:
                raise HTTPException(422, "Network requires name and valid type")
            if db.get(NetworkSegment, change.id) or db.scalars(select(NetworkSegment).where(NetworkSegment.name == change.name.strip())).first():
                raise HTTPException(409, "Network already exists")
            segment = NetworkSegment(id=change.id, name=change.name.strip(), kind=change.kind,
                                     description=change.description, verification="draft")
            db.add(segment)
            output.append({"action": "create_network", "id": str(segment.id), "before": None,
                           "after": {"name": segment.name, "kind": segment.kind}})
        elif change.action == "create_flow":
            if not change.name.strip() or not change.source_id or not change.target_id or change.source_id == change.target_id:
                raise HTTPException(422, "Flow requires two different components and a name")
            db.flush()
            if db.get(DataFlow, change.id):
                raise HTTPException(409, "Flow already exists")
            source = db.get(InfrastructureItem, change.source_id)
            target = db.get(InfrastructureItem, change.target_id)
            if not source or not target:
                raise HTTPException(422, "Flow endpoints not found")
            _check_relation_allowed(db, "supplies_data_to", source.kind, target.kind)
            _require_valid_flow_port(change.port)
            flow = DataFlow(id=change.id, source_id=change.source_id, target_id=change.target_id, name=change.name.strip(),
                            protocol=change.protocol, port=change.port, security=change.security,
                            data_description=change.data_description, schedule=change.schedule, verification=change.verification)
            db.add(flow)
            output.append({"action": "create_flow", "id": str(flow.id), "before": None,
                           "after": {"source_id": str(flow.source_id), "target_id": str(flow.target_id),
                                     "name": flow.name, "protocol": flow.protocol, "port": flow.port, "security": flow.security}})
        elif change.action == "update_flow":
            _require_valid_flow_port(change.port)
            if change.id is None:
                raise HTTPException(422, "Flow id is required")
            flow = db.get(DataFlow, change.id)
            if flow is None:
                raise HTTPException(404, "Flow not found")
            if change.previous_flow is None:
                raise HTTPException(422, "Previous flow values are required")
            previous_source = change.previous_source_id
            previous_target = change.previous_target_id
            if (previous_source is None) != (previous_target is None):
                raise HTTPException(422, "Both previous flow endpoints are required")
            expected_endpoints = (previous_source or change.source_id, previous_target or change.target_id)
            if expected_endpoints != (flow.source_id, flow.target_id):
                raise HTTPException(409, "Flow endpoints changed since the flow was opened; refresh and review")
            endpoints_changed = (change.source_id, change.target_id) != expected_endpoints
            if endpoints_changed:
                if not change.source_id or not change.target_id or change.source_id == change.target_id:
                    raise HTTPException(422, "Flow requires two different components")
                db.flush()
                source = db.get(InfrastructureItem, change.source_id)
                target = db.get(InfrastructureItem, change.target_id)
                if not source or not target:
                    raise HTTPException(422, "Flow endpoints not found")
                _check_relation_allowed(db, "supplies_data_to", source.kind, target.kind)
            if not change.name.strip():
                raise HTTPException(422, "Flow name is required")
            fields = ("name", "protocol", "port", "security",
                      "data_description", "schedule", "verification")
            before = {field: getattr(flow, field) for field in fields}
            if before != change.previous_flow.model_dump():
                raise HTTPException(409, "Flow changed since it was opened; refresh and review")
            after = {field: change.name.strip() if field == "name"
                     else getattr(change, field) for field in fields}
            if before == after and not endpoints_changed:
                raise HTTPException(422, "No flow parameters changed")
            for field, value in after.items():
                setattr(flow, field, value)
            if endpoints_changed:
                before.update(source_id=str(flow.source_id), target_id=str(flow.target_id))
                flow.source_id, flow.target_id = change.source_id, change.target_id
                after.update(source_id=str(flow.source_id), target_id=str(flow.target_id))
            result = {"action": "update_flow", "id": str(flow.id),
                      "source_id": str(flow.source_id), "target_id": str(flow.target_id),
                      "before": before, "after": after}
            if endpoints_changed:
                result["endpoints"] = {
                    "before": [before["source_id"], before["target_id"]],
                    "after": [after["source_id"], after["target_id"]],
                }
            output.append(result)
        elif change.action == "create_interface":
            if change.item_id is None or change.network_id is None:
                raise HTTPException(422, "New interface requires VM and network")
            db.flush()
            if db.get(NetworkInterface, change.id):
                raise HTTPException(409, "Interface already exists")
            item = db.get(InfrastructureItem, change.item_id)
            if item is None:
                raise HTTPException(422, "Interface component not found")
            network = db.get(NetworkSegment, change.network_id)
            expected_kind = {"zone_id": "zone", "vlan_id": "vlan", "vrf_id": "vrf"}[change.network_field]
            if network is None or network.kind != expected_kind:
                raise HTTPException(422, "Network type mismatch")
            require_distinct_interface_name(db, change.item_id, change.interface_name)
            nic = NetworkInterface(id=change.id, item_id=change.item_id,
                                   name=change.interface_name, ip_address="",
                                   **{change.network_field: change.network_id})
            db.add(nic)
            output.append({"action": "create_interface", "id": str(nic.id), "before": None,
                           "after": {"item_id": str(nic.item_id), "name": nic.name,
                                     "network_field": change.network_field, "network_id": str(change.network_id)}})
        elif change.action == "move_interface":
            if change.interface_id is None:
                raise HTTPException(422, "Choose a concrete interface for network membership")
            db.flush()
            nic = db.get(NetworkInterface, change.interface_id)
            if nic is None:
                raise HTTPException(404, "Interface not found")
            old = getattr(nic, change.network_field)
            if old != change.previous_network_id:
                raise HTTPException(409, "Network assignment changed since preview; refresh and review")
            expected_kind = {"zone_id": "zone", "vlan_id": "vlan", "vrf_id": "vrf"}[change.network_field]
            if change.network_id is not None:
                segment = db.get(NetworkSegment, change.network_id)
                if not segment or segment.kind != expected_kind:
                    raise HTTPException(422, "Target network kind does not match interface field")
            setattr(nic, change.network_field, change.network_id)
            output.append({"action": "move_interface", "id": str(nic.id), "item_id": str(nic.item_id),
                           "field": change.network_field, "before": str(old) if old else None,
                           "after": str(change.network_id) if change.network_id else None})
    db.flush()
    return output

@app.post("/api/board/preview")
def preview_board_batch(payload: BoardBatch, request: Request, db: Session = Depends(db_session)):
    authorize_board(payload, request)
    try:
        changes = apply_board_changes(payload, db)
        return {"changes": changes, "count": len(changes), "review_required": True}
    finally:
        db.rollback()

def tag_board_audit_scope(changes: list[dict[str, Any]], db: Session) -> None:
    """Persist IS ownership at commit time, so later VM/flow deletion cannot erase history."""
    for change in changes:
        kind = change.get("action")
        systems: set[str] = set()

        def include_component(identifier: Any) -> None:
            if not identifier:
                return
            try:
                component = db.get(InfrastructureItem, UUID(str(identifier)))
            except (ValueError, TypeError):
                component = None
            if component:
                systems.add(str(component.system_id))

        if kind in {"create_vm", "update_vm"}:
            include_component(change.get("id"))
        elif kind in {"create_flow", "update_flow"}:
            before = change.get("before") if isinstance(change.get("before"), dict) else {}
            after = change.get("after") if isinstance(change.get("after"), dict) else {}
            for field in ("source_id", "target_id"):
                include_component(change.get(field))
                include_component(before.get(field))
                include_component(after.get(field))
        elif kind in {"create_interface", "move_interface"}:
            after = change.get("after") if isinstance(change.get("after"), dict) else {}
            include_component(change.get("item_id") or after.get("item_id"))
            if not systems:
                try:
                    interface = db.get(NetworkInterface, UUID(str(change.get("id"))))
                except (ValueError, TypeError):
                    interface = None
                if interface:
                    include_component(interface.item_id)
        if systems:
            change["system_ids"] = sorted(systems)


@app.post("/api/board/commit")
def commit_board_batch(payload: BoardCommit, request: Request, db: Session = Depends(db_session)):
    authorize_board(payload, request)
    if payload.layout_system_id:
        system = db.get(ArchitectureObject, payload.layout_system_id)
        if not system or system.kind != "system":
            raise HTTPException(404, "System not found")
    try:
        changes = apply_board_changes(payload, db)
        tag_board_audit_scope(changes, db)
        proof = secrets.token_urlsafe(32) if payload.layout_system_id else None
        if proof:
            changes[0]["_layout_receipt"] = {
                "system_id": str(payload.layout_system_id),
                "proof_hash": hashlib.sha256(proof.encode()).hexdigest(),
            }
        audit = BoardAudit(reason=payload.reason.strip(), actor=board_actor(request), changes=changes)
        db.add(audit)
        db.commit()
        response = {"audit_id": str(audit.id), "changes": public_board_changes(changes), "count": len(changes)}
        if proof:
            response["layout_receipt"] = {"audit_id": str(audit.id), "proof": proof}
        return response
    except Exception:
        db.rollback()
        raise

@app.get("/api/board/audit")
def list_board_audit(limit: int = 50, system_id: UUID | None = None, grouped: bool = False,
                     db: Session = Depends(db_session)):
    """Show only changes affecting the selected IS, not unrelated global audit batches.

    Without system_id the existing full project audit endpoint remains unchanged.
    A cross-system flow is visible in both systems' journals. Global network-only
    changes remain in the full journal unless a network was attached to this IS
    as part of the same committed batch or placed by its linked layout save.
    Grouping is opt-in; it never updates the underlying audit records.
    """
    count = max(1, min(limit, 200))
    ordered = select(BoardAudit).order_by(BoardAudit.timestamp.desc())
    def entry(row: BoardAudit, changes: list) -> dict:
        return {"id": str(row.id), "timestamp": row.timestamp.isoformat(),
                "reason": row.reason, "actor": row.actor, "changes": public_board_changes(changes)}

    if system_id is None and not grouped:
        return [entry(row, row.changes) for row in db.scalars(ordered.limit(count))]

    target = str(system_id)
    component_ids = {str(item_id) for item_id in db.scalars(
        select(InfrastructureItem.id).where(InfrastructureItem.system_id == system_id)).all()} if system_id else set()

    def relevant(change: dict[str, Any]) -> bool:
        before = change.get("before") if isinstance(change.get("before"), dict) else {}
        after = change.get("after") if isinstance(change.get("after"), dict) else {}
        if target in (change.get("system_ids") or []):
            return True
        if change.get("system_id") == target or after.get("system_id") == target:
            return True
        action = change.get("action")
        if action in {"create_vm", "update_vm"}:
            return change.get("id") in component_ids
        if action in {"create_flow", "update_flow"}:
            endpoints = [change.get("source_id"), change.get("target_id"),
                         before.get("source_id"), before.get("target_id"),
                         after.get("source_id"), after.get("target_id")]
            for pair in (change.get("endpoints") or {}).values():
                if isinstance(pair, list):
                    endpoints.extend(pair)
            if any(endpoint in component_ids for endpoint in endpoints):
                return True
            # Older updates did not always record their endpoints.
            try:
                flow = db.get(DataFlow, UUID(change["id"]))
            except (ValueError, KeyError, TypeError):
                flow = None
            return bool(flow and (str(flow.source_id) in component_ids or str(flow.target_id) in component_ids))
        if action in {"create_interface", "move_interface"}:
            item_id = change.get("item_id") or after.get("item_id")
            if item_id in component_ids:
                return True
            try:
                interface = db.get(NetworkInterface, UUID(change["id"]))
            except (ValueError, KeyError, TypeError):
                interface = None
            return bool(interface and str(interface.item_id) in component_ids)
        return False

    def scoped_changes(row: BoardAudit, placed_network_ids: set[str] | None = None) -> list:
        changes = row.changes if isinstance(row.changes, list) else []
        if system_id is None:
            return changes
        scoped = [change for change in changes if isinstance(change, dict) and relevant(change)]
        related_network_ids = set(placed_network_ids or ())
        for change in scoped:
            if change.get("action") == "create_interface":
                after = change.get("after")
                if isinstance(after, dict) and after.get("network_id"):
                    related_network_ids.add(after["network_id"])
        scoped_ids = {id(change) for change in scoped}
        return [change for change in changes if id(change) in scoped_ids or (
            isinstance(change, dict) and change.get("action") == "create_network"
            and change.get("id") in related_network_ids)]

    def related_rows(row: BoardAudit) -> tuple[BoardAudit, BoardAudit] | None:
        if board_audit_meta(row, "_layout_receipt"):
            parent, child = row, db.get(BoardAudit, layout_audit_id(row.id))
        elif (link := board_audit_meta(row, "_layout_parent")):
            try:
                parent_id = UUID(link["id"])
            except (KeyError, TypeError, ValueError, AttributeError):
                return None
            parent, child = db.get(BoardAudit, parent_id), row
        else:
            return None
        if not parent or not child or child.actor != parent.actor or child.id != layout_audit_id(parent.id):
            return None
        source = board_audit_meta(parent, "_layout_receipt")
        link = board_audit_meta(child, "_layout_parent")
        if not source or not link or link.get("id") != str(parent.id):
            return None
        if not all(isinstance(change, dict) and change.get("system_ids") == [source.get("system_id")]
                   for change in child.changes):
            return None
        return parent, child

    result = []
    consumed = set()
    # Scope each native record independently, then group and apply the limit.
    # Never pull another IS's changes into the active journal.
    for row in db.scalars(ordered):
        if row.id in consumed:
            continue
        pair = related_rows(row) if grouped else None
        if pair:
            parent, child = pair
            child_changes = scoped_changes(child)
            # A global network becomes relevant here only when this exact
            # verified layout placed its rectangle on the selected diagram.
            placed_network_ids = {change["id"][8:] for change in child_changes
                                  if change.get("action") == "update_layout"
                                  and str(change.get("id", "")).startswith("network:")
                                  and change.get("after") is not None}
            visible = [(parent, scoped_changes(parent, placed_network_ids)), (child, child_changes)]
            visible = [(item, changes) for item, changes in visible if changes]
            # For another IS, never let an out-of-scope layout event reorder
            # the visible registry history or count against the page limit.
            if all(item.id != row.id for item, _ in visible):
                continue
            consumed.update(item.id for item, _ in visible)
            if len(visible) == 2:
                value = entry(parent, visible[0][1] + visible[1][1])
                value["timestamp"] = row.timestamp.isoformat()
                value["audit_ids"] = [str(parent.id), str(child.id)]
                result.append(value)
            elif visible:
                result.append(entry(*visible[0]))
        else:
            changes = scoped_changes(row)
            if changes or system_id is None:
                result.append(entry(row, changes))
        if len(result) >= count:
            break
    return result


# Stage-one monitoring registry and optional CI-to-dashboard links.
# Module registration happens after BoardAudit and CI models are defined.
from .monitoring import router as monitoring_router
app.include_router(monitoring_router)


# Technical decisions are a separate proposed architecture, not live CMDB edits.
# "Published" publishes an approved document/diagram, never deploys a VM or flow.
REVIEW_SERVICES = {"engineer", "security", "business_owner", "architect"}
from .decision_flow_paths import eligible_flow_paths
from .decision_change_plans import (
    ExistingChangeInput, NEW_ARCHITECTURE_KINDS, compare_registered_change, eligible_business_links, eligible_business_processes,
    eligible_segments, eligible_nics, segment_lifecycle_change, segment_lifecycle_options,
    read_staged, reconcile_existing_changes, ProposalMapping,
    normalize_proposal_mappings, reconcile_new_proposals,
    staged_architecture_stale, verify_staged_architecture, write_staged, validate_planned_nics,
)


class ProposedDecisionVM(BaseModel):
    id: UUID
    system_id: UUID
    name: str = Field(min_length=1, max_length=250)
    kind: Literal["vm", "server", "host", "application", "service", "database", "queue"] = "vm"
    parent_id: UUID | None = None
    x: float = Field(ge=-100000, le=100000, allow_inf_nan=False)
    y: float = Field(ge=-100000, le=100000, allow_inf_nan=False)
    # Optional until explicitly defined; old proposals round-trip unchanged.
    description: str | None = Field(default=None, max_length=4000)
    environment: str | None = Field(default=None, max_length=120)


class ProposedDecisionFlow(BaseModel):
    id: UUID
    source_id: UUID
    target_id: UUID
    source_handle: str = Field(default="", pattern=r"^(|out-(top|right|bottom|left)-[12])$")
    target_handle: str = Field(default="", pattern=r"^(|in-(top|right|bottom|left)-[12])$")
    name: str = Field(min_length=1, max_length=250)
    protocol: str = Field(default="", max_length=80)
    port: str = Field(default="", max_length=80)
    # Keep design-time contracts distinct from live flows. Nothing here is
    # registered as an operational data flow before explicit implementation.
    data_description: str | None = Field(default=None, max_length=4000)
    security: str | None = Field(default=None, max_length=80)
    schedule: str | None = Field(default=None, max_length=160)
    verification: Literal["draft", "assumed", "verified"] | None = None


class TechnicalDecisionCreate(BaseModel):
    title: str = Field(min_length=1, max_length=250)
    description: str = Field(default="", max_length=4000)
    system_id: UUID


class TechnicalDecisionDraftInput(BaseModel):
    expected_revision: int = Field(ge=1)
    title: str = Field(min_length=1, max_length=250)
    description: str = Field(default="", max_length=4000)
    proposed_vms: list[ProposedDecisionVM] = Field(default_factory=list, max_length=150)
    proposed_flows: list[ProposedDecisionFlow] = Field(default_factory=list, max_length=250)
    # None preserves existing staged changes for older clients that only edit
    # newly proposed VMs/flows. [] explicitly clears staged changes.
    existing_changes: list[ExistingChangeInput] | None = Field(default=None, max_length=150)
    required_services: list[Literal["engineer", "security", "business_owner", "architect"]] = Field(
        default_factory=lambda: ["engineer", "security"], min_length=1, max_length=4)


class TechnicalDecisionTransition(BaseModel):
    expected_revision: int = Field(ge=1)


class DecisionImplementationInput(TechnicalDecisionTransition):
    mappings: list[ProposalMapping] = Field(default_factory=list, max_length=400)


class TechnicalDecisionCommentInput(BaseModel):
    body: str = Field(min_length=1, max_length=2000)
    anchor_kind: Literal["decision", "vm", "flow", "system", "segment", "business_link", "new_system", "new_segment", "new_nic", "nic", "flow_path"] = "decision"
    anchor_id: str = Field(default="", max_length=100)


class TechnicalDecisionReviewInput(BaseModel):
    expected_revision: int = Field(ge=1)
    verdict: Literal["approved", "changes_requested"]
    note: str = Field(default="", max_length=2000)


def _decision_item(decision_id: UUID, db: Session) -> TechnicalDecision:
    item = db.get(TechnicalDecision, decision_id)
    if item is None:
        raise HTTPException(404, "Technical decision not found")
    return item


def _decision_editor(row: TechnicalDecision, request: Request):
    actor = board_actor(request)
    role = getattr(request.state, "role", None)
    if actor != row.author and role not in ("architect", "admin"):
        raise HTTPException(403, "Only the author or architecture team can change this proposal")


def _lock_decision_version(row: TechnicalDecision, expected_revision: int, db: Session):
    if row.revision != expected_revision:
        raise HTTPException(409, "Decision changed in another session")
    # Serialize writers including parallel reviews, which share a proposal revision.
    result = db.execute(update(TechnicalDecision).where(
        TechnicalDecision.id == row.id,
        TechnicalDecision.status == row.status,
        TechnicalDecision.revision == expected_revision,
    ).values(updated_at=datetime.now(timezone.utc)))
    if result.rowcount != 1:
        raise HTTPException(409, "Decision changed in another session")


def _decision_named_reviewer(request: Request):
    if getattr(request.state, "auth_kind", None) != "named_user":
        raise HTTPException(403, "Review requires a named user account to record who approved")


def _decision_current_baseline(row: TechnicalDecision, db: Session) -> str:
    """Fingerprint the registered architecture that may affect this decision.

    Scope: selected IS, its components, one-hop technical flows, interfaces,
    referenced network segments/routes and flow data contracts. Geometry and
    unrelated enterprise records do not affect the decision baseline.
    """
    sys = db.get(ArchitectureObject, row.system_id)
    if sys is None:
        raise HTTPException(409, "Selected information system was removed")
    local = db.scalars(select(InfrastructureItem).where(
        InfrastructureItem.system_id == row.system_id)).all()
    local_ids = {item.id for item in local}
    connected_flows = db.scalars(select(DataFlow).where(
        (DataFlow.source_id.in_(local_ids)) | (DataFlow.target_id.in_(local_ids))
    )).all() if local_ids else []
    flow_ids = {flow.id for flow in connected_flows}
    component_ids = local_ids | {
        endpoint for flow in connected_flows for endpoint in (flow.source_id, flow.target_id)
    }
    # New-system proposals can reference existing endpoints without touching
    # the anchor IS. Fingerprint those explicit sources and parents, not the
    # whole enterprise. Legacy anchor-only hashes remain byte-compatible.
    expanded_proposal = any(str(item["system_id"]) != str(row.system_id) for item in row.proposed_vms)
    if expanded_proposal:
        proposed_ids = {str(item["id"]) for item in row.proposed_vms}
        refs = [item.get("parent_id") for item in row.proposed_vms]
        refs += [flow[key] for flow in row.proposed_flows for key in ("source_id", "target_id")]
        refs += [value for change in read_staged(row, db) if change["kind"] == "flow"
                 for key, value in (change.get("after") or {}).items() if key in ("source_id", "target_id")]
        component_ids.update(UUID(str(value)) for value in refs if value and str(value) not in proposed_ids)
    components = db.scalars(select(InfrastructureItem).where(
        InfrastructureItem.id.in_(component_ids)
    )).all() if component_ids else []
    interfaces = db.scalars(select(NetworkInterface).where(
        NetworkInterface.item_id.in_(component_ids)
    )).all() if component_ids else []
    uses = db.scalars(select(FlowDataUse).where(
        FlowDataUse.flow_id.in_(flow_ids)
    )).all() if flow_ids else []
    attribute_ids = {use.attribute_id for use in uses}
    attributes = db.scalars(select(DataAttribute).where(
        DataAttribute.id.in_(attribute_ids)
    )).all() if attribute_ids else []
    hops = db.scalars(select(FlowNetworkHop).where(
        FlowNetworkHop.flow_id.in_(flow_ids)
    )).all() if flow_ids else []
    segment_ids = {
        value for nic in interfaces
        for value in (nic.zone_id, nic.vlan_id, nic.vrf_id) if value is not None
    } | {hop.segment_id for hop in hops if hop.segment_id is not None}
    segments = db.scalars(select(NetworkSegment).where(
        NetworkSegment.id.in_(segment_ids)
    )).all() if segment_ids else []
    asset_ids = {hop.asset_id for hop in hops if hop.asset_id is not None}
    assets = db.scalars(select(NetworkAsset).where(
        NetworkAsset.id.in_(asset_ids)
    )).all() if asset_ids else []

    # Sort every collection by stable ID: order of database query results must
    # not invalidate reviews. Record definitions only, never personal values.
    def ordered(rows, make):
        return sorted((make(item) for item in rows), key=lambda item: item["id"])

    body = {
        "system": [str(sys.id), sys.name, sys.kind, sys.status, sys.description],
        "components": ordered(components, lambda c: {
            "id": str(c.id), "system": str(c.system_id),
            "parent": str(c.parent_id) if c.parent_id else None,
            "name": c.name, "kind": c.kind, "description": c.description,
            "details": c.details,
        }),
        "flows": ordered(connected_flows, lambda f: {
            "id": str(f.id), "source": str(f.source_id),
            "target": str(f.target_id), "name": f.name,
            "protocol": f.protocol, "port": f.port,
            "data_description": f.data_description, "security": f.security,
            "schedule": f.schedule, "verification": f.verification,
        }),
        "interfaces": ordered(interfaces, lambda nic: {
            "id": str(nic.id), "item": str(nic.item_id), "name": nic.name,
            "ip": nic.ip_address,
            "zone": str(nic.zone_id) if nic.zone_id else None,
            "vlan": str(nic.vlan_id) if nic.vlan_id else None,
            "vrf": str(nic.vrf_id) if nic.vrf_id else None,
        }),
        "network_segments": ordered(segments, lambda s: {
            "id": str(s.id), "name": s.name, "kind": s.kind,
            "description": s.description, "verification": s.verification,
        }),
        # Hops are replaced in full on PUT, which generates new technical row
        # UUIDs. Fingerprint the *declared route*, not incidental DB identity:
        # saving the same route must not invalidate an approved proposal.
        "network_paths": sorted(({
            "flow": str(hop.flow_id),
            "asset": str(hop.asset_id) if hop.asset_id else None,
            "segment": str(hop.segment_id) if hop.segment_id else None,
            "position": hop.position, "notes": hop.notes,
            "verification": hop.verification,
        } for hop in hops), key=lambda item: (
            item["flow"], item["position"], item["asset"] or "",
            item["segment"] or "",
        )),
        "network_assets": ordered(assets, lambda asset: {
            "id": str(asset.id), "name": asset.name, "kind": asset.kind,
            "description": asset.description, "address": asset.address,
            "verification": asset.verification,
        }),
        "flow_data_uses": ordered(uses, lambda use: {
            "id": str(use.id), "flow": str(use.flow_id),
            "attribute": str(use.attribute_id),
            "process": str(use.process_id) if use.process_id else None,
            "consumer": str(use.consumer_system_id) if use.consumer_system_id else None,
            "purpose": use.purpose, "verification": use.verification,
        }),
        "data_attributes": ordered(attributes, lambda attr: {
            "id": str(attr.id), "code": attr.code, "name": attr.name,
            "description": attr.description, "type": attr.data_type,
            "sensitivity": attr.sensitivity,
        }),
    }
    if expanded_proposal:
        owner_ids = {c.system_id for c in components if c.system_id != row.system_id}
        owners = db.scalars(select(ArchitectureObject).where(ArchitectureObject.id.in_(owner_ids))).all() if owner_ids else []
        body["referenced_systems"] = ordered(owners, lambda owner: {
            "id": str(owner.id), "name": owner.name, "kind": owner.kind,
            "status": owner.status, "description": owner.description,
        })
    return hashlib.sha256(json.dumps(body, sort_keys=True, ensure_ascii=False).encode()).hexdigest()


def _decision_validate_draft(row: TechnicalDecision, payload: TechnicalDecisionDraftInput,
                             db: Session, proposed_system_ids: set[UUID]):
    if len(set(payload.required_services)) != len(payload.required_services):
        raise HTTPException(422, "Duplicate review services")
    vms = payload.proposed_vms
    new_ids = [vm.id for vm in vms]
    if len(set(new_ids)) != len(new_ids):
        raise HTTPException(422, "Duplicate proposed VM")
    if any(vm.system_id not in {row.system_id, *proposed_system_ids} for vm in vms):
        raise HTTPException(422, "New components must belong to the selected or proposed IS")
    if any(db.get(InfrastructureItem, vm.id) for vm in vms):
        raise HTTPException(409, "Proposed VM ID already exists in the live register")
    hosts = {"vm", "host", "server"}
    proposed = {item.id: item for item in vms}
    for item in vms:
        if item.parent_id is None:
            continue
        parent = proposed.get(item.parent_id) or db.get(InfrastructureItem, item.parent_id)
        if item.kind in hosts or not parent or parent.kind not in hosts or parent.system_id != item.system_id:
            raise HTTPException(422, "Выберите ВМ или сервер из этой ИС для размещения компонента")
    flows = payload.proposed_flows
    if len({flow.id for flow in flows}) != len(flows):
        raise HTTPException(422, "Duplicate proposed flow")
    if any(db.get(DataFlow, flow.id) for flow in flows):
        raise HTTPException(409, "Proposed flow ID already exists in the live register")
    endpoints = set(db.scalars(select(InfrastructureItem.id)).all())
    endpoints.update(new_ids)
    for flow in flows:
        if flow.source_id == flow.target_id:
            raise HTTPException(422, "A flow cannot connect a VM to itself")
        if flow.source_id not in endpoints or flow.target_id not in endpoints:
            raise HTTPException(422, "A proposed flow references an unknown VM")
        _require_valid_flow_port(flow.port)
    if any(flow.source_id not in new_ids and flow.target_id not in new_ids and
           not (db.get(InfrastructureItem, flow.source_id).system_id == row.system_id or
                db.get(InfrastructureItem, flow.target_id).system_id == row.system_id)
           for flow in flows):
        raise HTTPException(422, "At least one flow endpoint must belong to the selected IS")


def _can_read_decision_layer(request: Request, layer: str) -> bool:
    role = getattr(request.state, "role", None)
    return role is None or ROLE_ACCESS.get(role, {}).get(layer) in ("read", "write")


# Staged before/after snapshots come from the live register, not merely
# from the authored decision. Decision membership must not grant access
# to a registry layer that the caller cannot otherwise read.
_DECISION_CHANGE_LAYERS = {
    "system": "systems", "vm": "infrastructure", "flow": "flows",
    "segment": "networks", "business_link": "business", "new_business_link": "business",
    "new_system": "systems", "new_segment": "networks", "new_nic": "networks", "nic": "networks", "flow_path": "flows",
}


def _can_plan_segment_lifecycle(request: Request) -> bool:
    # The server must see and assess all dependency layers before allowing
    # rename/removal. Existing description edits retain their original scope.
    return all(_can_read_decision_layer(request, layer) for layer in ("systems", "infrastructure", "networks", "flows"))


def _can_read_staged_change(request: Request, kind: str) -> bool:
    if kind == "flow_path":
        return _can_plan_segment_lifecycle(request)
    if kind in {"new_nic", "nic"}:
        return all(_can_read_decision_layer(request, layer) for layer in ("systems", "networks", "infrastructure"))
    layer = _DECISION_CHANGE_LAYERS.get(kind)
    return bool(layer and _can_read_decision_layer(request, layer))


def _visible_staged_change(request: Request, change: dict) -> dict:
    # Derived lists can include a different layer from the object itself.
    impacts = []
    for impact in change.get("impacts", []):
        if impact.startswith("БП: ") and _can_read_decision_layer(request, "business"):
            impacts.append(impact)
        elif impact.startswith(("Сценарий обмена: ", "Атрибут данных: ", "Поток (проверить связность): ")) and _can_read_decision_layer(request, "flows"):
            # Attribute context may also name a business process.
            if " · БП: " not in impact or _can_read_decision_layer(request, "business"):
                impacts.append(impact)
    return {**change, "impacts": impacts}


def _restricted_proposed_component_ids(request: Request, row: TechnicalDecision) -> set[str]:
    if _can_read_decision_layer(request, "systems"):
        return set()
    return {str(item["id"]) for item in row.proposed_vms if str(item["system_id"]) != str(row.system_id)}


def _can_read_decision_anchor(request: Request, row: TechnicalDecision, kind: str, anchor_id: str) -> bool:
    if kind == "decision":
        return True
    # Authored, new proposal IDs are part of the review document itself.
    hidden = _restricted_proposed_component_ids(request, row)
    if kind == "vm" and any(str(item["id"]) == anchor_id for item in row.proposed_vms):
        return anchor_id not in hidden
    if kind == "flow":
        for item in row.proposed_flows:
            if str(item["id"]) == anchor_id:
                return not ({str(item["source_id"]), str(item["target_id"])} & hidden)
    return _can_read_staged_change(request, kind)


def _decision_response(row: TechnicalDecision, db: Session, request: Request, *, details: bool = True):
    def actor_name(actor: str) -> str:
        if actor.startswith("user:"):
            try:
                reviewer = db.get(AuthUser, UUID(actor.removeprefix("user:")))
            except (ValueError, TypeError):
                reviewer = None
            if reviewer is not None:
                return reviewer.display_name or reviewer.username
        return actor

    # Current votes determine the decision status. Historical votes belong to
    # earlier proposal revisions and must remain visible, but never count as
    # approval of the latest revised architecture.
    review_rows = db.scalars(select(TechnicalDecisionReview).where(
        TechnicalDecisionReview.decision_id == row.id
    ).order_by(TechnicalDecisionReview.created_at, TechnicalDecisionReview.id)).all()
    current_reviews = {item.service: {
        "service": item.service, "actor": item.actor, "actor_name": actor_name(item.actor),
        "verdict": item.verdict, "note": item.note, "created_at": item.created_at.isoformat(),
    } for item in review_rows if item.revision == row.revision}
    can_read_business = _can_read_decision_layer(request, "business")
    hidden = _restricted_proposed_component_ids(request, row)
    visible_staged = [_visible_staged_change(request, change) for change in read_staged(row, db)
                      if _can_read_staged_change(request, change["kind"])
                      and not (change["kind"] == "flow" and hidden.intersection(
                          str((change.get("after") or {}).get(key, "")) for key in ("source_id", "target_id")))]
    result = {
        "id": str(row.id), "title": row.title, "description": row.description,
        "system_id": str(row.system_id), "status": row.status,
        "author": row.author, "author_name": actor_name(row.author), "revision": row.revision,
        "required_services": row.required_services,
        "approvals": list(current_reviews.values()),
        "existing_changes_count": len(visible_staged),
        "registry_scope_limited": any(not _can_read_decision_layer(request, layer)
                                      for layer in set(_DECISION_CHANGE_LAYERS.values())),
        "base_changed": bool(row.base_hash) and (
            _decision_current_baseline(row, db) != row.base_hash
            or staged_architecture_stale(row, db)
        ),
        "created_at": row.created_at.isoformat(),
        "updated_at": row.updated_at.isoformat(),
        "published_at": row.published_at.isoformat() if row.published_at else None,
    }
    if details:
        comments = db.scalars(select(TechnicalDecisionComment).where(
            TechnicalDecisionComment.decision_id == row.id
        ).order_by(TechnicalDecisionComment.created_at)).all()
        result["proposed_vms"] = [item for item in row.proposed_vms if str(item["id"]) not in hidden]
        result["proposed_flows"] = [item for item in row.proposed_flows
                                   if not ({str(item["source_id"]), str(item["target_id"])} & hidden)]
        result["existing_changes"] = visible_staged
        can_edit = board_actor(request) == row.author or getattr(request.state, "role", None) in ("admin", "architect")
        if can_edit and row.status in ("draft", "changes_requested"):
            result["can_plan_flow_paths"] = _can_read_staged_change(request, "flow_path")
            if result["can_plan_flow_paths"]:
                result["eligible_flow_paths"] = eligible_flow_paths(row.system_id, db)
            result["can_plan_nics"] = _can_read_staged_change(request, "new_nic")
            if result["can_plan_nics"]:
                result["eligible_nics"] = [
                    {"id": str(nic.id), **{key: str(getattr(nic, key) or "") for key in
                      ("name", "item_id", "ip_address", "zone_id", "vlan_id", "vrf_id")}}
                    for nic in eligible_nics(row.system_id, db)
                ]
        if can_edit and row.status in ("draft", "changes_requested") and _can_read_decision_layer(request, "networks"):
            segments = []
            topology_access = _can_plan_segment_lifecycle(request)
            result["can_plan_segment_lifecycle"] = topology_access
            for segment in eligible_segments(row.system_id, db):
                rename, remove = segment_lifecycle_options(row.system_id, segment.id, db, read_staged(row, db)) if topology_access else (False, False)
                segments.append({"id": str(segment.id), "name": segment.name, "kind": segment.kind,
                                 "description": segment.description or "", "can_rename": rename, "can_remove": remove})
            result["eligible_segments"] = segments
        if can_edit and row.status in ("draft", "changes_requested") and can_read_business:
            result["eligible_business_links"] = [
                {"id": str(link.id), "name": process_name, "role": link.role}
                for link, process_name in eligible_business_links(row.system_id, db)
            ]
            result["eligible_business_processes"] = [
                {"id": str(process.id), "name": process.name}
                for process in eligible_business_processes(row.system_id, db)
            ]
        result["review_history"] = [{
            "revision": item.revision, "service": item.service,
            "actor": item.actor, "actor_name": actor_name(item.actor),
            "verdict": item.verdict, "note": item.note,
            "created_at": item.created_at.isoformat(),
        } for item in review_rows]
        result["comments"] = [{
            "id": str(item.id), "actor": item.actor,
            "actor_name": actor_name(item.actor), "body": item.body,
            "anchor_kind": item.anchor_kind, "anchor_id": item.anchor_id,
            "created_at": item.created_at.isoformat(),
        } for item in comments if _can_read_decision_anchor(request, row, item.anchor_kind, item.anchor_id)]
    return result


@app.get("/api/technical-decisions")
def list_technical_decisions(request: Request, db: Session = Depends(db_session)):
    rows = db.scalars(select(TechnicalDecision).order_by(TechnicalDecision.updated_at.desc())).all()
    return [_decision_response(row, db, request, details=False) for row in rows]


@app.post("/api/technical-decisions", status_code=201)
def create_technical_decision(payload: TechnicalDecisionCreate, request: Request,
                              db: Session = Depends(db_session)):
    if getattr(request.state, "role", None) not in ("admin", "architect", None):
        raise HTTPException(403, "Only architects may create technical decisions")
    system = db.get(ArchitectureObject, payload.system_id)
    if system is None or system.kind != "system":
        raise HTTPException(422, "Select an existing information system")
    row = TechnicalDecision(
        title=payload.title.strip(), description=payload.description.strip(),
        system_id=payload.system_id, author=board_actor(request)
    )
    db.add(row)
    db.flush()
    audit_direct_edit(db, request, "create_technical_decision", row.id, None,
                      {"title": row.title, "system_id": str(row.system_id)},
                      "Создано техническое решение " + row.title)
    db.commit()
    return _decision_response(row, db, request)


@app.get("/api/technical-decisions/{decision_id}")
def get_technical_decision(decision_id: UUID, request: Request, db: Session = Depends(db_session)):
    return _decision_response(_decision_item(decision_id, db), db, request)


# Stable audit ID makes confirmation idempotent without adding a column/table.
_DECISION_IMPLEMENTATION_NAMESPACE = UUID("3c29d4ca-cce2-4ac4-9aff-cb75a04547ed")


def _decision_implementation_audit_id(row: TechnicalDecision) -> UUID:
    return uuid5(_DECISION_IMPLEMENTATION_NAMESPACE, f"{row.id}:{row.revision}")


def _can_confirm_implementation(request: Request) -> bool:
    return (getattr(request.state, "auth_kind", None) == "named_user"
            and getattr(request.state, "role", None) in ("admin", "architect"))


def _implementation_matches(row: TechnicalDecision, db: Session, checks: list[dict[str, Any]],
                            new_checks: list[dict[str, Any]]) -> bool:
    # Hidden or unsupported items must not disappear from the acceptance scope.
    return (bool(checks or new_checks)
            and len(checks) == sum(c["kind"] not in NEW_ARCHITECTURE_KINDS for c in read_staged(row, db))
            and len(new_checks) == len(row.proposed_vms) + len(row.proposed_flows) + sum(
                c["kind"] in NEW_ARCHITECTURE_KINDS for c in read_staged(row, db))
            and all(check["result"] in ("matches", "absent") for check in checks)
            and all(check["result"] == "matches" for check in new_checks))


def _confirmed_mappings(event: BoardAudit | None) -> list[dict[str, str]]:
    return (event.changes[0].get("_implementation_mappings", []) if event else [])


def _implementation_receipt(db: Session, event: BoardAudit) -> dict:
    actor = event.actor
    user = db.get(AuthUser, UUID(actor.removeprefix("user:"))) if actor.startswith("user:") else None
    timestamp = event.timestamp
    if timestamp.tzinfo is None:
        timestamp = timestamp.replace(tzinfo=timezone.utc)
    return {
        "audit_id": str(event.id),
        "confirmed_at": timestamp.isoformat(),
        "confirmed_by": (user.display_name or user.username) if user else actor,
    }


def _decision_reconciliation(row: TechnicalDecision, request: Request, db: Session,
                             mappings: list[dict[str, str]], event: BoardAudit | None):
    can_read = lambda layer: _can_read_decision_layer(request, layer)
    new_checks = reconcile_new_proposals(row, db, can_read, mappings)
    checks = reconcile_existing_changes(row, db, can_read, new_checks)
    result: dict[str, Any] = {"revision": row.revision, "checks": checks}
    if row.proposed_vms or row.proposed_flows or new_checks:
        result["new_checks"] = new_checks
    if _can_confirm_implementation(request):
        matches = _implementation_matches(row, db, checks, new_checks)
        result["implementation"] = {
            "can_confirm": matches and event is None,
            "matches_now": matches,
            "receipt": _implementation_receipt(db, event) if event else None,
        }
    return JSONResponse(result, headers={"Cache-Control": "private, no-store"})


@app.get("/api/technical-decisions/{decision_id}/reconciliation")
def get_decision_reconciliation(decision_id: UUID, request: Request, db: Session = Depends(db_session)):
    row = _decision_item(decision_id, db)
    if row.status != "published":
        raise HTTPException(409, "Сверка доступна после публикации документа")
    event = db.get(BoardAudit, _decision_implementation_audit_id(row))
    # Only the named reviewers can see stored correspondence; other roles
    # retain the existing layer-filtered, non-confirming read-only view.
    mappings = _confirmed_mappings(event) if _can_confirm_implementation(request) else []
    return _decision_reconciliation(row, request, db, mappings, event)


@app.post("/api/technical-decisions/{decision_id}/reconciliation")
def preview_decision_reconciliation(decision_id: UUID, payload: DecisionImplementationInput,
                                    request: Request, db: Session = Depends(db_session)):
    """Read-only preview of an explicit mapping; no audit or registry writes."""
    if not _can_confirm_implementation(request):
        raise HTTPException(403, "Требуется персональный вход архитектора или администратора")
    row = _decision_item(decision_id, db)
    if row.status != "published" or row.revision != payload.expected_revision:
        raise HTTPException(409, "Откройте актуальную опубликованную версию решения")
    event = db.get(BoardAudit, _decision_implementation_audit_id(row))
    mappings = normalize_proposal_mappings(row, db, payload.mappings)
    if event and mappings != _confirmed_mappings(event):
        raise HTTPException(409, "Соответствие уже зафиксировано в истории")
    return _decision_reconciliation(row, request, db, mappings, event)


@app.post("/api/technical-decisions/{decision_id}/implementation-confirmation")
def confirm_decision_implementation(decision_id: UUID, payload: DecisionImplementationInput,
                                    request: Request, db: Session = Depends(db_session)):
    if not _can_confirm_implementation(request):
        raise HTTPException(403, "Требуется персональный вход архитектора или администратора")
    row = _decision_item(decision_id, db)
    if row.status != "published" or row.revision != payload.expected_revision:
        raise HTTPException(409, "Откройте актуальную опубликованную версию решения")
    mappings = normalize_proposal_mappings(row, db, payload.mappings)
    event_id = _decision_implementation_audit_id(row)
    event = db.get(BoardAudit, event_id)
    if event is not None and mappings != _confirmed_mappings(event):
        raise HTTPException(409, "Соответствие уже зафиксировано в истории")
    if event is None:
        # Re-read both canonical registries at confirmation, never trust preview.
        can_read = lambda layer: _can_read_decision_layer(request, layer)
        new_checks = reconcile_new_proposals(row, db, can_read, mappings)
        checks = reconcile_existing_changes(row, db, can_read, new_checks)
        if not _implementation_matches(row, db, checks, new_checks):
            raise HTTPException(409, "Не все изменения можно сверить или они не совпадают с реестром")
        receipt_data = {"revision": row.revision, "checks_count": len(checks) + len(new_checks)}
        event = BoardAudit(
            id=event_id, actor=board_actor(request),
            reason="Подтверждена сверка внедрения технического решения",
            changes=[{
                "action": "confirm_technical_decision_implementation", "id": str(row.id),
                "system_id": str(row.system_id), "before": None, "after": receipt_data,
                **({"_implementation_mappings": mappings} if mappings else {}),
            }],
        )
        db.add(event)
        try:
            db.commit()
        except IntegrityError:
            db.rollback()
            event = db.get(BoardAudit, event_id)
            if event is None:
                raise
            if mappings != _confirmed_mappings(event):
                raise HTTPException(409, "Соответствие уже зафиксировано в истории")
    return JSONResponse(_implementation_receipt(db, event), headers={"Cache-Control": "private, no-store"})


@app.put("/api/technical-decisions/{decision_id}")
def edit_technical_decision(decision_id: UUID, payload: TechnicalDecisionDraftInput,
                            request: Request, db: Session = Depends(db_session)):
    row = _decision_item(decision_id, db)
    _decision_editor(row, request)
    if row.status not in ("draft", "changes_requested"):
        raise HTTPException(409, "Decision is in review or is already approved")
    _lock_decision_version(row, payload.expected_revision, db)
    staged_before = read_staged(row, db)
    if payload.existing_changes is not None:
        # The supplied array replaces the entire staged plan. A restricted
        # editor must not overwrite or drop changes hidden by their grants.
        if (any(not _can_read_staged_change(request, c.kind) for c in payload.existing_changes)
                or any(not _can_read_staged_change(request, c["kind"]) for c in staged_before)):
            raise HTTPException(403, "Registry access to all staged changes is required to replace the plan")
        if (not _can_plan_segment_lifecycle(request) and
                (any(segment_lifecycle_change(c) for c in payload.existing_changes) or
                 any(segment_lifecycle_change(c) for c in staged_before))):
            raise HTTPException(403, "All dependency layers must be accessible to replace a segment lifecycle plan")
        planned = compare_registered_change(
            row, payload.existing_changes, db, payload.proposed_vms, payload.proposed_flows
        )
    else:
        if any(c["kind"] == "new_nic" and not _can_read_staged_change(request, "new_nic") for c in staged_before):
            if [x.model_dump(mode="json", exclude_none=True) for x in payload.proposed_vms] != row.proposed_vms:
                raise HTTPException(403, "Registry access required to modify components with planned interfaces")
        verify_staged_architecture(row, db)
        planned = staged_before
    proposed_system_ids = {UUID(change["id"]) for change in planned if change["kind"] == "new_system"}
    if (any(item.system_id != row.system_id for item in payload.proposed_vms)
            or any(str(item["system_id"]) != str(row.system_id) for item in row.proposed_vms)):
        if not _can_read_decision_layer(request, "systems"):
            raise HTTPException(403, "System register access required for proposal placement")
    _decision_validate_draft(row, payload, db, proposed_system_ids)
    validate_planned_nics(row, planned, payload.proposed_vms, db)
    new_object_ids = {str(change["id"]) for change in planned if change["kind"] in NEW_ARCHITECTURE_KINDS}
    if new_object_ids & {str(item.id) for item in [*payload.proposed_vms, *payload.proposed_flows]}:
        raise HTTPException(422, "Proposed object IDs must be distinct from other draft objects")
    removed_hosts = {str(change["id"]) for change in planned if change["kind"] == "vm" and change["action"] == "remove"}
    if any(str(item.parent_id) in removed_hosts for item in payload.proposed_vms):
        raise HTTPException(422, "На удаляемой ВМ запланированы компоненты")
    old = {"title": row.title, "vms": len(row.proposed_vms),
           "flows": len(row.proposed_flows), "existing_changes": len(staged_before)}
    row.title = payload.title.strip()
    row.description = payload.description.strip()
    row.proposed_vms = [item.model_dump(mode="json", exclude_none=True) for item in payload.proposed_vms]
    row.proposed_flows = [item.model_dump(mode="json", exclude_none=True) for item in payload.proposed_flows]
    write_staged(row, planned, db)
    row.required_services = payload.required_services
    row.status = "draft"
    row.base_hash = ""
    row.revision += 1
    row.updated_at = datetime.now(timezone.utc)
    audit_direct_edit(db, request, "update_technical_decision", row.id, old,
                      {"title": row.title, "vms": len(row.proposed_vms), "flows": len(row.proposed_flows),
                       "existing_changes": len(planned), "affected_ids": [c["id"] for c in planned if c["kind"] != "new_business_link"]},
                      "Изменён проект технического решения " + row.title)
    db.commit()
    return _decision_response(row, db, request)


@app.post("/api/technical-decisions/{decision_id}/submit")
def submit_technical_decision(decision_id: UUID, payload: TechnicalDecisionTransition,
                              request: Request, db: Session = Depends(db_session)):
    row = _decision_item(decision_id, db)
    _decision_editor(row, request)
    if row.status not in ("draft", "changes_requested"):
        raise HTTPException(409, "Only a draft or reworked decision can be submitted")
    _lock_decision_version(row, payload.expected_revision, db)
    if not row.proposed_vms and not row.proposed_flows and not read_staged(row, db):
        raise HTTPException(422, "Add at least one proposed architecture change")
    verify_staged_architecture(row, db)
    row.base_hash = _decision_current_baseline(row, db)
    row.status = "in_review"
    row.revision += 1
    row.updated_at = datetime.now(timezone.utc)
    audit_direct_edit(db, request, "submit_technical_decision", row.id,
                      {"status": "draft"}, {"status": "in_review", "revision": row.revision},
                      "Направлено на согласование: " + row.title)
    db.commit()
    return _decision_response(row, db, request)


@app.post("/api/technical-decisions/{decision_id}/withdraw")
def withdraw_technical_decision(decision_id: UUID, payload: TechnicalDecisionTransition,
                                request: Request, db: Session = Depends(db_session)):
    row = _decision_item(decision_id, db)
    _decision_editor(row, request)
    if row.status != "in_review":
        raise HTTPException(409, "Only a decision in review can be withdrawn")
    _lock_decision_version(row, payload.expected_revision, db)
    row.status = "draft"
    row.base_hash = ""
    row.revision += 1
    audit_direct_edit(db, request, "withdraw_technical_decision", row.id,
                      {"status": "in_review"}, {"status": "draft", "revision": row.revision},
                      "Техническое решение отозвано с согласования: " + row.title)
    db.commit()
    return _decision_response(row, db, request)


@app.post("/api/technical-decisions/{decision_id}/comments", status_code=201)
def comment_on_technical_decision(decision_id: UUID, payload: TechnicalDecisionCommentInput,
                                  request: Request, db: Session = Depends(db_session)):
    row = _decision_item(decision_id, db)
    role = getattr(request.state, "role", None)
    if role == "viewer":
        raise HTTPException(403, "View-only users cannot comment")
    if payload.anchor_kind == "decision" and payload.anchor_id:
        raise HTTPException(422, "Decision comments do not have an object ID")
    if payload.anchor_kind != "decision":
        if not _can_read_decision_anchor(request, row, payload.anchor_kind, payload.anchor_id):
            raise HTTPException(403, "Registry access is required for this comment anchor")
        ids = {c["id"] for c in read_staged(row, db) if c["kind"] == payload.anchor_kind}
        if payload.anchor_kind == "vm":
            ids.update(str(vm["id"]) for vm in row.proposed_vms)
        elif payload.anchor_kind == "flow":
            ids.update(str(flow["id"]) for flow in row.proposed_flows)
        if payload.anchor_id not in ids:
            raise HTTPException(422, "Comment anchor must belong to this proposal")
    body = payload.body.strip()
    if not body:
        raise HTTPException(422, "Comment cannot be blank")
    comment = TechnicalDecisionComment(
        decision_id=row.id, actor=board_actor(request), body=body,
        anchor_kind=payload.anchor_kind, anchor_id=payload.anchor_id
    )
    db.add(comment)
    db.flush()
    audit_direct_edit(db, request, "comment_technical_decision", row.id, None,
                      {"comment_id": str(comment.id), "anchor_id": comment.anchor_id},
                      "Комментарий к техническому решению " + row.title)
    db.commit()
    return _decision_response(row, db, request)


@app.post("/api/technical-decisions/{decision_id}/review")
def review_technical_decision(decision_id: UUID, payload: TechnicalDecisionReviewInput,
                              request: Request, db: Session = Depends(db_session)):
    _decision_named_reviewer(request)
    row = _decision_item(decision_id, db)
    role = getattr(request.state, "role", None)
    actor = board_actor(request)
    if role not in row.required_services:
        raise HTTPException(403, "This service is not on the approval route")
    if actor == row.author:
        raise HTTPException(403, "Author cannot approve their own solution")
    if row.status != "in_review":
        raise HTTPException(409, "Decision is not open for review")
    verify_staged_architecture(row, db)
    if row.base_hash and _decision_current_baseline(row, db) != row.base_hash:
        raise HTTPException(409, "Registered architecture changed during review")
    _lock_decision_version(row, payload.expected_revision, db)
    if payload.verdict == "changes_requested" and len(payload.note.strip()) < 3:
        raise HTTPException(422, "Give a reason for the required changes")
    existing = db.scalars(select(TechnicalDecisionReview).where(
        TechnicalDecisionReview.decision_id == decision_id,
        TechnicalDecisionReview.revision == row.revision,
        TechnicalDecisionReview.service == role
    )).all()
    for item in existing:
        db.delete(item)
    db.flush()
    review = TechnicalDecisionReview(
        decision_id=decision_id, revision=row.revision, service=role,
        actor=actor, verdict=payload.verdict, note=payload.note.strip()
    )
    db.add(review)
    if payload.verdict == "changes_requested":
        row.status = "changes_requested"
    else:
        approved = {item.service for item in db.scalars(select(TechnicalDecisionReview).where(
            TechnicalDecisionReview.decision_id == decision_id,
            TechnicalDecisionReview.revision == row.revision,
            TechnicalDecisionReview.verdict == "approved"
        )).all()}
        approved.add(role)
        if all(service in approved for service in row.required_services):
            row.status = "approved"
    row.updated_at = datetime.now(timezone.utc)
    audit_direct_edit(db, request, "review_technical_decision", row.id, None,
                      {"service": role, "verdict": payload.verdict},
                      "Согласование ТР: " + row.title)
    db.commit()
    return _decision_response(row, db, request)


@app.post("/api/technical-decisions/{decision_id}/publish")
def publish_technical_decision(decision_id: UUID, payload: TechnicalDecisionTransition,
                               request: Request, db: Session = Depends(db_session)):
    _decision_named_reviewer(request)
    row = _decision_item(decision_id, db)
    _decision_editor(row, request)
    if row.status != "approved":
        raise HTTPException(409, "All required services must approve this decision first")
    _lock_decision_version(row, payload.expected_revision, db)
    if _decision_current_baseline(row, db) != row.base_hash:
        raise HTTPException(409, "Live architecture changed after review; rework the proposal")
    verify_staged_architecture(row, db)
    row.status = "published"
    row.published_at = datetime.now(timezone.utc)
    row.updated_at = row.published_at
    audit_direct_edit(db, request, "publish_technical_decision", row.id,
                      {"status": "approved"}, {"status": "published"},
                      "Опубликовано согласованное техническое решение " + row.title)
    db.commit()
    return _decision_response(row, db, request)


# Export canonical architecture snapshots without modifying or duplicating the register.
from .architecture_document import router as architecture_document_router
app.include_router(architecture_document_router)

# Revision-bound architecture decision rationale, isolated from the live registry.
from .decision_adr import router as decision_adr_router
app.include_router(decision_adr_router)
