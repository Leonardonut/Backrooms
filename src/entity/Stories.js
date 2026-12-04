/**
 * Who the people down here are, and what they leave behind: names, team callsigns, the log each
 * team keeps of what happened to it (kept as it happens, told back on the tape a dead one was
 * carrying), and the scientists' notes. Everything here is words; nothing here decides anything.
 */

const SURNAMES = [
  'Okafor', 'Reyes', 'Lindqvist', 'Moreau', 'Hale', 'Brandt', 'Novak', 'Tanaka', 'Ashby', 'Kowalski',
  'Duarte', 'Pryce', 'Mbeki', 'Varga', 'Holloway', 'Iwu', 'Castellan', 'Rourke', 'Sato', 'Petrov',
  'Aldana', 'Voss', 'Kerrigan', 'Nakamura', 'Ferreira', 'Whitlock', 'Oyelaran', 'Brennan', 'Haas', 'Lomax',
  'Quintero', 'Szabo', 'Marsh', 'Adebayo', 'Kimura', 'Delacroix', 'Rask', 'Ibarra', 'Chowdhury', 'Stroud',
];
const TEAMS = ['ALPHA', 'BRAVO', 'CHARLIE', 'DELTA', 'ECHO', 'FOXTROT', 'KILO', 'LIMA', 'OSCAR', 'SIERRA'];

/** @param {{ next: () => number }} rng */
function pick(rng, list) {
  return list[Math.floor(rng.next() * list.length) % list.length];
}

/** A surname for someone. @param {{ next: () => number }} rng */
export function surname(rng) {
  return pick(rng, SURNAMES);
}

/** A team's callsign: "BRAVO-4". @param {{ next: () => number }} rng */
export function callsign(rng) {
  return `${pick(rng, TEAMS)}-${1 + Math.floor(rng.next() * 9)}`;
}

