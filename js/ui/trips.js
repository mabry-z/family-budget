// Trip mode (migration 015): while a trip is on, savings purchases can be
// put on it. A trip runs across pay periods; its purchases stay in their own
// period and never count toward the budget (they're all from_savings).
//   Settings → the switch, and Past trips. Overview → a card while it's on.
//   The trip sheet → every purchase, by pay period, type or card.
import { money, sum, signedAmount, parseWhole, barFor } from '../budget.js';
import { purchaseDate, newestPurchaseFirst, rangeLabel, shortDay } from '../paydays.js';
import { TRIP_TYPES } from '../config.js';
import { cardInfo } from './imports.js';
import { esc, errorMessage, showToast, showFormError, openSheet, closeSheet, wireSheet, selectChip } from './dom.js';

const settingsBackdrop = document.getElementById('settingsBackdrop');
const settingsEl = document.getElementById('tripSettings');
const cardEl = document.getElementById('tripCard');

const tripBackdrop = document.getElementById('tripBackdrop');
const tripTitle = document.getElementById('tripTitle');
const headEl = document.getElementById('tripHead');
const movedEl = document.getElementById('tripMoved');
const viewChips = document.getElementById('tripViewChips');
const listEl = document.getElementById('tripList');
const actionsEl = document.getElementById('tripActions');

const editBackdrop = document.getElementById('tripEditBackdrop');
const editForm = document.getElementById('tripEditForm');
const editTitle = document.getElementById('tripEditTitle');
const nameInput = document.getElementById('tripName');
const fundInput = document.getElementById('tripFund');
const movedField = document.getElementById('tripMovedField');
const movedInput = document.getElementById('tripMovedInput');
const editError = document.getElementById('tripEditError');
const editSubmit = document.getElementById('tripEditSubmit');

const pastBackdrop = document.getElementById('pastTripsBackdrop');
const pastList = document.getElementById('pastTripsList');

let ctx;
let trips = null;   // null until migration 015 has been run: the feature stays hidden
let openId = null;  // the trip on the trip sheet
let editing = null; // the trip being edited, or null for a new one
let view = 'period';

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const activeTrip = () => trips?.find(t => t.is_active) ?? null;
const spentOf = trip => sum(trip.expenses, signedAmount);

function amountHtml(e) {
  return e.transaction_type === 'refund'
    ? `<span class="amt-refund">+${money(e.amount)}</span>` : `<span>${money(e.amount)}</span>`;
}

// ---------- Settings and Overview ----------

function renderSettings() {
  settingsEl.hidden = !trips;
  if (!trips) return;
  const on = activeTrip();
  const past = trips.filter(t => !t.is_active);
  settingsEl.innerHTML = `
    <div class="list-card">
      <div class="trip-switch-row">
        <div><div class="trip-switch-title">Trip mode</div>
        <div class="store-meta">${on ? `On · ${esc(on.name)}` : 'Track savings purchases for a trip, separate from the budget'}</div></div>
        <button type="button" class="switch" role="switch" aria-checked="${!!on}" aria-label="Trip mode" data-trip-switch></button>
      </div>
      ${past.length ? `<button type="button" class="trip-link-row" data-past-trips><span>Past trips · ${past.length}</span><span class="go">›</span></button>` : ''}
    </div>`;
}

function fundHtml(trip) {
  const spent = spentOf(trip);
  if (trip.fund === null) return { left: null, spent, bar: '' };
  const bar = barFor(spent, trip.fund, false);
  return {
    left: trip.fund - spent, spent,
    bar: `<div class="bar-track"><div class="bar-fill ${bar.cls}" style="width:${bar.pct}%"></div></div>`,
  };
}

function renderCard() {
  const trip = activeTrip();
  cardEl.hidden = !trip;
  if (!trip) { cardEl.innerHTML = ''; return; }
  const { left, spent, bar } = fundHtml(trip);
  const nums = left === null ? `<b>${money(spent)}</b><small>spent</small>`
    : left < 0 ? `<b class="negative">${money(-left)} over</b><small>${money(trip.fund)} set aside</small>`
    : `<b>${money(left)} left</b><small>of ${money(trip.fund)}</small>`;
  cardEl.innerHTML = `
    <div class="cat-top">
      <div><div class="cat-name">${esc(trip.name)}</div><div class="store-meta">Trip · from savings</div></div>
      <div class="cat-nums">${nums}</div>
    </div>
    ${bar}
    <div class="trip-card-foot"><span>${plural(trip.expenses.length, 'purchase')} · ${money(spent)}</span><span class="review-hint">See all</span></div>`;
}

// ---------- The trip sheet ----------

