# Reactive Light System Vision

The goal is to build a complex, living reactive light system for music.

Instead of mapping one OSC value directly to one light parameter, the system should merge many streams of musical and control data into a smaller set of light dimensions: brightness, hue, saturation, motion, fixture behavior, and sequence structure. The lights should feel alive because they carry memory, converge over time, and respond differently depending on the recent history of the music.

## Core idea

Each sequence loop is not just playback. It is also a learning pass.

At the end of each loop, the sequencer samples incoming OSC streams, transforms them, and blends them into its stored sequence state. The stored state then becomes the starting point for the next loop. This lets the light pattern migrate toward the current musical behavior without instantly replacing its previous structure.

When the music changes, the light sequence should not jump. It should gradually converge toward the new structure while retaining traces of what came before.

## Current prototype

- `/1` carries the kick envelope follower.
- The kick envelope is sampled per step.
- `/5` carries a combined hats/percussion envelope group.
- `/9` carries bass envelope energy.
- `/11` carries lead envelope energy.
- `/12` carries Atmospheres/Reactor energy as a slow pressure source for HSI brightness jitter.
- Fast envelope sources use peak-hold between clock steps so short hits are not missed.
- On each new loop, sampled source values are blended into learned step intensity.
- The active intensity source can switch over musical time, beginning with a fast 4-beat kick/percussion alternation for a clearly visible prototype.
- Bass adds low-end weight to learned intensity and the live energy score.
- Lead adds loop-learned hue/saturation movement and contributes to brightness/density.
- If an envelope disappears, the learned brightness fades out over loops instead of snapping black.
- `/L1` carries an 8-beat sinusoidal LFO.
- The LFO is sampled per step and blended into hue movement.
- The first color experiment rotates hue around blue by 30% of the hue wheel.
- Parameter locks provide per-step additions to the sequence, similar to Elektron boxes. The first prototype uses `/5` percussion energy to rotate the hue of step 1 once per 8-step loop.

## Direction

Future streams should become part of a signal network rather than isolated mappings. Multiple dimensions of musical complexity can be compressed into light behavior:

- envelope followers shaping brightness and density
- LFOs shaping color and motion over time
- rhythmic features shaping sequence emphasis
- harmonic or spectral features shaping hue and saturation
- longer-term musical state shaping convergence rates, memory depth, and fixture roles

The important design principle is that streams should interact through learned state, smoothing, convergence, and compression. The system should feel reactive, but not literal; structured, but not static; complex, but still musically coherent.

## Switching and orchestration

The system should eventually be able to change what it is listening to over musical time.

For example, one section might visualize the kick and hats across the four lights. After a phrase length, such as eight beats, the system could gradually switch attention away from the kick and begin visualizing another instrument or rhythmic layer. This should not behave like an abrupt scene change. It should be a controlled change in routing, weighting, and convergence: one source fades out of influence while another source becomes more important.

This creates a higher-level orchestration layer above the raw signal mappings. It decides which musical streams are active, how strongly they influence the learned sequence, and how long they remain in focus. LFO streams can remain global modulation sources during these changes, providing continuous motion while the primary musical source changes underneath.

Possible orchestration behaviors:

- rotate focus between kick, hats, percussion, bass, and other instrument envelopes
- assign different instruments to different fixtures or sequence lanes
- create per-step parameter locks that map specific instruments to hue, color, intensity, or any future DMX parameter
- change source weights every phrase or every fixed number of beats
- crossfade learned influence instead of hard-switching mappings
- let some streams act globally while others are temporarily featured
- preserve sequence memory while the active input source changes

## Master energy analysis

The final master output should provide a global description of the music. A simple first version could use FFT or band analysis to extract the volume of three frequency bands, for example low, mid, and high.

These master bands should not directly replace the per-instrument streams. Instead, they should describe the overall energy context of the music and shape how the whole light system behaves.

Examples:

- low-band energy can indicate weight, pulse, and darkness
- mid-band energy can indicate density and body
- high-band energy can indicate brightness, sharpness, and sparkle
- the balance between bands can decide whether the sequence feels bright or dark
- total energy can control convergence speed, intensity range, saturation, and movement amount
- stable low energy can make the system decay and simplify
- high or rapidly changing energy can make the system react faster and become more animated

The objective is for the sequence to gradually adapt to the kind of energy in the music. If the music becomes darker, brighter, slower, denser, or more energetic, the learned light state should migrate in that direction over time.

## Desired behavior

The lights should:

- retain history across loops
- slowly migrate when the music changes
- fade naturally when input disappears
- combine multiple OSC streams into one evolving sequence
- switch focus between musical sources over phrase-scale time
- use global LFOs for continuous movement across source changes
- use master FFT or band-energy analysis as a global musical context
- avoid fixed steps or hardcoded visual moments unless intentionally used as constraints
- support more signal streams over time without becoming chaotic

This is the first step toward a larger reactive-light instrument: a network of musical signals folded into evolving light data.
