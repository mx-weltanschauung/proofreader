package main

import (
	"fmt"
	"io"
	"regexp"
	"strings"
	"time"

	"golang.org/x/net/html"

	"proofreader/internal/models"
)

var (
	htmlSpace = regexp.MustCompile(`[ \t\r\n\f]+`)
	ticks     = regexp.MustCompile("`+")
	// Экранируем текст HTML, который иначе мог бы стать разметкой Markdown.
	markdownText = strings.NewReplacer(
		"\\", "\\\\", "`", "\\`", "*", "\\*", "_", "\\_", "[", "\\[", "]", "\\]",
		"<", "\\<", ">", "\\>", "&", "\\&", "#", "\\#", "-", "\\-", "+", "\\+", "=", "\\=", "~", "\\~",
		".", "\\.", "!", "\\!", ")", "\\)",
	)
	markdownURL = strings.NewReplacer(" ", "%20", "<", "%3C", ">", "%3E", "\\", "%5C", "&", "&amp;")
)

func readReleaseNotes(source io.Reader) ([]models.ReleaseNote, error) {
	doc, err := html.Parse(source)
	if err != nil {
		return nil, err
	}
	var notes []models.ReleaseNote
	seen := map[string]bool{}
	for node := range doc.Descendants() {
		if node.Type != html.ElementNode || node.Data != "article" {
			continue
		}
		note, err := readReleaseArticle(node)
		if err != nil {
			return nil, fmt.Errorf("запись %q: %w", attribute(node, "id"), err)
		}
		if seen[note.Slug] {
			return nil, fmt.Errorf("повторяющийся якорь %q", note.Slug)
		}
		seen[note.Slug] = true
		notes = append(notes, note)
	}
	if len(notes) == 0 {
		return nil, fmt.Errorf("в HTML нет записей")
	}
	return notes, nil
}

func readReleaseArticle(article *html.Node) (models.ReleaseNote, error) {
	note := models.ReleaseNote{Slug: attribute(article, "id")}
	if strings.TrimSpace(note.Slug) == "" {
		return note, fmt.Errorf("укажите id у article")
	}
	var date, title *html.Node
	for node := range article.Descendants() {
		if node.Type != html.ElementNode {
			continue
		}
		switch node.Data {
		case "time":
			if date == nil {
				date = node
			}
		case "h2":
			if title == nil {
				title = node
			}
		}
	}
	if date == nil || title == nil {
		return note, fmt.Errorf("нужны дата в time[datetime] и заголовок в h2")
	}
	note.PublishedOn = attribute(date, "datetime")
	parsed, err := time.Parse(time.DateOnly, note.PublishedOn)
	if err != nil || parsed.Year() < 1 || parsed.Format(time.DateOnly) != note.PublishedOn {
		return note, fmt.Errorf("неверная дата %q", note.PublishedOn)
	}
	note.Title = strings.TrimSpace(htmlSpace.ReplaceAllString(textContent(title), " "))
	body, err := releaseBlocks(article, date, title)
	if err != nil {
		return note, err
	}
	note.BodyMarkdown = strings.Join(body, "\n\n")
	if note.Title == "" || note.BodyMarkdown == "" {
		return note, fmt.Errorf("заголовок и текст должны быть заполнены")
	}
	return note, nil
}

func attribute(node *html.Node, key string) string {
	for _, attr := range node.Attr {
		if attr.Key == key {
			return attr.Val
		}
	}
	return ""
}

func textContent(node *html.Node) string {
	var text strings.Builder
	for child := range node.Descendants() {
		if child.Type == html.TextNode {
			text.WriteString(child.Data)
		}
	}
	return text.String()
}

func releaseBlocks(parent, date, title *html.Node) ([]string, error) {
	var blocks []string
	for node := parent.FirstChild; node != nil; node = node.NextSibling {
		if node == title || node == date || node.Data == "a" && date.Parent == node {
			continue
		}
		switch {
		case node.Type == html.CommentNode || node.Type == html.TextNode && strings.TrimSpace(node.Data) == "":
			continue
		case node.Data == "p":
			body, err := releaseInline(node)
			if err != nil {
				return nil, err
			}
			if body = strings.Trim(body, " \n"); body != "" {
				blocks = append(blocks, body)
			}
		case node.Data == "pre":
			body := textContent(node)
			fence := codeFence(body, 3)
			blocks = append(blocks, fence+"\n"+strings.TrimSuffix(body, "\n")+"\n"+fence)
		case node.Data == "div" || node.Data == "header" || node.Data == "section":
			body, err := releaseBlocks(node, date, title)
			if err != nil {
				return nil, err
			}
			blocks = append(blocks, body...)
		default:
			return nil, fmt.Errorf("элемент %q вне абзаца или блока кода", node.Data)
		}
	}
	return blocks, nil
}

func releaseInline(parent *html.Node) (string, error) {
	var markdown strings.Builder
	for child := parent.FirstChild; child != nil; child = child.NextSibling {
		switch {
		case child.Type == html.CommentNode:
			continue
		case child.Type == html.TextNode:
			markdown.WriteString(markdownText.Replace(htmlSpace.ReplaceAllString(child.Data, " ")))
		case child.Data == "code":
			code := htmlSpace.ReplaceAllString(textContent(child), " ")
			fence := codeFence(code, 1)
			if strings.Contains(code, "`") || strings.HasPrefix(code, " ") || strings.HasSuffix(code, " ") {
				code = " " + code + " "
			}
			markdown.WriteString(fence + code + fence)
		case child.Data == "br":
			markdown.WriteString("\\\n")
		case child.Data == "a" || child.Data == "em" || child.Data == "strong" || child.Data == "span":
			body, err := releaseInline(child)
			if err != nil {
				return "", err
			}
			switch child.Data {
			case "a":
				if href := attribute(child, "href"); href != "" {
					body = "[" + body + "](<" + markdownURL.Replace(href) + ">)"
				}
			case "em":
				body = "*" + body + "*"
			case "strong":
				body = "**" + body + "**"
			}
			markdown.WriteString(body)
		default:
			return "", fmt.Errorf("неподдерживаемый элемент %q в абзаце", child.Data)
		}
	}
	return markdown.String(), nil
}

func codeFence(code string, minLength int) string {
	length := minLength
	for _, run := range ticks.FindAllString(code, -1) {
		length = max(length, len(run)+1)
	}
	return strings.Repeat("`", length)
}
