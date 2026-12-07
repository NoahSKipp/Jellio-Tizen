/**
 * Onboarding 3-Step First-Run Wizard
 * Port of Jellio-TV OnboardingOverlay.kt:
 * Step 1/3: Preferred Audio & Subtitle Languages
 * Step 2/3: Screen Safe Area (Overscan) with live corner brackets
 * Step 3/3: Quick Hub Shortcut Button & Trigger
 */
import { DisplayPreferences, OnboardingPrefs, PlayerPrefs, QuickHubPrefs } from '../../data/prefs.js';
import { QuickHubButton, QuickHubTrigger } from '../../input/remote.js';
import { pushFocusTrap, popFocusTrap, focusFirstIn } from '../../input/spatialNav.js';

export class OnboardingOverlay {
  constructor(options = {}) {
    this.userId = options.userId || null;
    this.initialAudioLang = options.initialAudioLang || null;
    this.initialSubtitleLang = options.initialSubtitleLang || null;
    this.onSavePreferences = options.onSavePreferences || (() => {});
    this.onDisplayChanged = options.onDisplayChanged || (() => {});
    this.onQuickHubChanged = options.onQuickHubChanged || (() => {});
    this.onComplete = options.onComplete || (() => {});
    this.container = null;
    this.bracketsEl = null;

    this.step = 1;
    this.selectedAudio = this.initialAudioLang || 'eng';
    this.selectedSubtitle = this.initialSubtitleLang || 'off';
    this.overscanPercent = DisplayPreferences.getOverscanPercent();
    this.quickHubButton = QuickHubPrefs.getButton();
    this.quickHubTrigger = QuickHubPrefs.getTrigger();
  }

  show() {
    this.container = document.createElement('div');
    this.container.className = 'jellio-card-dialog-scrim';
    this.container.setAttribute('data-focus-group', 'onboarding');

    const overlayRoot = (typeof document !== 'undefined' && document.getElementById('jellio-overlay-root')) || (typeof document !== 'undefined' && document.body);
    if (overlayRoot) {
      overlayRoot.appendChild(this.container);
      pushFocusTrap(this.container, () => this.dismiss());
    }

    this.renderStep();
  }

