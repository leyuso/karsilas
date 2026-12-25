/**
 * Lightweight Web Audio API notification chime synthesizer.
 * Requires zero external audio assets and fails silently if autoplay is restricted
 * or the browser does not support Web Audio.
 */

let sharedAudioContext: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctor =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  if (!sharedAudioContext) {
    sharedAudioContext = new Ctor();
  }
  return sharedAudioContext;
}

export function playNotificationChime(variant: 'default' | 'urgent' = 'default'): void {
  try {
    const ctx = getAudioContext();
    if (!ctx) return;

    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => {});
      return;
    }
    if (ctx.state !== 'running') return;

    const now = ctx.currentTime;
    const notes =
      variant === 'urgent'
        ? [
            { freq: 659.25, start: 0, duration: 0.12 },
            { freq: 880, start: 0.13, duration: 0.18 },
          ]
        : [
            { freq: 587.33, start: 0, duration: 0.11 },
            { freq: 880, start: 0.09, duration: 0.2 },
          ];

    for (const note of notes) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(note.freq, now + note.start);

      gain.gain.setValueAtTime(0.0001, now + note.start);
      gain.gain.exponentialRampToValueAtTime(0.08, now + note.start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + note.start + note.duration);

      osc.connect(gain);
      gain.connect(ctx.destination);

      osc.onended = () => {
        try {
          osc.disconnect();
        } catch {
          // ignore disconnect errors
        }
        try {
          gain.disconnect();
        } catch {
          // ignore disconnect errors
        }
      };

      osc.start(now + note.start);
      osc.stop(now + note.start + note.duration + 0.02);
    }
  } catch {
    // Ignore autoplay restrictions or unsupported audio environments
  }
}
