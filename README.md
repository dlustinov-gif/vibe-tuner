# Vibe Tuner

A mobile-first **PWA guitar tuner** built with **Vite + React + TypeScript**, the **Web Audio API**, and an **AudioWorklet** running the **YIN** algorithm for monophonic pitch detection. Installable, works offline, no audio leaves your device.

## Features

- Real-time **note**, **frequency (Hz)**, and **cents** readout
- Cents meter from **−50 to +50** with an in-tune zone (±5¢)
- **Modes:** Chromatic and Guitar Standard (E2 A2 D3 G3 B3 E4)
- **Confidence gating** (clarity + RMS), exponential **smoothing**, and a short **hysteresis hold** to keep the UI stable
- Graceful microphone permission and error handling
- **Installable PWA** with offline shell (vite-plugin-pwa / Workbox)
- Audio processing isolated in an **AudioWorklet** off the main thread

## Architecture

```
public/pitch-processor.js   AudioWorklet — YIN pitch detection (audio thread)
src/audio/TunerEngine.ts    Owns AudioContext, mic stream, worklet wiring
src/audio/pitch.ts          Music helpers (Hz ⇄ note, cents, guitar strings)
src/App.tsx                 React UI (mode switch, note display, meter)
```

The UI never touches the Web Audio API directly — it talks to `TunerEngine`, which posts `{frequency, clarity, rms}` samples back to React via `MessagePort`. React buffers the latest sample and renders on `requestAnimationFrame` for smooth, low-jitter motion.

### Pitch detection

`pitch-processor.js` implements YIN per de Cheveigné & Kawahara (2002):

1. Difference function over a 2048-sample frame (hop 1024).
2. Cumulative mean normalised difference.
3. Absolute threshold (0.12), descend to local minimum.
4. Parabolic interpolation around the minimum for sub-sample accuracy.
5. Reject results outside `60–1400 Hz` or with low clarity / RMS.

If the global minimum is acceptable but the threshold isn't crossed, the algorithm falls back to it (robust autocorrelation-style fallback) so weak signals still produce a candidate that the UI can choose to ignore via clarity gating.

## Setup

```bash
npm install
npm run dev
```

Open the printed URL on your phone or laptop. The browser will ask for microphone permission the first time you press **Start tuner**.

> Microphone access requires a **secure context** (HTTPS or `localhost`). `vite dev` serves `localhost` so this works out of the box.

## Build

```bash
npm run build      # type-check + production bundle in ./dist
npm run preview    # serve the production build locally
```

## Deploy (Vercel)

This repo includes a `vercel.json` configured for Vite. To deploy:

```bash
npx vercel        # first run: link / configure
npx vercel --prod # production deploy
```

Or import the GitHub repo from the Vercel dashboard — the framework preset (Vite), build command (`npm run build`), and output directory (`dist`) will be auto-detected.

## Browser support

Requires a browser with `AudioWorklet` and `getUserMedia` support — i.e. recent Chrome, Edge, Firefox, and Safari (iOS 14.5+). Safari requires a user gesture to start the audio context; the **Start tuner** button satisfies this.

## Privacy

Everything runs locally in your browser. No audio is uploaded or stored.

## License

MIT
