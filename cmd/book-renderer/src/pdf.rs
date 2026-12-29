use flate2::Compression;

use std::{collections::HashMap, mem};

use pdf_writer::{Content, Date, Filter, Pdf, Rect, Ref, Str, TextStr, types::*};
use time::OffsetDateTime;
use tokio_util::sync::CancellationToken;

use crate::{
    RenderError, check_cancel,
    document::{MAX_PDF, MAX_SHEETS, Meta, SupKind},
    fonts::{FontFaces, Fonts, RESOURCES, compress},
};

// Level 3 reduces repeated page commands without the cost of the default level.
const PAGE_COMPRESSION: Compression = Compression::new(3);

pub const MM: f32 = 72.0 / 25.4;
pub const SHEET_W: f32 = 210.0 * MM;
pub const SHEET_H: f32 = 297.0 * MM;
pub const LEFT: f32 = 18.0 * MM;
pub const WIDTH: f32 = 174.0 * MM;

#[derive(Clone, Copy)]
pub struct Position {
    sheet: Ref,
    top: f32,
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Target<'a> {
    Page(usize),
    Appendix,
    Anchor(&'a str),
    Url(&'a str),
}

struct Link<'a> {
    rect: Rect,
    target: Target<'a>,
}

struct Sheet<'a> {
    id: Ref,
    stream: Ref,
    links: Vec<Link<'a>>,
}

struct Outline<'a> {
    title: std::borrow::Cow<'a, str>,
    depth: usize,
    dest: Position,
}

pub struct Painter<'a> {
    pdf: Pdf,
    ids: Ref,
    pub fonts: Fonts<'a>,
    content: Content,
    text_style: Option<(usize, f32, SupKind)>,
    sheet: Ref,
    links: Vec<Link<'a>>,
    sheets: Vec<Sheet<'a>>,
    outline: Vec<Outline<'a>>,
    pub pages: Vec<Position>,
    pub appendix: Option<Position>,
    anchors: HashMap<&'a str, Option<Position>>,
    link_count: usize,
    pub cancel: &'a CancellationToken,
}

impl<'a> Painter<'a> {
    pub fn new(faces: &'a FontFaces, cancel: &'a CancellationToken) -> Self {
        let mut ids = Ref::new(4);
        let sheet = ids.bump();
        Self {
            pdf: Pdf::new(),
            ids,
            fonts: Fonts::new(faces),
            content: Content::new(),
            text_style: None,
            sheet,
            links: Vec::new(),
            sheets: Vec::new(),
            outline: Vec::new(),
            pages: Vec::new(),
            appendix: None,
            anchors: HashMap::new(),
            link_count: 0,
            cancel,
        }
    }

    pub fn position(&self, y: f32) -> Position {
        Position {
            sheet: self.sheet,
            top: SHEET_H - y,
        }
    }

    pub fn anchor(&mut self, name: &'a str, y: f32) {
        if !name.is_empty() {
            let position = self.position(y);
            // An ambiguous ID must never link to the wrong occurrence.
            self.anchors
                .entry(name)
                .and_modify(|p| *p = None)
                .or_insert(Some(position));
        }
    }

    pub fn bookmark(&mut self, title: impl Into<std::borrow::Cow<'a, str>>, depth: usize, y: f32) {
        let depth = depth.min(self.outline.last().map_or(0, |item| item.depth + 1));
        self.outline.push(Outline {
            title: title.into(),
            depth,
            dest: self.position(y),
        });
    }

    pub fn next_sheet(&mut self) -> Result<(), RenderError> {
        self.end_sheet()?;
        self.sheet = self.ids.bump();
        Ok(())
    }

    fn end_sheet(&mut self) -> Result<(), RenderError> {
        check_cancel(self.cancel)?;
        if self.sheets.len() >= MAX_SHEETS || self.pdf.len() >= MAX_PDF || self.link_count > 200_000
        {
            return Err(RenderError::OutputLimit);
        }
        self.end_text();
        let stream = self.ids.bump();
        let data = mem::replace(&mut self.content, Content::new()).finish();
        self.pdf
            .stream(stream, &compress(&data, PAGE_COMPRESSION)?)
            .filter(Filter::FlateDecode);
        self.sheets.push(Sheet {
            id: self.sheet,
            stream,
            links: mem::take(&mut self.links),
        });
        Ok(())
    }

    pub fn text(
        &mut self,
        x: f32,
        baseline: f32,
        size: f32,
        face: usize,
        sup: SupKind,
        cid: &[u8],
    ) {
        if cid.is_empty() {
            return;
        }
        self.fonts.mark_used(face, cid);
        let previous = self.text_style;
        if previous.is_none() {
            self.content.begin_text();
        }
        if previous.is_none_or(|(_, _, last)| last != sup) {
            let (r, g, b) = match sup {
                SupKind::None => (0.0, 0.0, 0.0),
                SupKind::Subscript => (0.588, 0.329, 0.125),
                SupKind::Endnote => (0.114, 0.306, 0.557),
            };
            self.content.set_fill_rgb(r, g, b);
        }
        if previous.is_none_or(|(last_face, last_size, _)| last_face != face || last_size != size) {
            self.content.set_font(RESOURCES[face], size);
        }
        self.text_style = Some((face, size, sup));
        self.content
            .set_text_matrix([1.0, 0.0, 0.0, 1.0, x, SHEET_H - baseline])
            .show(Str(cid));
    }

    fn end_text(&mut self) {
        if self.text_style.take().is_some() {
            self.content.end_text();
        }
    }

