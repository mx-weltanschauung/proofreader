import { useEffect } from 'react';
import { useLocation } from 'react-router-dom';

export function useDraftNavigation(dirty: boolean) {
  const { key } = useLocation();
  useEffect(() => {
    if (!dirty) return;
    const index = Number(history.state?.idx);
    const confirmLeave = () => window.confirm('Уйти со страницы и сбросить изменения карты?');
    function follow(event: MouseEvent) {
      if (
        event.defaultPrevented ||
        event.button !== 0 ||
        event.ctrlKey ||
        event.metaKey ||
        event.shiftKey ||
        event.altKey ||
        !(event.target instanceof Element)
      )
        return;
      const link = event.target.closest<HTMLAnchorElement>('a[href]');
      if (!link || link.target || link.hasAttribute('download')) return;
      const destination = new URL(link.href, location.href);
      if (
        destination.origin !== location.origin ||
        (destination.pathname === location.pathname && destination.search === location.search)
      )
        return;
      if (!confirmLeave()) {
        event.preventDefault();
        event.stopPropagation();
      }
    }
    function back(event: PopStateEvent) {
      const current = Number(event.state?.idx);
      if (
        Number.isInteger(index) &&
        Number.isInteger(current) &&
        current !== index &&
        !confirmLeave()
      ) {
        event.stopImmediatePropagation();
        history.go(index - current);
      }
    }
    function unload(event: BeforeUnloadEvent) {
      event.preventDefault();
      event.returnValue = true;
    }
    document.addEventListener('click', follow, true);
    window.addEventListener('popstate', back, true);
    window.addEventListener('beforeunload', unload);
    return () => {
      document.removeEventListener('click', follow, true);
      window.removeEventListener('popstate', back, true);
      window.removeEventListener('beforeunload', unload);
    };
  }, [dirty, key]);
}