function groupsBy(expenses, keyOf) {
  const groups = new Map();
  for (const e of expenses) {
    const { key, label } = keyOf(e);
    if (!groups.has(key)) groups.set(key, { key, label, list: [] });
    groups.get(key).list.push(e);
  }
  return [...groups.values()].map(g => ({ ...g, total: sum(g.list, signedAmount) }));
}

function rowHtml(e) {
  const color = ctx.authorColorOf(e.created_by);
  const dot = color ? `<span class="author-dot" style="background:${esc(color)};"></span>` : '';
  const meta = [shortDay(purchaseDate(e)), view === 'type' ? null : e.trip_type ?? 'Other', view === 'card' ? null : cardInfo(e.card).label]
    .filter(Boolean).join(' · ');
  return `<button type="button" class="trip-row" data-trip-expense="${esc(e.id)}">`
    + `<span class="store-name"><span class="trip-merchant">${dot}${esc(e.merchant || 'Unknown')}</span><span class="store-meta">${esc(meta)}</span></span>`
    + amountHtml(e) + '</button>';
}

function listHtml(trip) {
  if (!trip.expenses.length) {
    return `<div class="empty">Nothing yet. ${trip.is_active ? `Tap + and choose ${esc(trip.name)}.` : ''}</div>`;
  }
  const groups = view === 'period'
    ? groupsBy(trip.expenses, ctx.periodOf).sort((a, b) => b.key.localeCompare(a.key)) // newest first
    : groupsBy(trip.expenses, view === 'type'
      ? e => ({ key: e.trip_type ?? 'Other', label: e.trip_type ?? 'Other' })
      : e => ({ key: cardInfo(e.card).value, label: cardInfo(e.card).label })).sort((a, b) => b.total - a.total);
  return groups.map(g => `<div class="trip-group"><span>${esc(g.label)}</span><span>${money(g.total)}</span></div>`
    + g.list.sort(newestPurchaseFirst).map(rowHtml).join('')).join('');
}

function movedHtml(trip, spent) {
  const due = spent - trip.moved;
  const status = due > 0 ? `<span>Still to move</span><span class="trip-due">${money(due)}</span>`
    : due < 0 ? `<span>Moved more than spent</span><span>${money(-due)}</span>`
    : `<span>Still to move</span><span>${money(0)}</span>`;
  return `<div class="summary-row"><span>Moved from savings</span><span>${money(trip.moved)}</span></div>
    <div class="summary-row">${status}</div>
    ${due > 0 ? `<button type="button" class="cat-action" data-trip-moved="${trip.moved + due}">I moved ${money(due)}</button>` : ''}`;
}

function renderTrip() {
  const trip = trips?.find(t => t.id === openId);
  if (!trip) return closeSheet(tripBackdrop);
  const { left, spent, bar } = fundHtml(trip);
  const days = trip.expenses.map(purchaseDate);
  const first = days.length ? new Date(Math.min(...days)) : null;
  const last = days.length ? new Date(Math.max(...days)) : null;
  const range = !first ? '' : +first === +last ? shortDay(first) : rangeLabel(first, last);

  tripTitle.textContent = trip.name;
  headEl.innerHTML = `
    <div class="left-label">${left === null ? 'Spent' : left < 0 ? 'Over the trip fund' : 'Left of trip fund'}</div>
    <div class="left-amount${left < 0 ? ' negative' : ''}">${money(left === null ? spent : Math.abs(left))}</div>
    ${bar}
    <div class="left-note">${[left === null ? '' : `${money(spent)} spent of ${money(trip.fund)}`, range].filter(Boolean).join(' · ') || 'No purchases yet'}</div>`;
  movedEl.innerHTML = movedHtml(trip, spent);
  listEl.innerHTML = listHtml(trip);
  actionsEl.innerHTML = `
    <button type="button" class="secondary-btn" data-trip-edit>Edit trip</button>
    <button type="button" class="secondary-btn" data-trip-power>${trip.is_active ? 'Turn off trip' : 'Turn trip back on'}</button>`;
}

function openTrip(id) {
  openId = id;
  view = 'period';
  selectChip(viewChips, viewChips.querySelector('[data-value="period"]'));
  renderTrip();
  tripBackdrop.querySelector('.sheet').scrollTop = 0;
  openSheet(tripBackdrop);
}

// ---------- New trip / edit trip ----------

function openEdit(trip = null) {
  editing = trip;
  editTitle.textContent = trip ? 'Edit trip' : 'New trip';
  nameInput.value = trip?.name ?? '';
  fundInput.value = trip?.fund ?? '';
  movedField.hidden = !trip;
  movedInput.value = trip?.moved ?? 0;
  editSubmit.textContent = trip ? 'Save changes' : 'Turn on trip';
  showFormError(editError, '');
  openSheet(editBackdrop);
}

