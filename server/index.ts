// @ts-nocheck
// FeltLab online game server (Supabase Edge Function). The page posts {op, pid, secret, ...}.
import * as E from './engine.mjs';

const URL_ = Deno.env.get('SUPABASE_URL');
const KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
const START_CHIPS = 10000, BONUS = 2500, CLIP_REWARD = 1000, CLIP_CAP = 5;
const CLIPS = { c1: 48, c2: 48, c3: 48, c4: 48, c5: 48, c6: 48 }; // seconds each clip runs
const STAKES = [[5,10],[25,50],[100,200],[500,1000]];
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'content-type, apikey, authorization, x-client-info', 'Access-Control-Allow-Methods': 'POST, OPTIONS' };

const H = { apikey: KEY, Authorization: 'Bearer ' + KEY, 'Content-Type': 'application/json' };
async function rest(path, init = {}) {
  const r = await fetch(`${URL_}/rest/v1/${path}`, { ...init, headers: { ...H, ...(init.headers || {}) } });
  const t = await r.text(); let j = null; try { j = t ? JSON.parse(t) : null; } catch (_) {}
  if (!r.ok) { const e = new Error((j && (j.message || j.code)) || t || r.statusText); e.pg = j; throw e; }
  return j;
}
const rpc = (fn, args) => rest('rpc/' + fn, { method: 'POST', body: JSON.stringify(args) });
const one = async (path) => { const a = await rest(path); return a && a[0]; };

