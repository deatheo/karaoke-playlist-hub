from __future__ import annotations

import hashlib
import os
import secrets
import sqlite3
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Iterator

BASE_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = Path(os.environ.get("KARAOKE_DATA_DIR", str(BASE_DIR / "data")))
DOWNLOADS_DIR = DATA_DIR / "downloads"
DB_PATH = DATA_DIR / "karaoke.db"


def utc_now() -> str:
    return datetime.now(timezone.utc).isoformat()


def hash_passcode(passcode: str) -> str:
    if not passcode:
        return ""
    return hashlib.sha256(passcode.encode("utf-8")).hexdigest()


def ensure_dirs() -> None:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    DOWNLOADS_DIR.mkdir(parents=True, exist_ok=True)


@contextmanager
def get_conn() -> Iterator[sqlite3.Connection]:
    ensure_dirs()
    conn = sqlite3.connect(str(DB_PATH), check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON;")
    try:
        yield conn
        conn.commit()
    finally:
        conn.close()


def init_db() -> None:
    with get_conn() as conn:
        conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS rooms (
                code TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                passcode_hash TEXT NOT NULL DEFAULT '',
                drive_folder_id TEXT NOT NULL DEFAULT '',
                local_drive_dir TEXT NOT NULL DEFAULT '',
                sheet_id TEXT NOT NULL DEFAULT '',
                sheet_tab TEXT NOT NULL DEFAULT 'KTV歌單',
                sheet_url TEXT NOT NULL DEFAULT '',
                created_by TEXT NOT NULL DEFAULT 'Host',
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS playlist_items (
                id TEXT PRIMARY KEY,
                room_code TEXT NOT NULL,
                system TEXT NOT NULL CHECK(system IN ('JOYSOUND', 'DAM', 'OTHER')),
                song_name TEXT NOT NULL,
                artist_name TEXT NOT NULL DEFAULT '',
                song_number TEXT NOT NULL DEFAULT '',
                work_name TEXT NOT NULL DEFAULT '',
                song_url TEXT NOT NULL DEFAULT '',
                mv_type TEXT NOT NULL DEFAULT '',
                compatible_models TEXT NOT NULL DEFAULT '',
                added_by TEXT NOT NULL DEFAULT 'Guest',
                status TEXT NOT NULL DEFAULT 'queued' CHECK(status IN ('queued', 'singing', 'sung')),
                youtube_url TEXT NOT NULL DEFAULT '',
                media_job_id TEXT NOT NULL DEFAULT '',
                notes TEXT NOT NULL DEFAULT '',
                sort_order INTEGER NOT NULL DEFAULT 0,
                created_at TEXT NOT NULL,
                FOREIGN KEY (room_code) REFERENCES rooms(code) ON DELETE CASCADE
            );

            CREATE INDEX IF NOT EXISTS idx_playlist_room ON playlist_items(room_code, sort_order, created_at);

            CREATE TABLE IF NOT EXISTS media_jobs (
                id TEXT PRIMARY KEY,
                room_code TEXT NOT NULL,
                playlist_item_id TEXT NOT NULL DEFAULT '',
                youtube_url TEXT NOT NULL,
                video_title TEXT NOT NULL DEFAULT '',
                requested_by TEXT NOT NULL DEFAULT 'Guest',
                mute_audio INTEGER NOT NULL DEFAULT 1,
                quality TEXT NOT NULL DEFAULT '720p',
                status TEXT NOT NULL DEFAULT 'pending',
                progress INTEGER NOT NULL DEFAULT 0,
                status_message TEXT NOT NULL DEFAULT '',
                local_filename TEXT NOT NULL DEFAULT '',
                file_size_bytes INTEGER NOT NULL DEFAULT 0,
                local_drive_path TEXT NOT NULL DEFAULT '',
                gdrive_file_id TEXT NOT NULL DEFAULT '',
                gdrive_web_link TEXT NOT NULL DEFAULT '',
                error_message TEXT NOT NULL DEFAULT '',
                created_at TEXT NOT NULL,
                FOREIGN KEY (room_code) REFERENCES rooms(code) ON DELETE CASCADE
            );

            CREATE INDEX IF NOT EXISTS idx_media_room ON media_jobs(room_code, created_at DESC);

            CREATE TABLE IF NOT EXISTS app_settings (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL DEFAULT ''
            );
            """
        )
        # Safe migrations for existing databases
        room_cols = {r["name"] for r in conn.execute("PRAGMA table_info(rooms)").fetchall()}
        if "sheet_id" not in room_cols:
            conn.execute("ALTER TABLE rooms ADD COLUMN sheet_id TEXT NOT NULL DEFAULT ''")
        if "sheet_tab" not in room_cols:
            conn.execute("ALTER TABLE rooms ADD COLUMN sheet_tab TEXT NOT NULL DEFAULT 'KTV歌單'")
        if "sheet_url" not in room_cols:
            conn.execute("ALTER TABLE rooms ADD COLUMN sheet_url TEXT NOT NULL DEFAULT ''")

        cols = {r["name"] for r in conn.execute("PRAGMA table_info(playlist_items)").fetchall()}
        if "mv_type" not in cols:
            conn.execute("ALTER TABLE playlist_items ADD COLUMN mv_type TEXT NOT NULL DEFAULT ''")
        if "compatible_models" not in cols:
            conn.execute("ALTER TABLE playlist_items ADD COLUMN compatible_models TEXT NOT NULL DEFAULT ''")


def generate_room_code() -> str:
    alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
    suffix = "".join(secrets.choice(alphabet) for _ in range(4))
    return f"KTV-{suffix}"


def row_to_dict(row: sqlite3.Row | None) -> dict[str, Any] | None:
    if row is None:
        return None
    return {k: row[k] for k in row.keys()}


def get_setting(key: str, default: str = "") -> str:
    with get_conn() as conn:
        row = conn.execute("SELECT value FROM app_settings WHERE key = ?", (key,)).fetchone()
        return row["value"] if row else default


def set_setting(key: str, value: str) -> None:
    with get_conn() as conn:
        conn.execute(
            "INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            (key, value),
        )
