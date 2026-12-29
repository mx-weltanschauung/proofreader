import { lazy, Suspense } from 'react';
import { useTranslation } from 'react-i18next';
import { TranslationScope } from './i18n/TranslationScope';
import { routeNamespaces } from './i18n/routeNamespaces';
import { BrowserRouter, Routes, Route, Navigate, Outlet, useLocation } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Toaster } from 'react-hot-toast';
import { Dashboard } from './pages/Dashboard';
import { RequireRole } from './components/ProtectedRoute';
import { isSharedDocumentPath } from './utils/sharedDocumentPath';
import { Layout } from './components/Layout';
import { PageViewBeacon } from './components/PageViewBeacon';
import { ReadingPreferencesProvider } from './contexts/ReadingPreferencesContext';
import { useAuth } from './hooks/useAuth';
import { useToasterColors } from './hooks/useToasterColors';
import { useHelpRequestsEnabled } from './services/helpAvailability';

// Главная грузится вместе с приложением: с неё читальня начинается, и
// отдельным куском она стоила бы лишнего похода на сервер ровно там, где
// страница должна появиться быстрее всего.
//
// Всё остальное — по требованию. В одном куске лежали редактор разметки
// (@uiw/react-md-editor), KaTeX, react-markdown и dnd-kit; главная не
// показывает ни одного из них, а платила за все: 618 КБ в gzip и 0.8 секунды
// до первого запроса к API.
const Login = lazy(() => import('./pages/Login').then((m) => ({ default: m.Login })));
const Join = lazy(() => import('./pages/Join').then((m) => ({ default: m.Join })));
const WorkForm = lazy(() => import('./pages/WorkForm').then((m) => ({ default: m.WorkForm })));
const WorkEdit = lazy(() => import('./pages/WorkEdit').then((m) => ({ default: m.WorkEdit })));
const TranslationView = lazy(() =>
  import('./pages/TranslationView').then((m) => ({ default: m.TranslationView })),
);
const WorkDetail = lazy(() =>
  import('./pages/WorkDetail').then((m) => ({ default: m.WorkDetail })),
);
const PageEditor = lazy(() =>
  import('./pages/PageEditor').then((m) => ({ default: m.PageEditor })),
);
const PrintedPageLink = lazy(() => import('./pages/PrintedPageLink'));
const PageView = lazy(() => import('./pages/PageView').then((m) => ({ default: m.PageView })));
const PageSuggest = lazy(() =>
  import('./pages/PageSuggest').then((m) => ({ default: m.PageSuggest })),
);
const MyComments = lazy(() =>
  import('./pages/CommentPages').then((m) => ({ default: m.MyComments })),
);
const CommentReviewQueue = lazy(() =>
  import('./pages/CommentPages').then((m) => ({ default: m.CommentReviewQueue })),
);
const MyReadLater = lazy(() =>
  import('./pages/MyReadLater').then((m) => ({ default: m.MyReadLater })),
);
const MyNotes = lazy(() => import('./pages/MyNotes').then((m) => ({ default: m.MyNotes })));
const HelpReviewQueue = lazy(() => import('./pages/HelpReviewQueue'));
const HelpBoard = lazy(() => import('./pages/HelpBoard').then((m) => ({ default: m.HelpBoard })));
const HelpRequestForm = lazy(() =>
  import('./pages/HelpRequestForm').then((m) => ({ default: m.HelpRequestForm })),
);
const HelpRequestView = lazy(() =>
  import('./pages/HelpRequestView').then((m) => ({ default: m.HelpRequestView })),
);
const HelpSuggestionView = lazy(() =>
  import('./pages/HelpRequestView').then((m) => ({ default: m.HelpSuggestionView })),
);
const HelpSubscriptions = lazy(() =>
  import('./pages/HelpSubscriptions').then((m) => ({ default: m.HelpSubscriptions })),
);
const MySuggestions = lazy(() =>
  import('./pages/MySuggestions').then((m) => ({ default: m.MySuggestions })),
);
const SuggestionQueue = lazy(() =>
  import('./pages/SuggestionQueue').then((m) => ({ default: m.SuggestionQueue })),
);
const ChapterForm = lazy(() =>
  import('./pages/ChapterForm').then((m) => ({ default: m.ChapterForm })),
);
const ManualProofreading = lazy(() => import('./pages/ManualProofreading'));
const ProofreadChapter = lazy(() => import('./pages/ProofreadChapter'));
const CompositionCreate = lazy(() =>
  import('./pages/CompositionCreate').then((m) => ({ default: m.CompositionCreate })),
);
const ElectronicEdition = lazy(() =>
  import('./pages/ElectronicEdition').then((m) => ({ default: m.ElectronicEdition })),
);
const ParallelReading = lazy(() =>
  import('./pages/ParallelReading').then((m) => ({ default: m.ParallelReading })),
);
const CompositionView = lazy(() =>
  import('./pages/CompositionView').then((m) => ({ default: m.CompositionView })),
);
const ChapterView = lazy(() =>
  import('./pages/ChapterView').then((m) => ({ default: m.ChapterView })),
);
const WorkRead = lazy(() => import('./pages/WorkRead').then((m) => ({ default: m.WorkRead })));
const DocumentList = lazy(() =>
  import('./pages/DocumentList').then((m) => ({ default: m.DocumentList })),
);
const DocumentForm = lazy(() =>
  import('./pages/DocumentForm').then((m) => ({ default: m.DocumentForm })),
);
const DocumentView = lazy(() =>
  import('./pages/DocumentView').then((m) => ({ default: m.DocumentView })),
);
const SharedDocument = lazy(() =>
  import('./pages/SharedDocument').then((m) => ({ default: m.SharedDocument })),
);
const DocumentReviewQueue = lazy(() =>
  import('./pages/DocumentReviewQueue').then((m) => ({ default: m.DocumentReviewQueue })),
);
const CollectionProgramReviewQueue = lazy(() =>
  import('./pages/CollectionProgramReviewQueue').then((m) => ({
    default: m.CollectionProgramReviewQueue,
  })),
);
const EditionForm = lazy(() =>
  import('./pages/EditionForm').then((m) => ({ default: m.EditionForm })),
);
const EditionHighlightsEdit = lazy(() =>
  import('./pages/EditionHighlightsEdit').then((m) => ({ default: m.EditionHighlightsEdit })),
);
const EditionDetail = lazy(() =>
  import('./pages/EditionDetail').then((m) => ({ default: m.EditionDetail })),
);
const CrossReferences = lazy(() =>
  import('./pages/CrossReferences').then((m) => ({ default: m.CrossReferences })),
);
const AuthorDetail = lazy(() =>
  import('./pages/AuthorDetail').then((m) => ({ default: m.AuthorDetail })),
);
const JournalDetail = lazy(() =>
  import('./pages/JournalDetail').then((m) => ({ default: m.JournalDetail })),
);
const OrganizationDetail = lazy(() =>
  import('./pages/OrganizationDetail').then((m) => ({ default: m.OrganizationDetail })),
);
const EventEdit = lazy(() => import('./pages/EventEdit').then((m) => ({ default: m.EventEdit })));
const OrganizationEdit = lazy(() =>
  import('./pages/OrganizationEdit').then((m) => ({ default: m.OrganizationEdit })),
);
const EventDetail = lazy(() =>
  import('./pages/EventDetail').then((m) => ({ default: m.EventDetail })),
);
const StandaloneEditions = lazy(() => import('./pages/StandaloneEditions'));
const Catalog = lazy(() => import('./pages/Catalog').then((m) => ({ default: m.Catalog })));
const Search = lazy(() => import('./pages/Search').then((m) => ({ default: m.Search })));
const ConceptList = lazy(() =>
  import('./pages/ConceptList').then((m) => ({ default: m.ConceptList })),
);
const ConceptView = lazy(() =>
  import('./pages/ConceptView').then((m) => ({ default: m.ConceptView })),
);
const CollectionList = lazy(() =>
  import('./pages/CollectionList').then((m) => ({ default: m.CollectionList })),
);
const CollectionForm = lazy(() =>
  import('./pages/CollectionForm').then((m) => ({ default: m.CollectionForm })),
);
const CollectionView = lazy(() =>
  import('./pages/CollectionView').then((m) => ({ default: m.CollectionView })),
);
const CollectionRead = lazy(() =>
  import('./pages/CollectionRead').then((m) => ({ default: m.CollectionRead })),
);
const Help = lazy(() => import('./pages/Help').then((m) => ({ default: m.Help })));
const Legal = lazy(() => import('./pages/Legal').then((m) => ({ default: m.Legal })));
const Releases = lazy(() => import('./pages/Releases').then((m) => ({ default: m.Releases })));
const Feedback = lazy(() => import('./pages/Feedback').then((m) => ({ default: m.Feedback })));
const UsersList = lazy(() =>
  import('./pages/admin/UsersList').then((m) => ({ default: m.UsersList })),
);
const FeedbackList = lazy(() =>
  import('./pages/admin/FeedbackList').then((m) => ({ default: m.FeedbackList })),
);
const ReadersList = lazy(() =>
  import('./pages/admin/ReadersList').then((m) => ({ default: m.ReadersList })),
);
const StatsAdmin = lazy(() =>
  import('./pages/admin/StatsAdmin').then((m) => ({ default: m.StatsAdmin })),
);
const CacheAdmin = lazy(() =>
  import('./pages/admin/CacheAdmin').then((m) => ({ default: m.CacheAdmin })),
);
const SettingsAdmin = lazy(() =>
  import('./pages/admin/SettingsAdmin').then((m) => ({ default: m.SettingsAdmin })),
);
const CompositionsAdmin = lazy(() =>
  import('./pages/admin/CompositionsAdmin').then((m) => ({ default: m.CompositionsAdmin })),
);
const ClosuresAdmin = lazy(() =>
  import('./pages/admin/ClosuresAdmin').then((m) => ({ default: m.ClosuresAdmin })),
);
const ReleasesAdmin = lazy(() =>
  import('./pages/admin/ReleasesAdmin').then((m) => ({ default: m.ReleasesAdmin })),
);
const AdminInstructions = lazy(() =>
  import('./pages/admin/AdminInstructions').then((m) => ({ default: m.AdminInstructions })),
);
const CorpusRelations = lazy(() =>
  import('./pages/admin/CorpusRelations').then((m) => ({ default: m.CorpusRelations })),
);
const StaffSections = lazy(() =>
  import('./pages/StaffSections').then((m) => ({ default: m.StaffSections })),
);
const AudioAdmin = lazy(() =>
  import('./pages/admin/AudioAdmin').then((m) => ({ default: m.AudioAdmin })),
);

