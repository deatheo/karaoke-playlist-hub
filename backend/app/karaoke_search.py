from __future__ import annotations

import asyncio
import html as html_lib
import json
import re
import time
from typing import Any
from urllib.parse import parse_qs, quote, urlparse

import httpx

USER_AGENT = (
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) "
    "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
)

DAM_COMP_ID = "1"
DAM_AUTH_KEY = "2/Qb9R@8s*"
DAM_SERIAL_NO = "BA000001"

# Simple in-memory TTL cache to keep searches fast and polite
_CACHE: dict[str, tuple[float, Any]] = {}
_CACHE_TTL_SECONDS = 300.0


def _cache_get(key: str) -> Any | None:
    item = _CACHE.get(key)
    if not item:
        return None
    ts, val = item
    if time.time() - ts > _CACHE_TTL_SECONDS:
        _CACHE.pop(key, None)
        return None
    return val


def _cache_set(key: str, val: Any) -> None:
    if len(_CACHE) > 300:
        _CACHE.clear()
    _CACHE[key] = (time.time(), val)


def _extract_next_f_text(page_html: str) -> str:
    """Concatenate decoded Next.js RSC self.__next_f.push string payloads."""
    chunks = re.findall(r'self\.__next_f\.push\(\[1,(".*?")\]\)', page_html, re.S)
    out: list[str] = []
    for chunk in chunks:
        try:
            out.append(json.loads(chunk))
        except Exception:
            continue
    return "".join(out)


def _clean_tieup(text: str) -> str:
    if not text:
        return ""
    text = html_lib.unescape(text).strip()
    text = re.sub(r"^【タイアップ】\s*", "", text)
    return text.strip()


def _detect_mv_type(text: str) -> str:
    if not text:
        return ""
    if "本人映像" in text:
        return "本人映像"
    if "アニメ映像" in text:
        return "アニメ映像"
    if "LIVE映像" in text or "ライブ映像" in text:
        return "LIVE映像"
    if "ミュージックビデオ" in text or "MV" in text:
        return "MV映像"
    return ""


def _parse_joysound_song_objects(rsc_text: str, default_work: str = "") -> list[dict[str, Any]]:
    """Extract structured song entries from JOYSOUND RSC payload."""
    results: list[dict[str, Any]] = []
    seen_ids: set[str] = set()

    pattern = re.compile(
        r'\{[^{}]*"selSongNo":"([^"]+)"[^{}]*"songName":"([^"]*)"[^{}]*"naviGroupId":"([^"]+)"[^{}]*\}'
        r'|\{[^{}]*"selSongNo":"([^"]+)"[^{}]*"naviGroupId":"([^"]+)"[^{}]*"songName":"([^"]*)"[^{}]*\}'
    )

    for m in pattern.finditer(rsc_text):
        block = m.group(0)
        try:
            obj = json.loads(block)
        except Exception:
            continue
        navi_id = str(obj.get("naviGroupId") or "").strip()
        sel_no = str(obj.get("selSongNo") or "").strip()
        song_name = str(obj.get("songName") or "").strip()
        artist_name = str(obj.get("artistName") or "").strip()
        if not navi_id or not song_name:
            continue
        dedupe_key = f"{navi_id}:{sel_no}"
        if dedupe_key in seen_ids:
            continue
        seen_ids.add(dedupe_key)
        mv_type = _detect_mv_type(song_name)
        results.append(
            {
                "id": f"joysound-{navi_id}-{sel_no}",
                "system": "JOYSOUND",
                "navi_group_id": navi_id,
                "song_number": sel_no or navi_id,
                "song_name": song_name,
                "artist_name": artist_name,
                "work_name": default_work,
                "song_url": f"https://www.joysound.com/web/search/song/{navi_id}",
                "mv_type": mv_type,
                "has_honnin_mv": mv_type == "本人映像",
                "compatible_models": [],
                "variants": [],
                "extra": mv_type,
            }
        )
    return results


