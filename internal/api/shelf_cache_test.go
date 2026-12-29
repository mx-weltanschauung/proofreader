package api

import (
	"context"
	"errors"
	"strconv"
	"sync/atomic"
	"testing"
	"time"

	"proofreader/internal/models"
)

func numberedShelf(number int64) models.Shelf {
	return models.Shelf{LooseWorks: []models.ShelfWork{{Title: strconv.FormatInt(number, 10)}}}
}

func expectShelf(t *testing.T, c *shelfCache, number int64) {
	t.Helper()
	shelf, err := c.get(t.Context())
	if err != nil || len(shelf.LooseWorks) != 1 || shelf.LooseWorks[0].Title != strconv.FormatInt(number, 10) {
		t.Fatalf("get: works=%v err=%v, want shelf %d", shelf.LooseWorks, err, number)
	}
}

func TestShelfCacheExpiryAndDisabled(t *testing.T) {
	var reads, builds atomic.Int64
	read := func(context.Context) (int64, error) {
		reads.Add(1)
		return 1, nil
	}
	build := func(context.Context) (models.Shelf, error) {
		return numberedShelf(builds.Add(1)), nil
	}
	disabled := newShelfCache(0, read, build, nil)
	expectShelf(t, disabled, 1)
	expectShelf(t, disabled, 2)
	if got := reads.Load(); got != 0 {
		t.Fatalf("disabled: %d version checks", got)
	}

	c := newShelfCache(time.Minute, read, build, nil)
	var clock atomic.Int64
	c.now = func() time.Time { return time.Unix(0, clock.Load()) }
	expectShelf(t, c, 3)
	clock.Store(int64(time.Minute - time.Nanosecond))
	expectShelf(t, c, 3)
	clock.Store(int64(time.Minute))
	expectShelf(t, c, 4)
	if got := reads.Load(); got != 5 {
		t.Fatalf("got %d version checks, want 5", got)
	}
}

func TestShelfCacheErrors(t *testing.T) {
	offline := errors.New("db unavailable")
	var reads, builds atomic.Int64
	read := func(context.Context) (int64, error) {
		switch reads.Add(1) {
		case 3, 5:
			return 0, offline
		case 4, 6, 7, 8, 9:
			return 2, nil
		default:
			return 1, nil
		}
	}
	c := newShelfCache(time.Minute, read, func(context.Context) (models.Shelf, error) {
		n := builds.Add(1)
		if n == 4 {
			return models.Shelf{}, offline
		}
		return numberedShelf(n), nil
	}, nil)

	expectShelf(t, c, 1) // initial read and check
	expectShelf(t, c, 2) // failed initial read bypasses the warm entry
	expectShelf(t, c, 3) // revision changed and final check failed
	if _, err := c.get(t.Context()); !errors.Is(err, offline) {
		t.Fatalf("got %v, want build failure", err)
	}
	expectShelf(t, c, 5) // both failures allowed a retry
	expectShelf(t, c, 5)
}

func TestShelfCacheRetriesOnlyOnce(t *testing.T) {
	var reads, builds atomic.Int64
	c := newShelfCache(time.Minute,
		func(context.Context) (int64, error) { return reads.Add(1), nil },
		func(context.Context) (models.Shelf, error) { return numberedShelf(builds.Add(1)), nil },
		nil)
	expectShelf(t, c, 3)
	if got := reads.Load(); got != 3 {
		t.Fatalf("got %d version checks, want 3", got)
	}
}

type shelfTestContext struct {
	context.Context
	waiting chan struct{}
}

func (c shelfTestContext) Done() <-chan struct{} {
	close(c.waiting)
	return c.Context.Done()
}

func shelfTestReceive[T any](t *testing.T, ch <-chan T) T {
	t.Helper()
	select {
	case value := <-ch:
		return value
	case <-time.After(5 * time.Second):
		t.Fatal("timed out waiting for shelf cache")
		var zero T
		return zero
	}
}

