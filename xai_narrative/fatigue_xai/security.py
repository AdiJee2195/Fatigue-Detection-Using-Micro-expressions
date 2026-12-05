"""Security and JWT authentication module (Issue 6).

Provides:
- HMAC-SHA256 JWT creation, signing, and verification.
- Session ownership enforcement and role-based access control.
- FastAPI dependency for Bearer header or query token validation.
"""
from __future__ import annotations

import logging
import os
import time
from typing import Any, Dict, Optional

import jwt
from fastapi import Depends, HTTPException, Query, Security, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from pydantic import BaseModel

log = logging.getLogger("fatigue_xai.security")

# Secret key for JWT signing. Production deployments MUST set JWT_SECRET.
DEFAULT_SECRET = "dev-secret-do-not-use-in-production-change-in-env-file-fatigue-2026"
JWT_SECRET = os.getenv("JWT_SECRET", DEFAULT_SECRET)
if JWT_SECRET == DEFAULT_SECRET and os.getenv("ENVIRONMENT") == "production":
    log.warning("WARNING: Insecure default JWT_SECRET is active in production environment!")

JWT_ALGORITHM = "HS256"
JWT_EXPIRATION_SECONDS = int(os.getenv("JWT_EXPIRATION_SECONDS", "86400"))  # 24 hours
AUTH_ENABLED = os.getenv("AUTH_ENABLED", "false").strip().lower() in ("true", "1", "yes")

bearer_scheme = HTTPBearer(auto_error=False)


class TokenRequest(BaseModel):
    username: str
    password: Optional[str] = None
    role: Optional[str] = "operator"


class TokenResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"
    expires_in: int
    user_id: str
    role: str


class UserClaims(BaseModel):
    user_id: str
    role: str = "operator"
    exp: float
    iat: float


def create_access_token(subject: str, role: str = "operator",
                        expires_in: Optional[int] = None) -> str:
    """Generate an HMAC-SHA256 signed JWT."""
    now = time.time()
    exp_seconds = expires_in if expires_in is not None else JWT_EXPIRATION_SECONDS
    payload = {
        "sub": subject,
        "user_id": subject,
        "role": role,
        "iat": now,
        "exp": now + exp_seconds,
    }
    return jwt.encode(payload, JWT_SECRET, algorithm=JWT_ALGORITHM)


def verify_token(token: str) -> UserClaims:
    """Validate and decode a JWT. Raises HTTPException(401) on failure."""
    try:
        payload = jwt.decode(token, JWT_SECRET, algorithms=[JWT_ALGORITHM])
        return UserClaims(
            user_id=payload.get("sub") or payload.get("user_id", "anonymous"),
            role=payload.get("role", "operator"),
            exp=payload.get("exp", 0.0),
            iat=payload.get("iat", 0.0),
        )
    except jwt.ExpiredSignatureError:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Token has expired",
            headers={"WWW-Authenticate": "Bearer"},
        )
    except jwt.InvalidTokenError as e:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail=f"Invalid token: {e}",
            headers={"WWW-Authenticate": "Bearer"},
        )


async def get_current_user_optional(
    auth: Optional[HTTPAuthorizationCredentials] = Security(bearer_scheme),
    token: Optional[str] = Query(None),
) -> Optional[UserClaims]:
    """Extract claims from Bearer header or ?token= query parameter."""
    raw_token = None
    if auth and auth.credentials:
        raw_token = auth.credentials
    elif token:
        raw_token = token

    if not raw_token:
        if AUTH_ENABLED:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Authentication credentials required",
                headers={"WWW-Authenticate": "Bearer"},
            )
        return None

    return verify_token(raw_token)


async def get_current_user_required(
    claims: Optional[UserClaims] = Depends(get_current_user_optional),
) -> UserClaims:
    """Enforce authentication regardless of AUTH_ENABLED flag."""
    if claims is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authentication required",
            headers={"WWW-Authenticate": "Bearer"},
        )
    return claims


def verify_session_ownership(session_owner_id: Optional[str],
                             current_user: Optional[UserClaims]) -> None:
    """Verify that current user owns the session or is an admin."""
    if not session_owner_id or not current_user:
        return
    if current_user.role == "admin":
        return
    if current_user.user_id != session_owner_id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You do not have permission to access or modify this session",
        )
