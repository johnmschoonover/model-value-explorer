/** Display name for a model: prefer `name`, fall back to `id`. */
export function displayName(m: { id: string; name: string | null }): string {
  return m.name && m.name.trim() ? m.name : m.id;
}