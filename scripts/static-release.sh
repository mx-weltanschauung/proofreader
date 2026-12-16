#!/usr/bin/env bash
# static-release.sh — статическая читальня: сборка из локальной базы,
# самопроверка и два ZIP из одного состава.
# Спека: docs/superpowers/specs/2026-10-06-static-reading-room-design.md,
# выкладка — docs/superpowers/specs/2026-10-07-static-reading-room-publish-design.md
#
#   scripts/static-release.sh [каталог]          # весь корпус → static/
#   STATIC_EDITION=7 scripts/static-release.sh   # одно издание (замер)
#
# Состав томов сверяется по GET /api/works, журнальных номеров — отдельно
# по GET /api/journals и картам работ. Результат — chitalnya-<дата>.zip
# с поиском и chitalnya-<дата>-bez-poiska.zip для чтения. У каждого ZIP
# свой файл суммы и build.json с составом.
set -Eeuo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

# Живая читальня, с которой сверяется состав (её адрес, например
# https://lib.example.org). Умолчания нет: сверка с чужим сайтом молча
# выпустила бы архив не того состава. Тот же PROD_API_URL, что у takedown.sh.
PROD_API_URL="${PROD_API_URL:-}"
# Потолок списка работ: GET /api/works режет по limit, и обрезанный список
# молча выкинул бы тома из архива.
PROD_WORKS_LIMIT=100000

# fetch_prod_works <файл> — список работ боевого (каталог без передних
# листов) в файл. Сбой, пустой список и список, упёршийся в потолок, — отказ.
# prod_base — адрес живой читальни без косой в конце: на него ведут ссылки
# «эта страница в читальне онлайн», им же самопроверка ограничивает внешние
# ссылки. Берётся из PROD_API_URL, а не из PUBLIC_BASE_URL локального .env:
# тот смотрит на локальный бэкенд (или пуст), и архив молча терял бы ссылки.
prod_base() { printf '%s' "${PROD_API_URL%/}"; }

fetch_prod_works() {
  local out="$1" n
  curl -fsS --max-time 60 -o "$out" "$PROD_API_URL/api/works?limit=$PROD_WORKS_LIMIT" ||
    die "не удалось получить список работ боевого ($PROD_API_URL/api/works)"
  n="$(jq 'if type == "array" then length else error("не массив") end' "$out")" ||
    die "список работ боевого не разобран: $out"
  (( n > 0 )) || die "боевой отдал пустой список работ — собирать нечего"
  (( n < PROD_WORKS_LIMIT )) || die "список работ боевого упёрся в потолок $PROD_WORKS_LIMIT"
}

