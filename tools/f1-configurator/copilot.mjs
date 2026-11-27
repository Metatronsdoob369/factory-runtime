/**
 * copilot.mjs — "Apex", the State-Aware Voice OTJ Race Engineer & Self-Improving Co-Pilot
 *
 * - Reads live configurator state + gated /library/*.part.json contracts
 * - Reads living API docs (docs/STUDIO_API.md) & self-describing TOOLS schema
 * - Executes real studio mutations via WebSocket state patches
 * - Persists reusable named Recipes (agent_memory/recipes.json) and distilled
 *   OTJ / pitfall Lessons (agent_memory/lessons.json), plus execution telemetry
 * - Uses Hermes local OpenAI-compatible API (http://127.0.0.1:8642/v1/chat/completions)
 *   with automatic deterministic fallback so voice commands never stall.
 */
import fs from "fs";
import path from "path";
import os from "os";
import { spawnSync } from "node:child_process";

const APP_DIR = import.meta.dir;
const LIB_DIR = path.resolve(APP_DIR, "../../library");
const CAD_DIR = path.resolve(APP_DIR, "../cad-factory");
const CAD_PYTHON = path.join(CAD_DIR, ".venv", "bin", "python");
const WRAP_GEN_SCRIPT = path.join(CAD_DIR, "generate_sarn_wrap_textures.py");
const DOCS_PATH = path.join(APP_DIR, "docs", "STUDIO_API.md");
const MEM_DIR = path.join(APP_DIR, "agent_memory");
const RECIPES_PATH = path.join(MEM_DIR, "recipes.json");
const LESSONS_PATH = path.join(MEM_DIR, "lessons.json");
const CUSTOM_KITS_PATH = path.join(MEM_DIR, "custom_kits.json");
const TELEMETRY_PATH = path.join(MEM_DIR, "telemetry_log.jsonl");
const DEBUG_LOG_PATH = "/tmp/f1_copilot_debug.jsonl";

const SKIN_PBR = {
  babyblue_copper: { metal: 0.42, rough: 0.20 },
  teal_copper:     { metal: 0.56, rough: 0.21 },
  copper_cyan:     { metal: 0.68, rough: 0.22 },
  obsidian_chrome: { metal: 0.34, rough: 0.26 },
  glacier_works:   { metal: 0.38, rough: 0.19 },
};

const VALID_SKINS = Object.keys(SKIN_PBR);
const VALID_CAMS = ["hero", "front", "rear", "side", "top", "cockpit"];

