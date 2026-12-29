package main

import (
	"bytes"
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/http/cookiejar"
	"net/http/httptest"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestPrivateGateway(t *testing.T) {
	seen := make(chan http.Header, 10)
	relay := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		seen <- r.Header.Clone()
		w.WriteHeader(200)
	}))
	defer relay.Close()
	backend, _ := url.Parse(relay.URL)
	admin := sha256.Sum256([]byte("synthetic-admin-secret-longer-than-24"))
	key := sha256.Sum256([]byte("synthetic-device-key"))
	ready := true
	h := handler(backend, admin, [][32]byte{key}, func() bool { return ready })
	request := func(method, path, token string, operator bool) *httptest.ResponseRecorder {
		r := httptest.NewRequest(method, path, nil)
		if token != "" {
			r.Header.Set("X-API-Token", token)
		}
		r.Header.Set("Cookie", "admin=synthetic-cookie")
		r.Header.Set("True-Client-IP", "spoof")
		if operator {
			r.SetBasicAuth("tsugi-admin", "synthetic-admin-secret-longer-than-24")
		}
		w := httptest.NewRecorder()
		h.ServeHTTP(w, r)
		return w
	}
	for _, path := range []string{"/", "/api/auth/onboard", "/api/keys", "/api/sync/synthetic-device-key/history", "/api/sync/v2/snapshot", "/api/sync/v2/merge?x=1", "/api/sync/v2/%6derge"} {
		if got := request("GET", path, "synthetic-device-key", false).Code; got != 401 {
			t.Fatalf("%s leaked: %d", path, got)
		}
	}
	if len(seen) != 0 {
		t.Fatal("unauthorized requests reached relay")
	}
	if got := request("GET", "/api/sync/content", "wrong", false).Code; got != 401 {
		t.Fatal(got)
	}
	if got := request("GET", "/api/sync/content", "synthetic-device-key", false).Code; got != 200 {
		t.Fatal(got)
	}
	header := <-seen
	if header.Get("Cookie") != "" || header.Get("Authorization") != "" || header.Get("True-Client-IP") != "" || header.Get("X-Forwarded-Proto") != "https" || header.Get("X-API-Token") != "synthetic-device-key" {
		t.Fatal("wrong device header boundary")
	}
	if got := request("GET", "/api/keys", "synthetic-device-key", true).Code; got != 200 {
		t.Fatal(got)
	}
	header = <-seen
	if header.Get("Cookie") == "" || header.Get("X-API-Token") != "" || header.Get("Authorization") != "" {
		t.Fatal("wrong administrative header boundary")
	}
	ready = false
	if got := request("PUT", "/api/sync/content", "synthetic-device-key", false).Code; got != 503 {
		t.Fatal(got)
	}
	r := httptest.NewRequest("PUT", "/api/sync/content", nil)
	r.Header.Set("X-API-Token", "synthetic-device-key")
	r.ContentLength = bodyLimit + 1
	w := httptest.NewRecorder()
	h.ServeHTTP(w, r)
	if w.Code != 413 || len(seen) != 0 {
		t.Fatal("oversize request reached storage")
	}
}

func TestKeyCapAndVolumeGuard(t *testing.T) {
	a := strings.Repeat("a", 64)
	b := strings.Repeat("b", 64)
	c := strings.Repeat("c", 64)
	if keys, err := parseKeys(a + "," + b + "," + c); err != nil || len(keys) != 3 {
		t.Fatal(err)
	}
	for _, value := range []string{"not-a-hash", a + "," + a, a + "," + b + "," + c + "," + strings.Repeat("d", 64)} {
		if _, err := parseKeys(value); err == nil {
			t.Fatal("accepted invalid key set")
		}
	}
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, "config.toml"), []byte(config), 0600); err != nil || verifyConfig(filepath.Join(dir, "config.toml")) != nil {
		t.Fatal("valid config refused", err)
	}
	if err := os.WriteFile(filepath.Join(dir, "config.toml"), []byte(strings.Replace(config, "syncHistoryLimit = 3", "syncHistoryLimit = 20", 1)), 0600); err != nil || verifyConfig(filepath.Join(dir, "config.toml")) == nil {
		t.Fatal("changed limit accepted", err)
	}
	if !storageReady(dir) {
		t.Fatal("empty private volume blocked")
	}
	f, err := os.Create(filepath.Join(dir, "fixture.db"))
	if err != nil {
		t.Fatal(err)
	}
	if err = f.Truncate(storageLimit); err != nil {
		t.Fatal(err)
	}
	f.Close()
	if storageReady(dir) {
		t.Fatal("volume high-water mark accepted")
	}
}

