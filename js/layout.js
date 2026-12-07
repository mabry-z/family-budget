// Icon rail on the right: a plain script in <head> (runs before the page
// draws) that sets <html class="rail"> on the iPhone Duo, folded or open.
// Folded, the Duo's outer screen is about as narrow as a big iPhone, so
// width can't tell them apart — its shape can: about 2:3, where every
// regular iPhone is 9:19.5 or taller (iPhone SE 9:16 = 0.56). screen.* is
// the whole screen, so Safari's toolbars don't change the answer. Opened,
// any wide-and-tall window gets the rail and two panes (see cadence.css).
// (Drawing behind the clock is the status-bar meta in index.html — iPhone
// only reads it from the page itself, and when the icon is added.)
(function () {
  const twoPanes = window.matchMedia('(min-width:700px) and (min-height:500px)');
  function update() {
    const short = Math.min(screen.width, screen.height);
    const long = Math.max(screen.width, screen.height);
    const squat = short >= 400 && short / long > 0.62;
    document.documentElement.classList.toggle('rail', squat || twoPanes.matches);
  }
  update();
  window.addEventListener('resize', update);
  twoPanes.addEventListener('change', update);
})();
