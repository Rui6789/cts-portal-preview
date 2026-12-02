import type { Tool } from './lib/api';
import { vi } from 'vitest';

export const sampleTools: Tool[] = [
  {
    id: 'a',
    slug: 'circuit-calc',
    title: '电路计算器',
    description: '计算电路参数',
    category: '电气设计',
    tags: ['电路'],
    published: true,
    protected: false,
    version: 1,
  },
  {
    id: 'b',
    slug: 'beam-check',
    title: '结构分析',
    description: '分析结构',
    category: '结构设计',
    tags: [],
    published: true,
    protected: true,
    version: 1,
  },
];

export function jsonResponse(status: number, body: unknown) {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => JSON.stringify(body),
    json: async () => body,
    headers: new Headers({ 'content-type': 'application/json' }),
  } as unknown as Response;
}

export function mockApi(handler: (url: string, init: RequestInit) => Response | Promise<Response>) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fn = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = String(input);
    calls.push({ url, init });
    return handler(url, init);
  });
  vi.stubGlobal('fetch', fn);
  return calls;
}
