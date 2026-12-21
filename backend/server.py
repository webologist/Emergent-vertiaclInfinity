from fastapi import FastAPI, APIRouter, HTTPException, Request, Response, Depends, BackgroundTasks, UploadFile, File
from dotenv import load_dotenv
from starlette.middleware.cors import CORSMiddleware
from motor.motor_asyncio import AsyncIOMotorClient
import os
import logging
import html
from pathlib import Path
from pydantic import BaseModel, Field, ConfigDict, EmailStr, field_validator
from typing import List, Optional, Annotated
from pydantic import BeforeValidator
import uuid
import bcrypt
import jwt
import httpx
import asyncio
import hashlib
import hmac
import re
import nh3
import aiosmtplib
from email.message import EmailMessage
from datetime import datetime, timezone, timedelta


ROOT_DIR = Path(__file__).parent
load_dotenv(ROOT_DIR / '.env')

# MongoDB connection
mongo_url = os.environ['MONGO_URL']
client = AsyncIOMotorClient(mongo_url)
db = client[os.environ['DB_NAME']]

# Create the main app without a prefix
app = FastAPI(title="Vertical Infinity API")

# Create a router with the /api prefix
api_router = APIRouter(prefix="/api")


# ---- Mongo helpers ----
PyObjectId = Annotated[str, BeforeValidator(str)]


def now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


# ---- Models ----
class ContactCreate(BaseModel):
    name: str = Field(..., max_length=120)
    email: EmailStr
    company: Optional[str] = Field(default="", max_length=160)
    message: str = Field(..., max_length=4000)
    topic: Optional[str] = Field(default="General", max_length=80)
    source: Optional[str] = Field(default="", max_length=80)  # "How did you find us?"
    website: Optional[str] = Field(default="", max_length=200)  # honeypot — must stay empty

    @field_validator("name", "message")
    @classmethod
    def _required_not_blank(cls, v):
        v = (v or "").strip()
        if not v:
            raise ValueError("must not be empty")
        return v

    @field_validator("company", mode="before")
    @classmethod
    def _norm_company(cls, v):
        return (v or "").strip()

    @field_validator("topic", mode="before")
    @classmethod
    def _norm_topic(cls, v):
        v = (v or "").strip()
        return v or "General"

    @field_validator("source", mode="before")
    @classmethod
    def _norm_source(cls, v):
        return (v or "").strip()


class Contact(BaseModel):
    model_config = ConfigDict(extra="ignore")

    id: str = Field(default_factory=lambda: str(uuid.uuid4()))
    name: str
    email: str
    company: str = ""
    message: str
    topic: str = "General"
    source: str = ""
    status: str = "new"
    created_at: str = Field(default_factory=now_iso)


# ---- Auth ----
JWT_ALGORITHM = "HS256"
ACCESS_TTL_MIN = 15
REFRESH_TTL_DAYS = 7
MAX_LOGIN_ATTEMPTS = 5
LOCKOUT_MINUTES = 15
CONTACT_RATE_LIMIT = 5
CONTACT_GLOBAL_LIMIT = 60
CONTACT_RATE_WINDOW_SEC = 600
COOKIE_SAMESITE = "lax"


def hash_password(password: str) -> str:
    return bcrypt.hashpw(password.encode("utf-8"), bcrypt.gensalt()).decode("utf-8")


def verify_password(plain: str, hashed: str) -> bool:
    return bcrypt.checkpw(plain.encode("utf-8"), hashed.encode("utf-8"))


def create_access_token(user_id: str, email: str) -> str:
    payload = {"sub": user_id, "email": email, "type": "access",
               "exp": datetime.now(timezone.utc) + timedelta(minutes=ACCESS_TTL_MIN)}
    return jwt.encode(payload, os.environ["JWT_SECRET"], algorithm=JWT_ALGORITHM)


def create_refresh_token(user_id: str) -> str:
    payload = {"sub": user_id, "type": "refresh",
               "exp": datetime.now(timezone.utc) + timedelta(days=REFRESH_TTL_DAYS)}
    return jwt.encode(payload, os.environ["JWT_SECRET"], algorithm=JWT_ALGORITHM)


def set_access_cookie(response: Response, token: str):
    response.set_cookie("access_token", token, httponly=True, secure=True,
                        samesite=COOKIE_SAMESITE, max_age=ACCESS_TTL_MIN * 60, path="/")


class LoginRequest(BaseModel):
    email: EmailStr
    password: str = Field(..., min_length=1)


class UserOut(BaseModel):
    id: str
    email: str
    name: str
    role: str


async def get_current_user(request: Request) -> UserOut:
    token = request.cookies.get("access_token")
    if not token:
        auth_header = request.headers.get("Authorization", "")
        if auth_header.startswith("Bearer "):
            token = auth_header[7:]
    if not token:
        raise HTTPException(status_code=401, detail="Not authenticated")
    try:
        payload = jwt.decode(token, os.environ["JWT_SECRET"], algorithms=[JWT_ALGORITHM])
    except jwt.ExpiredSignatureError:
        raise HTTPException(status_code=401, detail="Token expired")
    except jwt.InvalidTokenError:
        raise HTTPException(status_code=401, detail="Invalid token")
    if payload.get("type") != "access":
        raise HTTPException(status_code=401, detail="Invalid token type")
    user = await db.users.find_one({"id": payload["sub"]}, {"_id": 0, "password_hash": 0})
    if not user:
        raise HTTPException(status_code=401, detail="User not found")
    if str(user.get("email", "")).lower() != ADMIN_GOOGLE_EMAIL:
        raise HTTPException(status_code=401, detail="Not authenticated")
    return UserOut(**user)


async def require_admin(user: UserOut = Depends(get_current_user)) -> UserOut:
    if user.role != "admin" or user.email.lower() != ADMIN_GOOGLE_EMAIL:
        raise HTTPException(status_code=403, detail="Admin access required")
    return user


# ---- Routes ----
_startup_done = False


async def ensure_startup():
    global _startup_done
    if _startup_done:
        return
    await db.users.create_index("email", unique=True)
    await db.login_attempts.create_index("identifier")
    await db.contact_rate.create_index("created_at", expireAfterSeconds=CONTACT_RATE_WINDOW_SEC)
    await db.contact_rate.create_index("ip")
    await db.allowed_admins.create_index("email", unique=True)
    await db.blog_posts.create_index("id", unique=True)
    await db.blog_posts.create_index("slug", unique=True)
    _startup_done = True


@api_router.get("/")
async def root():
    return {"message": "Vertical Infinity API is live"}


@api_router.post("/auth/login")
async def login():
    # Password sign-in is disabled; the admin signs in with Google only.
    raise HTTPException(status_code=410, detail="Password sign-in is disabled. Use Sign in with Google.")


def issue_session_cookies(response: Response, user_id: str, email: str):
    set_access_cookie(response, create_access_token(user_id, email))
    response.set_cookie("refresh_token", create_refresh_token(user_id), httponly=True, secure=True,
                        samesite=COOKIE_SAMESITE, max_age=REFRESH_TTL_DAYS * 86400, path="/")


# The Lead Inbox admin is open to exactly one Google account.
ADMIN_GOOGLE_EMAIL = "sunil@verticalinfinity.in"


def hmac_equal(a: str, b: str) -> bool:
    return hmac.compare_digest(a.encode(), b.encode())


def env_google_emails() -> set:
    return {ADMIN_GOOGLE_EMAIL}


async def allowed_google_emails() -> set:
    return {ADMIN_GOOGLE_EMAIL}


class AccessEntry(BaseModel):
    email: EmailStr


@api_router.get("/admin/access")
async def list_access(user: UserOut = Depends(require_admin)):
    env_set = env_google_emails()
    items = [{"email": e, "source": "env", "added_by": None, "created_at": None} for e in sorted(env_set)]
    rows = await db.allowed_admins.find({}, {"_id": 0}).sort("created_at", 1).to_list(200)
    items += [{**r, "source": "list"} for r in rows if r["email"] not in env_set]
    return items


@api_router.post("/admin/access", status_code=201)
async def add_access(payload: AccessEntry, user: UserOut = Depends(require_admin)):
    raise HTTPException(status_code=403, detail="Admin access is limited to one Google account.")
    email = payload.email.lower().strip()
    if email in await allowed_google_emails():
        raise HTTPException(status_code=409, detail="That account already has access")
    doc = {"email": email, "added_by": user.email, "created_at": now_iso()}
    await db.allowed_admins.insert_one(dict(doc))
    return {**doc, "source": "list"}


@api_router.delete("/admin/access/{email}")
async def remove_access(email: str, user: UserOut = Depends(require_admin)):
    email = email.lower().strip()
    if email in env_google_emails():
        raise HTTPException(status_code=400, detail="This account is configured in the environment and cannot be removed here")
    result = await db.allowed_admins.delete_one({"email": email})
    if result.deleted_count == 0:
        raise HTTPException(status_code=404, detail="Account not found")
    return {"ok": True}


GOOGLE_AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth"
GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token"


def _site_url() -> str:
    return (os.environ.get("SITE_URL") or "https://verticalinfinity.in").rstrip("/")


def _oauth_redirect_uri() -> str:
    return _site_url() + "/api/auth/google/callback"


def _admin_redirect(error: Optional[str] = None) -> Response:
    target = "/admin" + (f"?auth_error={error}" if error else "")
    resp = Response(status_code=302, headers={"Location": target})
    resp.delete_cookie("oauth_nonce", path="/")
    return resp


@api_router.get("/auth/google/start")
async def google_start():
    client_id = os.environ.get("GOOGLE_OAUTH_CLIENT_ID")
    if not client_id or not os.environ.get("GOOGLE_OAUTH_CLIENT_SECRET"):
        return _admin_redirect("not_configured")
    nonce = uuid.uuid4().hex
    state = jwt.encode(
        {"nonce": nonce, "exp": datetime.now(timezone.utc) + timedelta(minutes=10)},
        os.environ["JWT_SECRET"], algorithm=JWT_ALGORITHM,
    )
    from urllib.parse import urlencode
    qs = urlencode({
        "client_id": client_id, "redirect_uri": _oauth_redirect_uri(), "response_type": "code",
        "scope": "openid email profile", "state": state, "prompt": "select_account",
        "login_hint": ADMIN_GOOGLE_EMAIL,
    })
    resp = Response(status_code=302, headers={"Location": f"{GOOGLE_AUTH_URL}?{qs}"})
    resp.set_cookie("oauth_nonce", nonce, httponly=True, secure=True, samesite="lax", max_age=600, path="/")
    return resp


