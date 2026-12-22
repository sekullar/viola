#!/usr/bin/env node
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";

const [target, action, snapshotPath] = process.argv.slice(2);
if (!target || !["hello", "ping", "sync"].includes(action)) {
  console.error("Kullanım: node sync_client.mjs <viola://pair?...|host:port:keyBase64> hello|ping|sync [snapshotDosyası]");
  process.exit(2);
}

function parseTarget(value) {
  if (value.startsWith("viola://")) {
    const parsed = new URL(value);
    const data = parsed.searchParams.get("d");
    if (!data) throw new Error("Eşleşme URI'sinde d alanı yok.");
    const payload = JSON.parse(Buffer.from(data, "base64url").toString("utf8"));
    if (!Array.isArray(payload.h) || !payload.h.length || !payload.p || !payload.k) throw new Error("Eşleşme yükü eksik.");
    return { host: payload.h[0], port: payload.p, key: Buffer.from(payload.k, "base64"), pcName: payload.n };
  }
  const match = value.match(/^(.+):(\d+):([A-Za-z0-9+/=_-]+)$/);
  if (!match) throw new Error("Hedef host:port:keyBase64 biçiminde olmalı.");
  return { host: match[1], port: Number(match[2]), key: Buffer.from(match[3], "base64") };
}

function encrypt(message, key) {
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, nonce);
  cipher.setAAD(Buffer.from("viola1"));
  const encrypted = Buffer.concat([cipher.update(JSON.stringify(message), "utf8"), cipher.final()]);
  return Buffer.concat([nonce, encrypted, cipher.getAuthTag()]).toString("base64");
}

function decrypt(body, key) {
  const bytes = Buffer.from(body, "base64");
  if (bytes.length < 28) throw new Error("Sunucu yanıtı kısa.");
  const nonce = bytes.subarray(0, 12);
  const tag = bytes.subarray(bytes.length - 16);
  const decipher = createDecipheriv("aes-256-gcm", key, nonce);
  decipher.setAAD(Buffer.from("viola1"));
  decipher.setAuthTag(tag);
  return JSON.parse(Buffer.concat([decipher.update(bytes.subarray(12, -16)), decipher.final()]).toString("utf8"));
}

try {
  const peer = parseTarget(target);
  if (peer.key.length !== 32) throw new Error("Anahtar 32 bayt olmalı.");
  const message = { t: Date.now(), type: action };
  if (action === "hello") {
    message.device = `reference-${process.pid}`;
    message.name = "Viola referans istemcisi";
  } else if (action === "sync") {
    if (!snapshotPath) throw new Error("sync için snapshotDosyası gerekli.");
    message.snapshot = await readFile(snapshotPath, "utf8");
  }
  const response = await fetch(`http://${peer.host}:${peer.port}/viola/v1`, {
    method: "POST",
    headers: { "content-type": "text/plain" },
    body: encrypt(message, peer.key),
  });
  if (!response.ok) throw new Error(`Sunucu HTTP ${response.status} döndürdü.`);
  const result = decrypt(await response.text(), peer.key);
  console.log(JSON.stringify(result, null, 2));
} catch (error) {
  console.error(error instanceof Error ? error.message : "İstek başarısız.");
  process.exitCode = 1;
}
