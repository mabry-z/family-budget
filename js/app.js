import * as db from './data.js';
import * as auth from './auth.js';
import { CARDS, AUTHOR_COLORS } from './config.js';
import {
  periodForDate, shiftPeriod, samePeriod, periodStartISO, buildBudget, cardTotals, snapshotCategories, signedAmount,
  coversOverages,
} from './budget.js';
import { merchantIndex, suggestMerchants, isSuggested } from './merchants.js';
import { today, toISO, fromISO, addDays, rangeLabel, expectedPayday } from './paydays.js';
import { showToast, errorMessage, openSheet } from './ui/dom.js';
import { initOverview, renderOverview } from './ui/overview.js';
import { initBills, renderBills } from './ui/bills.js';
import { renderSummary } from './ui/summary.js';
import { initInsights, renderInsights, invalidateInsights } from './ui/insights.js';
import { initExpenseSheet, openExpenseSheet } from './ui/expense-sheet.js';
import { initSettingsSheet, openSettingsSheet } from './ui/settings-sheet.js';
import { initPaydaySheet, openPaydaySheet } from './ui/payday-sheet.js';
import { initSignIn, showSignIn, showNoHousehold, hideGate } from './ui/sign-in.js';
import { initHousehold, renderHousehold } from './ui/household.js';
import { initAppearance } from './ui/appearance.js';
import { initStoresSheet } from './ui/stores-sheet.js';
import { initImports, renderImports, importDollars } from './ui/imports.js';
import { merchantKey, matchBill } from './merchants.js';
import * as push from './notifications.js';
import { initNotifications, refreshNotifications, setNotificationsForKid } from './ui/notifications.js';
import { initChores, loadChores, openChoreSheet, showTask } from './ui/chores.js';
import { initKid, loadKid } from './ui/kid.js';
import { initTrips, renderTrips } from './ui/trips.js';

// Start asking about the next paycheck this many days before its expected
// date — the bank usually deposits a day or two early.
const PAYDAY_ASK_DAYS_EARLY = 3;
const NOT_YET_KEY = 'cadence.paydayNotYet';

const state = {
  period: null,          // the period being viewed: { year, month, startDay }
  payPeriods: [],        // every pay_periods row, oldest first
  periodRow: null,       // pay_periods row for the viewed period
  carryIn: 0,            // Extra carried into the viewed period
  overageStart: null,    // first period ('YYYY-MM-DD') whose overages come out of Extra
  categories: [],        // every category, including archived ones and Extra
  periodCategories: [],  // this period's snapshot: [{ id, name, color, sort_order, amount, emptied }]
  extraCategory: null,
  fixedCosts: [],
  expenses: [],
  budget: null,
  merchants: new Map(),  // every store entered, for suggestions (see merchants.js)
  authorColors: new Map(), // user_id → dot colour for "who added this" (see enterApp)
  hiddenMerchants: new Set(), // stores hidden from suggestions (merchantKey()s)
  trips: null,           // every trip with its purchases (see db.loadTrips); null before migration 015
  imports: [],           // card alert purchases waiting for review (any period)
  activeScreen: 'overview',
  kidMode: false,        // signed in as a kid: only their chores (js/ui/kid.js)
};

const periodLabelEl = document.getElementById('periodLabel');

// Old-app rows may only carry the category name; fall back to it, then to Extra.
function categoryIdOf(expense) {
  if (expense.category_id != null) return expense.category_id;
  const name = String(expense.category ?? '').toLowerCase();
  const match = state.categories.find(c => c.name.toLowerCase() === name);
  return match ? match.id : state.extraCategory.id;
}

// Savings purchases are shown but never counted (migration 008).
const budgetExpenses = expenses => expenses.filter(e => !e.from_savings);

// ---------- Periods and their real dates ----------

