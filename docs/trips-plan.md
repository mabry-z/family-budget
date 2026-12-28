# Trip mode

Purchases for a trip, paid from savings, kept apart from the budget and
reviewed in one place even when the trip runs across pay periods.

## How it works

- Settings → **Trip mode** switches it on: a name and, if wanted, the savings
  set aside. One trip at a time; both parents' phones see it.
- While it's on: a card on Overview, and the trip as a third "Paid from"
  choice (new purchases and card alerts start on it) with What for: Lodging,
  Food, Transport, Fun, Other.
- The trip sheet lists every purchase by pay period, type or card, and tracks
  how much still has to be moved out of savings. Moving money happens at the
  bank; "I moved $X" only records it.
- Switched off: the card and the choice disappear. The purchases stay savings
  purchases. Past trips opens it again, and can turn it back on.

## Going live, in this order

1. Run `supabase/migrations/015_trips.sql` in the Supabase SQL editor. The
   live app keeps working.
2. Push the code. Before step 1 has run, the app hides trips.
