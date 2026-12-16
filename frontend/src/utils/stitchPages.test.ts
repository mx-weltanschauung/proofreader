import { describe, expect, it } from 'vitest';
import { appendStitchedPages, stitchPages } from './stitchPages';

const seam = {
  href: (n: number) => `/works/62/pages/${n}`,
  label: (n: number) => `Страница ${n}`,
};

/**
 * Текст всех абзацев куска html — по нему проверяется, что и куда уехало.
 * Маркеры номеров выброшены: это служебная разметка шва, а не текст книги.
 */
function paragraphs(html: string): string[] {
  const host = document.createElement('div');
  host.innerHTML = html;
  host.querySelectorAll('.page-marker').forEach((m) => m.remove());
  return Array.from(host.querySelectorAll('p')).map((p) => p.textContent?.trim() ?? '');
}

describe('stitchPages', () => {
  it('дописывает продолжение оборванной фразы в абзац предыдущей страницы', () => {
    const out = stitchPages(
      [
        { pageNumber: 176, html: '<p>то очевидно, что я</p>' },
        { pageNumber: 177, html: '<p>никогда бы не решился разойтись.</p>' },
      ],
      seam,
    );

    expect(paragraphs(out[0].html)).toEqual([
      'то очевидно, что я никогда бы не решился разойтись.',
    ]);
  });

  it('не склеивает законченную фразу с началом новой: печатный отступ тут неразличим', () => {
    const out = stitchPages(
      [
        { pageNumber: 176, html: '<p>к тем же выводам пришел и Каутский.</p>' },
        { pageNumber: 177, html: '<p>Плеханов, желая представить мое поведение…</p>' },
      ],
      seam,
    );

    expect(paragraphs(out[0].html)).toEqual(['к тем же выводам пришел и Каутский.']);
    expect(paragraphs(out[1].html)).toEqual(['Плеханов, желая представить мое поведение…']);
  });

  it('сращивает слово, разорванное переносом на границе полос', () => {
    const out = stitchPages(
      [
        { pageNumber: 26, html: '<p>речь шла про их «единственное» предста-</p>' },
        { pageNumber: 27, html: '<p>вительство еврейского пролетариата.</p>' },
      ],
      seam,
    );

    expect(paragraphs(out[0].html)).toEqual([
      'речь шла про их «единственное» представительство еврейского пролетариата.',
    ]);
  });

  it('прерывает склейку через пропущенные полосы и возобновляет её на соседней', () => {
    const out = stitchPages(
      [
        { pageNumber: 2, html: '<p>Здесь написано</p>' },
        { pageNumber: 3, html: '<p>научно-</p>' },
        { pageNumber: 7, html: '<p>популярный текст</p>' },
        { pageNumber: 8, html: '<p>о знакомом явлении.</p>' },
      ],
      seam,
    );

    expect(paragraphs(out[0].html)).toEqual(['Здесь написано научно-']);
    expect(out[2].seamed).toBe(false);
    expect(paragraphs(out[2].html)).toEqual(['популярный текст о знакомом явлении.']);
  });

  it('сохраняет дефис составного слова: обе половины ходят по тексту сами по себе', () => {
    const out = stitchPages(
      [
        { pageNumber: 506, html: '<p>Спор с меньшевиками шел давно, и с оппортунистами тоже.</p>' },
        { pageNumber: 507, html: '<p>Борьба с оппортунистами-</p>' },
        { pageNumber: 508, html: '<p>меньшевиками только начиналась.</p>' },
      ],
      seam,
    );

    expect(paragraphs(out[1].html)).toEqual([
      'Борьба с оппортунистами-меньшевиками только начиналась.',
    ]);
  });

  it('оборачивает переехавший текст швом с маркером номера и якорем страницы', () => {
    const out = stitchPages(
      [
        { pageNumber: 176, html: '<p>то очевидно, что я</p>' },
        { pageNumber: 177, html: '<p>никогда бы не решился.</p><p>Второй абзац.</p>' },
      ],
      seam,
    );

    const host = document.createElement('div');
    host.innerHTML = out[0].html;
    const seamEl = host.querySelector('span.page-seam');

    expect(seamEl?.id).toBe('chapter-page-177');
    expect(seamEl?.classList.contains('chapter-page-section')).toBe(true);
    // Прыжок из оглавления переводит на секцию фокус: без tabindex шов его не
    // примет, и клавиатурный читатель потеряет позицию.
    expect(seamEl?.getAttribute('tabindex')).toBe('-1');
    expect(seamEl?.textContent).toBe('177никогда бы не решился.');

    const marker = seamEl?.querySelector('a.page-marker');
    expect(marker?.getAttribute('href')).toBe('/works/62/pages/177');
    expect(marker?.getAttribute('aria-label')).toBe('Страница 177');

    // Якорь и маркер теперь на шве — своих у секции быть не должно, иначе в
    // документе окажутся два элемента с одним id.
    expect(out[1].seamed).toBe(true);
    expect(paragraphs(out[1].html)).toEqual(['Второй абзац.']);
  });

  // Бэкенд больше не шлёт страницу целым документом — обёртку снимает сам
  // pkg/markdown (см. stitchPages.ts, DOCUMENT_CHROME). Фильтр остаётся
  // сторожем: один ответ от бэкенда, отставшего от master, вернул бы ровно
  // такую обёртку (DOCTYPE, <html>, <head> с <title> и <meta>), и без фильтра
  // браузер при вставке через innerHTML выбросил бы html/head/body, но
  // оставил <title> и <meta> — первым элементом страницы оказались бы они, а
  // не текст. Тест проверяет, что склейка переживёт такой ответ.
  it('не спотыкается о служебную обёртку документа вокруг страницы', () => {
    const wrap = (body: string) =>
      '<!DOCTYPE html>\n<html xmlns="http://www.w3.org/1999/xhtml">\n<head>\n' +
      '  <title></title>\n  <meta charset="utf-8" />\n</head>\n<body>\n\n' +
      body +
      '\n\n</body>\n</html>\n';

    const out = stitchPages(
      [
        { pageNumber: 176, html: wrap('<p>то очевидно, что я</p>') },
        { pageNumber: 177, html: wrap('<p>никогда бы не решился.</p>') },
      ],
      seam,
    );

    expect(paragraphs(out[0].html)).toEqual(['то очевидно, что я никогда бы не решился.']);
    expect(out[1].seamed).toBe(true);
  });

  it('не втягивает в абзац стихи, заголовки и списки', () => {
    const out = stitchPages(
      [
        { pageNumber: 10, html: '<p>и дальше он приводит строки</p>' },
        { pageNumber: 11, html: '<blockquote><p>гвоздь бы делать из этих людей</p></blockquote>' },
      ],
      seam,
    );

    expect(out[0].html).toBe('<p>и дальше он приводит строки</p>');
    expect(out[1].html).toBe('<blockquote><p>гвоздь бы делать из этих людей</p></blockquote>');
  });

  // Полоса из одного абзаца-продолжения уезжает в предыдущую целиком (в томе 62
  // таких 48). Текст при этом не прерывается, и следующая полоса продолжает
  // тот же самый абзац — иначе каждая такая страница обрывала бы цепочку.
  it('продолжает цепочку через полосу, уехавшую целиком', () => {
    const out = stitchPages(
      [
        { pageNumber: 20, html: '<p>мысль обрывается на</p>' },
        { pageNumber: 21, html: '<p>полуслове и тянется через всю полосу</p>' },
        { pageNumber: 22, html: '<p>до конца третьей.</p>' },
      ],
      seam,
    );

    expect(paragraphs(out[0].html)).toEqual([
      'мысль обрывается на полуслове и тянется через всю полосу до конца третьей.',
    ]);
    expect(out[1].seamed).toBe(true);
    expect(out[2].seamed).toBe(true);
    // Швы стоят рядом, а не вложены друг в друга: иначе полоса чтения считала
    // бы читателя на предыдущей странице.
    const host = document.createElement('div');
    host.innerHTML = out[0].html;
    expect(host.querySelectorAll('.page-seam')).toHaveLength(2);
    expect(host.querySelectorAll('.page-seam .page-seam')).toHaveLength(0);
  });

  it('не склеивает через пустую полосу: между текстом лежит непечатный лист', () => {
    const out = stitchPages(
      [
        { pageNumber: 20, html: '<p>мысль обрывается на</p>' },
        { pageNumber: 21, html: '' },
        { pageNumber: 22, html: '<p>полуслове через вклейку.</p>' },
      ],
      seam,
    );

    expect(paragraphs(out[0].html)).toEqual(['мысль обрывается на']);
    expect(paragraphs(out[2].html)).toEqual(['полуслове через вклейку.']);
  });
});

