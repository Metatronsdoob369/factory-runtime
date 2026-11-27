# SARN+ 2026 Studio & OTJ Co-Pilot API Reference (`STUDIO_API.md`)

This document is the **living API manual** read by both operators and the **Apex** state-aware Race Engineer co-pilot.

---

## 1. Coordinate & Pipeline Conventions (Ground Truth)
- **Canonical Frame**: Right-handed, meters, `+X = forward (nose)`, `+Y = left`, `+Z = up`, `Z_min = 0.000 m` (tire contact patch), `X = 0` at mid-wheelbase.
- **Three.js Basis Transform**: `W_three = B · W_blender · Bᵀ` where `B` maps `(X, Y, Z)_blender -> (X, Z, -Y)_three`.
- **glTF Texture Swap Rule**: When swapping PNG wraps onto GLB materials (`M_SARN_SideWrap`, `M_SARN_TopWrap`, `M_Tire_SARN`), ALWAYS set `tex.flipY = false` and `tex.colorSpace = THREE.SRGBColorSpace`.
- **Assemblies**:
  - `concept` → `ASM_SARN_CONCEPT_2026.json` (`SM_ConceptSARN` v1.0.0, `5.59 × 2.25 × 1.21 m`, `LOD0=260,000` / `LOD1=94,999` tris, 5 official 4K `SARN+` wraps).
  - `modular` → `ASM_SARN_F1_2026.json` (8 socket-driven gated CAD parts: `SM_Chassis` v1.1.0, `SM_FrontWing` v1.1.0, `SM_RearWing` v1.1.0, `SM_Halo` v1.1.0, `SM_Wheel` v1.0.1, `SM_WheelRear` v1.0.0; `5.05 × 1.88 × 1.05 m`, 7 sockets).

---

## 2. Live HTTP & WebSocket Endpoints

| Endpoint | Method | Purpose |
|---|---|---|
| `/ws?role=viewer\|remote\|agent` | WS | Real-time state sync hub (`hello`, `patch`, `orbit`, `peers`, `copilot_event`) |
| `/api/remote-info` | GET | Active LAN, Tailscale, and HTTPS tunnel URLs + peer counts + live `state` |
| `/api/tools` | GET | Self-describing JSON Schema tool manifest + dynamically learned recipes |
| `/api/docs` | GET | Returns this living API reference (`STUDIO_API.md`) |
| `/api/copilot` | POST | Send voice transcript or text `{ text, clientRole }` → executes tools, updates live 3D studio, returns `{ speech, otj_tip, actions_executed, state, memory_stats }` |
| `/api/copilot/memory` | GET | Inspect accumulated `recipes.json`, `lessons.json`, and tool execution telemetry |

---

## 3. Built-In Studio Tools

1. **`set_kit({ skin })`** — Hot-swaps 4K official `SARN+` wrap on `concept` car:
   - `babyblue_copper` (Baby Blue + Liquid Copper Hero)
   - `teal_copper` (Racing Teal + Liquid Copper)
   - `copper_cyan` (Liquid Copper + Ice Cyan Reveal)
   - `obsidian_chrome` (Obsidian Stealth + Chrome Crest)
   - `glacier_works` (Glacier Pearl + Copper Works)
2. **`set_spec({ spec })`** — Hot-swaps full vehicle GLB assembly (`"concept"` | `"modular"`).
3. **`set_camera({ preset })`** — Smoothly flies studio camera (`"hero"` | `"front"` | `"rear"` | `"side"` | `"top"` | `"cockpit"`).
4. **`set_finish({ metal, rough })`** — Live PBR metallic (`0.0–1.0`) and clearcoat roughness (`0.05–0.85`).
5. **`set_explode({ amount })`** — Socket-axis exploded view (`0.0–1.0`, shows full 8-part CAD breakdown on `modular`).
6. **`set_toggles({ turntable, spinWheels, showSockets, wireframe })`** — Toggle live show & engineering overlays.
7. **`set_lod({ lod })`** — Switch mesh detail (`1` = Browser LOD1, `0` = CAD Hero LOD0).
8. **`inspect_part({ query })`** — Reads real `.part.json` contracts from `library/` (bounds, mass, sockets, paintable slots) to answer grounded engineering questions.
9. **`save_recipe({ name, description, actions })`** — Saves a multi-step sequence into `agent_memory/recipes.json` as a permanent 1-call tool.
10. **`run_recipe({ name })`** — Executes any saved recipe by name.
11. **`record_lesson({ topic, insight, category })`** — Stores a verified OTJ insight or tool-usage pitfall in `agent_memory/lessons.json` so Apex improves across sessions.

---

## 4. Mac Mic + BlackHole Audio Workflow
- **Input (Mic)**: Open `/` or `/remote` in Chrome/Safari on the **Mac** (or iPhone) and tap the **Voice Mic** button. Speech is captured locally via the Mac's built-in microphone and sent over HTTPS/WSS to the bench — no bench microphone required.
- **Output (Speakers / BlackHole)**: Spoken OTJ replies play directly through the browser (`speechSynthesis`), routing cleanly to Mac speakers or **BlackHole** (select BlackHole / Multi-Output Device in macOS Sound Output if recording or routing into OBS/DAW).
