// A tiny string-ish synth for the Fretboard tool. Press = noteOn (a plucked
// attack that slowly fades like a string while held), release = noteOff (rings
// on briefly, then fades). Built from oscillators at play time — nothing to
// download. One shared AudioContext, created lazily on the first press (browsers
// only allow audio to start from a user gesture).

const midiToHz = (midi: number) => 440 * Math.pow(2, (midi - 69) / 12);

/** Peak level of one note. Several can ring at once, so keep headroom. */
const PEAK = 0.35;
/** How quickly a held note fades (time constant, s) — a string never sustains forever. */
const HOLD_FADE_S = 1.6;
/** Time constant of the fade after release — the note rings "slightly longer"
 *  than the press (~0.6 s until near-silent). */
const RELEASE_S = 0.18;
/** Below this the fundamental is too low for phone speakers, so add an octave. */
const LOW_MIDI = 45;

type Voice = { gain: GainNode; oscs: OscillatorNode[] };

export class FretboardSynth {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private voices = new Map<string | number, Voice>();
  /** Notes scheduled with playAt(), so stopScheduled() can cut them off. */
  private scheduled = new Set<Voice>();
  /** True when the context belongs to someone else (the drill's metronome). */
  private readonly shared: boolean;

  /**
   * Pass an AudioContext to play on someone else's clock (the scale drill uses
   * the metronome's, so notes land exactly on the click). Without one, the synth
   * makes its own on the first press.
   */
  constructor(ctx?: AudioContext) {
    this.shared = !!ctx;
    if (ctx) this.attach(ctx);
  }

  private attach(ctx: AudioContext): void {
    this.ctx = ctx;
    this.master = ctx.createGain();
    this.master.gain.value = 0.8;
    this.master.connect(ctx.destination);
  }

  private ensure(): AudioContext {
    if (!this.ctx) this.attach(new AudioContext());
    if (this.ctx!.state === 'suspended') void this.ctx!.resume();
    return this.ctx!;
  }

  /** Build a plucked voice that starts at audio time `t`. */
  private voice(ctx: AudioContext, midi: number, t: number, level = 1): Voice {
    const f = midiToHz(midi);
    const peak = PEAK * level;

    const gain = ctx.createGain();
    gain.gain.value = 0;
    gain.gain.setValueAtTime(0, t);
    gain.gain.linearRampToValueAtTime(peak, t + 0.005);
    // Quick pluck decay to a body level, then a slow string-like fade.
    gain.gain.setTargetAtTime(peak * 0.45, t + 0.005, 0.12);
    gain.gain.setTargetAtTime(0, t + 0.4, HOLD_FADE_S);

    // Bright attack that mellows, like a plucked string.
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(Math.min(12000, f * 10), t);
    filter.frequency.setTargetAtTime(Math.min(8000, f * 3), t, 0.15);
    filter.connect(gain);
    gain.connect(this.master!);

    const oscs: OscillatorNode[] = [];
    const add = (type: OscillatorType, freq: number, level: number) => {
      const o = ctx.createOscillator();
      o.type = type;
      o.frequency.value = freq;
      const g = ctx.createGain();
      g.gain.value = level;
      o.connect(g).connect(filter);
      o.start(t);
      oscs.push(o);
    };
    add('triangle', f, 1);
    add('sawtooth', f, 0.25);
    if (midi < LOW_MIDI) add('sine', f * 2, 0.6);
    return { gain, oscs };
  }

  /** The audio clock (s), waking the device if needed — for queuing playAt()
   *  notes. Call from a tap the first time (browser audio rules). */
  now(): number {
    return this.ensure().currentTime;
  }

  /** Start a note. `id` identifies the press (e.g. a pointer id) for noteOff. */
  noteOn(id: string | number, midi: number): void {
    const ctx = this.ensure();
    this.noteOff(id);
    this.voices.set(id, this.voice(ctx, midi, ctx.currentTime));
  }

  /** Release a note: it rings on briefly, then stops. */
  noteOff(id: string | number): void {
    const v = this.voices.get(id);
    if (!v || !this.ctx) return;
    this.voices.delete(id);
    const t = this.ctx.currentTime;
    v.gain.gain.cancelScheduledValues(t);
    v.gain.gain.setValueAtTime(v.gain.gain.value, t);
    v.gain.gain.setTargetAtTime(0, t, RELEASE_S);
    for (const o of v.oscs) o.stop(t + RELEASE_S * 8);
  }

  /**
   * Schedule a whole note ahead of time: starts at audio time `when`, released
   * after `duration` seconds. Used by the drills, which queue notes slightly
   * ahead on the metronome's clock. `level` (0–1) scales the loudness — e.g.
   * a softer strum on the off-beats.
   */
  playAt(midi: number, when: number, duration: number, level = 1): void {
    const ctx = this.ensure();
    const v = this.voice(ctx, midi, when, level);
    const off = when + Math.max(0.05, duration);
    v.gain.gain.setTargetAtTime(0, off, RELEASE_S);
    for (const o of v.oscs) o.stop(off + RELEASE_S * 8);
    this.scheduled.add(v);
    v.oscs[0].onended = () => this.scheduled.delete(v);
  }

  /** Quickly silence everything queued with playAt() (drill stopped). */
  stopScheduled(): void {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    for (const v of this.scheduled) {
      v.gain.gain.cancelScheduledValues(t);
      v.gain.gain.setValueAtTime(v.gain.gain.value, t);
      v.gain.gain.setTargetAtTime(0, t, 0.03);
      for (const o of v.oscs) o.stop(t + 0.25);
    }
    this.scheduled.clear();
  }

  /** Stop everything and free the audio device (unless it's shared). */
  dispose(): void {
    for (const id of [...this.voices.keys()]) this.noteOff(id);
    this.stopScheduled();
    const ctx = this.ctx;
    this.ctx = null;
    this.master = null;
    if (ctx && !this.shared) setTimeout(() => void ctx.close(), 1500);
  }
}
