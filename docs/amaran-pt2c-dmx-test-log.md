# amaran PT2c DMX Bridge Test Log

## Hardware

- Controller: Enttec Open DMX USB, blue FTDI-based interface
- Detected FTDI serial: `B0011U7V`
- Fixtures: three amaran PT2c tubes
- Successful physical chain: Mac -> Enttec Open DMX USB -> PT2c fixtures over DMX

## Software stack that worked

The successful path was:

```text
OSC -> Node bridge -> native libftdi helper -> Enttec Open DMX USB -> PT2c
```

The bridge listens on OSC UDP `127.0.0.1:9000`.

The native helper is `dmx-bridge/native/open-dmx-ftdi.c`. It mirrors the important QLC+ behavior:

- opens the FTDI device by serial number
- sets line properties to DMX-compatible `250000` baud, `8N2`
- disables flow control
- sets low latency
- generates DMX break and mark-after-break with libftdi
- repeatedly writes a DMX frame at about 30 FPS

## Failed or rejected approaches

### Node `dmx` package, `enttec-open-usb-dmx`

The package opened the serial device and accepted updates, but the PT2c fixtures did not react. The package itself documents the Enttec Open DMX USB driver as unstable.

### Raw Node `serialport`

A custom raw serial driver was also tested with `/dev/cu.usbserial-B0011U7V` and `/dev/tty.usbserial-B0011U7V`. It opened the device and wrote DMX-like frames, but the fixtures did not react.

### QLC+ clue

QLC+ source code states that on macOS, QtSerialPort cannot handle OpenDMX correctly, so QLC+ switches to libftdi. This matched the observed behavior: serial abstractions failed, libftdi worked.

## Successful Mode 1 tests

Official profile: `amaran PT DMX Profile Specification V1.0`, Mode 1 `CCT & RGB`, 10 channels.

Mode 1 channel layout:

1. Intensity
2. CCT
3. Green/Magenta
4. CCT to RGB crossfade
5. Red
6. Green
7. Blue
8. Reserved
9. Reserved
10. Strobe

Successful tests:

- CCT white at 6500K
- RGB red
- Static RGB midpoint

Problem found: animated RGB crossfades were not visually smooth. Even after making OSC updates atomic and switching from RGB interpolation to HSV interpolation, the brightness still changed in an undesirable zig-zag pattern.

Conclusion: Mode 1 is useful for static colors and basic control, but not the preferred profile for animation.

## Successful Mode 6 tests

Official profile: Mode 6 `System FX`, 7 channels.

Two fixture addresses:

- Fixture 1: `001`
- Fixture 2: `008`

Working command:

```sh
pnpm example:send:mode6:sync 127.0.0.1 9000 pulsing 0.03
```

Result: both lights ran the same slow pulsing animation when the bridge used `/dmx/setmany` and both fixture blocks were sent atomically.

Important lesson: sending fixture 1 and fixture 2 in separate OSC messages can desynchronize or misconfigure internal FX timing. Atomic updates are necessary for multi-fixture Mode 6 tests.

### Mode 6 calibration notes

The current reliable liveness check is:

```sh
pnpm example:send:mode6:sync 127.0.0.1 9000 pulsing 0.20
```

Result: visible and synchronized on both fixtures. Use it when confirming that the DMX bridge, Enttec interface, and PT2c fixtures are alive.

Startup readiness animation experiments with very low-intensity `lightning` and `tv` bursts were not reliable enough: either the fixtures looked amber because the ready state dominated, or the selected FX did not visibly emit during the short trigger window. Keep startup behavior explicit for now.

### DMX frame-rate test

The bridge was restarted with the native FTDI helper at `--fps 44` to test whether the Enttec Open DMX USB path could run closer to the theoretical DMX maximum. The bridge did run and the dashboard confirmed `fps=44`, but the first visual test used Mode 6 internal FX plus frequent cue changes, so it was not rigorous enough to isolate DMX frame-rate stability. The fixtures showed artifacts and unexpected color changes, but those may have been caused by over-driving the fixture's internal FX engine rather than by the 44 FPS DMX stream itself.

Next rigorous test: use a fixture in a static color profile such as Mode 4 `RGB` or Mode 5 `HSI`, then send known static frame/color changes at 30 FPS and 44 FPS. This should verify whether each DMX frame is carried correctly without internal System FX timing as a confounding factor.

Calibration table:

| Effect | Current test command | Observed result | Sequencing note |
|---|---|---|---|
| `pulsing` | `pnpm example:send:mode6:sync 127.0.0.1 9000 pulsing 0.20` | Visible, synchronized, reliable liveness test | Good baseline |
| `pulsingAmber` / `pulsingBlue` / `pulsingMagenta` | `pnpm example:send:mode6:sync 127.0.0.1 9000 pulsingBlue 0.20` | Mode 6 HSI color control works. Amber, blue, and magenta are visible while keeping the internal pulsing animation fast and smooth | Best current route for specific colors without changing fixture profile. HSI params are `mode=10`, `hue`, `sat=255`, `frequency=60` |
| `lightning` | `pnpm example:send:mode6:sync 127.0.0.1 9000 lightning 0.20` | Good and usable; starts with a slower fade/activation, then produces some strobe-like bursts | Has extra parameters; channel 6 is frequency (`1-10`, random above `100`). Needs frequency calibration before rhythmic sequencing |
| `partyLights` | `pnpm example:send:mode6:sync 127.0.0.1 9000 partyLights 0.20` | Better with full saturation (`param1=255`) and frequency around `7` (`param2=60`) | Good candidate for saturated beat/cue changes; preset updated to `255/60/0/0` |
| `faultyBulb` | `pnpm example:send:mode6:sync 127.0.0.1 9000 faultyBulb 0.20` | Initial preset was too slow. Faster CCT variant with `0/128/120/99` is better and usable | Use frequency 10 (`param4=99`) for a more readable fast faulty-bulb cue |
| `copCar` | `pnpm example:send:mode6:sync 127.0.0.1 9000 copCar 0.20` | Not interesting in the current setup | Low priority for sequencing |
| `tv` | `pnpm example:send:mode6:sync 127.0.0.1 9000 tv 0.20` | Initial preset was too slow. Natural CCT range with random frequency (`10/110/0/0`) is better but still slow | Low-to-medium priority; may work for subtle texture, not fast rhythmic cues |
| `fire` | `pnpm example:send:mode6:sync 127.0.0.1 9000 fire 0.20` | Changes color/texture but does not visibly vary brightness enough | Useful as ambient color motion, not as a strong rhythmic cue unless paired with explicit intensity changes |

## Safety rule

After tests, return fixtures to a visible safe ready state rather than leaving them at full output or fully blacked out. Use Mode 6 pulsing white at 1% intensity:

```sh
pnpm example:send:mode6:sync 127.0.0.1 9000 pulsing 0.01
```

For raw DMX, 1% intensity corresponds to approximately DMX value `3`.

## Static HSI / frame-rate testing

A third PT2c was added for more rigorous DMX frame-rate testing without Mode 6 internal FX as a confounding variable.

Fixture 3 layout:

- Fixture 3: `015`
- Profile: amaran PT Mode 5 `HSI`, 6 channels
- Channels:
  1. Intensity
  2. Hue
  3. Saturation
  4. Reserved
  5. Reserved
  6. Strobe

Static blue test frame:

```text
15=51, 16=170, 17=255, 18=0, 19=0, 20=0
```

Observed behavior:

- `43 FPS`: static HSI worked but showed visible glitches/flashes.
- `40 FPS`: mostly stable but still produced occasional flashes.
- `30 FPS`: stable in the observed test.
- Reducing transmitted DMX channel count was not used for conclusions; keep `--channels 512` for comparable tests.

Conclusion: the full DMX512 theoretical maximum is around 44 updates/s, but this Open DMX USB chain is more reliable around 30 FPS. Tests above 30 FPS need careful static-profile verification.

## Random HSI step sequencing

Voltage Block-style random HSI sequencing was tested on fixture 3 with low output intensity:

```sh
pnpm example:send:static:hsi:random 127.0.0.1 9000 15 4 130 0.20 200 0
```

Working musical mapping at 130 BPM:

- 4 steps per 4/4 bar
- one step per quarter note
- max intensity 20%
- high saturation range (`200-255`)

This proved that externally sequenced static HSI changes are more controllable than repeatedly retriggering Mode 6 FX.

## Ableton Link clocked sequencing PoC

The working modular clock path is:

```text
Ableton Link -> link-clock-to-osc.js -> /clock/step -> clocked-hsi-sequencer.js -> /dmx/setmany -> DMX bridge -> PT2c fixture 3
```

Live-tested command set:

```sh
pnpm start:open-ftdi -- --serial B0011U7V --fps 30 --no-ui
pnpm seq:hsi:clocked 127.0.0.1 9101 127.0.0.1 9000 15 4 0.20 200 0
pnpm clock:link 127.0.0.1 9101 130 4
```

Important Link findings:

- Ableton Link is peer-to-peer, not strict master/slave.
- The clock script now behaves as a follower: it enables Link and play-state sync but does not write `link.bpm`.
- The `130` argument in `clock:link` is only a fallback BPM if the native callback does not provide one.
- Ableton's BPM/beat/phase/play-state are forwarded over OSC.
- The sequencer advances one of four steps per quarter note when Link transport is playing.
- When Ableton sends `play=off`, the sequencer holds the current light state and does not advance.
- For latency-only tests, the sequencer supports `--ignore-play` to keep advancing from Link phase even while transport is stopped.

Final PoC result: Ableton Link synchronization, quarter-note step advance, transport-gated stop behavior, and low-intensity HSI color sequencing all worked live on the third PT2c fixture.

Known issue: the `abletonlink` native addon works for BPM/phase/play-state on the tested macOS/Node 24 environment, but it has shown aborts during shutdown. The clocking behavior is viable for a proof of concept, but the native binding/runtime combination should be hardened before relying on it in performance.
