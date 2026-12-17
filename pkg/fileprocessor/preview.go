package fileprocessor

import (
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
)

// ExtractPageImage сохраняет исходное разрешение. Потери допускаем только
// при выигрыше больше чем вдвое относительно WebP без потерь.
func (p *Processor) ExtractPageImage(filePath string, pageNum int, outputDir string) (string, error) {
	raster, err := p.extractRaster(filePath, pageNum, outputDir)
	if err != nil {
		return "", err
	}
	defer os.Remove(raster)
	lossless := strings.TrimSuffix(raster, filepath.Ext(raster)) + ".webp"
	lossy := lossless + ".q85"
	defer os.Remove(lossy)
	full, err := encodeWebP(raster, lossless, "-lossless", "-q", "75")
	if err != nil {
		return "", err
	}
	small, err := encodeWebP(raster, lossy, "-q", "85")
	if err != nil {
		return "", err
	}
	if 2*small < full {
		if err := os.Rename(lossy, lossless); err != nil {
			return "", err
		}
	}
	return lossless, nil
}

func encodeWebP(src, dst string, args ...string) (int64, error) {
	cmd := exec.Command("cwebp", append(args, "-quiet", "-m", "4", src, "-o", dst)...)
	if out, err := cmd.CombinedOutput(); err != nil {
		return 0, fmt.Errorf("cwebp: %w: %s", err, out)
	}
	info, err := os.Stat(dst)
	if err != nil {
		return 0, err
	}
	if info.Size() == 0 {
		return 0, fmt.Errorf("cwebp produced an empty file")
	}
	return info.Size(), nil
}

// ExtractLegacyPNG обновляет скан по уже выданному ключу с расширением .png.
func (p *Processor) ExtractLegacyPNG(filePath string, pageNum int, outputDir string) (string, error) {
	raster, err := p.extractRaster(filePath, pageNum, outputDir)
	if err != nil || filepath.Ext(raster) == ".png" {
		return raster, err
	}
	// Для DjVu ddjvu выдаёт TIFF. Преобразуем его в PNG без потерь.
	defer os.Remove(raster)
	tmp := raster + ".webp"
	defer os.Remove(tmp)
	if _, err := encodeWebP(raster, tmp, "-lossless"); err != nil {
		return "", err
	}
	dst := raster + ".png"
	if err := exec.Command("dwebp", tmp, "-o", dst).Run(); err != nil {
		return "", fmt.Errorf("dwebp: %w", err)
	}
	return dst, nil
}
