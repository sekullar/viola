/** Masaüstü uygulamasının HTML5 Audio tabanlı ViolaPlayer karşılığı. */
import type { LocalTrack, PlayerState, RepeatMode, ViolaPlayerPlugin, VizFrame } from "../../mobile/src/player/native";
import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { initSyncBridge } from "./sync-desktop";
import { insertEntry, moveEntry, nextIndex, removeEntry, shuffleAfterCurrent, type QueueEntry } from "./engine/queue";

export type { LocalTrack, PlayerState, RepeatMode, ViolaPlayerPlugin, VizFrame };
type Handle = { remove: () => Promise<void> };

const SAMPLE: Omit<LocalTrack, "durationMs">[] = [
  { id: "sample-1", title: "Local Forecast - Elevator", artist: "Kevin MacLeod", album: "incompetech.com (CC BY 4.0)", albumId: 0, uri: "/Local Forecast - Elevator.mp3", path: "Music/Viola/Örnek/", added: 1 },
];

// ---- Yerel kütüphane (Rust tarafı: src-tauri/src/library.rs) ----
const inTauri = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
/** Asset adresi → dosyanın gerçek yolu (kapak okuma ve silme Rust'a yol ile gider). */
const fileByUri = new Map<string, string>();
type RustTrack = { id: string; title: string; artist: string; album: string; durationMs: number; file: string; path: string; added: number };
type Folders = { folders: string[]; isDefault: boolean };

/** Kütüphane klasörleri. Hiç eklenmemişse işletim sisteminin Müzik klasörü kullanılır (isDefault). */
export const getMusicFolders = (): Promise<Folders> => (inTauri ? invoke<Folders>("get_folders") : Promise.resolve({ folders: [], isDefault: true }));
/** Klasör seçme penceresini açar; seçilen klasör yolunu ya da iptalde null döndürür. Sonrasında kütüphaneyi yeniden taramak gerekir. */
export const addMusicFolder = (): Promise<string | null> => (inTauri ? invoke<string | null>("add_folder") : Promise.resolve(null));
export const removeMusicFolder = (path: string): Promise<void> => (inTauri ? invoke<void>("remove_folder", { path }) : Promise.resolve());

function probeDuration(uri: string): Promise<number> {
  return new Promise((resolve) => {
    const a = new Audio();
    a.preload = "metadata";
    a.onloadedmetadata = () => resolve(Number.isFinite(a.duration) ? Math.round(a.duration * 1000) : 0);
    a.onerror = () => resolve(0);
    a.src = uri;
  });
}

/** Bir "ses kanalı": öğe + (Web Audio varsa) seviye dengeleme ve geçiş kazançları. Yumuşak geçiş için iki kanal sırayla kullanılır. */
type Voice = { el: HTMLAudioElement; norm?: GainNode; fade?: GainNode; meter?: AnalyserNode };
function makeEl(): HTMLAudioElement {
  const a = new Audio();
  a.preload = "auto";
  a.crossOrigin = "anonymous"; // asset adresi başka kökenden gelir; Web Audio analizi için CORS gerekli
  a.preservesPitch = true;
  return a;
}
const voices: [Voice, Voice] = [{ el: makeEl() }, { el: makeEl() }];
/** Etkin (çalan) ses öğesi; yumuşak geçişte diğer öğeyle yer değiştirir. */
let audio = voices[0].el;
const activeVoice = () => (voices[0].el === audio ? voices[0] : voices[1]);
const idleVoice = () => (voices[0].el === audio ? voices[1] : voices[0]);
type Entry = QueueEntry<LocalTrack>;
let queue: Entry[] = [];
let originalQueue: Entry[] | null = null;
let index = 0;
let lastLibrary: LocalTrack[] = [];
export function getCurrentTrack(): LocalTrack | null { return queue[index]?.track ?? null; }
/** Çalandan sonraki en çok `max` şarkı, çalma sırasıyla. */
export function getUpcomingTracks(max: number): LocalTrack[] { return queue.slice(index + 1, index + 1 + max).map((e) => e.track); }
export function getLibrarySnapshot(): LocalTrack[] { return lastLibrary; }
let shuffle = false;
let repeat: RepeatMode = 0;
let speed = 1;
let serial = 0;
let sleepAt = 0;
let sleepTimer: ReturnType<typeof setTimeout> | undefined;
let sleepFadeTimer: ReturnType<typeof setTimeout> | undefined;
let vizEnabled = false;

