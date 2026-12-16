from __future__ import annotations

import asyncio
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from fastapi.testclient import TestClient

from app.karaoke_search import parse_karaoke_url, search_dam, search_joysound
from app.main import app


def test_room_and_playlist_flow() -> None:
    with TestClient(app) as client:
        # 1. Create room with passcode
        res = client.post(
            "/api/rooms",
            json={"name": "測試唱K局", "nickname": "Andy", "passcode": "1234"},
        )
        assert res.status_code == 200, res.text
        room_code = res.json()["room"]["code"]

        # 2. Wrong passcode rejected
        bad_join = client.post(
            "/api/rooms/join",
            json={"room_code": room_code, "nickname": "Friend", "passcode": "0000"},
        )
        assert bad_join.status_code == 403

        # 3. Correct passcode accepted
        ok_join = client.post(
            "/api/rooms/join",
            json={"room_code": room_code, "nickname": "Friend", "passcode": "1234"},
        )
        assert ok_join.status_code == 200

        # 4. Add song to playlist
        add_res = client.post(
            f"/api/rooms/{room_code}/playlist",
            json={
                "system": "JOYSOUND",
                "song_name": "残響散歌",
                "artist_name": "Aimer",
                "song_number": "495346",
                "work_name": "「鬼滅の刃」遊郭編",
                "song_url": "https://www.joysound.com/web/search/song/899466",
                "mv_type": "本人映像",
                "compatible_models": "JOYSOUND X1 / JOYSOUND MAX GO",
                "added_by": "Friend",
            },
        )
        assert add_res.status_code == 200, add_res.text
        item_id = add_res.json()["item"]["id"]

        # 5. List playlist
        list_res = client.get(f"/api/rooms/{room_code}/playlist")
        assert list_res.status_code == 200
        items = list_res.json()["items"]
        assert len(items) == 1
        assert items[0]["song_number"] == "495346"
        assert items[0]["mv_type"] == "本人映像"
        assert "JOYSOUND X1" in items[0]["compatible_models"]
        assert items[0]["is_ordered"] == 0

        # 5b. Mark is_ordered separately from status='sung'
        patch_ord = client.patch(
            f"/api/rooms/{room_code}/playlist/{item_id}",
            json={"is_ordered": 1},
        )
        assert patch_ord.status_code == 200
        assert patch_ord.json()["item"]["is_ordered"] == 1
        assert patch_ord.json()["item"]["status"] == "queued"

        # 6. Export CSV
        csv_res = client.get(f"/api/rooms/{room_code}/playlist/export.csv")
        assert csv_res.status_code == 200
        assert "残響散歌" in csv_res.text
        assert "本人映像" in csv_res.text
        assert "JOYSOUND X1" in csv_res.text
        assert "已點播" in csv_res.text

        # 7. Delete song
        del_res = client.delete(f"/api/rooms/{room_code}/playlist/{item_id}")
        assert del_res.status_code == 200

        # 8. Built frontend is served at /
        home = client.get("/")
        assert home.status_code == 200
        assert "KTV Sync Hub" in home.text

        # 9. Google Sheets TSV/CSV preview & commit import
        tsv = (
            "取名\tJoysound編號\tDAM編號\t作品名\t連結\n"
            "残響散歌\t495346\t\t鬼滅の刃 遊郭編\thttps://www.joysound.com/web/search/song/899466\n"
            "炎\t\t4765-97\t鬼滅の刃 無限列車編\thttps://www.clubdam.com/karaokesearch/songleaf.html?requestNo=4765-97\n"
        )
        prev = client.post(
            f"/api/rooms/{room_code}/import/preview-sheet",
            json={"raw_text": tsv},
        )
        assert prev.status_code == 200, prev.text
        pdata = prev.json()
        assert pdata["total_rows"] == 2
        assert pdata["suggested_mapping"]["song_name"] == 0
        assert pdata["suggested_mapping"]["joysound_number"] == 1
        assert pdata["suggested_mapping"]["dam_number"] == 2

        commit = client.post(
            f"/api/rooms/{room_code}/import/commit",
            json={
                "rows": pdata["rows"],
                "mapping": pdata["suggested_mapping"],
                "added_by": "Andy",
                "skip_duplicates": True,
            },
        )
        assert commit.status_code == 200, commit.text
        assert commit.json()["imported_count"] == 2

        # Duplicate import should be skipped
        commit2 = client.post(
            f"/api/rooms/{room_code}/import/commit",
            json={
                "rows": pdata["rows"],
                "mapping": pdata["suggested_mapping"],
                "added_by": "Andy",
                "skip_duplicates": True,
            },
        )
        assert commit2.status_code == 200
        assert commit2.json()["imported_count"] == 0
        assert commit2.json()["skipped_count"] == 2

        # Verify imported systems inferred properly
        final_items = client.get(f"/api/rooms/{room_code}/playlist").json()["items"]
        systems = {it["song_name"]: (it["system"], it["song_number"]) for it in final_items}
        assert systems["残響散歌"] == ("JOYSOUND", "495346")
        assert systems["炎"] == ("DAM", "4765-97")

        # 10. Verify sheet_sync row formatting & unlink endpoint
        from app.sheet_sync import playlist_items_to_sheet_rows
        rows = playlist_items_to_sheet_rows(final_items)
        assert rows[0][0] == "曲名"
        assert rows[0][4] == "映像類型"
        assert rows[0][5] == "支援機種"
        assert len(rows) == len(final_items) + 1
        unlink = client.delete(f"/api/rooms/{room_code}/sheet-sync")
        assert unlink.status_code == 200

        # 11. Verify Postgres SQL placeholder translation & health db field
        from app.db import _translate_qmark_to_pg
        assert _translate_qmark_to_pg("SELECT * FROM rooms WHERE code = ? AND name != '?'") == (
            "SELECT * FROM rooms WHERE code = %s AND name != '?'"
        )
        h = client.get("/api/health").json()
        assert h["status"] == "ok"
        assert h["database"] == "sqlite"

        # 12. Verify playlist reorder and round-robin interleave
        r2 = client.post(
            "/api/rooms",
            json={"name": "排序測試房", "nickname": "A", "passcode": ""},
        )
        assert r2.status_code == 200
        room2 = r2.json()["room"]["code"]
        seed_songs = [
            ("A(1)", "A"),
            ("A(2)", "A"),
            ("B(1)", "B"),
            ("C(1)", "C"),
            ("A(3)", "A"),
            ("B(2)", "B"),
            ("C(2)", "C"),
        ]
        created_ids = []
        for title, person in seed_songs:
            ar = client.post(
                f"/api/rooms/{room2}/playlist",
                json={"system": "JOYSOUND", "song_name": title, "added_by": person},
            )
            assert ar.status_code == 200
            created_ids.append(ar.json()["item"]["id"])

        # Manual reorder: move A(2) before A(1)
        swapped_ids = [created_ids[1], created_ids[0]] + created_ids[2:]
        reord = client.post(
            f"/api/rooms/{room2}/playlist/reorder",
            json={"ordered_ids": swapped_ids},
        )
        assert reord.status_code == 200
        assert [it["song_name"] for it in reord.json()["items"][:2]] == ["A(2)", "A(1)"]

        # Restore original order, then verify round-robin interleave
        restore = client.post(
            f"/api/rooms/{room2}/playlist/reorder",
            json={"ordered_ids": created_ids},
        )
        assert restore.status_code == 200

        inter = client.post(f"/api/rooms/{room2}/playlist/interleave")
        assert inter.status_code == 200
        interleaved_names = [it["song_name"] for it in inter.json()["items"]]
        assert interleaved_names == ["A(1)", "B(1)", "C(1)", "A(2)", "B(2)", "C(2)", "A(3)"], interleaved_names


