/* Early theme & motion boot script (externalized for strict CSP) */
(function () {
  var THEME_COLORS = {
    light: '#f6f8fb',
    paper: '#f7f3ea',
    dark: '#0b111c',
    amoled: '#000000'
  };
  try {
    var t = localStorage.getItem('resipro_theme_v3');
    if (t === 'light' || t === 'paper' || t === 'dark' || t === 'amoled') {
      document.documentElement.setAttribute('data-theme', t);
      var meta = document.getElementById('metaThemeColor');
      if (meta && THEME_COLORS[t]) {
        meta.setAttribute('content', THEME_COLORS[t]);
      }
    }
    var m = localStorage.getItem('resipro_motion_v1');
    var reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    var motion = (m === 'on' || m === 'off') ? m : (reduced ? 'off' : 'on');
    document.documentElement.setAttribute('data-motion', motion);
  } catch (e) {
    document.documentElement.setAttribute('data-motion', 'on');
  }
})();
