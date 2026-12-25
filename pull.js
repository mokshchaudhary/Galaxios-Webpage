// Pulling the page down gets news from the watch. Safari's own gesture would load the whole page
// again and drop the Bluetooth connection, so it's held back.
(function (root) {
  'use strict';

  const FAR = 70;

  root.PullToRefresh = function (badge, { ready, refresh }) {
    let from = null, far = 0, busy = false;
    const place = by => { badge.style.transform = `translateY(${by}px) rotate(${busy ? 0 : by * 3}deg)`; };
    const away = () => { badge.classList.add('back'); place(0); setTimeout(() => { if (!far && !busy) badge.classList.remove('on'); }, 250); };

    document.addEventListener('touchstart', event => {
      const [touch] = event.touches;
      from = event.touches.length === 1 && scrollY <= 0 && ready() ? { x: touch.clientX, y: touch.clientY, sure: false } : null;
      far = 0;
    }, { passive: true });
    document.addEventListener('touchmove', event => {
      if (!from) return;
      const x = event.touches[0].clientX - from.x, y = event.touches[0].clientY - from.y;
      // The first movement decides: up or sideways is ordinary scrolling
      if (!from.sure && (y <= 0 || Math.abs(x) > y)) { from = null; return; }
      from.sure = true;
      if (event.cancelable) event.preventDefault();
      if (busy) return;
      far = Math.min(110, Math.max(0, y) * .55);
      badge.classList.add('on');
      badge.classList.remove('back');
      place(far);
    }, { passive: false });
    const end = async event => {
      if (!from || busy) { from = null; return; }
      const enough = far >= FAR && event.type === 'touchend';
      from = null;
      far = 0;
      if (!enough) return away();
      busy = true;
      badge.classList.add('back', 'busy');
      place(FAR);
      try { await Promise.all([refresh(), new Promise(done => setTimeout(done, 500))]); } finally {
        busy = false;
        badge.classList.remove('busy');
        away();
      }
    };
    document.addEventListener('touchend', end);
    document.addEventListener('touchcancel', end);
  };
})(self);
