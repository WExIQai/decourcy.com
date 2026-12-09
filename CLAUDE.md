@AGENTS.md

# DeCourcy.com — Design & Style Guide

This site hosts business-related quick builds: example workflows, conceptual process diagrams, and demo pages. All pages must follow these rules.

## Typography

- Use modern, tech-forward fonts (the homepage uses Libre Baskerville for the title treatment; inner pages should use clean sans-serif fonts like Inter, DM Sans, or similar)
- Prefer glyphs, icons, and symbols over decorative elements
- No photo images anywhere on the site

## Color Palette

- **Background**: `#071a0e` (dark forest green — used on the homepage, use on all pages)
- **Primary elements**: darker shades of green (`#0d2b18`, `#1a4a2e`, `#143d24`, `#0f3320`)
- **Text**: white or white with reduced opacity for secondary text
- **Contrast/accent lines**: light blue (`#5b9bd5` or similar well-matching light blue) — use for elements that need to stand out against the green palette (connecting lines, highlights, active states, borders that need differentiation)

## Process Flow Diagrams

Most content will be workflow and process visualizations. Follow these rules:

- **Flow direction**: always top to bottom
- **Process boxes**: rectangles with very slight corner rounding (`rounded` or `rounded-sm` in Tailwind, ~4px border-radius)
- **Connectors**: arrows between boxes — use one-way arrows for sequential flow, two-way arrows where the process is bidirectional
- **Arrow color**: light blue accent (`#5b9bd5`) for contrast against green boxes
- **Box fill**: darker green shades from the palette above
- **Box borders**: subtle lighter green or light blue depending on emphasis
- **Labels**: white text inside boxes, keep concise, all caps and bold
- **Step numbering**: each step gets a circled number icon positioned to the left of its box (blue border circle, blue number, dark background fill)
- **Simultaneous steps**: wrap parallel branches in a dashed-border group box with lighter shading (`#0a2314`, border `#5b9bd5/20`), sharing a single step number
- **Decision branches**: Yes/No labels on branch arrows, uppercase bold

## Page Typography

- **Headlines**: all caps (`uppercase`), bold (`font-bold`)
- **Subheadings**: all caps (`uppercase`), smaller font size, bold (`font-bold`), wider tracking
- **No navigation links between pages** — every page stands alone with no back links or cross-page nav

## Animations

- **Scroll fade-in**: all flow elements use Intersection Observer to fade in (opacity 0→1, translateY 16px→0, 0.6s ease-out) as they enter the viewport at 10% threshold
- **Above the fold**: elements visible in the initial viewport trigger immediately on load — no delayed appearance
- Use the `FadeIn` wrapper component for all flow page content

## General Rules

- No photo images — use icons, glyphs, SVG symbols, or CSS-drawn elements only
- Keep layouts clean and minimal
- Pages should feel technical and modern, not decorative
- Consistent spacing and alignment across all workflow elements
- Automatically update this style guide when new patterns are established during iteration

## Interactive State Diagrams (e.g. `/StarlinkFailover`)

Pages that explain a system with two or more operating states (normal vs. backup, on vs. off) use a slider-driven scene rather than static before/after images:

