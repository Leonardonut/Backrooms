import * as THREE from 'three';
import { CHUNK_TILES, CONFIG, REGION_TILES, TILE } from '../config.js';
import { EventBus } from './EventBus.js';
import { Input } from './Input.js';
import { Loop } from './Loop.js';
import { SaveSystem } from './SaveSystem.js';
import { MenuDrift } from './MenuDrift.js';
import { Renderer } from '../render/Renderer.js';
import { PostFX } from '../render/PostFX.js';
import { World } from '../world/World.js';
import { Portals } from '../world/Portals.js';
import { ANOMALY, FLOOR_STYLE, TILE_FLAG, ZONE } from '../world/ChunkData.js';
import { PlayerController } from '../player/PlayerController.js';
import { Stamina } from '../player/Stamina.js';
import { Flashlight } from '../player/Flashlight.js';
import { Sanity } from '../player/Sanity.js';
import { Hallucinations } from '../player/Hallucinations.js';
import { PlayerAvatar } from '../player/PlayerAvatar.js';
import { Wounds } from '../player/Wounds.js';
import { PlayerGun } from '../player/PlayerGun.js';
import { Hiding } from '../player/Hiding.js';
import { Lockdown } from '../world/Lockdown.js';
import { Machines } from '../world/Machines.js';
import { SSTATE } from '../entity/StriderBrain.js';
import { Entity } from '../entity/Entity.js';
import { EntityBrain, ESTATE, PathBudget } from '../entity/EntityBrain.js';
import { Pathfinder } from '../entity/Pathfinding.js';
import { Perception } from '../entity/Perception.js';
import { Striders } from '../entity/Striders.js';
import { Hazmats } from '../entity/Hazmats.js';
import { DreamFigure } from '../entity/DreamFigure.js';
import { Rng } from './rng.js';
import { Director } from '../director/Director.js';
import { AudioEngine } from '../audio/AudioEngine.js';
import { Synth } from '../audio/Synth.js';
import { Ambience } from '../audio/Ambience.js';
import { Batteries } from '../items/Batteries.js';
import { Pickups } from '../items/Pickups.js';
import { Notes } from '../items/Notes.js';
import { ExitDoor } from '../items/ExitDoor.js';
import { LobbyExit } from '../items/LobbyExit.js';
import { DustMotes } from '../render/DustMotes.js';
import { HUD } from '../ui/HUD.js';
import { Menu } from '../ui/Menu.js';
import { PauseMenu } from '../ui/PauseMenu.js';
import { EndScreen } from '../ui/EndScreen.js';
import { NoteReader } from '../ui/NoteReader.js';
import { InventoryUI } from '../ui/InventoryUI.js';
import { Inventory, ITEMS, ICONS } from '../items/Inventory.js';
import { el } from '../ui/dom.js';
import { DebugOverlay } from '../debug/DebugOverlay.js';
import { LevelMap } from '../debug/LevelMap.js';
import { createGamePool } from '../workers/gamePool.js';
import { chunkDiff } from '../world/chunkTransfer.js';

/** Game states. */
export const STATE = Object.freeze({
  BOOT: 'BOOT',
  MENU: 'MENU',
  PLAYING: 'PLAYING',
  PAUSED: 'PAUSED',
  DEAD: 'DEAD',
  WON: 'WON',
});

const _head = new THREE.Vector3();
const _fwd = new THREE.Vector3();
const _gunNoise = { x: 0, y: 0, z: 0, radius: 0, source: 'player' };
const PG = CONFIG.player.gun;
/** What a dead man's voice says, when something else is using it. */
const MIMIC_LINES = ['"...help... help me... I\'m over here..."', '"...is anyone... on this channel..."', '"...it\'s gone. It\'s gone, you can come out now..."', '"...I can\'t see. Where are you? Come closer..."', '"...don\'t leave me here..."', '"...[your name]... is that you?..."'];
const _to = new THREE.Vector3();
const _dir = new THREE.Vector3();
const SEED_WORDS = ['HUM', 'DAMP', 'YELLOW', 'EXIT', 'CARPET', 'TROFFER', 'MONO', 'NOCLIP', 'WALLPAPER', 'FLICKER', 'MANILA'];

/**
 * Top-level state machine: BOOT → MENU → PLAYING ⇄ PAUSED → DEAD | WON.
 *
 * Everything heavy (renderer, world, pools, audio graph, UI) is built once in `boot`. A run only
 * resets state, so restarting ten times allocates nothing new and doesn't degrade.
 */
export class Game {
  /**
   * @param {HTMLCanvasElement} canvas
   * @param {HTMLElement} uiRoot
   */
  constructor(canvas, uiRoot) {
    this.canvas = canvas;
    this.uiRoot = uiRoot;
    this.state = STATE.BOOT;
    /** Why we're paused: the pause menu or reading a page. */
    this.pauseReason = 'menu';
    this.bus = new EventBus();
    this.save = new SaveSystem();
    this.settings = this.save.loadSettings();
    this.input = new Input(canvas, this.bus);
    this.input.setBindings(this.settings.bindings);
    this.renderer = new Renderer(canvas, this.bus);
    this.renderer.setQuality(this.settings.quality);
    // Presses are dropped after each simulation step, not each rendered frame: on a fast display
    // many frames run no step at all, and clearing there would swallow key presses.
    this.loop = new Loop({
      update: (dt) => {
        this.update(dt);
        this.input.clearPresses();
      },
      render: (a, fdt) => this.render(a, fdt),
    });
    this.runTime = 0;
    this.seedText = CONFIG.seed.default;
    /** Bumped on every run start / quit so stale timers from an old run do nothing. */
    this._seq = 0;
    /** Admin mode (F4): infinite stamina, faster movement, teleports. Stays on across restarts. */
    this.admin = false;
    /** Admin mode was on at some point this run: the run isn't recorded. */
    this._adminUsed = false;
  }

  boot() {
    const scene = this.renderer.scene;
    // --- Background workers (heavy work off the main thread) ------------------------------------
    this.workers = createGamePool();
    /** Result of the background check that a worker builds the same world (F3). */
    this.workerCheck = '-';
    this._workerSeq = 0;
    this.world = new World({ renderer: this.renderer, bus: this.bus });
    this.grid = this.world.grid;
    this.post = new PostFX(this.renderer);
    // --- Audio -------------------------------------------------------------------------------
    this.audio = new AudioEngine(this.bus);
    this.synth = new Synth(this.audio);
    this.ambience = new Ambience({ engine: this.audio, synth: this.synth, world: this.world, bus: this.bus });
    // --- Player ------------------------------------------------------------------------------
    this.stamina = new Stamina();
    this.player = new PlayerController({
      camera: this.renderer.camera,
      input: this.input,
      bus: this.bus,
      grid: this.grid,
      collision: this.world.collision,
      stamina: this.stamina,
    });
    this.flashlight = new Flashlight({ scene, bus: this.bus });
    /** Dust in the air, catching the torch. */
    this.dust = new DustMotes({ scene });
    this.bus.on('origin:shift', (e) => this.dust.translate(e.dx, e.dz));
    /** Your body, seen from behind in admin mode's third-person view. */
    this.avatar = new PlayerAvatar({ scene, materials: this.world.materials });
    this._pivot = new THREE.Vector3();
    this._torchFrom = new THREE.Vector3();
    /** Where pages are looked for from: the camera, or your head in third person. */
    this._eye = { position: new THREE.Vector3(), getWorldDirection: (o) => this.renderer.camera.getWorldDirection(o) };
    this.sanity = new Sanity(this.bus);
    this.halluc = new Hallucinations({ bus: this.bus, world: this.world, synth: this.synth });
    // --- Entity ------------------------------------------------------------------------------
    this.entity = new Entity({ scene, materials: this.world.materials });
    this.perception = new Perception(this.grid, this.bus);
    this.pathBudget = new PathBudget();
    this.brain = new EntityBrain({
      grid: this.grid,
      collision: this.world.collision,
      bus: this.bus,
      pathfinder: new Pathfinder(this.grid.tall),
      budget: this.pathBudget,
      perception: this.perception,
    });
    this.entitySeen = false;
    // --- Striders ----------------------------------------------------------------------------
    this.striders = new Striders({
      scene, materials: this.world.materials, grid: this.grid, collision: this.world.collision,
      bus: this.bus, budget: this.pathBudget,
    });
    // --- Hazmat teams ------------------------------------------------------------------------
    this.hazmats = new Hazmats({
      scene, materials: this.world.materials, grid: this.grid, collision: this.world.collision,
      bus: this.bus, budget: this.pathBudget, brain: this.brain, striders: this.striders,
    });
    this.brain.npcs = this.hazmats;
    this.hazmats.lightAt = (x, z) => this.world.lighting.levelAt(x, z);
    this.striders.nests = this.hazmats.nests;
    this.lockdown = new Lockdown({ scene, grid: this.grid, collision: this.world.collision, lighting: this.world.lighting, materials: this.world.materials, bus: this.bus });
    this.bus.on('origin:shift', (e) => this.lockdown.translate(e.dx, e.dz));
    /** The building's machines: generator, vending, breakers, first aid, things to search. */
    this.machines = new Machines({ grid: this.grid, lighting: this.world.lighting, bus: this.bus });
    this.hazmats.machines = this.machines;
    /** What you're carrying (see items/Inventory.js for every kind of item). */
    this.inv = new Inventory();
    /** Guns in the bag besides the one in your hands: { kind, mag, spare, jammed }. @type {Array<{ kind: string, mag: number, spare: number, jammed: boolean }>} */
    this.spareGuns = [];
    this._throwCool = 0;
    this.dreamFigure = new DreamFigure(scene);
    // --- You: hurt, armed, hidden, on the radio ----------------------------------------------
    this.wounds = new Wounds({ bus: this.bus });
    this.gun = new PlayerGun({ scene, mats: this.hazmats.mats, bus: this.bus });
    this.gun.onShot = (kind) => this._shoot(kind);
    this.gun.onSound = (kind) => this.synth.playerGun(kind);
    this.hiding = new Hiding({ grid: this.grid, collision: this.world.collision, bus: this.bus });
    /** Carrying a radio (taken off the dead). */
    this.hasRadio = false;
    this._radioCool = 0;
    this._radioReply = null;
    this._interfere = 0;
    /** What E would do right now: { kind: 'search'|'dead'|'hide', ... } or null. @type {any} */
    this._focus = null;
    this._focusT = 0;
    /** A tape playing (its stop function). @type {(() => void) | null} */
    this._tapeStop = null;
    // Low-sanity silhouettes are sometimes a Strider instead of the Tall One.
    const ghosts = { tall: this.entity.silhouette, strider: this.striders.silhouette, rng: new Rng(0x6057), cur: /** @type {any} */ (null) };
    this.halluc.setSilhouette({
      show: (x, y, z, yaw) => {
        ghosts.cur = ghosts.rng.chance(CONFIG.striders.hallucinationShare) ? ghosts.strider : ghosts.tall;
        ghosts.cur.show(x, y, z, yaw);
      },
      hide: () => { if (ghosts.cur) ghosts.cur.hide(); },
    });
    this._canSee = (pt) => this.canPlayerSee(pt);
    this._taughtStriders = false;
    // --- Items, portals, director ------------------------------------------------------------
    this.batteries = new Batteries({ world: this.world, bus: this.bus, materials: this.world.materials });
    /** Ammo boxes and guns lying about (dropped guns are on the bodies: `hazmats.gunNear`). */
    this.pickups = new Pickups({ world: this.world, bus: this.bus, materials: this.world.materials, gunMats: this.hazmats.mats });
    /** Seconds you stay hostile after a shot (CONFIG.hostility), and whether you're hostile now. */
    this._shotT = 0;
    this.hostile = false;
    this.notes = new Notes({ world: this.world, bus: this.bus, ambience: this.ambience, scene });
    this.exit = new ExitDoor({ world: this.world, scene, ambience: this.ambience });
    /** The doors out of the Async building, and the card that opens them. */
    this.lobbyExit = new LobbyExit({ world: this.world, scene });
    this.hasKeycard = false;
    this.portals = new Portals({ world: this.world, renderer: this.renderer, bus: this.bus });
    this.director = new Director({
      bus: this.bus, brain: this.brain, world: this.world, ambience: this.ambience,
      synth: this.synth, audio: this.audio, batteries: this.batteries, striders: this.striders,
    });
    this.drift = new MenuDrift(this.player, this.world);
    // --- UI ----------------------------------------------------------------------------------
    const uiSounds = { hover: () => this.synth.ui('hover'), click: () => this.synth.ui('click') };
    this.vignette = /** @type {HTMLElement} */ (document.getElementById('vignette-css'));
    this.hud = new HUD(this.uiRoot);
    this.fade = el('div.fade.black');
    this.uiRoot.appendChild(this.fade);
    this.menu = new Menu({
      root: this.uiRoot,
      input: this.input,
      settings: this.settings,
      records: () => this.save.loadRecords(),
      seed: this.settings.lastSeed || CONFIG.seed.default,
      onPlay: (seed) => this.startRun(seed),
      onSeedPreview: (seed) => this.previewSeed(seed),
      onSettingsChange: (s) => this.applySettings(s),
      onFirstGesture: () => this.audio.init(),
      ui: uiSounds,
    });
    this.pause = new PauseMenu({
      root: this.uiRoot,
      settings: this.settings,
      onResume: () => this.resume(),
      onQuit: () => this.quitToMenu(),
      onSettingsChange: (s) => this.applySettings(s),
      ui: uiSounds,
    });
    this.endScreen = new EndScreen({
      root: this.uiRoot,
      onRetry: () => this.startRun(this.seedText),
      onNewSeed: () => this.startRun(randomSeed()),
      onMenu: () => this.quitToMenu(),
      ui: uiSounds,
    });
    this.reader = new NoteReader({ root: this.uiRoot, onClose: () => this._closeReader() });
    this.bag = new InventoryUI({
      root: this.uiRoot,
      items: () => this._bagItems(),
      equipment: () => this._equipment(),
      keyFor: (a) => this._key(a),
      onUse: (id) => this._useItem(id),
      onClose: () => this._closeBag(),
      ui: uiSounds,
    });
    this.debug = new DebugOverlay({ root: this.uiRoot, game: this });
    this.levelMap = new LevelMap({ root: this.uiRoot, game: this });

    this._wire();
    this.applySettings(this.settings, false);
    this._applyTier(this.renderer.tier);
    this.previewSeed(this.settings.lastSeed || CONFIG.seed.default);
    this._warmShaders();
    this.setState(STATE.MENU);
    this.loop.start();
  }

