/* ==========================================================
   Pokerbord v2 – klient
   ========================================================== */
(() => {
  'use strict';

  const $ = (s) => document.querySelector(s);
  const $$ = (s) => [...document.querySelectorAll(s)];
  const fmt = (n) => Number(n || 0).toLocaleString('da-DK');
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  // Profilbilleder: en pokerchip med et bogstav (A–Å) i en af 8 farver
  const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZÆØÅ';
  const CHIP_COLORS = ['#c8202d', '#1f57c3', '#13894a', '#22252c', '#6a2fb5', '#e0701a', '#d23c8c', '#b8892a'];
  const AV_N = LETTERS.length * CHIP_COLORS.length;
  const avParts = (id) => { id = Math.abs(Math.floor(+id || 0)) % AV_N; return { li: id % LETTERS.length, ci: Math.floor(id / LETTERS.length) }; };
  const avLetter = (id) => LETTERS[avParts(id).li];
  const avColor = (id) => CHIP_COLORS[avParts(id).ci];
  const chipBg = (c) => `radial-gradient(circle, ${c} 0 49%, rgba(255,255,255,.9) 50% 53%, ${c} 54% 62%, transparent 63%), repeating-conic-gradient(from 9deg, ${c} 0 22deg, #f3efe6 22deg 34deg)`;
  const avBg = (id) => chipBg(avColor(id));
  const SUIT = { s: '♠', h: '♥', d: '♦', c: '♣' };

  // Placeringer på bordet i procent (visuel plads 0 = dig, nederst i midten)
  const LAYOUTS = {
    wide: {
      seat: [[50, 90], [11, 74], [11, 28], [50, 8], [89, 28], [89, 74]],
      bet: [[50, 71], [26, 65], [25, 36], [50, 24], [75, 36], [74, 65]],
      dealer: [[41, 74], [21, 57], [20, 45], [58, 23], [80, 45], [79, 57]],
      pot: [50, 60], deck: [50, 45], heroCard: [6.5, -4],
    },
    portrait: {
      seat: [[50, 89], [13, 68], [13, 29], [50, 9], [87, 29], [87, 68]],
      bet: [[50, 75], [31, 62], [31, 37], [50, 22], [69, 37], [69, 62]],
      dealer: [[34, 82], [22, 77], [22, 20], [64, 15], [78, 20], [78, 77]],
      pot: [50, 57.5], deck: [50, 47], heroCard: [17, -3],
    },
  };
  let L = LAYOUTS.wide;
  let SEAT_POS = L.seat, BET_POS = L.bet, DEALER_POS = L.dealer, POT_POS = L.pot, DECK_POS = L.deck;
  const portraitMQ = window.matchMedia('(max-width: 700px) and (orientation: portrait)');
  function applyLayout() {
    L = portraitMQ.matches ? LAYOUTS.portrait : LAYOUTS.wide;
    ({ seat: SEAT_POS, bet: BET_POS, dealer: DEALER_POS, pot: POT_POS, deck: DECK_POS } = L);
    const t = document.getElementById('table');
    if (t) t.classList.toggle('portrait', portraitMQ.matches);
    if (typeof render === 'function' && state) { betEls.forEach((b) => { b._amt = -1; }); render(); }
  }
  portraitMQ.addEventListener ? portraitMQ.addEventListener('change', applyLayout) : portraitMQ.addListener(applyLayout);

  const store = {
    get(k, d) { try { const v = localStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* ignorer */ } },
    del(k) { try { localStorage.removeItem(k); } catch (e) { /* ignorer */ } },
  };

  // ==========================================================
  // Lyd (laves med Web Audio – ingen lydfiler nødvendige)
  // ==========================================================
  let soundOn = store.get('poker.sound', true);
  const Sound = (() => {
    let ctx = null, master = null, noiseBuf = null;
    function ensure() {
      if (!ctx) {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) return null;
        ctx = new AC();
        master = ctx.createGain();
        master.gain.value = 0.55;
        master.connect(ctx.destination);
        const len = ctx.sampleRate;
        noiseBuf = ctx.createBuffer(1, len, ctx.sampleRate);
        const d = noiseBuf.getChannelData(0);
        for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
      }
      if (ctx.state === 'suspended') ctx.resume();
      return ctx;
    }
    function env(g, t, peak, dur) {
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(peak, t + 0.006);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    }
    function noise(t, dur, freq, q, peak, type = 'bandpass') {
      const src = ctx.createBufferSource();
      src.buffer = noiseBuf;
      const f = ctx.createBiquadFilter();
      f.type = type; f.frequency.value = freq; f.Q.value = q;
      const g = ctx.createGain();
      env(g, t, peak, dur);
      src.connect(f); f.connect(g); g.connect(master);
      src.start(t, Math.random() * 0.5);
      src.stop(t + dur + 0.03);
    }
    function tone(t, freq, dur, peak, type = 'sine', endFreq) {
      const o = ctx.createOscillator();
      o.type = type;
      o.frequency.setValueAtTime(freq, t);
      if (endFreq) o.frequency.exponentialRampToValueAtTime(endFreq, t + dur);
      const g = ctx.createGain();
      env(g, t, peak, dur);
      o.connect(g); g.connect(master);
      o.start(t); o.stop(t + dur + 0.03);
    }
    const play = (fn) => { if (!soundOn || document.hidden) return; if (!ensure()) return; fn(ctx.currentTime); };
    return {
      unlock: () => { try { ensure(); } catch (e) { /* ignorer */ } },
      card: (d = 0) => play((t) => { noise(t + d, 0.06, 2600, 0.7, 0.32, 'highpass'); noise(t + d + 0.01, 0.05, 900, 1.2, 0.12); }),
      flip: (d = 0) => play((t) => { noise(t + d, 0.09, 1900, 1.1, 0.28); noise(t + d + 0.05, 0.05, 3800, 1, 0.16); }),
      chips: (n = 3, d = 0) => play((t) => {
        for (let i = 0; i < n; i++) {
          const tt = t + d + i * 0.05 + Math.random() * 0.02;
          tone(tt, 2800 + Math.random() * 1600, 0.07, 0.06, 'triangle');
          tone(tt, 5400 + Math.random() * 1400, 0.05, 0.03);
          noise(tt, 0.03, 6500, 2, 0.05);
        }
      }),
      slide: () => play((t) => { noise(t, 0.35, 2200, 0.5, 0.12); for (let i = 0; i < 5; i++) tone(t + 0.2 + i * 0.04, 3200 + Math.random() * 1500, 0.06, 0.04, 'triangle'); }),
      check: () => play((t) => { tone(t, 170, 0.08, 0.5, 'sine', 80); tone(t + 0.12, 160, 0.08, 0.45, 'sine', 75); }),
      fold: () => play((t) => { noise(t, 0.2, 1300, 0.6, 0.22); }),
      shuffle: () => play((t) => { for (let i = 0; i < 18; i++) noise(t + i * 0.03, 0.028, 2600 + Math.random() * 2000, 0.8, 0.16); }),
      turn: () => play((t) => { tone(t, 784, 0.2, 0.16); tone(t + 0.13, 1175, 0.3, 0.13); }),
      tick: () => play((t) => { tone(t, 1500, 0.035, 0.07, 'square'); }),
      win: () => play((t) => { [523, 659, 784, 1047].forEach((f, i) => tone(t + i * 0.09, f, 0.4, 0.12, 'triangle')); }),
      allin: () => play((t) => { tone(t, 220, 0.5, 0.15, 'sawtooth', 440); for (let i = 0; i < 8; i++) tone(t + 0.1 + i * 0.03, 3000 + Math.random() * 2000, 0.06, 0.05, 'triangle'); }),
      msg: () => play((t) => { tone(t, 1320, 0.08, 0.06); }),
    };
  })();
  window.addEventListener('pointerdown', () => Sound.unlock(), { once: true });

  // ==========================================================
  // Tilstand
  // ==========================================================
  let session = store.get('poker.auth', null); // login-session (streng)
  const socket = io({ autoConnect: false, auth: (cb) => cb({ session }) });
  let me = null;             // min profil
  let config = null;
  let state = null;
  let clockOffset = 0;
  let preAction = null;
  let preKey = '';
  let raiseTo = 0;
  let raiseKey = '';
  let actionSent = false;
  let abSig = '';
  let lastTick = -1;
  let unread = false;
  let dealing = false;
  let tablesCache = [];
  let buyCtx = null;          // { mode: 'join'|'topup', table }
  let bonusOffset = 0;

  const serverNow = () => Date.now() + clockOffset;
  const fmtKr = (n) => fmt(n) + ' kr';

  // ==========================================================
  // Lobby: login, profil og menu
  // ==========================================================
  function view(name) {
    for (const v of ['loginView', 'profileView', 'menuView']) $('#' + v).hidden = v !== name;
  }

  async function initLobby() {
    // avatarvælger (profil): bogstav + farve
    $('#avatarPick').innerHTML = `<div class="av-preview chipav" id="avPreview"></div>
      <div class="av-side"><div class="letter-grid">${[...LETTERS].map((l, i) => `<button type="button" class="lt" data-l="${i}">${l}</button>`).join('')}</div>
      <div class="color-row">${CHIP_COLORS.map((c, i) => `<button type="button" class="cl" data-c="${i}" style="background:${chipBg(c)}" aria-label="Farve ${i + 1}"></button>`).join('')}</div></div>`;
    $('#avatarPick').addEventListener('click', (e) => {
      const l = e.target.closest('[data-l]');
      const c = e.target.closest('[data-c]');
      if (l) pick.li = +l.dataset.l;
      if (c) pick.ci = +c.dataset.c;
      markPick();
    });
    $('#profileSave').addEventListener('click', saveProfile);
    $('#nickInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') saveProfile(); });
    $('#profileCancel').addEventListener('click', () => { if (me && me.nick) showMenu(); });
    $('#meEdit').addEventListener('click', () => openProfile());
    $('#logoutBtn').addEventListener('click', logout);
    $('#bonusBtn').addEventListener('click', () => socket.emit('claimBonus', (r) => {
      if (!r || r.error) return toast(r ? r.error : 'Noget gik galt');
      setMe(r.user);
      Sound.win();
      toast(`+${fmtKr(config.dailyBonus)} 🎉`);
      loadBoard();
    }));
    $('#newTableBtn').addEventListener('click', openCreate);
    $('#learnBtn').addEventListener('click', startPractice);
    $('#adminBtn').addEventListener('click', () => openAdmin());
    $('#codeForm').addEventListener('submit', (e) => {
      e.preventDefault();
      const code = $('#codeInput').value.trim().toUpperCase();
      if (code.length !== 5) return toast('Koden er 5 tegn');
      openTableByCode(code);
    });
    $('#codeInput').addEventListener('input', (e) => { e.target.value = e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''); });
    $('#tableList').addEventListener('click', (e) => {
      const b = e.target.closest('[data-code]');
      if (b) openTableByCode(b.dataset.code);
    });
    $$('.modal [data-close]').forEach((b) => b.addEventListener('click', () => closeModals()));
    $$('.modal').forEach((m) => m.addEventListener('click', (e) => { if (e.target === m) closeModals(); }));
    initCreate();
    initBuy();
    $('#testLogin').addEventListener('submit', (e) => { e.preventDefault(); doLogin({ testName: $('#testName').value }); });

    try { config = await (await fetch('/api/config')).json(); } catch (e) { config = { googleClientId: null, dailyBonus: 5000, startBonus: 5000 }; }
    if (session) { socket.connect(); return; }
    showLogin();
  }

  function showLogin() {
    $('#game').hidden = true;
    $('#lobby').hidden = false;
    view('loginView');
    if (config && config.googleClientId) {
      $('#testLogin').hidden = true;
      const tryRender = () => {
        if (!window.google || !google.accounts || !google.accounts.id) return setTimeout(tryRender, 150);
        google.accounts.id.initialize({ client_id: config.googleClientId, callback: (r) => doLogin({ credential: r.credential }) });
        google.accounts.id.renderButton($('#googleBtn'), { theme: 'filled_black', size: 'large', shape: 'pill', text: 'signin_with', locale: 'da', width: 280 });
      };
      tryRender();
    } else {
      $('#googleBtn').innerHTML = '';
      $('#testLogin').hidden = false;
    }
  }

  async function doLogin(body) {
    $('#loginErr').textContent = '';
    try {
      const r = await fetch('/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const d = await r.json();
      if (!r.ok || d.error) return ($('#loginErr').textContent = d.error || 'Login fejlede');
      session = d.session;
      store.set('poker.auth', session);
      socket.connect();
    } catch (e) { $('#loginErr').textContent = 'Kunne ikke forbinde – prøv igen'; }
  }

  function logout() {
    if (!confirm('Vil du logge ud?')) return;
    store.del('poker.auth');
    session = null;
    me = null;
    socket.disconnect();
    try { if (window.google && google.accounts) google.accounts.id.disableAutoSelect(); } catch (e) { /* */ }
    showLogin();
  }

  function setMe(u) {
    me = u;
    if (u.prefs) setPrefs(u.prefs, false);
    if (u.serverNow) bonusOffset = u.serverNow - Date.now();
    $('#meNick').textContent = u.nick || '';
    $('#meAv').textContent = avLetter(u.avatar || 0);
    $('#meAv').style.background = avBg(u.avatar || 0);
    renderBalance();
    renderBonus();
    $('#adminBtn').hidden = !u.isAdmin;
    $('#drAdmin').hidden = !u.isAdmin;
    const li = Math.min((u.learn && u.learn.idx) || 0, 7);
    $('#learnProg').textContent = u.grad ? 'Gennemført 🎓 – øv dig igen når som helst' : li ? `Du er nået til mission ${li + 1} af 7` : 'Spil mod bots og klar 7 missioner';
    $('#learnReward').hidden = !!(u.learn && u.learn.rewarded);
  }
  function renderBalance() {
    if (!me) return;
    $('#meBalance').textContent = fmtKr(me.balance);
    const gb = $('#gameBal');
    if (gb) gb.textContent = fmtKr(me.balance);
  }
  function renderBonus() {
    if (!me) return;
    const left = me.bonusAt - (Date.now() + bonusOffset);
    const b = $('#bonusBtn');
    if (left <= 0) { b.disabled = false; b.innerHTML = `🎁 Hent ${fmtKr(config ? config.dailyBonus : 5000)}`; b.classList.add('pulse'); }
    else {
      const h = Math.floor(left / 3600000), m = Math.floor((left % 3600000) / 60000);
      b.disabled = true; b.classList.remove('pulse');
      b.innerHTML = `🎁 Bonus om ${h ? h + ' t ' : ''}${m} min`;
    }
  }
  setInterval(renderBonus, 20000);

  const pick = { li: 0, ci: 0 };
  function markPick() {
    $$('#avatarPick .lt').forEach((b) => b.classList.toggle('sel', +b.dataset.l === pick.li));
    $$('#avatarPick .cl').forEach((b) => b.classList.toggle('sel', +b.dataset.c === pick.ci));
    const id = pick.ci * LETTERS.length + pick.li;
    $('#avPreview').textContent = avLetter(id);
    $('#avPreview').style.background = avBg(id);
  }
  function openProfile() {
    view('profileView');
    $('#lobby').hidden = false;
    $('#game').hidden = true;
    $('#nickInput').value = (me && (me.nick || me.suggested)) || '';
    if (me && me.nick) Object.assign(pick, avParts(me.avatar));
    else {
      const first = ($('#nickInput').value || 'A').trim().charAt(0).toUpperCase();
      pick.li = Math.max(0, LETTERS.indexOf(first));
      pick.ci = Math.floor(Math.random() * CHIP_COLORS.length);
    }
    markPick();
    $('#profileCancel').hidden = !(me && me.nick);
    $('#profileErr').textContent = '';
    setTimeout(() => $('#nickInput').focus(), 50);
  }
  function saveProfile() {
    socket.emit('setProfile', { nick: $('#nickInput').value, avatar: pick.ci * LETTERS.length + pick.li }, (r) => {
      if (!r || r.error) return ($('#profileErr').textContent = r ? r.error : 'Noget gik galt');
      setMe(r.user);
      showMenu();
    });
  }

  function showMenu() {
    $('#game').hidden = true;
    $('#lobby').hidden = false;
    state = null;
    view('menuView');
    socket.emit('lobby');
    loadBoard();
    $('#storageNote').hidden = !!(me && me.storage);
    // invitationslink ?bord=KODE
    const urlCode = (new URLSearchParams(location.search).get('bord') || '').toUpperCase();
    if (urlCode) { history.replaceState(null, '', location.pathname); openTableByCode(urlCode); }
  }

  function loadBoard() {
    socket.emit('leaderboard', (rows) => {
      $('#leaderboard').innerHTML = rows.length ? rows.map((r, i) => `
        <li class="${r.you ? 'you' : ''}"><span class="rank">${['🥇', '🥈', '🥉'][i] || i + 1}</span>
        <span class="lb-av chipav" style="background:${avBg(r.avatar)}">${avLetter(r.avatar)}</span>
        <span class="lb-nm">${esc(r.nick)}${r.grad ? ' 🎓' : ''}</span><b>${fmtKr(r.worth)}</b></li>`).join('') : '<li class="empty">Ingen endnu</li>';
    });
  }

  socket.on('tables', (list) => { tablesCache = list; renderTables(); });
  function renderTables() {
    const el = $('#tableList');
    if (!tablesCache.length) {
      el.innerHTML = `<div class="empty-tables"><div class="big">♠</div><p>Ingen åbne borde lige nu.</p><button class="btn btn-gold" id="emptyCreate">Opret det første</button></div>`;
      $('#emptyCreate').onclick = openCreate;
      return;
    }
    el.innerHTML = tablesCache.map((t) => {
      const full = t.players >= t.max;
      const dots = Array.from({ length: t.max }, (_, i) => `<i class="${i < t.players ? 'on' : ''}"></i>`).join('');
      return `<div class="trow">
        <div class="t-main"><b>${esc(t.name)}</b><small>Blinds ${fmt(t.sb)}/${fmt(t.bb)}</small></div>
        <div class="t-buy"><small>Buy-in</small><b>${fmt(t.minBuy)} – ${fmtKr(t.maxBuy)}</b></div>
        <div class="t-seats"><span class="dots">${dots}</span><small>${t.players}/${t.max}</small></div>
        <button class="btn ${full ? '' : 'btn-gold'} btn-small" data-code="${t.code}" ${full ? 'disabled' : ''}>${full ? 'Fuldt' : 'Sæt dig'}</button>
      </div>`;
    }).join('');
  }

  function openTableByCode(code) {
    socket.emit('tableInfo', code, (t) => {
      if (!t || t.error) return toast(t ? t.error : 'Bordet findes ikke');
      openBuy('join', t);
    });
  }

  // ---------- opret bord ----------
  const STAKES = [[5, 10], [10, 20], [25, 50], [50, 100], [100, 200], [250, 500], [500, 1000]];
  let cStake = 1, cPublic = true;
  function initCreate() {
    $('#stakeRow').innerHTML = STAKES.map(([s, b], i) => `<button type="button" class="pill" data-s="${i}">${fmt(s)}/${fmt(b)}</button>`).join('');
    $('#stakeRow').addEventListener('click', (e) => {
      const b = e.target.closest('[data-s]');
      if (!b) return;
      cStake = +b.dataset.s;
      const bb = STAKES[cStake][1];
      $('#tMin').value = bb * 50; $('#tMax').value = bb * 200;
      markCreate();
    });
    $$('#createModal [data-pub]').forEach((b) => b.addEventListener('click', () => { cPublic = b.dataset.pub === '1'; markCreate(); }));
    ['tMin', 'tMax'].forEach((id) => $('#' + id).addEventListener('input', markCreate));
    $('#createGo').addEventListener('click', () => {
      const settings = { name: $('#tName').value, stake: cStake, minBuy: +$('#tMin').value, maxBuy: +$('#tMax').value, turnSeconds: $('#tTurn').value, isPublic: cPublic };
      socket.emit('create', { settings }, (r) => {
        if (!r || r.error) return ($('#createErr').textContent = r ? r.error : 'Noget gik galt');
        closeModals();
        openBuy('join', r.table);
      });
    });
  }
  function markCreate() {
    $$('#stakeRow .pill').forEach((b) => b.classList.toggle('on', +b.dataset.s === cStake));
    $$('#createModal [data-pub]').forEach((b) => b.classList.toggle('active', (b.dataset.pub === '1') === cPublic));
    const bb = STAKES[cStake][1];
    const mn = +$('#tMin').value || 0, mx = +$('#tMax').value || 0;
    let hint = `Min. ${Math.round(mn / bb)} og maks. ${Math.round(mx / bb)} big blinds.`;
    if (mn < bb * 10) hint = `Minimum skal være mindst ${fmtKr(bb * 10)} (10 big blinds).`;
    else if (mx < mn) hint = 'Maks. skal være mindst lige så højt som min.';
    else if (me && mn > me.balance) hint = `Du har kun ${fmtKr(me.balance)} – sænk minimum for selv at kunne sætte dig.`;
    $('#tHint').textContent = hint;
    $('#createErr').textContent = '';
  }
  function openCreate() {
    $('#tName').value = me && me.nick ? `${me.nick}s bord` : 'Pokerbord';
    cStake = 1; cPublic = true;
    $('#tMin').value = 1000; $('#tMax').value = 4000;
    markCreate();
    $('#createModal').hidden = false;
  }

  // ---------- buy-in / køb flere chips ----------
  function initBuy() {
    const rng = $('#buyRange');
    rng.addEventListener('input', () => setBuy(+rng.value));
    $$('#buyModal [data-b]').forEach((b) => b.addEventListener('click', () => {
      const { lo, hi } = buyCtx;
      setBuy(b.dataset.b === 'min' ? lo : b.dataset.b === 'max' ? hi : Math.round((lo + hi) / 2));
    }));
    $('#buyGo').addEventListener('click', () => {
      const amt = buyCtx.amount;
      if (buyCtx.mode === 'join') {
        socket.emit('join', { code: buyCtx.table.code, buyIn: amt }, (r) => {
          if (!r || r.error) return ($('#buyErr').textContent = r ? r.error : 'Noget gik galt');
          if (typeof r.balance === 'number') { me.balance = r.balance; renderBalance(); }
          closeModals();
          showGame();
        });
      } else {
        socket.emit('topup', amt);
        closeModals();
      }
    });
  }
  function openBuy(mode, t, current = 0) {
    const bal = me ? me.balance : 0;
    const lo = Math.max(1, t.minBuy - current);
    const hi = Math.min(t.maxBuy - current, bal);
    buyCtx = { mode, table: t, lo, hi, amount: lo };
    $('#buyTitle').textContent = mode === 'join' ? t.name : 'Køb flere chips';
    $('#buyInfo').innerHTML = `Blinds ${fmt(t.sb)}/${fmt(t.bb)} · buy-in ${fmt(t.minBuy)} – ${fmtKr(t.maxBuy)}` + (current ? `<br>Du har ${fmtKr(current)} på bordet` : '');
    $('#buyBal').textContent = `Din balance: ${fmtKr(bal)}`;
    $('#buyErr').textContent = '';
    const ok = hi >= lo && hi > 0;
    $('#buyRange').disabled = !ok;
    $('#buyGo').disabled = !ok;
    $('#buyGo').textContent = mode === 'join' ? 'Sæt dig' : 'Køb chips';
    if (!ok) {
      $('#buyAmt').textContent = '–';
      $('#buyErr').textContent = t.maxBuy - current <= 0 ? 'Du har allerede maks. på bordet' : `Du har ikke nok coins (mindst ${fmtKr(lo)})`;
    } else {
      $('#buyRange').min = lo; $('#buyRange').max = hi;
      $('#buyRange').step = Math.max(1, t.bb);
      setBuy(mode === 'join' ? Math.min(hi, Math.max(lo, Math.round((t.minBuy + t.maxBuy) / 2))) : hi);
    }
    $('#buyModal').hidden = false;
  }
  function setBuy(v) {
    const { lo, hi } = buyCtx;
    v = Math.max(lo, Math.min(hi, Math.round(v)));
    buyCtx.amount = v;
    $('#buyRange').value = v;
    $('#buyAmt').textContent = fmt(v);
  }
  function closeModals() { $$('.modal').forEach((m) => { m.hidden = true; }); }

  socket.on('balance', (b) => { if (me) { me.balance = b; renderBalance(); } });

  function showLobby() { showMenu(); }

  function showGame() {
    $('#lobby').hidden = true;
    $('#game').hidden = false;
    $('#chatLog').innerHTML = '';
    $('#game').classList.remove('side-off');
    resetTable();
    renderBalance();
  }

  // ==========================================================
  // Opbygning af bordet
  // ==========================================================
  const seatEls = [];
  const betEls = [];
  const slotEls = [];

  function buildTable() {
    const seats = $('#seats');
    const bets = $('#bets');
    for (let i = 0; i < 6; i++) {
      const s = document.createElement('div');
      s.className = 'seat empty';
      s.innerHTML = `
        <div class="seat-cards"></div>
        <div class="act-tag"></div>
        <div class="bubble"></div>
        <div class="avatar chipav"><div class="ring"></div><span class="emoji"></span></div>
        <div class="hand-hint"></div>
        <div class="plate"><div class="nm"></div><div class="ch"></div></div>`;
      s.q = {
        cards: s.querySelector('.seat-cards'), tag: s.querySelector('.act-tag'), bubble: s.querySelector('.bubble'),
        avatar: s.querySelector('.avatar'), emoji: s.querySelector('.emoji'), ring: s.querySelector('.ring'), hint: s.querySelector('.hand-hint'),
        nm: s.querySelector('.nm'), ch: s.querySelector('.ch'),
      };
      seats.appendChild(s);
      seatEls.push(s);
      const b = document.createElement('div');
      b.className = 'bet-spot';
      bets.appendChild(b);
      betEls.push(b);
    }
    const board = $('#board');
    for (let i = 0; i < 5; i++) {
      const sl = document.createElement('div');
      sl.className = 'slot';
      board.appendChild(sl);
      slotEls.push(sl);
    }
  }

  function resetTable() {
    seatEls.forEach((s) => { s._cardsKey = null; delete s.dataset.dealt; s.q.cards.innerHTML = ''; });
    betEls.forEach((b) => { b._amt = -1; b.innerHTML = ''; });
    slotEls.forEach((s) => { s._c = null; s.innerHTML = ''; });
    $('#fx').innerHTML = '';
    abSig = '';
  }

  const vis = (seat) => (state && state.you && state.you.seat != null ? (seat - state.you.seat + 6) % 6 : seat);

  // ---------- kort og chips ----------
  function cardHTML(c, extra = '') {
    if (!c || c === '??') return `<div class="card back ${extra}"></div>`;
    const r = c[0] === 'T' ? '10' : c[0];
    const s = c[1];
    const red = s === 'h' || s === 'd' ? 'red' : '';
    return `<div class="card face ${red} s-${s} ${extra}" data-c="${c}"><span class="cr">${r}<i>${SUIT[s]}</i></span><span class="cs">${SUIT[s]}</span><span class="cr br">${r}<i>${SUIT[s]}</i></span></div>`;
  }
  const flipHTML = (c, delay = 0) => `<div class="flip" style="animation-delay:${delay}ms">${cardHTML(c)}<div class="card back"></div></div>`;

  const DENOMS = [1000, 500, 100, 25, 5, 1];
  function chipStack(amount, maxCols = 4) {
    let rest = Math.max(0, Math.round(amount));
    const cols = [];
    for (const d of DENOMS) {
      const n = Math.floor(rest / d);
      if (n > 0) { cols.push([d, n]); rest -= n * d; }
    }
    const shown = cols.slice(0, maxCols);
    const maxH = Math.max(1, ...shown.map(([, n]) => Math.min(n, 10)));
    return `<div class="stack" style="height:calc(${maxH - 1} * var(--u) * .3 + var(--u) * 1.7)">${shown.map(([d, n]) => {
      const k = Math.min(n, 10);
      let chips = '';
      for (let i = 0; i < k; i++) chips += `<i class="chip c${d}" style="--i:${i}"></i>`;
      return `<div class="chip-col" style="height:calc(${k - 1} * var(--u) * .3 + var(--u) * 1.7)">${chips}</div>`;
    }).join('')}</div>`;
  }
  const miniChips = (n = 3, denom = 25) => {
    let s = '';
    for (let i = 0; i < n; i++) s += `<i class="chip c${denom}" style="--i:${i}"></i>`;
    return `<div class="stack"><div class="chip-col" style="height:calc(${n - 1} * var(--u) * .3 + var(--u) * 1.7)">${s}</div></div>`;
  };
  const denomFor = (amt) => DENOMS.find((d) => amt >= d * 2) || 1;

  // ==========================================================
  // Effekter
  // ==========================================================
  const animOK = () => !document.hidden;
  function px(p) {
    const t = $('#table');
    return [t.clientWidth * p[0] / 100, t.clientHeight * p[1] / 100];
  }
  function fly(from, to, html, opts = {}) {
    const { dur = 450, delay = 0, fade = false, rot = 0, scaleTo = 1, easing = 'cubic-bezier(.25,.75,.3,1)' } = opts;
    return new Promise((resolve) => {
      if (!animOK()) return resolve();
      const el = document.createElement('div');
      el.className = 'fly';
      el.innerHTML = html;
      $('#fx').appendChild(el);
      const [x0, y0] = px(from);
      const [x1, y1] = px(to);
      const a = el.animate([
        { transform: `translate(${x0}px, ${y0}px) translate(-50%, -50%) rotate(0deg) scale(1)`, opacity: 1 },
        { transform: `translate(${x1}px, ${y1}px) translate(-50%, -50%) rotate(${rot}deg) scale(${scaleTo})`, opacity: fade ? 0 : 1 },
      ], { duration: dur, delay, easing, fill: 'both' });
      a.onfinish = () => { el.remove(); resolve(); };
      a.oncancel = () => { el.remove(); resolve(); };
    });
  }

  function animateDeal(next) {
    const h = next.hand;
    const order = [];
    for (let i = 1; i <= 6; i++) {
      const s = (h.dealer + i) % 6;
      const st = next.seats[s];
      if (st && st.inHand) order.push(s);
    }
    order.forEach((s) => { seatEls[s].dataset.dealt = '0'; });
    if (!animOK()) { order.forEach((s) => delete seatEls[s].dataset.dealt); return; }
    dealing = true;
    Sound.shuffle();
    const step = 110;
    let k = 0;
    const promises = [];
    for (let r = 0; r < 2; r++) {
      for (const s of order) {
        const delay = 450 + k * step;
        const target = SEAT_POS[vis(s)];
        const isMe = s === next.you.seat;
        const to = isMe ? [target[0] + L.heroCard[0], target[1] + L.heroCard[1]] : [target[0], target[1] - 7];
        const rot = (r === 0 ? -1 : 1) * (8 + Math.random() * 6) + 360;
        setTimeout(() => Sound.card(), delay);
        promises.push(fly(DECK_POS, to, '<div class="card back"></div>', { dur: 380, delay, rot, scaleTo: isMe ? 1.5 : 1 }).then(() => {
          const el = seatEls[s];
          if (!state || !state.hand || state.hand.id !== h.id) return;
          if (r === 0) el.dataset.dealt = '1';
          else delete el.dataset.dealt;
        }));
        k++;
      }
    }
    Promise.all(promises).then(() => { dealing = false; });
  }

  // ==========================================================
  // Modtag tilstand fra serveren
  // ==========================================================
  socket.on('state', (next) => {
    const prev = state;
    clockOffset = next.serverNow - Date.now();
    state = next;
    if ($('#game').hidden) showGame();

    const h = next.hand;
    const ph = prev && prev.hand;
    const sameHand = h && ph && h.id === ph.id;
    const newHand = h && (!ph || ph.id !== h.id);

    if (newHand) {
      resetHandVisuals();
      if (prev) animateDeal(next);
    }
    if (!h && ph) resetHandVisuals();

    // forhånds-handlinger nulstilles ved ny gade
    const pk = h ? `${h.id}-${h.street}` : '';
    if (pk !== preKey) { preKey = pk; if (preAction !== 'callany' || !sameHand) preAction = null; }
    actionSent = false;

    render(prev);
    if (prev && sameHand) animateDiff(prev, next);
    if (sameHand && ph && ph.board.length !== h.board.length) {
      for (let i = ph.board.length; i < h.board.length; i++) Sound.flip((i - ph.board.length) * 0.15);
    }

    // min tur
    if (h && next.actions && (!ph || ph.toAct !== h.toAct || !sameHand)) {
      if (!tryPreAction(next)) {
        Sound.turn();
        if (document.hidden) flashTitle();
      }
    }
  });

  function resetHandVisuals() {
    seatEls.forEach((s) => { s._cardsKey = null; delete s.dataset.dealt; s.classList.remove('winner'); });
    slotEls.forEach((s) => { s._c = null; s.innerHTML = ''; });
    betEls.forEach((b) => { b._amt = -1; b.classList.remove('hide'); });
    $('#banner').classList.remove('show');
  }

  function animateDiff(prev, next) {
    const ph = prev.hand;
    const h = next.hand;
    let collected = false;
    for (let s = 0; s < 6; s++) {
      const a = prev.seats[s];
      const b = next.seats[s];
      if (!a || !b) continue;
      // indsats øget → chips flyver fra spilleren til feltet
      if (b.bet > a.bet) {
        const add = b.bet - a.bet;
        const bet = betEls[s];
        bet.classList.add('hide');
        const p0 = SEAT_POS[vis(s)];
        fly(p0, BET_POS[vis(s)], miniChips(Math.min(5, 2 + Math.floor(Math.log10(add + 1))), denomFor(add)), { dur: 380 })
          .then(() => bet.classList.remove('hide'));
        Sound.chips(Math.min(6, 2 + Math.floor(add / Math.max(1, h.bb))));
        if (b.allIn && !a.allIn) setTimeout(() => Sound.allin(), 120);
      }
      // indsatser samlet i potten
      if (a.bet > 0 && b.bet === 0 && !b.folded) {
        fly(BET_POS[vis(s)], POT_POS, miniChips(3, denomFor(a.bet)), { dur: 420, delay: 60 });
        collected = true;
      } else if (a.bet > 0 && b.bet === 0 && b.folded) {
        fly(BET_POS[vis(s)], POT_POS, miniChips(3, denomFor(a.bet)), { dur: 420, delay: 60 });
        collected = true;
      }
      // fold → kortene smides ind mod midten
      if (b.folded && !a.folded) {
        const p0 = SEAT_POS[vis(s)];
        const from = s === next.you.seat ? [p0[0] + L.heroCard[0], p0[1] + L.heroCard[1]] : [p0[0], p0[1] - 6];
        fly(from, [DECK_POS[0] + (Math.random() * 6 - 3), DECK_POS[1] - 8], '<div class="card back"></div><div class="card back" style="position:absolute;left:calc(var(--u) * .6);top:calc(var(--u) * .2)"></div>', { dur: 450, fade: true, rot: 120 });
        Sound.fold();
      }
      if (b.action && b.action.type === 'check' && (!a.action || a.action.type !== 'check')) Sound.check();
    }
    if (collected) Sound.slide();

    // vindere → potten flyver til dem
    if (h.results && !ph.results) {
      const amt = h.results.winners.reduce((x, w) => x + w.amount, 0);
      h.results.winners.forEach((w, i) => {
        fly(POT_POS, SEAT_POS[vis(w.seat)], chipStack(w.amount, 3), { dur: 650, delay: 500 + i * 250, scaleTo: 0.8 });
      });
      setTimeout(() => {
        Sound.chips(Math.min(9, 3 + Math.floor(amt / Math.max(1, h.bb) / 4)));
        if (h.results.winners.some((w) => w.seat === next.you.seat)) Sound.win();
      }, 750);
    }
  }

  function tryPreAction(next) {
    if (!preAction || !next.actions || actionSent) return false;
    const a = next.actions;
    let act = null;
    if (preAction === 'checkfold') act = a.canCheck ? 'check' : 'fold';
    else if (preAction === 'check') act = a.canCheck ? 'check' : null;
    else if (preAction === 'callany') act = a.canCheck ? 'check' : 'call';
    preAction = null;
    if (!act) return false;
    sendAction(act);
    return true;
  }

  // ==========================================================
  // Tegn bordet
  // ==========================================================
  function render() {
    if (!state) return;
    const h = state.hand;
    $('#codeTxt').textContent = state.code;
    renderBlinds();

    const results = h && h.results;
    const winSeats = new Set(results ? results.winners.map((w) => w.seat) : []);
    const winCards = new Set();
    if (results && results.showdown) results.winners.forEach((w) => (w.cards || []).forEach((c) => winCards.add(c)));

    // ---- pladser ----
    for (let i = 0; i < 6; i++) {
      const el = seatEls[i];
      const st = state.seats[i];
      const v = vis(i);
      const [x, y] = SEAT_POS[v];
      el.style.left = x + '%';
      el.style.top = y + '%';
      el.classList.toggle('hero', !!(st && st.isYou));
      el.classList.toggle('you', !!(st && st.isYou));
      if (!st) {
        el.className = 'seat empty';
        el.q.emoji.textContent = '';
        el.q.avatar.style.background = '';
        el.q.nm.textContent = 'Ledig plads';
        el.q.ch.textContent = '';
        el.q.tag.className = 'act-tag';
        el.q.cards.innerHTML = '';
        el._cardsKey = null;
        el.q.hint.classList.remove('show');
        betEls[i].innerHTML = ''; betEls[i]._amt = -1;
        continue;
      }
      el.classList.remove('empty');
      el.classList.toggle('folded', st.inHand && st.folded);
      el.classList.toggle('out', !st.inHand && (st.sittingOut || st.chips === 0));
      el.classList.toggle('offline', !st.connected);
      el.classList.toggle('turn', !!(h && h.toAct === i && !results));
      el.classList.toggle('winner', winSeats.has(i));
      el.q.emoji.textContent = avLetter(st.avatar);
      el.q.avatar.style.background = avBg(st.avatar);
      el.q.nm.innerHTML = esc(st.name) + (st.isBot ? ' <span class="bot-tag">BOT</span>' : st.isHost && !state.practice ? '<span class="host" title="Vært">👑</span>' : '');
      el.q.ch.textContent = st.inHand && st.allIn && !results ? 'ALL-IN' : st.chips === 0 && !st.inHand ? 'Ingen chips' : st.sittingOut && !st.inHand ? 'Pause' : fmt(st.chips) + ' kr';

      // tag over avataren
      let tagText = '', tagCls = '';
      const w = results && results.winners.find((x) => x.seat === i);
      if (w) { tagText = `Vinder +${fmt(w.amount)}`; tagCls = 'win'; }
      else if (results && results.showdown && results.handNames && results.handNames[i]) { tagText = results.handNames[i]; tagCls = 'hand'; }
      else if (st.action && h && !results) {
        const a = st.action;
        const L = { fold: 'Fold', check: 'Check', call: `Call ${fmt(a.amount)}`, bet: `Byd ${fmt(a.amount)}`, raise: `Hæv ${fmt(a.amount)}`, allin: 'All-in', sb: 'Small blind', bb: 'Big blind' };
        tagText = L[a.type] || ''; tagCls = a.type;
      }
      el.q.tag.textContent = tagText;
      el.q.tag.className = 'act-tag ' + tagCls + (tagText ? ' show' : '');

      // kort
      const key = st.cards.join(',') + (st.folded ? 'F' : '');
      if (key !== el._cardsKey) {
        const prevCards = el._cardsKey ? el._cardsKey.replace('F', '').split(',') : [];
        el.q.cards.innerHTML = st.cards.map((c, k) => {
          if (c !== '??' && prevCards[k] === '??') return flipHTML(c, k * 120);
          if (c !== '??' && !st.isYou && !prevCards[k]) return flipHTML(c, k * 120);
          return cardHTML(c, st.isYou && !prevCards[k] ? 'pop' : '');
        }).join('');
        if (prevCards.includes('??') && st.cards.some((c) => c !== '??')) Sound.flip();
        el._cardsKey = key;
      }
      el.q.cards.classList.toggle('shown', !st.isYou && st.cards.some((c) => c !== '??'));
      // navnet på din hånd under dine kort
      if (st.isYou) {
        const mh = !results && st.inHand && !st.folded ? myHandNow() : null;
        el.q.hint.textContent = mh ? mh.name : '';
        el.q.hint.classList.toggle('show', !!mh);
      } else el.q.hint.classList.remove('show');

      // indsats
      const bet = betEls[i];
      const [bx, by] = BET_POS[v];
      bet.style.left = bx + '%';
      bet.style.top = by + '%';
      if (bet._amt !== st.bet) {
        bet._amt = st.bet;
        bet.innerHTML = st.bet > 0 ? chipStack(st.bet) + `<div class="amt-pill">${fmt(st.bet)}</div>` : '';
      }
    }

    // vinderkort fremhæves
    $$('#table .card.face').forEach((c) => {
      const inWin = winCards.has(c.dataset.c);
      const owner = c.closest('.seat');
      const ownerSeat = owner ? seatEls.indexOf(owner) : -1;
      c.classList.toggle('win', inWin && (ownerSeat < 0 || winSeats.has(ownerSeat)));
      c.classList.toggle('dim', !!(results && results.showdown && ownerSeat < 0 && !inWin));
    });

    // ---- dealer-knap ----
    const db = $('#dealerBtn');
    const dSeat = h ? h.dealer : state.dealerSeat;
    if (dSeat != null && dSeat >= 0 && state.seats[dSeat]) {
      const [dx, dy] = DEALER_POS[vis(dSeat)];
      db.style.left = dx + '%';
      db.style.top = dy + '%';
      db.style.opacity = 1;
    } else db.style.opacity = 0;

    // ---- fælleskort ----
    const board = h ? h.board : [];
    let newIdx = 0;
    for (let i = 0; i < 5; i++) {
      const sl = slotEls[i];
      const c = board[i] || null;
      if (sl._c !== c) {
        sl.innerHTML = c ? flipHTML(c, newIdx++ * 160) : '';
        sl._c = c;
      }
    }
    // fremhæv/dæmp igen efter nye kort
    if (results && results.showdown) {
      $$('#board .card.face').forEach((c) => { c.classList.toggle('win', winCards.has(c.dataset.c)); c.classList.toggle('dim', !winCards.has(c.dataset.c)); });
    }

    // ---- pot ----
    const potEl = $('#pot');
    if (h && !results && h.pot > 0) {
      const pots = h.pots || [];
      let side = '';
      if (pots.length > 1) side = `<div class="side-pots">${pots.map((p, k) => `<span>${k === 0 ? 'Hovedpot' : 'Sidepot ' + k}: ${fmt(p.amount)}</span>`).join('')}</div>`;
      potEl.innerHTML = `<div class="pot-main">${chipStack(h.pot, 5)}</div><div class="amt-pill">Pot: ${fmt(h.pot)} kr</div>${side}`;
    } else if (h && !results) {
      let live = 0;
      state.seats.forEach((s) => { if (s && s.inHand) live += s.bet; });
      potEl.innerHTML = live > 0 ? `<div class="amt-pill">Pot: ${fmt(live)} kr</div>` : '';
    } else potEl.innerHTML = '';

    // ---- banner ----
    const banner = $('#banner');
    if (results) {
      const lines = results.winners.map((w) => {
        const st = state.seats[w.seat];
        const nm = st ? esc(st.name) : '?';
        return `🏆 ${nm} vinder ${fmt(w.amount)} kr${w.handName ? `<small>${esc(w.handName)}</small>` : ''}`;
      });
      banner.innerHTML = lines.join('<div style="height:.4cqw"></div>');
      setTimeout(() => banner.classList.add('show'), 450);
    } else banner.classList.remove('show');

    renderWait();
    renderActionBar();
    renderLearn();
    if (!$('#side-stats').hidden) renderStats();
  }

  function renderBlinds() {
    const b = state.blinds;
    let txt = `<span class="lvl">${esc(state.settings.name || 'Bord')}</span>Blinds <b>${fmt(b.sb)} / ${fmt(b.bb)}</b>`;
    if (state.started && b.nextAt) {
      const ms = Math.max(0, b.nextAt - serverNow());
      const m = Math.floor(ms / 60000);
      const s = Math.floor((ms % 60000) / 1000);
      txt += ` · stiger til ${fmt(b.next.sb)}/${fmt(b.next.bb)} om <b>${m}:${String(s).padStart(2, '0')}</b>`;
    }
    if (state.hand) txt += ` · hånd #${state.hand.id}`;
    $('#blindsInfo').innerHTML = txt;
  }

  function renderWait() {
    const box = $('#waitBox');
    const players = state.seats.filter(Boolean);
    if (!state.started) {
      const host = players.find((p) => p.isHost);
      box.hidden = false;
      box.innerHTML = `
        <h3>${players.length < 2 ? 'Venter på spillere…' : `${players.length} spillere ved bordet`}</h3>
        <p>Send koden til dine venner, så de kan sætte sig:</p>
        <div class="big-code">${state.code}</div>
        ${state.you.isHost
          ? `<button class="btn btn-gold" id="startBtn" ${players.length < 2 ? 'disabled' : ''}>Start spillet</button>`
          : `<p>Venter på at ${esc(host ? host.name : 'værten')} starter spillet</p>`}`;
      const sb = $('#startBtn');
      if (sb) sb.onclick = () => socket.emit('start');
    } else if (!state.hand && state.practice) {
      box.hidden = true;
    } else if (!state.hand) {
      box.hidden = false;
      box.innerHTML = `<h3>Venter på flere spillere…</h3><p>Der skal være mindst 2 spillere med chips, der ikke holder pause.</p><div class="big-code">${state.code}</div>`;
    } else box.hidden = true;
  }

  // ==========================================================
  // Handlingsbjælken
  // ==========================================================
  function renderActionBar() {
    const bar = $('#actionBar');
    const h = state.hand;
    const me = state.seats[state.you.seat];
    if (!me) { bar.innerHTML = '<div class="ab-info">Du sidder ikke ved bordet.</div>'; return; }
    const a = state.actions;
    const inLive = h && !h.results && me.inHand && !me.folded && !me.allIn;
    const toActName = h && h.toAct != null && state.seats[h.toAct] ? state.seats[h.toAct].name : '';
    const sig = JSON.stringify([!!a && !actionSent, a, inLive, preAction, me.chips, me.sittingOut, me.inHand, me.folded, me.allIn, me.shown, state.started, h && h.id, h && h.street, h && !!h.results, toActName]);
    if (sig === abSig) return;
    abSig = sig;

    if (a && !actionSent) {
      const rk = `${h.id}-${h.street}-${a.currentBet}`;
      if (rk !== raiseKey) { raiseKey = rk; raiseTo = a.minTo; }
      raiseTo = Math.min(Math.max(raiseTo, a.minTo), a.maxTo);
      const callAllIn = a.toCall > 0 && a.toCall >= a.maxTo - a.myBet;
      bar.innerHTML = `
        <div class="ab-main">
          <button class="btn btn-red" data-act="fold">Fold<small>F</small></button>
          ${a.canCheck
            ? '<button class="btn btn-blue" data-act="check">Check<small>C</small></button>'
            : `<button class="btn btn-green" data-act="call">${callAllIn ? 'All-in' : 'Call'} ${fmt(a.toCall)}<small>C</small></button>`}
          ${a.canRaise ? `<button class="btn btn-gold" data-act="raise"><span id="raiseLbl"></span><small>R</small></button>` : ''}
        </div>
        ${a.canRaise ? `
        <div class="raise-box">
          <div class="presets">
            <button data-pre="min">Min</button>
            <button data-pre="0.5">½ pot</button>
            <button data-pre="0.75">¾ pot</button>
            <button data-pre="1">Pot</button>
            <button data-pre="all">All-in</button>
          </div>
          <div class="slider-row">
            <input type="range" id="raiseRange" min="${a.minTo}" max="${a.maxTo}" step="1" value="${raiseTo}">
            <input type="number" id="raiseNum" min="${a.minTo}" max="${a.maxTo}" value="${raiseTo}">
          </div>
        </div>` : ''}`;
      if (a.canRaise) {
        const setRaise = (v, from) => {
          v = Math.round(Number(v) || a.minTo);
          v = Math.min(Math.max(v, a.minTo), a.maxTo);
          raiseTo = v;
          if (from !== 'range') $('#raiseRange').value = v;
          if (from !== 'num') $('#raiseNum').value = v;
          $('#raiseLbl').textContent = v >= a.maxTo ? `All-in ${fmt(v)}` : `${a.isBet ? 'Byd' : 'Hæv til'} ${fmt(v)}`;
        };
        setRaise(raiseTo);
        $('#raiseRange').addEventListener('input', (e) => setRaise(e.target.value, 'range'));
        $('#raiseNum').addEventListener('change', (e) => setRaise(e.target.value, 'num'));
        $('#raiseNum').addEventListener('keydown', (e) => { if (e.key === 'Enter') { setRaise(e.target.value); sendAction('raise'); } });
        bar.querySelectorAll('[data-pre]').forEach((b) => b.addEventListener('click', () => {
          const p = b.dataset.pre;
          if (p === 'min') return setRaise(a.minTo);
          if (p === 'all') return setRaise(a.maxTo);
          const f = parseFloat(p);
          const potAfterCall = a.potTotal + a.toCall;
          let to = a.currentBet + f * potAfterCall;
          const bb = h.bb;
          to = Math.round(to / bb) * bb || to;
          setRaise(to);
        }));
      }
      bar.querySelectorAll('[data-act]').forEach((b) => b.addEventListener('click', () => sendAction(b.dataset.act)));
      return;
    }

    // ikke min tur
    const parts = [];
    if (!state.started) {
      parts.push(`<div class="ab-info">${state.you.isHost ? 'Du er vært – tryk <b>Start spillet</b>, når alle er klar.' : 'Venter på at spillet starter…'}</div>`);
    } else if (inLive) {
      parts.push(`<div class="ab-info">${actionSent ? 'Sender…' : toActName ? `Venter på <b>${esc(toActName)}</b>…` : 'Venter…'}</div>`);
      const opt = (k, label) => `<label class="${preAction === k ? 'on' : ''}"><input type="checkbox" data-preact="${k}" ${preAction === k ? 'checked' : ''}> ${label}</label>`;
      parts.push(`<div class="pre">${opt('checkfold', 'Check / Fold')}${opt('check', 'Check')}${opt('callany', 'Call alt')}</div>`);
    } else {
      let info = '';
      if (h && h.results) info = 'Næste hånd starter om lidt…';
      else if (me.inHand && me.allIn && h) info = '<b>Du er all-in</b> – krydser fingre 🤞';
      else if (me.inHand && me.folded) info = 'Du har foldet. Venter på næste hånd…';
      else if (me.chips === 0) info = 'Du er løbet tør for chips.';
      else if (me.sittingOut) info = 'Du holder pause og får ikke kort.';
      else if (h) info = 'Du kommer med i næste hånd.';
      else info = 'Venter…';
      parts.push(`<div class="ab-info">${info}</div>`);
      const btns = [];
      const wonQuiet = h && h.results && !h.results.showdown && h.results.winners.some((w) => w.seat === state.you.seat);
      if (h && me.inHand && !me.shown && (me.folded || wonQuiet)) btns.push(`<button class="btn btn-blue btn-small" id="showBtn">Vis mine kort</button>`);
      if (state.you.canTopUp && me.chips === 0) btns.push(`<button class="btn btn-gold" id="rebuyBtn">${state.practice ? 'Få nye øvechips' : 'Køb flere chips'}</button>`);
      if (me.chips > 0) btns.push(`<button class="btn btn-ghost btn-small" id="sitBtn">${me.sittingOut ? '▶ Spil med igen' : '⏸ Hold pause'}</button>`);
      if (btns.length) parts.push(`<div class="ab-row">${btns.join('')}</div>`);
    }
    if (state.started && inLive) {
      parts.push(`<div class="ab-row"><button class="btn btn-ghost btn-small" id="sitBtn">${me.sittingOut ? '▶ Spil med igen' : '⏸ Hold pause efter hånden'}</button></div>`);
    }
    bar.innerHTML = parts.join('');
    bar.querySelectorAll('[data-preact]').forEach((cb) => cb.addEventListener('change', () => {
      preAction = cb.checked ? cb.dataset.preact : null;
      abSig = '';
      renderActionBar();
    }));
    const rb = $('#rebuyBtn');
    if (rb) rb.onclick = () => (state.practice ? socket.emit('topup', state.practice.stack) : openBuy('topup', state.settings, me.chips));
    const shb = $('#showBtn');
    if (shb) shb.onclick = () => { socket.emit('showCards'); shb.disabled = true; };
    const sb = $('#sitBtn');
    if (sb) sb.onclick = () => socket.emit('sitout', !me.sittingOut);
  }

  function sendAction(type) {
    if (!state || !state.actions || actionSent) return;
    const a = state.actions;
    if (type === 'raise' && !a.canRaise) return;
    if (type === 'check' && !a.canCheck) type = 'call';
    socket.emit('action', { type, amount: type === 'raise' ? raiseTo : undefined });
    actionSent = true;
    abSig = '';
    renderActionBar();
  }

  document.addEventListener('keydown', (e) => {
    if (!state || !state.actions || actionSent) return;
    if (e.target.matches('input, textarea, select')) return;
    const k = e.key.toLowerCase();
    if (k === 'f') sendAction('fold');
    else if (k === 'c') sendAction(state.actions.canCheck ? 'check' : 'call');
    else if (k === 'r' && state.actions.canRaise) sendAction('raise');
  });

  // ==========================================================
  // Chat og statistik
  // ==========================================================
  function addChat(m) {
    const log = $('#chatLog');
    const atBottom = log.scrollHeight - log.scrollTop - log.clientHeight < 40;
    const d = document.createElement('div');
    d.className = 'm ' + m.kind;
    if (m.kind === 'chat') {
      d.innerHTML = `<span class="av chipav" style="background:${avBg(m.avatar)}">${avLetter(m.avatar)}</span><span><b>${esc(m.name)}</b>${esc(m.text)}</span>`;
    } else d.textContent = m.text;
    log.appendChild(d);
    while (log.children.length > 200) log.firstChild.remove();
    if (atBottom || m.kind === 'chat') log.scrollTop = log.scrollHeight;
  }

  socket.on('chatHistory', (list) => { $('#chatLog').innerHTML = ''; list.forEach(addChat); });
  socket.on('chat', (m) => {
    addChat(m);
    if (m.kind === 'chat') {
      // vis en taleboble ved spilleren
      if (state) {
        const i = state.seats.findIndex((s) => s && s.name === m.name);
        if (i >= 0) {
          const b = seatEls[i].q.bubble;
          b.textContent = m.text.length > 60 ? m.text.slice(0, 57) + '…' : m.text;
          b.classList.add('show');
          clearTimeout(b._t);
          b._t = setTimeout(() => b.classList.remove('show'), 4500);
        }
        if (!state.seats[state.you.seat] || state.seats[state.you.seat].name !== m.name) Sound.msg();
      }
      if (!$('#side').classList.contains('open') && getComputedStyle($('#sideBtn')).display !== 'none') {
        unread = true;
        $('#chatDot').hidden = false;
      }
    }
  });
  socket.on('toast', (t) => toast(t));

  $('#chatForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const inp = $('#chatInput');
    const t = inp.value.trim();
    if (!t) return;
    socket.emit('chat', t);
    inp.value = '';
  });
  $('#showLog').addEventListener('change', (e) => $('#chatLog').classList.toggle('nolog', !e.target.checked));

  $$('.side-tab').forEach((b) => b.addEventListener('click', () => {
    $$('.side-tab').forEach((x) => x.classList.toggle('active', x === b));
    $('#side-chat').hidden = b.dataset.side !== 'chat';
    $('#side-stats').hidden = b.dataset.side !== 'stats';
    if (b.dataset.side === 'stats') renderStats();
  }));

  function renderStats() {
    if (!state) return;
    const rows = state.seats.filter(Boolean).sort((a, b) => b.stats.net - a.stats.net);
    const mins = state.started && state.hand ? '' : '';
    $('#statsBox').innerHTML = `
      <div class="stats-meta">
        <div><small>Hænder spillet</small><b>${state.hand ? state.hand.id : 0}</b></div>
        <div><small>Blinds nu</small><b>${fmt(state.blinds.sb)} / ${fmt(state.blinds.bb)}</b></div>
      </div>
      <table class="stats-table">
        <thead><tr><th>Spiller</th><th class="num">Hænder</th><th class="num">Vundet</th><th class="num">Største pot</th><th class="num">+/-</th></tr></thead>
        <tbody>${rows.map((p) => {
          const pct = p.stats.hands ? Math.round((p.stats.won / p.stats.hands) * 100) : 0;
          const net = p.stats.net;
          return `<tr>
            <td><span class="st-av chipav" style="background:${avBg(p.avatar)}">${avLetter(p.avatar)}</span> ${esc(p.name)}${p.isYou ? ' <span style="color:var(--muted)">(dig)</span>' : ''}</td>
            <td class="num">${p.stats.hands}</td>
            <td class="num">${p.stats.won} <span style="color:var(--muted)">(${pct}%)</span></td>
            <td class="num">${fmt(p.stats.biggestPot)}</td>
            <td class="num ${net > 0 ? 'pos' : net < 0 ? 'neg' : ''}">${net > 0 ? '+' : ''}${fmt(net)}</td>
          </tr>`;
        }).join('')}</tbody>
      </table>
      <p class="stats-note">+/- er dine chips nu minus alt, du har købt ind for${mins}. Det er kun spillepenge 🙂</p>`;
  }

  // ==========================================================
  // Topbjælke og diverse
  // ==========================================================
  function toast(t) {
    const el = $('#toast');
    el.textContent = t;
    el.classList.add('show');
    clearTimeout(el._t);
    el._t = setTimeout(() => el.classList.remove('show'), 2600);
  }

  $('#codeBtn').addEventListener('click', async () => {
    if (!state) return;
    const link = `${location.origin}${location.pathname}?bord=${state.code}`;
    try { await navigator.clipboard.writeText(link); toast('Link kopieret – send det til dine venner'); }
    catch (e) { toast(`Koden er ${state.code}`); }
  });

  const setSoundIcon = () => { $('#soundLbl').textContent = soundOn ? 'Lyd: til' : 'Lyd: fra'; };
  setSoundIcon();
  $('#soundBtn').addEventListener('click', () => { soundOn = !soundOn; store.set('poker.sound', soundOn); setSoundIcon(); if (soundOn) { Sound.unlock(); Sound.chips(3); } });

  // chat og statistik: vises automatisk, kan lukkes og åbnes igen fra menuen
  const isNarrow = () => window.matchMedia('(max-width: 980px)').matches;
  function showSide(tab) {
    $('#game').classList.remove('side-off');
    if (isNarrow()) $('#side').classList.add('open');
    if (tab != null) $$('.side-tab')[tab].click();
    unread = false;
    $('#chatDot').hidden = true;
  }
  function hideSide() {
    $('#side').classList.remove('open');
    if (!isNarrow()) $('#game').classList.add('side-off');
  }
  $('#sideBtn').addEventListener('click', () => showSide());
  $('#sideClose').addEventListener('click', hideSide);

  $('#leaveBtn').addEventListener('click', () => {
    if (!confirm(state && state.practice ? 'Vil du forlade øvebordet? Dine missioner er gemt.' : 'Vil du rejse dig? Dine chips går tilbage til din balance.')) return;
    socket.emit('leave', (u) => { if (u) setMe(u); showMenu(); });
  });

  let titleTimer = null;
  function flashTitle() {
    if (titleTimer) return;
    let on = false;
    titleTimer = setInterval(() => { document.title = (on = !on) ? '🔔 Din tur!' : 'Ultimate Poker'; }, 900);
    const stop = () => { clearInterval(titleTimer); titleTimer = null; document.title = 'Ultimate Poker'; document.removeEventListener('visibilitychange', stop); };
    document.addEventListener('visibilitychange', stop);
  }

  // timer-ring og nedtælling
  function frame() {
    if (state && state.hand && state.hand.toAct != null && !state.hand.results) {
      const h = state.hand;
      const el = seatEls[h.toAct];
      const total = state.settings.turnSeconds * 1000;
      const left = h.deadline - serverNow();
      const p = Math.max(0, Math.min(1, left / total));
      el.q.ring.style.setProperty('--p', p.toFixed(4));
      el.q.ring.style.setProperty('--rc', p > 0.5 ? '#3ccf7a' : p > 0.22 ? '#f2c14e' : '#e0475b');
      if (state.actions && !actionSent && left < 5500 && left > 0) {
        const sec = Math.ceil(left / 1000);
        if (sec !== lastTick) { lastTick = sec; Sound.tick(); }
      }
    }
    requestAnimationFrame(frame);
  }
  setInterval(() => { if (state && !$('#game').hidden) renderBlinds(); }, 1000);

  // ==========================================================
  // Menu ved bordet (☰): håndrangering, udseende m.m.
  // ==========================================================
  function openDrawer() {
    renderDrawer();
    $('#drawer').classList.add('open');
    $('#drawerShade').hidden = false;
  }
  function closeDrawer() {
    $('#drawer').classList.remove('open');
    $('#drawerShade').hidden = true;
  }
  function renderDrawer() {
    if (!state) return;
    const st = state.settings;
    const meSeat = state.seats[state.you.seat];
    $('#drTable').innerHTML = `<b>${esc(st.name || 'Bord')}</b><small>Blinds ${fmt(st.sb)}/${fmt(st.bb)} · buy-in ${fmt(st.minBuy)}–${fmtKr(st.maxBuy)} · kode ${state.code}</small>`;
    const canBuy = meSeat && state.you.canTopUp && meSeat.chips === 0;
    $('#drBuy').hidden = !canBuy;
    $('#drPause').hidden = !meSeat || meSeat.chips === 0;
    if (meSeat) $('#drPause').textContent = meSeat.sittingOut ? 'Spil med igen' : 'Hold pause';
    $('#soundLbl').textContent = soundOn ? 'Lyd: til' : 'Lyd: fra';
    $('#leaveBtn').textContent = state.practice ? 'Forlad øvebordet' : 'Rejs dig fra bordet';
    $('#drLink').hidden = !!state.practice;
  }
  $('#menuBtn').addEventListener('click', openDrawer);
  $('#drawerShade').addEventListener('click', closeDrawer);
  $('#drClose').addEventListener('click', closeDrawer);
  $('#drRanks').addEventListener('click', () => { closeDrawer(); openRanks(); });
  $('#drStyle').addEventListener('click', () => { closeDrawer(); openStyle(); });
  $('#drChat').addEventListener('click', () => { closeDrawer(); showSide(0); });
  $('#drStats').addEventListener('click', () => { closeDrawer(); showSide(1); });
  $('#drLink').addEventListener('click', () => { closeDrawer(); $('#codeBtn').click(); });
  $('#drAdmin').addEventListener('click', () => { closeDrawer(); openAdmin(); });
  $('#drBuy').addEventListener('click', () => {
    closeDrawer();
    const meSeat = state && state.seats[state.you.seat];
    if (meSeat && state.practice) socket.emit('topup', state.practice.stack);
    else if (meSeat) openBuy('topup', state.settings, meSeat.chips);
  });
  $('#drPause').addEventListener('click', () => {
    const meSeat = state && state.seats[state.you.seat];
    if (meSeat) socket.emit('sitout', !meSeat.sittingOut);
    closeDrawer();
  });

  // ---------- håndrangering ----------
  const RANK_EXAMPLES = [
    ['Royal flush', 'Es, konge, dame, knægt og 10 i samme kulør', ['As', 'Ks', 'Qs', 'Js', 'Ts']],
    ['Straight flush', 'Fem kort i træk i samme kulør', ['9h', '8h', '7h', '6h', '5h']],
    ['Fire ens', 'Fire kort med samme værdi', ['Kc', 'Kh', 'Kd', 'Ks', '3c']],
    ['Fuldt hus', 'Tre ens og et par', ['Qs', 'Qh', 'Qd', '7c', '7h']],
    ['Flush', 'Fem kort i samme kulør', ['Ad', 'Jd', '8d', '6d', '2d']],
    ['Straight', 'Fem kort i træk', ['Tc', '9d', '8h', '7s', '6c']],
    ['Tre ens', 'Tre kort med samme værdi', ['8s', '8h', '8d', 'Kc', '4s']],
    ['To par', 'To forskellige par', ['Js', 'Jd', '5c', '5h', 'As']],
    ['Et par', 'To kort med samme værdi', ['Ah', 'Ad', '9c', '6s', '3h']],
    ['Højeste kort', 'Ingen af ovenstående – højeste kort tæller', ['Ks', 'Jh', '8d', '5c', '2s']],
  ];
  function openRanks() {
    const mine = myHandNow();
    const rowIdx = mine ? (mine.score[0] === 8 ? (mine.score[1] === 14 ? 0 : 1) : 9 - mine.score[0]) : -1;
    $('#ranksMine').innerHTML = mine ? `Din hånd lige nu: <b>${esc(mine.name)}</b>` : 'Når du har kort, bliver din hånd fremhævet her.';
    $('#ranksList').innerHTML = RANK_EXAMPLES.map(([name, desc, cards], i) => `
      <div class="rank-row ${i === rowIdx ? 'mine' : ''}">
        <div class="rank-no">${i + 1}</div>
        <div class="rank-txt"><b>${name}</b><small>${desc}</small></div>
        <div class="rank-cards">${cards.map((c) => cardHTML(c)).join('')}</div>
      </div>`).join('');
    $('#ranksModal').hidden = false;
  }

  // lille håndevaluering i browseren (samme regler som serveren)
  const RV = (c) => '23456789TJQKA'.indexOf(c[0]) + 2;
  const R1 = { 2: 'to', 3: 'tre', 4: 'fire', 5: 'fem', 6: 'seks', 7: 'syv', 8: 'otte', 9: 'ni', 10: 'ti', 11: 'knægt', 12: 'dame', 13: 'konge', 14: 'es' };
  const RM = { 2: 'toere', 3: 'treere', 4: 'firere', 5: 'femmere', 6: 'seksere', 7: 'syvere', 8: 'ottere', 9: 'niere', 10: 'tiere', 11: 'knægte', 12: 'damer', 13: 'konger', 14: 'esser' };
  function groupsOf(vals) {
    const cnt = {};
    for (const v of vals) cnt[v] = (cnt[v] || 0) + 1;
    return Object.entries(cnt).map(([v, c]) => [c, +v]).sort((a, b) => b[0] - a[0] || b[1] - a[1]);
  }
  function eval5c(cards) {
    const vals = cards.map(RV).sort((a, b) => b - a);
    const flush = cards.every((c) => c[1] === cards[0][1]);
    let sh = 0;
    if (new Set(vals).size === 5) { if (vals[0] - vals[4] === 4) sh = vals[0]; else if (vals[0] === 14 && vals[1] === 5) sh = 5; }
    const g = groupsOf(vals);
    if (sh && flush) return [8, sh];
    if (g[0][0] === 4) return [7, g[0][1], g[1][1]];
    if (g[0][0] === 3 && g[1][0] === 2) return [6, g[0][1], g[1][1]];
    if (flush) return [5, ...vals];
    if (sh) return [4, sh];
    if (g[0][0] === 3) return [3, g[0][1], g[1][1], g[2][1]];
    if (g[0][0] === 2 && g[1][0] === 2) return [2, g[0][1], g[1][1], g[2][1]];
    if (g[0][0] === 2) return [1, g[0][1], g[1][1], g[2][1], g[3][1]];
    return [0, ...vals];
  }
  const cmpS = (a, b) => { for (let i = 0; i < Math.max(a.length, b.length); i++) { const d = (a[i] || 0) - (b[i] || 0); if (d) return d; } return 0; };
  function nameOf(s) {
    switch (s[0]) {
      case 8: return s[1] === 14 ? 'Royal flush' : `Straight flush til ${R1[s[1]]}`;
      case 7: return `Fire ens, ${RM[s[1]]}`;
      case 6: return `Fuldt hus, ${RM[s[1]]} over ${RM[s[2]]}`;
      case 5: return `Flush, ${R1[s[1]]}-høj`;
      case 4: return `Straight til ${R1[s[1]]}`;
      case 3: return `Tre ens, ${RM[s[1]]}`;
      case 2: return `To par, ${RM[s[1]]} og ${RM[s[2]]}`;
      case 1: return `Et par ${RM[s[1]]}`;
      default: return `Højeste kort: ${R1[s[1]]}`;
    }
  }
  function evalAny(cards) {
    if (cards.length < 5) {
      const g = groupsOf(cards.map(RV));
      if (g[0][0] >= 3) return { score: [3, g[0][1]], name: nameOf([3, g[0][1]]) };
      if (g[0][0] === 2 && g[1] && g[1][0] === 2) return { score: [2, g[0][1], g[1][1]], name: nameOf([2, g[0][1], g[1][1]]) };
      if (g[0][0] === 2) return { score: [1, g[0][1]], name: nameOf([1, g[0][1]]) };
      return { score: [0, g[0][1]], name: nameOf([0, g[0][1]]) };
    }
    let best = null;
    const n = cards.length;
    for (let a = 0; a < n - 4; a++) for (let b = a + 1; b < n - 3; b++) for (let c = b + 1; c < n - 2; c++) for (let d = c + 1; d < n - 1; d++) for (let e = d + 1; e < n; e++) {
      const sc = eval5c([cards[a], cards[b], cards[c], cards[d], cards[e]]);
      if (!best || cmpS(sc, best) > 0) best = sc;
    }
    return { score: best, name: nameOf(best) };
  }
  function myHandNow() {
    if (!state || !state.hand) return null;
    const meSeat = state.seats[state.you.seat];
    if (!meSeat || !meSeat.inHand || meSeat.folded) return null;
    const hole = meSeat.cards.filter((c) => c && c !== '??');
    if (hole.length < 2) return null;
    return evalAny([...hole, ...state.hand.board]);
  }

  // ---------- udseende ----------
  const FELTS = [
    ['Grøn', ['#1f8a4c', '#0f5a30', '#07361c']], ['Blå', ['#2a6db5', '#164a85', '#0a2a52']],
    ['Rød', ['#a3303b', '#6e1a24', '#3d0c13']], ['Lilla', ['#6b3fa3', '#44236e', '#24103d']],
    ['Turkis', ['#1f8f8a', '#0f5e5a', '#063734']], ['Sort', ['#3a3f45', '#202428', '#0d0f11']],
    ['Smaragd', ['#17a568', '#0d6e43', '#053d24']], ['Bordeaux', ['#8c2338', '#5e1325', '#360812']],
    ['Petrol', ['#1d7c80', '#0f5357', '#073134']], ['Natblå', ['#1f3f78', '#122a55', '#081733']],
    ['Oliven', ['#6b7a2e', '#465219', '#262d0b']], ['Kobber', ['#a8582c', '#723818', '#3e1d0a']],
  ];
  const BACKS = [
    ['Rød', ['#b3263a', '#7c1022']], ['Blå', ['#2457b3', '#122f6e']], ['Sort', ['#3a3d44', '#121317']],
    ['Grøn', ['#1e8a4e', '#0c4f2a']], ['Lilla', ['#7a3fc0', '#40206e']], ['Guld', ['#c9a24a', '#7d5d1c']],
    ['Orange', ['#e07a2c', '#9a4710']], ['Pink', ['#d9468f', '#8e1c55']], ['Turkis', ['#1fa3a0', '#0b5e5c']],
    ['Sølv', ['#9aa3ad', '#59616b']], ['Bordeaux', ['#7c1c30', '#420a17']], ['Natblå', ['#1d2f5a', '#0b152e']],
  ];
  const PATTERNS = ['Ruder', 'Striber', 'Prikker', 'Enkel'];
  const RAILS = [
    ['Mørkt træ', ['#3b2617', '#24160c', '#160d06'], ['#a5753f', '#6d4521', '#4a2d14']],
    ['Lyst træ', ['#6b4a2a', '#4a3119', '#2c1c0d'], ['#e0b47a', '#b8834a', '#8a5a2c']],
    ['Sort læder', ['#26272a', '#141517', '#08090a'], ['#4a4c50', '#2c2e31', '#1b1c1e']],
    ['Rødt læder', ['#5e1a22', '#3d0f15', '#22070b'], ['#a33a45', '#73202a', '#4d1219']],
    ['Guld', ['#3a2e12', '#241c0a', '#140f04'], ['#f0d48c', '#c39a45', '#8a6a24']],
    ['Hvid', ['#d9d6cf', '#b7b3aa', '#8f8b82'], ['#ffffff', '#ece9e2', '#cfcbc2']],
  ];
  const BGS = [
    ['Skov', ['#13261d', '#0a1611', '#050a08']], ['Kul', ['#1d1f22', '#111214', '#060708']],
    ['Midnat', ['#13203a', '#0a1222', '#05080f']], ['Bordeaux', ['#2a1218', '#170a0e', '#0a0406']],
    ['Petrol', ['#0f2527', '#091618', '#040a0b']], ['Aubergine', ['#24152e', '#140b1a', '#08040b']],
  ];
  const CHIPSETS = ['Klassisk', 'Neon', 'Luksus', 'Pastel', 'Noir', 'Is'];
  const PREF_DEF = { felt: 0, back: 0, chips: 0, deck4: false, pat: 0, rail: 0, bg: 0 };
  let prefs = Object.assign({}, PREF_DEF, store.get('poker.prefs', {}));
  const pickPref = (list, i) => list[(Number(i) || 0) % list.length];
  function applyPrefs() {
    const f = pickPref(FELTS, prefs.felt)[1];
    const b = pickPref(BACKS, prefs.back)[1];
    const rl = pickPref(RAILS, prefs.rail);
    const bg = pickPref(BGS, prefs.bg)[1];
    const r = document.documentElement.style;
    r.setProperty('--felt-1', f[0]); r.setProperty('--felt-2', f[1]); r.setProperty('--felt-3', f[2]);
    r.setProperty('--back-1', b[0]); r.setProperty('--back-2', b[1]);
    rl[1].forEach((c, i) => r.setProperty('--rail-' + (i + 1), c));
    rl[2].forEach((c, i) => r.setProperty('--edge-' + (i + 1), c));
    bg.forEach((c, i) => r.setProperty('--bg-' + (i + 1), c));
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', bg[2]);
    const cl = document.body.classList;
    cl.toggle('deck4', !!prefs.deck4);
    CHIPSETS.forEach((_, i) => cl.remove('chips-' + i));
    PATTERNS.forEach((_, i) => cl.remove('pat-' + i));
    cl.add('chips-' + ((Number(prefs.chips) || 0) % CHIPSETS.length));
    cl.add('pat-' + ((Number(prefs.pat) || 0) % PATTERNS.length));
  }
  function setPrefs(p, save = true) {
    prefs = Object.assign(prefs, p);
    store.set('poker.prefs', prefs);
    applyPrefs();
    if (save && socket.connected) socket.emit('setPrefs', prefs);
    if (!$('#styleModal').hidden) renderStyle();
  }
  function openStyle() { renderStyle(); $('#styleModal').hidden = false; }
  function renderStyle() {
    const on = (k, i) => (((Number(prefs[k]) || 0) === i) ? 'on' : '');
    const curFelt = pickPref(FELTS, prefs.felt)[1];
    const curBack = pickPref(BACKS, prefs.back)[1];
    $('#stBg').innerHTML = BGS.map(([n, c], i) => `<button type="button" class="sw bg-sw ${on('bg', i)}" data-bg="${i}" style="background:radial-gradient(ellipse at 50% 30%, ${c[0]}, ${c[1]} 55%, ${c[2]})"><span>${n}</span></button>`).join('');
    $('#stFelt').innerHTML = FELTS.map(([n, c], i) => `<button type="button" class="sw felt-sw ${on('felt', i)}" data-felt="${i}" style="background:radial-gradient(ellipse at 50% 40%, ${c[0]}, ${c[2]})"><span>${n}</span></button>`).join('');
    $('#stRail').innerHTML = RAILS.map(([n, o, e], i) => `<button type="button" class="sw rail-sw ${on('rail', i)}" data-rail="${i}"><div class="rail-demo" style="background:linear-gradient(180deg, ${o[0]}, ${o[1]} 50%, ${o[2]})"><div style="background:linear-gradient(180deg, ${e[0]}, ${e[1]} 60%, ${e[2]})"><i style="background:radial-gradient(ellipse at 50% 40%, ${curFelt[0]}, ${curFelt[2]})"></i></div></div><span>${n}</span></button>`).join('');
    $('#stBack').innerHTML = BACKS.map(([n, c], i) => `<button type="button" class="sw back-sw ${on('back', i)}" data-back="${i}"><div class="card back" style="--back-1:${c[0]};--back-2:${c[1]}"></div><span>${n}</span></button>`).join('');
    $('#stPat').innerHTML = PATTERNS.map((n, i) => `<button type="button" class="sw back-sw ${on('pat', i)}" data-pat="${i}"><div class="card back pat-${i}" style="--back-1:${curBack[0]};--back-2:${curBack[1]}"></div><span>${n}</span></button>`).join('');
    $('#stDeck').innerHTML = [[false, '2 farver'], [true, '4 farver']].map(([v, n]) => `<button type="button" class="sw deck-sw ${!!prefs.deck4 === v ? 'on' : ''}" data-deck="${v ? 1 : 0}"><div class="mini-cards ${v ? 'd4' : ''}">${['As', 'Kh', 'Qd', 'Jc'].map((c) => cardHTML(c)).join('')}</div><span>${n}</span></button>`).join('');
    $('#stChips').innerHTML = CHIPSETS.map((n, i) => `<button type="button" class="sw chip-sw ${on('chips', i)}" data-chips="${i}"><div class="chip-demo chips-${i}">${chipStack(1630, 4)}</div><span>${n}</span></button>`).join('');
  }
  $('#styleModal').addEventListener('click', (e) => {
    if (e.target.closest('#stReset')) { setPrefs(Object.assign({}, PREF_DEF)); return; }
    const b = e.target.closest('.sw');
    if (!b) return;
    const d = b.dataset;
    if (d.felt) setPrefs({ felt: +d.felt });
    else if (d.back) setPrefs({ back: +d.back });
    else if (d.pat) setPrefs({ pat: +d.pat });
    else if (d.rail) setPrefs({ rail: +d.rail });
    else if (d.bg) setPrefs({ bg: +d.bg });
    else if (d.deck) setPrefs({ deck4: d.deck === '1' });
    else if (d.chips) setPrefs({ chips: +d.chips });
  });
  applyPrefs();

  // ==========================================================
  // Lær poker: missioner og træner
  // ==========================================================
  const chenOf = (cards) => {
    const RVv = (c) => '23456789TJQKA'.indexOf(c[0]) + 2;
    const v = cards.map(RVv).sort((a, b) => b - a);
    const pts = (r) => (r === 14 ? 10 : r === 13 ? 8 : r === 12 ? 7 : r === 11 ? 6 : r / 2);
    let sc = pts(v[0]);
    if (v[0] === v[1]) sc = Math.max(5, sc * 2);
    if (cards[0][1] === cards[1][1]) sc += 2;
    const gap = v[0] - v[1] - 1;
    if (v[0] !== v[1]) {
      sc -= gap <= 0 ? 0 : gap === 1 ? 1 : gap === 2 ? 2 : gap === 3 ? 4 : 5;
      if (gap <= 1 && v[0] < 12) sc += 1;
    }
    return Math.ceil(sc);
  };
  const prettyC = (c) => (c[0] === 'T' ? '10' : c[0]) + SUIT[c[1]];

  function coachText() {
    if (!state || !state.practice) return '';
    const h = state.hand;
    const meSeat = state.seats[state.you.seat];
    if (!meSeat) return '';
    if (!h) return 'Hånden starter om lidt…';
    const a = state.actions && !actionSent ? state.actions : null;
    const hole = (meSeat.cards || []).filter((c) => c && c !== '??');
    if (h.results) {
      const w = h.results.winners;
      const mine = w.find((x) => x.seat === state.you.seat);
      if (mine) return h.results.showdown ? `Flot! Du vandt ${fmtKr(mine.amount)} med ${String(mine.handName || 'den bedste hånd').toLowerCase()}.` : `Flot! Alle andre foldede, så du vandt ${fmtKr(mine.amount)} uden at vise dine kort.`;
      if (meSeat.folded) return 'Du foldede denne hånd. Det er helt normalt – de fleste hænder skal foldes.';
      const top = w[0];
      const wn = state.seats[top.seat] ? state.seats[top.seat].name : 'En anden';
      const myName = h.results.handNames && h.results.handNames[state.you.seat];
      return `${wn} vandt med ${String(top.handName || 'den bedste hånd').toLowerCase()}${myName ? `, som slår din ${myName.toLowerCase()}` : ''}.`;
    }
    if (!a) {
      if (meSeat.folded) return 'Du har foldet. Se hvordan de andre spiller hånden færdig.';
      if (meSeat.allIn) return 'Du er all-in – nu kan du kun vente og se.';
      return 'Vent på din tur, og læg mærke til, hvad de andre gør.';
    }
    if (hole.length < 2) return '';
    const hn = hole.map(prettyC).join(' ');
    const odds = a.toCall > 0 ? ` Det koster ${fmtKr(a.toCall)} at være med om en pot på ${fmtKr(a.potTotal + a.toCall)}.` : '';
    if (!h.board.length) {
      const chen = chenOf(hole);
      if (chen >= 9) return `${hn} er en stærk starthånd. Hæv for at få flere penge i potten!`;
      if (chen >= 6) return a.canCheck ? `${hn} er en okay hånd. Check og se floppet gratis.` : `${hn} er en spilbar hånd. Call, hvis det ikke er for dyrt.${odds}`;
      return a.canCheck ? `${hn} er en svag hånd, men du kan checke gratis – så gør det.` : `${hn} er en svag starthånd. Fold den – det gør de bedste spillere også.`;
    }
    const mh = evalAny([...hole, ...h.board]);
    let cat = mh.score[0];
    let name = mh.name.toLowerCase();
    if (cat === 1) {
      const pr = mh.score[1];
      const onBoard = h.board.filter((c) => '23456789TJQKA'.indexOf(c[0]) + 2 === pr).length >= 2;
      if (onBoard) { cat = 0; name = 'kun det par, der ligger på bordet'; }
    }
    if (cat >= 2) return `Du har ${name} – en stærk hånd. Byd eller hæv!${odds}`;
    if (cat === 1) return a.canCheck ? `Du har ${name}. Byd ca. halvdelen af potten, så dårligere hænder betaler dig.` : `Du har ${name}. Det er ofte nok til at calle.${odds}`;
    return a.canCheck ? 'Du har ikke ramt noget endnu. Check og se næste kort gratis.' : `Du har ${name}. Fold, medmindre du vil bluffe.${odds}`;
  }

  function renderLearn() {
    const box = $('#learnBox');
    const coach = $('#coach');
    const pr = state && state.practice;
    document.body.classList.toggle('practice', !!pr);
    $('#codeBtn').hidden = !!pr;
    if (!pr) { box.hidden = true; coach.hidden = true; return; }
    box.hidden = false;
    const done = pr.idx >= pr.total;
    const m = pr.missions[Math.min(pr.idx, pr.total - 1)];
    const dots = pr.missions.map((_, i) => `<i class="${i < pr.idx ? 'ok' : i === pr.idx ? 'now' : ''}"></i>`).join('');
    let prog = '';
    if (pr.progress) prog = `<div class="lb-prog">Hænder: <b>${pr.progress.hands}/${pr.progress.of}</b> · chips: <b>${fmt(pr.progress.chips)}</b> (start ${fmt(pr.progress.start)})</div>`;
    box.innerHTML = done
      ? `<div class="lx-head"><span class="lx-tag">Lær poker</span><span class="dots">${dots}</span></div><b>Alle missioner er klaret! 🎓</b><small>Du kan blive ved med at øve dig, eller gå til de rigtige borde.</small>`
      : `<div class="lx-head"><span class="lx-tag">Mission ${pr.idx + 1}/${pr.total}</span><span class="dots">${dots}</span></div><b>${esc(m.title)}</b><small>${esc(m.tip)}</small>${prog}`;
    const t = coachText();
    coach.hidden = !t;
    coach.innerHTML = t ? `<span class="coach-av">🧑‍🏫</span><span>${esc(t)}</span>` : '';
  }

  socket.on('learn', (d) => {
    Sound.win();
    const ov = $('#learnDone');
    $('#ldTitle').textContent = d.finished ? 'Du har klaret alle missioner! 🎓' : `Mission ${d.done}/${d.total} klaret!`;
    $('#ldSub').innerHTML = esc(d.title) + (d.reward ? `<br><b>+${fmtKr(d.reward)}</b> er sat ind på din balance` : '');
    ov.hidden = false;
    clearTimeout(ov._t);
    ov._t = setTimeout(() => { ov.hidden = true; }, d.finished ? 6000 : 3000);
  });
  $('#learnDone').addEventListener('click', () => { $('#learnDone').hidden = true; });

  function startPractice() {
    socket.emit('practice:start', { bots: 3 }, (r) => {
      if (!r || r.error) return toast(r ? r.error : 'Noget gik galt');
      showGame();
    });
  }

  // ==========================================================
  // Admin-panel
  // ==========================================================
  let adminUsers = [];
  let adminSel = null;
  function openAdmin(tab = 'users') {
    $('#adminModal').hidden = false;
    adminTab(tab);
  }
  function adminTab(tab) {
    $$('#adminModal .adm-tab').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
    $$('#adminModal .adm-pane').forEach((p) => { p.hidden = p.dataset.pane !== tab; });
    if (tab === 'users') loadAdminUsers();
    if (tab === 'tables') loadAdminTables();
    if (tab === 'log') loadAdminLog();
  }
  $$('#adminModal .adm-tab').forEach((b) => b.addEventListener('click', () => adminTab(b.dataset.tab)));
  const ago = (t) => {
    if (!t) return 'aldrig';
    const m = Math.round((Date.now() - t) / 60000);
    if (m < 60) return `${m} min siden`;
    const hh = Math.round(m / 60);
    return hh < 48 ? `${hh} t siden` : `${Math.round(hh / 24)} dage siden`;
  };
  function loadAdminUsers() {
    socket.emit('admin:users', (r) => {
      if (!r || r.error) return toast(r ? r.error : 'Fejl');
      adminUsers = r.rows;
      $('#admOnline').textContent = `${r.online} online · ${r.rows.length} spillere i alt`;
      renderAdminUsers();
    });
  }
  function renderAdminUsers() {
    const q = $('#admSearch').value.trim().toLowerCase();
    const rows = adminUsers.filter((u) => !q || u.nick.toLowerCase().includes(q));
    $('#admUsers').innerHTML = rows.map((u) => `
      <button class="adm-user ${adminSel === u.id ? 'sel' : ''}" data-id="${u.id}">
        <span class="lb-av chipav" style="background:${avBg(u.avatar)}">${avLetter(u.avatar)}</span>
        <span class="au-nm">${esc(u.nick)}${u.grad ? ' 🎓' : ''}${u.online ? ' <i class="on-dot"></i>' : ''}</span>
        <b>${fmtKr(u.balance)}</b>
      </button>`).join('') || '<p class="hint">Ingen spillere fundet</p>';
    renderAdminDetail();
  }
  function renderAdminDetail() {
    const u = adminUsers.find((x) => x.id === adminSel);
    const el = $('#admDetail');
    if (!u) { el.innerHTML = '<p class="hint">Vælg en spiller i listen.</p>'; return; }
    el.innerHTML = `
      <div class="ad-head"><span class="me-av chipav" style="background:${avBg(u.avatar)}">${avLetter(u.avatar)}</span><div><b>${esc(u.nick)}</b><small>${u.online ? 'Online nu' : 'Offline'}${u.seatedAt ? ` · sidder ved bord ${u.seatedAt}` : ''}</small></div></div>
      <div class="ad-grid">
        <div><small>Balance</small><b>${fmtKr(u.balance)}</b></div>
        <div><small>Chips ved bord</small><b>${fmtKr(u.tableChips)}</b></div>
        <div><small>Sidste bonus</small><b>${ago(u.lastBonus)}</b></div>
        <div><small>Oprettet</small><b>${ago(u.created)}</b></div>
        <div><small>Lær poker</small><b>${u.learn ? Math.min(u.learn.idx, 7) : 0}/7${u.grad ? ' 🎓' : ''}</b></div>
      </div>
      <div class="ad-row"><input type="number" id="adAmt" placeholder="Beløb, fx 10000" inputmode="numeric"><button class="btn btn-gold btn-small" id="adGive">Giv</button><button class="btn btn-small" id="adTake">Tag</button></div>
      <div class="ad-row"><input id="adNick" maxlength="14" placeholder="Nyt kaldenavn"><button class="btn btn-small" id="adRename">Omdøb</button></div>
      <div class="ad-row"><button class="btn btn-small" id="adBonus">Nulstil dagsbonus</button></div>`;
    const done = (r) => {
      if (!r || r.error) return toast(r ? r.error : 'Fejl');
      const i = adminUsers.findIndex((x) => x.id === r.user.id);
      if (i >= 0) adminUsers[i] = r.user;
      toast('Gemt ✓');
      renderAdminUsers();
    };
    $('#adGive').onclick = () => socket.emit('admin:coins', { id: u.id, delta: Math.abs(+$('#adAmt').value || 0) }, done);
    $('#adTake').onclick = () => socket.emit('admin:coins', { id: u.id, delta: -Math.abs(+$('#adAmt').value || 0) }, done);
    $('#adRename').onclick = () => socket.emit('admin:rename', { id: u.id, nick: $('#adNick').value }, done);
    $('#adBonus').onclick = () => socket.emit('admin:bonus', { id: u.id }, done);
  }
  $('#admUsers').addEventListener('click', (e) => {
    const b = e.target.closest('[data-id]');
    if (!b) return;
    adminSel = b.dataset.id;
    renderAdminUsers();
  });
  $('#admSearch').addEventListener('input', renderAdminUsers);
  function loadAdminTables() {
    socket.emit('admin:tables', (r) => {
      if (!r || r.error) return toast(r ? r.error : 'Fejl');
      $('#admTables').innerHTML = r.rows.length ? r.rows.map((t) => `
        <div class="adm-table">
          <div><b>${esc(t.name)}</b> <small>${t.code}${t.practice ? ' · øvebord' : t.isPublic ? ' · offentligt' : ' · privat'} · blinds ${fmt(t.sb)}/${fmt(t.bb)}</small>
          <div class="at-players">${t.players.map((p) => `<span>${esc(p.name)}${p.bot ? ' (bot)' : ''} · ${fmt(p.chips)}</span>`).join('') || '<span>Ingen spillere</span>'}</div></div>
          <button class="btn btn-small danger-btn" data-close="${t.code}">Luk bord</button>
        </div>`).join('') : '<p class="hint">Der er ingen borde lige nu.</p>';
      $$('#admTables [data-close]').forEach((b) => b.addEventListener('click', () => {
        if (!confirm('Luk bordet? Alle får deres chips tilbage på balancen.')) return;
        socket.emit('admin:close', { code: b.dataset.close }, (x) => { if (x && x.error) toast(x.error); else { toast('Bordet er lukket'); loadAdminTables(); } });
      }));
    });
  }
  $('#admSend').addEventListener('click', () => {
    socket.emit('admin:announce', { text: $('#admMsg').value }, (r) => {
      if (!r || r.error) return toast(r ? r.error : 'Fejl');
      $('#admMsg').value = '';
      toast('Beskeden er sendt til alle');
    });
  });
  function loadAdminLog() {
    socket.emit('admin:log', (r) => {
      if (!r || r.error) return toast(r ? r.error : 'Fejl');
      $('#admLog').innerHTML = r.rows.length ? r.rows.map((x) => `<div class="log-row"><small>${new Date(x.t).toLocaleString('da-DK', { dateStyle: 'short', timeStyle: 'short' })} · ${esc(x.by)}</small>${esc(x.text)}</div>`).join('') : '<p class="hint">Ingen handlinger endnu.</p>';
    });
  }

  // beskeder fra serveren
  socket.on('announce', (d) => {
    const el = $('#announce');
    el.innerHTML = `<b>📣 ${esc(d.from)}:</b> ${esc(d.text)}`;
    el.hidden = false;
    Sound.msg();
    clearTimeout(el._t);
    el._t = setTimeout(() => { el.hidden = true; }, 9000);
    addChat({ kind: 'info', text: `📣 ${d.from}: ${d.text}` });
  });
  $('#announce').addEventListener('click', () => { $('#announce').hidden = true; });
  socket.on('kicked', (t) => { toast(t); socket.emit('me', (u) => { if (u) setMe(u); showMenu(); }); });
  socket.on('profile', (u) => { if (u) setMe(u); });

  // ==========================================================
  // Forbindelse
  // ==========================================================
  socket.on('connect', () => {
    socket.emit('me', (u) => {
      if (!u) return;
      setMe(u);
      if (!u.nick) return openProfile();
      if (u.seatedAt) {
        socket.emit('join', { code: u.seatedAt }, (r) => { if (r && r.ok) { if ($('#game').hidden) showGame(); } else showMenu(); });
        return;
      }
      if (!$('#profileView').hidden && !$('#lobby').hidden) return;
      showMenu();
    });
  });
  socket.on('connect_error', (e) => {
    if (e && e.message === 'auth') { store.del('poker.auth'); session = null; showLogin(); }
  });
  socket.on('disconnect', () => toast('Forbindelsen blev afbrudt – prøver igen…'));

  buildTable();
  applyLayout();
  initLobby();
  requestAnimationFrame(frame);
})();
