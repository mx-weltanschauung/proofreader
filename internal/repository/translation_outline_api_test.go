package repository_test

import (
	"context"
	"fmt"
	"strings"
	"testing"

	"proofreader/internal/models"
	"proofreader/internal/repository"
)

func outlineAPIFixture(t *testing.T) (func(string), func(int, models.UserRole, int, string)) {
	t.Helper()
	pool := repository.SharedTestPool(t)
	router, tokens, _ := closedSweepRouter(t, pool)
	exec := func(sql string) {
		t.Helper()
		if _, err := pool.Exec(context.Background(), sql); err != nil {
			t.Fatal(err)
		}
	}
	exec(`
		INSERT INTO editions (id,title,slug,url_slug) VALUES (9,'Сборник','stories','stories');
		INSERT INTO journals (id,slug,title) VALUES (4,'evening','Evening');
		INSERT INTO works (id,title,owner_id,language,file_path,page_offset,numbering_style,edition_id) VALUES
		(11,'Am Fluss',1,'de','',0,'arabic',NULL),(22,'Рассказы',1,'ru','',-1,'roman',9),
		(33,'Пустой том',1,'ru','',0,'arabic',NULL);
		INSERT INTO journal_issues (journal_id,year,number_from,number_to,label,work_id) VALUES (4,2020,1,1,'1',22);
		INSERT INTO pages (work_id,page_number,preview_path)
		SELECT 11,n,'' FROM generate_series(7,11) n UNION ALL
		SELECT 22,n,'' FROM generate_series(14,20) n;
		INSERT INTO chapters (id,work_id,title,type,order_number,start_page,end_page,parent_id) VALUES
		(101,11,'Am Fluss','chapter',1,7,9,NULL), (102,11,'Сосед','chapter',2,9,10,NULL),
		(201,22,'Раздел','chapter',1,14,19,NULL), (202,22,'Вечер у реки','chapter',1,15,18,201),
		(203,22,'Секретная глава','chapter',2,18,19,201);
		INSERT INTO translations (id,source_work_id,target_work_id,language,title,translator,credit,published) VALUES
		(71,11,22,'ru','Река','А. Иванова','Private credit',true),
		(72,11,NULL,'en','River','','',true),
		(73,11,22,'fr','Draft label','Draft translator','',false),
		(74,11,NULL,'es','Unchecked label','','',true),
		(75,11,22,'it','Empty label','','',true),
		(76,11,22,'pt','Hidden pair label','Hidden translator','',true);
		INSERT INTO translation_alignments (translation_id,source_chapter_id,target_chapter_id)
		VALUES (71,101,202),(73,101,202);
		INSERT INTO translation_alignments (translation_id,source_from,source_to,target_from,target_to)
		VALUES (71,7,7,15,16);
		INSERT INTO translation_alignments (translation_id,source_from,source_to,target_chapter_id)
		VALUES (76,7,7,203);
		INSERT INTO translation_pages (translation_id,page_id,revision,content_markdown,source_markdown,reviewed,manual)
		SELECT 72,id,1,'Translation','Source',page_number<>8,false FROM pages WHERE work_id=11 AND page_number<=9;
		INSERT INTO translation_pages (translation_id,page_id,revision,content_markdown,source_markdown,reviewed,manual)
		SELECT 74,id,1,'Unchecked','Source',false,false FROM pages WHERE work_id=11 AND page_number=8;
		INSERT INTO compositions (id,title) VALUES (51,'River');
		INSERT INTO composition_publications (chapter_id,composition_id,language,kind,extent,evidence,checked_work_id,checked_title,checked_start,checked_end)
		SELECT id,51,CASE WHEN id=101 THEN 'de' ELSE 'ru' END,CASE WHEN id=101 THEN 'original_language' ELSE 'translation' END,
		CASE WHEN id=101 THEN 'full' ELSE 'abridged' END,'Private evidence',work_id,title,start_page,end_page
		FROM chapters WHERE id IN (101,202);
		UPDATE chapters SET closed=true WHERE id=203;`)
	return exec, func(work int, role models.UserRole, status int, want string) {
		t.Helper()
		token := ""
		if role != "" {
			var err error
			token, err = tokens.GenerateToken(&models.User{ID: 1, Role: role})
			if err != nil {
				t.Fatal(err)
			}
		}
		resp := sweepDo(t, router, fmt.Sprintf("/api/works/%d/translation-outline", work), token)
		if resp.code != status || resp.cacheControl != "private, no-store" {
			t.Fatalf("work %d role %q: %d, cache %q: %s", work, role, resp.code, resp.cacheControl, resp.text)
		}
		if want != "" && strings.TrimSpace(resp.text) != want {
			t.Fatalf("work %d role %q: got %s want %s", work, role, resp.text, want)
		}
		if role == models.RoleEditor || role == models.RoleAdministrator {
			for _, fragment := range []string{`"title":"Draft label"`, `"draft":true`, `"title":"Empty label"`, `"pairs":[]`, `"title":"Hidden pair label"`} {
				if !strings.Contains(resp.text, fragment) {
					t.Fatalf("%s missing from %s", fragment, resp.text)
				}
			}
			if work == 11 && !strings.Contains(resp.text, `{"number":8,"unchecked":true}`) {
				t.Fatalf("unchecked page missing from %s", resp.text)
			}
		}
	}
}

