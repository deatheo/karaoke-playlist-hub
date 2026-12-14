from __future__ import annotations

import asyncio
import base64
import os
import re
import shutil
import subprocess
import time
import uuid
from pathlib import Path
from typing import Any

import yt_dlp
from yt_dlp.utils import download_range_func

from .db import DATA_DIR, DOWNLOADS_DIR, get_conn, get_setting, row_to_dict, utc_now
from .gdrive import get_saved_credentials, upload_file_to_gdrive


def resolve_youtube_cookiefile() -> Path | None:
    """Resolve YouTube Netscape cookies.txt from settings, file, or env vars."""
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    cookie_path = DATA_DIR / "youtube_cookies.txt"

    raw_txt = get_setting("youtube_cookies_txt").strip() or os.environ.get("YOUTUBE_COOKIES_TXT", "").strip()
    if raw_txt:
        cookie_path.write_text(raw_txt + "\n", encoding="utf-8")
        return cookie_path

    b64 = os.environ.get("YOUTUBE_COOKIES_B64", "").strip()
    if b64:
        try:
            decoded = base64.b64decode(b64).decode("utf-8")
            if decoded.strip():
                cookie_path.write_text(decoded, encoding="utf-8")
                return cookie_path
        except Exception:
            pass

    if cookie_path.exists() and cookie_path.stat().st_size > 0:
        return cookie_path
    return None


def _sanitize_filename(name: str, max_bytes: int = 150) -> str:
    cleaned = re.sub(r'[\\/:*?"<>|\x00-\x1f]+', "_", name).strip()
    out_chars: list[str] = []
    byte_len = 0
    for ch in cleaned:
        ch_bytes = len(ch.encode("utf-8"))
        if byte_len + ch_bytes > max_bytes:
            break
        out_chars.append(ch)
        byte_len += ch_bytes
    result = "".join(out_chars).strip("._ ")
    return result or "karaoke_bg"


def _update_job(job_id: str, **fields: Any) -> None:
    if not fields:
        return
    cols = ", ".join(f"{k} = ?" for k in fields.keys())
    vals = list(fields.values()) + [job_id]
    with get_conn() as conn:
        conn.execute(f"UPDATE media_jobs SET {cols} WHERE id = ?", vals)


def parse_time_to_seconds(val: str) -> float | None:
    """Parse 'MM:SS', 'HH:MM:SS', or numeric seconds string into float seconds."""
    s = (val or "").strip()
    if not s:
        return None
    if re.fullmatch(r"\d+(?:\.\d+)?", s):
        return float(s)
    parts = s.split(":")
    if len(parts) not in (2, 3):
        raise ValueError(f"時間格式錯誤：「{val}」，請使用 分:秒（例如 14:30）或秒數")
    try:
        nums = [float(p) for p in parts]
    except ValueError as exc:
        raise ValueError(f"時間格式錯誤：「{val}」，請使用 分:秒（例如 14:30）") from exc
    if len(nums) == 2:
        return nums[0] * 60 + nums[1]
    return nums[0] * 3600 + nums[1] * 60 + nums[2]


def format_seconds_label(sec: float | int | None) -> str:
    if sec is None:
        return ""
    total = int(round(float(sec)))
    h, rem = divmod(total, 3600)
    m, s = divmod(rem, 60)
    if h > 0:
        return f"{h}:{m:02d}:{s:02d}"
    return f"{m}:{s:02d}"


def inspect_youtube_video(youtube_url: str) -> dict[str, Any]:
    """Fetch title, duration, and chapters without downloading the video."""
    opts: dict[str, Any] = {"quiet": True, "no_warnings": True, "noplaylist": True}
    js_runtimes: dict[str, dict[str, Any]] = {}
    if shutil.which("deno"):
        js_runtimes["deno"] = {}
    if shutil.which("node"):
        js_runtimes["node"] = {}
    if js_runtimes:
        opts["js_runtimes"] = js_runtimes
    cookiefile = resolve_youtube_cookiefile()
    if cookiefile:
        opts["cookiefile"] = str(cookiefile)

    try:
        with yt_dlp.YoutubeDL(opts) as ydl:
            info = ydl.extract_info(youtube_url.strip(), download=False)
    except Exception as exc:
        err_str = str(exc)
        if "not a bot" in err_str.lower() or "sign in to confirm" in err_str.lower():
            raise RuntimeError("YouTube 要求登入驗證，請先於「雲端/分享設定」貼上 YouTube cookies.txt") from exc
        raise RuntimeError(f"無法讀取影片資訊：{err_str[:220]}") from exc

    chapters = []
    for ch in info.get("chapters") or []:
        st = ch.get("start_time")
        et = ch.get("end_time")
        chapters.append(
            {
                "title": str(ch.get("title") or "章節"),
                "start_time": st,
                "end_time": et,
                "start_label": format_seconds_label(st),
                "end_label": format_seconds_label(et),
            }
        )
    return {
        "title": str(info.get("title") or ""),
        "duration": info.get("duration") or 0,
        "duration_label": format_seconds_label(info.get("duration")),
        "chapters": chapters,
    }