  renderStep() {
    if (!this.container) return;

    if (this.step === 2) this._showOverscanBrackets();
    else this._hideOverscanBrackets();

    let bodyHtml = '';
    if (this.step === 1) {
      const languages = [
        { code: 'eng', label: 'English' },
        { code: 'ger', label: 'German (Deutsch)' },
        { code: 'spa', label: 'Spanish' },
        { code: 'fre', label: 'French' },
        { code: 'ita', label: 'Italian' },
        { code: 'jpn', label: 'Japanese' },
      ];
      const subLanguages = [{ code: 'off', label: 'Subtitles Off' }, ...languages];
      bodyHtml = `
        <h2 style="font-size: 24px; font-weight: 800;">Welcome to Jellio TV</h2>
        <p style="font-size: 14px; color: var(--jellio-text-secondary); margin-bottom: 16px;">Step 1 of 3 - Choose your preferred audio and subtitle languages.</p>
        <div style="width: 100%; text-align: left; margin-bottom: 14px;">
          <label style="font-weight: 600; font-size: 13px; color: var(--jellio-text-secondary); margin-bottom: 8px; display: block;">PREFERRED AUDIO LANGUAGE</label>
          <div style="display: flex; flex-wrap: wrap; gap: 6px;">
            ${languages.map((l) => `<button type="button" class="jellio-btn${this.selectedAudio === l.code ? ' jellio-active' : ''}" data-focusable="true" data-type="audio" data-code="${l.code}" style="padding: 8px 14px; border-radius: 8px;">${l.label}</button>`).join('')}
          </div>
        </div>
        <div style="width: 100%; text-align: left; margin-bottom: 20px;">
          <label style="font-weight: 600; font-size: 13px; color: var(--jellio-text-secondary); margin-bottom: 8px; display: block;">PREFERRED SUBTITLE LANGUAGE</label>
          <div style="display: flex; flex-wrap: wrap; gap: 6px;">
            ${subLanguages.map((l) => `<button type="button" class="jellio-btn${this.selectedSubtitle === l.code ? ' jellio-active' : ''}" data-focusable="true" data-type="sub" data-code="${l.code}" style="padding: 8px 14px; border-radius: 8px;">${l.label}</button>`).join('')}
          </div>
        </div>
        <div style="display: flex; justify-content: flex-end;">
          <button type="button" class="jellio-btn jellio-btn-primary" data-focusable="true" data-action="next-step">Next: Screen Fit</button>
        </div>
      `;
    } else if (this.step === 2) {
      bodyHtml = `
        <h2 style="font-size: 24px; font-weight: 800;">Screen Safe Area (Overscan)</h2>
        <p style="font-size: 14px; color: var(--jellio-text-secondary); margin-bottom: 20px;">Step 2 of 3 - Ensure the white corner brackets sit cleanly inside your TV edges.</p>
        <div style="display: flex; align-items: center; justify-content: center; gap: 20px; margin: 16px 0 26px 0;">
          <button type="button" class="jellio-btn jellio-btn-secondary" data-focusable="true" data-action="overscan-minus">- Smaller</button>
          <span style="font-size: 28px; font-weight: 800; color: #fff; min-width: 80px; text-align: center;">${this.overscanPercent}%</span>
          <button type="button" class="jellio-btn jellio-btn-secondary" data-focusable="true" data-action="overscan-plus">+ Larger</button>
        </div>
        <div style="display: flex; justify-content: space-between;">
          <button type="button" class="jellio-btn jellio-btn-secondary" data-focusable="true" data-action="prev-step">Back</button>
          <button type="button" class="jellio-btn jellio-btn-primary" data-focusable="true" data-action="next-step">Next: Quick Hub</button>
        </div>
      `;
    } else {
      const btnOpts = [
        { id: QuickHubButton.BACK, label: 'Back Button' },
        { id: QuickHubButton.PLAY_PAUSE, label: 'Play / Pause' },
        { id: QuickHubButton.BLUE, label: 'Blue Button' },
        { id: QuickHubButton.GREEN, label: 'Green Button' },
      ];
      const trigOpts = [
        { id: QuickHubTrigger.HOLD, label: 'Long Hold' },
        { id: QuickHubTrigger.DOUBLE_PRESS, label: 'Double Press' },
      ];
      bodyHtml = `
        <h2 style="font-size: 24px; font-weight: 800;">Quick Hub Shortcut</h2>
        <p style="font-size: 14px; color: var(--jellio-text-secondary); margin-bottom: 16px;">Step 3 of 3 - Open Notifications, Now Playing, Friends &amp; Group Watch from anywhere.</p>
        <div style="text-align: left; margin-bottom: 14px;">
          <label style="font-weight: 600; font-size: 13px; color: var(--jellio-text-secondary); margin-bottom: 8px; display: block;">REMOTE BUTTON</label>
          <div style="display: flex; flex-wrap: wrap; gap: 8px;">
            ${btnOpts.map((b) => `<button type="button" class="jellio-btn${this.quickHubButton === b.id ? ' jellio-active' : ''}" data-focusable="true" data-qh-btn="${b.id}" style="padding: 8px 16px;">${b.label}</button>`).join('')}
          </div>
        </div>
        <div style="text-align: left; margin-bottom: 22px;">
          <label style="font-weight: 600; font-size: 13px; color: var(--jellio-text-secondary); margin-bottom: 8px; display: block;">TRIGGER GESTURE</label>
          <div style="display: flex; flex-wrap: wrap; gap: 8px;">
            ${trigOpts.map((tr) => `<button type="button" class="jellio-btn${this.quickHubTrigger === tr.id ? ' jellio-active' : ''}" data-focusable="true" data-qh-trig="${tr.id}" style="padding: 8px 16px;">${tr.label}</button>`).join('')}
          </div>
        </div>
        <div style="display: flex; justify-content: space-between;">
          <button type="button" class="jellio-btn jellio-btn-secondary" data-focusable="true" data-action="prev-step">Back</button>
          <button type="button" class="jellio-btn jellio-btn-primary" data-focusable="true" data-action="save-complete" style="padding: 10px 28px; font-size: 15px; font-weight: 700;">Finish Setup</button>
        </div>
      `;
    }

    this.container.innerHTML = `<div class="jellio-onboarding-modal" style="width: 720px;">${bodyHtml}</div>`;
    this.attachStepEvents();
    focusFirstIn(this.container);
  }

