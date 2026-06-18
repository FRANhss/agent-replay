import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { runCommand } from '../src/core/command.js';
import { createAndSaveSession, loadSession } from '../src/core/session.js';

async function tempDir(): Promise<string> {
  return fs.mkdtemp(path.join(os.tmpdir(), 'agent-replay-command-'));
}

describe('command runner', () => {
  it('records successful commands', async () => {
    const dir = await tempDir();
    const session = await createAndSaveSession(dir, 'cmd', dir);
    const result = await runCommand(dir, session, ['node', '-e', "console.log('ok')"], { cwd: dir });

    expect(result.event.status).toBe('success');
    expect(result.event.exitCode).toBe(0);
    expect(result.event.stdout).toContain('ok');

    const loaded = await loadSession(dir, session.id);
    expect(loaded?.events[0]?.type).toBe('command');
  });

  it('records failed commands', async () => {
    const dir = await tempDir();
    const session = await createAndSaveSession(dir, 'cmd-fail', dir);
    const result = await runCommand(dir, session, ['node', '-e', 'process.exit(7)'], { cwd: dir });

    expect(result.event.status).toBe('failure');
    expect(result.event.exitCode).toBe(7);
  });

  it('times out long running commands', async () => {
    const dir = await tempDir();
    const session = await createAndSaveSession(dir, 'cmd-timeout', dir);
    const result = await runCommand(dir, session, ['node', '-e', 'setTimeout(() => {}, 5000)'], { cwd: dir, timeoutMs: 100 });

    expect(result.event.status).toBe('failure');
    expect(result.event.timedOut).toBe(true);
    expect(result.event.stderr).toContain('timed out');
  });

  it('redacts command output', async () => {
    const dir = await tempDir();
    const session = await createAndSaveSession(dir, 'cmd-redact', dir);
    const token = `ghp_${'1234567890abcdefghijklmnopqrstuv'}`;
    const result = await runCommand(dir, session, ['node', '-e', `console.log('${token}')`], { cwd: dir });

    expect(result.event.stdout).toContain('[REDACTED_GITHUB_TOKEN]');
    expect(result.event.stdout).not.toContain(token);
  });
});
