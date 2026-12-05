"""Settings → Other devices: the API talks to OpenShell's control API (faked here)."""

import json
from urllib.parse import unquote

import httpx
import pytest

from app.services import remote_access

CONTROL = "http://127.0.0.1:45555"
REMOTE = {
    "enabled": True,
    "urls": ["https://192.168.1.20:7420", "https://100.64.1.5:7420", "https://127.0.0.1:7420"],
    "security": "post-quantum",
    "tls_fingerprint": "AB:CD",
    "self_signed": True,
    "allow": ["192.168.0.0/16"],
    "exposed": [{"service": "frontend", "port": 8443, "protocol": "http", "url": "https://192.168.1.20:8443"}],
    "devices": [{"name": "pc", "paired_at": "2026-12-05T20:04:00Z", "last_seen": None, "token_sha256": "secret-hash"}],
}


@pytest.fixture
def openshell(tmp_path, monkeypatch):
    """A running OpenShell: control URL and data folder in the environment, runtime.json next to the data."""
    data = tmp_path / "data"
    data.mkdir()
    (tmp_path / "runtime.json").write_text(json.dumps({"url": CONTROL, "token": "admin-token"}))
    monkeypatch.setenv("OPENSHELL_CONTROL_URL", CONTROL)
    monkeypatch.setenv("OPENSHELL_DATA_DIR", str(data))
    calls: list[tuple[str, str, dict | None]] = []
    state = {"remote": dict(REMOTE)}

    def fake(method, url, json=None, timeout=None, headers=None):
        assert headers == {"Authorization": "Bearer admin-token"}
        path = url.removeprefix(CONTROL)
        calls.append((method, path, json))
        if path == "/v1/remote":
            return httpx.Response(200, json=state["remote"])
        if path == "/v1/remote/devices" and method == "POST":
            return httpx.Response(200, json={"name": json["name"], "token": "osd_new/token"})
        if path.endswith("/revoke"):
            return httpx.Response(200, json={"ok": True})
        return httpx.Response(404, json={"error": "not found"})

    monkeypatch.setattr(remote_access.httpx, "request", fake)
    return state, calls


def test_without_openshell_remote_access_is_unavailable(client, monkeypatch):
    monkeypatch.delenv("OPENSHELL_CONTROL_URL", raising=False)
    response = client.get("/api/v1/remote-access")
    assert response.status_code == 200
    assert response.json()["available"] is False


def test_status_lists_addresses_certificate_and_devices(client, openshell):
    body = client.get("/api/v1/remote-access").json()
    assert body["enabled"] is True and body["security"] == "post-quantum"
    # every network address of the gateway, with the frontend's port; loopback left out
    assert body["links"] == ["https://192.168.1.20:8443", "https://100.64.1.5:8443"]
    assert body["tls_fingerprint"] == "AB:CD"
    assert body["devices"] == [{"name": "pc", "paired_at": "2026-12-05T20:04:00Z", "last_seen": None}]
    assert "secret-hash" not in json.dumps(body)


def test_status_when_the_gateway_is_off(client, openshell):
    state, _ = openshell
    state["remote"] = {"enabled": False}
    body = client.get("/api/v1/remote-access").json()
    assert body == {**body, "available": True, "enabled": False}


def test_pair_returns_a_one_time_sign_in_link_with_qr_code(client, openshell):
    _, calls = openshell
    response = client.post("/api/v1/remote-access/devices", json={"name": "laptop"})
    assert response.status_code == 200
    assert response.headers["cache-control"] == "no-store"
    body = response.json()
    assert body["link"].startswith("https://192.168.1.20:8443/?openshell_token=")
    assert unquote(body["link"].split("openshell_token=")[1]) == "osd_new/token"
    assert body["qr_svg"].startswith("<svg")
    assert ("POST", "/v1/remote/devices", {"name": "laptop"}) in calls


@pytest.mark.parametrize("name", ["", "../x", "a b", "x" * 40])
def test_pair_rejects_bad_device_names(client, openshell, name):
    response = client.post("/api/v1/remote-access/devices", json={"name": name})
    assert response.status_code in (409, 422)


def test_revoke(client, openshell):
    _, calls = openshell
    assert client.post("/api/v1/remote-access/devices/pc/revoke").status_code == 204
    assert ("POST", "/v1/remote/devices/pc/revoke", {}) in calls


def test_gateway_on_this_device_only(client, openshell):
    """bind 127.0.0.1: exposed, but no address other devices could use; pairing is undone."""
    state, calls = openshell
    state["remote"] = {**REMOTE, "urls": ["https://127.0.0.1:7420"],
                       "exposed": [{**REMOTE["exposed"][0], "url": "https://127.0.0.1:8443"}]}
    body = client.get("/api/v1/remote-access").json()
    assert body["frontend_exposed"] is True and body["links"] == []
    response = client.post("/api/v1/remote-access/devices", json={"name": "laptop"})
    assert response.status_code == 409 and "only listens on this device" in response.json()["detail"]
    assert ("POST", "/v1/remote/devices/laptop/revoke", {}) in calls