const rowToPeriod = row => ({ year: row.year, month: row.month, startDay: row.start_day });
const rowFor = period => state.payPeriods.find(r => r.start_date === periodStartISO(period));
const startedRows = () => state.payPeriods.filter(r => r.starts_on);

// The latest period whose pay has arrived (confirmed start on or before today).
function currentPeriod() {
  const todayISO = toISO(today());
  const last = startedRows().filter(r => r.starts_on <= todayISO).at(-1);
  return last ? rowToPeriod(last) : periodForDate(today());
}

// Confirmed start, or the expected payday for periods that haven't started.
function startOf(period) {
  const row = rowFor(period);
  return row?.starts_on ? fromISO(row.starts_on) : expectedPayday(period).date;
}

function periodRangeLabel(period) {
  return rangeLabel(startOf(period), addDays(startOf(shiftPeriod(period, 1)), -1));
}

// The period a card purchase belongs to, by the day it happened (on this
// phone's calendar): the latest period that had started by then.
function periodOfMoment(iso) {
  const d = new Date(iso);
  const day = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  let period = currentPeriod();
  for (let i = 0; i < 48 && startOf(period) > day; i++) period = shiftPeriod(period, -1);
  return period;
}

// "Dec 1 paycheck" / "Dec 15 paycheck", by the period's label (start_day 16
// is the mid-month paycheck, normally the 15th), not the day pay arrived.
const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
function paycheckLabel(period) {
  return `${MONTHS_SHORT[period.month - 1]} ${period.startDay === 16 ? 15 : 1} paycheck`;
}

// ---------- Loading ----------

let loadToken = 0;
let lastLoadedAt = 0;

// quiet: background refresh — don't dim the screen.
async function loadAll({ quiet = false } = {}) {
  const token = ++loadToken;
  const period = { ...state.period };
  renderPeriodLabel();
  if (!quiet) document.body.classList.add('is-loading');
  invalidateInsights();

  try {
    const periodRow = await db.ensurePeriod(period);
    const [payPeriods, carryIn, categories, periodCats, fixedCosts, expenses, overageStart, trips] = await Promise.all([
      db.loadPayPeriods(),
      db.loadCarryIn(periodRow.id),
      db.loadCategories(),
      db.loadPeriodCategories(periodRow.id),
      db.loadFixedCosts(period),
      db.loadExpenses(period),
      db.loadOverageStart(),
      db.loadTrips(),
    ]);
    if (token !== loadToken) return; // the user moved to another period meanwhile
    state.overageStart = overageStart;

    state.payPeriods = payPeriods;
    state.periodRow = periodRow;
    state.carryIn = carryIn;
    state.categories = categories;
    state.extraCategory = categories.find(c => c.is_remainder);
    state.periodCategories = snapshotCategories(periodCats, new Map(categories.map(c => [c.id, c])));
    state.fixedCosts = fixedCosts;
    state.expenses = expenses;
    state.trips = trips;
    lastLoadedAt = Date.now();
    render();
    loadImports();
  } catch (err) {
    if (token === loadToken) showToast(`Couldn't load this period: ${errorMessage(err)}`);
  } finally {
    if (token === loadToken) document.body.classList.remove('is-loading');
  }
}

// ---------- Rendering ----------

function renderPeriodLabel() {
  periodLabelEl.textContent = periodRangeLabel(state.period);
  periodLabelEl.classList.toggle('off-current', !samePeriod(state.period, currentPeriod()));
}

function render() {
  renderPeriodLabel();
  state.budget = buildBudget({
    starting: state.periodRow.starting_amount,
    carryIn: state.carryIn,
    fixedCosts: state.fixedCosts,
    periodCategories: state.periodCategories,
    extraCategory: state.extraCategory,
    expenses: budgetExpenses(state.expenses),
    categoryIdOf,
    coverOverages: coversOverages(periodStartISO(state.period), state.overageStart),
  });
  renderOverview(state.budget, state.expenses, state.authorColors, JSON.stringify(state.period), tripNames());
  renderTrips(state.trips);
  renderBills(state.fixedCosts);
  renderSummary(state.budget, cardTotals(state.expenses, CARDS), {
    fixedCosts: state.fixedCosts,
    start: startOf(state.period),
    end: addDays(startOf(shiftPeriod(state.period, 1)), -1),
    savings: state.expenses.filter(e => e.from_savings).reduce((n, e) => n + signedAmount(e), 0),
  });
  if (state.activeScreen === 'insights') renderInsights();
}