type EventMap = { state: PlayerState; viz: VizFrame };
const listeners: { [K in keyof EventMap]: Set<(v: EventMap[K]) => void> } = { state: new Set(), viz: new Set() };

function snapshot(): PlayerState {
  const current = queue[index]?.track;
  return {
    playing: !audio.paused && !audio.ended,
    positionMs: Math.round((audio.currentTime || 0) * 1000),
    durationMs: Number.isFinite(audio.duration) && audio.duration > 0 ? Math.round(audio.duration * 1000) : current?.durationMs ?? 0,
    index, mediaId: current?.id ?? "", hasQueue: queue.length > 0, shuffle, repeat, speed, sleepAt,
  };
}
function emit() { const state = snapshot(); listeners.state.forEach((cb) => cb(state)); }
function entry(track: LocalTrack, next = false): Entry { return { key: `q${++serial}`, track, next }; }

function setMetadata(track?: LocalTrack) {
  if (!("mediaSession" in navigator)) return;
  if (!track) { navigator.mediaSession.metadata = null; return; }
  const artwork = track.uri ? [{ src: track.uri }] : [];
  navigator.mediaSession.metadata = new MediaMetadata({ title: track.title, artist: track.artist, album: track.album, artwork });
}
function load(i: number, play: boolean, positionMs = 0) {
  cancelMix();
  const item = queue[i];
  if (!item) { audio.pause(); audio.removeAttribute("src"); audio.load(); index = 0; setMetadata(); emit(); return; }
  index = i;
  audio.src = item.track.uri;
  audio.playbackRate = speed;
  applyNorm(activeVoice(), item.track);
  setMetadata(item.track);
  if (positionMs > 0) audio.addEventListener("loadedmetadata", () => { audio.currentTime = positionMs / 1000; }, { once: true });
  if (play) void audio.play().catch((error: unknown) => console.warn("Viola: şarkı açılamadı", item.track.uri, error));
  emit();
}
function advance(play = true) {
  const to = nextIndex(index, queue.length, repeat);
  if (to >= 0) load(to, play);
  else { audio.pause(); emit(); }
}

function wire(el: HTMLAudioElement) {
  el.addEventListener("play", () => { if (el !== audio) return; void audioContext?.resume().catch(() => {}); emit(); });
  // Şarkı bitince gelen "pause" bildirilmez: ardından sıradaki başlar; yoksa karşı cihaz bir an "durdu" görür.
  el.addEventListener("pause", () => { if (el === audio && !el.ended) emit(); });
  el.addEventListener("seeked", () => { if (el === audio) emit(); });
  el.addEventListener("loadedmetadata", () => { if (el === audio) emit(); });
  el.addEventListener("ended", () => {
    if (el !== audio) return; // geçişte sönen eski öğe
    if (repeat === 1 && queue[index]) load(index, true);
    else advance(true);
  });
  el.addEventListener("error", () => {
    if (el !== audio) return;
    const failed = queue[index]?.track;
    if (!failed) return;
    console.warn("Viola: şarkı açılamadı; sıradaki şarkıya geçiliyor", failed.uri, el.error?.message ?? "bilinmeyen ses hatası");
    if (queue.length > 1) advance(true);
    else emit();
  });
}
voices.forEach((v) => wire(v.el));
setInterval(() => {
  if (!audio.paused) emit();
  normTick();
  crossfadeTick();
}, 250);

