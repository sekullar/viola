# Viola tek oynatıcı: cihazlar arası oynatma (v2)

Telefon ve bilgisayardaki Viola, Phoneix App Bridge üzerinden (`phoneix/BRIDGE.md`, uygulama kimliği `viola`) tek oynatıcı gibi davranır: her iki tarafta da etkin çıkış "bu cihaz" ya da "karşı cihaz" olarak seçilir ve kumanda oraya gider. Yalnızca Phoneix taşıyıcısı etkinken (`transport = "phoneix"`) çalışır. `data` alanı JSON metindir, Phoneix yorumlamaz. Protokol simetriktir.

**Şarkı anahtarı (`key`, `trackKey`):** `sanatçı + "\u0001" + başlık`, küçük harf (eşitleme verisindekiyle aynı).

## 1. Durum (`send`, yanıt beklenmez)
```json
{"type":"presence","v":2,"idle":false,"playing":true,"title":"…","artist":"…","trackKey":"…",
 "positionMs":83000,"durationMs":201000,"claim":12,"volume":0.6,
 "queue":[{"title":"…","artist":"…","key":"…"}],"t":1760000000000}
```
Çalan yoksa ya da uygulama kapanıyorsa: `{"type":"presence","v":2,"idle":true,"claim":12,"volume":0.6,"t":…}`.

| Alan | Anlamı |
|---|---|
| `v` | Protokol sürümü. Yoksa 1. |
| `claim` | Çalma kimliği (bölüm 5). Yoksa ya da 0 ise bilinmiyor. |
| `volume` | Ses düzeyi 0..1. Yoksa bilinmiyor. |
| `queue` | Çalma sırasıyla sıradaki en çok 20 şarkı (karıştırma dahil). |

Ne zaman: şarkı, oynat/duraklat, sarma, kuyruk ya da ses değişince; uygulama açılış/kapanışında; çalarken 10 sn'de bir. En çok 1 mesaj/sn (komut sonrası hemen). Alıcı konumu yalnız çalarken `positionMs + (şimdi − alındığı an)` ile ilerletir; çalarken 45 sn durum gelmezse son durum geçersiz sayılır.

## 2. Komutlar (`request`)
`{"type":"cmd","action":"…", …}` → `{"ok":true}` ya da `{"ok":false,"error":"…"}`. Alıcı uygular ve yeni durumunu hemen yollar.

| `action` | Alanlar | Sürüm |
|---|---|---|
| `toggle`, `play`, `pause`, `next`, `previous` | | 1 |
| `seek` / `volume` | `value`: ms / 0..1 | 1 |
| `playTrack` | `key`, isteğe bağlı `queue`: anahtar listesi | 2 |
| `queueAdd` / `queueNext` | `key`: sona ekler / sıradaki yapar | 2 |
| `skipTo` | `key`, `offset` (1 = sıradaki); kuyruk değiştiyse anahtar esastır | 2 |
| `library` | `page`, isteğe bağlı `since` (bölüm 4) | 2 |
| `stream` | `keys` (en çok 5): bilgisayardan akış adresi ister (bölüm 9) | 2 |

`playTrack`, `queueAdd`, `queueNext` ve `handoff`, telefonda olmayan şarkılar için `stream` / `streams` alanı taşıyabilir (bölüm 9).

`playTrack`: `queue` içinde alıcıda bulunmayan şarkılar atlanır. `queue` yoksa alıcı kendi kütüphanesinden sürdürür. Gönderen, seçilen şarkının 50 öncesini ve 150 sonrasını yollar.

## 3. Çalma devri (`request`)
`{"type":"handoff","trackKey":"…","positionMs":…,"play":true,"queue":["…"]}`: alıcı şarkıyı kendi kütüphanesinde bulur, konuma sarar ve çalar. `queue` v2'dir, eski alıcı yok sayar.
Aktaran taraf önce kendini duraklatır, istek başarısızsa kaldığı yerden sürer. Buraya alan taraf önce karşıya `pause` yollar (en çok 1,5 sn bekler), sonra başlar.

## 4. Kütüphane (`cmd` / `library`)
Yanıt: `{"ok":true,"rev":"…","total":1234,"page":0,"pages":2,"rows":[["sanatçı","başlık",süreSn], …]}`; sayfa başına 800 satır.
`since` alıcının elindeki `rev`'dir; liste değişmediyse yanıt `{"ok":true,"rev":"…","same":true}` olur. `rev` yalnız üreten cihaz için anlamlıdır. İsteyen taraf listeyi diske önbellekler ve en çok dakikada bir doğrular.

Masaüstündeki yerel köprü yalnız `cmd` ve `handoff` türlerini arayüze ilettiği için sorgu ayrı bir tür değil, `cmd` eylemidir.

## 5. Tek kaynak kimliği (`claim`)
Aynı anda yalnız bir cihaz çalar. Her cihaz kendi kimliğini (`mine`) ve gördüğü en büyüğü (`seen`) saklar.
- Çalma başlarken `mine = max(mine, seen) + 1`. Şarkı geçişindeki 1 sn'den kısa duraklama yeni başlangıç sayılmaz.
- Çalan bir cihaz, karşıdan `playing:true` ve daha büyük `claim` alırsa kendini duraklatır. Eşitlikte telefon kazanır.
- `claim` yoksa ya da 0 ise (v1) kimse duraklatılmaz.

Sayaç cihaz saatlerini kullanmaz; saat farkı sonucu etkilemez.

