# LEVEL 0 — Build Log

Status legend: `[ ]` todo · `[~]` in progress · `[x]` done (build + tests green)

**Current state: all milestones done, plus M9 (the Striders), admin mode, M10 (abandoned
furniture), M11 (domestic furniture and wrongness), M12 (other places: poolrooms, hotel
wings, courtyards, dreamscapes), M13 (the level layout: rooms with one to three doors,
heights, diagonal walls, pits, set pieces) and M14 (hazmat teams, admin third person, open
expanses and hubs, see-through gaps and stair gaps fixed) and M15 (the worker foundation).
`npm run build` clean (no warnings), `npm test` 100/100.**

## File tree

```
backrooms/
├─ index.html · package.json · vite.config.js · README.md · PROGRESS.md
├─ src/
│  ├─ main.js                 bootstrap only
│  ├─ config.js               ALL tuning values
│  ├─ core/                   Game (state machine), Loop, Input, EventBus, rng, SaveSystem, MenuDrift
│  ├─ world/
│  │  ├─ World.js             facade over every world system
│  │  ├─ RegionGenerator.js   biomes, blended params, halls, zones, hall landmarks, layout cache
│  │  ├─ Layout.js            a region's whole layout: rooms, corridors, doors, gates, heights,
│  │  │                       stairs, platforms, pits, diagonal walls, set pieces
│  │  ├─ WorldPlan.js         note + exit placement (forces halls / landmarks)
│  │  ├─ ChunkData.js         typed-array chunk layout (pooled)
│  │  ├─ ChunkGenerator.js    one chunk of a region layout → chunk data
│  │  ├─ RoomTemplates.js     Pit Room, Small Door, Loop, Manila Room, Hum Room
│  │  ├─ WorldGrid.js         cross-chunk tile/edge queries, DDA raycasts, LOS
│  │  ├─ ChunkManager.js      streaming, pooling, data cache
│  │  ├─ ChunkView.js         pooled full-detail instanced chunk
│  │  ├─ LODManager.js        LOD rings, merged 4×4-chunk cells
│  │  ├─ JobQueue.js          time-budgeted background work
│  │  ├─ FloatingOrigin.js · FogController.js · Collision.js
│  │  ├─ LightBake.js         per-chunk panel light, blocked by walls
│  │  ├─ LightField.js        wrapping light-field texture
│  │  ├─ Lighting.js          panel states, flicker, dynamic light pool, blackouts
│  │  ├─ Materials.js         shared materials + shader patches
│  │  ├─ Portals.js           the Loop teleport, the Small Door portal
│  │  ├─ Props.js             pooled props (chairs, doors, outlets, stains)
│  │  ├─ FurnitureLayout.js   where abandoned furniture goes (scenes, wall-backed, solids);
│  │  │                       dressing the other places, the Async base and the real world
│  │  ├─ BaseTemplate.js      the Async base's pieces and crew stations (one list, both read it)
│  │  ├─ Furniture.js         77 procedural furniture types, one InstancedMesh each, TV static,
│  │  │                       lamp glow, MISSING posters, iridescent bubbles, console screens
│  │  ├─ SkyDome.js           dreamscape sky past the detailed area
│  │  └─ textures/            Wallpaper, Carpet, CeilingTile, LightPanel, noise,
│  │                          Surfaces (texture array of the other places), Sky (panoramas,
│  │                          the real world's daytime sky)
│  ├─ player/                 PlayerController, Flashlight, Stamina, Sanity, Hallucinations,
│  │                          PlayerAvatar (admin third person)
│  ├─ entity/                 Entity, EntityBrain, Pathfinding, Perception,
│  │                          Strider, StriderBrain, Striders, TarTrail, DreamFigure,
│  │                          Hazmat, HazmatBrain (+ HazmatCrew), Hazmats
│  ├─ director/               Director
│  ├─ audio/                  AudioEngine, Synth, Ambience
│  ├─ render/                 Renderer, PostFX, shaders/VHS.glsl.js, shaders/Sanity.glsl.js
│  ├─ items/                  Notes (lore), Batteries, ExitDoor
│  ├─ ui/                     Menu, Settings, HUD, PauseMenu, EndScreen, NoteReader, dom, styles.css
│  ├─ workers/                WorkerPool, TaskHost, tasks, worker.js (entry), gamePool
│  └─ debug/                  DebugOverlay (F3), LevelMap (admin M)
└─ tests/                     rng, chunks, regions, floatingOrigin, pathfinding, striders,
                              furniture, zones, layout, hazmats, workers, base (+ helpers,
                              support/: a Node worker-thread twin of worker.js, test tasks)
```

## Milestones

- [x] **M1** Vite scaffold, renderer, loop, input, empty test room you can walk around
  - Verified headless on Intel Iris Xe (ANGLE/D3D11): 60 FPS, wall sliding, ramp descent 0 → −1.6 m.