async function submitEdit(e) {
  e.preventDefault();
  const name = nameInput.value.trim();
  const fund = fundInput.value.trim() ? parseWhole(fundInput.value) : null;
  const moved = parseWhole(movedInput.value || '0');
  if (!name) return showFormError(editError, 'Give the trip a name.');
  if (fundInput.value.trim() && fund === null) return showFormError(editError, 'The trip fund must be a whole number of dollars.');
  if (editing && moved === null) return showFormError(editError, 'Moved from savings must be a whole number of dollars.');
  showFormError(editError, '');
  editSubmit.disabled = true;
  try {
    if (editing) await ctx.onUpdate(editing.id, { name, fund, moved });
    else {
      await ctx.onCreate({ name, fund });
      showToast(`${name} is on. New purchases start on it; tap Budget for anything else.`, { ok: true });
    }
    closeSheet(editBackdrop);
  } catch (err) {
    showFormError(editError, tripError(err));
  } finally {
    editSubmit.disabled = false;
  }
}

// 23505: the "one trip on at a time" rule, e.g. the other phone just did it.
const tripError = err => err?.code === '23505'
  ? 'Another trip is already on. Turn it off first.' : `Couldn't save: ${errorMessage(err)}`;

// Runs a change from a button, showing any error as a toast.
async function change(button, id, fields, done) {
  button.disabled = true;
  try {
    await ctx.onUpdate(id, fields);
    if (done) showToast(done, { ok: true });
    return true;
  } catch (err) {
    showToast(tripError(err));
    return false;
  } finally {
    button.disabled = false;
  }
}

const turnOff = (button, trip) =>
  change(button, trip.id, { is_active: false }, `${trip.name} is off. It's in Settings → Past trips.`);

// ---------- Past trips ----------

function renderPast() {
  const past = (trips ?? []).filter(t => !t.is_active);
  pastList.innerHTML = past.length ? past.map(t => `<button type="button" class="trip-row" data-open-trip="${t.id}">`
    + `<span class="store-name"><span class="trip-merchant">${esc(t.name)}</span><span class="store-meta">${plural(t.expenses.length, 'purchase')}${t.fund === null ? '' : ` · ${money(t.fund)} set aside`}</span></span>`
    + `<span>${money(spentOf(t))}</span></button>`).join('') : '<div class="empty">No past trips.</div>';
}

// ctx: { onCreate({name, fund}), onUpdate(id, fields), onEditExpense(expense),
//        periodOf(expense) → { key, label }, authorColorOf(userId) }
export function initTrips(context) {
  ctx = context;
  [tripBackdrop, editBackdrop, pastBackdrop].forEach(wireSheet);

  settingsEl.addEventListener('click', e => {
    const toggle = e.target.closest('[data-trip-switch]');
    if (toggle) {
      const on = activeTrip();
      if (on) return turnOff(toggle, on);
      closeSheet(settingsBackdrop);
      openEdit();
    } else if (e.target.closest('[data-past-trips]')) {
      closeSheet(settingsBackdrop);
      renderPast();
      openSheet(pastBackdrop);
    }
  });

  cardEl.addEventListener('click', () => { if (activeTrip()) openTrip(activeTrip().id); });

  viewChips.addEventListener('click', e => {
    const chip = e.target.closest('.chip');
    if (!chip) return;
    view = chip.dataset.value;
    selectChip(viewChips, chip);
    renderTrip();
  });
  tripBackdrop.addEventListener('click', async e => {
    const trip = trips?.find(t => t.id === openId);
    const button = e.target.closest('button');
    if (!trip || !button) return;
    const { tripExpense, tripMoved } = button.dataset;
    if (tripExpense) ctx.onEditExpense(trip.expenses.find(x => String(x.id) === tripExpense));
    else if (tripMoved) change(button, trip.id, { moved: Number(tripMoved) });
    else if ('tripEdit' in button.dataset) openEdit(trip);
    else if ('tripPower' in button.dataset) {
      const ok = trip.is_active ? await turnOff(button, trip)
        : await change(button, trip.id, { is_active: true }, `${trip.name} is back on.`);
      if (ok) closeSheet(tripBackdrop);
    }
  });

  pastList.addEventListener('click', e => {
    const row = e.target.closest('[data-open-trip]');
    if (!row) return;
    closeSheet(pastBackdrop);
    openTrip(Number(row.dataset.openTrip));
  });
  editForm.addEventListener('submit', submitEdit);
  editForm.addEventListener('input', () => showFormError(editError, ''));
}

// list: every trip, newest first, each with its .expenses; null = not set up.
export function renderTrips(list) {
  trips = list;
  renderSettings();
  renderCard();
  if (tripBackdrop.classList.contains('open')) renderTrip();
}

export const tripTypeChips = () => TRIP_TYPES.map(t =>
  `<button type="button" class="chip" data-value="${t}">${t}</button>`).join('');
