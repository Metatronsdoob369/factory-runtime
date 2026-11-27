---
ticket_id: TKT-007
track: software
risk_tier: medium
status: ready
objective: Build "Apex" — a state-aware, voice-enabled OTJ Training & Studio Co-Pilot embedded across the SARN+ 2026 F1 Configurator, Mobile/Mac Pit-Wall Remote, Live Blender 5.2, and CadQuery/CADCraft workbenches, backed by a self-describing tool API, living docs, Mac/BlackHole-friendly browser voice transport, and a self-improving recipe/lesson memory loop.
in_scope:
  - tools/f1-configurator/copilot.mjs
  - tools/f1-configurator/server.mjs
  - tools/f1-configurator/index.html
  - tools/f1-configurator/remote.html
  - tools/f1-configurator/app.js
  - tools/f1-configurator/styles.css
  - tools/f1-configurator/docs/STUDIO_API.md
  - tools/f1-configurator/agent_memory/recipes.json
  - tools/f1-configurator/agent_memory/lessons.json
  - tests/unit/f1-copilot.test.ts
non_goals:
  - Do not require a physical microphone attached to the Windows/WSL2 bench
  - Do not hardcode API keys or secrets inside committed source files
  - Do not modify immutable factory_runtime contracts or locked evals
---

# TKT-007 — State-Aware Voice OTJ Race Engineer & Self-Improving Studio Co-Pilot ("Apex")

## 1. Problem Statement & Operator Vision
The SARN+ 2026 F1 studio currently has:
- A live Three.js browser configurator (`tools/f1-configurator/`) with 5 official 4K wraps (`SM_ConceptSARN`) + gated modular CAD assembly (`ASM_SARN_F1_2026`),
- A zero-latency WebSocket Mobile Pit-Wall Remote (`/remote` + `/ws` + Cloudflare HTTPS/WSS tunnel),
- Parametric CadQuery CAD (`tools/cad-factory/`), CADCraft drafting, and live Blender 5.2 MCP tooling,
- A live Hermes OpenAI-compatible API server on `http://127.0.0.1:8642/v1/chat/completions`.

What is missing is an **embedded, state-aware voice co-pilot ("Apex")** that turns the studio into an interactive **on-the-job (OTJ) training and co-creation bench**:
1. **Bench has no mic, Mac has mic + BlackHole audio**: Voice capture and playback must run cleanly in the browser (`/` and `/remote`) over HTTPS/WSS so the operator can speak on their Mac (or iPhone), route spoken replies out through Mac speakers or **BlackHole**, and drive the bench's 3D viewport in real time.
2. **State-aware action + teaching**: The agent always knows the live car spec, active 4K wrap, metallic/roughness PBR values, camera angle, explode percentage, LOD, connected peers, and gated `.part.json` socket contracts — and mutates the live studio *while* explaining the engineering "why" concisely.
3. **API wrapped in living docs**: Every studio, CAD, and Blender action is exposed via a self-describing JSON Schema tool registry (`GET /api/tools`) mirrored in `tools/f1-configurator/docs/STUDIO_API.md`, giving both the human and the model one ground-truth specification.
4. **Self-improving tool loop**: Every tool execution is logged with outcomes; successful multi-step workflows can be saved as reusable named **Recipes** (`agent_memory/recipes.json`, immediately exposed as callable tools), and newly discovered fixes/pitfalls are distilled into **Lessons** (`agent_memory/lessons.json`) injected back into the agent's context on subsequent turns.

---

## 2. Architecture

```text
Mac / iPhone Browser (Mic In -> Web Speech STT, Voice Out -> Mac Speakers / BlackHole)
        │  HTTPS + WSS (/api/copilot, /ws?role=viewer|remote|agent)
        ▼
tools/f1-configurator/server.mjs (Shared Live State Hub on :8796)
        ├──► tools/f1-configurator/copilot.mjs ("Apex" OTJ Race Engineer)
        │      ├── Reads live sharedState + /library/*.part.json contracts
        │      ├── Reads tools/f1-configurator/docs/STUDIO_API.md + TOOLS schema
        │      ├── Reads/Writes agent_memory/{recipes.json, lessons.json, telemetry_log.jsonl}
        │      └── Calls Hermes local LLM (http://127.0.0.1:8642/v1/chat/completions)
        │          with fast local intent fallback if upstream LLM is offline/slow
        ├──► Workbench Adapter A (v1 Live): Three.js Studio Configurator (/ws broadcast)
        ├──► Workbench Adapter B (v2 Hermes/Plugin): Live Blender 5.2 bpy/MCP bridge
        └──► Workbench Adapter C (v2 Hermes/Plugin): CadQuery + CADCraft parametric rebuilds
```