  /**
   * Compile every shader and upload every pooled GPU buffer before the first frame. Otherwise a
   * material compiles the first time something using it appears (a railing in the first
   * stairwell, the portal in the first small door), and each pooled LOD cell creates its ~1 MB of
   * buffers on first draw: stepping into an open expanse would upload dozens at once (measured:
   * a 579 ms stall). Drawing the whole pool once behind the menu moves that cost to boot.
   */
  _warmShaders() {
    const scene = this.renderer.scene;
    /** @type {Array<() => void>} */
    const undo = [];
    const reveal = (o) => {
      const v = o.visible;
      o.visible = true;
      undo.push(() => { o.visible = v; });
    };
    const attach = (o) => {
      if (o.parent) return;
      scene.add(o);
      undo.push(() => scene.remove(o));
    };
    for (const view of this.world.chunks.viewPool) {
      attach(view.group);
      for (const m of view.instanced) {
        const c = m.count;
        m.count = Math.max(1, c);
        undo.push(() => { m.count = c; });
        reveal(m);
      }
      reveal(view.floor);
      reveal(view.water);
    }
    for (const cell of this.world.lod.pool) attach(cell.mesh);
    for (const m of this.world.furniture.meshes) {
      const c = m.count;
      m.count = Math.max(1, c);
      undo.push(() => { m.count = c; });
      reveal(m);
    }
    for (const type in this.world.props.free) {
      const o = this.world.props.free[type][0];
      if (o) { attach(o); reveal(o); }
    }
    for (const o of [this.entity.root, this.entity.ghost.root, this.exit.group, this.portals.quad, this.striders.ghost.root, this.striders.tar.mesh]) reveal(o);
    for (const u of this.striders.units) reveal(u.rig.root);
    for (const r of this.hazmats.rigs) reveal(r.root);
    for (const b of this.hazmats.beams) reveal(b);
    for (const it of this.notes.items) reveal(it.group);
    for (const b of this.batteries.pool) reveal(b.group);
    for (const s of this.pickups.pool) reveal(s.group);
    reveal(this.debug.pathLine);
    reveal(this.avatar.root);
    reveal(this.gun.group);
    reveal(this.lobbyExit.group);
    reveal(this.dust.points);
    { const fp = this.hazmats.footprints.mesh; const c = fp.count; fp.count = 1; undo.push(() => { fp.count = c; }); reveal(fp); }
    // Things that only appear mid-run: each material compiles here, on a stand-in, not then.
    {
      const quad = new THREE.PlaneGeometry(0.1, 0.1);
      const stand = [this.lockdown.mat, this.hazmats.marks.mesh.material, this.hazmats.nests.bones.material,
        this.hazmats.gadgets.glowMat, new THREE.SpriteMaterial({ map: this.hazmats.gadgets.glowTex, transparent: true, blending: THREE.AdditiveBlending })];
      for (const m of stand) {
        if (!m) continue;
        const o = m.isSpriteMaterial ? new THREE.Sprite(m) : new THREE.Mesh(quad, m);
        o.position.set(0, -50, 0);
        o.frustumCulled = false;
        scene.add(o);
        undo.push(() => scene.remove(o));
      }
      // The gadgets' own (unskinned) geometry with the suit material, and the nests' instances.
      for (const geo of [this.hazmats.gadgets.flareGeo, this.hazmats.gadgets.radioGeo]) {
        const o = new THREE.Mesh(geo, this.hazmats.mats.suit);
        o.position.set(0, -50, 0);
        o.frustumCulled = false;
        scene.add(o);
        undo.push(() => scene.remove(o));
      }
      for (const im of [this.hazmats.nests.bones, this.hazmats.nests.helmets]) {
        const c = im.count;
        im.count = 1;
        undo.push(() => { im.count = c; });
      }
    }
    reveal(this.world.sky.mesh);
    reveal(this.dreamFigure.group);
    const gl = this.renderer.renderer;
    const cam = this.renderer.camera;
    // Shader variants differ by destination: the post chain and the portal render into linear
    // render targets (no tone mapping), the Low tier draws straight to the screen. Warm both.
    gl.compile(scene, cam);
    gl.setRenderTarget(this.portals.rt);
    gl.compile(scene, cam);
    // One real draw uploads every buffer (frustum culling off so nothing is skipped).
    const culled = [];
    scene.traverse((o) => {
      if (o.frustumCulled) {
        culled.push(o);
        o.frustumCulled = false;
      }
    });
    // The portal quad samples this very target, so it sits out the upload draw (its shader
    // is already compiled above).
    this.portals.quad.visible = false;
    gl.render(scene, cam);
    gl.setRenderTarget(null);
    for (const o of culled) o.frustumCulled = true;
    for (let i = undo.length - 1; i >= 0; i--) undo[i]();
  }

  /** Long-lived event wiring (never torn down; the game object lives as long as the page). */
  _wire() {
    const b = this.bus;
    b.on('quality:changed', (e) => this._applyTier(e.config));
    b.on('origin:shift', (e) => {
      // Hiding: the place you're held at moves with everything else.
      const A = this.player.anchor;
      if (A) {
        A.x += e.dx;
        A.z += e.dz;
      }
      this.hiding.translate(e.dx, e.dz);
      this.player.translate(e.dx, e.dz);
      this.brain.translate(e.dx, e.dz);
    });
    b.on('footstep', (e) => {
      this.synth.footstep(e.gait, this._surfaceAt(e.x, e.z));
      // Through blood, your own shoes leave prints.
      this.hazmats.playerStep(e.x, e.y, e.z, this.player.yaw, e.left);
    });
    b.on('flashlight:toggle', () => this.synth.click());
    b.on('battery:collected', () => {
      this.synth.battery();
      this.hud.showToast('battery', 1.5);
    });
    b.on('entity:footstep', (e) => {
      const p = this.player.position;
      this.synth.entityStep(e, e.dist * (e.occluded ? 1.8 : 1), e.drag);
      this.world.lighting.onEntityFootstep(e.x, e.z, p.x, p.z);
    });
    b.on('entity:alert', (e) => this.synth.entityAlert(e));
    b.on('strider:step', (e) => {
      this.synth.striderStep(e, e.dist * (e.occluded ? 1.6 : 1), e.rush);
      if (e.rush || e.dist < 14 || Math.random() < 0.15) {
        const p = this.player.position;
        this.world.lighting.onEntityFootstep(e.x, e.z, p.x, p.z);
      }
    });
    b.on('strider:listen', (e) => {
      this.synth.striderClicks(e, e.seconds);
      const p = this.player.position;
      if (!this._taughtStriders && Math.hypot(e.x - p.x, e.z - p.z) < 25) {
        this._taughtStriders = true;
        this.hud.showToast("it can't see you. it's listening.", 4.5);
      }
    });
    b.on('strider:hear', (e) => this.synth.striderHear(e));
    b.on('strider:rush', (e) => this.synth.striderRush(e));
    b.on('strider:creak', (e) => this.synth.striderCreak(e, e.dist));
    b.on('strider:voice', (e) => this.synth.striderVoice(e, e.dist));
    b.on('strider:mimic', (e) => {
      const at = { x: e.x, y: e.y, z: e.z, voice: e.voice, who: -100 - e.index, wrong: true, open: e.open, by: '' };
      this.synth.hazmat(e.kind, at, e.dist, e.occluded);
      const radio = e.kind === 'callout' || e.kind === 'down' || e.kind === 'chatter';
      if (this.hasRadio && radio && e.dist > CONFIG.hazmats.speakerBeyond) {
        this.synth.hazmat(e.kind, { ...at, speaker: true, who: -200 - e.index }, e.dist, false);
        this.hud.setRadio(true, true);
        this.hud.showSubtitle(`radio · ${e.name}: ${MIMIC_LINES[Math.floor(Math.random() * MIMIC_LINES.length)]}`, 4);
      } else if (e.dist < CONFIG.hazmats.hearSayWithin) {
        this.hud.showSubtitle(`${e.name}: ${MIMIC_LINES[Math.floor(Math.random() * MIMIC_LINES.length)]}`, 4);
      }
      this.bus.emit('director:log', `a Strider used ${e.name}'s voice`);
      // Hearing someone who's dead: it gets under the skin, wherever it's from.
      if (e.dist < 40 || this.hasRadio) this.sanity.shock(CONFIG.sanity.shockVoice);
    });
    b.on('strider:drip', (e) => this.synth.drip(e, e.dist));
    b.on('strider:hurt', (e) => this.synth.striderHurt(e));
    b.on('strider:died', (e) => this.synth.striderDeath(e));
    b.on('entity:hurt', (e) => this.synth.tallHurt(e));
    b.on('hazmat:sound', (e) => this.synth.hazmat(e.kind, e, e.dist, e.occluded));
    b.on('hazmat:hit', (e) => this.synth.impact(e.kind, e, e.dist, e.gun));
    b.on('strider:strike', (e) => this.synth.striderStrike(e, e.dist));
    b.on('hazmat:firstSeen', () => this.hud.showToast('other people. down here.', 4));
    b.on('place:changed', (e) => {
      if (this.state !== STATE.PLAYING) return;
      const seen = this._placesSeen || (this._placesSeen = new Set());
      if (seen.has(e.place)) return;
      seen.add(e.place);
      if (e.place === ZONE.BASE * 8) this.hud.showToast('async foundation · outpost 7', 4);
      else if (e.place === ZONE.FACILITY * 8) this.hud.showToast('baseline. the async foundation, level 1.', 5);
    });
    b.on('lights:panelOut', (e) => {
      if (e) _head.set(e.x, this.grid.ceilAt(e.x, e.z) - 0.05, e.z);
      else _head.set(this.brain.pos.x, this.brain.pos.y + 2.6, this.brain.pos.z);
      this.synth.panelOut(_head);
    });
    b.on('lockdown:klaxon', (e) => {
      const p = this.player.position;
      this.synth.klaxon(e, Math.hypot(e.x - p.x, e.z - p.z));
    });
    b.on('lockdown:shutter', (e) => {
      const p = this.player.position;
      this.synth.shutter(e, Math.hypot(e.x - p.x, e.z - p.z), false);
    });
    b.on('lockdown:clang', (e) => {
      const p = this.player.position;
      this.synth.shutter(e, Math.hypot(e.x - p.x, e.z - p.z), true);
    });
    b.on('player:caught', (e) => this._onCaught(e));
    b.on('player:hit', (e) => this._onHit(e));
    b.on('player:gasp', () => this.synth.gasp());
    b.on('player:keycard', () => this._gotKeycard('a keycard: the scientist trusted you with it'));
    b.on('player:shock', (n) => this.sanity.shock(n));
    b.on('hazmat:say', (e) => {
      if (this.state === STATE.PLAYING && e.dist < CONFIG.hazmats.hearSayWithin) this.hud.showSubtitle(`${e.name}: ${e.text}`, 3.6);
    });
    b.on('machine:sound', (e) => {
      const p = this.player.position;
      this.synth.machine(e.kind, e, Math.hypot(e.x - p.x, e.z - p.z));
    });
    b.on('gadget:sound', (e) => {
      const p = this.player.position;
      this.synth.gadget(e.kind, e, Math.hypot(e.x - p.x, e.z - p.z));
    });
    b.on('hazmat:sound', (e) => {
      if (e.speaker) this.hud.setRadio(true, true);
    });
    b.on('note:collected', (n) => this._onNote(n));
    b.on('player:teleport', (e) => {
      if (e.kind !== 'smallDoor') return;
      const p = this.player.position;
      this.world.chunks.update(p.x, p.z);
      this.world.field.rebakeAround(this.world.chunks.cx, this.world.chunks.cz);
    });
    b.on('input:locked', () => {
      if (this.state === STATE.PAUSED && this.pauseReason === 'menu') this._enterPlaying();
    });
    b.on('input:lockLost', () => {
      if (this.state === STATE.PLAYING) this._pause('menu');
    });
    b.on('input:lockError', () => {
      if (this.state === STATE.PAUSED) this.pause.setHint('The browser needs a moment. Click RESUME again.');
    });
    // Click-to-close for the page reader while the pointer is still locked.
    this.canvas.addEventListener('mousedown', () => {
      if (this.state === STATE.PAUSED && this.pauseReason === 'note') this.reader.close();
    });
  }

