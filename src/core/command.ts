import { spawn } from 'node:child_process';
import type { ChildProcessWithoutNullStreams } from 'node:child_process';
import type { CommandEvent, SessionData } from './events.js';
import { appendEvent } from './session.js';
import { createId, nowIso } from '../utils/time.js';
import { truncate } from '../utils/sanitize.js';
import { mergeRedactionLabels, redactSensitive } from '../utils/redact.js';

export interface CommandRunOptions {
  cwd?: string;
  timeoutMs?: number;
}

export interface CommandRunResult {
  event: CommandEvent;
  spawnError?: string;
}

export const DEFAULT_COMMAND_TIMEOUT_MS = 120_000;

function collectLimitedOutput(): { append: (chunk: string) => void; read: () => string } {
  let buffer = '';
  return {
    append(chunk: string) {
      buffer += chunk;
    },
    read() {
      return truncate(buffer, 12000);
    },
  };
}

function splitCommandParts(commandParts: string[]): { command: string; args: string[] } {
  const command = commandParts[0];
  if (!command) {
    throw new Error('run 命令需要提供要执行的命令');
  }
  return { command, args: commandParts.slice(1) };
}

function killProcess(child: ChildProcessWithoutNullStreams): void {
  if (child.killed) return;
  child.kill('SIGTERM');
  setTimeout(() => {
    if (!child.killed) {
      child.kill('SIGKILL');
    }
  }, 1000).unref();
}

export async function runCommand(baseDir: string, session: SessionData, commandParts: string[], options: CommandRunOptions = {}): Promise<CommandRunResult> {
  const { command, args } = splitCommandParts(commandParts);
  const cwd = options.cwd ?? session.cwd;
  const timeoutMs = options.timeoutMs ?? DEFAULT_COMMAND_TIMEOUT_MS;
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    throw new Error('timeout 必须是大于 0 的毫秒数');
  }

  const startedAt = Date.now();
  const stdout = collectLimitedOutput();
  const stderr = collectLimitedOutput();

  return await new Promise<CommandRunResult>((resolve) => {
    const child = spawn(command, args, {
      cwd,
      env: process.env,
      shell: false,
      windowsHide: true,
    });

    let settled = false;
    let timedOut = false;
    const timeout = setTimeout(() => {
      timedOut = true;
      stderr.append(`\nCommand timed out after ${timeoutMs}ms`);
      killProcess(child);
    }, timeoutMs);
    timeout.unref();

    const finish = async (exitCode: number | null, errorMessage?: string): Promise<void> => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timeout);
      const durationMs = Date.now() - startedAt;
      const stdoutRedaction = redactSensitive(stdout.read());
      const stderrText = errorMessage ? `${stderr.read()}\n${errorMessage}`.trim() : stderr.read();
      const stderrRedaction = redactSensitive(stderrText);
      const redactions = mergeRedactionLabels(stdoutRedaction.labels, stderrRedaction.labels);
      const event: CommandEvent = {
        id: createId('command'),
        type: 'command',
        createdAt: nowIso(),
        command,
        args,
        cwd,
        status: exitCode === 0 && !errorMessage && !timedOut ? 'success' : 'failure',
        exitCode,
        durationMs,
        stdout: stdoutRedaction.value,
        stderr: truncate(stderrRedaction.value, 12000),
        ...(timedOut ? { timedOut: true } : {}),
        ...(redactions.length > 0 ? { redactions } : {}),
      };
      await appendEvent(baseDir, session, event);
      const result: CommandRunResult = { event };
      if (errorMessage) {
        result.spawnError = errorMessage;
      }
      resolve(result);
    };

    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => stdout.append(chunk));
    child.stderr.on('data', (chunk: string) => stderr.append(chunk));
    child.once('error', (error: Error) => {
      void finish(null, error.message);
    });
    child.once('close', (code: number | null) => {
      void finish(code);
    });
  });
}
