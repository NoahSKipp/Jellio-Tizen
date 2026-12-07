/**
 * Port of Jellio-TV SeasonalTheme.kt & SeasonalEffectsOverlay.kt.
 * Renders lightweight 2D canvas seasonal scenes (`halloween`, `christmas`, `newyear`, `valentine`)
 * driven by `/Jellio/config`, respecting MotionPolicy (`auto`, `full`, `reduced`, `still`, `off`)
 * and pausing automatically during playback or active scrolling on Tizen Smart TVs.
 */
import { DisplayPreferences } from '../../data/prefs.js';

export const SEASON_ACCENTS = {
  halloween: '#ff7a1a',
  christmas: '#e53935',
  newyear: '#ffd54f',
  valentine: '#ff5c8d',
  none: '#ff9800',
};

function normalizeSeason(raw) {
  if (!raw || typeof raw !== 'string') return 'none';
  const s = raw.trim().toLowerCase().replace(/[\s_-]+/g, '');
  if (s.includes('halloween') || s.includes('spooky')) return 'halloween';
  if (s.includes('christmas') || s.includes('winter') || s.includes('holiday') || s.includes('xmas')) return 'christmas';
  if (s.includes('newyear') || s.includes('firework')) return 'newyear';
  if (s.includes('valentine')) return 'valentine';
  return 'none';
}

export class SeasonalCanvasController {
  constructor() {
    this.season = 'none';
    this.bgCanvas = null;
    this.skyCanvas = null;
    this.rafId = null;
    this.paused = false;
    this.particles = [];
    this.lastFrameMs = 0;
  }

  attach() {
    if (typeof document === 'undefined') return;
    this.bgCanvas = document.getElementById('jellio-seasonal-canvas');
    this.skyCanvas = document.getElementById('jellio-seasonal-sky-canvas');
  }

  applyConfig(jellioConfig) {
    const rawSeason =
      (jellioConfig && (jellioConfig.SeasonalTheme || jellioConfig.Season || jellioConfig.ActiveSeason)) || 'none';
    this.setSeason(rawSeason);
  }

  setSeason(rawSeason) {
    this.season = normalizeSeason(rawSeason);
    const accent = SEASON_ACCENTS[this.season] || SEASON_ACCENTS.none;
    if (typeof document !== 'undefined' && document.documentElement) {
      document.documentElement.style.setProperty('--jellio-season-accent', accent);
    }
    this.rebuildParticles();
    this.refreshLoop();
  }

  setPaused(paused) {
    this.paused = Boolean(paused);
    this.refreshLoop();
  }

  clearCanvases() {
    for (const c of [this.bgCanvas, this.skyCanvas]) {
      if (!c || typeof c.getContext !== 'function') continue;
      const ctx = c.getContext('2d');
      if (ctx) ctx.clearRect(0, 0, c.width || 1920, c.height || 1080);
    }
  }

  rebuildParticles() {
    this.particles = [];
    const motion = DisplayPreferences.getMotionPreference();
    if (this.season === 'none' || motion === 'off') return;

    const densityScale = motion === 'reduced' || motion === 'still' ? 0.35 : motion === 'auto' ? 0.7 : 1.0;
    const baseCount = this.season === 'christmas' ? 54 : this.season === 'halloween' ? 28 : 34;
    const count = Math.max(8, Math.round(baseCount * densityScale));

    for (let i = 0; i < count; i++) {
      this.particles.push(this.spawnParticle(true));
    }
  }

  spawnParticle(initial = false) {
    const w = 1920;
    const h = 1080;
    if (this.season === 'christmas') {
      return {
        x: Math.random() * w,
        y: initial ? Math.random() * h : -12,
        r: 1.5 + Math.random() * 3.2,
        vx: -0.35 + Math.random() * 0.7,
        vy: 0.65 + Math.random() * 1.35,
        alpha: 0.25 + Math.random() * 0.55,
      };
    }
    if (this.season === 'halloween') {
      return {
        x: Math.random() * w,
        y: initial ? Math.random() * h : h + 12,
        r: 2 + Math.random() * 3.5,
        vx: -0.4 + Math.random() * 0.8,
        vy: -(0.35 + Math.random() * 0.85),
        alpha: 0.18 + Math.random() * 0.45,
      };
    }
    if (this.season === 'valentine') {
      return {
        x: Math.random() * w,
        y: initial ? Math.random() * h : h + 16,
        r: 3 + Math.random() * 4,
        vx: -0.25 + Math.random() * 0.5,
        vy: -(0.3 + Math.random() * 0.65),
        alpha: 0.16 + Math.random() * 0.36,
      };
    }
    // newyear gold sparkles
    return {
      x: Math.random() * w,
      y: Math.random() * (h * 0.55),
      r: 1.5 + Math.random() * 2.8,
      vx: -0.15 + Math.random() * 0.3,
      vy: 0.15 + Math.random() * 0.4,
      alpha: 0.2 + Math.random() * 0.55,
      phase: Math.random() * Math.PI * 2,
    };
  }