let audioContext: AudioContext | undefined;
let analyser: AnalyserNode | undefined;
let frequencyData: Float32Array<ArrayBuffer> | undefined;
let sourceConnected = false;
/** Ana çıkış kazancı (analizden sonra). Web Audio yoksa ses seviyesi öğelerin kendi `volume`'una uygulanır. */
let master: GainNode | undefined;
let outputGain = 1;
function applyOutputGain(x: number) {
  outputGain = x;
  if (master) master.gain.value = x;
  else for (const v of voices) v.el.volume = x;
}
try {
  const Ctx = window.AudioContext;
  if (Ctx) {
    audioContext = new Ctx();
    analyser = audioContext.createAnalyser();
    analyser.fftSize = 2048;
    analyser.smoothingTimeConstant = 0;
    frequencyData = new Float32Array(analyser.frequencyBinCount);
    const mixer = audioContext.createGain();
    master = audioContext.createGain();
    mixer.connect(analyser);
    analyser.connect(master);
    master.connect(audioContext.destination);
    for (const v of voices) {
      // MediaElementAudioSourceNode her öğe için yalnızca bir kez oluşturulabilir.
      const src = audioContext.createMediaElementSource(v.el);
      v.norm = audioContext.createGain();
      v.fade = audioContext.createGain();
      v.meter = audioContext.createAnalyser(); // ses seviyesi ölçümü (çıkışa bağlı değil)
      v.meter.fftSize = 2048;
      src.connect(v.meter);
      src.connect(v.norm);
      v.norm.connect(v.fade);
      v.fade.connect(mixer);
    }
    sourceConnected = true;
  }
} catch (error) { console.warn("Viola: ses analizi bu tarayıcıda kullanılamıyor", error); }

// ---- Ses seviyesi dengeleme: şarkının ilk saniyelerinde ortalama şiddet ölçülür, şarkı başına kazanç saklanır (yalnız kısma) ----
const NORM_TARGET_DB = -16;
const NORM_KEY = "viola.desktop.norm";
let normOn = true;
const normCache: Record<string, number> = (() => { try { return JSON.parse(localStorage.getItem(NORM_KEY) ?? "{}") as Record<string, number>; } catch { return {}; } })();
let measure: { id: string; sumSq: number; n: number } | null = null;
const gainFor = (db: number) => 10 ** (Math.max(-12, Math.min(0, NORM_TARGET_DB - db)) / 20);
function setNormGain(v: Voice, g: number, smooth = true) {
  if (!v.norm || !audioContext) return;
  if (smooth) v.norm.gain.setTargetAtTime(g, audioContext.currentTime, 0.4);
  else { v.norm.gain.cancelScheduledValues(0); v.norm.gain.value = g; }
}
function applyNorm(v: Voice, track: LocalTrack) {
  measure = null;
  const known = normCache[track.id];
  if (!normOn) setNormGain(v, 1, false);
  else if (known !== undefined) setNormGain(v, gainFor(known), false);
  else { setNormGain(v, 1, false); measure = { id: track.id, sumSq: 0, n: 0 }; }
}
function normTick() {
  const m = measure, v = activeVoice();
  if (!normOn || !m || !v.meter || audio.paused || queue[index]?.track.id !== m.id) return;
  const buf = new Float32Array(v.meter.fftSize);
  v.meter.getFloatTimeDomainData(buf);
  let sq = 0;
  for (const x of buf) sq += x * x;
  m.sumSq += sq / buf.length;
  m.n++;
  if (audio.currentTime < 4 || m.n < 12) return;
  measure = null;
  const rms = Math.sqrt(m.sumSq / m.n);
  if (rms < 1e-4) return; // sessiz başlangıç: ölçüm güvenilmez
  const db = 20 * Math.log10(rms);
  normCache[m.id] = db;
  try { localStorage.setItem(NORM_KEY, JSON.stringify(normCache)); } catch { /* yok say */ }
  setNormGain(v, gainFor(db));
}

