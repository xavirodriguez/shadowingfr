export type MicDiagnosticCode =
  | 'INSECURE_CONTEXT'
  | 'UNSUPPORTED'
  | 'PERMISSION_DENIED'
  | 'NO_DEVICE'
  | 'DEVICE_BUSY'
  | 'TOO_QUIET'
  | 'NOISY_ENVIRONMENT'
  | 'UNKNOWN';

export interface MicDiagnostic {
  code: MicDiagnosticCode;
  title: string;
  message: string;
  blocking: boolean;
}

export function checkBrowserAudioSupport(): MicDiagnostic | null {
  if (typeof window === 'undefined') {
    return {
      code: 'UNSUPPORTED',
      title: 'Browser environment required',
      message: 'Microphone capture is only available in a web browser.',
      blocking: true,
    };
  }

  if (!window.isSecureContext) {
    return {
      code: 'INSECURE_CONTEXT',
      title: 'Secure context (HTTPS) required',
      message:
        'Microphone capture requires a secure HTTPS or localhost origin. Open this studio over HTTPS to grant microphone access.',
      blocking: true,
    };
  }

  if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
    return {
      code: 'UNSUPPORTED',
      title: 'Microphone API unavailable',
      message:
        'This browser does not expose navigator.mediaDevices.getUserMedia. Try a current Chromium, Firefox, or Safari browser.',
      blocking: true,
    };
  }

  if (typeof AudioContext === 'undefined' || typeof AudioWorkletNode === 'undefined') {
    return {
      code: 'UNSUPPORTED',
      title: 'AudioWorklet unsupported',
      message:
        'This browser lacks AudioContext or AudioWorklet support needed for local speech detection.',
      blocking: true,
    };
  }

  return null;
}

export function diagnoseGetUserMediaError(err: unknown): MicDiagnostic {
  const name =
    err instanceof DOMException
      ? err.name
      : typeof err === 'object' && err !== null && 'name' in err
        ? String((err as { name: unknown }).name)
        : '';

  if (name === 'NotAllowedError' || name === 'PermissionDeniedError' || name === 'SecurityError') {
    return {
      code: 'PERMISSION_DENIED',
      title: 'Microphone permission denied',
      message:
        'Allow microphone access in your browser site settings (or iframe permission prompt) and run the microphone test again.',
      blocking: true,
    };
  }

  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
    return {
      code: 'NO_DEVICE',
      title: 'No microphone detected',
      message:
        'Connect a microphone or headset and make sure an input device is enabled in your operating system settings.',
      blocking: true,
    };
  }

  if (name === 'NotReadableError' || name === 'TrackStartError' || name === 'AbortError') {
    return {
      code: 'DEVICE_BUSY',
      title: 'Microphone unavailable or in use',
      message:
        'Another application or browser tab may be locking your microphone. Close conflicting audio apps and try again.',
      blocking: true,
    };
  }

  return {
    code: 'UNKNOWN',
    title: 'Could not access microphone',
    message:
      err instanceof Error
        ? err.message
        : 'An unexpected error occurred while opening the microphone stream.',
    blocking: true,
  };
}
