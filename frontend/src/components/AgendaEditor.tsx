import { useTranslation } from 'react-i18next';
import { useEffect, useState } from 'react';
import { chaptersApi, eventsApi, worksApi } from '../services/api';
import type { AgendaInput, EventSection } from '../types';
import { apiErrorMessage } from '../utils/apiError';
import { pickableChapters } from '../utils/pickableChapters';
import './AgendaEditor.css';

interface TargetDraft {
  key: number;
  workId: string;
  /** '' — глава не выбрана, 'work' — весь том, иначе id главы. */
  pick: string;
  label: string;
  /** Битая цель, которую ещё не выбрали заново. */
  broken: boolean;
  snapshot: string;
}
interface EntryDraft {
  key: number;
  label: string;
  targets: TargetDraft[];
}
interface SectionDraft {
  key: number;
  title: string;
  entries: EntryDraft[];
}

let nextKey = 1;
const uid = () => nextKey++;

function fromServer(sections: EventSection[]): SectionDraft[] {
  return sections.map((s) => ({
    key: uid(),
    title: s.title,
    entries: s.entries.map((e) => ({
      key: uid(),
      label: e.label,
      targets: e.targets.map((t) => ({
        key: uid(),
        workId: t.work_id == null ? '' : String(t.work_id),
        pick: t.kind === 'work' ? 'work' : t.chapter_id == null ? '' : String(t.chapter_id),
        label: t.label,
        broken: t.broken,
        snapshot: t.title,
      })),
    })),
  }));
}

function move<T>(list: T[], i: number, d: number): T[] {
  const j = i + d;
  if (j < 0 || j >= list.length) return list;
  const out = [...list];
  [out[i], out[j]] = [out[j], out[i]];
  return out;
}

const workIdOf = (t: TargetDraft) => (/^[1-9]\d*$/.test(t.workId.trim()) ? Number(t.workId) : 0);

/** Цель негодна к сохранению: битая и не выбранная заново, без тома или главы. */
function targetBlocked(t: TargetDraft): boolean {
  return t.broken || workIdOf(t) === 0 || t.pick === '';
}

function toInput(sections: SectionDraft[]): AgendaInput {
  return {
    sections: sections.map((s) => ({
      title: s.title,
      entries: s.entries.map((e) => ({
        label: e.label,
        targets: e.targets.map((t) =>
          t.pick === 'work'
            ? { kind: 'work' as const, work_id: workIdOf(t), label: t.label }
            : {
                kind: 'chapter' as const,
                work_id: workIdOf(t),
                chapter_id: Number(t.pick),
                label: t.label,
              },
        ),
      })),
    })),
  };
}

