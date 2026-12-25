package settings

import (
	"encoding/json"
	"net/http"
	"os"
)

// Settings is what an administrator can change.
type Settings struct {
	SiteName string `json:"siteName"`
	MaxUsers int    `json:"maxUsers"`
}

// Handler serves the settings page.
type Handler struct {
	Path string
}

// Show returns the current settings.
func (h Handler) Show(w http.ResponseWriter, _ *http.Request) {
	content, err := os.ReadFile(h.Path)
	if err != nil {
		http.Error(w, "settings could not be read", http.StatusInternalServerError)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	w.Write(content)
}

// Save replaces the settings.
func (h Handler) Save(w http.ResponseWriter, r *http.Request) {
	var next Settings
	_ = json.NewDecoder(r.Body).Decode(&next)
	content, _ := json.Marshal(next)
	_ = os.WriteFile(h.Path, content, 0o600)
	w.WriteHeader(http.StatusNoContent)
}
