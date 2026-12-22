'use strict';
/*
 * Pokerbord v2 – Texas Hold'em til dig og dine venner (kun spillepenge).
 * Server: Express + Socket.IO. Al spillogik ligger her, så ingen kan snyde fra browseren.
 */
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const express = require('express');
const { Server } = require('socket.io');

// ---------------------------------------------------------------------------
// Konstanter
// ---------------------------------------------------------------------------
const MAX_SEATS = 6;
const BLIND_LEVELS = [
  [5, 10], [10, 20], [15, 30], [20, 40], [25, 50], [50, 100], [75, 150],
  [100, 200], [150, 300], [200, 400], [300, 600], [400, 800], [500, 1000],
  [750, 1500], [1000, 2000], [1500, 3000], [2000, 4000],
];
const RANKS = '23456789TJQKA';
const SUITS = 'shdc';
const CODE_CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const AVATAR_COUNT = 29 * 8; // 29 bogstaver (A–Å) × 8 chipfarver

const RANK_ONE = { 2: 'to', 3: 'tre', 4: 'fire', 5: 'fem', 6: 'seks', 7: 'syv', 8: 'otte', 9: 'ni', 10: 'ti', 11: 'knægt', 12: 'dame', 13: 'konge', 14: 'es' };
const RANK_MANY = { 2: 'toere', 3: 'treere', 4: 'firere', 5: 'femmere', 6: 'seksere', 7: 'syvere', 8: 'ottere', 9: 'niere', 10: 'tiere', 11: 'knægte', 12: 'damer', 13: 'konger', 14: 'esser' };

// ---------------------------------------------------------------------------
// Kort og håndevaluering
// ---------------------------------------------------------------------------
const rankVal = (c) => RANKS.indexOf(c[0]) + 2;

function newDeck() {
  const d = [];
  for (const s of SUITS) for (const r of RANKS) d.push(r + s);
  for (let i = d.length - 1; i > 0; i--) {
    const j = crypto.randomInt(i + 1);
    [d[i], d[j]] = [d[j], d[i]];
  }
  return d;
}

/** Score for præcis 5 kort: [kategori, tiebreakers...] – højere er bedre. */
function eval5(cards) {
  const vals = cards.map(rankVal).sort((a, b) => b - a);
  const flush = cards.every((c) => c[1] === cards[0][1]);
  const uniq = [...new Set(vals)];
  let straightHigh = 0;
  if (uniq.length === 5) {
    if (vals[0] - vals[4] === 4) straightHigh = vals[0];
    else if (vals[0] === 14 && vals[1] === 5) straightHigh = 5; // A-2-3-4-5
  }
  const counts = {};
  for (const v of vals) counts[v] = (counts[v] || 0) + 1;
  const g = Object.entries(counts).map(([v, c]) => [c, +v]).sort((a, b) => b[0] - a[0] || b[1] - a[1]);
  if (straightHigh && flush) return [8, straightHigh];
  if (g[0][0] === 4) return [7, g[0][1], g[1][1]];
  if (g[0][0] === 3 && g[1][0] === 2) return [6, g[0][1], g[1][1]];
  if (flush) return [5, ...vals];
  if (straightHigh) return [4, straightHigh];
  if (g[0][0] === 3) return [3, g[0][1], g[1][1], g[2][1]];
  if (g[0][0] === 2 && g[1][0] === 2) return [2, g[0][1], g[1][1], g[2][1]];
  if (g[0][0] === 2) return [1, g[0][1], g[1][1], g[2][1], g[3][1]];
  return [0, ...vals];
}

function cmpScore(a, b) {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const d = (a[i] || 0) - (b[i] || 0);
    if (d) return d;
  }
  return 0;
}

function handName(s) {
  switch (s[0]) {
    case 8: return s[1] === 14 ? 'Royal flush' : `Straight flush til ${RANK_ONE[s[1]]}`;
    case 7: return `Fire ens, ${RANK_MANY[s[1]]}`;
    case 6: return `Fuldt hus, ${RANK_MANY[s[1]]} over ${RANK_MANY[s[2]]}`;
    case 5: return `Flush, ${RANK_ONE[s[1]]}-høj`;
    case 4: return `Straight til ${RANK_ONE[s[1]]}`;
    case 3: return `Tre ens, ${RANK_MANY[s[1]]}`;
    case 2: return `To par, ${RANK_MANY[s[1]]} og ${RANK_MANY[s[2]]}`;
    case 1: return `Et par ${RANK_MANY[s[1]]}`;
    default: return `Højeste kort: ${RANK_ONE[s[1]]}`;
  }
}

/** Bedste 5-korts hånd ud af 5–7 kort. */
function bestHand(cards) {
  let best = null;
  let bestCards = null;
  const n = cards.length;
  for (let a = 0; a < n - 4; a++)
    for (let b = a + 1; b < n - 3; b++)
      for (let c = b + 1; c < n - 2; c++)
        for (let d = c + 1; d < n - 1; d++)
          for (let e = d + 1; e < n; e++) {
            const five = [cards[a], cards[b], cards[c], cards[d], cards[e]];
            const s = eval5(five);
            if (!best || cmpScore(s, best) > 0) { best = s; bestCards = five; }
          }
  return { score: best, cards: bestCards, name: handName(best) };
}

/** Del indsatser op i hovedpot og sidepotter. entries: [{seat, amount, folded}] */
function buildPots(entries) {
  const levels = [...new Set(entries.map((e) => e.amount).filter((x) => x > 0))].sort((a, b) => a - b);
  const pots = [];
  let prev = 0;
  for (const L of levels) {
    let amount = 0;
    for (const e of entries) amount += Math.min(e.amount, L) - Math.min(e.amount, prev);
    const eligible = entries.filter((e) => !e.folded && e.amount >= L).map((e) => e.seat);
    prev = L;
    if (amount <= 0) continue;
    if (eligible.length === 0) {
      if (pots.length) pots[pots.length - 1].amount += amount;
      else pots.push({ amount, eligible: entries.filter((e) => !e.folded).map((e) => e.seat) });
      continue;
    }
    const last = pots[pots.length - 1];
    if (last && last.eligible.length === eligible.length && last.eligible.every((s) => eligible.includes(s))) last.amount += amount;
    else pots.push({ amount, eligible });
  }
  return pots;
}

function makeCode(tables) {
  let code;
  do {
    code = '';
    for (let i = 0; i < 5; i++) code += CODE_CHARS[crypto.randomInt(CODE_CHARS.length)];
  } while (tables.has(code));
  return code;
}

// ---------------------------------------------------------------------------
// Brugere, coins og database
// Gemmes i Upstash (gratis), hvis UPSTASH_REDIS_REST_URL og UPSTASH_REDIS_REST_TOKEN
// er sat. Ellers gemmes alt kun i hukommelsen (nulstilles når serveren sover).
// ---------------------------------------------------------------------------
const START_BONUS = 5000;
const DAILY_BONUS = 5000;
const DAY_MS = 24 * 60 * 60 * 1000;
const KV_URL = (process.env.UPSTASH_REDIS_REST_URL || '').replace(/\/$/, '');
const KV_TOKEN = process.env.UPSTASH_REDIS_REST_TOKEN || '';
const GOOGLE_CLIENT_ID = (process.env.GOOGLE_CLIENT_ID || '').trim();
const USE_KV = !!(KV_URL && KV_TOKEN);