  // ------------------------------------------------------------------------------------------
  // Settings
  // ------------------------------------------------------------------------------------------

  /**
   * Apply (and persist) settings.
   * @param {any} s
   * @param {boolean} [persist]
   */
  applySettings(s, persist = true) {
    this.settings = s;
    this.player.applySettings(s);
    this.audio.setVolumes(s);
    if (s.quality !== this.renderer.qualitySetting) this.renderer.setQuality(s.quality);
    this.world.lighting.reducedFlashing = s.reducedFlashing;
    this.post.reducedFlashing = s.reducedFlashing;
    if (persist) this.save.saveSettings(s);
  }

  /** @param {{ postFX: boolean, shadows: boolean }} tier */
  _applyTier(tier) {
    this.flashlight.setShadows(tier.shadows);
    this.hazmats.setTorchLights(tier.torchLights ?? 2);
    this.vignette.classList.toggle('hidden', tier.postFX);
  }

  /**
   * Point the workers at the current world (each rebuilds its generators from the seed alone),
   * then check in the background that a worker builds the start chunk byte for byte as the main
   * thread did. Nothing waits on this; F3 shows the result.
   */
  _initWorkers() {
    const pool = this.workers;
    const seed = this.world.seed;
    const seq = ++this._workerSeq;
    this.workerCheck = 'checking';
    const [sx, sz] = CONFIG.world.spawnTile;
    const cx = Math.floor(sx / CHUNK_TILES);
    const cz = Math.floor(sz / CHUNK_TILES);
    pool.broadcast('world:init', { seed })
      .then(() => pool.run('chunk:generate', { seed, cx, cz }, { priority: 10 }))
      .then((theirs) => {
        if (seq !== this._workerSeq || this.world.seed !== seed) return;
        const diff = chunkDiff(theirs, this.world.chunks.ensure(cx, cz));
        this.workerCheck = diff ? `MISMATCH in ${diff}` : 'start chunk identical';
        if (diff) console.warn(`a worker built the start chunk differently (${diff})`);
      })
      .catch((err) => {
        if (seq === this._workerSeq) this.workerCheck = `failed: ${err.message}`;
      });
  }

  // ------------------------------------------------------------------------------------------
  // States
  // ------------------------------------------------------------------------------------------

  /** @param {string} next */
  setState(next) {
    this.state = next;
    this.input.gameplayEnabled = next === STATE.PLAYING;
    this.loop.resetClock();
  }

  /**
   * Show a seed's world behind the menu.
   * @param {string} seed
   */
  previewSeed(seed) {
    if (seed === this.world.seedText && this.state === STATE.MENU) return;
    this.seedText = seed;
    this.world.load(seed);
    this._initWorkers();
    this.hazmats.setWorld(this.world.plan);
    this.lockdown.setWorld(this.world.plan);
    this.machines.setWorld(this.world.plan);
    this.lobbyExit.setWorld(this.world.plan);
    const s = this.world.spawnPoint();
    this.world.warmup(s.x, s.z, 0);
    this.player.spawn(s.x, s.z, this.world.bestYaw(s.x, s.z));
    this.world.fog.snap(s.x, s.z, this.player.yaw);
    this.drift.reset();
  }

  /**
   * Begin a run (from the menu, "try again" or "new seed"). Called from a click, so pointer
   * lock and audio can start.
   * @param {string} seed
   */
  startRun(seed) {
    this._seq++;
    this.audio.init();
    this.audio.setMuted(false);
    this.audio.applyVolumes();
    this.seedText = seed;
    this.settings.lastSeed = seed;
    this.save.saveSettings(this.settings);
    this.world.load(seed);
    this._initWorkers();
    this.hazmats.setWorld(this.world.plan);
    this.lockdown.setWorld(this.world.plan);
    this.machines.setWorld(this.world.plan);
    this.lobbyExit.setWorld(this.world.plan);
    this.hasKeycard = false;
    this._adminKey = false;
    this.hud.setKey(false);
    this._placesSeen = new Set();
    if (this.admin) this._gotKeycard('a keycard (admin)', true);
    const systems = [this.stamina, this.flashlight, this.sanity, this.halluc, this.brain, this.perception,
      this.director, this.notes, this.batteries, this.pickups, this.exit, this.portals, this.ambience, this.striders, this.hazmats];
    this._taughtStriders = false;
    this.post.dreadTarget = 0;
    for (const sys of systems) sys.reset();
    this._hints = new Set();
    this.lobbyExit.reset();
    this.lobbyExit.setWorld(this.world.plan);
    this.wounds.reset();
    this.lockdown.reset();
    this.gun.reset();
    if (this.admin) this._adminGun();
    this.hiding.reset();
    this.player.anchor = null;
    this.player.hurtSlow = 1;
    this.inv.clear();
    this.spareGuns = [];
    this._kitHud();
    this.hasRadio = false;
    this._radioCool = 0;
    this._radioReply = null;
    this._focus = null;
    this.hud.setRadio(false);
    this.hud.setAmmo(null);
    this.hud.setOverlays(0, 0);
    const s = this.world.spawnPoint();
    this.world.warmup(s.x, s.z, 0);
    const yaw = this.world.bestYaw(s.x, s.z);
    this.player.spawn(s.x, s.z, yaw);
    this.player.noclip = false;
    this.world.fog.snap(s.x, s.z, yaw);
    this.entity.setVisible(false);
    this.runTime = 0;
    this._adminUsed = this.admin;
    this.fade.style.transition = 'none';
    this.fade.style.opacity = '0';
    this.menu.hide();
    this.endScreen.hide();
    this.pause.hide();
    this.hud.show();
    this.hud.showToast('the hum', 3);
    this.pauseReason = 'menu';
    this._enterPlaying();
    this.input.requestLock();
  }

  _enterPlaying() {
    this.pause.hide();
    this.setState(STATE.PLAYING);
  }

  /** @param {'menu'|'note'} reason */
  _pause(reason) {
    this.pauseReason = reason;
    this.setState(STATE.PAUSED);
    if (reason === 'menu') this.pause.show('');
  }

  resume() {
    this.pause.setHint('');
    this.input.requestLock().then((ok) => {
      if (ok) this._enterPlaying();
      else this.pause.setHint('The browser needs a moment. Click RESUME again.');
    });
  }

  quitToMenu() {
    this._seq++;
    this.input.exitLock();
    this.pause.hide();
    this.endScreen.hide();
    if (this.reader.open) {
      this.reader.open = false;
      this.reader.root.classList.add('hidden');
    }
    this.hud.hide();
    this.bag.hide();
    this.brain.reset();
    this.entity.setVisible(false);
    this.striders.reset();
    this.hazmats.reset();
    this.lockdown.reset();
    this.machines.reset();
    this.dreamFigure.reset();
    this.levelMap.close();
    this.post.dreadTarget = 0;
    this.exit.reset();
    this.ambience.reset();
    this.audio.setMuted(false);
    this.audio.applyVolumes();
    this.fade.style.transition = 'none';
    this.fade.style.opacity = '0';
    this.player.noclip = false;
    this.drift.reset();
    this.setState(STATE.MENU);
    this.menu.show();
  }

  // ------------------------------------------------------------------------------------------
  // Notes, death, escape
  // ------------------------------------------------------------------------------------------

  /** @param {{ title: string, text: string, hint: string, count: number }} n */
  _onNote(n) {
    this.synth.paper();
    this._pause('note');
    this.reader.show(n);
  }

  _closeReader() {
    if (this._tapeStop) {
      this._tapeStop();
      this._tapeStop = null;
    }
    const finale = this.notes.collected >= 5 && !this.exit.active;
    if (finale) {
      this.exit.spawn();
      this.director.startFinale();
      this.hud.showToast('something opened', 4);
    }
    if (this.input.locked) this._enterPlaying();
    else this._pause('menu');
  }

  /**
   * Caught: face it, it screams, the tape cuts to black, static, the end screen.
   * @param {{ by: string, index: number } | null} e who caught you (null = the Tall One)
   */
  _onCaught(e) {
    if (this.state !== STATE.PLAYING) return;
    this.setState(STATE.DEAD);
    this.hud.showToast('', 0.01);
    const seq = ++this._seq;
    const p = this.player.position;
    const strider = !!e && e.by === 'strider';
    const at = (strider && this.striders.catcherPos()) || this.brain.pos;
    this.player.yaw = Math.atan2(-(at.x - p.x), -(at.z - p.z));
    this.player.pitch = strider ? 0.02 : 0.1;
    this.player.roll = 0;
    this.player.shake = 1.2;
    this.player.applyCamera(1);
    this.renderer.camera.updateMatrixWorld();
    if (strider) {
      this.entity.setVisible(false);
      this.striders.jumpscare(this.renderer.camera);
    } else {
      this.entity.jumpscare(this.renderer.camera);
    }
    this.audio.fadeBus('ambience', 0, 0.2);
    this.audio.fadeBus('entity', 0, 0.2);
    const dur = this.synth.jumpscare(strider ? 'strider' : 'tall');
    setTimeout(() => {
      if (seq !== this._seq) return;
      // Hard cut.
      this.fade.style.transition = 'none';
      this.fade.className = 'fade black';
      this.fade.style.opacity = '1';
      this.entity.setVisible(false);
      this.synth.tapeStatic();
      setTimeout(() => {
        if (seq === this._seq) this._finishRun(false);
      }, CONFIG.audio.staticSeconds * 1000);
    }, dur * 1000);
  }

  /**
   * Shot, or struck, by one of them: the first one hurts; the next one is the end.
   * @param {{ x: number, z: number, gun: string }} e where it came from
   */
  _onHit(e) {
    if (this.state !== STATE.PLAYING || this.debug.god) return;
    const dead = this.wounds.hit();
    this.sanity.shock(CONFIG.sanity.shockHurt);
    this.synth.playerHurt(!!e.gun);
    this.player.shake = Math.max(this.player.shake, dead ? 1.4 : 0.9);
    // Knocked back a step, away from it.
    const p = this.player.position;
    const dx = p.x - e.x;
    const dz = p.z - e.z;
    const d = Math.hypot(dx, dz) || 1;
    if (!this.hiding.active) this.world.collision.moveAndSlide(p, (dx / d) * 0.35, (dz / d) * 0.35, CONFIG.player.radius, true);
    this.hazmats.blood.burst(p.x, p.y + 1.2, p.z, dx / d, dz / d, dead ? 30 : 16, 2);
    if (dead) this._killedByPeople(e);
    else this.hud.showToast("you're hit · one more will kill you", 3);
  }

  /** The second wound: down, the picture going, black. */
  _killedByPeople(e) {
    this.setState(STATE.DEAD);
    const seq = ++this._seq;
    if (this.hiding.active) this.hiding.leave(this.player);
    this.player.roll = 0.9;
    this.player.pitch = 0.5;
    this.audio.fadeBus('ambience', 0, 1.5);
    this.audio.fadeBus('entity', 0, 1.5);
    this.fade.className = 'fade black';
    this.fade.style.transition = 'opacity 1.6s ease-in';
    this.fade.style.opacity = '1';
    this.bus.emit('director:log', `you were killed by ${e.gun ? 'a hazmat\'s ' + e.gun : 'one of them'}`);
    setTimeout(() => {
      if (seq !== this._seq) return;
      this.synth.tapeStatic();
      setTimeout(() => {
        if (seq === this._seq) this._finishRun(false);
      }, CONFIG.audio.staticSeconds * 1000);
    }, 1800);
  }

  // ------------------------------------------------------------------------------------------
  // What E does, the gun, the radio
  // ------------------------------------------------------------------------------------------

