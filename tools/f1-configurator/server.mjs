#!/usr/bin/env bun
/**
 * SARN+ 2026 F1 Live Browser Configurator + Mobile Pit-Wall Remote Server
 * - Serves the Three.js studio configurator at /
 * - Serves the mobile touch remote controller at /remote
 * - Mounts the live gated Factory_Mesh_Pipeline library/ directory at /library/
 * - Hosts a zero-latency WebSocket sync hub at /ws?role=viewer|remote
 * - Generates offline SVG QR pairing codes at /api/qr.svg
 */
import path from "path";
import fs from "fs";
import os from "os";
import QRCode from "qrcode";
import {
  getDocsMarkdown,
  getMemorySnapshot,
  getToolsManifest,
  handleCopilotMessage,
} from "./copilot.mjs";

const PORT = Number(process.env.PORT || 8796);
const HOST = process.env.HOST || "0.0.0.0";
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

function readTunnelUrl() {
  try {
    const raw = fs.readFileSync("/tmp/sarn_tunnel_url.txt", "utf8").trim();
    if (raw.startsWith("https://")) return `${raw.replace(/\/$/, "")}/remote`;
  } catch {}
  return null;
}

function detectNetworkUrls(port) {
  const ifaces = os.networkInterfaces();
  const lan = [];
  const tailscale = [];
  for (const [name, addrs] of Object.entries(ifaces)) {
    for (const a of addrs || []) {
      if (a.family !== "IPv4" || a.internal) continue;
      if (a.address.startsWith("100.")) {
        tailscale.push({ iface: name, ip: a.address, url: `http://${a.address}:${port}/remote` });
      } else if (
        a.address.startsWith("192.168.") ||
        a.address.startsWith("10.")
      ) {
        if (!a.address.startsWith("10.255.")) {
          lan.push({ iface: name, ip: a.address, url: `http://${a.address}:${port}/remote` });
        }
      }
    }
  }
  tailscale.sort((a, b) => (a.iface === "tailscale0" ? -1 : b.iface === "tailscale0" ? 1 : 0));
  const publicUrl = readTunnelUrl();
  const lanUrl = lan[0]?.url || `http://127.0.0.1:${port}/remote`;
  const tailscaleUrl = tailscale[0]?.url || null;
  return {
    port,
    lan,
    tailscale,
    publicUrl,
    lanUrl,
    primaryUrl: publicUrl || lanUrl,
    tailscaleUrl,
  };
}

// Shared live configurator state synced across all desktop viewers & mobile remotes
const sharedState = {
  spec: "concept",
  wrapSkin: "babyblue_copper",
  camera: "hero",
  lod: 1,
  explode: 0,
  metal: 0.42,
  rough: 0.20,
  primary: "#0a1a3d",
  accent: "#f23d08",
  spinWheels: false,
  turntable: false,
  showSockets: false,
  wireframe: false,
};

const clients = new Set();

function getPeerCounts() {
  let viewers = 0;
  let remotes = 0;
  for (const ws of clients) {
    if (ws.data?.role === "remote") remotes++;
    else viewers++;
  }
  return { viewers, remotes };
}

function broadcast(payload, excludeWs = null) {
  const text = JSON.stringify(payload);
  for (const ws of clients) {
    if (ws === excludeWs) continue;
    try {
      ws.send(text);
    } catch {
      clients.delete(ws);
    }
  }
}

function broadcastPeers() {
  broadcast({ type: "peers", ...getPeerCounts() });
}