export const TOOLS_SCHEMA = [
  {
    name: "set_kit",
    description: "Switch the 4K official SARN+ branded livery wrap on the Concept F1 car.",
    parameters: {
      type: "object",
      properties: { skin: { type: "string", enum: VALID_SKINS } },
      required: ["skin"],
    },
  },
  {
    name: "set_spec",
    description: "Hot-swap the active 3D vehicle GLB assembly between the Class-A Concept wrap car and the 8-part Modular CAD 2026 car.",
    parameters: {
      type: "object",
      properties: { spec: { type: "string", enum: ["concept", "modular"] } },
      required: ["spec"],
    },
  },
  {
    name: "set_camera",
    description: "Smoothly fly the studio camera to a preset framing angle.",
    parameters: {
      type: "object",
      properties: { preset: { type: "string", enum: VALID_CAMS } },
      required: ["preset"],
    },
  },
  {
    name: "set_finish",
    description: "Adjust live PBR automotive paint metallic (0..1) and clearcoat roughness (0.05..0.85).",
    parameters: {
      type: "object",
      properties: {
        metal: { type: "number", minimum: 0, maximum: 1 },
        rough: { type: "number", minimum: 0.05, maximum: 0.85 },
      },
    },
  },
  {
    name: "set_explode",
    description: "Explode modular assembly sockets apart (0 = assembled, 1 = fully exploded).",
    parameters: {
      type: "object",
      properties: { amount: { type: "number", minimum: 0, maximum: 1 } },
      required: ["amount"],
    },
  },
  {
    name: "set_toggles",
    description: "Toggle live studio animations and inspection overlays.",
    parameters: {
      type: "object",
      properties: {
        turntable: { type: "boolean" },
        spinWheels: { type: "boolean" },
        showSockets: { type: "boolean" },
        wireframe: { type: "boolean" },
      },
    },
  },
  {
    name: "set_lod",
    description: "Switch between Browser LOD1 (1) and CAD Hero LOD0 (0).",
    parameters: {
      type: "object",
      properties: { lod: { type: "integer", enum: [0, 1] } },
      required: ["lod"],
    },
  },
  {
    name: "inspect_part",
    description: "Query real gated .part.json contracts in library/ for bounds, mass, sockets, and paintable material slots.",
    parameters: {
      type: "object",
      properties: { query: { type: "string" } },
      required: ["query"],
    },
  },
  {
    name: "save_recipe",
    description: "Save the current studio setup or an explicit action list as a reusable named recipe in agent_memory/recipes.json.",
    parameters: {
      type: "object",
      properties: {
        name: { type: "string" },
        description: { type: "string" },
        actions: { type: "array" },
      },
      required: ["name"],
    },
  },
  {
    name: "run_recipe",
    description: "Execute a previously saved multi-step recipe by name.",
    parameters: {
      type: "object",
      properties: { name: { type: "string" } },
      required: ["name"],
    },
  },
  {
    name: "create_custom_kit",
    description: "Synthesize a brand-new bespoke 4K SARN+ livery wrap PNG set on demand in ~1.5s using any hex colors and immediately hot-swap it onto the live 3D Concept F1 car.",
    parameters: {
      type: "object",
      properties: {
        name: { type: "string", description: "Short name like 'emerald_gold' or 'monaco_purple'" },
        body_hex: { type: "string", description: "Primary bodywork hex color, e.g. '#0c6b4e'" },
        highlight_hex: { type: "string", description: "Aero stripe / accent hex color, e.g. '#e5b23a'" },
        wordmark_hex: { type: "string", description: "Optional SARN wordmark hex color" },
        plus_hex: { type: "string", description: "Optional '+' superscript hex color" },
        tire_hex: { type: "string", description: "Optional tire sidewall ring hex color" },
        metal: { type: "number", minimum: 0, maximum: 1 },
        rough: { type: "number", minimum: 0.05, maximum: 0.85 },
      },
      required: ["name", "body_hex", "highlight_hex"],
    },
  },
  {
    name: "set_colors",
    description: "Set live M_Livery_Primary and M_Livery_Accent hex colors on the Modular CAD 2026 car.",
    parameters: {
      type: "object",
      properties: {
        primary: { type: "string" },
        accent: { type: "string" },
      },
    },
  },
  {
    name: "sharpen_detail",
    description: "Switch to CAD Hero LOD0 (260,000 tris) to eliminate LOD1 decimation artifacts on fine aero louvers/gills and focus camera if requested.",
    parameters: {
      type: "object",
      properties: {
        preset: { type: "string", enum: VALID_CAMS },
      },
    },
  },
  {
    name: "record_lesson",
    description: "Store a distilled OTJ coaching tip, design preference, or tool pitfall in agent_memory/lessons.json so the agent improves across turns.",
    parameters: {
      type: "object",
      properties: {
        topic: { type: "string" },
        insight: { type: "string" },
        category: { type: "string", enum: ["webgl", "cad", "blender", "materials", "audio", "workflow"] },
      },
      required: ["topic", "insight"],
    },
  },
];

// Rolling conversation memory (in-process)
const chatHistory = [];
const MAX_HISTORY = 10;

function readJsonSafe(filePath, fallback) {
  try {
    return JSON.parse(fs.readFileSync(filePath, "utf8"));
  } catch {
    return fallback;
  }
}

function writeJsonSafe(filePath, data) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(data, null, 2) + "\n", "utf8");
}

function loadRecipes() {
  return readJsonSafe(RECIPES_PATH, { version: "1.0", recipes: [] });
}

function loadLessons() {
  return readJsonSafe(LESSONS_PATH, { version: "1.0", lessons: [] });
}

export function loadCustomKits() {
  return readJsonSafe(CUSTOM_KITS_PATH, { version: "1.0", kits: [] });
}

function appendTelemetry(entry) {
  try {
    fs.mkdirSync(MEM_DIR, { recursive: true });
    fs.appendFileSync(TELEMETRY_PATH, JSON.stringify({ ts: new Date().toISOString(), ...entry }) + "\n", "utf8");
  } catch {}
}

function getTelemetryStats() {
  try {
    const lines = fs.readFileSync(TELEMETRY_PATH, "utf8").trim().split("\n").filter(Boolean);
    let ok = 0;
    for (const l of lines) {
      try { if (JSON.parse(l).ok) ok++; } catch {}
    }
    return { total_runs: lines.length, success_rate: lines.length ? Number((ok / lines.length).toFixed(3)) : 1.0 };
  } catch {
    return { total_runs: 0, success_rate: 1.0 };
  }
}

