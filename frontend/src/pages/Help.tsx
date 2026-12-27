import { Trans, useTranslation } from 'react-i18next';
import { Fragment, useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { clearHints } from '../hints/hintsStorage';
import { useHints } from '../contexts/hintsContext';
import { CopyMcpUrl } from '../components/CopyMcpUrl';
import { StaticArchiveSection } from '../components/StaticArchiveSection';
import { useSite } from '../services/site';
import { PAGE_STATUS_MODIFIER, PAGE_STATUS_ORDER } from '../utils/pageStatus';
import { scrollBehavior } from '../utils/motion';
import { pageStatusLabel } from '../utils/pageStatusLabel';
import { SEARCH_HINTS } from '../utils/searchHints';
// Образцы цветов обреза живут в стилях самого обреза; на этой странице
// VolumeScale не смонтирован, поэтому его стили подгружаются явно.
import '../components/VolumeScale.css';
import './Help.css';

/** Значок органа, нарисованный разметкой: снимок экрана протух бы при первой
 *  же правке вёрстки и врал бы молча. */
const Key: React.FC<{ children?: React.ReactNode }> = ({ children }) => (
  <span className="help-key">{children}</span>
);

const HELP_TOPICS = [
  'about',
  'reading',
  'read-later',
  'volume',
  'withheld',
  'search',
  'concepts',
  'meeting-programs',
  'notes',
  'draft-comments',
  'cite',
  'download',
  'offline',
  'opds',
  'audio',
  'ask-ai',
  'mcp',
  'proofread-assist',
  'join',
] as const;

const PROOFREADER_REPOSITORY = 'https://github.com/mx-weltanschauung/proofreader';

export const Help: React.FC = () => {
  const { t } = useTranslation('help');
  const { t: translateCommon } = useTranslation();
  const { supportUrl } = useSite();
  const [reset, setReset] = useState(false);
  const hints = useHints();
  const { hash } = useLocation();

  // Ссылка «Подробнее» ведёт на /help#<id> через <Link> (pushState) — а к
  // фрагменту после pushState браузер сам не прокручивает, это делает только
  // popstate (переход по «назад»/«вперёд» или обычная навигация по адресной
  // строке). Без этого эффекта переход с балкона просто открывает страницу
  // сверху, и читателю приходится искать раздел вручную.
  useEffect(() => {
    if (!hash) return;
    const el = document.getElementById(hash.slice(1));
    el?.scrollIntoView({ behavior: scrollBehavior() });
  }, [hash]);

  const mcpUrl = `${window.location.origin}/mcp`;
  const opdsUrl = `${window.location.origin}/opds`;

  return (
    <article className="help">
      <h1>{t('title')}</h1>

      <nav className="help-toc" aria-label={t('tocLabel')}>
        <h2>{t('tocTitle')}</h2>
        <div className="help-toc-links">
          {HELP_TOPICS.map((id) => (
            <a key={id} href={`#${id}`}>
              {t(`topic.${id}`)}
            </a>
          ))}
          {supportUrl && <a href="#support">{t('topic.support')}</a>}
        </div>
      </nav>

      <section id="about">
        <h2>{t('about.heading')}</h2>
        <p>{t('about.pagination')}</p>
        <p>{t('about.privacy')}</p>
        <p>{t('about.platform')}</p>
        <p>
          <Trans
            t={t}
            i18nKey="about.code"
            components={{
              link1: <a href={PROOFREADER_REPOSITORY} />,
              link2: (
                <a href={`${PROOFREADER_REPOSITORY}/tree/main/internal/database/migrations`} />
              ),
            }}
          />
        </p>
      </section>

      <section id="reading">
        <h2>{t('reading.heading')}</h2>

        <h3 id="page-numbers">
          <Trans t={t} i18nKey="reading.numbersHeading" components={{ key1: <Key /> }} />
        </h3>
        <p>
          <Trans t={t} i18nKey="reading.numbers" components={{ key1: <Key /> }} />
        </p>
        <p>
          <Trans t={t} i18nKey="reading.numberLinks" components={{ key1: <Key /> }} />
        </p>
        <p>
          <Trans t={t} i18nKey="reading.scans" components={{ key1: <Key /> }} />
        </p>

        <h3 id="reading-settings">
          <Trans t={t} i18nKey="reading.settingsHeading" components={{ key1: <Key /> }} />
        </h3>
        <p>{t('reading.settings')}</p>

        <h3 id="reading-stream">{t('reading.streamHeading')}</h3>
        <p>{t('reading.stream')}</p>

        <h3 id="parallel-reading">{t('reading.parallelHeading')}</h3>
        <p>
          <Trans t={t} i18nKey="reading.parallelOpen" components={{ key1: <Key /> }} />
        </p>
        <p>
          <Trans
            t={t}
            i18nKey="reading.parallelDraft"
            components={{ key1: <Key />, key2: <Key /> }}
          />
        </p>
        <p>
          <Trans
            t={t}
            i18nKey="reading.parallelEdit"
            components={{ key1: <Key />, key2: <Key />, key3: <Key />, key4: <Key /> }}
          />
        </p>
        <p>
          <Trans t={t} i18nKey="reading.parallelSave" components={{ key1: <Key /> }} />
        </p>

        <h3 id="scroll-dock-chapter">{t('reading.sectionStartHeading')}</h3>
        <p>{t('reading.sectionStart')}</p>

        <h3 id="toc-drawer">{t('reading.chapterContents')}</h3>
        <p>{t('reading.drawer')}</p>

        <h3>{t('reading.notesAndResume')}</h3>
        <p>{t('reading.resume')}</p>
      </section>

      <section id="read-later">
        <h2>{t('readLater.heading')}</h2>
        <p>
          <Trans t={t} i18nKey="readLater.add" components={{ key1: <Key /> }} />
        </p>
        <p>
          <Trans
            t={t}
            i18nKey="readLater.list"
            components={{ link1: <Link to="/mine" />, link2: <Link to="/mine/read-later" /> }}
          />
        </p>
      </section>

      <section id="volume">
        <h2>{t('volume.heading')}</h2>

        <h3 id="outline-depth">{t('volume.depthHeading')}</h3>
        <p>{t('volume.depth')}</p>

        <h3 id="volume-scale">{t('volume.mapHeading')}</h3>
        <p>
          <Trans t={t} i18nKey="volume.map" components={{ link1: <Link to="/help#withheld" /> }} />
        </p>
        <ul className="help-legend">
          {PAGE_STATUS_ORDER.map((status) => (
            <li key={status}>
              <span
                className={`vol-scale-swatch is-${PAGE_STATUS_MODIFIER[status]}`}
                aria-hidden="true"
              />
              {pageStatusLabel(status, 'legend', translateCommon)}
            </li>
          ))}
        </ul>
        <p>{t('volume.machine')}</p>

        <h3 id="front-matter">{t('volume.frontHeading')}</h3>
        <p>{t('volume.front')}</p>

        <h3>{t('volume.imageHeading')}</h3>
        <p>{t('volume.image')}</p>
      </section>

      <section>
        <h2 id="withheld">{t('withheld.heading')}</h2>
        <p>{t('withheld.reasons')}</p>
        <p>{t('withheld.numbering')}</p>
      </section>

      <section>
        <h2 id="search">{t('search.heading')}</h2>
        <p className="help-action">
          <Trans t={t} i18nKey="search.open" components={{ key1: <Key /> }} />
        </p>
        <p>{t('search.scope')}</p>
        <p>{t('search.forms')}</p>
        <dl className="help-search-syntax">
          {SEARCH_HINTS.map((hint) => (
            <Fragment key={hint.query}>
              <dt lang="ru">{hint.query}</dt>
              <dd>{translateCommon(hint.meaningKey)}</dd>
            </Fragment>
          ))}
        </dl>
        <p>{t('search.length')}</p>
        <p>{t('search.results')}</p>
        <p>{t('search.filters')}</p>
        <p>{t('search.highlight')}</p>
        <h3>{t('search.catalogHeading')}</h3>
        <p>
          <Trans t={t} i18nKey="search.catalog" components={{ link1: <Link to="/catalog" /> }} />
        </p>
        <p>{t('search.translations')}</p>
        <p>{t('search.linkPublications')}</p>
      </section>

      <section id="concepts">
        <h2>{t('concepts.heading')}</h2>
        <p>
          <Trans
            t={t}
            i18nKey="concepts.intro"
            components={{ link1: <Link to="/concepts" />, link2: <Link to="/collections" /> }}
          />
        </p>
      </section>

      <section id="meeting-programs">
        <h2>{t('meetings.heading')}</h2>
        <p>{t('meetings.intro')}</p>
        <ol>
          <li>
            <Trans
              t={t}
              i18nKey="meetings.create"
              components={{ link1: <Link to="/collections" />, link2: <Link to="/mine" /> }}
            />
          </li>
          <li>{t('meetings.arrange')}</li>
          <li>{t('meetings.submit')}</li>
          <li>{t('meetings.share')}</li>
        </ol>
        <p>{t('meetings.withdraw')}</p>
        <h3>{t('meetings.downloadHeading')}</h3>
        <p>
          <Trans t={t} i18nKey="meetings.download" components={{ code1: <code /> }} />
        </p>
        <p>{t('meetings.worksheet')}</p>
        <h3>{t('meetings.editHeading')}</h3>
        <p>{t('meetings.edit')}</p>
      </section>

      <section>
        <h2 id="notes">{t('notes.heading')}</h2>
        <div className="help-choices" aria-label={t('notes.choices')}>
          <div>
            <strong>{t('notes.privateLabel')}</strong>
            <p>{t('notes.privateSummary')}</p>
          </div>
          <div>
            <strong>{t('notes.publicLabel')}</strong>
            <p>{t('notes.publicSummary')}</p>
          </div>
        </div>
        <h3>{t('notes.privateHeading')}</h3>
        <p>{t('notes.create')}</p>
        <p>
          <Trans
            t={t}
            i18nKey="notes.visibility"
            components={{ strong1: <strong />, link2: <Link to="/mine/notes" /> }}
          />
        </p>
        <p>{t('notes.missing')}</p>
        <p>{t('notes.placement')}</p>
        <h3 id="comments">{t('notes.publicHeading')}</h3>
        <p>{t('notes.publish')}</p>
        <p>
          <Trans
            t={t}
            i18nKey="notes.review"
            components={{ link1: <Link to="/mine/comments" /> }}
          />
        </p>
        <p>
          <Trans
            t={t}
            i18nKey="notes.preferences"
            components={{ strong1: <strong />, key2: <Key /> }}
          />
        </p>
        <p>{t('notes.edit')}</p>
        <p>{t('notes.restricted')}</p>
      </section>

      <section id="draft-comments">
        <h2>{t('topic.draft-comments')}</h2>
        <p>{t('draftComments.read')}</p>
        <p>{t('draftComments.write')}</p>
        <p>{t('draftComments.publish')}</p>
      </section>

      {/* Раздел стоит НЕПОСРЕДСТВЕННО перед «Забрать с собой»: граница между
          ними важна для понимания — цитата уносит место в тексте, выгрузка
          уносит том целиком (Help.test.tsx сторожит порядок разделов). */}
      <section>
        <h2 id="cite">{t('cite.heading')}</h2>
        <p>{t('cite.copy')}</p>
        <p>{t('cite.share')}</p>
        <p>{t('cite.highlight')}</p>
        <p>{t('cite.missing')}</p>
        <p>
          <Trans t={t} i18nKey="cite.pageNumbers" components={{ strong1: <strong /> }} />
        </p>
      </section>

      <section>
        <h2 id="download">{t('downloads.heading')}</h2>
        <div className="help-choices help-choices--stacked">
          <div>
            <strong>{t('downloads.singleHeading')}</strong>
            <p>{t('downloads.single')}</p>
          </div>
          <div>
            <strong>{t('downloads.readerHeading')}</strong>
            <p>
              <Trans t={t} i18nKey="downloads.reader" components={{ link1: <a href="#opds" /> }} />
            </p>
          </div>
          <div>
            <strong>{t('downloads.archiveHeading')}</strong>
            <p>
              <Trans
                t={t}
                i18nKey="downloads.archive"
                components={{ link1: <a href="#offline" /> }}
              />
            </p>
          </div>
        </div>
        <p>{t('downloads.pdf')}</p>
      </section>

      <StaticArchiveSection>
        <p>{t('downloads.offlineSearch')}</p>
        <p>{t('downloads.offlineReading')}</p>
      </StaticArchiveSection>

      <section>
        <h2 id="opds">{t('opds.heading')}</h2>
        <p>{t('opds.intro')}</p>
        <p>
          <Trans
            t={t}
            i18nKey="opds.address"
            components={{ code1: <code />, copy2: <CopyMcpUrl url={opdsUrl} /> }}
            values={{ value1: opdsUrl }}
          />
        </p>
        <p>{t('opds.apps')}</p>
        <p>{t('opds.contents')}</p>
      </section>
      <section>
        <h2 id="audio">{t('audio.heading')}</h2>
        <p className="help-action">{t('audio.start')}</p>
        <p>{t('audio.tracks')}</p>
        <p>{t('audio.mainText')}</p>
        <p>{t('audio.narrators')}</p>
        <p>{t('audio.player')}</p>
        <p>{t('audio.playlist')}</p>
        <p>{t('audio.ios')}</p>
      </section>

      <section>
        <h2 id="ask-ai">{t('askAi.heading')}</h2>
        <p className="help-action">
          <Trans t={t} i18nKey="askAi.start" components={{ link1: <a href="#mcp" /> }} />
        </p>
        <p>{t('askAi.chapter')}</p>
        <p>{t('askAi.concept')}</p>
        <p>{t('askAi.longChapter')}</p>
        <p>
          <Trans
            t={t}
            i18nKey="askAi.verify"
            components={{ link1: <a href="#cite" />, link2: <a href="#download" /> }}
          />
        </p>
        <p>
          <Trans t={t} i18nKey="askAi.connectLink" components={{ link1: <a href="#mcp" /> }} />
        </p>
      </section>

      <section>
        <h2 id="mcp">{t('connect.heading')}</h2>
        <p className="help-action">{t('connect.start')}</p>
        <p>
          <Trans t={t} i18nKey="connect.examples" components={{ link1: <a href="#ask-ai" /> }} />
        </p>
        <p>
          <Trans
            t={t}
            i18nKey="connect.address"
            components={{ code1: <code />, copy2: <CopyMcpUrl url={mcpUrl} /> }}
            values={{ value1: mcpUrl }}
          />
        </p>
        <p>
          <Trans t={t} i18nKey="connect.privacy" components={{ link1: <a href="#cite" /> }} />
        </p>
        <h3 id="mcp-claude">Claude</h3>
        <p>{t('connect.claude')}</p>
        <h3 id="mcp-chatgpt">ChatGPT</h3>
        <p>{t('connect.chatgpt')}</p>
        <h3 id="mcp-claude-code">Claude Code</h3>
        <pre>
          <code>claude mcp add --transport http chitalnya {mcpUrl}</code>
        </pre>
      </section>

      <section id="proofread-assist" className="help-proofread">
        <h2>{t('proofread.heading')}</h2>
        <p className="help-proofread-lead">
          <Trans t={t} i18nKey="proofread.start" components={{ strong1: <strong /> }} />
        </p>
        <ol className="help-proofread-steps">
          <li>
            <h3>{t('proofread.openAssistantHeading')}</h3>
            <p>
              <Trans t={t} i18nKey="proofread.openAssistant" components={{ strong1: <strong /> }} />
            </p>
          </li>
          <li>
            <h3>{t('proofread.installHeading')}</h3>
            <p>
              <Trans
                t={t}
                i18nKey="proofread.install"
                components={{
                  link1: (
                    <a
                      href={`${PROOFREADER_REPOSITORY}/actions/workflows/ci.yml?query=branch%3Amain+is%3Asuccess`}
                    />
                  ),
                }}
              />
            </p>
            <p>
              <Trans
                t={t}
                i18nKey="proofread.pair"
                components={{
                  strong1: <strong />,
                  code2: <code />,
                  code3: <code />,
                  code4: <code />,
                  code5: <code />,
                }}
              />
            </p>
          </li>
          <li>
            <h3>{t('proofread.runHeading')}</h3>
            <p>
              <Trans t={t} i18nKey="proofread.taskNumber" components={{ code1: <code /> }} />
            </p>
            <div className="help-proofread-methods">
              <div className="help-proofread-method help-proofread-method--claude">
                <h4>{t('proofread.claudeHeading')}</h4>
                <p>
                  <Trans
                    t={t}
                    i18nKey="proofread.claude"
                    components={{
                      link1: <a href="https://code.claude.com/docs/en/overview" />,
                      code2: <code />,
                    }}
                  />
                </p>
                <pre className="help-proofread-command">
                  <code>{t('proofread.claudeCommand')}</code>
                </pre>
              </div>
              <div className="help-proofread-method">
                <h4>Anthropic API</h4>
                <p>
                  <Trans t={t} i18nKey="proofread.claudeApi" components={{ code1: <code /> }} />
                </p>
                <pre className="help-proofread-command">
                  <code>{t('proofread.claudeApiCommand')}</code>
                </pre>
              </div>
              <div className="help-proofread-method">
                <h4>{t('proofread.codexHeading')}</h4>
                <p>{t('proofread.codex')}</p>
                <pre className="help-proofread-command">
                  <code>{t('proofread.codexCommand')}</code>
                </pre>
              </div>
              <div className="help-proofread-method">
                <h4>{t('proofread.openaiHeading')}</h4>
                <p>
                  <Trans t={t} i18nKey="proofread.openai" components={{ code1: <code /> }} />
                </p>
                <pre className="help-proofread-command">
                  <code>{t('proofread.configureCommand')}</code>
                </pre>
                <pre className="help-proofread-command">
                  <code>{t('proofread.openaiCommand')}</code>
                </pre>
              </div>
              <div className="help-proofread-method">
                <h4>{t('proofread.localHeading')}</h4>
                <p>
                  <Trans
                    t={t}
                    i18nKey="proofread.local"
                    components={{
                      code1: <code />,
                      code2: <code />,
                      code3: <code />,
                      code4: <code />,
                      code5: <code />,
                    }}
                  />
                </p>
                <pre className="help-proofread-command">
                  <code>{t('proofread.localCommand')}</code>
                </pre>
                <p>{t('proofread.scan')}</p>
              </div>
            </div>
            <p className="help-proofread-note">
              <Trans
                t={t}
                i18nKey="proofread.batch"
                components={{ code1: <code />, code2: <code />, code3: <code /> }}
              />
            </p>
          </li>
          <li>
            <h3>{t('proofread.reviewHeading')}</h3>
            <p>
              <Trans t={t} i18nKey="proofread.review" components={{ code1: <code /> }} />
            </p>
            <p>
              <Trans
                t={t}
                i18nKey="proofread.updates"
                components={{
                  link1: (
                    <a href={`${PROOFREADER_REPOSITORY}/tree/main/volunteer/proofread-assist`} />
                  ),
                }}
              />
            </p>
          </li>
        </ol>
      </section>

      <section>
        <h2 id="join">{t('account.heading')}</h2>
        <p>{t('account.signup')}</p>
        <p>{t('account.password')}</p>
        <p>
          <Trans
            t={t}
            i18nKey="account.library"
            components={{
              link1: <Link to="/mine" />,
              link2: <a href="#read-later" />,
              link3: <Link to="/collections" />,
              link4: <a href="#meeting-programs" />,
            }}
          />
        </p>
      </section>

      {supportUrl && (
        <section>
          <h2 id="support">{t('support.heading')}</h2>
          <p>
            <Trans
              t={t}
              i18nKey="support.body"
              components={{
                link1: <a href={supportUrl} target="_blank" rel="noopener noreferrer" />,
              }}
            />
          </p>
        </section>
      )}

      <section className="help-reset">
        <button
          type="button"
          className="btn btn-secondary"
          onClick={() => {
            clearHints();
            // Провайдер читает localStorage один раз, в инициализаторе
            // состояния: очистка ключа сама по себе не освобождает уже
            // усвоенные подсказки в памяти координатора до перезагрузки
            // страницы. reset() — необязательный вызов, потому что useHints()
            // вне провайдера отдаёт null (этот тест рендерит страницу без
            // HintsProvider).
            hints?.reset();
            setReset(true);
          }}
        >
          {t('tips.reset')}
        </button>
        {reset && <p className="help-reset-note">{t('tips.resetDone')}</p>}
      </section>
    </article>
  );
};
