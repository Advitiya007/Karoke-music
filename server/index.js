import express from 'express';
import { createServer } from 'http';
import { Server } from 'socket.io';
import { RULES } from '../extension/src/rules.js';

const app = express(), http = createServer(app);
const io = new Server(http, { cors: { origin: '*' }, maxHttpBufferSize: 2048 });
const rooms = new Map(); // roomId -> { norm, players: Map, shields: {} }
const TEAMS = [...'ABCDEF'].map((c) => 'Team ' + c);
const ID = /^[a-z0-9-]{1,36}$/i;

const snapshot = (r) => ({
  mode: r.norm ? 'normalized' : 'sum',
  teams: TEAMS.map((teamId) => {
    const p = [...r.players.values()].filter((x) => x.teamId === teamId);
    const sum = p.reduce((s, x) => s + x.score, 0);
    const live = p.filter((x) => x.online && Date.now() - x.last < 1000);
    return { teamId, players: p.length,
      combo: Math.max(0, ...p.map((x) => x.combo)),
      mult: live.length ? live.reduce((s, x) => s + x.mult, 0) / live.length : 1,
      status: live.some((x) => x.status === 'Perfect') ? 'SINGING - PERFECT'
        : live.some((x) => x.status === 'Good') ? 'SINGING - GOOD' : live.length ? 'LIVE' : 'IDLE', score: Math.round(r.norm && p.length ? sum / p.length : sum) };
  }),
  players: [...r.players].map(([id, { seen, last, owner, offAt, ...p }]) => ({ id, ...p })),
  round: r.round,
});

io.on('connection', (socket) => {
  socket.on('rtt', (ack) => typeof ack === 'function' && ack());

  socket.on('room:peek', (id, ack) => typeof ack === 'function' && ack(rooms.has(id) ? snapshot(rooms.get(id)) : null));

  socket.on('room:join', (d, ack) => {
    if (typeof ack !== 'function') return;
    const { roomId, playerId, teamId, spectator, norm } = d || {};
    const name = String(d?.name || '').trim().slice(0, 12) || 'Player';
    if (!ID.test(roomId) || (!spectator && (!ID.test(playerId) || !TEAMS.includes(teamId))))
      return ack({ ok: false, error: 'Invalid room, player or team' });
    release(socket);
    let r = rooms.get(roomId);
    if (!r) {
      if (spectator) return ack({ ok: false, error: 'No such room' });
      rooms.set(roomId, (r = { norm: !!norm, players: new Map(), shields: {}, round: 0 }));
    }
    socket.join(roomId);
    Object.assign(socket.data, { roomId, owned: new Set() });
    if (!spectator) {
      put(r, socket, playerId, teamId, name);
      for (const id of Array.isArray(d.own) ? d.own.slice(0, 24) : []) {
        const p = r.players.get(id);
        if (p && !p.online) { p.online = true; p.owner = socket.id; socket.data.owned.add(id); }
      }
    }
    ack({ ok: true, round: r.round });
    sync(roomId);
  });

  // Members of a room may manage it (local use, no auth). Spectators may not.
  const member = () => (socket.data.owned?.size ? rooms.get(socket.data.roomId) : null);

  socket.on('player:add', (d, ack) => {
    const r = member();
    if (!r || typeof ack !== 'function') return;
    if (!TEAMS.includes(d?.teamId) || r.players.size >= 36) return ack({ ok: false });
    const id = 'c' + Math.random().toString(36).slice(2, 9);
    put(r, socket, id, d.teamId, String(d.name || '').trim().slice(0, 12) || 'Guest');
    ack({ ok: true, id });
    sync(socket.data.roomId);
  });

  socket.on('player:remove', (id) => {
    const r = member(), p = r?.players.get(id), roomId = socket.data.roomId;
    if (!p) return;
    r.players.delete(id);
    const owner = io.sockets.sockets.get(p.owner);
    sync(roomId);
    if (owner?.data.roomId !== roomId) return;
    owner.data.owned.delete(id);
    owner.emit('player:removed', { id, name: p.name });
    if (!owner.data.owned.size) owner.leave(roomId);
  });

  socket.on('room:action', (d) => {
    const r = member();
    if (!r || !['newSong', 'reset'].includes(d?.type)) return;
    const keep = d.type === 'newSong' && !!d.keep;
    r.round++; r.shields = {};
    for (const p of r.players.values()) {
      Object.assign(p, { combo: 0, mult: 1, status: '', seen: [], last: 0, best: 0, ticks: 0, clean: 0 });
      if (!keep) p.score = 0;
    }
    io.to(socket.data.roomId).emit('room:action', { type: d.type, keep, round: r.round });
    sync(socket.data.roomId);
  });

  socket.on('score_tick', (d, ack) => {
    const reply = (reason) => typeof ack === 'function' && ack({ ok: !reason, reason });
    const r = rooms.get(socket.data.roomId);
    const p = socket.data.owned?.has(d?.playerId) ? r?.players.get(d.playerId) : null;
    if (!p || d.roomId !== socket.data.roomId) return reply('no_room');
    if (d.round !== r.round) return reply('stale_round'); // old round = stale
    const now = Date.now();
    const nums = [d.deltaScore, d.combo, d.antiCheatMult, d.songTimeMs];
    if (now - p.last < RULES.minTickGapMs || !nums.every(Number.isFinite)) return reply('rate_limit');              // rate limit
    if (d.deltaScore < 0 || d.deltaScore > RULES.maxDelta || d.combo < 0) return reply('invalid');
    if (d.songTimeMs < Math.max(0, ...p.seen.slice(-1)) - 2000) p.seen = []; // seek back or new video
    if (d.songTimeMs < 0 || d.songTimeMs > 864e5 || p.seen.includes(d.songTimeMs)) return reply('ts_rejected');
    reply(''); // stale/replayed
    p.last = now; p.seen = [...p.seen.slice(1 - RULES.replayMemory), d.songTimeMs];
    p.mult = Math.min(1, Math.max(0, d.antiCheatMult)); p.status = String(d.status).slice(0, 20); p.score += d.deltaScore;
    p.best = Math.max(p.best, d.combo); p.ticks++; p.clean += p.mult;

    // Team Combo Shield: a teammate on a streak saves your broken combo (30 s cooldown)
    const mate = [...r.players.values()].some((x) => x !== p && x.online && x.teamId === p.teamId && x.combo >= RULES.shieldCombo);
    if (p.combo >= RULES.shieldCombo && d.combo < RULES.shieldCombo && d.status === 'Off-Key' && mate && now - (r.shields[p.teamId] || 0) > RULES.shieldCooldownMs) {
      r.shields[p.teamId] = now;
      socket.emit('combo:shield', { combo: p.combo });
    } else p.combo = d.combo;
  });

  socket.on('disconnect', () => release(socket));
});