async def test_live_karaoke_search() -> None:
    js_res = await search_joysound("鬼滅", search_type="work", limit=10)
    assert len(js_res["songs"]) > 0, "JOYSOUND work search should return songs"
    assert any(s.get("work_name") for s in js_res["songs"]), "JOYSOUND work search should include work_name"

    dam_res = await search_dam("鬼滅", search_type="all", limit=10)
    assert len(dam_res["songs"]) > 0, "DAM search should return songs"
    assert any(s.get("song_number") for s in dam_res["songs"]), "DAM songs should have requestNo"

    parsed = await parse_karaoke_url("https://www.joysound.com/web/search/song/899466")
    assert parsed is not None
    assert parsed["song_number"] == "716846"
    assert parsed["mv_type"] == "本人映像"
    assert parsed["artist_name"] == "Aimer"
    assert len(parsed.get("compatible_models") or []) > 0, "JOYSOUND detail should include compatible models"

    # Verify MV priority + compatible models on both JOYSOUND (アイドル) and DAM (炎)
    js_mv = await search_joysound("アイドル", search_type="song", limit=6, prefer_honnin=True)
    assert any(s.get("has_honnin_mv") for s in js_mv["songs"]), "JOYSOUND アイドル should detect 本人映像"
    assert js_mv["songs"][0].get("has_honnin_mv"), "本人映像 should be sorted first when prefer_honnin=True"
    assert len(js_mv["songs"][0].get("compatible_models") or []) > 0

    dam_mv = await search_dam("炎", search_type="song", limit=6, prefer_honnin=True)
    assert any(s.get("has_honnin_mv") for s in dam_mv["songs"]), "DAM 炎 should detect 本人映像"
    assert dam_mv["songs"][0].get("has_honnin_mv")
    assert len(dam_mv["songs"][0].get("compatible_models") or []) > 0


if __name__ == "__main__":
    test_room_and_playlist_flow()
    print("Room & playlist flow tests PASSED")
    asyncio.run(test_live_karaoke_search())
    print("Live JOYSOUND & DAM search tests PASSED")
