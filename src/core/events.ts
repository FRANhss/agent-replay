export type EventType = 'prompt' | 'note' | 'command' | 'snapshot' | 'diff' | 'tool';

export interface TimelineEventBase {
  id: string;
  type: EventType;
  createdAt: string;
}

export interface PromptEvent extends TimelineEventBase {
  type: 'prompt';
  prompt: string;
}

export interface NoteEvent extends TimelineEventBase {
  type: 'note';
  note: string;
}

export interface CommandEvent extends TimelineEventBase {
  type: 'command';
  command: string;
  args: string[];
  cwd: string;
  status: 'success' | 'failure';
  exitCode: number | null;
  durationMs: number;
  stdout: string;
  stderr: string;
  timedOut?: boolean;
  redactions?: string[];
}

export interface SnapshotEvent extends TimelineEventBase {
  type: 'snapshot';
  target: string;
  hash: string;
  snapshotPath: string;
  sizeBytes: number;
}

export interface DiffEvent extends TimelineEventBase {
  type: 'diff';
  target: string;
  beforeHash: string | null;
  afterHash: string;
  diff: string;
  source?: 'file' | 'git';
  redactions?: string[];
}

export interface ToolEvent extends TimelineEventBase {
  type: 'tool';
  toolName: string;
  target?: string;
  status: 'ok' | 'error';
  message?: string;
}

export type TimelineEvent = PromptEvent | NoteEvent | CommandEvent | SnapshotEvent | DiffEvent | ToolEvent;

export interface SessionData {
  version: number;
  id: string;
  name: string;
  cwd: string;
  createdAt: string;
  updatedAt: string;
  events: TimelineEvent[];
}
