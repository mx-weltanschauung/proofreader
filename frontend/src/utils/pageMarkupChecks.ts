import type { RootContent } from 'mdast';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import remarkParse from 'remark-parse';
import { unified } from 'unified';

export interface MarkupFinding {
  kind: 'footnote' | 'emphasis' | 'table';
  line: number;
  start: number;
  end: number;
}

const parser = unified().use(remarkParse).use(remarkGfm).use(remarkMath);

function walk(nodes: RootContent[], visit: (node: RootContent) => boolean) {
  for (const node of nodes) {
    if (visit(node) && 'children' in node) walk(node.children, visit);
  }
}

function tableRowText(row: string): string {
  return row
    .trim()
    .replace(/\\./g, 'x')
    .replace(/(?<!`)(`+)(?!`).*?(?<!`)\1(?!`)/g, 'x');
}

function tableCells(row: string): string[] {
  return row
    .replace(/^\||\|$/g, '')
    .split('|')
    .map((cell) => cell.trim());
}

function looksLikeTableRule(line: string): boolean {
  return line.includes('|') && /^[:| \t\-–—]+$/.test(line.trim()) && /[-–—]/.test(line);
}

function checkTable(
  lines: string[],
  node: RootContent,
  report: (kind: MarkupFinding['kind'], start: number, end: number) => void,
  lineStarts: number[],
) {
  if (node.type !== 'table' && node.type !== 'paragraph') return;
  const position = node.position;
  if (!position || position.start.line === position.end.line) return;
  let header = position.start.line - 1;
  const last = position.end.line - 1;
  // Повреждённая таблица может остаться внутри абзаца с вводной строкой.
  // Для такого случая ищем явно написанную строку с начальной чертой.
  if (node.type === 'paragraph') {
    while (
      header < last &&
      !(lines[header].trimStart().startsWith('|') && looksLikeTableRule(lines[header + 1]))
    ) {
      header++;
    }
  }
  if (header >= last || !looksLikeTableRule(lines[header + 1])) return;

  const columns = tableCells(tableRowText(lines[header])).length;
  const separators = tableCells(lines[header + 1].trim());
  if (separators.length !== columns || separators.some((s) => !/^:?-+:?$/.test(s))) {
    report('table', lineStarts[header + 1], lineStarts[header + 1] + lines[header + 1].length);
    return;
  }

  for (let i = header + 2; i < position.end.line; i++) {
    // Gomarkdown понимает colspan через || и подвал через =. Недостающие
    // ячейки он заполняет, лишние обычные ячейки отбрасывает.
    const row = tableRowText(lines[i]);
    if (!row.includes('|')) break;
    if (/\|\||^[|=]+$/.test(row)) continue;
    if (tableCells(row).length > columns) {
      report('table', lineStarts[i], lineStarts[i] + lines[i].length);
    }
  }
}

export function checkPageMarkup(value: string): MarkupFinding[] {
  // textarea использует LF. Позиции относятся к его значению.
  const source = value.replace(/\r\n?/g, '\n');
  const lines = source.split('\n');
  const lineStarts = [0];
  for (const line of lines) lineStarts.push(lineStarts[lineStarts.length - 1] + line.length + 1);

  const findings: MarkupFinding[] = [];
  function report(kind: MarkupFinding['kind'], start: number, end: number) {
    let line = 1;
    while (lineStarts[line] <= start) line++;
    findings.push({ kind, line, start, end });
  }

  const tree = parser.parse(source);
  const definitions = new Set<string>();
  walk(tree.children, (node) => {
    if (node.type === 'footnoteDefinition') definitions.add(node.identifier);
    return true;
  });

  function checkNotes(raw: string, start: number) {
    for (const match of raw.matchAll(/\\[^\n]|\[\^([\p{L}\p{N}_.:+-]+)\]/gu)) {
      if (match[1] && !definitions.has(match[1].toLowerCase())) {
        report('footnote', start + match.index, start + match.index + match[0].length);
      }
    }
  }

  // Для поиска поломок достаточно верхнеуровневых таблиц. У вложенных
  // строк к разметке добавляются маркеры цитаты или отступы списка.
  for (const node of tree.children) checkTable(lines, node, report, lineStarts);
  walk(tree.children, (node) => {
    const start = node.position?.start.offset;
    const end = node.position?.end.offset;
    if (start === undefined || end === undefined) return true;
    const raw = source.slice(start, end);

    if (node.type === 'link' || node.type === 'linkReference') {
      // Сноска перед скобкой может разобраться как ссылка Markdown.
      if (raw.startsWith('[^')) checkNotes(raw.slice(0, raw.indexOf(']') + 1), start);
      return false;
    }
    if (node.type === 'html' && /^<table(?:[\s>])/i.test(raw)) {
      // Корпус поддерживает сноски в ячейках HTML-таблиц. Сохраняем
      // позиции, исключая теги, атрибуты, комментарии и примеры кода.
      const tags =
        /<(?:code|pre)\b[^>]*>[\s\S]*?<\/(?:code|pre)\s*>|<!--[\s\S]*?-->|<\/?[a-z](?:"[^"]*"|'[^']*'|[^"'>])*?>/gi;
      checkNotes(
        raw.replace(tags, (tag) => ' '.repeat(tag.length)),
        start,
      );
      return false;
    }
    if (node.type !== 'text') return true;

    // В текстовых узлах остаются маркеры, которые парсер не распознал.
    // Исходный срез сохраняет экранирование и точные позиции.
    checkNotes(raw, start);
    const markers = /\\[^\n]|(?<![*_])(\*{1,3}|_{1,3})(?![*_])/g;
    for (const match of raw.matchAll(markers)) {
      if (!match[1]) continue;
      const offset = start + match.index;
      const length = match[1].length;
      const before = source[offset - 1] ?? '';
      const after = source[offset + length] ?? '';
      const opens = (!before || /[\s\p{P}]/u.test(before)) && /[\p{L}\p{N}«„]/u.test(after);
      const closes =
        length > 1 && /[\p{L}\p{N}]/u.test(before) && (!after || /[\s\p{P}]/u.test(after));
      if (opens || closes) report('emphasis', offset, offset + length);
    }
    return false;
  });
  return findings.sort((a, b) => a.start - b.start);
}
