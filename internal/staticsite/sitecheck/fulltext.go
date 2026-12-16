package sitecheck

import (
	"bytes"
	"os"
	"path/filepath"

	"proofreader/internal/staticsite/fulltext"
)

func (c *checker) checkFulltext() {
	dir := filepath.Join(c.opt.Dir, fulltext.Dir)
	entries, err := os.ReadDir(dir)
	if !c.fulltext && os.IsNotExist(err) {
		return // архивы до появления файлового индекса
	}
	if err != nil && !os.IsNotExist(err) {
		c.problem(fulltext.Dir, "не удалось прочитать индекс текста: %v", err)
		return
	}
	if !c.fulltext {
		c.problem(fulltext.Dir, "индекс текста не подключён на странице поиска")
		return
	}
	// Сверяем канонические данные с опубликованными полосами. Сравнение
	// целого файла проверяет каждый адрес, отрывок и словарную запись, а
	// также оболочку JS, лишние части и пропуски.
	expected := map[string]bool{}
	err = fulltext.Build(c.opt.Dir, func(file string, want []byte) error {
		expected[filepath.Base(file)] = true
		full := filepath.Join(c.opt.Dir, filepath.FromSlash(file))
		info, err := os.Lstat(full)
		if err != nil || !info.Mode().IsRegular() {
			c.problem(file, "отсутствует файл индекса текста")
			return nil
		}
		got, err := os.ReadFile(full)
		if err != nil {
			return err
		}
		if !bytes.Equal(got, want) {
			c.problem(file, "индекс текста расходится с адресами или содержимым полос")
		}
		return nil
	})
	if err != nil {
		c.problem(fulltext.Dir, "не удалось сверить индекс текста: %v", err)
		return
	}
	for _, entry := range entries {
		if !expected[entry.Name()] {
			c.problem(fulltext.Dir+"/"+entry.Name(), "лишняя часть индекса текста")
		}
	}
}
