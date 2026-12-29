/**
 * Точное совпадение цитаты в отрисованном тексте полосы.
 *
 * Не двойник searchHighlight.ts, и расхождение принципиальное: тот ищет
 * ЛЕММЫ по началу слова и живёт в пределах одного текстового узла, этот —
 * ТОЧНУЮ подстроку через границы узлов. У поиска нормализация приводит
 * регистр и ё→е; у цитаты нельзя ни того, ни другого — ключ точный.
 */

/**
 * Пробел любого вида — источник истины один, регэксп `\s`: в JS он уже
 * покрывает и обычный, и неразрывный (U+00A0), и все узкие/широкие пробелы
 * Unicode (U+2000–U+200A, U+202F, U+205F, U+3000), и переносы строк, и
 * управляющие \v\f, и BOM (U+FEFF). Раньше `isSpace` держал свой список из
 * пяти знаков ОТДЕЛЬНО от регэкспа в `normalizeQuote` — расхождение молчало,
 * пока в тексте не попадался, например, узкий U+202F (тот же знак уже ловил
 * `groupThousands.ts`): `normalizeQuote` схлопывал его в ключе цитаты, а
 * `flattenText` — нет, и совпадение через такой пробел не находилось никем
 * не замеченным промахом.
 */
const SPACE_RE = /\s/;

function isSpace(ch: string): boolean {
  return SPACE_RE.test(ch);
}

/**
 * Одна нормализация на обе стороны сравнения: пробельный ряд в один пробел,
 * края обрезаны. Больше ничего — иначе ключ перестанет быть точным.
 */
export function normalizeQuote(s: string): string {
  return s.replace(new RegExp(SPACE_RE.source + '+', 'g'), ' ').trim();
}

export interface FlatText {
  /** Нормализованный текст. */
  text: string;
  /** Узел каждого знака текста. */
  nodes: Text[];
  /** Смещение знака внутри своего узла. */
  offsets: number[];
  /** Номер полосы каждого знака — по ближайшему предку с data-page. */
  pages: (number | null)[];
}

/** Номер полосы узла: ближайший предок с data-page. */
export function pageOfNode(node: Node): number | null {
  const el = node.nodeType === Node.ELEMENT_NODE ? (node as HTMLElement) : node.parentElement;
  const holder = el?.closest<HTMLElement>('[data-page]');
  if (!holder) return null;
  const n = Number.parseInt(holder.dataset.page ?? '', 10);
  return Number.isInteger(n) ? n : null;
}

/**
 * Плоский текст поддерева и карта обратно в DOM.
 *
 * .katex пропускается той же причиной, что и в поиске: там и скрытый
 * исходник TeX, и разложенная по спанам вёрстка, где каждый знак — свой
 * узел. .page-marker — печатная колонцифра шва (stitchPages.ts, makeSeam):
 * она лежит текстовым узлом ВНУТРИ содержимого предыдущей страницы
 * (tail.append(seam)), скрыта в чтении CSS-правилом display:none и живому
 * читателю в Selection.toString() никогда не попадает — а наивный обход
 * дерева её увидит, если явно не отсеять, и цитата через шов получит
 * лишнюю цифру внутри текста.
 * .margin-note-host — карточка заметки на полях, вставленная на узком экране
 * под абзац (MarginNotes.tsx): слова читателя не текст полосы, и без отсева
 * они попали бы и в ключ новой цитаты, и в поиск места старой.
 */
export function flattenText(root: HTMLElement, strict = false): FlatText {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode: (node) => {
      const parent = node.parentElement;
      if (
        !parent ||
        parent.closest('script, style, .katex, .page-marker, .margin-note-host, .reading-gap')
      )
        return NodeFilter.FILTER_REJECT;
      if (
        strict &&
        parent.closest(
          'button, template, [hidden], [aria-hidden="true"], .footnotes, .footnote-ref, .notes-group',
        )
      ) {
        return NodeFilter.FILTER_REJECT;
      }
      return NodeFilter.FILTER_ACCEPT;
    },
  });

  const chars: string[] = [];
  const nodes: Text[] = [];
  const offsets: number[] = [];
  const pages: (number | null)[] = [];
  let lastSpace = true; // ведущие пробелы съедаются

  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const node = n as Text;
    const page = pageOfNode(node);
    const data = node.data;
    for (let i = 0; i < data.length; i++) {
      const ch = data[i];
      if (isSpace(ch)) {
        if (lastSpace) continue;
        lastSpace = true;
        chars.push(' ');
      } else {
        lastSpace = false;
        chars.push(ch);
      }
      nodes.push(node);
      offsets.push(i);
      pages.push(page);
    }
  }

  while (chars.length > 0 && chars[chars.length - 1] === ' ') {
    chars.pop();
    nodes.pop();
    offsets.pop();
    pages.pop();
  }

  return { text: chars.join(''), nodes, offsets, pages };
}

