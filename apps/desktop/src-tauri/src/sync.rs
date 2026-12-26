use crate::phoneix_bridge::{self, BridgeClient};
use aes_gcm::{
    aead::{Aead, KeyInit, Payload},
    Aes256Gcm, Nonce,
};
use base64::{
    engine::general_purpose::{STANDARD, URL_SAFE_NO_PAD},
    Engine,
};
use rand::RngCore;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    collections::{HashMap, VecDeque},
    fs,
    io::Read,
    path::PathBuf,
    sync::{
        atomic::{AtomicBool, Ordering},
        mpsc::{self, Sender},
        Arc, Mutex,
    },
    thread,
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use tauri::{AppHandle, Emitter, Manager, State};
use tiny_http::{Header, Method, Response, Server, StatusCode};

const MAX_BODY: usize = 6 * 1024 * 1024;
const AAD: &[u8] = b"viola1";
const SYNC_TIMEOUT: Duration = Duration::from_secs(5);

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Phone {
    id: String,
    name: String,
    last_seen: u64,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Config {
    pc_id: String,
    pc_name: String,
    port: u16,
    #[serde(default)]
    key: Option<String>,
    #[serde(default)]
    pending_key: Option<String>,
    #[serde(default)]
    phone: Option<Phone>,
    #[serde(default)]
    auto_phoneix: bool,
    #[serde(default)]
    via_phoneix: bool,
}

struct WaitingSync {
    tx: Sender<Result<(String, bool), String>>,
}
struct Runtime {
    stop: Arc<AtomicBool>,
    thread: Option<thread::JoinHandle<()>>,
}
struct Inner {
    config: Mutex<Config>,
    file: Mutex<PathBuf>,
    runtime: Mutex<Option<Runtime>>,
    pairing_deadline: Mutex<Option<u64>>,
    waiting: Mutex<HashMap<String, WaitingSync>>,
    peer_waiting: phoneix_bridge::PendingPeerReplies,
    nonces: Mutex<VecDeque<(Vec<u8>, u64)>>,
    requests: Mutex<VecDeque<u64>>,
    last_sync: Mutex<Option<u64>>,
    app: Mutex<Option<AppHandle>>,
    phoneix_connected: AtomicBool,
    phoneix_pending: AtomicBool,
    phoneix_worker: AtomicBool,
}

#[derive(Clone)]
pub struct SyncService(Arc<Inner>);

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncStatus {
    paired: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    phone_name: Option<String>,
    listening: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    port: Option<u16>,
    hosts: Vec<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    last_sync_at: Option<u64>,
    pairing: bool,
    auto_phoneix: bool,
    via_phoneix: bool,
    phoneix_connected: bool,
    phoneix_pending: bool,
    transport: String,
}

#[derive(Serialize)]
pub struct PhoneixStatus {
    available: bool,
    paired: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    phone: Option<String>,
    bridge: bool,
}

impl SyncService {
    pub fn new() -> Self {
        Self(Arc::new(Inner {
            config: Mutex::new(default_config()),
            file: Mutex::new(PathBuf::new()),
            runtime: Mutex::new(None),
            pairing_deadline: Mutex::new(None),
            waiting: Mutex::new(HashMap::new()),
            peer_waiting: phoneix_bridge::PendingPeerReplies::new(),
            nonces: Mutex::new(VecDeque::new()),
            requests: Mutex::new(VecDeque::new()),
            last_sync: Mutex::new(None),
            app: Mutex::new(None),
            phoneix_connected: AtomicBool::new(false),
            phoneix_pending: AtomicBool::new(false),
            phoneix_worker: AtomicBool::new(false),
        }))
    }

    pub fn initialize(&self, app: AppHandle) {
        if let Ok(dir) = app.path().app_data_dir() {
            let _ = fs::create_dir_all(&dir);
            let file = dir.join("sync.json");
            let cfg = fs::read(&file)
                .ok()
                .and_then(|b| serde_json::from_slice::<Config>(&b).ok())
                .unwrap_or_else(default_config);
            if let Ok(mut c) = self.0.config.lock() {
                *c = cfg;
            }
            if let Ok(mut p) = self.0.file.lock() {
                *p = file;
            }
            if let Ok(mut slot) = self.0.app.lock() {
                *slot = Some(app.clone());
            }
        }
        let paired = self
            .0
            .config
            .lock()
            .map(|cfg| cfg.phone.is_some())
            .unwrap_or(false);
        let via_phoneix = self.0.config.lock().map(|c| c.via_phoneix).unwrap_or(false);
        if paired && !via_phoneix {
            let _ = self.start_server(None);
        }
        if via_phoneix {
            self.start_phoneix_worker();
        }
        self.spawn_phoneix_watcher();
    }

    fn spawn_phoneix_watcher(&self) {
        let svc = SyncService(self.0.clone());
        let _ = thread::Builder::new()
            .name("viola-phoneix-watch".into())
            .spawn(move || {
                let mut last_try: Option<std::time::Instant> = None;
                loop {
                    let (auto, paired, via) = svc
                        .0
                        .config
                        .lock()
                        .map(|c| (c.auto_phoneix, c.phone.is_some(), c.via_phoneix))
                        .unwrap_or((false, true, false));
                    if auto
                        && !paired
                        && !via
                        && auto_register_due(last_try, std::time::Instant::now())
                    {
                        if let Ok(client) = phoneix_bridge::read_client() {
                            let status = client.status();
                            if status.available && status.paired && status.bridge {
                                last_try = Some(std::time::Instant::now());
                                let _ = enable_phoneix_inner(&svc, client);
                            }
                        }
                    }
                    thread::sleep(Duration::from_secs(10));
                }
            });
    }

    fn start_phoneix_worker(&self) {
        if self.0.phoneix_worker.swap(true, Ordering::SeqCst) {
            return;
        }
        let svc = SyncService(self.0.clone());
        let _ = thread::Builder::new()
            .name("viola-phoneix-bridge".into())
            .spawn(move || {
                let mut backoff = 2u64;
                while svc.0.config.lock().map(|c| c.via_phoneix).unwrap_or(false) {
                    let result = (|| -> Result<(), String> {
                        let client = phoneix_bridge::read_client()?;
                        let already_connected = svc.0.phoneix_connected.load(Ordering::Relaxed);
                        let allowed = if already_connected {
                            Some(true)
                        } else {
                            client.register()?
                        };
                        match allowed {
                            Some(true) => {
                                svc.0.phoneix_pending.store(false, Ordering::Relaxed);
                                if !already_connected {
                                    client.hello(&hostname())?;
                                }
                                svc.0.phoneix_connected.store(true, Ordering::Relaxed);
                                if let Some(app) = svc.0.app.lock().ok().and_then(|a| a.clone()) {
                                    svc.emit_status(&app);
                                }
                                loop {
                                    if !svc.0.config.lock().map(|c| c.via_phoneix).unwrap_or(false)
                                    {
                                        return Ok(());
                                    }
                                    let messages = client.poll()?;
                                    for msg in messages {
                                        handle_phoneix_message(&svc, &client, msg);
                                    }
                                }
                            }
                            Some(false) => {
                                svc.0.phoneix_pending.store(false, Ordering::Relaxed);
                                return Err("Phoneix izin isteği reddedildi".into());
                            }
                            None => {
                                svc.0.phoneix_pending.store(true, Ordering::Relaxed);
                                if let Some(app) = svc.0.app.lock().ok().and_then(|a| a.clone()) {
                                    svc.emit_status(&app);
                                }
                                let deadline = std::time::Instant::now() + Duration::from_secs(180);
                                while std::time::Instant::now() < deadline {
                                    thread::sleep(Duration::from_secs(2));
                                    let latest = phoneix_bridge::read_client()
                                        .unwrap_or_else(|_| client.clone());
                                    let status = latest.bridge_status()?;
                                    match status
                                        .get("apps")
                                        .and_then(|a| a.get("viola"))
                                        .and_then(|a| a.get("allowed"))
                                    {
                                        Some(Value::Bool(true)) => {
                                            svc.0.phoneix_pending.store(false, Ordering::Relaxed);
                                            return Ok(());
                                        }
                                        Some(Value::Bool(false)) => {
                                            svc.0.phoneix_pending.store(false, Ordering::Relaxed);
                                            return Err("Phoneix izin isteği reddedildi".into());
                                        }
                                        _ => {}
                                    }
                                    if !svc.0.config.lock().map(|c| c.via_phoneix).unwrap_or(false)
                                    {
                                        return Ok(());
                                    }
                                }
                                svc.0.phoneix_pending.store(false, Ordering::Relaxed);
                                Err("Phoneix izin isteği zaman aşımına uğradı".into())
                            }
                        }
                    })();
                    svc.0.phoneix_connected.store(false, Ordering::Relaxed);
                    if let Some(app) = svc.0.app.lock().ok().and_then(|a| a.clone()) {
                        svc.emit_status(&app);
                    }
                    if !svc.0.config.lock().map(|c| c.via_phoneix).unwrap_or(false) {
                        break;
                    }
                    let _ = result;
                    thread::sleep(Duration::from_secs(backoff));
                    backoff = (backoff * 2).min(30);
                }
                svc.0.phoneix_worker.store(false, Ordering::SeqCst);
            });
    }

    fn save(&self) -> Result<(), String> {
        let cfg = self
            .0
            .config
            .lock()
            .map_err(|_| "Durum okunamadı".to_string())?
            .clone();
        let data =
            serde_json::to_vec_pretty(&cfg).map_err(|_| "Durum kaydedilemedi".to_string())?;
        let file = self
            .0
            .file
            .lock()
            .map_err(|_| "Veri klasörü bulunamadı".to_string())?
            .clone();
        let parent = file
            .parent()
            .ok_or_else(|| "Veri klasörü bulunamadı".to_string())?;
        fs::create_dir_all(parent).map_err(|_| "Durum kaydedilemedi".to_string())?;
        let temp = file.with_extension("json.tmp");
        fs::write(&temp, data).map_err(|_| "Durum kaydedilemedi".to_string())?;
        fs::rename(temp, &file).map_err(|_| "Durum kaydedilemedi".to_string())
    }

    fn start_server(&self, preferred: Option<u16>) -> Result<u16, String> {
        let mut guard = self
            .0
            .runtime
            .lock()
            .map_err(|_| "Sunucu durumu okunamadı".to_string())?;
        if guard.is_some() {
            return Ok(self
                .0
                .config
                .lock()
                .map_err(|_| "Durum okunamadı".to_string())?
                .port);
        }
        let saved = self
            .0
            .config
            .lock()
            .map_err(|_| "Durum okunamadı".to_string())?
            .port;
        let first = preferred.unwrap_or(saved);
        let (server, port) = if first == 0 {
            Server::http(("0.0.0.0", 0))
                .ok()
                .and_then(|s| s.server_addr().to_ip().map(|a| (s, a.port())))
        } else {
            (0..100)
                .find_map(|i| {
                    let p = first.saturating_add(i);
                    Server::http(("0.0.0.0", p)).ok().map(|s| (s, p))
                })
                .or_else(|| {
                    Server::http(("0.0.0.0", 0))
                        .ok()
                        .and_then(|s| s.server_addr().to_ip().map(|a| (s, a.port())))
                })
        }
        .ok_or_else(|| "Eşitleme sunucusu açılamadı".to_string())?;
        if let Ok(mut cfg) = self.0.config.lock() {
            cfg.port = port;
        }
        self.save()?;
        let stop = Arc::new(AtomicBool::new(false));
        let stop_thread = stop.clone();
        let weak = Arc::downgrade(&self.0);
        let app = self.0.app.lock().ok().and_then(|a| a.clone());
        let handle = thread::Builder::new()
            .name("viola-sync".into())
            .spawn(move || {
                while !stop_thread.load(Ordering::Relaxed) {
                    let Some(inner) = weak.upgrade() else {
                        break;
                    };
                    let service = SyncService(inner);
                    if service.expire_pairing() {
                        if let Ok(mut runtime) = service.0.runtime.lock() {
                            runtime.take();
                        }
                        break;
                    }
                    if let Ok(Some(request)) = server.recv_timeout(Duration::from_millis(200)) {
                        service.handle_http(request, app.as_ref());
                    }
                }
            })
            .map_err(|_| "Eşitleme sunucusu başlatılamadı".to_string())?;
        *guard = Some(Runtime {
            stop,
            thread: Some(handle),
        });
        drop(guard);
        if let Some(app) = self.0.app.lock().ok().and_then(|a| a.clone()) {
            self.emit_status(&app);
        }
        Ok(port)
    }

    fn stop_server(&self) {
        let runtime = self.0.runtime.lock().ok().and_then(|mut rt| rt.take());
        if let Some(mut runtime) = runtime {
            runtime.stop.store(true, Ordering::Relaxed);
            if let Some(t) = runtime.thread.take() {
                let _ = t.join();
            }
        }
    }

    fn expire_pairing(&self) -> bool {
        let expired = self
            .0
            .pairing_deadline
            .lock()
            .ok()
            .and_then(|mut d| {
                if d.map(|v| now_ms() >= v).unwrap_or(false) {
                    *d = None;
                    Some(true)
                } else {
                    Some(false)
                }
            })
            .unwrap_or(false);
        if expired {
            if let Ok(mut c) = self.0.config.lock() {
                c.pending_key = None;
            }
            let _ = self.save();
            let paired = self
                .0
                .config
                .lock()
                .map(|c| c.phone.is_some())
                .unwrap_or(false);
            if !paired {
                return true;
            }
        }
        false
    }

    fn handle_http(&self, mut request: tiny_http::Request, app: Option<&AppHandle>) {
        if request.method() != &Method::Post || request.url() != "/viola/v1" {
            respond(request, 404, b"");
            return;
        }
        let mut body = Vec::new();
        let mut limited = request.as_reader().take((MAX_BODY + 1) as u64);
        if limited.read_to_end(&mut body).is_err() || body.len() > MAX_BODY {
            respond(request, 404, b"");
            return;
        }
        let response = self.process(&body, app, |snapshot| {
            let app = app.ok_or_else(|| "busy".to_string())?;
            let id = make_id();
            let (tx, rx) = mpsc::channel();
            self.0
                .waiting
                .lock()
                .map_err(|_| "busy".to_string())?
                .insert(id.clone(), WaitingSync { tx });
            if app
                .emit("sync-incoming", json!({"id":id,"snapshot":snapshot}))
                .is_err()
            {
                self.0
                    .waiting
                    .lock()
                    .ok()
                    .map(|mut pending| pending.remove(&id));
                return Err("busy".to_string());
            }
            let reply = wait_sync_reply(rx);
            self.0
                .waiting
                .lock()
                .ok()
                .map(|mut pending| pending.remove(&id));
            reply
        });
        if let Some(app) = app {
            self.emit_status(app);
        }
        match response {
            Ok((200, data)) => respond(request, 200, &data),
            Ok((_, data)) => respond(request, 200, &data),
            Err(()) => respond(request, 404, b""),
        }
    }

    fn process<F>(
        &self,
        body: &[u8],
        app: Option<&AppHandle>,
        mut on_sync: F,
    ) -> Result<(u16, Vec<u8>), ()>
    where
        F: FnMut(String) -> Result<(String, bool), String>,
    {
        if body.len() > MAX_BODY {
            return Err(());
        }
        let now = now_ms();
        {
            let mut q = self.0.requests.lock().map_err(|_| ())?;
            while q
                .front()
                .map(|t| now.saturating_sub(*t) >= 5000)
                .unwrap_or(false)
            {
                q.pop_front();
            }
            if q.len() >= 20 {
                return Err(());
            }
            q.push_back(now);
        }
        let decoded = STANDARD.decode(body).map_err(|_| ())?;
        if decoded.len() < 28 {
            return Err(());
        }
        let (nonce, ciphertext) = decoded.split_at(12);
        let keys = {
            let c = self.0.config.lock().map_err(|_| ())?;
            let current = c.key.clone().map(|k| (k, false));
            let pending = c.pending_key.clone().map(|k| (k, true));
            current.into_iter().chain(pending).collect::<Vec<_>>()
        };
        if keys.is_empty() {
            return Err(());
        }
        {
            let mut cache = self.0.nonces.lock().map_err(|_| ())?;
            while cache
                .front()
                .map(|(_, t)| now.saturating_sub(*t) > 300_000)
                .unwrap_or(false)
            {
                cache.pop_front();
            }
            if cache.iter().any(|(n, _)| n.as_slice() == nonce) {
                return Err(());
            }
            cache.push_back((nonce.to_vec(), now));
        }
        let (key, using_pending, cipher, plain) = keys
            .into_iter()
            .find_map(|(encoded, pending)| {
                let decoded = STANDARD.decode(encoded).ok()?;
                if decoded.len() != 32 {
                    return None;
                }
                let cipher = Aes256Gcm::new_from_slice(&decoded).ok()?;
                let plain = cipher
                    .decrypt(
                        Nonce::from_slice(nonce),
                        Payload {
                            msg: ciphertext,
                            aad: AAD,
                        },
                    )
                    .ok()?;
                Some((decoded, pending, cipher, plain))
            })
            .ok_or(())?;
        let msg: Value = serde_json::from_slice(&plain).map_err(|_| ())?;
        let t = msg.get("t").and_then(Value::as_u64).ok_or(())?;
        if now.abs_diff(t) > 60_000 {
            return Err(());
        }
        let typ = msg.get("type").and_then(Value::as_str).ok_or(())?;
        let paired = self.0.config.lock().map_err(|_| ())?.key.is_some();
        let result = match typ {
            "hello" => {
                let device = msg
                    .get("device")
                    .and_then(Value::as_str)
                    .filter(|s| !s.is_empty() && s.len() <= 256)
                    .ok_or(())?;
                let name = msg
                    .get("name")
                    .and_then(Value::as_str)
                    .filter(|s| !s.is_empty() && s.len() <= 128)
                    .ok_or(())?;
                let mut c = self.0.config.lock().map_err(|_| ())?;
                if using_pending {
                    c.key = Some(STANDARD.encode(&key));
                    c.pending_key = None;
                } else if !paired {
                    return Err(());
                }
                c.phone = Some(Phone {
                    id: device.to_string(),
                    name: name.to_string(),
                    last_seen: now,
                });
                let reply = json!({"ok":true,"pc":{"id":c.pc_id,"name":c.pc_name}});
                drop(c);
                self.save().map_err(|_| ())?;
                *self.0.pairing_deadline.lock().map_err(|_| ())? = None;
                if let Some(app) = app {
                    if using_pending {
                        let _ = app.emit("sync-paired", json!({"phoneName":name}));
                    }
                    self.emit_status(app);
                }
                reply
            }
            "ping" => {
                if !paired || using_pending {
                    return Err(());
                }
                if let Ok(mut c) = self.0.config.lock() {
                    if let Some(p) = c.phone.as_mut() {
                        p.last_seen = now;
                    }
                }
                let _ = self.save();
                json!({"ok":true})
            }
            "sync" => {
                if !paired || using_pending {
                    return Err(());
                }
                let snapshot = msg
                    .get("snapshot")
                    .and_then(Value::as_str)
                    .ok_or(())?
                    .to_string();
                if let Ok(mut c) = self.0.config.lock() {
                    if let Some(p) = c.phone.as_mut() {
                        p.last_seen = now;
                    }
                }
                let _ = self.save();
                match on_sync(snapshot) {
                    Ok((snapshot, changed)) => {
                        *self.0.last_sync.lock().map_err(|_| ())? = Some(now);
                        json!({"ok":true,"snapshot":snapshot,"changed":changed})
                    }
                    Err(_) => json!({"ok":false,"error":"busy"}),
                }
            }
            _ => return Err(()),
        };
        let response = serde_json::to_vec(&result).map_err(|_| ())?;
        let mut out_nonce = [0u8; 12];
        rand::thread_rng().fill_bytes(&mut out_nonce);
        let encrypted = cipher
            .encrypt(
                Nonce::from_slice(&out_nonce),
                Payload {
                    msg: &response,
                    aad: AAD,
                },
            )
            .map_err(|_| ())?;
        let mut combined = out_nonce.to_vec();
        combined.extend(encrypted);
        Ok((200, STANDARD.encode(combined).into_bytes()))
    }

    fn is_via_phoneix(&self) -> bool {
        self.0
            .config
            .lock()
            .map(|c| c.via_phoneix)
            .unwrap_or(false)
    }

    pub(crate) fn phoneix_send_blocking(&self, data: String) -> String {
        if !self.is_via_phoneix() {
            return r#"{"ok":false,"error":"notpaired"}"#.to_string();
        }
        match phoneix_bridge::read_client() {
            Ok(client) => client.send_raw(data),
            Err(_) => r#"{"ok":false,"error":"offline"}"#.to_string(),
        }
    }

    pub(crate) fn phoneix_request_blocking(
        &self,
        data: String,
        timeout_ms: Option<u64>,
    ) -> String {
        if !self.is_via_phoneix() {
            return r#"{"ok":false,"error":"notpaired"}"#.to_string();
        }
        match phoneix_bridge::read_client() {
            Ok(client) => client.request_raw(data, timeout_ms),
            Err(_) => r#"{"ok":false,"error":"offline"}"#.to_string(),
        }
    }

    fn emit_status(&self, app: &AppHandle) {
        let _ = app.emit("sync-status", self.status());
    }
    fn status(&self) -> SyncStatus {
        let c = self
            .0
            .config
            .lock()
            .map(|c| c.clone())
            .unwrap_or_else(|_| default_config());
        SyncStatus {
            paired: c.phone.is_some(),
            phone_name: c.phone.map(|p| p.name),
            listening: self.0.runtime.lock().map(|r| r.is_some()).unwrap_or(false),
            port: Some(c.port),
            hosts: hosts(),
            last_sync_at: *self.0.last_sync.lock().unwrap_or_else(|e| e.into_inner()),
            pairing: self
                .0
                .pairing_deadline
                .lock()
                .map(|d| d.is_some())
                .unwrap_or(false),
            auto_phoneix: c.auto_phoneix,
            via_phoneix: c.via_phoneix,
            phoneix_connected: self.0.phoneix_connected.load(Ordering::Relaxed),
            phoneix_pending: self.0.phoneix_pending.load(Ordering::Relaxed),
            transport: if c.via_phoneix && self.0.phoneix_connected.load(Ordering::Relaxed) {
                "phoneix"
            } else if self.0.runtime.lock().map(|r| r.is_some()).unwrap_or(false) {
                "lan"
            } else {
                "none"
            }
            .into(),
        }
    }
}

fn respond(req: tiny_http::Request, status: u16, body: &[u8]) {
    let mut response = Response::from_data(body.to_vec()).with_status_code(StatusCode(status));
    if let Ok(h) = Header::from_bytes(&b"Content-Type"[..], &b"text/plain"[..]) {
        response = response.with_header(h);
    }
    let _ = req.respond(response);
}

fn wait_sync_reply(
    rx: mpsc::Receiver<Result<(String, bool), String>>,
) -> Result<(String, bool), String> {
    rx.recv_timeout(SYNC_TIMEOUT)
        .unwrap_or_else(|_| Err("busy".into()))
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}
fn make_id() -> String {
    let mut b = [0u8; 16];
    rand::thread_rng().fill_bytes(&mut b);
    b.iter().map(|v| format!("{v:02x}")).collect()
}
fn default_config() -> Config {
    let mut id = [0u8; 16];
    rand::thread_rng().fill_bytes(&mut id);
    Config {
        pc_id: id.iter().map(|v| format!("{v:02x}")).collect(),
        pc_name: hostname(),
        port: 47811,
        key: None,
        pending_key: None,
        phone: None,
        auto_phoneix: false,
        via_phoneix: false,
    }
}
fn hostname() -> String {
    std::env::var("COMPUTERNAME")
        .or_else(|_| std::env::var("HOSTNAME"))
        .unwrap_or_else(|_| "Viola PC".into())
}

fn auto_register_due(last_try: Option<std::time::Instant>, now: std::time::Instant) -> bool {
    last_try
        .map(|last| now.duration_since(last) >= Duration::from_secs(600))
        .unwrap_or(true)
}

pub(crate) fn hosts() -> Vec<String> {
    let mut normal = Vec::new();
    let mut tailscale = Vec::new();
    let mut virtuals = Vec::new();
    if let Ok(addrs) = if_addrs::get_if_addrs() {
        for i in addrs {
            if let std::net::IpAddr::V4(ip) = i.ip() {
                let s = ip.to_string();
                if ip.is_loopback() || ip.is_unspecified() {
                    continue;
                }
                if ip.octets()[0] == 100 && (64..=127).contains(&ip.octets()[1]) {
                    tailscale.push(s);
                } else if ip.is_private() {
                    if i.name.to_lowercase().contains("vmware")
                        || i.name.to_lowercase().contains("virtualbox")
                        || i.name.to_lowercase().contains("hyper-v")
                        || i.name.to_lowercase().contains("wsl")
                    {
                        virtuals.push(s);
                    } else {
                        normal.push(s);
                    }
                }
            }
        }
    }
    normal.sort();
    tailscale.sort();
    virtuals.sort();
    normal.extend(virtuals);
    normal.extend(tailscale);
    normal.dedup();
    normal
}

#[tauri::command]
pub fn sync_status(service: State<'_, SyncService>) -> SyncStatus {
    service.status()
}
#[tauri::command]
pub fn sync_pair_start(service: State<'_, SyncService>) -> Result<serde_json::Value, String> {
    pair_start_inner(&service)
}

/// Yeni bekleyen anahtar üretir, sunucuyu açar ve eşleşme yükünü döndürür. "Phoneix ile otomatik" açıksa yük Phoneix'e de verilir.
fn pair_start_inner(service: &SyncService) -> Result<serde_json::Value, String> {
    let mut key = [0u8; 32];
    rand::thread_rng().fill_bytes(&mut key);
    {
        let mut c = service
            .0
            .config
            .lock()
            .map_err(|_| "Durum okunamadı".to_string())?;
        c.pending_key = Some(STANDARD.encode(key));
    }
    service.save()?;
    *service
        .0
        .pairing_deadline
        .lock()
        .map_err(|_| "Durum okunamadı".to_string())? = Some(now_ms() + 300_000);
    let port = match service.start_server(None) {
        Ok(port) => port,
        Err(error) => {
            if let Ok(mut cfg) = service.0.config.lock() {
                cfg.pending_key = None;
            }
            if let Ok(mut deadline) = service.0.pairing_deadline.lock() {
                *deadline = None;
            }
            let _ = service.save();
            return Err(error);
        }
    };
    let c = service
        .0
        .config
        .lock()
        .map_err(|_| "Durum okunamadı".to_string())?
        .clone();
    let payload =
        json!({"v":1,"n":c.pc_name,"id":c.pc_id,"h":hosts(),"p":port,"k":STANDARD.encode(key)});
    let encoded = URL_SAFE_NO_PAD.encode(
        serde_json::to_vec(&payload).map_err(|_| "Eşleşme yükü oluşturulamadı".to_string())?,
    );
    if let Some(app) = service.0.app.lock().ok().and_then(|a| a.clone()) {
        service.emit_status(&app);
    }
    Ok(json!({"uri":format!("viola://pair?d={encoded}")}))
}
#[tauri::command]
pub fn sync_pair_cancel(service: State<'_, SyncService>) -> Result<(), String> {
    *service
        .0
        .pairing_deadline
        .lock()
        .map_err(|_| "Durum okunamadı".to_string())? = None;
    if let Ok(mut c) = service.0.config.lock() {
        c.pending_key = None;
    }
    service.save()?;
    if service
        .0
        .config
        .lock()
        .map(|c| c.phone.is_none())
        .unwrap_or(false)
    {
        service.stop_server();
    }
    if let Some(app) = service.0.app.lock().ok().and_then(|a| a.clone()) {
        service.emit_status(&app);
    }
    Ok(())
}
#[tauri::command]
pub fn sync_unpair(service: State<'_, SyncService>) -> Result<(), String> {
    {
        let mut c = service
            .0
            .config
            .lock()
            .map_err(|_| "Durum okunamadı".to_string())?;
        c.key = None;
        c.pending_key = None;
        c.phone = None;
        c.via_phoneix = false;
    }
    *service
        .0
        .pairing_deadline
        .lock()
        .map_err(|_| "Durum okunamadı".to_string())? = None;
    service.save()?;
    service.0.phoneix_pending.store(false, Ordering::Relaxed);
    service.0.phoneix_connected.store(false, Ordering::Relaxed);
    service.stop_server();
    if let Some(app) = service.0.app.lock().ok().and_then(|a| a.clone()) {
        service.emit_status(&app);
    }
    Ok(())
}
#[tauri::command]
pub fn sync_reply(
    service: State<'_, SyncService>,
    id: String,
    snapshot: String,
    changed: bool,
) -> Result<(), String> {
    let pending = service
        .0
        .waiting
        .lock()
        .map_err(|_| "İstek bulunamadı".to_string())?
        .remove(&id)
        .ok_or_else(|| "İstek bulunamadı".to_string())?;
    pending
        .tx
        .send(Ok((snapshot, changed)))
        .map_err(|_| "İstek zaman aşımına uğradı".to_string())
}
#[tauri::command]
pub fn peer_reply(
    service: State<'_, SyncService>,
    id: String,
    data: String,
) -> Result<(), String> {
    service.0.peer_waiting.complete(&id, data)
}

#[tauri::command]
pub async fn phoneix_send(
    service: State<'_, SyncService>,
    data: String,
) -> Result<String, String> {
    let svc = service.inner().clone();
    tauri::async_runtime::spawn_blocking(move || svc.phoneix_send_blocking(data))
        .await
        .map_err(|_| "Phoneix gönderimi başarısız".to_string())
}

#[tauri::command]
pub async fn phoneix_request(
    service: State<'_, SyncService>,
    data: String,
    timeout_ms: Option<u64>,
) -> Result<String, String> {
    let svc = service.inner().clone();
    tauri::async_runtime::spawn_blocking(move || svc.phoneix_request_blocking(data, timeout_ms))
        .await
        .map_err(|_| "Phoneix isteği başarısız".to_string())
}

#[tauri::command]
pub fn sync_set_auto_phoneix(service: State<'_, SyncService>, on: bool) -> Result<(), String> {
    service
        .0
        .config
        .lock()
        .map_err(|_| "Durum okunamadı".to_string())?
        .auto_phoneix = on;
    service.save()?;
    if let Some(app) = service.0.app.lock().ok().and_then(|a| a.clone()) {
        service.emit_status(&app);
    }
    Ok(())
}

#[tauri::command]
pub fn sync_phoneix_enable(service: State<'_, SyncService>) -> Result<Value, String> {
    let client = phoneix_bridge::read_client()?;
    let allowed = client.register()?;
    {
        let mut cfg = service
            .0
            .config
            .lock()
            .map_err(|_| "Durum okunamadı".to_string())?;
        cfg.via_phoneix = true;
    }
    service.save()?;
    service
        .0
        .phoneix_pending
        .store(allowed.is_none(), Ordering::Relaxed);
    let connected = allowed == Some(true) && client.hello(&hostname()).is_ok();
    service
        .0
        .phoneix_connected
        .store(connected, Ordering::Relaxed);
    service.start_phoneix_worker();
    if let Some(app) = service.0.app.lock().ok().and_then(|a| a.clone()) {
        service.emit_status(&app);
    }
    Ok(json!({"ok":true,"allowed":allowed}))
}

#[tauri::command]
pub fn sync_phoneix_disable(service: State<'_, SyncService>) -> Result<(), String> {
    service
        .0
        .config
        .lock()
        .map_err(|_| "Durum okunamadı".to_string())?
        .via_phoneix = false;
    service.0.phoneix_connected.store(false, Ordering::Relaxed);
    service.0.phoneix_pending.store(false, Ordering::Relaxed);
    service.save()?;
    if let Some(app) = service.0.app.lock().ok().and_then(|a| a.clone()) {
        service.emit_status(&app);
    }
    Ok(())
}

#[tauri::command]
pub fn phoneix_status() -> PhoneixStatus {
    phoneix_bridge::read_client()
        .map(|client| {
            let status = client.status();
            PhoneixStatus {
                available: status.available,
                paired: status.paired,
                phone: status.phone,
                bridge: status.bridge,
            }
        })
        .unwrap_or(PhoneixStatus {
            available: false,
            paired: false,
            phone: None,
            bridge: false,
        })
}

fn enable_phoneix_inner(
    service: &SyncService,
    client: BridgeClient,
) -> Result<Option<bool>, String> {
    let allowed = client.register()?;
    service
        .0
        .config
        .lock()
        .map_err(|_| "Durum okunamadı".to_string())?
        .via_phoneix = true;
    service.save()?;
    service
        .0
        .phoneix_pending
        .store(allowed.is_none(), Ordering::Relaxed);
    let connected = allowed == Some(true) && client.hello(&hostname()).is_ok();
    service
        .0
        .phoneix_connected
        .store(connected, Ordering::Relaxed);
    service.start_phoneix_worker();
    Ok(allowed)
}

fn handle_phoneix_message(service: &SyncService, client: &BridgeClient, msg: Value) {
    if !service.is_via_phoneix() {
        return;
    }
    phoneix_bridge::dispatch_bridge_message(
        client,
        msg,
        &service.0.peer_waiting,
        phoneix_bridge::PEER_REPLY_TIMEOUT,
        |snapshot| phoneix_sync_hook(service, snapshot),
        |raw| {
            if let Some(app) = service.0.app.lock().ok().and_then(|a| a.clone()) {
                let _ = app.emit("peer-presence", raw);
            }
        },
        |req_id, raw| {
            let app = service
                .0
                .app
                .lock()
                .map_err(|_| "busy".to_string())?
                .clone()
                .ok_or_else(|| "busy".to_string())?;
            app.emit("peer-request", json!({"id": req_id, "data": raw}))
                .map_err(|_| "busy".to_string())
        },
    );
}

fn phoneix_sync_hook(service: &SyncService, snapshot: String) -> Result<(String, bool), String> {
    let app = service
        .0
        .app
        .lock()
        .map_err(|_| "busy")?
        .clone()
        .ok_or("busy")?;
    let id = make_id();
    let (tx, rx) = mpsc::channel();
    service
        .0
        .waiting
        .lock()
        .map_err(|_| "busy")?
        .insert(id.clone(), WaitingSync { tx });
    if app
        .emit("sync-incoming", json!({"id":id,"snapshot":snapshot}))
        .is_err()
    {
        service
            .0
            .waiting
            .lock()
            .ok()
            .map(|mut pending| pending.remove(&id));
        return Err("busy".into());
    }
    let result = wait_sync_reply(rx);
    service
        .0
        .waiting
        .lock()
        .ok()
        .map(|mut pending| pending.remove(&id));
    result
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    #[test]
    fn auto_phoneix_throttle_is_ten_minutes() {
        let now = std::time::Instant::now();
        assert!(auto_register_due(None, now));
        assert!(!auto_register_due(
            Some(now),
            now + Duration::from_secs(599)
        ));
        assert!(auto_register_due(Some(now), now + Duration::from_secs(600)));
    }

    #[test]
    fn via_phoneix_is_persisted_in_sync_config() {
        let mut cfg = default_config();
        cfg.via_phoneix = true;
        let restored: Config = serde_json::from_slice(&serde_json::to_vec(&cfg).unwrap()).unwrap();
        assert!(restored.via_phoneix);
    }

    #[test]
    fn phoneix_send_and_request_require_via_phoneix() {
        let service = SyncService::new();
        assert_eq!(
            service.phoneix_send_blocking(r#"{"type":"presence","idle":true,"t":1}"#.into()),
            r#"{"ok":false,"error":"notpaired"}"#
        );
        assert_eq!(
            service.phoneix_request_blocking(r#"{"type":"cmd","action":"play"}"#.into(), Some(2000)),
            r#"{"ok":false,"error":"notpaired"}"#
        );
    }

    fn configured(paired: bool) -> SyncService {
        let service = SyncService::new();
        if let Ok(mut c) = service.0.config.lock() {
            if paired {
                c.key = Some(STANDARD.encode([4u8; 32]));
                c.phone = Some(Phone {
                    id: "phone".into(),
                    name: "Test".into(),
                    last_seen: 0,
                });
            } else {
                c.pending_key = Some(STANDARD.encode([4u8; 32]));
            }
        }
        if let Ok(mut p) = service.0.file.lock() {
            *p = std::env::temp_dir().join(format!("viola-sync-test-{}.json", make_id()));
        }
        service
    }
    fn request(key: &[u8; 32], message: Value, nonce_byte: u8) -> Vec<u8> {
        let mut nonce = [0u8; 12];
        nonce[0] = nonce_byte;
        let cipher = Aes256Gcm::new_from_slice(key).unwrap();
        let encrypted = cipher
            .encrypt(
                Nonce::from_slice(&nonce),
                Payload {
                    msg: &serde_json::to_vec(&message).unwrap(),
                    aad: AAD,
                },
            )
            .unwrap();
        let mut combined = nonce.to_vec();
        combined.extend(encrypted);
        STANDARD.encode(combined).into_bytes()
    }
    fn unpack(service: &SyncService, body: &[u8]) -> Value {
        let (_, encrypted) = service.process(body, None, |_| Err("busy".into())).unwrap();
        let bytes = STANDARD.decode(encrypted).unwrap();
        let cipher = Aes256Gcm::new_from_slice(&[4u8; 32]).unwrap();
        let clear = cipher
            .decrypt(
                Nonce::from_slice(&bytes[..12]),
                Payload {
                    msg: &bytes[12..],
                    aad: AAD,
                },
            )
            .unwrap();
        serde_json::from_slice(&clear).unwrap()
    }
    #[test]
    fn crypto_round_trip_and_bad_key() {
        let mut key = [3u8; 32];
        let cipher = Aes256Gcm::new_from_slice(&key).unwrap();
        let nonce = [7u8; 12];
        let data = b"{\"t\":1}";
        let enc = cipher
            .encrypt(
                Nonce::from_slice(&nonce),
                Payload {
                    msg: data,
                    aad: AAD,
                },
            )
            .unwrap();
        assert_eq!(
            cipher
                .decrypt(
                    Nonce::from_slice(&nonce),
                    Payload {
                        msg: &enc,
                        aad: AAD
                    }
                )
                .unwrap(),
            data
        );
        key[0] = 2;
        let wrong = Aes256Gcm::new_from_slice(&key).unwrap();
        assert!(wrong
            .decrypt(
                Nonce::from_slice(&nonce),
                Payload {
                    msg: &enc,
                    aad: AAD
                }
            )
            .is_err());
    }
    #[test]
    fn invalid_key_timestamps_nonce_base64_and_short_body_are_rejected() {
        let service = configured(true);
        let good = json!({"t":now_ms(),"type":"ping"});
        assert!(service
            .process(&request(&[8u8; 32], good.clone(), 1), None, |_| Err(
                "busy".into()
            ))
            .is_err());
        for t in [now_ms().saturating_sub(61_000), now_ms() + 61_000] {
            assert!(service
                .process(
                    &request(&[4u8; 32], json!({"t":t,"type":"ping"}), rand::random()),
                    None,
                    |_| Err("busy".into())
                )
                .is_err());
        }
        let repeated = request(&[4u8; 32], good, 77);
        assert!(service
            .process(&repeated, None, |_| Err("busy".into()))
            .is_ok());
        assert!(service
            .process(&repeated, None, |_| Err("busy".into()))
            .is_err());
        assert!(service
            .process(b"%%%", None, |_| Err("busy".into()))
            .is_err());
        assert!(service
            .process(b"YWJj", None, |_| Err("busy".into()))
            .is_err());
    }
    #[test]
    fn oversized_body_is_rejected() {
        let service = configured(true);
        assert!(service
            .process(&vec![b'a'; MAX_BODY + 1], None, |_| Err("busy".into()))
            .is_err());
    }
    #[test]
    fn pending_key_is_committed_by_hello() {
        let service = configured(false);
        let body = request(
            &[4u8; 32],
            json!({"t":now_ms(),"type":"hello","device":"phone-id","name":"Telefon"}),
            5,
        );
        let answer = unpack(&service, &body);
        assert_eq!(answer["ok"], true);
        let cfg = service.0.config.lock().unwrap();
        assert_eq!(cfg.phone.as_ref().unwrap().name, "Telefon");
        assert!(cfg.pending_key.is_none());
        assert_eq!(
            cfg.key.as_deref(),
            Some(STANDARD.encode([4u8; 32]).as_str())
        );
        drop(cfg);
        assert!(service.save().is_ok());
        let _ = fs::remove_file(service.0.file.lock().unwrap().clone());
    }
    #[test]
    fn sync_hook_returns_encrypted_merge_and_busy_on_timeout() {
        let service = configured(true);
        let body = request(
            &[4u8; 32],
            json!({"t":now_ms(),"type":"sync","snapshot":"phone-state"}),
            6,
        );
        let (_, encrypted) = service
            .process(&body, None, |snapshot| {
                Ok((format!("merged:{snapshot}"), true))
            })
            .unwrap();
        let response = STANDARD.decode(encrypted).unwrap();
        let cipher = Aes256Gcm::new_from_slice(&[4u8; 32]).unwrap();
        let clear = cipher
            .decrypt(
                Nonce::from_slice(&response[..12]),
                Payload {
                    msg: &response[12..],
                    aad: AAD,
                },
            )
            .unwrap();
        let value: Value = serde_json::from_slice(&clear).unwrap();
        assert_eq!(value["snapshot"], "merged:phone-state");
        assert_eq!(value["changed"], true);
        let service = configured(true);
        let body = request(
            &[4u8; 32],
            json!({"t":now_ms(),"type":"sync","snapshot":"x"}),
            7,
        );
        assert_eq!(unpack(&service, &body)["error"], "busy");
    }
    #[test]
    fn sync_reply_timeout_returns_busy() {
        let (_tx, rx) = mpsc::channel();
        assert_eq!(wait_sync_reply(rx), Err("busy".into()));
    }
    #[test]
    fn rate_limit_is_twenty_requests_in_five_seconds() {
        let service = configured(true);
        for n in 0..20 {
            let body = request(&[4u8; 32], json!({"t":now_ms(),"type":"ping"}), n + 1);
            assert!(service.process(&body, None, |_| Err("busy".into())).is_ok());
        }
        let body = request(&[4u8; 32], json!({"t":now_ms(),"type":"ping"}), 99);
        assert!(service
            .process(&body, None, |_| Err("busy".into()))
            .is_err());
    }
    #[test]
    fn e2e_http_ping() {
        let service = SyncService::new();
        if let Ok(mut c) = service.0.config.lock() {
            c.key = Some(STANDARD.encode([4u8; 32]));
            c.phone = Some(Phone {
                id: "phone".into(),
                name: "Test".into(),
                last_seen: 0,
            });
        }
        let path = std::env::temp_dir().join(format!("viola-sync-test-{}.json", make_id()));
        if let Ok(mut p) = service.0.file.lock() {
            *p = path.clone();
        }
        let port = service.start_server(Some(0)).expect("sunucu başlamalı");
        let nonce = [9u8; 12];
        let msg = json!({"t":now_ms(),"type":"ping"});
        let cipher = Aes256Gcm::new_from_slice(&[4u8; 32]).unwrap();
        let encrypted = cipher
            .encrypt(
                Nonce::from_slice(&nonce),
                Payload {
                    msg: &serde_json::to_vec(&msg).unwrap(),
                    aad: AAD,
                },
            )
            .unwrap();
        let mut body = nonce.to_vec();
        body.extend(encrypted);
        let body = STANDARD.encode(&body);
        let mut client = std::net::TcpStream::connect(("127.0.0.1", port)).unwrap();
        write!(client,"POST /viola/v1 HTTP/1.1\r\nHost: localhost\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",body.len(),body).unwrap();
        let mut out = String::new();
        client.read_to_string(&mut out).unwrap();
        assert!(out.contains("200 OK"));
        let response = out.split("\r\n\r\n").nth(1).unwrap_or("").trim();
        let decoded = STANDARD.decode(response).unwrap();
        let result = cipher
            .decrypt(
                Nonce::from_slice(&decoded[..12]),
                Payload {
                    msg: &decoded[12..],
                    aad: AAD,
                },
            )
            .unwrap();
        assert_eq!(
            serde_json::from_slice::<Value>(&result).unwrap()["ok"],
            true
        );
        service.stop_server();
        let _ = fs::remove_file(path);
    }
}
