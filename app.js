/* ============================================================
 *  КОФЕЙНЯ · КАССА КОНФЕРЕНЦИИ — фронтенд
 *  Логика и контракт с бэкендом не изменяются; обновлён
 *  визуальный слой (разметка, классы, SVG-иконки вместо эмодзи).
 * ============================================================ */

const CFG = window.KASSA_CONFIG;
const ICONS = window.KASSA_ICONS;

const state = {
  token: null,
  shift: null,
  catalog: [],
  syrups: [],
  milk: [],
  cart: [],
  payment: 'cash',
  mode: localStorage.getItem('kassa_mode') || 'both',
  overrideActive: false,
  overrideValue: null,
  timerEndsAt: null,
  editingIndex: null,
  modalDraft: null,
  queue: [],
  outbox: JSON.parse(localStorage.getItem('kassa_outbox') || '[]'),
  /* размеры окон, заданные пользователем (null = базовый вариант) */
  layout: JSON.parse(localStorage.getItem('kassa_layout') || 'null')
};

/* ---------- утилиты ---------- */
const $ = (id) => document.getElementById(id);
const el = (tag, cls, text) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
};
/* обёртка для inline-SVG иконки */
const icon = (name, extra) => `<span class="ic${extra ? ' ' + extra : ''}">${ICONS[name] || ''}</span>`;

/* идентификаторы интервалов и контекст возврата из модалки закрытия смены */
let queueTimerId = null;
let outboxTimerId = null;
let closeShiftReturnToOpen = false;

/* фиксированный порядок категорий и напитков (см. бриф, п.6) */
const CATS = [
  { id: 'tiles-black', key: 'Черный кофе', cls: 'cat-black' },
  { id: 'tiles-milk',  key: 'С молоком',  cls: 'cat-milk' },
  { id: 'tiles-cocoa', key: 'Какао',      cls: 'cat-cocoa' },
  { id: 'tiles-ice',   key: 'Ice кофе',   cls: 'cat-ice' }
];
const DRINK_ORDER = {
  'Черный кофе': ['Эспрессо', 'Американо'],
  'С молоком': ['Флэт уайт', 'Двойной флэт уайт', 'Капучино S', 'Капучино L', 'Латте S', 'Латте L', 'Раф'],
  'Какао': ['Какао S', 'Какао L'],
  'Ice кофе': ['Американо со льдом', 'Ice латте S', 'Ice латте L', 'Ice капучино S', 'Ice капучино L']
};

function showScreen(name) {
  document.querySelectorAll('.screen').forEach(s => s.classList.remove('active'));
  const map = { login: 'screen-login', app: 'screen-app' };
  $(map[name]).classList.add('active');
}

function openModal(id) { const m = $(id); m.hidden = false; m.style.display = 'flex'; }
function closeModal(id) { const m = $(id); m.hidden = true; m.style.display = 'none'; }

function toast(msg, isError) {
  const c = $('toast-container');
  const t = el('div', 'toast' + (isError ? ' toast-error' : ''));
  t.innerHTML = `${icon(isError ? 'close' : 'check', 'ic-sm')}<span>${msg}</span>`;
  c.appendChild(t);
  requestAnimationFrame(() => t.classList.add('show'));
  setTimeout(() => {
    t.classList.remove('show');
    setTimeout(() => t.remove(), 260);
  }, 3000);
}

async function apiGet(action) {
  const res = await fetch(`${CFG.WEBAPP_URL}?action=${encodeURIComponent(action)}`);
  return res.json();
}
async function apiPost(payload) {
  const res = await fetch(CFG.WEBAPP_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify({ ...payload, token: state.token })
  });
  return res.json();
}

/* ---------- Индикатор связи ---------- */
function setConnIndicator(online, pending) {
  const ind = $('conn-indicator');
  const txt = $('conn-text');
  if (!ind || !txt) return;
  if (online) {
    ind.className = 'conn-indicator conn-online';
    txt.textContent = 'онлайн';
  } else if (pending > 0) {
    ind.className = 'conn-indicator conn-pending';
    txt.textContent = `нет связи · ${pending} в очереди`;
  } else {
    ind.className = 'conn-indicator conn-offline';
    txt.textContent = 'нет связи';
  }
}

/* ---------- Иконки в статичной разметке ---------- */
function paintIcons() {
  document.querySelectorAll('[data-icon]').forEach(n => { n.innerHTML = ICONS[n.dataset.icon] || ''; });
  if ($('modal-close')) $('modal-close').innerHTML = icon('close');
  if ($('close-shift-x')) $('close-shift-x').innerHTML = icon('close');
  $('btn-timer').innerHTML = `${icon('timer')}<span>10 мин</span>`;
  if ($('btn-window-settings')) $('btn-window-settings').innerHTML = icon('sliders');
  $('btn-logout').innerHTML = icon('logout');
  $('btn-override').innerHTML = icon('edit');
  $('pay-cash').innerHTML = `${icon('cash')}<span>НАЛИЧНЫЕ</span>`;
  $('pay-card').innerHTML = `${icon('card')}<span>БЕЗНАЛ</span>`;
}

/* ---------- Смена: нормализация ответов и статистика ---------- */
function normalizeShift(s) {
  if (!s) return null;
  if (typeof s === 'string') return { shift_id: s, cashier: 'Касса', started_at: '' };
  return {
    shift_id: s.shift_id || s.id || s.shift || s.shiftId || '',
    cashier: s.cashier || 'Касса',
    started_at: s.started_at || s.start_time || s.startedAt || ''
  };
}
async function fetchShiftStats(shiftId) {
  try {
    const r = await apiPost({ action: 'getShiftStats', shift_id: shiftId });
    if (r && r.status === 'ok') return r;
    return null;
  } catch (e) { return null; }
}

/* ---------- Логин ---------- */
$('btn-login').addEventListener('click', async () => {
  const pw = $('login-password').value;
  $('login-error').textContent = '';
  try {
    const r = await apiPost({ action: 'login', password: pw });
    if (r.status !== 'ok') {
      $('login-error').textContent = r.message || 'НЕВЕРНЫЙ ПАРОЛЬ';
      return;
    }
    state.token = r.token;
    localStorage.setItem('kassa_token', r.token);
    await afterLogin();
  } catch (e) {
    $('login-error').textContent = 'НЕТ СВЯЗИ С СЕРВЕРОМ';
  }
});
$('login-password').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') $('btn-login').click();
});

async function afterLogin() {
  let r = null;
  try { r = await apiPost({ action: 'getActiveShift' }); }
  catch (e) { await startDefaultShift(); return; }

  let active = null;
  if (r && r.status === 'ok') {
    if (r.shift) active = r.shift;
    else if (r.shift_id || r.id) active = r;
  }
  if (active) {
    state.shift = normalizeShift(active);
    showOpenShiftModal(state.shift);
  } else {
    await startDefaultShift();
  }
}

