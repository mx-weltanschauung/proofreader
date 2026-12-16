export type SearchScope = { edition?: number; work?: number };

export type Hit = {
  work: number;
  internal: number;
  path: string;
  excerpt: string;
  title: string;
  folio?: string;
};

type WorkRange = {
  id: number;
  scope: number;
  edition: number;
  title: string;
  first: number;
  last: number;
};

type Manifest = {
  version: number;
  rows: number;
  shards: string[];
  works: WorkRange[];
  editions: { id: number; title: string }[];
};

export type TextQuery = { words: string[]; phrase: boolean; short: boolean };

type Word = { value: string; start: number; end: number };

const BLOCK_SIZE = 64;
const PAGE_SIZE = 20;
const MAX_CACHED_PARTS = 12;

export function textWords(text: string): Word[] {
  return Array.from(text.matchAll(/[\p{L}\p{N}][\p{L}\p{N}\p{M}]*/gu), ({ 0: raw, index }) => ({
    value: Array.from(raw.normalize('NFC'), (char) => Array.from(char.toLowerCase())[0])
      .join('')
      .replace(/ё/g, 'е'),
    start: index,
    end: index + raw.length,
  }));
}

export function parseTextQuery(raw: string): TextQuery {
  const q = raw.trim();
  const words = textWords(q).map(({ value }) => value);
  return {
    words,
    phrase: /^(?:"[\s\S]+"|«[\s\S]+»)$/u.test(q),
    short: Array.from(words.join('')).length < 2,
  };
}

export function wordPart(word: string): string {
  let hash = 2166136261;
  for (const byte of new TextEncoder().encode(word)) hash = Math.imul(hash ^ byte, 16777619);
  return (hash & 4095).toString(16).padStart(3, '0');
}

export function searchURL(url: URL, page: number): URL {
  const target = new URL(url.href);
  if (page > 1) target.searchParams.set('page', String(page));
  else target.searchParams.delete('page');
  return target;
}

// Читаем список по одной полосе. Это особенно важно для коротких частых
// слов внутри фразы: в памяти остаются позиции только в текущих полосах.
function* readPosting(encoded: string, rows: number, phrase: boolean) {
  const bytes = atob(encoded);
  let i = 0;
  let row = 0;

  function readNumber(): number {
    let value = 0;
    for (let shift = 0; i < bytes.length && shift <= 28; shift += 7) {
      const byte = bytes.charCodeAt(i++);
      value += (byte & 127) * 2 ** shift;
      if (byte < 128) return value;
    }
    throw new Error('Неверная запись индекса');
  }

  while (i < bytes.length) {
    const delta = readNumber();
    row += delta;
    const count = readNumber();
    if (delta <= 0 || row > rows || count <= 0 || count > bytes.length - i) {
      throw new Error('Неверная запись индекса');
    }
    const positions = [];
    let position = 0;
    for (let n = 0; n < count; n++) {
      position += readNumber();
      if (phrase) positions.push(position);
    }
    yield { row, positions };
  }
}

function intersect(
  postings: string[],
  query: TextQuery,
  wordIndexes: Map<string, number>,
  manifest: Manifest,
  scope: SearchScope,
): number[] {
  const ranges = manifest.works.filter(
    (w) =>
      (!scope.edition || w.edition === scope.edition) &&
      (!scope.work || w.scope === scope.work || w.id === scope.work),
  );
  if (!ranges.length || postings.includes('')) return [];

  const sources = postings.map((data) => readPosting(data, manifest.rows, query.phrase));
  const result = [];
  let states = sources.map((source) => source.next().value || undefined);
  const order = query.words.map((word) => wordIndexes.get(word)!);
  let rangeIndex = 0;

  while (states.every((item) => item !== undefined)) {
    const candidate = Math.max(ranges[rangeIndex].first, ...states.map((item) => item!.row));
    while (ranges[rangeIndex] && ranges[rangeIndex].last < candidate) rangeIndex++;
    if (!ranges[rangeIndex]) break;
    const target = Math.max(candidate, ranges[rangeIndex].first);
    states = states.map((initial, index) => {
      let item: typeof initial | undefined = initial;
      while (item && item.row < target) item = sources[index].next().value || undefined;
      return item;
    });
    if (!states.every((item) => item?.row === target)) continue;
    if (
      !query.phrase ||
      states[order[0]]!.positions.some((first) =>
        order.every((index, offset) => states[index]!.positions.includes(first + offset)),
      )
    ) {
      result.push(target);
    }
    states[0] = sources[0].next().value || undefined;
  }
  return result;
}