export type QuoteMatch = 'hit' | 'multiple' | 'partial' | 'miss' | 'unverified';

/**
 * Адрес места в тексте — ПАРА якорей, а не одна строка.
 *
 * `start` (`?quote=`) метит, где цитата начинается, и он же ключ адреса:
 * кратчайший префикс, уникальный на полосе (quoteKey.ts). `end` (`&to=`) метит
 * где кончается, и без него подсветка равна самому ключу — то есть двум-трём
 * словам вместо процитированного предложения.
 *
 * `end` необязателен, и это не задел «на будущее»: без него приходят все
 * ссылки, розданные до этой работы, и внешние адреса вырезок предметного
 * указателя (ConceptFragmentBlock), у которых якоря конца нет вовсе —
 * `head_quote` хранит только голову.
 */
export interface QuoteSpan {
  start: string;
  end?: string;
  /** Номер последней полосы, если он известен из сохранённого диапазона. */
  endPage?: number;
  cutHash?: string;
}

/**
 * Позиции вхождений `q` в `text`, у которых знаки идут подряд и в исходном
 * плоском тексте — не только в `text`.
 *
 * Нужно только суженному по полосе поиску: `text` там — склейка кусков одной
 * полосы (голова в шве плюс, может быть, хвост дальше в документе), и между
 * кусками в исходном тексте лежит чужой материал — например, сноски
 * ПРЕДЫДУЩЕЙ полосы в потоке чтения (ReadingChunk.tsx рисует блок сносок
 * полосы между её текстом и следующей полосой). Совпадение, целиком лежащее
 * в одном куске, само по себе идёт подряд (indices[j+1] === indices[j] + 1
 * выполняется тождественно) и здесь ничего не теряет; отвергается только то,
 * что перепрыгнуло разрыв, — такую строку читатель никогда не видел единым
 * куском, и подсветка «совпадения» была бы честной подсказкой не туда, хуже
 * честного промаха. Без номера полосы (общий поиск по всему документу)
 * `indices` — тождественная последовательность 0..n-1, проверка проходит
 * всегда и поведение не меняется.
 */
function contiguousOccurrences(text: string, indices: number[], q: string): number[] {
  const hits: number[] = [];
  let from = 0;
  for (;;) {
    const at = text.indexOf(q, from);
    if (at < 0) break;
    let ok = true;
    for (let j = at; j < at + q.length - 1; j++) {
      if (indices[j + 1] !== indices[j] + 1) {
        ok = false;
        break;
      }
    }
    if (ok) hits.push(at);
    from = at + 1;
  }
  return hits;
}

/**
 * Оборачивает в <mark class="quote-hit"> ПРОЛЁТ от якоря начала до якоря
 * конца — или один якорь начала, если конца в адресе нет.
 *
 * По куску на каждый задетый текстовый узел: Range.surroundContents на
 * пересечении границ элементов бросает исключение, а цитата через курсив
 * такое пересечение и есть. Узлы обходятся с конца — оборачивание разрезает
 * узел, и ссылки на предыдущие от этого не портятся.
 *
 * Начало ищется в тексте, суженном полосой из адреса (ниже), а конец — вперёд
 * от начала по ПОЛНОМУ плоскому тексту, и сужение на него не переносится
 * намеренно: цитата через стык кончается на следующей полосе, а в главе
 * полосы склеены в один поток и читатель выделял их подряд. Границы пролёта
 * поэтому считаются в плоских координатах, где соседние знаки соседние по
 * построению, — проверять непрерывность внутри пролёта нечего.
 *
 * Конец, названный адресом, но не найденный, — это 'partial': начало
 * подсвечивается, и вызывающая сторона обязана сказать об этом вслух.
 * Молчание здесь неотличимо для читателя от кривой ссылки, а причина как
 * правило одна — полосу правили после того, как на неё сослались.
 *
 * Исход 'partial' перебивает 'multiple': сказать можно что-то одно, а
 * подсветка короче цитаты заметнее выбора вхождения.
 *
 * `pageNumber` — необязательное сужение области поиска до одной полосы:
 * head цитаты в вырезке предметного указателя мог повториться на другой
 * полосе того же тома, и без сужения такое совпадение честно вернуло бы
 * 'multiple', хотя адрес, с которого пришла ссылка, известен заранее.
 *
 * Ветка `pageNumber === undefined` (полнотекстовый поиск без сужения) в
 * production-коде недостижима: единственный вызывающий, useQuoteHighlight,
 * сам отсекает этот случай раньше — он не зовёт markQuote вовсе, если
 * номер полосы не определён. Параметр остался необязательным ради тестов
 * markQuote самого по себе (quoteMatch.test.ts), которым удобно проверять
 * склейку текста без обвязки страниц; убирать `?` означало бы переписывать
 * их все ради параметра, который они сознательно не используют.
 */
