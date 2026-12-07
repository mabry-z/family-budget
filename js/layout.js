// Icon rail on the right: a plain script in <head> (runs before the page
// draws) that sets <html class="rail"> when the iPhone Duo is opened (any
// window 700+ wide and 500+ tall), along with the two panes in
// cadence.css. Folded, the Duo keeps the regular phone layout with the
// bottom tab bar — the rail made its outer screen too narrow — and so does
// every regular iPhone.
(function () {
  const twoPanes = window.matchMedia('(min-width:700px) and (min-height:500px)');
  function update() {
    document.documentElement.classList.toggle('rail', twoPanes.matches);
  }
  update();
  twoPanes.addEventListener('change', update);
})();