func TestShelfCacheSharesBuildPastCallerCancellation(t *testing.T) {
	var checks, builds atomic.Int64
	buildStarted, finishBuild := make(chan struct{}), make(chan struct{})
	c := newShelfCache(time.Minute,
		func(context.Context) (int64, error) {
			checks.Add(1)
			return 1, nil
		},
		func(ctx context.Context) (models.Shelf, error) {
			if builds.Add(1) == 1 {
				close(buildStarted)
			}
			select {
			case <-finishBuild:
				return numberedShelf(17), nil
			case <-ctx.Done():
				return models.Shelf{}, ctx.Err()
			}
		}, nil)

	done := make([]chan error, 20)
	cancels := make([]context.CancelFunc, 20)
	for i := range done {
		ctx, cancel := context.WithCancel(t.Context())
		cancels[i] = cancel
		defer cancel()
		waiting := make(chan struct{})
		done[i] = make(chan error, 1)
		go func() {
			shelf, err := c.get(shelfTestContext{Context: ctx, waiting: waiting})
			if err == nil && (len(shelf.LooseWorks) != 1 || shelf.LooseWorks[0].Title != "17") {
				err = errors.New("unexpected shared shelf")
			}
			done[i] <- err
		}()
		shelfTestReceive(t, waiting)
	}
	shelfTestReceive(t, buildStarted)
	for i := range 2 {
		cancels[i]()
		if err := shelfTestReceive(t, done[i]); !errors.Is(err, context.Canceled) {
			t.Fatalf("caller %d: got %v, want cancellation", i, err)
		}
	}
	close(finishBuild)
	for _, result := range done[2:] {
		if err := shelfTestReceive(t, result); err != nil {
			t.Fatal(err)
		}
	}
	if checks.Load() != 21 || builds.Load() != 1 {
		t.Fatalf("%d checks, %d builds; want 21 checks, 1 build", checks.Load(), builds.Load())
	}
}

func TestShelfCacheClearsInFlight(t *testing.T) {
	var builds atomic.Int64
	started, finish := make(chan struct{}), make(chan struct{})
	old := make(chan models.Shelf, 1)
	c := newShelfCache(time.Minute,
		func(context.Context) (int64, error) { return 1, nil },
		func(ctx context.Context) (models.Shelf, error) {
			n := builds.Add(1)
			if n == 1 {
				close(started)
				select {
				case <-finish:
				case <-ctx.Done():
					return models.Shelf{}, ctx.Err()
				}
			}
			return numberedShelf(n), nil
		}, nil)
	go func() {
		shelf, _ := c.get(t.Context())
		old <- shelf
	}()
	shelfTestReceive(t, started)
	c.clear()
	expectShelf(t, c, 2)
	close(finish)
	shelfTestReceive(t, old)
	expectShelf(t, c, 2)
}

func TestShelfCacheIgnoresDelayedOlderRevision(t *testing.T) {
	var reads, builds atomic.Int64
	started, finish := make(chan struct{}), make(chan struct{})
	old := make(chan models.Shelf, 1)
	c := newShelfCache(time.Minute,
		func(ctx context.Context) (int64, error) {
			if reads.Add(1) == 1 {
				close(started)
				select {
				case <-finish:
					return 1, nil
				case <-ctx.Done():
					return 0, ctx.Err()
				}
			}
			return 2, nil
		},
		func(context.Context) (models.Shelf, error) { return numberedShelf(builds.Add(1)), nil },
		nil)
	go func() {
		shelf, _ := c.get(t.Context())
		old <- shelf
	}()
	shelfTestReceive(t, started)
	expectShelf(t, c, 1)
	close(finish)
	if shelf := shelfTestReceive(t, old); len(shelf.LooseWorks) != 1 || shelf.LooseWorks[0].Title != "1" {
		t.Fatal("delayed caller failed to reuse current shelf")
	}
	expectShelf(t, c, 1)
}