  attachStepEvents() {
    this.container.querySelectorAll('[data-type="audio"]').forEach((b) => {
      b.addEventListener('click', () => {
        this.selectedAudio = b.getAttribute('data-code');
        this.renderStep();
      });
    });
    this.container.querySelectorAll('[data-type="sub"]').forEach((b) => {
      b.addEventListener('click', () => {
        this.selectedSubtitle = b.getAttribute('data-code');
        this.renderStep();
      });
    });

    const minus = this.container.querySelector('[data-action="overscan-minus"]');
    if (minus) {
      minus.addEventListener('click', () => {
        this.overscanPercent = Math.max(0, this.overscanPercent - 1);
        DisplayPreferences.setOverscanPercent(this.overscanPercent);
        this.onDisplayChanged();
        this.renderStep();
      });
    }
    const plus = this.container.querySelector('[data-action="overscan-plus"]');
    if (plus) {
      plus.addEventListener('click', () => {
        this.overscanPercent = Math.min(8, this.overscanPercent + 1);
        DisplayPreferences.setOverscanPercent(this.overscanPercent);
        this.onDisplayChanged();
        this.renderStep();
      });
    }

    this.container.querySelectorAll('[data-qh-btn]').forEach((b) => {
      b.addEventListener('click', () => {
        this.quickHubButton = b.getAttribute('data-qh-btn');
        this.renderStep();
      });
    });
    this.container.querySelectorAll('[data-qh-trig]').forEach((b) => {
      b.addEventListener('click', () => {
        this.quickHubTrigger = b.getAttribute('data-qh-trig');
        this.renderStep();
      });
    });

    const nextBtn = this.container.querySelector('[data-action="next-step"]');
    if (nextBtn) {
      nextBtn.addEventListener('click', () => {
        this.step = Math.min(3, this.step + 1);
        this.renderStep();
      });
    }
    const prevBtn = this.container.querySelector('[data-action="prev-step"]');
    if (prevBtn) {
      prevBtn.addEventListener('click', () => {
        this.step = Math.max(1, this.step - 1);
        this.renderStep();
      });
    }
    const finishBtn = this.container.querySelector('[data-action="save-complete"]');
    if (finishBtn) {
      finishBtn.addEventListener('click', () => {
        PlayerPrefs.setAudioLanguage(this.selectedAudio);
        PlayerPrefs.setSubtitleLanguage(this.selectedSubtitle);
        DisplayPreferences.setOverscanPercent(this.overscanPercent);
        QuickHubPrefs.setButton(this.quickHubButton);
        QuickHubPrefs.setTrigger(this.quickHubTrigger);
        this.onDisplayChanged();
        this.onQuickHubChanged();
        if (this.userId) {
          OnboardingPrefs.markOnboardingSeen(this.userId);
        }
        this.onSavePreferences(this.selectedAudio, this.selectedSubtitle);
        this.dismiss();
        this.onComplete();
      });
    }
  }

  _showOverscanBrackets() {
    if (this.bracketsEl || typeof document === 'undefined') return;
    const frame = document.getElementById('jellio-overscan-frame') || document.body;
    const el = document.createElement('div');
    el.className = 'jellio-overscan-brackets';
    el.innerHTML = `
      <div class="jellio-overscan-corner tl"></div>
      <div class="jellio-overscan-corner tr"></div>
      <div class="jellio-overscan-corner bl"></div>
      <div class="jellio-overscan-corner br"></div>
    `;
    frame.appendChild(el);
    this.bracketsEl = el;
  }

  _hideOverscanBrackets() {
    if (this.bracketsEl) {
      this.bracketsEl.remove();
      this.bracketsEl = null;
    }
  }

  dismiss() {
    this._hideOverscanBrackets();
    if (this.container) {
      popFocusTrap(this.container);
      this.container.remove();
      this.container = null;
    }
  }
}
