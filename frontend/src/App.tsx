import { useCallback, useEffect, useState } from "react";
import {
  Cloud,
  Copy,
  ListMusic,
  LogOut,
  Mic2,
  RefreshCw,
  Share2,
  Trophy,
  Youtube,
} from "lucide-react";
import {
  addPlaylistItem,
  getGDriveStatus,
  getPlaylist,
  getRoomInfo,
  listMediaJobs,
  updatePlaylistItem,
} from "./api";
import { CloudSettingsModal } from "./components/CloudSettingsModal";
import { KtvRemoteModal } from "./components/KtvRemoteModal";
import { PlaylistTable } from "./components/PlaylistTable";
import { RankingsView } from "./components/RankingsView";
import { RoomAuthScreen } from "./components/RoomAuthScreen";
import { SearchPanel } from "./components/SearchPanel";
import { SheetImportModal } from "./components/SheetImportModal";
import { SheetSyncModal } from "./components/SheetSyncModal";
import { YoutubeBgModal } from "./components/YoutubeBgModal";
import type {
  GDriveStatus,
  KaraokeSystem,
  MediaJob,
  PlaylistItem,
  Room,
} from "./types";

const STORAGE_KEY = "ktv_sync_session_v1";

export default function App() {
  const [room, setRoom] = useState<Room | null>(null);
  const [nickname, setNickname] = useState<string>("");
  const [initialRoomCode, setInitialRoomCode] = useState<string>("");
  const [playlistItems, setPlaylistItems] = useState<PlaylistItem[]>([]);
  const [mediaJobs, setMediaJobs] = useState<MediaJob[]>([]);
  const [gdriveStatus, setGDriveStatus] = useState<GDriveStatus | null>(null);

  const [ytModalOpen, setYtModalOpen] = useState(false);
  const [ytTargetSong, setYtTargetSong] = useState<PlaylistItem | null>(null);
  const [cloudModalOpen, setCloudModalOpen] = useState(false);
  const [importModalOpen, setImportModalOpen] = useState(false);
  const [sheetSyncModalOpen, setSheetSyncModalOpen] = useState(false);
  const [ktvRemoteItem, setKtvRemoteItem] = useState<PlaylistItem | null>(null);
  const [activeTab, setActiveTab] = useState<"playlist" | "rankings">("playlist");
  const [toast, setToast] = useState<string>("");

  const showToast = useCallback((msg: string) => {
    setToast(msg);
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(""), 3200);
    return () => clearTimeout(t);
  }, [toast]);

  // Check URL ?room=CODE or localStorage session on boot
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const urlRoom = params.get("room")?.trim().toUpperCase() || "";
    if (urlRoom) {
      setInitialRoomCode(urlRoom);
    }

    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved) {
      try {
        const parsed = JSON.parse(saved);
        if (parsed.roomCode && parsed.nickname && (!urlRoom || urlRoom === parsed.roomCode)) {
          getRoomInfo(parsed.roomCode)
            .then((res) => {
              setRoom(res.room);
              setNickname(parsed.nickname);
            })
            .catch(() => {
              localStorage.removeItem(STORAGE_KEY);
            });
        }
      } catch {
        localStorage.removeItem(STORAGE_KEY);
      }
    }
  }, []);

  const refreshData = useCallback(async () => {
    if (!room) return;
    try {
      const [plRes, mediaRes] = await Promise.all([
        getPlaylist(room.code),
        listMediaJobs(room.code),
      ]);
      setPlaylistItems(plRes.items);
      setMediaJobs(mediaRes.jobs);
    } catch {
      // ignore background poll errors
    }
  }, [room]);

  const refreshGDrive = useCallback(async () => {
    try {
      const st = await getGDriveStatus();
      setGDriveStatus(st);
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    if (!room) return;
    refreshData();
    refreshGDrive();
    const timer = setInterval(refreshData, 4000);
    return () => clearInterval(timer);
  }, [room, refreshData, refreshGDrive]);

  const handleAuthenticated = (r: Room, nick: string) => {
    setRoom(r);
    setNickname(nick);
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ roomCode: r.code, nickname: nick }));
    const nextUrl = new URL(window.location.href);
    nextUrl.searchParams.set("room", r.code);
    window.history.replaceState({}, "", nextUrl.toString());
  };

  const handleLogout = () => {
    localStorage.removeItem(STORAGE_KEY);
    setRoom(null);
    setNickname("");
    setPlaylistItems([]);
    setMediaJobs([]);
  };

  const handleCopyInvite = () => {
    if (!room) return;
    const url = `${window.location.origin}/?room=${room.code}`;
    navigator.clipboard.writeText(url);
    showToast(`已複製邀請連結（房號 ${room.code}）！傳給朋友就能一起點歌`);
  };

  const handleAddSong = async (song: {
    system: KaraokeSystem;
    song_name: string;
    artist_name: string;
    song_number: string;
    work_name: string;
    song_url: string;
    mv_type?: string;
    compatible_models?: string;
    youtube_url?: string;
  }) => {
    if (!room) return;
    await addPlaylistItem(room.code, {
      ...song,
      added_by: nickname || "Guest",
    });
    await refreshData();
  };

  const handleToggleSung = async (item: PlaylistItem) => {
    if (!room) return;
    const nextStatus = item.status === "sung" ? "queued" : "sung";
    await updatePlaylistItem(room.code, item.id, { status: nextStatus });
    await refreshData();
    showToast(
      nextStatus === "sung" ? `✓ 已確認唱過：${item.song_name}` : `已設回待唱：${item.song_name}`
    );
  };

  const handleToggleOrdered = async (item: PlaylistItem) => {
    if (!room) return;
    const nextOrdered = item.is_ordered ? 0 : 1;
    await updatePlaylistItem(room.code, item.id, { is_ordered: nextOrdered });
    await refreshData();
    showToast(
      nextOrdered ? `📺 已標記為「已點播」：${item.song_name}` : `已取消「已點播」標記：${item.song_name}`
    );
  };

  if (!room) {
    return (
      <RoomAuthScreen
        initialRoomCode={initialRoomCode}
        onAuthenticated={handleAuthenticated}
      />
    );
  }

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 pb-14">
      {/* Top Navbar */}
      <header className="sticky top-0 z-30 bg-slate-950/85 backdrop-blur-xl border-b border-slate-800/90">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-fuchsia-500 to-cyan-500 flex items-center justify-center shrink-0">
              <Mic2 className="w-5 h-5 text-white" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h1 className="font-bold text-white text-sm sm:text-base truncate">
                  {room.name}
                </h1>
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard.writeText(room.code);
                    showToast(`已複製房號：${room.code}`);
                  }}
                  className="px-2 py-0.5 rounded-md bg-fuchsia-500/15 border border-fuchsia-500/30 text-fuchsia-300 font-mono text-xs flex items-center gap-1 shrink-0"
                >
                  {room.code}
                  <Copy className="w-3 h-3" />
                </button>
              </div>
              <p className="text-[11px] text-slate-400">
                目前登入：<span className="text-cyan-300 font-semibold">{nickname}</span>
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleCopyInvite}
              className="px-3 py-1.5 rounded-xl bg-cyan-600/20 border border-cyan-500/40 text-cyan-200 hover:bg-cyan-600/30 text-xs font-semibold flex items-center gap-1.5 transition"
            >
              <Share2 className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">邀請朋友</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setYtTargetSong(null);
                setYtModalOpen(true);
              }}
              className="px-3 py-1.5 rounded-xl bg-rose-600/20 border border-rose-500/40 text-rose-200 hover:bg-rose-600/30 text-xs font-semibold flex items-center gap-1.5 transition"
            >
              <Youtube className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">YouTube 背景下載</span>
            </button>

            <button
              type="button"
              onClick={() => setCloudModalOpen(true)}
              className={`px-3 py-1.5 rounded-xl border text-xs font-semibold flex items-center gap-1.5 transition ${
                gdriveStatus?.connected || gdriveStatus?.default_local_drive_dir
                  ? "bg-emerald-500/15 border-emerald-500/40 text-emerald-200"
                  : "bg-slate-900 border-slate-700 text-slate-300 hover:bg-slate-800"
              }`}
            >
              <Cloud className="w-3.5 h-3.5" />
              <span className="hidden md:inline">
                {gdriveStatus?.connected
                  ? "Drive 已連結"
                  : gdriveStatus?.default_local_drive_dir
                  ? "Drive 本機同步"
                  : "雲端/分享設定"}
              </span>
            </button>

            <button
              type="button"
              onClick={refreshData}
              className="p-2 rounded-xl border border-slate-800 text-slate-400 hover:text-white hover:bg-slate-800"
              title="重新整理歌單"
            >
              <RefreshCw className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={handleLogout}
              className="p-2 rounded-xl border border-slate-800 text-slate-400 hover:text-rose-300 hover:bg-rose-500/10"
              title="切換房間 / 登出"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="max-w-7xl mx-auto px-4 sm:px-6 pt-6 space-y-6">
        {/* Page View Switcher */}
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setActiveTab("playlist")}
            className={`px-4 py-2 rounded-xl text-xs sm:text-sm font-semibold border flex items-center gap-2 transition ${
              activeTab === "playlist"
                ? "bg-fuchsia-600/25 border-fuchsia-400 text-white shadow-lg shadow-fuchsia-600/10"
                : "bg-slate-900/70 border-slate-800 text-slate-400 hover:text-white"
            }`}
          >
            <ListMusic className="w-4 h-4 text-fuchsia-400" />
            搜歌與共編歌單 ({playlistItems.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab("rankings")}
            className={`px-4 py-2 rounded-xl text-xs sm:text-sm font-semibold border flex items-center gap-2 transition ${
              activeTab === "rankings"
                ? "bg-amber-500/20 border-amber-400 text-white shadow-lg shadow-amber-500/10"
                : "bg-slate-900/70 border-slate-800 text-slate-400 hover:text-white"
            }`}
          >
            <Trophy className="w-4 h-4 text-amber-400" />
            熱度榜單 Top 100 參考
          </button>
        </div>

        {activeTab === "rankings" ? (
          <RankingsView
            playlistItems={playlistItems}
            onAddSong={handleAddSong}
            onToast={showToast}
          />
        ) : (
          <>
            <SearchPanel
              playlistItems={playlistItems}
              onAddSong={handleAddSong}
              onToggleSung={handleToggleSung}
              onToggleOrdered={handleToggleOrdered}
              onToast={showToast}
            />

            <PlaylistTable
              roomCode={room.code}
              sheetUrl={room.sheet_url}
              nickname={nickname}
              items={playlistItems}
              onRefresh={refreshData}
              onOpenYoutubeForSong={(item) => {
                setYtTargetSong(item);
                setYtModalOpen(true);
              }}
              onOpenImportModal={() => setImportModalOpen(true)}
              onOpenSheetSyncModal={() => setSheetSyncModalOpen(true)}
              onOpenKtvRemote={(item) => setKtvRemoteItem(item)}
              onToast={showToast}
            />
          </>
        )}
      </main>

      {/* Modals */}
      <YoutubeBgModal
        isOpen={ytModalOpen}
        onClose={() => setYtModalOpen(false)}
        roomCode={room.code}
        nickname={nickname}
        playlistItems={playlistItems}
        mediaJobs={mediaJobs}
        initialSong={ytTargetSong}
        gdriveStatus={gdriveStatus}
        onJobStarted={refreshData}
        onOpenCloudSettings={() => {
          setYtModalOpen(false);
          setCloudModalOpen(true);
        }}
        onToast={showToast}
      />

      <CloudSettingsModal
        isOpen={cloudModalOpen}
        onClose={() => setCloudModalOpen(false)}
        roomCode={room.code}
        gdriveStatus={gdriveStatus}
        onStatusChanged={refreshGDrive}
        onToast={showToast}
      />

      <SheetImportModal
        isOpen={importModalOpen}
        onClose={() => setImportModalOpen(false)}
        roomCode={room.code}
        nickname={nickname}
        onImported={refreshData}
        onToast={showToast}
      />

      <SheetSyncModal
        isOpen={sheetSyncModalOpen}
        onClose={() => setSheetSyncModalOpen(false)}
        room={room}
        nickname={nickname}
        gdriveStatus={gdriveStatus}
        onRoomUpdated={(updatedRoom) => setRoom(updatedRoom)}
        onPlaylistUpdated={refreshData}
        onOpenCloudSettings={() => {
          setSheetSyncModalOpen(false);
          setCloudModalOpen(true);
        }}
        onToast={showToast}
      />

      <KtvRemoteModal
        item={ktvRemoteItem}
        roomCode={room.code}
        onClose={() => setKtvRemoteItem(null)}
        onUpdated={refreshData}
        onToast={showToast}
      />

      {/* Toast */}
      {toast && (
        <div className="fixed bottom-5 right-5 z-50 px-4 py-2.5 rounded-xl bg-slate-800 border border-fuchsia-500/40 text-white text-xs font-medium shadow-2xl">
          {toast}
        </div>
      )}
    </div>
  );
}
