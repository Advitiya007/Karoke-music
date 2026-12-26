// Single source of truth for scoring: used by offscreen.js, server/index.js and the Scoring modal.
export const RULES = {
  pointScale: 0.05,     // overall score size: a perfect frame = 10 x this
  bleedRatio: 0.45,      // mic/tab correlation above this = speaker bleed
  noiseGate: 0.004,      // mic RMS below this = silence
  clarityMin: 0.8,
  lookbackMs: 400,
  bleedLoudRms: 0.02, bleedSoftMult: 0.6, // louder than this is treated as live voice
  noRefWeight: 0.8, okSemitones: 2, okPts: 3, floorPts: 1,
  perfectSemitones: 0.6, goodSemitones: 1.2, perfectPts: 10, goodPts: 6,
  whistleHz: 900, whistleRatio: 0.1,
  humRatio: 0.008, softHumRatio: 0.06, humMult: 0.15, softHumMult: 0.6,
  comboTiers: [[20, 2], [10, 1.5]], // [combo at least, multiplier]
  breakAt: 8, miss: { offKey: 1, unclear: 0.5, humming: 0.5, quiet: 0.2, bleed: 1 },
  minTickGapMs: 100, maxDelta: 200, replayMemory: 200,
  shieldCombo: 10, shieldCooldownMs: 30000,
};