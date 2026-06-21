# Repository workflow guidance

- Work in the currently open local repository checkout and branch by default.
- Do not create or use separate worktrees or child worktree sessions unless the user explicitly asks for that.
- If orchestration is requested, prefer coordinating work in the active branch/session when possible; ask before spawning separate worktrees.
- Never add a `Co-authored-by: Copilot` trailer to commits in this repository.

## DMX bridge runbook

The active DMX bridge lives in `dmx-bridge/`. It controls the Enttec Open DMX USB interface through the native FTDI helper and receives OSC on `127.0.0.1:9000`.

### One-time/native setup

```sh
cd dmx-bridge
pnpm install
pnpm typecheck
pnpm build

cd native
make
./open-dmx-ftdi --list
cd ..
```

Expected FTDI device:

```text
manufacturer="FTDI" product="FT232R USB UART" serial="B0011U7V"
```

The native helper binary is generated at `dmx-bridge/native/open-dmx-ftdi` and is intentionally ignored by git.

### Development live stack

When the user asks to start the DMX server, prefer the supervised TypeScript runtime rather than the bridge alone. The DMX supervisor starts the OSC-to-DMX bridge, the Ableton Link clock watcher, and the clocked sequencer, while reporting child PIDs, restart counts, ports, serial, and recent logs.

```sh
cd dmx-bridge
pnpm dev:dmx:supervised
```

This starts:

- Ableton Link clock watcher: `pnpm dev:clock:link`
- OSC-to-DMX bridge watcher: `pnpm dev:bridge:open-ftdi`
- Clocked HSI/Mode 6 sequencer watcher: `pnpm dev:seq:hsi:clocked`
- OSC bridge listener: `127.0.0.1:9000`
- Link clock OSC output: `127.0.0.1:9101`
- FTDI serial: `B0011U7V`
- Live runtime config: `dmx-bridge/config.dmx.json`

The legacy concurrently command remains available if the supervisor itself is being debugged:

```sh
cd dmx-bridge
pnpm example:dev:dmx:raw
```

For safe development without DMX hardware output:

```sh
cd dmx-bridge
pnpm dev:dmx:supervised:dry
```

If starting the stack from an agent as a detached process, write logs to a file so failures are visible:

```sh
cd dmx-bridge
mkdir -p logs
nohup pnpm dev:dmx:supervised > logs/dmx-dev-dmx.log 2>&1 &
tail -f logs/dmx-dev-dmx.log
```

Useful verification commands:

```sh
ps -ax -o pid,ppid,command | grep -E 'dmx-supervisor|dev:dmx|concurrently|tsx.*(index|link-clock|clocked-hsi)|open-dmx-ftdi|src/index\.ts|link-clock-to-osc\.ts|clocked-hsi-sequencer\.ts' | grep -v grep
lsof -nP -iUDP:9000 2>/dev/null
lsof -nP -iTCP:8081 -sTCP:LISTEN 2>/dev/null
lsof -nP -iTCP:4200 -sTCP:LISTEN 2>/dev/null
tail -80 logs/dmx-dev-dmx.log
```

Healthy bridge log lines include:

```text
[bridge] OSC listening on 127.0.0.1:9000
[bridge] DMX universe "main" using driver "open-dmx-ftdi"
```

### Sequencer/light test

With `pnpm dev:dmx:supervised` running, the clocked HSI sequencer for fixture 3 at DMX address `015` is already supervised. For manual sequencer-only testing:

```sh
cd dmx-bridge
pnpm seq:hsi:clocked 127.0.0.1 9101 127.0.0.1 9000 15 4 0.20 200 0 --ignore-play
```

Use `--ignore-play` when Ableton Link transport is stopped but you still want visible light changes.

Successful output appears in the bridge log as `/dmx/setmany` updates on channels `15-20`, for example:

```text
[bridge] /dmx/setmany [15,...,20,...] -> {"15":...,"20":...}
```

### Process cleanup

When replacing a running stack, kill only the specific PIDs from the verification command. Do not use `pkill` or `killall`.

Example:

```sh
kill <pnpm-dev-dmx-pid> <concurrently-pid> <tsx-pid> <node-runtime-pid> <open-dmx-ftdi-pid>
```

### Validation before committing bridge changes

```sh
cd dmx-bridge
pnpm dmx:supervisor:check
pnpm typecheck
pnpm build
```

The Angular app can still be validated from the repository root with:

```sh
yarn build
```
