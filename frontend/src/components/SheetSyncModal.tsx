import React, { useState } from "react";
import {
  CheckCircle2,
  Cloud,
  ExternalLink,
  FileSpreadsheet,
  Link2,
  Loader2,
  Plus,
  RefreshCw,
  Unlink,
  X,
} from "lucide-react";
import {
  createRoomGoogleSheet,
  linkRoomGoogleSheet,
  pullRoomFromGoogleSheet,
  pushRoomToGoogleSheet,
  unlinkRoomGoogleSheet,
} from "../api";
import type { GDriveStatus, Room } from "../types";

interface Props {
  isOpen: boolean;
  onClose: () => void;
  room: Room;
  nickname: string;
  gdriveStatus: GDriveStatus | null;
  onRoomUpdated: (room: Room) => void;
  onPlaylistUpdated: () => Promise<void>;
  onOpenCloudSettings: () => void;
  onToast: (msg: string) => void;
}

export const SheetSyncModal: React.FC<Props> = ({
  isOpen,
  onClose,
  room,
  nickname,
  gdriveStatus,
  onRoomUpdated,
  onPlaylistUpdated,
  onOpenCloudSettings,
  onToast,
}) => {
  const [sheetUrl, setSheetUrl] = useState("");
  const [sheetTab, setSheetTab] = useState("KTV歌單");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  if (!isOpen) return null;

  const isConnected = Boolean(gdriveStatus?.connected);

  const handleCreate = async () => {
    setBusy(true);
    setError("");
    try {
      const res = await createRoomGoogleSheet(room.code, sheetTab || "KTV歌單");
      onRoomUpdated(res.room);
      onToast(`已自動建立並同步 ${res.synced_rows} 首歌曲至新 Google Sheet！`);
    } catch (err: any) {
      setError(err.message || "建立 Google Sheet 失敗");
    } finally {
      setBusy(false);
    }
  };

  const handleLink = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!sheetUrl.trim()) return;
    setBusy(true);
    setError("");
    try {
      const res = await linkRoomGoogleSheet(room.code, sheetUrl.trim(), sheetTab.trim());
      onRoomUpdated(res.room);
      onToast(`已綁定 Google Sheet：${res.title || res.room.sheet_tab}`);
    } catch (err: any) {
      setError(err.message || "綁定失敗");
    } finally {
      setBusy(false);
    }
  };

  const handlePush = async () => {
    setBusy(true);
    setError("");
    try {
      const res = await pushRoomToGoogleSheet(room.code);
      onToast(`已推送 ${res.synced_rows} 首歌曲至 Google Sheet！`);
    } catch (err: any) {
      setError(err.message || "同步失敗");
    } finally {
      setBusy(false);
    }
  };

  const handlePull = async () => {
    setBusy(true);
    setError("");
    try {
      const res = await pullRoomFromGoogleSheet(room.code, nickname);
      await onPlaylistUpdated();
      onToast(`已從 Google Sheet 載入恢復 ${res.imported_count} 首歌曲！`);
    } catch (err: any) {
      setError(err.message || "載入失敗");
    } finally {
      setBusy(false);
    }
  };

  const handleUnlink = async () => {
    setBusy(true);
    setError("");
    try {
      const res = await unlinkRoomGoogleSheet(room.code);
      onRoomUpdated(res.room);
      onToast("已解除 Google Sheet 綁定");
    } catch (err: any) {
      setError(err.message || "解除失敗");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="bg-slate-900 border border-slate-700 rounded-2xl w-full max-w-xl shadow-2xl overflow-hidden">
        <div className="p-4 sm:p-5 border-b border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-emerald-500/20 border border-emerald-500/30 flex items-center justify-center text-emerald-400">
              <FileSpreadsheet className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-bold text-white">Google Sheet 永久同步儲存</h3>
              <p className="text-xs text-slate-400">
                綁定後，每次點歌或修改都會自動同步寫入 Google Sheet（Render 免費休眠也不怕掉資料）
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

        <div className="p-4 sm:p-5 space-y-4 text-sm">
          {!isConnected && (
            <div className="p-3.5 rounded-xl bg-amber-500/10 border border-amber-500/30 text-xs text-amber-200 flex items-center justify-between gap-3">
              <span>需要先在「雲端/分享設定」完成 Google 帳號授權登入，才能自動讀寫你的 Google Sheet。</span>
              <button
                type="button"
                onClick={onOpenCloudSettings}
                className="px-3 py-1.5 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 font-semibold shrink-0 flex items-center gap-1"
              >
                <Cloud className="w-3.5 h-3.5" />
                前往授權
              </button>
            </div>
          )}

          {error && (
            <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-200">
              {error}
            </div>
          )}

          {room.sheet_id ? (
            <div className="space-y-4">
              <div className="p-4 rounded-xl bg-emerald-950/30 border border-emerald-500/30 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-300">
                    <CheckCircle2 className="w-4 h-4" />
                    已綁定 Google Sheet（自動即時同步中）
                  </span>
                  <span className="text-[11px] px-2 py-0.5 rounded bg-slate-900 text-slate-300 border border-slate-700">
                    分頁：{room.sheet_tab || "KTV歌單"}
                  </span>
                </div>
                <a
                  href={room.sheet_url}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1.5 text-xs text-cyan-300 hover:text-cyan-200 underline break-all"
                >
                  {room.sheet_url}
                  <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                </a>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={handlePush}
                  className="py-2.5 px-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold flex items-center justify-center gap-1.5 disabled:opacity-50"
                >
                  {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
                  立即推送同步
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={handlePull}
                  className="py-2.5 px-3 rounded-xl bg-cyan-600 hover:bg-cyan-500 text-white text-xs font-semibold flex items-center justify-center gap-1.5 disabled:opacity-50"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5" />
                  從 Sheet 恢復歌單
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleUnlink}
                  className="py-2.5 px-3 rounded-xl border border-slate-700 hover:bg-rose-500/10 hover:border-rose-500/40 text-slate-300 hover:text-rose-300 text-xs font-semibold flex items-center justify-center gap-1.5 disabled:opacity-50"
                >
                  <Unlink className="w-3.5 h-3.5" />
                  解除綁定
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-5">
              {/* Option 1: One-click create new Sheet */}
              <div className="p-4 rounded-xl bg-slate-950 border border-slate-800 space-y-3">
                <div className="font-semibold text-white text-xs flex items-center gap-1.5">
                  <Plus className="w-4 h-4 text-emerald-400" />
                  方式一：一鍵建立專屬 Google Sheet 並自動同步
                </div>
                <div className="flex flex-col sm:flex-row gap-2">
                  <input
                    type="text"
                    value={sheetTab}
                    onChange={(e) => setSheetTab(e.target.value)}
                    placeholder="工作表分頁名稱（預設 KTV歌單）"
                    className="flex-1 px-3 py-2 bg-slate-900 border border-slate-700 rounded-lg text-xs text-white"
                  />
                  <button
                    type="button"
                    disabled={busy || !isConnected}
                    onClick={handleCreate}
                    className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold flex items-center justify-center gap-1.5 disabled:opacity-50"
                  >
                    {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Plus className="w-3.5 h-3.5" />}
                    自動建立並同步
                  </button>
                </div>
              </div>

              {/* Option 2: Link existing Sheet */}
              <form
                onSubmit={handleLink}
                className="p-4 rounded-xl bg-slate-950 border border-slate-800 space-y-3"
              >
                <div className="font-semibold text-white text-xs flex items-center gap-1.5">
                  <Link2 className="w-4 h-4 text-cyan-400" />
                  方式二：綁定你既有的 Google Sheet 網址
                </div>
                <input
                  type="url"
                  required
                  value={sheetUrl}
                  onChange={(e) => setSheetUrl(e.target.value)}
                  placeholder="https://docs.google.com/spreadsheets/d/..."
                  className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-lg text-xs text-white"
                />
                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={busy || !isConnected}
                    className="px-4 py-2 rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white text-xs font-semibold disabled:opacity-50"
                  >
                    綁定此試算表
                  </button>
                </div>
              </form>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
