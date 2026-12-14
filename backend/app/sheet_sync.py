from __future__ import annotations

from typing import Any
from urllib.parse import quote

import httpx

from .gdrive import get_saved_credentials
from .sheet_import import extract_spreadsheet_info

SHEET_HEADERS = [
    "曲名",
    "歌手",
    "系統",
    "編號",
    "映像類型",
    "支援機種",
    "作品名/主題",
    "點歌人",
    "官網連結",
    "YouTube背景連結",
    "Google Drive連結",
    "狀態",
    "已點播",
]


def _require_token() -> str:
    creds = get_saved_credentials()
    if not creds or not creds.token:
        raise RuntimeError("尚未連結 Google 帳號，請先在右上角「雲端/分享設定」完成 Google 授權登入")
    return creds.token


def playlist_items_to_sheet_rows(items: list[dict[str, Any]]) -> list[list[str]]:
    rows: list[list[str]] = [SHEET_HEADERS]
    for it in items:
        rows.append(
            [
                str(it.get("song_name") or ""),
                str(it.get("artist_name") or ""),
                str(it.get("system") or ""),
                str(it.get("song_number") or ""),
                str(it.get("mv_type") or ""),
                str(it.get("compatible_models") or ""),
                str(it.get("work_name") or ""),
                str(it.get("added_by") or ""),
                str(it.get("song_url") or ""),
                str(it.get("youtube_url") or ""),
                str(it.get("media_gdrive_link") or ""),
                str(it.get("status") or "queued"),
                "已點播" if it.get("is_ordered") else "",
            ]
        )
    return rows


async def create_linked_spreadsheet(
    room_name: str, room_code: str, tab_title: str = "KTV歌單"
) -> dict[str, str]:
    token = _require_token()
    title = f"KTV Sync Hub - {room_name} ({room_code})"
    async with httpx.AsyncClient(timeout=20.0) as client:
        resp = await client.post(
            "https://sheets.googleapis.com/v4/spreadsheets",
            headers={
                "Authorization": f"Bearer {token}",
                "Content-Type": "application/json",
            },
            json={
                "properties": {"title": title},
                "sheets": [{"properties": {"title": tab_title}}],
            },
        )
        if resp.status_code != 200:
            raise RuntimeError(f"建立 Google Sheet 失敗 ({resp.status_code}): {resp.text[:250]}")
        data = resp.json()
        return {
            "sheet_id": data["spreadsheetId"],
            "sheet_url": data.get("spreadsheetUrl")
            or f"https://docs.google.com/spreadsheets/d/{data['spreadsheetId']}/edit",
            "sheet_tab": tab_title,
        }


async def inspect_spreadsheet_for_link(url: str, preferred_tab: str = "") -> dict[str, Any]:
    token = _require_token()
    sheet_id, gid = extract_spreadsheet_info(url)
    async with httpx.AsyncClient(timeout=15.0) as client:
        resp = await client.get(
            f"https://sheets.googleapis.com/v4/spreadsheets/{sheet_id}",
            params={"fields": "properties.title,spreadsheetUrl,sheets.properties(sheetId,title)"},
            headers={"Authorization": f"Bearer {token}"},
        )
        if resp.status_code in (401, 403):
            raise PermissionError(
                "沒有此試算表的存取權限，請確認連結的 Google 帳號有編輯權限，或先重新授權（含試算表寫入權限）"
            )
        if resp.status_code != 200:
            raise ValueError(f"無法讀取該 Google Sheet ({resp.status_code})")
        meta = resp.json()
        sheets = meta.get("sheets") or []
        tabs = [str(s.get("properties", {}).get("title") or "") for s in sheets]
        chosen_tab = preferred_tab.strip()
        if not chosen_tab or chosen_tab not in tabs:
            chosen_tab = next(
                (
                    str(s.get("properties", {}).get("title") or "")
                    for s in sheets
                    if str(s.get("properties", {}).get("sheetId", "")) == gid
                ),
                tabs[0] if tabs else "KTV歌單",
            )
        return {
            "sheet_id": sheet_id,
            "sheet_url": meta.get("spreadsheetUrl") or f"https://docs.google.com/spreadsheets/d/{sheet_id}/edit",
            "sheet_tab": chosen_tab,
            "title": meta.get("properties", {}).get("title", ""),
            "tabs": tabs,
        }


async def sync_playlist_to_sheet(
    sheet_id: str, sheet_tab: str, items: list[dict[str, Any]]
) -> int:
    token = _require_token()
    tab = sheet_tab.strip() or "KTV歌單"
    encoded_range = quote(f"'{tab}'!A1:M", safe="")
    rows = playlist_items_to_sheet_rows(items)

    headers = {
        "Authorization": f"Bearer {token}",
        "Content-Type": "application/json",
    }
    async with httpx.AsyncClient(timeout=20.0) as client:
        # Clear existing values cleanly
        clear_resp = await client.post(
            f"https://sheets.googleapis.com/v4/spreadsheets/{sheet_id}/values/{encoded_range}:clear",
            headers=headers,
            json={},
        )
        if clear_resp.status_code == 400 and "Unable to parse range" in clear_resp.text:
            # Create missing tab automatically
            await client.post(
                f"https://sheets.googleapis.com/v4/spreadsheets/{sheet_id}:batchUpdate",
                headers=headers,
                json={"requests": [{"addSheet": {"properties": {"title": tab}}}]},
            )

        put_range = quote(f"'{tab}'!A1", safe="")
        put_resp = await client.put(
            f"https://sheets.googleapis.com/v4/spreadsheets/{sheet_id}/values/{put_range}",
            params={"valueInputOption": "USER_ENTERED"},
            headers=headers,
            json={"range": f"'{tab}'!A1", "majorDimension": "ROWS", "values": rows},
        )
        if put_resp.status_code != 200:
            raise RuntimeError(f"同步寫入 Google Sheet 失敗 ({put_resp.status_code}): {put_resp.text[:250]}")
    return len(items)
