import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { CheckIcon, CloseIcon, DownloadIcon, PlayIcon } from "@viola/ui";
import { formatTime, usePlayer } from "../../../../mobile/src/player/PlayerProvider";
import { saveCover, saveSource } from "../../../../mobile/src/player/lists";
import {
  QUALITIES,
  ViolaDownloader,
  getToolsStatus,
  installTools,
  searchSongs,
  type DlEvent,
  type Entry,
  type ListInfo,
  type Quality,
  type SearchHit,
  type ToolProgress,
  type ToolsStatus,
} from "../../downloader-desktop";

type JobState = "queued" | "running" | "done" | "exists" | "error";

type Job = Entry & {
  state: JobState;
  progress: number;
  status?: string;
  uri?: string;
  message?: string;
};

const QUALITY_KEY = "viola.dl.quality";

const SEARCH_DEBOUNCE_MS = 400;
const SEARCH_MIN_CHARS = 2;

const isLink = (text: string) => /^(https?:\/\/|spotify:)/i.test(text);
const errorText = (e: unknown, fallback: string) =>
  typeof e === "string" ? e : (e as Error)?.message || fallback;

type SearchState = { query: string; loading: boolean; hits: SearchHit[] | null; error: string | null };
const NO_SEARCH: SearchState = { query: "", loading: false, hits: null, error: null };

function loadQuality(): Quality {
  try {
    const raw = localStorage.getItem(QUALITY_KEY);
    if (!raw) return "mp3_320";
    const parsed = JSON.parse(raw) as string;
    if (QUALITIES.some((q) => q.id === parsed)) return parsed as Quality;
  } catch {
    /* yok say */
  }
  return "mp3_320";
}

function saveQuality(q: Quality) {
  try {
    localStorage.setItem(QUALITY_KEY, JSON.stringify(q));
  } catch {
    /* yok say */
  }
}

