from __future__ import annotations

import csv
import io
import re
from typing import Any
from urllib.parse import parse_qs, quote, urlparse

import httpx

from .gdrive import get_saved_credentials

USER_AGENT = (
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) "
    "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
)


def extract_spreadsheet_info(url: str) -> tuple[str, str]:
    """Extract (spreadsheet_id, gid) from a Google Sheets URL."""
    u = url.strip()
    m = re.search(r"/spreadsheets/d/([a-zA-Z0-9-_]+)", u)
    if not m:
        raise ValueError("無法辨識 Google Sheets 網址，請確認網址包含 /spreadsheets/d/...")
    spreadsheet_id = m.group(1)

    gid = "0"
    parsed = urlparse(u)
    qs = parse_qs(parsed.query)
    if "gid" in qs and qs["gid"]:
        gid = qs["gid"][0]
    elif parsed.fragment:
        frag_qs = parse_qs(parsed.fragment)
        if "gid" in frag_qs and frag_qs["gid"]:
            gid = frag_qs["gid"][0]
        else:
            fm = re.search(r"gid=(\d+)", parsed.fragment)
            if fm:
                gid = fm.group(1)
    return spreadsheet_id, gid


def auto_map_columns(headers: list[str]) -> dict[str, int | None]:
    """Heuristically map spreadsheet headers to playlist fields."""
    mapping: dict[str, int | None] = {
        "song_name": None,
        "system": None,
        "song_number": None,
        "joysound_number": None,
        "dam_number": None,
        "artist_name": None,
        "work_name": None,
        "song_url": None,
        "youtube_url": None,
        "mv_type": None,
        "compatible_models": None,
        "added_by": None,
        "notes": None,
    }

    rules: list[tuple[str, list[str]]] = [
        ("joysound_number", ["joysound編號", "joysound", "js編號", "js"]),
        ("dam_number", ["dam編號", "dam", "リクエストno"]),
        ("song_number", ["編號", "選曲番号", "點歌編號", "number", "code", "no"]),
        ("song_name", ["曲名", "取名", "歌名", "歌曲名稱", "歌曲", "song_name", "song", "title"]),
        ("artist_name", ["歌手", "演唱者", "原唱", "artist", "singer"]),
        ("work_name", ["作品名", "作品", "主題", "動畫", "專輯", "出處", "work", "anime", "album", "tieup"]),
        ("mv_type", ["映像類型", "映像", "本人映像", "mvtype"]),
        ("compatible_models", ["支援機種", "機種", "models"]),
        ("youtube_url", ["youtube", "yt", "背景影片", "背景連結", "youtube網址"]),
        ("song_url", ["連結", "網址", "官網", "link", "url"]),
        ("system", ["系統", "點歌機", "機型", "system"]),
        ("added_by", ["點歌人", "點唱者", "加入者", "who", "added_by", "member"]),
        ("notes", ["備註", "note", "notes", "memo"]),
    ]

    used_indices: set[int] = set()
    norm_headers = [re.sub(r"[\s_\-/()（）]+", "", h.lower()) for h in headers]

    for field, keywords in rules:
        for idx, nh in enumerate(norm_headers):
            if idx in used_indices or not nh:
                continue
            if any(kw in nh for kw in keywords):
                mapping[field] = idx
                used_indices.add(idx)
                break

    # Fallback: if song_name wasn't matched, pick first non-empty column
    if mapping["song_name"] is None and headers:
        for idx in range(len(headers)):
            if idx not in used_indices:
                mapping["song_name"] = idx
                break

    return mapping


def parse_tabular_rows(raw_rows: list[list[str]]) -> dict[str, Any]:
    """Clean raw 2D rows into headers, data rows, and suggested column mapping."""
    cleaned = [
        [str(cell or "").strip() for cell in row]
        for row in raw_rows
        if any(str(cell or "").strip() for cell in row)
    ]
    if not cleaned:
        raise ValueError("試算表內容為空，沒有可匯入的資料列")

    headers = cleaned[0]
    data_rows = cleaned[1:] if len(cleaned) > 1 else []
    max_cols = max(len(headers), max((len(r) for r in data_rows), default=0))
    headers = headers + [f"欄位 {i + 1}" for i in range(len(headers), max_cols)]
    normalized_rows = [r + [""] * (max_cols - len(r)) for r in data_rows]

    return {
        "headers": headers,
        "rows": normalized_rows,
        "suggested_mapping": auto_map_columns(headers),
        "total_rows": len(normalized_rows),
    }


