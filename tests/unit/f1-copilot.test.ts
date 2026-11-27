import { describe, expect, test } from "bun:test";
import {
  executeToolActions,
  getDocsMarkdown,
  getMemorySnapshot,
  getToolsManifest,
  handleCopilotMessage,
} from "../../tools/f1-configurator/copilot.mjs";

describe("Apex State-Aware OTJ Co-Pilot (TKT-007)", () => {
  test("exposes self-describing tool schema and living STUDIO_API.md docs", () => {
    const manifest = getToolsManifest();
    expect(manifest.tools.length).toBeGreaterThanOrEqual(11);
    const names = manifest.tools.map((t) => t.name);
    expect(names).toContain("set_kit");
    expect(names).toContain("save_recipe");
    expect(names).toContain("run_recipe");
    expect(names).toContain("record_lesson");

    const docs = getDocsMarkdown();
    expect(docs).toContain("STUDIO_API.md");
    expect(docs).toContain("BlackHole");
  });

  test("executes kit + camera + explode tools and mutates sharedState cleanly", () => {
    const state = {
      spec: "concept",
      wrapSkin: "babyblue_copper",
      camera: "hero",
      lod: 1,
      explode: 0,
      metal: 0.42,
      rough: 0.2,
      spinWheels: false,
      turntable: false,
      showSockets: false,
      wireframe: false,
    };
    const patches = [];
    const applyPatch = (p) => {
      Object.assign(state, p);
      patches.push(p);
    };

    const res = executeToolActions(
      [
        { tool: "set_kit", args: { skin: "teal_copper" } },
        { tool: "set_camera", args: { preset: "side" } },
        { tool: "set_finish", args: { metal: 0.62, rough: 0.18 } },
      ],
      state,
      applyPatch
    );

    expect(res.results.every((r) => r.ok)).toBe(true);
    expect(state.wrapSkin).toBe("teal_copper");
    expect(state.camera).toBe("side");
    expect(state.metal).toBe(0.62);
    expect(patches.length).toBe(1);
  });

  test("deterministic fast-path runs saved recipes cleanly", async () => {
    const state = {
      spec: "concept",
      wrapSkin: "babyblue_copper",
      camera: "hero",
      lod: 1,
      explode: 0,
      metal: 0.42,
      rough: 0.2,
      spinWheels: false,
      turntable: false,
      showSockets: false,
      wireframe: false,
    };
    const res = await handleCopilotMessage(
      { text: "Run cad socket breakdown", clientRole: "remote", fastOnly: true },
      state,
      { viewers: 1, remotes: 1 },
      (p) => Object.assign(state, p)
    );

    expect(res.ok).toBe(true);
    expect(state.spec).toBe("modular");
    expect(state.explode).toBe(0.65);
    expect(state.showSockets).toBe(true);
    expect(getMemorySnapshot().stats.recipes_count).toBeGreaterThanOrEqual(3);
  });
});
