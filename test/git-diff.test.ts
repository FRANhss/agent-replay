import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createGitDiffEvent } from '../src/core/diff.js';
import { createAndSaveSession } from '../src/core/session.js';
import { runCommand } from '../src/core/command.js';

async function tempDir(): Promise<string> {
  return fs.mkdtemp(path.join(os.tmpdir(), 'agent-replay-git-'));
}

describe('git diff capture', () => {
  it('records repository diff events', async () => {
    const dir = await tempDir();
    const session = await createAndSaveSession(dir, 'git', dir);
    await runCommand(dir, session, ['git', 'init'], { cwd: dir, timeoutMs: 30000 });
    await fs.writeFile(path.join(dir, 'file.txt'), 'before\n', 'utf8');
    await runCommand(dir, session, ['git', 'add', 'file.txt'], { cwd: dir, timeoutMs: 30000 });
    await runCommand(dir, session, ['git', '-c', 'user.name=test', '-c', 'user.email=test@example.com', 'commit', '-m', 'init'], { cwd: dir, timeoutMs: 30000 });
    await fs.writeFile(path.join(dir, 'file.txt'), 'after\n', 'utf8');

    const event = await createGitDiffEvent(dir, session, { cwd: dir });
    expect(event.source).toBe('git');
    expect(event.diff).toContain('-before');
    expect(event.diff).toContain('+after');
  });
});
