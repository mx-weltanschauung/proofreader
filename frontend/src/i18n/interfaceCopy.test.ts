import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const localizedComponents = import.meta.glob<string>(
  [
    '../App.tsx',
    '../components/FilterCombobox.tsx',
    '../components/{BlockPicker,CutPicker,DocumentAnnotationEditor,DocumentAnnotations,DocumentNotes,DocumentToc}.tsx',
    '../components/{AudioPanel,AudioQueueControl,AudioRow,RecordingManager,VolumeAudio}.tsx',
    '../components/{ChapterFacet,ChapterTocDrawer,CiteButton,ClosedBadge,ClosedPageNote,DownloadMenu,FeatureHint,Footer,Header,HomeHeaderActions,HomeToc,InterfaceLanguageSelector,JournalShelf,MarginNoteEditor,NoteButton,OrganizationShelf,PageJump,PlayerBar,PrintedPageLookup,ProgressTicks,RateMenu,ReadLaterShelf,ReadingSettings,ReadingStreamBar,ReadingSurface,ScopePicker,ScrollDock,SearchPanel,SearchTrigger,TranslationLinks,WorkVolumeFields}.tsx',
    '../components/{AskAiButton,AuthorBibliography,AuthorEvents,AuthorFilters,AuthorPublications,ConceptAddressPanel,ConceptArticleBlock,ConceptEntryExpand,ConceptFragmentBlock,ConceptFragmentStream}.tsx',
    '../components/AgendaEditor.tsx',
    '../pages/{OrganizationEdit,EventEdit}.tsx',
    '../components/{MarkdownEditor,TranslationScopeFields}.tsx',
    '../components/help/HelpNotificationBadge.tsx',
    '../pages/admin/{DownloadsStats,SettingsAdmin,StatsAdmin,TrafficChart,VisiblePagesStats}.tsx',
    '../components/{EditionHighlights,PersonPicker,ShelfGroupField}.tsx',
    '../pages/{ChapterForm,EditionForm,EditionHighlightsEdit}.tsx',
    '../components/{ChapterTree,OutlineTranslationLinks,VolumeDepthControl,VolumeManagePanel,VolumeMasthead,VolumeOutline,VolumeOutlineRow,VolumeScale,VolumeTranslationSummary}.tsx',
    '../components/{CompositionEditor,CompositionLinks,CompositionPublications,CompositionVersionEditor}.tsx',
    '../pages/{CompositionCreate,CompositionView}.tsx',
    '../components/{MarkdownDiff,ProofreadScan}.tsx',
    '../pages/ProofreadChapter.tsx',
    '../components/{ChapterBreadcrumb,ManualProofreadingLinks,NoteScans,PageConcepts,PagePager,QuoteNotice,ScanViewer}.tsx',
    '../pages/CrossReferences.tsx',
    '../components/ManualProofreadingEditor.tsx',
    '../pages/ManualProofreading.tsx',
    '../components/ReaderComments.tsx',
    '../components/{ChapterEvents,CreditLinks,MarginNotes,OtherEditions,PageMarkupHints,QuoteContextLink,TargetNotes}.tsx',
    '../pages/admin/{CacheAdmin,FeedbackList,ReadersList,UsersList}.tsx',
    '../components/MeetingQuestions.tsx',
    '../pages/admin/{AudioAdmin,ClosuresAdmin,CompositionsAdmin}.tsx',
    '../components/help/{HelpCasePanel,HelpCoordination,HelpPartCard,HelpReportForm}.tsx',
    '../components/help/{HelpContext,MeetingHelp}.tsx',
    '../pages/ElectronicEdition.tsx',
    '../components/{CopyMcpUrl,StaticArchiveSection}.tsx',
    '../pages/admin/{AdminInstructions,CorpusRelations}.tsx',
    '../pages/Help.tsx',
    '../components/help/{HelpLists,HelpNotificationBadge}.tsx',
    '../pages/{AuthorDetail,Catalog,ChapterView,CollectionForm,CollectionList,CollectionProgramForm,CollectionProgramReviewQueue,CollectionRead,CollectionView,CommentPages,ConceptView,Dashboard,DocumentForm,DocumentList,DocumentReviewQueue,DocumentView,Feedback,HelpBoard,HelpRequestForm,HelpRequestView,HelpReviewQueue,HelpSubscriptions,Join,Login,MyNotes,MyReadLater,MySuggestions,PageEditor,PageRangeView,PageSuggest,PageView,PrintedPageLink,Releases,Search,StaffSections,SuggestionQueue,TranslatedPage,TranslationAlignment,TranslationContents,TranslationSettings,TranslationView,WorkDetail,WorkEdit,WorkForm,WorkRead}.tsx',
  ],
  { query: '?raw', import: 'default', eager: true },
);

const copyAttributes = new Set([
  'alt',
  'aria-label',
  'aria-description',
  'label',
  'placeholder',
  'title',
]);

function isCopyAttribute(node: ts.Node): boolean {
  for (let parent = node.parent; parent; parent = parent.parent) {
    if (ts.isJsxAttribute(parent)) return copyAttributes.has(parent.name.getText());
    if (ts.isJsxElement(parent) || ts.isJsxSelfClosingElement(parent)) break;
  }
  return false;
}

describe('интерфейсные строки', () => {
  for (const [file, contents] of Object.entries(localizedComponents)) {
    it(`${file}: подписи берутся из словаря`, () => {
      const source = ts.createSourceFile(file, contents, ts.ScriptTarget.Latest, true);
      const unexpected: string[] = [];
      function visit(node: ts.Node) {
        const isJsxText = ts.isJsxText(node);
        const isJsxAttributeValue =
          (ts.isStringLiteralLike(node) || ts.isTemplateLiteralToken(node)) &&
          isCopyAttribute(node);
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
