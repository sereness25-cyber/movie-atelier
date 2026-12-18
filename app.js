'use strict';
/* ムービーアトリエ: 動画を作る・編集する(すべて端末の中で。外には送らない) */
const $ = s => document.querySelector(s);
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = () => Math.random().toString(36).slice(2, 9) + Date.now().toString(36).slice(-4);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const fmt = t => { t = Math.max(0, t || 0); const m = Math.floor(t / 60), s = t - m * 60; return `${m}:${s < 10 ? '0' : ''}${s.toFixed(1)}`; };
const mk = (w, h) => { const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h)); return c; };
const ease = k => k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2;
const sleep = ms => new Promise(r => setTimeout(r, ms));

/* ---------- 保存(IndexedDB) ---------- */
const DB = (() => {
  let dbP = null;
  const open = () => dbP || (dbP = new Promise((ok, ng) => {
    const r = indexedDB.open('movie-atelier', 1);
    r.onupgradeneeded = () => { const d = r.result; d.createObjectStore('projects', { keyPath: 'id' }); d.createObjectStore('blobs', { keyPath: 'id' }); };
    r.onsuccess = () => ok(r.result); r.onerror = () => ng(r.error);
  }));
  const tx = async (st, mode, f) => { const d = await open(); return new Promise((ok, ng) => { const t = d.transaction(st, mode), s = t.objectStore(st); const r = f(s); t.oncomplete = () => ok(r && r.result); t.onerror = () => ng(t.error); }); };
  return { get: (st, id) => tx(st, 'readonly', s => s.get(id)), put: (st, v) => tx(st, 'readwrite', s => s.put(v)), del: (st, id) => tx(st, 'readwrite', s => s.delete(id)), all: st => tx(st, 'readonly', s => s.getAll()) };
})();

/* ---------- 小さな部品 ---------- */
let toastT, hintT;
const toast = m => { const e = $('#toast'); e.innerHTML = esc(m).replace(/\n/g, '<br>'); e.classList.add('on'); clearTimeout(toastT); toastT = setTimeout(() => e.classList.remove('on'), 2600); };
const hint = m => { const e = $('#hint'); e.textContent = m; e.classList.add('on'); clearTimeout(hintT); hintT = setTimeout(() => e.classList.remove('on'), 2200); };
const busy = (on, m = '') => { $('#busy').classList.toggle('on', on); $('#busyMsg').innerHTML = m; };
const sheet = $('#sheet'), sheetIn = $('#sheetIn'), shade = $('#shade');
let sheetH = {}, sheetClose = null;
const openSheet = (html, h = {}, o = {}) => {
  sheetIn.innerHTML = html; sheetH = h; sheetClose = o.onClose || null;
  sheet.classList.toggle('low', !!o.low); shade.classList.toggle('clear', !!o.low);
  sheet.classList.add('on'); shade.classList.add('on'); sheet.scrollTop = 0;
};
const closeSheet = () => { if (!sheet.classList.contains('on')) return; sheet.classList.remove('on'); shade.classList.remove('on'); sheetH = {}; const f = sheetClose; sheetClose = null; if (f) f(); };
shade.onclick = closeSheet;
sheetIn.addEventListener('click', e => { const b = e.target.closest('[data-a]'); if (b && sheetH[b.dataset.a]) sheetH[b.dataset.a](b.dataset.v, b); });
sheetIn.addEventListener('input', e => { const b = e.target.closest('[data-i]'); if (!b) return; const o = b.parentElement.querySelector('output'); if (o && b.dataset.u !== undefined) o.textContent = fmtVal(b.value, b.dataset.u); if (sheetH[b.dataset.i]) sheetH[b.dataset.i](b.value, b); });
sheetIn.addEventListener('change', e => { const b = e.target.closest('[data-i]'); if (b && sheetH[b.dataset.i + 'End']) sheetH[b.dataset.i + 'End'](b.value, b); });
const fmtVal = (v, u) => u === 's' ? (+v).toFixed(1) + '秒' : u === '%' ? Math.round(v) + '%' : u === 't' ? fmt(+v) : u === 'x' ? (+v).toFixed(2) + '倍' : String(Math.round(v));
const slider = (k, n, v, min, max, step = 1, u = '') => `<label class="sl"><span>${n}</span><input type="range" data-i="${k}" data-u="${u}" min="${min}" max="${max}" step="${step}" value="${v}"><output>${fmtVal(v, u)}</output></label>`;
const chips = (a, list, cur) => `<div class="chips">${list.map(([v, n]) => `<button data-a="${a}" data-v="${v}" class="${String(v) === String(cur) ? 'on' : ''}">${n}</button>`).join('')}</div>`;
const actions = (title, list) => openSheet(`<div class="sh">${esc(title)}</div><div class="list">${list.map((x, i) => `<button data-a="act" data-v="${i}" class="${x.danger ? 'danger' : ''}">${esc(x.n)}${x.sub ? `<small>${esc(x.sub)}</small>` : ''}</button>`).join('')}</div>`, { act: v => { closeSheet(); list[+v].f(); } });
const confirmAsk = (title, yes) => new Promise(ok => openSheet(`<div class="sh">${esc(title)}</div><button class="btn" data-a="y">${esc(yes)}</button><button class="btn sub" data-a="n">やめる</button>`, { y: () => { closeSheet(); ok(true); }, n: () => { closeSheet(); ok(false); } }));
const pickFiles = (inp) => new Promise(ok => { const i = $(inp); i.value = ''; i.onchange = () => ok([...i.files]); i.click(); });

/* ---------- 決まりごと ---------- */
const RATIOS = { '9:16': [720, 1280], '16:9': [1280, 720], '1:1': [960, 960], '4:5': [864, 1080], '3:4': [960, 1280] };
const RATIO_N = [['9:16', '9:16 縦(リール・ショート)'], ['16:9', '16:9 横(YouTube)'], ['1:1', '1:1 正方形'], ['4:5', '4:5 インスタ'], ['3:4', '3:4']];
const FILTERS = [
  ['none', 'なし', {}], ['vivid', 'あざやか', { sat: 0.35, con: 0.12 }], ['retro', 'レトロ', { fade: 0.55, warm: 0.4, sat: -0.2, grain: 0.45, vig: 0.4 }],
  ['film', 'フィルム', { fade: 0.4, grain: 0.6, con: 0.1, warm: 0.15, vig: 0.25 }], ['cinema', 'シネマ', { con: 0.18, sat: -0.12, split: 1, vig: 0.3 }],
  ['soft', 'ふんわり', { bri: 0.06, con: -0.15, fade: 0.4, sat: -0.05 }], ['summer', '夏', { warm: 0.35, sat: 0.25, bri: 0.04 }],
  ['winter', '冬', { warm: -0.45, sat: -0.15, bri: 0.03 }], ['mono', 'モノクロ', { sat: -1, con: 0.2 }], ['sepia', 'セピア', { sepia: 0.85, fade: 0.3, vig: 0.3 }],
  ['neon', 'ネオン', { sat: 0.45, con: 0.25, warm: -0.25, vig: 0.5 }], ['dream', 'ゆめ', { bri: 0.08, con: -0.2, sat: 0.12, fade: 0.3, split: -0.8 }],
];
const FMAP = Object.fromEntries(FILTERS.map(f => [f[0], f[2]]));
const ADJ = [['bri', '明るさ'], ['con', 'コントラスト'], ['sat', 'あざやかさ'], ['warm', '色温度'], ['vig', '周りを暗く'], ['grain', 'ざらざら']];
const TRANS = [['none', 'なし'], ['fade', '黒でつなぐ'], ['white', '白でつなぐ'], ['dissolve', '重ねる'], ['slide', 'スライド'], ['wipe', 'ワイプ'], ['zoom', 'ズーム'], ['pixel', 'ドット']];
const MOTIONS = [['none', 'なし'], ['in', 'ズームイン'], ['out', 'ズームアウト'], ['left', '左へ'], ['right', '右へ'], ['up', '上へ'], ['shake', 'ゆれる']];
const FONTS = [
  ['Zen Maru Gothic', 'まるゴシック', 'jp'], ['M PLUS Rounded 1c', 'まるふと', 'jp'], ['Kiwi Maru', 'キウイ丸', 'jp'], ['Mochiy Pop One', 'ポップ', 'jp'], ['Potta One', 'ぽったり', 'jp'], ['Dela Gothic One', 'ふとじ', 'jp'],
  ['RocknRoll One', 'ロックンロール', 'jp'], ['Reggae One', 'レゲエ', 'jp'], ['Rampart One', '立体', 'jp'], ['Train One', 'トレイン', 'jp'], ['Darumadrop One', 'だるま', 'jp'], ['Hachi Maru Pop', 'まるもじ', 'jp'],
  ['Yomogi', '手書き', 'jp'], ['Yusei Magic', 'マジック', 'jp'], ['Zen Kurenaido', 'えんぴつ細', 'jp'], ['Klee One', 'えんぴつ', 'jp'], ['Stick', 'スティック', 'jp'], ['Kaisei Decol', 'デコール', 'jp'],
  ['Zen Old Mincho', '明朝', 'jp'], ['Shippori Mincho', 'しっぽり明朝', 'jp'],
  ['DotGothic16', 'ドット', 'dot'], ['Press Start 2P', 'PRESS START', 'dot'], ['Silkscreen', 'SILKSCREEN', 'dot'], ['VT323', 'VT323', 'dot'], ['Pixelify Sans', 'Pixelify', 'dot'],
  ['Caveat', 'Caveat', 'en'], ['Pacifico', 'Pacifico', 'en'], ['Dancing Script', 'Dancing', 'en'], ['Lobster', 'Lobster', 'en'], ['Permanent Marker', 'Marker', 'en'], ['Bungee', 'BUNGEE', 'en'], ['Bebas Neue', 'BEBAS', 'en'], ['Righteous', 'Righteous', 'en'], ['Monoton', 'MONOTON', 'en'],
];
const FW = { 'Zen Maru Gothic': 700, 'Klee One': 600, 'Zen Old Mincho': 700, 'Kiwi Maru': 500, 'Kaisei Decol': 700, 'Shippori Mincho': 700, 'M PLUS Rounded 1c': 800, Caveat: 700, 'Dancing Script': 700, 'Pixelify Sans': 500 };
const DOTF = new Set(FONTS.filter(f => f[2] === 'dot').map(f => f[0]));
const TSTYLES = [['plain', 'そのまま'], ['outline', 'ふち'], ['box', '帯'], ['shadow', '影'], ['neon', 'ネオン'], ['pixel', 'ドット'], ['rpg', 'RPGの窓']];
const TANIMS = [['none', 'なし'], ['fade', 'ふわっと'], ['pop', 'ポン'], ['up', '下から'], ['slide', '横から'], ['type', 'タイプ'], ['blink', '点滅'], ['bounce', 'ぴょこぴょこ']];
const COLORS = ['#ffffff', '#17161b', '#ff5a7a', '#ffb35a', '#ffe14a', '#5ad17a', '#4ac7ff', '#6f7bff', '#b88cff', '#ff9ad5'];
const BGS = ['#17161b', '#ffffff', '#ffe1e8', '#fff3c4', '#d8f3e3', '#d6ecff', '#e8defc', 'g:#ff5a7a,#ffb35a', 'g:#6f7bff,#4ac7ff', 'g:#b88cff,#ff9ad5', 'g:#1d2b64,#f8cdda', 'g:#0f2027,#2c5364'];
const TD = 0.6;   // 切りかえの長さ
const FXG = [['game', 'ゲームの画面'], ['gev', 'ゲームの演出'], ['ghud', 'ゲームの表示'], ['rpg', 'RPG風の画面'], ['fg', '格闘ゲーム風の画面'], ['move', '動き'], ['light', '光・色'], ['part', 'つぶつぶ']];
const FXS = [
  ['pixel', 'ドット化', '▦', 'game'], ['nes', 'ファミコン色', '👾', 'game'], ['gb', 'ゲームボーイ', '▩', 'game'], ['crt', 'ブラウン管', '📺', 'game'], ['pxstar', 'ドットの星', '✚', 'game'], ['pxheart', 'ドットのハート', '♥', 'game'],
  ['cga', '4色パソコン', '🖥', 'game'], ['redscr', '赤い画面', '🟥', 'game'], ['lcd', '電子ゲーム', '⌚', 'game'], ['warp', 'ワープ', '🌀', 'game'], ['pxsnow', 'ドットの雪', '❆', 'game'], ['pxghost', 'ドットのおばけ', '👻', 'game'],
  ['coin', 'コイン', '◎', 'gev'], ['lvup', 'レベルアップ', '⬆', 'gev'], ['damage', 'ダメージ', '💥', 'gev'], ['gameover', 'ゲームオーバー', '☠', 'gev'],
  ['stage', 'ステージ開始', '🚩', 'gev'], ['clear', 'ステージクリア', '🏆', 'gev'], ['fight', 'ファイト!', '🥊', 'gev'], ['ko', 'K.O.', '💫', 'gev'], ['hit', 'こうげき', '⚔', 'gev'], ['combo', 'コンボ', '🔥', 'gev'],
  ['itemget', 'アイテムゲット', '🎁', 'gev'], ['encounter', 'バトル開始', '⚡', 'gev'], ['pxboom', 'ドット爆発', '✺', 'gev'],
  ['score', 'スコア', '🕹', 'ghud'], ['life', 'ライフ', '❤', 'ghud'], ['timer', 'タイマー', '⏲', 'ghud'], ['pause', 'ポーズ', '⏸', 'ghud'], ['choice', 'はい/いいえ', '▶', 'ghud'], ['hpbar', 'たいりょく', '▰', 'ghud'],
  ['rpgbattle', 'バトル画面', '⚔', 'rpg'], ['rpgattack', 'こうげき', '🗡', 'rpg'], ['rpglvup', 'レベルアップ', '🎺', 'rpg'], ['rpgstatus', 'つよさ', '📜', 'rpg'], ['rpgtalk', 'はなす', '💬', 'rpg'], ['rpgtreasure', 'たからばこ', '🧰', 'rpg'],
  ['fgselect', 'キャラ選択', '🎮', 'fg'], ['fghud', '対戦画面', '🥋', 'fg'], ['fground', 'ラウンド開始', '🔔', 'fg'], ['fgko', 'K.O.決着', '🏁', 'fg'], ['fgspecial', '必殺技', '🔥', 'fg'], ['fgvs', 'VS画面', '🆚', 'fg'], ['fgperfect', 'パーフェクト', '👑', 'fg'],
  ['pulse', 'ズーム', '⦿', 'move'], ['shake', 'ゆれ', '〰', 'move'], ['glitch', 'グリッチ', '▚', 'move'], ['rgb', '色ずれ', '◫', 'move'], ['mirror', '左右対称', '⧓', 'move'],
  ['flash', 'フラッシュ', '✷', 'light'], ['blur', 'ぼかし', '◌', 'light'], ['vhs', 'ビデオ風', '▤', 'light'], ['oldfilm', '古い映画', '🎞', 'light'], ['leak', '光もれ', '☼', 'light'], ['bokeh', '光の玉', '◍', 'light'], ['rainbow', 'にじ色', '🌈', 'light'], ['mono', '白黒', '◐', 'light'], ['nega', 'ネガ', '◑', 'light'],
  ['sparkle', 'キラキラ', '✦', 'part'], ['heart', 'ハート', '♡', 'part'], ['snow', '雪', '❄', 'part'], ['rain', '雨', '☂', 'part'], ['confetti', '紙ふぶき', '🎉', 'part'],
];
const FXN = Object.fromEntries(FXS.map(f => [f[0], f[1]]));
const TPL = [
  ['rpg', 'RPGメッセージ', { font: 'DotGothic16', color: '#ffffff', st: 'rpg', bg: '#17161b', an: 'type', y: 0.82, size: 0.055 }],
  ['lv', 'レベルアップ', { font: 'Press Start 2P', color: '#ffe14a', st: 'pixel', bg: '#17161b', an: 'bounce' }],
  ['press', 'PRESS START', { font: 'Press Start 2P', color: '#ffffff', st: 'pixel', bg: '#17161b', an: 'blink' }],
  ['dotjp', 'ドット文字', { font: 'DotGothic16', color: '#ffffff', st: 'pixel', bg: '#ff5a7a', an: 'pop' }],
  ['dotsky', 'ドット水色', { font: 'DotGothic16', color: '#4ac7ff', st: 'pixel', bg: '#ffffff', an: 'up' }],
  ['pop', 'ポップ', { font: 'Mochiy Pop One', color: '#ffffff', st: 'outline', bg: '#ff5a7a', an: 'pop' }],
  ['simple', 'シンプル', { font: 'Zen Maru Gothic', color: '#ffffff', st: 'shadow', an: 'fade' }],
  ['sub', '字幕', { font: 'Zen Maru Gothic', color: '#ffffff', st: 'box', bg: '#17161b', an: 'fade', y: 0.86, size: 0.055 }],
  ['neon', 'ネオン', { font: 'Dela Gothic One', color: '#4ac7ff', st: 'neon', an: 'fade' }],
  ['hand', '手書き', { font: 'Yomogi', color: '#17161b', st: 'box', bg: '#ffffff', an: 'up' }],
  ['bold', 'ふとじ帯', { font: 'Dela Gothic One', color: '#17161b', st: 'box', bg: '#ffe14a', an: 'slide' }],
  ['elegant', 'エレガント', { font: 'Zen Old Mincho', color: '#ffffff', st: 'shadow', an: 'fade' }],
  ['type', 'タイプ', { font: 'Klee One', color: '#ffffff', st: 'outline', bg: '#17161b', an: 'type' }],
  ['cute', 'かわいい', { font: 'Mochiy Pop One', color: '#ff9ad5', st: 'outline', bg: '#ffffff', an: 'pop' }],
  ['eng', 'English', { font: 'Pacifico', color: '#ffffff', st: 'shadow', an: 'up' }],
  ['rock', 'ロック', { font: 'RocknRoll One', color: '#ffe14a', st: 'outline', bg: '#17161b', an: 'pop' }],
  ['round', 'まるもじ', { font: 'Hachi Maru Pop', color: '#ff5a7a', st: 'box', bg: '#ffffff', an: 'bounce' }],
  ['3d', '立体', { font: 'Rampart One', color: '#ffffff', st: 'shadow', an: 'pop' }],
  ['marker', 'マジック', { font: 'Yusei Magic', color: '#ffffff', st: 'outline', bg: '#6f7bff', an: 'up' }],
  ['retroen', 'Retro', { font: 'Monoton', color: '#ff9ad5', st: 'neon', an: 'fade' }],
];

/* ---------- 作品 ---------- */
let P = null;   // いまの作品
const S = { sel: null, pps: 50, hist: [], hi: -1, expQ: 720 };
const clipDur = c => c.k === 'v' ? Math.max(0.1, (c.out - c.in) / c.speed) : c.dur;
const segs = () => { let s = 0; return P.clips.map((c, i) => { const d = clipDur(c), o = { c, i, s, e: s + d }; s += d; return o; }); };
const total = () => { const sg = segs(); const ce = sg.length ? sg[sg.length - 1].e : 0; return ce || Math.max(0, ...P.texts.map(t => t.s + t.d)); };
const segAt = t => { const sg = segs(); if (!sg.length) return null; for (const g of sg) if (t < g.e) return g; return sg[sg.length - 1]; };
const findSel = () => { const s = S.sel; if (!s || !P) return null; const arr = s.k === 'c' ? P.clips : s.k === 't' ? P.texts : s.k === 'f' ? P.fxs : P.auds; return arr.find(x => x.id === s.id) || null; };
const newClip = o => ({ id: uid(), k: 'v', b: null, in: 0, out: 0, src: 0, speed: 1, vol: 1, dur: 3, fit: 'cover', bg: 'blur', filter: 'none', adj: {}, mo: 'none', tr: 'none', rot: 0, flip: false, th: [], tw: 1, aw: 16, ah: 9, color: '#17161b', ...o });

/* 元にもどす */
const commit = () => { S.hist = S.hist.slice(0, S.hi + 1); S.hist.push(JSON.stringify(P)); if (S.hist.length > 50) S.hist.shift(); S.hi = S.hist.length - 1; updUndo(); saveSoon(); };
const updUndo = () => { $('#undo').disabled = S.hi <= 0; $('#redo').disabled = S.hi >= S.hist.length - 1; };
const restore = async j => { pause(); P = JSON.parse(j); P.fxs = P.fxs || []; await ensureMedia(); if (!findSel()) S.sel = null; refresh(); saveSoon(); };
$('#undo').onclick = () => { if (S.hi > 0) { S.hi--; restore(S.hist[S.hi]); updUndo(); } };
$('#redo').onclick = () => { if (S.hi < S.hist.length - 1) { S.hi++; restore(S.hist[S.hi]); updUndo(); } };

let saveT = 0;
const saveSoon = () => { clearTimeout(saveT); saveT = setTimeout(saveNow, 700); };
const saveNow = async () => {
  clearTimeout(saveT); if (!P) return;
  P.updated = Date.now();
  try { const k = 240 / Math.max(out.width, out.height), t = mk(out.width * k, out.height * k); t.getContext('2d').drawImage(out, 0, 0, t.width, t.height); P.thumb = t.toDataURL('image/jpeg', 0.7); } catch { }
  P.len = total();
  await DB.put('projects', JSON.parse(JSON.stringify(P)));
};

/* ---------- 素材(動画・写真・音) ---------- */
const URLS = new Map();   // blobId -> url
const IMGS = new Map();   // blobId -> 画像
const VIDS = new Map();   // clipId -> <video>
const AUDS = new Map();   // audId -> <audio>
const media = $('#editor').appendChild(Object.assign(document.createElement('div'), { style: 'position:absolute;width:1px;height:1px;overflow:hidden;opacity:0;pointer-events:none;left:0;top:0' }));
const urlOf = async b => { if (URLS.has(b)) return URLS.get(b); const r = await DB.get('blobs', b); if (!r) return null; const u = URL.createObjectURL(r.blob); URLS.set(b, u); return u; };
const saveBlob = async blob => { const id = uid(); await DB.put('blobs', { id, blob }); URLS.set(id, URL.createObjectURL(blob)); return id; };
const loadImg = async b => { if (IMGS.has(b)) return IMGS.get(b); const u = await urlOf(b); if (!u) return null; const im = new Image(); im.src = u; try { await im.decode(); } catch { return null; } IMGS.set(b, im); return im; };
const vidOf = c => {
  let v = VIDS.get(c.id);
  if (!v) {
    v = document.createElement('video'); v.playsInline = true; v.setAttribute('playsinline', ''); v.preload = 'auto'; v.crossOrigin = 'anonymous';
    v.src = URLS.get(c.b) || ''; media.appendChild(v); VIDS.set(c.id, v);
    v.addEventListener('seeked', () => { E.dirty = true; });
    v.addEventListener('loadeddata', () => { E.dirty = true; });
    hookAudio(v, 'c:' + c.id);
  }
  return v;
};
const audOf = a => {
  let el = AUDS.get(a.id);
  if (!el) { el = document.createElement('audio'); el.preload = 'auto'; el.src = URLS.get(a.b) || ''; media.appendChild(el); AUDS.set(a.id, el); hookAudio(el, 'a:' + a.id); }
  return el;
};
const ensureMedia = async () => {
  for (const c of P.clips) { if (c.b) await urlOf(c.b); if (c.k === 'i') await loadImg(c.b); if (c.pop) { await loadImg(c.pop.fg); await loadImg(c.pop.bg); } }
  for (const a of P.auds) await urlOf(a.b);
  for (const c of P.clips) if (c.k === 'v') { const v = vidOf(c); if (!v.src) v.src = URLS.get(c.b); }
  for (const a of P.auds) audOf(a);
  // 使わなくなったものを片づける
  for (const [id, v] of VIDS) if (!P.clips.some(c => c.id === id)) { v.pause(); v.remove(); VIDS.delete(id); }
  for (const [id, el] of AUDS) if (!P.auds.some(a => a.id === id)) { el.pause(); el.remove(); AUDS.delete(id); }
};

/* 音の通り道(WebAudio): 音量・フェード・書き出し用 */
const AU = { ctx: null, master: null, mon: null, dest: null, gains: new Map(), pending: [] };
const hookAudio = (el, key) => { if (AU.ctx) connectEl(el, key); else AU.pending.push([el, key]); };
const connectEl = (el, key) => { try { const s = AU.ctx.createMediaElementSource(el), g = AU.ctx.createGain(); g.gain.value = 0; s.connect(g); g.connect(AU.master); AU.gains.set(key, g); } catch (e) { console.warn(e); } };
const ensureAudio = () => {
  if (AU.ctx) { if (AU.ctx.state === 'suspended') AU.ctx.resume(); return; }
  try {
    AU.ctx = new (window.AudioContext || window.webkitAudioContext)();
    AU.master = AU.ctx.createGain(); AU.mon = AU.ctx.createGain(); AU.master.connect(AU.mon); AU.mon.connect(AU.ctx.destination);
    if (AU.ctx.createMediaStreamDestination) { AU.dest = AU.ctx.createMediaStreamDestination(); AU.master.connect(AU.dest); }
    AU.pending.forEach(([el, k]) => connectEl(el, k)); AU.pending = [];
  } catch (e) { console.warn(e); AU.ctx = null; }
};
const setGain = (key, v) => { const g = AU.gains.get(key); if (g) g.gain.value = Math.max(0, v); };
// iPhone は、指でさわった時にしか音を出せないので、その時にまとめて「起こす」
const unlockMedia = () => { for (const el of [...VIDS.values(), ...AUDS.values()]) { if (el.dataset.ok) continue; el.dataset.ok = '1'; const p = el.play(); if (p && p.then) p.then(() => { if (!E.playing) el.pause(); }).catch(() => { delete el.dataset.ok; }); } };

