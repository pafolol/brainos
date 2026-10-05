---
name: BrainOS
description: A fullscreen, dark-only shell operated by gaze and brain signals, drawn in Apple's system language with a tvOS-style shelf.
colors:
  focus: "#0a84ff"
  focus-aurora: "#40c8e0"
  focus-ember: "#ff9f0a"
  plate: "#f5f5f7"
  plate-text: "#1d1d1f"
  plate-secondary: "rgba(60, 60, 67, 0.82)"
  plate-line: "rgba(60, 60, 67, 0.18)"
  plate-danger: "#d70015"
  ink: "#000000"
  ink-raised: "#1c1c1e"
  ink-high: "#2c2c2e"
  chrome: "rgba(28, 28, 30, 0.96)"
  panel: "rgba(118, 118, 128, 0.18)"
  panel-strong: "rgba(118, 118, 128, 0.32)"
  line: "rgba(255, 255, 255, 0.1)"
  line-strong: "rgba(255, 255, 255, 0.18)"
  text: "#f5f5f7"
  muted: "#a1a1a8"
  faint: "#86868b"
  stim: "#fff1cf"
  sig-ssvep: "#ffd60a"
  sig-gaze: "#63e6e2"
  sig-keyboard: "#0a84ff"
  sig-mouse: "#bf5af2"
  sig-controller: "#30d158"
  sig-websocket: "#ff453a"
  sig-demo: "#ebebf5"
  slot-north: "#0a84ff"
  slot-west: "#ffd60a"
  slot-south: "#30d158"
  slot-east: "#ff375f"
  app-code: "#7d7aff"
  app-three-d: "#bf5af2"
  app-browser: "#0a84ff"
  app-files: "#ff9f0a"
  app-terminal: "#30d158"
  app-brain: "#ff375f"
  app-settings: "#8e8e93"
  app-demo: "#bf5af2"
typography:
  display:
    fontFamily: "-apple-system, BlinkMacSystemFont, 'SF Pro Display', 'Segoe UI Variable Display', 'Segoe UI', system-ui, sans-serif"
    fontSize: "2.8rem"
    fontWeight: 700
    lineHeight: 1
    letterSpacing: "-0.022em"
  headline:
    fontFamily: "-apple-system, BlinkMacSystemFont, 'SF Pro Display', 'Segoe UI Variable Display', 'Segoe UI', system-ui, sans-serif"
    fontSize: "2.2rem"
    fontWeight: 600
    lineHeight: 1.25
    letterSpacing: "-0.022em"
  title:
    fontFamily: "-apple-system, BlinkMacSystemFont, 'SF Pro Display', 'Segoe UI Variable Display', 'Segoe UI', system-ui, sans-serif"
    fontSize: "1.7rem"
    fontWeight: 600
    letterSpacing: "-0.022em"
  tile-title:
    fontFamily: "-apple-system, BlinkMacSystemFont, 'SF Pro Display', 'Segoe UI Variable Display', 'Segoe UI', system-ui, sans-serif"
    fontSize: "1.5rem"
    fontWeight: 600
    lineHeight: 1.25
    letterSpacing: "-0.022em"
  body:
    fontFamily: "-apple-system, BlinkMacSystemFont, 'SF Pro Text', 'Segoe UI Variable Text', 'Segoe UI', system-ui, sans-serif"
    fontSize: "1.1rem"
    fontWeight: 400
    lineHeight: 1.4
  label:
    fontFamily: "-apple-system, BlinkMacSystemFont, 'SF Pro Text', 'Segoe UI Variable Text', 'Segoe UI', system-ui, sans-serif"
    fontSize: "1.05rem"
    fontWeight: 590
  section:
    fontFamily: "-apple-system, BlinkMacSystemFont, 'SF Pro Text', 'Segoe UI Variable Text', 'Segoe UI', system-ui, sans-serif"
    fontSize: "1.02rem"
    fontWeight: 600
  caption:
    fontFamily: "-apple-system, BlinkMacSystemFont, 'SF Pro Text', 'Segoe UI Variable Text', 'Segoe UI', system-ui, sans-serif"
    fontSize: "0.92rem"
    fontWeight: 400
  mono:
    fontFamily: "ui-monospace, 'SF Mono', 'JetBrains Mono Variable', 'Cascadia Code', Menlo, monospace"
    fontSize: "0.92rem"
    fontWeight: 400
    lineHeight: 1.6
