import { describe, expect, it } from 'vitest';
import { redactSensitive, redactText } from '../src/utils/redact.js';

describe('redaction', () => {
  it('redacts common secrets', () => {
    const githubToken = `ghp_${'1234567890abcdefghijklmnopqrstuv'}`;
    const openAiKey = `sk-${'abcdefghijklmnopqrstuvwxyz123456'}`;
    const databaseUrl = `postgres${'://user:pass@example.com:5432/db'}`;
    const jwt = `eyJ${'hbGciOiJIUzI1NiJ9'}.eyJ${'zdWIiOiIxMjMifQ'}.signature`;
    const input = [
      `token=${githubToken}`,
      `OPENAI_API_KEY=${openAiKey}`,
      `DATABASE_URL=${databaseUrl}`,
      `jwt=${jwt}`,
    ].join('\n');

    const result = redactSensitive(input);
    expect(result.value).not.toContain(githubToken);
    expect(result.value).not.toContain(openAiKey);
    expect(result.value).not.toContain(databaseUrl);
    expect(result.value).not.toContain(jwt);
    expect(result.count).toBeGreaterThanOrEqual(4);
  });

  it('keeps ordinary text intact', () => {
    expect(redactText('hello world')).toBe('hello world');
  });
});
