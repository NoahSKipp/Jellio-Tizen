// Toast, server overlay announcement, and announcement alert management.

let toastTimeout = null;
let announcementTimeout = null;
let overlayTimeout = null;

export function showToast(message, typeOrDuration = 3500, maybeDurationMs = 3500) {
  if (typeof document === 'undefined') return;
  const toastRoot = document.getElementById('jellio-toast-root');
  if (!toastRoot) return;

  let variant = '';
  let durationMs = 3500;
  if (typeof typeOrDuration === 'number') {
    durationMs = typeOrDuration;
  } else if (typeof typeOrDuration === 'string') {
    variant = typeOrDuration;
    if (typeof maybeDurationMs === 'number') {
      durationMs = maybeDurationMs;
    }
  }

  const existingToast = toastRoot.querySelector('.jellio-toast:not(.jellio-toast-announcement)');
  if (existingToast) existingToast.remove();
  if (toastTimeout) clearTimeout(toastTimeout);

  const toastEl = document.createElement('div');
  const variantClass = variant ? ` jellio-toast-${variant}` : '';
  toastEl.className = `jellio-toast${variantClass}`;
  toastEl.textContent = String(message || '');
  if (variant === 'error') {
    toastEl.style.borderLeft = '4px solid var(--jellio-danger)';
  } else if (variant === 'success') {
    toastEl.style.borderLeft = '4px solid #4CAF50';
  } else if (variant === 'info') {
    toastEl.style.borderLeft = '4px solid var(--jellio-rarity-rare)';
  }
  toastRoot.appendChild(toastEl);

  toastTimeout = setTimeout(() => {
    toastEl.style.opacity = '0';
    toastEl.style.transition = 'opacity 200ms ease';
    setTimeout(() => toastEl.remove(), 200);
  }, Math.max(500, durationMs));
}

export function showAnnouncement(announcement, durationMs = 8000) {
  if (typeof document === 'undefined') return;
  const toastRoot = document.getElementById('jellio-toast-root');
  if (!toastRoot || !announcement) return;

  const existingAnnouncement = toastRoot.querySelector('.jellio-toast-announcement');
  if (existingAnnouncement) existingAnnouncement.remove();
  if (announcementTimeout) clearTimeout(announcementTimeout);

  const text = typeof announcement === 'string'
    ? announcement
    : (announcement.text || announcement.Text || announcement.Message || announcement.Name || '');
  const imageUrl = typeof announcement === 'object' ? (announcement.imageUrl || announcement.ImageUrl || null) : null;

  const toastEl = document.createElement('div');
  toastEl.className = 'jellio-toast jellio-toast-announcement';

  const wrap = document.createElement('div');
  wrap.style.cssText = 'display: flex; flex-direction: column; gap: 4px;';

  const label = document.createElement('div');
  label.style.cssText = 'font-size: 11px; text-transform: uppercase; color: var(--jellio-trending); font-weight: 700;';
  label.textContent = 'Announcement';
  wrap.appendChild(label);

  if (imageUrl) {
    const img = document.createElement('img');
    img.src = imageUrl;
    img.alt = 'Announcement';
    img.style.cssText = 'max-height: 120px; border-radius: 8px; object-fit: contain; margin-bottom: 4px;';
    wrap.appendChild(img);
  }

  const msgEl = document.createElement('div');
  msgEl.style.cssText = 'font-size: 15px; font-weight: 600;';
  msgEl.textContent = text;
  wrap.appendChild(msgEl);

  toastEl.appendChild(wrap);
  toastRoot.appendChild(toastEl);

  announcementTimeout = setTimeout(() => {
    toastEl.style.opacity = '0';
    toastEl.style.transition = 'opacity 250ms ease';
    setTimeout(() => toastEl.remove(), 250);
  }, durationMs);
}

export function showServerOverlay(overlay) {
  if (typeof document === 'undefined' || !overlay) return;
  const announceRoot = document.getElementById('jellio-announce-root');
  if (!announceRoot) {
    showAnnouncement(overlay);
    return;
  }

  announceRoot.innerHTML = '';
  if (overlayTimeout) clearTimeout(overlayTimeout);

  const title = overlay.Title || overlay.title || '';
  const text = overlay.Text || overlay.Message || overlay.text || overlay.Name || '';
  const imageUrl = overlay.ImageUrl || overlay.imageUrl || null;
  const durationMs = Number(overlay.DurationMs || overlay.durationMs) || 8000;

  const card = document.createElement('div');
  card.className = 'jellio-toast jellio-toast-announcement';
  card.style.cssText = 'max-width: 680px; background: rgba(20, 20, 22, 0.96); padding: 16px 24px; border-radius: 16px; border: 1px solid rgba(255,255,255,0.18); box-shadow: 0 16px 40px rgba(0,0,0,0.8); display: flex; align-items: center; gap: 16px;';

  if (imageUrl) {
    const img = document.createElement('img');
    img.src = imageUrl;
    img.alt = '';
    img.style.cssText = 'max-height: 84px; max-width: 140px; border-radius: 10px; object-fit: cover;';
    card.appendChild(img);
  }

  const col = document.createElement('div');
  col.style.cssText = 'display: flex; flex-direction: column; gap: 4px;';
  if (title) {
    const tEl = document.createElement('div');
    tEl.style.cssText = 'font-size: 15px; font-weight: 800; color: #FFFFFF;';
    tEl.textContent = title;
    col.appendChild(tEl);
  }
  if (text) {
    const bEl = document.createElement('div');
    bEl.style.cssText = 'font-size: 14px; color: var(--jellio-text-secondary);';
    bEl.textContent = text;
    col.appendChild(bEl);
  }
  card.appendChild(col);
  announceRoot.appendChild(card);

  overlayTimeout = setTimeout(() => {
    card.style.opacity = '0';
    card.style.transition = 'opacity 250ms ease';
    setTimeout(() => card.remove(), 250);
  }, Math.max(1500, durationMs));
}

export const showAnnouncementToast = showToast;
