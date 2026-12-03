import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { HELP_STATES, helpApi, helpPath } from '../../services/help';
import type {
  HelpAction,
  HelpOffer,
  HelpPart,
  HelpRequest,
  HelpSuggestionOption,
} from '../../services/help';
import { apiErrorMessage } from '../../utils/apiError';
import { printedFolio } from '../../utils/folio';
import { pageRange } from '../../utils/pageRange';
import { pageRangePath } from '../../utils/paths';

export type ActOnHelp = (part: HelpPart, action: HelpAction) => Promise<boolean>;

function SuggestionSelect({ request, part }: { request: HelpRequest; part: HelpPart }) {
  const [rows, setRows] = useState<HelpSuggestionOption[]>();
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const { data } = await helpApi.suggestionOptions(request.id, part.id);
        if (active) setRows(data);
      } catch (err) {
        if (active) setError(apiErrorMessage(err, 'Не удалось загрузить ваши правки'));
      }
    })();
    return () => {
      active = false;
    };
  }, [request.id, part.id]);
  return (
    <label>
      <span id={`help-suggestion-label-${part.id}`}>Предложенная правка</span>
      <select
        aria-labelledby={`help-suggestion-label-${part.id}`}
        name="suggestion"
        required
        defaultValue=""
      >
        <option value="" disabled>
          Выберите свою правку
        </option>
        {rows?.map((row) => (
          <option value={row.id} key={row.id}>
            С. {printedFolio(row.page_number, request) ?? row.page_number}
            {row.note ? ` · ${row.note.slice(0, 100)}` : ''}
          </option>
        ))}
      </select>
      <span className="help-meta">
        {error ||
          (rows?.length === 0
            ? 'Откройте нужную страницу материала и выберите «Предложить правку»'
            : 'Используйте правку, которую уже отправили редакции')}
      </span>
    </label>
  );
}

function ResultForm({
  request,
  part,
  offer,
  busy,
  onAct,
}: {
  request: HelpRequest;
  part: HelpPart;
  offer: HelpOffer;
  busy: boolean;
  onAct: ActOnHelp;
}) {
  const [withSuggestion, setWithSuggestion] = useState(Boolean(offer.suggestion));
  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const suggestion = Number(data.get('suggestion'));
    await onAct(part, {
      action: 'submit',
      body: String(data.get('result') ?? ''),
      ...(suggestion ? { suggestion_id: suggestion } : {}),
      ...(request.kind === 'source'
        ? {
            source: String(data.get('source') ?? ''),
            printed_page: String(data.get('printed_page') ?? ''),
          }
        : {}),
    });
  }
  return (
    <form className="help-form" onSubmit={(event) => void submit(event)}>
      {request.kind === 'proofread' && (
        <label>
          <span id={`help-outcome-label-${part.id}`}>Итог вычитки</span>
          <select
            aria-labelledby={`help-outcome-label-${part.id}`}
            value={withSuggestion ? 'suggestion' : 'clean'}
            onChange={(event) => setWithSuggestion(event.target.value === 'suggestion')}
          >
            <option value="clean">Расхождений нет</option>
            <option value="suggestion">Предложена правка</option>
          </select>
        </label>
      )}
      {withSuggestion && <SuggestionSelect request={request} part={part} />}
      {request.kind === 'source' && (
        <>
          <label>
            Ссылка на источник
            <input name="source" maxLength={2048} defaultValue={offer.source} required />
          </label>
          <label>
            Печатная страница
            <input name="printed_page" maxLength={80} defaultValue={offer.printed_page} required />
          </label>
        </>
      )}
      <label>
        <span id={`help-result-label-${part.id}`}>Что сделано</span>
        <textarea
          aria-labelledby={`help-result-label-${part.id}`}
          name="result"
          rows={3}
          maxLength={4000}
          defaultValue={offer.result}
          required
        />
      </label>
      <div>
        <button className="btn btn-primary btn-sm" disabled={busy}>
          Передать результат
        </button>
      </div>
    </form>
  );
}

function OfferDetails({
  request,
  part,
  offer,
}: {
  request: HelpRequest;
  part: HelpPart;
  offer: HelpOffer;
}) {
  return (
    <>
      {offer.clarification && (
        <p className="help-text">
          <strong>Уточнение автора.</strong> {offer.clarification}
        </p>
      )}
      {offer.result && (
        <p className="help-text">
          <strong>Результат.</strong> {offer.result}
        </p>
      )}
      {offer.suggestion && (
        <p>
          <Link to={`${helpPath(request.id)}/parts/${part.id}/offers/${offer.id}/suggestion`}>
            Открыть предложенную правку
          </Link>
        </p>
      )}
      {offer.printed_page && (
        <p className="help-line">
          {offer.source?.startsWith('/') ? (
            <Link to={offer.source}>Открыть источник</Link>
          ) : offer.source ? (
            <a href={offer.source} rel="noreferrer">
              Открыть источник
            </a>
          ) : (
            <span>Источник больше недоступен</span>
          )}
          <span>Печатная страница {offer.printed_page}</span>
        </p>
      )}
    </>
  );
}

