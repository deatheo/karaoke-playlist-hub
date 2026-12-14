import React, { useEffect, useMemo, useState } from "react";
import {
  Check,
  ExternalLink,
  Flame,
  Loader2,
  Music2,
  Plus,
  RefreshCw,
  Search,
  Trophy,
} from "lucide-react";
import { getRankingCategories, getRankings, resolveRankingSong } from "../api";
import type {
  KaraokeSystem,
  PlaylistItem,
  RankingCategory,
  RankingEntry,
  RankingSideItem,
} from "../types";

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
  }) => Promise<void>;
  onToast: (msg: string) => void;
}

export const RankingsView: React.FC<Props> = ({ playlistItems, onAddSong, onToast }) => {
  const [categories, setCategories] = useState<RankingCategory[]>([]);
  const [activeCategory, setActiveCategory] = useState<string>("overall");
  const [source, setSource] = useState<"combined" | "joysound" | "dam">("combined");
  const [entries, setEntries] = useState<RankingEntry[]>([]);
  const [currentCatInfo, setCurrentCatInfo] = useState<RankingCategory | null>(null);
  const [loading, setLoading] = useState(false);
  const [filterText, setFilterText] = useState("");
  const [onlyBoth, setOnlyBoth] = useState(false);
  const [resolvingKey, setResolvingKey] = useState<string | null>(null);

  useEffect(() => {
    getRankingCategories()
      .then((res) => setCategories(res.categories))
      .catch(() => {});
  }, []);

  const loadRankings = async (cat: string, src: "combined" | "joysound" | "dam") => {
    setLoading(true);
    try {
      const res = await getRankings(cat, src);
      setEntries(res.entries);
      setCurrentCatInfo(res.category);
    } catch (err: any) {
      onToast(err.message || "載入榜單失敗");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadRankings(activeCategory, source);
  }, [activeCategory, source]);

  const filteredEntries = useMemo(() => {
    return entries.filter((e) => {
      if (onlyBoth && !e.both_systems) return false;
      if (filterText.trim()) {
        const q = filterText.toLowerCase();
        const hay = `${e.song_name} ${e.artist_name} ${e.dam?.song_number || ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [entries, filterText, onlyBoth]);

  const isInPlaylist = (system: "JOYSOUND" | "DAM", side: RankingSideItem | null) => {
    if (!side) return false;
    return playlistItems.some(
      (it) =>
        it.system === system &&
        ((side.song_number && it.song_number === side.song_number) ||
          it.song_name.trim().toLowerCase() === side.song_name.trim().toLowerCase())
    );
  };

  const handleAddFromChart = async (
    entryKey: string,
    system: "JOYSOUND" | "DAM",
    side: RankingSideItem
  ) => {
    const busyKey = `${entryKey}:${system}`;
    setResolvingKey(busyKey);
    try {
      let songData = {
        system: system as KaraokeSystem,
        song_name: side.song_name,
        artist_name: side.artist_name,
        song_number: side.song_number,
        work_name: "",
        song_url: side.song_url,
        mv_type: "",
        compatible_models: "",
      };

      try {
        const resolved = await resolveRankingSong({
          system,
          navi_group_id: side.navi_group_id || "",
          song_number: side.song_number || "",
        });
        if (resolved?.song) {
          songData = {
            system: resolved.song.system,
            song_name: resolved.song.song_name || side.song_name,
            artist_name: resolved.song.artist_name || side.artist_name,
            song_number: resolved.song.song_number || side.song_number,
            work_name: resolved.song.work_name || "",
            song_url: resolved.song.song_url || side.song_url,
            mv_type: resolved.song.mv_type || "",
            compatible_models: (resolved.song.compatible_models || []).join(" / "),
          };
        }
      } catch {
        // Fallback to basic chart entry if detail enrichment fails
      }

      await onAddSong(songData);
      onToast(
        `已加入歌單：${songData.song_name} (${songData.system} ${songData.song_number || ""})${
          songData.mv_type ? ` · ${songData.mv_type}` : ""
        }`
      );
    } catch (err: any) {
      onToast(err.message || "加入歌單失敗");
    } finally {
      setResolvingKey(null);
    }
  };

  const rankBadge = (rank: number) => {
    if (rank === 1) {
      return (
        <span className="w-8 h-8 rounded-xl bg-gradient-to-br from-amber-400 to-orange-500 text-slate-950 font-black text-sm flex items-center justify-center shadow-lg shadow-amber-500/25">
          1
        </span>
      );
    }
    if (rank === 2) {
      return (
        <span className="w-8 h-8 rounded-xl bg-gradient-to-br from-slate-200 to-slate-400 text-slate-950 font-black text-sm flex items-center justify-center">
          2
        </span>
      );
    }
    if (rank === 3) {
      return (
        <span className="w-8 h-8 rounded-xl bg-gradient-to-br from-amber-600 to-amber-800 text-white font-black text-sm flex items-center justify-center">
          3
        </span>
      );
    }
    return (
      <span className="w-8 h-8 rounded-xl bg-slate-950 border border-slate-800 text-slate-300 font-mono font-bold text-xs flex items-center justify-center">
        {rank}
      </span>
    );
  };

  return (
    <div className="space-y-5">
      {/* Header & Controls Card */}
      <section className="bg-slate-900/75 border border-slate-800 rounded-2xl p-4 sm:p-5 shadow-xl space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-amber-500/20 border border-amber-500/30 flex items-center justify-center text-amber-400">
              <Trophy className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base sm:text-lg font-bold text-white flex items-center gap-2">
                JOYSOUND &amp; DAM 熱度榜單 Top 100 參考
              </h2>
              <p className="text-xs text-slate-400">
                即時抓取官方近期點播與特別主題前 100 名；點「加入歌單」時會自動補抓選曲編號、本人映像與支援機種
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={loading}
            onClick={() => loadRankings(activeCategory, source)}
            className="px-3 py-1.5 rounded-xl border border-slate-700 hover:bg-slate-800 text-xs text-slate-200 flex items-center gap-1.5 self-start sm:self-auto"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
            重新整理榜單
          </button>
        </div>

        {/* Theme Categories */}
        <div className="flex flex-wrap gap-2">
          {categories.map((c) => (
            <button
              key={c.id}
              type="button"
              onClick={() => setActiveCategory(c.id)}
              className={`px-3 py-1.5 rounded-xl text-xs border transition ${
                activeCategory === c.id
                  ? "bg-gradient-to-r from-fuchsia-600/30 to-amber-500/25 border-fuchsia-400 text-white font-semibold"
                  : "bg-slate-950 border-slate-800 text-slate-300 hover:border-slate-600"
              }`}
            >
              {c.label}
            </button>
          ))}
        </div>

        {currentCatInfo && (
          <p className="text-xs text-slate-400">{currentCatInfo.description}</p>
        )}

        {/* Source & Filter Row */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-800/80">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="text-slate-400">榜單來源：</span>
            {(
              [
                ["combined", "雙系統綜合彙整 Top 100"],
                ["joysound", "JOYSOUND 榜單"],
                ["dam", "DAM 榜單"],
              ] as const
            ).map(([val, label]) => (
              <button
                key={val}
                type="button"
                onClick={() => setSource(val)}
                className={`px-3 py-1.5 rounded-lg border transition ${
                  source === val
                    ? val === "joysound"
                      ? "bg-rose-500/20 border-rose-500/50 text-rose-200 font-semibold"
                      : val === "dam"
                      ? "bg-sky-500/20 border-sky-500/50 text-sky-200 font-semibold"
                      : "bg-amber-500/20 border-amber-400/60 text-amber-200 font-semibold"
                    : "border-slate-800 text-slate-400 hover:text-white"
                }`}
              >
                {label}
              </button>
            ))}

            {source === "combined" && (
              <label className="inline-flex items-center gap-1.5 cursor-pointer px-2.5 py-1.5 rounded-lg border border-slate-800 text-slate-300 ml-1">
                <input
                  type="checkbox"
                  checked={onlyBoth}
                  onChange={(e) => setOnlyBoth(e.target.checked)}
                  className="rounded border-slate-700 text-amber-500"
                />
                <Flame className="w-3.5 h-3.5 text-amber-400" />
                <span>只看雙系統同時上榜</span>
              </label>
            )}
          </div>

          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-2.5" />
            <input
              type="text"
              value={filterText}
              onChange={(e) => setFilterText(e.target.value)}
              placeholder="在榜單內篩選歌名 / 歌手..."
              className="pl-8 pr-3 py-1.5 bg-slate-950 border border-slate-800 rounded-xl text-xs text-white placeholder-slate-500 focus:outline-none focus:border-fuchsia-500 w-56"
            />
          </div>
        </div>
      </section>

      {/* Chart Table / List */}
      <section className="bg-slate-900/75 border border-slate-800 rounded-2xl shadow-xl overflow-hidden">
        {loading ? (
          <div className="py-16 text-center text-slate-400 text-sm flex items-center justify-center gap-2">
            <Loader2 className="w-5 h-5 animate-spin text-fuchsia-400" />
            正在從 JOYSOUND / DAM 彙整前 100 名榜單...
          </div>
        ) : filteredEntries.length === 0 ? (
          <div className="py-12 text-center text-slate-500 text-sm">
            目前沒有符合篩選條件的榜單曲目
          </div>
        ) : (
          <div className="divide-y divide-slate-800/70">
            {filteredEntries.map((entry) => {
              const jsAdded = isInPlaylist("JOYSOUND", entry.joysound);
              const damAdded = isInPlaylist("DAM", entry.dam);
              return (
                <div
                  key={entry.key}
                  className="p-3.5 sm:px-5 flex flex-col md:flex-row md:items-center justify-between gap-3 hover:bg-slate-800/35 transition"
                >
                  <div className="flex items-center gap-3.5 min-w-0 flex-1">
                    <div className="shrink-0">{rankBadge(entry.combined_rank)}</div>

                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-bold text-white text-sm sm:text-base truncate">
                          {entry.song_name}
                        </span>
                        {entry.both_systems && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold bg-amber-500/20 text-amber-300 border border-amber-500/40">
                            <Flame className="w-3 h-3" />
                            雙系統上榜
                          </span>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 mt-1 text-xs text-slate-400">
                        {entry.artist_name && (
                          <span className="inline-flex items-center gap-1 text-slate-300">
                            <Music2 className="w-3 h-3 text-slate-400" />
                            {entry.artist_name}
                          </span>
                        )}
                        {entry.joysound && (
                          <a
                            href={entry.joysound.song_url}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 text-rose-300 hover:text-rose-200"
                          >
                            JOYSOUND #{entry.joysound.rank}
                            <ExternalLink className="w-3 h-3" />
                          </a>
                        )}
                        {entry.dam && (
                          <a
                            href={entry.dam.song_url}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 text-sky-300 hover:text-sky-200"
                          >
                            DAM #{entry.dam.rank} ({entry.dam.song_number})
                            <ExternalLink className="w-3 h-3" />
                          </a>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Quick Add Buttons */}
                  <div className="flex flex-wrap items-center gap-2 shrink-0 pl-11 md:pl-0">
                    {entry.joysound && (
                      <button
                        type="button"
                        disabled={resolvingKey === `${entry.key}:JOYSOUND`}
                        onClick={() => handleAddFromChart(entry.key, "JOYSOUND", entry.joysound!)}
                        className={`px-3 py-1.5 rounded-xl text-xs font-semibold border flex items-center gap-1.5 transition ${
                          jsAdded
                            ? "bg-emerald-500/15 border-emerald-500/40 text-emerald-300"
                            : "bg-rose-600/20 hover:bg-rose-600 border-rose-500/40 text-rose-200 hover:text-white"
                        }`}
                      >
                        {resolvingKey === `${entry.key}:JOYSOUND` ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : jsAdded ? (
                          <Check className="w-3.5 h-3.5" />
                        ) : (
                          <Plus className="w-3.5 h-3.5" />
                        )}
                        {jsAdded ? "已在歌單 (JS)" : "加 JOYSOUND"}
                      </button>
                    )}

                    {entry.dam && (
                      <button
                        type="button"
                        disabled={resolvingKey === `${entry.key}:DAM`}
                        onClick={() => handleAddFromChart(entry.key, "DAM", entry.dam!)}
                        className={`px-3 py-1.5 rounded-xl text-xs font-semibold border flex items-center gap-1.5 transition ${
                          damAdded
                            ? "bg-emerald-500/15 border-emerald-500/40 text-emerald-300"
                            : "bg-sky-600/20 hover:bg-sky-600 border-sky-500/40 text-sky-200 hover:text-white"
                        }`}
                      >
                        {resolvingKey === `${entry.key}:DAM` ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : damAdded ? (
                          <Check className="w-3.5 h-3.5" />
                        ) : (
                          <Plus className="w-3.5 h-3.5" />
                        )}
                        {damAdded ? "已在歌單 (DAM)" : "加 DAM"}
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
};
