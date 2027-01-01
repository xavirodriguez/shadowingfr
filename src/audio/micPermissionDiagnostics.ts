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
      title: 'Environnement navigateur requis',
      message: 'La capture micro fonctionne uniquement dans un navigateur web.',
      blocking: true,
    };
  }

  if (!window.isSecureContext) {
    return {
      code: 'INSECURE_CONTEXT',
      title: 'Contexte sécurisé (HTTPS) requis',
      message:
        'L’accès au microphone nécessite une connexion HTTPS ou localhost. Ouvrez l’application en HTTPS pour autoriser le micro.',
      blocking: true,
    };
  }

  if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
    return {
      code: 'UNSUPPORTED',
      title: 'API microphone indisponible',
      message:
        'Ce navigateur ne prend pas en charge la capture micro locale. Essayez une version récente de Chrome, Edge, Firefox ou Safari.',
      blocking: true,
    };
  }

  const AudioCtxCtor =
    window.AudioContext ||
    (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;

  if (typeof AudioCtxCtor === 'undefined') {
    return {
      code: 'UNSUPPORTED',
      title: 'Web Audio non pris en charge',
      message:
        'Votre navigateur ne dispose pas de AudioContext nécessaire à l’analyse vocale locale.',
      blocking: true,
    };
  }

  return null;
}

export function diagnoseAudioPipelineError(err: unknown): MicDiagnostic {
  const detail = err instanceof Error ? err.message : '';
  return {
    code: 'UNKNOWN',
    title: 'Initialisation audio impossible',
    message: detail
      ? `Le micro est autorisé, mais le moteur audio local n’a pas pu démarrer (${detail}).`
      : 'Le micro est autorisé, mais le moteur audio local n’a pas pu démarrer dans ce navigateur.',
    blocking: true,
  };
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
      title: 'Accès au microphone refusé',
      message:
        'Autorisez le microphone dans les paramètres du navigateur (et vérifiez qu’il n’est pas bloqué par le cadre d’affichage) puis réessayez.',
      blocking: true,
    };
  }

  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
    return {
      code: 'NO_DEVICE',
      title: 'Aucun microphone détecté',
      message:
        'Connectez un microphone ou un casque et vérifiez qu’il est activé dans les réglages système.',
      blocking: true,
    };
  }

  if (name === 'NotReadableError' || name === 'TrackStartError' || name === 'AbortError') {
    return {
      code: 'DEVICE_BUSY',
      title: 'Microphone occupé ou indisponible',
      message:
        'Une autre application utilise peut-être votre microphone. Fermez-la puis réessayez.',
      blocking: true,
    };
  }

  if (name === 'OverconstrainedError') {
    return {
      code: 'NO_DEVICE',
      title: 'Configuration microphone incompatible',
      message:
        'Votre microphone ne prend pas en charge les paramètres demandés. Essayez un autre périphérique audio.',
      blocking: true,
    };
  }

  return {
    code: 'UNKNOWN',
    title: 'Impossible d’ouvrir le microphone',
    message:
      err instanceof Error
        ? err.message
        : 'Une erreur inattendue est survenue lors de l’activation du microphone.',
    blocking: true,
  };
}
