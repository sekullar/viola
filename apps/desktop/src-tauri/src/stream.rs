//! Bilgisayardan telefona akış (PRESENCE_SPEC.md bölüm 9): telefonda olmayan şarkıları yerel ağdan, salt okunur sunar.
//!
//! - Sunucu ilk akış isteğinde açılır; telefon yerel ağdan ayrılınca ya da geçerli jeton kalmayınca kapanır.
//! - Her şarkı 30 dakikalık, 256 bitlik rastgele bir jetonla istenir. Jeton dosya yoluna değil şarkı kimliğine bağlıdır;
//!   yol her istekte kütüphaneden bulunur ve kütüphane klasörlerinin içinde olduğu yeniden doğrulanır.
//! - Yanıtlar dosya yolu ya da adı içermez; geçersiz her istek aynı boş yanıtı alır.
use crate::{library, phoneix_bridge};
use rand::{rngs::OsRng, RngCore};
use serde::Serialize;
use serde_json::Value;
use std::{
    collections::HashMap,
    fs::File,
    io::{Read, Seek, SeekFrom},
    net::{IpAddr, Ipv4Addr, UdpSocket},
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, AtomicUsize, Ordering},
        Arc, Mutex,
    },
    thread,
    time::{Duration, Instant},
};
use tauri::{AppHandle, State};
use tiny_http::{Header, Method, Request, Response, Server, StatusCode};

const TOKEN_TTL: Duration = Duration::from_secs(30 * 60);
const FIRST_PORT: u16 = 47921;
const MAX_ACTIVE: usize = 12;
const MAX_TOKENS: usize = 2000;
const MAX_IDS: usize = 20;
const COVER_PX: u32 = 480;
const LINK_CHECK: Duration = Duration::from_secs(15);
/// Telefonun kısa kopmaları sunucuyu kapatmasın: art arda bu kadar başarısız yoklamadan sonra kapanır.
const LINK_MISSES: u32 = 4;
const TRACK_PATH: &str = "/viola/stream/";
const COVER_PATH: &str = "/viola/cover/";

// ---------------------------------------------------------------- saf kurallar

/// Akış yalnız telefon yerel ağdan (`lan`) ve ölçüsüz bağlantıyla bağlıyken açıktır; bilinmeyen durum "hayır" sayılır.
fn link_allows(status: &Value) -> bool {
    let online = status.pointer("/phone/online").and_then(Value::as_bool) == Some(true);
    let link = &status["link"];
    online && link["via"].as_str() == Some("lan") && link["metered"].as_bool() == Some(false)
}

fn is_tailscale(ip: Ipv4Addr) -> bool {
    ip.octets()[0] == 100 && (64..=127).contains(&ip.octets()[1])
}

/// Yalnız özel ağ (RFC1918) ve Tailscale (100.64.0.0/10) adresleri.
fn peer_allowed(ip: IpAddr) -> bool {
    let v4 = match ip {
        IpAddr::V4(v4) => v4,
        IpAddr::V6(v6) => match v6.to_ipv4_mapped() {
            Some(v4) => v4,
            None => return false,
        },
    };
    v4.is_private() || is_tailscale(v4)
}

fn content_type(path: &Path) -> Option<&'static str> {
    Some(
        match path.extension()?.to_str()?.to_lowercase().as_str() {
            "mp3" => "audio/mpeg",
            "flac" => "audio/flac",
            "m4a" => "audio/mp4",
            "aac" => "audio/aac",
            "ogg" | "opus" => "audio/ogg",
            "wav" => "audio/wav",
            _ => return None, // wma: telefonun oynatıcısı açamaz
        },
    )
}

#[derive(Debug, PartialEq)]
enum Range {
    Full,
    /// İlk ve son bayt (ikisi de dahil).
    Part(u64, u64),
    Unsatisfiable,
}

