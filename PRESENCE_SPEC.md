# Viola "Diğer cihazda çalıyor" + uzaktan kumanda (v1)

Telefon ve bilgisayardaki Viola, Phoneix App Bridge üzerinden (`phoneix/BRIDGE.md`, uygulama kimliği `viola`) birbirinin oynatma durumunu görür ve birbirini yönetir. Yalnızca Phoneix taşıyıcısı etkinken (`transport = "phoneix"`) çalışır. Mesajların `data` alanı JSON metindir; Phoneix yorumlamaz. İki taraf da aynı protokolü konuşur (simetrik).

## Mesajlar
1. **Durum (`send`, yanıt beklenmez):** `{"type":"presence","idle":false,"playing":true,"title":"…","artist":"…","trackKey":"<sanatçı\u0001başlık küçük harf>","positionMs":83000,"durationMs":201000,"t":<gönderenin ms saati>}`; hiçbir şey çalmıyorsa/uygulama kapanıyorsa `{"type":"presence","idle":true,"t":…}`.
   Ne zaman: şarkı değişince, oynat/duraklat, ileri-geri sarma, uygulama açılış/kapanışı; çalarken 10 sn'de bir (konum çapası). Alıcı konumu `positionMs + (şimdi − alındığı an)` ile ilerletir (yalnız `playing` ise). Aynı durumu art arda yollamamak için en çok 1 mesaj/sn.
2. **Komut (`request`, yanıt `{"ok":true}` ya da `{"ok":false,"error":"…"}`):** `{"type":"cmd","action":"toggle"|"play"|"pause"|"next"|"previous"|"seek"|"volume","value":<seek: ms, volume: 0..1>}`. Alıcı kendi oynatıcısında uygular ve yeni durumunu hemen `presence` ile yollar.
3. **Devam ettirme (`request`):** `{"type":"handoff","trackKey":"…","positionMs":…,"play":true}`: alıcı kendi kütüphanesinde `trackKey` ile şarkıyı bulursa kuyruk olarak çalar ve o konuma sarar → `{"ok":true}`; bulamazsa `{"ok":false,"error":"notfound"}`. Başarılıysa gönderen kendi oynatmasını duraklatır.

## Ayar
"Cihazlar arası oynatma" anahtarı (her iki uygulamada, localStorage/SharedPreferences `viola.devices.presence`, varsayılan **açık**). Kapalıyken durum yollanmaz ve komut/devam isteği `{"ok":false,"error":"disabled"}` ile reddedilir. Gelen mesajlar yalnızca eşleşmiş (transport=phoneix) iken işlenir.

## Arayüzün kullanacağı TypeScript API'si (her iki uygulamada aynı adlar)
```ts
export type PeerPresence = {
  device: "phone" | "pc";           // karşı cihaz (masaüstünde "phone", telefonda "pc")
  idle: boolean; playing: boolean;
  title: string; artist: string; trackKey: string;
  positionMs: number; durationMs: number;   // alındığı andaki değerler
  receivedAt: number;                        // yerel ms saati
  playedLocalKnown: boolean;                 // aynı şarkı bu cihazın kütüphanesinde var mı (devam ettirilebilir)
} | null;                                    // null: bağlı değil / durum yok / ayar kapalı
export function usePeerPresence(): PeerPresence;     // React hook; konum UI tarafından ilerletilir (receivedAt kullanarak)
export function peerCommand(action: "toggle"|"play"|"pause"|"next"|"previous"|"seek"|"volume", value?: number): Promise<boolean>;
export function handoffFromPeer(): Promise<{ ok: boolean; error?: string }>;  // karşı cihazın çaldığı şarkıyı burada başlat
export function usePresenceEnabled(): [boolean, (v: boolean) => void];
```
Masaüstü: `apps/desktop/src/presence-desktop.ts`. Telefon: `apps/mobile/src/player/presence.ts`.
