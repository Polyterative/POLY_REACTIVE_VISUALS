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
- PT2c Mode 6 effects are stateful/latching: starting one FX can keep its internal animation running after a later step or stopped transport unless the full 7-channel block is explicitly zeroed. Current sequencing treats blackout as a latched state too: the first inactive step sends one full zeroed block, then leaves those fixtures untouched until the next active step.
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

## Supervised DMX runtime

For day-to-day live DMX work, use the supervisor. It keeps the modular clock, bridge, and sequencer processes separate, but starts them from one command, labels their output, reports PIDs/restart counts, restarts unexpected exits, and owns shutdown on `q`, `SIGINT`, or `SIGTERM`.

```sh
pnpm dev:dmx:supervised
```

Runtime settings that used to live only in package script positional arguments are now in `config.dmx.json`, including:

- Ableton Link clock OSC output: `127.0.0.1:9101`
- OSC-to-DMX bridge: `127.0.0.1:9000`, `open-dmx-ftdi`, serial `B0011U7V`, currently trialing 38 FPS
- HSI fixture 3 at DMX address `015`, deterministic 8-step HSI sequence with all steps available for kick-envelope learning
- HSI fixture 3 also uses a DMX-rate render layer: 8 musical steps set the base HSI target, learned base intensity is scaled down for headroom, while kick/percussion OSC can move intensity inside each step, `/12` Atmospheres adds small brightness pressure jitter, and hue/saturation slew smoothly between step targets
- Mode 6 fixtures at bases `1,8`, currently testing identical step-1 and step-2 FX triggers plus probability-gated random steps
- Safety caps for bridge FPS and HSI/Mode 6 intensity

Supervisor terminal commands:

| Key | Action |
|---|---|
| `s` | Print stack status: child status, PID, restart count, uptime, and last log line |
| `h` | Print help |
| `q` | Cleanly stop all children |

For simulator-friendly validation without Ableton Link or DMX hardware output:

```sh
pnpm dev:dmx:supervised:dry
```

Validate the live and dry supervisor configs without starting child processes:

```sh
pnpm dmx:supervisor:check
```

Raw concurrently-based workflows are kept as examples: `pnpm example:dev:dmx:raw` and `pnpm example:dev:dmx:raw:dry`.

## Development watch workflow

For lower-level debugging, the individual watch scripts still run the TypeScript sources directly and restart when files change.

Run the supervised full live stack with Ableton Link clock output and the FTDI DMX bridge:

```sh
pnpm dev:dmx
```

This starts:

- `pnpm dev:clock:link` -> Ableton Link follower sending OSC clock to `127.0.0.1:9101`
- `pnpm dev:bridge:open-ftdi` -> OSC-to-DMX bridge on `127.0.0.1:9000`, using FTDI serial `B0011U7V`
- `pnpm dev:seq:hsi:clocked` -> clocked HSI sequencer for fixture 3 at DMX address `015`

Ableton Link transport is authoritative in this live stack: when Ableton is stopped, the sequencer does not advance light steps and sends a full Mode 6 blackout for fixtures 1 and 2 so latched PT2c system FX do not keep animating.
The live stack currently runs 8 light steps per 4/4 Ableton bar, so each step lands on an eighth-note division.
Fixture 3 keeps that 8-step musical structure, but the sequencer can render HSI continuously at the DMX frame budget. The step target provides the fixed/base color intent, while live OSC envelopes add short intensity movement inside the step before the bridge/native driver output the latest rendered DMX frame.

The supervisor can watch source and config files, then restart the full clock/bridge/sequencer stack after a debounced change. Live testing currently disables this watcher in `config.dmx.json` so file edits do not create surprise lighting restarts.

Startup cues are configurable with `startupCueMs`; live testing currently sets them to `0` so restarting the TUI does not inject a timed white flash before the OSC listener opens.

Mode 6 steps can be probability-gated for controlled variation. `mode6RandomSteps` maps step numbers to hit probability, and `mode6RandomEffects` supplies the effect pool used when a random step hits. For example, `4:0.2,5:0.2` means steps 4 and 5 stay black 80% of the time and choose a random effect 20% of the time.

For safe development without Ableton Link or DMX hardware output:

