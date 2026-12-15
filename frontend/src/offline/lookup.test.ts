import { afterEach, describe, expect, it, vi } from 'vitest';
import { createLookupLoader, initLookup, type LookupCatalog, type PageRow } from './lookup';

const root = new URL('file:///archive/');
const catalog: LookupCatalog = {
  editions: [
    {
      id: 7,
      title: 'И. В. Сталин. Сочинения',
      path: 'editions/stalin/index.html',
      volumes: [
        { id: 100, number: 1, part: 'I' },
        { id: 104, number: 1, part: 'II' },
      ],
    },
  ],
  works: [
    { id: 100, title: 'Том первый', path: 'works/100-a/index.html', page_offset: 0, front: [103] },
    {
      id: 103,
      title: 'Предваряющие материалы',
      path: 'works/103-front/index.html',
      page_offset: -1,
      numbering_style: 'roman',
    },
    { id: 104, title: 'Вторая часть', path: 'works/104-b/index.html', page_offset: 0 },
  ],
};

const page = (
  work: string,
  internal: number,
  printed = internal,
  label = String(printed),
): PageRow => ({
  internal,
  printed,
  label,
  path: `works/${work}/10.html#p${printed}`,
  chapter: 10,
});

function newForm(work?: number) {
  document.body.innerHTML = `<section data-offline-lookup ${work ? `data-work="${work}"` : ''} hidden>
    <details><summary>Поиск</summary><form><input name="query"><button>Найти</button></form>
    <p role="status"></p><ul></ul></details></section>`;
  const panel = document.querySelector<HTMLElement>('[data-offline-lookup]')!;
  const field = panel.querySelector('input')!;
  return {
    panel,
    field,
    status: panel.querySelector('[role=status]')!,
    submit(value: string) {
      field.value = value;
      panel.querySelector('form')!.dispatchEvent(new Event('submit', { cancelable: true }));
    },
  };
}

function fixture(work?: number) {
  const ui = newForm(work);
  const loader = createLookupLoader(root, document);
  const navigate = vi.fn<(url: URL) => void>();
  initLookup(ui.panel, loader, root, navigate);
  return { ...ui, loader, navigate };
}

async function script(path: string) {
  return vi.waitFor(() => {
    const script = Array.from(document.scripts).find((s) => s.src === new URL(path, root).href);
    expect(script).toBeDefined();
    return script!;
  });
}

async function registerCatalog(loader: ReturnType<typeof createLookupLoader>) {
  const file = await script('assets/editions.js');
  loader.registerEditions(catalog);
  file.dispatchEvent(new Event('load'));
}

async function registerPages(
  loader: ReturnType<typeof createLookupLoader>,
  work: number,
  rows: PageRow[],
) {
  const file = await script(`assets/locations/${work}.js`);
  loader.registerPages(work, rows);
  file.dispatchEvent(new Event('load'));
}

afterEach(() => {
  document.head.querySelectorAll('script').forEach((script) => script.remove());
  document.body.replaceChildren();
  history.replaceState(null, '');
});

describe('offline lookup', () => {
  it('переходит по «с. 3» и подгружает только запрошенную карту', async () => {
    const ui = fixture(100);
    expect(ui.panel.hidden).toBe(false);
    expect(document.scripts).toHaveLength(0);
    ui.submit('с. 3');
    await registerCatalog(ui.loader);
    await registerPages(ui.loader, 100, [page('100-a', 3)]);
    await vi.waitFor(() =>
      expect(ui.navigate).toHaveBeenCalledWith(new URL('works/100-a/10.html#p3', root)),
    );
    expect((await ui.loader.loadPages(100))[0].path).toMatch(/#p3$/);
  });

  it('ищет iii среди передних листов, учитывая их сдвиг', async () => {
    const ui = fixture(100);
    ui.submit('iii');
    await registerCatalog(ui.loader);
    await registerPages(ui.loader, 103, [page('103-front', 4, 3, 'III')]);
    await vi.waitFor(() =>
      expect(ui.navigate).toHaveBeenCalledWith(new URL('works/103-front/10.html#p3', root)),
    );
    expect(document.scripts).toHaveLength(0);
  });

  it('принимает арабский ввод в открытом издании с римскими номерами', async () => {
    const ui = fixture(103);
    ui.submit('3');
    await registerCatalog(ui.loader);
    await registerPages(ui.loader, 103, [page('103-front', 4, 3, 'III')]);
    await vi.waitFor(() =>
      expect(ui.navigate).toHaveBeenCalledWith(new URL('works/103-front/10.html#p3', root)),
    );
  });

  it('даёт выбрать между частями и сохраняет запрос для возврата', async () => {
    const ui = fixture();
    const query = 'Сталин. Сочинения, т. 1, с. 3';
    ui.submit(query);
    await registerCatalog(ui.loader);
    await registerPages(ui.loader, 100, [page('100-a', 3)]);
    await registerPages(ui.loader, 104, [page('104-b', 3)]);
    await vi.waitFor(() => expect(ui.panel.querySelectorAll('a')).toHaveLength(2));
    expect(ui.panel.querySelector('ul')!.textContent).toMatch(/Часть\sII/);
    expect(ui.navigate).not.toHaveBeenCalled();

    const fresh = newForm();
    initLookup(fresh.panel, ui.loader, root, ui.navigate);
    expect(fresh.field.value).toBe(query);
    await vi.waitFor(() => expect(fresh.panel.querySelectorAll('a')).toHaveLength(2));
  });

  it('показывает отсутствие номера и позволяет повторить загрузку после ошибки', async () => {
    const ui = fixture(100);
    ui.submit('14');
    await registerCatalog(ui.loader);
    (await script('assets/locations/100.js')).dispatchEvent(new Event('error'));
    await vi.waitFor(() => expect(ui.status.textContent).toMatch(/Не\sудалось/));
    ui.submit('14');
    await registerPages(ui.loader, 100, [page('100-a', 13), page('100-a', 15)]);
    await vi.waitFor(() => expect(ui.status.textContent).toContain('нет страницы 14'));
    expect(ui.navigate).not.toHaveBeenCalled();
  });

  it('игнорирует быстрый предыдущий запрос, который завершился последним', async () => {
    const ui = fixture();
    ui.submit('Сталин. Сочинения, т. 1, ч. I, с. 3');
    await registerCatalog(ui.loader);
    await script('assets/locations/100.js');
    ui.submit('Сталин. Сочинения, т. 1, ч. II, с. 5');
    await registerPages(ui.loader, 104, [page('104-b', 5)]);
    await vi.waitFor(() =>
      expect(ui.navigate).toHaveBeenCalledWith(new URL('works/104-b/10.html#p5', root)),
    );
    await registerPages(ui.loader, 100, [page('100-a', 3)]);
    await Promise.resolve();
    expect(ui.navigate).toHaveBeenCalledTimes(1);
  });

  it('отказывает неизвестному ID и не составляет путь из строки запроса', async () => {
    const loader = createLookupLoader(root, document);
    loader.registerEditions(catalog);
    await expect(loader.loadPages(999)).rejects.toThrow();
    expect(document.scripts).toHaveLength(0);
  });
});