// ---- Yumuşak geçiş: biten şarkının son saniyelerinde sıradaki diğer ses öğesinde başlar, eşit güç eğrisiyle karışır ----
let fadeSec = 0;
let mix: { out: Voice; timer: ReturnType<typeof setTimeout> } | null = null;
let preparedKey = "";
function setFadeGain(v: Voice, x: number) {
  if (!v.fade) return;
  v.fade.gain.cancelScheduledValues(0);
  v.fade.gain.value = x;
}
function cancelMix() {
  if (!mix) return;
  clearTimeout(mix.timer);
  mix.out.el.pause();
  setFadeGain(mix.out, 1);
  setFadeGain(activeVoice(), 1);
  mix = null;
}
function crossfadeTick() {
  if (fadeSec <= 0 || mix || !audioContext || audio.paused || repeat === 1) return;
  const dur = audio.duration;
  if (!Number.isFinite(dur) || dur <= 0) return;
  const to = nextIndex(index, queue.length, repeat);
  if (to < 0 || to === index) return;
  const rem = dur - audio.currentTime;
  const fade = Math.min(fadeSec, dur / 2);
  if (rem > fade + 4) return;
  const next = queue[to];
  const idle = idleVoice();
  if (preparedKey !== next.key) { idle.el.src = next.track.uri; idle.el.load(); preparedKey = next.key; } // önceden yükle: geçiş anında takılma olmasın
  if (rem > fade) return;
  startMix(to, Math.max(300, rem * 1000));
}
function startMix(to: number, ms: number) {
  const out = activeVoice(), inn = idleVoice(), t = audioContext!.currentTime, secs = ms / 1000;
  const n = 48, up = new Float32Array(n), down = new Float32Array(n);
  for (let i = 0; i < n; i++) { const p = i / (n - 1); up[i] = Math.sin((p * Math.PI) / 2); down[i] = Math.cos((p * Math.PI) / 2); }
  index = to;
  audio = inn.el;
  inn.el.playbackRate = speed;
  if (!master) inn.el.volume = outputGain;
  applyNorm(inn, queue[to].track);
  setMetadata(queue[to].track);
  setFadeGain(inn, 0);
  inn.fade!.gain.setValueCurveAtTime(up, t, secs);
  out.fade!.gain.cancelScheduledValues(0);
  out.fade!.gain.setValueCurveAtTime(down, t, secs);
  void inn.el.play().catch((error: unknown) => console.warn("Viola: geçişte şarkı açılamadı", error));
  mix = { out, timer: setTimeout(() => { out.el.pause(); setFadeGain(out, 1); mix = null; }, ms + 100) };
  emit();
}

const BANDS = 32;
let ref = -30;
let bassRef = -50;
let prevLow = [0, 0, 0, 0];
const fluxHistory = new Float32Array(40);
let fluxCursor = 0;
let lastBeat = 0;
let warm = 3;
function zeroFrame(): VizFrame { return { bands: Array(BANDS).fill(0), level: 0, stereo: 0, beat: false, strength: 0, bass: 0, lead: audioContext?.outputLatency ? audioContext.outputLatency * 1000 : 0 }; }
function emitViz() {
  if (!vizEnabled) return;
  if (!sourceConnected || audio.paused || !analyser || !frequencyData || !audioContext) { listeners.viz.forEach((cb) => cb(zeroFrame())); return; }
  analyser.getFloatFrequencyData(frequencyData);
  const rate = audioContext.sampleRate;
  const edges = Array.from({ length: BANDS + 1 }, (_, b) => Math.max(1, Math.round(40 * (Math.min(16000, rate / 2 - 1) / 40) ** (b / BANDS) * 2048 / rate)));
  const db = new Array<number>(BANDS);
  let frameMax = -200;
  for (let b = 0; b < BANDS; b++) {
    const start = edges[b], end = Math.min(edges[b + 1], frequencyData.length);
    let sum = 0;
    for (let k = start; k < Math.max(start + 1, end); k++) sum += 10 ** ((frequencyData[k] ?? -160) / 20);
    const magnitude = sum / Math.max(1, end - start);
    const center = Math.sqrt(edges[b] * Math.max(edges[b + 1], edges[b] + 1)) * rate / 2048;
    db[b] = 20 * Math.log10(magnitude + 1e-6) + 2.5 * Math.log2(Math.max(center, 40) / 150);
    frameMax = Math.max(frameMax, db[b]);
  }
  ref = Math.max(ref - 0.07, -30, frameMax);
  const bands = db.map((v) => Math.max(0, Math.min(1, (v - (ref - 50)) / 50)));
  let flux = 0, bassDb = -200;
  for (let i = 1; i <= 4; i++) {
    const level = frequencyData[i] ?? -160;
    flux += Math.max(0, level - prevLow[i - 1]);
    prevLow[i - 1] = level;
    bassDb = Math.max(bassDb, level);
  }
  const mean = fluxHistory.reduce((a, b) => a + b, 0) / fluxHistory.length;
  const variance = fluxHistory.reduce((a, b) => a + (b - mean) ** 2, 0) / fluxHistory.length;
  const threshold = Math.max(8, mean + 1.6 * Math.sqrt(variance));
  fluxHistory[fluxCursor] = flux;
  fluxCursor = (fluxCursor + 1) % fluxHistory.length;
  bassRef = Math.max(bassRef - 0.07, -50, bassDb);
  const bass = Math.max(0, Math.min(1, (bassDb - (bassRef - 40)) / 40));
  const now = performance.now();
  const beat = warm <= 0 && flux > threshold * 1.1 && bassDb > bassRef - 30 && now - lastBeat > 170;
  if (warm > 0) warm--;
  if (beat) lastBeat = now;
  const strength = beat ? Math.min(1, (flux / threshold - 1) * 1.5) : 0;
  const rms = analyser.getByteTimeDomainData.bind(analyser);
  const waveform = new Uint8Array(analyser.fftSize);
  rms(waveform);
  const level = Math.min(1, Math.sqrt(waveform.reduce((a, v) => a + ((v - 128) / 128) ** 2, 0) / waveform.length) * 3);
  const frame: VizFrame = { bands, level, stereo: 0, beat, strength, bass, lead: audioContext.outputLatency ? audioContext.outputLatency * 1000 : 0 };
  listeners.viz.forEach((cb) => cb(frame));
}
setInterval(emitViz, 25);

