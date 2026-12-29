import { format } from 'date-fns';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { MarkdownEditor } from '../../components/MarkdownEditor';
import { useDocumentTitle } from '../../hooks/useDocumentTitle';
import { adminReleasesApi } from '../../services/api';
import {
  formatReleaseDate,
  releaseHref,
  type AdminReleaseNote,
  type ReleaseNoteInput,
} from '../../services/releases';
import { setReleaseAvailability } from '../../services/site';
import { apiErrorMessage } from '../../utils/apiError';
import './ReleasesAdmin.css';

export function ReleasesAdmin() {
  const { t, i18n } = useTranslation('admin');
  useDocumentTitle(t('common:staff.releases'));
  const [notes, setNotes] = useState<AdminReleaseNote[]>();
  const [draft, setDraft] = useState<AdminReleaseNote>();
  const [saving, setSaving] = useState(false);
  const [savedSlug, setSavedSlug] = useState('');
  const [loadFailed, setLoadFailed] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const dateField = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const controller = new AbortController();
    void adminReleasesApi.list(controller.signal).then(
      ({ data }) => setNotes(data),
      () => {
        if (!controller.signal.aborted) setLoadFailed(true);
      },
    );
    return () => controller.abort();
  }, [attempt]);

  function open(note: AdminReleaseNote) {
    setDraft(note);
    setSavedSlug('');
    setSaveError('');
    requestAnimationFrame(() => dateField.current?.focus());
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft || saving) return;
    if (!draft.title.trim() || !draft.body_markdown.trim()) {
      setSaveError(t('releases.required'));
      return;
    }
    const input: ReleaseNoteInput = {
      published_on: draft.published_on,
      title: draft.title,
      body_markdown: draft.body_markdown,
    };
    setSaving(true);
    setSavedSlug('');
    setSaveError('');
    try {
      const { data } = await (draft.id
        ? adminReleasesApi.update(draft.id, input)
        : adminReleasesApi.create({ ...input, commit_sha: draft.commit_sha?.trim() }));
      setNotes((previous) =>
        [data, ...(previous ?? []).filter((note) => note.id !== data.id)].sort(
          (a, b) => b.published_on.localeCompare(a.published_on) || b.id - a.id,
        ),
      );
      setDraft(data);
      setSavedSlug(data.slug);
      setReleaseAvailability(true);
    } catch (error) {
      setSaveError(apiErrorMessage(error, t('releases.saveFailed')));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="releases-admin">
      <h1>{t('common:staff.releases')}</h1>
      {loadFailed ? (
        <div>
          <p role="alert">{t('releases.loadFailed')}</p>
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => {
              setLoadFailed(false);
              setAttempt(attempt + 1);
            }}
          >
            {t('common:language.retry')}
          </button>
        </div>
      ) : !notes ? (
        <p role="status">{t('common:updates.loading')}</p>
      ) : (
        <>
          <button
            type="button"
            className="btn btn-secondary"
            disabled={saving}
            onClick={() =>
              open({
                id: 0,
                slug: '',
                published_on: format(new Date(), 'yyyy-MM-dd'),
                title: '',
                body_markdown: '',
              })
            }
          >
            {t('releases.new')}
          </button>
        </>
      )}
      {draft && (
        <form onSubmit={save} aria-labelledby="release-form-title" aria-busy={saving}>
          <h2 id="release-form-title">
            {draft.id ? t('releases.editHeading') : t('releases.newHeading')}
          </h2>
          <fieldset disabled={saving}>
            <label>
              {t('releases.publishedOn')}
              <input
                ref={dateField}
                type="date"
                required
                value={draft.published_on}
                onChange={(event) => setDraft({ ...draft, published_on: event.target.value })}
              />
            </label>
            <label>
              {t('releases.title')}
              <input
                required
                value={draft.title}
                onChange={(event) => setDraft({ ...draft, title: event.target.value })}
              />
            </label>
            {!draft.id && (
              <label>
                {t('releases.commit')}
                <input
                  value={draft.commit_sha ?? ''}
                  pattern="[0-9a-fA-F]{40}"
                  autoComplete="off"
                  spellCheck={false}
                  aria-describedby="release-commit-hint"
                  onChange={(event) => setDraft({ ...draft, commit_sha: event.target.value })}
                />
                <small id="release-commit-hint">{t('releases.commitHint')}</small>
              </label>
            )}
            <div className="releases-admin-text">
              <div>{t('releases.body')}</div>
              <MarkdownEditor
                key={draft.id}
                initialContent={draft.body_markdown}
                onChange={(body_markdown) => setDraft({ ...draft, body_markdown })}
                textareaLabel={t('releases.body')}
                sanitizeUntrustedContent="markdown-only"
              />
            </div>
            <button type="submit" className="btn btn-primary">
              {t(saving ? 'settings.saving' : 'settings.save')}
            </button>
          </fieldset>
          {saveError && <p role="alert">{saveError}</p>}
          {savedSlug && (
            <p role="status">
              <Link to={releaseHref(savedSlug)}>{t('releases.openPublished')}</Link>
            </p>
          )}
        </form>
      )}
      {notes && notes.length > 0 && (
        <ul className="releases-admin-list">
          {notes.map((note) => (
            <li key={note.id}>
              <time dateTime={note.published_on}>
                {formatReleaseDate(note.published_on, i18n.language)}
              </time>
              <button type="button" disabled={saving} onClick={() => open(note)}>
                {note.title}
              </button>
              {note.commit_sha && <code>{note.commit_sha}</code>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