def parse_delimited_text(text: str) -> dict[str, Any]:
    """Parse CSV or TSV (e.g. copy-pasted directly from Google Sheets)."""
    content = text.lstrip("\ufeff").strip()
    if not content:
        raise ValueError("請貼上試算表內容或上傳 CSV 檔案")

    # Detect TSV vs CSV on first few lines
    sample = "\n".join(content.splitlines()[:5])
    delimiter = "\t" if sample.count("\t") >= max(1, sample.count(",")) else ","

    reader = csv.reader(io.StringIO(content), delimiter=delimiter)
    raw_rows = list(reader)
    return parse_tabular_rows(raw_rows)


async def fetch_google_sheet(
    url: str, sheet_title: str = ""
) -> dict[str, Any]:
    """Fetch a Google Sheet via OAuth Sheets API (if authorized) or public CSV export."""
    spreadsheet_id, gid = extract_spreadsheet_info(url)
    sheets_meta: list[dict[str, str]] = []

    # 1. Try authenticated Google Sheets API v4 if token exists
    creds = get_saved_credentials()
    if creds and creds.token:
        async with httpx.AsyncClient(timeout=15.0) as client:
            meta_resp = await client.get(
                f"https://sheets.googleapis.com/v4/spreadsheets/{spreadsheet_id}",
                params={"fields": "properties.title,sheets.properties(sheetId,title)"},
                headers={"Authorization": f"Bearer {creds.token}"},
            )
            if meta_resp.status_code == 200:
                meta = meta_resp.json()
                for s in meta.get("sheets", []):
                    props = s.get("properties", {})
                    sheets_meta.append(
                        {
                            "sheet_id": str(props.get("sheetId", "")),
                            "title": str(props.get("title", "")),
                        }
                    )
                target_title = sheet_title.strip()
                if not target_title and sheets_meta:
                    matched = next(
                        (s["title"] for s in sheets_meta if s["sheet_id"] == gid),
                        sheets_meta[0]["title"],
                    )
                    target_title = matched

                if target_title:
                    val_resp = await client.get(
                        f"https://sheets.googleapis.com/v4/spreadsheets/{spreadsheet_id}/values/{quote(target_title)}",
                        headers={"Authorization": f"Bearer {creds.token}"},
                    )
                    if val_resp.status_code == 200:
                        values = val_resp.json().get("values", [])
                        parsed = parse_tabular_rows(values)
                        parsed["spreadsheet_title"] = meta.get("properties", {}).get("title", "")
                        parsed["sheets"] = sheets_meta
                        parsed["active_sheet"] = target_title
                        parsed["source"] = "google_sheets_api"
                        return parsed

    # 2. Fallback: public / link-shared CSV export
    export_url = (
        f"https://docs.google.com/spreadsheets/d/{spreadsheet_id}/export"
        f"?format=csv&gid={quote(gid)}"
    )
    async with httpx.AsyncClient(
        timeout=15.0, headers={"User-Agent": USER_AGENT}, follow_redirects=True
    ) as client:
        resp = await client.get(export_url)
        final_url = str(resp.url)
        content_type = resp.headers.get("content-type", "").lower()
        if (
            resp.status_code in (401, 403)
            or "accounts.google.com" in final_url
            or "text/html" in content_type
        ):
            raise PermissionError(
                "此 Google 試算表目前為私人權限，無法直接讀取。您可以："
                "① 在 Google Sheets 右上角「共用」改為「知道連結的人皆可檢視」；"
                "② 或在試算表點「檔案 → 下載 → CSV」/ 直接全選複製貼上匯入；"
                "③ 或在右上角「雲端/分享設定」重新授權登入 Google 帳號。"
            )
        if resp.status_code != 200:
            raise ValueError(f"讀取 Google 試算表失敗 (HTTP {resp.status_code})")

        parsed = parse_delimited_text(resp.content.decode("utf-8", errors="replace"))
        parsed["spreadsheet_title"] = ""
        parsed["sheets"] = sheets_meta
        parsed["active_sheet"] = ""
        parsed["source"] = "csv_export"
        return parsed