function formatBytesMb(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function statusLabel(status?: string): string {
  switch (status) {
    case "starting":
      return "Başlatılıyor";
    case "downloading":
      return "İndiriliyor";
    case "converting":
      return "Dönüştürülüyor";
    case "saving":
      return "Kaydediliyor";
    default:
      return "İndiriliyor";
  }
}

// Modül düzeyinde kuyruk: başka görünüme geçilse de indirmeler ve ilerleme kaybolmaz.
let seq = 0;
const newId = () => `${Date.now().toString(36)}${(seq++).toString(36)}`;

let jobsNow: Job[] = [];
const jobSubs = new Set<() => void>();
function setJobs(fn: (prev: Job[]) => Job[]) {
  jobsNow = fn(jobsNow);
  jobSubs.forEach((cb) => cb());
}
function subscribeJobs(cb: () => void) {
  jobSubs.add(cb);
  return () => {
    jobSubs.delete(cb);
  };
}

let listening = false;
function ensureJobListener() {
  if (listening) return;
  listening = true;
  ViolaDownloader.addListener("dl", (e: DlEvent) => {
    setJobs((js) =>
      js.map((j) => {
        if (j.id !== e.id) return j;
        if (e.type === "begin") return { ...j, state: "running", status: "starting" };
        if (e.type === "progress") {
          return { ...j, state: "running", progress: e.progress, status: e.status };
        }
        if (e.type === "done") {
          return {
            ...j,
            state: e.exists ? "exists" : "done",
            progress: 1,
            uri: e.uri || j.uri,
            status: undefined,
          };
        }
        return { ...j, state: "error", message: e.message, status: undefined };
      }),
    );
  }).catch(() => {
    listening = false;
  });
}

export function DesktopDownload() {
  const { library, playTrack, rescan } = usePlayer();
  const jobs = useSyncExternalStore(subscribeJobs, () => jobsNow);

  const [tools, setTools] = useState<ToolsStatus | null>(null);
  const [installing, setInstalling] = useState(false);
  const [toolProgress, setToolProgress] = useState<ToolProgress | null>(null);
  const [toolError, setToolError] = useState<string | null>(null);

  const [url, setUrl] = useState("");
  const [quality, setQuality] = useState<Quality>(loadQuality);
  const [resolving, setResolving] = useState(false);
  const [resolveError, setResolveError] = useState<string | null>(null);

  const [results, setResults] = useState<Entry[]>([]);
  const [listInfo, setListInfo] = useState<ListInfo | null>(null);
  const [resolvedUrl, setResolvedUrl] = useState("");
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());

  const [search, setSearch] = useState<SearchState>(NO_SEARCH);
  const searchSeq = useRef(0);
  const searchTimer = useRef<number | undefined>(undefined);

  const text = url.trim();
  const searchMode = text !== "" && !isLink(text);

  const selectAllRef = useRef<HTMLInputElement>(null);

  useEffect(ensureJobListener, []);
  useEffect(() => saveQuality(quality), [quality]);

  useEffect(() => {
    let live = true;
    getToolsStatus()
      .then((s) => {
        if (live) setTools(s);
      })
      .catch(() => {
        if (live) setTools({ ready: false, ytDlp: null, ffmpeg: null, dir: "" });
      });
    return () => {
      live = false;
    };
  }, []);

  // Her yeni arama ya da iptal sıra numarasını artırır; geç gelen eski yanıtlar yok sayılır.
  const cancelSearch = useCallback(() => {
    window.clearTimeout(searchTimer.current);
    searchSeq.current += 1;
  }, []);

  const runSearch = useCallback(
    (query: string) => {
      cancelSearch();
      const mine = searchSeq.current;
      setSearch((s) => ({ ...s, query, loading: true, error: null }));
      searchSongs(query).then(
        (hits) => {
          if (mine === searchSeq.current) setSearch({ query, loading: false, hits, error: null });
        },
        (e: unknown) => {
          if (mine !== searchSeq.current) return;
          setSearch({ query, loading: false, hits: null, error: errorText(e, "Arama yapılamadı") });
        },
      );
    },
    [cancelSearch],
  );

  useEffect(() => {
    if (!searchMode) {
      setSearch(NO_SEARCH);
      return;
    }
    if (text.length >= SEARCH_MIN_CHARS) {
      searchTimer.current = window.setTimeout(() => runSearch(text), SEARCH_DEBOUNCE_MS);
    } else {
      setSearch(NO_SEARCH);
    }
    return cancelSearch;
  }, [text, searchMode, runSearch, cancelSearch]);

  /** Arama sonucunun kuyruktaki en yeni işi (kuyruk en yeniden eskiye sıralıdır). */
  const jobByUrl = useMemo(() => {
    const map = new Map<string, Job>();
    for (const j of jobs) if (j.url && !map.has(j.url)) map.set(j.url, j);
    return map;
  }, [jobs]);

  // Biten indirmeler, kuyruk temizlense de sonuç satırında "İndirildi" kalsın.
  useEffect(() => {
    setSearch((s) => {
      const finished = (h: SearchHit) => {
        const state = h.url ? jobByUrl.get(h.url)?.state : undefined;
        return !h.exists && (state === "done" || state === "exists");
      };
      if (!s.hits?.some(finished)) return s;
      return { ...s, hits: s.hits.map((h) => (finished(h) ? { ...h, exists: true } : h)) };
    });
  }, [jobByUrl, search.hits]);

  const allSelected = results.length > 0 && selectedIds.size === results.length;
  const someSelected = selectedIds.size > 0 && selectedIds.size < results.length;

  useEffect(() => {
    if (selectAllRef.current) {
      selectAllRef.current.indeterminate = someSelected;
    }
  }, [someSelected]);

  const handleInstallTools = async () => {
    if (installing) return;
    setInstalling(true);
    setToolError(null);
    setToolProgress({ stage: "yt-dlp", progress: 0.02, downloaded: 0, total: null, message: "Hazırlanıyor" });
    try {
      const next = await installTools((ev) => setToolProgress(ev));
      setTools(next);
      setToolProgress(null);
    } catch (e) {
      setToolError(typeof e === "string" ? e : (e as Error)?.message || "Araçlar indirilemedi");
    } finally {
      setInstalling(false);
    }
  };

  const handlePaste = async () => {
    try {
      const text = (await navigator.clipboard.readText()).trim();
      if (text) {
        setUrl(text);
        setResolveError(null);
      }
    } catch {
      /* pano izni yoksa kullanıcı Ctrl+V ile yapıştırır */
    }
  };

  const handleResolve = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (searchMode) {
      runSearch(text);
      return;
    }
    const link = text;
    if (!link || resolving) return;
    setResolving(true);
    setResolveError(null);
    setResults([]);
    setListInfo(null);
    setSelectedIds(new Set());
    try {
      const r = await ViolaDownloader.resolve({ url: link });
      const entries: Entry[] = r.entries.map((item) => ({ ...item, id: newId() }));
      if (entries.length === 0) {
        throw new Error("Bu bağlantıda şarkı bulunamadı");
      }
      setResults(entries);
      setListInfo(r.list ?? null);
      setResolvedUrl(link);
      setSelectedIds(new Set(entries.map((x) => x.id)));
    } catch (err) {
      setResolveError(typeof err === "string" ? err : (err as Error)?.message || "Bağlantı çözülemedi");
    } finally {
      setResolving(false);
    }
  };

  const startDownload = useCallback(
    (entries: Entry[]) => {
      if (entries.length === 0) return;
      setJobs((prev) => [...entries.map((item) => ({ ...item, state: "queued" as const, progress: 0 })), ...prev]);
      ViolaDownloader.start({ entries, quality }).catch((err: unknown) => {
        const message = typeof err === "string" ? err : (err as Error)?.message || "İndirme başlatılamadı";
        const ids = new Set(entries.map((x) => x.id));
        setJobs((prev) =>
          prev.map((j) => (ids.has(j.id) && j.state === "queued" ? { ...j, state: "error", message } : j)),
        );
      });
    },
    [quality],
  );

  const handleStartSelected = () => {
    const picked = results.filter((r) => selectedIds.has(r.id));
    if (picked.length === 0) return;

    if (listInfo?.name) {
      if (resolvedUrl) saveSource(listInfo.name, resolvedUrl, results.length);
      if (listInfo.cover) {
        const { name, cover } = listInfo;
        saveCover(name, cover);
        ViolaDownloader.saveCover({ name, url: cover })
          .then(({ path }) => {
            if (path) saveCover(name, path);
          })
          .catch(() => {});
      }
    }

    startDownload(picked);
    setResults([]);
    setListInfo(null);
    setSelectedIds(new Set());
    setUrl("");
  };

  const handleDownloadHit = ({ videoId: _v, exists: _x, ...entry }: SearchHit) => {
    startDownload([{ ...entry, id: newId() }]);
  };

  const toggleAll = () => {
    if (allSelected) setSelectedIds(new Set());
    else setSelectedIds(new Set(results.map((r) => r.id)));
  };

  const toggleOne = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const activeCount = useMemo(
    () => jobs.filter((j) => j.state === "queued" || j.state === "running").length,
    [jobs],
  );

  const libraryIndexByUri = useMemo(() => {
    const map = new Map<string, number>();
    library.forEach((t, idx) => map.set(t.uri, idx));
    return map;
  }, [library]);

  const findTrackIndex = useCallback(
    (job: Job): number => {
      if (job.uri) {
        const exact = libraryIndexByUri.get(job.uri);
        if (exact !== undefined) return exact;
      }
      const normTitle = job.title.trim().toLowerCase();
      const normArtist = job.artist.trim().toLowerCase();
      return library.findIndex(
        (t) =>
          t.title.trim().toLowerCase() === normTitle &&
          (!normArtist || t.artist.trim().toLowerCase() === normArtist),
      );
    },
    [library, libraryIndexByUri],
  );

  const activeQualityMeta = QUALITIES.find((q) => q.id === quality) ?? QUALITIES[1];

  return (
    <div className="viola-page mx-auto flex w-full max-w-[920px] flex-col gap-7 px-6 pb-14 pt-7 lg:px-9">
      <header className="border-b border-white/[0.06] pb-5">
        <h1 className="font-display text-[26px] font-bold tracking-[-0.025em] text-viola-text">
          İndir
        </h1>
        <p className="mt-1 text-[12.5px] text-[#7e7d87]">
          Yalnızca hakkına sahip olduğun içerik için kullan.
        </p>
      </header>

      {tools === null ? (
        <p className="text-[13px] text-[#8c8a96]">İndirme araçları kontrol ediliyor…</p>
      ) : !tools.ready ? (
        <section
          aria-label="İndirme araçları kurulumu"
          className="flex flex-col gap-4 rounded-xl border border-white/[0.08] bg-[#141418] p-5"
        >
          <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
            <div className="min-w-0">
              <p className="text-[14.5px] font-medium text-viola-text">
                İndirme araçları gerekli (yaklaşık 130 MB)
              </p>
              <p className="mt-1 text-[12.5px] text-[#8c8a96]">
                yt-dlp ve ffmpeg uygulama klasörüne bir kez indirilir.
              </p>
            </div>
            <button
              type="button"
              disabled={installing}
              onClick={() => void handleInstallTools()}
              className="viola-press flex h-9 shrink-0 items-center justify-center gap-2 rounded-lg bg-viola-primary px-4 text-[13px] font-semibold text-white transition-colors hover:bg-[#b10ec7] disabled:opacity-45"
            >
              <DownloadIcon width={15} height={15} />
              <span>{installing ? "İndiriliyor…" : "İndir"}</span>
            </button>
          </div>

          {installing && toolProgress && (
            <div className="flex flex-col gap-2" aria-live="polite">
              <div className="flex items-center justify-between gap-3 text-[12px] text-[#a1a0aa]">
                <span className="truncate">{toolProgress.message || "İndiriliyor"}</span>
                <span className="viola-tabular shrink-0 text-[#8c8a96]">
                  {toolProgress.downloaded > 0
                    ? toolProgress.total
                      ? `${formatBytesMb(toolProgress.downloaded)} / ${formatBytesMb(toolProgress.total)}`
                      : formatBytesMb(toolProgress.downloaded)
                    : `%${Math.round(toolProgress.progress * 100)}`}
                </span>
              </div>
              <div className="h-1.5 overflow-hidden rounded-full bg-white/[0.08]">
                <div
                  className="viola-dl-bar h-full origin-left bg-viola-primary"
                  style={{ transform: `scaleX(${Math.max(0.02, Math.min(1, toolProgress.progress))})` }}
                />
              </div>
            </div>
          )}

          {toolError && (
            <p role="alert" className="text-[12.5px] text-red-400">
              {toolError}
            </p>
          )}
        </section>
      ) : (
        <>
          {/* Bağlantı ve kalite */}
          <section className="flex flex-col gap-4">
            <form onSubmit={(e) => void handleResolve(e)} className="flex items-center gap-2">
              <div className="flex h-10 min-w-0 flex-1 items-center rounded-lg border border-white/[0.09] bg-[#16161a] pr-1.5 focus-within:border-viola-primary">
                <input
                  type="text"
                  value={url}
                  onChange={(e) => {
                    setUrl(e.target.value);
                    if (resolveError) setResolveError(null);
                  }}
                  placeholder="Şarkı adı yaz ya da YouTube / Spotify bağlantısı yapıştır"
                  aria-label="Şarkı adı veya müzik bağlantısı"
                  autoComplete="off"
                  spellCheck={false}
                  className="h-full min-w-0 flex-1 bg-transparent px-3 text-[13.5px] text-viola-text placeholder:text-[#72717b] focus:outline-none"
                />
                {url ? (
                  <button
                    type="button"
                    aria-label="Temizle"
                    onClick={() => {
                      setUrl("");
                      setResolveError(null);
                    }}
                    className="viola-press flex h-7 w-7 items-center justify-center rounded-md text-[#8c8a96] hover:bg-white/[0.06] hover:text-viola-text"
                  >
                    <CloseIcon width={14} height={14} />
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => void handlePaste()}
                    className="viola-press rounded-md px-2.5 py-1 text-[12px] font-medium text-[#a1a0aa] transition-colors hover:bg-white/[0.06] hover:text-viola-text"
                  >
                    Yapıştır
                  </button>
                )}
              </div>

              <button
                type="submit"
                disabled={!text || (!searchMode && resolving)}
                className="viola-press h-10 shrink-0 rounded-lg bg-viola-primary px-4 text-[13px] font-semibold text-white transition-colors hover:bg-[#b10ec7] disabled:opacity-40"
              >
                {searchMode ? "Ara" : resolving ? "Aranıyor…" : "Bul"}
              </button>
            </form>

            {resolveError && (
              <p role="alert" className="text-[13px] text-red-400">
                {resolveError}
              </p>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-1.5" role="radiogroup" aria-label="İndirme kalitesi">
                {QUALITIES.map((q) => {
                  const active = quality === q.id;
                  return (
                    <button
                      key={q.id}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      onClick={() => setQuality(q.id)}
                      className={`viola-press h-8 rounded-lg px-3 text-[12.5px] font-medium transition-colors ${
                        active
                          ? "bg-viola-primary text-white"
                          : "border border-white/[0.08] bg-[#151519] text-[#a1a0aa] hover:text-viola-text"
                      }`}
                    >
                      {q.label}
                    </button>
                  );
                })}
              </div>
              <span className="text-[12px] text-[#7e7d87]">{activeQualityMeta.hint}</span>
            </div>
          </section>

          {/* İsimle arama sonuçları */}
          {searchMode && (search.loading || search.error || search.hits) && (
            <section aria-label="Arama sonuçları" aria-busy={search.loading} className="flex flex-col gap-3">
              {search.error ? (
                <div className="flex items-center justify-between gap-3">
                  <p role="alert" className="min-w-0 text-[13px] text-red-400">
                    {search.error}
                  </p>
                  <button
                    type="button"
                    onClick={() => runSearch(text)}
                    className="viola-press h-8 shrink-0 rounded-lg border border-white/[0.1] px-3 text-[12px] font-medium text-viola-text transition-colors hover:bg-white/[0.06]"
                  >
                    Tekrar dene
                  </button>
                </div>
              ) : (
                <p role="status" className="viola-tabular truncate text-[12.5px] text-[#8c8a96]">
                  {search.loading
                    ? "Aranıyor…"
                    : search.hits?.length
                      ? `“${search.query}” için ${search.hits.length} sonuç`
                      : `“${search.query}” için sonuç bulunamadı. Sanatçı adını da ekleyip dene.`}
                </p>
              )}

              {!!search.hits?.length && (
                <ul
                  className={`divide-y divide-white/[0.06] border-y border-white/[0.06] transition-opacity ${
                    search.loading ? "opacity-50" : ""
                  }`}
                >
                  {search.hits.map((h) => (
                    <SearchRow
                      key={h.videoId}
                      hit={h}
                      job={h.url ? jobByUrl.get(h.url) : undefined}
                      onDownload={() => handleDownloadHit(h)}
                    />
                  ))}
                </ul>
              )}
            </section>
          )}

          {/* Çözülen sonuç listesi */}
          {!searchMode && results.length > 0 && (
            <section aria-label="Bulunan şarkılar" className="flex flex-col gap-3">
              {listInfo?.name && (
                <div className="flex items-center gap-3.5 pb-1">
                  {listInfo.cover ? (
                    <img
                      src={listInfo.cover}
                      alt=""
                      className="h-12 w-12 shrink-0 rounded-lg object-cover bg-[#18181d]"
                    />
                  ) : (
                    <div className="h-12 w-12 shrink-0 rounded-lg bg-[#18181d]" />
                  )}
                  <div className="min-w-0">
                    <h2 className="truncate font-display text-[17px] font-semibold text-viola-text">
                      {listInfo.name}
                    </h2>
                    <p className="viola-tabular text-[12.5px] text-[#8c8a96]">
                      {results.length} şarkı
                    </p>
                  </div>
                </div>
              )}

              <div className="flex items-center justify-between gap-3">
                <label className="flex cursor-pointer items-center gap-2.5 text-[13px] font-medium text-[#c5c3ce]">
                  <input
                    ref={selectAllRef}
                    type="checkbox"
                    checked={allSelected}
                    onChange={toggleAll}
                    className="h-4 w-4 accent-[#9e00b3]"
                  />
                  <span>Hepsini seç</span>
                  <span className="viola-tabular text-[12px] text-[#7e7d87]">
                    ({selectedIds.size}/{results.length})
                  </span>
                </label>

                <button
                  type="button"
                  disabled={selectedIds.size === 0}
                  onClick={handleStartSelected}
                  className="viola-press flex h-9 items-center gap-2 rounded-lg bg-viola-primary px-4 text-[13px] font-semibold text-white transition-colors hover:bg-[#b10ec7] disabled:opacity-40"
                >
                  <DownloadIcon width={15} height={15} />
                  <span>
                    {selectedIds.size > 1 ? `İndir (${selectedIds.size})` : "İndir"}
                  </span>
                </button>
              </div>

              <ul className="divide-y divide-white/[0.06] border-y border-white/[0.06]">
                {results.map((item) => {
                  const checked = selectedIds.has(item.id);
                  return (
                    <li key={item.id}>
                      <label className="flex cursor-pointer items-center gap-3 py-2.5 transition-colors hover:bg-white/[0.02]">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleOne(item.id)}
                          className="h-4 w-4 shrink-0 accent-[#9e00b3]"
                        />
                        {item.cover ? (
                          <img
                            src={item.cover}
                            alt=""
                            loading="lazy"
                            className="h-10 w-10 shrink-0 rounded-md object-cover bg-[#18181d]"
                          />
                        ) : (
                          <div className="h-10 w-10 shrink-0 rounded-md bg-[#18181d]" />
                        )}
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-[13.5px] font-medium text-viola-text">
                            {item.title}
                          </p>
                          <p className="truncate text-[12px] text-[#8c8a96]">
                            {item.artist || "—"}
                          </p>
                        </div>
                        <span className="viola-tabular shrink-0 text-[12px] text-[#7e7d87]">
                          {item.durationMs > 0 ? formatTime(item.durationMs) : "—"}
                        </span>
                      </label>
                    </li>
                  );
                })}
              </ul>
            </section>
          )}

          {/* İndirme kuyruğu */}
          {jobs.length > 0 && (
            <section aria-label="İndirme kuyruğu" className="flex flex-col gap-3">
              <div className="flex items-center justify-between gap-3">
                <h2 className="font-display text-[15px] font-semibold text-viola-text">
                  Kuyruk
                  {activeCount > 0 && (
                    <span className="viola-tabular ml-2 text-[12.5px] font-normal text-[#8c8a96]">
                      {activeCount} sürüyor
                    </span>
                  )}
                </h2>
                <button
                  type="button"
                  onClick={() => {
                    if (activeCount > 0) {
                      void ViolaDownloader.cancel();
                      setJobs((prev) =>
                        prev.filter((j) => j.state !== "queued" && j.state !== "running"),
                      );
                    } else {
                      setJobs(() => []);
                    }
                  }}
                  className="viola-press rounded-md px-2.5 py-1 text-[12.5px] font-medium text-[#8c8a96] transition-colors hover:bg-white/[0.06] hover:text-viola-text"
                >
                  {activeCount > 0 ? "İptal et" : "Temizle"}
                </button>
              </div>

              <ul className="divide-y divide-white/[0.06] border-y border-white/[0.06]">
                {jobs.map((j) => {
                  const libIdx = j.state === "done" || j.state === "exists" ? findTrackIndex(j) : -1;
                  return (
                    <li key={j.id} className="flex flex-col gap-2 py-3">
                      <div className="flex items-center gap-3">
                        {j.cover ? (
                          <img
                            src={j.cover}
                            alt=""
                            className="h-10 w-10 shrink-0 rounded-md object-cover bg-[#18181d]"
                          />
                        ) : (
                          <div className="h-10 w-10 shrink-0 rounded-md bg-[#18181d]" />
                        )}
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-[13.5px] font-medium text-viola-text">
                            {j.title}
                          </p>
                          <p className="truncate text-[12px] text-[#8c8a96]">
                            {j.artist || "—"}
                            {j.playlist ? ` · ${j.playlist}` : ""}
                          </p>
                        </div>

                        <div className="flex shrink-0 items-center gap-2.5">
                          {j.state === "queued" && (
                            <span className="text-[12px] text-[#7e7d87]">Sırada</span>
                          )}
                          {j.state === "running" && (
                            <span className="viola-tabular text-[12px] text-[#a1a0aa]">
                              {statusLabel(j.status)} · %{Math.round(j.progress * 100)}
                            </span>
                          )}
                          {(j.state === "done" || j.state === "exists") && (
                            <>
                              <span className="flex items-center gap-1 text-[12px] text-[#8c8a96]">
                                <CheckIcon width={14} height={14} className="text-[#d55be6]" />
                                <span>{j.state === "exists" ? "Zaten var" : "İndi"}</span>
                              </span>
                              <button
                                type="button"
                                onClick={() => {
                                  if (libIdx >= 0) playTrack(libIdx);
                                  else rescan();
                                }}
                                className="viola-press flex h-8 items-center gap-1.5 rounded-lg border border-white/[0.1] bg-white/[0.04] px-3 text-[12px] font-medium text-viola-text transition-colors hover:bg-white/[0.08]"
                              >
                                <PlayIcon width={12} height={12} />
                                <span>{libIdx >= 0 ? "Kütüphanede çal" : "Kütüphaneyi yenile"}</span>
                              </button>
                            </>
                          )}
                          {j.state === "error" && (
                            <button
                              type="button"
                              onClick={() => {
                                const { state: _s, progress: _p, status: _st, uri: _u, message: _m, ...entry } = j;
                                setJobs((prev) => prev.filter((x) => x.id !== j.id));
                                startDownload([{ ...entry, id: newId() }]);
                              }}
                              className="viola-press h-8 rounded-lg border border-white/[0.1] px-3 text-[12px] font-medium text-viola-text transition-colors hover:bg-white/[0.06]"
                            >
                              Tekrar dene
                            </button>
                          )}
                        </div>
                      </div>

                      {j.state === "running" && (
                        <div className="h-[3px] overflow-hidden rounded-full bg-white/[0.08]">
                          <div
                            className="viola-dl-bar h-full origin-left bg-viola-primary"
                            style={{ transform: `scaleX(${Math.max(0.02, Math.min(1, j.progress))})` }}
                          />
                        </div>
                      )}

                      {j.state === "error" && j.message && (
                        <p className="text-[12px] text-red-400">{j.message}</p>
                      )}
                    </li>
                  );
                })}
              </ul>
            </section>
          )}
        </>
      )}
    </div>
  );
}

