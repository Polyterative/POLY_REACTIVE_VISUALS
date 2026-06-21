# OSC to DMX Bridge PoC

Proof of concept command-line bridge for controlling amaran PT2c fixtures from OSC through an Enttec Open DMX USB interface.

The working hardware path is:

```text
OSC sender -> Node bridge -> native libftdi helper -> Enttec Open DMX USB -> DMX fixtures
```

## Current recommendation

Use **amaran PT Mode 6: System FX, 7 channels** for internal fixture animation tests, and **Mode 5: HSI, 6 channels** for externally clocked color sequencing.

Reasons:

- Enttec Open DMX USB is stable around 30 Hz, which is limited for custom per-frame animation.
- PT2c built-in FX are smoother than manually crossfading RGB values over DMX.
- Two Mode 6 fixtures can be synchronized when both 7-channel blocks are sent in one atomic `/dmx/setmany` update.
- A third Mode 5 HSI fixture can be driven as a clocked sequencer voice from Ableton Link via OSC.

Current fixture layout:

| Fixture | DMX address | DMX channels | Profile |
|---|---:|---:|---|
| PT2c 1 | `001` | `1-7` | Mode 6 System FX |
| PT2c 2 | `008` | `8-14` | Mode 6 System FX |
| PT2c 3 | `015` | `15-20` | Mode 5 HSI |

Keep test intensity low. The preferred ready/idle state is pulsing white at `0.01` / 1%, so the fixtures show that DMX is alive without being bright.

## Install

```sh
cd dmx-bridge
pnpm install
pnpm typecheck
```

The CLI scripts are authored in TypeScript and run from `dist/`; package scripts build automatically before starting.

## Development watch workflow

For day-to-day MX/DMX work, use the watch scripts instead of manually rebuilding after every edit. They run the TypeScript sources directly and restart when files change.

Run the full live stack with Ableton Link clock output and the FTDI DMX bridge:

```sh
pnpm dev:mx
```

This starts:

- `pnpm dev:clock:link` -> Ableton Link follower sending OSC clock to `127.0.0.1:9101`
- `pnpm dev:bridge:open-ftdi` -> OSC-to-DMX bridge on `127.0.0.1:9000`, using FTDI serial `B0011U7V`
- `pnpm dev:seq:hsi:clocked` -> clocked HSI sequencer for fixture 3 at DMX address `015`

Ableton Link transport is authoritative in this live stack: when Ableton is stopped, the sequencer holds the current DMX state and does not advance light steps.
The live stack currently runs 8 light steps per 4/4 Ableton bar, so each step lands on an eighth-note division. Steps 2, 4, 6, and 8 are black/silent steps.

All three processes run through `tsx watch`, so TypeScript source edits restart the affected process automatically without a manual rebuild/restart.

On every bridge startup or watch restart, the DMX bridge first shows a one-second white startup cue before it opens the OSC listener. This makes restarts visible on the fixtures and prevents clock/sequencer events from immediately hiding the restart.

For safe development without Ableton Link or DMX hardware output:

```sh
pnpm dev:mx:dry
```

Individual watch commands are also available:

```sh
pnpm dev:clock:link
pnpm dev:clock:internal
pnpm dev:bridge:open-ftdi
pnpm dev:bridge:dry
```

On macOS, install native dependencies for the QLC+-style libftdi path:

```sh
brew install pkg-config libftdi
cd native
make
cd ..
```

List the Enttec/FTDI device:

```sh
native/open-dmx-ftdi --list
```

Expected device from the successful test session:

```text
manufacturer="FTDI" product="FT232R USB UART" serial="B0011U7V"
```

## Start the working bridge

```sh
pnpm start:open-ftdi -- --serial B0011U7V
```

This starts an OSC server on `127.0.0.1:9000` and a native FTDI DMX sender at 30 FPS.

When started from an interactive terminal, the bridge shows a compact terminal dashboard with OSC host/port, DMX universe, driver, device, status, uptime, recent logs, and a fixture-oriented text view. For Mode 6 fixtures, each fixture line shows the DMX channel block, intensity bar, effect name, run/loop state, and raw FX parameters.

Dashboard keys:

| Key | Action |
|---|---|
| `i` | Set both Mode 6 fixtures to the safe ready state: pulsing white at 1% |
| `b` | Blackout all DMX channels |
| `r` | Restart the DMX output helper and restore the last non-zero DMX state |
| `q` | Quit the bridge |
| `h` | Print the key reference into the dashboard log |

For headless/systemd-style runs or plain logs, disable the dashboard:

```sh
pnpm start:open-ftdi -- --serial B0011U7V --no-ui
```

## Mode 6 commands

Send synchronized pulsing FX to both fixtures:

```sh
pnpm send:mode6:sync 127.0.0.1 9000 pulsing 0.01
```

Other available presets:

```sh
pnpm send:mode6:sync 127.0.0.1 9000 fire 0.03
pnpm send:mode6:sync 127.0.0.1 9000 partyLights 0.03
pnpm send:mode6:sequence 127.0.0.1 9000 3000 0.03 0.01
```

Send one fixture only:

```sh
pnpm send:mode6 127.0.0.1 9000 1 pulsing 0.03
pnpm send:mode6 127.0.0.1 9000 2 pulsing 0.03
```

For multi-fixture FX, prefer `send:mode6:sync`; it sends fixtures 1 and 2 in one `/dmx/setmany` update so their internal FX engines start together.

## Modular Ableton Link clocking

The bridge stays modular: Ableton Link is not embedded in the DMX output process. Instead, run a separate Link-to-OSC clock process and a separate clocked sequencer.

```text
Ableton Link network
  -> scripts/link-clock-to-osc.ts
  -> OSC /clock/step on 127.0.0.1:9101
  -> scripts/clocked-hsi-sequencer.ts
  -> OSC /dmx/setmany on 127.0.0.1:9000
  -> DMX bridge
```

Start the DMX bridge first:

```sh
pnpm start:open-ftdi -- --serial B0011U7V --fps 30 --no-ui
```

Then start the clocked HSI sequencer for the third fixture in Mode 5 HSI at address `015`:

```sh
pnpm seq:hsi:clocked 127.0.0.1 9101 127.0.0.1 9000 15 4 0.03 200 0
```

In another terminal, start Ableton Link clock output:

```sh
pnpm clock:link 127.0.0.1 9101 130 4
```

In Link mode, the clock process behaves as a follower: it enables Link and play-state sync, but does not set `link.bpm`. The `130` argument is only a fallback BPM if the native callback does not provide one. Ableton's Link BPM/phase/play-state are forwarded as OSC.

By default, the sequencer respects Link transport. When Ableton sends `play=off`, the sequencer holds the current light state and does not advance steps. When Ableton starts playback again, the sequencer waits for Link step 1 / the downbeat before sending its first DMX step, so the light pattern starts on beat 1. For latency or phase testing independent of transport, append `--ignore-play` to the sequencer command.

The clocked HSI sequencer keeps the last step of each 4-step bar white, so beat 4 resolves to white before the next downbeat.

For testing without Ableton Link, use the internal fallback clock:

```sh
pnpm clock:internal
```

The `/clock/step` OSC payload is:

```text
/clock/step stepIndex stepCount beat bar bpm playState
```

`abletonlink` is an optional native dependency. If it fails to load, run `pnpm rebuild abletonlink`; the internal clock mode does not require Link.

Current local finding: the `abletonlink` addon builds, follows Ableton Link BPM/phase, and reports play/stop state on Node.js 24. In this environment it can still abort during shutdown, so treat the Link clock process as a PoC component until the native binding is verified with a stable Node version or patched binding.

## Safety commands

Set fixture 1 to a low idle level:

```sh
pnpm send:scene 127.0.0.1 9000 1 idle
```

Black out fixture 1:

```sh
pnpm send:scene 127.0.0.1 9000 1 blackout
```

Direct raw DMX is also available:

```sh
pnpm send:test 127.0.0.1 9000 /dmx/channel 1 8
pnpm send:range 127.0.0.1 9000 1 512 0
```

## Legacy Mode 1 tests

Mode 1, `CCT & RGB` / 10 channels, worked for static colors but was not good for smooth animation. Use it only for basic CCT/RGB tests.

Start the bridge with the Mode 1 config:

```sh
pnpm start:open-ftdi -- --serial B0011U7V --config config.mode1.example.json
```

Then:

```sh
pnpm send:scene 127.0.0.1 9000 1 white
pnpm send:scene 127.0.0.1 9000 1 red
pnpm send:fade 127.0.0.1 9000 1 red green 3000 30 hsv idle
```

Known Mode 1 issue: direct RGB or HSV crossfades can produce visible brightness changes and zig-zagging. The fixture is stable, but perceptual brightness is not smooth enough for the desired animation look.

## Driver findings

The packaged `dmx` Open DMX USB driver and the Node `serialport` raw driver did not produce reliable output on this Mac.

QLC+ works because, on macOS, it uses libftdi/libusb instead of a normal serial-port abstraction for Enttec Open DMX USB. This PoC follows that approach with:

- `native/open-dmx-ftdi.c`
- `src/open-dmx-ftdi-driver.ts`
- `pnpm start:open-ftdi`

The Enttec Open DMX USB requires the host process to continuously generate the DMX stream. If the bridge stops, the DMX signal stops.

## Portability goal

Keep future bridge code Linux-compatible whenever possible. The intended live target is a Raspberry Pi or small Linux mini PC running Node.js, pnpm, and libftdi/libusb.

Avoid macOS-only APIs in the bridge core. A future Raspberry Pi deployment should be able to run the same OSC bridge and native FTDI helper with standard Linux development packages.
