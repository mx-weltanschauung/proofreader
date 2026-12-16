import {
  createSearchLoader,
  createTextSearch,
  parseTextQuery,
  searchURL,
  type Hit,
} from './search';
import { writeExcerpt } from './searchHighlight';

const format = new Intl.NumberFormat('ru-RU');

function positive(raw: string | null): number | undefined {
  const number = Number(raw);
  return Number.isSafeInteger(number) && number > 0 ? number : undefined;
}

function element<K extends keyof HTMLElementTagNameMap>(
  root: Document,
  tag: K,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = root.createElement(tag);
  if (text !== undefined) node.textContent = text;
  return node;
}

function renderOptions(
  root: Document,
  select: HTMLSelectElement,
  entries: { id: number; title: string }[],
  current?: number,
): void {
  const titles = new Map<string, number>();
  for (const { title } of entries) titles.set(title, (titles.get(title) ?? 0) + 1);
  select.options.length = 1;
  for (const { id, title } of entries
    .slice()
    .sort((a, b) => a.title.localeCompare(b.title, 'ru'))) {
    const option = element(
      root,
      'option',
      titles.get(title)! > 1 ? `${title}\u00a0· №\u00a0${id}` : title,
    );
    option.value = String(id);
    select.append(option);
  }
  select.value = String(current ?? '');
  if (select.selectedIndex === -1) select.selectedIndex = 0;
}

function resultURL(hit: Hit, archive: URL, q: string): URL | undefined {
  if (!/^works\/\d+(?:-[^/?#\\]+)?\/[^/?#\\]+\.html#p-?\d+$/u.test(hit.path)) return;
  const target = new URL(hit.path, archive);
  if (target.origin !== archive.origin || !target.href.startsWith(new URL('works/', archive).href))
    return;
  target.searchParams.set('match', q);
  return target;
}

export function initTextSearch(root: Document, archive: URL): void {
  const panel = root.querySelector('[data-offline-fulltext]');
  const view = root.defaultView;
  const filters = root.querySelector<HTMLElement>('[data-text-filters]');
  const edition = root.querySelector<HTMLSelectElement>('#text-edition');
  const work = root.querySelector<HTMLSelectElement>('#text-work');
  const out = panel?.querySelector('#fulltext');
  if (!view || !filters || !edition || !work || !out) return;

  const loader = createSearchLoader(archive, root);
  Object.assign(view, { OfflineSearch: loader });
  const search = createTextSearch(loader.load);
  const url = new URL(view.location.href);
  const q = (url.searchParams.get('q') || '').trim().slice(0, 200);
  const query = parseTextQuery(q);
  if (!q) return;

  const status = element(root, 'p');
  status.className = 'hint';
  status.setAttribute('role', 'status');
  out.append(status);
  if (query.short) {
    status.textContent = 'Для поиска по тексту введите хотя бы две буквы или цифры.';
    return;
  }

  const editionParam = url.searchParams.get('edition');
  const workParam = url.searchParams.get('work');
  const page = positive(url.searchParams.get('page')) ?? 1;
  let active: AbortController | undefined;
  let rendered = false;

  const render = async () => {
    active?.abort();
    const { signal } = (active = new AbortController());
    status.textContent = 'Ищем в тексте…';
    try {
      const manifest = await search.catalog();
      signal.throwIfAborted();
      const grouped = Array.from(
        new Map(manifest.works.map((item) => [item.scope, { ...item, id: item.scope }])).values(),
      );
      const populateWorks = (current?: number) => {
        renderOptions(
          root,
          work,
          grouped.filter((item) => !edition.value || item.edition === Number(edition.value)),
          current,
        );
      };
      const editionID = positive(editionParam);
      const workID = positive(workParam);
      const selectedEdition = manifest.editions.find(({ id }) => id === editionID);
      const selectedWork = grouped.find(
        ({ id, edition }) => id === workID && (!selectedEdition || edition === selectedEdition.id),
      );
      renderOptions(root, edition, manifest.editions, selectedEdition?.id);
      populateWorks(selectedWork?.id);
      edition.addEventListener('change', () => populateWorks(positive(work.value)), { signal });
      filters.hidden = false;

      const staleEdition = editionParam && !selectedEdition;
      const staleWork = workParam && !selectedWork;
      if (staleEdition || staleWork) {
        const target = searchURL(url, 1);
        if (staleEdition) target.searchParams.delete('edition');
        if (staleWork) target.searchParams.delete('work');
        const link = element(root, 'a', 'Снять недоступный фильтр');
        link.href = target.href;
        status.replaceChildren('Выбранная область поиска недоступна. ', link);
        rendered = true;
        return;
      }

      const scope = { edition: selectedEdition?.id, work: selectedWork?.id };
      const { hits, total, current, pages } = await search.searchPage(q, scope, page, signal);
      signal.throwIfAborted();
      const heading = element(root, 'h2', `В тексте\u00a0— ${format.format(total)}`);
      const list = element(root, 'ul');
      list.className = 'results';
      const sources = new Map(manifest.works.map((w) => [w.id, w.title]));
      for (const hit of hits) {
        const target = resultURL(hit, archive, q);
        if (!target) throw new Error('Неверный адрес полосы');
        const item = element(root, 'li');
        const link = element(root, 'a', hit.title || sources.get(hit.work) || 'Открыть полосу');
        link.href = target.href;
        link.addEventListener('click', () => {
          view.history.replaceState(
            { ...view.history.state, offlineSearchScroll: view.scrollY },
            '',
          );
        });
        const source = sources.get(hit.work);
        const folio = hit.folio ? `с.\u00a0${hit.folio}` : `полоса\u00a0${hit.internal}`;
        const details = element(root, 'span', source ? `${source}, ${folio}` : folio);
        details.className = 'sub';
        const excerpt = element(root, 'p');
        excerpt.className = 'excerpt';
        writeExcerpt(excerpt, hit.excerpt, query);
        item.append(link, details, excerpt);
        list.append(item);
      }

      status.textContent = total === 0 ? 'Совпадений в выбранных текстах нет.' : '';
      out.replaceChildren(heading, status);
      if (total > 0) out.append(list);
      if (pages > 1) {
        const nav = element(root, 'nav');
        nav.className = 'text-search-pages';
        nav.setAttribute('aria-label', 'Страницы выдачи');
        const link = (text: string, pageNumber: number) => {
          const a = element(root, 'a', text);
          a.href = searchURL(url, pageNumber).href;
          return a;
        };
        if (current > 1) nav.append(link('← Предыдущая', current - 1));
        nav.append(
          element(root, 'span', `${format.format(current)} из\u00a0${format.format(pages)}`),
        );
        if (current < pages) nav.append(link('Следующая →', current + 1));
        out.append(nav);
      }
      rendered = true;
      const scroll = view.history.state?.offlineSearchScroll;
      if (typeof scroll === 'number') {
        view.requestAnimationFrame(() => view.scrollTo(0, scroll));
      }
    } catch {
      if (!signal.aborted) {
        status.textContent = 'Часть поиска по тексту недоступна. Поиск по заглавиям работает.';
        rendered = true;
      }
    }
  };

  view.addEventListener('pagehide', () => {
    if (!rendered) active?.abort();
  });
  view.addEventListener('pageshow', (event) => {
    if (event.persisted && !rendered) void render();
  });
  void render();
}