async function startDefaultShift() {
  let r = null;
  try { r = await apiPost({ action: 'startShift', cashier: 'Касса' }); }
  catch (e) { toast('НЕТ СВЯЗИ — НЕ УДАЛОСЬ НАЧАТЬ СМЕНУ', true); return; }

  if (!r || r.status !== 'ok') {
    toast((r && r.message) || 'НЕ УДАЛОСЬ НАЧАТЬ СМЕНУ', true);
    return;
  }
  const id = r.shift || r.shift_id || r.shiftId;
  state.shift = normalizeShift({ shift_id: id, cashier: 'Касса', started_at: r.started_at || new Date().toISOString() });
  await enterApp();
}

/* ---------- Модалка «Незакрытая смена» ---------- */
function showOpenShiftModal(shift) {
  $('open-shift-body').innerHTML = `
    <p class="muted-line"><b>НАЧАЛО СМЕНЫ:</b> ${fmtTime(shift.started_at)}</p>
    <p class="muted-line">СМЕНА ЕЩЁ НЕ ЗАКРЫТА. ЧТО ДЕЛАЕМ?</p>
  `;
  openModal('modal-open-shift');
}
$('btn-continue-shift').addEventListener('click', async () => {
  closeModal('modal-open-shift');
  await enterApp();
});
$('btn-close-old-shift').addEventListener('click', async () => {
  closeModal('modal-open-shift');
  const shiftId = state.shift && state.shift.shift_id;
  if (!shiftId) { await startDefaultShift(); return; }
  const stats = await fetchShiftStats(shiftId);
  if (!stats) { toast('НЕ УДАЛОСЬ ПОЛУЧИТЬ СТАТИСТИКУ СМЕНЫ', true); return; }
  closeShiftReturnToOpen = true;
  openCloseShiftModal(shiftId, stats);
});
$('btn-abandon-old-shift').addEventListener('click', async () => {
  closeModal('modal-open-shift');
  const shiftId = state.shift && state.shift.shift_id;
  try {
    if (shiftId) await apiPost({ action: 'abandonShift', shift_id: shiftId });
  } catch (e) { /* сеть недоступна — всё равно стартуем новую смену */ }
  state.shift = null;
  await startDefaultShift();
});

/* ---------- Вход в приложение ---------- */
async function enterApp() {
  showScreen('app');
  $('header-shift-time').textContent = 'СМЕНА С ' + fmtTime(state.shift && state.shift.started_at);
  try {
    const cat = await apiGet('getCatalog');
    if (cat.status === 'ok') {
      state.catalog = cat.catalog;
      state.syrups = cat.syrups;
      state.milk = cat.milk;
      renderTiles();
      renderCart();
    }
  } catch (e) { toast('КАТАЛОГ НЕ ЗАГРУЖЕН', true); }
  applyMode(state.mode);

  /* не плодим дубли интервалов при повторном входе (закрытие/старт смены) */
  if (queueTimerId) clearInterval(queueTimerId);
  if (outboxTimerId) clearInterval(outboxTimerId);
  refreshQueue();
  queueTimerId = setInterval(refreshQueue, CFG.QUEUE_REFRESH_MS || 15000);
  outboxTimerId = setInterval(flushOutbox, 15000);

  initTimerFromStorage();
  flushOutbox();
}

/* ---------- Режимы ---------- */
function applyMode(mode) {
  state.mode = mode;
  localStorage.setItem('kassa_mode', mode);
  $('workspace').className = 'workspace mode-' + mode;
  /* мелочь для вёрстки: при «Оба» обновляем зависимые ограничения */
  if (state.layout) syncWindowLayoutBounds();
  document.querySelectorAll('#mode-switch .seg-btn').forEach(b => {
    b.classList.toggle('active', b.dataset.mode === mode);
  });
}
document.querySelectorAll('#mode-switch .seg-btn').forEach(btn => {
  btn.addEventListener('click', () => applyMode(btn.dataset.mode));
});

/* ---------- Плитки ---------- */
function renderTiles() {
  CATS.forEach(cat => {
    let items = state.catalog.filter(c => c.category === cat.key);
    const order = DRINK_ORDER[cat.key];
    if (order) {
      items = items.slice().sort((a, b) => {
        const ia = order.indexOf(a.name); const ib = order.indexOf(b.name);
        return (ia === -1 ? 999 : ia) - (ib === -1 ? 999 : ib);
      });
    }
    fillTiles(cat.id, items, cat.cls);
  });
}
function fillTiles(containerId, items, catCls) {
  const cont = $(containerId);
  if (!cont) return;
  cont.innerHTML = '';
  items.forEach(item => {
    const tile = el('button', 'tile ' + (catCls || ''));
    tile.type = 'button';
    tile.innerHTML = `
      <span class="tile-cup">${ICONS.cup}</span>
      <span class="tile-name">${item.name}</span>
      <span class="tile-price">${item.price} ₽</span>
    `;
    tile.addEventListener('click', () => openModifiersModal(item));
    cont.appendChild(tile);
  });
}

/* ============================================================
 *  МОДАЛКА МОДИФИКАТОРОВ
 * ============================================================ */
function isColdItem(item) { return item.category === 'Ice кофе'; }

function openModifiersModal(item, editIndex = null) {
  state.editingIndex = editIndex;
  const draft = editIndex !== null ? JSON.parse(JSON.stringify(state.cart[editIndex])) : {
    drink_id: item.id,
    drink_name: item.name,
    size: item.size,
    base_price: item.price,
    has_milk: item.has_milk,
    syrup_included_flag: item.syrup_included,
    milk: item.has_milk ? 'обычное' : '',
    ice: isColdItem(item),
    ice_locked: isColdItem(item),
    syrup_included: item.syrup_included ? 'карамель' : '',
    extra_syrup: '',
    extra_shots: 0,
    sugar: false,
    sugar_spoons: 0,
    notes: '',
    modifiers_price: 0,
    price_override: null,
    total: item.price
  };
  state.modalDraft = draft;
  recalcDraft();
  renderModifiersModal();
  openModal('modal-modifiers');
}

function recalcDraft() {
  const d = state.modalDraft;
  if (!d) return;
  let mods = 0;
  if (d.extra_syrup) {
    const s = state.syrups.find(s => s.name.toLowerCase() === d.extra_syrup.toLowerCase() || s.id === d.extra_syrup);
    if (s) mods += Number(s.extra_price) || 0;
  }
  mods += (d.extra_shots || 0) * (CFG.EXTRA_SHOT_PRICE || 0);
  d.modifiers_price = mods;
  d.total = d.base_price + mods;
  if (d.price_override !== null && d.price_override !== '') d.total = Number(d.price_override);
  const btn = $('modal-add');
  if (btn) btn.textContent = `В ЗАКАЗ — ${d.total} ₽`;
}

