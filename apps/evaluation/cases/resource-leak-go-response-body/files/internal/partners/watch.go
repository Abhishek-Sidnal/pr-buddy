package partners

import (
	"context"
	"time"
)

// Watch checks every feed once a minute until the context ends.
func Watch(ctx context.Context, urls []string, report func(url string, up bool)) {
	ticker := time.NewTicker(time.Minute)
	defer ticker.Stop()
	for {
		for _, url := range urls {
			up, err := IsUp(ctx, url)
			report(url, err == nil && up)
		}
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
		}
	}
}