// Exercise the pinned real relay, behind the actual TLS gateway (locally with
// a disposable certificate) and two independent invited libraries.
func TestRealRelayPilot(t *testing.T) {
	binary := os.Getenv("SYNCYOMI_FIXTURE")
	if binary == "" {
		t.Skip("set SYNCYOMI_FIXTURE to the pinned release binary")
	}
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	port := listener.Addr().(*net.TCPAddr).Port
	listener.Close()
	root := t.TempDir()
	fixtureConfig := strings.Replace(config, "port = 8282", fmt.Sprintf("port = %d", port), 1)
	if err = os.WriteFile(filepath.Join(root, "config.toml"), []byte(fixtureConfig), 0600); err != nil {
		t.Fatal(err)
	}
	cmd := exec.Command(binary, "--config", root)
	cmd.Env = append(os.Environ(), "GOMAXPROCS=1", "GOMEMLIMIT=300MiB")
	if err = cmd.Start(); err != nil {
		t.Fatal(err)
	}
	defer func() { _ = cmd.Process.Signal(os.Interrupt); _ = cmd.Wait() }()
	backend, _ := url.Parse(fmt.Sprintf("http://127.0.0.1:%d", port))
	adminPassword := "fixture-private-admin-password"
	admin := sha256.Sum256([]byte(adminPassword))
	gateway := httptest.NewTLSServer(handler(backend, admin, nil, func() bool { return true }))
	defer gateway.Close()
	client := gateway.Client()
	client.Jar, _ = cookiejar.New(nil)
	call := func(base, method, path, token string, body []byte, authenticated bool, extra map[string]string) (int, []byte, http.Header) {
		t.Helper()
		r, err := http.NewRequest(method, base+path, bytes.NewReader(body))
		if err != nil {
			t.Fatal(err)
		}
		if authenticated {
			r.SetBasicAuth("tsugi-admin", adminPassword)
		}
		if token != "" {
			r.Header.Set("X-API-Token", token)
		}
		for k, v := range extra {
			r.Header.Set(k, v)
		}
		res, err := client.Do(r)
		if err != nil {
			t.Fatal(err)
		}
		defer res.Body.Close()
		data, err := io.ReadAll(res.Body)
		if err != nil {
			t.Fatal(err)
		}
		return res.StatusCode, data, res.Header
	}
	healthy := false
	for i := 0; i < 80; i++ {
		if status, _, _ := call(gateway.URL, "GET", "/healthz/readiness", "", nil, false, nil); status == 200 {
			healthy = true
			break
		}
		time.Sleep(100 * time.Millisecond)
	}
	if !healthy {
		t.Fatal("real relay failed readiness")
	}
	if status, _, _ := call(gateway.URL, "POST", "/api/auth/onboard", "", nil, false, nil); status != 401 {
		t.Fatal("onboarding exposed")
	}
	login := []byte(`{"username":"fixture","password":"fixture-local-secret"}`)
	ct := map[string]string{"Content-Type": "application/json"}
	for _, path := range []string{"/api/auth/onboard", "/api/auth/login"} {
		if status, _, _ := call(gateway.URL, "POST", path, "", login, true, ct); status != 204 {
			t.Fatalf("%s returned %d", path, status)
		}
	}
	var keys []string
	for _, name := range []string{"fixture-a", "fixture-b"} {
		status, body, _ := call(gateway.URL, "POST", "/api/keys", "", []byte(fmt.Sprintf(`{"name":"%s","scopes":[]}`, name)), true, ct)
		if status != 201 {
			t.Fatal(status)
		}
		var response struct {
			Key string `json:"key"`
		}
		if err = json.Unmarshal(body, &response); err != nil || response.Key == "" {
			t.Fatal("no fixture key")
		}
		keys = append(keys, response.Key)
	}
	gateway.Close()
	gateway = httptest.NewTLSServer(handler(backend, admin, [][32]byte{sha256.Sum256([]byte(keys[0])), sha256.Sum256([]byte(keys[1]))}, func() bool { return true }))
	defer gateway.Close()
	client = gateway.Client()
	// One authored source, title and chapter. Protobuf exact page 8 (index 7).
	wire := []byte{0x0a, 0x21, 0x08, 0xb9, 0x60, 0x12, 0x02, '/', 'm', 0x1a, 0x07, 'F', 'i', 'x', 't', 'u', 'r', 'e', 0x82, 0x01, 0x0b, 0x0a, 0x02, '/', 'c', 0x12, 0x03, 'O', 'n', 'e', 0x30, 0x07, 0xa0, 0x06, 0x01}
	headers := map[string]string{"Content-Type": "application/octet-stream", "X-Device-ID": "phone-fixture"}
	if status, _, _ := call(gateway.URL, "PUT", "/api/sync/content", keys[0], wire, false, headers); status != 200 {
		t.Fatal("v1 write", status)
	}
	if status, got, _ := call(gateway.URL, "GET", "/api/sync/content", keys[0], nil, false, headers); status != 200 || !bytes.Equal(got, wire) {
		t.Fatal("v1 readback changed", status)
	}
	if status, _, _ := call(gateway.URL, "GET", "/api/sync/content", keys[1], nil, false, nil); status != 404 {
		t.Fatal("key isolation", status)
	}
	if status, _, _ := call(gateway.URL, "GET", "/api/keys", keys[0], nil, false, nil); status != 401 {
		t.Fatal("admin exposed", status)
	}
	if status, _, _ := call(gateway.URL, "GET", "/api/sync/v2/capabilities", keys[0], nil, false, nil); status != 200 {
		t.Fatal("v2 unavailable", status)
	}
	v2 := map[string]string{"Content-Type": "application/octet-stream", "X-Device-ID": "desktop-fixture", "X-Sync-Cursor": "0", "X-Sync-Full": "true"}
	if status, body, _ := call(gateway.URL, "POST", "/api/sync/v2/merge", keys[0], nil, false, v2); status != 200 || !bytes.Contains(body, []byte{0x30, 0x07}) {
		t.Fatal("exact page merge", status)
	}
	raw, err := os.ReadFile(filepath.Join(root, "config.toml"))
	if err != nil {
		t.Fatal(err)
	}
	// The service's persisted config must remain restart-compatible.
	cfg := filepath.Join(root, "restart-config-fixture.toml")
	replaced := strings.Replace(string(raw), fmt.Sprintf("port = %d", port), "port = 8282", 1)
	if err = os.WriteFile(cfg, []byte(replaced), 0600); err != nil {
		t.Fatal(err)
	}
	if err = verifyConfig(cfg); err != nil {
		t.Fatal("relay changed required configuration", err)
	}

}