## 6. Hatalar
| `error` | Anlamı |
|---|---|
| `notfound` | `reason`: `library` (şarkı alıcıda yok) ya da `queue` (kuyrukta artık yok) |
| `unsupported` | Alıcı bu eylemi tanımıyor |
| `badvalue` | Eylem tanındı, alanları eksik ya da bozuk |
| `disabled`, `notpaired`, `nopermission`, `failed` | Ayar kapalı, eşleşme yok, müzik izni yok, uygulanamadı |
| `streamlan` | Akış yalnız aynı yerel ağda ve ölçüsüz bağlantıda kullanılabilir |
| `streamdisabled` | Telefonda "Bilgisayardan akış" kapalı |
| `streamfile` | Dosya bulunamadı ya da türü akıtılamıyor (wma) |

Bilinmeyen `reason` değerleri düz `notfound` gibi ele alınır.

## 7. Eski sürümle (v1) birlikte çalışma
- v1, durum mesajındaki yeni alanları yok sayar; v2, eksik alanları varsayılanla doldurur (boş kuyruk, bilinmeyen ses).
- v1 bilinmeyen eylemde telefonda `badaction`, masaüstünde `invalid` döndürür. v2 bunları `unsupported` ile aynı sayar ve "Karşı cihaz güncel değil" gösterir.
- Temel kumanda, sarma, ses ve `handoff` v1 ile çalışır. Şarkı seçme, sıraya ekleme, kütüphane, karşı kuyruk ve otomatik susturma için iki taraf da v2 olmalıdır.

## 8. Bağlantı ve etkin çıkış
- Telefon bağlantıyı Phoneix'in `pcOnline` bilgisinden öğrenir. Masaüstünde böyle bir bilgi yoktur: gelen durum mesajı ya da `{"type":"ping"}` yanıtı çevrimiçi sayılır (pencere görünür ve ~25 sn ses yoksa 30 sn'de bir yoklanır).
- Karşı cihaz çalıyor, bu cihaz susuyorsa varsayılan çıkış karşı cihazdır. Elle seçim korunur; yalnız seçilen cihaz susarken öbüründe yeni bir çalma başlarsa oraya geçilir. Bağlantı kopunca bu cihaza dönülür.

- Akış alanlarını bilmeyen telefon `notfound` döndürür; `stream` yollamış olan bilgisayar bunu "güncel değil" sayar.

## 9. Bilgisayardan telefona akış
Telefonda olmayan şarkı, bilgisayardan yerel ağ üzerinden akar; telefona kalıcı yazılmaz.

**Komut alanları.** `stream`: istenen şarkı. `streams`: kuyruktaki öbür eksik şarkılar (dizi). Biçim:
`{"key":"…","title":"…","artist":"…","durationMs":201000,"url":"http://192.168.1.5:47921/viola/stream/<jeton>","coverUrl":"http://192.168.1.5:47921/viola/cover/<jeton>","alts":["http://10.0.0.5:47921"]}`
`alts` bilgisayarın öbür yerel adresleridir. `url` yalnız ilk 3 şarkıda bulunur; kalanlarda ve jetonun süresi dolunca telefon `{"type":"cmd","action":"stream","keys":["…"]}` yollar, yanıt `{"ok":true,"streams":[…]}` olur.

**Koşul.** İki taraf da Phoneix durumunda `via = "lan"` ve `metered = false` arar; değilse `streamlan`. Alan yoksa (eski Phoneix) akış kapalıdır. Kuyrukta yalnız öbür şarkılar eksikse komut yine çalışır, eksikler atlanır.

**Sunucu** (`apps/desktop/src-tauri/src/stream.rs`). İlk istekte açılır (47921 ve sonrası); telefon ~1 dk yerel ağda görünmezse, jeton kalmazsa ya da uygulama kapanınca kapanır. Yalnız GET/HEAD, tek aralıklı `Range`. Jeton 256 bit rastgele, 30 dk geçerli ve şarkı kimliğine bağlıdır; dosya her istekte kütüphane klasörlerinde yeniden doğrulanır. İstek yalnız RFC1918 ve 100.64.0.0/10 adreslerinden kabul edilir. Yanıtlar: 403 (adres ya da jeton geçersiz), 404 (dosya yok), 416, 503 (12'den çok eşzamanlı istek); gövdeleri boştur.

**Telefon.** Kuyruk öğesi geçicidir: kimliği `pc:<özet>`, adresi `violapc://track/<özet>`. Kütüphaneye, beğenilere, playlistlere, eşitleme verisine ve kayıtlı oturuma girmez. Sıradaki ilk 2 akış şarkısı çalma sürerken `cache/pcstream` klasörüne iner (toplam en çok 300 MB, `.nomedia`); geçilen şarkının dosyası silinir, servis açılıp kapanırken klasör boşaltılır.

## Ayar
"Cihazlar arası oynatma" (`viola.devices.presence`, varsayılan açık). Kapalıyken durum yollanmaz, istekler `disabled` ile reddedilir.
Telefonda "Bilgisayardan akış" (`viola.devices.pcstream`, varsayılan açık). Kapalıyken `stream` taşıyan komutlar `streamdisabled` ile reddedilir; kapatılınca akan şarkılar kuyruktan çıkar.

## Kod
- Ortak mantık ve depo: `apps/mobile/src/player/remote/` (`logic.ts` saf, `store.ts` durum ve komutlar, `usePeerPlayback.ts`)
- Telefon: `apps/mobile/src/player/presence.ts`; Android `PresenceSender`, `PhoneixReceiver`, `LibraryShare`, `PlaybackClaim`
- Masaüstü: `apps/desktop/src/presence-desktop.ts`, `apps/desktop/src/engine/presence.ts`
- Akış: masaüstü `src-tauri/src/stream.rs`; Android `PcStreams` (künye, jeton), `PcHttp`, `PcDataSource`, `PcPreloader`, `StreamCachePlan`; telefon arayüzü `player/ephemeral.ts`