export function createTextSearch(load: (name: string) => Promise<unknown>) {
  async function catalog(): Promise<Manifest> {
    const index = (await load('manifest')) as Manifest;
    if (
      index?.version !== 1 ||
      !Array.isArray(index.shards) ||
      !Array.isArray(index.works) ||
      !Array.isArray(index.editions)
    ) {
      throw new Error('Неизвестный формат индекса');
    }
    return index;
  }

  async function find(query: TextQuery, scope: SearchScope, signal?: AbortSignal) {
    signal?.throwIfAborted();
    if (query.short) return [];
    const manifest = await catalog();
    signal?.throwIfAborted();
    const words = Array.from(new Set(query.words));
    const shards = new Set(manifest.shards);
    const postings = await Promise.all(
      words.map(async (word) => {
        const part = wordPart(word);
        if (!shards.has(part)) return '';
        const data = (await load('w-' + part)) as Record<string, string>;
        return Object.prototype.hasOwnProperty.call(data, word) ? data[word] : '';
      }),
    );
    signal?.throwIfAborted();
    return intersect(postings, query, new Map(words.map((word, i) => [word, i])), manifest, scope);
  }

  async function readHits(rows: number[], signal?: AbortSignal): Promise<Hit[]> {
    const pending = new Map<number, Promise<unknown>>();
    const hits = await Promise.all(
      rows.map(async (row) => {
        const block = Math.floor((row - 1) / BLOCK_SIZE);
        if (!pending.has(block)) pending.set(block, load('d-' + block));
        const data = (await pending.get(block)) as Hit[];
        const hit = data?.[(row - 1) % BLOCK_SIZE];
        if (!hit || typeof hit.excerpt !== 'string' || typeof hit.path !== 'string') {
          throw new Error('Нет отрывка в индексе');
        }
        return hit;
      }),
    );
    signal?.throwIfAborted();
    return hits;
  }

  return {
    catalog,
    async searchText(q: string, scope: SearchScope): Promise<Hit[]> {
      return readHits(await find(parseTextQuery(q), scope));
    },
    async searchPage(q: string, scope: SearchScope, page: number, signal?: AbortSignal) {
      const rows = await find(parseTextQuery(q), scope, signal);
      const pages = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
      const current = Math.min(Math.max(1, page), pages);
      const hits = await readHits(
        rows.slice((current - 1) * PAGE_SIZE, current * PAGE_SIZE),
        signal,
      );
      return { hits, total: rows.length, current, pages };
    },
  };
}

export function createSearchLoader(archive: URL, root: Document) {
  const loaded = new Map<string, unknown>();
  const pending = new Map<string, Promise<unknown>>();
  const payloads = new Map<string, unknown>();

  return {
    register(name: string, data: unknown) {
      if (pending.has(name)) payloads.set(name, data);
    },
    load(name: string): Promise<unknown> {
      if (loaded.has(name)) {
        const data = loaded.get(name);
        loaded.delete(name);
        loaded.set(name, data);
        return Promise.resolve(data);
      }
      const inFlight = pending.get(name);
      if (inFlight) return inFlight;
      const script = root.createElement('script');
      script.src = new URL('assets/fulltext/' + name + '.js', archive).href;
      const request = new Promise((resolve, reject) => {
        script.onload = () => {
          if (!payloads.has(name)) {
            reject(new Error('Часть индекса не прочитана'));
            return;
          }
          const data = payloads.get(name);
          loaded.set(name, data);
          if (loaded.size > MAX_CACHED_PARTS) loaded.delete(loaded.keys().next().value!);
          resolve(data);
        };
        script.onerror = () => reject(new Error('Часть индекса не загрузилась'));
      }).finally(() => {
        pending.delete(name);
        payloads.delete(name);
        script.remove();
      });
      pending.set(name, request);
      root.head.append(script);
      return request;
    },
  };
}
