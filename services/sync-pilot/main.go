// Private invitation-only gateway in front of the pinned stock SyncYomi relay.
// No sync/merge logic here: exact supported client routes are passed unchanged.
package main

import (
	"context"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/hex"
	"errors"
	"fmt"
	"io/fs"
	"log"
	"net/http"
	"net/http/httputil"
	"net/url"
	"os"
	"os/exec"
	"os/signal"
	"path/filepath"
	"strconv"
	"strings"
	"syscall"
	"time"
)

const (
	bodyLimit    = 8 * 1024 * 1024
	storageLimit = 300 * 1024 * 1024
	maxPilotKeys = 3
)

const config = `host = "127.0.0.1"
port = 8282
baseUrl = "/"
secureCookie = true
logLevel = "WARN"
checkForUpdates = false
databaseType = "sqlite"
syncMaxBodySizeMB = 8
syncHistoryLimit = 3
`

func digest(text string) ([32]byte, error) {
	var out [32]byte
	raw, err := hex.DecodeString(text)
	if err != nil || len(raw) != len(out) {
		return out, errors.New("expected a SHA-256 digest")
	}
	copy(out[:], raw)
	return out, nil
}

func parseKeys(text string) ([][32]byte, error) {
	if strings.TrimSpace(text) == "" {
		return nil, nil
	}
	parts := strings.Split(text, ",")
	if len(parts) > maxPilotKeys {
		return nil, errors.New("pilot supports at most three private library keys")
	}
	keys := make([][32]byte, 0, len(parts))
	for _, p := range parts {
		key, err := digest(strings.TrimSpace(p))
		if err != nil {
			return nil, err
		}
		for _, prior := range keys {
			if prior == key {
				return nil, errors.New("duplicate pilot key digest")
			}
		}
		keys = append(keys, key)
	}
	return keys, nil
}

func tokenAllowed(token string, keys [][32]byte) bool {
	if token == "" || len(token) > 512 {
		return false
	}
	hash := sha256.Sum256([]byte(token))
	ok := 0
	for _, key := range keys {
		ok |= subtle.ConstantTimeCompare(hash[:], key[:])
	}
	return ok == 1
}

func deviceRoute(method, path string) bool {
	switch path {
	case "/api/sync/content":
		return method == "GET" || method == "PUT"
	case "/api/sync/event", "/api/sync/v2/merge":
		return method == "POST"
	case "/api/sync/v2/capabilities":
		return method == "GET"
	}
	return false
}

// A capped free volume is shared by the DB, WAL and recovery snapshots. Stop
// accepting new sync writes early, leaving space for the current transaction.
func storageReady(root string) bool {
	var bytes int64
	err := filepath.WalkDir(root, func(_ string, ent fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if ent.Type()&os.ModeSymlink != 0 {
			return errors.New("unexpected storage symlink")
		}
		if !ent.IsDir() {
			info, err := ent.Info()
			if err != nil {
				return err
			}
			bytes += info.Size()
			if bytes >= storageLimit {
				return errors.New("pilot storage high-water mark")
			}
		}
		return nil
	})
	return err == nil
}

func handler(backend *url.URL, admin [32]byte, keys [][32]byte, canSync func() bool) http.Handler {
	proxy := &httputil.ReverseProxy{
		Rewrite: func(p *httputil.ProxyRequest) {
			p.SetURL(backend)
			// Don't trust or forward arbitrary client identity headers. The
			// public Railway domain terminates HTTPS; only loopback is HTTP.
			p.Out.Header.Del("True-Client-IP")
			p.Out.Header.Del("X-Real-IP")
			p.Out.Header.Del("Forwarded")
			p.Out.Header.Del("X-Forwarded-For")
			p.Out.Header.Set("X-Forwarded-Proto", "https")
			p.Out.Header.Del("Authorization")
		},
		ErrorHandler: func(w http.ResponseWriter, _ *http.Request, _ error) {
			http.Error(w, "sync service did not respond", http.StatusBadGateway)
		},
	}
	active := make(chan struct{}, 1)
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		w.Header().Set("X-Content-Type-Options", "nosniff")
		if r.URL.Path == "/healthz/readiness" && r.Method == "GET" && r.URL.RawQuery == "" {
			proxy.ServeHTTP(w, r)
			return
		}
		if r.URL.RawPath == "" && r.URL.RawQuery == "" && deviceRoute(r.Method, r.URL.Path) {
			if len(r.Header.Values("X-API-Token")) != 1 || !tokenAllowed(r.Header.Get("X-API-Token"), keys) {
				http.Error(w, "invalid pilot key", http.StatusUnauthorized)
				return
			}
			// Never let an admin browser session or its cookie become a device request.
			r.Header.Del("Cookie")
			if r.ContentLength > bodyLimit {
				http.Error(w, "sync payload exceeds pilot limit", http.StatusRequestEntityTooLarge)
				return
			}
			select {
			case active <- struct{}{}:
				defer func() { <-active }()
			default:
				w.Header().Set("Retry-After", "5")
				http.Error(w, "another sync is finishing; retry", http.StatusTooManyRequests)
				return
			}
			if !canSync() {
				http.Error(w, "pilot storage limit reached; local progress retained", http.StatusServiceUnavailable)
				return
			}
			r.Body = http.MaxBytesReader(w, r.Body, bodyLimit)
			proxy.ServeHTTP(w, r)
			return
		}

		// All administrative routes (including first-run account creation) are
		// concealed behind a separate high-entropy operator password.
		username, password, ok := r.BasicAuth()
		hash := sha256.Sum256([]byte(password))
		if !ok || username != "tsugi-admin" || len(password) < 24 || subtle.ConstantTimeCompare(hash[:], admin[:]) != 1 {
			w.Header().Set("WWW-Authenticate", `Basic realm="TSUGI private pilot"`)
			http.Error(w, "private pilot administration", http.StatusUnauthorized)
			return
		}
		r.Header.Del("X-API-Token")
		proxy.ServeHTTP(w, r)
	})
}

