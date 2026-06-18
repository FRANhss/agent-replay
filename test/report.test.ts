import { describe, expect, it } from 'vitest';
import { renderSessionReport } from '../src/report/render.js';
import type { SessionData } from '../src/core/events.js';

describe('report renderer', () => {
  it('renders session events and escapes HTML', () => {
    const session: SessionData = {
      version: 1,
      id: 'session-test',
      name: '<script>alert(1)</script>',
      cwd: process.cwd(),
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:01.000Z',
      events: [
        {
          id: 'prompt-1',
          type: 'prompt',
          createdAt: '2026-01-01T00:00:00.000Z',
          prompt: '<b>hello</b>',
        },
        {
          id: 'command-1',
          type: 'command',
          createdAt: '2026-01-01T00:00:01.000Z',
          command: 'node',
          args: ['-v'],
          cwd: process.cwd(),
          status: 'success',
          exitCode: 0,
          durationMs: 10,
          stdout: `v20 ghp_${'1234567890abcdefghijklmnopqrstuv'}`,
          stderr: '',
          redactions: ['github-token'],
        },
      ],
    };

    const { html, stats } = renderSessionReport(session);
    expect(stats.totalEvents).toBe(2);
    expect(stats.commandCount).toBe(1);
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(html).toContain('&lt;b&gt;hello&lt;/b&gt;');
    expect(html).not.toContain('<b>hello</b>');
    expect(html).toContain('[REDACTED_GITHUB_TOKEN]');
    expect(html).not.toContain(`ghp_${'1234567890'}`);
    expect(html).toContain('Security summary');
  });
});