/* ---------- 描く(WebGL で色を整える) ---------- */
const out = $('#out'), octx = out.getContext('2d');
const base = mk(2, 2), bctx = base.getContext('2d');
const held = mk(2, 2), hctx = held.getContext('2d');
const tmp = mk(2, 2), tctx = tmp.getContext('2d');
const tiny = mk(18, 32), yctx = tiny.getContext('2d');
const glc = mk(2, 2);
const GL = (() => {
  const gl = glc.getContext('webgl', { premultipliedAlpha: true, alpha: true, preserveDrawingBuffer: true, antialias: false });
  if (!gl) return null;
  const vs = `attribute vec2 p;uniform vec4 r;uniform vec2 res;varying vec2 uv;void main(){vec2 q=r.xy+p*r.zw;vec2 c=q/res*2.0-1.0;gl_Position=vec4(c.x,-c.y,0.0,1.0);uv=p;}`;
  const fs = `precision highp float;varying vec2 uv;uniform sampler2D t;uniform vec2 res;uniform float rot,flip,a,bri,con,sat,warm,vig,grain,fade,sepia,split,seed;
void main(){vec2 s=uv;if(flip>0.5)s.x=1.0-s.x;
if(rot>2.5)s=vec2(1.0-s.y,s.x);else if(rot>1.5)s=vec2(1.0-s.x,1.0-s.y);else if(rot>0.5)s=vec2(s.y,1.0-s.x);
vec4 tx=texture2D(t,s);vec3 c=tx.rgb;
c+=bri;c=(c-0.5)*(1.0+con)+0.5;float l=dot(c,vec3(0.299,0.587,0.114));c=mix(vec3(l),c,1.0+sat);
c.r+=warm*0.08;c.b-=warm*0.08;c.g+=warm*0.01;
vec3 sp=vec3(dot(c,vec3(0.393,0.769,0.189)),dot(c,vec3(0.349,0.686,0.168)),dot(c,vec3(0.272,0.534,0.131)));c=mix(c,sp,sepia);
l=dot(c,vec3(0.299,0.587,0.114));c+=mix(vec3(-0.03,0.015,0.05),vec3(0.05,0.02,-0.04),smoothstep(0.2,0.8,l))*split;
c=c*(1.0-fade*0.22)+fade*0.1;
vec2 f=gl_FragCoord.xy/res;float d=distance(f,vec2(0.5));c*=1.0-vig*smoothstep(0.3,0.85,d);
float n=fract(sin(dot(gl_FragCoord.xy+seed,vec2(12.9898,78.233)))*43758.5453);c+=(n-0.5)*grain*0.16;
gl_FragColor=vec4(clamp(c,0.0,1.0)*a*tx.a,a*tx.a);}`;
  const sh = (ty, src) => { const s = gl.createShader(ty); gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s)); return s; };
  const pr = gl.createProgram(); gl.attachShader(pr, sh(gl.VERTEX_SHADER, vs)); gl.attachShader(pr, sh(gl.FRAGMENT_SHADER, fs)); gl.linkProgram(pr); if (!gl.getProgramParameter(pr, gl.LINK_STATUS)) { console.warn(gl.getProgramInfoLog(pr)); return null; } gl.useProgram(pr);
  const buf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, buf); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW);
  const lp = gl.getAttribLocation(pr, 'p'); gl.enableVertexAttribArray(lp); gl.vertexAttribPointer(lp, 2, gl.FLOAT, false, 0, 0);
  const tex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, tex);
  [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T].forEach(k => gl.texParameteri(gl.TEXTURE_2D, k, gl.CLAMP_TO_EDGE));
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  const U = {}; ['r', 'res', 'rot', 'flip', 'a', 'bri', 'con', 'sat', 'warm', 'vig', 'grain', 'fade', 'sepia', 'split', 'seed'].forEach(k => U[k] = gl.getUniformLocation(pr, k));
  return { gl, U };
})() || null;
const looks = c => {
  const f = FMAP[c.filter] || {}, a = c.adj || {}, g = (k, d = 0) => (f[k] || 0) + d;
  return { bri: g('bri', (a.bri || 0) / 100 * 0.3), con: g('con', (a.con || 0) / 100 * 0.5), sat: g('sat', (a.sat || 0) / 100), warm: g('warm', (a.warm || 0) / 100), vig: g('vig', Math.max(0, a.vig || 0) / 100), grain: g('grain', Math.max(0, a.grain || 0) / 100), fade: g('fade'), sepia: g('sepia'), split: g('split') };
};
// src を (x,y,w,h) に、色を整えて glc に描く
const glDraw = (src, W, H, rect, c, alpha = 1) => {
  if (glc.width !== W || glc.height !== H) { glc.width = W; glc.height = H; }
  if (!GL) return false;
  const { gl, U } = GL, L = looks(c);
  gl.viewport(0, 0, W, H); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
  try { gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src); } catch (e) { return false; }
  gl.uniform4f(U.r, rect.x, rect.y, rect.w, rect.h); gl.uniform2f(U.res, W, H);
  gl.uniform1f(U.rot, ((c.rot || 0) / 90) % 4); gl.uniform1f(U.flip, c.flip ? 1 : 0); gl.uniform1f(U.a, alpha);
  for (const k of ['bri', 'con', 'sat', 'warm', 'vig', 'grain', 'fade', 'sepia', 'split']) gl.uniform1f(U[k], L[k]);
  gl.uniform1f(U.seed, (performance.now() % 1000) / 10);
  gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  return true;
};
const srcOf = c => {
  if (c.k === 'v') { const v = VIDS.get(c.id); return v && v.readyState >= 2 && v.videoWidth ? { el: v, w: v.videoWidth, h: v.videoHeight } : null; }
  if (c.k === 'i') { const im = IMGS.get(c.b); return im ? { el: im, w: im.naturalWidth, h: im.naturalHeight } : null; }
  return null;
};
const fillBg = (ctx, W, H, col) => {
  if (String(col).startsWith('g:')) { const [a, b] = col.slice(2).split(','), g = ctx.createLinearGradient(0, 0, W, H); g.addColorStop(0, a); g.addColorStop(1, b); ctx.fillStyle = g; } else ctx.fillStyle = col;
  ctx.fillRect(0, 0, W, H);
};
// 1つのクリップの絵を ctx に(切りかえの動きもここで)
const drawClip = (ctx, g, t, W, H, extra = {}) => {
  const c = g.c, lt = t - g.s, d = g.e - g.s;
  ctx.fillStyle = '#000'; ctx.fillRect(0, 0, W, H);
  if (c.k === 'c') { fillBg(ctx, W, H, c.color); return true; }
  let s = srcOf(c); if (!s) return false;
  if (c.k === 'i' && c.flow && c.flow.st && c.flow.st.length) { const fc = flowFrame(c, s.el, lt); if (fc) s = { el: fc, w: s.w, h: s.h }; }
  const pop = c.k === 'i' && c.pop && IMGS.get(c.pop.fg) && IMGS.get(c.pop.bg);
  const rw = (c.rot || 0) % 180 ? s.h : s.w, rh = (c.rot || 0) % 180 ? s.w : s.h;
  let k = c.fit === 'contain' ? Math.min(W / rw, H / rh) : Math.max(W / rw, H / rh), dx = 0, dy = 0;
  const p = clamp(lt / d, 0, 1);
  if (pop) { /* 飛び出す写真は自分で動かす */ }
  else if (c.mo === 'in') k *= 1 + 0.15 * p; else if (c.mo === 'out') k *= 1.15 - 0.15 * p;
  else if (c.mo === 'left' || c.mo === 'right' || c.mo === 'up') { k *= 1.14; const m = (c.mo === 'left' ? 1 : -1) * (p - 0.5); if (c.mo === 'up') dy = (0.5 - p) * rh * k * 0.1; else dx = m * rw * k * 0.1; }
  else if (c.mo === 'shake') { k *= 1.06; dx = Math.sin(lt * 21) * W * 0.012; dy = Math.cos(lt * 17) * H * 0.01; }
  if (extra.zoom) k *= extra.zoom;
  const w = rw * k, h = rh * k, rect = { x: (W - w) / 2 + dx, y: (H - h) / 2 + dy, w, h };
  if (c.fit === 'contain') {
    if (c.bg === 'blur') { yctx.drawImage(s.el, 0, 0, tiny.width, tiny.height); ctx.save(); ctx.imageSmoothingQuality = 'high'; ctx.drawImage(tiny, -W * 0.05, -H * 0.05, W * 1.1, H * 1.1); ctx.fillStyle = 'rgba(0,0,0,.25)'; ctx.fillRect(0, 0, W, H); ctx.restore(); }
    else fillBg(ctx, W, H, c.bg === 'white' ? '#fff' : c.bg === 'black' ? '#000' : c.bg);
  }
  if (pop) { drawPop(ctx, c, rect, W, H, p, lt); return true; }
  if (glDraw(s.el, W, H, rect, c)) ctx.drawImage(glc, 0, 0);
  else { ctx.save(); ctx.translate(rect.x + w / 2, rect.y + h / 2); ctx.rotate((c.rot || 0) * Math.PI / 180); if (c.flip) ctx.scale(-1, 1); const ow = (c.rot || 0) % 180 ? h : w, oh = (c.rot || 0) % 180 ? w : h; ctx.drawImage(s.el, -ow / 2, -oh / 2, ow, oh); ctx.restore(); }
  return true;
};

/* 文字 */
const TBOX = new Map();   // id -> 画面での四角(キャンバス座標)
const fontOf = (T, px) => `${FW[T.font] || 400} ${px}px "${T.font}", ${DOTF.has(T.font) ? '"DotGothic16", ' : ''}"Zen Maru Gothic", sans-serif`;
/* ドットの文字: 小さく描いて、くっきりさせてから大きくする */
const PXC = new Map();
const pxRender = (T, str, px, tri, minW = 0) => {
  const key = [T.font, T.color, T.bg, T.st, px, str, T.text, tri, minW].join('|'); const hit = PXC.get(key); if (hit) return hit;
  const q = Math.max(1, Math.round(px / 16)), fs = Math.max(8, Math.round(px / q)), rpg = T.st === 'rpg';
  const mc = mk(4, 4).getContext('2d'); mc.font = fontOf(T, fs);
  const full = String(T.text || ' ').split('\n'), lines = str.split('\n'), lh = Math.round(fs * 1.3), ws = full.map(l => Math.ceil(mc.measureText(l || ' ').width));
  const bw = Math.max(...ws, fs, rpg ? Math.round(minW / q) - Math.round(fs * 0.9) * 2 - fs : 0), px0 = rpg ? Math.round(fs * 0.9) : 2, py0 = rpg ? Math.round(fs * 0.7) : 2;
  const W = bw + px0 * 2 + (rpg ? fs : 0), H = lh * full.length + py0 * 2, c = mk(W, H), x = c.getContext('2d');
  x.font = fontOf(T, fs); x.textBaseline = 'middle'; x.fillStyle = '#fff';
  lines.forEach((l, i) => x.fillText(l, rpg ? px0 : px0 + (bw - ws[i]) / 2, py0 + lh * (i + 0.5) + 0.5));
  const d = x.getImageData(0, 0, W, H), a = d.data, m = new Uint8Array(W * H); for (let i = 0; i < m.length; i++) m[i] = a[i * 4 + 3] > 100 ? 1 : 0;
  const hx = h => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)], fg = hx(T.color.length === 7 ? T.color : '#ffffff'), bg = hx((T.bg || '#17161b').length === 7 ? T.bg : '#17161b');
  const set = (i, col, al = 255) => { a[i * 4] = col[0]; a[i * 4 + 1] = col[1]; a[i * 4 + 2] = col[2]; a[i * 4 + 3] = al; };
  for (let i = 0; i < m.length; i++) a[i * 4 + 3] = 0;
  if (rpg) {   // メッセージの窓
    const wh = [255, 255, 255];
    for (let y = 0; y < H; y++) for (let xx = 0; xx < W; xx++) { const e = Math.min(xx, y, W - 1 - xx, H - 1 - y), cor = (xx < 2 || xx > W - 3) && (y < 2 || y > H - 3); if (cor && e < 1) continue; set(y * W + xx, e === 1 || e === 3 ? wh : bg); }
    if (tri) { const tx = W - px0 - 2, ty = H - py0 + 1; for (let r = 0; r < 4; r++) for (let k = -3 + r; k <= 3 - r; k++) { const yy = ty - 4 + r; if (yy > 0 && yy < H) set(yy * W + tx + k, wh); } }
  } else for (let y = 0; y < H; y++) for (let xx = 0; xx < W; xx++) { if (m[y * W + xx]) continue; let n = 0; for (let dy = -1; dy <= 1 && !n; dy++) for (let dx = -1; dx <= 1; dx++) { const yy = y + dy, x2 = xx + dx; if (yy >= 0 && yy < H && x2 >= 0 && x2 < W && m[yy * W + x2]) { n = 1; break; } } if (n) set(y * W + xx, bg); else if (y > 0 && xx > 0 && m[(y - 1) * W + xx - 1]) set(y * W + xx, bg); }
  for (let i = 0; i < m.length; i++) if (m[i]) set(i, fg);
  x.putImageData(d, 0, 0);
  const r = { c, q }; if (PXC.size > 300) PXC.clear(); PXC.set(key, r); return r;
};
const FREQ = new Set();
const needFont = (T, px) => { const k = T.font + '|' + (T.text || ''); if (FREQ.has(k)) return; FREQ.add(k); if (document.fonts) document.fonts.load(fontOf(T, 32), (T.text || '') + 'Aa').then(() => { PXC.clear(); E.dirty = true; }).catch(() => { }); };
const drawText = (ctx, T, t, W, H) => {
  needFont(T);
  const lt = t - T.s, rem = T.s + T.d - t, ia = 0.45, oa = 0.3;
  let a = 1, sc = 1, dx = 0, dy = 0, str = T.text || '';
  const px = Math.round(T.size * W);
  if (T.an !== 'none') {
    const k = clamp(lt / ia, 0, 1), e = ease(k);
    if (T.an === 'fade') a = e;
    else if (T.an === 'pop') { sc = k < 1 ? 0.3 + 0.7 * (1 + 2.2 * Math.pow(k - 1, 3) + 1.2 * Math.pow(k - 1, 2)) : 1; a = Math.min(1, k * 3); }
    else if (T.an === 'up') { dy = (1 - e) * px * 1.2; a = e; }
    else if (T.an === 'slide') { dx = -(1 - e) * W * 0.4; a = e; }
    else if (T.an === 'type') { const n = [...str].length, sh = Math.floor(n * clamp(lt / Math.min(1.6, n * 0.08), 0, 1)); str = [...str].slice(0, sh).join(''); }
    else if (T.an === 'blink') { if (Math.floor(lt * 2.4) % 2) a = 0; }
    else if (T.an === 'bounce') { dy = -Math.abs(Math.sin(lt * 5.5)) * px * 0.3; if (lt < 0.2) a = lt / 0.2; }
    if (rem < oa) a *= clamp(rem / oa, 0, 1);
  }
  if (T.st === 'pixel' || T.st === 'rpg') {
    const typed = T.an !== 'type' || str.length >= String(T.text || '').length, r = pxRender(T, str, px, T.st === 'rpg' && typed && Math.floor(lt * 2.5) % 2 === 0, W * 0.86), w = r.c.width * r.q, h = r.c.height * r.q, cx = T.x * W, cy = T.y * H;
    TBOX.set(T.id, { x: cx - w / 2, y: cy - h / 2, w, h, cx, cy, rot: T.rot || 0 });
    ctx.save(); ctx.globalAlpha = a; ctx.translate(Math.round(cx + dx), Math.round(cy + dy)); ctx.rotate((T.rot || 0) * Math.PI / 180); ctx.scale(sc, sc); ctx.imageSmoothingEnabled = false; ctx.drawImage(r.c, Math.round(-w / 2), Math.round(-h / 2), w, h); ctx.restore(); return;
  }
  ctx.save(); ctx.globalAlpha = a; ctx.font = fontOf(T, px); ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  const full = String(T.text || ' ').split('\n'), lines = str.split('\n'), lh = px * 1.25;
  const ws = full.map(l => ctx.measureText(l || ' ').width), bw = Math.max(...ws, px * 0.5), bh = lh * full.length;
  const cx = T.x * W, cy = T.y * H;
  TBOX.set(T.id, { x: cx - bw / 2 - px * 0.3, y: cy - bh / 2 - px * 0.2, w: bw + px * 0.6, h: bh + px * 0.4, cx, cy, rot: T.rot || 0 });
  ctx.translate(cx + dx, cy + dy); ctx.rotate((T.rot || 0) * Math.PI / 180); ctx.scale(sc, sc);
  if (T.st === 'box') { const pd = px * 0.35; ctx.fillStyle = T.bg || 'rgba(0,0,0,.6)'; const r = Math.min(px * 0.4, 18); ctx.beginPath(); ctx.roundRect ? ctx.roundRect(-bw / 2 - pd, -bh / 2 - pd * 0.6, bw + pd * 2, bh + pd * 1.2, r) : ctx.rect(-bw / 2 - pd, -bh / 2 - pd * 0.6, bw + pd * 2, bh + pd * 1.2); ctx.fill(); }
  lines.forEach((l, i) => {
    const y = -bh / 2 + lh * (i + 0.5);
    if (T.st === 'outline') { ctx.lineJoin = 'round'; ctx.lineWidth = px * 0.2; ctx.strokeStyle = T.bg || '#17161b'; ctx.strokeText(l, 0, y); }
    if (T.st === 'shadow') { ctx.shadowColor = 'rgba(0,0,0,.6)'; ctx.shadowBlur = px * 0.25; ctx.shadowOffsetY = px * 0.06; }
    if (T.st === 'neon') { ctx.shadowColor = T.color; ctx.shadowBlur = px * 0.6; ctx.fillStyle = T.color; ctx.fillText(l, 0, y); ctx.shadowBlur = px * 0.25; ctx.fillStyle = '#fff'; ctx.fillText(l, 0, y); ctx.shadowBlur = 0; return; }
    ctx.fillStyle = T.color; ctx.fillText(l, 0, y); ctx.shadowColor = 'transparent';
  });
  ctx.restore();
};

