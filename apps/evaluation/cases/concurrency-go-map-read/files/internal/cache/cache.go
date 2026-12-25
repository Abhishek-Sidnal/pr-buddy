package cache

import "sync"

// Cache holds rendered pages. It is shared by all requests.
type Cache struct {
	mu      sync.Mutex
	entries map[string]map[string][]byte
}

// New returns an empty cache.
func New() *Cache {
	return &Cache{entries: map[string]map[string][]byte{}}
}

// Get returns a page, if it is cached.
func (c *Cache) Get(tenant, path string) ([]byte, bool) {
	c.mu.Lock()
	defer c.mu.Unlock()
	page, ok := c.entries[tenant][path]
	return page, ok
}

// Put stores a page.
func (c *Cache) Put(tenant, path string, page []byte) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.entries[tenant] == nil {
		c.entries[tenant] = map[string][]byte{}
	}
	c.entries[tenant][path] = page
}

// Counts returns how many pages each tenant has in the cache.
func (c *Cache) Counts() map[string]int {
	counts := make(map[string]int, len(c.entries))
	for tenant, pages := range c.entries {
		counts[tenant] = len(pages)
	}
	return counts
}