function SearchRow({ hit, job, onDownload }: { hit: SearchHit; job?: Job; onDownload: () => void }) {
  const [coverFailed, setCoverFailed] = useState(false);
  const active = job?.state === "queued" || job?.state === "running";
  return (
    <li className="flex items-center gap-3 py-2.5">
      {hit.cover && !coverFailed ? (
        <img
          src={hit.cover}
          alt=""
          loading="lazy"
          referrerPolicy="no-referrer"
          onError={() => setCoverFailed(true)}
          className="h-10 w-10 shrink-0 rounded-md object-cover bg-[#18181d]"
        />
      ) : (
        <div className="h-10 w-10 shrink-0 rounded-md bg-[#18181d]" />
      )}
      <div className="min-w-0 flex-1">
        <p className="truncate text-[13.5px] font-medium text-viola-text">{hit.title}</p>
        <p className="truncate text-[12px] text-[#8c8a96]">
          {hit.artist || "—"}
          {hit.album ? ` · ${hit.album}` : ""}
        </p>
      </div>
      <span className="viola-tabular shrink-0 text-[12px] text-[#7e7d87]">
        {hit.durationMs > 0 ? formatTime(hit.durationMs) : "—"}
      </span>
      <div className="flex w-[104px] shrink-0 justify-end">
        {active ? (
          <span className="viola-tabular text-[12px] text-[#a1a0aa]">
            {job.state === "queued" ? "Sırada" : `İndiriliyor · %${Math.round(job.progress * 100)}`}
          </span>
        ) : hit.exists ? (
          <span className="flex items-center gap-1 text-[12px] text-[#8c8a96]">
            <CheckIcon width={14} height={14} className="text-[#d55be6]" />
            <span>İndirildi</span>
          </span>
        ) : (
          <button
            type="button"
            aria-label={`İndir: ${hit.title}`}
            title={job?.state === "error" ? job.message : undefined}
            onClick={onDownload}
            className="viola-press flex h-8 items-center gap-1.5 rounded-lg border border-white/[0.1] bg-white/[0.04] px-3 text-[12px] font-medium text-viola-text transition-colors hover:bg-white/[0.08]"
          >
            <DownloadIcon width={13} height={13} />
            <span>{job?.state === "error" ? "Tekrar dene" : "İndir"}</span>
          </button>
        )}
      </div>
    </li>
  );
}
