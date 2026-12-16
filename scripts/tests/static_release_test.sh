#!/usr/bin/env bash
# Тесты чистых частей static-release.sh: список работ боевого и
# chitalnya-<дата>.build.json. Сети и docker не нужно, curl подставной.
set -Eeuo pipefail

TESTS_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=../static-release.sh
source "$TESTS_DIR/../static-release.sh"
# shellcheck source=harness.sh
source "$TESTS_DIR/harness.sh"

STUB_BODY=""
STUB_RC=0

# install_stub_curl — curl пишет STUB_BODY в файл после -o и выходит с
# STUB_RC. Функцией: тест, которому нужен свой curl, обязан вернуть этот.
install_stub_curl() {
  curl() {
    local out="" prev=""
    for a in "$@"; do
      [[ "$prev" == -o ]] && out="$a"
      prev="$a"
    done
    [[ -n "$out" ]] && printf '%s' "$STUB_BODY" > "$out"
    return "$STUB_RC"
  }
}
install_stub_curl

assert_eq() {
  local expected="$1" got="$2" what="${3:-значение}"
  [[ "$got" == "$expected" ]] || fail "$what расходится
    ожидалось: $expected
    получено:  $got"
}

test_fetch_prod_works_accepts_list() {
  STUB_BODY='[{"id": 49, "title": "т. 6"}, {"id": 50, "title": "т. 7"}]' STUB_RC=0
  ( fetch_prod_works "$TMPROOT/w.json" ) || fail "непустой список боевого отвергнут"
  [[ "$(jq length "$TMPROOT/w.json")" == 2 ]] || fail "список боевого записан не целиком"
}

test_fetch_prod_works_refuses_failure_empty_and_garbage() {
  local body rc
  for case in '[]|0' '|22' '{"message": "нет"}|0' 'не json|0'; do
    body="${case%|*}" rc="${case##*|}"
    STUB_BODY="$body" STUB_RC="$rc"
    if ( fetch_prod_works "$TMPROOT/w.json" ) 2>/dev/null; then
      fail "список боевого «$body» (curl $rc) принят — архив собрался бы не по нему"
    fi
  done
}

test_fetch_prod_works_refuses_truncated_list() {
  STUB_BODY='[{"id": 1}, {"id": 2}]' STUB_RC=0
  if ( PROD_WORKS_LIMIT=2 fetch_prod_works "$TMPROOT/w.json" ) 2>/dev/null; then
    fail "список, упёршийся в потолок limit, принят — хвост каталога пропал бы молча"
  fi
}

