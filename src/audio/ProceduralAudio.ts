export type FootstepSurface = 'concrete' | 'puddle' | 'deep';

export class ProceduralAudio {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private rainFilter: BiquadFilterNode | null = null;
  private rainGain: GainNode | null = null;
  private droneGain: GainNode | null = null;
  private droneFilter: BiquadFilterNode | null = null;
  private servoGain: GainNode | null = null;
  private servoPanner: StereoPannerNode | null = null;
  private servoOsc: OscillatorNode | null = null;
  private reverbNode: ConvolverNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private pinkBuffer: AudioBuffer | null = null;

  private initialized = false;
  private muted = false;
  private droneSilenced = false;
  private underwaterMode = false;

  public isMuted(): boolean {
    return this.muted;
  }

  public unlock(): void {
    if (this.initialized) {
      if (this.ctx?.state === 'suspended') {
        void this.ctx.resume();
      }
      return;
    }

    const AudioCtor = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtor) return;

    this.ctx = new AudioCtor();
    this.initialized = true;

    this.masterGain = this.ctx.createGain();
    this.masterGain.gain.value = this.muted ? 0 : 0.72;
    this.masterGain.connect(this.ctx.destination);

    this.noiseBuffer = this.createWhiteNoiseBuffer(2.5);
    this.pinkBuffer = this.createPinkNoiseBuffer(4.0);
    this.reverbNode = this.createHallReverb(2.8, 2.4);
    const revGain = this.ctx.createGain();
    revGain.gain.value = 0.34;
    this.reverbNode.connect(revGain);
    revGain.connect(this.masterGain);

