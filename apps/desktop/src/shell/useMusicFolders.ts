import { useCallback, useEffect, useRef, useState } from "react";
import { addMusicFolder, getMusicFolders, removeMusicFolder } from "../native-desktop";
import { usePlayer } from "../../../mobile/src/player/PlayerProvider";
import { useTrackMenu } from "../../../mobile/src/components/TrackMenu";

type FolderState = {
  folders: string[];
  isDefault: boolean;
};

/** Kütüphane klasörlerini okur, ekler/kaldırır ve tarama durumunu yönetir. */
export function useMusicFolders() {
  const { library, rescan } = usePlayer();
  const { toast } = useTrackMenu();
  const [state, setState] = useState<FolderState>({ folders: [], isDefault: true });
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [scanning, setScanning] = useState(false);

  const scanTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const scanStartRef = useRef(0);
  const prevLibraryRef = useRef(library);
  const mountedRef = useRef(true);

  const clearScanTimer = () => {
    if (scanTimerRef.current) {
      clearTimeout(scanTimerRef.current);
      scanTimerRef.current = undefined;
    }
  };

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      clearScanTimer();
    };
  }, []);

  const refreshFolders = useCallback(async () => {
    try {
      const next = await getMusicFolders();
      if (mountedRef.current) {
        setState(next);
        setLoaded(true);
      }
    } catch {
      if (mountedRef.current) setLoaded(true);
    }
  }, []);

  useEffect(() => {
    void refreshFolders();
  }, [refreshFolders]);

  // Kütüphane güncellenince kısa bir görünürlük sonrası tarama göstergesini kapat.
  useEffect(() => {
    const changed = prevLibraryRef.current !== library;
    prevLibraryRef.current = library;
    if (!scanning || !changed) return;
    const elapsed = Date.now() - scanStartRef.current;
    const remaining = Math.max(0, 450 - elapsed);
    clearScanTimer();
    scanTimerRef.current = setTimeout(() => {
      if (mountedRef.current) setScanning(false);
    }, remaining);
  }, [library, scanning]);

  const startRescan = useCallback(() => {
    scanStartRef.current = Date.now();
    setScanning(true);
    rescan();
    clearScanTimer();
    scanTimerRef.current = setTimeout(() => {
      if (mountedRef.current) setScanning(false);
    }, 1100);
  }, [rescan]);

  const handleAddFolder = useCallback(async () => {
    if (busy) return;
    setBusy(true);
    try {
      const added = await addMusicFolder();
      if (!added) return;
      await refreshFolders();
      startRescan();
    } catch {
      toast("Klasör eklenemedi");
    } finally {
      if (mountedRef.current) setBusy(false);
    }
  }, [busy, refreshFolders, startRescan, toast]);

  const handleRemoveFolder = useCallback(
    async (path: string) => {
      if (busy) return;
      setBusy(true);
      try {
        await removeMusicFolder(path);
        await refreshFolders();
        startRescan();
      } catch {
        toast("Klasör kaldırılamadı");
      } finally {
        if (mountedRef.current) setBusy(false);
      }
    },
    [busy, refreshFolders, startRescan, toast],
  );

  return {
    folders: state.folders,
    isDefault: state.isDefault,
    loaded,
    busy,
    scanning,
    addFolder: handleAddFolder,
    removeFolder: handleRemoveFolder,
    triggerRescan: startRescan,
  };
}
