import React, { useState } from "react";
import {
  Check,
  ChevronRight,
  Copy,
  Cpu,
  ExternalLink,
  Film,
  Link2,
  Loader2,
  Music2,
  Plus,
  Radio,
  Search,
  Sparkles,
  Video,
} from "lucide-react";
import { getJoysoundWorkSongs, parseKaraokeUrl, searchKaraoke } from "../api";
import type { KaraokeSystem, PlaylistItem, SearchSong, SongVariant, WorkItem } from "../types";

interface Props {
  playlistItems: PlaylistItem[];
  onAddSong: (song: {
    system: KaraokeSystem;
    song_name: string;
    artist_name: string;
    song_number: string;
    work_name: string;
    song_url: string;
    mv_type?: string;
    compatible_models?: string;
    youtube_url?: string;
  }) => Promise<void>;
  onToggleSung: (item: PlaylistItem) => Promise<void>;
  onToggleOrdered: (item: PlaylistItem) => Promise<void>;
  onToast: (msg: string) => void;
}

export const SearchPanel: React.FC<Props> = ({
  playlistItems,
  onAddSong,
  onToggleSung,
  onToggleOrdered,
  onToast,
}) => {
  const [query, setQuery] = useState("");
  const [system, setSystem] = useState<"all" | "joysound" | "dam">("all");
  const [searchType, setSearchType] = useState<"all" | "song" | "work" | "artist">("all");
  const [preferHonnin, setPreferHonnin] = useState(true);
  const [onlyHonnin, setOnlyHonnin] = useState(false);
  const [loading, setLoading] = useState(false);
  const [songs, setSongs] = useState<SearchSong[]>([]);
  const [works, setWorks] = useState<WorkItem[]>([]);
  const [activeWork, setActiveWork] = useState<string>("");
  const [hasSearched, setHasSearched] = useState(false);
  const [addingId, setAddingId] = useState<string | null>(null);
  const [addedIds, setAddedIds] = useState<Set<string>>(new Set());
  const [selectedVariants, setSelectedVariants] = useState<Record<string, SongVariant>>({});

  // Manual / URL paste mode
  const [showManual, setShowManual] = useState(false);
  const [pasteUrl, setPasteUrl] = useState("");
  const [parsingUrl, setParsingUrl] = useState(false);
  const [manualForm, setManualForm] = useState({
    system: "JOYSOUND" as KaraokeSystem,
    song_name: "",
    artist_name: "",
    song_number: "",
    work_name: "",
    song_url: "",
    mv_type: "",
    compatible_models: "",
    youtube_url: "",
  });

  const handleSearch = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!query.trim()) return;
    setLoading(true);
    setHasSearched(true);
    setActiveWork("");
    setSelectedVariants({});
    try {
      const res = await searchKaraoke({
        q: query.trim(),
        system,
        search_type: searchType,
        limit: 24,
        prefer_honnin: preferHonnin,
        only_honnin: onlyHonnin,
      });
      setSongs(res.songs);
      setWorks(res.works);
    } catch (err: any) {
      onToast(err.message || "搜尋失敗");
    } finally {
      setLoading(false);
    }
  };

  const handleExpandWork = async (work: WorkItem) => {
    setLoading(true);
    setActiveWork(work.title);
    setSelectedVariants({});
    try {
      const res = await getJoysoundWorkSongs(work.id, work.title);
      setSongs(res.songs);
    } catch (err: any) {
      onToast(err.message || "載入作品曲目失敗");
    } finally {
      setLoading(false);
    }
  };

  const getEffectiveSong = (s: SearchSong) => {
    const v = selectedVariants[s.id];
    const songNumber = v ? v.song_number : s.song_number;
    const mvType = v ? v.mv_type : (s.mv_type || "");
    const models = v ? v.compatible_models : (s.compatible_models || []);
    return {
      songNumber,
      mvType,
      models,
      hasHonnin: mvType === "本人映像" || Boolean(!v && s.has_honnin_mv),
    };
  };

  const handleAdd = async (s: SearchSong) => {
    const eff = getEffectiveSong(s);
    setAddingId(s.id);
    try {
      await onAddSong({
        system: s.system,
        song_name: s.song_name,
        artist_name: s.artist_name,
        song_number: eff.songNumber,
        work_name: s.work_name,
        song_url: s.song_url,
        mv_type: eff.mvType,
        compatible_models: eff.models.join(" / "),
      });
      setAddedIds((prev) => new Set(prev).add(s.id));
      onToast(`已加入歌單：${s.song_name} (${s.system} ${eff.songNumber})`);
    } catch (err: any) {
      onToast(err.message || "加入失敗");
    } finally {
      setAddingId(null);
    }
  };

  const handleParseUrl = async () => {
    if (!pasteUrl.trim()) return;
    setParsingUrl(true);
    try {
      const { song } = await parseKaraokeUrl(pasteUrl.trim());
      setManualForm({
        system: song.system,
        song_name: song.song_name,
        artist_name: song.artist_name,
        song_number: song.song_number,
        work_name: song.work_name,
        song_url: song.song_url,
        mv_type: song.mv_type || "",
        compatible_models: (song.compatible_models || []).join(" / "),
        youtube_url: "",
      });
      onToast("已自動解析歌曲資訊，確認後即可加入！");
    } catch (err: any) {
      onToast(err.message || "無法解析此網址");
    } finally {
      setParsingUrl(false);
    }
  };

  const handleManualSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!manualForm.song_name.trim()) return;
    await onAddSong(manualForm);
    onToast(`已手動加入：${manualForm.song_name}`);
    setManualForm({
      system: "JOYSOUND",
      song_name: "",
      artist_name: "",
      song_number: "",
      work_name: "",
      song_url: "",
      mv_type: "",
      compatible_models: "",
      youtube_url: "",
    });
    setPasteUrl("");
  };

  const copyNum = (num: string) => {
    navigator.clipboard.writeText(num);
    onToast(`已複製編號：${num}`);
  };

  return (
    <section className="bg-slate-900/75 border border-slate-800 rounded-2xl p-4 sm:p-5 shadow-xl">
      <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-lg bg-fuchsia-500/15 border border-fuchsia-500/30 flex items-center justify-center text-fuchsia-400">
            <Search className="w-4 h-4" />
          </div>
          <div>
            <h2 className="text-base font-bold text-white">搜尋 JOYSOUND / DAM 曲庫</h2>
            <p className="text-xs text-slate-400">
              輸入曲名、動畫作品、主題或歌手關鍵字，一鍵查編號並加入共編歌單
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => setShowManual((v) => !v)}
          className="text-xs px-3 py-1.5 rounded-lg border border-slate-700 text-slate-300 hover:bg-slate-800 flex items-center gap-1.5 transition"
        >
          <Link2 className="w-3.5 h-3.5" />
          {showManual ? "隱藏手動/貼網址" : "貼上歌曲網址 / 手動補登"}
        </button>
      </div>

      {/* Search Form */}
      <form onSubmit={handleSearch} className="space-y-3">
        <div className="flex flex-col sm:flex-row gap-2.5">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-slate-500 absolute left-3.5 top-3.5" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="輸入關鍵字，例如：鬼滅、残響散歌、Ado、推しの子、吉卜力..."
              className="w-full pl-10 pr-4 py-2.5 bg-slate-950 border border-slate-700/80 rounded-xl text-sm text-white placeholder-slate-500 focus:outline-none focus:border-fuchsia-500"
            />
          </div>
          <button
            type="submit"
            disabled={loading}
            className="px-5 py-2.5 rounded-xl bg-gradient-to-r from-fuchsia-600 to-cyan-600 hover:from-fuchsia-500 hover:to-cyan-500 text-white text-sm font-semibold shadow-lg shadow-fuchsia-600/20 disabled:opacity-50 flex items-center justify-center gap-2 shrink-0 transition"
          >
            {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Search className="w-4 h-4" />}
            即時搜尋
          </button>
        </div>

        {/* Filters */}
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="text-slate-400 mr-1">系統：</span>
          {(
            [
              ["all", "雙系統 (JOYSOUND + DAM)"],
              ["joysound", "JOYSOUND"],
              ["dam", "DAM"],
            ] as const
          ).map(([val, label]) => (
            <button
              key={val}
              type="button"
              onClick={() => setSystem(val)}
              className={`px-2.5 py-1 rounded-lg border transition ${
                system === val
                  ? val === "joysound"
                    ? "bg-rose-500/20 border-rose-500/50 text-rose-200 font-semibold"
                    : val === "dam"
                    ? "bg-sky-500/20 border-sky-500/50 text-sky-200 font-semibold"
                    : "bg-fuchsia-500/20 border-fuchsia-500/50 text-fuchsia-200 font-semibold"
                  : "border-slate-800 text-slate-400 hover:text-slate-200"
              }`}
            >
              {label}
            </button>
          ))}

          <span className="text-slate-700 mx-1">|</span>
          <span className="text-slate-400 mr-1">類型：</span>
          {(
            [
              ["all", "綜合"],
              ["work", "主題 / 作品 / 專輯"],
              ["song", "曲名"],
              ["artist", "歌手"],
            ] as const
          ).map(([val, label]) => (
            <button
              key={val}
              type="button"
              onClick={() => setSearchType(val)}
              className={`px-2.5 py-1 rounded-lg border transition ${
                searchType === val
                  ? "bg-slate-800 border-slate-600 text-white font-semibold"
                  : "border-slate-800 text-slate-400 hover:text-slate-200"
              }`}
            >
              {label}
            </button>
          ))}

          <span className="text-slate-700 mx-1">|</span>
          <label className="inline-flex items-center gap-1.5 cursor-pointer px-2.5 py-1 rounded-lg border border-slate-800 hover:border-emerald-500/40 text-slate-300">
            <input
              type="checkbox"
              checked={preferHonnin}
              onChange={(e) => setPreferHonnin(e.target.checked)}
              className="rounded border-slate-700 text-emerald-500"
            />
            <span>優先排前「本人映像」</span>
          </label>
          <label className="inline-flex items-center gap-1.5 cursor-pointer px-2.5 py-1 rounded-lg border border-slate-800 hover:border-fuchsia-500/40 text-slate-300">
            <input
              type="checkbox"
              checked={onlyHonnin}
              onChange={(e) => setOnlyHonnin(e.target.checked)}
              className="rounded border-slate-700 text-fuchsia-500"
            />
            <span>只看本人映像</span>
          </label>
        </div>
      </form>

      {/* Manual / URL Parse Box */}
      {showManual && (
        <div className="mt-4 p-4 rounded-xl bg-slate-950/90 border border-slate-800 space-y-3">
          <div className="flex flex-col sm:flex-row gap-2">
            <input
              type="url"
              value={pasteUrl}
              onChange={(e) => setPasteUrl(e.target.value)}
              placeholder="貼上 JOYSOUND 或 DAM 歌曲頁網址自動抓取（例 joysound.com/web/search/song/899466）"
              className="flex-1 px-3 py-2 bg-slate-900 border border-slate-800 rounded-lg text-xs text-white placeholder-slate-500 focus:outline-none focus:border-cyan-500"
            />
            <button
              type="button"
              onClick={handleParseUrl}
              disabled={parsingUrl}
              className="px-3.5 py-2 rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white text-xs font-semibold flex items-center justify-center gap-1.5"
            >
              {parsingUrl ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
              解析網址
            </button>
          </div>
          <form onSubmit={handleManualSubmit} className="grid grid-cols-1 sm:grid-cols-6 gap-2">
            <select
              value={manualForm.system}
              onChange={(e) =>
                setManualForm({ ...manualForm, system: e.target.value as KaraokeSystem })
              }
              className="px-2.5 py-2 bg-slate-900 border border-slate-800 rounded-lg text-xs text-white"
            >
              <option value="JOYSOUND">JOYSOUND</option>
              <option value="DAM">DAM</option>
              <option value="OTHER">其他</option>
            </select>
            <input
              type="text"
              required
              placeholder="曲名 *"
              value={manualForm.song_name}
              onChange={(e) => setManualForm({ ...manualForm, song_name: e.target.value })}
              className="sm:col-span-2 px-3 py-2 bg-slate-900 border border-slate-800 rounded-lg text-xs text-white"
            />
            <input
              type="text"
              placeholder="選曲編號"
              value={manualForm.song_number}
              onChange={(e) => setManualForm({ ...manualForm, song_number: e.target.value })}
              className="px-3 py-2 bg-slate-900 border border-slate-800 rounded-lg text-xs text-white font-mono"
            />
            <input
              type="text"
              placeholder="作品名 / 主題 / 專輯"
              value={manualForm.work_name}
              onChange={(e) => setManualForm({ ...manualForm, work_name: e.target.value })}
              className="px-3 py-2 bg-slate-900 border border-slate-800 rounded-lg text-xs text-white"
            />
            <button
              type="submit"
              className="px-3 py-2 rounded-lg bg-fuchsia-600 hover:bg-fuchsia-500 text-white text-xs font-semibold flex items-center justify-center gap-1"
            >
              <Plus className="w-3.5 h-3.5" />
              新增
            </button>
          </form>
        </div>
      )}

      {/* Matching Works / Themes Pills */}
      {works.length > 0 && (
        <div className="mt-4">
          <div className="text-xs text-slate-400 mb-2 flex items-center gap-1.5">
            <Film className="w-3.5 h-3.5 text-amber-400" />
            找到相關主題 / 作品 / 節目（點選可展開全部收錄曲）：
          </div>
          <div className="flex flex-wrap gap-2">
            {works.map((w) => (
              <button
                key={w.id}
                type="button"
                onClick={() => handleExpandWork(w)}
                className={`px-3 py-1.5 rounded-xl text-xs border flex items-center gap-1 transition ${
                  activeWork === w.title
                    ? "bg-amber-500/20 border-amber-400 text-amber-200 font-semibold"
                    : "bg-slate-950 border-slate-800 text-slate-300 hover:border-amber-500/50 hover:text-white"
                }`}
              >
                {w.title}
                <ChevronRight className="w-3.5 h-3.5 opacity-70" />
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Search Results List */}
      {hasSearched && (
        <div className="mt-4">
          {loading ? (
            <div className="py-8 text-center text-slate-400 text-sm flex items-center justify-center gap-2">
              <Loader2 className="w-4 h-4 animate-spin text-fuchsia-400" />
              正在向 JOYSOUND / DAM 查詢曲目與編號...
            </div>
          ) : songs.length === 0 ? (
            <div className="py-6 text-center text-slate-500 text-sm border border-dashed border-slate-800 rounded-xl">
              找不到相符曲目。可以試試日文原名，或點右上角「貼上歌曲網址 / 手動補登」。
            </div>
          ) : (
            <div className="max-h-80 overflow-y-auto pr-1 space-y-2">
              {songs.map((s) => {
                const isAdded = addedIds.has(s.id);
                const eff = getEffectiveSong(s);
                const existingItem = playlistItems.find(
                  (it) =>
                    it.system === s.system &&
                    ((eff.songNumber && it.song_number === eff.songNumber) ||
                      it.song_name.trim().toLowerCase() === s.song_name.trim().toLowerCase())
                );
                const existingStatusText = existingItem
                  ? existingItem.status === "sung"
                    ? "已唱過 ✓"
                    : existingItem.status === "singing"
                    ? "演唱中"
                    : "待唱"
                  : "";
                return (
                  <div
                    key={s.id}
                    className={`flex flex-col sm:flex-row sm:items-center justify-between gap-2 p-3 rounded-xl bg-slate-950/80 border transition ${
                      existingItem
                        ? "border-cyan-500/45 hover:border-cyan-400"
                        : eff.hasHonnin
                        ? "border-emerald-500/35 hover:border-emerald-400/60"
                        : "border-slate-800/90 hover:border-slate-700"
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={`px-2 py-0.5 rounded text-[11px] font-bold tracking-wide ${
                            s.system === "JOYSOUND"
                              ? "bg-rose-500/20 text-rose-300 border border-rose-500/30"
                              : "bg-sky-500/20 text-sky-300 border border-sky-500/30"
                          }`}
                        >
                          {s.system}
                        </span>
                        {eff.mvType && (
                          <span
                            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold border ${
                              eff.mvType === "本人映像"
                                ? "bg-emerald-500/20 text-emerald-300 border-emerald-500/40"
                                : eff.mvType === "アニメ映像"
                                ? "bg-amber-500/20 text-amber-300 border-amber-500/40"
                                : "bg-purple-500/20 text-purple-300 border-purple-500/40"
                            }`}
                          >
                            <Video className="w-3 h-3" />
                            {eff.mvType}
                          </span>
                        )}
                        {existingItem && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-cyan-500/20 text-cyan-200 border border-cyan-500/40">
                            <Check className="w-3 h-3" />
                            已加入（{existingItem.added_by}
                            {existingItem.is_ordered ? " · 已點播" : ""} · {existingStatusText}）
                          </span>
                        )}
                        <span className="font-semibold text-white text-sm truncate">
                          {s.song_name}
                        </span>
                        {s.artist_name && (
                          <span className="text-xs text-slate-400 flex items-center gap-1">
                            <Music2 className="w-3 h-3" />
                            {s.artist_name}
                          </span>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 mt-1.5 text-xs text-slate-400">
                        <button
                          type="button"
                          onClick={() => copyNum(eff.songNumber)}
                          className="inline-flex items-center gap-1 font-mono text-cyan-300 hover:text-cyan-200"
                          title="點擊複製編號"
                        >
                          編號：{eff.songNumber}
                          <Copy className="w-3 h-3" />
                        </button>
                        {s.work_name && (
                          <span className="text-amber-300/90 truncate max-w-md">
                            作品：{s.work_name}
                          </span>
                        )}
                      </div>

                      {/* Compatible machine models */}
                      {eff.models.length > 0 && (
                        <div className="flex flex-wrap items-center gap-1.5 mt-1.5">
                          <span className="inline-flex items-center gap-1 text-[11px] text-slate-400">
                            <Cpu className="w-3 h-3 text-cyan-400" />
                            支援機種：
                          </span>
                          {eff.models.map((mName) => (
                            <span
                              key={mName}
                              className="px-1.5 py-0.5 rounded bg-slate-900 border border-slate-700/80 text-[10px] text-slate-200 font-medium"
                            >
                              {mName}
                            </span>
                          ))}
                        </div>
                      )}

                      {/* JOYSOUND variant switcher when multiple versions exist */}
                      {s.variants && s.variants.length > 1 && (
                        <div className="flex flex-wrap items-center gap-1.5 mt-2">
                          <span className="text-[11px] text-slate-500">版本切換：</span>
                          {s.variants.map((v) => {
                            const active = eff.songNumber === v.song_number;
                            return (
                              <button
                                key={v.song_number}
                                type="button"
                                onClick={() =>
                                  setSelectedVariants((prev) => ({ ...prev, [s.id]: v }))
                                }
                                className={`px-2 py-0.5 rounded-md text-[11px] border transition ${
                                  active
                                    ? "bg-fuchsia-500/25 border-fuchsia-400 text-fuchsia-200 font-semibold"
                                    : "bg-slate-900 border-slate-800 text-slate-400 hover:text-white"
                                }`}
                              >
                                {v.label} ({v.song_number})
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      {s.song_url && (
                        <a
                          href={s.song_url}
                          target="_blank"
                          rel="noreferrer"
                          className="p-2 rounded-lg border border-slate-800 text-slate-400 hover:text-white hover:border-slate-600 transition"
                          title="開啟官網頁面"
                        >
                          <ExternalLink className="w-3.5 h-3.5" />
                        </a>
                      )}
                      {existingItem && (
                        <>
                          <button
                            type="button"
                            onClick={() => onToggleOrdered(existingItem)}
                            className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1 border transition ${
                              existingItem.is_ordered
                                ? "bg-amber-500/25 border-amber-400/60 text-amber-200 hover:bg-slate-800"
                                : "bg-slate-800 border-slate-700 text-slate-200 hover:bg-amber-600/80 hover:border-amber-400"
                            }`}
                            title="標記是否已在點歌機點播"
                          >
                            <Radio className="w-3.5 h-3.5" />
                            {existingItem.is_ordered ? "已點播" : "點播"}
                          </button>

                          <button
                            type="button"
                            onClick={() => onToggleSung(existingItem)}
                            className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 border transition ${
                              existingItem.status === "sung"
                                ? "bg-emerald-600/25 border-emerald-400/50 text-emerald-200 hover:bg-emerald-600/35"
                                : "bg-cyan-600/25 border-cyan-400/50 text-cyan-200 hover:bg-emerald-600 hover:border-emerald-400 hover:text-white"
                            }`}
                            title={existingItem.status === "sung" ? "點此設回待唱" : "點此確認我們已唱完這首"}
                          >
                            <Check className="w-3.5 h-3.5" />
                            {existingItem.status === "sung" ? "已確認唱過" : "確認已唱"}
                          </button>
                        </>
                      )}
                      <button
                        type="button"
                        disabled={addingId === s.id}
                        onClick={() => handleAdd(s)}
                        className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition ${
                          existingItem || isAdded
                            ? "bg-slate-800 hover:bg-fuchsia-600 border border-slate-700 text-slate-200 hover:text-white"
                            : "bg-fuchsia-600 hover:bg-fuchsia-500 text-white"
                        }`}
                      >
                        {addingId === s.id ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Plus className="w-3.5 h-3.5" />
                        )}
                        {existingItem || isAdded ? "再加一次" : "加入歌單"}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </section>
  );
};
