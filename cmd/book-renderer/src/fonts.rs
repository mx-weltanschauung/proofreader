use std::{collections::HashMap, io::Write};

use flate2::{Compression, write::ZlibEncoder};
use pdf_writer::{
    Filter, Name, Pdf, Rect, Ref, Str,
    types::{CidFontType, FontFlags, SystemInfo, UnicodeCmap},
};
use subsetter::{GlyphRemapper, subset};
use ttf_parser::{Face, GlyphId};

use crate::{RenderError, document::Style};

const FALLBACK: usize = 4;
const FONT_COUNT: usize = 5;

const DATA: [&[u8]; FONT_COUNT] = [
    include_bytes!("../../../pkg/book/pdf_font/DejaVuSerif.ttf"),
    include_bytes!("../../../pkg/book/pdf_font/DejaVuSerif-Bold.ttf"),
    include_bytes!("../../../pkg/book/pdf_font/DejaVuSerif-Italic.ttf"),
    include_bytes!("../../../pkg/book/pdf_font/DejaVuSerif-BoldItalic.ttf"),
    include_bytes!("../fonts/DejaVuSans-Digits.ttf"),
];
const POSTSCRIPT: [Name; FONT_COUNT] = [
    Name(b"DejaVuSerif"),
    Name(b"DejaVuSerif-Bold"),
    Name(b"DejaVuSerif-Italic"),
    Name(b"DejaVuSerif-BoldItalic"),
    Name(b"DejaVuSans"),
];
pub const RESOURCES: [Name; FONT_COUNT] = [
    Name(b"F0"),
    Name(b"F1"),
    Name(b"F2"),
    Name(b"F3"),
    Name(b"F4"),
];

pub struct FontFaces([Face<'static>; FONT_COUNT]);

impl FontFaces {
    pub fn load() -> Result<Self, RenderError> {
        let parse = |i: usize| Face::parse(DATA[i], 0).map_err(|_| RenderError::Internal);
        Ok(Self([
            parse(0)?,
            parse(1)?,
            parse(2)?,
            parse(3)?,
            parse(FALLBACK)?,
        ]))
    }
}

#[derive(Clone, Copy, Default)]
pub struct Glyph {
    pub cid: u16,
    pub face: usize,
    pub width: f32,
}

struct Font<'a> {
    face: &'a Face<'static>,
    by_char: HashMap<char, Glyph>,
    entries: Vec<(char, u16, f32)>,
    used: Vec<bool>,
}

pub struct Fonts<'a>([Font<'a>; FONT_COUNT]);

impl<'a> Fonts<'a> {
    pub fn new(faces: &'a FontFaces) -> Self {
        Self(faces.0.each_ref().map(|face| Font {
            face,
            by_char: HashMap::new(),
            entries: Vec::new(),
            used: Vec::new(),
        }))
    }

    pub fn glyph(&mut self, style: Style, ch: char) -> Result<Glyph, RenderError> {
        let primary = style as usize;
        if let Some(glyph) = self.0[primary].by_char.get(&ch) {
            return Ok(*glyph);
        }
        let (index, gid) = if let Some(gid) = self.0[primary].face.glyph_index(ch) {
            (primary, gid)
        } else if let Some(gid) = self.0[FALLBACK].face.glyph_index(ch) {
            (FALLBACK, gid)
        } else {
            // The replacement glyph remains visible, and ToUnicode
            // still carries the original scalar for selection and search.
            (
                primary,
                self.0[primary].face.glyph_index('�').unwrap_or(GlyphId(0)),
            )
        };
        let font = &mut self.0[index];
        if let Some(glyph) = font.by_char.get(&ch) {
            return Ok(*glyph);
        }
        let width = f32::from(font.face.glyph_hor_advance(gid).unwrap_or(0)) * 1000.0
            / f32::from(font.face.units_per_em());
        let cid = u16::try_from(font.entries.len() + 1).map_err(|_| RenderError::Structure)?;
        let glyph = Glyph {
            cid,
            face: index,
            width: width / 1000.0,
        };
        font.by_char.insert(ch, glyph);
        font.entries.push((ch, gid.0, width));
        font.used.push(false);
        Ok(glyph)
    }

    pub fn mark_used(&mut self, face: usize, cids: &[u8]) {
        for pair in cids.chunks_exact(2) {
            let cid = usize::from(u16::from_be_bytes([pair[0], pair[1]]));
            self.0[face].used[cid - 1] = true;
        }
    }

