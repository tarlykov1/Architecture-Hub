"""Wiki.js 2 article metadata and Architecture Hub entity links.

No Wiki content is proxied: user follows a Wiki.js URL and authenticates there.
"""
from __future__ import annotations
import json
import os
import urllib.request
import urllib.error
from urllib.parse import unquote, urlsplit
from uuid import UUID, uuid4
from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field
from sqlalchemy import String, Uuid, UniqueConstraint, select
from sqlalchemy.orm import Mapped, mapped_column, Session
from sqlalchemy.exc import IntegrityError
from .access import ROLE_ACCESS
from .main import Base, db_session, ArchitectureObject, InfrastructureItem, DataFlow, NetworkSegment, engine

router = APIRouter(prefix="/api/knowledge", tags=["knowledge"])

class KnowledgeLink(Base):
    __tablename__ = "knowledge_links"
    __table_args__ = (UniqueConstraint("entity_type", "entity_id", "wiki_page_id", name="uq_knowledge_entity_page"),)
    id: Mapped[UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid4)
    entity_type: Mapped[str] = mapped_column(String(50), index=True)
    entity_id: Mapped[UUID] = mapped_column(Uuid(as_uuid=True), index=True)
    wiki_page_id: Mapped[int] = mapped_column()
    wiki_path: Mapped[str] = mapped_column(String(1000))
    title: Mapped[str] = mapped_column(String(500))
    relation_type: Mapped[str] = mapped_column(String(80), default="documentation")

class LinkCreate(BaseModel):
    entity_type: str
    entity_id: UUID
    wiki_page_id: int = Field(strict=True,ge=1,le=2147483647)
    wiki_path: str = Field(min_length=1, max_length=1000)
    title: str = Field(min_length=1, max_length=500)
    relation_type: str = "documentation"

def _require_entity_access(request: Request, entity_type: str):
    layers={"system":"systems","component":"infrastructure","flow":"flows","segment":"networks"}
    layer=layers.get(entity_type)
    if layer is None:
        raise HTTPException(422,"Unsupported entity type")
    role=getattr(request.state,"role",None)
    if role is not None and ROLE_ACCESS.get(role,{}).get(layer) not in ("read","write"):
        raise HTTPException(403,"Entity register access required")


def _entity_exists(db:Session, entity_type:str, entity_id:UUID)->bool:
    models={"system":ArchitectureObject,"component":InfrastructureItem,"flow":DataFlow,"segment":NetworkSegment}
    model=models.get(entity_type)
    if model is None: raise HTTPException(422,"Unsupported entity type")
    return db.get(model,entity_id) is not None

def _safe_path(value: str) -> str:
    path=value.strip().lstrip("/")
    decoded=path
    # Inspect recursively encoded separators and dot segments, while retaining
    # the original spelling of a valid Wiki page path.
    for _ in range(5):
        normalized=unquote(decoded)
        if normalized==decoded:
            break
        decoded=normalized
    else:
        raise HTTPException(422,"Invalid page path")
    if (not path or decoded.startswith("/") or "://" in decoded or
            any(part in (".","..") for part in decoded.split("/")) or
            any(c in decoded for c in ("\\","?","#")) or
            any(ord(c)<32 or ord(c)==127 for c in decoded)):
        raise HTTPException(422,"Invalid page path")
    return path


def _url(page_id:int,path:str)->str:
    # Wiki.js 2.x reserves /i/<id> for a permission-checked redirect to
    # the current page location. Keep stored path/title as a snapshot, not
    # routing authority. Invalid legacy paths remain metadata-only.
    _safe_path(path)
    if type(page_id) is not int or not 1<=page_id<=2147483647:
        raise HTTPException(422,"Invalid Wiki.js page ID")
    base=os.getenv("WIKI_PUBLIC_URL","http://127.0.0.1:3000").strip().rstrip("/")
    try:
        parts=urlsplit(base)
        valid=parts.scheme in ("http","https") and bool(parts.hostname) and not (parts.username or parts.password or parts.query or parts.fragment)
    except ValueError:
        valid=False
    if not valid:
        raise HTTPException(503,"Invalid Wiki.js public URL")
    return base+"/i/"+str(page_id)


@router.get("/status")
def status():
    return {"configured":bool(os.getenv("WIKI_API_TOKEN")),"public_url":os.getenv("WIKI_PUBLIC_URL","").strip()}

