import { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import css from './hud.css?inline';
import { mount } from './mount.js';
import { Icon } from './icons.jsx';
import { Scoring } from './Scoring.jsx';
import { RULES } from './rules.js';

const msg = (m) => { try { chrome.runtime.sendMessage({ to: 'off', ...m })?.catch(() => {}); } catch {} };
const card = 'bar p-[8px]';
const field = 'field';

function Drag({ at, scale, skin = card, children }) {
  const [p, setP] = useState({ x: 0, y: 0 });
  const d = useRef(null);
  return (
    <div className={`absolute ${at}`} style={{ translate: `${p.x}px ${p.y}px` }}>
      <div className={`pointer-events-auto cursor-move touch-none select-none ${skin}`}
        onPointerDown={(e) => { if (e.target.closest('button,input,label,[data-scroll]')) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          d.current = { x: e.clientX / scale - p.x, y: e.clientY / scale - p.y }; }}
        onPointerMove={(e) => d.current && setP({ x: e.clientX / scale - d.current.x, y: e.clientY / scale - d.current.y })}
        onPointerUp={() => (d.current = null)}>{children}</div>
    </div>
  );
}

const multOf = (c) => (c >= 20 ? '2.0x' : c >= 10 ? '1.5x' : '1.0x');
const stat = (label, value, color) => (
  <div className="text-center"><div className="text-[11px] text-zinc-300">{label}</div>
    <div className={`text-[24px] font-bold leading-none ${color}`}>{value}</div></div>
);

const COLORS = ['#38bdf8', '#f87171', '#4ade80', '#facc15', '#c084fc', '#fb923c'];
const teamColor = (id) => COLORS[id.charCodeAt(5) - 65];

function Team({ t, top, members }) {
  const color = teamColor(t.teamId);
  return (
    <div className="glass mb-[6px] w-[270px] border-l-[6px] px-[10px] py-[5px]" style={{ borderColor: color }}>
      <div className="flex items-baseline justify-between"><b style={{ color }}>{t.teamId.toUpperCase()}</b>
        <b className="text-[22px]">{t.score.toLocaleString()}</b></div>
      <div className="h-[5px] rounded bg-black/50"><div className="h-full rounded" style={{ background: color, width: `${(100 * t.score) / top}%` }} /></div>
      <div className="text-[11px]">x{t.combo} combo · {multOf(t.combo)} · {t.status}</div>
      <div className="mt-[3px] flex flex-wrap gap-[4px]">
        {members.map((p) => <span key={p.id} className={`flex items-center gap-[3px] text-[11px] ${p.online ? '' : 'opacity-40'}`}>
          <i className="flex h-[16px] w-[16px] items-center justify-center rounded-full font-bold not-italic text-black" style={{ background: color }}>{p.name[0].toUpperCase()}</i>
          {p.name} x{p.combo}</span>)}
      </div>
    </div>
  );
}

// Scrolling ribbon: history left of the playhead. No upcoming notes exist to draw.
function Ribbon({ trail = [], songKey }) {
  const W = 582, H = 60, head = 436, step = head / 160;
  const x = (i) => head - (trail.length - 1 - i) * step;
  const y = (n) => 52 - (((n % 12) + 12) % 12) * 4;
  const bars = [];
  let line = '', pen = null, dot = null, hits = 0, both = 0, mark = null;
  trail.forEach((p, i) => {
    if (p.r != null) {
      const note = Math.round(p.r), b = bars[bars.length - 1];
      if (b && b.note === note && b.end === i - 1) b.end = i; else bars.push({ note, start: i, end: i });
    }
    if (p.n == null) { pen = null; return; }
    const py = y(p.r == null ? p.n : p.r + ((((p.n - p.r) % 12) + 18) % 12) - 6);
    line += `${pen != null && Math.abs(py - pen) < 20 ? 'L' : 'M'}${x(i)} ${py} `;
    pen = py; dot = { x: x(i), y: py, i };
    if (p.r != null) { both++; if (p.hit) hits++; }
    if (p.hit) mark = { x: x(i), text: p.perfect ? 'PERFECT' : 'HIT', color: p.perfect ? '#fde047' : '#67e8f9', i };
  });
  return (<>
    <div className="relative flex rounded-[8px] border-2 border-cyan-200/50 bg-slate-900/80">
      <div className="flex w-[56px] items-center justify-center border-r border-white/30 text-[30px]"><Icon n="note" size={26} /></div>
      <svg width={W} height={H}>
        {[15, 30, 45].map((g) => <line key={g} x1="0" x2={W} y1={g} y2={g} stroke="#ffffff22" />)}
        {bars.filter((b) => b.end - b.start > 2).map((b) => <rect key={b.start} x={x(b.start)} y={y(b.note) - 5}
          width={(b.end - b.start + 1) * step} height="10" rx="5" fill="#2563eb99" stroke="#7dd3fc" />)}
        <path d={line} fill="none" stroke="#5eead4" strokeWidth="2.5" />
        <line x1={head} x2={head} y1="0" y2={H} stroke="#67e8f9" strokeWidth="2" />
        {dot && dot.i > trail.length - 4 && <circle cx={dot.x} cy={dot.y} r="6" fill="#fff" stroke="#22d3ee" strokeWidth="4" />}
      </svg>
      {mark && mark.i > trail.length - 30 && <b className="absolute -top-[20px]" style={{ left: 56 + mark.x - 24, color: mark.color }}>{mark.text}</b>}
    </div>
    <div className="ml-[60px] mt-[3px] w-fit rounded bg-black/70 px-[8px] text-zinc-200"><Icon n="note" /> Key: {songKey} · Pitch Match: {both ? Math.round((100 * hits) / both) : 0}%</div>
  </>);
}

function Panel({ s, tab, close, send, openHelp }) {
  const [name, setName] = useState('');
  const [team, setTeam] = useState('Team A');
  const act = (action, keep) => { send({ type: 'action', action, keep }); close(); };
  return (
    <div data-scroll className="panel max-h-[240px] w-[420px] overflow-y-auto p-[10px]">
      <div className="flex justify-between"><b>{{ song: 'New Song', reset: 'Reset everything?', add: 'Add local player', roster: 'Roster' }[tab]}</b><button onClick={close} aria-label="Close"><Icon n="close" /></button></div>
      {tab === 'roster' && <button className="chip mb-[4px] mt-[6px]" onClick={openHelp}><Icon n="help" /> How scoring works</button>}
      {tab === 'song' && <div className="mt-[6px] flex gap-[6px]">
        <button className="chip" onClick={() => act('newSong', true)}>Keep match totals</button>
        <button className="chip" onClick={() => act('newSong', false)}>Start fresh</button></div>}
      {tab === 'reset' && <button className="chip chip-danger mt-[6px]" onClick={() => act('reset')}>Yes, zero all scores and combos</button>}
      {tab === 'add' && <div className="mt-[6px] flex flex-wrap gap-[4px]">
        <input className={`${field} w-full`} placeholder="Player name" maxLength={12} value={name} onChange={(e) => setName(e.target.value)} />
        {[...'ABCDEF'].map((c) => <button key={c} className="chip" style={{ borderColor: teamColor(`Team ${c}`), background: team === `Team ${c}` ? teamColor(`Team ${c}`) + '66' : 'transparent' }} onClick={() => setTeam(`Team ${c}`)}>{c}</button>)}
        <button className="chip chip-go ml-auto" onClick={() => { send({ type: 'add', name, teamId: team }); setName(''); }}>Add</button>
        {!s.room && <div>Join a room first.</div>}</div>}
      {tab === 'roster' && (s.room ? s.board.players.map((p) => <div key={p.id} className="row mt-[4px] flex items-center gap-[6px]">
        <b style={{ color: teamColor(p.teamId) }}>{p.teamId.slice(5)}</b>
        <span className="flex-1">{p.name}{p.id === s.activeId && <> <Icon n="mic" /></>}{!p.online && ' (offline)'} · {Math.round(p.score)}</span>
        {s.mine.includes(p.id) && <button className="chip" onClick={() => send({ type: 'singer', playerId: p.id })}>Sing</button>}
        <button className="chip chip-danger" onClick={() => send({ type: 'remove', playerId: p.id })}>Remove</button>
      </div>) : <div>Join a room first.</div>)}
    </div>
  );
}

function Take({ take: t }) {
  if (!t) return null;
  const sec = Math.floor(t.ms / 1000);
  const state = !t.armed ? (t.ready ? 'Take ready' : 'No take') : t.state === 'recording' ? 'Recording' : t.state === 'paused' ? 'Paused' : 'Starts with the song';
  return (
    <div className="flex items-center justify-center gap-[6px] whitespace-nowrap text-[12px]">
      <button className={`chip ${t.armed ? 'chip-danger' : ''}`} aria-pressed={t.armed} onClick={() => msg({ type: 'record' })}><Icon n={t.armed ? 'stop' : 'record'} /> {t.armed ? 'Finish take' : 'Record'}</button>
      {t.ready && !t.armed && <button className="chip chip-go" onClick={() => msg({ type: t.playing ? 'takeStop' : 'takePlay' })}><Icon n={t.playing ? 'stop' : 'play'} /> {t.playing ? 'Stop' : 'Play My Take'}</button>}
      <span>{state}{sec > 0 && ` · ${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')} · ${Math.round(t.bytes / 1024)} KB`}</span>
    </div>
  );
}

function Recap({ s }) {
  const p = s.room ? s.board.players.filter((x) => x.ticks) : [];
  const best = (f) => p.reduce((a, b) => (f(b) > f(a) ? b : a), p[0]);
  return (
    <div className="panel absolute left-1/2 top-[300px] -translate-x-1/2 px-[24px] py-[12px] text-center text-[16px]">
      <b className="text-[22px] text-yellow-300"><Icon n="trophy" size={20} /> Song Recap</b>
      <div className="my-[6px]"><Take take={s.take} /></div>
      {p.length ? <>
        <div>MVP: {best((x) => x.score).name}</div>
        <div>Highest combo: {best((x) => x.best).name} (x{best((x) => x.best).best})</div>
        <div>Cleanest voice: {best((x) => x.clean / x.ticks).name}</div>
      </> : <div>{s.score.toLocaleString()} pts · Accuracy {s.accuracy ?? '–'}%</div>}
    </div>
  );
}

const BLOCK = { quiet: 'Noise Gate', unclear: 'No Clear Pitch', pitch_miss: 'Octave/Pitch Miss', hum: 'Humming', paused: 'Paused', ad: 'Ad playing', ts_rejected: 'Timestamp Rejected' };
const blocker = (d) => d?.reason && `Blocked: ${d.reason === 'bleed' ? `Bleed (${d.bleed.toFixed(2)} > ${RULES.bleedRatio})` : BLOCK[d.reason] || d.reason}`;
const num = (v, p = 0) => (v == null ? '–' : v.toFixed(p));
const debugLine = (d) => d ? `micF0 ${num(d.micF0)} · targetF0 ${num(d.targetF0)} · cents ${num(d.cents)} · rms ${num(d.rms, 3)} · bleed ${num(d.bleed, 2)} · antiCheat ${num(d.mult, 2)} · delta ${d.delta}` : '';

function Hud() {
  const [help, setHelp] = useState(false);
  const closeHelp = useRef(() => setHelp(false)).current;
  const [panel, setPanel] = useState(null);
  const [copied, setCopied] = useState(false);
  const [s, setS] = useState({});
  const [box, setBox] = useState(null);
  const [on, setOn] = useState(true);
  const [teams, setTeams] = useState(true);
  const [check, setCheck] = useState(false);
  const [mode, setMode] = useState('reference');
  const [form, setForm] = useState({ roomId: '', teamId: 'Team A', norm: false, name: '' });
  const [count, setCount] = useState(4);
  const room = useRef(null), was = useRef(false), modeRef = useRef(mode);
  modeRef.current = mode;

  useEffect(() => {
    chrome.storage.local.get('form').then((r) => r.form && setForm(r.form));
    const onMsg = (d, _s, reply) => {
      setS(d); reply(true);
      if (d.running && !d.room && d.notice?.includes('removed')) room.current = null;
      if (d.running && !was.current) { setOn(true); msg({ type: 'mode', mode: modeRef.current });
        if (room.current) msg({ type: 'join', room: room.current }); }
      was.current = d.running;
    };
    chrome.runtime.onMessage.addListener(onMsg);
    const id = setInterval(() => {
      const v = location.pathname === '/watch' && document.querySelector('video.html5-main-video');
      const r = v && v.closest('.html5-video-player')?.getBoundingClientRect();
      setBox(r ? { left: r.left, top: r.top, width: Math.min(r.width, document.documentElement.clientWidth - r.left), height: Math.min(r.height, window.innerHeight - r.top) } : null);
      if (was.current) msg({ type: 'video', videoId: new URLSearchParams(location.search).get('v'),
        t: v ? v.currentTime : 0, ended: !!v && v.ended, ad: !!document.querySelector('.html5-video-player.ad-showing, .html5-video-player.ad-interrupting'), duration: v && Number.isFinite(v.duration) ? v.duration : 0,
        playing: !!v && !v.paused && !v.ended && !document.querySelector('.html5-video-player.ad-showing, .html5-video-player.ad-interrupting') });
    }, 100);
    const keys = (e) => {
      const type = { KeyN: 'next', KeyM: 'scoring' }[e.code];
      if (!e.altKey || !e.shiftKey || !was.current || (!type && e.code !== 'KeyH')) return;
      e.preventDefault(); e.stopImmediatePropagation();
      if (type) msg({ type }); else setOn((v) => !v);
    };
    window.addEventListener('keydown', keys, true);
    return () => { window.removeEventListener('keydown', keys, true); clearInterval(id); chrome.runtime.onMessage.removeListener(onMsg); };
  }, []);

  const join = async () => {
    const next = { ...form, roomId: form.roomId || Math.random().toString(36).slice(2, 6) };
    setForm(next);
    const { playerId = crypto.randomUUID().slice(0, 8) } = await chrome.storage.local.get('playerId');
    await chrome.storage.local.set({ playerId, form: next });
    room.current = { ...next, playerId };
    msg({ type: 'join', room: room.current });
  };
  useEffect(() => { // once a second while Sound Check is open
    if (!check) return;
    const id = setInterval(() => console.debug('[karaoke]', debugLine(diagRef.current)), 1000);
    return () => clearInterval(id);
  }, [check]);
  const diagRef = useRef(null);
  diagRef.current = s.diag;
  if (!box || (!s.running && !s.error) || (s.running && s.score == null)) return null;

  const scale = box.width / 1206 || 1;
  const all = s.board?.teams || [];
  const list = all.filter((t) => t.players);
  const chips = Math.max(count, ...all.map((t, i) => (t.players ? i + 1 : 0)));
  const time = (x = 0) => `${Math.floor(x / 60)}:${String(Math.floor(x % 60)).padStart(2, '0')}`;
  const top = Math.max(1, ...list.map((t) => t.score));
  const toggleMode = () => { const m = mode === 'free' ? 'reference' : 'free'; setMode(m); msg({ type: 'mode', mode: m }); };
  const link = 'font-bold text-emerald-400';
  return (
    <div className="hud pointer-events-none fixed overflow-hidden font-sans text-[12px] text-white" style={box}>
      <div className="relative origin-top-left" style={{ width: 1206, height: box.height / scale, transform: `scale(${scale})` }}>
        {!s.running ? <div className={`${card} absolute left-[12px] top-[12px]`}>{s.error}</div> : <>
          {s.ended && <Recap s={s} />}
          {on && !s.ended && <div className="bar absolute bottom-[50px] left-1/2 -translate-x-1/2 px-[10px] py-[4px]"><Take take={s.take} /></div>}
          {on && <>
            <Drag scale={scale} at="left-1/2 top-0 -translate-x-1/2" skin="bar bar-top px-[14px] py-[7px] whitespace-nowrap">
              <Icon n="mic" /> Karaoke Engine {s.online ? 'Connected' : 'Offline'} • <button onClick={toggleMode}>Mode: {mode === 'free' ? 'Free-Sing' : 'Reference Match'} <Icon n="swap" /></button> • Latency: {s.latency ?? '–'}ms • <Icon n="headphones" /> {s.bleed ? 'Speaker Bleed' : 'No Bleed Detected'}
              <div className="mt-[4px] flex justify-center gap-[6px]">
                {[['song', <><Icon n="next" /> New Song</>], ['reset', <><Icon n="reset" /> Reset</>], ['add', <><Icon n="plus" /> Player</>], ['roster', <><Icon n="users" /> Roster</>], ['room', <><Icon n="home" /> {s.room ? `#${s.room.toUpperCase()}` : 'Join Room'}</>]].map(([k, label]) =>
                  <button key={k} className="chip" onClick={() => setPanel(panel === k ? null : k)}>{label}</button>)}
                <button className="chip" onClick={() => setHelp(true)}><Icon n="help" /> Scoring</button>
                {s.room && <button className="chip" onClick={() => navigator.clipboard.writeText(`http://localhost:3000/board?room=${s.room}`).then(() => setCopied(true))}><Icon n={copied ? 'check' : 'link'} /> {copied ? 'Copied' : 'Board link'}</button>}
              </div>
              {s.notice && <div className="text-center text-yellow-300">{s.notice}</div>}
            </Drag>
            {teams && <>
              <Drag scale={scale} at="left-[20px] top-[22px]" skin="">
                {s.room && <>
                  <div data-scroll className="pointer-events-auto overflow-y-auto" style={{ maxHeight: box.height / scale - 140 }}>
                    {list.map((t) => <Team key={t.teamId} t={t} top={top} members={s.board.players.filter((p) => p.teamId === t.teamId)} />)}
                  </div></>}
              </Drag>
              {panel && panel !== 'room' && <Drag scale={scale} at="left-[393px] top-[86px]" skin=""><Panel s={s} tab={panel} close={() => setPanel(null)} send={msg} openHelp={() => setHelp(true)} /></Drag>}
              {(panel === 'room' || (!s.room && !panel)) && <Drag scale={scale} at="left-[370px] top-[86px]" skin="glass w-[465px] p-[8px]">
                <div className="flex items-center gap-[6px]">
                  <input className={`${field} w-[110px]`} placeholder="Room code" maxLength={8} value={form.roomId}
                    onChange={(e) => { const roomId = e.target.value.toLowerCase(); setForm({ ...form, roomId }); msg({ type: 'peek', roomId }); }} />
                  <input className={`${field} w-[110px]`} placeholder="Your name" maxLength={12} value={form.name || ''}
                    onChange={(e) => setForm({ ...form, name: e.target.value })} />
                  {[false, true].map((norm) => <button key={String(norm)} className={`${field} ${form.norm === norm ? '!bg-violet-600' : ''}`}
                    onClick={() => setForm({ ...form, norm })}>{norm ? 'Avg' : 'Sum'}</button>)}
                  <button className="ml-auto rounded bg-emerald-600 px-[12px] py-[3px] font-bold" onClick={join}>Join</button>
                </div>
                <div className="mt-[6px] flex flex-wrap gap-[4px]">
                  {[...'ABCDEF'].slice(0, chips).map((c) => { const id = `Team ${c}`, on = form.teamId === id;
                    return <button key={c} className="chip" style={{ borderColor: teamColor(id), background: on ? teamColor(id) : 'transparent', color: on ? '#000' : '#fff' }}
                      onClick={() => setForm({ ...form, teamId: id })}>{id} · {all.find((t) => t.teamId === id)?.players ?? 0}</button>; })}
                  {chips < 6 && <button className="chip" onClick={() => setCount(chips + 1)}>+ Team</button>}
                </div>
                <div className="text-[11px] text-zinc-300">{s.joinError || (s.room ? `Scoring: ${s.board.mode}. Set when the room is created.` : 'Sum/Avg applies to new rooms.')}</div>
              </Drag>}
            </>}
            <Drag scale={scale} at="right-[12px] top-[22px]" skin="text-right">
              <div className="flex items-center justify-end gap-[12px] bg-gradient-to-l from-blue-950/90 to-transparent p-[10px]">
                <div><b className="text-[14px] text-sky-300">{s.room && s.name ? <><Icon n="mic" /> NOW SINGING: {s.name.toUpperCase()} - {s.teamId.toUpperCase()}</> : 'YOU (PLAYER 1)'}</b>
                  <div className="text-[50px] font-bold leading-none text-sky-400">{s.score.toLocaleString()}<span className="text-[24px]"> pts</span></div></div>
                <div className="flex h-[72px] w-[72px] flex-col items-center justify-center rounded-full border-4 border-sky-400">
                  <b className="text-[24px] leading-none text-sky-300">x{s.combo}</b>COMBO</div>
              </div>
              <div className="px-[10px]">Accuracy <b className="text-[18px]">{s.accuracy ?? '–'}%</b> · {time(s.t)} / {time(s.duration)}{s.projected != null && ` · pace ~${s.projected.toLocaleString()}`}</div>
              {blocker(s.diag) && <div className="px-[10px] font-bold text-orange-300">{blocker(s.diag)}</div>}
              <div className="px-[10px]">Live Judgment <b className="text-[22px] uppercase text-yellow-300">{s.status === 'Perfect' ? <><Icon n="star" size={16} /> PERFECT!</> : s.status}</b></div>
              <span className={`${card} mt-[4px] inline-block`}><Icon n="mic" /> Mic: {(s.level || 0) >= RULES.noiseGate ? 'Good' : 'Quiet'} • Anti-Cheat: {Math.round((s.mult ?? 1) * 100)}%{s.mult === 1 && ' (No Hum)'} • Expressive Bonus <b className="text-emerald-400">+{s.expressive}</b></span>
            </Drag>
            <Drag scale={scale} at="left-[296px] top-[218px]" skin=""><Ribbon trail={s.trail} songKey={s.key} /></Drag>
          </>}
          <div className="pointer-events-auto absolute bottom-[8px] left-1/2 flex -translate-x-1/2 gap-[10px] whitespace-nowrap bar px-[14px] py-[5px]">
            <button onClick={() => setOn(!on)}>Karaoke HUD: <span className={link}>{on ? 'ON' : 'OFF'}</span></button>|
            <button onClick={() => setTeams(!teams)}>Teams Mode: <span className={link}>{teams ? 'Active' : 'Hidden'}</span></button>|
            <button onClick={() => setCheck(!check)}>Sound Check: <span className={link}>{s.passed ? 'Passed' : 'Sing to test'}</span></button>
            {check && <span>Mic {Math.round((s.level || 0) * 500)}% · Bleed {(s.corr || 0).toFixed(2)}</span>}
          </div>
          {check && <div className="bar absolute bottom-[90px] left-1/2 -translate-x-1/2 whitespace-nowrap px-[10px] py-[3px] text-[11px]">{debugLine(s.diag)}</div>}
          {help && <Scoring debug={`${blocker(s.diag) || 'Not blocked'} · ${debugLine(s.diag)}`} last={s.last} close={closeHelp} />}
        </>}
      </div>
    </div>
  );
}

createRoot(mount(css)).render(<Hud />);