def _parse_joysound_title_cards(rsc_text: str) -> list[dict[str, Any]]:
    """Extract matching work/theme/program cards from JOYSOUND title/cross RSC payload."""
    titles: list[dict[str, Any]] = []
    seen: set[str] = set()
    pattern = re.compile(
        r'"title":"([^"]+)"[^\{\}]{0,220}?"href":"/web/search/title/(\d+)"'
    )
    for m in pattern.finditer(rsc_text):
        title_name = m.group(1).strip()
        title_id = m.group(2).strip()
        if title_id in seen:
            continue
        seen.add(title_id)
        titles.append(
            {
                "id": title_id,
                "title": title_name,
                "url": f"https://www.joysound.com/web/search/title/{title_id}",
            }
        )
    return titles


def _extract_joysound_detail_work(rsc_text: str) -> str:
    """Extract tie-up / work names strictly for this song (excluding artist's other songs)."""
    # Only scan the song's own header/info section before tabListInfo / artist's other songs
    tab_idx = rsc_text.find('"tabListInfo"')
    head_section = rsc_text[:tab_idx] if tab_idx != -1 else rsc_text

    works: list[str] = []
    for m in re.finditer(
        r'\{"href":"/web/search/title/\d+"[^}]*"children":"([^"]+)"\}',
        head_section,
    ):
        w = m.group(1).strip()
        if w and w not in works:
            works.append(w)

    return " / ".join(works[:3])


def _extract_joysound_variants(rsc_text: str) -> list[dict[str, Any]]:
    """Extract arrangement variants (e.g. 本人映像, アニメ映像, 通常) and compatible JOYSOUND models."""
    # Only scan commercial KTV tabListInfo section (before 家庭用カラオケ)
    section = rsc_text
    tab_idx = rsc_text.find('"tabListInfo"')
    if tab_idx != -1:
        section = rsc_text[tab_idx:]
    home_idx = section.find("家庭用カラオケ")
    if home_idx != -1:
        section = section[:home_idx]

    # Each arrangement block has "title":"...", "label":"曲番号","content":"123456", ..., "badgesProps":[...]
    pattern = re.compile(
        r'"title":"([^"]+)"[^\{\}]*?"titleIconUrl".*?"label":"曲番号","content":"(\d+)".*?"badgesProps":(\[[^\]]*\])',
        re.S,
    )
    variants: list[dict[str, Any]] = []
    seen_nums: set[str] = set()

    for m in pattern.finditer(section):
        v_title = m.group(1).strip()
        song_no = m.group(2).strip()
        badges_raw = m.group(3)
        if not song_no or song_no in seen_nums:
            continue
        seen_nums.add(song_no)

        models: list[str] = []
        for bm in re.finditer(r'"children":"(JOYSOUND [^"]+)"', badges_raw):
            model_name = bm.group(1).strip()
            if "STREAMER" in model_name:
                continue
            if model_name not in models:
                models.append(model_name)

        mv_type = _detect_mv_type(v_title)
        tag_m = re.search(r"《([^》]+)》", v_title)
        label = tag_m.group(1) if tag_m else "原曲/通常版"
        variants.append(
            {
                "title": v_title,
                "label": label,
                "song_number": song_no,
                "mv_type": mv_type,
                "has_honnin_mv": mv_type == "本人映像",
                "compatible_models": models,
            }
        )

    return variants


def _pick_preferred_variant(variants: list[dict[str, Any]]) -> dict[str, Any] | None:
    if not variants:
        return None
    # Prioritize 本人映像 -> アニメ映像 -> LIVE映像 -> MV映像 -> 原曲/通常版 -> first
    for v in variants:
        if v.get("mv_type") == "本人映像":
            return v
    for v in variants:
        if v.get("mv_type"):
            return v
    for v in variants:
        if v.get("label") == "原曲/通常版":
            return v
    return variants[0]


