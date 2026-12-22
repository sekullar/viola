import { Capacitor } from "@capacitor/core";
import { ViolaDiscover } from "../../player/discover";
import type { WrappedData } from "../../player/statsTypes";
import { getBaseHue } from "./palette";

const W = 1080;
const H = 1920;
const FONT = '"Plus Jakarta Sans Variable", "Plus Jakarta Sans", system-ui, -apple-system, sans-serif';

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function truncateText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string {
  if (ctx.measureText(text).width <= maxWidth) return text;
  let out = text;
  while (out.length > 1 && ctx.measureText(`${out}…`).width > maxWidth) {
    out = out.slice(0, -1);
  }
  return `${out}…`;
}

function drawWrappedLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  maxWidth: number,
  lineHeight: number,
  maxLines: number,
) {
  const words = text.split(/\s+/);
  let line = "";
  let lineCount = 0;

  for (let i = 0; i < words.length; i++) {
    const test = line ? `${line} ${words[i]}` : words[i];
    if (ctx.measureText(test).width > maxWidth && line) {
      lineCount++;
      if (lineCount >= maxLines) {
        ctx.fillText(truncateText(ctx, `${line} ${words.slice(i).join(" ")}`, maxWidth), x, y);
        return;
      }
      ctx.fillText(line, x, y);
      y += lineHeight;
      line = words[i];
    } else {
      line = test;
    }
  }
  if (line) ctx.fillText(line, x, y);
}

/**
 * Harici kütüphane olmadan saf Canvas 2D ile 1080x1920 paylaşım kartı PNG'si üretir.
 */
