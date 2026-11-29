export class GeigerAudio {
  private ctx: AudioContext | null = null;
  private timer: number | null = null;
  private currentRssi = -80;
  private running = false;

  start(initialRssi: number): void {
    this.currentRssi = initialRssi;
    if (this.running) return;
    this.running = true;
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    this.ctx = new AudioCtx();
    this.scheduleNext();
  }

  updateRssi(rssi: number): void {
    this.currentRssi = rssi;
  }

  stop(): void {
    this.running = false;
    if (this.timer !== null) {
      window.clearTimeout(this.timer);
      this.timer = null;
    }
    if (this.ctx) {
      void this.ctx.close();
      this.ctx = null;
    }
  }

  private scheduleNext(): void {
    if (!this.running) return;
    const clamped = Math.max(-95, Math.min(-35, this.currentRssi));
    const norm = (clamped + 95) / 60; // 0..1
    this.playClick(380 + norm * 780);
    const intervalMs = Math.round(900 - norm * 815); // 900ms at -95dBm down to 85ms at -35dBm
    this.timer = window.setTimeout(() => this.scheduleNext(), intervalMs);
  }

  private playClick(freqHz: number): void {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(freqHz, now);
    gain.gain.setValueAtTime(0.14, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.035);
    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + 0.04);
  }
}