function renderModifiersModal() {
  const d = state.modalDraft;
  if (!d) return;
  $('modal-title').textContent = d.drink_name;
  const body = $('modal-body');
  body.innerHTML = '';

  /* Молоко — только если has_milk */
  if (d.has_milk) {
    const block = el('div', 'mod-block');
    block.innerHTML = `<div class="mod-title">${icon('milk')}<span>МОЛОКО</span></div>`;
    const row = el('div', 'chip-row');
    state.milk.forEach(m => {
      const cls = m.id === 'regular' ? 'milk-regular' : (m.id === 'alternative' ? 'milk-alt' : 'milk-lf');
      const chip = el('button', 'chip ' + cls + (d.milk === m.name.toLowerCase() ? ' active' : ''));
      chip.textContent = m.name;
      chip.addEventListener('click', () => { d.milk = m.name.toLowerCase(); renderModifiersModal(); });
      row.appendChild(chip);
    });
    block.appendChild(row);
    body.appendChild(block);
  }

  /* Лёд */
  {
    const block = el('div', 'mod-block');
    block.innerHTML = `<div class="mod-title">${icon('ice')}<span>ЛЁД</span></div>`;
    const row = el('div', 'chip-row');
    const chip = el('button', 'chip' + (d.ice ? ' active' : '') + (d.ice_locked ? ' locked' : ''));
    chip.innerHTML = `${icon('ice', 'ic-sm')}<span>${d.ice ? 'СО ЛЬДОМ' : 'БЕЗ ЛЬДА'}</span>`;
    if (!d.ice_locked) chip.addEventListener('click', () => { d.ice = !d.ice; renderModifiersModal(); });
    row.appendChild(chip);
    block.appendChild(row);
    body.appendChild(block);
  }

  /* Сироп включён (для рафа) */
  if (d.syrup_included_flag) {
    const block = el('div', 'mod-block');
    block.innerHTML = `<div class="mod-title">${icon('syrup')}<span>СИРОП · ВХОДИТ В ЦЕНУ</span></div>`;
    const row = el('div', 'chip-row');
    state.syrups.forEach(s => {
      const chip = el('button', 'chip' + (d.syrup_included === s.name.toLowerCase() ? ' active' : ''));
      chip.textContent = s.name;
      chip.addEventListener('click', () => { d.syrup_included = s.name.toLowerCase(); renderModifiersModal(); });
      row.appendChild(chip);
    });
    block.appendChild(row);
    body.appendChild(block);
  }

  /* Доп. сироп +25 ₽ */
  {
    const block = el('div', 'mod-block');
    block.innerHTML = `<div class="mod-title">${icon('syrup')}<span>ДОП. СИРОП +25 ₽</span></div>`;
    const row = el('div', 'chip-row');
    const none = el('button', 'chip' + (!d.extra_syrup ? ' active' : ''));
    none.textContent = 'НЕТ';
    none.addEventListener('click', () => { d.extra_syrup = ''; recalcDraft(); renderModifiersModal(); });
    row.appendChild(none);
    state.syrups.forEach(s => {
      const chip = el('button', 'chip' + (d.extra_syrup === s.name.toLowerCase() ? ' active' : ''));
      chip.textContent = s.name;
      chip.addEventListener('click', () => { d.extra_syrup = s.name.toLowerCase(); recalcDraft(); renderModifiersModal(); });
      row.appendChild(chip);
    });
    block.appendChild(row);
    body.appendChild(block);
  }

  /* Доп. шоты +130 ₽ */
  {
    const block = el('div', 'mod-block');
    block.innerHTML = `<div class="mod-title">${icon('shot')}<span>ДОП. ШОТЫ +${CFG.EXTRA_SHOT_PRICE} ₽</span></div>`;
    const row = el('div', 'shot-row');
    const minus = el('button', 'shot-btn');
    minus.innerHTML = icon('minus');
    minus.setAttribute('aria-label', 'Меньше шотов');
    minus.addEventListener('click', () => { if (d.extra_shots > 0) { d.extra_shots--; recalcDraft(); renderModifiersModal(); } });
    const count = el('span', 'shot-count', String(d.extra_shots));
    const plus = el('button', 'shot-btn');
    plus.innerHTML = icon('plus');
    plus.setAttribute('aria-label', 'Больше шотов');
    plus.addEventListener('click', () => { d.extra_shots++; recalcDraft(); renderModifiersModal(); });
    row.appendChild(minus); row.appendChild(count); row.appendChild(plus);
    block.appendChild(row);
    body.appendChild(block);
  }

  /* Сахар */
  {
    const block = el('div', 'mod-block');
    block.innerHTML = `<div class="mod-title">${icon('sugar')}<span>САХАР</span></div>`;
    const row = el('div', 'sugar-row');
    const no = el('button', 'chip' + (!d.sugar ? ' active' : ''));
    no.textContent = 'НЕТ';
    no.addEventListener('click', () => { d.sugar = false; d.sugar_spoons = 0; renderModifiersModal(); });
    const yes = el('button', 'chip' + (d.sugar ? ' active' : ''));
    yes.textContent = 'ДА';
    yes.addEventListener('click', () => { d.sugar = true; if (!d.sugar_spoons) d.sugar_spoons = 1; renderModifiersModal(); });
    row.appendChild(no); row.appendChild(yes);
    if (d.sugar) {
      const lab = el('span', 'field-label-inline', 'ЛОЖЕК');
      const inp = el('input', 'input spoons-input');
      inp.type = 'number'; inp.min = '1'; inp.max = '10'; inp.value = d.sugar_spoons || 1;
      inp.setAttribute('aria-label', 'Количество ложек сахара');
      inp.addEventListener('input', () => { d.sugar_spoons = Math.max(1, Number(inp.value) || 1); });
      row.appendChild(lab); row.appendChild(inp);
    }
    block.appendChild(row);
    body.appendChild(block);
  }

  /* Примечание */
  {
    const block = el('div', 'mod-block');
    block.innerHTML = `<div class="mod-title">${icon('note')}<span>ПРИМЕЧАНИЕ</span></div>`;
    const ta = el('textarea', 'textarea-notes');
    ta.placeholder = 'НАПРИМЕР: ПОГОРЯЧЕЕ, БЕЗ ПЕНЫ, ОТДЕЛЬНО…';
    ta.value = d.notes || '';
    ta.setAttribute('aria-label', 'Примечание к напитку');
    ta.addEventListener('input', () => { d.notes = ta.value; });
    block.appendChild(ta);
    body.appendChild(block);
  }

  recalcDraft();
}

$('modal-close').addEventListener('click', () => closeModal('modal-modifiers'));
$('modal-cancel').addEventListener('click', () => closeModal('modal-modifiers'));
$('modal-add').addEventListener('click', () => {
  const d = state.modalDraft;
  if (!d) return;
  if (state.editingIndex !== null) state.cart[state.editingIndex] = d;
  else state.cart.push(d);
  state.editingIndex = null;
  state.modalDraft = null;
  closeModal('modal-modifiers');
  renderCart();
});

/* ============================================================
 *  КОРЗИНА
 * ============================================================ */
