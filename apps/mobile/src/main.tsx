import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { startAutoSync } from "./player/syncClient";
import "./index.css";

startAutoSync(); // eşleşmişse bilgisayarla beğeni/playlist eşitler
createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
