import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { snapshotTarget } from '../src/core/diff.js';
import { createAndSaveSession } from '../src/core/session.js';

async function tempDir(): Promise<string> {
  return fs.mkdtemp(path.join(os.tmpdir(), 'agent-replay-safety-'));
}

describe('file safety', () => {
  it('rejects sensitive files', async () => {
    const dir = await tempDir();
    const file = path.join(dir, '.env');
    await fs.writeFile(file, 'TOKEN=secret-value', 'utf8');
    const session = await createAndSaveSession(dir, 'safe', dir);

    await expect(snapshotTarget(dir, session, file, dir)).rejects.toThrow('敏感文件');
  });

  it('rejects binary files', async () => {
    const dir = await tempDir();
    const file = path.join(dir, 'image.bin');
    await fs.writeFile(file, Buffer.from([0x00, 0x01, 0x02, 0x03]));
    const session = await createAndSaveSession(dir, 'binary', dir);

    await expect(snapshotTarget(dir, session, file, dir)).rejects.toThrow('二进制文件');
  });
});
