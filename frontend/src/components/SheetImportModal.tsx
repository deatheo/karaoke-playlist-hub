import React, { useState } from "react";
import {
  CheckCircle2,
  ClipboardPaste,
  FileSpreadsheet,
  Link2,
  Loader2,
  Upload,
  X,
} from "lucide-react";
import { commitSheetImport, previewCsvImport, previewSheetImport } from "../api";
import type { SheetPreviewResult } from "../types";

interface Props {
  isOpen: boolean;
  onClose: () => void;
  roomCode: string;
  nickname: string;
  onImported: () => Promise<void>;
  onToast: (msg: string) => void;
}

const MAPPING_FIELDS: { key: string; label: string; required?: boolean }[] = [
  { key: "song_name", label: "曲名 *", required: true },
  { key: "song_number", label: "通用編號" },
  { key: "joysound_number", label: "JOYSOUND 編號" },
  { key: "dam_number", label: "DAM 編號" },
  { key: "system", label: "系統 (JOYSOUND/DAM)" },
  { key: "work_name", label: "作品名 / 主題 / 專輯" },
  { key: "artist_name", label: "歌手" },
  { key: "song_url", label: "歌曲連結" },
  { key: "youtube_url", label: "YouTube 背景網址" },
  { key: "added_by", label: "點歌人" },
];