/// Tek aralık desteklenir. Biçimi bozuk ya da çok aralıklı başlık, RFC 9110'daki gibi yok sayılır (tüm dosya).
fn parse_range(header: Option<&str>, len: u64) -> Range {
    let Some((from, to)) = header
        .and_then(|h| h.trim().strip_prefix("bytes="))
        .filter(|s| !s.contains(','))
        .and_then(|s| s.split_once('-'))
    else {
        return Range::Full;
    };
    let digits = |s: &str| s.bytes().all(|b| b.is_ascii_digit());
    let (from, to) = (from.trim(), to.trim());
    if !digits(from) || !digits(to) || (from.is_empty() && to.is_empty()) {
        return Range::Full;
    }
    // Yalnız rakam olduğu bilinir; taşan sayı "çok büyük" demektir.
    let num = |s: &str| s.parse::<u64>().unwrap_or(u64::MAX);
    if from.is_empty() {
        let n = num(to).min(len);
        return if n == 0 {
            Range::Unsatisfiable
        } else {
            Range::Part(len - n, len - 1)
        };
    }
    let start = num(from);
    let end = if to.is_empty() { u64::MAX } else { num(to) };
    if end < start {
        return Range::Full;
    }
    if start >= len {
        return Range::Unsatisfiable;
    }
    Range::Part(start, end.min(len - 1))
}

// ---------------------------------------------------------------- jetonlar

#[derive(Default)]
struct Tokens(HashMap<String, (String, Instant)>);

impl Tokens {
    fn issue(&mut self, id: &str, now: Instant) -> Option<String> {
        self.purge(now);
        if self.0.len() >= MAX_TOKENS {
            return None;
        }
        let mut raw = [0u8; 32];
        OsRng.fill_bytes(&mut raw);
        let token: String = raw.iter().map(|b| format!("{b:02x}")).collect();
        self.0.insert(token.clone(), (id.to_owned(), now + TOKEN_TTL));
        Some(token)
    }
    fn track(&self, token: &str, now: Instant) -> Option<String> {
        self.0
            .get(token)
            .filter(|(_, until)| now < *until)
            .map(|(id, _)| id.clone())
    }
    fn purge(&mut self, now: Instant) {
        self.0.retain(|_, (_, until)| now < *until);
    }
}

/// İstek adresinden (kapak mı, jeton). Jeton dışında hiçbir şey kabul edilmez; adresten dosya yoluna giden bir yol yoktur.
fn parse_url(url: &str) -> Option<(bool, &str)> {
    let (cover, token) = match url.strip_prefix(TRACK_PATH) {
        Some(t) => (false, t),
        None => (true, url.strip_prefix(COVER_PATH)?),
    };
    (token.len() == 64 && token.bytes().all(|b| b.is_ascii_hexdigit())).then_some((cover, token))
}

// ---------------------------------------------------------------- sunucu

/// Şarkı kimliği → kütüphane klasörlerinde olduğu doğrulanmış dosya.
type Resolver = dyn Fn(&str) -> Option<PathBuf> + Send + Sync;

struct Shared {
    tokens: Mutex<Tokens>,
    resolve: Box<Resolver>,
    allow: fn(IpAddr) -> bool,
    active: AtomicUsize,
}

struct Running {
    port: u16,
    stop: Arc<AtomicBool>,
    server: Arc<Server>,
    shared: Arc<Shared>,
}

impl Running {
    fn start(resolve: Box<Resolver>, allow: fn(IpAddr) -> bool) -> Option<Self> {
        let server = (0..20)
            .find_map(|i| Server::http(("0.0.0.0", FIRST_PORT + i)).ok())
            .or_else(|| Server::http(("0.0.0.0", 0)).ok())?;
        let port = server.server_addr().to_ip()?.port();
        let running = Self {
            port,
            stop: Arc::new(AtomicBool::new(false)),
            server: Arc::new(server),
            shared: Arc::new(Shared {
                tokens: Mutex::new(Tokens::default()),
                resolve,
                allow,
                active: AtomicUsize::new(0),
            }),
        };
        let (server, stop, shared) = (
            running.server.clone(),
            running.stop.clone(),
            running.shared.clone(),
        );
        thread::Builder::new()
            .name("viola-stream".into())
            .spawn(move || {
                while !stop.load(Ordering::Relaxed) {
                    if let Ok(Some(request)) = server.recv_timeout(Duration::from_secs(1)) {
                        dispatch(&shared, request);
                    }
                }
            })
            .ok()?;
        Some(running)
    }
    fn stopped(&self) -> bool {
        self.stop.load(Ordering::Relaxed)
    }
    fn stop(&self) {
        self.stop.store(true, Ordering::Relaxed);
        if let Ok(mut t) = self.shared.tokens.lock() {
            t.0.clear();
        }
        self.server.unblock();
    }
}

