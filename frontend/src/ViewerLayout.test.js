import { expect, test } from 'vitest';
import { readFileSync } from 'node:fs';
const css = readFileSync(`${process.cwd()}/src/styles.css`, 'utf8');

function rules(selector) {
  return [...css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^{}]*)\}/g)]
    .filter((match) => match[1].split(',').some((part) => part.trim() === selector))
    .map((match) => match[2]).join('\n');
}

test('viewer allocates the dynamic viewport and lets the stage shrink on short screens', () => {
  expect(rules('.viewer')).toMatch(/height:\s*100dvh/);
  expect(rules('.viewer__stage')).toMatch(/flex:\s*1(?:\s+1\s+0)?/);
  expect(rules('.viewer__frame-wrap')).not.toMatch(/min-height:\s*(420px|68vh)/);
  expect(rules('.viewer__frame-wrap iframe')).not.toMatch(/(?:height|min-height):\s*(?:max\(|420px|68vh)/);
  expect(rules('.viewer__frame-wrap iframe')).toMatch(/height:\s*100%/);
});

test('fullscreen explicitly fills both axes while retaining narrow-screen horizontal scrolling', () => {
  expect(rules('.viewer__frame-wrap:fullscreen')).toMatch(/height:\s*100%/);
  expect(rules('.viewer__frame-wrap:fullscreen')).toMatch(/width:\s*100%/);
  expect(rules('.viewer__frame-wrap')).toMatch(/overflow:\s*auto/);
  expect(rules('.viewer__frame-wrap iframe')).toMatch(/min-width:\s*1024px/);
});
