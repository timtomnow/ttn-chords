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

/**
 * How a scheduled note is played — the riff techniques. All optional; an empty
 * tone is the plain pluck the drills always used.
 */
export type NoteTone = {
  /** Connected to the previous note (hammer-on / pull-off / slide): no pluck. */
  legato?: boolean;
  /** Start at this MIDI pitch and glide to the note (a slide into it). */
  slideFrom?: number;
  /** Bend up by semitones; with `release`, come back down within the note. */
  bend?: number;
  release?: boolean;
  vibrato?: boolean;
  /** Slide off into nothing: glide this many semitones (− down, + up) over
   *  the back part of the note while it fades out. */
  slideOut?: number;
  /** Muted string: a pitchless click. */
  dead?: boolean;
  palmMute?: boolean;
  harmonic?: boolean;
  /** Seconds the note lasts (filled in by playAt; shapes bends/slides). */
  duration?: number;
};

/** When a slide-off starts and ends: after a short hold, over the rest of the note. */
function slideOutSpan(t: number, dur: number): [number, number] {
  const s0 = t + Math.min(0.25, dur * 0.35);
  return [s0, Math.max(s0 + 0.08, t + dur)];
}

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

  /** Build a plucked voice that starts at audio time `t`. `tone` (optional)
   *  shapes it into a riff technique — see NoteTone. */
  private voice(ctx: AudioContext, midi: number, t: number, level = 1, tone: NoteTone = {}): Voice {
    const f = midiToHz(midi);
    const peak = PEAK * level;

    // A connected (hammer/pull/slide) note has no fresh pluck: a soft swell.
    const attack = tone.legato ? 0.018 : 0.005;

    const gain = ctx.createGain();
    gain.gain.value = 0;
    gain.gain.setValueAtTime(0, t);
    gain.gain.linearRampToValueAtTime(peak, t + attack);
    if (tone.dead) {
      // A muted string: a click with no ring.
      gain.gain.setTargetAtTime(0, t + attack, 0.02);
    } else {
      // Quick pluck decay to a body level, then a slow string-like fade.
      gain.gain.setTargetAtTime(peak * 0.45, t + attack, tone.palmMute ? 0.05 : 0.12);
      gain.gain.setTargetAtTime(0, t + 0.4, tone.palmMute ? 0.2 : HOLD_FADE_S);
    }

    // Bright attack that mellows, like a plucked string (dull when muted).
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    const bright = tone.dead ? 900 : tone.palmMute ? f * 2.5 : tone.legato ? f * 5 : f * 10;
    filter.frequency.setValueAtTime(Math.min(12000, bright), t);
    filter.frequency.setTargetAtTime(Math.min(8000, tone.palmMute || tone.dead ? f * 1.5 : f * 3), t, 0.15);
    filter.connect(gain);
    gain.connect(this.master!);

    // Pitch movement, applied to every partial in proportion.
    const dur = Math.max(0.05, tone.duration ?? 0.6);
    const glide = (o: OscillatorNode, ratio: number) => {
      const target = f * ratio;
      if (tone.slideFrom !== undefined) {
        const from = midiToHz(tone.slideFrom) * ratio;
        o.frequency.setValueAtTime(from, t);
        o.frequency.exponentialRampToValueAtTime(target, t + Math.min(0.12, dur * 0.5));
      } else {
        o.frequency.setValueAtTime(target, t);
      }
      if (tone.bend) {
        const up = target * Math.pow(2, tone.bend / 12);
        const reach = Math.min(0.18, dur * 0.4);
        const t0 = t + Math.min(0.03, dur * 0.1);
        o.frequency.setValueAtTime(target, t0);
        o.frequency.linearRampToValueAtTime(up, t0 + reach);
        if (tone.release) {
          const back = t + Math.max(reach + 0.05, dur * 0.6);
          o.frequency.setValueAtTime(up, back);
          o.frequency.linearRampToValueAtTime(target, back + Math.min(0.18, dur * 0.3));
        }
      }
      if (tone.slideOut) {
        // Hold, then slide away (from wherever a bend left it) as it fades.
        const [s0, s1] = slideOutSpan(t, dur);
        const from = tone.bend && !tone.release ? target * Math.pow(2, tone.bend / 12) : target;
        o.frequency.setValueAtTime(from, s0);
        o.frequency.exponentialRampToValueAtTime(from * Math.pow(2, tone.slideOut / 12), s1);
      }
    };
    if (tone.slideOut && !tone.dead) {
      const [s0, s1] = slideOutSpan(t, dur);
      gain.gain.cancelScheduledValues(s0);
      gain.gain.setTargetAtTime(0, s0, (s1 - s0) / 3);
    }

    const oscs: OscillatorNode[] = [];
    let vib: GainNode | null = null;
    if (tone.vibrato) {
      const lfo = ctx.createOscillator();
      lfo.frequency.value = 5.5;
      vib = ctx.createGain();
      // Fade the wobble in, like a player starting vibrato after the attack.
      vib.gain.setValueAtTime(0, t);
      vib.gain.linearRampToValueAtTime(30, t + Math.min(0.25, dur * 0.5));
      lfo.connect(vib);
      lfo.start(t);
      oscs.push(lfo);
    }
    const add = (type: OscillatorType, ratio: number, level: number) => {
      const o = ctx.createOscillator();
      o.type = type;
      glide(o, ratio);
      if (vib) vib.connect(o.detune);
      const g = ctx.createGain();
      g.gain.value = level;
      o.connect(g).connect(filter);
      o.start(t);
      oscs.push(o);
    };
    if (tone.harmonic) {
      // A bell-like harmonic: mostly sine.
      add('sine', 1, 1);
      add('triangle', 1, 0.2);
    } else {
      add('triangle', 1, 1);
      add('sawtooth', 1, tone.dead ? 0.6 : 0.25);
      if (midi < LOW_MIDI) add('sine', 2, 0.6);
    }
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
  playAt(midi: number, when: number, duration: number, level = 1, tone: NoteTone = {}): void {
    const ctx = this.ensure();
    const v = this.voice(ctx, midi, when, level, { ...tone, duration });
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
