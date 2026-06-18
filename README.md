# agent-replay

> Local-first flight recorder for AI coding sessions.

`agent-replay` 是一个本地优先的 **AI 代码可回放调试器**。它记录 AI 编程过程中的 prompt、工具调用、命令执行、文件快照和 diff，并生成一个漂亮的 HTML 时间线报告，帮助你复盘“AI 到底做了什么”。

[![Node.js](https://img.shields.io/badge/node-%3E%3D20-339933?style=flat-square&logo=node.js&logoColor=white)](https://nodejs.org/)
[![TypeScript](https://img.shields.io/badge/TypeScript-ready-3178c6?style=flat-square&logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Local first](https://img.shields.io/badge/local--first-yes-7c3aed?style=flat-square)](#安全默认值)
[![Security](https://img.shields.io/badge/security-redaction--by--default-0f766e?style=flat-square)](#安全默认值)

## 为什么需要 agent-replay？

AI 编程工具越来越强，但过程经常不透明：

- AI 当时收到了什么任务？
- 它读了哪些文件、调用了哪些工具？
- 它执行了什么命令，输出是什么？
- 哪一步开始失败？
- 文件到底被改了什么？
- 报告里会不会泄露 token 或 `.env`？

`agent-replay` 就像给 AI 编程过程装了一个“飞行记录仪”。

## 核心特性

- **时间线回放**：记录 prompt、note、tool、command、snapshot、diff
- **漂亮报告**：生成独立 HTML 仪表盘报告，支持搜索和事件过滤
- **命令记录**：保存命令、耗时、exit code、stdout/stderr 摘要
- **超时控制**：`agent-replay run --timeout 120000 -- npm test`
- **文件快照**：保存修改前快照，并生成 unified diff
- **整仓 diff**：`agent-replay git-diff` 记录当前 Git 仓库整体变更
- **安全默认值**：自动脱敏常见密钥，拒绝记录 `.env`、私钥、大文件和二进制文件
- **本地优先**：数据默认只保存在当前项目的 `.agent-replay/` 目录

## 快速开始

```bash
npm install
npm run build
```

创建一次 AI 编程会话：

```bash
agent-replay start --name "fix-login-bug"
```

记录任务：

```bash
agent-replay prompt "修复登录后刷新页面丢失 session 的 bug"
```

记录工具调用：

```bash
agent-replay tool read-file src/auth.ts --status ok --message "读取登录状态恢复逻辑"
```

记录文件快照：

```bash
agent-replay snapshot src/auth.ts
```

执行命令并记录：

```bash
agent-replay run --timeout 120000 -- npm test
```

修改代码后记录 diff：

```bash
agent-replay diff src/auth.ts
agent-replay git-diff
```

生成 HTML 报告：

```bash
agent-replay report
```

报告会输出到：

```txt
.agent-replay/reports/<session-id>.html
```

## CLI 命令

```bash
agent-replay start --name <name>             # 创建新会话并设为活动会话
agent-replay prompt <text>                  # 记录用户或系统 prompt
agent-replay note <text>                    # 记录备注
agent-replay tool <name> [target]            # 记录工具调用
agent-replay run --timeout <ms> -- <command> # 执行命令并记录结果
agent-replay snapshot <file>                 # 保存文件当前快照
agent-replay diff <file>                     # 与最近一次快照比较并记录 diff
agent-replay git-diff [--staged]             # 记录整仓 Git diff
agent-replay list                            # 列出所有会话
agent-replay show [sessionId]                # 查看会话摘要
agent-replay report [sessionId]              # 生成 HTML 报告
```

## 报告里有什么？

HTML 报告包含：

- 会话健康度
- 命令成功率
- 事件总数
- 变更文件数量估算
- 安全脱敏摘要
- 失败命令摘要
- 慢命令 Top 3
- 时间线事件详情
- diff 高亮
- 原始 JSON 查看和复制

## 安全默认值

`agent-replay` 默认会尽量避免把敏感内容写入报告：

- 命令输出、diff 和报告原始 JSON 会自动脱敏常见密钥
- `.env`、私钥、证书、credentials 文件默认拒绝 snapshot/diff
- 大于 1MB 的文件默认拒绝 snapshot/diff
- 二进制文件默认拒绝 snapshot/diff

支持自动脱敏：

- GitHub token
- GitHub fine-grained PAT
- OpenAI / Anthropic key
- JWT
- 数据库 URL
- 私钥块
- 常见 `TOKEN=xxx`、`PASSWORD=xxx`、`SECRET=xxx`

## 数据目录

默认会在当前工作目录下创建：

```txt
.agent-replay/
  active.json
  sessions/
    <session-id>.json
  reports/
    <session-id>.html
  snapshots/
    <session-id>/
      <snapshot-id>.txt
```

`.agent-replay/` 默认已加入 `.gitignore`，避免把本地调试数据提交到仓库。

## 开发

```bash
npm install
npm test
npm run lint
npm run build
```

## 路线图

- VS Code 插件
- Claude Code / Cursor / Codex 适配器
- OpenTelemetry trace 导出
- Token / 成本统计
- GitHub Action 上传回放报告
- 多会话 Web Dashboard

## 许可证

MIT
