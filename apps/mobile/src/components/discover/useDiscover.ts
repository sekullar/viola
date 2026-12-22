import { useCallback, useEffect, useRef, useState } from "react";
import { Capacitor } from "@capacitor/core";
import {
  ViolaDiscover,
  type RecognizeEvent,
  type RecognizeResult,
  type SearchResult,
} from "../../player/discover";
import { usePlayer } from "../../player/PlayerProvider";
import { rememberRemote } from "../../player/remoteNow";

export type SearchStatus = "idle" | "loading" | "done" | "error";

export type RecognizePhase =
  | "idle"
  | "listening"
  | "processing"
  | "result"
  | "none"
  | "denied"
  | "error";

/** Bağlantı mı? `http://` veya `https://` ile başlıyorsa mevcut link çözme akışı çalışır. */
export function isHttpLink(value: string): boolean {
  return /^https?:\/\//i.test(value.trim());
}

/** YouTube bağlantısından video kimliğini ayıklar (varsa). */
function extractYouTubeId(url?: string): string | null {
  if (!url) return null;
  const m = url.match(/(?:v=|youtu\.be\/|shorts\/|embed\/)([A-Za-z0-9_-]{11})/);
  return m ? m[1] : null;
}

function isYouTubeUrl(url?: string): boolean {
  return Boolean(url && /^https?:\/\/(www\.|m\.|music\.)?(youtube\.com|youtu\.be)\//i.test(url.trim()));
}

function isPermissionError(err: unknown): boolean {
  if (!err) return false;
  const obj = err as { code?: string; message?: string };
  if (obj.code === "PERMISSION_DENIED") return true;
  const msg = typeof err === "string" ? err : obj.message ?? "";
  return /permission|izin|denied|reddedildi|mikrofon/i.test(msg);
}

function isUnimplementedError(err: unknown): boolean {
  if (!err) return false;
  const obj = err as { code?: string; message?: string };
  if (obj.code === "UNIMPLEMENTED") return true;
  const msg = typeof err === "string" ? err : obj.message ?? "";
  return /not implemented|unimplemented/i.test(msg);
}

function clamp01(v: number): number {
  if (!Number.isFinite(v)) return 0;
  return Math.min(1, Math.max(0, v));
}

function foldTr(s: string): string {
  return s
    .toLocaleLowerCase("tr")
    .replace(/ı/g, "i")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
}

function mockCover(a: string, b: string, glyph: string): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="${a}"/><stop offset="100%" stop-color="${b}"/></linearGradient></defs><rect width="120" height="120" fill="url(#g)"/><text x="60" y="72" text-anchor="middle" font-family="sans-serif" font-weight="700" font-size="38" fill="rgba(255,255,255,0.85)">${glyph}</text></svg>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

const MOCK_RESULTS: SearchResult[] = [
  {
    id: "dQw4w9WgXc1",
    title: "Senden Daha Güzel",
    artist: "Duman",
    durationMs: 229_000,
    cover: mockCover("#4a0a60", "#9e00b3", "D"),
    url: "https://www.youtube.com/watch?v=dQw4w9WgXc1",
  },
  {
    id: "mVk8p2QrTs2",
    title: "Antidepresan",
    artist: "Mabel Matiz, Mert Demir",
    durationMs: 201_000,
    cover: mockCover("#2b0d42", "#7b1fa2", "M"),
    url: "https://www.youtube.com/watch?v=mVk8p2QrTs2",
  },
  {
    id: "tRk5n9WxYp3",
    title: "Kuzu Kuzu",
    artist: "Tarkan",
    durationMs: 234_000,
    cover: mockCover("#5a1070", "#c2185b", "T"),
    url: "https://www.youtube.com/watch?v=tRk5n9WxYp3",
  },
  {
    id: "sZn3c7LpKm4",
    title: "Gülümse",
    artist: "Sezen Aksu",
    durationMs: 263_000,
    cover: mockCover("#311044", "#8e24aa", "S"),
    url: "https://www.youtube.com/watch?v=sZn3c7LpKm4",
  },
  {
    id: "mVo6b4HzJn5",
    title: "Cambaz",
    artist: "Mor ve Ötesi",
    durationMs: 232_000,
    cover: mockCover("#1c0a2a", "#6b0079", "M"),
    url: "https://www.youtube.com/watch?v=mVo6b4HzJn5",
  },
  {
    id: "tEo9f1WqDv6",
    title: "Papatya",
    artist: "Teoman",
    durationMs: 247_000,
    cover: mockCover("#3b0c52", "#9c27b0", "T"),
    url: "https://www.youtube.com/watch?v=tEo9f1WqDv6",
  },
  {
    id: "wKd2h8NsRx7",
    title: "Blinding Lights",
    artist: "The Weeknd",
    durationMs: 200_000,
    cover: mockCover("#42073a", "#b0006d", "W"),
    url: "https://www.youtube.com/watch?v=wKd2h8NsRx7",
  },
  {
    id: "mNg4j6CvLp8",
    title: "Cevapsız Sorular",
    artist: "maNga",
    durationMs: 271_000,
    cover: mockCover("#220b34", "#7e1294", "m"),
    url: "https://www.youtube.com/watch?v=mNg4j6CvLp8",
  },
];

function detectMockMode(): boolean {
  if (typeof window !== "undefined") {
    const params = new URLSearchParams(window.location.search);
    if (params.get("mock") === "1") return true;
  }
  return !Capacitor.isPluginAvailable("ViolaDiscover");
}

function mockRecognizeScenario(): "result" | "none" | "denied" | "error" {
  if (typeof window === "undefined") return "result";
  const v = new URLSearchParams(window.location.search).get("mockRecognize");
  if (v === "none" || v === "denied" || v === "error") return v;
  return "result";
}

function mockSearchQuery(query: string, limit: number): Promise<SearchResult[]> {
  return new Promise((resolve, reject) => {
    const delay = 320;
    setTimeout(() => {
      const folded = foldTr(query.trim());
      if (folded === "hata" || folded === "error") {
        reject(new Error("Arama servisine ulaşılamadı. Bağlantını kontrol et."));
        return;
      }
      if (folded === "yok" || folded === "bos") {
        resolve([]);
        return;
      }
      const words = folded.split(/\s+/).filter(Boolean);
      const matched = MOCK_RESULTS.filter((r) => {
        const hay = foldTr(`${r.title} ${r.artist}`);
        return words.every((w) => hay.includes(w));
      });
      resolve(matched.slice(0, limit));
    }, delay);
  });
}

/** Kullanıcının "Hareketi azalt" tercihini izler (CSS + JS animasyonlarını sadeleştirmek için). */
export function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(() =>
    typeof window !== "undefined" && typeof window.matchMedia === "function"
      ? window.matchMedia("(prefers-reduced-motion: reduce)").matches
      : false,
  );

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const onChange = (e: MediaQueryListEvent) => setReduced(e.matches);
    setReduced(mq.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);

  return reduced;
}

