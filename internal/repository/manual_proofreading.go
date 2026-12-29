package repository

import (
	"context"
	"errors"
	"strings"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"proofreader/internal/models"
)

var (
	ErrManualInput       = errors.New("проверьте введённый текст")
	ErrManualNotFound    = errors.New("полоса или задание недоступны")
	ErrManualUnavailable = errors.New("скан недоступен")
	ErrManualBusy        = errors.New("у вас уже есть взятая полоса в разделе «Моё»")
	ErrManualChanged     = errors.New("текст полосы изменился, откройте задание заново")
	ErrManualState       = errors.New("это действие уже недоступно")
	ErrManualLimit       = errors.New("слишком много предложений за час, попробуйте позже")
)

type ManualProofreadingRepository struct {
	pool *pgxpool.Pool
}

func NewManualProofreadingRepository(pool *pgxpool.Pool) *ManualProofreadingRepository {
	return &ManualProofreadingRepository{pool: pool}
}

const manualHash = `encode(sha256(convert_to(COALESCE(p.content_markdown, ''), 'UTF8')), 'hex')`
const manualVersion = `(COALESCE((SELECT max(v.version_number) FROM page_versions v WHERE v.page_id = p.id
	AND v.content_markdown IS DISTINCT FROM p.content_markdown), 0) + 1)`

const manualTaskColumns = `
	t.id, p.id, p.page_number, w.page_offset, w.id, w.title, t.chapter_id, t.state, t.started_at,
	COALESCE(t.user_id = $1, false), COALESCE(t.second_user_id = $1, false),
	t.base_version, t.result_version, ` + manualVersion + `, ` + manualHash + `,
	s.status, s.reject_reason, t.original, t.line_before, t.line_after, t.question, t.first_reading, t.second_reading,
	t.selected, t.historical, t.base_sha256, t.result_sha256, t.suggestion_id, t.line_start, t.line_end,
	CASE WHEN p.scan_allowed THEN p.preview_path ELSE '' END
	FROM manual_proofreading_tasks t
	JOIN manual_proofreading_pages p ON p.id = t.page_id
	JOIN works w ON w.id = p.work_id
	LEFT JOIN page_suggestions s ON s.id = t.suggestion_id`

func readManualTask(row pgx.Row) (models.ManualProofreadingTask, error) {
	var t models.ManualProofreadingTask
	err := row.Scan(&t.ID, &t.PageID, &t.PageNumber, &t.PageOffset, &t.WorkID, &t.WorkTitle,
		&t.ChapterID, &t.State, &t.StartedAt, &t.Own, &t.AnsweredByMe,
		&t.BaseVersion, &t.ResultVersion, &t.CurrentVersion, &t.CurrentSHA, &t.SuggestionStatus,
		&t.RejectReason, &t.Original, &t.LineBefore, &t.LineAfter, &t.Question, &t.FirstReading, &t.SecondReading, &t.Selected,
		&t.Historical, &t.BaseSHA, &t.ResultSHA, &t.SuggestionID, &t.LineStart, &t.LineEnd, &t.ScanPath)
	if errors.Is(err, pgx.ErrNoRows) {
		err = ErrManualNotFound
	}
	t.HasSecondReading = t.SecondReading != ""
	checksum, version := t.ResultSHA, t.ResultVersion
	if checksum == "" {
		checksum, version = t.BaseSHA, t.BaseVersion
	}
	t.Stale = checksum != "" && (checksum != t.CurrentSHA || version != t.CurrentVersion)
	return t, err
}

