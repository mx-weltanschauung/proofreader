import { Link } from 'react-router-dom';
import { useDocumentTitle } from '../../hooks/useDocumentTitle';
import '../Help.css';
import './CorpusRelations.css';

function PublicationDiagram() {
  return (
    <figure className="corpus-relations-diagram" aria-labelledby="publication-diagram-caption">
      <figcaption id="publication-diagram-caption">Пример с тремя публикациями</figcaption>
      <div className="corpus-relations-card">
        <strong>Карточка произведения</strong>
        <code>compositions</code>
      </div>
      <div className="corpus-relations-membership">
        <code>composition_publications</code>
      </div>
      <ol className="corpus-relations-publications" aria-label="Три публикации в карточке">
        <li>А · Оригинал</li>
        <li>Б · Перевод</li>
        <li>В · Другое издание</li>
      </ol>
      <div className="corpus-relations-pair">
        <span>Соответствие А ↔ Б</span>
        <code>translation_alignments</code>
      </div>
      <p>
        Карточка открывает все три публикации. В&nbsp;оглавлении тома А есть прямой переход
        к&nbsp;Б, а&nbsp;в&nbsp;оглавлении тома Б&nbsp;— к&nbsp;А. Рядом с&nbsp;этими переходами
        видна ссылка «О&nbsp;произведении».
      </p>
    </figure>
  );
}

