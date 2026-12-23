// Keep the browser tab aligned with the large heading currently shown on the page.
function visibleHeading() {
  return [...document.querySelectorAll('h1')].find(heading => heading.getClientRects().length > 0);
}

function syncPageTitle() {
  const heading = visibleHeading();
  if (!heading) return;
  const copy = heading.cloneNode(true);
  copy.querySelectorAll('.dot').forEach(dot => dot.remove());
  const title = copy.textContent.replace(/\s+/g, ' ').trim();
  if (title && document.title !== title) document.title = title;
}

let pending = false;
function scheduleTitleSync() {
  if (pending) return;
  pending = true;
  requestAnimationFrame(() => {
    pending = false;
    syncPageTitle();
  });
}

new MutationObserver(mutations => {
  if (mutations.some(({ type, target, addedNodes, removedNodes }) => {
    const element = target.nodeType === Node.ELEMENT_NODE ? target : target.parentElement;
    if (type === 'characterData') return Boolean(element?.closest('h1'));
    if (type === 'attributes') return Boolean(element?.closest('h1') || element?.querySelector('h1'));
    return Boolean(element?.closest('h1') || [...addedNodes, ...removedNodes].some(node =>
      node.nodeType === Node.ELEMENT_NODE && (node.matches('h1') || node.querySelector('h1'))));
  })) scheduleTitleSync();
}).observe(document.body, { subtree: true, attributes: true, attributeFilter: ['hidden', 'class', 'style'], childList: true, characterData: true });

scheduleTitleSync();