  /**
   * What's in reach to do something with (four times a second): a body to search (or, once
   * searched, to lie down among), or somewhere to hide.
   */
  _findFocus() {
    const p = this.player.position;
    this.player.forward(_fwd);
    // A gun someone dropped, or an ammo box / gun lying about.
    const gg = this.hazmats.gunNear(p, _fwd);
    if (gg) {
      this._focus = { kind: 'groundGun', ...gg };
      return;
    }
    const pk = this.pickups.near(p, _fwd);
    if (pk) {
      this._focus = { kind: 'pickup', s: pk };
      return;
    }
    const m = this.hazmats.bodyNear(p, _fwd);
    if (m) {
      this._focus = { kind: m.searched ? 'dead' : 'search', m, name: m.scientist ? `Dr. ${m.name}` : m.name, x: m.pos.x, z: m.pos.z };
      return;
    }
    // The lobby doors.
    if (this._exitDist < CONFIG.player.interactDistance + 0.6) {
      this._focus = { kind: 'exit', locked: !this.hasKeycard };
      return;
    }
    // The alarm's pull station.
    if (this.lockdown.pullDist(p) < 1.9) {
      this._focus = { kind: 'alarm', on: this.lockdown.manual };
      return;
    }
    // Anyone alive in front of you: talk.
    const npc = this.hazmats.npcNear(p, _fwd);
    if (npc) {
      this._focus = { kind: 'talk', m: npc, name: npc.scientist ? `Dr. ${npc.name}` : npc.name };
      return;
    }
    // A machine (or something to search) in reach.
    const mc = this.machines.near(p, _fwd);
    if (mc) {
      this._focus = { kind: 'machine', mc };
      return;
    }
    const c = this.hazmats.corpses.near(p, _fwd);
    if (c) {
      this._focus = { kind: c.loot.searched ? 'dead' : 'search', corpse: c, name: c.name, x: c.x, z: c.z };
      return;
    }
    const s = this.hiding.find(p, this.player.yaw);
    this._focus = s ? { kind: 'hide', spot: { ...s } } : null;
  }

  /** E pressed with something in reach. */
  _useFocus() {
    const f = this._focus;
    if (!f) return;
    if (f.kind === 'groundGun' || f.kind === 'pickup') {
      this._pickUp(f);
      this._focus = null;
      return;
    }
    if (f.kind === 'alarm') {
      const on = this.lockdown.togglePull();
      this.synth.keycard();
      this.hud.showToast(on ? 'the alarm is pulled · the shutters are coming down' : 'the alarm is reset · it lifts once things are quiet', 3.5);
      this._focus = null;
      return;
    }
    if (f.kind === 'machine') {
      this._useMachine(f.mc);
      this._focus = null;
      return;
    }
    if (f.kind === 'talk') {
      this.hazmats.talkTo(f.m);
      this._focus = null;
      return;
    }
    if (f.kind === 'exit') {
      if (f.locked) {
        this.synth.doorLocked(this.lobbyExit.localPos());
        this.hud.showToast('locked. the reader wants a keycard.', 3);
        this._focus = null;
        return;
      }
      this.lobbyExit.setUnlocked(true);
      this._onEscape('outside');
      return;
    }
    if (f.kind === 'hide') {
      this.hiding.enter(f.spot, this.player);
      this.hud.showToast(`hold [${this._key('holdBreath')}] to hold your breath · it finds you by sound`, 4);
      this._focus = null;
      return;
    }
    if (f.kind === 'dead') {
      const a = this.player.yaw;
      this.hiding.enter({ x: f.x + Math.sin(a) * 0.55, z: f.z + Math.cos(a) * 0.55, kind: 'dead', yaw: a, eye: 0.24, range: 1.1, pitch: [-0.35, 0.4] }, this.player);
      this._focus = null;
      return;
    }
    this._applyLoot(f.m ? this.hazmats.search(f.m) : this.hazmats.corpses.search(f.corpse, this.hazmats.rng));
    this._focus = null;
  }

  /** E on a machine: what it does, and what it gives. @param {any} mc */
  _useMachine(mc) {
    const p = this.player.position;
    const was = this.machines.power;
    const r = this.machines.use(mc, {
      gun: this.gun.has,
      hurt: this.wounds.hurt,
      keyHint: () => this.hazmats.keyHint(),
      mapHint: () => this._mapHint(),
    });
    if (!r) return;
    const g = r.give || {};
    this._applyEffect(g);
    if (g.rounds && this.gun.has) this.gun.spare += g.rounds;
    if (g.shotgun) this._hint('gun', `[${this._key('fire')}] fire · [${this._key('reload')}] reload (and clear a jam) · [${this._key('holster')}] put it in your bag`);
    if (g.shotgun) r.text = `${r.text}: ${this._gunText('shotgun', g.shotgun, this._takeGun('shotgun', g.shotgun, this.gun.better('shotgun')))}`;
    if (this._stow(g)) r.text = `${r.text} · in your bag`;
    this.hud.showToast(r.text, 3.5);
    // Cutting the power or tripping a breaker in front of the crew doesn't go down well.
    if (mc.kind === 'breaker' || (mc.kind === 'generator' && was && !this.machines.power)) this.hazmats.machineWitness(p.x, p.z, 0.07);
  }

  /** Admin mode carries a shotgun and plenty of shells. */
  _adminGun() {
    if (this.gun.kind === 'shotgun' || this.spareGuns.some((s) => s.kind === 'shotgun')) return;
    // (Into your hands if they're empty, else into the bag.)
    this._takeGun('shotgun', 48, !this.gun.has);
    this.hud.showToast(this.gun.kind === 'shotgun' ? 'a shotgun (admin)' : 'a shotgun (admin) · in your bag', 3);
  }

  /** The map board: which way the lobby doors are, roughly. */
  _mapHint() {
    const p = this.player.position;
    const q = this.lobbyExit.localPos();
    const dx = q.x - p.x;
    const dz = q.z - p.z;
    const d = Math.round(Math.hypot(dx, dz) / 5) * 5;
    // North is -Z.
    const dirs = ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'];
    const dir = dirs[(Math.round(Math.atan2(dx, -dz) / (Math.PI / 4)) + 8) % 8];
    return d < 15 ? '"The lobby doors. You are practically standing at them."' : `"MAP: the lobby doors are about ${d} m ${dir}. Someone circled them in red."`;
  }

  /** Throw a flare or a radio lure from your hand, out ahead. @param {'flare'|'lure'} kind */
  _throwKit(kind) {
    if (!this.inv.count(kind) || this._throwCool > 0) return false;
    const p = this.player.position;
    this.player.forward(_fwd);
    const h = Math.hypot(_fwd.x, _fwd.z) || 1;
    const dx = _fwd.x / h;
    const dz = _fwd.z / h;
    const ray = this.grid.raycast(p.x, p.z, dx, dz, 10, true, false);
    const dist = Math.max(1.2, Math.min(10, ray - 0.5));
    const y = this.player.eyeY - 0.25;
    this.hazmats.gadgets.throw(kind === 'flare' ? 'flare' : 'radio', p.x + dx * 0.4, y, p.z + dz * 0.4, p.x + dx * dist, p.z + dz * dist);
    this.inv.take(kind);
    this._throwCool = 0.6;
    this._kitHud();
    if (kind === 'flare') {
      // A light in the dark: a team that isn't busy comes to see (if they don't hate you).
      const sq = this.hazmats.playerCall(p);
      this.hud.showToast(sq ? 'the flare is seen · someone is coming' : 'the flare hisses into the dark', 3);
    } else this.hud.showToast('the radio crackles where it lands · they listen for it', 3);
    return true;
  }

  /** A bandage: the bleeding stops, and you can move again. */
  _bandage() {
    if (!this.inv.count('bandage')) return false;
    if (!this.wounds.hurt) {
      this.hud.showToast('you are not hurt', 2);
      return false;
    }
    this.inv.take('bandage');
    this.wounds.heal();
    this._kitHud();
    this.synth.machine('medkit', this.player.position, 0);
    this.hud.showToast('you bind the wound · it slows, and stops', 3);
    return true;
  }

  /** The bag's short line on the HUD (with the quick keys). */
  _kitHud() {
    const all = this.inv.list();
    const parts = all.filter((i) => i.def.action).map(({ n, def }) => `${def.name.split(' ').pop().toUpperCase()} ${n} [${this._key(def.action)}]`);
    if (all.length) parts.push(`[${this._key('inventory')}] BAG`);
    this.hud.setKit(parts.join(' · '));
  }

  /** Stamina, sanity, healing, battery: what a machine or an item does to you. @param {import('../items/Inventory.js').Effect} g */
  _applyEffect(g) {
    if (g.heal) while (this.wounds.hurt) this.wounds.heal();
    if (g.stamina) this.stamina.value = this.stamina.max;
    if (g.sanity) this.sanity.value = Math.min(CONFIG.sanity.max, this.sanity.value + g.sanity * CONFIG.sanity.max);
    if (g.battery) this.flashlight.addBattery(g.battery);
  }

  /** Put whatever items are in a give / loot record into the bag. @param {Record<string, any>} g @returns {boolean} anything stowed */
  _stow(g) {
    let any = false;
    for (const k in g) {
      if (!ITEMS[k] || !(g[k] > 0)) continue;
      this.inv.add(k, g[k]);
      any = true;
    }
    if (any) {
      this._kitHud();
      this._hint('bag', `[${this._key('interact')}] with nothing in reach, or [${this._key('inventory')}]: open your bag`);
    }
    return any;
  }

  /** What the bag shows: your gun first (in hand or put away), then the items. */
  _bagItems() {
    const list = this.inv.list();
    const G = this.gun;
    const spares = this.spareGuns.map((s, i) => ({
      id: `gun:${i}`, n: 1, badge: `${s.mag}+${s.spare}`,
      def: { name: s.kind[0].toUpperCase() + s.kind.slice(1), icon: ICONS[s.kind] || ICONS.gun, text: `In your bag.${G.has ? ` Take it out and your ${G.kind} goes in the bag instead.` : ''}`, useLabel: 'TAKE IT OUT' },
    }));
    if (!G.has) return [...spares, ...list];
    const name = G.kind[0].toUpperCase() + G.kind.slice(1);
    const text = G.stowed
      ? 'Put away in your bag. You can\'t fire it from here, and nobody takes you for a threat.'
      : `In your hand, ready.${G.jammed ? ' It\'s jammed: reload to clear it.' : ''} Point it at someone and they will take it as a threat.`;
    return [{ id: 'gun', n: 1, badge: `${G.mag}+${G.spare}`, def: { name, icon: ICONS[G.kind] || ICONS.gun, text, action: 'holster', useLabel: G.stowed ? 'TAKE IT OUT' : 'PUT IT AWAY' } }, ...spares, ...list];
  }

  /**
   * A gun (and its rounds) comes into your hands or your bag. The same kind as one you have: just
   * the rounds, onto that one. Otherwise, with `draw`, it goes in your hands and the one you held
   * goes in the bag; without, it goes in the bag.
   * @param {string} kind @param {number} rounds @param {boolean} draw
   * @returns {{ how: 'new'|'ammo'|'bagAmmo'|'swapped'|'bagged', old: string }}
   */
  _takeGun(kind, rounds, draw) {
    const G = this.gun;
    const old = G.kind;
    if (!G.has) {
      const mag = Math.min(rounds, PlayerGun.magazineOf(kind));
      G.equip(kind, mag, rounds - mag);
      G.stow(false);
      return { how: 'new', old };
    }
    if (G.kind === kind) {
      G.spare += rounds;
      if (draw) G.stow(false);
      return { how: 'ammo', old };
    }
    const i = this.spareGuns.findIndex((s) => s.kind === kind);
    if (i >= 0) {
      this.spareGuns[i].spare += rounds;
      if (!draw) return { how: 'bagAmmo', old };
      this._swapGun(i, true);
      return { how: 'swapped', old };
    }
    const mag = Math.min(rounds, PlayerGun.magazineOf(kind));
    const rec = { kind, mag, spare: rounds - mag, jammed: false };
    if (!draw) {
      this.spareGuns.push(rec);
      return { how: 'bagged', old };
    }
    this.spareGuns.push({ kind: G.kind, mag: G.mag, spare: G.spare, jammed: G.jammed });
    G.equip(kind, rec.mag, rec.spare);
    G.stow(false);
    return { how: 'swapped', old };
  }

  /** For the toast: what happened when a gun came to you. */
  _gunText(kind, rounds, r) {
    const name = kind[0].toUpperCase() + kind.slice(1);
    if (r.how === 'ammo') return `${name} · +${rounds} ammo`;
    if (r.how === 'bagAmmo') return `${name} · +${rounds} ammo for the ${kind} in your bag`;
    if (r.how === 'bagged') return `${name} · ${rounds} rounds · in your bag`;
    if (r.how === 'swapped') return `${name} · ${rounds} rounds · your ${r.old} is in your bag`;
    return `${name} · ${rounds} rounds`;
  }

  /**
   * Take a gun out of the bag: the one in your hands (if any) goes in its place.
   * @param {number} i index in `spareGuns` @param {boolean} [quiet] no toast
   */
  _swapGun(i, quiet = false) {
    const G = this.gun;
    const s = this.spareGuns[i];
    if (!s) return;
    const old = G.kind;
    if (G.has) this.spareGuns[i] = { kind: G.kind, mag: G.mag, spare: G.spare, jammed: G.jammed };
    else this.spareGuns.splice(i, 1);
    G.equip(s.kind, s.mag, s.spare, s.jammed);
    G.stow(false);
    if (quiet) return;
    this.synth.search();
    this.hud.showToast(old ? `you take out the ${s.kind} · the ${old} goes in your bag` : `you take out the ${s.kind}`, 2.5);
  }

  /** Put your gun in the bag, or take it out (the holster key, or from the bag). */
  _toggleGun() {
    const G = this.gun;
    if (!G.has) return;
    G.stow(!G.stowed);
    this.synth.search();
    this.hud.showToast(G.stowed ? `you put the ${G.kind} in your bag` : `you take out the ${G.kind}`, 2);
  }