- [x] **M2** Seeded regions/biomes + chunk streaming + generation + collision + tests
  - Stress run: 25 seeds × 5 biomes × 14×14-chunk blocks, 1.15 M tiles flood-filled, **0 unreachable**.
    Generation averages **0.32 ms/chunk**.
  - Found & fixed: Small Door vestibule sealed (door edge placed on the closet's middle tile).
- [x] **M3** LOD rings, adaptive fog, floating origin → *scale checkpoint*
  - Measured in the planned exit hall (240 × 180 m, 26 m ceiling) with the LOD ring at 10 chunks:
    292 LOD chunks merged into 30 cells, **73–118 draw calls**, 60 FPS on Iris Xe.
  - **What the player sees:** you step through an ordinary office doorway and the room keeps
    going. The ceiling is so high its grid of panels reads as a starfield of dim rectangles; rows
    of giant pillars 24 m apart march away until they're just darker bars in yellow haze; the far
    wall is a faint, slightly darker band 200+ m away that never quite resolves. Turn around and
    the wall you came through is a 26 m cliff of wallpaper with two tiny doorways at its foot.
    Fog here is thin (≈0.009–0.015), so the space fades softly to near-black instead of popping.
- [x] **M3.5** Procedural textures + lighting system → *vibe checkpoint*
  - **What it looks like:** saturated mono-yellow partitions with faint chevron stripes and damp
    streaks creeping up from the carpet; an off-white T-bar ceiling with brown water rings that
    never repeat; humming troffers in a staggered grid; brown carpet with irregular dark wet
    patches. Light is baked per chunk and blocked by walls, so a dead room next to a lit corridor
    is genuinely black. The Pit Room reads 0.00 light: you stand in total darkness looking out
    through a doorway at a bright, normal office.
  - Tuning found & fixed: light field saturating everywhere (kernels now area-normalised),
    texture-space wet patches tiling every 2 m (moved to world space), pool point lights shining
    through walls (gated by the baked field), lintels floating in open biomes.
- [x] **M4** Player systems (stamina, flashlight, sanity, footsteps, noise events)
  - Measured: stamina −18/s sprinting, locks at 0 until 30, regen after 1.2 s; flashlight −1 %/s
    with sputter < 15 %; battery pickup +45 %; sanity −1.4/s in an anomaly room.
- [x] **M5** Audio engine with the full sound set
  - All recipes verified producing signal on the master bus in headless Chrome (analyser RMS);
    subjective quality is covered by the manual playtest script.
- [x] **M6** Entity (mesh, animation, perception, A*, brain) + pathfinding tests
  - 6 pathfinding tests (25 random mazes vs reference Dijkstra; agreement with flood fill on
    real chunks). Measured chase beat: sighted → ALERT 0.33 s, cue 0.35 s, CHASE 2.45 s,
    caught at 5.75 s from 18 m. Fair spawn at 77.7 m, out of view.
- [x] **M7** Director, notes/lore, exit, and win/lose flow
  - End-to-end in headless Chrome through the real UI: menu → PLAY → read a page (paused) →
    5 pages → FINALE + exit revealed → touch exit → WON screen → TRY AGAIN → caught → jumpscare →
    DEAD screen; records persisted. Small Door carries you 191 m into a hall; the Loop jumps you
    back one period three times in a row.
- [x] **M8** UI polish, settings persistence, post-FX, quality tiers, debug overlay, README
  - All tiers settle at 60 FPS on Iris Xe (Low 0.75× res + CSS vignette, Medium, High with
    flashlight shadows + cookie). Settings survive reload.
  - Long walk (2.2 km at ~4× sprint speed through warren → stairwell → expanse → megastructure,
    with a floating-origin shift): avg 16.67 ms, max 17–21 ms except two single 33 ms frames;
    heap flat at 75–96 MB. 10 restarts: listeners 34 → 34, geometries 354 → 354, 60 FPS.
  - Found & fixed: late shader compiles (warm-up now compiles screen and render-target
    variants), the Small Door portal switching every shader to a clipping-plane variant (now an
    oblique near plane, no variants), the flashlight toggling light count, a portal uniform bug.
- [x] Self-review pass against the brief (below)
- [x] Manual playtest script (below)
- [x] **M9** The Striders (added after release, from a reference image): a second, very different
  threat, and more dread overall
  - **Body:** a lumpy glossy-black knot crowned with 7 flattened, leathery fingers; four long
    legs of three twisted sinews each (parting and rejoining, crooked knees, a loose thread
    sagging off each), three-toed claws, and a limp forked tendril on a damped spring. Everything
    but the knot is ~3,500 vertices of tubes rewritten on the CPU each frame from a procedural
    gait: feet stay planted until they stray, then step (never two neighbours at once), splay
    wide to listen, squeeze in against corridor walls (raycast), tuck in when frozen. Behind the
    fingers: a wet red pit ringed with pale teeth, seen only when the crown opens.
  - **Behaviour (StriderBrain):** blind, hunts by sound. ROAM/STILL → LISTEN (stops, jerks
    toward the sound, clicks) → certainty from further noises → RUSH at 6.4 m/s (faster than a
    sprint) to the latest sound → FEEL (legs sweep, wider touch). It never rushes before
    clicking for ≥ 1.0 s (0.5 s mid-hunt), and one sound never causes a rush. Touch = death. It
    freezes, deaf and harmless, while the Tall One is in ALERT/CHASE, so the two threats never
    stack.
  - **Director:** none for the first 40–70 s; 2 in build-up, 1 in a peak, 0 in relief (they walk
    off and despawn unseen), 2 in the finale. Fair spawns: 30–58 m away, never within 26 m,
    never in line of sight, mostly in the half of the world you're facing. New set piece:
    claws skittering through the ceiling void over your head, lights dipping as it passes.
  - **Dread:** synthesised claw clicks, accelerating echolocation clicks and a throat rattle,
    a shriek on the rush, sinew creaks and tar drips; wet black prints (instanced, drying over
    150 s); a VHS tracking roll, throb and closing vignette when something is within 12 m;
    distant clicking in the ambient mix; low-sanity silhouettes are sometimes a Strider; a
    Strider jumpscare (crown torn open in your face, legs planted around you); page two now
    teaches the rule; a one-time hint when one first listens near you.
  - Measured (headless, Iris Xe, 720p): three Striders animating on screen cost **0.94 ms CPU
    per frame** (worst 2 ms), +10–15 draw calls; 30 s of three rushing Striders and 100 s of
    walking with spawn/despawn churn: **0 frames over 33 ms**, heap flat, listeners and
    geometries constant over 5 restarts. 7 new unit tests. (That day the headless browser ran at a
    flat ~56 Hz cadence, 17.7 ms, for every scene including the unchanged 2.5 km baseline walk, so
    frame averages are not comparable with the earlier 60 Hz runs; the baseline walk itself had 0
    frames over 33 ms.) The full E2E run (menu → pages → win → retry → caught) still passes.
- [x] **M10** Abandoned furniture, like the Backrooms films
  - **19 procedural pieces** (merged primitives, vertex-coloured, lit by the light field): office
    desk, CRT monitor (and one left on, with animated static and a hiss), filing cabinet (and one
    tipped over), three kinds of cardboard boxes (pair, tall stack, spilled with papers), steel
    shelving with boxes, a stack of chairs, a knocked-over office chair, water cooler, wet-floor
    sign, traffic cone, a stained mattress leaning on a wall, folding table, a camcorder on a
    tripod with its red light on, a worn sofa, loose papers.
  - **Placement** (FurnitureLayout, deterministic per chunk on its own hash stream): per biome,
    each chunk rolls nothing (most), a scatter of 1–3 odd pieces, or a scene gathered within 3
    tiles: an *office* (desk + monitor + papers + the chair pushed back, cabinets, boxes), a
    *storage* corner (shelves, stacks, chairs, cones), or an *expedition camp* (table with a TV
    still on, tripod, cooler, sign, cone). Pieces stand with their backs to real walls, pushed
    into corners where there's a side wall, never on anomaly / loop / ramp / landmark tiles, or
    near the spawn, a page or the exit, and narrow near pillars.
  - **Solid** for the player and both creatures: per-chunk boxes the Collision system slides
    against. Every box keeps 0.37 m clear of every tile centre, so the centres paths run
    through are always free and connectivity is untouched (tested).
  - **One draw call per piece type** (InstancedMesh, compact per type, world-space storage so a
    floating-origin shift is a matrix rewrite).
  - Measured: about 60 % of chunks near spawn hold something (mostly 1–3 pieces); 2.5 km walk at
    4× speed: avg 16.67 ms, max 18.2 ms, **0 frames over 33 ms**, draw calls 83–111, heap flat,
    listeners/geometries constant over 10 restarts; walking into a desk stops 0.567 m from its
    centre (0.55 m is contact). 7 new unit tests (51 total). Found & fixed while building it:
    deep pieces failing the centre-clearance check by 1 cm (so no desks/tables/couches ever
    spawned), the tripod built upside down, the mattress leaning away from the wall.
- [x] **M11** Domestic furniture and wrongness (from film stills: a heap of furniture in a hall,
  telephone poles with missing posters)
  - **22 more pieces** (41 total): armchair (beige, pink), three-seat sofa, ladder-back wooden
    chair, bar stool, two-tier console table, dining table, chest of drawers, tall chest,
    nightstand, bookcase with books, floor lamp and table lamp (each also "left on": a warm,
    fog-piercing unlit shade), wooden console TV, slatted crate, a panelled door in its frame,
    a telephone pole (crossarms, insulators, transformer, tags, MISSING posters stapled on),
    wall posters, cables. Instances now carry full rotation (yaw, pitch, roll).
  - **Normal scenes** added: a living-room corner (sofa or armchair, lamps, console table with a
    lamp, dresser, TV console, bookcase) and a dining table in the middle of a room with its
    chairs pushed back (one sometimes knocked over, a lamp or a TV on the table).
  - **Odd scenes**, rolled independently: a *heap* (11–17 pieces, three layers, tipped, on their
    sides, upside down, poking into the ceiling; different every time); a *row* of identical
    chairs a metre apart, facing the wall or the room, with one wrong (missing, turned round,
    fallen); a *circle* of chairs around a lamp that's on (or an armchair, or a TV); a *tower* of
    chairs twisting up through the ceiling; *embedded* pieces (straddling a wall, sunk into the
    carpet at an angle, hanging upside down from the ceiling tiles); a *grid* of lamps left on
    (one off or knocked over); a line of *telephone poles*, each leaning further; the same
    *poster* again and again down a corridor, one crooked. Posters: faceless portraits, "LAST SEEN
    SEPT. 26 1996", the tape's own date.
  - **Buried tiles:** heaps, circles, dining sets and big wall pieces (deeper than 0.5 m) bury
    their tiles: `WorldGrid.canStep` refuses them (A*, flood fills), raycasts stop at them (sight,
    fog, string pulling, Strider feet), batteries avoid them, and brains close the last metres to
    a target standing in one. A tile is only buried when its open neighbours still reach each
    other inside the chunk without it, so the maze stays exactly as connected: the chunk
    reachability tests now skip buried tiles and still find every other tile in every biome.
  - Measured: 54 % of chunks hold something, ~2.9 pieces per chunk; all 41 types appear over four
    seeds; 2.5 km walk: avg 16.67 ms, max 17.9 ms, 0 frames over 33 ms, draw calls 91–127 (peak
    174 standing in a furniture-dense spot), heap flat, listeners/geometries constant over 10
    restarts; E2E passes. Found & fixed: heaps forming around a pillar, sunk pieces tipping back
    into their wall (invisible), sunk depth capped.

- [x] **M12** Other places (from reference images: a windowed courtyard, a hotel corridor, white
  and teal poolrooms, a dreamcore city with bubbles, endless suburbs, blue hills with a lone
  figure)
  - **Poolrooms** (region zones, 56–120 tiles): white glazed tile on walls, floors, ceilings and
    round flared columns; 26 cm of water over every floor with rippling normals, reflections of
    the ceiling panels traced off the ripples, grazing-angle opacity; animated caustics on the
    floor and the lower walls; a waterline round every wall and column; whiter panel light;
    potted palms, a row of identical loungers, sometimes a wet-floor sign standing in the water;
    thinner pale-aqua haze; splashing footsteps, lapping water, drips.
  - **Hotel wings** (60–128 tiles): corridors every 6 rows / 10 columns, the rooms between them
    sealed (buried + no-spawn); cream damask paper over a wainscot with a chair rail and skirting,
    patterned red-and-gold carpet, plaster ceiling; a dark wooden door with number plate and
    card lock every other tile down both sides, a lit sconce between each pair, EXIT signs at
    every crossing and over every way out; a lift arriving somewhere else now and then.
  - **Courtyards** (a kind of megastructure hall): facades on every wall (a window per 2 m bay
    per 3.2 m storey, 7 % lit, 14 % of those with someone standing in them), lawns with paved
    paths every 7 tiles, benches and street lamps along the paths (the lamps bake light like low
    panels; no ceiling panels at all), trees; near-black haze; crickets and wind.
  - **Dreamscapes** (another kind of hall), three variants: walls and ceilings show a panorama by
    view direction (unlit, unfogged); a sky dome and sky-flagged LOD faces carry it past the
    detailed area so it has no edge; daylight or moonlight from a second light-field channel;
    fog in the horizon colour that never darkens and is thick enough to hide where detail ends.
    *Meadow*: soap bubbles (thin-film iridescent shader, each drifting on its own loop), a few
    trees, a hazy city skyline, birds. *Suburbs*: two-lane roads every 6 rows (centre dashes,
    edge lines), identical red-roofed houses on 5-tile lots (each buries its 3 × 3 tiles, faces a
    street, porch light on in broad daylight), street lamps on alternate sides, trees in the side
    yards, rows of the same house painted into the horizon with telephone wires. *Hills*: deep
    blue hills under pink clouds and stars, a mirror lake that reflects the sky, a lone lamp now
    and then, a distant chord; and a figure who always stands 30–38 m away, facing you.
  - **Plumbing:** wall faces carry a style per side (packed next to the manila flag in the
    per-instance data), floors a per-vertex style, ceilings a per-instance style; one texture
    array holds every new surface. Zone rules in the edge resolver (pool open plan inside,
    protected hotel walls, doorways only where corridors meet the outside). Fog colour and far
    blend follow the camera's place (the far blend rides in the integer part of the fog density
    uniform, so every material's fog changes without touching each one). LOD gets per-style
    colours and sky faces. Footsteps pick a surface (carpet, water, grass, hard).
  - Measured: walking each place at 8 m/s holds 16.67 ms average, max 18.1 ms, 0 frames over
    33 ms (hotel: ~1,280 furniture instances in view, 402 k triangles, 102 draw calls); 2.4 km
    walk and 10 restarts unchanged; E2E passes. 9 new tests (62 total). Found & fixed while
    building it: tree canopies cracking apart (displacement by vertex index split shared
    corners), baked "dry patches" tiling every 2 m on the lawns, ring outlines on the cloud
    puffs, the sconce shade facing the wall, the yellowed-tile tint leaking onto pool ceilings,
    a band of Backrooms showing through the sky past the detailed area, a new drip sound
    silently replaced by the Striders' drip of the same name.

- [x] **M13** The level layout (from a brief: varied heights, diagonal geometry, pits, seeded
  random generation with full reachability, rooms with limited entrances; reference stills of a
  pit grid, a house in a dark room, a lit Christmas tree, strewn books and a lone door frame, a
  ladder to a hole in a wall, a white room with a hole and a chair, angled corridors, stairs)
  - **Region layouts** (`Layout.js`): each 512 m region is built whole. Fixed areas first (halls,
    the pool complex split into tiled rooms, the hotel wing, a plain room round the start and
    each page, gate stubs on the borders where regions meet), then random rooms by biome until
    half the region is taken. Every side of every area is probed outward for something to join:
    a shared wall (a door), a straight corridor (sometimes two tiles wide), or a 45° corridor
    (a staircase of tiles between two diagonal walls, ending on another room's face or side).
    Kruskal over the candidates, never giving an area more than three doors; required areas
    left out get a corridor dug to them; anything else unconnected becomes solid ground. Then a
    few loops (≈5 % of rooms, only between rooms at least six apart), some of them crawlspaces.
  - **Heights**: rooms may be sunken (1–3 m, stairs down), raised (0.6–1.6 m) or tall (+1.8–5.5 m);
    corridors may be low (2.15–2.35 m) or crawlspaces (1.45 m). Every door joins equal floors: the
    rooms carry their own stairs or smooth ramps (≤ 0.8 m rise per 2 m tile) inward from the
    door, rooms whose stairs don't fit are flattened, and straight corridors between rooms at
    different levels often become a continuous slope. Big rooms may hold a raised platform with
    railings and its own stairs. Headroom never drops below 1.45 m; rooms with stairs up to a
    higher door raise their ceiling to clear the top step.
  - **Diagonal geometry**: room corners cut off at random angles (legs 0.8–4.5 tiles), free-standing
    angled walls in big rooms, 45° corridors. Rendered as turned wall boxes, clipped per chunk,
    collided with as segments (bodies slide along them); the tiles behind them are buried, so
    pathfinding, sight and furniture never cross them. Wallpaper runs along the wall in world
    space (no stretching, no seams at chunk borders).
  - **Pits**: waffle grids (1- or 2-tile holes, 1-tile walkways, like the reference), a ledge round
    one big hole (sometimes with a bridge), or scattered holes, each kept only if the room stays
    connected; 1.2–9 m deep, the light falling off with depth so they read as holes. Never on
    doorway approaches, stairs, the start, the exit or a page.
  - **Crawlspaces**: the player crouches automatically near one and can't stand up into it; the
    entities' pathfinding treats them as closed. They're only ever on loop corridors.
  - **Set pieces** (≈2 % of rooms): the blue house (stone porch, white railings, porch light on)
    in a dark, 8.5 m tall room with toys on the floor; a Christmas tree with coloured bulbs and
    presents, the only light in a dark room; books strewn round a free-standing door frame, a
    radiator; a ladder up to a black hole 5 m up a wall; a white plaster room with a plank floor,
    a hole in the wall and a chair pulled up to it.
  - **Level map** (admin M, twice to zoom out): the layout round you from the region data, rooms
    shaded by height, pits by depth, stairs/ramps, crawlspaces, platforms, diagonal walls, doors,
    the start, pages, exit and you, with the region's statistics. F3 names the area underfoot.
  - Replaced: the per-chunk recursive-division maze with its knock-outs and repair pass, and the
    old stairwell terraces (the new pits, sunken rooms and platforms cover them).
  - Measured: layouts build in 25–85 ms per region (a whole region's 324 chunks generate in
    0.3 s); every region checked is one piece; the 2.4 km walk averages 16.67 ms with two single
    33 ms frames (new regions being planned); E2E passes; the themed places look as before.
    10 new tests (72 total). Found & fixed while building it: a page landing on a region's edge
    made a zero-width room that captured the whole region; a room next to a raised room got
    stairs up to the door under its own low ceiling; pits lit like the floor read as flat
    patches; the stepped walls hidden behind diagonal walls poked through them; the hole in the
    wall was drawn inside the wall.
- [x] **M14** Hazmat teams, admin third person, open expanses, and two see-through bugs
  (from reference stills of a yellow hazmat suit front, side and back, and of the player
  character: a walking log with a face and a club; and a brief: NPCs in twos and threes that
  wander and fight or flee other entities; the map fully random, with huge open spaces that
  feel infinite and places with many ways in and out; blank spots you can see out through; the
  stairs)
  - **Hazmat teams** (`Hazmat.js`, `HazmatBrain.js`, `Hazmats.js`): up to two teams of two or
    three, spawned fairly (34–70 m, out of sight, never within 28 m), removed when everything
    left of them is far and unseen. Bodies are skinned meshes (one draw for the suit, one for the
    visor): a baggy creased suit with the hood, dark visor and rubber gasket, zip up the back,
    black buttons front and back, vents, dark gloves with black-and-yellow cuffs, orange rubber
    boots; the leader carries the radio pack. Each holds a torch and a pipe, crowbar or fire axe.
    Posed every frame: a human walk and run, the torch held out and aimed where they look, a
    fighting crouch and an overhead swing, and a fall (back or front, or a slump when there's no
    room) that leaves the torch burning on the floor for a while. The leader walks routes; the
    others follow its breadcrumb trail (so they turn the same corners), keeping their place in
    file. They stop to sweep their torches, talk on the radio, and look at you when you're near.
    Anyone who sees the Tall One or a Strider calls contact; after a beat the team fights (more
    likely three than two, a Strider than the Tall One, a frozen Strider most of all) or runs
    somewhere out of its sight and regroups. In a fight they spread round it and swing: each
    blow staggers the Tall One (5 drive it off for 45 s) or folds a Strider up for 0.75 s so it
    can't touch anyone (4 kill it: it drops into a heap and lies there). The Tall One now hunts
    people it sees when it isn't after you (not while the director keeps it away from you),
    takes whoever it reaches after an unbroken grab, and stands over them; a Strider that walks
    into one kills them. A loss usually breaks a team. Their footsteps, shouts, radio and blows
    are noise the Striders (and the Tall One) hear. The nearest 1–3 torches are real spot lights
    (per tier), every one has a beam in the haze stopped at the first wall. Sounds: rubber
    boots and suit crackle, respirator breathing, garbled radio with squelch, shouts muffled by
    the mask, swings, pipe ring on impact, a choked scream, the fall; the Tall One's pained
    groan, a Strider's whine and its dying rattle. Sanity: people in sight steady you; bodies
    don't. Admin H goes to the nearest team, or sends one.
  - **Admin third person** (`PlayerAvatar.js`): the log with the big grin, heavy brows, big nose,
    thin arms and legs, bare feet, a club; textured wood grain with cracks down the front and
    bark swirls behind, ringed end grain on top. Waddles, runs (leaning in), crouches (a deep
    squat that fits crawlspaces), sways and blinks; its eyes follow the camera. The camera orbits
    behind and over the shoulder, pulled in front of any wall and under the ceiling; pages are
    found from the head, and the torch is held at the face.
  - **The map** (`Layout.js`): open expanses (by biome, in about two thirds of regions), 60–220 m
    across: office floors of free-standing partial walls (straight or L, each kept clear of every
    other and of the outline, so none can ever wall anything off), pillar forests, or bare
    carpet; low, ordinary or soaring ceilings; angled walls and cut corners; as many ways in as
    fit along their sides. About one room in five is a hub with 4–6 ways in and out. Coverage
    and loop share are rolled per region, so regions range from packed to sparse. Layouts build
    faster than before (median 11.5 ms, worst 41 ms).
  - **See-through gaps**: walls between solid ground and the tiles walled off behind a diagonal
    wall were all left out; at random-angle corners some of those edges are partly in front of
    the diagonal, so you could see out through them. Now each such edge is kept unless it lies
    wholly behind a diagonal wall (a new chunks test checks every edge onto solid ground, and
    fails on the old rule). **Stair gaps**: each stair tile drew the risers between its own
    treads but not at its ends, leaving a one-step slot at the foot of every flight and between
    stair tiles; the risers at both ends are drawn now, and treads sit where the walked slope
    passes their middle (feet within half a step, not up to a whole one). Every stair tile was
    also checked walkable end to end (2,652 tiles, none blocked).
  - 8 new tests (80 total); layout tests updated for the new rules (ordinary rooms 1–3, hubs up to
    6, expanses many; loops within the region's share).

- [x] **M15** The async foundation, and the hazmat torch beams
  - **WorkerPool** (`src/workers/`): module Web Workers, as many as the CPU has cores less one
    (config `workers`, capped at 6). `run(type, payload, { transfer, priority, affinity, signal,
    timeoutMs })` returns a promise. Lower priority numbers go first; one affinity key always
    lands on the same worker (so its caches, like a region's layout, are reused); an AbortSignal
    cancels; a task past its timeout is abandoned and its worker restarted. A worker that crashes
    is replaced (up to `maxRestarts` in a row), and `broadcast` set-up (the world seed) is
    replayed to it. With no workers (none supported, `count: 0`, or they won't start) the same
    tasks run on the main thread through the same TaskHost, crossing the same structured-clone
    boundary, so results are identical. Stats per task type (count, average and worst run time,
    queue wait) and totals (done, failed, cancelled, timed out, crashes) show in F3.
  - **Tasks** (`tasks.js`): `echo`, `world:init` (build WorldPlan + RegionGenerator +
    ChunkGenerator from the seed, exactly as World.load does) and `chunk:generate` (refuses a
    stale seed). Chunks cross threads through `chunkTransfer.js`: every buffer of the chunk goes
    in the transfer list, so nothing is copied; `unpackChunk` adopts them into a (pooled)
    ChunkData; `chunkDiff` compares two chunks byte for byte. Light baking and pathfinding are
    the next entries in the same table.
  - **In the game**: the pool starts at boot and is pointed at the world's seed on every load and
    restart; in the background a worker builds the start chunk and the game checks it matches
    the main thread's byte for byte (F3: "world check"). Streaming still runs on the main thread;
    nothing waits on the workers yet. Measured in the browser: 6 workers, the check passes on
    the menu and in a run; 24 chunks across 4 workers in 0.93 s from cold (a fresh worker's
    first chunks are slow, ~250 ms, while its JIT warms up and it builds the region's layout;
    that's the thing to warm up before streaming moves over).
  - **Determinism**: 20 new tests (100 total), including chunks built on three real worker
    threads in shuffled order for two seeds matching main-thread chunks byte for byte.
  - **Hazmat torch beams**: the light cone was built backwards (wide at the torch, narrowing away
    from it), so close up it showed as a big white disc at the hand. It's narrow at the lens and
    widens outward now; checked in a blackout from the side and close up.
- [x] **M16** The Async Foundation base, its crew, and the real world through its door
  - **Where**: one per world, planned from the seed on its own random stream (so nothing else in
    the plan moves): 420–640 m from the start and 110–250° off the first page's heading, outside the start region, never in a
    region that already holds a forced hall, and at least 12 tiles clear of every page and the
    exit. The plan reserves a 64 × 62-tile footprint: the real world (64 × 46) to the
    north, the base (24 × 16) below it, the door in the base's north wall. The region's layout
    gets the base as a required plain room (no pillars, ways in only along its sides, at least
    three tiles from a corner, never through the north wall except the door) and the real world
    as a forced dreamscape hall (variant 3, sky ceiling `SKY3`) whose only door is that one.
    Measured over 5 seeds: 438–592 m out, every walkable tile of the base's region reachable from
    the door, the real world reachable only through it.
  - **The base**: new wall and ceiling styles (`BASE`: cold white panels, hazard stripe, its own
    fog), a light on every third tile, always on. Furnished from `BaseTemplate`: the ASYNC
    FOUNDATION sign over the door (text fitted to the board), floodlights, lockers, a generator
    with fuel barrels and cable, three consoles with live screens, a map board, supply shelves,
    a table with paperwork, crate stacks, cots, a crate to sit on, and sandbags two tiles inside
    each way in. Wall pieces slide along their wall past a doorway, decided from the region's
    layout (not the chunk's edges) so every chunk agrees; interior pieces bury their tile even
    at a chunk edge (the room is open, so that can't cut anything off); sandbags keep off the
    crew's stations. New pieces: generator, lockers, sandbags, sign, floodlight (bakes light),
    map board, barrel, cot, console.
  - **The real world**: a daytime sky panorama (clouds, distant roofs, a water tower), grass,
    paving and asphalt from the existing surface array, fog that barely thickens. Laid out in
    14-tile periods: a street with a centre line and kerbs, pavements, front paths, houses in four
    colours on their lots with a car in the drive, mailboxes and telephone poles along the kerb,
    hydrants, picket fences, trees; a concrete path from the door to the street.
    New pieces: three cars, mailbox, picket fence, hydrant, two more house colours. Counted in
    one seed: 36 houses, 10 cars, 45 mailboxes, 30 fences, 12 poles, 12 hydrants, 15 trees.
  - **Safe places**: the Tall One and the Striders never spawn in the base or the real world
    (`inSafePlace`); they can still follow you in. Entering either the first time shows a line
    ("async foundation · outpost 7", "outside. an ordinary afternoon."), F3 names them, and admin
    V visits both.
  - **Hazmats near it**: within 230 m, up to 4 teams (from 2), respawns in 8–25 s, 60 % of spawns
    round the base, and half the routes of teams within 100 m of it go to it.
  - **The crew** (`HazmatCrew`, 10 people, 4 armed): turns up when you come within 120 m unseen,
    leaves when you're 200 m off and nobody's looking. Guards at up to two ways in, a lookout by
    the door, and the rest at stations in the template: typing (hands on the keys, head down),
    on the radio (hand to the hood in bursts), pointing at the map, on one knee at the generator,
    carrying crates between the stacks (kneel, lift, walk it over, kneel, set it down), sitting.
    A worker whose piece slid along its wall goes with it. They look up at you when you're close.
    Attacked: ALERT → DEFEND (the armed fight; from a Strider the unarmed crouch and keep still,
    creeping off only if it comes within 3 m; from the Tall One they run for the door) → RECOVER
    (back to their posts) → WORK. A death they didn't see still tells them what did it.
  - **Fighting Striders, fixed for everyone**: the trace showed swings always missing a rushing
    Strider (it closes 2.7 m during a swing) and guards standing inside its reach. Now a blow lands
    on whatever comes into reach while the pipe comes down; they time a braced swing against a
    rush from its own closing speed; between blows they step back to 3.8 m (`striderBackOff`);
    and a blow stops a rush dead (it listens again). In three runs of the base scenario the crew
    killed a Strider coming in through a way in twice (losing one and three of the armed); the
    third time it was down to 2 of 4 hits with four of them dead.
  - **Also fixed**: a Small Door anomaly could seal a stub corridor (`flatArea` now checks
    region stubs); hazmat heads and torch arms followed the look pitch too far.
  - **Tests**: 8 new (108 total): base placement and the door, the real world's single way in,
    whole-region reachability, base and street furniture, free crew stations and crate stacks,
    and the crew at work and against a Strider; the worker determinism test now includes each
    seed's base and real-world chunks.

- [x] **M17** The Async look, the real-world building, smarter hazmats
  - **Hazmats**: the torch, weapon and tools are separate meshes on the hand bones, so they can
    be slung (a rifle across the back, a pistol on the hip, a pipe over the shoulder) while a tool
    is in use, and fly out of the hands on death (bouncing, sliding, rolling to rest; a dropped
    torch keeps lighting the floor). About a third carry a pistol or a rifle (its light under the
    barrel): they keep their range, aim, fire (rifles in bursts), reload, back off from Striders
    with the gun on them; each shot is a noise heard 45 m off and a flash of light. Halts:
    everyone picks something by what they carry and starts in their own time (radio, point,
    signal; clipboard, scanner, camera with flash; cover with the gun up; kneel; rest). Each body
    has its own stride, arm swing, posture, breathing, torch height, look speed, maybe a limp, and
    fidgets when idle; each person their own pace, reaction time and turn speed. Crew: rifles at
    the ways in, pistols by the door, a worker doing the rounds with a clipboard (11 in all).
    Measured in the harness: a rifleman killed a Strider with 4 hits in 13 shots, a pistol pair
    with 4 in 14; nobody lost.
  - **Async look** (from reference images): the A-SYNC logo drawn procedurally (sign, wall
    panels, whiteboards); the base in grey-green blockwork with grey tiles and a clean grid
    ceiling, electrical cabinets, black frames round its ways in; outposts of Async gear in the
    Backrooms within 170 m of the base (scaffolds, tarped stacks, blue drums, white tiles over the
    carpet, tripods).
  - **The real world is now the Async building** (FacilityPlan, 64 × 30 tiles between the base
    and the street): lobby, two corridors and a spine down to the base's door, twelve rooms whose
    kinds are shuffled per world (labs, offices, control, storage, archive, break), explicit
    doors in the layout; new surfaces (board-marked concrete, white lab panels, terrazzo, grey
    tile, grid ceiling, painted slab, a glass-and-concrete tower facade on the street side); every
    light on; rooms furnished by kind (lab benches, wall cupboards, desks with monitors and chairs,
    consoles and cabinets, a reception desk, glass doors). The street (now 22 deep) keeps its
    houses, with a forecourt of planters and benches.
  - **Tests**: 108; the base tests now cover the building (its rooms in the layout, the street
    opening only into its lobby, the real world meeting the rest only at the base's door, rooms
    furnished).

- [x] **M18** Scientists, teams that help each other, no street
  - **The street is gone**: the building is the real world now, sealed; the base's door is the
    only way in. (The street's pieces and the daylight sky stay in the code, unused.)
  - **Scientists** (8): a second body on the same skeleton (lab coat, trousers, shoes, a face;
    per person skin, hair style and colour, glasses, beard, blue gloves) and new poses (test tube
    held up, talking with their hands, sitting at a desk, arms folded, hands in pockets). Their
    stations are read off the building's real furniture once it's loaded (either side of each lab
    bench, desks, consoles, whiteboards, cabinets, the drinks machine and cooler); two talk in the
    lobby, one walks the rounds; spare stations are where they move to every 45–130 s. They switch
    between their work and what they carry (test tube, tablet, clipboard), talk to you when you
    stand close, speak without the radio, and hide from Striders or run for the lobby.
  - **Radio calls**: contact, gunfire and a death are calls; the nearest free patrol within
    `answerRange` acknowledges, runs there in file and halts with guns up, cameras out.
  - **Tests**: 110 (the scientists at work and never inside anything; a team answering a call).

- [x] **M19** Sounds: per-person voice pitch; two-way radio (answers, "copy" acks, calls for
  help with control answering); murmured conversations with replies through masks; coughs,
  panting, idle static; "man down" called twice then silence; open-mic death hiss; keyboards and
  shoes in the building. All 29 hazmat sound kinds checked in the browser with audio running.

- [x] **M20** Bodies and manners: a patrol that sees a body (anyone's, dead 3 s+, within 16 m)
  goes to it; the leader kneels by it and radios it in, a camera comes out, guns cover; each team
  checks a body once. Everyone steps aside (to the clear side, watching you) when you walk at them
  or stand close; the crew and staff only when you're right on top of them. Tests: 112.

- [x] **M21** Blood and deaths: `Blood` (instanced drops with gravity that splat where they
  land, splats recycled oldest first, a ragged pool that spreads under the body from where its
  chest came down; follows the floating origin, cleared each run). Seven death motions picked by
  the killer and the room (back, spin, thrown by a Strider, front, knees then face down, side,
  slump). Checked in the browser for every style.

- [x] **M22** Strider strikes and black blood: touching someone starts a strike
  (`striders.attackSeconds`: it stops and turns, the rig rears, opens the crown and stabs both
  front claws down on them); the kill lands at `attackHitSeconds` unless a blow stuns it first.
  A second `Blood` in black for the Strider and the Tall One: a spray on every hit, a pool where
  a Strider dies. Strike sound: wet clicks, the claws' rush, a crack. Tests: 113.

- [x] **M23** Strider swings instead of touch kills: anyone within `striders.swingReach` gets a fast
  one-claw swing (alternating claws), the claw landing at `attackHitSeconds`, then
  `swingCooldown`. It lands by `hazmats.swingHit` (standing / walking / running) and only in
  reach; a stun breaks it off. A hit wounds (`hazmats.hp` = 2): knockback, a stagger (doubled
  over, no movement), blood, a limp and drips after; a hit they didn't see coming is contact for
  the team. In a melee team's fight: a miss, a wound, blows back, a wound, a kill, the wounded
  survivor escaped. Tests: 113. (Since: a Strider takes `hazmats.striderHits` = 8 blows to kill.)

- [x] **M24** Dismemberment, and feet: a Strider's wounding blow takes an arm off
  (`hazmats.severWound` 0.35; the gun arm leaves them unarmed until the body is reused), its
  killing blow a head, arm or leg (`severKill` 0.65). `HazmatRig.sever` cuts the part's
  triangles out of the skinned suit (and visor, for a head) by dominant bone into a loose mesh,
  shrinks the bone on the body to its joint, puts a raw stump on the parent bone, and flings the
  part through the drops physics; whatever was in that hand goes with it (a torch stays lit).
  Blood sprays from the joint. `resetBody` makes a reused body whole again. The box soles under
  hazmat boots and scientists' shoes (the square slab under their feet) are now rounded soles.
  Verified headless: headless / armless / legless bodies, parts on the floor, rounded feet.
  Tests: 114.

- [x] **M25** Ragdoll deaths, gore, voices that take turns.
  - Deaths are physical: `Ragdoll` in Hazmat.js is 16 verlet points (a rigid torso of
    pelvis/chest/neck/shoulders/hips, the top of the head, elbows, wrists, knees, ankles) with
    sticks, gravity, floor contact with friction, walls (`rig.blocked`, checked at the halfway
    point too so a thin wall can't be skipped), knee/elbow hinges and no-fold limits. It starts
    from the posed skeleton with a shove per death style (thrown, back, spin, front, knees, side,
    slump; `deathForce` 1.5 for a Strider), sleeps once still, and the skeleton is laid along the
    points (torso frame, then each limb bone aimed at its next point). This replaced the keyed
    lying poses whose arms and legs stuck up. `onFall` fires when the chest reaches the floor.
  - Strider kills throw bodies more often (a wall 2.2 m back is enough; the walls stop them).
    Parts fly harder; stumps pump blood in beats for a few seconds (`_spurts`); a wet `gore` sound.
  - Voices: the synth schedules speech. One talker at a time on the radio net (others wait their
    turn or drop it), nobody starts a line mid-sentence, at most two conversations in the air,
    urgent calls (contact, panic, down, callout, shouts, death) always get through. Random start
    offsets, word counts, levels and radio filtering per line. Fixed: every sound's mixer was
    disconnected after a fixed 6 s, cutting off long radio exchanges mid-word; it now lives as
    long as the (possibly delayed) line.
  - A body's place (`m.pos`) moves to where it came to rest, so the ones who check it go there.
  - Tests: 116 (every death style ends flat and outside the wall; the voice scheduler).

- [x] **M26** Death cries and a creepier Strider.
  - Synth voice primitives: `_cry` (a trembling, optionally growling saw through three vowel
    formants, with a pitch curve, masked or open, fading or cut dead), `_gurgle`, `_crunch`,
    `_rattle`.
  - `_deathCry`: eight kinds, never the same twice running, every parameter rolled fresh: a
    scream choking into blood, a shriek cut off by a crack, drowning, sobbing down to a moan, a
    howl with the voice breaking, strangled gasps and the rattle, a bellow and groans, a scream
    keyed into the radio with the channel left open (suits only). Scientists' are unmasked; a
    Strider kill adds bone breaking; sometimes a death rattle after.
  - Strider: `striderVoice` every `audio.strider.voiceInterval` (within `voiceRange`): broken
    mimicry of a person talking (sometimes a radio squelch made with its mouth), wet breathing
    through teeth, a low two-voice moan beating against itself, teeth chattering over a grind,
    distant keening, a wrong stuttering chuckle. Listening clicks stutter and pop over a beating
    drone; it sniffs before the hear-clicks; a human-like scream and a roar in the rush; a shriek
    when hit; a falling wail and gurgle when it dies; joints pop in its steps.
  - Verified in the browser: all eight cries and six voices play, no errors, audible peaks.

- [x] **M27** Fear, first aid, guns off the dead, the base alarm.
  - Fear: each person has a `nerve` (0.55–1.45) and a `fear` 0..1 that rises watching a threat
    (closer and the Tall One more), being hurt, and seeing someone die near them, and wears off
    when it's quiet. It slows their reaction at contact, lowers the team's odds of fighting
    (`hazmats.fearFight`), shakes their aim and hurries it (`fearAim`); past `boltFear` someone
    may break and run alone (screaming), then come back once they've got some distance.
  - Errands (`HazmatSquad._errand`: go there, face it, do it, done; dropped if it stops being
    quiet), planned every second or so while calm (`_planErrands`):
    - First aid: the nearest unhurt one goes to someone hurt and works on them (`aidSeconds`);
      the patient waits bent over; alone, they see to it themselves. It stops the bleeding and
      the limp and gives back a blow. The base crew's wounded are seen to by a scientist if one's
      free within reach (`crew.medics`). A patrol stops for it.
    - A gun off the dead: someone without one (not a scientist, not one who lost that arm) walks
      to a dead friend with a gun, kneels, and takes it (`HazmatRig.takeWeapon` builds it into
      their hand; a rifle means the torch is put away; the body's is hidden). Crew workers do it
      too, and then fight with it.
  - The base alarm: the guards' or the scientists' contact call reaches the other half of the
    base within `base.alarmRange` (`HazmatCrew.alarm`): the scientists take cover when the guards
    shout, and the guards go to it when the scientists scream.
  - `_fresh` (unhurt since they arrived) now decides when a body is made whole again, so a
    patched-up amputee doesn't grow the arm back.
  - A new `aid` sound (tape torn off the roll, the wrapper).
  - Tests: 119 (patched up; the terrified one bolts and the steady ones stay; a gun taken off the
    dead). Verified in the game: a death, the survivors flee, regroup, one patches the other up,
    then walks back to the body and takes its pistol.


- [x] **M28** Everything from the suggestion list.
  - The player: `Wounds` (two hits from people kill; slow, bleeding, red edges; `player.wounds`),
    `PlayerGun` (a pistol or rifle off the dead: magazine and spare, bursts, reload, recoil into
    your aim, muzzle flash on the shared flash light, a view model with its own flat material lit by
    the room's light level so the torch doesn't blow it out; shots raycast against walls, floor,
    Striders, the Tall One (`EntityBrain.shotByPlayer`) and hazmats), a radio (traffic from
    anywhere through `Synth._speaker`, Q calls for help (`Hazmats.playerCall`), static near
    Striders), `Hiding` (desks, tables, benches, cots, the reception counter, lockers, lying among
    the dead; `PlayerController.anchor` holds you in place; breathing is a noise, holding it is
    silent until the gasp; Striders can't catch you in a locker and only by feeling right on you
    under something; the Tall One sees you only within `hiding.seenWithin` or if it saw you go in).
    Input handles mouse buttons; new actions fire / reload / radio / holdBreath (rebindable). HUD:
    subtitles, ammo, the radio light, the breath bar, hurt and hiding overlays (locker slats).
  - Searching bodies (`Hazmats.search`, `Corpses.search`): batteries, the gun and rounds, the
    radio, a tape (`Stories.tape`: the team's own log, time-stamped, and their last words) or a
    scientist's notes, shown in the reader (tapes monospace on dark, with `Synth.tape` playing).
  - People: names and callsigns (`Stories`), unique among the living; every team keeps a log.
    Reactions to the player (`HazmatSquad._playerNear`, `_greet`): waves, warnings to run,
    escorting home (waiting when you lag), blame for leading a monster onto them, wariness, warning
    shots, fighting you when hostile (the player is a Threat of kind 'player' once `rep` passes
    `repHostile`). Madness (`_loneliness`, `_madUpdate`). Wall marks (`WallMarks`: spray-paint
    strokes drawn into one atlas, merged quads, lit like the walls). Flares and radio lures
    (`Gadgets`; spotlights, since the world gates point lights to lit rooms). Dragging the dead
    home (`Ragdoll.hold` pins the ankles). Scientists studying a dead Strider (`Hazmats._study`).
    The base alarm and the rest from M27.
  - Striders: mimicry (`strider:ate` → voices; `strider:mimic` → a call teams answer, the
    voice slightly wrong with a click after), hunting in pairs (`StriderBrain.flank`), hauling
    kills in their jaws (`StriderBrain.haul`, `Hazmats._haul`) to `Nests` (tar, bones, hoods;
    they rest there; old nests from the seed with the dead of a lost team, `Hazmats._oldBodies`),
    lights failing near them (`Lighting.setStrider`).
  - The outpost's `Lockdown`: shutters over every way in (`Collision.dynamic` boxes, so they
    really block), the klaxon, base panels dimmed (`Lighting.dimArea`), turning red beacons.
  - `Corpses`: the dead baked into still bodies (shared geometry, a copied skeleton, their
    parts and dropped kit) when a team leaves; searchable; at most `hazmats.corpses.max`.
  - Fixed on the way: the shared path budget starved whoever asked last (now a slot for the
    longest waiter, `PathBudget`); people walking straight into furniture the grid doesn't know
    about (they plan round it, then step aside, `HazmatMember.move`); a team's fear-bolt that
    picked unreachable places (`awayFrom` walks the maze).
  - Tests: 127 (`tests/aftermath.test.js`: fair path budget, wounds, breath and the gasp, the
    escort, madness, corpses, mimicry answered, the lockdown blocking). Verified in the game in
    three passes with screenshots (searching and the tape; shooting a Strider; hiding in a locker
    and under a table; the greeting, escort, flare and lure, marks, madness and a warning shot; the
    crew dragging their dead; a scientist at a dead Strider; a Strider hauling a kill to a new nest;
    an old nest; a team's dead staying; the lockdown).

## Key design decisions

- **Thin walls on tile edges, pillars on tile vertices.** Reads like real Level 0 and keeps
  collision / A* / line-of-sight on one simple edge grid.
- **World-level pure functions** for everything touching a chunk border; chunks carve their
  interior, then a Kruskal-style repair guarantees connectivity without touching borders.
- **Biome blending via continuous parameters** smoothstepped over 32 m; discrete overlays
  (halls, pits) stay ≥ 48 m from region borders.
- **LOD = merged 4×4-chunk cells with fixed per-chunk slots** (Int16 positions), one draw call per
  cell, vertex-lit from the same light bake as full detail.
- **Light:** baked per chunk (flood fill through open edges, area-normalised kernels) into a
  wrapping light-field texture; dynamic point lights are gated by it so they can't shine through
  walls. "Ambient" bounce is proportional to the field, so dead rooms are truly dark.
- **Custom mouse-look instead of `PointerLockControls`**: the addon rotates the camera inside its
  own mousemove handler and has no invert-Y; look is composed with bob, roll and the jumpscare
  snap in the fixed step. All other addons come from `three/addons/...`.
- **Notes/exit are planned, not searched for**: `WorldPlan` forces halls/landmarks where needed.
- **Portals:** the Loop is a periodic zig-zag (teleport by one period); the Small Door prefetches
  its destination and renders it with an oblique-near-plane camera.

## Risks & mitigations (as built)

| Risk | Mitigation | Outcome |
|---|---|---|
| Draw calls with a 10-chunk LOD ring | Merged LOD cells, frustum culling | 59–118 calls measured |
| Streaming hitches | 3 ms job budget, pools, preallocated buffers, boot warm-up of shaders and buffers | 60 FPS, two single-frame drops in 2.2 km at 4× speed |
| Chunk seams / sealed chunks | Pure border functions + repair + tests | 0 unreachable of 1.15 M tiles |
| Float jitter | Floating origin, integer chunk keys, test | shift observed in-game, no visible change |
| Integrated-GPU fill rate | Tiers, light pool 2/4/6, one post pass, auto-drop | 60 FPS all tiers at 720p |
| Shader recompiles | Fixed light pool, never toggling light visibility, oblique portal clip, warm-up | no mid-walk compiles |
| GC stutter | Scratch objects, reused event payloads | heap flat over the long walk |
| Autoplay policy | Context created on first menu click | verified running |
| Restart leaks | Long-lived pooled systems with explicit `reset()` | listeners/geometries constant over 10 restarts |

## Self-review against the brief

Requirements met are verified above. Deviations and partial items, stated plainly:

1. **`PointerLockControls` is not used**: custom Pointer Lock handling (reason above).
2. **Ceilings** are one InstancedMesh of tile quads per chunk (the brief lists both "instanced
   ceiling tiles" and "merged ceiling planes"); it is still one draw call per chunk and allows
   per-tile stain tinting.
3. **"Dispose textures/materials when unloading"**: nothing is created per chunk. Materials and
   textures are shared, chunk objects are pooled, so there is nothing to dispose. Pools are sized
   in config.
4. **"Zero hitches over 5 km"**: tested as 2.2–2.5 km in-browser at ~4× sprint speed (≈10 km of
   streaming at walking pace). Two isolated 33 ms frames (one missed vsync each) remained;
   there are no multi-frame hitches. 5 km float precision is covered by the unit test.
5. **Quality-tier changes** (manual or auto-drop) recompile shaders once, because the light
   pool size changes the light count. A single hitch at that moment is expected.
6. **Small Door portal view** shows the prefetched destination (2-chunk radius) through thin
   fog; the far end of the hall beyond ~64 m reads as darkness until you step through.
7. **Audio** was verified to produce signal for every recipe, but its *quality* needs ears:
   see the playtest script.
8. **Visual/feel checks** were done with headless screenshots at 1280×720 on Intel Iris Xe; 4K and
   other GPUs were not tested on real hardware here.
9. `src/entity/Entity.js` was rewritten outside this session during M6 (different construction
   helpers); the brain, silhouette and jumpscare were adapted to its API.

## Manual playtest script (10 steps)

1. `npm run dev`, open the page. The menu shows the VHS title over a slowly drifting yellow
   corridor. Click once and the hum starts. Open SETTINGS, CONTROLS and CREDITS, rebind Flashlight
   to G and back, then close.
2. PLAY. Walk, sprint (Shift) until stamina hits 0: heavy breathing, FOV pulse, sprint locks until
   30. Crouch (C) and watch the camera drop over 0.2 s. Strafe and feel the slight roll.
3. Press F3. Check FPS, draw calls (< 200), chunks, biome, fog density and the director log. Press
   N to noclip-fly, then fly 150–250 m in one direction. Watch the biome field change and the
   fog open up in expanses and halls with no pop-in or stutter. Press N again.
4. Find a dark room or stand in a dead-panel area with the flashlight off: sanity drains (F3).
   Turn the flashlight on (F): soft cone with sway lag. Let the battery run below 15 % (F3 shows
   %) and watch it sputter. Walk over a glinting battery to refill.
5. Wait about 40–60 s for the entity to wake (F3: entity WANDER). With headphones, locate its
   limping footsteps by direction, and hear the muffling when a wall is between you. Press T to
   bring it next to you and check the stop-motion walk, stooping and head tilts. Nearby panels die
   one by one as it approaches.
6. Let it see you from about 20 m: it stops, turns, and makes the clicking-groan cue, then
   charges after ~2 s. Sprint away (5.2 vs 5.0 m/s) and break line of sight; it goes to SEARCH.
   Press P to see its path. Then meet a Strider (one appears 40–70 s into a run, or press Y):
   listen for claw clicks, creaks and drips, and look for wet black prints. Walk near it and it
   stops and clicks; stand still and the clicking fades, keep walking and it quickens and it
   rushes you. Crouch past it at 4 m and it never notices. While the Tall One chases you, every
   Strider folds up and goes silent.
7. Get caught once (or press G to toggle god mode off first): camera snaps, shake, scream, hard
   cut to black, tape static, then the "YOU WERE FOUND" screen with stats. TRY AGAIN.
8. Read the first page (walk to the glint near the red door, press E). The game pauses on the
   paper. The hint line points left/right/ahead/behind relative to where you stand; follow it.
   Near a page, listen for paper flutter.
9. Visit an anomaly (F3 "here:" line names them). The Pit Room is black to its threshold. The Hum
   Room is deafening and strobes (off with Reduced flashing). The Manila Room paper looks wrong.
   The Loop never ends when walked forward. The Small Door shows a hall through a closet door
   and puts you in it.
10. Collect all five pages: every light cuts out, "something opened", the entity hunts. Follow the
    low hum to a grey door with a lit EXIT sign on the far wall of a giant hall. Touch it:
    whiteout, room tone, "YOU NO-CLIPPED OUT", best time recorded. Reload the page and confirm
    the settings and best times persisted. Restart ~10 times and confirm FPS and F3 "listeners"
    stay constant.

## Log

- Toolchain: three 0.186.1, vite 8.3.1, vitest 5.0.2, Node 24 LTS (portable, for verification).
- M9: Striders added from a reference image (tall black stringy-legged creature). Iterated on
  headless screenshots: knot enlarged ×1.25, crown changed from a closed dome to upright
  flaps, mouth darkened and given a throat, inner mouth hidden unless the crown opens.
- Admin mode: F4 toggles it (fixed key), X (rebindable) teleports 2.5 m in front of the exit,
  opening the door if needed without starting the finale; infinite stamina; red ADMIN HUD tag;
  admin runs are not recorded. Verified headless: 160/160 sprint samples at 100 stamina (vs
  draining to 0 without), teleport lands 2.5 m from the door, walking in wins, records untouched.
- Admin Z (rebindable): teleport to the nearest awake entity. The landing spot comes from a
  breadth-first walk of the maze from the entity's tile (reachable, same level), picking the
  tile nearest 6 m with line of sight, preferring the approach side; 2.5 m minimum. Verified: 40
  random Tall One placements → 40/40 in sight at 4.5–6.3 m, never in a wall; a corner nook with
  only three seeing tiles → 2.7 m, in sight. With nothing awake it just says so.
- Admin speed: ×1.7 on walk, sprint and crouch (`admin.speedMultiplier`). Measured top speeds
  with admin on: walk 5.09, sprint 8.81, crouch 2.72 m/s (from 3.0 / 5.2 / 1.6); back to 3.0
  when toggled off.
- Fixed while testing it: one-shot key presses were cleared once per *rendered* frame, so on a
  frame that ran no simulation step (common on 120/144 Hz displays) a press of F/E/X/etc. was
  lost. Presses are now cleared after each simulation step.
- Admin V (rebindable): visit the other places in turn (nearest poolrooms, hotel wing,
  courtyard, each dreamscape; since M16 also the Async base and the real world), landing on
  open floor near the middle. Verified headless:
  six presses land in all six places (never buried, never in a wall), the seventh wraps round.
- Admin B (rebindable): into the Async base, on open floor 12 tiles in from its north wall in
  line with the door, facing it; the crew is called in at once (`Hazmats.summonCrew`, which
  skips the out-of-sight rule) if they weren't there. Verified headless: B does nothing outside
  admin mode; in admin it lands inside the base facing the door (yaw 0.000) with the crew at
  work, 10/10.
- Noclip (F3 → N) is faster: 30 m/s (was 14), ×3 holding sprint (was ×2.5), both in config.
  Measured headless: 29.1 and 89.8 m/s, still 60 fps with streaming keeping up.

- [x] **M29** Polish pass.
  - Profiled a heavy scene (base in lockdown, gadgets, two Striders, several teams, ~430k
    triangles): about 18 ms a frame at medium quality; the whole game update is ~5 ms of that
    and the renderer ~10 ms (as before this work). The one real hitch was a cold first draw:
    the wall marks, shutters, gadgets and nests compiled their shaders the first time they
    appeared (up to a second). They're now drawn on stand-ins during the boot warm-up.
  - Risk: a shot jams the gun 5% of the time (`player.gun.jam`): a click until you press R (a
    reload's length), the HUD says JAMMED; bodies carry fewer spare magazines
    (`hazmats.lootMagazines` [0, 1]); searching rustles (`player.searchNoise`, Striders hear it).
  - Hints once per run: after picking up a gun (fire / reload / clear a jam), on first hiding
    (hold your breath), and the first wound says one more will kill you.
  - Tests: 128 (a jam clicks until cleared, and clearing keeps the rounds). The "runs tasks on
    several workers at once" test is timing-based and can fail when the whole suite runs in
    parallel on a busy machine; it passes alone.

- [x] **M30** Sanity from the new content, and shutters in routing.
  - Sanity: a nest within `sanity.nestRange` drains it (`drainNest`), lying among the dead does
    too (`drainPlayDead`), and shocks knock it straight down (`Sanity.shock`): a dead man's voice
    within 40 m or over your radio (`shockVoice`), being wounded (`shockHurt`), watching someone
    die close by in view (`shockDeath`, via `player:shock`).
  - While the outpost is locked down (`Hazmats.locked`) teams outside stop heading for it and an
    escort waits, so nobody walks up to a closed shutter.
  - Tests: 129. Checked in the game: a mimicked voice took sanity 100 → 94, a nest 3 s → 85.

- [x] **M31** Smarter teams.
  - Sneaking: fleeing a Strider that has not rushed, from at least `hazmats.sneakRange`, they
    creep away (`sneakPace`, steps only `noiseSneak` loud) instead of running; once it rushes, or
    comes within 60% of that, or someone has died, they run as before.
  - Memory: where someone died is remembered for `dangerSeconds` (shared by every team,
    `Hazmats.dangers`); patrol routes avoid it (`dangerRadius`, else head directly away from it).
  - Falling back: a team that took a loss or has someone hurt, once regrouped, heads for the
    outpost if within `fallBackRange`.
  - Tests: 131.

- [x] **M32** Bug hunt.
  - Soak (real game, director on, a few minutes: wandering, kills, searching, tapes, gun and jams,
    hiding, the base, lockdown, teleporting off so teams bake their dead): no errors, 16.7 ms a
    frame throughout, heap flat (115–130 MB). Restart after death to people, and quitting mid-run,
    leave nothing behind (wounds, gun, radio, hiding, anchor, corpses, lockdown all reset).
  - Fixed: a recycled chunk buffer kept the old props, furniture, solid boxes and diagonal walls
    beyond its counts (`ChunkData.reset` only zeroed the counters), so the worker-vs-main start
    chunk check reported a mismatch (`propType`) on every seed after the first; now zeroed, and a
    test compares a recycled chunk with a new one.
  - Fixed: an origin shift while hiding would have snapped you back to the old coordinates (the
    hiding spot and its anchor now move with the world).
  - Fixed: the timing test "runs tasks on several workers at once" failed on a busy machine (a
    fixed 800 ms); it now compares three parallel tasks with one alone.
  - Tests: 132.

- [x] **M33** Smoother, more physical motion (hazmats and scientists; `HazmatRig`).
  - What is drawn now eases toward the simulation instead of jumping to it: position (so a fixed
    step at another rate than the screen no longer stutters them), facing (turns ease round, and
    the gaze is worked out against the drawn body so it isn't dragged with it), speed, turn rate
    and acceleration are low-passed. A jump over 1.5 m (a teleport, first sight) still snaps.
  - The gait follows the smoothed speed, so the feet no longer stutter when it jitters. Turning
    on the spot steps the feet round instead of swivelling (`_turn`).
  - Weight: the body leans into speeding up and slowing down and banks into turns; a melee swing
    now steps into the blow (weight back in the wind-up, the front foot forward and the hips
    lowered at the strike, then recovering).
  - A blow reacts at once: back and head snap, arms fling out, hips drop, decaying in about half a
    second, then the doubled-over pose takes over (`HazmatPose.flinch`, from `staggerT`).
  - (M33 also: Striders got the same treatment; see M34.)
  - Tests: 133 (`move smoothly`: eases and never overshoots, snaps on a teleport, feet step when
    turning, the flinch arches and dies away, jerky input never produces NaN).

- [x] **M34** A second ending, Strider motion, atmosphere.
  - The way out through the building: `LobbyExit` (glass doors in the lobby's north wall, daylight
    panels, a sign, a card reader whose light goes green). One scientist carries the keycard
    (`Hazmats.keyState`: staff / body / taken): handed over if you brought a team home
    (`deeds.escorted`), never killed anyone, and `rep` is under `repWary` (`keyTalk`), or taken off
    their body (`got.keycard`, also from baked corpses). E at the doors: locked (buzz) or leave.
    `Game._onEscape('outside')` plays the doors (`Synth.doorsOpen`) and `_epilogue()` writes the
    ending from `deeds` (killed / escorted), who's left in the crew and staff, and the radio;
    `EndScreen` shows it, and `records.outside` counts it. HUD tag KEYCARD.
  - Striders: what's drawn eases toward the simulation (position, facing, quick enough that the
    jerks toward a sound still jerk), the body drifts over the planted feet, leans into speeding
    up and slowing down, is shoved back by a blow, and is thrown forward onto whoever it strikes.
  - Atmosphere: `DustMotes` (240 specks in a box round the camera, bright in the torch beam),
    `Footprints` (blood or tar picked up from `Blood.wetAt`, left by the player and by everyone,
    a sole and a heel, thinning over a dozen steps, fading after ~2 minutes).
  - Fixed: auto-quality added the real frame time to its "slow" timer, so one 2.5 s stall (or a busy
    machine) dropped the game to its lowest tier for good; a frame now counts at most 0.05 s.
  - Tests: 137 (the doors' placement and the keycard's trust rules, the Strider's smoothing, the
    footprints and blood, the auto-quality rule).

- Admin mode carries a keycard for the lobby doors (given when admin goes on, also after a restart; taken back when it goes off; the scientist's real card is left alone).

- [x] **M35** Talking, the alarm, and blame.
  - Talk to any living NPC with E (`Hazmats.npcNear`, `talkTo`): busy / hurt / wary / hostile /
    mad / guard / scientist / keyholder / patrol lines (`Stories.SAY`); a calm patrol offers to take
    you home (`_startEscort`); a patrol stops while someone's being talked to
    (`HazmatSquad._talking`); the crew and staff use their own talking routine.
  - The alarm is a device now: `Lockdown` builds a rotating beacon over each shutter and one hung in
    the room (the two red spotlights come from the two nearest you, sweeping), and a pull station
    on the wall by the main door (`pullDist`, `togglePull`: pulling it starts the lockdown and holds
    it until reset). The klaxon comes from the nearest beacon.
  - Blame: leading a monster onto a team raised `rep` by 0.4 each, so three teams made you
    hostile; now 0.15 each, capped at `blameCap` (0.5, under wary), and a monster you summoned with
    the debug keys (`pinned`) is not counted at all.
  - Tests: 140.

- [x] **M36** Bodies that don't teleport, real blood, and machines.
  - Fixed: a Strider hauling a body pinned its chest to the jaws in one step, so the corpse
    snapped to it. Pins now pull at a pull's speed (`Hazmat.PIN_STEP`), and a haul is two-phase:
    the Strider goes to the body first (giving up if it is farther than `nests.fetchRange`), takes
    hold within `grabRange`, then drags it.
  - `Blood`: fresh bright red darkening to a dull brown over ~75 s (per-instance colour); drops of
    mixed size stretched along their flight; splats long and thin along the way they were going
    when they hit fast, with satellite droplets; pools with lobes and uneven edges that spread
    slowly; spatter on walls with a streak that oozes down (`_wallSpatter`). Same public API.
  - `Machines` (`src/world/Machines.js`): the existing furniture (generator, vending, cooler,
    console, breaker cabinet, map board, whiteboard, wall cabinet, cabinets/shelves/crates) found
    by type once the base and building have loaded, used by the player (`use`) and by NPCs
    (`npcUse`). Generator: `Lighting.dimArea(…, 'power')` for the base; breakers dim a square
    round them (`breaker:<id>`) for 70 s. `Lighting` dim regions are keyed now, so the lockdown
    and a power cut can overlap (a panel takes the lowest level).
  - NPC use, through errands (`Hazmats.chore`, `firstAidFor`, hooks `chore`/`firstAid`): the crew
    restore the generator and reset breakers ("Power is out!"), scientists visit the vending
    machine / cooler / terminal / boards, a hurt one alone goes to a first-aid cabinet instead of
    patching themselves up where they stand. `machineWitness` makes the crew a little wary of you.
  - The player's kit: road flares (G), radio lures (T), bandages (U), found in cabinets/crates and
    on bodies (`search` now rolls `flare`/`lure`); HUD line; `Game._throwKit`, `_bandage`,
    `Wounds.heal`. A thrown flare calls a free team (`playerCall`); a lure draws Striders.
  - New sounds: `Synth.machine` (vend, kick, cooler, terminal, generator start/stop/tick,
    breaker, medkit, creak).
  - Tests: 150 (`tests/machines.test.js`: scanning, generator/breaker/vending/stash/first-aid,
    the crew's chores). Found by them: a tripped breaker never reset itself.

- Dust particles rewritten (`DustMotes`): real-sized specks (mm, drawn 2-5 px, custom point shader with per-speck size), 520 of them, carried by swirling air currents (`_flow`), Brownian jitter, size-dependent settling, tumbling glints, and a wake stirred up as you walk.

- Hazmats clear away torn-off body parts: `_sever` registers the piece in `Hazmats.looseParts`; `chore` → `_cleanUp` sends the nearest free non-scientist (within 30 m, once the part has come to rest) to kneel, bag it and remove it. A living member is made whole again by the rig, so this is for the dead's parts.

- Hazmats and scientists no longer push each other (`HazmatBrain._separate` is gone; only the player and walls stop them). Blood on suits: `HazmatRig.stain(zones, amount, black)` darkens per-vertex colours patchily by zone (chest, arms, hands, legs, feet, head, hips); from wounds and kills, falling into a pool, a torn-off limb, walking through blood or tar, patching someone up, bagging a part, and striking a monster (tar). Corpses keep their own stained copy (`Corpses.bake` clones the geometry); a body reused for someone new is washed (`_washed`).

- Dragging a body: the hauler now stoops with both arms down and back (`HazmatRig._haulPose`, `st.haul` from `_hauling`), and each of the body's ankles is pinned to the hauler's own hand (`handsAt`, `RagdollBody.holdEach`) instead of an empty point 0.55 m behind them.

- Teams on patrol deal with a dead Strider they come across (`Hazmats._fieldStudy`, from `chore`): a gunner covers the halls from a few metres off, another goes down beside it and looks it over from three sides (pictures / a scan / notes with their tool, and a sample that stains their hands with tar), then says so; the corpse is kept until they are done (`u.studied`). The base's scientists still do their fuller study (`_study`).

- [x] **M37** The medical room: a new room kind in the Async building (`ROOM.MEDICAL`, one per building, replacing an office; white lab walls). `dressFacility` gives it medicine cabinets (`WALL_CABINET`), the red-cross sign (`FURN.MED_SIGN`, new), a chart board, and beds in a grid (`COT`, with stools). `Machines` knows its own cots (`bed`) and cabinets (`firstaid`, six items each: bandages and painkillers) from the plan's room rectangles. The player: E at a bed patches them up (all wounds, stamina, a little sanity); E at a cabinet takes medicine. Anyone hurt (`HazmatBrain._startAid` → `hooks.bed` → `Hazmats.bedFor`) with a bed within 90 m walks to its foot and lies on it (`HazmatRig` `lie` pose, `st.lie`); the medic (a scientist if there is one) stands at its side and treats them once they are lying (errand `wait`). No bed in reach: the old first-aid-cabinet / patch-yourself-up behaviour. (It was first put in the base's south wall; moved to where the scientists are.)

- Torn in two: a Strider's killing blow now sometimes takes the whole upper body off at the waist (`PARTS.waist`, chosen 42% of the time a kill severs something: head 20, arm 20, leg 18 of the rest). The chest, head and both arms (and what's in the hands) come away as one loose piece that flies and tumbles (`fling` 0.6, heavy), the hips and legs are left where they fall with a wide raw stump, a burst of blood and a large pool; the crew bag the torso like any part. `HazmatRig.sever` now never cuts a bone twice (a torn-off head is not in the torso after it). Works for scientists too.

- Torn-off parts are no longer just deleted: the hazmat that goes to one picks it up (`HazmatRig.holdPart`, in both arms, the carry pose), carries it (slowly) to where the dead are laid (`Hazmats._partHome`: the base's morgue corner if in reach, else beside one of their own dead, else the nearest wall), and sets it down there (`dropPart`, lying flat, `keptParts`, moved with the origin, at most 24). Stopped on the way, they put it down where they are. A body reused for someone new no longer pulls a carried part out of their arms.

- What the dead are holding: when a teammate took a gun off a dead friend, only the pooled body's gun was hidden, so a body that had already become a corpse kept its gun lying there (and searchable, and now duplicated in the taker's hands): `Corpses.takeGun` removes it from the corpse too. A body baked after its gun or torch had already been taken no longer shows them (`bake`), and a weapon still on someone when they died (slung, clipped) now stays on the corpse instead of vanishing (it is copied onto the corpse's own bone).

- A gun stuck to the dead: a weapon slung on the hip (which is where it goes whenever someone works with a tool) was deliberately left on the body when they died, so it stayed fixed to the corpse. `HazmatRig._drop` now drops anything still on the body (the hand or the holster), keeping only what went with a torn-off part.

- Everything they carry comes off when they are killed or a hand is torn off: `HazmatRig.sever` no longer keeps a gun or tool gripped in the torn-off arm or torso (they fly out of it and lie on the floor: `_drops`), and `Corpses.bake` never leaves an item stuck on a corpse's bones (any that somehow are get laid on the floor beside it). (Before: only the hand case dropped; the hip-slung gun was fixed in the last change.)

- [x] **M38** The shotgun. A pump shotgun (`buildItems` model, `PlayerGun` kind `shotgun`: six shells, a pump between shots, big kick, ranks above the rifle and pistol). One shot is `CONFIG.player.gun.shotgun.pellets` (9) pellets, each aimed with its own spread and traced (`Game._pellet`), the hits added up per target and handed to `Hazmats.playerShot(target, x, z, gun, pellets, dist)`. Three or more pellets on a person within `blastRange` (9 m) is a blast (`m._blast`, stronger the closer and the more pellets): it kills outright, throws them back (`thrown` death, `deathForce` 2), a huge burst of blood and a soaked suit, and takes the whole upper body off at the waist, or the head, an arm and a leg (always something); 1-2 pellets or a long way off is just a wound; each pellet on a monster counts as a hit (up to four). New `Synth.playerGun('shotgun')` (the boom and the pump). Where to get one: admin mode carries one (48 shells), and cabinets/crates hold one about one time in twenty. NPCs don't carry them.