func (r *ManualProofreadingRepository) Task(ctx context.Context, userID, id int64) (models.ManualProofreadingTask, error) {
	t, err := readManualTask(r.pool.QueryRow(ctx, `SELECT `+manualTaskColumns+`
		WHERE t.id = $2 AND (t.user_id = $1 OR t.state IN ('clean', 'suggested', 'question'))`, userID, id))
	if err != nil || t.State != "active" {
		return t, err
	}
	// Этот снимок должен совпасть с отпечатком и номером, показанными в форме.
	err = r.pool.QueryRow(ctx, `SELECT COALESCE(p.content_markdown,''), `+manualHash+`, `+manualVersion+`,
		CASE WHEN p.scan_allowed THEN p.preview_path ELSE '' END
		FROM manual_proofreading_pages p WHERE p.id = $1`, t.PageID).Scan(&t.Markdown, &t.CurrentSHA, &t.CurrentVersion, &t.ScanPath)
	if errors.Is(err, pgx.ErrNoRows) {
		err = ErrManualNotFound
	}
	return t, err
}

func (r *ManualProofreadingRepository) History(ctx context.Context, userID int64, editorQueue bool) ([]models.ManualProofreadingTask, error) {
	where := ` WHERE (t.user_id = $1 OR t.second_user_id = $1) AND t.state NOT IN ('released', 'skipped')`
	if editorQueue {
		where = ` WHERE t.state = 'question' AND t.selected = 0 AND t.second_reading <> ''`
	}
	rows, err := r.pool.Query(ctx, `SELECT `+manualTaskColumns+where+` ORDER BY t.id DESC LIMIT 200`, userID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	tasks := make([]models.ManualProofreadingTask, 0)
	for rows.Next() {
		t, err := readManualTask(rows)
		if err != nil {
			return nil, err
		}
		tasks = append(tasks, t)
	}
	return tasks, rows.Err()
}

const manualOpenChapter = `c.id = $1 AND NOT EXISTS (SELECT 1 FROM closed_chapters cc WHERE cc.id = c.id)
	AND NOT EXISTS (SELECT 1 FROM closed_works cw WHERE cw.id = c.work_id)`

func manualChapter(ctx context.Context, db interface {
	QueryRow(context.Context, string, ...any) pgx.Row
}, id int64) (models.ManualProofreadingBoard, int, int, error) {
	var b models.ManualProofreadingBoard
	var start, end int
	err := db.QueryRow(ctx, `SELECT c.work_id, c.title, w.page_offset, c.start_page, c.end_page
		FROM chapters c JOIN works w ON w.id = c.work_id WHERE `+manualOpenChapter, id).
		Scan(&b.WorkID, &b.Title, &b.PageOffset, &start, &end)
	if errors.Is(err, pgx.ErrNoRows) {
		err = ErrManualNotFound
	}
	return b, start, end, err
}

const manualAssignmentState = `
	CROSS JOIN LATERAL (VALUES (` + manualHash + `, ` + manualVersion + `)) live(sha, version)
	LEFT JOIN LATERAL (
		SELECT id, user_id FROM manual_proofreading_tasks
		WHERE page_id = p.id AND state = 'active' AND user_id IS NOT NULL
	) active ON true
	LEFT JOIN LATERAL (
		SELECT id, base_sha256, base_version, second_reading, selected FROM manual_proofreading_tasks
		WHERE page_id = p.id AND state = 'question'
		ORDER BY (selected = 0) DESC, (base_version = live.version AND base_sha256 = live.sha) DESC, id DESC LIMIT 1
	) q ON true
	LEFT JOIN LATERAL (
		SELECT id, result_sha256, result_version FROM manual_proofreading_tasks
		WHERE page_id = p.id AND result_sha256 <> '' ORDER BY id DESC LIMIT 1
	) checked ON true
	CROSS JOIN LATERAL (
		SELECT count(*)::int AS pending FROM page_suggestions WHERE page_id = p.id AND status = 'новое'
	) suggestions`

const manualAvailable = `p.scan_allowed AND p.status <> 'пустая_страница'
	AND COALESCE(btrim(p.content_markdown, E' \n\t\r '), '') <> ''`

func (r *ManualProofreadingRepository) Board(ctx context.Context, userID, chapterID int64) (models.ManualProofreadingBoard, error) {
	board, start, end, err := manualChapter(ctx, r.pool, chapterID)
	if err != nil {
		return board, err
	}
	rows, err := r.pool.Query(ctx, `SELECT p.id, p.page_number,
		CASE WHEN active.user_id = $4 THEN active.id END, checked.id, q.id,
		COALESCE((q.base_sha256 <> live.sha OR q.base_version <> live.version) AND q.selected = 0, false),
		CASE WHEN active.id IS NOT NULL THEN 'taken'
		     WHEN suggestions.pending > 0 OR (q.selected = 0 AND (q.base_sha256 = live.sha AND q.base_version = live.version) AND q.second_reading <> '') THEN 'editor'
		     WHEN q.selected = 0 AND (q.base_sha256 = live.sha AND q.base_version = live.version) THEN 'question'
		     WHEN (checked.result_sha256 = live.sha AND checked.result_version = live.version) THEN 'checked'
		     WHEN checked.id IS NULL AND p.status = 'вычитана' THEN 'previously_checked'
		     WHEN NOT (`+manualAvailable+`) THEN 'unavailable'
		     ELSE 'free' END,
		COALESCE(active.user_id = $4, false),
		COALESCE(checked.result_sha256 <> live.sha OR checked.result_version <> live.version, false),
		COALESCE(checked.result_version,0), live.version,
		suggestions.pending
		FROM manual_proofreading_pages p `+manualAssignmentState+`
		WHERE p.work_id = $1 AND p.page_number BETWEEN $2 AND $3 ORDER BY p.page_number`,
		board.WorkID, start, end, userID)
	if err != nil {
		return board, err
	}
	defer rows.Close()
	board.Pages = make([]models.ManualProofreadingPage, 0)
	for rows.Next() {
		var p models.ManualProofreadingPage
		if err := rows.Scan(&p.PageID, &p.PageNumber, &p.TaskID, &p.ResultID, &p.QuestionID, &p.QuestionStale, &p.Activity, &p.Own,
			&p.Stale, &p.CheckedVersion, &p.CurrentVersion, &p.Pending); err != nil {
			return board, err
		}
		board.Pages = append(board.Pages, p)
	}
	return board, rows.Err()
}

type manualScanCheck func(ctx context.Context, path string) error

func (r *ManualProofreadingRepository) Starter(ctx context.Context, id int64) (bool, error) {
	var enabled bool
	err := r.pool.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM manual_proofreading_starters WHERE page_id = p.id)
		FROM manual_proofreading_pages p WHERE p.id = $1`, id).Scan(&enabled)
	if errors.Is(err, pgx.ErrNoRows) {
		err = ErrManualNotFound
	}
	return enabled, err
}

func (r *ManualProofreadingRepository) SetStarter(ctx context.Context, id int64, enabled bool, check manualScanCheck) error {
	if !enabled {
		_, err := r.pool.Exec(ctx, `DELETE FROM manual_proofreading_starters WHERE page_id = $1`, id)
		return err
	}
	return pgx.BeginFunc(ctx, r.pool, func(tx pgx.Tx) error {
		p, err := lockManualPage(ctx, tx, id)
		if err != nil {
			return err
		}
		if err := p.checkScan(ctx, check); err != nil {
			return err
		}
		if models.IsBlankArticleText(p.Markdown) {
			return ErrManualState
		}
		if p.Status == models.PageStatusEmpty {
			return ErrManualState
		}
		_, err = tx.Exec(ctx, `INSERT INTO manual_proofreading_starters(page_id) VALUES ($1) ON CONFLICT DO NOTHING`, id)
		return err
	})
}

func (r *ManualProofreadingRepository) ChapterStarter(ctx context.Context, id int64) (bool, error) {
	var enabled bool
	err := r.pool.QueryRow(ctx, `SELECT EXISTS (
		SELECT 1 FROM manual_proofreading_chapter_starters WHERE chapter_id = c.id
	) FROM chapters c WHERE `+manualOpenChapter, id).Scan(&enabled)
	if errors.Is(err, pgx.ErrNoRows) {
		err = ErrManualNotFound
	}
	return enabled, err
}

func (r *ManualProofreadingRepository) SetChapterStarter(ctx context.Context, id int64, enabled bool) error {
	if enabled {
		_, err := r.pool.Exec(ctx, `INSERT INTO manual_proofreading_chapter_starters(chapter_id)
			SELECT c.id FROM chapters c WHERE `+manualOpenChapter+`
			FOR KEY SHARE ON CONFLICT DO NOTHING`, id)
		return err
	}
	_, err := r.pool.Exec(ctx, `DELETE FROM manual_proofreading_chapter_starters s
		USING chapters c WHERE s.chapter_id = c.id AND `+manualOpenChapter, id)
	return err
}

const manualClaimable = manualAvailable + ` AND active.id IS NULL AND suggestions.pending = 0
	AND (p.status <> 'вычитана' OR checked.id IS NOT NULL)
	AND (q.selected IS DISTINCT FROM 0 OR q.base_sha256 IS DISTINCT FROM live.sha OR q.base_version IS DISTINCT FROM live.version)
	AND (checked.result_sha256 IS DISTINCT FROM live.sha OR checked.result_version IS DISTINCT FROM live.version)`

const manualClaimableFrom = ` FROM manual_proofreading_pages p ` + manualAssignmentState

func (r *ManualProofreadingRepository) Claim(ctx context.Context, userID int64, chapterID *int64, check manualScanCheck) (int64, error) {
	var id int64
	err := pgx.BeginFunc(ctx, r.pool, func(tx pgx.Tx) error {
		// Один участник получает прежнее задание, даже когда ответ на первый запрос потерялся.
		if _, err := tx.Exec(ctx, `SELECT pg_advisory_xact_lock(hashtextextended('manual-proofreading:' || $1::bigint::text, 0))`, userID); err != nil {
			return err
		}
		var board models.ManualProofreadingBoard
		var start, end int
		if chapterID != nil {
			var err error
			board, start, end, err = manualChapter(ctx, tx, *chapterID)
			if err != nil {
				return err
			}
		}
		var ownID int64
		var matches, usable bool
		err := tx.QueryRow(ctx, `SELECT t.id,
			CASE WHEN $2::bigint IS NULL THEN t.chapter_id IS NULL ELSE
				COALESCE(p.work_id = $3 AND p.page_number BETWEEN $4 AND $5,false) END,
			COALESCE(p.scan_allowed,false)
			FROM manual_proofreading_tasks t LEFT JOIN manual_proofreading_pages p ON p.id = t.page_id
			WHERE t.user_id = $1 AND t.state = 'active' FOR UPDATE OF t`,
			userID, chapterID, board.WorkID, start, end).Scan(&ownID, &matches, &usable)
		switch {
		case err == nil && !usable:
			if _, err := tx.Exec(ctx, `UPDATE manual_proofreading_tasks SET state='released' WHERE id = $1`, ownID); err != nil {
				return err
			}
		case err == nil && matches:
			id = ownID
			return nil
		case err == nil:
			return ErrManualBusy
		case !errors.Is(err, pgx.ErrNoRows):
			return err
		}

		// Сначала ограничиваем отбор адресами полос. Если поручить это
		// общему запросу доступности, планировщик может развернуть проверку
		// закрытости и версий на весь корпус до соединения с пустым отбором.
		list := `SELECT p.id FROM pages p WHERE p.work_id = $1 AND p.page_number BETWEEN $2 AND $3
			ORDER BY p.page_number`
		listArgs := []any{board.WorkID, start, end}
		eligibility := `SELECT p.preview_path, COALESCE(p.content_markdown, '')` + manualClaimableFrom + `
			WHERE p.id = $1 AND ` + manualClaimable
		if chapterID == nil {
			list = `SELECT p.page_id FROM manual_proofreading_starter_pages p
				WHERE NOT EXISTS (SELECT 1 FROM manual_proofreading_tasks
					WHERE page_id = p.page_id AND user_id = $1 AND state = 'skipped')`
			listArgs = []any{userID}
			eligibility += ` AND EXISTS (SELECT 1 FROM manual_proofreading_starter_pages WHERE page_id = $1)`
		}
		rows, err := tx.Query(ctx, list, listArgs...)
		if err != nil {
			return err
		}
		candidates, err := pgx.CollectRows(rows, pgx.RowTo[int64])
		if err != nil {
			return err
		}
		if chapterID == nil && len(candidates) > 1 {
			// Общая очередь может включать целые главы. Отсекаем уже сверенные
			// и недоступные полосы одним запросом до блокировок.
			rows, err := tx.Query(ctx, `SELECT p.id`+manualClaimableFrom+`
				WHERE p.id = ANY($1) AND `+manualClaimable+` ORDER BY p.work_id, p.page_number`, candidates)
			if err != nil {
				return err
			}
			candidates, err = pgx.CollectRows(rows, pgx.RowTo[int64])
			if err != nil {
				return err
			}
		}
		for _, pageID := range candidates {
			// Доступность проверяем отдельным запросом после блокировки:
			// так видим правку или сверку, закончившуюся до её получения.
			err := tx.QueryRow(ctx, `SELECT id FROM pages WHERE id = $1 FOR NO KEY UPDATE SKIP LOCKED`,
				pageID).Scan(&pageID)
			if errors.Is(err, pgx.ErrNoRows) {
				continue
			}
			if err != nil {
				return err
			}
			var path, markdown string
			err = tx.QueryRow(ctx, eligibility, pageID).Scan(&path, &markdown)
			if errors.Is(err, pgx.ErrNoRows) {
				continue
			}
			if err != nil {
				return err
			}

			if models.IsBlankArticleText(markdown) {
				continue
			}
			if err := check(ctx, path); err != nil {
				if !errors.Is(err, ErrManualUnavailable) {
					return err
				}
				continue
			}
			err = tx.QueryRow(ctx, `INSERT INTO manual_proofreading_tasks(page_id, user_id, chapter_id)
				VALUES($1,$2,$3) ON CONFLICT DO NOTHING RETURNING id`, pageID, userID, chapterID).Scan(&id)
			if !errors.Is(err, pgx.ErrNoRows) {
				return err
			}
		}
		return nil
	})
	return id, err
}

type manualPage struct {
	Markdown, SHA, ScanPath string
	Version                 int
	Status                  models.PageStatus
}

func lockManualPage(ctx context.Context, tx pgx.Tx, id int64) (manualPage, error) {
	var p manualPage
	// После ожидания блокировки отдельный запрос увидит и полосу, и
	// снимок, созданный редактором в той же транзакции.
	if err := lockPageWork(ctx, tx, id); err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return p, ErrManualNotFound
		}
		return p, err
	}
	var lockedID int64
	err := tx.QueryRow(ctx, `SELECT id FROM pages WHERE id = $1 FOR NO KEY UPDATE`, id).Scan(&lockedID)
	if err == nil {
		err = tx.QueryRow(ctx, `SELECT COALESCE(p.content_markdown,''), `+manualHash+`, `+manualVersion+`,
			CASE WHEN p.scan_allowed THEN p.preview_path ELSE '' END, p.status
			FROM manual_proofreading_pages p WHERE p.id = $1`, lockedID).
			Scan(&p.Markdown, &p.SHA, &p.Version, &p.ScanPath, &p.Status)
	}
	if errors.Is(err, pgx.ErrNoRows) {
		err = ErrManualNotFound
	}
	return p, err
}

func (p manualPage) checkScan(ctx context.Context, check manualScanCheck) error {
	if p.ScanPath == "" {
		return ErrManualUnavailable
	}
	return check(ctx, p.ScanPath)
}

func manualLine(text string, start, end int) (string, bool) {
	runes := []rune(text)
	if start < 0 || end <= start || end > len(runes) || end-start > 1000 {
		return "", false
	}
	line := string(runes[start:end])
	return line, strings.TrimSpace(line) != "" && !strings.ContainsAny(line, "\r\n")
}
