"""Access from other devices through OpenShell's remote gateway (`runtime.remote` in openshell.json).

The API runs as an OpenShell service: OpenShell passes the URL of its local control API
(OPENSHELL_CONTROL_URL) and the data folder (OPENSHELL_DATA_DIR, inside the state folder that holds
runtime.json with the admin token). With those the API reads the gateway's state and pairs devices;
without OpenShell (docker, `uvicorn` by hand) remote access is simply not available.

A paired device gets a token once. Its sign-in link (`<frontend>/?openshell_token=<token>`) is opened
once in the device's browser; OpenShell then keeps the token in an HttpOnly cookie.
"""

from __future__ import annotations

import json
import os
import re
from dataclasses import dataclass
from pathlib import Path
from urllib.parse import quote, urlsplit

import httpx
import segno

DEVICE_NAME = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$")


class RemoteAccessError(Exception):
    """OpenShell refused or could not be reached; the message is shown to the admin."""


@dataclass(frozen=True)
class Control:
    url: str
    token: str


def _control() -> Control | None:
    url = os.environ.get("OPENSHELL_CONTROL_URL", "").rstrip("/")
    if not url:
        return None
    candidates = []
    if data_dir := os.environ.get("OPENSHELL_DATA_DIR"):
        candidates.append(Path(data_dir).parent / "runtime.json")
    if root := os.environ.get("OPENSHELL_PROJECT_ROOT"):
        candidates.append(Path(root) / ".openshell" / "runtime.json")
    for path in candidates:
        try:
            runtime = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            continue
        if runtime.get("token") and runtime.get("url", "").rstrip("/") == url:
            return Control(url=url, token=runtime["token"])
    return None


def _call(method: str, path: str, body: dict | None = None) -> dict:
    control = _control()
    if control is None:
        raise RemoteAccessError("OpenShell is not running this app.")
    try:
        response = httpx.request(
            method, f"{control.url}{path}", json=body, timeout=10,
            headers={"Authorization": f"Bearer {control.token}"},
        )
    except httpx.HTTPError as exc:
        raise RemoteAccessError(f"OpenShell cannot be reached: {exc}") from exc
    try:
        data = response.json()
    except ValueError:
        data = {}
    if response.status_code >= 400:
        raise RemoteAccessError(str(data.get("error") or data.get("detail") or f"OpenShell answered {response.status_code}"))
    return data


def _exposed_frontend(remote: dict) -> dict | None:
    return next(
        (e for e in remote.get("exposed") or [] if e.get("service") == "frontend" and e.get("protocol") == "http"),
        None,
    )


def _frontend_links(remote: dict) -> list[str]:
    """The frontend's address on every network address of the gateway (the primary one first); empty
    when the gateway only listens on this device (`runtime.remote.bind: 127.0.0.1`)."""
    exposed = _exposed_frontend(remote)
    if not exposed:
        return []
    scheme = urlsplit(exposed["url"]).scheme or "https"
    links: list[str] = []
    for url in [exposed["url"], *(remote.get("urls") or [])]:
        host = urlsplit(url).hostname
        if not host or host in ("127.0.0.1", "localhost", "::1"):
            continue
        link = f"{scheme}://{f'[{host}]' if ':' in host else host}:{exposed['port']}"
        if link not in links:
            links.append(link)
    return links


def status() -> dict:
    """What the settings page shows: available at all, on or off, addresses, certificate, devices."""
    if _control() is None:
        return {"available": False, "enabled": False}
    remote = _call("GET", "/v1/remote")
    if not remote.get("enabled"):
        return {"available": True, "enabled": False, "platform": _platform()}
    links = _frontend_links(remote)
    return {
        "available": True,
        "enabled": True,
        "platform": _platform(),
        "frontend_exposed": _exposed_frontend(remote) is not None,
        "links": links,
        "security": remote.get("security"),
        "tls_fingerprint": remote.get("tls_fingerprint"),
        "self_signed": bool(remote.get("self_signed")),
        "allow": remote.get("allow") or [],
        "devices": [
            {"name": d.get("name"), "paired_at": d.get("paired_at"), "last_seen": d.get("last_seen")}
            for d in remote.get("devices") or []
        ],
    }


def _platform() -> str:
    """`termux` on the phone (the setting is switched there with termux/remote.sh), else `desktop`."""
    prefix = os.environ.get("PREFIX", "")
    return "termux" if "com.termux" in prefix or os.environ.get("TERMUX_VERSION") else "desktop"


def qr_svg(text: str) -> str:
    return segno.make(text, error="m").svg_inline(scale=4, border=2, dark="#000", light="#fff")


def pair(name: str) -> dict:
    """Pairs a device (again: a new token replaces its old one); the token is only in this answer."""
    if not DEVICE_NAME.match(name):
        raise RemoteAccessError("Use 1–32 letters, digits, dots, dashes or underscores for the device name.")
    paired = _call("POST", "/v1/remote/devices", {"name": name})
    remote = _call("GET", "/v1/remote")
    links = _frontend_links(remote)
    if not links:
        _call("POST", f"/v1/remote/devices/{quote(name, safe='')}/revoke", {})
        if _exposed_frontend(remote) is None:
            raise RemoteAccessError("The frontend is not exposed to other devices (runtime.remote.expose).")
        raise RemoteAccessError("The gateway only listens on this device (runtime.remote.bind).")
    token = paired["token"]
    sign_in = [f"{link}/?openshell_token={quote(token, safe='')}" for link in links]
    return {
        "name": name,
        "link": sign_in[0],
        "links": sign_in,
        "qr_svg": qr_svg(sign_in[0]),
        "tls_fingerprint": remote.get("tls_fingerprint"),
    }


def revoke(name: str) -> None:
    if not DEVICE_NAME.match(name):
        raise RemoteAccessError("Unknown device.")
    _call("POST", f"/v1/remote/devices/{quote(name, safe='')}/revoke", {})