function renderCart() {
  const list = $('cart-list');
  list.innerHTML = '';
  if (state.cart.length === 0) {
    const empty = el('div', 'empty-state');
    empty.innerHTML = `<img src="assets/cup-doodle.png" alt="" class="empty-doodle empty-doodle-sm"><span>ВЫБЕРИТЕ НАПИТОК СЛЕВА</span>`;
    list.appendChild(empty);
  } else {
    state.cart.forEach((d, idx) => {
      const item = el('div', 'cart-item');
      item.addEventListener('click', (ev) => {
        if (ev.target.closest('.cart-item-remove')) return;
        const orig = state.catalog.find(c => c.id === d.drink_id) || {
          id: d.drink_id, name: d.drink_name, size: d.size, price: d.base_price,
          has_milk: d.has_milk, syrup_included: d.syrup_included_flag,
          category: d.ice ? 'Ice кофе' : ''
        };
        openModifiersModal(orig, idx);
      });

      const mods = [];
      if (d.has_milk && d.milk) mods.push(d.milk);
      if (d.ice && !d.ice_locked) mods.push('СО ЛЬДОМ');
      if (d.syrup_included_flag) mods.push(`СИРОП ${d.syrup_included}`);
      if (d.extra_syrup) mods.push(`ДОП. СИРОП ${d.extra_syrup}`);
      if (d.extra_shots > 0) mods.push(`ШОТ×${d.extra_shots}`);
      if (d.sugar) mods.push(`САХАР ${d.sugar_spoons}`);

      item.innerHTML = `
        <div class="cart-item-main">
          <div class="cart-item-top">
            <span class="cart-item-name">${d.drink_name}</span>
            <span class="cart-item-price">${d.total} ₽</span>
          </div>
          ${mods.length ? `<div class="cart-item-mods">${mods.join(' · ')}</div>` : ''}
          ${d.notes ? `<div class="cart-item-note">${icon('note', 'ic-sm')}<span>${d.notes}</span></div>` : ''}
        </div>
        <button class="cart-item-remove" title="Удалить" aria-label="Удалить напиток">${ICONS.trash}</button>
      `;
      item.querySelector('.cart-item-remove').addEventListener('click', (ev) => {
        ev.stopPropagation();
        state.cart.splice(idx, 1);
        renderCart();
      });
      list.appendChild(item);
    });
  }

  if (state.overrideActive) {
    $('override-row').hidden = false;
    /* не перезаписываем значение, пока пользователь в нём печатает */
    if (document.activeElement !== $('override-input')) {
      $('override-input').value = state.overrideValue !== null ? state.overrideValue : '';
    }
  } else {
    $('override-row').hidden = true;
  }
  updateOverrideButton();
  $('cart-total').textContent = getCurrentTotal() + ' ₽';
  updateChange();
}

/* подсветка карандаша в режиме «своя сумма» */
function updateOverrideButton() {
  const btn = $('btn-override');
  if (!btn) return;
  btn.classList.toggle('active', state.overrideActive);
  btn.title = state.overrideActive
    ? 'ВЕРНУТЬ РАСЧЁТ ПО НАПИТКАМ'
    : 'СВОЯ СУММА — НАЖМИТЕ И ВВЕДИТЕ';
}

/* Сценарий 1: карандаш → поле «своя сумма» сразу открыто и в фокусе.
   Повторное нажатие закрывает поле и возвращает расчёт по напиткам. */
$('btn-override').addEventListener('click', () => {
  if (state.overrideActive) {
    /* повторный клик по карандашу — вернуть расчёт по напиткам */
    state.overrideActive = false;
    state.overrideValue = null;
    renderCart();
    return;
  }
  /* карандаш — сразу открыть поле «своя сумма» и поставить в него курсор;
     пока поле открыто, ввод в нём пересчитывает итог на лету (renderCart не вызываем,
     чтобы не пересоздавать карточки корзины) */
  state.overrideActive = true;
  state.overrideValue = state.cart.reduce((s, d) => s + (Number(d.total) || 0), 0);
  $('override-row').hidden = false;
  const inp = $('override-input');
  inp.value = state.overrideValue;
  updateOverrideButton();
  $('cart-total').textContent = getCurrentTotal() + ' ₽';
  updateChange();
  inp.focus();
  inp.select();
});
/* Сценарий 2: печатаем сумму прямо в плашке — итог пересчитывается на лету */
$('override-input').addEventListener('input', () => {
  state.overrideValue = readOverrideValue();
  $('cart-total').textContent = getCurrentTotal() + ' ₽';
  updateChange();
});
$('override-input').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    $('override-input').blur();
  }
});
$('btn-override-reset').addEventListener('click', () => {
  state.overrideActive = false;
  state.overrideValue = null;
  renderCart();
});

/* ---------- Оплата ---------- */
function setPayment(p) {
  state.payment = p;
  $('pay-cash').classList.toggle('active', p === 'cash');
  $('pay-card').classList.toggle('active', p === 'card');
  $('cash-fields').style.display = p === 'cash' ? 'flex' : 'none';
  updateChange();
}
$('pay-cash').addEventListener('click', () => setPayment('cash'));
$('pay-card').addEventListener('click', () => setPayment('card'));
$('amount-given').addEventListener('input', updateChange);

/* значение из поля «СВОЯ СУММА» (null, если поле пустое/некорректное) */
function readOverrideValue() {
  const inp = $('override-input');
  if (!inp) return null;
  const raw = String(inp.value).trim();
  if (raw === '') return null;
  const n = Number(raw);
  return isNaN(n) ? null : n;
}
function getCurrentTotal() {
  /* приоритет у «своей суммы», если поле заполнено; иначе — сумма напитков */
  if (state.overrideActive) {
    const ov = readOverrideValue();
    if (ov !== null) return ov;
  }
  return state.cart.reduce((s, d) => s + (Number(d.total) || 0), 0);
}

function updateChange() {
  if (state.payment !== 'cash') { $('change-row').hidden = true; return; }
  const total = getCurrentTotal();
  const given = Number($('amount-given').value) || 0;
  const change = given - total;
  $('change-row').hidden = false;
  $('change-value').textContent = change >= 0 ? change + ' ₽' : '0 ₽ ';
}

/* ============================================================
 *  ОТПРАВКА ЗАКАЗА (с офлайн-очередью)
 * ============================================================ */
function saveOutbox() {
  localStorage.setItem('kassa_outbox', JSON.stringify(state.outbox));
}