/// Telefon duraklatınca yanıt yarıda bekler; bu yüzden her istek kendi iş parçacığında, sınırlı sayıda.
fn dispatch(shared: &Arc<Shared>, request: Request) {
    if shared.active.fetch_add(1, Ordering::SeqCst) >= MAX_ACTIVE {
        shared.active.fetch_sub(1, Ordering::SeqCst);
        return empty(request, 503);
    }
    struct Slot(Arc<Shared>);
    impl Drop for Slot {
        fn drop(&mut self) {
            self.0.active.fetch_sub(1, Ordering::SeqCst);
        }
    }
    let slot = Slot(shared.clone());
    let _ = thread::Builder::new()
        .name("viola-stream-req".into())
        .spawn(move || handle(&slot.0, request));
}

fn header(name: &str, value: &str) -> Header {
    Header::from_bytes(name.as_bytes(), value.as_bytes()).expect("sabit başlık")
}

fn empty(request: Request, status: u16) {
    let _ = request.respond(Response::empty(StatusCode(status)));
}

fn handle(shared: &Shared, request: Request) {
    if !request.remote_addr().is_some_and(|a| (shared.allow)(a.ip())) {
        return empty(request, 403);
    }
    if !matches!(request.method(), Method::Get | Method::Head) {
        return empty(request, 405);
    }
    let Some((cover, token)) = parse_url(request.url()) else {
        return empty(request, 403);
    };
    let id = shared
        .tokens
        .lock()
        .ok()
        .and_then(|t| t.track(token, Instant::now()));
    let Some(id) = id else {
        return empty(request, 403); // süresi dolmuş ya da hiç verilmemiş: telefon yenisini ister
    };
    let Some(path) = (shared.resolve)(&id) else {
        return empty(request, 404);
    };
    if cover {
        return match library::cover_jpeg(&path, COVER_PX) {
            Some((jpeg, _)) => {
                let _ = request.respond(
                    Response::from_data(jpeg)
                        .with_header(header("Content-Type", "image/jpeg"))
                        .with_chunked_threshold(usize::MAX),
                );
            }
            None => empty(request, 404),
        };
    }
    let opened = content_type(&path).and_then(|mime| {
        let file = File::open(&path).ok()?;
        let len = file.metadata().ok()?.len();
        Some((mime, file, len))
    });
    let Some((mime, mut file, len)) = opened else {
        return empty(request, 404);
    };
    let range = request
        .headers()
        .iter()
        .find(|h| h.field.equiv("Range"))
        .map(|h| h.value.as_str().to_owned());
    let mut headers = vec![header("Accept-Ranges", "bytes"), header("Content-Type", mime)];
    let (status, start, count) = match parse_range(range.as_deref(), len) {
        Range::Full => (200, 0, len),
        Range::Part(a, b) => {
            headers.push(header("Content-Range", &format!("bytes {a}-{b}/{len}")));
            (206, a, b - a + 1)
        }
        Range::Unsatisfiable => {
            let _ = request.respond(
                Response::empty(StatusCode(416))
                    .with_header(header("Content-Range", &format!("bytes */{len}"))),
            );
            return;
        }
    };
    if file.seek(SeekFrom::Start(start)).is_err() {
        return empty(request, 404);
    }
    let _ = request.respond(
        Response::new(
            StatusCode(status),
            headers,
            file.take(count),
            Some(count as usize),
            None,
        )
        .with_chunked_threshold(usize::MAX), // boyut bellidir: Content-Length yollanır
    );
}

// ---------------------------------------------------------------- hizmet

pub struct StreamService(Arc<Mutex<Option<Running>>>);

#[derive(Serialize)]
pub struct StreamTickets {
    /// `http://<adres>:<port>`; ilki en olası olan (telefon bağlanamazsa sıradakini dener).
    bases: Vec<String>,
    /// Şarkı kimliği → jeton. Dosyası bulunmayan ya da telefonda açılamayan türdeki şarkılar yer almaz.
    tokens: HashMap<String, String>,
}

fn phone_on_lan() -> bool {
    phoneix_bridge::read_client()
        .and_then(|c| c.bridge_status())
        .is_ok_and(|s| link_allows(&s))
}

