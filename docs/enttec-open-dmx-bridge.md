# Enttec Open DMX USB Bridge Notes

## Goal

Build a command-line bridge that receives OSC control messages and drives amaran PT2c fixtures over DMX through an Enttec Open DMX USB interface.

The working signal flow is:

```text
Ableton / MIDI controller / OSC sender
        -> OSC bridge process
        -> DMX mapping
        -> native libftdi DMX sender
        -> Enttec Open DMX USB
        -> amaran PT2c fixtures
```

## Relationship to the existing OSC bridge

The repository already contains `osc-server/bridge.js`, which translates between OSC UDP and Socket.IO/WebSocket messages for the Angular visual app.

The DMX bridge follows the same architectural idea, but changes the output side:

```text
OSC input -> bridge -> DMX output
```

instead of:

```text
OSC input -> bridge -> web app
```

## Enttec Open DMX USB behavior

The blue Enttec Open DMX USB is a low-level FTDI-based USB-to-DMX interface. Unlike the Enttec DMX USB Pro, it does not maintain the DMX stream by itself.

The host computer must continuously generate DMX frames. The bridge therefore keeps an internal 512-channel universe buffer and repeatedly sends it, usually around 30 FPS.

If the host process stops, the DMX stream stops. Fixtures may freeze, fade, black out, or follow their own loss-of-signal behavior.

## macOS driver finding

The important discovery was that normal serial-port access was not enough on this Mac.

Tested approaches:

| Approach | Result |
|---|---|
| Node `dmx` package, `enttec-open-usb-dmx` driver | Opened the serial device but did not control the PT2c reliably |
| Custom Node `serialport` raw DMX writer | Opened `/dev/cu.usbserial-*` and `/dev/tty.usbserial-*`, but did not control the fixtures |
| Native `libftdi` / `libusb` sender | Worked |

This matches QLC+ behavior. QLC+ source code notes that on macOS, QtSerialPort cannot handle OpenDMX correctly, so QLC+ switches to libftdi.

The PoC therefore includes:

- `dmx-bridge/native/open-dmx-ftdi.c`
- `dmx-bridge/src/open-dmx-ftdi-driver.js`
- `pnpm start:open-ftdi`

## Hardware used during the successful test

- Enttec Open DMX USB, FTDI serial `B0011U7V`
- Two amaran PT2c tubes
- DMX chain from Enttec output to the fixtures

## Fixture profile recommendation

The official `amaran PT DMX Profile Specification V1.0` was found and used.

### Recommended default: Mode 6, System FX, 7 channels

Mode 6 is the best current profile for animation because the PT2c generates the animation internally. This avoids trying to create smooth custom animation over a 30 FPS Open DMX stream.

Two-fixture addressing:

| Fixture | Address | Channels |
|---|---:|---:|
| PT2c 1 | `001` | `1-7` |
| PT2c 2 | `008` | `8-14` |

Working synchronized command:

```sh
pnpm example:send:mode6:sync 127.0.0.1 9000 pulsing 0.03
```

The `/dmx/setmany` OSC command is important. It updates both fixture blocks in one DMX update so their internal FX engines start together.

### Legacy/static profile: Mode 1, CCT & RGB, 10 channels

Mode 1 worked for static color and CCT control:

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

Mode 1 is not recommended for smooth animation. RGB and HSV crossfades were visibly uneven in brightness, even after making OSC updates atomic.

## Safety rule

Do not leave tests at full intensity. After tests, return fixtures to a visible safe ready state: Mode 6 pulsing white at 1% intensity.

Use:

```sh
pnpm example:send:mode6:sync 127.0.0.1 9000 pulsing 0.01
```

For raw DMX:

```text
channel value ~= 3
```

## Portability target

Prefer implementation choices that can run on Linux as well as macOS.

The intended live deployment target is a small, inexpensive device such as a Raspberry Pi or compact Linux mini PC. This means future bridge work should avoid macOS-only APIs where possible and keep the core runtime compatible with:

- Linux
- Node.js
- pnpm
- libftdi/libusb
- systemd-style long-running service deployment

Raspberry Pi deployment should be considered a first-class future path:

```text
Ableton / OSC sender
        -> Ethernet or Wi-Fi
        -> Raspberry Pi running the bridge
        -> Enttec Open DMX USB via libftdi/libusb
        -> DMX fixtures
```

When adding new features, prefer code and dependencies that can be built with standard Linux packages such as `build-essential`, `pkg-config`, `libftdi1-dev`, and `libusb-1.0-0-dev`.

## References

- Open Lighting Architecture, FTDI USB Chipset DMX Plugin: `https://github.com/OpenLightingProject/ola/blob/master/plugins/ftdidmx/README.md`
- QLC+ source, Enttec Open DMX USB implementation: `https://github.com/mcallegari/qlcplus/blob/master/plugins/dmxusb/src/enttecdmxusbopen.cpp`
- amaran PT DMX Profile Specification V1.0, downloaded from amaran product page assets