@api_router.get("/auth/google/callback")
async def google_callback(request: Request, code: Optional[str] = None, state: Optional[str] = None, error: Optional[str] = None):
    await ensure_startup()
    if error or not code or not state:
        return _admin_redirect("cancelled")
    try:
        st = jwt.decode(state, os.environ["JWT_SECRET"], algorithms=[JWT_ALGORITHM])
    except jwt.InvalidTokenError:
        return _admin_redirect("bad_state")
    cookie_nonce = request.cookies.get("oauth_nonce")
    if not cookie_nonce or not st.get("nonce") or not hmac_equal(cookie_nonce, st["nonce"]):
        return _admin_redirect("bad_state")
    try:
        async with httpx.AsyncClient(timeout=15) as http:
            r = await http.post(GOOGLE_TOKEN_URL, data={
                "code": code, "client_id": os.environ["GOOGLE_OAUTH_CLIENT_ID"],
                "client_secret": os.environ["GOOGLE_OAUTH_CLIENT_SECRET"],
                "redirect_uri": _oauth_redirect_uri(), "grant_type": "authorization_code",
            })
    except httpx.HTTPError:
        return _admin_redirect("unreachable")
    if r.status_code != 200:
        logger.warning(f"Google token exchange failed: {r.status_code}")
        return _admin_redirect("failed")
    # The id_token comes straight from Google's token endpoint over TLS, so its claims are trusted;
    # we still check audience, issuer and verified email.
    try:
        claims = jwt.decode(r.json().get("id_token", ""), options={"verify_signature": False, "verify_aud": False, "verify_exp": False})
    except jwt.InvalidTokenError:
        return _admin_redirect("failed")
    if claims.get("aud") != os.environ["GOOGLE_OAUTH_CLIENT_ID"] or claims.get("iss") not in ("https://accounts.google.com", "accounts.google.com"):
        return _admin_redirect("failed")
    email = (claims.get("email") or "").lower().strip()
    if not claims.get("email_verified") or email != ADMIN_GOOGLE_EMAIL:
        logger.warning(f"Google sign-in rejected for account: {email or '<none>'}")
        return _admin_redirect("not_allowed")
    user = await db.users.find_one({"email": email}, {"_id": 0})
    if user is None:
        user = {"id": str(uuid.uuid4()), "email": email, "name": claims.get("name") or "Admin", "role": "admin", "created_at": now_iso()}
        await db.users.insert_one({**user, "auth_provider": "google", "picture": claims.get("picture")})
    else:
        await db.users.update_one({"email": email}, {"$set": {"picture": claims.get("picture"), "last_google_login": now_iso()}})
    resp = _admin_redirect()
    issue_session_cookies(resp, user["id"], email)
    return resp


@api_router.post("/auth/refresh")
async def refresh_token(request: Request, response: Response):
    token = request.cookies.get("refresh_token")
    if not token:
        raise HTTPException(status_code=401, detail="Not authenticated")
    try:
        payload = jwt.decode(token, os.environ["JWT_SECRET"], algorithms=[JWT_ALGORITHM])
    except jwt.InvalidTokenError:
        raise HTTPException(status_code=401, detail="Invalid token")
    if payload.get("type") != "refresh":
        raise HTTPException(status_code=401, detail="Invalid token type")
    user = await db.users.find_one({"id": payload["sub"]}, {"_id": 0, "password_hash": 0})
    if not user:
        raise HTTPException(status_code=401, detail="User not found")
    set_access_cookie(response, create_access_token(user["id"], user["email"]))
    return {"ok": True}


@api_router.post("/auth/logout")
async def logout(response: Response):
    response.delete_cookie("access_token", path="/")
    response.delete_cookie("refresh_token", path="/")
    return {"ok": True}


@api_router.get("/auth/me", response_model=UserOut)
async def me(user: UserOut = Depends(get_current_user)):
    return user


# ---- Google Places (live reviews) ----
PLACES_CID = "885671371509995655"
MAPS_URI_FALLBACK = f"https://maps.google.com/?cid={PLACES_CID}"
PLACES_QUERY = "Vertical Infinity Pvt. Ltd., Borivali West, Mumbai, India"
PLACES_DETAIL_FIELDS = "id,displayName,formattedAddress,rating,userRatingCount,reviews,googleMapsUri"

FALLBACK_REVIEWS = {
    "live": False,
    "name": "Vertical Infinity Pvt. Ltd.",
    "rating": 4.9,
    "review_count": None,
    "reviews": [],
    "google_maps_uri": MAPS_URI_FALLBACK,
    "write_review_uri": MAPS_URI_FALLBACK,
}


async def resolve_place_id(api_key: str) -> str:
    doc = await db.places.find_one({"_id": "vertical-infinity"})
    if doc and doc.get("place_id"):
        return doc["place_id"]
    async with httpx.AsyncClient(timeout=8.0) as http:
        r = await http.post(
            "https://places.googleapis.com/v1/places:searchText",
            headers={
                "X-Goog-Api-Key": api_key,
                "X-Goog-FieldMask": "places.id,places.displayName,places.formattedAddress,places.googleMapsUri",
                "Content-Type": "application/json",
            },
            json={"textQuery": PLACES_QUERY, "languageCode": "en", "regionCode": "IN", "pageSize": 5},
        )
    if r.status_code >= 400:
        raise HTTPException(status_code=502, detail="Google Places search failed")
    results = r.json().get("places", [])
    chosen = next((p for p in results if PLACES_CID in (p.get("googleMapsUri") or "")), None)
    if not chosen and results:
        chosen = results[0]
    if not chosen:
        raise HTTPException(status_code=502, detail="Business not found on Google Places")
    place_id = chosen["id"]
    await db.places.update_one(
        {"_id": "vertical-infinity"},
        {"$set": {"place_id": place_id, "updated_at": now_iso()}},
        upsert=True,
    )
    return place_id


@api_router.get("/reviews")
async def get_reviews():
    api_key = os.environ.get("GOOGLE_PLACES_API_KEY", "").strip()
    if not api_key:
        return FALLBACK_REVIEWS
    place_id = None
    try:
        place_id = await resolve_place_id(api_key)
        async with httpx.AsyncClient(timeout=8.0) as http:
            r = await http.get(
                f"https://places.googleapis.com/v1/places/{place_id}",
                headers={"X-Goog-Api-Key": api_key, "X-Goog-FieldMask": PLACES_DETAIL_FIELDS},
            )
        if r.status_code == 404:
            await db.places.delete_one({"_id": "vertical-infinity"})
            raise HTTPException(status_code=502, detail="Stored place_id is obsolete; retry")
        if r.status_code >= 400:
            raise HTTPException(status_code=502, detail="Google Places request failed")
    except (httpx.HTTPError, HTTPException):
        return FALLBACK_REVIEWS
    data = r.json()
    reviews = []
    for rev in data.get("reviews", []):
        author = rev.get("authorAttribution") or {}
        reviews.append({
            "text": (rev.get("text") or {}).get("text", ""),
            "rating": rev.get("rating"),
            "publish_time": rev.get("publishTime"),
            "author": author.get("displayName"),
            "author_photo_uri": author.get("photoUri"),
            "google_maps_uri": rev.get("googleMapsUri"),
        })
    return {
        "live": True,
        "name": (data.get("displayName") or {}).get("text"),
        "rating": data.get("rating"),
        "review_count": data.get("userRatingCount", 0),
        "reviews": reviews,
        "google_maps_uri": data.get("googleMapsUri") or MAPS_URI_FALLBACK,
        "write_review_uri": f"https://search.google.com/local/writereview?placeid={place_id}",
    }


# ---- Lead alert email (SMTP) ----


def lead_alert_html(contact: "Contact") -> str:
    name = html.escape(contact.name)
    email = html.escape(contact.email)
    topic = html.escape(contact.topic)
    company = html.escape(contact.company) if contact.company else "—"
    source = html.escape(contact.source) if contact.source else "—"
    message = html.escape(contact.message)
    return f"""
<table width="100%" cellpadding="0" cellspacing="0" style="background:#f4f4f2;padding:32px 0;font-family:Arial,Helvetica,sans-serif;">
  <tr><td align="center">
    <table width="560" cellpadding="0" cellspacing="0" style="background:#ffffff;border-radius:12px;overflow:hidden;">
      <tr><td style="background:#0a0a0a;padding:22px 32px;">
        <span style="color:#ffffff;font-size:18px;font-weight:bold;">Vertical<span style="color:#CE1F2E;">.</span>Infinity</span>
        <span style="color:#a1a1aa;font-size:12px;float:right;padding-top:4px;">New enquiry</span>
      </td></tr>
      <tr><td style="padding:28px 32px;">
        <p style="margin:0 0 18px;font-size:15px;color:#111;"><strong>{name}</strong> just sent an enquiry via the website.</p>
        <table width="100%" cellpadding="6" cellspacing="0" style="font-size:14px;color:#333;border-top:1px solid #eee;">
          <tr><td width="110" style="color:#888;">Topic</td><td><span style="background:#CE1F2E;color:#fff;padding:2px 10px;border-radius:99px;font-size:12px;">{topic}</span></td></tr>
          <tr><td style="color:#888;">Email</td><td><a href="mailto:{email}" style="color:#CE1F2E;">{email}</a></td></tr>
          <tr><td style="color:#888;">Company</td><td>{company}</td></tr>
          <tr><td style="color:#888;">Found us via</td><td>{source}</td></tr>
          <tr><td style="color:#888;vertical-align:top;">Message</td><td style="line-height:1.55;">{message}</td></tr>
        </table>
        <p style="margin:22px 0 0;font-size:12px;color:#888;">Reply to this email to answer {name} directly, or open your Lead Inbox.</p>
      </td></tr>
    </table>
  </td></tr>
</table>
"""


def smtp_settings() -> dict:
    """aiosmtplib connection kwargs. Port 465 = implicit SSL; anything else (587, 25) = STARTTLS."""
    port = int(os.environ.get("SMTP_PORT", "587"))
    tls = {"use_tls": True} if port == 465 else {"start_tls": True}
    return dict(
        hostname=os.environ["SMTP_HOST"],
        port=port,
        username=os.environ["SMTP_USER"],
        password=os.environ["SMTP_PASSWORD"],
        timeout=15,
        **tls,
    )


async def send_lead_alert_smtp(contact: "Contact"):
    smtp_user = os.environ["SMTP_USER"]
    msg = EmailMessage()
    msg["Subject"] = f"New enquiry — {contact.name} ({contact.topic})"
    msg["From"] = f'{os.environ["EMAIL_FROM_NAME"]} <{smtp_user}>'
    msg["To"] = os.environ["LEAD_ALERT_EMAIL"]
    msg["Reply-To"] = contact.email
    msg.set_content("New enquiry received. Open this email in an HTML-capable client.")
    msg.add_alternative(lead_alert_html(contact), subtype="html")
    await aiosmtplib.send(msg, **smtp_settings())
    logger.info(f"Lead alert sent via SMTP for {contact.id}")


async def send_lead_alert(contact: "Contact"):
    try:
        if os.environ.get("SMTP_HOST"):
            await send_lead_alert_smtp(contact)
        else:
            logger.error(f"Lead alert not sent for {contact.id}: SMTP_HOST is not configured")
    except Exception as e:
        logger.error(f"Lead alert email failed for {contact.id}: {e}")


def client_ip(request: Request) -> str:
    # Trust the proxy-provided real IP; the leftmost X-Forwarded-For hop is caller-controlled.
    real = request.headers.get("x-real-ip", "").strip()
    if real:
        return real
    fwd = request.headers.get("x-forwarded-for", "")
    if fwd:
        return fwd.split(",")[-1].strip()
    return request.client.host if request.client else "unknown"


@api_router.post("/contact", response_model=Contact)
async def create_contact(payload: ContactCreate, request: Request, background_tasks: BackgroundTasks):
    await ensure_startup()
    contact = Contact(**payload.model_dump(exclude={"website"}))
    if payload.website:
        logger.warning(f"Honeypot triggered from {client_ip(request)} — dropped")
        return contact
    ip = client_ip(request)
    window_start = datetime.now(timezone.utc) - timedelta(seconds=CONTACT_RATE_WINDOW_SEC)
    recent = await db.contact_rate.count_documents({"ip": ip, "created_at": {"$gte": window_start}})
    if recent >= CONTACT_RATE_LIMIT:
        raise HTTPException(status_code=429, detail="Too many messages. Please try again in a few minutes.")
    total_recent = await db.contact_rate.count_documents({"created_at": {"$gte": window_start}})
    if total_recent >= CONTACT_GLOBAL_LIMIT:
        logger.warning("Global contact cap reached — possible flood")
        raise HTTPException(status_code=429, detail="We're receiving a lot of messages right now. Please try again shortly.")
    await db.contact_rate.insert_one({"ip": ip, "created_at": datetime.now(timezone.utc)})
    doc = contact.model_dump()
    await db.contacts.insert_one(doc)
    if os.environ.get("VERCEL"):
        try:
            await asyncio.wait_for(send_lead_alert(contact), timeout=15)
        except Exception as e:
            logger.error(f"Lead alert email timed out/failed for {contact.id}: {e}")
    else:
        background_tasks.add_task(send_lead_alert, contact)
    return contact


