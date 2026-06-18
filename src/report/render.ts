import fs from 'node:fs/promises';
import path from 'node:path';
import type { DiffEvent, CommandEvent, PromptEvent, NoteEvent, SessionData, SnapshotEvent, ToolEvent, TimelineEvent } from '../core/events.js';
import { ensureParent } from '../utils/fs.js';
import { escapeHtml, truncate } from '../utils/sanitize.js';
import { getReportFilePath, summarizeEvents, toDisplayPath } from '../core/session.js';

interface ReportRenderResult {
  html: string;
  stats: {
    totalEvents: number;
    durationMs: number;
    commandCount: number;
    failedCommands: number;
  };
}

function formatIso(iso: string): string {
  return new Date(iso).toLocaleString('zh-CN', { hour12: false });
}

function renderPrompt(event: PromptEvent): string {
  return `
    <article class="event prompt" data-type="prompt">
      <header><span class="badge">Prompt</span><time>${escapeHtml(formatIso(event.createdAt))}</time></header>
      <pre>${escapeHtml(event.prompt)}</pre>
    </article>
  `;
}

function renderNote(event: NoteEvent): string {
  return `
    <article class="event note" data-type="note">
      <header><span class="badge">Note</span><time>${escapeHtml(formatIso(event.createdAt))}</time></header>
      <pre>${escapeHtml(event.note)}</pre>
    </article>
  `;
}

function renderTool(event: ToolEvent): string {
  const target = event.target ? `<div class="meta">Target: ${escapeHtml(event.target)}</div>` : '';
  const message = event.message ? `<pre>${escapeHtml(event.message)}</pre>` : '';
  return `
    <article class="event tool" data-type="tool">
      <header><span class="badge">Tool · ${escapeHtml(event.toolName)}</span><time>${escapeHtml(formatIso(event.createdAt))}</time><span class="state ${event.status}">${escapeHtml(event.status)}</span></header>
      ${target}
      ${message}
    </article>
  `;
}

function renderCommand(event: CommandEvent): string {
  const commandLine = [event.command, ...event.args].join(' ');
  const stdout = event.stdout ? `<details open><summary>stdout</summary><pre>${escapeHtml(truncate(event.stdout, 8000))}</pre></details>` : '';
  const stderr = event.stderr ? `<details open><summary>stderr</summary><pre>${escapeHtml(truncate(event.stderr, 8000))}</pre></details>` : '';
  return `
    <article class="event command" data-type="command">
      <header>
        <span class="badge">Command</span>
        <time>${escapeHtml(formatIso(event.createdAt))}</time>
        <span class="state ${event.status}">${escapeHtml(event.status)}</span>
      </header>
      <div class="meta">${escapeHtml(commandLine)}</div>
      <div class="meta">CWD: ${escapeHtml(event.cwd)}</div>
      <div class="meta">Exit code: ${escapeHtml(String(event.exitCode ?? 'null'))} · Duration: ${escapeHtml(String(event.durationMs))}ms</div>
      ${stdout}
      ${stderr}
    </article>
  `;
}

function renderSnapshot(event: SnapshotEvent, cwd: string): string {
  return `
    <article class="event snapshot" data-type="snapshot">
      <header><span class="badge">Snapshot</span><time>${escapeHtml(formatIso(event.createdAt))}</time></header>
      <div class="meta">${escapeHtml(toDisplayPath(event.target, cwd))}</div>
      <div class="meta">Hash: ${escapeHtml(event.hash)}</div>
      <div class="meta">Size: ${escapeHtml(String(event.sizeBytes))} bytes</div>
      <details>
        <summary>Snapshot file</summary>
        <pre>${escapeHtml(event.snapshotPath)}</pre>
      </details>
    </article>
  `;
}

function renderDiff(event: DiffEvent, cwd: string): string {
  return `
    <article class="event diff" data-type="diff">
      <header><span class="badge">Diff</span><time>${escapeHtml(formatIso(event.createdAt))}</time></header>
      <div class="meta">${escapeHtml(toDisplayPath(event.target, cwd))}</div>
      <div class="meta">Before: ${escapeHtml(event.beforeHash ?? 'none')}</div>
      <div class="meta">After: ${escapeHtml(event.afterHash)}</div>
      <details open>
        <summary>Unified diff</summary>
        <pre>${escapeHtml(event.diff)}</pre>
      </details>
    </article>
  `;
}

function renderEvent(event: TimelineEvent, cwd: string): string {
  if (event.type === 'prompt') return renderPrompt(event);
  if (event.type === 'note') return renderNote(event);
  if (event.type === 'tool') return renderTool(event);
  if (event.type === 'command') return renderCommand(event);
  if (event.type === 'snapshot') return renderSnapshot(event, cwd);
  if (event.type === 'diff') return renderDiff(event, cwd);
  const neverEvent: never = event;
  return neverEvent;
}

function computeStats(session: SessionData): ReportRenderResult['stats'] {
  const commandEvents = session.events.filter((event) => event.type === 'command') as CommandEvent[];
  const failedCommands = commandEvents.filter((event) => event.status === 'failure').length;
  const durationMs = session.events.length > 0 ? new Date(session.updatedAt).getTime() - new Date(session.createdAt).getTime() : 0;
  return {
    totalEvents: session.events.length,
    durationMs,
    commandCount: commandEvents.length,
    failedCommands,
  };
}