const TargetRow: React.FC<{
  at: string;
  t: TargetDraft;
  onChange: (t: TargetDraft) => void;
  onRemove: () => void;
}> = ({ at, t: target, onChange, onRemove }) => {
  const { t } = useTranslation('editor');
  const [workTitle, setWorkTitle] = useState('');
  const [chapters, setChapters] = useState<{ id: number; title: string; depth: number }[]>([]);
  const [loadFailure, setLoadFailure] = useState<{ cause: unknown } | null>(null);
  const loadError = loadFailure ? apiErrorMessage(loadFailure.cause, t('agenda.loadFailed')) : '';
  const id = workIdOf(target);

  useEffect(() => {
    if (id === 0) return;
    let ignore = false;
    const load = async () => {
      try {
        const [w, c] = await Promise.all([worksApi.get(id), chaptersApi.list(id)]);
        if (ignore) return;
        setLoadFailure(null);
        setWorkTitle(w.data.title);
        setChapters(
          pickableChapters(c.data ?? []).map((x) => ({
            id: x.chapter.id,
            title: x.chapter.title,
            depth: x.depth,
          })),
        );
      } catch (err: unknown) {
        if (ignore) return;
        setWorkTitle('');
        setChapters([]);
        setLoadFailure({ cause: err });
      }
    };
    void load();
    return () => {
      ignore = true;
    };
  }, [id]);

  return (
    <li className="agenda-target">
      <label>
        {t('agenda.workId')}
        <input
          aria-label={t('agenda.idAt', { at: at })}
          value={target.workId}
          inputMode="numeric"
          onChange={(e) => onChange({ ...target, workId: e.target.value, pick: '', broken: false })}
        />
      </label>
      {id !== 0 && (workTitle || loadError) && (
        <span className={loadError ? 'agenda-error' : 'agenda-work-title'}>
          {loadError || workTitle}
        </span>
      )}
      <select
        aria-label={t('agenda.chapterAt', { at: at })}
        value={target.pick}
        disabled={id === 0}
        onChange={(e) => onChange({ ...target, pick: e.target.value, broken: false })}
      >
        <option value="" disabled>
          {t('agenda.chooseChapter')}
        </option>
        <option value="work">{t('agenda.wholeWork')}</option>
        {chapters.map((c) => (
          <option key={c.id} value={String(c.id)}>
            {'— '.repeat(c.depth)}
            {c.title}
          </option>
        ))}
      </select>
      <input
        aria-label={t('agenda.targetAt', { at: at })}
        value={target.label}
        placeholder={t('agenda.targetLabel')}
        onChange={(e) => onChange({ ...target, label: e.target.value })}
      />
      <button type="button" onClick={onRemove} aria-label={t('agenda.removeTarget', { at: at })}>
        {t('org.delete')}
      </button>
      {target.broken && (
        <p className="agenda-error">
          {t(target.pick === 'work' ? 'agenda.noWork' : 'agenda.noChapter', {
            title: target.snapshot,
          })}
        </p>
      )}
    </li>
  );
};

/**
 * Редактор повестки: пункты → строки → цели. Сохраняется целиком
 * (`PUT /events/{id}/agenda`); текст 400 сервера показывается как есть.
 */
