/**
 * Pause & Settings Menu system ('menus') mounted in #menu-root.
 * Handles Esc/P pause edge, quality switching, audio mute toggle, controls guide,
 * and active race restart/abort actions.
 * Units: seconds (s).
 */

import { EVENTS } from '../core/events.js';
import { GAME_STATES } from '../core/gameState.js';

const QUALITY_OPTIONS = Object.freeze([
  { id: 'MOBILE_LOW', label: 'BAJA' },
  { id: 'MOBILE', label: 'MÓVIL' },
  { id: 'PC', label: 'PC' },
]);

const CONTROLS_GUIDE = Object.freeze([
  ['W/A/S/D · Flechas', 'Acelerar, girar y frenar'],
  ['Espacio', 'Freno de mano / Derrape'],
  ['Shift / N', 'Activar Nitro'],
  ['E / Enter', 'Competir en baliza'],
  ['Q / Z', 'Subir / Bajar marcha (Drag)'],
  ['U', 'Silenciar / Activar sonido'],
  ['Esc / P', 'Pausar / Reanudar'],
]);

/**
 * Creates the Pause Menu GameSystem.
 * @returns {{
 *   init: (ctx: object) => void,
 *   update: (dt: number) => void,
 *   render: (alpha: number) => void,
 *   dispose: () => void,
 *   isOpen: () => boolean,
 *   openPause: () => void,
 *   closePause: () => void
 * }} Menus GameSystem instance.
 */
