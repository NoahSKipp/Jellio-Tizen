/**
 * Unified 10-foot ErrorState card + HomeSkeleton shimmer matching ErrorState.kt and HomeScreen.kt (v1.0.0 / v1.2.5).
 */
import { t } from '../../runtime/i18n.js';

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * Creates a DOM element for a recoverable screen error with a focusable "Try Again" pill button.
 */
export function renderErrorState({
  title = t('something_went_wrong', 'Something went wrong'),
  detail = t('check_connection_try_again', 'Could not load content from the server. Check your network connection and try again.'),
  retryLabel = t('try_again', 'Try Again'),
  onRetry = null,
} = {}) {
  const wrap = document.createElement('div');
  wrap.className = 'jellio-error-state';

  wrap.innerHTML = `
    <div class="jellio-error-state-icon" aria-hidden="true">!</div>
    <div class="jellio-error-state-title">${escapeHtml(title)}</div>
    ${detail ? `<div class="jellio-error-state-detail">${escapeHtml(detail)}</div>` : ''}
    ${
      typeof onRetry === 'function'
        ? `<button type="button" class="jellio-btn jellio-btn-primary jellio-btn-pill" data-focusable="true" data-action="error-retry" style="margin-top: 8px; height: 48px; padding: 0 28px;">
             ${escapeHtml(retryLabel)}
           </button>`
        : ''
    }
  `;

  if (typeof onRetry === 'function') {
    const btn = wrap.querySelector('[data-action="error-retry"]');
    if (btn) {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        onRetry();
      });
    }
  }

  return wrap;
}

/**
 * Renders a shimmer skeleton row track while catalog/genre rows are still loading.
 */
export function renderSkeletonRow(cardCount = 8, titleWidthPx = 180) {
  const row = document.createElement('div');
  row.className = 'jellio-row-container jellio-skeleton-row';
  row.setAttribute('aria-hidden', 'true');

  const header = document.createElement('div');
  header.className = 'jellio-skeleton-box';
  header.style.cssText = `width: ${titleWidthPx}px; height: 20px; margin-left: 52px; margin-bottom: 12px; border-radius: 6px;`;
  row.appendChild(header);

  const track = document.createElement('div');
  track.className = 'jellio-row-track';
  for (let i = 0; i < cardCount; i++) {
    const card = document.createElement('div');
    card.className = 'jellio-skeleton-box jellio-skeleton-card';
    track.appendChild(card);
  }
  row.appendChild(track);
  return row;
}

/**
 * Renders full HomeSkeleton (Showcase placeholder + 2 skeleton rows).
 */
export function renderHomeSkeleton() {
  const frag = document.createDocumentFragment();
  frag.appendChild(renderSkeletonRow(8, 210));
  frag.appendChild(renderSkeletonRow(8, 170));
  return frag;
}