$('btn-submit-order').addEventListener('click', async () => {
  if (state.cart.length === 0) { toast('КОРЗИНА ПУСТА', true); return; }
  const total = getCurrentTotal();
  const given = state.payment === 'cash' ? (Number($('amount-given').value) || 0) : total;
  if (state.payment === 'cash' && given < total) { toast('ПОЛУЧЕНО МЕНЬШЕ СУММЫ ЗАКАЗА', true); return; }
  const change = state.payment === 'cash' ? given - total : 0;

  const order_id = (crypto.randomUUID ? crypto.randomUUID() : 'o-' + Date.now());
  const overrideApplied = state.overrideActive && readOverrideValue() !== null;
  const payload = {
    action: 'createOrder',
    order_id,
    guest_name: $('guest-name').value.trim(),
    payment_method: state.payment === 'cash' ? 'нал' : 'безнал',
    amount_given: given,
    change,
    total,
    price_override: overrideApplied ? total : null,
    drinks: state.cart.map(d => ({
      drink_name: d.drink_name,
      size: d.size,
      milk: d.milk,
      ice: d.ice,
      syrup_included: d.syrup_included,
      extra_syrup: d.extra_syrup,
      extra_shots: d.extra_shots,
      sugar: d.sugar,
      sugar_spoons: d.sugar_spoons,
      notes: d.notes,
      base_price: d.base_price,
      modifiers_price: d.modifiers_price,
      price_override: d.price_override,
      total: d.total
    }))
  };

  const btn = $('btn-submit-order');
  btn.disabled = true; btn.textContent = 'ОТПРАВКА…';

  try {
    const r = await apiPost(payload);
    if (r.status !== 'ok') throw new Error(r.message || 'Ошибка');
    toast('ЗАКАЗ ОФОРМЛЕН');
    clearOrderForm();
    renderCart();
    refreshQueue();
  } catch (e) {
    // сохраняем в outbox
    state.outbox.push({ ...payload, _createdAt: Date.now() });
    saveOutbox();
    setConnIndicator(false, state.outbox.length);
    toast('НЕТ СВЯЗИ — ЗАКАЗ СОХРАНЁН ЛОКАЛЬНО', true);
    clearOrderForm();
    renderCart();
  } finally {
    btn.disabled = false; btn.textContent = 'ОФОРМИТЬ ЗАКАЗ';
  }
});

function clearOrderForm() {
  state.cart = [];
  state.overrideActive = false;
  state.overrideValue = null;
  $('guest-name').value = '';
  $('amount-given').value = '';
}

async function flushOutbox() {
  if (state.outbox.length === 0) { setConnIndicator(true, 0); return; }
  const remaining = [];
  for (const p of state.outbox) {
    try {
      const r = await apiPost(p);
      if (r.status !== 'ok' && !r.duplicate) remaining.push(p);
    } catch (e) {
      remaining.push(p);
    }
  }
  const sent = state.outbox.length - remaining.length;
  state.outbox = remaining;
  saveOutbox();
  setConnIndicator(remaining.length === 0, remaining.length);
  if (sent > 0) { toast(`СИНХРОНИЗИРОВАНО ${sent} ЗАКАЗОВ`); refreshQueue(); }
}

/* ============================================================
 *  ОЧЕРЕДЬ
 * ============================================================ */
async function refreshQueue() {
  try {
    const r = await apiPost({ action: 'getQueue' });
    if (r.status === 'ok') {
      state.queue = r.queue || [];
      renderQueue();
      setConnIndicator(true, state.outbox.length);
    }
  } catch (e) {
    setConnIndicator(false, state.outbox.length);
  }
}

function renderQueue() {
  const list = $('queue-list');
  list.innerHTML = '';

  const pendingOrders = state.outbox.map(p => ({
    order_id: p.order_id,
    timestamp: new Date(p._createdAt || Date.now()).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' }),
    guest_name: p.guest_name || '',
    payment_method: p.payment_method || '',
    total: p.drinks.reduce((s, d) => s + (Number(d.total) || 0), 0),
    drinks: p.drinks.map(d => ({
      row_id: '', drink_name: d.drink_name, size: d.size, milk: d.milk,
      ice: d.ice, syrup_included: d.syrup_included, extra_syrup: d.extra_syrup,
      extra_shots: d.extra_shots, sugar: d.sugar, sugar_spoons: d.sugar_spoons,
      notes: d.notes, total: d.total
    })),
    _pending: true
  }));

  const all = [...state.queue, ...pendingOrders];
  $('queue-count').textContent = String(all.length);

  if (all.length === 0) {
    const empty = el('div', 'empty-state');
    empty.innerHTML = `<img src="assets/cup-character.png" alt="" class="empty-doodle"><span>ПОКА НЕТ ЗАКАЗОВ В ОЧЕРЕДИ</span>`;
    list.appendChild(empty);
    return;
  }

  all.forEach(order => {
    const card = el('div', 'queue-card' + (order._pending ? ' pending' : ''));

    const top = el('div', 'queue-card-top');
    top.innerHTML = `
      <span class="queue-guest">${order.guest_name || 'БЕЗ ИМЕНИ'}</span>
      <span class="queue-time">${order.timestamp || ''}</span>
    `;
    card.appendChild(top);

    if (order._pending) {
      const pb = el('div', 'queue-pending-badge');
      pb.innerHTML = `${icon('hourglass', 'ic-sm')}<span>ЖДЁТ СИНХРОНИЗАЦИИ</span>`;
      card.appendChild(pb);
    }

    order.drinks.forEach(d => {
      const row = el('div', 'queue-drink');
      const mods = [];
      if (d.size && d.size !== '—') mods.push(d.size);
      if (d.milk) mods.push(d.milk);
      if (String(d.ice) === 'да' || d.ice === true) mods.push('СО ЛЬДОМ');
      if (d.syrup_included) mods.push(`СИРОП ${d.syrup_included}`);
      if (d.extra_syrup) mods.push(`ДОП. ${d.extra_syrup}`);
      if (Number(d.extra_shots) > 0) mods.push(`ШОТ×${d.extra_shots}`);
      if (String(d.sugar) === 'да' || d.sugar === true) mods.push(`САХАР ${d.sugar_spoons || 1}`);

      row.innerHTML = `
        <div class="queue-drink-info">
          <div class="queue-drink-name">${d.drink_name}</div>
          ${mods.length ? `<div class="queue-drink-mods">${mods.join(' · ')}</div>` : ''}
          ${d.notes ? `<div class="queue-drink-notes">${d.notes}</div>` : ''}
        </div>
        ${order._pending ? '' : `<button class="queue-drink-cancel" title="Отменить напиток" aria-label="Отменить напиток">${ICONS.trash}</button>`}
      `;
      if (!order._pending) {
        row.querySelector('.queue-drink-cancel').addEventListener('click', async () => {
          const r = await apiPost({ action: 'cancelDrink', row_id: d.row_id });
          if (r.status === 'ok') { toast('НАПИТОК ОТМЕНЁН'); refreshQueue(); }
          else toast(r.message || 'НЕ УДАЛОСЬ ОТМЕНИТЬ', true);
        });
      }
      card.appendChild(row);
    });

    const bottom = el('div', 'queue-card-bottom');
    bottom.innerHTML = `
      <div>
        <span class="queue-total">${order.total} ₽</span>
        <span class="queue-payment">${order.payment_method || ''}</span>
      </div>
    `;
    if (!order._pending) {
      const btn = el('button', 'btn btn-primary queue-deliver');
      btn.innerHTML = `${icon('check', 'ic-sm')}<span>ОТДАН</span>`;
      btn.addEventListener('click', async () => {
        const r = await apiPost({ action: 'deliverOrder', order_id: order.order_id });
        if (r.status === 'ok') { toast('ЗАКАЗ ОТДАН'); refreshQueue(); }
        else toast(r.message || 'НЕ УДАЛОСЬ', true);
      });
      bottom.appendChild(btn);
    }
    card.appendChild(bottom);
    list.appendChild(card);
  });
}

