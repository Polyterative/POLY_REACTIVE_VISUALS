# amaran PT2c DMX Bridge Test Log

## Hardware

- Controller: Enttec Open DMX USB, blue FTDI-based interface
- Detected FTDI serial: `B0011U7V`
- Fixtures: two amaran PT2c tubes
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
pnpm send:mode6:sync 127.0.0.1 9000 pulsing 0.03
```

Result: both lights ran the same slow pulsing animation when the bridge used `/dmx/setmany` and both fixture blocks were sent atomically.

Important lesson: sending fixture 1 and fixture 2 in separate OSC messages can desynchronize or misconfigure internal FX timing. Atomic updates are necessary for multi-fixture Mode 6 tests.

## Safety rule

After tests, return fixtures to a visible safe ready state rather than leaving them at full output or fully blacked out. Use Mode 6 pulsing amber at 1% intensity:

```sh
pnpm send:mode6:sync 127.0.0.1 9000 pulsing 0.01
```

For raw DMX, 1% intensity corresponds to approximately DMX value `3`.