test_fetch_apparatus_pages_collects_prod_page_maps() {
  printf '# шапка\n100  # том снят\n145 apparatus  # аппарат снят\n100 apparatus  # том снят целиком — аппарат не нужен\n' > "$TMPROOT/ex.txt"
  local asked="$TMPROOT/asked"
  curl() {
    local out="" prev="" url=""
    for a in "$@"; do
      [[ "$prev" == -o ]] && out="$a"
      [[ "$a" == http* ]] && url="$a"
      prev="$a"
    done
    printf '%s\n' "$url" >> "$asked"
    printf '[{"page_number": 1, "status": "x"}, {"page_number": 7, "status": "y"}]' > "$out"
  }
  ( PROD_API_URL=http://боевой fetch_apparatus_pages "$TMPROOT/ex.txt" "$TMPROOT/pages.json" ) ||
    fail "полосы боевого не собраны"
  assert_eq '{"145":[1,7]}' "$(jq -c . "$TMPROOT/pages.json")" "полосы боевого"
  assert_eq 'http://боевой/api/works/145/page-map' "$(cat "$asked")" "запросы к боевому"
  install_stub_curl
}

test_fetch_apparatus_pages_refuses_failure() {
  printf '145 apparatus\n' > "$TMPROOT/ex.txt"
  STUB_BODY='' STUB_RC=22
  if ( fetch_apparatus_pages "$TMPROOT/ex.txt" "$TMPROOT/pages.json" ) 2>/dev/null; then
    fail "сбой запроса полос боевого принят — сверка с боевым молча не случилась бы"
  fi
}

test_fetch_public_chapters_keeps_verified_outlines() (
  local asked="$TMPROOT/asked"
  printf '{"49":[4],"51":[1],"52":[1],"53":[1]}\n' > "$TMPROOT/pages"
  PROD_API_URL=https://lib.example.org/
  curl() {
    local out="" prev=""
    for a in "$@"; do
      [[ "$prev" == -o ]] && out="$a"
      prev="$a"
    done
    [[ "$1" == -q ]] || fail "настройки curl могут добавить авторизацию"
    printf '%s\n' "$prev" >> "$asked"
    local chapter='{"id":37,"work_id":49,"title":"Глава","slug":"glava","start_page":4,"end_page":5,"order_number":2}'
    case "$prev" in
      */49/chapters)
        jq -n --argjson chapter "$chapter" '[$chapter + {children:[{id:38}]}]' > "$out" ;;
      */51/chapters) return 22 ;;
      */52/chapters) printf '[%s]\n' "$chapter" > "$out" ;;
      */53/chapters)
        jq -n --argjson chapter "$chapter" '[$chapter, $chapter] | map(.work_id = 53)' > "$out" ;;
      *) return 1 ;;
    esac
  }
  fetch_public_chapters "$TMPROOT/pages" "$TMPROOT/toc"
  assert_eq '49' "$(jq -r 'keys[]' "$TMPROOT/toc")" "подтверждённые оглавления"
  assert_eq '37 49 Глава glava 4 5 2' "$(jq -r '.["49"][] | [.id,.work_id,.title,.slug,.start_page,.end_page,.order_number] | join(" ")' "$TMPROOT/toc")" "данные главы"
  assert_eq '4' "$(wc -l < "$asked")" "оглавления всех работ с картой полос"
  [[ "$(jq '.["49"][0] | has("children")' "$TMPROOT/toc")" == false ]] || fail "в снимке лишние поля"
)

test_build_json_describes_archive() {
  printf 'zip-данные' > "$TMPROOT/chitalnya-2026-10-07.zip"
  printf '{"catalog_ids":[49,50],"work_ids":[49,50,51]}\n' > "$TMPROOT/built.json"
  local got
  printf '145 apparatus  # снят\n' > "$TMPROOT/ex.txt"
  got="$(build_json 2026-10-07 abc1234 "$TMPROOT/chitalnya-2026-10-07.zip" 23753 "$TMPROOT/built.json" "$TMPROOT/ex.txt")"
  local ex_sha; ex_sha="$(sha256sum "$TMPROOT/ex.txt" | cut -d' ' -f1)"
  local sha md5
  sha="$(sha256sum "$TMPROOT/chitalnya-2026-10-07.zip" | cut -d' ' -f1)"
  md5="$(md5sum "$TMPROOT/chitalnya-2026-10-07.zip" | cut -d' ' -f1)"
  jq -e --arg sha "$sha" --arg md5 "$md5" --arg ex "$ex_sha" '
    .format == 1 and .file == "chitalnya-2026-10-07.zip" and .date == "2026-10-07"
    and .commit == "abc1234" and .size == 16 and .sha256 == $sha and .md5 == $md5
    and .files == 23753 and .works == 2 and .exclude_sha256 == $ex
    and .catalog_ids == [49, 50] and .work_ids == [49, 50, 51]' <<<"$got" >/dev/null ||
    fail "build.json не тот: $got"
}

