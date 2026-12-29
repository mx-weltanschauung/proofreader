use std::ops::Range;

use tokio_util::sync::CancellationToken;
use unicode_linebreak::linebreaks;

use crate::{
    RenderError, check_cancel,
    document::{Block, BlockKind, Document, Run, Style, SupKind, TitleKind},
    fonts::{FontFaces, Fonts, Glyph},
    pdf::{LEFT, MM, Painter, SHEET_H, Target, WIDTH},
};

const START: f32 = 22.0 * MM;
const BOTTOM: f32 = SHEET_H - 18.0 * MM;

#[derive(Clone, Copy, PartialEq, Eq)]
struct Format<'a> {
    style: Style,
    sup: SupKind,
    target: Option<Target<'a>>,
}

impl Format<'_> {
    fn size(self, pt: f32) -> f32 {
        if self.sup == SupKind::None {
            pt
        } else {
            pt * 0.72
        }
    }
}

struct Letter<'a> {
    glyph: Glyph,
    format: Format<'a>,
    soft_break: bool,
    space: bool,
    newline: bool,
}

impl Letter<'_> {
    fn width(&self, pt: f32) -> f32 {
        self.glyph.width * self.format.size(pt)
    }
}

struct Text<'a> {
    letters: Vec<Letter<'a>>,
    lines: Vec<Range<usize>>,
    anchors: Vec<(usize, &'a str)>,
    pt: f32,
}

impl<'a> Text<'a> {
    fn from_runs(
        runs: &'a [Run],
        pt: f32,
        width: f32,
        fonts: &mut Fonts<'_>,
        cancel: &CancellationToken,
    ) -> Result<Self, RenderError> {
        Self::wrap(
            runs.iter().map(|run| {
                let style = if run.sup_kind == SupKind::None {
                    run.style
                } else {
                    run.style.bold()
                };
                let format = Format {
                    style,
                    sup: run.sup_kind,
                    target: (!run.target.is_empty()).then_some(Target::Anchor(&run.target)),
                };
                (run.text.as_str(), run.anchor.as_str(), format)
            }),
            pt,
            width,
            fonts,
            cancel,
        )
    }

    fn plain(
        text: &str,
        style: Style,
        pt: f32,
        width: f32,
        fonts: &mut Fonts<'_>,
        cancel: &CancellationToken,
    ) -> Result<Self, RenderError> {
        Self::wrap(
            [(
                text,
                "",
                Format {
                    style,
                    sup: SupKind::None,
                    target: None,
                },
            )],
            pt,
            width,
            fonts,
            cancel,
        )
    }

    fn wrap<'t>(
        fragments: impl IntoIterator<Item = (&'t str, &'a str, Format<'a>)>,
        pt: f32,
        width: f32,
        fonts: &mut Fonts<'_>,
        cancel: &CancellationToken,
    ) -> Result<Self, RenderError> {
        let mut joined = String::new();
        let mut spans = Vec::new();
        for (text, anchor, format) in fragments {
            spans.push((joined.len(), anchor, format));
            joined.push_str(text);
        }
        let mut breaks = linebreaks(&joined).peekable();
        let mut letters = Vec::new();
        let mut anchors = Vec::new();
        let mut spans = spans.into_iter().peekable();
        let mut format = Format {
            style: Style::Regular,
            sup: SupKind::None,
            target: None,
        };
        for (offset, mut ch) in joined.char_indices() {
            if letters.len() % 4096 == 0 {
                check_cancel(cancel)?;
            }
            while spans.peek().is_some_and(|span| span.0 <= offset) {
                let (_, anchor, next_format) = spans.next().expect("next span");
                if !anchor.is_empty() {
                    anchors.push((letters.len(), anchor));
                }
                format = next_format;
            }
            let end = offset + ch.len_utf8();
            let soft_break = breaks.next_if(|&(i, _)| i == end).is_some();
            if ch == '\r' && joined.as_bytes().get(end) == Some(&b'\n') {
                continue;
            }
            let newline = matches!(ch, '\r' | '\n' | '\u{2028}' | '\u{2029}');
            if ch == '\t' {
                ch = ' ';
            }
            let glyph = if newline {
                Glyph::default()
            } else {
                fonts.glyph(format.style, ch)?
            };
            letters.push(Letter {
                glyph,
                format,
                soft_break,
                space: ch == ' ',
                newline,
            });
        }
        for (_, anchor, _) in spans {
            if !anchor.is_empty() {
                anchors.push((letters.len(), anchor));
            }
        }

        let mut lines = Vec::new();
        let mut start = 0;
        while start < letters.len() {
            check_cancel(cancel)?;
            let mut end = start;
            let mut last_break = start;
            let mut line_width = 0.0;
            while end < letters.len() {
                let letter = &letters[end];
                if letter.newline {
                    break;
                }
                line_width += letter.width(pt);
                if line_width > width && !letter.space {
                    if last_break > start {
                        end = last_break;
                    } else if end == start {
                        return Err(RenderError::Overflow);
                    }
                    break;
                }
                end += 1;
                if letter.soft_break {
                    last_break = end;
                }
            }
            let trim = letters[start..end]
                .iter()
                .rposition(|letter| !letter.space)
                .map_or(start, |offset| start + offset + 1);
            lines.push(start..trim);
            start = end + usize::from(letters.get(end).is_some_and(|letter| letter.newline));
            while letters.get(start).is_some_and(|letter| letter.space) {
                start += 1;
            }
        }
        if lines.is_empty() {
            lines.push(0..0);
        }
        Ok(Self {
            letters,
            lines,
            anchors,
            pt,
        })
    }

