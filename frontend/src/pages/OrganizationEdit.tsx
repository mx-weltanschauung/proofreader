import { useTranslation } from 'react-i18next';
import { useEffect, useState } from 'react';
import { useShelfGroupOptions } from '../hooks/useShelfGroupOptions';
import { ShelfGroupField } from '../components/ShelfGroupField';
import { Link, useParams } from 'react-router-dom';
import toast from 'react-hot-toast';
import { eventsApi } from '../services/api';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import type { EventOrganizationDetail } from '../types';
import { apiErrorMessage } from '../utils/apiError';
import { eventEditPath, organizationPath } from '../utils/paths';
import './OrganizationEdit.css';

const EMPTY_EVENT = { slug: '', title: '', dates: '', place: '' };

/** Правка организации: описание, виды и события (порядок, удаление, новое). */
export const OrganizationEdit: React.FC = () => {
  const { t } = useTranslation('editor');
  const { slug = '' } = useParams<{ slug: string }>();
  const [org, setOrg] = useState<EventOrganizationDetail | null>(null);
  const [head, setHead] = useState({ title: '', description: '', shelf_group: '' });
  const shelfGroupOptions = useShelfGroupOptions();
  const [newKind, setNewKind] = useState('');
  const [newEvent, setNewEvent] = useState<Record<number, typeof EMPTY_EVENT>>({});
  const [loadFailure, setLoadFailure] = useState<{ cause: unknown } | null>(null);
  const loadError = loadFailure ? apiErrorMessage(loadFailure.cause, t('org.loadFailed')) : '';
  const [failure, setFailure] = useState<{ key: string; cause: unknown } | null>(null);
  const error = failure ? apiErrorMessage(failure.cause, t(failure.key)) : '';
  const [loading, setLoading] = useState(true);

  useDocumentTitle(org ? t('org.editTitle', { title: org.title }) : t('org.edit'));

  // Слаг организации не меняется, поэтому после записи читаем её заново.
  const reload = async () => {
    const { data } = await eventsApi.organization(slug);
    setOrg(data);
    setHead({
      title: data.title,
      description: data.description,
      shelf_group: data.shelf_group ?? '',
    });
  };

  useEffect(() => {
    const load = async () => {
      try {
        await reload();
      } catch (err: unknown) {
        setLoadFailure({ cause: err });
      } finally {
        setLoading(false);
      }
    };
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slug]);

  if (loading) return <div className="loading-state">{t('org.loading')}</div>;
  if (loadError || !org)
    return <div className="error-message">{loadError || t('org.notFound')}</div>;

  // Любая запись: ошибку сервера — на экран; перечитываем и после провала,
  // иначе экран держал бы прежний порядок при частично записанном.
  const run = async (what: string, f: () => Promise<unknown>, ok?: string) => {
    setFailure(null);
    let failed = false;
    try {
      await f();
    } catch (err: unknown) {
      failed = true;
      setFailure({ cause: err, key: what });
    }
    try {
      await reload();
    } catch (err: unknown) {
      failed = true;
      setFailure({ cause: err, key: 'org.reloadFailed' });
    }
    if (ok && !failed) toast.success(ok);
  };

  // Позиции берутся из порядка массива; пишутся только сдвинутые виды.
  const moveKind = (i: number, d: number) => {
    const j = i + d;
    if (!org.kinds[i] || !org.kinds[j]) return;
    const order = [...org.kinds];
    [order[i], order[j]] = [order[j], order[i]];
    void run('org.moveKindFailed', async () => {
      for (let p = 0; p < order.length; p++) {
        if (order[p].position === p) continue;
        await eventsApi.updateKind(order[p].id, { title: order[p].title, position: p });
      }
    });
  };

  // Хранимых позиций в сводке организации нет, поэтому шапки читаем (только
  // чтение), строим новый порядок и пишем position = индекс лишь тем, у кого
  // хранимая позиция отличается: так работают и 10/20/30, и все-равные.
  const moveEvent = (kindId: number, i: number, d: number) => {
    const list = org.kinds.find((k) => k.id === kindId)?.events ?? [];
    const j = i + d;
    if (!list[i] || !list[j]) return;
    void run('org.moveEventFailed', async () => {
      const heads = (await Promise.all(list.map((e) => eventsApi.event(org.slug, e.slug)))).map(
        (r) => r.data,
      );
      [heads[i], heads[j]] = [heads[j], heads[i]];
      for (let p = 0; p < heads.length; p++) {
        const h = heads[p];
        if (h.position === p) continue;
        await eventsApi.updateEvent(h.id, {
          kind_id: h.kind_id,
          title: h.title,
          dates: h.dates,
          place: h.place,
          description: h.description,
          position: p,
        });
      }
    });
  };

  const removeEvent = (id: number, title: string) => {
    if (!window.confirm(t('org.deleteEventConfirm', { title: title }))) return;
    void run('org.deleteEventFailed', () => eventsApi.deleteEvent(id));
  };

  const removeKind = (id: number, title: string) => {
    if (!window.confirm(t('org.deleteKindConfirm', { title: title }))) return;
    void run('org.deleteKindFailed', () => eventsApi.deleteKind(id));
  };

  const draftOf = (kindId: number) => newEvent[kindId] ?? EMPTY_EVENT;
  const setDraft = (kindId: number, patch: Partial<typeof EMPTY_EVENT>) =>
    setNewEvent((m) => ({ ...m, [kindId]: { ...draftOf(kindId), ...patch } }));

  return (
    <div className="org-edit">
      <p>
        <Link to={organizationPath(org)}>{t('org.back')}</Link>
      </p>
      <h1>{t('org.edit')}</h1>
      <div className="org-edit-head">
        <label>
          {t('org.title')}
          <input value={head.title} onChange={(e) => setHead({ ...head, title: e.target.value })} />
        </label>
        <label>
          {t('org.description')}
          <textarea
            rows={4}
            value={head.description}
            onChange={(e) => setHead({ ...head, description: e.target.value })}
          />
        </label>
        <ShelfGroupField
          id="org-shelf-group"
          value={head.shelf_group}
          onChange={(v) => setHead({ ...head, shelf_group: v })}
          options={shelfGroupOptions}
        />
        <button
          type="button"
          onClick={() =>
            void run(
              'org.saveFailed',
              () =>
                eventsApi.updateOrganization(org.id, {
                  ...head,
                  shelf_group: head.shelf_group.trim(),
                  position: org.position,
                }),
              t('org.saved'),
            )
          }
        >
          {t('org.save')}
        </button>
      </div>
      {error && (
        <div className="org-edit-error" role="alert">
          {error}
        </div>
      )}
      <h2>{t('org.kinds')}</h2>
      {org.kinds.map((k, ki) => (
        <section key={k.id} className="org-edit-kind">
          <div className="org-edit-row">
            <strong>{k.title}</strong>
            <button
              type="button"
              aria-label={t('org.moveKindUp', { title: k.title })}
              onClick={() => moveKind(ki, -1)}
            >
              {t('org.up')}
            </button>
            <button
              type="button"
              aria-label={t('org.moveKindDown', { title: k.title })}
              onClick={() => moveKind(ki, 1)}
            >
              {t('org.down')}
            </button>
            <button
              type="button"
              aria-label={t('org.deleteKindLabel', { title: k.title })}
              onClick={() => removeKind(k.id, k.title)}
            >
              {t('org.delete')}
            </button>
          </div>
          <ul>
            {k.events.map((e, ei) => (
              <li key={e.id} className="org-edit-row">
                <span>
                  {e.title} {e.dates && `(${e.dates})`}
                </span>
                <button
                  type="button"
                  aria-label={t('org.moveEventUp', { title: e.title })}
                  onClick={() => moveEvent(k.id, ei, -1)}
                >
                  {t('org.up')}
                </button>
                <button
                  type="button"
                  aria-label={t('org.moveEventDown', { title: e.title })}
                  onClick={() => moveEvent(k.id, ei, 1)}
                >
                  {t('org.down')}
                </button>
                <button
                  type="button"
                  aria-label={t('org.deleteEventLabel', { title: e.title })}
                  onClick={() => removeEvent(e.id, e.title)}
                >
                  {t('org.delete')}
                </button>
                <Link to={eventEditPath(org.slug, e.slug)}>{t('org.agenda')}</Link>
              </li>
            ))}
          </ul>
          <fieldset className="org-edit-new">
            <legend>{t('org.newEvent', { title: k.title })}</legend>
            {(['slug', 'title', 'dates', 'place'] as const).map((f) => (
              <input
                key={f}
                aria-label={t('org.eventField', { field: t(`org.${f}`), type: k.title })}
                placeholder={t(`org.${f}`)}
                value={draftOf(k.id)[f]}
                onChange={(e) => setDraft(k.id, { [f]: e.target.value })}
              />
            ))}
            <button
              type="button"
              aria-label={t('org.createEventLabel', { title: k.title })}
              onClick={() =>
                void run(
                  'org.eventCreateFailed',
                  async () => {
                    await eventsApi.createEvent(k.id, {
                      ...draftOf(k.id),
                      description: '',
                      position: k.events.length,
                    });
                    setNewEvent((m) => ({ ...m, [k.id]: EMPTY_EVENT }));
                  },
                  t('org.eventCreated'),
                )
              }
            >
              {t('org.create')}
            </button>
          </fieldset>
        </section>
      ))}
      <div className="org-edit-row">
        <input
          aria-label={t('org.newKind')}
          placeholder={t('org.kindTitle')}
          value={newKind}
          onChange={(e) => setNewKind(e.target.value)}
        />
        <button
          type="button"
          onClick={() =>
            void run('org.addKindFailed', async () => {
              await eventsApi.createKind(org.id, { title: newKind, position: org.kinds.length });
              setNewKind('');
            })
          }
        >
          {t('org.addKind')}
        </button>
      </div>
    </div>
  );
};
