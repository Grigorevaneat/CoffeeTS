// ========== НАСТРОЙКИ КАССЫ ==========
window.KASSA_CONFIG = {
  // URL веб-приложения Apps Script (тот, что заканчивается на /exec)
  WEBAPP_URL: 'https://script.google.com/macros/s/AKfycbzZsagLTET2Dy4h6oDnsqhUpEoZxNmgskiPph7YTWgtjDZUjtMIxRaUccfjvuHVBHVdOQ/exec',

  // Название кофейни / конференции (показывается в шапке)
  TITLE: 'Кофе Teen Street',

  // Стоимость доп. шота (должна совпадать с логикой справочника)
  EXTRA_SHOT_PRICE: 130,

  // Длительность таймера стоп-продаж в минутах
  STOP_SALES_MINUTES: 1,

  // Частота автообновления очереди, мс
  QUEUE_REFRESH_MS: 15000
};
