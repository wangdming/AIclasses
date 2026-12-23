function flash(page, fields) {
  const invalid = {};
  for (const field of fields) invalid[field] = true;
  if (page.requiredTimer) clearTimeout(page.requiredTimer);
  page.setData({invalid, invalidFlash: false, error: ''});
  page.requiredTimer = setTimeout(() => {
    page.requiredTimer = null;
    page.setData({invalidFlash: true});
  }, 20);
}

function clear(page, field) {
  if (!page.data.invalid || !page.data.invalid[field]) return;
  page.setData({invalid: {...page.data.invalid, [field]: false}});
}

function dispose(page) {
  if (page.requiredTimer) clearTimeout(page.requiredTimer);
  page.requiredTimer = null;
}

module.exports = {flash, clear, dispose};