function put(r, socket, id, teamId, name) {
  const old = r.players.get(id);
  r.players.set(id, { score: 0, best: 0, ticks: 0, clean: 0, seen: [], ...old, teamId, name,
    combo: old?.combo || 0, online: true, owner: socket.id, last: 0, mult: 1, status: '' });
  socket.data.owned.add(id);
}

function release(socket) {
  const r = rooms.get(socket.data.roomId);
  for (const id of socket.data.owned || []) {
    const p = r?.players.get(id);
    if (p?.owner === socket.id) { p.online = false; p.offAt = Date.now(); }
  }
  if (socket.data.roomId) socket.leave(socket.data.roomId);
  socket.data.owned = new Set();
}

const sync = (id) => rooms.has(id) && io.to(id).emit('scoreboard:update', snapshot(rooms.get(id)));

// Every 250 ms: drop players idle for 2 min, delete empty rooms, broadcast.
setInterval(() => {
  for (const [id, r] of rooms) {
    for (const [pid, p] of r.players) if (!p.online && Date.now() - p.offAt > 120000) r.players.delete(pid);
    if (!r.players.size && !io.sockets.adapter.rooms.get(id)) rooms.delete(id);
    else sync(id);
  }
}, 250);

// Spectator view: http://localhost:3000/board?room=abcd
app.get('/board', (req, res) => res.send(`<!doctype html><title>Scoreboard</title>
<style>body{background:#0b0b14;color:#fff;font:16px system-ui;margin:16px}#o{display:grid;gap:12px;grid-template-columns:repeat(auto-fit,minmax(240px,1fr))}
section{border:2px solid #7c3aed;border-radius:12px;padding:12px}p{margin:4px 0;overflow-wrap:anywhere}</style>
<div id="o">Connecting…</div><script src="/socket.io/socket.io.js"></script><script>
const s = io(), roomId = new URLSearchParams(location.search).get('room'), o = document.getElementById('o');
const add = (parent, tag, text) => { const e = parent.appendChild(document.createElement(tag)); e.textContent = text; return e; };
s.on('connect', () => s.emit('room:join', { roomId, spectator: true }, r => { if (!r.ok) o.textContent = r.error; }));
s.on('scoreboard:update', b => { o.textContent = '';
  b.teams.filter(t => t.players).forEach(t => { const c = add(o, 'section', '');
    add(c, 'h2', t.teamId + ': ' + t.score); add(c, 'p', t.players + ' players · x' + t.combo + ' · ' + t.status);
    b.players.filter(p => p.teamId === t.teamId).forEach(p => add(c, 'p', p.name + ' · ' + Math.round(p.score) + ' pts · x' + p.combo + (p.online ? '' : ' (offline)'))); }); });
</script>`));

http.listen(3000, '127.0.0.1', () => console.log('http://localhost:3000'));