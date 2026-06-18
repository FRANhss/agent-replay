import fs from 'node:fs/promises';
import type { CommandEvent, DiffEvent, NoteEvent, PromptEvent, SessionData, SnapshotEvent, TimelineEvent, ToolEvent } from '../core/events.js';
import { getReportFilePath, summarizeEvents, toDisplayPath } from '../core/session.js';
import { ensureParent } from '../utils/fs.js';
import { escapeHtml, truncate } from '../utils/sanitize.js';
import { redactText } from '../utils/redact.js';

interface ReportRenderResult {
  html: string;
  stats: {
    totalEvents: number;
    durationMs: number;
    commandCount: number;
    failedCommands: number;
    successfulCommands: number;
    successRate: number;
  };
}

function formatIso(iso: string): string {
  return new Date(iso).toLocaleString('zh-CN', { hour12: false });
}

function formatDuration(ms: number): string {
  if (ms < 1000) return `${ms}ms`;
  const seconds = Math.round(ms / 1000);
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  const rest = seconds % 60;
  return `${minutes}m ${rest}s`;
}

function eventTitle(event: TimelineEvent, cwd: string): string {
  if (event.type === 'prompt') return 'Prompt captured';
  if (event.type === 'note') return 'Investigation note';
  if (event.type === 'tool') return event.toolName;
  if (event.type === 'command') return redactText([event.command, ...event.args].join(' '));
  if (event.type === 'snapshot') return toDisplayPath(event.target, cwd);
  if (event.type === 'diff') return toDisplayPath(event.target, cwd);
  const neverEvent: never = event;
  return neverEvent;
}

function eventSearchText(event: TimelineEvent, cwd: string): string {
  if (event.type === 'prompt') return redactText(event.prompt);
  if (event.type === 'note') return redactText(event.note);
  if (event.type === 'tool') return redactText(`${event.toolName} ${event.target ?? ''} ${event.message ?? ''}`);
  if (event.type === 'command') return redactText(`${event.command} ${event.args.join(' ')} ${event.stdout} ${event.stderr}`);
  if (event.type === 'snapshot') return `${toDisplayPath(event.target, cwd)} ${event.hash}`;
  if (event.type === 'diff') return redactText(`${toDisplayPath(event.target, cwd)} ${event.diff}`);
  const neverEvent: never = event;
  return neverEvent;
}

function eventGlyph(type: TimelineEvent['type']): string {
  const glyphs: Record<TimelineEvent['type'], string> = {
    prompt: 'P',
    note: 'N',
    command: '$',
    snapshot: 'S',
    diff: 'Δ',
    tool: 'T',
  };
  return glyphs[type];
}

function renderEventFrame(event: TimelineEvent, cwd: string, index: number, body: string, extraClass = ''): string {
  const searchable = eventSearchText(event, cwd).toLowerCase();
  return `
    <article class="event ${event.type} ${extraClass}" data-type="${event.type}" data-search="${escapeHtml(searchable)}">
      <div class="rail"><span>${String(index + 1).padStart(2, '0')}</span></div>
      <div class="event-card">
        <header class="event-header">
          <div class="event-title-wrap">
            <span class="event-glyph">${escapeHtml(eventGlyph(event.type))}</span>
            <div>
              <div class="event-kicker">${escapeHtml(event.type)}</div>
              <h3>${escapeHtml(eventTitle(event, cwd))}</h3>
            </div>
          </div>
          <time>${escapeHtml(formatIso(event.createdAt))}</time>
        </header>
        ${body}
      </div>
    </article>
  `;
}

function renderPrompt(event: PromptEvent, cwd: string, index: number): string {
  return renderEventFrame(event, cwd, index, `<pre class="text-block">${escapeHtml(redactText(event.prompt))}</pre>`);
}

function renderNote(event: NoteEvent, cwd: string, index: number): string {
  return renderEventFrame(event, cwd, index, `<pre class="text-block">${escapeHtml(redactText(event.note))}</pre>`);
}

function renderTool(event: ToolEvent, cwd: string, index: number): string {
  const target = event.target ? `<div class="meta-row"><span>Target</span><strong>${escapeHtml(event.target)}</strong></div>` : '';
  const message = event.message ? `<pre class="text-block compact">${escapeHtml(redactText(event.message))}</pre>` : '';
  const body = `
    <div class="status-line">
      <span class="pill ${event.status === 'ok' ? 'ok' : 'bad'}">${escapeHtml(event.status)}</span>
      <span class="muted">Tool call recorded manually</span>
    </div>
    ${target}
    ${message}
  `;
  return renderEventFrame(event, cwd, index, body, event.status === 'ok' ? 'is-ok' : 'is-bad');
}