    fn width(&self, line: usize) -> f32 {
        self.letters[self.lines[line].clone()]
            .iter()
            .map(|letter| letter.width(self.pt))
            .sum()
    }

    fn paint(&self, painter: &mut Painter<'a>, line: usize, mut x: f32, y: f32, height: f32) {
        let range = self.lines[line].clone();
        let anchor_start = if line == 0 {
            0
        } else {
            self.lines[line - 1].end
        };
        let anchor_end = if line + 1 == self.lines.len() {
            self.letters.len() + 1
        } else {
            range.end
        };
        let first = self.anchors.partition_point(|&(i, _)| i < anchor_start);
        for &(_, anchor) in self.anchors[first..]
            .iter()
            .take_while(|&&(i, _)| i < anchor_end)
        {
            painter.anchor(anchor, y);
        }

        let mut cid = Vec::new();
        // One text operation per styled span, with metrics matching the
        // encoded font widths. This also keeps extraction words intact.
        for span in self.letters[range]
            .chunk_by(|a, b| a.format == b.format && a.glyph.face == b.glyph.face)
        {
            let format = span[0].format;
            let size = format.size(self.pt);
            let mut width = 0.0;
            cid.clear();
            for letter in span {
                cid.extend_from_slice(&letter.glyph.cid.to_be_bytes());
                width += letter.width(self.pt);
            }
            let baseline = y
                + (height - self.pt) * 0.5
                + self.pt
                    * if format.sup == SupKind::None {
                        0.86
                    } else {
                        0.52
                    };
            painter.text(x, baseline, size, span[0].glyph.face, format.sup, &cid);
            if let Some(target) = format.target {
                painter.link(x, baseline - size, width, size * 1.24, target);
            }
            x += width;
        }
    }
}

enum Content<'a> {
    Anchor,
    Paragraph(Text<'a>),
    Row {
        cells: Vec<Text<'a>>,
        cols: usize,
        width: f32,
        pad: f32,
    },
}

struct LaidBlock<'a> {
    id: &'a str,
    content: Content<'a>,
    lines: usize,
    line_height: f32,
    padding: f32,
    gap: f32,
}

fn block_layout<'a>(
    painter: &mut Painter<'a>,
    block: &'a Block,
    pt: f32,
) -> Result<Option<LaidBlock<'a>>, RenderError> {
    let kind = block.kind;
    if kind == BlockKind::Table {
        if block.cols == 0 {
            return Ok(None);
        }
        let width = WIDTH / block.cols as f32;
        let pad = (1.5 * MM).min(width * 0.16);
        let font = (pt * 0.85).max(4.0);
        let mut cells = Vec::with_capacity(block.cells.len());
        let mut lines = 1;
        for cell in &block.cells {
            let text = Text::from_runs(
                &cell.runs,
                font,
                width - 2.0 * pad,
                &mut painter.fonts,
                painter.cancel,
            )?;
            lines = lines.max(text.lines.len());
            cells.push(text);
        }
        return Ok(Some(LaidBlock {
            id: &block.id,
            content: Content::Row {
                cells,
                cols: block.cols,
                width,
                pad,
            },
            lines,
            line_height: font * 1.3,
            padding: 1.5 * MM,
            gap: 0.4 * MM,
        }));
    }
    if block.runs.is_empty() {
        return Ok((!block.id.is_empty()).then_some(LaidBlock {
            id: &block.id,
            content: Content::Anchor,
            lines: 0,
            line_height: 0.0,
            padding: 0.0,
            gap: 0.0,
        }));
    }
    let (mult, gap) = match kind {
        BlockKind::H1
        | BlockKind::H2
        | BlockKind::H3
        | BlockKind::H4
        | BlockKind::H5
        | BlockKind::H6 => (1.24, 0.8),
        BlockKind::Li => (1.0, 0.26),
        BlockKind::Pre => (0.9, 0.48),
        _ => (1.0, 0.48),
    };
    let text = Text::from_runs(
        &block.runs,
        pt * mult,
        WIDTH - 2.0 * MM,
        &mut painter.fonts,
        painter.cancel,
    )?;
    Ok(Some(LaidBlock {
        id: &block.id,
        lines: text.lines.len(),
        content: Content::Paragraph(text),
        line_height: pt * mult * 1.26,
        padding: 0.0,
        gap: pt * gap,
    }))
}