if ("mediaSession" in navigator) {
  navigator.mediaSession.setActionHandler("play", () => { void audio.play(); });
  navigator.mediaSession.setActionHandler("pause", () => audio.pause());
  navigator.mediaSession.setActionHandler("nexttrack", () => advance(true));
  navigator.mediaSession.setActionHandler("previoustrack", () => {
    if (audio.currentTime > 3 || index === 0) { audio.currentTime = 0; emit(); }
    else load(index - 1, true);
  });
}

function addListener<K extends keyof EventMap>(event: K, cb: (value: EventMap[K]) => void): Promise<Handle> {
  listeners[event].add(cb);
  return Promise.resolve({ remove: async () => { listeners[event].delete(cb); } });
}
// Kullanıcı ses seviyesi (0..1). Uyku zamanlayıcısının kısma eğrisi bununla çarpılır, böylece ikisi çakışmaz.
let userVolume = 1;
const volumeListeners = new Set<(v: number) => void>();
export function getDesktopVolume(): number { return userVolume; }
/** Ses, çubuktan ya da telefondan değişince bildirilir. */
export function subscribeDesktopVolume(cb: (v: number) => void): () => void {
  volumeListeners.add(cb);
  return () => { volumeListeners.delete(cb); };
}
export function setDesktopVolume(v: number) {
  const next = Math.max(0, Math.min(1, Number.isFinite(v) ? v : 1));
  if (next !== userVolume) { userVolume = next; volumeListeners.forEach((cb) => cb(next)); }
  if (!sleepFadeTimer) applyOutputGain(userVolume);
}

const ok = async () => {};

