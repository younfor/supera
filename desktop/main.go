// The native launcher owns the Node child's lifetime. No browser engine,
// terminal emulator, chat database or account credentials are bundled here.
package main

import (
	"bufio"
	"context"
	"crypto/subtle"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"os/exec"
	"os/signal"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"syscall"
	"time"
)

type handshake struct {
	URL   string
	Proof string
}

func (h handshake) validate() error {
	port, err := strconv.ParseUint(strings.TrimPrefix(h.URL, "http://127.0.0.1:"), 10, 16)
	proof, bad := hex.DecodeString(h.Proof)
	if err != nil || port == 0 || h.URL != fmt.Sprintf("http://127.0.0.1:%d", port) ||
		bad != nil || len(proof) != 32 || strings.ToLower(h.Proof) != h.Proof {
		return errors.New("invalid SuperA startup message")
	}
	return nil
}

// A Windows listener might already own the port allocated inside WSL.
// Read the per-launch proof from the expected origin before opening it.
// Never send the private pipe's copy to a listener, proxy or redirect.
func verify(ctx context.Context, h handshake) error {
	if err := h.validate(); err != nil {
		return err
	}
	client := &http.Client{
		Transport:     &http.Transport{DisableKeepAlives: true, DisableCompression: true},
		Timeout:       time.Second,
		CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
	}
	ctx, cancel := context.WithTimeout(ctx, 8*time.Second)
	defer cancel()
	for {
		req, err := http.NewRequestWithContext(ctx, http.MethodGet, h.URL+"/_desktop/proof", nil)
		if err != nil {
			return err
		}
		res, err := client.Do(req)
		if err == nil {
			body, err := io.ReadAll(io.LimitReader(res.Body, 512))
			res.Body.Close()
			var reply struct{ Proof string }
			if err != nil || res.StatusCode != http.StatusOK || len(body) >= 512 || json.Unmarshal(body, &reply) != nil ||
				subtle.ConstantTimeCompare([]byte(reply.Proof), []byte(h.Proof)) != 1 {
				return errors.New("another application answered on this port. Try SUPERA_PORT=0")
			}
			return nil
		}
		// WSL localhost forwarding can take a moment to become available.
		select {
		case <-ctx.Done():
			return errors.New("local service unavailable. On Windows, check WSL 2 localhost forwarding")
		case <-time.After(150 * time.Millisecond):
		}
	}
}

func script(source bool) (string, error) {
	if source {
		return filepath.Abs("host.mjs")
	}
	path, err := os.Executable()
	if err != nil {
		return "", err
	}
	return filepath.Join(filepath.Dir(path), "app", "desktop", "host.mjs"), nil
}

func wslCommand(ctx context.Context, host string) (*exec.Cmd, error) {
	system := filepath.Join(os.Getenv("SystemRoot"), "System32", "wsl.exe")
	args := []string{}
	if distro := os.Getenv("SUPERA_WSL_DISTRO"); distro != "" {
		args = append(args, "--distribution", distro)
	}
	args = append(args, "--exec")
	// wslpath respects a distribution's custom mount points. Keep all paths
	// out of shell strings, including paths with spaces and punctuation.
	data, err := exec.CommandContext(ctx, system, append(args, "/usr/bin/wslpath", "-a", "-u", host)...).Output()
	if err != nil {
		return nil, errors.New("cannot translate path in WSL. Check your WSL 2 distribution and extract to a local drive")
	}
	path := strings.TrimRight(string(data), "\r\n")
	if !strings.HasPrefix(path, "/") || strings.ContainsAny(path, "\r\n\x00") {
		return nil, errors.New("invalid WSL path")
	}
	node := os.Getenv("SUPERA_WSL_NODE")
	if node == "" {
		node = "node"
	}
	return exec.Command(system, append(args, node, path)...), nil
}

func hostCommand(ctx context.Context, source bool) (*exec.Cmd, error) {
	path, err := script(source)
	if err != nil {
		return nil, err
	}
	if info, err := os.Stat(path); err != nil || !info.Mode().IsRegular() {
		return nil, errors.New("missing app/desktop/host.mjs. Extract the entire SuperA archive")
	}
	switch runtime.GOOS {
	case "windows":
		return wslCommand(ctx, path)
	case "linux":
		return exec.Command("node", path), nil
	default:
		return nil, errors.New("this launcher targets Windows and Linux. See docs/mac.md for the Mac app")
	}
}

