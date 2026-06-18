export interface RedactionResult {
  value: string;
  count: number;
  labels: string[];
}

interface RedactionRule {
  label: string;
  pattern: RegExp;
  replacement: string;
}

const RULES: RedactionRule[] = [
  {
    label: 'private-key',
    pattern: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g,
    replacement: '[REDACTED_PRIVATE_KEY]',
  },
  {
    label: 'github-token',
    pattern: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9_]{20,}\b/g,
    replacement: '[REDACTED_GITHUB_TOKEN]',
  },
  {
    label: 'github-pat',
    pattern: /\bgithub_pat_[A-Za-z0-9_]{20,}\b/g,
    replacement: '[REDACTED_GITHUB_PAT]',
  },
  {
    label: 'anthropic-key',
    pattern: /\bsk-ant-[A-Za-z0-9_-]{20,}\b/g,
    replacement: '[REDACTED_ANTHROPIC_KEY]',
  },
  {
    label: 'openai-key',
    pattern: /\bsk-[A-Za-z0-9_-]{20,}\b/g,
    replacement: '[REDACTED_OPENAI_KEY]',
  },
  {
    label: 'jwt',
    pattern: /\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g,
    replacement: '[REDACTED_JWT]',
  },
  {
    label: 'database-url',
    pattern: /\b(?:postgres(?:ql)?|mysql|mongodb(?:\+srv)?|redis):\/\/[^\s'"<>]+/gi,
    replacement: '[REDACTED_DATABASE_URL]',
  },
  {
    label: 'secret-assignment',
    pattern: /\b([A-Z0-9_]*(?:TOKEN|SECRET|PASSWORD|PASSWD|API_KEY|ACCESS_KEY|PRIVATE_KEY)[A-Z0-9_]*\s*=\s*)([^\s'"`]{6,})/gi,
    replacement: '$1[REDACTED_SECRET]',
  },
];

export function redactSensitive(input: string): RedactionResult {
  let value = input;
  let count = 0;
  const labels = new Set<string>();

  for (const rule of RULES) {
    value = value.replace(rule.pattern, (...args: unknown[]) => {
      const match = String(args[0]);
      if (!match) return match;
      count += 1;
      labels.add(rule.label);
      return rule.replacement;
    });
  }

  return { value, count, labels: [...labels].sort() };
}

export function redactText(input: string): string {
  return redactSensitive(input).value;
}

export function mergeRedactionLabels(...labels: string[][]): string[] {
  return [...new Set(labels.flat())].sort();
}
