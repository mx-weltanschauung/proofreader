FROM rust:1.94-bookworm AS build
WORKDIR /src
COPY cmd/book-renderer/Cargo.toml cmd/book-renderer/Cargo.lock cmd/book-renderer/
COPY cmd/book-renderer/src/ cmd/book-renderer/src/
COPY cmd/book-renderer/fonts/ cmd/book-renderer/fonts/
COPY pkg/book/pdf-layout-version.txt pkg/book/
COPY pkg/book/pdf_font/ pkg/book/pdf_font/
RUN cargo build --manifest-path cmd/book-renderer/Cargo.toml --release --locked

FROM debian:bookworm-slim
COPY --from=build /src/cmd/book-renderer/target/release/book-renderer /usr/local/bin/book-renderer
COPY pkg/book/pdf_font/LICENSE-DejaVu.txt /usr/local/share/doc/book-renderer/LICENSE-DejaVu.txt
USER 65532:65532
ENV BOOK_RENDERER_LISTEN=0.0.0.0:8080
ENTRYPOINT ["/usr/local/bin/book-renderer"]