async def fetch_joysound_song_detail(
    navi_group_id: str, client: httpx.AsyncClient | None = None
) -> dict[str, Any] | None:
    cache_key = f"js_detail_v2:{navi_group_id}"
    cached = _cache_get(cache_key)
    if cached is not None:
        return cached

    url = f"https://www.joysound.com/web/search/song/{navi_group_id}"
    owns_client = client is None
    if client is None:
        client = httpx.AsyncClient(timeout=12.0, headers={"User-Agent": USER_AGENT})
    try:
        resp = await client.get(url)
        if resp.status_code != 200:
            return None
        rsc = _extract_next_f_text(resp.text)
        work_name = _extract_joysound_detail_work(rsc)
        variants = _extract_joysound_variants(rsc)
        preferred = _pick_preferred_variant(variants)

        songs = _parse_joysound_song_objects(rsc, default_work=work_name)
        if not songs:
            sel_m = re.search(r'"selSongNo":"(\d+)"', rsc)
            name_m = re.search(r'"songName":"([^"]+)"', rsc)
            artist_m = re.search(r'"artistName":"([^"]*)"', rsc)
            if not name_m:
                return None
            item = {
                "id": f"joysound-{navi_group_id}-{sel_m.group(1) if sel_m else navi_group_id}",
                "system": "JOYSOUND",
                "navi_group_id": navi_group_id,
                "song_number": sel_m.group(1) if sel_m else navi_group_id,
                "song_name": name_m.group(1),
                "artist_name": artist_m.group(1) if artist_m else "",
                "work_name": work_name,
                "song_url": url,
                "mv_type": _detect_mv_type(name_m.group(1)),
                "has_honnin_mv": _detect_mv_type(name_m.group(1)) == "本人映像",
                "compatible_models": [],
                "variants": variants,
                "extra": "",
            }
        else:
            item = songs[0]
            if not item.get("artist_name"):
                artist_m = re.search(r'"artistName":"([^"]+)"', rsc)
                if artist_m:
                    item["artist_name"] = artist_m.group(1)
            item["work_name"] = work_name
            item["variants"] = variants

        if preferred:
            item["song_number"] = preferred["song_number"]
            if preferred.get("mv_type"):
                item["mv_type"] = preferred["mv_type"]
            item["has_honnin_mv"] = bool(preferred.get("has_honnin_mv"))
            item["compatible_models"] = preferred.get("compatible_models", [])
            if preferred.get("mv_type") and preferred["mv_type"] not in item["song_name"]:
                item["extra"] = preferred["mv_type"]

        _cache_set(cache_key, item)
        return item
    except Exception:
        return None
    finally:
        if owns_client:
            await client.aclose()


async def fetch_joysound_title_songs(
    title_id: str, title_label: str = "", client: httpx.AsyncClient | None = None
) -> dict[str, Any]:
    cache_key = f"js_title_v2:{title_id}"
    cached = _cache_get(cache_key)
    if cached is not None:
        return cached

    url = f"https://www.joysound.com/web/search/title/{title_id}"
    owns_client = client is None
    if client is None:
        client = httpx.AsyncClient(timeout=12.0, headers={"User-Agent": USER_AGENT})
    try:
        resp = await client.get(url)
        if resp.status_code != 200:
            return {"title": title_label, "songs": []}
        rsc = _extract_next_f_text(resp.text)
        if not title_label:
            h1_m = re.search(r"<h1[^>]*>([^<]+)</h1>", resp.text)
            if h1_m:
                title_label = html_lib.unescape(h1_m.group(1)).strip()
        songs = _parse_joysound_song_objects(rsc, default_work=title_label)

        # Enrich top 12 songs with MV & compatible models
        to_enrich = songs[:12]
        if to_enrich:
            details = await asyncio.gather(
                *[
                    fetch_joysound_song_detail(s["navi_group_id"], client=client)
                    for s in to_enrich
                ],
                return_exceptions=True,
            )
            for s, d in zip(to_enrich, details):
                if isinstance(d, dict):
                    s["song_number"] = d.get("song_number") or s["song_number"]
                    s["mv_type"] = d.get("mv_type") or s.get("mv_type", "")
                    s["has_honnin_mv"] = bool(d.get("has_honnin_mv"))
                    s["compatible_models"] = d.get("compatible_models", [])
                    s["variants"] = d.get("variants", [])
                    if d.get("extra"):
                        s["extra"] = d["extra"]

        result = {"title": title_label, "title_id": title_id, "url": url, "songs": songs}
        _cache_set(cache_key, result)
        return result
    except Exception:
        return {"title": title_label, "title_id": title_id, "url": url, "songs": []}
    finally:
        if owns_client:
            await client.aclose()


