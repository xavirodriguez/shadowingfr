/**
 * Self-contained AudioWorkletProcessor script string so Vite serves/bundles it
 * cleanly without extra worker asset path configuration.
 * Captures mono Float32 audio blocks and posts them over MessagePort.
 */
export const AUDIO_CAPTURE_WORKLET_CODE = `
class AudioCaptureProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this._active = true;
    this.port.onmessage = (event) => {
      if (event.data && event.data.type === 'stop') {
        this._active = false;
      } else if (event.data && event.data.type === 'start') {
        this._active = true;
      }
    };
  }

  process(inputs) {
    if (!this._active) return true;
    const input = inputs[0];
    if (!input || input.length === 0) return true;
    const channel = input[0];
    if (!channel || channel.length === 0) return true;

    // Copy to a transferable Float32Array so the worklet buffer can be reused safely
    const copy = new Float32Array(channel.length);
    copy.set(channel);
    this.port.postMessage({ samples: copy }, [copy.buffer]);
    return true;
  }
}

registerProcessor('parlons-audio-capture', AudioCaptureProcessor);
`;

export function createAudioCaptureWorkletUrl(): string {
  const blob = new Blob([AUDIO_CAPTURE_WORKLET_CODE], {
    type: 'application/javascript',
  });
  return URL.createObjectURL(blob);
}
