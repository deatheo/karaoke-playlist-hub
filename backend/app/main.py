from __future__ import annotations

import asyncio
import csv
import io
import os
import uuid
from pathlib import Path
from typing import Any, Literal

from fastapi import FastAPI, File, HTTPException, Query, Request, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, HTMLResponse, JSONResponse, Response
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from .db import (
    DATA_DIR,
    DOWNLOADS_DIR,
    generate_room_code,
    get_conn,
    get_setting,
    hash_passcode,
    init_db,
    is_postgres,
    row_to_dict,
    set_setting,
    utc_now,
)
from .gdrive import (
    build_auth_url,
    disconnect_gdrive,
    exchange_code_for_token,
    get_gdrive_status,
    get_saved_credentials,
    upload_file_to_gdrive,
)
from .karaoke_search import (
    fetch_dam_song_detail,
    fetch_joysound_song_detail,
    fetch_joysound_title_songs,
    parse_karaoke_url,
    search_dam,
    search_joysound,
)
from .media_worker import create_media_job, inspect_youtube_video
from .rankings import CHART_CATEGORIES, get_rankings
from .sheet_import import build_import_items, fetch_google_sheet, parse_delimited_text
from .sheet_sync import (
    create_linked_spreadsheet,
    inspect_spreadsheet_for_link,
    sync_playlist_to_sheet,
)

