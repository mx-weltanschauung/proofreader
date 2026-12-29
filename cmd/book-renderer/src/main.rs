use std::{
    env,
    fs::File,
    io::{Seek, Write},
    sync::{
        Arc,
        atomic::{AtomicU64, Ordering},
    },
    time::Duration,
};

use axum::{
    Router,
    body::{Body, Bytes, to_bytes},
    extract::{Request, State},
    http::{StatusCode, header},
    response::{IntoResponse, Response},
    routing::{get, post},
};
use book_renderer::{Document, FontFaces, MAX_JSON, RenderError, VERSION, render};
use futures_util::StreamExt;
use tokio::{
    sync::{OwnedSemaphorePermit, Semaphore},
    time::{Instant, timeout_at},
};
use tokio_util::{io::ReaderStream, sync::CancellationToken};

const PREPARE_TIMEOUT: Duration = Duration::from_secs(120);

struct App {
    fonts: FontFaces,
    slot: Arc<Semaphore>,
    next_id: AtomicU64,
}

#[derive(Clone, Copy)]
struct Failure(StatusCode, &'static str);

impl IntoResponse for Failure {
    fn into_response(self) -> Response {
        (self.0, self.1).into_response()
    }
}

impl From<RenderError> for Failure {
    fn from(err: RenderError) -> Self {
        match err {
            RenderError::Structure => Self(StatusCode::UNPROCESSABLE_ENTITY, "invalid_document"),
            RenderError::Overflow => Self(StatusCode::UNPROCESSABLE_ENTITY, "sheet_overflow"),
            RenderError::OutputLimit => Self(StatusCode::UNPROCESSABLE_ENTITY, "output_limit"),
            RenderError::Cancelled => Self(StatusCode::GATEWAY_TIMEOUT, "timeout"),
            RenderError::Internal => Self(StatusCode::INTERNAL_SERVER_ERROR, "render_failed"),
        }
    }
}

const TOO_LARGE: Failure = Failure(StatusCode::PAYLOAD_TOO_LARGE, "input_limit");
const TIMEOUT: Failure = Failure(StatusCode::GATEWAY_TIMEOUT, "timeout");

struct Job {
    id: u64,
    start: Instant,
    input_bytes: usize,
    stage: &'static str,
}

impl Job {
    fn log(&self, status: u16, code: &str, output_bytes: u64) {
        eprintln!(
            "request={} stage={} duration_ms={} input_bytes={} output_bytes={} status={} code={}",
            self.id,
            self.stage,
            self.start.elapsed().as_millis(),
            self.input_bytes,
            output_bytes,
            status,
            code
        );
    }

    fn fail(&self, error: Failure) -> Response {
        self.log(error.0.as_u16(), error.1, 0);
        error.into_response()
    }
}

#[tokio::main(worker_threads = 2)]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    let app = Arc::new(App {
        fonts: FontFaces::load().map_err(|_| "embedded fonts unavailable")?,
        slot: Arc::new(Semaphore::new(1)),
        next_id: AtomicU64::new(1),
    });
    let listen = env::var("BOOK_RENDERER_LISTEN").unwrap_or_else(|_| "127.0.0.1:8080".into());
    let listener = tokio::net::TcpListener::bind(listen).await?;
    eprintln!("listening on {}", listener.local_addr()?);
    let router = Router::new()
        .route("/healthz", get(|| async { "ok" }))
        .route("/v1/render/pdf", post(render_pdf))
        .with_state(app);
    axum::serve(listener, router).await?;
    Ok(())
}