function renderCommand(event: CommandEvent, cwd: string, index: number): string {
  const commandLine = redactText([event.command, ...event.args].join(' '));
  const stdout = event.stdout ? `<details open class="output"><summary>stdout</summary><pre>${escapeHtml(truncate(redactText(event.stdout), 10000))}</pre></details>` : '';
  const stderr = event.stderr ? `<details open class="output error"><summary>stderr</summary><pre>${escapeHtml(truncate(redactText(event.stderr), 10000))}</pre></details>` : '';
  const redactionLine = event.redactions?.length ? `<div class="meta-row"><span>Redacted</span><strong>${escapeHtml(event.redactions.join(', '))}</strong></div>` : '';
  const timeoutLine = event.timedOut ? `<div class="meta-row"><span>Timeout</span><strong>Command exceeded timeout</strong></div>` : '';
  const body = `
    <div class="command-line"><span>$</span><code>${escapeHtml(commandLine)}</code></div>
    <div class="meta-grid">
      <div class="meta-row"><span>Status</span><strong><span class="pill ${event.status === 'success' ? 'ok' : 'bad'}">${escapeHtml(event.status)}</span></strong></div>
      <div class="meta-row"><span>Exit code</span><strong>${escapeHtml(String(event.exitCode ?? 'null'))}</strong></div>
      <div class="meta-row"><span>Duration</span><strong>${escapeHtml(formatDuration(event.durationMs))}</strong></div>
      <div class="meta-row"><span>CWD</span><strong>${escapeHtml(event.cwd)}</strong></div>
      ${redactionLine}
      ${timeoutLine}
    </div>
    ${stdout}
    ${stderr}
  `;
  return renderEventFrame(event, cwd, index, body, event.status === 'success' ? 'is-ok' : 'is-bad');
}

function renderSnapshot(event: SnapshotEvent, cwd: string, index: number): string {
  const body = `
    <div class="meta-grid">
      <div class="meta-row"><span>File</span><strong>${escapeHtml(toDisplayPath(event.target, cwd))}</strong></div>
      <div class="meta-row"><span>Size</span><strong>${escapeHtml(String(event.sizeBytes))} bytes</strong></div>
      <div class="meta-row"><span>Hash</span><strong class="mono">${escapeHtml(event.hash)}</strong></div>
    </div>
    <details class="output"><summary>Snapshot storage path</summary><pre>${escapeHtml(event.snapshotPath)}</pre></details>
  `;
  return renderEventFrame(event, cwd, index, body);
}

function renderDiffLines(diff: string): string {
  return diff.split(/\r?\n/).map((line) => {
    let className = 'diff-line neutral';
    if (line.startsWith('+++') || line.startsWith('---') || line.startsWith('@@') || line.startsWith('Index:') || line.startsWith('===')) {
      className = 'diff-line meta';
    } else if (line.startsWith('+')) {
      className = 'diff-line add';
    } else if (line.startsWith('-')) {
      className = 'diff-line del';
    }
    return `<span class="${className}">${escapeHtml(line || ' ')}</span>`;
  }).join('');
}

function renderDiff(event: DiffEvent, cwd: string, index: number): string {
  const body = `
    <div class="meta-grid">
      <div class="meta-row"><span>File</span><strong>${escapeHtml(toDisplayPath(event.target, cwd))}</strong></div>
      <div class="meta-row"><span>Before</span><strong class="mono">${escapeHtml(event.beforeHash ?? 'none')}</strong></div>
      <div class="meta-row"><span>After</span><strong class="mono">${escapeHtml(event.afterHash)}</strong></div>
    </div>
    ${event.redactions?.length ? `<div class="meta-row"><span>Redacted</span><strong>${escapeHtml(event.redactions.join(', '))}</strong></div>` : ''}
    <details open class="diff-view"><summary>Unified diff</summary><pre>${renderDiffLines(redactText(event.diff))}</pre></details>
  `;
  return renderEventFrame(event, cwd, index, body);
}

function renderEvent(event: TimelineEvent, cwd: string, index: number): string {
  if (event.type === 'prompt') return renderPrompt(event, cwd, index);
  if (event.type === 'note') return renderNote(event, cwd, index);
  if (event.type === 'tool') return renderTool(event, cwd, index);
  if (event.type === 'command') return renderCommand(event, cwd, index);
  if (event.type === 'snapshot') return renderSnapshot(event, cwd, index);
  if (event.type === 'diff') return renderDiff(event, cwd, index);
  const neverEvent: never = event;
  return neverEvent;
}