const tripNames = () => new Map((state.trips ?? []).map(t => [t.id, t.name]));

// Card alert purchases waiting for review. Quietly skipped if it fails
// (e.g. before migration 008): the rest of the app doesn't need them.
// Each one also gets .bill when it looks like one of its period's unpaid
// bills (see matchBill) — the review sheet then offers to mark it paid.
async function loadImports() {
  try {
    const [imports, learned] = await Promise.all([
      db.loadPendingImports(),
      db.loadBillMerchants().catch(() => []),
    ]);
    const billsByPeriod = new Map();
    const billsFor = period => {
      const key = periodStartISO(period);
      if (!billsByPeriod.has(key)) {
        billsByPeriod.set(key, samePeriod(period, state.period)
          ? Promise.resolve(state.fixedCosts)
          : db.loadFixedCosts(period).catch(() => []));
      }
      return billsByPeriod.get(key);
    };
    for (const imp of imports) {
      if (imp.unreadable) continue;
      const period = periodOfMoment(imp.occurred_at);
      const before = shiftPeriod(period, -1);
      const [bills, earlierBills] = await Promise.all([billsFor(period), billsFor(before)]);
      imp.bill = matchBill(imp.merchant, importDollars(imp), bills, learned, earlierBills);
      // A linked bill found in the paycheck before (its pay came early): the
      // review sheet says which paycheck, e.g. "Dec 1 paycheck".
      if (imp.bill?.earlier) {
        imp.bill.period = before;
        imp.bill.paycheckLabel = paycheckLabel(before);
      }
    }
    state.imports = imports;
  } catch {
    state.imports = [];
  }
  renderImports(state.imports, state.authorColors);
}

// The category a store went to most often, or null for a new store.
function suggestCategory(merchant) {
  const m = state.merchants.get(merchantKey(merchant));
  if (!m) return null;
  let best = null;
  let bestCount = 0;
  for (const [id, count] of m.byCategory) if (count > bestCount) { best = id; bestCount = count; }
  return best;
}

// Store names for suggestions; refreshed after saves and on return.
async function loadMerchants() {
  try {
    state.merchants = merchantIndex(await db.loadMerchantHistory(), categoryIdOf);
  } catch {
    // Suggestions are a nicety; keep the list we had.
  }
  try {
    state.hiddenMerchants = new Set(await db.loadHiddenMerchants());
  } catch {
    // Same (and before migration 006 the table doesn't exist yet).
  }
}

// Hide or unhide a store's suggestions. Changes straight away; put back if
// the save fails.
async function setMerchantHidden(key, hidden) {
  const set = state.hiddenMerchants;
  if (hidden) set.add(key); else set.delete(key);
  try {
    await (hidden ? db.hideMerchant(key) : db.unhideMerchant(key));
  } catch (err) {
    if (hidden) set.delete(key); else set.add(key);
    showToast(`Couldn't ${hidden ? 'hide' : 'unhide'} that store: ${errorMessage(err)}`);
  }
}

// For Settings → Store suggestions, each list A–Z.
function storeLists() {
  const byName = (a, b) => a.name.localeCompare(b.name);
  const stores = [...state.merchants.values()];
  return {
    suggested: stores.filter(m => isSuggested(m, state.hiddenMerchants)).sort(byName),
    hidden: [...state.hiddenMerchants]
      .map(key => state.merchants.get(key) ?? { key, name: key, count: 0, lastUsed: null })
      .sort(byName),
  };
}

