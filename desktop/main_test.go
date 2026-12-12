package main

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

const proof = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"

func TestOnlyCanonicalLoopbackOrigin(t *testing.T) {
	for _, url := range []string{"http://127.0.0.1:43180/", "http://user@127.0.0.1:123", "http://127.0.0.1:0", "http://127.0.0.1:99999", "http://localhost:43180", "https://127.0.0.1:43180", "http://127.0.0.1:43180?q=a"} {
		if (handshake{url, proof}).validate() == nil {
			t.Fatalf("accepted %q", url)
		}
	}
	if (handshake{"http://127.0.0.1:43180", strings.ToUpper(proof)}).validate() == nil {
		t.Fatal("accepted non-standard proof")
	}
}

func TestProofNeverUsesProxyOrRedirect(t *testing.T) {
	var forwarded atomic.Int32
	proxy := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { forwarded.Add(1) }))
	defer proxy.Close()
	t.Setenv("HTTP_PROXY", proxy.URL)
	for _, mode := range []string{"redirect", "mismatch", "ok"} {
		t.Run(mode, func(t *testing.T) {
			service := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				if r.Method != "GET" || r.RequestURI != "/_desktop/proof" || strings.Contains(fmt.Sprint(r.Header), proof) {
					t.Error("unexpected request")
				}
				switch mode {
				case "redirect":
					http.Redirect(w, r, proxy.URL, http.StatusTemporaryRedirect)
				case "mismatch":
					json.NewEncoder(w).Encode(map[string]string{"proof": strings.Repeat("0", 64)})
				default:
					json.NewEncoder(w).Encode(map[string]string{"proof": proof})
				}
			}))
			defer service.Close()
			if err := verify(context.Background(), handshake{service.URL, proof}); (err == nil) != (mode == "ok") {
				t.Fatalf("unexpected proof result: %v", err)
			}
		})
	}
	if forwarded.Load() != 0 {
		t.Fatal("redirect or proxy was contacted")
	}
}

func TestParentAndChild(t *testing.T) {
	if os.Getenv("SUPERA_TEST_LAUNCHER_CHILD") == "1" {
		fmt.Println(os.Getenv("SUPERA_TEST_LAUNCHER_READY"))
		io.Copy(io.Discard, os.Stdin)
		return
	}
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		json.NewEncoder(w).Encode(map[string]string{"proof": proof})
	}))
	defer server.Close()
	for _, match := range []bool{true, false} {
		msg := handshake{server.URL, proof}
		if !match {
			msg.Proof = strings.Repeat("a", 64)
		}
		ready, _ := json.Marshal(msg)
		cmd := exec.Command(os.Args[0], "-test.run=^TestParentAndChild$")
		cmd.Env = append(os.Environ(), "SUPERA_TEST_LAUNCHER_CHILD=1", "SUPERA_TEST_LAUNCHER_READY="+string(ready))
		ctx, cancel := context.WithTimeout(context.Background(), 8*time.Second)
		var opened string
		err := run(ctx, cmd, func(url string) error { opened = url; return nil }, strings.NewReader("\n"))
		cancel()
		if (err == nil) != match || (opened == server.URL) != match {
			t.Fatalf("incorrect launch: %q, error: %v", opened, err)
		}
		if cmd.ProcessState == nil || !cmd.ProcessState.Success() {
			t.Fatal("launcher failed to shut down its child cleanly")
		}
	}
}