async function sha(s) { const b = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)); return [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join(''); }
function token(n) { const b = new Uint8Array(n); crypto.getRandomValues(b); return [...b].map(x => x.toString(16).padStart(2, '0')).join(''); }
const ALPH = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
function code() { let s = ''; for (let i = 0; i < 6; i++) s += ALPH[E.cryptoInt(ALPH.length)]; return s; }
const cleanName = n => String(n || '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 20);

class Err extends Error { constructor(c) { super(c); this.code = c; } }

async function auth(b) {
  if (!b.pid || !b.secret || !/^[0-9a-f-]{36}$/.test(b.pid)) throw new Err('auth');
  const p = await one(`fl_players?id=eq.${b.pid}&select=id,name,chips,last_bonus,vid_day,vid_count,secret_hash`);
  if (!p || p.secret_hash !== await sha(b.secret)) throw new Err('auth');
  return p;
}
function meOut(p) {
  const today = new Date().toISOString().slice(0, 10);
  const used = p.vid_day === today ? p.vid_count : 0;
  const nb = p.last_bonus ? new Date(p.last_bonus).getTime() + 864e5 : 0;
  return { pid: p.id, name: p.name, chips: Number(p.chips), bonusAt: nb, clipsLeft: CLIP_CAP - used, bonus: BONUS, clipReward: CLIP_REWARD };
}
const countPlayers = S => S.seats.filter(Boolean).length;

async function broadcast(S) {
  try {
    await fetch(`${URL_}/realtime/v1/api/broadcast`, { method: 'POST', headers: H,
      body: JSON.stringify({ messages: [{ topic: 'fl:' + S.code, event: 'state', payload: { state: S, at: Date.now() } }] }) });
  } catch (_) {}
}

// load a table, run fn(S, D, now) -> pays, save with optimistic locking, retry on conflict
async function mutate(codeIn, fn) {
  const c = String(codeIn || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
  for (let attempt = 0; attempt < 8; attempt++) {
    const row = await one(`fl_tables?code=eq.${c}&select=state,ver`);
    if (!row) throw new Err('no_table');
    const S = row.state; const now = Date.now();
    let D = null;
    if (S.hand && !S.hand.done) { const sr = await one(`fl_secrets?code=eq.${c}&hand_no=eq.${S.hand.no}&select=data`); D = sr && sr.data; }
    const before = S.ev;
    const out = fn(S, D, now) || {};
    const pays = out.pays || [];
    if (S.ev === before && !pays.length) return { S, changed: false, extra: out.extra };
    // a finished hand's stat increments go to the lifetime record exactly once, in the same transaction
    let stats = {};
    if (S.hand && S.hand.done && S.hand.delta && !S.hand.deltaSent) { stats = S.hand.delta; S.hand.deltaSent = true; }
    if (out.D) await rest('fl_secrets', { method: 'POST', headers: { Prefer: 'resolution=merge-duplicates' }, body: JSON.stringify({ code: c, hand_no: out.D.no, data: out.D }) });
    let ok;
    try { ok = await rpc('fl_commit', { p_code: c, p_ver: row.ver, p_state: S, p_pays: pays, p_players: countPlayers(S), p_stats: stats }); }
    catch (e) { if (e.pg && e.pg.code === '23514') throw new Err('insufficient_chips'); throw e; }
    if (ok === true) { await broadcast(S); return { S, changed: true, extra: out.extra }; }
    await new Promise(r => setTimeout(r, 30 + Math.random() * 120));
  }
  throw new Err('busy');
}
// after any change, deal the next hand or apply timeouts if they are due
const withTick = f => (S, D, now) => { const a = f(S, D, now) || []; const t = E.tick(S, D, now); return { pays: a.concat(t.pays), D: t.D }; };

const ops = {
  async register(b) {
    const name = cleanName(b.name) || 'Player';
    const secret = token(24);
    const [p] = await rest('fl_players', { method: 'POST', headers: { Prefer: 'return=representation' }, body: JSON.stringify({ name, secret_hash: await sha(secret), chips: START_CHIPS }) });
    return { secret, me: meOut(p) };
  },
  async me(b) { const p = await auth(b); rest(`fl_players?id=eq.${p.id}`, { method: 'PATCH', body: JSON.stringify({ seen_at: new Date().toISOString() }) }).catch(() => {}); return { me: meOut(p) }; },
  async rename(b) { const p = await auth(b); const name = cleanName(b.name); if (!name) throw new Err('bad_name');
    await rest(`fl_players?id=eq.${p.id}`, { method: 'PATCH', body: JSON.stringify({ name }) }); p.name = name; return { me: meOut(p) }; },
  async bonus(b) { const p = await auth(b); const c = await rpc('fl_bonus', { p_pid: p.id, p_amt: BONUS });
    if (c === null || c === undefined || (Array.isArray(c) && !c.length)) throw new Err('bonus_wait');
    const q = await auth(b); return { me: meOut(q), got: BONUS }; },
  async clipStart(b) { const p = await auth(b); if (!CLIPS[b.clip]) throw new Err('bad_clip'); await rpc('fl_vid_start', { p_pid: p.id, p_clip: b.clip }); return { secs: CLIPS[b.clip] }; },
  async clipClaim(b) { const p = await auth(b); if (!CLIPS[b.clip]) throw new Err('bad_clip');
    const r = await rpc('fl_vid_claim', { p_pid: p.id, p_clip: b.clip, p_secs: CLIPS[b.clip] - 3, p_reward: CLIP_REWARD, p_cap: CLIP_CAP });
    if (r.err) throw new Err(r.err); const q = await auth(b); return { me: meOut(q), got: CLIP_REWARD }; },
  async list(b) {
    await auth(b);
    const rows = await rest(`fl_tables?pub=eq.true&players=gt.0&updated_at=gt.${new Date(Date.now() - 3 * 36e5).toISOString()}&select=code,name,sb,bb,seats,players&order=players.desc,updated_at.desc&limit=40`);
    return { tables: rows };
  },
  async create(b) {
    const p = await auth(b);
    const st = STAKES[b.stakes | 0] || STAKES[0]; const seats = [2, 6, 9].includes(b.seats) ? b.seats : 6;
    const name = cleanName(b.name) || `${p.name}'s table`;
    for (let i = 0; i < 5; i++) {
      const c = code();
      const S = E.newTable({ code: c, name, sb: st[0], bb: st[1], seats, minBuy: st[1] * 40, maxBuy: st[1] * 200, pub: b.pub !== false, owner: p.id });
      try { await rest('fl_tables', { method: 'POST', body: JSON.stringify({ code: c, name, pub: S.pub, sb: S.sb, bb: S.bb, seats, players: 0, state: S }) }); return { code: c, state: S }; }
      catch (e) { if (!(e.pg && e.pg.code === '23505')) throw e; }
    }
    throw new Err('busy');
  },
  async state(b) {
    const p = await auth(b);
    const r = await mutate(b.code, withTick(() => []));
    return { state: r.S, cards: await myCards(r.S, p.id) };
  },
  async sit(b) { const p = await auth(b); const r = await mutate(b.code, withTick(S => E.sit(S, p.id, p.name, b.seat | 0, Math.round(b.buy))));
    return { state: r.S, me: meOut(await auth(b)) }; },
  async rebuy(b) { const p = await auth(b); const r = await mutate(b.code, withTick(S => E.rebuy(S, p.id, Math.round(b.amt))));
    return { state: r.S, me: meOut(await auth(b)) }; },
  async sitout(b) { const p = await auth(b); const r = await mutate(b.code, withTick(S => E.setSitOut(S, p.id, !!b.v))); return { state: r.S }; },
  async leave(b) { const p = await auth(b); const r = await mutate(b.code, withTick((S, D, now) => E.leave(S, D, p.id, now)));
    return { state: r.S, me: meOut(await auth(b)) }; },
  async act(b) { const p = await auth(b); const r = await mutate(b.code, withTick((S, D, now) => E.act(S, D, p.id, { type: b.type, to: b.to }, now)));
    return { state: r.S, cards: await myCards(r.S, p.id) }; },
  async tick(b) { const p = await auth(b); const r = await mutate(b.code, withTick(() => []));
    return { state: r.S, cards: await myCards(r.S, p.id) }; },
  // a player's lifetime online stats, for the stats window
  async profile(b) { await auth(b); if (!/^[0-9a-f-]{36}$/.test(String(b.of || ''))) throw new Err('bad_player');
    const p = await one(`fl_players?id=eq.${b.of}&select=id,name,stats`); if (!p) throw new Err('no_player');
    return { player: { pid: p.id, name: p.name, stats: p.stats || {} } }; },
  async cards(b) { const p = await auth(b); const row = await one(`fl_tables?code=eq.${String(b.code||'').toUpperCase().replace(/[^A-Z0-9]/g,'')}&select=state`);
    if (!row) throw new Err('no_table'); return { cards: await myCards(row.state, p.id), no: row.state.hand && row.state.hand.no }; },
};
// your own two cards for the current hand, and nobody else's
async function myCards(S, pid) {
  const H2 = S.hand; if (!H2) return null;
  const s = E.seatOf(S, pid); if (s < 0 || !H2.order.includes(s) || H2.p[s].pid !== pid) return null;
  const sr = await one(`fl_secrets?code=eq.${S.code}&hand_no=eq.${H2.no}&select=data`);
  return sr ? { no: H2.no, seat: s, hole: sr.data.holes[s] } : null;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  const json = (o, st = 200) => new Response(JSON.stringify(o), { status: st, headers: { ...CORS, 'Content-Type': 'application/json' } });
  let b; try { b = await req.json(); } catch (_) { return json({ error: 'bad_request' }, 400); }
  const f = ops[b && b.op]; if (!f) return json({ error: 'bad_op' }, 400);
  try { const out = await f(b); out.now = Date.now(); return json(out); }
  catch (e) {
    const c = e instanceof Err || e instanceof E.GameError ? e.code : 'server';
    if (c === 'server') console.error(b.op, e && e.message);
    return json({ error: c, now: Date.now() }, c === 'auth' ? 401 : c === 'server' ? 500 : 400);
  }
});
