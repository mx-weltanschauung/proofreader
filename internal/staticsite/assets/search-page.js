// Страница поиска статической читальни: заглавия — из window.TITLES (грузится
// тегом script и потому работает через file://).
(function () {
  'use strict';
  var S = window.ChitalnyaSearch;
  var root = '../';
  var KIND = { author: 'Автор', work: 'Том', chapter: 'Глава', collection: 'Подборка', document: 'Статья', event: 'Событие', article: 'Статья журнала', journal: 'Журнал' };
  var q = (new URLSearchParams(location.search).get('q') || '').trim();
  var titlesOut = document.getElementById('titles');
  document.getElementById('q').value = q;

  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }

  function hint(out, text) {
    out.textContent = '';
    out.appendChild(el('p', 'hint', text));
  }

  function showTitles() {
    titlesOut.textContent = '';
    if (!q) return;
    if (S.tooShort(q)) {
      hint(titlesOut, 'Запрос короче двух знаков.');
      return;
    }
    var r = S.match(window.TITLES || [], q, 200);
    var heading = r.items.some(function (t) { return t[0] === 'author' || t[0] === 'article'; }) ? 'Авторы и заглавия' : 'В заглавиях';
    titlesOut.appendChild(el('h2', null, heading + ' — ' + r.total));
    var ul = el('ul', 'results');
    r.items.forEach(function (t) {
      var li = el('li');
      li.appendChild(el('span', 'kind', KIND[t[0]] || ''));
      var a = el('a', null, t[1]);
      a.href = root + t[3];
      li.appendChild(a);
      if (t[2]) li.appendChild(el('span', 'sub', t[2]));
      ul.appendChild(li);
    });
    titlesOut.appendChild(ul);
  }

  showTitles();
})();
