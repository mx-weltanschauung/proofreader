import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { HELP_STATES, helpApi, helpPath } from '../../services/help';
import type {
  HelpAction,
  HelpHandoffHistory,
  HelpOffer,
  HelpPart,
  HelpRequest,
  HelpSuggestionOption,
} from '../../services/help';
import { apiErrorMessage } from '../../utils/apiError';
import { printedFolio } from '../../utils/folio';
import { pageRange } from '../../utils/pageRange';
import { numericId, pageRangePath } from '../../utils/paths';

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
  const kind = part.kind ?? request.kind;
  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const suggestion = Number(data.get('suggestion'));
    await onAct(part, {
      action: 'submit',
      body: String(data.get('result') ?? ''),
      ...(suggestion ? { suggestion_id: suggestion } : {}),
      ...(kind === 'source'
        ? {
            source: String(data.get('source') ?? ''),
            printed_page: String(data.get('printed_page') ?? ''),
          }
        : {}),
    });
  }
  return (
    <form className="help-form" onSubmit={(event) => void submit(event)}>
      {kind === 'proofread' && (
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
      {kind === 'source' && (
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
          placeholder={kind === 'source' ? 'Название журнала, год и номер' : undefined}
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
          <strong>Уточнение ведущего.</strong> {offer.clarification}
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
      {offer.printed_page && <SourceLink source={offer.source} printedPage={offer.printed_page} />}
    </>
  );
}

function SourceLink({ source, printedPage }: { source?: string; printedPage?: string }) {
  return (
    <p className="help-line">
      {source?.startsWith('/') ? (
        <Link to={source}>Открыть источник</Link>
      ) : source ? (
        <a href={source} rel="noreferrer">
          Открыть источник
        </a>
      ) : (
        <span>Источник больше недоступен</span>
      )}
      {printedPage && <span>Печатная страница {printedPage}</span>}
    </p>
  );
}

function HandoffHistory({ records }: { records: HelpHandoffHistory[] }) {
  return (
    <>
      <h3>Передача работы</h3>
      {records.map((record, index) => (
        <div className="help-handoff" key={index}>
          <p>
            <strong>{record.author}</strong>
          </p>
          <dl className="help-text">
            <dt>Что проверено</dt>
            <dd>{record.checked}</dd>
            <dt>К какому выводу пришли</dt>
            <dd>{record.finding}</dd>
            <dt>Что осталось сделать</dt>
            <dd>{record.remaining}</dd>
          </dl>
          {record.result && (
            <p className="help-text">
              <strong>Ранее переданный результат.</strong> {record.result}
            </p>
          )}
          {record.page && (
            <p>
              <Link to={record.page}>Свериться с{'\u00a0'}открытой полосой</Link>
            </p>
          )}
          {(record.source || record.printed_page) && (
            <SourceLink source={record.source} printedPage={record.printed_page} />
          )}
        </div>
      ))}
    </>
  );
}

function WithdrawForm({
  part,
  busy,
  onAct,
  onCancel,
}: {
  part: HelpPart;
  busy: boolean;
  onAct: ActOnHelp;
  onCancel(): void;
}) {
  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const page = String(data.get('page') ?? '').trim();
    if (
      await onAct(part, {
        action: 'withdraw',
        handoff: {
          checked: String(data.get('checked') ?? '').trim(),
          finding: String(data.get('finding') ?? '').trim(),
          remaining: String(data.get('remaining') ?? '').trim(),
          ...(page ? { page } : {}),
        },
      })
    )
      onCancel();
  }

  return (
    <form className="help-form" onSubmit={(event) => void submit(event)}>
      <label>
        Что успели проверить
        <textarea
          name="checked"
          rows={2}
          maxLength={4000}
          required
          placeholder="Сверил сноски на с. 24–25"
        />
      </label>
      <label>
        К какому выводу пришли
        <textarea name="finding" rows={2} maxLength={4000} required />
      </label>
      <label>
        Что осталось сделать
        <textarea name="remaining" rows={2} maxLength={4000} required />
      </label>
      <label>
        Ссылка на открытую полосу (необязательно)
        <input name="page" maxLength={2048} />
      </label>
      <div className="help-line">
        <button className="btn btn-primary btn-sm" disabled={busy}>
          Передать работу и{'\u00a0'}отказаться
        </button>
        <button className="btn btn-ghost btn-sm" type="button" disabled={busy} onClick={onCancel}>
          Отмена
        </button>
      </div>
    </form>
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
  const [showWithdrawal, setShowWithdrawal] = useState(false);
  const offers = part.offers ?? [];
  const mine = offers.find((offer) => offer.mine);
  const state = part.state;
  const isExecutor = Boolean(mine && mine.id === part.selected_id);
  const active =
    request.moderation_status === 'approved' && !request.is_closed && !request.withdrawn_reason;
  const isLeader = request.is_leader;
  const canSend = active && isExecutor && (state === 'assigned' || state === 'clarify');
  const canWithdraw = active && isExecutor && ['assigned', 'clarify', 'submitted'].includes(state);
  const needsDecision = active && isLeader && state === 'submitted';
  const workMatch = /^\/works\/([^/]+)/.exec(request.material ?? '');
  const work = numericId(workMatch?.[1]);
  const firstFolio = part.start === undefined ? null : printedFolio(part.start, request);
  const lastFolio = part.end === undefined ? null : printedFolio(part.end, request);
  const range =
    part.start !== undefined && part.end !== undefined
      ? firstFolio && lastFolio
        ? `С. ${firstFolio === lastFolio ? firstFolio : `${firstFolio}–${lastFolio}`}`
        : `Полосы ${pageRange(part.start, part.end)}`
      : undefined;
  const rangeLink =
    range && work ? (
      <Link
        to={pageRangePath(
          { id: work },
          part.start === part.end ? String(part.start) : `${part.start}-${part.end}`,
        )}
      >
        {range}
      </Link>
    ) : (
      range
    );
  return (
    <section
      className="help-card"
      id={`help-part-${part.id}`}
      aria-labelledby={`help-part-title-${part.id}`}
    >
      <h2 id={`help-part-title-${part.id}`}>{part.title || rangeLink || 'Ход работы'}</h2>
      {part.title && rangeLink && <p>{rangeLink}</p>}
      {part.acceptance && (
        <p className="help-text">
          <strong>Что принять.</strong> {part.acceptance}
        </p>
      )}
      {part.manual_path && (
        <p>
          <Link to={part.manual_path}>Открыть спорную строку</Link>
        </p>
      )}
      <p className="help-line">
        <strong>{HELP_STATES[state]}</strong>
        {part.assignee && <span>Исполнитель: {part.assignee}</span>}
      </p>
      {!!part.handoffs?.length && <HandoffHistory records={part.handoffs} />}
      {isLeader && offers.length > 0 && <h3>Отклики</h3>}
      {offers.map((offer) => (
        <div className="help-offer" key={offer.id}>
          <div className="help-line">
            <strong>{offer.mine ? 'Ваш отклик' : offer.author}</strong>
            <span>
              {offer.retracted
                ? 'Отклик отозван'
                : offer.withdrawn
                  ? 'Исполнитель отказался'
                  : offer.id === part.selected_id
                    ? 'Выбран'
                    : part.selected_id
                      ? 'Выбран другой исполнитель'
                      : part.state === 'open'
                        ? 'Ждёт выбора'
                        : null}
            </span>
          </div>
          <p className="help-text">{offer.body}</p>
          <OfferDetails request={request} part={part} offer={offer} />
          {active && isLeader && state === 'open' && !offer.withdrawn && !offer.retracted && (
            <button
              className="btn btn-primary btn-sm"
              disabled={busy}
              onClick={() => void onAct(part, { action: 'assign', offer_id: offer.id })}
              aria-label={`Выбрать исполнителя: ${offer.author}`}
            >
              Выбрать исполнителя
            </button>
          )}
          {active &&
            offer.mine &&
            offer.id !== part.selected_id &&
            state !== 'accepted' &&
            !offer.retracted &&
            !offer.withdrawn && (
              <button
                className="btn btn-secondary btn-sm"
                disabled={busy}
                onClick={() => void onAct(part, { action: 'retract', offer_id: offer.id })}
              >
                Отозвать отклик
              </button>
            )}
        </div>
      ))}
      {active &&
        signedIn &&
        !isLeader &&
        (!mine || mine.retracted) &&
        state === 'open' &&
        (showOffer ? (
          <TextAction
            part={part}
            action="offer"
            label="За что вы готовы взяться"
            button="Отправить отклик"
            busy={busy}
            onAct={async (target, action) => {
              const sent = await onAct(target, action);
              if (sent) setShowOffer(false);
              return sent;
            }}
          />
        ) : (
          <button className="btn btn-primary btn-sm" onClick={() => setShowOffer(true)}>
            {mine?.retracted ? 'Откликнуться снова' : 'Откликнуться'}
          </button>
        ))}
      {active && isLeader && state === 'withdrawn' && (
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
      {canWithdraw &&
        (showWithdrawal ? (
          <WithdrawForm
            part={part}
            busy={busy}
            onAct={onAct}
            onCancel={() => setShowWithdrawal(false)}
          />
        ) : (
          <p>
            <button
              className="btn btn-secondary btn-sm"
              disabled={busy}
              onClick={() => setShowWithdrawal(true)}
            >
              Отказаться от работы
            </button>
          </p>
        ))}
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
