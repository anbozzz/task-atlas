# Task Atlas · 任务与产物

Task Atlas is a macOS sidebar plugin for Orca. Browse Tasks by Bot, see what a Run still needs, find deliverables, and reopen the Chat or terminal they came from.

在 Orca 右侧栏按 Bot 看 Task、文档、图片和链接。还没派发的 Task 也会出现在 Run 里。可以按标题或 Orca 已索引的正文搜本机 Chat。

## Install · 安装

Use Orca **1.4.286 or later on macOS**. This release was verified on Orca 1.4.287.

```sh
orca plugin install anbozzz/task-atlas@v1.4.2
```

You can also go to **Settings → Plugins → Add plugin → From a Git URL** and paste `https://github.com/anbozzz/task-atlas#v1.4.2`. Review the permissions, confirm installation, then open **任务与产物** in the right sidebar. To update a Git installation, run `orca plugin update anbozzz.task-atlas`.

## Screenshots · 界面

The screenshots use a fictional knowledge-base project and show the actual plugin panel.

| Bot workspace · Bot 工作台 | Run and Task detail · Run 下钻 |
| --- | --- |
| [![Task list and deliverable filters](docs/images/workspace.png)](docs/images/workspace.png) | [![Run detail with related Chat and deliverables](docs/images/run.png)](docs/images/run.png) |

![Workflow map showing how a Run splits into Tasks and how each Task relates to Sessions and deliverables](docs/images/workflow.png)

## Use it in your project · 接入自己的项目

1. **Select a Bot** to see its Tasks and deliverables. Select a **Run** for the complete Task list. A Chat can exist independently of a Run.
2. **Open a Task** to see its associated Chat, terminal sessions, and deliverables. **打开 Chat** or **打开 Session** takes you back to the source when Orca can locate it.
3. **Add a receipt** if you want project files and links listed as formal deliverables. Existing Orca Tasks and Chats are visible without receipts.

在 Orca 已管理的本机工作区里，让负责该 Task 的 Bot 保存一份回执，例如 `harness-logs/run_example/001-s4-builder-receipt-guide.md`。把目录名和 Task ID 换成当前 Orca 里的真实 ID。用 `orca orchestration run-list --json` 和 `orca orchestration task-list --run <run_id> --json` 查找它们。`Session ID` 可从原对话的「Copy Orca Session ID」取得。

```markdown
# 首次使用指南回执

Bot: 文档
Task ID: task_example
Session ID: orca_session_id:9f7c6e11-77b0-4098-8e5b-97c30f6f7c44

## 交付物

- [首次使用指南](docs/getting-started.md)
- [知识库首页预览](docs/library-preview.png)
- [团队知识库](https://example.com/library)
```

文件链接可使用相对工作区根目录的路径。把示例链接换成实际产物，保存后点侧栏右上角刷新。希望从交付跳回原对话时，请填真实 Session ID。回执示例也可从侧栏右上角「运作图」打开。

## Permissions · 权限

This trusted Node worker runs with your macOS account's access. It reads local Orca records and project receipts. `workspace:read` tracks the active workspace so the sidebar can follow the Bot. `workspace:write` switches workspaces when you open a Session. File previews use macOS Quick Look.

Chat body search uses Orca's local index. Native Chat navigation uses a desktop interface that may change across Orca versions. When Orca can read the transcript but cannot reopen the Session, the panel offers a recent transcript preview.

## Development · 开发

```sh
git clone https://github.com/anbozzz/task-atlas.git
cd task-atlas
orca plugin validate .
orca plugin dev load .
```

Follow Orca's permission prompt to open the development copy. The panel source is in `src/panel.html` and `src/panel.js`. The local Orca integration starts in `src/worker.mjs`.

[MIT License](LICENSE)
