export type KaraokeSystem = "JOYSOUND" | "DAM" | "OTHER";

export interface Room {
  code: string;
  name: string;
  has_passcode: boolean;
  drive_folder_id: string;
  local_drive_dir: string;
  sheet_id?: string;
  sheet_tab?: string;
  sheet_url?: string;
  created_by: string;
  created_at: string;
}

export interface SongVariant {
  title: string;
  label: string;
  song_number: string;
  mv_type: string;
  has_honnin_mv: boolean;
  compatible_models: string[];
}

export interface SearchSong {
  id: string;
  system: KaraokeSystem;
  navi_group_id?: string;
  song_number: string;
  song_name: string;
  artist_name: string;
  work_name: string;
  song_url: string;
  mv_type?: string;
  has_honnin_mv?: boolean;
  compatible_models?: string[];
  variants?: SongVariant[];
  extra?: string;
}

export interface WorkItem {
  id: string;
  title: string;
  url: string;
}

export interface PlaylistItem {
  id: string;
  room_code: string;
  system: KaraokeSystem;
  song_name: string;
  artist_name: string;
  song_number: string;
  work_name: string;
  song_url: string;
  mv_type: string;
  compatible_models: string;
  added_by: string;
  status: "queued" | "singing" | "sung";
  is_ordered?: number;
  youtube_url: string;
  media_job_id: string;
  notes: string;
  sort_order: number;
  created_at: string;
  // Joined media fields
  media_status?: string;
  media_progress?: number;
  media_message?: string;
  media_title?: string;
  media_filename?: string;
  media_size_bytes?: number;
  media_local_drive_path?: string;
  media_gdrive_file_id?: string;
  media_gdrive_link?: string;
  media_mute_audio?: number;
  download_url?: string;
}

export interface MediaJob {
  id: string;
  room_code: string;
  playlist_item_id: string;
  youtube_url: string;
  video_title: string;
  requested_by: string;
  mute_audio: number;
  quality: "720p" | "1080p";
  status: "pending" | "downloading" | "processing" | "uploading_drive" | "completed" | "failed";
  progress: number;
  status_message: string;
  local_filename: string;
  file_size_bytes: number;
  local_drive_path: string;
  gdrive_file_id: string;
  gdrive_web_link: string;
  error_message: string;
  start_time?: string;
  end_time?: string;
  created_at: string;
  download_url?: string;
}

export interface YoutubeChapter {
  title: string;
  start_time: number;
  end_time: number;
  start_label: string;
  end_label: string;
}

export interface YoutubeInspectResult {
  title: string;
  duration: number;
  duration_label: string;
  chapters: YoutubeChapter[];
}

export interface GDriveStatus {
  oauth_configured: boolean;
  connected: boolean;
  email: string;
  display_name: string;
  default_folder_id: string;
  default_local_drive_dir: string;
  detected_local_drive_dirs: string[];
  refresh_token_preview?: string;
  youtube_cookies_configured?: boolean;
}

export interface SheetPreviewResult {
  headers: string[];
  rows: string[][];
  suggested_mapping: Record<string, number | null>;
  total_rows: number;
  spreadsheet_title?: string;
  sheets?: { sheet_id: string; title: string }[];
  active_sheet?: string;
  source?: string;
}

export interface RankingCategory {
  id: string;
  label: string;
  description: string;
  js_path: string;
  dam_path: string;
  dam_section: string;
}

export interface RankingSideItem {
  rank: number;
  system: "JOYSOUND" | "DAM";
  navi_group_id?: string;
  song_number: string;
  song_name: string;
  artist_name: string;
  song_url: string;
}

export interface RankingEntry {
  combined_rank: number;
  key: string;
  song_name: string;
  artist_name: string;
  joysound: RankingSideItem | null;
  dam: RankingSideItem | null;
  both_systems: boolean;
  score: number;
}
