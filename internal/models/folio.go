package models

import "strconv"

// PrintedFolio подписывает колонцифру по правилам тома. Ноль и
// отрицательные номера относятся к листам вне печатного счёта.
func PrintedFolio(n int, numbering string) string {
	if n <= 0 {
		return ""
	}
	if numbering != NumberingRoman || n > 3999 {
		return strconv.Itoa(n)
	}
	letters := ""
	for _, digit := range []struct {
		num  int
		text string
	}{{1000, "M"}, {900, "CM"}, {500, "D"}, {400, "CD"}, {100, "C"}, {90, "XC"}, {50, "L"}, {40, "XL"}, {10, "X"}, {9, "IX"}, {5, "V"}, {4, "IV"}, {1, "I"}} {
		for n >= digit.num {
			letters += digit.text
			n -= digit.num
		}
	}
	return letters
}
