import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import {
  compositionStates,
  versionKinds,
  versionName,
  type Bibliography,
  type CompositionMemberInput,
  type VersionInput,
} from '../services/compositions';
import { PersonPicker } from './PersonPicker';
import { newElectronicEditionPath } from '../services/electronicEditions';

export function BibliographyFields({
  value,
  change,
}: {
  value: Bibliography;
  change: (value: Bibliography) => void;
}) {
  const { t } = useTranslation('compositions');
  const update = (patch: Partial<Bibliography>) => change({ ...value, ...patch });
  return (
    <fieldset className="composition-fields">
      <legend>{t('biblio.heading')}</legend>
      <div className="catalog-controls">
        <label>
          {t('biblio.state')}
          <select
            value={value.state}
            onChange={(event) => update({ state: event.target.value as Bibliography['state'] })}
          >
            {Object.keys(compositionStates).map((state) => (
              <option value={state} key={state}>
                {t(`biblio.state.${state}`)}
              </option>
            ))}
          </select>
        </label>
        {(
          [
            ['written_date', t('biblio.written'), 10],
            ['first_published_date', t('biblio.firstPublished'), 10],
            ['original_language', t('biblio.originalLanguage'), 40],
            ['original_title', t('biblio.originalTitle'), 500],
          ] as const
        ).map(([field, label, maxLength]) => (
          <label key={field}>
            {label}
            <input
              maxLength={maxLength}
              value={value[field]}
              onChange={(event) => update({ [field]: event.target.value })}
            />
          </label>
        ))}
      </div>
      {value.titles.map((title, index) => (
        <div className="catalog-controls" key={index}>
          <label>
            {t('biblio.variantLanguage')}
            <input
              value={title.language}
              required
              onChange={(event) =>
                update({
                  titles: value.titles.map((row, i) =>
                    i === index ? { ...row, language: event.target.value } : row,
                  ),
                })
              }
            />
          </label>
          <label>
            {t('biblio.variantTitle')}
            <input
              value={title.title}
              required
              maxLength={500}
              onChange={(event) =>
                update({
                  titles: value.titles.map((row, i) =>
                    i === index ? { ...row, title: event.target.value } : row,
                  ),
                })
              }
            />
          </label>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => update({ titles: value.titles.filter((_, i) => i !== index) })}
          >
            {t('biblio.removeVariant')}
          </button>
        </div>
      ))}
      <button
        type="button"
        className="btn btn-secondary btn-sm"
        onClick={() => update({ titles: [...value.titles, { language: '', title: '' }] })}
      >
        {t('biblio.addVariant')}
      </button>
      <label className="composition-evidence">
        {t('biblio.reference')}
        <textarea
          value={value.reference}
          maxLength={4000}
          rows={2}
          onChange={(event) => update({ reference: event.target.value })}
        />
      </label>
      <label className="composition-evidence">
        {t('biblio.description')}
        <textarea
          value={value.description}
          maxLength={10000}
          rows={3}
          onChange={(event) => update({ description: event.target.value })}
        />
      </label>
    </fieldset>
  );
}

