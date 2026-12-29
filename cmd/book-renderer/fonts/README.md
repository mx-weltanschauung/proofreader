# Резервный шрифт

`DejaVuSans-Digits.ttf` содержит арабско-индийские цифры, которых нет
в DejaVu Serif. Генератор встраивает его в PDF при первом использовании.
Лицензия лежит в [pkg/book/pdf_font](../../../pkg/book/pdf_font/LICENSE-DejaVu.txt).

Файл получен из DejaVu Sans 2.37 командой

```bash
python3 -m fontTools.subset DejaVuSans.ttf --unicodes=U+0660-0669,U+06F0-06F9 \
  --output-file=DejaVuSans-Digits.ttf
```
