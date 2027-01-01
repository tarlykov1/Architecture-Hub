"""Optional API access policies for Architecture Hub.

Set ARCH_HUB_ACCESS_KEYS to a JSON object of opaque bearer tokens and roles:
{"<long-random-token>":"architect","<other-token>":"security"}
When unset, preserve the existing *local-development-only* unauthenticated mode.
Do not expose this development mode on a network.
"""
from __future__ import annotations

import hmac
import json
import os

from fastapi import Request
from starlette.responses import JSONResponse
from .password_auth import verify_session, verify_user_session

# Permissions are enforced at API level, not by hiding frontend tabs.
# 'read' and 'write' map to layers; no access is the default.
ROLE_ACCESS = {
    "admin": {"business": "write", "systems": "write", "infrastructure": "write", "networks": "write", "flows": "write", "diagrams": "write", "import": "write", "knowledge": "write", "incidents": "write", "views": "write", "decisions": "write"},
    "architect": {"business": "write", "systems": "write", "infrastructure": "write", "networks": "read", "flows": "write", "diagrams": "write", "import": "write", "knowledge": "write", "views": "write", "decisions": "write", "incidents": "write"},
    "engineer": {"systems": "read", "infrastructure": "write", "networks": "write", "flows": "read", "diagrams": "read", "incidents": "read", "views": "read", "decisions": "write"},
    "security": {"systems": "read", "infrastructure": "read", "networks": "write", "flows": "read", "diagrams": "read", "views": "read", "decisions": "write"},
    "business_owner": {"business": "write", "systems": "read", "diagrams": "read", "views": "read", "decisions": "write"},
    "viewer": {"systems": "read", "business": "read", "diagrams": "read", "incidents": "read", "views": "read", "decisions": "read"},
}

def classify(path: str) -> str | None:
    if path.startswith("/api/technical-decisions"):
        return "decisions"
    if path in ("/api/metamodel/relation-types", "/api/metamodel/relation-audit"):
        return "systems"  # Read-only typed link contract; no mutation endpoint.
    # New typed metadata passports inherit the existing owning registry
    # grant. Other CMDB routes retain the legacy systems grant.
    if path.startswith("/api/cmdb/records/flow:"):
        return "flows"
    if path.startswith("/api/cmdb/records/segment:"):
        return "networks"
    if path.startswith("/api/cmdb/"):
        return "systems"  # Same read permissions as the underlying system register.
    if path == "/api/technology-inventory":
        return "systems"  # Cross-IS software inventory, read-only.
    if path.startswith("/api/systems/"):
        return "systems"  # Existing IS RBAC; never expose contracts to anonymous users.
    if path.startswith("/api/board/"):
        return "board"
    if path.startswith("/api/demo/"):
        return "demo"
    if path.startswith("/api/views"):
        return "views"
    if path.startswith("/api/incidents"):
        return "incidents"
    if path.startswith("/api/knowledge/"):
        return "knowledge"
    if path.startswith("/api/kis/"):
        return "import"
    if path.startswith("/api/business/"):
        return "business"
    if path.startswith("/api/network-paths") or path.startswith("/api/network-assets") or path.startswith("/api/networks") or path.startswith("/api/network-interfaces"):
        return "networks"
    if path.startswith("/api/monitoring/"):
        return "infrastructure"
    if path.startswith("/api/infra"):
        return "infrastructure"
    if path.startswith("/api/flow-scenarios"):
        return "flows"  # Shared sequences obey the same read/write flow grants.
    if path.startswith("/api/data-attributes") or path.startswith("/api/flow-data-uses"):
        return "flows"
    if path.startswith("/api/flows/") and path.endswith("/network-path"):
        return "networks"
    if path.startswith("/api/flows"):
        return "flows"
    if path.startswith("/api/diagrams"):
        return "diagrams"
    if path.startswith("/api/objects") or path.startswith("/api/relations"):
        return "systems"
    return None

def method_is_read(path: str, method: str) -> bool:
    return method.upper() in ("GET", "HEAD")

def configured_keys() -> dict[str, str] | None:
    raw = os.getenv("ARCH_HUB_ACCESS_KEYS", "").strip()
    if not raw:
        return None
    try:
        result = json.loads(raw)
        if not isinstance(result, dict) or not result or any(
            not isinstance(token, str) or len(token) < 24 or role not in ROLE_ACCESS
            for token, role in result.items()
        ):
            raise ValueError("Expected nonempty token-to-role map (tokens >= 24 characters)")
        return result
    except (ValueError, TypeError) as exc:
        raise RuntimeError("Invalid ARCH_HUB_ACCESS_KEYS configuration") from exc

