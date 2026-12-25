package status

import (
	"net/http"
	"os/exec"
)

// PingHandler reports whether a host answers one ICMP request.
func PingHandler(w http.ResponseWriter, r *http.Request) {
	host := r.URL.Query().Get("host")
	if host == "" {
		http.Error(w, "host is required", http.StatusBadRequest)
		return
	}
	command := exec.CommandContext(r.Context(), "sh", "-c", "ping -c 1 -W 2 "+host)
	if err := command.Run(); err != nil {
		w.WriteHeader(http.StatusBadGateway)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}
