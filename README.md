# agent-replay

一个本地优先的 **AI 代码可回放调试器**。

它会记录 AI 编程会话中的 Prompt、备注、命令执行、文件快照、diff 和工具调用，并生成一个可打开的 HTML 时间线报告，方便你复盘：

- AI 当时收到的任务是什么？
- AI 调用了哪些工具？
- 执行了哪些命令？输出是什么？
- 哪个文件在什么时候发生变化？
- 哪一步开始失败？

## 特性

- 本地保存会话数据，默认不上传云端
- 支持记录 prompt / note / tool 事件
- 支持命令执行记录、耗时、exit code、stdout/stderr 摘要
- 支持命令超时控制，避免长进程卡住回放
- 支持文件快照、单文件 diff 与整仓 Git diff
- 默认脱敏 GitHub token、API Key、JWT、数据库 URL、私钥等敏感信息
- 默认拒绝记录 `.env`、私钥、大文件和二进制文件
- 一键生成独立 HTML 时间线报告
- 报告内置事件分类过滤、搜索、安全摘要和慢命令摘要
- 对报告内容做 HTML 转义，降低注入风险
- Windows / macOS / Linux 可用

## 安装

```bash
npm install
npm run build
```

构建后可通过：

```bash
npx agent-replay --help
```

开发时可以直接运行 TypeScript 源码：

```bash
npm run dev -- --help
```

## 快速开始

### 1. 创建会话

```bash
agent-replay start --name "fix-login-bug"
```

### 2. 记录 prompt

```bash
agent-replay prompt "修复登录后刷新页面丢失 session 的 bug"
```

### 3. 记录工具调用

```bash
agent-replay tool read-file src/auth.ts --status ok --message "读取登录状态恢复逻辑"
```

### 4. 记录文件快照

```bash
agent-replay snapshot src/auth.ts
```

### 5. 执行命令并记录

```bash
agent-replay run --timeout 120000 -- npm test
```

### 6. 修改文件后生成 diff 事件

```bash
agent-replay diff src/auth.ts
```

### 7. 记录整仓 Git diff

```bash
agent-replay git-diff
```

### 8. 生成 HTML 报告

```bash
agent-replay report
```

报告会输出到：

```txt
.agent-replay/reports/<session-id>.html
```

## CLI 命令

```bash
agent-replay start --name <name>        # 创建新会话并设为活动会话
agent-replay prompt <text>             # 记录用户或系统 prompt
agent-replay note <text>               # 记录备注
agent-replay tool <name> [target]       # 记录工具调用
agent-replay run --timeout <ms> -- <command> # 执行命令并记录结果
agent-replay snapshot <file>                 # 保存文件当前快照
agent-replay diff <file>                     # 与最近一次快照比较并记录 diff
agent-replay git-diff [--staged]             # 记录整仓 Git diff
agent-replay list                       # 列出所有会话
agent-replay show [sessionId]           # 查看会话摘要
agent-replay report [sessionId]         # 生成 HTML 报告
```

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

## 示例工作流

```bash
agent-replay start --name "add-user-search"
agent-replay prompt "给用户列表增加搜索功能，并补测试"
agent-replay tool read-file src/users.ts --status ok
agent-replay snapshot src/users.ts
agent-replay note "准备先实现过滤逻辑，再补单元测试"
agent-replay run --timeout 120000 -- npm test
# 修改代码后：
agent-replay diff src/users.ts
agent-replay git-diff
agent-replay run -- npm test
agent-replay report
```

## 安全默认值

`agent-replay` 默认会尽量避免把敏感内容写入报告：

- 命令输出、diff 和报告原始 JSON 会自动脱敏常见密钥
- `.env`、私钥、证书、credentials 文件默认拒绝 snapshot/diff
- 大于 1MB 的文件默认拒绝 snapshot/diff
- 二进制文件默认拒绝 snapshot/diff

这让它更适合在开源项目里使用。

## 开发

```bash
npm install
npm test
npm run build
npm run lint
```

## 适合后续扩展的方向

- VS Code 插件
- Claude Code / Cursor / Codex 适配器
- Git diff 自动捕获
- OpenTelemetry trace 导出
- Token / 成本统计
- GitHub Action 上传回放报告

## 许可证

MIT