const queryClient = new QueryClient();

function ThemedToaster() {
  const colors = useToasterColors();

  return (
    <Toaster
      position="top-center"
      toastOptions={{
        duration: 3000,
        style: {
          background: colors.cardBg,
          color: colors.textPrimary,
          border: `1px solid ${colors.cardBorder}`,
          boxShadow: `0 4px 12px ${colors.shadow}`,
        },
        success: {
          duration: 3000,
          iconTheme: {
            primary: colors.success,
            secondary: colors.cardBg,
          },
        },
        error: {
          duration: 4000,
          iconTheme: {
            primary: colors.error,
            secondary: colors.cardBg,
          },
        },
      }}
    />
  );
}

/**
 * Заглушка на время, пока едет кусок страницы. Показывается только при
 * переходе на страницу, чей код ещё не загружен, — то есть один раз на
 * страницу за сеанс, и обычно на доли секунды.
 */
function RouteFallback() {
  const { t } = useTranslation();
  return <div className="loading-state">{t('loading.route')}</div>;
}

function HelpRequestRoutes() {
  const { t } = useTranslation();
  const enabled = useHelpRequestsEnabled();
  if (enabled === undefined) return <RouteFallback />;
  if (enabled === null) {
    return (
      <p className="error-state" role="alert">
        {t('help.availabilityFailed')}
      </p>
    );
  }
  return enabled ? (
    <TranslationScope namespace={routeNamespaces['/help-requests']}>
      <Outlet />
    </TranslationScope>
  ) : (
    <Navigate to="/" replace />
  );
}

