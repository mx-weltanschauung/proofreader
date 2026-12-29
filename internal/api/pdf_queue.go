package api

import (
	"container/list"
	"context"
	"log"
	"net/http"
	"strings"
	"sync"
	"time"

	"proofreader/internal/auth"
	"proofreader/pkg/book"
)

const (
	pdfActiveLimit      = 1
	pdfQueueLimit       = 3
	pdfParticipantLimit = 16
	pdfBuildLimit       = 2
	pdfQueueTimeout     = 30 * time.Second
	pdfBuildTimeout     = 15 * time.Second
	pdfCacheTTL         = 10 * time.Minute
	pdfCacheEntries     = 16
)

// A nonzero target describes an explicitly shareable public view.
type pdfTarget struct {
	kind              string
	workID, chapterID int64
}

type pdfKey struct {
	target                       pdfTarget
	variant, fingerprint, layout string
}

type pdfJob struct {
	key           pdfKey
	ctx           context.Context
	cancel        context.CancelFunc
	book          *book.Book
	queuedAt      time.Time
	position      *list.Element
	started, done chan struct{}
	waiters       int
	file          *pdfFile
	failure       pdfFailure
}

type pdfCacheEntry struct {
	key     pdfKey
	file    *pdfFile
	expires time.Time
}

type pdfRenderer struct {
	auth                   *auth.Service
	client                 *http.Client
	endpoint               string
	ctx                    context.Context
	timeout, waitTimeout   time.Duration
	participants, builders chan struct{}
	files                  pdfFiles

	mu      sync.Mutex
	jobs    map[pdfKey]*pdfJob
	queue   list.List
	active  int
	workers sync.WaitGroup

	cache                map[pdfKey]*list.Element
	lru                  list.List
	cacheBytes, cacheMax int64
	cacheTTL             time.Duration
	cacheTimer           *time.Timer
}

// A renderer with an empty endpoint is never constructed.
func newPDFRenderer(base string) *pdfRenderer {
	if base == "" {
		return nil
	}
	transport := http.DefaultTransport.(*http.Transport).Clone()
	transport.Proxy = nil
	transport.DisableCompression = true
	return &pdfRenderer{
		client: &http.Client{
			Transport: transport,
			CheckRedirect: func(*http.Request, []*http.Request) error {
				return http.ErrUseLastResponse
			},
		},
		ctx:          context.Background(),
		endpoint:     strings.TrimRight(base, "/") + "/v1/render/pdf",
		timeout:      pdfReadyTimeout,
		waitTimeout:  pdfQueueTimeout,
		participants: make(chan struct{}, pdfParticipantLimit),
		builders:     make(chan struct{}, pdfBuildLimit),
		jobs:         make(map[pdfKey]*pdfJob),
		cache:        make(map[pdfKey]*list.Element),
		cacheTTL:     pdfCacheTTL,
	}
}

func (p *pdfRenderer) submit(key pdfKey, b *book.Book) (*pdfJob, *pdfFile, pdfFailure) {
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.ctx.Err() != nil {
		return nil, nil, pdfFailure{503, "shutdown"}
	}
	if key.target.kind != "" {
		if element := p.cache[key]; element != nil {
			entry := element.Value.(pdfCacheEntry)
			if time.Now().Before(entry.expires) {
				p.lru.MoveToFront(element)
				entry.file.retain()
				log.Print("pdf event=cache_hit")
				return nil, entry.file, pdfFailure{}
			}
		}
		if job := p.jobs[key]; job != nil {
			job.waiters++
			log.Printf("pdf event=join queued=%d participants=%d", p.queue.Len(), len(p.participants))
			return job, nil, pdfFailure{}
		}
	}
	if p.queue.Len() >= pdfQueueLimit {
		return nil, nil, pdfFailure{503, "queue_full"}
	}
	ctx, cancel := context.WithCancel(p.ctx)
	job := &pdfJob{
		key: key, ctx: ctx, cancel: cancel, book: b, queuedAt: time.Now(),
		started: make(chan struct{}), done: make(chan struct{}), waiters: 1,
	}
	if key.target.kind != "" {
		p.jobs[key] = job
	}
	job.position = p.queue.PushBack(job)
	log.Printf("pdf event=enqueue queued=%d participants=%d", p.queue.Len(), len(p.participants))
	p.startLocked()
	return job, nil, pdfFailure{}
}

func (p *pdfRenderer) startLocked() {
	for p.active < pdfActiveLimit && p.queue.Len() > 0 && p.ctx.Err() == nil {
		job := p.queue.Remove(p.queue.Front()).(*pdfJob)
		job.position = nil
		if time.Since(job.queuedAt) >= p.waitTimeout {
			job.failure = pdfFailure{503, "queue_timeout"}
			job.book = nil
			job.cancel()
			if p.jobs[job.key] == job {
				delete(p.jobs, job.key)
			}
			close(job.started)
			close(job.done)
			continue
		}
		p.active++
		close(job.started)
		p.workers.Add(1)
		go p.run(job)
	}
}

