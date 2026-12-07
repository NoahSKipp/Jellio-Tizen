/**
 * Client-side Subtitle Parser & Overlay Renderer
 * Supports WebVTT (.vtt), SubRip (.srt), and ASS/SSA (.ass/.ssa) scripts with
 * live sync offset adjustment and PlayerPrefs styling (size, color, edge, position).
 */
function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function parseSubtitleTimestamp(raw) {
  if (!raw || typeof raw !== 'string') return NaN;
  const cleaned = raw.trim().replace(',', '.');
  const parts = cleaned.split(':');
  if (parts.length === 2) {
    const mins = parseInt(parts[0], 10);
    const secs = parseFloat(parts[1]);
    return Number.isFinite(mins) && Number.isFinite(secs) ? Math.round((mins * 60 + secs) * 1000) : NaN;
  }
  if (parts.length === 3) {
    const hrs = parseInt(parts[0], 10);
    const mins = parseInt(parts[1], 10);
    const secs = parseFloat(parts[2]);
    return Number.isFinite(hrs) && Number.isFinite(mins) && Number.isFinite(secs)
      ? Math.round((hrs * 3600 + mins * 60 + secs) * 1000)
      : NaN;
  }
  return NaN;
}

function cleanCueText(text) {
  return String(text || '')
    .replace(/\{\\[^}]*\}/g, '') // Strip ASS override tags {\pos...}
    .replace(/\\N|\\n/g, '\n')
    .replace(/<\/?(?:b|i|u|font|c)[^>]*>/gi, '')
    .replace(/\r/g, '')
    .trim();
}

export function parseSubtitles(content, formatHint = '') {
  if (!content || typeof content !== 'string') return [];
  const text = content.replace(/^\uFEFF/, '');
  const trimmed = text.trim();
  if (!trimmed) return [];

  const hint = String(formatHint || '').toLowerCase();
  if (hint === 'ass' || hint === 'ssa' || /^\[Script Info\]/i.test(trimmed) || /^Dialogue:/m.test(trimmed)) {
    return parseAss(trimmed);
  }
  return parseSrtOrVtt(trimmed);
}

function parseSrtOrVtt(text) {
  const normalized = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const blocks = normalized.split(/\n{2,}/);
  const cues = [];

  for (const block of blocks) {
    const lines = block.split('\n').map((l) => l.trimEnd());
    if (!lines.length) continue;

    // Skip WEBVTT / NOTE / STYLE / REGION headers
    if (/^(WEBVTT|NOTE|STYLE|REGION)\b/i.test(lines[0])) continue;

    const timingIdx = lines.findIndex((l) => l.includes('-->'));
    if (timingIdx === -1) continue;

    const timingLine = lines[timingIdx];
    const arrowParts = timingLine.split('-->');
    if (arrowParts.length < 2) continue;

    const startMs = parseSubtitleTimestamp(arrowParts[0].trim());
    const endToken = arrowParts[1].trim().split(/\s+/)[0];
    const endMs = parseSubtitleTimestamp(endToken);
    if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) continue;

    const body = cleanCueText(lines.slice(timingIdx + 1).join('\n'));
    if (!body) continue;

    cues.push({ startMs, endMs, text: body });
  }

  cues.sort((a, b) => a.startMs - b.startMs);
  return cues;
}

function parseAss(text) {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const cues = [];
  let textFieldIdx = 9;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (/^Format:/i.test(line)) {
      const fields = line.slice(7).split(',').map((f) => f.trim().toLowerCase());
      const idx = fields.indexOf('text');
      if (idx !== -1) textFieldIdx = idx;
      continue;
    }
    if (!/^Dialogue:/i.test(line)) continue;
    const payload = line.slice(9).trim();
    const parts = [];
    let cursor = 0;
    for (let i = 0; i < textFieldIdx; i++) {
      const comma = payload.indexOf(',', cursor);
      if (comma === -1) break;
      parts.push(payload.slice(cursor, comma).trim());
      cursor = comma + 1;
    }
    if (parts.length < 3) continue;
    parts.push(payload.slice(cursor));

    const startMs = parseSubtitleTimestamp(parts[1]);
    const endMs = parseSubtitleTimestamp(parts[2]);
    const body = cleanCueText(parts[textFieldIdx] || '');
    if (Number.isFinite(startMs) && Number.isFinite(endMs) && endMs > startMs && body) {
      cues.push({ startMs, endMs, text: body });
    }
  }

  cues.sort((a, b) => a.startMs - b.startMs);
  return cues;
}