// ---------- Payday ----------

function readNotYet() {
  try { return localStorage.getItem(NOT_YET_KEY); } catch { return null; }
}

function writeNotYet(value) {
  try { localStorage.setItem(NOT_YET_KEY, value); } catch { /* private mode: ask again next load */ }
}

// "Not yet" holds for the rest of the day.
const notYetKey = period => `${periodStartISO(period)}@${toISO(today())}`;

// The next paycheck to confirm, if it's due (or nearly due) and not put off today.
function pendingPayday() {
  const last = startedRows().at(-1);
  if (!last) return null;
  const period = shiftPeriod(rowToPeriod(last), 1);
  const expected = expectedPayday(period);
  const now = today();
  const minDate = addDays(fromISO(last.starts_on), 1);
  if (now < addDays(expected.date, -PAYDAY_ASK_DAYS_EARLY) || now < minDate) return null;
  if (readNotYet() === notYetKey(period)) return null;

  const suggested = now < expected.date ? now : expected.date;
  return { period, expected, minDate, maxDate: now, defaultDate: suggested < minDate ? minDate : suggested };
}

function askAboutPayday() {
  const prompt = pendingPayday();
  if (prompt) openPaydaySheet(prompt);
}

// ---------- Refresh on return ----------
// Phones pause the page in the background, so reload whenever the app comes
// back into view — that's when the other person's changes show up.

const REFRESH_MIN_GAP_MS = 5000;

// Coming back resumes the paused page, so new code would only arrive on a
// full reload. GitHub Pages stamps every file with the deploy time; when the
// stamp changes, reload to pick up the update. (The local server sends no
// stamp, so this never fires there.)
async function fetchDeployStamp() {
  try {
    const res = await fetch('./', { method: 'HEAD', cache: 'no-store' });
    return res.headers.get('last-modified') || res.headers.get('etag');
  } catch {
    return null; // offline
  }
}
let deployStamp = null;
fetchDeployStamp().then(stamp => { deployStamp = stamp; });

async function refreshOnReturn() {
  if (state.kidMode) return refreshKidOnReturn();
  if (!state.budget || Date.now() - lastLoadedAt < REFRESH_MIN_GAP_MS) return;
  if (document.querySelector('.sheet-backdrop.open')) return; // don't disturb a sheet in progress
  lastLoadedAt = Date.now();

  const stamp = await fetchDeployStamp();
  if (stamp && deployStamp && stamp !== deployStamp) {
    window.location.reload();
    return;
  }

  // Someone may have started a new period (or the date moved on); follow
  // along if we were looking at the current one.
  const wasCurrent = samePeriod(state.period, currentPeriod());
  try {
    state.payPeriods = await db.loadPayPeriods();
  } catch {
    return; // offline; try again next time
  }
  if (wasCurrent) state.period = currentPeriod();
  await loadAll({ quiet: true });
  loadMerchants();
  loadChores({ quiet: true });
  askAboutPayday();
}

async function refreshKidOnReturn() {
  if (Date.now() - lastLoadedAt < REFRESH_MIN_GAP_MS) return;
  if (document.querySelector('.sheet-backdrop.open')) return;
  lastLoadedAt = Date.now();
  const stamp = await fetchDeployStamp();
  if (stamp && deployStamp && stamp !== deployStamp) {
    window.location.reload();
    return;
  }
  await loadKid({ quiet: true });
}

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') refreshOnReturn();
});
window.addEventListener('focus', refreshOnReturn);
window.addEventListener('pageshow', e => { if (e.persisted) refreshOnReturn(); });

// ---------- Navigation ----------

function goToPeriod(period) {
  state.period = period;
  loadAll();
}