/* エフェクト(時間で区切って、画面全体にかける) */
const tmp2 = mk(2, 2), t2 = tmp2.getContext('2d'), small = mk(2, 2), sctx = small.getContext('2d');
const rnd = n => { const x = Math.sin(n * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); };
const rgbSplit = (W, H, dx) => {   // tmp にある絵を、赤・緑・青にずらして out へ
  if (tmp2.width !== W || tmp2.height !== H) { tmp2.width = W; tmp2.height = H; }
  octx.save(); octx.fillStyle = '#000'; octx.fillRect(0, 0, W, H); octx.globalCompositeOperation = 'lighter';
  for (const [col, o] of [['#f00', -dx], ['#0f0', 0], ['#00f', dx]]) { t2.globalCompositeOperation = 'source-over'; t2.drawImage(tmp, 0, 0); t2.globalCompositeOperation = 'multiply'; t2.fillStyle = col; t2.fillRect(0, 0, W, H); octx.drawImage(tmp2, o, 0); }
  octx.restore();
};
const star = (ctx, x, y, r) => { ctx.beginPath(); for (let i = 0; i < 8; i++) { const a = i * Math.PI / 4, q = i % 2 ? r * 0.22 : r; ctx.lineTo(x + Math.cos(a) * q, y + Math.sin(a) * q); } ctx.closePath(); ctx.fill(); };
const heart = (ctx, x, y, r) => { ctx.beginPath(); ctx.moveTo(x, y + r * 0.35); ctx.bezierCurveTo(x - r * 1.2, y - r * 0.5, x - r * 0.4, y - r * 1.2, x, y - r * 0.45); ctx.bezierCurveTo(x + r * 0.4, y - r * 1.2, x + r * 1.2, y - r * 0.5, x, y + r * 0.35); ctx.fill(); };
const pixelate = (W, H, n) => {   // tmp → out を、横 n マスのドットに
  const w = Math.max(4, Math.round(n)), h = Math.max(4, Math.round(n * H / W)); if (small.width !== w || small.height !== h) { small.width = w; small.height = h; }
  sctx.imageSmoothingEnabled = true; sctx.drawImage(tmp, 0, 0, w, h); return { w, h };
};
const upDraw = () => { octx.save(); octx.imageSmoothingEnabled = false; octx.drawImage(small, 0, 0, out.width, out.height); octx.restore(); };
const GBP = [[15, 56, 15], [48, 98, 48], [139, 172, 15], [155, 188, 15]], BAYER = [0, 2, 3, 1];
const SPR = {   // ドットの絵
  heart: ['.XX.XX.', 'XXXXXXX', 'XXXXXXX', '.XXXXX.', '..XXX..', '...X...'],
  star: ['...X...', '...X...', '.XXXXX.', 'XXXXXXX', '.XXXXX.', '.XX.XX.', 'X.....X'],
  ghost: ['..XXXX..', '.XXXXXX.', 'XWKXXWKX', 'XWWXXWWX', 'XXXXXXXX', 'XXXXXXXX', 'XXXXXXXX', 'X.XX.XX.'],
  chest: ['.OOOOOO.', 'OYYYYYYO', 'OOOOOOOO', 'OYYWWYYO', 'OYYWWYYO', 'OYYYYYYO', 'OOOOOOOO'],
  coin: ['.OOOO.', 'OYYYYO', 'OYWYYO', 'OYWYYO', 'OYYYYO', 'OYYYYO', '.OOOO.'],
};
const sprite = (ctx, rows, x, y, b, col, sx = 1) => { const pal = { X: col, O: '#7a4a00', Y: '#ffd23a', W: '#fff8c0', K: '#111' }; rows.forEach((r, j) => [...r].forEach((ch, i) => { if (ch === '.') return; ctx.fillStyle = pal[ch] || col; const cx = (i - (r.length - 1) / 2) * sx; ctx.fillRect(Math.round(x + cx * b - b * Math.abs(sx) / 2), Math.round(y + (j - rows.length / 2) * b), Math.ceil(b * Math.abs(sx)) + 0.5, b); })); };
const bigWord = (W, H, word, color, lt, k, y = 0.45) => { const T = { id: 'fxw', text: word, font: 'Press Start 2P', color, bg: '#17161b', st: 'pixel', an: 'none', x: 0.5, y, size: Math.min(0.09, 0.9 / word.length), s: 0, d: 99, rot: 0 }; drawText(octx, T, 1, W, H); TBOX.delete('fxw'); };
const pw = (W, H, text, color, x, y, size, font = 'Press Start 2P', st = 'pixel') => { const T = { id: 'fxw', text, font, color, bg: '#17161b', st, an: 'none', x, y, size, s: 0, d: 99, rot: 0 }; drawText(octx, T, 1, W, H); TBOX.delete('fxw'); };
const popWord = (W, H, word, color, lt, y = 0.45, size) => { const pop = Math.min(1, lt / 0.2), z = pop < 1 ? 0.3 + pop * 0.9 : 1.2 - Math.min(0.2, (lt - 0.2) * 1.5); octx.save(); octx.translate(W / 2, H * y); octx.scale(z, z); octx.translate(-W / 2, -H * y); pw(W, H, word, color, 0.5, y, size || Math.min(0.1, 0.9 / word.length)); octx.restore(); };
const palMap = (W, H, n, fn) => { const { w, h } = pixelate(W, H, n), id = sctx.getImageData(0, 0, w, h), a = id.data; for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = (y * w + x) * 4, c = fn(a[i], a[i + 1], a[i + 2], (BAYER[(y % 2) * 2 + x % 2] / 4 - 0.375)); a[i] = c[0]; a[i + 1] = c[1]; a[i + 2] = c[2]; } sctx.putImageData(id, 0, 0); upDraw(); return { w, h }; };
const CGA = [[0, 0, 0], [85, 255, 255], [255, 85, 255], [255, 255, 255]];
const nearest = (P0, r, g, b) => { let best = P0[0], bd = 1e9; for (const c of P0) { const d = (c[0] - r) ** 2 + (c[1] - g) ** 2 + (c[2] - b) ** 2; if (d < bd) { bd = d; best = c; } } return best; };
const burst = (W, H, x, y, ph, b, seed, cols) => { for (let i = 0; i < 22; i++) { const a = rnd(seed + i) * Math.PI * 2, sp = 0.4 + rnd(seed + i + 50) * 0.6, r = ph * Math.min(W, H) * 0.32 * sp; octx.fillStyle = cols[i % cols.length]; const q = Math.round(b * (1.6 - ph)); if (q < 1) continue; octx.fillRect(Math.round((x + Math.cos(a) * r) / b) * b, Math.round((y + Math.sin(a) * r + ph * ph * H * 0.08) / b) * b, q, q); } };
/* RPG風の窓と文字 */
const DTC = new Map(); let dotFont = 0;
const dotText = (str, x, y, px, col = '#ffffff', align = 'left', maxW = 1e9) => {
  if (!dotFont && document.fonts) { dotFont = 1; document.fonts.load('16px "DotGothic16"', 'あア▶').then(() => { DTC.clear(); E.dirty = true; }).catch(() => { }); }
  const fs = 32, q = px / 16 / 2, key = str + '|' + col; let c = DTC.get(key);
  if (!c) {
    const m = mk(4, 4).getContext('2d'); m.font = `${fs}px "DotGothic16", monospace`; const w = Math.max(2, Math.ceil(m.measureText(str).width) + 16);
    c = mk(w, fs * 2); const x2 = c.getContext('2d'); x2.font = m.font; x2.textBaseline = 'top'; x2.fillStyle = col; x2.fillText(str, 8, 16);
    const d = x2.getImageData(0, 0, c.width, c.height), a = d.data, [r, g, b] = [1, 3, 5].map(i => parseInt(col.slice(i, i + 2), 16));
    for (let i = 0; i < a.length; i += 4) { const on = a[i + 3] > 127; a[i] = r; a[i + 1] = g; a[i + 2] = b; a[i + 3] = on ? 255 : 0; }
    x2.putImageData(d, 0, 0); if (DTC.size > 200) DTC.clear(); DTC.set(key, c);
  }
  const qq = Math.min(q, maxW / c.width);
  const w = c.width * qq, dx = (align === 'right' ? x - w : align === 'center' ? x - w / 2 : x) + 6 * qq * (align === 'right' ? 1 : align === 'center' ? 0 : -1);
  octx.save(); octx.imageSmoothingEnabled = qq < 1; octx.imageSmoothingQuality = 'high'; octx.drawImage(c, Math.round(dx), Math.round(y - 12 * qq), Math.round(w), Math.round(c.height * qq)); octx.restore(); return w;
};
const rpgWin = (x, y, w, h, b) => {
  x = Math.round(x); y = Math.round(y); w = Math.round(w); h = Math.round(h);
  octx.fillStyle = 'rgba(0,0,0,.93)'; octx.fillRect(x + b, y, w - 2 * b, h); octx.fillRect(x, y + b, w, h - 2 * b);
  octx.fillStyle = '#fff'; octx.fillRect(x + 2 * b, y + b, w - 4 * b, b); octx.fillRect(x + 2 * b, y + h - 2 * b, w - 4 * b, b); octx.fillRect(x + b, y + 2 * b, b, h - 4 * b); octx.fillRect(x + w - 2 * b, y + 2 * b, b, h - 4 * b);
};
const typed = (str, t0, lt, cps = 14) => str.slice(0, Math.max(0, Math.floor((lt - t0) * cps)));
const rpgMsg = (W, H, lines, lt, b, px, tri = true) => {   // 下のメッセージの窓
  const u = Math.min(W, H), x = W * 0.04, w = W * 0.92, h = px * 4.1, y = H - h - u * 0.05; rpgWin(x, y, w, h, b);
  const mc = mk(4, 4).getContext('2d'); mc.font = '16px "DotGothic16", monospace'; const full = lines.map(l => Array.isArray(l) ? l[1] : l), wf = Math.max(1, ...full.map(l => mc.measureText(l).width + 2)), fit = Math.min(px, (w - px * 2.2) / wf * 16);
  lines.forEach((l, i) => dotText(Array.isArray(l) ? l[0] : l, x + px * 1.1, y + px * 0.75 + i * px * 1.35, fit, '#ffffff', 'left', w - px * 2.2));
  if (tri && Math.floor(lt * 2.5) % 2 === 0) dotText('▼', x + w - px * 1.2, y + h - px * 1.05, px * 0.7, '#ffffff', 'center');
  return y;
};
const rpgSeq = (seq, lt) => { let t0 = 0; for (let i = 0; i < seq.length; i++) { const d = seq[i][1]; if (lt < t0 + d || i === seq.length - 1) return { i, t0, l: lt - t0 }; t0 += d; } };
/* 格闘ゲーム風 */
const outText = (str, x, y, px, col, align = 'center', maxW) => { const o = Math.max(1, px / 12); for (const [dx, dy] of [[-o, 0], [o, 0], [0, -o], [0, o], [o, o]]) dotText(str, x + dx, y + dy, px, '#000000', align, maxW); return dotText(str, x, y, px, col, align, maxW); };
const fgHud = (W, H, f, p1, p2, lt, o = {}) => {
  const u = Math.min(W, H), b = Math.max(2, Math.round(u / 180)), bw = W * 0.36, bh = Math.round(u * 0.045), y = Math.round(H * 0.045), cx = W / 2, gap = W * 0.09;
  const bar = (x0, dir, hp, fl) => {   // dir: 1 = 左のゲージ(まん中側から減る)
    const x = Math.round(x0); octx.fillStyle = '#000'; octx.fillRect(x - b * 2, y - b * 2, Math.round(bw) + b * 4, bh + b * 4); octx.fillStyle = '#fff'; octx.fillRect(x - b, y - b, Math.round(bw) + b * 2, bh + b * 2);
    octx.fillStyle = '#c8102e'; octx.fillRect(x, y, Math.round(bw), bh);
    const w = Math.round(bw * clamp(hp, 0, 1)); octx.fillStyle = fl ? '#ffffff' : hp < 0.25 && Math.floor(lt * 6) % 2 ? '#ff9a3a' : '#ffd23a';
    octx.fillRect(dir > 0 ? x : x + Math.round(bw) - w, y, w, bh); octx.fillStyle = 'rgba(255,255,255,.4)'; octx.fillRect(dir > 0 ? x : x + Math.round(bw) - w, y, w, Math.max(1, Math.round(bh / 4)));
  };
  bar(cx - gap - bw, -1, p1, o.f1); bar(cx + gap, 1, p2, o.f2);
  const px = u * 0.045;
  outText(f.name || 'YOU', cx - gap - bw, y + bh + b * 3, px, '#ffffff', 'left', bw); outText(f.txt || 'RIVAL', cx + gap + bw, y + bh + b * 3, px, '#ffffff', 'right', bw);
  if (o.timer !== false) { const tm = String(o.timer ?? Math.max(0, 99 - Math.floor(lt))).padStart(2, '0'); outText(tm, cx, y - b * 3, u * 0.08, '#ffffff', 'center', gap * 1.7); }
};
const applyFx = (t, W, H) => {
  for (const f of P.fxs) {
    if (t < f.s || t >= f.s + f.d) continue;
    const lt = t - f.s, rem = f.s + f.d - t, env = Math.min(1, lt / 0.15, rem / 0.15), k = (f.amt ?? 0.7) * env;
    if (k <= 0.001) continue;
    tctx.drawImage(out, 0, 0);   // いまの絵をとっておく
    if (f.k === 'pulse') { const ph = (lt % 0.5) / 0.5, z = 1 + 0.1 * k * (1 - ph) * (1 - ph); octx.drawImage(tmp, -(z - 1) * W / 2, -(z - 1) * H / 2, W * z, H * z); }
    else if (f.k === 'shake') { const z = 1 + 0.06 * k, dx = (Math.sin(lt * 37) + Math.sin(lt * 23)) * W * 0.018 * k, dy = (Math.cos(lt * 31) + Math.sin(lt * 19)) * H * 0.012 * k; octx.drawImage(tmp, -(z - 1) * W / 2 + dx, -(z - 1) * H / 2 + dy, W * z, H * z); }
    else if (f.k === 'flash') { const ph = (lt % 0.6) / 0.6; octx.save(); octx.globalAlpha = k * Math.pow(1 - ph, 2); octx.fillStyle = '#fff'; octx.fillRect(0, 0, W, H); octx.restore(); }
    else if (f.k === 'rgb') rgbSplit(W, H, W * 0.014 * k);
    else if (f.k === 'glitch') {
      const sd = Math.floor(lt * 12); if (rnd(sd) < 0.35) continue;
      rgbSplit(W, H, W * 0.02 * k * rnd(sd + 1)); tctx.drawImage(out, 0, 0);
      for (let i = 0; i < 7; i++) { const y = rnd(sd * 7 + i) * H, h = H * (0.01 + rnd(sd * 3 + i) * 0.07), dx = (rnd(sd * 5 + i) - 0.5) * W * 0.18 * k; octx.drawImage(tmp, 0, y, W, h, dx, y, W, h); }
    }
    else if (f.k === 'blur') { const sw = Math.max(8, W / 14), sh = Math.max(8, H / 14); if (small.width !== Math.round(sw)) { small.width = sw; small.height = sh; } sctx.drawImage(tmp, 0, 0, small.width, small.height); octx.save(); octx.globalAlpha = Math.min(1, k * 1.2); octx.imageSmoothingQuality = 'high'; octx.drawImage(small, 0, 0, W, H); octx.restore(); }
    else if (f.k === 'vhs') {
      rgbSplit(W, H, W * 0.006 * k);
      octx.save(); octx.globalAlpha = 0.18 * k; octx.fillStyle = '#000'; for (let y = 0; y < H; y += 4) octx.fillRect(0, y, W, 2);
      const by = ((lt * 0.35) % 1.2 - 0.1) * H; octx.globalAlpha = 0.22 * k; octx.fillStyle = '#fff'; for (let i = 0; i < 40; i++) octx.fillRect(rnd(Math.floor(lt * 30) + i) * W, by + rnd(i + 9) * H * 0.04, W * 0.05 * rnd(i + 3), 2);
      octx.globalAlpha = 0.85 * env; octx.fillStyle = '#fff'; octx.shadowColor = '#000'; octx.shadowBlur = 4; const fs = Math.round(W * 0.045); octx.font = `${fs}px "Courier New", monospace`; octx.textBaseline = 'top';
      if (Math.floor(lt * 1.6) % 2 === 0) octx.fillText('▶ PLAY', W * 0.06, H * 0.05);
      const d = new Date(P.created || Date.now()); octx.textAlign = 'right'; octx.fillText(`${d.getFullYear()}.${String(d.getMonth() + 1).padStart(2, '0')}.${String(d.getDate()).padStart(2, '0')}`, W * 0.94, H * 0.92);
      octx.restore();
    }
    else if (f.k === 'leak') {
      octx.save(); octx.globalCompositeOperation = 'screen';
      for (let i = 0; i < 2; i++) { const x = W * (0.5 + 0.6 * Math.sin(lt * 0.7 + i * 2.5)), y = H * (0.3 + 0.5 * Math.cos(lt * 0.5 + i * 1.7)), r = Math.max(W, H) * 0.6, g = octx.createRadialGradient(x, y, 0, x, y, r); g.addColorStop(0, i ? `rgba(255,90,140,${0.55 * k})` : `rgba(255,170,60,${0.6 * k})`); g.addColorStop(1, 'rgba(0,0,0,0)'); octx.fillStyle = g; octx.fillRect(0, 0, W, H); }
      octx.restore();
    }
    else if (f.k === 'sparkle' || f.k === 'heart' || f.k === 'snow') {
      octx.save(); if (f.k === 'sparkle') octx.globalCompositeOperation = 'lighter';
      const n = f.k === 'snow' ? 70 : 26;
      for (let i = 0; i < n; i++) {
        const sz = (f.k === 'snow' ? 0.006 : 0.02) * Math.min(W, H) * (0.6 + rnd(i * 3) * 1.4);
        if (f.k === 'sparkle') { const a = Math.max(0, Math.sin(lt * 5 + i * 1.7)); octx.globalAlpha = a * k; octx.fillStyle = i % 3 ? '#fff6c8' : '#ffffff'; star(octx, rnd(i) * W, rnd(i + 50) * H, sz * (0.6 + a * 0.6)); }
        else if (f.k === 'heart') { const sp = 0.12 + rnd(i + 7) * 0.12, y = H * (1.1 - ((lt * sp + rnd(i + 5)) % 1.2)), x = rnd(i) * W + Math.sin(lt * 2 + i) * W * 0.03; octx.globalAlpha = 0.85 * k; octx.fillStyle = ['#ff5a7a', '#ff9ad5', '#ffffff'][i % 3]; heart(octx, x, y, sz * 1.4); }
        else { const sp = 0.08 + rnd(i + 7) * 0.1, y = H * (((lt * sp + rnd(i + 5)) % 1.1) - 0.05), x = rnd(i) * W + Math.sin(lt + i) * W * 0.03; octx.globalAlpha = 0.9 * k; octx.fillStyle = '#fff'; octx.beginPath(); octx.arc(x, y, sz, 0, 7); octx.fill(); }
      }
      octx.restore();
    }
    else if (f.k === 'pixel') { pixelate(W, H, 140 - 110 * k); upDraw(); }
    else if (f.k === 'nes' || f.k === 'gb') {
      const { w, h } = pixelate(W, H, f.k === 'gb' ? 160 - 50 * k : 150 - 60 * k), id = sctx.getImageData(0, 0, w, h), a = id.data;
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4;
        if (f.k === 'gb') { const l = (a[i] * 0.3 + a[i + 1] * 0.59 + a[i + 2] * 0.11) / 255 + (BAYER[(y % 2) * 2 + x % 2] / 4 - 0.375) * 0.25; const c = GBP[clamp(Math.floor(l * 4), 0, 3)]; a[i] = c[0]; a[i + 1] = c[1]; a[i + 2] = c[2]; }
        else { const dt = (BAYER[(y % 2) * 2 + x % 2] / 4 - 0.375) * 60; for (let c = 0; c < 3; c++) a[i + c] = clamp(Math.round((a[i + c] + dt) / 85) * 85, 0, 255); }
      }
      sctx.putImageData(id, 0, 0); upDraw();
    }
    else if (f.k === 'crt') {
      rgbSplit(W, H, W * 0.004 * k);
      octx.save(); octx.globalAlpha = 0.3 * k; octx.fillStyle = '#000'; const lw = Math.max(2, Math.round(H / 360)); for (let y = 0; y < H; y += lw * 2) octx.fillRect(0, y, W, lw);
      octx.globalAlpha = 1; const g = octx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.35, W / 2, H / 2, Math.max(W, H) * 0.72); g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(1, `rgba(0,0,0,${0.75 * k})`); octx.fillStyle = g; octx.fillRect(0, 0, W, H);
      octx.globalAlpha = 0.04 * k * (1 + Math.sin(lt * 40)); octx.fillStyle = '#fff'; octx.fillRect(0, 0, W, H); octx.restore();
    }
    else if (f.k === 'pxstar' || f.k === 'pxheart') {
      const b = Math.max(3, Math.round(W / 110)); octx.save();
      for (let i = 0; i < 18; i++) {
        if (f.k === 'pxstar') { const on = Math.sin(lt * 4 + i * 2.1); if (on < 0) continue; octx.globalAlpha = k; sprite(octx, on > 0.6 ? SPR.star : ['X'], rnd(i) * W, rnd(i + 40) * H, b, ['#ffe14a', '#ffffff', '#4ac7ff'][i % 3]); }
        else { const sp = 0.12 + rnd(i + 7) * 0.12, y = H * (1.1 - ((lt * sp + rnd(i + 5)) % 1.2)), x = rnd(i) * W; octx.globalAlpha = 0.9 * k; sprite(octx, SPR.heart, Math.round(x / b) * b, Math.round(y / b) * b, b * (i % 3 ? 1 : 1.5), ['#ff3b5c', '#ff9ad5'][i % 2]); }
      }
      octx.restore();
    }
    else if (f.k === 'coin') {
      const b = Math.max(3, Math.round(W / 90)); octx.save(); octx.globalAlpha = k;
      for (let i = 0; i < 10; i++) { const p0 = (lt * 0.8 + rnd(i)) % 1, x = W * (0.1 + rnd(i + 3) * 0.8), y = H * (0.9 - Math.sin(p0 * Math.PI) * 0.55); sprite(octx, SPR.coin, x, y, b, '#ffd23a', Math.cos(lt * 8 + i) || 0.1); }
      octx.restore();
    }
    else if (f.k === 'lvup') {
      const b = Math.max(3, Math.round(W / 110)), pop = Math.min(1, lt / 0.25); octx.save(); octx.globalAlpha = env;
      for (let i = 0; i < 12; i++) { const a = i / 12 * Math.PI * 2 + lt, r = W * (0.18 + 0.08 * Math.sin(lt * 6 + i)); sprite(octx, SPR.star, W / 2 + Math.cos(a) * r, H * 0.45 + Math.sin(a) * r * 0.6, b, i % 2 ? '#ffe14a' : '#ffffff'); }
      octx.restore(); octx.save(); octx.globalAlpha = env; octx.translate(W / 2, H * 0.45); octx.scale(pop, pop); octx.translate(-W / 2, -H * 0.45 - Math.abs(Math.sin(lt * 6)) * H * 0.015); bigWord(W, H, 'LEVEL UP!', '#ffe14a', lt, k); octx.restore();
    }
    else if (f.k === 'damage') {
      const on = Math.floor(lt * 10) % 2 === 0 && lt % 1 < 0.6;
      if (on) { const z = 1.03, dx = (rnd(Math.floor(lt * 20)) - 0.5) * W * 0.05 * k; octx.drawImage(tmp, -(z - 1) * W / 2 + dx, -(z - 1) * H / 2, W * z, H * z); octx.save(); octx.globalAlpha = 0.45 * k; octx.fillStyle = '#ff1e3c'; octx.fillRect(0, 0, W, H); octx.restore(); }
    }
    else if (f.k === 'gameover') {
      const p0 = Math.min(1, lt / 1.2); octx.save(); octx.globalCompositeOperation = 'saturation'; octx.globalAlpha = p0; octx.fillStyle = '#808080'; octx.fillRect(0, 0, W, H); octx.globalCompositeOperation = 'source-over'; octx.globalAlpha = 0.6 * p0 * k; octx.fillStyle = '#000'; octx.fillRect(0, 0, W, H); octx.restore();
      if (lt > 0.5) { octx.save(); octx.globalAlpha = Math.min(1, (lt - 0.5) / 0.4) * env; bigWord(W, H, 'GAME OVER', '#ff3b5c', lt, k, 0.5); octx.restore(); }
    }
    else if (f.k === 'mirror') { octx.save(); octx.translate(W, 0); octx.scale(-1, 1); octx.drawImage(tmp, 0, 0, W / 2, H, 0, 0, W / 2, H); octx.restore(); }
    else if (f.k === 'nega') { octx.save(); octx.globalCompositeOperation = 'difference'; octx.globalAlpha = k; octx.fillStyle = '#fff'; octx.fillRect(0, 0, W, H); octx.restore(); }
    else if (f.k === 'rainbow') { octx.save(); octx.globalCompositeOperation = 'overlay'; octx.globalAlpha = 0.55 * k; const o = (lt * 0.4) % 1, g = octx.createLinearGradient(-W * o, 0, W * 2 - W * o, H); ['#ff3b5c', '#ffb35a', '#ffe14a', '#5ad17a', '#4ac7ff', '#6f7bff', '#b88cff', '#ff3b5c', '#ffb35a', '#ffe14a', '#5ad17a', '#4ac7ff', '#6f7bff', '#b88cff'].forEach((c, i, ar) => g.addColorStop(i / (ar.length - 1), c)); octx.fillStyle = g; octx.fillRect(0, 0, W, H); octx.restore(); }
    else if (f.k === 'oldfilm') {
      octx.save(); octx.globalCompositeOperation = 'saturation'; octx.globalAlpha = k; octx.fillStyle = '#808080'; octx.fillRect(0, 0, W, H);
      octx.globalCompositeOperation = 'multiply'; octx.globalAlpha = 0.5 * k; octx.fillStyle = '#e0b878'; octx.fillRect(0, 0, W, H);
      octx.globalCompositeOperation = 'source-over'; const sd = Math.floor(lt * 18);
      octx.globalAlpha = 0.5 * k; octx.fillStyle = '#fff'; for (let i = 0; i < 2; i++) if (rnd(sd + i) > 0.4) octx.fillRect(rnd(sd * 3 + i) * W, 0, 1.5, H);
      octx.fillStyle = '#1a1208'; for (let i = 0; i < 6; i++) { octx.beginPath(); octx.arc(rnd(sd * 7 + i) * W, rnd(sd * 11 + i) * H, rnd(i + sd) * W * 0.004 + 1, 0, 7); octx.fill(); }
      octx.globalAlpha = 0.08 * k * rnd(sd); octx.fillStyle = '#000'; octx.fillRect(0, 0, W, H); octx.restore();
    }
    else if (f.k === 'bokeh') {
      octx.save(); octx.globalCompositeOperation = 'screen';
      for (let i = 0; i < 14; i++) { const x = W * ((rnd(i) + lt * 0.02 * (rnd(i + 2) - 0.5)) % 1), y = H * (rnd(i + 20) - lt * 0.015 * (1 + rnd(i))) % H, r = Math.min(W, H) * (0.04 + rnd(i + 9) * 0.09), g = octx.createRadialGradient(x, (y + H) % H, 0, x, (y + H) % H, r), c = ['255,210,120', '255,140,180', '160,200,255'][i % 3]; g.addColorStop(0, `rgba(${c},${0.55 * k})`); g.addColorStop(0.7, `rgba(${c},${0.3 * k})`); g.addColorStop(1, `rgba(${c},0)`); octx.fillStyle = g; octx.fillRect(0, 0, W, H); }
      octx.restore();
    }
    else if (f.k === 'rain') { octx.save(); octx.globalAlpha = 0.5 * k; octx.strokeStyle = '#dfe9ff'; octx.lineWidth = Math.max(1, W / 500); octx.beginPath(); for (let i = 0; i < 90; i++) { const sp = 1.4 + rnd(i) * 0.8, y = H * ((lt * sp + rnd(i + 3)) % 1.1) - H * 0.05, x = rnd(i + 7) * W * 1.2 - (y / H) * W * 0.15, l = H * 0.05; octx.moveTo(x, y); octx.lineTo(x - l * 0.25, y + l); } octx.stroke(); octx.fillStyle = '#5a6a88'; octx.globalAlpha = 0.12 * k; octx.fillRect(0, 0, W, H); octx.restore(); }
    else if (f.k === 'confetti') { octx.save(); octx.globalAlpha = k; for (let i = 0; i < 70; i++) { const sp = 0.15 + rnd(i) * 0.2, y = H * (((lt * sp + rnd(i + 3)) % 1.15) - 0.08), x = rnd(i + 7) * W + Math.sin(lt * 3 + i) * W * 0.03, s = Math.min(W, H) * 0.012; octx.save(); octx.translate(x, y); octx.rotate(lt * (2 + rnd(i) * 4) + i); octx.scale(1, Math.cos(lt * 5 + i)); octx.fillStyle = ['#ff5a7a', '#ffe14a', '#4ac7ff', '#5ad17a', '#b88cff', '#ffb35a'][i % 6]; octx.fillRect(-s, -s * 0.6, s * 2, s * 1.2); octx.restore(); } octx.restore(); }
    else if (f.k === 'cga') palMap(W, H, 160 - 60 * k, (r, g, b, d) => nearest(CGA, r + d * 120, g + d * 120, b + d * 120));
    else if (f.k === 'redscr') { palMap(W, H, 170 - 60 * k, (r, g, b, d) => { const l = clamp(Math.floor(((r * 0.3 + g * 0.59 + b * 0.11) / 255 + d * 0.3) * 4), 0, 3); return [[0, 0, 0], [90, 0, 0], [170, 0, 10], [255, 20, 30]][l]; }); octx.save(); octx.globalAlpha = 0.35; octx.fillStyle = '#000'; for (let y = 0; y < H; y += 4) octx.fillRect(0, y, W, 2); octx.restore(); }
    else if (f.k === 'lcd') {
      const { w } = palMap(W, H, 110 - 40 * k, (r, g, b, d) => ((r * 0.3 + g * 0.59 + b * 0.11) / 255 + d * 0.5) > 0.5 ? [170, 180, 150] : [45, 52, 40]);
      const cs = W / w; octx.save(); octx.strokeStyle = 'rgba(150,160,130,.55)'; octx.lineWidth = Math.max(1, cs * 0.12); octx.beginPath(); for (let x = 0; x < W; x += cs) { octx.moveTo(x, 0); octx.lineTo(x, H); } for (let y = 0; y < H; y += cs) { octx.moveTo(0, y); octx.lineTo(W, y); } octx.stroke(); octx.restore();
    }
    else if (f.k === 'warp') { const ph = (lt % 1.6) / 1.6, m = 0.5 + 0.5 * Math.cos(ph * Math.PI * 2); pixelate(W, H, 6 + (1 - m * k) * 200); upDraw(); octx.save(); octx.globalCompositeOperation = 'screen'; octx.globalAlpha = (1 - m) * 0.6 * k; octx.fillStyle = '#8a5aff'; octx.fillRect(0, 0, W, H); octx.restore(); }
    else if (f.k === 'pxsnow') { const b = Math.max(3, Math.round(W / 120)); octx.save(); octx.globalAlpha = 0.95 * k; octx.fillStyle = '#fff'; for (let i = 0; i < 60; i++) { const sp = 0.08 + rnd(i + 7) * 0.1, y = H * (((lt * sp + rnd(i + 5)) % 1.1) - 0.05), x = rnd(i) * W + Math.round(Math.sin(lt * 2 + i)) * b; const q = i % 4 ? b : b * 2; octx.fillRect(Math.round(x / b) * b, Math.round(y / b) * b, q, q); } octx.restore(); }
    else if (f.k === 'pxghost') { const b = Math.max(3, Math.round(W / 100)); octx.save(); octx.globalAlpha = 0.85 * k; for (let i = 0; i < 6; i++) { const x = W * ((rnd(i) + lt * 0.05 * (i % 2 ? 1 : -1) + 1) % 1), y = H * (0.15 + rnd(i + 9) * 0.7) + Math.sin(lt * 3 + i) * H * 0.03; sprite(octx, SPR.ghost, Math.round(x / b) * b, Math.round(y / b) * b, b * (i % 3 ? 1 : 1.4), ['#ffffff', '#ff9ad5', '#7ad7ff', '#ffb35a'][i % 4], i % 2 ? -1 : 1); } octx.restore(); }
    else if (f.k === 'stage') {
      octx.save(); octx.globalAlpha = (lt < 1.4 ? 0.55 : Math.max(0, 0.55 - (lt - 1.4) * 2)) * k; octx.fillStyle = '#000'; octx.fillRect(0, 0, W, H); octx.restore();
      if (lt < 1.4) { pw(W, H, 'STAGE 1', '#ffffff', 0.5, 0.42, 0.08); if (Math.floor(lt * 3) % 2 === 0) pw(W, H, 'READY?', '#ffe14a', 0.5, 0.56, 0.05); }
      else popWord(W, H, 'GO!', '#5ad17a', lt - 1.4, 0.48, 0.16);
    }
    else if (f.k === 'clear') {
      const b = Math.max(3, Math.round(W / 110)); for (let j = 0; j < 3; j++) { const ph = ((lt + j * 0.4) % 1.2) / 1.2, sd = Math.floor((lt + j * 0.4) / 1.2) * 13 + j * 101; octx.save(); octx.globalAlpha = (1 - ph) * k; burst(W, H, W * (0.2 + rnd(sd) * 0.6), H * (0.15 + rnd(sd + 1) * 0.3), ph, b, sd, [['#ffe14a', '#fff'], ['#ff5a7a', '#ffb35a'], ['#4ac7ff', '#b88cff']][j]); octx.restore(); }
      octx.save(); octx.globalAlpha = env; popWord(W, H, 'STAGE CLEAR!', '#ffe14a', lt, 0.5); octx.restore();
    }
    else if (f.k === 'fight') {
      if (lt < 1) { octx.save(); octx.globalAlpha = env; popWord(W, H, 'READY', '#ffffff', lt, 0.45, 0.1); octx.restore(); }
      else { const l2 = lt - 1; if (l2 < 0.1) { octx.save(); octx.globalAlpha = 0.7 * k; octx.fillStyle = '#fff'; octx.fillRect(0, 0, W, H); octx.restore(); } const dx = l2 < 0.4 ? (rnd(Math.floor(l2 * 30)) - 0.5) * W * 0.04 * k : 0; octx.save(); octx.translate(dx, 0); popWord(W, H, 'FIGHT!', '#ff3b5c', l2, 0.45, 0.13); octx.restore(); }
    }
    else if (f.k === 'ko') {
      if (lt < 0.12) { octx.save(); octx.fillStyle = '#fff'; octx.globalAlpha = k; octx.fillRect(0, 0, W, H); octx.restore(); }
      else { octx.save(); octx.globalAlpha = 0.35 * k; octx.fillStyle = '#ff1e3c'; octx.fillRect(0, 0, W, H); octx.restore(); const dx = lt < 0.6 ? (rnd(Math.floor(lt * 30)) - 0.5) * W * 0.05 : 0; octx.save(); octx.translate(dx, 0); popWord(W, H, 'K.O.', '#ffe14a', lt - 0.12, 0.45, 0.2); octx.restore(); }
    }
    else if (f.k === 'hit') {
      const ph = (lt % 0.7) / 0.7, sd = Math.floor(lt / 0.7);
      if (ph < 0.3) { const dx = (rnd(Math.floor(lt * 40)) - 0.5) * W * 0.03 * k; octx.drawImage(tmp, dx, 0); }
      if (ph < 0.45) {
        const cx = W * (0.3 + rnd(sd) * 0.4), cy = H * (0.3 + rnd(sd + 3) * 0.4), L = Math.min(W, H) * 0.45, a = -0.7 + rnd(sd + 5) * 0.3, e = Math.min(1, ph / 0.12);
        octx.save(); octx.globalAlpha = k * (1 - Math.max(0, ph - 0.2) / 0.25); octx.strokeStyle = '#fff'; octx.lineCap = 'square'; octx.shadowColor = '#ff3b5c'; octx.shadowBlur = 12;
        for (let j = -1; j <= 1; j++) { octx.lineWidth = Math.max(2, W * (j ? 0.006 : 0.012)); octx.beginPath(); const ox = -Math.sin(a) * j * W * 0.03, oy = Math.cos(a) * j * W * 0.03; octx.moveTo(cx - Math.cos(a) * L / 2 + ox, cy - Math.sin(a) * L / 2 + oy); octx.lineTo(cx + Math.cos(a) * L * (e - 0.5) + ox, cy + Math.sin(a) * L * (e - 0.5) + oy); octx.stroke(); }
        octx.shadowBlur = 0; octx.fillStyle = '#ffe14a'; const b = Math.max(3, Math.round(W / 110)); if (ph > 0.1) sprite(octx, SPR.star, cx, cy, b * 1.5, '#ffe14a');
        octx.restore(); if (ph > 0.08) pw(W, H, String(100 + Math.floor(rnd(sd + 9) * 900)), '#ffffff', cx / W, cy / H - 0.12 - ph * 0.1, 0.06);
      }
    }
    else if (f.k === 'combo') {
      const n = Math.floor(lt * 3) + 1, ph = (lt * 3) % 1, z = 1 + 0.25 * Math.max(0, 1 - ph * 4);
      if (ph < 0.15) { const dx = (rnd(n) - 0.5) * W * 0.025 * k; octx.drawImage(tmp, dx, 0); }
      octx.save(); octx.globalAlpha = env; octx.translate(W * 0.7, H * 0.3); octx.scale(z, z); octx.translate(-W * 0.7, -H * 0.3); pw(W, H, n + ' HIT', '#ffe14a', 0.7, 0.27, 0.075); pw(W, H, 'COMBO!', n > 5 ? '#ff3b5c' : '#ffb35a', 0.7, 0.34, 0.05); octx.restore();
    }
    else if (f.k === 'itemget') {
      const b = Math.max(3, Math.round(W / 90)), rise = Math.min(1, lt / 0.6);
      octx.save(); octx.globalAlpha = 0.55 * env * k; octx.translate(W / 2, H * 0.42); octx.rotate(lt * 0.8); octx.fillStyle = '#fff6c8'; for (let i = 0; i < 12; i++) { octx.rotate(Math.PI / 6); octx.beginPath(); octx.moveTo(0, 0); octx.lineTo(Math.max(W, H), -W * 0.05); octx.lineTo(Math.max(W, H), W * 0.05); octx.fill(); } octx.restore();
      octx.save(); octx.globalAlpha = env; sprite(octx, SPR.chest, W / 2, H * 0.56, b * 1.6, '#ffd23a'); sprite(octx, SPR.star, W / 2, H * (0.5 - rise * 0.12), b * 1.4 * (1 + 0.1 * Math.sin(lt * 8)), '#ffe14a'); octx.restore();
      if (lt > 0.4) { octx.save(); octx.globalAlpha = env; pw(W, H, 'ITEM GET!', '#ffffff', 0.5, 0.7, 0.07); octx.restore(); }
    }
    else if (f.k === 'encounter') {
      const ph = (lt % 1.8) / 1.8;
      if (ph < 0.2) { if (Math.floor(ph * 30) % 2 === 0) { octx.save(); octx.globalCompositeOperation = 'difference'; octx.globalAlpha = k; octx.fillStyle = '#fff'; octx.fillRect(0, 0, W, H); octx.restore(); } }
      else { const p0 = ph < 0.75 ? (ph - 0.2) / 0.45 : ph < 0.85 ? 1 : 1 - (ph - 0.85) / 0.15, nx = 10, ny = Math.round(nx * H / W), cw = W / nx, ch = H / ny; octx.save(); octx.fillStyle = '#000'; octx.globalAlpha = k;
        for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) { const dx = (x + 0.5) / nx - 0.5, dy = ((y + 0.5) / ny - 0.5) * H / W, r = Math.hypot(dx, dy) / Math.hypot(0.5, 0.5 * H / W), a = (Math.atan2(dy, dx) / (Math.PI * 2) + 1) % 1, v = (1 - r) * 0.75 + a * 0.25; if (v < p0 * 1.02) octx.fillRect(Math.floor(x * cw), Math.floor(y * ch), Math.ceil(cw) + 1, Math.ceil(ch) + 1); }
        octx.restore(); }
    }
    else if (f.k === 'pxboom') {
      const b = Math.max(4, Math.round(W / 70)), ph = (lt % 1) / 1, sd = Math.floor(lt) * 7 + 3, x = W * (0.25 + rnd(sd) * 0.5), y = H * (0.3 + rnd(sd + 1) * 0.4);
      if (ph < 0.12) { const dx = (rnd(Math.floor(lt * 40)) - 0.5) * W * 0.03 * k; octx.drawImage(tmp, dx, 0); }
      octx.save(); octx.globalAlpha = k * (1 - ph * 0.6); const r0 = ph * Math.min(W, H) * 0.2; octx.fillStyle = ph < 0.3 ? '#fff' : '#ffb35a'; if (ph < 0.5) octx.fillRect(Math.round((x - r0) / b) * b, Math.round((y - r0) / b) * b, Math.round(r0 * 2 / b) * b, Math.round(r0 * 2 / b) * b);
      burst(W, H, x, y, ph, b * 1.5, sd, ['#ffe14a', '#ff5a1e', '#ff3b5c', '#ffffff']); octx.restore();
    }
    else if (f.k === 'score') {
      octx.save(); octx.globalAlpha = env;
      if (Math.floor(lt * 2) % 2 === 0) pw(W, H, '1UP', '#ff3b5c', 0.17, 0.045, 0.055);
      pw(W, H, String(Math.floor(lt * 1230) * 10).padStart(6, '0'), '#ffffff', 0.2, 0.11, 0.06);
      pw(W, H, 'HI-SCORE', '#ff3b5c', 0.68, 0.045, 0.055); pw(W, H, String(Math.max(50000, Math.floor(lt * 1230) * 10)).padStart(6, '0'), '#ffffff', 0.68, 0.11, 0.06);
      pw(W, H, 'CREDIT 01', '#ffffff', 0.72, 0.95, 0.05); octx.restore();
    }
    else if (f.k === 'life') {
      const b = Math.max(3, Math.round(W / 100)), lost = Math.min(4, Math.floor(lt / 1.5));
      octx.save(); octx.globalAlpha = env; pw(W, H, 'LIFE', '#ffffff', 0.12, 0.05, 0.055);
      for (let i = 0; i < 5; i++) { const full = i < 5 - lost, blink = i === 4 - lost && (lt % 1.5) > 1.1 && Math.floor(lt * 10) % 2; sprite(octx, SPR.heart, W * 0.28 + i * b * 9, H * 0.05, b, full && !blink ? '#ff3b5c' : '#444'); }
      octx.restore();
    }
    else if (f.k === 'timer') { const n = Math.max(0, 99 - Math.floor(lt)), red = n < 10 || f.d - lt < 10; if (!red || Math.floor(lt * 4) % 2 === 0) { octx.save(); octx.globalAlpha = env; pw(W, H, 'TIME', '#ffe14a', 0.84, 0.045, 0.05); pw(W, H, String(Math.max(0, Math.ceil(f.d - lt))).padStart(2, '0'), red ? '#ff3b5c' : '#ffffff', 0.84, 0.115, 0.09); octx.restore(); } }
    else if (f.k === 'pause') { octx.save(); octx.globalAlpha = 0.5 * k; octx.fillStyle = '#000'; octx.fillRect(0, 0, W, H); octx.restore(); if (Math.floor(lt * 1.6) % 2 === 0) pw(W, H, 'PAUSE', '#ffffff', 0.5, 0.47, 0.09); }
    else if (f.k === 'choice') { const c = Math.floor(lt / 1.2) % 2; octx.save(); octx.globalAlpha = env; pw(W, H, (c ? '　はい　▶いいえ' : '▶はい　　いいえ'), '#ffffff', 0.5, 0.84, 0.075, 'DotGothic16', 'rpg'); octx.restore(); }
    else if (f.k === 'hpbar') {
      const b = Math.max(2, Math.round(W / 150)), x0 = W * 0.06, y0 = H * 0.06, bw = W * 0.4, bh = b * 6, hp = Math.max(0.08, 1 - (lt / Math.max(1, f.d)) * 0.85), col = hp > 0.5 ? '#5ad17a' : hp > 0.25 ? '#ffd23a' : '#ff3b5c';
      octx.save(); octx.globalAlpha = env; octx.fillStyle = '#fff'; octx.fillRect(x0 - b * 2, y0 - b * 2, bw + b * 4, bh + b * 4); octx.fillStyle = '#17161b'; octx.fillRect(x0 - b, y0 - b, bw + b * 2, bh + b * 2); octx.fillStyle = col; octx.fillRect(x0, y0, Math.round(bw * hp / b) * b, bh); octx.fillStyle = 'rgba(255,255,255,.35)'; octx.fillRect(x0, y0, Math.round(bw * hp / b) * b, b * 2); octx.restore();
      octx.save(); octx.globalAlpha = env; pw(W, H, 'HP', '#ffffff', (x0 + bw + b * 4) / W + 0.06, (y0 + bh / 2) / H, 0.06); octx.restore();
    }
    else if (f.k.startsWith('rpg')) {
      const u = Math.min(W, H), b = Math.max(2, Math.round(u / 160)), px = u * 0.062, nm = f.name || 'ゆうしゃ';
      octx.save(); octx.globalAlpha = Math.min(1, lt / 0.12, rem / 0.12);
      const status = (x, y, w) => { rpgWin(x, y, w, px * 6.4, b); dotText(nm, x + w / 2, y + px * 0.7, px, '#ffffff', 'center', w - px * 1.2); octx.fillStyle = '#fff'; octx.fillRect(x + 2 * b, y + px * 2.1, w - 4 * b, b);
        const lv = f.k === 'rpglvup' && lt > 2.2 ? 6 : 5; [['H', 34 - (f.k === 'rpgbattle' && lt > 3.2 ? 8 : 0)], ['M', 12], ['Lv', lv]].forEach(([a, v], i) => { dotText(a, x + px * 0.8, y + px * (2.55 + i * 1.15), px * 0.9); dotText(String(v), x + w - px * 0.8, y + px * (2.55 + i * 1.15), px * 0.9, '#ffffff', 'right'); }); };
      if (f.k === 'rpgbattle') {
        status(W * 0.04, u * 0.05, Math.max(px * 6.5, W * 0.3));
        const sq = rpgSeq([['まものの むれが あらわれた！', 1.8], [`${nm}は どうする？`, 99]], lt), msgY = rpgMsg(W, H, [[typed(sq.i ? `${nm}は どうする？` : 'まものの むれが あらわれた！', 0, sq.l), 'まものの むれが あらわれた！']], lt, b, px, sq.i === 0);
        if (sq.i) { const cw = Math.max(px * 11, W * 0.62), ch = px * 3.7, cx = W * 0.04, cy = msgY - ch - u * 0.02, cmd = ['たたかう', 'まほう', 'どうぐ', 'にげる'], cur = Math.floor(sq.l / 0.9) % 4; rpgWin(cx, cy, cw, ch, b);
          cmd.forEach((c, i) => { const xx = cx + px * 1.6 + (i >> 1) * cw * 0.48, yy = cy + px * 0.7 + (i & 1) * px * 1.35; dotText(c, xx, yy, px, '#ffffff', 'left', cw * 0.46); if (i === cur && Math.floor(lt * 3) % 3) dotText('▶', xx - px * 1.05, yy, px); }); }
      }
      else if (f.k === 'rpgattack') {
        const sq = rpgSeq([[`${nm}の こうげき！`, 1.2], ['ずばっ！', 0.5], ['まものに 32の ダメージ！', 99]], lt);
        if (sq.i === 1) { const dx = (rnd(Math.floor(lt * 30)) - 0.5) * W * 0.05 * k; octx.drawImage(tmp, dx, 0); if (sq.l < 0.15 && Math.floor(sq.l * 30) % 2 === 0) { octx.fillStyle = '#fff'; octx.fillRect(0, 0, W, H); } const L = u * 0.5, e = Math.min(1, sq.l / 0.15); octx.strokeStyle = '#fff'; octx.lineWidth = b * 2; octx.beginPath(); octx.moveTo(W / 2 + L / 2, H * 0.3); octx.lineTo(W / 2 + L / 2 - L * e, H * 0.3 + L * e); octx.stroke(); }
        status(W * 0.04, u * 0.05, Math.max(px * 6.5, W * 0.3));
        rpgMsg(W, H, sq.i === 2 ? [`${nm}の こうげき！`, [typed('まものに 32の ダメージ！', 0, sq.l), 'まものに 32の ダメージ！']] : [[typed(`${nm}の こうげき！`, 0, sq.i ? 9 : sq.l), 'まものに 32の ダメージ！']], lt, b, px, sq.i === 2);
      }
      else if (f.k === 'rpglvup') {
        const sq = rpgSeq([['まものを やっつけた！', 1.4], ['けいけんちを 120 かくとく！', 1.0], ['lv', 99]], lt);
        if (sq.i === 2) { const sb = Math.max(3, Math.round(W / 110)); for (let i = 0; i < 10; i++) { const on = Math.sin(lt * 5 + i * 2); if (on > 0) sprite(octx, SPR.star, rnd(i) * W, rnd(i + 30) * H * 0.6, sb, i % 2 ? '#ffe14a' : '#ffffff'); } }
        status(W * 0.04, u * 0.05, Math.max(px * 6.5, W * 0.3));
        const L = [['まものを やっつけた！'], ['まものを やっつけた！', 'けいけんちを 120 かくとく！'], [`${nm}は レベルが あがった！`, 'ちからが 2 あがった！']][sq.i];
        rpgMsg(W, H, L.map((l, i) => i === L.length - 1 ? [typed(l, 0, sq.l), l] : l), lt, b, px, sq.l > 1.5);
      }
      else if (f.k === 'rpgstatus') {
        const w = Math.max(px * 10, W * 0.62), x = (W - w) / 2, y = H * 0.12, rows = [['なまえ', nm], ['レベル', '5'], ['HP', '34/34'], ['MP', '12/12'], ['ちから', '18'], ['すばやさ', '11'], ['ゴールド', '250']], h = px * (1.6 + rows.length * 1.35);
        const n = Math.min(rows.length, Math.floor(lt / 0.12) + 1); rpgWin(x, y, w, h, b);
        rows.slice(0, n).forEach(([a, v], i) => { dotText(a, x + px * 1.1, y + px * 0.8 + i * px * 1.35, px); dotText(v, x + w - px * 1.1, y + px * 0.8 + i * px * 1.35, px, '#ffffff', 'right', w * 0.5); });
      }
      else if (f.k === 'rpgtalk') {
        const all = String(f.txt || 'ここは はじまりの むら です。\nゆっくり していってね！').split('\n').slice(0, 2); let rest = lt, out2 = [];
        for (const l of all) { const n = Math.floor(rest * 12); out2.push(l.slice(0, Math.max(0, n))); rest -= l.length / 12 + 0.3; if (rest < 0) break; }
        rpgMsg(W, H, out2.map((l, i) => [l, all[i]]).concat(all.slice(out2.length).map(l => ['', l])), lt, b, px, rest > 0);
      }
      else if (f.k === 'rpgtreasure') {
        const sb = Math.max(4, Math.round(W / 70)), op = lt > 0.8;
        sprite(octx, op ? ['.OOOOOO.', 'O......O', 'OOOOOOOO', 'OYYWWYYO', 'OYYWWYYO', 'OYYYYYYO', 'OOOOOOOO'] : SPR.chest, W / 2, H * 0.45, sb, '#ffd23a');
        if (op) { octx.globalAlpha *= 0.8; sprite(octx, SPR.star, W / 2, H * (0.42 - Math.min(1, (lt - 0.8) / 0.5) * 0.1), sb * 0.9, '#ffe14a'); octx.globalAlpha = Math.min(1, lt / 0.12, rem / 0.12); }
        const sq = rpgSeq([[`${nm}は たからばこを あけた！`, 1.6], ['x', 99]], lt);
        const got = `${(f.txt || 'ひかる いし').split('\n')[0]}を 手に入れた！`, op1 = `${nm}は たからばこを あけた！`;
        rpgMsg(W, H, sq.i ? [op1, [typed(got, 0, sq.l), got]] : [[typed(op1, 0, sq.l), op1], ['', got]], lt, b, px, sq.i === 1);
      }
      octx.restore();
    }
    else if (f.k === 'fgselect') { octx.save(); octx.globalAlpha = Math.min(1, lt / 0.12, rem / 0.12); GS.draw(octx, W, H, 'fgselect', lt, { name: f.name, photo: tmp }); octx.restore(); }
    else if (f.k.startsWith('fg')) {
      const u = Math.min(W, H), ga = Math.min(1, lt / 0.12, rem / 0.12); octx.save(); octx.globalAlpha = ga;
      if (f.k === 'fghud') {
        const h2 = Math.floor(lt / 0.9), p2 = Math.max(0.12, 1 - h2 * 0.09), p1 = Math.max(0.3, 1 - Math.floor(lt / 2.3) * 0.12), f2 = lt % 0.9 < 0.12 && lt > 0.9, f1 = lt % 2.3 < 0.12 && lt > 2.3;
        if (f2 || f1) { const dx = (rnd(Math.floor(lt * 40)) - 0.5) * W * 0.02 * k; octx.drawImage(tmp, dx, 0); }
        fgHud(W, H, f, p1, p2, lt, { f1, f2 });
        if (h2 >= 2) { const n = h2, ph = (lt % 0.9) / 0.9; if (ph < 0.7) { octx.save(); octx.globalAlpha = ga * (1 - ph / 0.7); outText(`${n} HITS`, W * 0.06, H * 0.2, u * 0.07, '#ffd23a', 'left'); octx.restore(); } }
      }
      else if (f.k === 'fground') {
        fgHud(W, H, f, 1, 1, lt, { timer: 99 });
        if (lt < 1.4) popWord(W, H, 'ROUND 1', '#ffffff', lt, 0.45, 0.1);
        else { if (lt < 1.5) { octx.fillStyle = 'rgba(255,255,255,.6)'; octx.fillRect(0, 0, W, H); } popWord(W, H, 'FIGHT!', '#ff3b5c', lt - 1.4, 0.45, 0.14); }
      }
      else if (f.k === 'fgko') {
        const p2 = Math.max(0, 0.3 - lt * 0.6), hitF = lt > 0.4 && lt < 0.55;
        if (hitF) { octx.fillStyle = '#fff'; octx.fillRect(0, 0, W, H); }
        else if (lt < 2) { octx.save(); octx.globalCompositeOperation = 'saturation'; octx.globalAlpha = ga * Math.min(1, (lt - 0.55) * 3) * 0.8; octx.fillStyle = '#808080'; octx.fillRect(0, 0, W, H); octx.restore(); }
        fgHud(W, H, f, 0.62, p2, lt, { timer: 47 });
        if (lt > 0.55 && lt < 2.2) { if (Math.floor(lt * 5) % 2 === 0) popWord(W, H, 'K.O.', '#ff3b5c', lt - 0.55, 0.45, 0.2); }
        else if (lt >= 2.2) { popWord(W, H, 'YOU WIN!', '#ffd23a', lt - 2.2, 0.42, 0.1); outText(f.name || 'YOU', W / 2, H * 0.52, u * 0.07, '#ffffff', 'center', W * 0.9); }
      }
      else if (f.k === 'fgspecial') {
        if (lt < 0.1) { octx.fillStyle = '#fff'; octx.fillRect(0, 0, W, H); }
        else {
          octx.fillStyle = `rgba(10,0,30,${0.65 * k})`; octx.fillRect(0, 0, W, H);
          octx.save(); octx.strokeStyle = 'rgba(255,255,255,.75)'; for (let i = 0; i < 26; i++) { const yy = rnd(i) * H, len = W * (0.2 + rnd(i + 5) * 0.4), xx = ((lt * (2 + rnd(i + 9) * 2) + rnd(i + 3)) % 1.6 - 0.3) * W; octx.lineWidth = Math.max(1, u * 0.004 * (1 + rnd(i + 7) * 2)); octx.beginPath(); octx.moveTo(xx, yy); octx.lineTo(xx - len, yy); octx.stroke(); } octx.restore();
          const slide = Math.min(1, (lt - 0.1) / 0.25), bh = H * 0.26, by = H * 0.37, sk = W * 0.12, off = (1 - slide) * W * 1.2;
          octx.save(); octx.beginPath(); octx.moveTo(sk - off, by); octx.lineTo(W + sk - off, by); octx.lineTo(W - sk - off, by + bh); octx.lineTo(-sk - off, by + bh); octx.closePath(); octx.save(); octx.clip(); const z = 1.7; octx.drawImage(tmp, W * (1 - z) / 2 - off, by + bh / 2 - H * z / 2, W * z, H * z); octx.fillStyle = 'rgba(255,120,0,.15)'; octx.fillRect(0, 0, W, H); octx.restore();
          octx.lineWidth = Math.max(3, u * 0.012); octx.strokeStyle = '#ffd23a'; octx.stroke(); octx.restore();
          if (lt > 0.35) { const z2 = Math.min(1, (lt - 0.35) / 0.15), sz = u * 0.1 * (2 - z2); outText(f.txt || 'ひっさつ パンチ！', W / 2, by + bh + H * 0.04, sz, '#ffd23a', 'center', W * 0.92); }
        }
      }
      else if (f.k === 'fgvs') {
        octx.fillStyle = '#000'; octx.fillRect(0, 0, W, H);
        const sl = 1 - Math.min(1, lt / 0.3), sk = W * 0.1;
        const half = (side) => {
          const o = side * sl * W * 0.6; octx.save(); octx.beginPath();
          if (side < 0) { octx.moveTo(o, 0); octx.lineTo(W / 2 + sk + o, 0); octx.lineTo(W / 2 - sk + o, H); octx.lineTo(o, H); } else { octx.moveTo(W / 2 + sk + 6 + o, 0); octx.lineTo(W + o, 0); octx.lineTo(W + o, H); octx.lineTo(W / 2 - sk + 6 + o, H); }
          octx.closePath(); octx.clip();
          if (side < 0) octx.drawImage(tmp, -W * 0.25 + o, 0); else { octx.translate(W * 1.25 + o, 0); octx.scale(-1, 1); octx.drawImage(tmp, 0, 0); }
          octx.restore(); octx.save(); octx.globalCompositeOperation = 'multiply'; octx.fillStyle = side < 0 ? 'rgba(255,120,120,1)' : 'rgba(120,160,255,1)'; octx.beginPath(); if (side < 0) { octx.moveTo(o, 0); octx.lineTo(W / 2 + sk + o, 0); octx.lineTo(W / 2 - sk + o, H); octx.lineTo(o, H); } else { octx.moveTo(W / 2 + sk + 6 + o, 0); octx.lineTo(W + o, 0); octx.lineTo(W + o, H); octx.lineTo(W / 2 - sk + 6 + o, H); } octx.fill(); octx.restore();
        };
        half(-1); half(1);
        if (lt > 0.3) { popWord(W, H, 'VS', '#ffd23a', lt - 0.3, 0.5, 0.2); outText(f.name || 'YOU', W * 0.04, H * 0.86, u * 0.08, '#ffffff', 'left', W * 0.45); outText(f.txt || 'RIVAL', W * 0.96, H * 0.86, u * 0.08, '#ffffff', 'right', W * 0.45); }
      }
      else if (f.k === 'fgperfect') {
        fgHud(W, H, f, 1, 0, lt, { timer: 62 });
        const sb = Math.max(3, Math.round(W / 110)); for (let i = 0; i < 12; i++) { const on = Math.sin(lt * 5 + i * 2.1); if (on > 0) sprite(octx, SPR.star, W * (0.1 + rnd(i) * 0.8), H * (0.3 + rnd(i + 20) * 0.35), sb, i % 2 ? '#ffd23a' : '#ffffff'); }
        popWord(W, H, 'PERFECT!', Math.floor(lt * 4) % 2 ? '#ffd23a' : '#ffffff', lt, 0.47, 0.11);
      }
      octx.restore();
    }
    else if (f.k === 'mono') { octx.save(); octx.globalCompositeOperation = 'saturation'; octx.globalAlpha = k; octx.fillStyle = '#808080'; octx.fillRect(0, 0, W, H); octx.restore(); }
  }
};