export function markQuote(root: HTMLElement, span: QuoteSpan, pageNumber?: number): QuoteMatch {
  const flat = flattenText(root);
  const found = findSpan(flat, span, pageNumber);
  if (!found) return 'miss';

  wrapRange(flat, found.from, found.to, 'quote-hit');

  if (found.endMissing) return 'partial';
  return found.more ? 'multiple' : 'hit';
}

function uniquePageKey(flat: FlatText, page: number, key: string): number | undefined {
  const indices: number[] = [];
  for (let i = 0; i < flat.pages.length; i++) {
    if (flat.pages[i] === page) indices.push(i);
  }
  const occurrences = contiguousOccurrences(
    indices.map((i) => flat.text[i]).join(''),
    indices,
    key,
  );
  return occurrences.length === 1 ? indices[occurrences[0]] : undefined;
}

function verifiedQuoteRange(
  root: HTMLElement,
  span: QuoteSpan,
  firstPage: number,
  lastPage: number,
) {
  const flat = flattenText(root, true);
  const start = normalizeQuote(span.start);
  const end = normalizeQuote(span.end ?? '');
  const from = uniquePageKey(flat, firstPage, start);
  const tail = uniquePageKey(flat, lastPage, end);
  if (from === undefined || tail === undefined || tail < from) return null;
  const to = tail + end.length;
  if (to < from + start.length) return null;

  const fragments: string[] = [];
  let page = firstPage;
  let startAt = from;
  for (let i = from; i < to; i++) {
    const n = flat.pages[i];
    if (n === page) continue;
    // Пробел между двумя швами длинного абзаца наследует номер
    // первой полосы абзаца. Границу определяет следующий знак текста.
    if (flat.text[i] === ' ') continue;
    if (n !== page + 1) return null;
    const text = normalizeQuote(flat.text.slice(startAt, i));
    if (!text) return null;
    const seam = flat.nodes[i].parentElement?.closest<HTMLElement>('.page-seam');
    const printedHyphen = seam?.dataset.sourceTailHyphen === String(page) ? '-' : '';
    fragments.push(`${page}\n${text}${printedHyphen}\n`);
    page = n;
    startAt = i;
  }
  if (page !== lastPage) return null;
  fragments.push(`${page}\n${normalizeQuote(flat.text.slice(startAt, to))}\n`);
  return { flat, from, to, payload: fragments.join('') };
}