```sh
pnpm dev:dmx:dry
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

## Example Mode 6 commands

The one-off sender scripts live under `scripts/examples/` and are exposed as `example:*` package scripts. They are useful for fixture experiments, but the supervised runtime above is the current product path.

Send synchronized pulsing FX to both fixtures:

```sh
pnpm example:send:mode6:sync 127.0.0.1 9000 pulsing 0.01
```

Other available presets:

```sh
pnpm example:send:mode6:sync 127.0.0.1 9000 fire 0.03
pnpm example:send:mode6:sync 127.0.0.1 9000 partyLights 0.03
pnpm example:send:mode6:sequence 127.0.0.1 9000 3000 0.03 0.01
```

Send one fixture only:

```sh
pnpm example:send:mode6 127.0.0.1 9000 1 pulsing 0.03
pnpm example:send:mode6 127.0.0.1 9000 2 pulsing 0.03
```

For multi-fixture FX, prefer `example:send:mode6:sync`; it sends fixtures 1 and 2 in one `/dmx/setmany` update so their internal FX engines start together.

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

The sequencer can also learn a persistent kick-envelope component from OSC. `/1` is forwarded by the bridge to `/kick`; the sequencer still uses that value as live brightness scaling, and `--kick-memory-rate` additionally blends the last loop's sampled kick values into the stored step intensities on each downbeat:

```sh
pnpm seq:hsi:clocked 127.0.0.1 9101 127.0.0.1 9000 15 8 0.10 200 47 --kick-memory-rate 0.18
```

`--kick-memory-rate 0` disables learning. Higher values migrate faster to the current kick pattern; lower values retain more history. Quiet envelope values can learn true black.

In memory mode, learned HSI steps start at black, and Mode 6 intensity can either follow the learned step level or use fixed intensity with `--mode6-memory-rate 0`. Envelope stale carry is optional: `--kick-silence-ms 0` disables cross-step carry so only values received during the current step are sampled, while a positive value keeps the last envelope valid for that many milliseconds. Envelope sampling can be `peak`, `latest`, or `average`; live testing uses `average` so dense OSC streams do not pin every step to peak brightness. `--intensity-normalize` expands each loop's sampled source back across the configured intensity range, preserving contrast when average samples top out below 1.0.

`/5` is forwarded to `/percussion` for a combined hats/percussion group. The sequencer peak-holds fast percussion values between clock steps, alternates learned intensity focus between kick and percussion every 4 beats, and adds a live transient accent so very fast hats can still be visible immediately:

```sh
pnpm seq:hsi:clocked 127.0.0.1 9101 127.0.0.1 9000 15 8 0.10 200 47 --kick-memory-rate 0.40 --kick-sample-mode average --percussion-address /percussion --percussion-silence-ms 0 --percussion-sample-mode average --percussion-accent-amount 0.25 --percussion-accent-decay 0.35 --intensity-source-switch-beats 4 --intensity-source-blend-rate 1.00 --intensity-normalize
```

Additional LiveGrabber sources can now feed the energy and movement layer. `/9` is forwarded to `/source/bass`, where it adds low-end weight to the live energy score, contributes to learned step intensity, and can lift Mode 6 accent intensity. `/11` is forwarded to `/source/lead`, where it contributes to energy/density/brightness and adds loop-learned hue/saturation movement:

```sh
pnpm seq:hsi:clocked 127.0.0.1 9101 127.0.0.1 9000 15 8 0.10 200 47 --bass-address /source/bass --bass-intensity-amount 0.30 --lead-address /source/lead --lead-hue-amount 0.12 --lead-saturation-amount 0.12
```

Master split-spectrum followers can be sent as `/13`, `/14`, and `/15`. The bridge forwards them to `/master/low`, `/master/mid`, and `/master/high`; low reinforces pulse/weight, mid reinforces density/harmonic energy, and high reinforces brightness/lead-like live motion:

```text
/13 -> /master/low
/14 -> /master/mid
/15 -> /master/high
```

The sequencer also has a first parameter-lock prototype: `/5` loop energy rotates the hue of step 1 once per 8-step loop. Locks target the base parameter value plus an offset so they do not drift indefinitely. This is modeled as an array of per-step locks so more instrument-to-step mappings can be added later, similar to Elektron-style parameter locks:

```sh
pnpm seq:hsi:clocked 127.0.0.1 9101 127.0.0.1 9000 15 8 0.10 200 47 --percussion-step-one-hue-lock-amount 0.12 --parameter-lock-memory-rate 0.50
```

The same loop-learning path can merge additional control streams into other light dimensions. `/L1` is forwarded to `/lfo/1`; with `--lfo-hue-amount 0.30`, the sequencer samples that normalized LFO per step and converges hue around the base color by up to 30% of the DMX hue wheel:

```sh
pnpm seq:hsi:clocked 127.0.0.1 9101 127.0.0.1 9000 15 8 0.10 200 47 --kick-memory-rate 0.18 --lfo-address /lfo/1 --lfo-hue-amount 0.30 --lfo-hue-memory-rate 0.18
```

If `/L1` stops arriving and `--lfo-silence-ms` is positive, it returns to the neutral midpoint after that many milliseconds. `--lfo-silence-ms 0` disables that stale timeout for live testing.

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
pnpm example:send:scene 127.0.0.1 9000 1 idle
```

Black out fixture 1:

```sh
pnpm example:send:scene 127.0.0.1 9000 1 blackout
```

Direct raw DMX is also available:

```sh
pnpm example:send:test 127.0.0.1 9000 /dmx/channel 1 8
pnpm example:send:range 127.0.0.1 9000 1 512 0
```

## Legacy Mode 1 tests

Mode 1, `CCT & RGB` / 10 channels, worked for static colors but was not good for smooth animation. Use it only for basic CCT/RGB tests.

Start the bridge with the Mode 1 config:

```sh
pnpm start:open-ftdi -- --serial B0011U7V --config config.mode1.example.json
```

Then:

```sh
pnpm example:send:scene 127.0.0.1 9000 1 white
pnpm example:send:scene 127.0.0.1 9000 1 red
pnpm example:send:fade 127.0.0.1 9000 1 red green 3000 30 hsv idle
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