test_offline_accept_build_json_carries_page_lists() {
  printf 'zip' > "$TMPROOT/chitalnya-2026-10-07.zip"
  printf '{"catalog_ids":[49],"work_ids":[49,51],"page_ids":{"49":[1,2],"51":[3]},"page_ids_sha256":{"49":"hash1","51":"hash2"},"allowed_pages_sha256":{"49":"initial1","51":"initial2"}}\n' > "$TMPROOT/built.json"
  build_json 2026-10-07 abc1234 "$TMPROOT/chitalnya-2026-10-07.zip" 3 "$TMPROOT/built.json" /dev/null |
    jq -e '.page_ids == {"49":[1,2],"51":[3]} and .page_ids_sha256["51"] == "hash2" and .allowed_pages_sha256["49"] == "initial1"' >/dev/null ||
    fail "состав полос, включая служебные работы, потерян в build.json"
}

# Адрес живой читальни для ссылок «эта страница в читальне онлайн» и для
# самопроверки внешних ссылок — это PROD_API_URL без косой в конце. Без него
# cmd/staticsite берёт PUBLIC_BASE_URL локального .env (обычно пусто) и
# архив молча теряет ссылки на сайт.
test_prod_base_trims_slash() {
  assert_eq "https://lib.example.org" "$(PROD_API_URL=https://lib.example.org/ prod_base)" "с косой"
  assert_eq "https://lib.example.org" "$(PROD_API_URL=https://lib.example.org prod_base)" "без косой"
}

test_build_and_check_get_prod_base() {
  local src="$TESTS_DIR/../static-release.sh"
  grep -qE 'staticsite build .*-base "\$\(prod_base\)"' "$src" ||
    fail "сборка не получает -base из PROD_API_URL"
  grep -q -- '-reader-assets "$READER_ASSETS"' "$src" ||
    fail "сборка не получает -reader-assets"
  grep -qE 'staticsite check .*-allow "\$\(prod_base\)/"' "$src" ||
    fail "самопроверка не получает -allow из PROD_API_URL"
}

test_reader_assets_failure_stops_release() {
  local fake_repo="$TMPROOT/repo" dest="$TMPROOT/archive"
  mkdir -p "$fake_repo/frontend/node_modules/.bin"
  touch "$fake_repo/frontend/node_modules/.bin/pagefind"
  chmod +x "$fake_repo/frontend/node_modules/.bin/pagefind"
  if (
    REPO_ROOT="$fake_repo"
    PROD_API_URL=https://lib.example.org
    load_config() { :; }
    npm() {
      printf '%s\n' "$PWD $*" > "$TMPROOT/npm"
      return 42
    }
    fetch_prod_works() { touch "$TMPROOT/fetched"; }
    main "$dest"
  ) >"$TMPROOT/error" 2>&1; then
    fail "выпуск продолжился после сбоя Vite"
  fi
  assert_eq "$fake_repo/frontend run build:offline" "$(cat "$TMPROOT/npm")" "сборка ресурсов"
  grep -q 'сборка ресурсов офлайн-читалки не удалась' "$TMPROOT/error" || fail "причина сбоя потерялась"
  [[ ! -e "$TMPROOT/fetched" && ! -e "$dest" ]] || fail "после сбоя Vite выпуск начал собирать архив"
}

stub_issue_routes() {
  STUB_JOURNALS='[{"id":2,"slug":"vestnik","title":"Вестник","issues_total":1,"closed":false}]'
  STUB_JOURNAL='{"journal":{"id":2,"slug":"vestnik","title":"Вестник","closed":false},
    "years":[{"year":1924,"issues":[{"id":7,"work_id":80,"label":"1—2"}]}]}'
  STUB_ISSUE_WORK='{"id":80,"role":"journal_issue","title":"Вестник, 1924, № 1—2","closed":false,
    "journal_issue":{"issue_id":7,"journal_id":2,"journal_slug":"vestnik","journal_title":"Вестник","year":1924,"label":"1—2"}}'
  STUB_ARTICLES='[{"id":10,"work_id":80,"title":"Раздел","children":[
    {"id":11,"work_id":80,"title":"Доклад","article_kind":"статья","start_page":1,"end_page":2,"order_number":1}]}]'
  STUB_ISSUE_PAGES='[{"page_number":1}]'
  STUB_MAP_RC=0
  curl() {
    local out="" prev="" a
    for a in "$@"; do
      [[ "$prev" == -o ]] && out="$a"
      prev="$a"
    done
    case "$prev" in
      */api/journals) printf '%s' "$STUB_JOURNALS" > "$out" ;;
      */api/journals/vestnik) printf '%s' "$STUB_JOURNAL" > "$out" ;;
      */api/works/80) printf '%s' "$STUB_ISSUE_WORK" > "$out" ;;
      */api/works/80/chapters) printf '%s' "$STUB_ARTICLES" > "$out" ;;
      */api/works/80/page-map)
        printf '%s' "$STUB_ISSUE_PAGES" > "$out"
        return "$STUB_MAP_RC" ;;
      *) return 1 ;;
    esac
  }
}

