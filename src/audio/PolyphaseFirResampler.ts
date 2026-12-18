/**
 * Windowed-sinc polyphase FIR resampler for converting browser AudioContext
 * sample rates (e.g., 44.1 kHz, 48 kHz, 96 kHz) to 16 kHz mono PCM.
 */
export class PolyphaseFirResampler {
  private readonly inputRate: number;
  private readonly outputRate: number;
  private readonly tapsPerPhase: number;
  private readonly phaseCount: number;
  private readonly coeffs: Float32Array[];
  private history: Float32Array;
  private phasePos = 0;

  constructor(inputRate: number, outputRate = 16000, tapsPerPhase = 24, phaseCount = 128) {
    this.inputRate = inputRate;
    this.outputRate = outputRate;
    this.tapsPerPhase = tapsPerPhase;
    this.phaseCount = phaseCount;
    this.history = new Float32Array(tapsPerPhase);

    const cutoff = Math.min(0.45, 0.45 * (outputRate / inputRate));
    const halfTaps = (tapsPerPhase - 1) / 2;
    this.coeffs = [];

    for (let p = 0; p < phaseCount; p += 1) {
      const frac = p / phaseCount;
      const table = new Float32Array(tapsPerPhase);
      let sum = 0;

      for (let t = 0; t < tapsPerPhase; t += 1) {
        const x = t - halfTaps - frac;
        const sinc =
          Math.abs(x) < 1e-6
            ? 2 * cutoff
            : Math.sin(2 * Math.PI * cutoff * x) / (Math.PI * x);
        // Hann window over tap span
        const winArg = (t - frac) / (tapsPerPhase - 1);
        const win =
          winArg >= 0 && winArg <= 1 ? 0.5 * (1 - Math.cos(2 * Math.PI * winArg)) : 0;
        const val = sinc * win;
        table[t] = val;
        sum += val;
      }

      if (sum > 0) {
        for (let t = 0; t < tapsPerPhase; t += 1) {
          table[t] = (table[t] ?? 0) / sum;
        }
      }
      this.coeffs.push(table);
    }
  }

  reset(): void {
    this.history.fill(0);
    this.phasePos = 0;
  }

  process(input: Float32Array): Float32Array {
    if (input.length === 0) {
      return new Float32Array(0);
    }
    if (this.inputRate === this.outputRate) {
      return new Float32Array(input);
    }

    const combined = new Float32Array(this.history.length + input.length);
    combined.set(this.history, 0);
    combined.set(input, this.history.length);

    const step = this.inputRate / this.outputRate;
    const estimatedOut = Math.ceil((input.length + 2) / step) + 2;
    const out = new Float32Array(estimatedOut);
    let outIdx = 0;

    let pos = this.phasePos + this.tapsPerPhase;
    const limit = combined.length - 1;

    while (pos <= limit) {
      const baseIdx = Math.floor(pos);
      const frac = pos - baseIdx;
      const phaseIdx = Math.min(
        this.phaseCount - 1,
        Math.floor(frac * this.phaseCount),
      );
      const table = this.coeffs[phaseIdx];
      if (!table) break;

      let acc = 0;
      const start = baseIdx - (this.tapsPerPhase - 1);
      for (let t = 0; t < this.tapsPerPhase; t += 1) {
        const sampleIdx = start + t;
        const sample = sampleIdx >= 0 ? (combined[sampleIdx] ?? 0) : 0;
        acc += sample * (table[t] ?? 0);
      }

      if (outIdx < out.length) {
        out[outIdx] = acc;
        outIdx += 1;
      }
      pos += step;
    }

    // Keep trailing tapsPerPhase samples for continuity across buffers
    const tailStart = Math.max(0, combined.length - this.tapsPerPhase);
    this.history = combined.slice(tailStart);
    this.phasePos = pos - combined.length;

    return out.subarray(0, outIdx);
  }
}
