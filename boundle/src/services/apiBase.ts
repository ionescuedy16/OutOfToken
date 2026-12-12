export const API_BASE =
  typeof window !== 'undefined' &&
  (window.location.protocol === 'tauri:' || window.location.hostname === 'tauri.localhost')
    ? 'http://127.0.0.1:5173'
    : '';

export function apiUrl(path: string): string {
  return `${API_BASE}${path}`;
}