async fn render_pdf(State(app): State<Arc<App>>, request: Request) -> Response {
    let mut job = Job {
        id: app.next_id.fetch_add(1, Ordering::Relaxed),
        start: Instant::now(),
        input_bytes: 0,
        stage: "admit",
    };
    let Ok(slot) = app.slot.clone().try_acquire_owned() else {
        return job.fail(Failure(StatusCode::SERVICE_UNAVAILABLE, "busy"));
    };
    let deadline = job.start + PREPARE_TIMEOUT;
    job.stage = "read";
    let content_type = request
        .headers()
        .get(header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok());
    if !content_type.is_some_and(|s| {
        s.split(';')
            .next()
            .is_some_and(|v| v.trim().eq_ignore_ascii_case("application/json"))
    }) {
        return job.fail(Failure(StatusCode::UNSUPPORTED_MEDIA_TYPE, "content_type"));
    }
    if request
        .headers()
        .get(header::CONTENT_LENGTH)
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.parse::<u64>().ok())
        .is_some_and(|n| n > MAX_JSON as u64)
    {
        return job.fail(TOO_LARGE);
    }
    let bytes = match timeout_at(deadline, to_bytes(request.into_body(), MAX_JSON)).await {
        Err(_) => return job.fail(TIMEOUT),
        Ok(Err(err))
            if std::error::Error::source(&err)
                .is_some_and(|err| err.is::<http_body_util::LengthLimitError>()) =>
        {
            return job.fail(TOO_LARGE);
        }
        Ok(Err(_)) => return job.fail(Failure(StatusCode::BAD_REQUEST, "read_failed")),
        Ok(Ok(bytes)) => bytes,
    };
    job.input_bytes = bytes.len();
    let cancel = CancellationToken::new();
    let _cancel_on_disconnect = cancel.clone().drop_guard();
    let work = tokio::task::spawn_blocking(move || prepare(&app.fonts, bytes, slot, &cancel));
    job.stage = "prepare";
    let (file, len, slot) = match timeout_at(deadline, work).await {
        Err(_) => return job.fail(TIMEOUT),
        Ok(Err(_)) => return job.fail(Failure(StatusCode::INTERNAL_SERVER_ERROR, "worker_failed")),
        Ok(Ok(Err(err))) => return job.fail(err),
        Ok(Ok(Ok(result))) => result,
    };

    // The permit and anonymous file stay with the body until transfer or
    // disconnect, so a slow reader cannot accumulate ready files.
    let stream =
        ReaderStream::with_capacity(tokio::fs::File::from_std(file), 64 * 1024).map(move |part| {
            let _slot = &slot;
            part
        });
    job.stage = "ready";
    job.log(200, "ok", len);
    (
        [
            (header::CONTENT_TYPE, "application/pdf".to_string()),
            (header::CONTENT_LENGTH, len.to_string()),
            (
                header::HeaderName::from_static("x-pdf-layout-version"),
                VERSION.trim().to_string(),
            ),
        ],
        Body::from_stream(stream),
    )
        .into_response()
}

fn prepare(
    fonts: &FontFaces,
    bytes: Bytes,
    slot: OwnedSemaphorePermit,
    cancel: &CancellationToken,
) -> Result<(File, u64, OwnedSemaphorePermit), Failure> {
    // Limit structural amplification before serde allocates vectors of
    // blocks/runs. Braces inside JSON strings do not count.
    if too_many_containers(&bytes) {
        return Err(RenderError::Structure.into());
    }
    let doc: Document = serde_json::from_slice(&bytes).map_err(|err| {
        if err.is_data() {
            Failure(StatusCode::UNPROCESSABLE_ENTITY, "invalid_document")
        } else {
            Failure(StatusCode::BAD_REQUEST, "invalid_json")
        }
    })?;
    drop(bytes);
    let pdf = render(&doc, fonts, cancel)?;
    if !pdf.starts_with(b"%PDF-") || !pdf.ends_with(b"%%EOF") {
        return Err(RenderError::Internal.into());
    }
    // tempfile creates an unlinked file on Linux. A crashed process leaves
    // nothing to sweep, and no document can choose a local path.
    let mut file = tempfile::tempfile().map_err(RenderError::from)?;
    file.write_all(&pdf).map_err(RenderError::from)?;
    let len = file.stream_position().map_err(RenderError::from)?;
    file.rewind().map_err(RenderError::from)?;
    Ok((file, len, slot))
}

fn too_many_containers(bytes: &[u8]) -> bool {
    let (mut string, mut escaped, mut count) = (false, false, 0);
    for &byte in bytes {
        match byte {
            _ if escaped => escaped = false,
            b'\\' if string => escaped = true,
            b'"' => string = !string,
            b'{' | b'[' if !string => {
                count += 1;
                if count > 400_000 {
                    return true;
                }
            }
            _ => {}
        }
    }
    false
}
