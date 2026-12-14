import React from "react";
import {
  CheckCircle2,
  Copy,
  Cpu,
  ExternalLink,
  Info,
  Mic2,
  Radio,
  RotateCcw,
  Smartphone,
  Video,
  X,
} from "lucide-react";
import { updatePlaylistItem } from "../api";
import type { PlaylistItem } from "../types";

interface Props {
  item: PlaylistItem | null;
  roomCode: string;
  onClose: () => void;
  onUpdated: () => Promise<void>;
  onToast: (msg: string) => void;
}

export const KtvRemoteModal: React.FC<Props> = ({
  item,
  roomCode,
  onClose,
  onUpdated,
  onToast,
}) => {
  if (!item) return null;

  const setStatus = async (status: "queued" | "singing" | "sung") => {
    try {
      await updatePlaylistItem(roomCode, item.id, { status });
      await onUpdated();
      const label = status === "sung" ? "已唱過 ✓" : status === "singing" ? "演唱中 🎤" : "待唱";
      onToast(`已確認更新「${item.song_name}」狀態為：${label}`);
      if (status === "sung") {
        onClose();
      }
    } catch (err: any) {
      onToast(err.message || "更新狀態失敗");
    }
  };

  const toggleOrdered = async () => {
    const nextOrdered = item.is_ordered ? 0 : 1;
    try {
      await updatePlaylistItem(roomCode, item.id, { is_ordered: nextOrdered });
      await onUpdated();
      onToast(nextOrdered ? `📺 已標記「已點播」：${item.song_name}` : `已取消「已點播」：${item.song_name}`);
    } catch (err: any) {
      onToast(err.message || "更新點播狀態失敗");
    }
  };

  const copyNum = () => {
    if (!item.song_number) return;
    navigator.clipboard.writeText(item.song_number);
    onToast(`已複製點歌編號：${item.song_number}`);
  };

  const officialOpenUrl =
    item.song_url ||
    (item.system === "JOYSOUND"
      ? `https://www.joysound.com/web/search/song?keyword=${encodeURIComponent(item.song_name)}`
      : `https://www.clubdam.com/karaokesearch/?keyword=${encodeURIComponent(item.song_name)}`);

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="bg-slate-900 border border-slate-700 rounded-2xl w-full max-w-lg shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="p-4 sm:p-5 border-b border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-fuchsia-500/20 border border-fuchsia-500/30 flex items-center justify-center text-fuchsia-300">
              <Smartphone className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-bold text-white">包廂現場點歌 & 確認助手</h3>
              <p className="text-xs text-slate-400">大字顯示選曲編號、確認是否已點唱、快速呼叫官方 App</p>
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

        <div className="p-5 space-y-5">
          {/* Big Song Card */}
          <div className="p-5 rounded-2xl bg-slate-950 border border-slate-800 text-center space-y-3">
            <div className="flex items-center justify-center gap-2">
              <span
                className={`px-2.5 py-0.5 rounded text-xs font-bold ${
                  item.system === "JOYSOUND"
                    ? "bg-rose-500/20 text-rose-300 border border-rose-500/30"
                    : "bg-sky-500/20 text-sky-300 border border-sky-500/30"
                }`}
              >
                {item.system}
              </span>
              {item.mv_type && (
                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-bold bg-emerald-500/20 text-emerald-300 border border-emerald-500/40">
                  <Video className="w-3.5 h-3.5" />
                  {item.mv_type}
                </span>
              )}
            </div>

            <div>
              <div className="text-xl font-extrabold text-white">{item.song_name}</div>
              {item.artist_name && (
                <div className="text-xs text-slate-400 mt-1">{item.artist_name}</div>
              )}
            </div>

            {item.song_number && (
              <button
                type="button"
                onClick={copyNum}
                className="mx-auto inline-flex items-center gap-3 px-5 py-3 rounded-2xl bg-cyan-500/10 border border-cyan-500/30 hover:bg-cyan-500/20 transition"
                title="點擊複製編號"
              >
                <span className="text-3xl sm:text-4xl font-mono font-black tracking-widest text-cyan-300">
                  {item.song_number}
                </span>
                <Copy className="w-5 h-5 text-cyan-400" />
              </button>
            )}

            {item.compatible_models && (
              <div className="flex flex-wrap items-center justify-center gap-1 pt-1">
                <Cpu className="w-3.5 h-3.5 text-slate-400 mr-1" />
                {item.compatible_models.split(" / ").map((m) => (
                  <span
                    key={m}
                    className="px-2 py-0.5 rounded bg-slate-900 border border-slate-800 text-[10px] text-slate-300"
                  >
                    {m}
                  </span>
                ))}
              </div>
            )}
          </div>

          {/* Confirm Status Buttons */}
          <div className="space-y-2.5">
            <div className="text-xs font-semibold text-slate-300">機台點播 & 演唱確認（同步給全房間朋友）：</div>
            <button
              type="button"
              onClick={toggleOrdered}
              className={`w-full py-2.5 px-3 rounded-xl text-xs font-semibold border flex items-center justify-center gap-2 transition ${
                item.is_ordered
                  ? "bg-amber-500/25 border-amber-400 text-amber-200"
                  : "bg-slate-950 border-slate-700 text-slate-200 hover:border-amber-400/60"
              }`}
            >
              <Radio className="w-4 h-4" />
              {item.is_ordered ? "✓ 已點播（已送進點歌機排隊，點此取消）" : "標記為「已點播」（已輸入點歌機）"}
            </button>
            <div className="grid grid-cols-3 gap-2">
              <button
                type="button"
                onClick={() => setStatus("singing")}
                className={`py-2.5 px-3 rounded-xl text-xs font-semibold border flex items-center justify-center gap-1.5 transition ${
                  item.status === "singing"
                    ? "bg-fuchsia-600 border-fuchsia-400 text-white"
                    : "bg-slate-950 border-slate-800 text-slate-300 hover:border-fuchsia-500/50"
                }`}
              >
                <Mic2 className="w-3.5 h-3.5" />
                演唱中
              </button>
              <button
                type="button"
                onClick={() => setStatus("sung")}
                className={`py-2.5 px-3 rounded-xl text-xs font-semibold border flex items-center justify-center gap-1.5 transition ${
                  item.status === "sung"
                    ? "bg-emerald-600 border-emerald-400 text-white"
                    : "bg-emerald-500/15 border-emerald-500/40 text-emerald-200 hover:bg-emerald-600 hover:text-white"
                }`}
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                確認已點唱
              </button>
              <button
                type="button"
                onClick={() => setStatus("queued")}
                className={`py-2.5 px-3 rounded-xl text-xs font-semibold border flex items-center justify-center gap-1.5 transition ${
                  item.status === "queued"
                    ? "bg-slate-800 border-slate-600 text-white"
                    : "bg-slate-950 border-slate-800 text-slate-400 hover:text-white"
                }`}
              >
                <RotateCcw className="w-3.5 h-3.5" />
                設回待唱
              </button>
            </div>
          </div>

          {/* Official JOYSOUND / DAM App Handoff */}
          <div className="p-3.5 rounded-xl bg-blue-950/30 border border-blue-500/30 space-y-2.5">
            <a
              href={officialOpenUrl}
              target="_blank"
              rel="noreferrer"
              className="w-full py-2.5 px-4 rounded-xl bg-gradient-to-r from-rose-600 to-fuchsia-600 hover:from-rose-500 hover:to-fuchsia-500 text-white text-xs font-bold flex items-center justify-center gap-2 shadow-lg"
            >
              <ExternalLink className="w-4 h-4" />
              {item.system === "JOYSOUND"
                ? "前往 JOYSOUND 曲目頁（可點「キョクナビで予約」送出）"
                : "前往 DAM 官網曲目頁（配合デンモク使用）"}
            </a>
            <div className="flex items-start gap-2 text-[11px] text-slate-400 leading-relaxed">
              <Info className="w-3.5 h-3.5 text-blue-400 shrink-0 mt-0.5" />
              <span>
                註：JOYSOUND / DAM 門市機台需透過官方 App（キョクナビ / デンモク）在包廂內掃描機台 QR Code 配對，官方未開放第三方網頁直接遙控送歌；手機點上方按鈕開啟官方曲目頁即可接續喚起官方 App 預約。
              </span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