    this.startRainAmbience();
    this.startIndustrialDrone();
    this.startSearchlightServo();
  }

  public toggleMute(): boolean {
    this.muted = !this.muted;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(this.muted ? 0 : 0.72, this.ctx.currentTime, 0.08);
    }
    return this.muted;
  }

  private createWhiteNoiseBuffer(seconds: number): AudioBuffer {
    const ctx = this.ctx!;
    const len = Math.floor(ctx.sampleRate * seconds);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    return buf;
  }

  private createPinkNoiseBuffer(seconds: number): AudioBuffer {
    const ctx = this.ctx!;
    const len = Math.floor(ctx.sampleRate * seconds);
    const buf = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const out = buf.getChannelData(ch);
      let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
      for (let i = 0; i < len; i++) {
        const w = Math.random() * 2 - 1;
        b0 = 0.99886 * b0 + w * 0.0555179;
        b1 = 0.99332 * b1 + w * 0.0750759;
        b2 = 0.96900 * b2 + w * 0.1538520;
        b3 = 0.86650 * b3 + w * 0.3104856;
        b4 = 0.55000 * b4 + w * 0.5329522;
        b5 = -0.7616 * b5 - w * 0.0168980;
        out[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.1;
        b6 = w * 0.115926;
      }
    }
    return buf;
  }

  private createHallReverb(duration: number, decay: number): ConvolverNode {
    const ctx = this.ctx!;
    const len = Math.floor(ctx.sampleRate * duration);
    const buf = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const data = buf.getChannelData(ch);
      for (let i = 0; i < len; i++) {
        data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, decay);
      }
    }
    const conv = ctx.createConvolver();
    conv.buffer = buf;
    return conv;
  }

  private startRainAmbience(): void {
    const ctx = this.ctx!;
    const src = ctx.createBufferSource();
    src.buffer = this.pinkBuffer;
    src.loop = true;

    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 180;

    this.rainFilter = ctx.createBiquadFilter();
    this.rainFilter.type = 'lowpass';
    this.rainFilter.frequency.value = 2800;
    this.rainFilter.Q.value = 0.55;

    this.rainGain = ctx.createGain();
    this.rainGain.gain.value = 0.001;
    this.rainGain.gain.linearRampToValueAtTime(0.32, ctx.currentTime + 2.2);

    src.connect(hp);
    hp.connect(this.rainFilter);
    this.rainFilter.connect(this.rainGain);
    this.rainGain.connect(this.masterGain!);
    src.start();
  }

  private startIndustrialDrone(): void {
    const ctx = this.ctx!;
    this.droneFilter = ctx.createBiquadFilter();
    this.droneFilter.type = 'lowpass';
    this.droneFilter.frequency.value = 130;
    this.droneFilter.Q.value = 1.8;

    this.droneGain = ctx.createGain();
    this.droneGain.gain.value = 0.001;
    this.droneGain.gain.linearRampToValueAtTime(0.14, ctx.currentTime + 3.0);

    const freqs = [41.2, 61.7, 82.9];
    freqs.forEach((f, idx) => {
      const osc = ctx.createOscillator();
      osc.type = idx === 1 ? 'sawtooth' : 'triangle';
      osc.frequency.value = f;
      const g = ctx.createGain();
      g.gain.value = idx === 0 ? 0.55 : idx === 1 ? 0.22 : 0.18;
      osc.connect(g);
      g.connect(this.droneFilter!);
      osc.start();
    });

    this.droneFilter.connect(this.droneGain);
    this.droneGain.connect(this.masterGain!);
  }

  private startSearchlightServo(): void {
    const ctx = this.ctx!;
    this.servoOsc = ctx.createOscillator();
    this.servoOsc.type = 'sawtooth';
    this.servoOsc.frequency.value = 74;

    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = 190;
    filter.Q.value = 3.2;

    this.servoPanner = ctx.createStereoPanner();
    this.servoGain = ctx.createGain();
    this.servoGain.gain.value = 0.0;

    this.servoOsc.connect(filter);
    filter.connect(this.servoPanner);
    this.servoPanner.connect(this.servoGain);
    this.servoGain.connect(this.masterGain!);
    this.servoOsc.start();
  }

  /** Modulate rain filter cutoff under concrete roofs, drone proximity, & searchlight stereo pan. */
  public updateAmbience(params: {
    roofFactor: number;
    rainIntensity: number;
    playerX: number;
    searchlightX: number;
    shockCharge: number;
    silenced: boolean;
  }): void {
    if (!this.ctx || !this.rainFilter || !this.rainGain || !this.droneGain || !this.droneFilter) return;
    const now = this.ctx.currentTime;

    // Concrete roof inside Zone 3 genuinely muffles rain!
    let cutoff = 2850 - params.roofFactor * 2380;
    if (this.underwaterMode) cutoff = 220;
    if (params.silenced) cutoff = 1100;
    this.rainFilter.frequency.setTargetAtTime(Math.max(180, cutoff), now, 0.22);
    this.rainGain.gain.setTargetAtTime(
      Math.max(0.03, params.rainIntensity * (this.underwaterMode ? 0.14 : 0.34)),
      now,
      0.28
    );

    if (!this.droneSilenced && !params.silenced) {
      const coastBoost = Math.min(1, Math.max(0, (params.playerX - 70) / 80)) * 0.08;
      this.droneGain.gain.setTargetAtTime(0.13 + coastBoost + params.shockCharge * 0.12, now, 0.2);
      this.droneFilter.frequency.setTargetAtTime(125 + params.shockCharge * 195, now, 0.18);
    }

    // Zone 1 searchlight stereo-panned electric whirr
    if (this.servoGain && this.servoPanner && this.servoOsc) {
      const dist = Math.abs(params.playerX - params.searchlightX);
      const active = !params.silenced && params.playerX < 46;
      const proximity = active ? Math.max(0, 1 - dist / 24) : 0;
      const pan = Math.max(-0.9, Math.min(0.9, (params.searchlightX - params.playerX) / 14));
      this.servoPanner.pan.setTargetAtTime(pan, now, 0.08);
      this.servoGain.gain.setTargetAtTime(proximity * 0.065, now, 0.1);
      this.servoOsc.frequency.setTargetAtTime(68 + (1 - Math.min(1, dist / 20)) * 38, now, 0.1);
    }
  }

  /** Material-aware footstep directly triggered by ProceduralRig IK foot-plant frame! */
  public playFootstep(surface: FootstepSurface, heavyPush: boolean, speedRatio: number): void {
    if (!this.ctx || !this.noiseBuffer || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    const vol = (0.24 + speedRatio * 0.22) * (heavyPush ? 1.38 : 1.0);

    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const filter = this.ctx.createBiquadFilter();
    const g = this.ctx.createGain();

    if (surface === 'concrete') {
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(heavyPush ? 520 : 880 + Math.random() * 280, now);
      filter.Q.value = heavyPush ? 1.6 : 2.1;
      g.gain.setValueAtTime(0.001, now);
      g.gain.exponentialRampToValueAtTime(vol * 0.52, now + 0.008);
      g.gain.exponentialRampToValueAtTime(0.0008, now + (heavyPush ? 0.13 : 0.075));
      src.connect(filter);
      filter.connect(g);
      g.connect(this.masterGain);
      src.start(now, Math.random() * 1.4, 0.16);
    } else if (surface === 'puddle') {
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(1600 + Math.random() * 550, now);
      filter.frequency.exponentialRampToValueAtTime(520, now + 0.16);
      filter.Q.value = 1.1;
      g.gain.setValueAtTime(0.001, now);
      g.gain.exponentialRampToValueAtTime(vol * 0.65, now + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0008, now + 0.21);
      src.connect(filter);
      filter.connect(g);
      g.connect(this.masterGain);
      src.start(now, Math.random() * 1.2, 0.24);
    } else {
      // Deep waist-high water slosh + low displacement thump
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(680 + Math.random() * 200, now);
      filter.frequency.exponentialRampToValueAtTime(190, now + 0.34);
      g.gain.setValueAtTime(0.001, now);
      g.gain.exponentialRampToValueAtTime(vol * 0.72, now + 0.045);
      g.gain.exponentialRampToValueAtTime(0.0008, now + 0.38);
      src.connect(filter);
      filter.connect(g);
      g.connect(this.masterGain);
      src.start(now, Math.random() * 1.0, 0.42);
    }

    if (heavyPush) {
      // Subtle rusted crate iron scrape crunch
      const osc = this.ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(62 + Math.random() * 18, now);
      const sg = this.ctx.createGain();
      sg.gain.setValueAtTime(0.001, now);
      sg.gain.exponentialRampToValueAtTime(0.09, now + 0.02);
      sg.gain.exponentialRampToValueAtTime(0.0008, now + 0.16);
      const lp = this.ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 260;
      osc.connect(lp);
      lp.connect(sg);
      sg.connect(this.masterGain);
      osc.start(now);
      osc.stop(now + 0.18);
    }
  }

  public playSearchlightAlert(): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    const osc1 = this.ctx.createOscillator();
    const osc2 = this.ctx.createOscillator();
    osc1.type = 'sawtooth';
    osc2.type = 'sawtooth';
    osc1.frequency.setValueAtTime(138, now);
    osc1.frequency.exponentialRampToValueAtTime(212, now + 0.42);
    osc2.frequency.setValueAtTime(144, now);
    osc2.frequency.exponentialRampToValueAtTime(222, now + 0.42);

    const f = this.ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.value = 720;

    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.exponentialRampToValueAtTime(0.24, now + 0.08);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.52);

    osc1.connect(f);
    osc2.connect(f);
    f.connect(g);
    g.connect(this.masterGain);
    if (this.reverbNode) g.connect(this.reverbNode);
    osc1.start(now);
    osc2.start(now);
    osc1.stop(now + 0.55);
    osc2.stop(now + 0.55);
  }

  public playShockwaveTelegraph(): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(48, now);
    osc.frequency.exponentialRampToValueAtTime(148, now + 1.95);

    const f = this.ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.frequency.setValueAtTime(90, now);
    f.frequency.exponentialRampToValueAtTime(460, now + 1.95);
    f.Q.value = 3.6;

    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.exponentialRampToValueAtTime(0.26, now + 1.88);
    g.gain.exponentialRampToValueAtTime(0.001, now + 2.02);

    osc.connect(f);
    f.connect(g);
    g.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 2.05);
  }

  public playShockwaveImpact(shielded: boolean): void {
    if (!this.ctx || !this.noiseBuffer || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;

    // Massive sub-bass pulse boom
    const sub = this.ctx.createOscillator();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(shielded ? 68 : 92, now);
    sub.frequency.exponentialRampToValueAtTime(24, now + 0.72);
    const subG = this.ctx.createGain();
    subG.gain.setValueAtTime(shielded ? 0.36 : 0.62, now);
    subG.gain.exponentialRampToValueAtTime(0.001, now + 0.85);
    sub.connect(subG);
    subG.connect(this.masterGain);
    if (this.reverbNode) subG.connect(this.reverbNode);
    sub.start(now);
    sub.stop(now + 0.88);

    // Concrete air roar
    const n = this.ctx.createBufferSource();
    n.buffer = this.noiseBuffer;
    const nf = this.ctx.createBiquadFilter();
    nf.type = 'lowpass';
    nf.frequency.setValueAtTime(shielded ? 360 : 1200, now);
    nf.frequency.exponentialRampToValueAtTime(120, now + 0.65);
    const ng = this.ctx.createGain();
    ng.gain.setValueAtTime(shielded ? 0.24 : 0.45, now);
    ng.gain.exponentialRampToValueAtTime(0.001, now + 0.7);
    n.connect(nf);
    nf.connect(ng);
    ng.connect(this.masterGain);
    if (this.reverbNode) ng.connect(this.reverbNode);
    n.start(now, 0, 0.75);
  }

  public playLeverAndGate(): void {
    if (!this.ctx || !this.noiseBuffer || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;

    // Crisp metallic breaker clunk
    const clunk = this.ctx.createOscillator();
    clunk.type = 'square';
    clunk.frequency.setValueAtTime(210, now);
    clunk.frequency.exponentialRampToValueAtTime(52, now + 0.14);
    const cg = this.ctx.createGain();
    cg.gain.setValueAtTime(0.32, now);
    cg.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
    clunk.connect(cg);
    cg.connect(this.masterGain);
    clunk.start(now);
    clunk.stop(now + 0.2);

    // Spark burst crackle
    const sp = this.ctx.createBufferSource();
    sp.buffer = this.noiseBuffer;
    const hp = this.ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 3200;
    const sg = this.ctx.createGain();
    sg.gain.setValueAtTime(0.28, now);
    sg.gain.exponentialRampToValueAtTime(0.001, now + 0.28);
    sp.connect(hp);
    hp.connect(sg);
    sg.connect(this.masterGain);
    sp.start(now, 0.2, 0.3);

    // Low hydraulic steel sluice gate groan
    const groan = this.ctx.createOscillator();
    groan.type = 'sawtooth';
    groan.frequency.setValueAtTime(38, now + 0.2);
    groan.frequency.linearRampToValueAtTime(58, now + 2.4);
    const gf = this.ctx.createBiquadFilter();
    gf.type = 'lowpass';
    gf.frequency.value = 185;
    const gg = this.ctx.createGain();
    gg.gain.setValueAtTime(0.001, now + 0.2);
    gg.gain.linearRampToValueAtTime(0.28, now + 0.55);
    gg.gain.exponentialRampToValueAtTime(0.001, now + 2.6);
    groan.connect(gf);
    gf.connect(gg);
    gg.connect(this.masterGain);
    if (this.reverbNode) gg.connect(this.reverbNode);
    groan.start(now + 0.2);
    groan.stop(now + 2.65);
  }

  public playThunder(): void {
    if (!this.ctx || !this.pinkBuffer || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime + 0.38; // slight distance delay after flash
    const src = this.ctx.createBufferSource();
    src.buffer = this.pinkBuffer;
    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(380, now);
    lp.frequency.exponentialRampToValueAtTime(75, now + 3.2);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.exponentialRampToValueAtTime(0.68, now + 0.16);
    g.gain.exponentialRampToValueAtTime(0.001, now + 3.6);
    src.connect(lp);
    lp.connect(g);
    g.connect(this.masterGain);
    src.start(now, 0, 3.8);
  }

  public playEndingSilence(): void {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    this.droneSilenced = true;

    // Kill industrial drone instantaneously with heavy switch clunk
    this.playLeverAndGate();
    if (this.droneGain) {
      this.droneGain.gain.cancelScheduledValues(now);
      this.droneGain.gain.setTargetAtTime(0.0, now, 0.04);
    }

    // Quiet crystalline cold silver minor-9th resolution chord
    const notes = [220.0, 261.63, 329.63, 493.88];
    notes.forEach((freq, i) => {
      const osc = this.ctx!.createOscillator();
      osc.type = 'sine';
      osc.frequency.value = freq;
      const g = this.ctx!.createGain();
      g.gain.setValueAtTime(0.0001, now + 0.55 + i * 0.22);
      g.gain.exponentialRampToValueAtTime(0.065, now + 1.9 + i * 0.22);
      g.gain.exponentialRampToValueAtTime(0.0005, now + 9.2);
      osc.connect(g);
      if (this.reverbNode) g.connect(this.reverbNode);
      g.connect(this.masterGain!);
      osc.start(now + 0.5 + i * 0.22);
      osc.stop(now + 9.4);
    });
  }

  public playEndingUndertow(): void {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    this.underwaterMode = true;

    // Warm muffled submerged harmonic pad
    const notes = [65.41, 98.0, 146.83, 196.0];
    notes.forEach((freq) => {
      const osc = this.ctx!.createOscillator();
      osc.type = 'triangle';
      osc.frequency.value = freq;
      const lp = this.ctx!.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(420, now);
      lp.frequency.exponentialRampToValueAtTime(140, now + 6.5);
      const g = this.ctx!.createGain();
      g.gain.setValueAtTime(0.0001, now);
      g.gain.exponentialRampToValueAtTime(0.075, now + 2.8);
      g.gain.exponentialRampToValueAtTime(0.001, now + 12.0);
      osc.connect(lp);
      lp.connect(g);
      if (this.reverbNode) g.connect(this.reverbNode);
      g.connect(this.masterGain!);
      osc.start(now);
      osc.stop(now + 12.2);
    });
  }

  public resetState(): void {
    this.droneSilenced = false;
    this.underwaterMode = false;
    if (this.droneGain && this.ctx) {
      this.droneGain.gain.setTargetAtTime(0.14, this.ctx.currentTime, 0.4);
    }
  }
}
