# Skill: Workstation & Factory Domain Context (`project-context`)

## Host & Compute Environment
- **Workstation**: `t5820-wsl` (`Ubuntu 24.04 LTS`, native `/dev/sdc` `ext4`, Xeon W-2145 128 GB host RAM, RTX 3070 `8192 MiB` VRAM).
- **GPU Guardian**: `http://127.0.0.1:8790/api/state` tracks live VRAM across WSL (`ComfyUI`), Windows (`UE 5.8.3`, `Blender 5.2`, `Hi3D`), and browsers.
- **Burst & Edge Peers**: RunPod `48 GB` VRAM (`runpod` MCP) for heavy renders/training; Raspberry Pi 5 `16 GB` on Tailscale for out-of-band polling, scouting, and counterparty verification.
- **Spatial & Media Skill Router**: `~/.claude/skills/spatial-media-factory/SKILL.md`.
