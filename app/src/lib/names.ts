/** Display name for a model: prefer `name`, fall back to `id`. */
export function displayName(m: { id: string; name: string | null }): string {
  return m.name && m.name.trim() ? m.name : m.id;
}

/** Display name without the vendor prefix: "Google: Gemini Helium" → "Gemini Helium". */
export function shortName(m: { id: string; name: string | null }): string {
  const full = displayName(m);
  const cut = full.indexOf(': ');
  return cut === -1 ? full : full.slice(cut + 2);
}