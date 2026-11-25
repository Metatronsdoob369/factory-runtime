# TKT-005 Live Show-Me Demonstration

## What this demo proves

`live_demo.sh` runs the actual built deliverable — not unit tests — and writes four
human-inspectable artifacts into `$DEMO_OUT_DIR`:

### Step 1 — Positive-control: headless Blender 5.2 PASS
Invokes `tools/part-validator/validate-parts.sh` against the vendored
`examples/parts/` directory and `ASM_OpenWheel_Base.json` assembly manifest.
Blender exits `0`; the written `pass_report.json` must show
`passed >= 4` and `failed == 0`.

### Step 2 — Negative-control: headless Blender 5.2 FAIL-CLOSED
Same script, now against `tests/bad_parts/` (no assembly).
Blender **must** exit non-zero (`--python-exit-code 1` wired through the wrapper)
and `fail_report.json` must contain all five expected Nodrone defect codes:
`BOUNDS`, `MISSING_SLOT`, `EXTRA_SLOT`, `LIVERY_UV_OVERLAP`, `MISSING_SOCKET`.

### Step 3 — Visual render: 1280×720 socket-assembled open-wheel car
Runs `render-assembly-proof.py` in headless Blender 5.2 (CPU-safe WORKBENCH engine).
Writes `render.png` (>= 10 KB, valid PNG header).
The image shows the full `SM_Body + SM_RearWing + 4× SM_Wheel` assembly
placed at their respective `SOCKET_*` transforms under a 3/4 studio camera.

### Step 4 — Machine-readable summary
`showme.json` aggregates the PASS result, FAIL-CLOSED exit code, all five caught
error codes, and the render file size for downstream Factory Showroom ingestion.

## What to inspect

| Artifact | What to look at |
|---|---|
| `pass_report.json` | `"passed": 4, "failed": 0, "mesh_checks": true` |
| `fail_report.json` | non-zero exit recorded; all 5 error codes present |
| `render.png` | 1280×720 image of assembled open-wheel car (open it!) |
| `showme.json` | overall `"verdict": "PASS"` summary with all step details |

Run `DEMO_OUT_DIR=/tmp/tkt005_demo bash live_demo.sh` to reproduce live.
