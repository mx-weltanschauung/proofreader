import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const localizedComponents = import.meta.glob<string>(
  [
    '../App.tsx',
    '../components/{ChapterFacet,ChapterTocDrawer,CiteButton,ClosedBadge,ClosedPageNote,DownloadMenu,FeatureHint,Footer,Header,HomeHeaderActions,HomeToc,InterfaceLanguageSelector,JournalShelf,MarginNoteEditor,NoteButton,OrganizationShelf,PageJump,PlayerBar,PrintedPageLookup,ProgressTicks,RateMenu,ReadLaterShelf,ReadingSettings,ReadingStreamBar,ReadingSurface,ScopePicker,ScrollDock,SearchPanel,SearchTrigger,TranslationLinks}.tsx',
    '../components/help/HelpNotificationBadge.tsx',
    '../pages/{Catalog,ChapterView,Dashboard,Feedback,Join,Login,MyNotes,MyReadLater,Releases,Search,StaffSections,WorkRead}.tsx',
  ],
  { query: '?raw', import: 'default', eager: true },
);

describe('интерфейсные строки', () => {
  for (const [file, contents] of Object.entries(localizedComponents)) {
    it(`${file}: подписи берутся из словаря`, () => {
      const source = ts.createSourceFile(file, contents, ts.ScriptTarget.Latest, true);
      const unexpected: string[] = [];
      function visit(node: ts.Node) {
        const isJsxText = ts.isJsxText(node);
        const isJsxAttributeValue = ts.isStringLiteral(node) && ts.isJsxAttribute(node.parent);
        if (
          file.endsWith('/PrintedPageLookup.tsx') &&
          isJsxAttributeValue &&
          node.text === 'Сочинения, 5-е изд., т. 4, с. 358'
        )
          return;
        if ((isJsxText || isJsxAttributeValue) && /\p{Script=Cyrillic}/u.test(node.text)) {
          const line = source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;
          unexpected.push(`${line}: ${node.text.trim()}`);
        }
        ts.forEachChild(node, visit);
      }
      visit(source);
      expect(unexpected).toEqual([]);
    });
  }
});