export const ViolaPlayer: ViolaPlayerPlugin = {
  async scanLocal() {
    if (inTauri) {
      const found = await invoke<RustTrack[]>("scan_music").catch((e: unknown) => { console.warn("Viola: tarama başarısız", e); return [] as RustTrack[]; });
      if (found.length > 0) {
        fileByUri.clear();
        const tracks = found.map((t): LocalTrack => {
          const uri = convertFileSrc(t.file);
          fileByUri.set(uri, t.file);
          return { id: t.id, title: t.title, artist: t.artist, album: t.album, durationMs: t.durationMs, albumId: 0, uri, path: t.path, added: t.added };
        });
        lastLibrary = tracks;
        return { tracks };
      }
    }
    // Klasörde müzik yoksa (ya da tarayıcıda geliştirirken) örnek şarkı gösterilir.
    const tracks: LocalTrack[] = [];
    for (const sample of SAMPLE) tracks.push({ ...sample, durationMs: await probeDuration(sample.uri) });
    lastLibrary = tracks;
    return { tracks };
  },
  async setQueue({ tracks, index: requested, play = true, positionMs = 0 }) {
    const target = tracks.length ? Math.max(0, Math.min(requested, tracks.length - 1)) : 0;
    originalQueue = tracks.map((track) => entry(track));
    queue = shuffle ? shuffleAfterCurrent(originalQueue, target) : [...originalQueue];
    if (!shuffle) originalQueue = null;
    load(target, play, positionMs);
  },
  async play() { if (queue.length) await audio.play().catch((error: unknown) => console.warn("Viola: oynatma başlatılamadı", error)); },
  async pause() { cancelMix(); audio.pause(); },
  async next() { advance(true); },
  async previous() { if (audio.currentTime > 3) { audio.currentTime = 0; emit(); } else if (index > 0) load(index - 1, true); else { audio.currentTime = 0; emit(); } },
  async seek({ positionMs }) { if (Number.isFinite(positionMs)) { cancelMix(); audio.currentTime = Math.max(0, positionMs) / 1000; } },
  setBooster: ok,
  async setFade({ seconds }) { fadeSec = Math.max(0, Math.min(12, Number.isFinite(seconds) ? seconds : 0)); if (fadeSec === 0) cancelMix(); },
  async setNormalize({ enabled }) {
    normOn = enabled;
    const cur = queue[index]?.track;
    if (cur) applyNorm(activeVoice(), cur);
  },
  async getControl() { return { enabled: false, paired: false }; },
  async setControl() { return { enabled: false, paired: false }; },
  async resetControl() { return { enabled: false, paired: false }; },
  async setShuffle({ enabled }) {
    if (enabled === shuffle) return;
    if (enabled) { originalQueue = [...queue]; queue = shuffleAfterCurrent(queue, index); }
    else if (originalQueue) { const currentKey = queue[index]?.key; queue = originalQueue; index = Math.max(0, queue.findIndex((item) => item.key === currentKey)); originalQueue = null; }
    shuffle = enabled; emit();
  },
  async setRepeat({ mode }) { repeat = mode === 1 || mode === 2 ? mode : 0; emit(); },
  async setSpeed({ speed: value }) { speed = Math.max(0.5, Math.min(2, Number.isFinite(value) ? value : 1)); for (const v of voices) { v.el.playbackRate = speed; v.el.preservesPitch = true; } emit(); },
  async setSleep({ minutes }) {
    if (sleepTimer) clearTimeout(sleepTimer);
    if (sleepFadeTimer) clearTimeout(sleepFadeTimer);
    applyOutputGain(userVolume);
    sleepTimer = undefined; sleepAt = 0;
    if (minutes > 0) {
      sleepAt = Date.now() + minutes * 60_000;
      sleepTimer = setTimeout(() => {
        sleepAt = 0; sleepTimer = undefined;
        const start = performance.now(), duration = 3000;
        const fade = () => {
          const amount = Math.min(1, (performance.now() - start) / duration);
          applyOutputGain(userVolume * (1 - amount));
          if (amount < 1) sleepFadeTimer = setTimeout(fade, 50);
          else { audio.pause(); sleepFadeTimer = undefined; applyOutputGain(userVolume); emit(); }
        };
        fade(); emit();
      }, minutes * 60_000);
    }
    emit();
  },
  async getQueue() { return { ids: queue.map((item) => item.track.id), index }; },
  async skipTo({ index: target }) { if (target >= 0 && target < queue.length) load(target, true); },
  async moveItem({ from, to }) {
    const moved = moveEntry(queue, index, from, to); queue = moved.items; index = moved.index;
    if (originalQueue) {
      const movedItem = queue[to];
      const oldAt = originalQueue.findIndex((item) => item.key === movedItem?.key);
      const before = queue[to - 1]?.key;
      const after = queue[to + 1]?.key;
      originalQueue = originalQueue.filter((item) => item.key !== movedItem?.key);
      const beforeAt = originalQueue.findIndex((item) => item.key === before);
      const afterAt = originalQueue.findIndex((item) => item.key === after);
      const insertAt = beforeAt >= 0 ? beforeAt + 1 : afterAt >= 0 ? afterAt : Math.max(0, oldAt);
      if (movedItem) originalQueue.splice(insertAt, 0, movedItem);
    }
    emit();
  },
  async removeItem({ index: at }) {
    const removedKey = queue[at]?.key;
    const removed = removeEntry(queue, index, at); queue = removed.items; index = removed.index;
    if (originalQueue) originalQueue = originalQueue.filter((item) => item.key !== removedKey);
    if (removed.removedCurrent) load(index, queue.length > 0); else emit();
  },
  async addItem({ track, next = false }) {
    const item = entry(track, next);
    const added = insertEntry(queue, index, item, next); queue = added.items; index = added.index;
    if (originalQueue) {
      if (next) {
        const currentAt = originalQueue.findIndex((candidate) => candidate.key === queue[index]?.key);
        let at = Math.max(0, currentAt + 1);
        while (at < originalQueue.length && originalQueue[at].next) at++;
        originalQueue.splice(at, 0, item);
      } else originalQueue.push(item);
    }
    if (added.items.length === 1) { originalQueue = null; load(0, false); } else emit();
  },
  async deleteTracks({ uris }) {
    if (!inTauri) return { deleted: 0 };
    const paths = uris.map((u) => fileByUri.get(u)).filter((p): p is string => !!p);
    return { deleted: paths.length ? await invoke<number>("delete_files", { paths }) : 0 };
  },
  async getState() { return snapshot(); },
  async getCover({ uri, size }) {
    const path = fileByUri.get(uri);
    if (!inTauri || !path) return {};
    const c = await invoke<{ cover: string; color: string } | null>("get_cover", { path, size }).catch(() => null);
    return c ? { cover: c.cover, color: c.color } : {};
  },
  async vizEnable({ enabled }) { vizEnabled = enabled; if (enabled) { warm = 3; } else listeners.viz.forEach((cb) => cb(zeroFrame())); },
  async vizLead() { return { lead: audioContext?.outputLatency ? audioContext.outputLatency * 1000 : 0 }; },
  aod: ok,
  addListener,
};

