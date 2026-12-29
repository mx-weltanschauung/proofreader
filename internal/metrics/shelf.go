package metrics

import (
	"time"

	"github.com/prometheus/client_golang/prometheus"
)

type Shelf struct {
	requests *prometheus.CounterVec
	cache    *prometheus.CounterVec
	duration *prometheus.HistogramVec
}

func (m *Metrics) RegisterShelf() *Shelf {
	s := &Shelf{
		requests: prometheus.NewCounterVec(prometheus.CounterOpts{
			Name: "shelf_home_requests_total",
			Help: "Успешные запросы полки главной по уровню доступа.",
		}, []string{"audience"}),
		cache: prometheus.NewCounterVec(prometheus.CounterOpts{
			Name: "shelf_cache_events_total",
			Help: "События кеша публичной полки.",
		}, []string{"event"}),
		duration: prometheus.NewHistogramVec(prometheus.HistogramOpts{
			Name:    "shelf_cache_operation_seconds",
			Help:    "Время чтения версии и сборки публичной полки.",
			Buckets: []float64{.0001, .00025, .0005, .001, .0025, .005, .01, .025, .05, .1, .25, 1, 5},
		}, []string{"operation"}),
	}
	m.reg.MustRegister(s.requests, s.cache, s.duration)
	return s
}

func (s *Shelf) HomeRequest(staff bool) {
	if s == nil {
		return
	}
	audience := "public"
	if staff {
		audience = "staff"
	}
	s.requests.WithLabelValues(audience).Inc()
}

func (s *Shelf) CacheEvent(event string) {
	if s != nil {
		s.cache.WithLabelValues(event).Inc()
	}
}

func (s *Shelf) Observe(operation string, duration time.Duration) {
	if s != nil {
		s.duration.WithLabelValues(operation).Observe(duration.Seconds())
	}
}
