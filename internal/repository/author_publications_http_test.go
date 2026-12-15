package repository_test

import (
	"context"
	"encoding/json"
	"net/http/httptest"
	"testing"

	"proofreader/internal/models"
	"proofreader/internal/repository"
)

func TestAuthorPublicationsHTTP(t *testing.T) {
	pool := repository.SharedTestPool(t)
	router, service, _ := closedSweepRouter(t, pool)
	who := seedClosedSweep(t, pool, service)
	_, err := pool.Exec(context.Background(), `
 INSERT INTO persons(id,name,sort_key,slug) VALUES(81,'А. Орлов','орлов','orlov'),(82,'Б. Сова','сова','sova');
 INSERT INTO editions(id,title,slug) VALUES(81,'Общее собрание','both');
 INSERT INTO edition_authors VALUES(81,81,1),(81,82,2);
 INSERT INTO works(id,title,file_path,owner_id,edition_id,volume_number) VALUES(81,'Том','file',1,81,1);
 INSERT INTO chapters(id,work_id,title,type,order_number,start_page,end_page,closed) VALUES
 (81,81,'Первый','story',1,1,1,false),(82,81,'Второй','story',2,2,2,false),
 (83,81,'Оба','story',3,3,3,false),(84,81,'Без подписи','story',4,4,4,false),
 (85,81,'Скрыт','story',5,5,5,true),(86,81,'Другой соавтор','story',6,6,6,false);
 INSERT INTO article_credits(chapter_id,position,role,printed,person_id) VALUES
 (81,1,'author','А.',81),(81,2,'translator','Б.',82),
 (82,1,'author','Б.',82),(83,1,'author','А.',81),(83,2,'author','Б.',82),
 (85,1,'author','Б.',82),(86,1,'author','А.',81),(86,2,'author','В.',NULL);`)
	if err != nil {
		t.Fatal(err)
	}
	get := func(path, token string, status int, ids ...int64) {
		t.Helper()
		r := httptest.NewRequest("GET", "/api/persons/"+path, nil)
		if token != "" {
			r.Header.Set("Authorization", "Bearer "+token)
		}
		w := httptest.NewRecorder()
		router.ServeHTTP(w, r)
		if w.Code != status {
			t.Fatalf("%s: %d %s", path, w.Code, w.Body.String())
		}
		if status != 200 {
			return
		}
		var result models.PublicationSearchResult
		if err := json.Unmarshal(w.Body.Bytes(), &result); err != nil || w.Header().Get("Cache-Control") != "private, no-store" || len(result.Publications) != len(ids) {
			t.Fatalf("%s: %s", path, w.Body.String())
		}
		for i, p := range result.Publications {
			if p.ID != ids[i] || p.Path == "" || len(p.Authors) == 0 {
				t.Fatalf("%s: %+v", path, p)
			}
		}
	}
	get("orlov/publications?authorship=solo", "", 200, 81)
	get("orlov/publications?authorship=joint", "", 200, 83, 86)
	get("orlov/publications?authorship=joint&offset=1", "", 200, 86)
	get("orlov/publications?edition_id=81&q=оба", "", 200, 83)
	get("orlov/publications?edition_id=82", "", 200)
	get("sova/publications?authorship=joint", "", 200, 83)
	get("sova/publications", who.readerTok, 200, 82, 83)
	get("sova/publications", who.editorTok, 200, 82, 83, 85)
	get("orlov/publications?authorship=x", "", 400)
	get("orlov/publications?edition_id=-1", "", 400)
	get("unknown/publications", "", 404)
	if _, err := pool.Exec(context.Background(), "UPDATE editions SET closed=true WHERE id=81"); err != nil {
		t.Fatal(err)
	}
	get("sova/publications", "", 200)
	get("sova/publications", who.adminTok, 200, 82, 83, 85)
}
