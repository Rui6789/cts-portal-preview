export type RecentEntry = { id: string; at: number };

const FAV_KEY = 'cts.favorites.v1';
const RECENT_KEY = 'cts.recent.v1';
const MAX_RECENT = 8;

function read<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as T) : fallback;
  } catch {
    return fallback;
  }
}

function write(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* storage may be unavailable (private mode / quota) */
  }
}

export function getFavorites(): string[] {
  return read<string[]>(FAV_KEY, []).filter((v) => typeof v === 'string');
}

export function isFavorite(id: string): boolean {
  return getFavorites().includes(id);
}

export function toggleFavorite(id: string): boolean {
  const current = getFavorites();
  const next = current.includes(id) ? current.filter((v) => v !== id) : [id, ...current];
  write(FAV_KEY, next.slice(0, 60));
  return next.includes(id);
}

export function getRecent(): RecentEntry[] {
  return read<RecentEntry[]>(RECENT_KEY, []).filter(
    (e) => e && typeof e.id === 'string' && typeof e.at === 'number',
  );
}

export function pushRecent(id: string) {
  const next = [{ id, at: Date.now() }, ...getRecent().filter((e) => e.id !== id)].slice(0, MAX_RECENT);
  write(RECENT_KEY, next);
}
