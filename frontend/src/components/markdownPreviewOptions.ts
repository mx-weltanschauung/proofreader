import type { MDEditorProps } from '@uiw/react-md-editor';
import type { Root, RootContent } from 'hast';
import type { Root as MarkdownRoot } from 'mdast';
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';
import rehypeSanitize from 'rehype-sanitize';
import { markdownPreviewSanitizeSchema } from './markdownSanitizeSchema';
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

function remarkDocumentCutSlots() {
  return (tree: MarkdownRoot) => {
    tree.children = tree.children.map((node) =>
      node.type === 'html' && /^<cut[ \t]+id="\d+"[ \t]*\/?>$/.test(node.value.trim())
        ? { type: 'paragraph', children: [{ type: 'text', value: 'Вклейка из книги' }] }
        : node,
    );
  };
}

export const documentMarkdownPreviewOptions: MarkdownPreviewOptions = {
  ...sanitizedMarkdownPreviewOptions,
  remarkPlugins: [remarkMath, remarkDocumentCutSlots],
};
