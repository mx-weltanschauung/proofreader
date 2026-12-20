import { Trans, useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { useDocumentTitle } from '../../hooks/useDocumentTitle';
import '../Help.css';

export function AdminInstructions() {
  const { t } = useTranslation('adminInstructions');
  const title = t('instructions.heading');
  useDocumentTitle(title);

  return (
    <article className="help">
      <h1>{title}</h1>
      <p>
        <Trans
          t={t}
          i18nKey="instructions.diagram"
          components={{ link1: <Link to="/admin/instructions/corpus-relations" /> }}
        />
      </p>
      <section id="outline-translations" aria-labelledby="outline-translations-title">
        <h2 id="outline-translations-title">{t('instructions.linkHeading')}</h2>
        <p>{t('instructions.precheck')}</p>
        <h3>{t('instructions.interface')}</h3>
        <ol>
          <li>{t('instructions.add')}</li>
          <li>{t('instructions.source')}</li>
          <li>{t('instructions.align')}</li>
          <li>{t('instructions.publish')}</li>
          <li>{t('instructions.check')}</li>
        </ol>
        <p>{t('instructions.publications')}</p>

        <h3>{t('instructions.database')}</h3>
        <dl>
          <dt>
            <code>translations</code>
          </dt>
          <dd>
            <Trans
              t={t}
              i18nKey="instructions.databaseTranslation"
              components={{
                code1: <code />,
                code2: <code />,
                code3: <code />,
                code4: <code />,
                code5: <code />,
                code6: <code />,
              }}
            />
          </dd>
          <dt>
            <code>translation_alignments</code>
          </dt>
          <dd>
            <Trans
              t={t}
              i18nKey="instructions.databaseAlignment"
              components={{
                code1: <code />,
                code2: <code />,
                code3: <code />,
                code4: <code />,
                code5: <code />,
                code6: <code />,
                code7: <code />,
                code8: <code />,
                code9: <code />,
              }}
            />
          </dd>
          <dt>
            <code>composition_publications</code>
          </dt>
          <dd>
            <Trans
              t={t}
              i18nKey="instructions.databaseComposition"
              components={{ code1: <code /> }}
            />
          </dd>
        </dl>
      </section>
    </article>
  );
}
