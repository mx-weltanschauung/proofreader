import type { ParagraphStart } from '../types';
import { pageAnchorId } from './pageAnchor';

/** Страница читалки в том виде, в каком её склейка принимает и отдаёт. */
export interface StitchablePage {
  pageNumber: number;
  html: string;
  closed?: boolean;
  blank?: boolean;
  paragraphStart?: ParagraphStart;
  onlyLastParagraph?: boolean;
}

/** Страница после склейки. */
export interface StitchedPage extends StitchablePage {
  /**
   * Начало полосы уехало в абзац предыдущей: маркер номера и якорь страницы
   * теперь на шве, и рисовать свои секция не должна — иначе в документе
   * окажутся два элемента с одним id.
   */
  seamed: boolean;
}

/** Как оформить шов: адрес и подпись маркера номера страницы. */
export interface SeamMarker {
  href: (pageNumber: number) => string;
  label: (pageNumber: number) => string;
  text?: (pageNumber: number) => string;
}

/**
 * Конец законченной фразы: точка (или её родня) и, возможно, закрывающая
 * кавычка либо скобка следом.
 */
const SENTENCE_END = /[.!?…]\s*["»”)\]]?\s*$/;

/** Строчная буква — русская или латинская, за необязательной открывающей парой. */
const CONTINUES = /^["«„([]?\s*[а-яёa-z]/;

/**
 * Стоит ли считать стык полос продолжением одного абзаца.
 *
 * Печатный абзацный отступ в OCR не сохраняется, поэтому «точка на конце и
 * прописная в начале» неразличима: это может быть и новый абзац, и новое
 * предложение того же. Такие стыки остаются как есть — зазор после законченной
 * фразы читается как обычный абзац, тогда как склеенные в один абзац две
 * разные мысли уже не разделить обратно. Замер по тому 62: из 665 стыков
 * уверенных 403, неоднозначных 116.
 */
function continuesParagraph(tail: string, head: string): boolean {
  if (!tail || !head) return false;
  if (!SENTENCE_END.test(tail)) return true;
  return CONTINUES.test(head);
}

/** Частицы, которые пишутся через дефис: «кто-то», «где-либо», «пойдем-ка». */
const HYPHEN_PARTICLES = new Set(['то', 'либо', 'нибудь', 'ка', 'таки']);

/** Слова текста — по ним отличают перенос от печатного дефиса. */
const WORD = /[\p{L}\p{M}]+/gu;

/**
 * Словарь загруженного текста без обрывков, оставшихся от переносов.
 *
 * Половинки разорванного слова выкидываются: иначе «предста» с конца полосы
 * само же и докажет, что оно самостоятельное слово, и перенос никогда не
 * срастётся.
 */
function vocabulary(texts: string[], adjoining: boolean[]): Set<string> {
  const words = new Set<string>();
  texts.forEach((text, i) => {
    const tokens = text.match(WORD) ?? [];
    const first = adjoining[i] && texts[i - 1].trimEnd().endsWith('-') ? 1 : 0;
    const last = text.trimEnd().endsWith('-') ? tokens.length - 1 : tokens.length;
    for (let k = first; k < last; k++) words.add(tokens[k].toLowerCase());
  });
  return words;
}

/**
 * Дефис на конце полосы — перенос или печатный дефис составного слова?
 *
 * Отличить их по одной паре обрывков нельзя, поэтому судим по всему
 * загруженному тексту.
 *
 * Решает прежде всего сросшаяся форма: если «марксистских» в томе есть, то
 * «марксист-ских» — перенос, сколько бы раз «марксист» и «ских» ни попадались
 * порознь. Замер по тому 62 (39 переносов через границу полос): сросшаяся
 * форма нашлась у 32, и на одних только половинах правило ошибалось дважды —
 * «марксист-ских» и «Париж-ской».
 *
 * Оставшиеся случаи: справа прописная или дефисная частица («кто-то»,
 * «где-либо») — дефис печатный; обе половины длинные и каждая ходит по тексту
 * сама по себе — тоже печатный («оппортунистами-меньшевиками», единственный
 * такой в томе). Всё прочее — перенос: их подавляющее большинство.
 */
function isPrintedHyphen(left: string, right: string, words: Set<string>): boolean {
  const leftWord = (left.match(WORD) ?? []).pop() ?? '';
  const rightWord = (right.match(WORD) ?? []).shift() ?? '';
  if (!leftWord || !rightWord) return false;
  if (words.has((leftWord + rightWord).toLowerCase())) return false;
  if (/^\p{Lu}/u.test(rightWord)) return true;
  if (HYPHEN_PARTICLES.has(rightWord.toLowerCase())) return true;
  if (leftWord.length < 4 || rightWord.length < 4) return false;
  return words.has(leftWord.toLowerCase()) && words.has(rightWord.toLowerCase());
}

/**
 * Убирает знак переноса с конца абзаца.
 *
 * Ищется последний непустой текстовый узел, а не последний ребёнок: перенос
 * нередко приходится на слово внутри курсива или ссылки, и тогда дефис лежит
 * не в самом абзаце, а глубже.
 */
function dropTrailingHyphen(paragraph: Element): boolean {
  const walker = document.createTreeWalker(paragraph, NodeFilter.SHOW_TEXT);
  let last: Text | null = null;
  let node = walker.nextNode();
  while (node) {
    if ((node.nodeValue ?? '').trim() !== '') last = node as Text;
    node = walker.nextNode();
  }
  const text = last?.nodeValue?.trimEnd();
  if (!last || !text?.endsWith('-')) return false;
  last.nodeValue = text.slice(0, -1);
  return true;
}

/**
 * Служебная часть документа, а не текст страницы.
 *
 * Сервер обёртку документа больше не шлёт: `pkg/markdown` отдаёт XHTML-фрагмент
 * (см. docs/superpowers/specs/2026-09-04-markdown-fragment-contract-design.md).
 * Фильтр оставлен сторожем, а не как рабочий механизм: раньше `<title>` и
 * `<meta>` переживали вставку через innerHTML и становились детьми контейнера,
 * и склейка брала первым элементом текста их, а не абзац. Один ответ от
 * бэкенда, отставшего от master, вернул бы ровно это — и читалка сломалась бы
 * на ровном месте, хотя ни одна строка фронта не менялась.
 */
const DOCUMENT_CHROME = new Set(['TITLE', 'META', 'LINK', 'BASE', 'STYLE', 'SCRIPT']);

function parse(html: string): HTMLElement {
  const host = document.createElement('div');
  host.innerHTML = html;
  return host;
}

/** Первый и последний элементы текста страницы — мимо служебной обёртки. */
function contentEdges(host: HTMLElement): { first: Element | null; last: Element | null } {
  const content = Array.from(host.children).filter((el) => !DOCUMENT_CHROME.has(el.tagName));
  return { first: content[0] ?? null, last: content[content.length - 1] ?? null };
}

const INLINE_IN_LIST_ITEM = new Set(
  'A ABBR B BDI BDO BR BUTTON CITE CODE DEL DFN EM I IMG INS KBD MARK MATH Q RUBY S SAMP SMALL SPAN STRONG SUB SUP TIME U VAR WBR'.split(
    ' ',
  ),
);

function paragraphIn(block: Element | null): Element | null {
  if (block?.tagName === 'P') return block;
  if (block?.tagName !== 'OL') return null;
  const item = block.lastElementChild;
  if (item?.tagName !== 'LI') return null;

  // В плотном списке текст идёт прямо в li, в разреженном — внутри p.
  // Вложенные списки и смешанные блочные структуры оставляем отдельными.
  if (
    Array.from(item.children).every((child) => INLINE_IN_LIST_ITEM.has(child.tagName.toUpperCase()))
  ) {
    return item;
  }
  if (
    item.lastElementChild?.tagName === 'P' &&
    Array.from(item.childNodes).every((child) =>
      child instanceof Element ? child.tagName === 'P' : !child.textContent?.trim(),
    )
  ) {
    return item.lastElementChild;
  }
  return null;
}

/** Узел полосы, который меняется при догрузке продолжения. */
export function trailingParagraph(host: HTMLElement): Element | null {
  return paragraphIn(contentEdges(host).last);
}

/**
 * Шов: обёртка над текстом, переехавшим в абзац предыдущей полосы.
 *
 * Обёртка, а не пустая метка, потому что якорь страницы уезжает сюда вместе с
 * текстом, а `useVisiblePage` определяет текущую страницу по тому, попадает ли
 * прямоугольник секции в полосу чтения. Строчный span даёт объединение своих
 * строк — ровно ту область склеенного абзаца, которая принадлежит новой
 * полосе.
 */
function makeSeam(pageNumber: number, marker: SeamMarker): HTMLElement {
  const seam = document.createElement('span');
  seam.className = 'chapter-page-section page-seam';
  seam.id = pageAnchorId(pageNumber);
  seam.setAttribute('data-page', String(pageNumber));
  // Прыжок по оглавлению переводит на секцию фокус (ChapterView), а строчный
  // span его без tabindex не примет.
  seam.setAttribute('tabindex', '-1');

  const link = document.createElement('a');
  link.className = 'page-marker';
  link.setAttribute('href', marker.href(pageNumber));
  link.setAttribute('aria-label', marker.label(pageNumber));
  link.textContent = marker.text?.(pageNumber) ?? String(pageNumber);
  seam.append(link);

  return seam;
}

/**
 * Знаки, которые в русском наборе прилипают к предыдущему слову: пробела перед
 * ними нет.
 *
 * Список понадобился после прогонов склейки переносов через границу полосы
 * (`fix_page_break_hyphen`): разорванные слова срослись прямо в базе, буквы
 * хвоста уехали с полосы N+1 на полосу N. Раньше такой стык шёл по ветке
 * переноса — дефис снимался, пробел не ставился; теперь полоса дефисом не
 * кончается, а следующая начинается прямо со знака, и `tail.append(' ')`
 * вставлял перед ним пробел.
 *
 * Две величины, и путать их нельзя. **447** — накопленный счёт по ОБОИМ
 * журналам (`runs/all` и `runs/142`, все запуски вместе): именно столько
 * склеек лежит в базе, и именно этот счёт важен читалке. **294** — один
 * прогон 02.09.2026 (276 по корпусу + 18 на работе 142); остальные 153 —
 * от 28.08.2026. Журнал накопительный по замыслу (`pending_records` добивает
 * пары, оборванные любым прошлым запуском), поэтому счёт журнала больше счёта
 * отдельного прогона, и это не расхождение.
 *
 * Замер по журналам (пересчитано 02.09.2026): из 447 склеек следующая полоса
 * начинается НЕ с буквы в 160 случаях. Из них прилипающих к слову — 145:
 * «,» 54, «»» 52, «.» 20, «:» 5, «;» 4, дефис 4, «?» 3, «)» 3. Оставшиеся
 * 15 в список не входят, и почему — абзацем ниже.
 *
 * Дефис входит сюда по живым данным, а не по общему правилу: во всех четырёх
 * случаях корпуса он держит составное слово — «какие-нибудь» (работа 142,
 * стр. 273), «какие-то» (работа 142, стр. 597), «Либерально-монархическая»
 * (работа 78, стр. 168), «общественно-политической» (работа 140, стр. 641).
 *
 * Чего в списке нет и почему (те самые 15): тире «—» (6 случаев) отделяется
 * пробелом с обеих сторон — «в лице Вандерлипа — сторонника…» (работа 112,
 * стр. 98); открывающие кавычка ««» (2) и скобка «(» (3) тоже требуют
 * пробела слева — «публицистов II Интернационала (1889—1914)» (работа 96,
 * стр. 102); цифра (2) — это просто следующее слово («всего 34 475», работа
 * 142, стр. 688). Двух оставшихся знаков правило тоже не касается: звёздочка
 * (работа 128, стр. 171) — разметка курсива,
 * до `textContent` доходит уже буква; обратная косая (работа 142, стр. 199) —
 * обломок формулы, отдельное слово: «а славянское \rho вовсе не одинокое».
 */
const STICKS_TO_WORD = /^[-,.;:!?…»”›)\]]/;