/* ============================================================
 *  ТАЙМЕР СТОП-ПРОДАЖ
 * ============================================================ */
function initTimerFromStorage() {
  const saved = localStorage.getItem('kassa_timer_ends');
  if (saved) {
    state.timerEndsAt = Number(saved);
    if (state.timerEndsAt > Date.now()) {
      $('timer-banner').hidden = false;
      tickTimer();
      return;
    }
    localStorage.removeItem('kassa_timer_ends');
    state.timerEndsAt = null;
  }
  $('timer-banner').hidden = true;
}

$('btn-timer').addEventListener('click', () => {
  const ms = (CFG.STOP_SALES_MINUTES || 10) * 60 * 1000;
  state.timerEndsAt = Date.now() + ms;
  localStorage.setItem('kassa_timer_ends', String(state.timerEndsAt));
  $('timer-banner').hidden = false;
  $('timer-banner').classList.remove('urgent');
  tickTimer();
});

$('btn-timer-cancel').addEventListener('click', () => {
  localStorage.removeItem('kassa_timer_ends');
  state.timerEndsAt = null;
  $('timer-banner').hidden = true;
  $('timer-banner').classList.remove('urgent');
});

function tickTimer() {
  if (!state.timerEndsAt) return;
  const left = state.timerEndsAt - Date.now();
  if (left <= 0) {
    localStorage.removeItem('kassa_timer_ends');
    state.timerEndsAt = null;
    $('timer-banner').hidden = true;
    showStopSalesOverlay();
    //alert('ОСТОРОЖНО, ИДЕТ ВОВА');
    return;
  }
  const totalSec = Math.ceil(left / 1000);
  const mm = String(Math.floor(totalSec / 60)).padStart(2, '0');
  const ss = String(totalSec % 60).padStart(2, '0');
  $('timer-text').textContent = `ДО СТОП-ПРОДАЖ: ${mm}:${ss}`;
  $('timer-banner').classList.toggle('urgent', totalSec <= 60);
  setTimeout(tickTimer, 500);
}

function showStopSalesOverlay() {
  const ov = $('stop-sales-overlay');
  if (!ov) return;
  const ic = ov.querySelector('.stop-sales-icon');
  if (ic) ic.innerHTML = ICONS.timer || '';
  ov.style.display = 'flex';
}

function hideStopSalesOverlay() {
  const ov = $('stop-sales-overlay');
  if (ov) ov.style.display = 'none';
}

$('stop-sales-close').addEventListener('click', hideStopSalesOverlay);
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') hideStopSalesOverlay();
});
/* ============================================================
 *  ЗАКРЫТИЕ СМЕНЫ
 * ============================================================ */
function fmtTime(v) {
  if (!v) return '—';
  const d = new Date(v);
  if (isNaN(d.getTime())) return v;
  return d.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
}

function openCloseShiftModal(shiftId, stats) {
  stats = stats || {};
  const now = new Date().toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
  $('close-shift-body').innerHTML = `
    <div class="stat-grid">
      <div class="stat"><span class="stat-label">СМЕНА</span><span class="stat-value">${String(shiftId || '').slice(0, 8)}…</span></div>
      <div class="stat"><span class="stat-label">НАЧАЛО</span><span class="stat-value">${fmtTime(state.shift && state.shift.started_at)}</span></div>
      <div class="stat"><span class="stat-label">СЕЙЧАС</span><span class="stat-value">${now}</span></div>
      <div class="stat"><span class="stat-label">ЗАКАЗОВ</span><span class="stat-value">${stats.orders_count || 0}</span></div>
      <div class="stat"><span class="stat-label">НАПИТКОВ</span><span class="stat-value">${stats.drinks_count || 0}</span></div>
      <div class="stat"><span class="stat-label">НАЛИЧНЫЕ</span><span class="stat-value">${stats.cash_total || 0} ₽</span></div>
      <div class="stat"><span class="stat-label">БЕЗНАЛ</span><span class="stat-value">${stats.card_total || 0} ₽</span></div>
      <div class="stat stat-total"><span class="stat-label">ИТОГО</span><span class="stat-value">${stats.grand_total || 0} ₽</span></div>
    </div>
  `;
  openModal('modal-close-shift');
}

/* «Назад»: если пришли из «Незакрытой смены» — возвращаемся в неё */
function backFromCloseShift() {
  closeModal('modal-close-shift');
  if (closeShiftReturnToOpen) {
    closeShiftReturnToOpen = false;
    openModal('modal-open-shift');
  }
}

$('btn-close-shift').addEventListener('click', async () => {
  if (!state.shift || !state.shift.shift_id) { toast('СМЕНА НЕ НАЙДЕНА', true); return; }
  closeShiftReturnToOpen = false;
  const stats = await fetchShiftStats(state.shift.shift_id);
  if (!stats) { toast('НЕ УДАЛОСЬ ПОЛУЧИТЬ СТАТИСТИКУ СМЕНЫ', true); return; }
  openCloseShiftModal(state.shift.shift_id, stats);
});
$('close-shift-x').addEventListener('click', backFromCloseShift);
$('btn-close-shift-back').addEventListener('click', backFromCloseShift);
$('btn-close-shift-confirm').addEventListener('click', async () => {
  if (!state.shift || !state.shift.shift_id) return;
  try {
    const r = await apiPost({ action: 'closeShift', shift_id: state.shift.shift_id });
    if (!r || r.status !== 'ok') { toast((r && r.message) || 'НЕ УДАЛОСЬ ЗАКРЫТЬ СМЕНУ', true); return; }
    toast('СМЕНА ЗАКРЫТА');
    closeModal('modal-close-shift');
    closeShiftReturnToOpen = false;
    state.shift = null;
    await startDefaultShift();
  } catch (e) {
    toast('ОШИБКА ЗАКРЫТИЯ СМЕНЫ', true);
  }
});

/* ---------- Выход ---------- */
$('btn-logout').addEventListener('click', () => {
  if (queueTimerId) { clearInterval(queueTimerId); queueTimerId = null; }
  if (outboxTimerId) { clearInterval(outboxTimerId); outboxTimerId = null; }
  localStorage.removeItem('kassa_token');
  state.token = null;
  state.shift = null;
  showScreen('login');
});

/* ============================================================
 *  НАСТРОЙКА ОКОН (размеры очереди, корзины и списка плиток)
 *  Базовый вариант = state.layout === null (тогда CSS работает по умолчанию).
 *  Пользовательские размеры хранятся в localStorage 'kassa_layout':
 *  { queue: 0.15..0.7 (доля высоты раб. области в режиме «Оба»),
 *    cart: 0.2..0.75 (доля ширины кассы, отдаваемая корзине),
 *    tile: 0.85..1.6 (множитель высоты плиток) }
 * ============================================================ */
