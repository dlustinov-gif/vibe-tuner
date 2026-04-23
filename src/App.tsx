import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { TunerEngine, type TunerStatus } from './audio/TunerEngine';
import {
  frequencyToNote,
  nearestStandardString,
  STANDARD_TUNING,
  type PitchSample,
} from './audio/pitch';
import './App.css';

type Mode = 'chromatic' | 'guitar';

interface DisplayState {
  frequency: number;
  cents: number;
  noteLabel: string;
  octave: number;
  inTune: boolean;
  hasSignal: boolean;
}

const EMPTY_DISPLAY: DisplayState = {
  frequency: 0,
  cents: 0,
  noteLabel: '–',
  octave: 0,
  inTune: false,
  hasSignal: false,
};

const SMOOTHING_ALPHA = 0.25;
const HOLD_MS = 600;
const MIN_CLARITY = 0.78;
const MIN_RMS = 0.01;
const IN_TUNE_CENTS = 5;

export default function App() {
  const [status, setStatus] = useState<TunerStatus>('idle');
  const [error, setError] = useState<string | null>(null);
  const [mode, setMode] = useState<Mode>('chromatic');
  const [display, setDisplay] = useState<DisplayState>(EMPTY_DISPLAY);

  const engineRef = useRef<TunerEngine | null>(null);
  const smoothFreqRef = useRef<number>(0);
  const lastGoodAtRef = useRef<number>(0);
  const lastDisplayRef = useRef<DisplayState>(EMPTY_DISPLAY);
  const rafRef = useRef<number | null>(null);
  const pendingSampleRef = useRef<PitchSample | null>(null);
  const modeRef = useRef<Mode>(mode);

  useEffect(() => { modeRef.current = mode; }, [mode]);

  const tick = useCallback(() => {
    rafRef.current = requestAnimationFrame(tick);
    const sample = pendingSampleRef.current;
    pendingSampleRef.current = null;
    const now = performance.now();

    const valid =
      sample &&
      sample.frequency > 0 &&
      sample.clarity >= MIN_CLARITY &&
      sample.rms >= MIN_RMS;

    if (valid && sample) {
      const prev = smoothFreqRef.current;
      const jumpedOctave =
        prev > 0 && Math.abs(Math.log2(sample.frequency / prev)) > 0.4;
      const next = jumpedOctave || prev === 0
        ? sample.frequency
        : prev + (sample.frequency - prev) * SMOOTHING_ALPHA;
      smoothFreqRef.current = next;
      lastGoodAtRef.current = now;

      let noteLabel: string;
      let octave: number;
      let cents: number;
      if (modeRef.current === 'guitar') {
        const { string, cents: c } = nearestStandardString(next);
        noteLabel = string.label.replace(/\d+$/, '');
        octave = parseInt(string.label.replace(/\D+/g, ''), 10);
        cents = c;
      } else {
        const info = frequencyToNote(next);
        noteLabel = info.name;
        octave = info.octave;
        cents = info.cents;
      }

      const next$: DisplayState = {
        frequency: next,
        cents: Math.max(-50, Math.min(50, cents)),
        noteLabel,
        octave,
        inTune: Math.abs(cents) <= IN_TUNE_CENTS,
        hasSignal: true,
      };
      lastDisplayRef.current = next$;
      setDisplay(next$);
      return;
    }

    if (now - lastGoodAtRef.current < HOLD_MS && lastDisplayRef.current.hasSignal) {
      return;
    }
    if (lastDisplayRef.current.hasSignal) {
      smoothFreqRef.current = 0;
      lastDisplayRef.current = EMPTY_DISPLAY;
      setDisplay(EMPTY_DISPLAY);
    }
  }, []);

  const handleStart = useCallback(async () => {
    setError(null);
    if (!engineRef.current) {
      engineRef.current = new TunerEngine({
        onSample: (s) => { pendingSampleRef.current = s; },
        onStatus: (s, err) => {
          setStatus(s);
          if (s === 'error' && err) setError(err);
        },
      });
    }
    try {
      await engineRef.current.start();
      if (rafRef.current === null) rafRef.current = requestAnimationFrame(tick);
    } catch {
      /* status/error already set by engine */
    }
  }, [tick]);

  const handleStop = useCallback(async () => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    smoothFreqRef.current = 0;
    lastDisplayRef.current = EMPTY_DISPLAY;
    setDisplay(EMPTY_DISPLAY);
    if (engineRef.current) await engineRef.current.stop();
  }, []);

  useEffect(() => () => {
    if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    engineRef.current?.stop();
  }, []);

  const listening = status === 'running' || status === 'starting';
  const activeStringLabel =
    display.hasSignal && mode === 'guitar'
      ? `${display.noteLabel}${display.octave}`
      : null;

  return (
    <div className={`app ${display.inTune ? 'app--in-tune' : ''}`}>
      <div className="bg-aura" aria-hidden />

      <header className="topbar">
        <div className="brand">
          <span className="brand__dot" />
          <span className="brand__name">Vibe&nbsp;Tuner</span>
        </div>
        <ModeSwitch mode={mode} onChange={setMode} />
      </header>

      <main className="stage">
        <ArcMeter display={display} listening={listening} />

        <div className="readout">
          <div className="readout__freq">
            <span className="readout__num">
              {display.hasSignal ? display.frequency.toFixed(2) : '—'}
            </span>
            <span className="readout__unit">Hz</span>
          </div>
          <div className="readout__cents">
            {display.hasSignal
              ? `${display.cents > 0 ? '+' : ''}${display.cents.toFixed(1)}\u00A0¢`
              : listening ? 'Listening for a note…' : 'Ready when you are'}
          </div>
        </div>

        {mode === 'guitar' && (
          <StringRail active={activeStringLabel} />
        )}
      </main>

      <footer className="dock">
        <PrimaryButton
          status={status}
          onStart={handleStart}
          onStop={handleStop}
        />
        <StatusLine status={status} error={error} display={display} />
      </footer>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Components                                                                  */
/* -------------------------------------------------------------------------- */

function ModeSwitch({
  mode, onChange,
}: { mode: Mode; onChange: (m: Mode) => void }) {
  return (
    <div className="modes" role="tablist" aria-label="Tuner mode">
      <div
        className="modes__thumb"
        style={{ transform: `translateX(${mode === 'guitar' ? '100%' : '0%'})` }}
        aria-hidden
      />
      <button
        role="tab"
        aria-selected={mode === 'chromatic'}
        className={`modes__btn ${mode === 'chromatic' ? 'is-active' : ''}`}
        onClick={() => onChange('chromatic')}
      >
        Chromatic
      </button>
      <button
        role="tab"
        aria-selected={mode === 'guitar'}
        className={`modes__btn ${mode === 'guitar' ? 'is-active' : ''}`}
        onClick={() => onChange('guitar')}
      >
        Guitar
      </button>
    </div>
  );
}

function ArcMeter({
  display, listening,
}: { display: DisplayState; listening: boolean }) {
  // viewBox: 320 wide, 200 tall. Arc center (160, 180), radius 140, sweep 180°.
  const cx = 160;
  const cy = 180;
  const r = 140;
  const angleDeg = display.hasSignal ? (display.cents / 50) * 90 : 0;
  const angleRad = (angleDeg - 90) * (Math.PI / 180); // -90° points up
  const tipX = cx + Math.cos(angleRad) * (r - 12);
  const tipY = cy + Math.sin(angleRad) * (r - 12);

  const ticks = useMemo(() => {
    const out: { angle: number; major: boolean; label?: string }[] = [];
    for (let c = -50; c <= 50; c += 5) {
      const major = c % 10 === 0;
      const label = major ? `${c > 0 ? '+' : ''}${c}` : undefined;
      out.push({ angle: (c / 50) * 90, major, label });
    }
    return out;
  }, []);

  const arcPath = describeArc(cx, cy, r, -90, 90);
  const inTuneArc = describeArc(cx, cy, r, -9, 9);

  const stateClass = display.hasSignal
    ? display.inTune
      ? 'arc--in-tune'
      : Math.abs(display.cents) > 25
      ? 'arc--far'
      : 'arc--near'
    : '';

  return (
    <div className={`arc ${stateClass}`}>
      <svg viewBox="0 0 320 200" className="arc__svg" aria-hidden>
        <defs>
          <linearGradient id="trackGrad" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0" stopColor="rgba(255,255,255,0.04)" />
            <stop offset="0.5" stopColor="rgba(255,255,255,0.10)" />
            <stop offset="1" stopColor="rgba(255,255,255,0.04)" />
          </linearGradient>
          <radialGradient id="needleGlow" cx="0.5" cy="0.5" r="0.5">
            <stop offset="0" stopColor="var(--needle)" stopOpacity="0.55" />
            <stop offset="1" stopColor="var(--needle)" stopOpacity="0" />
          </radialGradient>
        </defs>

        <path d={arcPath} className="arc__track" stroke="url(#trackGrad)" />
        <path d={inTuneArc} className="arc__sweet" />

        {ticks.map((t, i) => {
          const a = (t.angle - 90) * (Math.PI / 180);
          const inner = t.major ? r - 16 : r - 9;
          const outer = r - 2;
          const x1 = cx + Math.cos(a) * inner;
          const y1 = cy + Math.sin(a) * inner;
          const x2 = cx + Math.cos(a) * outer;
          const y2 = cy + Math.sin(a) * outer;
          return (
            <line
              key={i}
              x1={x1} y1={y1} x2={x2} y2={y2}
              className={`arc__tick ${t.major ? 'arc__tick--major' : ''} ${t.angle === 0 ? 'arc__tick--zero' : ''}`}
            />
          );
        })}

        {ticks.filter((t) => t.label).map((t) => {
          const a = (t.angle - 90) * (Math.PI / 180);
          const lr = r - 32;
          return (
            <text
              key={`l${t.angle}`}
              x={cx + Math.cos(a) * lr}
              y={cy + Math.sin(a) * lr + 4}
              className="arc__label"
              textAnchor="middle"
            >
              {t.label}
            </text>
          );
        })}

        <circle cx={tipX} cy={tipY} r="22" fill="url(#needleGlow)"
          style={{ opacity: display.hasSignal ? 1 : 0 }} />
        <line
          x1={cx} y1={cy} x2={tipX} y2={tipY}
          className="arc__needle"
          style={{ opacity: display.hasSignal ? 1 : 0.18 }}
        />
        <circle cx={cx} cy={cy} r="9" className="arc__pivot" />
      </svg>

      <div className="note">
        <div className="note__name">
          {display.hasSignal
            ? formatNote(display.noteLabel).head
            : listening ? '—' : '·'}
          <span className="note__sharp">
            {display.hasSignal ? formatNote(display.noteLabel).sharp : ''}
          </span>
        </div>
        <div className="note__octave">
          {display.hasSignal ? display.octave : ''}
        </div>
      </div>
    </div>
  );
}

function formatNote(label: string): { head: string; sharp: string } {
  if (label.endsWith('#')) return { head: label[0], sharp: '♯' };
  return { head: label, sharp: '' };
}

function StringRail({ active }: { active: string | null }) {
  return (
    <div className="rail" role="group" aria-label="Standard tuning">
      {STANDARD_TUNING.map((s) => (
        <div
          key={s.label}
          className={`rail__chip ${active === s.label ? 'is-active' : ''}`}
        >
          <span className="rail__name">{s.label[0]}</span>
          <span className="rail__oct">{s.label.slice(1)}</span>
        </div>
      ))}
    </div>
  );
}

function PrimaryButton({
  status, onStart, onStop,
}: { status: TunerStatus; onStart: () => void; onStop: () => void }) {
  if (status === 'running') {
    return (
      <button className="cta cta--stop" onClick={onStop}>
        <span className="cta__icon" aria-hidden>
          <svg viewBox="0 0 24 24" width="20" height="20">
            <rect x="6" y="6" width="12" height="12" rx="2" fill="currentColor" />
          </svg>
        </span>
        Stop
      </button>
    );
  }
  const starting = status === 'starting';
  return (
    <button
      className="cta cta--start"
      onClick={onStart}
      disabled={starting}
    >
      <span className="cta__icon" aria-hidden>
        <svg viewBox="0 0 24 24" width="20" height="20">
          <path d="M12 3a4 4 0 0 0-4 4v5a4 4 0 0 0 8 0V7a4 4 0 0 0-4-4z" fill="currentColor" />
          <path d="M5 12a7 7 0 0 0 14 0M12 19v3" stroke="currentColor" strokeWidth="2" strokeLinecap="round" fill="none" />
        </svg>
      </span>
      {starting ? 'Starting…' : 'Start tuner'}
    </button>
  );
}

function StatusLine({
  status, error, display,
}: { status: TunerStatus; error: string | null; display: DisplayState }) {
  let text: string;
  let tone: 'muted' | 'warn' | 'error' | 'good' = 'muted';
  if (error) { text = error; tone = 'error'; }
  else if (status === 'idle') text = 'Press start, allow microphone — audio stays on your device.';
  else if (status === 'starting') text = 'Requesting microphone access…';
  else if (!display.hasSignal) { text = 'No signal — pluck a string.'; tone = 'warn'; }
  else if (display.inTune) { text = 'In tune'; tone = 'good'; }
  else text = display.cents < 0 ? 'Tune up ↑' : 'Tune down ↓';

  return <div className={`status status--${tone}`} aria-live="polite">{text}</div>;
}

/* -------------------------------------------------------------------------- */
/* Geometry helpers                                                            */
/* -------------------------------------------------------------------------- */

function polar(cx: number, cy: number, r: number, deg: number) {
  const a = (deg - 90) * (Math.PI / 180);
  return { x: cx + r * Math.cos(a), y: cy + r * Math.sin(a) };
}

function describeArc(
  cx: number, cy: number, r: number, startDeg: number, endDeg: number,
): string {
  const start = polar(cx, cy, r, endDeg);
  const end = polar(cx, cy, r, startDeg);
  const largeArc = endDeg - startDeg <= 180 ? 0 : 1;
  return `M ${start.x} ${start.y} A ${r} ${r} 0 ${largeArc} 0 ${end.x} ${end.y}`;
}
