use book_renderer::{Document, FontFaces, RenderError, render};
use serde_json::{Value, json};
use tokio_util::sync::CancellationToken;

fn fixture() -> Value {
    serde_json::from_str(include_str!("../fixture.json")).unwrap()
}

fn run(value: Value) -> Result<Vec<u8>, RenderError> {
    let doc: Document = serde_json::from_value(value).unwrap();
    render(&doc, &FontFaces::load()?, &CancellationToken::new())
}

#[test]
fn fixture_pdf_is_deterministic() {
    let first = run(fixture()).unwrap();
    let second = run(fixture()).unwrap();
    assert_eq!(first, second);
    assert!(first.starts_with(b"%PDF-"));
    assert!(first.ends_with(b"%%EOF"));
    let text = String::from_utf8_lossy(&first);
    assert!(text.contains("/Count 6\n"));
    assert_eq!(text.matches("/ToUnicode").count(), 4);
    assert_eq!(text.matches("/Subtype /Link").count(), 9);
}

#[test]
fn contract_rejects_bad_fields_and_indices() {
    for invalid_toc in [
        json!({"title":"Глава","depth":-1,"page_index":0}),
        json!({"title":"Глава","depth":1,"page_index":null}),
    ] {
        let mut v = fixture();
        v["toc"][0] = invalid_toc;
        assert!(serde_json::from_value::<Document>(v).is_err());
    }
    let mut invalid_kind = fixture();
    invalid_kind["pages"][0]["blocks"][0]["kind"] = json!("unknown");
    assert!(serde_json::from_value::<Document>(invalid_kind).is_err());
    let mut invalid_index = fixture();
    invalid_index["toc"][0]["page_index"] = json!(42);
    assert!(matches!(run(invalid_index), Err(RenderError::Structure)));
    let mut cross_page = fixture();
    cross_page["pages"][0]["blocks"][1]["cells"][0]["runs"][2]["target"] = json!("p2:note");
    assert!(matches!(run(cross_page), Err(RenderError::Structure)));
}

#[test]
fn missing_target_creates_no_link() {
    let mut value = fixture();
    value["pages"][0]["blocks"][1]["cells"][0]["runs"][2]["target"] = json!("p0:missing");
    let bytes = run(value).unwrap();
    assert_eq!(
        String::from_utf8_lossy(&bytes)
            .matches("/Subtype /Link")
            .count(),
        8
    );
}

#[test]
fn a_printed_sheet_never_truncates_to_fit() {
    let mut value = fixture();
    value["pages"][0]["blocks"] = json!([{"kind":"p","runs":[{"text":"слово\n".repeat(1_000)}]}]);
    assert!(matches!(run(value), Err(RenderError::Overflow)));
}

#[test]
fn an_electronic_table_continues_across_sheets() {
    let mut value = fixture();
    value["appendix"] = json!([]);
    value["pages"][0]["electronic"] = json!(true);
    value["pages"][0]["blocks"] = json!([{
        "kind":"table", "cols":2,
        "cells":[{"runs":[{"text":"Длинная ячейка\n".repeat(250)}]},{"runs":[{"text":"Справа"}]}]
    }]);
    let bytes = run(value).unwrap();
    assert!(
        String::from_utf8_lossy(&bytes)
            .matches("/Type /Page\n")
            .count()
            > 5
    );
}

#[test]
fn cancelled_before_layout() {
    let cancel = CancellationToken::new();
    cancel.cancel();
    let doc = serde_json::from_value(fixture()).unwrap();
    let result = render(&doc, &FontFaces::load().unwrap(), &cancel);
    assert!(matches!(result, Err(RenderError::Cancelled)));
}

#[test]
fn arabic_indic_digits_use_embedded_fallback() {
    let mut value = fixture();
    value["pages"][0]["blocks"][0]["runs"][0]["text"] = json!("Цифры ٠١");
    let bytes = run(value).unwrap();
    let pdf = String::from_utf8_lossy(&bytes);
    assert!(pdf.contains("/BaseFont /DejaVuSans"));
    assert_eq!(pdf.matches("/ToUnicode").count(), 5);
}
