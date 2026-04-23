/**
 * AudioWorkletProcessor implementing the YIN algorithm for monophonic
 * pitch detection. Runs entirely on the audio thread; sends the detected
 * fundamental frequency, clarity (1 - aperiodicity) and RMS to the main
 * thread via this.port.postMessage().
 *
 * Reference: de Cheveigne & Kawahara (2002), "YIN, a fundamental frequency
 * estimator for speech and music".
 *
 * Tuned for plucked-string instruments (guitar/bass):
 *  - 4096-sample window so the lowest guitar string (E2 ≈ 82 Hz) gets
 *    enough periods even at 44.1/48 kHz to give YIN a stable estimate.
 *  - Octave-error guard: strong 2nd/3rd harmonics on a guitar can fool
 *    YIN into reporting double the true frequency. We re-check 2× and 3×
 *    the period and prefer the lower fundamental when it's almost as
 *    periodic.
 *  - Slightly more permissive RMS gate so a decaying note isn't cut off
 *    mid-sustain.
 */

const BUFFER_SIZE = 4096;
const HOP_SIZE = 1024;
const YIN_THRESHOLD = 0.15;
const OCTAVE_TOLERANCE = 1.15;
const MIN_FREQ = 60;
const MAX_FREQ = 1400;
const MIN_RMS = 0.0025;

class PitchProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.buffer = new Float32Array(BUFFER_SIZE);
    this.write = 0;
    this.filled = 0;
    this.sinceLast = 0;
  }

  process(inputs) {
    const input = inputs[0];
    if (!input || input.length === 0) return true;
    const channel = input[0];
    if (!channel) return true;

    for (let i = 0; i < channel.length; i++) {
      this.buffer[this.write] = channel[i];
      this.write = (this.write + 1) % BUFFER_SIZE;
      if (this.filled < BUFFER_SIZE) this.filled++;
      this.sinceLast++;
    }

    if (this.filled >= BUFFER_SIZE && this.sinceLast >= HOP_SIZE) {
      this.sinceLast = 0;
      const frame = new Float32Array(BUFFER_SIZE);
      for (let i = 0; i < BUFFER_SIZE; i++) {
        frame[i] = this.buffer[(this.write + i) % BUFFER_SIZE];
      }
      const result = this.detect(frame, sampleRate);
      this.port.postMessage(result);
    }
    return true;
  }

  detect(frame, sr) {
    const N = frame.length;
    let sumSq = 0;
    for (let i = 0; i < N; i++) sumSq += frame[i] * frame[i];
    const rms = Math.sqrt(sumSq / N);

    if (rms < MIN_RMS) {
      return { frequency: -1, clarity: 0, rms };
    }

    const tauMin = Math.max(2, Math.floor(sr / MAX_FREQ));
    const tauMax = Math.min(Math.floor(N / 2), Math.floor(sr / MIN_FREQ));

    const yinBuffer = new Float32Array(tauMax + 1);

    // Step 1+2: difference function and cumulative mean normalised diff.
    for (let tau = 1; tau <= tauMax; tau++) {
      let sum = 0;
      for (let i = 0; i < N - tau; i++) {
        const d = frame[i] - frame[i + tau];
        sum += d * d;
      }
      yinBuffer[tau] = sum;
    }
    yinBuffer[0] = 1;
    let running = 0;
    for (let tau = 1; tau <= tauMax; tau++) {
      running += yinBuffer[tau];
      yinBuffer[tau] = (yinBuffer[tau] * tau) / running;
    }

    // Step 3: absolute threshold.
    let tauEstimate = -1;
    for (let tau = tauMin; tau <= tauMax; tau++) {
      if (yinBuffer[tau] < YIN_THRESHOLD) {
        while (tau + 1 <= tauMax && yinBuffer[tau + 1] < yinBuffer[tau]) tau++;
        tauEstimate = tau;
        break;
      }
    }

    if (tauEstimate === -1) {
      // Fallback: pick the global minimum in the search range.
      let minVal = Infinity;
      let minTau = -1;
      for (let tau = tauMin; tau <= tauMax; tau++) {
        if (yinBuffer[tau] < minVal) {
          minVal = yinBuffer[tau];
          minTau = tau;
        }
      }
      if (minTau === -1 || minVal > 0.6) {
        return { frequency: -1, clarity: 0, rms };
      }
      tauEstimate = minTau;
    }

    // Octave-error guard: a guitar's strong 2nd/3rd harmonic often makes
    // YIN settle on a half/third-period dip. If 2τ or 3τ is also a clear
    // dip (within OCTAVE_TOLERANCE of the chosen one), the real
    // fundamental is the longer period.
    const baseScore = yinBuffer[tauEstimate];
    for (const mult of [2, 3]) {
      const candidate = tauEstimate * mult;
      if (candidate > tauMax) break;
      // Look for the lowest point in a small window around k·τ.
      const lo = Math.max(tauMin, candidate - mult);
      const hi = Math.min(tauMax, candidate + mult);
      let localMin = Infinity;
      let localTau = -1;
      for (let tau = lo; tau <= hi; tau++) {
        if (yinBuffer[tau] < localMin) {
          localMin = yinBuffer[tau];
          localTau = tau;
        }
      }
      if (localTau !== -1 && localMin < YIN_THRESHOLD * OCTAVE_TOLERANCE &&
          localMin < baseScore * OCTAVE_TOLERANCE) {
        tauEstimate = localTau;
      }
    }

    // Step 5: parabolic interpolation around tauEstimate.
    const x0 = tauEstimate > 0 ? tauEstimate - 1 : tauEstimate;
    const x2 = tauEstimate + 1 <= tauMax ? tauEstimate + 1 : tauEstimate;
    let betterTau;
    if (x0 === tauEstimate) {
      betterTau = yinBuffer[tauEstimate] <= yinBuffer[x2] ? tauEstimate : x2;
    } else if (x2 === tauEstimate) {
      betterTau = yinBuffer[tauEstimate] <= yinBuffer[x0] ? tauEstimate : x0;
    } else {
      const s0 = yinBuffer[x0];
      const s1 = yinBuffer[tauEstimate];
      const s2 = yinBuffer[x2];
      const denom = 2 * (2 * s1 - s2 - s0);
      betterTau = denom !== 0 ? tauEstimate + (s2 - s0) / denom : tauEstimate;
    }

    const frequency = sr / betterTau;
    const clarity = Math.max(0, Math.min(1, 1 - yinBuffer[tauEstimate]));

    if (frequency < MIN_FREQ || frequency > MAX_FREQ) {
      return { frequency: -1, clarity: 0, rms };
    }
    return { frequency, clarity, rms };
  }
}

registerProcessor('pitch-processor', PitchProcessor);