export async function renderShareCard(data: WrappedData): Promise<Blob> {
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Görsel oluşturulamadı (Canvas desteklenmiyor)");

  const hue = getBaseHue(data.tint);
  const hue2 = (hue + 48) % 360;
  const hue3 = (hue + 210) % 360;

  // 1. Zemin gradyanı
  const baseGrad = ctx.createLinearGradient(0, 0, W, H);
  baseGrad.addColorStop(0, `hsl(${hue}, 62%, 13%)`);
  baseGrad.addColorStop(0.5, `hsl(${hue2}, 52%, 8%)`);
  baseGrad.addColorStop(1, "#060409");
  ctx.fillStyle = baseGrad;
  ctx.fillRect(0, 0, W, H);

  // 2. Atmosferik ışık küreleri
  const orbs = [
    { x: W * 0.16, y: H * 0.14, r: 540, color: `hsla(${hue}, 92%, 55%, 0.45)` },
    { x: W * 0.88, y: H * 0.34, r: 520, color: `hsla(${hue2}, 90%, 54%, 0.36)` },
    { x: W * 0.25, y: H * 0.84, r: 480, color: `hsla(${hue3}, 85%, 52%, 0.24)` },
  ];
  for (const o of orbs) {
    const g = ctx.createRadialGradient(o.x, o.y, 0, o.x, o.y, o.r);
    g.addColorStop(0, o.color);
    g.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
  }

  // 3. İnce geometrik yörünge halkaları
  ctx.save();
  ctx.strokeStyle = "rgba(255,255,255,0.08)";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(W * 0.88, H * 0.13, 280, 0, Math.PI * 2);
  ctx.stroke();
  ctx.setLineDash([12, 16]);
  ctx.beginPath();
  ctx.arc(W * 0.88, H * 0.13, 355, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();

  // 4. Üst rozet ("VIOLA WRAPPED") + dönem
  const pad = 84;
  ctx.save();
  roundRect(ctx, pad, 96, 336, 58, 29);
  ctx.fillStyle = "rgba(255,255,255,0.12)";
  ctx.fill();
  ctx.strokeStyle = "rgba(255,255,255,0.22)";
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.fillStyle = "#ffffff";
  ctx.font = `800 24px ${FONT}`;
  ctx.letterSpacing = "4px";
  ctx.fillText("VIOLA WRAPPED", pad + 36, 134);
  ctx.restore();

  // Başlık: "<label> Özeti"
  ctx.fillStyle = "#ffffff";
  ctx.font = `900 84px ${FONT}`;
  ctx.fillText(truncateText(ctx, data.label, W - pad * 2), pad, 278);

  // 5. Büyük dakika kartı
  const totalMin = Math.max(0, Math.round(data.totalMs / 60_000));
  roundRect(ctx, pad, 336, W - pad * 2, 272, 42);
  ctx.fillStyle = "rgba(255,255,255,0.07)";
  ctx.fill();
  ctx.strokeStyle = "rgba(255,255,255,0.14)";
  ctx.lineWidth = 2;
  ctx.stroke();

  ctx.fillStyle = `hsl(${hue}, 95%, 76%)`;
  ctx.font = `700 28px ${FONT}`;
  ctx.fillText("TOPLAM DİNLEME", pad + 44, 404);

  ctx.fillStyle = "#ffffff";
  ctx.font = `900 112px ${FONT}`;
  const minText = totalMin.toLocaleString("tr-TR");
  ctx.fillText(minText, pad + 44, 526);
  const minWidth = ctx.measureText(minText).width;
  ctx.fillStyle = "rgba(255,255,255,0.68)";
  ctx.font = `700 44px ${FONT}`;
  ctx.fillText("dk", pad + 62 + minWidth, 526);

  ctx.fillStyle = "rgba(255,255,255,0.62)";
  ctx.font = `600 28px ${FONT}`;
  ctx.fillText(
    `${data.totalPlays.toLocaleString("tr-TR")} çalma  ·  ${data.uniqueTracks} şarkı  ·  ${data.uniqueArtists} sanatçı`,
    pad + 44,
    576,
  );

  // 6. #1 Şarkı öne çıkan kartı
  const topTrack = data.topTracks[0];
  let cursorY = 648;
  if (topTrack) {
    roundRect(ctx, pad, cursorY, W - pad * 2, 214, 40);
    const cardGrad = ctx.createLinearGradient(pad, cursorY, W - pad, cursorY + 214);
    cardGrad.addColorStop(0, `hsla(${hue}, 82%, 44%, 0.42)`);
    cardGrad.addColorStop(1, `hsla(${hue2}, 70%, 30%, 0.25)`);
    ctx.fillStyle = cardGrad;
    ctx.fill();
    ctx.strokeStyle = `hsla(${hue}, 90%, 72%, 0.35)`;
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.fillStyle = `hsl(${hue}, 95%, 78%)`;
    ctx.font = `800 25px ${FONT}`;
    ctx.fillText("#1 ŞARKIN", pad + 44, cursorY + 58);

    ctx.fillStyle = "#ffffff";
    ctx.font = `900 50px ${FONT}`;
    ctx.fillText(truncateText(ctx, topTrack.title, W - pad * 2 - 88), pad + 44, cursorY + 124);

    ctx.fillStyle = "rgba(255,255,255,0.75)";
    ctx.font = `600 32px ${FONT}`;
    ctx.fillText(
      truncateText(ctx, `${topTrack.artist}  ·  ${topTrack.plays} kez`, W - pad * 2 - 88),
      pad + 44,
      cursorY + 174,
    );
    cursorY += 254;
  }

  // 7. İki sütun: İlk 5 Şarkı & İlk 5 Sanatçı
  const colGap = 36;
  const colW = (W - pad * 2 - colGap) / 2;

  const drawTopList = (
    x: number,
    y: number,
    heading: string,
    rows: { primary: string; secondary: string }[],
  ) => {
    roundRect(ctx, x, y, colW, 536, 36);
    ctx.fillStyle = "rgba(255,255,255,0.06)";
    ctx.fill();
    ctx.strokeStyle = "rgba(255,255,255,0.11)";
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.fillStyle = "rgba(255,255,255,0.58)";
    ctx.font = `800 23px ${FONT}`;
    ctx.fillText(heading, x + 32, y + 58);

    rows.slice(0, 5).forEach((row, idx) => {
      const ry = y + 122 + idx * 82;
      ctx.fillStyle = idx === 0 ? `hsl(${hue}, 95%, 74%)` : "rgba(255,255,255,0.38)";
      ctx.font = `900 30px ${FONT}`;
      ctx.fillText(`${idx + 1}`, x + 32, ry);

      ctx.fillStyle = "#ffffff";
      ctx.font = `700 28px ${FONT}`;
      ctx.fillText(truncateText(ctx, row.primary, colW - 104), x + 76, ry - 4);

      ctx.fillStyle = "rgba(255,255,255,0.56)";
      ctx.font = `500 22px ${FONT}`;
      ctx.fillText(truncateText(ctx, row.secondary, colW - 104), x + 76, ry + 26);
    });
  };

  drawTopList(
    pad,
    cursorY,
    "İLK 5 ŞARKI",
    data.topTracks.map((t) => ({ primary: t.title, secondary: t.artist })),
  );
  drawTopList(
    pad + colW + colGap,
    cursorY,
    "İLK 5 SANATÇI",
    data.topArtists.map((a) => ({
      primary: a.artist,
      secondary: `${a.plays} dinleme`,
    })),
  );
  cursorY += 574;

  // 8. Dinleme kişiliği + Seri rozeti
  if (data.persona.title) {
    roundRect(ctx, pad, cursorY, W - pad * 2, 224, 38);
    ctx.fillStyle = "rgba(255,255,255,0.07)";
    ctx.fill();
    ctx.strokeStyle = "rgba(255,255,255,0.14)";
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.fillStyle = `hsl(${hue2}, 92%, 74%)`;
    ctx.font = `800 23px ${FONT}`;
    ctx.fillText("DİNLEME KİŞİLİĞİN", pad + 40, cursorY + 54);

    ctx.fillStyle = "#ffffff";
    ctx.font = `900 46px ${FONT}`;
    ctx.fillText(truncateText(ctx, data.persona.title, W - pad * 2 - 80), pad + 40, cursorY + 112);

    ctx.fillStyle = "rgba(255,255,255,0.7)";
    ctx.font = `500 24px ${FONT}`;
    drawWrappedLines(ctx, data.persona.blurb, pad + 40, cursorY + 154, W - pad * 2 - 80, 34, 2);
  }

  // 9. Alt bilgi şeridi
  ctx.fillStyle = "rgba(255,255,255,0.45)";
  ctx.font = `700 26px ${FONT}`;
  ctx.fillText(
    `En uzun seri: ${data.longestStreak} gün  ·  En yoğun saat: ${String(data.peakHour).padStart(2, "0")}:00`,
    pad,
    H - 112,
  );

  ctx.fillStyle = "#ffffff";
  ctx.font = `900 32px ${FONT}`;
  ctx.fillText("viola", W - pad - ctx.measureText("viola").width, H - 110);

  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error("PNG dışa aktarılamadı"));
    }, "image/png");
  });
}