func verifyConfig(path string) error {
	info, err := os.Lstat(path)
	if err != nil || !info.Mode().IsRegular() || info.Size() > 64*1024 {
		return errors.New("invalid pilot config")
	}
	raw, err := os.ReadFile(path)
	if err != nil {
		return err
	}
	// The pinned service preserves the explicit TOML assignments and appends
	// its generated session secret. Reject edits to required privacy/size limits.
	required := map[string]string{}
	seen := map[string]bool{}
	for _, line := range strings.Split(config, "\n") {
		key, value, ok := strings.Cut(line, "=")
		if ok {
			required[strings.TrimSpace(key)] = strings.TrimSpace(value)
		}
	}
	for _, line := range strings.Split(string(raw), "\n") {
		line = strings.TrimSpace(line)
		if strings.HasPrefix(line, "#") {
			continue
		}
		key, value, ok := strings.Cut(line, "=")
		if !ok {
			continue
		}
		key = strings.TrimSpace(key)
		if expected, found := required[key]; found {
			if seen[key] || strings.TrimSpace(value) != expected {
				return errors.New("required pilot config changed")
			}
			seen[key] = true
		}
	}
	if len(required) != len(seen) {
		return errors.New("required pilot configuration missing")
	}
	return nil
}

func prepare(root string) error {
	if root != "/config" || os.Getenv("RAILWAY_VOLUME_MOUNT_PATH") != root {
		return errors.New("mount the persistent Railway volume at /config before starting")
	}
	info, err := os.Lstat(root)
	if err != nil || !info.IsDir() || info.Mode()&os.ModeSymlink != 0 {
		return errors.New("persistent /config volume unavailable")
	}
	p := filepath.Join(root, "config.toml")
	f, err := os.OpenFile(p, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
	if errors.Is(err, os.ErrExist) {
		// Preserve the stock relay's generated session secret and database.
		return verifyConfig(p)
	}
	if err != nil {
		return err
	}
	defer f.Close()
	if _, err := f.WriteString(config); err != nil {
		return err
	}
	return f.Sync()
}

func main() {
	admin, err := digest(os.Getenv("PILOT_ADMIN_PASSWORD_SHA256"))
	if err != nil {
		log.Fatal("set a high-entropy PILOT_ADMIN_PASSWORD_SHA256 before starting")
	}
	keys, err := parseKeys(os.Getenv("PILOT_DEVICE_KEY_HASHES"))
	if err != nil {
		log.Fatal(err)
	}
	if err := prepare("/config"); err != nil {
		log.Fatal(err)
	}
	port := os.Getenv("PORT")
	if port == "" {
		port = "8080"
	}
	n, err := strconv.Atoi(port)
	if err != nil || n < 1024 || n > 65535 || n == 8282 {
		log.Fatal("invalid public gateway port")
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	cmd := exec.Command("/usr/local/bin/syncyomi", "--config", "/config")
	cmd.Env = []string{"PATH=/usr/local/bin:/usr/bin:/bin", "HOME=/config", "XDG_CONFIG_HOME=/config", "XDG_DATA_HOME=/config", "GOMAXPROCS=1", "GOMEMLIMIT=300MiB"}
	cmd.Stdout, cmd.Stderr = os.Stdout, os.Stderr
	if err := cmd.Start(); err != nil {
		log.Fatal("failed to start private relay")
	}
	done := make(chan error, 1)
	go func() { done <- cmd.Wait() }()
	backend, _ := url.Parse("http://127.0.0.1:8282")
	server := &http.Server{Addr: fmt.Sprintf(":%d", n), Handler: handler(backend, admin, keys, func() bool { return storageReady("/config") }),
		ReadHeaderTimeout: 5 * time.Second, ReadTimeout: 90 * time.Second, WriteTimeout: 90 * time.Second, IdleTimeout: 30 * time.Second, MaxHeaderBytes: 16 * 1024}
	go func() {
		if err := server.ListenAndServe(); err != nil && err != http.ErrServerClosed {
			log.Print("private gateway failed")
			stop()
		}
	}()
	select {
	case <-ctx.Done():
		shutdown, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		_ = server.Shutdown(shutdown)
		_ = cmd.Process.Signal(syscall.SIGTERM)
		select {
		case <-done:
		case <-shutdown.Done():
			_ = cmd.Process.Kill()
			<-done
		}
	case <-done:
		log.Fatal("private relay exited")
	}
}
