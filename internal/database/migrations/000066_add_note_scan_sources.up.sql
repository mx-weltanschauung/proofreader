CREATE TABLE note_scan_sources (
    work_id bigint NOT NULL,
    page_number integer NOT NULL,
    note_label text NOT NULL CHECK (note_label ~ '^[0-9]+$'),
    scan_pages integer[] NOT NULL CHECK (
        cardinality(scan_pages) > 0
        AND array_ndims(scan_pages) = 1
        AND array_position(scan_pages, NULL) IS NULL
    ),
    PRIMARY KEY (work_id, page_number, note_label),
    FOREIGN KEY (work_id, page_number) REFERENCES pages(work_id, page_number) ON DELETE CASCADE
);
