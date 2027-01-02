/**
 * Destino de volta depois do login (?next=/aula): só páginas da própria Creator Lab.
 * Confere o endereço como o navegador o interpreta, não o texto: "/\site.com" e "/<tab>/site.com" parecem caminhos
 * internos e levam para outro site.
 */
export function internalPath(next: string, origin: string): string | null {
  if (!next.startsWith('/')) return null;
  try {
    const url = new URL(next, origin);
    const path = url.pathname + url.search + url.hash;
    return url.origin === origin && !path.startsWith('//') ? path : null;
  } catch {
    return null;
  }
}
