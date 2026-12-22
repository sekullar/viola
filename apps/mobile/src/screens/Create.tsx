import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { ChevronDownIcon, ListIcon, PlusSmallIcon } from "@viola/ui";
import { useTrackMenu } from "../components/TrackMenu";
import { createList, useUserLists } from "../player/userData";

/** Oluştur sekmesi: kendi playlist'ini yap. Şarkıları sonra her şarkının üç nokta menüsünden eklersin. */
export function Create() {
  const navigate = useNavigate();
  const lists = useUserLists();
  const { toast } = useTrackMenu();
  const [name, setName] = useState("");

  const create = () => {
    const n = createList(name);
    if (!n) {
      toast(name.trim() ? "Bu adda bir liste zaten var" : "Bir ad yaz");
      return;
    }
    setName("");
    navigate(`/playlist/${encodeURIComponent(n)}`);
  };

  return (
    <div className="flex flex-col px-5 pb-8 pt-[calc(var(--viola-safe-top)+1rem)]">
      <h1 className="mb-1 font-display text-3xl font-bold tracking-tight">Oluştur</h1>
      <p className="mb-5 text-sm text-viola-dim">Kendi playlist'ini yap; şarkıları üç nokta menüsünden eklersin.</p>

      <div className="mb-6 flex gap-2">
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && create()}
          placeholder="Playlist adı"
          maxLength={60}
          className="min-w-0 flex-1 rounded-viola-card border border-viola-border bg-viola-surface px-4 py-3 text-[15px] outline-none focus:border-viola-primary"
        />
        <button
          aria-label="Oluştur"
          onClick={create}
          disabled={!name.trim()}
          className="viola-press flex w-14 items-center justify-center rounded-viola-card bg-viola-primary disabled:opacity-40"
        >
          <PlusSmallIcon />
        </button>
      </div>

      <h2 className="mb-2 font-display text-lg font-bold">Playlist'lerin</h2>
      {Object.keys(lists).length === 0 ? (
        <p className="py-6 text-center text-sm text-viola-muted">Henüz kendi playlist'in yok.</p>
      ) : (
        Object.entries(lists).map(([n, keys]) => (
          <button
            key={n}
            onClick={() => navigate(`/playlist/${encodeURIComponent(n)}`)}
            className="viola-press flex w-full items-center gap-3 rounded-viola-card py-2.5 text-left"
          >
            <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-viola-art-1 to-viola-art-2">
              <ListIcon width={20} height={20} />
            </div>
            <div className="min-w-0 flex-1">
              <p className="truncate font-semibold">{n}</p>
              <p className="text-xs text-viola-muted">{keys.length} şarkı</p>
            </div>
            <ChevronDownIcon width={20} height={20} className="-rotate-90 text-viola-dim" />
          </button>
        ))
      )}
    </div>
  );
}