app = FastAPI(title="KTV Sync Hub — JOYSOUND & DAM 歌單平台", version="1.0.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.on_event("startup")
def on_startup() -> None:
    init_db()
    # Mark any unfinished download jobs from a previous crashed/restarted container as failed
    with get_conn() as conn:
        conn.execute(
            """
            UPDATE media_jobs
            SET status = 'failed',
                status_message = '任務因伺服器重啟中斷',
                error_message = '伺服器重啟或重新部署，請重新點選下載'
            WHERE status IN ('pending', 'downloading', 'processing', 'uploading_drive')
            """
        )


# ---------- Pydantic Models ----------


class CreateRoomReq(BaseModel):
    name: str = Field(..., min_length=1, max_length=80)
    nickname: str = Field(..., min_length=1, max_length=40)
    passcode: str = Field(default="", max_length=40)
    drive_folder_id: str = Field(default="", max_length=120)
    local_drive_dir: str = Field(default="", max_length=300)


class JoinRoomReq(BaseModel):
    room_code: str = Field(..., min_length=2, max_length=20)
    nickname: str = Field(..., min_length=1, max_length=40)
    passcode: str = Field(default="", max_length=40)


class AddPlaylistItemReq(BaseModel):
    system: Literal["JOYSOUND", "DAM", "OTHER"] = "JOYSOUND"
    song_name: str = Field(..., min_length=1, max_length=200)
    artist_name: str = Field(default="", max_length=150)
    song_number: str = Field(default="", max_length=40)
    work_name: str = Field(default="", max_length=200)
    song_url: str = Field(default="", max_length=500)
    mv_type: str = Field(default="", max_length=60)
    compatible_models: str = Field(default="", max_length=400)
    added_by: str = Field(default="Guest", max_length=40)
    youtube_url: str = Field(default="", max_length=500)
    notes: str = Field(default="", max_length=300)


class UpdatePlaylistItemReq(BaseModel):
    song_name: str | None = None
    artist_name: str | None = None
    song_number: str | None = None
    work_name: str | None = None
    song_url: str | None = None
    mv_type: str | None = None
    compatible_models: str | None = None
    status: Literal["queued", "singing", "sung"] | None = None
    is_ordered: int | None = None
    youtube_url: str | None = None
    notes: str | None = None


class ReorderPlaylistReq(BaseModel):
    ordered_ids: list[str] = Field(..., min_length=1)


class ParseUrlReq(BaseModel):
    url: str = Field(..., min_length=5, max_length=600)


class ResolveRankingSongReq(BaseModel):
    system: Literal["JOYSOUND", "DAM"]
    navi_group_id: str = ""
    song_number: str = ""


class CreateMediaJobReq(BaseModel):
    youtube_url: str = Field(..., min_length=8, max_length=600)
    requested_by: str = Field(default="Guest", max_length=40)
    playlist_item_id: str = Field(default="", max_length=64)
    mute_audio: bool = True
    quality: Literal["720p", "1080p"] = "720p"
    start_time: str = Field(default="", max_length=20)
    end_time: str = Field(default="", max_length=20)
    upload_to_drive: bool = True
    drive_folder_id: str = Field(default="", max_length=120)
    local_drive_dir: str = Field(default="", max_length=300)


class InspectYoutubeReq(BaseModel):
    youtube_url: str = Field(..., min_length=8, max_length=600)


class DriveSettingsReq(BaseModel):
    google_client_id: str = ""
    google_client_secret: str = ""
    google_default_folder_id: str = ""
    default_local_drive_dir: str = ""
    youtube_cookies_txt: str = ""
    clear_youtube_cookies: bool = False


class PreviewSheetReq(BaseModel):
    url: str = Field(default="", max_length=1000)
    sheet_title: str = Field(default="", max_length=200)
    raw_text: str = Field(default="")


class CommitImportReq(BaseModel):
    rows: list[list[str]]
    mapping: dict[str, int | None]
    added_by: str = Field(default="Guest", max_length=40)
    skip_duplicates: bool = True


class LinkSheetReq(BaseModel):
    url: str = Field(..., min_length=10, max_length=1000)
    sheet_tab: str = Field(default="", max_length=200)


class CreateSheetReq(BaseModel):
    tab_title: str = Field(default="KTV歌單", max_length=100)


# ---------- Helpers ----------


def _get_room_or_404(room_code: str) -> dict[str, Any]:
    code = room_code.strip().upper()
    with get_conn() as conn:
        row = conn.execute("SELECT * FROM rooms WHERE code = ?", (code,)).fetchone()
    if not row:
        raise HTTPException(status_code=404, detail="找不到此房間代碼，請確認是否輸入正確")
    room = row_to_dict(row) or {}
    return {
        "code": room["code"],
        "name": room["name"],
        "has_passcode": bool(room.get("passcode_hash")),
        "drive_folder_id": room.get("drive_folder_id", ""),
        "local_drive_dir": room.get("local_drive_dir", ""),
        "sheet_id": room.get("sheet_id", ""),
        "sheet_tab": room.get("sheet_tab", "KTV歌單"),
        "sheet_url": room.get("sheet_url", ""),
        "created_by": room.get("created_by", "Host"),
        "created_at": room["created_at"],
    }


async def _auto_sync_room_sheet(room_code: str) -> None:
    try:
        room = _get_room_or_404(room_code)
        if not room.get("sheet_id") or get_saved_credentials() is None:
            return
        items = _list_room_playlist(room["code"])
        await sync_playlist_to_sheet(room["sheet_id"], room.get("sheet_tab", "KTV歌單"), items)
    except Exception:
        pass


def _schedule_sheet_sync(room_code: str) -> None:
    try:
        loop = asyncio.get_running_loop()
        loop.create_task(_auto_sync_room_sheet(room_code))
    except RuntimeError:
        pass


def _list_room_playlist(room_code: str) -> list[dict[str, Any]]:
    code = room_code.strip().upper()
    with get_conn() as conn:
        rows = conn.execute(
            """
            SELECT p.*,
                   m.status AS media_status,
                   m.progress AS media_progress,
                   m.status_message AS media_message,
                   m.video_title AS media_title,
                   m.local_filename AS media_filename,
                   m.file_size_bytes AS media_size_bytes,
                   m.local_drive_path AS media_local_drive_path,
                   m.gdrive_file_id AS media_gdrive_file_id,
                   m.gdrive_web_link AS media_gdrive_link,
                   m.mute_audio AS media_mute_audio
            FROM playlist_items p
            LEFT JOIN media_jobs m ON p.media_job_id = m.id
            WHERE p.room_code = ?
            ORDER BY p.sort_order ASC, p.created_at ASC
            """,
            (code,),
        ).fetchall()
    items = []
    for r in rows:
        d = row_to_dict(r) or {}
        if d.get("media_job_id") and d.get("media_filename"):
            d["download_url"] = f"/api/media/{d['media_job_id']}/download"
        else:
            d["download_url"] = ""
        items.append(d)
    return items


# ---------- Room Endpoints ----------


@app.get("/api/health")
def health() -> dict[str, str]:
    return {"status": "ok", "database": "postgres" if is_postgres() else "sqlite"}


@app.post("/api/rooms")
def create_room(req: CreateRoomReq) -> dict[str, Any]:
    with get_conn() as conn:
        code = generate_room_code()
        while conn.execute("SELECT 1 FROM rooms WHERE code = ?", (code,)).fetchone():
            code = generate_room_code()
        conn.execute(
            """
            INSERT INTO rooms (code, name, passcode_hash, drive_folder_id, local_drive_dir, created_by, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?)
            """,
            (
                code,
                req.name.strip(),
                hash_passcode(req.passcode.strip()),
                req.drive_folder_id.strip(),
                req.local_drive_dir.strip(),
                req.nickname.strip(),
                utc_now(),
            ),
        )
    return {
        "room": _get_room_or_404(code),
        "nickname": req.nickname.strip(),
    }


@app.post("/api/rooms/join")
def join_room(req: JoinRoomReq) -> dict[str, Any]:
    code = req.room_code.strip().upper()
    with get_conn() as conn:
        row = conn.execute("SELECT * FROM rooms WHERE code = ?", (code,)).fetchone()
    if not row:
        raise HTTPException(status_code=404, detail="找不到此房間代碼，請確認房號是否正確")
    room = row_to_dict(row) or {}
    expected_hash = room.get("passcode_hash", "")
    if expected_hash and hash_passcode(req.passcode.strip()) != expected_hash:
        raise HTTPException(status_code=403, detail="房間密碼錯誤，請向開房的朋友確認密碼")
    return {
        "room": _get_room_or_404(code),
        "nickname": req.nickname.strip(),
    }


@app.get("/api/rooms/{room_code}")
def get_room_info(room_code: str) -> dict[str, Any]:
    return {"room": _get_room_or_404(room_code)}


# ---------- Karaoke Search Endpoints ----------


@app.get("/api/search")
async def search_karaoke(
    q: str = Query(..., min_length=1, max_length=120),
    system: Literal["all", "joysound", "dam"] = "all",
    search_type: Literal["all", "song", "work", "artist"] = "all",
    limit: int = Query(20, ge=5, le=40),
    prefer_honnin: bool = True,
    only_honnin: bool = False,
) -> dict[str, Any]:
    if system == "joysound":
        js_res = await search_joysound(
            q,
            search_type=search_type,
            limit=limit,
            prefer_honnin=prefer_honnin,
            only_honnin=only_honnin,
        )
        return {
            "query": q,
            "system": system,
            "search_type": search_type,
            "songs": js_res["songs"],
            "works": js_res["works"],
        }
    if system == "dam":
        dam_res = await search_dam(
            q,
            search_type=search_type,
            limit=limit,
            prefer_honnin=prefer_honnin,
            only_honnin=only_honnin,
        )
        return {
            "query": q,
            "system": system,
            "search_type": search_type,
            "songs": dam_res["songs"],
            "works": [],
        }

    # Both systems concurrently
    import asyncio

    js_res, dam_res = await asyncio.gather(
        search_joysound(
            q,
            search_type=search_type,
            limit=limit,
            prefer_honnin=prefer_honnin,
            only_honnin=only_honnin,
        ),
        search_dam(
            q,
            search_type=search_type,
            limit=limit,
            prefer_honnin=prefer_honnin,
            only_honnin=only_honnin,
        ),
        return_exceptions=True,
    )
    js_songs = js_res["songs"] if isinstance(js_res, dict) else []
    js_works = js_res["works"] if isinstance(js_res, dict) else []
    dam_songs = dam_res["songs"] if isinstance(dam_res, dict) else []

    # Interleave JOYSOUND and DAM results for balanced preview
    combined: list[dict[str, Any]] = []
    max_len = max(len(js_songs), len(dam_songs))
    for i in range(max_len):
        if i < len(js_songs):
            combined.append(js_songs[i])
        if i < len(dam_songs):
            combined.append(dam_songs[i])

    if prefer_honnin and not only_honnin:
        combined.sort(
            key=lambda s: (
                0 if s.get("has_honnin_mv") else (1 if s.get("mv_type") else 2)
            )
        )

    return {
        "query": q,
        "system": system,
        "search_type": search_type,
        "songs": combined,
        "works": js_works,
    }


@app.get("/api/search/joysound/title/{title_id}")
async def get_joysound_work_songs(title_id: str, title: str = "") -> dict[str, Any]:
    return await fetch_joysound_title_songs(title_id, title_label=title)


@app.post("/api/parse-url")
async def parse_song_url(req: ParseUrlReq) -> dict[str, Any]:
    parsed = await parse_karaoke_url(req.url)
    if not parsed:
        raise HTTPException(
            status_code=400,
            detail="無法解析此網址，請貼上 JOYSOUND 歌曲頁或 DAM 歌曲頁連結，或改用手動新增",
        )
    return {"song": parsed}


# ---------- Rankings / Top 100 Charts Endpoints ----------


@app.get("/api/rankings/categories")
def ranking_categories() -> dict[str, Any]:
    return {"categories": CHART_CATEGORIES}


@app.get("/api/rankings")
async def get_karaoke_rankings(
    category: str = Query("overall"),
    source: Literal["combined", "joysound", "dam"] = "combined",
) -> dict[str, Any]:
    return await get_rankings(category=category, source=source)


@app.post("/api/rankings/resolve")
async def resolve_ranking_song(req: ResolveRankingSongReq) -> dict[str, Any]:
    if req.system == "JOYSOUND" and req.navi_group_id.strip():
        detail = await fetch_joysound_song_detail(req.navi_group_id.strip())
        if detail:
            return {"song": detail}
    if req.system == "DAM" and req.song_number.strip():
        detail = await fetch_dam_song_detail(req.song_number.strip())
        if detail:
            return {"song": detail}
    raise HTTPException(status_code=404, detail="找不到該曲目的詳細編號資訊")


# ---------- Playlist Endpoints ----------


@app.get("/api/rooms/{room_code}/playlist")
def get_playlist(room_code: str) -> dict[str, Any]:
    room = _get_room_or_404(room_code)
    items = _list_room_playlist(room_code)
    return {"room": room, "items": items}


@app.post("/api/rooms/{room_code}/playlist")
def add_playlist_item(room_code: str, req: AddPlaylistItemReq) -> dict[str, Any]:
    room = _get_room_or_404(room_code)
    item_id = str(uuid.uuid4())
    with get_conn() as conn:
        max_order_row = conn.execute(
            "SELECT COALESCE(MAX(sort_order), 0) AS m FROM playlist_items WHERE room_code = ?",
            (room["code"],),
        ).fetchone()
        next_order = int(max_order_row["m"]) + 1 if max_order_row else 1
        conn.execute(
            """
            INSERT INTO playlist_items (
                id, room_code, system, song_name, artist_name, song_number,
                work_name, song_url, mv_type, compatible_models, added_by, status, youtube_url, notes, sort_order, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'queued', ?, ?, ?, ?)
            """,
            (
                item_id,
                room["code"],
                req.system,
                req.song_name.strip(),
                req.artist_name.strip(),
                req.song_number.strip(),
                req.work_name.strip(),
                req.song_url.strip(),
                req.mv_type.strip(),
                req.compatible_models.strip(),
                req.added_by.strip() or "Guest",
                req.youtube_url.strip(),
                req.notes.strip(),
                next_order,
                utc_now(),
            ),
        )
    items = _list_room_playlist(room["code"])
    created = next((x for x in items if x["id"] == item_id), None)
    _schedule_sheet_sync(room["code"])
    return {"item": created}


@app.patch("/api/rooms/{room_code}/playlist/{item_id}")
def update_playlist_item(
    room_code: str, item_id: str, req: UpdatePlaylistItemReq
) -> dict[str, Any]:
    room = _get_room_or_404(room_code)
    updates: dict[str, Any] = {}
    for field in (
        "song_name",
        "artist_name",
        "song_number",
        "work_name",
        "song_url",
        "mv_type",
        "compatible_models",
        "status",
        "is_ordered",
        "youtube_url",
        "notes",
    ):
        val = getattr(req, field)
        if val is not None:
            if field == "is_ordered":
                updates[field] = 1 if val else 0
            else:
                updates[field] = val.strip() if isinstance(val, str) else val

    if not updates:
        raise HTTPException(status_code=400, detail="沒有需要更新的欄位")

    cols = ", ".join(f"{k} = ?" for k in updates.keys())
    vals = list(updates.values()) + [item_id, room["code"]]
    with get_conn() as conn:
        cur = conn.execute(
            f"UPDATE playlist_items SET {cols} WHERE id = ? AND room_code = ?",
            vals,
        )
        if cur.rowcount == 0:
            raise HTTPException(status_code=404, detail="找不到該筆歌單項目")
    items = _list_room_playlist(room["code"])
    updated = next((x for x in items if x["id"] == item_id), None)
    _schedule_sheet_sync(room["code"])
    return {"item": updated}


@app.delete("/api/rooms/{room_code}/playlist/{item_id}")
def delete_playlist_item(room_code: str, item_id: str) -> dict[str, str]:
    room = _get_room_or_404(room_code)
    with get_conn() as conn:
        cur = conn.execute(
            "DELETE FROM playlist_items WHERE id = ? AND room_code = ?",
            (item_id, room["code"]),
        )
        if cur.rowcount == 0:
            raise HTTPException(status_code=404, detail="找不到該筆歌單項目")
    _schedule_sheet_sync(room["code"])
    return {"status": "deleted"}


@app.post("/api/rooms/{room_code}/playlist/reorder")
def reorder_playlist(room_code: str, req: ReorderPlaylistReq) -> dict[str, Any]:
    room = _get_room_or_404(room_code)
    current = _list_room_playlist(room["code"])
    current_ids = [it["id"] for it in current]
    current_set = set(current_ids)

    final_order: list[str] = []
    seen: set[str] = set()
    for item_id in req.ordered_ids:
        if item_id in current_set and item_id not in seen:
            final_order.append(item_id)
            seen.add(item_id)
    for item_id in current_ids:
        if item_id not in seen:
            final_order.append(item_id)
            seen.add(item_id)

    with get_conn() as conn:
        for idx, item_id in enumerate(final_order, start=1):
            conn.execute(
                "UPDATE playlist_items SET sort_order = ? WHERE id = ? AND room_code = ?",
                (idx, item_id, room["code"]),
            )
    _schedule_sheet_sync(room["code"])
    return {"items": _list_room_playlist(room["code"])}


@app.post("/api/rooms/{room_code}/playlist/interleave")
def interleave_playlist_by_person(room_code: str) -> dict[str, Any]:
    """Reorder queued songs in round-robin order by person: A1, B1, C1, A2, B2, C2..."""
    room = _get_room_or_404(room_code)
    items = _list_room_playlist(room["code"])
    if not items:
        return {"items": []}

    singing = [it for it in items if it.get("status") == "singing"]
    queued = [it for it in items if it.get("status") == "queued"]
    sung = [it for it in items if it.get("status") == "sung"]

    person_order: list[str] = []
    buckets: dict[str, list[dict[str, Any]]] = {}
    for it in queued:
        person = str(it.get("added_by") or "Guest").strip() or "Guest"
        if person not in buckets:
            buckets[person] = []
            person_order.append(person)
        buckets[person].append(it)

    interleaved_queued: list[dict[str, Any]] = []
    while any(buckets[p] for p in person_order):
        for p in person_order:
            if buckets[p]:
                interleaved_queued.append(buckets[p].pop(0))

    final_items = singing + interleaved_queued + sung
    with get_conn() as conn:
        for idx, it in enumerate(final_items, start=1):
            conn.execute(
                "UPDATE playlist_items SET sort_order = ? WHERE id = ? AND room_code = ?",
                (idx, it["id"], room["code"]),
            )
    _schedule_sheet_sync(room["code"])
    return {"items": _list_room_playlist(room["code"])}


@app.get("/api/rooms/{room_code}/playlist/export.csv")
def export_playlist_csv(room_code: str) -> Response:
    room = _get_room_or_404(room_code)
    items = _list_room_playlist(room["code"])
    buf = io.StringIO()
    # Add UTF-8 BOM for Excel friendliness
    buf.write("\ufeff")
    writer = csv.writer(buf)
    writer.writerow(["曲名", "歌手", "系統", "編號", "映像類型", "支援機種", "作品名/主題", "點歌人", "連結", "YouTube背景連結", "Google Drive連結", "狀態", "已點播"])
    for it in items:
        writer.writerow(
            [
                it.get("song_name", ""),
                it.get("artist_name", ""),
                it.get("system", ""),
                it.get("song_number", ""),
                it.get("mv_type", ""),
                it.get("compatible_models", ""),
                it.get("work_name", ""),
                it.get("added_by", ""),
                it.get("song_url", ""),
                it.get("youtube_url", ""),
                it.get("media_gdrive_link", ""),
                it.get("status", ""),
                "已點播" if it.get("is_ordered") else "",
            ]
        )
    return Response(
        content=buf.getvalue(),
        media_type="text/csv; charset=utf-8",
        headers={
            "Content-Disposition": f'attachment; filename="{room["code"]}_playlist.csv"'
        },
    )


# ---------- Google Sheets / CSV Import Endpoints ----------


@app.post("/api/rooms/{room_code}/import/preview-sheet")
async def preview_sheet_import(room_code: str, req: PreviewSheetReq) -> dict[str, Any]:
    _get_room_or_404(room_code)
    if req.url.strip():
        try:
            return await fetch_google_sheet(req.url.strip(), sheet_title=req.sheet_title)
        except PermissionError as e:
            raise HTTPException(status_code=403, detail=str(e))
        except ValueError as e:
            raise HTTPException(status_code=400, detail=str(e))
    if req.raw_text.strip():
        try:
            return parse_delimited_text(req.raw_text)
        except ValueError as e:
            raise HTTPException(status_code=400, detail=str(e))
    raise HTTPException(status_code=400, detail="請輸入 Google 試算表網址或貼上表格內容")


@app.post("/api/rooms/{room_code}/import/preview-csv")
async def preview_csv_import(
    room_code: str, file: UploadFile = File(...)
) -> dict[str, Any]:
    _get_room_or_404(room_code)
    content = await file.read()
    try:
        text = content.decode("utf-8")
    except UnicodeDecodeError:
        text = content.decode("cp950", errors="replace")
    try:
        return parse_delimited_text(text)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))