function ReadingLayout({ children }: { children: React.ReactNode }) {
  const { pathname } = useLocation();
  if (isSharedDocumentPath(pathname)) {
    return (
      <main className="main-content shared-document-layout">
        <Suspense fallback={<RouteFallback />}>
          <TranslationScope namespace="articles">
            <SharedDocument />
          </TranslationScope>
        </Suspense>
      </main>
    );
  }
  return <Layout>{children}</Layout>;
}

function App() {
  const { t } = useTranslation();
  const { isLoading } = useAuth();

  // Состояние восстанавливается автоматически через onRehydrateStorage
  // Токен и user загружаются из localStorage при инициализации

  if (isLoading) {
    return (
      <ReadingPreferencesProvider>
        <div
          style={{
            display: 'flex',
            justifyContent: 'center',
            alignItems: 'center',
            height: '100vh',
            fontSize: '18px',
          }}
        >
          {t('loading.session')}
        </div>
      </ReadingPreferencesProvider>
    );
  }

  return (
    <ReadingPreferencesProvider>
      <ThemedToaster />
      <QueryClientProvider client={queryClient}>
        <BrowserRouter>
          <PageViewBeacon />
          <ReadingLayout>
            <Suspense fallback={<RouteFallback />}>
              <Routes>
                <Route
                  path="/login"
                  element={
                    <TranslationScope namespace={routeNamespaces['/login']}>
                      <Login />
                    </TranslationScope>
                  }
                />
                <Route
                  path="/join"
                  element={
                    <TranslationScope namespace={routeNamespaces['/join']}>
                      <Join />
                    </TranslationScope>
                  }
                />
                <Route path="/" element={<Dashboard />} />
                <Route
                  path="/vne-sobraniy"
                  element={
                    <TranslationScope namespace={routeNamespaces['/vne-sobraniy']}>
                      <StandaloneEditions />
                    </TranslationScope>
                  }
                />
                <Route
                  path="/help"
                  element={
                    <TranslationScope namespace={routeNamespaces['/help']}>
                      <Help />
                    </TranslationScope>
                  }
                />
                <Route path="/legal" element={<Legal />} />
                <Route path="/releases" element={<Releases />} />
                <Route element={<HelpRequestRoutes />}>
                  <Route path="/help-requests" element={<HelpBoard />} />
                  <Route path="/help-requests/new" element={<HelpRequestForm />} />
                  <Route path="/help-requests/subscriptions" element={<HelpSubscriptions />} />
                  <Route
                    path="/help-requests/review"
                    element={
                      <RequireRole roles={['administrator', 'editor']}>
                        <HelpReviewQueue />
                      </RequireRole>
                    }
                  />
                  <Route path="/help-requests/:id" element={<HelpRequestView />} />
                  <Route
                    path="/help-requests/:id/parts/:part/offers/:offer/suggestion"
                    element={<HelpSuggestionView />}
                  />
                </Route>
                <Route
                  path="/feedback"
                  element={
                    <TranslationScope namespace={routeNamespaces['/feedback']}>
                      <Feedback />
                    </TranslationScope>
                  }
                />
                <Route
                  path="/search"
                  element={
                    <TranslationScope namespace={routeNamespaces['/search']}>
                      <Search />
                    </TranslationScope>
                  }
                />
                <Route
                  path="/catalog"
                  element={
                    <TranslationScope namespace={routeNamespaces['/catalog']}>
                      <Catalog />
                    </TranslationScope>
                  }
                />
                <Route
                  path="/compositions/new"
                  element={
                    <RequireRole roles={['administrator', 'editor']}>
                      <TranslationScope namespace={routeNamespaces['/compositions/new']}>
                        <CompositionCreate />
                      </TranslationScope>
                    </RequireRole>
                  }
                />
                <Route
                  path="/compositions/:id/electronic/new"
                  element={
                    <RequireRole roles={['administrator', 'editor']}>
                      <TranslationScope
                        namespace={routeNamespaces['/compositions/:id/electronic/new']}
                      >
                        <ElectronicEdition />
                      </TranslationScope>
                    </RequireRole>
                  }
                />
                <Route
                  path="/electronic-drafts/:draftId"
                  element={
                    <RequireRole roles={['administrator', 'editor']}>
                      <TranslationScope namespace={routeNamespaces['/electronic-drafts/:draftId']}>
                        <ElectronicEdition />
                      </TranslationScope>
                    </RequireRole>
                  }
                />
                <Route
                  path="/compositions/:id"
                  element={
                    <TranslationScope namespace={routeNamespaces['/compositions/:id']}>
                      <CompositionView />
                    </TranslationScope>
                  }
                />
                <Route path="/compositions/:id/parallel" element={<ParallelReading />} />
                <Route
                  path="/works/new"
                  element={
                    <RequireRole roles={['administrator', 'editor']}>
                      <TranslationScope namespace={routeNamespaces['/works/new']}>
                        <WorkForm />
                      </TranslationScope>
                    </RequireRole>
                  }
                />
                <Route
                  path="/works/:id/edit"
                  element={
                    <RequireRole roles={['administrator', 'editor']}>
                      <TranslationScope namespace={routeNamespaces['/works/:id/edit']}>
                        <WorkEdit />
                      </TranslationScope>
                    </RequireRole>
                  }
                />
                <Route
                  path="/works/:id"
                  element={
                    <TranslationScope namespace={routeNamespaces['/works/:id']}>
                      <WorkDetail />
                    </TranslationScope>
                  }
                />
                <Route
                  path="/works/:workId/translations/:translationId"
                  element={
                    <TranslationScope
                      namespace={routeNamespaces['/works/:workId/translations/:translationId']}
                    >
                      <TranslationView />
                    </TranslationScope>
                  }
                />
                <Route
                  path="/p/:edition/:volume/:folio"
                  element={
                    <TranslationScope namespace={routeNamespaces['/p/:edition/:volume/:folio']}>
                      <PrintedPageLink />
                    </TranslationScope>
                  }
                />
                <Route
                  path="/works/:workId/pages/:pageNumber"
                  element={
                    <TranslationScope
                      namespace={routeNamespaces['/works/:workId/pages/:pageNumber']}
                    >
                      <PageView />
                    </TranslationScope>
                  }
                />
                <Route
                  path="/works/:workId/pages/:pageNumber/suggest"
                  element={
                    <TranslationScope
                      namespace={routeNamespaces['/works/:workId/pages/:pageNumber/suggest']}
                    >
                      <PageSuggest />
                    </TranslationScope>
                  }
                />
                {/* Публичный, без RequireRole: невошедший читатель видит на
                    экране приглашение записаться вместо списка правок. */}
                <Route
                  path="/mine"
                  element={
                    <TranslationScope namespace={routeNamespaces['/mine']}>
                      <MySuggestions />
                    </TranslationScope>
                  }
                />
                <Route path="/mine/read-later" element={<MyReadLater />} />
                <Route
                  path="/mine/notes"
                  element={
                    <TranslationScope namespace={routeNamespaces['/mine/notes']}>
                      <MyNotes />
                    </TranslationScope>
                  }
                />
                <Route
                  path="/mine/comments"
                  element={
                    <TranslationScope namespace={routeNamespaces['/mine/comments']}>
                      <MyComments />
                    </TranslationScope>
                  }
                />
                <Route
                  path="/reader-comments/review"
                  element={
                    <RequireRole roles={['editor', 'administrator']}>
                      <TranslationScope namespace={routeNamespaces['/reader-comments/review']}>
                        <CommentReviewQueue />
                      </TranslationScope>
                    </RequireRole>
                  }
                />
                {/* Старый адрес — редирект, не удаление: мог остаться в закладках. */}
                <Route path="/suggestions/mine" element={<Navigate to="/mine" replace />} />
                <Route
                  path="/suggestions/queue"
                  element={
                    <RequireRole roles={['administrator', 'editor']}>
                      <TranslationScope namespace={routeNamespaces['/suggestions/queue']}>
                        <SuggestionQueue />
                      </TranslationScope>
                    </RequireRole>
                  }
                />
                <Route
                  path="/works/:workId/pages/:pageNumber/edit"
                  element={
                    <RequireRole roles={['administrator', 'editor']}>
                      <TranslationScope
                        namespace={routeNamespaces['/works/:workId/pages/:pageNumber/edit']}
                      >
                        <PageEditor />
                      </TranslationScope>
                    </RequireRole>
                  }
                />
                <Route
                  path="/works/:workId/chapters/new"
                  element={
                    <RequireRole roles={['administrator', 'editor']}>
                      <TranslationScope namespace={routeNamespaces['/works/:workId/chapters/new']}>
                        <ChapterForm />
                      </TranslationScope>
                    </RequireRole>
                  }
                />
                <Route
                  path="/works/:workId/chapters/:chapterId/edit"
                  element={
                    <RequireRole roles={['administrator', 'editor']}>
                      <TranslationScope
                        namespace={routeNamespaces['/works/:workId/chapters/:chapterId/edit']}
                      >
                        <ChapterForm />
                      </TranslationScope>
                    </RequireRole>
                  }
                />
                <Route
                  path="/works/:workId/read/:pageNumber"
                  element={
                    <TranslationScope
                      namespace={routeNamespaces['/works/:workId/read/:pageNumber']}
                    >
                      <WorkRead />
                    </TranslationScope>
                  }
                />
                <Route path="/proofread/one" element={<ManualProofreading />} />
                <Route path="/proofread/chapters/:chapterId" element={<ManualProofreading />} />
                <Route path="/proofread/tasks/:taskId" element={<ManualProofreading />} />
                <Route
                  path="/proofread/runs/:runId"
                  element={
                    <TranslationScope namespace={routeNamespaces['/proofread/runs/:runId']}>
                      <ProofreadChapter />
                    </TranslationScope>
                  }
                />
                <Route
                  path="/works/:workId/chapters/:chapterId"
                  element={
                    <TranslationScope
                      namespace={routeNamespaces['/works/:workId/chapters/:chapterId']}
                    >
                      <ChapterView />
                    </TranslationScope>
                  }
                />
                <Route
                  path="/documents"
                  element={
                    <TranslationScope namespace={routeNamespaces['/documents']}>
                      <DocumentList />
                    </TranslationScope>
                  }
                />
                {/* Создание и правка своего разбора доступны любому вошедшему,
                    не только персоналу — mayEditDocument на сервере решает по
                    нику, а не по роли; RequireRole тут не подходит, форма сама
                    показывает приглашение записаться гостю (см.
                    DocumentForm.tsx, тот же приём, что у CollectionForm). */}
                <Route
                  path="/documents/new"
                  element={
                    <TranslationScope namespace={routeNamespaces['/documents/new']}>
                      <DocumentForm />
                    </TranslationScope>
                  }
                />
                {/* Длинный (читательский) адрес несёт ник впереди слага — см.
                    utils/documentPaths.ts. Короткий (сотруднический) остаётся
                    без ника, тем же выбором, что у подборок в App.tsx выше. */}
                <Route
                  path="/documents/:nickname/:slug/edit"
                  element={
                    <TranslationScope
                      namespace={routeNamespaces['/documents/:nickname/:slug/edit']}
                    >
                      <DocumentForm />
                    </TranslationScope>
                  }
                />
                <Route
                  path="/documents/:slug/edit"
                  element={
                    <TranslationScope namespace={routeNamespaces['/documents/:slug/edit']}>
                      <DocumentForm />
                    </TranslationScope>
                  }
                />
                {/* Не ловушка порядка, как у router.go на сервере (gorilla/mux
                    подроутеры честно порядковые): React Router v6 ранжирует
                    маршруты по специфичности сам (computeScore/
                    rankRouteBranches, @remix-run/router) — статический
                    сегмент «review» весит больше динамического «:slug»
                    независимо от того, какая строка ниже. Порядок здесь для
                    параллели с сервером и читаемости, не потому что он
                    решает; перестановка строк была проверена вручную и не
                    ломает адрес. Держится тестом App.test.tsx. */}
                <Route
                  path="/documents/review"
                  element={
                    <RequireRole roles={['administrator', 'editor']}>
                      <TranslationScope namespace={routeNamespaces['/documents/review']}>
                        <DocumentReviewQueue />
                      </TranslationScope>
                    </RequireRole>
                  }
                />
                <Route
                  path="/documents/:nickname/:slug"
                  element={
                    <TranslationScope namespace={routeNamespaces['/documents/:nickname/:slug']}>
                      <DocumentView />
                    </TranslationScope>
                  }
                />
                <Route
                  path="/documents/:slug"
                  element={
                    <TranslationScope namespace={routeNamespaces['/documents/:slug']}>
                      <DocumentView />
                    </TranslationScope>
                  }
                />
                <Route
                  path="/editions/new"
                  element={
                    <RequireRole roles={['administrator', 'editor']}>
                      <TranslationScope namespace={routeNamespaces['/editions/new']}>
                        <EditionForm />
                      </TranslationScope>
                    </RequireRole>
                  }
                />
                <Route
                  path="/editions/:id/edit"
                  element={
                    <RequireRole roles={['administrator', 'editor']}>
                      <TranslationScope namespace={routeNamespaces['/editions/:id/edit']}>
                        <EditionForm />
                      </TranslationScope>
                    </RequireRole>
                  }
                />
                <Route
                  path="/editions/:id/highlights"
                  element={
                    <RequireRole roles={['administrator', 'editor']}>
                      <TranslationScope namespace={routeNamespaces['/editions/:id/highlights']}>
                        <EditionHighlightsEdit />
                      </TranslationScope>
                    </RequireRole>
                  }
                />
                <Route
                  path="/editions/:id/cross-references"
                  element={
                    <RequireRole roles={['administrator', 'editor']}>
                      <TranslationScope
                        namespace={routeNamespaces['/editions/:id/cross-references']}
                      >
                        <CrossReferences />
                      </TranslationScope>
                    </RequireRole>
                  }
                />
                <Route
                  path="/editions/:id"
                  element={
                    <TranslationScope namespace={routeNamespaces['/editions/:id']}>
                      <EditionDetail />
                    </TranslationScope>
                  }
                />
                <Route
                  path="/journals/:slug"
                  element={
                    <TranslationScope namespace={routeNamespaces['/journals/:slug']}>
                      <JournalDetail />
                    </TranslationScope>
                  }
                />
                <Route
                  path="/organizations/:slug/edit"
                  element={
                    <RequireRole roles={['administrator', 'editor']}>
                      <TranslationScope namespace={routeNamespaces['/organizations/:slug/edit']}>
                        <OrganizationEdit />
                      </TranslationScope>
                    </RequireRole>
                  }
                />
                <Route
                  path="/organizations/:slug/:eventSlug/edit"
                  element={
                    <RequireRole roles={['administrator', 'editor']}>
                      <TranslationScope
                        namespace={routeNamespaces['/organizations/:slug/:eventSlug/edit']}
                      >
                        <EventEdit />
                      </TranslationScope>
                    </RequireRole>
                  }
                />
                <Route
                  path="/organizations/:slug"
                  element={
                    <TranslationScope namespace={routeNamespaces['/organizations/:slug']}>
                      <OrganizationDetail />
                    </TranslationScope>
                  }
                />
                <Route
                  path="/organizations/:slug/:eventSlug"
                  element={
                    <TranslationScope
                      namespace={routeNamespaces['/organizations/:slug/:eventSlug']}
                    >
                      <EventDetail />
                    </TranslationScope>
                  }
                />
                <Route
                  path="/authors/:slug"
                  element={
                    <TranslationScope namespace={routeNamespaces['/authors/:slug']}>
                      <AuthorDetail />
                    </TranslationScope>
                  }
                />
                <Route
                  path="/concepts"
                  element={
                    <TranslationScope namespace={routeNamespaces['/concepts']}>
                      <ConceptList />
                    </TranslationScope>
                  }
                />
                <Route
                  path="/concepts/:slug"
                  element={
                    <TranslationScope namespace={routeNamespaces['/concepts/:slug']}>
                      <ConceptView />
                    </TranslationScope>
                  }
                />
                <Route
                  path="/collections"
                  element={
                    <TranslationScope namespace={routeNamespaces['/collections']}>
                      <CollectionList />
                    </TranslationScope>
                  }
                />
                {/* Создание и правка своей подборки доступны любому вошедшему,
                    не только персоналу (POST /collections принимает читателя
                    наравне с редактором/администратором) — RequireRole тут не
                    подходит, форма сама показывает приглашение записаться
                    гостю (см. CollectionForm.tsx). */}
                <Route
                  path="/collection-programs/review"
                  element={
                    <RequireRole roles={['administrator', 'editor']}>
                      <TranslationScope namespace={routeNamespaces['/collection-programs/review']}>
                        <CollectionProgramReviewQueue />
                      </TranslationScope>
                    </RequireRole>
                  }
                />
                <Route
                  path="/collections/new"
                  element={
                    <TranslationScope namespace={routeNamespaces['/collections/new']}>
                      <CollectionForm />
                    </TranslationScope>
                  }
                />
                <Route
                  path="/collections/:slug/edit"
                  element={
                    <TranslationScope namespace={routeNamespaces['/collections/:slug/edit']}>
                      <CollectionForm />
                    </TranslationScope>
                  }
                />
                {/* Длинный (читательский) адрес несёт ник впереди слага — см.
                    paths.ts. Короткий адрес ниже остаётся витринным. */}
                <Route
                  path="/collections/:nickname/:slug/read/:itemId"
                  element={
                    <TranslationScope
                      namespace={routeNamespaces['/collections/:nickname/:slug/read/:itemId']}
                    >
                      <CollectionRead />
                    </TranslationScope>
                  }
                />
                <Route
                  path="/collections/:nickname/:slug"
                  element={
                    <TranslationScope namespace={routeNamespaces['/collections/:nickname/:slug']}>
                      <CollectionView />
                    </TranslationScope>
                  }
                />
                <Route
                  path="/collections/:slug/read/:itemId"
                  element={
                    <TranslationScope
                      namespace={routeNamespaces['/collections/:slug/read/:itemId']}
                    >
                      <CollectionRead />
                    </TranslationScope>
                  }
                />
                <Route
                  path="/collections/:slug"
                  element={
                    <TranslationScope namespace={routeNamespaces['/collections/:slug']}>
                      <CollectionView />
                    </TranslationScope>
                  }
                />
                <Route
                  path="/admin/users"
                  element={
                    <RequireRole roles={['administrator']}>
                      <TranslationScope namespace={routeNamespaces['/admin/users']}>
                        <UsersList />
                      </TranslationScope>
                    </RequireRole>
                  }
                />
                <Route
                  path="/admin/readers"
                  element={
                    <RequireRole roles={['administrator']}>
                      <TranslationScope namespace={routeNamespaces['/admin/readers']}>
                        <ReadersList />
                      </TranslationScope>
                    </RequireRole>
                  }
                />
                <Route
                  path="/admin/feedback"
                  element={
                    <RequireRole roles={['administrator']}>
                      <TranslationScope namespace={routeNamespaces['/admin/feedback']}>
                        <FeedbackList />
                      </TranslationScope>
                    </RequireRole>
                  }
                />
                <Route
                  path="/admin/cache"
                  element={
                    <RequireRole roles={['administrator']}>
                      <TranslationScope namespace={routeNamespaces['/admin/cache']}>
                        <CacheAdmin />
                      </TranslationScope>
                    </RequireRole>
                  }
                />
                <Route
                  path="/admin/settings"
                  element={
                    <RequireRole roles={['administrator']}>
                      <TranslationScope namespace={routeNamespaces['/admin/settings']}>
                        <SettingsAdmin />
                      </TranslationScope>
                    </RequireRole>
                  }
                />
                <Route
                  path="/admin/releases"
                  element={
                    <RequireRole roles={['administrator']}>
                      <TranslationScope namespace={routeNamespaces['/admin/releases']}>
                        <ReleasesAdmin />
                      </TranslationScope>
                    </RequireRole>
                  }
                />
                <Route
                  path="/admin/instructions"
                  element={
                    <RequireRole roles={['administrator']}>
                      <TranslationScope namespace={routeNamespaces['/admin/instructions']}>
                        <AdminInstructions />
                      </TranslationScope>
                    </RequireRole>
                  }
                />
                <Route
                  path="/admin/instructions/corpus-relations"
                  element={
                    <RequireRole roles={['administrator']}>
                      <TranslationScope
                        namespace={routeNamespaces['/admin/instructions/corpus-relations']}
                      >
                        <CorpusRelations />
                      </TranslationScope>
                    </RequireRole>
                  }
                />
                <Route
                  path="/admin/compositions"
                  element={
                    <RequireRole roles={['administrator']}>
                      <TranslationScope namespace={routeNamespaces['/admin/compositions']}>
                        <CompositionsAdmin />
                      </TranslationScope>
                    </RequireRole>
                  }
                />
                <Route
                  path="/admin/closures"
                  element={
                    <RequireRole roles={['administrator']}>
                      <TranslationScope namespace={routeNamespaces['/admin/closures']}>
                        <ClosuresAdmin />
                      </TranslationScope>
                    </RequireRole>
                  }
                />
                <Route
                  path="/admin/audio"
                  element={
                    <RequireRole roles={['administrator', 'editor']}>
                      <TranslationScope namespace={routeNamespaces['/admin/audio']}>
                        <AudioAdmin />
                      </TranslationScope>
                    </RequireRole>
                  }
                />
                <Route
                  path="/staff"
                  element={
                    <RequireRole roles={['administrator', 'editor']}>
                      <StaffSections />
                    </RequireRole>
                  }
                />
                <Route
                  path="/admin/stats"
                  element={
                    <RequireRole roles={['administrator']}>
                      <TranslationScope namespace={routeNamespaces['/admin/stats']}>
                        <StatsAdmin />
                      </TranslationScope>
                    </RequireRole>
                  }
                />
                <Route path="*" element={<Navigate to="/" replace />} />
              </Routes>
            </Suspense>
          </ReadingLayout>
        </BrowserRouter>
      </QueryClientProvider>
    </ReadingPreferencesProvider>
  );
}

export default App;
