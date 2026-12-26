//! Masaüstü müzik indirme motoru (yt-dlp + ffmpeg).
//!
//! - YouTube / YouTube Music bağlantıları (tek video, playlist, albüm) ve Spotify bağlantıları
//!   (şarkı, albüm, playlist) desteklenir.
//! - Spotify DRM'li olduğundan embed sayfasından üst bilgi okunur, ses YouTube Music / YouTube
//!   üzerinden `SongMatch` puanlamasıyla eşleştirilip indirilir ve etiketler Spotify'dakiyle yazılır.
//!   Not: Ses parmak izi doğrulaması (AudioPrint/preview) kapsam dışıdır.
//! - Araçlar (`yt-dlp.exe`, `ffmpeg.exe`, `ffprobe.exe`) pakette yoktur; ilk kullanımda uygulama
//!   veri klasörü altında `tools/` dizinine indirilir. Sistem PATH'indeki kopyalar kullanılmaz.
//! - Çıktı: `<Müzik klasörü>\Viola\İndirilenler\<playlist/albüm>\Sanatçı - Başlık.<uzantı>`.

use std::collections::HashSet;
use std::fs::{self, File};
use std::io::{BufRead, BufReader, Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{mpsc, Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};

use regex::Regex;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use tauri::{AppHandle, Emitter, Manager, State};
use unicode_normalization::UnicodeNormalization;

#[cfg(windows)]
use std::os::windows::process::CommandExt;

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

const UA: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36";

const YTDLP_URL: &str =
    "https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp.exe";
const YTDLP_SUMS_URL: &str =
    "https://github.com/yt-dlp/yt-dlp/releases/latest/download/SHA2-256SUMS";
const FFMPEG_ZIP_URL: &str =
    "https://www.gyan.dev/ffmpeg/builds/ffmpeg-release-essentials.zip";
const FFMPEG_SHA_URL: &str =
    "https://www.gyan.dev/ffmpeg/builds/ffmpeg-release-essentials.zip.sha256";

const AUDIO_EXTS: &[&str] = &["mp3", "flac", "m4a", "opus", "ogg", "webm", "aac"];

// ============================================================================
// Veri türleri (Tauri IPC ve olaylar)
// ============================================================================

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ToolsStatus {
    pub ready: bool,
    pub yt_dlp: Option<String>,
    pub ffmpeg: Option<String>,
    pub dir: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ToolProgressEvent {
    pub stage: String,
    pub progress: f32,
    pub downloaded: u64,
    pub total: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub message: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ResolvedEntry {
    pub title: String,
    pub artist: String,
    pub album: String,
    pub cover: String,
    pub duration_ms: u64,
    pub source: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub url: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub query: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub preview: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub playlist: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ListInfo {
    pub name: String,
    pub cover: String,
    pub kind: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ResolveResult {
    pub entries: Vec<ResolvedEntry>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub list: Option<ListInfo>,
}

/// İsimle arama sonucu: indirme kuyruğuna doğrudan verilebilen kayıt ve indirilme durumu.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchHit {
    #[serde(flatten)]
    pub entry: ResolvedEntry,
    pub video_id: String,
    /// Şarkı indirme klasöründe (veya bir liste alt klasöründe) zaten var.
    pub exists: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DownloadEntry {
    pub id: String,
    pub title: String,
    pub artist: String,
    #[serde(default)]
    pub album: String,
    #[serde(default)]
    pub cover: String,
    #[serde(default)]
    pub duration_ms: u64,
    pub source: String,
    pub url: Option<String>,
    pub query: Option<String>,
    pub preview: Option<String>,
    pub playlist: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum DlEvent {
    Begin {
        id: String,
    },
    Progress {
        id: String,
        progress: f32,
        status: String,
    },
    Done {
        id: String,
        uri: String,
        exists: bool,
    },
    Error {
        id: String,
        message: String,
    },
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveCoverResult {
    pub path: String,
}

// ============================================================================
// Saf yardımcı fonksiyonlar (birim testlerle doğrulanır)
// ============================================================================

const WINDOWS_RESERVED: &[&str] = &[
    "CON", "PRN", "AUX", "NUL", "COM1", "COM2", "COM3", "COM4", "COM5", "COM6", "COM7", "COM8",
    "COM9", "LPT1", "LPT2", "LPT3", "LPT4", "LPT5", "LPT6", "LPT7", "LPT8", "LPT9",
];

/// Dosya veya klasör adını Windows için güvenli hale getirir.
pub fn safe_filename(s: &str) -> String {
    let mut cleaned = String::with_capacity(s.len());
    for ch in s.chars() {
        if ch.is_control()
            || matches!(ch, '\\' | '/' | ':' | '*' | '?' | '"' | '<' | '>' | '|')
        {
            cleaned.push(' ');
        } else {
            cleaned.push(ch);
        }
    }
    let collapsed = cleaned.split_whitespace().collect::<Vec<_>>().join(" ");
    let mut trimmed = collapsed
        .trim_matches(|c: char| c == ' ' || c == '.')
        .to_string();
    if trimmed.chars().count() > 120 {
        trimmed = trimmed
            .chars()
            .take(120)
            .collect::<String>()
            .trim_matches(|c: char| c == ' ' || c == '.')
            .to_string();
    }
    if WINDOWS_RESERVED
        .iter()
        .any(|r| r.eq_ignore_ascii_case(&trimmed))
    {
        trimmed.push('_');
    }
    trimmed
}

/// Çıktı dosya yolunu üretir:
/// `<downloads_root>[\<playlist>]\<Sanatçı - Başlık>.<ext>`
pub fn build_output_path(
    downloads_root: &Path,
    playlist: Option<&str>,
    artist: &str,
    title: &str,
    ext: &str,
) -> PathBuf {
    let dir = match playlist.map(safe_filename).filter(|s| !s.is_empty()) {
        Some(sub) => downloads_root.join(sub),
        None => downloads_root.to_path_buf(),
    };
    let raw_base = if artist.trim().is_empty() {
        title.trim().to_string()
    } else {
        format!("{} - {}", artist.trim(), title.trim())
    };
    let mut base = safe_filename(&raw_base);
    if base.is_empty() {
        base = "Bilinmeyen parca".to_string();
    }
    let clean_ext = ext.trim().trim_start_matches('.').to_ascii_lowercase();
    dir.join(format!("{base}.{clean_ext}"))
}

/// Hedef klasörde aynı `base_name`'e sahip bir ses dosyası zaten varsa onun yolunu döndürür.
pub fn find_existing_track(
    downloads_root: &Path,
    playlist: Option<&str>,
    artist: &str,
    title: &str,
) -> Option<PathBuf> {
    let dir = match playlist.map(safe_filename).filter(|s| !s.is_empty()) {
        Some(sub) => downloads_root.join(sub),
        None => downloads_root.to_path_buf(),
    };
    let raw_base = if artist.trim().is_empty() {
        title.trim().to_string()
    } else {
        format!("{} - {}", artist.trim(), title.trim())
    };
    let base = safe_filename(&raw_base);
    if base.is_empty() {
        return None;
    }
    for ext in AUDIO_EXTS {
        let cand = dir.join(format!("{base}.{ext}"));
        if cand.is_file() {
            return Some(cand);
        }
    }
    None
}

/// Verilen kalite ve kaynak uzantısına göre hedef uzantıyı ve ffmpeg argümanlarını üretir.
pub fn build_ffmpeg_args(
    src: &Path,
    cover: Option<&Path>,
    crop_square: bool,
    quality: &str,
    title: &str,
    artist: &str,
    album: &str,
    comment_url: &str,
    out_dir: &Path,
) -> (PathBuf, Vec<String>) {
    let src_ext = src
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();

    let (ext, codec_args, cover_ok): (&str, Vec<&str>, bool) = match quality {
        "mp3_192" => (
            "mp3",
            vec!["-c:a", "libmp3lame", "-b:a", "192k", "-id3v2_version", "3"],
            true,
        ),
        "mp3_128" => (
            "mp3",
            vec!["-c:a", "libmp3lame", "-b:a", "128k", "-id3v2_version", "3"],
            true,
        ),
        "flac" => ("flac", vec!["-c:a", "flac"], true),
        "orijinal" => {
            if src_ext == "m4a" || src_ext == "mp4" {
                ("m4a", vec!["-c:a", "copy"], true)
            } else {
                ("opus", vec!["-c:a", "copy"], false)
            }
        }
        _ => (
            "mp3",
            vec!["-c:a", "libmp3lame", "-b:a", "320k", "-id3v2_version", "3"],
            true,
        ),
    };

    let with_cover = cover.is_some() && cover_ok;
    let out_path = out_dir.join(format!("out.{ext}"));
    let mut args = vec![
        "-hide_banner".to_string(),
        "-nostdin".to_string(),
        "-y".to_string(),
        "-v".to_string(),
        "error".to_string(),
        "-i".to_string(),
        src.to_string_lossy().to_string(),
    ];

    if let Some(cov) = cover.filter(|_| with_cover) {
        args.push("-i".to_string());
        args.push(cov.to_string_lossy().to_string());
    }

    args.push("-map".to_string());
    args.push("0:a:0".to_string());

    if with_cover {
        args.extend([
            "-map".to_string(),
            "1:v:0".to_string(),
            "-c:v".to_string(),
            "mjpeg".to_string(),
            "-disposition:v:0".to_string(),
            "attached_pic".to_string(),
        ]);
        if crop_square {
            args.push("-filter:v:0".to_string());
            args.push("crop='min(iw,ih)':'min(iw,ih)'".to_string());
        }
        if ext == "mp3" {
            args.extend([
                "-metadata:s:v".to_string(),
                "title=Album cover".to_string(),
                "-metadata:s:v".to_string(),
                "comment=Cover (front)".to_string(),
            ]);
        }
    } else {
        args.push("-vn".to_string());
    }

    for c in codec_args {
        args.push(c.to_string());
    }

    if !title.is_empty() {
        args.push("-metadata".to_string());
        args.push(format!("title={title}"));
    }
    if !artist.is_empty() {
        args.push("-metadata".to_string());
        args.push(format!("artist={artist}"));
    }
    if !album.is_empty() {
        args.push("-metadata".to_string());
        args.push(format!("album={album}"));
    }
    if !comment_url.is_empty() {
        args.push("-metadata".to_string());
        args.push(format!("comment={comment_url}"));
    }

    args.push(out_path.to_string_lossy().to_string());
    (out_path, args)
}

/// Bir bayt diliminin SHA-256 özetini küçük harf hex olarak hesaplar.
#[cfg(test)]
pub fn sha256_hex(data: &[u8]) -> String {
    let mut hasher = Sha256::new();
    hasher.update(data);
    bytes_to_hex(&hasher.finalize())
}

fn bytes_to_hex(bytes: &[u8]) -> String {
    let mut out = String::with_capacity(bytes.len() * 2);
    for b in bytes {
        use std::fmt::Write as _;
        let _ = write!(&mut out, "{b:02x}");
    }
    out
}

/// Dosyanın SHA-256 özetini beklenen hex dizesiyle karşılaştırır.
pub fn verify_sha256_file(path: &Path, expected_hex: &str) -> Result<bool, String> {
    let expected = expected_hex.trim().to_ascii_lowercase();
    if expected.len() != 64 || !expected.chars().all(|c| c.is_ascii_hexdigit()) {
        return Err("Geçersiz SHA-256 biçimi".to_string());
    }
    let mut file = File::open(path).map_err(|e| format!("Dosya açılamadı: {e}"))?;
    let mut hasher = Sha256::new();
    let mut buf = [0u8; 65_536];
    loop {
        let n = file
            .read(&mut buf)
            .map_err(|e| format!("Dosya okunamadı: {e}"))?;
        if n == 0 {
            break;
        }
        hasher.update(&buf[..n]);
    }
    let actual = bytes_to_hex(&hasher.finalize());
    Ok(actual == expected)
}

/// `SHA2-256SUMS` içeriğinden belirtilen dosya adı (ör. `yt-dlp.exe`) için özeti okur.
pub fn parse_sha256sums(sums_text: &str, filename: &str) -> Option<String> {
    for line in sums_text.lines() {
        let line = line.trim();
        if line.is_empty() || line.starts_with('#') {
            continue;
        }
        let mut parts = line.split_whitespace();
        let hash = parts.next()?;
        let name = parts.next()?.trim_start_matches('*');
        if name == filename && hash.len() == 64 && hash.chars().all(|c| c.is_ascii_hexdigit()) {
            return Some(hash.to_ascii_lowercase());
        }
    }
    None
}

/// yt-dlp çıktı satırından yüzde ilerlemesini (0.0..=1.0) okur.
pub fn parse_ytdlp_progress(line: &str) -> Option<f32> {
    static RE: OnceLock<Regex> = OnceLock::new();
    let re = RE.get_or_init(|| Regex::new(r"\[download\]\s+(\d+(?:\.\d+)?)%").unwrap());
    let caps = re.captures(line)?;
    let pct: f32 = caps.get(1)?.as_str().parse().ok()?;
    Some((pct / 100.0).clamp(0.0, 1.0))
}

fn percent_encode(s: &str) -> String {
    let mut out = String::with_capacity(s.len() * 2);
    for b in s.bytes() {
        if b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b'~') {
            out.push(b as char);
        } else if b == b' ' {
            out.push('+');
        } else {
            use std::fmt::Write as _;
            let _ = write!(&mut out, "%{b:02X}");
        }
    }
    out
}

fn first_non_empty<'a>(items: &[&'a str]) -> String {
    for s in items {
        let t = s.trim();
        if !t.is_empty() && t != "null" {
            return t.to_string();
        }
    }
    String::new()
}

// ============================================================================
// SongMatch (mobildeki SongMatch.java'nın Rust eşi)
// ============================================================================

pub mod song_match {
    use super::*;

    const YTM_VER: &str = "1.20260707.12.00";
    const WEB_VER: &str = "2.20260708.00.00";
    const SONGS_PARAMS: &str = "EgWKAQIIAWoKEAoQAxAEEAkQBQ==";

    const BAD: &[&str] = &[
        "remix",
        "rmx",
        "sped up",
        "speed up",
        "spedup",
        "nightcore",
        "slowed",
        "reverb",
        "live",
        "cover",
        "karaoke",
        "instrumental",
        "acoustic",
        "8d",
        "bass boosted",
        "extended",
        "edit",
        "version",
        "loop",
        "looped",
        "mashup",
        "lyrics",
        "lyric",
        "1 hour",
        "remaster",
        "remastered",
        "tiktok",
        "super slowed",
        "ultra slowed",
        "mega slowed",
        "hardstyle",
        "hardtekk",
        "techno",
        "phonk",
        "demo",
        "piano",
        "mix",
        "bootleg",
        "flip",
        "vip",
        "rework",
        "orchestral",
        "a cappella",
        "acapella",
        "concert",
        "session",
        "unplugged",
        "reprise",
        "chopped",
        "screwed",
        "daycore",
        "clean",
        "radio",
    ];

    #[derive(Debug, Clone)]
    pub struct Cand {
        pub id: String,
        pub title: String,
        pub album: String,
        pub thumb: String,
        pub artists: Vec<String>,
        pub dur: i32,
        pub video: bool,
        pub score: f64,
        pub why: String,
    }

    impl Cand {
        pub fn url(&self) -> String {
            if self.video {
                format!("https://www.youtube.com/watch?v={}", self.id)
            } else {
                format!("https://music.youtube.com/watch?v={}", self.id)
            }
        }
    }

    static VISITOR_DATA: OnceLock<Mutex<Option<String>>> = OnceLock::new();

    pub fn visitor_data() -> Option<String> {
        VISITOR_DATA
            .get_or_init(|| Mutex::new(None))
            .lock()
            .ok()
            .and_then(|g| g.clone())
    }

    fn set_visitor_data(vd: String) {
        if !vd.is_empty() {
            if let Ok(mut g) = VISITOR_DATA.get_or_init(|| Mutex::new(None)).lock() {
                *g = Some(vd);
            }
        }
    }

    pub fn norm(s: &str) -> String {
        static NON_ALNUM: OnceLock<Regex> = OnceLock::new();
        static COMBINING: OnceLock<Regex> = OnceLock::new();
        let combining = COMBINING.get_or_init(|| Regex::new(r"\p{M}+").unwrap());
        let non_alnum = NON_ALNUM.get_or_init(|| Regex::new(r"[^\p{L}\p{N}]+").unwrap());

        let lower = s.to_lowercase();
        let nfkd: String = lower.nfkd().collect();
        let stripped = combining.replace_all(&nfkd, "");
        let mut mapped = String::with_capacity(stripped.len());
        for ch in stripped.chars() {
            match ch {
                'ı' => mapped.push('i'),
                'ø' => mapped.push('o'),
                '$' => mapped.push('s'),
                '&' => mapped.push_str(" and "),
                _ => mapped.push(ch),
            }
        }
        non_alnum.replace_all(&mapped, " ").trim().to_string()
    }

    fn toks(s: &str) -> HashSet<String> {
        norm(s)
            .split(' ')
            .filter(|t| !t.is_empty())
            .map(String::from)
            .collect()
    }

    fn bad_words(s: &str) -> HashSet<&'static str> {
        let padded = format!(" {} ", norm(s));
        let mut r = HashSet::new();
        for &b in BAD {
            if padded.contains(&format!(" {b} ")) {
                r.insert(b);
            }
        }
        r
    }

    fn strip_feat(s: &str) -> String {
        static FEAT: OnceLock<Regex> = OnceLock::new();
        let re = FEAT.get_or_init(|| {
            Regex::new(r"(?i)[\(\[]\s*(feat|ft|with)\.?\s[^\)\]]*[\)\]]|\s(feat|ft)\.?\s.*$")
                .unwrap()
        });
        re.replace_all(s, " ").into_owned()
    }

    /// Mobildeki `SongMatch.accept` ile birebir eşleşen aday kabul ve puanlama kuralı.
    pub fn accept(
        sp_title: &str,
        sp_artists: &[String],
        sp_dur: i32,
        can_verify: bool,
        c: &mut Cand,
    ) -> bool {
        let d = if c.dur > 0 && sp_dur > 0 {
            (c.dur - sp_dur).abs()
        } else {
            0
        };
        if (d as f64) > (4.0_f64).max(sp_dur as f64 * 0.03) {
            c.why = format!("süre {}/{sp_dur}", c.dur);
            return false;
        }

        let sw = bad_words(sp_title);
        let cw = bad_words(&c.title);
        let extra: Vec<&str> = cw.difference(&sw).copied().collect();
        if !extra.is_empty() {
            c.why = format!("fazla {:?}", extra);
            return false;
        }
        let missing: Vec<&str> = sw.difference(&cw).copied().collect();

        let mut hay = String::from(" ");
        for a in &c.artists {
            hay.push_str(&norm(&a.replace(" - Topic", "")));
            hay.push(' ');
        }
        hay.push_str(&norm(&c.title));
        hay.push(' ');

        let mut art = sp_artists.is_empty();
        for a in sp_artists {
            let na = norm(a);
            if !na.is_empty() && hay.contains(&format!(" {na} ")) {
                art = true;
            }
        }
        let no_info = !art && c.artists.is_empty() && can_verify;
        if !art && !no_info {
            c.why = format!("sanatçı {:?}", c.artists);
            return false;
        }

        let st = toks(&strip_feat(sp_title));
        let mut ct = toks(&strip_feat(&c.title));
        for a in sp_artists {
            for t in toks(a) {
                if !st.contains(&t) {
                    ct.remove(&t);
                }
            }
        }
        let inter = st.intersection(&ct).count();
        let uni = st.union(&ct).count();
        let jac = if uni == 0 {
            1.0
        } else {
            inter as f64 / uni as f64
        };
        if jac < 0.5 {
            c.why = format!("başlık {jac:.2}");
            return false;
        }

        c.score = d as f64
            + (1.0 - jac) * 10.0
            + (missing.len() as f64) * 3.0
            + if c.video { 2.0 } else { 0.0 }
            + if no_info { 3.0 } else { 0.0 };
        c.why = format!("fark={d}s benzerlik={jac:.2} eksik={missing:?}");
        true
    }

    pub fn big_thumb(u: &str) -> String {
        static RE: OnceLock<Regex> = OnceLock::new();
        if u.is_empty() {
            return String::new();
        }
        if u.contains("googleusercontent.com") {
            let re = RE.get_or_init(|| Regex::new(r"=w\d+-h\d+[^&]*$").unwrap());
            if re.is_match(u) {
                return re.replace(u, "=w544-h544-l90-rj").into_owned();
            }
        }
        u.to_string()
    }

    fn secs(t: &str) -> Option<i32> {
        let mut s = 0i32;
        for p in t.split(':') {
            let v: i32 = p.trim().parse().ok()?;
            s = s.checked_mul(60)?.checked_add(v)?;
        }
        Some(s)
    }

    fn post_innertube(
        agent: &ureq::Agent,
        url: &str,
        body: &Value,
        client_name: &str,
        ver: &str,
    ) -> Result<Value, String> {
        let mut last_err = String::new();
        for attempt in 0..2 {
            if attempt > 0 {
                std::thread::sleep(Duration::from_millis(800));
            }
            let mut req = agent
                .post(url)
                .set("User-Agent", UA)
                .set("Content-Type", "application/json")
                .set("X-Youtube-Client-Name", client_name)
                .set("X-Youtube-Client-Version", ver);
            if let Some(vd) = visitor_data() {
                req = req.set("X-Goog-Visitor-Id", &vd);
            }
            match req.send_json(body.clone()) {
                Ok(resp) => match resp.into_json::<Value>() {
                    Ok(j) => {
                        if let Some(vd) = j
                            .pointer("/responseContext/visitorData")
                            .and_then(|v| v.as_str())
                        {
                            set_visitor_data(vd.to_string());
                        }
                        return Ok(j);
                    }
                    Err(e) => last_err = e.to_string(),
                },
                Err(e) => last_err = e.to_string(),
            }
        }
        Err(last_err)
    }

    fn ytm_songs_json(agent: &ureq::Agent, q: &str) -> Result<Value, String> {
        let body = json!({
            "context": {
                "client": {
                    "clientName": "WEB_REMIX",
                    "clientVersion": YTM_VER,
                    "hl": "en",
                    "gl": "US"
                }
            },
            "query": q,
            "params": SONGS_PARAMS
        });
        post_innertube(
            agent,
            "https://music.youtube.com/youtubei/v1/search?prettyPrint=false",
            &body,
            "67",
            YTM_VER,
        )
    }

    fn ytm_songs(agent: &ureq::Agent, q: &str) -> Result<Vec<Cand>, String> {
        Ok(parse_ytm_songs(&ytm_songs_json(agent, q)?, false))
    }

    /// İsimle arama: önce YouTube Music şarkıları, hiç sonuç yoksa YouTube videoları.
    /// `Err`: servislere ulaşılamadı (yt-dlp yedeğine düşülebilir).
    pub fn search(agent: &ureq::Agent, q: &str) -> Result<Vec<Cand>, String> {
        let songs = ytm_songs_json(agent, q).map(|j| parse_ytm_songs(&j, true));
        match songs {
            Ok(v) if !v.is_empty() => Ok(v),
            _ => yt_videos(agent, q),
        }
    }

    /// YouTube Music "Şarkılar" yanıtını ayrıştırır. `plain_artists`: sanatçı sayfası bağlantısı
    /// olmayan adlar da alınır (listede göstermek için; eşleştirme puanlaması bunu kullanmaz).
    pub(super) fn parse_ytm_songs(j: &Value, plain_artists: bool) -> Vec<Cand> {
        let mut out = Vec::new();
        let Some(tabs) = j
            .pointer("/contents/tabbedSearchResultsRenderer/tabs")
            .and_then(|v| v.as_array())
        else {
            return out;
        };
        let dur_re = Regex::new(r"^\d+(:\d\d){1,2}$").unwrap();
        for tab in tabs {
            let Some(secs_arr) = tab
                .pointer("/tabRenderer/content/sectionListRenderer/contents")
                .and_then(|v| v.as_array())
            else {
                continue;
            };
            for sec in secs_arr {
                let Some(items) = sec
                    .pointer("/musicShelfRenderer/contents")
                    .and_then(|v| v.as_array())
                else {
                    continue;
                };
                for item in items {
                    let Some(r) = item.get("musicResponsiveListItemRenderer") else {
                        continue;
                    };
                    let Some(cols) = r.get("flexColumns").and_then(|v| v.as_array()) else {
                        continue;
                    };
                    let Some(t0) = cols
                        .first()
                        .and_then(|c| c.pointer("/musicResponsiveListItemFlexColumnRenderer/text/runs"))
                        .and_then(|v| v.as_array())
                    else {
                        continue;
                    };
                    let title: String = t0
                        .iter()
                        .filter_map(|x| x.get("text").and_then(|v| v.as_str()))
                        .collect();
                    let mut id = r
                        .pointer("/playlistItemData/videoId")
                        .and_then(|v| v.as_str())
                        .unwrap_or("")
                        .to_string();
                    if id.is_empty() {
                        id = t0
                            .first()
                            .and_then(|x| x.pointer("/navigationEndpoint/watchEndpoint/videoId"))
                            .and_then(|v| v.as_str())
                            .unwrap_or("")
                            .to_string();
                    }
                    if id.is_empty() {
                        continue;
                    }
                    let mut artists = Vec::new();
                    let mut album = String::new();
                    let mut dur = 0i32;
                    if let Some(t1) = cols
                        .get(1)
                        .and_then(|c| c.pointer("/musicResponsiveListItemFlexColumnRenderer/text/runs"))
                        .and_then(|v| v.as_array())
                    {
                        for run in t1 {
                            let txt = run.get("text").and_then(|v| v.as_str()).unwrap_or("");
                            let pt = run
                                .pointer("/navigationEndpoint/browseEndpoint/browseEndpointContextSupportedConfigs/browseEndpointContextMusicConfig/pageType")
                                .and_then(|v| v.as_str())
                                .unwrap_or("");
                            if pt == "MUSIC_PAGE_TYPE_ARTIST" || pt == "MUSIC_PAGE_TYPE_USER_CHANNEL"
                            {
                                artists.push(txt.to_string());
                            } else if pt == "MUSIC_PAGE_TYPE_ALBUM" {
                                album = txt.to_string();
                            } else if dur_re.is_match(txt) {
                                if let Some(s) = secs(txt) {
                                    dur = s;
                                }
                            }
                        }
                        if artists.is_empty() && plain_artists {
                            // "Sanatçı • Albüm • 3:45" satırının ilk bölümü
                            let first: String = t1
                                .iter()
                                .filter_map(|x| x.get("text").and_then(|v| v.as_str()))
                                .take_while(|t| t.trim() != "•")
                                .collect();
                            let first = first.trim();
                            if !first.is_empty() && first != album && !dur_re.is_match(first) {
                                artists.push(first.to_string());
                            }
                        }
                    }
                    let thumb = r
                        .pointer("/thumbnail/musicThumbnailRenderer/thumbnail/thumbnails")
                        .and_then(|v| v.as_array())
                        .and_then(|arr| arr.last())
                        .and_then(|x| x.get("url"))
                        .and_then(|v| v.as_str())
                        .unwrap_or("")
                        .to_string();
                    out.push(Cand {
                        id,
                        title,
                        album,
                        thumb,
                        artists,
                        dur,
                        video: false,
                        score: 0.0,
                        why: String::new(),
                    });
                }
            }
        }
        out
    }

    fn yt_videos(agent: &ureq::Agent, q: &str) -> Result<Vec<Cand>, String> {
        let body = json!({
            "context": {
                "client": {
                    "clientName": "WEB",
                    "clientVersion": WEB_VER,
                    "hl": "en",
                    "gl": "US"
                }
            },
            "query": q,
            "params": "EgIQAQ%3D%3D"
        });
        let j = post_innertube(
            agent,
            "https://www.youtube.com/youtubei/v1/search?prettyPrint=false",
            &body,
            "1",
            WEB_VER,
        )?;
        let mut out = Vec::new();
        let Some(secs_arr) = j
            .pointer("/contents/twoColumnSearchResultsRenderer/primaryContents/sectionListRenderer/contents")
            .and_then(|v| v.as_array())
        else {
            return Ok(out);
        };
        for sec in secs_arr {
            let Some(items) = sec
                .pointer("/itemSectionRenderer/contents")
                .and_then(|v| v.as_array())
            else {
                continue;
            };
            for item in items {
                let Some(v) = item.get("videoRenderer") else {
                    continue;
                };
                let id = v.get("videoId").and_then(|x| x.as_str()).unwrap_or("");
                if id.is_empty() {
                    continue;
                }
                let len = v
                    .pointer("/lengthText/simpleText")
                    .and_then(|x| x.as_str())
                    .unwrap_or("");
                if len.is_empty() {
                    continue; // canlı yayın
                }
                let Some(dur) = secs(len) else {
                    continue;
                };
                let title = v
                    .pointer("/title/runs/0/text")
                    .and_then(|x| x.as_str())
                    .unwrap_or("")
                    .to_string();
                let mut artists = Vec::new();
                if let Some(owner) = v.pointer("/ownerText/runs/0/text").and_then(|x| x.as_str()) {
                    artists.push(owner.to_string());
                }
                out.push(Cand {
                    id: id.to_string(),
                    title,
                    album: String::new(),
                    thumb: format!("https://i.ytimg.com/vi/{id}/hqdefault.jpg"),
                    artists,
                    dur,
                    video: true,
                    score: 0.0,
                    why: String::new(),
                });
            }
        }
        Ok(out)
    }

    /// Uygun adayları en iyi puandan başlayarak döndürür.
    /// `None`: arama servisine hiç ulaşılamadı (yedek yola düşülebilir).
    /// `Some(vec![])`: ulaşıldı ama uygun aday yok.
    pub fn find(
        agent: &ureq::Agent,
        title: &str,
        artists_csv: &str,
        dur_ms: u64,
        can_verify: bool,
    ) -> Option<Vec<Cand>> {
        let sa: Vec<String> = artists_csv
            .replace('\u{00a0}', " ")
            .split(',')
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .collect();
        let q = if sa.is_empty() {
            title.to_string()
        } else {
            format!("{} {title}", sa.join(" "))
        };
        let sd = ((dur_ms as f64) / 1000.0).round() as i32;
        let mut ok = Vec::new();
        let mut errors = 0;

        for pass in 0..2 {
            if !ok.is_empty() {
                break;
            }
            let cs = match if pass == 0 {
                ytm_songs(agent, &q)
            } else {
                yt_videos(agent, &q)
            } {
                Ok(v) => v,
                Err(_) => {
                    errors += 1;
                    continue;
                }
            };
            for mut c in cs.into_iter().take(10) {
                if accept(title, &sa, sd, can_verify, &mut c) {
                    ok.push(c);
                }
            }
        }
        if ok.is_empty() && errors == 2 {
            return None;
        }
        ok.sort_by(|a, b| a.score.total_cmp(&b.score));
        Some(ok)
    }
}

// ============================================================================
// Araç yönetimi (tools/)
// ============================================================================

#[derive(Debug, Clone)]
pub struct ToolPaths {
    pub dir: PathBuf,
    pub yt_dlp: PathBuf,
    pub ffmpeg: PathBuf,
    pub ffprobe: PathBuf,
}

impl ToolPaths {
    pub fn in_dir(dir: PathBuf) -> Self {
        #[cfg(windows)]
        let (yt, ff, fp) = ("yt-dlp.exe", "ffmpeg.exe", "ffprobe.exe");
        #[cfg(not(windows))]
        let (yt, ff, fp) = ("yt-dlp", "ffmpeg", "ffprobe");
        Self {
            yt_dlp: dir.join(yt),
            ffmpeg: dir.join(ff),
            ffprobe: dir.join(fp),
            dir,
        }
    }

    pub fn exist(&self) -> bool {
        self.yt_dlp.is_file() && self.ffmpeg.is_file()
    }
}

fn hidden_cmd(program: &Path) -> Command {
    let mut cmd = Command::new(program);
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);
    cmd
}

fn tool_version(bin: &Path, arg: &str) -> Option<String> {
    if !bin.is_file() {
        return None;
    }
    let out = hidden_cmd(bin).arg(arg).output().ok()?;
    if !out.status.success() {
        return None;
    }
    let txt = String::from_utf8_lossy(&out.stdout);
    let first = txt.lines().next()?.trim();
    if first.is_empty() {
        None
    } else {
        Some(first.to_string())
    }
}

pub fn check_tools_status(tools: &ToolPaths) -> ToolsStatus {
    let yt_ver = tool_version(&tools.yt_dlp, "--version");
    let ff_ver = tool_version(&tools.ffmpeg, "-version").map(|line| {
        // "ffmpeg version 7.1-essentials_build-www.gyan.dev Copyright ..." → kısa sürüm
        line.split_whitespace()
            .nth(2)
            .unwrap_or(line.as_str())
            .to_string()
    });
    ToolsStatus {
        ready: yt_ver.is_some() && ff_ver.is_some(),
        yt_dlp: yt_ver,
        ffmpeg: ff_ver,
        dir: tools.dir.to_string_lossy().to_string(),
    }
}

fn http_agent() -> ureq::Agent {
    ureq::AgentBuilder::new()
        .timeout_connect(Duration::from_secs(15))
        .timeout_read(Duration::from_secs(45))
        .build()
}

fn download_url_streaming<F>(
    agent: &ureq::Agent,
    url: &str,
    dest_part: &Path,
    mut on_chunk: F,
) -> Result<(u64, String), String>
where
    F: FnMut(u64, Option<u64>),
{
    let resp = agent
        .get(url)
        .set("User-Agent", UA)
        .call()
        .map_err(|e| format!("İndirme bağlantısı başarısız ({url}): {e}"))?;
    let total = resp
        .header("Content-Length")
        .and_then(|v| v.parse::<u64>().ok());
    let mut reader = resp.into_reader();
    let mut file =
        File::create(dest_part).map_err(|e| format!("Geçici dosya oluşturulamadı: {e}"))?;
    let mut hasher = Sha256::new();
    let mut buf = [0u8; 65_536];
    let mut downloaded = 0u64;
    let mut last_emit = Instant::now() - Duration::from_secs(1);

    loop {
        let n = reader
            .read(&mut buf)
            .map_err(|e| format!("İndirme akışı kesildi: {e}"))?;
        if n == 0 {
            break;
        }
        file.write_all(&buf[..n])
            .map_err(|e| format!("Diske yazılamadı: {e}"))?;
        hasher.update(&buf[..n]);
        downloaded += n as u64;
        if last_emit.elapsed() >= Duration::from_millis(120) {
            on_chunk(downloaded, total);
            last_emit = Instant::now();
        }
    }
    file.flush().map_err(|e| format!("Diske yazılamadı: {e}"))?;
    on_chunk(downloaded, total);
    Ok((downloaded, bytes_to_hex(&hasher.finalize())))
}

/// yt-dlp ve ffmpeg'i `tools.dir` içine indirir ve doğrular.
pub fn install_tools_to<F>(tools: &ToolPaths, mut emit: F) -> Result<ToolsStatus, String>
where
    F: FnMut(ToolProgressEvent),
{
    fs::create_dir_all(&tools.dir)
        .map_err(|e| format!("Araç klasörü oluşturulamadı: {e}"))?;
    let agent = http_agent();

    // 1) yt-dlp.exe (+ SHA-256 doğrulama)
    if tool_version(&tools.yt_dlp, "--version").is_none() {
        emit(ToolProgressEvent {
            stage: "yt-dlp".to_string(),
            progress: 0.02,
            downloaded: 0,
            total: None,
            message: Some("yt-dlp bütünlük bilgisi alınıyor".to_string()),
        });
        let sums = agent
            .get(YTDLP_SUMS_URL)
            .set("User-Agent", UA)
            .call()
            .map_err(|e| format!("yt-dlp SHA-256 listesi alınamadı: {e}"))?
            .into_string()
            .map_err(|e| format!("yt-dlp SHA-256 listesi okunamadı: {e}"))?;
        let expected_sha = parse_sha256sums(&sums, "yt-dlp.exe")
            .ok_or_else(|| "SHA2-256SUMS içinde yt-dlp.exe özeti bulunamadı".to_string())?;

        let part = tools.dir.join("yt-dlp.exe.part");
        let _ = fs::remove_file(&part);
        let res = download_url_streaming(&agent, YTDLP_URL, &part, |dl, tot| {
            let frac = tot
                .filter(|&t| t > 0)
                .map(|t| (dl as f32 / t as f32).clamp(0.0, 1.0))
                .unwrap_or(0.5);
            emit(ToolProgressEvent {
                stage: "yt-dlp".to_string(),
                progress: 0.05 + frac * 0.25,
                downloaded: dl,
                total: tot,
                message: Some("yt-dlp indiriliyor".to_string()),
            });
        });
        let (size, _actual_sha) = match res {
            Ok(v) => v,
            Err(e) => {
                let _ = fs::remove_file(&part);
                return Err(e);
            }
        };
        if size < 1_000_000 {
            let _ = fs::remove_file(&part);
            return Err("İndirilen yt-dlp dosyası beklenenden küçük (eksik indirme)".to_string());
        }
        emit(ToolProgressEvent {
            stage: "verify".to_string(),
            progress: 0.31,
            downloaded: size,
            total: Some(size),
            message: Some("yt-dlp SHA-256 doğrulanıyor".to_string()),
        });
        match verify_sha256_file(&part, &expected_sha) {
            Ok(true) => {}
            Ok(false) => {
                let _ = fs::remove_file(&part);
                return Err("yt-dlp SHA-256 bütünlük doğrulaması başarısız oldu".to_string());
            }
            Err(e) => {
                let _ = fs::remove_file(&part);
                return Err(e);
            }
        }
        let _ = fs::remove_file(&tools.yt_dlp);
        fs::rename(&part, &tools.yt_dlp)
            .map_err(|e| format!("yt-dlp kaydedilemedi: {e}"))?;
    }

    // 2) ffmpeg (essentials zip → yalnızca ffmpeg.exe ve ffprobe.exe çıkarılır)
    if tool_version(&tools.ffmpeg, "-version").is_none() {
        let expected_zip_sha = agent
            .get(FFMPEG_SHA_URL)
            .set("User-Agent", UA)
            .call()
            .ok()
            .and_then(|r| r.into_string().ok())
            .and_then(|s| {
                let tok = s.split_whitespace().next()?.trim().to_ascii_lowercase();
                (tok.len() == 64 && tok.chars().all(|c| c.is_ascii_hexdigit())).then_some(tok)
            });

        let zip_part = tools.dir.join("ffmpeg-essentials.zip.part");
        let _ = fs::remove_file(&zip_part);
        let res = download_url_streaming(&agent, FFMPEG_ZIP_URL, &zip_part, |dl, tot| {
            let frac = tot
                .filter(|&t| t > 0)
                .map(|t| (dl as f32 / t as f32).clamp(0.0, 1.0))
                .unwrap_or(0.5);
            emit(ToolProgressEvent {
                stage: "ffmpeg".to_string(),
                progress: 0.33 + frac * 0.55,
                downloaded: dl,
                total: tot,
                message: Some("ffmpeg indiriliyor".to_string()),
            });
        });
        let (size, actual_sha) = match res {
            Ok(v) => v,
            Err(e) => {
                let _ = fs::remove_file(&zip_part);
                return Err(e);
            }
        };
        if size < 10_000_000 {
            let _ = fs::remove_file(&zip_part);
            return Err("İndirilen ffmpeg paketi beklenenden küçük (eksik indirme)".to_string());
        }
        if let Some(exp) = expected_zip_sha {
            if actual_sha != exp {
                let _ = fs::remove_file(&zip_part);
                return Err("ffmpeg paketi SHA-256 doğrulaması başarısız oldu".to_string());
            }
        }

        emit(ToolProgressEvent {
            stage: "extract".to_string(),
            progress: 0.90,
            downloaded: size,
            total: Some(size),
            message: Some("ffmpeg çıkarılıyor".to_string()),
        });

        let extract_res = extract_ffmpeg_binaries(&zip_part, tools);
        let _ = fs::remove_file(&zip_part);
        extract_res?;
    }

    let status = check_tools_status(tools);
    if !status.ready {
        return Err("Araçlar indirildi ancak çalıştırılamadı".to_string());
    }
    emit(ToolProgressEvent {
        stage: "done".to_string(),
        progress: 1.0,
        downloaded: 0,
        total: None,
        message: Some("Araçlar hazır".to_string()),
    });
    Ok(status)
}

fn extract_ffmpeg_binaries(zip_path: &Path, tools: &ToolPaths) -> Result<(), String> {
    let f = File::open(zip_path).map_err(|e| format!("ffmpeg arşivi açılamadı: {e}"))?;
    let mut archive =
        zip::ZipArchive::new(f).map_err(|e| format!("ffmpeg arşivi geçersiz: {e}"))?;
    let mut got_ffmpeg = false;
    let mut got_ffprobe = false;

    for i in 0..archive.len() {
        let mut entry = archive
            .by_index(i)
            .map_err(|e| format!("Arşiv öğesi okunamadı: {e}"))?;
        let name = entry.name().replace('\\', "/");
        let target = if name.ends_with("/ffmpeg.exe") || name == "ffmpeg.exe" {
            Some((&tools.ffmpeg, &mut got_ffmpeg))
        } else if name.ends_with("/ffprobe.exe") || name == "ffprobe.exe" {
            Some((&tools.ffprobe, &mut got_ffprobe))
        } else {
            None
        };
        if let Some((dst, flag)) = target {
            let tmp = dst.with_extension("exe.part");
            let mut out =
                File::create(&tmp).map_err(|e| format!("Çıkarılacak dosya açılamadı: {e}"))?;
            std::io::copy(&mut entry, &mut out)
                .map_err(|e| format!("Arşivden çıkarma başarısız: {e}"))?;
            out.flush().map_err(|e| format!("Diske yazılamadı: {e}"))?;
            drop(out);
            let _ = fs::remove_file(dst);
            fs::rename(&tmp, dst).map_err(|e| format!("Araç kaydedilemedi: {e}"))?;
            *flag = true;
        }
        if got_ffmpeg && got_ffprobe {
            break;
        }
    }
    if !got_ffmpeg {
        return Err("Arşiv içinde ffmpeg.exe bulunamadı".to_string());
    }
    Ok(())
}

// ============================================================================
// Süreç yönetimi (iptal edilebilir, gizli pencere)
// ============================================================================

#[derive(Default)]
pub struct ProcTracker {
    pids: Mutex<HashSet<u32>>,
}

impl ProcTracker {
    fn register(&self, pid: u32) {
        if let Ok(mut g) = self.pids.lock() {
            g.insert(pid);
        }
    }

    fn unregister(&self, pid: u32) {
        if let Ok(mut g) = self.pids.lock() {
            g.remove(&pid);
        }
    }

    fn kill_all(&self) {
        let pids: Vec<u32> = self
            .pids
            .lock()
            .map(|g| g.iter().copied().collect())
            .unwrap_or_default();
        for pid in pids {
            kill_process_tree(pid);
        }
    }
}

fn kill_process_tree(pid: u32) {
    #[cfg(windows)]
    {
        let mut cmd = Command::new("taskkill");
        cmd.args(["/PID", &pid.to_string(), "/T", "/F"])
            .creation_flags(CREATE_NO_WINDOW)
            .stdout(Stdio::null())
            .stderr(Stdio::null());
        let _ = cmd.status();
    }
    #[cfg(not(windows))]
    {
        let _ = Command::new("kill")
            .args(["-9", &pid.to_string()])
            .status();
    }
}

// ============================================================================
// Çözümleme (Spotify embed + YouTube yt-dlp)
// ============================================================================

pub fn parse_spotify_embed_html(
    html: &str,
    kind: &str,
) -> Result<ResolveResult, String> {
    static NEXT_DATA: OnceLock<Regex> = OnceLock::new();
    let re = NEXT_DATA.get_or_init(|| {
        Regex::new(r#"(?s)<script id="__NEXT_DATA__" type="application/json">(.*?)</script>"#)
            .unwrap()
    });
    let caps = re
        .captures(html)
        .ok_or_else(|| "Spotify sayfası okunamadı".to_string())?;
    let root: Value = serde_json::from_str(caps.get(1).unwrap().as_str())
        .map_err(|_| "Spotify üst bilgisi çözümlenemedi".to_string())?;
    let ent = root
        .pointer("/props/pageProps/state/data/entity")
        .ok_or_else(|| "Spotify içerik verisi bulunamadı".to_string())?;

    let cover = spotify_best_image(ent);
    let ent_name = first_non_empty(&[
        ent.get("name").and_then(|v| v.as_str()).unwrap_or(""),
        ent.get("title").and_then(|v| v.as_str()).unwrap_or(""),
    ]);

    if kind == "track" {
        let artist = spotify_artists(ent);
        let duration_ms = ent.get("duration").and_then(|v| v.as_u64()).unwrap_or(0);
        let preview = ent
            .pointer("/audioPreview/url")
            .and_then(|v| v.as_str())
            .filter(|s| !s.is_empty())
            .map(String::from);
        let clean_artist = artist.replace('\u{00a0}', " ");
        let query = format!("{clean_artist} {ent_name}").trim().to_string();
        return Ok(ResolveResult {
            entries: vec![ResolvedEntry {
                title: ent_name,
                artist: clean_artist,
                album: String::new(),
                cover,
                duration_ms,
                source: "spotify".to_string(),
                url: None,
                query: Some(query),
                preview,
                playlist: None,
            }],
            list: None,
        });
    }

    let list = ent
        .get("trackList")
        .and_then(|v| v.as_array())
        .ok_or_else(|| "Şarkı listesi bulunamadı".to_string())?;
    let mut entries = Vec::with_capacity(list.len());
    for t in list {
        let title = first_non_empty(&[
            t.get("title").and_then(|v| v.as_str()).unwrap_or(""),
            t.get("name").and_then(|v| v.as_str()).unwrap_or(""),
        ]);
        let artist = first_non_empty(&[
            t.get("subtitle").and_then(|v| v.as_str()).unwrap_or(""),
            &spotify_artists(t),
        ])
        .replace('\u{00a0}', " ");
        let album = if kind == "album" {
            ent_name.clone()
        } else {
            String::new()
        };
        let duration_ms = t.get("duration").and_then(|v| v.as_u64()).unwrap_or(0);
        let preview = t
            .pointer("/audioPreview/url")
            .and_then(|v| v.as_str())
            .filter(|s| !s.is_empty())
            .map(String::from);
        let query = format!("{artist} {title}").trim().to_string();
        entries.push(ResolvedEntry {
            title,
            artist,
            album,
            cover: cover.clone(),
            duration_ms,
            source: "spotify".to_string(),
            url: None,
            query: Some(query),
            preview,
            playlist: Some(ent_name.clone()),
        });
    }
    Ok(ResolveResult {
        entries,
        list: Some(ListInfo {
            name: ent_name,
            cover,
            kind: kind.to_string(),
        }),
    })
}

fn spotify_artists(o: &Value) -> String {
    o.get("artists")
        .and_then(|v| v.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|a| a.get("name").and_then(|v| v.as_str()))
                .collect::<Vec<_>>()
                .join(", ")
        })
        .unwrap_or_default()
}

fn spotify_best_image(o: &Value) -> String {
    let mut best = String::new();
    let mut best_w: i64 = -1;
    for ptr in ["/coverArt/sources", "/visualIdentity/image"] {
        if let Some(arr) = o.pointer(ptr).and_then(|v| v.as_array()) {
            for item in arr {
                let u = item.get("url").and_then(|v| v.as_str()).unwrap_or("");
                if u.is_empty() || u == "null" {
                    continue;
                }
                let w = item
                    .get("width")
                    .or_else(|| item.get("maxWidth"))
                    .and_then(|v| v.as_i64())
                    .unwrap_or(0);
                if w > best_w {
                    best_w = w;
                    best = u.to_string();
                }
            }
        }
    }
    best
}

fn resolve_spotify(link: &str) -> Result<ResolveResult, String> {
    static RE: OnceLock<Regex> = OnceLock::new();
    let re = RE.get_or_init(|| Regex::new(r"(track|album|playlist)[/:]([A-Za-z0-9]+)").unwrap());
    let caps = re
        .captures(link)
        .ok_or_else(|| "Geçersiz Spotify bağlantısı".to_string())?;
    let kind = caps.get(1).unwrap().as_str();
    let id = caps.get(2).unwrap().as_str();
    let url = format!("https://open.spotify.com/embed/{kind}/{id}");
    let agent = http_agent();
    let html = agent
        .get(&url)
        .set("User-Agent", UA)
        .set("Accept-Language", "en-US,en;q=0.9")
        .call()
        .map_err(|e| format!("Spotify sayfasına ulaşılamadı: {e}"))?
        .into_string()
        .map_err(|e| format!("Spotify yanıtı okunamadı: {e}"))?;
    parse_spotify_embed_html(&html, kind)
}

fn yt_last_thumb(j: &Value) -> String {
    j.get("thumbnails")
        .and_then(|v| v.as_array())
        .and_then(|arr| arr.last())
        .and_then(|x| x.get("url"))
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string()
}

fn yt_entry_from_json(e: &Value, url: String, playlist: Option<String>) -> ResolvedEntry {
    static CLEAN_TITLE: OnceLock<Regex> = OnceLock::new();
    let clean_re = CLEAN_TITLE.get_or_init(|| {
        Regex::new(r"(?i)\s*[\(\[](official|lyrics?|audio|video|hd|hq|music video|visualizer)[^\)\]]*[\)\]]")
            .unwrap()
    });
    let mut title = first_non_empty(&[
        e.get("track").and_then(|v| v.as_str()).unwrap_or(""),
        e.get("title").and_then(|v| v.as_str()).unwrap_or(""),
    ]);
    let raw_artist = e.get("artist").and_then(|v| v.as_str()).unwrap_or("");
    let mut artist = first_non_empty(&[
        raw_artist,
        e.get("creator").and_then(|v| v.as_str()).unwrap_or(""),
        e.get("uploader").and_then(|v| v.as_str()).unwrap_or(""),
        e.get("channel").and_then(|v| v.as_str()).unwrap_or(""),
    ])
    .replace(" - Topic", "");

    if raw_artist.is_empty() {
        if let Some((a, t)) = title.split_once(" - ") {
            artist = a.trim().to_string();
            title = t.trim().to_string();
        }
    }
    title = clean_re.replace_all(&title, "").trim().to_string();

    let cover = first_non_empty(&[
        e.get("thumbnail").and_then(|v| v.as_str()).unwrap_or(""),
        &yt_last_thumb(e),
    ]);
    let duration_ms = (e.get("duration").and_then(|v| v.as_f64()).unwrap_or(0.0) * 1000.0)
        .max(0.0) as u64;
    let album = e
        .get("album")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();

    ResolvedEntry {
        title,
        artist,
        album,
        cover,
        duration_ms,
        source: "yt".to_string(),
        url: Some(url),
        query: None,
        preview: None,
        playlist,
    }
}

pub fn resolve_url_with_tools(tools: &ToolPaths, url: &str) -> Result<ResolveResult, String> {
    let url = url.trim();
    if url.is_empty() {
        return Err("Bağlantı boş".to_string());
    }
    if url.contains("spotify.com") || url.starts_with("spotify:") {
        return resolve_spotify(url);
    }
    if !tools.yt_dlp.is_file() {
        return Err("İndirme araçları yüklü değil".to_string());
    }
    let url = url.trim();
    // Yapıştırılan metin yt-dlp seçeneği sayılmasın (ör. "--exec=..."): yalnızca http(s) bağlantısı kabul edilir.
    if !(url.starts_with("https://") || url.starts_with("http://")) {
        return Err("Geçerli bir bağlantı yapıştır".to_string());
    }
    let output = hidden_cmd(&tools.yt_dlp)
        .env("PYTHONIOENCODING", "utf-8")
        .args(["-J", "--flat-playlist", "--no-warnings", "--encoding", "utf-8", "--", url])
        .output()
        .map_err(|e| format!("yt-dlp başlatılamadı: {e}"))?;
    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        let msg = stderr
            .lines()
            .rev()
            .find(|l| !l.trim().is_empty())
            .unwrap_or("Bağlantı çözülemedi");
        return Err(msg.trim().to_string());
    }
    let j: Value = serde_json::from_slice(&output.stdout)
        .map_err(|e| format!("yt-dlp çıktısı okunamadı: {e}"))?;

    if let Some(entries_arr) = j.get("entries").and_then(|v| v.as_array()) {
        let ln = first_non_empty(&[
            j.get("title").and_then(|v| v.as_str()).unwrap_or(""),
            j.get("playlist_title").and_then(|v| v.as_str()).unwrap_or(""),
        ]);
        let list_cover = first_non_empty(&[
            j.get("thumbnail").and_then(|v| v.as_str()).unwrap_or(""),
            &yt_last_thumb(&j),
        ]);
        let list = ListInfo {
            name: ln.clone(),
            cover: list_cover,
            kind: "playlist".to_string(),
        };
        let mut out = Vec::new();
        for e in entries_arr {
            if !e.is_object() {
                continue;
            }
            let mut u = first_non_empty(&[
                e.get("url").and_then(|v| v.as_str()).unwrap_or(""),
                e.get("webpage_url").and_then(|v| v.as_str()).unwrap_or(""),
            ]);
            if u.is_empty() {
                if let Some(id) = e.get("id").and_then(|v| v.as_str()).filter(|s| !s.is_empty()) {
                    u = format!("https://www.youtube.com/watch?v={id}");
                }
            }
            if u.is_empty() {
                continue;
            }
            // --flat-playlist bazen yalnızca 11 karakterlik video ID'si döndürebilir
            if !u.starts_with("http") && u.len() == 11 {
                u = format!("https://www.youtube.com/watch?v={u}");
            }
            let pl = (!ln.is_empty()).then(|| ln.clone());
            out.push(yt_entry_from_json(e, u, pl));
        }
        Ok(ResolveResult {
            entries: out,
            list: Some(list),
        })
    } else {
        let u = first_non_empty(&[
            j.get("webpage_url").and_then(|v| v.as_str()).unwrap_or(""),
            url,
        ]);
        Ok(ResolveResult {
            entries: vec![yt_entry_from_json(&j, u, None)],
            list: None,
        })
    }
}