export function renderSessionReport(session: SessionData): ReportRenderResult {
  const stats = computeStats(session);
  const counts = summarizeEvents(session.events);
  const eventsMarkup = session.events.map((event) => renderEvent(event, session.cwd)).join('\n');
  const json = JSON.stringify(session, null, 2).replaceAll('<', '\\u003c');

  const html = `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>agent-replay · ${escapeHtml(session.name)}</title>
  <style>
    :root { color-scheme: light dark; }
    body { margin: 0; font-family: ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; background: #0b1020; color: #e7ebf7; }
    header.page { padding: 24px; border-bottom: 1px solid rgba(255,255,255,0.08); background: linear-gradient(135deg, rgba(51,102,255,0.15), rgba(17,24,39,0)); }
    h1 { margin: 0 0 8px; font-size: 28px; }
    .subtle { color: #9aa4bf; }
    .stats { display: grid; grid-template-columns: repeat(auto-fit, minmax(160px, 1fr)); gap: 12px; margin-top: 18px; }
    .stat { background: rgba(255,255,255,0.05); border: 1px solid rgba(255,255,255,0.08); border-radius: 14px; padding: 14px; }
    .stat strong { display: block; font-size: 24px; margin-bottom: 4px; }
    main { padding: 24px; display: grid; gap: 16px; }
    .filters { display: flex; flex-wrap: wrap; gap: 8px; }
    .filters button { border: 1px solid rgba(255,255,255,0.12); background: rgba(255,255,255,0.06); color: inherit; padding: 8px 12px; border-radius: 999px; cursor: pointer; }
    .filters button.active { background: #4f7cff; border-color: #4f7cff; }
    .event { border: 1px solid rgba(255,255,255,0.08); border-radius: 16px; padding: 16px; background: rgba(255,255,255,0.04); box-shadow: 0 8px 24px rgba(0,0,0,0.15); }
    .event header { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; margin-bottom: 10px; }
    .badge { font-size: 12px; padding: 4px 10px; border-radius: 999px; background: rgba(79,124,255,0.18); color: #a9c1ff; }
    .state { font-size: 12px; padding: 4px 10px; border-radius: 999px; margin-left: auto; }
    .state.success { background: rgba(34,197,94,0.18); color: #8be8ad; }
    .state.failure { background: rgba(239,68,68,0.18); color: #ff9e9e; }
    .meta { color: #b5bfd9; margin-bottom: 8px; font-size: 14px; }
    pre { white-space: pre-wrap; word-break: break-word; margin: 0; padding: 12px; border-radius: 12px; background: rgba(0,0,0,0.28); overflow-x: auto; }
    details { margin-top: 8px; }
    summary { cursor: pointer; color: #b5bfd9; }
    .hidden { display: none !important; }
    .summary-json { margin-top: 20px; }
    .summary-json pre { max-height: 300px; overflow: auto; }
    @media (max-width: 720px) { header.page, main { padding: 16px; } .state { margin-left: 0; } }
  </style>
</head>
<body>
  <header class="page">
    <h1>${escapeHtml(session.name)}</h1>
    <div class="subtle">Session ${escapeHtml(session.id)} · ${escapeHtml(session.cwd)}</div>
    <div class="subtle">Created ${escapeHtml(formatIso(session.createdAt))} · Updated ${escapeHtml(formatIso(session.updatedAt))}</div>
    <div class="stats">
      <div class="stat"><strong>${stats.totalEvents}</strong><span>Events</span></div>
      <div class="stat"><strong>${stats.commandCount}</strong><span>Commands</span></div>
      <div class="stat"><strong>${stats.failedCommands}</strong><span>Failed commands</span></div>
      <div class="stat"><strong>${Math.max(0, Math.round(stats.durationMs / 1000))}s</strong><span>Timeline duration</span></div>
      <div class="stat"><strong>${counts.prompt ?? 0}</strong><span>Prompts</span></div>
      <div class="stat"><strong>${counts.note ?? 0}</strong><span>Notes</span></div>
    </div>
  </header>
  <main>
    <div class="filters">
      <button class="active" data-filter="all">All</button>
      <button data-filter="prompt">Prompt</button>
      <button data-filter="note">Note</button>
      <button data-filter="command">Command</button>
      <button data-filter="snapshot">Snapshot</button>
      <button data-filter="diff">Diff</button>
      <button data-filter="tool">Tool</button>
    </div>
    <section id="timeline">
      ${eventsMarkup || '<div class="subtle">No events recorded yet.</div>'}
    </section>
    <section class="summary-json">
      <h2>Raw session JSON</h2>
      <details>
        <summary>展开查看</summary>
        <pre>${escapeHtml(truncate(json, 20000))}</pre>
      </details>
    </section>
  </main>
  <script>
    const buttons = Array.from(document.querySelectorAll('.filters button'));
    const events = Array.from(document.querySelectorAll('#timeline .event'));
    buttons.forEach((button) => {
      button.addEventListener('click', () => {
        buttons.forEach((item) => item.classList.remove('active'));
        button.classList.add('active');
        const filter = button.dataset.filter;
        events.forEach((event) => {
          event.classList.toggle('hidden', filter !== 'all' && event.dataset.type !== filter);
        });
      });
    });
  </script>
</body>
</html>`;

  return { html, stats };
}

export async function writeSessionReport(baseDir: string, session: SessionData): Promise<string> {
  const { html } = renderSessionReport(session);
  const reportPath = getReportFilePath(baseDir, session.id);
  await ensureParent(reportPath);
  await fs.writeFile(reportPath, html, 'utf8');
  return reportPath;
}
