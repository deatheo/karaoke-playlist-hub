from __future__ import annotations

import asyncio
import html as html_lib
import json
import re
import time
import unicodedata
from typing import Any
from urllib.parse import quote

import httpx

from .karaoke_search import USER_AGENT, _extract_next_f_text

_RANKING_CACHE: dict[str, tuple[float, Any]] = {}
_RANKING_CACHE_TTL = 900.0  # 15 minutes

CHART_CATEGORIES: list[dict[str, str]] = [
    {
        "id": "overall",
        "label": "綜合熱唱 Top 100",
        "description": "近期整體點播熱度最高的 100 首人氣曲",
        "js_path": "/web/karaoke/ranking/all",
        "dam_path": "/ranking/index.html",
        "dam_section": "daily-ranking",
    },
    {
        "id": "trending",
        "label": "近期流行 / 急上升 Top 100",
        "description": "近一個月趨勢與點播爆衝的熱門新歌",
        "js_path": "/web/karaoke/ranking/trends/all/1month",
        "dam_path": "/ranking/burst/index.html",
        "dam_section": "weekly-ranking",
    },
    {
        "id": "anime",
        "label": "動畫 / 特攝主題 Top 100",
        "description": "動漫 OP / ED、劇場版主題曲熱門排行",
        "js_path": "/web/karaoke/ranking/anime/weekly",
        "dam_path": "/genre/anison/ranking_year.html",
        "dam_section": "",
    },
    {
        "id": "vocaloid",
        "label": "VOCALOID Top 100",
        "description": "ボカロ / 初音未來等熱門創作者曲目排行",
        "js_path": "/web/karaoke/ranking/vocaloid/weekly",
        "dam_path": "/genre/vocaloid/ranking_year.html",
        "dam_section": "",
    },
    {
        "id": "foreign",
        "label": "外語 / K-POP / 洋樂 Top 100",
        "description": "英文、韓文等非日語歌曲熱門排行",
        "js_path": "/web/karaoke/ranking/foreign/weekly",
        "dam_path": "/genre/foreign/ranking_year.html",
        "dam_section": "",
    },
    {
        "id": "special",
        "label": "特別榜（JS 本人映像 / DAM 對唱）",
        "description": "JOYSOUND 本人映像榜 & DAM 男女/雙人對唱榜",
        "js_path": "/web/karaoke/ranking/pv",
        "dam_path": "/ranking/duet/index.html",
        "dam_section": "weekly-ranking",
    },
]


def _cache_get(key: str) -> Any | None:
    item = _RANKING_CACHE.get(key)
    if not item:
        return None
    ts, val = item
    if time.time() - ts > _RANKING_CACHE_TTL:
        _RANKING_CACHE.pop(key, None)
        return None
    return val


def _cache_set(key: str, val: Any) -> None:
    if len(_RANKING_CACHE) > 40:
        _RANKING_CACHE.clear()
    _RANKING_CACHE[key] = (time.time(), val)


def _normalize_match_key(title: str, artist: str) -> str:
    t = unicodedata.normalize("NFKC", title or "").lower()
    # Strip DAM/JOYSOUND tags like [生音], (本人映像), 《...》, -アニメ映像 ver.-
    t = re.sub(r"\[[^\]]+\]", "", t)
    t = re.sub(r"《[^》]+》", "", t)
    t = re.sub(r"[-－]\s*(?:アニメ映像|本人映像|live映像)[^-]*[-－]?", "", t)
    t = re.sub(r"[\s\u3000・･\-~〜～!！?？()（）「」『』.,]+", "", t)

    a = unicodedata.normalize("NFKC", artist or "").lower()
    a = re.sub(r"[\s\u3000・･()（）]+", "", a)
    return f"{t}::{a[:12]}"