function adjoining(left: StitchablePage, right: StitchablePage): boolean {
  return (
    right.pageNumber === left.pageNumber + 1 &&
    !left.closed &&
    !right.closed &&
    !left.blank &&
    !right.blank
  );
}

interface ParagraphShell {
  pageNumber: number;
  before: string;
  after: string;
}

interface Paragraph {
  block: Element;
  node: Element;
  owner: { pageNumber: number; host: HTMLElement } | ParagraphShell;
}

interface PreparedPage {
  source: StitchablePage;
  host: HTMLElement;
  text: string;
  first: Element | null;
  last: Element | null;
  paragraph: Element | null;
  lastText: string;
  explicitOnly: boolean;
}

function prepare(source: StitchablePage): PreparedPage {
  const host = parse(source.html);
  const { first, last } = contentEdges(host);
  const text = host.textContent ?? '';
  // Словарь для переноса берём со всей полосы, даже когда вёрстке нужен
  // только её хвост. Иначе при входе тот же стык дал бы другое слово.
  const paragraph = paragraphIn(last);
  if (source.onlyLastParagraph && last && paragraph) host.replaceChildren(last);
  return {
    source,
    host,
    text,
    first: source.onlyLastParagraph ? last : first,
    last,
    paragraph,
    lastText: paragraph?.textContent ?? '',
    explicitOnly: last?.tagName === 'OL',
  };
}

