use serde::Deserialize;
use time::{OffsetDateTime, UtcOffset, format_description::well_known::Rfc3339};
use tokio_util::sync::CancellationToken;

use crate::RenderError;

pub const MAX_JSON: usize = 32 * 1024 * 1024;
pub const MAX_PDF: usize = 64 * 1024 * 1024;
pub const MAX_SHEETS: usize = 20_000;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Document {
    pub meta: Meta,
    pub title_lines: Vec<TitleLine>,
    pub toc: Vec<TocItem>,
    pub pages: Vec<Page>,
    pub appendix: Vec<AppendixGroup>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Meta {
    pub title: String,
    pub authors: Vec<String>,
    pub modified_utc: String,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct TitleLine {
    pub kind: TitleKind,
    #[serde(default)]
    pub text: String,
    #[serde(default)]
    pub url: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TitleKind {
    Heading,
    GeneratedBy,
    Source,
    Detail,
    Space,
    Proofreading,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct TocItem {
    pub title: String,
    pub depth: usize,
    pub page_index: usize,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Page {
    pub printed: i64,
    pub electronic: bool,
    pub source: String,
    pub blocks: Vec<Block>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct AppendixGroup {
    pub page_index: usize,
    pub blocks: Vec<Block>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Block {
    pub kind: BlockKind,
    #[serde(default)]
    pub id: String,
    #[serde(default)]
    pub runs: Vec<Run>,
    #[serde(default)]
    pub cols: usize,
    #[serde(default)]
    pub cells: Vec<Cell>,
}

#[derive(Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum BlockKind {
    P,
    Li,
    Pre,
    Blockquote,
    Dt,
    Dd,
    H1,
    H2,
    H3,
    H4,
    H5,
    H6,
    Table,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Cell {
    #[serde(default)]
    pub runs: Vec<Run>,
}

#[derive(Default, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Run {
    #[serde(default)]
    pub text: String,
    #[serde(default)]
    pub style: Style,
    #[serde(default)]
    pub anchor: String,
    #[serde(default)]
    pub target: String,
    #[serde(default)]
    pub sup_kind: SupKind,
}

#[derive(Clone, Copy, Default, PartialEq, Eq, Deserialize)]
pub enum Style {
    #[default]
    #[serde(rename = "")]
    Regular = 0,
    #[serde(rename = "B")]
    Bold = 1,
    #[serde(rename = "I")]
    Italic = 2,
    #[serde(rename = "BI", alias = "IB")]
    BoldItalic = 3,
}

impl Style {
    pub fn bold(self) -> Self {
        match self {
            Self::Regular | Self::Bold => Self::Bold,
            Self::Italic | Self::BoldItalic => Self::BoldItalic,
        }
    }
}

#[derive(Default, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SupKind {
    #[default]
    #[serde(rename = "")]
    None,
    Subscript,
    Endnote,
}

impl Document {
    pub fn validate(&self, cancel: &CancellationToken) -> Result<OffsetDateTime, RenderError> {
        let date = OffsetDateTime::parse(&self.meta.modified_utc, &Rfc3339)
            .map_err(|_| RenderError::Structure)?;
        if date.offset() != UtcOffset::UTC
            || self.pages.len() > MAX_SHEETS
            || self.title_lines.len() > 5_000
            || self.toc.len() > MAX_SHEETS
            || self.appendix.len() > self.pages.len()
            || self.meta.authors.len() > 1_000
            || self.meta.title.len() > 16_384
            || self.meta.authors.iter().any(|a| a.len() > 16_384)
        {
            return Err(RenderError::Structure);
        }
        for item in &self.title_lines {
            if item.text.len() > 16_384 || item.url.len() > 8_192 {
                return Err(RenderError::Structure);
            }
        }
        for item in &self.toc {
            if item.page_index >= self.pages.len() || item.depth > 128 || item.title.len() > 16_384
            {
                return Err(RenderError::Structure);
            }
        }
        for (index, page) in self.pages.iter().enumerate() {
            crate::check_cancel(cancel)?;
            if page.source.len() > 16_384 {
                return Err(RenderError::Structure);
            }
            validate_blocks(&page.blocks, index)?;
        }
        let mut previous = None;
        for group in &self.appendix {
            crate::check_cancel(cancel)?;
            if group.page_index >= self.pages.len()
                || self.pages[group.page_index].electronic
                || previous.is_some_and(|p| p >= group.page_index)
            {
                return Err(RenderError::Structure);
            }
            validate_blocks(&group.blocks, group.page_index)?;
            previous = Some(group.page_index);
        }
        Ok(date)
    }
}

fn validate_blocks(blocks: &[Block], index: usize) -> Result<(), RenderError> {
    let prefix = format!("p{index}:");
    let valid_anchor = |id: &str| id.is_empty() || (id.len() <= 1024 && id.starts_with(&prefix));
    let mut run_count = 0;
    for block in blocks {
        if !valid_anchor(&block.id) {
            return Err(RenderError::Structure);
        }
        if block.kind == BlockKind::Table {
            if block.cols > 128 || block.cells.len() > block.cols || !block.runs.is_empty() {
                return Err(RenderError::Structure);
            }
        } else if block.cols != 0 || !block.cells.is_empty() {
            return Err(RenderError::Structure);
        }
        let runs = block
            .runs
            .iter()
            .chain(block.cells.iter().flat_map(|c| &c.runs));
        let mut bytes = 0;
        for run in runs {
            run_count += 1;
            bytes += run.text.len();
            if run_count > 100_000
                || bytes > 512 * 1024
                || !valid_anchor(&run.anchor)
                || !valid_anchor(&run.target)
            {
                return Err(RenderError::Structure);
            }
        }
    }
    Ok(())
}
