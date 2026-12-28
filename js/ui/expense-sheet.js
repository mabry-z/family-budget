import { CARDS } from '../config.js';
import { parseWhole, money } from '../budget.js';
import { esc, errorMessage, showFormError, openSheet, closeSheet, wireSheet, selectChip } from './dom.js';
import { badgeHtml, cardInfo, whenLabel, importDollars } from './imports.js';
import { tripTypeChips } from './trips.js';
import { today, toISO, fromISO, addDays, dayOf, shortDay, purchaseDate } from '../paydays.js';

const backdrop = document.getElementById('expenseBackdrop');
const form = document.getElementById('expenseForm');
const titleEl = document.getElementById('expenseTitle');
const categoryChips = document.getElementById('categoryChips');
const merchantInput = document.getElementById('merchantInput');
const suggestEl = document.getElementById('merchantSuggest');
const typeChips = document.getElementById('typeChips');
const amountInput = document.getElementById('amountInput');
const cardChips = document.getElementById('cardChips');
const errorEl = document.getElementById('expenseError');
const submitBtn = document.getElementById('expenseSubmit');
const deleteBtn = document.getElementById('expenseDelete');
const paidFromChips = document.getElementById('paidFromChips');
const paidFromHint = document.getElementById('paidFromHint');
const tripChip = document.getElementById('tripChip');
const tripTypeField = document.getElementById('tripTypeField');
const tripTypeGroup = document.getElementById('tripTypeChips');
const categoryField = document.getElementById('categoryField');
const categoryHint = document.getElementById('categoryHint');
const importNote = document.getElementById('importNote');
const dismissBtn = document.getElementById('importDismiss');
const billMatchEl = document.getElementById('billMatch');
const orPurchaseEl = document.getElementById('orPurchase');
const dateChips = document.getElementById('dateChips');
const dateInput = document.getElementById('dateInput');
const datePickLabel = document.getElementById('datePickLabel');
const dateLocked = document.getElementById('dateLocked');
const dateHint = document.getElementById('dateHint');

let ctx;
let trip = null; // the trip this expense can go on (see ctx.getTrip), or null
let editing = null;
let importing = null; // a card_imports row being reviewed (see imports.js)
let categoryTouched = false; // a category was tapped since the sheet opened
// Purchase date: the chosen day (ISO), the days allowed (the period's, up to
// today), and whether it was changed since the sheet opened.
let date = { chosen: null, min: null, max: null, touched: false, alertAt: null };

const selectedValue = group => group.querySelector('.chip.selected')?.dataset.value ?? null;

function selectByValue(group, value) {
  const chip = [...group.querySelectorAll('.chip')].find(c => c.dataset.value === String(value));
  selectChip(group, chip ?? group.querySelector('.chip'));
}

// Stores entered before, matching what's typed. Tap the name to fill it in,
// or the ✕ end to hide that store from suggestions.
function renderSuggestions() {
  const stores = ctx.suggestMerchants(merchantInput.value, Number(selectedValue(categoryChips)));
  suggestEl.innerHTML = stores.map(s =>
    `<span class="chip suggest-chip">`
    + `<button type="button" class="suggest-name" data-merchant="${esc(s.name)}">${esc(s.name)}</button>`
    + `<button type="button" class="suggest-hide" data-hide="${esc(s.key)}" aria-label="Stop suggesting ${esc(s.name)}">✕</button>`
    + `</span>`).join('');
  suggestEl.hidden = !stores.length;
}

// A store-less card purchase (Star): once the store is typed or picked, go to
// the category it used last time, unless a category was already tapped.
function suggestForTypedStore() {
  if (!importing || importing.merchant || importing.unreadable || categoryTouched) return;
  const suggested = ctx.suggestCategory(merchantInput.value.trim());
  const extra = ctx.getCategoryChoices()[0].id;
  selectByValue(categoryChips, suggested ?? extra);
}

// ---------- Purchase date ----------

const inDateRange = iso => iso >= date.min && iso <= date.max;
const inEarlierPeriod = () => !editing && !date.alertAt && date.chosen < date.periodStart;

