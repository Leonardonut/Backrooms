# LEVEL 0

A first-person liminal-horror game. You have no-clipped into the endless yellow Backrooms. Find
five pages of a lost explorer's log to open an exit before the things that live there find you.

Everything is generated at startup: textures are painted on canvases, every sound is synthesised
with the Web Audio API, every model is built from primitives. There are no asset files.

## Run it

Requires [Node.js](https://nodejs.org/) 22.12 or newer (the current LTS, 24, is recommended).

```bash
npm install
npm run dev        # http://localhost:5173
npm run build      # production bundle in dist/
npm run preview    # serve dist/
npm test           # Vitest unit tests
```

Open the page, click once (the browser only allows audio after a click), and press **PLAY**.
Headphones strongly recommended: the entity is always audible before it's dangerous, and
direction matters.

## Controls

| Action | Default |
|---|---|
| Move | W A S D / arrow keys |
| Sprint | Shift |
| Crouch | C / Left Ctrl |
| Flashlight | F |
| Pick up / read a page; pick up a gun or ammo box lying on the floor (a dropped gun of the kind you carry adds its ammo); talk to anyone alive; search a body; hide (under a desk, a table, a bench, a cot, behind a counter, in a locker); lie still among the dead; pull or reset the outpost alarm; try the lobby doors; get out | E |
| Fire (once you've taken a gun off the dead, or found a shotgun) | Left mouse |
| Reload | R |
| Radio: call for help (once you've taken a radio off the dead) | Q |
| Throw a road flare (lights the dark; a free team comes to see) | G |
| Throw a radio lure (keyed to static: Striders go to it instead of you) | T |
| Use a bandage (one wound less) | U |
| Put your gun in your bag, or take it out (put away, it can't fire and nobody takes you for a threat; also from the bag) | 1 |
| Open your bag: everything you carry, with a description of each; use or throw from it (soda, painkillers, almond water and more). E opens it too when nothing is in reach | Tab |
| Hold your breath (while hiding) | Space |
| Pause | Esc |
| Debug overlay | F3 |
| Admin mode on / off | F4 |
| Admin: teleport to the exit | X (only in admin mode) |
| Admin: teleport to the nearest entity | Z (only in admin mode) |
| Admin: visit the next other place (pool, hotel, courtyard, dreamscapes) | V (only in admin mode) |
| Admin: level map (press again to zoom out, a third time to close) | M (only in admin mode) |
| Admin: go to the nearest hazmat team (or have one sent to you) | H (only in admin mode) |
| Admin: teleport into the Async base | B (only in admin mode) |

All keys except Esc, F3 and F4 can be rebound in **CONTROLS**.

**Admin mode (F4)** switches to a third-person view of your body (a walking log with a big grin,
thin wooden arms and legs and a club in one hand; it waddles, runs, crouches and blinks, and its
eyes follow where you look; the camera pulls in when a wall is behind you). It makes you move 1.7× faster (walk, sprint and crouch; `admin.speedMultiplier`
in `config.js`), gives infinite stamina, carries a **keycard** for the lobby doors (see "A second way out"; it is put away again when admin is turned off, and the scientist's own card is untouched), and lets you press **X** to stand right in front of
the exit door. If you don't have all five pages yet, the door is opened for you (without the
finale hunt), so walking into it wins. **Z** takes you to the nearest awake entity (the Tall One
or a Strider): you land a few metres away (about 6 m, never closer than 2.5 m) with it in plain
sight, facing it. **V** takes you to the other places in turn (the nearest poolrooms, hotel wing,
courtyard, each dreamscape, then the Async base and the real world). **H** takes you to the nearest hazmat team (or, with none out, sends
one to you). **B** puts you inside the Async base, facing down the room to the door to the real
world, with its crew at work (they're called in at once if they weren't there). Admin mode is not god mode, so it can still notice and catch you (F3 → G is
god mode). A red ADMIN tag shows on the HUD, admin mode stays on
across restarts until you press F4 again, and any run where it was on is not recorded in your
best times. Mouse looks (sensitivity and invert-Y
in **SETTINGS**).

**Debug hotkeys (only while F3 is open):** `G` god mode · `N` noclip fly (30 m/s, 90 m/s holding
Shift; `player.noclipSpeed`, `noclipSprintMultiplier`) · `T` teleport the
entity next to you · `P` draw the entity's current path · `Y` put a Strider in front of you.

## How to play

- **Talking.** Walk up to anyone alive and press E: a guard, a scientist, someone on patrol. They
  stop and turn to you. What they say depends on who they are and what they're doing: busy or
  afraid ("Not now!"), hurt, a guard with a tip (the alarm, the lockers, the card), a scientist
  with a thought about the creatures, the one holding the keycard (who decides whether to trust
  you). A patrol offers to take you back to the outpost with them. If they've turned wary of you
  they tell you to keep back; if they're hostile, to get away; the one who's lost their mind
  raves. A monster you summon with the debug keys is not counted against you, and leading a real
  one to them only ever makes them a little wary; only shooting one of them makes them hostile.
- **The alarm.** The outpost's lockdown has a physical alarm: a red rotating beacon over every way
  in, one hung in the middle of the room (the red light sweeps from them), and a pull station
  by the main door. Press E at it to pull the alarm (the klaxon, the shutters down, held until
  you reset it with E again).
- **Machines.** The base and the building are full of things that work, and you, the crew and the
  scientists all use them (E when you're in front of one): the **generator** (shut it down and the
  base goes dark until the crew get it going again; starting it is loud and carries), the
  **breaker cabinets** (trip them and the lights round them go out for a minute), the **vending
  machine** (a can steadies you; it jams, and a kick is loud; it runs out), the **water cooler**, the
  **terminals** (logs, and where the card was signed out to), the **map board** (which way the lobby
  doors are), the **whiteboards**, the **first-aid cabinets** (bandages; the hurt walk to one) and
  the **cabinets, shelves and crates** (a few finds each: batteries, a flare, a radio lure, a
  bandage, rounds). Bodies can carry flares and lures too. Cutting the power or a breaker in front
  of the crew makes them wary of you. Scientists get a drink or read a terminal now and then; the
  crew see to the generator and the breakers when someone's left them off.
- **The shotgun.** A pump shotgun: six shells, nine pellets a shot, a pump between shots, a boom that carries a long way. Up close it does what a shotgun does to a person: three or more pellets within about nine metres blow them off their feet, and take their upper body at the waist, or their head, an arm, a leg. Further off or with a stray pellet it only wounds. It is rare (a cabinet or crate might hold one), and admin mode carries one. Hazmats never carry them.
- **The medical room.** The Async building has a medical room (every building has one, somewhere among its rooms, white-walled like the labs): beds, medicine cabinets and a red cross on the wall. Press E at a bed to lie down and be patched up (every wound, your breath back), or at a cabinet to take bandages and painkillers. Anyone hurt, hazmat or scientist, walks to a bed, lies down, and a medic (a scientist if there is one) comes and treats them.
- **A second way out.** The door in the far hall isn't the only one. The Async building has glass
  doors at the north end of its lobby, with daylight behind them and a card reader beside them
  (red until you have the keycard). One scientist carries the card. Bring a team home to the
  outpost safely, never turn on anyone, and go and talk to them: they'll give it to you. Or take
  it off their body. Then use the doors. The ending you get is told from what you did: who you
  brought home, who you killed, who's still down there, whether you kept the radio on. It's
  recorded separately ("WALKED OUT") on the end screen.
- **What the dead leave you.** Walk up to a body and press E to search it: the torch (batteries
  for yours), the gun and what's left in it and on them, the radio, a tape recorder (its last
  tape plays: the team's own log in their own words, time-stamped, down to how they died), a
  scientist's notes. Bodies stay where they fall (a team that leaves leaves its dead), so a place
  you've fought in becomes a graveyard you can come back to.
- **A gun.** A pistol or a rifle (a rifle fires a short burst per pull; one gun at a time, a rifle
  beats a pistol), low in your right hand. Shots kick your aim up, flash, and are loud: every
  Strider for fifty metres hears it. Two or three hits stagger a Strider; eight kill it. Shoot
  one of the hazmats and they all know about it.
- **A radio.** Their traffic comes out of your own speaker from anywhere (and so does anything
  using a dead man's voice). Q calls for help: the nearest team that doesn't hate you comes to
  you and takes you back to the outpost with them. When a Strider is near, the radio picks it up
  as static before you hear it.
- **Hiding.** Under a desk, a table, a lab bench or a cot, behind the reception counter, inside a
  locker (you look out through the slats), or lying still among the dead. You can't move, only
  look. A Strider only finds you by your breathing (hold Space, but not too long, or you'll gasp
  and it will hear that); feeling about right on top of you under a table, it finds you, but
  never through a locker's door. The Tall One can't see you unless it's right there, or saw you
  go in.
- **People can hurt you.** A hazmat's bullet or blow, or one who has lost their mind: the first
  wound turns the edges of the screen red, you bleed and slow down; the second kills you.

- **The level.** Each 512 m region is planned as a whole from the seed, and no two are alike:
  some are packed, some sparse, with more or fewer loops. Most rooms have one to three ways in or
  out, joined in a tree with loops (dead ends, and often two ways round); about one in five is
  a hub with four to six. And many regions hold an **open expanse**: an enormous room, 60 to
  220 m across, that fades into the haze in every direction: an office floor of partial walls
  standing about, a forest of pillars, or near-empty carpet under a low ceiling (or a soaring
  one), with ways in and out all along its sides. Floors and ceilings vary:
  sunken rooms down a flight of stairs, raised rooms, platforms with railings, tall chambers,
  low tunnels, corridors that slope, and crawlspaces you have to crouch through (you crouch by
  yourself; the Tall One and the Striders can't follow you in). Not every wall is square: room
  corners are cut off at random angles, some corridors run at 45°, and odd walls stand at an
  angle in the middle of big rooms. Some rooms have pits: a grid of square holes with narrow
  walkways between them, one big hole with a ledge round it (sometimes a bridge across), or
  holes scattered about. There's always a way round or across, and never a pit at the start,
  the exit, a page or in front of a doorway. Regions join through a few gates, so the whole
  endless level is one piece. The start and the exit are over 600 m apart. In admin mode, M
  shows the map.
- Some rooms are something else: a blue house standing in a dark, tall room with toys on the
  floor; a dark office lit only by a Christmas tree; books strewn round a door frame standing on
  its own; a ladder up to a black hole high in a wall; a white room with a wooden floor, a hole
  in the wall and a chair pulled up to it.
- **Hazmat teams.** You're not the only one down here. Teams of two or three in yellow hazmat
  suits wander the level in file, torches out (their beams hang in the haze), stopping now and
  then to look around and talk over the radio. They leave you alone, and they'll turn their
  torches on you for a moment when you're close; having people in sight steadies your nerves.
  They don't leave the Tall One or the Striders alone: when one of them sees something they call
  it, then either stand and fight with pipes, crowbars and axes or run for it. Enough blows kill a
  Strider or drive the Tall One off for a while; it goes after them too, and takes whoever it
  reaches. They're noisy (the Striders hear them), and a torch left burning on the floor next to
  a yellow suit means it went badly: when one dies (scientists too), blood sprays out of them away
  from what did it, spatters the floor, and a pool spreads under the body; they go down limp, a
  ragdoll under its own weight, shoved one of several ways (back, back with a twist, thrown off
  their feet by a Strider, forward, the knees buckling, over onto one side, or crumpling where
  there's no room), stopped by the walls, arms and legs landing where they land, and the torch (and
  the gun) goes out of their hands, bounces and rolls across the floor, still lit. A Strider swings
  at anyone within a couple of metres: it rears, its crown opens, and a front claw whips down on
  them (the other claw next time), then a pause before the next swing. Swings miss: more often
  against someone moving, most often against someone running, always if they got out of reach;
  a blow that stuns it mid-swing breaks it off. A hit knocks them back, doubled over, bleeding;
  after that they limp and drip blood, and the next hit kills. A Strider's blows tear people
  apart: a wounding blow can take an arm (the gun arm, and they've nothing left to fight with),
  a killing blow the head, an arm or a leg; the part flies off, bleeding, with whatever was in
  its hand, and a raw stump shows where it was, pumping blood for a few seconds. Their radio
  talk takes turns on the net (a call for help breaks in), and nobody talks over themselves.
  They can be frightened: some have more nerve than others, fear builds as they watch it, get
  hurt or see a friend die, and a terrified one hesitates, shoots wild, or breaks and runs. Once
  it's quiet they look after each other: someone patches up the wounded (at the base, one of
  the scientists comes over), and someone without a gun kneels by a dead friend and takes
  theirs. The guards and the scientists hear each other's alarm.
  Nobody dies quietly, and no two die the same: a scream choking into blood, a shriek cut off
  by a crack of bone, drowning in it, sobbing and pleading, a howl breaking, strangled gasps,
  a bellow, a scream keyed into the radio and the channel left open. And the Striders talk to
  themselves: a broken imitation of a person, wet breathing, a moan in two voices, chattering
  teeth, keening, a chuckle that's all wrong.
  They react to you: a wave and a shout ("Hey! You! Over here!"), a warning to run if something's
  behind you, and someone who sticks close to a team gets taken along to the outpost (they stop
  and wait if you fall behind). Lead a monster onto them and they blame you; lose their trust and
  they keep their guns on you, tell you to back off, fire a warning shot if you come close; shoot
  one of them and they fight you. At a halt they spray-paint the walls: an arrow toward the
  outpost, a cross where they lost someone, their team's code, a tally of who's left. They throw
  a flare at what they've seen (or drop one where they stop in the dark), and running from a
  Strider they leave a spare radio crackling off to one side to pull it away. They carry their dead
  home to the outpost by the ankles. The last one left, alone too long, loses their mind:
  wanders, talks to the walls and writes on them, laughs, sobs, fixes on you, follows you,
  whispers things, and goes for you. The scientists come out (with a guard) to photograph and
  sample a Strider killed near the outpost. When the crew is fighting or hiding, the outpost goes
  into lockdown: the klaxon, the lights down and red beacons turning, and a steel shutter over
  every way in from the Backrooms (whatever's outside stays out; whatever's inside is shut in).
  A Strider that kills someone keeps their voice, and uses it later: calling for help on the
  radio, saying "man down", chattering, even their scream; a team hearing it goes to help. Two
  Striders hunt together, one listening while the other goes quietly round the far side. A kill
  gets dragged off in its jaws to a nest, a room gone black with tar, bones and the hoods of
  suits, where they come back to rest; a few old nests are out there already, full of the dead
  from teams nobody came back for, still carrying their kit and their tapes. The lights near a
  Strider fail one by one. The monsters bleed too:
  every blow or bullet that lands throws out black blood, and a dead Strider lies in a black pool. Against a Strider they stand off, swing,
  and step back out of its reach, and when one rushes them they plant their feet and meet it.
  About a third carry a gun instead: a pistol, or a rifle with its light under the barrel. They
  keep their distance, aim, fire (rifles in short bursts) and reload; every shot is loud enough
  to bring Striders from far off. When a team stops, everyone finds something to do in their own
  time: the leader radios in, points or signals the others on; the rest write on clipboards,
  sweep a counter over the walls, take photographs (the flash lights the room), cover their side
  with their guns up, kneel to look at the floor, or get their breath back. Nobody moves quite
  like anyone else: each has their own stride, posture, pace and way of holding the torch, and
  fidgets when standing about (checking a watch, rolling the shoulders, glancing back, tapping a
  flickering torch).
- **The Async Foundation base.** Somewhere 420–640 m from the start, away from where the pages
  lead, is where the hazmat people come from: a big room of grey-green blockwork, grey tiles and
  a clean grid ceiling, with the A-SYNC logo and ASYNC FOUNDATION over a door in its north wall,
  heavy black frames round its ways in from the Backrooms, electrical cabinets humming.
  The Backrooms round it are strewn with their gear: scaffold towers, tarped stacks, blue drums,
  white tiles laid over the carpet, cameras on tripods. Hazmat teams are thicker on the ground for a
  couple of hundred metres round it, and half of them are on their way to or from it. Inside, a
  crew of eleven is at work: guards with rifles at the ways in from the Backrooms and pistols by
  the door, and the rest typing at the consoles, talking on the radio, going over the map on the
  wall, on one knee fixing the generator, carrying crates from one stack to the other, doing the
  rounds with a clipboard, sitting down for a break. They look up when you come close. If something gets in, the armed ones fight
  it; from a Strider (which hunts by sound) the others get down low and keep dead still, and from
  anything else they run for the door out. The Tall One and the Striders never turn up inside
  the base, though they can follow you in.
- **The real world.** The base's door opens into the Async Foundation's building, in another
  dimension entirely: long board-marked concrete corridors, white labs with island benches and
  glassware, offices with desks and whiteboards, a control room of consoles and cabinets,
  stores, an archive, a break room with a drinks machine, every room laid out differently in each
  world, every light working. The base's door is the only way between the two worlds. Nothing
  turns up in the building, but whatever is after you can follow you through.
- **The scientists.** Eight people in white lab coats work in the building, each with their own
  face, hair, skin, maybe glasses, a beard or blue gloves. They mix things at the lab benches and
  hold test tubes up to the light, type at the consoles, sit at desks, work at the whiteboards,
  stand at the drinks machine, make notes on tablets and clipboards; two talk in the lobby, one
  walks the rounds. Every so often one gets up and moves to a free station somewhere else. They
  look up when you come by; stand close and they turn and talk to you. If something gets in,
  they get down and keep still from a Strider, or run for the lobby.
- **Teams talk to each other.** A team that makes contact, fires, or loses someone calls it in on
  the radio, and the nearest free team within 90 m comes running, then stops there with guns up
  and cameras out to see what happened. A team that comes across one of their own lying dead
  goes over: the leader kneels by the body and calls it in, someone photographs it, the rest cover.
  Walk at any of them (or stand where they're going) and they step aside, watching you.
- **Listen to them.** Everyone has their own voice. Radio calls get answered by someone further
  off through the static; people murmur to whoever's next to them through their masks and get an
  answer; a call for help goes out, fast and high, and the team coming acknowledges it ("copy",
  click-click). Someone coughs inside a respirator; after running they pant through the filter;
  a radio crackles to nobody. When one goes down their name goes out twice on the radio and
  nothing comes back; sometimes the dead one's mic stays keyed, hissing. In the building:
  keyboards, shoes on hard floors, people talking.
- The seed on the menu decides the whole world. Same seed, same place.
- Pages are ~80, 180, 300, 450 and 600 m from the start. Each sits at a landmark: a red door that
  doesn't open, a line of lights left on in the dark, a light that is the wrong colour, a lone
  chair in a room with no visible ceiling. Each page ends with a hint relative to where *you* are
  standing when you read it. Near a page, listen for paper.
- Your footsteps are noise (walk 6 m, sprint 16 m, crouch 2 m). So is the flashlight click.
- When it stops moving and makes that sound, it has seen you. You have two seconds. It runs at
  5.0 m/s; you sprint at 5.2 m/s until your stamina runs out.
- **The Striders** turn up after the first minute: a glossy black knot crowned with curled
  fingers, carried on four long stringy legs. They are blind and hunt by sound. When one hears
  you it stops and starts **clicking**: stand still. Every sound you make now quickens the
  clicking; enough and it rushes where the sound came from at 6.4 m/s, faster than you can
  sprint. Running from one only tells it where you are. Once the clicking stops, crouch and move
  away slowly. Don't walk into one, and don't be standing where it lands. Wet black prints on the
  carpet mean one passed recently. They freeze, silent, while the Tall One hunts.
- Darkness, anomaly rooms and looking at it drain sanity. Low sanity lies to you.
- People were here before you. Most rooms are empty, but some still have what was left behind:
  boxes and filing cabinets against the walls, a desk with its chair pushed back and a monitor
  still showing static, a sofa and a pink armchair with a lamp left on beside them, a dining
  table with its chairs pushed back, dressers, bookcases, a wooden console TV, a camcorder on a
  tripod pointed at nothing.
- And some of it is wrong. A heap of furniture in the middle of a room, different every time.
  A row of identical chairs facing the wall. A circle of chairs around a lamp that's still on.
  Chairs stacked into a column that twists up through the ceiling. A door half sunk into the
  carpet, a dresser halfway through a wall, a chair hanging upside down from the ceiling tiles.
  A grid of floor lamps left on in an empty hall. Telephone poles marching through the room,
  each leaning further over than the last, with MISSING posters on them, the same poster again
  and again down a corridor. Last seen Sept. 26 1996.
- Furniture is solid (for you and for them). Heaps and big pieces bury the floor under them, so
  they block your path and your line of sight (you can hide behind a heap), but they never cut
  off a part of the maze.
- **Other places.** It isn't all yellow. Some regions hold a **pool complex**: white tile on every
  surface, round tiled columns, shallow water over every floor that ripples, mirrors the lights
  and throws caustics up the walls, potted palms, a row of identical loungers. Some hold a
  **hotel wing**: long corridors of patterned carpet with a closed door every four metres down
  both sides and a sconce between each pair, EXIT signs over every way out (they all lead back
  into the Backrooms). The doors never open. A giant hall may turn out to be a **courtyard** at
  night: building facades all round, a few windows lit and sometimes someone standing in one,
  lawns, paths, benches, street lamps, the ceiling lost in the dark. Or a **dreamscape**, where
  the walls and ceiling are sky: a sunny meadow with soap bubbles drifting at every height and a
  city on the horizon; endless suburbs of the same red-roofed house; deep blue hills under pink
  clouds, a lake that mirrors the sky, and someone standing on the far side who is always the
  same distance away. Your footsteps splash, rustle and click to match, and each place has its
  own sound. F3 names the place you're in.
- After the fifth page, follow the low hum to a grey door on the far wall of the biggest room.

## Tuning (`src/config.js`)

Every number lives in `src/config.js`, grouped and commented. The most useful difficulty knobs:

| What | Where | Harder → |
|---|---|---|
| Entity chase speed (player sprints at 5.2) | `entity.chaseSpeed` | raise toward 5.2 |
| Warning before a chase (fairness; keep ≥ 2) | `entity.chaseWarningSeconds` | lower (not below 2) |
| How far it sees / hears | `perception.sightRange`, `darkSightRange`, `hearingScale` | raise |
| How fast a glimpse becomes "seen" | `perception.awarenessGain` | raise |
| Footstep noise radii | `player.noiseWalk`, `noiseSprint`, `noiseCrouch` | raise |
| Stamina economy | `stamina.drainPerSecond`, `regenPerSecond`, `recoverThreshold` | drain up / regen down |
| Quiet time between scares | `director.buildUp`, `director.relief` | shorten |
| Length of a hunt | `director.peakMax` | lengthen |
| Entity asleep at the start | `director.dormantAtStart` | shorten |
| Battery life / battery frequency | `flashlight.drainPerSecond`, `batteries.chunkChance`, `batteries.restore` | drain up / fewer |
| Sanity drain | `sanity.drainDark`, `drainAnomaly`, `drainEntityVisible` | raise |
| Page distances | `notes.distances` | spread further |
| How many Striders, per phase | `striders.population`, `striders.max` | raise |
| When the first Strider appears | `striders.introAt` | earlier |
| Strider rush speed (player sprints at 5.2) | `striders.rushSpeed` | raise |
| How often a Strider's wounding / killing blow tears off a part | `hazmats.severWound`, `severKill` | lower (0 = never) |
| How many hazmat teams, and how soon | `hazmats.squads`, `hazmats.introAt`, `respawnDelay` | fewer (less help) |
| Do they fight or run | `hazmats.fightChance`, `fightPerExtra`, `holdAfterLoss` | lower (they run) |
| Blows to drive off the Tall One / kill a Strider | `hazmats.tallHits`, `striderHits` | raise |
| How well the base crew holds (armed out of eleven) | `base.crew`, `base.crewArmed` | fewer armed |
| How many hazmats carry guns, and how well they shoot | `hazmats.gunChance`, `pistol`, `rifle` | fewer / lower `hit` |
| How far teams come to help each other | `hazmats.answerRange` | lower |
| How many scientists, and when they're there | `base.staff`, `staffRange` | — |
| How far they hear (× every noise radius) | `striders.hearingScale`, `occludedHearing` | raise |
| Clicking before a rush (fairness; keep ≥ 0.8) | `striders.listenMinSeconds` | lower |
| How many sounds it takes to rush | `striders.certaintyGain`, `certaintyDecay` | gain up / decay down |

Level layout (`layout.*`): `maxDoors` (ways in or out per ordinary room), `hubs` (share of
rooms with more, and how many), `open` (open expanses: chance per biome, sizes, kinds, how many
walls and pillars, ceilings, how many ways in), `loops` (extra connections, rolled per region),
`coverage` (how full of rooms a region is, rolled per region), `maxCorridor` / `maxDiagonal` / `diagonalBias` /
`wideCorridor`, `heights` (tunnels, crawlspaces, tall rooms, sunken and raised rooms, platforms,
steepest stairs, sloped corridors), `pits` (depths, patterns), `cuts` (angled corners and
walls), `stubs`, `scenes.chance` (set pieces), `gatesPerBorder`, and `layout.biomes` (room
sizes and how often each feature appears, per biome).

World shape: `biomes.types.*.weight` (biome mix), `halls.size` / `halls.ceiling` (how enormous),
`anomalies.chancePerChunk`, `landmarks.chancePerChunk`. Abandoned furniture: `furniture.scenes`
(chance per chunk of a scatter / office / storage / camp / living / dining scene, per biome),
`furniture.oddities` (heap / row / circle / tower / embedded / posters / lamps / poles, per
biome, rolled separately), `furniture.count`, `furniture.scatter` (what turns up on its own),
`furniture.pile` / `row` / `tower` / `lamps` / `poles` / `posters` (sizes of each pattern),
`furniture.crtOnChance`, `furniture.lampOnChance`. Other places: `zones.poolChance` /
`hotelChance` / sizes (pools and hotel wings per region), `zones.hallKinds` (how often a hall
is a plain hall, a courtyard or a dreamscape), `zones.hotel` (corridor spacing), `zones.pool`
(pillars, water depth), fog colours, `dayLight` / `nightLight`, `streetLamp`, `windowLit` /
`windowFigure`, `caustics`, `figureDistance`. Look: `lighting.*`, `fog.*`, `postfx.*`.
Background workers: `workers.count` ('auto' = cores minus `workers.reserve`, capped at
`workers.max`; 0 = everything on the main thread), `workers.taskTimeoutMs`, `workers.maxRestarts`.
Performance: `quality.tiers` (including `torchLights`: how many hazmat torches are real
lights), `lod.maxRadius`, `streaming.frameBudgetMs`. Hazmat teams: `hazmats.*` (population,
speeds, sight, fighting (`striderBackOff`, `striderSwingCooldown`: the swing-and-step-back
against Striders), fleeing, noise, torches, sounds). The Async base: `base.distance` (from the
start), `size`, `doorAt`, `realSize` (the real world behind it), `boostRange` / `boostSquads` /
`spawnNearBase` / `teamVisit` (more teams round it, coming and going), `crew` / `crewArmed` /
`crewRange`. Admin's third-person camera: `avatar.*`.

## Architecture

```
src/
  core/      Game (state machine), Loop (fixed 60 Hz + interpolation), Input, EventBus, rng,
             SaveSystem, Disposer, MenuDrift
  world/     RegionGenerator (biomes, halls, zones) → Layout (each region's rooms, corridors,
             doors, heights, stairs, pits, diagonal walls, set pieces) → ChunkGenerator (a chunk
             of the layout); FacilityPlan (the Async building's rooms and doors); BaseTemplate
             (the Async base's furniture and crew stations, one list
             both read) →
             ChunkManager (streaming) / LODManager (merged 4×4-chunk cells) / ChunkView (instanced
             full detail); WorldPlan (pages + exit); LightBake + LightField (baked panel light,
             blocked by walls); Lighting (flicker, light pool, blackouts); FogController;
             FloatingOrigin; Portals (the Loop, the Small Door); Collision; Materials; textures/;
             FurnitureLayout (where abandoned furniture goes, and how the other places are
             dressed) + Furniture (one instanced mesh per piece type, TV static, bubbles);
             SkyDome (the dreamscape sky past the detailed area); textures/Surfaces (pool tile,
             hotel paper and carpet, grass, paving, asphalt in one texture array), textures/Sky
             (the dreamscape panoramas, the real world's daytime sky), AsyncLogo
  player/    PlayerController, Flashlight, Stamina, Sanity, Hallucinations, PlayerAvatar (admin
             third person: the log, its animation, the follow camera)
  entity/    Entity (body + 12 fps procedural animation), EntityBrain (FSM), Perception,
             Pathfinding (A*, binary heap, string pulling); Strider (tube-rigged body with a
             procedural gait), StriderBrain (hearing-only FSM), Striders (pool, fair spawning,
             noise routing), TarTrail (instanced drying prints); Hazmat (skinned suit, visor, torch
             and weapon; walk, run, fight and fall poses; torch beams), HazmatBrain (members and the
             team FSM: patrol in file, halt, contact, fight, flee, regroup; HazmatCrew, the base's
             crew: work, defend, recover), Hazmats (teams, fair spawns, the crew's posts, threats,
             blows and deaths, prey for the Tall One, torch lights); DreamFigure (the one in the hills)
  director/  Director (tension, BUILD-UP / PEAK / RELIEF, set pieces)
  audio/     AudioEngine (buses, compressor, generated reverb), Synth (every sound), Ambience
  items/     Notes (lore), Batteries, ExitDoor
  render/    Renderer (quality tiers), PostFX (one combined VHS + sanity pass), shaders/
  ui/        Menu, Settings, HUD, PauseMenu, EndScreen, NoteReader, styles.css
  workers/   WorkerPool (Web Workers sized to the CPU, a promise-based task queue with
             priorities, per-key affinity, cancellation, timeouts, crash recovery and a
             main-thread fallback), TaskHost + tasks (what a worker can do: set up a world from
             its seed, generate a chunk), worker.js (the Web Worker entry); world/chunkTransfer
             (hand a chunk's arrays between threads without copying, compare two chunks)
  debug/     DebugOverlay (F3), LevelMap (admin M)
```

Systems communicate through the EventBus (`noise`, `footstep`, `note:collected`,
`player:caught`, `director:phase`, `origin:shift`, `chunk:loaded`, …).

Key ideas:

- **Deterministic, seamless world.** Each region's layout is built whole from the seed (rooms
  placed at random, candidate connections found by probing outward from every side, then a
  spanning tree that never gives a room more than three doors, plus a few loops), so chunks
  just read their piece of it and always agree at their borders. Regions meet through gates
  that both sides compute from the border alone. Every region is one connected piece, so
  the whole world is.
- **Walls off the grid.** Movement, sight and pathfinding run on a tile-edge grid. A diagonal
  wall is drawn and collided with as a real segment, while the tiles behind it are buried in
  the grid, so the rest of the engine never needs to know it's there.
- **Scale.** Megastructure halls (100–300 m, 12–30 m ceilings) are owned by 512 m regions and
  carved across many chunks. LOD rings reach 320 m in open spaces, merged into one draw call per
  4×4 chunks. Fog adapts to measured open distance. A floating origin keeps precision over
  kilometres.
- **Light.** Panel light is baked into a wrapping light-field texture with a flood fill that
  stops at walls, so a dead room next to a lit corridor is really dark. A small pool of point
  lights adds real highlights near you. Street lamps bake like low panels; dreamscapes get sky
  light (day or moonlight) from a second channel of the same field.
- **Other places are styles, not new geometry.** Every wall face, floor and ceiling tile carries
  a style (packed into the existing per-instance data), and the world shaders branch on it: pool
  tile with caustics, hotel paper over a wainscot, a facade with a window per bay, or the sky,
  sampled from a panorama by view direction so a wall 300 m away and a ceiling 20 m up both read
  as infinitely far. The fog follows the place you're in (its colour, and how far it darkens).

## Tests

`npm test` runs the Vitest suites in `tests/`:

- `rng` — determinism, distribution, seed hashing
- `regions` — deterministic biomes, weights, smooth transitions, hall placement, the
  objective plan (two pages in halls, exit ~400 m past the last page)
- `layout` — reproducible from the seed; ordinary rooms have one to three connections, hubs up to
  six, open expanses many, corridors exactly two; open expanses exist, with walls standing in
  them; loops within the region's share; start and exit far apart in ordinary places; floor and ceiling
  heights vary, always leave room to pass, and every door joins equal floors (stairs and ramps
  inside the rooms); walls at many different angles and 45° corridors; pits of varied depth,
  never at the start, the exit, a page or a doorway; regions agree on their gates; diagonal
  walls are solid; crawlspaces let the player through but not the entities; every set piece
  gets built
- `chunks` — determinism, borders line up, gates open on both sides, every walkable tile of a
  whole region reachable in every biome (and of the start region with the plan applied), no gap
  anywhere to see out onto solid ground (every such edge is walled unless a diagonal wall hides
  it), halls line up across chunks, the Loop is exactly periodic
- `floatingOrigin` — a 5 km float32 walk stays precise; chunk coordinates never change
- `pathfinding` — shortest paths (vs. reference Dijkstra), unreachable goals return null
- `furniture` — deterministic, never on special tiles or near spawn / pages, never within
  0.37 m of any tile centre it doesn't bury, solid to walk into, uses the whole catalogue;
  buried tiles block walking and sight, and (with `chunks`) never disconnect the maze
- `zones` — pool complexes and hotel wings exist and keep clear of the pages; hotel rooms are
  sealed and every corridor is reachable; poolrooms, courtyards and all three dreamscapes are
  fully connected and dressed (doors, EXIT signs, palms, loungers, lamps, benches, houses,
  bubbles); no panels under a dreamscape sky; zone furniture keeps clear of tile centres; the
  whole furniture catalogue turns up
- `striders` — blind to silence, every rush preceded by the minimum clicking time, one sound
  never causes a rush, hearing radii and wall muffling, touch catches (but not while frozen),
  fair spawns (never within 26 m or in line of sight)
- `workers` — on real worker threads and on the main-thread fallback: results and errors come
  back, buffers are handed over (not copied), the most urgent queued task runs first, an
  AbortSignal cancels a queued task, a task that runs too long is abandoned and its worker
  restarted (with the world set up again), a crashed worker is replaced, one affinity key always
  goes to the same worker, several workers run at once, workers that can't start fall back to the
  main thread; and chunks built by workers (in shuffled order, spread over three threads, for two
  seeds, the Async base and the real world included) match main-thread chunks byte for byte, as
  do main-thread-fallback chunks; a stale seed is refused
- `base` — every seed's Async base is in range with the Async building behind its north door
  and the street beyond it; the building's rooms all make it into the layout, the street opens
  only into its lobby; the
  real world (building and street) meets the rest only at the base's door; the base's whole
  region can be walked to from the door; the base, the building's rooms and the street are
  furnished; every crew station is free
  floor (following its piece if it slid along its wall) and the carrier's crate stacks are there;
  the crew get to their posts and do their jobs without walking into anything, and against a
  Strider in a way in the unarmed hide while the armed kill it and go back to work
- `hazmats` — teams spawn joined up on standable floor; they wander in file without losing each
  other or walking through walls; they call contact and then fight or run; they can beat a
  Strider to death (it can't touch anyone while it reels); the Tall One hunts them, takes one,
  and is driven off by enough blows (and moves away from whoever did it); a Strider that walks
  into one kills them and the rest react
