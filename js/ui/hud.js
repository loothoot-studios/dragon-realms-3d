import { CONFIG } from '../core/config.js';
import { EVENTS } from '../core/events.js';
import { GAME_STATES } from '../core/gameState.js';

const DEFAULT_DISTRICT_NAMES = Object.freeze({
  district_1: 'Distrito 1 — Neon Core',
  district_2: 'Distrito 2 — Puerto Industrial',
  district_3: 'Distrito 3 — Skyway Downtown',
});

const GEAR_LABELS = Object.freeze(['R', 'N', '1', '2', '3', '4', '5', '6']);

/** Preallocated percentage labels 0%..100% to avoid string allocations in update(). */
const PCT_LABELS = new Array(101);
for (let i = 0; i <= 100; i++) {
  PCT_LABELS[i] = i + '%';
}

/** Preallocated scaleX transforms in 0.5% increments (0..200) to avoid runtime allocations. */
const NITRO_TRANSFORMS = new Array(201);
for (let i = 0; i <= 200; i++) {
  NITRO_TRANSFORMS[i] = 'scaleX(' + (i / 200).toFixed(3) + ')';
}

const TACHO_START_ANGLE = Math.PI * 0.78;
const TACHO_END_ANGLE = Math.PI * 2.22;
const TACHO_SWEEP = TACHO_END_ANGLE - TACHO_START_ANGLE;
const RAD_TO_DEG = 180 / Math.PI;

/**
 * Clamps a numeric value to [min, max].
 * @param {number} v
 * @param {number} min
 * @param {number} max
 * @returns {number}
 */
function clamp(v, min, max) {
  return v < min ? min : v > max ? max : v;
}

/**
 * Creates a label-value row inside the debug grid.
 * @param {HTMLElement} grid
 * @param {string} labelText
 * @param {string} initialValue
 * @returns {HTMLSpanElement} Value span reference.
 */
function createDebugRow(grid, labelText, initialValue) {
  const label = document.createElement('span');
  label.className = 'debug-label';
  label.textContent = labelText;

  const val = document.createElement('span');
  val.className = 'debug-val';
  val.textContent = initialValue;

  grid.appendChild(label);
  grid.appendChild(val);
  return val;
}

/**
 * Creates the HUD system (tachometer canvas, digital speed, gear, drift badge, nitro bar,
 * district pill, perf indicator, touch toggle button, and F3 debug overlay).
 * Adheres to <= 15 Hz DOM refresh and writes only on changed values.
 * @returns {{
 *   init: (ctx: object) => void,
 *   update: (dt: number) => void,
 *   render: (alpha: number) => void,
 *   dispose: () => void
 * }} HUD GameSystem instance.
 */
