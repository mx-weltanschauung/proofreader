import type { MDEditorProps } from '@uiw/react-md-editor';
import type { Root, RootContent } from 'hast';
import type { Root as MarkdownRoot } from 'mdast';
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';
import rehypeSanitize from 'rehype-sanitize';
import { markdownPreviewSanitizeSchema } from './markdownSanitizeSchema';
import { articleLinkDescription } from '../utils/documentPaths';
import type { DocumentKey } from '../services/api';
import { rehypeAllowlistStyles } from './rehypeAllowlistStyles';

type MarkdownPreviewOptions = NonNullable<MDEditorProps['previewOptions']>;

function rehypeRestoreFootnoteLinks() {
  const prefix = markdownPreviewSanitizeSchema.clobberPrefix ?? 'user-content-';

  function rewrite(node: Root | RootContent) {
    if (node.type === 'element' && node.tagName === 'a') {
      const { href, dataFootnoteRef, dataFootnoteBackref } = node.properties;
      if (
        (dataFootnoteRef != null || dataFootnoteBackref != null) &&
        typeof href === 'string' &&
        href.startsWith('#')
      ) {
        // Очистка добавляет префикс к id, а адрес ссылки остаётся прежним.
        node.properties.href = `#${prefix}${href.slice(1)}`;
      }
    }
    if (node.type === 'root' || node.type === 'element') node.children.forEach(rewrite);
  }

  return rewrite;
}

export const markdownPreviewOptions: MarkdownPreviewOptions = {
  remarkPlugins: [remarkMath],
  rehypePlugins: [rehypeKatex],
};

export const sanitizedMarkdownPreviewOptions: MarkdownPreviewOptions = {
  ...markdownPreviewOptions,
  rehypePlugins: [
    rehypeKatex,
    [rehypeSanitize, markdownPreviewSanitizeSchema],
    rehypeAllowlistStyles,
    rehypeRestoreFootnoteLinks,
  ],
};

type MarkdownNode = { type: string; children?: MarkdownNode[] };

function remarkRemoveHtml() {
  function removeHtml(node: MarkdownNode) {
    if (node.children) {
      node.children = node.children.filter((child) => child.type !== 'html');
      node.children.forEach(removeHtml);
    }
  }
  return removeHtml;
}

export const markdownOnlyPreviewOptions: MarkdownPreviewOptions = {
  ...sanitizedMarkdownPreviewOptions,
  remarkPlugins: [remarkRemoveHtml, remarkMath],
};

function remarkDocumentCutSlots() {
  return (tree: MarkdownRoot) => {
    tree.children = tree.children.map((node) =>
      node.type === 'html' && /^<cut[ \t]+id="\d+"[ \t]*\/?>$/.test(node.value.trim())
        ? { type: 'paragraph', children: [{ type: 'text', value: 'Вклейка из книги' }] }
        : node,
    );
  };
}

export function documentMarkdownPreviewOptions(
  current: DocumentKey | undefined,
  descriptionId: string,
  description: string,
): MarkdownPreviewOptions {
  function rehypeArticleLinks() {
    function visit(node: Root | RootContent) {
      if (node.type === 'element') {
        const { href, dataFootnoteRef, dataFootnoteBackref, dataFootnotes } = node.properties;
        if (['button', 'nav'].includes(node.tagName) || dataFootnotes != null) return;
        if (
          node.tagName === 'a' &&
          typeof href === 'string' &&
          dataFootnoteRef == null &&
          dataFootnoteBackref == null &&
          articleLinkDescription(href, current)
        ) {
          const classes = node.properties.className;
          node.properties.className = [
            ...(Array.isArray(classes) ? classes : []),
            'article-reference',
          ];
          node.properties.ariaDescribedBy = descriptionId;
          node.properties.dataDocumentLinkTooltip = description;
        }
      }
      if (node.type === 'root' || node.type === 'element') node.children.forEach(visit);
    }
    return visit;
  }
  return {
    ...sanitizedMarkdownPreviewOptions,
    remarkPlugins: [remarkMath, remarkDocumentCutSlots],
    rehypePlugins: [...(sanitizedMarkdownPreviewOptions.rehypePlugins ?? []), rehypeArticleLinks],
  };
}
