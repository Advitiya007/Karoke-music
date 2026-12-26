import { PitchDetector } from 'pitchy';
import { io } from 'socket.io-client';
import { RULES } from './rules.js';

const SERVER = 'http://localhost:3000';
// ---- Tunables ----
const CONFIG = RULES; // edit values in rules.js
const comboMult = (c) => CONFIG.comboTiers.find(([n]) => c >= n)?.[1] ?? 1;
let chroma = Array(12).fill(0), expressive = 0, passed = false;
function keyName() {
  if (chroma.reduce((a, b) => a + b) < 80) return '…';
  const profiles = { Major: [6.35,2.23,3.48,2.33,4.38,4.09,2.52,5.19,2.39,3.66,2.29,2.88],
    Minor: [6.33,2.68,3.52,5.38,2.6,3.53,2.54,4.75,3.98,2.69,3.34,3.17] };
  let best = -Infinity, name = '…';
  for (const [kind, p] of Object.entries(profiles)) {
    const mean = p.reduce((a, b) => a + b) / 12, norm = Math.hypot(...p.map((v) => v - mean));
    for (let k = 0; k < 12; k++) {
      const s = chroma.reduce((a, v, i) => a + v * (p[(i - k + 12) % 12] - mean), 0) / norm;
      if (s > best) { best = s; name = `${'C C# D Eb E F F# G Ab A Bb B'.split(' ')[k]} ${kind}`; }
    }
  }
  return name;
}
let trail = [], level = 0, corr = 0, latency = null, bleedAt = -1e9, broke = false, bonus = 0, seenAt = 0;
const detector = PitchDetector.forFloat32Array(2048);
let tabId, sr, socket, room, video = { playing: false, t: 0 }, mode = 'reference';
let combo = 0, miss = 0, pending = 0, total = 0, mult = 1, status = 'Ready', board = null, joinError = '';
let refs = [], history = [], levels = [], tabRing = new Float32Array(0);

const send = (data) => chrome.runtime.sendMessage({ to: 'hud', tabId, data });
const rms = (a) => Math.sqrt(a.reduce((s, v) => s + v * v, 0) / a.length);
const midi = (f) => 69 + 12 * Math.log2(f / 440);
const std = (a) => { const m = a.reduce((s, v) => s + v, 0) / a.length;
  return Math.sqrt(a.reduce((s, v) => s + (v - m) ** 2, 0) / a.length); };

let locals = [], activeId = null, roundNo = 0, notice = null, scoring = true;
const say = (text) => { notice = { text, at: Date.now() }; };
const player = (id) => board?.players.find((p) => p.id === id);

function resetRound(keep) {
  combo = miss = pending = expressive = earned = possible = played = bonus = 0;
  if (!keep) total = 0;
  refs = []; history = []; levels = []; trail = []; recent = []; chroma.fill(0);
  mult = 1; broke = false; status = 'Ready';
}

function setSinger(id) {
  if (!id || id === activeId) return;
  activeId = id; resetRound(false);
  combo = player(id)?.combo || 0; // each singer resumes their own combo
}

function control(m) {
  takeControl(m.type);
  if (m.type === 'action') clearTake();
  if (m.type === 'scoring') { scoring = !scoring; pending = 0; say(scoring ? 'Scoring resumed' : 'Scoring paused'); }
  if (m.type === 'action') {
    if (room && socket?.connected) socket.emit('room:action', { type: m.action, keep: m.keep });
    else resetRound(m.keep);
  }
  if (!['add', 'remove', 'next', 'singer'].includes(m.type)) return;
  if (!room || !socket?.connected) return say('Join a room first');
  const mine = [room.playerId, ...locals];
  if (m.type === 'add') socket.emit('player:add', m, (res) => { if (res.ok) locals.push(res.id); else say('Room is full'); });
  if (m.type === 'remove') socket.emit('player:remove', m.playerId);
  if (m.type === 'next') setSinger(mine[(mine.indexOf(activeId) + 1) % mine.length]);
  if (m.type === 'singer' && mine.includes(m.playerId)) setSinger(m.playerId);
}

