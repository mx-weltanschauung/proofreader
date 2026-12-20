import { useTranslation } from 'react-i18next';
import { useState, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  DndContext,
  DragOverlay,
  closestCenter,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
  DragStartEvent,
  DragEndEvent,
} from '@dnd-kit/core';
import {
  SortableContext,
  sortableKeyboardCoordinates,
  verticalListSortingStrategy,
  useSortable,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import type { Chapter, Work } from '../types';
import { findChapterById, flattenChapters } from '../utils/chapterTree';
import { chapterTypeLabel } from '../utils/chapterTypeLabel';
import { chapterPath } from '../utils/paths';
import { chaptersApi } from '../services/api';
import { ClosedBadge } from './ClosedBadge';
import { ClosedToggle } from './ClosedToggle';
import { ScansHiddenToggle } from './ScansHiddenToggle';
import './ChapterTree.css';

interface ChapterTreeProps {
  chapters: Chapter[];
  work: Work;
  canEdit: boolean;
  onMove: (chapterId: number, parentId: number | null, orderNumber: number) => Promise<void>;
  onDelete: (chapterId: number) => void;
  /** Закрыть/открыть главу (администратору; причина уже спрошена). */
  onToggleClosed?: (chapterId: number, next: boolean, reason: string) => Promise<void>;
  onToggleScansHidden?: (chapterId: number, next: boolean, reason: string) => Promise<void>;
}

interface ChapterNodeProps {
  chapter: Chapter;
  work: Work;
  canEdit: boolean;
  depth: number;
  isExpanded: boolean;
  onToggleExpand: (chapterId: number) => void;
  onDelete: (chapterId: number) => void;
  onToggleClosed?: (chapterId: number, next: boolean, reason: string) => Promise<void>;
  onToggleScansHidden?: (chapterId: number, next: boolean, reason: string) => Promise<void>;
  isOverlay?: boolean;
}

function getParentId(chapters: Chapter[], chapterId: number): number | null {
  function search(
    items: Chapter[],
    parentId: number | null,
  ): { found: boolean; parentId: number | null } {
    for (const chapter of items) {
      if (chapter.id === chapterId) {
        return { found: true, parentId };
      }
      if (chapter.children && chapter.children.length > 0) {
        const result = search(chapter.children, chapter.id);
        if (result.found) return result;
      }
    }
    return { found: false, parentId: null };
  }
  return search(chapters, null).parentId;
}

const SortableChapterNode: React.FC<ChapterNodeProps> = ({
  chapter,
  work,
  canEdit,
  depth,
  isExpanded,
  onToggleExpand,
  onDelete,
  onToggleClosed,
  onToggleScansHidden,
  isOverlay = false,
}) => {
  const { t } = useTranslation('reader');
  const { t: translateCommon } = useTranslation();
  const navigate = useNavigate();
  const hasChildren = chapter.children && chapter.children.length > 0;

  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: chapter.id,
    disabled: !canEdit,
  });

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.5 : 1,
    marginLeft: `${depth * 24}px`,
  };

  const overlayStyle = isOverlay ? { marginLeft: 0 } : {};
  // Действующая закрытость: своим признаком или через главу выше.
  const closed = !!chapter.closed || !!chapter.closed_by;

  return (
    <div
      ref={setNodeRef}
      style={{ ...style, ...overlayStyle }}
      className={`chapter-tree-node ${isDragging ? 'dragging' : ''} ${isOverlay ? 'overlay' : ''} ${closed ? 'chapter-tree-closed' : ''}`}
    >
      <div className="chapter-tree-card">
        {canEdit && (
          <div
            className="drag-handle"
            {...attributes}
            {...listeners}
            aria-label={t('volume.treeDragLabel', { title: chapter.title })}
          >
            <span className="drag-icon">⋮⋮</span>
          </div>
        )}

        <div className="chapter-tree-expand">
          {hasChildren ? (
            <button
              className="expand-button"
              onClick={() => onToggleExpand(chapter.id)}
              title={isExpanded ? t('volume.treeCollapse') : t('volume.treeExpand')}
            >
              {isExpanded ? '▼' : '▶'}
            </button>
          ) : (
            <span className="expand-placeholder" />
          )}
        </div>

        <div className="chapter-tree-info">
          <div className="chapter-tree-title">
            {chapter.title}
            {closed && <ClosedBadge />}
          </div>
          <div className="chapter-tree-meta">
            <span className="chapter-type-badge">
              {chapterTypeLabel(chapter.type, translateCommon)}
            </span>
            <span className="chapter-pages-info">
              {t('chapter.pageRange', { from: chapter.start_page, to: chapter.end_page })}
            </span>
            {hasChildren && (
              <span className="chapter-children-count">
                {t('volume.subchapters', { count: chapter.children!.length })}
              </span>
            )}
          </div>
        </div>

        <div className="chapter-tree-actions">
          <button
            onClick={() => navigate(chapterPath(work, chapter))}
            className="chapter-tree-btn view"
          >
            {t('volume.treeOpen')}
          </button>
          {canEdit && (
            <>
              <button
                onClick={() => navigate(`${chapterPath(work, chapter)}/edit`)}
                className="chapter-tree-btn edit"
              >
                {t('volume.treeEdit')}
              </button>
              <button onClick={() => onDelete(chapter.id)} className="chapter-tree-btn delete">
                {t('volume.treeDelete')}
              </button>
              {onToggleClosed && !isOverlay && (
                <ClosedToggle
                  kind="chapter"
                  closed={closed}
                  closedBy={chapter.closed_by}
                  loadPlan={async () => (await chaptersApi.closedPlan(work.id, chapter.id)).data}
                  onToggle={(next, reason) => onToggleClosed(chapter.id, next, reason)}
                />
              )}
              {onToggleScansHidden && !isOverlay && (
                <ScansHiddenToggle
                  kind="chapter"
                  hidden={!!chapter.scans_hidden}
                  hiddenBy={chapter.scans_hidden_by || work.scans_hidden_by}
                  onToggle={(next, reason) => onToggleScansHidden(chapter.id, next, reason)}
                />
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
};

export const ChapterTree: React.FC<ChapterTreeProps> = ({
  chapters,
  work,
  canEdit,
  onMove,
  onDelete,
  onToggleClosed,
  onToggleScansHidden,
}) => {
  const { t } = useTranslation('reader');
  const [expandedIds, setExpandedIds] = useState<Set<number>>(new Set());
  const [activeId, setActiveId] = useState<number | null>(null);

  const sensors = useSensors(
    useSensor(PointerSensor, {
      activationConstraint: {
        distance: 8,
      },
    }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    }),
  );

  const toggleExpand = (chapterId: number) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(chapterId)) {
        next.delete(chapterId);
      } else {
        next.add(chapterId);
      }
      return next;
    });
  };

  const expandAll = () => {
    const allIds = flattenChapters(chapters)
      .filter((c) => c.children && c.children.length > 0)
      .map((c) => c.id);
    setExpandedIds(new Set(allIds));
  };

  const collapseAll = () => {
    setExpandedIds(new Set());
  };

  const visibleChapters = useMemo(() => {
    const result: { chapter: Chapter; depth: number }[] = [];

    function traverse(items: Chapter[], depth: number) {
      for (const item of items) {
        result.push({ chapter: item, depth });
        if (item.children && item.children.length > 0 && expandedIds.has(item.id)) {
          traverse(item.children, depth + 1);
        }
      }
    }

    traverse(chapters, 0);
    return result;
  }, [chapters, expandedIds]);

  const sortableIds = useMemo(
    () => visibleChapters.map(({ chapter }) => chapter.id),
    [visibleChapters],
  );

  const handleDragStart = (event: DragStartEvent) => {
    setActiveId(event.active.id as number);
  };

  const handleDragEnd = async (event: DragEndEvent) => {
    const { active, over } = event;
    setActiveId(null);

    if (!over || active.id === over.id) return;

    const activeChapter = findChapterById(chapters, active.id as number);
    const overChapter = findChapterById(chapters, over.id as number);

    if (!activeChapter || !overChapter) return;

    const overParentId = getParentId(chapters, over.id as number);
    await onMove(activeChapter.id, overParentId, overChapter.order_number);
  };

  const activeChapter = activeId ? findChapterById(chapters, activeId) : null;

  if (chapters.length === 0) {
    return (
      <div className="chapter-tree-empty">
        <p>{t('volume.treeEmpty')}</p>
      </div>
    );
  }

  return (
    <div className="chapter-tree-container">
      <div className="chapter-tree-toolbar">
        <button onClick={expandAll} className="toolbar-btn">
          {t('volume.treeExpandAll')}
        </button>
        <button onClick={collapseAll} className="toolbar-btn">
          {t('volume.treeCollapseAll')}
        </button>
        {canEdit && <span className="toolbar-hint">{t('volume.treeReorder')}</span>}
      </div>

      <DndContext
        sensors={sensors}
        accessibility={{
          screenReaderInstructions: { draggable: t('volume.treeKeyboard') },
          announcements: {
            onDragStart: () => t('volume.treeDragStart'),
            onDragOver: ({ over }) =>
              over
                ? t('volume.treeDragOver', {
                    title: findChapterById(chapters, Number(over.id))?.title ?? over.id,
                  })
                : t('volume.treeDragOutside'),
            onDragEnd: ({ over }) => t(over ? 'volume.treeDrop' : 'volume.treeDragCancel'),
            onDragCancel: () => t('volume.treeDragCancel'),
          },
        }}
        collisionDetection={closestCenter}
        onDragStart={handleDragStart}
        onDragEnd={handleDragEnd}
      >
        <SortableContext items={sortableIds} strategy={verticalListSortingStrategy}>
          <div className="chapter-tree-list">
            {visibleChapters.map(({ chapter, depth }) => (
              <SortableChapterNode
                key={chapter.id}
                chapter={chapter}
                work={work}
                canEdit={canEdit}
                depth={depth}
                isExpanded={expandedIds.has(chapter.id)}
                onToggleExpand={toggleExpand}
                onDelete={onDelete}
                onToggleClosed={onToggleClosed}
                onToggleScansHidden={onToggleScansHidden}
              />
            ))}
          </div>
        </SortableContext>

        <DragOverlay>
          {activeChapter ? (
            <SortableChapterNode
              chapter={activeChapter}
              work={work}
              canEdit={canEdit}
              depth={0}
              isExpanded={false}
              onToggleExpand={() => {}}
              onDelete={() => {}}
              isOverlay
            />
          ) : null}
        </DragOverlay>
      </DndContext>
    </div>
  );
};