const WL = {
  KEY: 'kassa_layout',
  DEF: { queue: 0.33, cart: 0.5, tile: 1 },
  LIM: { queue: [0.15, 0.7], cart: [0.2, 0.75], tile: [0.85, 1.6] },
  MIN_PX: { queue: 150, cart: 210, tiles: 260 },
  GAP: { queue: 0.7, cart: 1 }, // rem: высота горизонтального / ширина вертикального разделителя (совпадает с --ws-gap-h / --ws-gap-v)
  NARROW: 900 // px: ниже этой ширины раскладка кассы становится вертикальной (как в @media)
};

function clamp(v, lo, hi) { return Math.min(hi, Math.max(lo, v)); }
function remPx() { return parseFloat(getComputedStyle(document.documentElement).fontSize) || 16; }
function isNarrow() { return window.innerWidth <= WL.NARROW; }
function isBothMode() { return state.mode === 'both'; }
function wsEl() { return $('workspace'); }
function cashierContentEl() { return $('panel-cashier') ? $('panel-cashier').querySelector('.cashier-content') : null; }

function wlLimits() {
  const ws = wsEl();
  const cc = cashierContentEl();
  const rp = remPx();
  const h = (ws && ws.clientHeight) || 0;
  const w = (cc && cc.clientWidth) || 0;
  const hTrack = Math.max(1, h - WL.GAP.queue * rp);
  const wTrack = Math.max(1, w - WL.GAP.cart * rp);
  return {
    queueMin: h ? Math.max(WL.LIM.queue[0], WL.MIN_PX.queue / hTrack) : WL.LIM.queue[0],
    queueMax: h ? Math.min(WL.LIM.queue[1], (hTrack - 240) / hTrack) : WL.LIM.queue[1],
    cartMin: w ? Math.max(WL.LIM.cart[0], WL.MIN_PX.cart / wTrack) : WL.LIM.cart[0],
    cartMax: w ? Math.min(WL.LIM.cart[1], (wTrack - WL.MIN_PX.tiles) / wTrack) : WL.LIM.cart[1]
  };
}

/* ограничения CSS-переменных, применяемых к рабочей области */
function syncWindowLayoutBounds() {
  const ws = wsEl();
  if (!ws) return;
  const L = wlLimits();
  ws.style.setProperty('--queue-fr-min', String(L.queueMin));
  ws.style.setProperty('--queue-fr-max', String(L.queueMax));
  ws.style.setProperty('--queue-fr-m-min', String(L.queueMin));
  ws.style.setProperty('--queue-fr-m-max', String(L.queueMax));
  ws.style.setProperty('--cashier-fr-min', String(L.cartMin));
  ws.style.setProperty('--cashier-fr-max', String(L.cartMax));
}

/* применяет сохранённые размеры к вёрстке (или сбрасывает, если null) */
function applyWindowLayout() {
  const ws = wsEl();
  if (!ws) return;
  const L = state.layout;
  syncWindowLayoutBounds();
  if (!L) {
    ws.style.removeProperty('--queue-fr');
    ws.style.removeProperty('--cashier-fr');
    ws.style.removeProperty('--tile-scale');
    return;
  }
  ws.style.setProperty('--queue-fr', String(L.queue));
  ws.style.setProperty('--cashier-fr', String(L.cart));
  if (typeof L.tile === 'number') ws.style.setProperty('--tile-scale', String(L.tile));
  else ws.style.removeProperty('--tile-scale');
}

function saveWindowLayout() {
  try {
    if (state.layout) localStorage.setItem(WL.KEY, JSON.stringify(state.layout));
    else localStorage.removeItem(WL.KEY);
  } catch (e) { /* localStorage может быть недоступен */ }
}

/* актуальные пропорции для UI настроек (если не заданы — базовые) */
function currentProportions() {
  const L = state.layout;
  return {
    queue: L && typeof L.queue === 'number' ? L.queue : WL.DEF.queue,
    cart: L && typeof L.cart === 'number' ? L.cart : WL.DEF.cart,
    tile: L && typeof L.tile === 'number' ? L.tile : WL.DEF.tile
  };
}

function isDefaultLayout(p) {
  return Math.abs(p.queue - WL.DEF.queue) < 0.004 &&
         Math.abs(p.cart - WL.DEF.cart) < 0.004 &&
         Math.abs(p.tile - WL.DEF.tile) < 0.012;
}

function updateWindowUI() {
  const cur = currentProportions();
  const qr = $('ws-queue-range');
  const cr = $('ws-cart-range');
  const tr = $('ws-tile-range');
  const qv = $('ws-queue-value');
  const cv = $('ws-cart-value');
  const tv = $('ws-tile-value');
  if (qr && qv) {
    qr.value = String(Math.round(cur.queue * 100));
    qv.textContent = Math.round(cur.queue * 100) + '%';
  }
  if (cr && cv) {
    cr.value = String(Math.round(cur.cart * 100));
    cv.textContent = Math.round(cur.cart * 100) + '%';
  }
  if (tr && tv) {
    tr.value = String(Math.round(cur.tile * 100));
    tv.textContent = Math.round(cur.tile * 100) + '%';
  }
}

/* изменение конкретного параметра: сохраняем и применяем */
function setWindowLayoutParam(key, value) {
  const next = currentProportions();
  next[key] = value;
  state.layout = isDefaultLayout(next) ? null : next;
  saveWindowLayout();
  applyWindowLayout();
  updateWindowUI();
}

function commitWindowLayoutFromUI() {
  const q = parseFloat($('ws-queue-range').value) / 100;
  const c = parseFloat($('ws-cart-range').value) / 100;
  const t = parseFloat($('ws-tile-range').value) / 100;
  const next = { queue: q, cart: c, tile: t };
  state.layout = isDefaultLayout(next) ? null : next;
  saveWindowLayout();
  applyWindowLayout();
  updateWindowUI();
}

/* --- плашка с процентом во время перетаскивания --- */
let wlTip = null;
function showDragTip(text, x, y) {
  if (!wlTip) {
    wlTip = el('div', 'ws-drag-tip');
    document.body.appendChild(wlTip);
  }
  wlTip.textContent = text;
  wlTip.style.left = Math.round(x) + 'px';
  wlTip.style.top = Math.round(y) + 'px';
  wlTip.classList.add('show');
}
function hideDragTip() {
  if (wlTip) wlTip.classList.remove('show');
}

/* --- перетаскивание разделителей ---
   Считаем от реального размера трека (без толщины разделителя):
   fr = трек / (контейнер - разделитель), поэтому граница едет ровно за курсором. */