- **Scene**: one inline SVG (viewBox ~600 wide, near-square so it fills a phone screen) drawn from palette primitives: house/room shells in `#0d2b18` / `#0a2314`, walls `#1a4a2e`, equipment boxes `#143d24`. Inputs enter on the left, distribution fans out to the right. Keep in-SVG labels short, all caps, bold, `letterSpacing` 1–1.5, and ≥10px in viewBox units; put the full legend/readout in HTML beside the diagram so it stays legible on mobile
- **State value**: a continuous `t` (0→1). Everything that differs between states cross-fades on `t` (group `opacity={t}` / `opacity={1 - t}`); everything that stays constant (the mesh, the devices) is drawn once. The scene is **not interactive**: a requestAnimationFrame loop holds each state for ~5 s and eases between them over ~1.5 s, runs only while the diagram is in view (IntersectionObserver), and re-renders only when `t` actually changes. Both states are always named on screen in a two-card strip above the scene; the current card is highlighted with a time-in-state bar (`.sf-progress`), and the scene header repeats the current state name. No sliders, toggles, or play buttons
- **Motion in connections**: flowing dashes with `stroke-dasharray` + a `stroke-dashoffset` keyframe (`.sf-flow`, direction follows path direction) plus a few "packet" circles on SMIL `<animateMotion>` along the same path. Expanding `.sf-ring` circles for active radios, `.sf-breathe` for status lights, gentle `.sf-drift` for the satellite. All motion is disabled under `prefers-reduced-motion`
- **Line colors**: wired and mesh paths use the accent blue `#5b9bd5`; radio/satellite paths use a lighter sky blue `#a8d4ff` so the two sources read differently. A muted red `#e0605a` is reserved for fault states (a break glyph, an outage label, a flickering LED) and is used sparingly; a muted amber `#e6c36a` marks transitional "searching" states in status consoles
- **Status console**: a monospace readout beside the scene (row per subsystem: pulsing dot, name, state word) plus a one-line "data path" string, so the scene is never the only carrier of meaning
- **Section header**: kicker (10–11px, tracking 0.28em, blue), short blue rule, all-caps bold title, optional one-sentence blurb

## Writing for Executive Readers

Pages aimed at a board- or CEO-level reader (e.g. `/StarlinkFailover`) use Simplified Technical English and assume little curiosity:

- One idea per sentence, under about 15 words, active voice, present tense. No idioms, no metaphors ("goes dark"), no jargon without a plain-word substitute (say "wired internet", not "hardline" or "WAN")
- Lead with what it means for the reader, not how it works. A three-sentence lead paragraph at `text-base`/`text-lg`, then the interactive scene, then at most three or four short sections
- Use the same name for the same thing every time (the dish, the Starlink router, the Eero gateway, PerryHome, PerryBackup). Network and menu names render in mono sky-blue via a `Name` span
- Procedures are numbered steps in the flow-diagram format. Each step is a list of imperative "do" lines (blue dot; red dot for "Do not …") and ends with a **Check** row: the observable condition that must be true before the next step. Follow the flow with a "Do not" card (red border) and an "Installation record" card (sign-off fields)
- Cut anything that only satisfies curiosity: timelines, FAQs, layered explanations, app mock-ups. If a fact drives a decision (cost posture, subscription requirement), it earns a requirements tile; otherwise it goes
- Never state a fixed count the reader might take as a requirement ("four nodes"); say "multiple nodes" and let the diagram be illustrative. Say once that the page reflects one proven, modeled setup and other equipment may need a similar but different approach
- Introduce any named thing (a Wi-Fi network, a product) before using it, and say what kind of thing it is every time it appears in a label ("PerryHome Wi-Fi", not "PerryHome"). Assume no prior context: define "mesh network" in one sentence

## Retro Game / Terminal Pages

Interactive game pages (e.g. `/EscapeFromParis`, `/Zork`) use a CRT terminal treatment layered on the site palette:

- **Panel**: near-black green `#040e07` on the `#071a0e` page background
- **Game text**: phosphor green `#33ff33`, monospace (`font-mono`), soft glow (`text-shadow: 0 0 6px rgba(51,255,51,0.25)`)
- **Player input / echoes**: light blue accent `#5b9bd5`
- **Scanlines**: full-screen `repeating-linear-gradient` overlay, `pointer-events-none`
- **Mobile terminal layout**: fixed-height flex column (status bar / scrollable transcript / input bar); track `window.visualViewport` height so the input bar stays above the on-screen keyboard (plus `interactiveWidget: "resizes-content"` in the viewport export); input font ≥16px to prevent iOS focus zoom; `autoCapitalize`/`autoCorrect`/`spellCheck` off for command inputs; one-tap quick-command chips for common verbs

## Themed Pages / 3D Blueprint Viewers

