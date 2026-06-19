# OSC to DMX Bridge PoC

Proof of concept command-line bridge for controlling two amaran PT2c fixtures from OSC through an Enttec Open DMX USB interface.

The working hardware path is:

```text
OSC sender -> Node bridge -> native libftdi helper -> Enttec Open DMX USB -> DMX fixtures
```

## Current recommendation

Use **amaran PT Mode 6: System FX, 7 channels** for animation tests.

Reasons:

- Enttec Open DMX USB is stable around 30 Hz, which is limited for custom per-frame animation.
- PT2c built-in FX are smoother than manually crossfading RGB values over DMX.
- Two fixtures can be synchronized when both 7-channel blocks are sent in one atomic `/dmx/setmany` update.

Current fixture layout:

| Fixture | DMX address | DMX channels | Profile |
|---|---:|---:|---|
| PT2c 1 | `001` | `1-7` | Mode 6 System FX |
| PT2c 2 | `008` | `8-14` | Mode 6 System FX |

Keep test intensity low. The preferred ready/idle state is pulsing amber at `0.01` / 1%, so the fixtures show that DMX is alive without being bright.

## Install

```sh
cd dmx-bridge
pnpm install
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
- `src/open-dmx-ftdi-driver.js`
- `pnpm start:open-ftdi`

The Enttec Open DMX USB requires the host process to continuously generate the DMX stream. If the bridge stops, the DMX signal stops.

## Portability goal

Keep future bridge code Linux-compatible whenever possible. The intended live target is a Raspberry Pi or small Linux mini PC running Node.js, pnpm, and libftdi/libusb.

Avoid macOS-only APIs in the bridge core. A future Raspberry Pi deployment should be able to run the same OSC bridge and native FTDI helper with standard Linux development packages.