/* ---------- 飛び出す写真(人と背景を分けて、別々に動かす) ---------- */
let mpF = null, segP = null;
const mpFiles = () => mpF || (mpF = (async () => { const m = await import('./mp/vision_bundle.mjs'); return { m, files: await m.FilesetResolver.forVisionTasks(new URL('mp/wasm', location.href).href) }; })().catch(e => { mpF = null; throw e; }));
const getSeg = () => segP || (segP = (async () => { const { m, files } = await mpFiles(); return m.ImageSegmenter.createFromOptions(files, { baseOptions: { modelAssetPath: new URL('mp/selfie_multiclass_256x256.tflite', location.href).href, delegate: 'CPU' }, runningMode: 'IMAGE', outputCategoryMask: false, outputConfidenceMasks: true }); })().catch(e => { segP = null; throw e; }));
const scaledC = (src, w, h) => { const c = mk(w, h), x = c.getContext('2d'); x.imageSmoothingQuality = 'high'; x.drawImage(src, 0, 0, c.width, c.height); return c; };
const pushPull = (rgb, wt, W, H) => {   // 穴を、まわりの色でなめらかにうめる
  if (W * H <= 1) return Float32Array.from(rgb);
  const w2 = Math.ceil(W / 2), h2 = Math.ceil(H / 2), r2 = new Float32Array(w2 * h2 * 3), t2 = new Float32Array(w2 * h2);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const i = y * W + x, j = (y >> 1) * w2 + (x >> 1), a = wt[i]; if (a > 0) { r2[j * 3] += rgb[i * 3] * a; r2[j * 3 + 1] += rgb[i * 3 + 1] * a; r2[j * 3 + 2] += rgb[i * 3 + 2] * a; t2[j] += a; } }
  for (let j = 0; j < w2 * h2; j++) if (t2[j] > 0) { r2[j * 3] /= t2[j]; r2[j * 3 + 1] /= t2[j]; r2[j * 3 + 2] /= t2[j]; t2[j] = Math.min(1, t2[j]); }
  const f = pushPull(r2, t2, w2, h2), o = new Float32Array(W * H * 3);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x, a = wt[i]; let fx = clamp((x + 0.5) / 2 - 0.5, 0, w2 - 1), fy = clamp((y + 0.5) / 2 - 0.5, 0, h2 - 1);
    const x0 = Math.floor(fx), y0 = Math.floor(fy), x1 = Math.min(w2 - 1, x0 + 1), y1 = Math.min(h2 - 1, y0 + 1), ax = fx - x0, ay = fy - y0;
    for (let c = 0; c < 3; c++) { const v = (f[(y0 * w2 + x0) * 3 + c] * (1 - ax) + f[(y0 * w2 + x1) * 3 + c] * ax) * (1 - ay) + (f[(y1 * w2 + x0) * 3 + c] * (1 - ax) + f[(y1 * w2 + x1) * 3 + c] * ax) * ay; o[i * 3 + c] = rgb[i * 3 + c] * a + v * (1 - a); }
  }
  return o;
};
const toBlobP = (c, type, q) => new Promise(r => c.toBlob(r, type, q));
const buildPop = async c => {
  const im = IMGS.get(c.b); if (!im) return null;
  const k0 = Math.min(1, 1600 / Math.max(im.naturalWidth, im.naturalHeight)), src = scaledC(im, im.naturalWidth * k0, im.naturalHeight * k0), W = src.width, H = src.height;
  const seg = await getSeg(), ks = Math.min(1, 1024 / Math.max(W, H)), sm = scaledC(src, W * ks, H * ks);
  let prob = null, pw = 0, ph = 0;
  seg.segment(sm, res => { const m = res.confidenceMasks[0]; pw = m.width; ph = m.height; const bg = m.getAsFloat32Array(); prob = new Float32Array(bg.length); for (let i = 0; i < bg.length; i++) prob[i] = 1 - bg[i]; });
  let n = 0, sx = 0, sy = 0; for (let y = 0; y < ph; y++) for (let x = 0; x < pw; x++) { const v = prob[y * pw + x]; if (v > 0.5) { n++; sx += x; sy += y; } }
  if (n < pw * ph * 0.015) return null;
  // マスク(なめらかに)
  const mc = mk(pw, ph), mx = mc.getContext('2d'), md = mx.createImageData(pw, ph);
  for (let i = 0; i < prob.length; i++) { const t = clamp((prob[i] - 0.35) / 0.3, 0, 1); md.data[i * 4 + 3] = Math.round(t * t * (3 - 2 * t) * 255); }
  mx.putImageData(md, 0, 0);
  const mask = scaledC(mc, W, H);
  const fg = scaledC(src, W, H), fx = fg.getContext('2d'); fx.globalCompositeOperation = 'destination-in'; fx.drawImage(mask, 0, 0);
  // 背景: 人の所(少し広め)を、まわりの色でうめる
  const kb = Math.min(1, 700 / Math.max(W, H)), bw = Math.round(W * kb), bh = Math.round(H * kb), bs = scaledC(src, bw, bh), bm = mk(bw, bh), bmx = bm.getContext('2d');
  const dil = scaledC(mask, Math.max(4, bw / 10), Math.max(4, bh / 10)); bmx.imageSmoothingQuality = 'high'; bmx.drawImage(dil, 0, 0, bw, bh);
  const dd = bmx.getImageData(0, 0, bw, bh).data, wt = new Float32Array(bw * bh); for (let i = 0; i < wt.length; i++) wt[i] = dd[i * 4 + 3] > 8 ? 0 : 1;
  const bd = bs.getContext('2d').getImageData(0, 0, bw, bh).data, rgb = new Float32Array(bw * bh * 3); for (let i = 0; i < wt.length; i++) { rgb[i * 3] = bd[i * 4]; rgb[i * 3 + 1] = bd[i * 4 + 1]; rgb[i * 3 + 2] = bd[i * 4 + 2]; }
  const fr = pushPull(rgb, wt, bw, bh), fc = mk(bw, bh), fcx = fc.getContext('2d'), fd = fcx.createImageData(bw, bh);
  for (let i = 0; i < wt.length; i++) { const nz = (Math.random() - 0.5) * 10 * (1 - wt[i]); fd.data[i * 4] = fr[i * 3] + nz; fd.data[i * 4 + 1] = fr[i * 3 + 1] + nz; fd.data[i * 4 + 2] = fr[i * 3 + 2] + nz; fd.data[i * 4 + 3] = 255; }
  fcx.putImageData(fd, 0, 0);
  const holeM = scaledC(bm, W, H), fill = scaledC(fc, W, H), fl = fill.getContext('2d'); fl.globalCompositeOperation = 'destination-in'; fl.drawImage(holeM, 0, 0);
  const bg = scaledC(src, W, H); bg.getContext('2d').drawImage(fill, 0, 0);
  const fgB = await saveBlob(await toBlobP(fg, 'image/png')), bgB = await saveBlob(await toBlobP(bg, 'image/jpeg', 0.9));
  await loadImg(fgB); await loadImg(bgB);
  return { fg: fgB, bg: bgB, cx: sx / n / pw, cy: sy / n / ph, mode: 'zoom', amt: 0.7 };
};
const drawPop = (ctx, c, rect, W, H, p, lt) => {
  const P0 = c.pop, A = P0.amt ?? 0.7, ax = rect.x + rect.w * P0.cx, ay = rect.y + rect.h * P0.cy;
  let sb = 1.06, sf = 1.04, bx = 0, by = 0, fx = 0, fy = 0;
  if (P0.mode === 'zoom') { sb = 1.1 - 0.06 * A * p; sf = 1.04 + 0.14 * A * p; }
  else if (P0.mode === 'orbit') { sb = 1.12; sf = 1.06; bx = -(p - 0.5) * W * 0.08 * A; fx = (p - 0.5) * W * 0.05 * A; }
  else if (P0.mode === 'rise') { sb = 1.12; sf = 1.06; by = (p - 0.5) * H * 0.06 * A; fy = -(p - 0.5) * H * 0.04 * A; }
  else if (P0.mode === 'float') { sb = 1.06 + 0.04 * p * A; sf = 1.05 + 0.025 * Math.sin(lt * 1.4) * A; fy = Math.sin(lt * 2.2) * H * 0.014 * A; fx = Math.sin(lt * 1.1) * W * 0.008 * A; }
  const tr = (sc, dx, dy) => ({ x: ax + (rect.x - ax) * sc + dx, y: ay + (rect.y - ay) * sc + dy, w: rect.w * sc, h: rect.h * sc });
  if (glDraw(IMGS.get(P0.bg), W, H, tr(sb, bx, by), c)) ctx.drawImage(glc, 0, 0);
  if (glDraw(IMGS.get(P0.fg), W, H, tr(sf, fx, fy), c)) ctx.drawImage(glc, 0, 0);
};
const POPM = [['zoom', 'ぐっと寄る'], ['orbit', '横に回る'], ['rise', '上に上がる'], ['float', 'ふわふわ']];
const popSheet = c => {
  const g = () => { const x = segs().find(q => q.c === c); return x; };
  if (!c.pop) return openSheet(`<div class="sh">飛び出す写真</div><p class="note">写真の中の人をAIで見つけて、人と背景を分けて別々に動かします。カメラが回りこんだように、写真が立体的に見えます。(端末の中だけで動きます。はじめては少し時間がかかります)</p><button class="btn" data-a="go">人を見つけて飛び出させる</button>`, {
    go: async () => { closeSheet(); busy(true, '人を探しています…<br>(はじめては少し時間がかかります)'); let r = null; try { r = await buildPop(c); } catch (e) { console.error(e); } busy(false); if (!r) return toast('人が見つかりませんでした。人がうつった写真でためしてください'); c.pop = r; c.mo = 'none'; commit(); refresh(); popSheet(c); const x = g(); previewRange(x.s, x.e - x.s); },
  }, { low: true });
  openSheet(`<div class="sh">飛び出す写真<button data-a="off">やめる</button></div>${chips('m', POPM, c.pop.mode)}${slider('a', '強さ', Math.round((c.pop.amt ?? 0.7) * 100), 10, 100, 1, '%')}<p class="note">写真の長さを3〜5秒にすると、きれいに見えます。</p>`, {
    m: v => { c.pop.mode = v; commit(); popSheet(c); const x = g(); previewRange(x.s, x.e - x.s); },
    a: v => { c.pop.amt = v / 100; E.dirty = true; }, aEnd: () => { commit(); const x = g(); previewRange(x.s, x.e - x.s); },
    off: () => { c.pop = null; commit(); refresh(); closeSheet(); toast('元の写真にもどしました'); },
  }, { low: true });
};