// ============================================================================
// İsimle arama
// ============================================================================

const MAX_QUERY_CHARS: usize = 200;
const MAX_SEARCH_RESULTS: usize = 25;

/// Arama metnini temizler: kontrol karakterleri ve fazla boşluklar atılır, uzunluk sınırlanır.
pub fn clean_query(raw: &str) -> Result<String, String> {
    let spaced: String = raw
        .chars()
        .map(|c| if c.is_control() { ' ' } else { c })
        .collect();
    let joined = spaced.split_whitespace().collect::<Vec<_>>().join(" ");
    let cut: String = joined.chars().take(MAX_QUERY_CHARS).collect();
    let q = cut.trim().to_string();
    if q.is_empty() {
        return Err("Aranacak şarkı adını yaz".to_string());
    }
    Ok(q)
}

/// yt-dlp yedek aramasının argümanları. Metin `--` sonrasında ve `ytsearchN:` ön ekiyle verilir;
/// bu yüzden hiçbir zaman seçenek ya da bağlantı olarak yorumlanmaz.
fn ytdlp_search_args(query: &str, limit: usize) -> Vec<String> {
    let mut args: Vec<String> = [
        "-J",
        "--flat-playlist",
        "--no-warnings",
        "--socket-timeout",
        "15",
        "--encoding",
        "utf-8",
        "--",
    ]
    .iter()
    .map(|s| s.to_string())
    .collect();
    args.push(format!("ytsearch{limit}:{query}"));
    args
}

