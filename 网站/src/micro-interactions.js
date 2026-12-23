/* Shared, lightweight feedback for the public site and role workspaces. */
(() => {
  const ACTION = 'button:not(:disabled),a[href],summary,select,input[type="checkbox"],input[type="radio"],input[type="file"],[role="button"],label[for]';
  let lastAction = 0;
  let lastControl = null;
  let pending = 0;
  let openTimer = 0;
  let feedbackTimer = 0;
  let sharedTooltip = null;
  const pageSkeleton = { pending: 0, shownAt: 0, showTimer: 0, hideTimer: 0, node: null, target: null, done: false };
  const boundHints = new WeakSet();
  const nativeFetch = window.fetch.bind(window);
  const nativeSend = XMLHttpRequest.prototype.send;
  const nativeOpen = XMLHttpRequest.prototype.open;

  function controlOf(target) { return target instanceof Element ? target.closest(ACTION) : null; }
  function pulse(node, name = 'micro-pressed', duration = 480) {
    if (!node || node.matches(':disabled')) return;
    node.classList.remove(name);
    void node.offsetWidth;
    node.classList.add(name);
    window.setTimeout(() => node.classList.remove(name), duration);
  }
  document.addEventListener('pointerdown', event => {
    const node = controlOf(event.target);
    if (!node) return;
    lastAction = Date.now(); lastControl = node;
    pulse(node);
  }, true);
  document.addEventListener('keydown', event => {
    if (!['Enter', ' '].includes(event.key)) return;
    const node = controlOf(event.target);
    if (!node) return;
    lastAction = Date.now(); lastControl = node;
    pulse(node);
  }, true);
  document.addEventListener('submit', event => {
    lastAction = Date.now();
    lastControl = event.submitter || event.target.querySelector('button[type="submit"],input[type="submit"]');
    pulse(lastControl);
  }, true);
  document.addEventListener('change', event => {
    const node = controlOf(event.target);
    if (!node) return;
    lastAction = Date.now(); lastControl = node;
    pulse(node, 'micro-changed', 800);
  }, true);

  function localBusyOpen() {
    return Boolean(document.querySelector('#busy[open],#busy-overlay[open],[data-ui-busy]:not([hidden])'));
  }
  function skeletonTarget() {
    return document.querySelector('body.workspace-body .app-main,body.workspace-body main') || document.getElementById('dashboard')?.closest('main');
  }
  function mountPageSkeleton() {
    if (pageSkeleton.node) return;
    const main = skeletonTarget();
    if (!main) return;
    const node = document.createElement('div');
    node.className = 'ui-page-skeleton';
    node.setAttribute('role', 'status');
    node.setAttribute('aria-label', '正在加载页面数据');
    node.innerHTML = '<span class="ui-skeleton-line ui-skeleton-line--short"></span><span class="ui-skeleton-line ui-skeleton-line--title"></span><div class="ui-skeleton-grid"><div class="ui-skeleton-card"><span class="ui-skeleton-line"></span><span class="ui-skeleton-line ui-skeleton-line--wide"></span><span class="ui-skeleton-line ui-skeleton-line--medium"></span></div><div class="ui-skeleton-card"><span class="ui-skeleton-line"></span><span class="ui-skeleton-line ui-skeleton-line--wide"></span><span class="ui-skeleton-line ui-skeleton-line--medium"></span></div></div><div class="ui-skeleton-card ui-skeleton-card--wide"><span class="ui-skeleton-line ui-skeleton-line--title"></span><span class="ui-skeleton-line ui-skeleton-line--wide"></span><span class="ui-skeleton-line"></span><span class="ui-skeleton-line ui-skeleton-line--medium"></span></div>';
    if (main.hidden) {
      node.classList.add(main.closest('.app-shell') ? 'app-main' : 'shell');
      main.classList.add('ui-skeleton-standby');
      main.before(node);
    } else {
      main.classList.add('ui-skeleton-target');
      main.prepend(node);
    }
    main.setAttribute('aria-busy', 'true');
    pageSkeleton.target = main;
    pageSkeleton.node = node;
    pageSkeleton.shownAt = performance.now();
  }
  function endPageSkeleton() {
    pageSkeleton.pending = Math.max(0, pageSkeleton.pending - 1);
    if (pageSkeleton.pending) return;
    clearTimeout(pageSkeleton.hideTimer);
    const finish = () => {
      if (pageSkeleton.pending) return;
      pageSkeleton.node?.remove();
      pageSkeleton.target?.classList.remove('ui-skeleton-target');
      pageSkeleton.target?.classList.remove('ui-skeleton-standby');
      pageSkeleton.target?.removeAttribute('aria-busy');
      pageSkeleton.node = null;
      pageSkeleton.done = true;
      document.documentElement.classList.remove('ui-skeleton-loading');
    };
    pageSkeleton.hideTimer = window.setTimeout(() => {
      if (pageSkeleton.pending) return;
      clearTimeout(pageSkeleton.showTimer);
      const elapsed = performance.now() - pageSkeleton.shownAt;
      if (pageSkeleton.node && elapsed < 350) pageSkeleton.hideTimer = window.setTimeout(finish, 350 - elapsed);
      else finish();
    }, 300);
  }
  function beginPageSkeleton() {
    pageSkeleton.pending++;
    document.documentElement.classList.add('ui-skeleton-loading');
    clearTimeout(pageSkeleton.hideTimer);
    if (!pageSkeleton.node && !pageSkeleton.showTimer) pageSkeleton.showTimer = window.setTimeout(() => {
      pageSkeleton.showTimer = 0;
      if (pageSkeleton.pending) mountPageSkeleton();
    }, 120);
    let ended = false;
    return { end() { if (ended) return; ended = true; endPageSkeleton(); } };
  }
  function dialog() {
    let node = document.getElementById('micro-busy');
    if (node) return node;
    node = document.createElement('dialog');
    node.id = 'micro-busy';
    node.className = 'micro-busy-dialog';
    node.setAttribute('aria-label', '操作正在进行');
    node.innerHTML = '<div class="micro-busy-card" role="status" aria-live="polite"><span class="micro-spinner" aria-hidden="true"></span><strong id="micro-busy-label">正在处理，请稍候…</strong><small id="micro-busy-progress"></small></div>';
    node.addEventListener('cancel', event => event.preventDefault());
    document.body.append(node);
    return node;
  }
  function toast(message, isError = false) {
    const pageToast = document.getElementById('toast');
    if (pageToast && (pageToast.classList.contains('show') || pageToast.textContent.trim() === message)) return;
    let node = document.getElementById('micro-feedback');
    if (!node) {
      node = document.createElement('div');
      node.id = 'micro-feedback';
      node.setAttribute('role', 'status');
      node.setAttribute('aria-live', 'polite');
      document.body.append(node);
    }
    node.textContent = message;
    node.className = isError ? 'micro-feedback is-error is-visible' : 'micro-feedback is-visible';
    clearTimeout(feedbackTimer);
    feedbackTimer = window.setTimeout(() => node.classList.remove('is-visible'), 2300);
  }
  function begin(message, control = lastControl) {
    if (localBusyOpen()) return null;
    pending++;
    if (!openTimer) openTimer = window.setTimeout(() => {
      openTimer = 0;
      if (!pending || localBusyOpen()) return;
      const node = dialog();
      document.getElementById('micro-busy-label').textContent = message;
      document.getElementById('micro-busy-progress').textContent = '';
      if (!node.open) node.showModal();
    }, 220);
    let ended = false;
    return {
      progress(value) {
        const label = document.getElementById('micro-busy-progress');
        if (label && Number.isFinite(value)) label.textContent = `已上传 ${Math.round(value)}%`;
      },
      end(ok, mutation) {
        if (ended) return;
        ended = true; pending = Math.max(0, pending - 1);
        if (!pending) {
          clearTimeout(openTimer); openTimer = 0;
          const node = document.getElementById('micro-busy');
          if (node?.open) node.close();
        }
        if (mutation && ok) {
          pulse(control, 'micro-complete', 1000);
          window.setTimeout(() => {
            if (!document.getElementById('toast')?.classList.contains('show')) toast('操作已完成');
          }, 140);
        }
        if (mutation && !ok) window.setTimeout(() => {
          if (!document.getElementById('toast')?.classList.contains('show')) toast('操作未完成，请重试', true);
        }, 140);
      },
    };
  }
  function requestInfo(url, method) {
    let path;
    try { path = new URL(url instanceof Request ? url.url : String(url), location.href).pathname; }
    catch { return null; }
    if (!path.startsWith('/grading-api/')) return null;
    const verb = String(method || (url instanceof Request ? url.method : 'GET')).toUpperCase();
    const mutation = !['GET', 'HEAD', 'OPTIONS'].includes(verb);
    // Quiet polling stays quiet; user actions and first dashboard load show progress.
    const interactive = Date.now() - lastAction < 1300;
    const skeleton = !mutation && Boolean(skeletonTarget()) && !pageSkeleton.done && (performance.now() < 6000 || pageSkeleton.pending > 0);
    return { mutation, skeleton, tracked: mutation || (interactive && !skeleton), message: mutation ? '正在保存，请稍候…' : '正在加载，请稍候…' };
  }
  window.fetch = async function(input, init) {
    const info = requestInfo(input, init?.method);
    const ticket = info?.skeleton ? beginPageSkeleton() : info?.tracked ? begin(info.message) : null;
    try {
      const response = await nativeFetch(input, init);
      if (!ticket) return response;
      let consumed = false;
      let bodyReading = false;
      const finish = () => { if (!consumed) { consumed = true; ticket.end(response.ok, info.mutation); } };
      for (const name of ['json', 'text', 'blob', 'arrayBuffer', 'formData']) {
        const original = response[name].bind(response);
        response[name] = (...args) => { bodyReading = true; return original(...args).finally(finish); };
      }
      // Some callers intentionally inspect only status or headers.
      window.setTimeout(() => { if (!bodyReading) finish(); }, 1000);
      return response;
    } catch (error) { ticket?.end(false, info?.mutation); throw error; }
  };
  XMLHttpRequest.prototype.open = function(method, url, ...rest) {
    this.__microInfo = requestInfo(url, method);
    return nativeOpen.call(this, method, url, ...rest);
  };
  XMLHttpRequest.prototype.send = function(...args) {
    const info = this.__microInfo;
    const ticket = info?.skeleton ? beginPageSkeleton() : info?.tracked ? begin(info.message) : null;
    if (ticket) {
      this.addEventListener('loadend', () => ticket.end(this.status >= 200 && this.status < 400, info.mutation), { once: true });
      this.upload.addEventListener('progress', event => {
        if (event.lengthComputable && event.total) ticket.progress(event.loaded / event.total * 100);
      });
    }
    try { return nativeSend.apply(this, args); }
    catch (error) { ticket?.end(false, info?.mutation); throw error; }
  };
  function prepareCompactNavigation() {
    document.querySelectorAll('.app-nav a,.app-nav button').forEach(node => {
      if (node.querySelector('.nav-icon')) return;
      const label = node.textContent.trim();
      const parts = label.match(/^(\S+)[\s\u3000]+(.+)$/u);
      if (!parts) return;
      const icon = document.createElement('span');
      icon.className = 'nav-icon';
      icon.setAttribute('aria-hidden', 'true');
      icon.textContent = parts[1];
      const text = document.createElement('span');
      text.className = 'nav-label';
      text.textContent = parts[2];
      node.replaceChildren(icon, text);
      node.setAttribute('aria-label', parts[2]);
      node.title = parts[2];
    });
  }
  function prepareInlineValidation() {
    document.addEventListener('invalid', event => {
      const field = event.target;
      if (!(field instanceof HTMLInputElement || field instanceof HTMLSelectElement || field instanceof HTMLTextAreaElement)) return;
      event.preventDefault();
      const host = field.closest('label') || field;
      let hint = field._microValidationHint;
      if (!hint) {
        hint = document.createElement('span');
        hint.className = 'micro-field-error';
        hint.id = `micro-field-error-${Math.random().toString(36).slice(2)}`;
        hint.setAttribute('role', 'alert');
        host.insertAdjacentElement('afterend', hint);
        field._microValidationHint = hint;
        field.setAttribute('aria-describedby', [field.getAttribute('aria-describedby'), hint.id].filter(Boolean).join(' '));
      }
      hint.textContent = field.validationMessage || '请检查此项内容';
      field.setAttribute('aria-invalid', 'true');
    }, true);
    const clear = event => {
      const field = event.target;
      if (!field?._microValidationHint || !field.validity?.valid) return;
      field._microValidationHint.remove();
      field._microValidationHint = null;
      field.removeAttribute('aria-invalid');
      const ids = (field.getAttribute('aria-describedby') || '').split(/\s+/).filter(id => id && !id.startsWith('micro-field-error-'));
      if (ids.length) field.setAttribute('aria-describedby', ids.join(' '));
      else field.removeAttribute('aria-describedby');
    };
    document.addEventListener('input', clear, true);
    document.addEventListener('change', clear, true);
  }
  const roleLabels = { platform_admin: '超级管理员', school_admin: '学校管理员', leader: '校领导', teacher: '教师', student: '学生' };
  const rolePage = role => role === 'platform_admin' ? '/grading/accounts-admin.html' : role === 'teacher' ? '/grading/teacher.html' : role === 'student' ? '/grading/student.html' : '/grading/school-admin.html';
  async function prepareRoleSwitcher() {
    const header = document.querySelector('body.workspace-body header.top');
    if (!header || location.pathname === '/grading/account.html') return;
    const token = sessionStorage.getItem('wswy_role_token');
    if (!token) return;
    let data;
    try {
      if (window.WswyTeacherFeature?.sessionPromise) data = await window.WswyTeacherFeature.sessionPromise;
      else {
        const response = await nativeFetch('/grading-api/api/v1/identity/session', { credentials: 'same-origin', headers: { Authorization: 'Bearer ' + token } });
        if (!response.ok) return;
        data = await response.json();
      }
    } catch { return; }
    const user = data.user;
    const options = Array.isArray(data.roles) ? data.roles : [];
    if (!user?.role || !options.length) return;
    const currentText = roleLabels[user.role] || user.role;
    const switcher = document.createElement('div');
    switcher.className = 'role-switcher';
    switcher.setAttribute('aria-label', '当前工作身份');
    if (options.length === 1) {
      const badge = document.createElement('span');
      badge.className = 'role-current';
      badge.textContent = currentText;
      switcher.append(badge);
    } else {
      const trigger = document.createElement('button');
      trigger.type = 'button';
      trigger.className = 'role-trigger';
      trigger.setAttribute('aria-haspopup', 'true');
      trigger.setAttribute('aria-expanded', 'false');
      trigger.setAttribute('aria-label', `当前身份：${currentText}；切换身份`);
      const label = document.createElement('span');
      label.textContent = currentText;
      const arrow = document.createElement('span');
      arrow.className = 'role-chevron';
      arrow.setAttribute('aria-hidden', 'true');
      arrow.textContent = '⌄';
      trigger.append(label, arrow);
      const menu = document.createElement('div');
      menu.className = 'role-menu';
      menu.setAttribute('aria-label', '选择工作身份');
      for (const item of options) {
        const isCurrent = item.role === user.role && (item.role === 'platform_admin' || item.membership_id === user.id);
        const option = document.createElement('button');
        option.type = 'button';
        option.className = 'role-option' + (isCurrent ? ' is-current' : '');
        option.textContent = roleLabels[item.role] || item.role;
        if (item.organization_name) option.title = item.organization_name;
        option.setAttribute('aria-label', `${roleLabels[item.role] || item.role}${item.organization_name ? `，${item.organization_name}` : ''}${isCurrent ? '，当前身份' : ''}`);
        if (isCurrent) option.setAttribute('aria-current', 'true');
        option.addEventListener('click', async () => {
          if (isCurrent) { switcher.classList.remove('is-open'); trigger.setAttribute('aria-expanded', 'false'); return; }
          option.disabled = true;
          try {
            const body = item.membership_id ? { membershipId: item.membership_id, previousToken: token } : { role: 'platform_admin', previousToken: token };
            const response = await fetch('/grading-api/api/v1/identity/select-role', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
            const result = await response.json().catch(() => ({}));
            if (!response.ok || !result.roleToken) throw new Error(result.error || '身份切换失败');
            sessionStorage.setItem('wswy_role_token', result.roleToken);
            location.assign(rolePage(item.role));
          } catch (error) {
            option.disabled = false;
            toast(error.message || '身份切换失败', true);
          }
        });
        menu.append(option);
      }
      const setOpen = open => { switcher.classList.toggle('is-open', open); trigger.setAttribute('aria-expanded', String(open)); };
      trigger.addEventListener('click', () => setOpen(!switcher.classList.contains('is-open')));
      switcher.addEventListener('pointerenter', event => { if (event.pointerType === 'mouse') trigger.setAttribute('aria-expanded', 'true'); });
      switcher.addEventListener('pointerleave', () => { setOpen(false); if (switcher.matches(':has(:focus-visible)')) trigger.setAttribute('aria-expanded', 'true'); });
      switcher.addEventListener('focusin', () => trigger.setAttribute('aria-expanded', 'true'));
      switcher.addEventListener('focusout', event => { if (!switcher.contains(event.relatedTarget)) { setOpen(false); if (switcher.matches(':hover')) trigger.setAttribute('aria-expanded', 'true'); } });
      switcher.addEventListener('keydown', event => { if (event.key === 'Escape') { setOpen(false); trigger.focus(); } });
      document.addEventListener('pointerdown', event => { if (!switcher.contains(event.target)) setOpen(false); });
      switcher.append(trigger, menu);
    }
    const logout = header.querySelector('#logout');
    if (logout) header.insertBefore(switcher, logout);
    else header.append(switcher);
  }
  const hintsState = { active: null, hideTimer: 0, initialized: false };
  function prepareInfoHints(root = document) {
    const hints = [...root.querySelectorAll('.info-hint,.ui-help')].filter(hint => !boundHints.has(hint));
    if (!hints.length) return;
    const tooltip = sharedTooltip || document.createElement('div');
    if (!sharedTooltip) {
      tooltip.id = 'workspace-info-tooltip';
      tooltip.className = 'info-tooltip ui-tooltip';
      tooltip.setAttribute('role', 'tooltip');
      tooltip.hidden = true;
      document.body.append(tooltip);
      sharedTooltip = tooltip;
    }
    const hide = () => {
      clearTimeout(hintsState.hideTimer);
      hintsState.active?.querySelector('summary')?.removeAttribute('aria-describedby');
      hintsState.active = null;
      tooltip.hidden = true;
    };
    const place = () => {
      const active = hintsState.active;
      if (!active || tooltip.hidden) return;
      const anchor = active.querySelector('summary').getBoundingClientRect();
      const margin = 12, gap = 10, width = tooltip.getBoundingClientRect().width;
      const height = tooltip.getBoundingClientRect().height;
      let left, top;
      if (anchor.right + gap + width <= innerWidth - margin) {
        left = anchor.right + gap;
        top = anchor.top;
      } else if (anchor.left - gap - width >= margin) {
        left = anchor.left - gap - width;
        top = anchor.top;
      } else {
        left = Math.max(margin, Math.min(anchor.left, innerWidth - margin - width));
        top = anchor.bottom + gap + height <= innerHeight - margin ? anchor.bottom + gap : anchor.top - gap - height;
      }
      tooltip.style.left = `${Math.max(margin, Math.min(left, innerWidth - margin - width))}px`;
      tooltip.style.top = `${Math.max(margin, Math.min(top, innerHeight - margin - height))}px`;
    };
    const show = hint => {
      clearTimeout(hintsState.hideTimer);
      const source = hint.querySelector('.info-bubble,.ui-help-content');
      if (!source) return;
      if (hintsState.active && hintsState.active !== hint) hintsState.active.querySelector('summary')?.removeAttribute('aria-describedby');
      hintsState.active = hint;
      tooltip.textContent = source.textContent.trim();
      tooltip.hidden = false;
      hint.querySelector('summary').setAttribute('aria-describedby', tooltip.id);
      place();
    };
    const scheduleHide = () => {
      clearTimeout(hintsState.hideTimer);
      hintsState.hideTimer = window.setTimeout(() => {
        const active = hintsState.active;
        if (active && !active.open && !active.matches(':hover') && !active.matches(':focus-within') && !tooltip.matches(':hover')) hide();
      }, 130);
    };
    for (const hint of hints) {
      boundHints.add(hint);
      const heading = hint.closest('.heading-with-help')?.querySelector('h1,h2,h3');
      if (heading) hint.querySelector('summary').setAttribute('aria-label', `查看${heading.textContent.trim()}说明`);
      hint.addEventListener('pointerenter', () => show(hint));
      hint.addEventListener('pointerleave', scheduleHide);
      hint.addEventListener('focusin', () => show(hint));
      hint.addEventListener('focusout', scheduleHide);
      hint.addEventListener('toggle', () => hint.open ? show(hint) : scheduleHide());
    }
    if (!hintsState.initialized) {
      hintsState.initialized = true;
      tooltip.addEventListener('pointerenter', () => clearTimeout(hintsState.hideTimer));
      tooltip.addEventListener('pointerleave', scheduleHide);
      document.addEventListener('pointerdown', event => {
        const active = hintsState.active;
        if (active && !active.contains(event.target) && !tooltip.contains(event.target)) { active.open = false; hide(); }
      });
      document.addEventListener('keydown', event => {
        const active = hintsState.active;
        if (event.key === 'Escape' && active) { active.open = false; hide(); }
      });
      window.addEventListener('resize', place);
      window.addEventListener('scroll', place, true);
    }
  }
  function sharedDialog({ title = '请确认', message = '', label = '', value = '', confirmLabel = '确定', required = false, danger = false } = {}) {
    return new Promise(resolve => {
      const node = document.createElement('dialog');
      node.className = 'ui-dialog';
      node.setAttribute('aria-label', title);
      const heading = document.createElement('h2');
      heading.textContent = title;
      const body = document.createElement('p');
      body.textContent = message;
      node.append(heading, body);
      let field;
      if (label) {
        const wrapper = document.createElement('label');
        wrapper.className = 'ui-label';
        wrapper.textContent = label;
        field = document.createElement('input');
        field.className = 'ui-field';
        field.value = value;
        field.required = required;
        wrapper.append(field);
        node.append(wrapper);
      }
      const actions = document.createElement('div');
      actions.className = 'ui-dialog-actions';
      const cancel = document.createElement('button');
      cancel.type = 'button'; cancel.className = 'ui-button'; cancel.textContent = '取消';
      const accept = document.createElement('button');
      accept.type = 'button'; accept.className = danger ? 'ui-button ui-button--danger' : 'ui-button ui-button--primary'; accept.textContent = confirmLabel;
      actions.append(cancel, accept); node.append(actions); document.body.append(node);
      let finished = false;
      const done = answer => {
        if (finished) return;
        finished = true;
        if (node.open) node.close();
        node.remove();
        resolve(answer);
      };
      cancel.addEventListener('click', () => done(null));
      accept.addEventListener('click', () => {
        if (field && !field.reportValidity()) return;
        done(field ? field.value : true);
      });
      node.addEventListener('cancel', event => { event.preventDefault(); done(null); });
      node.showModal();
      (field || accept).focus();
    });
  }
  function prepareTabs(root = document) {
    root.querySelectorAll('[data-ui-tabs]').forEach(list => {
      if (list.dataset.uiTabsReady) return;
      list.dataset.uiTabsReady = 'true';
      const tabs = [...list.querySelectorAll('[role="tab"]')];
      const activate = tab => {
        tabs.forEach(item => {
          const selected = item === tab;
          item.setAttribute('aria-selected', String(selected));
          item.tabIndex = selected ? 0 : -1;
          const panel = document.getElementById(item.getAttribute('aria-controls'));
          if (panel) panel.hidden = !selected;
        });
      };
      tabs.forEach((tab, index) => {
        tab.addEventListener('click', () => activate(tab));
        tab.addEventListener('keydown', event => {
          const direction = { ArrowRight: 1, ArrowLeft: -1, Home: -index, End: tabs.length - index - 1 }[event.key];
          if (direction === undefined) return;
          event.preventDefault();
          const next = tabs[(index + direction + tabs.length) % tabs.length];
          next.focus(); activate(next);
        });
      });
      activate(tabs.find(tab => tab.getAttribute('aria-selected') === 'true') || tabs[0]);
    });
  }
  window.WswyUI = Object.freeze({
    toast: (message, options = {}) => toast(String(message), Boolean(options.error)),
    busy: message => begin(String(message || '正在处理，请稍候…'), null),
    dialog: sharedDialog,
    confirm: options => sharedDialog(options).then(Boolean),
    prompt: options => sharedDialog({ ...options, label: options?.label || '请输入' }),
    attachHints: prepareInfoHints,
    attachTabs: prepareTabs,
    isPageLoading: () => !pageSkeleton.done && document.documentElement.classList.contains('ui-skeleton-loading'),
  });
  function initialize() { prepareCompactNavigation(); prepareInlineValidation(); prepareRoleSwitcher(); prepareInfoHints(); prepareTabs(); }
  if (document.readyState !== 'complete') document.addEventListener('DOMContentLoaded', initialize, { once: true });
  else initialize();
})();