/* ---------- 流れる写真(なぞった所だけ、なぞった向きに流れつづける) ---------- */
const FLOW_L = 3;   // くり返しの長さ(秒)
const FL = (() => {
  const cv = mk(2, 2), gl = cv.getContext('webgl', { premultipliedAlpha: false, preserveDrawingBuffer: true, antialias: false }); if (!gl) return null;
  const vs = 'attribute vec2 p;varying vec2 uv;void main(){uv=p;gl_Position=vec4(p.x*2.0-1.0,1.0-p.y*2.0,0.0,1.0);}';
  const fs = `precision highp float;varying vec2 uv;uniform sampler2D im,fl;uniform float ph,L;uniform vec2 sc;
void main(){vec4 f=texture2D(fl,uv);vec2 v=(f.rg-0.5)*2.0*f.b*sc;vec2 u1=uv-v*ph*L;vec2 u2=uv-v*(ph-1.0)*L;float w=smoothstep(0.0,1.0,ph);gl_FragColor=mix(texture2D(im,u1),texture2D(im,u2),w);}`;
  const sh = (t, src) => { const x = gl.createShader(t); gl.shaderSource(x, src); gl.compileShader(x); return x; };
  const pr = gl.createProgram(); gl.attachShader(pr, sh(gl.VERTEX_SHADER, vs)); gl.attachShader(pr, sh(gl.FRAGMENT_SHADER, fs)); gl.linkProgram(pr); if (!gl.getProgramParameter(pr, gl.LINK_STATUS)) return null; gl.useProgram(pr);
  const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW);
  const lp = gl.getAttribLocation(pr, 'p'); gl.enableVertexAttribArray(lp); gl.vertexAttribPointer(lp, 2, gl.FLOAT, false, 0, 0);
  const mkT = u => { const t = gl.createTexture(); gl.activeTexture(gl.TEXTURE0 + u); gl.bindTexture(gl.TEXTURE_2D, t); [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T].forEach(k => gl.texParameteri(gl.TEXTURE_2D, k, gl.CLAMP_TO_EDGE)); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR); return t; };
  const tI = mkT(0), tF = mkT(1);
  gl.uniform1i(gl.getUniformLocation(pr, 'im'), 0); gl.uniform1i(gl.getUniformLocation(pr, 'fl'), 1);
  return { cv, gl, tI, tF, U: { ph: gl.getUniformLocation(pr, 'ph'), L: gl.getUniformLocation(pr, 'L'), sc: gl.getUniformLocation(pr, 'sc') }, img: null, fld: null };
})();
const FIELDS = new Map();   // clipId -> { key, cv }
const buildField = (fw, iw, ih) => {   // なぞった線 → 流れの向きと強さ(小さな絵)
  const G = 72, Gh = Math.max(8, Math.round(G * ih / iw)), vx = new Float32Array(G * Gh), vy = new Float32Array(G * Gh), m = new Float32Array(G * Gh);
  for (const st of fw.st) {
    const r = Math.max(1, st.r * G), pts = st.p;
    const stamp = (x, y, dx, dy) => { const cx = x * G, cy = y * Gh, R = Math.ceil(r * 1.3); for (let j = Math.floor(cy - R); j <= cy + R; j++) for (let i = Math.floor(cx - R); i <= cx + R; i++) { if (i < 0 || j < 0 || i >= G || j >= Gh) continue; const d = Math.hypot(i + 0.5 - cx, j + 0.5 - cy) / r; if (d > 1.3) continue; const w = d < 0.7 ? 1 : Math.max(0, 1 - (d - 0.7) / 0.6), k = j * G + i; if (st.e) { m[k] = Math.min(m[k], 1 - w); continue; } vx[k] += dx * w; vy[k] += dy * w; m[k] = Math.max(m[k], w); } };
    for (let i = 1; i < pts.length; i++) {
      const [x0, y0] = pts[i - 1], [x1, y1] = pts[i]; let dx = (x1 - x0) * iw, dy = (y1 - y0) * ih; const l = Math.hypot(dx, dy) || 1; dx /= l; dy /= l;
      const n = Math.max(1, Math.ceil(Math.hypot((x1 - x0) * G, (y1 - y0) * Gh) * 2)); for (let s = 0; s <= n; s++) stamp(x0 + (x1 - x0) * s / n, y0 + (y1 - y0) * s / n, dx, dy);
    }
    if (pts.length === 1 && st.e) stamp(pts[0][0], pts[0][1], 0, 0);
  }
  // ならす
  for (let pass = 0; pass < 2; pass++) { const ax = Float32Array.from(vx), ay = Float32Array.from(vy); for (let j = 0; j < Gh; j++) for (let i = 0; i < G; i++) { let sx = 0, sy = 0; for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) { const ii = clamp(i + a, 0, G - 1), jj = clamp(j + b, 0, Gh - 1); sx += ax[jj * G + ii]; sy += ay[jj * G + ii]; } vx[j * G + i] = sx; vy[j * G + i] = sy; } }
  const cv = mk(G, Gh), x = cv.getContext('2d'), d = x.createImageData(G, Gh);
  for (let k = 0; k < m.length; k++) { const l = Math.hypot(vx[k], vy[k]); const ux = l > 1e-4 ? vx[k] / l : 0, uy = l > 1e-4 ? vy[k] / l : 0; d.data[k * 4] = Math.round(128 + ux * 127); d.data[k * 4 + 1] = Math.round(128 + uy * 127); d.data[k * 4 + 2] = Math.round(clamp(m[k], 0, 1) * 255); d.data[k * 4 + 3] = 255; }
  x.putImageData(d, 0, 0); return cv;
};
const fieldOf = (c, iw, ih) => { const key = JSON.stringify(c.flow.st) + iw + 'x' + ih; let f = FIELDS.get(c.id); if (!f || f.key !== key) { f = { key, cv: buildField(c.flow, iw, ih) }; FIELDS.set(c.id, f); } return f.cv; };
const flowFrame = (c, img, lt, sp) => {
  if (!FL) return null;
  const { gl, cv } = FL, iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height, k = Math.min(1, 1280 / Math.max(iw, ih)), W = Math.round(iw * k), H = Math.round(ih * k);
  if (cv.width !== W || cv.height !== H) { cv.width = W; cv.height = H; }
  if (FL.img !== img) { gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, FL.tI); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img); FL.img = img; }
  const fc = fieldOf(c, iw, ih); if (FL.fld !== fc) { gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, FL.tF); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, fc); FL.fld = fc; }
  const s = sp ?? c.flow.sp ?? 0.02;
  gl.viewport(0, 0, W, H); gl.uniform1f(FL.U.ph, ((lt % FLOW_L) + FLOW_L) % FLOW_L / FLOW_L); gl.uniform1f(FL.U.L, FLOW_L); gl.uniform2f(FL.U.sc, s, s * iw / ih);
  gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4); return cv;
};

/* 流れる写真の編集画面 */
let FE = null;
const openFlowEd = c => {
  const im = IMGS.get(c.b); if (!im) return;
  if (!FL) return toast('この端末では使えません');
  pause();
  FE = { c, im, st: JSON.parse(JSON.stringify((c.flow && c.flow.st) || [])), sp: (c.flow && c.flow.sp) || 0.02, r: 0.06, erase: false, cur: null, t0: performance.now(), showOv: true, ovT: 0 };
  show('flowEd'); feTools(); feFit();
  if (!FE.st.length) setTimeout(() => toast('動かしたい所(川・雲・髪など)を、流したい向きに指でなぞってください'), 300);
  requestAnimationFrame(feLoop);
};
const feCv = $('#feCv'), feOv = $('#feOv');
const feFit = () => { const st = $('#feStage'), iw = FE.im.naturalWidth, ih = FE.im.naturalHeight, k = Math.min((st.clientWidth - 8) / iw, (st.clientHeight - 8) / ih), w = Math.floor(iw * k), h = Math.floor(ih * k); for (const cv of [feCv, feOv]) { cv.style.width = w + 'px'; cv.style.height = h + 'px'; } const dk = Math.min(2, devicePixelRatio || 1); feCv.width = feOv.width = Math.round(w * dk); feCv.height = feOv.height = Math.round(h * dk); };
const feTools = () => {
  $('#feTools').innerHTML = `<div class="chips"><button data-fe="draw" class="${!FE.erase ? 'on' : ''}">〰 なぞる</button><button data-fe="erase" class="${FE.erase ? 'on' : ''}">⌫ 消す</button><button data-fe="undo">↶ 1つもどす</button><button data-fe="clear">全部消す</button><button data-fe="ov" class="${FE.showOv ? 'on' : ''}">なぞった所を見せる</button></div>
  ${slider('fr', '太さ', Math.round(FE.r * 100), 2, 20, 1)}${slider('fs', '速さ', Math.round(FE.sp * 1000), 4, 60, 1)}`;
};
$('#feTools').addEventListener('click', e => { const b = e.target.closest('[data-fe]'); if (!b) return; const k = b.dataset.fe;
  if (k === 'draw') FE.erase = false; else if (k === 'erase') FE.erase = true; else if (k === 'undo') FE.st.pop(); else if (k === 'clear') FE.st = []; else if (k === 'ov') FE.showOv = !FE.showOv;
  feTools(); });
$('#feTools').addEventListener('input', e => { const b = e.target.closest('[data-i]'); if (!b) return; const o = b.parentElement.querySelector('output'); if (o) o.textContent = b.value; if (b.dataset.i === 'fr') FE.r = b.value / 100; else FE.sp = b.value / 1000; });
const fePt = e => { const r = feOv.getBoundingClientRect(); return [clamp((e.clientX - r.left) / r.width, 0, 1), clamp((e.clientY - r.top) / r.height, 0, 1)]; };
feOv.addEventListener('pointerdown', e => { e.preventDefault(); FE.cur = { p: [fePt(e)], r: FE.r, e: FE.erase || undefined }; FE.st.push(FE.cur); FE.ovT = performance.now(); });
feOv.addEventListener('pointermove', e => { if (!FE || !FE.cur) return; const q = fePt(e), l = FE.cur.p[FE.cur.p.length - 1]; if (Math.hypot(q[0] - l[0], q[1] - l[1]) > 0.012) FE.cur.p.push(q); FE.ovT = performance.now(); });
const feUp = () => { if (!FE || !FE.cur) return; if (FE.cur.p.length < 2 && !FE.cur.e) FE.st.pop(); FE.cur = null; };
feOv.addEventListener('pointerup', feUp); feOv.addEventListener('pointercancel', feUp);
const feLoop = now => {
  if (!FE || !$('#flowEd').classList.contains('on')) return;
  requestAnimationFrame(feLoop);
  const x = feCv.getContext('2d'), W = feCv.width, H = feCv.height, tmpC = { id: 'fe', flow: { st: FE.st, sp: FE.sp } };
  const lt = (now - FE.t0) / 1000;
  if (FE.st.some(s => !s.e)) { const f = flowFrame(tmpC, FE.im, lt, FE.sp); x.drawImage(f || FE.im, 0, 0, W, H); } else x.drawImage(FE.im, 0, 0, W, H);
  const o = feOv.getContext('2d'); o.clearRect(0, 0, W, H);
  if (FE.showOv || FE.cur) {   // なぞった所(青)と向き(矢印)
    const f = fieldOf(tmpC, FE.im.naturalWidth, FE.im.naturalHeight), d = f.getContext('2d').getImageData(0, 0, f.width, f.height).data, cw = W / f.width, ch = H / f.height;
    o.save(); o.globalAlpha = FE.cur ? 0.45 : 0.28; o.fillStyle = '#3d8bff';
    for (let j = 0; j < f.height; j++) for (let i = 0; i < f.width; i++) { const m = d[(j * f.width + i) * 4 + 2] / 255; if (m > 0.1) { o.globalAlpha = (FE.cur ? 0.45 : 0.28) * m; o.fillRect(i * cw, j * ch, cw + 0.5, ch + 0.5); } }
    o.globalAlpha = 0.9; o.strokeStyle = '#fff'; o.lineWidth = Math.max(1.5, W / 300);
    const step = 6; for (let j = step / 2 | 0; j < f.height; j += step) for (let i = step / 2 | 0; i < f.width; i += step) { const k = (j * f.width + i) * 4, m = d[k + 2] / 255; if (m < 0.5) continue; const ux = (d[k] - 128) / 127, uy = (d[k + 1] - 128) / 127; if (Math.hypot(ux, uy) < 0.3) continue; const cx = (i + 0.5) * cw, cy = (j + 0.5) * ch, L = cw * 2.2; o.beginPath(); o.moveTo(cx - ux * L / 2, cy - uy * L / 2); o.lineTo(cx + ux * L / 2, cy + uy * L / 2); o.lineTo(cx + ux * L / 2 - (ux - uy * 0.6) * L * 0.35, cy + uy * L / 2 - (uy + ux * 0.6) * L * 0.35); o.moveTo(cx + ux * L / 2, cy + uy * L / 2); o.lineTo(cx + ux * L / 2 - (ux + uy * 0.6) * L * 0.35, cy + uy * L / 2 - (uy - ux * 0.6) * L * 0.35); o.stroke(); }
    o.restore();
  }
};
$('#feCancel').onclick = () => { FE = null; show('editor'); refresh(); };
$('#feDone').onclick = () => { const c = FE.c; c.flow = FE.st.length ? { st: FE.st, sp: FE.sp } : null; FE = null; FIELDS.delete(c.id); show('editor'); commit(); refresh(); if (c.flow) { const g = segs().find(q => q.c === c); previewRange(g.s, g.e - g.s); toast('流れる写真にしました'); } };

/* 1コマを描く */
const sizeCanvas = (W, H) => { for (const c of [out, base, held, tmp]) if (c.width !== W || c.height !== H) { c.width = W; c.height = H; } };
const E = { t: 0, playing: false, last: 0, idx: -1, heldId: null, baseId: null, dirty: true, exp: null, scrolling: false };
const render = t => {
  const W = out.width, H = out.height, sg = segs(), g = segAt(t);
  octx.fillStyle = '#000'; octx.fillRect(0, 0, W, H);
  if (g) {
    const c = g.c, lt = t - g.s, prev = sg[g.i - 1], next = sg[g.i + 1];
    const td = prev ? Math.min(TD, (g.e - g.s) / 2, (prev.e - prev.s) / 2) : 0;
    const inTr = prev && c.tr !== 'none' && lt < td, k = inTr ? ease(lt / td) : 1;
    const ok = drawClip(bctx, g, t, W, H, inTr && c.tr === 'zoom' ? { zoom: 1.35 - 0.35 * k } : {});
    if (!ok && E.baseId === c.id) { /* まだ絵がない時は前のまま */ }
    if (inTr && ['dissolve', 'wipe', 'slide', 'zoom'].includes(c.tr)) {
      const hv = E.heldId === prev.c.id;
      if (c.tr === 'dissolve' || c.tr === 'zoom') { if (hv) { bctx.save(); bctx.globalAlpha = 1 - k; bctx.drawImage(held, 0, 0); bctx.restore(); } }
      else if (c.tr === 'wipe') { bctx.save(); bctx.beginPath(); bctx.rect(W * k, 0, W, H); bctx.clip(); if (hv) bctx.drawImage(held, 0, 0); else { bctx.fillStyle = '#000'; bctx.fillRect(0, 0, W, H); } bctx.restore(); bctx.fillStyle = '#fff'; bctx.fillRect(W * k - 2, 0, 4, H); }
      else if (c.tr === 'slide') { tctx.drawImage(base, 0, 0); bctx.fillStyle = '#000'; bctx.fillRect(0, 0, W, H); if (hv) bctx.drawImage(held, -W * k, 0); bctx.drawImage(tmp, W * (1 - k), 0); }
    } else if (ok) E.baseId = c.id;
    octx.drawImage(base, 0, 0);
    // 黒・白でつなぐ
    const ov = (col, a) => { if (a <= 0) return; octx.save(); octx.globalAlpha = Math.min(1, a); octx.fillStyle = col; octx.fillRect(0, 0, W, H); octx.restore(); };
    if (prev && (c.tr === 'fade' || c.tr === 'white') && lt < td / 2) ov(c.tr === 'fade' ? '#000' : '#fff', 1 - lt / (td / 2));
    { let m = 0; if (prev && c.tr === 'pixel' && lt < td / 2) m = 1 - lt / (td / 2); if (next && next.c.tr === 'pixel') { const tdn = Math.min(TD, (next.e - next.s) / 2, (g.e - g.s) / 2), r = g.e - t; if (r < tdn / 2) m = Math.max(m, 1 - r / (tdn / 2)); }
      if (m > 0.02) { tctx.drawImage(out, 0, 0); pixelate(W, H, Math.max(6, 160 * Math.pow(1 - m, 2))); upDraw(); } }
    if (next && (next.c.tr === 'fade' || next.c.tr === 'white')) { const tdn = Math.min(TD, (next.e - next.s) / 2, (g.e - g.s) / 2), r = g.e - t; if (r < tdn / 2) ov(next.c.tr === 'fade' ? '#000' : '#fff', 1 - r / (tdn / 2)); }
  }
  applyFx(t, W, H);
  TBOX.clear();
  for (const T of P.texts) if (t >= T.s && t < T.s + T.d) drawText(octx, T, t, W, H);
  if (!E.exp) placeTBox();
};

/* ---------- 再生 ---------- */
const vidTarget = (g, t) => g.c.in + (t - g.s) * g.c.speed;
const enterClip = i => {
  const sg = segs(), g = sg[i];
  // 前のクリップの最後の絵をとっておく(重ねる・スライド用)
  const prev = sg[i - 1]; if (prev && E.baseId === prev.c.id) { hctx.drawImage(base, 0, 0); E.heldId = prev.c.id; }
  for (const [id, v] of VIDS) if (id !== g.c.id && !v.paused) v.pause();
  E.idx = i;
  if (g.c.k === 'v') { const v = vidOf(g.c), tg = vidTarget(g, E.t); if (Math.abs(v.currentTime - tg) > 0.08) v.currentTime = tg; v.playbackRate = g.c.speed; v.play().catch(() => { }); }
};
const syncAudio = () => {
  const t = E.t, sg = segs(), g = segAt(t);
  for (const x of sg) {
    if (x.c.k !== 'v') continue;
    let v = 0;
    if (g && x === g && E.playing) {
      v = x.c.vol * (P.mute ? 0 : 1); const lt = t - x.s, r = x.e - t;
      if (lt < 0.15) v *= lt / 0.15; if (r < 0.15) v *= Math.max(0, r / 0.15);
    }
    setGain('c:' + x.c.id, v);
  }
  for (const a of P.auds) {
    const el = audOf(a), on = E.playing && t >= a.s && t < a.s + a.d, tg = a.off + (t - a.s);
    if (on) {
      if (el.paused) { if (Math.abs(el.currentTime - tg) > 0.05) el.currentTime = tg; el.play().catch(() => { }); }
      else if (Math.abs(el.currentTime - tg) > 0.3) el.currentTime = tg;
      const lt = t - a.s, r = a.s + a.d - t; let v = a.vol;
      if (a.fi > 0 && lt < a.fi) v *= lt / a.fi; if (a.fo > 0 && r < a.fo) v *= r / a.fo;
      setGain('a:' + a.id, v);
    } else { if (!el.paused) el.pause(); setGain('a:' + a.id, 0); }
  }
};
const play = () => {
  if (!P) return; const T = total(); if (T <= 0) return toast('まず動画か写真を入れてください');
  if (E.t >= T - 0.05) E.t = 0;
  ensureAudio(); unlockMedia(); if (AU.mon) AU.mon.gain.value = E.exp ? 0 : 1;
  E.playing = true; E.last = performance.now(); E.idx = -1; $('#play').textContent = '❚❚';
};
const pause = () => {
  E.playing = false; $('#play').textContent = '▶';
  for (const v of VIDS.values()) v.pause(); for (const el of AUDS.values()) el.pause();
  syncAudio(); E.dirty = true;
};
const seek = t => {
  E.t = clamp(t, 0, total()); if (E.playing) { E.idx = -1; return; }
  const g = segAt(E.t);
  if (g && g.c.k === 'v') { const v = vidOf(g.c), tg = vidTarget(g, E.t); if (Math.abs(v.currentTime - tg) > 0.02) { if (v.seeking) v._pend = tg; else v.currentTime = tg; } }
  E.dirty = true;
};
const tick = now => {
  requestAnimationFrame(tick);
  if (!P || !$('#editor').classList.contains('on')) return;
  const dt = Math.min(0.1, (now - E.last) / 1000); E.last = now;
  for (const v of VIDS.values()) if (v._pend !== undefined && !v.seeking) { v.currentTime = v._pend; v._pend = undefined; }
  if (E.playing) {
    const sg = segs(), T = total(); let g = segAt(E.t);
    if (g) {
      if (g.i !== E.idx) enterClip(g.i);
      if (g.c.k === 'v') {
        const v = vidOf(g.c), end = Math.min(g.c.out, isFinite(v.duration) && v.duration ? v.duration : g.c.out) - 0.03;
        if (v.ended || (!v.seeking && v.currentTime >= end)) E.t = g.e;
        else if (!v.paused && !v.seeking && v.readyState >= 2) E.t = Math.max(E.t, g.s + (v.currentTime - g.c.in) / g.c.speed);
        else if (v.paused && v.readyState >= 2 && !v.seeking) v.play().catch(() => { });
      } else E.t += dt;
      // 次の動画を前もって用意
      const nx = sg[g.i + 1]; if (nx && nx.c.k === 'v' && g.e - E.t < 1.2) { const v2 = vidOf(nx.c); if (v2.paused && Math.abs(v2.currentTime - nx.c.in) > 0.05 && !v2.seeking) v2.currentTime = nx.c.in; }
    } else E.t += dt;
    if (E.t >= T) { E.t = T; if (E.exp) { render(Math.max(0, T - 0.001)); return finishExport(); } pause(); }
    syncAudio(); render(Math.min(E.t, Math.max(0, T - 0.001))); showTime(); if (!E.exp) follow();
    if (E.exp) $('#recBar').style.width = (E.t / T * 100).toFixed(1) + '%';
  } else if (E.dirty) { E.dirty = false; render(Math.min(E.t, Math.max(0, total() - 0.001))); showTime(); }
};
requestAnimationFrame(tick);
$('#play').onclick = () => E.playing ? pause() : play();
const showTime = () => { $('#tnow').textContent = fmt(E.t); $('#ttot').textContent = fmt(total()); };

