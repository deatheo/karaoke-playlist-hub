import type {
  GDriveStatus,
  KaraokeSystem,
  MediaJob,
  PlaylistItem,
  RankingCategory,
  RankingEntry,
  Room,
  SearchSong,
  SheetPreviewResult,
  WorkItem,
  YoutubeInspectResult,
} from "./types";

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    headers: { "Content-Type": "application/json", ...(init?.headers || {}) },
    ...init,
  });
  if (!res.ok) {
    let detail = `請求失敗 (${res.status})`;
    try {
      const data = await res.json();
      if (data?.detail) detail = data.detail;
    } catch {
      // ignore
    }
    throw new Error(detail);
  }
  return res.json() as Promise<T>;
}

export async function createRoom(payload: {
  name: string;
  nickname: string;
  passcode?: string;
  drive_folder_id?: string;
  local_drive_dir?: string;
}): Promise<{ room: Room; nickname: string }> {
  return request("/api/rooms", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export async function joinRoom(payload: {
  room_code: string;
  nickname: string;
  passcode?: string;
}): Promise<{ room: Room; nickname: string }> {
  return request("/api/rooms/join", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export async function getRoomInfo(roomCode: string): Promise<{ room: Room }> {
  return request(`/api/rooms/${encodeURIComponent(roomCode)}`);
}

export async function searchKaraoke(params: {
  q: string;
  system: "all" | "joysound" | "dam";
  search_type: "all" | "song" | "work" | "artist";
  limit?: number;
  prefer_honnin?: boolean;
  only_honnin?: boolean;
}): Promise<{ songs: SearchSong[]; works: WorkItem[] }> {
  const usp = new URLSearchParams({
    q: params.q,
    system: params.system,
    search_type: params.search_type,
    limit: String(params.limit ?? 20),
    prefer_honnin: String(params.prefer_honnin ?? true),
    only_honnin: String(params.only_honnin ?? false),
  });
  return request(`/api/search?${usp.toString()}`);
}

export async function getJoysoundWorkSongs(
  titleId: string,
  title: string
): Promise<{ title: string; songs: SearchSong[] }> {
  const usp = new URLSearchParams({ title });
  return request(`/api/search/joysound/title/${encodeURIComponent(titleId)}?${usp.toString()}`);
}

export async function parseKaraokeUrl(url: string): Promise<{ song: SearchSong }> {
  return request("/api/parse-url", {
    method: "POST",
    body: JSON.stringify({ url }),
  });
}

export async function getPlaylist(
  roomCode: string
): Promise<{ room: Room; items: PlaylistItem[] }> {
  return request(`/api/rooms/${encodeURIComponent(roomCode)}/playlist`);
}

export async function addPlaylistItem(
  roomCode: string,
  payload: {
    system: KaraokeSystem;
    song_name: string;
    artist_name: string;
    song_number: string;
    work_name: string;
    song_url: string;
    mv_type?: string;
    compatible_models?: string;
    added_by: string;
    youtube_url?: string;
    notes?: string;
  }
): Promise<{ item: PlaylistItem }> {
  return request(`/api/rooms/${encodeURIComponent(roomCode)}/playlist`, {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export async function updatePlaylistItem(
  roomCode: string,
  itemId: string,
  payload: Partial<{
    song_name: string;
    artist_name: string;
    song_number: string;
    work_name: string;
    song_url: string;
    mv_type: string;
    compatible_models: string;
    status: "queued" | "singing" | "sung";
    is_ordered: number;
    youtube_url: string;
    notes: string;
  }>
): Promise<{ item: PlaylistItem }> {
  return request(
    `/api/rooms/${encodeURIComponent(roomCode)}/playlist/${encodeURIComponent(itemId)}`,
    {
      method: "PATCH",
      body: JSON.stringify(payload),
    }
  );
}

export async function deletePlaylistItem(roomCode: string, itemId: string): Promise<void> {
  await request(
    `/api/rooms/${encodeURIComponent(roomCode)}/playlist/${encodeURIComponent(itemId)}`,
    { method: "DELETE" }
  );
}

export async function reorderPlaylist(
  roomCode: string,
  orderedIds: string[]
): Promise<{ items: PlaylistItem[] }> {
  return request(`/api/rooms/${encodeURIComponent(roomCode)}/playlist/reorder`, {
    method: "POST",
    body: JSON.stringify({ ordered_ids: orderedIds }),
  });
}

export async function interleavePlaylist(
  roomCode: string
): Promise<{ items: PlaylistItem[] }> {
  return request(`/api/rooms/${encodeURIComponent(roomCode)}/playlist/interleave`, {
    method: "POST",
  });
}

export async function listMediaJobs(roomCode: string): Promise<{ jobs: MediaJob[] }> {
  return request(`/api/rooms/${encodeURIComponent(roomCode)}/media`);
}

export async function startMediaDownload(
  roomCode: string,
  payload: {
    youtube_url: string;
    requested_by: string;
    playlist_item_id?: string;
    mute_audio: boolean;
    quality: "720p" | "1080p";
    start_time?: string;
    end_time?: string;
    upload_to_drive: boolean;
    drive_folder_id?: string;
    local_drive_dir?: string;
  }
): Promise<{ job: MediaJob }> {
  return request(`/api/rooms/${encodeURIComponent(roomCode)}/media`, {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export async function inspectYoutubeVideo(youtubeUrl: string): Promise<YoutubeInspectResult> {
  return request("/api/media/inspect-youtube", {
    method: "POST",
    body: JSON.stringify({ youtube_url: youtubeUrl }),
  });
}

export async function retryUploadDrive(
  jobId: string
): Promise<{ gdrive_file_id: string; gdrive_web_link: string }> {
  return request(`/api/media/${encodeURIComponent(jobId)}/upload-drive`, {
    method: "POST",
  });
}

export async function getGDriveStatus(): Promise<GDriveStatus> {
  return request("/api/gdrive/status");
}

export async function updateGDriveSettings(payload: {
  google_client_id?: string;
  google_client_secret?: string;
  google_default_folder_id?: string;
  default_local_drive_dir?: string;
  youtube_cookies_txt?: string;
  clear_youtube_cookies?: boolean;
}): Promise<GDriveStatus> {
  return request("/api/gdrive/settings", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export async function getGDriveAuthUrl(): Promise<{ auth_url: string; redirect_uri: string }> {
  return request("/api/gdrive/auth-url");
}

export async function disconnectGDrive(): Promise<GDriveStatus> {
  return request("/api/gdrive/disconnect", { method: "POST" });
}

export async function previewSheetImport(
  roomCode: string,
  payload: { url?: string; sheet_title?: string; raw_text?: string }
): Promise<SheetPreviewResult> {
  return request(`/api/rooms/${encodeURIComponent(roomCode)}/import/preview-sheet`, {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export async function previewCsvImport(
  roomCode: string,
  file: File
): Promise<SheetPreviewResult> {
  const form = new FormData();
  form.append("file", file);
  const res = await fetch(`/api/rooms/${encodeURIComponent(roomCode)}/import/preview-csv`, {
    method: "POST",
    body: form,
  });
  if (!res.ok) {
    let detail = `請求失敗 (${res.status})`;
    try {
      const data = await res.json();
      if (data?.detail) detail = data.detail;
    } catch {
      // ignore
    }
    throw new Error(detail);
  }
  return res.json() as Promise<SheetPreviewResult>;
}

export async function commitSheetImport(
  roomCode: string,
  payload: {
    rows: string[][];
    mapping: Record<string, number | null>;
    added_by: string;
    skip_duplicates: boolean;
  }
): Promise<{ imported_count: number; skipped_count: number }> {
  return request(`/api/rooms/${encodeURIComponent(roomCode)}/import/commit`, {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export async function createRoomGoogleSheet(
  roomCode: string,
  tabTitle = "KTV歌單"
): Promise<{ room: Room; synced_rows: number }> {
  return request(`/api/rooms/${encodeURIComponent(roomCode)}/sheet-sync/create`, {
    method: "POST",
    body: JSON.stringify({ tab_title: tabTitle }),
  });
}

export async function linkRoomGoogleSheet(
  roomCode: string,
  url: string,
  sheetTab = ""
): Promise<{ room: Room; tabs: string[]; title: string }> {
  return request(`/api/rooms/${encodeURIComponent(roomCode)}/sheet-sync/link`, {
    method: "POST",
    body: JSON.stringify({ url, sheet_tab: sheetTab }),
  });
}

export async function pushRoomToGoogleSheet(
  roomCode: string
): Promise<{ synced_rows: number; sheet_url: string }> {
  return request(`/api/rooms/${encodeURIComponent(roomCode)}/sheet-sync/push`, {
    method: "POST",
  });
}

export async function pullRoomFromGoogleSheet(
  roomCode: string,
  addedBy: string
): Promise<{ imported_count: number }> {
  return request(
    `/api/rooms/${encodeURIComponent(roomCode)}/sheet-sync/pull?added_by=${encodeURIComponent(addedBy)}`,
    { method: "POST" }
  );
}

export async function unlinkRoomGoogleSheet(roomCode: string): Promise<{ room: Room }> {
  return request(`/api/rooms/${encodeURIComponent(roomCode)}/sheet-sync`, {
    method: "DELETE",
  });
}

export async function getRankingCategories(): Promise<{ categories: RankingCategory[] }> {
  return request("/api/rankings/categories");
}

export async function getRankings(
  category: string,
  source: "combined" | "joysound" | "dam"
): Promise<{ category: RankingCategory; source: string; entries: RankingEntry[] }> {
  const usp = new URLSearchParams({ category, source });
  return request(`/api/rankings?${usp.toString()}`);
}

export async function resolveRankingSong(payload: {
  system: "JOYSOUND" | "DAM";
  navi_group_id?: string;
  song_number?: string;
}): Promise<{ song: SearchSong }> {
  return request("/api/rankings/resolve", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}
