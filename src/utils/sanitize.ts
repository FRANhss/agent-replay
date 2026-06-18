export function escapeHtml(input: string): string {
  return input
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export function truncate(input: string, max = 4000): string {
  if (input.length <= max) return input;
  return `${input.slice(0, max)}\n…[truncated ${input.length - max} chars]`;
}
