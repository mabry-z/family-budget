// Icon rail on the right: a plain script in <head> (runs before the page
// draws) that sets <html class="rail"> on the iPhone Duo, folded or open.
// Folded, the Duo's outer screen is about as narrow as a big iPhone, so
// width can't tell them apart — its shape can: about 2:3, where every
// regular iPhone is 9:19.5 or taller (iPhone SE 9:16 = 0.56). screen.* is
// the whole screen, so Safari's toolbars don't change the answer. Opened,
// any wide-and-tall window gets the rail and two panes (see cadence.css).
//
// On the Duo (in Dark) it also lets Cadence draw behind the clock and
// battery (html.under-clock + the black-translucent status bar): otherwise
// iPhone keeps a solid strip there, and on the Duo that strip runs down the
// whole right edge. Regular iPhones keep the solid bar. Light stays solid
// too: the clock text is always white there. iPhone reads this when Cadence
// is added to the home screen, so re-add the icon after a change.
(function () {
  const twoPanes = window.matchMedia('(min-width:700px) and (min-height:500px)');
  function update() {
    const short = Math.min(screen.width, screen.height);
    const long = Math.max(screen.width, screen.height);
    const squat = short >= 400 && short / long > 0.62;
    document.documentElement.classList.toggle('rail', squat || twoPanes.matches);
  }
  update();

  const s0 = Math.min(screen.width, screen.height) / Math.max(screen.width, screen.height);
  const duo = Math.min(screen.width, screen.height) >= 400 && s0 > 0.62;
  if (duo && document.documentElement.dataset.theme !== 'light') {
    const meta = document.createElement('meta');
    meta.name = 'apple-mobile-web-app-status-bar-style';
    meta.content = 'black-translucent';
    document.head.append(meta);
    document.documentElement.classList.add('under-clock');
  }

  window.addEventListener('resize', update);
  twoPanes.addEventListener('change', update);
})();
