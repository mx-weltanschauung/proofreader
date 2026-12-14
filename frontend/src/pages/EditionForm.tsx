import { useEffect, useState } from 'react';
import { useParams, useNavigate, Link } from 'react-router-dom';
import toast from 'react-hot-toast';
import { editionsApi } from '../services/api';
import { useShelfGroupOptions } from '../hooks/useShelfGroupOptions';
import { ShelfGroupField } from '../components/ShelfGroupField';
import { apiErrorMessage } from '../utils/apiError';
import { slugify } from '../utils/slugify';
import { PersonPicker } from '../components/PersonPicker';
import type { PersonLink } from '../types';
import { authorPath, numericId, editionPath } from '../utils/paths';
import './EditionForm.css';

export const EditionForm: React.FC = () => {
  // idParam — сырой сегмент адреса; id — разобранный номер для вызовов API.
  // Ссылки/навигация ниже (backHref, navigate после сохранения) строятся
  // построителем editionPath из id и url_slug ответа сервера, а не из
  // сырого idParam.
  const { id: idParam } = useParams<{ id?: string }>();
  const id = numericId(idParam);
  const navigate = useNavigate();
  // isEditMode выводится из РАЗОБРАННОГО id, а не из сырого idParam: ветка
  // отправки (handleSubmit) тоже смотрит на id, и оба признака обязаны идти
  // из одного источника. На битом сегменте (/editions/xyz/edit) idParam
  // задан, а id — null; такой адрес получает отдельный экран отказа ниже, а
  // не тихо становится «Новое собрание» (и раньше вдобавок вечно висел на
  // «Загрузка…», потому что загрузчик выходил раньше setIsLoading(false)).
  const isEditMode = id !== null;

  const [title, setTitle] = useState('');
  const [slug, setSlug] = useState('');
  // Отдельный слаг для адресов (url_slug) — рядом с существующим `slug`,
  // который остаётся ключом журнала публикации и не переименовывается.
  const [urlSlug, setUrlSlug] = useState('');
  const [description, setDescription] = useState('');
  // Условная нумерация томов: номер только ставит книги по порядку на полке,
  // читателю он не печатается (utils/shownVolume.ts). Флажок, а не выбор из
  // двух: второе значение — обычная печатная нумерация.
  const [orderOnly, setOrderOnly] = useState(false);
  // План собрания строкой поля ввода: пусто — плана нет. Форма обязана
  // загрузить его и отослать обратно: PUT /editions пишет поле как пришло, и
  // форма, не знавшая о нём, стирала план при любом сохранении.
  const [volumesPlanned, setVolumesPlanned] = useState('');
  const [authors, setAuthors] = useState<PersonLink[]>([]);
  const [authorsEdited, setAuthorsEdited] = useState(false);
  const [shelfGroup, setShelfGroup] = useState('');
  const shelfGroupOptions = useShelfGroupOptions();
  // Подсказка слага живёт только до первой ручной правки: иначе набор
  // названия затирал бы осознанно выбранный слаг.
  const [slugTouched, setSlugTouched] = useState(false);
  const [isLoading, setIsLoading] = useState(isEditMode);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (id === null) return;

    const load = async () => {
      try {
        const response = await editionsApi.get(id);
        setTitle(response.data.title);
        setSlug(response.data.slug);
        setUrlSlug(response.data.url_slug ?? '');
        setDescription(response.data.description);
        setOrderOnly(response.data.volume_numbering === 'order');
        setVolumesPlanned(response.data.volumes_planned?.toString() ?? '');
        setShelfGroup(response.data.shelf_group ?? '');
        setAuthors(response.data.authors ?? []);
        setAuthorsEdited(false);
        // Существующий слаг менять подсказкой нельзя ни при каких правках.
        setSlugTouched(true);
      } catch (err: unknown) {
        setError(apiErrorMessage(err, 'Не удалось загрузить собрание'));
      } finally {
        setIsLoading(false);
      }
    };

    // Загрузчик забирает свои ошибки во внутреннем catch и не реджектится,
    // поэтому промис здесь честно отбрасывается, а не проглатывается.
    void load();
  }, [id]);

  const handleTitleChange = (value: string) => {
    setTitle(value);
    if (!slugTouched) setSlug(slugify(value));
  };

  const editAuthors = (next: PersonLink[]) => {
    setAuthors(next);
    setAuthorsEdited(true);
  };

  const moveAuthor = (index: number, step: number) => {
    const next = authors.slice();
    [next[index], next[index + step]] = [next[index + step], next[index]];
    editAuthors(next);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    if (!title.trim() || !slug.trim()) {
      setError('Название и слаг обязательны');
      return;
    }

    // Дробь и ноль до сюда не доходят: их не пропускает само поле (min; шаг
    // числового поля по умолчанию — 1).
    const planned = volumesPlanned.trim() === '' ? null : Number(volumesPlanned);

    setError('');
    setIsSaving(true);

    const payload = {
      title: title.trim(),
      slug: slug.trim(),
      url_slug: urlSlug.trim(),
      description,
      volume_numbering: orderOnly ? ('order' as const) : ('printed' as const),
      volumes_planned: planned,
      shelf_group: shelfGroup.trim(),
      ...(authorsEdited ? { author_ids: authors.map(({ id }) => id) } : {}),
    };

    try {
      if (id !== null) {
        const updated = await editionsApi.update(id, payload);
        toast.success('Собрание сохранено');
        navigate(editionPath(updated.data));
      } else {
        const created = await editionsApi.create(payload);
        toast.success('Собрание создано');
        navigate(editionPath(created.data));
      }
    } catch (err: unknown) {
      setError(apiErrorMessage(err, 'Не удалось сохранить собрание'));
    } finally {
      setIsSaving(false);
    }
  };

  if (isLoading) {
    return <div className="loading-state">Загрузка…</div>;
  }

  // Сегмент id в адресе есть, но numericId его не разобрал (битый номер).
  // Показываем отказ вместо формы: иначе isEditMode тихо стал бы false, и
  // экран превратился бы в «Новое собрание» вместо честного «не найдено».
  if (idParam && id === null) {
    return (
      <div className="error-state">
        <div>Собрание не найдено</div>
        <Link to="/" className="back-link">
          ← В читальню
        </Link>
      </div>
    );
  }

  // Отмена и «назад» ведут туда, откуда по смыслу пришли: у новой карточки
  // ещё нет собственного адреса, поэтому обе — на главную; у правки — на
  // страницу собрания, которое правят.
  const backHref = id !== null ? editionPath({ id, url_slug: urlSlug }) : '/';
  const backLabel = isEditMode ? '← К собранию' : '← В читальню';

  return (
    <div className="edition-form-container">
      <Link to={backHref} className="back-link">
        {backLabel}
      </Link>

      <div className="edition-form-card">
        <h1>{isEditMode ? 'Правка собрания' : 'Новое собрание'}</h1>

        {error && <div className="error-message">{error}</div>}

        <form onSubmit={(e) => void handleSubmit(e)} className="edition-form">
          <div className="form-group">
            <label htmlFor="edition-title">
              Название <span className="required">*</span>
            </label>
            <input
              id="edition-title"
              type="text"
              value={title}
              onChange={(e) => handleTitleChange(e.target.value)}
              placeholder="Сочинения, 2-е изд."
              required
            />
          </div>

          <div className="form-group">
            <label htmlFor="edition-slug">
              Слаг <span className="required">*</span>
            </label>
            <input
              id="edition-slug"
              type="text"
              value={slug}
              onChange={(e) => {
                setSlugTouched(true);
                setSlug(e.target.value);
              }}
              placeholder="mae-2"
              required
            />
            <p className="form-help-text">Сервер слаг не генерирует и пустой не принимает.</p>
          </div>

          <div className="form-group">
            <label htmlFor="url_slug">Слаг для адресов</label>
            <input
              id="url_slug"
              type="text"
              value={urlSlug}
              onChange={(e) => setUrlSlug(e.target.value)}
              placeholder="lenin"
            />
            <p className="form-help-text">
              Отдельно от слага выше: тот остаётся ключом журнала публикации и не меняется этим
              полем.
            </p>
          </div>

          <fieldset className="form-group edition-authors">
            <legend>Авторы собрания</legend>
            {authors.length > 0 && (
              <ol>
                {authors.map((author, index) => (
                  <li key={author.id}>
                    <Link to={authorPath(author)}>{author.name}</Link>
                    <div className="edition-author-actions">
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        disabled={index === 0}
                        aria-label={`Выше: ${author.name}`}
                        onClick={() => moveAuthor(index, -1)}
                      >
                        ↑
                      </button>
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        disabled={index === authors.length - 1}
                        aria-label={`Ниже: ${author.name}`}
                        onClick={() => moveAuthor(index, 1)}
                      >
                        ↓
                      </button>
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        aria-label={`Убрать: ${author.name}`}
                        onClick={() => editAuthors(authors.filter(({ id }) => id !== author.id))}
                      >
                        Убрать
                      </button>
                    </div>
                  </li>
                ))}
              </ol>
            )}
            <PersonPicker
              key={authors.length}
              index={authors.length + 1}
              personId={null}
              personName=""
              personSlug=""
              onChange={(person) => {
                if (person && !authors.some(({ id }) => id === person.id))
                  editAuthors([...authors, person]);
              }}
            />
          </fieldset>

          <div className="form-group">
            <label htmlFor="edition-description">Описание</label>
            <textarea
              id="edition-description"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              rows={3}
            />
          </div>

          <div className="form-group">
            <label htmlFor="edition-volumes-planned">Томов по плану</label>
            <input
              id="edition-volumes-planned"
              type="number"
              min={1}
              value={volumesPlanned}
              onChange={(e) => setVolumesPlanned(e.target.value)}
            />
            <p className="form-help-text">
              Сколько томов в собрании всего, включая ещё не залитые: полка пишет «45 из 55». Пусто
              — плана нет.
            </p>
          </div>

          <ShelfGroupField
            id="edition-shelf-group"
            value={shelfGroup}
            onChange={setShelfGroup}
            options={shelfGroupOptions}
          />

          <div className="form-group">
            <label className="edition-form-checkbox" htmlFor="edition-order-only">
              <input
                id="edition-order-only"
                type="checkbox"
                checked={orderOnly}
                onChange={(e) => setOrderOnly(e.target.checked)}
              />
              Нумерация томов условная
            </label>
            <p className="form-help-text">
              Номер тома только ставит книги по порядку на полке: у книг собрания нет общей печатной
              нумерации. Читателю номер не показывается — ни в цитате, ни в подписях тома, ни в
              выгрузках.
            </p>
          </div>

          <div className="form-actions">
            <button
              type="button"
              onClick={() => navigate(backHref)}
              className="cancel-button"
              disabled={isSaving}
            >
              Отмена
            </button>
            <button type="submit" className="submit-button" disabled={isSaving}>
              {isSaving ? 'Сохранение…' : isEditMode ? 'Сохранить' : 'Создать'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