export function createHud() {
  /** @type {object | null} */
  let ctx = null;

  /** @type {HTMLElement | null} */
  let hudRoot = null;
  /** @type {HTMLElement | null} */
  let debugOverlay = null;

  /** @type {HTMLElement | null} */
  let topLeftEl = null;
  /** @type {HTMLElement | null} */
  let topRightEl = null;
  /** @type {HTMLElement | null} */
  let bottomRightEl = null;
  /** @type {HTMLSpanElement | null} */
  let districtNameEl = null;
  /** @type {HTMLSpanElement | null} */
  let perfFpsEl = null;
  /** @type {HTMLSpanElement | null} */
  let perfQualityEl = null;
  /** @type {HTMLButtonElement | null} */
  let touchToggleBtn = null;

  /** @type {HTMLSpanElement | null} */
  let moneyValueEl = null;
  /** @type {HTMLSpanElement | null} */
  let repLevelEl = null;
  /** @type {HTMLSpanElement | null} */
  let repValueEl = null;
  /** @type {HTMLElement | null} */
  let repFillEl = null;
  /** @type {HTMLButtonElement | null} */
  let muteBtn = null;
  /** @type {Element | null} */
  let muteWavesEl = null;
  /** @type {Element | null} */
  let muteCrossEl = null;
  /** @type {HTMLButtonElement | null} */
  let pauseBtn = null;

  /** @type {HTMLCanvasElement | null} */
  let tachoCanvas = null;
  /** @type {CanvasRenderingContext2D | null} */
  let tachoCtx = null;
  /** @type {HTMLSpanElement | null} */
  let speedValueEl = null;
  /** @type {HTMLSpanElement | null} */
  let gearEl = null;
  /** @type {HTMLSpanElement | null} */
  let driftBadgeEl = null;
  /** @type {HTMLElement | null} */
  let nitroBoxEl = null;
  /** @type {HTMLSpanElement | null} */
  let nitroPctEl = null;
  /** @type {HTMLElement | null} */
  let nitroFillEl = null;

  /** @type {HTMLSpanElement | null} */
  let dbgFpsEl = null;
  /** @type {HTMLSpanElement | null} */
  let dbg1LowEl = null;
  /** @type {HTMLSpanElement | null} */
  let dbgFrameMsEl = null;
  /** @type {HTMLSpanElement | null} */
  let dbgCallsEl = null;
  /** @type {HTMLSpanElement | null} */
  let dbgTrisEl = null;
  /** @type {HTMLSpanElement | null} */
  let dbgMemEl = null;
  /** @type {HTMLSpanElement | null} */
  let dbgQualityEl = null;
  /** @type {HTMLSpanElement | null} */
  let dbgCoordsEl = null;
  /** @type {HTMLSpanElement | null} */
  let dbgHeadingEl = null;

  /** @type {Record<string, string>} */
  const districtNames = Object.create(null);
  districtNames.district_1 = DEFAULT_DISTRICT_NAMES.district_1;
  districtNames.district_2 = DEFAULT_DISTRICT_NAMES.district_2;
  districtNames.district_3 = DEFAULT_DISTRICT_NAMES.district_3;

  const fallbackCarState = {
    position: { x: 0, y: 0, z: 0 },
    heading: 0,
    speed: 0,
    rpm: 1000,
    gear: 1,
    nitro: 1,
    drifting: false,
    maxRpm: 8000,
  };

  /** @type {Array<() => void>} */
  const unsubs = [];
  const muteTogglePayload = { toggle: true };

  let minUpdateDt = CONFIG.HUD.MIN_UPDATE_DT;
  let hudAccum = 0;
  let debugVisible = false;
  let hudVisible = true;
  let canvasWidth = 220;
  let canvasHeight = 194;
  let canvasDpr = 1;

  // Cached primitive states to skip unchanged DOM/canvas writes
  let cachedSpeedKmh = -1;
  let cachedGearIdx = -99;
  let cachedDrifting = false;
  let cachedNitroStep = -1;
  let cachedNitroPct = -1;
  let cachedNitroBoosting = false;
  let cachedRpmStep = -1;
  let cachedMaxRpm = -1;
  let cachedCanvasDrift = false;
  let cachedDistrictId = '';
  let cachedPerfFps = -1;
  let cachedQuality = '';
  let cachedTouchVisible = false;

  let cachedMoney = -1;
  let cachedRep = -1;
  let cachedRepLevel = -1;
  let cachedRepStep = -1;
  let cachedMuted = false;

  let cachedDbgFps = -1;
  let cachedDbg1Low = -1;
  let cachedDbgFrameMs10 = -1;
  let cachedDbgCalls = -1;
  let cachedDbgTris = -1;
  let cachedDbgGeos = -1;
  let cachedDbgTexs = -1;
  let cachedDbgQuality = '';
  let cachedDbgX10 = 999999;
  let cachedDbgZ10 = 999999;
  let cachedDbgHdg = -999;

  /**
   * Sizes the tachometer canvas according to element layout and capped DPR.
   */
  function sizeTachoCanvas() {
    if (!tachoCanvas || typeof window === 'undefined') return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const rectW = tachoCanvas.clientWidth || 180;
    const rectH = tachoCanvas.clientHeight || 158;
    const targetW = Math.max(120, Math.round(rectW * dpr));
    const targetH = Math.max(104, Math.round(rectH * dpr));
    if (tachoCanvas.width !== targetW || tachoCanvas.height !== targetH || canvasDpr !== dpr) {
      tachoCanvas.width = targetW;
      tachoCanvas.height = targetH;
      canvasWidth = rectW;
      canvasHeight = rectH;
      canvasDpr = dpr;
      cachedRpmStep = -1;
    }
  }

  /**
   * Draws the neon RPM arc gauge and needle on the dedicated canvas.
   * Zero allocations.
   * @param {number} rpm - Engine RPM.
   * @param {number} maxRpm - Engine redline RPM.
   * @param {boolean} drifting - Active drift indicator.
   */
  function drawTachometer(rpm, maxRpm, drifting) {
    if (!tachoCtx || !tachoCanvas) return;
    const g = tachoCtx;
    const w = canvasWidth;
    const h = canvasHeight;

    g.setTransform(canvasDpr, 0, 0, canvasDpr, 0, 0);
    g.clearRect(0, 0, w, h);

    const cx = w * 0.5;
    const cy = h * 0.54;
    const radius = Math.max(24, Math.min(w, h) * 0.46);
    const ratio = clamp(rpm / Math.max(1000, maxRpm), 0, 1);
    const activeAngle = TACHO_START_ANGLE + TACHO_SWEEP * ratio;
    const redlineStart = TACHO_START_ANGLE + TACHO_SWEEP * 0.82;

    // Outer dark track
    g.lineCap = 'round';
    g.lineWidth = 7;
    g.strokeStyle = 'rgba(143, 163, 199, 0.16)';
    g.beginPath();
    g.arc(cx, cy, radius, TACHO_START_ANGLE, TACHO_END_ANGLE, false);
    g.stroke();

    // Redline zone base
    g.lineWidth = 7;
    g.strokeStyle = 'rgba(255, 42, 133, 0.34)';
    g.beginPath();
    g.arc(cx, cy, radius, redlineStart, TACHO_END_ANGLE, false);
    g.stroke();

    // Active neon arc
    if (ratio > 0.005) {
      g.lineWidth = 7;
      g.strokeStyle = ratio >= 0.82 ? '#ff2a85' : drifting ? '#ffb300' : '#00e5ff';
      g.beginPath();
      g.arc(cx, cy, radius, TACHO_START_ANGLE, activeAngle, false);
      g.stroke();
    }

    // Inner subtle ring
    g.lineWidth = 1.5;
    g.strokeStyle = 'rgba(0, 229, 255, 0.25)';
    g.beginPath();
    g.arc(cx, cy, radius - 9, TACHO_START_ANGLE, TACHO_END_ANGLE, false);
    g.stroke();

    // Tick marks (8 segments)
    const tickCount = 8;
    const innerR = radius - 10;
    const outerR = radius - 4;
    g.lineWidth = 1.5;
    for (let i = 0; i <= tickCount; i++) {
      const t = i / tickCount;
      const a = TACHO_START_ANGLE + TACHO_SWEEP * t;
      const cosA = Math.cos(a);
      const sinA = Math.sin(a);
      g.strokeStyle = t >= 0.82 ? '#ff2a85' : 'rgba(241, 245, 255, 0.65)';
      g.beginPath();
      g.moveTo(cx + cosA * innerR, cy + sinA * innerR);
      g.lineTo(cx + cosA * outerR, cy + sinA * outerR);
      g.stroke();
    }

    // Needle tip accent near active angle
    const tipInner = radius - 10;
    const tipOuter = radius + 2;
    const cosN = Math.cos(activeAngle);
    const sinN = Math.sin(activeAngle);
    g.lineWidth = 2.5;
    g.strokeStyle = ratio >= 0.82 ? '#ff2a85' : '#f1f5ff';
    g.beginPath();
    g.moveTo(cx + cosN * tipInner, cy + sinN * tipInner);
    g.lineTo(cx + cosN * tipOuter, cy + sinN * tipOuter);
    g.stroke();
  }

  /**
   * Applies visibility state for #hud-root based on current GameState.
   * @param {string} stateName
   */
  function applyGameStateVisibility(stateName) {
    const shouldShow = stateName === GAME_STATES.FREE_ROAM || stateName === GAME_STATES.RACE;
    if (shouldShow === hudVisible || !hudRoot) return;
    hudVisible = shouldShow;
    if (hudVisible) {
      hudRoot.classList.remove('is-hidden');
    } else {
      hudRoot.classList.add('is-hidden');
    }
  }

  /**
   * Applies debug overlay visibility.
   * @param {boolean} enabled
   */
  function setDebugVisible(enabled) {
    debugVisible = Boolean(enabled);
    if (!debugOverlay) return;
    if (debugVisible) {
      debugOverlay.classList.remove('is-hidden');
      // Force refresh of debug labels on next tick
      cachedDbgFps = -1;
      cachedDbgCalls = -1;
      cachedDbgX10 = 999999;
      hudAccum = minUpdateDt;
    } else {
      debugOverlay.classList.add('is-hidden');
    }
  }

  /**
   * Syncs the touch-controls toggle button state and HUD shift class.
   * @param {boolean} visible
   */
  function syncTouchToggleUI(visible) {
    if (visible === cachedTouchVisible) return;
    cachedTouchVisible = visible;
    if (touchToggleBtn) {
      touchToggleBtn.setAttribute('aria-pressed', visible ? 'true' : 'false');
      if (visible) {
        touchToggleBtn.classList.add('is-active');
      } else {
        touchToggleBtn.classList.remove('is-active');
      }
    }
    if (hudRoot) {
      if (visible) {
        hudRoot.classList.add('hud-with-touch');
      } else {
        hudRoot.classList.remove('hud-with-touch');
      }
    }
  }

  /**
   * Formats integer currency with dot thousands separator (Spanish locale style) without Intl allocations.
   * Only called when balance integer changes.
   * @param {number} amount
   * @returns {string}
   */
  function formatMoneyInt(amount) {
    const n = Math.max(0, Math.round(amount || 0));
    if (n < 1000) return String(n);
    const s = String(n);
    let out = '';
    let count = 0;
    for (let i = s.length - 1; i >= 0; i--) {
      if (count === 3) {
        out = '.' + out;
        count = 0;
      }
      out = s[i] + out;
      count++;
    }
    return out;
  }

  /**
   * Updates money pill text only when integer balance changes.
   * @param {number} balance
   */
  function writeMoney(balance) {
    const bInt = Math.round(balance || 0);
    if (bInt !== cachedMoney && moneyValueEl) {
      cachedMoney = bInt;
      moneyValueEl.textContent = formatMoneyInt(bInt);
    }
  }

  /**
   * Updates reputation level, total REP, and level progress bar only on change.
   * @param {number} rep
   * @param {number} level
   * @param {number} progress
   */
  function writeReputation(rep, level, progress) {
    const rInt = Math.max(0, Math.round(rep || 0));
    const lvl = Math.max(1, Math.round(level || 1));
    if (lvl !== cachedRepLevel && repLevelEl) {
      cachedRepLevel = lvl;
      repLevelEl.textContent = 'NVL ' + lvl;
    }
    if (rInt !== cachedRep && repValueEl) {
      cachedRep = rInt;
      repValueEl.textContent = rInt + ' REP';
    }
    const step = Math.round(clamp(progress || 0, 0, 1) * 200);
    if (step !== cachedRepStep && repFillEl) {
      cachedRepStep = step;
      repFillEl.style.transform = NITRO_TRANSFORMS[step];
    }
  }

  /**
   * Syncs the Audio Mute button visual state and SVG speaker waves / cross groups.
   * @param {boolean} muted
   */
  function syncMuteButtonUI(muted) {
    const next = Boolean(muted);
    cachedMuted = next;
    if (!muteBtn) return;
    muteBtn.setAttribute('aria-pressed', next ? 'true' : 'false');
    muteBtn.setAttribute('aria-label', next ? 'Activar sonido' : 'Silenciar sonido');
    if (next) {
      muteBtn.classList.add('is-muted');
    } else {
      muteBtn.classList.remove('is-muted');
    }
    if (muteWavesEl) {
      if (next) muteWavesEl.classList.add('is-hidden');
      else muteWavesEl.classList.remove('is-hidden');
    }
    if (muteCrossEl) {
      if (next) muteCrossEl.classList.remove('is-hidden');
      else muteCrossEl.classList.add('is-hidden');
    }
  }

  function onTouchToggleClick() {
    if (!ctx) return;
    const tc = ctx.getSystem('touchControls');
    if (tc && typeof tc.toggle === 'function') {
      const nextVisible = tc.toggle();
      syncTouchToggleUI(Boolean(nextVisible));
    }
  }

  function onMuteClick() {
    if (!ctx) return;
    const hasCarAudio =
      typeof ctx.getSystem === 'function' && Boolean(ctx.getSystem('carAudio'));
    if (ctx.bus && typeof ctx.bus.emit === 'function') {
      ctx.bus.emit(EVENTS.AUDIO_MUTE_SET, muteTogglePayload);
    }
    if (!hasCarAudio) {
      syncMuteButtonUI(!cachedMuted);
    }
  }

  function onPauseClick() {
    if (!ctx || typeof ctx.getSystem !== 'function') return;
    const menus = ctx.getSystem('menus');
    if (menus && typeof menus.openPause === 'function') {
      menus.openPause();
    } else if (ctx.state && typeof ctx.state.setState === 'function') {
      ctx.state.setState(GAME_STATES.MENU, { source: 'hud_pause' });
    }
  }

  function onWindowResize() {
    sizeTachoCanvas();
  }

  /**
   * Parses static inline SVG markup once at init time via HTML5 <template> (no external URLs).
   * @param {string} svgMarkup
   * @returns {Element | null}
   */
  function createStaticSvg(svgMarkup) {
    const tpl = document.createElement('template');
    tpl.innerHTML = svgMarkup;
    return tpl.content.firstElementChild;
  }

  /**
   * Builds static DOM nodes inside #hud-root and #debug-overlay once.
   */
  function buildDom() {
    if (hudRoot) {
      const existingMinimap = hudRoot.querySelector('.hud-minimap-wrap');
      hudRoot.textContent = '';

      // Top-left cluster: minimap slot + pills row
      topLeftEl = document.createElement('div');
      topLeftEl.id = 'hud-top-left';

      const minimapSlot = document.createElement('div');
      minimapSlot.id = 'hud-minimap-slot';
      minimapSlot.className = 'hud-minimap-slot';
      if (existingMinimap) {
        minimapSlot.appendChild(existingMinimap);
      }

      const topLeftPills = document.createElement('div');
      topLeftPills.className = 'hud-top-left-pills';

      const districtPill = document.createElement('div');
      districtPill.className = 'hud-district-pill';
      const districtDot = document.createElement('span');
      districtDot.className = 'hud-district-dot';
      districtDot.setAttribute('aria-hidden', 'true');
      districtNameEl = document.createElement('span');
      districtNameEl.className = 'hud-district-name';
      districtNameEl.textContent = districtNames.district_1;
      districtPill.appendChild(districtDot);
      districtPill.appendChild(districtNameEl);

      const perfPill = document.createElement('div');
      perfPill.className = 'hud-perf-pill';
      perfFpsEl = document.createElement('span');
      perfFpsEl.className = 'hud-perf-fps';
      perfFpsEl.textContent = '60';
      const fpsLabel = document.createElement('span');
      fpsLabel.textContent = 'FPS';
      const sep = document.createElement('span');
      sep.setAttribute('aria-hidden', 'true');
      sep.textContent = '·';
      perfQualityEl = document.createElement('span');
      perfQualityEl.className = 'hud-perf-quality';
      perfQualityEl.textContent = 'PC';
      perfPill.appendChild(perfFpsEl);
      perfPill.appendChild(fpsLabel);
      perfPill.appendChild(sep);
      perfPill.appendChild(perfQualityEl);

      touchToggleBtn = document.createElement('button');
      touchToggleBtn.type = 'button';
      touchToggleBtn.id = 'hud-touch-toggle';
      touchToggleBtn.className = 'hud-touch-toggle';
      touchToggleBtn.setAttribute('aria-pressed', 'false');
      touchToggleBtn.setAttribute('aria-label', 'Mostrar u ocultar controles táctiles');
      touchToggleBtn.textContent = 'Táctil';
      touchToggleBtn.addEventListener('click', onTouchToggleClick);

      topLeftPills.appendChild(districtPill);
      topLeftPills.appendChild(perfPill);
      topLeftPills.appendChild(touchToggleBtn);

      topLeftEl.appendChild(minimapSlot);
      topLeftEl.appendChild(topLeftPills);

      // Top-right cluster: $ Money, ★ REP / Lvl, Audio Mute (>=48px), Pause (>=48px)
      topRightEl = document.createElement('div');
      topRightEl.id = 'hud-top-right';

      const moneyPill = document.createElement('div');
      moneyPill.className = 'hud-stat-pill hud-money-pill';
      moneyPill.setAttribute('aria-label', 'Dinero disponible');
      const moneySym = document.createElement('span');
      moneySym.className = 'hud-money-symbol';
      moneySym.textContent = '$';
      moneyValueEl = document.createElement('span');
      moneyValueEl.className = 'hud-money-value';
      moneyValueEl.textContent = '1.000';
      moneyPill.appendChild(moneySym);
      moneyPill.appendChild(moneyValueEl);

      const repPill = document.createElement('div');
      repPill.className = 'hud-stat-pill hud-rep-pill';
      repPill.setAttribute('aria-label', 'Reputación y nivel');
      const repRow = document.createElement('div');
      repRow.className = 'hud-rep-row';
      const repStar = document.createElement('span');
      repStar.className = 'hud-rep-star';
      repStar.setAttribute('aria-hidden', 'true');
      repStar.textContent = '★';
      repLevelEl = document.createElement('span');
      repLevelEl.className = 'hud-rep-level';
      repLevelEl.textContent = 'NVL 1';
      const repSep = document.createElement('span');
      repSep.className = 'hud-rep-sep';
      repSep.setAttribute('aria-hidden', 'true');
      repSep.textContent = '·';
      repValueEl = document.createElement('span');
      repValueEl.className = 'hud-rep-value';
      repValueEl.textContent = '0 REP';
      repRow.appendChild(repStar);
      repRow.appendChild(repLevelEl);
      repRow.appendChild(repSep);
      repRow.appendChild(repValueEl);

      const repTrack = document.createElement('div');
      repTrack.className = 'hud-rep-track';
      repFillEl = document.createElement('div');
      repFillEl.className = 'hud-rep-fill';
      repTrack.appendChild(repFillEl);
      repPill.appendChild(repRow);
      repPill.appendChild(repTrack);

      muteBtn = document.createElement('button');
      muteBtn.type = 'button';
      muteBtn.id = 'hud-mute-btn';
      muteBtn.className = 'hud-icon-btn hud-mute-btn';
      muteBtn.setAttribute('aria-pressed', 'false');
      muteBtn.setAttribute('aria-label', 'Silenciar sonido');
      const muteSvg = createStaticSvg(
        '<svg viewBox="0 0 24 24" aria-hidden="true">' +
          '<polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"></polygon>' +
          '<g class="hud-svg-waves"><path d="M15.54 8.46a5 5 0 0 1 0 7.07"></path><path d="M19.07 4.93a10 10 0 0 1 0 14.14"></path></g>' +
          '<g class="hud-svg-cross is-hidden"><line x1="22" y1="9" x2="16" y2="15"></line><line x1="16" y1="9" x2="22" y2="15"></line></g>' +
          '</svg>'
      );
      if (muteSvg) {
        muteWavesEl = muteSvg.querySelector('.hud-svg-waves');
        muteCrossEl = muteSvg.querySelector('.hud-svg-cross');
        muteBtn.appendChild(muteSvg);
      }
      muteBtn.addEventListener('click', onMuteClick);

      pauseBtn = document.createElement('button');
      pauseBtn.type = 'button';
      pauseBtn.id = 'hud-pause-btn';
      pauseBtn.className = 'hud-icon-btn hud-pause-btn';
      pauseBtn.setAttribute('aria-label', 'Pausar juego');
      const pauseSvg = createStaticSvg(
        '<svg viewBox="0 0 24 24" aria-hidden="true">' +
          '<rect x="6" y="4" width="4" height="16" rx="1"></rect>' +
          '<rect x="14" y="4" width="4" height="16" rx="1"></rect>' +
          '</svg>'
      );
      if (pauseSvg) {
        pauseBtn.appendChild(pauseSvg);
      }
      pauseBtn.addEventListener('click', onPauseClick);

      topRightEl.appendChild(moneyPill);
      topRightEl.appendChild(repPill);
      topRightEl.appendChild(muteBtn);
      topRightEl.appendChild(pauseBtn);

      // Bottom-right gauge cluster
      bottomRightEl = document.createElement('div');
      bottomRightEl.id = 'hud-bottom-right';

      const gaugeWrap = document.createElement('div');
      gaugeWrap.className = 'hud-gauge-wrap';

      tachoCanvas = document.createElement('canvas');
      tachoCanvas.className = 'hud-tacho-canvas';
      tachoCanvas.setAttribute('aria-hidden', 'true');
      tachoCtx = tachoCanvas.getContext('2d');

      const readout = document.createElement('div');
      readout.className = 'hud-gauge-readout';

      const speedRow = document.createElement('div');
      speedRow.className = 'hud-speed-row';
      speedValueEl = document.createElement('span');
      speedValueEl.className = 'hud-speed-value';
      speedValueEl.textContent = '0';
      const speedUnit = document.createElement('span');
      speedUnit.className = 'hud-speed-unit';
      speedUnit.textContent = 'km/h';
      speedRow.appendChild(speedValueEl);
      speedRow.appendChild(speedUnit);

      const gearRow = document.createElement('div');
      gearRow.className = 'hud-gear-row';
      gearEl = document.createElement('span');
      gearEl.className = 'hud-gear-badge';
      gearEl.textContent = '1';
      driftBadgeEl = document.createElement('span');
      driftBadgeEl.className = 'hud-drift-badge';
      driftBadgeEl.textContent = 'DRIFT';
      gearRow.appendChild(gearEl);
      gearRow.appendChild(driftBadgeEl);

      readout.appendChild(speedRow);
      readout.appendChild(gearRow);
      gaugeWrap.appendChild(tachoCanvas);
      gaugeWrap.appendChild(readout);

      // Nitro bar
      nitroBoxEl = document.createElement('div');
      nitroBoxEl.className = 'hud-nitro-box';
      const nitroHeader = document.createElement('div');
      nitroHeader.className = 'hud-nitro-header';
      const nitroLabel = document.createElement('span');
      nitroLabel.textContent = 'NITRO';
      nitroPctEl = document.createElement('span');
      nitroPctEl.className = 'hud-nitro-pct';
      nitroPctEl.textContent = '100%';
      nitroHeader.appendChild(nitroLabel);
      nitroHeader.appendChild(nitroPctEl);

      const nitroTrack = document.createElement('div');
      nitroTrack.className = 'hud-nitro-track';
      nitroFillEl = document.createElement('div');
      nitroFillEl.className = 'hud-nitro-fill';
      nitroTrack.appendChild(nitroFillEl);

      nitroBoxEl.appendChild(nitroHeader);
      nitroBoxEl.appendChild(nitroTrack);

      bottomRightEl.appendChild(gaugeWrap);
      bottomRightEl.appendChild(nitroBoxEl);

      hudRoot.appendChild(topLeftEl);
      hudRoot.appendChild(topRightEl);
      hudRoot.appendChild(bottomRightEl);
    }

    if (debugOverlay) {
      debugOverlay.textContent = '';
      const title = document.createElement('div');
      title.className = 'debug-title';
      title.textContent = 'TELEMETRÍA (F3)';

      const grid = document.createElement('div');
      grid.className = 'debug-grid';
      dbgFpsEl = createDebugRow(grid, 'FPS', '60');
      dbg1LowEl = createDebugRow(grid, '1% low', '60');
      dbgFrameMsEl = createDebugRow(grid, 'Frame', '16.7 ms');
      dbgCallsEl = createDebugRow(grid, 'Draw calls', '0');
      dbgTrisEl = createDebugRow(grid, 'Triángulos', '0');
      dbgMemEl = createDebugRow(grid, 'Geom / Tex', '0 / 0');
      dbgQualityEl = createDebugRow(grid, 'Calidad', 'PC');
      dbgCoordsEl = createDebugRow(grid, 'Coords', '0.0, 0.0');
      dbgHeadingEl = createDebugRow(grid, 'Rumbo', '0°');

      debugOverlay.appendChild(title);
      debugOverlay.appendChild(grid);
    }
  }

  /**
   * Initializes HUD DOM, canvas, and event listeners.
   * @param {object} context - Shared game context (ctx).
   */
  function init(context) {
    ctx = context;
    const cfg = (ctx && ctx.config) || CONFIG;
    minUpdateDt = cfg.HUD.MIN_UPDATE_DT;

    cachedMoney = -1;
    cachedRep = -1;
    cachedRepLevel = -1;
    cachedRepStep = -1;

    if (typeof document !== 'undefined') {
      hudRoot = document.getElementById('hud-root');
      debugOverlay = document.getElementById('debug-overlay');
    }

    buildDom();
    sizeTachoCanvas();
    drawTachometer(fallbackCarState.rpm, fallbackCarState.maxRpm, false);

    // Populate initial economy, reputation, and audio states
    const econSys = ctx && typeof ctx.getSystem === 'function' ? ctx.getSystem('economy') : null;
    const initialBalance =
      econSys && typeof econSys.getBalance === 'function'
        ? econSys.getBalance()
        : cfg.ECONOMY.INITIAL_MONEY;
    writeMoney(initialBalance);

    const repSys = ctx && typeof ctx.getSystem === 'function' ? ctx.getSystem('reputation') : null;
    const initRep =
      repSys && typeof repSys.getRep === 'function' ? repSys.getRep() : cfg.ECONOMY.INITIAL_REP;
    const initLvl =
      repSys && typeof repSys.getLevel === 'function'
        ? repSys.getLevel()
        : Math.floor(initRep / cfg.ECONOMY.REP_PER_LEVEL) + 1;
    const initProg =
      repSys && typeof repSys.getProgressToNextLevel === 'function'
        ? repSys.getProgressToNextLevel()
        : (initRep % cfg.ECONOMY.REP_PER_LEVEL) / cfg.ECONOMY.REP_PER_LEVEL;
    writeReputation(initRep, initLvl, initProg);

    const audioSys = ctx && typeof ctx.getSystem === 'function' ? ctx.getSystem('carAudio') : null;
    syncMuteButtonUI(
      Boolean(audioSys && typeof audioSys.isMuted === 'function' && audioSys.isMuted())
    );

    // Check URL debug flag in case coreBridge emitted DEBUG_TOGGLED before hud.init()
    let initialDebug = false;
    if (typeof window !== 'undefined') {
      const search = window.location ? window.location.search : '';
      const params = new URLSearchParams(search);
      initialDebug = params.get('debug') === '1' || Boolean(window.__GAME_DEBUG__);
      window.addEventListener('resize', onWindowResize);
    }
    setDebugVisible(initialDebug);

    if (ctx && ctx.state && typeof ctx.state.getState === 'function') {
      applyGameStateVisibility(ctx.state.getState());
    }

    const tc = ctx && typeof ctx.getSystem === 'function' ? ctx.getSystem('touchControls') : null;
    if (tc && typeof tc.isVisible === 'function') {
      syncTouchToggleUI(Boolean(tc.isVisible()));
    }

    const bus = ctx && ctx.bus;
    if (bus && typeof bus.on === 'function') {
      unsubs.push(
        bus.on(EVENTS.DEBUG_TOGGLED, (payload) => {
          setDebugVisible(Boolean(payload && payload.enabled));
        })
      );

      unsubs.push(
        bus.on(EVENTS.DISTRICT_ENTERED, (payload) => {
          if (!payload || !payload.districtId) return;
          if (payload.name) {
            districtNames[payload.districtId] = payload.name;
          }
          if (payload.districtId !== cachedDistrictId && districtNameEl) {
            cachedDistrictId = payload.districtId;
            districtNameEl.textContent = districtNames[payload.districtId] || payload.districtId;
          }
        })
      );

      unsubs.push(
        bus.on(EVENTS.STATE_CHANGED, (payload) => {
          if (payload && payload.current) {
            applyGameStateVisibility(payload.current);
          }
        })
      );

      unsubs.push(
        bus.on(EVENTS.QUALITY_CHANGED, (payload) => {
          if (!payload || !payload.current) return;
          if (payload.current !== cachedQuality && perfQualityEl) {
            cachedQuality = payload.current;
            perfQualityEl.textContent = cachedQuality;
          }
        })
      );

      unsubs.push(
        bus.on(EVENTS.MONEY_CHANGED, (payload) => {
          if (payload && typeof payload.balance === 'number') {
            writeMoney(payload.balance);
          }
        })
      );

      unsubs.push(
        bus.on(EVENTS.REP_CHANGED, (payload) => {
          if (!payload || typeof payload.rep !== 'number') return;
          const perLvl = cfg.ECONOMY.REP_PER_LEVEL || 500;
          const rSys =
            ctx && typeof ctx.getSystem === 'function' ? ctx.getSystem('reputation') : null;
          const prog =
            rSys && typeof rSys.getProgressToNextLevel === 'function'
              ? rSys.getProgressToNextLevel()
              : (payload.rep % perLvl) / perLvl;
          const lvl = payload.level || Math.floor(payload.rep / perLvl) + 1;
          writeReputation(payload.rep, lvl, prog);
        })
      );

      unsubs.push(
        bus.on(EVENTS.AUDIO_STATE_CHANGED, (payload) => {
          if (payload) {
            syncMuteButtonUI(Boolean(payload.muted));
          }
        })
      );

      unsubs.push(
        bus.on(EVENTS.HUD_UPDATE, (payload) => {
          if (!payload) return;
          fallbackCarState.speed = payload.speedMs || 0;
          fallbackCarState.rpm = payload.rpm || 1000;
          fallbackCarState.maxRpm = payload.maxRpm || 8000;
          fallbackCarState.gear = payload.gear !== undefined ? payload.gear : 1;
          fallbackCarState.nitro = payload.nitro !== undefined ? payload.nitro : 1;
          fallbackCarState.drifting = Boolean(payload.drifting);
          fallbackCarState.heading = payload.heading || 0;
          fallbackCarState.position.x = payload.x || 0;
          fallbackCarState.position.z = payload.z || 0;
        })
      );
    }

    // Trigger immediate population on first fixed update
    hudAccum = minUpdateDt;
  }

  /**
   * Updates HUD values at <= 15 Hz, mutating DOM/canvas only when cached values change.
   * Zero allocations.
   * @param {number} dt - Fixed step duration in seconds.
   */
  function update(dt) {
    if (!ctx) return;

    hudAccum += dt;
    if (hudAccum < minUpdateDt) return;
    hudAccum = 0;

    const tc = typeof ctx.getSystem === 'function' ? ctx.getSystem('touchControls') : null;
    if (tc && typeof tc.isVisible === 'function') {
      syncTouchToggleUI(Boolean(tc.isVisible()));
    }

    const econSys = typeof ctx.getSystem === 'function' ? ctx.getSystem('economy') : null;
    if (econSys && typeof econSys.getBalance === 'function') {
      writeMoney(econSys.getBalance());
    }

    const repSys = typeof ctx.getSystem === 'function' ? ctx.getSystem('reputation') : null;
    if (repSys && typeof repSys.getRep === 'function') {
      const rVal = repSys.getRep();
      const rLvl = typeof repSys.getLevel === 'function' ? repSys.getLevel() : 1;
      const rProg =
        typeof repSys.getProgressToNextLevel === 'function'
          ? repSys.getProgressToNextLevel()
          : 0;
      writeReputation(rVal, rLvl, rProg);
    }

    const audioSys = typeof ctx.getSystem === 'function' ? ctx.getSystem('carAudio') : null;
    if (audioSys && typeof audioSys.isMuted === 'function') {
      const mutedNow = Boolean(audioSys.isMuted());
      if (mutedNow !== cachedMuted) {
        syncMuteButtonUI(mutedNow);
      }
    }

    const perfMetrics = ctx.perf && typeof ctx.perf.getMetrics === 'function' ? ctx.perf.getMetrics() : null;
    if (perfMetrics) {
      const fpsInt = Math.round(perfMetrics.fps || 0);
      if (fpsInt !== cachedPerfFps && perfFpsEl) {
        cachedPerfFps = fpsInt;
        perfFpsEl.textContent = String(fpsInt);
      }
      const q = perfMetrics.quality || 'PC';
      if (q !== cachedQuality && perfQualityEl) {
        cachedQuality = q;
        perfQualityEl.textContent = q;
      }
    }

    const carSys = typeof ctx.getSystem === 'function' ? ctx.getSystem('playerCar') : null;
    const carState = carSys && typeof carSys.getState === 'function' ? carSys.getState() : fallbackCarState;

    const posX = carState && carState.position ? carState.position.x : 0;
    const posZ = carState && carState.position ? carState.position.z : 0;

    const worldSys = typeof ctx.getSystem === 'function' ? ctx.getSystem('world') : null;
    if (worldSys && typeof worldSys.getDistrictAt === 'function') {
      const districtId = worldSys.getDistrictAt(posX, posZ);
      if (districtId && districtId !== cachedDistrictId && districtNameEl) {
        cachedDistrictId = districtId;
        districtNameEl.textContent = districtNames[districtId] || districtId;
      }
    }

    if (hudVisible && carState) {
      const speedMs = carState.speed || 0;
      const speedKmh = Math.round(speedMs * 3.6);
      if (speedKmh !== cachedSpeedKmh && speedValueEl) {
        cachedSpeedKmh = speedKmh;
        speedValueEl.textContent = String(speedKmh);
      }

      const rawGear = carState.gear !== undefined ? carState.gear : 1;
      const gearIdx = rawGear < 0 ? 0 : rawGear > 6 ? 7 : rawGear + 1;
      if (gearIdx !== cachedGearIdx && gearEl) {
        cachedGearIdx = gearIdx;
        gearEl.textContent = GEAR_LABELS[gearIdx];
      }

      const drifting = Boolean(carState.drifting);
      if (drifting !== cachedDrifting && driftBadgeEl) {
        cachedDrifting = drifting;
        if (drifting) {
          driftBadgeEl.classList.add('is-active');
        } else {
          driftBadgeEl.classList.remove('is-active');
        }
      }

      const nitro = clamp(carState.nitro !== undefined ? carState.nitro : 1, 0, 1);
      const nitroStep = Math.round(nitro * 200);
      if (nitroStep !== cachedNitroStep && nitroFillEl) {
        cachedNitroStep = nitroStep;
        nitroFillEl.style.transform = NITRO_TRANSFORMS[nitroStep];
      }

      const nitroPct = Math.round(nitro * 100);
      if (nitroPct !== cachedNitroPct && nitroPctEl) {
        cachedNitroPct = nitroPct;
        nitroPctEl.textContent = PCT_LABELS[nitroPct];
      }

      const actions = ctx.input && typeof ctx.input.getActions === 'function' ? ctx.input.getActions() : null;
      const boosting = Boolean(actions && actions.nitro && nitro > 0.01);
      if (boosting !== cachedNitroBoosting && nitroBoxEl) {
        cachedNitroBoosting = boosting;
        if (boosting) {
          nitroBoxEl.classList.add('is-boosting');
        } else {
          nitroBoxEl.classList.remove('is-boosting');
        }
      }

      const rpm = carState.rpm || 1000;
      const maxRpm = carState.maxRpm || 8000;
      const rpmStep = Math.round(rpm / 25) * 25;
      if (rpmStep !== cachedRpmStep || maxRpm !== cachedMaxRpm || drifting !== cachedCanvasDrift) {
        cachedRpmStep = rpmStep;
        cachedMaxRpm = maxRpm;
        cachedCanvasDrift = drifting;
        drawTachometer(rpm, maxRpm, drifting);
      }
    }

    if (debugVisible && debugOverlay) {
      if (perfMetrics) {
        const fpsInt = Math.round(perfMetrics.fps || 0);
        if (fpsInt !== cachedDbgFps && dbgFpsEl) {
          cachedDbgFps = fpsInt;
          dbgFpsEl.textContent = String(fpsInt);
        }

        const lowInt = Math.round(perfMetrics.fps1Low || 0);
        if (lowInt !== cachedDbg1Low && dbg1LowEl) {
          cachedDbg1Low = lowInt;
          dbg1LowEl.textContent = String(lowInt);
        }

        const frameMs10 = Math.round((perfMetrics.frameMs || 0) * 10);
        if (frameMs10 !== cachedDbgFrameMs10 && dbgFrameMsEl) {
          cachedDbgFrameMs10 = frameMs10;
          dbgFrameMsEl.textContent = (frameMs10 * 0.1).toFixed(1) + ' ms';
        }

        const calls = perfMetrics.drawCalls | 0;
        if (calls !== cachedDbgCalls && dbgCallsEl) {
          cachedDbgCalls = calls;
          dbgCallsEl.textContent = String(calls);
        }

        const tris = perfMetrics.triangles | 0;
        if (tris !== cachedDbgTris && dbgTrisEl) {
          cachedDbgTris = tris;
          dbgTrisEl.textContent = String(tris);
        }

        const geos = perfMetrics.geometries | 0;
        const texs = perfMetrics.textures | 0;
        if ((geos !== cachedDbgGeos || texs !== cachedDbgTexs) && dbgMemEl) {
          cachedDbgGeos = geos;
          cachedDbgTexs = texs;
          dbgMemEl.textContent = geos + ' / ' + texs;
        }

        const quality = perfMetrics.quality || 'PC';
        if (quality !== cachedDbgQuality && dbgQualityEl) {
          cachedDbgQuality = quality;
          dbgQualityEl.textContent = quality;
        }
      }

      const x10 = Math.round(posX * 10);
      const z10 = Math.round(posZ * 10);
      if ((x10 !== cachedDbgX10 || z10 !== cachedDbgZ10) && dbgCoordsEl) {
        cachedDbgX10 = x10;
        cachedDbgZ10 = z10;
        dbgCoordsEl.textContent = (x10 * 0.1).toFixed(1) + ', ' + (z10 * 0.1).toFixed(1);
      }

      const headingRad = carState ? carState.heading || 0 : 0;
      const hdgDeg = ((Math.round(headingRad * RAD_TO_DEG) % 360) + 360) % 360;
      if (hdgDeg !== cachedDbgHdg && dbgHeadingEl) {
        cachedDbgHdg = hdgDeg;
        dbgHeadingEl.textContent = hdgDeg + '°';
      }
    }
  }

  /**
   * Optional per-frame render hook (HUD updates are handled in fixed update at <= 15 Hz).
   * @param {number} alpha - Interpolation factor in [0, 1).
   */
  function render(alpha) {
    void alpha;
  }

  /**
   * Unsubscribes all listeners and cleans up HUD DOM nodes.
   */
  function dispose() {
    for (let i = 0; i < unsubs.length; i++) {
      unsubs[i]();
    }
    unsubs.length = 0;

    if (typeof window !== 'undefined') {
      window.removeEventListener('resize', onWindowResize);
    }
    if (touchToggleBtn) {
      touchToggleBtn.removeEventListener('click', onTouchToggleClick);
    }
    if (muteBtn) {
      muteBtn.removeEventListener('click', onMuteClick);
    }
    if (pauseBtn) {
      pauseBtn.removeEventListener('click', onPauseClick);
    }
    if (hudRoot) {
      hudRoot.classList.remove('hud-with-touch', 'is-hidden');
      hudRoot.textContent = '';
    }
    if (debugOverlay) {
      debugOverlay.classList.remove('is-hidden');
      debugOverlay.textContent = '';
    }

    muteBtn = null;
    muteWavesEl = null;
    muteCrossEl = null;
    pauseBtn = null;
    tachoCtx = null;
    tachoCanvas = null;
    ctx = null;
  }

  return { init, update, render, dispose };
}