export function findActiveCues(cues, positionMs, offsetMs = 0) {
  if (!Array.isArray(cues) || cues.length === 0) return [];
  const effectiveMs = (Number(positionMs) || 0) - (Number(offsetMs) || 0);
  const out = [];
  for (let i = 0; i < cues.length; i++) {
    const cue = cues[i];
    if (effectiveMs >= cue.startMs && effectiveMs <= cue.endMs) {
      out.push(cue);
    }
  }
  return out;
}

const FONT_SIZE_MAP = {
  small: '28px',
  normal: '36px',
  medium: '36px',
  large: '44px',
  xlarge: '52px',
};

const COLOR_MAP = {
  white: '#ffffff',
  yellow: '#ffe066',
  cyan: '#72efdd',
  green: '#80ed99',
};

export class SubtitleRenderer {
  constructor(layerEl = null) {
    this.layerEl = layerEl || (typeof document !== 'undefined' ? document.getElementById('jellio-subtitle-layer') : null);
    this.cues = [];
    this.offsetMs = 0;
    this.enabled = true;
    this.style = {
      size: 'medium',
      color: 'white',
      edge: 'outline',
      position: 'bottom',
    };
    this._lastTextKey = '';
  }

  setCues(cues) {
    this.cues = Array.isArray(cues) ? cues : [];
    this._lastTextKey = '';
    this.clearDisplay();
  }

  setOffsetMs(offsetMs) {
    this.offsetMs = Number(offsetMs) || 0;
    this._lastTextKey = '';
  }

  setStyle(style = {}) {
    this.style = Object.assign({}, this.style, style);
    this._lastTextKey = '';
  }

  setEnabled(enabled) {
    this.enabled = !!enabled;
    if (!this.enabled) this.clearDisplay();
  }

  renderAt(positionMs) {
    if (!this.layerEl || !this.enabled || this.cues.length === 0) {
      this.clearDisplay();
      return;
    }

    const active = findActiveCues(this.cues, positionMs, this.offsetMs);
    const textKey = active.map((c) => c.text).join('\n');
    if (textKey === this._lastTextKey) return;
    this._lastTextKey = textKey;

    if (!textKey) {
      this.layerEl.innerHTML = '';
      return;
    }

    const fontSize = FONT_SIZE_MAP[this.style.size] || FONT_SIZE_MAP.medium;
    const color = COLOR_MAP[this.style.color] || COLOR_MAP.white;
    const edge = this.style.edge || 'outline';
    const textShadow = edge === 'none'
      ? 'none'
      : edge === 'shadow'
        ? '0 3px 10px rgba(0,0,0,0.95)'
        : '-2px -2px 0 #000, 2px -2px 0 #000, -2px 2px 0 #000, 2px 2px 0 #000, 0 3px 8px rgba(0,0,0,0.9)';

    const pos = this.style.position || 'bottom';
    const bottomOffset = pos === 'high' ? '110px' : pos === 'low' ? '26px' : '56px';
    this.layerEl.style.bottom = bottomOffset;

    const htmlLines = textKey.split('\n').map((line) => escapeHtml(line)).join('<br>');
    this.layerEl.innerHTML = `
      <span class="jellio-subtitle-cue" style="font-size:${fontSize};color:${color};text-shadow:${textShadow};">
        ${htmlLines}
      </span>
    `;
  }

  clearDisplay() {
    this._lastTextKey = '';
    if (this.layerEl) {
      this.layerEl.innerHTML = '';
    }
  }

  destroy() {
    this.cues = [];
    this.clearDisplay();
  }
}
