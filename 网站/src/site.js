const menuButton = document.querySelector('.menu-toggle');
const mainNav = document.querySelector('.main-nav');
menuButton?.addEventListener('click', () => {
  const expanded = menuButton.getAttribute('aria-expanded') === 'true';
  menuButton.setAttribute('aria-expanded', String(!expanded));
  mainNav?.classList.toggle('open', !expanded);
});
mainNav?.addEventListener('click', event => {
  if (event.target.closest('a')) {
    mainNav.classList.remove('open');
    menuButton?.setAttribute('aria-expanded', 'false');
  }
});
const filterButtons = [...document.querySelectorAll('.filter-button')];
const researchCards = [...document.querySelectorAll('.research-card')];
for (const button of filterButtons) {
  button.addEventListener('click', () => {
    const filter = button.dataset.filter;
    for (const item of filterButtons) {
      item.classList.toggle('active', item === button);
      item.setAttribute('aria-pressed', String(item === button));
    }
    for (const card of researchCards) card.hidden = filter !== '全部' && card.dataset.type !== filter;
  });
}

const backToTop = document.querySelector('.back-to-top');
if (backToTop) {
  const updateBackToTop = () => {
    backToTop.hidden = window.scrollY <= window.innerHeight;
  };
  window.addEventListener('scroll', updateBackToTop, { passive: true });
  window.addEventListener('resize', updateBackToTop);
  updateBackToTop();
  backToTop.addEventListener('click', () => {
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    window.scrollTo({ top: 0, behavior: reduceMotion ? 'auto' : 'smooth' });
  });
}
