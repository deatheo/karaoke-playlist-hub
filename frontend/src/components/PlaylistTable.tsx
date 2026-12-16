import React, { useMemo, useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  Cloud,
  Columns3,
  Copy,
  Download,
  Edit3,
  ExternalLink,
  FileDown,
  FileSpreadsheet,
  GripVertical,
  LayoutList,
  Link2,
  Loader2,
  Radio,
  Shuffle,
  Smartphone,
  Trash2,
  Users,
  Video,
  Youtube,
} from "lucide-react";
import {
  deletePlaylistItem,
  interleavePlaylist,
  reorderPlaylist,
  retryUploadDrive,
  updatePlaylistItem,
} from "../api";
import type { PlaylistItem } from "../types";

interface Props {
  roomCode: string;
  sheetUrl?: string;
  nickname: string;
  items: PlaylistItem[];
  onRefresh: () => Promise<void>;
  onOpenYoutubeForSong: (item: PlaylistItem) => void;
  onOpenImportModal: () => void;
  onOpenSheetSyncModal: () => void;
  onOpenKtvRemote: (item: PlaylistItem) => void;
  onToast: (msg: string) => void;
}

export const PlaylistTable: React.FC<Props> = ({
  roomCode,
  sheetUrl,
  nickname,
  items,
  onRefresh,
  onOpenYoutubeForSong,
  onOpenImportModal,
  onOpenSheetSyncModal,
  onOpenKtvRemote,
  onToast,
}) => {
  const [filterSystem, setFilterSystem] = useState<"ALL" | "JOYSOUND" | "DAM" | "HONNIN" | "NOT_ORDERED" | "ORDERED" | "MINE">("ALL");
  const [viewMode, setViewMode] = useState<"table" | "by_person">("table");
  const [searchFilter, setSearchFilter] = useState("");
  const [editingWorkId, setEditingWorkId] = useState<string | null>(null);
  const [workDraft, setWorkDraft] = useState("");
  const [editingSongUrlId, setEditingSongUrlId] = useState<string | null>(null);
  const [songUrlDraft, setSongUrlDraft] = useState("");
  const [editingRefId, setEditingRefId] = useState<string | null>(null);
  const [refDraft, setRefDraft] = useState("");
  const [uploadingId, setUploadingId] = useState<string | null>(null);
  const [reordering, setReordering] = useState(false);
  const [draggedId, setDraggedId] = useState<string | null>(null);

  const filtered = useMemo(() => {
    return items.filter((item) => {
      if (filterSystem === "JOYSOUND" && item.system !== "JOYSOUND") return false;
      if (filterSystem === "DAM" && item.system !== "DAM") return false;
      if (filterSystem === "HONNIN" && item.mv_type !== "本人映像") return false;
      if (filterSystem === "NOT_ORDERED" && item.is_ordered) return false;
      if (filterSystem === "ORDERED" && !item.is_ordered) return false;
      if (filterSystem === "MINE" && item.added_by !== nickname) return false;
      if (searchFilter.trim()) {
        const q = searchFilter.toLowerCase();
        const hay = `${item.song_name} ${item.artist_name} ${item.song_number} ${item.work_name} ${item.added_by}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [items, filterSystem, searchFilter, nickname]);

  const groupedByPerson = useMemo(() => {
    const order: string[] = [];
    const map: Record<string, PlaylistItem[]> = {};
    for (const it of filtered) {
      const person = (it.added_by || "Guest").trim() || "Guest";
      if (!map[person]) {
        map[person] = [];
        order.push(person);
      }
      map[person].push(it);
    }
    return order.map((person) => ({ person, songs: map[person] }));
  }, [filtered]);

  const globalIndexMap = useMemo(() => {
    const m: Record<string, number> = {};
    items.forEach((it, i) => {
      m[it.id] = i + 1;
    });
    return m;
  }, [items]);

  const commitOrder = async (orderedIds: string[], toastMsg?: string) => {
    setReordering(true);
    try {
      await reorderPlaylist(roomCode, orderedIds);
      await onRefresh();
      if (toastMsg) onToast(toastMsg);
    } catch (err: any) {
      onToast(err.message || "調整順序失敗");
    } finally {
      setReordering(false);
    }
  };

  const moveItemByDelta = async (itemId: string, delta: -1 | 1) => {
    const listToUse = filtered.length === items.length ? items : filtered;
    const pos = listToUse.findIndex((it) => it.id === itemId);
    if (pos === -1) return;
    const targetPos = pos + delta;
    if (targetPos < 0 || targetPos >= listToUse.length) return;

    const fullIds = items.map((it) => it.id);
    const fullA = fullIds.indexOf(listToUse[pos].id);
    const fullB = fullIds.indexOf(listToUse[targetPos].id);
    if (fullA === -1 || fullB === -1) return;
    [fullIds[fullA], fullIds[fullB]] = [fullIds[fullB], fullIds[fullA]];
    await commitOrder(fullIds);
  };

  const moveWithinPerson = async (personSongs: PlaylistItem[], idxInPerson: number, delta: -1 | 1) => {
    const targetIdx = idxInPerson + delta;
    if (targetIdx < 0 || targetIdx >= personSongs.length) return;
    const fullIds = items.map((it) => it.id);
    const fullA = fullIds.indexOf(personSongs[idxInPerson].id);
    const fullB = fullIds.indexOf(personSongs[targetIdx].id);
    if (fullA === -1 || fullB === -1) return;
    [fullIds[fullA], fullIds[fullB]] = [fullIds[fullB], fullIds[fullA]];
    await commitOrder(fullIds);
  };

  const handleDropOnRow = async (targetId: string) => {
    if (!draggedId || draggedId === targetId) {
      setDraggedId(null);
      return;
    }
    const ids = items.map((it) => it.id);
    const fromIdx = ids.indexOf(draggedId);
    const toIdx = ids.indexOf(targetId);
    setDraggedId(null);
    if (fromIdx === -1 || toIdx === -1) return;
    const [moved] = ids.splice(fromIdx, 1);
    ids.splice(toIdx, 0, moved);
    await commitOrder(ids, "已更新曲目順序");
  };

  const handleInterleave = async () => {
    if (items.length < 2) return;
    setReordering(true);
    try {
      await interleavePlaylist(roomCode);
      await onRefresh();
      onToast("已依點歌人輪流穿插排序（A1 → B1 → C1 ...）！");
    } catch (err: any) {
      onToast(err.message || "穿插排序失敗");
    } finally {
      setReordering(false);
    }
  };

  const copyText = (text: string) => {
    if (!text) return;
    navigator.clipboard.writeText(text);
    onToast(`已複製：${text}`);
  };

  const toggleStatus = async (item: PlaylistItem) => {
    const nextStatus =
      item.status === "queued" ? "singing" : item.status === "singing" ? "sung" : "queued";
    try {
      await updatePlaylistItem(roomCode, item.id, { status: nextStatus });
      await onRefresh();
    } catch (err: any) {
      onToast(err.message || "更新狀態失敗");
    }
  };

  const quickConfirmSung = async (item: PlaylistItem) => {
    const nextStatus = item.status === "sung" ? "queued" : "sung";
    try {
      await updatePlaylistItem(roomCode, item.id, { status: nextStatus });
      await onRefresh();
      onToast(nextStatus === "sung" ? `✓ 已確認唱過：${item.song_name}` : `已設回待唱：${item.song_name}`);
    } catch (err: any) {
      onToast(err.message || "更新狀態失敗");
    }
  };

  const quickToggleOrdered = async (item: PlaylistItem) => {
    const nextOrdered = item.is_ordered ? 0 : 1;
    try {
      await updatePlaylistItem(roomCode, item.id, { is_ordered: nextOrdered });
      await onRefresh();
      onToast(nextOrdered ? `📺 已點播：${item.song_name}` : `已取消點播標記：${item.song_name}`);
    } catch (err: any) {
      onToast(err.message || "更新點播狀態失敗");
    }
  };

  const saveWorkName = async (item: PlaylistItem) => {
    try {
      await updatePlaylistItem(roomCode, item.id, { work_name: workDraft });
      setEditingWorkId(null);
      await onRefresh();
    } catch (err: any) {
      onToast(err.message || "更新作品名失敗");
    }
  };

  const saveSongUrl = async (item: PlaylistItem) => {
    try {
      await updatePlaylistItem(roomCode, item.id, { song_url: songUrlDraft });
      setEditingSongUrlId(null);
      await onRefresh();
      onToast(songUrlDraft.trim() ? "已更新歌曲連結" : "已清除歌曲連結");
    } catch (err: any) {
      onToast(err.message || "更新連結失敗");
    }
  };

  const saveRefUrl = async (item: PlaylistItem) => {
    try {
      await updatePlaylistItem(roomCode, item.id, { youtube_url: refDraft });
      setEditingRefId(null);
      await onRefresh();
      onToast(refDraft.trim() ? "已儲存參考連結" : "已清除參考連結");
    } catch (err: any) {
      onToast(err.message || "更新連結失敗");
    }
  };

  const handleDelete = async (item: PlaylistItem) => {
    try {
      await deletePlaylistItem(roomCode, item.id);
      onToast(`已移除：${item.song_name}`);
      await onRefresh();
    } catch (err: any) {
      onToast(err.message || "刪除失敗");
    }
  };

  const handleUploadDrive = async (item: PlaylistItem) => {
    if (!item.media_job_id) return;
    setUploadingId(item.media_job_id);
    try {
      await retryUploadDrive(item.media_job_id);
      onToast("已成功上傳至 Google Drive！");
      await onRefresh();
    } catch (err: any) {
      onToast(err.message || "上傳 Google Drive 失敗");
    } finally {
      setUploadingId(null);
    }
  };

  const statusBadge = (status: PlaylistItem["status"]) => {
    if (status === "singing") {
      return (
        <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-fuchsia-500/20 text-fuchsia-300 border border-fuchsia-500/40 animate-pulse">
          演唱中
        </span>
      );
    }
    if (status === "sung") {
      return (
        <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-slate-800 text-slate-400 border border-slate-700">
          已唱過
        </span>
      );
    }
    return (
      <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
        待唱
      </span>
    );
  };

  return (
    <section className="bg-slate-900/75 border border-slate-800 rounded-2xl shadow-xl overflow-hidden">
      {/* Toolbar */}
      <div className="p-4 sm:p-5 border-b border-slate-800 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-bold text-white flex items-center gap-2">
            本次卡拉 OK 共編歌單
            <span className="text-xs px-2 py-0.5 rounded-full bg-slate-800 text-slate-300 font-normal">
              共 {items.length} 首
            </span>
          </h2>
          <p className="text-xs text-slate-400 mt-0.5">
            點擊編號可直接複製輸入點歌機；每首歌皆可綁定 YouTube 影片下載轉成背景播放 MP4
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex rounded-xl bg-slate-950 p-1 border border-slate-800 text-xs">
            <button
              type="button"
              onClick={() => setViewMode("table")}
              className={`px-2.5 py-1 rounded-lg flex items-center gap-1 transition ${
                viewMode === "table"
                  ? "bg-fuchsia-600/30 text-white font-semibold border border-fuchsia-500/40"
                  : "text-slate-400 hover:text-slate-200"
              }`}
            >
              <LayoutList className="w-3.5 h-3.5" />
              表格總覽
            </button>
            <button
              type="button"
              onClick={() => setViewMode("by_person")}
              className={`px-2.5 py-1 rounded-lg flex items-center gap-1 transition ${
                viewMode === "by_person"
                  ? "bg-cyan-600/30 text-white font-semibold border border-cyan-500/40"
                  : "text-slate-400 hover:text-slate-200"
              }`}
            >
              <Columns3 className="w-3.5 h-3.5" />
              依人並排 ({groupedByPerson.length}人)
            </button>
          </div>

          <button
            type="button"
            disabled={reordering || items.length < 2}
            onClick={handleInterleave}
            className="px-3 py-1.5 rounded-xl bg-amber-500/20 border border-amber-400/50 hover:bg-amber-500/30 text-xs text-amber-200 font-semibold flex items-center gap-1.5 transition disabled:opacity-40"
            title="將待唱歌曲依點歌人順序自動輪流穿插（例 A1, B1, C1, A2, B2, C2...）"
          >
            {reordering ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Shuffle className="w-3.5 h-3.5 text-amber-300" />
            )}
            輪流穿插排序 (A1→B1→C1)
          </button>

          <div className="flex rounded-xl bg-slate-950 p-1 border border-slate-800 text-xs">
            {(
              [
                ["ALL", "全部"],
                ["JOYSOUND", "JOYSOUND"],
                ["DAM", "DAM"],
                ["HONNIN", "本人映像"],
                ["NOT_ORDERED", "未點播"],
                ["ORDERED", "已點播"],
                ["MINE", "我的點歌"],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setFilterSystem(key)}
                className={`px-2.5 py-1 rounded-lg transition ${
                  filterSystem === key
                    ? "bg-slate-800 text-white font-semibold"
                    : "text-slate-400 hover:text-slate-200"
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <input
            type="text"
            value={searchFilter}
            onChange={(e) => setSearchFilter(e.target.value)}
            placeholder="篩選歌單..."
            className="px-3 py-1.5 bg-slate-950 border border-slate-800 rounded-xl text-xs text-white placeholder-slate-500 focus:outline-none focus:border-fuchsia-500 w-36 sm:w-44"
          />

          <button
            type="button"
            onClick={onOpenSheetSyncModal}
            className={`px-3 py-1.5 rounded-xl border text-xs font-semibold flex items-center gap-1.5 transition ${
              sheetUrl
                ? "bg-emerald-500/20 border-emerald-400/50 text-emerald-200 hover:bg-emerald-500/30"
                : "bg-blue-600/20 border-blue-500/40 text-blue-200 hover:bg-blue-600/30"
            }`}
          >
            <Cloud className="w-3.5 h-3.5" />
            {sheetUrl ? "Google Sheet 同步中" : "連結 Google Sheet 儲存"}
          </button>

          <button
            type="button"
            onClick={onOpenImportModal}
            className="px-3 py-1.5 rounded-xl bg-emerald-600/20 border border-emerald-500/40 hover:bg-emerald-600/30 text-xs text-emerald-200 font-semibold flex items-center gap-1.5 transition"
          >
            <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-400" />
            匯入 Google Sheet / CSV
          </button>

          <a
            href={`/api/rooms/${encodeURIComponent(roomCode)}/playlist/export.csv`}
            className="px-3 py-1.5 rounded-xl border border-slate-700 hover:bg-slate-800 text-xs text-slate-200 flex items-center gap-1.5 transition"
          >
            <FileDown className="w-3.5 h-3.5 text-cyan-400" />
            匯出 CSV
          </a>
        </div>
      </div>

      {/* View Mode: Side-by-Side Per Person OR Table */}
      {viewMode === "by_person" ? (
        <div className="p-4 sm:p-5">
          {groupedByPerson.length === 0 ? (
            <div className="py-12 text-center text-slate-500 text-sm border border-dashed border-slate-800 rounded-xl">
              目前歌單還沒有符合條件的歌曲
            </div>
          ) : (
            <div className="flex gap-4 overflow-x-auto pb-2">
              {groupedByPerson.map(({ person, songs }) => {
                const queuedCnt = songs.filter((s) => s.status !== "sung").length;
                const orderedCnt = songs.filter((s) => Boolean(s.is_ordered)).length;
                const sungCnt = songs.filter((s) => s.status === "sung").length;
                return (
                  <div
                    key={person}
                    className="min-w-[295px] max-w-[350px] flex-1 shrink-0 rounded-2xl bg-slate-950/90 border border-slate-800 flex flex-col overflow-hidden"
                  >
                    <div className="p-3.5 border-b border-slate-800 bg-slate-900/70 flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <div className="w-7 h-7 rounded-lg bg-cyan-500/20 border border-cyan-500/30 flex items-center justify-center text-cyan-300 shrink-0">
                          <Users className="w-3.5 h-3.5" />
                        </div>
                        <span className="font-bold text-white text-sm truncate">{person}</span>
                      </div>
                      <div className="text-[11px] text-slate-400 shrink-0">
                        {songs.length}首 · 待{queuedCnt} · 點{orderedCnt} · 唱{sungCnt}
                      </div>
                    </div>

                    <div className="p-2.5 space-y-2 max-h-[540px] overflow-y-auto">
                      {songs.map((item, idxInPerson) => (
                        <div
                          key={item.id}
                          className={`p-3 rounded-xl border bg-slate-900/75 space-y-2 transition ${
                            item.status === "sung"
                              ? "border-slate-800/70 opacity-60"
                              : item.is_ordered
                              ? "border-amber-500/35"
                              : "border-slate-800 hover:border-slate-700"
                          }`}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5 text-[11px] text-slate-400">
                                <span className="font-mono font-bold text-fuchsia-300">
                                  #{idxInPerson + 1}
                                </span>
                                <span className="text-slate-600">
                                  (總序 {globalIndexMap[item.id] ?? "-"})
                                </span>
                                <span
                                  className={`px-1.5 py-0.2 rounded text-[10px] font-bold ${
                                    item.system === "JOYSOUND"
                                      ? "bg-rose-500/20 text-rose-300"
                                      : "bg-sky-500/20 text-sky-300"
                                  }`}
                                >
                                  {item.system}
                                </span>
                                {item.mv_type && (
                                  <span className="px-1.5 py-0.2 rounded-full text-[10px] bg-emerald-500/20 text-emerald-300">
                                    {item.mv_type}
                                  </span>
                                )}
                              </div>
                              <div className="font-semibold text-white text-sm mt-0.5 truncate">
                                {item.song_name}
                              </div>
                              {item.artist_name && (
                                <div className="text-[11px] text-slate-400 truncate">
                                  {item.artist_name}
                                </div>
                              )}
                            </div>

                            <div className="flex flex-col gap-0.5 shrink-0">
                              <button
                                type="button"
                                disabled={reordering || idxInPerson === 0}
                                onClick={() => moveWithinPerson(songs, idxInPerson, -1)}
                                className="p-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 disabled:opacity-30"
                                title="上移"
                              >
                                <ArrowUp className="w-3 h-3" />
                              </button>
                              <button
                                type="button"
                                disabled={reordering || idxInPerson === songs.length - 1}
                                onClick={() => moveWithinPerson(songs, idxInPerson, 1)}
                                className="p-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 disabled:opacity-30"
                                title="下移"
                              >
                                <ArrowDown className="w-3 h-3" />
                              </button>
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center justify-between gap-1.5 pt-1 border-t border-slate-800/80">
                            {item.song_number ? (
                              <button
                                type="button"
                                onClick={() => copyText(item.song_number)}
                                className="inline-flex items-center gap-1 font-mono text-xs text-cyan-300 hover:text-cyan-200"
                              >
                                {item.song_number}
                                <Copy className="w-3 h-3" />
                              </button>
                            ) : (
                              <span className="text-[11px] text-slate-600">無編號</span>
                            )}

                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => quickToggleOrdered(item)}
                                className={`px-2 py-0.5 rounded text-[11px] font-semibold border ${
                                  item.is_ordered
                                    ? "bg-amber-500/25 border-amber-400/50 text-amber-200"
                                    : "bg-slate-800 border-slate-700 text-slate-300 hover:border-amber-400"
                                }`}
                              >
                                {item.is_ordered ? "已點播" : "點播"}
                              </button>
                              <button
                                type="button"
                                onClick={() => quickConfirmSung(item)}
                                className={`px-2 py-0.5 rounded text-[11px] font-semibold border ${
                                  item.status === "sung"
                                    ? "bg-emerald-600/25 border-emerald-400/50 text-emerald-300"
                                    : "bg-slate-800 border-slate-700 text-slate-300 hover:border-emerald-400"
                                }`}
                              >
                                {item.status === "sung" ? "已唱" : "確認已唱"}
                              </button>
                              <button
                                type="button"
                                onClick={() => onOpenKtvRemote(item)}
                                className="p-1 rounded bg-fuchsia-600/20 border border-fuchsia-500/30 text-fuchsia-200"
                                title="現場點歌"
                              >
                                <Smartphone className="w-3 h-3" />
                              </button>
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      ) : (
      <div className="overflow-x-auto">
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="border-b border-slate-800 bg-slate-950/60 text-[11px] uppercase tracking-wider text-slate-400">
              <th className="py-3 px-4 w-24">順序</th>
              <th className="py-3 px-4">曲名 / 點歌人</th>
              <th className="py-3 px-4">JOYSOUND / DAM 編號</th>
              <th className="py-3 px-4">作品名 / 主題</th>
              <th className="py-3 px-4">連結</th>
              <th className="py-3 px-4">檔案下載 / Google Drive 背景</th>
              <th className="py-3 px-4 text-right">操作</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-800/70 text-sm">
            {filtered.length === 0 ? (
              <tr>
                <td colSpan={7} className="py-12 text-center text-slate-500 text-sm">
                  目前歌單還沒有符合條件的歌曲，快從上方搜尋 JOYSOUND 或 DAM 加入吧！
                </td>
              </tr>
            ) : (
              filtered.map((item, idx) => (
                <tr
                  key={item.id}
                  draggable
                  onDragStart={() => setDraggedId(item.id)}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={() => handleDropOnRow(item.id)}
                  className={`hover:bg-slate-800/35 transition ${
                    item.status === "sung" ? "opacity-60" : ""
                  } ${draggedId === item.id ? "bg-fuchsia-950/30" : ""}`}
                >
                  <td className="py-3.5 px-4 text-xs text-slate-400 font-mono whitespace-nowrap">
                    <div className="flex items-center gap-1.5">
                      <GripVertical className="w-3.5 h-3.5 text-slate-600 cursor-grab shrink-0" />
                      <span className="w-5 text-center">{idx + 1}</span>
                      <div className="flex flex-col gap-0.5">
                        <button
                          type="button"
                          disabled={reordering || idx === 0}
                          onClick={() => moveItemByDelta(item.id, -1)}
                          className="p-0.5 rounded hover:bg-slate-700 text-slate-400 hover:text-white disabled:opacity-25"
                          title="上移一格"
                        >
                          <ArrowUp className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          disabled={reordering || idx === filtered.length - 1}
                          onClick={() => moveItemByDelta(item.id, 1)}
                          className="p-0.5 rounded hover:bg-slate-700 text-slate-400 hover:text-white disabled:opacity-25"
                          title="下移一格"
                        >
                          <ArrowDown className="w-3 h-3" />
                        </button>
                      </div>
                    </div>
                  </td>

                  {/* 曲名 */}
                  <td className="py-3.5 px-4">
                    <div className="font-semibold text-white">{item.song_name}</div>
                    <div className="flex flex-wrap items-center gap-2 mt-1 text-xs text-slate-400">
                      {item.artist_name && <span>{item.artist_name}</span>}
                      <span className="px-1.5 py-0.5 rounded bg-slate-800 text-slate-300 text-[11px]">
                        點歌：{item.added_by}
                      </span>
                      <button type="button" onClick={() => toggleStatus(item)} title="點擊切換狀態">
                        {statusBadge(item.status)}
                      </button>
                      {Boolean(item.is_ordered) && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-amber-500/20 text-amber-300 border border-amber-500/40">
                          <Radio className="w-3 h-3" />
                          已點播
                        </span>
                      )}
                    </div>
                  </td>

                  {/* 編號與本人映像 / 支援機種 */}
                  <td className="py-3.5 px-4">
                    <div className="flex flex-wrap items-center gap-1.5 whitespace-nowrap">
                      <span
                        className={`px-2 py-0.5 rounded text-[11px] font-bold ${
                          item.system === "JOYSOUND"
                            ? "bg-rose-500/20 text-rose-300 border border-rose-500/30"
                            : item.system === "DAM"
                            ? "bg-sky-500/20 text-sky-300 border border-sky-500/30"
                            : "bg-slate-700 text-slate-300"
                        }`}
                      >
                        {item.system}
                      </span>
                      {item.song_number ? (
                        <button
                          type="button"
                          onClick={() => copyText(item.song_number)}
                          className="inline-flex items-center gap-1 font-mono font-semibold text-cyan-300 hover:text-cyan-200 bg-cyan-500/10 px-2 py-0.5 rounded-lg border border-cyan-500/20"
                          title="複製點歌編號"
                        >
                          {item.song_number}
                          <Copy className="w-3 h-3" />
                        </button>
                      ) : (
                        <span className="text-xs text-slate-500">—</span>
                      )}
                      {item.mv_type && (
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                            item.mv_type === "本人映像"
                              ? "bg-emerald-500/20 text-emerald-300 border-emerald-500/40"
                              : item.mv_type === "アニメ映像"
                              ? "bg-amber-500/20 text-amber-300 border-amber-500/40"
                              : "bg-purple-500/20 text-purple-300 border-purple-500/40"
                          }`}
                        >
                          {item.mv_type}
                        </span>
                      )}
                    </div>
                    {item.compatible_models && (
                      <div className="flex flex-wrap gap-1 mt-1.5 max-w-[260px]">
                        {item.compatible_models.split(" / ").map((m) => (
                          <span
                            key={m}
                            className="px-1.5 py-0.5 rounded bg-slate-950 border border-slate-800 text-[10px] text-slate-300"
                          >
                            {m}
                          </span>
                        ))}
                      </div>
                    )}
                  </td>

                  {/* 作品名 */}
                  <td className="py-3.5 px-4 max-w-xs">
                    {editingWorkId === item.id ? (
                      <div className="flex items-center gap-1.5">
                        <input
                          type="text"
                          value={workDraft}
                          onChange={(e) => setWorkDraft(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") saveWorkName(item);
                            if (e.key === "Escape") setEditingWorkId(null);
                          }}
                          autoFocus
                          className="w-full px-2 py-1 bg-slate-950 border border-cyan-500 rounded text-xs text-white"
                        />
                        <button
                          type="button"
                          onClick={() => saveWorkName(item)}
                          className="text-xs px-2 py-1 rounded bg-cyan-600 text-white"
                        >
                          存
                        </button>
                      </div>
                    ) : (
                      <div className="group flex items-center gap-1.5">
                        <span className="text-xs text-amber-200/90 line-clamp-2">
                          {item.work_name || <span className="text-slate-600">未標註作品</span>}
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            setEditingWorkId(item.id);
                            setWorkDraft(item.work_name || "");
                          }}
                          className="opacity-0 group-hover:opacity-100 text-slate-500 hover:text-white transition"
                          title="編輯作品名 / 主題"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    )}
                  </td>

                  {/* 連結 */}
                  <td className="py-3.5 px-4 whitespace-nowrap">
                    <div className="flex flex-col gap-1.5 text-xs">
                      {editingSongUrlId === item.id ? (
                        <div className="flex items-center gap-1">
                          <input
                            type="url"
                            value={songUrlDraft}
                            onChange={(e) => setSongUrlDraft(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === "Enter") saveSongUrl(item);
                              if (e.key === "Escape") setEditingSongUrlId(null);
                            }}
                            placeholder="貼上曲目/官網連結..."
                            autoFocus
                            className="w-40 px-2 py-1 bg-slate-950 border border-fuchsia-500 rounded text-[11px] text-white"
                          />
                          <button
                            type="button"
                            onClick={() => saveSongUrl(item)}
                            className="text-[11px] px-2 py-1 rounded bg-fuchsia-600 text-white"
                          >
                            存
                          </button>
                        </div>
                      ) : (
                        <div className="flex items-center gap-1.5">
                          {item.song_url ? (
                            <a
                              href={item.song_url}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-1 text-fuchsia-300 hover:text-fuchsia-200"
                            >
                              官網曲目
                              <ExternalLink className="w-3 h-3" />
                            </a>
                          ) : null}
                          <button
                            type="button"
                            onClick={() => {
                              setEditingSongUrlId(item.id);
                              setSongUrlDraft(item.song_url || "");
                            }}
                            className="inline-flex items-center gap-1 text-[11px] text-slate-400 hover:text-fuchsia-300"
                            title="編輯主連結"
                          >
                            <Edit3 className="w-3 h-3" />
                            {item.song_url ? "編輯" : "+ 主連結"}
                          </button>
                        </div>
                      )}
                      {editingRefId === item.id ? (
                        <div className="flex items-center gap-1 mt-0.5">
                          <input
                            type="url"
                            value={refDraft}
                            onChange={(e) => setRefDraft(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === "Enter") saveRefUrl(item);
                              if (e.key === "Escape") setEditingRefId(null);
                            }}
                            placeholder="貼上參考網址..."
                            autoFocus
                            className="w-40 px-2 py-1 bg-slate-950 border border-cyan-500 rounded text-[11px] text-white"
                          />
                          <button
                            type="button"
                            onClick={() => saveRefUrl(item)}
                            className="text-[11px] px-2 py-1 rounded bg-cyan-600 text-white"
                          >
                            存
                          </button>
                        </div>
                      ) : (
                        <div className="flex items-center gap-1.5">
                          {item.youtube_url ? (
                            <a
                              href={item.youtube_url}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-1 text-rose-400 hover:text-rose-300"
                            >
                              <Youtube className="w-3 h-3" />
                              參考連結
                            </a>
                          ) : null}
                          <button
                            type="button"
                            onClick={() => {
                              setEditingRefId(item.id);
                              setRefDraft(item.youtube_url || "");
                            }}
                            className="inline-flex items-center gap-1 text-[11px] text-slate-400 hover:text-cyan-300"
                            title="僅貼上參考連結（不下載檔案）"
                          >
                            <Link2 className="w-3 h-3" />
                            {item.youtube_url ? "編輯" : "+ 貼參考連結"}
                          </button>
                        </div>
                      )}
                    </div>
                  </td>

                  {/* 檔案下載 */}
                  <td className="py-3.5 px-4">
                    {!item.media_job_id ? (
                      <button
                        type="button"
                        onClick={() => onOpenYoutubeForSong(item)}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs text-slate-200 border border-slate-700 transition"
                      >
                        <Video className="w-3.5 h-3.5 text-rose-400" />
                        貼 YouTube 轉背景
                      </button>
                    ) : item.media_status === "completed" ? (
                      <div className="flex flex-wrap items-center gap-1.5">
                        {item.download_url && (
                          <a
                            href={item.download_url}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold transition"
                          >
                            <Download className="w-3.5 h-3.5" />
                            下載 MP4
                          </a>
                        )}
                        {item.media_gdrive_link ? (
                          <a
                            href={item.media_gdrive_link}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-blue-600/20 border border-blue-500/40 text-blue-300 hover:bg-blue-600/30 text-xs font-semibold transition"
                          >
                            <Cloud className="w-3.5 h-3.5" />
                            Google Drive
                          </a>
                        ) : (
                          <button
                            type="button"
                            disabled={uploadingId === item.media_job_id}
                            onClick={() => handleUploadDrive(item)}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-slate-700 text-xs text-slate-300 hover:bg-slate-800"
                            title="上傳到 Google Drive"
                          >
                            {uploadingId === item.media_job_id ? (
                              <Loader2 className="w-3 h-3 animate-spin" />
                            ) : (
                              <Cloud className="w-3 h-3" />
                            )}
                            存至 Drive
                          </button>
                        )}
                        {item.media_local_drive_path && (
                          <span className="inline-flex items-center gap-1 text-[11px] text-emerald-300">
                            <CheckCircle2 className="w-3 h-3" />
                            已同步本機 Drive
                          </span>
                        )}
                      </div>
                    ) : item.media_status === "failed" ? (
                      <div className="flex items-center gap-2">
                        <span className="text-xs text-rose-400">下載失敗</span>
                        <button
                          type="button"
                          onClick={() => onOpenYoutubeForSong(item)}
                          className="text-xs underline text-slate-300 hover:text-white"
                        >
                          重試
                        </button>
                      </div>
                    ) : (
                      <div className="w-44">
                        <div className="flex items-center justify-between text-[11px] text-cyan-300 mb-1">
                          <span className="truncate">{item.media_message || "處理中..."}</span>
                          <span>{item.media_progress ?? 0}%</span>
                        </div>
                        <div className="h-1.5 bg-slate-800 rounded-full overflow-hidden">
                          <div
                            className="h-full bg-gradient-to-r from-fuchsia-500 to-cyan-400 transition-all duration-300"
                            style={{ width: `${item.media_progress ?? 10}%` }}
                          />
                        </div>
                      </div>
                    )}
                  </td>

                  {/* 操作 */}
                  <td className="py-3.5 px-4 text-right whitespace-nowrap">
                    <div className="inline-flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => quickToggleOrdered(item)}
                        className={`px-2.5 py-1 rounded-lg text-xs font-semibold border inline-flex items-center gap-1 transition ${
                          item.is_ordered
                            ? "bg-amber-500/25 border-amber-400/60 text-amber-200 hover:bg-slate-800"
                            : "bg-slate-800 hover:bg-amber-600/80 border-slate-700 hover:border-amber-400 text-slate-200 hover:text-white"
                        }`}
                        title={item.is_ordered ? "點此取消已點播標記" : "標記已在點歌機點播排隊"}
                      >
                        <Radio className="w-3.5 h-3.5" />
                        {item.is_ordered ? "已點播" : "點播"}
                      </button>

                      <button
                        type="button"
                        onClick={() => quickConfirmSung(item)}
                        className={`px-2.5 py-1 rounded-lg text-xs font-semibold border inline-flex items-center gap-1 transition ${
                          item.status === "sung"
                            ? "bg-emerald-600/25 border-emerald-500/40 text-emerald-300 hover:bg-slate-800"
                            : "bg-slate-800 hover:bg-emerald-600 border-slate-700 hover:border-emerald-500 text-slate-200 hover:text-white"
                        }`}
                        title={item.status === "sung" ? "點此設回待唱" : "確認我們已經唱完這首歌"}
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        {item.status === "sung" ? "已確認" : "確認已唱"}
                      </button>

                      <button
                        type="button"
                        onClick={() => onOpenKtvRemote(item)}
                        className="px-2.5 py-1 rounded-lg bg-fuchsia-600/20 hover:bg-fuchsia-600/35 border border-fuchsia-500/40 text-fuchsia-200 text-xs font-semibold inline-flex items-center gap-1 transition"
                        title="開啟包廂現場點歌放大編號與 JOYSOUND App 連動助手"
                      >
                        <Smartphone className="w-3.5 h-3.5" />
                        現場點歌
                      </button>

                      <button
                        type="button"
                        onClick={() => handleDelete(item)}
                        className="p-1.5 rounded-lg text-slate-500 hover:text-rose-400 hover:bg-rose-500/10 transition"
                        title="從歌單移除"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
      )}
    </section>
  );
};
