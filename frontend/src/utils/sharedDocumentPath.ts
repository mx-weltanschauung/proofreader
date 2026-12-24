export const sharedDocumentPath = '/shared/article';

export function isSharedDocumentPath(pathname: string): boolean {
  return pathname.replace(/\/+$/, '') === sharedDocumentPath;
}