async def search_joysound(
    keyword: str,
    search_type: str = "all",
    limit: int = 20,
    prefer_honnin: bool = True,
    only_honnin: bool = False,
) -> dict[str, Any]:
    """Search JOYSOUND by keyword across songs, works/themes, or artists."""
    kw = keyword.strip()
    if not kw:
        return {"songs": [], "works": []}

    cache_key = f"js_search_v3:{search_type}:{kw}:{limit}"
    cached = _cache_get(cache_key)
    if cached is None:
        encoded = quote(kw)
        async with httpx.AsyncClient(
            timeout=15.0, headers={"User-Agent": USER_AGENT}, follow_redirects=True
        ) as client:
            songs: list[dict[str, Any]] = []
            works: list[dict[str, Any]] = []

            def _append_unique(new_items: list[dict[str, Any]]) -> None:
                seen = {x["id"] for x in songs}
                for s in new_items:
                    if s["id"] not in seen:
                        seen.add(s["id"])
                        songs.append(s)

            if search_type in ("work", "title", "album"):
                title_resp, title_prefix_resp, cross_resp = await asyncio.gather(
                    client.get(f"https://www.joysound.com/web/search/title?keyword={encoded}&match=1"),
                    client.get(f"https://www.joysound.com/web/search/title?keyword={encoded}"),
                    client.get(f"https://www.joysound.com/web/search/cross?keyword={encoded}"),
                    return_exceptions=True,
                )
                for resp in (title_prefix_resp, title_resp):
                    if isinstance(resp, httpx.Response) and resp.status_code == 200:
                        rsc = _extract_next_f_text(resp.text)
                        for w in _parse_joysound_title_cards(rsc):
                            if all(x["id"] != w["id"] for x in works):
                                works.append(w)
                        _append_unique(_parse_joysound_song_objects(rsc))
                if isinstance(cross_resp, httpx.Response) and cross_resp.status_code == 200:
                    rsc_cross = _extract_next_f_text(cross_resp.text)
                    for w in _parse_joysound_title_cards(rsc_cross):
                        if all(x["id"] != w["id"] for x in works):
                            works.append(w)
                    _append_unique(_parse_joysound_song_objects(rsc_cross))

                if works:
                    top_works = works[:3]
                    work_pages = await asyncio.gather(
                        *[
                            fetch_joysound_title_songs(w["id"], w["title"], client=client)
                            for w in top_works
                        ],
                        return_exceptions=True,
                    )
                    merged: list[dict[str, Any]] = []
                    seen_ids: set[str] = set()
                    for wp in work_pages:
                        if isinstance(wp, dict):
                            for s in wp.get("songs", []):
                                if s["id"] not in seen_ids:
                                    seen_ids.add(s["id"])
                                    merged.append(s)
                    for s in songs:
                        if s["id"] not in seen_ids:
                            seen_ids.add(s["id"])
                            merged.append(s)
                    songs = merged
            elif search_type == "artist":
                art_resp, art_prefix_resp = await asyncio.gather(
                    client.get(f"https://www.joysound.com/web/search/artist?keyword={encoded}&match=1"),
                    client.get(f"https://www.joysound.com/web/search/artist?keyword={encoded}"),
                    return_exceptions=True,
                )
                artist_ids: list[str] = []
                for resp in (art_prefix_resp, art_resp):
                    if isinstance(resp, httpx.Response) and resp.status_code == 200:
                        rsc = _extract_next_f_text(resp.text)
                        for aid in re.findall(r"/web/search/artist/(\d+)", rsc):
                            if aid not in artist_ids:
                                artist_ids.append(aid)
                if artist_ids:
                    art_pages = await asyncio.gather(
                        *[
                            client.get(f"https://www.joysound.com/web/search/artist/{aid}")
                            for aid in artist_ids[:2]
                        ],
                        return_exceptions=True,
                    )
                    for ap in art_pages:
                        if isinstance(ap, httpx.Response) and ap.status_code == 200:
                            _append_unique(_parse_joysound_song_objects(_extract_next_f_text(ap.text)))
            else:
                # 'all' or 'song': combine starts-with + contains (&match=1) + works + artists
                tasks = [
                    client.get(f"https://www.joysound.com/web/search/song?keyword={encoded}&match=1"),
                    client.get(f"https://www.joysound.com/web/search/song?keyword={encoded}"),
                ]
                if search_type == "all":
                    tasks.append(
                        client.get(f"https://www.joysound.com/web/search/title?keyword={encoded}&match=1")
                    )
                    tasks.append(
                        client.get(f"https://www.joysound.com/web/search/artist?keyword={encoded}&match=1")
                    )
                resps = await asyncio.gather(*tasks, return_exceptions=True)
                # Put prefix hits first if exact start, then all partial/contains hits
                if len(resps) > 1 and isinstance(resps[1], httpx.Response) and resps[1].status_code == 200:
                    _append_unique(_parse_joysound_song_objects(_extract_next_f_text(resps[1].text)))
                if isinstance(resps[0], httpx.Response) and resps[0].status_code == 200:
                    _append_unique(_parse_joysound_song_objects(_extract_next_f_text(resps[0].text)))
                if len(resps) > 2 and isinstance(resps[2], httpx.Response) and resps[2].status_code == 200:
                    rsc_t = _extract_next_f_text(resps[2].text)
                    works = _parse_joysound_title_cards(rsc_t)
                    _append_unique(_parse_joysound_song_objects(rsc_t))
                if len(resps) > 3 and isinstance(resps[3], httpx.Response) and resps[3].status_code == 200 and len(songs) < 5:
                    rsc_a = _extract_next_f_text(resps[3].text)
                    aids = list(dict.fromkeys(re.findall(r"/web/search/artist/(\d+)", rsc_a)))[:1]
                    if aids:
                        ap = await client.get(f"https://www.joysound.com/web/search/artist/{aids[0]}")
                        if ap.status_code == 200:
                            _append_unique(_parse_joysound_song_objects(_extract_next_f_text(ap.text)))

            songs = songs[:limit]

            # Enrich top 12 songs in parallel with MV flags, compatible models, and work_name
            to_enrich = [s for s in songs[:12] if s.get("navi_group_id")]
            if to_enrich:
                details = await asyncio.gather(
                    *[
                        fetch_joysound_song_detail(s["navi_group_id"], client=client)
                        for s in to_enrich
                    ],
                    return_exceptions=True,
                )
                for s, d in zip(to_enrich, details):
                    if isinstance(d, dict):
                        if not s.get("work_name") and d.get("work_name"):
                            s["work_name"] = d["work_name"]
                        s["song_number"] = d.get("song_number") or s["song_number"]
                        s["mv_type"] = d.get("mv_type") or s.get("mv_type", "")
                        s["has_honnin_mv"] = bool(d.get("has_honnin_mv"))
                        s["compatible_models"] = d.get("compatible_models", [])
                        s["variants"] = d.get("variants", [])
                        if d.get("extra"):
                            s["extra"] = d["extra"]

            cached = {"songs": songs, "works": works[:10]}
            _cache_set(cache_key, cached)

    songs_out = list(cached["songs"])
    if only_honnin:
        songs_out = [s for s in songs_out if s.get("has_honnin_mv")]
    elif prefer_honnin:
        songs_out.sort(
            key=lambda s: (
                0 if s.get("has_honnin_mv") else (1 if s.get("mv_type") else 2)
            )
        )
    return {"songs": songs_out, "works": cached["works"]}


