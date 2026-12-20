import { useTranslation } from 'react-i18next';
import { useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import type { Chapter, Work } from '../types';
import { ChapterTree } from './ChapterTree';
import { ClosedToggle } from './ClosedToggle';
import { ScansHiddenToggle } from './ScansHiddenToggle';
import { workPath } from '../utils/paths';
import './VolumeManagePanel.css';

interface Props {
  work: Work;
  chapters: Chapter[];
  isUploading: boolean;
  isCreatingPages: boolean;
  onUpload: (file: File) => void;
  /** Возвращает признак успеха — панель очищает поле диапазона только тогда. */
  onCreatePages: (pageRange: string) => Promise<boolean>;
  onDeleteWork: () => void;
  onDeleteChapter: (chapterId: number) => void;
  onMoveChapter: (chapterId: number, parentId: number | null, orderNumber: number) => Promise<void>;
  onToggleClosed: (next: boolean, reason: string) => Promise<void>;
  onToggleScansHidden?: (next: boolean, reason: string) => Promise<void>;
  onToggleChapterClosed?: (chapterId: number, next: boolean, reason: string) => Promise<void>;
  onToggleChapterScansHidden?: (chapterId: number, next: boolean, reason: string) => Promise<void>;
  reordering: boolean;
  onReorderingChange: (on: boolean) => void;
}

export const VolumeManagePanel: React.FC<Props> = ({
  work,
  chapters,
  isUploading,
  isCreatingPages,
  onUpload,
  onCreatePages,
  onDeleteWork,
  onDeleteChapter,
  onMoveChapter,
  onToggleClosed,
  onToggleScansHidden,
  onToggleChapterClosed,
  onToggleChapterScansHidden,
  reordering,
  onReorderingChange,
}) => {
  const { t } = useTranslation('reader');
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [pageRange, setPageRange] = useState('');

  const pickFile = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (file) onUpload(file);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  return (
    <details className="vol-manage">
      <summary>{work.electronic ? t('volume.manageDigital') : t('volume.manage')}</summary>

      <div className="vol-manage-body">
        {!work.electronic && (
          <section className="vol-manage-block">
            <h3>{t('volume.file')}</h3>
            <p className="vol-manage-status">
              {work.file_path
                ? t('volume.uploaded')
                : work.scans_hidden_by
                  ? t('volume.fileRestricted')
                  : t('volume.noFile')}
            </p>
            <input
              ref={fileInputRef}
              type="file"
              accept=".pdf,.djvu,application/pdf"
              onChange={pickFile}
              disabled={isUploading}
              style={{ display: 'none' }}
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={isUploading}
            >
              {isUploading
                ? t('volume.uploading')
                : work.file_path
                  ? t('volume.replaceFile')
                  : t('volume.uploadFile')}
            </button>
          </section>
        )}

        {work.file_path && (
          <section className="vol-manage-block">
            <h3>{t('volume.pages')}</h3>
            <label htmlFor="vol-manage-range">{t('volume.pageRange')}</label>
            <input
              id="vol-manage-range"
              type="text"
              value={pageRange}
              onChange={(event) => setPageRange(event.target.value)}
              placeholder={t('volume.rangeExample')}
            />
            <button
              type="button"
              onClick={async () => {
                const created = await onCreatePages(pageRange);
                if (created) setPageRange('');
              }}
              disabled={isCreatingPages}
            >
              {isCreatingPages ? t('volume.creatingPages') : t('volume.createPages')}
            </button>
          </section>
        )}

        <section className="vol-manage-block">
          <h3>{t('volume.chapters')}</h3>
          <Link to={`${workPath(work)}/chapters/new`} className="vol-manage-link">
            {t('volume.addChapter')}
          </Link>
          <button type="button" onClick={() => onReorderingChange(!reordering)}>
            {reordering ? t('volume.finishReorder') : t('volume.reorder')}
          </button>
          {/* Дерево живёт внутри панели: перетаскивание, правка и удаление глав
              нужны редактору и мешают чтению. Компонент — прежний. */}
          {reordering && (
            <ChapterTree
              chapters={chapters}
              work={work}
              canEdit
              onMove={onMoveChapter}
              onDelete={onDeleteChapter}
              onToggleClosed={onToggleChapterClosed}
              onToggleScansHidden={onToggleChapterScansHidden}
            />
          )}
        </section>

        <section className="vol-manage-block">
          <h3>{t('volume.label')}</h3>
          <Link to={`${workPath(work)}/edit`} className="vol-manage-link">
            {t('volume.edit')}
          </Link>
          <ClosedToggle
            closed={!!work.closed_by}
            closedBy={work.closed_by}
            onToggle={onToggleClosed}
          />
          {onToggleScansHidden && (
            <ScansHiddenToggle
              kind="work"
              hidden={!!work.scans_hidden}
              hiddenBy={work.scans_hidden_by}
              onToggle={onToggleScansHidden}
            />
          )}
          <button
            type="button"
            className="vol-manage-danger"
            onClick={() => {
              if (window.confirm(t('volume.deleteAsk', { title: work.title }))) {
                onDeleteWork();
              }
            }}
          >
            {t('volume.delete')}
          </button>
        </section>
      </div>
    </details>
  );
};
