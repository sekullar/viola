import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useSearchParams } from "react-router-dom";
import { Button, DotsVerticalIcon, Switch } from "@viola/ui";
import { useTrackMenu } from "../components/TrackMenu";
import { TrackArt } from "../components/TrackArt";
import { addRecognized } from "../player/history";
import { formatTime, usePlayer } from "../player/PlayerProvider";
import { QUALITIES, ViolaDownloader, type DlEvent, type Entry, type ListInfo, type Quality } from "../player/downloader";
import { resultToEntry, type RecognizeResult, type SearchResult } from "../player/discover";
import { coverSrc, loadCovers, saveCover, saveSource } from "../player/lists";
import { SearchBox } from "../components/discover/SearchBox";
import { ResultRow, ResultRowSkeleton } from "../components/discover/ResultRow";
import { RecognizeSheet } from "../components/discover/RecognizeSheet";
import { isHttpLink, useDiscover } from "../components/discover/useDiscover";

type Job = Entry & { state: "queued" | "running" | "done" | "exists" | "error"; progress: number; message?: string };

function load<T>(key: string, fallback: T): T {
  try {
    const v = localStorage.getItem(key);
    return v === null ? fallback : (JSON.parse(v) as T);
  } catch {
    return fallback;
  }
}
function save(key: string, v: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(v));
  } catch {
    /* yok say */
  }
}


/** Otomatik inmeyen şarkı için: kullanıcı doğru YouTube bağlantısını kendisi yapıştırır. */
function ManualLink({ onSubmit }: { onSubmit: (link: string) => void }) {
  const [open, setOpen] = useState(false);
  const [link, setLink] = useState("");
  const valid = /^https?:\/\/(www\.|m\.|music\.)?(youtube\.com|youtu\.be)\//i.test(link.trim());
  if (!open) {
    return (
      <button onClick={() => setOpen(true)} className="viola-press mt-2 text-xs font-semibold text-viola-primary">
        Elle YouTube linki ver
      </button>
    );
  }
  return (
    <div className="mt-2 flex items-center gap-2">
      <input
        value={link}
        onChange={(e) => setLink(e.target.value)}
        placeholder="YouTube linkini yapıştır"
        className="min-w-0 flex-1 rounded-lg border border-viola-border bg-viola-bg px-3 py-2 text-xs text-viola-text outline-none"
        inputMode="url"
        autoCapitalize="off"
        autoCorrect="off"
      />
      <button
        disabled={!valid}
        onClick={() => valid && onSubmit(link.trim())}
        className="viola-press shrink-0 rounded-full bg-viola-primary px-3 py-2 text-xs font-semibold text-white disabled:opacity-40"
      >
        İndir
      </button>
    </div>
  );
}

let seq = 0;
const newId = () => `${Date.now().toString(36)}${(seq++).toString(36)}`;

/*
 * İndirme listesi sayfanın dışında tutulur: indirme sürerken başka sekmeye geçilip dönülünce liste kaybolmaz,
 * aradaki ilerleme olayları da kaçmaz (native kuyruk sayfadan bağımsız çalışmaya devam eder).
 */
let jobsNow: Job[] = [];
const jobSubs = new Set<() => void>();
function setJobs(f: (js: Job[]) => Job[]) {
  jobsNow = f(jobsNow);
  jobSubs.forEach((s) => s());
}
function subscribeJobs(cb: () => void) {
  jobSubs.add(cb);
  return () => void jobSubs.delete(cb);
}
let listening = false;
function listenJobs() {
  if (listening) return;
  listening = true;
  ViolaDownloader.addListener("dl", (e: DlEvent) => {
    setJobs((js) =>
      js.map((j) => {
        if (j.id !== e.id) return j;
        if (e.type === "begin") return { ...j, state: "running" };
        if (e.type === "progress") return { ...j, state: "running", progress: e.progress };
        if (e.type === "done") return { ...j, state: e.exists ? "exists" : "done", progress: 1 };
        return { ...j, state: "error", message: e.message };
      }),
    );
  }).catch(() => {
    listening = false;
  });
}