/** Tape clock: 03:14:22, counting from a start time in seconds. */
function clock(t) {
  const s = Math.floor(10440 + t);
  const h = Math.floor(s / 3600) % 24;
  const m = Math.floor((s % 3600) / 60);
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

/**
 * Lines for what happens to a team, by kind (a random one each time; {a} and {b} are filled in).
 * @type {Record<string, string[]>}
 */
const LINES = {
  out: ['{a}, moving out. {b} of us.', 'This is {a}. Leaving the outpost now, heading into the halls.', '{a} on the move. The hum is steady. Nothing yet.'],
  halt: ['Checkpoint. The carpet is damp here. Taking readings.', 'Holding here. Counter is ticking, nothing to see.', 'Stopped for a minute. Same hallway again. I would swear we passed this one.', 'Short halt. The lights are buzzing louder in this section.', 'Marking the wall and moving on. {b} of us, all accounted for.'],
  contact: ['Contact! {b}, {a} metres!', 'We have eyes on {b}. Hold. Hold.', 'Something in the hall. {b}. Nobody move.'],
  fight: ['Engaging! Everyone on it!', 'Hit it! Keep hitting it!', 'Now! Together, now!'],
  flee: ['Fall back! Fall back!', 'Run! Leave it, run!', 'Get out of here, go, go!'],
  down: ['{a} is down! {a}\'s down!', 'We lost {a}. Oh god. We lost {a}.', '{a}— no. No, no, no.'],
  won: ['It\'s dead. I think it\'s dead.', 'It\'s gone. Everyone breathe.', 'Clear. That was too close.'],
  aid: ['{a}\'s hurt. Hold still, I\'ve got you.', 'Patching {a} up. Keep pressure on it.'],
  gun: ['Taking {a}\'s sidearm. Sorry, {a}.', 'I\'ve got {a}\'s rifle. It\'s still warm.'],
  answer: ['Copy that, we are on our way.', 'Heard you. Coming to you now.'],
  player: ['There\'s someone else down here. Not one of ours.', 'Civilian. Civilian in the halls. How did they get in?', 'Someone\'s watching us. No suit. No mask.'],
  escort: ['The civilian is with us. Taking them back to the outpost.', 'Stay close to us. Don\'t make a sound.'],
  detour: ['Way back\'s blocked. Going round.', 'Dead end. We\'ll find another way to the outpost.'],
  mimic: ['That was {a} on channel two. {a} has been dead for an hour.', 'Did you hear that? That was {a}\'s voice. Don\'t answer it.'],
  drag: ['Bringing {a} home. We don\'t leave anyone down here.', 'I\'ve got {a}. Cover me while I pull him back.'],
  lost: ['We lost the civilian. Can\'t wait for them.', 'The civilian\'s gone. Keep moving.'],
  safe: ['Civilian\'s at the outpost. Safe. For now.'],
  mad: ['It hears everything. Everything. It\'s in the walls, it\'s listening to me say this.', 'I can hear them talking. The others. They\'re still on the radio.', 'Stop. Stop. Stop. Stop. Stop.'],
};

/**
 * The line for a kind of event, filled in.
 * @param {{ next: () => number }} rng @param {string} kind @param {string} [a] @param {string} [b]
 */
export function line(rng, kind, a = '', b = '') {
  return pick(rng, LINES[kind] || ['...']).replaceAll('{a}', a).replaceAll('{b}', b);
}

/** How it ended, on the tape. @type {Record<string, string[]>} */
const LAST = {
  strider: ['It\'s right— it\'s right on top of—  [the recording ends in a scream]', 'Don\'t move. Don\'t breathe. It can\'t see, it can\'t—  [clicking]  [static]', 'I can hear it clicking. It\'s so close. I can hear it—  [the tape runs on in silence]'],
  tall: ['It\'s just standing there. Watching us. Why is it just—  [static]', 'The lights are going out one by one. It\'s coming down the hall.  [static]'],
  player: ['Wait, what are you doing? Put it d—  [a gunshot]', 'Why would you— we were trying to help y—  [a gunshot]'],
  mad: ['Shh. Shh. Do you hear it? Everybody hears it now.  [laughing]  [static]'],
};

/**
 * A dead one's tape: their team's log, then their last words.
 * @param {{ next: () => number }} rng @param {{ t: number, text: string }[]} log
 * @param {string} name @param {string} team @param {string} by what killed them
 * @returns {{ title: string, text: string, lines: number }}
 */
export function tape(rng, log, name, team, by) {
  const out = log.slice(-9).map((e) => `[${clock(e.t)}]  ${e.text}`);
  const last = LAST[by] || LAST.strider;
  out.push(`[${clock(log.length ? log[log.length - 1].t + 20 : 60)}]  ${name}: ${pick(rng, last)}`);
  return { title: `TAPE · ${team} · ${name.toUpperCase()}`, text: out.join('\n'), lines: out.length };
}

const NOTES = [
  'Specimen S-series ("Striders") do not possess eyes. Response is entirely acoustic. Subjects who stop moving and stop breathing are not detected at distances beyond ~2 m. Recommend all field teams be drilled in stillness.',
  'The S-series vocalisations are not communication. Playback analysis shows they are recordings: fragments of voices, radio squelch, footsteps. Of the 14 voices identified, 9 belong to personnel listed as missing.',
  'Tar residue left by the S-series is warm for up to six hours. It collects where they rest. Three separate teams have now reported the same room: helmets, bone, the smell. Do not approach.',
  'The tall entity does not register on the counter. It does not register on film. It registers on the lights: every fixture within six metres fails in sequence as it moves. Watch the lights.',
  'Level 0 does not repeat. We keep saying it repeats because we cannot bear the alternative: that it goes on, differently, forever, and we have mapped less than one percent of one percent of it.',
  'The hum is 60 Hz with a harmonic at 118. Not 120. Something is very slightly wrong with the electricity down here, and nobody has been able to tell me where it comes from.',
  'Lockdown drill today. The shutters took nine seconds to close. Nine seconds is long enough for something to get in with us. I have asked for faster motors. I have asked four times.',
  'The crew have started marking the walls. Arrows toward the outpost, crosses where they lost people. It helps. I have also found marks I cannot account for, in handwriting nobody claims.',
];

/**
 * A scientist's notes: one page of what they were working on.
 * @param {{ next: () => number }} rng @param {string} name
 * @returns {{ title: string, text: string }}
 */
export function notes(rng, name) {
  return { title: `NOTES · DR. ${name.toUpperCase()}`, text: `${pick(rng, NOTES)}\n\n— ${name}` };
}

/** What people say to the player, by occasion (the game shows them as subtitles). */
export const SAY = {
  wave: ['"Hey! You! Over here!"', '"You there! Are you hurt? Come here!"', '"Civilian! This way, quickly!"'],
  close: ['"Stay close to us. Don\'t make a sound."', '"You shouldn\'t be down here on your own."', '"Keep your light down and stay behind me."'],
  escort: ['"Stay with us. We\'ll get you to the outpost."', '"Follow us. Walk where we walk."'],
  keepUp: ['"Keep up! Stay close!"', '"Don\'t fall behind. Not here."', '"Come on, we can\'t stop here."'],
  safe: ['"You\'re safe here. For now."', '"This is the outpost. Nothing gets in here. Usually."'],
  lost: ['"We can\'t wait for you!"'],
  run: ['"RUN! GET OUT OF HERE!"', '"Behind you! MOVE!"', '"Don\'t just stand there, RUN!"'],
  blame: ['"You led it straight to us!"', '"You brought that thing here!"'],
  back: ['"Stay back! Don\'t come any closer!"', '"We see you. Keep your distance."', '"Not one more step."'],
  warn: ['"Back off! The next one won\'t miss!"', '"That was a warning!"'],
  busy: ['"Not now! Get down!"', '"Later! Stay back!"', '"Not the time!"', '"Shh! Do you want it to hear us?"'],
  hostile: ['"Get away from me!"', '"Stay back! I mean it!"'],
  drop: ['"Lower the weapon. Now."', '"Point that somewhere else."', '"Put it down. Don\'t make me do this."', '"Easy. Easy. Nobody needs to get hurt."'],
  scared: ['"Don\'t shoot! Please!"', '"I\'m not armed! I\'m not armed!"', '"Please. Please put it down."', '"I didn\'t do anything!"'],
  hurt: ['"It hurts. I will manage. We do not stop for this."', '"Just a scratch. That is what I keep telling myself."', '"Do not look at it. It looks worse than it is."'],
  team: [
    '"Keep your light low and your feet quiet. They hunt by sound."',
    '"If one of them starts clicking, stop dead. Do not breathe. That is the whole trick."',
    '"There is a place north of here. Async built it. We call it the outpost. It has doors that close."',
    '"I stopped counting the halls. They stop being different after a while."',
    '"We lost two on the last run. I would rather not talk about it."',
    '"The lights die near them. If you see one go out, do not go toward it."',
    '"Hide if you can. Under a desk, in a locker. They cannot see you, but they can hear you."',
  ],
  crew: [
    '"Outpost seven. Nothing gets in while I am on watch. Usually."',
    '"If it goes bad, the alarm is by the main door. Pull it and the shutters come down. Nothing gets in or out."',
    '"There are lockers along the north wall. Get in one and it cannot find you. Not even by feel."',
    '"The scientists have a way out. The lobby doors. One of them has the card. They will not give it to just anyone."',
    '"I have had the gate for three weeks. I have not slept properly since the second."',
    '"You should not be down here alone. Then again, nobody should."',
  ],
  staff: [
    '"Level zero does not repeat. We keep saying it does because the alternative is worse."',
    '"The creatures do not have eyes. Everything they do, they do by listening. Remember that."',
    '"I am supposed to be cataloguing samples. I have been staring at the same one for an hour."',
    '"If you find one of their nests, do not go in. There are helmets. There are always helmets."',
    '"The lobby doors lead outside. Real outside. It is the only place I want to be."',
    '"The hum. Do you hear it? It is at sixty hertz, with something wrong under it."',
  ],
  mad: ['"It hears you. It hears you breathing."', '"They\'re still on the radio. Listen. LISTEN."', '"Don\'t go that way. That\'s where it sleeps."', '"Shh. Shh. Shh. Shh."', '"We\'re all still here. All of us. In the walls."', '"Did you see it? Did you see its face? It doesn\'t HAVE one."'],
};

/** What a mad one scrawls on the walls. */
export const MAD_WORDS = ['IT HEARS', 'NO EXIT', 'DONT BREATHE', 'THEY ARE IN THE WALLS', 'STOP LISTENING', 'NOT REAL', 'WE ARE STILL HERE'];