document.getElementById('prevPeriod').addEventListener('click', () => goToPeriod(shiftPeriod(state.period, -1)));
document.getElementById('nextPeriod').addEventListener('click', () => goToPeriod(shiftPeriod(state.period, 1)));
periodLabelEl.addEventListener('click', () => goToPeriod(currentPeriod()));
periodLabelEl.addEventListener('keydown', e => {
  if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); goToPeriod(currentPeriod()); }
});

// The header shows the tab's name. Insights spans many periods and Chores
// has none, so neither has a period bar.
const SCREEN_TITLES = { overview: 'Cadence', bills: 'Bills', insights: 'Insights', summary: 'Summary', chores: 'Chores' };
const NO_PERIOD = new Set(['insights', 'chores']);
const headerEl = document.getElementById('appHeader');
const screenTitleEl = document.getElementById('screenTitle');

function showScreen(screen) {
  state.activeScreen = screen;
  screenTitleEl.textContent = SCREEN_TITLES[screen];
  headerEl.classList.toggle('no-period', NO_PERIOD.has(screen));
  document.querySelectorAll('.tab').forEach(t => t.classList.toggle('active', t.dataset.screen === screen));
  document.querySelectorAll('.screen').forEach(s => s.classList.toggle('active', s.id === `screen-${screen}`));
  fabEl.setAttribute('aria-label', screen === 'chores' ? 'Add chore' : 'Add expense');
  if (screen === 'insights' && state.budget) renderInsights();
  if (screen === 'chores') loadChores({ quiet: true });
  showFab();
}

document.querySelectorAll('.tab').forEach(tab => {
  tab.addEventListener('click', () => showScreen(tab.dataset.screen));
});

// The + button tucks away while scrolling down (so it doesn't cover the last
// rows) and comes back on scrolling up or near the top.
const fabEl = document.getElementById('openExpense');
const showFab = () => fabEl.classList.remove('tucked');
// The screen scrolls inside <main> (see "App frame" in cadence.css); the
// page itself only scrolls on the sign-in screen.
const mainEl = document.querySelector('main');
let lastScrollY = 0;
document.addEventListener('scroll', e => {
  const t = e.target;
  if (t !== mainEl && t !== document && t !== document.body && t !== document.documentElement) return; // lists, sheets
  const y = Math.max(mainEl.scrollTop, window.scrollY, document.body.scrollTop, document.documentElement.scrollTop);
  if (y < 40 || y < lastScrollY - 4) showFab();
  else if (y > lastScrollY + 4) fabEl.classList.add('tucked');
  if (Math.abs(y - lastScrollY) > 4) lastScrollY = y;
}, { capture: true, passive: true });

// ---------- Screens & sheets ----------

initOverview({
  onEditExpense: expense => openExpenseSheet(expense),
  onEmpty: async (categoryIds, emptied) => {
    try {
      await db.setCategoryEmptied(state.periodRow.id, categoryIds, emptied);
      await loadAll();
    } catch (err) {
      showToast(`Couldn't move the money: ${errorMessage(err)}`);
    }
  },
});

initBills({
  onTogglePaid: async (id, isPaid) => {
    const bill = state.fixedCosts.find(f => f.id === id);
    if (!bill) return;
    bill.is_paid = isPaid; // optimistic
    renderBills(state.fixedCosts);
    try {
      await db.setFixedPaid(id, isPaid);
    } catch (err) {
      bill.is_paid = !isPaid;
      renderBills(state.fixedCosts);
      showToast(`Couldn't update ${bill.name}: ${errorMessage(err)}`);
    }
  },
});

initInsights({
  get: () => ({
    payPeriods: state.payPeriods,
    categories: state.categories,
    extraCategory: state.extraCategory,
    currentStartISO: periodStartISO(currentPeriod()),
    categoryIdOf,
    periodLabel: row => periodRangeLabel(rowToPeriod(row)),
    periodDates: row => {
      const period = rowToPeriod(row);
      return { start: startOf(period), end: addDays(startOf(shiftPeriod(period, 1)), -1) };
    },
  }),
});