func (p *pdfRenderer) run(job *pdfJob) {
	defer p.workers.Done()
	defer job.cancel()
	log.Printf("pdf event=start wait_us=%d", time.Since(job.queuedAt).Microseconds())
	ctx, cancel := context.WithTimeout(job.ctx, p.timeout)
	file, failure := p.render(ctx, job.book)
	if failure.status != 0 {
		log.Printf("pdf event=render_failure status=%d stage=%s", failure.status, failure.stage)
	}
	cancel()

	p.mu.Lock()
	job.book = nil
	job.failure = failure
	discard := file != nil && (job.waiters == 0 || job.ctx.Err() != nil)
	if discard {
		job.failure = pdfFailure{503, "canceled"}
	} else {
		job.file = file
	}
	if job.file == nil && p.jobs[job.key] == job {
		delete(p.jobs, job.key)
	}
	close(job.done)
	p.active--
	p.startLocked()
	p.mu.Unlock()
	if discard {
		file.drop()
	}
}

func (p *pdfRenderer) wait(ctx context.Context, job *pdfJob) (*pdfFile, pdfFailure) {
	timer := time.NewTimer(p.waitTimeout)
	defer timer.Stop()
	select {
	case <-ctx.Done():
		return nil, pdfFailure{503, "wait_cancel"}
	case <-timer.C:
		select {
		case <-job.started:
		default:
			return nil, pdfFailure{503, "queue_timeout"}
		}
	case <-job.started:
	}
	timer.Stop()
	select {
	case <-ctx.Done():
		return nil, pdfFailure{503, "wait_cancel"}
	case <-job.done:
		return job.file, job.failure
	}
}

func (p *pdfRenderer) leave(job *pdfJob) {
	p.mu.Lock()
	job.waiters--
	if job.waiters > 0 {
		p.mu.Unlock()
		return
	}
	if job.position != nil {
		log.Print("pdf event=job_cancel stage=queue")
		p.queue.Remove(job.position)
		job.position = nil
		job.book = nil
	}
	if p.jobs[job.key] == job {
		delete(p.jobs, job.key)
	}
	file := job.file
	if job.book != nil {
		log.Print("pdf event=job_cancel stage=render")
	}
	job.cancel()
	p.mu.Unlock()
	if file != nil {
		file.drop()
	}
}

func (p *pdfRenderer) cacheResult(key pdfKey, file *pdfFile) {
	if key.target.kind == "" || p.cacheMax == 0 || file.size > p.cacheMax {
		return
	}
	p.mu.Lock()
	if p.ctx.Err() != nil || p.cache[key] != nil {
		p.mu.Unlock()
		return
	}
	file.retain()
	p.cache[key] = p.lru.PushFront(pdfCacheEntry{key, file, time.Now().Add(p.cacheTTL)})
	p.cacheBytes += file.size
	var evicted []*pdfFile
	for len(p.cache) > pdfCacheEntries || p.cacheBytes > p.cacheMax {
		evicted = append(evicted, p.evictLocked(p.lru.Back()))
	}
	p.scheduleExpiryLocked()
	p.mu.Unlock()
	for _, file := range evicted {
		file.drop()
	}
}

func (p *pdfRenderer) evictLocked(element *list.Element) *pdfFile {
	entry := p.lru.Remove(element).(pdfCacheEntry)
	delete(p.cache, entry.key)
	p.cacheBytes -= entry.file.size
	log.Printf("pdf event=evict cache_files=%d cache_bytes=%d", len(p.cache), p.cacheBytes)
	return entry.file
}

func (p *pdfRenderer) scheduleExpiryLocked() {
	if p.cacheTimer != nil {
		p.cacheTimer.Stop()
	}
	var next time.Time
	for _, element := range p.cache {
		expires := element.Value.(pdfCacheEntry).expires
		if next.IsZero() || expires.Before(next) {
			next = expires
		}
	}
	if !next.IsZero() {
		p.cacheTimer = time.AfterFunc(time.Until(next), p.expire)
	}
}

func (p *pdfRenderer) expire() {
	p.mu.Lock()
	if p.ctx.Err() != nil {
		p.mu.Unlock()
		return
	}
	var evicted []*pdfFile
	now := time.Now()
	for _, element := range p.cache {
		if !now.Before(element.Value.(pdfCacheEntry).expires) {
			evicted = append(evicted, p.evictLocked(element))
		}
	}
	p.scheduleExpiryLocked()
	p.mu.Unlock()
	for _, file := range evicted {
		file.drop()
	}
}

// stop runs after the API's context has been canceled.
func (p *pdfRenderer) stop() {
	p.mu.Lock()
	if p.cacheTimer != nil {
		p.cacheTimer.Stop()
	}
	var evicted []*pdfFile
	for _, element := range p.cache {
		evicted = append(evicted, p.evictLocked(element))
	}
	p.mu.Unlock()
	for _, file := range evicted {
		file.drop()
	}
	p.workers.Wait()
	p.client.CloseIdleConnections()
}