fn is_video_id(id: &str) -> bool {
    id.len() == 11
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
}

fn entry_from_cand(c: &song_match::Cand) -> ResolvedEntry {
    if c.video {
        // Video başlıkları ("Sanatçı - Başlık (Official Video)") bağlantı çözümüyle aynı kuralla temizlenir.
        return yt_entry_from_json(
            &json!({
                "title": c.title,
                "uploader": c.artists.join(", "),
                "thumbnail": c.thumb,
                "duration": c.dur,
            }),
            c.url(),
            None,
        );
    }
    ResolvedEntry {
        title: c.title.trim().to_string(),
        artist: c.artists.join(", "),
        album: c.album.clone(),
        cover: c.thumb.clone(),
        duration_ms: c.dur.max(0) as u64 * 1000,
        source: "yt".to_string(),
        url: Some(c.url()),
        query: None,
        preview: None,
        playlist: None,
    }
}

/// yt-dlp `ytsearchN:` çıktısını (video kimliği, kayıt) listesine çevirir.
fn parse_ytdlp_search(j: &Value) -> Vec<(String, ResolvedEntry)> {
    j.get("entries")
        .and_then(|v| v.as_array())
        .into_iter()
        .flatten()
        .filter_map(|e| {
            let id = e.get("id").and_then(|v| v.as_str())?;
            // Süresi olmayanlar canlı yayın; kanal ve liste sonuçlarının kimliği 11 karakter değildir.
            e.get("duration").and_then(|v| v.as_f64())?;
            let url = format!("https://www.youtube.com/watch?v={id}");
            Some((id.to_string(), yt_entry_from_json(e, url, None)))
        })
        .collect()
}