---

## 3. Requirements

### Phase 1 — Live Studio Voice Co-Pilot & Self-Improving Core (Delivered in v1)
1. **Self-Describing Tool API (`GET /api/tools`, `POST /api/copilot`, `GET /api/copilot/memory`)**:
   - Exposes typed tool definitions (`set_kit`, `set_spec`, `set_camera`, `set_finish`, `set_explode`, `set_toggles`, `set_lod`, `inspect_part`, `save_recipe`, `run_recipe`, `record_lesson`) plus living docs at `GET /api/docs`.
   - Every tool call executes deterministically against `sharedState`, broadcasts live patches to all connected desktop viewers & mobile remotes over `/ws`, and appends a structured outcome record to `agent_memory/telemetry_log.jsonl`.
2. **State-Aware OTJ Personality ("Apex")**:
   - Reads live `sharedState`, active part contracts from `library/`, accumulated `lessons.json`, and saved `recipes.json`.
   - Uses local Hermes API (`http://127.0.0.1:8642/v1/chat/completions`, reading `API_SERVER_KEY` from `~/.hermes/.env` at runtime — never hardcoded) to return structured `{ speech, actions, otj_tip, lesson }` JSON, with a deterministic zero-latency fallback parser if the LLM times out or is unavailable.
3. **Self-Improving Memory Loop (`tools/f1-configurator/agent_memory/`)**:
   - `save_recipe(name, description, actions)` persists a named multi-step macro into `recipes.json` so future turns can call `run_recipe(name)` in one shot.
   - `record_lesson(topic, insight, category)` persists verified pitfall guards & OTJ coaching notes into `lessons.json` and surfaces them in the system prompt and UI memory counter.
4. **Mac + BlackHole-Ready Voice Dock (`/` and `/remote`)**:
   - Push-to-talk & continuous voice capture via Web Speech API (`SpeechRecognition` / `webkitSpeechRecognition`) + text fallback.
   - Spoken voice replies via browser `speechSynthesis` (routes cleanly to Mac speakers or BlackHole virtual audio device) with mute toggle, speech rate control, live tool-execution pills, OTJ coaching note card, and live `Recipes · Lessons` counter.

### Phase 2 — Live Blender 5.2 & CAD Workbench Adapters (Next Hermes Expansion)
1. **Blender 5.2 Live Adapter (`adapters/blender_adapter.mjs`)**:
   - Connects to the live Blender add-on/MCP socket to read `get_scene_info` (active object, edit/paint mode, material node graph), execute safe `bpy` edits (`set_shader_pbr`, `split_creases`, `export_to_configurator`), and verify via viewport capture.
2. **CAD Parametric & Drafting Adapter (`adapters/cad_adapter.mjs`)**:
   - Reads/edits `tools/cad-factory/f1_2026_spec.py` parameters within FIA envelope bounds, triggers `CadQuery` rebuild + `normalize_cad_parts_blender.py` + `library_gate.py`, and hot-reloads the updated GLB into the Three.js studio over `/ws`.
   - Bridges `CADCraft` 2D/3D drafting commands (`line`, `offset`, `circle`, `inspect_drawing`) for interactive aero cross-section coaching.
3. **Mac Native BlackHole Audio Bridge (Optional Phase 2)**:
   - Optional WebRTC / PCM audio loop if the operator wants raw Whisper STT instead of browser `SpeechRecognition`, keeping browser audio playback routed cleanly to Mac BlackHole for OBS/recording.

---

## 4. Acceptance Criteria & Verification Plan
- `GET /api/tools` returns valid JSON Schema for all built-in tools + dynamically registered recipes.
- `POST /api/copilot` with `"Switch to racing teal, side profile, and explain why the clearcoat roughness matters"` mutates `sharedState` (`wrapSkin: "teal_copper"`, `camera: "side"`), broadcasts `/ws` patch to connected viewers, returns spoken OTJ explanation, and logs execution in `telemetry_log.jsonl`.
- `POST /api/copilot` saving a new recipe (`save_recipe`) persists to `recipes.json` and makes `run_recipe` execute it cleanly on the next turn.
- `POST /api/copilot` recording a lesson (`record_lesson`) persists to `lessons.json` and increments the live memory counter in the UI.
- Both `/` (Desktop Studio) and `/remote` (Mac/iPhone Pit-Wall Remote) render the Voice OTJ Co-Pilot dock with working mic toggle, text input, voice playback toggle, and live action pills.
