// Contextual action menu modal + multi-select Friend Watchlist picker matching CardDialog & FriendWatchlistDialog.
import { pushFocusTrap, popFocusTrap, focusFirstIn } from '../../input/spatialNav.js';
import { friendsRepository } from '../../data/friends.js';
import { showToast } from '../overlays/toasts.js';

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function openCardDialog({ title = 'Options', actions = [], onDismiss = () => {} }) {
  const overlayRoot = document.getElementById('jellio-overlay-root');
  if (!overlayRoot) return null;

  const scrim = document.createElement('div');
  scrim.className = 'jellio-card-dialog-scrim';

  let actionsHtml = '';
  for (let i = 0; i < actions.length; i++) {
    const act = actions[i];
    const dangerClass = act.danger ? ' jellio-card-options-item-danger' : '';
    actionsHtml += `
      <button type="button" class="jellio-card-options-item${dangerClass}" data-focusable="true" data-index="${i}">
        <span>${escapeHtml(act.label)}</span>
        ${act.badge ? `<span style="font-size: 12px; opacity: 0.7;">${escapeHtml(act.badge)}</span>` : ''}
      </button>
    `;
  }

  scrim.innerHTML = `
    <div class="jellio-card-dialog" data-focus-group="card-dialog">
      <div class="jellio-card-dialog-header">${escapeHtml(title)}</div>
      <div class="jellio-card-dialog-body">
        ${actionsHtml}
      </div>
    </div>
  `;

  const closeDialog = () => {
    popFocusTrap(scrim);
    scrim.remove();
    onDismiss();
  };

  scrim.addEventListener('click', (e) => {
    if (e.target === scrim) {
      closeDialog();
      return;
    }

    const btn = e.target.closest('button[data-index]');
    if (btn) {
      const idx = parseInt(btn.getAttribute('data-index'), 10);
      const action = actions[idx];
      closeDialog();
      if (action && typeof action.onClick === 'function') {
        action.onClick();
      }
    }
  });

  overlayRoot.appendChild(scrim);
  pushFocusTrap(scrim, closeDialog);

  return { close: closeDialog };
}

/**
 * Multi-select modal to share an item to one or more friends' watchlists (`friendsRepository.addToWatchlists`).
 */
export async function openFriendWatchlistModal(item) {
  if (!item || !item.Id) return;
  const overlayRoot = document.getElementById('jellio-overlay-root');
  if (!overlayRoot) return;

  let friends = [];
  try {
    const snap = await friendsRepository.list();
    friends = (snap && snap.Friends) || [];
  } catch (_) {}

  if (friends.length === 0) {
    showToast('No friends available yet. Add friends in Quick Hub.', 'info');
    return;
  }

  const selected = new Set();
  const scrim = document.createElement('div');
  scrim.className = 'jellio-card-dialog-scrim';

  const closeDialog = () => {
    popFocusTrap(scrim);
    scrim.remove();
  };

  const renderModal = () => {
    const rowsHtml = friends
      .map((f) => {
        const isChecked = selected.has(f.UserId);
        return `
          <button type="button" class="jellio-card-options-item" data-focusable="true" data-toggle-friend="${escapeHtml(f.UserId)}">
            <span>${escapeHtml(f.UserName || 'Friend')}</span>
            <span style="font-weight: 800; color: ${isChecked ? 'var(--jellio-trending)' : 'var(--jellio-text-tertiary)'};">
              ${isChecked ? '✓ Selected' : 'Select'}
            </span>
          </button>
        `;
      })
      .join('');

    scrim.innerHTML = `
      <div class="jellio-card-dialog" data-focus-group="friend-watchlist-dialog" style="min-width: 420px;">
        <div class="jellio-card-dialog-header">Add "${escapeHtml(item.Name || 'Title')}" to Friend's Watchlist</div>
        <div class="jellio-card-dialog-body" style="max-height: 320px; overflow-y: auto;">
          ${rowsHtml}
        </div>
        <div style="display: flex; justify-content: flex-end; gap: 10px; padding: 12px 12px 4px;">
          <button type="button" class="jellio-btn" data-focusable="true" data-fw-action="cancel">Cancel</button>
          <button type="button" class="jellio-btn jellio-btn-primary" data-focusable="true" data-fw-action="send">
            Add (${selected.size})
          </button>
        </div>
      </div>
    `;
  };

  renderModal();

  scrim.addEventListener('click', async (e) => {
    if (e.target === scrim) {
      closeDialog();
      return;
    }
    const friendBtn = e.target.closest('[data-toggle-friend]');
    if (friendBtn) {
      const uid = friendBtn.getAttribute('data-toggle-friend');
      if (selected.has(uid)) selected.delete(uid);
      else selected.add(uid);
      renderModal();
      const restored = scrim.querySelector(`[data-toggle-friend="${uid}"]`);
      if (restored) restored.focus();
      else focusFirstIn(scrim);
      return;
    }

    const actBtn = e.target.closest('[data-fw-action]');
    if (!actBtn) return;
    const act = actBtn.getAttribute('data-fw-action');
    if (act === 'cancel') {
      closeDialog();
    } else if (act === 'send') {
      if (selected.size === 0) {
        showToast('Select at least one friend', 'info');
        return;
      }
      try {
        await friendsRepository.addToWatchlists(item.Id, Array.from(selected));
        showToast(`Added to ${selected.size} friend watchlist${selected.size > 1 ? 's' : ''}`, 'info');
      } catch (_) {
        showToast('Could not add to friend watchlist', 'error');
      }
      closeDialog();
    }
  });

  overlayRoot.appendChild(scrim);
  pushFocusTrap(scrim, closeDialog);
}