async def fetch_dam_song_detail(
    request_no: str, client: httpx.AsyncClient | None = None
) -> dict[str, Any] | None:
    req_clean = request_no.strip()
    cache_key = f"dam_detail_v2:{req_clean}"
    cached = _cache_get(cache_key)
    if cached is not None:
        return cached

    payload = {
        "modelTypeCode": "1",
        "requestNo": req_clean,
        "compId": DAM_COMP_ID,
        "authKey": DAM_AUTH_KEY,
    }
    owns_client = client is None
    if client is None:
        client = httpx.AsyncClient(
            timeout=12.0,
            headers={"User-Agent": USER_AGENT, "Content-Type": "application/json"},
        )
    try:
        resp = await client.post(
            "https://www.clubdam.com/dkwebsys/search-api/GetMusicDetailInfoApi",
            json=payload,
        )
        if resp.status_code != 200:
            return None
        body = resp.json()
        data = body.get("data") or {}
        title = html_lib.unescape(str(data.get("title") or "")).strip()
        if not title:
            return None
        artist = html_lib.unescape(str(data.get("artist") or "")).strip()

        tieup = ""
        all_models: list[str] = []
        honnin_models: list[str] = []
        anime_models: list[str] = []
        live_models: list[str] = []

        klist = body.get("list") or []
        if klist:
            k_info_list = klist[0].get("kModelMusicInfoList") or []
            if k_info_list:
                k0 = k_info_list[0]
                tieup = _clean_tieup(str(k0.get("highlightTieUp") or ""))
                for m_item in k0.get("eachModelMusicInfoList") or []:
                    m_name = str(m_item.get("karaokeModelName") or "").strip()
                    if not m_name:
                        continue
                    if m_name not in all_models:
                        all_models.append(m_name)
                    if str(m_item.get("honninFlag")) == "1" and m_name not in honnin_models:
                        honnin_models.append(m_name)
                    if str(m_item.get("animeFlag")) == "1" and m_name not in anime_models:
                        anime_models.append(m_name)
                    if str(m_item.get("liveFlag")) == "1" and m_name not in live_models:
                        live_models.append(m_name)

        if not tieup:
            tieup = _clean_tieup(str(data.get("programTitle") or data.get("tieUp") or ""))

        mv_type = ""
        if honnin_models:
            mv_type = "本人映像"
        elif anime_models:
            mv_type = "アニメ映像"
        elif live_models:
            mv_type = "LIVE映像"

        # Prefer showing models that actually play the MV if MV exists
        compatible_models = (
            honnin_models
            or anime_models
            or live_models
            or all_models
        )

        result = {
            "id": f"dam-{req_clean}",
            "system": "DAM",
            "song_number": req_clean,
            "song_name": title,
            "artist_name": artist,
            "work_name": tieup,
            "song_url": f"https://www.clubdam.com/karaokesearch/songleaf.html?requestNo={quote(req_clean)}",
            "mv_type": mv_type,
            "has_honnin_mv": bool(honnin_models),
            "compatible_models": compatible_models,
            "all_models": all_models,
            "variants": [],
            "extra": mv_type,
        }
        _cache_set(cache_key, result)
        return result
    except Exception:
        return None
    finally:
        if owns_client:
            await client.aclose()