export function createMenus() {
  /** @type {object | null} */
  let ctx = null;
  /** @type {HTMLElement | null} */
  let rootEl = null;
  /** @type {HTMLDivElement | null} */
  let backdropEl = null;
  /** @type {HTMLSpanElement | null} */
  let stateTagEl = null;
  /** @type {HTMLButtonElement | null} */
  let resumeBtn = null;
  /** @type {HTMLButtonElement | null} */
  let restartBtn = null;
  /** @type {HTMLButtonElement | null} */
  let abortBtn = null;
  /** @type {HTMLButtonElement | null} */
  let muteBtn = null;

  /** @type {Array<{ id: string, btn: HTMLButtonElement }>} */
  const qualityBtns = [];
  /** @type {Array<() => void>} */
  const unsubs = [];

  let open = false;
  let previousState = GAME_STATES.FREE_ROAM;
  let audioMuted = false;
  let currentQuality = 'PC';

  const muteTogglePayload = { toggle: true };

  /**
   * Updates audio button text in Spanish according to current mute state.
   */
  function syncMuteUI() {
    if (!muteBtn) return;
    muteBtn.textContent = audioMuted ? 'Sonido: Silenciado' : 'Sonido: Activado';
    muteBtn.setAttribute('aria-pressed', audioMuted ? 'true' : 'false');
  }

  /**
   * Updates active highlight among quality selector buttons.
   * @param {string} qualityId
   */
  function syncQualityUI(qualityId) {
    if (!qualityId) return;
    currentQuality = qualityId;
    for (let i = 0; i < qualityBtns.length; i++) {
      const item = qualityBtns[i];
      const active = item.id === currentQuality;
      item.btn.setAttribute('aria-pressed', active ? 'true' : 'false');
      if (active) {
        item.btn.classList.add('is-active');
      } else {
        item.btn.classList.remove('is-active');
      }
    }
  }

  /**
   * Checks whether the final race results modal is currently blocking pause.
   * @returns {boolean}
   */
  function isResultsModalBlocking() {
    if (!ctx || typeof ctx.getSystem !== 'function') return false;
    const raceUI = ctx.getSystem('raceUI');
    return Boolean(raceUI && typeof raceUI.isResultsOpen === 'function' && raceUI.isResultsOpen());
  }

  /**
   * Returns active race info from raceManager if available.
   * @returns {{ active: boolean, raceId: string | undefined }}
   */
  function queryActiveRace() {
    if (!ctx || typeof ctx.getSystem !== 'function') {
      return { active: previousState === GAME_STATES.RACE, raceId: undefined };
    }
    const rm = ctx.getSystem('raceManager');
    if (rm && typeof rm.isRaceActive === 'function') {
      const active = Boolean(rm.isRaceActive());
      const st = typeof rm.getActiveRaceState === 'function' ? rm.getActiveRaceState() : null;
      return {
        active,
        raceId: st && st.raceId ? st.raceId : undefined,
      };
    }
    return { active: previousState === GAME_STATES.RACE, raceId: undefined };
  }

  /**
   * Opens the pause modal and switches GameState to MENU, preserving FREE_ROAM or RACE.
   */
  function openPause() {
    if (!ctx || open || isResultsModalBlocking()) return;

    const curr =
      ctx.state && typeof ctx.state.getState === 'function'
        ? ctx.state.getState()
        : GAME_STATES.FREE_ROAM;

    if (
      curr !== GAME_STATES.FREE_ROAM &&
      curr !== GAME_STATES.RACE &&
      curr !== GAME_STATES.MENU
    ) {
      return;
    }

    if (curr === GAME_STATES.FREE_ROAM || curr === GAME_STATES.RACE) {
      previousState = curr;
    }

    const carAudio = typeof ctx.getSystem === 'function' ? ctx.getSystem('carAudio') : null;
    if (carAudio && typeof carAudio.isMuted === 'function') {
      audioMuted = Boolean(carAudio.isMuted());
    }
    syncMuteUI();

    if (ctx.perf && typeof ctx.perf.getQuality === 'function') {
      syncQualityUI(ctx.perf.getQuality());
    }

    const raceInfo = queryActiveRace();
    if (stateTagEl) {
      stateTagEl.textContent = raceInfo.active ? 'EN CARRERA' : 'PISTA LIBRE';
    }
    if (restartBtn) {
      if (raceInfo.active) restartBtn.classList.remove('is-hidden');
      else restartBtn.classList.add('is-hidden');
    }
    if (abortBtn) {
      if (raceInfo.active) abortBtn.classList.remove('is-hidden');
      else abortBtn.classList.add('is-hidden');
    }

    open = true;
    if (backdropEl) {
      backdropEl.classList.remove('is-hidden');
    }

    if (ctx.state && typeof ctx.state.setState === 'function' && curr !== GAME_STATES.MENU) {
      ctx.state.setState(GAME_STATES.MENU, { source: 'pause' });
    }
  }

  /**
   * Closes the pause modal and restores the previous GameState (FREE_ROAM or RACE).
   */
  function closePause() {
    if (!open) return;
    open = false;
    if (backdropEl) {
      backdropEl.classList.add('is-hidden');
    }
    if (
      ctx &&
      ctx.state &&
      typeof ctx.state.getState === 'function' &&
      ctx.state.getState() === GAME_STATES.MENU
    ) {
      ctx.state.setState(previousState, { source: 'pause_resume' });
    }
  }

  function onResumeClick() {
    closePause();
  }

  function onRestartRaceClick() {
    if (!ctx) return;
    const raceInfo = queryActiveRace();
    open = false;
    if (backdropEl) {
      backdropEl.classList.add('is-hidden');
    }
    if (ctx.state && typeof ctx.state.setState === 'function') {
      ctx.state.setState(GAME_STATES.RACE, { source: 'pause_restart' });
    }
    if (ctx.bus && typeof ctx.bus.emit === 'function') {
      ctx.bus.emit(
        EVENTS.RACE_RESTART,
        raceInfo.raceId ? { raceId: raceInfo.raceId } : {}
      );
    }
  }

  function onAbortRaceClick() {
    if (!ctx) return;
    const raceInfo = queryActiveRace();
    open = false;
    previousState = GAME_STATES.FREE_ROAM;
    if (backdropEl) {
      backdropEl.classList.add('is-hidden');
    }
    if (ctx.bus && typeof ctx.bus.emit === 'function') {
      ctx.bus.emit(EVENTS.RACE_ABORT, {
        raceId: raceInfo.raceId,
        reason: 'menu_abort',
      });
    }
    if (
      ctx.state &&
      typeof ctx.state.getState === 'function' &&
      ctx.state.getState() === GAME_STATES.MENU
    ) {
      ctx.state.setState(GAME_STATES.FREE_ROAM, { source: 'menu_abort' });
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
      audioMuted = !audioMuted;
      syncMuteUI();
    }
  }

  /**
   * @param {Event} e
   */
  function onQualityClick(e) {
    if (!ctx || !ctx.perf || typeof ctx.perf.setQuality !== 'function') return;
    const btn = /** @type {HTMLButtonElement} */ (e.currentTarget);
    const q = btn && btn.getAttribute('data-quality');
    if (q) {
      ctx.perf.setQuality(q);
      syncQualityUI(q);
    }
  }

  /**
   * @param {MouseEvent} e
   */
  function onBackdropClick(e) {
    if (e.target === backdropEl) {
      closePause();
    }
  }

  /**
   * Builds the pause modal DOM structure once inside #menu-root.
   */
  function buildDom() {
    if (!rootEl) return;
    rootEl.textContent = '';
    qualityBtns.length = 0;

    backdropEl = document.createElement('div');
    backdropEl.className = 'menu-pause-backdrop is-hidden';
    backdropEl.setAttribute('role', 'dialog');
    backdropEl.setAttribute('aria-modal', 'true');
    backdropEl.setAttribute('aria-label', 'Menú de pausa');
    backdropEl.addEventListener('click', onBackdropClick);

    const card = document.createElement('div');
    card.className = 'menu-pause-card';

    const header = document.createElement('div');
    header.className = 'menu-pause-header';

    const title = document.createElement('h2');
    title.className = 'menu-pause-title';
    title.textContent = 'PAUSA';

    stateTagEl = document.createElement('span');
    stateTagEl.className = 'menu-pause-tag';
    stateTagEl.textContent = 'PISTA LIBRE';

    header.appendChild(title);
    header.appendChild(stateTagEl);

    const btnStack = document.createElement('div');
    btnStack.className = 'menu-btn-stack';

    resumeBtn = document.createElement('button');
    resumeBtn.type = 'button';
    resumeBtn.className = 'menu-btn is-resume';
    resumeBtn.textContent = 'Reanudar';
    resumeBtn.addEventListener('click', onResumeClick);

    restartBtn = document.createElement('button');
    restartBtn.type = 'button';
    restartBtn.className = 'menu-btn is-restart is-hidden';
    restartBtn.textContent = 'Reiniciar Carrera';
    restartBtn.addEventListener('click', onRestartRaceClick);

    abortBtn = document.createElement('button');
    abortBtn.type = 'button';
    abortBtn.className = 'menu-btn is-abort is-hidden';
    abortBtn.textContent = 'Abandonar Carrera';
    abortBtn.addEventListener('click', onAbortRaceClick);

    muteBtn = document.createElement('button');
    muteBtn.type = 'button';
    muteBtn.className = 'menu-btn';
    muteBtn.textContent = 'Sonido: Activado';
    muteBtn.addEventListener('click', onMuteClick);

    btnStack.appendChild(resumeBtn);
    btnStack.appendChild(restartBtn);
    btnStack.appendChild(abortBtn);
    btnStack.appendChild(muteBtn);

    // Quality selector section
    const qualitySection = document.createElement('div');
    qualitySection.className = 'menu-section';

    const qualityLabel = document.createElement('span');
    qualityLabel.className = 'menu-section-label';
    qualityLabel.textContent = 'Calidad gráfica';

    const qualityRow = document.createElement('div');
    qualityRow.className = 'menu-quality-row';

    for (let i = 0; i < QUALITY_OPTIONS.length; i++) {
      const opt = QUALITY_OPTIONS[i];
      const qBtn = document.createElement('button');
      qBtn.type = 'button';
      qBtn.className = 'menu-quality-btn';
      qBtn.setAttribute('data-quality', opt.id);
      qBtn.textContent = opt.label;
      qBtn.addEventListener('click', onQualityClick);
      qualityRow.appendChild(qBtn);
      qualityBtns.push({ id: opt.id, btn: qBtn });
    }

    qualitySection.appendChild(qualityLabel);
    qualitySection.appendChild(qualityRow);

    // Controls cheat-sheet section
    const controlsSection = document.createElement('div');
    controlsSection.className = 'menu-section';

    const controlsLabel = document.createElement('span');
    controlsLabel.className = 'menu-section-label';
    controlsLabel.textContent = 'Controles';

    const controlsBox = document.createElement('div');
    controlsBox.className = 'menu-controls-box';

    for (let i = 0; i < CONTROLS_GUIDE.length; i++) {
      const pair = CONTROLS_GUIDE[i];
      const keySpan = document.createElement('span');
      keySpan.className = 'menu-key-badge';
      keySpan.textContent = pair[0];

      const descSpan = document.createElement('span');
      descSpan.className = 'menu-key-desc';
      descSpan.textContent = pair[1];

      controlsBox.appendChild(keySpan);
      controlsBox.appendChild(descSpan);
    }

    controlsSection.appendChild(controlsLabel);
    controlsSection.appendChild(controlsBox);

    card.appendChild(header);
    card.appendChild(btnStack);
    card.appendChild(qualitySection);
    card.appendChild(controlsSection);

    backdropEl.appendChild(card);
    rootEl.appendChild(backdropEl);
  }

  /**
   * Initializes pause menu DOM and EventBus listeners.
   * @param {object} context - Shared GameContext.
   */
  function init(context) {
    ctx = context;
    open = false;

    if (typeof document !== 'undefined') {
      rootEl = document.getElementById('menu-root');
      buildDom();
    }

    if (ctx && ctx.perf && typeof ctx.perf.getQuality === 'function') {
      syncQualityUI(ctx.perf.getQuality());
    } else {
      syncQualityUI('PC');
    }

    const carAudio = ctx && typeof ctx.getSystem === 'function' ? ctx.getSystem('carAudio') : null;
    if (carAudio && typeof carAudio.isMuted === 'function') {
      audioMuted = Boolean(carAudio.isMuted());
    }
    syncMuteUI();

    const bus = ctx && ctx.bus;
    if (bus && typeof bus.on === 'function') {
      unsubs.push(
        bus.on(EVENTS.AUDIO_STATE_CHANGED, (payload) => {
          if (!payload) return;
          audioMuted = Boolean(payload.muted);
          syncMuteUI();
        })
      );

      unsubs.push(
        bus.on(EVENTS.QUALITY_CHANGED, (payload) => {
          if (payload && payload.current) {
            syncQualityUI(payload.current);
          }
        })
      );

      unsubs.push(
        bus.on(EVENTS.STATE_CHANGED, (payload) => {
          if (!payload || !payload.current) return;
          if (open && payload.current !== GAME_STATES.MENU) {
            open = false;
            if (backdropEl) {
              backdropEl.classList.add('is-hidden');
            }
          }
        })
      );
    }
  }

  /**
   * Consumes pause input edge at fixed step (zero allocations).
   * @param {number} dt - Fixed step duration in seconds.
   */
  function update(dt) {
    void dt;
    if (!ctx || !ctx.input || typeof ctx.input.consumeEdge !== 'function') return;

    if (ctx.input.consumeEdge('pause')) {
      if (open) {
        closePause();
      } else {
        const curr =
          ctx.state && typeof ctx.state.getState === 'function'
            ? ctx.state.getState()
            : GAME_STATES.FREE_ROAM;
        if (
          (curr === GAME_STATES.FREE_ROAM || curr === GAME_STATES.RACE) &&
          !isResultsModalBlocking()
        ) {
          openPause();
        }
      }
    }
  }

  /**
   * Optional render hook (no-op).
   * @param {number} alpha - Interpolation factor in [0, 1).
   */
  function render(alpha) {
    void alpha;
  }

  /**
   * Returns true while the pause modal is open.
   * @returns {boolean}
   */
  function isOpen() {
    return open;
  }

  /**
   * Removes event listeners and clears #menu-root DOM.
   */
  function dispose() {
    for (let i = 0; i < unsubs.length; i++) {
      unsubs[i]();
    }
    unsubs.length = 0;

    if (backdropEl) backdropEl.removeEventListener('click', onBackdropClick);
    if (resumeBtn) resumeBtn.removeEventListener('click', onResumeClick);
    if (restartBtn) restartBtn.removeEventListener('click', onRestartRaceClick);
    if (abortBtn) abortBtn.removeEventListener('click', onAbortRaceClick);
    if (muteBtn) muteBtn.removeEventListener('click', onMuteClick);
    for (let i = 0; i < qualityBtns.length; i++) {
      qualityBtns[i].btn.removeEventListener('click', onQualityClick);
    }
    qualityBtns.length = 0;

    if (rootEl) {
      rootEl.textContent = '';
      rootEl = null;
    }

    backdropEl = null;
    stateTagEl = null;
    resumeBtn = null;
    restartBtn = null;
    abortBtn = null;
    muteBtn = null;
    open = false;
    ctx = null;
  }

  return { init, update, render, dispose, isOpen, openPause, closePause };
}
