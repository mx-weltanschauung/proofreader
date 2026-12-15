CREATE TABLE footnotes (
    id BIGSERIAL PRIMARY KEY,
    page_id BIGINT NOT NULL REFERENCES pages(id) ON DELETE CASCADE,
    content_markdown TEXT NOT NULL,
    order_number INT NOT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_footnotes_page ON footnotes(page_id);
CREATE INDEX idx_footnotes_order ON footnotes(page_id, order_number);

CREATE TRIGGER update_footnotes_updated_at BEFORE UPDATE ON footnotes
    FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();