async def search_dam(
    keyword: str,
    search_type: str = "all",
    limit: int = 20,
    prefer_honnin: bool = True,
    only_honnin: bool = False,
) -> dict[str, Any]:
    """Search ClubDAM via official web search JSON API."""
    kw = keyword.strip()
    if not kw:
        return {"songs": [], "works": []}

    cache_key = f"dam_search_v2:{search_type}:{kw}:{limit}"
    cached = _cache_get(cache_key)
    if cached is None:
        endpoint = "SearchVariousByKeywordApi"
        if search_type == "song":
            endpoint = "SearchMusicByKeywordApi"
        elif search_type == "artist":
            endpoint = "SearchArtistByKeywordApi"

        payload = {
            "modelTypeCode": "1",
            "serialNo": DAM_SERIAL_NO,
            "keyword": kw,
            "compId": DAM_COMP_ID,
            "authKey": DAM_AUTH_KEY,
            "contentsCode": None,
            "serviceCode": None,
            "sort": "2",
            "dispCount": str(min(max(limit, 15), 50)),
            "pageNo": "1",
        }

        async with httpx.AsyncClient(
            timeout=15.0,
            headers={
                "User-Agent": USER_AGENT,
                "Content-Type": "application/json",
                "Referer": "https://www.clubdam.com/karaokesearch/",
            },
        ) as client:
            try:
                resp = await client.post(
                    f"https://www.clubdam.com/dkwebsys/search-api/{endpoint}",
                    json=payload,
                )
                if resp.status_code != 200:
                    return {"songs": [], "works": []}
                data = resp.json()
                items = data.get("list") or []
                if not items and endpoint != "SearchVariousByKeywordApi":
                    resp2 = await client.post(
                        "https://www.clubdam.com/dkwebsys/search-api/SearchVariousByKeywordApi",
                        json=payload,
                    )
                    if resp2.status_code == 200:
                        items = resp2.json().get("list") or []

                songs: list[dict[str, Any]] = []
                seen_req: set[str] = set()
                for item in items:
                    req_no = str(item.get("requestNo") or "").strip()
                    title = html_lib.unescape(str(item.get("title") or "")).strip()
                    artist = html_lib.unescape(str(item.get("artist") or "")).strip()
                    if not req_no or not title or req_no in seen_req:
                        continue
                    seen_req.add(req_no)
                    tieup = _clean_tieup(str(item.get("highlightTieUp") or ""))
                    has_honnin = str(item.get("honninFlag")) == "1"
                    has_anime = str(item.get("animeFlag")) == "1"
                    has_live = str(item.get("liveFlag")) == "1"
                    mv_type = (
                        "本人映像"
                        if has_honnin
                        else ("アニメ映像" if has_anime else ("LIVE映像" if has_live else ""))
                    )
                    badges: list[str] = []
                    if mv_type:
                        badges.append(mv_type)
                    if str(item.get("namaotoFlag")) == "1":
                        badges.append("生音")

                    songs.append(
                        {
                            "id": f"dam-{req_no}",
                            "system": "DAM",
                            "song_number": req_no,
                            "song_name": title,
                            "artist_name": artist,
                            "work_name": tieup,
                            "song_url": f"https://www.clubdam.com/karaokesearch/songleaf.html?requestNo={quote(req_no)}",
                            "mv_type": mv_type,
                            "has_honnin_mv": has_honnin,
                            "compatible_models": [],
                            "variants": [],
                            "extra": " / ".join(badges),
                        }
                    )
                    if len(songs) >= limit:
                        break

                # Prioritize enriching MV songs first, then remaining top songs
                ordered_for_detail = sorted(
                    songs,
                    key=lambda s: (0 if s["has_honnin_mv"] else 1),
                )[:12]
                if ordered_for_detail:
                    details = await asyncio.gather(
                        *[
                            fetch_dam_song_detail(s["song_number"], client=client)
                            for s in ordered_for_detail
                        ],
                        return_exceptions=True,
                    )
                    for s, d in zip(ordered_for_detail, details):
                        if isinstance(d, dict):
                            s["compatible_models"] = d.get("compatible_models", [])
                            if not s["mv_type"] and d.get("mv_type"):
                                s["mv_type"] = d["mv_type"]
                            if d.get("has_honnin_mv"):
                                s["has_honnin_mv"] = True

                cached = {"songs": songs, "works": []}
                _cache_set(cache_key, cached)
            except Exception:
                return {"songs": [], "works": []}

    songs_out = list(cached["songs"])
    if only_honnin:
        songs_out = [s for s in songs_out if s.get("has_honnin_mv")]
    elif prefer_honnin:
        songs_out.sort(
            key=lambda s: (
                0 if s.get("has_honnin_mv") else (1 if s.get("mv_type") else 2)
            )
        )
    return {"songs": songs_out, "works": []}


async def parse_karaoke_url(url: str) -> dict[str, Any] | None:
    """Auto-parse a pasted JOYSOUND or DAM URL into song metadata."""
    u = url.strip()
    parsed = urlparse(u)
    host = (parsed.netloc or "").lower()
    if "joysound.com" in host:
        m = re.search(r"/web/search/song/(\d+)", parsed.path)
        if m:
            return await fetch_joysound_song_detail(m.group(1))
    if "clubdam.com" in host:
        qs = parse_qs(parsed.query)
        req_no = (qs.get("requestNo") or [""])[0].strip()
        if req_no:
            return await fetch_dam_song_detail(req_no)
    return None
