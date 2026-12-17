package fileprocessor

import (
	"bytes"
	"image"
	"image/color"
	"image/png"
	"math/rand"
	"os"
	"os/exec"
	"path/filepath"
	"testing"

	"github.com/go-pdf/fpdf"
)

func TestWebPCompression(t *testing.T) {
	for _, tool := range []string{"pdftoppm", "cwebp"} {
		if _, err := exec.LookPath(tool); err != nil {
			t.Skip(tool)
		}
	}
	for _, noisy := range []bool{false, true} {
		dir := t.TempDir()
		doc := fpdf.New("P", "mm", "A6", "")
		doc.AddPage()
		if noisy {
			src := image.NewRGBA(image.Rect(0, 0, 620, 870))
			r := rand.New(rand.NewSource(42))
			for y := 0; y < 870; y++ {
				for x := 0; x < 620; x++ {
					src.SetRGBA(x, y, color.RGBA{byte(r.Intn(32) + 220), byte(r.Intn(32) + 220), byte(r.Intn(32) + 220), 255})
				}
			}
			var buf bytes.Buffer
			if err := png.Encode(&buf, src); err != nil {
				t.Fatal(err)
			}
			options := fpdf.ImageOptions{ImageType: "PNG"}
			doc.RegisterImageOptionsReader("paper", options, &buf)
			doc.ImageOptions("paper", 0, 0, 105, 148, false, options, 0, "")
		}
		doc.Rect(5, 5, 20, 20, "F")
		pdf := filepath.Join(dir, "book.pdf")
		if err := doc.OutputFileAndClose(pdf); err != nil {
			t.Fatal(err)
		}
		path, err := NewProcessor().ExtractPageImage(pdf, 1, dir)
		if err != nil {
			t.Fatal(err)
		}
		got, err := os.ReadFile(path)
		if err != nil {
			t.Fatal(err)
		}
		if out, err := exec.Command("pdftoppm", "-r", "150", "-singlefile", "-png", pdf, filepath.Join(dir, "ref")).CombinedOutput(); err != nil {
			t.Fatal(err, string(out))
		}
		args := []string{"-lossless", "-q", "75"}
		if noisy {
			args = []string{"-q", "85"}
		}
		want, err := exec.Command("cwebp", append(args, "-m", "4", filepath.Join(dir, "ref.png"), "-o", "-")...).Output()
		if err != nil {
			t.Fatal(err)
		}
		if !bytes.Equal(got, want) {
			t.Errorf("noisy=%v: got %d bytes, want %d", noisy, len(got), len(want))
		}
	}
}