fn printed_layout<'a>(
    painter: &mut Painter<'a>,
    blocks: &'a [Block],
    pt: f32,
    limit: f32,
) -> Result<Option<Vec<LaidBlock<'a>>>, RenderError> {
    let mut result = Vec::with_capacity(blocks.len());
    let mut height = 0.0;
    for block in blocks {
        check_cancel(painter.cancel)?;
        match block_layout(painter, block, pt) {
            Ok(Some(laid)) => {
                height += laid.lines as f32 * laid.line_height + laid.padding * 2.0 + laid.gap;
                if height > limit {
                    return Ok(None);
                }
                result.push(laid);
            }
            Ok(None) => {}
            Err(RenderError::Overflow) => return Ok(None),
            Err(err) => return Err(err),
        }
    }
    Ok(Some(result))
}

fn fit_printed<'a>(
    painter: &mut Painter<'a>,
    blocks: &'a [Block],
) -> Result<Vec<LaidBlock<'a>>, RenderError> {
    if let Some(laid) = printed_layout(painter, blocks, 10.0, 255.0 * MM)? {
        return Ok(laid);
    }
    let mut best =
        printed_layout(painter, blocks, 2.0, 253.0 * MM)?.ok_or(RenderError::Overflow)?;
    let (mut lo, mut hi) = (2.0, 10.0);
    for _ in 0..9 {
        check_cancel(painter.cancel)?;
        let mid = (lo + hi) / 2.0;
        if let Some(laid) = printed_layout(painter, blocks, mid, 253.0 * MM)? {
            lo = mid;
            best = laid;
        } else {
            hi = mid;
        }
    }
    Ok(best)
}

fn header(p: &mut Painter<'_>, source: &str, printed: Option<i64>) -> Result<(), RenderError> {
    let width = 145.0 * MM;
    let mut text = String::new();
    let mut advance = 0.0;
    let ellipsis = p.fonts.glyph(Style::Regular, '…')?.width * 8.0;
    for ch in source.chars() {
        let char_width = 8.0 * p.fonts.glyph(Style::Regular, ch)?.width;
        if advance + char_width > width {
            while advance + ellipsis > width {
                let last = text.pop().ok_or(RenderError::Overflow)?;
                advance -= p.fonts.glyph(Style::Regular, last)?.width * 8.0;
            }
            text.push('…');
            break;
        }
        text.push(if ch.is_control() { ' ' } else { ch });
        advance += char_width;
    }
    let title = Text::plain(&text, Style::Regular, 8.0, WIDTH, &mut p.fonts, p.cancel)?;
    title.paint(p, 0, LEFT + MM, 13.0 * MM, 4.0 * MM);
    if let Some(number) = printed {
        let label = Text::plain(
            &number.to_string(),
            Style::Regular,
            8.0,
            WIDTH,
            &mut p.fonts,
            p.cancel,
        )?;
        label.paint(
            p,
            0,
            LEFT + WIDTH - MM - label.width(0),
            13.0 * MM,
            4.0 * MM,
        );
    }
    Ok(())
}