rounded:
  key: "0.45rem"
  code: "0.75rem"
  control: "0.9rem"
  well: "1rem"
  control-lg: "1.15rem"
  marker: "1.3rem"
  panel: "1.4rem"
  sheet: "1.6rem"
  tile: "1.75rem"
  island: "1.8rem"
  capsule: "999px"
spacing:
  control-gap: "0.7rem"
  slot-gap: "0.8rem"
  row-gap: "1rem"
  module-gap: "1.2rem"
  panel-pad: "1.25rem"
  status-gap: "1.6rem"
  shelf-gap: "1.9rem"
  gutter: "2rem"
  bar: "3.5rem"
components:
  button:
    backgroundColor: "{colors.panel-strong}"
    textColor: "{colors.text}"
    typography: "{typography.label}"
    rounded: "{rounded.control}"
    padding: "0 1.3rem"
    height: "3.4rem"
  button-lg:
    rounded: "{rounded.control-lg}"
    padding: "0 1.7rem"
    height: "4.4rem"
  button-focused:
    backgroundColor: "{colors.plate}"
    textColor: "{colors.plate-text}"
  button-active:
    backgroundColor: "color-mix(in srgb, #0a84ff 26%, transparent)"
    textColor: "color-mix(in srgb, #0a84ff 72%, white)"
  row:
    textColor: "{colors.muted}"
    rounded: "{rounded.control}"
    padding: "0.5rem 1.1rem"
    height: "3.6rem"
  row-active:
    backgroundColor: "{colors.panel-strong}"
    textColor: "{colors.text}"
  row-focused:
    backgroundColor: "{colors.plate}"
    textColor: "{colors.plate-text}"
  text-target:
    backgroundColor: "{colors.panel-strong}"
    textColor: "{colors.text}"
    typography: "{typography.body}"
    rounded: "{rounded.control}"
    padding: "0 1.25rem"
    height: "3.6rem"
  panel:
    backgroundColor: "{colors.panel}"
    rounded: "{rounded.panel}"
    padding: "{spacing.panel-pad}"
  kbd:
    backgroundColor: "{colors.panel-strong}"
    textColor: "{colors.text}"
    rounded: "{rounded.key}"
    padding: "0 0.5rem"
    height: "1.9rem"
  tile:
    textColor: "{colors.text}"
    typography: "{typography.tile-title}"
    rounded: "{rounded.tile}"
    width: "24rem"
    height: "16.5rem"
  context-slot:
    backgroundColor: "color-mix(in srgb, #2c2c2e 78%, transparent)"
    textColor: "{colors.text}"
    rounded: "{rounded.control-lg}"
    padding: "0 1rem"
    width: "14.5rem"
    height: "4.1rem"
  context-slot-empty:
    backgroundColor: "{colors.panel}"
  context-marker:
    backgroundColor: "color-mix(in srgb, #0a84ff 30%, #1c1c1e)"
    rounded: "{rounded.marker}"
    width: "16rem"
    height: "2.6rem"
  floating-chrome:
    backgroundColor: "{colors.chrome}"
    textColor: "rgba(255, 255, 255, 0.8)"
    rounded: "{rounded.capsule}"
    padding: "0 1.6rem"
    height: "3.6rem"
  floating-chrome-focused:
    backgroundColor: "{colors.plate}"
    textColor: "{colors.plate-text}"
  dwell-control:
    backgroundColor: "{colors.chrome}"
    textColor: "rgba(255, 255, 255, 0.75)"
    rounded: "{rounded.capsule}"
    size: "4.6rem"
  notification:
    backgroundColor: "{colors.ink-high}"
    textColor: "{colors.text}"
    rounded: "{rounded.panel}"
    padding: "0.875rem 1.25rem"