fn ytdlp_search(
    tools: &ToolPaths,
    query: &str,
    limit: usize,
) -> Result<Vec<(String, ResolvedEntry)>, String> {
    if !tools.yt_dlp.is_file() {
        return Err(
            "Arama servisine ulaşılamadı ve indirme araçları yüklü değil. İnternet bağlantını kontrol et"
                .to_string(),
        );
    }
    let output = hidden_cmd(&tools.yt_dlp)
        .env("PYTHONIOENCODING", "utf-8")
        .args(ytdlp_search_args(query, limit))
        .output()
        .map_err(|e| format!("yt-dlp başlatılamadı: {e}"))?;
    if !output.status.success() {
        return Err("Arama yapılamadı. İnternet bağlantını kontrol edip tekrar dene".to_string());
    }
    let j: Value = serde_json::from_slice(&output.stdout)
        .map_err(|e| format!("yt-dlp çıktısı okunamadı: {e}"))?;
    Ok(parse_ytdlp_search(&j))
}

/// Şarkı indirme klasörünün kökünde ya da bir liste alt klasöründe var mı?
fn is_downloaded(downloads_root: &Path, playlists: &[String], e: &ResolvedEntry) -> bool {
    find_existing_track(downloads_root, None, &e.artist, &e.title).is_some()
        || playlists
            .iter()
            .any(|p| find_existing_track(downloads_root, Some(p), &e.artist, &e.title).is_some())
}

