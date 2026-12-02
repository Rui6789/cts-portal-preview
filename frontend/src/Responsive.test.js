import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';

test('shell contains narrow-screen overflow containment without changing uploaded documents', () => {
  const css = readFileSync('src/styles.css', 'utf8');
  expect(css).toContain('.viewer__frame-wrap { overflow: auto;');
  expect(css).toContain('grid-template-columns: repeat(auto-fit, minmax(min(100%, 300px), 1fr))');
  expect(css).toContain('.tool-table__actions { flex-wrap: wrap;');
  expect(css).toContain('.dialog__body { min-height: 0;');
});
