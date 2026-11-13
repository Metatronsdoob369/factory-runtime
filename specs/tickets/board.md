# Factory Kanban Board

- **Status Lifecycle**: `draft` -> `ready` -> `running` -> `verifying` -> `done` (or `waiting` / `blocked`)
- **Execution Mode**: `solo` (single ephemeral worker) or `team` (parallel / multi-agent worker team)
- **Concurrency & Dependencies**: Track active `runs`, `parallel` lane safety, and upstream ticket `dependency` / `waiting` chains.

| Ticket ID | Track | Mode (`solo`/`team`) | Risk Tier | Stage | Status (`draft`/`ready`/`done`) | Dependencies & Runs | Branch / Worktree | Notes |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| *(Queue empty — ready for Ticket 001)* | — | `solo` | — | `01_routing` | `draft` | `dependency: none`, `runs: 0` | — | Use Router intake to register tickets |
