package main

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

const sampleIssue = `[{"journal_id":2,"journal_slug":"vestnik","journal_title":"Вестник",
	"year":1924,"issue_id":7,"work_id":10,"label":"1—2","title":"Вестник, 1924, № 1—2",
	"articles":[{"id":111,"title":"Доклад","start_page":1,"end_page":2,"order_number":1}],"page_ids":[1]}]`

func TestOfflineJournalPolicy(t *testing.T) {
	t.Run("списки обязательны, все ID однозначны", func(t *testing.T) {
		for _, bad := range []string{
			"null",
			strings.Replace(sampleIssue, `,"page_ids":[1]`, "", 1),
			strings.Replace(sampleIssue, `"page_ids":[1]`, `"page_ids":null`, 1),
			strings.Replace(sampleIssue, `"page_ids":[1]`, `"page_ids":[1,1]`, 1),
			strings.Replace(sampleIssue, `"articles":[{"id":111,"title":"Доклад","start_page":1,"end_page":2,"order_number":1}]`, `"articles":null`, 1),
			sampleIssue + " []",
			sampleIssue[:len(sampleIssue)-1] + "," + sampleIssue[1:],
		} {
			if _, err := parseIssues(strings.NewReader(bad)); err == nil {
				t.Errorf("принят неверный список %s", bad)
			}
		}
		if got, err := parseIssues(strings.NewReader(sampleIssue)); err != nil || len(got) != 1 {
			t.Fatalf("список не прочитан: %v, %v", got, err)
		}
	})

	dsn := os.Getenv("PROOFREADER_TEST_DB_URL")
	if dsn == "" {
		t.Skip("set PROOFREADER_TEST_DB_URL to a throwaway DB for the SQL cases")
	}
	ctx := context.Background()
	pool := isolatedPolicyPool(ctx, t, dsn)
	_, err := pool.Exec(ctx, `
		INSERT INTO journals (id,slug,title) VALUES (2,'vestnik','Вестник');
		INSERT INTO works (id,title,file_path,language,status,role,owner_id)
		VALUES (10,'Вестник, 1924, № 1—2','','ru','draft','journal_issue',1),
		       (20,'Том','','ru','draft','volume',1);
		INSERT INTO works (id,title,file_path,language,status,role,owner_id,parent_work_id)
		VALUES (21,'Передние листы номера','','ru','draft','front_matter',1,10);
		INSERT INTO journal_issues (id,journal_id,year,number_from,number_to,label,work_id)
		VALUES (7,2,1924,1,2,'1—2',10);
		INSERT INTO chapters (id,work_id,type,title,order_number,start_page,end_page,article_kind,closed)
		VALUES (11,10,'chapter','Доклад',1,1,2,'статья',false),
		       (12,10,'chapter','Снятая статья',2,2,3,'статья',true);
		INSERT INTO pages (work_id,page_number,content_markdown,status)
		VALUES (10,1,'Текст','не_вычитана');
		INSERT INTO hidden_pages (work_id,page_number,content_markdown,status)
		VALUES (10,2,'Общая полоса','не_вычитана'),
		       (10,3,'Снятая полоса','не_вычитана');
	`)
	if err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct {
		name, input, reason string
	}{
		{"чужая работа", strings.Replace(sampleIssue, `"work_id":10`, `"work_id":20`, 1), "работа"},
		{"переименован номер", strings.Replace(sampleIssue, "№ 1—2", "№ 2", 1), "заглавие"},
		{"закрытая статья", strings.Replace(sampleIssue, `{"id":111,"title":"Доклад","start_page":1,"end_page":2,"order_number":1}`,
			`{"id":112,"title":"Снятая статья","start_page":2,"end_page":3,"order_number":2}`, 1), "статья"},
		{"скрытая общая полоса", strings.Replace(sampleIssue, "[1]", "[1,2]", 1), "полоса 2"},
		{"нет полосы в базе", strings.Replace(sampleIssue, "[1]", "[1,8]", 1), "полоса 8"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			f := filepath.Join(t.TempDir(), "issues.json")
			if err := os.WriteFile(f, []byte(tc.input), 0o600); err != nil {
				t.Fatal(err)
			}
			_, err := loadPolicy(ctx, pool, "", "", "", f)
			if err == nil || !strings.Contains(err.Error(), tc.reason) {
				t.Fatalf("ждали отказ с %q, получили %v", tc.reason, err)
			}
		})
	}
	f := filepath.Join(t.TempDir(), "issues.json")
	if err := os.WriteFile(f, []byte(sampleIssue), 0o600); err != nil {
		t.Fatal(err)
	}
	for _, input := range []string{"", f} {
		p, err := loadPolicy(ctx, pool, "", "", "", input)
		if err != nil {
			t.Fatal(err)
		}
		if p.exclude[20] || p.exclude[10] != (input == "") || !p.exclude[21] {
			t.Errorf("состав тома, номера и его передних листов: %v", p.exclude)
		}
		if (p.issues[10].WorkID == 10) != (input != "") {
			t.Errorf("допуск номера при файле %q: %v", input, p.issues)
		}
		if input != "" && p.issues[10].localArticleIDs[111] != 11 {
			t.Errorf("публичная статья 111 не сопоставлена с локальной 11: %v", p.issues)
		}
	}
	only := filepath.Join(t.TempDir(), "ordinary.json")
	if err := os.WriteFile(only, []byte(`[{"id":10,"title":"Вестник, 1924, № 1—2"}]`), 0o600); err != nil {
		t.Fatal(err)
	}
	if _, err := loadPolicy(ctx, pool, "", only, "", f); err == nil {
		t.Error("номер разрешён через список обычных томов")
	}
	t.Run("одноимённые статьи на общей полосе", func(t *testing.T) {
		_, err := pool.Exec(ctx, `INSERT INTO chapters (id,work_id,type,title,order_number,start_page,end_page,article_kind)
			VALUES (13,10,'chapter','Доклад',3,1,2,'статья')`)
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() {
			if _, err := pool.Exec(ctx, `DELETE FROM chapters WHERE id=13`); err != nil {
				t.Error(err)
			}
		})
		two := strings.Replace(sampleIssue, `],"page_ids"`,
			`,{"id":113,"title":"Доклад","start_page":1,"end_page":2,"order_number":3}],"page_ids"`, 1)
		file := filepath.Join(t.TempDir(), "twins.json")
		if err := os.WriteFile(file, []byte(two), 0o600); err != nil {
			t.Fatal(err)
		}
		p, err := loadPolicy(ctx, pool, "", "", "", file)
		if err != nil || p.issues[10].localArticleIDs[113] != 13 {
			t.Fatalf("вторая статья не сопоставлена: %v, %v", p, err)
		}
		if _, err := pool.Exec(ctx, `UPDATE chapters SET order_number=1 WHERE id=13`); err != nil {
			t.Fatal(err)
		}
		if _, err := loadPolicy(ctx, pool, "", "", "", file); err == nil || !strings.Contains(err.Error(), "однозначно") {
			t.Fatalf("неоднозначное соответствие принято: %v", err)
		}
	})
	t.Run("локально закрытый номер", func(t *testing.T) {
		if _, err := pool.Exec(ctx, `UPDATE works SET closed=true WHERE id=10`); err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() {
			if _, err := pool.Exec(ctx, `UPDATE works SET closed=false WHERE id=10`); err != nil {
				t.Error(err)
			}
		})
		if _, err := loadPolicy(ctx, pool, "", "", "", f); err == nil || !strings.Contains(err.Error(), "работа 10 снята") {
			t.Fatalf("ожидался отказ для локально закрытого номера, получили %v", err)
		}
	})
	if _, err := pool.Exec(ctx, `UPDATE journals SET closed=true WHERE id=2`); err != nil {
		t.Fatal(err)
	}
	if _, err := loadPolicy(ctx, pool, "", "", "", f); err == nil {
		t.Fatal("устаревший список разрешил снятый журнал")
	}
	p, err := loadPolicy(ctx, pool, "", "", "", "")
	if err != nil || !p.exclude[10] {
		t.Fatalf("исключение снятого номера: %v, %v", p, err)
	}
}