async function quoteDigest(text: string): Promise<string> {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

async function confirmQuoteRange(
  root: HTMLElement,
  span: QuoteSpan,
  firstPage: number,
  signal: AbortSignal,
  digest: typeof quoteDigest,
) {
  const { cutHash, endPage } = span;
  if (
    !cutHash ||
    !/^[a-f0-9]{64}$/.test(cutHash) ||
    !normalizeQuote(span.start) ||
    !normalizeQuote(span.end ?? '') ||
    endPage === undefined ||
    !Number.isSafeInteger(endPage) ||
    endPage < firstPage
  ) {
    return null;
  }

  const candidate = verifiedQuoteRange(root, span, firstPage, endPage);
  if (!candidate) return null;
  let confirmed: boolean;
  try {
    confirmed = (await digest(candidate.payload)) === cutHash;
  } catch {
    return null;
  }
  if (!confirmed || signal.aborted) return null;

  // Маркеры заметок и швы могут обновить DOM, пока вычисляется хеш.
  const current = verifiedQuoteRange(root, span, firstPage, endPage);
  if (current?.payload !== candidate.payload) return null;
  return current;
}

export async function markVerifiedQuote(
  root: HTMLElement,
  span: QuoteSpan,
  firstPage: number,
  signal: AbortSignal,
  digest = quoteDigest,
): Promise<QuoteMatch> {
  const match = await confirmQuoteRange(root, span, firstPage, signal, digest);
  if (!match || signal.aborted) return 'unverified';
  wrapRange(match.flat, match.from, match.to, 'quote-hit');
  return 'hit';
}

/** Границы для предпросмотра, где можно показать только однозначный отрывок. */
export async function quoteExcerptRange(
  root: HTMLElement,
  span: QuoteSpan,
  firstPage: number,
  signal: AbortSignal,
): Promise<Range | null> {
  let match: { flat: FlatText; from: number; to: number } | null;
  if (span.cutHash !== undefined) {
    match = await confirmQuoteRange(root, span, firstPage, signal, quoteDigest);
  } else {
    const flat = flattenText(root, true);
    const bounds = findSpan(flat, span, firstPage, undefined, {});
    match = bounds && !bounds.endMissing ? { flat, ...bounds } : null;
  }
  if (!match || signal.aborted) return null;
  const { flat, from, to } = match;
  const range = root.ownerDocument.createRange();
  range.setStart(flat.nodes[from], flat.offsets[from]);
  range.setEnd(flat.nodes[to - 1], flat.offsets[to - 1] + 1);
  return range;
}

/** Пролёт цитаты в плоских координатах: [from, to). */
interface FoundSpan {
  from: number;
  to: number;
  /** Начало нашлось больше одного раза. */
  more: boolean;
  /** Конец назван, но не найден. */
  endMissing: boolean;
}

/**
 * Ищет пролёт цитаты в уже построенном плоском тексте, DOM не трогает.
 * Правило поиска (сужение по полосе, непрерывность, конец — вперёд от
 * начала) одно на markQuote и markQuotes. `pageIndex` — необязательная
 * заготовка «полоса → индексы её знаков», чтобы пакет не обходил весь
 * текст заново на каждую заметку.
 */
function findSpan(
  flat: FlatText,
  span: QuoteSpan,
  pageNumber?: number,
  pageIndex?: Map<number, number[]>,
  exact?: { snapshot?: string },
): FoundSpan | null {
  const q = normalizeQuote(span.start);
  if (q === '') return null;

  // Без номера полосы ищем по всему плоскому тексту; с номером — строим
  // текст-подмножество только из знаков нужной полосы и карту indices для
  // обратного пересчёта позиции в исходные nodes/offsets. Уникальность ключа
  // по-прежнему считается по СКЛЕЕННОМУ тексту полосы — это безопасно и
  // консервативно: строка, встретившаяся в склейке один раз, не может
  // встретиться дважды порознь.
  let text: string;
  let indices: number[];
  if (pageNumber === undefined) {
    text = flat.text;
    indices = flat.text.split('').map((_, i) => i);
  } else {
    indices = pageIndex?.get(pageNumber) ?? [];
    if (!pageIndex) {
      for (let i = 0; i < flat.text.length; i++) if (flat.pages[i] === pageNumber) indices.push(i);
    }
    text = indices.map((i) => flat.text[i]).join('');
  }

  // Совпадение годится, только если его знаки идут подряд и в исходном
  // тексте, а не только в склейке text — иначе оно перепрыгивает чужой
  // материал между кусками одной полосы (см. contiguousOccurrences).
  const hits = contiguousOccurrences(text, indices, q);
  if (hits.length === 0) return null;
  const more = hits.length > 1;
  if (exact && more) return null;

  // Дальше — плоские координаты: вхождение начала непрерывно (проверено
  // выше), поэтому его знаки в плоском тексте лежат подряд от indices[first].
  const from = indices[hits[0]];
  let to = from + q.length;

  const end = normalizeQuote(span.end ?? '');
  let endMissing = false;
  const snapshot = exact?.snapshot ?? '';
  const full = Array.from(snapshot).length < 1000 ? normalizeQuote(snapshot) : '';
  if (end !== '') {
    // Ключи начала и конца короткой цитаты могут перекрываться.
    const ends: number[] = [];
    for (let at = flat.text.indexOf(end, from); at >= 0; at = flat.text.indexOf(end, at + 1)) {
      const last = at + end.length - 1;
      if (span.endPage !== undefined && flat.pages[at] !== span.endPage) {
        continue;
      }
      if (span.endPage !== undefined && flat.pages[last] !== span.endPage) continue;
      if (!exact) {
        ends.push(last + 1);
        break;
      }
      if (last < to - 1) continue;
      ends.push(last + 1);
      if (full && last + 1 === from + full.length && flat.text.startsWith(full, from)) {
        return { from, to: last + 1, more, endMissing };
      }
      if (!full && ends.length > 1) break;
    }
    // Полный снимок должен подтвердить границы, даже если конец найден один раз.
    if (exact && (full || ends.length !== 1)) return null;
    if (ends.length === 0) endMissing = true;
    else to = Math.max(to, ends[0]);
  } else if (snapshot) {
    // Старые записи могли сохраниться без ключа конца. Полный снимок
    // годится как граница, а обрезанный показывает только начало.
    if (!full || full.length < q.length || !flat.text.startsWith(full, from)) return null;
    to = from + full.length;
    if (span.endPage !== undefined && flat.pages[to - 1] !== span.endPage) return null;
  }
  return { from, to, more, endMissing };
}

/**
 * Оборачивает плоский пролёт [from, to) по куску на каждый задетый текстовый
 * узел. `noteIds` — необязательная метка заметок для data-note-ids.
 */
function wrapRange(
  flat: FlatText,
  from: number,
  to: number,
  className: string,
  noteIds?: number[],
): Map<Text, HTMLElement> {
  const pieces: { node: Text; lo: number; hi: number }[] = [];
  for (let i = from; i < to; i++) {
    const last = pieces[pieces.length - 1];
    if (last && last.node === flat.nodes[i]) last.hi = flat.offsets[i] + 1;
    else pieces.push({ node: flat.nodes[i], lo: flat.offsets[i], hi: flat.offsets[i] + 1 });
  }

  const marks = new Map<Text, HTMLElement>();
  for (let i = pieces.length - 1; i >= 0; i--) {
    const { node, lo, hi } = pieces[i];
    const range = document.createRange();
    range.setStart(node, lo);
    range.setEnd(node, hi);
    const mark = document.createElement('mark');
    mark.className = className;
    if (noteIds) mark.dataset.noteIds = noteIds.join(' ');
    range.surroundContents(mark);
    marks.set(node, mark);
  }
  return marks;
}

export interface MarkRequest {
  id: number;
  span: QuoteSpan;
  pageNumber: number;
  snapshot?: string;
}

export interface MarkedQuote {
  from: number;
  to: number;
  marks: HTMLElement[];
}

/** Один проход по тексту. У каждого участка свой набор пересекающих его цитат. */
export function markQuotes(
  root: HTMLElement,
  reqs: MarkRequest[],
  className: string,
  strict = true,
): Map<number, MarkedQuote> {
  const anchors = new Map<number, MarkedQuote>();
  if (reqs.length === 0) return anchors;

  const flat = flattenText(root);
  const pageIndex = new Map<number, number[]>();
  for (let i = 0; i < flat.pages.length; i++) {
    const p = flat.pages[i];
    if (p === null) continue;
    const list = pageIndex.get(p);
    if (list) list.push(i);
    else pageIndex.set(p, [i]);
  }

  const edges: { at: number; id: number; start: boolean }[] = [];
  for (const r of reqs) {
    const span = findSpan(flat, r.span, r.pageNumber, pageIndex, strict ? r : undefined);
    if (!span) continue;
    anchors.set(r.id, { from: span.from, to: span.to, marks: [] });
    edges.push({ at: span.from, id: r.id, start: true }, { at: span.to, id: r.id, start: false });
  }
  edges.sort((a, b) => b.at - a.at);
  const active = new Set<number>();
  let right = edges[0]?.at ?? 0;
  for (const { at, id, start } of edges) {
    if (active.size && at < right) {
      const ids = [...active].sort((a, b) => a - b);
      const marks = [...wrapRange(flat, at, right, className, ids).values()];
      for (const key of ids) anchors.get(key)?.marks.push(...marks);
    }
    if (start) active.delete(id);
    else active.add(id);
    right = at;
  }
  for (const quote of anchors.values()) quote.marks.reverse();
  return anchors;
}