    pub fn write(
        &self,
        pdf: &mut Pdf,
        ids: &mut Ref,
    ) -> Result<[Option<Ref>; FONT_COUNT], RenderError> {
        let mut resources = [None; FONT_COUNT];
        for (i, font) in self.0.iter().enumerate() {
            if !font.used.contains(&true) {
                continue;
            }
            let remap = GlyphRemapper::new_from_glyphs(
                &font
                    .entries
                    .iter()
                    .zip(&font.used)
                    .filter_map(|(&(_, gid, _), &used)| used.then_some(gid))
                    .collect::<Vec<_>>(),
            );
            let data = subset(DATA[i], 0, &remap).map_err(|_| RenderError::Internal)?;
            let subset_name = subset_name(POSTSCRIPT[i], &remap);
            let name = Name(&subset_name);
            let type0 = ids.bump();
            let cid = ids.bump();
            let descriptor = ids.bump();
            let file = ids.bump();
            let unicode = ids.bump();
            let glyphs = ids.bump();
            resources[i] = Some(type0);
            let sys = SystemInfo {
                registry: Str(b"Adobe"),
                ordering: Str(b"Identity"),
                supplement: 0,
            };
            pdf.type0_font(type0)
                .base_font(name)
                .encoding_predefined(Name(b"Identity-H"))
                .descendant_font(cid)
                .to_unicode(unicode);
            pdf.cid_font(cid)
                .subtype(CidFontType::Type2)
                .base_font(name)
                .system_info(sys)
                .font_descriptor(descriptor)
                .cid_to_gid_map_stream(glyphs)
                .widths()
                .consecutive(1, font.entries.iter().map(|&(_, _, width)| width));
            let bounds = font.face.global_bounding_box();
            let scale = 1000.0 / f32::from(font.face.units_per_em());
            let units = |value: i16| f32::from(value) * scale;
            let mut flags = FontFlags::SYMBOLIC;
            if i != FALLBACK {
                flags |= FontFlags::SERIF;
            }
            if font.face.is_italic() {
                flags |= FontFlags::ITALIC;
            }
            pdf.font_descriptor(descriptor)
                .name(name)
                .flags(flags)
                .bbox(Rect::new(
                    units(bounds.x_min),
                    units(bounds.y_min),
                    units(bounds.x_max),
                    units(bounds.y_max),
                ))
                .italic_angle(font.face.italic_angle())
                .ascent(units(font.face.ascender()))
                .descent(units(font.face.descender()))
                .cap_height(units(
                    font.face.capital_height().unwrap_or(font.face.ascender()),
                ))
                .stem_v(80.0)
                .font_file2(file);
            pdf.stream(file, &compress(&data, Compression::fast())?)
                .filter(Filter::FlateDecode)
                .pair(Name(b"Length1"), data.len() as i32);
            let mut cmap = UnicodeCmap::new(name, sys);
            let mut map = Vec::with_capacity(2 * (font.entries.len() + 1));
            map.extend_from_slice(&[0, 0]);
            for (j, &(ch, glyph, _)) in font.entries.iter().enumerate() {
                cmap.pair((j + 1) as u16, ch);
                let gid = if font.used[j] {
                    remap.get(glyph).ok_or(RenderError::Internal)?
                } else {
                    0
                };
                map.extend_from_slice(&gid.to_be_bytes());
            }
            pdf.stream(glyphs, &compress(&map, Compression::fast())?)
                .filter(Filter::FlateDecode);
            pdf.stream(unicode, &compress(&cmap.finish(), Compression::fast())?)
                .filter(Filter::FlateDecode);
        }
        Ok(resources)
    }
}

pub fn compress(data: &[u8], level: Compression) -> Result<Vec<u8>, RenderError> {
    let mut encoder = ZlibEncoder::new(Vec::new(), level);
    encoder.write_all(data)?;
    Ok(encoder.finish()?)
}

// The PDF subset tag depends on the ordered original glyph IDs. CIDs stay
// independent of GIDs so shared replacement glyphs keep distinct Unicode.
fn subset_name(postscript: Name<'_>, remap: &GlyphRemapper) -> Vec<u8> {
    let mut tag = remap.remapped_gids().fold(0_u32, |tag, gid| {
        tag.wrapping_mul(16_777_619) ^ u32::from(gid)
    });
    let mut name = Vec::with_capacity(7 + postscript.0.len());
    for _ in 0..6 {
        name.push(b'A' + (tag % 26) as u8);
        tag /= 26;
    }
    name.push(b'+');
    name.extend_from_slice(postscript.0);
    name
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn subset_keeps_composites_metrics_and_notdef() {
        for data in DATA.into_iter().take(FALLBACK) {
            let face = Face::parse(data, 0).unwrap();
            let gids: Vec<u16> = ['ѣ', 'ъ', 'ё', 'Й', '—', '≤']
                .into_iter()
                .map(|ch| face.glyph_index(ch).unwrap().0)
                .collect();
            let remap = GlyphRemapper::new_from_glyphs(&gids);
            let data = subset(data, 0, &remap).unwrap();
            let sub = Face::parse(&data, 0).unwrap();
            assert!(sub.number_of_glyphs() > gids.len() as u16 + 1);
            assert!(sub.number_of_glyphs() < face.number_of_glyphs());
            assert_eq!(remap.get(0), Some(0));
            for gid in gids {
                let new = GlyphId(remap.get(gid).unwrap());
                assert_eq!(
                    sub.glyph_hor_advance(new),
                    face.glyph_hor_advance(GlyphId(gid))
                );
                assert_eq!(
                    sub.glyph_bounding_box(new),
                    face.glyph_bounding_box(GlyphId(gid))
                );
            }
        }
    }

    #[test]
    fn fallback_digits_and_replacement_characters_keep_distinct_cids() {
        let faces = FontFaces::load().unwrap();
        let mut fonts = Fonts::new(&faces);
        for ch in ['٠', '١'] {
            let glyph = fonts.glyph(Style::Regular, ch).unwrap();
            assert_eq!(glyph.face, FALLBACK);
        }
        let a = fonts.glyph(Style::Regular, '🀀').unwrap();
        let b = fonts.glyph(Style::Regular, '🀁').unwrap();
        assert_ne!(a.cid, b.cid);
        assert_eq!(
            fonts.0[a.face].entries[a.cid as usize - 1].1,
            fonts.0[b.face].entries[b.cid as usize - 1].1
        );
    }
}