export function CorpusRelations() {
  useDocumentTitle('Схема связей корпуса');

  return (
    <article className="help corpus-relations">
      <p>
        <Link to="/admin/instructions">← Инструкции для администраторов</Link>
      </p>
      <h1>Схема связей корпуса</h1>
      <nav className="help-toc" aria-label="Разделы схемы">
        <div className="help-toc-links">
          <a href="#corpus-structure">Тома, главы, страницы</a>
          <a href="#publications-and-translations">Произведения и переводы</a>
          <a href="#other-corpus-links">Другие связи</a>
        </div>
      </nav>

      <section id="corpus-structure">
        <h2>Тома, главы, страницы</h2>
        <p>
          <code>works</code> хранит тома, номера журналов и&nbsp;служебные части. Публикация
          в&nbsp;карточке произведения&nbsp;— глава тома или статья журнала. Обе хранятся в&nbsp;
          <code>chapters</code>.
        </p>
        <table className="corpus-relations-keys">
          <caption>Основные внешние ключи</caption>
          <thead>
            <tr>
              <th scope="col">Поле</th>
              <th scope="col">Цель</th>
              <th scope="col">Что связывает</th>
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
              <td>Том с&nbsp;собранием</td>
            </tr>
            <tr>
              <td>
                <code>works.parent_work_id</code>
              </td>
              <td>
                <code>works.id</code>
              </td>
              <td>Служебную часть с&nbsp;томом</td>
            </tr>
            <tr>
              <td>
                <code>journal_issues.journal_id</code>
              </td>
              <td>
                <code>journals.id</code>
              </td>
              <td>Номер с&nbsp;журналом</td>
            </tr>
            <tr>
              <td>
                <code>journal_issues.work_id</code>
              </td>
              <td>
                <code>works.id</code>
              </td>
              <td>Номер с&nbsp;его текстом и&nbsp;оглавлением</td>
            </tr>
            <tr>
              <td>
                <code>chapters.work_id</code>, <code>pages.work_id</code>
              </td>
              <td>
                <code>works.id</code>
              </td>
              <td>Главу и&nbsp;страницу с&nbsp;томом или номером</td>
            </tr>
            <tr>
              <td>
                <code>chapters.parent_id</code>
              </td>
              <td>
                <code>chapters.id</code>
              </td>
              <td>Подглаву с&nbsp;родительской главой</td>
            </tr>
          </tbody>
        </table>
        <p>
          Границы <code>chapters.start_page</code> и&nbsp;<code>chapters.end_page</code> относятся
          к&nbsp;<code>pages.page_number</code> в&nbsp;том же томе. Это внутренние номера страниц.
          Печатный номер для обычной нумерации получается прибавлением{' '}
          <code>works.page_offset</code>.
        </p>
        <p>
          Подписи авторов и&nbsp;переводчиков конкретной главы хранятся в&nbsp;
          <code>article_credits</code>. Поле <code>chapter_id</code> указывает на главу, а&nbsp;
          <code>person_id</code> привязывает подпись к&nbsp;записи в&nbsp;<code>persons</code>.
        </p>
      </section>

      <section id="publications-and-translations">
        <h2>Произведения и переводы</h2>
        <PublicationDiagram />

        <h3>Карточка объединяет публикации</h3>
        <ul>
          <li>
            <code>compositions</code> хранит общее заглавие и&nbsp;дату. В&nbsp;
            <code>composition_authors</code> есть <code>composition_id</code>,{' '}
            <code>person_id</code> из&nbsp;<code>persons</code> и&nbsp;порядок имён.
          </li>
          <li>
            В&nbsp;<code>composition_publications</code> пара <code>composition_id</code> и&nbsp;
            <code>chapter_id</code> привязывает главу к&nbsp;карточке. Глава может входить только
            в&nbsp;одну карточку. В&nbsp;привязке хранятся язык, вид публикации, полнота, переводчик
            и&nbsp;основание сверки. Для карточки подходят содержательные главы тома (
            <code>chapter</code> или <code>story</code>) и&nbsp;главы журнала с&nbsp;
            <code>article_kind</code>.
          </li>
          <li>
            Читатель видит открытые публикации с&nbsp;актуальной сверкой. Снимок для проверки
            хранится в&nbsp;полях <code>checked_work_id</code>, <code>checked_title</code>,{' '}
            <code>checked_start</code> и&nbsp;<code>checked_end</code>. После изменения заглавия,
            тома или границ главы подтвердите привязку заново.{' '}
            <Link to="/admin/compositions">Карточки произведений</Link>.
          </li>
        </ul>

        <h3>Соответствие даёт прямой переход</h3>
        <ul>
          <li>
            Для загруженного издания <code>translations.source_work_id</code> и&nbsp;
            <code>translations.target_work_id</code> задают пару томов. Один перевод может содержать
            несколько соответствий в&nbsp;<code>translation_alignments</code> с&nbsp;общим{' '}
            <code>translation_id</code>.
          </li>
          <li>
            Места задают <code>source_chapter_id</code> и&nbsp;<code>target_chapter_id</code> либо
            пары <code>source_from</code> и&nbsp;<code>source_to</code>, <code>target_from</code>{' '}
            и&nbsp;<code>target_to</code>. Если указана глава, ссылка появляется у&nbsp;неё
            в&nbsp;оглавлении. Если указан диапазон страниц, ссылка появляется в&nbsp;блоке
            «Отдельные страницы» этого тома.
          </li>
          <li>
            Читатель видит соответствия опубликованного перевода между открытыми местами. Для ссылки
            «О&nbsp;произведении» у&nbsp;обеих глав этой пары должна быть одна актуальная карточка.{' '}
            <Link to="/admin/instructions">Как добавить перевод в оглавление</Link>.
          </li>
        </ul>

        <h3>Перевод внутри Читальни</h3>
        <p>
          При <code>translations.target_work_id IS NULL</code> перевод хранится в&nbsp;
          <code>translation_pages</code>. Пара <code>translation_id</code> и&nbsp;
          <code>page_id</code> указывает на перевод конкретной страницы оригинала.{' '}
          <code>translation_chapter_titles</code> хранит перевод заглавия по&nbsp;ID главы. После
          публикации читателю доступны открытые страницы, отмеченные как проверенные.
        </p>
      </section>

      <section id="other-corpus-links">
        <h2>Другие связи</h2>
        <dl className="corpus-relations-types">
          <dt>Две публикации в блоке «Другие издания»</dt>
          <dd>
            <code>publication_editions</code> хранит <code>first_chapter_id</code>,{' '}
            <code>second_chapter_id</code> и&nbsp;основание сверки. Одна строка обслуживает обе
            главы. Если та же цель уже показана в&nbsp;блоке карточки, интерфейс оставляет её там.
          </dd>
          <dt>Оглавление подборки</dt>
          <dd>
            <code>collection_items.collection_id</code> указывает на подборку. <code>kind</code>{' '}
            задаёт тип элемента. Для главы заполнены <code>work_id</code> и&nbsp;
            <code>chapter_id</code>, для тома используется <code>work_id</code>.
          </dd>
          <dt>Повестка события</dt>
          <dd>
            <code>events</code> → <code>event_sections</code> → <code>event_entries</code> →{' '}
            <code>event_targets</code>. Поля <code>kind</code>, <code>work_id</code> и&nbsp;
            <code>chapter_id</code> задают цель главы или тома. Глава получает обратную ссылку
            «Входит в».
          </dd>
          <dt>Ссылка из текста на страницу</dt>
          <dd>
            <code>cross_references</code> хранит исходную страницу в&nbsp;
            <code>source_page_id</code>, место отсылки и&nbsp;печатный адрес. Подтверждённая
            цель&nbsp;— <code>target_page_id</code>. Публичный переход зависит от&nbsp;настройки
            ссылок для собрания и&nbsp;доступности обеих страниц.
          </dd>
          <dt>Предметный указатель</dt>
          <dd>
            <code>index_concept_articles</code> связывает понятие с&nbsp;конкретным собранием.{' '}
            <code>index_references</code> хранит печатные адреса по&nbsp;<code>article_id</code>,
            номеру тома, части тома и&nbsp;границам страниц. <code>index_fragments</code>{' '}
            привязывает вырезку этой ссылки к&nbsp;страницам и&nbsp;смещениям в&nbsp;тексте.
          </dd>
          <dt>Цитата в разборе</dt>
          <dd>
            <code>document_cuts</code> связывает разбор с&nbsp;фрагментом корпуса.{' '}
            <code>document_id</code> указывает на разбор, <code>work_id</code>&nbsp;— на&nbsp;том,
            а&nbsp;<code>start_page_id</code> и&nbsp;<code>end_page_id</code> вместе
            со&nbsp;смещениями задают границы цитаты.
          </dd>
        </dl>
        <p>
          При удалении главы её членство в&nbsp;карточке и&nbsp;соответствия по&nbsp;ID удаляются.
          Строки подборок и&nbsp;повесток сохраняют снимок заглавия. После пересоздания главы
          проверьте, где требуется выбрать её новый ID.
        </p>
      </section>
    </article>
  );
}
