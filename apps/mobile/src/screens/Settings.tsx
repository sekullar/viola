import { useEffect, useState } from "react";
import { ViolaPlayer } from "../player/native";
import { useNavigate } from "react-router-dom";
import { Button, ChevronDownIcon, Slider, Switch, defaultMotion, overshootPercent } from "@viola/ui";
import { useSettings } from "../settings";
import { VIZ_AUTO_KEY, VIZ_BASS_KEY, VIZ_COMP_KEY, VIZ_DELAY_KEY, VIZ_PUNCH_KEY, loadVizAuto, loadVizBass, loadVizComp, loadVizDelay, loadVizPunch } from "../components/Visualizer";
import { SyncCard } from "../components/SyncCard";
import { ViolaSync } from "../player/syncClient";
import { loadFade, loadNormalize, saveFade, saveNormalize } from "../player/PlayerProvider";

const FADE_OPTIONS = [0, 3, 5, 8, 12];

/** Sheet animasyonunun küçük önizlemesi: gerçek oynatıcıyla aynı süre ve eğriyi kullanır. */
function SheetPreview() {
  const [open, setOpen] = useState(false);
  return (
    <div>
      <div className="relative h-40 overflow-hidden rounded-viola-card border border-viola-border bg-viola-surface">
        <div
          className="absolute inset-x-6 bottom-0 top-8 rounded-t-viola-sheet bg-gradient-to-b from-viola-art-2 to-viola-art-1"
          style={{
            transform: open ? "translateY(0)" : "translateY(105%)",
            transitionProperty: "transform",
            transitionDuration: open ? "var(--dur-sheet-open)" : "var(--dur-sheet-close)",
            transitionTimingFunction: open ? "var(--ease-spring)" : "var(--ease-out-strong)",
            willChange: "transform",
          }}
        />
      </div>
      <Button className="mt-3 !py-3" variant="ghost" onClick={() => setOpen((o) => !o)}>
        {open ? "Kapat" : "Aç"} (önizleme)
      </Button>
    </div>
  );
}

