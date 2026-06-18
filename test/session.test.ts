import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { appendEvent, createAndSaveSession, getActiveSessionId, listSessions, loadSession, requireSession } from '../src/core/session.js';
import type { NoteEvent } from '../src/core/events.js';

async function tempDir(): Promise<string> {
  return fs.mkdtemp(path.join(os.tmpdir(), 'agent-replay-session-'));
}

describe('session storage', () => {
  it('creates, saves, loads and marks active sessions', async () => {
    const dir = await tempDir();
    const session = await createAndSaveSession(dir, 'test-session', dir);

    expect(session.name).toBe('test-session');
    expect(await getActiveSessionId(dir)).toBe(session.id);

    const loaded = await loadSession(dir, session.id);
    expect(loaded?.id).toBe(session.id);

    const active = await requireSession(dir);
    expect(active.id).toBe(session.id);
  });

  it('appends events and lists sessions by update time', async () => {
    const dir = await tempDir();
    const session = await createAndSaveSession(dir, 'events', dir);
    const event: NoteEvent = {
      id: 'note-1',
      type: 'note',
      createdAt: new Date().toISOString(),
      note: 'hello',
    };

    await appendEvent(dir, session, event);
    const loaded = await loadSession(dir, session.id);
    expect(loaded?.events).toHaveLength(1);
    expect(loaded?.events[0]?.type).toBe('note');

    const sessions = await listSessions(dir);
    expect(sessions.map((item) => item.id)).toContain(session.id);
  });
});