export const SheetImportModal: React.FC<Props> = ({
  isOpen,
  onClose,
  roomCode,
  nickname,
  onImported,
  onToast,
}) => {
  const [mode, setMode] = useState<"url" | "paste" | "csv">("url");
  const [sheetUrl, setSheetUrl] = useState("");
  const [pasteText, setPasteText] = useState("");
  const [loading, setLoading] = useState(false);
  const [committing, setCommitting] = useState(false);
  const [error, setError] = useState("");
  const [preview, setPreview] = useState<SheetPreviewResult | null>(null);
  const [mapping, setMapping] = useState<Record<string, number | null>>({});
  const [skipDuplicates, setSkipDuplicates] = useState(true);

  if (!isOpen) return null;

  const applyPreview = (res: SheetPreviewResult) => {
    setPreview(res);
    setMapping(res.suggested_mapping || {});
    setError("");
  };

  const handleLoadUrl = async (sheetTitle = "") => {
    if (!sheetUrl.trim()) return;
    setLoading(true);
    setError("");
    try {
      const res = await previewSheetImport(roomCode, {
        url: sheetUrl.trim(),
        sheet_title: sheetTitle,
      });
      applyPreview(res);
    } catch (err: any) {
      setError(err.message || "讀取 Google 試算表失敗");
    } finally {
      setLoading(false);
    }
  };

  const handleParsePaste = async () => {
    if (!pasteText.trim()) return;
    setLoading(true);
    setError("");
    try {
      const res = await previewSheetImport(roomCode, { raw_text: pasteText });
      applyPreview(res);
    } catch (err: any) {
      setError(err.message || "解析表格失敗");
    } finally {
      setLoading(false);
    }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setLoading(true);
    setError("");
    try {
      const res = await previewCsvImport(roomCode, file);
      applyPreview(res);
    } catch (err: any) {
      setError(err.message || "解析 CSV 失敗");
    } finally {
      setLoading(false);
    }
  };

  const handleCommit = async () => {
    if (!preview) return;
    if (mapping.song_name === null || mapping.song_name === undefined) {
      setError("請至少指定「曲名」對應的欄位");
      return;
    }
    setCommitting(true);
    setError("");
    try {
      const res = await commitSheetImport(roomCode, {
        rows: preview.rows,
        mapping,
        added_by: nickname,
        skip_duplicates: skipDuplicates,
      });
      await onImported();
      onToast(
        `成功匯入 ${res.imported_count} 首歌曲${
          res.skipped_count > 0 ? `（已略過 ${res.skipped_count} 首重複）` : ""
        }`
      );
      setPreview(null);
      onClose();
    } catch (err: any) {
      setError(err.message || "匯入失敗");
    } finally {
      setCommitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="bg-slate-900 border border-slate-700 rounded-2xl w-full max-w-4xl max-h-[90vh] flex flex-col shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="p-4 sm:p-5 border-b border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-emerald-500/20 border border-emerald-500/30 flex items-center justify-center text-emerald-400">
              <FileSpreadsheet className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-bold text-white">匯入舊的 Google Sheets / CSV 歌單</h3>
              <p className="text-xs text-slate-400">
                支援貼上 Google 試算表網址、直接複製貼上儲存格、或上傳 CSV，自動對應欄位匯入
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
          {/* Source Mode Tabs */}
          <div className="grid grid-cols-3 gap-2 p-1 rounded-xl bg-slate-950 border border-slate-800 text-xs">
            <button
              type="button"
              onClick={() => {
                setMode("url");
                setError("");
              }}
              className={`py-2 px-3 rounded-lg flex items-center justify-center gap-1.5 transition ${
                mode === "url" ? "bg-slate-800 text-white font-semibold" : "text-slate-400 hover:text-white"
              }`}
            >
              <Link2 className="w-3.5 h-3.5 text-emerald-400" />
              貼上試算表網址
            </button>
            <button
              type="button"
              onClick={() => {
                setMode("paste");
                setError("");
              }}
              className={`py-2 px-3 rounded-lg flex items-center justify-center gap-1.5 transition ${
                mode === "paste" ? "bg-slate-800 text-white font-semibold" : "text-slate-400 hover:text-white"
              }`}
            >
              <ClipboardPaste className="w-3.5 h-3.5 text-cyan-400" />
              直接複製貼上
            </button>
            <button
              type="button"
              onClick={() => {
                setMode("csv");
                setError("");
              }}
              className={`py-2 px-3 rounded-lg flex items-center justify-center gap-1.5 transition ${
                mode === "csv" ? "bg-slate-800 text-white font-semibold" : "text-slate-400 hover:text-white"
              }`}
            >
              <Upload className="w-3.5 h-3.5 text-fuchsia-400" />
              上傳 CSV 檔案
            </button>
          </div>

          {error && (
            <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-200 leading-relaxed">
              {error}
            </div>
          )}

          {/* Input Section */}
          {mode === "url" && (
            <div className="space-y-2">
              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  type="url"
                  value={sheetUrl}
                  onChange={(e) => setSheetUrl(e.target.value)}
                  placeholder="https://docs.google.com/spreadsheets/d/..."
                  className="flex-1 px-3.5 py-2.5 bg-slate-950 border border-slate-700 rounded-xl text-sm text-white placeholder-slate-500 focus:outline-none focus:border-emerald-500"
                />
                <button
                  type="button"
                  disabled={loading}
                  onClick={() => handleLoadUrl()}
                  className="px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold flex items-center justify-center gap-1.5 shrink-0 disabled:opacity-50"
                >
                  {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <FileSpreadsheet className="w-4 h-4" />}
                  讀取並預覽
                </button>
              </div>
              <p className="text-[11px] text-slate-400">
                若試算表設為「知道連結的使用者皆可檢視」可直接讀取；若是私人試算表，可在「雲端/分享設定」登入 Google 帳號，或改用「直接複製貼上」免設權限！
              </p>
            </div>
          )}

          {mode === "paste" && (
            <div className="space-y-2">
              <textarea
                rows={5}
                value={pasteText}
                onChange={(e) => setPasteText(e.target.value)}
                placeholder={"在 Google Sheets 全選 (Ctrl+A / Cmd+A) 複製後直接貼到這裡...\n例：\n曲名\tJoysound編號\t作品名\t連結\n残響散歌\t495346\t鬼滅の刃 遊郭編\thttps://..."}
                className="w-full p-3 bg-slate-950 border border-slate-700 rounded-xl text-xs text-white placeholder-slate-500 font-mono focus:outline-none focus:border-cyan-500"
              />
              <div className="flex justify-end">
                <button
                  type="button"
                  disabled={loading}
                  onClick={handleParsePaste}
                  className="px-4 py-2 rounded-xl bg-cyan-600 hover:bg-cyan-500 text-white text-xs font-semibold flex items-center gap-1.5"
                >
                  {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <ClipboardPaste className="w-4 h-4" />}
                  解析貼上的表格
                </button>
              </div>
            </div>
          )}

          {mode === "csv" && (
            <label className="flex flex-col items-center justify-center gap-2 p-6 rounded-xl border-2 border-dashed border-slate-700 hover:border-fuchsia-500/60 bg-slate-950/60 cursor-pointer transition">
              <Upload className="w-6 h-6 text-fuchsia-400" />
              <span className="text-xs text-slate-300">
                選擇從 Google Sheets 下載的 <code className="text-fuchsia-300">.csv</code> 或 <code className="text-fuchsia-300">.tsv</code> 檔案
              </span>
              <input type="file" accept=".csv,.tsv,.txt" onChange={handleFileChange} className="hidden" />
            </label>
          )}

          {/* Column Mapping & Preview */}
          {preview && (
            <div className="space-y-4 pt-2 border-t border-slate-800">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs text-emerald-300 font-semibold">
                  <CheckCircle2 className="w-4 h-4" />
                  已讀取 {preview.total_rows} 筆資料列
                  {preview.spreadsheet_title && (
                    <span className="text-slate-400 font-normal">（{preview.spreadsheet_title}）</span>
                  )}
                </div>

                {preview.sheets && preview.sheets.length > 1 && (
                  <div className="flex items-center gap-2 text-xs">
                    <span className="text-slate-400">工作表分頁：</span>
                    <select
                      value={preview.active_sheet || ""}
                      onChange={(e) => handleLoadUrl(e.target.value)}
                      className="px-2.5 py-1 bg-slate-950 border border-slate-700 rounded-lg text-white"
                    >
                      {preview.sheets.map((sh) => (
                        <option key={sh.sheet_id} value={sh.title}>
                          {sh.title}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
              </div>

              {/* Column Mapping Grid */}
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5 p-3.5 rounded-xl bg-slate-950 border border-slate-800">
                {MAPPING_FIELDS.map((f) => (
                  <div key={f.key}>
                    <label className="block text-[11px] text-slate-400 mb-1">
                      {f.label}
                    </label>
                    <select
                      value={mapping[f.key] ?? ""}
                      onChange={(e) => {
                        const val = e.target.value === "" ? null : Number(e.target.value);
                        setMapping((prev) => ({ ...prev, [f.key]: val }));
                      }}
                      className="w-full px-2 py-1.5 bg-slate-900 border border-slate-700 rounded-lg text-xs text-white"
                    >
                      <option value="">（不對應）</option>
                      {preview.headers.map((h, idx) => (
                        <option key={idx} value={idx}>
                          {h || `欄 ${idx + 1}`}
                        </option>
                      ))}
                    </select>
                  </div>
                ))}
              </div>

              {/* Preview Table */}
              <div className="overflow-x-auto border border-slate-800 rounded-xl">
                <table className="w-full text-left text-xs border-collapse">
                  <thead>
                    <tr className="bg-slate-950 text-slate-400 border-b border-slate-800">
                      {preview.headers.map((h, i) => (
                        <th key={i} className="py-2 px-3 font-medium whitespace-nowrap">
                          {h}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/70">
                    {preview.rows.slice(0, 6).map((r, rIdx) => (
                      <tr key={rIdx} className="bg-slate-900/40">
                        {r.map((cell, cIdx) => (
                          <td key={cIdx} className="py-2 px-3 text-slate-300 max-w-[180px] truncate">
                            {cell || <span className="text-slate-600">—</span>}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
                {preview.rows.length > 6 && (
                  <div className="py-1.5 px-3 text-[11px] text-slate-500 bg-slate-950/60 border-t border-slate-800">
                    還有 {preview.rows.length - 6} 筆未顯示...
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
                <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={skipDuplicates}
                    onChange={(e) => setSkipDuplicates(e.target.checked)}
                    className="rounded border-slate-700 text-emerald-500"
                  />
                  自動跳過與目前歌單重複的歌曲（依曲名 + 系統 + 編號判斷）
                </label>

                <button
                  type="button"
                  disabled={committing}
                  onClick={handleCommit}
                  className="px-5 py-2.5 rounded-xl bg-gradient-to-r from-emerald-600 to-cyan-600 hover:from-emerald-500 hover:to-cyan-500 text-white text-xs font-semibold shadow-lg flex items-center gap-2 disabled:opacity-50"
                >
                  {committing ? <Loader2 className="w-4 h-4 animate-spin" /> : <CheckCircle2 className="w-4 h-4" />}
                  確認匯入 {preview.total_rows} 筆至歌單
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
