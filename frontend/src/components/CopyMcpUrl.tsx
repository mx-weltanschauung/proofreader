import { useTranslation } from 'react-i18next';
import toast from 'react-hot-toast';

interface CopyMcpUrlProps {
  url: string;
  /** Что сказать, когда скопировано; по умолчанию — про адрес. */
  done?: string;
}

/**
 * Кнопка «Скопировать» у адреса MCP-сервера читальни в /help#mcp (адрес
 * вставляют в настройки коннектора Claude или приложения ChatGPT) и у адреса
 * каталога OPDS в /help#opds (его вставляют в читалку). В /help#offline
 * копирует контрольную сумму архива — отсюда подпись done.
 */
export function CopyMcpUrl({ url, done }: CopyMcpUrlProps) {
  const { t } = useTranslation('help');
  const onClick = async () => {
    try {
      // Между нажатием и записью в буфер нет ни одного await (довод CiteButton).
      await navigator.clipboard.writeText(url);
      toast.success(done ?? t('copy.addressDone'));
    } catch {
      toast.error(t('copy.failed'));
    }
  };
  return (
    <button type="button" className="btn btn-secondary" onClick={() => void onClick()}>
      {t('copy.button')}
    </button>
  );
}