function startSplitterDrag(kind, node, startEvent) {
  const ws = wsEl();
  if (!ws) return;
  if (kind === 'cart' && isNarrow()) return;
  if (kind === 'queue' && !isBothMode()) return;

  const rp = remPx();
  const cc = cashierContentEl();
  const container = kind === 'queue' ? ws : cc;
  if (!container) return;

  const contRect = container.getBoundingClientRect();
  const gapPx = (kind === 'queue' ? WL.GAP.queue : WL.GAP.cart) * rp;
  const trackLen = Math.max(1, (kind === 'queue' ? contRect.height : contRect.width) - gapPx);
  const cur = currentProportions();
  const L = wlLimits();
  const lo = kind === 'queue' ? L.queueMin : L.cartMin;
  const hi = Math.max(lo, kind === 'queue' ? L.queueMax : L.cartMax);
  const startProp = kind === 'queue' ? cur.queue : cur.cart;
  const startCoord = kind === 'queue' ? startEvent.clientY : startEvent.clientX;

  let value = clamp(startProp, lo, hi);
  let moved = false;

  const apply = () => {
    ws.style.setProperty(kind === 'queue' ? '--queue-fr' : '--cashier-fr', String(value));
  };

  const move = (e) => {
    const coord = kind === 'queue' ? e.clientY : e.clientX;
    if (!moved && Math.abs(coord - startCoord) < 2) return;
    moved = true;
    const delta = (coord - startCoord) / trackLen;
    value = clamp(startProp + delta, lo, hi);
    apply();
    const pct = Math.round(value * 100) + '%';
    showDragTip((kind === 'queue' ? 'ОЧЕРЕДЬ ' : 'КОРЗИНА ') + pct, e.clientX, e.clientY);
  };

  const finish = (e) => {
    node.removeEventListener('pointermove', move);
    node.removeEventListener('pointerup', finish);
    node.removeEventListener('pointercancel', finish);
    try { if (e && node.releasePointerCapture && node.hasPointerCapture(e.pointerId)) node.releasePointerCapture(e.pointerId); } catch (err) {}
    document.body.classList.remove('ws-resizing', 'ws-resizing-v');
    document.body.style.cursor = '';
    node.classList.remove('dragging');
    hideDragTip();
    if (!moved) return;
    setWindowLayoutParam(kind, Math.round(value * 100) / 100);
  };

  try { node.setPointerCapture(startEvent.pointerId); } catch (err) {}
  /* крест-курсор на всём экране, чтобы нельзя было промахнуться за пределы ручки */
  document.body.style.cursor = kind === 'queue' ? 'row-resize' : 'col-resize';
  document.body.classList.add('ws-resizing');
  if (kind === 'cart') document.body.classList.add('ws-resizing-v');
  node.classList.add('dragging');
  if (startEvent.cancelable) startEvent.preventDefault();
  node.addEventListener('pointermove', move);
  node.addEventListener('pointerup', finish);
  node.addEventListener('pointercancel', finish);
  showDragTip((kind === 'queue' ? 'ОЧЕРЕДЬ ' : 'КОРЗИНА ') + Math.round(value * 100) + '%', startEvent.clientX, startEvent.clientY);
}

/* двойной клик по ручке — вернуть базовую пропорцию именно этого окна */
function resetSplitterDimension(kind) {
  const cur = currentProportions();
  if (kind === 'queue') setWindowLayoutParam('queue', WL.DEF.queue);
  else setWindowLayoutParam('cart', WL.DEF.cart);
}

function initWindowLayout() {
  /* загруженные пользовательские размеры применяем сразу */
  if (state.layout) applyWindowLayout();

  const sq = $('splitter-queue');
  const sc = $('splitter-cart');
  [ [sq, 'queue'], [sc, 'cart'] ].forEach(([node, kind]) => {
    if (!node) return;
    node.addEventListener('pointerdown', (e) => {
      if (e.button !== undefined && e.button !== 0) return;
      startSplitterDrag(kind, node, e);
    });
    node.addEventListener('dblclick', (e) => {
      e.preventDefault();
      resetSplitterDimension(kind);
    });
    node.addEventListener('keydown', (e) => {
      const step = e.shiftKey ? 0.05 : 0.01;
      const cur = currentProportions();
      const L = wlLimits();
      if (kind === 'queue') {
        if (e.key === 'ArrowUp') { e.preventDefault(); setWindowLayoutParam('queue', clamp(cur.queue - step, L.queueMin, L.queueMax)); }
        if (e.key === 'ArrowDown') { e.preventDefault(); setWindowLayoutParam('queue', clamp(cur.queue + step, L.queueMin, L.queueMax)); }
      } else {
        if (e.key === 'ArrowLeft') { e.preventDefault(); setWindowLayoutParam('cart', clamp(cur.cart - step, L.cartMin, L.cartMax)); }
        if (e.key === 'ArrowRight') { e.preventDefault(); setWindowLayoutParam('cart', clamp(cur.cart + step, L.cartMin, L.cartMax)); }
      }
    });
  });

  /* модалка настроек */
  const modal = $('modal-window-settings');
  const openBtn = $('btn-window-settings');
  if (openBtn && modal) {
    openBtn.addEventListener('click', () => {
      initWindowLayoutUIOnce();
      updateWindowUI();
      openModal('modal-window-settings');
    });
  }
  if (modal) {
    initWindowLayoutUIOnce();
  }
  window.addEventListener('resize', () => {
    if (state.layout) { applyWindowLayout(); }
  });
  /* приложение показывается не сразу (логин) — пересчитываем ограничения и на load */
  window.addEventListener('load', () => { if (state.layout) applyWindowLayout(); });
}

let wlUiReady = false;
function initWindowLayoutUIOnce() {
  if (wlUiReady) return;
  wlUiReady = true;
  const qr = $('ws-queue-range');
  const cr = $('ws-cart-range');
  const tr = $('ws-tile-range');
  if (qr) qr.addEventListener('input', commitWindowLayoutFromUI);
  if (cr) cr.addEventListener('input', commitWindowLayoutFromUI);
  if (tr) tr.addEventListener('input', commitWindowLayoutFromUI);
  const closeBtn = $('ws-close');
  const doneBtn = $('ws-done');
  const resetBtn = $('ws-reset');
  if (closeBtn) closeBtn.addEventListener('click', () => closeModal('modal-window-settings'));
  if (doneBtn) doneBtn.addEventListener('click', () => closeModal('modal-window-settings'));
  if (resetBtn) resetBtn.addEventListener('click', () => {
    state.layout = null;
    saveWindowLayout();
    applyWindowLayout();
    updateWindowUI();
  });
  const modal = $('modal-window-settings');
  if (modal) {
    modal.addEventListener('click', (e) => {
      if (e.target === modal) closeModal('modal-window-settings');
    });
  }
  if ($('ws-close')) $('ws-close').innerHTML = (ICONS.close || '');
}

/* ---------- Старт ---------- */
(async function init() {
  paintIcons();
  initWindowLayout();
  const title = CFG.TITLE || 'КОФЕЙНЯ';
  if ($('login-brand-title')) $('login-brand-title').textContent = title;
  if ($('header-title')) $('header-title').textContent = title;
  document.title = title + ' · Касса';

  const saved = localStorage.getItem('kassa_token');
  if (saved) {
    state.token = saved;
    try { await afterLogin(); return; } catch (e) {}
  }
  showScreen('login');
})();
