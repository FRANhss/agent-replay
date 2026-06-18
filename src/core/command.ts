import { spawn } from 'node:child_process';
import type { CommandEvent, SessionData } from './events.js';
import { appendEvent } from './session.js';
import { createId, nowIso } from '../utils/time.js';
import { truncate } from '../utils/sanitize.js';

export interface CommandRunResult {
  event: CommandEvent;
  spawnError?: string;
}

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

export async function runCommand(baseDir: string, session: SessionData, commandParts: string[], cwd = session.cwd): Promise<CommandRunResult> {
  const { command, args } = splitCommandParts(commandParts);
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

    const finish = async (exitCode: number | null, errorMessage?: string): Promise<void> => {
      if (settled) {
        return;
      }
      settled = true;
      const durationMs = Date.now() - startedAt;
      const event: CommandEvent = {
        id: createId('command'),
        type: 'command',
        createdAt: nowIso(),
        command,
        args,
        cwd,
        status: exitCode === 0 && !errorMessage ? 'success' : 'failure',
        exitCode,
        durationMs,
        stdout: stdout.read(),
        stderr: errorMessage ? truncate(`${stderr.read()}\n${errorMessage}`.trim(), 12000) : stderr.read(),
      };
      await appendEvent(baseDir, session, event);
      const result: CommandRunResult = { event };
      if (errorMessage) {
        result.spawnError = errorMessage;
      }
      resolve(result);
    };

    child.stdout?.setEncoding('utf8');
    child.stderr?.setEncoding('utf8');
    child.stdout?.on('data', (chunk: string) => stdout.append(chunk));
    child.stderr?.on('data', (chunk: string) => stderr.append(chunk));
    child.once('error', (error: Error) => {
      void finish(null, error.message);
    });
    child.once('close', (code: number | null) => {
      void finish(code);
    });
  });
}
