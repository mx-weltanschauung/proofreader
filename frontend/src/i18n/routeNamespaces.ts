import { matchPath } from 'react-router-dom';

export const routeNamespaces = {
  '/login': 'auth',
  '/join': 'auth',
  '/search': 'search',
  '/catalog': 'catalog',
  '/feedback': 'personal',
  '/mine': 'personal',
  '/mine/comments': 'personal',
  '/reader-comments/review': 'personal',
  '/mine/notes': 'personal',
  '/works/new': 'editor',
  '/works/:id': 'reader',
  '/works/:id/edit': 'editor',
  '/admin/settings': 'admin',
  '/p/:edition/:volume/:folio': 'reader',
  '/works/:workId/pages/:pageNumber': 'reader',
  '/works/:workId/translations/:translationId': 'translations',
  '/works/:workId/read/:pageNumber': 'reader',
  '/works/:workId/chapters/:chapterId': 'reader',
  '/vne-sobraniy': 'catalog',
  '/journals/:slug': 'catalog',
  '/editions/:id': 'catalog',
  '/organizations/:slug': 'catalog',
  '/organizations/:slug/:eventSlug': 'catalog',
  '/authors/:slug': 'catalog',
  '/concepts': 'catalog',
  '/concepts/:slug': 'catalog',
} as const satisfies Record<string, string>;

export function initialNamespaces(pathname: string): string[] {
  const match = Object.entries(routeNamespaces).find(([path]) => matchPath(path, pathname));
  return match ? [match[1]] : [];
}
