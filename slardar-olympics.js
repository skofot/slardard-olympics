/*
 * Slardar Olympics — a Dota-flavoured dive-and-flip arcade game in one file.
 *
 * Usage:
 *   <div id="game"></div>
 *   <script src="slardar-olympics.js"></script>
 *   <script>SlardarOlympics.mount(document.getElementById('game'));</script>
 *
 * Options (all optional):
 *   SlardarOlympics.mount(el, {
 *     spriteUrl: 'slardar.png', // image facing RIGHT, drawn rotated instead of the built-in hero art
 *     hero: 'slardar',          // starting hero: slardar | techies | tidehunter | pudge | naga | ranger
 *     roundSeconds: 120,        // round length (the last jump still counts until you touch water)
 *     muted: false,             // start muted (M toggles in game)
 *     tweaks: { ranger: { flex: 2 } }, // per-hero look & feel overrides (make them with hero-lab.html)
 *     autopilot: false          // the game swims by itself and keeps running unfocused (for previews)
 *   });
 * mount() returns { destroy(), tune(heroId, values), getTune(heroId), getTweaks(), play(heroId, mode),
 *   setAutopilot(on), kick('flop' | 'twist' | 'whip'), tuneSpec, heroes }.
 *
 * Controls (click the game first): Up or W = swim, Left/Right or A/D = turn (underwater and in the air),
 * S or Down = roll (air: corkscrew; underwater: keeps your combo alive) and grab: swim up to the surface holding it
 * to tailslide, or hold it in front of a star trail to starslide. While sliding, let go of Down and press Up to launch.
 * Land nose-first after a real jump for a Nice Entry (raises your top speed; within 8 degrees it is a Perfect Entry
 * worth more); a flop loses all boosts.
 * Keep a turn key held from the moment you leave the water until a Nice Entry for a Maelstrom.
 * Shift or Space = hero ability, P = pause, C = pause and swap hero (1-6, Left/Right or click a card; gold, speed and
 * cooldown carry over), M = mute, N = music on/off, R = restart the round (ends the run in Endless),
 * Esc = release keyboard.
 * Touch screens get on-screen buttons after the first tap. Gamepads (standard mapping): stick / d-pad turn,
 * A = swim, B / X = roll, Y / RB = ability, Start = pause, Back = hero swap. Each round has three random challenges
 * for bonus gold. Modes: Freestyle (beat the clock), High Jump (three jumps, highest counts), Endless (no clock).
 * Abilities: Slardar - Guardian Sprint (underwater burst) · Techies - Blast Off (rocket out of the water, or a
 * second jump in the air) · Tidehunter - Anchor Drop (air: plunge straight down, stun and tow nearby creeps) ·
 * Pudge - Meat Hook (drags back runes, creeps or the courier) · Naga Siren - Siren Song (slow motion for 3.5s) ·
 * Ranger - Gust Dash (air: dash along your nose with gravity off for a moment).
 * Title screen: Left/Right, 1-6 or a click on a hero card picks the hero; Up/Down picks the mode.
 */
