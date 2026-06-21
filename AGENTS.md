# Repository workflow guidance

- Work in the currently open local repository checkout and branch by default.
- Do not create or use separate worktrees or child worktree sessions unless the user explicitly asks for that.
- If orchestration is requested, prefer coordinating work in the active branch/session when possible; ask before spawning separate worktrees.

## DMX/MX bridge runbook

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

When the user asks to start the DMX/MX server, always start the full TypeScript watch workflow rather than the bridge alone. The live server must include the OSC-to-DMX bridge, the Ableton Link clock watcher, and the tablet UI stack.

```sh
cd dmx-bridge
pnpm dev:mx
```

This starts:

- Ableton Link clock watcher: `pnpm dev:clock:link`
- OSC-to-DMX bridge watcher: `pnpm dev:bridge:open-ftdi`
- OSC bridge listener: `127.0.0.1:9000`
- Link clock OSC output: `127.0.0.1:9101`
- FTDI serial: `B0011U7V`

Also start the tablet-facing UI and websocket bridge:

```sh
cd osc-server
npm start

cd ..
yarn start --host 0.0.0.0
```

This starts:

- OSC websocket bridge for the tablet UI: `http://localhost:8081`
- Angular tablet/control UI: `http://localhost:4200`

For safe development without DMX hardware output:

```sh
cd dmx-bridge
pnpm dev:mx:dry
```

If starting the stack from an agent as a detached process, write logs to a file so failures are visible:

```sh
cd dmx-bridge
nohup pnpm dev:mx > /tmp/dmx-dev-mx.log 2>&1 &
tail -f /tmp/dmx-dev-mx.log
```

Useful verification commands:

```sh
ps -ax -o pid,ppid,command | grep -E 'dev:mx|concurrently|tsx.*(index|link-clock)|open-dmx-ftdi|src/index\.ts|link-clock-to-osc\.ts' | grep -v grep
lsof -nP -iUDP:9000 2>/dev/null
lsof -nP -iTCP:8081 -sTCP:LISTEN 2>/dev/null
lsof -nP -iTCP:4200 -sTCP:LISTEN 2>/dev/null
tail -80 /tmp/dmx-dev-mx.log
```

Healthy bridge log lines include:

```text
[bridge] OSC listening on 127.0.0.1:9000
[bridge] DMX universe "main" using driver "open-dmx-ftdi"
```

### Sequencer/light test

With `pnpm dev:mx` running, start the clocked HSI sequencer for fixture 3 at DMX address `015`:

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
kill <pnpm-dev-mx-pid> <concurrently-pid> <tsx-pid> <node-runtime-pid> <open-dmx-ftdi-pid>
```

### Validation before committing bridge changes

```sh
cd dmx-bridge
pnpm typecheck
pnpm build
```

The Angular app can still be validated from the repository root with:

```sh
yarn build
```