  drawStaticWash() {
    if (!this.bgCanvas || typeof this.bgCanvas.getContext !== 'function') return;
    const ctx = this.bgCanvas.getContext('2d');
    if (!ctx) return;
    const w = this.bgCanvas.width || 1920;
    const h = this.bgCanvas.height || 1080;
    ctx.clearRect(0, 0, w, h);

    if (this.season === 'none') return;
    const grad = ctx.createRadialGradient(w * 0.5, 0, 20, w * 0.5, 0, w * 0.65);
    if (this.season === 'halloween') {
      grad.addColorStop(0, 'rgba(255, 115, 20, 0.11)');
    } else if (this.season === 'christmas') {
      grad.addColorStop(0, 'rgba(180, 220, 255, 0.09)');
    } else if (this.season === 'valentine') {
      grad.addColorStop(0, 'rgba(255, 92, 141, 0.10)');
    } else {
      grad.addColorStop(0, 'rgba(255, 213, 79, 0.10)');
    }
    grad.addColorStop(1, 'rgba(13, 13, 13, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);
  }

  refreshLoop() {
    if (this.rafId && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }

    const motion = DisplayPreferences.getMotionPreference();
    if (this.season === 'none' || motion === 'off' || this.paused) {
      this.clearCanvases();
      return;
    }

    this.drawStaticWash();

    if (motion === 'still') {
      this.renderParticlesFrame(0, false);
      return;
    }

    if (typeof requestAnimationFrame !== 'function') return;
    const tick = (now) => {
      if (this.paused || this.season === 'none') {
        this.rafId = null;
        return;
      }
      // Cap seasonal overlay at ~24fps on Tizen to keep 60fps UI budget free
      if (now - this.lastFrameMs >= 40) {
        this.lastFrameMs = now;
        this.renderParticlesFrame(now, true);
      }
      this.rafId = requestAnimationFrame(tick);
    };
    this.rafId = requestAnimationFrame(tick);
  }

  renderParticlesFrame(now, advance = true) {
    if (!this.skyCanvas || typeof this.skyCanvas.getContext !== 'function') return;
    const ctx = this.skyCanvas.getContext('2d');
    if (!ctx) return;
    const w = this.skyCanvas.width || 1920;
    const h = this.skyCanvas.height || 1080;
    ctx.clearRect(0, 0, w, h);

    for (let i = 0; i < this.particles.length; i++) {
      const p = this.particles[i];
      if (advance) {
        p.x += p.vx;
        p.y += p.vy;
        if (p.y > h + 20 || p.y < -20 || p.x < -20 || p.x > w + 20) {
          this.particles[i] = this.spawnParticle(false);
          continue;
        }
      }

      ctx.beginPath();
      if (this.season === 'christmas') {
        ctx.fillStyle = `rgba(255, 255, 255, ${p.alpha.toFixed(2)})`;
      } else if (this.season === 'halloween') {
        ctx.fillStyle = `rgba(255, 138, 36, ${p.alpha.toFixed(2)})`;
      } else if (this.season === 'valentine') {
        ctx.fillStyle = `rgba(255, 105, 155, ${p.alpha.toFixed(2)})`;
      } else {
        const twinkle = p.phase !== undefined ? 0.5 + 0.5 * Math.sin(now * 0.003 + p.phase) : 1;
        ctx.fillStyle = `rgba(255, 218, 106, ${(p.alpha * twinkle).toFixed(2)})`;
      }
      ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  destroy() {
    if (this.rafId && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.clearCanvases();
  }
}

export const seasonalCanvas = new SeasonalCanvasController();