/**
 * Стыки, у которых следующая полоса начинается со знака препинания.
 *
 * Появились они не сами: склейка переносов через границу полосы
 * (`fix_page_break_hyphen`) срастила слова прямо в базе, и буквы хвоста
 * уехали с полосы N+1 на полосу N. Счёт по ОБОИМ журналам, за все запуски, —
 * 447 склеек (один прогон 02.09.2026 дал из них 294: 276 по корпусу и 18 на
 * работе 142; журнал накопительный, поэтому его счёт больше счёта прогона).
 * Полоса дефисом кончаться перестала, а следующая стала начинаться прямо со
 * знака — в 160 случаях из 447 (пересчитано 02.09.2026 по журналам, разбор
 * полный: «,» 54, «»» 52, «.» 20, «—» 6, «:» 5, «;» 4, дефис 4, «?» 3,
 * «)» 3, «(» 3, ««» 2, цифра 2, «*» 1, «\\» 1).
 *
 * Все пары ниже взяты из живой базы с указанием работы и полосы.
 */
const SEAM_PUNCTUATION: ReadonlyArray<{
  work: number;
  page: number;
  tail: string;
  head: string;
  glued: string;
}> = [
  {
    work: 142,
    page: 73,
    tail: 'публика и вслед за нею эстетика требуют «отрадных',
    head: '» лиц, сантиментальности,',
    glued: 'публика и вслед за нею эстетика требуют «отрадных» лиц, сантиментальности,',
  },
  {
    work: 4,
    page: 138,
    tail: 'заставляющих функционировать самого г-на Прудона',
    head: ', так велика, что, желая объяснить историю,',
    glued:
      'заставляющих функционировать самого г-на Прудона, так велика, что, желая объяснить историю,',
  },
  {
    work: 43,
    page: 168,
    tail: 'импрессионисты написали много превосходнейших пейзажей',
    head: '. Но пейзаж, это — еще не вся живопись.',
    glued:
      'импрессионисты написали много превосходнейших пейзажей. Но пейзаж, это — еще не вся живопись.',
  },
  {
    work: 142,
    page: 148,
    tail: 'и луга, покрытые густою зеленью',
    head: '; вдали горы, покрытые лесом;',
    glued: 'и луга, покрытые густою зеленью; вдали горы, покрытые лесом;',
  },
  {
    work: 142,
    page: 222,
    tail: 'Прочитав это, мы задумались',
    head: ': где-то мы читали что-то подобное, но где именно?',
    glued: 'Прочитав это, мы задумались: где-то мы читали что-то подобное, но где именно?',
  },
  {
    work: 112,
    page: 212,
    tail: 'Слово — серебро, а молчание — золото. Почему',
    head: '? Потому что сращиванием мы занялись уже практически;',
    glued:
      'Слово — серебро, а молчание — золото. Почему? Потому что сращиванием мы занялись уже практически;',
  },
  {
    work: 82,
    page: 138,
    tail: 'национальный мир при капитализме осуществлен (поскольку он вообще осуществим',
    head: ') исключительно в странах последовательного демократизма?',
    glued:
      'национальный мир при капитализме осуществлен (поскольку он вообще осуществим) исключительно в странах последовательного демократизма?',
  },
  // Дефис прилипает: во всех четырёх случаях корпуса он держит составное слово.
  {
    work: 142,
    page: 273,
    tail: 'малообразованный всегда вынесет какие',
    head: '-нибудь новые сведения',
    glued: 'малообразованный всегда вынесет какие-нибудь новые сведения',
  },
  {
    work: 78,
    page: 168,
    tail: 'признал (в редкую минуту припадка правдивости) г. Гредескул. Либерально',
    head: '-монархическая буржуазия против новой революции',
    glued:
      'признал (в редкую минуту припадка правдивости) г. Гредескул. Либерально-монархическая буржуазия против новой революции',
  },
];