function loadLibrarySummary() {
  try {
    const idx = readJsonSafe(path.join(LIB_DIR, "index.json"), null);
    const asmMod = readJsonSafe(path.join(LIB_DIR, "assemblies", "ASM_SARN_F1_2026.json"), null);
    const asmCon = readJsonSafe(path.join(LIB_DIR, "assemblies", "ASM_SARN_CONCEPT_2026.json"), null);
    const parts = {};
    for (const asm of [asmMod, asmCon]) {
      for (const p of asm?.parts || []) {
        if (parts[p.part_id]) continue;
        const cPath = path.join(LIB_DIR, p.part_id, p.version, `${p.part_id}.part.json`);
        const c = readJsonSafe(cPath, null);
        if (c) {
          parts[p.part_id] = {
            version: c.version,
            category: c.category,
            mass_kg: c.mass_kg,
            bounds: c.bounds,
            sockets: (c.sockets || []).map((s) => ({ name: s.name, location: s.location })),
            paintable: (c.materials || []).filter((m) => m.paintable).map((m) => m.slot),
          };
        }
      }
    }
    return { indexed_parts: idx ? Object.keys(idx.parts || idx).length : Object.keys(parts).length, parts };
  } catch {
    return { indexed_parts: 0, parts: {} };
  }
}

function readHermesApiKey() {
  if (process.env.HERMES_API_KEY) return process.env.HERMES_API_KEY;
  try {
    const envText = fs.readFileSync(path.join(os.homedir(), ".hermes", ".env"), "utf8");
    const m = envText.match(/^API_SERVER_KEY=(.+)$/m);
    if (m) return m[1].trim();
  } catch {}
  return "";
}

export function getDocsMarkdown() {
  try {
    return fs.readFileSync(DOCS_PATH, "utf8");
  } catch {
    return "# STUDIO_API.md not found";
  }
}

export function getMemorySnapshot() {
  const rec = loadRecipes();
  const les = loadLessons();
  return {
    recipes: rec.recipes || [],
    lessons: les.lessons || [],
    stats: {
      recipes_count: (rec.recipes || []).length,
      lessons_count: (les.lessons || []).length,
      ...getTelemetryStats(),
    },
  };
}

export function getToolsManifest() {
  const mem = getMemorySnapshot();
  return {
    agent: "Apex — SARN+ State-Aware OTJ Race Engineer",
    docs_url: "/api/docs",
    tools: TOOLS_SCHEMA,
    saved_recipes: mem.recipes.map((r) => ({
      name: r.name,
      description: r.description,
      uses: r.uses || 0,
      step_count: (r.actions || []).length,
    })),
    memory_stats: mem.stats,
  };
}

function slugify(str) {
  return String(str || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_|_$/g, "")
    .slice(0, 40) || "custom_setup";
}

function clamp(n, lo, hi) {
  return Math.max(lo, Math.min(hi, Number(n)));
}

/**
 * Deterministic tool executor against live sharedState + persistent agent_memory.
 */
