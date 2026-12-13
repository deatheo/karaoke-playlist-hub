# KTV Sync Hub — JOYSOUND & DAM 共用歌單與背景轉存平台

專為和朋友一起唱卡拉 OK 打造的共編歌單平台，支援：
- **房號 + 暱稱免註冊快速登入**（可設定私人密碼，只開給自己人）
- **JOYSOUND / DAM 雙系統即時搜尋**（曲名、歌手、作品名 / 主題 / 專輯關鍵字，亦支援貼網址自動解析與手動補登）
- **完整歌單表格**：`[曲名, JOYSOUND / DAM 編號, 作品名 / 主題, 連結, 檔案下載 / Google Drive 背景]`，支援一鍵複製編號與匯出 CSV
- **YouTube 網址下載 → Google Drive**：使用 `yt-dlp` + `ffmpeg` 轉成 JOYSOUND 背景播放相容 MP4（預設靜音去除原音軌以免干擾伴奏），並支援 Google Drive API 直傳或本機 Google Drive 同步資料夾

---

## 免費讓朋友遠端連線的兩種方式

### 方式一：本機啟動 + Cloudflare Quick Tunnel（最推薦、完全免費、不易被 YouTube 擋 IP）
1. 啟動本服務：
   ```bash
   ./start.sh
   ```
2. 安裝並執行 [Cloudflare Tunnel](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/)（Mac 可用 `brew install cloudflared`）：
   ```bash
   cloudflared tunnel --url http://localhost:8000
   ```
3. 複製終端機出現的 `https://xxxx.trycloudflare.com` 網址，開房後點右上角「**邀請朋友**」傳給大家即可！

### 方式二：免費雲端部署（Docker / Render / Zeabur / Fly.io）
專案根目錄已附 `Dockerfile` 與 `render.yaml`，可直接推上 GitHub 並部署至 Render / Zeabur / Fly.io 免費方案。
> 註：免費雲端機房 IP 有時會被 YouTube 要求驗證，若遇 YouTube 下載失敗建議使用方式一（跑在自家網路）。

---

## Google Drive 儲存設定

支援兩種模式（可在右上角「**雲端/分享設定**」中切換）：
1. **本機 Google Drive 桌面版同步資料夾（最簡單）**：自動偵測 `~/Library/CloudStorage/GoogleDrive-.../My Drive`，下載的 MP4 會自動複製進 `Karaoke-Backgrounds/` 資料夾同步上雲端。
2. **Google Drive API OAuth2 直傳**：在 Google Cloud Console 建立 OAuth 憑證並填入 Client ID / Secret，即可直接在網頁上登入 Google 帳號自動上傳並產生分享連結。