const outlineEmpty = `{"items":[]}`
const outlineHosted = `{"id":72,"source_work_id":11,"title":"River","translator":"","language":"en","kind":"hosted","pages":[{"number":7},{"number":9}]}`
const outlineForward = `{"id":71,"source_work_id":11,"title":"Река","translator":"А. Иванова","language":"ru","kind":"aligned","original":false,"destination_work_id":22,"destination_title":"Рассказы","page_offset":-1,"numbering_style":"roman","pairs":`
const outlineSpan = `{"here":{"from":7,"to":7},"there":{"from":15,"to":16}}`
const outlineChapter = `{"here":{"chapter_id":101,"from":7,"to":9},"there":{"chapter_id":202,"from":15,"to":18,"title":"Вечер у реки"}`
const outlineCard = `,"card":{"id":51,"language":"ru","kind":"translation","extent":"abridged"}`

func TestTranslationOutlineDirections(t *testing.T) {
	exec, check := outlineAPIFixture(t)
	exec("UPDATE chapters SET closed=false WHERE id=203; DELETE FROM translations WHERE id=76")
	check(11, "", 200, `{"items":[`+outlineHosted+","+outlineForward+"["+outlineChapter+outlineCard+"},"+outlineSpan+"]}]}")
	check(22, "", 200, `{"items":[{"id":71,"source_work_id":11,"title":"Река","translator":"А. Иванова","language":"de","kind":"aligned","original":true,"destination_work_id":11,"destination_title":"Am Fluss","page_offset":0,"numbering_style":"arabic","pairs":[{"here":{"chapter_id":202,"from":15,"to":18},"there":{"chapter_id":101,"from":7,"to":9,"title":"Am Fluss"},"card":{"id":51,"language":"de","kind":"original_language","extent":"full"}},{"here":{"from":15,"to":16},"there":{"from":7,"to":7}}]}]}`)
	check(33, "", 200, outlineEmpty)
	check(44, "", 404, "")
}

func TestTranslationOutlineAccess(t *testing.T) {
	exec, check := outlineAPIFixture(t)
	hostedOnly := `{"items":[` + outlineHosted + "]}"
	spanOnly := `{"items":[` + outlineHosted + "," + outlineForward + "[" + outlineSpan + "]}]}"
	for _, role := range []models.UserRole{"", models.RoleReader} {
		check(11, role, 200, spanOnly)
		check(22, role, 200, `{"items":[{"id":71,"source_work_id":11,"title":"Река","translator":"А. Иванова","language":"de","kind":"aligned","original":true,"destination_work_id":11,"destination_title":"Am Fluss","page_offset":0,"numbering_style":"arabic","pairs":[{"here":{"from":15,"to":16},"there":{"from":7,"to":7}}]}]}`)
	}
	for _, role := range []models.UserRole{models.RoleEditor, models.RoleAdministrator} {
		check(11, role, 200, "")
		check(22, role, 200, "")
	}
	for _, target := range []string{"chapters WHERE id=201", "works WHERE id=22", "editions WHERE id=9", "journals WHERE id=4"} {
		table, where, _ := strings.Cut(target, " WHERE ")
		exec("UPDATE " + table + " SET closed=true WHERE " + where)
		for _, role := range []models.UserRole{"", models.RoleReader} {
			check(11, role, 200, hostedOnly)
			if table != "chapters" {
				check(22, role, 404, "")
			}
		}
		exec("UPDATE " + table + " SET closed=false WHERE " + where)
	}
	exec("UPDATE works SET closed=true WHERE id=11")
	check(11, "", 404, "")
	check(22, models.RoleReader, 200, outlineEmpty)
	exec("UPDATE works SET closed=false WHERE id=11; UPDATE chapters SET closed=true WHERE id=102")
	check(11, "", 200, `{"items":[`+strings.Replace(outlineHosted, `,{"number":9}`, "", 1)+","+outlineForward+"["+outlineSpan+"]}]}")
	exec("UPDATE chapters SET closed=false, scans_hidden=true WHERE id IN (102,203); DELETE FROM translations WHERE id=76")
	fresh := `{"items":[` + outlineHosted + "," + outlineForward + "[" + outlineChapter + outlineCard + "}," + outlineSpan + "]}]}"
	check(11, "", 200, fresh)
	exec("UPDATE composition_publications SET checked_title='Stale' WHERE chapter_id=202")
	check(11, models.RoleReader, 200, strings.Replace(fresh, outlineCard, "", 1))
	exec("DELETE FROM composition_publications WHERE chapter_id=202")
	check(11, "", 200, strings.Replace(fresh, outlineCard, "", 1))
	exec("UPDATE translations SET published=false WHERE id=71")
	check(11, "", 200, hostedOnly)
}
