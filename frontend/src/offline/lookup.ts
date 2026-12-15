import { missingPageMessage, parsePrintedPage } from '../utils/pageJump';
import {
  matchingEditions,
  parsePrintedReference,
  printedReferencePage,
  sameVolumePart,
} from '../utils/printedReference';

export interface PageRow {
  internal: number;
  printed: number;
  label: string;
  path: string;
  chapter: number;
  section?: number;
}

interface LookupWork {
  id: number;
  title: string;
  path: string;
  page_offset: number;
  numbering_style?: string;
  electronic?: boolean;
  front?: number[];
}

interface LookupVolume {
  id: number;
  number: number;
  part?: string;
}

interface LookupEdition {
  id: number;
  title: string;
  path: string;
  volumes: LookupVolume[];
}

export interface LookupCatalog {
  editions: LookupEdition[];
  works: LookupWork[];
}

export function createLookupLoader(root: URL, owner: Document) {
  let catalog: LookupCatalog | undefined;
  const pages = new Map<number, PageRow[]>();
  const pending = new Map<string, Promise<void>>();

  // Классический script доступен и в file://. Один файл обслуживает все
  // одновременные запросы к одной работе. Ошибку можно повторить.
  function loadScript(path: string, registered: () => boolean): Promise<void> {
    if (registered()) return Promise.resolve();
    const existing = pending.get(path);
    if (existing) return existing;

    const script = owner.createElement('script');
    const request = new Promise<void>((resolve, reject) => {
      const finish = (ok: boolean) => {
        pending.delete(path);
        script.remove();
        if (ok) resolve();
        else reject(new Error(`Не удалось прочитать ${path}`));
      };
      script.onload = () => finish(registered());
      script.onerror = () => finish(false);
      script.src = new URL(path, root).href;
      owner.head.append(script);
    });
    pending.set(path, request);
    return request;
  }

  async function loadCatalog() {
    await loadScript('assets/editions.js', () => catalog !== undefined);
    if (!catalog) throw new Error('В архиве нет каталога переходов');
    return catalog;
  }

  return {
    registerEditions(data: LookupCatalog) {
      catalog = data;
    },
    registerPages(workId: number, rows: PageRow[]) {
      pages.set(workId, rows);
    },
    loadCatalog,
    async loadPages(workId: number) {
      const { works } = await loadCatalog();
      if (
        !Number.isSafeInteger(workId) ||
        workId < 1 ||
        !works.some((work) => work.id === workId)
      ) {
        throw new Error('Работы нет в каталоге переходов');
      }
      await loadScript(`assets/locations/${workId}.js`, () => pages.has(workId));
      const rows = pages.get(workId);
      if (!rows) throw new Error('Работа не зарегистрировала карту полос');
      return rows;
    },
  };
}

export type LookupLoader = ReturnType<typeof createLookupLoader>;
type Candidate = { work: LookupWork; internal: number; part?: string };
type PageMatch = { title: string; url: URL };

function candidateWorks(
  works: ReadonlyMap<number, LookupWork>,
  volume: LookupWork,
  page: string,
  local: boolean,
  part?: string,
): Candidate[] {
  const roman = /^[IVXLCDM]+$/i.test(page);
  const romanWorks = roman
    ? [volume, ...(volume.front ?? []).map((id) => works.get(id))].filter(
        (work): work is LookupWork => work?.numbering_style === 'roman' && !work.electronic,
      )
    : [];
  const selected = roman && (!local || romanWorks.length > 0) ? romanWorks : [volume];
  return selected.flatMap((work) => {
    const internal = local ? parsePrintedPage(page, work) : printedReferencePage(page, work);
    return work.electronic || internal === null ? [] : [{ work, internal, part }];
  });
}

function sameFile(a: URL, b: URL) {
  return a.protocol === b.protocol && a.host === b.host && a.pathname === b.pathname;
}

export function pageURL(row: PageRow, work: LookupWork, root: URL) {
  const directory = new URL('.', new URL(work.path, root));
  const target = new URL(row.path, root);
  if (
    !directory.href.startsWith(new URL('works/', root).href) ||
    !target.href.startsWith(directory.href) ||
    !target.pathname.endsWith('.html') ||
    target.search !== '' ||
    target.hash !== `#p${row.printed}`
  ) {
    throw new Error('Неверный адрес полосы');
  }
  return target;
}

async function findPages(
  candidates: Candidate[],
  loader: LookupLoader,
  root: URL,
  current: URL,
): Promise<PageMatch[]> {
  const matches = await Promise.all(
    candidates.map(async ({ work, internal, part }): Promise<PageMatch | null> => {
      const rows = await loader.loadPages(work.id);
      const urls = rows
        .filter((row) => row.internal === internal && row.label !== '')
        .map((row) => ({ url: pageURL(row, work, root), label: row.label }));
      // Общая полоса может уже находиться в открытой главе.
      const target = urls.find(({ url }) => sameFile(current, url)) ?? urls[0];
      if (!target) return null;
      const partLabel = part ? `Часть\u00a0${part} · ` : '';
      return { title: `${partLabel}${work.title}, с.\u00a0${target.label}`, url: target.url };
    }),
  );
  return matches.filter((match): match is PageMatch => match !== null);
}