    pub fn link(&mut self, x: f32, y: f32, width: f32, height: f32, target: Target<'a>) {
        if width > 0.0 {
            self.link_count += 1;
            self.links.push(Link {
                rect: Rect::new(x, SHEET_H - y - height, x + width, SHEET_H - y),
                target,
            });
        }
    }

    pub fn rectangle(&mut self, x: f32, y: f32, width: f32, height: f32) {
        self.end_text();
        self.content
            .set_line_width(0.35)
            .rect(x, SHEET_H - y - height, width, height)
            .stroke();
    }

    pub fn finish(mut self, meta: &Meta, date: OffsetDateTime) -> Result<Vec<u8>, RenderError> {
        self.end_sheet()?;
        let root = Ref::new(1);
        let page_tree = Ref::new(2);
        let info = Ref::new(3);
        let outline = self.ids.bump();
        self.pdf
            .catalog(root)
            .pages(page_tree)
            .outlines(outline)
            .lang(TextStr("ru"));
        let date = Date::new(date.year() as u16)
            .month(date.month() as u8)
            .day(date.day())
            .hour(date.hour())
            .minute(date.minute())
            .second(date.second());
        self.pdf
            .document_info(info)
            .title(TextStr(&meta.title))
            .author(TextStr(&meta.authors.join(", ")))
            .creation_date(date)
            .modified_date(date);
        let resources = self.fonts.write(&mut self.pdf, &mut self.ids)?;
        // Put the shared font resources on the page tree.
        let mut tree = self.pdf.pages(page_tree);
        tree.kids(self.sheets.iter().map(|p| p.id))
            .count(self.sheets.len() as i32);
        tree.resources().fonts().pairs(
            RESOURCES
                .into_iter()
                .zip(resources)
                .filter_map(|(n, id)| id.map(|id| (n, id))),
        );
        drop(tree);
        for sheet in self.sheets {
            check_cancel(self.cancel)?;
            let mut annotations = Vec::new();
            for link in sheet.links {
                let dest = match link.target {
                    Target::Page(i) => self.pages.get(i).copied(),
                    Target::Appendix => self.appendix,
                    Target::Anchor(name) => self.anchors.get(name).copied().flatten(),
                    Target::Url(url) => {
                        let id = self.ids.bump();
                        self.pdf
                            .annotation(id)
                            .subtype(AnnotationType::Link)
                            .rect(link.rect)
                            .border(0.0, 0.0, 0.0, None)
                            .action()
                            .action_type(ActionType::Uri)
                            .uri(Str(url.as_bytes()));
                        annotations.push(id);
                        continue;
                    }
                };
                if let Some(dest) = dest {
                    let id = self.ids.bump();
                    self.pdf
                        .annotation(id)
                        .subtype(AnnotationType::Link)
                        .rect(link.rect)
                        .border(0.0, 0.0, 0.0, None)
                        .action()
                        .action_type(ActionType::GoTo)
                        .destination()
                        .page(dest.sheet)
                        .xyz(0.0, dest.top, None);
                    annotations.push(id);
                }
            }
            self.pdf
                .page(sheet.id)
                .parent(page_tree)
                .media_box(Rect::new(0.0, 0.0, SHEET_W, SHEET_H))
                .contents(sheet.stream)
                .annotations(annotations);
            if self.pdf.len() > MAX_PDF {
                return Err(RenderError::OutputLimit);
            }
        }
        write_outline(&mut self.pdf, &mut self.ids, outline, &self.outline);
        let bytes = self.pdf.finish();
        if bytes.len() > MAX_PDF {
            return Err(RenderError::OutputLimit);
        }
        Ok(bytes)
    }
}

fn write_outline(pdf: &mut Pdf, ids: &mut Ref, root: Ref, outline: &[Outline<'_>]) {
    let refs: Vec<_> = outline.iter().map(|_| ids.bump()).collect();
    let mut children = vec![vec![]; refs.len() + 1];
    let mut parent_stack = vec![0];
    for (i, item) in outline.iter().enumerate() {
        parent_stack.truncate(item.depth + 1);
        children[*parent_stack.last().expect("root")].push(i + 1);
        parent_stack.push(i + 1);
    }
    let mut descendants = vec![0; children.len()];
    for i in (0..children.len()).rev() {
        descendants[i] = children[i].iter().map(|&j| 1 + descendants[j]).sum::<i32>();
    }
    let mut header = pdf.outline(root);
    if let Some((&first, &last)) = children[0].first().zip(children[0].last()) {
        header
            .first(refs[first - 1])
            .last(refs[last - 1])
            .count(descendants[0]);
    }
    drop(header);
    for (parent, siblings) in children.iter().enumerate() {
        for (sibling, &i) in siblings.iter().enumerate() {
            let item = &outline[i - 1];
            let mut writer = pdf.outline_item(refs[i - 1]);
            writer.title(TextStr(&item.title)).parent(if parent == 0 {
                root
            } else {
                refs[parent - 1]
            });
            if sibling > 0 {
                writer.prev(refs[siblings[sibling - 1] - 1]);
            }
            if let Some(&next) = siblings.get(sibling + 1) {
                writer.next(refs[next - 1]);
            }
            if let Some((&first, &last)) = children[i].first().zip(children[i].last()) {
                writer
                    .first(refs[first - 1])
                    .last(refs[last - 1])
                    .count(descendants[i]);
            }
            writer
                .dest()
                .page(item.dest.sheet)
                .xyz(0.0, item.dest.top, None);
        }
    }
}
