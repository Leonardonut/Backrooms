/**
 * LEVEL 0 — every tunable number lives here.
 *
 * Units: metres, seconds, degrees (unless a key says otherwise). Probabilities are 0..1.
 * Groups are ordered roughly by the milestone that introduced them.
 */
export const CONFIG = {
  /** Seeds are strings so players can share them; they are hashed to uint32. */
  seed: {
    default: 'LEVEL0',
    maxLength: 24,
    /** Seed used for the live world drifting behind the main menu when the field is empty. */
    menuFallback: 'HUM',
  },

  /** Fixed-timestep simulation. Rendering interpolates between steps. */
  loop: {
    stepHz: 60,
    /** Hard cap on catch-up steps per frame so a long hitch can't spiral. */
    maxSubSteps: 5,
    /** Frames longer than this (tab switch, breakpoint) are clamped. */
    maxFrameSeconds: 0.25,
  },

  // ---------------------------------------------------------------------------------------------
  // WORLD LAYOUT
  // ---------------------------------------------------------------------------------------------
  world: {
    tileSize: 2,
    chunkTiles: 16,
    /** Regions are 16×16 chunks = 512 m. */
    regionChunks: 16,
    wallThickness: 0.2,
    /** Classic Level 0 ceiling; biomes override. */
    baseCeiling: 2.7,
    /** Blended ceiling heights snap to this so transitions read as deliberate soffit steps. */
    ceilingStep: 0.2,
    /** Where a doorway pierces a wall taller than this, a lintel is drawn above the opening. */
    doorHeight: 2.35,
    /** Openings only get a lintel when the wall is at least this much taller than the door. */
    lintelMinGap: 0.35,
    /** Player spawns in the middle of region (0,0) so the first biome edge is ≥ 256 m away. */
    spawnTile: [128, 128],
    /** Height difference that still counts as the same floor when comparing tile edges. */
    floorEpsilon: 0.05,
  },

  /**
   * Macro biomes. `order` is the order along the noise field, so neighbours in this list
   * tend to border each other in the world (warrens drift into stairwells, expanses into
   * pillar forests, pillar forests into megastructures).
   */
  biomes: {
    order: ['warren', 'stairwell', 'expanse', 'pillars', 'mega'],
    /** Region-space frequency of the biome value-noise field (lower = bigger clusters). */
    noiseFrequency: 0.43,
    /** Width of the region-border transition band (smoothstepped). */
    blendMeters: 32,
    /** The spawn region is always a warren: the classic first impression. */
    spawnBiome: 'warren',
    types: {
      warren: {
        label: 'Office Warren',
        weight: 0.4,
        /** 0 = recursive-division maze, 1 = no walls at all. */
        openness: 0.0,
        ceiling: [2.7, 2.7],
        /** Pillars on the global 4 m vertex grid (independent of rooms). */
        pillarProb: 0.0,
        /** Pillars inside large "hall rooms" produced by the maze carve. */
        roomPillarProb: 0.7,
        /** 'checker' = staggered panels every other tile, 'grid' = every `lightSpacing` tiles. */
        lightPattern: 'checker',
        lightSpacing: 2,
        deadRate: 0.1,
        lodRadius: 4,
      },
      expanse: {
        label: 'Open Expanse',
        weight: 0.25,
        openness: 0.9,
        ceiling: [3.0, 4.0],
        pillarProb: 0.14,
        roomPillarProb: 0.3,
        lightPattern: 'grid',
        lightSpacing: 2,
        deadRate: 0.14,
        lodRadius: 10,
      },
      pillars: {
        label: 'Pillar Forest',
        weight: 0.15,
        openness: 1.0,
        ceiling: [3.0, 3.4],
        pillarProb: 1.0,
        roomPillarProb: 0.0,
        lightPattern: 'grid',
        lightSpacing: 2,
        deadRate: 0.16,
        lodRadius: 8,
      },
      mega: {
        label: 'Megastructure Halls',
        weight: 0.1,
        openness: 0.3,
        ceiling: [2.9, 3.1],
        pillarProb: 0.0,
        roomPillarProb: 0.5,
        lightPattern: 'checker',
        lightSpacing: 2,
        deadRate: 0.12,
        lodRadius: 10,
      },
      stairwell: {
        label: 'Stairwell Drops',
        weight: 0.1,
        openness: 0.3,
        ceiling: [2.7, 2.7],
        pillarProb: 0.04,
        roomPillarProb: 0.5,
        lightPattern: 'checker',
        lightSpacing: 2,
        deadRate: 0.12,
        lodRadius: 6,
      },
    },
  },

  /** Megastructure halls: one room carved across many chunks, bounds owned by the region. */
  halls: {
    perRegion: [1, 2],
    size: [100, 300],
    ceiling: [12, 30],
    /** Halls stay this far from region borders so biome blending never touches them. */
    regionMargin: 48,
    /** Gap between two halls in the same region. */
    separation: 24,
    /** Giant pillars on a coarse grid inside halls give the eye a ruler for the scale. */
    pillarGridTiles: 12,
    pillarProb: 0.55,
    pillarHalf: 0.9,
    /** Panels on a sparser grid, hung at impossible heights. */
    lightSpacing: 3,
    deadRate: 0.22,
    /** Doorways in the tall perimeter wall, one per this many metres (± jitter). */
    doorwayEvery: 22,
    /** Hall floor stays at 0; ceiling is flat per hall. */
  },

  /**
   * Other places: themed zones owned by regions, like halls.
   *
   *  Poolrooms: white tile everywhere, shallow water over every floor, round pillars, caustics.
   *  Hotel wing: long corridors of identical closed doors, patterned carpet, EXIT signs. The rooms
   *    behind the doors are sealed (buried tiles).
   *  Megastructure halls may also turn out to be a Courtyard (building facades full of windows,
   *    lawns, street lamps, the ceiling lost in the dark) or a Dreamscape: the ceiling and walls
   *    show an endless sky and horizon, the floor is grass. Dreamscapes come in three kinds:
   *    a sunny meadow with soap bubbles and a city on the horizon, endless suburbs, and deep blue
   *    hills with a mirror lake and a lone figure who is always the same distance away.
   */
  zones: {
    /** Chance per non-hall region of a pool complex / hotel wing (independent). */
    poolChance: 0.3,
    hotelChance: 0.3,
    poolSize: [56, 120],
    hotelSize: [60, 128],
    regionMargin: 56,
    separation: 24,
    /** Plan pages and the exit are kept this many tiles clear of any zone. */
    planClearance: 24,
    pool: {
      ceiling: [3.6, 4.4],
      openness: 0.5,
      pillarProb: 0.25,
      roomPillarProb: 0.9,
      pillarHalf: 0.62,
      deadRate: 0.03,
      /** Panels over the pools are a whiter, colder light. */
      panelColor: [0.9, 0.98, 1.04],
      /** Water surface above the tiles (m). */
      waterDepth: 0.26,
      /** Height of the ceiling the water's reflection assumes (m above the surface). */
      reflectHeight: 3.7,
      /** The haze is a little thinner in here: the tiles should shine a long way. */
      fogScale: 0.75,
    },
    hotel: {
      ceiling: 2.55,
      /** Corridors: a row every `rowEvery` tiles, a cross corridor every `colEvery`. */
      rowEvery: 6,
      colEvery: 10,
      /** Panels every this many corridor tiles. */
      lightEvery: 3,
      deadRate: 0.08,
    },
    /** What a random (not plan-forced) megastructure hall turns out to be. */
    hallKinds: { hall: 0.45, courtyard: 0.2, dream: 0.35 },
    /** Courtyard lawns are crossed by a paved path every this many tiles. */
    courtyard: { pathEvery: 7 },
    /** Dreamscape horizon colours (fog), by variant: meadow, suburbs, hills. */
    dreamFog: [[0.78, 0.86, 0.96], [0.72, 0.8, 0.94], [0.22, 0.26, 0.58], [0.74, 0.82, 0.9]],
    /** Fog colours of the other places. */
    poolFog: [0.74, 0.86, 0.88],
    hotelFog: [0.34, 0.3, 0.22],
    courtyardFog: [0.07, 0.075, 0.085],
    /** The lone figure in the hills keeps about this far away. */
    figureDistance: [30, 38],
    /** Dreamscape light (irradiance, like the panel field): sunlit meadow/suburbs, moonlit hills. */
    dayLight: [1.25, 1.2, 1.08],
    nightLight: [0.2, 0.26, 0.62],
    /** Sky panorama brightness. */
    skyGain: 1.0,
    /** Courtyard windows: share lit, and of those, share with someone standing in them. */
    windowLit: 0.07,
    windowFigure: 0.14,
    /** Street lamps (courtyards, dreamscapes) light the ground around them like a low panel. */
    streetLamp: { level: 1.6, height: 4.3, reach: 0.95 },
    /** Pool water tint and how strongly the light below the ripples dances. */
    waterColor: [0.62, 0.84, 0.86],
    caustics: 3.2,
  },

  /**
   * The level layout. Each 512 m region is planned as a whole: rooms and corridors (which may
   * span many chunks), the doors between them, floor and ceiling heights, stairs and ramps,
   * pits, and walls that aren't axis-aligned. Regions meet through a few gates on their
   * borders, so the endless world stays one connected level.
   */
  layout: {
    /** Gates on each region border (both regions compute the same ones), and their depth. */
    gatesPerBorder: [1, 2],
    gateDepth: 3,
    /**
     * Random room placement: attempts, and stop once rooms cover this share of the region
     * (rolled per region between the two, so some regions are packed and some sparse).
     */
    roomAttempts: 2600,
    coverage: [0.42, 0.72],
    /** Longest straight and diagonal corridors (tiles). */
    maxCorridor: 12,
    maxDiagonal: 16,
    /** Connections per ordinary room. The spanning tree respects it, and so do the extra loops. */
    maxDoors: 3,
    /** Hub rooms: a share of rooms with more ways in and out than usual. */
    hubs: { share: 0.22, doors: [4, 6] },
    /**
     * Open expanses: enormous rooms that fade into the haze with walls standing about in them,
     * and ways in and out all round. Chance a region has one (by biome), and a second.
     */
    open: {
      chance: { warren: 0.45, expanse: 0.95, pillars: 0.9, mega: 0.6, stairwell: 0.4 },
      second: 0.35,
      size: [30, 105],
      /** Kinds: office floor (partial walls everywhere), a forest of pillars, near-empty floor. */
      styles: { office: 0.45, pillars: 0.25, bare: 0.3 },
      /** One free-standing wall per this many tiles of floor, by kind. */
      wallEvery: { office: 24, pillars: 150, bare: 240 },
      wallLength: [2, 7],
      lShape: 0.35,
      /** Pillar chance per grid point, by kind. */
      pillars: { office: 0.05, pillars: 0.6, bare: 0.015 },
      /** Some are low and oppressive, some soar. */
      lowCeiling: 0.2,
      tallCeiling: 0.15,
      tallExtra: [2.5, 5],
      /** Ways in: roughly one per this many tiles of its outline. */
      doorEvery: 8,
    },
    /** Extra connections after the spanning tree (share of rooms, rolled per region). */
    loops: [0.05, 0.14],
    /** A loop must join rooms at least this many rooms apart (so it's worth having). */
    loopMinHops: 5,
    /** Share of straight corridors that are two tiles wide. */
    wideCorridor: 0.18,
    /** Diagonal corridors are cheaper than their length suggests, so the few that fit get used. */
    diagonalBias: 0.95,
    heights: {
      /** Low tunnels (a share of corridors) and crawlspaces (crouch to pass). */
      lowCorridor: 0.2,
      lowCeiling: [2.15, 2.35],
      crawlChance: 0.35,
      crawlCeiling: 1.45,
      crawlMaxLength: 8,
      /** Nobody passes under less than this (crouching eye height 1.0 m + head room). */
      minClearance: 1.45,
      /** Standing needs this much; under less the player crouches, and entities can't follow. */
      standClearance: 1.9,
      /** Tall rooms: extra ceiling height. */
      tallExtra: [1.8, 5.5],
      /** Sunken rooms (reached down stairs) and raised rooms (up stairs). */
      sunkenDepth: [1.0, 3.0],
      raisedHeight: [0.6, 1.6],
      /** Platforms inside big rooms. */
      platformHeight: [0.8, 1.6],
      /** Steepest stair / ramp: rise per 2 m tile. */
      maxRise: 0.8,
      /** Straight corridors between rooms at different levels become smooth slopes this often. */
      slopedCorridor: 0.55,
      /** Share of room stairs that are smooth ramps instead of steps. */
      rampNotStairs: 0.4,
      step: 0.2,
    },
    pits: {
      /** Pit depth: shallow ones you could climb out of (if you could get in), and drops. */
      shallow: [1.2, 2.4],
      deep: [3.0, 9.0],
      shallowShare: 0.3,
      /** Patterns: a waffle grid of square holes, one big hole with a ledge, the same with a
       * bridge across, holes scattered where they don't cut anything off. */
      patterns: { waffle: 0.4, ledge: 0.2, bridge: 0.2, scatter: 0.2 },
    },
    cuts: {
      /** Chance per room corner of a diagonal wall cutting it off, at a random angle. */
      corner: 0.12,
      /** Leg lengths of the cut (tiles). */
      leg: [0.8, 4.5],
      /** A free-standing angled wall inside a big room. */
      partition: 0.1,
      partitionLength: [1.6, 3.6],
    },
    /** Short straight wall stubs inside rooms (they never cut a room in two). */
    stubs: { count: [1, 2], chance: 0.45 },
    /** Railings along platform edges and the knee walls beside stairs. */
    railHeight: 1.05,
    /** Share of ordinary rooms that hold a set piece (see Layout SCENE). */
    scenes: { chance: 0.025 },
    /**
     * Room mix per biome: sizes (tiles), share of big rooms, gap kept around a new room, and
     * how often a room is tall, sunken, raised, has a platform or pits, has pillars.
     */
    biomes: {
      warren: { size: [3, 9], big: 0.08, bigSize: [9, 15], gap: [0, 2], tall: 0.06, sunken: 0.07, raised: 0.03, platform: 0.04, pits: 0.08, pillared: 0.25, stubs: 1 },
      expanse: { size: [7, 16], big: 0.35, bigSize: [16, 28], gap: [0, 3], tall: 0.3, sunken: 0.08, raised: 0.05, platform: 0.1, pits: 0.1, pillared: 0.55, stubs: 0.3 },
      pillars: { size: [10, 18], big: 0.4, bigSize: [18, 30], gap: [0, 2], tall: 0.25, sunken: 0.05, raised: 0.03, platform: 0.06, pits: 0.06, pillared: 1, stubs: 0 },
      mega: { size: [5, 12], big: 0.15, bigSize: [12, 20], gap: [0, 3], tall: 0.2, sunken: 0.08, raised: 0.05, platform: 0.08, pits: 0.12, pillared: 0.4, stubs: 0.5 },
      stairwell: { size: [6, 14], big: 0.25, bigSize: [14, 22], gap: [0, 2], tall: 0.4, sunken: 0.3, raised: 0.14, platform: 0.3, pits: 0.4, pillared: 0.2, stubs: 0.4 },
    },
  },

  /** Per-chunk details. */
  gen: {
    /** Chance that a dead end gets an odd detail (chair, stain, outlet too high). */
    deadEndDetailChance: 0.35,
    /** Maximum props per chunk (pool sizing). */
    maxPropsPerChunk: 6,
    /** Prop mix for dead ends. */
    deadEndProps: { chair: 0.45, stain: 0.35, outlet: 0.2 },
    /** Outlets in dead ends sit uncomfortably high. */
    outletHeight: [2.1, 2.5],
    /** Share of ceiling tiles that are yellowed. */
    ceilingStainChance: 0.3,
  },

  /** Rare, deterministic anomaly rooms. Chances are per eligible chunk. */
  anomalies: {
    chancePerChunk: 0.075,
    /** Relative weights among anomaly types. */
    weights: {
      pitRoom: 0.26,
      smallDoor: 0.14,
      loop: 0.16,
      manila: 0.26,
      hum: 0.18,
    },
    /** Anomalies never appear this close to spawn (tiles) so the opening minutes stay "normal". */
    minSpawnDistanceTiles: 30,
    /** Manila room wallpaper shift: hue shift (turns) and value multiplier. */
    manilaHueShift: 0.025,
    manilaValue: 0.93,
    /** Loop corridor zig-zag: tiles per leg and number of periods. */
    loopLegTiles: 3,
    loopPeriods: 3,
    /** Small Door: how close the player must get before the destination hall is prefetched. */
    smallDoorPrefetchRadius: 22,
    /** Portal render target scale relative to the screen. */
    portalResolutionScale: 0.5,
    /** How far (in regions) to search for a megastructure hall for the Small Door. */
    smallDoorSearchRegions: 3,
    /** Hum room: panel strobe frequency (Hz) when reduced-flashing is off. */
    humStrobeHz: 11,
    /** Fog density used when rendering the far hall through the Small Door, and on arrival. */
    portalFog: 0.02,
    /** The portal view is only rendered within this distance of the door. */
    portalRenderDistance: 16,
    /** Destination chunks prefetched at full detail around the far doorway (Chebyshev radius). */
    portalPrefetchRadius: 2,
  },

  /** Pooled prop meshes (allocated at boot) and their look. */
  props: {
    pool: { chair: 32, stain: 28, outlet: 28, redDoor: 12, smallDoor: 4 },
    chairColor: [0.05, 0.05, 0.056],
    chairFabric: [0.11, 0.115, 0.13],
    redDoor: [0.62, 0.025, 0.02],
    redFrame: [0.3, 0.04, 0.03],
    outlet: [0.8, 0.78, 0.72],
    doorPaint: [0.62, 0.6, 0.55],
    stainSize: [0.9, 1.8],
  },

  /**
   * Abandoned furniture, like the Backrooms films. Two independent rolls per chunk:
   *
   *  A *normal* scene (most chunks: nothing): a few odd pieces against the walls, an office
   *  someone walked away from, a storage corner, an expedition camp, a living-room corner with a
   *  lamp still on, a dining table with its chairs pushed back.
   *
   *  An *odd* scene, where the place stops making sense: a heap of furniture in the middle of a
   *  room, a row of identical chairs facing the wall, a circle of chairs around a lamp, a tower of
   *  chairs twisting up through the ceiling, things sunk into the floor / stuck through walls /
   *  hanging upside down from the ceiling, a grid of lamps left on in an empty hall, a line of
   *  telephone poles leaning further and further over, the same MISSING poster again and again.
   *
   * Pieces keep the middle of every tile clear, except tiles the generator *buries* (heaps,
   * circles, big pieces): those are blocked for walking and sight, and only ever chosen when
   * their neighbours stay connected without them, so nothing is ever cut off.
   */
  furniture: {
    /** Chance per chunk of each normal scene kind, by biome (the rest of the time: nothing). */
    scenes: {
      warren: { scatter: 0.26, office: 0.11, storage: 0.05, camp: 0.02, living: 0.08, dining: 0.04 },
      stairwell: { scatter: 0.24, office: 0.07, storage: 0.07, camp: 0.03, living: 0.06, dining: 0.03 },
      expanse: { scatter: 0.2, office: 0.04, storage: 0.04, camp: 0.03, living: 0.07, dining: 0.05 },
      pillars: { scatter: 0.16, office: 0.03, storage: 0.03, camp: 0.02, living: 0.05, dining: 0.04 },
      mega: { scatter: 0.16, office: 0.04, storage: 0.05, camp: 0.04, living: 0.06, dining: 0.05 },
    },
    /** Chance per chunk of each odd scene kind, by biome (independent of the normal roll). */
    oddities: {
      warren: { pile: 0.025, row: 0.04, circle: 0.012, tower: 0.02, embedded: 0.08, posters: 0.04, lamps: 0.0, poles: 0.008 },
      stairwell: { pile: 0.03, row: 0.03, circle: 0.012, tower: 0.025, embedded: 0.08, posters: 0.03, lamps: 0.01, poles: 0.015 },
      expanse: { pile: 0.06, row: 0.025, circle: 0.03, tower: 0.015, embedded: 0.06, posters: 0.02, lamps: 0.035, poles: 0.05 },
      pillars: { pile: 0.05, row: 0.015, circle: 0.03, tower: 0.015, embedded: 0.05, posters: 0.02, lamps: 0.04, poles: 0.04 },
      mega: { pile: 0.09, row: 0.03, circle: 0.035, tower: 0.02, embedded: 0.05, posters: 0.03, lamps: 0.05, poles: 0.07 },
    },
    /** Items per scene [min, max]. */
    count: { scatter: [1, 3], office: [3, 5], storage: [3, 6], camp: [3, 5], living: [3, 6], embedded: [1, 3] },
    /** Relative weights of what turns up on its own. */
    scatter: {
      boxes: 0.16, boxesSpilled: 0.04, cabinet: 0.1, cabinetFallen: 0.03, chairFallen: 0.07, chairStack: 0.05, mattress: 0.06,
      cooler: 0.04, wetSign: 0.06, cone: 0.04, shelf: 0.05, papers: 0.07, crt: 0.04, couch: 0.03,
      woodChair: 0.08, stool: 0.03, dresser: 0.05, dresserTall: 0.03, nightstand: 0.03, bookcase: 0.04, consoleTable: 0.03,
      floorLamp: 0.04, tvConsole: 0.03, armchair: 0.04, crate: 0.03, poster: 0.03, cable: 0.04, door: 0.02,
    },
    /** A heap: pieces piled up in the middle of a room (2×2 tiles buried). */
    pile: { pieces: [11, 17] },
    /** A row of identical chairs along a wall. */
    row: { minTiles: 4, maxTiles: 8, spacing: 1.0 },
    /** Chairs stacked into a twisting column that goes up through the ceiling. */
    tower: { chairs: [6, 10], twist: 0.38 },
    /** A grid of lamps left on (n × n, every 4 m). */
    lamps: { size: [2, 3] },
    /** Telephone poles in a line, each leaning a little further over than the last. */
    poles: { count: [3, 6], spacingTiles: 3, tiltStep: [0.09, 0.2] },
    /** The same poster, again and again along a wall. */
    posters: { count: [3, 6] },
    /** Lamps (floor and table) left switched on. */
    lampOnChance: 0.5,
    /** Items of a scene gather within this many tiles of its first piece. */
    sceneRadius: 3,
    /** Old TVs left on, showing static (share of CRTs). */
    crtOnChance: 0.35,
    /** Every solid keeps this much clearance around its tile centre (> any body radius). */
    centreClearance: 0.37,
    /** Instances per furniture type (all loaded chunks together). */
    capacity: 192,
    /** ...except these, which the other places use by the hundred (a hotel wing is all doors). */
    capacityByType: {
      HOTEL_DOOR: 2200,
      SCONCE: 2200,
      EXIT_SIGN: 500,
      STREET_LAMP: 600,
      TREE: 700,
      HOUSE: 360,
      BUBBLE: 700,
      PLANT: 360,
      SUNBED: 360,
      BENCH: 400,
      WET_SIGN: 256,
      CAR_RED: 200,
      CAR_BLUE: 200,
      CAR_SILVER: 200,
      MAILBOX: 300,
      FENCE: 500,
      HYDRANT: 160,
      HOUSE_GREEN: 300,
      HOUSE_TAN: 300,
      FLOOR_TILES: 400,
      BLUE_BARREL: 300,
      LAB_BENCH: 300,
      OFFICE_CHAIR: 400,
      ELEC_CABINET: 300,
      HOUSE_BLUE: 300,
    },
    /** Small random turn so nothing lines up too perfectly (radians). */
    yawJitter: 0.07,
    /** TV static hiss: heard within this range of the nearest TV that's on. */
    tvHissRange: 12,
  },

  /** Landmarks: rare, visible from far away, and deliberately repeat sometimes. */
  landmarks: {
    chancePerChunk: 0.035,
    /** Landmarks forced into every megastructure hall. */
    perHall: [1, 3],
    weights: {
      bluePanel: 0.3,
      loneChair: 0.25,
      redDoor: 0.25,
      lightColumn: 0.2,
    },
    blueColor: [0.62, 0.8, 1.35],
    /** The light column: a line of panels this many tiles long that stays lit in a dead area. */
    lightColumnTiles: 12,
  },

  // ---------------------------------------------------------------------------------------------
  // STREAMING, LOD, FOG, ORIGIN
  // ---------------------------------------------------------------------------------------------
  streaming: {
    /** Chebyshev radius (chunks) of full-detail chunks around the player. */
    fullDetailRadius: 2,
    /** Chunks are released only when this much further than the load radius (hysteresis). */
    unloadMargin: 1,
    /** Background build budget per frame (ms). Nothing may hitch while walking. */
    frameBudgetMs: 3,
    /** A single chunk generation step longer than this yields and resumes next frame. */
    generationSliceMs: 4,
    /** Size of the ChunkData LRU cache shared by full detail, LOD, A* and raycasts. */
    dataCacheSize: 720,
    /** Pool sizes (allocated once at boot). */
    fullViewPool: 56,
    /** Maximum instance counts per full-detail chunk. */
    maxWalls: 640,
    maxPillars: 256,
    maxPanels: 160,
    maxRails: 160,
    floorMaxQuads: 1400,
  },

  lod: {
    /** LOD chunks start just outside full detail and go out to the biome's lodRadius. */
    minRadius: 3,
    maxRadius: 10,
    /** Chunks per LOD cell side: one merged mesh + one draw call per cell. */
    cellChunks: 4,
    /** Per-chunk slot capacity inside a cell (vertices / indices). 16 slots must fit Uint16. */
    slotVertices: 3072,
    slotIndices: 4608,
    cellPool: 44,
    /** Vertex positions are stored as Int16 in units of 1/posScale metres. */
    posScale: 64,
    /** Longest merged wall run in LOD (tiles). */
    maxRun: 4,
    /** Albedo (sRGB bytes) used by LOD surfaces; matched to the average of each texture. */
    colors: {
      wall: [196, 176, 92],
      floor: [120, 100, 66],
      ceiling: [214, 208, 186],
      panel: [255, 246, 214],
      blue: [170, 205, 255],
    },
    /** LOD radius grows immediately but shrinks only after this delay (avoids thrash at biome edges). */
    shrinkDelay: 6,
    /** Open-distance (m) at which the LOD radius is forced to maxRadius regardless of biome. */
    openDistanceForMax: 70,
  },

  fog: {
    /** Yellow-grey haze near, ramping to near-black far away (two-tone fog patch). */
    color: [0.36, 0.33, 0.21],
    farColor: [0.035, 0.032, 0.022],
    /** Where (in fog factor) the far colour takes over. */
    farRamp: [0.35, 1.0],
    /** Density range: tight in corridors, thin in megastructure halls. */
    densityMin: 0.0068,
    densityMax: 0.052,
    /** Visibility is set to openDistance × this, so far walls fade softly instead of popping. */
    visibilityScale: 1.25,
    /** Raycasts per sample, spread across this fan (degrees), sampled this often (Hz). */
    rays: 7,
    fanDegrees: 120,
    sampleHz: 5,
    maxRayDistance: 260,
    /** Exponential blend time constant (s). */
    blendSeconds: 1.6,
    /** A high ceiling counts as open space too: open distance ≥ ceiling height × this. */
    ceilingOpenFactor: 4,
    /** Emissive panels and the entity silhouette are fogged less so they read through the haze. */
    panelFogScale: 0.55,
    entityFogScale: 0.5,
    /** Camera far plane. */
    cameraFar: 700,
  },

  floatingOrigin: {
    /** Re-centre when the player gets this far from (0,0,0). */
    threshold: 1000,
  },

  // ---------------------------------------------------------------------------------------------
  // TEXTURES, MATERIALS, LIGHTING
  // ---------------------------------------------------------------------------------------------
  textures: {
    size: 512,
    /** Metres covered by one repeat of each texture (must divide the 32 m chunk). */
    wallpaperMeters: 2,
    carpetMeters: 2,
    ceilingMeters: 2,
    macroMeters: [23, 41],
    wallpaper: {
      base: [201, 180, 88],
      stripePeriodPx: 32,
      chevronDepthPx: 6,
      stripeContrast: 0.07,
      blotchContrast: 0.035,
      grain: 0.05,
    },
    carpet: {
      base: [128, 108, 70],
      speckle: 0.16,
    },
    ceiling: {
      base: [224, 218, 196],
      tilesPerSide: 3,
      pinholes: 1400,
      stainChance: 0.08,
    },
  },

  materials: {
    wallRoughness: 0.92,
    floorRoughness: 1.0,
    ceilingRoughness: 0.95,
    /** How dark the bottom of a wall gets from damp (0..1) and over what height (m). */
    wallStainStrength: 0.35,
    wallStainHeight: 0.55,
    /** Lower terraces get darker (fraction per metre below 0, capped). */
    depthDarkenPerMeter: 0.045,
    depthDarkenMax: 0.55,
    /** Macro variation strength that hides texture tiling. */
    macroStrength: 0.2,
    /** World-space damp carpet patches: noise thresholds and darkening. */
    dampThreshold: [0.6, 0.74],
    dampStrength: 0.62,
    /** World-space ceiling water stains: noise thresholds (body starts at [0]). */
    ceilingStain: [0.63, 0.72],
    /** Breathing-wallpaper hallucination: displacement (m), speed, radius around the camera. */
    breathAmplitude: 0.05,
    breathSpeed: 1.25,
    breathRadius: 9,
    /** Wall box subdivisions (needed for the breathing wobble). */
    wallSegments: [3, 6],
  },

  lighting: {
    hemiSky: [1.0, 0.93, 0.72],
    hemiGround: [0.26, 0.21, 0.12],
    /** Global hemisphere: only a trace, so dead rooms are genuinely dark. */
    hemiIntensity: 0.06,
    /**
     * Bounce light that exists only where panels light things: added in proportion to the local
     * light field (a lit room glows warmly everywhere; a dead room gets nothing).
     */
    bounceColor: [0.95, 0.85, 0.6],
    bounceStrength: 0.38,
    /** Dynamic point lights fade out below this light-field range (see Materials). */
    pointGate: [0.03, 0.3],
    ambient: [1.0, 0.95, 0.8],
    ambientIntensity: 0.035,
    panelColor: [1.0, 0.94, 0.74],
    /** Emissive brightness of an ON panel (instance colour multiplier). */
    panelBrightness: 1.6,
    /** Panel state mix. Must sum to 1. */
    states: { on: 0.7, flicker: 0.15, dead: 0.1, buzz: 0.05 },
    /** Baked light field: texels per metre and world size (must be a multiple of 32 m). */
    fieldTexelsPerMeter: 2,
    fieldMeters: 256,
    /** Light spread (m) of a panel at a normal ceiling; grows with panel height. */
    fieldFalloff: 3.4,
    /** Kernel radius = spread × this (compact (1-(d/r)²)² kernel). */
    fieldKernel: 1.45,
    /**
     * Each panel's kernel is normalised by its area so a panel grid with one panel per this many
     * square metres sums to ~1.0. Higher panels spread the same light thinner (dim hall floors).
     */
    fieldPanelArea: 8,
    /** Spread grows by (1 + h / this) for a panel h metres above the floor. */
    fieldSpreadHeight: 6,
    /** Field value that maps to 255 in the texture. */
    fieldMax: 2.6,
    /** Light lost per metre of depth inside a pit (a 9 m pit is nearly black). */
    pitDarkening: 0.11,
    /** Light-field intensity scale in the shader, and share from flicker panels (average). */
    fieldIntensity: 0.5,
    flickerAverage: 0.4,
    blueAverage: 0.75,
    /** Panels contributing per tile (beyond this the weakest are ignored). */
    fieldMaxPanelsPerTile: 24,
    /** Dynamic PointLight pool (count per quality tier lives in quality.tiers). */
    poolReassignSeconds: 1,
    /** Only panels within this distance (m) of the player are candidates for pool lights. */
    poolRange: 14,
    poolFadeSeconds: 0.35,
    poolIntensity: 3.0,
    poolDistance: 9,
    poolDecay: 1.7,
    poolHeightBelowCeiling: 0.35,
    /** Flicker stutter: stable period range and burst length range (s), burst toggle interval. */
    flickerStable: [1.2, 6.5],
    flickerBurst: [0.08, 0.7],
    flickerToggle: [0.025, 0.11],
    /** Reduced-flashing: minimum seconds between brightness toggles (≤ 3 flashes/s). */
    reducedFlashMinInterval: 0.34,
    /** Entity influence on panels. */
    entityFlickerRadius: 15,
    entityFlickerDip: 0.2,
    entityFlickerSeconds: 0.09,
    /** Panels within this radius (m) of an entity footstep dip. */
    entityFlickerPanelRadius: 10,
    /** Seconds between panels coming back once the entity has gone. */
    entityRestoreInterval: 0.3,
    entityBlackoutRadius: 6,
    entityBlackoutPanelRadius: 9,
    entityBlackoutInterval: 0.28,
    entityRestoreDelay: 3.5,
    /** A Strider within this of the player (m) puts out a panel within reach of it (m) every so often (s). */
    striderBlackoutRange: 30,
    striderBlackoutPanelRadius: 6,
    striderBlackoutEvery: [2.5, 6],
    /** Director blackout wave: seconds between rows. */
    waveRowSeconds: 0.22,
    waveRadius: 60,
    waveRestoreSeconds: 9,
  },

  flashlight: {
    color: [1.0, 0.95, 0.86],
    intensity: 22,
    distance: 32,
    angleDeg: 29,
    penumbra: 0.88,
    decay: 1.5,
    /** Offset from the camera (right, down, forward). */
    offset: [0.18, -0.2, 0.05],
    /** Sway lag: higher = snappier. */
    swayResponse: 11,
    drainPerSecond: 1,
    /** Below this battery fraction the beam sputters and dims. */
    sputterBelow: 0.15,
    toggleNoiseRadius: 4,
    shadowMapSize: 512,
  },

  /**
   * The Async Foundation base: one per world, a few hundred metres from the start, away from
   * where the pages lead. Hazmat teams come and go from it; a crew works inside. Its back door
   * opens into the Async Foundation's building, where the scientists work.
   */
  base: {
    /**
     * Lockdown (see Lockdown): shutters close in (s), stay down after it's quiet (s); the red
     * beacons (brightness, reach, height, turns a second); the klaxon's interval; the panels' level.
     */
    lockdown: { closeSeconds: 6, holdSeconds: 25, redIntensity: 30, redRange: 22, lightHeight: 3.1, beaconHz: 0.7, klaxonEvery: 1.9, panelLevel: 0.25 },
    /** Distance of the base from the start (m), and how far off the pages' first heading. */
    distance: [420, 640],
    awayFromPagesDeg: [110, 250],
    /** Base room (tiles); the Async Foundation's building behind its door is FACILITY_SIZE. */
    size: [24, 16],
    ceiling: 4.4,
    /** Door to the real world: this many tiles from the base's west wall (in its north wall). */
    doorAt: 12,
    /** Colours: cold white panels; the haze inside. */
    panelColor: [0.92, 0.97, 1.06],
    fog: [0.46, 0.48, 0.5],
    /** The haze in the building beyond (thin: it's an office). */
    facilityFog: [0.62, 0.63, 0.62],
    /** Within this range (m) more hazmat teams are out, they turn up sooner, and they come and go from the base. */
    boostRange: 230,
    boostSquads: 4,
    boostRespawn: [8, 25],
    /** Share of a nearby team's routes that go to the base, and how near it counts. */
    teamVisit: 0.5,
    teamRange: 100,
    /** Teams near the base mostly turn up around it (share of spawn attempts). */
    spawnNearBase: 0.6,
    /** The crew: how many work there (the first `crewArmed` armed), when they're there. */
    crew: 11,
    crewArmed: 4,
    crewRange: 120,
    crewLeaveRange: 200,
    /** The building's scientists: how many, and within what range (m) of it they're there. */
    staff: 8,
    staffRange: 110,
    /** A dead Strider this near the outpost (m) gets a scientist sent out to it. */
    studyRange: 70,
    /** The guards and the scientists hear each other's alarm this far (m). */
    alarmRange: 70,
    staffLeaveRange: 190,
    /** Their gear left about in the Backrooms: within this range (m), in this share of chunks. */
    campRange: 170,
    campChance: 0.35,
  },

  // ---------------------------------------------------------------------------------------------
  // PLAYER
  // ---------------------------------------------------------------------------------------------
  /** The player's body in admin mode's third-person view, and the camera that follows it. */
  avatar: {
    /** Camera: this far behind the head, this far up, this far right (over the shoulder). */
    distance: 2.7,
    height: 0.3,
    shoulder: 0.4,
    pivotRaise: 0.02,
    /** Kept this far in front of walls. */
    wallMargin: 0.3,
    /** How fast the body turns to face the way it walks (rad/s-ish). */
    turnRate: 10,
  },

  player: {
    radius: 0.3,
    eyeHeight: 1.62,
    crouchEyeHeight: 1.0,
    crouchSeconds: 0.2,
    walkSpeed: 3.0,
    sprintSpeed: 5.2,
    crouchSpeed: 1.6,
    acceleration: 22,
    deceleration: 14,
    /** Stride length (m per footstep) for each gait. */
    strideWalk: 1.45,
    strideSprint: 1.95,
    strideCrouch: 0.95,
    bobAmplitude: 0.045,
    bobSprintScale: 1.6,
    bobSwayScale: 0.5,
    strafeRollDeg: 1.6,
    rollResponse: 8,
    /** Smooth the camera vertically on stairs. */
    stepSmoothing: 14,
    mouseBaseSensitivity: 0.0022,
    pitchLimitDeg: 88,
    fovDefault: 80,
    fovSprintBoost: 4,
    /** Debug noclip (F3 → N) flying speed (m/s), and how much faster holding sprint makes it. */
    noclipSpeed: 30,
    noclipSprintMultiplier: 3,
    /** Noise radius per footstep. */
    noiseWalk: 6,
    noiseSprint: 16,
    noiseCrouch: 2,
    interactDistance: 2.2,
    interactDotMin: 0.86,
    /** Hurt by people (gunfire, a blow): hits you can take, how slow and how red you are hurt. */
    wounds: { hitsToDie: 2, slow: 0.78, hurtOverlay: 0.32 },
    /**
     * A gun taken off the dead: spread (degrees), time between pulls (s), reload times (s), how
     * far a shot reaches (m), how much it kicks your aim up (radians), and the noise it makes.
     */
    gun: {
      spreadPistol: 1.6, spreadRifle: 1.1, pistolCooldown: 0.28, rifleCooldown: 0.42,
      /**
       * The shotgun: pellets a shot, their spread (degrees), shells it holds, the time between shots
       * (a pump), reload (s), the kick (radians), the noise (m); and how close (m) and with how many
       * pellets home a blast blows someone apart.
       */
      shotgun: { pellets: 9, spread: 4.6, magazine: 6, cooldown: 0.85, reload: 2.7, kick: 0.05, noise: 66, blastRange: 9, blastPellets: 3 },
      /** A shot jams the gun this often (clearing it takes a reload). */
      jam: 0.05,
      reloadPistol: 1.5, reloadRifle: 2.1, range: 60, kickPistol: 0.018, kickRifle: 0.011, noise: 48,
    },
    /**
     * Hiding: reach to a hiding place (m); how long you can hold your breath and get it back
     * (s); breathing noise (m) and how often, a gasp's noise and how long it lasts, getting in or
     * out; how near someone has to be to see you hidden (m).
     */
    hiding: {
      reach: 1.7, breathHold: 9, breathRecover: 5, breathNoise: 2.4, breathEvery: 1.7,
      gaspNoise: 8, gaspSeconds: 2.2, moveNoise: 3, seenWithin: 1.3,
    },
    /** A radio off the dead: calling for help (its noise, and how long before you can again). */
    radio: { callNoise: 9, callCooldown: 25, interference: 22 },
    /** Searching a body: how near (m), and how loud the rustling is (m). */
    searchReach: 2.2,
    searchNoise: 9,
  },

  stamina: {
    max: 100,
    drainPerSecond: 18,
    regenPerSecond: 10,
    regenDelay: 1.2,
    lowThreshold: 25,
    /** After hitting 0 you can't sprint until stamina reaches this. */
    recoverThreshold: 30,
    fovPulseDeg: 2.2,
    fovPulseHz: 1.3,
  },

  sanity: {
    max: 100,
    drainDark: 0.35,
    drainAnomaly: 1.4,
    drainEntityVisible: 5.5,
    /** Looking at a Strider is bad for you too, just slower (you often have to, to get past). */
    drainStriderVisible: 2.4,
    recoverLit: 0.5,
    /** Other people nearby (a hazmat team in sight) help; their bodies don't. */
    recoverCompany: 0.7,
    drainCorpse: 1.2,
    /** A nest close by (m), hiding among the dead, and sudden shocks: a dead man's voice, being shot, a friend dying beside you. */
    drainNest: 1.8,
    nestRange: 9,
    drainPlayDead: 1.0,
    shockVoice: 6,
    shockHurt: 9,
    shockDeath: 4,
    /** Light-field value below which the player is "in darkness" (flashlight off). */
    darkThreshold: 0.2,
    litThreshold: 0.5,
    thresholds: [60, 35, 15],
  },

  hallucinations: {
    footstepsInterval: [14, 32],
    whisperInterval: [18, 40],
    silhouetteInterval: [24, 50],
    silhouetteMinDistance: 10,
    silhouetteMaxDistance: 34,
    /** Vanishes when the view centre gets within this angle, or the player within this distance. */
    silhouetteVanishDeg: 9,
    silhouetteVanishDistance: 7,
    silhouetteMaxSeconds: 6,
    /** Fake footsteps come from behind/beside you at this distance range (m). */
    footstepsDistance: [18, 38],
    /** Hallucinations pause while the real entity is closer than this (never muddy a real warning). */
    suppressWithin: 30,
    /** Breathing wallpaper strength per threshold band. */
    breath: [0.0, 0.35, 0.7, 1.0],
  },

  // ---------------------------------------------------------------------------------------------
  // ENTITY
  // ---------------------------------------------------------------------------------------------
  entity: {
    height: 2.6,
    radius: 0.35,
    /** Pose updates at this rate while the world runs at 60 Hz (stop-motion feel). */
    poseHz: 12,
    headTiltChancePerSecond: 0.18,
    headTiltDegrees: [35, 72],
    headTiltSeconds: [0.6, 2.2],
    color: [0.018, 0.017, 0.016],
    faceColor: [0.07, 0.066, 0.062],
    roughness: 0.32,
    wanderSpeed: 1.6,
    investigateSpeed: 2.8,
    stalkSpeed: 2.2,
    chaseSpeed: 5.0,
    retreatSpeed: 3.2,
    searchSpeed: 2.6,
    turnRate: 5,
    spawnMinDistance: 40,
    spawnNeverWithin: 25,
    spawnMaxDistance: 90,
    wanderRadius: 34,
    /** How strongly wander targets lean toward the player's general area. */
    wanderPlayerBias: 0.35,
    investigateLookSeconds: 4,
    noiseMemorySeconds: 6,
    stalkMinDistance: 20,
    stalkPreferredDistance: 26,
    stalkMaxSeconds: 38,
    chaseRange: 20,
    chaseRepathSeconds: 0.25,
    /** Mandatory spatial cue before any chase (fairness rule). */
    chaseWarningSeconds: 2.1,
    loseSightSeconds: 1.2,
    /** Getting up to speed (m/s²), and cutting corners it can see past (m). */
    accel: 9,
    cornerCut: 1.2,
    /** Losing you, it searches where you were heading this many seconds on, not where you were. */
    predictSeconds: 2.2,
    searchSeconds: 12,
    searchJunctions: 3,
    retreatDistance: 55,
    /** Stalking gives up (and searches) after losing sight for this long. */
    stalkLoseSeconds: 7,
    /** A wander target older than this is replaced. */
    wanderTargetSeconds: 25,
    /** Re-plan after being blocked this long. */
    stuckRepathSeconds: 0.6,
    /** Distance at which a target or waypoint counts as reached. */
    arriveRadius: 1.2,
    /** Junctions searched within this many tiles of the last known position. */
    searchRadiusTiles: 6,
    /** Catches only count within this vertical distance (different terraces don't). */
    catchHeight: 2,
    /** Noise loudness (0..1) needed to divert a wandering / investigating / searching entity. */
    hearWander: 0.1,
    hearInvestigate: 0.2,
    hearSearch: 0.15,
    catchDistance: 1.2,
    /** Coarse off-screen movement speed factor when outside streamed chunks. */
    offscreenSpeedScale: 0.85,
    stepIntervalWander: 0.95,
    stepIntervalChase: 0.36,
    /** Limp: alternating long/short step intervals. */
    limpRatio: 0.62,
  },

  /**
   * The Striders: blind things on four long stringy legs, a glossy black knot of curled fingers
   * where a body should be. They hunt by sound alone. When one hears you it stops and clicks;
   * more noise and it rushes the sound faster than you can sprint. Silence (or crouching) and
   * distance are the only defence. They go rigid and silent while the Tall One hunts.
   */
  striders: {
    /**
     * Nests: how big; how many bones and hoods at most; old ones out in the world (how many, how
     * far from the start, made when the player comes this near); how far a kill is dragged to one;
     * how near one has to be to be a Strider's home, and how often it goes back to it.
     */
    nests: { fetchRange: 16, grabRange: 2.2, radius: 2.4, maxBones: 180, maxHelmets: 28, oldNests: 3, oldDistance: [140, 320], buildWithin: 70, haulRange: 70, homeRange: 90, homeChance: 0.35 },
    /** Dragging a kill away, a noise has to be this loud (0..1) to make it drop it. */
    haulDistract: 0.45,
    /** Hunting in pairs: one this near (m) to what another hears goes round to this far past it (m); how long before it does it again (s). */
    pairRange: 45,
    flankBeyond: 6,
    flankCooldown: 25,
    /** Pool size: most that can exist at once. */
    max: 3,
    /** How many the director wants per phase (the finale has the Tall One hunting too). */
    population: { buildUp: 2, peak: 1, relief: 0, finale: 2 },
    /** The first one appears this far into a run (seconds). */
    introAt: [40, 70],
    /** A slot that emptied (despawn, relief) refills after this long. */
    respawnDelay: [20, 45],
    spawnMinDistance: 30,
    spawnMaxDistance: 58,
    /** Fairness: never appears closer than this, and never in the player's line of sight. */
    spawnNeverWithin: 26,
    /** Share of spawn attempts aimed into the hemisphere the player is facing (so they meet). */
    spawnAheadBias: 0.6,
    /** Two Striders never spawn closer together than this. */
    spawnSeparation: 24,
    /** Out of sight and further than this: quietly removed (the slot refills nearer). */
    despawnDistance: 110,
    /** Needs at least this much headroom to stand. */
    minHeadroom: 2.35,

    // --- Body ------------------------------------------------------------------------------
    /** Body centre height in tall rooms; under a ceiling it stoops to ceiling − clearance. */
    bodyHeight: 2.95,
    minBodyHeight: 1.45,
    ceilingClearance: 0.56,
    radius: 0.35,
    color: [0.012, 0.011, 0.011],
    roughness: 0.2,
    metalness: 0.3,
    innerColor: [0.16, 0.012, 0.014],
    fingers: 7,

    // --- Gait (procedural, one foot plan per leg) --------------------------------------------
    /** Foot distance from the body per behaviour: wide to listen, tucked in when frozen. */
    splay: { roam: 1.05, still: 1.1, listen: 1.42, creep: 1.18, rush: 0.95, feel: 1.32, freeze: 0.5, leave: 1.0, jumpscare: 1.2 },
    /** Base step time (shortens with speed), foot lift and how far ahead a step lands. */
    stepSeconds: 0.4,
    stepLift: 0.3,
    stepLead: 0.32,
    /** A foot steps once it is this far from where it wants to be (less when standing). */
    stepThreshold: 0.42,
    settleThreshold: 0.2,
    /** While listening, a front claw taps the floor this often (s). */
    tapInterval: [0.6, 1.5],
    twitchChancePerSecond: 0.35,

    // --- Movement (the player walks 3.0 m/s and sprints 5.2) ---------------------------------
    roamSpeed: 1.1,
    creepSpeed: 0.8,
    /** Faster than a sprint on purpose: running from one only tells it where you are. */
    rushSpeed: 6.4,
    leaveSpeed: 2.0,
    turnRate: 2.4,
    rushTurnRate: 7,
    roamRadius: 22,
    roamPlayerBias: 0.25,
    roamTargetSeconds: 20,
    stillChance: 0.35,
    stillSeconds: [6, 22],
    arriveRadius: 1.0,
    stuckRepathSeconds: 0.7,
    rushRepathSeconds: 0.3,
    offscreenSpeedScale: 0.85,

    // --- Hearing (it is blind) ---------------------------------------------------------------
    /** Multiplier on every noise radius (walk 6 m → heard at 9 m, sprint 16 m → 24 m). */
    hearingScale: 1.5,
    /** Noise through walls carries this fraction of its radius. */
    occludedHearing: 0.55,
    /** Loudness (0..1) below which a noise is ignored. */
    hearThreshold: 0.04,
    /** Fairness: it clicks for at least this long before any rush (shorter mid-hunt). */
    listenMinSeconds: 1.0,
    listenHuntingMinSeconds: 0.5,
    /** Listening lasts this long, extended by each new noise up to the max. */
    listenSeconds: 2.2,
    listenExtendPerNoise: 0.6,
    listenMaxSeconds: 4.5,
    /** Certainty (rush at 1): first noise × first, each further noise × gain, decays per second. */
    certaintyFirst: 0.6,
    certaintyGain: 1.25,
    certaintyDecay: 0.25,
    /** Unsure but curious: creeps to the sound when certainty ends above this. */
    creepCertainty: 0.3,
    /** After a rush it is "hunting" for this long: sharper hearing, shorter listens. */
    huntingSeconds: 8,
    huntingHearingBoost: 1.3,
    /** At the end of a rush it stands and sweeps its legs for this long. */
    feelSeconds: 1.6,

    // --- Catch ---------------------------------------------------------------------------------
    /** Walk into one (or be where it lands) and it has you. Wider while its legs sweep. */
    touchRadius: 1.0,
    feelTouchRadius: 1.45,
    catchHeight: 2,
    /** A hazmat's blow folds it up for this long (it can't touch anyone meanwhile). */
    stunSeconds: 0.75,
    /**
     * Its swings at people: from this far (m), a swing takes attackSeconds and the claw lands at
     * attackHitSeconds; then a pause before the next. A hit wounds (hazmats.hp blows kill).
     */
    swingReach: 2.3,
    attackSeconds: 0.42,
    attackHitSeconds: 0.17,
    swingCooldown: [0.3, 0.75],

    // --- Presentation ------------------------------------------------------------------------
    /** Legs are re-shaped every frame within this range of the camera; hidden beyond visible. */
    animateDistance: 70,
    visibleDistance: 95,
    /** Wet black prints where the feet land; they dry away. */
    tar: { pool: 160, chancePerStep: 0.3, lifeSeconds: 150, size: [0.16, 0.32] },
    /** Tension added by the nearest Strider. */
    tensionProximityRange: 30,
    tensionProximity: 22,
    tensionListen: 14,
    tensionRush: 35,
    /** Screen dread (VHS crawl) builds inside this distance. */
    dreadRange: 12,
    /** Share of low-sanity silhouettes that are a Strider instead of the Tall One. */
    hallucinationShare: 0.4,
  },

  /**
   * Hazmat teams: people in yellow hazmat suits who wander the level in twos and threes, with
   * torches and whatever they found to hit things with. They leave the player alone. When they
   * run into the Tall One or a Strider they either fight it or run for it.
   */
  hazmats: {
    /** Teams in the pool (the most out at once, near the base), how many away from it, people per team. */
    squads: 4,
    activeSquads: 2,
    squadSize: [2, 3],
    /** The first team turns up this far into a run (s); a team that's gone is replaced after this long. */
    introAt: [45, 90],
    respawnDelay: [50, 120],
    spawnMinDistance: 34,
    spawnMaxDistance: 70,
    /** Never appears closer than this, or anywhere the player can see. */
    spawnNeverWithin: 28,
    spawnAheadBias: 0.55,
    /** Everyone (and everything left of them) out of sight and further than this: removed. */
    despawnDistance: 125,
    /** Needs this much headroom to stand. */
    minHeadroom: 2.1,

    // --- Body ------------------------------------------------------------------------------
    radius: 0.3,
    suitColor: [0.8, 0.62, 0.03],
    gloveColor: [0.06, 0.08, 0.1],
    bootColor: [0.36, 0.13, 0.035],
    /** Bodies animate every frame within this range of the camera; hidden beyond visible. */
    animateDistance: 60,
    visibleDistance: 95,

    // --- Movement (the player walks 3.0 m/s and sprints 5.2) ----------------------------------
    walkSpeed: 1.35,
    runSpeed: 4.4,
    /** Followers keep this far apart along the leader's trail. */
    spacing: 1.6,
    turnRate: 5,
    /** Getting up to speed (m/s²); they slow down twice as fast. */
    accel: 6,
    /** Within this of a waypoint, with the next one in plain sight, they head for that instead. */
    cornerCut: 1.1,
    /** Calm, with someone this close in front of them, they glance at them now and then. */
    glanceRange: 7,
    roamRadius: [16, 34],
    /** Further than this from the player, a team's wandering leans back toward them. */
    roamPlayerBiasBeyond: 55,
    /** Share of arrivals where the team stops to look around, and for how long. */
    haltChance: 0.45,
    haltSeconds: [3, 9],
    arriveRadius: 1.2,
    stuckRepathSeconds: 0.8,
    offscreenSpeedScale: 0.85,

    // --- Senses ----------------------------------------------------------------------------------
    /** They spot the Tall One / a Strider this far off (with line of sight). */
    sightTall: 24,
    sightStrider: 17,
    /** Seeing the player as someone to fight (once they've turned on them) (m). */
    sightPlayer: 22,
    /** Each person's field of view (degrees) around where they look; within 4 m, always. */
    fovDegrees: 150,
    /** They turn to look at the player within this range. */
    noticePlayer: 12,

    // --- Deciding ------------------------------------------------------------------------------
    /** Chance to stand and fight, per threat, before team size and losses adjust it. */
    fightChance: { tall: 0.28, strider: 0.6, player: 0.95 },
    fightPerExtra: 0.18,
    /** After someone dies mid-fight, the chance the rest hold their ground. */
    holdAfterLoss: 0.35,
    /** A beat of "contact!" before they fight or run (s). */
    alertSeconds: [0.45, 0.85],

    // --- Fighting --------------------------------------------------------------------------------
    reach: 1.65,
    windupSeconds: 0.32,
    strikeSeconds: 0.1,
    recoverSeconds: 0.42,
    swingCooldown: [0.5, 0.95],
    /** Against a Strider they swing and step back out of its lunge this far, for this long. */
    striderBackOff: 3.8,
    striderSwingCooldown: [1.1, 1.8],
    hitChance: 0.78,
    /** Hits that drive the Tall One off (it retreats for a while) and that kill a Strider. */
    tallHits: 5,
    striderHits: 8,
    tallRepelSeconds: 45,
    /** Each hit stops the Tall One for this long. */
    tallStaggerSeconds: 0.42,
    /** The Tall One needs this long in reach, without being hit, to take someone. */
    tallGrabSeconds: 0.55,
    /** It goes after people it can see within this range (not while it's after the player). */
    tallPreyRange: 22,
    tallPreySpeed: 4.6,
    /** It stands over them afterwards. */
    tallFeedSeconds: [3, 6],
    /** A dead Strider lies there this long at most before it's removed (out of sight). */
    striderCorpseSeconds: 150,

    // --- Guns and kit ------------------------------------------------------------------------------
    /** Share of team members carrying a gun instead of something to hit with, and of those a rifle. */
    gunChance: 0.35,
    rifleShare: 0.4,
    /** Share also carrying something to work with (a clipboard, a scanner or a camera). */
    toolChance: 0.65,
    /** Each gun in a team makes standing to fight this much likelier. */
    gunFightBonus: 0.15,
    /** Of the blows and shots aimed at the player that should land, the share that do. */
    playerHitScale: 0.5,
    /** What they think of the player (see Hazmats.rep): wary / hostile thresholds, and how fast it fades (/s). */
    repWary: 0.6,
    repHostile: 1,
    repDecay: 0.004,
    /**
     * Their reactions to the player: a warning shot within (m) when wary; staying within 5 m this
     * long (s) gets you taken along; they wait for you past (m) and give up past (m); how much
     * leading a monster onto them costs (see rep).
     */
    warnShotWithin: 4.5,
    /** What they say out loud reaches the player's subtitles from this far (m). */
    hearSayWithin: 24,
    escortAfter: 3,
    escortWait: 9,
    escortLose: 50,
    blameLead: 0.15,
    /** Blame alone never makes them more than a little wary (only shooting one of them makes them hostile). */
    blameCap: 0.5,
    /** How near (m) someone must be, in front of you, to talk to them. */
    talkRange: 2.6,
    /** The last one left loses their mind after this much time alone (s, faster when frightened). */
    madAfter: 45,
    /** They carry their dead home from this far (m). */
    dragRange: 80,
    /** Stopping somewhere darker than this, they may light a flare. */
    darkFlare: 0.08,
    /** Flares and radio lures: how long they burn / crackle (s), how bright, the lure's noise (m). */
    gadgets: { max: 8, flareSeconds: 50, flareRange: 16, flareIntensity: 14, radioSeconds: 40, radioEvery: 1.4, radioNoise: 32, linger: 60 },
    /** The dead who stay: at most this many bodies left lying about. */
    corpses: { max: 24 },
    /**
     * Sneaking away from a Strider that has not rushed: only when it is at least this far (m); the
     * pace (x walking), how loud each step is (m). Places people died are avoided this far (m) for
     * this long (s). A mauled team falls back to the outpost if it is within this (m).
     */
    sneakRange: 11,
    sneakPace: 0.85,
    noiseSneak: 2.5,
    dangerRadius: 30,
    dangerSeconds: 420,
    fallBackRange: 170,
    /** Spare magazines found on a body: at least, at most (fewer is scarcer). */
    lootMagazines: [0, 1],
    /** A torch off a body is worth this much battery. */
    lootBattery: 0.45,
    /** With a radio, traffic from further than this (m) comes out of the player's own speaker. */
    speakerBeyond: 14,
    /** Strider claws it takes to kill one of them; a hit knocks them back and staggers them (m, s). */
    hp: 2,
    knockback: 1.3,
    staggerSeconds: 0.7,
    /**
     * Fear (see HazmatMember.fear): how much the team's fear lowers the odds they fight, and a
     * gun's hit chance at its worst; over boltFear, someone may break and run.
     */
    fearFight: 0.5,
    fearAim: 0.4,
    boltFear: 0.85,
    /** Patching someone up takes this long (s); it stops the bleeding and the limp. */
    aidSeconds: 6,
    /** Someone without a gun takes one off a dead friend, once it's quiet. */
    scavenge: true,
    /** A Strider's wounding blow takes an arm off this often; its killing blow, a head, arm or leg. */
    severWound: 0.35,
    severKill: 0.65,
    /** A Strider's swing lands on someone standing / walking / running this often. */
    swingHit: [0.9, 0.7, 0.45],
    /** A team on patrol answers another team's call (contact, shots, someone down) this far off (m). */
    answerRange: 90,
    /**
     * Shooting: they close to `keep` metres (never nearer than `minRange` to a Strider), aim for
     * `aimSeconds`, then fire; the chance to hit falls off with distance and against something
     * rushing them. Rifles fire short bursts. Every shot is a noise (`noiseGun`).
     */
    pistol: { range: 16, keep: 7, minRange: 3.5, aimSeconds: 0.35, cooldown: [0.3, 0.6], magazine: 12, reload: [1.6, 2.2], hit: 0.78, falloff: 0.025, movingPenalty: 0.25 },
    rifle: { range: 22, keep: 9, minRange: 4, aimSeconds: 0.5, burst: 3, burstGap: 0.1, cooldown: [0.55, 1.0], magazine: 30, reload: [2.0, 2.8], hit: 0.72, falloff: 0.018, movingPenalty: 0.2 },
    noiseGun: 45,
    /** Muzzle flashes and camera flashes light the room for a moment. */
    flash: { color: [1.0, 0.86, 0.6], intensity: 40, distance: 18, angleDeg: 75 },
    /** A dropped torch (or a rifle with its light): how much it bounces and how long it slides. */
    dropBounce: 0.28,
    dropFriction: 5,
    /** Standing about, each person fidgets now and then (s between). */
    fidgetEvery: [4, 13],

    // --- Fleeing -----------------------------------------------------------------------------------
    fleeDistance: [30, 44],
    /** Out of the thing's sight this long: they regroup and carry on. */
    safeSeconds: 4,

    // --- Noise (Striders hear it; the player's walk is 6) -------------------------------------
    noiseWalk: 4,
    noiseRun: 11,
    noiseShout: 18,
    noiseHit: 20,
    noiseRadio: 6,

    // --- Torches -------------------------------------------------------------------------------------
    torch: { color: [1.0, 0.93, 0.8], intensity: 15, distance: 18, angleDeg: 21, penumbra: 0.6, decay: 1.6, beamLength: 7.5, beamOpacity: 0.06 },
    /** A dead one's torch keeps burning this long, then flickers out. */
    torchAfterDeath: [25, 70],

    // --- Audio -------------------------------------------------------------------------------------
    chatterInterval: [7, 16],
    breathRange: 7,
    stepGain: 0.4,
    refDistance: 2.5,
    rolloff: 1.1,
    maxDistance: 80,
  },

  perception: {
    fovDegrees: 110,
    sightRange: 25,
    darkSightRange: 8,
    flashlightVisibilityMultiplier: 2,
    maxSightRange: 42,
    /** Awareness builds at this rate (per second) when the player is in view, decays when not. */
    awarenessGain: 2.2,
    awarenessDecay: 0.6,
    hearingScale: 1.0,
    /** Noise heard through walls reaches this fraction of its radius. */
    occludedHearing: 0.6,
    eyeHeight: 2.3,
  },

  pathfinding: {
    /** Search window (tiles) centred between start and goal. */
    windowTiles: 160,
    maxExpansions: 9000,
    /** Pathfinds per frame (queued beyond this). */
    perFrame: 1,
    diagonal: true,
  },

  // ---------------------------------------------------------------------------------------------
  // DIRECTOR
  // ---------------------------------------------------------------------------------------------
  director: {
    buildUp: [60, 120],
    peakMax: [55, 90],
    relief: [30, 45],
    /** The opening build-up keeps the entity dormant for this long first. */
    dormantAtStart: [35, 55],
    tensionSmoothing: 1.5,
    /** Tension contributions. */
    tensionProximityRange: 60,
    tensionProximity: 45,
    tensionChase: 35,
    tensionStalk: 18,
    tensionLowSanity: 15,
    tensionLowResources: 10,
    /** During build-up the entity is kept at least this far away. */
    buildUpMinDistance: 45,
    /** Peak is skipped to relief early if tension stays above this for long. */
    peakTensionCap: 92,
    /** Seconds at the tension cap before the director forces relief. */
    peakCapSeconds: 8,
    /** After a chase, being this far away counts as an escape. */
    escapeDistance: 30,
    /** Flicker burst frequency multiplier per phase, and ambience bus multipliers. */
    peakFlickerRate: 2.4,
    reliefFlickerRate: 0.6,
    peakAmbience: 1.1,
    reliefAmbience: 0.7,
    phoneMaxSeconds: 90,
    /** Relief help arrives this many seconds into relief. */
    reliefHelpDelay: 4,
    setPieceCooldown: 180,
    setPieceChancePerSecond: 0.012,
    phoneStopDistance: 8,
    phoneDistance: [30, 50],
    doorSlamDistance: [32, 58],
    reliefBatteryChance: 0.55,
    reliefItemDistance: [10, 22],
    finaleLightsOutSeconds: 2.4,
    /** Set piece: claws skitter across the ceiling void right over your head. */
    skitterSeconds: [2.4, 3.4],
    skitterLength: [16, 26],
    logSize: 14,
  },

  // ---------------------------------------------------------------------------------------------
  // ITEMS & OBJECTIVE
  // ---------------------------------------------------------------------------------------------
  notes: {
    distances: [80, 180, 300, 450, 600],
    /** Indices of notes that must sit inside megastructure halls. */
    megaHallNotes: [2, 4],
    pickupDistance: 2.0,
    flutterRadius: 18,
    glintIntensity: 0.9,
  },

  batteries: {
    /** About one battery per this many chunks. */
    chunkChance: 0.33,
    pickupDistance: 1.3,
    glintHz: 0.8,
    restore: 45,
  },

  exit: {
    distance: 400,
    hallSize: [240, 180],
    hallCeiling: 26,
    touchDistance: 1.3,
    guideHumGain: 0.6,
    guideHumRange: 600,
    whiteoutSeconds: 3.5,
  },

  // ---------------------------------------------------------------------------------------------
  // AUDIO
  // ---------------------------------------------------------------------------------------------
  audio: {
    masterGain: 0.9,
    compressor: { threshold: -16, knee: 12, ratio: 5, attack: 0.004, release: 0.22 },
    reverbSeconds: 0.9,
    reverbDecay: 3.2,
    reverbSend: 0.22,
    hum: {
      baseGain: 0.05,
      driftSeconds: [2.5, 7],
      driftRange: [0.7, 1.15],
      lowpass: 900,
      noiseBand: [2400, 1.2],
      buzzEmitters: 3,
      buzzGain: 0.5,
      reliefScale: 0.55,
      peakScale: 1.2,
      humRoomGain: 3.4,
    },
    /** Sound of the other places: bed levels, and how often (s) their small sounds come. */
    places: {
      water: 0.05,
      wind: 0.045,
      pad: 0.018,
      dripEvery: [1.2, 4],
      cricketEvery: [0.8, 2.6],
      birdEvery: [2.5, 7],
      dingEvery: [35, 80],
    },
    footsteps: { gain: 0.34, sprintGain: 0.52, crouchGain: 0.15 },
    entity: { stepGain: 1.35, refDistance: 3, rolloff: 1.1, maxDistance: 160, lowpassNear: 7000, lowpassFar: 380 },
    /** Strider claws, clicks, creaks and drips (always audible before it's dangerous). */
    strider: {
      stepGain: 0.62,
      refDistance: 2.5,
      rolloff: 1.15,
      maxDistance: 90,
      lowpassNear: 9000,
      lowpassFar: 900,
      clickGain: 1.0,
      rushGain: 1.15,
      creakInterval: [2.2, 5.5],
      dripInterval: [2.5, 6.5],
      /** Its voice (mimicry, breathing, moans, chattering, keening, a chuckle): how often (s), how loud, how far. */
      voiceInterval: [6, 15],
      /** Using the voices of people it's taken: how often (s), and how far from the player (m). */
      mimicInterval: [18, 38],
      mimicRange: 85,
      voiceGain: 0.9,
      voiceRange: 45,
      /** Creaks and drips are only played within this distance. */
      idleRange: 30,
    },
    /** Heart rate follows max(entity proximity, tension above tensionStart). */
    heartbeat: { minBpm: 60, maxBpm: 150, gain: 0.55, proximityRange: 35, tensionStart: 40 },
    breathing: { gain: 0.3 },
    distant: { interval: [9, 24], distance: [30, 60], gain: 0.7 },
    jumpscareGain: 1.0,
    jumpscareSeconds: 0.6,
    staticSeconds: 1.6,
  },

  /**
   * Background workers: a pool of Web Workers for heavy work off the main thread. 'auto' uses the
   * CPU's cores minus `reserve` (kept for the main thread), capped at `max`; 0 runs every task
   * on the main thread instead (same results, one at a time).
   */
  workers: {
    count: 'auto',
    max: 6,
    reserve: 1,
    /** A task still unfinished after this long is abandoned and its worker restarted (0 = never). */
    taskTimeoutMs: 20000,
    /** A worker that fails to start this many times in a row is given up on. */
    maxRestarts: 3,
  },

  // ---------------------------------------------------------------------------------------------
  // RENDERING, POST, QUALITY
  // ---------------------------------------------------------------------------------------------
  render: {
    toneExposure: 0.92,
    cameraNear: 0.05,
    clearColor: [0.035, 0.032, 0.022],
  },

  postfx: {
    grain: 0.075,
    aberration: 0.0022,
    vignette: 0.42,
    scanlines: 0.045,
    jitterEvery: [3.5, 9],
    jitterSeconds: [0.06, 0.22],
    jitterStrength: 0.006,
    /** Sanity layer maxima (applied as sanity → 0). */
    sanityAberration: 0.012,
    sanityWarp: 0.018,
    sanityDesaturate: 0.65,
    tearChancePerSecond: 0.6,
    afterimageChancePerSecond: 0.22,
    afterimageSeconds: 0.55,
    /** Dread (something is very close): tape tracking rolls, the frame pulses and closes in. */
    dreadVignette: 0.35,
    dreadRoll: 0.012,
    dreadPulse: 0.22,
    dreadAberration: 0.006,
  },

  quality: {
    order: ['low', 'medium', 'high'],
    tiers: {
      low: { pixelRatio: 0.75, lightPool: 2, torchLights: 1, postFX: false, shadows: false, msaa: 0, lodScale: 0.7, anisotropy: 16 },
      medium: { pixelRatio: 1.0, lightPool: 4, torchLights: 2, postFX: true, shadows: false, msaa: 0, lodScale: 1.0, anisotropy: 16 },
      high: { pixelRatio: 1.5, lightPool: 6, torchLights: 3, postFX: true, shadows: true, msaa: 4, lodScale: 1.0, anisotropy: 16 },
    },
    /** Auto: drop one tier if the average frame time stays above this for this long. */
    autoDropFrameMs: 20,
    autoDropSeconds: 3,
    autoStartTier: 'medium',
  },

  ui: {
    hudFadeSeconds: 0.6,
    /** The camera drifting behind the main menu (m/s, rad/s). */
    menuDriftSpeed: 0.75,
    menuDriftTurn: 0.3,
    noteHintAngles: { ahead: 45, side: 135 },
  },

  /** Defaults for persisted settings. */
  settingsDefaults: {
    sensitivity: 1.0,
    invertY: false,
    fov: 80,
    masterVolume: 0.8,
    ambienceVolume: 0.8,
    sfxVolume: 0.9,
    quality: 'auto',
    headBob: true,
    reducedFlashing: false,
  },

  debug: {
    godMode: false,
    showPathSeconds: 8,
  },

  /**
   * Guns and ammo lying about (items/Pickups.js), and guns dropped by the dead (Hazmats.gunNear).
   * All are picked up with E (interact) when in reach and in front of you.
   */
  pickups: {
    /** How close (m) a gun or ammo box has to be to pick it up. */
    reach: 1.7,
    /** Chance a loaded chunk has an ammo box lying in it, and (rarer) a gun someone left behind. */
    ammoChance: 0.09,
    gunChance: 0.025,
    /** Of the guns left lying about: this share are rifles, the rest pistols. */
    rifleShare: 0.3,
    /** Rounds in an ammo box, by the gun you're carrying (it loads whatever you have). */
    ammoRounds: { pistol: 24, rifle: 30, shotgun: 8 },
    /** A gun left lying about holds a magazine and this many spare magazines (min, max). */
    gunSpareMags: [0, 1],
  },

  /**
   * How the people down here react when you're hostile (Game._hostile → HazmatSquad._hostility).
   * You count as hostile while your gun is pointed at someone, and for a while after any shot.
   * (Shooting one of them is a separate, lasting matter: their teams fight you, see `hazmats.rep*`.)
   */
  hostility: {
    /** A shot makes you hostile for this long (s). */
    afterShot: 10,
    /** Pointing your gun at someone: within this range (m) and this many degrees of your aim. */
    aimRange: 22,
    aimCone: 9,
    /** They react only if they can see you: within this range (m), within this many degrees either
     * side of the way they face, with nothing in between. Closer than `senseRange` (m) they notice
     * you whichever way they face. Hiding, they can't see you at all. */
    viewRange: 28,
    viewCone: 75,
    senseRange: 3,
    /** Once you stop being hostile (or they lose sight of you), they calm down after this long (s). */
    calmAfter: 8,
    /** Unarmed: they back away to at least this far (m) ... */
    keepAway: 12,
    /** ... at this pace (m/s; a frightened jog) ... */
    fleeSpeed: 3.4,
    /** ... and closer than this (m) they cower, hands over their visor, instead. */
    cowerRange: 4,
    /** Armed: they hold their ground with their gun on you; one of them speaks up every so often (s). */
    warnEvery: [4, 7],
  },

  /** Admin mode (F4): infinite stamina, teleports, and faster movement. */
  admin: {
    /** Multiplies walk, sprint and crouch speed while admin mode is on. */
    speedMultiplier: 1.7,
  },
};

/** Tile edge length (m). Derived constants are computed once so hot loops don't recompute them. */
export const TILE = CONFIG.world.tileSize;
/** Tiles per chunk side. */
export const CHUNK_TILES = CONFIG.world.chunkTiles;
/** Chunk edge length (m). */
export const CHUNK_SIZE = TILE * CHUNK_TILES;
/** Chunks per region side. */
export const REGION_CHUNKS = CONFIG.world.regionChunks;
/** Tiles per region side. */
export const REGION_TILES = CHUNK_TILES * REGION_CHUNKS;