@app.post("/api/rooms/{room_code}/import/commit")
def commit_sheet_import(room_code: str, req: CommitImportReq) -> dict[str, Any]:
    room = _get_room_or_404(room_code)
    items = build_import_items(
        rows=req.rows,
        mapping=req.mapping,
        default_added_by=req.added_by.strip() or "Guest",
    )
    if not items:
        raise HTTPException(status_code=400, detail="沒有找到可匯入的有效歌曲列（曲名不可為空）")

    imported_count = 0
    skipped_count = 0
    now = utc_now()

    with get_conn() as conn:
        existing_keys: set[tuple[str, str, str]] = set()
        if req.skip_duplicates:
            existing_rows = conn.execute(
                "SELECT song_name, system, song_number FROM playlist_items WHERE room_code = ?",
                (room["code"],),
            ).fetchall()
            for r in existing_rows:
                existing_keys.add(
                    (
                        str(r["song_name"]).strip().lower(),
                        str(r["system"]).strip().upper(),
                        str(r["song_number"]).strip(),
                    )
                )

        max_order_row = conn.execute(
            "SELECT COALESCE(MAX(sort_order), 0) AS m FROM playlist_items WHERE room_code = ?",
            (room["code"],),
        ).fetchone()
        next_order = int(max_order_row["m"]) + 1 if max_order_row else 1

        for it in items:
            key = (
                it["song_name"].strip().lower(),
                it["system"].strip().upper(),
                it["song_number"].strip(),
            )
            if req.skip_duplicates and key in existing_keys:
                skipped_count += 1
                continue
            existing_keys.add(key)

            item_id = str(uuid.uuid4())
            conn.execute(
                """
                INSERT INTO playlist_items (
                    id, room_code, system, song_name, artist_name, song_number,
                    work_name, song_url, mv_type, compatible_models, added_by, status, youtube_url, notes, sort_order, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'queued', ?, ?, ?, ?)
                """,
                (
                    item_id,
                    room["code"],
                    it["system"] if it["system"] in ("JOYSOUND", "DAM", "OTHER") else "JOYSOUND",
                    it["song_name"],
                    it["artist_name"],
                    it["song_number"],
                    it["work_name"],
                    it["song_url"],
                    it.get("mv_type", ""),
                    it.get("compatible_models", ""),
                    it["added_by"],
                    it["youtube_url"],
                    it["notes"],
                    next_order,
                    now,
                ),
            )
            next_order += 1
            imported_count += 1

    _schedule_sheet_sync(room["code"])
    return {
        "imported_count": imported_count,
        "skipped_count": skipped_count,
    }


