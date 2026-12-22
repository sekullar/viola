import { useState } from "react";
import { Slider, Switch } from "@viola/ui";
import {
  VIZ_AUTO_KEY,
  VIZ_BASS_KEY,
  VIZ_COMP_KEY,
  VIZ_DELAY_KEY,
  VIZ_PUNCH_KEY,
  loadVizAuto,
  loadVizBass,
  loadVizComp,
  loadVizDelay,
  loadVizPunch,
} from "../../../../mobile/src/components/Visualizer";
import {
  loadFade,
  loadNormalize,
  saveFade,
  saveNormalize,
  usePlayer,
} from "../../../../mobile/src/player/PlayerProvider";
import { FolderPlusIcon } from "../icons";
import { useMusicFolders } from "../useMusicFolders";
import { getCloseToTray, setCloseToTray } from "../../native-desktop";
import { PhoneSyncSection } from "../components/PhoneSyncSection";

const FADE_OPTIONS = [0, 3, 5, 8, 12];

export function DesktopSettings() {
  const { library } = usePlayer();
  const { folders, isDefault, busy, scanning, addFolder, removeFolder } = useMusicFolders();

  const [fade, setFade] = useState(loadFade);
  const [norm, setNorm] = useState(loadNormalize);
  const [closeToTray, setCloseToTrayState] = useState(getCloseToTray);
  const [vizDelay, setVizDelay] = useState(loadVizDelay);
  const [vizAuto, setVizAuto] = useState(loadVizAuto);
  const [vizPunch, setVizPunch] = useState(loadVizPunch);
  const [vizComp, setVizComp] = useState(loadVizComp);
  const [vizBass, setVizBass] = useState(loadVizBass);

  const writeLs = (key: string, val: string) => {
    try {
      localStorage.setItem(key, val);
    } catch {
      /* yok say */
    }
  };

  const showingDefault = isDefault || folders.length === 0;

  return (
    <div className="viola-page mx-auto flex w-full max-w-[760px] flex-col gap-9 px-6 pb-14 pt-7 lg:px-9">
      <header className="border-b border-white/[0.06] pb-5">
        <h1 className="font-display text-[26px] font-bold tracking-[-0.025em] text-viola-text">
          Ayarlar
        </h1>
      </header>

      {/* Müzik klasörleri */}
      <section className="flex flex-col gap-4">
        <div className="flex items-baseline justify-between gap-4">
          <h2 className="font-display text-[15px] font-semibold text-viola-text">Müzik klasörleri</h2>
          <span className="viola-tabular text-[12.5px] text-[#8c8a96]">
            {scanning ? "Taranıyor…" : `${library.length} şarkı`}
          </span>
        </div>

        <ul className="divide-y divide-white/[0.06] border-y border-white/[0.06]">
          {showingDefault ? (
            <li
              title={folders[0]}
              className="flex h-11 items-center justify-between gap-3 text-[13.5px] text-[#a1a0aa]"
            >
              <span className="min-w-0 truncate">Müzik klasörü (varsayılan)</span>
            </li>
          ) : (
            folders.map((folder) => (
              <li
                key={folder}
                className="flex min-h-11 items-center justify-between gap-3 py-2 text-[13.5px]"
              >
                <span
                  data-selectable
                  title={folder}
                  className="min-w-0 flex-1 truncate text-[#d4d2dc]"
                >
                  {folder}
                </span>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void removeFolder(folder)}
                  className="viola-press shrink-0 rounded-md px-2.5 py-1 text-[12.5px] font-medium text-[#8c8a96] transition-colors hover:bg-white/[0.06] hover:text-red-300 disabled:opacity-40"
                >
                  Kaldır
                </button>
              </li>
            ))
          )}
        </ul>

        <div>
          <button
            type="button"
            disabled={busy}
            onClick={() => void addFolder()}
            className="viola-press flex h-9 items-center gap-2 rounded-lg border border-white/[0.1] bg-white/[0.04] px-3.5 text-[13px] font-medium text-viola-text transition-colors hover:bg-white/[0.08] disabled:opacity-45"
          >
            <FolderPlusIcon width={15} height={15} />
            <span>Klasör ekle</span>
          </button>
        </div>
      </section>

      <div className="h-px bg-white/[0.06]" />

      {/* Telefon eşitleme */}
      <PhoneSyncSection />

      <div className="h-px bg-white/[0.06]" />

      {/* Pencere */}
      <section className="flex flex-col gap-5">
        <h2 className="font-display text-[15px] font-semibold text-viola-text">Pencere</h2>
        <div className="flex items-center justify-between gap-6">
          <p className="text-[14px] font-medium text-viola-text">
            Pencere kapatılınca tepsiye küçül
          </p>
          <Switch
            label="Pencere kapatılınca tepsiye küçül"
            checked={closeToTray}
            onChange={(v) => {
              setCloseToTrayState(v);
              setCloseToTray(v);
            }}
          />
        </div>
      </section>

      <div className="h-px bg-white/[0.06]" />

      {/* Oynatma */}
      <section className="flex flex-col gap-6">
        <h2 className="font-display text-[15px] font-semibold text-viola-text">Oynatma</h2>

        <div>
          <p className="text-[14px] font-medium text-viola-text">Yumuşak geçiş</p>
          <div className="mt-2.5 flex flex-wrap gap-2" role="radiogroup" aria-label="Yumuşak geçiş süresi">
            {FADE_OPTIONS.map((sec) => {
              const active = fade === sec;
              return (
                <button
                  key={sec}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  onClick={() => {
                    setFade(sec);
                    saveFade(sec);
                  }}
                  className={`viola-press h-9 min-w-[68px] rounded-lg px-3.5 text-[13px] font-medium transition-colors ${
                    active
                      ? "bg-viola-primary text-white"
                      : "border border-white/[0.08] bg-[#151519] text-[#a1a0aa] hover:text-white"
                  }`}
                >
                  {sec === 0 ? "Kapalı" : `${sec} sn`}
                </button>
              );
            })}
          </div>
        </div>

        <div className="flex items-center justify-between gap-6">
          <p className="text-[14px] font-medium text-viola-text">Ses seviyesi dengeleme</p>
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

      <div className="h-px bg-white/[0.06]" />

      {/* Görselleştirme */}
      <section className="flex flex-col gap-6">
        <h2 className="font-display text-[15px] font-semibold text-viola-text">Görselleştirme</h2>

        <div className="flex items-center justify-between gap-6">
          <p className="text-[14px] font-medium text-viola-text">Gecikmeyi otomatik ayarla</p>
          <Switch
            label="Gecikmeyi otomatik ayarla"
            checked={vizAuto}
            onChange={(v) => {
              setVizAuto(v);
              writeLs(VIZ_AUTO_KEY, v ? "1" : "0");
            }}
          />
        </div>

        <div className="flex items-center justify-between gap-6">
          <div>
            <p className="text-[14px] font-medium text-viola-text">Karşıt renk</p>
            <p className="mt-0.5 text-[12px] text-[#7e7d87]">Albüm renginin karşıtı</p>
          </div>
          <Switch
            label="Karşıt renk"
            checked={vizComp}
            onChange={(v) => {
              setVizComp(v);
              writeLs(VIZ_COMP_KEY, v ? "1" : "0");
            }}
          />
        </div>

        <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
          <Slider
            label="Bas vurgusu"
            value={Math.round(vizBass * 100)}
            min={0}
            max={150}
            step={10}
            unit=" %"
            onChange={(v) => {
              setVizBass(v / 100);
              writeLs(VIZ_BASS_KEY, String(v / 100));
            }}
          />
          <Slider
            label="Vuruş hareketi"
            value={Math.round(vizPunch * 100)}
            min={0}
            max={150}
            step={10}
            unit=" %"
            onChange={(v) => {
              setVizPunch(v / 100);
              writeLs(VIZ_PUNCH_KEY, String(v / 100));
            }}
          />
        </div>

        <Slider
          label="Elle gecikme"
          value={vizDelay}
          min={0}
          max={600}
          step={20}
          unit=" ms"
          hint="Sesten önceyse artır"
          onChange={(v) => {
            setVizDelay(v);
            writeLs(VIZ_DELAY_KEY, String(v));
          }}
        />
      </section>
    </div>
  );
}
