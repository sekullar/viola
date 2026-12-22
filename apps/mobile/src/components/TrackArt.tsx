import { useEffect, useRef, useState } from "react";
import { ViolaPlayer } from "../player/native";

/** Küçük kapaklar: uri+boyut başına bir kez çekilir. Önbellek sınırlı; en eski kayıt atılır (base64 dizeler birikmesin). */
const MAX_CACHED = 400;
const cache = new Map<string, string | null>();
const inflight = new Map<string, Promise<string | null>>();
let queue: Promise<unknown> = Promise.resolve(); // istekler sırayla gider; kaydırırken native taraf boğulmasın

function fetchArt(uri: string, size: number): Promise<string | null> {
  const key = `${size}:${uri}`;
  if (cache.has(key)) return Promise.resolve(cache.get(key) ?? null);
  const hit = inflight.get(key);
  if (hit) return hit;
  const p = (queue = queue.then(() =>
    ViolaPlayer.getCover({ uri, size })
      .then((r) => r.cover ?? null)
      .catch(() => null),
  )) as Promise<string | null>;
  const done = p.then((v) => {
    cache.set(key, v);
    if (cache.size > MAX_CACHED) cache.delete(cache.keys().next().value!);
    inflight.delete(key);
    return v;
  });
  inflight.set(key, done);
  return done;
}

type Props = { uri: string; size?: number; className?: string; fade?: boolean };

/** Şarkı kapağı. Ekrana yaklaşınca yüklenir; kapak yoksa mor gradyan kutu kalır. */
export function TrackArt({ uri, size = 128, className = "h-11 w-11", fade = false }: Props) {
  const key = `${size}:${uri}`;
  const box = useRef<HTMLDivElement>(null);
  const imgRef = useRef<HTMLImageElement>(null);
  // Kapak, hangi şarkıya ait olduğuyla birlikte tutulur; uri değişirse eski kapak gösterilmez.
  const [art, setArt] = useState<{ key: string; src: string | null }>(() => ({ key, src: cache.get(key) ?? null }));
  const src = art.key === key ? art.src : (cache.get(key) ?? null);
  // Önbellekte/ilk state'te src zaten hazırsa ilk render'da animasyonsuz data-loaded olsun (geri dönüşte titreme olmasın).
  const [loadedKey, setLoadedKey] = useState<string | null>(() => (fade && cache.get(key) ? key : null));
  const isLoaded = !fade || loadedKey === key || (art.key !== key && Boolean(cache.get(key)));

  useEffect(() => {
    const el = box.current;
    if (!el || src) return;
    let live = true;
    const io = new IntersectionObserver(
      (entries) => {
        if (!entries.some((e) => e.isIntersecting)) return;
        io.disconnect();
        void fetchArt(uri, size).then((v) => live && v && setArt({ key: `${size}:${uri}`, src: v }));
      },
      { rootMargin: "300px" },
    );
    io.observe(el);
    return () => {
      live = false;
      io.disconnect();
    };
  }, [uri, size, src]);

  // onLoad kaçarsa (img.complete zaten true ise) görsel gizli kalmasın.
  useEffect(() => {
    if (!fade || !src || isLoaded) return;
    const img = imgRef.current;
    if (!img || !img.complete || img.naturalWidth === 0) return;
    const raf = window.requestAnimationFrame(() => setLoadedKey(key));
    return () => window.cancelAnimationFrame(raf);
  }, [fade, src, isLoaded, key]);

  return (
    <div ref={box} className={`${className} shrink-0 overflow-hidden rounded-lg bg-gradient-to-br from-viola-art-1 to-viola-art-2`}>
      {src && (
        <img
          ref={fade ? imgRef : undefined}
          src={src}
          alt=""
          draggable={false}
          decoding="async"
          data-loaded={fade && isLoaded ? "" : undefined}
          onLoad={fade ? () => setLoadedKey(key) : undefined}
          className={fade ? "home-art-fade h-full w-full object-cover" : "h-full w-full object-cover"}
        />
      )}
    </div>
  );
}