test_issue_release_collects_public_rows_and_strips() (
  stub_issue_routes
  ( PROD_API_URL=https://lib.example/ fetch_prod_issues "$TMPROOT/issues.json" ) ||
    { fail "открытый номер не получен"; exit 1; }
  jq -e 'length == 1 and (.[0] | .journal_id == 2 and .journal_slug == "vestnik"
    and .year == 1924 and .issue_id == 7 and .work_id == 80 and .label == "1—2"
    and .articles == [{id:11,title:"Доклад",start_page:1,end_page:2,order_number:1}]
    and .page_ids == [1])' "$TMPROOT/issues.json" >/dev/null ||
    fail "неверный список номеров, статей или полос"
)

test_issue_release_refuses_failed_incomplete_and_inconsistent_responses() (
  stub_issue_routes
  STUB_MAP_RC=22
  if ( fetch_prod_issues "$TMPROOT/issues.json" ) 2>/dev/null; then fail "HTTP-ошибка принята"; exit 1; fi
  STUB_MAP_RC=0
  STUB_ISSUE_PAGES='[{"status":"вычитана"}]'
  if ( fetch_prod_issues "$TMPROOT/issues.json" ) 2>/dev/null; then fail "неполная карта принята"; exit 1; fi
  STUB_ISSUE_PAGES='[{"page_number":1}]'
  STUB_ISSUE_WORK="$(jq '.id=81' <<< "$STUB_ISSUE_WORK")"
  if ( fetch_prod_issues "$TMPROOT/issues.json" ) 2>/dev/null; then fail "чужой ID работы принят"; exit 1; fi
  STUB_JOURNAL="$(jq '.years=[]' <<< "$STUB_JOURNAL")"
  if ( fetch_prod_issues "$TMPROOT/issues.json" ) 2>/dev/null; then fail "неполный список номеров принят"; exit 1; fi
)

test_issue_release_preserves_build_metadata() {
  printf 'zip' > "$TMPROOT/archive.zip"
  printf '{"catalog_ids":[49],"work_ids":[49,80],"issue_ids":[80],"issues":[{"work_id":80,"articles":[]}]}' > "$TMPROOT/built.json"
  build_json 2026-10-07 abc "$TMPROOT/archive.zip" 3 "$TMPROOT/built.json" /dev/null |
    jq -e '.catalog_ids == [49] and .issue_ids == [80] and .issues == [{work_id:80,articles:[]}]' >/dev/null ||
    fail "в build.json потерян состав журнальных номеров"
}