/// Bu bilgisayarın yerel ağ adresleri; varsayılan yolun adresi başta. Tailscale adresi verilmez: uzaktan akış kapalı.
fn lan_hosts() -> Vec<String> {
    let mut hosts: Vec<Ipv4Addr> = crate::sync::hosts()
        .iter()
        .filter_map(|h| h.parse().ok())
        .filter(|ip| !is_tailscale(*ip))
        .collect();
    // UDP connect paket yollamaz, yalnız işletim sisteminin seçeceği çıkış adresini söyler.
    let main = UdpSocket::bind("0.0.0.0:0").ok().and_then(|s| {
        s.connect("192.0.2.1:9").ok()?;
        s.local_addr().ok()
    });
    if let Some(IpAddr::V4(ip)) = main.map(|a| a.ip()) {
        if let Some(at) = hosts.iter().position(|h| *h == ip) {
            let first = hosts.remove(at);
            hosts.insert(0, first);
        }
    }
    hosts.iter().take(4).map(Ipv4Addr::to_string).collect()
}

impl StreamService {
    pub fn new() -> Self {
        Self(Arc::new(Mutex::new(None)))
    }

    fn open(&self, app: AppHandle, ids: Vec<String>) -> Result<StreamTickets, &'static str> {
        if !phone_on_lan() {
            return Err("streamlan");
        }
        let hosts = lan_hosts();
        if hosts.is_empty() {
            return Err("streamlan");
        }
        let mut slot = self.0.lock().map_err(|_| "failed")?;
        if slot.as_ref().is_none_or(Running::stopped) {
            let handle = app.clone();
            let running = Running::start(
                Box::new(move |id| library::track_file(&handle, id)),
                peer_allowed,
            )
            .ok_or("failed")?;
            *slot = Some(running);
            self.supervise();
        }
        let running = slot.as_ref().ok_or("failed")?;
        let mut issued = running.shared.tokens.lock().map_err(|_| "failed")?;
        let mut tokens = HashMap::new();
        for id in ids.into_iter().take(MAX_IDS) {
            let playable = library::track_file(&app, &id).is_some_and(|p| content_type(&p).is_some());
            if let Some(token) = playable.then(|| issued.issue(&id, Instant::now())).flatten() {
                tokens.insert(id, token);
            }
        }
        Ok(StreamTickets {
            bases: hosts
                .iter()
                .map(|h| format!("http://{h}:{}", running.port))
                .collect(),
            tokens,
        })
    }

    /// Telefon yerel ağdan ayrılınca ya da kullanılabilir jeton kalmayınca sunucuyu kapatır.
    fn supervise(&self) {
        let slot = self.0.clone();
        let _ = thread::Builder::new()
            .name("viola-stream-watch".into())
            .spawn(move || {
                let mut misses = 0;
                loop {
                    thread::sleep(LINK_CHECK);
                    misses = if phone_on_lan() { 0 } else { misses + 1 };
                    let Ok(mut guard) = slot.lock() else { return };
                    let Some(running) = guard.as_ref() else { return };
                    let unused = running
                        .shared
                        .tokens
                        .lock()
                        .map(|mut t| {
                            t.purge(Instant::now());
                            t.0.is_empty()
                        })
                        .unwrap_or(true)
                        && running.shared.active.load(Ordering::SeqCst) == 0;
                    if unused || misses >= LINK_MISSES {
                        running.stop();
                        *guard = None;
                        return;
                    }
                }
            });
    }

    pub fn stop(&self) {
        if let Some(running) = self.0.lock().ok().and_then(|mut s| s.take()) {
            running.stop();
        }
    }
}