const server = Bun.serve({
  port: PORT,
  hostname: HOST,
  async fetch(req, srv) {
    const url = new URL(req.url);
    let pathname = url.pathname;

    // WebSocket upgrade for live viewer <-> mobile remote sync
    if (pathname === "/ws") {
      const role = url.searchParams.get("role") === "remote" ? "remote" : "viewer";
      const ok = srv.upgrade(req, { data: { role } });
      return ok ? undefined : new Response("WebSocket upgrade failed", { status: 400 });
    }

    // Remote pairing info JSON
    if (pathname === "/api/remote-info") {
      return Response.json({
        ...detectNetworkUrls(PORT),
        peers: getPeerCounts(),
        state: sharedState,
        memory: getMemorySnapshot().stats,
      });
    }

    // Self-describing Studio & OTJ Co-Pilot Tool Registry
    if (pathname === "/api/tools") {
      return Response.json(getToolsManifest());
    }

    // Living API & OTJ Documentation
    if (pathname === "/api/docs") {
      return new Response(getDocsMarkdown(), {
        headers: { "Content-Type": "text/markdown; charset=utf-8", "Cache-Control": "no-cache" },
      });
    }

    // Self-Improving Memory Inspector (recipes + lessons + telemetry stats)
    if (pathname === "/api/copilot/memory") {
      return Response.json(getMemorySnapshot());
    }

    // State-Aware Voice / Text OTJ Race Engineer endpoint
    if (pathname === "/api/copilot" && req.method === "POST") {
      let body = {};
      try { body = await req.json(); } catch {}
      const applyPatch = (patch) => {
        Object.assign(sharedState, patch);
        broadcast({ type: "patch", patch, from: "agent" });
      };
      const result = await handleCopilotMessage(body, sharedState, getPeerCounts(), applyPatch);
      broadcast({
        type: "copilot_event",
        userText: body.text || "",
        speech: result.speech,
        otj_tip: result.otj_tip,
        actions: result.actions_executed,
        brain: result.brain,
        memory_stats: result.memory_stats,
      });
      return Response.json(result);
    }

    // Offline SVG QR code generator
    if (pathname === "/api/qr.svg") {
      const target = url.searchParams.get("text") || detectNetworkUrls(PORT).primaryUrl;
      const svg = await QRCode.toString(target, {
        type: "svg",
        margin: 1,
        color: { dark: "#eef4fc", light: "#0b111c" },
      });
      return new Response(svg, {
        headers: {
          "Content-Type": "image/svg+xml; charset=utf-8",
          "Cache-Control": "no-cache",
        },
      });
    }

    // Routes
    if (pathname === "/") pathname = "/index.html";
    if (pathname === "/remote" || pathname === "/remote/") pathname = "/remote.html";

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
  websocket: {
    open(ws) {
      clients.add(ws);
      ws.send(JSON.stringify({
        type: "hello",
        role: ws.data?.role || "viewer",
        state: sharedState,
        peers: getPeerCounts(),
      }));
      broadcastPeers();
    },
    message(ws, raw) {
      let msg;
      try {
        msg = JSON.parse(typeof raw === "string" ? raw : new TextDecoder().decode(raw));
      } catch {
        return;
      }
      if (!msg || typeof msg !== "object") return;

      // Ephemeral low-latency camera orbit/zoom deltas go straight through without mutating state
      if (msg.type === "orbit") {
        broadcast(msg, ws);
        return;
      }

      // State patch: merge into sharedState and fan out to all other connected devices
      if (msg.type === "patch" && msg.patch && typeof msg.patch === "object") {
        const allowed = [
          "spec", "wrapSkin", "camera", "lod", "explode",
          "metal", "rough", "primary", "accent",
          "spinWheels", "turntable", "showSockets", "wireframe",
        ];
        const cleanPatch = {};
        for (const k of allowed) {
          if (k in msg.patch) {
            sharedState[k] = msg.patch[k];
            cleanPatch[k] = msg.patch[k];
          }
        }
        if (Object.keys(cleanPatch).length > 0) {
          broadcast({ type: "patch", patch: cleanPatch, from: ws.data?.role }, ws);
        }
      }
    },
    close(ws) {
      clients.delete(ws);
      broadcastPeers();
    },
  },
});

const net = detectNetworkUrls(server.port);
console.log(`[f1-configurator] Studio Desktop : http://127.0.0.1:${server.port}/`);
console.log(`[f1-configurator] Mobile LAN     : ${net.primaryUrl}`);
if (net.tailscaleUrl) {
  console.log(`[f1-configurator] Mobile Tailnet : ${net.tailscaleUrl}`);
}
console.log(`[f1-configurator] Library mount  : ${LIB_DIR}`);
