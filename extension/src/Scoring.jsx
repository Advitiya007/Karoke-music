import { useEffect } from 'react';
import { RULES as R } from './rules.js';
import { Icon } from './icons.jsx';

const S = ({ title, rows }) => (
  <section className="mt-[10px]"><b className="text-sky-300">{title}</b>
    <ul className="ml-[16px] list-disc text-slate-200">{rows.map((r) => <li key={r}>{r}</li>)}</ul></section>
);

export function Scoring({ last, debug, close }) {
  useEffect(() => {
    const esc = (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); close(); } };
    window.addEventListener('keydown', esc, true);
    return () => window.removeEventListener('keydown', esc, true);
  }, [close]);
  const tiers = [...R.comboTiers].reverse().map(([c, m]) => `x${m} from combo ${c}`).join(', ');
  return (
    <div className="pointer-events-auto absolute inset-0 flex items-center justify-center bg-black/60" onClick={(e) => e.target === e.currentTarget && close()}>
      <div role="dialog" aria-modal="true" aria-label="How scoring works" className="panel max-h-[560px] w-[660px] overflow-y-auto p-[16px]">
        <div className="flex justify-between text-[18px] font-bold"><span><Icon n="help" size={16} /> How Scoring Works</span>
          <button className="chip" onClick={close} aria-label="Close"><Icon n="close" /></button></div>
        <div className="row mt-[8px]"><b>Your last tick:</b> {last
          ? `${last.mode === 'free' ? 'Free-Sing' : 'Reference'} · bleed ${last.corr.toFixed(2)} / ${R.bleedRatio} · anti-cheat ${Math.round(last.mult * 100)}% · delta +${last.delta} · combo ${last.combo} · ${last.status}`
          : 'no data yet'}<div className="text-[11px] text-slate-300">{debug}</div></div>
        <S title="Modes" rows={[
          `Reference Match: your pitch vs. the dominant pitch of the tab audio over the last ${R.lookbackMs} ms, in any octave.`,
          `Within ${R.perfectSemitones} semitone = ${R.perfectPts} pts (Perfect); within ${R.goodSemitones} = ${R.goodPts} pts (Good); within ${R.okSemitones} = ${R.okPts} pts; further off = ${R.floorPts}. With no steady target, your voice is judged alone at x${R.noRefWeight}.`,
          'Free-Sing: up to 7 for pitch stability, +2 for vibrato, up to +1 for dynamic range.',
        ]} />
        <S title="Gates and multipliers (judged about every 25 ms)" rows={[
          `Noise gate: mic RMS below ${R.noiseGate} is Too Quiet. Unclear pitch (clarity below ${R.clarityMin}) scores 0.`,
          `Bleed guard: mic/tab correlation above ${R.bleedRatio} scores 0 if your mic is below RMS ${R.bleedLoudRms}; louder voice scores at x${R.bleedSoftMult}.`,
          `Hum: x${R.humMult}, no combo. Weaker harmonics: x${R.softHumMult}. Pure whistle above ${R.whistleHz} Hz: x0.`,
          `Combo: +1 per scoring frame; ${tiers}. It breaks after ${R.breakAt} miss points (off-key or bleed ${R.miss.offKey}, hum or unclear ${R.miss.humming}, quiet ${R.miss.quiet}).`,
          'Expressive bonus: the vibrato and dynamics part of Free-Sing points, after multipliers. It is already included in pts.',
        ]} />
        <S title="What the numbers mean" rows={[
          `pts: frame points x ${R.pointScale}, after anti-cheat and combo multipliers.`,
          'Accuracy %: average base points x anti-cheat on judged frames, out of 10. Silence, bleed and pauses are left out. Early values swing because few frames are counted.',
          'Pace: projected final score at your current rate, shown after 10 s of play.',
          'PAUSED: no scoring while the video is paused, an ad plays, or you pause scoring (Alt+Shift+M).',
        ]} />
        <S title="Multiplayer and teams" rows={[
          'Sum adds player scores; Avg divides that by the number of players on the team.',
          `The server rejects repeated video timestamps (last ${R.replayMemory}), old rounds, ticks closer than ${R.minTickGapMs} ms and gains above ${R.maxDelta}.`,
          `Combo Shield: 2+ teammates at combo ${R.shieldCombo}+ and one goes off-key: that combo is restored, once per ${R.shieldCooldownMs / 1000} s per team.`,
        ]} />
      </div>
    </div>
  );
}