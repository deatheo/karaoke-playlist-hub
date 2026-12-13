from __future__ import annotations

import json
import os
import secrets
from pathlib import Path
from typing import Any

import httpx
from google.auth.transport.requests import Request
from google.oauth2.credentials import Credentials
from google_auth_oauthlib.flow import Flow

from .db import DATA_DIR, get_setting, set_setting

SCOPES = [
    "https://www.googleapis.com/auth/drive.file",
    "https://www.googleapis.com/auth/spreadsheets",
]


def get_oauth_client_config() -> dict[str, Any] | None:
    """Return Google OAuth client config from env or database settings."""
    client_id = os.environ.get("GOOGLE_CLIENT_ID") or get_setting("google_client_id")
    client_secret = os.environ.get("GOOGLE_CLIENT_SECRET") or get_setting("google_client_secret")
    if client_id and client_secret:
        return {
            "web": {
                "client_id": client_id.strip(),
                "client_secret": client_secret.strip(),
                "auth_uri": "https://accounts.google.com/o/oauth2/auth",
                "token_uri": "https://oauth2.googleapis.com/token",
            }
        }
    creds_json_path = os.environ.get("GOOGLE_OAUTH_CLIENT_JSON") or get_setting("google_oauth_json_path")
    if creds_json_path and Path(creds_json_path).exists():
        data = json.loads(Path(creds_json_path).read_text(encoding="utf-8"))
        if "installed" in data and "web" not in data:
            return {"web": data["installed"]}
        return data
    return None


def get_saved_credentials() -> Credentials | None:
    raw = get_setting("google_oauth_token_json") or os.environ.get("GOOGLE_TOKEN_JSON", "")
    if not raw:
        refresh_tok = os.environ.get("GOOGLE_REFRESH_TOKEN", "").strip()
        client_id = os.environ.get("GOOGLE_CLIENT_ID") or get_setting("google_client_id")
        client_secret = os.environ.get("GOOGLE_CLIENT_SECRET") or get_setting("google_client_secret")
        if refresh_tok and client_id and client_secret:
            raw = json.dumps(
                {
                    "refresh_token": refresh_tok,
                    "token_uri": "https://oauth2.googleapis.com/token",
                    "client_id": client_id.strip(),
                    "client_secret": client_secret.strip(),
                    "scopes": SCOPES,
                }
            )
    if not raw:
        return None
    try:
        info = json.loads(raw)
        creds = Credentials.from_authorized_user_info(info, SCOPES)
        if creds and (creds.expired or not creds.token) and creds.refresh_token:
            creds.refresh(Request())
            set_setting("google_oauth_token_json", creds.to_json())
        return creds if creds and creds.valid else None
    except Exception:
        return None


def get_refresh_token_for_env() -> str:
    raw = get_setting("google_oauth_token_json")
    if not raw:
        return ""
    try:
        return str(json.loads(raw).get("refresh_token") or "")
    except Exception:
        return ""


def build_auth_url(redirect_uri: str, state: str = "") -> str:
    config = get_oauth_client_config()
    if not config:
        raise ValueError("尚未設定 Google OAuth Client ID 與 Client Secret")
    state_token = state or secrets.token_urlsafe(16)
    flow = Flow.from_client_config(config, scopes=SCOPES, redirect_uri=redirect_uri)
    auth_url, returned_state = flow.authorization_url(
        access_type="offline",
        include_granted_scopes="true",
        prompt="consent",
        state=state_token,
    )
    if getattr(flow, "code_verifier", None):
        set_setting(f"oauth_verifier:{returned_state or state_token}", str(flow.code_verifier))
    return auth_url


def exchange_code_for_token(
    code: str, redirect_uri: str, state: str = ""
) -> dict[str, Any]:
    config = get_oauth_client_config()
    if not config:
        raise ValueError("尚未設定 Google OAuth Client ID 與 Client Secret")
    verifier = get_setting(f"oauth_verifier:{state}") if state else ""
    if state and verifier:
        set_setting(f"oauth_verifier:{state}", "")
    flow = Flow.from_client_config(
        config,
        scopes=SCOPES,
        redirect_uri=redirect_uri,
        code_verifier=verifier or None,
        autogenerate_code_verifier=False,
    )
    flow.fetch_token(code=code)
    creds = flow.credentials
    set_setting("google_oauth_token_json", creds.to_json())

    with httpx.Client(timeout=15.0) as client:
        resp = client.get(
            "https://www.googleapis.com/drive/v3/about",
            params={"fields": "user(emailAddress,displayName)"},
            headers={"Authorization": f"Bearer {creds.token}"},
        )
        user = resp.json().get("user", {}) if resp.status_code == 200 else {}
    set_setting("google_connected_email", user.get("emailAddress", ""))
    set_setting("google_connected_name", user.get("displayName", ""))
    return user


def disconnect_gdrive() -> None:
    set_setting("google_oauth_token_json", "")
    set_setting("google_connected_email", "")
    set_setting("google_connected_name", "")