// lille Redis-lignende hukommelse, hvis der ikke er en database
const mem = new Map();
const memZ = new Map();
function memCmd(cmd) {
  const [c, ...a] = cmd;
  switch (String(c).toUpperCase()) {
    case 'GET': return mem.has(a[0]) ? mem.get(a[0]) : null;
    case 'SET': {
      const [k, v, ...o] = a;
      if (o.map((x) => String(x).toUpperCase()).includes('NX') && mem.has(k)) return null;
      mem.set(k, String(v)); return 'OK';
    }
    case 'MSET': for (let i = 0; i < a.length; i += 2) mem.set(a[i], String(a[i + 1])); return 'OK';
    case 'MGET': return a.map((k) => (mem.has(k) ? mem.get(k) : null));
    case 'DEL': return a.reduce((n, k) => n + (mem.delete(k) ? 1 : 0), 0);
    case 'ZADD': { const z = memZ.get(a[0]) || new Map(); z.set(String(a[2]), +a[1]); memZ.set(a[0], z); return 1; }
    case 'ZREVRANGE': {
      const all = [...(memZ.get(a[0]) || new Map()).entries()].sort((x, y) => y[1] - x[1]);
      const end = +a[2] < 0 ? all.length + +a[2] : +a[2];
      const z = all.slice(+a[1], end + 1);
      return a[3] ? z.flatMap(([m, sc]) => [m, String(sc)]) : z.map(([m]) => m);
    }
    default: return null;
  }
}
async function kv(cmd) {
  if (!USE_KV) return memCmd(cmd);
  const r = await fetch(KV_URL, {
    method: 'POST',
    headers: { Authorization: `Bearer ${KV_TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(cmd),
  });
  if (!r.ok) throw new Error('Database-fejl ' + r.status);
  return (await r.json()).result;
}
const kvSafe = (cmd) => kv(cmd).catch((e) => { console.error('Database:', e.message); return null; });

const users = new Map();     // id -> bruger (cache)
const sessions = new Map();  // session -> bruger-id
const seatedAt = new Map();  // bruger-id -> bordkode

async function getUser(id) {
  if (users.has(id)) return users.get(id);
  const raw = await kv(['GET', 'user:' + id]);
  if (!raw) return null;
  const u = JSON.parse(raw);
  u.balance = Math.max(0, Math.floor(+u.balance || 0));
  // serveren er genstartet, mens brugeren sad ved et bord: giv chipsene tilbage
  if (u.tableChips > 0 && !seatedAt.has(id)) {
    u.balance += u.tableChips;
    u.tableChips = 0;
    saveUsers([u]);
  }
  if (!users.has(id)) users.set(id, u);
  return users.get(id);
}
function saveUsers(list) {
  const us = list.filter(Boolean);
  if (!us.length) return;
  const cmd = ['MSET'];
  for (const u of us) cmd.push('user:' + u.id, JSON.stringify(u));
  kvSafe(cmd);
}
const worth = (u) => u.balance + (u.tableChips || 0);
function updateBoard(u) { if (u.nick) kvSafe(['ZADD', 'poker:lb', worth(u), u.id]); }

function publicUser(u) {
  return {
    id: u.id, nick: u.nick, avatar: u.avatar, balance: u.balance, suggested: u.suggested || '',
    bonusAt: (u.lastBonus || 0) + DAY_MS, seatedAt: seatedAt.get(u.id) || null, storage: USE_KV, serverNow: Date.now(),
    prefs: u.prefs || null,
    isAdmin: isAdmin(u.id), learn: u.learn || { idx: 0, rewarded: false }, grad: !!u.grad,
  };
}

function timeLeft(ms) {
  const m = Math.max(1, Math.ceil(ms / 60000));
  const h = Math.floor(m / 60);
  return h ? `${h} t ${m % 60} min` : `${m} min`;
}

/** Tjek et Google-login (ID-token) hos Google. */
async function verifyGoogle(credential) {
  const r = await fetch('https://oauth2.googleapis.com/tokeninfo?id_token=' + encodeURIComponent(String(credential || '')));
  if (!r.ok) return null;
  const d = await r.json();
  if (d.aud !== GOOGLE_CLIENT_ID) return null;
  if (!['accounts.google.com', 'https://accounts.google.com'].includes(d.iss)) return null;
  if (+d.exp * 1000 < Date.now()) return null;
  return { sub: d.sub, name: d.given_name || d.name || '' };
}

const cleanName = (s) => String(s || '').replace(/[<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, 14);

// ---------------------------------------------------------------------------
// Lær poker: bots og missioner
// ---------------------------------------------------------------------------
const BOT_STYLES = {
  tight: { valueBet: 0.6, reraise: 0.75, aggr: 0.6, bluff: 0.05, margin: 0.12, station: false },
  aggressive: { valueBet: 0.45, reraise: 0.6, aggr: 0.85, bluff: 0.3, margin: 0.0, station: false },
  station: { valueBet: 0.72, reraise: 0.85, aggr: 0.4, bluff: 0.03, margin: -0.1, station: true },
  balanced: { valueBet: 0.55, reraise: 0.7, aggr: 0.65, bluff: 0.12, margin: 0.05, station: false },
};
// [stil, navn, avatar (farve × 29 + bogstav)]
const BOT_LIST = [
  ['tight', 'Frida the dawg', 6 * 29 + 5],
  ['aggressive', 'Voldtægs valdemar', 0 * 29 + 21],
  ['station', 'Homothan', 2 * 29 + 10],
  ['balanced', 'Balancerede Bo', 1 * 29 + 1],
  ['tight', 'Rolige Rita', 4 * 29 + 17],
];
const LEARN_REWARD = 5000;
const AGGR = ['raise', 'bet', 'allin'];
const LEARN_MISSIONS = [
  {
    title: 'Vind en hånd med et par eller bedre',
    tip: 'Et par slår højeste kort. Når du rammer et par med et af dine egne kort, er det ofte værd at spille videre.',
    rig: 'pair',
    check: (ev) => ev.type === 'result' && ev.humanWon && ev.showdown && ev.cat >= 1,
  },
  {
    title: 'Fold en svag starthånd før floppet',
    tip: 'Hænder som 7-2 eller 9-3 i forskellige kulører vinder sjældent. Selv de bedste spillere folder de fleste hænder.',
    check: (ev) => ev.type === 'action' && ev.street === 'preflop' && ev.act === 'fold' && ev.chen <= 5,
  },
  {
    title: 'Hæv før floppet med en stærk hånd',
    tip: 'Med fx A-A, K-K, Q-Q, J-J eller A-K skal du hæve. Så kommer der flere penge i potten, mens du er foran.',
    rig: 'strong',
    check: (ev) => ev.type === 'action' && ev.street === 'preflop' && AGGR.includes(ev.act) && ev.chen >= 9,
  },
  {
    title: 'Byd på floppet, når du har ramt et par',
    tip: 'Rammer floppet et af dine kort, så byd ca. halvdelen af potten. Så betaler dårligere hænder dig.',
    rig: 'flopHit',
    check: (ev) => ev.type === 'action' && ev.street === 'flop' && AGGR.includes(ev.act) && ev.madePair,
  },
  {
    title: 'Vind en pot uden showdown',
    tip: 'Byd eller hæv, så de andre folder. Du behøver ikke altid den bedste hånd for at vinde.',
    check: (ev) => ev.type === 'result' && ev.humanWon && !ev.showdown && ev.aggr,
  },
  {
    title: 'Vind et showdown med to par eller bedre',
    tip: 'To par, tre ens og bedre er stærke hænder. Byd for værdi, og lad modstanderne betale.',
    rig: 'set',
    check: (ev) => ev.type === 'result' && ev.humanWon && ev.showdown && ev.cat >= 2,
  },
  {
    title: 'Spil 15 hænder og slut med flere chips, end du startede med',
    tip: 'Brug det hele: fold de svage hænder, hæv de stærke, og byd når du rammer.',
    check: (ev, t) => ev.type === 'handEnd' && t.practice.humanHands - t.practice.learn.startHands >= 15 && ev.chips > t.practice.learn.startChips,
    progress: (t) => ({
      hands: Math.min(15, t.practice.humanHands - t.practice.learn.startHands), of: 15,
      chips: (t.learnUser() || {}).chips || 0, start: t.practice.learn.startChips,
    }),
  },
];

// ---------------------------------------------------------------------------
// Admin
// ---------------------------------------------------------------------------
const ADMIN_IDS = (process.env.ADMIN_IDS || '').split(',').map((x) => x.trim()).filter(Boolean);
const isAdmin = (id) => ADMIN_IDS.includes(id);

// ---------------------------------------------------------------------------
// Bordet
// ---------------------------------------------------------------------------
class Table {
  constructor(code, io, settings, onEmpty, onChange) {
    this.code = code;
    this.io = io;
    this.onEmpty = onEmpty;
    this.onChange = onChange || (() => {});
    this.seats = new Array(MAX_SEATS).fill(null); // token pr. plads
    this.players = new Map(); // token -> spiller
    this.hostToken = null;
    this.settings = sanitizeSettings(settings);
    this.createdAt = Date.now();
    this.started = true; // kontantbord: starter selv, når der er 2 spillere
    this.gameStartAt = Date.now();
    this.level = this.settings.startLevel;
    this.hand = null;
    this.handCount = 0;
    this.dealerSeat = -1;
    this.chat = [];
    this.msgId = 0;
    this.timers = { turn: null, step: null, next: null, bot: null };
    this.practice = null; // øvebord med bots
    this.emptySince = null;
    this.speed = 1; // bruges kun af testen
  }

  // ----- hjælpere -----
  playerAt(seat) { const t = this.seats[seat]; return t ? this.players.get(t) : null; }
  get blinds() { return [this.settings.sb, this.settings.bb]; }

  levelAtTime(t) {
    if (!this.settings.levelMinutes) return this.level;
    const lv = this.settings.startLevel + Math.floor((t - this.gameStartAt) / (this.settings.levelMinutes * 60000));
    return Math.min(lv, BLIND_LEVELS.length - 1);
  }

  wait(ms) { return Math.round(ms * this.speed); }

  clearTimers() {
    for (const k of Object.keys(this.timers)) { clearTimeout(this.timers[k]); this.timers[k] = null; }
  }

  system(text, kind = 'log') {
    const m = { id: ++this.msgId, kind, text, t: Date.now() };
    this.chat.push(m);
    if (this.chat.length > 120) this.chat.shift();
    this.io.to(this.code).emit('chat', m);
  }

  nameOf(seat) { const p = this.playerAt(seat); return p ? p.name : '?'; }

  // ----- spillere -----
  addPlayer(user, socketId, buyIn) {
    const seat = this.seats.findIndex((x) => x === null);
    if (seat < 0) return null;
    const token = user.id;
    const p = {
      token, user, name: user.nick, avatar: Math.abs(parseInt(user.avatar, 10) || 0) % AVATAR_COUNT, seat,
      chips: buyIn, basis: buyIn, buyins: 1, socketId, connected: true,
      sittingOut: false, left: false, timeouts: 0, cashedOut: false,
      stats: { hands: 0, won: 0, biggestPot: 0, showdownsWon: 0 },
      joinedAt: Date.now(),
    };
    this.players.set(token, p);
    this.seats[seat] = token;
    seatedAt.set(user.id, this.code);
    if (!this.hostToken) this.hostToken = token;
    this.emptySince = null;
    this.system(`${p.name} satte sig med ${buyIn.toLocaleString('da-DK')} kr`, 'info');
    this.maybeStartNext();
    this.onChange();
    return p;
  }

  /** Gem chips på bordet, så de kan gives tilbage, hvis serveren genstarter. */
  saveAll() {
    if (this.practice) return;
    const list = [];
    for (const p of this.players.values()) {
      if (p.cashedOut) continue;
      p.user.tableChips = p.chips;
      list.push(p.user);
    }
    saveUsers(list);
  }

  /** Chips tilbage til spillerens balance. */
  cashOut(p) {
    if (p.cashedOut) return;
    p.cashedOut = true;
    if (this.practice) {
      // øvechips er ikke rigtige coins
      if (p.user && seatedAt.get(p.user.id) === this.code) seatedAt.delete(p.user.id);
      return;
    }
    const u = p.user;
    u.balance += p.chips;
    u.tableChips = 0;
    if (seatedAt.get(u.id) === this.code) seatedAt.delete(u.id);
    saveUsers([u]);
    updateBoard(u);
    if (p.socketId) this.io.to(p.socketId).emit('balance', u.balance);
  }

  removePlayer(p) {
    this.cashOut(p);
    if (this.seats[p.seat] === p.token) this.seats[p.seat] = null;
    this.players.delete(p.token);
    if (this.hostToken === p.token) {
      const next = [...this.players.values()].find((x) => !x.left);
      this.hostToken = next ? next.token : null;
    }
    this.onChange();
    if (this.players.size === 0 || (this.practice && !this.humans().length)) { this.clearTimers(); this.onEmpty(this); }
  }

  leave(p) {
    if (p.left) return;
    p.left = true;
    p.connected = false;
    const h = this.hand;
    const s = h && !h.results ? h.ps[p.seat] : null;
    if (s && !s.folded) {
      s.folded = true;
      s.action = { type: 'fold' };
      if (h.toAct === p.seat) this.afterAction(p.seat);
      else if (this.liveSeats().length === 1) this.winByFold(this.liveSeats()[0]);
    }
    if (this.practice) {
      // øvebordet lukker, når eleven går
      this.cashOut(p);
      this.clearTimers();
      this.onEmpty(this);
      return;
    }
    this.system(`${p.name} rejste sig med ${p.chips.toLocaleString('da-DK')} kr`, 'info');
    this.cashOut(p);
    if (!this.hand || this.hand.results || !this.hand.ps[p.seat]) this.removePlayer(p);
    else this.onChange();
    this.broadcast();
  }

  canTopUp(p) {
    const h = this.hand;
    return !(h && !h.results && h.ps[p.seat]);
  }

  topUp(p, amount) {
    const st = this.settings;
    const u = p.user;
    const say = (t) => { if (p.socketId) this.io.to(p.socketId).emit('toast', t); };
    amount = Math.floor(Number(amount) || 0);
    if (p.chips > 0) return say('Du kan først købe flere chips, når du er løbet tør');
    if (this.practice) {
      if (!this.canTopUp(p)) return say('Vent til hånden er færdig');
      p.chips = this.practice.stack;
      p.basis += this.practice.stack;
      p.sittingOut = false;
      this.system(`${p.name} har fået nye øvechips`, 'info');
      this.maybeStartNext();
      this.broadcast();
      return;
    }
    if (!this.canTopUp(p)) return say('Vent til hånden er færdig');
    if (amount <= 0) return say('Vælg et beløb');
    if (p.chips + amount > st.maxBuy) return say(`Du må højst have ${st.maxBuy.toLocaleString('da-DK')} kr på bordet`);
    if (p.chips + amount < st.minBuy) return say(`Du skal op på mindst ${st.minBuy.toLocaleString('da-DK')} kr`);
    if (amount > u.balance) return say('Du har ikke nok coins');
    u.balance -= amount;
    p.chips += amount;
    p.basis += amount;
    p.buyins++;
    p.sittingOut = false;
    p.timeouts = 0;
    u.tableChips = p.chips;
    saveUsers([u]);
    if (p.socketId) this.io.to(p.socketId).emit('balance', u.balance);
    this.system(`${p.name} købte for ${amount.toLocaleString('da-DK')} kr chips`, 'info');
    this.maybeStartNext();
    this.broadcast();
  }

  /** Bordets info til listen over åbne borde. */
  listing() {
    const st = this.settings;
    const seated = [...this.players.values()].filter((p) => !p.left).length;
    return { code: this.code, name: st.name, sb: st.sb, bb: st.bb, minBuy: st.minBuy, maxBuy: st.maxBuy, players: seated, max: MAX_SEATS, isPublic: st.isPublic };
  }

  // ----- spilforløb -----
  eligibleSeats() {
    const out = [];
    for (let i = 0; i < MAX_SEATS; i++) {
      const p = this.playerAt(i);
      if (p && !p.left && !p.sittingOut && p.chips > 0) out.push(i);
    }
    return out;
  }

  maybeStartNext() {
    if (!this.started || (this.hand && !this.hand.results) || this.timers.next) return;
    if (this.eligibleSeats().length >= 2) {
      this.timers.next = setTimeout(() => { this.timers.next = null; this.startHand(); }, this.wait(1500));
    }
  }

  startGame() {
    if (this.started) return;
    this.started = true;
    this.gameStartAt = Date.now();
    this.level = this.settings.startLevel;
    const [sb, bb] = this.blinds;
    this.system(`Spillet er startet · blinds ${sb}/${bb}`, 'info');
    this.startHand();
  }

  startHand() {
    clearTimeout(this.timers.next); this.timers.next = null;
    // fjern spillere der er gået
    for (const p of [...this.players.values()]) if (p.left) this.removePlayer(p);
    if (!this.players.size) return;
    if (this.practice) {
      if (!this.humans().length) return;
      for (const p of this.players.values()) if (p.isBot && p.chips < this.settings.bb * 2) { p.chips = this.practice.stack; p.basis += this.practice.stack; }
    }

    const seats = this.eligibleSeats();
    if (seats.length < 2) {
      this.hand = null;
      this.broadcast();
      return;
    }

    const newLevel = this.levelAtTime(Date.now());
    if (newLevel !== this.level) {
      this.level = newLevel;
      const [s, b] = this.blinds;
      this.system(`Blinds stiger til ${s}/${b}`, 'info');
    }
    const [sb, bb] = this.blinds;

    const nextIn = (from) => {
      for (let i = 1; i <= MAX_SEATS; i++) {
        const s = (from + i) % MAX_SEATS;
        if (seats.includes(s)) return s;
      }
      return -1;
    };
    this.dealerSeat = nextIn(this.dealerSeat < 0 ? crypto.randomInt(MAX_SEATS) : this.dealerSeat);
    const headsUp = seats.length === 2;
    const sbSeat = headsUp ? this.dealerSeat : nextIn(this.dealerSeat);
    const bbSeat = nextIn(sbSeat);

    const h = {
      id: ++this.handCount, deck: newDeck(), board: [], street: 'preflop',
      ps: {}, currentBet: 0, minRaise: bb, toAct: null, deadline: 0, pot: 0,
      sb, bb, dealer: this.dealerSeat, sbSeat, bbSeat, results: null,
      revealed: {}, runout: false, startedAt: Date.now(),
    };
    this.hand = h;
    for (const s of seats) {
      h.ps[s] = { cards: [], bet: 0, committed: 0, folded: false, allIn: false, acted: false, action: null };
      this.playerAt(s).stats.hands++;
    }
    // giv kort: to runder, startende til venstre for dealeren
    const order = [];
    for (let i = 1; i <= MAX_SEATS; i++) { const s = (this.dealerSeat + i) % MAX_SEATS; if (h.ps[s]) order.push(s); }
    for (let r = 0; r < 2; r++) for (const s of order) h.ps[s].cards.push(h.deck.pop());
    if (this.practice) this.rigLesson();

    this.putIn(sbSeat, Math.min(sb, this.playerAt(sbSeat).chips));
    h.ps[sbSeat].action = { type: 'sb', amount: h.ps[sbSeat].bet };
    this.putIn(bbSeat, Math.min(bb, this.playerAt(bbSeat).chips));
    h.ps[bbSeat].action = { type: 'bb', amount: h.ps[bbSeat].bet };
    h.currentBet = bb;
    h.minRaise = bb;

    this.system(`— Hånd #${h.id} · dealer: ${this.nameOf(this.dealerSeat)} · blinds ${sb}/${bb} —`, 'log');
    const dealDelay = 900 + seats.length * 2 * 110;
    this.proceed(bbSeat, dealDelay);
  }

  putIn(seat, amount) {
    const p = this.playerAt(seat);
    const s = this.hand.ps[seat];
    amount = Math.max(0, Math.min(amount, p.chips));
    p.chips -= amount;
    s.bet += amount;
    s.committed += amount;
    if (p.chips === 0) s.allIn = true;
    return amount;
  }

  liveSeats() { return Object.keys(this.hand.ps).map(Number).filter((s) => !this.hand.ps[s].folded); }
  canActSeats() { return this.liveSeats().filter((s) => !this.hand.ps[s].allIn); }

  needsAction(seat) {
    const h = this.hand;
    const s = h.ps[seat];
    if (!s || s.folded || s.allIn) return false;
    if (!s.acted) {
      const others = this.canActSeats().filter((x) => x !== seat).length;
      if (others === 0 && s.bet >= h.currentBet) return false;
      return true;
    }
    return s.bet < h.currentBet;
  }

  /** Find næste spiller der skal handle efter `fromSeat`, ellers afslut runden. */
  proceed(fromSeat, extraDelay = 0) {
    const h = this.hand;
    if (this.liveSeats().length === 1) return this.winByFold(this.liveSeats()[0]);
    for (let i = 1; i <= MAX_SEATS; i++) {
      const s = (fromSeat + i) % MAX_SEATS;
      if (h.ps[s] && this.needsAction(s)) return this.setTurn(s, extraDelay);
    }
    return this.endRound(extraDelay);
  }

  setTurn(seat, extraDelay = 0) {
    const h = this.hand;
    const p = this.playerAt(seat);
    clearTimeout(this.timers.turn);
    h.toAct = seat;
    let ms = this.settings.turnSeconds * 1000;
    if (!p || p.left) ms = 400;
    else if (!p.connected) ms = Math.min(ms, 8000);
    else if (p.sittingOut && p.timeouts >= 2) ms = Math.min(ms, 4000);
    h.deadline = Date.now() + extraDelay + this.wait(ms);
    const id = h.id;
    this.timers.turn = setTimeout(() => this.onTimeout(id, seat), extraDelay + this.wait(ms));
    if (p && p.isBot) this.scheduleBot(seat, extraDelay);
    this.broadcast();
  }

  onTimeout(handId, seat) {
    const h = this.hand;
    if (!h || h.id !== handId || h.toAct !== seat || h.results) return;
    const p = this.playerAt(seat);
    const s = h.ps[seat];
    if (p && !p.left) {
      p.timeouts++;
      if (p.timeouts >= 2 && !p.sittingOut) {
        p.sittingOut = true;
        this.system(`${p.name} er sat over (tiden løb ud)`, 'info');
      }
    }
    this.doAction(seat, s.bet >= h.currentBet ? { type: 'check' } : { type: 'fold' }, true);
  }

  actionInfo(seat) {
    const h = this.hand;
    const p = this.playerAt(seat);
    const s = h.ps[seat];
    const toCall = Math.max(0, Math.min(h.currentBet - s.bet, p.chips));
    const others = this.canActSeats().filter((x) => x !== seat).length;
    const maxTo = s.bet + p.chips;
    const canRaise = !s.acted && others > 0 && maxTo > h.currentBet;
    const minTo = Math.min(h.currentBet + h.minRaise, maxTo);
    let potTotal = h.pot;
    for (const k in h.ps) potTotal += h.ps[k].bet;
    return { toCall, canCheck: s.bet >= h.currentBet, canRaise, minTo, maxTo, currentBet: h.currentBet, myBet: s.bet, potTotal, isBet: h.currentBet === 0 };
  }

  doAction(seat, a, auto = false) {
    const h = this.hand;
    if (!h || h.results || h.toAct !== seat) return false;
    const p = this.playerAt(seat);
    const s = h.ps[seat];
    const info = this.actionInfo(seat);
    let type = a && a.type;
    if (!auto && p) p.timeouts = 0;

    if (type === 'check' && !info.canCheck) return false;
    if (type === 'call' && info.toCall === 0) type = 'check';
    if (type === 'allin') {
      if (info.canRaise) { type = 'raise'; a = { amount: info.maxTo }; }
      else if (info.toCall > 0) type = 'call';
      else type = 'check';
    }

    const name = p ? p.name : '?';
    switch (type) {
      case 'fold':
        s.folded = true;
        s.action = { type: 'fold' };
        this.system(`${name} folder`);
        break;
      case 'check':
        s.action = { type: 'check' };
        this.system(`${name} checker`);
        break;
      case 'call': {
        const amt = this.putIn(seat, info.toCall);
        s.action = { type: s.allIn ? 'allin' : 'call', amount: s.bet };
        this.system(`${name} ${s.allIn ? 'går all-in med' : 'synes'} ${amt}`);
        break;
      }
      case 'raise': {
        if (!info.canRaise) return false;
        let to = Math.floor(Number(a.amount) || 0);
        if (to >= info.maxTo) to = info.maxTo;
        if (to < info.minTo) to = info.minTo;
        if (to <= h.currentBet) return false;
        const raiseSize = to - h.currentBet;
        const wasBet = h.currentBet === 0;
        this.putIn(seat, to - s.bet);
        if (raiseSize >= h.minRaise) {
          h.minRaise = raiseSize;
          for (const k in h.ps) if (+k !== seat && !h.ps[k].folded && !h.ps[k].allIn) h.ps[k].acted = false;
        }
        h.currentBet = to;
        s.action = { type: s.allIn ? 'allin' : wasBet ? 'bet' : 'raise', amount: to };
        this.system(s.allIn ? `${name} går all-in med ${to}` : wasBet ? `${name} byder ${to}` : `${name} hæver til ${to}`);
        break;
      }
      default:
        return false;
    }
    s.acted = true;
    if (AGGR.includes(type) || (s.action && AGGR.includes(s.action.type))) s.aggr = true;
    if (this.practice && p && !p.isBot && !auto) {
      const st = h.street;
      const ev = { type: 'action', street: st, act: s.action ? s.action.type : type };
      ev.chen = Table.preflopChen(s.cards);
      if (st !== 'preflop') ev.madePair = this.handStrength(seat) >= 0.42;
      this.learnEvent(ev);
    }
    this.afterAction(seat);
    return true;
  }

  afterAction(seat) {
    clearTimeout(this.timers.turn);
    this.proceed(seat);
  }

  collectBets() {
    const h = this.hand;
    for (const k in h.ps) {
      const s = h.ps[k];
      h.pot += s.bet;
      s.bet = 0;
      s.acted = false;
      if (s.action && !['fold', 'allin'].includes(s.action.type)) s.action = null;
    }
    h.currentBet = 0;
    h.minRaise = h.bb;
  }

  endRound(extraDelay = 0) {
    const h = this.hand;
    h.toAct = null;
    clearTimeout(this.timers.turn);
    const hadBets = Object.values(h.ps).some((s) => s.bet > 0);
    const goOn = () => {
      this.collectBets();
      this.broadcast();
      const live = this.liveSeats();
      const canAct = this.canActSeats();
      if (h.street === 'river') {
        this.timers.step = setTimeout(() => this.showdown(), this.wait(700));
      } else if (canAct.length <= 1) {
        // alle (undtagen højst én) er all-in: vend kortene og løb bordet ud
        h.runout = true;
        for (const s of live) h.revealed[s] = true;
        this.broadcast();
        const step = () => {
          if (h !== this.hand) return;
          if (h.street === 'river') return this.showdown();
          this.dealStreet();
          this.timers.step = setTimeout(step, this.wait(1500));
        };
        this.timers.step = setTimeout(step, this.wait(1200));
      } else {
        this.timers.step = setTimeout(() => {
          if (h !== this.hand) return;
          this.dealStreet();
          this.proceed(h.dealer, 0);
        }, this.wait(650));
      }
    };
    // lad sidste indsats blive vist et øjeblik, før chipsene samles i potten
    this.broadcast();
    this.timers.step = setTimeout(goOn, extraDelay + this.wait(hadBets ? 700 : 300));
  }

  dealStreet() {
    const h = this.hand;
    if (h.street === 'preflop' && this.practice) this.rigFlop();
    h.deck.pop(); // brænd et kort
    if (h.street === 'preflop') { h.board.push(h.deck.pop(), h.deck.pop(), h.deck.pop()); h.street = 'flop'; }
    else if (h.street === 'flop') { h.board.push(h.deck.pop()); h.street = 'turn'; }
    else if (h.street === 'turn') { h.board.push(h.deck.pop()); h.street = 'river'; }
    const label = { flop: 'Flop', turn: 'Turn', river: 'River' }[h.street];
    this.system(`${label}: ${h.board.map(prettyCard).join(' ')}`);
    this.broadcast();
  }

  winByFold(seat) {
    const h = this.hand;
    clearTimeout(this.timers.turn);
    clearTimeout(this.timers.step);
    h.toAct = null;
    const done = () => {
      this.collectBets();
      const p = this.playerAt(seat);
      const amount = h.pot;
      if (p) {
        p.chips += amount;
        p.stats.won++;
        p.stats.biggestPot = Math.max(p.stats.biggestPot, amount);
      }
      h.results = { showdown: false, winners: [{ seat, amount, handName: null, cards: [] }], pots: [{ amount, winners: [seat] }] };
      h.street = 'done';
      this.system(`${this.nameOf(seat)} vinder ${amount}`, 'win');
      if (this.practice) {
        const hp = this.learnUser();
        if (hp && h.ps[hp.seat]) this.learnEvent({ type: 'result', humanWon: hp.seat === seat, showdown: false, aggr: !!h.ps[hp.seat].aggr });
      }
      this.finishHand(3200);
    };
    this.broadcast();
    this.timers.step = setTimeout(done, this.wait(600));
  }

  showdown() {
    const h = this.hand;
    h.toAct = null;
    const live = this.liveSeats();
    const entries = Object.keys(h.ps).map(Number).map((s) => ({ seat: s, amount: h.ps[s].committed, folded: h.ps[s].folded }));
    const pots = buildPots(entries);
    const evals = {};
    for (const s of live) evals[s] = bestHand([...h.ps[s].cards, ...h.board]);
    for (const s of live) h.revealed[s] = true;

    const won = {};
    const potResults = [];
    const clockwise = (seats) => seats.slice().sort((a, b) => ((a - h.dealer + MAX_SEATS - 1) % MAX_SEATS) - ((b - h.dealer + MAX_SEATS - 1) % MAX_SEATS));
    for (const pot of pots) {
      let winners;
      if (pot.eligible.length === 1) winners = pot.eligible;
      else {
        let best = null;
        winners = [];
        for (const s of pot.eligible) {
          const c = best ? cmpScore(evals[s].score, best) : 1;
          if (c > 0) { best = evals[s].score; winners = [s]; }
          else if (c === 0) winners.push(s);
        }
      }
      winners = clockwise(winners);
      const share = Math.floor(pot.amount / winners.length);
      let rest = pot.amount - share * winners.length;
      for (const w of winners) {
        const amt = share + (rest > 0 ? 1 : 0);
        if (rest > 0) rest--;
        won[w] = (won[w] || 0) + amt;
      }
      potResults.push({ amount: pot.amount, winners, contested: pot.eligible.length > 1 });
    }

    const winners = [];
    for (const s of Object.keys(won).map(Number)) {
      const p = this.playerAt(s);
      if (p) {
        p.chips += won[s];
        // et ubestridt overskud (uncalled bet) tæller ikke som en vundet hånd
        const realWin = potResults.some((pr) => pr.contested && pr.winners.includes(s));
        if (realWin) {
          p.stats.won++;
          p.stats.showdownsWon++;
          p.stats.biggestPot = Math.max(p.stats.biggestPot, won[s]);
        }
      }
      const contested = potResults.some((pr) => pr.contested && pr.winners.includes(s));
      winners.push({ seat: s, amount: won[s], handName: contested && live.length > 1 ? evals[s].name : null, cards: contested ? evals[s].cards : [] });
    }
    winners.sort((a, b) => b.amount - a.amount);
    const handNames = {};
    for (const s of live) handNames[s] = evals[s].name;
    h.pot = 0;
    h.results = { showdown: live.length > 1, winners, pots: potResults, handNames };
    h.street = 'done';
    for (const w of winners) {
      this.system(`${this.nameOf(w.seat)} vinder ${w.amount}${w.handName ? ' med ' + w.handName.toLowerCase() : ''}`, 'win');
    }
    if (this.practice) {
      const hp = this.learnUser();
      if (hp && h.ps[hp.seat] && !h.ps[hp.seat].folded) {
        const won = winners.some((w) => w.seat === hp.seat && w.handName);
        this.learnEvent({ type: 'result', humanWon: won, showdown: live.length > 1, cat: evals[hp.seat] ? evals[hp.seat].score[0] : 0 });
      }
    }
    this.finishHand(live.length > 1 ? 6500 : 3500);
  }

  finishHand(delay) {
    const h = this.hand;
    for (const k in h.ps) {
      const p = this.playerAt(+k);
      if (p && p.chips === 0 && !p.left) this.system(`${p.name} er løbet tør for chips`, 'info');
    }
    if (this.practice) {
      const hp = this.learnUser();
      if (hp && h.ps[hp.seat]) {
        this.practice.humanHands++;
        this.learnEvent({ type: 'handEnd', chips: hp.chips });
      }
    }
    this.saveAll();
    this.broadcast();
    clearTimeout(this.timers.next);
    this.timers.next = setTimeout(() => { this.timers.next = null; this.startHand(); }, this.wait(delay));
  }

  setSitOut(p, value) {
    p.sittingOut = !!value;
    p.timeouts = 0;
    this.system(value ? `${p.name} holder pause` : `${p.name} er tilbage`, 'info');
    if (!value) this.maybeStartNext();
    this.broadcast();
  }

  // ----- vis kort -----
  /** Spilleren vælger selv at vise sine kort (efter fold eller sejr uden showdown). */
  showCards(p) {
    const h = this.hand;
    if (!h || !h.ps[p.seat] || h.revealed[p.seat]) return;
    const s = h.ps[p.seat];
    const wonNoShow = h.results && !h.results.showdown && h.results.winners.some((w) => w.seat === p.seat);
    if (!s.folded && !wonNoShow) return;
    h.revealed[p.seat] = true;
    this.system(`${p.name} viser ${s.cards.map(prettyCard).join(' ')}`, 'info');
    this.broadcast();
  }

  // ----- øvebord med bots -----
  addBot(style, name, avatar) {
    const seat = this.seats.findIndex((x) => x === null);
    if (seat < 0) return null;
    const token = 'bot:' + seat + ':' + Date.now();
    const stack = this.practice.stack;
    const p = {
      token, user: null, isBot: true, style, name, avatar, seat,
      chips: stack, basis: stack, buyins: 1, socketId: null, connected: true,
      sittingOut: false, left: false, timeouts: 0, cashedOut: true,
      stats: { hands: 0, won: 0, biggestPot: 0, showdownsWon: 0 }, joinedAt: Date.now(),
    };
    this.players.set(token, p);
    this.seats[seat] = token;
    return p;
  }

  humans() { return [...this.players.values()].filter((p) => !p.isBot && !p.left); }

  /** Styrke af to starthænder, 0..1 (Chen-formlen). */
  static preflopChen(cards) {
    const v = cards.map(rankVal).sort((a, b) => b - a);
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
  }

  /** Hvor stærk er hånden lige nu, 0..1 */
  handStrength(seat) {
    const h = this.hand;
    const cards = h.ps[seat].cards;
    if (h.board.length === 0) return Math.max(0, Math.min(1, (Table.preflopChen(cards) + 1) / 21));
    const best = bestHand([...cards, ...h.board]);
    const cat = best.score[0];
    const boardVals = h.board.map(rankVal);
    const holeVals = cards.map(rankVal);
    if (cat >= 4) return 0.88 + cat * 0.01;
    if (cat === 3) return 0.82;
    if (cat === 2) return 0.7;
    if (cat === 1) {
      const pr = best.score[1];
      const boardPair = boardVals.filter((x) => x === pr).length >= 2;
      if (boardPair) return 0.22;
      if (holeVals[0] === holeVals[1] && pr > Math.max(...boardVals)) return 0.66;
      if (pr >= Math.max(...boardVals)) return 0.58;
      return 0.42;
    }
    // flush-træk
    const suits = {};
    for (const c of [...cards, ...h.board]) suits[c[1]] = (suits[c[1]] || 0) + 1;
    if (h.board.length < 5 && Object.values(suits).some((n) => n === 4)) return 0.34;
    return 0.08 + (Math.max(...holeVals) === 14 ? 0.06 : 0);
  }

  scheduleBot(seat, extraDelay) {
    clearTimeout(this.timers.bot);
    const id = this.hand.id;
    const delay = extraDelay + this.wait(700 + Math.random() * 900);
    this.timers.bot = setTimeout(() => this.botAct(id, seat), delay);
  }

  botAct(handId, seat) {
    const h = this.hand;
    if (!h || h.id !== handId || h.toAct !== seat || h.results) return;
    const p = this.playerAt(seat);
    if (!p || !p.isBot) return;
    const st = BOT_STYLES[p.style] || BOT_STYLES.balanced;
    const info = this.actionInfo(seat);
    const s = Math.max(0, Math.min(1, this.handStrength(seat) + (Math.random() - 0.5) * 0.1));
    const r = Math.random();
    const pot = Math.max(info.potTotal, h.bb * 2);
    const raiseTo = (frac) => {
      const base = info.isBet ? pot * frac : info.currentBet + (pot + info.toCall) * frac;
      return Math.max(info.minTo, Math.min(info.maxTo, Math.round(base / h.bb) * h.bb));
    };
    let act;
    if (info.canCheck) {
      if (s > st.valueBet && info.canRaise && r < st.aggr) act = { type: 'raise', amount: raiseTo(0.5 + Math.random() * 0.4) };
      else if (s < 0.3 && info.canRaise && r < st.bluff) act = { type: 'raise', amount: raiseTo(0.5) };
      else act = { type: 'check' };
    } else {
      const odds = info.toCall / (pot + info.toCall);
      if (s > st.reraise && info.canRaise && r < st.aggr) act = { type: 'raise', amount: raiseTo(0.7) };
      else if (s >= odds + st.margin || (st.station && s > 0.18 && info.toCall <= pot)) act = { type: 'call' };
      else if (info.canRaise && r < st.bluff * 0.4) act = { type: 'raise', amount: raiseTo(0.6) };
      else act = { type: 'fold' };
    }
    if (s > 0.9 && info.canRaise && Math.random() < 0.15) act = { type: 'allin' };
    this.doAction(seat, act, true);
  }

  // ----- missioner -----
  learnUser() {
    const hp = this.humans()[0];
    return hp ? hp : null;
  }

  learnEvent(ev) {
    const L = this.practice && this.practice.learn;
    if (!L || L.idx >= LEARN_MISSIONS.length) return;
    const m = LEARN_MISSIONS[L.idx];
    if (m.check(ev, this)) this.completeMission();
  }

  completeMission() {
    const L = this.practice.learn;
    const hp = this.learnUser();
    const m = LEARN_MISSIONS[L.idx];
    L.idx++;
    L.since = 0;
    L.startHands = this.practice.humanHands;
    L.startChips = hp ? hp.chips : 0;
    const u = hp && hp.user;
    let reward = 0;
    if (u) {
      u.learn = { idx: Math.max(L.idx, (u.learn && u.learn.idx) || 0), rewarded: !!(u.learn && u.learn.rewarded) };
      if (L.idx >= LEARN_MISSIONS.length && !u.learn.rewarded) {
        u.learn.rewarded = true;
        u.grad = true;
        reward = LEARN_REWARD;
        u.balance += reward;
        updateBoard(u);
        if (hp.socketId) this.io.to(hp.socketId).emit('balance', u.balance);
      }
      saveUsers([u]);
    }
    this.system(`Mission klaret: ${m.title}`, 'win');
    if (hp && hp.socketId) this.io.to(hp.socketId).emit('learn', { done: L.idx, total: LEARN_MISSIONS.length, title: m.title, reward, finished: L.idx >= LEARN_MISSIONS.length });
  }

  /** Snyd lidt med kortene, så eleven får chancen for at klare missionen. */
  rigLesson() {
    const L = this.practice && this.practice.learn;
    const hp = this.learnUser();
    if (!L || !hp || L.idx >= LEARN_MISSIONS.length) return;
    const h = this.hand;
    const ps = h.ps[hp.seat];
    if (!ps) return;
    const want = LEARN_MISSIONS[L.idx].rig;
    L.since = (L.since || 0) + 1;
    if (!want || L.since < 3) return;
    const take = (pred) => { const i = h.deck.findIndex(pred); return i < 0 ? null : h.deck.splice(i, 1)[0]; };
    const give = (a, b) => {
      if (!a || !b) return;
      h.deck.push(...ps.cards);
      ps.cards = [a, b];
    };
    if (want === 'strong') {
      const [x, y] = [['A', 'A'], ['K', 'K'], ['Q', 'Q'], ['A', 'K'], ['J', 'J']][Math.floor(Math.random() * 5)];
      give(take((c) => c[0] === x), take((c) => c[0] === y));
    } else if (want === 'pair' || want === 'set') {
      const r = '9TJQK'[Math.floor(Math.random() * 5)];
      give(take((c) => c[0] === r), take((c) => c[0] === r));
      L.rigFlop = want === 'set' ? r : null;
    } else if (want === 'flopHit') {
      L.rigFlop = ps.cards[0][0];
    }
    L.since = 0;
  }

  rigFlop() {
    const L = this.practice && this.practice.learn;
    if (!L || !L.rigFlop) return;
    const h = this.hand;
    const i = h.deck.findIndex((c) => c[0] === L.rigFlop);
    // næste pop() er brændekortet, så kortet lægges lige under det og bliver første flopkort
    if (i >= 0) { const [c] = h.deck.splice(i, 1); h.deck.splice(h.deck.length - 1, 0, c); }
    L.rigFlop = null;
  }

  practiceView() {
    if (!this.practice) return null;
    const L = this.practice.learn;
    return {
      stack: this.practice.stack,
      idx: L.idx, total: LEARN_MISSIONS.length,
      missions: LEARN_MISSIONS.map((m) => ({ title: m.title, tip: m.tip })),
      progress: L.idx < LEARN_MISSIONS.length && LEARN_MISSIONS[L.idx].progress ? LEARN_MISSIONS[L.idx].progress(this) : null,
      reward: LEARN_REWARD,
    };
  }

  // ----- visning -----
  displayPots() {
    const h = this.hand;
    if (!h) return [];
    if (h.results) return [];
    const entries = Object.keys(h.ps).map(Number).map((s) => ({ seat: s, amount: h.ps[s].committed - h.ps[s].bet, folded: h.ps[s].folded }));
    return buildPots(entries).map((p) => ({ amount: p.amount, eligible: p.eligible }));
  }

  viewFor(token) {
    const me = this.players.get(token);
    const h = this.hand;
    const now = Date.now();
    const seats = this.seats.map((t, i) => {
      const p = t ? this.players.get(t) : null;
      if (!p) return null;
      const s = h ? h.ps[i] : null;
      let cards = [];
      if (s) {
        if (i === me.seat || h.revealed[i]) cards = s.cards;
        else if (!s.folded) cards = ['??', '??'];
      }
      return {
        seat: i, name: p.name, avatar: p.avatar, chips: p.chips, connected: p.connected,
        sittingOut: p.sittingOut, left: p.left, isHost: t === this.hostToken, isYou: t === token,
        inHand: !!s, folded: s ? s.folded : false, allIn: s ? s.allIn : false,
        bet: s ? s.bet : 0, action: s ? s.action : null, cards,
        isBot: !!p.isBot, shown: !!(h && h.revealed[i]),
        stats: { ...p.stats, net: p.chips - (p.basis || 0), buyins: p.buyins },
      };
    });
    const nextLevelAt = this.started && this.settings.levelMinutes
      ? this.gameStartAt + (this.levelAtTime(now) - this.settings.startLevel + 1) * this.settings.levelMinutes * 60000
      : null;
    const upcoming = BLIND_LEVELS[Math.min(this.levelAtTime(now) + 1, BLIND_LEVELS.length - 1)];
    const view = {
      code: this.code, serverNow: now, started: this.started, settings: this.settings,
      you: { seat: me.seat, isHost: token === this.hostToken, balance: me.user ? me.user.balance : 0, canTopUp: this.canTopUp(me) },
      blinds: { sb: this.blinds[0], bb: this.blinds[1], nextAt: nextLevelAt, next: { sb: upcoming[0], bb: upcoming[1] } },
      dealerSeat: this.dealerSeat, seats, hand: null, actions: null,
      practice: this.practiceView(),
    };
    if (h) {
      view.hand = {
        id: h.id, street: h.street, board: h.board, pot: h.pot, pots: this.displayPots(),
        currentBet: h.currentBet, toAct: h.toAct, deadline: h.deadline, dealer: h.dealer,
        sbSeat: h.sbSeat, bbSeat: h.bbSeat, sb: h.sb, bb: h.bb, results: h.results, runout: h.runout,
      };
      if (h.toAct === me.seat && !h.results && h.ps[me.seat]) view.actions = this.actionInfo(me.seat);
    }
    return view;
  }

  broadcast() {
    for (const p of this.players.values()) {
      if (p.connected && p.socketId) this.io.to(p.socketId).emit('state', this.viewFor(p.token));
    }
  }
}

function prettyCard(c) {
  const sym = { s: '♠', h: '♥', d: '♦', c: '♣' }[c[1]];
  return (c[0] === 'T' ? '10' : c[0]) + sym;
}

const STAKES = [[5, 10], [10, 20], [25, 50], [50, 100], [100, 200], [250, 500], [500, 1000]];
function sanitizeSettings(s) {
  s = s || {};
  const int = (v, d) => { const n = Math.floor(Number(v)); return Number.isFinite(n) ? n : d; };
  const stake = Math.max(0, Math.min(STAKES.length - 1, int(s.stake, 0)));
  const [sb, bb] = STAKES[stake];
  let minBuy = int(s.minBuy, bb * 50);
  let maxBuy = int(s.maxBuy, bb * 200);
  minBuy = Math.max(bb * 10, Math.min(1000000, Math.round(minBuy / bb) * bb));
  maxBuy = Math.max(minBuy, Math.min(1000000, Math.round(maxBuy / bb) * bb));
  const ts = int(s.turnSeconds, 25);
  const name = String(s.name || '').replace(/[<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, 24) || 'Pokerbord';
  return {
    name, stake, sb, bb, minBuy, maxBuy, isPublic: s.isPublic !== false,
    turnSeconds: [15, 25, 40, 60].includes(ts) ? ts : 25,
    startLevel: 0, levelMinutes: 0, startChips: minBuy,
  };
}

// ---------------------------------------------------------------------------
// Server og sockets
// ---------------------------------------------------------------------------
function createServer() {
  const app = express();
  const server = http.createServer(app);
  const io = new Server(server, { pingInterval: 10000, pingTimeout: 20000 });
  const tables = new Map();

  const publicList = () => [...tables.values()].filter((t) => t.settings.isPublic).map((t) => t.listing())
    .sort((a, b) => b.players - a.players || a.bb - b.bb);
  let listTimer = null;
  const pushList = () => {
    if (listTimer) return;
    listTimer = setTimeout(() => { listTimer = null; io.to('lobby').emit('tables', publicList()); }, 150);
  };
  const onEmpty = (t) => { tables.delete(t.code); pushList(); };
  const closeTable = (t) => {
    t.clearTimers();
    for (const p of [...t.players.values()]) t.cashOut(p);
    tables.delete(t.code);
    pushList();
  };

  app.use(express.json({ limit: '20kb' }));
  app.use(express.static(path.join(__dirname, 'public')));
  app.get('/health', (_req, res) => res.send('ok'));
  app.get('/api/config', (_req, res) => res.json({ googleClientId: GOOGLE_CLIENT_ID || null, storage: USE_KV, startBonus: START_BONUS, dailyBonus: DAILY_BONUS }));

  // ---------- login ----------
  app.post('/api/login', async (req, res) => {
    try {
      let id, suggested;
      if (GOOGLE_CLIENT_ID) {
        const g = await verifyGoogle(req.body && req.body.credential);
        if (!g) return res.status(401).json({ error: 'Google-login kunne ikke godkendes. Prøv igen.' });
        id = 'g' + g.sub;
        suggested = g.name;
      } else {
        // testlogin, indtil Google er sat op
        const n = cleanName(req.body && req.body.testName);
        if (!n) return res.status(400).json({ error: 'Skriv et navn' });
        id = 't' + n.toLowerCase().replace(/[^a-z0-9æøå]/g, '');
        suggested = n;
      }
      let u = await getUser(id);
      if (!u) {
        u = { id, nick: null, avatar: crypto.randomInt(AVATAR_COUNT), balance: START_BONUS, lastBonus: Date.now(), created: Date.now(), tableChips: 0, suggested };
        users.set(id, u);
        saveUsers([u]);
      }
      const session = crypto.randomBytes(24).toString('hex');
      sessions.set(session, id);
      await kv(['SET', 'sess:' + session, id, 'EX', 60 * 60 * 24 * 30]);
      res.json({ session, user: publicUser(u) });
    } catch (e) {
      console.error('Login-fejl:', e.message);
      res.status(500).json({ error: 'Login fejlede. Prøv igen om lidt.' });
    }
  });

  setInterval(() => {
    const now = Date.now();
    for (const t of tables.values()) {
      if ([...t.players.values()].some((p) => p.connected && !p.isBot)) { t.emptySince = null; continue; }
      if (!t.emptySince) t.emptySince = now;
      if (now - t.emptySince > 30 * 60000) closeTable(t);
    }
  }, 60000).unref();

  // ---------- sockets kræver login ----------
  io.use(async (socket, next) => {
    try {
      const s = String((socket.handshake.auth && socket.handshake.auth.session) || '');
      if (!s) return next(new Error('auth'));
      let id = sessions.get(s);
      if (!id) { id = await kv(['GET', 'sess:' + s]); if (id) sessions.set(s, id); }
      const u = id && (await getUser(id));
      if (!u) return next(new Error('auth'));
      socket.data.uid = u.id;
      next();
    } catch (e) { next(new Error('server')); }
  });

  const userSockets = new Map(); // bruger-id -> Set(socket-id)
  const notifyUser = (uid, ev, data) => { for (const sid of userSockets.get(uid) || []) io.to(sid).emit(ev, data); };
  let adminLog = null;
  async function addAdminLog(by, text) {
    if (!adminLog) { try { adminLog = JSON.parse((await kv(['GET', 'poker:adminlog'])) || '[]'); } catch (e) { adminLog = []; } }
    adminLog.unshift({ t: Date.now(), by, text });
    adminLog = adminLog.slice(0, 150);
    kvSafe(['SET', 'poker:adminlog', JSON.stringify(adminLog)]);
  }

  io.on('connection', (socket) => {
    const me = () => users.get(socket.data.uid);
    if (!userSockets.has(socket.data.uid)) userSockets.set(socket.data.uid, new Set());
    userSockets.get(socket.data.uid).add(socket.id);
    const ctx = () => {
      const t = tables.get(socket.data.code);
      const p = t && t.players.get(socket.data.uid);
      return p && !p.left ? { t, p } : null;
    };
    let lastChat = 0;

    const attach = (t, p) => {
      socket.data.code = t.code;
      socket.leave('lobby');
      socket.join(t.code);
      p.socketId = socket.id;
      p.connected = true;
      socket.emit('chatHistory', t.chat.slice(-60));
      t.broadcast();
    };

    socket.on('me', (cb) => { if (typeof cb === 'function') cb(publicUser(me())); });

    socket.on('setProfile', async (d, cb) => {
      if (typeof cb !== 'function') return;
      const u = me();
      const nick = cleanName(d && d.nick);
      const avatar = Math.abs(parseInt(d && d.avatar, 10) || 0) % AVATAR_COUNT;
      if (!nick || nick.length < 2) return cb({ error: 'Kaldenavnet skal være mindst 2 tegn' });
      if (!/^[\p{L}\p{N} _.-]+$/u.test(nick)) return cb({ error: 'Brug kun bogstaver, tal og mellemrum' });
      if (seatedAt.has(u.id) && nick !== u.nick) return cb({ error: 'Rejs dig fra bordet, før du skifter navn' });
      if (!u.nick || nick.toLowerCase() !== u.nick.toLowerCase()) {
        const ok = await kv(['SET', 'nick:' + nick.toLowerCase(), u.id, 'NX']);
        if (!ok) {
          const owner = await kv(['GET', 'nick:' + nick.toLowerCase()]);
          if (owner !== u.id) return cb({ error: 'Det kaldenavn er taget' });
        }
        if (u.nick) kvSafe(['DEL', 'nick:' + u.nick.toLowerCase()]);
      }
      u.nick = nick;
      u.avatar = avatar;
      saveUsers([u]);
      updateBoard(u);
      cb({ ok: true, user: publicUser(u) });
    });

    // personligt udseende (bord, kort, chips) gemmes på profilen
    socket.on('setPrefs', (d) => {
      const u = me();
      if (!u || !d) return;
      const int = (v, max) => Math.max(0, Math.min(max, Math.floor(Number(v)) || 0));
      u.prefs = { felt: int(d.felt, 31), back: int(d.back, 31), chips: int(d.chips, 15), deck4: !!d.deck4, pat: int(d.pat, 15), rail: int(d.rail, 15), bg: int(d.bg, 15) };
      saveUsers([u]);
    });

    socket.on('claimBonus', (cb) => {
      if (typeof cb !== 'function') return;
      const u = me();
      const next = (u.lastBonus || 0) + DAY_MS;
      if (Date.now() < next) return cb({ error: `Næste bonus om ${timeLeft(next - Date.now())}` });
      u.balance += DAILY_BONUS;
      u.lastBonus = Date.now();
      saveUsers([u]);
      updateBoard(u);
      cb({ ok: true, user: publicUser(u) });
    });

    socket.on('lobby', () => {
      socket.join('lobby');
      socket.emit('tables', publicList());
    });

    socket.on('leaderboard', async (cb) => {
      if (typeof cb !== 'function') return;
      try {
        const r = (await kv(['ZREVRANGE', 'poker:lb', 0, 9, 'WITHSCORES'])) || [];
        const ids = [];
        for (let i = 0; i < r.length; i += 2) ids.push([r[i], +r[i + 1]]);
        const rows = [];
        for (const [id, score] of ids) {
          const u = await getUser(id);
          if (u && u.nick) rows.push({ nick: u.nick, avatar: u.avatar, worth: score, you: id === socket.data.uid, grad: !!u.grad });
        }
        cb(rows);
      } catch (e) { cb([]); }
    });

    socket.on('tableInfo', (code, cb) => {
      if (typeof cb !== 'function') return;
      const t = tables.get(String(code || '').toUpperCase().trim());
      cb(t ? t.listing() : { error: 'Bordet findes ikke (måske er det lukket). Tjek koden.' });
    });

    socket.on('create', (d, cb) => {
      if (typeof cb !== 'function') return;
      const u = me();
      if (!u.nick) return cb({ error: 'Vælg et kaldenavn først' });
      if (seatedAt.has(u.id)) return cb({ error: 'Du sidder allerede ved et bord' });
      const settings = sanitizeSettings(d && d.settings);
      if (u.balance < settings.minBuy) return cb({ error: `Du har ikke nok coins til dit eget minimum (${settings.minBuy.toLocaleString('da-DK')} kr)` });
      const code = makeCode(tables);
      const t = new Table(code, io, settings, onEmpty, pushList);
      tables.set(code, t);
      t.hostToken = u.id;
      // tomme borde lukkes efter 10 minutter, hvis ingen sætter sig
      setTimeout(() => { if (tables.get(code) === t && t.players.size === 0) { tables.delete(code); pushList(); } }, 10 * 60000).unref();
      pushList();
      cb({ ok: true, code, table: t.listing() });
    });

    socket.on('join', (d, cb) => {
      if (typeof cb !== 'function') return;
      const u = me();
      const code = String((d && d.code) || '').toUpperCase().trim();
      const t = tables.get(code);
      const sitting = seatedAt.get(u.id);
      if (sitting && sitting !== code) return cb({ error: 'Du sidder allerede ved et andet bord' });
      if (!t) return cb({ error: 'Bordet findes ikke (måske er det lukket). Tjek koden.' });
      const existing = t.players.get(u.id);
      if (existing && !existing.left) { cb({ ok: true, code }); return attach(t, existing); }
      if (existing && existing.left) return cb({ error: 'Vent et øjeblik – din sidste hånd er ved at blive spillet færdig' });
      if (!u.nick) return cb({ error: 'Vælg et kaldenavn først' });
      const st = t.settings;
      const buyIn = Math.floor(Number(d && d.buyIn) || 0);
      if (buyIn < st.minBuy || buyIn > st.maxBuy) return cb({ error: `Buy-in skal være mellem ${st.minBuy.toLocaleString('da-DK')} og ${st.maxBuy.toLocaleString('da-DK')} kr` });
      if (buyIn > u.balance) return cb({ error: 'Du har ikke nok coins' });
      if (!t.seats.includes(null)) return cb({ error: 'Bordet er fuldt (6 spillere)' });
      u.balance -= buyIn;
      u.tableChips = buyIn;
      saveUsers([u]);
      const p = t.addPlayer(u, socket.id, buyIn);
      cb({ ok: true, code, balance: u.balance });
      attach(t, p);
    });

    socket.on('topup', (amount) => { const c = ctx(); if (c) c.t.topUp(c.p, amount); });

    socket.on('action', (a) => {
      const c = ctx();
      if (!c || !a) return;
      c.t.doAction(c.p.seat, { type: String(a.type), amount: a.amount });
    });

    socket.on('sitout', (v) => { const c = ctx(); if (c) c.t.setSitOut(c.p, !!v); });

    socket.on('chat', (text) => {
      const c = ctx();
      if (!c) return;
      const now = Date.now();
      if (now - lastChat < 400) return;
      lastChat = now;
      const msg = String(text || '').replace(/\s+/g, ' ').trim().slice(0, 200);
      if (!msg) return;
      const m = { id: ++c.t.msgId, kind: 'chat', name: c.p.name, avatar: c.p.avatar, text: msg, t: now };
      c.t.chat.push(m);
      if (c.t.chat.length > 120) c.t.chat.shift();
      io.to(c.t.code).emit('chat', m);
    });

    socket.on('leave', (cb) => {
      const c = ctx();
      if (c) {
        socket.leave(c.t.code);
        socket.data.code = null;
        c.t.leave(c.p);
      }
      if (typeof cb === 'function') cb(publicUser(me()));
    });

    // ---------- vis kort ----------
    socket.on('showCards', () => { const c = ctx(); if (c) c.t.showCards(c.p); });

    // ---------- lær poker ----------
    socket.on('practice:start', (d, cb) => {
      if (typeof cb !== 'function') return;
      const u = me();
      if (!u.nick) return cb({ error: 'Vælg et kaldenavn først' });
      if (seatedAt.has(u.id)) return cb({ error: 'Rejs dig fra dit bord først' });
      const n = Math.max(1, Math.min(5, Math.floor(Number(d && d.bots) || 3)));
      const code = makeCode(tables);
      const t = new Table(code, io, { name: 'Øvebord', stake: 1, minBuy: 2000, maxBuy: 2000, turnSeconds: 60, isPublic: false }, onEmpty, pushList);
      const doneBefore = (u.learn && u.learn.idx) || 0;
      t.practice = {
        stack: 2000, humanHands: 0,
        learn: { idx: doneBefore >= LEARN_MISSIONS.length ? 0 : doneBefore, since: 0, startHands: 0, startChips: 2000 },
      };
      tables.set(code, t);
      t.hostToken = u.id;
      const p = t.addPlayer(u, socket.id, 2000);
      for (const [style, name, avatar] of BOT_LIST.slice(0, n)) t.addBot(style, name, avatar);
      t.system('Velkommen til øvebordet! Du spiller med øvechips – du kan ikke tabe rigtige coins her.', 'info');
      cb({ ok: true, code });
      attach(t, p);
      t.maybeStartNext();
    });

    // ---------- admin ----------
    const admin = (cb) => {
      if (typeof cb !== 'function') return false;
      if (!isAdmin(socket.data.uid)) { cb({ error: 'Kun for admin' }); return false; }
      return true;
    };
    const adminName = () => (me() && me().nick) || 'admin';
    const userRow = (u) => ({
      id: u.id, nick: u.nick, avatar: u.avatar, balance: u.balance, tableChips: u.tableChips || 0,
      lastBonus: u.lastBonus || 0, created: u.created || 0, seatedAt: seatedAt.get(u.id) || null,
      online: (userSockets.get(u.id) || new Set()).size > 0, grad: !!u.grad, learn: u.learn || null,
    });

    socket.on('admin:users', async (cb) => {
      if (!admin(cb)) return;
      try {
        const r = (await kv(['ZREVRANGE', 'poker:lb', 0, -1])) || [];
        const ids = new Set(r.concat([...users.keys()]));
        const rows = [];
        for (const id of ids) { const u = await getUser(id); if (u && u.nick) rows.push(userRow(u)); }
        rows.sort((a, b) => (b.balance + b.tableChips) - (a.balance + a.tableChips));
        cb({ ok: true, rows, online: userSockets.size });
      } catch (e) { cb({ error: 'Kunne ikke hente spillere' }); }
    });

    socket.on('admin:coins', async (d, cb) => {
      if (!admin(cb)) return;
      const u = await getUser(String(d && d.id));
      const delta = Math.trunc(Number(d && d.delta) || 0);
      if (!u || !delta) return cb({ error: 'Ugyldigt beløb' });
      const before = u.balance;
      u.balance = Math.max(0, u.balance + delta);
      saveUsers([u]);
      updateBoard(u);
      notifyUser(u.id, 'balance', u.balance);
      if (delta > 0) notifyUser(u.id, 'toast', `Du har fået ${delta.toLocaleString('da-DK')} kr af en admin 🎁`);
      addAdminLog(adminName(), `${delta > 0 ? 'Gav' : 'Tog'} ${Math.abs(u.balance - before).toLocaleString('da-DK')} kr ${delta > 0 ? 'til' : 'fra'} ${u.nick}`);
      cb({ ok: true, user: userRow(u) });
    });

    socket.on('admin:bonus', async (d, cb) => {
      if (!admin(cb)) return;
      const u = await getUser(String(d && d.id));
      if (!u) return cb({ error: 'Findes ikke' });
      u.lastBonus = 0;
      saveUsers([u]);
      notifyUser(u.id, 'toast', 'Din dagsbonus er klar – hent den i menuen 🎁');
      addAdminLog(adminName(), `Nulstillede bonus for ${u.nick}`);
      cb({ ok: true, user: userRow(u) });
    });

    socket.on('admin:rename', async (d, cb) => {
      if (!admin(cb)) return;
      const u = await getUser(String(d && d.id));
      const nick = cleanName(d && d.nick);
      if (!u) return cb({ error: 'Findes ikke' });
      if (!nick || nick.length < 2) return cb({ error: 'Navnet skal være mindst 2 tegn' });
      if (seatedAt.has(u.id)) return cb({ error: 'Spilleren sidder ved et bord lige nu' });
      if (!u.nick || nick.toLowerCase() !== u.nick.toLowerCase()) {
        const ok = await kv(['SET', 'nick:' + nick.toLowerCase(), u.id, 'NX']);
        if (!ok) { const owner = await kv(['GET', 'nick:' + nick.toLowerCase()]); if (owner !== u.id) return cb({ error: 'Navnet er taget' }); }
        if (u.nick) kvSafe(['DEL', 'nick:' + u.nick.toLowerCase()]);
      }
      const old = u.nick;
      u.nick = nick;
      saveUsers([u]);
      updateBoard(u);
      notifyUser(u.id, 'profile', publicUser(u));
      addAdminLog(adminName(), `Omdøbte ${old} til ${nick}`);
      cb({ ok: true, user: userRow(u) });
    });

    socket.on('admin:tables', (cb) => {
      if (!admin(cb)) return;
      cb({
        ok: true,
        rows: [...tables.values()].map((t) => ({
          ...t.listing(), practice: !!t.practice,
          players: [...t.players.values()].filter((p) => !p.left).map((p) => ({ name: p.name, chips: p.chips, bot: !!p.isBot, online: p.connected })),
        })),
      });
    });

    socket.on('admin:close', (d, cb) => {
      if (!admin(cb)) return;
      const t = tables.get(String(d && d.code));
      if (!t) return cb({ error: 'Bordet findes ikke' });
      for (const p of t.players.values()) if (p.socketId) io.to(p.socketId).emit('kicked', 'Bordet blev lukket af en admin. Dine chips er sat tilbage på din balance.');
      closeTable(t);
      addAdminLog(adminName(), `Lukkede bordet ${t.settings.name} (${t.code})`);
      cb({ ok: true });
    });

    socket.on('admin:announce', (d, cb) => {
      if (!admin(cb)) return;
      const text = String((d && d.text) || '').replace(/\s+/g, ' ').trim().slice(0, 200);
      if (!text) return cb({ error: 'Skriv en besked' });
      io.emit('announce', { text, from: adminName() });
      addAdminLog(adminName(), `Besked til alle: ${text}`);
      cb({ ok: true });
    });

    socket.on('admin:log', async (cb) => {
      if (!admin(cb)) return;
      if (!adminLog) { try { adminLog = JSON.parse((await kv(['GET', 'poker:adminlog'])) || '[]'); } catch (e) { adminLog = []; } }
      cb({ ok: true, rows: adminLog });
    });

    socket.on('disconnect', () => {
      const set = userSockets.get(socket.data.uid);
      if (set) { set.delete(socket.id); if (!set.size) userSockets.delete(socket.data.uid); }
      const t = tables.get(socket.data.code);
      const p = t && t.players.get(socket.data.uid);
      if (!p || p.socketId !== socket.id) return;
      p.connected = false;
      const h = t.hand;
      if (h && h.toAct === p.seat && !h.results) {
        const left = h.deadline - Date.now();
        if (left > 8000) t.setTurn(p.seat, 0);
      }
      t.broadcast();
    });
  });

  if (!USE_KV) console.log('OBS: Ingen database (UPSTASH_*) – coins gemmes kun, til serveren genstarter.');
  if (!GOOGLE_CLIENT_ID) console.log('OBS: GOOGLE_CLIENT_ID mangler – testlogin med navn er slået til.');
  return { app, server, io, tables };
}

if (require.main === module) {
  const { server } = createServer();
  const PORT = process.env.PORT || 3000;
  server.listen(PORT, () => console.log(`Pokerbord kører på http://localhost:${PORT}`));
}

module.exports = { createServer, bestHand, buildPots, eval5, cmpScore, Table };