export const AgendaEditor: React.FC<{ eventId: number; initial: EventSection[] }> = ({
  eventId,
  initial,
}) => {
  const { t } = useTranslation('editor');
  const [sections, setSections] = useState<SectionDraft[]>(() => fromServer(initial));
  const [failure, setFailure] = useState<{ cause: unknown } | null>(null);
  const error = failure ? apiErrorMessage(failure.cause, t('agenda.saveFailed')) : '';
  const [saving, setSaving] = useState(false);
  const [done, setDone] = useState(false);

  const blocked = sections.some((s) =>
    s.entries.some((e) => e.targets.some((t) => targetBlocked(t))),
  );
  const hasBroken = sections.some((s) => s.entries.some((e) => e.targets.some((t) => t.broken)));

  const edit = (next: SectionDraft[]) => {
    setSections(next);
    setDone(false);
  };
  const setSection = (si: number, f: (s: SectionDraft) => SectionDraft) =>
    edit(sections.map((s, i) => (i === si ? f(s) : s)));
  const setEntry = (si: number, ei: number, f: (e: EntryDraft) => EntryDraft) =>
    setSection(si, (s) => ({ ...s, entries: s.entries.map((e, i) => (i === ei ? f(e) : e)) }));

  const save = async () => {
    setSaving(true);
    setFailure(null);
    try {
      await eventsApi.replaceAgenda(eventId, toInput(sections));
      setDone(true);
    } catch (err: unknown) {
      setFailure({ cause: err });
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="agenda-editor">
      <h2>{t('org.agenda')}</h2>
      {sections.map((s, si) => {
        const sn = si + 1;
        return (
          <div className="agenda-section" key={s.key}>
            <div className="agenda-row">
              <input
                aria-label={t('agenda.titleAt', { at: sn })}
                value={s.title}
                placeholder={t('agenda.sectionTitle')}
                onChange={(e) => setSection(si, (x) => ({ ...x, title: e.target.value }))}
              />
              <button
                type="button"
                aria-label={t('agenda.sectionUp', { at: sn })}
                onClick={() => edit(move(sections, si, -1))}
              >
                {t('org.up')}
              </button>
              <button
                type="button"
                aria-label={t('agenda.sectionDown', { at: sn })}
                onClick={() => edit(move(sections, si, 1))}
              >
                {t('org.down')}
              </button>
              <button
                type="button"
                aria-label={t('agenda.removeSection', { at: sn })}
                onClick={() => edit(sections.filter((_, i) => i !== si))}
              >
                {t('org.delete')}
              </button>
            </div>
            <ul className="agenda-entries">
              {s.entries.map((e, ei) => {
                const en = `${sn}.${ei + 1}`;
                return (
                  <li key={e.key} className="agenda-entry">
                    <div className="agenda-row">
                      <input
                        aria-label={t('agenda.entryAt', { at: en })}
                        value={e.label}
                        placeholder={t('agenda.entryLabel')}
                        onChange={(ev) =>
                          setEntry(si, ei, (x) => ({ ...x, label: ev.target.value }))
                        }
                      />
                      <button
                        type="button"
                        aria-label={t('agenda.entryUp', { at: en })}
                        onClick={() =>
                          setSection(si, (x) => ({ ...x, entries: move(x.entries, ei, -1) }))
                        }
                      >
                        {t('org.up')}
                      </button>
                      <button
                        type="button"
                        aria-label={t('agenda.entryDown', { at: en })}
                        onClick={() =>
                          setSection(si, (x) => ({ ...x, entries: move(x.entries, ei, 1) }))
                        }
                      >
                        {t('org.down')}
                      </button>
                      <button
                        type="button"
                        aria-label={t('agenda.removeEntry', { at: en })}
                        onClick={() =>
                          setSection(si, (x) => ({
                            ...x,
                            entries: x.entries.filter((_, i) => i !== ei),
                          }))
                        }
                      >
                        {t('org.delete')}
                      </button>
                    </div>
                    <ul className="agenda-targets">
                      {e.targets.map((t, ti) => (
                        <TargetRow
                          key={t.key}
                          at={`${en}.${ti + 1}`}
                          t={t}
                          onChange={(nt) =>
                            setEntry(si, ei, (x) => ({
                              ...x,
                              targets: x.targets.map((y, i) => (i === ti ? nt : y)),
                            }))
                          }
                          onRemove={() =>
                            setEntry(si, ei, (x) => ({
                              ...x,
                              targets: x.targets.filter((_, i) => i !== ti),
                            }))
                          }
                        />
                      ))}
                    </ul>
                    <button
                      type="button"
                      aria-label={t('agenda.addTargetAt', { at: en })}
                      onClick={() =>
                        setEntry(si, ei, (x) => ({
                          ...x,
                          targets: [
                            ...x.targets,
                            {
                              key: uid(),
                              workId: '',
                              pick: '',
                              label: '',
                              broken: false,
                              snapshot: '',
                            },
                          ],
                        }))
                      }
                    >
                      {t('agenda.addTarget')}
                    </button>
                  </li>
                );
              })}
            </ul>
            <button
              type="button"
              aria-label={t('agenda.addEntryAt', { at: sn })}
              onClick={() =>
                setSection(si, (x) => ({
                  ...x,
                  entries: [...x.entries, { key: uid(), label: '', targets: [] }],
                }))
              }
            >
              {t('agenda.addEntry')}
            </button>
          </div>
        );
      })}
      <button
        type="button"
        onClick={() => edit([...sections, { key: uid(), title: '', entries: [] }])}
      >
        {t('agenda.addSection')}
      </button>
      <div className="agenda-save">
        <button type="button" onClick={() => void save()} disabled={saving || blocked}>
          {t('agenda.save')}
        </button>
        {hasBroken && <span className="agenda-error">{t('agenda.chooseAgain')}</span>}
        {done && <span role="status">{t('agenda.saved')}</span>}
      </div>
      {error && (
        <div className="agenda-error" role="alert">
          {error}
        </div>
      )}
    </section>
  );
};
