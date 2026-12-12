# SuperA for Windows and Linux

[中文](#中文版) · [Source and issue tracker](https://github.com/younfor/supera)

SuperA opens the same web workspace in a desktop window using your installed browser. Each archive includes a native launcher, the UI, the Node server and its production JavaScript dependencies. Choose `amd64` for Intel/AMD 64-bit or `arm64` for 64-bit ARM.

## Run a package

1. On Linux, install **Node.js 22+**, [herdr-core](https://github.com/herdrdev/herdr-core) as `hc`, and your preferred agent CLIs. On Windows install these **inside one WSL 2 Linux distribution**. Use a non-root account. Check `node --version` and `hc --version`. If needed, place the Linux `herdr-core` executable at `~/.local/bin/hc`.
2. Extract the entire archive. Keep the executable beside the `app` directory.
   - **Windows** — extract to a local drive and double-click `SuperA.exe`. The Windows launcher uses `wsl.exe`, Linux `/usr/bin/wslpath` and WSL localhost forwarding. It launches Edge or Chrome in app mode and falls back to your default browser. The PTYs, paths, credentials and sessions live in Linux. A Windows-only CLI installation is insufficient.
   - **Linux** — run `./SuperA.sh` in the extracted folder or run `./SuperA` from a terminal. Chromium, Chrome or Edge opens an app window. Other desktop environments use `xdg-open`. If no window appears, use the displayed address.
3. Keep the console open. Press **Enter** or **Ctrl+C** to stop the local service. Closing only the browser leaves the service available for reconnection. Existing native sessions stay with herdr-core.

## Workspace and startup

The server uses the Linux home directory for new tasks unless `SUPERA_WORKDIR` is set. It uses `SUPERA_HOME` or `${XDG_STATE_HOME:-~/.local/state}/supera` for workspace state. Keep that directory on the Linux filesystem with owner-only permissions. Use the same distribution, account and state directory to see existing sessions. Stop other SuperA services writing that workspace first. To use a second browser, open the address printed by the same launcher.

The default is `127.0.0.1:43180`, with a system-assigned port if occupied. The launcher checks a fresh identity value against the child service before opening the browser. It never follows a redirect to another listener. For a Windows port conflict, pass `SUPERA_PORT=0` to the Linux process. Browser preferences are specific to the origin, including the port. The launcher does not enable LAN sharing.

**Windows configuration** — non-interactive WSL may have a different PATH from your terminal. Check `wsl.exe --exec node --version` in PowerShell. Set `SUPERA_WSL_DISTRO` to choose a distribution and `SUPERA_WSL_NODE` for an absolute Linux Node path. To pass a custom workspace or CLI path, use Linux paths and add the relevant names to WSLENV. For example, in a PowerShell window opened in the extracted folder:

```powershell
$env:SUPERA_WSL_DISTRO = 'Ubuntu'
$linuxHome = (wsl.exe -d $env:SUPERA_WSL_DISTRO --exec printenv HOME).Trim()
$env:SUPERA_HOME = "$linuxHome/.local/state/supera"
$env:WSLENV = (@($env:WSLENV, 'SUPERA_HOME/u') -ne '') -join ':'
.\SuperA.exe
```

## Build from source

Run `npm ci` at the repository root. Source launchers use Go 1.22+ on the host. Run `desktop/run.sh` on Linux or `desktop\run.cmd` on Windows. A Windows source checkout must be accessible to WSL. Prebuilt packages do not require Go or npm.

On Linux or macOS with Bash, Go 1.22+, Node.js 22+, npm, tar and zip:

```sh
(cd desktop && go test ./... && go vet ./...)
node --test desktop/host.test.mjs
bash desktop/build.sh
```

The build stages locked dependencies with npm, compiles four launchers without CGO and writes ZIP and tar.gz packages into `desktop/dist/`. An optional first argument selects the output directory. Cross-compilation alone does not verify the target OS, WSL forwarding or browser integration. Packages are unsigned.

## 中文版

**Windows** 请先准备 WSL 2，在同一 Linux 发行版中安装 Node.js 22 或更高版本、`hc` 和日常使用的智能体命令行工具。把 ZIP 完整解压到 Windows 本地磁盘，双击 `SuperA.exe`。默认使用 Edge 应用窗口，终端、登录状态和文件路径来自 WSL。首次使用可在 PowerShell 运行 `wsl.exe --exec node --version` 检查环境。自选发行版和工作区的配置见上方示例。

**Linux** 需要 Node.js 22 或更高版本、`hc` 和已安装的浏览器。解压后运行 `./SuperA.sh`，也可以在终端运行 `./SuperA`。优先使用系统已有的 Chromium 系浏览器，其他浏览器通过 `xdg-open` 打开。

默认从 Linux 用户主目录新建任务。沿用原来的 Linux 用户、发行版和 `SUPERA_HOME` 可以打开已有工作区。状态目录需放在 Linux 文件系统中并由当前用户独占。避免多个服务同时写入同一工作区。需要同时在浏览器中查看时，请打开启动窗口里显示的本机地址。

关闭浏览器后服务仍在运行。在启动窗口按 **Enter** 或 **Ctrl+C** 可停止本地服务，原生终端会话继续保留。安装包不含 Node、浏览器或 `hc`，也不会开启手机共享。