# ---------- Google Sheets Persistent Sync Endpoints ----------


@app.post("/api/rooms/{room_code}/sheet-sync/create")
async def create_room_google_sheet(
    room_code: str, req: CreateSheetReq | None = None
) -> dict[str, Any]:
    room = _get_room_or_404(room_code)
    tab = (req.tab_title.strip() if req and req.tab_title.strip() else "KTV歌單")
    try:
        created = await create_linked_spreadsheet(room["name"], room["code"], tab_title=tab)
    except RuntimeError as e:
        raise HTTPException(status_code=400, detail=str(e))

    with get_conn() as conn:
        conn.execute(
            "UPDATE rooms SET sheet_id = ?, sheet_tab = ?, sheet_url = ? WHERE code = ?",
            (created["sheet_id"], created["sheet_tab"], created["sheet_url"], room["code"]),
        )
    items = _list_room_playlist(room["code"])
    await sync_playlist_to_sheet(created["sheet_id"], created["sheet_tab"], items)
    return {"room": _get_room_or_404(room["code"]), "synced_rows": len(items)}


@app.post("/api/rooms/{room_code}/sheet-sync/link")
async def link_room_google_sheet(room_code: str, req: LinkSheetReq) -> dict[str, Any]:
    room = _get_room_or_404(room_code)
    try:
        info = await inspect_spreadsheet_for_link(req.url, preferred_tab=req.sheet_tab)
    except PermissionError as e:
        raise HTTPException(status_code=403, detail=str(e))
    except (ValueError, RuntimeError) as e:
        raise HTTPException(status_code=400, detail=str(e))

    with get_conn() as conn:
        conn.execute(
            "UPDATE rooms SET sheet_id = ?, sheet_tab = ?, sheet_url = ? WHERE code = ?",
            (info["sheet_id"], info["sheet_tab"], info["sheet_url"], room["code"]),
        )
    return {"room": _get_room_or_404(room["code"]), "tabs": info["tabs"], "title": info["title"]}