// ---- Sistem tepsisi (Rust tarafı: src-tauri/src/lib.rs) ----
const CLOSE_TRAY_KEY = "viola.desktop.closeToTray";
/** Pencere kapatılınca uygulama tepsiye küçülür ve müzik çalmaya devam eder (varsayılan açık). */
export function getCloseToTray(): boolean {
  try { return localStorage.getItem(CLOSE_TRAY_KEY) !== "0"; } catch { return true; }
}
export function setCloseToTray(on: boolean): void {
  try { localStorage.setItem(CLOSE_TRAY_KEY, on ? "1" : "0"); } catch { /* yok say */ }
  if (inTauri) void invoke("set_close_to_tray", { on });
}
if (inTauri) {
  void invoke("set_close_to_tray", { on: getCloseToTray() });
  void listen<string>("tray-action", (event) => {
    if (event.payload === "toggle") void (audio.paused ? ViolaPlayer.play() : ViolaPlayer.pause());
    else if (event.payload === "next") void ViolaPlayer.next();
    else if (event.payload === "previous") void ViolaPlayer.previous();
  });
}

// Hata ayıklama: localStorage "viola.debug" = "1" ise motor konsoldan erişilebilir (window.__violaPlayer). Normalde kapalı.
try {
  if (typeof window !== "undefined" && localStorage.getItem("viola.debug") === "1") { const w = window as unknown as { __violaPlayer: ViolaPlayerPlugin; __violaNorm: () => unknown }; w.__violaPlayer = ViolaPlayer; w.__violaNorm = () => ({ measure, normOn, normCache, vol: outputGain, ct: audio.currentTime, paused: audio.paused }); }
} catch { /* yok say */ }

// Telefonla eşitleme köprüsü: gelen `sync` isteklerini beğeni/playlist birleştirme katmanına bağlar (Rust sunucusu: src-tauri/src/sync.rs).
initSyncBridge();
