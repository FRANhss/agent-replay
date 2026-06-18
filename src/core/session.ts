import fs from 'node:fs/promises';
import path from 'node:path';
import type { SessionData, TimelineEvent } from './events.js';
import { ensureDir, ensureParent } from '../utils/fs.js';
import { createId, nowIso } from '../utils/time.js';

const APP_DIR = '.agent-replay';
const SESSIONS_DIR = 'sessions';
const REPORTS_DIR = 'reports';
const SNAPSHOTS_DIR = 'snapshots';
const ACTIVE_FILE = 'active.json';

export interface ActiveSessionRef {
  id: string;
  updatedAt: string;
}

export function getReplayRoot(baseDir = process.cwd()): string {
  return path.join(baseDir, APP_DIR);
}

export function getSessionsDir(baseDir = process.cwd()): string {
  return path.join(getReplayRoot(baseDir), SESSIONS_DIR);
}

export function getReportsDir(baseDir = process.cwd()): string {
  return path.join(getReplayRoot(baseDir), REPORTS_DIR);
}

export function getSnapshotsDir(baseDir = process.cwd()): string {
  return path.join(getReplayRoot(baseDir), SNAPSHOTS_DIR);
}

export function getSessionFilePath(baseDir: string, sessionId: string): string {
  return path.join(getSessionsDir(baseDir), `${sessionId}.json`);
}

export function getSessionSnapshotDir(baseDir: string, sessionId: string): string {
  return path.join(getSnapshotsDir(baseDir), sessionId);
}

export function getReportFilePath(baseDir: string, sessionId: string): string {
  return path.join(getReportsDir(baseDir), `${sessionId}.html`);
}

export function getActiveSessionPath(baseDir: string): string {
  return path.join(getReplayRoot(baseDir), ACTIVE_FILE);
}

export function resolveWorkspacePath(target: string, cwd = process.cwd()): string {
  return path.isAbsolute(target) ? path.normalize(target) : path.resolve(cwd, target);
}

export function toDisplayPath(target: string, cwd = process.cwd()): string {
  const relative = path.relative(cwd, target);
  if (!relative || relative.startsWith('..')) {
    return target;
  }
  return relative;
}

export function createSession(name: string, cwd = process.cwd()): SessionData {
  const timestamp = nowIso();
  return {
    version: 1,
    id: createId('session'),
    name,
    cwd: path.resolve(cwd),
    createdAt: timestamp,
    updatedAt: timestamp,
    events: [],
  };
}

export async function saveSession(baseDir: string, session: SessionData): Promise<void> {
  const filePath = getSessionFilePath(baseDir, session.id);
  await ensureParent(filePath);
  await fs.writeFile(filePath, `${JSON.stringify(session, null, 2)}\n`, 'utf8');
}

export async function loadSession(baseDir: string, sessionId: string): Promise<SessionData | null> {
  const filePath = getSessionFilePath(baseDir, sessionId);
  try {
    const raw = await fs.readFile(filePath, 'utf8');
    return JSON.parse(raw) as SessionData;
  } catch (error) {
    const err = error as NodeJS.ErrnoException;
    if (err.code === 'ENOENT') {
      return null;
    }
    throw error;
  }
}

export async function listSessions(baseDir: string): Promise<SessionData[]> {
  const dir = getSessionsDir(baseDir);
  try {
    const files = await fs.readdir(dir, { withFileTypes: true });
    const sessions = await Promise.all(
      files
        .filter((entry) => entry.isFile() && entry.name.endsWith('.json'))
        .map(async (entry) => loadSession(baseDir, entry.name.replace(/\.json$/, '') as string)),
    );
    return sessions.filter((session): session is SessionData => session !== null)
      .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));
  } catch (error) {
    const err = error as NodeJS.ErrnoException;
    if (err.code === 'ENOENT') {
      return [];
    }
    throw error;
  }
}

export async function appendEvent(baseDir: string, session: SessionData, event: TimelineEvent): Promise<SessionData> {
  session.events.push(event);
  session.updatedAt = event.createdAt;
  await saveSession(baseDir, session);
  return session;
}

export async function setActiveSession(baseDir: string, sessionId: string): Promise<void> {
  const ref: ActiveSessionRef = {
    id: sessionId,
    updatedAt: nowIso(),
  };
  const filePath = getActiveSessionPath(baseDir);
  await ensureParent(filePath);
  await fs.writeFile(filePath, `${JSON.stringify(ref, null, 2)}\n`, 'utf8');
}

export async function getActiveSessionId(baseDir: string): Promise<string | null> {
  const filePath = getActiveSessionPath(baseDir);
  try {
    const raw = await fs.readFile(filePath, 'utf8');
    const parsed = JSON.parse(raw) as ActiveSessionRef;
    return parsed.id;
  } catch (error) {
    const err = error as NodeJS.ErrnoException;
    if (err.code === 'ENOENT') {
      return null;
    }
    throw error;
  }
}

export async function getActiveSession(baseDir: string): Promise<SessionData | null> {
  const activeId = await getActiveSessionId(baseDir);
  if (!activeId) {
    return null;
  }
  return loadSession(baseDir, activeId);
}

export async function requireSession(baseDir: string, sessionId?: string): Promise<SessionData> {
  const targetId = sessionId ?? await getActiveSessionId(baseDir);
  if (!targetId) {
    throw new Error('没有找到活动会话，请先运行 agent-replay start');
  }
  const session = await loadSession(baseDir, targetId);
  if (!session) {
    throw new Error(`找不到会话：${targetId}`);
  }
  return session;
}

export async function createAndSaveSession(baseDir: string, name: string, cwd = process.cwd()): Promise<SessionData> {
  const session = createSession(name, cwd);
  await saveSession(baseDir, session);
  await setActiveSession(baseDir, session.id);
  return session;
}

export function summarizeEvents(events: TimelineEvent[]): Record<string, number> {
  return events.reduce<Record<string, number>>((accumulator, event) => {
    accumulator[event.type] = (accumulator[event.type] ?? 0) + 1;
    return accumulator;
  }, {});
}

export async function ensureStorage(baseDir: string): Promise<void> {
  await ensureDir(getSessionsDir(baseDir));
  await ensureDir(getReportsDir(baseDir));
  await ensureDir(getSnapshotsDir(baseDir));
}