def _parse_joysound_ranking_rsc(rsc_text: str) -> list[dict[str, Any]]:
    items_out: list[dict[str, Any]] = []
    idx = rsc_text.find('{"@type":"ItemList"')
    decoder = json.JSONDecoder()
    while idx != -1:
        try:
            obj, _ = decoder.raw_decode(rsc_text, idx)
            list_elems = obj.get("itemListElement") or []
            if list_elems:
                for el in list_elems:
                    pos = int(el.get("position") or len(items_out) + 1)
                    rec = el.get("item") or {}
                    song_name = str(rec.get("name") or "").strip()
                    by_artist = rec.get("byArtist") or {}
                    artist_name = str(by_artist.get("name") or "").strip()
                    url = str(rec.get("url") or "").strip()
                    m = re.search(r"/web/search/song/(\d+)", url)
                    navi_id = m.group(1) if m else ""
                    if not song_name or not navi_id:
                        continue
                    items_out.append(
                        {
                            "rank": pos,
                            "system": "JOYSOUND",
                            "navi_group_id": navi_id,
                            "song_number": "",
                            "song_name": song_name,
                            "artist_name": artist_name,
                            "song_url": url or f"https://www.joysound.com/web/search/song/{navi_id}",
                        }
                    )
                if items_out:
                    return items_out[:100]
        except Exception:
            pass
        idx = rsc_text.find('{"@type":"ItemList"', idx + 1)
    return items_out


def _parse_dam_ranking_html(page_html: str, section_id: str = "") -> list[dict[str, Any]]:
    chunk = page_html
    if section_id:
        marker = f'id="{section_id}"'
        start = page_html.find(marker)
        if start != -1:
            sub = page_html[start:]
            next_sec = re.search(r'<div id="(?:daily|weekly|monthly)-ranking"', sub[20:])
            chunk = sub[: 20 + next_sec.start()] if next_sec else sub

    pattern = re.compile(
        r'href="/karaokesearch/songleaf\.html\?requestNo=([0-9-]+)"[^>]*>.*?'
        r'<div class="p-ranking__num[^"]*">(\d+)</div>.*?'
        r'<h4 class="p-song__title">(.*?)</h4>\s*'
        r'<div class="p-song__artist">(.*?)</div>',
        re.S,
    )
    items_out: list[dict[str, Any]] = []
    seen_req: set[str] = set()
    for m in pattern.finditer(chunk):
        req_no = m.group(1).strip()
        rank = int(m.group(2).strip())
        title = html_lib.unescape(re.sub(r"<[^>]+>", "", m.group(3))).strip()
        artist = html_lib.unescape(re.sub(r"<[^>]+>", "", m.group(4))).strip()
        if not req_no or not title or req_no in seen_req:
            continue
        seen_req.add(req_no)
        items_out.append(
            {
                "rank": rank,
                "system": "DAM",
                "song_number": req_no,
                "song_name": title,
                "artist_name": artist,
                "song_url": f"https://www.clubdam.com/karaokesearch/songleaf.html?requestNo={quote(req_no)}",
            }
        )
        if len(items_out) >= 100:
            break
    return items_out


async def _fetch_joysound_chart(js_path: str) -> list[dict[str, Any]]:
    cache_key = f"js_chart:{js_path}"
    cached = _cache_get(cache_key)
    if cached is not None:
        return cached
    url = f"https://www.joysound.com{js_path}"
    async with httpx.AsyncClient(
        timeout=15.0, headers={"User-Agent": USER_AGENT}, follow_redirects=True
    ) as client:
        try:
            resp = await client.get(url)
            if resp.status_code != 200:
                return []
            rsc = _extract_next_f_text(resp.text)
            items = _parse_joysound_ranking_rsc(rsc)
            _cache_set(cache_key, items)
            return items
        except Exception:
            return []