func openBrowser(url string) error {
	var cmd *exec.Cmd
	if runtime.GOOS == "windows" {
		for _, browser := range []string{"Microsoft/Edge/Application/msedge.exe", "Google/Chrome/Application/chrome.exe"} {
			for _, key := range []string{"ProgramFiles(x86)", "ProgramFiles", "LocalAppData"} {
				dir := os.Getenv(key)
				if dir == "" {
					continue
				}
				path := filepath.Join(dir, filepath.FromSlash(browser))
				if info, err := os.Stat(path); err == nil && info.Mode().IsRegular() {
					cmd = exec.Command(path, "--app="+url)
					break
				}
			}
			if cmd != nil {
				break
			}
		}
		if cmd == nil {
			cmd = exec.Command(filepath.Join(os.Getenv("SystemRoot"), "System32", "rundll32.exe"), "url.dll,FileProtocolHandler", url)
		}
	} else {
		for _, browser := range []string{"chromium", "chromium-browser", "google-chrome", "google-chrome-stable", "microsoft-edge"} {
			if path, err := exec.LookPath(browser); err == nil {
				cmd = exec.Command(path, "--app="+url)
				break
			}
		}
		if cmd == nil {
			cmd = exec.Command("xdg-open", url)
		}
	}
	if err := cmd.Start(); err != nil {
		return err
	}
	go cmd.Wait()
	return nil
}

// Close the private pipe on every exit path. Do not stop the user's hc
// daemon or a shared browser process when the launcher exits.
func run(ctx context.Context, cmd *exec.Cmd, launch func(string) error, in io.Reader) error {
	input, err := cmd.StdinPipe()
	if err != nil {
		return err
	}
	output, err := cmd.StdoutPipe()
	if err != nil {
		return err
	}
	cmd.Stderr = os.Stderr
	if err = cmd.Start(); err != nil {
		return err
	}
	ready := make(chan handshake, 1)
	done := make(chan error, 1)
	go func() {
		scanner := bufio.NewScanner(output)
		var h handshake
		if scanner.Scan() && json.Unmarshal(scanner.Bytes(), &h) == nil {
			ready <- h
		}
		close(ready)
		for scanner.Scan() {
		}
		done <- cmd.Wait()
		close(done)
	}()
	defer func() {
		input.Close()
		select {
		case <-done:
		case <-time.After(5 * time.Second):
			cmd.Process.Kill()
			<-done
		}
	}()
	select {
	case h, ok := <-ready:
		if !ok {
			return errors.New("service startup failed. Check Linux Node.js 22+, hc and the workspace directory")
		}
		if err := verify(ctx, h); err != nil {
			return err
		}
		if ctx.Err() != nil {
			return nil
		}
		fmt.Println("SuperA  " + h.URL)
		if err := launch(h.URL); err != nil {
			fmt.Fprintln(os.Stderr, "Open the address above in your browser:", err)
		}
	case <-ctx.Done():
		return nil
	case <-time.After(45 * time.Second):
		return errors.New("timed out waiting for SuperA")
	}
	fmt.Println("Keep this window open. Press Enter or Ctrl+C to stop the local service.")
	stop := make(chan struct{})
	go func() { bufio.NewReader(in).ReadString('\n'); close(stop) }()
	select {
	case <-ctx.Done():
		return nil
	case <-stop:
		return nil
	case err := <-done:
		if err != nil {
			return err
		}
		return errors.New("the local service stopped")
	}
}

func main() {
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	source := len(os.Args) == 2 && os.Args[1] == "--source"
	cmd, err := hostCommand(ctx, source)
	if err == nil {
		err = run(ctx, cmd, openBrowser, os.Stdin)
	}
	if err != nil && ctx.Err() == nil {
		fmt.Fprintln(os.Stderr, "SuperA:", err)
		if runtime.GOOS == "windows" {
			fmt.Println("Press Enter to close.")
			bufio.NewReader(os.Stdin).ReadString('\n')
		}
		os.Exit(1)
	}
}