fn paint_block<'a>(
    p: &mut Painter<'a>,
    block: LaidBlock<'a>,
    y: &mut f32,
    continuation: Option<&str>,
) -> Result<(), RenderError> {
    if block.lines == 0 {
        p.anchor(block.id, *y);
        return Ok(());
    }
    let mut first = 0;
    while first < block.lines {
        check_cancel(p.cancel)?;
        let mut lines = block.lines - first;
        if let Some(source) = continuation {
            let available =
                |top| ((BOTTOM - top - block.padding * 2.0) / block.line_height) as usize;
            if available(*y) == 0 {
                p.next_sheet()?;
                header(p, source, None)?;
                *y = START;
            }
            lines = lines.min(available(*y));
        }
        if first == 0 {
            p.anchor(block.id, *y);
        }
        match &block.content {
            Content::Anchor => unreachable!("anchor-only block has no lines"),
            Content::Paragraph(text) => {
                for i in 0..lines {
                    text.paint(
                        p,
                        first + i,
                        LEFT + MM,
                        *y + block.line_height * i as f32,
                        block.line_height,
                    );
                }
            }
            Content::Row {
                cells,
                cols,
                width,
                pad,
            } => {
                for i in 0..*cols {
                    let x = LEFT + i as f32 * width;
                    p.rectangle(
                        x,
                        *y,
                        *width,
                        block.padding * 2.0 + lines as f32 * block.line_height,
                    );
                    if let Some(cell) = cells.get(i) {
                        for line in first..(first + lines).min(cell.lines.len()) {
                            cell.paint(
                                p,
                                line,
                                x + pad,
                                *y + block.padding + (line - first) as f32 * block.line_height,
                                block.line_height,
                            );
                        }
                    }
                }
            }
        }
        *y += block.line_height * lines as f32 + 2.0 * block.padding;
        first += lines;
    }
    *y += block.gap;
    Ok(())
}

fn paint_flow<'a>(
    p: &mut Painter<'a>,
    blocks: &'a [Block],
    pt: f32,
    y: &mut f32,
    source: &str,
) -> Result<(), RenderError> {
    for block in blocks {
        check_cancel(p.cancel)?;
        if let Some(laid) = block_layout(p, block, pt)? {
            paint_block(p, laid, y, Some(source))?;
        } else {
            p.anchor(&block.id, *y);
        }
    }
    Ok(())
}

fn next_line(p: &mut Painter<'_>, y: &mut f32, height: f32) -> Result<(), RenderError> {
    if *y + height > BOTTOM {
        p.next_sheet()?;
        *y = START;
    }
    Ok(())
}

fn title<'a>(p: &mut Painter<'a>, doc: &'a Document) -> Result<(), RenderError> {
    p.bookmark("Титульный лист", 0, START);
    let mut y = 26.0 * MM;
    for line in &doc.title_lines {
        check_cancel(p.cancel)?;
        let (style, pt, height, after) = match line.kind {
            TitleKind::Heading => (Style::Bold, 17.0, 10.0, 9.0),
            TitleKind::GeneratedBy => (Style::Regular, 11.0, 7.0, 5.0),
            TitleKind::Source => (Style::Regular, 10.0, 6.5, 3.0),
            TitleKind::Detail => (Style::Regular, 10.0, 6.5, 0.0),
            TitleKind::Proofreading => {
                y += 5.0 * MM;
                (Style::Regular, 10.0, 6.5, 0.0)
            }
            TitleKind::Space => {
                y += 5.0 * MM;
                continue;
            }
        };
        let txt = Text::plain(
            &line.text,
            style,
            pt,
            WIDTH - 2.0 * MM,
            &mut p.fonts,
            p.cancel,
        )?;
        for i in 0..txt.lines.len() {
            next_line(p, &mut y, height * MM)?;
            txt.paint(p, i, LEFT + MM, y, height * MM);
            if line.url.starts_with("https://") || line.url.starts_with("http://") {
                p.link(
                    LEFT + MM,
                    y,
                    txt.width(i),
                    height * MM,
                    Target::Url(&line.url),
                );
            }
            y += height * MM;
        }
        y += after * MM;
    }
    Ok(())
}

