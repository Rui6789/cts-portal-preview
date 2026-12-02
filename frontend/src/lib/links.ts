/** Canonical, shareable paths for tools. The Flask app serves the SPA shell for
 *  /tool/<slug>; /tools/<id> is accepted as an alias by the client router. */
export function toolPath(tool: { id: string | number; slug?: string }): string {
  if (tool.slug) return `/tool/${encodeURIComponent(tool.slug)}`;
  return `/tools/${encodeURIComponent(String(tool.id))}`;
}