  /** Use one of something in the bag. @param {string} id */
  _useItem(id) {
    if (id.startsWith('gun:')) {
      this._swapGun(Number(id.slice(4)));
      if (this.bag.open) this.bag.render();
      return;
    }
    if (id === 'gun') {
      this._toggleGun();
      if (this.bag.open) this.bag.render();
      return;
    }
    const def = ITEMS[id];
    if (!def || !this.inv.count(id)) return;
    if (def.action === 'throwFlare' || def.action === 'throwLure') {
      if (this.hiding.active) {
        this.hud.showToast('not while you are hiding', 2);
        return;
      }
      // Throwing needs the world running: put the bag away first.
      this._closeBag();
      this._throwKit(id === 'flare' ? 'flare' : 'lure');
      return;
    }
    if (def.action === 'bandage') this._bandage();
    else if (def.effect) {
      this.inv.take(id);
      this._applyEffect(def.effect);
      this.synth.machine(id === 'pills' ? 'medkit' : 'cooler', this.player.position, 0);
      this.hud.showToast(def.say || def.name, 3);
      this._kitHud();
    }
    if (this.bag.open) this.bag.render();
  }

  /** What's on you that isn't in the bag, for the bag's top row. */
  _equipment() {
    const out = [{ icon: ICONS.flashlight, name: 'Flashlight', detail: `${Math.round(this.flashlight.battery * 100)}%` }];
    if (this.hasRadio) out.push({ icon: ICONS.radio, name: 'Radio', detail: `[${this._key('radio')}]` });
    if (this.hasKeycard) out.push({ icon: ICONS.keycard, name: 'Keycard', detail: '' });
    out.push({ icon: ICONS.page, name: 'Pages', detail: `${this.notes.collected}/5` });
    return out;
  }

  /** Open the bag: pause, and let the mouse go so it can click. */
  _openBag() {
    if (this.state !== STATE.PLAYING) return;
    this._focus = null;
    this.pauseReason = 'bag';
    this.setState(STATE.PAUSED);
    this.bag.show();
    this.synth.search();
    this.input.exitLock();
  }

  /** Put the bag away and pick up where you were (the pointer needs locking again). */
  _closeBag() {
    if (!this.bag.open) return;
    this.bag.hide();
    if (this.state !== STATE.PAUSED || this.pauseReason !== 'bag') return;
    this.input.requestLock().then((ok) => {
      if (this.state !== STATE.PAUSED || this.pauseReason !== 'bag') return;
      if (ok) this._enterPlaying();
      else this._pause('menu');
    });
    // Until the lock comes back: the world stays paused, nothing else is shown.
  }

  /** What came out of a body's pockets: take it. */
  _applyLoot(got) {
    this.synth.search();
    // Going through a dead man's pockets isn't quiet: the suit rustles, and Striders hear it.
    const pp = this.player.position;
    _gunNoise.x = pp.x;
    _gunNoise.y = pp.y;
    _gunNoise.z = pp.z;
    _gunNoise.radius = CONFIG.player.searchNoise;
    this.bus.emit('noise', _gunNoise);
    const took = [];
    if (got.battery > 0) {
      this.flashlight.addBattery(got.battery);
      took.push('batteries');
    }
    for (const k in got) if (ITEMS[k] && got[k] > 0) took.push(got[k] > 1 ? `${got[k]} × ${ITEMS[k].name.toLowerCase()}` : ITEMS[k].name.toLowerCase());
    this._stow(got);
    if (got.gun) {
      const had = this.gun.has;
      took.push(this._gunText(got.gun, got.rounds, this._takeGun(got.gun, got.rounds, this.gun.better(got.gun))));
      if (!had) this._hint('gun', `[${this._key('fire')}] fire · [${this._key('reload')}] reload (and clear a jam) · [${this._key('holster')}] put it in your bag`);
    }
    if (got.keycard) this._gotKeycard('a keycard');
    if (got.radio && !this.hasRadio) {
      this.hasRadio = true;
      this.hud.setRadio(true);
      const code = this.input.bindings.radio[0];
      took.push(`a radio ([${code.startsWith('Key') ? code.slice(3) : code}] to call for help)`);
    }
    if (got.tape) took.push('a tape');
    if (got.notes) took.push('notes');
    this.hud.showToast(took.length ? took.join(' · ') : 'nothing left on them', 3.5);
    const page = got.tape || got.notes;
    if (page) {
      if (got.tape) this._tapeStop = this.synth.tape(got.tape.lines);
      this._pause('note');
      this.reader.show({ title: page.title, text: page.text, hint: got.tape ? 'the tape runs out in a hiss' : '', tape: !!got.tape });
    }
  }

  /**
   * A shot from your gun: where it goes, what it hits first (a wall, the floor, a Strider, the
   * Tall One, one of them), the noise and the flash.
   * @param {string} kind
   */
  _shoot(kind) {
    this._shotT = CONFIG.hostility.afterShot;
    const cam = this.renderer.camera;
    const shotgun = kind === 'shotgun';
    this.player.pitch += shotgun ? PG.shotgun.kick : kind === 'rifle' ? PG.kickRifle : PG.kickPistol;
    this.player.yaw += (Math.random() - 0.5) * (shotgun ? 0.02 : 0.006);
    const p = this.player.position;
    _gunNoise.x = p.x;
    _gunNoise.y = p.y;
    _gunNoise.z = p.z;
    _gunNoise.radius = shotgun ? PG.shotgun.noise : PG.noise;
    this.bus.emit('noise', _gunNoise);
    // One pellet, or nine: each goes its own way, and what they hit is added up per target.
    /** @type {Map<any, { target: any, n: number, t: number }>} */
    const hits = new Map();
    const pellets = shotgun ? PG.shotgun.pellets : 1;
    for (let k = 0; k < pellets; k++) {
      const { o, d } = this.gun.aim(cam, Math.random);
      if (k === 0) this.hazmats.playerFlash(o, d);
      const r = this._pellet(o, d);
      if (!r) continue;
      const key = r.target.m || r.target.unit || r.target.kind;
      const h = hits.get(key);
      if (h) {
        h.n++;
        h.t = Math.min(h.t, r.t);
      } else hits.set(key, { target: r.target, n: 1, t: r.t });
    }
    for (const h of hits.values()) this.hazmats.playerShot(h.target, p.x, p.z, kind, h.n, h.t);
  }

  /**
   * One pellet (or bullet) from o along d: what it hits first, and how far along.
   * @param {THREE.Vector3} o @param {THREE.Vector3} d
   * @returns {{ target: any, t: number } | null}
   */
  _pellet(o, d) {
    // How far before it hits the room.
    let maxT = PG.range;
    const h = Math.hypot(d.x, d.z);
    if (h > 1e-3) maxT = Math.min(maxT, this.grid.raycast(o.x, o.z, d.x / h, d.z / h, PG.range * h, true, false) / h);
    if (d.y < -1e-3) maxT = Math.min(maxT, (o.y - this.grid.floorAt(o.x, o.z)) / -d.y);
    if (d.y > 1e-3) maxT = Math.min(maxT, (this.grid.ceilAt(o.x, o.z) - o.y) / d.y);
    /** @type {any} */
    let hit = null;
    let best = maxT;
    const test = (cx, cz, r, y0, y1, target) => {
      const t = rayCapsule(o, d, cx, cz, r, y0, y1);
      if (t < best) {
        best = t;
        hit = target;
      }
    };
    for (const u of this.striders.units) {
      const sb = u.brain;
      if (!sb.active || sb.state === SSTATE.DEAD) continue;
      test(sb.pos.x, sb.pos.z, 0.75, sb.pos.y + 0.3, sb.pos.y + u.rig.h + 0.2, { kind: 'strider', unit: u });
    }
    if (this.brain.active) test(this.brain.pos.x, this.brain.pos.z, 0.45, this.brain.pos.y, this.brain.pos.y + 2.8, { kind: 'tall' });
    for (const m of this.hazmats.members) {
      if (!m.active || !m.alive) continue;
      test(m.pos.x, m.pos.z, 0.3, m.pos.y, m.pos.y + 1.85, { kind: 'hazmat', m });
    }
    return hit ? { target: hit, t: best } : null;
  }

  /** Q with a radio: you call for help; someone may answer. */
  _radioCall() {
    const R = CONFIG.player.radio;
    this._radioCool = R.callCooldown;
    this.synth.playerCall();
    const p = this.player.position;
    _gunNoise.x = p.x;
    _gunNoise.y = p.y;
    _gunNoise.z = p.z;
    _gunNoise.radius = R.callNoise;
    this.bus.emit('noise', _gunNoise);
    this.hud.showSubtitle('you: "Hello? Is anyone on this channel? I need help."', 3.2);
    const sq = this.hazmats.playerCall(p);
    this._radioReply = { t: 3.2, sq, hostile: this.hazmats.rep >= CONFIG.hazmats.repWary };
  }

  /** @param {number} dt */
  _radioUpdate(dt) {
    if (!this.hasRadio) return;
    if (this._radioCool > 0) this._radioCool -= dt;
    const r = this._radioReply;
    if (r) {
      r.t -= dt;
      if (r.t <= 0) {
        this._radioReply = null;
        if (r.sq && r.sq.aliveCount) {
          this.hazmats.sound('ack', r.sq.lead);
          this.hud.showSubtitle(`${r.sq.callsign}: "Copy. Stay where you are. Stay quiet. We're coming to you."`, 4.5);
        } else if (r.hostile) {
          this.hud.showSubtitle('radio: "...we know what you did down here. Stay away from us."', 4.5);
        } else {
          this.synth.interference(0.5);
          this.hud.showSubtitle('radio: static. Nobody answers.', 3);
        }
        this.hud.setRadio(true, true);
      }
    }
    // Something close: the radio picks it up.
    const sd = this.striders.nearestDist;
    const R = CONFIG.player.radio;
    if (sd < R.interference && !this.debug.god) {
      this._interfere -= dt;
      if (this._interfere <= 0) {
        const level = 1 - sd / R.interference;
        this._interfere = 0.5 + Math.random() * (1.8 - level * 1.2);
        this.synth.interference(level);
        this.hud.setRadio(true, true);
      }
    }
  }

  /**
   * Out: white out, the hum is gone, real room tone. 'outside' is the way through the building
   * (its ending is told from what you did); the default is the door in the hall.
   * @param {'exit'|'outside'} [ending]
   */
  _onEscape(ending = 'exit') {
    this._ending = ending;
    this.setState(STATE.WON);
    const seq = ++this._seq;
    this.fade.className = 'fade white';
    this.fade.style.transition = `opacity ${CONFIG.exit.whiteoutSeconds}s ease-in`;
    this.fade.style.opacity = '1';
    this.audio.fadeBus('ambience', 0, 1.2);
    this.audio.fadeBus('entity', 0, 0.8);
    this.audio.fadeBus('sfx', 0, 1.2);
    this.ambience.stopExitHum();
    if (ending === 'outside') this.synth.doorsOpen();
    this.synth.roomTone(CONFIG.exit.whiteoutSeconds + 6);
    setTimeout(() => {
      if (seq === this._seq) this._finishRun(true);
    }, CONFIG.exit.whiteoutSeconds * 1000);
  }

  /** @param {boolean} won */
  _finishRun(won) {
    // Admin runs don't count toward records.
    const res = this._adminUsed
      ? { records: this.save.loadRecords(), newBestEscape: false, newLongestSurvival: false }
      : this.save.recordRun({ won, time: this.runTime, ending: this._ending });
    this.input.exitLock();
    this.hud.hide();
    this.endScreen.show({
      won,
      time: this.runTime,
      distance: this.player.distanceWalked,
      pages: this.notes.collected,
      seed: this.seedText,
      records: res.records,
      newBestEscape: res.newBestEscape,
      newLongestSurvival: res.newLongestSurvival,
      admin: this._adminUsed,
      ending: this._ending,
      epilogue: won && this._ending === 'outside' ? this._epilogue() : undefined,
    });
  }

  /**
   * How it ends, told from what you did: who you brought home, who you killed, who's left down
   * there, what you took. @returns {{ title: string, sub: string, lines: string[] }}
   */
  _epilogue() {
    const hz = this.hazmats;
    const d = hz.deeds;
    const crewLeft = hz.crew.aliveCount;
    const staffLeft = hz.staff.aliveCount;
    const lines = [];
    let title = 'YOU WALKED OUT';
    let sub = 'the doors opened onto an ordinary morning';
    if (d.killed >= 3) {
      title = 'YOU WALKED OUT. ALONE.';
      sub = 'you left a trail behind you';
      lines.push(`They will find ${d.killed} people who did not die to anything down there. There will be a report, and your description will be in it.`);
    } else if (d.killed > 0) {
      sub = 'not everyone would have said you were one of them';
      lines.push('Someone will remember that you shot one of them. It will be in the report, in one careful sentence.');
    } else {
      lines.push('Nobody stopped you. The car park was empty, and the sky was the grey of a very early morning. Behind you the doors sighed shut.');
    }
    if (d.escorted > 0) lines.push(`${d.escorted === 1 ? 'A team' : d.escorted + ' teams'} you brought home made it back to the outpost alive, because you did not leave them.`);
    if (staffLeft === 0 && crewLeft === 0) lines.push('The building behind you is silent. Nobody is left in it to say you were ever there.');
    else if (staffLeft + crewLeft > 0) lines.push(`Down there, ${crewLeft + staffLeft} of them are still working, and will say that someone came through, and opened the doors, and did not come back.`);
    if (this.hasRadio && this.hazmats.keyState !== 'taken') lines.push('Your radio is still on. Nobody is talking. Then, very faintly, someone is.');
    else if (this.hasRadio) lines.push('Your radio is still on. Somewhere down there, someone is calling for a person who is not coming back.');
    lines.push('The hum stopped. Somewhere, a car door. It was the first thing you had heard in a long time that was not trying to find you.');
    return { title, sub, lines };
  }