---

# Design System: BrainOS

## Overview

**Creative North Star: "One Bright Plate in a Dark Room"**

BrainOS is a fullscreen shell that people watch from across a room while someone operates it with their eyes. The screen is true black, the surfaces are Apple's neutral dark greys, and exactly one thing on it is bright: whatever has focus. A focused control stops being a grey fill and becomes a near-white plate with dark text, slightly larger, sitting on a soft shadow, the way a focused item behaves on tvOS. An audience follows that plate to understand where attention is; the operator follows it to know what a select will hit.

Colour is rationed to three jobs. App cards on the home shelf are deep gradients of each app's own colour. State and signal use Apple's system hues, one per input channel. And the four markers at the screen edges, which flicker for the SSVEP decoder, are the only elements allowed to shout. Everything else is black, grey and off-white, set in the platform's system face (SF on macOS, Segoe on Windows) in sentence case.

The interface is sized like a console UI, not a web page: one rem tracks the window, so the whole composition scales as a unit instead of reflowing.

**Key Characteristics:**
- True-black ground, translucent grey fills, no outlines on resting controls.
- Focus is a light plate; nothing else on screen is that bright.
- Five target states with five separate treatments that can coexist on one element.
- Four edge markers in fixed colours and positions; the only flickering surfaces.
- One colour per input channel, the same wherever that channel is shown.
- Dark only. The accent theme changes one token and never a surface.

## Colors

Apple's dark system palette: black and two raised greys for ground, a translucent grey for fills, label greys for text, and system hues reserved for meaning.

