import React, { useEffect, useState } from "react";
import {
  CheckCircle2,
  Cloud,
  Copy,
  FolderSync,
  Globe,
  KeyRound,
  LogOut,
  X,
} from "lucide-react";
import { disconnectGDrive, getGDriveAuthUrl, updateGDriveSettings } from "../api";
import type { GDriveStatus } from "../types";

interface Props {
  isOpen: boolean;
  onClose: () => void;
  roomCode: string;
  gdriveStatus: GDriveStatus | null;
  onStatusChanged: () => Promise<void>;
  onToast: (msg: string) => void;
}

export const CloudSettingsModal: React.FC<Props> = ({
  isOpen,
  onClose,
  roomCode,
  gdriveStatus,
  onStatusChanged,
  onToast,
}) => {
  const [clientId, setClientId] = useState("");
  const [clientSecret, setClientSecret] = useState("");
  const [folderId, setFolderId] = useState("");
  const [localDriveDir, setLocalDriveDir] = useState("");
  const [ytCookiesTxt, setYtCookiesTxt] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (gdriveStatus) {
      setFolderId(gdriveStatus.default_folder_id || "");
      setLocalDriveDir(gdriveStatus.default_local_drive_dir || "");
    }
  }, [gdriveStatus]);

  useEffect(() => {
    const handler = (ev: MessageEvent) => {
      if (ev.data?.type === "gdrive-connected") {
        onStatusChanged();
        onToast(`已連結 Google Drive (${ev.data.email || ""})`);
      }
    };
    window.addEventListener("message", handler);
    return () => window.removeEventListener("message", handler);
  }, [onStatusChanged, onToast]);

  if (!isOpen) return null;

  const callbackUrl = `${window.location.origin}/api/gdrive/callback`;

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await updateGDriveSettings({
        google_client_id: clientId,
        google_client_secret: clientSecret,
        google_default_folder_id: folderId,
        default_local_drive_dir: localDriveDir,
        youtube_cookies_txt: ytCookiesTxt,
      });
      setYtCookiesTxt("");
      await onStatusChanged();
      onToast("已儲存雲端與 YouTube 設定");
    } catch (err: any) {
      onToast(err.message || "儲存設定失敗");
    } finally {
      setSaving(false);
    }
  };

  const handleConnectGoogle = async () => {
    try {
      if (clientId.trim() || clientSecret.trim()) {
        await updateGDriveSettings({
          google_client_id: clientId,
          google_client_secret: clientSecret,
          google_default_folder_id: folderId,
          default_local_drive_dir: localDriveDir,
        });
        await onStatusChanged();
      }
      const { auth_url } = await getGDriveAuthUrl();
      window.open(auth_url, "gdrive_oauth", "width=540,height=680");
    } catch (err: any) {
      onToast(err.message || "請先儲存 Google OAuth Client ID 與 Secret");
    }
  };

  const handleDisconnect = async () => {
    await disconnectGDrive();
    await onStatusChanged();
    onToast("已中斷 Google Drive 連結");
  };

  const copyCommand = (cmd: string) => {
    navigator.clipboard.writeText(cmd);
    onToast("已複製指令！");
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="bg-slate-900 border border-slate-700 rounded-2xl w-full max-w-2xl max-h-[90vh] flex flex-col shadow-2xl overflow-hidden">
        <div className="p-4 sm:p-5 border-b border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <Cloud className="w-5 h-5 text-blue-400" />
            <h3 className="text-base font-bold text-white">
              Google Drive 雲端儲存 & 免費開給朋友連線設定
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-4 sm:p-5 overflow-y-auto space-y-6 text-sm">
          {/* Section 1: Private Remote Sharing Guide */}
          <div className="p-4 rounded-xl bg-cyan-950/30 border border-cyan-500/30 space-y-2.5">
            <div className="flex items-center gap-2 font-semibold text-cyan-200">
              <Globe className="w-4 h-4" />
              如何「免費」且「只開給自己人」遠端連線使用？
            </div>
            <p className="text-xs text-slate-300 leading-relaxed">
              強烈建議把服務開在自己電腦上，再透過免費的{" "}
              <span className="text-white font-semibold">Cloudflare Quick Tunnel</span>{" "}
              產生臨時公開 HTTPS 網址傳給朋友（免租伺服器、免註冊、也不會像免費雲端主機被 YouTube 擋 IP！）：
            </p>
            <div className="flex items-center justify-between gap-2 bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 font-mono text-xs text-emerald-300">
              <span>cloudflared tunnel --url http://localhost:8000</span>
              <button
                type="button"
                onClick={() => copyCommand("cloudflared tunnel --url http://localhost:8000")}
                className="text-slate-400 hover:text-white"
              >
                <Copy className="w-3.5 h-3.5" />
              </button>
            </div>
            <p className="text-[11px] text-slate-400">
              把產生出來的 <code className="text-cyan-300">https://xxxx.trycloudflare.com/?room={roomCode}</code>{" "}
              貼到群組，搭配建立房間時設定的「私人密碼」，只有你們這團朋友能進來點歌與下載背景！
            </p>
          </div>

          {/* Section 2: Google Drive OAuth Status */}
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 font-semibold text-white">
                <KeyRound className="w-4 h-4 text-blue-400" />
                方式 A：Google Drive API 雲端直傳（適合遠端 / 雲端部署）
              </div>
              {gdriveStatus?.connected ? (
                <div className="flex items-center gap-2">
                  <span className="inline-flex items-center gap-1 text-xs text-emerald-300 bg-emerald-500/15 px-2.5 py-1 rounded-full border border-emerald-500/30">
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    已連結：{gdriveStatus.email}
                  </span>
                  <button
                    type="button"
                    onClick={handleDisconnect}
                    className="text-xs text-rose-300 hover:text-rose-200 flex items-center gap-1"
                  >
                    <LogOut className="w-3.5 h-3.5" />
                    登出
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={handleConnectGoogle}
                  className="px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold"
                >
                  授權登入 Google 帳號
                </button>
              )}
            </div>

            <form onSubmit={handleSaveSettings} className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs text-slate-400 mb-1">
                    Google OAuth Client ID
                  </label>
                  <input
                    type="text"
                    value={clientId}
                    onChange={(e) => setClientId(e.target.value)}
                    placeholder={
                      gdriveStatus?.oauth_configured
                        ? "已設定（留空保留原值）"
                        : "xxx.apps.googleusercontent.com"
                    }
                    className="w-full px-3 py-2 bg-slate-950 border border-slate-800 rounded-lg text-xs text-white"
                  />
                </div>
                <div>
                  <label className="block text-xs text-slate-400 mb-1">
                    Google OAuth Client Secret
                  </label>
                  <input
                    type="password"
                    value={clientSecret}
                    onChange={(e) => setClientSecret(e.target.value)}
                    placeholder={gdriveStatus?.oauth_configured ? "已設定（留空保留原值）" : "GOCSPX-..."}
                    className="w-full px-3 py-2 bg-slate-950 border border-slate-800 rounded-lg text-xs text-white"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs text-slate-400 mb-1">
                  指定 Google Drive 資料夾 ID（選填，留空會自動建立 Karaoke-Backgrounds）
                </label>
                <input
                  type="text"
                  value={folderId}
                  onChange={(e) => setFolderId(e.target.value)}
                  placeholder="例如：1AbCdEfGhIjKlMnOpQrStUvWxYz"
                  className="w-full px-3 py-2 bg-slate-950 border border-slate-800 rounded-lg text-xs text-white font-mono"
                />
              </div>

              <p className="text-[11px] text-slate-400">
                在 Google Cloud Console 建立 OAuth 憑證時，請將重新導向 URI 設為：
                <button
                  type="button"
                  onClick={() => copyCommand(callbackUrl)}
                  className="ml-1 text-cyan-300 underline font-mono"
                >
                  {callbackUrl}
                </button>
              </p>

              {gdriveStatus?.connected && gdriveStatus?.refresh_token_preview && (
                <div className="p-3 rounded-xl bg-blue-950/30 border border-blue-500/30 space-y-1.5">
                  <div className="text-[11px] font-semibold text-blue-200">
                    Render 免費雲端重啟免重登環境變數（選填）：
                  </div>
                  <p className="text-[11px] text-slate-400">
                    若部署在 Render 免費方案，休眠重啟會清空本地設定；把以下 Refresh Token 複製到 Render 的{" "}
                    <code className="text-cyan-300">GOOGLE_REFRESH_TOKEN</code> 環境變數，重啟後仍可自動讀寫 Google Sheet / Drive：
                  </p>
                  <div className="flex items-center justify-between gap-2 bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-1.5 font-mono text-[11px] text-emerald-300">
                    <span className="truncate">{gdriveStatus.refresh_token_preview}</span>
                    <button
                      type="button"
                      onClick={() => copyCommand(gdriveStatus.refresh_token_preview || "")}
                      className="text-slate-400 hover:text-white shrink-0"
                    >
                      <Copy className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              )}

              {/* Section 3: Local Google Drive Desktop Sync */}
              <div className="pt-3 border-t border-slate-800 space-y-2">
                <div className="flex items-center gap-2 font-semibold text-white">
                  <FolderSync className="w-4 h-4 text-emerald-400" />
                  方式 B：本機 Google Drive 桌面版資料夾同步（免設 OAuth 憑證！）
                </div>
                <input
                  type="text"
                  value={localDriveDir}
                  onChange={(e) => setLocalDriveDir(e.target.value)}
                  placeholder="填入本機 Google Drive 同步資料夾路徑，例如 ~/Library/CloudStorage/GoogleDrive-.../My Drive"
                  className="w-full px-3 py-2 bg-slate-950 border border-slate-800 rounded-lg text-xs text-white font-mono"
                />
                {gdriveStatus?.detected_local_drive_dirs &&
                  gdriveStatus.detected_local_drive_dirs.length > 0 && (
                    <div className="flex flex-wrap gap-2">
                      {gdriveStatus.detected_local_drive_dirs.map((dir) => (
                        <button
                          key={dir}
                          type="button"
                          onClick={() => setLocalDriveDir(dir)}
                          className="text-[11px] px-2.5 py-1 rounded-lg bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 hover:bg-emerald-500/25"
                        >
                          套用偵測到的路徑：{dir}
                        </button>
                      ))}
                    </div>
                  )}
              </div>

              {/* Section 4: YouTube Cookies for yt-dlp */}
              <div className="pt-3 border-t border-slate-800 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div className="font-semibold text-white text-xs">
                    YouTube Cookies 設定（解決「Sign in to confirm you&apos;re not a bot」）
                  </div>
                  {gdriveStatus?.youtube_cookies_configured ? (
                    <div className="flex items-center gap-2">
                      <span className="text-[11px] px-2 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-500/30 text-emerald-300">
                        已設定 Cookies
                      </span>
                      <button
                        type="button"
                        onClick={async () => {
                          await updateGDriveSettings({ clear_youtube_cookies: true });
                          await onStatusChanged();
                          onToast("已清除 YouTube Cookies");
                        }}
                        className="text-[11px] text-rose-300 hover:text-rose-200 underline"
                      >
                        清除
                      </button>
                    </div>
                  ) : (
                    <span className="text-[11px] text-slate-500">尚未設定</span>
                  )}
                </div>
                <textarea
                  rows={3}
                  value={ytCookiesTxt}
                  onChange={(e) => setYtCookiesTxt(e.target.value)}
                  placeholder={
                    gdriveStatus?.youtube_cookies_configured
                      ? "已設定（如需更新請重新貼上 Netscape cookies.txt 內容）"
                      : "貼上 Netscape 格式的 cookies.txt 內容（以 # Netscape HTTP Cookie File 開頭）..."
                  }
                  className="w-full p-2.5 bg-slate-950 border border-slate-800 rounded-lg text-[11px] text-white font-mono placeholder-slate-500"
                />
                <p className="text-[11px] text-slate-400">
                  在 Render 等雲端主機下載 YouTube 時常需登入驗證；可透過瀏覽器擴充功能（如 Get cookies.txt LOCALLY）匯出無痕視窗登入 YouTube 後的{" "}
                  <code className="text-cyan-300">cookies.txt</code> 貼於此處（或轉成 Base64 設於 Render 環境變數 <code className="text-cyan-300">YOUTUBE_COOKIES_B64</code>）。
                </p>
              </div>

              <div className="flex justify-end pt-2">
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 rounded-xl bg-fuchsia-600 hover:bg-fuchsia-500 text-white text-xs font-semibold"
                >
                  {saving ? "儲存中..." : "儲存設定"}
                </button>
              </div>
            </form>
          </div>
        </div>
      </div>
    </div>
  );
};