async def access_middleware(request: Request, call_next):
    path = request.url.path
    if path == "/api/auth/mode" and request.method == "GET":
        return await call_next(request)
    if getattr(request.app.state, "arch_hub_open_access", False) and path.startswith("/api/"):
        # Visitors can browse the demonstration without credentials. A reviewer
        # may still voluntarily log in with a named account: unlike open-access
        # requests, signed requests must pass through the full RBAC checks below.
        # This never grants an anonymous visitor the right to approve a decision.
        if path == "/api/auth/login" and request.method == "POST":
            return await call_next(request)
        bearer = request.headers.get("authorization", "")
        has_token = bool(bearer.startswith("Bearer ") and bearer[7:].strip())
        if not has_token:
            if path.startswith("/api/auth/") and path != "/api/auth/me":
                return JSONResponse({"detail": "Named login is required for account management"}, status_code=403)
            request.state.role = "admin"
            request.state.auth_kind = "open_access"
            request.state.actor = "open-access"
            return await call_next(request)
    keys = request.app.state.arch_hub_keys
    password_auth = request.app.state.arch_hub_password_auth
    if keys is None and password_auth is None:
        return await call_next(request)
    if request.method.upper() == "OPTIONS" or path in ("/api/health", "/api/auth/login", "/openapi.json", "/docs", "/docs/oauth2-redirect", "/redoc"):
        return await call_next(request)
    if not path.startswith("/api/"):
        return await call_next(request)
    auth = request.headers.get("authorization", "")
    token = auth[7:] if auth.startswith("Bearer ") else ""
    role = next((role for key, role in (keys or {}).items() if hmac.compare_digest(key, token)), None)
    if role:
        request.state.auth_kind = "service_key"
        # Keep the existing board-audit actor format for service keys. The
        # board_actor fallback hashes the bearer token to distinguish keys.
    if not role:
        role = verify_session(token, password_auth)
        if role:
            request.state.auth_kind = "shared_password"
            request.state.actor = "legacy-admin"
    if not role and password_auth is not None:
        principal = verify_user_session(token, password_auth)
        if principal:
            from uuid import UUID
            # Delayed import avoids a main/access initialization cycle.
            from .main import AuthUser, SessionLocal
            with SessionLocal() as db:
                user = db.get(AuthUser, UUID(principal[0]))
                if user is not None and user.enabled and user.session_version == principal[1]:
                    role = user.role
                    request.state.user_id = str(user.id)
                    request.state.username = user.username
                    request.state.display_name = user.display_name
                    request.state.auth_kind = "named_user"
                    request.state.actor = "user:" + str(user.id)
    if not role:
        return JSONResponse({"detail":"Authentication required"}, status_code=401, headers={"WWW-Authenticate":"Bearer"})
    # The identity, account directory and password actions are authenticated APIs.
    if path.startswith("/api/auth/"):
        if path.startswith("/api/auth/users") and role != "admin":
            return JSONResponse({"detail": "Only admins may manage accounts"}, status_code=403)
        if path not in ("/api/auth/me", "/api/auth/change-password", "/api/auth/runtime-version") and not path.startswith("/api/auth/users"):
            return JSONResponse({"detail": "Unknown authentication endpoint"}, status_code=403)
        request.state.role = role
        return await call_next(request)
    # Changing the global CI schema or strict relation policies is an admin-only
    # operation. All authenticated system readers may inspect them.
    protected_schema = path.startswith("/api/cmdb/classes/") or path.startswith(
        "/api/cmdb/relationship-rules")
    if protected_schema and not method_is_read(path, request.method) and role != "admin":
        return JSONResponse({"detail": "Only admins may change CMDB schema"}, status_code=403)
    layer = classify(path)
    if layer == "demo":
        return JSONResponse({"detail":"Demo seed endpoints are disabled in access-controlled mode"}, status_code=403)
    if layer is None:
        return JSONResponse({"detail":"Unknown API endpoint is not authorized"}, status_code=403)
    grant = ("write" if role in ("admin", "architect") else "read" if role in ("engineer", "security", "viewer") and method_is_read(path, request.method) else None) if layer == "board" else ROLE_ACCESS[role].get(layer)
    method = request.method.upper()
    if grant not in ("read", "write") or (method not in ("GET", "HEAD", "OPTIONS") and grant != "write"):
        return JSONResponse({"detail":"Insufficient permissions for "+layer}, status_code=403)
    request.state.role = role
    return await call_next(request)