export function executeToolActions(actions, sharedState, applyPatchFn) {
  const results = [];
  const combinedPatch = {};
  const lib = loadLibrarySummary();

  const runOne = (act, depth = 0) => {
    if (!act || typeof act !== "object" || depth > 2) return;
    const tool = act.tool || act.name;
    const args = act.args || act.arguments || {};

    try {
      if (tool === "set_kit") {
        const skin = String(args.skin || "").toLowerCase();
        const customKits = loadCustomKits().kits || [];
        const customHit = customKits.find((k) => k.key === skin);
        if (!VALID_SKINS.includes(skin) && !customHit) throw new Error(`Unknown skin '${skin}'`);
        combinedPatch.spec = "concept";
        combinedPatch.wrapSkin = skin;
        if (SKIN_PBR[skin]) {
          combinedPatch.metal = SKIN_PBR[skin].metal;
          combinedPatch.rough = SKIN_PBR[skin].rough;
        } else if (customHit) {
          combinedPatch.metal = customHit.metal ?? 0.5;
          combinedPatch.rough = customHit.rough ?? 0.21;
        }
        results.push({ tool, args: { skin }, ok: true });
      } else if (tool === "create_custom_kit") {
        const key = slugify(args.name || "custom_kit");
        const label = String(args.name || key).trim();
        const body_hex = String(args.body_hex || "#146c5e");
        const highlight_hex = String(args.highlight_hex || "#d96b2c");
        const metal = typeof args.metal === "number" ? Number(clamp(args.metal, 0, 1).toFixed(2)) : 0.52;
        const rough = typeof args.rough === "number" ? Number(clamp(args.rough, 0.05, 0.85).toFixed(2)) : 0.21;
        const payload = {
          key,
          label,
          body_hex,
          highlight_hex,
          wordmark_hex: args.wordmark_hex || null,
          plus_hex: args.plus_hex || null,
          tire_hex: args.tire_hex || null,
        };
        const proc = spawnSync(CAD_PYTHON, [WRAP_GEN_SCRIPT, "--custom-json", JSON.stringify(payload)], {
          cwd: CAD_DIR,
          encoding: "utf8",
          timeout: 30000,
        });
        if (proc.status !== 0) {
          throw new Error(`Wrap generator failed: ${(proc.stderr || proc.stdout || "").slice(0, 200)}`);
        }
        const kitStore = loadCustomKits();
        const entry = { key, label, body_hex, highlight_hex, metal, rough, created_at: new Date().toISOString() };
        const idx = kitStore.kits.findIndex((k) => k.key === key);
        if (idx >= 0) kitStore.kits[idx] = entry;
        else kitStore.kits.push(entry);
        writeJsonSafe(CUSTOM_KITS_PATH, kitStore);
        combinedPatch.spec = "concept";
        combinedPatch.wrapSkin = key;
        combinedPatch.metal = metal;
        combinedPatch.rough = rough;
        combinedPatch.customKit = entry;
        results.push({ tool, args: { key, body_hex, highlight_hex }, ok: true });
      } else if (tool === "set_colors") {
        const out = {};
        if (typeof args.primary === "string" && args.primary.startsWith("#")) {
          out.primary = args.primary;
          combinedPatch.primary = args.primary;
        }
        if (typeof args.accent === "string" && args.accent.startsWith("#")) {
          out.accent = args.accent;
          combinedPatch.accent = args.accent;
        }
        results.push({ tool, args: out, ok: true });
      } else if (tool === "sharpen_detail") {
        combinedPatch.lod = 0;
        if (args.preset && VALID_CAMS.includes(args.preset)) {
          combinedPatch.camera = args.preset;
        }
        results.push({ tool, args: { lod: 0, ...(args.preset ? { preset: args.preset } : {}) }, ok: true });
      } else if (tool === "set_spec") {
        const spec = args.spec === "modular" ? "modular" : "concept";
        combinedPatch.spec = spec;
        results.push({ tool, args: { spec }, ok: true });
      } else if (tool === "set_camera") {
        const preset = String(args.preset || "").toLowerCase();
        if (!VALID_CAMS.includes(preset)) throw new Error(`Unknown camera '${preset}'`);
        combinedPatch.camera = preset;
        results.push({ tool, args: { preset }, ok: true });
      } else if (tool === "set_finish") {
        const out = {};
        if (typeof args.metal === "number" && !Number.isNaN(args.metal)) {
          out.metal = Number(clamp(args.metal, 0, 1).toFixed(2));
          combinedPatch.metal = out.metal;
        }
        if (typeof args.rough === "number" && !Number.isNaN(args.rough)) {
          out.rough = Number(clamp(args.rough, 0.05, 0.85).toFixed(2));
          combinedPatch.rough = out.rough;
        }
        results.push({ tool, args: out, ok: true });
      } else if (tool === "set_explode") {
        const amount = Number(clamp(args.amount ?? 0, 0, 1).toFixed(2));
        if (amount > 0 && args.switch_to_modular === true) {
          combinedPatch.spec = "modular";
        }
        combinedPatch.explode = amount;
        results.push({ tool, args: { amount }, ok: true });
      } else if (tool === "set_toggles") {
        const out = {};
        for (const k of ["turntable", "spinWheels", "showSockets", "wireframe"]) {
          if (typeof args[k] === "boolean") {
            out[k] = args[k];
            combinedPatch[k] = args[k];
          }
        }
        results.push({ tool, args: out, ok: true });
      } else if (tool === "set_lod") {
        const lod = Number(args.lod) === 0 ? 0 : 1;
        combinedPatch.lod = lod;
        results.push({ tool, args: { lod }, ok: true });
      } else if (tool === "inspect_part") {
        const q = String(args.query || "").toLowerCase();
        const hit = Object.entries(lib.parts).find(([k, v]) =>
          k.toLowerCase().includes(q) || String(v.category).toLowerCase().includes(q)
        );
        results.push({
          tool,
          args: { query: q },
          ok: true,
          data: hit ? { part_id: hit[0], ...hit[1] } : { available_parts: Object.keys(lib.parts) },
        });
      } else if (tool === "save_recipe") {
        const name = slugify(args.name);
        const recStore = loadRecipes();
        const st = { ...sharedState, ...combinedPatch };
        const recipeActions = Array.isArray(args.actions) && args.actions.length > 0
          ? args.actions
          : [
              { tool: "set_spec", args: { spec: st.spec } },
              ...(st.spec === "concept" ? [{ tool: "set_kit", args: { skin: st.wrapSkin } }] : []),
              { tool: "set_finish", args: { metal: st.metal, rough: st.rough } },
              { tool: "set_camera", args: { preset: st.camera } },
              { tool: "set_explode", args: { amount: st.explode } },
              {
                tool: "set_toggles",
                args: {
                  turntable: !!st.turntable,
                  spinWheels: !!st.spinWheels,
                  showSockets: !!st.showSockets,
                  wireframe: !!st.wireframe,
                },
              },
            ];
        const existingIdx = recStore.recipes.findIndex((r) => r.name === name);
        const entry = {
          name,
          description: args.description || `Custom studio preset '${name}' (${st.spec === "concept" ? st.wrapSkin : "modular"})`,
          actions: recipeActions,
          uses: existingIdx >= 0 ? (recStore.recipes[existingIdx].uses || 0) : 0,
          created_at: new Date().toISOString(),
        };
        if (existingIdx >= 0) recStore.recipes[existingIdx] = entry;
        else recStore.recipes.push(entry);
        writeJsonSafe(RECIPES_PATH, recStore);
        results.push({ tool, args: { name }, ok: true });
      } else if (tool === "run_recipe") {
        const name = slugify(args.name);
        const recStore = loadRecipes();
        const found = recStore.recipes.find(
          (r) => r.name === name || r.name.includes(name) || name.includes(r.name)
        );
        if (!found) throw new Error(`Recipe '${name}' not found`);
        found.uses = (found.uses || 0) + 1;
        writeJsonSafe(RECIPES_PATH, recStore);
        results.push({ tool, args: { name: found.name }, ok: true });
        for (const sub of found.actions || []) runOne(sub, depth + 1);
      } else if (tool === "record_lesson") {
        const topic = String(args.topic || "Studio Insight").trim();
        const insight = String(args.insight || "").trim();
        if (!insight) throw new Error("Lesson insight cannot be empty");
        const lesStore = loadLessons();
        const nextId = `L-${String((lesStore.lessons || []).length + 1).padStart(3, "0")}`;
        lesStore.lessons.push({
          id: nextId,
          topic,
          category: args.category || "workflow",
          insight,
          created_at: new Date().toISOString(),
        });
        writeJsonSafe(LESSONS_PATH, lesStore);
        results.push({ tool, args: { id: nextId, topic }, ok: true });
      } else {
        results.push({ tool, args, ok: false, error: `Unknown tool '${tool}'` });
      }
    } catch (err) {
      results.push({ tool, args, ok: false, error: err.message });
    }
  };

  for (const act of actions || []) runOne(act, 0);

  if (Object.keys(combinedPatch).length > 0) {
    applyPatchFn(combinedPatch);
  }

  for (const r of results) {
    appendTelemetry({ tool: r.tool, ok: r.ok, error: r.error || null });
  }

  return { results, appliedPatch: combinedPatch };
}