/**
 * Üretilen PNG blob'unu paylaşır; Web Share Files desteklenmiyorsa dosya olarak indirir.
 */
export async function shareBlob(blob: Blob, filename: string): Promise<"shared" | "downloaded" | "cancelled"> {
  const file = new File([blob], filename, { type: "image/png" });

  // Android uygulamasında WebView blob indirmesini yutar: yerel paylaşım menüsünü kullan.
  if (Capacitor.isNativePlatform()) {
    try {
      const buf = new Uint8Array(await blob.arrayBuffer());
      let bin = "";
      for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
      await ViolaDiscover.shareImage({ base64: btoa(bin), name: filename });
      return "shared";
    } catch (err) {
      if (!(err instanceof Error) || !/UNIMPLEMENTED|not implemented/i.test(err.message)) throw err;
    }
  }

  if (typeof navigator !== "undefined" && typeof navigator.share === "function") {
    const canShareFiles =
      typeof navigator.canShare === "function" ? navigator.canShare({ files: [file] }) : false;

    if (canShareFiles) {
      try {
        await navigator.share({
          files: [file],
          title: "Viola Wrapped",
          text: "Viola dinleme özetim",
        });
        return "shared";
      } catch (err) {
        if (err instanceof Error && err.name === "AbortError") {
          return "cancelled";
        }
        // WebView veya cihazda share başarısız olursa indirme yoluna düş.
      }
    }
  }

  const url = URL.createObjectURL(blob);
  try {
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    a.rel = "noopener";
    document.body.appendChild(a);
    a.click();
    a.remove();
    return "downloaded";
  } finally {
    window.setTimeout(() => URL.revokeObjectURL(url), 4000);
  }
}
