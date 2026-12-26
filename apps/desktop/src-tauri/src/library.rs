//! Yerel müzik kütüphanesi: klasör yönetimi, tarama, etiket/kapak okuma, dosya silme.
//! Dosyalar webview'a yalnızca kullanıcının seçtiği klasörler için açılır (asset protokolü kapsamı çalışma anında genişletilir).

use std::collections::hash_map::DefaultHasher;
use std::collections::BTreeMap;
use std::fs;
use std::hash::{Hash, Hasher};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::UNIX_EPOCH;

use base64::Engine as _;
use lofty::file::{AudioFile, TaggedFileExt};
use lofty::picture::{Picture, PictureType};
use lofty::tag::Accessor;
use serde::Serialize;
use tauri::{AppHandle, Manager};
use tauri_plugin_dialog::DialogExt;

const EXTS: &[&str] = &["mp3", "flac", "m4a", "aac", "ogg", "opus", "wav", "wma"];
const MIN_MS: u64 = 30_000; // Android sürümüyle aynı: 30 sn'den kısa kayıtlar müzik sayılmaz
const MAX_DEPTH: usize = 14;

// ---------- klasör listesi ----------

fn folders_file(app: &AppHandle) -> PathBuf {
    let dir = app
        .path()
        .app_data_dir()
        .unwrap_or_else(|_| std::env::temp_dir());
    let _ = fs::create_dir_all(&dir);
    dir.join("folders.json")
}

fn saved_folders(app: &AppHandle) -> Vec<String> {
    fs::read_to_string(folders_file(app))
        .ok()
        .and_then(|s| serde_json::from_str::<Vec<String>>(&s).ok())
        .unwrap_or_default()
}

fn save_folders(app: &AppHandle, list: &[String]) {
    if let Ok(s) = serde_json::to_string_pretty(list) {
        let _ = fs::write(folders_file(app), s);
    }
}

fn phoneix_save_dir_file(app: &AppHandle) -> PathBuf {
    folders_file(app).with_file_name("phoneix_savedir.txt")
}

/// Telefondan Phoneix ile gelen müziklerin düştüğü klasör (`<Phoneix alma klasörü>/Viola`); henüz yoksa None.
fn phoneix_received_dir(app: &AppHandle) -> Option<String> {
    let base = fs::read_to_string(phoneix_save_dir_file(app)).ok()?;
    let base = base.trim();
    if base.is_empty() {
        return None;
    }
    let dir = PathBuf::from(base).join("Viola");
    dir.is_dir().then(|| dir.to_string_lossy().to_string())
}

/// Phoneix'in alma klasörünü (köprü durumundaki `saveDir`) önbelleğe alır; Phoneix kapalıysa eskisi kalır.
fn refresh_phoneix_save_dir(app: &AppHandle) {
    let Ok(client) = crate::phoneix_bridge::read_client() else {
        return;
    };
    let Ok(status) = client.bridge_status() else {
        return;
    };
    if let Some(dir) = status.get("saveDir").and_then(|v| v.as_str()) {
        let _ = fs::write(phoneix_save_dir_file(app), dir);
    }
}

/// İndirilen müziklerin klasörü (`<Müzik klasörü>/Viola/İndirilenler`).
pub fn downloads_root(app: &AppHandle) -> Option<PathBuf> {
    app.path()
        .audio_dir()
        .ok()
        .map(|p| p.join("Viola").join("İndirilenler"))
}

fn viola_downloads_dir(app: &AppHandle) -> Option<String> {
    let dir = downloads_root(app)?;
    dir.is_dir().then(|| dir.to_string_lossy().to_string())
}

/// Etkin klasörler: kullanıcının eklediği (hiç yoksa işletim sisteminin Müzik klasörü),
/// telefondan gelenlerin klasörü ve Viola indirme klasörü (varsa).
fn effective_folders(app: &AppHandle) -> (Vec<String>, bool) {
    let saved = saved_folders(app);
    let (mut list, is_default) = if !saved.is_empty() {
        (saved, false)
    } else {
        let def = app
            .path()
            .audio_dir()
            .ok()
            .map(|p| p.to_string_lossy().to_string());
        (def.into_iter().collect::<Vec<_>>(), true)
    };
    if let Some(received) = phoneix_received_dir(app) {
        if !list.iter().any(|f| PathBuf::from(f) == PathBuf::from(&received)) {
            list.push(received);
        }
    }
    if let Some(downloads) = viola_downloads_dir(app) {
        if !list
            .iter()
            .any(|f| PathBuf::from(f) == PathBuf::from(&downloads))
        {
            list.push(downloads);
        }
    }
    (list, is_default)
}