function TextAction({
  part,
  action,
  label,
  button,
  busy,
  onAct,
}: {
  part: HelpPart;
  action: 'offer' | 'clarify';
  label: string;
  button: string;
  busy: boolean;
  onAct: ActOnHelp;
}) {
  return (
    <form
      className="help-form"
      onSubmit={(event) => {
        event.preventDefault();
        const body = String(new FormData(event.currentTarget).get('body') ?? '');
        void onAct(part, { action, body });
      }}
    >
      <label>
        {label}
        <textarea name="body" required maxLength={4000} rows={3} />
      </label>
      <div>
        <button className="btn btn-primary btn-sm" disabled={busy}>
          {button}
        </button>
      </div>
    </form>
  );
}

export function HelpPartCard({
  request,
  part,
  signedIn,
  busy,
  error,
  onAct,
}: {
  request: HelpRequest;
  part: HelpPart;
  signedIn: boolean;
  busy: boolean;
  error: string;
  onAct: ActOnHelp;
}) {
  const [showOffer, setShowOffer] = useState(false);
  const [showClarification, setShowClarification] = useState(false);
  const offers = part.offers ?? [];
  const mine = offers.find((offer) => offer.mine);
  const state = part.state;
  const isExecutor = Boolean(mine && mine.id === part.selected_id);
  const canSend = isExecutor && (state === 'assigned' || state === 'clarify');
  const canWithdraw = isExecutor && ['assigned', 'clarify', 'submitted'].includes(state);
  const needsDecision = request.is_author && state === 'submitted';
  const work = Number(request.material?.split('/')[2]);
  const hasRange = part.start !== undefined && part.end !== undefined;
  const firstFolio = part.start === undefined ? null : printedFolio(part.start, request);
  const lastFolio = part.end === undefined ? null : printedFolio(part.end, request);
  return (
    <section
      className="help-card"
      id={`help-part-${part.id}`}
      aria-labelledby={`help-part-title-${part.id}`}
    >
      <h2 id={`help-part-title-${part.id}`}>
        {hasRange ? (
          <Link
            to={pageRangePath(
              { id: work },
              part.start === part.end ? String(part.start) : `${part.start}-${part.end}`,
            )}
          >
            {firstFolio && lastFolio
              ? `С. ${firstFolio === lastFolio ? firstFolio : `${firstFolio}–${lastFolio}`}`
              : `Полосы ${pageRange(part.start!, part.end!)}`}
          </Link>
        ) : (
          'Ход работы'
        )}
      </h2>
      <p className="help-line">
        <strong>{HELP_STATES[state]}</strong>
        {part.assignee && <span>Исполнитель: {part.assignee}</span>}
      </p>
      {request.is_author && offers.length > 0 && <h3>Отклики</h3>}
      {offers.map((offer) => (
        <div className="help-offer" key={offer.id}>
          <div className="help-line">
            <strong>{offer.mine ? 'Ваш отклик' : offer.author}</strong>
            {offer.withdrawn
              ? 'Отказался'
              : offer.id === part.selected_id
                ? 'Выбран'
                : part.state === 'open'
                  ? 'Ждёт выбора'
                  : ''}
          </div>
          <p className="help-text">{offer.body}</p>
          <OfferDetails request={request} part={part} offer={offer} />
          {request.is_author && state === 'open' && !offer.withdrawn && (
            <button
              className="btn btn-primary btn-sm"
              disabled={busy}
              onClick={() => void onAct(part, { action: 'assign', offer_id: offer.id })}
              aria-label={`Выбрать исполнителя: ${offer.author}`}
            >
              Выбрать исполнителя
            </button>
          )}
        </div>
      ))}
      {signedIn &&
        !request.is_author &&
        !mine &&
        state === 'open' &&
        (showOffer ? (
          <TextAction
            part={part}
            action="offer"
            label="За что вы готовы взяться"
            button="Отправить отклик"
            busy={busy}
            onAct={onAct}
          />
        ) : (
          <button className="btn btn-primary btn-sm" onClick={() => setShowOffer(true)}>
            Откликнуться
          </button>
        ))}
      {request.is_author && state === 'withdrawn' && (
        <button
          className="btn btn-primary btn-sm"
          disabled={busy}
          onClick={() => void onAct(part, { action: 'reopen' })}
        >
          Открыть снова
        </button>
      )}
      {canSend && mine && (
        <ResultForm
          key={part.revision}
          request={request}
          part={part}
          offer={mine}
          busy={busy}
          onAct={onAct}
        />
      )}
      {canWithdraw && (
        <p>
          <button
            className="btn btn-secondary btn-sm"
            disabled={busy}
            onClick={() => void onAct(part, { action: 'withdraw' })}
          >
            Отказаться от работы
          </button>
        </p>
      )}
      {needsDecision && (
        <div className="help-line">
          <button
            className="btn btn-primary btn-sm"
            disabled={busy}
            onClick={() => void onAct(part, { action: 'accept' })}
          >
            Принять результат
          </button>
          {!showClarification && (
            <button
              className="btn btn-secondary btn-sm"
              disabled={busy}
              onClick={() => setShowClarification(true)}
            >
              Попросить уточнение
            </button>
          )}
        </div>
      )}
      {needsDecision && showClarification && (
        <TextAction
          part={part}
          action="clarify"
          label="Что нужно уточнить"
          button="Отправить уточнение"
          busy={busy}
          onAct={async (target, action) => {
            const sent = await onAct(target, action);
            if (sent) setShowClarification(false);
            return sent;
          }}
        />
      )}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