function removed({ id, name }) {
  say(`${name} was removed from the room`);
  locals = locals.filter((x) => x !== id);
  if (id === room?.playerId) {
    const next = player(locals.shift());
    if (next) room = { ...room, playerId: next.id, name: next.name, teamId: next.teamId };
    else { room = board = null; activeId = null; resetRound(false); return; }
  }
  if (id === activeId) { activeId = null; setSinger(room.playerId); }
}

// ---- Record & playback: memory only, never leaves this document ----
let micStream, rec = null, armed = false, takeUrl = null, takeAudio = null, takeMs = 0, takeBytes = 0, recAt = 0;
const MAX_TAKE_MS = 15 * 60000;
function stopPlayback() { takeAudio?.pause(); takeAudio = null; }
function finishRec() { // keeps the take
  armed = false;
  if (rec && rec.state !== 'inactive') rec.stop();
  rec = null;
}
function clearTake() { // discards it and frees memory
  if (rec) rec.ondataavailable = rec.onstop = null;
  finishRec(); stopPlayback();
  if (takeUrl) URL.revokeObjectURL(takeUrl);
  takeUrl = null; takeMs = takeBytes = 0;
}
function startRec() {
  clearTake(); armed = true;
  const chunks = [], r = new MediaRecorder(micStream, { audioBitsPerSecond: 64000 });
  r.ondataavailable = (e) => { chunks.push(e.data); takeBytes += e.data.size; };
  r.onstop = () => { takeUrl = URL.createObjectURL(new Blob(chunks, { type: r.mimeType })); };
  r.start(1000); rec = r;
}
function syncTake() { // every tick: follow the song
  const now = performance.now(), live = video.playing && now - seenAt < 1000;
  if (rec?.state === 'recording') takeMs += now - recAt;
  recAt = now;
  if (takeAudio && live) stopPlayback(); // never play a take over a live song
  if (!armed) return;
  if ((video.ended && !video.ad && rec) || takeMs >= MAX_TAKE_MS) return finishRec();
  if (!live) { if (rec?.state === 'recording') rec.pause(); }
  else if (!rec) startRec();
  else if (rec.state === 'paused') rec.resume();
}
function takeControl(type) {
  if (type === 'record') { if (armed) finishRec(); else if (micStream) { stopPlayback(); armed = true; rec = null; } }
  if (type === 'takeStop') stopPlayback();
  if (type === 'takePlay' && takeUrl && !armed) {
    if (video.playing) return say('Pause the video to hear your take');
    stopPlayback();
    takeAudio = new Audio(takeUrl);
    takeAudio.onended = () => { takeAudio = null; };
    takeAudio.play().catch(() => say('Playback failed'));
  }
}
addEventListener('pagehide', clearTake);

chrome.runtime.onMessage.addListener((m, sender) => {
  if (m.to !== 'off') return;
  if (m.type === 'start') return void start(m);
  if (sender.tab?.id !== tabId) return;
  if (m.type === 'video') {
    if (video.videoId && m.videoId !== video.videoId) finishRec(); // keep the last take
    if (m.videoId !== video.videoId) resetRound(false);
    video = m; seenAt = performance.now();
  }
  if (m.type === 'mode') mode = m.mode;
  if (m.type === 'peek' && socket) socket.emit('room:peek', m.roomId, (b) => { if (b) board = b; });
  if (m.type === 'join') {
    if (m.room.roomId !== room?.roomId || m.room.playerId !== room?.playerId) { locals = []; activeId = m.room.playerId; }
    room = m.room; join();
  }
  control(m);
});

