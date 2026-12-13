// Loaded at document start only in the matching main frame. No credentials leave WebKit.
(() => {
  'use strict';
  const site = {
    'https://yamogu-parent-170-168-15-222.sslip.io': 'parent',
    'https://yamogu-child-170-168-15-222.sslip.io': 'child'
  }[location.origin];
  const bridge = window.webkit?.messageHandlers?.mogumiSession;
  if (!site || !bridge || window.top !== window) return;
  document.addEventListener('DOMContentLoaded', () => {
    const app = document.getElementById('app');
    if (!app || document.documentElement.dataset.app !== site || typeof ui === 'undefined' || typeof gate === 'undefined') return;
    let entered = false, leaving = false, initial = true;
    const send = event => bridge.postMessage(event);
    const observe = () => {
      if (leaving) return;
      const state = gate.state();
      if (ui.data) {
        if (!entered && state.kind === 'allow' && state.durable && gate.allows(ui.data.sessionId)) {
          entered = true;
          initial = false;
          send('entered');
        }
        return;
      }
      const auth = app.querySelector('main.auth');
      if (!auth) return;
      if (entered && state.durable && (state.kind === 'blocked' || state.kind === 'locked')) {
        // Wait for the existing logout request. Offline exit remains locked by SessionGate.
        leaving = true;
        const finish = () => {
          const latest = gate.state();
          if (!ui.data && latest.durable && ['blocked','locked'].includes(latest.kind)) {
            observer.disconnect();
            send('left');
          } else {
            leaving = false;
            observe();
          }
        };
        const timeout = new Promise(resolve => setTimeout(resolve, 3500));
        Promise.race([Promise.resolve(typeof exitReconciling === 'undefined' ? null : exitReconciling), timeout]).then(finish, finish);
        return;
      }
      // A network error during session restoration is not a sign-out.
      if (state.kind === 'allow' && !ui.connected) {
        auth.querySelector('#mogumi-choose-role')?.remove();
        return;
      }
      if (initial && site === 'parent' && auth.querySelector('#auth-form')) {
        initial = false;
        const login = auth.querySelector('[data-action="auth-login"][aria-pressed="false"]');
        if (login) { login.click(); if (!auth.isConnected) return; }
      }
      if (auth.querySelector('#mogumi-choose-role') || ui.waiting || state.kind === 'pairing') return;
      const back = document.createElement('button');
      back.id = 'mogumi-choose-role';
      back.type = 'button';
      back.className = 'soft';
      back.textContent = 'Выбрать другую роль';
      Object.assign(back.style, {
        display: 'block', margin: '0 auto 8px', minHeight: '44px', padding: '7px 16px',
        background: 'transparent', fontSize: '15px', boxShadow: 'none', color: '#215d42'
      });
      back.addEventListener('click', event => {
        if (!event.isTrusted || ui.busy || ui.data || ui.waiting || !auth.isConnected || leaving) return;
        if (!ui.connected && gate.state().kind === 'allow') return;
        leaving = true;
        observer.disconnect();
        send('choose');
      });
      const heading = auth.querySelector('.season-welcome, .auth-logo');
      if (heading) heading.after(back);
      else auth.prepend(back);
    };
    const observer = new MutationObserver(observe);
    observer.observe(app, {subtree: true, childList: true, attributes: true, attributeFilter: ['hidden']});
    observe();
  }, {once: true});
})();