pub fn allow(app: &AppHandle, dir: &str) {
    let _ = app.asset_protocol_scope().allow_directory(dir, true);
}

pub fn allow_saved_folders(app: &AppHandle) {
    for d in effective_folders(app).0 {
        allow(app, &d);
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Folders {
    folders: Vec<String>,
    is_default: bool,
}

#[tauri::command]
pub fn get_folders(app: AppHandle) -> Folders {
    let (folders, is_default) = effective_folders(&app);
    Folders {
        folders,
        is_default,
    }
}

/// Klasör seçme penceresini açar; seçilen klasörü kaydedip döndürür (iptalde null).
#[tauri::command]
pub async fn add_folder(app: AppHandle) -> Option<String> {
    let a = app.clone();
    let picked =
        tauri::async_runtime::spawn_blocking(move || a.dialog().file().blocking_pick_folder())
            .await
            .ok()??;
    let path = picked.into_path().ok()?.to_string_lossy().to_string();
    let mut list = saved_folders(&app);
    if !list.contains(&path) {
        list.push(path.clone());
        save_folders(&app, &list);
    }
    allow(&app, &path);
    Some(path)
}

#[tauri::command]
pub fn remove_folder(app: AppHandle, path: String) {
    let mut list = saved_folders(&app);
    list.retain(|p| p != &path);
    save_folders(&app, &list);
}

// ---------- tarama ----------

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TrackDto {
    id: String,
    title: String,
    artist: String,
    album: String,
    duration_ms: u64,
    /// Dosyanın mutlak yolu (arayüz bunu asset adresine çevirir).
    file: String,
    /// Kök klasör adından başlayan göreli klasör yolu, sonunda "/" (örn. "Müzik/Albüm/").
    path: String,
    /// Dosya zamanı (sn): eklenme sırası.
    added: u64,
}

fn walk(dir: &Path, depth: usize, out: &mut Vec<PathBuf>) {
    if depth > MAX_DEPTH {
        return;
    }
    let Ok(rd) = fs::read_dir(dir) else { return };
    for e in rd.flatten() {
        let p = e.path();
        let Ok(ft) = e.file_type() else { continue };
        if ft.is_symlink() {
            continue; // döngü ve kapsam dışına çıkışı önler
        }
        if ft.is_dir() {
            walk(&p, depth + 1, out);
        } else if p
            .extension()
            .and_then(|x| x.to_str())
            .map(|x| EXTS.contains(&x.to_lowercase().as_str()))
            .unwrap_or(false)
        {
            out.push(p);
        }
    }
}

fn id_of(p: &Path) -> String {
    let mut h = DefaultHasher::new();
    p.hash(&mut h);
    format!("{:x}", h.finish())
}

/// Son taramadaki şarkılar: kimlik → dosya. Akış sunucusu dosyayı yalnız buradan, kimlikle bulur.
static INDEX: Mutex<BTreeMap<String, PathBuf>> = Mutex::new(BTreeMap::new());

/// Kimliği verilen kütüphane şarkısının gerçek yolu; klasörü artık kütüphanede değilse ya da dosya yoksa None.
pub fn track_file(app: &AppHandle, id: &str) -> Option<PathBuf> {
    let file = INDEX.lock().ok()?.get(id).cloned()?;
    let roots: Vec<PathBuf> = effective_folders(app).0.iter().map(PathBuf::from).collect();
    contained(&file, &roots)
}

fn read_track(root: &Path, file: &Path) -> Option<TrackDto> {
    let tagged = lofty::read_from_path(file).ok()?;
    let ms = tagged.properties().duration().as_millis() as u64;
    if ms < MIN_MS {
        return None;
    }
    let tag = tagged.primary_tag().or_else(|| tagged.first_tag());
    let stem = file
        .file_stem()
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or_default();
    let tag_title = tag
        .and_then(|t| t.title().map(|s| s.to_string()))
        .filter(|s| !s.trim().is_empty());
    let tag_artist = tag
        .and_then(|t| t.artist().map(|s| s.to_string()))
        .filter(|s| !s.trim().is_empty());
    let album = tag
        .and_then(|t| t.album().map(|s| s.to_string()))
        .unwrap_or_default();
    // Etiket yoksa "Sanatçı - Başlık" dosya adından çıkarılır.
    let (title, artist) = match (tag_title, tag_artist) {
        (Some(t), Some(a)) => (t, a),
        (t, a) => {
            let (fa, ft) = match stem.split_once(" - ") {
                Some((a, t)) => (Some(a.trim().to_string()), t.trim().to_string()),
                None => (None, stem.clone()),
            };
            (
                t.unwrap_or(ft),
                a.or(fa).unwrap_or_else(|| "Bilinmeyen sanatçı".to_string()),
            )
        }
    };
    let added = fs::metadata(file)
        .ok()
        .and_then(|m| m.created().or_else(|_| m.modified()).ok())
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_secs())
        .unwrap_or(0);
    let rel = file
        .parent()
        .and_then(|p| p.strip_prefix(root).ok())
        .map(|p| p.to_string_lossy().replace('\\', "/"))
        .unwrap_or_default();
    let root_name = root
        .file_name()
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or_default();
    let path = if rel.is_empty() {
        format!("{root_name}/")
    } else {
        format!("{root_name}/{rel}/")
    };
    Some(TrackDto {
        id: id_of(file),
        title,
        artist,
        album,
        duration_ms: ms,
        file: file.to_string_lossy().to_string(),
        path,
        added,
    })
}

#[tauri::command]
pub async fn scan_music(app: AppHandle) -> Vec<TrackDto> {
    let a = app.clone();
    let _ = tauri::async_runtime::spawn_blocking(move || refresh_phoneix_save_dir(&a)).await;
    let (folders, _) = effective_folders(&app);
    for f in &folders {
        allow(&app, f);
    }
    tauri::async_runtime::spawn_blocking(move || {
        let mut seen = std::collections::HashSet::new();
        let mut tracks = Vec::new();
        for root in folders {
            let root = PathBuf::from(root);
            let mut files = Vec::new();
            walk(&root, 0, &mut files);
            for f in files {
                if !seen.insert(f.clone()) {
                    continue; // iç içe eklenmiş klasörlerde aynı dosya iki kez gelmesin
                }
                if let Some(t) = read_track(&root, &f) {
                    tracks.push(t);
                }
            }
        }
        tracks.sort_by_key(|t| t.title.to_lowercase());
        if let Ok(mut index) = INDEX.lock() {
            *index = tracks
                .iter()
                .map(|t| (t.id.clone(), PathBuf::from(&t.file)))
                .collect();
        }
        tracks
    })
    .await
    .unwrap_or_default()
}

// ---------- kapak ----------

#[derive(Serialize)]
pub struct Cover {
    cover: String,
    color: String,
}

fn embedded_picture(file: &Path) -> Option<Vec<u8>> {
    let tagged = lofty::read_from_path(file).ok()?;
    let tag = tagged.primary_tag().or_else(|| tagged.first_tag())?;
    let pics: &[Picture] = tag.pictures();
    let pic = pics
        .iter()
        .find(|p| p.pic_type() == PictureType::CoverFront)
        .or_else(|| pics.first())?;
    Some(pic.data().to_vec())
}

fn folder_picture(file: &Path) -> Option<Vec<u8>> {
    let dir = file.parent()?;
    for name in ["cover", "folder", "front", "album", "albumart"] {
        for ext in ["jpg", "jpeg", "png"] {
            if let Ok(b) = fs::read(dir.join(format!("{name}.{ext}"))) {
                return Some(b);
            }
        }
    }
    None
}

/// Android `dominant()` ile aynı mantık: doygun ve orta parlak pikselleri öne çıkaran ağırlıklı ortalama.
fn dominant(img: &image::RgbImage) -> String {
    let small = image::imageops::resize(img, 32, 32, image::imageops::FilterType::Triangle);
    let (mut r, mut g, mut b, mut ws) = (0f64, 0f64, 0f64, 0f64);
    for px in small.pixels() {
        let (rf, gf, bf) = (
            px[0] as f64 / 255.0,
            px[1] as f64 / 255.0,
            px[2] as f64 / 255.0,
        );
        let mx = rf.max(gf).max(bf);
        let mn = rf.min(gf).min(bf);
        let s = if mx == 0.0 { 0.0 } else { (mx - mn) / mx };
        let w = 0.05 + s * mx * if mx > 0.15 { 1.0 } else { 0.2 };
        r += px[0] as f64 * w;
        g += px[1] as f64 * w;
        b += px[2] as f64 * w;
        ws += w;
    }
    let (rf, gf, bf) = (r / ws / 255.0, g / ws / 255.0, b / ws / 255.0);
    let mx = rf.max(gf).max(bf);
    let mn = rf.min(gf).min(bf);
    let d = mx - mn;
    let mut h = if d == 0.0 {
        0.0
    } else if mx == rf {
        ((gf - bf) / d).rem_euclid(6.0)
    } else if mx == gf {
        (bf - rf) / d + 2.0
    } else {
        (rf - gf) / d + 4.0
    } * 60.0;
    if h < 0.0 {
        h += 360.0;
    }
    let mut s = if mx == 0.0 { 0.0 } else { d / mx };
    let mut v = mx;
    s = s.max((s + 0.12).min(0.55));
    v = v.clamp(0.38, 0.72);
    let c = v * s;
    let x = c * (1.0 - ((h / 60.0) % 2.0 - 1.0).abs());
    let m = v - c;
    let (rr, gg, bb) = match (h / 60.0) as u32 {
        0 => (c, x, 0.0),
        1 => (x, c, 0.0),
        2 => (0.0, c, x),
        3 => (0.0, x, c),
        4 => (x, 0.0, c),
        _ => (c, 0.0, x),
    };
    let hex = |n: f64| ((n + m) * 255.0).round().clamp(0.0, 255.0) as u8;
    format!("#{:02x}{:02x}{:02x}", hex(rr), hex(gg), hex(bb))
}

/// Şarkının kapağı (en uzun kenarı `size`) ve baskın rengi; kapak yoksa None.
pub fn cover_jpeg(file: &Path, size: u32) -> Option<(Vec<u8>, String)> {
    let bytes = embedded_picture(file).or_else(|| folder_picture(file))?;
    let img = image::load_from_memory(&bytes).ok()?.to_rgb8();
    let color = dominant(&img);
    let (w, h) = img.dimensions();
    let k = (size as f32 / w.max(h) as f32).min(1.0);
    let img = if k < 1.0 {
        image::imageops::resize(
            &img,
            ((w as f32 * k).round() as u32).max(1),
            ((h as f32 * k).round() as u32).max(1),
            image::imageops::FilterType::Triangle,
        )
    } else {
        img
    };
    let mut buf = Vec::new();
    let enc = image::codecs::jpeg::JpegEncoder::new_with_quality(&mut buf, 86);
    img.write_with_encoder(enc).ok()?;
    Some((buf, color))
}

#[tauri::command]
pub async fn get_cover(app: AppHandle, path: String, size: Option<u32>) -> Option<Cover> {
    if !inside_folders(&app, Path::new(&path)) {
        return None;
    }
    let size = size.unwrap_or(600).clamp(32, 1200);
    tauri::async_runtime::spawn_blocking(move || {
        let file = PathBuf::from(&path);
        let (buf, color) = cover_jpeg(&file, size)?;
        let b64 = base64::engine::general_purpose::STANDARD.encode(&buf);
        Some(Cover {
            cover: format!("data:image/jpeg;base64,{b64}"),
            color,
        })
    })
    .await
    .ok()?
}

// ---------- silme ----------

fn inside_folders(app: &AppHandle, file: &Path) -> bool {
    let roots: Vec<PathBuf> = effective_folders(app).0.iter().map(PathBuf::from).collect();
    contained(file, &roots).is_some()
}

/// Dosyanın bağlantıları ve `..` parçaları çözülmüş yolu; klasörlerden birinin içinde değilse None.
pub fn contained(file: &Path, roots: &[PathBuf]) -> Option<PathBuf> {
    let canon = file.canonicalize().ok()?;
    roots
        .iter()
        .filter_map(|f| f.canonicalize().ok())
        .any(|root| canon.starts_with(root))
        .then_some(canon)
}

/// Yalnızca kütüphane klasörlerinin içindeki dosyalar silinir; silinen sayıyı döndürür.
#[tauri::command]
pub fn delete_files(app: AppHandle, paths: Vec<String>) -> usize {
    let mut n = 0;
    for p in paths {
        let path = PathBuf::from(&p);
        if inside_folders(&app, &path) && fs::remove_file(&path).is_ok() {
            n += 1;
        }
    }
    n
}
