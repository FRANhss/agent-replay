#!/usr/bin/env node
import { Command } from 'commander';
import pc from 'picocolors';
import { createAndSaveSession, ensureStorage, getActiveSessionId, listSessions, requireSession, saveSession } from './core/session.js';
import { appendEvent } from './core/session.js';
import type { NoteEvent, PromptEvent, ToolEvent } from './core/events.js';
import { createId, nowIso } from './utils/time.js';
import { createDiffForTarget, createGitDiffEvent, snapshotTarget } from './core/diff.js';
import { runCommand } from './core/command.js';
import { writeSessionReport } from './report/render.js';
import path from 'node:path';

function joinText(values: string[] | undefined): string {
  return (values ?? []).join(' ').trim();
}

function printSessionSummary(sessionId: string, name: string): void {
  console.log(pc.green(`已创建会话：${name}`));
  console.log(pc.dim(`会话 ID: ${sessionId}`));
}

function printEventSaved(label: string, detail: string): void {
  console.log(pc.green(`已记录 ${label}`));
  console.log(pc.dim(detail));
}

function printSessionList(sessions: Array<{ id: string; name: string; createdAt: string; updatedAt: string; events: { length: number } }>): void {
  if (sessions.length === 0) {
    console.log('没有找到任何会话。');
    return;
  }
  console.log(['ID', '名称', '事件数', '创建时间', '更新时间'].join(' | '));
  console.log('-'.repeat(100));
  for (const session of sessions) {
    console.log([session.id, session.name, String(session.events.length), session.createdAt, session.updatedAt].join(' | '));
  }
}

function printShowSession(session: Awaited<ReturnType<typeof requireSession>>): void {
  console.log(pc.bold(session.name));
  console.log(`ID: ${session.id}`);
  console.log(`CWD: ${session.cwd}`);
  console.log(`Created: ${session.createdAt}`);
  console.log(`Updated: ${session.updatedAt}`);
  console.log(`Events: ${session.events.length}`);
  console.log('');
  for (const event of session.events) {
    console.log(pc.cyan(`[${event.type}]`), event.createdAt, `#${event.id}`);
    if (event.type === 'prompt') {
      console.log(`  Prompt: ${event.prompt}`);
    } else if (event.type === 'note') {
      console.log(`  Note: ${event.note}`);
    } else if (event.type === 'command') {
      console.log(`  Command: ${[event.command, ...event.args].join(' ')}`);
      console.log(`  Status: ${event.status} (${event.exitCode ?? 'null'}) ${event.durationMs}ms`);
    } else if (event.type === 'snapshot') {
      console.log(`  Snapshot: ${event.target}`);
    } else if (event.type === 'diff') {
      console.log(`  Diff: ${event.target}`);
    } else if (event.type === 'tool') {
      console.log(`  Tool: ${event.toolName} ${event.target ? `→ ${event.target}` : ''}`);
    }
  }
}

