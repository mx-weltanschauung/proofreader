import { useTranslation } from 'react-i18next';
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
  const { t } = useTranslation('editor');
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
  const [failure, setFailure] = useState<{ key: string; cause?: unknown } | null>(null);
  const error = failure ? apiErrorMessage(failure.cause, t(failure.key)) : '';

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
        setFailure({ key: 'edition.loadFailed', cause: err });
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
      setFailure({ key: 'edition.required' });
      return;
    }

    // Дробь и ноль до сюда не доходят: их не пропускает само поле (min; шаг
    // числового поля по умолчанию — 1).
    const planned = volumesPlanned.trim() === '' ? null : Number(volumesPlanned);

    setFailure(null);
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
        toast.success(t('edition.saved'));
        navigate(editionPath(updated.data));
      } else {
        const created = await editionsApi.create(payload);
        toast.success(t('edition.created'));
        navigate(editionPath(created.data));
      }
    } catch (err: unknown) {
      setFailure({ key: 'edition.saveFailed', cause: err });
    } finally {
      setIsSaving(false);
    }
  };

  if (isLoading) {
    return <div className="loading-state">{t('common:loading.route')}</div>;
  }

  // Сегмент id в адресе есть, но numericId его не разобрал (битый номер).
  // Показываем отказ вместо формы: иначе isEditMode тихо стал бы false, и
  // экран превратился бы в «Новое собрание» вместо честного «не найдено».
  if (idParam && id === null) {
    return (
      <div className="error-state">
        <div>{t('edition.notFound')}</div>
        <Link to="/" className="back-link">
          {t('edition.backHome')}
        </Link>
      </div>
    );
  }

  // Отмена и «назад» ведут туда, откуда по смыслу пришли: у новой карточки
  // ещё нет собственного адреса, поэтому обе — на главную; у правки — на
  // страницу собрания, которое правят.
  const backHref = id !== null ? editionPath({ id, url_slug: urlSlug }) : '/';
  const backLabel = isEditMode ? t('edition.back') : t('edition.backHome');

  return (
    <div className="edition-form-container">
      <Link to={backHref} className="back-link">
        {backLabel}
      </Link>

      <div className="edition-form-card">
        <h1>{isEditMode ? t('edition.edit') : t('edition.new')}</h1>

        {error && <div className="error-message">{error}</div>}

        <form onSubmit={(e) => void handleSubmit(e)} className="edition-form">
          <div className="form-group">
            <label htmlFor="edition-title">
              {t('edition.title')} <span className="required">*</span>
            </label>
            <input
              id="edition-title"
              type="text"
              value={title}
              onChange={(e) => handleTitleChange(e.target.value)}
              placeholder={t('edition.example')}
              required
            />
          </div>

          <div className="form-group">
            <label htmlFor="edition-slug">
              {t('edition.slug')} <span className="required">*</span>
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
            <p className="form-help-text">{t('edition.slugHelp')}</p>
          </div>

          <div className="form-group">
            <label htmlFor="url_slug">{t('edition.urlSlug')}</label>
            <input
              id="url_slug"
              type="text"
              value={urlSlug}
              onChange={(e) => setUrlSlug(e.target.value)}
              placeholder="lenin"
            />
            <p className="form-help-text">{t('edition.urlHelp')}</p>
          </div>

          <fieldset className="form-group edition-authors">
            <legend>{t('edition.authors')}</legend>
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
                        aria-label={t('form.moveUp', { name: author.name })}
                        onClick={() => moveAuthor(index, -1)}
                      >
                        ↑
                      </button>
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        disabled={index === authors.length - 1}
                        aria-label={t('form.moveDown', { name: author.name })}
                        onClick={() => moveAuthor(index, 1)}
                      >
                        ↓
                      </button>
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        aria-label={t('form.removeNamed', { name: author.name })}
                        onClick={() => editAuthors(authors.filter(({ id }) => id !== author.id))}
                      >
                        {t('form.remove')}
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
            <label htmlFor="edition-description">{t('form.description')}</label>
            <textarea
              id="edition-description"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              rows={3}
            />
          </div>

          <div className="form-group">
            <label htmlFor="edition-volumes-planned">{t('edition.planned')}</label>
            <input
              id="edition-volumes-planned"
              type="number"
              min={1}
              value={volumesPlanned}
              onChange={(e) => setVolumesPlanned(e.target.value)}
            />
            <p className="form-help-text">{t('edition.plannedHelp')}</p>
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
              {t('edition.orderOnly')}
            </label>
            <p className="form-help-text">{t('edition.orderOnlyHelp')}</p>
          </div>

          <div className="form-actions">
            <button
              type="button"
              onClick={() => navigate(backHref)}
              className="cancel-button"
              disabled={isSaving}
            >
              {t('work.cancel')}
            </button>
            <button type="submit" className="submit-button" disabled={isSaving}>
              {isSaving ? t('work.saving') : isEditMode ? t('work.save') : t('form.create')}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
