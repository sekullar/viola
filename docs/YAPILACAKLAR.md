# Viola yapılacaklar (2026-12-06)

Durum: [ ] bekliyor, [~] sürüyor, [x] bitti, [!] engelli/ertelendi

## A. Sağlamlık
- [x] A1 İndirme foreground service (uygulama kapanınca/arka planda kuyruk ölmesin, Android 14+ dataSync)
- [x] A2 Çalma durumunu hatırla (kuyruk, konum, karışık/tekrar) — uygulama açılışında geri yükle
- [x] A3 Playlist'te eksik şarkı göstergesi + "Eksikleri indir"
- [x] A4 PlayerProvider yeniden çizim yükü (değer memo, ilerleme ayrı context)

## B. Çalma deneyimi
- [x] B1 Tekrar (kapalı/liste/tek) + karıştırma butonları pop-up'ta
- [x] B2 Kuyruk ekranı (sıralama, sıradaki olarak çal, kuyruğa ekle)
- [x] B3 Uyku zamanlayıcısı (üç nokta menüsü)
- [x] B4 Hız ayarı (üç nokta menüsü)
- [x] B5 Pop-up'ta soluk yazı/ikon kontrastı

## C. Kütüphane
- [x] C1 Arama
- [x] C2 Beğeniler (kalp çalışsın, Beğenilenler playlist'i)
- [x] C3 Kendi playlist'ini oluştur (Oluştur sekmesi)
- [x] C4 Şarkı menüsü: playlist'e ekle, sil
- [x] C5 Playlist sil / yeniden adlandır

## E. İndirme hızı (önce bu)
Durum: telefonda ölçüldü (2026-12-06, RapCaviar, MP3 320). En iyi ayar: 3 işçi + ilk denemede `player_client=visionos`.
- [x] E1 Paralel indirme: 2 işçi ~39 sn/şarkı (visionos öncesi); visionos ile 2 işçi ~26 sn; **3 işçi ~23 sn/şarkı, 90 sn'de 9 şarkı**; 4 işçi 90 sn'de 3 şarkı, ~51 sn/şarkı ve yedek yola düşme (YouTube yavaşlıyor) → `PARALLEL = 3`
- [x] E2 yt-dlp aşama süresi logu (`adb logcat -s ViolaDL`), `--concurrent-fragments 4`, `--socket-timeout 20`, `--cache-dir` (ölçülebilir etkisi yok, zararsız)
- [x] E3a `visionos` istemcisi (JS çözümü gerektirmiyor) ilk denemede, hata olursa varsayılan istemciler. `android_vr` denendi, yavaşladı, geri alındı.
- [~] E3b Spotify yolu yeniden yazıldı (2026-12-06, `SongMatch.java`, `AudioPrint.java`, `Downloader.downloadSpotify`). **`Downloader.NEW_SPOTIFY_PATH = false`**: kod derleniyor ve kurulu, ama uygulamanın içinde hiç şarkı indirmedi (kullanıcı telefonu kullanıyordu). Kurulu yapı eski kanıtlanmış yolla çalışıyor (YT Music ilk sonuç, yedek ytsearch1, süre filtresi yok; yalnız `skip=hls,dash` eklendi). Sıradaki adım: bayrağı aç, 5–10 şarkılık playlist indir, `adb logcat -s ViolaDL`'de "arama …ms", "parmak izi BER=", "TAMAM toplam=" satırlarını kontrol et, sonra 3 işçiyle 180 sn'de kaç şarkı indiğini say.
  - Arama yt-dlp yerine Java'dan doğrudan innertube: YouTube Music "şarkılar" (~1,2 sn), uymazsa normal YouTube video araması. Ziyaretçi kimliği yt-dlp'ye verilip izleme sayfası atlanıyor (`player_skip=webpage;visitor_data=…`), `skip=hls,dash`.
  - yt-dlp yalnız ses akışını indiriyor; kapak (YT Music albüm kapağı 544 px) ses inerken paralel iniyor; dönüştürme + kapak + etiket + parmak izi PCM'i **tek ffmpeg geçişi** (eskiden 4 ayrı ffmpeg süreci + küçük resim indirme/dönüştürme).
  - Tek işçi, telefonda sıralı ölçüm (RapCaviar 8 şarkı, `scratchpad/bench.sh`): eski 160,5 / 161,3 sn (≈20,1 sn/şarkı) → yeni 118,8 / 123,4 sn (≈15,1 sn/şarkı, −%25). İzleme sayfasıyla (ziyaretçi kimliği yok) 125,5 / 146,7 sn.
  - Kalan süre çoğunlukla ağ: telefonun genel indirme hızı ~300–540 KB/s (Cloudflare testi); 4 paralel aralık isteği tek bağlantıdan hızlı değil (5,8 sn vs 5,7–6,4 sn) → `--http-chunk-size`/çoklu bağlantı/aria2c faydasız, elendi.
  - Hâlâ açık: yaş kısıtlamalı şarkılar çerez olmadan inmiyor; reklam bekleme ("Sleeping N seconds") sunucu zorunluluğu.
- [~] E5 Doğruluk (yeni yolla birlikte bayrak arkasında): Spotify embed'deki 30 sn önizleme (`audioPreview`) ile indirilen sesin parmak izi karşılaştırılıyor (Haitsma–Kalker benzeri, 16 bit/kare, BER). PC'de 30 şarkı (RapCaviar 15 + HARDTEKK 2026 TOP 100'den 15): doğru kayıtlar BER 0,037–0,100; aynı şarkının slowed/super slowed/sped up/orijinal sürümleri ve başka şarkılar 0,46–0,48. Eşik 0,25. Java `SongMatch` PC'de: HARDTEKK 2026 TOP 100'ün 100/100'ü, RapCaviar'ın 50/50'si için aday buldu; HARDTEKK'te ilk aday 78 şarkıda önizlemeyle karşılaştırıldı, 78'i de doğru (BER ≤ 0,10), 1 şarkıda önizleme yok, 2 aday PC'de indirilemedi; RapCaviar doğrulaması yarıda kesildi. Uymazsa sıradaki aday (en çok 3), hiçbiri uymazsa "Doğru sürüm bulunamadı" hatası — yanlış dosya kaydedilmez.
  - Ad/süre süzgeci: süre farkı > max(4 sn, %3) red; Spotify başlığında olmayan remix/slowed/sped up/live/cover/karaoke/hardtekk… kelimesi red; sanatçı uyuşmazlığı red; başlık benzerliği < 0,5 red.
  - Eski (kurulu, doğrulanmamış) süre filtresi bozuktu: `duration?>=X` yt-dlp'de geçersiz ("Invalid filter part"), her Spotify şarkısı filtresiz `ytsearch1`'e düşüyordu. Yedek yolda doğru sözdizimi `duration >=? X & duration <=? Y`.
  - "Can we hardtekk" denetimi (dosyadaki YouTube adresi → YouTube başlığı): en az 5 dosya kesin yanlış (Karbeyaz, Tek Başıma, Beni Hatırla, Pembe Mezarlık hepsi "Dağılmak İstiyorum"; COPS ATTACK - Sped Up yerine başka kanalın Slowed sürümü), ~10 dosya güçlü şüpheli (başka sanatçı / farklı slowed türü). Playlist bağlantısı uygulamada kayıtlı değil, dosyalar silinmedi.
- [ ] E4 FLAC'ı varsayılandan çıkar, "kaynak YouTube, kalite kazancı yok" notu
- Test: 1 şarkı indir, logdan aşama sürelerini oku; sonra 10 şarkılık liste, 1 işçi ile 2 işçiyi karşılaştır. Hata oranı artarsa tek işçiye dön. Kopya kontrolü: aynı adlı iki şarkı paralelde çift kayıt oluşturabilir.

## F. Ses katmanı (sırayla, hepsi Media3 ses zincirine dokunur)
- [~] F1 **Ses görselleştirme + kapak flip.** Telefonda test edildi (2026-12-06): çift dokunma flip iki yönde çalışıyor, 3 mod (çubuklar/halka/parçacıklar) basılı tutmayla değişiyor, duraklatınca çizim duruyor. Arka plansız hale getirildi. Test edilmeyenler: dalga modu, parçacık vuruşları (zayıf), Bluetooth gecikmesi, pil/ısı, sürükle-kapat çakışması, mono/48 kHz. Gecikme telafisi yok. Pop-up'ta kapağa çift dokununca kapak 3D döner (spring), arka yüzde canlı görselleştirme; tekrar çift dokununca geri.
  - Veri: izin gerektiren `Visualizer` yerine Media3 `AudioProcessor` (PCM kopyası, FFT). Saniyede ~30 paket: 32–64 bant, ses şiddeti, vuruş (beat) bayrağı, stereo farkı → arayüzde canvas.
  - Görsel: bas/orta/tiz bantları, dalga formu, vuruşta ışık/parçacık, stereo genişliği, tizliğe göre renk kayması; renkler kapaktan gelen tint. Modlar: Çubuklar, Halka, Dalga, Parçacıklar; basılı tutunca mod değişir, seçim hatırlanır.
  - Performans: yalnız flip açıkken ve pop-up görünürken hesapla/çiz, duraklatınca dur, 30 fps sınırı, düşük güç modu, "hareketi azalt" ayarında düz geçiş.
  - Dikkat: çift dokunma ile pop-up'ı aşağı sürükleyerek kapatma çakışmasın (zaman penceresi + hareket eşiği). Görüntü sesten 100–200 ms erken kalır, gecikme telafisi gerekir; Bluetooth'ta daha fazla.
  - Test planı: (1) kurulumdan sonra çalan şarkıda çubukların sesle birlikte oynadığını ekran kaydıyla doğrula; (2) sessiz/duraklatılmış anda çizimin durduğunu kontrol et; (3) mono, 44.1 ve 48 kHz örnek dosyalarda dene; (4) Bluetooth kulaklıkta gecikmeyi karşılaştır; (5) 10 dk çalarken pil ve ısı farkını ölç; (6) çift dokunma ile sürükleyip kapatmayı arka arkaya dene; (7) booster açıkken ve hız/pitch değişince görüntünün bozulmadığına bak.
- [ ] F2 Slowed + reverb + pitch, şarkıya özel kayıt (Media3 pitch + PresetReverb)
- [ ] F3 Equalizer + bas güçlendirme
- [ ] F4 Sessizlik atlama + şarkı başına "şuradan başla"
- [ ] F5 Düz crossfade (BPM eşleştirmeli olan G'de)
- [ ] F6 Highlight (favori kısım) işareti ve "sadece favori kısımları çal"

## G. Veri ve kütüphane
- [ ] G1 Çalma/atlama logu → canlı istatistik paneli, "Unutulanlar" rastgelesi, gerçek shuffle
- [ ] G2 Kuyruk geri al + kuyruğu playlist yap
- [ ] G3 Etiket sistemi (#gece, #spor…) ve etiket filtresiyle çalma
- [ ] G4 Remix/sped-up/live başlık kurallarıyla rastgele ve aramadan gizleme
- [ ] G5 Şarkı etiketi (ad/sanatçı/kapak) düzenleme
- [ ] G6 Playlist kaynağından otomatik güncelleme ("3 yeni şarkı var")

## H. Sözler ve analiz
- [ ] H1 Senkron söz (LRCLIB, bir kez çekip kaydet), sonra sözde arama, sonra çeviri
- [ ] H2 BPM/ton analizi → akıllı crossfade, saate göre mod, cihaza özel AutoEQ
- [ ] H3 Deneysel vokal kısma (stereo orta sönümleme)

## I. Keşfet (arama + akıştan dinleme + tanıma)
Sözleşme: `apps/mobile/src/player/discover.ts`. Java: `ViolaDiscoverPlugin`, `Discover`, `ShazamSig`, `StreamHeaders` (+ PlaybackService/ArtLoader/MainActivity/manifest küçük ekler). Arayüz: agy.
Durum anahtarı: [x] = Java yazıldı + derleniyor + ağ mantığı PC'de doğrulandı; telefonda HİÇBİRİ denenmedi.
- [x] I1 `search`: YouTube Music "şarkılar" (SongMatch innertube) önce, <5 sonuçta YouTube video araması ile tamamlanır. PC'de 4 sorgu: 0,4-1,3 sn, kare kapak (yt3/lh3 =w544). Video sonuçlarında kare kapak adresi yok → mqdefault (16:9, bantsız; arayüz `object-fit: cover` kullanmalı). Başlık gürültüsü / "- Topic" / VEVO temizleniyor, video başlığı "Sanatçı - Şarkı" ise bölünüyor.
- [x] I2 `playStream`: yt-dlp `--print url/http_headers` (visionos hızlı yolu, Downloader ile aynı sıra) → PlaybackService'e tek öğeli uzak kuyruk, mediaId = SearchResult.id, kapak+başlık bildirimde (ArtLoader https kapak indirir, kareye kırpar). PC'de: adres 2,3-2,8 sn, itag 140 m4a, aralıklı istek (seek) 206. Telefonda yt-dlp süresi ölçülmedi (Python başlangıcı nedeniyle daha uzun olabilir).
- [ ] I2a Telefonda: akış çalıyor mu, bildirimde kapak çıkıyor mu, ileri sarma, ~6 saat sonra adres süresi dolunca hata (yeniden çözme yok).
- [ ] I2b Web tarafı: getState.mediaId yerel kütüphanede olmayan bir YouTube kimliği olabilir; mini oynatıcı bunu SearchResult'tan göstermeli. Akıştan sonra yerel şarkıya geçince setQueue zaten kuyruğu yeniden kuruyor.
- [x] I3 Tanıma: mikrofon 16 kHz mono → Shazam imzası (SongRec/shazamio algoritmasının Java portu) → amp.shazam.com gayriresmî uç nokta, anahtarsız. 4 ve 8. saniyede ara deneme, 12. saniyede son deneme. PC'de gerçek ses dosyalarıyla: 2/2 şarkı 4 sn'de, gürültülü+yankılı+filtreli kopya 1'i 4 sn'de 1'i 12 sn'de tanındı; pembe gürültü → eşleşme yok. Yanıt 0,8-1,9 sn.
- [ ] I3a Telefonda: gerçek mikrofonla tanıma, izin reddi akışı, seviye olayının (~15 Hz) animasyona uygunluğu, recognizeStop.
- [ ] I3b Shazam uç noktası kırılırsa yedek: AudD (anahtar SharedPreferences'tan) — yazılmadı.
- [ ] I3c Tanıma sonucunda `url` çoğunlukla boş: Shazam yanıtında doğrudan Spotify/YouTube bağlantısı yok (ölçüldü). Arayüz "dinle/indir" için title+artist ile `search` çağırmalı.

## D. Sonra / sunucu gerektirenler
- Tauri PC sürümü, PC-telefon senkron, aynı Wi-Fi'da birlikte dinleme odası
- Zaman damgalı yorumlar, keşif sürgüleri, sample/prodüktör ağı: veri kaynağı ya da sunucu gerekir, şimdilik uymuyor