# fetch_apparatus_pages <static-exclude.txt> <файл> — полосы боевого у работ
# со снятым аппаратом («N apparatus», кроме снятых целиком): {"N": [номера…]}
# из GET /api/works/N/page-map. Самопроверка (-prod-pages) сверяет с ними
# сборку: аппарат вырезан по локальной разметке is_apparatus, а снимали его на
# боевом по своей, и разойтись они могут. Нет таких работ — пустой объект.
fetch_apparatus_pages() {
  local exclude="$1" out="$2" one="$2.one" acc='{}' id
  for id in $(sed 's/#.*//' "$exclude" |
    awk 'NF == 1 { whole[$1] = 1 } NF == 2 && $2 == "apparatus" { app[$1] = 1 }
         END { for (i in app) if (!(i in whole)) print i }'); do
    curl -fsS --max-time 60 -o "$one" "$PROD_API_URL/api/works/$id/page-map" ||
      die "полосы работы $id на боевом не получены ($PROD_API_URL/api/works/$id/page-map)"
    acc="$(jq -c --arg id "$id" --slurpfile p "$one" '. + {($id): [$p[0][].page_number]}' <<<"$acc")" ||
      die "полосы работы $id на боевом не разобраны"
  done
  rm -f "$one"
  printf '%s\n' "$acc" > "$out"
}

# merge_page_maps <id> <файл> [<id> <файл>…] — карты полос боевого
# (GET /api/works/N/page-map: [{page_number, status}]) в один объект
# {"N": [номера…]} на stdout. Файл не из массива записей с page_number —
# отказ: иначе работа молча вышла бы без полос или со всеми.
merge_page_maps() {
  local acc='{}' id file
  while (( $# >= 2 )); do
    id="$1" file="$2"
    shift 2
    acc="$(jq -c --arg id "$id" --slurpfile p "$file" \
      '. + {($id): ($p[0] | if type == "array" then [.[].page_number | if type == "number" then . else error("page_number") end] else error("не массив") end)}' \
      <<<"$acc")" || { echo "карта полос работы $id не разобрана: $file" >&2; return 1; }
  done
  printf '%s\n' "$acc"
}

# fetch_work_pages <список работ боевого> <файл> [<файл с номерами служебных
# работ>] — полосы боевого по каждой работе списка (-only) в файл для
# -only-pages: {"N": [номера…]}. Архив не должен опережать сайт и на уровне
# полосы: закрытую на боевом главу анонимная карта не показывает, и её полос в
# архиве нет. У работы списка сбой запроса и 404 — отказ: «карты нет» нельзя
# читать как «закрытого нет». Служебные работы (передние листы; в
# GET /api/works их нет, номера даёт `staticsite children`) спрашиваются так
# же, но их 404 значит «закрыта на боевом или ещё не выложена»: работа просто
# не попадает в файл, и сборка исключает её из архива. Любой другой сбой — отказ.
fetch_work_pages() {
  local list="$1" out="$2" kids_file="${3:-}" one="$2.one" id code
  local -a args=()
  for id in $(jq -r '.[].id' "$list"); do
    code="$(curl -sS --max-time 60 -o "$one" -w '%{http_code}' "$PROD_API_URL/api/works/$id/page-map")" ||
      die "полосы работы $id на боевом не получены ($PROD_API_URL/api/works/$id/page-map)"
    [[ "$code" == 200 ]] || die "полосы работы $id на боевом: HTTP $code ($PROD_API_URL/api/works/$id/page-map)"
    args+=("$id" "$one.$id")
    mv "$one" "$one.$id"
  done
  if [[ -n "$kids_file" ]]; then
    for id in $(cat "$kids_file"); do
      code="$(curl -sS --max-time 60 -o "$one" -w '%{http_code}' "$PROD_API_URL/api/works/$id/page-map")" ||
        die "полосы служебной работы $id на боевом не получены ($PROD_API_URL/api/works/$id/page-map)"
      case "$code" in
        200) args+=("$id" "$one.$id"); mv "$one" "$one.$id" ;;
        404) log "служебная работа $id: на боевом её нет (закрыта или не выложена) — в архив не идёт" ;;
        *) die "полосы служебной работы $id на боевом: HTTP $code" ;;
      esac
    done
  fi
  merge_page_maps "${args[@]}" > "$out" || { rm -f "$one".*; die "карты полос боевого не разобраны"; }
  rm -f "$one" "$one".*
}