run_edition_release() (
  set -e
  REPO_ROOT="$TMPROOT/repo"
  STATIC_EXCLUDE="$TMPROOT/exclude"
  PROD_API_URL=https://lib.example
  mkdir -p "$REPO_ROOT/frontend/node_modules/.bin"
  touch "$REPO_ROOT/frontend/node_modules/.bin/pagefind" "$STATIC_EXCLUDE"
  chmod +x "$REPO_ROOT/frontend/node_modules/.bin/pagefind"
  load_config() { :; }
  npm() { :; }
  npx() {
    mkdir -p "${!#}/pagefind"
    printf 'pagefind' > "${!#}/pagefind/pagefind.js"
  }
  git() { printf 'abcd\n'; }
  go() {
    printf '%s\n' "$*" >> "$TMPROOT/go"
    if [[ "$1" == build ]]; then
      while [[ "$1" != -o ]]; do shift; done
      printf 'serve' > "$2"
      return
    fi
    case "$3" in
      children) : ;;
      build)
        local out="" built="" prev="" arg no_search=false
        for arg in "$@"; do
          [[ "$prev" != -out ]] || out="$arg"
          [[ "$prev" != -built ]] || built="$arg"
          [[ "$arg" != -no-search ]] || no_search=true
          prev="$arg"
        done
        mkdir -p "$out/works/49"
        printf 'Текст тома' > "$out/works/49/index.html"
        if [[ "$no_search" == false ]]; then
          mkdir -p "$out/search"
          printf 'Поиск' > "$out/search/index.html"
        fi
        printf '{"catalog_ids":[49],"work_ids":[49]}' > "$built"
        cp "$built" "$out/composition.json" ;;
      check) [[ -s "${!#}/works/49/index.html" ]] ;;
    esac
  }
  curl() {
    local out="" prev="" arg
    for arg in "$@"; do
      [[ "$prev" != -o ]] || out="$arg"
      prev="$arg"
    done
    printf '%s\n' "$prev" >> "$TMPROOT/requests"
    case "$prev" in
      */api/works\?*) printf '[{"id":49,"edition_id":7}]' > "$out" ;;
      */49/page-map)
        printf '[{"page_number":1}]' > "$out"
        printf 200 ;;
      */49/chapters) printf '[]' > "$out" ;;
      */api/journals)
        printf '[{"id":2,"slug":"vestnik","title":"Вестник","issues_total":1}]' > "$out" ;;
      */api/journals/vestnik)
        printf '{"journal":{"id":2,"slug":"vestnik","title":"Вестник"},"years":[{"year":1924,"issues":[{"id":7,"work_id":80,"label":"1"}]}]}' > "$out" ;;
      */80)
        printf '{"id":80,"role":"journal_issue","title":"Вестник, 1924, № 1","journal_issue":{"issue_id":7,"journal_id":2,"journal_slug":"vestnik","journal_title":"Вестник","year":1924,"label":"1"}}' > "$out" ;;
      */80/chapters) printf '[]' > "$out" ;;
      */80/page-map)
        [[ "${STUB_EDITION_RELEASE_MAP_RC:-22}" == 0 ]] || return 22
        printf '[{"page_number":1}]' > "$out" ;;
      *) return 1 ;;
    esac
  }
  main "$TMPROOT/archive"
)

test_release_creates_two_zip_files_from_the_same_corpus() (
  STATIC_EDITION=7 run_edition_release > "$TMPROOT/log" 2>&1 || { cat "$TMPROOT/log"; exit 1; }
  local name="chitalnya-$(date -u +%F)" variant files
  cd "$TMPROOT/archive"
  for variant in "$name" "$name-bez-poiska"; do
    [[ -s "$variant.zip" && -s "$variant.build.json" && -s "$variant.zip.sha256" ]] ||
      { fail "неполный комплект $variant"; exit 1; }
    sha256sum --status -c "$variant.zip.sha256" || { fail "неверная сумма $variant"; exit 1; }
    files="$(unzip -Z1 "$variant.zip")"
    [[ "$files" == *"$variant/works/49/index.html"* ]] ||
      { fail "в $variant нет тома"; exit 1; }
    if [[ "$variant" == "$name-bez-poiska" ]]; then
      [[ "$files" != *'/search/'* && "$files" != *'/pagefind/'* && "$files" != *'/serve-'* ]] ||
        { fail "в $variant остались файлы поиска"; exit 1; }
    else
      [[ "$files" == *'/search/index.html'* && "$files" == *'/pagefind/pagefind.js'* && "$files" == *'/serve-linux'* ]] ||
        { fail "в $variant не собрался комплект поиска"; exit 1; }
    fi
    jq -e --arg file "$variant.zip" '.file == $file and .work_ids == [49]' "$variant.build.json" >/dev/null ||
      { fail "неверный состав $variant"; exit 1; }
  done
  assert_eq 1 "$(grep -c '/api/works?' "$TMPROOT/requests")" "число запросов списка работ"
)