function computeStats(session: SessionData): ReportRenderResult['stats'] {
  const commandEvents = session.events.filter((event): event is CommandEvent => event.type === 'command');
  const failedCommands = commandEvents.filter((event) => event.status === 'failure').length;
  const successfulCommands = commandEvents.length - failedCommands;
  const durationMs = session.events.length > 0 ? new Date(session.updatedAt).getTime() - new Date(session.createdAt).getTime() : 0;
  return {
    totalEvents: session.events.length,
    durationMs,
    commandCount: commandEvents.length,
    failedCommands,
    successfulCommands,
    successRate: commandEvents.length === 0 ? 100 : Math.round((successfulCommands / commandEvents.length) * 100),
  };
}

function renderStatCard(label: string, value: string | number, accent: string, detail: string): string {
  return `
    <div class="stat-card ${accent}">
      <span>${escapeHtml(label)}</span>
      <strong>${escapeHtml(String(value))}</strong>
      <small>${escapeHtml(detail)}</small>
    </div>
  `;
}

function renderFilterButton(label: string, filter: string, count: number, active = false): string {
  return `<button class="${active ? 'active' : ''}" data-filter="${escapeHtml(filter)}"><span>${escapeHtml(label)}</span><strong>${count}</strong></button>`;
}

function getCommandEvents(session: SessionData): CommandEvent[] {
  return session.events.filter((event): event is CommandEvent => event.type === 'command');
}

function getDiffEvents(session: SessionData): DiffEvent[] {
  return session.events.filter((event): event is DiffEvent => event.type === 'diff');
}

function estimateChangedFiles(diffEvents: DiffEvent[]): number {
  const files = new Set<string>();
  for (const event of diffEvents) {
    const matches = event.diff.matchAll(/^\+\+\+\s+(?:b\/)?(.+)$/gm);
    for (const match of matches) {
      const value = match[1]?.trim();
      if (value && value !== '/dev/null') {
        files.add(value);
      }
    }
    if (event.source !== 'git') {
      files.add(event.target);
    }
  }
  return files.size;
}

function collectRedactionLabels(session: SessionData): string[] {
  const labels = new Set<string>();
  for (const event of session.events) {
    if ((event.type === 'command' || event.type === 'diff') && event.redactions) {
      for (const label of event.redactions) labels.add(label);
    }
  }
  return [...labels].sort();
}

function renderCommandSummary(commands: CommandEvent[]): string {
  const failed = commands.filter((event) => event.status === 'failure');
  const slow = [...commands].sort((left, right) => right.durationMs - left.durationMs).slice(0, 3);
  const failedMarkup = failed.length > 0
    ? failed.map((event) => `<div class="count-item"><span>${escapeHtml([event.command, ...event.args].join(' '))}</span><strong>${escapeHtml(event.timedOut ? 'timeout' : String(event.exitCode ?? 'null'))}</strong></div>`).join('')
    : '<div class="count-item"><span>No failed commands</span><strong>OK</strong></div>';
  const slowMarkup = slow.length > 0
    ? slow.map((event) => `<div class="count-item"><span>${escapeHtml([event.command, ...event.args].join(' '))}</span><strong>${escapeHtml(formatDuration(event.durationMs))}</strong></div>`).join('')
    : '<div class="count-item"><span>No commands recorded</span><strong>-</strong></div>';
  return `
    <section class="panel">
      <h2>Review summary</h2>
      <div class="count-list">
        ${failedMarkup}
      </div>
      <h2 style="margin-top: 16px">Slowest commands</h2>
      <div class="count-list">
        ${slowMarkup}
      </div>
    </section>
  `;
}

