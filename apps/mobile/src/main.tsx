import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { initPresence } from "./player/presence";
import { startAutoSync } from "./player/syncClient";
import "./index.css";

startAutoSync(); // eşleşmişse bilgisayarla beğeni/playlist eşitler
initPresence(); // bilgisayarla tek oynatıcı: durum, kumanda ve çıkış seçimi
createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