test_edition_release_skips_journal_requests_and_keeps_book_filters() (
  STATIC_EDITION=007 run_edition_release > "$TMPROOT/log" 2>&1
  if (( $? != 0 )); then
    cat "$TMPROOT/log"
    fail "сборка отдельного собрания остановилась" || exit 1
  fi
  if grep -Eq '/api/journals|/api/works/80' "$TMPROOT/requests"; then
    fail "сборка отдельного издания запросила журналы" || exit 1
  fi
  assert_book_filters_match || exit 1
  local step args
  for step in build check; do
    args="$(grep "staticsite $step " "$TMPROOT/go")"
    [[ "$args" == *' -edition 7'* && "$args" != *' -only-issues '* ]] ||
      { fail "неверный допуск $step: $args"; exit 1; }
  done
  [[ -s "$TMPROOT/archive/chitalnya-$(date -u +%F)/works/49/index.html" ]] ||
    fail "в выборочной сборке отсутствует том"
)

assert_book_filters_match() {
  local step args
  grep -q 'staticsite children .*prod-works.json' "$TMPROOT/go" ||
    { fail "номера служебных работ не запрашиваются"; return 1; }
  for step in build check; do
    args="$(grep "staticsite $step " "$TMPROOT/go")"
    [[ "$args" == *" -exclude $TMPROOT/exclude -only "*'.prod-works.json -only-pages '*'.only-pages.json'* ]] ||
      { fail "неверные книжные фильтры $step: $args"; return 1; }
  done
}

test_full_release_passes_book_and_journal_filters_to_both_commands() (
  STATIC_EDITION=0 STUB_EDITION_RELEASE_MAP_RC=0 run_edition_release > "$TMPROOT/log" 2>&1
  if (( $? != 0 )); then
    cat "$TMPROOT/log"
    fail "полная сборка остановилась на разрешённом номере" || exit 1
  fi
  assert_book_filters_match || exit 1
  local step args
  for step in build check; do
    args="$(grep "staticsite $step " "$TMPROOT/go")"
    [[ "$args" == *' -only-issues '*'.only-issues.json'* && "$args" != *' -edition '* ]] ||
      { fail "неверный допуск $step: $args"; exit 1; }
  done
)

test_edition_release_zero_keeps_journal_gate() (
  local value
  for value in '' 0 000; do
    STATIC_EDITION="$value" run_edition_release > "$TMPROOT/log" 2>&1
    if (( $? == 0 )); then
      fail "полная сборка прошла с недоступным номером" || exit 1
    fi
    grep -q '/80/page-map' "$TMPROOT/requests" || { cat "$TMPROOT/log"; exit 1; }
    grep -q 'карта полос работы 80' "$TMPROOT/log" || { cat "$TMPROOT/log"; exit 1; }
    ! grep -q 'staticsite build ' "$TMPROOT/go" || { fail "генерация началась после отказа допуска"; exit 1; }
  done
)

test_edition_release_rejects_invalid_id_before_fetching() (
  local value
  for value in -1 +0 0x0 nil 9223372036854775808 ' 7'; do
    STATIC_EDITION="$value" run_edition_release > "$TMPROOT/log" 2>&1
    if (( $? == 0 )); then
      fail "некорректный STATIC_EDITION=$value принят" || exit 1
    fi
    grep -q 'STATIC_EDITION' "$TMPROOT/log" && [[ ! -e "$TMPROOT/requests" ]] ||
      { cat "$TMPROOT/log"; fail "ошибка STATIC_EDITION обнаружена после запроса корпуса"; exit 1; }
  done
)

run_tests