export function renderSessionReport(session: SessionData): ReportRenderResult {
  const stats = computeStats(session);
  const counts = summarizeEvents(session.events);
  const eventsMarkup = session.events.map((event, index) => renderEvent(event, session.cwd, index)).join('\n');
  const json = redactText(JSON.stringify(session, null, 2)).replaceAll('<', '\\u003c');
  const commands = getCommandEvents(session);
  const diffEvents = getDiffEvents(session);
  const changedFiles = estimateChangedFiles(diffEvents);
  const redactionLabels = collectRedactionLabels(session);
  const healthLabel = stats.failedCommands === 0 ? 'Healthy' : 'Needs review';
  const healthAccent = stats.failedCommands === 0 ? 'good' : 'danger';

  const html = `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>agent-replay · ${escapeHtml(session.name)}</title>
  <style>
    :root {
      color-scheme: dark;
      --bg: #060914;
      --panel: rgba(15, 23, 42, 0.72);
      --panel-strong: rgba(17, 24, 39, 0.92);
      --line: rgba(148, 163, 184, 0.18);
      --line-strong: rgba(148, 163, 184, 0.28);
      --text: #eef4ff;
      --muted: #93a4bd;
      --dim: #64748b;
      --blue: #60a5fa;
      --cyan: #22d3ee;
      --violet: #a78bfa;
      --green: #34d399;
      --red: #fb7185;
      --yellow: #fbbf24;
      --shadow: 0 24px 80px rgba(0, 0, 0, 0.35);
      --radius: 22px;
    }

    * { box-sizing: border-box; }
    html { scroll-behavior: smooth; }
    body {
      margin: 0;
      min-height: 100vh;
      font-family: Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
      background:
        radial-gradient(circle at 14% 8%, rgba(96, 165, 250, 0.28), transparent 32rem),
        radial-gradient(circle at 86% 4%, rgba(167, 139, 250, 0.22), transparent 30rem),
        radial-gradient(circle at 65% 80%, rgba(34, 211, 238, 0.10), transparent 24rem),
        var(--bg);
      color: var(--text);
    }

    body::before {
      content: '';
      position: fixed;
      inset: 0;
      pointer-events: none;
      background-image: linear-gradient(rgba(255,255,255,0.035) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,0.035) 1px, transparent 1px);
      background-size: 42px 42px;
      mask-image: linear-gradient(to bottom, rgba(0,0,0,0.75), transparent 78%);
    }

    .shell { width: min(1180px, calc(100% - 32px)); margin: 0 auto; }
    .hero { padding: 34px 0 24px; position: relative; }
    .topbar {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 16px;
      padding: 12px 0 22px;
    }
    .brand { display: flex; align-items: center; gap: 12px; color: var(--muted); font-size: 14px; }
    .logo {
      width: 36px;
      height: 36px;
      display: grid;
      place-items: center;
      border-radius: 12px;
      background: linear-gradient(135deg, rgba(96,165,250,0.95), rgba(167,139,250,0.95));
      color: white;
      font-weight: 800;
      box-shadow: 0 12px 32px rgba(96, 165, 250, 0.28);
    }
    .session-chip {
      max-width: 48vw;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      color: #cbd5e1;
      border: 1px solid var(--line);
      background: rgba(15, 23, 42, 0.45);
      padding: 8px 12px;
      border-radius: 999px;
      font: 12px ui-monospace, SFMono-Regular, Consolas, monospace;
    }

    .hero-card {
      position: relative;
      overflow: hidden;
      border: 1px solid var(--line);
      border-radius: calc(var(--radius) + 8px);
      background: linear-gradient(145deg, rgba(15,23,42,0.82), rgba(15,23,42,0.58));
      box-shadow: var(--shadow);
      backdrop-filter: blur(18px);
      padding: 30px;
    }
    .hero-card::after {
      content: '';
      position: absolute;
      inset: 0;
      pointer-events: none;
      background: radial-gradient(circle at top right, rgba(96,165,250,0.22), transparent 30rem);
    }
    .hero-content { position: relative; z-index: 1; display: grid; gap: 18px; }
    .eyebrow { margin: 0; color: #bfdbfe; text-transform: uppercase; letter-spacing: 0.16em; font-size: 12px; font-weight: 800; }
    .hero h1 { margin: 0; max-width: 920px; font-size: clamp(38px, 6vw, 76px); letter-spacing: -0.07em; line-height: 0.92; background: linear-gradient(135deg, #ffffff, #bfdbfe 42%, #c4b5fd); -webkit-background-clip: text; background-clip: text; color: transparent; }
    .hero-copy { max-width: 760px; margin: 0; color: #b6c4dc; font-size: clamp(16px, 2vw, 20px); line-height: 1.7; }
    .hero-meta { display: flex; flex-wrap: wrap; gap: 10px; color: var(--muted); }
    .hero-meta span {
      border: 1px solid var(--line);
      background: rgba(2, 6, 23, 0.38);
      padding: 8px 12px;
      border-radius: 999px;
      font-size: 13px;
    }
    .health {
      display: inline-flex;
      width: fit-content;
      align-items: center;
      gap: 8px;
      padding: 7px 12px;
      border-radius: 999px;
      border: 1px solid var(--line);
      background: rgba(2, 6, 23, 0.44);
      color: #cbd5e1;
      font-size: 13px;
    }
    .health::before { content: ''; width: 8px; height: 8px; border-radius: 50%; background: var(--green); box-shadow: 0 0 18px var(--green); }
    .health.danger::before { background: var(--red); box-shadow: 0 0 18px var(--red); }

    .stats {
      display: grid;
      grid-template-columns: repeat(4, minmax(0, 1fr));
      gap: 12px;
    }
    .stat-card {
      position: relative;
      overflow: hidden;
      border: 1px solid var(--line);
      border-radius: 18px;
      padding: 16px;
      background: linear-gradient(180deg, rgba(2, 6, 23, 0.46), rgba(2, 6, 23, 0.25));
      min-height: 118px;
      display: flex;
      flex-direction: column;
      justify-content: space-between;
    }
    .stat-card::after { content: ''; position: absolute; inset: auto -30% -55% -30%; height: 88px; filter: blur(28px); opacity: 0.28; }
    .stat-card span { color: var(--muted); font-size: 13px; }
    .stat-card strong { font-size: 34px; letter-spacing: -0.05em; }
    .stat-card small { color: var(--dim); }
    .stat-card.blue { box-shadow: inset 0 1px 0 rgba(96,165,250,0.22); }
    .stat-card.blue::after { background: var(--blue); }
    .stat-card.violet { box-shadow: inset 0 1px 0 rgba(167,139,250,0.22); }
    .stat-card.violet::after { background: var(--violet); }
    .stat-card.good { box-shadow: inset 0 1px 0 rgba(52,211,153,0.22); }
    .stat-card.good::after { background: var(--green); }
    .stat-card.danger { box-shadow: inset 0 1px 0 rgba(251,113,133,0.22); }
    .stat-card.danger::after { background: var(--red); }

    .toolbar-wrap {
      position: sticky;
      top: 0;
      z-index: 10;
      padding: 14px 0;
      background: linear-gradient(to bottom, rgba(6,9,20,0.94), rgba(6,9,20,0.72), transparent);
      backdrop-filter: blur(10px);
    }
    .toolbar {
      display: grid;
      grid-template-columns: 1fr auto;
      gap: 12px;
      align-items: center;
      border: 1px solid var(--line);
      border-radius: 20px;
      padding: 10px;
      background: rgba(15, 23, 42, 0.78);
      box-shadow: 0 18px 50px rgba(0, 0, 0, 0.20);
    }
    .search {
      width: 100%;
      border: 0;
      outline: 0;
      color: var(--text);
      background: rgba(2, 6, 23, 0.48);
      border-radius: 14px;
      padding: 13px 14px;
      font: inherit;
    }
    .filters { display: flex; flex-wrap: wrap; gap: 8px; justify-content: flex-end; }
    .filters button {
      display: inline-flex;
      align-items: center;
      gap: 8px;
      border: 1px solid var(--line);
      background: rgba(255,255,255,0.035);
      color: #cbd5e1;
      padding: 9px 11px;
      border-radius: 999px;
      cursor: pointer;
      transition: 180ms ease;
    }
    .filters button strong { min-width: 20px; height: 20px; display: inline-grid; place-items: center; border-radius: 999px; background: rgba(148,163,184,0.14); color: white; font-size: 11px; }
    .filters button:hover, .filters button.active { transform: translateY(-1px); background: rgba(96, 165, 250, 0.18); border-color: rgba(96, 165, 250, 0.45); color: white; }
    .filters button.active strong { background: rgba(96,165,250,0.35); }

    main { padding: 0 0 48px; }
    .layout {
      display: grid;
      grid-template-columns: 1fr 310px;
      gap: 18px;
      align-items: start;
    }
    .timeline {
      position: relative;
      display: grid;
      gap: 14px;
    }
    .empty-state {
      border: 1px dashed var(--line-strong);
      border-radius: var(--radius);
      padding: 44px;
      text-align: center;
      color: var(--muted);
      background: rgba(15, 23, 42, 0.42);
    }
    .event {
      display: grid;
      grid-template-columns: 54px 1fr;
      gap: 14px;
      position: relative;
    }
    .rail { display: flex; justify-content: center; position: relative; }
    .rail::before { content: ''; position: absolute; top: 34px; bottom: -28px; width: 1px; background: linear-gradient(to bottom, var(--line-strong), transparent); }
    .event:last-child .rail::before { display: none; }
    .rail span {
      width: 36px;
      height: 36px;
      display: grid;
      place-items: center;
      border-radius: 12px;
      color: #dbeafe;
      border: 1px solid var(--line);
      background: rgba(15, 23, 42, 0.9);
      font: 12px ui-monospace, SFMono-Regular, Consolas, monospace;
      z-index: 1;
    }
    .event-card {
      position: relative;
      border: 1px solid var(--line);
      border-radius: var(--radius);
      background: linear-gradient(180deg, rgba(15, 23, 42, 0.82), rgba(15, 23, 42, 0.56));
      box-shadow: 0 16px 42px rgba(0,0,0,0.20);
      overflow: hidden;
      transition: 180ms ease;
    }
    .event-card::before { content: ''; position: absolute; inset: 0 auto 0 0; width: 3px; background: var(--blue); opacity: 0.8; }
    .event.command .event-card::before { background: var(--green); }
    .event.diff .event-card::before { background: var(--violet); }
    .event.tool .event-card::before { background: var(--cyan); }
    .event.snapshot .event-card::before { background: var(--yellow); }
    .event.is-bad .event-card::before { background: var(--red); }
    .event-card:hover { transform: translateY(-2px); border-color: rgba(96,165,250,0.38); box-shadow: 0 24px 60px rgba(0,0,0,0.26); }
    .event-header {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      gap: 16px;
      padding: 18px 18px 12px;
      border-bottom: 1px solid rgba(148, 163, 184, 0.10);
    }
    .event-title-wrap { display: flex; align-items: flex-start; gap: 12px; }
    .event-glyph { width: 34px; height: 34px; flex: 0 0 auto; display: grid; place-items: center; border-radius: 12px; background: rgba(96,165,250,0.14); border: 1px solid rgba(96,165,250,0.22); color: #dbeafe; font: 800 13px ui-monospace, SFMono-Regular, Consolas, monospace; }
    .event-kicker { color: var(--blue); text-transform: uppercase; letter-spacing: 0.14em; font-size: 11px; font-weight: 700; }
    .event h3 { margin: 4px 0 0; font-size: 16px; line-height: 1.35; word-break: break-word; }
    time { color: var(--dim); font-size: 12px; white-space: nowrap; }
    .event-card > :not(.event-header) { margin-left: 18px; margin-right: 18px; }
    .event-card > :last-child { margin-bottom: 18px; }

    .text-block, .output pre, .diff-view pre {
      white-space: pre-wrap;
      word-break: break-word;
      margin-top: 14px;
      border-radius: 16px;
      padding: 14px;
      background: rgba(2, 6, 23, 0.54);
      border: 1px solid rgba(148, 163, 184, 0.10);
      color: #dbeafe;
      font: 13px/1.65 ui-monospace, SFMono-Regular, Consolas, monospace;
      overflow-x: auto;
    }
    .text-block.compact { margin-top: 10px; }
    .command-line {
      display: flex;
      gap: 10px;
      align-items: flex-start;
      margin-top: 14px;
      padding: 13px 14px;
      border-radius: 16px;
      background: rgba(2, 6, 23, 0.66);
      border: 1px solid rgba(148, 163, 184, 0.12);
      color: #dbeafe;
      font: 13px ui-monospace, SFMono-Regular, Consolas, monospace;
    }
    .command-line span { color: var(--green); }
    .meta-grid {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 10px;
      margin-top: 12px;
    }
    .meta-row {
      display: grid;
      gap: 6px;
      min-width: 0;
      padding: 12px;
      border-radius: 14px;
      border: 1px solid rgba(148, 163, 184, 0.10);
      background: rgba(255,255,255,0.025);
    }
    .meta-row span { color: var(--dim); font-size: 12px; }
    .meta-row strong { min-width: 0; color: #dbeafe; font-size: 13px; overflow-wrap: anywhere; }
    .mono { font-family: ui-monospace, SFMono-Regular, Consolas, monospace; }
    .muted { color: var(--muted); }
    .status-line { margin-top: 14px; display: flex; gap: 10px; align-items: center; }
    .pill {
      display: inline-flex;
      align-items: center;
      width: fit-content;
      border-radius: 999px;
      padding: 5px 9px;
      font-size: 12px;
      font-weight: 700;
      border: 1px solid var(--line);
    }
    .pill.ok { color: #bbf7d0; background: rgba(34, 197, 94, 0.14); border-color: rgba(34, 197, 94, 0.28); }
    .pill.bad { color: #fecdd3; background: rgba(244, 63, 94, 0.14); border-color: rgba(244, 63, 94, 0.28); }
    details { margin-top: 12px; }
    summary { cursor: pointer; color: #cbd5e1; font-size: 13px; margin-bottom: 8px; }
    .output.error pre { border-color: rgba(251, 113, 133, 0.20); }

    .diff-view pre { padding: 0; overflow: hidden; }
    .diff-line { display: block; padding: 1px 14px; min-height: 22px; }
    .diff-line.meta { color: #93c5fd; background: rgba(59, 130, 246, 0.10); }
    .diff-line.add { color: #bbf7d0; background: rgba(34, 197, 94, 0.11); }
    .diff-line.del { color: #fecdd3; background: rgba(244, 63, 94, 0.11); }
    .diff-line.neutral { color: #cbd5e1; }

    .side-panel {
      position: sticky;
      top: 96px;
      display: grid;
      gap: 14px;
    }
    .panel {
      border: 1px solid var(--line);
      border-radius: var(--radius);
      background: rgba(15, 23, 42, 0.66);
      backdrop-filter: blur(14px);
      box-shadow: 0 16px 42px rgba(0,0,0,0.16);
      padding: 16px;
    }
    .panel h2 { margin: 0 0 12px; font-size: 14px; letter-spacing: -0.02em; }
    .count-list { display: grid; gap: 9px; }
    .count-item { display: flex; justify-content: space-between; align-items: center; color: var(--muted); font-size: 13px; }
    .count-item strong { color: white; }
    .progress { height: 8px; border-radius: 999px; overflow: hidden; background: rgba(148,163,184,0.14); }
    .progress span { display: block; height: 100%; background: linear-gradient(90deg, var(--blue), var(--violet)); width: ${stats.successRate}%; }
    .raw pre { max-height: 320px; overflow: auto; font-size: 12px; }
    .copy-button {
      width: 100%;
      border: 1px solid var(--line);
      background: rgba(96, 165, 250, 0.14);
      color: #dbeafe;
      padding: 10px 12px;
      border-radius: 14px;
      cursor: pointer;
      margin-top: 10px;
    }
    .hidden { display: none !important; }

    @media (max-width: 980px) {
      .layout { grid-template-columns: 1fr; }
      .side-panel { position: static; }
      .stats { grid-template-columns: repeat(2, minmax(0, 1fr)); }
      .toolbar { grid-template-columns: 1fr; }
      .filters { justify-content: flex-start; }
    }
    @media (max-width: 640px) {
      .shell { width: min(100% - 22px, 1180px); }
      .hero-card { padding: 20px; }
      .topbar { align-items: flex-start; flex-direction: column; }
      .session-chip { max-width: 100%; }
      .stats, .meta-grid { grid-template-columns: 1fr; }
      .event { grid-template-columns: 1fr; }
      .rail { display: none; }
      .event-header { flex-direction: column; }
      time { white-space: normal; }
    }
  </style>
</head>
<body>
  <div class="shell hero">
    <div class="topbar">
      <div class="brand"><span class="logo">AR</span><span>agent-replay report</span></div>
      <div class="session-chip">${escapeHtml(session.id)}</div>
    </div>
    <section class="hero-card">
      <div class="hero-content">
        <span class="health ${healthAccent}">${escapeHtml(healthLabel)} · ${stats.successRate}% command success</span>
        <p class="eyebrow">Local-first flight recorder for AI coding sessions</p>
        <h1>${escapeHtml(session.name)}</h1>
        <p class="hero-copy">Replay prompts, tool calls, commands, snapshots and diffs in a polished, secure-by-default timeline.</p>
        <div class="hero-meta">
          <span>Created ${escapeHtml(formatIso(session.createdAt))}</span>
          <span>Updated ${escapeHtml(formatIso(session.updatedAt))}</span>
          <span>${escapeHtml(session.cwd)}</span>
        </div>
        <div class="stats">
          ${renderStatCard('Timeline events', stats.totalEvents, 'blue', `${counts.prompt ?? 0} prompts · ${counts.note ?? 0} notes`)}
          ${renderStatCard('Commands', stats.commandCount, healthAccent, `${stats.successfulCommands} success · ${stats.failedCommands} failed`)}
          ${renderStatCard('Artifacts', (counts.snapshot ?? 0) + (counts.diff ?? 0), 'violet', `${counts.snapshot ?? 0} snapshots · ${counts.diff ?? 0} diffs`)}
          ${renderStatCard('Changed files', changedFiles, 'blue', `${redactionLabels.length} redaction categories`)}
        </div>
      </div>
    </section>
  </div>

  <div class="toolbar-wrap">
    <div class="shell">
      <div class="toolbar">
        <input id="search" class="search" type="search" placeholder="搜索 prompt、命令、文件、输出、diff 或脱敏标签..." />
        <div class="filters">
          ${renderFilterButton('All', 'all', stats.totalEvents, true)}
          ${renderFilterButton('Prompt', 'prompt', counts.prompt ?? 0)}
          ${renderFilterButton('Note', 'note', counts.note ?? 0)}
          ${renderFilterButton('Command', 'command', counts.command ?? 0)}
          ${renderFilterButton('Snapshot', 'snapshot', counts.snapshot ?? 0)}
          ${renderFilterButton('Diff', 'diff', counts.diff ?? 0)}
          ${renderFilterButton('Tool', 'tool', counts.tool ?? 0)}
        </div>
      </div>
    </div>
  </div>

  <main class="shell">
    <div class="layout">
      <section id="timeline" class="timeline">
        ${eventsMarkup || '<div class="empty-state">No events recorded yet.</div>'}
      </section>
      <aside class="side-panel">
        <section class="panel">
          <h2>Command health</h2>
          <div class="progress"><span></span></div>
          <div class="count-list" style="margin-top: 12px">
            <div class="count-item"><span>Success rate</span><strong>${stats.successRate}%</strong></div>
            <div class="count-item"><span>Successful</span><strong>${stats.successfulCommands}</strong></div>
            <div class="count-item"><span>Failed</span><strong>${stats.failedCommands}</strong></div>
          </div>
        </section>
        ${renderCommandSummary(commands)}
        <section class="panel">
          <h2>Security summary</h2>
          <div class="count-list">
            <div class="count-item"><span>Redaction categories</span><strong>${redactionLabels.length}</strong></div>
            <div class="count-item"><span>Labels</span><strong>${escapeHtml(redactionLabels.join(', ') || 'none')}</strong></div>
            <div class="count-item"><span>Changed files</span><strong>${changedFiles}</strong></div>
          </div>
        </section>
        <section class="panel">
          <h2>Event mix</h2>
          <div class="count-list">
            <div class="count-item"><span>Prompt</span><strong>${counts.prompt ?? 0}</strong></div>
            <div class="count-item"><span>Note</span><strong>${counts.note ?? 0}</strong></div>
            <div class="count-item"><span>Tool</span><strong>${counts.tool ?? 0}</strong></div>
            <div class="count-item"><span>Command</span><strong>${counts.command ?? 0}</strong></div>
            <div class="count-item"><span>Snapshot</span><strong>${counts.snapshot ?? 0}</strong></div>
            <div class="count-item"><span>Diff</span><strong>${counts.diff ?? 0}</strong></div>
          </div>
        </section>
        <section class="panel raw">
          <h2>Raw session JSON</h2>
          <details>
            <summary>展开原始数据</summary>
            <pre id="raw-json">${escapeHtml(truncate(json, 24000))}</pre>
          </details>
          <button class="copy-button" id="copy-json" type="button">Copy visible JSON</button>
        </section>
      </aside>
    </div>
  </main>

  <script>
    const buttons = Array.from(document.querySelectorAll('.filters button'));
    const events = Array.from(document.querySelectorAll('#timeline .event'));
    const search = document.querySelector('#search');
    let activeFilter = 'all';

    function applyFilters() {
      const query = (search?.value || '').trim().toLowerCase();
      events.forEach((event) => {
        const matchesType = activeFilter === 'all' || event.dataset.type === activeFilter;
        const matchesSearch = !query || (event.dataset.search || '').includes(query);
        event.classList.toggle('hidden', !(matchesType && matchesSearch));
      });
    }

    buttons.forEach((button) => {
      button.addEventListener('click', () => {
        buttons.forEach((item) => item.classList.remove('active'));
        button.classList.add('active');
        activeFilter = button.dataset.filter || 'all';
        applyFilters();
      });
    });
    search?.addEventListener('input', applyFilters);

    document.querySelector('#copy-json')?.addEventListener('click', async () => {
      const raw = document.querySelector('#raw-json')?.textContent || '';
      try {
        await navigator.clipboard.writeText(raw);
        document.querySelector('#copy-json').textContent = 'Copied';
      } catch {
        document.querySelector('#copy-json').textContent = 'Copy failed';
      }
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
