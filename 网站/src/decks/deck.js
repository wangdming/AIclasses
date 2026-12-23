const slides = [...document.querySelectorAll('.slide')];
const count = document.querySelector('[data-counter]');
const bar = document.querySelector('[data-progress]');
const prev = document.querySelector('[data-prev]');
const next = document.querySelector('[data-next]');
if ('scrollRestoration' in history) history.scrollRestoration = 'manual';
let index = Math.max(0, Math.min(slides.length - 1, Number(location.hash.match(/^#slide-(\d+)$/)?.[1] || 1) - 1));
function show(n, replace = false) {
  index = Math.max(0, Math.min(slides.length - 1, n));
  slides.forEach((slide, i) => { slide.hidden = i !== index; slide.setAttribute('aria-hidden', String(i !== index)); });
  count.textContent = `${String(index + 1).padStart(2, '0')} / ${String(slides.length).padStart(2, '0')}`;
  bar.style.width = `${((index + 1) / slides.length) * 100}%`;
  prev.disabled = index === 0;
  next.disabled = index === slides.length - 1;
  const hash = `#slide-${index + 1}`;
  if (replace) history.replaceState(null, '', hash); else history.pushState(null, '', hash);
  slides[index].scrollTo(0, 0);
  window.scrollTo(0, 0);
}
prev.addEventListener('click', () => show(index - 1));
next.addEventListener('click', () => show(index + 1));
document.addEventListener('keydown', event => {
  if (['ArrowRight', 'PageDown', ' '].includes(event.key)) { event.preventDefault(); show(index + 1); }
  if (['ArrowLeft', 'PageUp'].includes(event.key)) { event.preventDefault(); show(index - 1); }
  if (event.key === 'Home') { event.preventDefault(); show(0); }
  if (event.key === 'End') { event.preventDefault(); show(slides.length - 1); }
});
window.addEventListener('hashchange', () => {
  const n = Number(location.hash.match(/^#slide-(\d+)$/)?.[1]);
  if (n && n !== index + 1) show(n - 1, true);
});
let touchX = null;
document.addEventListener('touchstart', event => { touchX = event.touches[0]?.clientX ?? null; }, { passive: true });
document.addEventListener('touchend', event => {
  if (touchX === null) return;
  const distance = (event.changedTouches[0]?.clientX ?? touchX) - touchX;
  if (Math.abs(distance) > 70) show(index + (distance < 0 ? 1 : -1));
  touchX = null;
}, { passive: true });
show(index, true);
window.addEventListener('pageshow', () => window.scrollTo(0, 0));