fn playlist_dirs(downloads_root: &Path) -> Vec<String> {
    fs::read_dir(downloads_root)
        .map(|rd| {
            rd.flatten()
                .filter(|e| e.path().is_dir())
                .map(|e| e.file_name().to_string_lossy().to_string())
                .collect()
        })
        .unwrap_or_default()
}

/// Şarkı adıyla arar. `is_stale`, daha yeni bir arama başladıysa `true` döner; yedek yola boşuna düşülmez.
pub fn search_songs(
    tools: &ToolPaths,
    downloads_root: Option<&Path>,
    raw_query: &str,
    limit: usize,
    is_stale: impl Fn() -> bool,
) -> Result<Vec<SearchHit>, String> {
    let query = clean_query(raw_query)?;
    let limit = limit.clamp(1, MAX_SEARCH_RESULTS);
    // Arama etkileşimli olduğundan süre sınırları indirmedekinden kısadır.
    let agent = ureq::AgentBuilder::new()
        .timeout_connect(Duration::from_secs(8))
        .timeout_read(Duration::from_secs(15))
        .build();
    let found = match song_match::search(&agent, &query) {
        Ok(cands) => cands
            .iter()
            .map(|c| (c.id.clone(), entry_from_cand(c)))
            .collect(),
        Err(_) if is_stale() => return Err("Arama iptal edildi".to_string()),
        Err(_) => ytdlp_search(tools, &query, limit)?,
    };

    let playlists = downloads_root.map(playlist_dirs).unwrap_or_default();
    let mut seen = HashSet::new();
    Ok(found
        .into_iter()
        .filter(|(id, e)| is_video_id(id) && !e.title.is_empty() && seen.insert(id.clone()))
        .take(limit)
        .map(|(video_id, entry)| SearchHit {
            exists: downloads_root.is_some_and(|r| is_downloaded(r, &playlists, &entry)),
            video_id,
            entry,
        })
        .collect())
}

// ============================================================================
// İndirme ve dönüştürme motoru
// ============================================================================

fn http_to_file(agent: &ureq::Agent, url: &str, dest: &Path) -> Result<u64, String> {
    let resp = agent
        .get(url)
        .set("User-Agent", UA)
        .call()
        .map_err(|e| format!("İndirme hatası: {e}"))?;
    let mut reader = resp.into_reader();
    let mut file = File::create(dest).map_err(|e| format!("Dosya açılamadı: {e}"))?;
    let n = std::io::copy(&mut reader, &mut file)
        .map_err(|e| format!("Yazma hatası: {e}"))?;
    file.flush().map_err(|e| format!("Yazma hatası: {e}"))?;
    Ok(n)
}

fn fetch_cover_file(agent: &ureq::Agent, urls: &[String], dir: &Path) -> Option<PathBuf> {
    for (idx, u) in urls.iter().enumerate() {
        if u.trim().is_empty() {
            continue;
        }
        let path = dir.join(format!("cover-{idx}.img"));
        if let Ok(n) = http_to_file(agent, u, &path) {
            if n > 2048 {
                return Some(path);
            }
        }
        let _ = fs::remove_file(&path);
    }
    None
}

fn find_audio_in_dir(dir: &Path, prefix: &str) -> Option<PathBuf> {
    let rd = fs::read_dir(dir).ok()?;
    for entry in rd.flatten() {
        let path = entry.path();
        if !path.is_file() {
            continue;
        }
        let name = path
            .file_name()
            .and_then(|s| s.to_str())
            .unwrap_or("")
            .to_ascii_lowercase();
        if !name.starts_with(prefix) || name.ends_with(".part") || name.ends_with(".ytdl") {
            continue;
        }
        if AUDIO_EXTS.iter().any(|e| name.ends_with(&format!(".{e}"))) {
            return Some(path);
        }
    }
    None
}

fn run_ytdlp_audio<F>(
    tools: &ToolPaths,
    cache_dir: &Path,
    target: &str,
    quality: &str,
    search: bool,
    tmp: &Path,
    tracker: &ProcTracker,
    gen: &AtomicU64,
    my_gen: u64,
    mut on_progress: F,
) -> Result<PathBuf, String>
where
    F: FnMut(f32),
{
    let vd = song_match::visitor_data();
    let extractor_attempts: Vec<Option<String>> = if search {
        vec![
            Some("youtube:player_client=visionos;skip=hls,dash".to_string()),
            None,
        ]
    } else {
        let mut v = Vec::new();
        if let Some(vd) = vd {
            v.push(Some(format!(
                "youtube:player_client=visionos;player_skip=webpage;skip=hls,dash;visitor_data={vd}"
            )));
        }
        v.push(Some("youtube:player_client=visionos;skip=hls,dash".to_string()));
        v.push(None);
        v
    };

    let fmt = if quality == "orijinal" {
        "140/bestaudio[ext=m4a]/bestaudio/best"
    } else {
        "bestaudio/best"
    };
    let _ = fs::create_dir_all(cache_dir);
    let mut last_err = "İndirilen dosya bulunamadı".to_string();

    for ext_arg in extractor_attempts {
        if gen.load(Ordering::Relaxed) != my_gen {
            return Err("İndirme iptal edildi".to_string());
        }
        // Önceki yarım kalmış a-* dosyalarını temizle
        if let Ok(rd) = fs::read_dir(tmp) {
            for e in rd.flatten() {
                if e.file_name().to_string_lossy().starts_with("a-") {
                    let _ = fs::remove_file(e.path());
                }
            }
        }

        let mut cmd = hidden_cmd(&tools.yt_dlp);
        cmd.env("PYTHONIOENCODING", "utf-8");
        if let Some(ref ea) = ext_arg {
            cmd.args(["--extractor-args", ea]);
        }
        cmd.args([
            "--cache-dir",
            &cache_dir.to_string_lossy(),
            "--ffmpeg-location",
            &tools.dir.to_string_lossy(),
            "-f",
            fmt,
            "--no-mtime",
            "--newline",
            "--progress",
            "--no-warnings",
            "--socket-timeout",
            "20",
            "--concurrent-fragments",
            "4",
        ]);
        if search {
            cmd.args(["--playlist-items", "1"]);
        } else {
            cmd.arg("--no-playlist");
        }
        cmd.args([
            "-o",
            &tmp.join("a-%(id)s.%(ext)s").to_string_lossy(),
            "--",
            target,
        ]);
        cmd.stdout(Stdio::piped()).stderr(Stdio::piped());

        let mut child: Child = cmd
            .spawn()
            .map_err(|e| format!("yt-dlp başlatılamadı: {e}"))?;
        let pid = child.id();
        tracker.register(pid);

        let stderr_handle = child.stderr.take().map(|err| {
            std::thread::spawn(move || {
                let mut s = String::new();
                let mut r = BufReader::new(err);
                let _ = r.read_to_string(&mut s);
                s
            })
        });

        if let Some(stdout) = child.stdout.take() {
            let reader = BufReader::new(stdout);
            for line in reader.lines().map_while(Result::ok) {
                if gen.load(Ordering::Relaxed) != my_gen {
                    kill_process_tree(pid);
                    break;
                }
                if let Some(p) = parse_ytdlp_progress(&line) {
                    on_progress(p * 0.90);
                }
            }
        }

        let status = child.wait();
        tracker.unregister(pid);
        let stderr_text = stderr_handle
            .and_then(|h| h.join().ok())
            .unwrap_or_default();

        if gen.load(Ordering::Relaxed) != my_gen {
            return Err("İndirme iptal edildi".to_string());
        }

        if let Some(found) = find_audio_in_dir(tmp, "a-") {
            return Ok(found);
        }

        match status {
            Ok(st) if st.success() => {
                last_err = "İndirilen dosya bulunamadı".to_string();
            }
            Ok(st) => {
                let msg = stderr_text
                    .lines()
                    .rev()
                    .find(|l| !l.trim().is_empty())
                    .unwrap_or("yt-dlp hata verdi");
                last_err = format!("yt-dlp ({}): {}", st.code().unwrap_or(-1), msg.trim());
            }
            Err(e) => last_err = format!("yt-dlp beklenirken hata: {e}"),
        }
    }
    Err(last_err)
}

