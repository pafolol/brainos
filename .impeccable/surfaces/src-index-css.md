---
version: 1
slug: "src-index-css"
primary_target: "src/index.css"
related_targets: ["src/App.tsx"]
---

# App shell and all modules

Scope: the whole BrainOS interface (src/index.css, shell, home, every module). Mode: Operate.
Audience: demo and research audiences plus the hands-free operator. Dark only.
Must stay untouched: behaviour, focus system, SSVEP marker positions and flicker, rem scaling, copy.

## Direction contract

THESIS: BrainOS reads as an Apple TV-class shell: true-black ground, neutral grey system surfaces, colour reserved for app cards, state and the flicker markers. Refuses the sci-fi BCI dashboard (neon glow rings, dot lattice, wide geometric display face).

OWN-WORLD: Apple dark system palette (black, #1c1c1e, #2c2c2e, label greys, system blue/green/orange/pink/mint/yellow). System font (SF on macOS, Segoe on Windows), semibold titles with tight tracking. Grey filled controls without outlines, grouped inset panels, capsule floating chrome, thick dark material for overlays.

STORY: the audience sees one bright plate move across a dark screen and understands where attention is; the operator always knows what is focused and which edge to look at.

FIRST VIEWPORT: menu-bar strip on top; a centred two-row shelf of large app cards, each a deep gradient of its app colour with its logo; the focused card is larger, lifted on a soft shadow with a specular top edge while the rest sit dimmed; the app name large at bottom-left; four action slots bottom-centre; four coloured markers at the edges.

FORM: pinned by the brief (Apple HIG, tvOS shelf), no roll; seed key: none (user-pinned). Signature move: focus is light. Every focused control becomes a near-white plate with dark text, scaled up on a soft shadow, as on tvOS. Motion: 200ms state changes, one spring for lift.

FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance
