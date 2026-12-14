/** Small localStorage helpers; storage can be unavailable or full, so never throw. */
export function load<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(`photostudio:${key}`);
    return raw ? { ...fallback, ...JSON.parse(raw) } : fallback;
  } catch { return fallback; }
}
export function save(key: string, value: unknown): void {
  try { localStorage.setItem(`photostudio:${key}`, JSON.stringify(value)); } catch { /* ignore */ }
}