fn run_ffmpeg(
    tools: &ToolPaths,
    args: &[String],
    tracker: &ProcTracker,
    gen: &AtomicU64,
    my_gen: u64,
) -> Result<(), String> {
    let mut cmd = hidden_cmd(&tools.ffmpeg);
    cmd.args(args)
        .stdout(Stdio::null())
        .stderr(Stdio::piped());
    let mut child = cmd
        .spawn()
        .map_err(|e| format!("ffmpeg başlatılamadı: {e}"))?;
    let pid = child.id();
    tracker.register(pid);

    let mut err_buf = String::new();
    if let Some(mut stderr) = child.stderr.take() {
        let _ = stderr.read_to_string(&mut err_buf);
    }
    let status = child.wait();
    tracker.unregister(pid);

    if gen.load(Ordering::Relaxed) != my_gen {
        return Err("İndirme iptal edildi".to_string());
    }
    match status {
        Ok(st) if st.success() => Ok(()),
        Ok(st) => Err(format!(
            "ffmpeg ({}): {}",
            st.code().unwrap_or(-1),
            err_buf.trim()
        )),
        Err(e) => Err(format!("ffmpeg hatası: {e}")),
    }
}

fn extract_yt_id(url: &str) -> Option<String> {
    static RE: OnceLock<Regex> = OnceLock::new();
    let re = RE.get_or_init(|| {
        Regex::new(r"(?:v=|youtu\.be/|shorts/|embed/)([A-Za-z0-9_-]{11})").unwrap()
    });
    re.captures(url)
        .and_then(|c| c.get(1))
        .map(|m| m.as_str().to_string())
}

/// Tek bir şarkıyı indirir, dönüştürür, etiketler ve hedef klasöre kaydeder.
/// Dönüş: `(final_path, already_existed)`.
pub fn download_one_core<F>(
    tools: &ToolPaths,
    cache_dir: &Path,
    tmp_root: &Path,
    downloads_root: &Path,
    entry: &DownloadEntry,
    quality: &str,
    tracker: &ProcTracker,
    gen: &AtomicU64,
    my_gen: u64,
    mut emit_progress: F,
) -> Result<(PathBuf, bool), String>
where
    F: FnMut(f32, &str),
{
    if !tools.exist() {
        return Err("İndirme araçları yüklü değil".to_string());
    }
    if gen.load(Ordering::Relaxed) != my_gen {
        return Err("İndirme iptal edildi".to_string());
    }

    if let Some(existing) = find_existing_track(
        downloads_root,
        entry.playlist.as_deref(),
        &entry.artist,
        &entry.title,
    ) {
        emit_progress(1.0, "exists");
        return Ok((existing, true));
    }

    emit_progress(0.0, "starting");
    let tmp = tmp_root.join(format!("dl-{}", safe_filename(&entry.id)));
    let _ = fs::remove_dir_all(&tmp);
    fs::create_dir_all(&tmp).map_err(|e| format!("Geçici klasör oluşturulamadı: {e}"))?;

    let result = (|| -> Result<PathBuf, String> {
        let agent = http_agent();
        let is_spotify = entry.source == "spotify";

        let (src_file, cover_urls, crop_square, album_final, comment_url) = if is_spotify {
            // 1) Innertube SongMatch araması (ses parmak izi doğrulaması kapsam dışıdır)
            let cands_opt =
                song_match::find(&agent, &entry.title, &entry.artist, entry.duration_ms, false);
            match cands_opt {
                Some(cands) if cands.is_empty() => {
                    return Err("Doğru sürüm bulunamadı: YouTube'da yalnızca farklı sürümler ya da başka sanatçılar var".to_string());
                }
                Some(cands) => {
                    let mut downloaded_src = None;
                    let mut chosen_cand = None;
                    let mut last_err = "İndirilemedi".to_string();
                    for cand in cands.into_iter().take(3) {
                        if gen.load(Ordering::Relaxed) != my_gen {
                            return Err("İndirme iptal edildi".to_string());
                        }
                        match run_ytdlp_audio(
                            tools,
                            cache_dir,
                            &cand.url(),
                            quality,
                            false,
                            &tmp,
                            tracker,
                            gen,
                            my_gen,
                            |p| emit_progress(p, "downloading"),
                        ) {
                            Ok(f) => {
                                downloaded_src = Some(f);
                                chosen_cand = Some(cand);
                                break;
                            }
                            Err(e) => {
                                if gen.load(Ordering::Relaxed) != my_gen {
                                    return Err(e);
                                }
                                last_err = e;
                            }
                        }
                    }
                    let src = downloaded_src.ok_or(last_err)?;
                    let cand = chosen_cand.unwrap();
                    let mut covs = Vec::new();
                    if cand.video {
                        if !entry.cover.is_empty() {
                            covs.push(entry.cover.clone());
                        }
                        covs.push(format!(
                            "https://i.ytimg.com/vi/{}/maxresdefault.jpg",
                            cand.id
                        ));
                        covs.push(format!(
                            "https://i.ytimg.com/vi/{}/mqdefault.jpg",
                            cand.id
                        ));
                    } else {
                        let big = song_match::big_thumb(&cand.thumb);
                        if !big.is_empty() {
                            covs.push(big);
                        }
                        if !entry.cover.is_empty() {
                            covs.push(entry.cover.clone());
                        }
                    }
                    let crop = cand.video && entry.cover.is_empty();
                    let alb = if !entry.album.is_empty() {
                        entry.album.clone()
                    } else {
                        cand.album.clone()
                    };
                    (src, covs, crop, alb, cand.url())
                }
                None => {
                    // Innertube'a hiç ulaşılamadı: yedek yt-dlp araması
                    let q = entry
                        .query
                        .clone()
                        .filter(|s| !s.trim().is_empty())
                        .unwrap_or_else(|| format!("{} {}", entry.artist, entry.title));
                    let targets = [
                        format!(
                            "https://music.youtube.com/search?q={}#songs",
                            percent_encode(q.trim())
                        ),
                        format!("ytsearch1:{}", q.trim()),
                    ];
                    let mut src = None;
                    let mut last_err = "Spotify şarkısı bulunamadı".to_string();
                    for target in &targets {
                        match run_ytdlp_audio(
                            tools,
                            cache_dir,
                            target,
                            quality,
                            true,
                            &tmp,
                            tracker,
                            gen,
                            my_gen,
                            |p| emit_progress(p, "downloading"),
                        ) {
                            Ok(f) => {
                                src = Some(f);
                                break;
                            }
                            Err(e) => {
                                if gen.load(Ordering::Relaxed) != my_gen {
                                    return Err(e);
                                }
                                last_err = e;
                            }
                        }
                    }
                    let src = src.ok_or(last_err)?;
                    let covs = if entry.cover.is_empty() {
                        Vec::new()
                    } else {
                        vec![entry.cover.clone()]
                    };
                    (src, covs, false, entry.album.clone(), String::new())
                }
            }
        } else {
            // YouTube / YouTube Music doğrudan indirme (geçici ağ hatasında 1 kez yeniden dene)
            let target = entry
                .url
                .as_deref()
                .filter(|s| !s.trim().is_empty())
                .ok_or_else(|| "Şarkı bağlantısı eksik".to_string())?;
            let mut src = None;
            let mut last_err = "İndirilemedi".to_string();
            for attempt in 0..2 {
                if attempt > 0 {
                    std::thread::sleep(Duration::from_millis(2000));
                }
                match run_ytdlp_audio(
                    tools,
                    cache_dir,
                    target,
                    quality,
                    false,
                    &tmp,
                    tracker,
                    gen,
                    my_gen,
                    |p| emit_progress(p, "downloading"),
                ) {
                    Ok(f) => {
                        src = Some(f);
                        break;
                    }
                    Err(e) => {
                        if gen.load(Ordering::Relaxed) != my_gen {
                            return Err(e);
                        }
                        last_err = e;
                    }
                }
            }
            let src = src.ok_or(last_err)?;
            let mut covs = Vec::new();
            if !entry.cover.is_empty() {
                covs.push(song_match::big_thumb(&entry.cover));
            }
            if let Some(vid) = extract_yt_id(target) {
                covs.push(format!("https://i.ytimg.com/vi/{vid}/maxresdefault.jpg"));
                covs.push(format!("https://i.ytimg.com/vi/{vid}/hqdefault.jpg"));
            }
            let is_ytm_square = entry.cover.contains("googleusercontent.com");
            (
                src,
                covs,
                !is_ytm_square,
                entry.album.clone(),
                target.to_string(),
            )
        };

        if gen.load(Ordering::Relaxed) != my_gen {
            return Err("İndirme iptal edildi".to_string());
        }

        let cover_file = fetch_cover_file(&agent, &cover_urls, &tmp);

        emit_progress(0.95, "converting");
        let (converted, ff_args) = build_ffmpeg_args(
            &src_file,
            cover_file.as_deref(),
            crop_square,
            quality,
            &entry.title,
            &entry.artist,
            &album_final,
            &comment_url,
            &tmp,
        );
        run_ffmpeg(tools, &ff_args, tracker, gen, my_gen)?;
        let meta = fs::metadata(&converted)
            .map_err(|_| "Dönüştürülen dosya oluşturulamadı".to_string())?;
        if meta.len() < 1024 {
            return Err("Dönüştürme başarısız (dosya çok küçük)".to_string());
        }

        emit_progress(0.99, "saving");
        let out_ext = converted
            .extension()
            .and_then(|e| e.to_str())
            .unwrap_or("mp3");
        let final_path = build_output_path(
            downloads_root,
            entry.playlist.as_deref(),
            &entry.artist,
            &entry.title,
            out_ext,
        );
        if let Some(parent) = final_path.parent() {
            fs::create_dir_all(parent)
                .map_err(|e| format!("Hedef klasör oluşturulamadı: {e}"))?;
        }
        // Farklı sürücüler arası taşıma da sorunsuz olsun: önce rename dene, olmazsa kopyala.
        if fs::rename(&converted, &final_path).is_err() {
            fs::copy(&converted, &final_path)
                .map_err(|e| format!("Dosya hedefe kaydedilemedi: {e}"))?;
        }
        Ok(final_path)
    })();

    let _ = fs::remove_dir_all(&tmp);
    result.map(|p| (p, false))
}

// ============================================================================
// Tauri Servisi ve Komutları
// ============================================================================

struct QueueJob {
    entry: DownloadEntry,
    quality: String,
    gen: u64,
}

pub struct DownloadService {
    gen: Arc<AtomicU64>,
    search_gen: Arc<AtomicU64>,
    updated_once: Arc<AtomicBool>,
    installing: Arc<AtomicBool>,
    tracker: Arc<ProcTracker>,
    tx: Mutex<Option<mpsc::Sender<QueueJob>>>,
}

impl DownloadService {
    pub fn new() -> Self {
        Self {
            gen: Arc::new(AtomicU64::new(0)),
            search_gen: Arc::new(AtomicU64::new(0)),
            updated_once: Arc::new(AtomicBool::new(false)),
            installing: Arc::new(AtomicBool::new(false)),
            tracker: Arc::new(ProcTracker::default()),
            tx: Mutex::new(None),
        }
    }

    fn ensure_worker(&self, app: &AppHandle) -> mpsc::Sender<QueueJob> {
        let mut guard = self.tx.lock().unwrap();
        if let Some(ref tx) = *guard {
            return tx.clone();
        }
        let (tx, rx) = mpsc::channel::<QueueJob>();
        let app_handle = app.clone();
        let gen = Arc::clone(&self.gen);
        let updated_once = Arc::clone(&self.updated_once);
        let tracker = Arc::clone(&self.tracker);

        std::thread::spawn(move || {
            for job in rx {
                let id = job.entry.id.clone();
                if gen.load(Ordering::Relaxed) != job.gen {
                    let _ = app_handle.emit(
                        "viola-dl",
                        DlEvent::Error {
                            id,
                            message: "İndirme iptal edildi".to_string(),
                        },
                    );
                    continue;
                }
                let _ = app_handle.emit("viola-dl", DlEvent::Begin { id: id.clone() });

                let tools = tools_for_app(&app_handle);
                maybe_update_ytdlp(&tools, &updated_once);

                let cache_dir = app_data_root(&app_handle).join("ytdlp-cache");
                let tmp_root = app_data_root(&app_handle).join("dl-tmp");
                let Some(downloads_root) = crate::library::downloads_root(&app_handle) else {
                    let _ = app_handle.emit(
                        "viola-dl",
                        DlEvent::Error {
                            id,
                            message: "Müzik klasörü bulunamadı".to_string(),
                        },
                    );
                    continue;
                };

                let app_ev = app_handle.clone();
                let id_ev = id.clone();
                let res = download_one_core(
                    &tools,
                    &cache_dir,
                    &tmp_root,
                    &downloads_root,
                    &job.entry,
                    &job.quality,
                    &tracker,
                    &gen,
                    job.gen,
                    |progress, status| {
                        let _ = app_ev.emit(
                            "viola-dl",
                            DlEvent::Progress {
                                id: id_ev.clone(),
                                progress,
                                status: status.to_string(),
                            },
                        );
                    },
                );

                match res {
                    Ok((path, exists)) => {
                        crate::library::allow(&app_handle, &downloads_root.to_string_lossy());
                        let _ = app_handle.emit(
                            "viola-dl",
                            DlEvent::Done {
                                id,
                                uri: path.to_string_lossy().to_string(),
                                exists,
                            },
                        );
                    }
                    Err(message) => {
                        let _ = app_handle.emit("viola-dl", DlEvent::Error { id, message });
                    }
                }
            }
        });

        *guard = Some(tx.clone());
        tx
    }
}