async function start(m) {
  tabId = m.tabId;
  let needMic = false;
  try {
    const tab = await navigator.mediaDevices.getUserMedia({ audio: {
      mandatory: { chromeMediaSource: 'tab', chromeMediaSourceId: m.streamId } } });
    const ctx = new AudioContext(); sr = ctx.sampleRate;
    const tabSrc = ctx.createMediaStreamSource(tab);
    tabSrc.connect(ctx.destination); // keep YouTube audible
    needMic = true;
    const mic = await navigator.mediaDevices.getUserMedia({ audio: {
      echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
    micStream = mic;
    await ctx.audioWorklet.addModule('pitch-worklet.js');
    const node = new AudioWorkletNode(ctx, 'framer', { numberOfInputs: 2, numberOfOutputs: 0,
      channelCount: 1, channelCountMode: 'explicit' });
    ctx.createMediaStreamSource(mic).connect(node, 0, 0);
    tabSrc.connect(node, 0, 1);
    node.port.onmessage = (e) => score(e.data);
    await ctx.resume();
    tab.getTracks()[0].onended = () =>
      chrome.runtime.sendMessage({ to: 'bg', type: 'fail', tabId, error: 'Capture ended' });
    connect();
    setInterval(tick, 100);
    setInterval(() => { const t = Date.now();
      socket.emit('rtt', () => { latency = Date.now() - t; }); }, 2000);
  } catch (e) {
    chrome.runtime.sendMessage({ to: 'bg', type: 'fail', tabId, error: e.message, mic: needMic && e.name === 'NotAllowedError' });
  }
}

// Peak normalised correlation of the latest mic audio against the last ~250 ms of tab audio.
function bleedCorrelation(mic, tab) {
  const down = (a) => Float32Array.from({ length: a.length >> 3 }, (_, i) => a[i * 8]);
  const hop = Math.round(sr * 0.025 / 8);
  const joined = new Float32Array(Math.min(tabRing.length + hop, Math.round(sr * 0.25 / 8) + 256));
  const fresh = down(tab).slice(-hop);
  joined.set(tabRing.slice(-(joined.length - fresh.length)), 0);
  joined.set(fresh, joined.length - fresh.length);
  tabRing = joined;
  const x = down(mic), xr = rms(x);
  let best = 0;
  for (let lag = 0; lag + x.length <= tabRing.length; lag++) {
    let xy = 0, yy = 0;
    for (let i = 0; i < x.length; i++) {
      const y = tabRing[tabRing.length - x.length - lag + i];
      xy += x[i] * y; yy += y * y;
    }
    if (yy > 1e-6) best = Math.max(best, Math.abs(xy) / (xr * Math.sqrt(yy * x.length) + 1e-9));
  }
  return best;
}

// Goertzel: power at one frequency (Hann windowed)
function power(a, f) {
  const k = 2 * Math.cos(2 * Math.PI * f / sr);
  let p = 0, q = 0;
  for (let i = 0; i < a.length; i++) {
    const s = a[i] * (0.5 - 0.5 * Math.cos(2 * Math.PI * i / a.length)) + k * p - q;
    q = p; p = s;
  }
  return p * p + q * q - k * p * q;
}

// Hums and whistles have weak upper harmonics compared with open-mouth singing.
let recent = [], earned = 0, possible = 0, played = 0;
function antiCheat(a, f0) {
  const p = [0];
  for (let h = 1; h <= 8; h++) p[h] = f0 * h <= 4000 ? power(a, f0 * h) : 0;
  const sum = (x) => x.reduce((t, v) => t + v, 0);
  const low = p[1] + p[2] + 1e-9, upper = sum(p.slice(3)) / low;
  let m = upper < CONFIG.humRatio ? CONFIG.humMult : upper < CONFIG.softHumRatio ? CONFIG.softHumMult : 1;
  if (f0 > CONFIG.whistleHz && sum(p.slice(2, 7)) / (p[1] + 1e-9) < CONFIG.whistleRatio) m = 0;
  recent.push(m); if (recent.length > 8) recent.shift();
  return [...recent].sort((x, y) => x - y)[recent.length >> 1]; // ~200 ms median, no flicker
}

function freeSing(note, level) {
  history.push(note); if (history.length > 40) history.shift();   // ~1 s
  levels.push(20 * Math.log10(level)); if (levels.length > 80) levels.shift();
  const stability = Math.max(0, 1 - std(history.slice(-8)) / 1.5);
  let crossings = 0;
  const mean = history.reduce((s, v) => s + v, 0) / history.length;
  for (let i = 1; i < history.length; i++)
    if ((history[i] - mean) * (history[i - 1] - mean) < 0) crossings++;
  const depth = std(history);
  const vibrato = history.length === 40 && crossings >= 8 && crossings <= 16 && depth > 0.15 && depth < 1;
  const dynamics = Math.min(1, std(levels) / 6);
  bonus = (vibrato ? 2 : 0) + dynamics;
  return 7 * stability + (vibrato ? 2 : 0) + dynamics;
}

let diag = {}, serverBlock = '';
function score({ mic, tab }) {
  const now = performance.now(), tabLevel = rms(tab);
  level = rms(mic);
  corr = bleedCorrelation(mic, tab);
  const [tf, tc] = detector.findPitch(tab, sr);
  if (tc > 0.6 && tf > 70 && tf < 1100 && tabLevel > 0.01) { refs.push({ note: midi(tf), now }); if (video.playing) chroma[Math.round(midi(tf)) % 12]++; }
  refs = refs.filter((r) => now - r.now <= CONFIG.lookbackMs);
  diag = { reason: '', rms: level, bleed: corr, mult, micF0: null, targetF0: null, cents: null };
  if (!scoring || !video.playing || now - seenAt > 1000) { status = 'Paused'; diag.reason = video.ad ? 'ad' : 'paused'; return; }

  played += 0.025;
  let points = 0, penalty = 0, soft = 1;
  const [f0, clarity] = detector.findPitch(mic, sr);
  if (level < CONFIG.noiseGate) { status = 'Too Quiet'; diag.reason = 'quiet'; penalty = CONFIG.miss.quiet; }
  else if (tabLevel > 0.005 && corr > CONFIG.bleedRatio && level < CONFIG.bleedLoudRms) { diag.reason = 'bleed'; bleedAt = now; status = 'Bleed Detected'; penalty = CONFIG.miss.bleed; }
  else if (clarity < CONFIG.clarityMin || f0 < 70 || f0 > 2000) { status = 'Off-Key'; diag.reason = 'unclear'; penalty = CONFIG.miss.unclear; }
  else {
    mult = antiCheat(mic, f0);
    const note = midi(f0);
    if (tabLevel > 0.005 && corr > CONFIG.bleedRatio) soft = CONFIG.bleedSoftMult; // loud voice: reduce, don't zero
    // ignore one-off instrumental peaks: a target must agree with another recent reading
    const stable = refs.filter((r) => refs.some((q) => q !== r && Math.abs(q.note - r.note) < 0.5));
    diag.micF0 = f0; diag.mult = mult * soft;
    if (mode === 'free') points = freeSing(note, level);
    else if (stable.length) {
      let diff = 12;
      for (const r of stable) {
        const d = (((note - r.note) % 12) + 12) % 12, off = Math.min(d, 12 - d);
        if (off < diff) { diff = off; diag.targetF0 = 440 * 2 ** ((r.note - 69) / 12); diag.cents = Math.round((d > 6 ? d - 12 : d) * 100); }
      }
      points = diff <= CONFIG.perfectSemitones ? CONFIG.perfectPts : diff <= CONFIG.goodSemitones ? CONFIG.goodPts
        : diff <= CONFIG.okSemitones ? CONFIG.okPts : CONFIG.floorPts;
      if (diff > CONFIG.okSemitones) diag.reason = 'pitch_miss';
    } else points = freeSing(note, level) * CONFIG.noRefWeight; // no usable target: judge the voice itself
    status = mult <= 0.25 ? 'Humming Detected' : points >= 8 ? 'Perfect' : points >= 5 ? 'Good' : diag.targetF0 || points === 0 ? 'Off-Key' : 'Singing';
    possible += 10; earned += points * mult * soft;
    if (points < CONFIG.okPts) penalty = CONFIG.miss.offKey;
    if (mult <= 0.25) { penalty = CONFIG.miss.humming; diag.reason = 'hum'; }
  }
  if (status === 'Humming Detected') { const g = points * mult * soft * CONFIG.pointScale; pending += g; total += g; miss += penalty;
    if (miss >= CONFIG.breakAt) combo = 0; }
  else {
    if (points >= 5) { combo++; miss = 0; if (mode === 'free') expressive += bonus * CONFIG.pointScale * mult * soft * comboMult(combo); }
    else if ((miss += penalty) >= CONFIG.breakAt) { if (combo >= CONFIG.shieldCombo && status === 'Off-Key') broke = true; combo = 0; }
    const gain = points * mult * soft * CONFIG.pointScale * (points >= 5 ? comboMult(combo) : 1); // partial points count too
    pending += gain; total += gain; }
  if (level >= CONFIG.noiseGate && status !== 'Bleed Detected') passed = true;
  const ref = refs.length && mode !== 'free' ? refs[refs.length - 1].note : null;
  const sung = level >= CONFIG.noiseGate && clarity >= CONFIG.clarityMin && f0 > 70 && f0 < 2000 ? midi(f0) : null;
  trail.push({ r: ref, n: sung, hit: points >= 5, perfect: points >= 8 });
  if (trail.length > 160) trail.shift();
}

function join() {
  if (!socket?.connected || !room) return;
  socket.emit('room:join', { ...room, own: locals }, (res) => { joinError = res.ok ? '' : res.error; if (res.ok) roundNo = res.round; });
}

function connect() {
  socket = io(SERVER, { transports: ['websocket'] });
  socket.on('connect', join);
  socket.on('scoreboard:update', (b) => { board = b; });
  socket.on('room:action', (a) => { clearTake(); roundNo = a.round; resetRound(a.keep);
    say(a.type === 'reset' ? 'Scores reset' : 'New song round'); });
  socket.on('player:removed', removed);
  socket.on('combo:shield', (s) => { combo = Math.max(combo, s.combo); miss = 0; });
}

let ticks = 0;
let lastDelta = 0, prevTotal = 0;
function tick() {
  syncTake();
  const live = video.playing && performance.now() - seenAt < 1000;
  const send200 = ++ticks % 2 === 0;
  if (send200 && socket.connected && room && live) {
    const deltaScore = Math.min(CONFIG.maxDelta, Math.round(pending));
    pending -= deltaScore;
    socket.emit('score_tick', { roomId: room.roomId, playerId: activeId, teamId: player(activeId)?.teamId || room.teamId, round: roundNo,
      deltaScore, combo, antiCheatMult: mult, songTimeMs: Math.round(video.t * 1000), status: broke ? 'Off-Key' : status }, (res) => {
      serverBlock = res?.ok ? '' : res?.reason || '';
      if (serverBlock === 'stale_round' || serverBlock === 'no_room') join(); // resync instead of staying stuck
    });
    broke = false;
  } else if (!live) pending = 0;
  if (send200) { lastDelta = Math.max(0, Math.round(total - prevTotal)); prevTotal = total; }
  const me = room ? player(activeId) : null;
  send({ running: true, diag: { ...diag, delta: lastDelta,
      reason: serverBlock ? (serverBlock === 'ts_rejected' ? 'ts_rejected' : 'server_' + serverBlock) : lastDelta ? '' : diag.reason }, take: { armed, state: rec?.state, ready: !!takeUrl, ms: takeMs, bytes: takeBytes, playing: !!takeAudio }, last: { mode, corr, mult, delta: lastDelta, combo, status }, score: me ? me.score : Math.round(total), mult, mode, level, corr, latency, trail,
    expressive: Math.round(expressive),
    accuracy: possible ? Math.round((100 * earned) / possible) : null, t: video.t, duration: video.duration,
    projected: played > 10 && video.duration ? Math.round((me ? me.score : total) * (1 + Math.max(0, video.duration - video.t) / played)) : null, passed, key: keyName(), teamId: me?.teamId, name: me?.name, activeId, mine: room ? [room.playerId, ...locals] : [], ended: video.ended, scoring,
    notice: notice && Date.now() - notice.at < 4000 ? notice.text : '',
    playerNo: me ? board.players.indexOf(me) + 1 : 1, bleed: performance.now() - bleedAt < 5000, room: me ? room.roomId : null, combo, status, board, joinError,
    online: socket.connected });
}