/** Bağlantı yapıştır → şarkı(lar)ı çöz → indir. Çıktı: Müzik/Viola/İndirilenler (kapak, başlık, sanatçı, albüm dosyaya gömülü). */
export function Download() {
  const { library, current, mediaId, playing, playTrack } = usePlayer();
  const trackMenu = useTrackMenu();
  const [url, setUrl] = useState("");
  const [quality, setQuality] = useState<Quality>(() => load<Quality>("viola.dl.quality", "mp3_320"));
  const [autoAll, setAutoAll] = useState(() => load<boolean>("viola.dl.auto", true));
  const [resolving, setResolving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<Entry[] | null>(null);
  const [listInfo, setListInfo] = useState<ListInfo | null>(null);
  const [covers, setCovers] = useState<Record<string, string>>(loadCovers);
  const jobs = useSyncExternalStore(subscribeJobs, () => jobsNow);

  const [recent, setRecent] = useState<string[]>(() => load<string[]>("viola.dl.recent", []));
  const isLink = isHttpLink(url);
  const discover = useDiscover(url);
  const [recognizeOpen, setRecognizeOpen] = useState(false);
  const [recActionBusy, setRecActionBusy] = useState<"play" | "download" | null>(null);
  const [recFeedback, setRecFeedback] = useState<{ kind: "info" | "error"; text: string } | null>(null);
  const [resolvedRec, setResolvedRec] = useState<SearchResult | null>(null);

  useEffect(() => {
    setResolvedRec(null);
    setRecActionBusy(null);
    setRecFeedback(null);
    const r = discover.recognizeResult;
    if (r) addRecognized({ title: r.title, artist: r.artist, cover: r.cover });
  }, [discover.recognizeResult]);

  // Sonuç getiren aramalar "Son aramalar"a eklenir (en çok 8).
  useEffect(() => {
    const q = discover.searchedQuery?.trim();
    if (discover.searchStatus !== "done" || !q || discover.results.length === 0) return;
    setRecent((r) => {
      const next = [q, ...r.filter((x) => x.toLowerCase() !== q.toLowerCase())].slice(0, 8);
      save("viola.dl.recent", next);
      return next;
    });
  }, [discover.searchStatus, discover.searchedQuery, discover.results.length]);

  useEffect(() => save("viola.dl.quality", quality), [quality]);
  useEffect(() => save("viola.dl.auto", autoAll), [autoAll]);
  // Yeni inen dosyalar için kütüphane taraması PlayerProvider'da (sekmeden bağımsız).
  useEffect(listenJobs, []);

  const startDownload = useCallback(
    (entries: Entry[]) => {
      if (entries.length === 0) return;
      setJobs((js) => [...entries.map((e) => ({ ...e, state: "queued" as const, progress: 0 })), ...js]);
      ViolaDownloader.start({ entries, quality }).catch((e: { message?: string }) => {
        const message = e?.message ?? "İndirme başlatılamadı";
        setError(message);
        // Kuyruğa hiç girmeyen işler "Sırada"da asılı kalmasın.
        const ids = new Set(entries.map((x) => x.id));
        setJobs((js) => js.map((j) => (ids.has(j.id) && j.state === "queued" ? { ...j, state: "error", message } : j)));
      });
    },
    [quality],
  );

  const resolve = async (override?: string) => {
    const link = (override ?? url).trim();
    if (!link) return;
    setError(null);
    setPreview(null);
    setResolving(true);
    try {
      const r = await ViolaDownloader.resolve({ url: link });
      const entries: Entry[] = r.entries.map((e) => ({ ...e, id: newId() }));
      if (entries.length === 0) throw new Error("Bu bağlantıda şarkı bulunamadı");
      setListInfo(r.list ?? null);
      if (r.list?.name) saveSource(r.list.name, link, entries.length);
      if (r.list?.name && r.list.cover) {
        const { name, cover } = r.list;
        // Önce uzak adres kaydedilir (hemen görünsün), ardından yerel dosyaya indirilip onunla değiştirilir.
        saveCover(name, cover);
        setCovers(loadCovers());
        ViolaDownloader.saveCover({ name, url: cover })
          .then(({ path }) => {
            saveCover(name, path);
            setCovers(loadCovers());
          })
          .catch(() => {});
      }
      setUrl("");
      // Tek şarkı ya da "playlist'i direkt indir" açıksa hemen indirilir; değilse liste önizlenir.
      if (entries.length === 1 || autoAll) startDownload(entries);
      else setPreview(entries);
    } catch (e) {
      setError((e as { message?: string })?.message ?? "Bağlantı çözülemedi");
    } finally {
      setResolving(false);
    }
  };

  // Playlist sayfasındaki "Eksikleri indir": /download?url=… ile gelince bağlantı hemen çözülür; inenler atlanır.
  const [params, setParams] = useSearchParams();
  const autoUrl = useRef<string | null>(null);
  // Anasayfadan: /download?recognize=1 tanıma panelini açar, /download?q=… aramayı önceden doldurur.
  useEffect(() => {
    const q = params.get("q");
    const rec = params.get("recognize");
    if (!q && !rec) return;
    setParams({}, { replace: true });
    if (q) setUrl(q);
    if (rec) {
      setRecognizeOpen(true);
      void discover.startRecognize();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params]);

  useEffect(() => {
    const u = params.get("url");
    if (!u || autoUrl.current === u) return;
    autoUrl.current = u;
    setParams({}, { replace: true });
    void resolve(u);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params]);

  const paste = async () => {
    try {
      const t = await navigator.clipboard.readText();
      if (t) setUrl(t);
    } catch {
      /* pano izni yok: elle yapıştırılır */
    }
  };

  // İndirilenler: Viola klasöründeki şarkılar.
  const downloaded = useMemo(
    // Son indirilen en üstte (kütüphane alfabetik; çalma dizini `i` korunur)
    () =>
      library
        .map((t, i) => ({ t, i }))
        .filter(({ t }) => (t.path ?? "").includes("Viola/"))
        .sort((a, b) => (b.t.added ?? 0) - (a.t.added ?? 0)),
    [library],
  );
  // Playlist/albüm klasörlerine göre gruplar ("" = tek tek indirilenler).
  const groups = useMemo(() => {
    const m = new Map<string, typeof downloaded>();
    for (const d of downloaded) {
      const rest = (d.t.path ?? "").split("İndirilenler/")[1] ?? "";
      const folder = rest.replace(/\/$/, "");
      m.set(folder, [...(m.get(folder) ?? []), d]);
    }
    // Klasörler de en son indirilen şarkısına göre dizilir; tek tek indirilenler ("") en sonda
    const newest = (e: [string, typeof downloaded]) => Math.max(...e[1].map((d) => d.t.added ?? 0));
    return [...m.entries()].sort((a, b) => (a[0] === "" ? 1 : b[0] === "" ? -1 : newest(b) - newest(a)));
  }, [downloaded]);

  const active = jobs.filter((j) => j.state === "queued" || j.state === "running").length;

  // Arama satırlarında indirme durumunu göstermek için her URL'nin en güncel işi.
  const jobByUrl = useMemo(() => {
    const m = new Map<string, Job>();
    for (const j of jobs) {
      if (j.url && !m.has(j.url)) m.set(j.url, j);
    }
    return m;
  }, [jobs]);

  const activeStreamId = discover.mockMode ? discover.playingId : mediaId || null;
  const isStreamPlaying = discover.mockMode ? discover.isStreamPlaying : playing;
  const isPlayingRecognized = Boolean(resolvedRec && activeStreamId === resolvedRec.id && isStreamPlaying);

  const handleDownloadResult = useCallback(
    (result: SearchResult) => {
      startDownload([resultToEntry(result, newId())]);
    },
    [startDownload],
  );

  const openRecognize = useCallback(() => {
    setRecFeedback(null);
    setResolvedRec(null);
    setRecognizeOpen(true);
    void discover.startRecognize();
  }, [discover.startRecognize]);

  const closeRecognize = useCallback(() => {
    setRecognizeOpen(false);
    setRecActionBusy(null);
    setRecFeedback(null);
    discover.resetRecognize();
  }, [discover.resetRecognize]);

  const handleRecognizeStart = useCallback(() => {
    setRecFeedback(null);
    setResolvedRec(null);
    void discover.startRecognize();
  }, [discover.startRecognize]);

  const handleRecognizePlay = useCallback(
    async (rec: RecognizeResult) => {
      setRecFeedback(null);
      if (resolvedRec) {
        await discover.playResult(resolvedRec);
        return;
      }
      setRecActionBusy("play");
      try {
        const found = await discover.resolveRecognizedToSearch(rec);
        if (!found) {
          setRecFeedback({ kind: "error", text: "Bu şarkı oynatma için bulunamadı." });
          return;
        }
        setResolvedRec(found);
        await discover.playResult(found);
      } finally {
        setRecActionBusy(null);
      }
    },
    [resolvedRec, discover.playResult, discover.resolveRecognizedToSearch],
  );

  const handleRecognizeDownload = useCallback(
    async (rec: RecognizeResult) => {
      setRecFeedback(null);
      setRecActionBusy("download");
      try {
        const found = resolvedRec ?? (await discover.resolveRecognizedToSearch(rec));
        if (!found) {
          setRecFeedback({ kind: "error", text: "Bu şarkı indirme için bulunamadı." });
          return;
        }
        setResolvedRec(found);
        startDownload([resultToEntry(found, newId())]);
        setRecFeedback({ kind: "info", text: "İndirme kuyruğuna eklendi." });
      } finally {
        setRecActionBusy(null);
      }
    },
    [resolvedRec, discover.resolveRecognizedToSearch, startDownload],
  );

  return (
    <div className="flex flex-col px-5 pb-8 pt-[calc(var(--viola-safe-top)+1rem)]">
      <h1 className="mb-1 font-display text-3xl font-bold tracking-tight">İndir</h1>
      <p className="mb-5 text-sm text-viola-dim">Şarkı ara, etrafındakini tanı ya da Spotify/YouTube bağlantısı yapıştır.</p>

      <SearchBox
        value={url}
        onChange={(next) => {
          setUrl(next);
          if (error) setError(null);
        }}
        isLink={isLink}
        resolving={resolving}
        onPaste={() => void paste()}
        onResolveLink={() => void resolve()}
        onSubmitSearch={discover.searchNow}
        onOpenRecognize={openRecognize}
      />
      {error && <p className="mt-3 text-sm text-red-400">{error}</p>}
      {discover.streamError && <p className="mt-2 text-sm text-red-400">{discover.streamError}</p>}

      {!isLink && discover.searchStatus !== "idle" && (
        <section className="mt-5" aria-live="polite">
          {discover.searchStatus === "loading" && (
            <>
              <p className="mb-2 text-sm font-semibold text-viola-muted">Aranıyor…</p>
              <ul className="flex flex-col gap-2">
                <ResultRowSkeleton />
                <ResultRowSkeleton />
                <ResultRowSkeleton />
                <ResultRowSkeleton />
              </ul>
            </>
          )}

          {discover.searchStatus === "error" && (
            <div className="flex items-center justify-between gap-3 rounded-viola-card border border-red-500/30 bg-red-500/10 px-4 py-3">
              <p className="min-w-0 flex-1 text-sm text-red-300">{discover.searchError || "Arama başarısız oldu."}</p>
              <button
                type="button"
                onClick={discover.searchNow}
                className="viola-press shrink-0 rounded-full border border-viola-border bg-viola-surface px-3.5 py-1.5 text-xs font-semibold text-viola-text"
              >
                Tekrar dene
              </button>
            </div>
          )}

          {!url.trim() && recent.length > 0 && discover.searchStatus !== "loading" && (
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-semibold text-viola-muted">Son aramalar</span>
              {recent.map((q) => (
                <button
                  key={q}
                  onClick={() => setUrl(q)}
                  className="viola-press-soft rounded-full border border-viola-border bg-viola-surface px-3 py-1.5 text-xs font-semibold text-viola-text"
                >
                  {q}
                </button>
              ))}
              <button onClick={() => { setRecent([]); save("viola.dl.recent", []); }} className="text-xs text-viola-muted underline">
                Temizle
              </button>
            </div>
          )}

          {discover.searchStatus === "done" && discover.results.length === 0 && (
            <p className="rounded-viola-card border border-viola-border bg-viola-surface px-4 py-6 text-center text-sm text-viola-muted">
              "{discover.searchedQuery}" için sonuç bulunamadı.
            </p>
          )}

          {discover.searchStatus === "done" && discover.results.length > 0 && (
            <>
              <p className="mb-2 text-sm font-semibold">Arama sonuçları · {discover.results.length}</p>
              <ul className="flex flex-col gap-2">
                {discover.results.map((r, idx) => {
                  const job = jobByUrl.get(r.url);
                  const isActive = activeStreamId === r.id;
                  return (
                    <ResultRow
                      key={r.id}
                      result={r}
                      active={isActive}
                      playing={isActive && isStreamPlaying}
                      loadingStream={discover.loadingStreamId === r.id}
                      downloadState={job?.state}
                      downloadProgress={job?.progress}
                      onPlay={(res) => void discover.playResult(res)}
                      onDownload={handleDownloadResult}
                      stagger={idx < 10 ? idx : undefined}
                    />
                  );
                })}
              </ul>
            </>
          )}
        </section>
      )}

      <section className="mt-6 rounded-viola-card border border-viola-border bg-viola-surface p-4">
        <p className="mb-3 text-sm font-semibold">İndirme kalitesi</p>
        <div className="grid grid-cols-2 gap-2">
          {QUALITIES.map((q) => (
            <button
              key={q.id}
              onClick={() => setQuality(q.id)}
              className={`viola-press rounded-xl border px-3 py-2.5 text-left ${
                quality === q.id ? "border-viola-primary bg-viola-primary/15" : "border-viola-border"
              }`}
            >
              <p className="text-sm font-semibold">{q.label}</p>
              <p className="text-[11px] leading-tight text-viola-dim">{q.hint}</p>
            </button>
          ))}
        </div>
        <div className="mt-4 flex items-center gap-3">
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold">Playlist'i direkt indir</p>
            <p className="text-xs text-viola-dim">Açıkken playlist/albüm bağlantısı atınca içindeki tüm şarkılar hemen iner.</p>
          </div>
          <Switch label="Playlist'i direkt indir" checked={autoAll} onChange={setAutoAll} />
        </div>
      </section>

      {preview && (
        <section className="mt-5 rounded-viola-card border border-viola-border bg-viola-surface p-4">
          {listInfo && (
            <div className="mb-3 flex items-center gap-3">
              {listInfo.cover && <img src={listInfo.cover} alt="" className="h-14 w-14 rounded-lg object-cover" />}
              <p className="truncate text-base font-bold">{listInfo.name}</p>
            </div>
          )}
          <p className="mb-3 text-sm font-semibold">{preview.length} şarkı bulundu</p>
          <ul className="mb-3 max-h-60 overflow-y-auto">
            {preview.map((e) => (
              <li key={e.id} className="truncate py-1 text-sm text-viola-muted">
                {e.artist ? `${e.artist} – ` : ""}
                {e.title}
              </li>
            ))}
          </ul>
          <Button
            onClick={() => {
              startDownload(preview);
              setPreview(null);
            }}
          >
            Hepsini indir
          </Button>
        </section>
      )}

      {jobs.length > 0 && (
        <section className="mt-6">
          <div className="mb-2 flex items-center justify-between">
            <p className="text-sm font-semibold">İndirmeler {active > 0 ? `· ${active} sürüyor` : ""}</p>
            <button
              className="viola-press text-xs text-viola-dim"
              onClick={() => {
                if (active > 0) {
                  // Durdur: iptal edilen işler listeden kalkar ("Hata: iptal" satırları birikmesin), bitenler kalır.
                  void ViolaDownloader.cancel();
                  setJobs((js) => js.filter((j) => j.state !== "queued" && j.state !== "running"));
                } else {
                  setJobs(() => []);
                }
              }}
            >
              {active > 0 ? "Durdur" : "Temizle"}
            </button>
          </div>
          <ul className="flex flex-col gap-2">
            {jobs.map((j) => (
              <li key={j.id} className="rounded-viola-card border border-viola-border bg-viola-surface px-3 py-2.5">
                <div className="flex items-center gap-3">
                  {j.cover ? (
                    <img src={j.cover} alt="" className="h-10 w-10 shrink-0 rounded-lg object-cover" />
                  ) : (
                    <div className="h-10 w-10 shrink-0 rounded-lg bg-gradient-to-br from-viola-art-1 to-viola-art-2" />
                  )}
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold">{j.title}</p>
                    <p className="truncate text-xs text-viola-muted">{j.artist || "—"}</p>
                  </div>
                  <span className="shrink-0 text-xs text-viola-dim">
                    {j.state === "queued" && "Sırada"}
                    {j.state === "running" && `%${Math.round(j.progress * 100)}`}
                    {j.state === "done" && "✓ İndi"}
                    {j.state === "exists" && "Zaten var"}
                    {j.state === "error" && "Hata"}
                  </span>
                </div>
                {j.state === "running" && (
                  <div className="mt-2 h-[3px] overflow-hidden rounded-full bg-viola-track">
                    <div className="h-full origin-left bg-viola-primary" style={{ transform: `scaleX(${j.progress})` }} />
                  </div>
                )}
                {j.state === "error" && (
                  <div className="mt-1.5 flex items-start gap-3">
                    <p className="line-clamp-3 min-w-0 flex-1 text-[11px] text-red-400">{j.message}</p>
                    <button
                      onClick={() => {
                        const { state: _s, progress: _p, message: _m, ...entry } = j;
                        setJobs((js) => js.filter((x) => x.id !== j.id));
                        startDownload([{ ...entry, id: newId() }]);
                      }}
                      className="viola-press shrink-0 rounded-full border border-viola-border px-3 py-1 text-xs text-viola-text"
                    >
                      Tekrar dene
                    </button>
                  </div>
                )}
                {j.state === "error" && (
                  <ManualLink
                    onSubmit={(link) => {
                      // Elle verilen YouTube bağlantısı: ad/sanatçı/albüm/kapak/playlist aynı kalır, kaynak bağlantı olur.
                      const { state: _s, progress: _p, message: _m, ...entry } = j;
                      setJobs((js) => js.filter((x) => x.id !== j.id));
                      startDownload([{ ...entry, id: newId(), source: "yt", url: link, query: undefined, preview: undefined }]);
                    }}
                  />
                )}
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="mt-8">
        <p className="mb-1 text-sm font-semibold">İndirilenler</p>
        <p className="mb-2 text-xs text-viola-dim">Müzik/Viola/İndirilenler · {downloaded.length} şarkı</p>
        {downloaded.length === 0 && <p className="py-4 text-sm text-viola-muted">Henüz indirilen şarkı yok.</p>}
        {groups.map(([folder, items]) => (
          <div key={folder} className="mb-4">
            {folder && (
              <div className="mb-1 mt-3 flex items-center gap-3">
                {covers[folder] ? (
                  <img src={coverSrc(covers[folder])} alt="" className="h-12 w-12 shrink-0 rounded-lg object-cover" />
                ) : (
                  <div className="h-12 w-12 shrink-0 rounded-lg bg-gradient-to-br from-viola-art-1 to-viola-art-2" />
                )}
                <div className="min-w-0">
                  <p className="truncate text-sm font-bold">{folder}</p>
                  <p className="text-xs text-viola-dim">{items.length} şarkı</p>
                </div>
              </div>
            )}
            <ul className="flex flex-col">
              {items.map(({ t, i }) => (
                <li key={t.id} className="flex items-center">
                  <button onClick={() => playTrack(i)} className="viola-press flex min-w-0 flex-1 items-center gap-3 rounded-viola-card py-2.5 text-left">
                    <TrackArt uri={t.uri} />
                    <div className="min-w-0 flex-1">
                      <p className={`truncate text-[15px] font-semibold ${current?.id === t.id ? "text-viola-primary" : ""}`}>{t.title}</p>
                      <p className="truncate text-xs text-viola-muted">{t.artist}</p>
                    </div>
                    <span className="text-xs text-viola-dim">{formatTime(t.durationMs)}</span>
                  </button>
                  <button
                    aria-label={`${t.title} için menü`}
                    onClick={() => trackMenu.open(t, {})}
                    className="viola-press -mr-2 p-2.5 text-viola-muted"
                  >
                    <DotsVerticalIcon width={20} height={20} />
                  </button>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </section>
      <RecognizeSheet
        open={recognizeOpen}
        phase={discover.recognizePhase}
        level={discover.recognizeLevel}
        result={discover.recognizeResult}
        errorMessage={discover.recognizeError}
        actionBusy={recActionBusy}
        actionFeedback={recFeedback ?? (discover.streamError ? { kind: "error", text: discover.streamError } : null)}
        isPlayingResult={isPlayingRecognized}
        onStart={handleRecognizeStart}
        onStop={discover.stopRecognize}
        onClose={closeRecognize}
        onPlayResult={(rec) => void handleRecognizePlay(rec)}
        onDownloadResult={(rec) => void handleRecognizeDownload(rec)}
      />
    </div>
  );
}