interface LookupHistory {
  query: string;
  edition?: number;
}

export function initLookup(
  panel: HTMLElement,
  loader: LookupLoader,
  root: URL,
  navigate = (target: URL) => {
    if (sameFile(new URL(location.href), target)) {
      if (location.hash === target.hash) {
        document.getElementById(target.hash.slice(1))?.scrollIntoView();
      } else {
        location.hash = target.hash;
      }
    } else {
      location.assign(withPrefs(target).href);
    }
  },
  withPrefs: (target: URL) => URL = (target) => target,
) {
  const owner = panel.ownerDocument;
  const form = panel.querySelector('form');
  const field = form?.querySelector<HTMLInputElement | HTMLTextAreaElement>('[name=query]');
  const status = panel.querySelector<HTMLElement>('[role=status]');
  const list = panel.querySelector('ul');
  const details = panel.querySelector('details');
  if (!form || !field || !status || !list || !details) return;
  const workId = panel.dataset.work === undefined ? undefined : Number(panel.dataset.work);
  if (workId !== undefined && (!Number.isSafeInteger(workId) || workId < 1)) return;

  let revision = 0;
  const show = (message: string, choices: HTMLElement[] = []) => {
    status.textContent = message;
    list.replaceChildren(
      ...choices.map((choice) => {
        const li = owner.createElement('li');
        li.append(choice);
        return li;
      }),
    );
  };

  const search = async (query: string, selectedEdition?: number, follow = true) => {
    const request = ++revision;
    const reference = workId === undefined ? parsePrintedReference(query) : null;
    const page =
      reference?.page ??
      query
        .trim()
        .normalize('NFKC')
        .replace(/^с(?:тр)?\.?\s*/i, '')
        .toUpperCase();
    if (workId === undefined && !reference) {
      show('Укажите издание, том и\u00a0страницу по\u00a0образцу в\u00a0поле.');
      return;
    }
    if (!Number.isSafeInteger(parsePrintedPage(page, { page_offset: 0 }))) {
      show('Введите номер страницы, например 3 или III.');
      return;
    }
    if (follow) {
      const saved: LookupHistory = { query, edition: selectedEdition };
      history.replaceState({ ...history.state, offlineLookup: saved }, '');
    }
    show('Ищем страницу…');

    try {
      const catalog = await loader.loadCatalog();
      if (request !== revision) return;
      const works = new Map(catalog.works.map((work) => [work.id, work]));
      let candidates: Candidate[];
      if (reference) {
        const editions = matchingEditions(reference.source, catalog.editions);
        const edition =
          selectedEdition === undefined
            ? editions[0]
            : editions.find(({ id }) => id === selectedEdition);
        if (!edition) {
          show('Издание с\u00a0таким названием или номером не\u00a0найдено. Уточните ссылку.');
          return;
        }
        if (editions.length > 1 && selectedEdition === undefined) {
          show(
            'Уточните издание.',
            editions.map(({ id, title }) => {
              const button = owner.createElement('button');
              button.type = 'button';
              button.textContent = title;
              button.addEventListener('click', () => {
                field.focus();
                void search(query, id);
              });
              return button;
            }),
          );
          return;
        }
        candidates = edition.volumes
          .filter(
            (volume) =>
              volume.number === reference.volume &&
              (!reference.part || sameVolumePart(reference.part, volume.part)),
          )
          .flatMap((volume) => {
            const work = works.get(volume.id);
            return work ? candidateWorks(works, work, page, false, volume.part) : [];
          });
      } else {
        const work = workId === undefined ? undefined : works.get(workId);
        if (!work) throw new Error('Работы нет в каталоге переходов');
        candidates = candidateWorks(works, work, page, true);
      }

      const current = new URL(location.href);
      const matches = await findPages(candidates, loader, root, current);
      if (request !== revision) return;

      if (matches.length === 0) {
        show(
          reference
            ? `Страница ${reference.page} не\u00a0найдена в\u00a0этом томе.`
            : missingPageMessage(page),
        );
      } else if (matches.length === 1 && follow) {
        show('');
        navigate(matches[0].url);
      } else {
        show(
          matches.length > 1 ? 'Выберите нужную страницу.' : '',
          matches.map(({ title, url }) => {
            const link = owner.createElement('a');
            link.href = sameFile(current, url) ? url.hash : url.href;
            link.textContent = title;
            return link;
          }),
        );
      }
    } catch {
      if (request === revision) show('Не\u00a0удалось проверить номер. Попробуйте ещё раз.');
    }
  };

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    void search(field.value);
  });
  field.addEventListener('input', () => {
    revision += 1;
    show('');
  });
  if (field instanceof HTMLTextAreaElement) {
    field.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
        event.preventDefault();
        form.requestSubmit();
      }
    });
  }
  panel.hidden = false;
  const restore = () => {
    const saved = history.state?.offlineLookup as LookupHistory | undefined;
    if (panel.isConnected && typeof saved?.query === 'string') {
      field.value = saved.query;
      details.open = true;
      void search(saved.query, saved.edition, false);
    }
  };
  restore();
  owner.defaultView?.addEventListener('popstate', restore);
}