def create_media_job(
    room_code: str,
    youtube_url: str,
    requested_by: str,
    playlist_item_id: str = "",
    mute_audio: bool = True,
    quality: str = "720p",
    start_time: str = "",
    end_time: str = "",
    upload_to_drive: bool = True,
    drive_folder_id: str = "",
    local_drive_dir: str = "",
) -> dict[str, Any]:
    start_sec = parse_time_to_seconds(start_time)
    end_sec = parse_time_to_seconds(end_time)
    if start_sec is not None and end_sec is not None and end_sec <= start_sec:
        raise ValueError("結束時間必須大於開始時間")

    job_id = str(uuid.uuid4())
    now = utc_now()
    with get_conn() as conn:
        conn.execute(
            """
            INSERT INTO media_jobs (
                id, room_code, playlist_item_id, youtube_url, requested_by,
                mute_audio, quality, start_time, end_time, status, progress, status_message, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', 0, '排隊等待下載中...', ?)
            """,
            (
                job_id,
                room_code,
                playlist_item_id,
                youtube_url.strip(),
                requested_by.strip() or "Guest",
                1 if mute_audio else 0,
                quality,
                start_time.strip(),
                end_time.strip(),
                now,
            ),
        )
        if playlist_item_id:
            conn.execute(
                "UPDATE playlist_items SET youtube_url = ?, media_job_id = ? WHERE id = ? AND room_code = ?",
                (youtube_url.strip(), job_id, playlist_item_id, room_code),
            )
        row = conn.execute("SELECT * FROM media_jobs WHERE id = ?", (job_id,)).fetchone()
    job = row_to_dict(row) or {}
    asyncio.create_task(
        _run_media_pipeline(
            job_id=job_id,
            upload_to_drive=upload_to_drive,
            drive_folder_id=drive_folder_id,
            local_drive_dir=local_drive_dir,
        )
    )
    return job


def _probe_video_audio_codecs(file_path: Path) -> tuple[str, str]:
    ffprobe_bin = shutil.which("ffprobe")
    if not ffprobe_bin:
        return "", ""
    try:
        v_codec = ""
        a_codec = ""
        proc = subprocess.run(
            [
                ffprobe_bin,
                "-v",
                "error",
                "-show_entries",
                "stream=codec_type,codec_name",
                "-of",
                "csv=p=0",
                str(file_path),
            ],
            capture_output=True,
            text=True,
            timeout=15,
        )
        for ln in proc.stdout.splitlines():
            parts = [p.strip() for p in ln.split(",")]
            if len(parts) == 2:
                name, ctype = parts
                if ctype == "video" and not v_codec:
                    v_codec = name.lower()
                elif ctype == "audio" and not a_codec:
                    a_codec = name.lower()
        return v_codec, a_codec
    except Exception:
        return "", ""


