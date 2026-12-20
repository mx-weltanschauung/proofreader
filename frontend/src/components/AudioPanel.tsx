import { Trans, useTranslation } from 'react-i18next';
import { useMemo } from 'react';
import { Link } from 'react-router-dom';
import { recordingQueue, synthQueue } from '../audio/queue';
import { API_BASE_URL } from '../services/api';
import type { AudioRecording, AudioTrack, Chapter, Work, WorkAudio } from '../types';
import { OPUS_TYPE, canPlay, companionTitles, downloadHref, trackCaption } from '../utils/audio';
import { AudioRow } from './AudioRow';
import './AudioPanel.css';

interface Props {
  work: Pick<Work, 'id' | 'slug' | 'title'>;
  /** Звук всего тома: ▶ ставит в очередь дорожки тома, а не одной главы. */
  audio: WorkAudio;
  /** Узел дерева тома (с children). */
  chapter: Chapter;
  allChapters: Chapter[];
  /** Уже отобранные для главы: tracksForRange / recordingsForChapter. */
  tracks: AudioTrack[];
  recordings: AudioRecording[];
  /** Кнопки сотрудника (очередь, записи). */
  staffSlot?: React.ReactNode;
  /** Путь плейлиста главы (…/download?format=m3u) — ссылкой под отказом. */
  playlistHref: string;
}

export const AudioPanel: React.FC<Props> = ({
  work,
  audio,
  chapter,
  allChapters,
  tracks,
  recordings,
  staffSlot,
  playlistHref,
}) => {
  const { t } = useTranslation('reader');
  const opus = canPlay(OPUS_TYPE);
  const synth = useMemo(
    () => synthQueue(work, audio.tracks, allChapters),
    [work, audio.tracks, allChapters],
  );
  const human = useMemo(
    () => recordingQueue(work, audio.recordings, allChapters),
    [work, audio.recordings, allChapters],
  );
  // Отказ без ссылки заставлял бы искать плейлист в меню «Скачать».
  const unsupported = (
    <p className="audio-panel-unsupported">
      {t('audio.unsupported')}{' '}
      <a href={`${API_BASE_URL}${playlistHref}`} download>
        {t('audio.playlist')}
      </a>
    </p>
  );
  return (
    <div className="audio-panel">
      {recordings.length > 0 && (
        <section className="audio-panel-block" aria-labelledby="audio-human-title">
          <h3 id="audio-human-title" className="audio-panel-title">
            {t('audio.human')}
          </h3>
          {recordings.some((r) => !canPlay(r.content_type)) && unsupported}
          <ol className="audio-panel-list">
            {recordings.map((r) => {
              const where = r.chapter_id !== chapter.id ? `${r.chapter_title}. ` : '';
              const who = r.reader
                ? t('audio.narrator', { reader: r.reader })
                : t('audio.recording', { number: r.position });
              return (
                <AudioRow
                  key={r.id}
                  itemKey={`rec:${r.id}`}
                  queue={human}
                  label={`${where}${who}`}
                  playLabel={t('audio.recordingTitle', {
                    number: r.position,
                    title: r.chapter_title,
                  })}
                  durationMs={r.duration_ms}
                  downloadUrl={`${API_BASE_URL}${downloadHref(r.url)}`}
                  downloadLabel={t('audio.downloadRecording', {
                    number: r.position,
                    title: r.chapter_title,
                  })}
                />
              );
            })}
          </ol>
        </section>
      )}

      {tracks.length > 0 && (
        <section
          className="audio-panel-block"
          aria-label={recordings.length > 0 ? undefined : t('audio.synthesized')}
          aria-labelledby={recordings.length > 0 ? 'audio-synth-title' : undefined}
        >
          {recordings.length > 0 && (
            <h3 id="audio-synth-title" className="audio-panel-title">
              {t('audio.synthesized')}
            </h3>
          )}
          {!opus && unsupported}
          <ol className="audio-panel-list">
            {tracks.map((track) => {
              const companions = companionTitles(track, chapter, allChapters);
              const caption = trackCaption(track, chapter, allChapters);
              return (
                <AudioRow
                  key={track.id}
                  itemKey={`track:${track.id}`}
                  queue={synth}
                  label={caption}
                  playLabel={caption}
                  durationMs={track.duration_ms}
                  downloadUrl={`${API_BASE_URL}${downloadHref(track.url)}`}
                  downloadLabel={t('audio.download', { title: caption })}
                >
                  {companions.length > 0 && (
                    <p className="audio-panel-note">
                      {t('audio.companions', {
                        titles: companions
                          .map((title) => t('audio.quotedTitle', { title }))
                          .join(', '),
                      })}
                    </p>
                  )}
                  {track.stale && <p className="audio-panel-stale">{t('audio.stale')}</p>}
                </AudioRow>
              );
            })}
          </ol>
          <p className="audio-panel-note">
            <Trans i18nKey="audio.credit" t={t} components={{ help: <Link to="/help#audio" /> }} />
          </p>
        </section>
      )}

      {staffSlot}
    </div>
  );
};