  // ------------------------------------------------------------------------------------------
  // Admin mode
  // ------------------------------------------------------------------------------------------

  /** F4: infinite stamina, faster movement, and the exit / nearest-entity teleports. */
  toggleAdmin() {
    this.admin = !this.admin;
    if (this.admin) this._adminUsed = true;
    this.stamina.infinite = this.admin;
    // Admin mode carries a keycard for the lobby doors (and puts it away again).
    if (this.admin) {
      this._gotKeycard('a keycard (admin)', true);
      this._adminGun();
    } else if (this._adminKey) {
      this._adminKey = false;
      this.hasKeycard = false;
      this.hud.setKey(false);
    }
    this.player.speedMultiplier = this.admin ? CONFIG.admin.speedMultiplier : 1;
    const k = (action) => {
      const code = this.input.bindings[action][0];
      return code.startsWith('Key') ? code.slice(3) : code;
    };
    this.hud.setAdmin(this.admin, `3rd person · ${CONFIG.admin.speedMultiplier}× speed · ∞ stamina`, [
      [k('adminExit'), 'go to exit'],
      [k('adminEntity'), 'nearest entity'],
      [k('adminPlace'), 'next place'],
      [k('adminHazmat'), 'hazmat team'],
      [k('adminBase'), 'async base'],
      [k('adminMap'), 'map'],
      ['F4', 'admin off'],
    ]);
    this.hud.showToast(this.admin ? 'admin on' : 'admin off', 2);
    this.bus.emit('director:log', `admin mode ${this.admin ? 'ON' : 'OFF'}`);
  }

  /**
   * Admin: stand right in front of the exit door, facing it. If the pages aren't all found yet
   * the door is opened anyway (without starting the finale hunt), so it can be touched.
   */
  adminToExit() {
    const e = this.world.plan && this.world.plan.exit;
    if (!e) return;
    if (!this.exit.active) this.exit.spawn();
    const d = this.exit.localPos();
    const x = d.x + e.inwardX * 2.5;
    const z = d.z + e.inwardZ * 2.5;
    // The door is behind -inward from here: face it.
    const yaw = Math.atan2(e.inwardX, e.inwardZ);
    this._adminTeleport(x, z, yaw, 'the exit');
  }

  /**
   * Admin: visit the other places in turn (poolrooms, hotel wing, courtyard, then each kind of
   * dreamscape, the Async base, the real world), the nearest of each kind, landing somewhere open
   * near its middle.
   */
  adminToNextPlace() {
    const R = this.world.regions;
    if (!R) return;
    const kinds = [['pool', 'poolrooms'], ['hotel', 'hotel wing'], ['courtyard', 'courtyard'],
      ['dream0', 'dreamscape: meadow'], ['dream1', 'dreamscape: suburbs'], ['dream2', 'dreamscape: hills'],
      ['base', 'the async foundation base'], ['facility', 'the async building']];
    const o = this.world.origin;
    const p = this.player.position;
    const ptx = (p.x + o.x) / TILE;
    const ptz = (p.z + o.z) / TILE;
    const rx0 = Math.floor(ptx / REGION_TILES);
    const rz0 = Math.floor(ptz / REGION_TILES);
    for (let tries = 0; tries < kinds.length; tries++) {
      this._placeIndex = ((this._placeIndex ?? -1) + 1) % kinds.length;
      const [kind, label] = kinds[this._placeIndex];
      /** @type {{ x0: number, z0: number, x1: number, z1: number } | null} */
      let best = null;
      let bestD = Infinity;
      for (let rz = rz0 - 6; rz <= rz0 + 6; rz++) {
        for (let rx = rx0 - 6; rx <= rx0 + 6; rx++) {
          const reg = R.region(rx, rz);
          const pb = this.world.plan && this.world.plan.base;
          const rects = kind === 'facility'
            ? (pb && pb.rx === rx && pb.rz === rz ? [pb.facility] : [])
            : kind === 'pool' || kind === 'hotel' || kind === 'base'
            ? reg.zones.filter((z) => z.kind === kind)
            : reg.halls.filter((h) => (kind === 'courtyard' ? h.kind === 'courtyard' : h.kind === 'dream' && h.variant === Number(kind[5])));
          for (const r of rects) {
            const d = Math.hypot((r.x0 + r.x1) / 2 - ptx, (r.z0 + r.z1) / 2 - ptz);
            if (d < bestD) {
              bestD = d;
              best = r;
            }
          }
        }
      }
      if (!best) continue;
      const tx0 = Math.floor((best.x0 + best.x1) / 2);
      const tz0 = Math.floor((best.z0 + best.z1) / 2);
      this.world.warmup(tx0 * TILE + TILE / 2 - o.x, tz0 * TILE + TILE / 2 - o.z, 0);
      // The middle may be a sealed hotel room or under a house: spiral out to open floor.
      for (let r = 0; r < 12; r++) {
        for (let dz = -r; dz <= r; dz++) {
          for (let dx = -r; dx <= r; dx++) {
            if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue;
            const tx = tx0 + dx;
            const tz = tz0 + dz;
            const x = tx * TILE + TILE / 2 - this.world.origin.x;
            const z = tz * TILE + TILE / 2 - this.world.origin.z;
            if (this.grid.isBlocked(tx, tz) || this.world.collision.overlaps(x, z, 0.35)) continue;
            this._adminTeleport(x, z, this.world.bestYaw(x, z), label);
            if (kind === 'facility') this.hazmats.summonStaff();
            return;
          }
        }
      }
    }
    this.hud.showToast('no other places nearby', 2.5);
  }

  /**
   * Admin: into the Async base, a few tiles in from its south wall, facing down the room to the
   * door to the real world and the sign over it. Its crew is called in at once if they aren't
   * there yet (normally they only turn up out of sight).
   */
  adminToBase() {
    const b = this.world.plan && this.world.plan.base;
    if (!b) {
      this.hud.showToast('no async base in this world', 2.5);
      return;
    }
    const o = this.world.origin;
    const doorX = (b.door.tx + 0.5) * TILE - o.x;
    const doorZ = (b.door.tz + 0.5) * TILE - o.z;
    const tx0 = b.door.tx;
    const tz0 = b.z0 + 12;
    this.world.warmup(tx0 * TILE + TILE / 2 - o.x, tz0 * TILE + TILE / 2 - o.z, 0);
    // Spiral out from there to open floor inside the base (clear of the furniture and the crew).
    for (let r = 0; r < 8; r++) {
      for (let dz = -r; dz <= r; dz++) {
        for (let dx = -r; dx <= r; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue;
          const tx = tx0 + dx;
          const tz = tz0 + dz;
          if (tx <= b.x0 || tz <= b.z0 || tx >= b.x1 - 1 || tz >= b.z1 - 1) continue;
          const x = tx * TILE + TILE / 2 - o.x;
          const z = tz * TILE + TILE / 2 - o.z;
          if (this.grid.isBlocked(tx, tz) || this.world.collision.overlaps(x, z, 0.35)) continue;
          if (this.hazmats.crew.active && this.hazmats.crew.members.some((m) => m.alive && Math.hypot(m.pos.x - x, m.pos.z - z) < 1.2)) continue;
          this._adminTeleport(x, z, Math.atan2(-(doorX - x), -(doorZ - z)), 'the async foundation base');
          this.hazmats.summonCrew();
          return;
        }
      }
    }
    this.hud.showToast('no room in the base', 2.5);
  }

  /**
   * Admin: jump to the nearest awake entity (the Tall One or a Strider), landing a safe few
   * metres away with it in plain sight, facing it. Admin mode is not god mode: it can still
   * notice you (F3 → G for that).
   */
  adminToNearestEntity() {
    const p = this.player.position;
    /** @type {import('three').Vector3 | null} */
    let target = null;
    let best = Infinity;
    let label = '';
    if (this.brain.active) {
      best = Math.hypot(this.brain.pos.x - p.x, this.brain.pos.z - p.z);
      target = this.brain.pos;
      label = 'the tall one';
    }
    for (const u of this.striders.units) {
      if (!u.brain.active) continue;
      const d = Math.hypot(u.brain.pos.x - p.x, u.brain.pos.z - p.z);
      if (d < best) {
        best = d;
        target = u.brain.pos;
        label = 'a strider';
      }
    }
    if (!target) {
      this.hud.showToast('nothing is awake yet', 2.5);
      return;
    }
    const ex = target.x;
    const ez = target.z;
    // Make sure the ground around it exists before looking for somewhere to stand.
    this.world.warmup(ex, ez, 0);
    const spot = this._standNear(ex, ez, Math.atan2(p.z - ez, p.x - ex));
    if (!spot) {
      this.hud.showToast('no room near it', 2.5);
      return;
    }
    this._adminTeleport(spot.x, spot.z, Math.atan2(-(ex - spot.x), -(ez - spot.z)), label);
  }

  /**
   * Admin: jump to the nearest hazmat team (landing a few metres off, facing them). If there
   * isn't one out, one is sent to you instead.
   */
  adminToHazmats() {
    const p = this.player.position;
    const m = this.hazmats.nearest(p);
    if (!m) {
      const fwd = this.player.forward(new THREE.Vector3());
      fwd.y = 0;
      fwd.normalize();
      if (this.hazmats.summonNear(p, fwd)) this.hud.showToast('a hazmat team', 2);
      else this.hud.showToast('no room for them here', 2.5);
      return;
    }
    const ex = m.pos.x;
    const ez = m.pos.z;
    this.world.warmup(ex, ez, 0);
    const spot = this._standNear(ex, ez, Math.atan2(p.z - ez, p.x - ex));
    if (!spot) {
      this.hud.showToast('no room near them', 2.5);
      return;
    }
    this._adminTeleport(spot.x, spot.z, Math.atan2(-(ex - spot.x), -(ez - spot.z)), m.alive ? 'a hazmat team' : 'what is left of a hazmat team');
  }

  /**
   * A place to stand about 6 m from (ex, ez): walk the maze outward from its tile (so the spot
   * is reachable, not behind a wall or on another terrace), and take the tile nearest 6 m that
   * has a clear line of sight to it, preferring the side you came from. In a tight nook it may
   * be as close as 2.5 m; if nothing reachable can see it at all, the best reachable tile does.
   * @param {number} ex @param {number} ez scene-local @param {number} fromAngle radians
   * @returns {{ x: number, z: number } | null}
   */
  _standNear(ex, ez, fromAngle) {
    const g = this.grid;
    const DX = [0, 1, 0, -1];
    const DZ = [-1, 0, 1, 0];
    const MAX_STEPS = 9;
    const tile = this._tile || (this._tile = { chunk: null, index: 0 });
    const out = this._spot || (this._spot = { x: 0, z: 0 });
    const sx = g.tileX(ex);
    const sz = g.tileZ(ez);
    const seen = new Set([`${sx},${sz}`]);
    let frontier = [[sx, sz]];
    let bestScore = Infinity;
    let bestSeeing = false;
    for (let depth = 1; depth <= MAX_STEPS && frontier.length; depth++) {
      const next = [];
      for (const [tx, tz] of frontier) {
        for (let d = 0; d < 4; d++) {
          if (!g.canStep(tx, tz, d)) continue;
          const nx = tx + DX[d];
          const nz = tz + DZ[d];
          const key = `${nx},${nz}`;
          if (seen.has(key)) continue;
          seen.add(key);
          next.push([nx, nz]);
          const t = g.tile(nx, nz, tile);
          if (!t || (t.chunk.flags[t.index] & (TILE_FLAG.LOOP | TILE_FLAG.RAMP))) continue;
          const x = g.centerX(nx);
          const z = g.centerZ(nz);
          const dist = Math.hypot(x - ex, z - ez);
          // Never closer than 2.5 m (it catches at 1.2); under 3.5 m only if nothing else sees it.
          if (dist < 2.5 || this.world.collision.overlaps(x, z, CONFIG.player.radius + 0.15)) continue;
          const sees = g.lineOfSight(x, z, ex, ez);
          if (bestSeeing && !sees) continue;
          let turn = Math.abs(Math.atan2(z - ez, x - ex) - fromAngle) % (Math.PI * 2);
          if (turn > Math.PI) turn = Math.PI * 2 - turn;
          const score = Math.abs(dist - 6) + turn * 0.8 + Math.max(0, 3.5 - dist) * 3;
          if ((sees && !bestSeeing) || score < bestScore) {
            bestScore = score;
            bestSeeing = sees;
            out.x = x;
            out.z = z;
          }
        }
      }
      frontier = next;
    }
    return bestScore < Infinity ? out : null;
  }

