mod document;
mod fonts;
mod layout;
mod pdf;

pub use document::{Document, MAX_JSON, MAX_PDF};
pub use fonts::FontFaces;
pub use layout::render;

use tokio_util::sync::CancellationToken;

pub const VERSION: &str = include_str!("../../../pkg/book/pdf-layout-version.txt");

#[derive(Debug)]
pub enum RenderError {
    Structure,
    Overflow,
    OutputLimit,
    Cancelled,
    Internal,
}

impl From<std::io::Error> for RenderError {
    fn from(_: std::io::Error) -> Self {
        Self::Internal
    }
}

fn check_cancel(cancel: &CancellationToken) -> Result<(), RenderError> {
    if cancel.is_cancelled() {
        return Err(RenderError::Cancelled);
    }
    Ok(())
}