/**
 * Стыки, где пробел на шве обязан остаться: тире в середине фразы,
 * открывающие кавычка и скобка, цифра.
 */
const SEAM_SPACED: ReadonlyArray<{
  work: number;
  page: number;
  tail: string;
  head: string;
  glued: string;
}> = [
  {
    work: 112,
    page: 98,
    tail: 'бросить в это болото камень, в лице Вандерлипа',
    head: '— сторонника восстановления торговых сношений с нами.',
    glued:
      'бросить в это болото камень, в лице Вандерлипа — сторонника восстановления торговых сношений с нами.',
  },
  {
    work: 96,
    page: 102,
    tail: 'занимал виднейших теоретиков и публицистов II Интернационала',
    head: '(1889—1914) очень мало',
    glued: 'занимал виднейших теоретиков и публицистов II Интернационала (1889—1914) очень мало',
  },
  {
    work: 49,
    page: 516,
    tail: 'В типографии были напечатаны: статья Г. В. Плеханова',
    head: '«Что же дальше?» (оттиск из № 2—3 «Зари»)',
    glued:
      'В типографии были напечатаны: статья Г. В. Плеханова «Что же дальше?» (оттиск из № 2—3 «Зари»)',
  },
  {
    work: 142,
    page: 688,
    tail: 'на иностранных языках — 10 338 томов; всего',
    head: '34 475 (в 1853 г. — 32 345)',
    glued: 'на иностранных языках — 10 338 томов; всего 34 475 (в 1853 г. — 32 345)',
  },
];