function lastParagraph(page: PreparedPage | undefined): Paragraph | null {
  if (!page?.last || !page.paragraph || page.source.blank || page.source.closed) return null;
  return {
    block: page.last,
    node: page.paragraph,
    owner: { host: page.host, pageNumber: page.source.pageNumber },
  };
}

/** Состояние правой границы. HTML вокруг абзаца сериализуется только один раз. */
export interface StitchTail {
  source: StitchablePage;
  text: string;
  lastText: string;
  explicitOnly: boolean;
  block: Element;
  owner: ParagraphShell;
}

function around(host: HTMLElement, paragraph: Element): { before: string; after: string } {
  const range = document.createRange();
  range.selectNodeContents(host);
  range.setEndBefore(paragraph);
  const buffer = document.createElement('div');
  buffer.append(range.cloneContents());
  const before = buffer.innerHTML;
  range.selectNodeContents(host);
  range.setStartAfter(paragraph);
  buffer.replaceChildren(range.cloneContents());
  return { before, after: buffer.innerHTML };
}

function joinsParagraph(
  left: Pick<PreparedPage, 'source' | 'lastText' | 'explicitOnly'>,
  right: PreparedPage,
): boolean {
  if (
    !adjoining(left.source, right.source) ||
    right.first?.tagName !== 'P' ||
    right.source.paragraphStart === 'new_paragraph'
  )
    return false;
  const tail = left.lastText.trimEnd();
  const head = right.first.textContent?.trimStart() ?? '';
  return Boolean(
    tail.trim() &&
      head &&
      (right.source.paragraphStart === 'continue' ||
        (!left.explicitOnly && (tail.endsWith('-') || continuesParagraph(tail, head)))),
  );
}

