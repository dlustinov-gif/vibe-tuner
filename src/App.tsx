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
      // Reset smoothing if jump is large (e.g. user changed string).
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

    // Hold last reading briefly to avoid flicker between frames.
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
      // status/error already updated by engine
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

  useEffect(() => {
    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
      engineRef.current?.stop();
    };
  }, []);

  const listening = status === 'running' || status === 'starting';

  return (
    <div className="app">
      <header className="app__header">
        <h1>Vibe Tuner</h1>
        <p className="app__subtitle">
          Web Audio · YIN pitch detection · works offline
        </p>
      </header>

      <div className="mode-switch" role="tablist" aria-label="Tuner mode">
        <button
          role="tab"
          aria-selected={mode === 'chromatic'}
          className={mode === 'chromatic' ? 'mode-switch__btn is-active' : 'mode-switch__btn'}
          onClick={() => setMode('chromatic')}
        >
          Chromatic
        </button>
        <button
          role="tab"
          aria-selected={mode === 'guitar'}
          className={mode === 'guitar' ? 'mode-switch__btn is-active' : 'mode-switch__btn'}
          onClick={() => setMode('guitar')}
        >
          Guitar Standard
        </button>
      </div>

      <main className="tuner">
        <NoteDisplay display={display} running={listening} />
        <CentsMeter display={display} running={listening} />
        <FrequencyReadout display={display} />
        {mode === 'guitar' && <StringHints active={display.noteLabel + display.octave} />}
      </main>

      <div className="controls">
        {status === 'running' ? (
          <button className="btn" onClick={handleStop}>Stop</button>
        ) : (
          <button
            className="btn btn--primary"
            onClick={handleStart}
            disabled={status === 'starting'}
          >
            {status === 'starting' ? 'Starting…' : 'Start tuner'}
          </button>
        )}
      </div>

      <StatusLine status={status} error={error} display={display} />

      <footer className="app__footer">
        <span>Allow microphone access. No audio leaves your device.</span>
      </footer>
    </div>
  );
}

function NoteDisplay({ display, running }: { display: DisplayState; running: boolean }) {
  const showPlaceholder = !display.hasSignal;
  return (
    <div className={`note ${display.inTune ? 'note--in-tune' : ''}`}>
      <div className="note__name">
        {showPlaceholder ? (running ? '—' : '–') : display.noteLabel}
      </div>
      <div className="note__octave">
        {!showPlaceholder ? display.octave : ''}
      </div>
    </div>
  );
}

function CentsMeter({ display, running }: { display: DisplayState; running: boolean }) {
  const pct = useMemo(() => {
    if (!display.hasSignal) return 50;
    return 50 + display.cents;
  }, [display]);

  const ticks = useMemo(() => {
    const out: number[] = [];
    for (let c = -50; c <= 50; c += 10) out.push(c);
    return out;
  }, []);

  return (
    <div className={`meter ${display.inTune ? 'meter--in-tune' : ''}`}>
      <div className="meter__track">
        <div className="meter__zone" />
        {ticks.map((c) => (
          <div
            key={c}
            className={`meter__tick ${c === 0 ? 'meter__tick--zero' : ''}`}
            style={{ left: `${50 + c}%` }}
          >
            {c === 0 || c === -50 || c === 50 ? (
              <span className="meter__label">{c}</span>
            ) : null}
          </div>
        ))}
        <div
          className="meter__needle"
          style={{
            left: `${pct}%`,
            opacity: display.hasSignal ? 1 : 0.25,
          }}
          aria-hidden
        />
      </div>
      <div className="meter__readout" aria-live="polite">
        {display.hasSignal
          ? `${display.cents > 0 ? '+' : ''}${display.cents.toFixed(1)} cents`
          : running
          ? 'Listening…'
          : 'Stopped'}
      </div>
    </div>
  );
}

function FrequencyReadout({ display }: { display: DisplayState }) {
  return (
    <div className="freq">
      {display.hasSignal ? `${display.frequency.toFixed(2)} Hz` : '— Hz'}
    </div>
  );
}

function StringHints({ active }: { active: string }) {
  return (
    <div className="strings">
      {STANDARD_TUNING.map((s) => (
        <div
          key={s.label}
          className={`strings__chip ${active === s.label ? 'is-active' : ''}`}
        >
          {s.label}
        </div>
      ))}
    </div>
  );
}

function StatusLine({
  status, error, display,
}: { status: TunerStatus; error: string | null; display: DisplayState }) {
  if (error) return <div className="status status--error">⚠ {error}</div>;
  if (status === 'idle') return <div className="status">Press Start to begin.</div>;
  if (status === 'starting') return <div className="status">Requesting microphone…</div>;
  if (!display.hasSignal) return <div className="status">No signal — play a note.</div>;
  return <div className="status">Listening</div>;
}