export function CompositionVersionEditor({
  value,
  compositionId,
  versions,
  publications,
  change,
  remove,
}: {
  value: VersionInput;
  compositionId?: number;
  versions: VersionInput[];
  publications: CompositionMemberInput[];
  change: (version: VersionInput) => void;
  remove: () => void;
}) {
  const { t } = useTranslation('compositions');
  const update = (patch: Partial<VersionInput>) => change({ ...value, ...patch });
  const updateCredit = (index: number, patch: Partial<VersionInput['contributors'][number]>) =>
    update({
      contributors: value.contributors.map((credit, i) =>
        i === index ? { ...credit, ...patch } : credit,
      ),
    });
  const moveCredit = (index: number, to: number) => {
    const contributors = [...value.contributors];
    [contributors[index], contributors[to]] = [contributors[to], contributors[index]];
    update({ contributors });
  };
  const updateSource = (index: number, patch: Partial<VersionInput['sources'][number]>) =>
    update({
      sources: value.sources.map((source, i) => (i === index ? { ...source, ...patch } : source)),
    });
  const referenced =
    publications.some((p) => p.version_key === value.key) ||
    versions.some((v) => v.sources.some((source) => source.version_key === value.key));
  return (
    <fieldset className="composition-fields">
      <legend>{versionName(value, versions, t)}</legend>
      {compositionId && value.id && (
        <Link to={newElectronicEditionPath(compositionId, value.id)} target="_blank" rel="noopener">
          {t('version.prepare')}
        </Link>
      )}
      <div className="catalog-controls">
        <label>
          {t('version.title')}
          <input
            value={value.title}
            maxLength={500}
            onChange={(e) => update({ title: e.target.value })}
          />
        </label>
        <label>
          {t('version.language')}
          <input
            value={value.language}
            placeholder="ru"
            required
            onChange={(e) => update({ language: e.target.value })}
          />
        </label>
        <label>
          {t('version.type')}
          <select
            value={value.kind}
            onChange={(e) => update({ kind: e.target.value as VersionInput['kind'] })}
          >
            {Object.keys(versionKinds).map((kind) => (
              <option value={kind} key={kind}>
                {t(`version.kind.${kind}`)}
              </option>
            ))}
          </select>
        </label>
        <label>
          {t('version.editionLabel')}
          <input
            value={value.edition_label}
            maxLength={300}
            onChange={(e) => update({ edition_label: e.target.value })}
          />
        </label>
        <label className="composition-confirm">
          <input
            type="checkbox"
            checked={value.in_house}
            onChange={(e) => update({ in_house: e.target.checked })}
          />
          {t('version.inHouse')}
        </label>
      </div>
      {value.inherited_metadata && (
        <label className="composition-confirm">
          <input
            type="checkbox"
            checked={!!value.confirm_metadata}
            onChange={(event) => update({ confirm_metadata: event.target.checked })}
          />
          {t('version.checked')}
        </label>
      )}
      {value.contributors.map((credit, index) => (
        <fieldset className="composition-fields" key={index}>
          <legend>
            {t('version.contributor')}
            {index + 1}
          </legend>
          <div className="catalog-controls">
            <label>
              {t('version.role')}
              <select
                value={credit.role}
                onChange={(e) =>
                  updateCredit(index, { role: e.target.value as typeof credit.role })
                }
              >
                <option value="translator">{t('version.translator')}</option>
                <option value="editor">{t('version.editor')}</option>
              </select>
            </label>
            <label>
              {t('version.printed')}
              <input
                value={credit.printed}
                maxLength={300}
                required
                onChange={(e) => updateCredit(index, { printed: e.target.value })}
              />
            </label>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              disabled={index === 0}
              onClick={() => moveCredit(index, index - 1)}
            >
              {t('version.up')}
            </button>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              disabled={index === value.contributors.length - 1}
              onClick={() => moveCredit(index, index + 1)}
            >
              {t('version.down')}
            </button>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() =>
                update({ contributors: value.contributors.filter((_, i) => i !== index) })
              }
            >
              {t('version.removeContributor')}
            </button>
          </div>
          <PersonPicker
            key={`${credit.person_id ?? ''}-${index}`}
            index={index + 1}
            personId={credit.person_id ?? null}
            personName={credit.printed}
            personSlug=""
            onChange={(person) => updateCredit(index, { person_id: person?.id })}
          />
        </fieldset>
      ))}
      {value.sources.map((source, index) => (
        <fieldset className="composition-fields" key={index}>
          <legend>
            {t('version.source')}
            {index + 1}
          </legend>
          <div className="catalog-controls">
            <label>
              {t('version.sourceVersion')}
              <select
                value={source.version_key ?? ''}
                onChange={(e) =>
                  updateSource(index, {
                    version_key: e.target.value || undefined,
                    chapter_id: undefined,
                    chapter_missing: undefined,
                  })
                }
              >
                <option value="">{t('version.citation')}</option>
                {versions
                  .filter((v) => v.key !== value.key)
                  .map((v) => (
                    <option value={v.key} key={v.key}>
                      {versionName(v, versions, t)}
                    </option>
                  ))}
              </select>
            </label>
            {source.version_key && (
              <label>
                {t('version.sourcePublication')}
                <select
                  value={source.chapter_id ?? ''}
                  onChange={(e) =>
                    updateSource(index, {
                      chapter_id: Number(e.target.value) || undefined,
                      chapter_missing: undefined,
                    })
                  }
                >
                  <option value="">{t('version.anyPublication')}</option>
                  {publications
                    .filter((p) => p.version_key === source.version_key)
                    .map((p) => (
                      <option key={p.chapter_id} value={p.chapter_id}>
                        {t('version.sourceChapter', {
                          title: p.checked.title,
                          number: p.chapter_id,
                        })}
                      </option>
                    ))}
                </select>
              </label>
            )}
            <label>
              {t('version.citation')}
              <input
                value={source.citation ?? ''}
                required={!source.version_key}
                maxLength={4000}
                onChange={(e) => updateSource(index, { citation: e.target.value })}
              />
            </label>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => update({ sources: value.sources.filter((_, i) => i !== index) })}
            >
              {t('version.deleteSource')}
            </button>
          </div>
          {source.chapter_missing && (
            <p>
              {t('version.sourceDeleted')}{' '}
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => updateSource(index, { chapter_missing: undefined })}
              >
                {t('version.wholeVersion')}
              </button>
            </p>
          )}
        </fieldset>
      ))}
      <div className="catalog-controls">
        <button
          type="button"
          className="btn btn-secondary btn-sm"
          onClick={() =>
            update({ contributors: [...value.contributors, { role: 'translator', printed: '' }] })
          }
        >
          {t('version.addContributor')}
        </button>
        <button
          type="button"
          className="btn btn-secondary btn-sm"
          onClick={() => update({ sources: [...value.sources, {}] })}
        >
          {t('version.addSource')}
        </button>
        <button
          type="button"
          className="btn btn-secondary btn-sm"
          disabled={referenced}
          onClick={remove}
        >
          {t('version.delete')}
        </button>
      </div>
      {referenced && <p>{t('version.deleteHint')}</p>}
    </fieldset>
  );
}
