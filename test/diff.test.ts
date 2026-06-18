import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createDiffForTarget, hashText, snapshotTarget } from '../src/core/diff.js';
import { createAndSaveSession, loadSession } from '../src/core/session.js';

async function tempDir(): Promise<string> {
  return fs.mkdtemp(path.join(os.tmpdir(), 'agent-replay-diff-'));
}

describe('file snapshots and diffs', () => {
  it('hashes text deterministically', () => {
    expect(hashText('abc')).toBe(hashText('abc'));
    expect(hashText('abc')).not.toBe(hashText('abcd'));
  });

  it('records a snapshot and creates a unified diff', async () => {
    const dir = await tempDir();
    const file = path.join(dir, 'example.txt');
    await fs.writeFile(file, 'hello\nworld\n', 'utf8');
    const session = await createAndSaveSession(dir, 'diff', dir);

    const snapshot = await snapshotTarget(dir, session, file, dir);
    expect(snapshot.hash).toBe(hashText('hello\nworld\n'));

    await fs.writeFile(file, 'hello\nagent\n', 'utf8');
    const diff = await createDiffForTarget(dir, session, file, dir);

    expect(diff.diff).toContain('-world');
    expect(diff.diff).toContain('+agent');

    const loaded = await loadSession(dir, session.id);
    expect(loaded?.events.map((event) => event.type)).toEqual(['snapshot', 'diff']);
  });
});