# Снимок оглавлений только для ссылок на сайт. Недоступное или неполное
# оглавление оставляет работу без подтверждённых адресов глав.
fetch_public_chapters() (
  local pages="$1" out="$2" id scratch ids base
  base="$(prod_base)"
  scratch="$(mktemp -d)" || die "не удалось создать временный каталог для оглавлений"
  trap 'rm -rf -- "$scratch"' EXIT
  ids="$(jq -r 'keys[] | select(test("^[1-9][0-9]*$"))' "$pages")" || die "не удалось прочитать список работ для оглавлений"
  : > "$scratch/records"
  for id in $ids; do
    if curl -q -fsS --max-time 60 -o "$scratch/toc" "$base/api/works/$id/chapters" &&
      jq -cse --arg id "$id" '
        def whole: type == "number" and . == floor;
        def chapter: .work_id == ($id | tonumber) and .parent_id == null
          and (.id | whole and . > 0) and (.start_page | whole and . > 0)
          and (.end_page | whole) and .end_page >= .start_page
          and (.order_number | whole) and (.title | type == "string" and length > 0)
          and (.slug | type == "string") and .closed != true and (.closed_by // "") == "";
        if length == 1 and (.[0] | type == "array" and all(.[]; chapter)
          and (map(.id) | length == (unique | length)))
        then {($id): [.[0][] | {id, work_id, title, slug, start_page, end_page, order_number}]}
        else error("оглавление не разобрано") end' "$scratch/toc" >> "$scratch/records"; then
      continue
    fi
    log "оглавление работы $id недоступно: используем ссылки на полосы"
  done
  jq -cs 'add // {}' "$scratch/records" > "$out" || die "снимок оглавлений не записан"
)

# fetch_prod_issues ФАЙЛ — отдельный список -only-issues. Номера берутся
# с полки журналов, статьи и полосы — по публичным адресам каждой работы.
fetch_prod_issues() (
  local out="$1" base scratch journal slug issue work
  base="$(prod_base)"
  scratch="$(mktemp -d)" || die "не удалось создать каталог сверки журналов"
  trap 'rm -rf -- "$scratch"' EXIT
  : > "$scratch/records"
  curl -q -fsS --max-time 60 -o "$scratch/journals" "$base/api/journals" ||
    die "список журналов боевого недоступен"
  jq -cs '
    def positive: type == "number" and . > 0 and . == floor;
    if length != 1 then error("список журналов") else .[0] end
    | if type == "array" and all(.[];
        (.id | positive) and (.slug | type == "string" and test("^[a-z0-9-]{1,64}$"))
        and (.title | type == "string" and length > 0) and .closed != true
        and (.issues_total | type == "number" and . >= 0 and . == floor))
      and ((map(.id) | unique | length) == length)
      and ((map(.slug) | unique | length) == length)
    then .[] else error("список журналов") end' "$scratch/journals" > "$scratch/list" ||
    die "список журналов боевого не разобран"
  while IFS= read -r journal; do
    slug="$(jq -r '.slug' <<< "$journal")"
    curl -q -fsS --max-time 60 -o "$scratch/detail" "$base/api/journals/$slug" ||
      die "журнал $slug недоступен"
    jq -cs --argjson j "$journal" '
      def positive: type == "number" and . > 0 and . == floor;
      if length != 1 then error("данные журнала") else .[0] end
      | if (.journal | .id == $j.id and .slug == $j.slug and .title == $j.title and .closed != true)
        and (.years | type == "array" and all(.[];
          (.year | positive) and (.issues | type == "array" and all(.[];
            (.id | positive) and (.work_id | positive) and (.label | type == "string" and length > 0)))))
        and ([.years[].issues[]] | length == $j.issues_total)
      then .years[] | .year as $year | .issues[]
        | {journal_id:$j.id,journal_slug:$j.slug,journal_title:$j.title,
           year:$year,issue_id:.id,work_id,label}
      else error("состав журнала изменился") end' "$scratch/detail" > "$scratch/issues" ||
      die "данные журнала $slug расходятся со списком"
    while IFS= read -r issue; do
      work="$(jq -r '.work_id' <<< "$issue")"
      curl -q -fsS --max-time 60 -o "$scratch/work" "$base/api/works/$work" ||
        die "работа номера $work недоступна"
      curl -q -fsS --max-time 60 -o "$scratch/chapters" "$base/api/works/$work/chapters" ||
        die "статьи работы $work недоступны"
      curl -q -fsS --max-time 60 -o "$scratch/pages" "$base/api/works/$work/page-map" ||
        die "карта полос работы $work недоступна"
      jq -cne --argjson i "$issue" --slurpfile work "$scratch/work" \
        --slurpfile chapters "$scratch/chapters" --slurpfile pages "$scratch/pages" '
        def positive: type == "number" and . > 0 and . == floor;
        def chapter:
          if type == "object" and .work_id == $i.work_id and .closed != true
            and ((.closed_by // "") == "") and ((.children // []) | type == "array")
          then ., ((.children // [])[] | chapter)
          else error("глава номера") end;
        if ($work | length) == 1 and ($chapters | length) == 1 and ($pages | length) == 1
          and ($work[0] | .id == $i.work_id and .role == "journal_issue" and .closed != true
            and ((.closed_by // "") == "") and (.title | type == "string" and length > 0)
            and (.journal_issue | .issue_id == $i.issue_id and .journal_id == $i.journal_id
              and .journal_slug == $i.journal_slug and .journal_title == $i.journal_title
              and .year == $i.year and .label == $i.label))
          and ($chapters[0] | type == "array") and ($pages[0] | type == "array")
        then $i + {title:$work[0].title,
          articles:[$chapters[0][] | chapter | select(.article_kind != null)
            | if (.id | positive) and (.title | type == "string" and length > 0)
                 and (.start_page | positive) and (.end_page | positive) and .end_page >= .start_page
                 and (.order_number | type == "number" and . >= 0 and . == floor)
              then {id,title,start_page,end_page,order_number} else error("статья номера") end],
          page_ids:[$pages[0][] | .page_number | if positive then . else error("page_number") end]}
        else error("неполные или несовпадающие данные номера") end' >> "$scratch/records" ||
        die "работа номера $work: не разобраны заглавие, статьи или полосы"
    done < "$scratch/issues"
  done < "$scratch/list"
  jq -cs . "$scratch/records" > "$out" || die "список номеров не записан"
)

# build_json <дата> <коммит> <zip> <число файлов> <состав> <исключения> —
# сведения о сборке (chitalnya-<дата>.build.json). <состав> — файл -built
# генератора, с полосами и их контрольными суммами. SHA-256 списка исключений, с которым
# собран архив, сверяет static-publish.sh: сборка, собранная до снятия, не
# должна уехать в бакет после него.
build_json() {
  local date="$1" commit="$2" zip="$3" files="$4" built="$5" exclude="$6"
  jq -n --arg date "$date" --arg commit "$commit" --arg file "$(basename "$zip")" \
    --argjson size "$(stat -c %s "$zip")" \
    --arg sha256 "$(sha256sum "$zip" | cut -d' ' -f1)" \
    --arg md5 "$(md5sum "$zip" | cut -d' ' -f1)" \
    --argjson files "$files" --slurpfile built "$built" \
    --arg exclude_sha256 "$(sha256sum "$exclude" | cut -d' ' -f1)" \
    '{format: 1, file: $file, date: $date, commit: $commit, size: $size,
      sha256: $sha256, md5: $md5, files: $files,
      works: ($built[0].catalog_ids | length),
      catalog_ids: $built[0].catalog_ids, work_ids: $built[0].work_ids,
      issue_ids: ($built[0].issue_ids // []), issues: ($built[0].issues // []),
      page_ids: $built[0].page_ids, page_ids_sha256: $built[0].page_ids_sha256,
      allowed_pages_sha256: $built[0].allowed_pages_sha256,
      exclude_sha256: $exclude_sha256}'
}

main() (
  load_config
  [[ -n "$PROD_API_URL" ]] || die "задайте PROD_API_URL — адрес живой читальни, с которой сверяется состав"

  local DATE NAME DEST EXCLUDE PROD BUILT PRODPAGES ONLYPAGES ONLYISSUES PUBLICCHAPTERS READER_ASSETS
  DATE="$(date -u +%F)"
  NAME="chitalnya-$DATE"
  DEST="${1:-$REPO_ROOT/static}"
  EXCLUDE="${STATIC_EXCLUDE:-$REPO_ROOT/instance/static-exclude.txt}"
  [[ -f "$EXCLUDE" ]] || EXCLUDE=/dev/null
  READER_ASSETS="$REPO_ROOT/frontend/dist-offline"

  command -v zip >/dev/null || die "zip не найден (apt install zip)"
  command -v jq >/dev/null || die "jq не найден (apt install jq)"
  [[ -x "$REPO_ROOT/frontend/node_modules/.bin/pagefind" ]] || die "pagefind не установлен: cd frontend && npm install"

  local -a archives=("$NAME" "$NAME-bez-poiska")
  local archive suffix
  for archive in "${archives[@]}"; do
    for suffix in '' .zip .zip.sha256 .build.json; do
      [[ ! -e "$DEST/$archive$suffix" && ! -L "$DEST/$archive$suffix" ]] ||
        die "$DEST/$archive$suffix уже есть — соберите в другой каталог"
    done
  done

  local edition="${STATIC_EDITION:-0}"
  [[ "$edition" =~ ^[0-9]+$ ]] || die "STATIC_EDITION должен быть целым числом от 0 до 9223372036854775807"
  # Убираем ведущие нули, чтобы Go не разобрал ID как восьмеричное число.
  edition="${edition#"${edition%%[!0]*}"}"
  edition="${edition:-0}"
  [[ ${#edition} -lt 19 || ( ${#edition} -eq 19 && "$edition" < 9223372036854775808 ) ]] ||
    die "STATIC_EDITION должен быть целым числом от 0 до 9223372036854775807"
  log "ресурсы офлайн-читалки"
  (cd "$REPO_ROOT/frontend" && npm run build:offline) || die "сборка ресурсов офлайн-читалки не удалась"

  mkdir -p "$DEST"
  DEST="$(cd "$DEST" && pwd)"
  stage="$(mktemp -d "$DEST/.static-release.XXXXXXXX")"
  trap 'rm -rf -- "$stage"' EXIT

  PROD="$stage/$NAME.prod-works.json"
  PRODPAGES="$stage/$NAME.prod-pages.json"
  ONLYPAGES="$stage/$NAME.only-pages.json"
  ONLYISSUES="$stage/$NAME.only-issues.json"
  PUBLICCHAPTERS="$stage/$NAME.public-chapters.json"
  local -a scope_args=(-exclude "$EXCLUDE" -only "$PROD" -only-pages "$ONLYPAGES")

  log "состав боевого: $PROD_API_URL"
  fetch_prod_works "$PROD"
  fetch_apparatus_pages "$EXCLUDE" "$PRODPAGES"
  (cd "$REPO_ROOT" && go run ./cmd/staticsite children "$PROD") > "$ONLYPAGES.kids"
  fetch_work_pages "$PROD" "$ONLYPAGES" "$ONLYPAGES.kids"
  fetch_public_chapters "$ONLYPAGES" "$PUBLICCHAPTERS"
  if [[ "$edition" == 0 ]]; then
    fetch_prod_issues "$ONLYISSUES" || return 1
    scope_args+=(-only-issues "$ONLYISSUES")
  else
    scope_args+=(-edition "$edition")
  fi

  local OUT target platform serve commit
  local -a search_args
  commit="$(git -C "$REPO_ROOT" rev-parse --short HEAD)"
  for archive in "${archives[@]}"; do
    OUT="$stage/$archive"
    BUILT="$stage/$archive.built.json"
    search_args=()
    if [[ "$archive" != "$NAME" ]]; then
      search_args=(-no-search)
    fi

    log "генерация $archive"
    (cd "$REPO_ROOT" && go run ./cmd/staticsite build -out "$OUT" -date "$DATE" -base "$(prod_base)" \
      "${scope_args[@]}" "${search_args[@]}" -public-chapters "$PUBLICCHAPTERS" -built "$BUILT" -reader-assets "$READER_ASSETS")

    if [[ "$archive" == "$NAME" ]]; then
      log "индекс поиска по тексту"
      (cd "$REPO_ROOT/frontend" && npx --no-install pagefind --site "$OUT")

      log "сервер для архива"
      for target in linux/amd64:serve-linux windows/amd64:serve-windows.exe darwin/arm64:serve-macos darwin/amd64:serve-macos-intel; do
        platform="${target%%:*}"
        serve="${target#*:}"
        (cd "$REPO_ROOT" && CGO_ENABLED=0 GOOS="${platform%/*}" GOARCH="${platform#*/}" \
          go build -trimpath -ldflags='-s -w' -o "$OUT/$serve" ./cmd/staticserve)
      done
    fi

    log "самопроверка $archive"
    (cd "$REPO_ROOT" && go run ./cmd/staticsite check -allow "$(prod_base)/" \
      "${scope_args[@]}" "${search_args[@]}" -prod-pages "$PRODPAGES" "$OUT")

    (cd "$stage" && zip -qr -X "$archive.zip" "$archive" \
      && sha256sum "$archive.zip" > "$archive.zip.sha256")
    build_json "$DATE" "$commit" "$stage/$archive.zip" \
      "$(find "$OUT" -type f | wc -l)" "$BUILT" "$EXCLUDE" > "$stage/$archive.build.json"
  done

  cmp -s "$stage/$NAME/composition.json" "$stage/$NAME-bez-poiska/composition.json" ||
    die "составы двух архивов различаются — повторите сборку"
  for archive in "${archives[@]}"; do
    for suffix in '' .zip .zip.sha256 .build.json; do
      mv -T -n "$stage/$archive$suffix" "$DEST/$archive$suffix"
      [[ ! -e "$stage/$archive$suffix" ]] || die "$DEST/$archive$suffix уже есть"
    done
    log "готово: $DEST/$archive.zip ($(du -h "$DEST/$archive.zip" | cut -f1)), файлов: $(jq '.files' "$DEST/$archive.build.json"), работ каталога: $(jq '.works' "$DEST/$archive.build.json"), журнальных номеров: $(jq '.issue_ids | length' "$DEST/$archive.build.json")"
  done
)

# Источается тестом — тогда main не запускается.
if [[ "${BASH_SOURCE[0]}" == "${0}" ]]; then
  main "$@"
fi
