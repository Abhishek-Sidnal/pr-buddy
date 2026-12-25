package rates

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"time"
)

const requestTimeout = 3 * time.Second

// Client reads exchange rates.
type Client struct {
	URL  string
	HTTP *http.Client
}

// Latest returns the current rate of each currency.
func (c Client) Latest(ctx context.Context) (map[string]float64, error) {
	ctx, cancel := context.WithTimeout(ctx, requestTimeout)
	defer cancel()
	request, err := http.NewRequestWithContext(ctx, http.MethodGet, c.URL, nil)
	if err != nil {
		return nil, err
	}
	response, err := c.HTTP.Do(request)
	if err != nil {
		return nil, fmt.Errorf("asking for rates: %w", err)
	}
	defer response.Body.Close()
	if response.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("asking for rates: status %d", response.StatusCode)
	}
	var rates map[string]float64
	if err := json.NewDecoder(response.Body).Decode(&rates); err != nil {
		return nil, fmt.Errorf("reading rates: %w", err)
	}
	return rates, nil
}