def detect_local_drive_dirs() -> list[str]:
    """Auto-detect common local Google Drive desktop sync folders on macOS/Windows/Linux."""
    candidates: list[str] = []
    cloud_storage = Path.home() / "Library" / "CloudStorage"
    if cloud_storage.exists():
        for p in sorted(cloud_storage.iterdir()):
            if "GoogleDrive" in p.name and p.is_dir():
                my_drive = p / "My Drive"
                candidates.append(str(my_drive if my_drive.exists() else p))
    direct = Path.home() / "Google Drive"
    if direct.exists() and direct.is_dir():
        candidates.append(str(direct))
    return candidates


def get_gdrive_status() -> dict[str, Any]:
    creds = get_saved_credentials()
    config = get_oauth_client_config()
    yt_cookies_ok = bool(
        get_setting("youtube_cookies_txt").strip()
        or os.environ.get("YOUTUBE_COOKIES_TXT", "").strip()
        or os.environ.get("YOUTUBE_COOKIES_B64", "").strip()
        or (DATA_DIR / "youtube_cookies.txt").exists()
    )
    return {
        "oauth_configured": config is not None,
        "connected": creds is not None,
        "email": get_setting("google_connected_email") if creds else "",
        "display_name": get_setting("google_connected_name") if creds else "",
        "default_folder_id": get_setting("google_default_folder_id"),
        "default_local_drive_dir": get_setting("default_local_drive_dir"),
        "detected_local_drive_dirs": detect_local_drive_dirs(),
        "refresh_token_preview": get_refresh_token_for_env() if creds else "",
        "youtube_cookies_configured": yt_cookies_ok,
    }


def _ensure_default_folder(
    client: httpx.Client, token: str, folder_name: str = "Karaoke-Backgrounds"
) -> str:
    headers = {"Authorization": f"Bearer {token}"}
    cached_id = get_setting("google_auto_folder_id")
    if cached_id:
        r = client.get(
            f"https://www.googleapis.com/drive/v3/files/{cached_id}",
            params={"fields": "id,trashed"},
            headers=headers,
        )
        if r.status_code == 200 and not r.json().get("trashed"):
            return cached_id

    q = (
        f"name = '{folder_name}' and mimeType = 'application/vnd.google-apps.folder' "
        "and trashed = false"
    )
    res = client.get(
        "https://www.googleapis.com/drive/v3/files",
        params={"q": q, "spaces": "drive", "fields": "files(id, name)"},
        headers=headers,
    )
    files = res.json().get("files", []) if res.status_code == 200 else []
    if files:
        folder_id = files[0]["id"]
    else:
        created = client.post(
            "https://www.googleapis.com/drive/v3/files",
            params={"fields": "id"},
            headers={**headers, "Content-Type": "application/json"},
            json={
                "name": folder_name,
                "mimeType": "application/vnd.google-apps.folder",
            },
        )
        created.raise_for_status()
        folder_id = created.json()["id"]
    set_setting("google_auto_folder_id", folder_id)
    return folder_id


def upload_file_to_gdrive(
    file_path: Path,
    filename: str,
    folder_id: str = "",
    make_public_link: bool = True,
) -> dict[str, str]:
    creds = get_saved_credentials()
    if not creds or not creds.token:
        raise RuntimeError("Google Drive 尚未連結，請先在右上角「雲端設定」登入 Google 帳號")

    token = creds.token
    headers = {"Authorization": f"Bearer {token}"}
    file_size = file_path.stat().st_size

    with httpx.Client(timeout=300.0) as client:
        target_folder = folder_id.strip() or get_setting("google_default_folder_id").strip()
        if not target_folder:
            target_folder = _ensure_default_folder(client, token)

        # Initiate resumable upload session
        init_resp = client.post(
            "https://www.googleapis.com/upload/drive/v3/files",
            params={"uploadType": "resumable", "fields": "id, webViewLink"},
            headers={
                **headers,
                "Content-Type": "application/json; charset=UTF-8",
                "X-Upload-Content-Type": "video/mp4",
                "X-Upload-Content-Length": str(file_size),
            },
            json={"name": filename, "parents": [target_folder]},
        )
        init_resp.raise_for_status()
        upload_url = init_resp.headers["Location"]

        with open(file_path, "rb") as f:
            put_resp = client.put(
                upload_url,
                headers={
                    "Content-Length": str(file_size),
                    "Content-Type": "video/mp4",
                },
                content=f.read(),
            )
        put_resp.raise_for_status()
        uploaded = put_resp.json()
        file_id = uploaded["id"]

        if make_public_link:
            try:
                client.post(
                    f"https://www.googleapis.com/drive/v3/files/{file_id}/permissions",
                    headers={**headers, "Content-Type": "application/json"},
                    json={"type": "anyone", "role": "reader"},
                )
            except Exception:
                pass

    return {
        "file_id": file_id,
        "web_link": uploaded.get("webViewLink") or f"https://drive.google.com/file/d/{file_id}/view",
    }