export function Settings() {
  const navigate = useNavigate();
  const { devMode, setDevMode, motion, setMotion, resetMotion } = useSettings();
  const [fade, setFade] = useState(loadFade);
  const [norm, setNorm] = useState(loadNormalize);
  const [vizDelay, setVizDelay] = useState(loadVizDelay);
  const [vizAuto, setVizAuto] = useState(loadVizAuto);
  const [vizPunch, setVizPunch] = useState(loadVizPunch);
  const [vizComp, setVizComp] = useState(loadVizComp);
  const [vizBass, setVizBass] = useState(loadVizBass);
  const [measured, setMeasured] = useState(-1);
  const [ctl, setCtl] = useState({ enabled: false, paired: false });
  const [pcStream, setPcStream] = useState(true);
  useEffect(() => {
    void ViolaSync.pcStream().then((r) => setPcStream(r.enabled)).catch(() => {});
    void ViolaPlayer.vizLead().then((r) => setMeasured(r.lead)).catch(() => {});
    void ViolaPlayer.getControl().then(setCtl).catch(() => {});
  }, []);
  const peak = overshootPercent(motion.damping, motion.stiffness);

  return (
    <div className="flex flex-col px-5 pb-8 pt-[calc(var(--viola-safe-top)+1rem)]">
      <header className="mb-6 flex items-center gap-2">
        <button aria-label="Geri" onClick={() => navigate(-1)} className="viola-press -ml-2 p-2 text-viola-muted">
          <ChevronDownIcon width={28} height={28} className="rotate-90" />
        </button>
        <h1 className="font-display text-2xl font-bold tracking-tight">Ayarlar</h1>
      </header>

      <section className="rounded-viola-card border border-viola-border bg-viola-surface p-4">
        <div className="flex items-center justify-between gap-4">
          <div>
            <p className="font-medium">Geliştirici modu</p>
            <p className="mt-0.5 text-xs text-viola-dim">Deneysel ayarları gösterir.</p>
          </div>
          <Switch label="Geliştirici modu" checked={devMode} onChange={setDevMode} />
        </div>
      </section>

      <SyncCard />

      <section className="mt-4 rounded-viola-card border border-viola-border bg-viola-surface p-4">
        <div className="flex items-center justify-between gap-4">
          <div>
            <p className="font-medium">Bilgisayardan akış</p>
            <p className="mt-0.5 text-xs text-viola-dim">
              Telefonda olmayan şarkılar bilgisayardan seçilince aynı Wi-Fi üzerinden çalar. Telefona kaydedilmez, mobil veri kullanılmaz.
            </p>
          </div>
          <Switch
            label="Bilgisayardan akış"
            checked={pcStream}
            onChange={(v) => {
              setPcStream(v);
              void ViolaSync.pcStream({ enabled: v }).then((r) => setPcStream(r.enabled)).catch(() => {});
            }}
          />
        </div>
      </section>

      <section className="mt-4 rounded-viola-card border border-viola-border bg-viola-surface p-4">
        <p className="font-medium">Yumuşak geçiş</p>
        <p className="mt-0.5 text-xs text-viola-dim">Şarkı bitmeden son saniyelerde sonraki şarkı yavaşça girer; biri kısılırken diğeri açılır.</p>
        <div className="mt-3 flex gap-2" role="radiogroup" aria-label="Yumuşak geçiş süresi">
          {FADE_OPTIONS.map((s) => (
            <button
              key={s}
              role="radio"
              aria-checked={fade === s}
              onClick={() => {
                setFade(s);
                saveFade(s);
              }}
              className={`viola-press min-h-11 flex-1 rounded-viola-control text-sm font-semibold ${fade === s ? "bg-viola-primary text-white" : "bg-viola-bg text-viola-muted"}`}
            >
              {s === 0 ? "Kapalı" : `${s} sn`}
            </button>
          ))}
        </div>
      </section>

      <section className="mt-4 rounded-viola-card border border-viola-border bg-viola-surface p-4">
        <div className="flex items-center justify-between gap-4">
          <div>
            <p className="font-medium">Ses seviyesi dengeleme</p>
            <p className="mt-0.5 text-xs text-viola-dim">Çok yüksek şarkıları kısar, şarkılar arası ses farkını azaltır. Her şarkı ilk çalışında ölçülür.</p>
          </div>
          <Switch
            label="Ses seviyesi dengeleme"
            checked={norm}
            onChange={(v) => {
              setNorm(v);
              saveNormalize(v);
            }}
          />
        </div>
      </section>

      <section className="mt-4 rounded-viola-card border border-viola-border bg-viola-surface p-4">
        <div className="mb-4 flex items-center justify-between gap-4">
          <div>
            <p className="font-medium">Gecikmeyi otomatik ayarla</p>
            <p className="mt-0.5 text-xs text-viola-dim">
              {measured >= 0 ? `Ölçülen ses gecikmesi: ${Math.round(measured)} ms.` : "Henüz ölçülmedi; bir şarkı çalıp birkaç saniye bekleyin."} Kulaklık ya da hoparlör fark etmez.
            </p>
          </div>
          <Switch
            label="Gecikmeyi otomatik ayarla"
            checked={vizAuto}
            onChange={(v) => {
              setVizAuto(v);
              try {
                localStorage.setItem(VIZ_AUTO_KEY, v ? "1" : "0");
              } catch {
                /* yok say */
              }
            }}
          />
        </div>
        <div className="mb-4 flex items-center justify-between gap-4">
          <div>
            <p className="font-medium">Karşıt renk</p>
            <p className="mt-0.5 text-xs text-viola-dim">Görselleştirme, albüm renginin tam tersi tonda çizilir. Kapalıyken sabit mor.</p>
          </div>
          <Switch
            label="Karşıt renk"
            checked={vizComp}
            onChange={(v) => {
              setVizComp(v);
              try {
                localStorage.setItem(VIZ_COMP_KEY, v ? "1" : "0");
              } catch {
                /* yok say */
              }
            }}
          />
        </div>
        <Slider
          label="Bas vurgusu"
          value={Math.round(vizBass * 100)}
          min={0}
          max={150}
          step={10}
          unit=" %"
          hint="Bas bantlarının ve vuruşun ne kadar öne çıktığı. Sakin şarkılarda kendiliğinden azalır."
          onChange={(v) => {
            setVizBass(v / 100);
            try {
              localStorage.setItem(VIZ_BASS_KEY, String(v / 100));
            } catch {
              /* yok say */
            }
          }}
        />
        <div className="h-4" />
        <Slider
          label="Vuruş hareketi"
          value={Math.round(vizPunch * 100)}
          min={0}
          max={150}
          step={10}
          unit=" %"
          hint="Efektin vuruşta ne kadar zıpladığı. Sakin şarkılarda zaten kendiliğinden azalır."
          onChange={(v) => {
            setVizPunch(v / 100);
            try {
              localStorage.setItem(VIZ_PUNCH_KEY, String(v / 100));
            } catch {
              /* yok say */
            }
          }}
        />
        <div className="h-4" />
        <Slider
          label="Görselleştirme gecikmesi (elle)"
          value={vizDelay}
          min={0}
          max={600}
          step={20}
          unit=" ms"
          hint="Efekt sesten önce geliyorsa artırın, sonra kalıyorsa azaltın. Kulaklıkta genelde daha yüksek gerekir."
          onChange={(v) => {
            setVizDelay(v);
            try {
              localStorage.setItem(VIZ_DELAY_KEY, String(v));
            } catch {
              /* yok say */
            }
          }}
        />
      </section>

      <section className="mt-4 rounded-viola-card border border-viola-border bg-viola-surface p-4">
        <div className="flex items-center justify-between gap-4">
          <div>
            <p className="font-medium">Dış kontrol (Sentinel)</p>
            <p className="mt-0.5 text-xs text-viola-dim">
              {ctl.paired
                ? "Sentinel eşleşti: şarkı arayıp çalabilir, listeleri çalabilir ve oynatmayı yönetebilir."
                : "Eşleşme yok. Sentinel istek gönderince bildirimden izin verirsiniz."}
            </p>
          </div>
          <Switch
            label="Dış kontrol"
            checked={ctl.enabled}
            onChange={(v) => {
              void ViolaPlayer.setControl({ enabled: v }).then(setCtl).catch(() => {});
            }}
          />
        </div>
        {ctl.paired && (
          <button
            onClick={() => void ViolaPlayer.resetControl().then(setCtl).catch(() => {})}
            className="viola-press mt-3 min-h-11 rounded-viola-control bg-viola-bg px-4 text-sm font-semibold text-viola-muted"
          >
            Eşleşmeyi sıfırla
          </button>
        )}
      </section>

      {devMode && (
        <section className="mt-6">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="font-display text-xl font-bold tracking-tight">Animasyon</h2>
            <button onClick={resetMotion} className="viola-press text-xs font-medium tracking-widest text-viola-dim">
              SIFIRLA
            </button>
          </div>

          <SheetPreview />

          <div className="mt-6 flex flex-col gap-6">
            <Slider
              label="Oynatıcı açılış süresi"
              value={motion.sheetOpenMs}
              min={300}
              max={1800}
              step={50}
              unit=" ms"
              hint={`Varsayılan ${defaultMotion.sheetOpenMs} ms`}
              onChange={(v) => setMotion({ sheetOpenMs: v })}
            />
            <Slider
              label="Oynatıcı kapanış süresi"
              value={motion.sheetCloseMs}
              min={200}
              max={1200}
              step={50}
              unit=" ms"
              hint={`Varsayılan ${defaultMotion.sheetCloseMs} ms`}
              onChange={(v) => setMotion({ sheetCloseMs: v })}
            />
            <Slider
              label="Buton geri dönüş süresi"
              value={motion.pressMs}
              min={200}
              max={1400}
              step={50}
              unit=" ms"
              hint={`Varsayılan ${defaultMotion.pressMs} ms`}
              onChange={(v) => setMotion({ pressMs: v })}
            />
            <Slider
              label="Arka sayfa küçülmesi"
              value={motion.bgScale}
              min={0}
              max={0.15}
              step={0.01}
              hint="Oynatıcı açılırken arkadaki sayfanın ne kadar küçüleceği (0 = küçülmez)"
              onChange={(v) => setMotion({ bgScale: v })}
            />
            <Slider
              label="Sayfa geçiş süresi"
              value={motion.pageMs}
              min={150}
              max={1000}
              step={50}
              unit=" ms"
              hint="Sekme değişimi ve liste öğelerinin giriş süresi"
              onChange={(v) => setMotion({ pageMs: v })}
            />
            <Slider
              label="Arka plan kararması"
              value={motion.scrim}
              min={0}
              max={0.9}
              step={0.05}
              hint="Oynatıcı açılırken arka planın ne kadar kararacağı (0 = karartma yok)"
              onChange={(v) => setMotion({ scrim: v })}
            />
            <Slider
              label="Sönümleme"
              value={motion.damping}
              min={0.5}
              max={0.99}
              step={0.01}
              hint={`Düşük = daha çok yaylanır · şu an yaklaşık %${peak.toFixed(1)} aşıyor`}
              onChange={(v) => setMotion({ damping: v })}
            />
            <Slider
              label="Sertlik"
              value={motion.stiffness}
              min={4}
              max={24}
              step={0.5}
              hint="Yüksek = süre içinde daha erken yerine oturur"
              onChange={(v) => setMotion({ stiffness: v })}
            />
          </div>
        </section>
      )}
    </div>
  );
}
