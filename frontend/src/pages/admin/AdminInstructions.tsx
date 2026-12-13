import { Link } from 'react-router-dom';
import { useDocumentTitle } from '../../hooks/useDocumentTitle';
import '../Help.css';

const title = 'Инструкции для администраторов';

export function AdminInstructions() {
  useDocumentTitle(title);

  return (
    <article className="help">
      <h1>{title}</h1>
      <p>
        <Link to="/admin/instructions/corpus-relations">Схема связей корпуса</Link>
      </p>
      <section id="outline-translations" aria-labelledby="outline-translations-title">
        <h2 id="outline-translations-title">Как связать оригинал и перевод в оглавлении</h2>
        <p>
          Сверьте оригинал и&nbsp;перевод. Для публичных переходов обе главы должны быть открыты.
        </p>
        <h3>В интерфейсе</h3>
        <ol>
          <li>
            На странице тома с&nbsp;оригиналом нажмите «Добавить перевод». Если нужный перевод уже
            создан, откройте у&nbsp;него «Соответствия» и&nbsp;перейдите к&nbsp;шагу 3.
          </li>
          <li>
            В&nbsp;поле «Вид перевода» выберите «Загруженное издание». Укажите адрес или номер тома
            либо выпуска журнала с&nbsp;переводом и&nbsp;нажмите «Найти том». Проверьте язык
            и&nbsp;заглавие, затем нажмите «Создать черновик».
          </li>
          <li>
            В&nbsp;разделе «Соответствия» у&nbsp;оригинала и&nbsp;перевода выберите вариант «Главе»
            в&nbsp;поле «Выбрать по». Укажите обе главы и&nbsp;нажмите «Связать места».
          </li>
          <li>
            Откройте «Настройки перевода», включите «Показывать читателям» и&nbsp;нажмите «Сохранить
            настройки».
          </li>
          <li>
            Откройте оба оглавления без входа. У&nbsp;исходной главы должна появиться ссылка
            на&nbsp;перевод, у&nbsp;переводной&nbsp;— ссылка на&nbsp;оригинал.
          </li>
        </ol>
        <p>
          Для ссылки «О&nbsp;произведении» добавьте обе главы в&nbsp;одну карточку через «Связать
          публикации» на странице главы.
        </p>

        <h3>Записи в базе</h3>
        <dl>
          <dt>
            <code>translations</code>
          </dt>
          <dd>
            Укажите <code>source_work_id</code> для тома с&nbsp;оригиналом и&nbsp;
            <code>target_work_id</code> для тома или выпуска с&nbsp;переводом. Заполните{' '}
            <code>title</code> и&nbsp;<code>language</code> (например, <code>ru</code>). После
            записи соответствий установите <code>published = true</code>.
          </dd>
          <dt>
            <code>translation_alignments</code>
          </dt>
          <dd>
            Укажите <code>translation_id</code> из&nbsp;<code>translations</code> и&nbsp;ID глав
            в&nbsp;<code>source_chapter_id</code> и&nbsp;<code>target_chapter_id</code>. Для пары
            глав поля <code>source_from</code>, <code>source_to</code>, <code>target_from</code>{' '}
            и&nbsp;
            <code>target_to</code> оставьте <code>NULL</code>. Одна запись даёт переходы
            в&nbsp;обоих направлениях.
          </dd>
          <dt>
            <code>composition_publications</code>
          </dt>
          <dd>
            Для ссылки на карточку у обеих глав должен быть общий <code>composition_id</code>.
            Оглавление учитывает актуальные привязки открытых публикаций.
          </dd>
        </dl>
      </section>
    </article>
  );
}