  /**
   * Move the player instantly (admin), loading the destination first and keeping run stats.
   * @param {number} x @param {number} z scene-local @param {number} yaw @param {string} label
   */
  /**
   * What a footstep lands on at a scene-local point.
   * @param {number} x @param {number} z
   * @returns {'carpet'|'water'|'grass'|'hard'}
   */
  _surfaceAt(x, z) {
    const s = this.grid.floorStyleAt(this.grid.tileX(x), this.grid.tileZ(z));
    if (s === FLOOR_STYLE.POOL || s === FLOOR_STYLE.MIRROR) return 'water';
    if (s === FLOOR_STYLE.GRASS) return 'grass';
    if (s === FLOOR_STYLE.CONCRETE || s === FLOOR_STYLE.ROAD || s === FLOOR_STYLE.ROAD_B || s === FLOOR_STYLE.TERRAZZO || s === FLOOR_STYLE.TILE) return 'hard';
    return 'carpet';
  }

  _adminTeleport(x, z, yaw, label) {
    this.world.warmup(x, z, yaw);
    const walked = this.player.distanceWalked;
    this.player.spawn(x, z, yaw);
    this.player.distanceWalked = walked;
    this.world.fog.snap(x, z, yaw);
    this.bus.emit('player:teleport', { kind: 'admin' });
    this.hud.showToast(label, 2);
    this.bus.emit('director:log', `admin: teleported to ${label}`);
  }

  // ------------------------------------------------------------------------------------------
  // Loop
  // ------------------------------------------------------------------------------------------

  /** @param {number} dt */
  update(dt) {
    if (this.input.consumePress('debug')) this.debug.toggle();
    this.debug.hotkeys(this.input);
    if (this.state === STATE.PAUSED) {
      if (this.pauseReason === 'note' && (this.input.consumePress('interact') || this.input.consumePress('pause'))) this.reader.close();
      else if (this.pauseReason === 'bag') this._bagKeys();
      else if (this.pauseReason === 'menu' && this.input.consumePress('pause')) this.resume();
      return;
    }
    if (this.state !== STATE.PLAYING) return;
    const god = this.debug.god;
    if (this.input.consumePress('admin')) this.toggleAdmin();
    if (this.input.consumePress('adminExit') && this.admin) this.adminToExit();
    if (this.input.consumePress('adminEntity') && this.admin) this.adminToNearestEntity();
    if (this.input.consumePress('adminPlace') && this.admin) this.adminToNextPlace();
    if (this.input.consumePress('adminHazmat') && this.admin) this.adminToHazmats();
    if (this.input.consumePress('adminBase') && this.admin) this.adminToBase();
    if (this.input.consumePress('adminMap')) {
      if (this.admin) this.levelMap.cycle();
      else this.levelMap.close();
    }
    if (!this.admin && this.levelMap.open) this.levelMap.close();
    this.levelMap.update(dt);
    if (this.input.consumePress('flashlight') && this.hiding.kind !== 'dead') this.flashlight.toggle(this.player.position);
    this.player.update(dt);
    // Hurt: slower, bleeding.
    if (this.wounds.update(dt)) {
      const pp = this.player.position;
      this.hazmats.blood.burst(pp.x, pp.y + 0.9, pp.z, 0, 0, 2, 0.2);
    }
    this.player.hurtSlow = this.wounds.speedFactor;
    this.gun.update(dt, this.input, !this.hiding.active && !this.gun.stowed);
    if (this.input.consumePress('holster') && !this.hiding.active) this._toggleGun();
    if (this.input.consumePress('radio') && this.hasRadio && this._radioCool <= 0 && !this.hiding.active) this._radioCall();
    this._throwCool -= dt;
    if (!this.hiding.active) {
      if (this.input.consumePress('throwFlare')) this._throwKit('flare');
      if (this.input.consumePress('throwLure')) this._throwKit('lure');
      if (this.input.consumePress('bandage')) this._bandage();
    }
    this._radioUpdate(dt);
    this.hiding.update(dt, this.input, this.player, Math.max(0, 1 - this.striders.nearestDist / 10));
    this.hazmats.playerHidden = this.hiding.active;
    this.hazmats.radioListener = this.hasRadio;
    this.portals.update(this.player);
    this.flashlight.update(dt);
    const p = this.player.position;
    this.updateEntity(dt, god);
    if (this.state !== STATE.PLAYING) return;
    const si = this._sti || (this._sti = { player: p, camera: this.renderer.camera, god: false, canSee: this._canSee, hidden: '' });
    si.god = god;
    si.hidden = this.hiding.kind;
    si.hostile = this._hostile(dt);
    if (this.striders.update(dt, si) || this.state !== STATE.PLAYING) return;
    this.hazmats.update(dt, si);
    {
      const cs = this.hazmats.crew.state;
      this.hazmats.locked = this.lockdown.shut > 0.5;
      const ss = this.hazmats.staff.state;
      this.machines.update(dt);
      this.lockdown.update(dt, (this.hazmats.crew.active && (cs === 'DEFEND' || cs === 'ALERT')) || (this.hazmats.staff.active && ss === 'DEFEND'), p);
      // The nearest Strider puts the lights out round it.
      let nearest = null;
      let nd = Infinity;
      for (const u of this.striders.units) {
        if (!u.brain.active || u.brain.state === SSTATE.DEAD) continue;
        if (u.dist < nd) {
          nd = u.dist;
          nearest = u.brain.pos;
        }
      }
      this.world.lighting.setStrider(!!nearest, nearest ? nearest.x : 0, nearest ? nearest.z : 0);
    }
    this.dreamFigure.update(this.world.place, p, this.player.yaw, this.grid);
    const light = this.world.lighting.levelAt(p.x, p.z);
    this.sanity.update(dt, this._sanityIn(light, god));
    this.batteries.update(dt, p, this.flashlight);
    this.pickups.update(dt);
    let looker = this.renderer.camera;
    if (this.admin) {
      // Third person: pages are found from your head, looking the way the camera looks.
      this._eye.position.set(p.x, this.player.eyeY, p.z);
      looker = /** @type {any} */ (this._eye);
    }
    // E: a page in reach first; else hiding (or getting out), a body, somewhere to hide.
    let press = this.input.consumePress('interact');
    if (this.hiding.active) {
      if (press) this.hiding.leave(this.player);
      press = false;
      this._focus = null;
    } else if (this.notes.focus < 0) {
      this._focusT -= dt;
      if (this._focusT <= 0) {
        this._focusT = 0.25;
        this._findFocus();
      }
      if (press && !this._focus) this._findFocus();
      if (press && this._focus) {
        this._useFocus();
        press = false;
      }
    } else {
      this._focus = null;
    }
    const bagKey = this.input.consumePress('inventory');
    // E with nothing at all in reach (no page either) opens the bag, like Tab.
    if (bagKey || (press && !this._focus && this.notes.focus < 0 && !this.hiding.active)) {
      this._openBag();
      return;
    }
    this.notes.update(dt, p, looker, press);
    if (this.state !== STATE.PLAYING) return;
    const b = this.brain;
    const dist = b.active ? Math.hypot(b.pos.x - p.x, b.pos.z - p.z) : Infinity;
    const sd = this.striders.nearestDist;
    // (God mode, F3 → G: invincible and nothing else. No hallucinations, no screen crawl, no
    // sanity distortion, no radio static: the screen looks like ordinary play.)
    this.halluc.suppressed = god || dist < CONFIG.hallucinations.suppressWithin || sd < CONFIG.hallucinations.suppressWithin * 0.6;
    this.halluc.update(dt, p, this.renderer.camera, this.player.yaw);
    this.director.update(dt, this._directorIn());
    if (this.exit.update(p)) {
      this._onEscape();
      return;
    }
    this._exitDist = this.lobbyExit.update(p);
    // Heart and lungs.
    const H = CONFIG.audio.heartbeat;
    // Striders count as a little further away than they are: the heart is for the Tall One.
    const prox = Math.max(0, 1 - Math.min(dist, sd * 1.25) / H.proximityRange);
    // The picture crawls when something is right on top of you.
    let dread = Math.max(0, 1 - sd / CONFIG.striders.dreadRange, 1 - dist / 9);
    if (this.striders.rushing) dread = Math.max(dread, 0.55);
    this.post.dreadTarget = god ? 0 : dread;
    const strength = Math.max(prox, (this.director.tension - H.tensionStart) / (100 - H.tensionStart));
    this.ambience.heartStrength = Math.max(0, Math.min(1, strength));
    this.ambience.heartBpm = H.minBpm + (H.maxBpm - H.minBpm) * this.ambience.heartStrength;
    this.ambience.breathEffort = this.stamina.low ? 1 - this.stamina.value / CONFIG.stamina.lowThreshold : 0;
    this.runTime += dt;
    this.world.origin.check(p.x, p.z);
  }

  /** Reused inputs for Sanity.update (no allocation in the fixed step). */
  _sanityIn(light, god) {
    const s = this._si || (this._si = { light: 0, flashlight: false, anomaly: false, entityVisible: false, striderVisible: false, company: false, corpse: false, god: false });
    s.light = light;
    s.flashlight = this.flashlight.on;
    s.anomaly = this.inAnomaly(this.player.position.x, this.player.position.z);
    s.entityVisible = this.entitySeen;
    s.striderVisible = this.striders.seen;
    s.company = this.hazmats.companyVisible;
    s.corpse = this.hazmats.corpseVisible;
    s.nest = !!this.hazmats.nests.nearest(this.player.position.x, this.player.position.z, CONFIG.sanity.nestRange);
    s.playDead = this.hiding.kind === 'dead';
    s.god = god;
    return s;
  }

  /** Reused inputs for Director.update. */
  _directorIn() {
    const d = this._di || (this._di = { player: this.player.position, camera: this.renderer.camera, yaw: 0, sanity: 100, battery: 1, stamina: 1, entitySeen: false });
    d.yaw = this.player.yaw;
    d.sanity = this.sanity.value;
    d.battery = this.flashlight.battery;
    d.stamina = this.stamina.fraction;
    d.entitySeen = this.entitySeen;
    return d;
  }

  /**
   * Is a scene-local point inside an anomaly room (sanity drains faster there)?
   * @param {number} x @param {number} z
   */
  inAnomaly(x, z) {
    const t = this.grid.tile(this.grid.tileX(x), this.grid.tileZ(z), this._tile || (this._tile = { chunk: null, index: 0 }));
    return !!t && t.chunk.anomaly[t.index] !== ANOMALY.NONE;
  }

  /**
   * Fixed-step entity: perception inputs, brain, and "can the player see it" (sanity, the
   * director and the never-teleport-while-seen rule all use this).
   * @param {number} dt
   * @param {boolean} god
   */
  updateEntity(dt, god) {
    const b = this.brain;
    const p = this.player.position;
    const L = this.world.lighting;
    const bi = this._bi || (this._bi = { player: p, camera: this.renderer.camera, playerInDark: false, flashlightOn: false, beamOnEntity: false, god: false, hidden: '' });
    bi.hidden = this.hiding.kind;
    bi.playerInDark = L.levelAt(p.x, p.z) < CONFIG.sanity.darkThreshold;
    bi.flashlightOn = this.flashlight.on;
    _head.set(b.pos.x, b.pos.y + 2.2, b.pos.z);
    bi.beamOnEntity = b.active && this.flashlight.illuminates(_head);
    bi.god = god;
    b.update(dt, bi);
    this.entitySeen = b.active && this.canPlayerSee(_head);
    b.seenByPlayer = this.entitySeen;
    L.setEntity(b.active, b.pos.x, b.pos.z);
  }

  /**
   * Is a point on screen, in line of sight, not lost in the fog and actually lit?
   * @param {THREE.Vector3} pt
   */
  canPlayerSee(pt) {
    const cam = this.renderer.camera;
    _to.copy(pt).sub(cam.position);
    const dist = _to.length();
    if (dist < 0.01) return true;
    cam.getWorldDirection(_dir);
    const halfFov = ((cam.fov * cam.aspect) / 2) * (Math.PI / 180);
    if (_to.dot(_dir) / dist < Math.cos(Math.min(1.45, halfFov))) return false;
    const density = this.world.fog.fog.plainDensity * CONFIG.fog.entityFogScale;
    if (dist > 2.2 / Math.max(1e-4, density)) return false;
    if (!this.grid.lineOfSight(cam.position.x, cam.position.z, pt.x, pt.z)) return false;
    const lit = this.world.lighting.levelAt(pt.x, pt.z) > 0.06 || this.flashlight.illuminates(pt);
    return lit || dist < 3;
  }

