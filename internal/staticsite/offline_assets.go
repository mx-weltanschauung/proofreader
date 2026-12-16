package staticsite

import (
	"bytes"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"regexp"
)

const (
	readerAssetDir = "assets/reader/"
	readerScript   = "reader.js"
	readerStyle    = "reader.css"
)

var readerFont = regexp.MustCompile(`^fonts/(andika|fira-sans|literata)-(cyrillic|latin)-(400|700)-(normal|italic)\.woff2?$`)

type readerAsset struct {
	name string
	data []byte
}

// readReaderAssets проверяет комплект целиком до записи страниц. Сборка Go
// может работать со встроенными стилями и не запускает Vite сама.
func readReaderAssets(dir string) ([]readerAsset, error) {
	if dir == "" {
		return nil, nil
	}
	dir = filepath.Clean(dir)
	info, err := os.Lstat(dir)
	if err != nil {
		return nil, err
	}
	if info.Mode()&os.ModeSymlink != 0 {
		return nil, fmt.Errorf("%s: символическая ссылка", dir)
	}
	root, err := os.OpenRoot(dir)
	if err != nil {
		return nil, err
	}
	defer root.Close()

	var assets []readerAsset
	required := map[string]bool{readerScript: false, readerStyle: false}
	err = fs.WalkDir(root.FS(), ".", func(name string, entry fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if entry.Type()&os.ModeSymlink != 0 {
			return fmt.Errorf("%s: символическая ссылка", name)
		}
		if entry.IsDir() {
			if name == "." || name == "fonts" {
				return nil
			}
			return fs.SkipDir
		}
		_, needed := required[name]
		if !needed && name != "LICENSE-andika.txt" && name != "LICENSE-fira-sans.txt" &&
			name != "LICENSE-literata.txt" && !readerFont.MatchString(name) {
			return nil
		}
		if !entry.Type().IsRegular() {
			return fmt.Errorf("%s: нужен обычный файл", name)
		}
		data, err := root.ReadFile(name)
		if err != nil {
			return err
		}
		if needed {
			if len(bytes.TrimSpace(data)) == 0 {
				return fmt.Errorf("%s: обязательный файл пуст", name)
			}
			required[name] = true
		}
		assets = append(assets, readerAsset{name: name, data: data})
		return nil
	})
	if err != nil {
		return nil, err
	}
	for _, name := range []string{readerScript, readerStyle} {
		if !required[name] {
			return nil, fmt.Errorf("нет обязательного файла %s", name)
		}
	}
	return assets, nil
}