def _download_youtube_sync(
    job_id: str,
    youtube_url: str,
    quality: str,
    mute_audio: bool,
    start_time: str = "",
    end_time: str = "",
) -> tuple[Path, str, str]:
    """Download YouTube video as JOYSOUND-friendly H.264/AAC MP4 using yt-dlp + ffmpeg."""
    height = 1080 if quality == "1080p" else 720
    temp_stem = DOWNLOADS_DIR / f"{job_id}_raw"
    last_progress = {"ts": 0.0, "pct": -1}

    def progress_hook(d: dict[str, Any]) -> None:
        status = d.get("status")
        if status == "downloading":
            total = d.get("total_bytes") or d.get("total_bytes_estimate") or 0
            downloaded = d.get("downloaded_bytes") or 0
            frag_idx = d.get("fragment_index") or 0
            frag_cnt = d.get("fragment_count") or 0
            if total > 0:
                pct = int(max(6, min(75, (downloaded / total) * 75)))
            elif frag_cnt > 0:
                pct = int(max(6, min(75, (frag_idx / frag_cnt) * 75)))
            else:
                pct = 25

            now = time.monotonic()
            if pct >= last_progress["pct"] + 4 or (now - last_progress["ts"]) >= 2.5:
                last_progress["ts"] = now
                last_progress["pct"] = pct
                _update_job(
                    job_id,
                    status="downloading",
                    progress=pct,
                    status_message=f"正在下載 YouTube 影片 ({pct}%)...",
                )
        elif status == "finished":
            _update_job(
                job_id,
                status="processing",
                progress=78,
                status_message="下載完成，正在轉換為 JOYSOUND 相容 MP4...",
            )

    fmt = (
        f"bv*[height<={height}][vcodec^=avc1][protocol^=http]+ba[acodec^=mp4a][protocol^=http]/"
        f"bv*[height<={height}][ext=mp4]+ba[ext=m4a]/"
        f"bv*[height<={height}][vcodec^=avc1]+ba/"
        f"bv*[height<={height}]+ba/"
        f"b[height<={height}]/"
        f"bv*+ba/b"
    )

    js_runtimes: dict[str, dict[str, Any]] = {}
    if shutil.which("deno"):
        js_runtimes["deno"] = {}
    if shutil.which("node"):
        js_runtimes["node"] = {}

    ydl_opts: dict[str, Any] = {
        "format": fmt,
        "outtmpl": f"{temp_stem}.%(ext)s",
        "merge_output_format": "mp4",
        "noplaylist": True,
        "quiet": True,
        "no_warnings": True,
        "socket_timeout": 20,
        "retries": 3,
        "fragment_retries": 3,
        "progress_hooks": [progress_hook],
        "remote_components": ["ejs:github"],
    }
    if js_runtimes:
        ydl_opts["js_runtimes"] = js_runtimes

    start_sec = parse_time_to_seconds(start_time)
    end_sec = parse_time_to_seconds(end_time)
    if start_sec is not None or end_sec is not None:
        s_val = start_sec if start_sec is not None else 0.0
        e_val = end_sec if end_sec is not None else float("inf")
        ydl_opts["download_ranges"] = download_range_func(None, [(s_val, e_val)])

    cookiefile = resolve_youtube_cookiefile()
    if cookiefile:
        ydl_opts["cookiefile"] = str(cookiefile)
    else:
        browser = os.environ.get("YOUTUBE_COOKIES_BROWSER", "").strip()
        if browser:
            ydl_opts["cookiesfrombrowser"] = (browser,)

    print(f"[media:{job_id[:8]}] Starting yt-dlp download: {youtube_url}", flush=True)
    try:
        with yt_dlp.YoutubeDL(ydl_opts) as ydl:
            info = ydl.extract_info(youtube_url, download=True)
            title = str(info.get("title") or "karaoke_background")
    except Exception as exc:
        err_str = str(exc)
        if "requested format is not available" in err_str.lower():
            fallback_opts = {**ydl_opts, "format": "b/bv*+ba/bv*/best"}
            with yt_dlp.YoutubeDL(fallback_opts) as ydl:
                info = ydl.extract_info(youtube_url, download=True)
                title = str(info.get("title") or "karaoke_background")
        elif "not a bot" in err_str.lower() or "sign in to confirm" in err_str.lower():
            raise RuntimeError(
                "YouTube 要求登入驗證（機器人防護）。請點右上角「雲端/分享設定」貼上 YouTube cookies.txt，"
                "或在啟動時設定 YOUTUBE_COOKIES_B64 / YOUTUBE_COOKIES_BROWSER 環境變數。"
            ) from exc
        else:
            raise

    raw_candidates = sorted(DOWNLOADS_DIR.glob(f"{job_id}_raw.*"))
    if not raw_candidates:
        raise RuntimeError("yt-dlp 未產生輸出檔案")
    raw_file = raw_candidates[0]

    safe_title = _sanitize_filename(title)
    clip_tag = "_clip" if (start_sec is not None or end_sec is not None) else ""
    suffix = f"{clip_tag}_bg_mute" if mute_audio else f"{clip_tag}_bg"
    final_filename = f"{safe_title}_{job_id[:6]}{suffix}.mp4"
    final_path = DOWNLOADS_DIR / final_filename

    ffmpeg_bin = shutil.which("ffmpeg")
    if ffmpeg_bin:
        v_codec, a_codec = _probe_video_audio_codecs(raw_file)
        is_h264 = v_codec == "h264"
        _update_job(
            job_id,
            status="processing",
            progress=82,
            video_title=title,
            status_message=(
                "正在快速封裝為靜音 H.264 MP4..."
                if (mute_audio and is_h264)
                else (
                    "正在使用 FFmpeg 製作靜音背景 MP4..."
                    if mute_audio
                    else "正在封裝為 JOYSOUND 相容 MP4..."
                )
            ),
        )
        cmd = [ffmpeg_bin, "-y", "-i", str(raw_file)]
        if is_h264:
            cmd.extend(["-c:v", "copy"])
        else:
            cmd.extend(
                [
                    "-c:v",
                    "libx264",
                    "-preset",
                    "ultrafast",
                    "-threads",
                    "1",
                    "-crf",
                    "24",
                    "-pix_fmt",
                    "yuv420p",
                ]
            )
        if mute_audio:
            cmd.append("-an")
        elif a_codec in ("aac", "mp3"):
            cmd.extend(["-c:a", "copy"])
        else:
            cmd.extend(["-c:a", "aac", "-b:a", "192k"])
        cmd.extend(["-movflags", "+faststart", str(final_path)])

        print(f"[media:{job_id[:8]}] Running ffmpeg (v={v_codec}, a={a_codec}, mute={mute_audio})", flush=True)
        proc = subprocess.run(cmd, capture_output=True, text=True, timeout=300)
        if proc.returncode != 0 or not final_path.exists():
            shutil.move(str(raw_file), str(final_path))
        else:
            raw_file.unlink(missing_ok=True)
    else:
        shutil.move(str(raw_file), str(final_path))

    return final_path, final_filename, title


