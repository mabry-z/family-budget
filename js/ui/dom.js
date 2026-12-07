const ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

// For any user-entered text going into innerHTML (merchants, names).
export function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, ch => ESCAPES[ch]);
}

export function errorMessage(err) {
  return err?.message || String(err);
}

let toastTimer;
// Errors by default; { ok: true } for good news.
export function showToast(message, { ok = false } = {}) {
  const toast = document.getElementById('toast');
  toast.textContent = message;
  toast.classList.toggle('ok', ok);
  toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { toast.hidden = true; }, 6000);
}

export function showFormError(el, message) {
  el.textContent = message || '';
  el.hidden = !message;
}

// A soft fade at the bottom of a sheet while there's more to scroll to.
function updateFade(sheet) {
  sheet.classList.toggle('more-below', sheet.scrollHeight - sheet.scrollTop - sheet.clientHeight > 4);
}

function addFade(sheet) {
  if (sheet.querySelector(':scope > .sheet-fade')) return;
  const fade = document.createElement('div');
  fade.className = 'sheet-fade';
  sheet.append(fade);
  const update = () => requestAnimationFrame(() => updateFade(sheet));
  sheet.addEventListener('scroll', update, { passive: true });
  new ResizeObserver(update).observe(sheet);
  new MutationObserver(update).observe(sheet, { childList: true, subtree: true }); // rows added/removed
}

// Bottom sheets: open/close, backdrop tap, ✕ button, Escape key.
export function openSheet(backdrop) {
  const sheet = backdrop.querySelector('.sheet');
  if (sheet) {
    addFade(sheet);
    sheet.append(sheet.querySelector(':scope > .sheet-fade')); // keep it last
    requestAnimationFrame(() => updateFade(sheet));
  }
  backdrop.classList.add('open');
}

export function closeSheet(backdrop) {
  backdrop.classList.remove('open');
}

export function wireSheet(backdrop) {
  backdrop.addEventListener('click', e => {
    if (e.target === backdrop || e.target.closest('[data-close]')) closeSheet(backdrop);
  });
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape') closeSheet(backdrop);
  });
  const sheet = backdrop.querySelector('.sheet');
  if (sheet) wireDragToClose(backdrop, sheet);
}

// Pull down to close: always works from the grabber/header (they never
// scroll — see the static touch-action:none on .grabber/.sheet-head in
// cadence.css — so there's no race to lose there), and as a best-effort
// extra from anywhere else in the sheet once it's scrolled to the top.
// That second path relies on switching touch-action off mid-gesture, which
// not every browser honors for the gesture already in progress (Android
// does; iOS Safari applies it only to the next touch) — the header is what
// makes the gesture work everywhere.
const CLOSE_DRAG_PX = 90;

// Two panes (the opened Duo — see the media queries in cadence.css): sheets
// are a panel on the right, so they're dragged right to close, not down.
const TWO_PANES = window.matchMedia('(min-width:700px) and (min-height:500px)');
const isPanel = () => TWO_PANES.matches && !document.body.classList.contains('kid-mode');

function wireDragToClose(backdrop, sheet) {
  let pointerId = null;
  let startY = 0;
  let startX = 0;
  let sideways = false;
  let dragging = false;
  let deltaY = 0;
  let mayDrag = false;

  sheet.addEventListener('pointerdown', e => {
    if (!e.isPrimary || e.button > 0) return;
    pointerId = e.pointerId;
    startY = e.clientY;
    startX = e.clientX;
    sideways = isPanel();
    dragging = false;
    deltaY = 0;
    const fromHandle = !!e.target.closest?.('.grabber, .sheet-head');
    mayDrag = fromHandle || (!sideways && sheet.scrollTop <= 1); // panel: header only
    if (!fromHandle) sheet.style.touchAction = mayDrag ? 'none' : '';
  });

  sheet.addEventListener('pointermove', e => {
    if (e.pointerId !== pointerId) return;
    const dy = sideways ? e.clientX - startX : e.clientY - startY;
    if (!dragging) {
      if (mayDrag && dy > 8) {
        dragging = true;
        sheet.setPointerCapture(pointerId);
        sheet.style.transition = 'none';
      } else {
        return;
      }
    }
    deltaY = Math.max(0, dy);
    e.preventDefault();
    sheet.style.transform = sideways ? `translateX(${deltaY}px)` : `translateY(${deltaY}px)`;
  });

  const release = e => {
    if (e.pointerId !== pointerId) return;
    pointerId = null;
    sheet.style.touchAction = '';
    if (!dragging) return;
    dragging = false;
    sheet.style.transition = '';
    sheet.style.transform = '';
    if (deltaY > CLOSE_DRAG_PX) closeSheet(backdrop);
  };
  sheet.addEventListener('pointerup', release);
  sheet.addEventListener('pointercancel', release);
}

// Single-select chip group: keeps exactly one chip `.selected`.
export function selectChip(group, chip) {
  group.querySelectorAll('.chip').forEach(c => c.classList.toggle('selected', c === chip));
}

// Icon rail (html.rail, set by js/layout.js — the Duo, open or closed): the settings gear
// moves from the header to the bottom of the rail, and back when the rail
// goes away (a smaller window, or kid mode). Moving the button keeps its
// click handler.
function placeSettingsButton() {
  const gear = document.getElementById('openSettings');
  const rail = document.querySelector('.tabbar');
  const titleRow = document.querySelector('#appHeader .title-row');
  if (!gear || !rail || !titleRow) return;
  const target = document.documentElement.classList.contains('rail') && !document.body.classList.contains('kid-mode') ? rail : titleRow;
  if (gear.parentElement !== target) target.append(gear);
}
const watchClass = { attributes: true, attributeFilter: ['class'] };
new MutationObserver(placeSettingsButton).observe(document.body, watchClass);            // kid mode
new MutationObserver(placeSettingsButton).observe(document.documentElement, watchClass); // html.rail
placeSettingsButton();