// Today / Yesterday when they're allowed, else "Pick a day" showing the
// chosen day. A new expense may also be dated in the period before (e.g.
// yesterday's receipt on payday) and then goes there. Card purchases show
// the alert's time instead, and it can't be changed.
function renderDate(error = '') {
  dateChips.hidden = !!date.alertAt;
  dateLocked.hidden = !date.alertAt;
  if (date.alertAt) {
    const card = cardInfo(importing ? importing.card : editing.card).label;
    dateLocked.textContent = `${shortDay(dayOf(date.alertAt))} · ${new Date(date.alertAt).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}`;
    dateHint.textContent = `From the ${card} alert`;
    dateHint.hidden = false;
    return;
  }
  const todayISO = toISO(today());
  const yesterdayISO = toISO(addDays(today(), -1));
  const [todayChip, yesterdayChip, pickChip] = dateChips.querySelectorAll('.chip');
  todayChip.hidden = !inDateRange(todayISO);
  yesterdayChip.hidden = !inDateRange(yesterdayISO);
  const chip = date.chosen === todayISO && !todayChip.hidden ? todayChip
    : date.chosen === yesterdayISO && !yesterdayChip.hidden ? yesterdayChip : pickChip;
  selectChip(dateChips, chip);
  datePickLabel.textContent = chip === pickChip ? shortDay(fromISO(date.chosen)) : 'Pick a day';
  dateInput.min = date.min;
  dateInput.max = date.max;
  dateInput.value = date.chosen;
  dateHint.textContent = error || (inEarlierPeriod() ? `Goes in ${date.earlierLabel}` : '');
  dateHint.hidden = !dateHint.textContent;
}

function openDate(expense) {
  const range = ctx.getDateRange(expense);
  const todayISO = toISO(today());
  date = {
    // Editing keeps an expense in its period; a new one may go in the one before.
    min: expense ? range.periodStart : range.earlierStart,
    max: range.max,
    periodStart: range.periodStart,
    earlierLabel: range.earlierLabel,
    touched: false,
    alertAt: importing?.occurred_at ?? expense?.card_import?.occurred_at ?? null,
    // New expenses start on today, or the nearest day of the period being added to.
    chosen: expense ? toISO(purchaseDate(expense))
      : todayISO < range.periodStart ? range.periodStart : todayISO > range.max ? range.max : todayISO,
  };
  renderDate();
}

// What to save as spent_on, or undefined to leave it as it is.
function chosenDate() {
  if (importing) return toISO(dayOf(importing.occurred_at));
  if (date.alertAt || (editing && !date.touched)) return undefined;
  return date.chosen;
}

function setDate(iso) {
  if (!iso) return;
  if (!inDateRange(iso)) {
    // Some phones' calendars ignore the allowed range.
    renderDate(`Pick a day from ${shortDay(fromISO(date.min))} to ${shortDay(fromISO(date.max))}.`);
    return;
  }
  date.chosen = iso;
  date.touched = true;
  renderDate();
}

// Trip purchases are savings purchases that also belong to a trip.
const onTrip = () => selectedValue(paidFromChips) === 'trip';
const fromSavings = () => onTrip() || selectedValue(paidFromChips) === 'savings';

// Savings purchases don't count toward a category, so the choice is dimmed;
// a trip purchase asks what it was for instead.
function updatePaidFrom() {
  const savings = fromSavings();
  categoryField.classList.toggle('muted', savings);
  categoryField.hidden = onTrip();
  tripTypeField.hidden = !onTrip();
  paidFromHint.hidden = !savings;
  if (importing) submitBtn.textContent = onTrip() ? `Add to ${trip.name}` : savings ? 'Add as savings purchase' : 'Add to budget';
}

// "Chase Sapphire Reserve Visa" → "Sapphire Reserve".
function shortAccount(account, cardLabel) {
  return String(account || '')
    .replace(new RegExp('^' + cardLabel + '\\s+', 'i'), '')
    .replace(/\s+(visa|mastercard|card|credit card)$/i, '')
    .trim();
}

const sentenceCase = s => String(s).charAt(0).toUpperCase() + String(s).slice(1).toLowerCase();