FINDER_SITUATIONS = {"idea", "manual", "legacy", "ai", "ux", "sell", "slow", "care", "bugs", "updates", "hosting", "accounts"}
FINDER_PRIORITIES = {"speed", "cost", "reliability", "growth"}
FINDER_SERVICES = {
    "product-development", "workflow-automation", "legacy-modernization", "ai-automation",
    "experience-design", "digital-commerce", "performance-services", "managed-support",
}


class FinderEvent(BaseModel):
    situation: str
    priority: str
    service: str


@api_router.post("/finder", status_code=204)
async def record_finder(payload: FinderEvent, request: Request):
    if payload.situation not in FINDER_SITUATIONS or payload.priority not in FINDER_PRIORITIES or payload.service not in FINDER_SERVICES:
        raise HTTPException(status_code=422, detail="Unknown finder value")
    await db.finder_events.insert_one({
        "id": str(uuid.uuid4()),
        "situation": payload.situation,
        "priority": payload.priority,
        "service": payload.service,
        "ip_hash": hashlib.sha256(client_ip(request).encode()).hexdigest()[:16],
        "created_at": datetime.now(timezone.utc),
    })
    return Response(status_code=204)


async def _count_by(field: str, since: Optional[datetime] = None):
    match = {"created_at": {"$gte": since}} if since else {}
    rows = await db.finder_events.aggregate([
        {"$match": match},
        {"$group": {"_id": f"${field}", "count": {"$sum": 1}}},
        {"$sort": {"count": -1}},
    ]).to_list(50)
    return [{"key": r["_id"], "count": r["count"]} for r in rows]


@api_router.get("/finder/insights")
async def finder_insights(days: int = 30, user: UserOut = Depends(require_admin)):
    days = max(1, min(days, 365))
    since = datetime.now(timezone.utc) - timedelta(days=days)
    total_all = await db.finder_events.count_documents({})
    total_window = await db.finder_events.count_documents({"created_at": {"$gte": since}})
    recent = await db.finder_events.find(
        {}, {"_id": 0, "id": 1, "situation": 1, "priority": 1, "service": 1, "created_at": 1}
    ).sort("created_at", -1).to_list(20)
    for r in recent:
        r["created_at"] = r["created_at"].isoformat()
    return {
        "days": days,
        "total_all_time": total_all,
        "total_window": total_window,
        "by_service": await _count_by("service", since),
        "by_situation": await _count_by("situation", since),
        "by_priority": await _count_by("priority", since),
        "recent": recent,
    }



@api_router.get("/contact", response_model=List[Contact])
async def list_contacts(user: UserOut = Depends(require_admin)):
    items = await db.contacts.find({}, {"_id": 0}).sort("created_at", -1).to_list(1000)
    return items


@api_router.delete("/contact/{contact_id}")
async def delete_contact(contact_id: str, user: UserOut = Depends(require_admin)):
    result = await db.contacts.delete_one({"id": contact_id})
    if result.deleted_count == 0:
        raise HTTPException(status_code=404, detail="Contact not found")
    return {"ok": True}


class StatusUpdate(BaseModel):
    status: str

    @field_validator("status")
    @classmethod
    def _valid_status(cls, v):
        if v not in {"new", "contacted", "closed"}:
            raise ValueError("status must be one of: new, contacted, closed")
        return v


@api_router.patch("/contact/{contact_id}/status", response_model=Contact)
async def update_contact_status(contact_id: str, payload: StatusUpdate, user: UserOut = Depends(require_admin)):
    result = await db.contacts.find_one_and_update(
        {"id": contact_id},
        {"$set": {"status": payload.status}},
        projection={"_id": 0},
        return_document=True,
    )
    if not result:
        raise HTTPException(status_code=404, detail="Contact not found")
    return result


# ---- Editable site content (admin CMS overrides) ----
CONTENT_KEY_RE = re.compile(r"^[A-Za-z0-9_.\-]{1,200}$")
CONTENT_ALLOWED_TAGS = {"p", "br", "strong", "b", "em", "i", "u", "s", "a", "ul", "ol", "li", "span", "h1", "h2", "h3", "h4", "blockquote", "sub", "sup"}
CONTENT_ALLOWED_ATTRS = {"a": {"href", "target"}, "span": {"class"}, "p": {"class"}}


class ContentValue(BaseModel):
    value: str = Field(..., max_length=20000)


@api_router.get("/content")
async def get_content():
    rows = await db.content_overrides.find({}, {"_id": 0, "key": 1, "value": 1}).to_list(2000)
    return {r["key"]: r["value"] for r in rows}


@api_router.put("/content/{key}")
async def put_content(key: str, payload: ContentValue, user: UserOut = Depends(require_admin)):
    if not CONTENT_KEY_RE.match(key):
        raise HTTPException(status_code=422, detail="Invalid content key")
    clean = nh3.clean(payload.value, tags=CONTENT_ALLOWED_TAGS, attributes=CONTENT_ALLOWED_ATTRS,
                      link_rel="noopener noreferrer", url_schemes={"http", "https", "mailto", "tel"})
    await db.content_overrides.update_one(
        {"key": key},
        {"$set": {"key": key, "value": clean, "updated_at": now_iso(), "updated_by": user.email}},
        upsert=True,
    )
    return {"key": key, "value": clean}


@api_router.delete("/content/{key}")
async def delete_content(key: str, user: UserOut = Depends(require_admin)):
    await db.content_overrides.delete_one({"key": key})
    return {"ok": True}


# ---- Image uploads (Vercel Blob, public store) ----
IMAGE_TYPES = {"image/png": "png", "image/jpeg": "jpg", "image/webp": "webp", "image/gif": "gif", "image/svg+xml": "svg"}
MAX_IMAGE_BYTES = 5 * 1024 * 1024


@api_router.post("/uploads/image", status_code=201)
async def upload_image(file: UploadFile = File(...), user: UserOut = Depends(require_admin)):
    ext = IMAGE_TYPES.get(file.content_type or "")
    if not ext:
        raise HTTPException(status_code=415, detail="Only PNG, JPG, WEBP, GIF or SVG images are allowed")
    data = await file.read()
    if len(data) > MAX_IMAGE_BYTES:
        raise HTTPException(status_code=413, detail="Image must be under 5 MB")
    file_id = str(uuid.uuid4())
    try:
        from vercel import blob
        uploaded = await blob.put_blob(
            f"uploads/{file_id}.{ext}", data, access="public",
            content_type=file.content_type, add_random_suffix=True,
        )
    except Exception as e:
        logger.error(f"Blob upload failed: {type(e).__name__}: {e}")
        raise HTTPException(status_code=502, detail="Image storage is unavailable right now")
    await db.files.insert_one({
        "id": file_id, "blob_url": uploaded.url, "blob_pathname": uploaded.pathname,
        "original_filename": file.filename, "content_type": file.content_type, "size": len(data),
        "uploaded_by": user.email, "is_deleted": False, "created_at": now_iso(),
    })
    return {"id": file_id, "url": uploaded.url}


@api_router.get("/files/{file_id}")
async def serve_file(file_id: str):
    # Older uploads (/api/files/<id> URLs saved in content) redirect to the blob copy when one exists.
    rec = await db.files.find_one({"id": file_id, "is_deleted": False}, {"_id": 0})
    if not rec or not rec.get("blob_url"):
        raise HTTPException(status_code=404, detail="File not found")
    return Response(status_code=302, headers={"Location": rec["blob_url"], "Cache-Control": "public, max-age=86400"})