(function () {
  'use strict';

  var TAU = Math.PI * 2;
  var LW = 1280, LH = 720;          // logical screen size
  var SEABED = 1610;                // world units below surface (surface is y=0, +y is down)
  // Physics follow classic dolphin-jumping rules, tuned in "pixels per frame at 31 fps" and converted
  // to our world units (~1.9 units per pixel) per second.
  var PXF = 1.9 * 31, PXF2 = 1.9 * 31 * 31;
  var GRAV = 0.45 * PXF2;           // ~822 units/s^2
  var FRICTION = 0.2 * PXF2;        // water drag on speed
  var POWER = 1.4 * PXF2;           // swim thrust
  var VMAX = 13 * PXF;              // base swim speed cap (~766); Nice Entries raise it (game.boost)
  var PERFECT_ANG = 8 * Math.PI / 180;  // a clean rip entry: almost no splash, extra boost
  var NICE_AIR = 40 / 31;           // seconds of air needed before an entry can be Nice
  var NICE_ANG = 28 * Math.PI / 180;// nose must be within this of your direction of travel
  var SURF_FRICTION = 0.2 * PXF2, STAR_FRICTION = 0.075 * PXF2;
  var COMBO_GAP = 1;                // seconds underwater (not rolling) before the combo is banked
  var HERO_SCALE = 0.78;            // hero length ~ the original dolphin's share of the screen
  // How each hero looks and moves: every value here can be overridden per hero with the `tweaks` mount option
  // (or live with instance.tune(); hero-lab.html is a slider page for it). Looks and feel only: physics,
  // hit boxes and scoring are unchanged.
  var TUNE_SPEC = [
    { group: 'Shape', key: 'size', label: 'Size', min: 0.5, max: 1.8, step: 0.01, def: 1 },
    { group: 'Shape', key: 'stretchX', label: 'Length', min: 0.6, max: 1.6, step: 0.01, def: 1 },
    { group: 'Shape', key: 'stretchY', label: 'Thickness', min: 0.6, max: 1.6, step: 0.01, def: 1 },
    { group: 'Spine', key: 'spineX', label: 'Bend starts at (x)', min: -40, max: 80, step: 1, def: 30 },
    { group: 'Spine', key: 'spineL', label: 'Bendy length', min: 60, max: 300, step: 1, def: 190 },
    { group: 'Spine', key: 'flex', label: 'Flexibility', min: 0, max: 3, step: 0.01, def: 1 },
    { group: 'Spine', key: 'turnLag', label: 'Lag behind turns', min: 0, max: 3, step: 0.01, def: 1 },
    { group: 'Spine', key: 'stiffness', label: 'Springiness (stiff)', min: 0.2, max: 3, step: 0.01, def: 1 },
    { group: 'Spine', key: 'damping', label: 'Settling (damping)', min: 0.1, max: 3, step: 0.01, def: 1 },
    { group: 'Spine', key: 'impact', label: 'Impact whip', min: 0, max: 3, step: 0.01, def: 1 },
    { group: 'Motion', key: 'swimWave', label: 'Swim wave', min: 0, max: 4, step: 0.01, def: 1 },
    { group: 'Motion', key: 'squash', label: 'Squash & stretch', min: 0, max: 3, step: 0.01, def: 1 },
    { group: 'Motion', key: 'wobble', label: 'Wobble', min: 0, max: 3, step: 0.01, def: 1 },
    { group: 'Cloth & hair', key: 'capeStiff', label: 'Cape stiffness', min: 5, max: 200, step: 1, def: 55 },
    { group: 'Cloth & hair', key: 'capeDamp', label: 'Cape damping', min: 0.5, max: 20, step: 0.1, def: 5.5 },
    { group: 'Cloth & hair', key: 'capeLag', label: 'Cape lag', min: 0, max: 1.5, step: 0.01, def: 0.8 },
    { group: 'Cloth & hair', key: 'hairStiff', label: 'Hair stiffness', min: 5, max: 250, step: 1, def: 80 },
    { group: 'Cloth & hair', key: 'hairDamp', label: 'Hair damping', min: 0.5, max: 20, step: 0.1, def: 7 },
    { group: 'Cloth & hair', key: 'hairLag', label: 'Hair lag', min: 0, max: 1.5, step: 0.01, def: 0.65 },
    { group: 'Cloth & hair', key: 'flutter', label: 'Flutter', min: 0, max: 3, step: 0.01, def: 1 }
  ];
  var VIEW_H = 900;                 // camera view height: locked on the hero, no zoom
  var TRAIL_W = 42;                 // star trail catch radius
  var TRAIL_WRAP = 19000;           // the sky repeats sideways every this many units
  // Star trails: a fixed set, one or two beside each planet, from just under the moon up past the void.
  // [height above the sea, x offset, shape as quadratic curves (cx, cy, x, y) relative to the start]
  var TRAILS = [
    [7220, -600, [[450, 260, 950, 0], [1450, -300, 1900, 20]]],
    [11020, 8800, [[300, 120, 600, -30], [900, -200, 1000, -450], [1100, -700, 900, -900], [650, -1050, 380, -900], [120, -760, 200, -470],
      [300, -200, 700, -120], [1200, -40, 1600, 40], [2100, 150, 2300, 420], [2450, 750, 2150, 900], [1800, 1050, 1500, 780],
      [1350, 500, 1700, 330], [2100, 200, 2550, 260], [2800, 300, 3000, 180]]],
    [14345, -10000, [[500, 450, 1300, 300], [2100, 150, 2700, 420], [3250, 650, 3700, 250]]],
    [15675, 350, [[300, -150, 600, 0], [900, 180, 1150, 0], [1400, -200, 1250, -550], [1100, -850, 800, -800], [500, -750, 550, -450],
      [600, -150, 950, -120], [1400, -90, 1650, -20], [1900, 60, 2200, -40], [2450, -180, 2000, -450], [1700, -600, 1800, -800], [1950, -1000, 2300, -700]]],
    [20330, 6050, [[850, 50, 1050, -450], [1400, -1100, 650, -1200], [100, -1300, 250, -1650], [400, -1950, 800, -1850]]],
    [27170, 7950, [[50, -500, 700, -430], [1300, -360, 1750, -560], [2250, -780, 2450, -450]]],
    [29070, -2500, [[150, 600, 800, 420], [2000, -50, 2700, 300], [3000, 500, 3000, 750], [2950, 1050, 2600, 1180], [2000, 1350, 1800, 900]]],
    [37525, -600, [[200, -200, 500, -180], [800, -180, 950, -20], [1050, 200, 900, 360], [750, 520, 550, 520], [280, 480, 260, 250],
      [300, 30, 550, 30], [920, 20, 1350, 350], [1650, 560, 2000, 450], [2400, 350, 2550, 20], [2700, -500, 2050, -760],
      [1550, -800, 1480, -400], [1430, -120, 1900, -90], [2200, -60, 2420, -280]]],
    [56430, -4400, [[600, -100, 800, -300], [1000, -500, 600, -600], [200, -700, 0, -900], [-200, -1100, 200, -1200], [600, -1300, 800, -1500]]],
    [57000, -10000, [[500, 0, 600, -400], [650, -800, 100, -850], [-450, -850, -450, -450], [-450, -100, 0, -100], [400, -100, 400, -450], [400, -750, 0, -800]]],
    [89300, 7000, [[550, 250, 1200, 30], [1800, -250, 1600, -750], [1400, -1150, 800, -1000], [300, -850, 550, -450], [800, -50, 2100, -200],
      [2700, -280, 3000, -600], [3250, -900, 3700, -700]]]
  ];
  // sky colours by altitude (world units, 10 units = 1 m): [alt, zenith, horizon]
  var SKY = [[0, '#14c3e4', '#f2fcff'], [1200, '#0ac2e3', '#4fd5ec'], [3800, '#0898c2', '#0ab9dc'],
    [4480, '#04202f', '#063a50'], [5200, '#000000', '#020306']];
  // height tricks: pass these in a single jump to add them to your combo
  var SIGHTS = [
    { A: 2869, name: 'Fireworks!', pts: 1000, fw: true },
    { A: 6194, name: 'To the Moon!', pts: 2500, obj: 'moon', P: [6650, -299, 297, 85, 0, 0, 570] },
    { A: 10944, name: 'Radiant & Dire!', pts: 5000, obj: 'twins', P: [11400, 289, 264, 145, 90, 30, 568] },
    { A: 14744, name: 'Nebulous!', pts: 10000, obj: 'nebula', P: [15200, -17, 630, 400, 0, 0, 1334] },
    { A: 20444, name: 'Ringed Giant!', pts: 20000, obj: 'ringed', P: [20900, 276, 330, 210, 0, 0, 944] },
    { A: 26144, name: 'Red Wanderer!', pts: 50000, obj: 'red', P: [26600, 57, 300, 75, 0, 0, 665] },
    { A: 37544, name: 'Ice Giant!', pts: 250000, obj: 'ice', P: [38000, 238, 200, 150, 0, 0, 399] },
    { A: 56544, name: 'Distant Galaxy!', pts: 500000, obj: 'galaxy', P: [57000, -370, 237, 245, 0, 0, 475] },
    { A: 85044, name: 'Edge of the Void!', pts: 750000, obj: 'void', P: [85500, -95, 190, 220, 0, 0, 380] },
    { A: 189544, name: 'Last Stop: Secret Shop!', pts: 1000000, obj: 'shop', P: [190000, -44, 594, 300, 0, 0, 910] }
  ];
  var TRICKS = {
    front: { n: 'Front Flip', v: 500 }, back: { n: 'Back Flip', v: 500 },
    frontUn: { n: 'Front Unwind', v: 750 }, backUn: { n: 'Back Unwind', v: 750 },
    nice: { n: 'Nice Entry', v: 50 }, perfect: { n: 'Perfect Entry', v: 400 }, tail: { n: 'Tailslide', v: 150 }, star: { n: 'Starslide', v: 1500 },
    cork: { n: 'Corkscrew', v: 150 }, reversal: { n: 'Reversal', v: 300 }, wrap: { n: 'Wraparound', v: 600 },
    ring: { n: 'Ley Ring', v: 250 }, courier: { n: 'Courier Snipe', v: 400 }, carnival: { n: 'Maelstrom', v: 1500 }, pull: { n: 'Creep Pull', v: 150 }, wave: { n: 'CREEP WAVE!', v: 15000 },
    hook: { n: 'Meat Hook', v: 300 }, anchor: { n: 'Anchor Drop', v: 600 }, blast: { n: 'Blast Off', v: 200 }, gust: { n: 'Gust Dash', v: 200 }
  };
  var SPRINT_CD = 8, SPRINT_DUR = 1.3;
  var BUFF_DUR = 10;
  var HS_KEY = 'slardarOlympics.highScore', HERO_KEY = 'slardarOlympics.hero';
  var FONT = '"Trebuchet MS", Verdana, Arial, sans-serif';

  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function rand(a, b) { return a + Math.random() * (b - a); }
  function wrapAng(a) { a = (a + Math.PI) % TAU; if (a < 0) a += TAU; return a - Math.PI; }
  function angDiff(a, b) { return wrapAng(a - b); }
  function hash(n) { var x = Math.sin(n * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); }
  function hex(h) { return [parseInt(h.substr(1, 2), 16), parseInt(h.substr(3, 2), 16), parseInt(h.substr(5, 2), 16)]; }
  function mix(a, b, t) {
    var A = hex(a), B = hex(b);
    return 'rgb(' + Math.round(A[0] + (B[0] - A[0]) * t) + ',' + Math.round(A[1] + (B[1] - A[1]) * t) + ',' + Math.round(A[2] + (B[2] - A[2]) * t) + ')';
  }
  function rr(c, x, y, w, h, r) {
    c.beginPath();
    c.moveTo(x + r, y); c.lineTo(x + w - r, y); c.quadraticCurveTo(x + w, y, x + w, y + r);
    c.lineTo(x + w, y + h - r); c.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    c.lineTo(x + r, y + h); c.quadraticCurveTo(x, y + h, x, y + h - r);
    c.lineTo(x, y + r); c.quadraticCurveTo(x, y, x + r, y); c.closePath();
  }
  function loadHigh() { try { return parseInt(window.localStorage.getItem(HS_KEY), 10) || 0; } catch (e) { return 0; } }
  function loadHeroBest(id) { try { return parseInt(window.localStorage.getItem(HS_KEY + '.' + id), 10) || 0; } catch (e) { return 0; } }
  function saveHeroBest(id, v) { try { window.localStorage.setItem(HS_KEY + '.' + id, String(v)); } catch (e) { /* ignore */ } }
  function saveHigh(v) { try { window.localStorage.setItem(HS_KEY, String(v)); } catch (e) { /* ignore */ } }

  var MULT = ['', '', 'Double ', 'Triple ', 'Quadruple ', 'Quintuple ', 'Sextuple ', 'Septuple ', 'Octuple '];
  function flipWord(n, front) { return (n < MULT.length ? MULT[n] : n + 'x ') + (front ? 'Front Flip' : 'Backflip'); }
  function trickName(back, front) {
    var parts = [];
    if (back) parts.push(flipWord(back, false));
    if (front) parts.push(flipWord(front, true));
    return parts.join(' + ');
  }
  var STREAK = { 3: 'KILLING SPREE', 4: 'DOMINATING', 5: 'MEGA KILL', 6: 'UNSTOPPABLE', 7: 'WICKED SICK', 8: 'MONSTER KILL', 9: 'GODLIKE' };
  var RUNES = {
    dd: { name: 'Double Damage', color: '#4aa3ff', dark: '#103a73' },
    haste: { name: 'Haste', color: '#ff5140', dark: '#6e1410' },
    bounty: { name: 'Bounty', color: '#ffc93c', dark: '#6b4a06' }
  };

  function mount(container, options) {
    if (!container) throw new Error('SlardarOlympics.mount: container element required');
    options = options || {};
    var ROUND = options.roundSeconds > 0 ? options.roundSeconds : 120;
    // per-hero look & feel: spec defaults, then the hero's own (HEROES[].tune), then options.tweaks / instance.tune()
    var userTweaks = {};
    (function () { var tw = options.tweaks || {}; for (var id in tw) if (tw[id]) userTweaks[id] = Object.assign({}, tw[id]); })();
    var tuneCache = {};
    function tuneFor(id) {
      if (tuneCache[id]) return tuneCache[id];
      var o = {}, hd = null;
      for (var i = 0; i < TUNE_SPEC.length; i++) o[TUNE_SPEC[i].key] = TUNE_SPEC[i].def;
      for (var j = 0; j < HEROES.length; j++) if (HEROES[j].id === id) {
        hd = HEROES[j].tune;
        (HEROES[j].parts || []).forEach(function (pt) { o['p_' + pt[0]] = 1; o['pl_' + pt[0]] = 1; o['pt_' + pt[0]] = 1; });
      }
      if (hd) Object.assign(o, hd);
      var u = userTweaks[id];
      if (u) for (var k in u) if (o.hasOwnProperty(k) && typeof u[k] === 'number' && isFinite(u[k])) o[k] = u[k];
      return (tuneCache[id] = o);
    }
    function TU() { return tuneFor(HEROES[heroIdx].id); }
    // body part sizes: each hero's drawing wraps a part in P(), which scales it around the point where it attaches
    function partScale(id, part) { var v = tuneFor(id)['p_' + part]; return v == null ? 1 : v; }
    function P(c, id, part, px, py, fn) {
      var tu = tuneFor(id), k = partScale(id, part), kx = k * (tu['pl_' + part] || 1), ky = k * (tu['pt_' + part] || 1);
      if (kx === 1 && ky === 1) { fn(); return; }
      c.save(); c.translate(px, py); c.scale(kx, ky); c.translate(-px, -py); fn(); c.restore();
    }
    var autopilot = !!options.autopilot;   // the game swims for you (hero-lab preview); keeps running unfocused

    // ---------- DOM ----------
    var canvas = document.createElement('canvas');
    canvas.tabIndex = 0;
    canvas.setAttribute('role', 'application');
    canvas.setAttribute('aria-label', 'Slardar Olympics game. Click to play, arrow keys to swim and flip.');
    canvas.style.cssText = 'display:block;width:100%;height:auto;outline:none;border:0;padding:0;margin:0;' +
      'background:#0b2340;cursor:pointer;touch-action:manipulation;user-select:none;-webkit-user-select:none;-webkit-tap-highlight-color:transparent;';
    container.appendChild(canvas);
    var ctx = canvas.getContext('2d');

    var cssW = 0, cssH = 0, dprSeen = 0;
    function resize() {
      var w = container.clientWidth || 640;
      var dpr = Math.min(window.devicePixelRatio || 1, 3);
      var h = Math.round(w * 9 / 16);
      if (w === cssW && h === cssH && dpr === dprSeen) return;
      cssW = w; cssH = h; dprSeen = dpr;
      canvas.style.height = h + 'px';
      canvas.width = Math.max(1, Math.round(w * dpr));
      canvas.height = Math.max(1, Math.round(h * dpr));
      render();
    }

    // ---------- sprite ----------
    var sprite = null;
    if (options.spriteUrl) {
      var img = new Image();
      img.onload = function () { sprite = img; };
      img.src = options.spriteUrl;
    }

    // ---------- audio ----------
    var actx = null, master = null, sfxBus = null, musicBus = null, muffle = null, noiseBuf = null, muted = !!options.muted;
    var musicOn = true; try { musicOn = window.localStorage.getItem(HS_KEY + '.music') !== 'off'; } catch (e) { /* ignore */ }
    function audio() {
      if (!actx) {
        try {
          var AC = window.AudioContext || window.webkitAudioContext;
          if (!AC) return null;
          actx = new AC();
          master = actx.createGain();
          master.gain.value = muted ? 0 : 0.3;
          master.connect(actx.destination);
          // everything goes through one lowpass, so the whole mix gets muffled underwater
          muffle = actx.createBiquadFilter(); muffle.type = 'lowpass'; muffle.frequency.value = 18000; muffle.Q.value = 0.7;
          muffle.connect(master);
          sfxBus = actx.createGain(); sfxBus.gain.value = 1; sfxBus.connect(muffle);
          musicBus = actx.createGain(); musicBus.gain.value = musicOn ? 0.5 : 0; musicBus.connect(muffle);
          noiseBuf = actx.createBuffer(1, actx.sampleRate, actx.sampleRate);
          var d = noiseBuf.getChannelData(0);
          for (var i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
        } catch (e) { actx = null; return null; }
      }
      if (actx.state === 'suspended') { try { actx.resume(); } catch (e) { /* ignore */ } }
      return actx;
    }
    function tone(f, dur, type, vol, f2, delay) {
      if (!actx || muted) return;
      var t0 = actx.currentTime + (delay || 0);
      var o = actx.createOscillator(), g = actx.createGain();
      o.type = type || 'sine';
      o.frequency.setValueAtTime(f, t0);
      if (f2) o.frequency.exponentialRampToValueAtTime(f2, t0 + dur);
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.exponentialRampToValueAtTime(vol || 0.3, t0 + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
      o.connect(g); g.connect(sfxBus);
      o.start(t0); o.stop(t0 + dur + 0.05);
    }
    function noise(dur, vol, freq, ftype, delay) {
      if (!actx || muted) return;
      var t0 = actx.currentTime + (delay || 0);
      var s = actx.createBufferSource(); s.buffer = noiseBuf;
      var f = actx.createBiquadFilter(); f.type = ftype || 'lowpass'; f.frequency.value = freq || 1000;
      var g = actx.createGain();
      g.gain.setValueAtTime(vol || 0.3, t0);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
      s.connect(f); f.connect(g); g.connect(sfxBus);
      s.start(t0, Math.random() * 0.5); s.stop(t0 + dur + 0.05);
    }
    // ---------- music: an original, procedurally sequenced island groove ----------
    // 4-bar progressions at 104 bpm in sixteenth steps: bass, marimba arpeggio, a light hat, and a melody that
    // comes and goes. Up in space the drums and bass drop out and it turns into a slow, airy pad.
    var MUS_BPM = 104, MUS_STEP = 60 / MUS_BPM / 4;
    var CHORDS = [[48, 52, 55], [45, 48, 52], [41, 45, 48], [43, 47, 50],     // C  Am F  G
                  [41, 45, 48], [43, 47, 50], [40, 43, 47], [45, 48, 52]];    // F  G  Em Am
    // melody in scale steps above C5 (null = rest), one entry per eighth note, 8 bars
    var SCALE = [0, 2, 4, 7, 9, 12, 14, 16];
    var MELODY = [0, null, 2, 3, null, 2, 1, null, 4, null, 3, 2, 3, null, null, null,
                  3, null, 4, 5, null, 4, 3, null, 2, null, 1, 2, 0, null, null, null,
                  5, null, 4, 3, null, 4, 5, null, 6, null, 5, 4, 3, null, 2, null,
                  2, null, 3, 4, null, 3, 2, 1, 0, null, null, 1, 0, null, null, null];
    var musT = 0, musStep = 0, musSpace = 0, musMel = 1;
    function midi(n) { return 440 * Math.pow(2, (n - 69) / 12); }
    function mnote(n, at, dur, type, vol, dest) {
      var o = actx.createOscillator(), g = actx.createGain();
      o.type = type; o.frequency.setValueAtTime(midi(n), at);
      g.gain.setValueAtTime(0.0001, at); g.gain.exponentialRampToValueAtTime(vol, at + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
      o.connect(g); g.connect(dest || musicBus); o.start(at); o.stop(at + dur + 0.05);
    }
    function mhat(at, vol) {
      var s = actx.createBufferSource(); s.buffer = noiseBuf;
      var f = actx.createBiquadFilter(); f.type = 'highpass'; f.frequency.value = 7000;
      var g = actx.createGain(); g.gain.setValueAtTime(vol, at); g.gain.exponentialRampToValueAtTime(0.0001, at + 0.05);
      s.connect(f); f.connect(g); g.connect(musicBus); s.start(at, Math.random() * 0.5); s.stop(at + 0.08);
    }
    function musicTick() {
      if (!actx || muted || !musicOn || actx.state !== 'running') return;
      var playing = running && (state !== 'play' || (focused && !paused));
      var now = actx.currentTime;
      if (!playing) { musT = 0; return; }
      if (musT < now) musT = now + 0.06;                          // (re)start cleanly after a pause
      var spaceT = clamp((-p.y - 4000) / 3000, 0, 1);
      musSpace += (spaceT - musSpace) * 0.05;
      while (musT < now + 0.18) {
        var st = musStep % 16, bar = Math.floor(musStep / 16), ch = CHORDS[bar % 8], at = musT;
        var drums = 1 - musSpace;
        if (drums > 0.05) {
          // bass: root on 1 and 3, a fifth pickup before the bar line
          if (st === 0 || st === 8) mnote(ch[0] - 12, at, 0.42, 'triangle', 0.32 * drums);
          if (st === 14) mnote(ch[2] - 12, at, 0.18, 'triangle', 0.2 * drums);
          if (st % 4 === 2) mhat(at, 0.05 * drums);
          if (st === 4 || st === 12) mhat(at, 0.035 * drums);
        }
        // marimba arpeggio: up and down the chord, softer on off-beats
        var arp = [0, 1, 2, 1, 2, 3, 2, 1][st % 8], an = arp === 3 ? ch[0] + 12 : ch[arp];
        if (st % 2 === 0) mnote(an + 12, at, musSpace > 0.5 ? 0.9 : 0.25, 'sine', (st % 4 === 0 ? 0.11 : 0.07) * (1 - musSpace * 0.4));
        // pad in space: long soft chord at the start of each bar
        if (musSpace > 0.1 && st === 0) for (var pi = 0; pi < 3; pi++) mnote(ch[pi] + 12, at, MUS_STEP * 16, 'triangle', 0.035 * musSpace);
        // melody: plays on alternate 8-bar passes, on eighth notes
        if (musMel && st % 2 === 0 && musSpace < 0.6) {
          var mi = ((bar % 8) * 8 + st / 2), mv = MELODY[mi];
          if (mv != null) mnote(72 + SCALE[mv], at, MUS_STEP * 3.2, 'square', 0.028);
        }
        musStep++; musT += MUS_STEP;
        if (musStep % 128 === 0) musMel = 1 - musMel;
      }
    }
    var sfx = {
      flip: function (n) { tone(520 * Math.pow(1.19, Math.min(n, 10)), 0.12, 'triangle', 0.22); },
      perfect: function () { [1047, 1319, 1568, 2093].forEach(function (f, i) { tone(f, 0.22, 'triangle', 0.14, 0, i * 0.04); }); noise(0.25, 0.12, 5000, 'highpass'); },
      tick: function (i) { tone(1500 + (i % 6) * 90, 0.05, 'square', 0.035); },
      coin: function () { tone(988, 0.08, 'square', 0.08); tone(1319, 0.25, 'square', 0.08, 0, 0.07); },
      splash: function (big) { noise(big ? 0.7 : 0.35, big ? 0.5 : 0.25, big ? 700 : 1500); },
      flop: function () { noise(0.6, 0.6, 450); tone(110, 0.3, 'sine', 0.4, 50); },
      crush: function () { tone(140, 0.7, 'sine', 0.6, 35); noise(0.8, 0.5, 300); tone(70, 0.5, 'square', 0.12, 40, 0.05); },
      rune: function () { [660, 880, 1100, 1320].forEach(function (f, i) { tone(f, 0.15, 'sine', 0.18, 0, i * 0.05); }); },
      sprint: function () { noise(0.4, 0.25, 2500, 'highpass'); tone(300, 0.35, 'sawtooth', 0.08, 900); },
      deny: function () { tone(200, 0.12, 'square', 0.08); tone(150, 0.15, 'square', 0.08, 0, 0.1); },
      announce: function () { tone(392, 0.5, 'sawtooth', 0.08); tone(494, 0.5, 'sawtooth', 0.08); tone(587, 0.6, 'sawtooth', 0.08, 0, 0.05); },
      lasthit: function () { tone(1200, 0.06, 'square', 0.06); tone(1600, 0.12, 'square', 0.06, 0, 0.05); },
      star: function () { [784, 988, 1175, 1568, 1976].forEach(function (f, i) { tone(f, 0.25, 'triangle', 0.16, 0, i * 0.06); }); noise(0.6, 0.15, 4000, 'highpass'); },
      pop: function () { noise(0.5, 0.3, 1800); tone(900, 0.4, 'triangle', 0.06, 300); },
      bray: function () { tone(520, 0.18, 'sawtooth', 0.08, 380); tone(420, 0.25, 'sawtooth', 0.08, 300, 0.18); },
      boom: function () { noise(0.9, 0.7, 500); tone(90, 0.6, 'sine', 0.5, 30); tone(180, 0.2, 'square', 0.1, 60); },
      hook: function () { noise(0.25, 0.25, 3000, 'highpass'); tone(700, 0.2, 'sawtooth', 0.06, 300); },
      clank: function () { tone(1400, 0.08, 'square', 0.08); tone(900, 0.2, 'triangle', 0.1, 0, 0.04); },
      song: function () { [523, 659, 784, 659, 880].forEach(function (f, i) { tone(f, 0.5, 'sine', 0.12, 0, i * 0.12); }); },
      gust: function () { noise(0.6, 0.35, 1800, 'bandpass'); tone(500, 0.4, 'sine', 0.08, 1400); },
      end: function () { [523, 659, 784, 1046].forEach(function (f, i) { tone(f, 0.3, 'triangle', 0.2, 0, i * 0.12); }); }
    };

    // ---------- state ----------
    var keys = {}, touchKeys = {}, padKeys = {}, paused = false, touchMode = false;
    function inputNow() {   // keyboard + touch buttons + gamepad, merged
      return { up: keys.up || touchKeys.up || padKeys.up, down: keys.down || touchKeys.down || padKeys.down,
        left: keys.left || touchKeys.left || padKeys.left, right: keys.right || touchKeys.right || padKeys.right };
    }
    var focused = false, inView = true, destroyed = false;
    var state = 'title';        // title | play | results
    var t = 0;
    var high = loadHigh(), newRecord = false, heroRecord = false;
    var hoops = [];
    var p, game, cam, runes, creeps, parts, popups, rings, ripples, announcer, shake, endTimer, ai, schools, gulls;
    // juice: hit-stop freeze, screen flash, rolling gold counter, coins flying to the HUD
    var hitstop = 0, flashA = 0, flashC = '#ffffff', goldShown = 0, goldPulse = 0, comboPulse = 0, comboSeen = 0, coinFly = [], lastPS = [640, 360], speedFx = 0;

    function newPlayer() {
      return { x: 0, y: 300, vx: 0, vy: 0, sp: 0, cvx: 0, cvy: 0, ang: 0, inWater: true, airTime: 0, spin: 0, lastFlip: '',
        flips: 0, maxH: 0, dir: 1, label: '', labelT: 0, swimming: false, roll: 0, rollT: 0, rolling: false,
        slide: null, stun: 0, face: 1, betweenJumps: false, sinceJump: 0, entryDir: 1, waterTurn: 0, sights: 0, prevUp: false,
        tailPh: 0, tailAmp: 0, bend: 0, sq: 0, sqv: 0, wob: 0, wobv: 0, cav: 0, anchor: false, glide: 0,
        spK: 0, spKv: 0, spS: 0, spSv: 0, pAng: 0, capeA: 0, capeV: 0, hairA: 0, hairV: 0 };
    }
    function newChain() { return { list: [], count: {}, total: 0, mult: 0 }; }
    function resetWorld() {
      p = newPlayer();
      game = { time: ROUND, jumps: 0, elapsed: 0, modeBest: false, medal: -1, gold: 0, chain: newChain(), boost: 0, slideBoost: 0, dismount: 0,
        sprintCD: 0, sprintCDmax: SPRINT_CD, sprintT: 0, tricksDone: {}, niceStreak: 0, runesGot: 0, maxPull: 0, abilityUses: 0, rings: 0, challenges: pickChallenges(), dd: 0, haste: 0, cdMsgT: 0, firstBlood: false, slow: 0, hook: null,
        bestJump: 0, bestTrick: '', maxCombo: 0, maxH: 0, totalFlips: 0, starslides: 0, longestSlide: 0,
        topSpeed: 0, overtime: false, endDelay: 0, finalH: -1, bestSight: -1, trailUse: {}, ringT: 0, ghostAcc: 0, trailN: 0, trailT: 0 };
      cam = { x: p.x, y: 0, viewH: VIEW_H };
      runes = []; creeps = []; parts = []; popups = []; rings = []; ripples = []; hoops = []; ghosts = [];
      schools = []; for (var sci = 0; sci < 7; sci++) { var sc0 = {}; spawnSchool(sc0, p.x + rand(-2600, 2600)); schools.push(sc0); }
      gulls = []; for (var gli = 0; gli < 4; gli++) { var g0 = {}; spawnGull(g0, p.x + rand(-2000, 2000)); gulls.push(g0); }
      announcer = { queue: [], cur: null, t: 0 };
      shake = 0; endTimer = 0;
      hitstop = 0; flashA = 0; goldShown = 0; goldPulse = 0; comboPulse = 0; comboSeen = 0; coinFly = []; speedFx = 0;
      ai = { rising: false };
      for (var i = 0; i < 9; i++) { var r = {}; spawnRune(r, p.x + rand(-2500, 2500), 0); runes.push(r); }
      for (var j = 0; j < 14; j++) { var c = {}; spawnCreep(c, p.x + rand(-2400, 2400)); creeps.push(c); }
      ringBase = { sky: null, water: null }; addHoop();
      courier = null; courierT = 8;
    }
    function spawnRune(r, x, dir) {
      r.x = dir ? x + dir * rand(1600, 4000) : x;
      if (!dir && Math.abs(r.x - p.x) < 500) r.x += 900;
      r.y = -rand(300, 3200);
      var k = Math.random();
      r.type = k < 0.3 ? 'dd' : k < 0.6 ? 'haste' : 'bounty';
      r.ph = rand(0, TAU);
    }
    // Ley rings appear one at a time (every 10s, at most 5 around), each continuing a row on a gentle wave,
    // either in the sky or underwater. A finished row starts a new one up ahead.
    var ringBase = { sky: null, water: null }, ringWave = 0;
    function addHoop() {
      var live = hoops.filter(function (h) { return !h.hit; });
      if (live.length >= 5) return;
      var sky = Math.random() < 0.5, kind = sky ? 'sky' : 'water';
      var mine = live.filter(function (h) { return h.sky === sky; }).length;
      if (!mine || !ringBase[kind]) {
        var dir = p.vx < 0 ? -1 : 1;
        ringBase[kind] = { x: p.x + dir * rand(700, 2600), y: sky ? -rand(380, 1235) : rand(380, 1140), dir: dir };
      }
      var bse = ringBase[kind];
      hoops.push({ x: bse.x + bse.dir * mine * 1140, y: bse.y + 285 * Math.sin(ringWave), sky: sky, hit: 0, ph: rand(0, TAU) });
      ringWave += Math.PI / 2;
    }
    var ghosts = [], ghostPool = [], courier = null, courierT = 8, fireworks = 0, fireworkT = 0;
    function drawPlayerArt(c) {
      if (sprite) {
        var sw2 = 170, sh2 = sw2 * sprite.height / sprite.width;
        c.drawImage(sprite, -sw2 / 2, -sh2 / 2, sw2, sh2);
      } else {
        heroAnim = { ph: p.tailPh, amp: p.tailAmp, bend: p.bend, cape: p.capeA, hair: p.hairA, wind: p.windAmt || 1 };
        hero().draw(c, p.inWater && p.swimming, state === 'play' && game.sprintT > 0);
        heroAnim = null;
      }
    }
    // Roll around the long axis, cartoon style: the art itself is never distorted. It squashes toward a thin
    // edge (never to nothing), a band of light sweeps across it as it turns, the far side is shaded darker,
    // and swoosh streaks wrap around the body while it spins. roll = 0 is exactly the plain art.
    var ROLL_X0 = -200, ROLL_W = 380, ROLL_R = 80;
    var rollArt = null, bentArt = null;
    // the body bends behind x = SPINE_X (shoulders / neck) over SPINE_L units; heroes can override with spine: { x, L, flex }
    var SPINE_X = 30, SPINE_L = 190, SPINE_F = 1, SPINE_W = 1, BEND_N = 22;
    // sideways offset of the body at art x: a lagging curve (spK), an S-whip (spS) and a swimming wave
    function spineY(x) {
      var K = p.spK * SPINE_F, S = p.spS * SPINE_F;
      if (x >= SPINE_X) { var v = (x - SPINE_X) / SPINE_L; return -(K * 0.35 + S * 0.5) * SPINE_L * v * v; }
      var u = (SPINE_X - x) / SPINE_L;
      var wave = p.tailAmp * 5 * SPINE_W * u * u * Math.sin(p.tailPh * 0.85 - u * 4);
      return SPINE_L * (K * u * u + S * Math.sin(u * Math.PI * 1.25) * u) + wave;
    }
    function bendAmount() { var tu = TU(); return (Math.abs(p.spK) + Math.abs(p.spS)) * tu.flex + p.tailAmp * 0.03 * tu.swimWave; }
    // Roll around the long axis, cartoon style: the art itself is never distorted. It squashes toward a thin
    // edge (never to nothing), a band of light sweeps across it as it turns, the far side is shaded darker,
    // and swoosh streaks wrap around the body while it spins. roll = 0 is exactly the plain art.
    // The art is first drawn flat offscreen, then copied back in thin slices along the bent spine.
    function drawRolled(c, roll, art, bend) {
      if (!rollArt) { rollArt = document.createElement('canvas'); bentArt = document.createElement('canvas'); }
      var tu = TU();
      SPINE_X = tu.spineX; SPINE_L = tu.spineL; SPINE_F = tu.flex; SPINE_W = tu.swimWave;
      var m = c.getTransform(), k = Math.min(4, Math.max(0.5, Math.hypot(m.a, m.b), Math.hypot(m.c, m.d)));
      var W = Math.ceil(ROLL_W * k), H = Math.ceil(ROLL_R * 2 * k);
      if (rollArt.width !== W || rollArt.height !== H) { rollArt.width = bentArt.width = W; rollArt.height = bentArt.height = H; }
      var a = rollArt.getContext('2d');
      a.setTransform(1, 0, 0, 1, 0, 0); a.clearRect(0, 0, W, H);
      a.setTransform(k, 0, 0, k, -ROLL_X0 * k, ROLL_R * k);
      art(a);
      a.setTransform(1, 0, 0, 1, 0, 0);
      var out = rollArt;
      if (bend) {
        // copy the flat art back in slices that follow the spine; slices overlap a little so no seams show
        var b = bentArt.getContext('2d');
        b.setTransform(1, 0, 0, 1, 0, 0); b.clearRect(0, 0, W, H);
        var sw = ROLL_W / BEND_N;
        for (var i = 0; i < BEND_N; i++) {
          var x0 = ROLL_X0 + i * sw, xm = x0 + sw / 2;
          if (x0 >= SPINE_X + 40) {   // the front stays almost rigid: copy the rest in one piece
            var dyF = spineY(SPINE_X + 40), slopeF = (spineY(SPINE_X + 41) - spineY(SPINE_X + 39)) / 2;
            b.setTransform(k, 0, 0, k, -ROLL_X0 * k, ROLL_R * k);
            b.translate(x0, dyF); b.rotate(Math.atan(slopeF));
            b.drawImage(rollArt, (x0 - ROLL_X0) * k, 0, W - (x0 - ROLL_X0) * k, H, 0, -ROLL_R, ROLL_X0 + ROLL_W - x0, ROLL_R * 2);
            break;
          }
          var dy = spineY(xm), slope = (spineY(xm + 1) - spineY(xm - 1)) / 2;
          b.setTransform(k, 0, 0, k, -ROLL_X0 * k, ROLL_R * k);
          b.translate(xm, dy); b.rotate(Math.atan(slope));
          var ov = 1.2;   // overlap in art units
          b.drawImage(rollArt, Math.max(0, (x0 - ov - ROLL_X0) * k), 0, (sw + ov * 2) * k, H, -sw / 2 - ov, -ROLL_R, sw + ov * 2, ROLL_R * 2);
        }
        b.setTransform(1, 0, 0, 1, 0, 0);
        out = bentArt; a = b;
      }
      var cr = Math.cos(roll), sr = Math.sin(roll), side = Math.abs(sr);
      if (side > 0.001 || cr < 0) {
        // shading, painted only onto the hero's own pixels
        a.globalCompositeOperation = 'source-atop';
        var dark = side * 0.3 + (cr < 0 ? 0.12 : 0), bb = clamp(0.5 - sr * 0.3, 0.12, 0.88);
        var g = a.createLinearGradient(0, 0, 0, H);
        g.addColorStop(0, 'rgba(0,18,34,' + dark.toFixed(3) + ')');
        g.addColorStop(bb - 0.1, 'rgba(0,18,34,' + (dark * 0.5).toFixed(3) + ')');
        g.addColorStop(bb, 'rgba(255,255,255,' + (side * 0.28).toFixed(3) + ')');
        g.addColorStop(bb + 0.1, 'rgba(0,18,34,' + (dark * 0.5).toFixed(3) + ')');
        g.addColorStop(1, 'rgba(0,18,34,' + dark.toFixed(3) + ')');
        a.fillStyle = g; a.fillRect(0, 0, W, H);
        a.globalCompositeOperation = 'source-over';
      }
      // squash toward the edge, flipping over at the half turn, but never thinner than about a quarter
      var sy = (cr < 0 ? -1 : 1) * Math.max(Math.abs(cr), 0.26);
      // swoosh streaks: the half behind the hero first, then the hero, then the half in front
      function swoosh(front) {
        if (side < 0.05) return;
        c.save(); c.strokeStyle = '#ffffff'; c.lineCap = 'round';
        for (var i = 0; i < 2; i++) {
          var x0 = -40 + i * 46, ph = roll * 1.0 + i * 2.1;
          var a0 = front ? 0 : Math.PI;
          c.globalAlpha = 0.38 * side; c.lineWidth = 2.6;
          c.beginPath(); c.ellipse(x0, 0, 13, 28, 0, a0 + 0.35 + Math.sin(ph) * 0.2, a0 + Math.PI - 0.35 + Math.sin(ph) * 0.2); c.stroke();
        }
        c.restore();
      }
      swoosh(false);
      c.save(); c.scale(1, sy);
      c.drawImage(out, ROLL_X0, -ROLL_R, ROLL_W, ROLL_R * 2);
      c.restore();
      swoosh(true);
    }
    function addGhost(tint, dy) {
      if (ghosts.length > 40) return;
      var cv = ghostPool.pop() || document.createElement('canvas');
      cv.width = 300; cv.height = 100;
      var g = cv.getContext('2d');
      g.setTransform(1, 0, 0, 1, 160, 50);
      if (sprite) { var sw = 170, sh = sw * sprite.height / sprite.width; g.drawImage(sprite, -sw / 2, -sh / 2, sw, sh); }
      else hero().draw(g, false, false);
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.globalCompositeOperation = 'source-atop'; g.globalAlpha = 0.7; g.fillStyle = tint; g.fillRect(0, 0, 300, 100);
      g.globalCompositeOperation = 'source-over'; g.globalAlpha = 1;
      ghosts.push({ cv: cv, x: p.x, y: p.y + dy, ang: p.ang, sy: Math.cos(p.roll || 0) * (p.face || 1), life: 0 });
    }
    // ambient life: little fish schools that scatter when you burst through them, gulls gliding above the waves
    var FISH_COLS = ['#ffd34d', '#ff8a5c', '#9dffe0', '#c9a2ff', '#ffffff'];
    function spawnSchool(sc, x) {
      sc.x = x; sc.y = rand(180, SEABED - 220); sc.dir = Math.random() < 0.5 ? -1 : 1; sc.n = 5 + Math.floor(rand(0, 7));
      sc.spd = rand(60, 130); sc.scare = 0; sc.fx = 0; sc.fy = 0; sc.seed = rand(0, 1000); sc.col = FISH_COLS[Math.floor(rand(0, FISH_COLS.length))];
    }
    function spawnGull(gl, x) { gl.x = x; gl.y = -rand(320, 1100); gl.dir = Math.random() < 0.5 ? -1 : 1; gl.ph = rand(0, TAU); gl.spd = rand(90, 170); }
    function updateLife(dt) {
      for (var i = 0; i < schools.length; i++) {
        var sc = schools[i];
        if (Math.abs(sc.x - p.x) > 3600) { spawnSchool(sc, p.x + (p.vx >= 0 ? 1 : -1) * rand(1800, 3200)); continue; }
        var dx = sc.x - p.x, dy = sc.y - p.y, d = Math.hypot(dx, dy);
        if (p.inWater && d < 260 && speedNow() > 300 && sc.scare <= 0) { sc.scare = 1.4; sc.fx = dx / (d || 1); sc.fy = dy / (d || 1); sc.dir = sc.fx >= 0 ? 1 : -1; }
        var boost = sc.scare > 0 ? 3.2 : 1;
        sc.scare = Math.max(0, sc.scare - dt);
        sc.x += (sc.dir * sc.spd * boost + sc.fx * sc.scare * 260) * dt;
        sc.y = clamp(sc.y + (Math.sin(t * 0.7 + sc.seed) * 20 + sc.fy * sc.scare * 260) * dt, 120, SEABED - 160);
      }
      for (var j = 0; j < gulls.length; j++) {
        var gl = gulls[j];
        if (Math.abs(gl.x - p.x) > 3000) { spawnGull(gl, p.x + (Math.random() < 0.5 ? -1 : 1) * rand(1500, 2600)); continue; }
        gl.x += gl.dir * gl.spd * dt; gl.y += Math.sin(t * 0.8 + gl.ph) * 15 * dt;
      }
    }
    function drawLife(c, left, right, top, bottom) {
      for (var i = 0; i < schools.length; i++) {
        var sc = schools[i];
        if (sc.x < left - 200 || sc.x > right + 200 || sc.y < top - 200 || sc.y > bottom + 200) continue;
        var wig = sc.scare > 0 ? 26 : 9;
        for (var k = 0; k < sc.n; k++) {
          var ox = (hash(sc.seed + k * 3.7) - 0.5) * 140 + Math.sin(t * 1.3 + k) * 6 * (sc.scare > 0 ? 3 : 1);
          var oy = (hash(sc.seed + k * 9.1) - 0.5) * 70 + Math.cos(t * 1.1 + k * 2) * 5;
          var fx = sc.x + ox, fy = sc.y + oy, tail = Math.sin(t * wig + k) * 3;
          c.save(); c.translate(fx, fy); c.scale(sc.dir, 1);
          c.fillStyle = sc.col; c.globalAlpha = 0.85;
          c.beginPath(); c.ellipse(0, 0, 11, 5, 0, 0, TAU); c.fill();
          c.beginPath(); c.moveTo(-9, 0); c.lineTo(-17, -5 + tail); c.lineTo(-17, 5 + tail); c.closePath(); c.fill();
          c.fillStyle = '#0a1e2c'; c.beginPath(); c.arc(6, -1, 1.3, 0, TAU); c.fill();
          c.restore();
        }
      }
      c.globalAlpha = 1;
      c.strokeStyle = '#f6fbff'; c.lineCap = 'round'; c.lineJoin = 'round';
      for (var j = 0; j < gulls.length; j++) {
        var gl = gulls[j];
        if (gl.x < left - 100 || gl.x > right + 100 || gl.y < top - 100 || gl.y > bottom + 100) continue;
        var f = Math.sin(t * 7 + gl.ph) * 9;
        c.lineWidth = 4.5; c.strokeStyle = '#33414d';
        c.beginPath(); c.moveTo(gl.x - 26, gl.y - 4 + f); c.quadraticCurveTo(gl.x - 12, gl.y - 12 - f * 0.3, gl.x, gl.y); c.quadraticCurveTo(gl.x + 12, gl.y - 12 - f * 0.3, gl.x + 26, gl.y - 4 + f); c.stroke();
        c.lineWidth = 2.6; c.strokeStyle = '#ffffff';
        c.beginPath(); c.moveTo(gl.x - 24, gl.y - 4 + f); c.quadraticCurveTo(gl.x - 12, gl.y - 12 - f * 0.3, gl.x, gl.y); c.quadraticCurveTo(gl.x + 12, gl.y - 12 - f * 0.3, gl.x + 24, gl.y - 4 + f); c.stroke();
      }
    }
    function spawnCreep(c, x) {
      c.x = x; c.y = rand(180, SEABED - 90); c.vx = rand(40, 110) * (Math.random() < 0.5 ? -1 : 1);
      c.ph = rand(0, TAU); c.stun = 0; c.dire = Math.random() < 0.5; c.follow = false; c.fly = null;
    }

    // ---------- challenges: three random goals each round, bonus gold when done ----------
    var CHALLENGES = [
      { id: 'flip3', text: 'Do 3 flips in one jump', gold: 1500, test: function () { return game.tricksDone.__flip3; } },
      { id: 'moon', text: 'Jump high enough to see the Moon', gold: 2500, test: function () { return game.bestSight >= 1; } },
      { id: 'twins', text: 'Reach Radiant & Dire', gold: 5000, test: function () { return game.bestSight >= 2; } },
      { id: 'star', text: 'Starslide', gold: 3000, test: function () { return game.starslides >= 1; } },
      { id: 'courier', text: 'Snipe the courier', gold: 2000, test: function () { return game.tricksDone.courier; } },
      { id: 'nice4', text: '4 Nice Entries in a row', gold: 1500, test: function () { return game.niceStreak >= 4; } },
      { id: 'perfect', text: 'Land a Perfect Entry (nose dead on)', gold: 1500, test: function () { return (game.perfects || 0) >= 1; } },
      { id: 'kinds6', text: '6 different tricks in one combo', gold: 2500, test: function () { return game.maxCombo >= 6 || game.chain.list.length >= 6; } },
      { id: 'runes3', text: 'Pick up 3 runes', gold: 1500, test: function () { return game.runesGot >= 3; } },
      { id: 'pull3', text: 'Pull 3 creeps out in one jump', gold: 2000, test: function () { return game.maxPull >= 3; } },
      { id: 'ability4', text: 'Use your ability 4 times', gold: 1000, test: function () { return game.abilityUses >= 4; } },
      { id: 'speed', text: 'Hit 1600 speed', gold: 1500, test: function () { return game.topSpeed >= 1600; } },
      { id: 'tail', text: 'Tailslide 40m in one go', gold: 1500, test: function () { return game.longestSlide >= 400; } },
      { id: 'combo', text: 'Bank a 5000 gold combo', gold: 2500, test: function () { return game.bestJump >= 5000; } },
      { id: 'rings3', text: 'Swim or jump through 3 Ley Rings', gold: 1500, test: function () { return game.rings >= 3; } },
      { id: 'mael', text: 'Pull off a Maelstrom', gold: 2500, test: function () { return game.tricksDone.carnival; } }
    ];
    function pickChallenges() {
      var pool = CHALLENGES.slice(), out = [];
      while (out.length < 3 && pool.length) {
        var c = pool.splice(Math.floor(Math.random() * pool.length), 1)[0];
        if ((c.id === 'twins' && out.some(function (o) { return o.id === 'moon'; })) || (c.id === 'moon' && out.some(function (o) { return o.id === 'twins'; }))) continue;
        out.push({ def: c, done: false, t: 0 });
      }
      return out;
    }
    function checkChallenges(dt) {
      if (!p.inWater && p.flips >= 3) game.tricksDone.__flip3 = 1;
      var cs = game.challenges;
      for (var i = 0; i < cs.length; i++) {
        var c = cs[i];
        if (c.done) { c.t += dt; continue; }
        if (c.def.test()) {
          c.done = true; c.t = 0;
          var g = c.def.gold * (game.dd > 0 ? 2 : 1);
          addGold(g);
          announce('CHALLENGE COMPLETE!', '#9dffb0');
          popup(p.x, p.y, c.def.text, '#9dffb0', 20, { dy: -110, follow: true, max: 2.2 });
          popup(p.x, p.y, '+' + g, '#ffd34d', 26, { dy: -80, follow: true, gold: true, max: 2.2 });
          sfx.coin(); sfx.rune();
        }
      }
    }
    function startGame() {
      resetWorld();
      state = 'play'; paused = false;
      newRecord = false;
      try { canvas.focus({ preventScroll: true }); } catch (e) { canvas.focus(); }
    }
    function endRound() {
      state = 'results';
      endTimer = 0;
      keys = {};
      if (game.gold > high) { high = game.gold; newRecord = true; saveHigh(high); }
      heroRecord = game.gold > 0 && game.gold > loadHeroBest(hero().id);
      if (heroRecord) saveHeroBest(hero().id, game.gold);
      var sc = modeScore();
      game.modeBest = sc > 0 && sc > loadModeBest(mode().id);
      if (game.modeBest) saveModeBest(mode().id, sc);
      game.medal = medalFor(sc);
      sfx.end();
    }

    // ---------- effects ----------
    function popup(x, y, text, color, size, o) {
      o = o || {};
      // stack: older popups of the same kind slide up out of the way (smoothly, via lift) and fade sooner
      var kind = o.amin ? 'surf' : o.follow ? 'follow' : 'world', live = 0;
      for (var i = popups.length - 1; i >= 0; i--) {
        var q = popups[i];
        if (q.kind !== kind || q.life < 0.05) continue;   // same-frame groups keep their own layout
        q.liftTo += (size || 26) * 1.3;
        if (++live >= 4) q.max = Math.min(q.max, q.life + 0.3);
      }
      popups.push({ x: x, y: y, text: text, color: color, size: size || 26, life: 0, max: o.max || 1.5, dy: o.dy || 0, gold: !!o.gold, follow: !!o.follow, rise: o.rise == null ? 45 : o.rise, amin: o.amin || 0, kind: kind, lift: 0, liftTo: 0 });
    }
    function announce(text, color) {
      if (state !== 'play') return;
      announcer.queue.push({ text: text, color: color || '#ff4d3a' });
    }
    // Water spray in the classic style: a fan of tiny droplets whose count and height grow with the
    // impact `mag` (pixels per frame of the old game). Droplets fall at half gravity and vanish back into the sea.
    var DROP_COLS = ['#c7fdfc', '#fffcfc', '#e7fffd'];
    function spray(x, mag, o) {
      o = o || {};
      mag = Math.abs(mag);
      var n = Math.min(o.max || 140, Math.round(mag * (o.k || 2)));
      for (var i = 0; i < n; i++) {
        var side = o.dir ? (Math.random() < 0.8 ? -o.dir : o.dir) : (Math.random() < 0.5 ? -1 : 1);
        parts.push({ k: 'drop', x: x - (o.dir || 0) * Math.random() * mag * 0.95 + rand(-12, 12), y: -2,
          vx: side * (Math.random() + mag / 200) * PXF * (o.wide || 1.6),
          vy: -(Math.random() * 5 * Math.random() + mag / 6) * PXF * (0.75 + Math.random() * 0.5),
          life: 0, max: 3, r: rand(2.8, 5.2) * (o.big ? 1.25 : 1), c: DROP_COLS[i % 3] });
      }
      // soft foam puffs that bloom on the surface and fade
      var nf = Math.min(o.big ? 12 : 5, Math.round(mag / (o.big ? 4 : 7)));
      for (var j = 0; j < nf; j++) parts.push({ k: 'foam', x: x + rand(-1, 1) * (20 + mag * 3), y: rand(-6, 4), vx: rand(-1, 1) * (40 + mag * 4), vy: -rand(0, 30) - (o.big ? mag * 4 : 0), life: 0, max: rand(0.5, 0.9) + (o.big ? 0.3 : 0), r: rand(14, 26) + mag * (o.big ? 1.2 : 0.6) });
      if (o.ripple !== false && mag > 2) ripple(x, mag);
    }
    function ripple(x, mag) {
      ripples.push({ x: x, life: 0, max: 1.1 + Math.min(mag, 40) / 40, w: 60 + Math.min(mag, 50) * 9 });
      if (ripples.length > 24) ripples.shift();
    }
    // creeps, couriers and other things falling in: power is in world units per second
    function splash(x, power, big) { spray(x, power / PXF * (big ? 1.4 : 0.8), { big: big }); }
    function bubbleBurst(x, y, n, spread) {
      for (var j = 0; j < n; j++) {
        parts.push({ k: 'bubble', x: x + rand(-spread, spread), y: Math.max(8, y + rand(-spread, spread) * 0.6), vx: rand(-30, 30), vy: -rand(40, 140), life: 0, max: rand(0.8, 2), r: rand(2, 6) });
      }
    }
    function sparks(x, y, color, n, speed) {
      for (var i = 0; i < n; i++) {
        var a = rand(0, TAU), s = rand(0.3, 1) * speed;
        parts.push({ k: 'spark', x: x, y: y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, life: 0, max: rand(0.4, 0.9), r: rand(2, 5), c: color });
      }
    }
    function addGold(n) { game.gold += n; }
    // a beat of freeze-frame plus an optional screen flash, for the moments that should land hard
    function punch(stop, fa, fc) {
      hitstop = Math.max(hitstop, stop);
      if (fa) { flashA = Math.max(flashA, fa); flashC = fc || '#ffffff'; }
    }
    // coins burst from the hero and fly into the gold counter
    function flyCoins(n) {
      for (var i = 0; i < n; i++) coinFly.push({ x: lastPS[0], y: lastPS[1], vx: rand(-420, 420), vy: rand(-520, -160), t: -i * 0.035, sx: 0, sy: 0 });
    }

    // ---------- gameplay ----------
    // ---------- hero abilities (Shift / Space) ----------
    // where: 'water' | 'air' | 'any'. Each returns nothing; cooldown and messages are handled in useAbility.
    var ABILITIES = {
      // Slardar: a burst of speed underwater
      slardar: { where: 'water', cd: 8, use: function () {
        game.sprintT = SPRINT_DUR;
        p.sp += 12.5 * PXF;
        sparks(p.x, p.y, '#7ff3ff', 24, 300); sfx.sprint();
      } },
      // Techies: blow yourself up. Underwater it rockets you up and out; in the air it's a second jump.
      // Creeps caught in the blast go flying.
      techies: { where: 'any', cd: 9, use: function () {
        if (p.inWater) {
          var f = p.face || 1;
          p.ang = f > 0 ? -1.25 : -Math.PI + 1.25;
          p.sp = Math.max(p.sp, VMAX) + 14 * PXF; p.cvx = p.cvy = 0;
        } else {
          p.vy = Math.min(p.vy, 0) - 13 * PXF; p.airTime = Math.max(p.airTime, 0);
        }
        game.sprintT = 0.6;
        addTrick('blast');
        for (var i = 0; i < 60; i++) {
          var a = rand(0, TAU), v = rand(150, 750);
          parts.push({ k: 'spark', x: p.x, y: p.y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: 0, max: rand(0.4, 1), r: rand(4, 12), c: i % 3 ? 'hsl(' + Math.floor(rand(15, 45)) + ',100%,' + Math.floor(rand(50, 70)) + '%)' : 'rgba(60,60,60,0.7)' });
        }
        rings.push({ x: p.x, r: 0, max: 260, life: 0, dur: 0.45, y: p.y, c: '#ffb347' });
        shake = Math.max(shake, 18); p.sq = -0.3; p.sqv = 0; p.spSv += 2.6 * TU().impact;
        if (p.y > -40 && p.y < 60) spray(p.x, 30, { big: true });
        for (var j = 0; j < creeps.length; j++) {
          var c = creeps[j];
          if (!c.fly && Math.hypot(c.x - p.x, c.y - p.y) < 380) { c.follow = false; c.y = Math.min(c.y, 20); c.fly = { vx: (c.x - p.x) * 2 + rand(-100, 100), vy: -rand(700, 1100) }; }
        }
        sfx.boom();
      } },
      // Tidehunter: drop like an anchor. Nose straight down, a huge splash, every creep nearby stunned and in tow.
      tidehunter: { where: 'air', cd: 8, use: function () {
        p.anchor = true; p.vx *= 0.3; p.vy = Math.max(p.vy, 0) + 26 * PXF;
        p.ang = Math.atan2(p.vy, p.vx); p.roll = 0;
        sparks(p.x, p.y, '#b9e08a', 18, 250); sfx.sprint();
        popup(p.x, p.y, 'ANCHOR DROP!', '#b9e08a', 24, { max: 0.9, dy: -80, follow: true });
      } },
      // Pudge: throw the hook along your nose. It drags back whatever it catches: runes, creeps, even the courier.
      pudge: { where: 'any', cd: 6, use: function () {
        var fx = Math.cos(p.ang), fy = Math.sin(p.ang);
        game.hook = { x: p.x + fx * 60, y: p.y + fy * 60, vx: fx * 2600 + p.vx * 0.5, vy: fy * 2600 + p.vy * 0.5, d: 0, back: false, tgt: null, kind: '' };
        sfx.hook();
      } },
      // Naga: the siren's song slows the whole world down (but not the clock) — more time to flip
      naga: { where: 'any', cd: 14, use: function () {
        game.slow = 3.5; sfx.song();
        for (var i = 0; i < 10; i++) parts.push({ k: 'note', x: p.x + rand(-60, 60), y: p.y + rand(-40, 20), vx: rand(-40, 40), vy: -rand(40, 110), life: 0, max: rand(1.2, 2), r: rand(14, 20), c: i % 2 ? '#c9a2ff' : '#7ff3ff' });
      } },
      // Ranger: a gust of wind fires you along your nose, gravity off for a moment
      ranger: { where: 'air', cd: 6, use: function () {
        var sp = Math.max(speedNow(), 1100) * 1.15, fx = Math.cos(p.ang), fy = Math.sin(p.ang);
        p.vx = fx * sp; p.vy = fy * sp; p.glide = 0.45;
        game.sprintT = 0.5; game.trailN = 8; game.trailT = 0;
        addTrick('gust');
        for (var i = 0; i < 26; i++) parts.push({ k: 'wind', x: p.x - fx * rand(0, 120) + rand(-50, 50), y: p.y - fy * rand(0, 120) + rand(-50, 50), vx: -fx * rand(100, 300), vy: -fy * rand(100, 300), life: 0, max: rand(0.35, 0.7), r: rand(30, 70), a: Math.atan2(fy, fx) });
        sfx.gust();
      } }
    };
    function sprint() {   // the hero's ability key
      if (state !== 'play') return;
      var ab = ABILITIES[hero().id];
      function deny(msg) {
        if (game.cdMsgT <= 0) { popup(p.x, p.y, msg, '#ff6b5b', 20, { max: 1, dy: -70, follow: true }); sfx.deny(); game.cdMsgT = 0.8; }
      }
      if (game.sprintCD > 0) return deny('Ability on cooldown');
      if (p.slide || p.stun > 0) return deny('Not now!');
      if (ab.where === 'water' && !p.inWater) return deny('Needs water');
      if (ab.where === 'air' && p.inWater) return deny('Use it in the air');
      if (hero().id === 'pudge' && game.hook) return;
      game.sprintCD = game.sprintCDmax = ab.cd;
      ab.use(); game.abilityUses++;
      popup(p.x, p.y, hero().ability + '!', hero().color, 22, { max: 0.9, dy: -80, follow: true });
    }
    // Pudge's hook in flight: out along the throw, then reeling back with whatever it caught
    function updateHook(dt) {
      var h = game.hook;
      if (!h) return;
      if (!h.back) {
        h.x += h.vx * dt; h.y += h.vy * dt; h.d += Math.hypot(h.vx, h.vy) * dt;
        var hit = null, kind = '';
        for (var i = 0; i < runes.length && !hit; i++) if (Math.hypot(runes[i].x - h.x, runes[i].y - h.y) < 80) { hit = runes[i]; kind = 'rune'; }
        for (var j = 0; j < creeps.length && !hit; j++) if (!creeps[j].fly && Math.hypot(creeps[j].x - h.x, creeps[j].y - h.y) < 80) { hit = creeps[j]; kind = 'creep'; }
        if (!hit && courier && !courier.fall && Math.hypot(courier.x - h.x, courier.y - h.y) < 95) { hit = courier; kind = 'courier'; }
        if (hit) {
          h.tgt = hit; h.kind = kind; h.back = true; sfx.clank();
          sparks(h.x, h.y, '#ff4040', 14, 250);
          popup(h.x, h.y, 'HOOKED!', '#ff7f7f', 22, { max: 1, dy: -40 });
        } else if (h.d > 1300) { h.back = true; }
      } else {
        var dx = p.x - h.x, dy = p.y - h.y, dl = Math.hypot(dx, dy) || 1, sp = 2400 + speedNow();
        h.x += dx / dl * sp * dt; h.y += dy / dl * sp * dt;
        if (h.tgt) { h.tgt.x = h.x; h.tgt.y = h.y; if (h.kind === 'creep') h.tgt.vx = dx / dl; }
        if (dl < 70) {
          if (h.kind === 'creep') {
            var c = h.tgt; c.follow = true; c.stun = 0;
            if (!p.inWater) { c.fly = { vx: p.vx * 0.5, vy: p.vy * 0.5 }; }
            addTrick('hook'); sfx.lasthit(); addGold(25); popup(p.x, p.y, '+25', '#ffd34d', 18, { gold: true, follow: true, dy: -60, max: 1 });
          } else if (h.kind === 'courier') {
            courier.fall = true; courier.vy = -300; addTrick('courier'); addTrick('hook');
            popup(p.x, p.y, 'COURIER HOOKED!', '#ffd34d', 26, { dy: -60, follow: true, max: 1.6 });
            sparks(p.x, p.y, '#ffd34d', 30, 400); sfx.bray(); sfx.lasthit();
          } else if (h.kind === 'rune') { addTrick('hook'); }
          game.hook = null;
        }
      }
    }
    function speedNow() { return Math.hypot(p.vx, p.vy); }
    function capSpeed() { return VMAX * (game.haste > 0 ? 1.3 : 1) + game.boost; }

    // ---------- combo: every trick adds its value; each NEW kind of trick adds +1 to the multiplier ----------
    function addTrick(key, extra) {
      if (state !== 'play') return;
      var tr = TRICKS[key] || extra, ch = game.chain, id = extra ? extra.id : key;
      ch.count[id] = (ch.count[id] || 0) + 1;
      game.tricksDone[id] = (game.tricksDone[id] || 0) + 1;
      if (ch.count[id] === 1) ch.list.push(tr.n);
      ch.total += tr.v * (game.dd > 0 ? 2 : 1);
      ch.mult += 1 / ch.count[id];
      p.label = tr.n; p.labelT = 0;
      if (ch.count[id] === 1) {
        var u = ch.list.length;
        if (u >= 10) announce('BEYOND GODLIKE', '#ff2a2a');
        else if (STREAK[u]) announce(STREAK[u], u >= 9 ? '#ff2a2a' : '#ff7a2a');
        if (!game.firstBlood && u >= 2) { game.firstBlood = true; announce('FIRST BLOOD', '#ff3b2f'); }
      }
    }
    function bankCombo() {
      var ch = game.chain;
      if (ch.total > 0 && state === 'play') {
        var pts = Math.round(ch.total * Math.max(1, ch.mult));
        addGold(pts); flyCoins(Math.min(14, 3 + Math.floor(Math.sqrt(pts) / 6)));
        if (pts >= 3000) punch(0.06, 0.18, '#ffe9a0');
        popup(p.x, p.y, '+' + pts, '#ffd34d', 34, { dy: -150, gold: true, follow: true, max: 2 });
        popup(p.x, p.y, ch.total + ' x ' + ch.mult.toFixed(2), '#fff3c0', 18, { dy: -116, follow: true, max: 2 });
        sfx.coin();
        if (pts > game.bestJump) { game.bestJump = pts; game.bestTrick = ch.list.slice(0, 3).join(' + ') + (ch.list.length > 3 ? ' …' : ''); }
        game.maxCombo = Math.max(game.maxCombo, ch.list.length);
      }
      game.chain = newChain();
    }

    function leaveWater() {
      // launch: your swim velocity plus any leftover momentum from a bad entry
      p.vx = Math.cos(p.ang) * p.sp + p.cvx; p.vy = Math.sin(p.ang) * p.sp + p.cvy;
      p.cvx = p.cvy = 0;
      p.inWater = false; p.airTime = 0; p.spin = 0; p.lastFlip = ''; p.flips = 0; p.maxH = 0; p.sights = 0;
      p.rollT = 0; p.dir = Math.cos(p.ang) >= 0 ? 1 : -1; p.labelT = 0; p.anchor = false; p.glide = 0;
      p.carousel = !!(curInp.left || curInp.right);
      var sp = speedNow();
      p.sq = 0.16; p.sqv = 0; p.spSv += (Math.random() < 0.5 ? -1 : 1) * TU().impact * 1.4; p.capeV += rand(-4, 4);
      if (sp > 300) { spray(p.x, sp / PXF, { k: 1.2 }); if (state === 'play') sfx.splash(false); }
      if (state !== 'play') return;
      if (mode().id === 'highjump' && sp > 300 && game.time > 0) {
        game.jumps++;
        announce(game.jumps >= 3 ? 'LAST JUMP!' : 'JUMP ' + game.jumps + ' OF 3', '#7ff3ff');
        if (game.jumps >= 3) { game.time = 0; game.overtime = true; }
      }
      p.sinceJump = 0;
      if (p.betweenJumps) {
        if (p.dir !== p.entryDir) addTrick('reversal');
        else if (p.waterTurn >= 200 * Math.PI / 180) addTrick('wrap');
      }
      p.betweenJumps = false;
      // creeps that were following you get pulled out of the water with you
      var pulled = 0;
      for (var i = 0; i < creeps.length; i++) {
        var c = creeps[i];
        if (!c.follow) continue;
        pulled++; addTrick('pull'); game.boost += 0.25 * PXF;
        sparks(c.x, c.y, c.dire ? '#ff8a6a' : '#b6ff7a', 12, 220);
        c.follow = false; c.y = Math.min(c.y, 20);
        c.fly = { vx: p.vx * rand(0.55, 0.85), vy: p.vy * rand(0.55, 0.85) };
      }
      game.maxPull = Math.max(game.maxPull, pulled);
      if (pulled >= 7) { addTrick('wave'); sfx.announce(); }
      if (pulled) { sfx.lasthit(); popup(p.x, p.y, pulled + ' creep' + (pulled > 1 ? 's' : '') + ' pulled!', '#b6ff7a', 20, { dy: 60, follow: true, max: 1.4 }); }
    }
    function flipDone(sign) {
      // sign +1 = rotated clockwise. Facing right that's a front flip, facing left a back flip.
      var front = (sign > 0) === (p.dir > 0);
      var key;
      if (front) { key = p.lastFlip === 'back' ? 'backUn' : 'front'; p.lastFlip = p.lastFlip === 'back' ? '' : 'front'; }
      else { key = p.lastFlip === 'front' ? 'frontUn' : 'back'; p.lastFlip = p.lastFlip === 'front' ? '' : 'back'; }
      p.flips++;
      if (state === 'play') { game.totalFlips++; sfx.flip(p.flips); addTrick(key); }
      if (p.flips === 3) announce('TRIPLE KILL', '#ffb02a');
      else if (p.flips === 4) announce('ULTRA KILL', '#ff8a2a');
      else if (p.flips === 5) announce('RAMPAGE!', '#ff2a6d');
    }

    // Landing. Nose within 28 degrees of your direction of travel after a real jump = Nice Entry, which raises
    // your top swim speed. Anything sloppier (or tail first) is a bad entry: all your boosts are gone.
    function enterWater() {
      var play = state === 'play';
      p.inWater = true;
      var sp = speedNow(), vAng = Math.atan2(p.vy, p.vx);
      var d = Math.abs(angDiff(p.ang, vAng)), backwards = false;
      if (d > Math.PI / 2) { d = Math.PI - d; backwards = true; }
      if (play) game.maxH = Math.max(game.maxH, p.maxH);
      var real = true;
      if (backwards || d > NICE_ANG) {
        var keep = 1 - (d * 180 / Math.PI) / 100;
        if (backwards) keep *= 0.5;
        p.cvx = p.vx * keep; p.cvy = p.vy * keep; p.sp = 0;   // you keep drifting, but stop swimming
        // the worse the entry, the bigger the splash (classic: fall speed x angle off)
        spray(p.x, Math.max(Math.abs(p.vy) / PXF * (d * 180 / Math.PI) / 100 * 2.5, 8), { big: true, wide: 2 });
        bubbleBurst(p.x, 40, 28, 70);
        p.sq = -0.32; p.sqv = 0; p.wobv = (Math.random() < 0.5 ? -1 : 1) * 7;
        p.spSv += (Math.random() < 0.5 ? -1 : 1) * TU().impact * 2.6; p.spKv += (Math.random() < 0.5 ? -1 : 1) * TU().impact * 1.8; p.capeV += rand(-9, 9); p.hairV += rand(-7, 7);
        if (play) {
          var lostB = game.boost > 0 || game.slideBoost > 0;
          game.boost = 0; game.slideBoost = 0;
          shake = Math.max(shake, 16); punch(0.08, 0.22, '#ff6a50');
          popup(p.x, 0, backwards ? 'TAIL FIRST!' : 'BELLY FLOP!', '#ff5a4a', 32, { dy: -120, max: 1.8, rise: 22, amin: 420 });
          if (lostB) popup(p.x, 0, 'Boost lost', '#ffb3a8', 20, { dy: -84, max: 1.6, rise: 22, amin: 420 });
          sfx.flop(); game.niceStreak = 0;
          bankCombo();
        }
      } else {
        p.sp = sp; p.cvx = p.cvy = 0;
        var perfect = !backwards && d < PERFECT_ANG && p.airTime > NICE_AIR;
        // a perfect rip barely splashes: just a crisp ring and a column of bubbles
        spray(p.x, Math.max(Math.abs(p.vy) / PXF * (d * 180 / Math.PI) / 100 * 2.5, 3) * (perfect ? 0.4 : 1), { k: 1.6 });
        if (perfect) { bubbleBurst(p.x, 50, 36, 90); ripple(p.x, 40); }
        p.sq = 0.24; p.sqv = 0; p.cav = 0.45; p.spSv += (Math.random() < 0.5 ? -1 : 1) * TU().impact * 1.3;
        if (play) sfx.splash(false);
        if (real && play && p.airTime > NICE_AIR) {
          var gain = (2 + game.chain.list.length / 3) * PXF * (perfect ? 1.6 : 1);
          game.boost += gain;
          addTrick('nice'); game.niceStreak++;
          if (perfect) { addTrick('perfect'); game.perfects = (game.perfects || 0) + 1; }
          if (p.carousel) addTrick('carnival');
          if (perfect) {
            popup(p.x, 0, 'PERFECT ENTRY!', '#fff07a', 34, { dy: -150, max: 1.9, rise: 22, amin: 420 });
            popup(p.x, 0, 'top speed +' + Math.round(gain), '#9dffb0', 20, { dy: -112, max: 1.8, rise: 22, amin: 420 });
            rings.push({ x: p.x, r: 0, max: 300, life: 0, dur: 0.55, c: '#fff07a' });
            sparks(p.x, 0, '#fff6c2', 26, 520);
            punch(0.07, 0.2, '#e8fbff'); sfx.perfect();
          } else popup(p.x, 0, 'Nice Entry!  top speed +' + Math.round(gain), '#9dffb0', 22, { dy: -120, max: 1.8, rise: 22, amin: 420 });
          if (p.flips >= 2) crush(p.flips);
        }
      }
      if (p.anchor) {
        // Anchor Drop lands: a wall of water and every creep nearby stunned and in tow
        p.anchor = false;
        spray(p.x, 48, { big: true, wide: 2.6 });
        bubbleBurst(p.x, 60, 40, 120);
        rings.push({ x: p.x, r: 0, max: 820, life: 0, dur: 0.9, c: '#b9e08a' });
        rings.push({ x: p.x, r: 0, max: 480, life: -0.12, dur: 0.8, c: '#ffffff' });
        shake = Math.max(shake, 22); sfx.crush();
        if (play) {
          addTrick('anchor');
          var got = 0;
          for (var ci = 0; ci < creeps.length; ci++) {
            var cc = creeps[ci];
            if (!cc.fly && Math.abs(cc.x - p.x) < 820 && cc.y < 900) { cc.stun = 2.5; cc.follow = true; got++; }
          }
          if (got) popup(p.x, 0, got + ' creep' + (got > 1 ? 's' : '') + ' in tow', '#b9e08a', 20, { dy: -84, max: 1.6, rise: 22, amin: 420 });
        }
      }
      if (play) {
        p.betweenJumps = true; p.sinceJump = 0; p.entryDir = Math.cos(p.ang) >= 0 ? 1 : -1; p.waterTurn = 0;
        if (game.time <= 0 && game.finalH < 0) {
          game.finalH = p.maxH;
          popup(p.x, 0, 'FINAL JUMP ' + Math.round(p.maxH / 10) + 'm', '#7ff3ff', 32, { dy: -250, max: 2.5, rise: 10, amin: 420 });
        }
      }
      p.flips = 0; p.lastFlip = '';
    }

    // ---------- slides: tailslide on the water surface, starslide on star trails ----------
    // You ride at your horizontal speed. Up (with Down released) pops you off with an upward kick;
    // otherwise you ride until the trail ends or you run out of speed.
    function startSlide(tr, s, dir) {
      var speed = Math.abs(p.vx) + Math.abs(p.cvx);
      p.slide = { tr: tr, s: s, dir: dir, speed: speed, speed0: Math.max(speed, 1), t: 0, side: dir };
      p.inWater = false; p.cvx = p.cvy = 0; p.vy = 0; p.roll = 0;
      p.sinceJump = 0; p.betweenJumps = false; p.lastFlip = '';
      if (!tr) { p.y = -28; p.airTime = 0; p.maxH = 0; p.flips = 0; p.sights = 0; spray(p.x, speed / PXF * 0.8, { dir: dir }); p.sq = -0.15; p.sqv = 0; }
      if (state === 'play') {
        addTrick(tr ? 'star' : 'tail');
        if (tr) { sfx.star(); game.starslides++; announce(game.starslides > 1 ? 'STARSLIDE x' + game.starslides : 'STARSLIDE!', '#fff07a'); }
        else sfx.splash(false);
      }
    }
    function trailPoint(tr, s) {
      var L = tr.len, lo = 1, hi = L.length - 1;
      while (lo < hi) { var mid = (lo + hi) >> 1; if (L[mid] < s) lo = mid + 1; else hi = mid; }
      var i = Math.max(1, lo), a = tr.pts[i - 1], b = tr.pts[i];
      var f = clamp((s - L[i - 1]) / ((L[i] - L[i - 1]) || 1), 0, 1);
      return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, Math.atan2(b[1] - a[1], b[0] - a[0])];
    }
    function updateSlide(dt, inp, upEdge) {
      var sl = p.slide, tr = sl.tr, play = state === 'play';
      sl.t += dt;
      sl.speed -= (tr ? STAR_FRICTION : SURF_FRICTION) * dt;
      var frames = sl.t * 31;
      if (play) game.chain.total += Math.floor(frames * (tr ? 3.5 : 2)) * 31 * dt;
      var ended = sl.speed < PXF, heading;
      if (tr) {
        sl.s += sl.dir * sl.speed * dt;
        if (sl.s <= 0 || sl.s >= tr.total) ended = true;
        var q = trailPoint(tr, clamp(sl.s, 0, tr.total));
        p.x = q[0]; p.y = q[1];
        heading = sl.dir > 0 ? q[2] : q[2] + Math.PI;
        p.maxH = Math.max(p.maxH, -p.y);
        if (Math.random() < dt * 70) {
          parts.push({ k: 'spark', x: p.x + rand(-15, 15), y: p.y + rand(-15, 15), vx: rand(-80, 80), vy: rand(-80, 80),
            life: 0, max: rand(0.5, 1.1), r: rand(4, 9), c: 'hsl(' + Math.floor(rand(0, 360)) + ',100%,70%)' });
        }
      } else {
        p.x += sl.dir * sl.speed * dt;
        p.y = waveY(p.x) - 28;
        heading = sl.dir > 0 ? 0 : Math.PI;
        // a rooster tail of spray every third frame of the old game, plus a wake
        sl.sprayT = (sl.sprayT || 0) + dt;
        if (sl.sprayT >= 3 / 31) { sl.sprayT -= 3 / 31; spray(p.x - sl.dir * 30, sl.speed / PXF, { dir: sl.dir, k: 0.7, ripple: false }); }
        sl.wakeT = (sl.wakeT || 0) + dt;
        if (sl.wakeT > 0.16) { sl.wakeT = 0; ripples.push({ x: p.x - sl.dir * 40, life: 0, max: 0.9, w: 70 }); if (ripples.length > 24) ripples.shift(); }
      }
      // stand on your tail, perpendicular to the trail
      var lean = clamp(sl.speed / 4000, 0, 1) * 0.35;
      p.ang = wrapAng(heading - sl.side * (Math.PI / 2 - lean));
      p.vx = Math.cos(heading) * sl.speed; p.vy = Math.sin(heading) * sl.speed;
      if (upEdge && !inp.down) endSlide(true);
      else if (ended) endSlide(false);
    }
    function endSlide(pop) {
      var sl = p.slide, tr = sl.tr, play = state === 'play';
      var hx = Math.cos(Math.atan2(p.vy, p.vx)) >= 0 ? 1 : -1;
      var vxp = sl.speed / PXF, vyp = -2;
      if (pop) {
        var pm = tr ? 1.05 : 1, sb = game.slideBoost;
        var base = -(vxp / 1.5) * pm;
        vyp = base + sb;
        if (sb > 0) vyp *= 1 + sb / 4;
        vyp = Math.min(vyp, base) - 2;
      }
      p.slide = null;
      p.vx = hx * sl.speed; p.vy = vyp * PXF;
      // your nose comes off level if you leave at full speed, and swings up and over as the slide slows
      var lag = Math.PI * (1 - clamp(sl.speed / sl.speed0, 0, 1));
      p.ang = wrapAng(hx > 0 ? -lag : Math.PI + lag);
      p.inWater = false; p.airTime = 0; p.spin = 0; p.flips = 0; p.dir = hx; p.lastFlip = '';
      if (!tr) { p.maxH = 0; p.sights = 0; p.y = -30; }
      game.dismount = 0.5;
      if (play) {
        if (sl.t * sl.speed > game.longestSlide) game.longestSlide = sl.t * sl.speed;
        if (tr) {
          var u = game.trailUse[tr.key] == null ? 1 : game.trailUse[tr.key];
          game.slideBoost = Math.min(10, game.slideBoost + u);
          game.trailUse[tr.key] = u / 2;
          popup(p.x, p.y, 'Slide boost ' + game.slideBoost.toFixed(2), '#7ff3ff', 20, { dy: 80, follow: true, max: 1.8 });
        }
        if (pop) { sparks(p.x, p.y, tr ? '#fff3a0' : '#bff9ff', 26, 450); sfx.sprint(); }
        game.topSpeed = Math.max(game.topSpeed, speedNow());
      }
    }

    // ---------- star trails: a fixed set of curvy ribbons beside the planets; the sky repeats sideways ----------
    var trailBase = TRAILS.map(function (d, n) {
      var S = 1.9, x = d[1], y = -d[0], pts = [[x, y]], cx0 = 0, cy0 = 0;
      d[2].forEach(function (c) {
        var ax = cx0, ay = cy0, len = Math.hypot(c[0] - ax, c[1] - ay) + Math.hypot(c[2] - c[0], c[3] - c[1]);
        var steps = Math.max(4, Math.round(len * S / 24));
        for (var i = 1; i <= steps; i++) {
          var u = i / steps, k0 = (1 - u) * (1 - u), k1 = 2 * u * (1 - u), k2 = u * u;
          pts.push([x + (k0 * ax + k1 * c[0] + k2 * c[2]) * S, y + (k0 * ay + k1 * c[1] + k2 * c[3]) * S]);
        }
        cx0 = c[2]; cy0 = c[3];
      });
      var minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
      pts.forEach(function (q) { minX = Math.min(minX, q[0]); maxX = Math.max(maxX, q[0]); minY = Math.min(minY, q[1]); maxY = Math.max(maxY, q[1]); });
      return { key: n, pts: pts, box: [minX, minY, maxX, maxY] };
    });
    var trailCache = {};
    function trailAt(n, k) {
      var id = n + ',' + k;
      if (trailCache[id]) return trailCache[id];
      var b = trailBase[n], off = k * TRAIL_WRAP;
      var pts = b.pts.map(function (q) { return [q[0] + off, q[1]]; }), len = [0];
      for (var j = 1; j < pts.length; j++) len.push(len[j - 1] + Math.hypot(pts[j][0] - pts[j - 1][0], pts[j][1] - pts[j - 1][1]));
      var tr = { key: n, pts: pts, len: len, total: len[len.length - 1], ph: n * 1.37, box: [b.box[0] + off, b.box[1], b.box[2] + off, b.box[3]] };
      tr.stars = [];
      for (var d = 0, si = 0; d < tr.total; d += 38, si++) {
        var q = trailPoint(tr, d), h1 = hash(n * 91.7 + si * 1.31), h2 = hash(n * 13.3 + si * 7.77), h3 = hash(n * 5.1 + si * 3.9);
        tr.stars.push([q[0] + (h1 - 0.5) * 95, q[1] + (h2 - 0.5) * 95, 0.8 + (h3 - 0.5) * 1.43]);
      }
      trailCache[id] = tr;
      return tr;
    }
    function trailsNear(x0, y0, x1, y1, fn) {
      for (var n = 0; n < trailBase.length; n++) {
        var bx = trailBase[n].box;
        if (bx[3] < y0 - 100 || bx[1] > y1 + 100) continue;
        var k0 = Math.floor((x0 - bx[2] - 100) / TRAIL_WRAP), k1 = Math.ceil((x1 - bx[0] + 100) / TRAIL_WRAP);
        for (var k = k0; k <= k1; k++) {
          if (bx[2] + k * TRAIL_WRAP < x0 - 100 || bx[0] + k * TRAIL_WRAP > x1 + 100) continue;
          fn(trailAt(n, k));
        }
      }
    }
    // Hold Down to grab: the trail has to be right in front of your nose (within one frame of travel).
    function tryCatch() {
      if (game.dismount > 0 || p.vy > 50 * PXF) return;
      var sp = speedNow(), reach = Math.max(60, sp / 31 * 1.5), fx = Math.cos(p.ang), fy = Math.sin(p.ang);
      // the water surface: only when rising toward it (or skimming), not when falling onto it
      if (p.vy <= 0 && p.y > -760 && p.y < 260) {
        for (var d = 0; d <= reach; d += 20) {
          if (Math.abs(p.y + fy * d) < 30) { startSlide(null, 0, p.vx + p.cvx >= 0 ? 1 : -1); return; }
        }
      }
      if (p.y > -5000) return;
      var hit = null;
      trailsNear(p.x - reach, p.y - reach, p.x + reach, p.y + reach, function (tr) {
        if (hit) return;
        var pts = tr.pts;
        for (var i = 0; i < pts.length; i += 1) {
          var px = pts[i][0], py = pts[i][1];
          if (Math.abs(px - p.x) > reach + TRAIL_W || Math.abs(py - p.y) > reach + TRAIL_W) continue;
          for (var dd = 0; dd <= reach; dd += 20) {
            var ex = p.x + fx * dd - px, ey = p.y + fy * dd - py;
            if (ex * ex + ey * ey < TRAIL_W * TRAIL_W) { hit = [tr, i]; return; }
          }
        }
      });
      if (hit) {
        var tr = hit[0], i = hit[1], a = tr.pts[Math.max(0, i - 1)], b = tr.pts[Math.min(tr.pts.length - 1, i + 1)];
        var dir = (b[0] - a[0]) * p.vx >= 0 ? 1 : -1;
        startSlide(tr, tr.len[i], dir);
      }
    }
    function crush(n) {
      var mult = game.dd > 0 ? 2 : 1, bonus = 150 * n * mult;
      addGold(bonus);
      rings.push({ x: p.x, r: 0, max: 520 + n * 90, life: 0, dur: 0.9 });
      rings.push({ x: p.x, r: 0, max: 320 + n * 60, life: -0.12, dur: 0.8 });
      shake = Math.max(shake, 12 + n * 3); punch(0.09 + n * 0.01, 0.3, '#c8fbff');
      popup(p.x, 0, hero().ult, '#7ff3ff', 30, { dy: -200, max: 2, rise: 22, amin: 420 });
      popup(p.x, 0, '+' + bonus, '#ffd34d', 26, { dy: -166, gold: true, max: 2, rise: 22, amin: 420 });
      sparks(p.x, 0, '#bff9ff', 40, 700);
      sfx.crush();
      for (var i = 0; i < creeps.length; i++) {
        var c = creeps[i];
        if (Math.abs(c.x - p.x) < 520 + n * 90 && c.y < 750 && c.stun <= 0) { c.stun = 3; c.follow = true; }
      }
    }

    function aiInput() {
      var k = {};
      if (p.inWater) {
        k.up = true;
        if (p.y > 750) ai.rising = true;
        if (p.y < 120 && p.vy > 0) ai.rising = false;
        var target = ai.rising ? -1.15 : 1.0;
        var d = angDiff(target, p.ang);
        if (d > 0.08) k.right = true; else if (d < -0.08) k.left = true;
      } else if (!p.slide) {
        var want = p.vy < 0 ? -0.6 : Math.atan2(p.vy, p.vx);
        var d2 = angDiff(want, p.ang);
        if (d2 > 0.08) k.right = true; else if (d2 < -0.08) k.left = true;
        ai.rising = false;
      }
      return k;
    }

    var curInp = {};
    function turnRate(speed) {
      // degrees per frame grows with speed, capped; converted to radians per second
      return clamp(speed / PXF / 2 + 2, 0, 10.5) * 31 * Math.PI / 180;
    }
    // Body animation: tail beat that speeds up with thrust and eases in and out, a bend into turns,
    // and springy squash/stretch + wobble when hitting the water.
    function animateBody(dt, inp) {
      var rot = (inp.right ? 1 : 0) - (inp.left ? 1 : 0);
      var swim = p.inWater && !p.slide && inp.up && !inp.down && p.stun <= 0;
      var amp = p.slide ? 0.55 : swim ? 1 : p.inWater ? 0.35 : 0.22;
      var freq = p.slide ? 24 : swim ? 12 + Math.min(p.sp, 1800) / 150 : p.inWater ? 4.5 : 3;
      p.tailAmp += (amp - p.tailAmp) * Math.min(1, dt * 6);
      p.tailPh += freq * dt;
      var bendT = p.slide || p.stun > 0 ? 0 : rot * (p.face || 1) * (p.inWater ? 1 : 0.55);
      p.bend += (bendT - p.bend) * Math.min(1, dt * 7);
      p.sqv += (-320 * p.sq - 16 * p.sqv) * dt; p.sq += p.sqv * dt;
      p.wobv += (-260 * p.wob - 9 * p.wobv) * dt; p.wob += p.wobv * dt;
      if (Math.abs(p.sq) < 0.002 && Math.abs(p.sqv) < 0.01) p.sq = p.sqv = 0;
      // flexible spine: the body lags behind the way the head turns, overshoots and springs back.
      // spK = a smooth curve (tail swung to one side), spS = an S-shaped whip from impacts.
      var dA = wrapAng(p.ang - p.pAng); p.pAng = p.ang;
      var fc = p.face || 1, om = dA / Math.max(dt, 1e-4);
      var limp = p.stun > 0;                       // stunned after a flop: floppy as a noodle
      var tu = TU();
      var kT = p.slide ? 0 : clamp(om * 0.045 * tu.turnLag * fc, -0.26 * Math.max(1, tu.turnLag), 0.26 * Math.max(1, tu.turnLag));
      var stiff = (limp ? 38 : p.inWater ? 95 : 75) * tu.stiffness, damp = (limp ? 3.2 : p.inWater ? 10 : 7) * tu.damping;
      p.spKv += (-(p.spK - kT) * stiff - p.spKv * damp) * dt; p.spK += p.spKv * dt;
      p.spSv += (-p.spS * stiff * 1.6 - p.spSv * damp * 0.8) * dt; p.spS += p.spSv * dt;
      p.spK = clamp(p.spK, -0.4, 0.4); p.spS = clamp(p.spS, -0.35, 0.35);
      // loose cloth and hair: they keep their direction when the body turns, then trail into the oncoming flow
      var spd0 = Math.hypot(p.vx, p.vy) + (p.inWater ? p.sp : 0);
      var fx = p.inWater ? -Math.cos(p.ang) * p.sp : -p.vx, fy = (p.inWater ? -Math.sin(p.ang) * p.sp : -p.vy) + (p.inWater ? -60 : 260);
      var ca = Math.cos(p.ang), sa = Math.sin(p.ang), lx = fx * ca + fy * sa, ly = (-fx * sa + fy * ca) * fc;
      var flowA = clamp(wrapAng(Math.atan2(-ly, -lx)), -1.5, 1.5) * clamp(Math.hypot(lx, ly) / 500, 0, 1);
      p.capeA -= dA * fc * tu.capeLag; p.hairA -= dA * fc * tu.hairLag;
      p.capeV += (-(p.capeA - flowA) * tu.capeStiff - p.capeV * tu.capeDamp) * dt; p.capeA += p.capeV * dt;
      p.hairV += (-(p.hairA - flowA * 0.8) * tu.hairStiff - p.hairV * tu.hairDamp) * dt; p.hairA += p.hairV * dt;
      p.capeA = clamp(p.capeA, -1.7, 1.7); p.hairA = clamp(p.hairA, -1.3, 1.3);
      p.windAmt = clamp(spd0 / 1400, 0.25, 1.3) * tu.flutter;
      if (p.cav > 0) {
        // a streak of bubbles dragged down behind a clean entry
        p.cav -= dt;
        if (p.inWater && Math.random() < dt * 90) {
          var bx = Math.cos(p.ang), by = Math.sin(p.ang), back = rand(20, 90);
          parts.push({ k: 'bubble', x: p.x - bx * back + rand(-10, 10), y: Math.max(6, p.y - by * back + rand(-10, 10)), vx: rand(-25, 25), vy: -rand(60, 160), life: 0, max: rand(0.6, 1.4), r: rand(2, 5) });
        }
      }
    }
    function updatePlayer(dt, inp) {
      curInp = inp;
      animateBody(dt, inp);
      var upEdge = !!inp.up && !p.prevUp; p.prevUp = !!inp.up;
      if (!inp.left && !inp.right) p.carousel = false;
      if (p.inWater || p.slide) { var fw = Math.cos(p.ang) >= 0 ? 1 : -1; p.face += clamp(fw - p.face, -6 * dt, 6 * dt); }
      if (p.slide) { updateSlide(dt, inp, upEdge); return; }
      var rot = (inp.right ? 1 : 0) - (inp.left ? 1 : 0);
      if (p.stun > 0) { p.stun -= dt; rot = 0; inp = {}; }
      p.rolling = !!inp.down;
      if (p.inWater) {
        var spd = p.sp;
        var tr = turnRate(spd) * (p.rolling ? 1 / 1.3 : 1);
        var da = rot * tr * dt;
        p.ang = wrapAng(p.ang + da);
        if (p.betweenJumps) p.waterTurn += Math.min(Math.abs(da), 20 * Math.PI / 180 * 31 * dt);
        // thrust (not while holding Down) up to the cap; drag always
        if (inp.up && !inp.down) {
          // the classic loop checks the cap before adding a full stroke, so it rides ~0.5px/frame above it on average
          if (p.sp < capSpeed() + 0.5 * PXF) p.sp += POWER * dt;
          var cl = Math.hypot(p.cvx, p.cvy);
          if (cl > POWER * dt) { var tk = 0.65 * POWER * dt; p.cvx -= p.cvx / cl * tk; p.cvy -= p.cvy / cl * tk; p.sp += tk; }
        }
        p.swimming = !!inp.up && !inp.down;
        p.sp = Math.max(0, p.sp - FRICTION * dt);
        var cm = Math.hypot(p.cvx, p.cvy);
        if (cm > 0) { var nm = Math.max(0, cm - FRICTION * dt); p.cvx *= nm / cm; p.cvy *= nm / cm; }
        var fx = Math.cos(p.ang), fy = Math.sin(p.ang);
        p.vx = fx * p.sp + p.cvx; p.vy = fy * p.sp + p.cvy + (p.sp < PXF ? 26 : 0);
        p.x += p.vx * dt; p.y += p.vy * dt;
        // Down underwater: roll. Rolling keeps the combo alive while you line up the next jump.
        if (p.rolling) p.roll += 9 * dt;
        else if (Math.abs(Math.sin(p.roll)) > 0.05) p.roll += 9 * dt;
        else p.roll = 0;
        if (p.y > SEABED - 40) {
          p.y = SEABED - 40;
          if (p.vy > 0 && state === 'play' && p.stun <= 0) {
            // slamming the seabed: dazed for a moment and every boost is gone
            p.cvx = p.vx / 4; p.cvy = -7 * PXF; p.sp = 0; p.stun = 40 / 31;
            game.boost = 0; game.slideBoost = 0;
            popup(p.x, p.y, 'BONK! Boost lost', '#ffb3a8', 24, { dy: -70, follow: true, max: 1.4 });
            shake = Math.max(shake, 12); sfx.flop();
            p.sq = -0.3; p.sqv = 0; p.wobv = (Math.random() < 0.5 ? -1 : 1) * 6; p.spSv += (Math.random() < 0.5 ? -1 : 1) * TU().impact * 2.4;
            for (var du = 0; du < 22; du++) parts.push({ k: 'spark', x: p.x + rand(-50, 50), y: SEABED - rand(0, 20), vx: rand(-160, 160), vy: -rand(30, 150), life: 0, max: rand(0.8, 1.6), r: rand(4, 9), c: 'rgba(214,190,130,0.55)' });
            bankCombo();
          } else if (p.vy > 0) { p.cvy = Math.min(p.cvy, 0); p.ang = wrapAng(p.ang - 0.5 * Math.sign(Math.sin(p.ang)) * dt); }
        }
        if (inp.down) { tryCatch(); if (p.slide) return; }
        if (p.y < 0 && p.vy < 0) leaveWater();
        if (Math.random() < Math.min(1, spd / 900) * dt * 40) {
          parts.push({ k: 'bubble', x: p.x - fx * 70 + rand(-8, 8), y: p.y - fy * 70 + rand(-8, 8), vx: rand(-20, 20), vy: -rand(30, 90), life: 0, max: rand(0.8, 1.8), r: rand(2, 5) });
        }
        if (game.sprintT > 0 && Math.random() < dt * 30) sparks(p.x - fx * 50, p.y - fy * 50, '#7ff3ff', 1, 80);
      } else {
        p.airTime += dt;
        if (p.glide > 0) p.glide -= dt; else p.vy += GRAV * dt;
        if (p.anchor) rot = 0;
        if (inp.down) {
          // Down in the air: corkscrew roll (one every ~0.9s). Also how you grab a star trail.
          p.roll += TAU / (28 / 31) * dt; p.rollT += dt;
          if (p.rollT >= 28 / 31) { p.rollT -= 28 / 31; if (state === 'play') { addTrick('cork'); sfx.flip(1); } }
          tryCatch();
          if (p.slide) return;
        } else {
          p.rollT = 0;
          if (Math.abs(Math.sin(p.roll)) > 0.05) p.roll += 10 * dt; else p.roll = Math.round(p.roll / Math.PI) * Math.PI;
        }
        if (rot) {
          var ar = Math.max(turnRate(speedNow()), 2.5 * 31 * Math.PI / 180) * (inp.down ? 1 / 1.3 : 1) * (game.haste > 0 ? 1.12 : 1);
          var d = rot * ar * dt;
          p.ang += d; p.spin += d;
          while (p.spin >= TAU) { p.spin -= TAU; flipDone(1); }
          while (p.spin <= -TAU) { p.spin += TAU; flipDone(-1); }
        }
        if (p.anchor) p.ang = Math.atan2(p.vy, p.vx);   // dropping like an anchor: nose follows the fall
        p.ang = wrapAng(p.ang);
        p.x += p.vx * dt; p.y += p.vy * dt;
        p.maxH = Math.max(p.maxH, -p.y);
        // height tricks
        while (p.sights < SIGHTS.length && p.maxH >= SIGHTS[p.sights].A) {
          var sg = SIGHTS[p.sights];
          if (state === 'play') { addTrick(null, { id: 'h' + p.sights, n: sg.name, v: sg.pts }); game.bestSight = Math.max(game.bestSight, p.sights); if (sg.fw) { fireworks = 5; fireworkT = 0; } }
          p.sights++;
        }
        p.labelT += dt;
        if (p.y > 0) enterWater();
      }
    }

    function updateWorld(dt) {
      updateLife(dt);
      // runes
      for (var i = 0; i < runes.length; i++) {
        var r = runes[i];
        if (Math.abs(r.x - p.x) > 4800) { spawnRune(r, p.x, p.vx >= 0 ? 1 : -1); continue; }
        var ry = r.y + Math.sin(t * 2 + r.ph) * 12;
        if (state === 'play' && Math.hypot(r.x - p.x, ry - p.y) < 80) {
          var info = RUNES[r.type];
          if (r.type === 'dd') game.dd = BUFF_DUR;
          else if (r.type === 'haste') game.haste = BUFF_DUR;
          else {
            var g = 200 + Math.round(game.time < ROUND / 2 ? 150 : 0);
            addGold(g);
            popup(r.x, ry, '+' + g, '#ffd34d', 28, { dy: 30, gold: true });
          }
          popup(r.x, ry, info.name + ' Rune', info.color, 26, { dy: -10, max: 1.6 });
          sparks(r.x, ry, info.color, 36, 420);
          sfx.rune(); game.runesGot++;
          spawnRune(r, p.x, p.vx >= 0 ? 1 : -1);
        }
      }
      // ley rings: underwater = speed burst, in the air = upward kick. Both: +1s, a little top speed.
      for (var hi = hoops.length - 1; hi >= 0; hi--) {
        var ho = hoops[hi];
        if (ho.hit) { ho.hit += dt; if (ho.hit > 0.5) hoops.splice(hi, 1); continue; }
        // like the original, rings live in a band of sky that wraps around you, so they are never lost
        if (ho.x - p.x > TRAIL_WRAP / 2) ho.x -= TRAIL_WRAP; else if (p.x - ho.x > TRAIL_WRAP / 2) ho.x += TRAIL_WRAP;
        var hy = ho.y + Math.sin(t * 1.5 + ho.ph) * 8;
        if (state === 'play' && !p.slide && Math.abs(ho.x - p.x) < 70 && Math.abs(hy - p.y) < 90) {
          ho.hit = 0.001;
          if (p.inWater) { p.sp += 12.5 * PXF; if (!p.betweenJumps) { p.betweenJumps = true; p.entryDir = Math.cos(p.ang) >= 0 ? 1 : -1; p.waterTurn = 0; } }
          else p.vy -= 17.5 * PXF;
          p.sinceJump = 0;
          game.boost += 0.5 * PXF;
          game.time += 1;
          addTrick('ring'); game.rings++;
          game.trailN = 12; game.trailT = 0;
          popup(ho.x, hy, '+1s', '#9dffe0', 22, { dy: -60, max: 1.3 });
          sparks(ho.x, hy, '#9dffe0', 26, 380);
          sfx.rune();
        }
      }
      game.ringT += dt;
      if (game.ringT >= 10) { game.ringT -= 10; addHoop(); }
      // creeps: brush past one underwater and it follows you; jump and you pull it out for a trick
      for (var j = 0; j < creeps.length; j++) {
        var c = creeps[j];
        if (Math.abs(c.x - p.x) > 3200 && !c.follow) { spawnCreep(c, p.x + (Math.random() < 0.5 ? -1 : 1) * rand(1600, 2600)); continue; }
        if (c.fly) {
          c.fly.vy += GRAV * dt; c.x += c.fly.vx * dt; c.y += c.fly.vy * dt;
          if (c.y > 0 && c.fly.vy > 0) { if (c.fly.vy > 300) splash(c.x, c.fly.vy, false); c.vx = (c.fly.vx < 0 ? -1 : 1) * rand(40, 110); c.fly = null; }
          continue;
        }
        if (c.stun > 0) { c.stun -= dt; c.y += 15 * dt; }
        else if (c.follow) {
          var tx = p.x - Math.cos(p.ang) * (110 + (j % 5) * 40), ty = p.y - Math.sin(p.ang) * (110 + (j % 5) * 40) + ((j % 3) - 1) * 50;
          var k = 1 - Math.exp(-3 * dt);
          if (Math.abs(tx - c.x) > 4) c.vx = Math.abs(c.vx) * (tx > c.x ? 1 : -1);
          c.x += (tx - c.x) * k; c.y += (ty - c.y) * k;
          if (!p.inWater && !p.slide && p.y < -50) c.follow = false;
          if (Math.abs(c.x - p.x) > 2500) c.follow = false;
        } else { c.x += c.vx * dt; c.y += Math.sin(t * 1.3 + c.ph) * 18 * dt; }
        c.y = clamp(c.y, 60, SEABED - 60);
        if (state === 'play' && p.inWater && !c.follow && Math.hypot(c.x - p.x, c.y - p.y) < 90) {
          c.follow = true;
          popup(c.x, c.y, 'Aggro!', c.dire ? '#ff8a6a' : '#b6ff7a', 16, { dy: -20, max: 0.9 });
          sfx.lasthit();
        }
      }
      // the courier flies across the low sky every so often; jump into it for a Courier Snipe
      if (state === 'play') {
        courierT -= dt;
        if (!courier && courierT <= 0) {
          var cd = Math.random() < 0.5 ? 1 : -1;
          courier = { x: p.x - cd * rand(1300, 1800), y: -rand(350, 1300), dir: cd, fall: false, vy: 0, spin: 0 };
        }
        if (courier) {
          var co = courier;
          if (co.fall) {
            co.vy += GRAV * dt; co.y += co.vy * dt; co.spin += 8 * dt;
            if (co.y > 0) { splash(co.x, 1100, true); courier = null; courierT = rand(18, 30); }
          } else {
            co.x += co.dir * 300 * dt; co.y += Math.sin(t * 2) * 20 * dt;
            if (Math.abs(co.x - p.x) > 3200) { courier = null; courierT = rand(15, 25); }
            else if (!p.inWater && Math.hypot(co.x - p.x, co.y - p.y) < 75) {
              co.fall = true; co.vy = -300;
              addTrick('courier');
              popup(co.x, co.y, 'COURIER SNIPED!', '#ffd34d', 26, { dy: -40, max: 1.6 });
              sparks(co.x, co.y, '#ffd34d', 30, 400); sfx.bray(); sfx.lasthit();
            }
          }
        }
        if (fireworks > 0) {
          fireworkT -= dt;
          if (fireworkT <= 0) {
            fireworkT = 0.1; fireworks--;
            var hue = Math.floor(rand(0, 360)), fx0 = p.x + rand(-500, 500), fy0 = p.y + rand(-350, 150);
            for (var fwi = 0; fwi < 46; fwi++) {
              var fa = rand(0, TAU), fs = rand(250, 520);
              parts.push({ k: 'spark', x: fx0, y: fy0, vx: Math.cos(fa) * fs + p.vx * 0.6, vy: Math.sin(fa) * fs + p.vy * 0.6, life: 0, max: rand(0.7, 1.3), r: rand(2.5, 5), c: 'hsl(' + (hue + Math.floor(rand(-20, 20))) + ',100%,65%)' });
            }
            sfx.pop();
          }
        }
      }
      // top-speed boost shows as a glow with sparkles around the hero
      var vb = game.boost / PXF;
      if (vb > 0 && Math.random() < Math.min(vb, 15) * 3.3 * dt) {
        parts.push({ k: 'burst', x: p.x + rand(-76, 76), y: p.y + rand(-76, 76), vx: 0, vy: 0, life: 0, max: 0.45, r: rand(10, 18), c: '#ffffff' });
      }
      // particles
      for (var kq = parts.length - 1; kq >= 0; kq--) {
        var q = parts[kq];
        q.life += dt;
        if (q.k === 'drop') {
          q.vy += GRAV * 0.5 * dt; q.x += q.vx * dt; q.y += q.vy * dt;
          if (q.y > 0 && q.vy > 0) q.life = q.max;
        } else if (q.k === 'note') {
          q.x += (q.vx + Math.sin(q.life * 5 + q.r) * 40) * dt; q.y += q.vy * dt;
        } else if (q.k === 'wind') {
          q.x += q.vx * dt; q.y += q.vy * dt;
        } else if (q.k === 'foam') {
          q.x += q.vx * dt; q.y = Math.min(q.y + q.vy * dt, 6); q.vx *= 0.92; q.vy = q.vy * 0.9 + 60 * dt;
        } else if (q.k === 'bubble') {
          q.x += q.vx * dt + Math.sin(q.life * 6 + q.r) * 10 * dt; q.y += q.vy * dt; q.vx *= 0.97;
          if (q.y < 4) q.life = q.max;
        } else {
          q.x += q.vx * dt; q.y += q.vy * dt; q.vx *= 0.94; q.vy *= 0.94;
        }
        if (q.life >= q.max) parts.splice(kq, 1);
      }
      if (parts.length > 900) parts.splice(0, parts.length - 900);
      if (Math.random() < dt * 6) {
        parts.push({ k: 'bubble', x: cam.x + rand(-900, 900), y: SEABED - rand(10, 60), vx: 0, vy: -rand(30, 70), life: 0, max: 12, r: rand(2, 4) });
      }
      for (var m = popups.length - 1; m >= 0; m--) {
        var pm = popups[m]; pm.life += dt; pm.lift += (pm.liftTo - pm.lift) * Math.min(1, dt * 14);
        if (pm.life > pm.max) popups.splice(m, 1);
      }
      for (var n = rings.length - 1; n >= 0; n--) { rings[n].life += dt; if (rings[n].life > rings[n].dur) rings.splice(n, 1); }
      for (var rp = ripples.length - 1; rp >= 0; rp--) { ripples[rp].life += dt; if (ripples[rp].life > ripples[rp].max) ripples.splice(rp, 1); }
      if (announcer.cur) { announcer.t += dt; if (announcer.t > 1.7) announcer.cur = null; }
      if (!announcer.cur && announcer.queue.length) { announcer.cur = announcer.queue.shift(); announcer.t = 0; sfx.announce(); }
      shake = Math.max(0, shake - 40 * dt);
    }

    function updateCam(dt) {
      // locked on the hero, fixed zoom (only stops at the seabed)
      // hard-locked like the original: the hero stays dead centre, the world scrolls around it
      cam.viewH = VIEW_H;
      cam.x = p.x;
      cam.y = Math.min(p.y, SEABED + 120 - VIEW_H / 2);
    }

    function update(dt) {
      t += dt;
      selPulse = Math.max(0, selPulse - dt * 4);
      if (state === 'play' && ((!focused && !autopilot) || paused)) return; // paused, or waiting for focus
      var steps = Math.ceil(dt / (1 / 120)), h = dt / steps;
      var inp = state === 'play' ? (game.ending ? {} : autopilot ? aiInput() : inputNow()) : state === 'title' ? aiInput() : {};
      // Siren Song: the world (and you) run slow, the round clock doesn't
      var real = dt;
      flashA = Math.max(0, flashA - real * 2.6);
      goldPulse = Math.max(0, goldPulse - real * 4); comboPulse = Math.max(0, comboPulse - real * 5);
      if (game) {
        var gd = game.gold - goldShown;
        goldShown = Math.abs(gd) < 1 ? game.gold : goldShown + gd * Math.min(1, real * 9);
        if (game.chain.total !== comboSeen) { if (game.chain.total > comboSeen) comboPulse = 1; comboSeen = game.chain.total; }
      }
      for (var cf = coinFly.length - 1; cf >= 0; cf--) {
        var co = coinFly[cf]; co.t += real;
        if (co.t < 0) continue;
        if (co.t < 0.22) { co.x += co.vx * real; co.y += co.vy * real; co.vy += 1400 * real; co.sx = co.x; co.sy = co.y; }
        else {
          var u = Math.min(1, (co.t - 0.22) / 0.38), e = u * u * (3 - 2 * u);
          co.x = co.sx + (48 - co.sx) * e; co.y = co.sy + (43 - co.sy) * e - Math.sin(u * Math.PI) * 60;
          if (u >= 1) { coinFly.splice(cf, 1); goldPulse = 1; sfx.tick(cf); }
        }
      }
      var sp0 = p ? Math.hypot(p.vx, p.vy) : 0;
      speedFx += (clamp((sp0 - 1500) / 1500, 0, 1) - speedFx) * Math.min(1, real * 4);
      // hit-stop: the world nearly freezes for a beat (the round clock keeps going)
      if (hitstop > 0) { hitstop = Math.max(0, hitstop - real); dt *= 0.06; h *= 0.06; }
      if (game.slow > 0) { game.slow = Math.max(0, game.slow - real); dt *= 0.45; h *= 0.45; }
      for (var s = 0; s < steps; s++) updatePlayer(h, inp);
      updateHook(dt);
      if (state === 'play') {
        game.elapsed += real;
        if (mode().id === 'freestyle') game.time -= real;
        game.dismount = Math.max(0, game.dismount - dt);
        game.sprintCD = Math.max(0, game.sprintCD - real);
        game.sprintT = Math.max(0, game.sprintT - dt);
        game.dd = Math.max(0, game.dd - dt);
        game.haste = Math.max(0, game.haste - dt);
        game.cdMsgT -= real;
        checkChallenges(real);
        game.topSpeed = Math.max(game.topSpeed, speedNow());
        // combo is banked after a second underwater without rolling
        if (p.inWater && p.betweenJumps && !p.rolling) {
          p.sinceJump += dt;
          if (p.sinceJump > COMBO_GAP) { bankCombo(); p.betweenJumps = false; }
        }
        if (game.time <= 0) {
          // the round only ends once the clock is out AND you are back in the water: a last jump counts
          game.time = 0;
          var wet = p.inWater && !p.slide;
          if (!wet && !game.overtime) { game.overtime = true; announce('FINAL JUMP!', '#7ff3ff'); }
          if (wet) {
            game.ending = true;            // splashed down: the round is over, no more jumping
            game.endDelay += dt;
            if (game.endDelay >= (game.finalH >= 0 ? 1.6 : 0)) { bankCombo(); endRound(); }
          }
        }
      } else if (state === 'results') endTimer += dt;
      // slide boost: tinted copies of the hero left hanging behind you; ring speed trail: a burst of white copies
      if (state === 'play' && game.slideBoost > 0) {
        game.ghostAcc += game.slideBoost * 31 * dt;
        if (game.ghostAcc >= 15) { game.ghostAcc = 0; addGhost('hsl(' + Math.floor(rand(0, 360)) + ',95%,60%)', p.slide ? -10 : 0); }
      }
      if (game.trailN > 0) { game.trailT -= dt; if (game.trailT <= 0) { game.trailT += 0.05; game.trailN--; addGhost('#ffffff', 0); } }
      for (var gi = ghosts.length - 1; gi >= 0; gi--) { ghosts[gi].life += dt; if (ghosts[gi].life > 0.55) ghostPool.push(ghosts.splice(gi, 1)[0].cv); }
      updateWorld(dt);
      updateCam(dt);
    }

    // ---------- drawing ----------
    var clouds = [], stars = [], isles = [];
    for (var ci = 0; ci < 30; ci++) clouds.push({ x: rand(0, 10000), y: -rand(180, 4200), s: rand(0.6, 1.8), seed: ci });
    for (var si = 0; si < 160; si++) stars.push({ x: rand(0, LW), y: rand(0, LH), r: rand(0.6, 2.2) });
    var ISLE_KINDS = ['palm', 'radiant', 'tower', 'palm', 'dire', 'tower', 'palm'];
    for (var ii = 0; ii < 7; ii++) isles.push({ x: ii * 1300 + rand(0, 600), w: rand(300, 700), h: rand(80, 240), kind: ISLE_KINDS[ii], team: ii < 3 });

    function skyAt(h) {
      if (h <= SKY[0][0]) return [SKY[0][1], SKY[0][2]];
      for (var i = 1; i < SKY.length; i++) {
        if (h < SKY[i][0]) { var a = SKY[i - 1], b = SKY[i], f = (h - a[0]) / (b[0] - a[0]); return [mix(a[1], b[1], f), mix(a[2], b[2], f)]; }
      }
      var l = SKY[SKY.length - 1]; return [l[1], l[2]];
    }
    function drawAurora(H) {
      var a = clamp(1 - Math.abs(H - 6600) / 1900, 0, 1);  // just above where the sky turns black
      if (a <= 0) return;
      var cols = ['80,255,170', '90,220,255', '190,120,255'];
      ctx.lineCap = 'round';
      for (var r = 0; r < 3; r++) {
        var base = LH * (0.2 + r * 0.17) + (H - 5000) * 0.03;
        ctx.strokeStyle = 'rgba(' + cols[r] + ',' + (a * 0.22).toFixed(3) + ')';
        for (var w = 0; w < 3; w++) {
          ctx.lineWidth = 50 - w * 14;
          ctx.beginPath();
          for (var x = -20; x <= LW + 20; x += 20) {
            var y = base + Math.sin(x * 0.006 + t * 0.6 + r * 2) * 40 + Math.sin(x * 0.017 - t * 0.9 + r) * 14;
            if (x === -20) ctx.moveTo(x, y); else ctx.lineTo(x, y);
          }
          ctx.stroke();
        }
      }
    }
    function planet(x, y, r, c1, c2, bands) {
      var g = ctx.createRadialGradient(x - r * 0.35, y - r * 0.35, r * 0.1, x, y, r);
      g.addColorStop(0, c1); g.addColorStop(1, c2);
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); ctx.fill();
      if (bands) {
        ctx.save(); ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); ctx.clip();
        ctx.fillStyle = bands;
        for (var b = -3; b <= 3; b++) ctx.fillRect(x - r, y + b * r * 0.28 - r * 0.05, r * 2, r * 0.1);
        ctx.restore();
      }
      // night side
      var sh = ctx.createLinearGradient(x - r, y - r, x + r, y + r);
      sh.addColorStop(0.45, 'rgba(0,0,10,0)'); sh.addColorStop(1, 'rgba(0,0,10,0.6)');
      ctx.fillStyle = sh; ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); ctx.fill();
    }
    function drawSpace(H) {
      // planets are part of the world: you fly past them at full speed. Sideways they keep their spot on screen.
      var s = LH / cam.viewH;
      for (var i = 0; i < SIGHTS.length; i++) {
        var o = SIGHTS[i];
        if (!o.obj) continue;
        var P = o.P, sy = LH / 2 + (-(P[0] - P[6] / 2) - cam.y) * s, sx = LW / 2 + P[1] * s, ext = P[2] * 2.2 * s;
        if (sy < -ext || sy > LH + ext) continue;
        ctx.save();
        var k = s * P[2] / P[3];
        ctx.translate(sx, sy); ctx.scale(k, k); ctx.translate(-P[4], -P[5]);
        var x = 0, y = 0;
        if (o.obj === 'moon') {
          var mg = ctx.createRadialGradient(x, y, 60, x, y, 180);
          mg.addColorStop(0, 'rgba(230,230,255,0.25)'); mg.addColorStop(1, 'rgba(230,230,255,0)');
          ctx.fillStyle = mg; ctx.beginPath(); ctx.arc(x, y, 180, 0, TAU); ctx.fill();
          planet(x, y, 85, '#f4f4f0', '#9a9aa8');
          ctx.fillStyle = 'rgba(90,90,110,0.35)';
          [[-25, -20, 16], [20, 10, 22], [-10, 35, 10], [35, -30, 9], [-40, 15, 8]].forEach(function (c) { ctx.beginPath(); ctx.arc(x + c[0], y + c[1], c[2], 0, TAU); ctx.fill(); });
        } else if (o.obj === 'twins') {
          var gg = ctx.createRadialGradient(x, y, 20, x, y, 120);
          gg.addColorStop(0, 'rgba(120,255,140,0.35)'); gg.addColorStop(1, 'rgba(120,255,140,0)');
          ctx.fillStyle = gg; ctx.beginPath(); ctx.arc(x, y, 120, 0, TAU); ctx.fill();
          planet(x, y, 55, '#c8ffb0', '#2f8a3a');
          var rx = x + 190, ry = y + 70;
          var rg2 = ctx.createRadialGradient(rx, ry, 20, rx, ry, 110);
          rg2.addColorStop(0, 'rgba(255,90,60,0.35)'); rg2.addColorStop(1, 'rgba(255,90,60,0)');
          ctx.fillStyle = rg2; ctx.beginPath(); ctx.arc(rx, ry, 110, 0, TAU); ctx.fill();
          planet(rx, ry, 45, '#ffb09a', '#7a1a12');
        } else if (o.obj === 'ringed') {
          ctx.strokeStyle = 'rgba(230,200,150,0.55)'; ctx.lineWidth = 14;
          ctx.beginPath(); ctx.ellipse(x, y, 210, 46, -0.35, Math.PI, TAU); ctx.stroke();
          planet(x, y, 115, '#f6deb0', '#a9783c', 'rgba(150,100,50,0.25)');
          ctx.strokeStyle = 'rgba(240,215,170,0.8)'; ctx.lineWidth = 14;
          ctx.beginPath(); ctx.ellipse(x, y, 210, 46, -0.35, 0, Math.PI); ctx.stroke();
        } else if (o.obj === 'red') {
          planet(x, y, 75, '#ff9a6a', '#8a2410');
          ctx.fillStyle = 'rgba(120,30,10,0.4)';
          ctx.beginPath(); ctx.ellipse(x - 15, y + 10, 30, 12, 0.3, 0, TAU); ctx.fill();
        } else if (o.obj === 'ice') {
          planet(x, y, 150, '#d8fbff', '#2a6f9a', 'rgba(60,140,190,0.25)');
        } else if (o.obj === 'nebula') {
          var cs2 = ['255,90,200', '120,90,255', '90,200,255'];
          for (var n = 0; n < 7; n++) {
            var nx = x + Math.cos(n * 2.1) * 180, ny = y + Math.sin(n * 1.7) * 110, nr = 160 + (n % 3) * 50;
            var ng = ctx.createRadialGradient(nx, ny, 0, nx, ny, nr);
            ng.addColorStop(0, 'rgba(' + cs2[n % 3] + ',0.28)'); ng.addColorStop(1, 'rgba(' + cs2[n % 3] + ',0)');
            ctx.fillStyle = ng; ctx.beginPath(); ctx.arc(nx, ny, nr, 0, TAU); ctx.fill();
          }
        } else if (o.obj === 'galaxy') {
          ctx.translate(x, y); ctx.rotate(t * 0.05); ctx.scale(1, 0.55);
          var core = ctx.createRadialGradient(0, 0, 0, 0, 0, 90);
          core.addColorStop(0, 'rgba(255,245,220,0.9)'); core.addColorStop(1, 'rgba(255,245,220,0)');
          ctx.fillStyle = core; ctx.beginPath(); ctx.arc(0, 0, 90, 0, TAU); ctx.fill();
          ctx.fillStyle = 'rgba(200,210,255,0.8)';
          for (var arm = 0; arm < 2; arm++) for (var q = 0; q < 70; q++) {
            var aa = arm * Math.PI + q * 0.09, rr2 = 20 + q * 3.2;
            ctx.beginPath(); ctx.arc(Math.cos(aa) * rr2, Math.sin(aa) * rr2, 2.5 - q * 0.02, 0, TAU); ctx.fill();
          }
        } else if (o.obj === 'shop') {
          drawShop(ctx);
        } else if (o.obj === 'void') {
          var vg = ctx.createRadialGradient(x, y, 30, x, y, 220);
          vg.addColorStop(0, 'rgba(0,0,0,1)'); vg.addColorStop(0.45, 'rgba(120,60,255,0.5)'); vg.addColorStop(1, 'rgba(120,60,255,0)');
          ctx.fillStyle = vg; ctx.beginPath(); ctx.arc(x, y, 220, 0, TAU); ctx.fill();
        }
        ctx.restore();
      }
    }
    // The Secret Shop fuel stop, floating at the end of the universe: canopy, two mana pumps, the shop, a neon sign.
    function drawShop(c) {
      var blink = 0.75 + 0.25 * Math.sin(t * 6);
      // asteroid it sits on
      c.fillStyle = '#3a3346';
      c.beginPath(); c.moveTo(-290, 120); c.quadraticCurveTo(-200, 230, 0, 240); c.quadraticCurveTo(220, 235, 290, 120); c.closePath(); c.fill();
      c.fillStyle = '#2a2433';
      [[-150, 170, 26], [60, 200, 20], [190, 150, 14]].forEach(function (k) { c.beginPath(); c.arc(k[0], k[1], k[2], 0, TAU); c.fill(); });
      c.fillStyle = '#5a5070'; c.fillRect(-290, 112, 580, 12);
      // shop building (right)
      c.fillStyle = '#4b2c5e'; c.fillRect(40, -10, 230, 122);
      c.fillStyle = '#7e4aa0'; c.fillRect(40, -24, 230, 18);
      c.fillStyle = 'rgba(140,240,255,' + (0.55 * blink + 0.2).toFixed(2) + ')'; c.fillRect(60, 20, 90, 60);
      c.fillStyle = '#2b1838'; c.fillRect(175, 30, 50, 82);
      c.fillStyle = '#ffd34d'; c.beginPath(); c.arc(215, 72, 4, 0, TAU); c.fill();
      // canopy on pillars (left)
      c.fillStyle = '#d9d2e6'; c.fillRect(-270, -60, 290, 26);
      c.fillStyle = '#7e4aa0'; c.fillRect(-270, -36, 290, 8);
      c.fillStyle = '#9b93ad'; c.fillRect(-250, -28, 14, 140); c.fillRect(-14, -28, 14, 140);
      c.fillStyle = 'rgba(255,255,230,0.18)';
      c.beginPath(); c.moveTo(-250, -28); c.lineTo(0, -28); c.lineTo(30, 112); c.lineTo(-280, 112); c.closePath(); c.fill();
      // two pumps: blue mana and green tango
      [[-190, '#3f8cff', 'MP'], [-90, '#5bd35b', 'HP']].forEach(function (pm) {
        c.fillStyle = '#e8e4f0'; c.fillRect(pm[0] - 26, 20, 52, 92);
        c.fillStyle = pm[1]; c.fillRect(pm[0] - 26, 20, 52, 20);
        c.fillStyle = '#1b1b24'; c.fillRect(pm[0] - 16, 48, 32, 22);
        c.fillStyle = pm[1]; c.font = '900 16px ' + FONT; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText(pm[2], pm[0], 60);
        c.strokeStyle = '#1b1b24'; c.lineWidth = 4;
        c.beginPath(); c.moveTo(pm[0] + 26, 40); c.quadraticCurveTo(pm[0] + 48, 70, pm[0] + 34, 96); c.stroke();
      });
      // neon sign on a pole
      c.fillStyle = '#9b93ad'; c.fillRect(150, -150, 10, 130);
      c.fillStyle = '#1b1024'; c.fillRect(60, -230, 200, 86);
      c.strokeStyle = 'rgba(255,90,220,' + blink.toFixed(2) + ')'; c.lineWidth = 5; c.strokeRect(66, -224, 188, 74);
      c.fillStyle = 'rgba(255,210,90,' + blink.toFixed(2) + ')';
      c.font = '900 30px ' + FONT; c.textAlign = 'center'; c.textBaseline = 'middle';
      c.fillText('SECRET', 160, -200); c.font = '900 22px ' + FONT; c.fillText('SHOP  · FUEL', 160, -170);
      // canopy price board
      c.fillStyle = '#ffd34d'; c.font = '900 18px ' + FONT; c.fillText('MANGO 65g · CLARITY 50g', -125, -47);
    }
    // distant island landmarks: palms, a Radiant Ancient tree, the Dire Ancient's spires, lane towers
    function drawLandmark(is, ix) {
      var top = -is.h * 0.92, c = ctx;
      if (is.kind === 'palm') {
        c.strokeStyle = '#3d6a77'; c.lineWidth = 8;
        c.beginPath(); c.moveTo(ix, top); c.quadraticCurveTo(ix + 10, top - 50, ix + 25, top - 90); c.stroke();
        c.fillStyle = '#3d6a77';
        for (var lf = 0; lf < 5; lf++) { c.beginPath(); c.ellipse(ix + 25, top - 90, 55, 12, lf * 0.63, 0, TAU); c.fill(); }
      } else if (is.kind === 'radiant') {
        var gl = c.createRadialGradient(ix, top - 130, 10, ix, top - 130, 190);
        gl.addColorStop(0, 'rgba(255,250,190,' + (0.35 + Math.sin(t * 1.5) * 0.08).toFixed(3) + ')'); gl.addColorStop(1, 'rgba(255,250,190,0)');
        c.fillStyle = gl; c.beginPath(); c.arc(ix, top - 130, 190, 0, TAU); c.fill();
        c.strokeStyle = '#5a6f6a'; c.lineWidth = 16; c.beginPath(); c.moveTo(ix, top + 4); c.quadraticCurveTo(ix - 10, top - 60, ix + 4, top - 110); c.stroke();
        c.lineWidth = 7; c.beginPath(); c.moveTo(ix, top - 70); c.lineTo(ix - 40, top - 120); c.moveTo(ix + 2, top - 90); c.lineTo(ix + 42, top - 135); c.stroke();
        c.fillStyle = '#6f9e8a';
        [[0, -150, 70], [-50, -125, 50], [50, -135, 52], [-20, -185, 45], [30, -180, 42]].forEach(function (b) { c.beginPath(); c.arc(ix + b[0], top + b[1], b[2], 0, TAU); c.fill(); });
        c.fillStyle = 'rgba(255,240,150,0.9)';
        for (var lt = 0; lt < 7; lt++) { var a = lt * 2.4 + t * 0.4; c.beginPath(); c.arc(ix + Math.cos(a) * 60, top - 150 + Math.sin(a * 1.3) * 40, 4, 0, TAU); c.fill(); }
      } else if (is.kind === 'dire') {
        var dg = c.createRadialGradient(ix, top - 100, 10, ix, top - 100, 180);
        dg.addColorStop(0, 'rgba(255,60,30,' + (0.32 + Math.sin(t * 2) * 0.08).toFixed(3) + ')'); dg.addColorStop(1, 'rgba(255,60,30,0)');
        c.fillStyle = dg; c.beginPath(); c.arc(ix, top - 100, 180, 0, TAU); c.fill();
        c.fillStyle = '#3e2d38';
        [[-50, 120, 22], [0, 200, 30], [45, 150, 24], [-20, 90, 16], [75, 95, 14]].forEach(function (sp) {
          c.beginPath(); c.moveTo(ix + sp[0] - sp[2], top + 4); c.lineTo(ix + sp[0] - sp[2] * 0.2, top - sp[1]); c.lineTo(ix + sp[0] + sp[2], top + 4); c.closePath(); c.fill();
        });
        c.fillStyle = 'rgba(255,90,50,0.85)'; c.beginPath(); c.arc(ix, top - 120, 9 + Math.sin(t * 3) * 2, 0, TAU); c.fill();
      } else if (is.kind === 'tower') {
        c.fillStyle = '#4a6a74';
        c.beginPath(); c.moveTo(ix - 30, top + 4); c.lineTo(ix - 20, top - 150); c.lineTo(ix + 20, top - 150); c.lineTo(ix + 30, top + 4); c.closePath(); c.fill();
        c.fillRect(ix - 30, top - 170, 60, 22);
        for (var cr = 0; cr < 3; cr++) c.fillRect(ix - 30 + cr * 24, top - 184, 12, 16);
        var col = is.team ? '255,240,160' : '255,80,50';
        var og = c.createRadialGradient(ix, top - 205, 2, ix, top - 205, 50);
        og.addColorStop(0, 'rgba(' + col + ',0.9)'); og.addColorStop(1, 'rgba(' + col + ',0)');
        c.fillStyle = og; c.beginPath(); c.arc(ix, top - 205, 50, 0, TAU); c.fill();
        c.fillStyle = 'rgba(' + col + ',1)'; c.beginPath(); c.arc(ix, top - 205 + Math.sin(t * 2) * 4, 9, 0, TAU); c.fill();
      }
    }
    // the flying courier: a winged donkey with a backpack full of items, crossing the low sky
    function drawCourier(c, k) {
      c.save(); c.translate(k.x, k.y);
      if (k.fall) c.rotate(k.spin); else c.scale(k.dir, 1);
      var fl = Math.sin(t * 14) * 0.9;
      c.lineCap = 'round'; c.lineJoin = 'round';
      // far wing
      c.fillStyle = '#d9dde6'; c.beginPath(); c.moveTo(-4, -14); c.quadraticCurveTo(-20, -40 - fl * 18, -42, -34 - fl * 22); c.quadraticCurveTo(-24, -20, -8, -10); c.closePath(); c.fill();
      // legs and tail
      c.strokeStyle = '#6b4a32'; c.lineWidth = 5;
      c.beginPath(); c.moveTo(-18, 10); c.lineTo(-22, 26); c.moveTo(-6, 12); c.lineTo(-4, 28); c.moveTo(14, 12); c.lineTo(16, 27); c.moveTo(24, 10); c.lineTo(28, 25); c.stroke();
      c.lineWidth = 3; c.beginPath(); c.moveTo(-30, -2); c.quadraticCurveTo(-42, 4, -40, 16); c.stroke();
      // body
      c.fillStyle = '#9a7454'; c.beginPath(); c.ellipse(0, 0, 32, 16, 0, 0, TAU); c.fill();
      c.strokeStyle = '#4a3020'; c.lineWidth = 2; c.stroke();
      c.fillStyle = '#c9a888'; c.beginPath(); c.ellipse(4, 8, 22, 7, 0, 0, TAU); c.fill();
      // backpack with items
      c.fillStyle = '#7a3a2a'; c.fillRect(-14, -26, 20, 16);
      c.fillStyle = '#3f8cff'; c.beginPath(); c.arc(-9, -28, 4, 0, TAU); c.fill();
      c.fillStyle = '#ffd34d'; c.beginPath(); c.arc(1, -29, 4, 0, TAU); c.fill();
      // head with big ears
      c.fillStyle = '#9a7454'; c.beginPath(); c.ellipse(36, -14, 13, 10, -0.4, 0, TAU); c.fill(); c.stroke();
      c.fillStyle = '#c9a888'; c.beginPath(); c.ellipse(46, -8, 7, 6, 0, 0, TAU); c.fill();
      c.fillStyle = '#9a7454'; c.beginPath(); c.ellipse(28, -32, 4, 12, -0.4, 0, TAU); c.ellipse(36, -32, 4, 12, 0.1, 0, TAU); c.fill();
      c.fillStyle = '#111'; c.beginPath(); c.arc(38, -17, 2, 0, TAU); c.fill();
      // near wing
      c.fillStyle = '#ffffff'; c.strokeStyle = '#a0a8b8'; c.lineWidth = 1.5;
      c.beginPath(); c.moveTo(2, -12); c.quadraticCurveTo(-10, -46 - fl * 20, -34, -44 - fl * 26); c.quadraticCurveTo(-14, -26, -2, -6); c.closePath(); c.fill(); c.stroke();
      c.restore();
    }
    function waveY(x) { return Math.sin(x * 0.008 + t * 1.6) * 7 + Math.sin(x * 0.021 - t * 2.3) * 4; }

    function drawCloud(c, x, y, s) {
      c.fillStyle = 'rgba(255,255,255,0.85)';
      c.beginPath();
      c.arc(x, y, 60 * s, 0, TAU); c.arc(x + 60 * s, y + 10 * s, 50 * s, 0, TAU);
      c.arc(x - 60 * s, y + 12 * s, 45 * s, 0, TAU); c.arc(x + 20 * s, y - 30 * s, 50 * s, 0, TAU);
      c.fill();
      c.fillStyle = 'rgba(200,220,240,0.5)';
      c.beginPath(); c.ellipse(x, y + 35 * s, 110 * s, 20 * s, 0, 0, TAU); c.fill();
    }

    // ---------- heroes ----------
    // Every hero is built on the same sleek, dolphin-like body: long and slim, symmetric about its line of
    // travel (+x), with one pointed snout right on that line. That makes it easy to read where you are
    // pointing when you line up an entry. Props trail along the axis instead of hanging off one side.
    function sleekPath(c, w, hh, nose) {
      nose = nose || 72;
      c.beginPath(); c.moveTo(nose, 0);
      c.bezierCurveTo(nose - 18, -hh * 0.75, 30, -hh, 4, -hh);
      c.bezierCurveTo(-26, -hh, -48, -hh * 0.45 + w * 0.4, -62, -3 + w);
      c.lineTo(-62, 3 + w);
      c.bezierCurveTo(-48, hh * 0.45 + w * 0.4, -26, hh * 0.95, 4, hh * 0.95);
      c.bezierCurveTo(30, hh * 0.95, nose - 18, hh * 0.7, nose, 0);
      c.closePath();
    }
    function sleekBody(c, w, hh, top, mid, belly, outline, nose) {
      var g = c.createLinearGradient(0, -hh, 0, hh);
      g.addColorStop(0, top); g.addColorStop(0.55, mid); g.addColorStop(1, belly);
      c.fillStyle = g; sleekPath(c, w, hh, nose); c.fill();
      c.strokeStyle = outline; c.lineWidth = 2.2; c.stroke();
    }
    function flukes(c, w, col, outline) {
      c.fillStyle = col;
      c.beginPath(); c.moveTo(-58, w);
      c.quadraticCurveTo(-72, -6 + w, -92, -22 + w * 1.4); c.quadraticCurveTo(-82, w, -92, 22 + w * 1.4);
      c.quadraticCurveTo(-72, 6 + w, -58, w); c.closePath(); c.fill();
      c.strokeStyle = outline; c.lineWidth = 2; c.stroke();
    }
    function dorsal(c, col, x, h) {
      c.fillStyle = col;
      c.beginPath(); c.moveTo(x + 14, -12); c.quadraticCurveTo(x - 2, -12 - h * 0.6, x - 14, -12 - h); c.quadraticCurveTo(x - 10, -16, x - 20, -11); c.closePath(); c.fill();
    }
    function eye(c, x, y, col, pupil) {
      c.fillStyle = col; c.beginPath(); c.ellipse(x, y, 4.2, 3.4, 0, 0, TAU); c.fill();
      c.fillStyle = pupil || '#111'; c.beginPath(); c.ellipse(x + 0.8, y, 1.4, 2.6, 0, 0, TAU); c.fill();
    }
    function speedLines(c, col) {
      c.strokeStyle = col; c.lineWidth = 3;
      for (var s = 0; s < 3; s++) { c.beginPath(); c.moveTo(-100 - s * 10, -12 + s * 12); c.lineTo(-140 - s * 16, -12 + s * 12); c.stroke(); }
    }
    function backOut(x) { var c = 1.9; x -= 1; return 1 + (c + 1) * x * x * x + c * x * x; }  // overshoot ease
    var heroAnim = null;   // set while drawing the player: { ph, amp, bend }
    function wag(swim, fast) {
      if (heroAnim) return Math.sin(heroAnim.ph * fast / 14) * 6 * heroAnim.amp + heroAnim.bend * 7;
      return Math.sin(t * (swim ? fast : 5)) * (swim ? 6 : 2.5);
    }

    function sheen(c, hh, nose) {
      // glossy highlight along the back
      c.strokeStyle = 'rgba(255,255,255,0.35)'; c.lineWidth = 3;
      c.beginPath(); c.moveTo((nose || 72) - 16, -hh * 0.35); c.bezierCurveTo(30, -hh * 0.8, -10, -hh * 0.8, -40, -hh * 0.4); c.stroke();
      c.strokeStyle = 'rgba(255,255,255,0.18)'; c.lineWidth = 6;
      c.beginPath(); c.moveTo(20, -hh * 0.62); c.lineTo(-20, -hh * 0.6); c.stroke();
    }
    function pectoral(c, w, col, outline, x) {
      x = x || 18;
      var f = Math.sin(t * 9) * 4;
      c.fillStyle = col;
      c.beginPath(); c.moveTo(x + 8, 8); c.quadraticCurveTo(x - 6, 20 + f, x - 18, 26 + f); c.quadraticCurveTo(x - 6, 14, x - 8, 9); c.closePath(); c.fill();
      c.strokeStyle = outline; c.lineWidth = 1.6; c.stroke();
    }

    function drawSlardar(c, swim, sprinting) {
      var w = wag(swim, 16);
      c.lineCap = 'round'; c.lineJoin = 'round';
      // trident carried along the spine, prongs leading the way on the line of travel
      c.strokeStyle = '#3e2612'; c.lineWidth = 5.5; c.beginPath(); c.moveTo(-42, -2); c.lineTo(86, -2); c.stroke();
      c.strokeStyle = '#7a5030'; c.lineWidth = 2.5; c.beginPath(); c.moveTo(-42, -3); c.lineTo(86, -3); c.stroke();
      P(c, 'slardar', 'tail', -60, 0, function () {
        flukes(c, w, '#17605f', '#0b3d3d');
        c.strokeStyle = 'rgba(11,61,61,0.6)'; c.lineWidth = 1.2;
        c.beginPath(); c.moveTo(-64, w); c.lineTo(-86, -16 + w * 1.4); c.moveTo(-64, w); c.lineTo(-86, 16 + w * 1.4); c.stroke();
      });
      // jagged back spikes with a lighter edge
      P(c, 'slardar', 'spikes', 0, -14, function () {
        c.fillStyle = '#0f5455'; c.beginPath();
        for (var i = 0; i < 6; i++) { var sx = 22 - i * 11; c.moveTo(sx + 5, -14 + i * 0.6); c.lineTo(sx - 9, -28 + i * 1.6); c.lineTo(sx - 4, -13 + i * 0.6); }
        c.fill();
        c.strokeStyle = '#4fd1c0'; c.lineWidth = 1; c.stroke();
      });
      sleekBody(c, w, 17, '#1d8582', '#36b3a3', '#c4f6e0', '#0b4646');
      // scale rows
      c.strokeStyle = 'rgba(8,60,60,0.4)'; c.lineWidth = 1.3;
      for (var r = 0; r < 2; r++) for (var j = 0; j < 7; j++) { c.beginPath(); c.arc(-40 + j * 10 + r * 5, -8 + r * 6, 4, 0.2, Math.PI - 0.2); c.stroke(); }
      // belly plates
      c.fillStyle = 'rgba(255,255,255,0.22)';
      for (var bb = 0; bb < 6; bb++) { c.beginPath(); c.ellipse(-30 + bb * 11, 12, 5, 2.4, 0, 0, TAU); c.fill(); }
      sheen(c, 17);
      P(c, 'slardar', 'fins', 16, 8, function () {
        pectoral(c, w, '#17605f', '#0b3d3d', 16);
      });
      // gold neck band with rivets
      c.strokeStyle = '#a9781f'; c.lineWidth = 5; c.beginPath(); c.moveTo(31, -15); c.quadraticCurveTo(26, 0, 31, 15); c.stroke();
      c.strokeStyle = '#f2c95a'; c.lineWidth = 2; c.beginPath(); c.moveTo(30, -14); c.quadraticCurveTo(25, 0, 30, 14); c.stroke();
      c.fillStyle = '#fff3c0'; [-9, 0, 9].forEach(function (y) { c.beginPath(); c.arc(28 + Math.abs(y) * 0.2, y, 1.2, 0, TAU); c.fill(); });
      P(c, 'slardar', 'head', 42, 0, function () {
        // gills
        c.strokeStyle = 'rgba(8,48,47,0.7)'; c.lineWidth = 1.4;
        for (var gl = 0; gl < 3; gl++) { c.beginPath(); c.moveTo(40 - gl * 4, -6); c.quadraticCurveTo(37 - gl * 4, 0, 40 - gl * 4, 6); c.stroke(); }
        // jaw, teeth and glowing eye
        c.strokeStyle = '#08302f'; c.lineWidth = 1.6; c.beginPath(); c.moveTo(70, 1); c.quadraticCurveTo(58, 5, 47, 4); c.stroke();
        c.fillStyle = '#fff'; c.beginPath(); for (var tt = 0; tt < 3; tt++) { c.moveTo(64 - tt * 5, 2.6); c.lineTo(62 - tt * 5, 6); c.lineTo(60 - tt * 5, 3.2); } c.fill();
        P(c, 'slardar', 'eye', 52, -5, function () {
          c.fillStyle = 'rgba(255,230,90,0.35)'; c.beginPath(); c.arc(52, -5, 7, 0, TAU); c.fill();
          eye(c, 52, -5, '#ffe866', '#1a1200');
          c.fillStyle = '#fff'; c.beginPath(); c.arc(51, -6.5, 1, 0, TAU); c.fill();
        });
        c.strokeStyle = '#08302f'; c.lineWidth = 2.4; c.beginPath(); c.moveTo(44, -11); c.lineTo(58, -8.5); c.stroke();
      });
      P(c, 'slardar', 'weapon', 86, -2, function () {
        // trident head out front, steel with highlights
        c.strokeStyle = '#9aa7ad'; c.fillStyle = '#d9e3e8'; c.lineWidth = 3.4;
        c.beginPath(); c.moveTo(86, -11); c.lineTo(86, 7); c.moveTo(86, -11); c.lineTo(98, -11); c.moveTo(86, 7); c.lineTo(98, 7); c.moveTo(84, -2); c.lineTo(106, -2); c.stroke();
        c.strokeStyle = '#eef6f8'; c.lineWidth = 1.2;
        c.beginPath(); c.moveTo(87, -12); c.lineTo(97, -12); c.moveTo(87, 6); c.lineTo(97, 6); c.moveTo(86, -3); c.lineTo(104, -3); c.stroke();
        c.beginPath(); c.moveTo(114, -2); c.lineTo(103, -7); c.lineTo(103, 3); c.closePath(); c.fill();
        c.beginPath(); c.moveTo(104, -11); c.lineTo(96, -15); c.lineTo(96, -7); c.closePath(); c.moveTo(104, 7); c.lineTo(96, 3); c.lineTo(96, 11); c.closePath(); c.fill();
      });
      if (sprinting) speedLines(c, 'rgba(127,243,255,0.7)');
    }
    function drawTide(c, swim, sprinting) {
      var w = wag(swim, 12);
      c.lineCap = 'round'; c.lineJoin = 'round';
      P(c, 'tidehunter', 'anchor', -44, 0, function () {
        // anchor towed behind on a chain, trailing along the line of travel
        c.strokeStyle = '#4c5158'; c.lineWidth = 2.5;
        for (var k = 0; k < 9; k++) { var cx = -44 - k * 8, cy = Math.sin(k * 0.6) * 2 + w * k / 9; c.beginPath(); c.ellipse(cx, cy, 4.5, 2.6, 0, 0, TAU); c.stroke(); }
        c.strokeStyle = '#5b6068'; c.lineWidth = 7; c.beginPath(); c.moveTo(-116, w); c.lineTo(-144, w); c.stroke();
        c.beginPath(); c.arc(-144, w, 14, Math.PI / 2, Math.PI * 1.5, false); c.stroke();
        c.strokeStyle = '#9aa0a8'; c.lineWidth = 2; c.beginPath(); c.moveTo(-116, w - 2); c.lineTo(-142, w - 2); c.stroke();
        c.fillStyle = '#5b6068'; c.beginPath();
        c.moveTo(-144, w - 14); c.lineTo(-133, w - 22); c.lineTo(-137, w - 9); c.moveTo(-144, w + 14); c.lineTo(-133, w + 22); c.lineTo(-137, w + 9); c.fill();
        c.lineWidth = 5; c.strokeStyle = '#5b6068'; c.beginPath(); c.moveTo(-118, w - 9); c.lineTo(-118, w + 9); c.stroke();
      });
      P(c, 'tidehunter', 'tail', -60, 0, function () {
        flukes(c, w, '#3f6a2e', '#22381a');
      });
      P(c, 'tidehunter', 'fins', 0, -18, function () {
        dorsal(c, '#3f6a2e', 0, 18);
        c.strokeStyle = '#22381a'; c.lineWidth = 1.6; c.beginPath(); c.moveTo(14, -12); c.quadraticCurveTo(-2, -23, -14, -30); c.stroke();
      });
      // the bulkiest of the bunch, but still a torpedo
      sleekBody(c, w, 21, '#4c7a35', '#6f9e4a', '#e2e8b0', '#22381a', 70);
      // warty texture and barnacle clusters
      c.fillStyle = 'rgba(40,70,25,0.35)';
      [[-30, -4], [-14, 2], [0, -6], [14, 0], [-44, -2], [-22, 8]].forEach(function (b) { c.beginPath(); c.arc(b[0], b[1], 2.6, 0, TAU); c.fill(); });
      [[-24, -14], [-10, -18], [6, -18], [-38, -9]].forEach(function (b) {
        c.fillStyle = '#d8d3b8'; c.beginPath(); c.arc(b[0], b[1], 3.8, 0, TAU); c.fill();
        c.fillStyle = '#8a846a'; c.beginPath(); c.arc(b[0], b[1], 1.4, 0, TAU); c.fill();
      });
      sheen(c, 21, 70);
      P(c, 'tidehunter', 'flippers', 14, 8, function () {
        pectoral(c, w, '#3f6a2e', '#22381a', 14);
      });
      // huge grin with teeth and tongue
      P(c, 'tidehunter', 'mouth', 52, 4, function () {
        c.fillStyle = '#3a1416';
        c.beginPath(); c.moveTo(68, 1); c.quadraticCurveTo(50, 4, 34, 2); c.quadraticCurveTo(50, 15, 66, 5); c.closePath(); c.fill();
        c.fillStyle = '#b8484e'; c.beginPath(); c.ellipse(48, 8, 7, 2.5, 0, 0, TAU); c.fill();
        c.fillStyle = '#fff'; c.beginPath(); for (var i = 0; i < 5; i++) { c.moveTo(64 - i * 6, 2.5); c.lineTo(62 - i * 6, 7); c.lineTo(60 - i * 6, 2.5); } c.fill();
      });
      P(c, 'tidehunter', 'eye', 49, -9, function () {
        eye(c, 49, -9, '#ffd34d');
        c.fillStyle = '#fff'; c.beginPath(); c.arc(48, -10.5, 1, 0, TAU); c.fill();
        c.strokeStyle = '#22381a'; c.lineWidth = 3.5; c.beginPath(); c.moveTo(41, -15); c.lineTo(56, -13); c.stroke();
      });
      // seaweed hair streaming back
      P(c, 'tidehunter', 'hair', 30, -18, function () {
        c.strokeStyle = '#2f8a4c'; c.lineWidth = 3.5;
        c.beginPath(); c.moveTo(24, -19); c.quadraticCurveTo(6, -27 + w, -16, -22); c.moveTo(32, -18); c.quadraticCurveTo(16, -32, -4, -29 + w); c.moveTo(38, -17); c.quadraticCurveTo(26, -28, 12, -30 + w); c.stroke();
      });
      if (sprinting) speedLines(c, 'rgba(127,243,255,0.6)');
    }
    // Ranger: an original heroine of the wild coasts. She swims in a streamlined dive, hands pressed together out front
    // (the hands are the aiming point), a teal-and-gold cape and big silver-lavender hair streaming back.
    function drawRanger(c, swim, sprinting) {
      var w = wag(swim, 11), flow = t * 8;
      var HA = heroAnim || {}, capeA = HA.cape || 0, hairA = HA.hair || 0, wind = HA.wind == null ? 1 : HA.wind;
      c.lineCap = 'round'; c.lineJoin = 'round';
      // cloth and hair hang off springs: each point swings about its root by more the further out it is
      function swing(pt, ox, oy, ang) {
        var cs0 = Math.cos(ang), sn0 = Math.sin(ang), dx = pt[0] - ox, dy = pt[1] - oy;
        return [ox + dx * cs0 - dy * sn0, oy + dx * sn0 + dy * cs0];
      }
      function capeAng(f) { return capeA * Math.pow(f, 1.3); }
      // cape: billows back from the shoulders over her back and past her feet, flapping harder the faster she goes
      var cape = [], capeLo = [];
      for (var k = 0; k <= 7; k++) {
        var fl = Math.sin(flow * (0.7 + wind * 0.5) - k * 0.85) * (1 + k * 1.2) * wind;
        var base = [30 - k * 14, -12 - k * 0.4 + fl + w * k * 0.15];
        cape.push(swing(base, 30, -8, capeAng(k / 7)));
        capeLo.push(swing([base[0] + 3, base[1] + 13 + k * 0.8 + Math.sin(flow * 1.2 - k) * 2 * wind], 30, -8, capeAng(k / 7)));
      }
      P(c, 'ranger', 'cape', 30, -8, function () {
        var cg = c.createLinearGradient(30, 0, -64, 0);
        cg.addColorStop(0, '#1f8f8a'); cg.addColorStop(1, '#2bb3a8');
        c.fillStyle = cg; c.strokeStyle = '#145a5a'; c.lineWidth = 1.8;
        c.beginPath(); c.moveTo(cape[0][0], cape[0][1]);
        for (var ck = 1; ck < cape.length; ck++) c.quadraticCurveTo((cape[ck - 1][0] + cape[ck][0]) / 2, cape[ck - 1][1] - 5, cape[ck][0], cape[ck][1]);
        var ct = cape[cape.length - 1], ca7 = capeAng(1);
        var tc = swing([ct[0] + 4, ct[1] + 10], ct[0], ct[1], ca7 * 0.3), te = swing([ct[0] + 14, ct[1] + 12], ct[0], ct[1], ca7 * 0.3);
        c.quadraticCurveTo(tc[0], tc[1], te[0], te[1]);
        for (var cb = cape.length - 2; cb >= 1; cb--) c.lineTo(capeLo[cb][0], capeLo[cb][1]);
        c.lineTo(28, -4); c.closePath(); c.fill(); c.stroke();
        c.strokeStyle = '#ffc85a'; c.lineWidth = 2;
        c.beginPath(); c.moveTo(ct[0] + 1, ct[1] + 1); c.quadraticCurveTo(tc[0], tc[1], te[0], te[1]); c.stroke();
      });
      // legs in a flutter kick, teal leggings and brown boots
      P(c, 'ranger', 'legs', -8, 0, function () {
        var kick = swim ? Math.sin(t * 14) * 4.5 : Math.sin(t * 3) * 1.5;
        [[-1, -2, 'legFar'], [1, 3, 'legNear']].forEach(function (lg) {
          var ky = kick * lg[0];
          P(c, 'ranger', lg[2], -8, lg[1], function () {
          c.strokeStyle = '#174c52'; c.lineWidth = 8.5;
          c.beginPath(); c.moveTo(-8, lg[1]); c.quadraticCurveTo(-28, lg[1] + ky * 0.5, -46, lg[1] + ky); c.stroke();
          c.strokeStyle = '#2a8f8f'; c.lineWidth = 6.5;
          c.beginPath(); c.moveTo(-8, lg[1]); c.quadraticCurveTo(-28, lg[1] + ky * 0.5, -46, lg[1] + ky); c.stroke();
          P(c, 'ranger', 'boots', -45, lg[1] + ky, function () {
            c.strokeStyle = '#5a3a24'; c.lineWidth = 8; c.beginPath(); c.moveTo(-45, lg[1] + ky); c.lineTo(-56, lg[1] + ky * 1.2); c.stroke();
          });
          });
        });
      });
      // torso: a fitted tunic, back up, a gently curved chest on the underside, gold trim and a belt
      P(c, 'ranger', 'torso', 12, 0, function () {
        var tg = c.createLinearGradient(0, -10, 0, 10);
        tg.addColorStop(0, '#46c9bd'); tg.addColorStop(1, '#22858a');
        c.fillStyle = tg; c.strokeStyle = '#174c52'; c.lineWidth = 2;
        c.beginPath();
        c.moveTo(-10, -6);
        c.bezierCurveTo(4, -10, 22, -10, 34, -7);          // back
        c.bezierCurveTo(38, -4, 38, 2, 33, 5);             // shoulder to collarbone
        c.bezierCurveTo(29, 11, 17, 12, 13, 7);            // chest
        c.bezierCurveTo(6, 6, -2, 7, -10, 6);              // waist
        c.closePath(); c.fill(); c.stroke();
        c.strokeStyle = 'rgba(255,255,255,0.3)'; c.lineWidth = 1.6; c.beginPath(); c.moveTo(30, 7); c.quadraticCurveTo(23, 10, 17, 7); c.stroke();
        c.strokeStyle = '#ffc85a'; c.lineWidth = 2; c.beginPath(); c.moveTo(34, -5); c.quadraticCurveTo(30, 3, 34, 5); c.stroke();
        P(c, 'ranger', 'belt', -6, 0, function () {
          c.fillStyle = '#5a3a24'; c.fillRect(-9, -6, 6, 12);
          c.fillStyle = '#ffc85a'; c.fillRect(-8, -2, 4, 4);
        });
      });
      // arms stretched forward, hands together: the point she dives along
      P(c, 'ranger', 'arms', 32, 0, function () {
        [[-3.2, '#e2b08e', '#d89a3a', 'armFar'], [3.2, '#f3c7a6', '#ffc85a', 'armNear']].forEach(function (am) {
          var y0 = am[0];
          P(c, 'ranger', am[3], 32, y0 - 1, function () {
          c.strokeStyle = '#a8705a'; c.lineWidth = 5.2;
          c.beginPath(); c.moveTo(32, y0 - 1); c.quadraticCurveTo(52, y0 * 0.9, 72, y0 * 0.45); c.stroke();
          c.strokeStyle = am[1]; c.lineWidth = 3.6;
          c.beginPath(); c.moveTo(32, y0 - 1); c.quadraticCurveTo(52, y0 * 0.9, 72, y0 * 0.45); c.stroke();
          P(c, 'ranger', 'bracers', 63, y0 * 0.6, function () {
            c.strokeStyle = am[2]; c.lineWidth = 5.4; c.beginPath(); c.moveTo(60, y0 * 0.65); c.lineTo(66, y0 * 0.55); c.stroke();
          });
          P(c, 'ranger', 'hands', 72, y0 * 0.4, function () {
            c.fillStyle = am[1]; c.strokeStyle = '#a8705a'; c.lineWidth = 1.1;
            c.beginPath(); c.ellipse(76, y0 * 0.35, 5, 2.4, 0, 0, TAU); c.fill(); c.stroke();
          });
          });
        });
      });
      // orange shoulder guard
      P(c, 'ranger', 'shoulder', 30, -8, function () {
        c.fillStyle = '#ff8a3d'; c.strokeStyle = '#a44d18'; c.lineWidth = 1.6;
        c.beginPath(); c.ellipse(30, -8, 8, 5.5, -0.3, 0, TAU); c.fill(); c.stroke();
        c.strokeStyle = '#ffd08a'; c.lineWidth = 1.2; c.beginPath(); c.arc(30, -9, 5, Math.PI * 1.1, Math.PI * 1.8); c.stroke();
      });
      // big wind-blown hair streaming back over the cape
      P(c, 'ranger', 'hair', 42, -18, function () {
        var hair = ['#7d73bd', '#a79de0', '#d9d2f7'];
        for (var hl = 0; hl < 3; hl++) {
          var top = [], ln = 4 - hl;
          for (var hk = 0; hk <= ln; hk++) top.push(swing([46 - hk * 11, -24 + hl * 3 + hk * 1.4 + Math.sin(flow * (0.6 + wind * 0.45) - hk * 0.85 + hl * 0.7) * (0.8 + hk * 1.1) * wind], 42, -18, hairA * Math.pow(hk / 4, 1.2)));
          c.fillStyle = hair[hl];
          c.beginPath(); c.moveTo(top[0][0], top[0][1]);
          for (var hq = 1; hq < top.length; hq++) c.quadraticCurveTo((top[hq - 1][0] + top[hq][0]) / 2, top[hq - 1][1] - 6, top[hq][0], top[hq][1]);
          var tip = top[top.length - 1], ha = hairA * Math.pow(ln / 4, 1.2);
          var h1 = swing([tip[0] + 10, tip[1] + 8 - hl], tip[0], tip[1], ha * 0.3), h2 = swing([tip[0] + 22, tip[1] + 5], tip[0], tip[1], ha * 0.3);
          var h3 = swing([16, -8 + hl * 2], 42, -18, hairA * 0.45);
          c.quadraticCurveTo(h1[0], h1[1], h2[0], h2[1]);
          c.quadraticCurveTo(h3[0], h3[1], 38, -10);
          c.closePath(); c.fill();
        }
        c.strokeStyle = 'rgba(255,255,255,0.45)'; c.lineWidth = 1.3;
        for (var hs = 0; hs < 3; hs++) {
          var s1 = swing([12, -24 + hs * 3 + Math.sin(flow - hs) * 2 * wind], 42, -18, hairA * 0.5), s2 = swing([-14 + hs * 6, -18 + hs * 4 + Math.sin(flow * 0.9 - 3 - hs) * 4 * wind], 42, -18, hairA * 0.95);
          c.beginPath(); c.moveTo(38, -21 + hs * 3); c.quadraticCurveTo(s1[0], s1[1], s2[0], s2[1]); c.stroke();
        }
      });
      // head, tucked between the arms and looking ahead; goggles up on the forehead, one big eye
      P(c, 'ranger', 'head', 42, -6, function () {
        c.fillStyle = '#f7d2b4'; c.strokeStyle = '#a8705a'; c.lineWidth = 1.6;
        c.beginPath(); c.arc(45, -11, 10.5, 0, TAU); c.fill(); c.stroke();
        P(c, 'ranger', 'bangs', 44, -14, function () {
          c.fillStyle = '#a79de0'; c.beginPath(); c.arc(43, -17, 9.5, Math.PI * 0.95, Math.PI * 2.05); c.fill();
          c.fillStyle = '#d9d2f7'; c.beginPath(); c.moveTo(48, -21); c.quadraticCurveTo(56, -19, 55, -13); c.quadraticCurveTo(51, -17, 45, -18); c.closePath(); c.fill();
        });
        P(c, 'ranger', 'goggles', 44, -20, function () {
          c.strokeStyle = '#3a2a1e'; c.lineWidth = 3; c.beginPath(); c.moveTo(34, -18); c.lineTo(53, -21); c.stroke();
          c.fillStyle = '#9fe6ff'; c.strokeStyle = '#3a2a1e'; c.lineWidth = 1.5;
          c.beginPath(); c.ellipse(48, -21, 4, 3, -0.2, 0, TAU); c.fill(); c.stroke();
          c.beginPath(); c.ellipse(40, -20, 4, 3, -0.2, 0, TAU); c.fill(); c.stroke();
        });
        P(c, 'ranger', 'eye', 50, -10, function () {
          c.fillStyle = '#ffffff'; c.beginPath(); c.ellipse(50, -10, 4.2, 5, 0, 0, TAU); c.fill();
          c.fillStyle = '#2b8f8a'; c.beginPath(); c.ellipse(51, -9.5, 3, 3.8, 0, 0, TAU); c.fill();
          c.fillStyle = '#10302f'; c.beginPath(); c.ellipse(51.4, -9.3, 1.6, 2.2, 0, 0, TAU); c.fill();
          c.fillStyle = '#ffffff'; c.beginPath(); c.arc(50.2, -11.2, 1.2, 0, TAU); c.fill();
        });
        P(c, 'ranger', 'brow', 50, -15, function () {
          c.strokeStyle = '#3a2a1e'; c.lineWidth = 1.6; c.beginPath(); c.moveTo(46, -15); c.quadraticCurveTo(50, -16.5, 54.5, -14.5); c.stroke();
        });
        P(c, 'ranger', 'cheeks', 48, -4.5, function () {
          c.fillStyle = 'rgba(255,120,120,0.4)'; c.beginPath(); c.ellipse(48, -4.5, 3.2, 1.8, 0, 0, TAU); c.fill();
        });
        P(c, 'ranger', 'mouth', 54, -3.5, function () {
          c.strokeStyle = '#a8584a'; c.lineWidth = 1.4; c.beginPath(); c.moveTo(52, -3.5); c.quadraticCurveTo(54.5, -2, 56, -4); c.stroke();
        });
      });
      if (sprinting) speedLines(c, 'rgba(255,255,255,0.85)');
    }
    function drawNaga(c, swim, sprinting) {
      var w = wag(swim, 12) * 1.3;
      c.lineCap = 'round'; c.lineJoin = 'round';
      // serpent tail tapering straight back, with scale bands
      P(c, 'naga', 'tail', -90, 0, function () {
        c.fillStyle = '#1f6b5e';
        c.beginPath(); c.moveTo(-90, w); c.quadraticCurveTo(-100, -6 + w, -114, -16 + w); c.lineTo(-104, w); c.lineTo(-114, 16 + w); c.quadraticCurveTo(-100, 6 + w, -90, w); c.closePath(); c.fill();
      });
      var tg = c.createLinearGradient(0, -13, 0, 13);
      tg.addColorStop(0, '#1f7a68'); tg.addColorStop(0.6, '#2f9a84'); tg.addColorStop(1, '#bfe9d2');
      c.fillStyle = tg; c.strokeStyle = '#174f45'; c.lineWidth = 2.2;
      c.beginPath(); c.moveTo(10, -13); c.bezierCurveTo(-30, -12, -60, -6 + w, -92, w); c.bezierCurveTo(-60, 6 + w, -30, 13, 10, 13); c.closePath(); c.fill(); c.stroke();
      c.strokeStyle = 'rgba(23,79,69,0.5)'; c.lineWidth = 1.2;
      for (var k = 0; k < 7; k++) { var x = -4 - k * 11, hy = 12 - k * 1.3, ww = w * (k / 7); c.beginPath(); c.moveTo(x, -hy + ww); c.quadraticCurveTo(x - 5, ww, x, hy + ww); c.stroke(); }
      // torso and head on the axis
      sleekBody(c, 0, 14, '#3f9c8a', '#5fb8a6', '#d5f4e8', '#1f6b5e', 70);
      sheen(c, 14, 70);
      // gold armor
      P(c, 'naga', 'armor', 26, 2, function () {
        c.fillStyle = '#d6a73e'; c.beginPath(); c.ellipse(26, 2, 6, 10, 0, 0, TAU); c.fill();
        c.fillStyle = '#f5d27a'; c.beginPath(); c.ellipse(25, 0, 2.5, 6, 0, 0, TAU); c.fill();
        c.strokeStyle = '#8a6418'; c.lineWidth = 1.5; c.beginPath(); c.ellipse(26, 2, 6, 10, 0, 0, TAU); c.stroke();
      });
      // flowing red hair along the top
      P(c, 'naga', 'hair', 40, -8, function () {
        var hg = c.createLinearGradient(60, 0, -14, 0);
        hg.addColorStop(0, '#e0453a'); hg.addColorStop(1, '#8e1f1b');
        c.fillStyle = hg;
        c.beginPath(); c.moveTo(62, -8); c.quadraticCurveTo(36, -26, -2, -19 + w * 0.4); c.quadraticCurveTo(-18, -16, -24, -10 + w * 0.6);
        c.quadraticCurveTo(-4, -10, 10, -9); c.quadraticCurveTo(28, -2, 48, -6); c.closePath(); c.fill();
        c.strokeStyle = 'rgba(255,180,150,0.6)'; c.lineWidth = 1.4; c.beginPath(); c.moveTo(56, -11); c.quadraticCurveTo(30, -20, 0, -16 + w * 0.4); c.stroke();
      });
      // face
      P(c, 'naga', 'eye', 55, -4, function () {
        eye(c, 55, -4, '#ffe866', '#3a2a00');
      });
      c.strokeStyle = '#1f6b5e'; c.lineWidth = 1.4; c.beginPath(); c.moveTo(70, 1); c.quadraticCurveTo(64, 3, 58, 3); c.stroke();
      // two swords held forward, close to the line of travel
      P(c, 'naga', 'weapon', 42, 0, function () {
        [[-3, -4], [5, 6]].forEach(function (sw) {
          c.strokeStyle = '#9aa7ad'; c.lineWidth = 3.6; c.beginPath(); c.moveTo(42, sw[0]); c.lineTo(102, sw[1] - 1); c.stroke();
          c.strokeStyle = '#f2f7fa'; c.lineWidth = 1.2; c.beginPath(); c.moveTo(44, sw[0] - 1); c.lineTo(100, sw[1] - 2); c.stroke();
        });
        c.strokeStyle = '#d6a73e'; c.lineWidth = 4;
        c.beginPath(); c.moveTo(42, -9); c.lineTo(42, 3); c.moveTo(42, -1); c.lineTo(42, 11); c.stroke();
      });
      if (sprinting) speedLines(c, 'rgba(127,243,255,0.6)');
    }
    // Techies: three goblins riding a torpedo-shaped bomb with a lit fuse. Absolutely not a sea creature.
    function drawTechies(c, swim, sprinting) {
      var w = wag(swim, 14) * 0.4;
      c.lineCap = 'round'; c.lineJoin = 'round';
      // exhaust / propeller wash
      P(c, 'techies', 'exhaust', -66, 0, function () {
        if (swim) {
          for (var e = 0; e < 3; e++) {
            var fl = 10 + Math.sin(t * 30 + e) * 5;
            c.fillStyle = e === 0 ? 'rgba(255,170,60,0.8)' : 'rgba(255,230,120,0.7)';
            c.beginPath(); c.moveTo(-66, -5 + e * 5); c.lineTo(-80 - fl, e * 2 - 2); c.lineTo(-66, -1 + e * 5); c.closePath(); c.fill();
          }
        }
      });
      // tail fins
      P(c, 'techies', 'fins', -50, 0, function () {
        c.fillStyle = '#7a2a22'; c.strokeStyle = '#3a120e'; c.lineWidth = 2;
        c.beginPath(); c.moveTo(-50, -10); c.lineTo(-72, -24 + w); c.lineTo(-66, -4); c.closePath(); c.fill(); c.stroke();
        c.beginPath(); c.moveTo(-50, 10); c.lineTo(-72, 24 + w); c.lineTo(-66, 4); c.closePath(); c.fill(); c.stroke();
      });
      // the bomb: riveted steel torpedo with a red nose and warning stripes
      var g = c.createLinearGradient(0, -16, 0, 16);
      g.addColorStop(0, '#5d6470'); g.addColorStop(0.45, '#9aa3ad'); g.addColorStop(1, '#3c4048');
      c.fillStyle = g; sleekPath(c, 0, 16, 76); c.fill();
      c.strokeStyle = '#1e2126'; c.lineWidth = 2.2; c.stroke();
      c.save(); sleekPath(c, 0, 16, 76); c.clip();
      c.fillStyle = '#c8322a'; c.fillRect(50, -20, 40, 40);
      c.fillStyle = '#f2c230'; for (var st = 0; st < 4; st++) { c.beginPath(); c.moveTo(-20 + st * 9, -20); c.lineTo(-14 + st * 9, -20); c.lineTo(-24 + st * 9, 20); c.lineTo(-30 + st * 9, 20); c.closePath(); c.fill(); }
      c.restore();
      c.fillStyle = '#d7dde3'; for (var rv = 0; rv < 6; rv++) { c.beginPath(); c.arc(-40 + rv * 14, 9, 1.3, 0, TAU); c.fill(); }
      c.strokeStyle = '#1e2126'; c.lineWidth = 1.4; c.beginPath(); c.moveTo(50, -13); c.quadraticCurveTo(46, 0, 50, 13); c.stroke();
      sheen(c, 16, 76);
      // skull warning decal
      c.fillStyle = '#f4efe2'; c.beginPath(); c.arc(16, 2, 5, 0, TAU); c.fill(); c.fillRect(13.5, 5, 5, 3.5);
      c.fillStyle = '#1e2126'; c.beginPath(); c.arc(14.2, 1.5, 1.4, 0, TAU); c.arc(17.8, 1.5, 1.4, 0, TAU); c.fill();
      // lit fuse at the back with a fizzing spark
      P(c, 'techies', 'fuse', -40, -12, function () {
        c.strokeStyle = '#3a2a1a'; c.lineWidth = 2; c.beginPath(); c.moveTo(-40, -12); c.quadraticCurveTo(-48, -24, -40, -30); c.stroke();
        var sp = 3 + Math.sin(t * 40) * 1.5;
        c.fillStyle = '#ffe36a'; c.beginPath(); c.arc(-40, -30, sp, 0, TAU); c.fill();
        c.fillStyle = '#ff8a2a'; c.beginPath(); c.arc(-40, -30, sp * 0.5, 0, TAU); c.fill();
      });
      // three goblins riding on top (Squee, Spleen and Spoon), hunched down against the spray
      P(c, 'techies', 'goblins', 4, -14, function () {
        [[-14, '#7c9a3a', '#b5532a'], [4, '#86a742', '#3d6aa8'], [22, '#7c9a3a', '#c8a032']].forEach(function (gb, i) {
          var x = gb[0], bob = Math.sin(t * 8 + i * 1.7) * 1.2;
          c.fillStyle = gb[2]; c.beginPath(); c.ellipse(x, -18 + bob, 6, 5, 0, 0, TAU); c.fill();
          var gh = partScale('techies', 'heads'); c.save(); c.translate(x + 4, -21 + bob); c.scale(gh, gh); c.translate(-(x + 4), -(-21 + bob));
          c.fillStyle = gb[1]; c.beginPath(); c.arc(x + 4, -25 + bob, 5.2, 0, TAU); c.fill();
          c.beginPath(); c.moveTo(x + 1, -27 + bob); c.lineTo(x - 7, -34 + bob); c.lineTo(x + 2, -30 + bob); c.closePath(); c.fill();
          c.fillStyle = '#2b3a4a'; c.beginPath(); c.ellipse(x + 6, -26 + bob, 3.6, 2.4, 0, 0, TAU); c.fill();
          c.fillStyle = 'rgba(160,220,255,0.9)'; c.beginPath(); c.ellipse(x + 6.5, -26.3 + bob, 2.2, 1.3, 0, 0, TAU); c.fill();
          c.fillStyle = '#5a3a1e'; c.beginPath(); c.ellipse(x + 3, -29.5 + bob, 5.5, 2, 0, Math.PI, TAU); c.fill();
          c.restore();
        });
      });
      if (sprinting) speedLines(c, 'rgba(255,200,90,0.7)');
    }
    // Pudge: the Butcher, sitting on an inflatable pool-toy dolphin, hook over his shoulder.
    function drawPudge(c, swim, sprinting) {
      var w = wag(swim, 10);
      c.lineCap = 'round'; c.lineJoin = 'round';
      // pink inflatable dolphin: the readable, sleek part
      P(c, 'pudge', 'tail', -58, 0, function () {
        c.fillStyle = '#ff7fb4';
        c.beginPath(); c.moveTo(-58, w); c.quadraticCurveTo(-72, -6 + w, -90, -20 + w * 1.4); c.quadraticCurveTo(-80, w, -90, 20 + w * 1.4); c.quadraticCurveTo(-72, 6 + w, -58, w); c.closePath(); c.fill();
        c.strokeStyle = '#b8406f'; c.lineWidth = 2; c.stroke();
      });
      var g = c.createLinearGradient(0, -17, 0, 17);
      g.addColorStop(0, '#ff9ccb'); g.addColorStop(0.5, '#ff7fb4'); g.addColorStop(1, '#ffd2e6');
      c.fillStyle = g; sleekPath(c, w, 17, 74); c.fill();
      c.strokeStyle = '#b8406f'; c.lineWidth = 2.2; c.stroke();
      // inflatable seams, valve and shiny vinyl highlights
      c.strokeStyle = 'rgba(184,64,111,0.5)'; c.lineWidth = 1.3;
      c.beginPath(); c.moveTo(70, 0); c.bezierCurveTo(40, 3, -20, 3, -60, w); c.stroke();
      c.fillStyle = '#fff'; c.beginPath(); c.arc(-30, 9, 2.2, 0, TAU); c.fill();
      c.strokeStyle = 'rgba(255,255,255,0.75)'; c.lineWidth = 3.5;
      c.beginPath(); c.moveTo(60, -7); c.quadraticCurveTo(40, -14, 14, -14); c.stroke();
      c.beginPath(); c.moveTo(-14, -12); c.lineTo(-30, -10); c.stroke();
      // toy's painted smile and eye
      c.strokeStyle = '#8a2a52'; c.lineWidth = 1.4; c.beginPath(); c.moveTo(72, 1); c.quadraticCurveTo(62, 6, 54, 3); c.stroke();
      c.fillStyle = '#2a0a18'; c.beginPath(); c.arc(56, -5, 2.6, 0, TAU); c.fill();
      c.fillStyle = '#fff'; c.beginPath(); c.arc(55.3, -5.8, 0.9, 0, TAU); c.fill();
      // Pudge, hunched on top: stitched belly, cleaver arm, hook over the shoulder
      var bob = Math.sin(t * 6) * 1.2;
      P(c, 'pudge', 'rider', 4, -12, function () {
        P(c, 'pudge', 'hook', -6, -30, function () {
          c.strokeStyle = '#4b4f55'; c.lineWidth = 2;
          c.beginPath(); c.moveTo(-6, -30 + bob); c.quadraticCurveTo(-28, -34, -44, -26); c.stroke();
          c.strokeStyle = '#9aa1aa'; c.lineWidth = 3; c.beginPath(); c.arc(-48, -22, 6, -Math.PI * 0.2, Math.PI * 1.1); c.stroke();
        });
        P(c, 'pudge', 'belly', 4, -13, function () {
          var pg = c.createRadialGradient(4, -26 + bob, 2, 6, -22 + bob, 18);
          pg.addColorStop(0, '#e9b6a0'); pg.addColorStop(1, '#a8705e');
          c.fillStyle = pg; c.beginPath(); c.ellipse(4, -24 + bob, 17, 13, -0.1, 0, TAU); c.fill();
          c.strokeStyle = '#6a3f33'; c.lineWidth = 1.6; c.stroke();
          c.strokeStyle = '#5a2a22'; c.lineWidth = 1.2;
          c.beginPath(); c.moveTo(-2, -32 + bob); c.lineTo(8, -16 + bob); for (var k = 0; k < 4; k++) { c.moveTo(-1 + k * 2.6 - 3, -29 + k * 3.6 + bob); c.lineTo(-1 + k * 2.6 + 3, -30 + k * 3.6 + bob); } c.stroke();
          c.fillStyle = '#6b6f3a'; c.beginPath(); c.ellipse(-8, -18 + bob, 8, 5, 0.3, 0, TAU); c.fill();
        });
        // head
        P(c, 'pudge', 'head', 16, -28, function () {
          c.fillStyle = '#c99079'; c.beginPath(); c.arc(20, -33 + bob, 8, 0, TAU); c.fill();
          c.strokeStyle = '#6a3f33'; c.lineWidth = 1.4; c.stroke();
          c.fillStyle = '#fff'; c.beginPath(); c.moveTo(24, -30 + bob); c.lineTo(26, -26 + bob); c.lineTo(27, -30 + bob); c.fill();
          c.fillStyle = '#ffd34d'; c.beginPath(); c.arc(24, -35 + bob, 1.6, 0, TAU); c.fill();
        });
        // cleaver held forward
        P(c, 'pudge', 'weapon', 16, -20, function () {
          c.strokeStyle = '#a8705e'; c.lineWidth = 5; c.beginPath(); c.moveTo(16, -20 + bob); c.lineTo(30, -16 + bob); c.stroke();
          c.fillStyle = '#c6ccd3'; c.beginPath(); c.moveTo(30, -24 + bob); c.lineTo(42, -24 + bob); c.lineTo(42, -12 + bob); c.lineTo(30, -14 + bob); c.closePath(); c.fill();
          c.strokeStyle = '#6d747c'; c.lineWidth = 1.2; c.stroke();
        });
      });
      if (sprinting) speedLines(c, 'rgba(160,255,120,0.6)');
    }
    var HEROES = [
      { id: 'slardar', name: 'Slardar', ability: 'Guardian Sprint', ult: 'SLITHEREEN CRUSH!', color: '#36b3a3', tag: 'The Slithereen Guard goes for gold', draw: function (c, a, b) { drawSlardar(c, a, b); },
        parts: [['head', 'Head'], ['eye', 'Eye'], ['weapon', 'Trident head'], ['spikes', 'Back spikes'], ['fins', 'Fins'], ['tail', 'Tail']] },
      { id: 'techies', name: 'Techies', ability: 'Blast Off', ult: 'PROXIMITY MINES!', color: '#c8a032', tag: 'Squee, Spleen and Spoon go for a swim. On a bomb.', draw: drawTechies,
        parts: [['goblins', 'Goblins'], ['heads', 'Goblin heads'], ['fuse', 'Fuse'], ['fins', 'Fins'], ['exhaust', 'Exhaust']] },
      { id: 'tidehunter', name: 'Tidehunter', ability: 'Anchor Drop', ult: 'RAVAGE!', color: '#6f9e4a', tag: 'The Leviathan wants that gold', draw: drawTide,
        parts: [['eye', 'Eye'], ['mouth', 'Mouth'], ['hair', 'Seaweed hair'], ['fins', 'Back fin'], ['flippers', 'Flippers'], ['tail', 'Tail'], ['anchor', 'Anchor']] },
      { id: 'pudge', name: 'Pudge', ability: 'Meat Hook', ult: 'DISMEMBER!', color: '#ff7fb4', tag: 'Fresh meat... on a pool float!', draw: drawPudge,
        parts: [['rider', 'Pudge (whole)'], ['head', 'Head'], ['belly', 'Belly'], ['weapon', 'Cleaver'], ['hook', 'Hook'], ['tail', 'Float tail']] },
      { id: 'naga', name: 'Naga Siren', ability: 'Siren Song', ult: 'SONG OF THE SIREN!', color: '#2f9a84', tag: 'The Slithereen royal guard dives in', draw: drawNaga,
        parts: [['eye', 'Eye'], ['hair', 'Hair'], ['armor', 'Armor'], ['weapon', 'Swords'], ['tail', 'Tail fin']] },
      { id: 'ranger', name: 'Ranger', ability: 'Gust Dash', ult: 'CYCLONE!', color: '#ffc85a', tag: 'A wild-coast ranger who swims with the wind at her back', draw: drawRanger,
        tune: { spineX: 46, spineL: 120, flex: 1.35 },
        parts: [['head', 'Head'], ['eye', 'Eye'], ['brow', 'Eyebrow'], ['cheeks', 'Cheeks'], ['mouth', 'Mouth'], ['goggles', 'Goggles'],
          ['bangs', 'Bangs'], ['hair', 'Hair (flowing)'], ['torso', 'Torso'], ['belt', 'Belt'], ['shoulder', 'Shoulder guard'],
          ['arms', 'Both arms'], ['armNear', 'Near arm'], ['armFar', 'Far arm'], ['bracers', 'Bracers'], ['hands', 'Hands'],
          ['legs', 'Both legs'], ['legNear', 'Near leg'], ['legFar', 'Far leg'], ['boots', 'Boots'], ['cape', 'Cape']] }   // a person: the whole back and waist flex, from the neck down
    ];
    var heroIdx = 0;
    (function () {
      var want = options.hero;
      try { if (!want) want = window.localStorage.getItem(HERO_KEY); } catch (e) { /* ignore */ }
      for (var i = 0; i < HEROES.length; i++) if (HEROES[i].id === want) heroIdx = i;
    })();
    function hero() { return HEROES[heroIdx]; }
    // ---------- game modes ----------
    var MODES = [
      { id: 'freestyle', name: 'Freestyle', desc: 'Beat the clock: score as much gold as you can', medals: [10000, 30000, 75000], unit: 'gold' },
      { id: 'highjump', name: 'High Jump', desc: 'Three jumps. Only your highest counts', medals: [2869, 6194, 10944], unit: 'm' },
      { id: 'endless', name: 'Endless', desc: 'No clock, no pressure. R ends the run', medals: null, unit: 'gold' }
    ];
    var modeIdx = 0;
    try { var savedMode = window.localStorage.getItem(HS_KEY + '.mode'); MODES.forEach(function (m, i) { if (m.id === savedMode) modeIdx = i; }); } catch (e) { /* ignore */ }
    function mode() { return MODES[modeIdx]; }
    function pickMode(d) {
      modeIdx = (modeIdx + d + MODES.length) % MODES.length;
      try { window.localStorage.setItem(HS_KEY + '.mode', mode().id); } catch (e) { /* ignore */ }
      sfx.flip(2);
    }
    // a mode's score: gold, or for High Jump your best height (world units)
    function modeScore() { return mode().id === 'highjump' ? game.maxH : game.gold; }
    function loadModeBest(id) { try { return parseFloat(window.localStorage.getItem(HS_KEY + '.best.' + id)) || 0; } catch (e) { return 0; } }
    function saveModeBest(id, v) { try { window.localStorage.setItem(HS_KEY + '.best.' + id, String(v)); } catch (e) { /* ignore */ } }
    function medalFor(score) {
      var m = mode().medals; if (!m) return -1;
      return score >= m[2] ? 2 : score >= m[1] ? 1 : score >= m[0] ? 0 : -1;
    }
    function fmtScore(v) { return mode().unit === 'm' ? Math.round(v / 10) + 'm' : String(Math.round(v)); }
    function pickHero(d) { setHero((heroIdx + d + HEROES.length) % HEROES.length); }
    var selPulse = 0, hoverL = null;
    // choose a hero; mid-run this swaps you in place (score, speed and cooldown carry over)
    function setHero(i) {
      if (i === heroIdx) return;
      heroIdx = i; selPulse = 1;
      try { window.localStorage.setItem(HERO_KEY, HEROES[heroIdx].id); } catch (e) { /* ignore */ }
      sfx.lasthit();
      if (state === 'play' && game) {
        game.hook = null; game.slow = 0; game.sprintT = 0; p.anchor = false; p.glide = 0; game.swaps = (game.swaps || 0) + 1;
        sparks(p.x, p.y, hero().color, 24, 420);
        popup(p.x, p.y, hero().name + ' swims in!', hero().color, 24, { max: 1.4, dy: -90, follow: true });
      }
    }
    var HERO_BLURB = {
      slardar: 'In water: a huge burst of swim speed',
      techies: 'Anywhere: blast yourself sky-high',
      tidehunter: 'In the air: drop anchor, stun every creep around',
      pudge: 'Anywhere: hook runes and creeps to you',
      naga: 'Anywhere: slow time to line up tricks',
      ranger: 'In the air: dash on the wind and glide'
    };
    // fighting-game style hero select: one card per hero with a live thumbnail
    var GRID = { w: 162, h: 132, gap: 12 };
    function gridX(i) { var tot = HEROES.length * GRID.w + (HEROES.length - 1) * GRID.gap; return LW / 2 - tot / 2 + i * (GRID.w + GRID.gap); }
    function gridAt(lx, ly, gy) {
      if (ly < gy || ly > gy + GRID.h) return -1;
      for (var i = 0; i < HEROES.length; i++) if (lx >= gridX(i) && lx <= gridX(i) + GRID.w) return i;
      return -1;
    }
    function drawHeroGrid(gy) {
      for (var i = 0; i < HEROES.length; i++) {
        var H = HEROES[i], sel = i === heroIdx, x = gridX(i), hov = !touchMode && hoverL && gridAt(hoverL[0], hoverL[1], gy) === i;
        var sc = sel ? 1.07 + 0.07 * selPulse * selPulse : hov ? 1.03 : 1;
        ctx.save(); ctx.translate(x + GRID.w / 2, gy + GRID.h / 2 - (sel ? 6 : 0)); ctx.scale(sc, sc); ctx.translate(-GRID.w / 2, -GRID.h / 2);
        if (sel) { ctx.shadowColor = H.color; ctx.shadowBlur = 24; }
        var bg = ctx.createLinearGradient(0, 0, 0, GRID.h);
        bg.addColorStop(0, sel ? H.color : 'rgba(44,66,88,0.95)'); bg.addColorStop(1, 'rgba(6,16,28,0.96)');
        rr(ctx, 0, 0, GRID.w, GRID.h, 12); ctx.fillStyle = bg; ctx.fill();
        ctx.shadowBlur = 0;
        ctx.save(); rr(ctx, 0, 0, GRID.w, GRID.h, 12); ctx.clip();
        if (sel) {   // diagonal light stripes sweeping across the picked card
          ctx.globalAlpha = 0.16; ctx.fillStyle = '#ffffff';
          for (var k = 0; k < 8; k++) { var sx = ((k * 50 + t * 80) % 400) - 100; ctx.beginPath(); ctx.moveTo(sx, GRID.h); ctx.lineTo(sx + 24, GRID.h); ctx.lineTo(sx + 84, 0); ctx.lineTo(sx + 60, 0); ctx.closePath(); ctx.fill(); }
          ctx.globalAlpha = 1;
        }
        ctx.save(); ctx.translate(GRID.w / 2 + 6, GRID.h / 2 - 2 + (sel ? Math.sin(t * 3) * 3 : 0)); ctx.rotate(-0.3); ctx.scale(0.74, 0.74);
        H.draw(ctx, sel, false);
        ctx.restore();
        if (!sel) { ctx.fillStyle = hov ? 'rgba(4,10,20,0.12)' : 'rgba(4,10,20,0.42)'; ctx.fillRect(0, 0, GRID.w, GRID.h); }
        ctx.fillStyle = 'rgba(4,10,20,0.78)'; ctx.fillRect(0, GRID.h - 26, GRID.w, 26);
        hudText(H.name.toUpperCase(), GRID.w / 2, GRID.h - 8, 14, sel ? '#ffffff' : '#cfd8dc', 'center');
        hudText(String(i + 1), 10, 22, 15, sel ? '#ffffff' : 'rgba(255,255,255,0.55)', 'left');
        ctx.restore();
        rr(ctx, 0, 0, GRID.w, GRID.h, 12); ctx.lineWidth = sel ? 5 : 2;
        ctx.strokeStyle = sel ? (Math.floor(t * 6) % 2 ? '#ffd34d' : '#fff3b0') : hov ? '#ffffff' : 'rgba(255,255,255,0.3)'; ctx.stroke();
        if (sel) {  // the P1 cursor tab
          ctx.fillStyle = '#ff5a4a'; rr(ctx, GRID.w - 40, -12, 46, 24, 6); ctx.fill();
          ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 2; ctx.stroke();
          hudText('P1', GRID.w - 17, 6, 15, '#ffffff', 'center');
        }
        ctx.restore();
      }
    }
    function starShape(c, x, y, r) {
      for (var i = 0; i < 10; i++) {
        var a = -Math.PI / 2 + i * Math.PI / 5, rr = i % 2 ? r * 0.45 : r;
        if (i) c.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr); else c.moveTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr);
      }
      c.closePath();
    }
    function drawTrail(tr) {
      ctx.fillStyle = '#ffffcc';
      ctx.beginPath();
      for (var i = 0; i < tr.stars.length; i++) { var st = tr.stars[i]; starShape(ctx, st[0], st[1], 7.6 * st[2]); }
      ctx.fill();
    }
    var runeScale = 1;
    function drawRune(c, r) {
      var info = RUNES[r.type];
      var y = r.y + Math.sin(t * 2 + r.ph) * 12;
      c.save(); c.translate(r.x, y); c.scale(runeScale, runeScale); c.translate(-r.x, -y);
      var pulse = 1 + Math.sin(t * 4 + r.ph) * 0.06;
      var g = c.createRadialGradient(r.x, y, 5, r.x, y, 90);
      g.addColorStop(0, info.color); g.addColorStop(0.35, info.color + '88'); g.addColorStop(1, info.color + '00');
      c.fillStyle = g;
      c.beginPath(); c.arc(r.x, y, 90 * pulse, 0, TAU); c.fill();
      c.fillStyle = info.dark;
      c.strokeStyle = '#fff'; c.lineWidth = 3;
      c.beginPath(); c.arc(r.x, y, 32 * pulse, 0, TAU); c.fill(); c.stroke();
      // rotating rune glyph ring
      c.strokeStyle = info.color; c.lineWidth = 2;
      c.beginPath();
      for (var i = 0; i < 6; i++) {
        var a = t * 1.5 + i * TAU / 6;
        c.moveTo(r.x + Math.cos(a) * 38, y + Math.sin(a) * 38);
        c.lineTo(r.x + Math.cos(a + 0.4) * 44, y + Math.sin(a + 0.4) * 44);
      }
      c.stroke();
      c.fillStyle = '#fff';
      c.textAlign = 'center'; c.textBaseline = 'middle';
      if (r.type === 'dd') { c.font = '900 26px ' + FONT; c.fillText('2×', r.x, y + 1); }
      else if (r.type === 'bounty') { c.font = '900 30px ' + FONT; c.fillStyle = '#ffe08a'; c.fillText('$', r.x, y + 1); }
      else {
        c.fillStyle = '#ffd0c8';
        c.beginPath(); c.moveTo(r.x + 4, y - 20); c.lineTo(r.x - 10, y + 3); c.lineTo(r.x, y + 3); c.lineTo(r.x - 5, y + 20); c.lineTo(r.x + 11, y - 4); c.lineTo(r.x + 1, y - 4); c.closePath(); c.fill();
      }
      c.restore();
    }

    // Lane creeps that wandered into the sea: Radiant (green tunic, round shield) and Dire (rusty spiked armor).
    // They paddle along on a little fish tail, and wear snorkels because they are not supposed to be here.
    function drawCreep(c, k) {
      c.save();
      c.translate(k.x, k.y);
      if (k.fly) { c.rotate(Math.atan2(k.fly.vy, k.fly.vx)); c.scale(1, k.fly.vx < 0 ? -1 : 1); }
      else { if (k.stun > 0) c.rotate(Math.PI); c.scale(k.vx < 0 ? -1 : 1, 1); }
      var w = Math.sin(t * 9 + k.ph) * 4, d = k.dire;
      var skin = d ? '#9a6f5a' : '#c79a6b', cloth = d ? '#6a1f1a' : '#3f7d2a', trim = d ? '#2a2a2e' : '#d8b65a', metal = d ? '#5a5c63' : '#b9c2c9';
      c.lineCap = 'round'; c.lineJoin = 'round';
      // fishy tail
      c.fillStyle = cloth; c.strokeStyle = 'rgba(0,0,0,0.5)'; c.lineWidth = 1.2;
      c.beginPath(); c.moveTo(-16, 0); c.lineTo(-32, -10 + w); c.quadraticCurveTo(-27, w, -32, 10 + w); c.closePath(); c.fill(); c.stroke();
      // body: tunic / armor
      var g = c.createLinearGradient(0, -12, 0, 12);
      g.addColorStop(0, cloth); g.addColorStop(1, d ? '#3a0f0c' : '#24501a');
      c.fillStyle = g; c.beginPath(); c.ellipse(-2, 0, 17, 10, 0, 0, TAU); c.fill(); c.stroke();
      c.strokeStyle = trim; c.lineWidth = 2; c.beginPath(); c.moveTo(-6, -9); c.lineTo(-6, 9); c.stroke();
      if (d) { c.fillStyle = metal; c.beginPath(); for (var sp = 0; sp < 3; sp++) { c.moveTo(-12 + sp * 7, -8); c.lineTo(-9 + sp * 7, -15); c.lineTo(-6 + sp * 7, -8); } c.fill(); }
      // head with helmet
      c.fillStyle = skin; c.beginPath(); c.arc(14, -2, 7, 0, TAU); c.fill();
      c.strokeStyle = 'rgba(0,0,0,0.45)'; c.lineWidth = 1; c.stroke();
      c.fillStyle = metal; c.beginPath(); c.arc(14, -3, 7.5, Math.PI * 1.05, Math.PI * 1.95); c.closePath(); c.fill();
      if (d) { c.beginPath(); c.moveTo(10, -9); c.lineTo(7, -16); c.lineTo(13, -10); c.moveTo(18, -9); c.lineTo(21, -16); c.lineTo(15, -10); c.fill(); }
      else { c.fillStyle = '#d8b65a'; c.fillRect(13, -12, 2, 4); }
      c.fillStyle = d ? '#ff5a3a' : '#111'; c.beginPath(); c.arc(17, -2, 1.5, 0, TAU); c.fill();
      // snorkel
      c.strokeStyle = d ? '#ffb02a' : '#ff6a3a'; c.lineWidth = 2;
      c.beginPath(); c.moveTo(19, 2); c.lineTo(21, 2); c.lineTo(21, -14); c.stroke();
      // weapon and shield
      c.strokeStyle = metal; c.lineWidth = 2.2; c.beginPath(); c.moveTo(4, 6); c.lineTo(22, 10 + w * 0.3); c.stroke();
      c.fillStyle = d ? '#3a3a40' : '#8a5a2a'; c.beginPath(); c.arc(0, 5, 5.5, 0, TAU); c.fill();
      c.fillStyle = trim; c.beginPath(); c.arc(0, 5, 2, 0, TAU); c.fill();
      c.restore();
      if (k.follow && !k.fly) {
        c.fillStyle = k.dire ? 'rgba(255,90,60,0.9)' : 'rgba(150,255,110,0.9)';
        c.font = '900 16px ' + FONT; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText('!', k.x, k.y - 22);
      }
      if (k.stun > 0) {
        c.fillStyle = '#ffe866';
        for (var i = 0; i < 3; i++) {
          var a = t * 5 + i * TAU / 3;
          c.beginPath(); c.arc(k.x + Math.cos(a) * 18, k.y + 16 + Math.sin(a) * 5, 3, 0, TAU); c.fill();
        }
      }
    }

    function hudText(str, x, y, size, color, align, base) {
      ctx.font = '900 ' + size + 'px ' + FONT;
      ctx.textAlign = align || 'left';
      ctx.textBaseline = base || 'alphabetic';
      ctx.lineJoin = 'round';
      ctx.lineWidth = Math.max(3, size / 6);
      ctx.strokeStyle = 'rgba(0,0,0,0.85)';
      ctx.strokeText(str, x, y);
      ctx.fillStyle = color;
      ctx.fillText(str, x, y);
    }
    // like hudText, but shrinks (down to 70%) and then trims with … so the text never runs past maxW
    function hudTextFit(str, x, y, size, color, align, maxW, base) {
      var sz = size;
      ctx.font = '900 ' + sz + 'px ' + FONT;
      var w = ctx.measureText(str).width;
      if (w > maxW) { sz = Math.max(Math.floor(size * 0.7), Math.floor(size * maxW / w)); ctx.font = '900 ' + sz + 'px ' + FONT; }
      if (ctx.measureText(str).width > maxW) {
        while (str.length > 2 && ctx.measureText(str + '…').width > maxW) str = str.slice(0, -1);
        str = str.replace(/[\s+·(]+$/, '') + '…';
      }
      hudText(str, x, y, sz, color, align, base);
    }
    function coin(x, y, r) {
      var g = ctx.createRadialGradient(x - r * 0.3, y - r * 0.3, 1, x, y, r);
      g.addColorStop(0, '#fff3b0'); g.addColorStop(0.6, '#f3b72c'); g.addColorStop(1, '#a66b06');
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); ctx.fill();
      ctx.strokeStyle = '#5c3a00'; ctx.lineWidth = 2; ctx.stroke();
    }
    function panel(x, y, w, h) {
      rr(ctx, x, y, w, h, 8);
      ctx.fillStyle = 'rgba(8,12,20,0.72)'; ctx.fill();
      ctx.strokeStyle = 'rgba(190,150,70,0.8)'; ctx.lineWidth = 2; ctx.stroke();
    }
    function sweep(x, y, w, h, frac) {
      if (frac <= 0) return;
      ctx.save();
      ctx.beginPath(); ctx.rect(x, y, w, h); ctx.clip();
      ctx.fillStyle = 'rgba(0,0,0,0.68)';
      ctx.beginPath(); ctx.moveTo(x + w / 2, y + h / 2);
      ctx.arc(x + w / 2, y + h / 2, w, -Math.PI / 2, -Math.PI / 2 + TAU * frac);
      ctx.closePath(); ctx.fill();
      ctx.restore();
    }

    function render() {
      if (!canvas.width || !p) return;
      var bx = canvas.width / LW, by = canvas.height / LH;
      var s = LH / cam.viewH;
      // smooth rumble instead of per-frame jitter
      var shx = shake ? shake * (Math.sin(t * 61) * 0.6 + Math.sin(t * 37 + 1) * 0.4) : 0, shy = shake ? shake * (Math.cos(t * 53) * 0.6 + Math.sin(t * 29 + 2) * 0.4) : 0;
      var halfW = LW / 2 / s, halfH = LH / 2 / s;
      var left = cam.x - halfW, right = cam.x + halfW, top = cam.y - halfH, bottom = cam.y + halfH;
      function W() { ctx.setTransform(bx * s, 0, 0, by * s, bx * (LW / 2 + shx - cam.x * s), by * (LH / 2 + shy - cam.y * s)); }
      function S() { ctx.setTransform(bx, 0, 0, by, 0, 0); }
      function toScreen(x, y) { return [(x - cam.x) * s + LW / 2 + shx, (y - cam.y) * s + LH / 2 + shy]; }

      // sky
      S();
      var H = -cam.y;                                   // altitude of the camera centre
      var sg = ctx.createLinearGradient(0, 0, 0, LH);
      sg.addColorStop(0, skyAt(-top)[0]);
      sg.addColorStop(1, skyAt(Math.max(0, -bottom))[1]);
      ctx.fillStyle = sg; ctx.fillRect(0, 0, LW, LH);
      var starA = clamp((H - 1940) / 2540, 0, 1);  // stars from ~1km up, full once the sky turns black
      if (starA > 0.02) {
        for (var i = 0; i < stars.length; i++) {
          var st0 = stars[i];
          var sy0 = ((st0.y + H * 0.004 * st0.r) % LH + LH) % LH;
          ctx.globalAlpha = starA * (0.6 + 0.4 * Math.sin(t * 2 + i));
          ctx.fillStyle = '#ffffff';
          ctx.beginPath(); ctx.arc(st0.x, sy0, st0.r, 0, TAU); ctx.fill();
        }
        ctx.globalAlpha = 1;
      }
      drawAurora(H);
      drawSpace(H);
      // sun
      var sunY = toScreen(0, -700)[1];
      var sunX = LW * 0.78;
      var sgr = ctx.createRadialGradient(sunX, sunY, 10, sunX, sunY, 140);
      sgr.addColorStop(0, 'rgba(255,250,210,1)'); sgr.addColorStop(0.3, 'rgba(255,240,170,0.6)'); sgr.addColorStop(1, 'rgba(255,240,170,0)');
      ctx.fillStyle = sgr; ctx.beginPath(); ctx.arc(sunX, sunY, 140, 0, TAU); ctx.fill();

      W();
      // clouds (parallax)
      for (var ci2 = 0; ci2 < clouds.length; ci2++) {
        var cl = clouds[ci2];
        var base = cl.x + cam.x * 0.55;
        var wx = base + Math.round((cam.x - base) / 10000) * 10000;
        if (H > 7000) break;
        var wy = cl.y + Math.max(cam.y, -3000) * 0.25;
        if (wx + 200 * cl.s < left || wx - 200 * cl.s > right || wy + 100 > top + (bottom - top) * 2 || wy < top - 150) continue;
        drawCloud(ctx, wx, wy, cl.s);
      }
      // distant islands (parallax)
      for (var ii2 = 0; ii2 < isles.length; ii2++) {
        var is = isles[ii2];
        var b2 = is.x + cam.x * 0.8;
        var ix = b2 + Math.round((cam.x - b2) / 9100) * 9100;
        if (ix + is.w < left || ix - is.w > right) continue;
        ctx.fillStyle = '#4f7f8f';
        ctx.beginPath(); ctx.moveTo(ix - is.w / 2, 4);
        ctx.quadraticCurveTo(ix - is.w * 0.3, -is.h, ix, -is.h * 0.9);
        ctx.quadraticCurveTo(ix + is.w * 0.3, -is.h * 1.05, ix + is.w / 2, 4); ctx.closePath(); ctx.fill();
        drawLandmark(is, ix);
      }
      // runes
      runeScale = Math.max(1, 0.42 / s);
      for (var ri = 0; ri < runes.length; ri++) if (runes[ri].x > left - 300 && runes[ri].x < right + 300) drawRune(ctx, runes[ri]);
      if (courier && courier.x > left - 100 && courier.x < right + 100) drawCourier(ctx, courier);
      for (var hj = 0; hj < hoops.length; hj++) {
        var hh = hoops[hj];
        if (hh.x < left - 300 || hh.x > right + 300) continue;
        var ha = hh.hit ? 1 - hh.hit / 0.5 : 1, hs = runeScale * (hh.hit ? 1 + hh.hit : 1);
        ctx.save(); ctx.globalAlpha = Math.max(0, ha);
        ctx.translate(hh.x, hh.y + Math.sin(t * 1.5 + hh.ph) * 8); ctx.scale(hs, hs);
        ctx.lineWidth = 10; ctx.strokeStyle = '#2a8f7a';
        ctx.beginPath(); ctx.ellipse(0, 0, 28, 80, 0, 0, TAU); ctx.stroke();
        ctx.lineWidth = 5; ctx.strokeStyle = '#9dffe0';
        ctx.beginPath(); ctx.ellipse(0, 0, 28, 80, 0, 0, TAU); ctx.stroke();
        ctx.fillStyle = '#ffd34d';
        for (var hk = 0; hk < 4; hk++) { var aa = t * 2 + hk * TAU / 4; ctx.beginPath(); ctx.arc(Math.cos(aa) * 28, Math.sin(aa) * 80, 4, 0, TAU); ctx.fill(); }
        ctx.restore();
      }
      // star trails
      trailsNear(left, top, right, bottom, drawTrail);

      // water body
      var step = (right - left) / 64;
      var floor = Math.max(bottom, SEABED) + 60;
      var wg = ctx.createLinearGradient(0, 0, 0, SEABED);
      wg.addColorStop(0, '#2b93c8'); wg.addColorStop(0.5, '#155f97'); wg.addColorStop(1, '#062544');
      ctx.fillStyle = wg;
      ctx.beginPath(); ctx.moveTo(left - 50, floor);
      for (var x = left - 50; x <= right + 50 + step; x += step) ctx.lineTo(x, waveY(x));
      ctx.lineTo(right + 50 + step, floor); ctx.closePath(); ctx.fill();
      // light rays
      if (top < SEABED && bottom > 0) {
        ctx.fillStyle = 'rgba(200,240,255,0.06)';
        var cell = 500, c0 = Math.floor(left / cell) - 1, c1 = Math.ceil(right / cell) + 1;
        for (var cc = c0; cc <= c1; cc++) {
          if (hash(cc * 3.1) < 0.5) continue;
          var rx = cc * cell + hash(cc) * cell, sway = Math.sin(t * 0.5 + cc) * 40;
          ctx.beginPath(); ctx.moveTo(rx, 0); ctx.lineTo(rx + 60, 0); ctx.lineTo(rx + 260 + sway, 900); ctx.lineTo(rx + 120 + sway, 900); ctx.closePath(); ctx.fill();
        }
      }
      // seabed
      if (bottom > SEABED - 200) {
        ctx.fillStyle = '#8a7446';
        ctx.fillRect(left - 50, SEABED, right - left + 100, floor - SEABED + 200);
        ctx.fillStyle = '#a48c58';
        ctx.beginPath(); ctx.moveTo(left - 50, SEABED + 30);
        for (var sx2 = left - 50; sx2 <= right + 60; sx2 += 40) ctx.lineTo(sx2, SEABED + Math.sin(sx2 * 0.01) * 10);
        ctx.lineTo(right + 60, SEABED + 30); ctx.closePath(); ctx.fill();
        // dancing caustic light on the sand
        ctx.strokeStyle = 'rgba(255,250,210,0.22)'; ctx.lineWidth = 3;
        var cs0 = 64, cx0 = Math.floor(left / cs0) - 1, cx1 = Math.ceil(right / cs0) + 1;
        for (var cq = cx0; cq <= cx1; cq++) {
          var bx0 = cq * cs0, wv = Math.sin(t * 1.4 + cq * 0.9) * 12, wv2 = Math.cos(t * 1.1 + cq * 1.7) * 6;
          ctx.beginPath(); ctx.ellipse(bx0 + wv, SEABED + 14 + wv2 * 0.4, 26 + wv2, 6 + Math.abs(wv2) * 0.3, Math.sin(t * 0.6 + cq) * 0.2, 0, TAU); ctx.stroke();
        }
        var dc = 170, d0 = Math.floor(left / dc) - 1, d1 = Math.ceil(right / dc) + 1;
        for (var di = d0; di <= d1; di++) {
          var hsh = hash(di), dx = di * dc + hash(di + 50) * dc;
          if (hsh < 0.35) {
            ctx.strokeStyle = '#2f8a4c'; ctx.lineWidth = 6;
            for (var sw = 0; sw < 3; sw++) {
              var hgt = 80 + hash(di * 7 + sw) * 120, ox = dx + sw * 14;
              ctx.beginPath(); ctx.moveTo(ox, SEABED + 4);
              ctx.quadraticCurveTo(ox + Math.sin(t * 1.5 + di + sw) * 25, SEABED - hgt * 0.5, ox + Math.sin(t * 1.2 + di + sw) * 30, SEABED - hgt);
              ctx.stroke();
            }
          } else if (hsh < 0.55) {
            ctx.fillStyle = '#4b5560';
            ctx.beginPath(); ctx.ellipse(dx, SEABED, 50 + hash(di + 3) * 60, 30 + hash(di + 4) * 30, 0, Math.PI, TAU); ctx.fill();
          } else if (hsh < 0.68) {
            ctx.strokeStyle = hsh < 0.62 ? '#e0607a' : '#f08a3c'; ctx.lineWidth = 7;
            ctx.beginPath();
            ctx.moveTo(dx, SEABED); ctx.lineTo(dx, SEABED - 60);
            ctx.moveTo(dx, SEABED - 30); ctx.lineTo(dx - 25, SEABED - 70);
            ctx.moveTo(dx, SEABED - 40); ctx.lineTo(dx + 22, SEABED - 85);
            ctx.moveTo(dx - 25, SEABED - 70); ctx.lineTo(dx - 30, SEABED - 95);
            ctx.stroke();
          }
        }
      }
      drawLife(ctx, left, right, top, bottom);
      // creeps
      for (var cr = 0; cr < creeps.length; cr++) if (creeps[cr].x > left - 50 && creeps[cr].x < right + 50) drawCreep(ctx, creeps[cr]);
      // bubbles
      ctx.strokeStyle = 'rgba(220,245,255,0.7)'; ctx.lineWidth = 1.5;
      for (var bi = 0; bi < parts.length; bi++) {
        var bq = parts[bi];
        if (bq.k !== 'bubble') continue;
        ctx.globalAlpha = 1 - bq.life / bq.max;
        ctx.beginPath(); ctx.arc(bq.x, bq.y, bq.r, 0, TAU); ctx.stroke();
      }
      ctx.globalAlpha = 1;

      // player
      for (var gh = 0; gh < ghosts.length; gh++) {
        var G = ghosts[gh];
        ctx.save(); ctx.globalAlpha = Math.max(0, 1 - G.life / 0.55);
        ctx.translate(G.x, G.y); ctx.rotate(G.ang); ctx.scale(HERO_SCALE, HERO_SCALE * G.sy);
        ctx.drawImage(G.cv, -160, -50); ctx.restore();
      }
      ctx.save();
      ctx.translate(p.x, p.y);
      var tuD = TU();
      ctx.rotate(p.ang + p.wob * tuD.wobble);
      var cs = HERO_SCALE * tuD.size, sqD = p.sq * tuD.squash;
      // corkscrew = roll around the long axis; sq = squash & stretch along the body
      ctx.scale(cs * tuD.stretchX * (1 + sqD), cs * tuD.stretchY * (1 - sqD * 0.6) * (p.face || 1));
      var rolled = Math.cos(p.roll || 0) < 0.9995;   // any roll that isn't a full turn
      if (game && game.haste > 0 && state === 'play') {
        ctx.fillStyle = 'rgba(255,80,60,0.18)';
        ctx.beginPath(); ctx.ellipse(0, 0, 100, 40, 0, 0, TAU); ctx.fill();
      }
      if (game && game.dd > 0 && state === 'play') {
        ctx.strokeStyle = 'rgba(74,163,255,' + (0.5 + Math.sin(t * 8) * 0.25).toFixed(2) + ')'; ctx.lineWidth = 4;
        ctx.beginPath(); ctx.ellipse(0, 0, 95, 38, 0, 0, TAU); ctx.stroke();
      }
      // top-speed boost: a white glow hugging the hero's outline, a bit wider and stronger as it builds (capped)
      if (game && game.boost > 0) {
        var vbo = game.boost / PXF, ga = clamp((0.6 - 1.5 / Math.max(vbo, 0.1)) * 1.6, 0, 0.95);
        if (ga > 0) { ctx.shadowColor = 'rgba(255,255,255,' + ga.toFixed(3) + ')'; ctx.shadowBlur = Math.min(2 + vbo * 0.5, 14) * 1.9 * s * bx; }
      }
      var bent = bendAmount() > 0.012;
      if (rolled || bent) drawRolled(ctx, rolled ? p.roll : 0, drawPlayerArt, bent);
      else drawPlayerArt(ctx);
      ctx.restore();

      // Pudge's hook and chain
      if (game.hook) {
        var hk = game.hook, hdx = hk.x - p.x, hdy = hk.y - p.y, hd = Math.hypot(hdx, hdy) || 1, ha = Math.atan2(hdy, hdx);
        ctx.strokeStyle = '#5b5b62'; ctx.lineWidth = 5;
        for (var li = 18; li < hd; li += 18) {
          ctx.beginPath(); ctx.ellipse(p.x + hdx / hd * li, p.y + hdy / hd * li, 7, 3.5, ha + (li / 18 % 2 ? Math.PI / 2 : 0) * 0.6, 0, TAU); ctx.stroke();
        }
        ctx.save(); ctx.translate(hk.x, hk.y); ctx.rotate(ha);
        ctx.strokeStyle = '#c9ccd2'; ctx.lineWidth = 7; ctx.lineCap = 'round';
        ctx.beginPath(); ctx.moveTo(-10, 0); ctx.lineTo(14, 0); ctx.arc(14, 14, 14, -Math.PI / 2, Math.PI * 0.65); ctx.stroke();
        ctx.fillStyle = '#c9ccd2'; ctx.beginPath(); ctx.moveTo(2, 24); ctx.lineTo(-6, 14); ctx.lineTo(8, 16); ctx.closePath(); ctx.fill();
        ctx.restore();
      }
      // underwater tint over everything below the surface
      ctx.fillStyle = 'rgba(20,90,150,0.18)';
      ctx.beginPath(); ctx.moveTo(left - 50, floor);
      for (var x2 = left - 50; x2 <= right + 50 + step; x2 += step) ctx.lineTo(x2, waveY(x2));
      ctx.lineTo(right + 50 + step, floor); ctx.closePath(); ctx.fill();
      // ripples spreading out on the surface
      for (var rq = 0; rq < ripples.length; rq++) {
        var R = ripples[rq], rf = R.life / R.max, rr2 = R.w * (0.25 + 0.75 * (1 - Math.pow(1 - rf, 2.2)));
        ctx.globalAlpha = (1 - rf) * 0.7; ctx.strokeStyle = '#f4feff'; ctx.lineWidth = Math.max(1.5, 4 * (1 - rf));
        ctx.beginPath(); ctx.ellipse(R.x, waveY(R.x) + 3, rr2, rr2 * 0.1, 0, 0, TAU); ctx.stroke();
        if (rf > 0.15) { var r3 = rr2 * 0.62; ctx.globalAlpha = (1 - rf) * 0.45; ctx.beginPath(); ctx.ellipse(R.x, waveY(R.x) + 3, r3, r3 * 0.1, 0, 0, TAU); ctx.stroke(); }
      }
      ctx.globalAlpha = 1;
      // surface highlight
      ctx.strokeStyle = 'rgba(235,250,255,0.75)'; ctx.lineWidth = Math.max(2, 3 / s);
      ctx.beginPath();
      for (var x3 = left - 50; x3 <= right + 50 + step; x3 += step) { if (x3 === left - 50) ctx.moveTo(x3, waveY(x3)); else ctx.lineTo(x3, waveY(x3)); }
      ctx.stroke();

      // crush rings
      for (var ri2 = 0; ri2 < rings.length; ri2++) {
        var rg = rings[ri2];
        if (rg.life < 0) continue;
        var f = rg.life / rg.dur, rad = rg.max * (1 - Math.pow(1 - f, 3));
        var ry0 = rg.y || 0, flat = rg.y == null ? 0.22 : 1;   // rings on the water lie flat; blasts in the air are round
        ctx.globalAlpha = 1 - f;
        ctx.strokeStyle = rg.c || '#7ff3ff'; ctx.lineWidth = 18 * (1 - f) + 2;
        ctx.beginPath(); ctx.ellipse(rg.x, ry0, rad, rad * flat, 0, 0, TAU); ctx.stroke();
        ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 5 * (1 - f) + 1;
        ctx.beginPath(); ctx.ellipse(rg.x, ry0, rad * 0.92, rad * 0.92 * flat * (flat < 1 ? 0.2 / 0.22 : 1), 0, 0, TAU); ctx.stroke();
        ctx.fillStyle = 'rgba(255,255,255,0.08)';
        ctx.beginPath(); ctx.ellipse(rg.x, ry0, rad, rad * flat, 0, 0, TAU); ctx.fill();
      }
      ctx.globalAlpha = 1;
      // drops & sparks
      for (var pi = 0; pi < parts.length; pi++) {
        var q = parts[pi];
        if (q.k === 'bubble') continue;
        if (q.k === 'drop') {
          // droplets stretch along their motion
          ctx.globalAlpha = 0.95; ctx.strokeStyle = q.c; ctx.lineWidth = q.r * 2; ctx.lineCap = 'round';
          ctx.beginPath(); ctx.moveTo(q.x, q.y); ctx.lineTo(q.x - q.vx * 0.022, q.y - q.vy * 0.022); ctx.stroke();
          continue;
        }
        if (q.k === 'note') {
          // a little eighth note
          var nf = q.life / q.max;
          ctx.globalAlpha = Math.min(1, q.life / 0.15) * (1 - nf); ctx.fillStyle = q.c; ctx.strokeStyle = q.c; ctx.lineWidth = 3;
          ctx.save(); ctx.translate(q.x, q.y); ctx.rotate(Math.sin(q.life * 4) * 0.25);
          ctx.beginPath(); ctx.ellipse(0, 0, q.r * 0.42, q.r * 0.3, -0.4, 0, TAU); ctx.fill();
          ctx.beginPath(); ctx.moveTo(q.r * 0.36, -q.r * 0.1); ctx.lineTo(q.r * 0.36, -q.r * 1.3); ctx.quadraticCurveTo(q.r * 0.9, -q.r * 1.1, q.r * 0.8, -q.r * 0.6); ctx.stroke();
          ctx.restore();
          continue;
        }
        if (q.k === 'wind') {
          // a curling streak of wind
          var wf = q.life / q.max;
          ctx.globalAlpha = 0.7 * (1 - wf); ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 3; ctx.lineCap = 'round';
          ctx.save(); ctx.translate(q.x, q.y); ctx.rotate(q.a);
          ctx.beginPath(); ctx.moveTo(-q.r, 0); ctx.quadraticCurveTo(0, -8, q.r * 0.6, 0); ctx.arc(q.r * 0.6, -7, 7, Math.PI / 2, -Math.PI * 0.8, true); ctx.stroke();
          ctx.restore();
          continue;
        }
        if (q.k === 'foam') {
          var ff = q.life / q.max;
          ctx.globalAlpha = 0.55 * (1 - ff) * Math.min(1, q.life / 0.05); ctx.fillStyle = '#f6feff';
          ctx.beginPath(); ctx.arc(q.x, q.y, q.r * (0.5 + ff * 0.8), 0, TAU); ctx.fill();
          continue;
        }
        ctx.globalAlpha = Math.max(0, 1 - q.life / q.max);
        ctx.fillStyle = q.c;
        if (q.k === 'burst') {
          var bf = q.life / q.max, br = q.r * Math.sin(Math.min(1, bf * 1.6) * Math.PI / 2);
          ctx.globalAlpha = bf < 0.5 ? 1 : Math.max(0, 2 - bf * 2);
          ctx.beginPath();
          ctx.moveTo(q.x, q.y - br); ctx.lineTo(q.x + br * 0.18, q.y - br * 0.18); ctx.lineTo(q.x + br, q.y); ctx.lineTo(q.x + br * 0.18, q.y + br * 0.18);
          ctx.lineTo(q.x, q.y + br); ctx.lineTo(q.x - br * 0.18, q.y + br * 0.18); ctx.lineTo(q.x - br, q.y); ctx.lineTo(q.x - br * 0.18, q.y - br * 0.18);
          ctx.closePath(); ctx.fill();
          continue;
        }
        ctx.beginPath(); ctx.arc(q.x, q.y, q.r, 0, TAU); ctx.fill();
      }
      ctx.globalAlpha = 1;

      // ---------- screen space ----------
      S();
      // Siren Song: a soft violet haze while the world is slowed
      if (state === 'play' && game.slow > 0) {
        var sa = Math.min(1, game.slow / 0.4, (3.5 - game.slow) / 0.3);
        var vg = ctx.createRadialGradient(LW / 2, LH / 2, LH * 0.25, LW / 2, LH / 2, LW * 0.65);
        vg.addColorStop(0, 'rgba(150,100,255,0)'); vg.addColorStop(1, 'rgba(120,70,220,' + (0.35 * sa).toFixed(3) + ')');
        ctx.fillStyle = vg; ctx.fillRect(0, 0, LW, LH);
      }
      // popups (Dota-style floating numbers)
      for (var pu = 0; pu < popups.length; pu++) {
        var pp = popups[pu];
        var sp = toScreen(pp.follow ? p.x : pp.x, pp.follow ? p.y : pp.y);
        var sc = pp.life < 0.3 ? 0.35 + 0.65 * backOut(pp.life / 0.3) : 1;
        var fade = Math.min(1, pp.life / 0.06, (pp.max - pp.life) / 0.45);
        ctx.globalAlpha = Math.max(0, fade);
        var anchor = pp.amin ? clamp(sp[1], pp.amin, LH - 60) : sp[1];
        var py = clamp(anchor + pp.dy - pp.lift - pp.life * pp.rise, 40, LH - 30);
        var px = clamp(sp[0], 80, LW - 80);
        ctx.save(); ctx.translate(px, py); ctx.scale(sc, sc);
        if (pp.gold) {
          ctx.font = '900 ' + pp.size + 'px ' + FONT;
          var tw = ctx.measureText(pp.text).width;
          coin(-tw / 2 - pp.size * 0.45, -pp.size * 0.32, pp.size * 0.36);
          hudText(pp.text, pp.size * 0.1, 0, pp.size, pp.color, 'center');
        } else hudText(pp.text, 0, 0, pp.size, pp.color, 'center');
        ctx.restore();
      }
      ctx.globalAlpha = 1;
      // live trick label while airborne
      if (!p.inWater && p.label && state === 'play') {
        var lp = toScreen(p.x, p.y);
        var ls = p.labelT < 0.25 ? 0.5 + 0.5 * backOut(p.labelT / 0.25) : 1;
        ctx.save(); ctx.translate(clamp(lp[0], 160, LW - 160), clamp(lp[1] - 90, 110, LH - 40)); ctx.scale(ls, ls);
        hudText(p.label, 0, 0, 26, '#fff6c2', 'center');
        ctx.restore();
      }
      // offscreen indicator when player above top
      var ps = toScreen(p.x, p.y); lastPS = [clamp(ps[0], 40, LW - 40), clamp(ps[1], 40, LH - 40)];
      // speed lines streaming past at high speed, plus a darkening vignette
      if (speedFx > 0.02 && state !== 'title') {
        var va = Math.atan2(p.vy, p.vx), cva = Math.cos(va), sva = Math.sin(va);
        ctx.save(); ctx.lineCap = 'round';
        for (var sl = 0; sl < 26; sl++) {
          var sd = (sl * 0.618034) % 1, ph = (t * (1.4 + sd) + sd * 7) % 1;
          var px0 = (sd * 1.37 % 1) * LW, py0 = ((sd * 5.31) % 1) * LH;
          // only near the screen edges, so the hero stays clear
          var dxe = px0 - LW / 2, dye = py0 - LH / 2;
          if (Math.abs(dxe) < 300 && Math.abs(dye) < 180) continue;
          var len = (90 + sd * 160) * speedFx, mv = (ph - 0.5) * 900;
          var lx = px0 - cva * mv, ly = py0 - sva * mv;
          ctx.globalAlpha = speedFx * 0.32 * Math.sin(ph * Math.PI);
          ctx.strokeStyle = p.inWater ? '#cfefff' : '#ffffff'; ctx.lineWidth = 2 + sd * 2;
          ctx.beginPath(); ctx.moveTo(lx, ly); ctx.lineTo(lx - cva * len, ly - sva * len); ctx.stroke();
        }
        var vg = ctx.createRadialGradient(LW / 2, LH / 2, LH * 0.45, LW / 2, LH / 2, LW * 0.62);
        vg.addColorStop(0, 'rgba(0,10,25,0)'); vg.addColorStop(1, 'rgba(0,10,25,' + (0.32 * speedFx).toFixed(3) + ')');
        ctx.globalAlpha = 1; ctx.fillStyle = vg; ctx.fillRect(0, 0, LW, LH);
        ctx.restore();
      }
      if (flashA > 0.005) { ctx.globalAlpha = flashA; ctx.fillStyle = flashC; ctx.fillRect(0, 0, LW, LH); ctx.globalAlpha = 1; }
      if (ps[1] < 0) { hudText('▲ ' + Math.round(-p.y / 10) + 'm', ps[0], 100, 20, '#fff', 'center'); }

      if (state === 'play' || state === 'results') drawHud();
      // announcer
      if (announcer.cur && state === 'play') {
        var at = announcer.t, asz = at < 0.12 ? 2.2 - at / 0.12 * 1.3 : at < 0.32 ? 0.9 + 0.1 * backOut((at - 0.12) / 0.2) : 1 + (at - 0.32) * 0.03;
        ctx.globalAlpha = Math.min(1, (1.7 - at) / 0.4);
        ctx.save(); ctx.translate(LW / 2, 135); ctx.scale(asz, asz);
        hudText(announcer.cur.text, 0, 0, 56, announcer.cur.color, 'center', 'middle');
        ctx.restore();
        ctx.globalAlpha = 1;
      }
      if (state === 'title') drawTitle();
      else if (state === 'results') drawResults();
      else if ((!focused && !autopilot) || paused) drawPaused();
    }

    function abilityIcon(id, ax, ay, as) {
      var cx = ax + as / 2, cy = ay + as / 2;
      ctx.save(); ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      if (id === 'techies') {
        ctx.fillStyle = '#2b2b30'; ctx.beginPath(); ctx.arc(cx - 4, cy + 6, 18, 0, TAU); ctx.fill();
        ctx.strokeStyle = '#c8a032'; ctx.lineWidth = 3; ctx.beginPath(); ctx.arc(cx - 4, cy + 6, 18, 0, TAU); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(cx + 8, cy - 8); ctx.quadraticCurveTo(cx + 16, cy - 18, cx + 22, cy - 20); ctx.stroke();
        ctx.fillStyle = '#ffb347'; ctx.beginPath(); ctx.arc(cx + 23, cy - 21, 5 + Math.sin(t * 20) * 1.5, 0, TAU); ctx.fill();
      } else if (id === 'tidehunter') {
        ctx.strokeStyle = '#b9e08a'; ctx.lineWidth = 6;
        ctx.beginPath(); ctx.moveTo(cx, cy - 24); ctx.lineTo(cx, cy + 20); ctx.moveTo(cx - 12, cy - 12); ctx.lineTo(cx + 12, cy - 12); ctx.stroke();
        ctx.beginPath(); ctx.arc(cx, cy + 2, 20, Math.PI * 0.15, Math.PI * 0.85); ctx.stroke();
        ctx.beginPath(); ctx.arc(cx, cy - 28, 5, 0, TAU); ctx.stroke();
      } else if (id === 'pudge') {
        ctx.strokeStyle = '#c9ccd2'; ctx.lineWidth = 6;
        ctx.beginPath(); ctx.moveTo(cx - 4, cy - 26); ctx.lineTo(cx - 4, cy + 2); ctx.arc(cx + 8, cy + 2, 12, Math.PI, Math.PI * 0.1, true); ctx.stroke();
        ctx.fillStyle = '#c9ccd2'; ctx.beginPath(); ctx.moveTo(cx + 20, cy - 10); ctx.lineTo(cx + 14, cy + 2); ctx.lineTo(cx + 26, cy + 2); ctx.closePath(); ctx.fill();
      } else if (id === 'naga') {
        ctx.fillStyle = '#c9a2ff'; ctx.strokeStyle = '#c9a2ff'; ctx.lineWidth = 4;
        ctx.beginPath(); ctx.ellipse(cx - 10, cy + 14, 9, 6.5, -0.4, 0, TAU); ctx.ellipse(cx + 14, cy + 8, 9, 6.5, -0.4, 0, TAU); ctx.fill();
        ctx.beginPath(); ctx.moveTo(cx - 2, cy + 12); ctx.lineTo(cx - 2, cy - 20); ctx.lineTo(cx + 22, cy - 26); ctx.lineTo(cx + 22, cy + 6); ctx.stroke();
      } else if (id === 'ranger') {
        ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 5;
        for (var i = 0; i < 3; i++) {
          var yy = cy - 16 + i * 16, x0 = cx - 24 + i * 4;
          ctx.beginPath(); ctx.moveTo(x0, yy); ctx.quadraticCurveTo(cx + 6, yy - 6, cx + 16 - i * 4, yy); ctx.arc(cx + 16 - i * 4, yy - 6, 6, Math.PI / 2, -Math.PI * 0.8, true); ctx.stroke();
        }
      } else {
        ctx.strokeStyle = '#7ff3ff'; ctx.lineWidth = 6;
        for (var ch = 0; ch < 3; ch++) {
          var chx = ax + 22 + ch * 16;
          ctx.globalAlpha = 0.5 + ch * 0.25;
          ctx.beginPath(); ctx.moveTo(chx, ay + 22); ctx.lineTo(chx + 14, ay + 38); ctx.lineTo(chx, ay + 54); ctx.stroke();
        }
      }
      ctx.restore();
    }
    function drawHud() {
      // gold
      panel(16, 14, 250, 58);
      var gp = 1 + 0.22 * goldPulse * goldPulse;
      ctx.save(); ctx.translate(48, 43); ctx.scale(gp * (goldPulse > 0 ? Math.abs(Math.cos(goldPulse * 6)) * 0.5 + 0.5 : 1), gp); coin(0, 0, 16); ctx.restore();
      ctx.save(); ctx.translate(74, 55); ctx.scale(gp, gp);
      hudTextFit(String(Math.round(goldShown)), 0, 0, 34, goldPulse > 0.3 ? '#fff3b0' : '#ffd34d', 'left', 176 / gp);
      ctx.restore();
      for (var cfi = 0; cfi < coinFly.length; cfi++) { var cfo = coinFly[cfi]; if (cfo.t >= 0) coin(cfo.x, cfo.y, 11); }
      // this round's challenges
      for (var ci = 0; ci < game.challenges.length; ci++) {
        var cc = game.challenges[ci], cy = 92 + ci * 26;
        var pop = cc.done && cc.t < 0.4 ? 1 + 0.4 * Math.sin(cc.t / 0.4 * Math.PI) : 1;
        ctx.fillStyle = 'rgba(8,22,36,0.55)'; rr(ctx, 16, cy - 11, 300, 23, 5); ctx.fill();
        ctx.save(); ctx.translate(30, cy); ctx.scale(pop, pop);
        ctx.strokeStyle = cc.done ? '#9dffb0' : '#cfd8dc'; ctx.lineWidth = 2; ctx.strokeRect(-7, -7, 14, 14);
        if (cc.done) { ctx.strokeStyle = '#9dffb0'; ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(-4, 0); ctx.lineTo(-1, 4); ctx.lineTo(6, -6); ctx.stroke(); }
        ctx.restore();
        hudTextFit(cc.def.text, 46, cy + 5, 14, cc.done ? '#9dffb0' : '#ffffff', 'left', 214);
        hudText(cc.done ? '✓' : cc.def.gold + 'g', 308, cy + 5, 13, cc.done ? '#9dffb0' : '#ffd34d', 'right');
      }
      // timer
      var tm = Math.ceil(game.time), mm = Math.floor(tm / 60), ss = tm % 60;
      panel(LW / 2 - 70, 14, 140, 58);
      if (mode().id === 'endless') { var em = Math.floor(game.elapsed / 60), es = Math.floor(game.elapsed % 60); hudText('∞ ' + em + ':' + (es < 10 ? '0' : '') + es, LW / 2, 54, 28, '#9dffe0', 'center'); }
      else if (mode().id === 'highjump' && game.time > 0) hudText('JUMP ' + Math.min(3, game.jumps + 1) + '/3', LW / 2, 53, 26, '#7ff3ff', 'center');
      else if (game.time <= 0) hudText(p.inWater ? (mode().id === 'highjump' ? 'DONE!' : "TIME'S UP") : 'FINAL JUMP', LW / 2, 52, 24, Math.floor(t * 4) % 2 ? '#7ff3ff' : '#ffffff', 'center');
      else hudText(mm + ':' + (ss < 10 ? '0' : '') + ss, LW / 2, 56, 36, game.time < 10 && Math.floor(t * 4) % 2 ? '#ff5a4a' : '#ffffff', 'center');
      // pause button
      panel(PBTN.x, PBTN.y, PBTN.w, PBTN.h);
      ctx.fillStyle = '#ffffff'; ctx.fillRect(PBTN.x + 20, PBTN.y + 17, 6, 24); ctx.fillRect(PBTN.x + 32, PBTN.y + 17, 6, 24);
      // restart button
      panel(RBTN.x, RBTN.y, RBTN.w, RBTN.h);
      var rcx = RBTN.x + RBTN.w / 2, rcy = RBTN.y + RBTN.h / 2;
      ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 4; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.arc(rcx, rcy, 13, -Math.PI * 0.35, Math.PI * 1.35); ctx.stroke();
      var ra = -Math.PI * 0.35, rax = rcx + Math.cos(ra) * 13, ray = rcy + Math.sin(ra) * 13;
      ctx.fillStyle = '#ffffff'; ctx.beginPath(); ctx.moveTo(rax + 7, ray - 3); ctx.lineTo(rax - 5, ray - 8); ctx.lineTo(rax - 2, ray + 6); ctx.closePath(); ctx.fill();
      // combo: total x multiplier, banked after a second underwater
      var ch = game.chain;
      panel(LW - 296, 14, 280, 82);
      hudText('COMBO', LW - 280, 40, 16, '#cfd8dc');
      var cpz = 1 + 0.28 * comboPulse * comboPulse;
      ctx.save(); ctx.translate(LW - 32, 62); ctx.scale(cpz, cpz); ctx.rotate(-0.06 * comboPulse * Math.sin(comboPulse * 9));
      hudText(ch.total ? Math.round(ch.total) + ' x ' + ch.mult.toFixed(2) : '—', 0, 0, 30, comboPulse > 0.5 ? '#ffffff' : ch.list.length >= 5 ? '#ff7a2a' : ch.total ? '#ffd34d' : '#ffffff', 'right');
      ctx.restore();
      var cf = p.betweenJumps && p.inWater && ch.total ? clamp(1 - p.sinceJump / COMBO_GAP, 0, 1) : ch.total ? 1 : 0;
      ctx.fillStyle = 'rgba(255,255,255,0.15)'; ctx.fillRect(LW - 280, 76, 248, 8);
      ctx.fillStyle = p.rolling && p.inWater ? '#7ff3ff' : cf < 0.4 ? '#ff5a4a' : '#ffd34d'; ctx.fillRect(LW - 280, 76, 248 * cf, 8);
      if (ch.list.length) hudText(ch.list.slice(-4).join(' · '), LW - 24, 196, 15, '#fff3c0', 'right');
      // height (air) / depth (water)
      var hv = Math.round(Math.abs(p.y) / 10);
      hudText(p.inWater ? 'Depth ' + hv + 'm' : 'Height ' + hv + 'm', LW - 24, 124, 18, p.inWater ? '#a8dcff' : '#ffffff', 'right');
      hudText('Speed ' + Math.round(Math.hypot(p.vx, p.vy)), LW - 24, 148, 18, '#cfe9ff', 'right');
      hudText('Top speed +' + Math.round(game.boost) + (game.slideBoost ? '   ★ Slide boost ' + game.slideBoost.toFixed(1) : ''), LW - 24, 172, 16, '#9dffb0', 'right');
      if (p.slide) hudText(p.slide.tr ? 'STARSLIDE  (let go of ↓, then ↑ = jump off)' : 'TAILSLIDE  (let go of ↓, then ↑ = launch!)', LW / 2, LH - 70, 22, p.slide.tr ? '#fff07a' : '#bff9ff', 'center');

      // hero ability (bottom left; on touch screens it sits on the right with the other thumb buttons)
      var as = 76, ax = touchMode ? TBTN[4].x - as / 2 : 24, ay = touchMode ? TBTN[4].y - as / 2 : LH - 100;
      rr(ctx, ax - 3, ay - 3, as + 6, as + 6, 6);
      ctx.fillStyle = game.sprintT > 0 ? '#7ff3ff' : game.sprintCD <= 0 ? '#d6a73e' : '#333';
      ctx.fill();
      var ig = ctx.createLinearGradient(ax, ay, ax + as, ay + as);
      ig.addColorStop(0, '#13475a'); ig.addColorStop(1, '#0a1e2c');
      ctx.fillStyle = ig; ctx.fillRect(ax, ay, as, as);
      abilityIcon(hero().id, ax, ay, as);
      sweep(ax, ay, as, as, game.sprintCD / (game.sprintCDmax || SPRINT_CD));
      if (game.sprintCD > 0) hudText(Math.ceil(game.sprintCD) + '', ax + as / 2, ay + as / 2 + 2, 30, '#ffffff', 'center', 'middle');
      if (touchMode) hudText(hero().ability, ax + as / 2, ay - 12, 15, '#cfe9ff', 'center');
      else {
        hudText('SHIFT / SPACE', ax + as / 2, ay - 10, 12, '#cfd8dc', 'center');
        hudText(hero().ability, ax + as + 14, LH - 32, 16, '#cfe9ff');
      }
      if (touchMode) drawTouchButtons();

      // buffs
      var bxp = touchMode ? LW / 2 - 48 : ax + as + 150, byp = touchMode ? 84 : ay + 10;
      ['dd', 'haste'].forEach(function (k) {
        var rem = game[k];
        if (rem <= 0) return;
        var info = RUNES[k];
        rr(ctx, bxp - 2, byp - 2, 44, 44, 5); ctx.fillStyle = info.color; ctx.fill();
        ctx.fillStyle = info.dark; ctx.fillRect(bxp, byp, 40, 40);
        if (k === 'dd') hudText('2×', bxp + 20, byp + 21, 18, '#fff', 'center', 'middle');
        else hudText('⚡', bxp + 20, byp + 22, 20, '#ffd0c8', 'center', 'middle');
        sweep(bxp, byp, 40, 40, 1 - rem / BUFF_DUR);
        hudText(Math.ceil(rem) + 's', bxp + 20, byp + 54, 12, '#fff', 'center');
        bxp += 54;
      });

      // altitude meter: sea level to the Secret Shop on a log scale, a dot for every sight
      var amTop = 236, amBot = 600, amX = LW - 22, amMax = SIGHTS[SIGHTS.length - 1].A;
      var amY = function (h) { return amBot - (amBot - amTop) * Math.log(1 + Math.max(0, h) / 300) / Math.log(1 + amMax / 300); };
      ctx.fillStyle = 'rgba(8,22,36,0.5)'; rr(ctx, amX - 5, amTop - 6, 10, amBot - amTop + 12, 5); ctx.fill();
      var ag = ctx.createLinearGradient(0, amBot, 0, amTop);
      ag.addColorStop(0, '#2b93c8'); ag.addColorStop(0.3, '#7fe3ff'); ag.addColorStop(0.45, '#123a5a'); ag.addColorStop(1, '#3a1d5a');
      ctx.fillStyle = ag; ctx.fillRect(amX - 2, amTop, 4, amBot - amTop);
      for (var si = 0; si < SIGHTS.length; si++) {
        var sy2 = amY(SIGHTS[si].A), seen = game.bestSight >= si;
        ctx.fillStyle = seen ? '#ffd34d' : 'rgba(255,255,255,0.45)';
        ctx.beginPath(); ctx.arc(amX, sy2, seen ? 4 : 3, 0, TAU); ctx.fill();
      }
      var bestY = amY(game.maxH);
      ctx.fillStyle = '#ffd34d'; ctx.fillRect(amX - 9, bestY - 1, 18, 2);
      var curH = Math.max(0, -p.y), cy2 = amY(curH);
      ctx.fillStyle = hero().color; ctx.strokeStyle = '#0a1e2c'; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(amX - 8, cy2); ctx.lineTo(amX - 18, cy2 - 7); ctx.lineTo(amX - 18, cy2 + 7); ctx.closePath(); ctx.fill(); ctx.stroke();
      // label the next sight while you're climbing toward it
      if (!p.inWater && p.vy < 0 && p.sights < SIGHTS.length) hudText(SIGHTS[p.sights].name.replace('!', '') + ' ' + Math.round(SIGHTS[p.sights].A / 10) + 'm', amX - 24, amY(SIGHTS[p.sights].A) + 4, 12, 'rgba(255,255,255,0.75)', 'right');

      // speed bar
      var spd = Math.hypot(p.vx, p.vy);
      panel(LW - 236, LH - 56, 220, 40);
      hudText('SPEED', LW - 224, LH - 29, 14, '#cfd8dc');
      ctx.fillStyle = 'rgba(255,255,255,0.15)'; ctx.fillRect(LW - 162, LH - 42, 134, 12);
      ctx.fillStyle = game.haste > 0 ? '#ff6a50' : game.sprintT > 0 ? '#7ff3ff' : '#53d1b6';
      ctx.fillRect(LW - 162, LH - 42, 134 * clamp(spd / Math.max(2000, game.topSpeed * 1.1), 0, 1), 12);
      ctx.fillStyle = '#ffffff'; ctx.fillRect(LW - 162 + 134 * clamp(capSpeed() / Math.max(2000, game.topSpeed * 1.1), 0, 1) - 1, LH - 45, 3, 18);

      if (state === 'play' && focused) if (!touchMode) hudText('Esc: release keyboard  ·  P: pause  ·  M: ' + (muted ? 'unmute' : 'mute') + '  ·  N: music ' + (musicOn ? 'off' : 'on') + '  ·  R: restart', LW / 2, LH - 14, 13, 'rgba(255,255,255,0.6)', 'center');
    }

    function overlay(a) { ctx.fillStyle = 'rgba(4,10,20,' + a + ')'; ctx.fillRect(0, 0, LW, LH); }
    function drawTitle() {
      overlay(0.45);
      hudText('SLARDAR OLYMPICS', LW / 2, 104, 70, '#7ff3ff', 'center');
      hudText('↑/W swim  ·  ←/→ turn & flip  ·  ↓/S roll, grab the surface or star trails  ·  SHIFT/SPACE ability', LW / 2, 142, 17, '#ffffff', 'center');
      hudText('Enter nose-first after a real jump: Nice Entry (dead on = PERFECT). New tricks raise the multiplier.', LW / 2, 166, 16, '#cfe9ff', 'center');
      hudText('CHOOSE YOUR HERO', LW / 2, 214, 24, '#ffd34d', 'center');
      drawHeroGrid(TITLEGRID_Y);
      // the picked hero, big, on a pedestal of light
      var H = hero(), cy = 446;
      var pg = ctx.createRadialGradient(LW / 2, cy + 20, 10, LW / 2, cy + 20, 160);
      pg.addColorStop(0, 'rgba(255,255,255,0.22)'); pg.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = pg; ctx.beginPath(); ctx.ellipse(LW / 2, cy + 20, 190, 60, 0, 0, TAU); ctx.fill();
      var slam = 1 + 0.25 * selPulse * selPulse;
      ctx.save(); ctx.translate(LW / 2 + 6, cy - 6 + Math.sin(t * 2) * 5); ctx.rotate(Math.sin(t * 1.3) * 0.06); ctx.scale(1.15 * slam, 1.15 * slam);
      if (sprite) { var tw = 170, th = tw * sprite.height / sprite.width; ctx.drawImage(sprite, -tw / 2, -th / 2, tw, th); } else H.draw(ctx, true, false);
      ctx.restore();
      ctx.save(); ctx.translate(LW / 2, 520); ctx.scale(slam, slam);
      hudText(H.name.toUpperCase(), 0, 0, 34, H.color, 'center', 'middle');
      ctx.restore();
      hudText(H.ability + '  —  ' + (HERO_BLURB[H.id] || ''), LW / 2, 552, 17, '#ffffff', 'center');
      var hb = loadHeroBest(H.id);
      hudText((high ? 'Best: ' + high + ' gold' : 'No record yet') + (hb ? '   ·   ' + H.name + ' best: ' + hb : '') + '   ·   ←/→ or 1-' + HEROES.length + ' hero  ·  ↑/↓ mode', LW / 2, 578, 15, '#ffd34d', 'center');
      // mode picker
      var mb = loadModeBest(mode().id);
      ctx.fillStyle = 'rgba(8,22,36,0.6)'; rr(ctx, MODEBTN.x, MODEBTN.y, MODEBTN.w, MODEBTN.h, 10); ctx.fill();
      ctx.strokeStyle = 'rgba(127,243,255,0.5)'; ctx.lineWidth = 2; ctx.stroke();
      hudText('▲', MODEBTN.x + 22, MODEBTN.y + 18, 14, '#7ff3ff', 'center', 'middle');
      hudText('▼', MODEBTN.x + 22, MODEBTN.y + 36, 14, '#7ff3ff', 'center', 'middle');
      hudText(mode().name.toUpperCase(), MODEBTN.x + 44, MODEBTN.y + 25, 22, '#7ff3ff', 'left');
      hudText(mode().desc + (mb ? '   ·   best ' + fmtScore(mb) : ''), MODEBTN.x + 44, MODEBTN.y + 44, 13, '#cfe9ff', 'left');
      if (Math.floor(t * 2) % 2 === 0) hudText(focused ? (touchMode ? 'Tap to start' : 'Press SPACE or click to start') : (touchMode ? 'Tap to play' : 'Click to play'), LW / 2, 698, 28, '#ffffff', 'center');
    }
    function drawPaused() {
      overlay(0.5);
      hudText('PAUSED', LW / 2, 190, 64, '#ffffff', 'center');
      hudText(!focused ? (touchMode ? 'Tap the game to resume' : 'Click the game to resume') : touchMode ? 'Tap a hero to swap  ·  tap anywhere else to resume' : 'P / Enter resumes  ·  ←/→, 1-' + HEROES.length + ' or click to swap hero', LW / 2, 236, 22, '#cfe9ff', 'center');
      hudText('SWAP HERO', LW / 2, 300, 22, '#ffd34d', 'center');
      drawHeroGrid(PAUSEGRID_Y);
      hudText(hero().name + ': ' + hero().ability + '  —  ' + (HERO_BLURB[hero().id] || ''), LW / 2, PAUSEGRID_Y + GRID.h + 44, 18, hero().color, 'center');
      hudText('Your gold, speed and cooldown carry over', LW / 2, PAUSEGRID_Y + GRID.h + 70, 15, '#cfd8dc', 'center');
    }
    var BTN = { x: LW / 2 - 130, y: 624, w: 260, h: 60 };
    var MODEBTN = { x: LW / 2 - 230, y: 600, w: 460, h: 54 };
    var TITLEGRID_Y = 232, PAUSEGRID_Y = 322;   // title-screen mode picker
    var RBTN = { x: LW / 2 + 80, y: 14, w: 58, h: 58 };   // in-game restart button, right of the timer
    var PBTN = { x: LW / 2 - 138, y: 14, w: 58, h: 58 };  // pause button, left of the timer
    // on-screen thumb buttons, shown once the game has been touched
    var TBTN = [
      { k: 'left', x: 105, y: 612, r: 62, label: '◀' },
      { k: 'right', x: 255, y: 612, r: 62, label: '▶' },
      { k: 'up', x: 1165, y: 556, r: 74, label: '▲' },
      { k: 'down', x: 985, y: 600, r: 54, label: '▼' },
      { k: 'ability', x: 1175, y: 392, r: 50, label: '' }
    ];
    function drawTouchButtons() {
      for (var i = 0; i < 4; i++) {
        var b = TBTN[i], on = touchKeys[b.k];
        ctx.globalAlpha = on ? 0.5 : 0.22; ctx.fillStyle = '#ffffff';
        ctx.beginPath(); ctx.arc(b.x, b.y, b.r, 0, TAU); ctx.fill();
        ctx.globalAlpha = on ? 0.9 : 0.5; ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 3; ctx.stroke();
        ctx.globalAlpha = on ? 1 : 0.75;
        hudText(b.label, b.x, b.y + 2, b.r * 0.75, '#ffffff', 'center', 'middle');
        if (b.k === 'up') hudText('SWIM', b.x, b.y + b.r * 0.62, 14, '#ffffff', 'center', 'middle');
        if (b.k === 'down') hudText('ROLL', b.x, b.y + b.r * 0.62, 13, '#ffffff', 'center', 'middle');
      }
      ctx.globalAlpha = 1;
    }
    // Olympic medal: bronze / silver / gold, swinging in on its ribbon
    function drawMedal(x, y, m, age) {
      var cols = [['#cd7f32', '#8a4f1c', '#f0b07a'], ['#c8d0d8', '#7c8792', '#ffffff'], ['#ffd34d', '#b8860b', '#fff3b0']][m];
      var sw = Math.sin(age * 6) * Math.exp(-age * 2) * 0.5, drop = Math.min(1, age * 2.5);
      ctx.save(); ctx.translate(x, y - 60 + 60 * backOut(drop)); ctx.rotate(sw);
      ctx.fillStyle = '#1e6fd9'; ctx.beginPath(); ctx.moveTo(-16, -60); ctx.lineTo(-4, 0); ctx.lineTo(4, 0); ctx.lineTo(16, -60); ctx.closePath(); ctx.fill();
      ctx.fillStyle = '#e03a3a'; ctx.beginPath(); ctx.moveTo(-6, -60); ctx.lineTo(0, -10); ctx.lineTo(6, -60); ctx.closePath(); ctx.fill();
      var g = ctx.createRadialGradient(-8, -8, 4, 0, 0, 34);
      g.addColorStop(0, cols[2]); g.addColorStop(0.5, cols[0]); g.addColorStop(1, cols[1]);
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(0, 12, 30, 0, TAU); ctx.fill();
      ctx.strokeStyle = cols[1]; ctx.lineWidth = 3; ctx.stroke();
      ctx.beginPath(); ctx.arc(0, 12, 22, 0, TAU); ctx.stroke();
      // a little trident emblem
      ctx.strokeStyle = cols[1]; ctx.lineWidth = 2.5; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(0, 26); ctx.lineTo(0, -2); ctx.moveTo(-8, 4); ctx.lineTo(-8, -2); ctx.moveTo(8, 4); ctx.lineTo(8, -2); ctx.moveTo(-8, 4); ctx.lineTo(8, 4); ctx.stroke();
      // shine sweep
      var sh = ((age * 0.6) % 1.6) - 0.3;
      ctx.save(); ctx.beginPath(); ctx.arc(0, 12, 30, 0, TAU); ctx.clip();
      ctx.fillStyle = 'rgba(255,255,255,0.35)'; ctx.beginPath(); ctx.moveTo(-40 + sh * 80, -20); ctx.lineTo(-28 + sh * 80, -20); ctx.lineTo(-48 + sh * 80, 50); ctx.lineTo(-60 + sh * 80, 50); ctx.closePath(); ctx.fill();
      ctx.restore();
      ctx.restore();
      hudText(['BRONZE', 'SILVER', 'GOLD'][m], x, y + 68, 16, cols[0], 'center');
    }
    function drawResults() {
      overlay(Math.min(0.6, endTimer));
      panel(LW / 2 - 340, 96, 680, 604);
      var md = mode();
      hudText(md.id === 'highjump' ? 'HIGH JUMP' : md.id === 'endless' ? 'RUN OVER' : "TIME'S UP!", LW / 2, 156, 52, '#7ff3ff', 'center');
      if (md.id === 'highjump') {
        hudText(fmtScore(game.maxH), LW / 2, 232, 54, '#7ff3ff', 'center');
        coin(LW / 2 + 150, 214, 12); hudText(String(game.gold), LW / 2 + 168, 222, 22, '#ffd34d', 'left');
      } else {
        coin(LW / 2 - 140, 214, 24);
        hudText(String(game.gold), LW / 2 - 105, 232, 50, '#ffd34d', 'left');
      }
      if (game.medal >= 0) drawMedal(LW / 2 - 270, 200, game.medal, endTimer);
      var hbest = loadHeroBest(hero().id);
      if (game.modeBest && md.id === 'highjump') hudText('NEW HIGH JUMP RECORD!', LW / 2, 272, 24, Math.floor(t * 3) % 2 ? '#ff7a2a' : '#7ff3ff', 'center');
      else if (newRecord) hudText('NEW HIGH SCORE!', LW / 2, 272, 24, Math.floor(t * 3) % 2 ? '#ff7a2a' : '#ffd34d', 'center');
      else if (heroRecord) hudText('NEW ' + hero().name.toUpperCase() + ' BEST!', LW / 2, 272, 24, Math.floor(t * 3) % 2 ? '#ff7a2a' : hero().color, 'center');
      else hudText('Best: ' + high + '   ·   ' + hero().name + ' best: ' + hbest, LW / 2, 272, 20, '#cfd8dc', 'center');
      var rows = [
        ['Best combo', game.bestJump ? game.bestJump + ' gold  (' + game.bestTrick.replace(/ …$/, '') + ')' : '—'],
        ['Most trick kinds', String(game.maxCombo)],
        ['Total flips', String(game.totalFlips)],
        ['Highest air', Math.round(game.maxH / 10) + 'm'],
        ['Final jump', game.finalH >= 0 ? Math.round(game.finalH / 10) + 'm' : '—'],
        ['Starslides', String(game.starslides)],
        ['Longest slide', Math.round(game.longestSlide / 10) + 'm'],
        ['Top speed', String(Math.round(game.topSpeed))],
        ['Furthest sight', game.bestSight >= 0 ? SIGHTS[game.bestSight].name : 'The sea']
      ];
      for (var i = 0; i < rows.length; i++) {
        hudText(rows[i][0], LW / 2 - 20, 306 + i * 21, 17, '#cfd8dc', 'right');
        hudTextFit(rows[i][1], LW / 2 + 10, 306 + i * 21, 17, '#ffffff', 'left', 300);
      }
      // challenges
      var done = game.challenges.filter(function (c) { return c.done; }).length;
      hudText('CHALLENGES  ' + done + '/' + game.challenges.length, LW / 2, 512, 18, '#9dffb0', 'center');
      for (var ci = 0; ci < game.challenges.length; ci++) {
        var cc = game.challenges[ci], cy = 538 + ci * 26;
        hudTextFit((cc.done ? '✓  ' : '✗  ') + cc.def.text, LW / 2 + 60, cy, 17, cc.done ? '#9dffb0' : '#8a9aa6', 'right', 370);
        hudText(cc.done ? '+' + cc.def.gold : cc.def.gold + 'g', LW / 2 + 80, cy, 17, cc.done ? '#ffd34d' : '#6b7a85', 'left');
      }
      rr(ctx, BTN.x, BTN.y, BTN.w, BTN.h, 10);
      var bg = ctx.createLinearGradient(0, BTN.y, 0, BTN.y + BTN.h);
      bg.addColorStop(0, '#3a9a3a'); bg.addColorStop(1, '#1d5e1d');
      ctx.fillStyle = bg; ctx.fill();
      ctx.strokeStyle = '#d6a73e'; ctx.lineWidth = 3; ctx.stroke();
      hudText('Play again', LW / 2, BTN.y + BTN.h / 2 + 2, 30, '#ffffff', 'center', 'middle');
    }

    // ---------- loop ----------
    var raf = 0, last = 0, running = false;
    function frame(ts) {
      raf = requestAnimationFrame(frame);
      var dt = Math.min(0.05, Math.max(0, (ts - last) / 1000)); last = ts;
      if ((window.devicePixelRatio || 1) !== dprSeen && Math.min(window.devicePixelRatio || 1, 3) !== dprSeen) resize();
      pollPad();
      update(dt);
      render();
      if (actx) {
        musicTick();
        var under = state !== 'title' && p.inWater && !p.slide && p.y > 30;
        muffle.frequency.setTargetAtTime(under ? 700 : 18000, actx.currentTime, 0.08);
      }
    }
    // Gamepad (standard mapping): stick / d-pad turn, A or stick-up = swim, B / X or stick-down = roll,
    // Y / RB = ability, Start = pause (or start / play again). Works while the game has focus, like the keyboard.
    var padPrev = {};
    function pollPad() {
      padKeys = {};
      var pads = navigator.getGamepads ? navigator.getGamepads() : [], gp = null;
      for (var i = 0; i < (pads ? pads.length : 0); i++) if (pads[i] && pads[i].connected) { gp = pads[i]; break; }
      if (!gp || !focused) { padPrev = {}; return; }
      var b = function (n) { return !!(gp.buttons[n] && gp.buttons[n].pressed); };
      var ax = gp.axes[0] || 0, ay = gp.axes[1] || 0;
      var now = { left: ax < -0.4 || b(14), right: ax > 0.4 || b(15), up: b(0) || b(7) || ay < -0.6 || b(12), down: b(1) || b(2) || b(6) || ay > 0.6 || b(13),
        ability: b(3) || b(5), start: b(9), a: b(0), select: b(8) };
      var edge = function (k) { return now[k] && !padPrev[k]; };
      if (state === 'play') {
        if (edge('start')) { paused = !paused; }
        if (edge('select')) paused = true;            // Back / Select: hero swap screen
        if (paused) { if (edge('left')) pickHero(-1); if (edge('right')) pickHero(1); if (edge('a')) paused = false; }
        else {
          padKeys = { left: now.left, right: now.right, up: now.up, down: now.down };
          if (edge('ability')) sprint();
        }
      } else if (state === 'title') {
        if (edge('left')) pickHero(-1);
        if (edge('right')) pickHero(1);
        if (edge('up')) pickMode(-1);
        if (edge('down')) pickMode(1);
        if (edge('a') || edge('start')) { audio(); startGame(); }
      } else if (state === 'results' && endTimer > 1 && (edge('a') || edge('start'))) startGame();
      padPrev = now;
    }
    function syncLoop() {
      var should = !destroyed && inView && !document.hidden;
      if (should && !running) { running = true; last = performance.now(); raf = requestAnimationFrame(frame); }
      else if (!should && running) { running = false; cancelAnimationFrame(raf); keys = {}; }
    }

    // ---------- input ----------
    function keyName(e) {
      switch (e.key) {
        case 'ArrowUp': case 'w': case 'W': return 'up';
        case 'ArrowLeft': case 'a': case 'A': return 'left';
        case 'ArrowRight': case 'd': case 'D': return 'right';
        case 'ArrowDown': case 's': case 'S': return 'down';
      }
      switch (e.code) { // physical keys, for non-QWERTY layouts
        case 'KeyW': return 'up';
        case 'KeyA': return 'left';
        case 'KeyD': return 'right';
        case 'KeyS': return 'down';
      }
      return null;
    }
    function onKeyDown(e) {
      audio();
      var isNav = e.key === 'ArrowUp' || e.key === 'ArrowDown' || e.key === 'ArrowLeft' || e.key === 'ArrowRight' || e.key === ' ' || e.code === 'Space';
      if (isNav) e.preventDefault();
      if (e.key === 'Escape') { canvas.blur(); return; }
      if (e.key === 'm' || e.key === 'M') { muted = !muted; if (master) master.gain.value = muted ? 0 : 0.3; return; }
      if (e.key === 'n' || e.key === 'N') { musicOn = !musicOn; if (musicBus) musicBus.gain.value = musicOn ? 0.5 : 0; try { window.localStorage.setItem(HS_KEY + '.music', musicOn ? 'on' : 'off'); } catch (er) { /* ignore */ } return; }
      if ((e.key === 'p' || e.key === 'P') && state === 'play' && !e.repeat) { paused = !paused; keys = {}; return; }
      if ((e.key === 'c' || e.key === 'C') && state === 'play' && !e.repeat) { paused = true; keys = {}; return; }   // C: hero swap screen
      var num = /^[1-9]$/.test(e.key) ? parseInt(e.key, 10) - 1 : -1;
      if (num >= 0 && num < HEROES.length && (state === 'title' || paused) && !e.repeat) { setHero(num); return; }
      if (paused) {
        var pk = keyName(e);
        if (!e.repeat && (pk === 'left' || pk === 'right')) pickHero(pk === 'left' ? -1 : 1);
        if (e.key === 'Enter' || e.key === ' ' || e.code === 'Space') paused = false;
        return;
      }
      var k = keyName(e);
      if (k) keys[k] = true;
      var isSpace = e.key === ' ' || e.code === 'Space';
      if (state === 'title' && (isSpace || e.key === 'Enter')) { startGame(); return; }
      if (state === 'title' && !e.repeat && (k === 'left' || k === 'right')) { pickHero(k === 'left' ? -1 : 1); return; }
      if (state === 'title' && !e.repeat && (k === 'up' || k === 'down')) { pickMode(k === 'up' ? -1 : 1); return; }
      if (state === 'results' && endTimer > 1 && (isSpace || e.key === 'Enter')) { startGame(); return; }
      if (state === 'play' && !e.repeat && (isSpace || e.key === 'Shift')) sprint();
      if (state === 'play' && mode().id === 'endless' && !e.repeat && (e.key === 'r' || e.key === 'R')) { bankCombo(); endRound(); return; }
      if ((state === 'play' || state === 'results') && !e.repeat && (e.key === 'r' || e.key === 'R')) { startGame(); return; }
    }
    function onKeyUp(e) {
      var k = keyName(e);
      if (k) keys[k] = false;
      if (e.key === 'ArrowUp' || e.key === 'ArrowDown' || e.key === 'ArrowLeft' || e.key === 'ArrowRight' || e.key === ' ') e.preventDefault();
    }
    // touch: every finger on the canvas is tracked, and each one presses whichever thumb button it is over
    var touches = {};
    function logical(e) {
      var rect = canvas.getBoundingClientRect();
      return [(e.clientX - rect.left) / rect.width * LW, (e.clientY - rect.top) / rect.height * LH];
    }
    function buttonAt(lx, ly) {
      for (var i = 0; i < TBTN.length; i++) if (Math.hypot(lx - TBTN[i].x, ly - TBTN[i].y) < TBTN[i].r * 1.25) return TBTN[i].k;
      return null;
    }
    function refreshTouch() {
      var tk = {};
      for (var id in touches) { var k = buttonAt(touches[id][0], touches[id][1]); if (k && k !== 'ability') tk[k] = true; }
      touchKeys = tk;
    }
    function onPointerMove(e) {
      if (e.pointerType === 'mouse') hoverL = logical(e);
      if (!touches[e.pointerId]) return;
      touches[e.pointerId] = logical(e); refreshTouch();
    }
    function onPointerUp(e) {
      if (!touches[e.pointerId]) return;
      delete touches[e.pointerId]; refreshTouch();
    }
    function onPointerDown(e) {
      audio();
      var wasFocused = focused;
      try { canvas.focus({ preventScroll: true }); } catch (err) { canvas.focus(); }
      var pos = logical(e), lx = pos[0], ly = pos[1];
      if (e.pointerType === 'touch' && !touchMode) { touchMode = true; canvas.style.touchAction = 'none'; }
      if (state === 'play' && paused) { var gi = wasFocused ? gridAt(lx, ly, PAUSEGRID_Y) : -1; if (gi >= 0) setHero(gi); else paused = false; return; }
      if (state === 'play' && wasFocused && lx >= PBTN.x && lx <= PBTN.x + PBTN.w && ly >= PBTN.y && ly <= PBTN.y + PBTN.h) { paused = true; touches = {}; refreshTouch(); return; }
      if (state === 'play' && touchMode && e.pointerType !== 'mouse') {
        var k = buttonAt(lx, ly);
        if (k) {
          e.preventDefault();
          try { canvas.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
          touches[e.pointerId] = pos; refreshTouch();
          if (k === 'ability') sprint();
          return;
        }
      }
      if (state === 'title') {
        var ti = gridAt(lx, ly, TITLEGRID_Y);
        if (ti >= 0) { if (ti === heroIdx && wasFocused) startGame(); else setHero(ti); }   // click a card to pick, again to go
        else if (lx >= MODEBTN.x && lx <= MODEBTN.x + MODEBTN.w && ly >= MODEBTN.y && ly <= MODEBTN.y + MODEBTN.h) pickMode(ly < MODEBTN.y + MODEBTN.h / 2 && lx < MODEBTN.x + 40 ? -1 : 1);
        else if (wasFocused) startGame(); // first click on the title just focuses, so you can pick a hero
      }
      else if (state === 'results' && endTimer > 0.6 && lx >= BTN.x && lx <= BTN.x + BTN.w && ly >= BTN.y && ly <= BTN.y + BTN.h) startGame();
      else if (state === 'play' && wasFocused && lx >= RBTN.x && lx <= RBTN.x + RBTN.w && ly >= RBTN.y && ly <= RBTN.y + RBTN.h) startGame();
    }
    function onFocus() { focused = true; }
    function onBlur() { focused = false; keys = {}; touches = {}; touchKeys = {}; if (!running) render(); }
    function onVis() { syncLoop(); }

    canvas.addEventListener('keydown', onKeyDown);
    canvas.addEventListener('keyup', onKeyUp);
    canvas.addEventListener('pointerdown', onPointerDown);
    canvas.addEventListener('pointermove', onPointerMove);
    canvas.addEventListener('pointerup', onPointerUp);
    canvas.addEventListener('pointercancel', onPointerUp);
    canvas.addEventListener('focus', onFocus);
    canvas.addEventListener('blur', onBlur);
    document.addEventListener('visibilitychange', onVis);

    var ro = null, io = null;
    if (window.ResizeObserver) { ro = new ResizeObserver(function () { resize(); }); ro.observe(container); }
    else window.addEventListener('resize', resize);
    if (window.IntersectionObserver) {
      io = new IntersectionObserver(function (entries) {
        inView = entries[entries.length - 1].isIntersecting;
        syncLoop();
      }, { threshold: 0 });
      io.observe(canvas);
    }

    resetWorld();
    resize();
    syncLoop();

    return {
      /** Every tunable value: [{ group, key, label, min, max, step, def }]. */
      tuneSpec: TUNE_SPEC.map(function (d) { return Object.assign({}, d); }),
      /** The resizable body parts of a hero: [{ group, key: 'p_head', label, min, max, step, def }]. */
      partSpec: function (id) {
        for (var i = 0; i < HEROES.length; i++) if (HEROES[i].id === id) {
          var out = [];
          (HEROES[i].parts || []).forEach(function (pt) {
            out.push({ group: 'Body parts', part: pt[1], key: 'p_' + pt[0], label: pt[1] + ' size', min: 0.3, max: 2.5, step: 0.01, def: 1 });
            out.push({ group: 'Body parts', part: pt[1], key: 'pl_' + pt[0], label: pt[1] + ' length', min: 0.4, max: 2.2, step: 0.01, def: 1 });
            out.push({ group: 'Body parts', part: pt[1], key: 'pt_' + pt[0], label: pt[1] + ' thickness', min: 0.4, max: 2.2, step: 0.01, def: 1 });
          });
          return out;
        }
        return [];
      },
      heroes: HEROES.map(function (h) { return { id: h.id, name: h.name }; }),
      /** Override look & feel values for a hero, live: tune('ranger', { flex: 2 }). Pass null to reset that hero. */
      tune: function (id, values) {
        if (values === null) delete userTweaks[id];
        else userTweaks[id] = Object.assign(userTweaks[id] || {}, values || {});
        tuneCache = {};
      },
      /** The values in effect for a hero (defaults, the hero's own, then your overrides). */
      getTune: function (id) { return Object.assign({}, tuneFor(id)); },
      /** Only your overrides, ready to save and pass back as the tweaks option. */
      getTweaks: function () { return JSON.parse(JSON.stringify(userTweaks)); },
      /** Jump straight into a run as this hero (mode: 'freestyle' | 'highjump' | 'endless'). */
      play: function (id, modeId) {
        for (var i = 0; i < HEROES.length; i++) if (HEROES[i].id === id) heroIdx = i;
        for (var m = 0; m < MODES.length; m++) if (MODES[m].id === modeId) modeIdx = m;
        startGame();
      },
      /** Let the game swim by itself (it keeps running while unfocused). */
      setAutopilot: function (on) { autopilot = !!on; keys = {}; },
      /** Shake the hero's springs to preview them: 'flop' | 'whip' | 'twist'. */
      kick: function (kind) {
        if (!p) return;
        var s = Math.random() < 0.5 ? -1 : 1, im = TU().impact;
        if (kind === 'flop') { p.spSv += s * 2.6 * im; p.spKv += -s * 1.8 * im; p.stun = Math.max(p.stun, 0.8); p.sq = -0.32; p.sqv = 0; p.wobv = s * 7; }
        else if (kind === 'twist') { p.spKv += s * 3.2 * im; p.capeV += s * 10; p.hairV += s * 8; }
        else { p.spSv += s * 1.6 * im; p.sq = 0.2; p.sqv = 0; p.capeV += -s * 6; p.hairV += -s * 5; }
      },
      destroy: function () {
        if (destroyed) return;
        destroyed = true;
        running = false;
        cancelAnimationFrame(raf);
        canvas.removeEventListener('keydown', onKeyDown);
        canvas.removeEventListener('keyup', onKeyUp);
        canvas.removeEventListener('pointerdown', onPointerDown);
        canvas.removeEventListener('pointermove', onPointerMove);
        canvas.removeEventListener('pointerup', onPointerUp);
        canvas.removeEventListener('pointercancel', onPointerUp);
        canvas.removeEventListener('focus', onFocus);
        canvas.removeEventListener('blur', onBlur);
        document.removeEventListener('visibilitychange', onVis);
        if (ro) ro.disconnect(); else window.removeEventListener('resize', resize);
        if (io) io.disconnect();
        if (actx) { try { actx.close(); } catch (e) { /* ignore */ } actx = null; }
        if (canvas.parentNode) canvas.parentNode.removeChild(canvas);
      }
    };
  }

  window.SlardarOlympics = { mount: mount };
})();