initExpenseSheet({
  // Extra first: it's what most expenses go to, so new expenses default to it.
  getCategoryChoices: () => [
    ...state.budget.cards.filter(c => c.isExtra),
    ...state.budget.cards.filter(c => !c.isExtra),
  ].map(c => ({ id: c.id, name: c.name })),
  categoryIdOf: expense => state.budget.bucketOf(expense),
  suggestMerchants: (typed, categoryId) =>
    suggestMerchants(state.merchants, typed, categoryId, state.hiddenMerchants),
  onHideMerchant: key => setMerchantHidden(key, true),
  suggestCategory,
  // The trip that's on, or the (maybe finished) one this expense is already on.
  getTrip: expense => (state.trips ?? []).find(t => (expense?.trip_id ? t.id === expense.trip_id : t.is_active)) ?? null,
  authorColorOf: userId => (userId ? state.authorColors.get(userId) : null) ?? null,
  // The viewed period's days, up to today (a period that hasn't started yet:
  // all of it), plus the period before, where a new expense may also go.
  // Editing from the trip sheet can be about another period: then its days.
  getDateRange: expense => {
    const period = expense?.period_start_day ? periodOfExpense(expense) : state.period;
    const start = startOf(period);
    const end = addDays(startOf(shiftPeriod(period, 1)), -1);
    const last = today() < start || today() > end ? end : today();
    const earlier = shiftPeriod(period, -1);
    return {
      periodStart: toISO(start),
      max: toISO(last),
      earlierStart: toISO(startOf(earlier)),
      earlierLabel: periodRangeLabel(earlier),
    };
  },
  onSave: async ({ id, importId, category_id, spent_on, trip_id, trip_type, ...fields }) => {
    const category = state.categories.find(c => c.id === category_id);
    // Keep the text column filled in too, so the old app on main still reads these rows.
    const row = {
      ...fields, category_id, category: category.name,
      ...(spent_on ? { spent_on } : {}),
      ...(state.trips ? { trip_id, trip_type } : {}), // no such columns before migration 015
    };
    if (id != null) {
      await db.updateExpense(id, row);
    } else if (importId != null) {
      await addImported(importId, row);
    } else {
      // Dated before this period started (e.g. yesterday's receipt on payday): it goes in the period before.
      const earlier = spent_on && fromISO(spent_on) < startOf(state.period);
      const p = earlier ? shiftPeriod(state.period, -1) : state.period;
      if (earlier) await db.ensurePeriod(p);
      await db.addExpense({ ...row, year: p.year, month: p.month, period_start_day: p.startDay });
      if (earlier) showToast(`Added to ${periodRangeLabel(p)}.`, { ok: true });
    }
    await loadAll();
    loadMerchants();
  },
  onPayBill: async (imp, bill, dollars) => {
    await db.payBillFromImport(imp.id, bill.id, dollars, merchantKey(imp.merchant));
    await loadAll();
    const fromEarlier = imp.bill?.earlier && bill === imp.bill.bills[0];
    const period = fromEarlier ? imp.bill.period : periodOfMoment(imp.occurred_at);
    const where = samePeriod(period, state.period) ? '' : ` (${periodRangeLabel(period)})`;
    showToast(`${bill.name} marked paid${where}.`, { ok: true });
  },
  onDismissImport: async importId => {
    await db.settleImport(importId, 'dismissed');
    await loadImports();
  },
  onDelete: async id => {
    await db.deleteExpense(id);
    await loadAll();
    loadMerchants();
  },
});

