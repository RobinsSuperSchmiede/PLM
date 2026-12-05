"""Access from other devices (the owner: admins, or anyone without accounts): status, pairing a device with a sign-in link and QR code, revoking."""

from fastapi import APIRouter, Depends, HTTPException, Response, status
from pydantic import BaseModel, Field

from app.services import remote_access
from app.services.account_context import require_admin
from app.services.accounts import is_multi_user

router = APIRouter(prefix="/remote-access", tags=["remote-access"])


class RemoteDevice(BaseModel):
    name: str
    paired_at: str | None = None
    last_seen: str | None = None


class RemoteAccessStatus(BaseModel):
    available: bool
    enabled: bool
    platform: str | None = None
    frontend_exposed: bool = False
    links: list[str] = []
    security: str | None = None
    tls_fingerprint: str | None = None
    self_signed: bool = False
    allow: list[str] = []
    devices: list[RemoteDevice] = []


class PairRequest(BaseModel):
    name: str = Field(..., min_length=1, max_length=32)


class PairResult(BaseModel):
    name: str
    link: str
    links: list[str]
    qr_svg: str
    tls_fingerprint: str | None = None


def owner() -> None:
    """With accounts only admins; without accounts (AUTH_MODE=single) whoever uses the app owns it."""
    if is_multi_user():
        require_admin()


def _failed(exc: remote_access.RemoteAccessError) -> HTTPException:
    return HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc))


@router.get("", response_model=RemoteAccessStatus)
def get_status(_: None = Depends(owner)) -> dict:
    try:
        return remote_access.status()
    except remote_access.RemoteAccessError as exc:
        raise _failed(exc) from exc


@router.post("/devices", response_model=PairResult)
def pair_device(payload: PairRequest, response: Response, _: None = Depends(owner)) -> dict:
    # the answer holds the device's token: never cached
    response.headers["Cache-Control"] = "no-store"
    try:
        return remote_access.pair(payload.name.strip())
    except remote_access.RemoteAccessError as exc:
        raise _failed(exc) from exc


@router.post("/devices/{name}/revoke", status_code=status.HTTP_204_NO_CONTENT)
def revoke_device(name: str, _: None = Depends(owner)) -> None:
    try:
        remote_access.revoke(name)
    except remote_access.RemoteAccessError as exc:
        raise _failed(exc) from exc
