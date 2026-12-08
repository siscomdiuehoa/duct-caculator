/* SISCOM Duct: grow the iframe on narrow screens to the height the app reports. */
(function () {
  'use strict';
  window.addEventListener('message', function (event) {
    var data = event.data;
    if (!data || data.type !== 'siscom-duct:height' || typeof data.height !== 'number') return;
    var frames = document.querySelectorAll('iframe.siscom-duct-frame');
    for (var i = 0; i < frames.length; i++) {
      var frame = frames[i];
      if (frame.contentWindow !== event.source) continue;
      if (event.origin !== new URL(frame.src, window.location.href).origin) continue;
      if (data.height > 0) {
        frame.style.height = Math.min(Math.max(data.height, 400), 20000) + 'px';
      } else {
        frame.style.height = frame.getAttribute('data-height') || '';
      }
    }
  });
})();