@app.post("/api/rooms/{room_code}/sheet-sync/push")
async def push_room_to_google_sheet(room_code: str) -> dict[str, Any]:
    room = _get_room_or_404(room_code)
    if not room.get("sheet_id"):
        raise HTTPException(status_code=400, detail="此房間尚未綁定 Google Sheet")
    items = _list_room_playlist(room["code"])
    try:
        count = await sync_playlist_to_sheet(room["sheet_id"], room["sheet_tab"], items)
    except RuntimeError as e:
        raise HTTPException(status_code=400, detail=str(e))
    return {"synced_rows": count, "sheet_url": room["sheet_url"]}


@app.post("/api/rooms/{room_code}/sheet-sync/pull")
async def pull_room_from_google_sheet(
    room_code: str, added_by: str = "SheetSync"
) -> dict[str, Any]:
    room = _get_room_or_404(room_code)
    if not room.get("sheet_url"):
        raise HTTPException(status_code=400, detail="此房間尚未綁定 Google Sheet")
    try:
        parsed = await fetch_google_sheet(room["sheet_url"], sheet_title=room["sheet_tab"])
    except (PermissionError, ValueError) as e:
        raise HTTPException(status_code=400, detail=str(e))
    items = build_import_items(
        rows=parsed["rows"],
        mapping=parsed["suggested_mapping"],
        default_added_by=added_by,
    )
    imported_count = 0
    now = utc_now()
    with get_conn() as conn:
        existing_rows = conn.execute(
            "SELECT song_name, system, song_number FROM playlist_items WHERE room_code = ?",
            (room["code"],),
        ).fetchall()
        existing_keys = {
            (
                str(r["song_name"]).strip().lower(),
                str(r["system"]).strip().upper(),
                str(r["song_number"]).strip(),
            )
            for r in existing_rows
        }
        max_order_row = conn.execute(
            "SELECT COALESCE(MAX(sort_order), 0) AS m FROM playlist_items WHERE room_code = ?",
            (room["code"],),
        ).fetchone()
        next_order = int(max_order_row["m"]) + 1 if max_order_row else 1
        for it in items:
            key = (
                it["song_name"].strip().lower(),
                it["system"].strip().upper(),
                it["song_number"].strip(),
            )
            if key in existing_keys:
                continue
            existing_keys.add(key)
            conn.execute(
                """
                INSERT INTO playlist_items (
                    id, room_code, system, song_name, artist_name, song_number,
                    work_name, song_url, mv_type, compatible_models, added_by, status, youtube_url, notes, sort_order, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'queued', ?, ?, ?, ?)
                """,
                (
                    str(uuid.uuid4()),
                    room["code"],
                    it["system"] if it["system"] in ("JOYSOUND", "DAM", "OTHER") else "JOYSOUND",
                    it["song_name"],
                    it["artist_name"],
                    it["song_number"],
                    it["work_name"],
                    it["song_url"],
                    it.get("mv_type", ""),
                    it.get("compatible_models", ""),
                    it["added_by"],
                    it["youtube_url"],
                    it["notes"],
                    next_order,
                    now,
                ),
            )
            next_order += 1
            imported_count += 1
    return {"imported_count": imported_count}


