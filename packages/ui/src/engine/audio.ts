/**
 * Web Audio ambient hum + UI ticks (off by default; M / config / SOUND). Synthesis values identical to the original.
 */
type Ctor = typeof AudioContext;

export class AmbientAudio {
  ctx: AudioContext | null = null;
  active = false;
  nodes: AudioScheduledSourceNode[] = [];
  master: GainNode | null = null;
  noiseFilter: BiquadFilterNode | null = null;
  frequency = 89.4;

  async toggle(): Promise<boolean> {
    if (!this.ctx) {
      const AC: Ctor | undefined =
        window.AudioContext || (window as unknown as { webkitAudioContext?: Ctor }).webkitAudioContext;
      if (!AC) throw new Error("Audio unavailable");
      this.ctx = new AC();
      const e = this.ctx;
      this.master = e.createGain();
      this.master.gain.value = 0;
      this.master.connect(e.destination);
      const lp = e.createBiquadFilter();
      lp.type = "lowpass";
      lp.frequency.value = 680;
      lp.Q.value = 0.3;
      lp.connect(this.master);
      for (const [freq, gain, detune] of [
        [55, 0.05, -7],
        [82.4069, 0.025, 4],
        [110, 0.018, 7],
        [164.8138, 0.009, -4],
      ]) {
        const osc = e.createOscillator();
        const g = e.createGain();
        osc.type = "sine";
        osc.frequency.value = freq;
        osc.detune.value = detune;
        g.gain.value = gain;
        osc.connect(g);
        g.connect(lp);
        osc.start();
        this.nodes.push(osc);
      }
      const buffer = e.createBuffer(1, e.sampleRate * 4, e.sampleRate);
      const data = buffer.getChannelData(0);
      let last = 0;
      for (let i = 0; i < data.length; i++) {
        const white = Math.random() * 2 - 1;
        last = (last + 0.02 * white) / 1.02;
        data[i] = last * 3.5;
      }
      const noise = e.createBufferSource();
      noise.buffer = buffer;
      noise.loop = true;
      this.noiseFilter = e.createBiquadFilter();
      this.noiseFilter.type = "bandpass";
      this.noiseFilter.frequency.value = 1600;
      this.noiseFilter.Q.value = 0.5;
      const ng = e.createGain();
      ng.gain.value = 0.027;
      noise.connect(this.noiseFilter);
      this.noiseFilter.connect(ng);
      ng.connect(this.master);
      noise.start();
      this.nodes.push(noise);
      const lfo = e.createOscillator();
      const lfoGain = e.createGain();
      lfo.frequency.value = 0.085;
      lfoGain.gain.value = 200;
      lfo.connect(lfoGain);
      lfoGain.connect(lp.frequency);
      lfo.start();
      this.nodes.push(lfo);
    }
    await this.ctx.resume();
    this.active = !this.active;
    this.master!.gain.cancelScheduledValues(this.ctx.currentTime);
    this.master!.gain.setTargetAtTime(this.active ? 0.7 : 0, this.ctx.currentTime, 0.35);
    return this.active;
  }

  tick(kind: "tap" | "scan" = "tap") {
    if (!this.active || !this.ctx || !this.master) return;
    const e = this.ctx;
    const osc = e.createOscillator();
    const g = e.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(kind === "scan" ? 220 : 560, e.currentTime);
    osc.frequency.exponentialRampToValueAtTime(kind === "scan" ? 880 : 360, e.currentTime + 0.12);
    g.gain.setValueAtTime(0.009, e.currentTime);
    g.gain.exponentialRampToValueAtTime(1e-4, e.currentTime + 0.13);
    osc.connect(g);
    g.connect(this.master);
    osc.start();
    osc.stop(e.currentTime + 0.15);
  }

  dispose() {
    for (const n of this.nodes) {
      try {
        n.stop();
      } catch {}
    }
    this.nodes = [];
    this.ctx?.close().catch(() => {});
    this.ctx = null;
    this.active = false;
  }
}