describe('пробел на шве полос', () => {
  it.each(SEAM_PUNCTUATION)(
    'не ставит пробел перед прилипающим знаком: работа $work, стр. $page',
    ({ page, tail, head, glued }) => {
      const out = stitchPages(
        [
          { pageNumber: page, html: `<p>${tail}</p>` },
          { pageNumber: page + 1, html: `<p>${head}</p>` },
        ],
        seam,
      );

      expect(paragraphs(out[0].html)).toEqual([glued]);
    },
  );

  it.each(SEAM_SPACED)(
    'сохраняет пробел там, где знак к слову не прилипает: работа $work, стр. $page',
    ({ page, tail, head, glued }) => {
      const out = stitchPages(
        [
          { pageNumber: page, html: `<p>${tail}</p>` },
          { pageNumber: page + 1, html: `<p>${head}</p>` },
        ],
        seam,
      );

      expect(paragraphs(out[0].html)).toEqual([glued]);
    },
  );
});

describe('продолжение нумерованного пункта в готовом документе', () => {
  const left = {
    pageNumber: 1,
    html: '<ol start="4"><li>Первый.</li><li value="8"><p>Отдельный абзац.</p><p><em>Пере-</em></p></li></ol>',
  };
  const right = {
    pageNumber: 2,
    html: '<p><strong>нос</strong><sup class="footnote-ref"><a href="#fn:2">1</a></sup></p>',
    paragraphStart: 'continue' as const,
  };

  it('продолжает последний абзац пункта, сохраняя обёртку и ссылку на сноску', () => {
    const [first, second] = stitchPages([left, right], seam);
    const body = document.createElement('div');
    body.innerHTML = first.html;
    const item = body.querySelector('ol[start="4"] li[value="8"]')!;
    expect(paragraphs(item.innerHTML)).toEqual(['Отдельный абзац.', 'Перенос1']);
    expect(item.querySelector('#chapter-page-2 sup a')?.getAttribute('href')).toBe('#fn:2');
    expect(second.seamed).toBe(true);
    expect(item.querySelector('em')?.textContent).toBe('Пере');
    expect(item.querySelector('strong')?.textContent).toBe('нос');
  });

  it('при догрузке меняет HTML владельца списка и сохраняет якорь в его последнем пункте', () => {
    const first = appendStitchedPages(null, [left], seam);
    const next = appendStitchedPages(first.tail, [right], seam);
    expect(next.changed?.pageNumber).toBe(left.pageNumber);
    expect(next.changed?.html).toContain('<ol start="4">');
    expect(next.changed?.html).toContain('<li value="8">');
    expect(next.changed?.paragraphHtml).toContain('id="chapter-page-2"');
    expect(next.pages[0].seamed).toBe(true);
    expect(first.pages[0].html).not.toContain('id="chapter-page-2"');
  });

  it('сохраняет границу без явного продолжения и на закрытой полосе', () => {
    const first = appendStitchedPages(null, [left], seam);
    for (const separate of [
      { ...right, paragraphStart: undefined },
      { ...right, closed: true },
    ]) {
      expect(stitchPages([left, separate], seam)[1].seamed).toBe(false);
      const next = appendStitchedPages(first.tail, [separate], seam);
      expect(next.changed).toBeNull();
      expect(next.pages[0].seamed).toBe(false);
    }
  });
});
