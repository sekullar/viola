//! Phoneix App Bridge v1 HTTP client. Kept independent of Tauri so the wire
//! protocol can be exercised against a small local test server.
use rand::RngCore;
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    fs,
    path::PathBuf,
    sync::{mpsc, Mutex},
    time::Duration,
};

const APP: &str = "viola";
const NAME: &str = "Viola";
pub const PEER_REPLY_TIMEOUT: Duration = Duration::from_secs(5);
const DEFAULT_REQUEST_TIMEOUT_MS: u64 = 10_000;
const BUSY_REPLY: &str = r#"{"ok":false,"error":"busy"}"#;

#[derive(Clone, Debug)]
pub struct BridgeClient {
    port: u16,
    token: String,
}

#[derive(Clone, Debug)]
pub struct BridgeStatus {
    pub available: bool,
    pub paired: bool,
    pub bridge: bool,
    pub phone: Option<String>,
}

impl BridgeClient {
    pub fn new(port: u16, token: String) -> Option<Self> {
        (port > 0 && !token.is_empty()).then_some(Self { port, token })
    }
    fn url(&self, path: &str) -> String {
        format!("http://127.0.0.1:{}{}", self.port, path)
    }
    fn get(&self, path: &str, timeout: Duration) -> Result<Value, String> {
        ureq::get(&self.url(path))
            .set("Authorization", &format!("Bearer {}", self.token))
            .timeout(timeout)
            .call()
            .map_err(|e| safe_error(e))?
            .into_json()
            .map_err(|_| "Phoneix yanıtı okunamadı".into())
    }
    fn post(&self, path: &str, body: Value, timeout: Duration) -> Result<Value, String> {
        ureq::post(&self.url(path))
            .set("Authorization", &format!("Bearer {}", self.token))
            .timeout(timeout)
            .send_json(body)
            .map_err(|e| safe_error(e))?
            .into_json()
            .map_err(|_| "Phoneix yanıtı okunamadı".into())
    }
    fn post_bridge(&self, path: &str, body: Value, timeout: Duration) -> Result<Value, String> {
        match ureq::post(&self.url(path))
            .set("Authorization", &format!("Bearer {}", self.token))
            .timeout(timeout)
            .send_json(body)
        {
            Ok(resp) => resp
                .into_json()
                .map_err(|_| "Phoneix yanıtı okunamadı".into()),
            Err(ureq::Error::Status(_, resp)) => resp
                .into_json()
                .map_err(|_| "Phoneix isteği başarısız".into()),
            Err(e) => Err(safe_error(e)),
        }
    }
    pub fn status(&self) -> BridgeStatus {
        let Ok(v) = self.get("/bridge/status", Duration::from_secs(2)) else {
            return BridgeStatus {
                available: false,
                paired: false,
                bridge: false,
                phone: None,
            };
        };
        let phone = v.get("phone");
        BridgeStatus {
            available: true,
            paired: phone
                .and_then(|p| p.get("paired"))
                .and_then(Value::as_bool)
                .unwrap_or(false),
            bridge: phone
                .and_then(|p| p.get("bridge"))
                .and_then(Value::as_bool)
                .unwrap_or(false),
            phone: phone
                .and_then(|p| p.get("online"))
                .and_then(Value::as_bool)
                .filter(|online| *online)
                .and_then(|_| phone.and_then(|p| p.get("name")).and_then(Value::as_str))
                .map(str::to_owned),
        }
    }
    pub fn register(&self) -> Result<Option<bool>, String> {
        let v = self.post(
            "/bridge/register",
            json!({"app":APP,"name":NAME}),
            Duration::from_secs(5),
        )?;
        if v.get("phoneBridge").and_then(Value::as_bool) == Some(false) {
            return Err("Phoneix'in telefon uygulaması güncel değil".into());
        }
        if v.get("ok").and_then(Value::as_bool) == Some(false) {
            return Err("Phoneix köprü kaydı başarısız".into());
        }
        match v.get("allowed") {
            Some(Value::Bool(b)) => Ok(Some(*b)),
            Some(Value::Null) | None => Ok(None),
            _ => Err("Phoneix izin durumu geçersiz".into()),
        }
    }
    pub fn bridge_status(&self) -> Result<Value, String> {
        self.get("/bridge/status", Duration::from_secs(2))
    }
    pub fn poll(&self) -> Result<Vec<Value>, String> {
        let v = self.get("/bridge/poll?app=viola&wait=25000", Duration::from_secs(27))?;
        if v.get("ok").and_then(Value::as_bool) == Some(false) {
            return Err("Phoneix yoklaması başarısız".into());
        }
        Ok(v.get("msgs")
            .and_then(Value::as_array)
            .cloned()
            .unwrap_or_default())
    }
    pub fn reply(&self, id: &str, data: String) -> Result<(), String> {
        let v = self.post(
            "/bridge/reply",
            json!({"id":id,"data":data}),
            Duration::from_secs(5),
        )?;
        if v.get("ok").and_then(Value::as_bool) == Some(false) {
            Err("Phoneix yanıtı kabul etmedi".into())
        } else {
            Ok(())
        }
    }
    pub fn hello(&self, pc_name: &str) -> Result<(), String> {
        let v = self.post("/bridge/send", json!({"app":APP,"data":serde_json::to_string(&json!({"type":"hello","name":pc_name})).unwrap_or_default()}), Duration::from_secs(5))?;
        if v.get("ok").and_then(Value::as_bool) == Some(false) {
            Err("Phoneix hello mesajını kabul etmedi".into())
        } else {
            Ok(())
        }
    }
    pub fn send(&self, data: String) -> Result<Value, String> {
        self.post_bridge(
            "/bridge/send",
            json!({"app": APP, "data": data}),
            Duration::from_secs(5),
        )
    }
    pub fn request(&self, data: String, timeout_ms: Option<u64>) -> Result<Value, String> {
        let wait_ms = timeout_ms
            .unwrap_or(DEFAULT_REQUEST_TIMEOUT_MS)
            .clamp(500, 30_000);
        self.post_bridge(
            "/bridge/request",
            json!({"app": APP, "data": data, "timeoutMs": wait_ms}),
            Duration::from_millis(wait_ms.saturating_add(2_000)),
        )
    }
    pub fn send_raw(&self, data: String) -> String {
        match self.send(data) {
            Ok(v) => v.to_string(),
            Err(_) => r#"{"ok":false,"error":"offline"}"#.to_string(),
        }
    }
    pub fn request_raw(&self, data: String, timeout_ms: Option<u64>) -> String {
        match self.request(data, timeout_ms) {
            Ok(v) => {
                if v.get("ok").and_then(Value::as_bool) == Some(true) {
                    v.get("data")
                        .and_then(Value::as_str)
                        .map(str::to_owned)
                        .unwrap_or_else(|| r#"{"ok":true}"#.to_string())
                } else {
                    let err = v
                        .get("error")
                        .and_then(Value::as_str)
                        .unwrap_or("failed");
                    json!({"ok": false, "error": err}).to_string()
                }
            }
            Err(_) => r#"{"ok":false,"error":"offline"}"#.to_string(),
        }
    }
}

pub struct PendingPeerReplies {
    map: Mutex<HashMap<String, mpsc::Sender<String>>>,
}

impl PendingPeerReplies {
    pub fn new() -> Self {
        Self {
            map: Mutex::new(HashMap::new()),
        }
    }
    pub fn register(&self, id: String) -> Result<mpsc::Receiver<String>, String> {
        let (tx, rx) = mpsc::channel();
        self.map
            .lock()
            .map_err(|_| "busy".to_string())?
            .insert(id, tx);
        Ok(rx)
    }
    pub fn complete(&self, id: &str, data: String) -> Result<(), String> {
        let tx = self
            .map
            .lock()
            .map_err(|_| "İstek bulunamadı".to_string())?
            .remove(id)
            .ok_or_else(|| "İstek bulunamadı".to_string())?;
        tx.send(data)
            .map_err(|_| "İstek zaman aşımına uğradı".to_string())
    }
    pub fn remove(&self, id: &str) {
        if let Ok(mut map) = self.map.lock() {
            map.remove(id);
        }
    }
    pub fn wait(&self, id: &str, rx: mpsc::Receiver<String>, timeout: Duration) -> String {
        let out = rx
            .recv_timeout(timeout)
            .unwrap_or_else(|_| BUSY_REPLY.to_string());
        self.remove(id);
        out
    }
}

fn new_peer_request_id() -> String {
    let mut b = [0u8; 16];
    rand::thread_rng().fill_bytes(&mut b);
    b.iter().map(|v| format!("{v:02x}")).collect()
}

pub fn dispatch_bridge_message<FSync, FPresence, FPeerReq>(
    client: &BridgeClient,
    msg: Value,
    pending: &PendingPeerReplies,
    peer_timeout: Duration,
    mut on_sync: FSync,
    mut on_presence: FPresence,
    mut on_peer_request: FPeerReq,
) where
    FSync: FnMut(String) -> Result<(String, bool), String>,
    FPresence: FnMut(String),
    FPeerReq: FnMut(String, String) -> Result<(), String>,
{
    let data = msg.get("data").and_then(Value::as_str).unwrap_or("");
    let expects_reply = msg.get("reply").and_then(Value::as_bool).unwrap_or(false);
    let msg_id = msg.get("id").and_then(Value::as_str);
    let payload = serde_json::from_str::<Value>(data).ok();
    let msg_type = payload
        .as_ref()
        .and_then(|v| v.get("type"))
        .and_then(Value::as_str);

    if msg_type == Some("presence") {
        on_presence(data.to_owned());
        if expects_reply {
            if let Some(id) = msg_id {
                let _ = client.reply(id, r#"{"ok":true}"#.into());
            }
        }
        return;
    }

    if !expects_reply {
        return;
    }
    let Some(id) = msg_id else {
        return;
    };

    match msg_type {
        Some("ping") => {
            let _ = client.reply(id, r#"{"ok":true}"#.into());
        }
        Some("sync") => {
            let Some(snapshot) = payload
                .as_ref()
                .and_then(|v| v.get("snapshot"))
                .and_then(Value::as_str)
            else {
                let _ = client.reply(id, BUSY_REPLY.into());
                return;
            };
            let reply = on_sync(snapshot.to_owned())
                .map(|(snapshot, changed)| {
                    json!({"ok": true, "snapshot": snapshot, "changed": changed}).to_string()
                })
                .unwrap_or_else(|_| BUSY_REPLY.to_string());
            let _ = client.reply(id, reply);
        }
        Some("cmd") | Some("handoff") => {
            let req_id = new_peer_request_id();
            let Ok(rx) = pending.register(req_id.clone()) else {
                let _ = client.reply(id, BUSY_REPLY.into());
                return;
            };
            if on_peer_request(req_id.clone(), data.to_owned()).is_err() {
                pending.remove(&req_id);
                let _ = client.reply(id, BUSY_REPLY.into());
                return;
            }
            let reply = pending.wait(&req_id, rx, peer_timeout);
            let _ = client.reply(id, reply);
        }
        _ => {
            let _ = client.reply(id, BUSY_REPLY.into());
        }
    }
}

fn safe_error(error: ureq::Error) -> String {
    match error {
        ureq::Error::Status(code, _) if code == 401 => "Phoneix yetkilendirmesi başarısız".into(),
        ureq::Error::Status(_, _) => "Phoneix isteği başarısız".into(),
        ureq::Error::Transport(_) => "Phoneix'e bağlanılamadı".into(),
    }
}

pub fn read_client() -> Result<BridgeClient, String> {
    let home = std::env::var_os("USERPROFILE")
        .or_else(|| std::env::var_os("HOME"))
        .ok_or("Phoneix yapılandırması bulunamadı")?;
    let file = PathBuf::from(home)
        .join(".dynbar-ecosystem")
        .join("phoneix.json");
    let value: Value =
        serde_json::from_slice(&fs::read(file).map_err(|_| "Phoneix yapılandırması bulunamadı")?)
            .map_err(|_| "Phoneix yapılandırması okunamadı")?;
    let port = value
        .get("port")
        .and_then(Value::as_u64)
        .filter(|p| *p <= u16::MAX as u64)
        .ok_or("Phoneix portu geçersiz")? as u16;
    let token = value
        .get("token")
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
        .ok_or("Phoneix belirteci geçersiz")?;
    Ok(BridgeClient::new(port, token.to_owned()).ok_or("Phoneix portu geçersiz")?)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{sync::mpsc, thread};
    use tiny_http::{Response, Server};
    fn fake(responses: Vec<Value>) -> (BridgeClient, mpsc::Receiver<Value>) {
        let server = Server::http("127.0.0.1:0").unwrap();
        let port = server.server_addr().to_ip().unwrap().port();
        let (tx, rx) = mpsc::channel();
        thread::spawn(move || {
            for body in responses {
                if let Ok(Some(mut request)) = server.recv_timeout(Duration::from_secs(3)) {
                    let mut text = String::new();
                    let _ = request.as_reader().read_to_string(&mut text);
                    let _ = tx.send(
                        json!({"url":request.url(),"method":request.method().as_str(),"body":text}),
                    );
                    let _ = request
                        .respond(Response::from_string(body.to_string()).with_status_code(200));
                }
            }
        });
        (BridgeClient::new(port, "test-secret".into()).unwrap(), rx)
    }
    #[test]
    fn register_and_false_phone_bridge() {
        let (client, rx) = fake(vec![
            json!({"ok":true,"allowed":null,"phoneBridge":true}),
            json!({"ok":true,"allowed":false,"phoneBridge":false}),
        ]);
        assert_eq!(client.register().unwrap(), None);
        assert_eq!(
            rx.recv().unwrap()["body"],
            r#"{"app":"viola","name":"Viola"}"#
        );
        assert_eq!(
            client.register().unwrap_err(),
            "Phoneix'in telefon uygulaması güncel değil"
        );
    }
    #[test]
    fn poll_reply_wire_format() {
        let (client, rx) = fake(vec![
            json!({"ok":true,"msgs":[{"id":"m1","data":"{\"type\":\"ping\"}","reply":true}]}),
            json!({"ok":true}),
        ]);
        assert_eq!(client.poll().unwrap()[0]["id"], "m1");
        assert_eq!(
            rx.recv().unwrap()["url"],
            "/bridge/poll?app=viola&wait=25000"
        );
        client.reply("m1", r#"{"ok":true}"#.into()).unwrap();
        let reply = rx.recv().unwrap();
        assert_eq!(reply["url"], "/bridge/reply");
        assert_eq!(
            serde_json::from_str::<Value>(reply["body"].as_str().unwrap()).unwrap()["data"],
            r#"{"ok":true}"#
        );
    }

    #[test]
    fn register_again_after_phoneix_restarts() {
        fn one_register(server: Server) {
            thread::spawn(move || {
                if let Ok(Some(request)) = server.recv_timeout(Duration::from_secs(3)) {
                    let _ = request.respond(Response::from_string(
                        r#"{"ok":true,"allowed":true,"phoneBridge":true}"#,
                    ));
                }
            });
        }
        let first = Server::http("127.0.0.1:0").unwrap();
        let port = first.server_addr().to_ip().unwrap().port();
        one_register(first);
        let client = BridgeClient::new(port, "restart-test".into()).unwrap();
        assert_eq!(client.register().unwrap(), Some(true));
        // The first listener is gone; the same Phoneix port becomes available again.
        let deadline = std::time::Instant::now() + Duration::from_secs(2);
        let restarted = loop {
            if let Ok(server) = Server::http(("127.0.0.1", port)) {
                break server;
            }
            assert!(
                std::time::Instant::now() < deadline,
                "test listener did not release its port"
            );
            thread::sleep(Duration::from_millis(20));
        };
        one_register(restarted);
        assert_eq!(client.register().unwrap(), Some(true));
    }

    #[test]
    fn presence_message_routes_to_event_without_reply() {
        let presence_json = r#"{"type":"presence","idle":false,"playing":true,"title":"Song","artist":"Art","trackKey":"art\u0001song","positionMs":12000,"durationMs":180000,"t":1700000000000}"#;
        let (client, rx) = fake(vec![
            json!({"ok":true,"msgs":[{"id":"p1","data":presence_json,"reply":false}]}),
        ]);
        let msgs = client.poll().unwrap();
        assert_eq!(rx.recv().unwrap()["url"], "/bridge/poll?app=viola&wait=25000");

        let pending = PendingPeerReplies::new();
        let mut seen_presence = Vec::new();
        let mut peer_reqs = 0;
        for msg in msgs {
            dispatch_bridge_message(
                &client,
                msg,
                &pending,
                Duration::from_millis(200),
                |_| Err("unexpected sync".into()),
                |raw| seen_presence.push(raw),
                |_, _| {
                    peer_reqs += 1;
                    Ok(())
                },
            );
        }
        assert_eq!(seen_presence, vec![presence_json.to_string()]);
        assert_eq!(peer_reqs, 0);
        // presence is fire-and-forget: no /bridge/reply must be sent.
        assert!(rx.try_recv().is_err());
    }

    #[test]
    fn peer_request_cmd_and_handoff_forward_reply_to_phoneix() {
        let cmd_json = r#"{"type":"cmd","action":"pause"}"#;
        let handoff_json = r#"{"type":"handoff","trackKey":"a\u0001b","positionMs":45000,"play":true}"#;
        let (client, rx) = fake(vec![
            json!({"ok":true,"msgs":[
                {"id":"c1","data":cmd_json,"reply":true},
                {"id":"h1","data":handoff_json,"reply":true}
            ]}),
            json!({"ok":true}),
            json!({"ok":true}),
        ]);
        let msgs = client.poll().unwrap();
        assert_eq!(rx.recv().unwrap()["url"], "/bridge/poll?app=viola&wait=25000");

        let pending = std::sync::Arc::new(PendingPeerReplies::new());
        let mut received_requests = Vec::new();
        for msg in msgs {
            let pending_bg = pending.clone();
            dispatch_bridge_message(
                &client,
                msg,
                &pending,
                Duration::from_secs(2),
                |_| Err("unexpected sync".into()),
                |_| panic!("unexpected presence"),
                |req_id, raw| {
                    received_requests.push(raw.clone());
                    let answer = if raw.contains("handoff") {
                        r#"{"ok":false,"error":"notfound"}"#.to_string()
                    } else {
                        r#"{"ok":true}"#.to_string()
                    };
                    let pending_reply = pending_bg.clone();
                    thread::spawn(move || {
                        thread::sleep(Duration::from_millis(15));
                        let _ = pending_reply.complete(&req_id, answer);
                    });
                    Ok(())
                },
            );
        }

        assert_eq!(received_requests, vec![cmd_json.to_string(), handoff_json.to_string()]);

        let r1 = rx.recv_timeout(Duration::from_secs(2)).unwrap();
        assert_eq!(r1["url"], "/bridge/reply");
        let b1: Value = serde_json::from_str(r1["body"].as_str().unwrap()).unwrap();
        assert_eq!(b1["id"], "c1");
        assert_eq!(b1["data"], r#"{"ok":true}"#);

        let r2 = rx.recv_timeout(Duration::from_secs(2)).unwrap();
        assert_eq!(r2["url"], "/bridge/reply");
        let b2: Value = serde_json::from_str(r2["body"].as_str().unwrap()).unwrap();
        assert_eq!(b2["id"], "h1");
        assert_eq!(b2["data"], r#"{"ok":false,"error":"notfound"}"#);
    }

    #[test]
    fn peer_request_timeout_replies_busy_and_cleans_pending() {
        let cmd_json = r#"{"type":"cmd","action":"toggle"}"#;
        let (client, rx) = fake(vec![
            json!({"ok":true,"msgs":[{"id":"t1","data":cmd_json,"reply":true}]}),
            json!({"ok":true}),
        ]);
        let msgs = client.poll().unwrap();
        let _ = rx.recv().unwrap();

        let pending = PendingPeerReplies::new();
        let mut captured_id = String::new();
        for msg in msgs {
            dispatch_bridge_message(
                &client,
                msg,
                &pending,
                Duration::from_millis(60),
                |_| Err("unexpected sync".into()),
                |_| panic!("unexpected presence"),
                |req_id, _| {
                    captured_id = req_id;
                    Ok(())
                },
            );
        }

        let reply = rx.recv_timeout(Duration::from_secs(2)).unwrap();
        assert_eq!(reply["url"], "/bridge/reply");
        let body: Value = serde_json::from_str(reply["body"].as_str().unwrap()).unwrap();
        assert_eq!(body["id"], "t1");
        assert_eq!(body["data"], r#"{"ok":false,"error":"busy"}"#);
        assert!(pending.complete(&captured_id, r#"{"ok":true}"#.into()).is_err());
    }

    #[test]
    fn sync_and_ping_still_work_through_dispatch() {
        let (client, rx) = fake(vec![
            json!({"ok":true,"msgs":[
                {"id":"p1","data":"{\"type\":\"ping\"}","reply":true},
                {"id":"s1","data":"{\"type\":\"sync\",\"snapshot\":\"snap-in\"}","reply":true}
            ]}),
            json!({"ok":true}),
            json!({"ok":true}),
        ]);
        let msgs = client.poll().unwrap();
        let _ = rx.recv().unwrap();

        let pending = PendingPeerReplies::new();
        for msg in msgs {
            dispatch_bridge_message(
                &client,
                msg,
                &pending,
                Duration::from_millis(100),
                |snap| Ok((format!("merged:{snap}"), true)),
                |_| panic!("unexpected presence"),
                |_, _| panic!("unexpected peer request"),
            );
        }

        let ping_reply: Value =
            serde_json::from_str(rx.recv().unwrap()["body"].as_str().unwrap()).unwrap();
        assert_eq!(ping_reply["id"], "p1");
        assert_eq!(ping_reply["data"], r#"{"ok":true}"#);

        let sync_reply: Value =
            serde_json::from_str(rx.recv().unwrap()["body"].as_str().unwrap()).unwrap();
        assert_eq!(sync_reply["id"], "s1");
        let sync_data: Value = serde_json::from_str(sync_reply["data"].as_str().unwrap()).unwrap();
        assert_eq!(sync_data["ok"], true);
        assert_eq!(sync_data["snapshot"], "merged:snap-in");
        assert_eq!(sync_data["changed"], true);
    }

    #[test]
    fn send_and_request_wire_format_and_errors() {
        let (client, rx) = fake(vec![
            json!({"ok":true,"id":"out1"}),
            json!({"ok":true,"data":r#"{"ok":true}"#}),
            json!({"ok":false,"error":"timeout"}),
        ]);

        let sent = client.send_raw(r#"{"type":"presence","idle":true,"t":1}"#.into());
        assert_eq!(serde_json::from_str::<Value>(&sent).unwrap()["ok"], true);
        let req_send = rx.recv().unwrap();
        assert_eq!(req_send["url"], "/bridge/send");
        let send_body: Value = serde_json::from_str(req_send["body"].as_str().unwrap()).unwrap();
        assert_eq!(send_body["app"], "viola");
        assert_eq!(send_body["data"], r#"{"type":"presence","idle":true,"t":1}"#);

        let res_ok = client.request_raw(r#"{"type":"cmd","action":"play"}"#.into(), Some(4000));
        assert_eq!(res_ok, r#"{"ok":true}"#);
        let req_call = rx.recv().unwrap();
        assert_eq!(req_call["url"], "/bridge/request");
        let call_body: Value = serde_json::from_str(req_call["body"].as_str().unwrap()).unwrap();
        assert_eq!(call_body["app"], "viola");
        assert_eq!(call_body["timeoutMs"], 4000);

        let res_err = client.request_raw(r#"{"type":"cmd","action":"next"}"#.into(), Some(1000));
        assert_eq!(res_err, r#"{"error":"timeout","ok":false}"#);
        let _ = rx.recv().unwrap();
    }
}