fn contents(p: &mut Painter<'_>, doc: &Document) -> Result<(), RenderError> {
    p.next_sheet()?;
    p.bookmark("Содержание", 0, START);
    let mut y = 25.0 * MM;
    for (heading, font, height, gap) in [
        (&*doc.meta.title, 16.0, 8.0, 5.0),
        ("Содержание", 15.0, 7.0, 4.0),
    ] {
        let text = Text::plain(
            heading,
            Style::Bold,
            font,
            WIDTH - 2.0 * MM,
            &mut p.fonts,
            p.cancel,
        )?;
        for line in 0..text.lines.len() {
            next_line(p, &mut y, height * MM)?;
            text.paint(p, line, LEFT + MM, y, height * MM);
            y += height * MM;
        }
        y += gap * MM;
    }
    let height = 6.2 * MM;
    for item in &doc.toc {
        check_cancel(p.cancel)?;
        let indent = item.depth.min(4) as f32 * 3.0 * MM;
        let x = LEFT + indent + MM;
        let text = Text::plain(
            &item.title,
            Style::Regular,
            10.2,
            154.0 * MM - indent,
            &mut p.fonts,
            p.cancel,
        )?;
        let page = &doc.pages[item.page_index];
        let item_height = text.lines.len() as f32 * height + 1.2 * MM;
        if item_height < BOTTOM - START {
            next_line(p, &mut y, item_height)?;
        }
        for line in 0..text.lines.len() {
            next_line(p, &mut y, height)?;
            text.paint(p, line, x, y, height);
            p.link(
                x,
                y,
                LEFT + WIDTH - x,
                height,
                Target::Page(item.page_index),
            );
            if line + 1 == text.lines.len() && !page.electronic {
                let number = Text::plain(
                    &page.printed.to_string(),
                    Style::Regular,
                    10.2,
                    WIDTH,
                    &mut p.fonts,
                    p.cancel,
                )?;
                number.paint(p, 0, LEFT + WIDTH - MM - number.width(0), y, height);
            }
            y += height;
        }
        y += 1.2 * MM;
    }
    if !doc.appendix.is_empty() {
        next_line(p, &mut y, 7.0 * MM)?;
        let heading = Text::plain(
            "Примечания",
            Style::Regular,
            10.2,
            WIDTH,
            &mut p.fonts,
            p.cancel,
        )?;
        heading.paint(p, 0, LEFT + MM, y, 7.0 * MM);
        p.link(LEFT + MM, y, WIDTH - 2.0 * MM, 7.0 * MM, Target::Appendix);
    }
    Ok(())
}

pub fn render(
    doc: &Document,
    fonts: &FontFaces,
    cancel: &CancellationToken,
) -> Result<Vec<u8>, RenderError> {
    let date = doc.validate(cancel)?;
    let mut p = Painter::new(fonts, cancel);
    title(&mut p, doc)?;
    contents(&mut p, doc)?;

    let mut items = vec![vec![]; doc.pages.len()];
    for item in &doc.toc {
        items[item.page_index].push(item);
    }
    for (i, page) in doc.pages.iter().enumerate() {
        p.next_sheet()?;
        p.pages.push(p.position(START));
        for item in &items[i] {
            p.bookmark(&*item.title, item.depth, START);
        }
        header(
            &mut p,
            &page.source,
            (!page.electronic).then_some(page.printed),
        )?;
        let mut y = START;
        if page.electronic {
            paint_flow(&mut p, &page.blocks, 10.0, &mut y, &page.source)?;
        } else {
            for block in fit_printed(&mut p, &page.blocks)? {
                paint_block(&mut p, block, &mut y, None)?;
            }
        }
    }

    if !doc.appendix.is_empty() {
        const NOTES: &str = "Примечания";
        p.next_sheet()?;
        header(&mut p, NOTES, None)?;
        p.appendix = Some(p.position(START));
        p.bookmark(NOTES, 0, START);
        let mut y = START;
        for group in &doc.appendix {
            let page = &doc.pages[group.page_index];
            let label = format!("Примечания к странице {} {}", page.printed, page.source);
            let heading = Text::plain(
                &label,
                Style::Bold,
                11.0,
                WIDTH - 2.0 * MM,
                &mut p.fonts,
                p.cancel,
            )?;
            if y + 20.0 * MM > BOTTOM {
                p.next_sheet()?;
                header(&mut p, NOTES, None)?;
                y = START;
            }
            p.bookmark(format!("К странице {} {}", page.printed, page.source), 1, y);
            for line in 0..heading.lines.len() {
                if y + 7.0 * MM > BOTTOM {
                    p.next_sheet()?;
                    header(&mut p, NOTES, None)?;
                    y = START;
                }
                heading.paint(&mut p, line, LEFT + MM, y, 7.0 * MM);
                y += 7.0 * MM;
            }
            y += MM;
            paint_flow(&mut p, &group.blocks, 9.0, &mut y, NOTES)?;
            y += 3.0 * MM;
        }
    }
    p.finish(&doc.meta, date)
}
