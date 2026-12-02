# Task Atlas · 任务与产物

A macOS sidebar plugin for Orca. Browse Runs and Tasks by Bot, find documents, images, and links, and open the original Session.

Orca 的 macOS 侧栏插件。按 Bot 查看 Run、Task 和交付物，直接打开关联的 Session。

## Install · 安装

Requires **macOS and Orca 1.4.286 or later**. Tested on Orca 1.4.286.

```sh
orca plugin install anbozzz/task-atlas@v1.3.2
```

Review the source and permissions in Orca, then follow the command Orca prints to approve installation. Open **任务与产物** from the right sidebar. The plugin follows the current Bot. Select a Run for its full Task list, or filter deliverables by documents and files, images, or links.

核对 Orca 显示的来源和权限，按提示确认安装。打开右侧栏「任务与产物」，切换 Bot 即可查看对应的 Task 和交付物。点击 Run 可查看完整清单，包括尚未派发的 Task。

## Session links and deliverables · Session 与交付物

The plugin reads local Orca records, including Tasks that have no Session yet. It also reads optional handoff receipts under `harness-logs/<run_id>/` in your projects. Use the **运作图** button in the panel for a receipt example. When a receipt includes a Session ID, its deliverables can link back to the original Session. File previews use macOS Quick Look.

Native chat navigation uses an internal desktop interface that may change across Orca versions. If a Session cannot be opened, the panel offers a recent transcript preview when Orca can still read it.

## Permissions · 权限

The trusted Node worker runs with your macOS account's access. It reads local Orca records and project receipts. Orca's `workspace:read` capability tracks the active Bot. The plugin uses `workspace:write` when you click **打开 Session**, to show the target workspace. External links open when you click them.

## License · 许可证

[MIT](LICENSE)