@router.get("/pages")
def pages(query:str="",limit:int=30):
    token=os.getenv("WIKI_API_TOKEN","").strip()
    if not token:raise HTTPException(503,"Configure WIKI_API_TOKEN on the backend")
    gql='query { pages { list(orderBy: TITLE) { id path locale title description } } }'
    payload=json.dumps({"query":gql}).encode()
    endpoint=os.getenv("WIKI_API_URL","http://127.0.0.1:3000/graphql")
    if not endpoint.startswith(("http://","https://")):raise HTTPException(503,"Invalid Wiki.js API URL")
    req=urllib.request.Request(endpoint,data=payload,headers={"Content-Type":"application/json","Authorization":"Bearer "+token},method="POST")
    try:
        with urllib.request.urlopen(req,timeout=8) as response:
            result=json.loads(response.read(2_000_000))
    except (urllib.error.URLError,TimeoutError,OSError,ValueError) as exc:
        raise HTTPException(502,"Wiki.js is unavailable or returned an invalid response") from exc
    if not isinstance(result,dict) or result.get("errors"):
        raise HTTPException(502,"Wiki.js GraphQL query failed; check API permissions")
    data=result.get("data")
    collection=data.get("pages") if isinstance(data,dict) else None
    rows=collection.get("list") if isinstance(collection,dict) else None
    if not isinstance(rows,list):
        raise HTTPException(502,"Wiki.js returned an invalid page list")
    term=query.strip().casefold()
    output=[]
    for row in rows:
        try:
            if (not isinstance(row,dict) or type(row.get("id")) is not int or row["id"]<1 or
                not isinstance(row.get("title"),str) or not isinstance(row.get("path"),str) or
                (row.get("locale") is not None and not isinstance(row["locale"],str))):
                continue
            if term and term not in (row.get("title","")+" "+row.get("path","")).casefold():
                continue
            path=_safe_path(((row.get("locale") or "en")+"/" if row.get("locale") else "")+row["path"].lstrip("/"))
            output.append({"id":row["id"],"title":row["title"],"path":row["path"],
                           "locale":row.get("locale",""),"description":row.get("description",""),
                           "wiki_path":path,"url":_url(row["id"],path)})
        except HTTPException as exc:
            if exc.status_code != 422:
                raise
            continue
        except (KeyError,TypeError,AttributeError):
            # One invalid path must not make unrelated valid pages unselectable.
            continue
        if len(output)>=min(max(limit,1),100):
            break
    return output

@router.get("/links")
def links(entity_type:str,entity_id:UUID,request:Request,db:Session=Depends(db_session)):
    _require_entity_access(request,entity_type)
    if not _entity_exists(db,entity_type,entity_id):raise HTTPException(404,"Entity not found")
    rows=db.scalars(select(KnowledgeLink).where(KnowledgeLink.entity_type==entity_type,KnowledgeLink.entity_id==entity_id).order_by(KnowledgeLink.title,KnowledgeLink.id)).all()
    result=[]
    for row in rows:
        try:
            url=_url(row.wiki_page_id,row.wiki_path)
        except HTTPException:
            url=None
        result.append({"id":str(row.id),"entity_type":row.entity_type,"entity_id":str(row.entity_id),
                       "wiki_page_id":row.wiki_page_id,"title":row.title,"wiki_path":row.wiki_path,
                       "relation_type":row.relation_type,"url":url})
    return result

@router.post("/links",status_code=201)
def create_link(payload:LinkCreate,request:Request,db:Session=Depends(db_session)):
    _require_entity_access(request,payload.entity_type)
    if not _entity_exists(db,payload.entity_type,payload.entity_id):raise HTTPException(404,"Entity not found")
    path=_safe_path(payload.wiki_path)
    old=db.scalar(select(KnowledgeLink).where(KnowledgeLink.entity_type==payload.entity_type,KnowledgeLink.entity_id==payload.entity_id,KnowledgeLink.wiki_page_id==payload.wiki_page_id))
    if old:raise HTTPException(409,"Article already linked")
    row=KnowledgeLink(**{**payload.model_dump(),"wiki_path":path});db.add(row)
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        # The unique key remains authoritative even if two clients race.
        raise HTTPException(409,"Article already linked or link conflicts with the register")
    return {"id":str(row.id)}

@router.delete("/links/{link_id}",status_code=204)
def delete_link(link_id:UUID,request:Request,entity_type:str|None=None,entity_id:UUID|None=None,db:Session=Depends(db_session)):
    row=db.get(KnowledgeLink,link_id)
    if row is None:raise HTTPException(404,"Link not found")
    _require_entity_access(request,row.entity_type)
    if (entity_type is None)!=(entity_id is None):
        raise HTTPException(422,"Specify both entity_type and entity_id")
    if entity_type is not None and (row.entity_type!=entity_type or row.entity_id!=entity_id):
        raise HTTPException(409,"Wiki link belongs to a different architecture object")
    db.delete(row);db.commit()

# This additive table does not modify existing Architecture Hub records.
Base.metadata.create_all(engine,tables=[KnowledgeLink.__table__])