const DEBOUNCE_MS = 450;
const DEFAULT_LIMIT = 15;

/**
 * Arama, akıştan önizleme/çalma ve Shazam benzeri şarkı tanıma için tek kanca.
 * `ViolaDiscover` eklentisini çağırır; `?mock=1` ya da eklenti yoksa (tarayıcı) sahte veriye düşer.
 */
export function useDiscover(rawInput: string) {
  const { mediaId: playerMediaId, playing: playerPlaying, toggle: playerToggle } = usePlayer();
  const [mockMode, setMockMode] = useState<boolean>(detectMockMode);
  const mockModeRef = useRef(mockMode);
  mockModeRef.current = mockMode;

  // --- Arama durumu ---
  const [searchStatus, setSearchStatus] = useState<SearchStatus>("idle");
  const [results, setResults] = useState<SearchResult[]>([]);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [searchedQuery, setSearchedQuery] = useState("");
  const searchSeq = useRef(0);
  const debounceTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // --- Akıştan çalma durumu (native modda usePlayer kaynak alınır; mock modda yerel durum tutulur) ---
  const [mockPlayingId, setMockPlayingId] = useState<string | null>(null);
  const [mockIsPlaying, setMockIsPlaying] = useState(false);
  const [loadingStreamId, setLoadingStreamId] = useState<string | null>(null);
  const [streamError, setStreamError] = useState<string | null>(null);

  const playingId = mockMode ? mockPlayingId : playerMediaId || null;
  const isStreamPlaying = mockMode ? mockIsPlaying : playerPlaying;

  // --- Şarkı tanıma durumu ---
  const [recognizePhase, setRecognizePhase] = useState<RecognizePhase>("idle");
  const [recognizeLevel, setRecognizeLevel] = useState(0);
  const [recognizeResult, setRecognizeResult] = useState<RecognizeResult | null>(null);
  const [recognizeError, setRecognizeError] = useState<string | null>(null);

  const recSeq = useRef(0);
  const recListener = useRef<Promise<{ remove: () => Promise<void> }> | null>(null);
  const mockTimers = useRef<ReturnType<typeof setTimeout>[]>([]);
  const mockInterval = useRef<ReturnType<typeof setInterval> | null>(null);
  const mockPickIdx = useRef(0);

  const performSearch = useCallback(async (query: string, limit = DEFAULT_LIMIT): Promise<SearchResult[]> => {
    if (mockModeRef.current) return mockSearchQuery(query, limit);
    try {
      const res = await ViolaDiscover.search({ query, limit });
      return res.results;
    } catch (err) {
      if (isUnimplementedError(err)) {
        mockModeRef.current = true;
        setMockMode(true);
        return mockSearchQuery(query, limit);
      }
      throw err;
    }
  }, []);

  const runSearch = useCallback(
    async (raw: string) => {
      const q = raw.trim();
      if (!q || isHttpLink(q)) {
        searchSeq.current += 1;
        setSearchStatus("idle");
        setResults([]);
        setSearchError(null);
        setSearchedQuery("");
        return;
      }
      const seq = ++searchSeq.current;
      setSearchStatus("loading");
      setSearchError(null);
      try {
        const list = await performSearch(q, DEFAULT_LIMIT);
        if (seq !== searchSeq.current) return;
        setResults(list);
        setSearchedQuery(q);
        setSearchStatus("done");
        // İlk 2 sonucun akış adresini arka planda çöz: "Oynat" anında başlasın.
        if (!mockModeRef.current && list.length > 0) {
          const ids = list.slice(0, 2).map((r) => r.id);
          void Promise.resolve()
            .then(() => ViolaDiscover.prefetch({ ids }))
            .catch(() => {});
        }
      } catch (err) {
        if (seq !== searchSeq.current) return;
        const message = (err as { message?: string })?.message ?? "Arama sırasında bir hata oluştu";
        setSearchError(message);
        setSearchedQuery(q);
        setSearchStatus("error");
      }
    },
    [performSearch],
  );

  // Yazarken ~450 ms gecikmeyle otomatik arama; link yapıştırılırsa veya boşalırsa arama kapanır.
  useEffect(() => {
    if (debounceTimer.current !== null) {
      clearTimeout(debounceTimer.current);
      debounceTimer.current = null;
    }
    const trimmed = rawInput.trim();
    if (!trimmed || isHttpLink(trimmed) || trimmed.length < 2) {
      searchSeq.current += 1;
      setSearchStatus("idle");
      setResults([]);
      setSearchError(null);
      setSearchedQuery("");
      return;
    }
    debounceTimer.current = setTimeout(() => {
      debounceTimer.current = null;
      void runSearch(trimmed);
    }, DEBOUNCE_MS);
    return () => {
      if (debounceTimer.current !== null) {
        clearTimeout(debounceTimer.current);
        debounceTimer.current = null;
      }
    };
  }, [rawInput, runSearch]);

  const searchNow = useCallback(() => {
    if (debounceTimer.current !== null) {
      clearTimeout(debounceTimer.current);
      debounceTimer.current = null;
    }
    const trimmed = rawInput.trim();
    if (!trimmed || isHttpLink(trimmed)) return;
    void runSearch(trimmed);
  }, [rawInput, runSearch]);

  const playResult = useCallback(
    async (result: SearchResult) => {
      setStreamError(null);

      // Aynı şarkı zaten aktifse duraklat/devam ettir.
      if (playingId === result.id) {
        if (mockModeRef.current) {
          setMockIsPlaying((p) => !p);
        } else {
          playerToggle();
        }
        return;
      }

      setLoadingStreamId(result.id);
      try {
        if (mockModeRef.current) {
          await new Promise((r) => setTimeout(r, 260));
          setMockPlayingId(result.id);
          setMockIsPlaying(true);
        } else {
          try {
            rememberRemote(result);
            await ViolaDiscover.playStream({ result });
          } catch (err) {
            if (isUnimplementedError(err)) {
              mockModeRef.current = true;
              setMockMode(true);
              setMockPlayingId(result.id);
              setMockIsPlaying(true);
            } else {
              throw err;
            }
          }
        }
      } catch (err) {
        const message = (err as { message?: string })?.message ?? "Şarkı akıştan oynatılamadı";
        setStreamError(message);
      } finally {
        setLoadingStreamId((cur) => (cur === result.id ? null : cur));
      }
    },
    [playingId, playerToggle],
  );

  /** Tanınan şarkıyı oynatmak/indirmek için YouTube SearchResult'a dönüştürür (gerekirse ilk eşleşmeyi arar). */
  const resolveRecognizedToSearch = useCallback(
    async (rec: RecognizeResult): Promise<SearchResult | null> => {
      if (isYouTubeUrl(rec.url) && rec.url) {
        const id = extractYouTubeId(rec.url) ?? `rec_${Date.now().toString(36)}`;
        return {
          id,
          title: rec.title,
          artist: rec.artist,
          durationMs: 0,
          cover: rec.cover ?? "",
          url: rec.url,
        };
      }
      try {
        const found = await performSearch(`${rec.artist} ${rec.title}`, 1);
        if (found[0]) {
          return {
            ...found[0],
            cover: rec.cover || found[0].cover,
          };
        }
      } catch {
        /* arama başarısız olursa aşağıda yedek kontrol edilir */
      }
      return null;
    },
    [performSearch],
  );

  // --- Şarkı tanıma yardımcıları ---
  const clearMockTimers = useCallback(() => {
    mockTimers.current.forEach(clearTimeout);
    mockTimers.current = [];
    if (mockInterval.current !== null) {
      clearInterval(mockInterval.current);
      mockInterval.current = null;
    }
  }, []);

  const detachRecognizeListener = useCallback(() => {
    const sub = recListener.current;
    recListener.current = null;
    if (sub) {
      sub.then((h) => h.remove()).catch(() => {});
    }
  }, []);

  const stopRecognize = useCallback(() => {
    recSeq.current += 1;
    clearMockTimers();
    detachRecognizeListener();
    setRecognizeLevel(0);
    if (!mockModeRef.current) {
      ViolaDiscover.recognizeStop().catch(() => {});
    }
    setRecognizePhase((p) => (p === "listening" || p === "processing" ? "idle" : p));
  }, [clearMockTimers, detachRecognizeListener]);

  const resetRecognize = useCallback(() => {
    recSeq.current += 1;
    clearMockTimers();
    detachRecognizeListener();
    setRecognizeLevel(0);
    setRecognizeResult(null);
    setRecognizeError(null);
    setRecognizePhase("idle");
    if (!mockModeRef.current) {
      ViolaDiscover.recognizeStop().catch(() => {});
    }
  }, [clearMockTimers, detachRecognizeListener]);

  const runMockRecognize = useCallback(() => {
    clearMockTimers();
    setRecognizeResult(null);
    setRecognizeError(null);

    const scenario = mockRecognizeScenario();
    if (scenario === "denied") {
      setRecognizePhase("denied");
      return;
    }

    setRecognizePhase("listening");
    let step = 0;
    mockInterval.current = setInterval(() => {
      step += 1;
      // Doğal ritimli mikrofon seviyesi simülasyonu (~15 Hz)
      const wave = 0.35 + 0.32 * Math.sin(step * 0.42) + 0.22 * Math.sin(step * 1.15);
      const jitter = (Math.random() - 0.5) * 0.16;
      setRecognizeLevel(clamp01(wave + jitter));
    }, 66);

    const t1 = setTimeout(() => {
      if (mockInterval.current !== null) {
        clearInterval(mockInterval.current);
        mockInterval.current = null;
      }
      setRecognizeLevel(0);
      setRecognizePhase("processing");
    }, 2500);

    const t2 = setTimeout(() => {
      if (scenario === "none") {
        setRecognizePhase("none");
        return;
      }
      if (scenario === "error") {
        setRecognizeError("Tanıma servisine bağlanılamadı.");
        setRecognizePhase("error");
        return;
      }
      const picked = MOCK_RESULTS[mockPickIdx.current % MOCK_RESULTS.length];
      mockPickIdx.current += 1;
      setRecognizeResult({
        title: picked.title,
        artist: picked.artist,
        album: "Örnek Albüm",
        cover: picked.cover,
        url: picked.url,
      });
      setRecognizePhase("result");
    }, 3600);

    mockTimers.current.push(t1, t2);
  }, [clearMockTimers]);

  const startRecognize = useCallback(async () => {
    const seq = ++recSeq.current;
    clearMockTimers();
    detachRecognizeListener();
    setRecognizeResult(null);
    setRecognizeError(null);
    setRecognizeLevel(0);

    if (mockModeRef.current) {
      runMockRecognize();
      return;
    }

    setRecognizePhase("listening");

    const onEvent = (e: RecognizeEvent) => {
      if (seq !== recSeq.current) return;
      if (e.type === "listening") {
        setRecognizePhase("listening");
        setRecognizeLevel(clamp01(e.level));
      } else if (e.type === "processing") {
        setRecognizeLevel(0);
        setRecognizePhase("processing");
      } else if (e.type === "result") {
        setRecognizeLevel(0);
        setRecognizeResult(e.result);
        setRecognizePhase("result");
        detachRecognizeListener();
      } else if (e.type === "none") {
        setRecognizeLevel(0);
        setRecognizePhase("none");
        detachRecognizeListener();
      } else if (e.type === "error") {
        setRecognizeLevel(0);
        if (isPermissionError(e.message)) {
          setRecognizePhase("denied");
        } else {
          setRecognizeError(e.message || "Şarkı tanınırken bir hata oluştu.");
          setRecognizePhase("error");
        }
        detachRecognizeListener();
      }
    };

    try {
      const sub = ViolaDiscover.addListener("recognize", onEvent);
      recListener.current = sub;
      await sub;
      if (seq !== recSeq.current) {
        detachRecognizeListener();
        return;
      }
      await ViolaDiscover.recognizeStart();
      if (seq !== recSeq.current) {
        ViolaDiscover.recognizeStop().catch(() => {});
      }
    } catch (err) {
      if (seq !== recSeq.current) return;
      detachRecognizeListener();
      if (isUnimplementedError(err)) {
        mockModeRef.current = true;
        setMockMode(true);
        runMockRecognize();
        return;
      }
      if (isPermissionError(err)) {
        setRecognizePhase("denied");
      } else {
        const message = (err as { message?: string })?.message ?? "Mikrofon başlatılamadı.";
        setRecognizeError(message);
        setRecognizePhase("error");
      }
    }
  }, [clearMockTimers, detachRecognizeListener, runMockRecognize]);

  // Sayfadan ayrılırken dinleyici ve zamanlayıcıları temizle.
  useEffect(() => {
    return () => {
      recSeq.current += 1;
      clearMockTimers();
      detachRecognizeListener();
      if (!mockModeRef.current) {
        ViolaDiscover.recognizeStop().catch(() => {});
      }
    };
  }, [clearMockTimers, detachRecognizeListener]);

  return {
    mockMode,
    // Arama
    searchStatus,
    results,
    searchError,
    searchedQuery,
    searchNow,
    // Akıştan oynatma
    playingId,
    isStreamPlaying,
    loadingStreamId,
    streamError,
    playResult,
    resolveRecognizedToSearch,
    // Şarkı tanıma
    recognizePhase,
    recognizeLevel,
    recognizeResult,
    recognizeError,
    startRecognize,
    stopRecognize,
    resetRecognize,
  };
}
