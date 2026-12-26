import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./desktop.css";
import { DesktopApp } from "./shell/DesktopApp";
import { initPresence } from "./presence-desktop";

initPresence(); // telefonla tek oynatıcı: durum, kumanda ve çıkış seçimi

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <DesktopApp />
  </StrictMode>,
);
