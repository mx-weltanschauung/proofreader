export const routeNamespaces = {
  '/login': 'auth',
  '/join': 'auth',
  '/search': 'search',
} as const satisfies Record<string, string>;

export function initialNamespaces(pathname: string): string[] {
  const normalized = pathname.toLowerCase().replace(/\/+$/, '');
  const match = Object.entries(routeNamespaces).find(([path]) => path === normalized);
  return match ? [match[1]] : [];
}
