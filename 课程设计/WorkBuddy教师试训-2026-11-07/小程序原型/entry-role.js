const key = 'kyxsMiniEntryRole';
const roles = ['teacher', 'parent'];

function current() {
  const value = wx.getStorageSync(key);
  return roles.includes(value) ? value : '';
}

function choose(role) {
  if (!roles.includes(role)) throw new Error('身份无效');
  wx.setStorageSync(key, role);
}

function clear() { wx.removeStorageSync(key); }

module.exports = {current, choose, clear};
