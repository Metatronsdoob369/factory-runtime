#!/usr/bin/env bun
/**
 * Factory Showroom — Single Zero-Friction "Here It Is Working" Feed
 * File: scripts/showroom-server.ts
 * Port: 127.0.0.1:8795 (override via SHOWROOM_PORT)
 *
 * One pinned browser tab showing ONLY completed legs of work as clean visual cards:
 *   - 3 plain-English lines (what changed, goal impact, what you're looking at)
 *   - Inline visual proof (screenshot / 3D render / Before->After card)
 *   - Real Approve & Ship / Reject buttons (zero hunting, zero log firehose)
 */

import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { assertFactoryRoot } from "./lib/factory-root.ts";

const FACTORY_ROOT = assertFactoryRoot();
const PORT = Number(process.env.SHOWROOM_PORT || 8795);
const CARDS_PATH = path.join(FACTORY_ROOT, "memory", "showroom", "cards.json");

interface ShowroomCard {
  ticketId: string;
  taskId?: string;
  status: "awaiting_approval" | "shipped" | "rejected";
  riskTier: string;
  headline: string;
  goalImpact: string;
  whatYouSee: string;
  imageRelPath: string;
  updatedAt: string;
  commit?: string;
  filesChanged?: string[];
  manifestMarkdown?: string;
  reproduceCmd?: string;
}

function loadCards(): ShowroomCard[] {
  if (!fs.existsSync(CARDS_PATH)) return [];
  try {
    return JSON.parse(fs.readFileSync(CARDS_PATH, "utf-8")) as ShowroomCard[];
  } catch {
    return [];
  }
}

function saveCards(cards: ShowroomCard[]): void {
  fs.mkdirSync(path.dirname(CARDS_PATH), { recursive: true });
  fs.writeFileSync(CARDS_PATH, JSON.stringify(cards, null, 2) + "\n", "utf-8");
}