  /** @param {number} alpha @param {number} frameDt */
  render(alpha, frameDt) {
    this.pathBudget.newFrame();
    if (this.state === STATE.MENU) {
      this.drift.update(frameDt);
      this.player.applyCamera(1);
    } else if (this.state === STATE.DEAD) {
      // Keep shaking on the dead frame; the body stays where the jumpscare put it.
      this.player.shake = Math.max(0, this.player.shake - frameDt * 0.5);
      this.player._shakeT += frameDt;
      this.player.applyCamera(1);
    } else {
      this.player.applyCamera(this.state === STATE.PLAYING ? alpha : 1);
    }
    const cam = this.renderer.camera;
    // Admin mode: third person, the camera behind your body.
    const third = this.admin && (this.state === STATE.PLAYING || this.state === STATE.PAUSED);
    if (third !== this.avatar.visible) this.avatar.setVisible(third);
    if (third) {
      this.avatar.update(this.state === STATE.PLAYING ? frameDt : 0, this.player, this.state === STATE.PLAYING ? alpha : 1);
      this.avatar.placeCamera(cam, this.grid, frameDt, this._pivot);
      // The torch is held up by the face, not at the camera.
      this.player.forward(this._torchFrom).multiplyScalar(0.32);
      this._torchFrom.add(this._pivot);
      this._torchFrom.y -= 0.12;
    }
    this.flashlight.place(cam, frameDt, third ? this._torchFrom : null);
    this.dust.points.visible = this.state === STATE.PLAYING || this.state === STATE.PAUSED;
    if (this.dust.points.visible) this.dust.update(this.state === STATE.PLAYING ? frameDt : 0, cam, this.flashlight);
    this.gun.group.visible = this.gun.has && !this.gun.stowed && !third && !this.hiding.active && this.state !== STATE.DEAD;
    if (this.gun.group.visible) this.gun.setLight(this.world.lighting.levelAt(this.player.position.x, this.player.position.z) + (this.flashlight.on ? 0.35 : 0));
    if (this.gun.group.visible) this.gun.place(cam, this.state === STATE.PLAYING ? frameDt : 0, Math.min(1, this.player.speed / 3));
    const b = this.brain;
    if (this.state !== STATE.DEAD) {
      if (b.active) {
        const ev = this._ev || (this._ev = { x: 0, y: 0, z: 0, yaw: 0, speed: 0, mode: 'idle', headroom: 3 });
        ev.x = b.pos.x;
        ev.y = b.pos.y;
        ev.z = b.pos.z;
        ev.yaw = b.yaw;
        ev.speed = b.speed;
        ev.mode = b.stagger > 0 ? 'flinch' : b.state === ESTATE.CHASE || b.state === ESTATE.PREY ? 'chase' : b.state === ESTATE.ALERT ? 'alert' : b.state === ESTATE.FEED ? 'feed' : b.speed > 0.2 ? 'walk' : 'idle';
        ev.headroom = this.grid.ceilAt(b.pos.x, b.pos.z) - this.grid.floorAt(b.pos.x, b.pos.z);
        this.entity.update(frameDt, ev);
      }
      this.entity.setVisible(b.active);
      // Paused (reading a page, the menu): they hold perfectly still.
      if (this.state !== STATE.MENU) {
        this.striders.render(this.state === STATE.PLAYING ? frameDt : 0, cam);
        this.hazmats.render(this.state === STATE.PLAYING ? frameDt : 0, cam, this.world.fog.fog.plainDensity);
      }
    } else {
      this.striders.renderJumpscare(frameDt);
    }
    const playing = this.state === STATE.PLAYING;
    this.world.update(frameDt, cam.position, this.player.yaw, playing ? this.halluc.breath : 0);
    this.audio.updateListener(cam);
    this.ambience.update(frameDt, this.player.position, playing);
    const tvPos = this._tvPos || (this._tvPos = { x: 0, y: 0, z: 0 });
    const tvDist = playing ? this.world.furniture.nearestTv(this.player.position.x, this.player.position.z, tvPos) : Infinity;
    this.ambience.setTv(tvDist, tvPos);
    this.post.update(frameDt, this.state === STATE.MENU || this.debug.god ? 1 : this.sanity.fraction);
    this.renderer.render(frameDt);
    if (!this.hud.root.classList.contains('hidden')) {
      const hs = this._hs || (this._hs = { time: 0, stamina: 1, battery: 1, flashlight: false, sprinting: false, pages: 0, prompt: /** @type {string|null} */ (null), breath: 1, holding: false });
      hs.breath = this.hiding.breath;
      hs.holding = this.hiding.holding;
      this.hud.setAmmo(this.gun.label);
      const hk = this.hiding.kind;
      this.hud.setOverlays(this.wounds.overlay, hk === 'in' ? 1 : hk === 'under' ? 0.62 : hk === 'dead' ? 0.55 : hk === 'behind' ? 0.4 : 0);
      this.hud.hide_.classList.toggle('locker', hk === 'in');
      hs.time = this.runTime;
      hs.stamina = this.stamina.fraction;
      hs.battery = this.flashlight.battery;
      hs.flashlight = this.flashlight.on;
      hs.sprinting = this.player.sprinting;
      hs.pages = this.notes.collected;
      hs.prompt = !playing ? null : this.notes.focus >= 0 ? this._readPrompt() : this._actionPrompt();
      this.hud.update(frameDt, hs);
    }
    this.debug.update(frameDt);
    if (playing) this.renderer.updateAutoQuality(this.loop.frameMs, frameDt);
  }

  /** You have the card: the reader's light, the tag on screen, and where to use it. @param {string} what */
  _gotKeycard(what, admin = false) {
    if (this.hasKeycard) return;
    this.hasKeycard = true;
    this._adminKey = admin;
    // (An admin card is a spare: the scientist's own stays where it is.)
    if (!admin) this.hazmats.keyState = 'taken';
    this.hud.setKey(true);
    this.synth.keycard();
    this.hud.showToast(`${what} · it opens the lobby doors at the north end of the building`, 5);
    this.bus.emit('director:log', 'you have the keycard');
  }

  /** A key's name, for hints. */
  /**
   * Are you hostile right now? Your gun pointed at someone in range (CONFIG.hostility.aimRange,
   * aimCone), or a shot fired in the last `afterShot` seconds. The hazmats react only if they can
   * see you (HazmatSquad._hostility).
   * @param {number} dt
   */
  _hostile(dt) {
    const X = CONFIG.hostility;
    this._shotT = Math.max(0, this._shotT - dt);
    let aiming = false;
    if (this.gun.has && !this.gun.stowed && !this.hiding.active) {
      const cam = this.renderer.camera;
      cam.getWorldDirection(_dir);
      aiming = !!this.hazmats.aimedAt(cam.position, _dir, X.aimRange, Math.cos((X.aimCone * Math.PI) / 180));
    }
    this.hostile = aiming || this._shotT > 0;
    return this.hostile;
  }

  /**
   * E on a gun or ammo lying on the floor. The same gun as yours: its rounds go in your spare. A
   * better one (shotgun > rifle > pistol, or yours is empty): you take it, loaded. A lesser one:
   * you keep yours and take its rounds. Ammo loads whatever gun you carry.
   * @param {any} f the focus ('groundGun' from a body, or 'pickup' lying about)
   */
  _pickUp(f) {
    const G = this.gun;
    let gun = '';
    let rounds = 0;
    if (f.kind === 'pickup' && f.s.kind === 'ammo') {
      if (!G.has) {
        this.hud.showToast('an ammo box · you have nothing to load it into', 2.5);
        return;
      }
      rounds = CONFIG.pickups.ammoRounds[G.kind] || 12;
      G.spare += rounds;
      this.pickups.take(f.s);
      this.synth.search();
      this.hud.showToast(`picked up ammo · +${rounds} ${G.kind} rounds`, 3);
      return;
    }
    if (f.kind === 'pickup') {
      gun = f.s.gun;
      rounds = f.s.rounds;
      this.pickups.take(f.s);
    } else {
      ({ gun, rounds } = this.hazmats.takeGroundGun(f));
    }
    const had = G.kind;
    // Picked up off the floor, it's the one in your hands (yours goes in the bag).
    const text = `picked up ${this._gunText(gun, rounds, this._takeGun(gun, rounds, true))}`;
    this.synth.search();
    this.hud.showToast(text, 3.5);
    if (!had) this._hint('gun', `[${this._key('fire')}] fire · [${this._key('reload')}] reload (and clear a jam) · [${this._key('holster')}] put it in your bag`);
  }

  /** Keys while the bag is open. */
  _bagKeys() {
    const I = this.input;
    if (I.consumePress('interact') || I.consumePress('inventory') || I.consumePress('pause')) {
      this._closeBag();
      return;
    }
    const b = this.bag;
    if (I.consumeCode('ArrowLeft') || I.consumeCode('KeyA')) b.move(-1, 0);
    if (I.consumeCode('ArrowRight') || I.consumeCode('KeyD')) b.move(1, 0);
    if (I.consumeCode('ArrowUp') || I.consumeCode('KeyW')) b.move(0, -1);
    if (I.consumeCode('ArrowDown') || I.consumeCode('KeyS')) b.move(0, 1);
    if (I.consumeCode('Enter') || I.consumeCode('NumpadEnter') || I.consumeCode('Space')) b.useSelected();
    for (let i = 1; i <= 8; i++) if (I.consumeCode(`Digit${i}`)) b.select(i - 1);
  }

  _key(action) {
    const code = this.input.bindings[action][0];
    return code === 'Mouse0' ? 'LMB' : code.startsWith('Key') ? code.slice(3) : codeName(code);
  }

  /** Tell the player something once per run, a moment after whatever else is on screen. */
  _hint(id, text) {
    const seen = this._hints || (this._hints = new Set());
    if (seen.has(id)) return;
    seen.add(id);
    setTimeout(() => { if (this.state === STATE.PLAYING) this.hud.showToast(text, 5); }, 3800);
  }

  /** What E (and Space) would do right now, or null. */
  _actionPrompt() {
    const k = (action) => {
      const code = this.input.bindings[action][0];
      return code.startsWith('Key') ? code.slice(3) : codeName(code);
    };
    if (this.hiding.active) return `[${k('interact')}] GET OUT   [${k('holdBreath')}] HOLD YOUR BREATH`;
    const f = this._focus;
    if (!f) return null;
    if (f.kind === 'groundGun') return `[${k('interact')}] PICK UP THE ${f.gun.toUpperCase()}`;
    if (f.kind === 'pickup') {
      if (f.s.kind === 'gun') return `[${k('interact')}] PICK UP THE ${f.s.gun.toUpperCase()}`;
      return this.gun.has ? `[${k('interact')}] TAKE THE AMMO` : 'AN AMMO BOX · NOTHING TO LOAD IT INTO';
    }
    if (f.kind === 'alarm') return f.on ? `[${k('interact')}] RESET THE ALARM` : `[${k('interact')}] PULL THE ALARM`;
    if (f.kind === 'machine') return this.machines.label(f.mc, k('interact'));
    if (f.kind === 'talk') return `[${k('interact')}] TALK TO ${f.name.toUpperCase()}`;
    if (f.kind === 'exit') return f.locked ? `[${k('interact')}] TRY THE DOORS` : `[${k('interact')}] USE THE KEYCARD · LEAVE`;
    if (f.kind === 'search') return `[${k('interact')}] SEARCH ${f.name.toUpperCase()}`;
    if (f.kind === 'dead') return `[${k('interact')}] LIE STILL AMONG THE DEAD`;
    const s = f.spot.kind;
    return `[${k('interact')}] ${s === 'in' ? 'GET IN THE LOCKER' : s === 'behind' ? 'HIDE BEHIND IT' : 'HIDE UNDER IT'}`;
  }

  /** "[E] READ" with whatever key interact is bound to (cached until the binding changes). */
  _readPrompt() {
    const code = this.input.bindings.interact[0];
    if (code !== this._promptCode) {
      this._promptCode = code;
      this._prompt = `[${code.startsWith('Key') ? code.slice(3) : code}] READ`;
    }
    return this._prompt;
  }
}

/** @param {string} code */
function codeName(code) {
  return code === 'Space' ? 'SPACE' : code.startsWith('Mouse') ? 'MOUSE' : code.startsWith('Digit') ? code.slice(5) : code;
}

/**
 * Where a ray first meets an upright cylinder (x, z, radius r, from y0 to y1), or Infinity.
 * @param {THREE.Vector3} o @param {THREE.Vector3} d unit direction
 */
function rayCapsule(o, d, cx, cz, r, y0, y1) {
  const fx = o.x - cx;
  const fz = o.z - cz;
  const a = d.x * d.x + d.z * d.z;
  if (a < 1e-8) return Infinity;
  const b = 2 * (fx * d.x + fz * d.z);
  const c = fx * fx + fz * fz - r * r;
  const disc = b * b - 4 * a * c;
  if (disc < 0) return Infinity;
  const sq = Math.sqrt(disc);
  let t = (-b - sq) / (2 * a);
  if (t < 0) t = (-b + sq) / (2 * a);
  if (t < 0) return Infinity;
  const y = o.y + d.y * t;
  return y >= y0 && y <= y1 ? t : Infinity;
}

function randomSeed() {
  return `${SEED_WORDS[Math.floor(Math.random() * SEED_WORDS.length)]}${Math.floor(Math.random() * 900 + 100)}`;
}