async def _fetch_dam_chart(dam_path: str, section_id: str) -> list[dict[str, Any]]:
    cache_key = f"dam_chart:{dam_path}:{section_id}"
    cached = _cache_get(cache_key)
    if cached is not None:
        return cached
    url = f"https://www.clubdam.com{dam_path}"
    async with httpx.AsyncClient(
        timeout=15.0, headers={"User-Agent": USER_AGENT}, follow_redirects=True
    ) as client:
        try:
            resp = await client.get(url)
            if resp.status_code != 200:
                return []
            items = _parse_dam_ranking_html(resp.text, section_id=section_id)
            _cache_set(cache_key, items)
            return items
        except Exception:
            return []


def _merge_charts(
    js_items: list[dict[str, Any]], dam_items: list[dict[str, Any]]
) -> list[dict[str, Any]]:
    merged_map: dict[str, dict[str, Any]] = {}
    ordered_keys: list[str] = []

    for it in js_items:
        key = _normalize_match_key(it["song_name"], it["artist_name"])
        if key not in merged_map:
            merged_map[key] = {
                "key": key,
                "song_name": it["song_name"],
                "artist_name": it["artist_name"],
                "joysound": it,
                "dam": None,
                "score": 0.0,
            }
            ordered_keys.append(key)
        elif not merged_map[key]["joysound"]:
            merged_map[key]["joysound"] = it

    for it in dam_items:
        key = _normalize_match_key(it["song_name"], it["artist_name"])
        if key not in merged_map:
            merged_map[key] = {
                "key": key,
                "song_name": it["song_name"],
                "artist_name": it["artist_name"],
                "joysound": None,
                "dam": it,
                "score": 0.0,
            }
            ordered_keys.append(key)
        elif not merged_map[key]["dam"]:
            merged_map[key]["dam"] = it

    entries = list(merged_map.values())
    for e in entries:
        js_rank = e["joysound"]["rank"] if e["joysound"] else None
        dam_rank = e["dam"]["rank"] if e["dam"] else None
        js_pts = (105 - js_rank) if js_rank else 0
        dam_pts = (105 - dam_rank) if dam_rank else 0
        both_bonus = 25 if (js_rank and dam_rank) else 0
        e["score"] = js_pts + dam_pts + both_bonus
        e["both_systems"] = bool(js_rank and dam_rank)

    entries.sort(
        key=lambda x: (
            -x["score"],
            min(
                x["joysound"]["rank"] if x["joysound"] else 999,
                x["dam"]["rank"] if x["dam"] else 999,
            ),
        )
    )
    out = entries[:100]
    for idx, item in enumerate(out, start=1):
        item["combined_rank"] = idx
    return out


async def get_rankings(
    category: str = "overall", source: str = "combined"
) -> dict[str, Any]:
    cat = next((c for c in CHART_CATEGORIES if c["id"] == category), CHART_CATEGORIES[0])

    if source == "joysound":
        js_items = await _fetch_joysound_chart(cat["js_path"])
        entries = [
            {
                "combined_rank": it["rank"],
                "key": f"js-{it['navi_group_id']}",
                "song_name": it["song_name"],
                "artist_name": it["artist_name"],
                "joysound": it,
                "dam": None,
                "both_systems": False,
                "score": 105 - it["rank"],
            }
            for it in js_items
        ]
        return {"category": cat, "source": source, "entries": entries}

    if source == "dam":
        dam_items = await _fetch_dam_chart(cat["dam_path"], cat["dam_section"])
        entries = [
            {
                "combined_rank": it["rank"],
                "key": f"dam-{it['song_number']}",
                "song_name": it["song_name"],
                "artist_name": it["artist_name"],
                "joysound": None,
                "dam": it,
                "both_systems": False,
                "score": 105 - it["rank"],
            }
            for it in dam_items
        ]
        return {"category": cat, "source": source, "entries": entries}

    js_items, dam_items = await asyncio.gather(
        _fetch_joysound_chart(cat["js_path"]),
        _fetch_dam_chart(cat["dam_path"], cat["dam_section"]),
    )
    entries = _merge_charts(js_items, dam_items)
    return {"category": cat, "source": "combined", "entries": entries}