async def _run_media_pipeline(
    job_id: str,
    upload_to_drive: bool,
    drive_folder_id: str,
    local_drive_dir: str,
) -> None:
    with get_conn() as conn:
        job = row_to_dict(conn.execute("SELECT * FROM media_jobs WHERE id = ?", (job_id,)).fetchone())
    if not job:
        return

    try:
        _update_job(job_id, status="downloading", progress=5, status_message="正在解析 YouTube 影片資訊...")
        final_path, final_filename, title = await asyncio.to_thread(
            _download_youtube_sync,
            job_id,
            job["youtube_url"],
            job["quality"],
            bool(job["mute_audio"]),
            str(job.get("start_time") or ""),
            str(job.get("end_time") or ""),
        )
        size_bytes = final_path.stat().st_size if final_path.exists() else 0
        _update_job(
            job_id,
            video_title=title,
            local_filename=final_filename,
            file_size_bytes=size_bytes,
            progress=88,
        )

        # Optional 1: Copy to local Google Drive Desktop sync folder
        target_local_dir = local_drive_dir.strip() or get_setting("default_local_drive_dir").strip()
        local_drive_saved = ""
        if target_local_dir:
            dest_dir = Path(target_local_dir).expanduser()
            if dest_dir.exists() and dest_dir.is_dir():
                sub = dest_dir / "Karaoke-Backgrounds"
                sub.mkdir(parents=True, exist_ok=True)
                dest_file = sub / final_filename
                await asyncio.to_thread(shutil.copy2, final_path, dest_file)
                local_drive_saved = str(dest_file)
                _update_job(job_id, local_drive_path=local_drive_saved, progress=92)

        # Optional 2: Upload via Google Drive API if connected
        gdrive_id = ""
        gdrive_link = ""
        if upload_to_drive and get_saved_credentials() is not None:
            _update_job(
                job_id,
                status="uploading_drive",
                progress=93,
                status_message="正在上傳至 Google Drive...",
            )
            res = await asyncio.to_thread(
                upload_file_to_gdrive,
                final_path,
                final_filename,
                drive_folder_id,
                True,
            )
            gdrive_id = res["file_id"]
            gdrive_link = res["web_link"]

        msg = "完成！可直接下載 MP4"
        if gdrive_link and local_drive_saved:
            msg = "完成！已上傳至 Google Drive 並同步至本機資料夾"
        elif gdrive_link:
            msg = "完成！已自動儲存至 Google Drive"
        elif local_drive_saved:
            msg = "完成！已儲存至本機 Google Drive 同步資料夾"

        _update_job(
            job_id,
            status="completed",
            progress=100,
            status_message=msg,
            gdrive_file_id=gdrive_id,
            gdrive_web_link=gdrive_link,
        )
    except Exception as exc:
        _update_job(
            job_id,
            status="failed",
            status_message="下載或上傳失敗",
            error_message=str(exc)[:500],
        )
