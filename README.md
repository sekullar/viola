# Viola

Müzik çalar: telefon (Android) ve bilgisayar (Windows) için. Yerel müzikler, çalma listeleri, yumuşak geçiş, ses dengeleme,
görselleştirici, sözler ve iki cihaz arasında beğeni/çalma listesi eşitleme.

- `apps/mobile`: Capacitor + React + Android (Java)
- `apps/desktop`: Tauri v2 (Windows)
- `packages/ui`: ortak arayüz bileşenleri

## Cihazlar arası
Telefon ve bilgisayar [Phoneix](https://github.com/sekullar/phoneix) ile (QR gerekmeden) ya da QR/yerel ağ ile eşleşir.
Eşleşince beğeniler ve çalma listeleri eşitlenir; bir cihazda çalan şarkıyı diğerinden yönetebilir ve çalmayı devralabilirsin.
Ayrıntılar: `SYNC_PROTOCOL.md`, `PRESENCE_SPEC.md`.

## Kurulum
[Sürümler](../../releases/latest) sayfasından: `Viola_*_x64-setup.exe` (Windows) ve `Viola.apk` (Android).
Windows için [Sentinel Hub](https://github.com/sekullar/sentinel-hub) üzerinden de kurulup güncellenebilir.

## Geliştirme
```bash
npm install
npm run dev -w @viola/mobile          # tarayıcıda mobil arayüz
npm run tauri dev -w @viola/desktop   # masaüstü
npm run tauri build -w @viola/desktop -- --bundles nsis
```
Android release imzası depo dışındaki `keystore.properties` dosyasından okunur.

## Sürüm
Etiket (`v1.6.0`) hem masaüstü (`tauri.conf.json`, `package.json`, `Cargo.toml`) hem Android (`versionName`) sürümüyle aynı tutulur.
