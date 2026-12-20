import { Trans, useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { useDocumentTitle } from '../../hooks/useDocumentTitle';
import '../Help.css';
import './CorpusRelations.css';

function PublicationDiagram() {
  const { t } = useTranslation('adminInstructions');
  return (
    <figure className="corpus-relations-diagram" aria-labelledby="publication-diagram-caption">
      <figcaption id="publication-diagram-caption">{t('diagram.example')}</figcaption>
      <div className="corpus-relations-card">
        <strong>{t('diagram.work')}</strong>
        <code>compositions</code>
      </div>
      <div className="corpus-relations-membership">
        <code>composition_publications</code>
      </div>
      <ol className="corpus-relations-publications" aria-label={t('diagram.publications')}>
        <li>{t('diagram.original')}</li>
        <li>{t('diagram.translation')}</li>
        <li>{t('diagram.edition')}</li>
      </ol>
      <div className="corpus-relations-pair">
        <span>{t('diagram.alignment')}</span>
        <code>translation_alignments</code>
      </div>
      <p>{t('diagram.explanation')}</p>
    </figure>
  );
}

export function CorpusRelations() {
  const { t } = useTranslation('adminInstructions');
  useDocumentTitle(t('corpus.heading'));

  return (
    <article className="help corpus-relations">
      <p>
        <Trans
          t={t}
          i18nKey="corpus.back"
          components={{ link1: <Link to="/admin/instructions" /> }}
        />
      </p>
      <h1>{t('corpus.heading')}</h1>
      <nav className="help-toc" aria-label={t('corpus.nav')}>
        <div className="help-toc-links">
          <a href="#corpus-structure">{t('corpus.structureNav')}</a>
          <a href="#publications-and-translations">{t('corpus.worksNav')}</a>
          <a href="#other-corpus-links">{t('corpus.otherNav')}</a>
        </div>
      </nav>

      <section id="corpus-structure">
        <h2>{t('corpus.structure')}</h2>
        <p>
          <Trans
            t={t}
            i18nKey="corpus.structureBody"
            components={{ code1: <code />, code2: <code /> }}
          />
        </p>
        <table className="corpus-relations-keys">
          <caption>{t('corpus.keys')}</caption>
          <thead>
            <tr>
              <th scope="col">{t('corpus.field')}</th>
              <th scope="col">{t('corpus.target')}</th>
              <th scope="col">{t('corpus.relationship')}</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>
                <code>works.edition_id</code>
              </td>
              <td>
                <code>editions.id</code>
              </td>
              <td>{t('corpus.volumeEdition')}</td>
            </tr>
            <tr>
              <td>
                <code>works.parent_work_id</code>
              </td>
              <td>
                <code>works.id</code>
              </td>
              <td>{t('corpus.volumeSupplement')}</td>
            </tr>
            <tr>
              <td>
                <code>journal_issues.journal_id</code>
              </td>
              <td>
                <code>journals.id</code>
              </td>
              <td>{t('corpus.issueJournal')}</td>
            </tr>
            <tr>
              <td>
                <code>journal_issues.work_id</code>
              </td>
              <td>
                <code>works.id</code>
              </td>
              <td>{t('corpus.issueText')}</td>
            </tr>
            <tr>
              <td>
                <code>chapters.work_id</code>, <code>pages.work_id</code>
              </td>
              <td>
                <code>works.id</code>
              </td>
              <td>{t('corpus.chapterVolume')}</td>
            </tr>
            <tr>
              <td>
                <code>chapters.parent_id</code>
              </td>
              <td>
                <code>chapters.id</code>
              </td>
              <td>{t('corpus.chapterParent')}</td>
            </tr>
          </tbody>
        </table>
        <p>
          <Trans
            t={t}
            i18nKey="corpus.pageBounds"
            components={{ code1: <code />, code2: <code />, code3: <code />, code4: <code /> }}
          />
        </p>
        <p>
          <Trans
            t={t}
            i18nKey="corpus.credits"
            components={{ code1: <code />, code2: <code />, code3: <code />, code4: <code /> }}
          />
        </p>
      </section>

      <section id="publications-and-translations">
        <h2>{t('corpus.works')}</h2>
        <PublicationDiagram />

        <h3>{t('corpus.recordsHeading')}</h3>
        <ul>
          <li>
            <Trans
              t={t}
              i18nKey="corpus.records"
              components={{
                code1: <code />,
                code2: <code />,
                code3: <code />,
                code4: <code />,
                code5: <code />,
              }}
            />
          </li>
          <li>
            <Trans
              t={t}
              i18nKey="corpus.membership"
              components={{
                code1: <code />,
                code2: <code />,
                code3: <code />,
                code4: <code />,
                code5: <code />,
                code6: <code />,
              }}
            />
          </li>
          <li>
            <Trans
              t={t}
              i18nKey="corpus.verification"
              components={{
                code1: <code />,
                code2: <code />,
                code3: <code />,
                code4: <code />,
                link5: <Link to="/admin/compositions" />,
              }}
            />
          </li>
        </ul>

        <h3>{t('corpus.alignmentHeading')}</h3>
        <ul>
          <li>
            <Trans
              t={t}
              i18nKey="corpus.alignment"
              components={{ code1: <code />, code2: <code />, code3: <code />, code4: <code /> }}
            />
          </li>
          <li>
            <Trans
              t={t}
              i18nKey="corpus.locations"
              components={{
                code1: <code />,
                code2: <code />,
                code3: <code />,
                code4: <code />,
                code5: <code />,
                code6: <code />,
              }}
            />
          </li>
          <li>
            <Trans
              t={t}
              i18nKey="corpus.visibleAlignment"
              components={{ link1: <Link to="/admin/instructions" /> }}
            />
          </li>
        </ul>

        <h3>{t('corpus.roomTranslationHeading')}</h3>
        <p>
          <Trans
            t={t}
            i18nKey="corpus.roomTranslation"
            components={{
              code1: <code />,
              code2: <code />,
              code3: <code />,
              code4: <code />,
              code5: <code />,
            }}
          />
        </p>
      </section>

      <section id="other-corpus-links">
        <h2>{t('corpus.other')}</h2>
        <dl className="corpus-relations-types">
          <dt>{t('corpus.otherEditionsHeading')}</dt>
          <dd>
            <Trans
              t={t}
              i18nKey="corpus.otherEditions"
              components={{ code1: <code />, code2: <code />, code3: <code /> }}
            />
          </dd>
          <dt>{t('corpus.collectionHeading')}</dt>
          <dd>
            <Trans
              t={t}
              i18nKey="corpus.collection"
              components={{
                code1: <code />,
                code2: <code />,
                code3: <code />,
                code4: <code />,
                code5: <code />,
              }}
            />
          </dd>
          <dt>{t('corpus.eventHeading')}</dt>
          <dd>
            <Trans
              t={t}
              i18nKey="corpus.event"
              components={{
                code1: <code />,
                code2: <code />,
                code3: <code />,
                code4: <code />,
                code5: <code />,
                code6: <code />,
                code7: <code />,
              }}
            />
          </dd>
          <dt>{t('corpus.referenceHeading')}</dt>
          <dd>
            <Trans
              t={t}
              i18nKey="corpus.reference"
              components={{ code1: <code />, code2: <code />, code3: <code /> }}
            />
          </dd>
          <dt>{t('corpus.indexHeading')}</dt>
          <dd>
            <Trans
              t={t}
              i18nKey="corpus.index"
              components={{ code1: <code />, code2: <code />, code3: <code />, code4: <code /> }}
            />
          </dd>
          <dt>{t('corpus.cutHeading')}</dt>
          <dd>
            <Trans
              t={t}
              i18nKey="corpus.cut"
              components={{
                code1: <code />,
                code2: <code />,
                code3: <code />,
                code4: <code />,
                code5: <code />,
              }}
            />
          </dd>
        </dl>
        <p>{t('corpus.removal')}</p>
      </section>
    </article>
  );
}
