import React, { useEffect, useState } from "react";
import {
  CheckCircle2,
  Cloud,
  Download,
  Link2,
  ListVideo,
  Loader2,
  Scissors,
  Volume2,
  VolumeX,
  X,
  Youtube,
} from "lucide-react";
import {
  inspectYoutubeVideo,
  retryUploadDrive,
  startMediaDownload,
  updatePlaylistItem,
} from "../api";
import type {
  GDriveStatus,
  MediaJob,
  PlaylistItem,
  YoutubeInspectResult,
} from "../types";

interface Props {
  isOpen: boolean;
  onClose: () => void;
  roomCode: string;
  nickname: string;
  playlistItems: PlaylistItem[];
  mediaJobs: MediaJob[];
  initialSong: PlaylistItem | null;
  gdriveStatus: GDriveStatus | null;
  onJobStarted: () => Promise<void>;
  onOpenCloudSettings: () => void;
  onToast: (msg: string) => void;
}

export const YoutubeBgModal: React.FC<Props> = ({
  isOpen,
  onClose,
  roomCode,
  nickname,
  playlistItems,
  mediaJobs,
  initialSong,
  gdriveStatus,
  onJobStarted,
  onOpenCloudSettings,
  onToast,
}) => {
  const [youtubeUrl, setYoutubeUrl] = useState("");
  const [selectedSongId, setSelectedSongId] = useState("");
  const [muteAudio, setMuteAudio] = useState(true);
  const [quality, setQuality] = useState<"720p" | "1080p">("720p");
  const [startTime, setStartTime] = useState("");
  const [endTime, setEndTime] = useState("");
  const [inspectInfo, setInspectInfo] = useState<YoutubeInspectResult | null>(null);
  const [inspecting, setInspecting] = useState(false);
  const [uploadToDrive, setUploadToDrive] = useState(true);
  const [submitting, setSubmitting] = useState(false);

  const [savingLinkOnly, setSavingLinkOnly] = useState(false);

  useEffect(() => {
    if (isOpen) {
      setSelectedSongId(initialSong?.id || "");
      setYoutubeUrl(initialSong?.youtube_url || "");
      setStartTime("");
      setEndTime("");
      setInspectInfo(null);
    }
  }, [isOpen, initialSong]);

  if (!isOpen) return null;

  const driveConfigured =
    Boolean(gdriveStatus?.connected) || Boolean(gdriveStatus?.default_local_drive_dir);

  const handleSaveReferenceLinkOnly = async () => {
    if (!youtubeUrl.trim()) {
      onToast("請先輸入網址");
      return;
    }
    if (!selectedSongId) {
      onToast("請先在上方「綁定到歌單歌曲」選擇要附上參考連結的歌曲");
      return;
    }
    setSavingLinkOnly(true);
    try {
      await updatePlaylistItem(roomCode, selectedSongId, { youtube_url: youtubeUrl.trim() });
      await onJobStarted();
      onToast("已儲存參考連結至歌單（未執行下載與上傳）");
      onClose();
    } catch (err: any) {
      onToast(err.message || "儲存參考連結失敗");
    } finally {
      setSavingLinkOnly(false);
    }
  };

  const handleInspectYoutube = async () => {
    if (!youtubeUrl.trim()) {
      onToast("請先輸入 YouTube 網址");
      return;
    }
    setInspecting(true);
    try {
      const info = await inspectYoutubeVideo(youtubeUrl.trim());
      setInspectInfo(info);
      if (info.chapters.length === 0) {
        onToast(`影片長度 ${info.duration_label}（此影片無內建章節，可手動輸入開始/結束時間）`);
      }
    } catch (err: any) {
      onToast(err.message || "偵測影片章節失敗");
    } finally {
      setInspecting(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!youtubeUrl.trim()) return;
    setSubmitting(true);
    try {
      await startMediaDownload(roomCode, {
        youtube_url: youtubeUrl.trim(),
        requested_by: nickname,
        playlist_item_id: selectedSongId,
        mute_audio: muteAudio,
        quality,
        start_time: startTime.trim(),
        end_time: endTime.trim(),
        upload_to_drive: uploadToDrive,
      });
      onToast("已加入背景影片下載與轉檔佇列！");
      setYoutubeUrl("");
      setStartTime("");
      setEndTime("");
      setInspectInfo(null);
      await onJobStarted();
    } catch (err: any) {
      onToast(err.message || "無法開始下載");
    } finally {
      setSubmitting(false);
    }
  };

  const formatBytes = (bytes: number) => {
    if (!bytes) return "";
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="bg-slate-900 border border-slate-700 rounded-2xl w-full max-w-2xl max-h-[90vh] flex flex-col shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="p-4 sm:p-5 border-b border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-rose-500/20 border border-rose-500/30 flex items-center justify-center text-rose-400">
              <Youtube className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-bold text-white">
                YouTube 背景影片下載 → Google Drive
              </h3>
              <p className="text-xs text-slate-400">
                轉存為 JOYSOUND 背景播放相容 MP4（建議開啟靜音以免干擾伴奏）
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="p-4 sm:p-5 overflow-y-auto space-y-5">
          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">
                YouTube 影片網址
              </label>
              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  type="url"
                  required
                  value={youtubeUrl}
                  onChange={(e) => setYoutubeUrl(e.target.value)}
                  placeholder="https://www.youtube.com/watch?v=... 或 https://youtu.be/..."
                  className="flex-1 px-3.5 py-2.5 bg-slate-950 border border-slate-700 rounded-xl text-sm text-white placeholder-slate-500 focus:outline-none focus:border-rose-500"
                />
                <button
                  type="button"
                  disabled={inspecting}
                  onClick={handleInspectYoutube}
                  className="px-3.5 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-600 text-xs font-semibold text-cyan-200 flex items-center justify-center gap-1.5 shrink-0 disabled:opacity-50"
                  title="讀取影片長度與 YouTube 內建章節，一鍵選擇要裁切的片段"
                >
                  {inspecting ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <ListVideo className="w-3.5 h-3.5 text-cyan-400" />
                  )}
                  偵測章節/長度
                </button>
              </div>
            </div>

            {/* Chapters selector when detected */}
            {inspectInfo && (
              <div className="p-3 rounded-xl bg-slate-950 border border-cyan-500/30 space-y-2">
                <div className="text-xs text-cyan-200 font-semibold">
                  {inspectInfo.title}（總長 {inspectInfo.duration_label}）
                </div>
                {inspectInfo.chapters.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {inspectInfo.chapters.map((ch, idx) => (
                      <button
                        key={idx}
                        type="button"
                        onClick={() => {
                          setStartTime(ch.start_label);
                          setEndTime(ch.end_label);
                        }}
                        className={`px-2.5 py-1 rounded-lg text-[11px] border transition ${
                          startTime === ch.start_label && endTime === ch.end_label
                            ? "bg-fuchsia-600/30 border-fuchsia-400 text-white font-semibold"
                            : "bg-slate-900 border-slate-700 text-slate-300 hover:border-cyan-400"
                        }`}
                      >
                        {ch.start_label}–{ch.end_label} {ch.title}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* Time Range Trimming */}
            <div className="p-3 rounded-xl bg-slate-950/90 border border-slate-800 space-y-2">
              <div className="flex items-center gap-1.5 text-xs font-medium text-slate-300">
                <Scissors className="w-3.5 h-3.5 text-fuchsia-400" />
                裁切指定片段（選填，留空則下載整支影片）
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                <input
                  type="text"
                  value={startTime}
                  onChange={(e) => setStartTime(e.target.value)}
                  placeholder="開始時間（例 14:30）"
                  className="px-3 py-2 bg-slate-900 border border-slate-700 rounded-lg text-xs text-white font-mono placeholder-slate-500"
                />
                <input
                  type="text"
                  value={endTime}
                  onChange={(e) => setEndTime(e.target.value)}
                  placeholder="結束時間（例 17:07，可留空）"
                  className="px-3 py-2 bg-slate-900 border border-slate-700 rounded-lg text-xs text-white font-mono placeholder-slate-500"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">
                  綁定到歌單歌曲（選填）
                </label>
                <select
                  value={selectedSongId}
                  onChange={(e) => setSelectedSongId(e.target.value)}
                  className="w-full px-3 py-2.5 bg-slate-950 border border-slate-700 rounded-xl text-xs text-white focus:outline-none focus:border-cyan-500"
                >
                  <option value="">不指定（通用背景素材）</option>
                  {playlistItems.map((it) => (
                    <option key={it.id} value={it.id}>
                      [{it.system} {it.song_number}] {it.song_name}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">
                  影片畫質
                </label>
                <select
                  value={quality}
                  onChange={(e) => setQuality(e.target.value as "720p" | "1080p")}
                  className="w-full px-3 py-2.5 bg-slate-950 border border-slate-700 rounded-xl text-xs text-white focus:outline-none focus:border-cyan-500"
                >
                  <option value="720p">720p MP4（推薦：速度快、相容性佳）</option>
                  <option value="1080p">1080p Full HD MP4</option>
                </select>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 p-3 rounded-xl bg-slate-950/90 border border-slate-800">
              <label className="flex items-center gap-2 cursor-pointer text-xs text-slate-200">
                <input
                  type="checkbox"
                  checked={muteAudio}
                  onChange={(e) => setMuteAudio(e.target.checked)}
                  className="rounded border-slate-700 text-fuchsia-500 focus:ring-fuchsia-500"
                />
                {muteAudio ? (
                  <VolumeX className="w-4 h-4 text-emerald-400" />
                ) : (
                  <Volume2 className="w-4 h-4 text-amber-400" />
                )}
                <span>移除音軌（JOYSOUND 純背景畫面專用）</span>
              </label>

              <label className="flex items-center gap-2 cursor-pointer text-xs text-slate-200">
                <input
                  type="checkbox"
                  checked={uploadToDrive}
                  onChange={(e) => setUploadToDrive(e.target.checked)}
                  className="rounded border-slate-700 text-blue-500 focus:ring-blue-500"
                />
                <Cloud className="w-4 h-4 text-blue-400" />
                <span>下載後自動存入 Google Drive</span>
              </label>
            </div>

            {!driveConfigured && uploadToDrive && (
              <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 text-xs text-amber-200 flex items-center justify-between gap-2">
                <span>尚未連結 Google Drive，目前會先下載 MP4 至伺服器提供直接下載。</span>
                <button
                  type="button"
                  onClick={onOpenCloudSettings}
                  className="px-2.5 py-1 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 font-semibold shrink-0"
                >
                  去設定 Drive
                </button>
              </div>
            )}

            <div className="flex flex-col sm:flex-row gap-2.5">
              <button
                type="submit"
                disabled={submitting || savingLinkOnly}
                className="flex-1 py-2.5 rounded-xl bg-gradient-to-r from-rose-600 to-fuchsia-600 hover:from-rose-500 hover:to-fuchsia-500 text-white text-sm font-semibold shadow-lg shadow-rose-600/20 flex items-center justify-center gap-2 disabled:opacity-50"
              >
                {submitting ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Download className="w-4 h-4" />
                )}
                開始下載並儲存
              </button>

              <button
                type="button"
                disabled={submitting || savingLinkOnly}
                onClick={handleSaveReferenceLinkOnly}
                className="px-4 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-600 text-slate-100 text-xs font-semibold flex items-center justify-center gap-1.5 disabled:opacity-50 shrink-0"
              >
                {savingLinkOnly ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Link2 className="w-3.5 h-3.5 text-cyan-400" />
                )}
                僅儲存參考連結（不下載）
              </button>
            </div>
          </form>

          {/* Media Jobs Queue */}
          <div>
            <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-400 mb-2.5">
              本房間背景影片下載紀錄 ({mediaJobs.length})
            </h4>
            {mediaJobs.length === 0 ? (
              <div className="text-xs text-slate-500 text-center py-6 border border-dashed border-slate-800 rounded-xl">
                尚無背景影片下載任務
              </div>
            ) : (
              <div className="space-y-2.5">
                {mediaJobs.map((job) => (
                  <div
                    key={job.id}
                    className="p-3 rounded-xl bg-slate-950 border border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="text-sm font-medium text-white truncate">
                        {job.video_title || job.youtube_url}
                      </div>
                      <div className="flex flex-wrap items-center gap-2 mt-1 text-[11px] text-slate-400">
                        <span>由 {job.requested_by} 新增</span>
                        <span>· {job.quality}</span>
                        <span>· {job.mute_audio ? "靜音背景" : "含原音"}</span>
                        {job.file_size_bytes > 0 && <span>· {formatBytes(job.file_size_bytes)}</span>}
                      </div>
                      {job.status === "failed" ? (
                        <div className="text-xs text-rose-400 mt-1">{job.error_message}</div>
                      ) : job.status !== "completed" ? (
                        <div className="mt-2">
                          <div className="flex justify-between text-[11px] text-cyan-300 mb-1">
                            <span>{job.status_message}</span>
                            <span>{job.progress}%</span>
                          </div>
                          <div className="h-1.5 bg-slate-800 rounded-full overflow-hidden">
                            <div
                              className="h-full bg-gradient-to-r from-rose-500 to-cyan-400 transition-all"
                              style={{ width: `${job.progress}%` }}
                            />
                          </div>
                        </div>
                      ) : (
                        <div className="text-[11px] text-emerald-400 mt-1 flex items-center gap-1">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          {job.status_message}
                        </div>
                      )}
                    </div>

                    {job.status === "completed" && (
                      <div className="flex items-center gap-2 shrink-0">
                        {job.download_url && (
                          <a
                            href={job.download_url}
                            className="px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold flex items-center gap-1"
                          >
                            <Download className="w-3.5 h-3.5" />
                            下載 MP4
                          </a>
                        )}
                        {job.gdrive_web_link ? (
                          <a
                            href={job.gdrive_web_link}
                            target="_blank"
                            rel="noreferrer"
                            className="px-2.5 py-1.5 rounded-lg bg-blue-600/20 border border-blue-500/40 text-blue-300 text-xs font-semibold flex items-center gap-1"
                          >
                            <Cloud className="w-3.5 h-3.5" />
                            開啟 Drive
                          </a>
                        ) : (
                          gdriveStatus?.connected && (
                            <button
                              type="button"
                              onClick={async () => {
                                await retryUploadDrive(job.id);
                                await onJobStarted();
                                onToast("已上傳到 Google Drive！");
                              }}
                              className="px-2.5 py-1.5 rounded-lg border border-slate-700 text-xs text-slate-300 hover:bg-slate-800"
                            >
                              補傳 Drive
                            </button>
                          )
                        )}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