// The box at the top of the review sheet: who, which card, when, and what
// the bank said.
function importNoteHtml(imp) {
  const label = cardInfo(imp.card).label;
  if (imp.unreadable) {
    return `${badgeHtml(imp.card)}<div>This ${esc(label)} alert from ${esc(whenLabel(imp.occurred_at, { withDay: true }))} couldn’t be read. `
      + `Find it in Gmail’s <b>Needs review</b> folder and fill in the details here.</div>`;
  }
  const color = ctx.authorColorOf(imp.cardholder_user_id);
  const dot = color ? `<span class="author-dot" style="background:${esc(color)};"></span>` : '';
  const who = imp.cardholder ? `${dot}<span class="note-who">${esc(imp.cardholder)}</span> · ` : '';
  const account = shortAccount(imp.account, label);
  const cents = (imp.amount_cents / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  // No store on the alert (Star): show what it said instead, e.g. "Other purchases".
  const what = imp.merchant || (imp.merchant_raw ? sentenceCase(imp.merchant_raw) : '');
  return `${badgeHtml(imp.card)}<div>${who}${account ? `${esc(account)} · ` : ''}${esc(whenLabel(imp.occurred_at, { withDay: true }))}`
    + `<br><b>$${cents}</b>${what ? ` · ${esc(what)}` : ''}</div>`;
}

// What several bill names start with: "Oura - L", "Oura -Z" → "Oura".
function sharedName(names) {
  let prefix = names[0];
  for (const n of names) while (!n.toLowerCase().startsWith(prefix.toLowerCase())) prefix = prefix.slice(0, -1);
  return prefix.replace(/[^A-Za-z0-9]+$/, '').trim();
}

// "Is this your TKS Internet bill?" — shown when a card purchase looks like
// one of the period's unpaid bills (imp.bill, see matchBill in merchants.js).
// When several fit ("Is this one of your Oura bills?") there's a button for
// each. Paying one sets that period's bill to what was charged, rounded.
function billMatchHtml(imp) {
  const { bills, learned, earlier, paycheckLabel } = imp.bill;
  // The bill is in the paycheck before (pay came early): say which one.
  const from = earlier ? ` for the ${esc(paycheckLabel)}` : '';
  const dollars = importDollars(imp);
  const cents = (imp.amount_cents / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const label = cardInfo(imp.card).label;
  const amounts = bills.map(b => Math.round(Number(b.amount)));
  const buttons = bills.map((b, i) =>
    `<button type="button" class="save-btn" data-pay-bill="${i}">Mark ${esc(b.name)} paid`
    + `${earlier && i === 0 && bills.length > 1 ? ` (${esc(paycheckLabel)})` : ''}</button>`).join('');

  let question, detail;
  if (bills.length === 1) {
    question = `Is this your ${esc(bills[0].name)} bill?`;
    detail = dollars === amounts[0]
      ? `${money(amounts[0])} in Bills${from} · not marked paid yet`
      : `${money(amounts[0])} in Bills${from}. ${esc(label)} charged $${cents}, so it’ll change to ${money(dollars)}.`;
  } else {
    const shared = sharedName(bills.map(b => b.name));
    question = shared ? `Is this one of your ${esc(shared)} bills?` : 'Is this one of these bills?';
    const same = amounts.every(a => a === amounts[0]);
    detail = (same ? `${bills.length === 2 ? 'Both' : 'All'} are ${money(amounts[0])} in Bills. ` : '')
      + `${esc(label)} charged $${cents}`
      + (amounts.some(a => a !== dollars) ? `, so the one you pick will change to ${money(dollars)}.` : '.');
  }
  const recognize = bills.length === 1 ? ' as this bill' : '';
  return `<div class="bill-match-head"><div class="check">✓</div>`
    + `<div class="bill-match-text"><b>${question}</b><br>${detail}</div></div>`
    + buttons
    + (learned ? '' : `<div class="hint">Cadence will recognize ${esc(imp.merchant)}${recognize} from now on.</div>`);
}

// ctx: { getCategoryChoices() → [{id, name}], categoryIdOf(expense),
//        suggestMerchants(typed, categoryId) → [{name, key}], onHideMerchant(key),
//        suggestCategory(merchant) → categoryId | null, authorColorOf(userId),
//        getTrip(expense) → the trip that's on (or the expense's own) | null,
//        getDateRange(expense) → { periodStart, max, earlierStart, earlierLabel }: the viewed period's days
//          (ISO, up to today) and the period before, which a new expense may also be dated in,
//        onSave({id?, importId?, category_id, merchant, amount, card, transaction_type, from_savings, trip_id, trip_type, spent_on?}),
//        onDelete(id), onDismissImport(importId), onPayBill(imp, bill, dollars) }
export function initExpenseSheet(context) {
  ctx = context;
  wireSheet(backdrop);

  merchantInput.addEventListener('input', () => {
    suggestForTypedStore();
    renderSuggestions();
  });
  suggestEl.addEventListener('click', async e => {
    const hide = e.target.closest('[data-hide]');
    if (hide) {
      hide.closest('.chip').remove(); // straight away; the list redraws once it's saved
      await ctx.onHideMerchant(hide.dataset.hide);
      renderSuggestions();
      return;
    }
    const chip = e.target.closest('[data-merchant]');
    if (!chip) return;
    merchantInput.value = chip.dataset.merchant;
    suggestForTypedStore();
    renderSuggestions();
  });

  cardChips.innerHTML = CARDS.map(c =>
    `<button type="button" class="chip card-chip" data-value="${esc(c.value)}">`
    + `<span class="card-badge" style="background:${c.color};">${esc(c.badge)}</span>`
    + `<span class="card-label">${esc(c.label)}</span></button>`
  ).join('');

  tripTypeGroup.innerHTML = tripTypeChips();

  for (const group of [tripTypeGroup, categoryChips, typeChips, cardChips, paidFromChips]) {
    group.addEventListener('click', e => {
      const chip = e.target.closest('.chip');
      if (chip) selectChip(group, chip);
    });
  }
  // After the selection above: the category changes which stores come first.
  categoryChips.addEventListener('click', e => {
    if (e.target.closest('.chip')) categoryTouched = true;
    renderSuggestions();
  });
  paidFromChips.addEventListener('click', updatePaidFrom);

  dateChips.addEventListener('click', e => {
    const value = e.target.closest('.chip')?.dataset.value;
    if (value === 'today') setDate(toISO(today()));
    else if (value === 'yesterday') setDate(toISO(addDays(today(), -1)));
  });
  // Phones open their calendar on a tap; computers need asking.
  dateInput.addEventListener('click', () => {
    try { dateInput.showPicker?.(); } catch { /* already open, or not allowed */ }
  });
  dateInput.addEventListener('change', () => setDate(dateInput.value));

  form.addEventListener('submit', async e => {
    e.preventDefault();
    const merchant = merchantInput.value.trim();
    const amount = parseWhole(amountInput.value);
    const categoryId = Number(selectedValue(categoryChips));

    if (!merchant) return showFormError(errorEl, 'Enter a merchant.');
    if (!amount) return showFormError(errorEl, 'Amount must be a whole number of dollars, more than 0.');
    showFormError(errorEl, '');

    submitBtn.disabled = true;
    try {
      await ctx.onSave({
        id: editing?.id,
        importId: importing?.id,
        category_id: categoryId,
        merchant,
        amount,
        card: selectedValue(cardChips),
        transaction_type: selectedValue(typeChips),
        from_savings: fromSavings(),
        trip_id: onTrip() ? trip.id : null,
        trip_type: onTrip() ? selectedValue(tripTypeGroup) : null,
        spent_on: chosenDate(),
      });
      closeSheet(backdrop);
    } catch (err) {
      showFormError(errorEl, `Couldn't save: ${errorMessage(err)}`);
    } finally {
      submitBtn.disabled = false;
    }
  });

  // Two taps instead of confirm(), which some browsers block silently.
  deleteBtn.addEventListener('click', async () => {
    if (!editing) return;
    if (!deleteBtn.dataset.armed) {
      deleteBtn.dataset.armed = 'true';
      deleteBtn.textContent = `Tap again to delete ${editing.merchant || 'this expense'}`;
      return;
    }
    deleteBtn.disabled = true;
    try {
      await ctx.onDelete(editing.id);
      closeSheet(backdrop);
    } catch (err) {
      showFormError(errorEl, `Couldn't delete: ${errorMessage(err)}`);
    } finally {
      deleteBtn.disabled = false;
    }
  });

  billMatchEl.addEventListener('click', async e => {
    const button = e.target.closest('[data-pay-bill]');
    const bill = importing?.bill?.bills[Number(button?.dataset.payBill)];
    if (!bill) return;
    button.disabled = true;
    try {
      await ctx.onPayBill(importing, bill, importDollars(importing));
      closeSheet(backdrop);
    } catch (err) {
      showFormError(errorEl, `Couldn't mark it paid: ${errorMessage(err)}`);
    } finally {
      button.disabled = false;
    }
  });

  dismissBtn.addEventListener('click', async () => {
    if (!importing) return;
    if (!dismissBtn.dataset.armed) {
      dismissBtn.dataset.armed = 'true';
      dismissBtn.textContent = 'Tap again to ignore it';
      return;
    }
    dismissBtn.disabled = true;
    try {
      await ctx.onDismissImport(importing.id);
      closeSheet(backdrop);
    } catch (err) {
      showFormError(errorEl, `Couldn't ignore: ${errorMessage(err)}`);
    } finally {
      dismissBtn.disabled = false;
    }
  });
}

// Pass an expense to edit it; nothing to add a new one; or a card_imports
// row (second argument) to review a purchase from a card alert.
export function openExpenseSheet(expense = null, imp = null) {
  editing = expense;
  importing = expense ? null : imp;
  const choices = ctx.getCategoryChoices();

  categoryChips.innerHTML = choices.map(c =>
    `<button type="button" class="chip" data-value="${c.id}">${esc(c.name)}</button>`
  ).join('');

  if (expense) {
    const catId = ctx.categoryIdOf(expense);
    selectByValue(categoryChips, choices.some(c => c.id === catId) ? catId : choices[0].id); // Extra
    merchantInput.value = expense.merchant || '';
    selectByValue(typeChips, expense.transaction_type || 'expense');
    amountInput.value = expense.amount;
    selectByValue(cardChips, CARDS.some(c => c.value === expense.card) ? expense.card : 'Other');
  } else if (importing) {
    const suggested = importing.merchant ? ctx.suggestCategory(importing.merchant) : null;
    const pick = choices.some(c => c.id === suggested) ? suggested : choices[0].id; // Extra
    selectByValue(categoryChips, pick);
    merchantInput.value = importing.merchant || '';
    selectByValue(typeChips, 'expense');
    amountInput.value = importing.unreadable ? '' : importDollars(importing);
    selectByValue(cardChips, CARDS.some(c => c.value === importing.card) ? importing.card : 'Other');
  } else {
    selectChip(categoryChips, categoryChips.querySelector('.chip'));
    merchantInput.value = '';
    selectByValue(typeChips, 'expense');
    amountInput.value = '';
    selectByValue(cardChips, CARDS[0].value);
  }
  // While a trip is on, new purchases start on it.
  trip = ctx.getTrip(expense);
  tripChip.hidden = !trip;
  tripChip.textContent = trip?.name ?? '';
  selectByValue(tripTypeGroup, expense?.trip_type ?? 'Other');
  selectByValue(paidFromChips, !expense ? (trip ? 'trip' : 'budget')
    : !expense.from_savings ? 'budget' : expense.trip_id && trip ? 'trip' : 'savings');
  openDate(expense);

  importNote.hidden = !importing;
  importNote.innerHTML = importing ? importNoteHtml(importing) : '';
  const bill = importing?.bill;
  billMatchEl.hidden = orPurchaseEl.hidden = !bill;
  billMatchEl.innerHTML = bill ? billMatchHtml(importing) : '';
  categoryHint.hidden = !importing || importing.unreadable;
  categoryTouched = false;
  if (importing && !importing.unreadable && !importing.merchant) {
    categoryHint.textContent = 'Type the store. If you’ve used it before, its category is picked for you.';
  } else if (importing && !importing.unreadable) {
    const suggested = ctx.suggestCategory(importing.merchant);
    const name = choices.find(c => c.id === suggested)?.name;
    categoryHint.textContent = name
      ? `Suggested: ${importing.merchant} went to ${name} last time.`
      : 'New store, so nothing to suggest yet. Next time it’ll remember.';
  }

  titleEl.textContent = expense ? 'Edit expense'
    : importing ? `New ${cardInfo(importing.card).label} purchase` : 'Add expense';
  submitBtn.textContent = expense ? 'Save changes' : importing ? 'Add to budget' : 'Add expense';
  deleteBtn.hidden = !expense;
  deleteBtn.textContent = 'Delete expense';
  delete deleteBtn.dataset.armed;
  dismissBtn.hidden = !importing;
  dismissBtn.textContent = 'Ignore';
  delete dismissBtn.dataset.armed;
  updatePaidFrom();
  showFormError(errorEl, '');
  renderSuggestions();
  openSheet(backdrop);
}