fn app_data_root(app: &AppHandle) -> PathBuf {
    let dir = app
        .path()
        .app_data_dir()
        .unwrap_or_else(|_| std::env::temp_dir());
    let _ = fs::create_dir_all(&dir);
    dir
}

fn tools_for_app(app: &AppHandle) -> ToolPaths {
    ToolPaths::in_dir(app_data_root(app).join("tools"))
}

fn covers_dir(app: &AppHandle) -> PathBuf {
    app_data_root(app).join("covers")
}

/// Uygulama açılışında indirme kapak klasörünü asset protokolüne açar.
pub fn allow_dirs(app: &AppHandle) {
    let cdir = covers_dir(app);
    if cdir.is_dir() {
        crate::library::allow(app, &cdir.to_string_lossy());
    }
}

/// Oturumda bir kez yt-dlp'yi kararlı sürüme güncellemeyi dener (hata olursa sessizce geçer).
fn maybe_update_ytdlp(tools: &ToolPaths, flag: &AtomicBool) {
    if !tools.yt_dlp.is_file() {
        return;
    }
    if flag
        .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
        .is_err()
    {
        return;
    }
    let _ = hidden_cmd(&tools.yt_dlp)
        .args(["--update-to", "stable"])
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status();
}

#[tauri::command]
pub async fn dl_tools_status(app: AppHandle) -> ToolsStatus {
    let tools = tools_for_app(&app);
    tauri::async_runtime::spawn_blocking(move || check_tools_status(&tools))
        .await
        .unwrap_or(ToolsStatus {
            ready: false,
            yt_dlp: None,
            ffmpeg: None,
            dir: String::new(),
        })
}

#[tauri::command]
pub async fn dl_tools_install(
    app: AppHandle,
    service: State<'_, DownloadService>,
) -> Result<ToolsStatus, String> {
    if service
        .installing
        .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
        .is_err()
    {
        return Err("Araç kurulumu zaten sürüyor".to_string());
    }
    let tools = tools_for_app(&app);
    let installing = Arc::clone(&service.installing);
    let updated_once = Arc::clone(&service.updated_once);
    let app_ev = app.clone();

    let res = tauri::async_runtime::spawn_blocking(move || {
        let out = install_tools_to(&tools, |ev| {
            let _ = app_ev.emit("viola-dl-tools", ev);
        });
        installing.store(false, Ordering::SeqCst);
        if out.is_ok() {
            // Az önce en güncel kararlı sürüm indirildi; aynı oturumda tekrar güncelleme kontrolü gerekmez.
            updated_once.store(true, Ordering::SeqCst);
        } else if let Err(ref msg) = out {
            let _ = app_ev.emit(
                "viola-dl-tools",
                ToolProgressEvent {
                    stage: "error".to_string(),
                    progress: 0.0,
                    downloaded: 0,
                    total: None,
                    message: Some(msg.clone()),
                },
            );
        }
        out
    })
    .await
    .map_err(|e| format!("Kurulum görevi başarısız: {e}"))?;

    res
}

#[tauri::command]
pub async fn dl_resolve(
    app: AppHandle,
    service: State<'_, DownloadService>,
    url: String,
) -> Result<ResolveResult, String> {
    let tools = tools_for_app(&app);
    let updated_once = Arc::clone(&service.updated_once);
    tauri::async_runtime::spawn_blocking(move || {
        if !(url.contains("spotify.com") || url.trim().starts_with("spotify:")) {
            maybe_update_ytdlp(&tools, &updated_once);
        }
        resolve_url_with_tools(&tools, &url)
    })
    .await
    .map_err(|e| format!("Çözümleme hatası: {e}"))?
}

#[tauri::command]
pub async fn dl_search(
    app: AppHandle,
    service: State<'_, DownloadService>,
    query: String,
    limit: Option<usize>,
) -> Result<Vec<SearchHit>, String> {
    let tools = tools_for_app(&app);
    let search_gen = Arc::clone(&service.search_gen);
    let mine = search_gen.fetch_add(1, Ordering::SeqCst) + 1;
    tauri::async_runtime::spawn_blocking(move || {
        let root = crate::library::downloads_root(&app);
        search_songs(&tools, root.as_deref(), &query, limit.unwrap_or(20), || {
            search_gen.load(Ordering::SeqCst) != mine
        })
    })
    .await
    .map_err(|e| format!("Arama hatası: {e}"))?
}

#[tauri::command]
pub fn dl_start(
    app: AppHandle,
    service: State<'_, DownloadService>,
    entries: Vec<DownloadEntry>,
    quality: String,
) -> Result<(), String> {
    if entries.is_empty() {
        return Ok(());
    }
    let tools = tools_for_app(&app);
    if !tools.exist() {
        return Err("İndirme araçları yüklü değil".to_string());
    }
    let tx = service.ensure_worker(&app);
    let my_gen = service.gen.load(Ordering::Relaxed);
    for entry in entries {
        tx.send(QueueJob {
            entry,
            quality: quality.clone(),
            gen: my_gen,
        })
        .map_err(|_| "İndirme kuyruğu başlatılamadı".to_string())?;
    }
    Ok(())
}

#[tauri::command]
pub fn dl_cancel(service: State<'_, DownloadService>) {
    service.gen.fetch_add(1, Ordering::SeqCst);
    service.tracker.kill_all();
}

#[tauri::command]
pub async fn dl_save_cover(
    app: AppHandle,
    name: String,
    url: String,
) -> Result<SaveCoverResult, String> {
    let dir = covers_dir(&app);
    let app_allow = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        fs::create_dir_all(&dir).map_err(|e| format!("Kapak klasörü açılamadı: {e}"))?;
        let safe = safe_filename(&name);
        if safe.is_empty() {
            return Err("Geçersiz kapak adı".to_string());
        }
        let out = dir.join(format!("{safe}.jpg"));
        let part = dir.join(format!("{safe}.part"));
        let agent = http_agent();
        let mut last_err = "Kapak indirilemedi".to_string();
        for attempt in 0..4 {
            if attempt > 0 {
                std::thread::sleep(Duration::from_secs(2 * attempt as u64));
            }
            match http_to_file(&agent, &url, &part) {
                Ok(n) if n >= 1024 => {
                    let _ = fs::remove_file(&out);
                    fs::rename(&part, &out)
                        .map_err(|e| format!("Kapak kaydedilemedi: {e}"))?;
                    crate::library::allow(&app_allow, &dir.to_string_lossy());
                    return Ok(SaveCoverResult {
                        path: out.to_string_lossy().to_string(),
                    });
                }
                Ok(_) => {
                    let _ = fs::remove_file(&part);
                    last_err = "Kapak indirilemedi".to_string();
                }
                Err(e) => {
                    let _ = fs::remove_file(&part);
                    last_err = e;
                }
            }
        }
        Err(last_err)
    })
    .await
    .map_err(|e| format!("Kapak kaydetme hatası: {e}"))?
}

