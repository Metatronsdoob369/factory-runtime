# Operator Preferences & Standing Guardrails (Read-Only)

- **Filesystem Performance**: Keep active Git worktrees and container mounts on native Linux `ext4` (`/home/themachinist/factory_runtime/worktrees`) — avoid `/mnt/c` cross-OS filesystem latency during compilation and test runs.
- **DCC Versions**: Default to **Blender 5.2** (`/mnt/c/Tools/Blender 5.2/blender.exe`) and **Unreal Engine 5.8.3** (`C:\Program Files\Epic Games\UE_5.8`).
- **8 GB RTX 3070 Discipline**: Always check GPU Guardian (`http://127.0.0.1:8790/api/state`) before starting GPU tasks; never stack UE 5.8, ComfyUI, and Blender GPU concurrently. Use RunPod 48 GB for heavy burst renders and Raspberry Pi 5 (16 GB) for out-of-band polling/scouting.
- **Spend & Outward Gates**: Paid cloud generations (`hi3d`, `World Labs`, `FAL`, `RunPod`) and external publishing require explicit operator approval.
- **Durable Hall Memory**: Cross-project architectural milestones sync to `/home/themachinist/Hive` per `00-Director/Memory-Protocol.md`; repo-local ticket execution telemetry stays in `memory/ledger.md` and `memory/runs/`.