When the user asks for a page tied to an outside brand (e.g. `/GolfPlaque`, University of Michigan colors), that page swaps the green palette for the brand's colors only — never its logos or marks. Everything else in this guide (all-caps bold headings, no photos, no cross-page nav, `FadeIn`) still applies.

- **`/GolfPlaque` palette**: Michigan Blue `#00274C` page, `#001c38` panels, Maize `#FFCB05` for active states, dimensions and measured values; blueprint line blue `#a8c9f0` for edges, muted dimensions and secondary text
- **Fonts**: Inter for UI, JetBrains Mono for readings and IDs (loaded in the route's `layout.tsx` as `--font-plaque-sans` / `--font-plaque-mono`)
- **3D viewer**: plain three.js in a client-only engine class (`next/dynamic`, `ssr: false`), not react-three-fiber. Solids use a flat "blueprint" shader whose back faces render as hatching, so a single clipping plane produces hatched section views. Dimension lines are thin cylinders + cone arrows drawn with `depthTest: false`; labels are CSS2D elements nudged off their line in screen space
- **Camera stations**: every measurement maps to a station (target, view direction, fit span, optional section plane, annotations) computed from the live parameters; selecting a row flies the camera there with an eased spherical path while the section plane slides in. Avoid view directions straight down ±Y — OrbitControls' roll is undefined there
- **Layout**: app-style full-height page (viewer on top 40% on mobile, left pane on desktop; scrolling measurement panel), visual-viewport height tracking for the on-screen keyboard, inputs ≥16px on mobile
- **Traced relief**: when a scan of the real object exists, trace its raised art into outlines (`relief.json`, inches at the measured size, thousandths as integers) and extrude those, full relief height straight off the field, instead of hand-placed shapes or font glyphs. Phone scans drop plain, featureless surfaces, so the band around each element where the field did reconstruct can look like a raised pad; check against a photo before modeling any step. With a photo of the clean object, rectify it onto the plaque grid (homography from the four inner lip corners) and let the scan's outlines win: the photo only fills holes it shows as bronze (glare), removes what it shows as plain field, and adds whole pieces the scan missed. Fit round rims as exact circles
- **Warped castings**: model a measured bend with one shared function (`bendPoint` in `plaque.ts`) applied to the geometry, the camera stations and the boss tags. Split big flat faces into short triangles (`TessellateModifier`) before bending, take edge lines from the flat geometry, and keep straightedge annotations straight
- **Locked records**: once the measured object is no longer available, bake the final readings into the route (`readings.ts`, exactly as entered) and show them read-only, keeping export
- **Revised readings**: if later evidence (e.g. a 3D scan) overturns a locked reading, leave the entry in `LOCKED_READINGS` as entered and override it through `REVISIONS` in `readings.ts` (new value + reason). The row shows a Revised tag, the entered value struck through, and the reason when opened; the intro names what was revised and both exports carry the entered and revised values. A corrected formula goes in `FORMULA_REVISIONS` (old formula and value + reason) and tags its computed row the same way
- **Scan view**: a Model / Bronze / Scan switch at the viewer's top right; Scan swaps the parametric model for a point cloud from the real object's 3D scans (`public/scans/*.bin`: uint16-quantised xyz + uint8 brightness, fetched on first use). Points sit in the model's frame at measured scale, take the page palette (brightness only, never true color, since the site has no photos), are cut by the same section plane, and never draw smaller than ~1.6 device pixels. A short backed caption under the switch says what the scan is
- **Bronze view**: the parametric solid dressed in the real object's colors. Bake straight-on front and back views from the scans at 100 px/in into one atlas (`public/scans/golf-plaque-bronze.jpg`, front | gutter | back) plus a half-size surface texture (G = roughness, B = metalness, glTF layout) where bright metal reads as metal and dark paint or residue reads as dull. Each triangle takes the front or back view by which way it faces (walls split at half the edge thickness). `MeshStandardMaterial` with a room environment and a camera-riding key light; the material tone-maps itself and paints cut faces a flat dark bronze, so blueprint lines keep their exact colors. Edges and thread helixes hide; highlighted parts glow faintly maize. The painted field is one even color from the photo's dry areas (never wet or water-spotted ones), with fine grain and a thin contact shadow at the foot of the art, set so the rendered field-to-border contrast matches the photo; only the raised art keeps the scan's bronze, with glare spots filled from the metal around them. Scan color reads pale and greenish next to a photo, so shift the baked bronze in Lab toward the photo's antique gold: warmer (a*), darker raised art with more tonal range, and a field paint of the same warmth. Judge it by rendering the same view and matching the photo's bronze and field hue, not the raw texture. Textures load on first use with a backed status caption like the scan
- **3D downloads**: GLB and USDZ buttons beside the CSV/JSON exports write the bronze solid at real size (metres, top up, front +Z) from the live geometry, with JPEG textures, the relief's buried undersides dropped and vertices merged. Exporters load only on demand
- **Display tab and design candidates**: a physical display designed for the object gets its own page-level tab (Measurements / Display, `#display` deep-links to it) rather than a fourth view mode. The tab swaps both halves: its own three.js view (`DisplayEngine` in `display.ts`, separate canvas, mounted only while the tab is open) and a panel with a lead, spec tiles, materials with CSS swatches, a cut list per part, and a short "why this design" list. Name each design iterated with the client "Design Candidate NN" (`DC-NN`), keep its numbers in a pure spec file (`displaySpec.ts`, no three.js) computed from the locked readings, and format every length to the nearest 1/64" with `fmtFrac`. Tapping a cut-list group flies the camera to that part and tints it faintly maize. The display renders over the page's blueprint grid with only its shadow on the desk (`ShadowMaterial`), renderer `NeutralToneMapping` at 0.92 to match the bronze's own tone curve, and a fixed key light. Wood and dye colors come from drawn textures in `public/display/`; a backed caption says so. Iterate a new candidate as local renders first (an untracked lab route) and publish it only after the client approves
- **Several candidates**: approved candidates sit side by side behind a DC-01 / DC-02 switch in the header; the tab label shows the current one. `#display` opens the latest, `#display-dc01` / `#display-dc02` open one by name, and switching rewrites the hash. Each candidate has its own content block (lead, tiles, materials, cut list, decisions) and its own view buttons (`DISPLAY_VIEWS`); a later candidate reuses the earlier one's cut-list groups for parts it keeps and says so in one decision line ("Same display")
- **Moving parts**: a candidate with a moving part (DC-02's lid) builds it in a pivot group at the real axis, and every view says where the part should be (`lid` on a station), animating it with the camera. A button beside the candidate name (Open lid / Close lid) moves it in place at the real part's pace (~2 s for a gas-spring lid) with a live mono angle readout; nothing moves on its own. Parts that ride on it are built in its coordinates; linkages (gas springs) are two telescoping halves re-aimed between their two pivots every frame
- **Hardware and candidate parts**: hardware is drawn and fitted to real candidate parts at their listed sizes (`DC02_PARTS` in `displaySpec.ts`): mounts are solved so a gas spring is just short of bottoming when closed and fully stretched at the stop, hinge axes clear the panel by the knuckle radius, and screw lengths are checked against what they pass into (never through a frame face or into the bronze). Vendors list a gas spring's length between its end faces: add the ball sockets before solving the mounts. The panel ends with a hardware list (qty, part, spec, vendor and part number linking out, note), each row flying to the part, and a Copy list button that writes tab-separated rows for a spreadsheet. Only list a vendor part whose page was checked, date its prices, and say "confirm before ordering"
- **Exception: photo-derived color and the medallion**: `/GolfPlaque`'s traced relief, Bronze view and 3D downloads may show the real casting's colors and its University of Michigan medallion exactly as scanned, because the model is for client design review. This is the only place the site shows photo-derived imagery or an outside mark; every other view and page keeps the no-photos and no-logos rules
