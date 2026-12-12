import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import {
  CompositionMetadata,
  CompositionPublications,
} from '../components/CompositionPublications';
import { useAuth } from '../hooks/useAuth';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { compositionsApi, type Composition } from '../services/compositions';
import { apiErrorStatus } from '../utils/apiError';
import './Search.css';

function CompositionCard({ id }: { id: number }) {
  const [card, setCard] = useState<Composition>();
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  useDocumentTitle(card?.title ?? 'Произведение');

  useEffect(() => {
    const controller = new AbortController();
    void compositionsApi.get(id, controller.signal).then(
      ({ data }) => {
        if (!controller.signal.aborted) setCard(data);
      },
      (err: unknown) => {
        if (!controller.signal.aborted) {
          setError(
            apiErrorStatus(err) === 404 ? 'Карточка недоступна' : 'Не удалось загрузить карточку',
          );
        }
      },
    );
    return () => controller.abort();
  }, [id, attempt]);

  if (error) {
    return (
      <>
        <p role="alert">{error}</p>
        <button
          type="button"
          className="btn btn-secondary"
          onClick={() => {
            setError('');
            setAttempt((n) => n + 1);
          }}
        >
          Повторить запрос
        </button>
      </>
    );
  }
  if (!card) return <p role="status">Загружаем карточку…</p>;
  return (
    <>
      <h1>{card.title}</h1>
      <CompositionMetadata card={card} />
      <h2>Публикации</h2>
      <CompositionPublications publications={card.publications} />
    </>
  );
}

export function CompositionView() {
  const { id } = useParams();
  const { user } = useAuth();
  const number = /^\d+$/.test(id ?? '') ? Number(id) : 0;
  return (
    <main className="search-container">
      {Number.isSafeInteger(number) && number > 0 ? (
        <CompositionCard key={JSON.stringify([number, user?.id, user?.role])} id={number} />
      ) : (
        <p role="alert">Карточка недоступна</p>
      )}
    </main>
  );
}
