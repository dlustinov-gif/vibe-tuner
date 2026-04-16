export interface PitchSample {
  frequency: number;
  clarity: number;
  rms: number;
}

export interface NoteInfo {
  name: string;
  octave: number;
  midi: number;
  targetFreq: number;
  cents: number;
}

const NOTE_NAMES = [
  'C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B',
] as const;

const A4_FREQ = 440;
const A4_MIDI = 69;

export function frequencyToNote(frequency: number): NoteInfo {
  const midiFloat = 12 * Math.log2(frequency / A4_FREQ) + A4_MIDI;
  const midi = Math.round(midiFloat);
  const cents = (midiFloat - midi) * 100;
  const name = NOTE_NAMES[((midi % 12) + 12) % 12];
  const octave = Math.floor(midi / 12) - 1;
  const targetFreq = A4_FREQ * Math.pow(2, (midi - A4_MIDI) / 12);
  return { name, octave, midi, targetFreq, cents };
}

export interface GuitarString {
  label: string;
  midi: number;
  frequency: number;
}

// Standard tuning E2 A2 D3 G3 B3 E4
export const STANDARD_TUNING: GuitarString[] = [
  { label: 'E2', midi: 40, frequency: 82.4069 },
  { label: 'A2', midi: 45, frequency: 110.0 },
  { label: 'D3', midi: 50, frequency: 146.832 },
  { label: 'G3', midi: 55, frequency: 195.998 },
  { label: 'B3', midi: 59, frequency: 246.942 },
  { label: 'E4', midi: 64, frequency: 329.628 },
];

export function nearestStandardString(frequency: number): {
  string: GuitarString;
  cents: number;
} {
  const midiFloat = 12 * Math.log2(frequency / A4_FREQ) + A4_MIDI;
  let best = STANDARD_TUNING[0];
  let bestDiff = Math.abs(midiFloat - best.midi);
  for (const s of STANDARD_TUNING) {
    const diff = Math.abs(midiFloat - s.midi);
    if (diff < bestDiff) {
      bestDiff = diff;
      best = s;
    }
  }
  const cents = (midiFloat - best.midi) * 100;
  return { string: best, cents };
}