def _infer_system(
    explicit_system: str,
    song_number: str,
    song_url: str,
    has_js_col: bool,
    has_dam_col: bool,
) -> str:
    sys_up = explicit_system.strip().upper()
    if "DAM" in sys_up:
        return "DAM"
    if "JOY" in sys_up or sys_up == "JS":
        return "JOYSOUND"
    if has_dam_col and not has_js_col:
        return "DAM"
    if has_js_col and not has_dam_col:
        return "JOYSOUND"
    u = song_url.lower()
    if "clubdam.com" in u:
        return "DAM"
    if "joysound.com" in u:
        return "JOYSOUND"
    if re.match(r"^\d{3,5}-\d{1,3}$", song_number.strip()):
        return "DAM"
    if re.match(r"^\d{4,8}$", song_number.strip()):
        return "JOYSOUND"
    return "JOYSOUND"


def build_import_items(
    rows: list[list[str]],
    mapping: dict[str, int | None],
    default_added_by: str,
) -> list[dict[str, str]]:
    """Transform mapped spreadsheet rows into normalized playlist items."""

    def cell(row: list[str], key: str) -> str:
        idx = mapping.get(key)
        if idx is None or idx < 0 or idx >= len(row):
            return ""
        return str(row[idx] or "").strip()

    items: list[dict[str, str]] = []
    for row in rows:
        song_name = cell(row, "song_name")
        if not song_name:
            continue
        artist_name = cell(row, "artist_name")
        work_name = cell(row, "work_name")
        song_url = cell(row, "song_url")
        youtube_url = cell(row, "youtube_url")
        mv_type = cell(row, "mv_type")
        compatible_models = cell(row, "compatible_models")
        added_by = cell(row, "added_by") or default_added_by
        notes = cell(row, "notes")
        explicit_sys = cell(row, "system")

        generic_no = cell(row, "song_number")
        js_no = cell(row, "joysound_number")
        dam_no = cell(row, "dam_number")

        # If both JOYSOUND and DAM columns exist and both are filled, emit or prioritize cleanly:
        if js_no and dam_no and not generic_no:
            items.append(
                {
                    "system": "JOYSOUND",
                    "song_name": song_name,
                    "artist_name": artist_name,
                    "song_number": js_no,
                    "work_name": work_name,
                    "song_url": song_url,
                    "mv_type": mv_type,
                    "compatible_models": compatible_models,
                    "youtube_url": youtube_url,
                    "added_by": added_by,
                    "notes": notes,
                }
            )
            items.append(
                {
                    "system": "DAM",
                    "song_name": song_name,
                    "artist_name": artist_name,
                    "song_number": dam_no,
                    "work_name": work_name,
                    "song_url": song_url,
                    "mv_type": mv_type,
                    "compatible_models": compatible_models,
                    "youtube_url": youtube_url,
                    "added_by": added_by,
                    "notes": notes,
                }
            )
            continue

        song_number = generic_no or js_no or dam_no
        system = _infer_system(
            explicit_sys,
            song_number,
            song_url,
            has_js_col=bool(js_no),
            has_dam_col=bool(dam_no),
        )
        items.append(
            {
                "system": system,
                "song_name": song_name,
                "artist_name": artist_name,
                "song_number": song_number,
                "work_name": work_name,
                "song_url": song_url,
                "mv_type": mv_type,
                "compatible_models": compatible_models,
                "youtube_url": youtube_url,
                "added_by": added_by,
                "notes": notes,
            }
        )

    return items
