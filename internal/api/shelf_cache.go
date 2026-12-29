package api

import (
	"context"
	"log"
	"runtime/debug"
	"sync"
	"time"

	"proofreader/internal/metrics"
	"proofreader/internal/models"
)

const shelfBuildTimeout = 10 * time.Second

type shelfCache struct {
	ttl     time.Duration
	now     func() time.Time
	read    func(context.Context) (int64, error)
	build   func(context.Context) (models.Shelf, error)
	metrics *metrics.Shelf

	mu       sync.Mutex
	revision int64
	entry    *shelfCacheEntry
	flight   *shelfCacheFlight
}

type shelfCacheEntry struct {
	shelf   models.Shelf
	expires time.Time
}

type shelfCacheFlight struct {
	done   chan struct{}
	result shelfCacheResult
}

type shelfCacheResult struct {
	shelf    models.Shelf
	err      error
	retry    bool
	revision int64
}

func newShelfCache(ttl time.Duration, read func(context.Context) (int64, error),
	build func(context.Context) (models.Shelf, error), m *metrics.Shelf) *shelfCache {
	return &shelfCache{ttl: ttl, now: time.Now, read: read, build: build, metrics: m}
}

func (c *shelfCache) get(ctx context.Context) (models.Shelf, error) {
	if c.ttl > 0 {
		revision, err := c.readRevision(ctx)
		if err == nil {
			// Если корпус поменялся при сборке, пробуем собрать ещё раз.
			for range 2 {
				result := c.atRevision(ctx, revision)
				if !result.retry {
					return result.shelf, result.err
				}
				revision = result.revision
			}
		}
	}
	return c.buildShelf(ctx)
}

func (c *shelfCache) readRevision(ctx context.Context) (int64, error) {
	started := time.Now()
	revision, err := c.read(ctx)
	c.metrics.Observe("revision", time.Since(started))
	if err != nil {
		c.metrics.CacheEvent("revision_error")
	}
	return revision, err
}

func (c *shelfCache) buildShelf(ctx context.Context) (models.Shelf, error) {
	started := time.Now()
	c.metrics.CacheEvent("build")
	defer func() { c.metrics.Observe("build", time.Since(started)) }()
	return c.build(ctx)
}

func (c *shelfCache) atRevision(ctx context.Context, revision int64) shelfCacheResult {
	c.mu.Lock()
	if revision < c.revision {
		result := shelfCacheResult{retry: true, revision: c.revision}
		c.mu.Unlock()
		return result
	}
	if revision > c.revision {
		c.advance(revision)
	}
	now := c.now()
	if c.entry != nil {
		if now.Before(c.entry.expires) {
			shelf := c.entry.shelf
			c.mu.Unlock()
			c.metrics.CacheEvent("hit")
			return shelfCacheResult{shelf: shelf}
		}
		c.entry = nil
		c.metrics.CacheEvent("expired")
	}
	flight := c.flight
	if flight == nil {
		flight = &shelfCacheFlight{done: make(chan struct{})}
		c.flight = flight
		go c.fill(flight, revision, now.Add(c.ttl))
	} else {
		c.metrics.CacheEvent("wait")
	}
	c.mu.Unlock()

	select {
	case <-flight.done:
		return flight.result
	case <-ctx.Done():
		return shelfCacheResult{err: ctx.Err()}
	}
}

func (c *shelfCache) fill(flight *shelfCacheFlight, revision int64, expires time.Time) {
	ctx, cancel := context.WithTimeout(context.Background(), shelfBuildTimeout)
	defer cancel()
	result := shelfCacheResult{err: errReadShelf}
	var checked bool
	defer func() {
		if err := recover(); err != nil {
			log.Printf("сборка кеша полки: %v\n%s", err, debug.Stack())
		}
		c.mu.Lock()
		if c.flight == flight {
			c.flight = nil
			switch {
			case result.retry:
				c.advance(result.revision)
			case result.err == nil && checked && ctx.Err() == nil && c.now().Before(expires):
				c.entry = &shelfCacheEntry{shelf: result.shelf, expires: expires}
			}
		}
		flight.result = result
		close(flight.done)
		c.mu.Unlock()
	}()

	shelf, err := c.buildShelf(ctx)
	if err != nil {
		result.err = err
		return
	}
	current, err := c.readRevision(ctx)
	if err == nil && current > revision {
		result = shelfCacheResult{retry: true, revision: current}
		return
	}
	checked = err == nil && current == revision
	result = shelfCacheResult{shelf: shelf}
}

// advance вызывается под mu; завершение прежней сборки больше не меняет кеш.
func (c *shelfCache) advance(revision int64) {
	c.revision = revision
	c.entry = nil
	c.flight = nil
	c.metrics.CacheEvent("revision_changed")
}

func (c *shelfCache) clear() {
	c.mu.Lock()
	c.entry = nil
	c.flight = nil
	c.mu.Unlock()
}