// ============================================================================
// Birim ve entegrasyon testleri
// ============================================================================

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn safe_filename_sanitizes_windows_chars_and_reserved() {
        assert_eq!(safe_filename("AC/DC: Back *In* Black?"), "AC DC Back In Black");
        assert_eq!(safe_filename("  hello   world...  "), "hello world");
        assert_eq!(safe_filename("CON"), "CON_");
        assert_eq!(safe_filename("nul"), "nul_");
        assert_eq!(safe_filename("Şebnem Ferah - Çakıl Taşları"), "Şebnem Ferah - Çakıl Taşları");
        let long = "a".repeat(200);
        assert_eq!(safe_filename(&long).chars().count(), 120);
    }

    #[test]
    fn output_path_single_and_playlist() {
        let root = Path::new(r"C:\Users\demo\Music\Viola\İndirilenler");
        let single = build_output_path(root, None, "Daft Punk", "Instant Crush", "mp3");
        assert_eq!(
            single,
            root.join("Daft Punk - Instant Crush.mp3")
        );

        let in_pl = build_output_path(
            root,
            Some("Gece: Yolculuk?"),
            "Sezen Aksu",
            "Gülümse",
            "flac",
        );
        assert_eq!(
            in_pl,
            root.join("Gece Yolculuk").join("Sezen Aksu - Gülümse.flac")
        );

        let no_artist = build_output_path(root, Some(""), "", "Solo Parça", "m4a");
        assert_eq!(no_artist, root.join("Solo Parça.m4a"));
    }

    #[test]
    fn song_match_norm_and_scoring() {
        assert_eq!(song_match::norm("Işık & Gölge (Örnek)"), "isik and golge ornek");
        assert_eq!(song_match::norm("Ke$ha - TiK ToK"), "kesha tik tok");

        let artists = vec!["Daft Punk".to_string(), "Julian Casablancas".to_string()];

        // İyi aday: süre yakın, sanatçı ve başlık eşleşiyor
        let mut good = song_match::Cand {
            id: "abc12345678".to_string(),
            title: "Instant Crush (feat. Julian Casablancas)".to_string(),
            album: "Random Access Memories".to_string(),
            thumb: String::new(),
            artists: vec!["Daft Punk".to_string()],
            dur: 337,
            video: false,
            score: 0.0,
            why: String::new(),
        };
        assert!(song_match::accept("Instant Crush", &artists, 338, false, &mut good));
        assert!(good.score < 2.0);

        // Kötü aday 1: Spotify başlığında olmayan "slowed" kelimesi
        let mut slowed = good.clone();
        slowed.title = "Instant Crush (slowed + reverb)".to_string();
        assert!(!song_match::accept("Instant Crush", &artists, 338, false, &mut slowed));

        // Kötü aday 2: süre farkı çok fazla
        let mut wrong_dur = good.clone();
        wrong_dur.dur = 250;
        assert!(!song_match::accept("Instant Crush", &artists, 338, false, &mut wrong_dur));

        // Kötü aday 3: sanatçı uyuşmuyor
        let mut wrong_artist = good.clone();
        wrong_artist.artists = vec!["Başka Sanatçı".to_string()];
        wrong_artist.title = "Instant Crush".to_string();
        assert!(!song_match::accept("Instant Crush", &artists, 338, false, &mut wrong_artist));

        // Video sonucu müzik sonucundan +2 daha yüksek (kötü) puan alır
        let mut vid = good.clone();
        vid.video = true;
        assert!(song_match::accept("Instant Crush", &artists, 338, false, &mut vid));
        assert!((vid.score - good.score - 2.0).abs() < 1e-6);
    }

    #[test]
    fn ffmpeg_args_match_all_qualities() {
        let src_m4a = Path::new("a-test.m4a");
        let src_webm = Path::new("a-test.webm");
        let cov = Path::new("cover.jpg");
        let out_dir = Path::new("tmp");

        let (p_flac, a_flac) = build_ffmpeg_args(
            src_m4a,
            Some(cov),
            false,
            "flac",
            "Başlık",
            "Sanatçı",
            "Albüm",
            "https://youtu.be/x",
            out_dir,
        );
        assert_eq!(p_flac, out_dir.join("out.flac"));
        assert!(a_flac.contains(&"flac".to_string()));
        assert!(a_flac.contains(&"attached_pic".to_string()));
        assert!(a_flac.contains(&"title=Başlık".to_string()));

        let (p_320, a_320) = build_ffmpeg_args(
            src_webm,
            Some(cov),
            true,
            "mp3_320",
            "T",
            "A",
            "",
            "",
            out_dir,
        );
        assert_eq!(p_320, out_dir.join("out.mp3"));
        assert!(a_320.contains(&"libmp3lame".to_string()));
        assert!(a_320.contains(&"320k".to_string()));
        assert!(a_320.iter().any(|x| x.contains("crop='min(iw,ih)'")));

        let (_, a_192) = build_ffmpeg_args(src_webm, None, false, "mp3_192", "T", "A", "", "", out_dir);
        assert!(a_192.contains(&"192k".to_string()));
        assert!(a_192.contains(&"-vn".to_string()));

        let (_, a_128) = build_ffmpeg_args(src_webm, None, false, "mp3_128", "T", "A", "", "", out_dir);
        assert!(a_128.contains(&"128k".to_string()));

        let (p_orig_m4a, a_orig_m4a) =
            build_ffmpeg_args(src_m4a, Some(cov), false, "orijinal", "T", "A", "", "", out_dir);
        assert_eq!(p_orig_m4a, out_dir.join("out.m4a"));
        assert!(a_orig_m4a.contains(&"copy".to_string()));
        assert!(a_orig_m4a.contains(&"attached_pic".to_string()));

        let (p_orig_opus, a_orig_opus) =
            build_ffmpeg_args(src_webm, Some(cov), false, "orijinal", "T", "A", "", "", out_dir);
        assert_eq!(p_orig_opus, out_dir.join("out.opus"));
        assert!(a_orig_opus.contains(&"copy".to_string()));
        assert!(a_orig_opus.contains(&"-vn".to_string()));
    }

    #[test]
    fn sha256_verification_and_sums_parser() {
        let dir = std::env::temp_dir().join("viola_sha_test");
        let _ = fs::create_dir_all(&dir);
        let file = dir.join("sample.bin");
        fs::write(&file, b"viola-desktop-check").unwrap();
        let expected = sha256_hex(b"viola-desktop-check");
        assert!(verify_sha256_file(&file, &expected).unwrap());
        assert!(!verify_sha256_file(&file, &"0".repeat(64)).unwrap());
        assert!(verify_sha256_file(&file, "kisa").is_err());
        let _ = fs::remove_dir_all(&dir);

        let sums = format!(
            "{}  yt-dlp\n{}  yt-dlp.exe\n",
            "a".repeat(64),
            expected
        );
        assert_eq!(parse_sha256sums(&sums, "yt-dlp.exe"), Some(expected));
        assert_eq!(parse_sha256sums(&sums, "yok.exe"), None);
    }

    #[test]
    fn progress_parser_reads_ytdlp_lines() {
        assert_eq!(parse_ytdlp_progress("[download]  42.5% of 3.20MiB at 1.2MiB/s"), Some(0.425));
        assert_eq!(parse_ytdlp_progress("[download] 100% of 3.20MiB"), Some(1.0));
        assert_eq!(parse_ytdlp_progress("[youtube] Extracting URL"), None);
    }

    #[test]
    fn spotify_embed_parser_handles_track_and_playlist() {
        let track_html = r#"<html><script id="__NEXT_DATA__" type="application/json">{"props":{"pageProps":{"state":{"data":{"entity":{"name":"Test Song","duration":210000,"artists":[{"name":"Alpha"},{"name":"Beta"}],"coverArt":{"sources":[{"url":"https://img/300.jpg","width":300},{"url":"https://img/640.jpg","width":640}]}}}}}}}</script></html>"#;
        let res = parse_spotify_embed_html(track_html, "track").unwrap();
        assert!(res.list.is_none());
        assert_eq!(res.entries.len(), 1);
        assert_eq!(res.entries[0].title, "Test Song");
        assert_eq!(res.entries[0].artist, "Alpha, Beta");
        assert_eq!(res.entries[0].cover, "https://img/640.jpg");
        assert_eq!(res.entries[0].duration_ms, 210_000);
        assert_eq!(res.entries[0].source, "spotify");

        let pl_html = r#"<html><script id="__NEXT_DATA__" type="application/json">{"props":{"pageProps":{"state":{"data":{"entity":{"name":"My Album","coverArt":{"sources":[{"url":"https://img/alb.jpg","width":640}]},"trackList":[{"title":"Track 1","subtitle":"Artist\u00a0One","duration":180000}]}}}}}}</script></html>"#;
        let pl = parse_spotify_embed_html(pl_html, "album").unwrap();
        assert_eq!(pl.list.as_ref().unwrap().name, "My Album");
        assert_eq!(pl.entries.len(), 1);
        assert_eq!(pl.entries[0].artist, "Artist One");
        assert_eq!(pl.entries[0].album, "My Album");
        assert_eq!(pl.entries[0].playlist.as_deref(), Some("My Album"));
    }

    #[test]
    fn search_query_is_cleaned_and_limited() {
        assert_eq!(clean_query("  daft\tpunk \r\n one\0more ").unwrap(), "daft punk one more");
        assert_eq!(clean_query("Şebnem Ferah").unwrap(), "Şebnem Ferah");
        assert!(clean_query(" \n\t ").is_err());
        assert_eq!(clean_query(&"ş".repeat(500)).unwrap().chars().count(), MAX_QUERY_CHARS);
    }

    #[test]
    fn search_text_never_becomes_ytdlp_option() {
        for q in ["--exec calc", "-o x", "https://example.com/a", "ytsearch5:x"] {
            let args = ytdlp_search_args(&clean_query(q).unwrap(), 7);
            let sep = args.iter().position(|a| a == "--").unwrap();
            assert_eq!(args.len(), sep + 2);
            assert_eq!(args[sep + 1], format!("ytsearch7:{q}"));
        }
    }

    #[test]
    fn ytm_search_parser_reads_songs() {
        let row = |id: &str, byline: Value| {
            json!({"musicResponsiveListItemRenderer": {
                "playlistItemData": {"videoId": id},
                "thumbnail": {"musicThumbnailRenderer": {"thumbnail": {"thumbnails": [
                    {"url": "https://img/60"}, {"url": "https://img/120"}]}}},
                "flexColumns": [
                    {"musicResponsiveListItemFlexColumnRenderer": {"text": {"runs": [{"text": "Şarkı"}]}}},
                    {"musicResponsiveListItemFlexColumnRenderer": {"text": {"runs": byline}}}
                ]}})
        };
        let link = |text: &str, page: &str| {
            json!({"text": text, "navigationEndpoint": {"browseEndpoint": {
                "browseEndpointContextSupportedConfigs": {"browseEndpointContextMusicConfig": {"pageType": page}}}}})
        };
        let j = json!({"contents": {"tabbedSearchResultsRenderer": {"tabs": [{"tabRenderer": {"content":
            {"sectionListRenderer": {"contents": [{"musicShelfRenderer": {"contents": [
                row("aaaaaaaaaaa", json!([
                    link("Bir", "MUSIC_PAGE_TYPE_ARTIST"), {"text": " & "},
                    link("İki", "MUSIC_PAGE_TYPE_ARTIST"), {"text": " • "},
                    link("Albüm", "MUSIC_PAGE_TYPE_ALBUM"), {"text": " • "}, {"text": "3:45"}])),
                row("bbbbbbbbbbb", json!([{"text": "Bağlantısız"}, {"text": " • "}, {"text": "1:02:03"}])),
                row("", json!([]))
            ]}}]}}}}]}}});

        let c = song_match::parse_ytm_songs(&j, true);
        assert_eq!(c.len(), 2);
        let e = entry_from_cand(&c[0]);
        assert_eq!((e.title.as_str(), e.artist.as_str(), e.album.as_str()), ("Şarkı", "Bir, İki", "Albüm"));
        assert_eq!((e.duration_ms, e.cover.as_str()), (225_000, "https://img/120"));
        assert_eq!(e.url.as_deref(), Some("https://music.youtube.com/watch?v=aaaaaaaaaaa"));
        assert_eq!(entry_from_cand(&c[1]).artist, "Bağlantısız");
        assert_eq!(c[1].dur, 3723);

        // Eşleştirme yolu yalnızca bağlantılı sanatçıları görmeye devam eder.
        assert!(song_match::parse_ytm_songs(&j, false)[1].artists.is_empty());
        assert!(song_match::parse_ytm_songs(&json!({}), true).is_empty());
    }

    #[test]
    fn ytdlp_search_parser_and_hit_shape() {
        let j = json!({"entries": [
            {"id": "ccccccccccc", "title": "Sanatçı - Parça (Official Video)", "uploader": "Kanal", "duration": 61.0,
             "thumbnails": [{"url": "https://img/v"}]},
            {"id": "ddddddddddd", "title": "Canlı yayın", "duration": null}
        ]});
        let mut v = parse_ytdlp_search(&j);
        assert_eq!(v.len(), 1);
        let (video_id, entry) = v.remove(0);
        assert_eq!((entry.artist.as_str(), entry.title.as_str()), ("Sanatçı", "Parça"));

        let hit = serde_json::to_value(SearchHit { entry, video_id, exists: true }).unwrap();
        assert_eq!(hit["videoId"], "ccccccccccc");
        assert_eq!(hit["durationMs"], 61_000);
        assert_eq!(hit["url"], "https://www.youtube.com/watch?v=ccccccccccc");
        assert_eq!(hit["exists"], true);
        assert!(is_video_id("dQw4w9WgXcQ") && !is_video_id("UC123") && !is_video_id("aaaa aaaa&a"));
    }

    #[test]
    fn search_marks_downloaded_tracks() {
        let root = std::env::temp_dir().join(format!("viola_search_exists_{}", std::process::id()));
        fs::create_dir_all(root.join("Liste")).unwrap();
        fs::write(root.join("A - Kök.mp3"), b"x").unwrap();
        fs::write(root.join("Liste").join("A - Listede.flac"), b"x").unwrap();
        let entry = |title: &str| {
            yt_entry_from_json(&json!({"title": title, "artist": "A"}), String::new(), None)
        };
        let dirs = playlist_dirs(&root);
        let got: Vec<bool> = ["Kök", "Listede", "Yok"]
            .iter()
            .map(|t| is_downloaded(&root, &dirs, &entry(t)))
            .collect();
        let _ = fs::remove_dir_all(&root);
        assert_eq!(got, [true, true, false]);
    }

    /// Gerçek ağ ile isim araması. `VIOLA_TOOLS_DIR` verilirse yt-dlp yedeği de denenir.
    /// Çalıştırmak için: `cargo test real_song_search -- --ignored --nocapture`
    #[test]
    #[ignore]
    fn real_song_search() {
        let tools = ToolPaths::in_dir(std::env::var("VIOLA_TOOLS_DIR").unwrap_or_default().into());
        for q in ["sezen aksu gülümse", "daft punk instant crush", "zxqwv 9f8e7d plkjh"] {
            let hits = search_songs(&tools, None, q, 5, || false).expect("arama başarısız");
            for h in &hits {
                eprintln!("[{q}] {} - {} ({} ms) {:?} {}", h.entry.artist, h.entry.title,
                    h.entry.duration_ms, h.entry.url, h.entry.cover);
            }
            if !q.starts_with("zx") {
                assert_eq!(hits.len(), 5);
                assert!(hits.iter().all(|h| !h.entry.artist.is_empty() && h.entry.duration_ms > 0));
            }
        }
        if tools.yt_dlp.is_file() {
            let v = ytdlp_search(&tools, "--exec gülümse", 3).expect("yt-dlp araması başarısız");
            for (id, e) in &v {
                eprintln!("[yt-dlp] {id} {} - {} ({} ms)", e.artist, e.title, e.duration_ms);
            }
            assert!(!v.is_empty());
        }
    }

    /// Gerçek ağ + araç indirme + kısa telifsiz YouTube videosu ile uçtan uca entegrasyon testi.
    /// Çalıştırmak için: `cargo test real_youtube_download -- --ignored --nocapture`
    #[test]
    #[ignore]
    fn real_youtube_download() {
        let base = std::env::temp_dir().join("viola_dl_it_test");
        let tools_dir = base.join("tools");
        let cache_dir = base.join("cache");
        let tmp_root = base.join("tmp");
        let out_root = base.join("out");
        let _ = fs::remove_dir_all(&out_root);
        fs::create_dir_all(&out_root).unwrap();

        let tools = ToolPaths::in_dir(tools_dir);
        let status = install_tools_to(&tools, |ev| {
            eprintln!("[tools] {} {:.0}% {:?}", ev.stage, ev.progress * 100.0, ev.message);
        })
        .expect("araçlar indirilemedi");
        assert!(status.ready);
        eprintln!("Araçlar hazır: yt-dlp={:?}, ffmpeg={:?}", status.yt_dlp, status.ffmpeg);

        // Kısa (19 sn) Creative Commons / tarihsel ilk YouTube videosu: "Me at the zoo"
        let url = "https://www.youtube.com/watch?v=jNQXAC9IVRw";
        let resolved = resolve_url_with_tools(&tools, url).expect("YouTube çözümleme başarısız");
        assert_eq!(resolved.entries.len(), 1);
        let first = &resolved.entries[0];
        eprintln!("Çözüldü: {} - {} ({} ms)", first.artist, first.title, first.duration_ms);

        let entry = DownloadEntry {
            id: "it1".to_string(),
            title: first.title.clone(),
            artist: first.artist.clone(),
            album: first.album.clone(),
            cover: first.cover.clone(),
            duration_ms: first.duration_ms,
            source: first.source.clone(),
            url: first.url.clone(),
            query: first.query.clone(),
            preview: None,
            playlist: None,
        };
        let tracker = ProcTracker::default();
        let gen = AtomicU64::new(0);
        let (path, existed) = download_one_core(
            &tools,
            &cache_dir,
            &tmp_root,
            &out_root,
            &entry,
            "mp3_192",
            &tracker,
            &gen,
            0,
            |p, st| eprintln!("[dl] {st} {:.0}%", p * 100.0),
        )
        .expect("indirme başarısız");
        assert!(!existed);
        assert!(path.is_file());
        let len = fs::metadata(&path).unwrap().len();
        eprintln!("İndi: {} ({} bayt)", path.display(), len);
        assert!(len > 10_000);

        // Tekrar indirilmediğini (exists: true) doğrula
        let (path2, existed2) = download_one_core(
            &tools,
            &cache_dir,
            &tmp_root,
            &out_root,
            &entry,
            "mp3_192",
            &tracker,
            &gen,
            0,
            |_, _| {},
        )
        .expect("ikinci kontrol başarısız");
        assert!(existed2);
        assert_eq!(path, path2);

        // Çıktı dosyasını temizle (araçlar tekrar test için önbellekte kalabilir ya da temizlenir)
        let _ = fs::remove_dir_all(&out_root);
        let _ = fs::remove_dir_all(&tmp_root);
    }
}