/// Verilen şarkılar için jeton üretir; sunucu kapalıysa açar. Hata: "streamlan" (telefon aynı ağda değil) ya da "failed".
#[tauri::command]
pub async fn stream_open(
    app: AppHandle,
    service: State<'_, StreamService>,
    ids: Vec<String>,
) -> Result<StreamTickets, String> {
    let service = StreamService(service.0.clone());
    tauri::async_runtime::spawn_blocking(move || service.open(app, ids))
        .await
        .map_err(|_| "failed".to_string())?
        .map_err(str::to_owned)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::{fs, io::Write, net::TcpStream};

    #[test]
    fn range_header() {
        let r = |h: &str| parse_range(Some(h), 1000);
        assert_eq!(parse_range(None, 1000), Range::Full);
        assert_eq!(r("bytes=0-"), Range::Part(0, 999));
        assert_eq!(r("bytes=100-199"), Range::Part(100, 199));
        assert_eq!(r("bytes=900-5000"), Range::Part(900, 999));
        assert_eq!(r("bytes=-200"), Range::Part(800, 999));
        assert_eq!(r("bytes=-5000"), Range::Part(0, 999));
        assert_eq!(r("bytes=999-999"), Range::Part(999, 999));
        for bad in ["bytes=1000-", "bytes=-0", "bytes=99999999999999999999-"] {
            assert_eq!(r(bad), Range::Unsatisfiable, "{bad}");
        }
        for ignored in ["bytes=", "bytes=-", "bytes=9-5", "bytes=0-1,5-6", "bytes=a-b", "bytes=+1-5", "items=0-5"] {
            assert_eq!(r(ignored), Range::Full, "{ignored}");
        }
        assert_eq!(parse_range(Some("bytes=0-"), 0), Range::Unsatisfiable);
    }

    #[test]
    fn tokens_expire_and_are_bound_to_one_track() {
        let mut t = Tokens::default();
        let now = Instant::now();
        let a = t.issue("a", now).unwrap();
        let b = t.issue("b", now).unwrap();
        assert!(a.len() == 64 && a != b);
        assert_eq!(t.track(&a, now).as_deref(), Some("a"));
        assert_eq!(t.track(&b, now).as_deref(), Some("b"));
        assert_eq!(t.track(&"0".repeat(64), now), None);
        assert!(t.track(&a, now + TOKEN_TTL - Duration::from_secs(1)).is_some());
        assert_eq!(t.track(&a, now + TOKEN_TTL), None);
        t.issue("c", now + TOKEN_TTL).unwrap();
        assert_eq!(t.0.len(), 1, "süresi dolanlar silinir");
    }

    #[test]
    fn only_private_and_tailscale_peers() {
        for ok in ["10.0.0.5", "172.16.0.1", "172.31.255.255", "192.168.1.20", "100.64.0.1", "100.127.1.1", "::ffff:192.168.1.2"] {
            assert!(peer_allowed(ok.parse().unwrap()), "{ok}");
        }
        for bad in ["8.8.8.8", "172.32.0.1", "172.15.0.1", "100.128.0.1", "100.63.0.1", "192.169.0.1", "169.254.1.1", "127.0.0.1", "::1", "2001:db8::1", "::ffff:8.8.8.8"] {
            assert!(!peer_allowed(bad.parse().unwrap()), "{bad}");
        }
    }

    #[test]
    fn link_policy_is_lan_and_unmetered_only() {
        let s = |online: bool, link: Value| json!({"phone":{"online":online},"link":link});
        assert!(link_allows(&s(true, json!({"via":"lan","metered":false}))));
        assert!(!link_allows(&s(true, json!({"via":"lan","metered":true}))));
        assert!(!link_allows(&s(true, json!({"via":"tailscale","metered":false}))));
        assert!(!link_allows(&s(false, json!({"via":"lan","metered":false}))));
        assert!(!link_allows(&s(true, json!({"via":"lan"}))));
        assert!(!link_allows(&json!({"phone":{"online":true}})), "eski Phoneix bağlantı türünü bildirmez");
    }

    #[test]
    fn urls_carry_nothing_but_a_token() {
        let t = "ab".repeat(32);
        assert_eq!(parse_url(&format!("/viola/stream/{t}")), Some((false, t.as_str())));
        assert_eq!(parse_url(&format!("/viola/cover/{t}")), Some((true, t.as_str())));
        for bad in ["/", "/viola/stream/", "/viola/stream/../../Windows/win.ini", "/viola/stream/%2e%2e%2fa.mp3", "/viola/stream/C:/a.mp3"] {
            assert_eq!(parse_url(bad), None, "{bad}");
        }
        assert_eq!(parse_url(&format!("/viola/stream/{t}/../x")), None);
        assert_eq!(parse_url(&format!("/viola/stream/{t}?p=../x")), None);
    }

    /// Ham HTTP isteği; (başlıklar, gövde).
    fn get(port: u16, method: &str, path: &str, extra: &str) -> (String, Vec<u8>) {
        let mut s = TcpStream::connect(("127.0.0.1", port)).unwrap();
        write!(s, "{method} {path} HTTP/1.1\r\nHost: x\r\nConnection: close\r\n{extra}\r\n").unwrap();
        let mut raw = Vec::new();
        s.read_to_end(&mut raw).unwrap();
        let at = raw.windows(4).position(|w| w == b"\r\n\r\n").unwrap();
        (String::from_utf8_lossy(&raw[..at]).into_owned(), raw[at + 4..].to_vec())
    }

    fn temp_library(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("viola-stream-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(dir.join("lib")).unwrap();
        dir
    }

    #[test]
    fn serves_only_library_files_with_ranges() {
        let dir = temp_library("serve");
        let body: Vec<u8> = (0..100_000u32).map(|i| (i % 251) as u8).collect();
        fs::write(dir.join("lib/gizli ad.mp3"), &body).unwrap();
        fs::write(dir.join("disarida.mp3"), b"no").unwrap();
        fs::write(dir.join("lib/not.txt"), b"no").unwrap();
        let root = dir.clone();
        let running = Running::start(
            Box::new(move |id| library::contained(&root.join("lib").join(id), &[root.join("lib")])),
            |_| true,
        )
        .unwrap();
        let issue = |id: &str| running.shared.tokens.lock().unwrap().issue(id, Instant::now()).unwrap();
        let url = format!("{TRACK_PATH}{}", issue("gizli ad.mp3"));

        let (head, data) = get(running.port, "GET", &url, "");
        assert!(head.starts_with("HTTP/1.1 200") && head.contains("audio/mpeg") && head.contains("Content-Length: 100000"), "{head}");
        assert!(!head.contains("gizli"), "dosya adı sızmaz");
        assert_eq!(data, body);
        let (head, data) = get(running.port, "GET", &url, "Range: bytes=70000-70009\r\n");
        assert!(head.starts_with("HTTP/1.1 206") && head.contains("Content-Range: bytes 70000-70009/100000"), "{head}");
        assert_eq!(data, body[70000..70010]);
        assert!(get(running.port, "GET", &url, "Range: bytes=100000-\r\n").0.contains("416"));
        assert!(get(running.port, "HEAD", &url, "").1.is_empty());
        assert!(get(running.port, "POST", &url, "Content-Length: 0\r\n").0.contains("405"));
        assert!(get(running.port, "GET", &format!("{TRACK_PATH}{}", "0".repeat(64)), "").0.contains("403"));
        assert!(get(running.port, "GET", "/viola/stream/../lib/not.txt", "").0.contains("403"));
        for id in ["../disarida.mp3", "not.txt", "yok.mp3"] {
            let (head, data) = get(running.port, "GET", &format!("{TRACK_PATH}{}", issue(id)), "");
            assert!(head.contains(" 404 ") && data.is_empty(), "{id}: {head}");
        }
        assert!(get(running.port, "GET", &url.replace("stream", "cover"), "").0.contains("404"), "kapaksız dosya");
        running.stop();
        assert!(running.shared.tokens.lock().unwrap().0.is_empty());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn foreign_peers_are_refused_even_with_a_token() {
        let running = Running::start(Box::new(|_| None), peer_allowed).unwrap();
        let token = running.shared.tokens.lock().unwrap().issue("a", Instant::now()).unwrap();
        let (head, body) = get(running.port, "GET", &format!("{TRACK_PATH}{token}"), "");
        assert!(head.contains("403") && body.is_empty(), "{head}");
        running.stop();
    }

    /// Elle deneme: VIOLA_STREAM_FILE'daki dosyayı 60 sn sunar.
    /// `cargo test manual_server -- --ignored --nocapture`
    #[test]
    #[ignore]
    fn manual_server() {
        let file = PathBuf::from(std::env::var("VIOLA_STREAM_FILE").unwrap());
        let root = file.parent().unwrap().to_path_buf();
        let running = Running::start(Box::new(move |_| library::contained(&file, &[root.clone()])), peer_allowed).unwrap();
        let token = running.shared.tokens.lock().unwrap().issue("a", Instant::now()).unwrap();
        println!("URL http://{}:{}{TRACK_PATH}{token}", lan_hosts()[0], running.port);
        thread::sleep(Duration::from_secs(60));
        running.stop();
    }
}
