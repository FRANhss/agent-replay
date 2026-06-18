import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { createTwoFilesPatch } from 'diff';
import type { DiffEvent, SnapshotEvent, SessionData } from './events.js';
import { appendEvent, getSessionSnapshotDir, resolveWorkspacePath, toDisplayPath } from './session.js';
import { createId, nowIso } from '../utils/time.js';
import { ensureDir } from '../utils/fs.js';
import { redactSensitive } from '../utils/redact.js';

const MAX_SNAPSHOT_BYTES = 1_000_000;
const BINARY_SCAN_BYTES = 8000;
const SENSITIVE_FILE_PATTERNS = [
  /^\.env(?:\..*)?$/i,
  /^id_rsa$/i,
  /^id_dsa$/i,
  /^id_ecdsa$/i,
  /^id_ed25519$/i,
  /^credentials\.json$/i,
  /^secrets?\.(?:json|ya?ml|toml|ini)$/i,
  /\.(?:pem|key|p12|pfx|crt|cer|der|keystore)$/i,
];

export interface GitDiffOptions {
  staged?: boolean;
  cwd?: string;
}

export function hashText(text: string): string {
  return crypto.createHash('sha256').update(text, 'utf8').digest('hex');
}

function isSensitiveFilePath(filePath: string): boolean {
  const normalized = filePath.replaceAll('\\', '/');
  const baseName = path.basename(normalized);
  return SENSITIVE_FILE_PATTERNS.some((pattern) => pattern.test(baseName) || pattern.test(normalized));
}

function isBinaryBuffer(buffer: Buffer): boolean {
  const limit = Math.min(buffer.length, BINARY_SCAN_BYTES);
  for (let index = 0; index < limit; index += 1) {
    if (buffer[index] === 0) {
      return true;
    }
  }
  return false;
}

export async function assertSafeSnapshotTarget(filePath: string): Promise<void> {
  if (isSensitiveFilePath(filePath)) {
    throw new Error(`拒绝记录疑似敏感文件：${filePath}`);
  }
  const stat = await fs.stat(filePath);
  if (!stat.isFile()) {
    throw new Error(`只能记录普通文件：${filePath}`);
  }
  if (stat.size > MAX_SNAPSHOT_BYTES) {
    throw new Error(`文件过大，已拒绝记录：${filePath} (${stat.size} bytes > ${MAX_SNAPSHOT_BYTES} bytes)`);
  }
  const handle = await fs.open(filePath, 'r');
  try {
    const sample = Buffer.alloc(Math.min(stat.size, BINARY_SCAN_BYTES));
    await handle.read(sample, 0, sample.length, 0);
    if (isBinaryBuffer(sample)) {
      throw new Error(`拒绝记录二进制文件：${filePath}`);
    }
  } finally {
    await handle.close();
  }
}

export async function readTextFile(filePath: string): Promise<string> {
  await assertSafeSnapshotTarget(filePath);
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
  const redacted = redactSensitive(content);
  const eventId = createId('snapshot');
  const snapshotPath = await writeSnapshotFile(baseDir, session.id, eventId, redacted.value);
  const event: SnapshotEvent = {
    id: eventId,
    type: 'snapshot',
    createdAt: nowIso(),
    target: absoluteTarget,
    hash: hashText(redacted.value),
    snapshotPath,
    sizeBytes: Buffer.byteLength(redacted.value, 'utf8'),
  };
  await appendEvent(baseDir, session, event);
  return event;
}

export async function createDiffForTarget(baseDir: string, session: SessionData, target: string, cwd = session.cwd): Promise<DiffEvent> {
  const absoluteTarget = resolveWorkspacePath(target, cwd);
  const currentContentRaw = await readTextFile(absoluteTarget);
  const currentContentRedaction = redactSensitive(currentContentRaw);
  const currentContent = currentContentRedaction.value;
  const latestSnapshot = findLatestSnapshotEvent(session, absoluteTarget);
  const previousContent = latestSnapshot ? await fs.readFile(latestSnapshot.snapshotPath, 'utf8') : '';
  const beforeLabel = latestSnapshot ? toDisplayPath(latestSnapshot.target, cwd) : `${toDisplayPath(absoluteTarget, cwd)} (before)`;
  const afterLabel = toDisplayPath(absoluteTarget, cwd);
  const diffRaw = createTwoFilesPatch(beforeLabel, afterLabel, previousContent, currentContent, nowIso(), nowIso(), {
    context: 3,
  });
  const diffRedaction = redactSensitive(diffRaw);
  const redactions = [...new Set([...currentContentRedaction.labels, ...diffRedaction.labels])].sort();
  const event: DiffEvent = {
    id: createId('diff'),
    type: 'diff',
    createdAt: nowIso(),
    target: absoluteTarget,
    beforeHash: latestSnapshot ? latestSnapshot.hash : null,
    afterHash: hashText(currentContent),
    diff: diffRedaction.value,
    source: 'file',
    ...(redactions.length > 0 ? { redactions } : {}),
  };
  await appendEvent(baseDir, session, event);
  return event;
}

function runGitDiff(cwd: string, staged: boolean): Promise<string> {
  return new Promise((resolve, reject) => {
    const args = ['diff', '--no-ext-diff'];
    if (staged) {
      args.push('--cached');
    }
    args.push('--', '.');
    const child = spawn('git', args, { cwd, shell: false, windowsHide: true });
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      stdout += chunk;
    });
    child.stderr.on('data', (chunk: string) => {
      stderr += chunk;
    });
    child.once('error', reject);
    child.once('close', (code) => {
      if (code === 0) {
        resolve(stdout);
      } else {
        reject(new Error(stderr.trim() || `git diff failed with exit code ${code ?? 'null'}`));
      }
    });
  });
}

export async function createGitDiffEvent(baseDir: string, session: SessionData, options: GitDiffOptions = {}): Promise<DiffEvent> {
  const cwd = options.cwd ?? session.cwd;
  const diffRaw = await runGitDiff(cwd, options.staged ?? false);
  const diffRedaction = redactSensitive(diffRaw);
  const event: DiffEvent = {
    id: createId('diff'),
    type: 'diff',
    createdAt: nowIso(),
    target: options.staged ? 'git diff --cached' : 'git diff',
    beforeHash: null,
    afterHash: hashText(diffRedaction.value),
    diff: diffRedaction.value || 'No git diff changes detected.',
    source: 'git',
    ...(diffRedaction.labels.length > 0 ? { redactions: diffRedaction.labels } : {}),
  };
  await appendEvent(baseDir, session, event);
  return event;
}