# Include the router in the main app
# ---- "Call me" landing page (/consult.html) ----
class CallbackCreate(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    call_phone: Optional[str] = Field(default=None, max_length=32)
    call_date: Optional[str] = Field(default=None, max_length=10)   # YYYY-MM-DD
    call_time: Optional[str] = Field(default=None, max_length=5)    # HH:MM (IST)
    whatsapp_phone: Optional[str] = Field(default=None, max_length=32)
    email: Optional[EmailStr] = None
    industry: Optional[str] = Field(default=None, max_length=60)
    website: Optional[str] = ""  # honeypot


def normalize_phone(raw: Optional[str]) -> Optional[str]:
    """Return E.164 (+<digits>) or None. Bare 10-digit Indian mobiles get +91."""
    if not raw or not raw.strip():
        return None
    digits = re.sub(r"\D", "", raw)
    if raw.strip().startswith("+"):
        pass
    elif len(digits) == 10 and digits[0] in "6789":
        digits = "91" + digits
    elif len(digits) == 12 and digits.startswith("91"):
        pass
    else:
        raise HTTPException(status_code=422, detail="Please enter a valid phone number (10-digit mobile or with country code).")
    if not 10 <= len(digits) <= 15:
        raise HTTPException(status_code=422, detail="Please enter a valid phone number.")
    return "+" + digits


async def send_email_generic(to: str, subject: str, html_body: str, reply_to: Optional[str] = None):
    """Send via SMTP. Raises if SMTP is not configured."""
    if not os.environ.get("SMTP_HOST"):
        raise RuntimeError("SMTP_HOST is not configured")
    smtp_user = os.environ["SMTP_USER"]
    msg = EmailMessage()
    msg["Subject"] = subject
    msg["From"] = f'{os.environ["EMAIL_FROM_NAME"]} <{smtp_user}>'
    msg["To"] = to
    if reply_to:
        msg["Reply-To"] = reply_to
    msg.set_content("Please view this email in an HTML-capable client.")
    msg.add_alternative(html_body, subtype="html")
    await aiosmtplib.send(msg, **smtp_settings())


# DRAFT COPY — the formal email matter is still to be decided. Edit this one function to finalise it.
def consult_confirmation_html(name: str) -> str:
    n = html.escape(name)
    return f"""
<div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.6;color:#111;max-width:560px;">
  <p>Dear {n},</p>
  <p>Thank you for your interest in Vertical Infinity. We have received your request for a 60-minute consultation.</p>
  <p>A member of our team will be in touch shortly to confirm a convenient time. In the meantime, you may reply to this email with any context you would like us to review beforehand.</p>
  <p>Warm regards,<br>Team Vertical Infinity<br>
  <a href="mailto:callme@verticalinfinity.in">callme@verticalinfinity.in</a> &middot; +91 86919 48779<br>
  <a href="https://verticalinfinity.in">verticalinfinity.in</a></p>
</div>
"""


async def send_whatsapp_hi(name: str, e164: str) -> str:
    """Send 'Hi! <name>' via Twilio WhatsApp. Returns a status string; never raises."""
    sid, token, sender = os.environ.get("TWILIO_ACCOUNT_SID"), os.environ.get("TWILIO_AUTH_TOKEN"), os.environ.get("TWILIO_WHATSAPP_FROM")
    if not (sid and token and sender):
        return "not_configured"
    try:
        async with httpx.AsyncClient(timeout=15) as http:
            resp = await http.post(
                f"https://api.twilio.com/2010-04-01/Accounts/{sid}/Messages.json",
                auth=(sid, token),
                data={"From": f"whatsapp:{sender}", "To": f"whatsapp:{e164}", "Body": f"Hi! {name}"},
            )
        resp.raise_for_status()
        return "sent"
    except Exception as e:
        logger.error(f"WhatsApp send failed: {e}")
        return "failed"


def callback_alert_html(doc: dict) -> str:
    rows = "".join(
        f'<tr><td style="color:#888;padding:4px 12px 4px 0;">{html.escape(k)}</td><td>{html.escape(str(v))}</td></tr>'
        for k, v in [
            ("Name", doc["name"]),
            ("Call me", doc.get("call_phone") or "—"),
            ("Preferred slot (IST)", f'{doc.get("call_date") or "—"} {doc.get("call_time") or ""}'.strip()),
            ("WhatsApp", doc.get("whatsapp_phone") or "—"),
            ("WhatsApp 'Hi!'", doc.get("whatsapp_status") or "—"),
            ("Email", doc.get("email") or "—"),
            ("Industry", doc.get("industry") or "—"),
            ("Confirmation email", doc.get("email_status") or "—"),
        ]
    )
    return f'<div style="font-family:Arial,sans-serif;font-size:14px;"><p><strong>New 60-minute consultation request</strong></p><table>{rows}</table></div>'


# ---- Google Contacts sync (People API) ----
# Needs GOOGLE_CONTACTS_CLIENT_ID / _CLIENT_SECRET / _REFRESH_TOKEN (OAuth, scope .../auth/contacts).
_google_group_cache: dict = {}


def google_contacts_configured() -> bool:
    return all(os.environ.get(k) for k in ("GOOGLE_CONTACTS_CLIENT_ID", "GOOGLE_CONTACTS_CLIENT_SECRET", "GOOGLE_CONTACTS_REFRESH_TOKEN"))


def customer_label(industry: Optional[str]) -> str:
    return f"Customer list {industry.strip()}" if industry and industry.strip() else "Customer list"


async def sync_callback_to_google(doc: dict) -> dict:
    """Create the contact under the label 'Customer list <industry>'. Returns fields to store on the doc; never raises."""
    if not google_contacts_configured():
        return {"google_contact_status": "not_configured"}
    try:
        async with httpx.AsyncClient(timeout=15) as http:
            tok = await http.post("https://oauth2.googleapis.com/token", data={
                "client_id": os.environ["GOOGLE_CONTACTS_CLIENT_ID"],
                "client_secret": os.environ["GOOGLE_CONTACTS_CLIENT_SECRET"],
                "refresh_token": os.environ["GOOGLE_CONTACTS_REFRESH_TOKEN"],
                "grant_type": "refresh_token",
            })
            tok.raise_for_status()
            headers = {"Authorization": f"Bearer {tok.json()['access_token']}"}

            label = customer_label(doc.get("industry"))
            group = _google_group_cache.get(label)
            if not group:
                lst = await http.get("https://people.googleapis.com/v1/contactGroups", params={"pageSize": 200}, headers=headers)
                lst.raise_for_status()
                for g in lst.json().get("contactGroups", []):
                    if g.get("groupType") == "USER_CONTACT_GROUP" and g.get("name") == label:
                        group = g["resourceName"]
                        break
                if not group:
                    made = await http.post("https://people.googleapis.com/v1/contactGroups", json={"contactGroup": {"name": label}}, headers=headers)
                    made.raise_for_status()
                    group = made.json()["resourceName"]
                _google_group_cache[label] = group

            phones = []
            if doc.get("call_phone"):
                phones.append({"value": doc["call_phone"], "type": "mobile"})
            if doc.get("whatsapp_phone") and doc.get("whatsapp_phone") != doc.get("call_phone"):
                phones.append({"value": doc["whatsapp_phone"], "type": "mobile"})
            note = "Consultation request via /consult.html"
            if doc.get("industry"):
                note += f" - {doc['industry']}"
            if doc.get("call_date"):
                note += f" - call requested {doc['call_date']} {doc.get('call_time') or ''} IST"
            person = {
                "names": [{"givenName": doc["name"]}],
                "memberships": [{"contactGroupMembership": {"contactGroupResourceName": group}}],
                "biographies": [{"value": note.strip()}],
            }
            if phones:
                person["phoneNumbers"] = phones
            if doc.get("email"):
                person["emailAddresses"] = [{"value": doc["email"]}]
            res = await http.post("https://people.googleapis.com/v1/people:createContact", json=person, headers=headers)
            res.raise_for_status()
            return {"google_contact_status": "synced", "google_contact_id": res.json().get("resourceName"), "google_contact_label": label}
    except Exception as e:
        logger.error(f"Google Contacts sync failed for {doc.get('id')}: {e}")
        return {"google_contact_status": "failed"}


@api_router.post("/admin/callbacks/sync-contacts")
async def sync_callbacks_to_contacts(user: UserOut = Depends(require_admin)):
    """Backfill: push every callback not yet synced into Google Contacts."""
    await ensure_startup()
    if not google_contacts_configured():
        raise HTTPException(status_code=400, detail="Google Contacts credentials are not configured.")
    done = failed = 0
    async for d in db.callbacks.find({"google_contact_status": {"$ne": "synced"}}, {"_id": 0}):
        upd = await sync_callback_to_google(d)
        await db.callbacks.update_one({"id": d["id"]}, {"$set": upd})
        if upd["google_contact_status"] == "synced":
            done += 1
        else:
            failed += 1
    return {"synced": done, "failed": failed}


# ---- Excel export of consult-page leads ----
EXPORT_COLUMNS = [
    ("Submitted (IST)", "created_at", 22), ("Name", "name", 24), ("Call number", "call_phone", 16),
    ("Call date", "call_date", 12), ("Call time (IST)", "call_time", 14), ("WhatsApp number", "whatsapp_phone", 18),
    ("Email", "email", 30), ("Industry", "industry", 30), ("Google Contacts label", "label", 34),
    ("WhatsApp Hi sent", "whatsapp_status", 16), ("Confirmation email sent", "email_status", 20),
    ("Google Contacts sync", "google_contact_status", 20), ("Follow-up status", "follow_up", 16),
]


def _ist_text(iso: Optional[str]) -> str:
    try:
        dt = datetime.fromisoformat(iso.replace("Z", "+00:00"))
        return dt.astimezone(timezone(timedelta(hours=5, minutes=30))).strftime("%Y-%m-%d %H:%M")
    except Exception:
        return iso or ""


def build_callbacks_xlsx(rows: list) -> bytes:
    from io import BytesIO
    from openpyxl import Workbook
    from openpyxl.styles import Font, PatternFill, Alignment
    wb = Workbook()
    ws = wb.active
    ws.title = "Requests"
    ws.append([c[0] for c in EXPORT_COLUMNS])
    for r in rows:
        r = dict(r)
        r["created_at"] = _ist_text(r.get("created_at"))
        r["label"] = customer_label(r.get("industry"))
        ws.append([("" if r.get(k) is None else str(r.get(k))) for _, k, _ in EXPORT_COLUMNS])
    for i, (_, _, w) in enumerate(EXPORT_COLUMNS, start=1):
        ws.column_dimensions[ws.cell(row=1, column=i).column_letter].width = w
    for cell in ws[1]:
        cell.font = Font(bold=True, color="FFFFFF", name="Arial")
        cell.fill = PatternFill("solid", fgColor="CE1F2E")
        cell.alignment = Alignment(vertical="center", wrap_text=True)
    ws.row_dimensions[1].height = 30
    ws.freeze_panes = "A2"
    ws.auto_filter.ref = ws.dimensions
    buf = BytesIO()
    wb.save(buf)
    return buf.getvalue()


@api_router.get("/admin/callbacks")
async def list_callbacks(user: UserOut = Depends(require_admin)):
    await ensure_startup()
    return [d async for d in db.callbacks.find({}, {"_id": 0}).sort("created_at", -1).limit(500)]


@api_router.get("/admin/callbacks/export.xlsx")
async def export_callbacks_xlsx(user: UserOut = Depends(require_admin)):
    """Download every consult-page request as an Excel file (admin only)."""
    await ensure_startup()
    rows = [d async for d in db.callbacks.find({}, {"_id": 0}).sort("created_at", -1)]
    data = await asyncio.to_thread(build_callbacks_xlsx, rows)
    stamp = datetime.now(timezone.utc).strftime("%Y%m%d")
    return Response(
        content=data,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": f'attachment; filename="consultation-requests-{stamp}.xlsx"'},
    )


@api_router.post("/callback")
async def create_callback(payload: CallbackCreate, request: Request):
    await ensure_startup()
    if payload.website:  # honeypot
        return {"ok": True}
    call_phone = normalize_phone(payload.call_phone)
    wa_phone = normalize_phone(payload.whatsapp_phone)
    email = str(payload.email) if payload.email else None
    if not (call_phone or wa_phone or email):
        raise HTTPException(status_code=422, detail="Choose at least one way for us to reach you.")
    if call_phone and not (payload.call_date and payload.call_time):
        raise HTTPException(status_code=422, detail="Please pick a date and time for the call.")

    ip = client_ip(request)
    window_start = datetime.now(timezone.utc) - timedelta(seconds=CONTACT_RATE_WINDOW_SEC)
    if await db.contact_rate.count_documents({"ip": ip, "created_at": {"$gte": window_start}}) >= CONTACT_RATE_LIMIT:
        raise HTTPException(status_code=429, detail="Too many requests. Please try again in a few minutes.")
    await db.contact_rate.insert_one({"ip": ip, "created_at": datetime.now(timezone.utc)})

    doc = {
        "id": str(uuid.uuid4()),
        "name": payload.name.strip(),
        "call_phone": call_phone,
        "call_date": payload.call_date if call_phone else None,
        "call_time": payload.call_time if call_phone else None,
        "whatsapp_phone": wa_phone,
        "email": email,
        "industry": (payload.industry or "").strip() or None,
        "whatsapp_status": None,
        "email_status": None,
        "follow_up": "pending",  # placeholder: follow-up flow to be designed
        "source": "consult-landing",
        "created_at": now_iso(),
    }
    if wa_phone:
        doc["whatsapp_status"] = await send_whatsapp_hi(doc["name"], wa_phone)
    if email:
        try:
            await asyncio.wait_for(
                send_email_generic(email, "Your consultation request — Vertical Infinity", consult_confirmation_html(doc["name"]), reply_to="callme@verticalinfinity.in"),
                timeout=15,
            )
            doc["email_status"] = "sent"
        except Exception as e:
            logger.error(f"Consult confirmation email failed: {e}")
            doc["email_status"] = "failed"
    await db.callbacks.insert_one(dict(doc))
    try:
        upd = await asyncio.wait_for(sync_callback_to_google(doc), timeout=15)
    except Exception as e:
        logger.error(f"Google Contacts sync timed out: {e}")
        upd = {"google_contact_status": "failed"}
    await db.callbacks.update_one({"id": doc["id"]}, {"$set": upd})
    try:
        alert_to = os.environ.get("LEAD_ALERT_EMAIL")
        if alert_to:
            await asyncio.wait_for(send_email_generic(alert_to, f'New consultation request — {doc["name"]}', callback_alert_html(doc)), timeout=15)
    except Exception as e:
        logger.error(f"Callback team alert failed: {e}")
    return {"ok": True, "id": doc["id"]}


# ---- Blog (admin-managed; every field optional; optional scheduled publishing) ----
BLOG_LIST_FIELDS = {"labels", "issue_points", "lessons", "tags"}
BLOG_LIST_ITEM_MAX = 1200

# Story sections are written in a rich-text editor and stored as sanitised HTML. Older posts hold plain text,
# which is kept as is and shown as paragraphs.
BLOG_RICH_FIELDS = {"client_intro", "issue", "solution", "results", "tradeoffs"}
BLOG_RICH_MAX = 30000
BLOG_HTML_TAGS = {"p", "br", "strong", "b", "em", "i", "u", "s", "a", "ul", "ol", "li", "h2", "h3", "h4", "blockquote", "code", "pre", "hr", "span", "sub", "sup"}

# Inline styling the editor can apply. Only these CSS properties survive, each with a strict value shape.
BLOG_STYLE_TAGS = ("p", "span", "h2", "h3", "h4", "li", "blockquote", "a")
_BLOG_COLOR = r"(?:#[0-9a-fA-F]{3,8}|rgba?\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}\s*(?:,\s*(?:0|1|0?\.\d+)\s*)?\)|[a-zA-Z]{3,20})"
BLOG_STYLE_RULES = {
    "color": re.compile(rf"^{_BLOG_COLOR}$"),
    "background-color": re.compile(rf"^{_BLOG_COLOR}$"),
    "font-size": re.compile(r"^\d{1,3}(?:\.\d{1,2})?(?:px|em|rem|%)$"),
    "font-family": re.compile(r"^[A-Za-z0-9 ,'\"-]{1,80}$"),
    "text-align": re.compile(r"^(?:left|center|right|justify)$"),
    "line-height": re.compile(r"^\d(?:\.\d{1,2})?$"),
    "letter-spacing": re.compile(r"^(?:normal|-?\d(?:\.\d{1,2})?(?:px|em))$"),
    "text-transform": re.compile(r"^(?:none|uppercase|lowercase|capitalize)$"),
    "font-weight": re.compile(r"^(?:[1-9]00|normal|bold)$"),
}
BLOG_INDENT_CLASSES = {f"ql-indent-{n}" for n in range(1, 9)}


def _blog_attr_filter(tag, attr, value):
    """Keep only whitelisted CSS declarations in a style attribute; everything else passes through."""
    if attr != "style":
        return value
    kept = []
    for decl in value.split(";"):
        if ":" not in decl:
            continue
        prop, val = decl.split(":", 1)
        prop, val = prop.strip().lower(), val.strip()
        rule = BLOG_STYLE_RULES.get(prop)
        if rule and rule.match(val) and not re.search(r"url|expression|javascript|import|@", val, re.I):
            kept.append(f"{prop}: {val}")
    return "; ".join(kept) + ";" if kept else None


def _blog_fix_quill_lists(h: str) -> str:
    """Quill 2 writes every list as <ol><li data-list="bullet|ordered">. Turn those into real <ul>/<ol> lists,
    keeping the indent level as a class."""
    h = re.sub(r'<span class="ql-ui"[^>]*></span>', "", h)

    def fix(m):
        items = re.findall(r"<li([^>]*)>(.*?)</li>", m.group(0), re.S)
        if not items:
            return m.group(0)
        out, kind, buf = [], None, []
        for attrs, body in items:
            k = "ul" if 'data-list="bullet"' in attrs else "ol"
            if k != kind and buf:
                out.append(f"<{kind}>{''.join(buf)}</{kind}>")
                buf = []
            kind = k
            ind = re.search(r"ql-indent-[1-8]", attrs)
            buf.append(f'<li class="{ind.group(0)}">{body}</li>' if ind else f"<li>{body}</li>")
        if buf:
            out.append(f"<{kind}>{''.join(buf)}</{kind}>")
        return "".join(out)
    return re.sub(r"<ol>.*?</ol>", fix, h, flags=re.S)


def _blog_plain_spaces(h: str) -> str:
    """Turn non-breaking spaces into normal ones. They stop lines wrapping at spaces, so the
    overflow-wrap:anywhere rule then splits words mid-word."""
    return h.replace("&nbsp;", " ").replace("&#160;", " ").replace("\u00a0", " ")


def blog_clean_html(value) -> str:
    """Sanitise rich text from the editor. Plain text (older posts) is returned unchanged."""
    v = value.strip() if isinstance(value, str) else ""
    if not v:
        return ""
    if not re.search(r"<[a-zA-Z/]", v):
        return v
    v = _blog_fix_quill_lists(v)
    v = _blog_plain_spaces(v)
    out = nh3.clean(
        v,
        tags=BLOG_HTML_TAGS,
        attributes={**{t: {"style"} for t in BLOG_STYLE_TAGS}, "a": {"href", "title", "style"}},
        attribute_filter=_blog_attr_filter,
        allowed_classes={t: BLOG_INDENT_CLASSES for t in ("p", "li", "h2", "h3", "h4", "blockquote")},
        url_schemes={"http", "https", "mailto", "tel"},
        link_rel="noopener noreferrer",
        strip_comments=True,
    )
    out = _blog_plain_spaces(out)  # nh3 writes U+00A0 back out as &nbsp;
    out = re.sub(r"<(p|h2|h3|h4|li|blockquote)(?:\s[^>]*)?>(?:\s|<br\s*/?>|&nbsp;)*</\1>", "", out)  # drop empty blocks
    if not re.sub(r"<[^>]*>|&nbsp;|\s", "", out):
        return ""
    return out.strip()


def _blog_text(max_len: int):
    return Field(default="", max_length=max_len)


def _blog_list(max_items: int):
    return Field(default_factory=list, max_length=max_items)


class BlogPostIn(BaseModel):
    """Every field is optional. Empty fields are simply not shown on the public page."""
    model_config = ConfigDict(extra="ignore")

    # Publishing
    slug: str = _blog_text(120)
    status: str = "draft"  # draft | published
    publish_at: Optional[str] = None  # future ISO time = scheduled; empty = live as soon as published
    noindex: bool = False
    # Header
    title: str = _blog_text(200)
    highlight: str = _blog_text(200)  # part of the title shown in the accent colour
    subtitle: str = _blog_text(400)
    labels: List[str] = _blog_list(8)
    industry: str = _blog_text(160)
    industry_note: str = _blog_text(400)
    year: str = _blog_text(20)
    # Image
    cover_image: str = _blog_text(1000)
    cover_alt: str = _blog_text(300)
    cover_caption: str = _blog_text(300)
    # Body (paragraphs are separated by a blank line)
    client_intro: str = _blog_text(BLOG_RICH_MAX)
    issue: str = _blog_text(BLOG_RICH_MAX)
    issue_points: List[str] = _blog_list(20)
    issue_note: str = _blog_text(1000)
    solution: str = _blog_text(BLOG_RICH_MAX)
    results: str = _blog_text(BLOG_RICH_MAX)
    tradeoffs: str = _blog_text(BLOG_RICH_MAX)
    lessons: List[str] = _blog_list(20)
    testimonial_quote: str = _blog_text(1500)
    testimonial_by: str = _blog_text(300)
    disclosure: str = _blog_text(1000)
    tags: List[str] = _blog_list(20)
    cta_heading: str = _blog_text(200)
    cta_sub: str = _blog_text(600)
    # SEO
    meta_title: str = _blog_text(200)
    meta_description: str = _blog_text(400)

    @field_validator("*", mode="before")
    @classmethod
    def _normalise(cls, v, info):
        name = info.field_name
        if name in BLOG_LIST_FIELDS:
            out = []
            for item in (v if isinstance(v, list) else []):
                t = str(item).strip()
                if not t:
                    continue
                if len(t) > BLOG_LIST_ITEM_MAX:
                    raise ValueError(f"each item must be under {BLOG_LIST_ITEM_MAX} characters")
                out.append(t)
            return out
        if name == "noindex":
            return bool(v)
        if name in BLOG_RICH_FIELDS:
            return blog_clean_html(v)
        if name == "publish_at":
            return (v.strip() if isinstance(v, str) else v) or None
        if v is None:
            return ""
        return v.strip() if isinstance(v, str) else v

    @field_validator("status")
    @classmethod
    def _status_ok(cls, v):
        v = v or "draft"
        if v not in ("draft", "published"):
            raise ValueError("status must be draft or published")
        return v

    @field_validator("publish_at")
    @classmethod
    def _publish_at_ok(cls, v):
        if not v:
            return None
        try:
            dt = datetime.fromisoformat(v.replace("Z", "+00:00"))
        except ValueError:
            raise ValueError("publish_at must be an ISO date-time")
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return dt.astimezone(timezone.utc).isoformat()

    @field_validator("cover_image")
    @classmethod
    def _cover_ok(cls, v):
        if v and not (re.match(r"^https?://", v, re.I) or (v.startswith("/") and not v.startswith("//"))):
            raise ValueError("image must be an http(s) URL or a site path starting with /")
        return v


def blog_slugify(text: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", (text or "").lower()).strip("-")[:80].strip("-")


async def unique_blog_slug(base: str, exclude_id: Optional[str] = None) -> str:
    slug, n = base, 2
    while True:
        query = {"slug": slug}
        if exclude_id:
            query["id"] = {"$ne": exclude_id}
        if not await db.blog_posts.find_one(query, {"_id": 1}):
            return slug
        slug = f"{base}-{n}"
        n += 1


def blog_state(doc: dict, now: Optional[datetime] = None) -> str:
    """draft | scheduled | live. Scheduling is evaluated on every read, so no cron job is needed."""
    if doc.get("status") != "published":
        return "draft"
    publish_at = doc.get("publish_at")
    if publish_at:
        try:
            when = datetime.fromisoformat(publish_at)
        except ValueError:
            return "live"
        if when > (now or datetime.now(timezone.utc)):
            return "scheduled"
    return "live"


def blog_out(doc: dict) -> dict:
    out = {k: v for k, v in doc.items() if k not in ("_id", "updated_by")}
    for f in BLOG_RICH_FIELDS:
        if isinstance(out.get(f), str):
            out[f] = _blog_plain_spaces(out[f])  # covers posts saved before the sanitiser did this
    out["state"] = blog_state(doc)
    out["seo"] = blog_effective_seo(doc)
    return out


async def _is_admin_request(request: Request) -> bool:
    try:
        user = await get_current_user(request)
    except HTTPException:
        return False
    return user.role == "admin" and user.email.lower() == ADMIN_GOOGLE_EMAIL


@api_router.get("/admin/blog")
async def admin_list_blog(user: UserOut = Depends(require_admin)):
    rows = await db.blog_posts.find({}, {**BLOG_CARD_COLS, "id": 1}).sort("updated_at", -1).to_list(500)
    return [
        {
            "id": r["id"], "slug": r["slug"], "title": r.get("title", ""), "status": r.get("status"),
            "publish_at": r.get("publish_at"), "updated_at": r.get("updated_at"), "created_at": r.get("created_at"),
            "noindex": bool(r.get("noindex")), "tags": blog_effective_seo(r)["tags"], "state": blog_state(r),
        }
        for r in rows
    ]


@api_router.get("/admin/blog/{post_id}")
async def admin_get_blog(post_id: str, user: UserOut = Depends(require_admin)):
    doc = await db.blog_posts.find_one({"id": post_id}, {"_id": 0})
    if not doc:
        raise HTTPException(status_code=404, detail="Post not found")
    return blog_out(doc)


@api_router.post("/admin/blog", status_code=201)
async def admin_create_blog(payload: BlogPostIn, user: UserOut = Depends(require_admin)):
    post_id = str(uuid.uuid4())
    data = payload.model_dump()
    data["tags"] = blog_clean_tags(data["tags"]) or blog_auto_tags(data)  # generated on submit when none are given
    data["slug"] = await unique_blog_slug(blog_slugify(data["slug"] or data["title"]) or f"post-{post_id[:8]}")
    now = now_iso()
    doc = {"id": post_id, **data, "created_at": now, "updated_at": now, "updated_by": user.email}
    await db.blog_posts.insert_one(dict(doc))
    return blog_out(doc)


@api_router.put("/admin/blog/{post_id}")
async def admin_update_blog(post_id: str, payload: BlogPostIn, user: UserOut = Depends(require_admin)):
    existing = await db.blog_posts.find_one({"id": post_id}, {"_id": 0})
    if not existing:
        raise HTTPException(status_code=404, detail="Post not found")
    data = payload.model_dump()
    data["tags"] = blog_clean_tags(data["tags"]) or blog_auto_tags(data)  # generated on submit when none are given
    data["slug"] = await unique_blog_slug(
        blog_slugify(data["slug"] or data["title"]) or existing["slug"], exclude_id=post_id)
    data["updated_at"] = now_iso()
    data["updated_by"] = user.email
    await db.blog_posts.update_one({"id": post_id}, {"$set": data})
    return blog_out({**existing, **data})


@api_router.delete("/admin/blog/{post_id}")
async def admin_delete_blog(post_id: str, user: UserOut = Depends(require_admin)):
    res = await db.blog_posts.delete_one({"id": post_id})
    if not res.deleted_count:
        raise HTTPException(status_code=404, detail="Post not found")
    return {"ok": True}


# ---- Blog SEO helpers: automatic meta title, meta description and #tags ----
BLOG_ORIGIN = "https://verticalinfinity.in"
BLOG_STOPWORDS = frozenset(
    "a about above after again all also an and any are as at be because been before being between both but by can could did do "
    "does doing down during each few for from further had has have having he her here hers him his how i if in into is it its just "
    "like me more most my no nor not now of off on once only or other our out over own same she should so some such than that the "
    "their them then there these they this those through to too under until up very was we were what when where which while who why "
    "will with would you your every one two three four five six per via using used use made make takes took take many much".split()
)
BLOG_DESC_MAX = 155
BLOG_TITLE_MAX = 60


def _bl_clean(text) -> str:
    """Collapse whitespace and drop [bracketed placeholder] text."""
    text = html.unescape(re.sub(r"<[^>]+>", " ", text or ""))  # rich-text fields hold HTML
    text = re.sub(r"\[[^\]]*\]", " ", text)
    text = re.sub(r"\s+", " ", text).strip()
    return re.sub(r"\s+([.,;:!?])", r"\1", text)  # no gap left before punctuation where a tag was removed


def _bl_trim(text: str, limit: int) -> str:
    text = text.strip()
    if len(text) <= limit:
        return text
    return text[:limit].rsplit(" ", 1)[0].rstrip(",;:-– ")


def blog_clean_tag(tag) -> str:
    tag = re.sub(r"^#+", "", str(tag or "").strip().lower())
    return re.sub(r"[^a-z0-9]+", "-", tag).strip("-")[:40].strip("-")


def blog_clean_tags(tags) -> List[str]:
    out: List[str] = []
    for t in tags or []:
        t = blog_clean_tag(t)
        if t and t not in out:
            out.append(t)
    return out


def blog_auto_meta_title(d: dict) -> str:
    title = _bl_clean(d.get("title"))
    if not title:
        return ""
    suffix = " | Vertical Infinity"
    return title + suffix if len(title) + len(suffix) <= BLOG_TITLE_MAX else _bl_trim(title, BLOG_TITLE_MAX)


def blog_auto_meta_description(d: dict) -> str:
    sentences: List[str] = []
    sub = _bl_clean(d.get("subtitle"))
    if sub:
        sentences.append(sub if sub[-1] in ".!?" else sub + ".")
    for key in ("issue", "solution", "results", "client_intro", "tradeoffs"):
        for sent in re.split(r"(?<=[.!?])\s+", _bl_clean(d.get(key))):
            if sent:
                sentences.append(sent)
        if len(sentences) >= 6:
            break
    desc = ""
    for sent in sentences:
        nxt = f"{desc} {sent}".strip()
        if len(nxt) > BLOG_DESC_MAX:
            break
        desc = nxt
    if not desc and sentences:
        desc = _bl_trim(sentences[0], BLOG_DESC_MAX - 1).rstrip(".") + "…"
    return desc


def blog_auto_tags(d: dict, limit: int = 10) -> List[str]:
    """Existing tags first, then labels, industry and the most frequent meaningful words."""
    tags = blog_clean_tags(d.get("tags"))

    def add(raw):
        t = blog_clean_tag(raw)
        if t and t not in tags and t not in BLOG_STOPWORDS and len(tags) < limit:
            tags.append(t)

    for label in d.get("labels") or []:
        add(label)
    industry = d.get("industry") or ""
    add(re.sub(r"\(.*?\)", "", industry))
    for inner in re.findall(r"\((.*?)\)", industry):
        add(inner)
    add(d.get("year"))

    counts: dict = {}
    order: dict = {}

    def feed(text, weight):
        lowered = _bl_clean(text).lower()
        for compound in re.findall(r"\b[a-z]{3,}-[a-z]{3,}\b", lowered):  # hyphenated terms such as event-driven
            counts[compound] = counts.get(compound, 0) + weight
            order.setdefault(compound, len(order))
        for w in re.findall(r"[a-z][a-z0-9+#]{3,}", lowered):
            if w in BLOG_STOPWORDS:
                continue
            counts[w] = counts.get(w, 0) + weight
            order.setdefault(w, len(order))

    feed(d.get("title"), 3)
    feed(d.get("subtitle"), 2)
    for key in ("client_intro", "issue", "solution", "results", "tradeoffs"):
        feed(d.get(key), 1)
    for item in (d.get("issue_points") or []) + (d.get("lessons") or []):
        feed(item, 1)
    ranked = sorted((w for w, c in counts.items() if c >= 2), key=lambda w: (-counts[w], order[w]))
    # Skip a single word when a chosen phrase already contains it (event-driven makes event and driven redundant).
    phrase_parts = {part for w in ranked if "-" in w for part in w.split("-")}
    for w in ranked:
        if "-" not in w and w in phrase_parts:
            continue
        add(w)
    return tags


def blog_effective_seo(d: dict) -> dict:
    """What the public page actually uses: the author's value if set, otherwise an automatic one."""
    own_tags = blog_clean_tags(d.get("tags"))
    title = _bl_clean(d.get("meta_title"))
    desc = _bl_clean(d.get("meta_description"))
    return {
        "meta_title": title or blog_auto_meta_title(d),
        "meta_description": desc or blog_auto_meta_description(d),
        "tags": own_tags or blog_auto_tags(d),
        "auto": {"meta_title": not title, "meta_description": not desc, "tags": not own_tags},
    }


def _bl_dt(value: Optional[str]) -> datetime:
    try:
        dt = datetime.fromisoformat(value or "")
        return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)
    except ValueError:
        return datetime.fromtimestamp(0, tz=timezone.utc)


BLOG_CARD_COLS = {
    "_id": 0, "slug": 1, "title": 1, "highlight": 1, "subtitle": 1, "labels": 1, "industry": 1, "year": 1,
    "cover_image": 1, "cover_alt": 1, "tags": 1, "noindex": 1, "status": 1, "publish_at": 1, "created_at": 1,
    "updated_at": 1, "meta_title": 1, "meta_description": 1, "client_intro": 1, "issue": 1, "solution": 1,
    "results": 1, "tradeoffs": 1, "issue_points": 1, "lessons": 1,
}


async def _live_blog_cards() -> List[dict]:
    rows = await db.blog_posts.find({"status": "published"}, BLOG_CARD_COLS).to_list(500)
    now = datetime.now(timezone.utc)
    cards = []
    for r in rows:
        if blog_state(r, now) != "live":
            continue
        seo = blog_effective_seo(r)
        cards.append({
            "slug": r["slug"], "title": r.get("title", ""), "highlight": r.get("highlight", ""),
            "subtitle": r.get("subtitle", ""), "labels": r.get("labels", []), "industry": r.get("industry", ""),
            "year": r.get("year", ""), "cover_image": r.get("cover_image", ""), "cover_alt": r.get("cover_alt", ""),
            "tags": seo["tags"], "description": seo["meta_description"], "noindex": bool(r.get("noindex")),
            "published_at": r.get("publish_at") or r.get("created_at"), "updated_at": r.get("updated_at"),
        })
    cards.sort(key=lambda c: _bl_dt(c["published_at"]), reverse=True)
    return cards


@api_router.post("/admin/blog/suggest-seo")
async def admin_suggest_blog_seo(payload: BlogPostIn, user: UserOut = Depends(require_admin)):
    """Automatic meta title, description and #tags for the post being edited (nothing is saved)."""
    data = payload.model_dump()
    return {
        "meta_title": blog_auto_meta_title(data),
        "meta_description": blog_auto_meta_description(data),
        "tags": blog_auto_tags(data),
    }


@api_router.get("/blog")
async def list_blog_posts(response: Response, tag: str = ""):
    """Public index: live posts, newest first, plus tag counts. Drafts and scheduled posts never appear."""
    response.headers["Cache-Control"] = "no-store"
    cards = await _live_blog_cards()
    counts: dict = {}
    for c in cards:
        for t in c["tags"]:
            counts[t] = counts.get(t, 0) + 1
    tags = [{"tag": t, "count": n} for t, n in sorted(counts.items(), key=lambda kv: (-kv[1], kv[0]))]
    wanted = blog_clean_tag(tag)
    if wanted:
        cards = [c for c in cards if wanted in c["tags"]]
    return {"posts": cards, "tags": tags}


async def blog_sitemap_xml():
    """Sitemap of live, indexable posts, the /blog index and tag pages with at least two posts."""
    cards = [c for c in await _live_blog_cards() if not c["noindex"]]
    urls = []

    def add(path, when=None, prio="0.6"):
        lastmod = f"<lastmod>{_bl_dt(when).date().isoformat()}</lastmod>" if when else ""
        urls.append(f"<url><loc>{html.escape(BLOG_ORIGIN + path)}</loc>{lastmod}<priority>{prio}</priority></url>")

    if cards:
        add("/blog", max((c["updated_at"] or c["published_at"] for c in cards), key=_bl_dt), "0.7")
    counts: dict = {}
    for c in cards:
        add(f"/blog/{c['slug']}", c["updated_at"] or c["published_at"], "0.8")
        for t in c["tags"]:
            counts[t] = counts.get(t, 0) + 1
    for t, n in sorted(counts.items()):
        if n >= 2:
            add(f"/blog/tag/{t}", None, "0.4")
    body = '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' + "\n".join(urls) + "\n</urlset>\n"
    return Response(content=body, media_type="application/xml", headers={"Cache-Control": "public, s-maxage=300"})


async def blog_feed_xml():
    """RSS 2.0 feed of the latest live, indexable posts (helps feed readers, aggregators and AI crawlers find new posts)."""
    cards = [c for c in await _live_blog_cards() if not c["noindex"]][:30]
    items = []
    for c in cards:
        url = f"{BLOG_ORIGIN}/blog/{c['slug']}"
        name = c["title"] or c["slug"].replace("-", " ").capitalize()
        desc = c["description"] or c["subtitle"] or ""
        items.append(
            f'<item><title>{html.escape(name)}</title><link>{html.escape(url)}</link><guid isPermaLink="true">{html.escape(url)}</guid>'
            f"<pubDate>{_rfc822(c['published_at'])}</pubDate><description>{html.escape(desc)}</description>"
            + "".join(f"<category>{html.escape(t)}</category>" for t in c["tags"][:6]) + "</item>"
        )
    built = _rfc822(cards[0]["updated_at"] or cards[0]["published_at"]) if cards else _rfc822(datetime.now(timezone.utc).isoformat())
    body = (
        '<?xml version="1.0" encoding="UTF-8"?>\n<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom"><channel>'
        "<title>Vertical Infinity Blog</title>"
        f"<link>{BLOG_ORIGIN}/blog</link><description>{html.escape(BLOG_INDEX_DESC)}</description><language>en-in</language>"
        f"<lastBuildDate>{built}</lastBuildDate>"
        f'<atom:link href="{BLOG_ORIGIN}/blog-feed.xml" rel="self" type="application/rss+xml"/>'
        + "".join(items) + "</channel></rss>\n"
    )
    return Response(content=body, media_type="application/rss+xml", headers={"Cache-Control": "public, s-maxage=300"})


def _rfc822(v) -> str:
    return _bl_dt(v).strftime("%a, %d %b %Y %H:%M:%S +0000")


app.add_api_route("/blog-sitemap.xml", blog_sitemap_xml, methods=["GET"], include_in_schema=False)
app.add_api_route("/blog-feed.xml", blog_feed_xml, methods=["GET"], include_in_schema=False)
api_router.add_api_route("/blog-feed.xml", blog_feed_xml, methods=["GET"], include_in_schema=False)
api_router.add_api_route("/blog-sitemap.xml", blog_sitemap_xml, methods=["GET"], include_in_schema=False)


# ---- Blog pages rendered on the server.
# The site is a JavaScript app, but search engines, AI crawlers and link-preview bots read the HTML they are given.
# /blog, /blog/tag/<tag> and /blog/<slug> are answered here: the normal page shell with the right <head> (title,
# description, canonical, social tags, structured data) and a plain-HTML copy of the content. The app then takes over.
import json as _json
import time as _time

_BLOG_SHELL = {"html": "", "at": 0.0}
BLOG_INDEX_TITLE = "Blog: case studies and insights | Vertical Infinity"
BLOG_INDEX_DESC = ("Case studies and practical notes from Vertical Infinity on product development, workflow automation, "
                   "legacy modernization and AI automation.")
BLOG_ROBOTS_OK = "index, follow, max-image-preview:large, max-snippet:-1, max-video-preview:-1"
_BLOG_HEAD_STRIP = [
    r"<title>[\s\S]*?</title>",
    r'<meta\s+name="(?:description|keywords|robots)"[^>]*>',
    r'<link\s+rel="canonical"[^>]*>',
    r'<meta\s+property="og:(?:title|description|url|type|image|image:alt)"[^>]*>',
    r'<meta\s+name="twitter:(?:title|description|image|card)"[^>]*>',
]
_BLOG_HTML_RE = re.compile(r"</?(?:p|br|ul|ol|li|h[1-6]|strong|b|em|i|u|s|a|blockquote|code|pre|hr|span|sub|sup)\b", re.I)


async def _blog_shell() -> str:
    """The built index.html of the site (fetched once, kept for a few minutes)."""
    if _BLOG_SHELL["html"] and _time.time() - _BLOG_SHELL["at"] < 300:
        return _BLOG_SHELL["html"]
    try:
        async with httpx.AsyncClient(timeout=6, follow_redirects=True) as c:
            r = await c.get(f"{BLOG_ORIGIN}/index.html", headers={"User-Agent": "vi-blog-ssr"})
        if r.status_code == 200 and '<div id="root"' in r.text:
            _BLOG_SHELL.update(html=r.text, at=_time.time())
    except Exception as e:  # noqa: BLE001
        logging.getLogger(__name__).warning("blog shell fetch failed: %s", e)
    return _BLOG_SHELL["html"]


def _blog_abs(u: str) -> str:
    u = (u or "").strip()
    if not u:
        return f"{BLOG_ORIGIN}/vi-8-hero.png"
    return u if re.match(r"^https?://", u, re.I) else f"{BLOG_ORIGIN}{u if u.startswith('/') else '/' + u}"


def _blog_meta(title, description, path, robots=None, og_type="website", image=None, keywords="", published=None,
               modified=None, ld=None) -> str:
    q = lambda v: html.escape(str(v), quote=True)  # noqa: E731
    url = f"{BLOG_ORIGIN}{path}"
    t = [f"<title>{html.escape(title)}</title>"]
    t.append(f'<meta name="description" content="{q(description)}" data-ssr="1"/>')
    if keywords:
        t.append(f'<meta name="keywords" content="{q(keywords)}" data-ssr="1"/>')
    t.append(f'<link rel="canonical" href="{q(url)}" data-ssr="1"/>')
    t.append(f'<meta name="robots" content="{q(robots or BLOG_ROBOTS_OK)}" data-ssr="1"/>')
    t.append(f'<link rel="alternate" type="application/rss+xml" title="Vertical Infinity Blog" href="{BLOG_ORIGIN}/blog-feed.xml" data-ssr="1"/>')
    img = _blog_abs(image)
    for prop, val in (("og:type", og_type), ("og:title", title), ("og:description", description), ("og:url", url), ("og:image", img)):
        t.append(f'<meta property="{prop}" content="{q(val)}" data-ssr="1"/>')
    if published:
        t.append(f'<meta property="article:published_time" content="{q(published)}" data-ssr="1"/>')
    if modified:
        t.append(f'<meta property="article:modified_time" content="{q(modified)}" data-ssr="1"/>')
    for name, val in (("twitter:card", "summary_large_image"), ("twitter:title", title), ("twitter:description", description), ("twitter:image", img)):
        t.append(f'<meta name="{name}" content="{q(val)}" data-ssr="1"/>')
    for obj in ld or []:
        t.append('<script type="application/ld+json" data-ssr="1">' + _json.dumps(obj, ensure_ascii=False).replace("<", "\\u003c") + "</script>")
    return "\n".join(t)


def _blog_compose(shell: str, head_tags: str, body: str) -> str:
    """Put our <head> tags and content into the site shell (replacing the homepage's own)."""
    head_end = shell.find("</head>")
    head, rest = shell[:head_end], shell[head_end:]
    for pat in _BLOG_HEAD_STRIP:
        head = re.sub(pat, "", head)
    m = re.search(r'<div id="root"[^>]*>', rest)
    if not m:
        return head + head_tags + rest
    depth, end = 1, m.end()
    for tag in re.finditer(r"<(/?)div\b[^>]*>", rest[m.end():]):
        depth += -1 if tag.group(1) else 1
        if depth == 0:
            end = m.end() + tag.end()
            break
    return f'{head}{head_tags}\n{rest[:m.start()]}<div id="root" data-snapshot="1">{body}</div>{rest[end:]}'


def _blog_rich_out(v) -> str:
    v = (v or "").strip()
    if not v:
        return ""
    if _BLOG_HTML_RE.search(v):
        return blog_clean_html(v)
    return "".join("<p>" + html.escape(p.strip()).replace("\n", "<br>") + "</p>" for p in re.split(r"\n\s*\n", v) if p.strip())


_SNAP_STYLE = "max-width:48rem;margin:0 auto;padding:6rem 1.5rem;font-family:system-ui,sans-serif;line-height:1.7"


def _blog_post_body(doc: dict, tags: List[str], footnote: str) -> str:
    e = html.escape
    out = [f'<main><article style="{_SNAP_STYLE}">']
    out.append('<nav aria-label="Breadcrumb"><a href="/">Home</a> / <a href="/blog">Blog</a></nav>')
    out.append(f"<h1>{e((doc.get('title') or 'Article').strip())}</h1>")
    if (doc.get("subtitle") or "").strip():
        out.append(f"<p>{e(doc['subtitle'].strip())}</p>")
    if doc.get("labels"):
        out.append("<p>" + " · ".join(e(x) for x in doc["labels"]) + "</p>")
    facts = []
    if doc.get("industry") or doc.get("industry_note"):
        facts.append(f"<li><strong>Industry:</strong> {e(doc.get('industry') or '')} {e(doc.get('industry_note') or '')}</li>")
    if doc.get("year"):
        facts.append(f"<li><strong>Year:</strong> {e(doc['year'])}</li>")
    if facts:
        out.append("<ul>" + "".join(facts) + "</ul>")
    if (doc.get("cover_image") or "").strip():
        out.append(f'<img src="{e(_blog_abs(doc["cover_image"]), quote=True)}" alt="{e(doc.get("cover_alt") or "", quote=True)}" width="600" style="max-width:100%;height:auto"/>')

    def section(title, inner):
        if re.sub(r"<[^>]*>|&nbsp;|\s", "", inner):
            out.append(f"<section><h2>{title}</h2>{inner}</section>")

    section("About the client", _blog_rich_out(doc.get("client_intro")))
    issue = _blog_rich_out(doc.get("issue"))
    if doc.get("issue_points"):
        issue += "<ul>" + "".join(f"<li>{e(p)}</li>" for p in doc["issue_points"]) + "</ul>"
    if (doc.get("issue_note") or "").strip():
        issue += f"<p>{e(doc['issue_note'].strip())}</p>"
    section("The issue", issue)
    has_issue = bool(re.sub(r"<[^>]*>|&nbsp;|\s", "", issue))
    section("How we solved it" if has_issue else "Issues and how we solved them", _blog_rich_out(doc.get("solution")))
    section("Results", _blog_rich_out(doc.get("results")))
    section("Challenges and trade-offs", _blog_rich_out(doc.get("tradeoffs")))
    lessons = []
    for item in doc.get("lessons") or []:
        head_, sep, body_ = item.partition(" | ")
        lessons.append(f"<li><strong>{e(head_.strip())}</strong> {e(body_.strip())}</li>" if sep else f"<li>{e(item)}</li>")
    section("Lessons learnt", "<ul>" + "".join(lessons) + "</ul>" if lessons else "")
    if (doc.get("testimonial_quote") or "").strip():
        by = f"<footer>{e(doc['testimonial_by'].strip())}</footer>" if (doc.get("testimonial_by") or "").strip() else ""
        section("Client voice", f"<blockquote><p>{e(doc['testimonial_quote'].strip())}</p>{by}</blockquote>")
    if tags:
        out.append("<p>" + " ".join(f'<a href="/blog/tag/{e(t)}">#{e(t)}</a>' for t in tags) + "</p>")
    if footnote:
        out.append(f"<p><small>{e(footnote)}</small></p>")
    if (doc.get("cta_heading") or doc.get("cta_sub") or "").strip():
        out.append(f"<section><h2>{e((doc.get('cta_heading') or '').strip())}</h2><p>{e((doc.get('cta_sub') or '').strip())}</p>"
                   f'<p><a href="/#contact">Get in touch</a></p></section>')
    out.append("</article></main>")
    return "".join(out)


def _blog_html_response(page: str, status: int = 200, cache: str = "public, s-maxage=300, stale-while-revalidate=600", extra=None):
    return Response(content=page, status_code=status, media_type="text/html; charset=utf-8",
                    headers={"Cache-Control": cache, **(extra or {})})


async def _blog_unavailable():
    return Response("Temporarily unavailable", status_code=503, headers={"Retry-After": "30"})


async def blog_page_post(slug: str, request: Request):
    shell = await _blog_shell()
    if not shell:
        return await _blog_unavailable()
    slug = (slug or "").strip().lower()
    if request.query_params.get("preview"):
        head = _blog_meta("Preview | Vertical Infinity", "Preview", f"/blog/{slug}", robots="noindex, nofollow")
        return _blog_html_response(_blog_compose(shell, head, ""), cache="no-store", extra={"X-Robots-Tag": "noindex"})
    doc = await db.blog_posts.find_one({"slug": slug}, {"_id": 0})
    if not doc or blog_state(doc) != "live":
        head = _blog_meta("Post not found | Vertical Infinity", "This article does not exist or is not published yet.",
                          f"/blog/{slug}", robots="noindex, nofollow")
        return _blog_html_response(_blog_compose(shell, head, ""), status=404, cache="public, s-maxage=60",
                                   extra={"X-Robots-Tag": "noindex"})
    seo = blog_effective_seo(doc)
    footnote = (doc.get("disclosure") or "").strip() or (await blog_default_footnote()).strip()
    title = (doc.get("title") or "").strip()
    url = f"{BLOG_ORIGIN}/blog/{slug}"
    published = doc.get("publish_at") or doc.get("created_at")
    modified = doc.get("updated_at") or published
    hidden = bool(doc.get("noindex"))
    ld = [] if hidden else [
        {
            "@context": "https://schema.org", "@type": "BlogPosting", "headline": (title or seo["meta_title"])[:110],
            "description": seo["meta_description"], "image": [_blog_abs(doc.get("cover_image"))],
            "datePublished": published, "dateModified": modified, "inLanguage": "en-IN",
            **({"keywords": ", ".join(seo["tags"])} if seo["tags"] else {}),
            **({"articleSection": doc["labels"][0]} if doc.get("labels") else {}),
            **({"about": [{"@type": "Thing", "name": t} for t in seo["tags"][:6]]} if seo["tags"] else {}),
            "mainEntityOfPage": {"@type": "WebPage", "@id": url},
            "isPartOf": {"@type": "Blog", "@id": f"{BLOG_ORIGIN}/blog#blog", "name": "Vertical Infinity Blog", "url": f"{BLOG_ORIGIN}/blog"},
            "speakable": {"@type": "SpeakableSpecification", "cssSelector": ["article h1", "article h1 + p"]},
            "author": {"@type": "Organization", "@id": f"{BLOG_ORIGIN}/#organization", "name": "Vertical Infinity", "url": BLOG_ORIGIN},
            "publisher": {"@type": "Organization", "@id": f"{BLOG_ORIGIN}/#organization", "name": "Vertical Infinity", "url": BLOG_ORIGIN,
                          "logo": {"@type": "ImageObject", "url": f"{BLOG_ORIGIN}/vi-logo-horizontal.png"}},
        },
        {
            "@context": "https://schema.org", "@type": "BreadcrumbList",
            "itemListElement": [
                {"@type": "ListItem", "position": 1, "name": "Home", "item": f"{BLOG_ORIGIN}/"},
                {"@type": "ListItem", "position": 2, "name": "Blog", "item": f"{BLOG_ORIGIN}/blog"},
                {"@type": "ListItem", "position": 3, "name": title or "Article", "item": url},
            ],
        },
    ]
    head = _blog_meta(seo["meta_title"], seo["meta_description"], f"/blog/{slug}", robots="noindex, nofollow" if hidden else None,
                      og_type="article", image=doc.get("cover_image"), keywords=", ".join(seo["tags"]),
                      published=published, modified=modified, ld=ld)
    return _blog_html_response(_blog_compose(shell, head, _blog_post_body(doc, seo["tags"], footnote)),
                               extra={"X-Robots-Tag": "noindex"} if hidden else None)


def _blog_list_body(heading: str, intro: str, cards: List[dict], tag_counts: dict, current: str = "") -> str:
    e = html.escape
    out = [f'<main style="{_SNAP_STYLE}">', '<nav aria-label="Breadcrumb"><a href="/">Home</a>'
           + (' / <a href="/blog">Blog</a>' if current else " / Blog") + (f" / #{e(current)}" if current else "") + "</nav>",
           f"<h1>{e(heading)}</h1><p>{e(intro)}</p>"]
    if tag_counts:
        out.append("<p>" + " ".join(f'<a href="/blog/tag/{e(t)}">#{e(t)}</a> ({n})' for t, n in list(tag_counts.items())[:16]) + "</p>")
    out.append("<ul>")
    for c in cards:
        name = c["title"] or c["slug"].replace("-", " ").capitalize()
        out.append(f'<li><h2><a href="/blog/{e(c["slug"])}">{e(name)}</a></h2><p>{e(c["description"] or c["subtitle"])}</p></li>')
    out.append("</ul></main>")
    return "".join(out)


async def _blog_list_page(request: Request, tag: str = ""):
    shell = await _blog_shell()
    if not shell:
        return await _blog_unavailable()
    cards = await _live_blog_cards()
    counts: dict = {}
    for c in cards:
        for t in c["tags"]:
            counts[t] = counts.get(t, 0) + 1
    counts = dict(sorted(counts.items(), key=lambda kv: (-kv[1], kv[0])))
    path = f"/blog/tag/{tag}" if tag else "/blog"
    if tag:
        cards = [c for c in cards if tag in c["tags"]]
        title = f"#{tag} articles | Vertical Infinity"
        desc = f"Articles and case studies tagged #{tag} from Vertical Infinity."
        if not cards:
            head = _blog_meta("Tag not found | Vertical Infinity", desc, path, robots="noindex, nofollow")
            return _blog_html_response(_blog_compose(shell, head, ""), status=404, cache="public, s-maxage=60", extra={"X-Robots-Tag": "noindex"})
        robots = "noindex, follow" if len(cards) < 2 else None
    else:
        title, desc = BLOG_INDEX_TITLE, BLOG_INDEX_DESC
        robots = None if cards else "noindex, nofollow"
    ld = [] if robots else [
        {
            "@context": "https://schema.org", "@type": "CollectionPage", "name": title, "description": desc, "url": f"{BLOG_ORIGIN}{path}",
            "inLanguage": "en-IN",
            "isPartOf": {"@type": "WebSite", "name": "Vertical Infinity", "url": BLOG_ORIGIN},
            "publisher": {"@type": "Organization", "@id": f"{BLOG_ORIGIN}/#organization", "name": "Vertical Infinity", "url": BLOG_ORIGIN},
            "mainEntity": {"@type": "ItemList", "itemListElement": [
                {"@type": "ListItem", "position": i + 1, "url": f"{BLOG_ORIGIN}/blog/{c['slug']}",
                 "name": c["title"] or c["slug"].replace("-", " ").capitalize()} for i, c in enumerate(cards)]},
        },
        {
            "@context": "https://schema.org", "@type": "Blog", "@id": f"{BLOG_ORIGIN}/blog#blog", "name": "Vertical Infinity Blog",
            "description": BLOG_INDEX_DESC, "url": f"{BLOG_ORIGIN}/blog", "inLanguage": "en-IN",
            "publisher": {"@type": "Organization", "@id": f"{BLOG_ORIGIN}/#organization"},
            "blogPost": [{"@type": "BlogPosting", "headline": (c["title"] or c["slug"].replace("-", " ").capitalize())[:110],
                          "url": f"{BLOG_ORIGIN}/blog/{c['slug']}",
                          **({"datePublished": c["published_at"]} if c["published_at"] else {})} for c in cards[:20]],
        },
        {
            "@context": "https://schema.org", "@type": "BreadcrumbList",
            "itemListElement": [
                {"@type": "ListItem", "position": 1, "name": "Home", "item": f"{BLOG_ORIGIN}/"},
                {"@type": "ListItem", "position": 2, "name": "Blog", "item": f"{BLOG_ORIGIN}/blog"},
                *([{"@type": "ListItem", "position": 3, "name": f"#{tag}", "item": f"{BLOG_ORIGIN}{path}"}] if tag else []),
            ],
        },
    ]
    head = _blog_meta(title, desc, path, robots=robots, ld=ld)
    heading = f"#{tag}" if tag else "Case studies and notes"
    return _blog_html_response(_blog_compose(shell, head, _blog_list_body(heading, desc, cards, counts, tag)),
                               extra={"X-Robots-Tag": "noindex"} if robots and "noindex" in robots else None)


async def blog_page_index(request: Request):
    return await _blog_list_page(request)


async def blog_page_tag(tag: str, request: Request):
    return await _blog_list_page(request, blog_clean_tag(tag))


app.add_api_route("/blog", blog_page_index, methods=["GET"], include_in_schema=False)
app.add_api_route("/blog/tag/{tag}", blog_page_tag, methods=["GET"], include_in_schema=False)
app.add_api_route("/blog/{slug}", blog_page_post, methods=["GET"], include_in_schema=False)


# Footnote shown at the end of every post that has no footnote of its own. Editable in Admin > Blogs.
BLOG_DEFAULT_FOOTNOTE = "Want to discuss something similar for your business? Talk to Vertical Infinity."


async def blog_default_footnote() -> str:
    row = await db.blog_settings.find_one({"id": "default"}, {"_id": 0})
    if row and isinstance(row.get("footnote"), str):
        return row["footnote"]
    return BLOG_DEFAULT_FOOTNOTE


class BlogSettingsIn(BaseModel):
    model_config = ConfigDict(extra="ignore")
    footnote: str = Field(default="", max_length=1000)


@api_router.get("/admin/blog-settings")
async def admin_get_blog_settings(user: UserOut = Depends(require_admin)):
    return {"footnote": await blog_default_footnote(), "built_in": BLOG_DEFAULT_FOOTNOTE}


@api_router.put("/admin/blog-settings")
async def admin_put_blog_settings(payload: BlogSettingsIn, user: UserOut = Depends(require_admin)):
    footnote = re.sub(r"<[^>]*>", "", payload.footnote).strip()
    await db.blog_settings.update_one(
        {"id": "default"}, {"$set": {"id": "default", "footnote": footnote, "updated_at": now_iso(), "updated_by": user.email}}, upsert=True)
    return {"footnote": footnote, "built_in": BLOG_DEFAULT_FOOTNOTE}


@api_router.get("/blog/{slug}")
async def get_blog_post(slug: str, request: Request, response: Response, preview: bool = False):
    # Public: only live posts. Drafts and scheduled posts are visible only to the admin with ?preview.
    response.headers["Cache-Control"] = "no-store"
    doc = await db.blog_posts.find_one({"slug": slug}, {"_id": 0})
    if not doc:
        raise HTTPException(status_code=404, detail="Post not found")
    if blog_state(doc) != "live" and not (preview and await _is_admin_request(request)):
        raise HTTPException(status_code=404, detail="Post not found")
    out = blog_out(doc)
    out["default_footnote"] = await blog_default_footnote()
    return out


app.include_router(api_router)


@app.middleware("http")
async def security_headers(request: Request, call_next):
    response = await call_next(request)
    response.headers.setdefault("X-Content-Type-Options", "nosniff")
    response.headers.setdefault("X-Frame-Options", "SAMEORIGIN")
    response.headers.setdefault("Referrer-Policy", "strict-origin-when-cross-origin")
    response.headers.setdefault("Strict-Transport-Security", "max-age=31536000; includeSubDomains")
    response.headers.setdefault("Permissions-Policy", "camera=(), microphone=(), geolocation=()")
    return response

cors_origins = [o.strip() for o in os.environ.get('CORS_ORIGINS', '').split(',') if o.strip()]
app.add_middleware(
    CORSMiddleware,
    allow_credentials="*" not in cors_origins,
    allow_origins=cors_origins,
    allow_methods=["*"],
    allow_headers=["*"],
)

logging.basicConfig(
    level=logging.INFO,
    format='%(asctime)s - %(name)s - %(levelname)s - %(message)s'
)
logger = logging.getLogger(__name__)


@app.on_event("startup")
async def seed_admin():
    await ensure_startup()


@app.on_event("shutdown")
async def shutdown_db_client():
    client.close()
