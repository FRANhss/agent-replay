import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { createTwoFilesPatch } from 'diff';
import type { DiffEvent, SnapshotEvent, SessionData } from './events.js';
import { appendEvent, getSessionSnapshotDir, resolveWorkspacePath, toDisplayPath } from './session.js';
import { createId, nowIso } from '../utils/time.js';
import { ensureDir } from '../utils/fs.js';

export function hashText(text: string): string {
  return crypto.createHash('sha256').update(text, 'utf8').digest('hex');
}

export async function readTextFile(filePath: string): Promise<string> {
  return fs.readFile(filePath, 'utf8');
}

export async function writeSnapshotFile(baseDir: string, sessionId: string, snapshotId: string, content: string): Promise<string> {
  const dir = getSessionSnapshotDir(baseDir, sessionId);
  await ensureDir(dir);
  const filePath = path.join(dir, `${snapshotId}.txt`);
  await fs.writeFile(filePath, content, 'utf8');
  return filePath;
}

export function findLatestSnapshotEvent(session: SessionData, target: string): SnapshotEvent | null {
  for (let index = session.events.length - 1; index >= 0; index -= 1) {
    const event = session.events[index];
    if (event?.type === 'snapshot' && event.target === target) {
      return event;
    }
  }
  return null;
}

export async function snapshotTarget(baseDir: string, session: SessionData, target: string, cwd = session.cwd): Promise<SnapshotEvent> {
  const absoluteTarget = resolveWorkspacePath(target, cwd);
  const content = await readTextFile(absoluteTarget);
  const eventId = createId('snapshot');
  const snapshotPath = await writeSnapshotFile(baseDir, session.id, eventId, content);
  const event: SnapshotEvent = {
    id: eventId,
    type: 'snapshot',
    createdAt: nowIso(),
    target: absoluteTarget,
    hash: hashText(content),
    snapshotPath,
    sizeBytes: Buffer.byteLength(content, 'utf8'),
  };
  await appendEvent(baseDir, session, event);
  return event;
}

export async function createDiffForTarget(baseDir: string, session: SessionData, target: string, cwd = session.cwd): Promise<DiffEvent> {
  const absoluteTarget = resolveWorkspacePath(target, cwd);
  const currentContent = await readTextFile(absoluteTarget);
  const latestSnapshot = findLatestSnapshotEvent(session, absoluteTarget);
  const previousContent = latestSnapshot ? await readTextFile(latestSnapshot.snapshotPath) : '';
  const beforeLabel = latestSnapshot ? toDisplayPath(latestSnapshot.target, cwd) : `${toDisplayPath(absoluteTarget, cwd)} (before)`;
  const afterLabel = toDisplayPath(absoluteTarget, cwd);
  const diff = createTwoFilesPatch(beforeLabel, afterLabel, previousContent, currentContent, nowIso(), nowIso(), {
    context: 3,
  });
  const event: DiffEvent = {
    id: createId('diff'),
    type: 'diff',
    createdAt: nowIso(),
    target: absoluteTarget,
    beforeHash: latestSnapshot ? latestSnapshot.hash : null,
    afterHash: hashText(currentContent),
    diff,
  };
  await appendEvent(baseDir, session, event);
  return event;
}
