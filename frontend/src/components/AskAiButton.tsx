import { Trans, useTranslation } from 'react-i18next';
import toast from 'react-hot-toast';

interface AskAiButtonProps {
  /** Готовый запрос; зовётся в момент нажатия. */
  prompt: () => string;
}

/**
 * «Спросить нейросеть» — кладёт в буфер готовый запрос со ссылкой на текст
 * (главы или понятия). Одна кнопка без названий чужих сервисов: работает с любым чатом,
 * в том числе без адреса с предзаполненным запросом. Как это устроено —
 * /help#ask-ai.
 */
export function AskAiButton({ prompt }: AskAiButtonProps) {
  const { t } = useTranslation();
  const onClick = async () => {
    try {
      // Между нажатием и записью в буфер нет ни одного await: иначе браузер
      // сочтёт жест пользователя исчерпанным и откажет (тот же довод, что у
      // CiteButton).
      await navigator.clipboard.writeText(prompt());
      toast.success(
        <span>
          <Trans i18nKey="askAi.copied" t={t} components={{ help: <a href="/help#ask-ai" /> }} />
        </span>,
      );
    } catch {
      toast.error(t('share.copyFailed'));
    }
  };
  return (
    <button type="button" className="btn btn-secondary" onClick={() => void onClick()}>
      {t('askAi.action')}
    </button>
  );
}
