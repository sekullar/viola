# Viola Sync protokolü (v1)

Telefon (Android, `apps/mobile`) ile bilgisayar (Tauri, `apps/desktop`) arasında yerel ağ üzerinden beğeni, playlist ve klasör eki eşitlemesi.
Phoneix kurulu olması **gerekmez**; Phoneix yalnızca eşleşmeyi otomatikleştiren isteğe bağlı bir kolaylıktır (bkz. "Phoneix ile otomatik eşleşme").

## Roller
- **PC (sunucu):** Rust, `0.0.0.0:<rastgele port>` üzerinde dinler (yalnızca eşleşme bekliyorken ya da eşleşmiş bir telefon varken).
- **Telefon (istemci):** her zaman bağlantıyı telefon başlatır (telefon uykuya girebilir, NAT/güvenlik duvarı sorun olmasın). PC'deki değişiklikler telefonun bir sonraki eşitlemesinde gelir.

## Eşleşme
PC şu yükü üretir (QR olarak gösterilir, metin olarak da kopyalanabilir):
```
viola://pair?d=<base64url(JSON)>
JSON: { "v":1, "n":"PC adı", "id":"<pc cihaz kimliği, hex>", "h":["192.168.1.45","100.64.1.2"], "p":47811, "k":"<base64, 32 bayt>" }
```
- Telefon bu bağlantıyı açar (kamera uygulamasıyla QR okutunca Android `viola://` şemasını Viola'ya yönlendirir) ya da yazı olarak yapıştırılır. Telefon, **PC adını ve adreslerini gösterip kullanıcıdan onay ister**. Yalnızca özel/yerel adresler (10.x, 172.16-31.x, 192.168.x, 100.64-127.x (Tailscale), *.local) kabul edilir.
- Onaydan sonra telefon `hello` yollar. PC yeni anahtarı *bekleyen* tutar; ilk geçerli mesajda kalıcı yapar (eşleşmesi yarıda kalan bir deneme eski eşleşmeyi bozmaz). v1: PC'de tek eşleşmiş telefon; yeniden eşleşme eskisini değiştirir.
- Eşleşmeyi iki taraf da Ayarlar'dan kaldırabilir ("Eşleşmeyi kaldır"). Kaldırılan taraftan gelen mesajlar 404 alır.

## Mesajlar
`POST http://<host>:<port>/viola/v1`, gövde = `base64( nonce(12) | şifreli metin | etiket(16) )`, AES-256-GCM, AAD `viola1`.
Düz metin JSON: `{ "t": <ms zaman damgası>, "type": "...", ... }`. Yanıt (200) aynı anahtarla şifrelidir (telefon PC'yi de doğrular).
Geçersiz anahtar, 60 sn'den eski `t`, tekrar eden nonce, bozuk gövde ya da başka yol: yalın **404** (hiçbir bilgi sızdırma).

| type | yön | alanlar | yanıt |
|---|---|---|---|
| `hello` | telefon→PC | `device` (telefon kimliği), `name` | `{ok:true, pc:{id,name}}` |
| `ping` | telefon→PC | — | `{ok:true}` |
| `sync` | telefon→PC | `snapshot` (metin: `getSyncSnapshot()` çıktısı, bkz. `apps/mobile/src/player/sync/`) | `{ok:true, snapshot:<PC'nin birleştirilmiş durumu>, changed:<PC'de değişiklik oldu mu>}` |

Sınırlar: gövde ≤ 6 MB, 5 sn'de 20 istek. Anlık yanıt süresi hedefi < 2 sn; PC tarafı `sync`'i web arayüzünde birleştirir (aşağı bak), 5 sn'de yanıt veremezse `{ok:false, error:"busy"}`.

## PC tarafı akışı (Rust ↔ arayüz)
Birleştirme mantığı TypeScript'te (`merge.ts`) olduğu için:
1. Rust sunucu geçerli bir `sync` alır → Tauri olayı `sync-incoming` `{ id, snapshot }` yayınlar.
2. Arayüz (`native-desktop.ts` içinde dinleyici) `applyRemoteSnapshot(snapshot)` çağırır, sonra `invoke("sync_reply", { id, snapshot: getSyncSnapshot(), changed })`.
3. Rust bekleyen HTTP isteğini bu veriyle (şifreleyerek) yanıtlar.
Tauri komutları (arayüz → Rust): `sync_status() -> { enabled, paired, phoneName, listening, port, hosts, lastSyncAt }`, `sync_pair_start() -> { uri }` (sunucuyu açar, yeni bekleyen anahtar üretir), `sync_pair_cancel()`, `sync_unpair()`, `sync_reply(id, snapshot, changed)`. Olaylar: `sync-incoming`, `sync-paired` (telefon ilk geçerli mesajı yolladı), `sync-status`.

## Telefon tarafı
- Eşleşme bilgisi (anahtar dahil) yalnızca uygulamanın özel depolamasında (Android Keystore ile sarılmış ya da `EncryptedSharedPreferences`; en azından MODE_PRIVATE).
- Ne zaman eşitler: uygulama öne gelince, yerel değişiklikten 5 sn sonra (`onLocalChange`), uygulama açıkken 5 dakikada bir, "Şimdi eşitle" düğmesiyle.
- Adres seçimi: kayıtlı `h` listesini sırayla, her biri 1,5 sn zaman aşımıyla dener; çalışanı başa alır. Hepsi başarısızsa sessizce vazgeçer ("bilgisayar bulunamadı" durumu Ayarlar'da görünür).

## Phoneix ile otomatik eşleşme (isteğe bağlı)
- PC: `~/.dynbar-ecosystem/phoneix.json` canlı bir işleme işaret ediyor ve `paired:true` ise, Ayarlar'daki "Phoneix bağlıyken otomatik eşleştir" açıkken Viola eşleşme yükünü `viola-pair-<id>.json` dosyası olarak Phoneix yerel API'siyle (`POST /send {"paths":[...]}`, `Authorization: Bearer <token>`) telefona yollar. Dosya geçicidir, gönderildikten sonra silinir.
- Telefon: Phoneix, `viola-pair-*.json` adlı bir dosya aldığında içeriği Viola'ya açık niyetle (explicit intent, paket `com.viola.app`, eylem `com.viola.app.PAIR`, ekstra `payload`) teslim eder. Viola yine **onay ister** (PC adı + adres). Yüke güvenilmez: yalnızca özel adresler, onay şart.
- Bu yol olmadan da (QR/yapıştırma) eşleşme çalışır.
