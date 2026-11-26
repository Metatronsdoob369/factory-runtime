#!/usr/bin/env bun
/**
 * SARN+ 2026 F1 Live Browser Configurator Server
 * Serves the Three.js configurator UI at / and mounts the live gated
 * Factory_Mesh_Pipeline library/ directory at /library/.
 */
import path from "path";
import fs from "fs";

const PORT = Number(process.env.PORT || 8796);
const APP_DIR = import.meta.dir;
const LIB_DIR = path.resolve(APP_DIR, "../../library");

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".glb": "model/gltf-binary",
  ".gltf": "model/gltf+json",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".svg": "image/svg+xml",
  ".wasm": "application/wasm",
};

function safeJoin(base, rel) {
  const clean = path.normalize(decodeURIComponent(rel)).replace(/^(\.\.(\/|\\|$))+/, "");
  const full = path.resolve(base, clean);
  if (!full.startsWith(base)) return null;
  return full;
}

const server = Bun.serve({
  port: PORT,
  hostname: "127.0.0.1",
  fetch(req) {
    const url = new URL(req.url);
    let pathname = url.pathname;
    if (pathname === "/") pathname = "/index.html";

    let filePath = null;
    if (pathname.startsWith("/library/")) {
      filePath = safeJoin(LIB_DIR, pathname.slice("/library/".length));
    } else {
      filePath = safeJoin(APP_DIR, pathname.slice(1));
    }

    if (!filePath || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
      return new Response("Not Found", { status: 404 });
    }

    const ext = path.extname(filePath).toLowerCase();
    return new Response(Bun.file(filePath), {
      headers: {
        "Content-Type": MIME[ext] || "application/octet-stream",
        "Cache-Control": ext === ".glb" ? "public, max-age=300" : "no-cache",
      },
    });
  },
});

console.log(`[f1-configurator] Live at http://127.0.0.1:${server.port} (library -> ${LIB_DIR})`);