async function main(): Promise<void> {
  const program = new Command();
  program
    .name('agent-replay')
    .description('A local-first replay debugger for AI coding sessions')
    .version('0.1.0')
    .showHelpAfterError();

  program.hook('preAction', async () => {
    await ensureStorage(process.cwd());
  });

  program
    .command('start')
    .description('Create a new replay session')
    .option('-n, --name <name>', 'session name', 'untitled-session')
    .action(async (options: { name: string }) => {
      const session = await createAndSaveSession(process.cwd(), options.name, process.cwd());
      printSessionSummary(session.id, session.name);
    });

  program
    .command('prompt [text...]')
    .description('Record a prompt event')
    .action(async (text: string[] | undefined) => {
      const session = await requireSession(process.cwd());
      const prompt = joinText(text);
      if (!prompt) throw new Error('prompt 不能为空');
      const event: PromptEvent = {
        id: createId('prompt'),
        type: 'prompt',
        createdAt: nowIso(),
        prompt,
      };
      await appendEvent(process.cwd(), session, event);
      printEventSaved('prompt', prompt);
    });

  program
    .command('note [text...]')
    .description('Record a note event')
    .action(async (text: string[] | undefined) => {
      const session = await requireSession(process.cwd());
      const note = joinText(text);
      if (!note) throw new Error('note 不能为空');
      const event: NoteEvent = {
        id: createId('note'),
        type: 'note',
        createdAt: nowIso(),
        note,
      };
      await appendEvent(process.cwd(), session, event);
      printEventSaved('note', note);
    });

  program
    .command('tool <toolName> [target]')
    .description('Record a tool call event')
    .option('-s, --status <status>', 'event status', 'ok')
    .option('-m, --message <message>', 'status message')
    .action(async (toolName: string, target: string | undefined, options: { status: 'ok' | 'error'; message?: string }) => {
      const session = await requireSession(process.cwd());
      const event: ToolEvent = {
        id: createId('tool'),
        type: 'tool',
        createdAt: nowIso(),
        toolName,
        status: options.status,
        ...(target ? { target } : {}),
        ...(options.message ? { message: options.message } : {}),
      };
      await appendEvent(process.cwd(), session, event);
      printEventSaved('tool', `${toolName}${target ? ` -> ${target}` : ''}`);
    });

  program
    .command('run [command...]')
    .description('Run a command and record its output')
    .option('--timeout <ms>', 'command timeout in milliseconds', '120000')
    .action(async (command: string[] | undefined, options: { timeout: string }) => {
      const session = await requireSession(process.cwd());
      const timeoutMs = Number(options.timeout);
      const result = await runCommand(process.cwd(), session, command ?? [], { timeoutMs });
      const line = [result.event.command, ...result.event.args].join(' ');
      console.log(pc.green(`已记录命令：${line}`));
      console.log(pc.dim(`状态：${result.event.status} · ${result.event.durationMs}ms${result.event.timedOut ? ' · timed out' : ''}`));
      if (result.event.redactions?.length) {
        console.log(pc.yellow(`已脱敏：${result.event.redactions.join(', ')}`));
      }
      if (result.spawnError) {
        console.log(pc.red(result.spawnError));
      }
      if (result.event.stdout) {
        console.log(pc.dim('--- stdout ---'));
        console.log(result.event.stdout);
      }
      if (result.event.stderr) {
        console.log(pc.dim('--- stderr ---'));
        console.log(result.event.stderr);
      }
    });

  program
    .command('snapshot <target>')
    .description('Snapshot a file into the replay session')
    .action(async (target: string) => {
      const session = await requireSession(process.cwd());
      const event = await snapshotTarget(process.cwd(), session, target, session.cwd);
      console.log(pc.green(`已记录快照：${event.target}`));
      console.log(pc.dim(`hash=${event.hash}`));
    });

  program
    .command('diff <target>')
    .description('Create a diff from the latest snapshot to current file')
    .action(async (target: string) => {
      const session = await requireSession(process.cwd());
      const event = await createDiffForTarget(process.cwd(), session, target, session.cwd);
      console.log(pc.green(`已记录 diff：${event.target}`));
      console.log(event.diff);
    });

  program
    .command('git-diff')
    .description('Record current repository git diff as a replay diff event')
    .option('--staged', 'capture staged changes')
    .action(async (options: { staged?: boolean }) => {
      const session = await requireSession(process.cwd());
      const event = await createGitDiffEvent(process.cwd(), session, { staged: options.staged ?? false, cwd: session.cwd });
      console.log(pc.green(`已记录 Git diff：${event.target}`));
      if (event.redactions?.length) {
        console.log(pc.yellow(`已脱敏：${event.redactions.join(', ')}`));
      }
      console.log(event.diff);
    });

  program
    .command('list')
    .description('List all replay sessions')
    .action(async () => {
      const sessions = await listSessions(process.cwd());
      printSessionList(sessions);
    });

  program
    .command('show [sessionId]')
    .description('Show a replay session')
    .action(async (sessionId: string | undefined) => {
      const session = await requireSession(process.cwd(), sessionId);
      printShowSession(session);
    });

  program
    .command('report [sessionId]')
    .description('Generate an HTML replay report')
    .action(async (sessionId: string | undefined) => {
      const session = await requireSession(process.cwd(), sessionId);
      const reportPath = await writeSessionReport(process.cwd(), session);
      console.log(pc.green(`已生成报告：${reportPath}`));
      console.log(pc.dim(`file://${path.resolve(reportPath)}`));
    });

  await program.parseAsync(process.argv);
}

main().catch((error) => {
  console.error(pc.red(error instanceof Error ? error.message : String(error)));
  process.exitCode = 1;
});
