use std::{collections::HashMap, io::Write};

use flate2::{Compression, write::ZlibEncoder};
use pdf_writer::{
    Filter, Name, Pdf, Rect, Ref, Str,
    types::{CidFontType, FontFlags, SystemInfo, UnicodeCmap},
};
use ttf_parser::{Face, GlyphId};

use crate::{RenderError, document::Style};

const DATA: [&[u8]; 4] = [
    include_bytes!("../../../pkg/book/pdf_font/DejaVuSerif.ttf"),
    include_bytes!("../../../pkg/book/pdf_font/DejaVuSerif-Bold.ttf"),
    include_bytes!("../../../pkg/book/pdf_font/DejaVuSerif-Italic.ttf"),
    include_bytes!("../../../pkg/book/pdf_font/DejaVuSerif-BoldItalic.ttf"),
];
const POSTSCRIPT: [Name; 4] = [
    Name(b"DejaVuSerif"),
    Name(b"DejaVuSerif-Bold"),
    Name(b"DejaVuSerif-Italic"),
    Name(b"DejaVuSerif-BoldItalic"),
];
pub const RESOURCES: [Name; 4] = [Name(b"F0"), Name(b"F1"), Name(b"F2"), Name(b"F3")];

#[derive(Clone)]
pub struct FontFaces([Face<'static>; 4]);

impl FontFaces {
    pub fn load() -> Result<Self, RenderError> {
        let parse = |i: usize| Face::parse(DATA[i], 0).map_err(|_| RenderError::Internal);
        Ok(Self([parse(0)?, parse(1)?, parse(2)?, parse(3)?]))
    }
}

#[derive(Clone, Copy)]
pub struct Glyph {
    pub cid: u16,
    pub width: f32,
}

struct Font<'a> {
    face: &'a Face<'static>,
    by_char: HashMap<char, Glyph>,
    entries: Vec<(char, u16, f32)>,
}

pub struct Fonts<'a>([Font<'a>; 4]);

impl<'a> Fonts<'a> {
    pub fn new(faces: &'a FontFaces) -> Self {
        Self(faces.0.each_ref().map(|face| Font {
            face,
            by_char: HashMap::new(),
            entries: Vec::new(),
        }))
    }

    pub fn glyph(&mut self, style: Style, ch: char) -> Result<Glyph, RenderError> {
        let font = &mut self.0[style as usize];
        if let Some(glyph) = font.by_char.get(&ch) {
            return Ok(*glyph);
        }
        // Keep the original scalar in ToUnicode even where this face has no
        // glyph. The embedded font's replacement glyph makes the gap visible.
        let gid = font
            .face
            .glyph_index(ch)
            .or_else(|| font.face.glyph_index('�'))
            .unwrap_or(GlyphId(0));
        let width = f32::from(font.face.glyph_hor_advance(gid).unwrap_or(0)) * 1000.0
            / f32::from(font.face.units_per_em());
        let cid = u16::try_from(font.entries.len() + 1).map_err(|_| RenderError::Structure)?;
        let glyph = Glyph {
            cid,
            width: width / 1000.0,
        };
        font.by_char.insert(ch, glyph);
        font.entries.push((ch, gid.0, width));
        Ok(glyph)
    }

    pub fn write(&self, pdf: &mut Pdf, ids: &mut Ref) -> Result<[Option<Ref>; 4], RenderError> {
        let mut resources = [None; 4];
        for (i, font) in self.0.iter().enumerate() {
            if font.entries.is_empty() {
                continue;
            }
            let name = POSTSCRIPT[i];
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
            let mut flags = FontFlags::SERIF | FontFlags::SYMBOLIC;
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
            pdf.stream(file, &compress(DATA[i])?)
                .filter(Filter::FlateDecode)
                .pair(Name(b"Length1"), DATA[i].len() as i32);
            let mut cmap = UnicodeCmap::new(name, sys);
            let mut map = Vec::with_capacity(2 * (font.entries.len() + 1));
            map.extend_from_slice(&[0, 0]);
            for (j, &(ch, glyph, _)) in font.entries.iter().enumerate() {
                cmap.pair((j + 1) as u16, ch);
                map.extend_from_slice(&glyph.to_be_bytes());
            }
            pdf.stream(glyphs, &compress(&map)?)
                .filter(Filter::FlateDecode);
            pdf.stream(unicode, &compress(&cmap.finish())?)
                .filter(Filter::FlateDecode);
        }
        Ok(resources)
    }
}

pub fn compress(data: &[u8]) -> Result<Vec<u8>, RenderError> {
    let mut encoder = ZlibEncoder::new(Vec::new(), Compression::fast());
    encoder.write_all(data)?;
    Ok(encoder.finish()?)
}
