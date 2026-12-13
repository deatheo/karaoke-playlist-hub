import React, { useEffect, useState } from "react";
import { Disc3, KeyRound, Lock, Mic2, Plus, Sparkles, Users } from "lucide-react";
import { createRoom, joinRoom } from "../api";
import type { Room } from "../types";

interface Props {
  initialRoomCode?: string;
  onAuthenticated: (room: Room, nickname: string) => void;
}

export const RoomAuthScreen: React.FC<Props> = ({ initialRoomCode = "", onAuthenticated }) => {
  const [tab, setTab] = useState<"join" | "create">(initialRoomCode ? "join" : "join");
  const [roomCode, setRoomCode] = useState(initialRoomCode);
  const [roomName, setRoomName] = useState("週五 KTV 揪唱局");
  const [nickname, setNickname] = useState("");
  const [passcode, setPasscode] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (initialRoomCode) {
      setRoomCode(initialRoomCode.toUpperCase());
      setTab("join");
    }
  }, [initialRoomCode]);

  const handleJoin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    if (!roomCode.trim() || !nickname.trim()) {
      setError("請輸入房間代碼與你的暱稱");
      return;
    }
    setLoading(true);
    try {
      const res = await joinRoom({
        room_code: roomCode.trim(),
        nickname: nickname.trim(),
        passcode: passcode.trim(),
      });
      onAuthenticated(res.room, res.nickname);
    } catch (err: any) {
      setError(err.message || "加入房間失敗");
    } finally {
      setLoading(false);
    }
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    if (!roomName.trim() || !nickname.trim()) {
      setError("請輸入歌單名稱與你的暱稱");
      return;
    }
    setLoading(true);
    try {
      const res = await createRoom({
        name: roomName.trim(),
        nickname: nickname.trim(),
        passcode: passcode.trim(),
      });
      onAuthenticated(res.room, res.nickname);
    } catch (err: any) {
      setError(err.message || "建立房間失敗");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-[radial-gradient(ellipse_at_top,_var(--tw-gradient-stops))] from-fuchsia-950/40 via-slate-950 to-slate-950 flex items-center justify-center p-4">
      <div className="w-full max-w-md">
        {/* Header Branding */}
        <div className="text-center mb-8">
          <div className="inline-flex items-center justify-center w-16 h-16 rounded-2xl bg-gradient-to-br from-fuchsia-500 to-cyan-500 shadow-lg shadow-fuchsia-500/25 mb-4">
            <Mic2 className="w-8 h-8 text-white" />
          </div>
          <h1 className="text-3xl font-extrabold tracking-tight bg-gradient-to-r from-white via-fuchsia-200 to-cyan-200 bg-clip-text text-transparent">
            KTV Sync Hub
          </h1>
          <p className="text-slate-400 text-sm mt-2">
            JOYSOUND / DAM 雙系統搜歌 · 多人同步歌單 · YouTube 背景轉存 Drive
          </p>
        </div>

        {/* Auth Card */}
        <div className="bg-slate-900/90 backdrop-blur-xl border border-slate-800 rounded-2xl shadow-2xl overflow-hidden">
          <div className="grid grid-cols-2 border-b border-slate-800 bg-slate-900/60">
            <button
              type="button"
              onClick={() => {
                setTab("join");
                setError("");
              }}
              className={`py-3.5 text-sm font-semibold flex items-center justify-center gap-2 transition ${
                tab === "join"
                  ? "text-white bg-slate-800/80 border-b-2 border-fuchsia-500"
                  : "text-slate-400 hover:text-slate-200"
              }`}
            >
              <Users className="w-4 h-4" />
              加入歌單房間
            </button>
            <button
              type="button"
              onClick={() => {
                setTab("create");
                setError("");
              }}
              className={`py-3.5 text-sm font-semibold flex items-center justify-center gap-2 transition ${
                tab === "create"
                  ? "text-white bg-slate-800/80 border-b-2 border-cyan-400"
                  : "text-slate-400 hover:text-slate-200"
              }`}
            >
              <Plus className="w-4 h-4" />
              建立新歌單局
            </button>
          </div>

          <div className="p-6">
            {error && (
              <div className="mb-4 p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-sm">
                {error}
              </div>
            )}

            {tab === "join" ? (
              <form onSubmit={handleJoin} className="space-y-4">
                <div>
                  <label className="block text-xs font-medium text-slate-400 mb-1.5">
                    房間代碼 (例: KTV-8821)
                  </label>
                  <div className="relative">
                    <KeyRound className="w-4 h-4 text-slate-500 absolute left-3.5 top-3.5" />
                    <input
                      type="text"
                      value={roomCode}
                      onChange={(e) => setRoomCode(e.target.value.toUpperCase())}
                      placeholder="輸入房號，例如 KTV-XXXX"
                      className="w-full pl-10 pr-4 py-2.5 bg-slate-950 border border-slate-800 rounded-xl text-white placeholder-slate-600 focus:outline-none focus:border-fuchsia-500 font-mono tracking-wider"
                      required
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-400 mb-1.5">
                    你的暱稱（顯示在點歌人欄位）
                  </label>
                  <input
                    type="text"
                    value={nickname}
                    onChange={(e) => setNickname(e.target.value)}
                    placeholder="例如：阿翔、Mina"
                    className="w-full px-4 py-2.5 bg-slate-950 border border-slate-800 rounded-xl text-white placeholder-slate-600 focus:outline-none focus:border-fuchsia-500"
                    required
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-400 mb-1.5">
                    房間密碼（若房主有設定才需填寫）
                  </label>
                  <div className="relative">
                    <Lock className="w-4 h-4 text-slate-500 absolute left-3.5 top-3.5" />
                    <input
                      type="password"
                      value={passcode}
                      onChange={(e) => setPasscode(e.target.value)}
                      placeholder="沒有設密碼可留空"
                      className="w-full pl-10 pr-4 py-2.5 bg-slate-950 border border-slate-800 rounded-xl text-white placeholder-slate-600 focus:outline-none focus:border-fuchsia-500"
                    />
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={loading}
                  className="w-full py-3 rounded-xl bg-gradient-to-r from-fuchsia-600 to-pink-600 hover:from-fuchsia-500 hover:to-pink-500 text-white font-semibold shadow-lg shadow-fuchsia-600/25 transition disabled:opacity-50"
                >
                  {loading ? "登入中..." : "進入歌單"}
                </button>
              </form>
            ) : (
              <form onSubmit={handleCreate} className="space-y-4">
                <div>
                  <label className="block text-xs font-medium text-slate-400 mb-1.5">
                    這次唱歌局名稱
                  </label>
                  <div className="relative">
                    <Disc3 className="w-4 h-4 text-slate-500 absolute left-3.5 top-3.5" />
                    <input
                      type="text"
                      value={roomName}
                      onChange={(e) => setRoomName(e.target.value)}
                      placeholder="例如：週五歡唱夜"
                      className="w-full pl-10 pr-4 py-2.5 bg-slate-950 border border-slate-800 rounded-xl text-white placeholder-slate-600 focus:outline-none focus:border-cyan-400"
                      required
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-400 mb-1.5">
                    房主暱稱
                  </label>
                  <input
                    type="text"
                    value={nickname}
                    onChange={(e) => setNickname(e.target.value)}
                    placeholder="輸入你的名字"
                    className="w-full px-4 py-2.5 bg-slate-950 border border-slate-800 rounded-xl text-white placeholder-slate-600 focus:outline-none focus:border-cyan-400"
                    required
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-400 mb-1.5">
                    私人房間密碼（選填，只開給自己人建議設定）
                  </label>
                  <div className="relative">
                    <Lock className="w-4 h-4 text-slate-500 absolute left-3.5 top-3.5" />
                    <input
                      type="password"
                      value={passcode}
                      onChange={(e) => setPasscode(e.target.value)}
                      placeholder="選填：輸入群組密碼"
                      className="w-full pl-10 pr-4 py-2.5 bg-slate-950 border border-slate-800 rounded-xl text-white placeholder-slate-600 focus:outline-none focus:border-cyan-400"
                    />
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={loading}
                  className="w-full py-3 rounded-xl bg-gradient-to-r from-cyan-600 to-blue-600 hover:from-cyan-500 hover:to-blue-500 text-white font-semibold shadow-lg shadow-cyan-600/25 transition disabled:opacity-50 flex items-center justify-center gap-2"
                >
                  <Sparkles className="w-4 h-4" />
                  {loading ? "建立中..." : "建立房間並產生邀請連結"}
                </button>
              </form>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
