"""Create disposable named accounts from the isolated browser runner only."""
import os
import re
from pathlib import Path

if not re.fullmatch(r"synthetic-pass-[a-f0-9]{48}", os.environ.get("ARCH_HUB_QA_PASSWORD", "")):
    raise SystemExit(1)
target = Path(os.environ["ARCH_HUB_QA_FIXTURE_DIR"]).resolve() / "session.sqlite3"
if not target.parent.is_dir() or target.exists() or os.environ.get("DATABASE_URL") != "sqlite:///" + str(target):
    raise SystemExit(1)

from app.main import AuthUser, Base, SessionLocal, engine
from app.password_auth import make_password_hash

Base.metadata.create_all(engine)
with SessionLocal() as db:
    password_hash = make_password_hash(os.environ["ARCH_HUB_QA_PASSWORD"])
    for role in ("admin", "architect", "engineer", "security", "business_owner", "viewer"):
        db.add(AuthUser(username="qa-" + role, display_name="QA-WORK " + role,
                        password_hash=password_hash, role=role, enabled=True, session_version=1))
    db.commit()