function esc(s: string): string {
  return String(s || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function renderHtml(cards: ShowroomCard[]): string {
  const sorted = [...cards].sort((a, b) => (b.updatedAt || "").localeCompare(a.updatedAt || ""));
  const pendingCount = sorted.filter((c) => c.status === "awaiting_approval").length;

  const cardsHtml =
    sorted.length === 0
      ? `<div class="empty">No finished legs yet. When Hermes wraps up a ticket, its visual "here it is working" card lands right here automatically.</div>`
      : sorted
          .map((c) => {
            const badgeClass =
              c.status === "shipped"
                ? "badge-shipped"
                : c.status === "rejected"
                  ? "badge-rejected"
                  : "badge-awaiting";
            const badgeLabel =
              c.status === "shipped"
                ? "SHIPPED TO MAIN"
                : c.status === "rejected"
                  ? "SENT BACK"
                  : "WAITING FOR YOUR OK";
            const imgUrl = `/proof/${encodeURIComponent(c.ticketId)}/${c.imageRelPath
              .split("/")
              .map(encodeURIComponent)
              .join("/")}`;

            const actions =
              c.status === "awaiting_approval"
                ? `<div class="actions">
                     <button class="btn-approve" onclick="act('approve','${esc(c.ticketId)}','${esc(c.taskId || "")}', this)">Approve &amp; Ship to main</button>
                     <button class="btn-reject" onclick="act('reject','${esc(c.ticketId)}','${esc(c.taskId || "")}', this)">Send Back</button>
                   </div>`
                : "";

            const files = (c.filesChanged || []).map((f) => `<li><code>${esc(f)}</code></li>`).join("");

            return `<article class="card" id="card-${esc(c.ticketId)}">
              <header class="card-head">
                <div class="card-id-row">
                  <span class="tkt">${esc(c.ticketId)}</span>
                  <span class="badge ${badgeClass}">${badgeLabel}</span>
                  <span class="meta">risk: ${esc(c.riskTier)} · ${esc(c.updatedAt.replace("T", " ").slice(0, 19))}Z</span>
                </div>
                <h2>${esc(c.headline)}</h2>
              </header>

              <div class="plain-lines">
                <p><strong>Why it moves the goal:</strong> ${esc(c.goalImpact)}</p>
                <p><strong>What you're seeing below:</strong> ${esc(c.whatYouSee)}</p>
              </div>

              <a class="preview-wrap" href="${imgUrl}" target="_blank" title="Click for full resolution">
                <img src="${imgUrl}?t=${encodeURIComponent(c.updatedAt)}" alt="${esc(c.ticketId)} live proof" />
              </a>

              ${actions}

              <details class="drawer">
                <summary>Under the hood (optional — files, commit, re-run command)</summary>
                <div class="drawer-body">
                  ${c.commit ? `<p><strong>Commit:</strong> <code>${esc(c.commit)}</code></p>` : ""}
                  ${c.reproduceCmd ? `<p><strong>Re-run live yourself:</strong> <code>${esc(c.reproduceCmd)}</code></p>` : ""}
                  ${files ? `<p><strong>Files touched:</strong></p><ul>${files}</ul>` : ""}
                  ${c.manifestMarkdown ? `<pre>${esc(c.manifestMarkdown)}</pre>` : ""}
                </div>
              </details>
            </article>`;
          })
          .join("\n");

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>Factory Showroom${pendingCount ? ` (${pendingCount} ready)` : ""}</title>
  <style>
    :root { color-scheme: dark; }
    * { box-sizing: border-box; }
    body { margin: 0; background: #0d1117; color: #e6edf3; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; }
    .top { position: sticky; top: 0; z-index: 10; background: rgba(13,17,23,.92); backdrop-filter: blur(8px); border-bottom: 1px solid #262c36; padding: 14px 28px; display: flex; justify-content: space-between; align-items: center; }
    .top h1 { margin: 0; font-size: 18px; letter-spacing: .2px; }
    .top .sub { color: #8b949e; font-size: 13px; }
    main { max-width: 1040px; margin: 28px auto 64px; padding: 0 20px; display: flex; flex-direction: column; gap: 28px; }
    .empty { padding: 48px; text-align: center; color: #8b949e; border: 1px dashed #30363d; border-radius: 14px; }
    .card { background: #161b22; border: 1px solid #2b323c; border-radius: 14px; overflow: hidden; box-shadow: 0 10px 30px rgba(0,0,0,.35); }
    .card-head { padding: 20px 24px 10px; }
    .card-id-row { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; margin-bottom: 8px; }
    .tkt { background: #1f6feb; color: #fff; font-weight: 700; font-size: 13px; padding: 3px 10px; border-radius: 6px; }
    .badge { font-weight: 700; font-size: 12px; padding: 3px 10px; border-radius: 6px; letter-spacing: .4px; }
    .badge-awaiting { background: #9a3412; color: #ffedd5; }
    .badge-shipped { background: #14532d; color: #dcfce7; }
    .badge-rejected { background: #7f1d1d; color: #fee2e2; }
    .meta { color: #8b949e; font-size: 12px; margin-left: auto; }
    h2 { margin: 4px 0 0; font-size: 22px; font-weight: 650; }
    .plain-lines { padding: 6px 24px 16px; display: flex; flex-direction: column; gap: 6px; color: #c9d1d9; font-size: 15px; line-height: 1.45; }
    .plain-lines p { margin: 0; }
    .plain-lines strong { color: #f0f6fc; }
    .preview-wrap { display: block; margin: 0 24px 18px; border-radius: 10px; overflow: hidden; border: 1px solid #30363d; background: #0a0d12; }
    .preview-wrap img { display: block; width: 100%; height: auto; }
    .actions { padding: 0 24px 18px; display: flex; gap: 12px; }
    button { border: 0; border-radius: 8px; padding: 11px 20px; font-size: 14px; font-weight: 650; cursor: pointer; }
    .btn-approve { background: #238636; color: #fff; }
    .btn-approve:hover { background: #2ea043; }
    .btn-reject { background: #21262d; color: #f85149; border: 1px solid #30363d; }
    .btn-reject:hover { background: #30363d; }
    button:disabled { opacity: .55; cursor: wait; }
    .drawer { border-top: 1px solid #262c36; padding: 12px 24px; color: #8b949e; font-size: 13px; }
    .drawer summary { cursor: pointer; user-select: none; }
    .drawer-body { margin-top: 12px; color: #c9d1d9; }
    .drawer-body pre { background: #0d1117; padding: 12px; border-radius: 8px; overflow-x: auto; font-size: 12px; line-height: 1.45; }
    code { background: #0d1117; padding: 2px 6px; border-radius: 5px; font-size: 12.5px; }
  </style>
</head>
<body>
  <div class="top">
    <div>
      <h1>Factory Showroom</h1>
      <div class="sub">Zero-friction proof feed — completed legs of work, shown live (no log walls)</div>
    </div>
    <div class="sub">${pendingCount} waiting for sign-off · ${sorted.length} total</div>
  </div>
  <main>${cardsHtml}</main>
  <script>
    async function act(kind, ticketId, taskId, btn) {
      btn.disabled = true;
      const orig = btn.textContent;
      btn.textContent = kind === 'approve' ? 'Shipping...' : 'Sending back...';
      try {
        const res = await fetch('/api/' + kind + '/' + encodeURIComponent(ticketId), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ taskId })
        });
        const data = await res.json();
        if (!res.ok || !data.ok) {
          alert('Action failed: ' + (data.error || res.statusText));
          btn.disabled = false;
          btn.textContent = orig;
          return;
        }
        location.reload();
      } catch (err) {
        alert('Error: ' + err);
        btn.disabled = false;
        btn.textContent = orig;
      }
    }
  </script>
</body>
</html>`;
}

const server = Bun.serve({
  hostname: "127.0.0.1",
  port: PORT,
  async fetch(req) {
    const url = new URL(req.url);

    if (req.method === "GET" && url.pathname === "/") {
      return new Response(renderHtml(loadCards()), {
        headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" },
      });
    }

    if (req.method === "GET" && url.pathname === "/api/cards") {
      return Response.json({ ok: true, cards: loadCards() });
    }

    if (req.method === "GET" && url.pathname.startsWith("/proof/")) {
      const rel = url.pathname.slice("/proof/".length).split("/").map(decodeURIComponent).join("/");
      const proofRoot = path.resolve(FACTORY_ROOT, "factory", "04_proof");
      const target = path.resolve(proofRoot, rel);
      if (!target.startsWith(proofRoot + path.sep) || !fs.existsSync(target)) {
        return new Response("Not found", { status: 404 });
      }
      const ext = path.extname(target).toLowerCase();
      const mime =
        ext === ".png"
          ? "image/png"
          : ext === ".jpg" || ext === ".jpeg"
            ? "image/jpeg"
            : ext === ".webp"
              ? "image/webp"
              : ext === ".svg"
                ? "image/svg+xml"
                : "text/plain; charset=utf-8";
      return new Response(Bun.file(target), { headers: { "Content-Type": mime, "Cache-Control": "no-store" } });
    }

    if (req.method === "POST" && url.pathname.startsWith("/api/approve/")) {
      const ticketId = decodeURIComponent(url.pathname.slice("/api/approve/".length));
      if (!/^[A-Za-z0-9._-]+$/.test(ticketId)) {
        return Response.json({ ok: false, error: "Invalid ticketId" }, { status: 400 });
      }
      let taskId = "";
      try {
        const body = (await req.json()) as { taskId?: string };
        taskId = body.taskId || "";
      } catch {}

      const res = spawnSync(
        "bun",
        ["scripts/hermes-bridge.ts", "approve", ticketId, ...(taskId ? [taskId] : [])],
        { cwd: FACTORY_ROOT, encoding: "utf-8", timeout: 120_000 }
      );
      if (res.status !== 0) {
        return Response.json({ ok: false, error: (res.stderr || res.stdout || "approve failed").trim() }, { status: 500 });
      }

      const cards = loadCards();
      const card = cards.find((c) => c.ticketId === ticketId);
      if (card) {
        card.status = "shipped";
        card.updatedAt = new Date().toISOString();
        saveCards(cards);
      }
      return Response.json({ ok: true, ticketId, status: "shipped" });
    }

    if (req.method === "POST" && url.pathname.startsWith("/api/reject/")) {
      const ticketId = decodeURIComponent(url.pathname.slice("/api/reject/".length));
      if (!/^[A-Za-z0-9._-]+$/.test(ticketId)) {
        return Response.json({ ok: false, error: "Invalid ticketId" }, { status: 400 });
      }
      const res = spawnSync("bash", ["./recycle_ticket.sh", ticketId, "--force-quarantine"], {
        cwd: FACTORY_ROOT,
        encoding: "utf-8",
        timeout: 60_000,
      });
      if (res.status !== 0) {
        return Response.json({ ok: false, error: (res.stderr || res.stdout || "reject failed").trim() }, { status: 500 });
      }
      const cards = loadCards();
      const card = cards.find((c) => c.ticketId === ticketId);
      if (card) {
        card.status = "rejected";
        card.updatedAt = new Date().toISOString();
        saveCards(cards);
      }
      return Response.json({ ok: true, ticketId, status: "rejected" });
    }

    return new Response("Not found", { status: 404 });
  },
});

console.log(`[SHOWROOM] Factory Showroom live at http://127.0.0.1:${server.port}`);