// A reviewed card purchase becomes a normal expense in the period it
// happened in, with the dot of whoever's name was on the alert. The expense
// remembers its alert, so a second phone adding it too is turned away.
async function addImported(importId, row) {
  const imp = state.imports.find(i => i.id === importId);
  const period = periodOfMoment(imp.occurred_at);
  await db.ensurePeriod(period);
  try {
    await db.addExpense({
      ...row,
      year: period.year, month: period.month, period_start_day: period.startDay,
      card_import_id: importId,
      ...(imp.cardholder_user_id ? { created_by: imp.cardholder_user_id } : {}),
    });
  } catch (err) {
    if (err?.code !== '23505') throw err;
    showToast('Already added from the other phone.', { ok: true });
  }
  await db.settleImport(importId, 'added');
  if (!samePeriod(period, state.period)) {
    showToast(`Added to ${periodRangeLabel(period)}.`, { ok: true });
  }
}

const periodOfExpense = e => ({ year: e.year, month: e.month, startDay: e.period_start_day });

initTrips({
  onCreate: async fields => {
    await db.createTrip(fields);
    await loadAll({ quiet: true });
  },
  onUpdate: async (id, fields) => {
    await db.updateTrip(id, fields);
    await loadAll({ quiet: true });
  },
  onEditExpense: expense => openExpenseSheet(expense),
  periodOf: e => ({ key: periodStartISO(periodOfExpense(e)), label: periodRangeLabel(periodOfExpense(e)) }),
  authorColorOf: userId => (userId ? state.authorColors.get(userId) : null) ?? null,
});

initImports({ onReview: imp => openExpenseSheet(null, imp) });

// A tapped notification (see sw.js): open that purchase for review, after
// fetching the latest list, since it may have arrived after the app loaded.
async function reviewImport(importId) {
  if (!state.budget) return;
  await loadImports();
  const imp = state.imports.find(i => String(i.id) === String(importId));
  if (imp) openExpenseSheet(null, imp);
  else showToast('That purchase has already been reviewed.', { ok: true });
}
push.onReviewRequest(reviewImport);

// Cadence opened by tapping a notification: ?review=<id>.
function reviewFromLink() {
  const url = new URL(window.location.href);
  const id = url.searchParams.get('review');
  if (!id) return;
  url.searchParams.delete('review');
  history.replaceState(null, '', url.pathname + url.search + url.hash);
  reviewImport(id);
}

initSettingsSheet({
  getSnapshot: () => {
    const expenseCountByCategory = new Map();
    for (const e of state.expenses) {
      const id = state.budget.bucketOf(e);
      expenseCountByCategory.set(id, (expenseCountByCategory.get(id) ?? 0) + 1);
    }
    const todayStartISO = periodStartISO(currentPeriod());
    return {
      period: { ...state.period },
      label: periodRangeLabel(state.period),
      isPast: periodStartISO(state.period) < todayStartISO,
      todayStartISO,
      startsOn: state.periodRow.starts_on ?? null,
      starting: state.periodRow.starting_amount,
      carryIn: state.carryIn,
      extraName: state.extraCategory.name,
      categories: state.budget.cards.filter(c => !c.isExtra),
      fixedCosts: state.fixedCosts,
      expenseCountByCategory,
    };
  },
  onSave: async (startsOn, args) => {
    const period = { year: args.p_year, month: args.p_month, startDay: args.p_start_day };
    if (startsOn) await db.startPeriod(period, startsOn);
    await db.saveSettings(args);
    await loadAll();
  },
});

initPaydaySheet({
  onStart: async (period, startsOnISO) => {
    await db.startPeriod(period, startsOnISO);
    state.payPeriods = await db.loadPayPeriods();
    state.period = currentPeriod();
    await loadAll();
    setTimeout(askAboutPayday, 400); // another paycheck may be waiting if the app sat unopened
  },
  onNotYet: period => writeNotYet(notYetKey(period)),
});

document.getElementById('openExpense').addEventListener('click', () => {
  if (state.activeScreen === 'chores') openChoreSheet();
  else if (state.budget) openExpenseSheet();
});
document.getElementById('openSettings').addEventListener('click', () => {
  // A kid's Settings: only appearance, notifications, PIN and sign out (the
  // budget parts are hidden by body.kid-mode).
  if (state.kidMode) openSheet(document.getElementById('settingsBackdrop'));
  else if (state.budget) openSettingsSheet();
  refreshNotifications(); // permission may have changed in the phone's Settings
});