/* ---------- タイムライン ---------- */
const tl = $('#tl'), tlIn = $('#tlIn');
let progScroll = -1;
const pad = () => tl.clientWidth / 2;
const follow = () => { const x = Math.round(E.t * S.pps); if (Math.abs(tl.scrollLeft - x) >= 1) { progScroll = x; tl.scrollLeft = x; } };
tl.addEventListener('scroll', () => {
  if (progScroll >= 0 && Math.abs(tl.scrollLeft - progScroll) <= 1) { progScroll = -1; return; }
  progScroll = -1; if (E.playing && !E.exp) pause();
  seek(tl.scrollLeft / S.pps);
}, { passive: true });
const thumbAt = (c, st) => { if (!c.th || !c.th.length) return ''; return c.th[clamp(Math.round(st / c.tw - 0.5), 0, c.th.length - 1)]; };
const HD = '<i class="hd l" data-h="l"></i><i class="hd r" data-h="r"></i>';
const drawTL = () => {
  if (!P) return;
  const pd = pad(), T = total(), pps = S.pps, W = Math.max(T * pps, 1) + pd * 2;
  tlIn.style.width = W + 'px';
  for (const r of ['vrow', 'trow', 'arow']) $('#' + r).style.left = pd + 'px';
  // めもり
  const step = pps >= 90 ? 1 : pps >= 40 ? 2 : pps >= 18 ? 5 : 10; let tk = '';
  for (let s = 0; s <= T + 0.001; s += step) tk += `<span style="left:${pd + s * pps}px">${fmt(s).replace(/\.\d$/, '')}</span>`;
  $('#ticks').innerHTML = tk;
  const sg = segs(), sel = S.sel || {};
  $('#vrow').innerHTML = sg.map(g => {
    const c = g.c, w = Math.max(6, (g.e - g.s) * pps - 2), x = g.s * pps;
    let inner = '';
    if (c.k === 'c') inner = `<span>${c.text || '色'}</span>`;
    else { const tw = Math.max(20, 62 * (c.aw / c.ah)), n = Math.ceil(w / tw); for (let i = 0; i < n && i < 400; i++) { const st = c.k === 'v' ? c.in + (i * tw / pps) * c.speed : 0; inner += `<img src="${c.k === 'v' ? thumbAt(c, st) : (c.th[0] || '')}" style="width:${tw}px">`; } }
    const bg = c.k === 'c' ? (String(c.color).startsWith('g:') ? `background:linear-gradient(90deg,${c.color.slice(2)})` : `background:${c.color}`) : '';
    return `<div class="clip ${c.k === 'c' ? 'color' : ''} ${sel.k === 'c' && sel.id === c.id ? 'on' : ''}" data-c="${c.id}" style="left:${x}px;width:${w}px;${bg}">${inner}<span class="cd">${(g.e - g.s).toFixed(1)}s</span>${c.speed !== 1 && c.k === 'v' ? `<span class="sp">${c.speed}x</span>` : ''}${sel.k === 'c' && sel.id === c.id ? HD : ''}</div>`
      + (g.i > 0 ? `<button class="tr ${c.tr !== 'none' ? 'has' : ''}" data-tr="${c.id}" style="left:${x - 1}px">${c.tr !== 'none' ? '⧓' : '+'}</button>` : '');
  }).join('') + `<span class="lab">映像</span>`;
  $('#frow').style.left = pd + 'px';
  $('#frow').innerHTML = P.fxs.map(f => `<div class="bar ${sel.k === 'f' && sel.id === f.id ? 'on' : ''}" data-fx="${f.id}" style="left:${f.s * pps}px;width:${Math.max(8, f.d * pps - 2)}px">✨ ${FXN[f.k] || ''}${sel.k === 'f' && sel.id === f.id ? HD : ''}</div>`).join('') + `<span class="lab">効果</span>`;
  $('#trow').innerHTML = P.texts.map(T => `<div class="bar ${sel.k === 't' && sel.id === T.id ? 'on' : ''}" data-t="${T.id}" style="left:${T.s * pps}px;width:${Math.max(8, T.d * pps - 2)}px">Aa ${esc((T.text || '').replace(/\n/g, ' '))}${sel.k === 't' && sel.id === T.id ? HD : ''}</div>`).join('') + `<span class="lab">文字</span>`;
  $('#arow').innerHTML = P.auds.map(a => `<div class="bar ${a.rec ? 'rec' : ''} ${sel.k === 'a' && sel.id === a.id ? 'on' : ''}" data-au="${a.id}" style="left:${a.s * pps}px;width:${Math.max(8, a.d * pps - 2)}px">${a.rec ? '🎙' : '♪'} ${esc(a.name || '')}${sel.k === 'a' && sel.id === a.id ? HD : ''}</div>`).join('') + `<span class="lab">音</span>`;
  follow();
};
tlIn.addEventListener('click', e => {
  if (tdrag || noClick) return;
  const tr = e.target.closest('[data-tr]'); if (tr) { S.sel = { k: 'c', id: tr.dataset.tr }; refresh(); return transSheet(); }
  const c = e.target.closest('[data-c]'), t = e.target.closest('[data-t]'), a = e.target.closest('[data-au]'), fx = e.target.closest('[data-fx]');
  const ns = c ? { k: 'c', id: c.dataset.c } : t ? { k: 't', id: t.dataset.t } : a ? { k: 'a', id: a.dataset.au } : fx ? { k: 'f', id: fx.dataset.fx } : null;
  S.sel = ns && !(S.sel && S.sel.id === ns.id) ? ns : null;
  if (S.sel && !localStorage.getItem('ma-hd')) { hint(S.sel.k === 'c' ? '黄色の端を指で動かすと、長さを変えられます' : '黄色の端で長さ、まん中をつかむと位置を動かせます'); try { localStorage.setItem('ma-hd', '1'); } catch { } }
  if (S.sel && S.sel.k === 't') { const T = findSel(); if (E.t < T.s || E.t >= T.s + T.d) { seek(T.s + Math.min(0.5, T.d / 2)); follow(); } }
  refresh();
});
/* タイムラインで、端を引っぱって長さを変える・つかんで動かす */
let tdrag = null, noClick = false;
const layoutTL = () => {   // 作り直さずに、位置と幅だけ直す(指で動かしている間)
  const pps = S.pps, T = total(), vr = $('#vrow');
  tlIn.style.width = Math.max(T * pps, 1) + pad() * 2 + 'px';
  for (const g of segs()) {
    const el = vr.querySelector(`[data-c="${g.c.id}"]`); if (el) { el.style.left = g.s * pps + 'px'; el.style.width = Math.max(6, (g.e - g.s) * pps - 2) + 'px'; el.querySelector('.cd').textContent = (g.e - g.s).toFixed(1) + 's'; }
    const tr = vr.querySelector(`[data-tr="${g.c.id}"]`); if (tr) tr.style.left = g.s * pps - 1 + 'px';
  }
  for (const [arr, row, key] of [[P.texts, '#trow', 't'], [P.auds, '#arow', 'au'], [P.fxs, '#frow', 'fx']]) for (const o of arr) { const el = $(row).querySelector(`[data-${key}="${o.id}"]`); if (el) { el.style.left = o.s * pps + 'px'; el.style.width = Math.max(8, o.d * pps - 2) + 'px'; } }
};
const snapPts = self => { const p = [0, tdrag.t0]; for (const g of segs()) p.push(g.s, g.e); for (const o of [...P.texts, ...P.auds, ...P.fxs]) if (o !== self) p.push(o.s, o.s + o.d); return p; };
const snap = (t, pts) => { const th = 9 / S.pps; let best = t, bd = th; for (const q of pts) { const d = Math.abs(q - t); if (d < bd) { bd = d; best = q; } } return best; };
tlIn.addEventListener('pointerdown', e => {
  const h = e.target.closest('.hd'), bar = e.target.closest('.bar.on');
  if (!h && !bar) return;
  const x = findSel(); if (!x) return;
  e.preventDefault(); if (E.playing) pause();
  tdrag = { side: h ? h.dataset.h : 'm', x0: e.clientX, o: JSON.parse(JSON.stringify(x)), x, k: S.sel.k, t0: E.t, moved: false };
  tdrag.pts = snapPts(x);
});
window.addEventListener('pointermove', e => {
  if (!tdrag) return;
  const D = tdrag, dt = (e.clientX - D.x0) / S.pps, { x, o, side } = D;
  if (!D.moved && Math.abs(e.clientX - D.x0) < 3) return;
  D.moved = true; e.preventDefault();
  let show = 0, label = '';
  if (D.k === 'c') {
    if (x.k === 'v') { if (side === 'r') x.out = clamp(o.out + dt * o.speed, o.in + 0.2, o.src); else x.in = clamp(o.in + dt * o.speed, 0, o.out - 0.2); }
    else x.dur = clamp(side === 'r' ? o.dur + dt : o.dur - dt, 0.3, 60);
    const g = segs().find(q => q.c === x); show = side === 'r' ? g.e - 0.04 : g.s; label = `${(g.e - g.s).toFixed(1)}秒`;
  } else {
    const isA = D.k === 'a', minS = isA ? Math.max(0, o.s - o.off) : 0, maxE = isA ? o.s + (o.src - o.off) : Infinity;
    if (side === 'l') { x.s = clamp(snap(o.s + dt, D.pts), minS, o.s + o.d - 0.3); x.d = o.s + o.d - x.s; if (isA) x.off = o.off + (x.s - o.s); show = x.s + 0.02; }
    else if (side === 'r') { const en = clamp(snap(o.s + o.d + dt, D.pts), o.s + 0.3, maxE); x.d = en - o.s; show = en - 0.05; }
    else { let ns = Math.max(0, o.s + dt); const a = snap(ns, D.pts); if (a !== ns) ns = a; else { const b = snap(ns + o.d, D.pts); if (b !== ns + o.d) ns = Math.max(0, b - o.d); } x.s = ns; show = ns + 0.02; }
    label = side === 'm' ? `${fmt(x.s)} から` : `${x.d.toFixed(1)}秒`;
  }
  layoutTL(); hint(label);
  const t = clamp(show, 0, Math.max(0, total() - 0.001)); E.t = t;
  const g = segAt(t); if (g && g.c.k === 'v') { const v = vidOf(g.c), tg = vidTarget(g, t); if (v.seeking) v._pend = tg; else v.currentTime = tg; }
  E.dirty = true;
}, { passive: false });
const endTDrag = () => {
  if (!tdrag) return; const D = tdrag; tdrag = null;
  if (D.moved) { noClick = true; setTimeout(() => { noClick = false; }, 50); commit(); drawTL(); seek(Math.min(D.t0, total())); follow(); }
};
window.addEventListener('pointerup', endTDrag); window.addEventListener('pointercancel', endTDrag);
document.querySelectorAll('.zoom button').forEach(b => b.onclick = () => { S.pps = clamp(S.pps * (b.dataset.z > 0 ? 1.5 : 1 / 1.5), 8, 300); drawTL(); });

/* ---------- 下のボタン ---------- */
const TB = (k, icon, n, cls = '') => `<button class="tb ${cls}" data-k="${k}"><b>${icon}</b>${n}</button>`;
const drawTools = () => {
  const x = findSel(); let h = '';
  if (!x) h = TB('add', '＋', '追加') + TB('text', 'Aa', '文字') + TB('fx', '✨', 'エフェクト') + TB('music', '♪', '音楽') + TB('bgm', '✦', 'おまかせ曲') + TB('rec', '🎙', '録音') + TB('card', '▭', '色の画面') + TB('allf', '◐', '全体の色') + TB('mute', P && P.mute ? '🔇' : '🔊', '元の音') + (S.clipb ? TB('paste', '📋', '貼り付け') : '');
  else if (S.sel.k === 'c') {
    h = TB('close', '✕', 'とじる', 'close') + TB('split', '✂', '分割') + TB('trim', '⇤⇥', x.k === 'v' ? 'カット' : '長さ');
    if (x.k === 'v') h += TB('speed', '⏩', '速さ') + TB('vol', '🔊', '音量') + TB('freeze', '📸', '静止画に') + TB('detach', '🎵', '音を分ける');
    if (x.k === 'i') h += TB('flowed', '〰', '流れる写真') + TB('pop', '⛰', '飛び出す');
    if (x.k !== 'c') h += TB('filter', '◐', 'フィルター') + TB('adj', '☀', '調整') + TB('motion', '⤢', '動き') + TB('view', '▣', '表示');
    else h += TB('color', '🎨', '色') + TB('cardtext', 'Aa', '文字をのせる');
    h += TB('trans', '⧓', '切りかえ') + (x.k !== 'c' ? TB('replace', '⇄', '差し替え') : '') + TB('stcopy', '🖌', '見た目コピー') + (S.style ? TB('stpaste', '🖍', '見た目貼る') : '') + TB('left', '←', '前へ') + TB('right', '→', '後ろへ') + TB('first', '⇤', 'いちばん前') + TB('last', '⇥', 'いちばん後ろ') + TB('jump', '⏮', 'はじめへ') + TB('dup', '⧉', '複製') + TB('copy', '⎘', 'コピー') + TB('del', '🗑', '削除', 'danger');
  } else if (S.sel.k === 't') h = TB('close', '✕', 'とじる', 'close') + TB('tedit', '✎', '編集') + TB('ttpl', '★', 'テンプレ') + TB('tfont', 'あ', '字体') + TB('tstyle', '🎨', '色・飾り') + TB('tanim', '✧', '動き') + TB('ttime', '⏱', '時間') + TB('tcenter', '⊕', '真ん中へ') + TB('tclip', '▭', 'この場面だけ') + TB('tfull', '↔', '最後まで') + TB('tfront', '⬆', 'いちばん上') + TB('tsplit', '✂', '分割') + TB('jump', '⏮', 'はじめへ') + TB('tdup', '⧉', '複製') + TB('copy', '⎘', 'コピー') + TB('tdel', '🗑', '削除', 'danger');
  else if (S.sel.k === 'f') h = TB('close', '✕', 'とじる', 'close') + TB('ftype', '✨', '種類') + TB('famt', '◑', '強さ') + TB('ftime', '⏱', '時間') + (x.k.startsWith('rpg') || x.k.startsWith('fg') ? TB('frpg', '✎', '名前・文字') : '') + TB('fplay', '▶', '見てみる') + TB('tclip', '▭', 'この場面だけ') + TB('tfull', '↔', '全体に') + TB('tsplit', '✂', '分割') + TB('jump', '⏮', 'はじめへ') + TB('fdup', '⧉', '複製') + TB('copy', '⎘', 'コピー') + TB('fdel', '🗑', '削除', 'danger');
  else h = TB('close', '✕', 'とじる', 'close') + TB('avol', '🔊', '音量') + TB('afade', '◢', 'フェード') + TB('atime', '⏱', '位置・長さ') + TB('asplit', '✂', '分割') + TB('afull', '↔', '動画に合わせる') + TB('jump', '⏮', 'はじめへ') + TB('adup', '⧉', '複製') + TB('copy', '⎘', 'コピー') + TB('adel', '🗑', '削除', 'danger');
  $('#tools').innerHTML = h; drawQbar(x);
};
/* 選んだときに画面の上に出る「すぐ使う」ボタン */
const QK = { c: ['del', 'dup', 'split'], t: ['tdel', 'tdup', 'tsplit'], f: ['fdel', 'fdup', 'tsplit'], a: ['adel', 'adup', 'asplit'] };
const drawQbar = x => {
  const q = $('#qbar'); if (!x) { if (q.classList.contains('on')) { q.classList.remove('on'); fitOut(); } return; }
  const [d, u, sp] = QK[S.sel.k];
  q.innerHTML = `<button data-k="${d}" class="danger">🗑 削除</button><button data-k="${u}">⧉ 複製</button><button data-k="${sp}">✂ 分割</button><button data-k="copy">⎘ コピー</button><button data-k="close" class="x">✕</button>`;
  q.classList.add('on'); fitOut();
};
$('#qbar').addEventListener('pointerdown', e => e.stopPropagation());
$('#qbar').addEventListener('click', e => { const b = e.target.closest('[data-k]'); if (b && TOOLS[b.dataset.k]) { if (E.playing) pause(); TOOLS[b.dataset.k](findSel()); } });
window.addEventListener('keydown', e => {
  if (!P || !$('#editor').classList.contains('on') || /INPUT|TEXTAREA/.test(document.activeElement.tagName) || $('#sheet').classList.contains('on')) return;
  const x = findSel(); if (!x) return;
  if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); TOOLS[QK[S.sel.k][0]](x); }
});
const fitOut = () => { const st = $('#stage'), w = st.clientWidth - 8, h = st.clientHeight - 8, k = Math.min(w / out.width, h / out.height); out.style.width = Math.floor(out.width * k) + 'px'; out.style.height = Math.floor(out.height * k) + 'px'; };
const refresh = () => { fitOut(); drawTL(); drawTools(); E.dirty = true; showTime(); $('#ratioBtn').textContent = P.ratio; };
$('#tools').addEventListener('click', e => { const b = e.target.closest('[data-k]'); if (b && TOOLS[b.dataset.k]) { if (E.playing) pause(); TOOLS[b.dataset.k](findSel()); } });

const TOOLS = {
  close: () => { S.sel = null; refresh(); },
  add: () => addMedia(),
  text: () => textNew(),
  music: () => musicAdd(),
  bgm: () => bgmSheet(),
  rec: () => recSheet(),
  card: () => { const c = newClip({ k: 'c', dur: 3, color: BGS[Math.floor(Math.random() * BGS.length)] }); insertClips([c]); S.sel = { k: 'c', id: c.id }; commit(); refresh(); colorSheet(c); },
  allf: () => filterSheet(null),
  mute: () => { P.mute = !P.mute; commit(); refresh(); toast(P.mute ? '動画の元の音を消しました' : '動画の元の音を出します'); },
  split: c => splitClip(c),
  trim: c => trimSheet(c),
  speed: c => openSheet(`<div class="sh">速さ</div>${chips('sp', [[0.25, '0.25x'], [0.5, '0.5x'], [0.75, '0.75x'], [1, '1x'], [1.5, '1.5x'], [2, '2x'], [3, '3x'], [4, '4x']], c.speed)}<p class="note">ゆっくり(スロー)や早送りにできます。</p>`, { sp: v => { c.speed = +v; commit(); refresh(); TOOLS.speed(c); } }, { low: true }),
  vol: c => { let t0; openSheet(`<div class="sh">音量<button data-a="m">${c.vol ? '消す' : 'もどす'}</button></div>${slider('v', '音量', Math.round(c.vol * 100), 0, 200, 1, '%')}<button class="btn sub" data-a="all">全部の動画をこの音量に</button>`, { v: v => { c.vol = v / 100; }, vEnd: () => commit(), m: () => { c.vol = c.vol ? 0 : 1; commit(); TOOLS.vol(c); }, all: () => { P.clips.forEach(x => { if (x.k === 'v') x.vol = c.vol; }); commit(); toast('全部の動画を同じ音量にしました'); } }, { low: true }); },
  filter: c => filterSheet(c),
  flowed: c => openFlowEd(c),
  pop: c => popSheet(c),
  adj: c => adjSheet(c),
  motion: c => openSheet(`<div class="sh">動き</div>${chips('m', MOTIONS, c.mo)}<p class="note">写真に動きをつけると、動画らしくなります。</p><button class="btn sub" data-a="all">全部の写真に動きをつける(おまかせ)</button>`, { m: v => { c.mo = v; commit(); refresh(); TOOLS.motion(c); }, all: () => { const m = ['in', 'right', 'out', 'left']; let i = 0; P.clips.forEach(x => { if (x.k === 'i') x.mo = m[i++ % 4]; }); commit(); refresh(); closeSheet(); toast('写真に動きをつけました'); } }, { low: true }),
  view: c => viewSheet(c),
  color: c => colorSheet(c),
  cardtext: c => { const g = segs().find(x => x.c === c); seek(g.s); textNew(g.s, g.e - g.s); },
  trans: c => transSheet(c),
  left: c => moveClip(c, -1), right: c => moveClip(c, 1),
  dup: c => { const n = JSON.parse(JSON.stringify(c)); n.id = uid(); P.clips.splice(P.clips.indexOf(c) + 1, 0, n); vidCopy(n); S.sel = { k: 'c', id: n.id }; commit(); refresh(); toast('複製しました'); },
  del: c => { P.clips = P.clips.filter(x => x !== c); S.sel = null; ensureMedia(); commit(); refresh(); seek(Math.min(E.t, total())); delToast(); },
  tedit: T => textEdit(T), tfont: T => fontSheet(T), tstyle: T => tstyleSheet(T),
  tanim: T => openSheet(`<div class="sh">出かたの動き</div>${chips('a', TANIMS, T.an)}`, { a: v => { T.an = v; commit(); seek(T.s); play(); setTimeout(() => { if (E.t > T.s + 1.2) pause(); }, 1300); TOOLS.tanim(T); } }, { low: true }),
  ttime: T => timeSheet(T, 't'),
  ttpl: T => tplSheet(T),
  fx: () => fxSheet(null),
  ftype: f => fxSheet(f),
  famt: f => openSheet(`<div class="sh">強さ</div>${slider('a', FXN[f.k], Math.round((f.amt ?? 0.7) * 100), 10, 100, 1, '%')}`, { a: v => { f.amt = v / 100; E.dirty = true; }, aEnd: () => { commit(); previewRange(f.s, f.d); } }, { low: true }),
  ftime: f => timeSheet(f, 'f'),
  fplay: f => previewRange(f.s, f.d),
  frpg: f => f.k.startsWith('fg') ? fgNameSheet(f) : openSheet(`<div class="sh">名前・文字</div><p class="note">なまえ(6文字くらいまで)</p><textarea class="tx" id="rpN" style="min-height:44px">${esc(f.name || 'ゆうしゃ')}</textarea>${f.k === 'rpgtalk' || f.k === 'rpgtreasure' ? `<p class="note">${f.k === 'rpgtalk' ? 'しゃべる文字(2行まで)' : '手に入れたもの'}</p><textarea class="tx" id="rpT">${esc(f.txt || (f.k === 'rpgtalk' ? 'ここは はじまりの むら です。\nゆっくり していってね！' : 'ひかる いし'))}</textarea>` : ''}<button class="btn" data-a="ok">きめる</button>`, { ok: () => { f.name = $('#rpN').value.trim().slice(0, 10) || 'ゆうしゃ'; if ($('#rpT')) f.txt = $('#rpT').value.trim(); closeSheet(); commit(); previewRange(f.s, f.d); } }),
  fdup: f => { const n = { ...f, id: uid(), s: Math.min(f.s + f.d, Math.max(0, total() - 0.3)) }; P.fxs.push(n); S.sel = { k: 'f', id: n.id }; commit(); refresh(); },
  fdel: f => { P.fxs = P.fxs.filter(x => x !== f); S.sel = null; commit(); refresh(); delToast(); },
  tdup: T => { const n = { ...T, id: uid(), s: Math.min(T.s + T.d, Math.max(0, total() - 0.5)) }; P.texts.push(n); S.sel = { k: 't', id: n.id }; commit(); refresh(); },
  tdel: T => { P.texts = P.texts.filter(x => x !== T); S.sel = null; commit(); refresh(); delToast(); },
  avol: a => openSheet(`<div class="sh">音量</div>${slider('v', a.rec ? '声' : '曲', Math.round(a.vol * 100), 0, 200, 1, '%')}<p class="note">動画の元の音の大きさは、動画をえらんで「音量」で変えられます。</p>`, { v: v => { a.vol = v / 100; }, vEnd: () => commit() }, { low: true }),
  afade: a => openSheet(`<div class="sh">フェード(だんだん)</div>${slider('i', 'はじめ', a.fi, 0, 5, 0.1, 's')}${slider('o', 'おわり', a.fo, 0, 5, 0.1, 's')}`, { i: v => { a.fi = +v; }, o: v => { a.fo = +v; }, iEnd: () => commit(), oEnd: () => commit() }, { low: true }),
  atime: a => timeSheet(a, 'a'),
  asplit: a => { const at = E.t - a.s; if (at < 0.2 || at > a.d - 0.2) return toast('分けたい所に白い線を合わせてください'); const n = { ...a, id: uid(), s: E.t, off: a.off + at, d: a.d - at }; a.d = at; P.auds.push(n); ensureMedia(); commit(); refresh(); toast('分けました'); },
  adel: a => { P.auds = P.auds.filter(x => x !== a); S.sel = null; ensureMedia(); commit(); refresh(); delToast(); },
};
const fgNameSheet = f => {
  const sp = f.k === 'fgspecial', nm = f.name || 'YOU', tx = f.txt || (sp ? 'ひっさつ パンチ！' : 'RIVAL');
  openSheet(`<div class="sh">名前・文字</div>${sp ? '' : `<p class="note">1Pの名前(左)</p><textarea class="tx" id="fgN" style="min-height:44px">${esc(nm)}</textarea>`}<p class="note">${sp ? 'わざの名前' : '2Pの名前(右)'}</p><textarea class="tx" id="fgT" style="min-height:44px">${esc(tx)}</textarea><p class="note">名前は全部の格闘ゲーム風エフェクトで、それぞれ別に決められます。</p><button class="btn" data-a="ok">きめる</button>`, {
    ok: () => { if ($('#fgN')) f.name = $('#fgN').value.trim().slice(0, 12) || 'YOU'; f.txt = $('#fgT').value.trim().slice(0, 16) || undefined; closeSheet(); commit(); previewRange(f.s, f.d); },
  });
};
const vidCopy = c => { if (c.k === 'v') vidOf(c); };
const delToast = () => toast('削除しました\n(左上の ↶ でもどせます)');
/* 文字・エフェクト・音の共通 */
const arrOf = k => k === 't' ? P.texts : k === 'f' ? P.fxs : P.auds;
const selSeg = () => segAt(E.t);
const MORE = {
  jump: o => { if (S.sel.k === 'c') { const g = segs().find(x => x.c === o); seek(g.s); } else seek(o.s); follow(); },
  first: c => { P.clips.splice(P.clips.indexOf(c), 1); P.clips.unshift(c); commit(); refresh(); seek(0); follow(); toast('いちばん前にしました'); },
  last: c => { P.clips.splice(P.clips.indexOf(c), 1); P.clips.push(c); commit(); refresh(); const g = segs().find(x => x.c === c); seek(g.s); follow(); toast('いちばん後ろにしました'); },
  copy: o => { S.clipb = { k: S.sel.k, o: JSON.parse(JSON.stringify(o)) }; drawTools(); toast('コピーしました\n何も選んでいない時の「📋貼り付け」で、白い線の所に入れられます'); },
  paste: () => {
    const cb = S.clipb; if (!cb) return; const n = JSON.parse(JSON.stringify(cb.o)); n.id = uid();
    if (cb.k === 'c') { insertClips([n]); vidCopy(n); }
    else { n.s = clamp(E.t, 0, Math.max(0, total() - 0.3)); arrOf(cb.k).push(n); }
    S.sel = { k: cb.k, id: n.id }; ensureMedia(); commit(); refresh(); toast('貼り付けました');
  },
  stcopy: c => { S.style = { filter: c.filter, adj: JSON.parse(JSON.stringify(c.adj || {})), mo: c.mo, fit: c.fit, bg: c.bg, tr: c.tr }; drawTools(); toast('見た目(フィルター・調整・動き・表示・切りかえ)をコピーしました'); },
  stpaste: c => actions('見た目を貼る', [
    { n: 'このクリップに貼る', f: () => { Object.assign(c, JSON.parse(JSON.stringify(S.style))); commit(); refresh(); toast('貼りました'); } },
    { n: '全部のクリップに貼る', f: () => { P.clips.forEach(x => { if (x.k !== 'c') Object.assign(x, JSON.parse(JSON.stringify(S.style))); }); commit(); refresh(); toast('全部に貼りました'); } },
  ]),
  freeze: async c => {
    const g = segs().find(x => x.c === c); if (E.t < g.s || E.t > g.e) seek(g.s + 0.05);
    const v = vidOf(c); if (!v.videoWidth) return toast('もう一度ためしてください');
    busy(true, '静止画にしています…');
    const k = Math.min(1, 1920 / Math.max(v.videoWidth, v.videoHeight)), cv = document.createElement('canvas'); cv.width = Math.round(v.videoWidth * k); cv.height = Math.round(v.videoHeight * k);
    cv.getContext('2d').drawImage(v, 0, 0, cv.width, cv.height);
    const blob = await new Promise(ok => cv.toBlob(ok, 'image/jpeg', 0.92)), b = await saveBlob(blob), im = await loadImg(b);
    const n = newClip({ k: 'i', b, dur: 2, th: [imgThumb(im)], aw: im.naturalWidth, ah: im.naturalHeight, filter: c.filter, adj: JSON.parse(JSON.stringify(c.adj || {})), fit: c.fit, bg: c.bg, rot: c.rot, flip: c.flip });
    const lt = E.t - g.s;
    if (lt > 0.1 && lt < g.e - g.s - 0.1) { const m = JSON.parse(JSON.stringify(c)); m.id = uid(); m.tr = 'none'; const sp = c.in + lt * c.speed; c.out = sp; m.in = sp; P.clips.splice(P.clips.indexOf(c) + 1, 0, n, m); vidCopy(m); }
    else P.clips.splice(P.clips.indexOf(c) + (lt < 0.1 ? 0 : 1), 0, n);
    busy(false); S.sel = { k: 'c', id: n.id }; await ensureMedia(); commit(); refresh(); toast('白い線の所のコマを、2秒の静止画にしました');
  },
  detach: c => {
    if (!c.vol) return toast('この動画の音は、もう消えています');
    const g = segs().find(x => x.c === c);
    const a = { id: uid(), b: c.b, name: '動画の音', s: g.s, off: c.in, src: c.src, d: (c.out - c.in), vol: c.vol, fi: 0, fo: 0, rec: false };
    if (c.speed !== 1) return toast('速さを1xにしてから分けてください');
    c.vol = 0; P.auds.push(a); S.sel = { k: 'a', id: a.id }; ensureMedia(); commit(); refresh(); toast('動画の音を、下の音のれつに分けました\n音だけ動かしたり、長さを変えたりできます');
  },
  replace: async c => {
    const [f] = await pickFiles('#fileAny'); if (!f) return;
    const [n] = await importFiles([f]); if (!n) return;
    const len = clipDur(c), keep = { id: c.id, filter: c.filter, adj: c.adj, tr: c.tr, fit: c.fit, bg: c.bg, rot: c.rot, flip: c.flip };
    const v = VIDS.get(c.id); if (v) { v.pause(); v.remove(); VIDS.delete(c.id); }
    for (const k of Object.keys(c)) delete c[k];
    Object.assign(c, n, keep);
    if (c.k === 'v') c.out = Math.min(c.src, c.in + len * c.speed); else c.dur = Math.max(0.5, Math.round(len * 10) / 10);
    await ensureMedia(); commit(); refresh(); seek(E.t); toast('差し替えました(色や切りかえはそのまま)');
  },
  tcenter: T => { T.x = 0.5; T.y = 0.5; commit(); E.dirty = true; toast('真ん中にしました'); },
  tclip: o => { const g = selSeg(); if (!g) return; o.s = g.s; o.d = Math.max(0.3, g.e - g.s); commit(); refresh(); toast('白い線のある場面だけに出します'); },
  tfull: o => { const T = total(); if (S.sel.k === 'f') { o.s = 0; o.d = Math.max(0.3, T); toast('動画全体にかけました'); } else { o.d = Math.max(0.3, T - o.s); toast('最後まで出します'); } commit(); refresh(); },
  tfront: T => { P.texts = P.texts.filter(x => x !== T); P.texts.push(T); commit(); E.dirty = true; toast('いちばん上にしました'); },
  tsplit: o => { const at = E.t - o.s; if (at < 0.15 || at > o.d - 0.15) return toast('分けたい所に白い線を合わせてください'); const n = { ...JSON.parse(JSON.stringify(o)), id: uid(), s: E.t, d: o.d - at }; o.d = at; arrOf(S.sel.k).push(n); S.sel = { k: S.sel.k, id: n.id }; commit(); refresh(); toast('2つに分けました'); },
  afull: a => { a.s = 0; a.d = Math.max(0.5, Math.min(a.src - a.off, total() || a.src)); commit(); refresh(); toast(a.src - a.off < total() ? '曲が動画より短いので、曲の終わりまでにしました' : '動画の長さに合わせました'); },
  adup: a => { const n = { ...a, id: uid(), s: a.s + a.d }; P.auds.push(n); ensureMedia(); S.sel = { k: 'a', id: n.id }; commit(); refresh(); toast('後ろに複製しました'); },
};
Object.assign(TOOLS, MORE);
const moveClip = (c, d) => { const i = P.clips.indexOf(c), j = i + d; if (j < 0 || j >= P.clips.length) return toast(d < 0 ? 'いちばん前です' : 'いちばん後ろです'); P.clips.splice(i, 1); P.clips.splice(j, 0, c); commit(); refresh(); const g = segs().find(x => x.c === c); seek(g.s + 0.05); follow(); };
const splitClip = c => {
  const g = segs().find(x => x.c === c), lt = E.t - g.s;
  if (lt < 0.1 || lt > g.e - g.s - 0.1) return toast('分けたい所に白い線を合わせてください');
  const n = JSON.parse(JSON.stringify(c)); n.id = uid(); n.tr = 'none';
  if (c.k === 'v') { const sp = c.in + lt * c.speed; c.out = sp; n.in = sp; } else { n.dur = c.dur - lt; c.dur = lt; }
  P.clips.splice(P.clips.indexOf(c) + 1, 0, n); vidCopy(n); S.sel = { k: 'c', id: n.id }; commit(); refresh(); toast('2つに分けました');
};
const insertClips = list => { // 白い線のあるクリップの後ろに入れる
  const g = segAt(E.t); let at = P.clips.length;
  if (g && P.clips.length) at = E.t - g.s < (g.e - g.s) / 2 ? g.i : g.i + 1;
  P.clips.splice(at, 0, ...list);
};