/**
 * Ultra-fast deterministic parser for instant direct commands & LLM fallback.
 */
function deterministicFallback(text, sharedState) {
  const t = text.toLowerCase();
  const actions = [];
  const notes = [];

  // Check saved recipes first
  const recStore = loadRecipes();
  for (const r of recStore.recipes || []) {
    const clean = r.name.replace(/_/g, " ");
    if (t.includes(r.name) || t.includes(clean)) {
      actions.push({ tool: "run_recipe", args: { name: r.name } });
      return {
        speech: `Running your saved recipe "${clean}" right now — ${r.description}.`,
        otj_tip: `Saved recipes compound your workflow: every macro in agent_memory/recipes.json becomes a 1-call tool.`,
        actions,
      };
    }
  }

  // Save recipe intent
  const saveMatch = text.match(/(?:save|remember|store)\s+(?:this|current|setup|kit|preset)?\s*(?:as|named|called)\s+["']?([a-zA-Z0-9 _-]{2,36})["']?/i);
  if (saveMatch) {
    const name = saveMatch[1].trim();
    actions.push({ tool: "save_recipe", args: { name } });
    return {
      speech: `Locked it in — saved this exact studio setup as "${name}". Anytime you say "run ${name}", I'll snap the car right back here.`,
      otj_tip: `Saved to tools/f1-configurator/agent_memory/recipes.json and exposed immediately in GET /api/tools.`,
      actions,
    };
  }

  // Record lesson intent
  const learnMatch = text.match(/(?:remember that|learn that|note that|lesson:)\s+(.+)/i);
  if (learnMatch) {
    const insight = learnMatch[1].trim();
    actions.push({ tool: "record_lesson", args: { topic: "Operator OTJ Note", insight, category: "workflow" } });
    return {
      speech: `Got it — logged that lesson into my long-term memory so I'll apply it on future builds.`,
      otj_tip: insight,
      actions,
    };
  }

  // Kit matching
  if (t.includes("baby blue") || t.includes("gulf")) {
    actions.push({ tool: "set_kit", args: { skin: "babyblue_copper" } });
    notes.push("Baby Blue + Liquid Copper (metallic 0.42 / rough 0.20)");
  } else if (t.includes("teal")) {
    actions.push({ tool: "set_kit", args: { skin: "teal_copper" } });
    notes.push("Racing Teal + Liquid Copper (metallic 0.56 / rough 0.21)");
  } else if (t.includes("obsidian") || t.includes("stealth") || t.includes("black")) {
    actions.push({ tool: "set_kit", args: { skin: "obsidian_chrome" } });
    notes.push("Obsidian Stealth + Chrome Crest");
  } else if (t.includes("glacier") || t.includes("white") || t.includes("pearl")) {
    actions.push({ tool: "set_kit", args: { skin: "glacier_works" } });
    notes.push("Glacier Pearl + Copper Works");
  } else if (t.includes("copper") && (t.includes("cyan") || t.includes("reveal") || t.includes("full copper"))) {
    actions.push({ tool: "set_kit", args: { skin: "copper_cyan" } });
    notes.push("Liquid Copper + Ice Cyan Reveal");
  }

  // Spec matching
  if (t.includes("modular") || t.includes("cad car") || t.includes("cad spec")) {
    actions.push({ tool: "set_spec", args: { spec: "modular" } });
    notes.push("Modular CAD 2026 (8 socket-driven parts)");
  } else if (t.includes("concept")) {
    actions.push({ tool: "set_spec", args: { spec: "concept" } });
  }

  // Camera matching
  if (t.includes("side")) actions.push({ tool: "set_camera", args: { preset: "side" } });
  else if (t.includes("front") || t.includes("nose")) actions.push({ tool: "set_camera", args: { preset: "front" } });
  else if (t.includes("rear") || t.includes("diffuser")) actions.push({ tool: "set_camera", args: { preset: "rear" } });
  else if (t.includes("top") || t.includes("overhead") || t.includes("plan")) actions.push({ tool: "set_camera", args: { preset: "top" } });
  else if (t.includes("cockpit") || t.includes("halo") || t.includes("helmet")) actions.push({ tool: "set_camera", args: { preset: "cockpit" } });
  else if (t.includes("hero") || t.includes("3/4") || t.includes("reset view")) actions.push({ tool: "set_camera", args: { preset: "hero" } });

  // Finish matching
  if (t.includes("matte") || t.includes("satin")) {
    actions.push({ tool: "set_finish", args: { metal: 0.28, rough: 0.42 } });
    notes.push("satin matte finish (roughness 0.42)");
  } else if (t.includes("chrome") || t.includes("mirror") || t.includes("gloss") || t.includes("shiny")) {
    actions.push({ tool: "set_finish", args: { metal: 0.85, rough: 0.10 } });
    notes.push("high-gloss mirror metallic finish (metal 0.85 / rough 0.10)");
  }

  // Explode
  if (t.includes("explode") || t.includes("apart") || t.includes("breakdown")) {
    const pct = t.includes("reassemble") || t.includes("close") || t.includes("0") ? 0 : 0.7;
    actions.push({ tool: "set_explode", args: { amount: pct } });
    if (pct > 0) actions.push({ tool: "set_toggles", args: { showSockets: true } });
    notes.push(pct > 0 ? "exploded modular sockets to 70% with 3D gizmos" : "reassembled sockets to 0%");
  } else if (t.includes("assemble") || t.includes("collapse")) {
    actions.push({ tool: "set_explode", args: { amount: 0 } });
  }

  // Toggles
  const toggles = {};
  if (t.includes("turntable") || t.includes("rotate") || t.includes("spin car")) {
    toggles.turntable = !(t.includes("stop") || t.includes("off"));
  }
  if (t.includes("wheel") && (t.includes("spin") || t.includes("roll") || t.includes("stop"))) {
    toggles.spinWheels = !(t.includes("stop") || t.includes("off"));
  }
  if (t.includes("socket") && !t.includes("explode")) {
    toggles.showSockets = !(t.includes("hide") || t.includes("off"));
  }
  if (t.includes("wireframe") || t.includes("mesh")) {
    toggles.wireframe = !(t.includes("off") || t.includes("solid"));
  }
  if (t.includes("stop everything") || t.includes("freeze")) {
    toggles.turntable = false;
    toggles.spinWheels = false;
  }
  if (Object.keys(toggles).length > 0) actions.push({ tool: "set_toggles", args: toggles });

  // LOD
  if (t.includes("lod0") || t.includes("cad hero") || t.includes("high poly")) {
    actions.push({ tool: "set_lod", args: { lod: 0 } });
  } else if (t.includes("lod1") || t.includes("browser lod")) {
    actions.push({ tool: "set_lod", args: { lod: 1 } });
  }

  if (actions.length > 0) {
    return {
      speech: `On it — updated the studio: ${notes.length ? notes.join(", ") : actions.map((a) => a.tool).join(", ")}.`,
      otj_tip: "In Three.js PBR, lower Clearcoat Roughness sharpens studio reflection bands while Metallic shifts specular tint from white dielectric clearcoat toward the base paint color.",
      actions,
    };
  }

  return {
    speech: `I'm live on the ${sharedState.spec === "concept" ? sharedState.wrapSkin.replace(/_/g, " ") + " Concept car" : "Modular CAD 2026 car"} at metallic ${sharedState.metal} and roughness ${sharedState.rough}. Ask me to swap a kit, explode the CAD sockets, tweak reflections, explain any part, or save a custom recipe.`,
    otj_tip: "Try saying: 'Switch to Racing Teal, side profile, and explain how clearcoat roughness works' or 'Run CAD socket breakdown'.",
    actions: [],
  };
}

function extractJsonObject(text) {
  const s = String(text || "").trim();
  // Strip markdown fences if present
  const fenced = s.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : s;
  const start = candidate.indexOf("{");
  const end = candidate.lastIndexOf("}");
  if (start >= 0 && end > start) {
    try {
      return JSON.parse(candidate.slice(start, end + 1));
    } catch {}
  }
  return null;
}

/**
 * Main entry point called by POST /api/copilot
 */
export async function handleCopilotMessage({ text, clientRole = "viewer", fastOnly = false }, sharedState, peers, applyPatchFn) {
  const userText = String(text || "").trim();
  if (!userText) {
    return { ok: false, error: "Empty message" };
  }

  const mem = getMemorySnapshot();
  const lib = loadLibrarySummary();
  const hermesKey = readHermesApiKey();
  const hermesUrl = process.env.HERMES_API_URL || "http://127.0.0.1:8642/v1/chat/completions";

  let plan = null;
  let brain = "deterministic";

  if (!fastOnly && hermesKey) {
    const compactParts = Object.fromEntries(
      Object.entries(lib.parts).map(([k, v]) => [k, { mass_kg: v.mass_kg, sockets: v.sockets?.map((s) => s.name), paintable: v.paintable }])
    );

    const customKits = loadCustomKits().kits || [];
    const systemPrompt = [
      `You are "Apex", an EXECUTING SARN+ Chief Race Engineer & OTJ Training Co-Pilot live inside the 3D F1 Studio.`,
      `CRITICAL RULE: NEVER just talk about doing something — ALWAYS emit concrete tool calls in "actions" so the live 3D studio actually changes in front of the operator!`,
      `- Want ANY new color combo on the Concept car (e.g. emerald & gold, purple & chrome, crimson & black)? Call create_custom_kit({name, body_hex, highlight_hex, metal, rough}) — it builds a REAL 4K wrap in 1.5s and hot-swaps it live!`,
      `- Want to fix/sharpen melted LOD1 louver gills on the Concept car? Call sharpen_detail({preset:"side"}) to switch to 260k-tri CAD Hero LOD0 without leaving the Concept car!`,
      `- Do NOT switch from "concept" to "modular" unless the user explicitly asks for Modular CAD or socket breakdown.`,
      `- Keep "speech" to 1-2 natural spoken sentences (no markdown — spoken via Kokoro HD voice).`,
      `LIVE STATE: ${JSON.stringify({ state: sharedState, peers })}`,
      `PARTS: ${JSON.stringify(compactParts)}`,
      `CUSTOM KITS: ${JSON.stringify(customKits.map((k) => k.key))}`,
      `TOOLS: set_kit({skin}), create_custom_kit({name,body_hex,highlight_hex,wordmark_hex?,plus_hex?,tire_hex?,metal?,rough?}), set_colors({primary,accent}), sharpen_detail({preset?}), set_spec({spec:concept|modular}), set_camera({preset:hero|front|rear|side|top|cockpit}), set_finish({metal:0..1,rough:0.05..0.85}), set_explode({amount:0..1,switch_to_modular?}), set_toggles({turntable,spinWheels,showSockets,wireframe}), set_lod({lod:0|1}), inspect_part({query}), save_recipe({name,description}), run_recipe({name}), record_lesson({topic,insight,category}).`,
      `RECIPES: ${JSON.stringify(mem.recipes.map((r) => r.name))}`,
      `LESSONS: ${JSON.stringify(mem.lessons.slice(-6).map((l) => `${l.id}: ${l.insight}`))}`,
      `Reply with ONLY valid JSON: {"speech":"...","otj_tip":"...","actions":[{"tool":"...","args":{}}]}`,
    ].join("\n");

    const messages = [
      { role: "system", content: systemPrompt },
      ...chatHistory.slice(-4),
      { role: "user", content: `[${clientRole}] ${userText}` },
    ];

    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 30000);
      const resp = await fetch(hermesUrl, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${hermesKey}`,
        },
        body: JSON.stringify({
          model: process.env.HERMES_COPILOT_MODEL || "hermes-agent",
          reasoning_effort: "low",
          messages,
          temperature: 0.35,
          max_tokens: 650,
        }),
        signal: controller.signal,
      });
      clearTimeout(timeout);

      if (resp.ok) {
        const data = await resp.json();
        const content = data?.choices?.[0]?.message?.content || "";
        const parsed = extractJsonObject(content);
        if (parsed && typeof parsed.speech === "string") {
          plan = {
            speech: parsed.speech.trim(),
            otj_tip: typeof parsed.otj_tip === "string" ? parsed.otj_tip.trim() : "",
            actions: Array.isArray(parsed.actions) ? parsed.actions : [],
          };
          brain = "hermes-llm";
        } else if (content.trim()) {
          // Model returned plain text; pair with deterministic action extractor
          const fb = deterministicFallback(userText, sharedState);
          plan = {
            speech: content.replace(/[#*`]/g, "").trim().slice(0, 320),
            otj_tip: fb.otj_tip,
            actions: fb.actions,
          };
          brain = "hermes-hybrid";
        }
      }
    } catch {
      // Fall through cleanly to deterministic engine
    }
  }

  if (!plan) {
    plan = deterministicFallback(userText, sharedState);
    brain = "fast-local";
  }

  const exec = executeToolActions(plan.actions, sharedState, applyPatchFn);

  try {
    fs.appendFileSync(
      DEBUG_LOG_PATH,
      JSON.stringify({ ts: new Date().toISOString(), clientRole, userText, brain, actions: exec.results, speech: plan.speech }) + "\n",
      "utf8"
    );
  } catch {}

  // Update short rolling history
  chatHistory.push({ role: "user", content: userText });
  chatHistory.push({ role: "assistant", content: plan.speech });
  while (chatHistory.length > MAX_HISTORY) chatHistory.shift();

  const updatedMem = getMemorySnapshot();
  return {
    ok: true,
    brain,
    speech: plan.speech,
    otj_tip: plan.otj_tip || "",
    actions_executed: exec.results,
    applied_patch: exec.appliedPatch,
    state: { ...sharedState },
    memory_stats: updatedMem.stats,
  };
}