@app.delete("/api/rooms/{room_code}/sheet-sync")
def unlink_room_google_sheet(room_code: str) -> dict[str, Any]:
    room = _get_room_or_404(room_code)
    with get_conn() as conn:
        conn.execute(
            "UPDATE rooms SET sheet_id = '', sheet_tab = 'KTV歌單', sheet_url = '' WHERE code = ?",
            (room["code"],),
        )
    return {"room": _get_room_or_404(room["code"])}


# ---------- Media / YouTube Download & Google Drive Endpoints ----------


@app.get("/api/rooms/{room_code}/media")
def list_media_jobs(room_code: str) -> dict[str, Any]:
    room = _get_room_or_404(room_code)
    with get_conn() as conn:
        rows = conn.execute(
            "SELECT * FROM media_jobs WHERE room_code = ? ORDER BY created_at DESC",
            (room["code"],),
        ).fetchall()
    jobs = []
    for r in rows:
        d = row_to_dict(r) or {}
        d["download_url"] = (
            f"/api/media/{d['id']}/download" if d.get("local_filename") else ""
        )
        jobs.append(d)
    return {"jobs": jobs}


@app.post("/api/media/inspect-youtube")
async def inspect_youtube_endpoint(req: InspectYoutubeReq) -> dict[str, Any]:
    if "youtube.com" not in req.youtube_url and "youtu.be" not in req.youtube_url:
        raise HTTPException(status_code=400, detail="請輸入有效的 YouTube 網址")
    try:
        return await asyncio.to_thread(inspect_youtube_video, req.youtube_url)
    except RuntimeError as e:
        raise HTTPException(status_code=400, detail=str(e))