/* カット */
const trimSheet = c => {
  if (c.k !== 'v') { openSheet(`<div class="sh">長さ</div>${slider('d', '長さ', c.dur, 0.5, 20, 0.1, 's')}<button class="btn sub" data-a="all">全部の写真をこの長さに</button>`, { d: v => { c.dur = +v; drawTL(); showTime(); }, dEnd: () => commit(), all: () => { P.clips.forEach(x => { if (x.k === 'i') x.dur = c.dur; }); commit(); refresh(); toast('そろえました'); } }, { low: true }); return; }
  const strip = () => { const n = c.th.length; return c.th.map(u => `<img src="${u}" style="width:${100 / n}%;object-fit:cover">`).join(''); };
  const win = () => `left:${c.in / c.src * 100}%;width:${(c.out - c.in) / c.src * 100}%`;
  const show = srcT => { const v = vidOf(c); pause(); v.currentTime = srcT; const g = segs().find(x => x.c === c); E.t = g.s + (srcT - c.in) / c.speed; follow(); E.dirty = true; };
  openSheet(`<div class="sh">カット(使う所をえらぶ)</div><div class="trim">${strip()}<div class="win" id="trWin" style="${win()}"></div></div>
    ${slider('a', 'はじめ', c.in, 0, c.src, 0.05, 't')}${slider('b', 'おわり', c.out, 0, c.src, 0.05, 't')}
    <p class="note">黄色のわくの中だけを使います。細かく切るときは、白い線を合わせて「分割」も使えます。</p>`, {
    a: v => { c.in = Math.min(+v, c.out - 0.2); $('#trWin').style.cssText = win(); show(c.in); },
    b: v => { c.out = Math.max(+v, c.in + 0.2); $('#trWin').style.cssText = win(); show(c.out - 0.03); },
    aEnd: () => { commit(); refresh(); }, bEnd: () => { commit(); refresh(); },
  }, { low: true });
};

/* フィルター(c が null なら全部に) */
const filterSheet = c => {
  const tg = c || P.clips.find(x => x.k !== 'c'); if (!tg) return toast('まず動画か写真を入れてください');
  const cur = c ? c.filter : (P.clips.every(x => x.k === 'c' || x.filter === tg.filter) ? tg.filter : '');
  openSheet(`<div class="sh">${c ? 'フィルター' : '全体の色(全部のクリップ)'}</div><div class="fgrid">${FILTERS.map(([k, n]) => `<button data-a="f" data-v="${k}" class="${k === cur ? 'on' : ''}"><canvas data-f="${k}" width="120" height="120"></canvas>${n}</button>`).join('')}</div>${c ? '<button class="btn sub" data-a="all">全部のクリップに同じフィルター</button>' : ''}`, {
    f: v => { if (c) c.filter = v; else P.clips.forEach(x => { x.filter = v; }); commit(); E.dirty = true; sheetIn.querySelectorAll('.fgrid button').forEach(b => b.classList.toggle('on', b.dataset.v === v)); },
    all: () => { P.clips.forEach(x => { x.filter = c.filter; }); commit(); E.dirty = true; toast('全部にかけました'); },
  }, { low: true });
  // 見本を描く
  const g = segs().find(x => x.c === tg), s = srcOf(tg);
  if (!s) return;
  sheetIn.querySelectorAll('canvas[data-f]').forEach(cv => {
    const k = Math.max(120 / s.w, 120 / s.h), w = s.w * k, h = s.h * k;
    if (glDraw(s.el, 120, 120, { x: (120 - w) / 2, y: (120 - h) / 2, w, h }, { ...tg, filter: cv.dataset.f, adj: {}, rot: 0 })) cv.getContext('2d').drawImage(glc, 0, 0);
  });
  E.dirty = true;
};
const adjSheet = c => {
  const a = c.adj || (c.adj = {});
  const html = () => `<div class="sh">調整<button data-a="r">リセット</button></div>${ADJ.map(([k, n]) => slider(k, n, a[k] || 0, k === 'vig' || k === 'grain' ? 0 : -100, 100)).join('')}`;
  const h = { r: () => { c.adj = {}; commit(); adjSheet(c); E.dirty = true; } };
  ADJ.forEach(([k]) => { h[k] = v => { a[k] = +v; E.dirty = true; }; h[k + 'End'] = () => commit(); });
  openSheet(html(), h, { low: true });
};
const viewSheet = c => openSheet(`<div class="sh">表示</div>
  ${chips('fit', [['cover', '画面いっぱい'], ['contain', '全体を見せる']], c.fit)}
  ${c.fit === 'contain' ? `<p class="note">まわりの背景</p>${chips('bg', [['blur', 'ぼかし'], ['black', '黒'], ['white', '白']], c.bg)}` : ''}
  <div class="chips"><button data-a="rot">↻ 回転</button><button data-a="flip" class="${c.flip ? 'on' : ''}">⇋ 左右反転</button></div>
  <button class="btn sub" data-a="all">全部のクリップを同じ表示に</button>`, {
  fit: v => { c.fit = v; commit(); viewSheet(c); E.dirty = true; }, bg: v => { c.bg = v; commit(); viewSheet(c); E.dirty = true; },
  rot: () => { c.rot = ((c.rot || 0) + 90) % 360; commit(); E.dirty = true; }, flip: () => { c.flip = !c.flip; commit(); viewSheet(c); E.dirty = true; },
  all: () => { P.clips.forEach(x => { if (x.k !== 'c') { x.fit = c.fit; x.bg = c.bg; } }); commit(); E.dirty = true; toast('そろえました'); },
}, { low: true });
const colorSheet = c => openSheet(`<div class="sh">色の画面</div><div class="colors">${BGS.map(b => `<button data-a="c" data-v="${b}" class="${b === c.color ? 'on' : ''}" style="background:${b.startsWith('g:') ? `linear-gradient(135deg,${b.slice(2)})` : b}"></button>`).join('')}<input type="color" data-i="cc" value="${c.color.startsWith('#') ? c.color : '#17161b'}"></div>${slider('d', '長さ', c.dur, 0.5, 20, 0.1, 's')}<p class="note">タイトルや区切りに使えます。「文字をのせる」で文字を入れられます。</p>`, {
  c: v => { c.color = v; commit(); refresh(); colorSheet(c); }, cc: v => { c.color = v; E.dirty = true; drawTL(); }, ccEnd: () => commit(),
  d: v => { c.dur = +v; drawTL(); showTime(); E.dirty = true; }, dEnd: () => commit(),
}, { low: true });
const transSheet = (c = findSel()) => {
  const i = P.clips.indexOf(c);
  if (i <= 0) return toast('切りかえは、2つめ以降のクリップの前につけられます');
  openSheet(`<div class="sh">切りかえ(前のクリップから)</div>${chips('t', TRANS, c.tr)}<button class="btn sub" data-a="all">全部のつなぎ目に同じ切りかえ</button>`, {
    t: v => { c.tr = v; commit(); refresh(); transSheet(c); const g = segs()[i]; seek(Math.max(0, g.s - 0.8)); play(); setTimeout(() => { if (E.playing && E.t > g.s + 0.8) pause(); }, 1700); },
    all: () => { P.clips.forEach((x, j) => { if (j > 0) x.tr = c.tr; }); commit(); refresh(); toast('全部のつなぎ目にかけました'); },
  }, { low: true });
};

/* その部分だけ再生して見せる */
let pvT = 0;
const previewRange = (s, d) => { clearTimeout(pvT); seek(Math.max(0, s - 0.2)); follow(); play(); const end = s + d + 0.1; const chk = () => { if (!E.playing) return; if (E.t >= end) pause(); else pvT = setTimeout(chk, 50); }; pvT = setTimeout(chk, 50); };
const fxSheet = f => {
  if (total() <= 0) return toast('まず動画か写真を入れてください');
  openSheet(`<div class="sh">${f ? 'エフェクトの種類' : 'エフェクトを入れる'}</div>${FXG.map(([gk, gn]) => `<p class="gh">${gn}</p><div class="fxg">${FXS.filter(x => x[3] === gk).map(([k, n, ic]) => `<button data-a="k" data-v="${k}" class="${f && f.k === k ? 'on' : ''}"><b>${ic}</b>${n}</button>`).join('')}</div>`).join('')}<p class="note">${f ? 'えらぶと、その部分を再生して見せます。' : '白い線の所から2秒入ります。タイムラインの「効果」の段で、黄色の端を動かして長さを変えられます。'}</p>`, {
    k: v => {
      if (f) { f.k = v; } else { const T = total(), s0 = clamp(E.t, 0, Math.max(0, T - 0.5)); f = { id: uid(), k: v, s: s0, d: Math.min(v.startsWith('rpg') || v.startsWith('fg') ? 4 : 2, Math.max(0.5, T - s0)), amt: 0.7 }; P.fxs.push(f); }
      S.sel = { k: 'f', id: f.id }; commit(); refresh(); sheetIn.querySelectorAll('.fxg button').forEach(b => b.classList.toggle('on', b.dataset.v === v)); previewRange(f.s, f.d);
    },
  }, { low: true });
};
const tplPreview = (cv, T) => { const ctx = cv.getContext('2d'), W = cv.width, H = cv.height; ctx.fillStyle = '#4a5568'; ctx.fillRect(0, 0, W, H); const g = ctx.createLinearGradient(0, 0, W, H); g.addColorStop(0, '#6b7a99'); g.addColorStop(1, '#3b3a48'); ctx.fillStyle = g; ctx.fillRect(0, 0, W, H); drawText(ctx, { ...T, id: 'pv', x: 0.5, y: 0.5, s: 0, d: 99, an: 'none', size: Math.min(0.16, 0.8 / Math.max(1, [...String(T.text).split('\n')[0]].reduce((n, ch) => n + (ch.charCodeAt(0) > 255 ? 1 : 0.62), 0))), rot: 0 }, 5, W, H); TBOX.delete('pv'); };
const tplGrid = (txt, cur) => `<div class="tpg">${TPL.map(([k, n]) => `<button data-a="tp" data-v="${k}" class="${k === cur ? 'on' : ''}"><canvas data-tp="${k}" width="240" height="120"></canvas>${n}</button>`).join('')}</div>`;
const drawTpls = txt => { sheetIn.querySelectorAll('canvas[data-tp]').forEach(cv => { const p = TPL.find(x => x[0] === cv.dataset.tp)[2]; const T = { text: txt || 'あいう Abc', color: '#fff', bg: '#17161b', st: 'plain', ...p }; document.fonts.load(fontOf(T, 30)).then(() => tplPreview(cv, T)); tplPreview(cv, T); }); };
const applyTpl = (T, k) => { const p = TPL.find(x => x[0] === k)[2]; Object.assign(T, { st: 'plain', bg: '#17161b', ...p }); T.tpl = k; };
const tplSheet = T => { openSheet(`<div class="sh">テンプレート</div>${tplGrid(T.text, T.tpl)}`, { tp: v => { applyTpl(T, v); commit(); E.dirty = true; sheetIn.querySelectorAll('.tpg button').forEach(b => b.classList.toggle('on', b.dataset.v === v)); seek(T.s + 0.01); previewRange(T.s, Math.min(T.d, 1.5)); } }, { low: true }); drawTpls(T.text.split('\n')[0]); };

/* 文字 */
const textNew = (s = E.t, d) => {
  const T0 = total();
  let tp = 'pop';
  openSheet(`<div class="sh">文字を入れる</div><textarea class="tx" id="txIn" placeholder="ここに文字"></textarea><p class="note">見た目をえらぶ(あとで変えられます)</p>${tplGrid('', tp)}<button class="btn" data-a="ok">入れる</button>`, {
    tp: v => { tp = v; sheetIn.querySelectorAll('.tpg button').forEach(b => b.classList.toggle('on', b.dataset.v === v)); },
    ok: () => {
      const v = $('#txIn').value.trim(); if (!v) return toast('文字を入れてください');
      const T = { id: uid(), text: v, s: clamp(s, 0, Math.max(0, T0 - 0.3)), d: d || Math.min(3, Math.max(1, T0 - s)) || 3, x: 0.5, y: P.texts.length % 2 ? 0.78 : 0.5, size: v.length > 12 ? 0.065 : 0.09, color: '#ffffff', bg: '#17161b', font: 'Zen Maru Gothic', st: 'outline', an: 'pop' };
      if (!T0) T.s = 0;
      applyTpl(T, tp);
      P.texts.push(T); S.sel = { k: 't', id: T.id }; closeSheet(); commit(); refresh(); seek(T.s + 0.5); follow();
      hint('指で動かせます。2本指で大きさと向き、ダブルタップで文字を直せます');
    },
  });
  drawTpls(''); $('#txIn').oninput = e => drawTpls(e.target.value.split('\n')[0]);
  setTimeout(() => $('#txIn') && $('#txIn').focus(), 250);
};
const textEdit = T => { openSheet(`<div class="sh">文字を直す</div><textarea class="tx" id="txIn">${esc(T.text)}</textarea><button class="btn" data-a="ok">できた</button>`, { ok: () => { closeSheet(); } }, { onClose: () => { commit(); refresh(); } }); $('#txIn').oninput = e => { T.text = e.target.value; E.dirty = true; }; };
const fontSheet = T => { openSheet(`<div class="sh">字体</div>${[['jp', '日本語'], ['dot', 'ドット(ゲーム風)'], ['en', '英字']].map(([g, n]) => `<p class="gh">${n}</p><div class="chips fonts">${FONTS.filter(f => f[2] === g).map(([f, nm]) => `<button data-a="f" data-v="${f}" class="${T.font === f ? 'on' : ''}" style="font-family:'${f}',${g === 'dot' ? "'DotGothic16'," : ''}'Zen Maru Gothic'">${nm}</button>`).join('')}</div>`).join('')}${slider('s', '大きさ', Math.round(T.size * 100), 3, 25, 0.5)}`, { f: v => { T.font = v; if (DOTF.has(v) && !['pixel', 'rpg'].includes(T.st)) T.st = 'pixel'; commit(); document.fonts.load(fontOf(T, 40), T.text).then(() => { PXC.clear(); E.dirty = true; }); E.dirty = true; sheetIn.querySelectorAll('[data-a=f]').forEach(b => b.classList.toggle('on', b.dataset.v === v)); }, s: v => { T.size = v / 100; E.dirty = true; }, sEnd: () => commit() }, { low: true }); };
const tstyleSheet = T => openSheet(`<div class="sh">色・飾り</div>
  <div class="colors">${COLORS.map(c => `<button data-a="c" data-v="${c}" class="${T.color === c ? 'on' : ''}" style="background:${c}"></button>`).join('')}<input type="color" data-i="cc" value="${T.color}"></div>
  ${chips('st', TSTYLES, T.st)}
  ${T.st === 'box' || T.st === 'outline' ? `<p class="note">${T.st === 'box' ? '帯' : 'ふち'}の色</p><div class="colors">${COLORS.map(c => `<button data-a="b" data-v="${c}" class="${T.bg === c ? 'on' : ''}" style="background:${c}"></button>`).join('')}</div>` : ''}`, {
  c: v => { T.color = v; commit(); tstyleSheet(T); E.dirty = true; }, cc: v => { T.color = v; E.dirty = true; }, ccEnd: () => commit(),
  st: v => { T.st = v; commit(); tstyleSheet(T); E.dirty = true; }, b: v => { T.bg = v; commit(); tstyleSheet(T); E.dirty = true; },
}, { low: true });
const timeSheet = (o, kind) => {
  const T = total(), mx = kind === 'a' ? Math.max(o.d, (o.src || 600) - o.off) : Math.max(T, o.s + o.d);
  openSheet(`<div class="sh">${kind === 'a' ? '位置・長さ' : kind === 'f' ? 'かける時間' : '出る時間'}</div>
    <div class="chips"><button data-a="st">はじまりを白い線の所に</button><button data-a="en">おわりを白い線の所に</button></div>
    ${slider('s', 'はじまり', o.s, 0, Math.max(T, o.s), 0.1, 't')}${slider('d', '長さ', o.d, 0.3, Math.max(0.3, mx), 0.1, 's')}
    ${kind === 'a' && !o.rec ? slider('o', '曲のどこから', o.off, 0, Math.max(0, (o.src || 0) - 1), 0.5, 't') : ''}
    ${kind !== 'a' ? `<button class="btn sub" data-a="full">最初から最後まで${kind === 'f' ? 'かける' : '出す'}</button>` : ''}`, {
    st: () => { const e = o.s + o.d; o.s = E.t; if (kind !== 'a') o.d = Math.max(0.3, e - o.s); commit(); refresh(); timeSheet(o, kind); },
    en: () => { if (E.t - o.s < 0.3) return toast('はじまりより後ろに白い線を合わせてください'); o.d = E.t - o.s; commit(); refresh(); timeSheet(o, kind); },
    s: v => { o.s = +v; drawTL(); }, d: v => { o.d = +v; drawTL(); }, o: v => { o.off = +v; },
    sEnd: () => commit(), dEnd: () => commit(), oEnd: () => commit(),
    full: () => { o.s = 0; o.d = Math.max(0.3, total()); commit(); refresh(); timeSheet(o, kind); },
  }, { low: true });
};