export function canPrependParagraph(page: StitchablePage): boolean {
  return (
    page.pageNumber > 1 &&
    !page.closed &&
    !page.blank &&
    page.paragraphStart !== 'new_paragraph' &&
    prepare(page).first?.tagName === 'P'
  );
}

/** Хвост левой полосы, если он входит в тот же абзац, что и начало правой. */
export function precedingParagraph(left: StitchablePage, right: StitchablePage) {
  const page = prepare(left);
  if (!page.last || !page.paragraph || !joinsParagraph(page, prepare(right))) return null;
  return { html: page.last.outerHTML, wholePage: page.first === page.last };
}

interface StitchBatch {
  pages: StitchedPage[];
  tail: StitchTail | null;
  changed: { pageNumber: number; html: string; paragraphHtml: string } | null;
}

function stitchBatch(
  sources: StitchablePage[],
  marker: SeamMarker,
  previous: StitchTail | null,
  streaming: boolean,
): StitchBatch {
  if (!sources.length) return { pages: [], tail: previous, changed: null };
  const batch = sources.map(prepare);
  const words = streaming
    ? null
    : vocabulary(
        batch.map((page) => page.text),
        sources.map((page, i) => i > 0 && adjoining(sources[i - 1], page)),
      );
  const seamed = sources.map(() => false);
  let carried: Paragraph | null = null;
  let updated: Paragraph | null = null;

  for (const [i, page] of batch.entries()) {
    const boundary = i === 0 ? previous : null;
    const left = batch[i - 1] ?? boundary;
    const tail: Paragraph | null = carried ?? lastParagraph(batch[i - 1]);
    carried = null;
    if (!left || (!tail && !boundary) || !joinsParagraph(left, page)) continue;
    const head = page.first!;
    const tailText = left.lastText.trimEnd();
    const headText = (head.textContent ?? '').trimStart();
    const hyphenated = tailText.endsWith('-');

    // На стыке двух ответов меняется только копия незавершённого абзаца.
    // Исходный край остаётся пригоден для повторного вызова (в том числе React).
    let paragraph: Paragraph | null = tail;
    if (!paragraph) {
      const block = boundary!.block.cloneNode(true) as Element;
      paragraph = { block, node: paragraphIn(block)!, owner: boundary!.owner };
    }
    if (!('host' in paragraph.owner)) updated = paragraph;
    const droppedHyphen =
      hyphenated &&
      !isPrintedHyphen(
        tailText,
        headText,
        words ?? vocabulary([left.text, page.text], [false, true]),
      ) &&
      dropTrailingHyphen(paragraph.node);

    const seam = makeSeam(page.source.pageNumber, marker);
    if (droppedHyphen) seam.dataset.sourceTailHyphen = String(left.source.pageNumber);
    seam.append(...Array.from(head.childNodes));
    if (!hyphenated && !STICKS_TO_WORD.test(headText)) paragraph.node.append(' ');
    paragraph.node.append(seam);
    head.remove();
    seamed[i] = true;
    if (page.first === page.last) carried = paragraph;
  }

  const last = batch[batch.length - 1];
  const finalParagraph = streaming ? (carried ?? lastParagraph(last)) : null;
  const tail = finalParagraph && {
    source: last.source,
    text: last.text,
    lastText: last.lastText,
    explicitOnly: last.explicitOnly,
    block: finalParagraph.block,
    owner:
      'host' in finalParagraph.owner
        ? {
            pageNumber: finalParagraph.owner.pageNumber,
            ...around(finalParagraph.owner.host, finalParagraph.block),
          }
        : finalParagraph.owner,
  };
  const pages = batch.map(({ source, host }, i) => ({
    ...source,
    html: host.innerHTML,
    seamed: seamed[i],
  }));
  // Хвост переживает порцию, остальные узлы разобранного HTML уже не нужны.
  tail?.block.remove();
  return {
    pages,
    tail,
    changed:
      updated && previous
        ? {
            pageNumber: previous.owner.pageNumber,
            html: previous.owner.before + updated.block.outerHTML + previous.owner.after,
            paragraphHtml: updated.node.outerHTML,
          }
        : null,
  };
}

export function stitchPages(pages: StitchablePage[], marker: SeamMarker): StitchedPage[] {
  return stitchBatch(pages, marker, null, false).pages;
}

/**
 * Дописывает порцию к потоку. На дефис влияют слова с двух соседних полос:
 * размер порции не меняет решение, и новый ответ не пересматривает старые швы.
 * В конечном диапазоне stitchPages по-прежнему учитывает весь доступный текст.
 */
export function appendStitchedPages(
  previous: StitchTail | null,
  pages: StitchablePage[],
  marker: SeamMarker,
): StitchBatch {
  return stitchBatch(pages, marker, previous, true);
}