@app.post("/api/rooms/{room_code}/media")
async def start_media_download(room_code: str, req: CreateMediaJobReq) -> dict[str, Any]:
    room = _get_room_or_404(room_code)
    if "youtube.com" not in req.youtube_url and "youtu.be" not in req.youtube_url:
        raise HTTPException(
            status_code=400,
            detail="請輸入有效的 YouTube 網址（youtube.com 或 youtu.be）",
        )
    try:
        job = create_media_job(
            room_code=room["code"],
            youtube_url=req.youtube_url,
            requested_by=req.requested_by,
            playlist_item_id=req.playlist_item_id,
            mute_audio=req.mute_audio,
            quality=req.quality,
            start_time=req.start_time,
            end_time=req.end_time,
            upload_to_drive=req.upload_to_drive,
            drive_folder_id=req.drive_folder_id or room.get("drive_folder_id", ""),
            local_drive_dir=req.local_drive_dir or room.get("local_drive_dir", ""),
        )
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    return {"job": job}


@app.get("/api/media/{job_id}/download")
def download_media_file(job_id: str) -> FileResponse:
    with get_conn() as conn:
        row = conn.execute("SELECT * FROM media_jobs WHERE id = ?", (job_id,)).fetchone()
    if not row:
        raise HTTPException(status_code=404, detail="找不到該下載任務")
    job = row_to_dict(row) or {}
    filename = job.get("local_filename") or ""
    file_path = DOWNLOADS_DIR / filename
    if not filename or not file_path.exists():
        raise HTTPException(status_code=404, detail="檔案尚未完成或已被清除")
    return FileResponse(
        path=str(file_path),
        media_type="video/mp4",
        filename=filename,
    )


@app.post("/api/media/{job_id}/upload-drive")
def retry_upload_drive(job_id: str) -> dict[str, Any]:
    with get_conn() as conn:
        row = conn.execute("SELECT * FROM media_jobs WHERE id = ?", (job_id,)).fetchone()
    if not row:
        raise HTTPException(status_code=404, detail="找不到該下載任務")
    job = row_to_dict(row) or {}
    filename = job.get("local_filename") or ""
    file_path = DOWNLOADS_DIR / filename
    if not filename or not file_path.exists():
        raise HTTPException(status_code=404, detail="找不到本機 MP4 檔案，無法上傳")
    if get_saved_credentials() is None:
        raise HTTPException(status_code=400, detail="尚未連結 Google Drive，請先於雲端設定登入")

    res = upload_file_to_gdrive(file_path, filename)
    with get_conn() as conn:
        conn.execute(
            "UPDATE media_jobs SET gdrive_file_id = ?, gdrive_web_link = ?, status_message = ? WHERE id = ?",
            (res["file_id"], res["web_link"], "已手動上傳至 Google Drive", job_id),
        )
    return {"gdrive_file_id": res["file_id"], "gdrive_web_link": res["web_link"]}