initAppearance();
initNotifications();

initChores();

// A tapped chore notification (see sw.js): parents go to Chores and see the
// one that's waiting; a kid's screen just refreshes.
async function openChoresFromNotification(taskId) {
  if (state.kidMode) return loadKid({ quiet: true });
  if (!state.budget) return;
  showScreen('chores');
  await loadChores({ quiet: true });
  if (taskId && taskId !== 'open') showTask(taskId);
}
push.onChoresRequest(openChoresFromNotification);

// Cadence opened by tapping a chore notification: ?chores=<task id>.
function choresFromLink() {
  const url = new URL(window.location.href);
  const id = url.searchParams.get('chores');
  if (!id) return;
  url.searchParams.delete('chores');
  history.replaceState(null, '', url.pathname + url.search + url.hash);
  openChoresFromNotification(id);
}

initStoresSheet({
  getStores: storeLists,
  onHide: key => setMerchantHidden(key, true),
  onUnhide: key => setMerchantHidden(key, false),
});

initHousehold({
  onChangePassword: async password => {
    await auth.changePassword(password);
    showToast('Password changed.', { ok: true });
  },
  onSignOut: signOut,
});

initSignIn({
  onSignIn: async (email, password) => {
    const session = await auth.signIn(email, password);
    await enterApp(session);
  },
  onSignOut: signOut,
});

// ---------- Signing in and out ----------

async function signOut() {
  try {
    await push.forgetThisPhone();
    await auth.signOut();
  } catch (err) {
    showToast(`Couldn't sign out: ${errorMessage(err)}`);
  }
}

// However the session ended, start over from a clean page.
auth.onSignedOut(() => window.location.reload());

// ---------- Start ----------

async function enterApp(session) {
  let household = null;
  try {
    household = await db.loadHouseholdInfo();
    if (!household) return showNoHousehold(session.user.email);
  } catch (err) {
    showToast(`Couldn't load your household: ${errorMessage(err)}`);
  }
  renderHousehold(household, session.user.email);
  if (household?.role === 'kid') return enterKidApp(household);
  state.authorColors = new Map(
    (household?.members ?? [])
      .filter(m => m.user_id)
      .map(m => [m.user_id, AUTHOR_COLORS[m.role] ?? AUTHOR_COLORS.member])
  );
  hideGate();

  try {
    state.payPeriods = await db.loadPayPeriods();
  } catch (err) {
    showToast(`Couldn't load pay periods: ${errorMessage(err)}`);
  }
  state.period = currentPeriod();
  await loadAll();
  loadMerchants();
  loadChores({ quiet: true });
  askAboutPayday();
  push.resync();
  reviewFromLink();
  choresFromLink();
}

// A kid: their chores and nothing else (see js/ui/kid.js).
async function enterKidApp(household) {
  state.kidMode = true;
  document.body.classList.add('kid-mode');
  screenTitleEl.textContent = `Hi ${household.display_name ?? 'there'}`;
  headerEl.classList.add('no-period');
  document.querySelectorAll('.screen').forEach(s => s.classList.toggle('active', s.id === 'screen-kid'));
  setNotificationsForKid();
  initKid(household);
  hideGate();
  await loadKid();
  lastLoadedAt = Date.now();
  push.resync();
  const url = new URL(window.location.href);
  if (url.searchParams.has('chores')) {
    url.searchParams.delete('chores');
    history.replaceState(null, '', url.pathname + url.search + url.hash);
  }
}

(async function start() {
  push.registerWorker();
  let session = null;
  try {
    session = await auth.getSession();
  } catch (err) {
    showToast(`Couldn't check your sign-in: ${errorMessage(err)}`);
  }
  if (session) await enterApp(session);
  else showSignIn();
})();