/* 画面の上で文字を動かす */
const tbox = $('#tbox');
const c2s = () => { const r = out.getBoundingClientRect(), sr = $('#stage').getBoundingClientRect(); return { k: r.width / out.width, ox: r.left - sr.left, oy: r.top - sr.top, r }; };
const placeTBox = () => {
  const T = S.sel && S.sel.k === 't' ? findSel() : null, b = T && TBOX.get(T.id);
  if (!b || E.playing) { tbox.style.display = 'none'; return; }
  const m = c2s(); Object.assign(tbox.style, { display: 'block', left: m.ox + b.x * m.k + 'px', top: m.oy + b.y * m.k + 'px', width: b.w * m.k + 'px', height: b.h * m.k + 'px', transform: `rotate(${b.rot}deg)` });
};
const guides = (v, h) => { const m = c2s(); const gv = $('#gv'), gh = $('#gh'); Object.assign(gv.style, { display: v ? 'block' : 'none', left: m.ox + out.width * m.k / 2 + 'px', top: m.oy + 'px', height: out.height * m.k + 'px' }); Object.assign(gh.style, { display: h ? 'block' : 'none', top: m.oy + out.height * m.k / 2 + 'px', left: m.ox + 'px', width: out.width * m.k + 'px' }); };
const inBox = (b, x, y) => { const a = -b.rot * Math.PI / 180, dx = x - b.cx, dy = y - b.cy, lx = dx * Math.cos(a) - dy * Math.sin(a) + b.cx, ly = dx * Math.sin(a) + dy * Math.cos(a) + b.cy; return lx >= b.x && lx <= b.x + b.w && ly >= b.y && ly <= b.y + b.h; };
const PTR = new Map(); let drag = null, lastTap = { id: null, t: 0 };
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y), angOf = (a, b) => Math.atan2(b.y - a.y, b.x - a.x) * 180 / Math.PI;
const snapRot = r => { r = ((r % 360) + 540) % 360 - 180; for (const q of [-180, -90, 0, 90, 180]) if (Math.abs(r - q) < 4) return q; return r; };
const boxCenter = () => { const r = tbox.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; };
$('#stage').addEventListener('pointerdown', e => {
  if (!P || E.playing) return;
  PTR.set(e.pointerId, { x: e.clientX, y: e.clientY });
  const sel = S.sel && S.sel.k === 't' ? findSel() : null;
  if (PTR.size === 2 && sel) { const [a, b] = [...PTR.values()]; drag = { T: sel, mode: 'pinch', d0: dist(a, b), a0: angOf(a, b), s0: sel.size, r0: sel.rot || 0 }; e.preventDefault(); return; }
  if (e.target === tbox.querySelector('i')) { const c = boxCenter(); drag = { T: sel, mode: 'size', c, d0: Math.max(10, dist(c, { x: e.clientX, y: e.clientY })), s0: sel.size }; e.preventDefault(); return; }
  if (e.target === tbox.querySelector('b')) { const c = boxCenter(); drag = { T: sel, mode: 'rot', c, a0: angOf(c, { x: e.clientX, y: e.clientY }), r0: sel.rot || 0 }; e.preventDefault(); return; }
  const m = c2s(), x = (e.clientX - m.r.left) / m.k, y = (e.clientY - m.r.top) / m.k;
  let hit = null; for (const T of [...P.texts].reverse()) { const b = TBOX.get(T.id); if (b && inBox(b, x, y)) { hit = T; break; } }
  if (hit) {
    const now = performance.now();
    if (lastTap.id === hit.id && now - lastTap.t < 330) { lastTap = { id: null, t: 0 }; drag = null; PTR.clear(); S.sel = { k: 't', id: hit.id }; refresh(); return textEdit(hit); }
    lastTap = { id: hit.id, t: now };
    if (!(S.sel && S.sel.id === hit.id)) { S.sel = { k: 't', id: hit.id }; refresh(); }
    drag = { T: hit, mode: 'move', x0: x, y0: y, tx: hit.x, ty: hit.y, m };
  } else if (sel && PTR.size === 1) { S.sel = null; refresh(); }
});
window.addEventListener('pointermove', e => {
  if (PTR.has(e.pointerId)) PTR.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (!drag) return; const T = drag.T; e.preventDefault();
  if (drag.mode === 'pinch') { if (PTR.size < 2) return; const [a, b] = [...PTR.values()]; T.size = clamp(drag.s0 * dist(a, b) / drag.d0, 0.02, 0.4); T.rot = snapRot(drag.r0 + angOf(a, b) - drag.a0); hint(`${Math.round(T.rot)}°`); }
  else if (drag.mode === 'size') { T.size = clamp(drag.s0 * dist(drag.c, { x: e.clientX, y: e.clientY }) / drag.d0, 0.02, 0.4); }
  else if (drag.mode === 'rot') { T.rot = snapRot(drag.r0 + angOf(drag.c, { x: e.clientX, y: e.clientY }) - drag.a0); hint(`${Math.round(T.rot)}°`); }
  else {
    const m = drag.m, x = (e.clientX - m.r.left) / m.k, y = (e.clientY - m.r.top) / m.k;
    T.x = clamp(drag.tx + (x - drag.x0) / out.width, 0, 1); T.y = clamp(drag.ty + (y - drag.y0) / out.height, 0, 1);
    const sv = Math.abs(T.x - 0.5) < 0.02, sh = Math.abs(T.y - 0.5) < 0.015; if (sv) T.x = 0.5; if (sh) T.y = 0.5; guides(sv, sh);
  }
  E.dirty = true;
}, { passive: false });
const endPtr = e => { PTR.delete(e.pointerId); if (drag && (drag.mode !== 'pinch' || PTR.size === 0)) { drag = null; guides(false, false); commit(); } else if (drag && drag.mode === 'pinch' && PTR.size === 1) { /* 1本残ったら何もしない */ } };
window.addEventListener('pointerup', endPtr); window.addEventListener('pointercancel', endPtr);

/* ---------- 素材を入れる ---------- */
const probeVideo = (url) => new Promise(ok => {
  const v = document.createElement('video'); v.muted = true; v.playsInline = true; v.setAttribute('playsinline', ''); v.preload = 'auto'; v.src = url;
  const fail = setTimeout(() => ok(null), 20000);
  v.onloadeddata = async () => {
    clearTimeout(fail);
    let dur = v.duration; if (!isFinite(dur)) { v.currentTime = 1e7; await new Promise(r => v.onseeked = r); dur = v.duration; }
    const w = v.videoWidth, h = v.videoHeight, n = clamp(Math.ceil(dur / 1.5), 1, 30), tw = dur / n, th = [];
    const k = 72 / h, cv = mk(w * k, 72), cx = cv.getContext('2d');
    try { await v.play(); v.pause(); } catch { }
    for (let i = 0; i < n; i++) {
      await new Promise(r => { v.onseeked = r; v.currentTime = Math.min(dur - 0.05, (i + 0.5) * tw); setTimeout(r, 1500); });
      cx.drawImage(v, 0, 0, cv.width, cv.height); th.push(cv.toDataURL('image/jpeg', 0.6));
    }
    v.removeAttribute('src'); v.load();
    ok({ dur, w, h, th, tw });
  };
  v.onerror = () => { clearTimeout(fail); ok(null); };
});
const imgThumb = im => { const k = 72 / im.naturalHeight, cv = mk(im.naturalWidth * k, 72); cv.getContext('2d').drawImage(im, 0, 0, cv.width, cv.height); return cv.toDataURL('image/jpeg', 0.7); };
const shrinkImage = async file => { // 大きすぎる写真は縮めて保存
  const u = URL.createObjectURL(file), im = new Image(); im.src = u; try { await im.decode(); } catch { URL.revokeObjectURL(u); return null; }
  const k = Math.min(1, 2400 / Math.max(im.naturalWidth, im.naturalHeight)); URL.revokeObjectURL(u);
  if (k === 1 && file.size < 6e6) return file;
  const c = mk(im.naturalWidth * k, im.naturalHeight * k); c.getContext('2d').drawImage(im, 0, 0, c.width, c.height);
  return new Promise(r => c.toBlob(r, 'image/jpeg', 0.92));
};
const importFiles = async (files, opt = {}) => {
  const list = [];
  for (let i = 0; i < files.length; i++) {
    const f = files[i]; busy(true, `読みこんでいます… ${i + 1}/${files.length}`);
    if (f.type.startsWith('video') || /\.(mov|mp4|m4v|webm)$/i.test(f.name)) {
      const b = await saveBlob(f), info = await probeVideo(URLS.get(b));
      if (!info) { toast('読みこめない動画がありました'); continue; }
      list.push(newClip({ k: 'v', b, in: 0, out: info.dur, src: info.dur, th: info.th, tw: info.tw, aw: info.w, ah: info.h }));
    } else if (f.type.startsWith('image') || /\.(jpe?g|png|heic|webp|gif)$/i.test(f.name)) {
      const sb = await shrinkImage(f); if (!sb) { toast('読みこめない写真がありました'); continue; }
      const b = await saveBlob(sb), im = await loadImg(b); if (!im) continue;
      list.push(newClip({ k: 'i', b, dur: opt.dur || 3, th: [imgThumb(im)], aw: im.naturalWidth, ah: im.naturalHeight, mo: opt.motion ? ['in', 'right', 'out', 'left'][list.length % 4] : 'none', tr: opt.trans && list.length ? 'dissolve' : 'none' }));
    }
  }
  busy(false); return list;
};
const addMedia = async () => {
  const files = await pickFiles('#fileAny'); if (!files.length) return;
  const list = await importFiles(files); if (!list.length) return;
  insertClips(list); await ensureMedia(); S.sel = null; commit(); refresh(); seek(E.t);
  toast(`${list.length}こ 入れました`);
};

/* 音楽 */
const audioInfo = url => new Promise(ok => { const a = document.createElement('audio'); a.preload = 'metadata'; a.src = url; a.onloadedmetadata = () => ok(a.duration); a.onerror = () => ok(0); setTimeout(() => ok(0), 15000); });
const addAudioBlob = async (blob, name, o = {}) => {
  const b = await saveBlob(blob), dur = await audioInfo(URLS.get(b)); if (!dur || !isFinite(dur)) { toast('この音は読みこめませんでした'); return null; }
  const T = total(), s = o.s ?? 0, a = { id: uid(), b, name, s, off: 0, src: dur, d: Math.min(dur, Math.max(1, (T || dur) - s)), vol: o.vol ?? 0.8, fi: o.fi ?? 0, fo: o.fo ?? (T > 4 ? 1.5 : 0), rec: !!o.rec };
  P.auds.push(a); await ensureMedia(); S.sel = { k: 'a', id: a.id }; commit(); refresh(); return a;
};
const musicAdd = () => actions('音楽を入れる', [
  { n: 'ファイルから えらぶ', sub: '「ファイル」アプリの曲や、動画の音も使えます', f: async () => { const [f] = await pickFiles('#fileAud'); if (!f) return; busy(true, '読みこんでいます…'); const a = await addAudioBlob(f, f.name.replace(/\.[^.]+$/, '')); busy(false); if (a) toast('音楽を入れました。動画の長さに合わせて、最後はだんだん小さくなります'); } },
  { n: 'おまかせ曲を作る', sub: 'この動画の長さに合わせて、曲を作ります(著作権の心配なし)', f: () => bgmSheet() },
]);

/* おまかせ曲(その場で作る) */
const BGM = [['hono', 'ほのぼの', 92], ['pop', 'ポップ', 118], ['shit', 'しっとり', 72], ['waku', 'わくわく', 132], ['lofi', 'ローファイ', 80]];
const PROG = { hono: [[0, 4, 7], [7, 11, 14], [9, 12, 16], [5, 9, 12]], pop: [[0, 4, 7], [9, 12, 16], [5, 9, 12], [7, 11, 14]], shit: [[9, 12, 16], [5, 9, 12], [0, 4, 7], [7, 11, 14]], waku: [[0, 4, 7], [5, 9, 12], [9, 12, 16], [7, 11, 14]], lofi: [[2, 5, 9, 12], [7, 11, 14, 17], [0, 4, 7, 11], [9, 12, 16, 19]] };
const makeBGM = async (style, len) => {
  const [, , bpm] = BGM.find(b => b[0] === style), sr = 22050, beat = 60 / bpm, bar = beat * 4, L = Math.max(4, Math.min(240, len)) + 0.5;
  const ac = new OfflineAudioContext(2, Math.ceil(sr * L), sr), mst = ac.createGain(); mst.gain.value = 0.8; mst.connect(ac.destination);
  const root = { hono: 60, pop: 62, shit: 57, waku: 64, lofi: 58 }[style], hz = n => 440 * Math.pow(2, (n - 69) / 12);
  const tone = (type, f, t, d, v, at = 0.01, pan = 0) => { const o = ac.createOscillator(), g = ac.createGain(), p = ac.createStereoPanner ? ac.createStereoPanner() : null; o.type = type; o.frequency.value = f; g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(v, t + at); g.gain.exponentialRampToValueAtTime(0.0008, t + d); o.connect(g); if (p) { p.pan.value = pan; g.connect(p); p.connect(mst); } else g.connect(mst); o.start(t); o.stop(t + d + 0.05); };
  const noise = ac.createBuffer(1, sr * 0.3, sr), nd = noise.getChannelData(0); for (let i = 0; i < nd.length; i++) nd[i] = Math.random() * 2 - 1;
  const hat = (t, v) => { const s = ac.createBufferSource(), f = ac.createBiquadFilter(), g = ac.createGain(); s.buffer = noise; f.type = 'highpass'; f.frequency.value = 7000; g.gain.setValueAtTime(v, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.06); s.connect(f); f.connect(g); g.connect(mst); s.start(t); s.stop(t + 0.1); };
  const kick = t => { const o = ac.createOscillator(), g = ac.createGain(); o.frequency.setValueAtTime(140, t); o.frequency.exponentialRampToValueAtTime(45, t + 0.15); g.gain.setValueAtTime(0.7, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.3); o.connect(g); g.connect(mst); o.start(t); o.stop(t + 0.32); };
  const pr = PROG[style]; let seed = 7; const rnd = () => (seed = (seed * 9301 + 49297) % 233280) / 233280;
  const melody = [0, 2, 4, 7, 9, 12, 14, 16];
  for (let b = 0, t = 0; t < L; b++, t += bar) {
    const ch = pr[b % pr.length], intro = b < 1;
    ch.forEach((n, j) => tone(style === 'shit' || style === 'lofi' ? 'sine' : 'triangle', hz(root + n), t, bar * 0.95, 0.055, 0.25, (j - 1) * 0.3));   // 和音
    for (let i = 0; i < 4; i++) tone('triangle', hz(root - 24 + ch[0] + (i === 2 ? 7 : 0)), t + i * beat, beat * 0.8, 0.16, 0.01);   // ベース
    if (!intro) {
      if (style !== 'shit') for (let i = 0; i < 4; i++) { if (style !== 'lofi' || i % 2 === 0) kick(t + i * beat); hat(t + i * beat + beat / 2, 0.12); }
      const steps = style === 'waku' || style === 'pop' ? 8 : 4;   // メロディー(すこしでたらめ)
      for (let i = 0; i < steps; i++) if (rnd() > 0.3) { const n = ch[0] + melody[Math.floor(rnd() * melody.length)]; tone(style === 'lofi' ? 'sine' : 'square', hz(root + 12 + n), t + i * bar / steps, bar / steps * 0.9, style === 'lofi' ? 0.06 : 0.035, 0.01, 0.2); }
    }
    if (style === 'hono' || style === 'shit') for (let i = 0; i < 8; i++) tone('sine', hz(root + 12 + ch[i % ch.length] + (i >= 4 ? 12 : 0)), t + i * bar / 8, bar / 8 * 1.5, 0.04, 0.005, -0.3 + 0.6 * (i % 2));   // アルペジオ
  }
  const buf = await ac.startRendering();
  // おわりをだんだん小さく → WAV
  const n = buf.length, ch0 = buf.getChannelData(0), ch1 = buf.getChannelData(1), fo = Math.min(n, sr * 2), dv = new DataView(new ArrayBuffer(44 + n * 4));
  const ws = (o, s) => { for (let i = 0; i < s.length; i++) dv.setUint8(o + i, s.charCodeAt(i)); };
  ws(0, 'RIFF'); dv.setUint32(4, 36 + n * 4, true); ws(8, 'WAVE'); ws(12, 'fmt '); dv.setUint32(16, 16, true); dv.setUint16(20, 1, true); dv.setUint16(22, 2, true); dv.setUint32(24, sr, true); dv.setUint32(28, sr * 4, true); dv.setUint16(32, 4, true); dv.setUint16(34, 16, true); ws(36, 'data'); dv.setUint32(40, n * 4, true);
  for (let i = 0; i < n; i++) { const g = i > n - fo ? (n - i) / fo : 1; dv.setInt16(44 + i * 4, clamp(ch0[i] * g, -1, 1) * 32767, true); dv.setInt16(46 + i * 4, clamp(ch1[i] * g, -1, 1) * 32767, true); }
  return new Blob([dv], { type: 'audio/wav' });
};
const bgmSheet = () => openSheet(`<div class="sh">おまかせ曲</div><p class="note">この動画の長さ(${fmt(total() || 15)})に合わせて、その場で曲を作ります。</p><div class="list">${BGM.map(([k, n, bpm]) => `<button data-a="g" data-v="${k}">${n}<small>テンポ ${bpm}</small></button>`).join('')}</div>`, {
  g: async v => { closeSheet(); busy(true, '曲を作っています…'); try { const T = total() || 15, b = await makeBGM(v, T); await addAudioBlob(b, 'おまかせ・' + BGM.find(x => x[0] === v)[1], { s: 0, vol: 0.7, fo: 0 }); toast('曲を入れました。▶で聞いてみてください'); } catch (e) { console.error(e); toast('曲を作れませんでした'); } busy(false); },
});

/* 録音(声を入れる) */
let recState = null;
const recSheet = () => {
  if (!navigator.mediaDevices || !window.MediaRecorder) return toast('この端末では録音できません');
  openSheet(`<div class="sh">録音(ナレーション)</div><p class="note">白い線の所から、動画を見ながら声を入れられます。イヤホンを使うと、きれいに録れます。</p><button class="recbtn" id="recGo" data-a="go">録音</button>`, {
    go: async () => {
      if (recState) return recStop();
      let st; try { st = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } }); } catch { return toast('マイクを使えませんでした。設定で許可してください'); }
      const mime = ['audio/mp4', 'audio/webm;codecs=opus', 'audio/webm'].find(m => MediaRecorder.isTypeSupported(m)) || '';
      const mr = new MediaRecorder(st, mime ? { mimeType: mime } : {}), ch = [];
      mr.ondataavailable = e => e.data.size && ch.push(e.data);
      recState = { mr, st, s: E.t, ch };
      mr.start(); $('#recGo').textContent = '止める'; $('#recGo').classList.add('on');
      if (total() > E.t + 0.2) { play(); if (AU.mon) AU.mon.gain.value = 1; }
    },
  }, { low: true, onClose: () => { if (recState) recStop(); } });
};
const recStop = async () => {
  const R = recState; recState = null; if (!R) return; pause();
  await new Promise(r => { R.mr.onstop = r; R.mr.stop(); }); R.st.getTracks().forEach(t => t.stop());
  closeSheet();
  const blob = new Blob(R.ch, { type: R.mr.mimeType || 'audio/mp4' }); if (blob.size < 1000) return toast('録音が短すぎました');
  busy(true, '保存しています…'); const n = P.auds.filter(a => a.rec).length + 1, a = await addAudioBlob(blob, '声 ' + n, { s: R.s, vol: 1, fo: 0, rec: true }); busy(false);
  if (a) { a.d = a.src; commit(); refresh(); toast('声を入れました'); }
};

/* 比率 */
$('#ratioBtn').onclick = () => { if (E.playing) pause(); openSheet(`<div class="sh">画面の形</div>${chips('r', RATIO_N, P.ratio)}`, { r: v => { P.ratio = v; const [w, h] = RATIOS[v]; P.w = w; P.h = h; sizeCanvas(w, h); commit(); refresh(); closeSheet(); } }, { low: true }); };

/* ---------- 書き出し ---------- */
$('#exportBtn').onclick = () => {
  if (E.playing) pause(); if (total() <= 0) return toast('まず動画か写真を入れてください');
  openSheet(`<div class="sh">書き出す</div>${chips('q', [[720, 'ふつう(720p)'], [1080, 'きれい(1080p)']], S.expQ)}<p class="note">長さ ${fmt(total())}。書き出しには、動画の長さと同じくらい時間がかかります。そのあいだは画面を消さずにお待ちください。</p><button class="btn" data-a="go">書き出す</button>`, {
    q: v => { S.expQ = +v; sheetIn.querySelectorAll('[data-a=q]').forEach(b => b.classList.toggle('on', b.dataset.v === v)); },
    go: () => { closeSheet(); startExport(); },
  });
};
const startExport = async () => {
  ensureAudio(); unlockMedia();
  if (!out.captureStream || !window.MediaRecorder) return toast('この端末では書き出せません。iOS 15 以降でお試しください');
  const [w0, h0] = RATIOS[P.ratio], k = S.expQ === 1080 ? 1080 / Math.min(w0, h0) : 720 / Math.min(w0, h0), W = Math.round(w0 * k / 2) * 2, H = Math.round(h0 * k / 2) * 2;
  sizeCanvas(W, H); S.sel = null; refresh();
  const vs = out.captureStream(30), tracks = [...vs.getVideoTracks()];
  if (AU.dest) tracks.push(...AU.dest.stream.getAudioTracks());
  const ms = new MediaStream(tracks);
  const mime = ['video/mp4;codecs=avc1.640028,mp4a.40.2', 'video/mp4;codecs=avc1,mp4a', 'video/mp4', 'video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'].find(m => MediaRecorder.isTypeSupported(m)) || '';
  let mr; try { mr = new MediaRecorder(ms, { ...(mime ? { mimeType: mime } : {}), videoBitsPerSecond: S.expQ === 1080 ? 10e6 : 6e6, audioBitsPerSecond: 160000 }); } catch (e) { console.error(e); sizeCanvas(w0, h0); return toast('書き出しを始められませんでした'); }
  const ch = []; mr.ondataavailable = e => e.data.size && ch.push(e.data);
  E.exp = { mr, ch, mime: mr.mimeType || mime, w0, h0, cancel: false };
  $('#rec').classList.add('on'); $('#recMsg').textContent = '書き出しています…'; $('#recBar').style.width = '0%';
  // 最初の絵を用意してから
  E.t = 0; seek(0); E.playing = false; await sleep(400); render(0);
  mr.start(500); await sleep(100);
  play(); if (AU.mon) AU.mon.gain.value = 0;
};
const finishExport = async () => {
  const X = E.exp; if (!X) return; pause(); await sleep(250);
  await new Promise(r => { X.mr.onstop = r; X.mr.stop(); });
  E.exp = null; if (AU.mon) AU.mon.gain.value = 1; sizeCanvas(X.w0, X.h0); fitOut(); E.dirty = true; $('#rec').classList.remove('on');
  if (X.cancel) return toast('やめました');
  const type = (X.mime || 'video/mp4').split(';')[0], ext = type.includes('mp4') ? 'mp4' : 'webm', blob = new Blob(X.ch, { type });
  const name = `${(P.name || 'movie').replace(/[\\/:*?"<>|]/g, '')}.${ext}`, file = new File([blob], name, { type }), url = URL.createObjectURL(blob);
  openSheet(`<div class="sh">できました</div><video class="outv" src="${url}" controls playsinline></video><p class="note">${(blob.size / 1e6).toFixed(1)}MB。「保存・送る」から「ビデオを保存」をえらぶと、写真アプリに入ります。</p><button class="btn" data-a="share">保存・送る</button><a class="btn sub" style="display:grid;place-items:center;text-decoration:none" href="${url}" download="${esc(name)}">ファイルに保存</a>`, {
    share: async () => { try { if (navigator.canShare && navigator.canShare({ files: [file] })) await navigator.share({ files: [file], title: P.name }); else toast('「ファイルに保存」を使ってください'); } catch (e) { if (e.name !== 'AbortError') toast('送れませんでした'); } },
  });
};
$('#recStop').onclick = () => { if (E.exp) { E.exp.cancel = true; finishExport(); } };
document.addEventListener('visibilitychange', () => { if (document.hidden && E.exp) toast('書き出し中は、画面を消さないでください'); if (document.hidden && E.playing && !E.exp) pause(); });

/* ---------- ホーム ---------- */
const show = id => { document.querySelectorAll('.view').forEach(v => v.classList.toggle('on', v.id === id)); };
const drawHome = async () => {
  const ps = (await DB.all('projects')).sort((a, b) => b.updated - a.updated);
  $('#empty').style.display = ps.length ? 'none' : 'block';
  $('#list').innerHTML = ps.map(p => `<div class="card" data-p="${p.id}"><div class="th" style="background-image:url('${p.thumb || ''}')"></div><div class="nm">${esc(p.name)}<small>${fmt(p.len || 0)} ・ ${p.ratio}</small></div><button class="more" data-m="${p.id}">⋯</button></div>`).join('');
};
$('#list').addEventListener('click', async e => {
  const m = e.target.closest('[data-m]'); if (m) { e.stopPropagation(); const p = await DB.get('projects', m.dataset.m); return projMenu(p); }
  const c = e.target.closest('[data-p]'); if (c) openProject(await DB.get('projects', c.dataset.p));
});
const projMenu = p => actions(p.name, [
  { n: '開く', f: () => openProject(p) },
  { n: '名前を変える', f: () => openSheet(`<div class="sh">名前</div><textarea class="tx" id="nmIn" style="min-height:44px">${esc(p.name)}</textarea><button class="btn" data-a="ok">変える</button>`, { ok: async () => { p.name = $('#nmIn').value.trim() || p.name; await DB.put('projects', p); closeSheet(); drawHome(); } }) },
  { n: '複製', f: async () => { const q = JSON.parse(JSON.stringify(p)); q.id = uid(); q.name += ' のコピー'; q.updated = Date.now(); await DB.put('projects', q); drawHome(); } },
  { n: '削除', danger: true, f: async () => { if (!(await confirmAsk(`「${p.name}」を削除しますか？`, '削除する'))) return; await DB.del('projects', p.id); await cleanBlobs(); drawHome(); } },
]);
const cleanBlobs = async () => {
  const ps = await DB.all('projects'), used = new Set(); ps.forEach(p => { p.clips.forEach(c => { if (c.b) used.add(c.b); if (c.pop) { used.add(c.pop.fg); used.add(c.pop.bg); } }); p.auds.forEach(a => used.add(a.b)); });
  const bs = await DB.all('blobs'); for (const b of bs) if (!used.has(b.id)) { await DB.del('blobs', b.id); const u = URLS.get(b.id); if (u) { URL.revokeObjectURL(u); URLS.delete(b.id); } IMGS.delete(b.id); }
};
const newProject = (name, ratio = '9:16') => { const [w, h] = RATIOS[ratio]; return { id: uid(), name, ratio, w, h, clips: [], texts: [], auds: [], fxs: [], mute: false, created: Date.now(), updated: Date.now() }; };
const dname = () => { const d = new Date(); return `${d.getMonth() + 1}月${d.getDate()}日の動画`; };
const openProject = async p => {
  P = p; P.auds = P.auds || []; P.texts = P.texts || []; P.fxs = P.fxs || [];
  busy(true, 'ひらいています…'); await ensureMedia(); busy(false);
  sizeCanvas(P.w, P.h); S.sel = null; S.hist = []; S.hi = -1; commit();
  E.t = 0; E.idx = -1; E.heldId = null; E.baseId = null;
  show('editor'); await sleep(30); refresh(); seek(0);
  document.fonts && document.fonts.ready.then(() => { E.dirty = true; });
};
$('#back').onclick = async () => { pause(); await saveNow(); for (const v of VIDS.values()) { v.pause(); v.remove(); } VIDS.clear(); for (const a of AUDS.values()) { a.pause(); a.remove(); } AUDS.clear(); P = null; show('home'); drawHome(); };
const ratioFor = c => !c || c.k === 'c' ? '9:16' : (c.aw > c.ah * 1.2 ? '16:9' : c.ah > c.aw * 1.2 ? '9:16' : '1:1');
$('#newMovie').onclick = async () => {
  const files = await pickFiles('#fileAny'); if (!files.length) return;
  const p = newProject(dname()); P = p; const list = await importFiles(files); if (!list.length) { P = null; return; }
  p.clips = list; const [w, h] = RATIOS[p.ratio = ratioFor(list[0])]; p.w = w; p.h = h;
  await openProject(p); saveNow();
};
$('#newSlide').onclick = async () => {
  const files = await pickFiles('#fileImg'); if (!files.length) return;
  const p = newProject('スライドショー'); P = p; const list = await importFiles(files, { dur: 3, motion: true, trans: true }); if (!list.length) { P = null; return; }
  p.clips = list; await openProject(p); saveNow();
  toast('写真に動きと切りかえをつけました。「おまかせ曲」で音楽も入れられます');
};
$('#newBlank').onclick = async () => {
  const p = newProject('文字の動画'); p.clips = [newClip({ k: 'c', dur: 4, color: 'g:#ff5a7a,#ffb35a' })];
  p.texts = [{ id: uid(), text: 'タイトル', s: 0, d: 4, x: 0.5, y: 0.5, size: 0.11, color: '#ffffff', bg: '#17161b', font: 'Mochiy Pop One', st: 'shadow', an: 'pop' }];
  await openProject(p); saveNow(); S.sel = { k: 't', id: p.texts[0].id }; refresh(); hint('文字をえらんで「編集」で変えられます');
};

window.addEventListener('resize', () => { if (P) { fitOut(); drawTL(); E.dirty = true; } });
if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js');
drawHome();
GS.onReady = () => { E.dirty = true; };
