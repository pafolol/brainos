# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Primarily demo and research audiences: people watching or trying BrainOS in a
lab, at a talk or in a pitch, and the researchers running it. The person at the
screen operates it hands-free (eyes, SSVEP) or with a keyboard, mouse or
controller while others watch.

## Product Purpose

A fullscreen desktop shell for Windows and macOS driven entirely by commands.
Every input source (keyboard, mouse, controller, eye tracker, SSVEP decoder,
external program) reduces to the same small command vocabulary, so the
interface never knows where a command came from. Success is an audience
understanding, within a minute, that a computer is being operated by gaze and
brain signals, and the operator never getting lost.

## Positioning

A contextual action layer: whatever is selected offers up to four actions, each
with a coloured marker at one screen edge that flickers at its own rate so an
SSVEP decoder can tell which one is being looked at. The Code module steers a
real coding agent (OpenCode) and the 3D module steers Blender without typing.

## Operating Context

Runs fullscreen in a Tauri window (browser preview for development). The whole
interface is sized in rem that tracks the window, like a console UI. Used with
a webcam or external eye tracker, optionally an EEG decoder over WebSocket.

## Capabilities and Constraints

- Modules: Code, 3D, Browser, Files, Terminal, Brain, Settings, Demo. The home
  screen is rendered from the module registry alone.
- Five independent target states must stay visually distinct: focused, hovered,
  gazed, selected, stimulated.
- SSVEP flicker writes brightness straight to the DOM with no easing; nothing
  may smear its frequency. Markers sit at the four screen edges.
- No backdrop blur on surfaces that float over scrolling content (it stutters).
- Text entry is command-driven, not DOM inputs.
- Dark appearance only.

## Brand Commitments

- Name: BrainOS. Mark: an evoked-potential trace in a rounded square.
- Visual language follows Apple's Human Interface Guidelines (tvOS-style shelf
  on the home screen, Apple system colour palette). Confirmed by the owner on
  2026-10-04.
- One colour per input channel, used everywhere that channel appears.

## Evidence on Hand

Real modules and live telemetry in the app. Mock agent, mock scene and
simulated signals exist for demos and are labelled as such in the UI.

## Product Principles

1. The interface never cares where a command came from.
2. Focus must be unmistakable from across a room.
3. The flicker markers are the only thing allowed to shout.
4. Plain words for what is happening; no jargon on the main path.

## Accessibility & Inclusion

Operable end to end without hands. Large targets for gaze selection. A reduced
motion setting keeps state changes and drops the travel.
