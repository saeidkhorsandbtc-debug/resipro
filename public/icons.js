/* =====================================================================
   رزیدنت‌پرو ۵۴ — مجموعه آیکون‌های اختصاصی مدرن و پزشکی (Minimal Line-Art Duotone)
   طراحی خطی دقیق ۲۴×۲۴ هماهنگ با رنگ‌های تم اصلی و انیمیشن‌های ظریف SVG
   ===================================================================== */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
  if (typeof window !== 'undefined') {
    window.MedIcons = api;
    window.medIcon = api.medIcon;
    window.subjectIcon = api.subjectIcon;
    window.hydrateMedicalIcons = api.hydrateMedicalIcons;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const ICON_PATHS = {
    // ─── برند و ناوبری اصلی ───
    'brand-ecg': `
      <path class="ico-fill" d="M12 20.4C12 20.4 4.2 15.6 4.2 9.6A4.3 4.3 0 0 1 12 7.1a4.3 4.3 0 0 1 7.8 2.5c0 6-7.8 10.8-7.8 10.8Z" />
      <path class="ico-stroke" d="M19.5 11.4c.2-.6.3-1.2.3-1.8a4.3 4.3 0 0 0-7.8-2.5 4.3 4.3 0 0 0-7.8 2.5c0 1.4.4 2.7 1 3.9 1.8 3.2 6.8 6.9 6.8 6.9s3.4-2.4 5.5-5.1" />
      <path class="ico-stroke ico-ecg-line" d="M3.2 12.2h4.1l1.7-3.4 2.3 6.2 1.9-4.1 1.3 1.3h6.3" />
    `,
    home: `
      <rect class="ico-fill ico-grid-a" x="3.5" y="3.5" width="7.2" height="7.2" rx="2.2" />
      <rect class="ico-stroke ico-grid-a" x="3.5" y="3.5" width="7.2" height="7.2" rx="2.2" />
      <rect class="ico-stroke ico-grid-b" x="13.3" y="3.5" width="7.2" height="5.2" rx="2" />
      <rect class="ico-fill ico-grid-c" x="13.3" y="11.3" width="7.2" height="9.2" rx="2.2" />
      <rect class="ico-stroke ico-grid-c" x="13.3" y="11.3" width="7.2" height="9.2" rx="2.2" />
      <rect class="ico-stroke ico-grid-d" x="3.5" y="13.3" width="7.2" height="7.2" rx="2.2" />
      <path class="ico-stroke" d="M5.6 16.9h3M7.1 15.4v3" />
    `,
    lessons: `
      <path class="ico-fill ico-book-leaf" d="M12 6.2c-2-1.4-4.8-2-8-2v12.8c3.2 0 6 .6 8 2V6.2Z" />
      <path class="ico-stroke" d="M12 6.2c-2-1.4-4.8-2-8-2v12.8c3.2 0 6 .6 8 2" />
      <path class="ico-stroke ico-book-leaf" d="M12 6.2c2-1.4 4.8-2 8-2v12.8c-3.2 0-6 .6-8 2V6.2Z" />
      <path class="ico-stroke" d="M15 9.5h2.4M16.2 8.3v2.4M6.3 9.2h3.1M6.3 12.4h2.5" />
    `,
    quiz: `
      <rect class="ico-fill" x="4.5" y="4.5" width="15" height="16.5" rx="3" />
      <path class="ico-stroke" d="M9 4.5H6.8A2.3 2.3 0 0 0 4.5 6.8v11.9A2.3 2.3 0 0 0 6.8 21h10.4a2.3 2.3 0 0 0 2.3-2.3V6.8a2.3 2.3 0 0 0-2.3-2.3H15" />
      <rect class="ico-stroke" x="9" y="2.8" width="6" height="3.2" rx="1.4" />
      <path class="ico-stroke ico-check-path" d="M8.5 12.2l2.1 2.2 4.8-4.8" />
      <path class="ico-stroke" d="M8.5 17.2h7" />
    `,
    analytics: `
      <path class="ico-stroke" d="M3.5 19.5h17" />
      <rect class="ico-fill ico-bar-1" x="5" y="13" width="3.2" height="6.5" rx="1.2" />
      <rect class="ico-stroke ico-bar-1" x="5" y="13" width="3.2" height="6.5" rx="1.2" />
      <rect class="ico-fill ico-bar-2" x="10.4" y="9.2" width="3.2" height="10.3" rx="1.2" />
      <rect class="ico-stroke ico-bar-2" x="10.4" y="9.2" width="3.2" height="10.3" rx="1.2" />
      <rect class="ico-fill ico-bar-3" x="15.8" y="5.5" width="3.2" height="14" rx="1.2" />
      <rect class="ico-stroke ico-bar-3" x="15.8" y="5.5" width="3.2" height="14" rx="1.2" />
      <path class="ico-stroke ico-ecg-line" d="M5.5 9.2l4.4-3.6 3.5 2 4.8-3.8" />
    `,
    profile: `
      <circle class="ico-fill" cx="12" cy="8.2" r="3.7" />
      <circle class="ico-stroke" cx="12" cy="8.2" r="3.7" />
      <path class="ico-stroke" d="M5 19.5c.8-3.2 3.5-5 7-5s6.2 1.8 7 5" />
      <path class="ico-stroke ico-pulse-node" d="M9.6 15.2v2.1a2.4 2.4 0 0 0 4.8 0v-2.1" />
      <circle class="ico-solid" cx="14.4" cy="18.3" r="1.05" />
    `,

    // ─── ابزارهای هوشمند مطالعه و آزمون ───
    capsules: `
      <g class="ico-pill-body">
        <path class="ico-fill" d="M13.7 5.2a4.1 4.1 0 0 1 5.8 5.8l-3.6 3.6-5.8-5.8 3.6-3.6Z" />
        <rect class="ico-stroke" x="4.6" y="8.2" width="14.8" height="7.6" rx="3.8" transform="rotate(-45 12 12)" />
        <path class="ico-stroke" d="M9.3 9.3l5.4 5.4" />
      </g>
      <circle class="ico-solid ico-pill-spark" cx="6" cy="5.8" r="1.15" />
      <path class="ico-stroke ico-pill-spark" d="M18.6 16.4v2.6M17.3 17.7h2.6" />
    `,
    mindmaps: `
      <circle class="ico-fill" cx="12" cy="12" r="3.1" />
      <circle class="ico-stroke" cx="12" cy="12" r="3.1" />
      <path class="ico-stroke" d="M12 8.9V6.1M14.7 10.4l2.5-1.5M14.7 13.6l2.5 1.5M9.3 10.4L6.8 8.9M9.3 13.6l-2.5 1.5M12 15.1v2.8" />
      <circle class="ico-stroke ico-node-1" cx="12" cy="4.4" r="1.7" />
      <circle class="ico-stroke ico-node-2" cx="18.8" cy="8" r="1.7" />
      <circle class="ico-stroke ico-node-3" cx="18.8" cy="16" r="1.7" />
      <circle class="ico-stroke ico-node-1" cx="12" cy="19.6" r="1.7" />
      <circle class="ico-stroke ico-node-2" cx="5.2" cy="16" r="1.7" />
      <circle class="ico-stroke ico-node-3" cx="5.2" cy="8" r="1.7" />
    `,
    builder: `
      <path class="ico-stroke" d="M4 6.5h16M4 12h16M4 17.5h16" />
      <g class="ico-slider-top">
        <circle class="ico-fill" cx="9.2" cy="6.5" r="2.3" />
        <circle class="ico-stroke" cx="9.2" cy="6.5" r="2.3" />
      </g>
      <g class="ico-slider-mid">
        <circle class="ico-fill" cx="15.2" cy="12" r="2.3" />
        <circle class="ico-stroke" cx="15.2" cy="12" r="2.3" />
      </g>
      <g class="ico-slider-bot">
        <circle class="ico-fill" cx="8.2" cy="17.5" r="2.3" />
        <circle class="ico-stroke" cx="8.2" cy="17.5" r="2.3" />
      </g>
    `,
    stages: `
      <rect class="ico-fill" x="3.5" y="5.5" width="17" height="4.2" rx="2" />
      <rect class="ico-stroke" x="3.5" y="5.5" width="17" height="15" rx="2.8" />
      <path class="ico-stroke" d="M8 3.2v4M16 3.2v4M3.5 10h17" />
      <path class="ico-stroke ico-check-path" d="M8.8 15.2l2.1 2.1 4.4-4.4" />
    `,
    'review-boxes': `
      <path class="ico-fill ico-card-lift" d="M6.8 4.4h10.4a1.6 1.6 0 0 1 1.6 1.6v4.6H5.2V6a1.6 1.6 0 0 1 1.6-1.6Z" />
      <path class="ico-stroke ico-card-lift" d="M6.8 4.4h10.4a1.6 1.6 0 0 1 1.6 1.6v4.6H5.2V6a1.6 1.6 0 0 1 1.6-1.6Z" />
      <path class="ico-stroke ico-card-lift" d="M9.5 7.5h5" />
      <rect class="ico-fill" x="3.5" y="10.6" width="17" height="9.4" rx="2.5" />
      <rect class="ico-stroke" x="3.5" y="10.6" width="17" height="9.4" rx="2.5" />
      <path class="ico-stroke" d="M9.4 14.4h5.2" />
    `,
    assistant: `
      <circle class="ico-fill" cx="12" cy="12" r="8.2" />
      <circle class="ico-stroke" cx="12" cy="12" r="8.2" />
      <circle class="ico-stroke" cx="12" cy="12" r="4.4" stroke-dasharray="2.5 2.5" />
      <path class="ico-stroke" d="M12 3.8v16.4M3.8 12h16.4" stroke-opacity="0.45" />
      <g class="ico-radar-sweep">
        <path class="ico-stroke" d="M12 12l5.2-4.8" />
        <circle class="ico-solid" cx="17.2" cy="7.2" r="1.35" />
      </g>
      <circle class="ico-solid ico-pulse-node" cx="12" cy="12" r="1.6" />
    `,
    'daily-report': `
      <rect class="ico-stroke" x="3.5" y="4" width="17" height="16" rx="3" />
      <rect class="ico-fill ico-bar-1" x="6.5" y="12.6" width="2.4" height="4.4" rx="1" />
      <rect class="ico-stroke ico-bar-1" x="6.5" y="12.6" width="2.4" height="4.4" rx="1" />
      <rect class="ico-fill ico-bar-2" x="10.8" y="9.8" width="2.4" height="7.2" rx="1" />
      <rect class="ico-stroke ico-bar-2" x="10.8" y="9.8" width="2.4" height="7.2" rx="1" />
      <rect class="ico-fill ico-bar-3" x="15.1" y="7.4" width="2.4" height="9.6" rx="1" />
      <rect class="ico-stroke ico-bar-3" x="15.1" y="7.4" width="2.4" height="9.6" rx="1" />
    `,
    bookmarks: `
      <g class="ico-ribbon">
        <path class="ico-fill" d="M6.5 4.8A2.2 2.2 0 0 1 8.7 2.6h6.6a2.2 2.2 0 0 1 2.2 2.2v15.9l-5.5-3.6-5.5 3.6V4.8Z" />
        <path class="ico-stroke" d="M6.5 4.8A2.2 2.2 0 0 1 8.7 2.6h6.6a2.2 2.2 0 0 1 2.2 2.2v15.9l-5.5-3.6-5.5 3.6V4.8Z" />
        <path class="ico-stroke" d="M9.6 8.2h4.8M9.6 11.4h3.2" />
      </g>
    `,
    'exam-sim': `
      <circle class="ico-fill" cx="12" cy="13.2" r="7.4" />
      <circle class="ico-stroke" cx="12" cy="13.2" r="7.4" />
      <path class="ico-stroke" d="M9.5 3.2h5M12 3.2v2.6M17.8 7.5l1.5-1.5" />
      <g class="ico-hand">
        <path class="ico-stroke" d="M12 13.2V8.8M12 13.2l3 1.8" />
      </g>
      <circle class="ico-solid" cx="12" cy="13.2" r="1.2" />
    `,
    cycle54: `
      <g class="ico-spark-star">
        <path class="ico-fill" d="M12 3.2l2.1 5.6 5.7 2.2-5.7 2.2L12 18.8l-2.1-5.6-5.7-2.2 5.7-2.2L12 3.2Z" />
        <path class="ico-stroke" d="M12 3.2l2.1 5.6 5.7 2.2-5.7 2.2L12 18.8l-2.1-5.6-5.7-2.2 5.7-2.2L12 3.2Z" />
      </g>
      <circle class="ico-solid ico-pill-spark" cx="18.6" cy="5.4" r="1.15" />
      <circle class="ico-solid ico-pill-spark" cx="5.4" cy="17.8" r="1" />
    `,
    mnemonic: `
      <rect class="ico-fill" x="3.4" y="4.2" width="17.2" height="15.6" rx="3.4" />
      <rect class="ico-stroke" x="3.4" y="4.2" width="17.2" height="15.6" rx="3.4" />
      <path class="ico-stroke" d="M6.6 15.2l2.4-6.4 2.4 6.4M7.4 13.1h3.2" />
      <path class="ico-stroke ico-spark-star" d="M15.8 8.2v4.6M13.5 10.5h4.6" />
      <path class="ico-stroke" d="M13.6 15.4h4.4" />
    `,
    ddx: `
      <rect class="ico-fill" x="3.5" y="4.2" width="17" height="15.6" rx="2.8" />
      <rect class="ico-stroke" x="3.5" y="4.2" width="17" height="15.6" rx="2.8" />
      <path class="ico-stroke" d="M3.5 9.2h17M12 9.2v10.6" />
      <path class="ico-stroke ico-book-leaf" d="M6.4 13h2.8M6.4 16h2.2M14.8 13h2.8M14.8 16h2.2" />
    `,
    fsrs: `
      <g class="ico-orbit-ring">
        <path class="ico-stroke" d="M18.6 9.4A7.3 7.3 0 0 0 6.2 7.2L4.6 8.8" />
        <path class="ico-stroke" d="M4.6 5.6v3.2h3.2" />
        <path class="ico-stroke" d="M5.4 14.6a7.3 7.3 0 0 0 12.4 2.2l1.6-1.6" />
        <path class="ico-stroke" d="M19.4 18.4v-3.2h-3.2" />
      </g>
      <circle class="ico-fill" cx="12" cy="12" r="2.7" />
      <circle class="ico-stroke ico-pulse-node" cx="12" cy="12" r="2.7" />
    `,
    bolt: `
      <path class="ico-fill ico-spark-star" d="M13.2 3.2 6.2 13h5.1l-.5 7.8 7-9.8h-5.1l.5-7.8Z" />
      <path class="ico-stroke ico-spark-star" d="M13.2 3.2 6.2 13h5.1l-.5 7.8 7-9.8h-5.1l.5-7.8Z" />
    `,
    shuffle: `
      <path class="ico-stroke ico-slider-top" d="M4 7.5h3.5l8 9H20M17.5 14l2.5 2.5-2.5 2.5" />
      <path class="ico-stroke ico-slider-mid" d="M4 16.5h3.5l2.4-2.7M13.6 9.7l1.9-2.2H20M17.5 5l2.5 2.5-2.5 2.5" />
    `,
    streak: `
      <path class="ico-fill ico-flame" d="M12.4 3.2c.6 3.2-2.6 4.7-2.6 7.4a2.2 2.2 0 0 0 4.3.7c1.6 1.2 2.7 3.2 2.7 5.2a5.8 5.8 0 0 1-11.6 0c0-3.7 2.8-6.4 4.2-8.7.9-1.5 1.8-3 3-4.6Z" />
      <path class="ico-stroke ico-flame" d="M12.4 3.2c.6 3.2-2.6 4.7-2.6 7.4a2.2 2.2 0 0 0 4.3.7c1.6 1.2 2.7 3.2 2.7 5.2a5.8 5.8 0 0 1-11.6 0c0-3.7 2.8-6.4 4.2-8.7.9-1.5 1.8-3 3-4.6Z" />
    `,
    admin: `
      <path class="ico-fill" d="M12 3.2 5 6.2v5.4c0 4.6 3 8.1 7 9.4 4-1.3 7-4.8 7-9.4V6.2l-7-3Z" />
      <path class="ico-stroke" d="M12 3.2 5 6.2v5.4c0 4.6 3 8.1 7 9.4 4-1.3 7-4.8 7-9.4V6.2l-7-3Z" />
      <path class="ico-stroke ico-check-path" d="M9.2 12.1l2 2 3.8-4" />
    `,
    search: `
      <circle class="ico-fill" cx="10.8" cy="10.8" r="6.2" />
      <circle class="ico-stroke" cx="10.8" cy="10.8" r="6.2" />
      <path class="ico-stroke" d="M15.4 15.4 20 20" />
      <path class="ico-stroke" d="M8.6 10.8h4.4M10.8 8.6v4.4" />
    `,
    play: `
      <circle class="ico-fill" cx="12" cy="12" r="8.5" />
      <circle class="ico-stroke" cx="12" cy="12" r="8.5" />
      <path class="ico-stroke ico-nudge" d="M10.2 8.7 15.6 12l-5.4 3.3V8.7Z" />
    `,
    crown: `
      <path class="ico-fill ico-spark-star" d="M4.2 17.5 3 8.2l4.8 3.6L12 5.5l4.2 6.3L21 8.2l-1.2 9.3H4.2Z" />
      <path class="ico-stroke ico-spark-star" d="M4.2 17.5 3 8.2l4.8 3.6L12 5.5l4.2 6.3L21 8.2l-1.2 9.3H4.2Z" />
      <path class="ico-stroke" d="M5 20.2h14" />
    `,
    'theme-light': `
      <circle class="ico-fill" cx="12" cy="12" r="4.2" />
      <circle class="ico-stroke" cx="12" cy="12" r="4.2" />
      <g class="ico-orbit-ring">
        <path class="ico-stroke" d="M12 3.2v2.1M12 18.7v2.1M3.2 12h2.1M18.7 12h2.1M5.8 5.8l1.5 1.5M16.7 16.7l1.5 1.5M18.2 5.8l-1.5 1.5M7.3 16.7l-1.5 1.5" />
      </g>
    `,
    'theme-paper': `
      <path class="ico-fill ico-book-leaf" d="M12 6c-2.2-1.4-4.8-1.9-7.8-1.9v12.8c3 0 5.6.5 7.8 1.9V6Z" />
      <path class="ico-stroke" d="M12 6c-2.2-1.4-4.8-1.9-7.8-1.9v12.8c3 0 5.6.5 7.8 1.9M12 6c2.2-1.4 4.8-1.9 7.8-1.9v12.8c-3 0-5.6.5-7.8 1.9V6Z" />
      <path class="ico-stroke" d="M6.8 9.2h2.8M14.4 9.2h2.8M14.4 12.4h2.2" />
    `,
    'theme-dark': `
      <path class="ico-fill ico-spark-star" d="M19.2 14.3A7.4 7.4 0 0 1 9.7 4.8a7.4 7.4 0 1 0 9.5 9.5Z" />
      <path class="ico-stroke ico-spark-star" d="M19.2 14.3A7.4 7.4 0 0 1 9.7 4.8a7.4 7.4 0 1 0 9.5 9.5Z" />
      <circle class="ico-solid ico-pill-spark" cx="17.2" cy="6.6" r="1.1" />
    `,
    focus: `
      <g class="ico-focus-frame">
        <path class="ico-stroke" d="M4.2 8.6V6.2A2 2 0 0 1 6.2 4.2h2.4M15.4 4.2h2.4a2 2 0 0 1 2 2v2.4M19.8 15.4v2.4a2 2 0 0 1-2 2h-2.4M8.6 19.8H6.2a2 2 0 0 1-2-2v-2.4" />
      </g>
      <circle class="ico-fill" cx="12" cy="12" r="2.7" />
      <circle class="ico-stroke ico-pulse-node" cx="12" cy="12" r="2.7" />
    `,
    'focus-exit': `
      <g class="ico-focus-frame">
        <path class="ico-stroke" d="M8.8 4.2v2.6a2 2 0 0 1-2 2H4.2M15.2 4.2v2.6a2 2 0 0 0 2 2h2.6M19.8 15.2h-2.6a2 2 0 0 0-2 2v2.6M4.2 15.2h2.6a2 2 0 0 1 2 2v2.6" />
      </g>
      <circle class="ico-solid" cx="12" cy="12" r="1.4" />
    `,
    download: `
      <path class="ico-stroke ico-card-lift" d="M12 4.2v10.2M8.4 11.2 12 14.8l3.6-3.6" />
      <path class="ico-fill" d="M4.5 16.2h15v2.4a1.6 1.6 0 0 1-1.6 1.6H6.1a1.6 1.6 0 0 1-1.6-1.6v-2.4Z" />
      <path class="ico-stroke" d="M4.5 15.6v2.6a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2v-2.6" />
    `,
    'review-wrong': `
      <circle class="ico-fill" cx="12" cy="12" r="8.2" />
      <circle class="ico-stroke" cx="12" cy="12" r="8.2" />
      <path class="ico-stroke ico-spark-star" d="M9.2 9.2l5.6 5.6M14.8 9.2l-5.6 5.6" />
    `,
    'review-blank': `
      <circle class="ico-fill" cx="12" cy="12" r="8.2" />
      <circle class="ico-stroke ico-orbit-ring" cx="12" cy="12" r="8.2" stroke-dasharray="4 3" />
      <circle class="ico-stroke" cx="12" cy="12" r="2.6" />
    `,
    'review-hard': `
      <path class="ico-fill ico-flame" d="M12 3.8 4.2 18.6a1.4 1.4 0 0 0 1.2 2h13.2a1.4 1.4 0 0 0 1.2-2L12 3.8Z" />
      <path class="ico-stroke" d="M12 3.8 4.2 18.6a1.4 1.4 0 0 0 1.2 2h13.2a1.4 1.4 0 0 0 1.2-2L12 3.8Z" />
      <path class="ico-stroke" d="M12 9.8v4.2" />
      <circle class="ico-solid" cx="12" cy="16.8" r="1" />
    `,
    specialties: `
      <rect class="ico-fill" x="4" y="4" width="16" height="16" rx="4.2" />
      <rect class="ico-stroke" x="4" y="4" width="16" height="16" rx="4.2" />
      <path class="ico-stroke ico-pulse-node" d="M12 7.8v8.4M7.8 12h8.4" />
    `,

    // ─── ۱۷ درس تخصصی آزمون دستیاری پزشکی (Minimal Medical Line-Art) ───
    'sub-internal': `
      <path class="ico-stroke" d="M6.4 4.2H5.2v4.6a4.4 4.4 0 0 0 8.8 0V4.2h-1.2" />
      <path class="ico-stroke" d="M9.6 13.2v2.4a4.2 4.2 0 0 0 8.4 0v-2.4" />
      <circle class="ico-fill" cx="18" cy="10.8" r="2.5" />
      <circle class="ico-stroke ico-pulse-node" cx="18" cy="10.8" r="2.5" />
    `,
    'sub-pediatrics': `
      <circle class="ico-fill" cx="12" cy="11.5" r="6.4" />
      <circle class="ico-stroke" cx="12" cy="11.5" r="6.4" />
      <path class="ico-stroke" d="M12 5.1c0 1.7 1.3 2.5 2.4 2.1M9.8 10.9h.01M14.2 10.9h.01" />
      <path class="ico-stroke ico-book-leaf" d="M9.6 14.1a3.2 3.2 0 0 0 4.8 0" />
      <path class="ico-stroke" d="M4.6 11.5h1M18.4 11.5h1" />
    `,
    'sub-surgery': `
      <path class="ico-fill" d="M18.2 4.6a2.1 2.1 0 0 1 1.2 3.5l-7.2 7.2-3.4-3.4 7.2-7.2a2.1 2.1 0 0 1 2.2-.1Z" />
      <path class="ico-stroke" d="M18.2 4.6a2.1 2.1 0 0 1 1.2 3.5l-7.2 7.2-3.4-3.4 7.2-7.2a2.1 2.1 0 0 1 2.2-.1Z" />
      <path class="ico-stroke ico-nudge" d="M8.8 11.9 4.5 19.2l4.8-1.8 2.9-2.1" />
      <path class="ico-stroke" d="M13.2 19.2h6.4" stroke-dasharray="2.4 2.2" />
    `,
    'sub-obgyn': `
      <path class="ico-fill" d="M12 19.8s-7-4.4-7-9.6A4.1 4.1 0 0 1 12 7.6a4.1 4.1 0 0 1 7 2.6c0 5.2-7 9.6-7 9.6Z" />
      <path class="ico-stroke" d="M12 19.8s-7-4.4-7-9.6A4.1 4.1 0 0 1 12 7.6a4.1 4.1 0 0 1 7 2.6c0 5.2-7 9.6-7 9.6Z" />
      <circle class="ico-stroke ico-pulse-node" cx="12" cy="11.6" r="2.2" />
      <path class="ico-stroke" d="M12 13.8v2.6" />
    `,
    'sub-infectious': `
      <circle class="ico-fill" cx="12" cy="12" r="4.8" />
      <circle class="ico-stroke" cx="12" cy="12" r="4.8" />
      <g class="ico-orbit-ring">
        <path class="ico-stroke" d="M12 4v3.2M12 16.8V20M4 12h3.2M16.8 12H20M6.3 6.3l2.3 2.3M15.4 15.4l2.3 2.3M17.7 6.3l-2.3 2.3M8.6 15.4l-2.3 2.3" />
      </g>
      <circle class="ico-solid" cx="10.8" cy="11.2" r="0.9" />
      <circle class="ico-solid" cx="13.6" cy="13.2" r="0.9" />
    `,
    'sub-pathology': `
      <path class="ico-fill" d="M10.4 4.2h3.4v6.8h-3.4z" transform="rotate(-18 12 7.6)" />
      <path class="ico-stroke" d="M9.6 4.4l3.2-1 2.2 6.8-3.2 1-2.2-6.8Z" />
      <path class="ico-stroke" d="M13.5 8.2a5.5 5.5 0 0 1 1.6 10.6M6 19.4h12.2M7.6 14.6h6.4" />
    `,
    'sub-neurology': `
      <path class="ico-fill" d="M12 5.4a3.6 3.6 0 0 0-6.2 1.8A3.2 3.2 0 0 0 5.5 13a3.4 3.4 0 0 0 2.1 5.3A3.1 3.1 0 0 0 12 17.6V5.4Z" />
      <path class="ico-stroke" d="M12 5.4a3.6 3.6 0 0 0-6.2 1.8A3.2 3.2 0 0 0 5.5 13a3.4 3.4 0 0 0 2.1 5.3A3.1 3.1 0 0 0 12 17.6V5.4Z" />
      <path class="ico-stroke" d="M12 5.4a3.6 3.6 0 0 1 6.2 1.8 3.2 3.2 0 0 1 .3 5.8 3.4 3.4 0 0 1-2.1 5.3 3.1 3.1 0 0 1-4.4-.7" />
      <path class="ico-stroke ico-pulse-node" d="M8.6 9.6c.8.3 1.4.9 1.4 1.8M15.4 9.6c-.8.3-1.4.9-1.4 1.8M9 14.2c1 0 1.6.5 1.8 1.2" />
    `,
    'sub-orthopedics': `
      <path class="ico-fill" d="M16.6 5.4a2.2 2.2 0 0 1 2 3.8l-7.2 7.2a2.2 2.2 0 1 1-3.1 3.1 2.2 2.2 0 1 1-3.1-3.1l7.2-7.2a2.2 2.2 0 0 1 4.2-3.8Z" />
      <path class="ico-stroke" d="M15.4 7.8a2.2 2.2 0 1 1 3.1-1.9 2.2 2.2 0 1 1-1.9 3.1L9 16.6a2.2 2.2 0 1 1-3.1 1.9 2.2 2.2 0 1 1 1.9-3.1l7.6-7.6Z" />
    `,
    'sub-psychiatry': `
      <path class="ico-fill" d="M7.6 19.6v-2.4A6.5 6.5 0 0 1 12.2 5a6.5 6.5 0 0 1 6.4 6.2l1.2 2.4-1.3.7v2a2.2 2.2 0 0 1-2.2 2.2h-2.1v1.1" />
      <path class="ico-stroke" d="M7.6 19.6v-2.4A6.5 6.5 0 0 1 12.2 5a6.5 6.5 0 0 1 6.4 6.2l1.2 2.4-1.3.7v2a2.2 2.2 0 0 1-2.2 2.2h-2.1v1.1" />
      <path class="ico-stroke ico-ecg-line" d="M8.8 11.4c1.2-1.8 2.4 1.8 3.6 0s2.4 1.8 3.2 0" />
    `,
    'sub-radiology': `
      <rect class="ico-fill" x="4.2" y="4" width="15.6" height="16" rx="2.6" />
      <rect class="ico-stroke" x="4.2" y="4" width="15.6" height="16" rx="2.6" />
      <path class="ico-stroke" d="M12 7v10" />
      <path class="ico-stroke ico-book-leaf" d="M8 8.8c1.3.6 2.6.9 4 .9s2.7-.3 4-.9M7.6 12c1.4.6 2.9.9 4.4.9s3-.3 4.4-.9M8.5 15.2c1.1.5 2.3.7 3.5.7s2.4-.2 3.5-.7" />
    `,
    'sub-urology': `
      <path class="ico-fill" d="M8.2 5.4C5.4 5.4 4 8.1 4 11c0 3 1.4 5.6 4.2 5.6 1.5 0 2.4-1 2.4-2.2 0-1-.8-1.7-.8-3.4s.8-2.4.8-3.4c0-1.2-.9-2.2-2.4-2.2Z" />
      <path class="ico-stroke" d="M8.2 5.4C5.4 5.4 4 8.1 4 11c0 3 1.4 5.6 4.2 5.6 1.5 0 2.4-1 2.4-2.2 0-1-.8-1.7-.8-3.4s.8-2.4.8-3.4c0-1.2-.9-2.2-2.4-2.2Z" />
      <path class="ico-fill" d="M15.8 5.4c2.8 0 4.2 2.7 4.2 5.6 0 3-1.4 5.6-4.2 5.6-1.5 0-2.4-1-2.4-2.2 0-1 .8-1.7.8-3.4s-.8-2.4-.8-3.4c0-1.2.9-2.2 2.4-2.2Z" />
      <path class="ico-stroke" d="M15.8 5.4c2.8 0 4.2 2.7 4.2 5.6 0 3-1.4 5.6-4.2 5.6-1.5 0-2.4-1-2.4-2.2 0-1 .8-1.7.8-3.4s-.8-2.4-.8-3.4c0-1.2.9-2.2 2.4-2.2Z" />
      <path class="ico-stroke" d="M9.8 13.8v5.6M14.2 13.8v5.6" />
    `,
    'sub-ophthalmology': `
      <path class="ico-fill" d="M3.2 12s3.5-5.6 8.8-5.6S20.8 12 20.8 12s-3.5 5.6-8.8 5.6S3.2 12 3.2 12Z" />
      <path class="ico-stroke" d="M3.2 12s3.5-5.6 8.8-5.6S20.8 12 20.8 12s-3.5 5.6-8.8 5.6S3.2 12 3.2 12Z" />
      <circle class="ico-stroke ico-pulse-node" cx="12" cy="12" r="3" />
      <circle class="ico-solid" cx="12" cy="12" r="1.15" />
    `,
    'sub-ent': `
      <path class="ico-fill" d="M7.2 9.4a5.2 5.2 0 1 1 9.8 2.4c-.7 1.3-1.8 2-2.2 3.4-.4 1.5-1.4 3.4-3.3 3.4a2.8 2.8 0 0 1-2.8-2.8" />
      <path class="ico-stroke" d="M7.2 9.4a5.2 5.2 0 1 1 9.8 2.4c-.7 1.3-1.8 2-2.2 3.4-.4 1.5-1.4 3.4-3.3 3.4a2.8 2.8 0 0 1-2.8-2.8" />
      <path class="ico-stroke ico-pulse-node" d="M10.2 10.2a2.2 2.2 0 1 1 3.6 1.8c-.7.5-1.1 1.1-1.2 2" />
    `,
    'sub-dermatology': `
      <path class="ico-fill" d="M4 13.2c2.5-1.3 5.5 1.3 8 0s5.5 1.3 8 0v4.4a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-4.4Z" />
      <path class="ico-stroke" d="M4 13.2c2.5-1.3 5.5 1.3 8 0s5.5 1.3 8 0M4 17c2.5-1.1 5.5 1.1 8 0s5.5 1.1 8 0" />
      <path class="ico-stroke ico-book-leaf" d="M10 12.6c0-3.2 1.6-6.2 3.8-8M14.2 12.6c.2-2.4 1.2-4.6 2.6-6.2" />
    `,
    'sub-pharmacology': `
      <polygon class="ico-fill" points="12,4 18.4,7.7 18.4,15.1 12,18.8 5.6,15.1 5.6,7.7" />
      <polygon class="ico-stroke" points="12,4 18.4,7.7 18.4,15.1 12,18.8 5.6,15.1 5.6,7.7" />
      <circle class="ico-stroke ico-pulse-node" cx="12" cy="11.4" r="2.7" />
      <path class="ico-stroke" d="M12 18.8V21M18.4 7.7l2-1.1M5.6 7.7l-2-1.1" />
    `,
    'sub-biostats': `
      <path class="ico-stroke" d="M3.6 18.6h16.8" />
      <path class="ico-fill" d="M4.6 18.4c2.8 0 4.4-12.2 7.4-12.2s4.6 12.2 7.4 12.2H4.6Z" />
      <path class="ico-stroke ico-ecg-line" d="M4.6 18.4c2.8 0 4.4-12.2 7.4-12.2s4.6 12.2 7.4 12.2" />
      <path class="ico-stroke" d="M12 6.2v12.2" stroke-dasharray="2.2 2.2" />
    `,
    'sub-ethics': `
      <path class="ico-stroke" d="M12 4.2v15.4M7.8 19.6h8.4M5.4 7.8h13.2" />
      <path class="ico-fill ico-book-leaf" d="M3.8 13.4a2.9 2.9 0 0 0 5.6 0H3.8Z" />
      <path class="ico-stroke ico-book-leaf" d="M6.6 7.8 4 13.4a2.8 2.8 0 0 0 5.2 0L6.6 7.8Z" />
      <path class="ico-fill ico-book-leaf" d="M14.6 13.4a2.9 2.9 0 0 0 5.6 0h-5.6Z" />
      <path class="ico-stroke ico-book-leaf" d="M17.4 7.8l-2.6 5.6a2.8 2.8 0 0 0 5.2 0l-2.6-5.6Z" />
    `
  };

  const DEFAULT_ANIM = {
    'brand-ecg': 'ecg',
    home: 'grid',
    lessons: 'book',
    quiz: 'check',
    analytics: 'bars',
    profile: 'pulse',
    capsules: 'capsule',
    mindmaps: 'nodes',
    builder: 'sliders',
    stages: 'check',
    'review-boxes': 'lift',
    assistant: 'radar',
    'daily-report': 'bars',
    bookmarks: 'ribbon',
    'exam-sim': 'timer',
    cycle54: 'spark',
    mnemonic: 'spark',
    ddx: 'book',
    fsrs: 'orbit',
    bolt: 'spark',
    shuffle: 'sliders',
    streak: 'flame',
    admin: 'check',
    search: 'pulse',
    play: 'nudge',
    crown: 'spark',
    'theme-light': 'orbit',
    'theme-paper': 'book',
    'theme-dark': 'spark',
    focus: 'focus',
    'focus-exit': 'focus',
    download: 'lift',
    'review-wrong': 'spark',
    'review-blank': 'orbit',
    'review-hard': 'flame',
    specialties: 'pulse'
  };

  // نگاشت ۱۷ درس به پالت کلینیکال یکپارچه (هماهنگ با تم اصلی بدون رنگ‌آمیزی شلوغ)
  const SUBJECT_TONE = {
    internal: 'accent',
    pediatrics: 'emerald',
    surgery: 'rose',
    obgyn: 'rose',
    infectious: 'amber',
    pathology: 'violet',
    neurology: 'accent',
    orthopedics: 'amber',
    psychiatry: 'violet',
    radiology: 'accent',
    urology: 'emerald',
    ophthalmology: 'accent',
    ent: 'emerald',
    dermatology: 'rose',
    pharmacology: 'violet',
    biostats: 'emerald',
    ethics: 'amber'
  };

  const SUBJECT_IDS = Object.keys(SUBJECT_TONE);

  function sanitizeClassTokens(val) {
    return String(val ?? '')
      .split(/\s+/)
      .filter((tok) => /^[a-zA-Z0-9_-]+$/.test(tok))
      .join(' ');
  }

  function medIcon(name, opts = {}) {
    const key = ICON_PATHS[name] ? name : 'specialties';
    const size = Number(opts.size) || 22;
    const rawAnim = opts.anim !== undefined ? opts.anim : (DEFAULT_ANIM[key] || (key.startsWith('sub-') ? 'subject' : 'pulse'));
    const anim = sanitizeClassTokens(rawAnim);
    const cleanCls = sanitizeClassTokens(opts.cls);
    const extraCls = cleanCls ? ` ${cleanCls}` : '';
    const animCls = anim ? ` ico-anim-${anim}` : '';
    return `<svg class="med-ico${animCls}${extraCls}" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" aria-hidden="true" focusable="false">${ICON_PATHS[key]}</svg>`;
  }

  function subjectIcon(subjectId, opts = {}) {
    const key = ICON_PATHS[`sub-${subjectId}`] ? `sub-${subjectId}` : 'specialties';
    return medIcon(key, { size: opts.size || 21, anim: opts.anim || 'subject', cls: opts.cls || '' });
  }

  function subjectTone(subjectId) {
    return SUBJECT_TONE[subjectId] || 'accent';
  }

  function hydrateMedicalIcons(root = typeof document !== 'undefined' ? document : null) {
    if (!root || typeof root.querySelectorAll !== 'function') return 0;
    const slots = root.querySelectorAll('[data-med-icon]');
    let count = 0;
    slots.forEach((slot) => {
      const name = slot.getAttribute('data-med-icon');
      const size = Number(slot.getAttribute('data-med-size')) || 21;
      const anim = slot.getAttribute('data-med-anim') || undefined;
      slot.innerHTML = medIcon(name, { size, anim });
      count++;
    });
    return count;
  }

  return {
    ICON_PATHS,
    SUBJECT_IDS,
    SUBJECT_TONE,
    medIcon,
    subjectIcon,
    subjectTone,
    hydrateMedicalIcons
  };
});
