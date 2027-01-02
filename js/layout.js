// Icon rail on the right: a plain script in <head> (runs before the page
// draws) that sets, on an opened iPhone Duo:
//   <html class="rail">          any window 600+ wide and 500+ tall
//   <html class="rail upright">  held upright (under 700 wide): one column,
//                                instead of the two panes at 700+
// Folded, the Duo keeps the regular phone layout with the bottom tab bar —
// the rail made its outer screen too narrow — and so does every regular
// iPhone. The layouts themselves are in cadence.css.
(function () {
  const root = document.documentElement;
  const open = window.matchMedia('(min-width:600px) and (min-height:500px)');
  const twoPanes = window.matchMedia('(min-width:700px) and (min-height:500px)');
  function update() {
    const upright = open.matches && !twoPanes.matches;
    root.classList.toggle('rail', open.matches);
    root.classList.toggle('upright', upright);
    // Held upright, iPhone gives a home-screen app a page shorter than the
    // screen (by the height of the clock's strip), leaving a bare band along
    // the bottom. Measure it so cadence.css can draw over it.
    const missing = upright && navigator.standalone === true
      ? Math.max(screen.width, screen.height) - window.innerHeight : 0;
    root.style.setProperty('--screen-gap', `${Math.min(Math.max(missing, 0), 120)}px`);
  }
  update();
  open.addEventListener('change', update);
  twoPanes.addEventListener('change', update);
  window.addEventListener('resize', update);
})();