### Primary
- **System Blue** (`focus`, #0a84ff): the accent. It marks the current choice in a group (as a tint), the text caret, progress fills and the "working" state. It is never a surface colour. Two alternative accents replace it wholesale: **Teal** (`focus-aurora`, #40c8e0) and **Orange** (`focus-ember`, #ff9f0a). The stored theme names are `ion`, `aurora` and `ember`; the interface calls them Blue, Teal and Orange.
- **Plate** (`plate`, #f5f5f7) with **Plate Text** (`plate-text`, #1d1d1f): what a focused control turns into. The same off-white as body text, used as a fill.

### Secondary
One colour per input channel. These are identities, not decoration: the gaze ring, the dwell fills, the Brain module's pipeline and the developer overlay all use the same value for the same channel.
- **SSVEP Yellow** (`sig-ssvep`, #ffd60a): brain-signal detections, the confirming state, the element contextual actions apply to.
- **Gaze Mint** (`sig-gaze`, #63e6e2): the gaze point, the gazed outline, every dwell and wait indicator, head position.
- **Keyboard Blue** (`sig-keyboard`, #0a84ff), **Mouse Purple** (`sig-mouse`, #bf5af2), **Controller Green** (`sig-controller`, #30d158), **WebSocket Red** (`sig-websocket`, #ff453a), **Demo White** (`sig-demo`, #ebebf5).
- Green and red also carry status across the build: green is "on", "done", "passed" and added lines; red is "error", "danger", removed lines and the notification badge. Yellow is "waiting".
- **Stimulus Cream** (`stim`, #fff1cf): the warm light of the flicker overlay on an ordinary target.

### Tertiary
- **Slot colours**: north blue (#0a84ff), west yellow (#ffd60a), south green (#30d158), east pink (#ff375f). Fixed per position. Each colours its edge marker and the key on its entry in the action row, which is how the two are matched by eye.
- **App colours**: one per module, declared in its registry entry (`app-*`). Used as the tile gradient (accent mixed 80% then 32% toward black at 150deg), the tile artwork tint (accent 22% toward white), the ambient field behind the shelf, and as `--accent` for small touches inside the open module.

### Neutral
- **Ink** (`ink`, #000000): the ground of every screen.
- **Ink Raised** (`ink-raised`, #1c1c1e) and **Ink High** (`ink-high`, #2c2c2e): solid surfaces that sit above the ground, such as sheets, the demo console and notifications.
- **Chrome** (`chrome`): Ink Raised at 96% opacity, the fill of chrome that floats over a viewport or a scrolling page.
- **Panel** (`panel`) and **Panel Strong** (`panel-strong`): translucent system grey at 18% and 32%. Panel groups content; Panel Strong fills controls, wells and the hovered state.
- **Line** and **Line Strong**: white at 10% and 18%, for the few hairlines that exist.
- **Text** (#f5f5f7), **Muted** (#a1a1a8), **Faint** (#86868b): primary, secondary and tertiary labels.

### Named Rules
**The Focus Is Light Rule.** The brightest surface on screen is the focused control. No resting surface may be filled with Plate, and no decorative element may approach its brightness.

**The Re-Pointed Token Rule.** A plate does not restyle its children. It re-points the tokens they already draw from: text becomes Plate Text, muted and faint become `plate-secondary`, the lines and panel fills switch to their on-light values, and the danger red deepens to `plate-danger` (#d70015). Anything placed inside a focusable control must therefore take its colours from tokens, or it will be unreadable on the plate.

**The One Channel, One Colour Rule.** An input channel has one colour and keeps it everywhere it appears. Never pick a channel colour for how it looks next to its neighbours.

**The Accent Is Not a Surface Rule.** A theme changes `focus` and nothing else. Grounds, fills, text and channel colours are identical in all three themes.

## Typography

**Display Font:** the platform system face at display size (SF Pro Display, Segoe UI Variable Display)
**Body Font:** the platform system face at text size (SF Pro Text, Segoe UI Variable Text)
**Label/Mono Font:** the platform monospace (SF Mono), with bundled JetBrains Mono Variable as the fallback

**Character:** native rather than branded. Titles are semibold and set tight (-0.022em); everything else is the system text face at regular or semibold. The system face is the identity here, not a default that was never replaced.

### Hierarchy
- **Display** (700, 2.8rem, line-height 1): the name of the focused app at the bottom-left of the home screen. One per screen.
- **Headline** (600, 2.2rem, line-height 1.25): the opening line of a module when it has nothing else to show yet.
- **Title** (600, 1.7rem): the heading of a settings section, a calibration step, a sheet.
- **Tile Title** (600, 1.5rem): the app name on a home card.
- **Body** (400, 1.1rem, line-height 1.4): running text and typed input. A row's own label is body size at 600.
- **Label** (590, 1.05rem; 1.2rem on large buttons; 1.1rem on action slots): the text of a control.
- **Section** (600, 1.02rem, Muted): the heading of a block of content inside a module, in sentence case.
- **Caption** (400, 0.92rem, Muted or Faint): descriptions under row labels, status-bar items, asides.
- **Mono** (400, 0.86rem to 1.12rem, line-height 1.6 to 1.7): paths, ids, model names, diffs, terminal output, the developer overlay. Machine text only.

### Named Rules
**The Sentence Case Rule.** No uppercase, no letter-spaced labels. Hierarchy comes from size, weight and the three label greys.

**The Machine Text Rule.** Monospace means the string came from the machine (an id, a path, a command, a diff). It is never used for emphasis or as a style.

## Layout

**The Window Rem Rule.** The root font size is `clamp(9px, min(0.8334vw, 1.4815vh), 32px)`: 16px at 1920x1080, bounded by whichever axis is tighter. Every dimension is in rem, so the interface scales with the window like a console UI. There are no breakpoints and nothing reflows. The page itself never scrolls; scrolling happens inside named regions with a stable gutter.

The frame is fixed. A 3.5rem status strip runs across the top with 2rem side gutters: logo, product name and the open app on the left; signal status, system status, user and clock on the right, 1.6rem apart. The strip has no background; it is text on the ground.

The home screen is a centred shelf of 24rem by 16.5rem cards with 1.9rem between them: a single row up to four apps, otherwise two rows of up to five, scrolling only beyond that. Below it an 8.5rem footer carries the focused app's name at a 4.5rem inset.

An open module fills the screen under the strip. Its content is laid out as a grid of panels with 1.2rem gaps and 1.25rem panel padding. When contextual actions are showing, the module's padding grows to keep them clear: 9.4rem at the bottom for the action row, 3.2rem at the top and 2.8rem at each side for the markers. Chrome reserves its own room; it does not overlap content.

The contextual surface is the one fixed composition on every screen: a row of four 14.5rem action slots, 0.8rem apart, centred near the bottom edge with the context's name above it, and four markers at the compass points (north under the status strip, the others 0.8rem from their edge). Slot 1 is north, then west, south, east.

## Elevation & Depth

Flat by default. The ground is black and resting surfaces are told apart by tone (Panel on Ink, Panel Strong on Panel), not by shadow. Shadow appears only where something is actually above the page: the focused plate, the focused home card, and chrome that floats.

### Shadow Vocabulary
- **Float** (`box-shadow: 0 1rem 2.4rem -0.8rem rgba(0, 0, 0, 0.7)`): the focused plate, action slots, notifications, the demo console.
- **Tile lift** (`box-shadow: 0 2.6rem 4rem -1.4rem rgba(0, 0, 0, 0.9), 0 0.6rem 1.2rem -0.4rem rgba(0, 0, 0, 0.6)`): under the focused home card only, faded in over 260ms.
- **Tile sheen** (`inset 0 1px 0 rgba(255, 255, 255, 0.32)` over a 16% white gradient fading out at 42%): the light on the top edge of the focused card.
- **Sheet** (`box-shadow: 0 2rem 5rem -1rem rgba(0, 0, 0, 0.8)`): a sheet risen over a module.
- **Stimulus light** (`box-shadow: 0 0 2.5rem 0.2rem` of the stimulus colour at 70%): the bloom around a flickering target. It exists only while flickering.

### Named Rules
**The Solid Over Scroll Rule.** Anything that floats over content that scrolls or redraws (the status island, the prompt bar and its chips, the dwell rail, the selection button, object labels) is an opaque fill of Chrome with a hairline border. No backdrop blur there: a blur over moving content is recomputed every frame and makes scrolling stutter.

**The Thick Material Rule.** Blurred material (`backdrop-filter: blur(30px) saturate(180%)` over Ink High at 78%) belongs to the action slots, which sit in room the module has reserved for them. The page shows through as colour, never as detail. An empty slot drops the material, the border and the shadow and becomes a plain Panel fill.

**The Lift Is Earned Rule.** A shadow is a response to focus or to floating. Resting cards, panels and buttons have none.

## Shapes

Continuous, generous rounding that grows with the size of the thing: 0.45rem for a key cap, 0.9rem for a control, 1.15rem for a large button or action slot, 1.4rem for a panel, 1.6rem for a sheet, 1.75rem for a home card, 1.8rem for the status island. Chrome that floats over a viewport is a full capsule (prompt bar, chips) or a circle (dwell controls, status dots, the gaze ring). Edge markers are capsules, 16rem by 2.6rem, turned upright on the left and right edges.

Resting controls are filled, not outlined: their border is 1px and transparent, kept only so geometry does not shift between states. Visible hairlines are rare and structural: 5% white around a panel, Line around an action slot or sheet, 12% white around floating chrome. Icons are line icons from one stroked set, sized in rem (1.35rem in a button). App artwork is the app's own logo, recoloured to a tint of the tile's accent.

## Components

### Focus targets
Every interactive element is a focus target and can be in any combination of five states. Each state owns one visual channel, so they never mask one another.
- **Focused:** the plate. Scale 1.035, Plate fill, Float shadow, tokens re-pointed for the children. The lift uses one spring curve (`cubic-bezier(0.22, 1, 0.36, 1)`, 220ms); colour changes take 200ms.
- **Hovered:** the fill lightens to Panel Strong. Nothing moves.
- **Gazed:** a 2px outline in Gaze Mint at 80%, offset 0.3rem from the element so it reads as around the target, not part of it.
- **Selected:** a quick press-in to scale 0.965 over 70ms (0.985 when the target is also the plate).
- **Stimulated:** a full-surface overlay of Stimulus Cream with its bloom, whose opacity is the flicker level.
- **Disabled:** 40% opacity.

Targets laid over other content (elements of a previewed page, objects in a 3D viewport) cannot become plates without hiding what they cover. They show focus as an accent outline with a 16% accent tint instead, and the element the actions apply to carries a 0.16rem SSVEP Yellow ring.

### SSVEP markers
The signature component, and the only thing on screen that flickers.
- **Shape:** a capsule at each compass point, bordered 0.14rem in its slot colour and filled with that colour at 30% over Ink Raised. No text and no icon: nobody should have to read a flickering label.
- **Flicker:** brightness is a raised cosine sampled at each frame and written straight to the element as a custom property; the overlay's opacity reads it. The marker's light is its own slot colour mixed 55% toward white, with a bloom of the slot colour.
- **The No-Easing Rule.** Nothing that carries the flicker may have a transition, animation or easing on its opacity. Easing smears the frequency the decoder is looking for. The reduced-motion setting does not touch it either.
- **Timing:** markers stay still until the eyes have selected something, then wait while a mint line under the action row runs out (the time to read), then flicker until an action is chosen.
- **States:** a marker with no action is hidden. A focused marker shows an outline in its slot colour, never a plate.

### Action slots
- **Style:** 14.5rem by 4.1rem, 1.15rem radius, thick dark material, Line border, Float shadow, label at 1.1rem/590.
- **Key:** a 1.75rem square (0.5rem radius) in the slot colour with a black arrow pointing at that slot's marker.
- **States:** focused becomes the plate; empty is a flat Panel with a grey key; a destructive action turns its label and border red; while confirming, filled slots take an SSVEP Yellow border. A new label slides up 0.4rem over 220ms.

### Buttons
- **Shape:** gently rounded (0.9rem), 3.4rem tall, 1.3rem side padding, 0.7rem between icon and label. The large size is 4.4rem tall with a 1.15rem radius.
- **Default:** Panel Strong fill, Text label at 1.05rem/590, no visible border.
- **Current choice:** in a group, the chosen button is tinted with the accent (26% fill, label 72% accent toward white).
- **Focused:** the plate. A current choice that is also focused keeps a 0.18rem inset accent ring, since a tint has nowhere to sit on a light fill.
- There is one button style. Emphasis comes from focus, not from a primary/secondary split.

### Rows
- **Style:** 3.6rem minimum height, 0.9rem radius, no fill at rest, Muted text. Used for navigation lists and for settings.
- **Current:** Panel Strong fill and Text colour.
- **Settings rows:** a 1.1rem/600 label with an optional 0.92rem Muted description on the left; the control on the right. The control is a switch (3.2rem by 1.9rem capsule, green when on, white thumb), a pair of minus/plus buttons around a tabular value, or a group of choice buttons. No sliders and no dropdowns: every setting is a small number of large targets.

### Text targets
- **Style:** 3.6rem tall, 0.9rem radius, Panel Strong fill, 1.1rem text, optional Muted prefix. Text entry is driven by commands, so this is a focus target that displays a string, not a native input.
- **Focused:** the plate, with a block caret in the accent that blinks in two hard steps each second. The placeholder stays visible beside the caret until something is typed.

### Panels and wells
- **Panel:** Panel fill, 5% white hairline, 1.4rem radius, 1.25rem padding. The grouping surface inside a module.
- **Well:** a Panel Strong fill at 1rem radius inside a panel, for a single value or readout.
- **Code well:** black at 35% to 40%, 0.75rem radius, monospace, for diffs, logs and terminal output.

### Home tiles
- **Style:** 24rem by 16.5rem, 1.75rem radius, the app's gradient, artwork tinted from the accent, the name at the bottom-left in Tile Title. A pinned app carries a small white dot at the top-left; unread items a red count at the top-right.
- **Resting:** dimmed by a 24% black veil (10% when hovered).
- **Focused:** not a plate. The card rises 0.4rem and scales to 1.08 over 320ms on the spring, the veil clears, the lift shadow and the top-edge sheen fade in, and the artwork drifts to 1.05 over 600ms. Behind the shelf a single 90rem field of the app's colour at 20% travels to the focused card over 900ms and takes its colour over 700ms.
- **Opening:** the card becomes the app. The module is revealed through a clip that starts as the card's rectangle and opens to the full screen over 550ms.

### Floating chrome
- **Status island:** a 1.8rem-radius block of Chrome with a hairline and a deep shadow, reporting what an agent is doing: a round icon tinted by state (accent working, green done, yellow waiting, red error), a 0.3rem progress bar in the accent, and a list of steps. Focused, it gains a 0.14rem white ring and stays dark.
- **Prompt bar and chips:** capsules of Chrome (3.6rem and 2.7rem tall) with text at 80% white. Focused, they become the plate.
- **Dwell controls:** 4.6rem circles of Chrome in a rail at the right edge, operated by resting the eyes on them. A mint ring fills clockwise around the control as the dwell progresses and stays lit while it acts; engaged, the control scales to 1.08 and takes a 22% mint tint. The gazed outline is suppressed here, since the ring already says it.
- **Selection button:** a 2.5rem capsule in the status strip that fills with mint from the left as the stare goes on. While selecting is on, whatever the eyes rest on gets a mint frame that closes in from 0.9rem to 0.18rem over the wait.

### Status strip items
An icon, a 0.9rem label and a 0.5rem dot. The dot is Faint when the signal is absent and the channel's colour when it is live. The head-position indicator is a small well with a mint box (where the head was calibrated) and a mint dot (where it is now); both turn red, with a red ring, when the head has left the box.

### Sheets and notifications
- **Sheet:** a solid Ink Raised card (1.6rem radius, Line border, Sheet shadow) that rises on a spring over a dimmed module, with a Title and a Faint aside. Solid, so it reads over any page.
- **Notification:** an Ink High capsule-cornered card (1.4rem radius) under the status strip with a 0.7rem dot in the tone's colour, a 1.05rem/600 title and a 0.92rem Muted detail.

### Reduced motion
The setting keeps every state change and drops the travel: transitions and animations collapse to 1ms. It does not alter the flicker.

## Do's and Don'ts

### Do:
- **Do** show focus as the plate: Plate fill, Plate Text, scale 1.035, Float shadow. On a home card, show it as lift, sheen and a cleared veil instead.
- **Do** draw everything inside a focusable control from the tokens, so it survives being re-pointed on the plate.
- **Do** keep the five states on separate channels: fill for focus and hover, offset outline for gaze, scale for select, overlay opacity for stimulus.
- **Do** write flicker brightness straight to the element every frame, with no transition anywhere on that property.
- **Do** keep action names in the row and off the markers: the row is for reading, the markers are for looking at.
- **Do** use a channel's colour wherever that channel appears, and only its colour.
- **Do** size everything in rem and let the root font size scale the whole interface.
- **Do** fill floating chrome with opaque Chrome when content scrolls or redraws beneath it.
- **Do** make a setting a few large targets (switch, stepper, choice group) rather than a slider or a menu.
- **Do** set labels in sentence case, in the system face, using the three label greys for hierarchy.

### Don't:
- **Don't** add easing, a transition or an animation to anything that carries the flicker.
- **Don't** put text or icons on an SSVEP marker, move the markers from the four edges, or change a slot's colour.
- **Don't** make any resting surface as bright as the plate, or let anything but the markers flicker or glow.
- **Don't** use backdrop blur on a surface that floats over scrolling content.
- **Don't** let a theme change a surface, a text colour or a channel colour. A theme is the accent only.
- **Don't** add a light appearance. BrainOS is dark only.
- **Don't** give resting controls a visible outline or a shadow.
- **Don't** hard-code a colour inside a focusable control; it will not flip on the plate.
- **Don't** use px for layout, add breakpoints, or let a screen reflow.
- **Don't** use uppercase or letter-spaced labels, a display typeface other than the system face, or monospace for anything that is not machine text.
- **Don't** build the sci-fi dashboard: neon glow rings, dot lattices, wide geometric display type.