# ---------- Google Drive OAuth & Settings Endpoints ----------


@app.get("/api/gdrive/status")
def gdrive_status() -> dict[str, Any]:
    return get_gdrive_status()


@app.post("/api/gdrive/settings")
def update_gdrive_settings(req: DriveSettingsReq) -> dict[str, Any]:
    if req.google_client_id.strip():
        set_setting("google_client_id", req.google_client_id.strip())
    if req.google_client_secret.strip():
        set_setting("google_client_secret", req.google_client_secret.strip())
    set_setting("google_default_folder_id", req.google_default_folder_id.strip())
    set_setting("default_local_drive_dir", req.default_local_drive_dir.strip())
    if req.clear_youtube_cookies:
        set_setting("youtube_cookies_txt", "")
        cookie_file = DATA_DIR / "youtube_cookies.txt"
        cookie_file.unlink(missing_ok=True)
    elif req.youtube_cookies_txt.strip():
        set_setting("youtube_cookies_txt", req.youtube_cookies_txt.strip())
    return get_gdrive_status()


def _resolve_redirect_uri(request: Request) -> str:
    env_uri = os.environ.get("GOOGLE_REDIRECT_URI", "").strip()
    if env_uri:
        return env_uri
    uri = str(request.url_for("gdrive_oauth_callback"))
    fwd_proto = request.headers.get("x-forwarded-proto", "").lower()
    if fwd_proto == "https" and uri.startswith("http://"):
        uri = "https://" + uri[len("http://"):]
    return uri


@app.get("/api/gdrive/auth-url")
def gdrive_auth_url(request: Request) -> dict[str, str]:
    redirect_uri = _resolve_redirect_uri(request)
    try:
        url = build_auth_url(redirect_uri=redirect_uri)
        return {"auth_url": url, "redirect_uri": redirect_uri}
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))


@app.get("/api/gdrive/callback", name="gdrive_oauth_callback")
def gdrive_oauth_callback(
    request: Request, code: str = "", error: str = "", state: str = ""
) -> HTMLResponse:
    if error:
        return HTMLResponse(
            f"<html><body style='font-family:sans-serif;padding:24px;'><h3>授權取消或失敗：{error}</h3><p>請關閉此視窗並重試。</p></body></html>",
            status_code=400,
        )
    if not code:
        return HTMLResponse("Missing code", status_code=400)
    redirect_uri = _resolve_redirect_uri(request)
    try:
        user = exchange_code_for_token(code=code, redirect_uri=redirect_uri, state=state)
        email = user.get("emailAddress", "")
        return HTMLResponse(
            f"""
            <html>
              <body style="font-family: system-ui, sans-serif; background:#0f172a; color:#f8fafc; display:flex; align-items:center; justify-content:center; height:100vh; margin:0;">
                <div style="text-align:center; padding:32px; background:#1e293b; border-radius:16px; border:1px solid #334155;">
                  <h2>✅ Google Drive 連結成功</h2>
                  <p>已登入帳號：{email}</p>
                  <p style="color:#94a3b8;">可以關閉此分頁並回到點歌平台了</p>
                  <script>
                    if (window.opener) {{
                      window.opener.postMessage({{ type: "gdrive-connected", email: "{email}" }}, "*");
                      setTimeout(() => window.close(), 1200);
                    }}
                  </script>
                </div>
              </body>
            </html>
            """
        )
    except Exception as exc:
        return HTMLResponse(f"OAuth 交換 Token 失敗：{exc}", status_code=500)


@app.post("/api/gdrive/disconnect")
def gdrive_disconnect() -> dict[str, Any]:
    disconnect_gdrive()
    return get_gdrive_status()


# ---------- Serve Built Frontend ----------

FRONTEND_DIST = Path(__file__).resolve().parent.parent.parent / "frontend" / "dist"
if FRONTEND_DIST.exists():
    assets_dir = FRONTEND_DIST / "assets"
    if assets_dir.exists():
        app.mount("/assets", StaticFiles(directory=str(assets_dir)), name="assets")

    @app.get("/{full_path:path}")
    def serve_spa(full_path: str) -> FileResponse:
        if full_path.startswith("api/"):
            raise HTTPException(status_code=404, detail="API endpoint not found")
        candidate = FRONTEND_DIST / full_path
        if full_path and candidate.exists() and candidate.is_file():
            return FileResponse(str(candidate))
        return FileResponse(str(FRONTEND_DIST / "index.html"))
