import type {
  ApiErrorPayload,
  Attempt,
  DailyQueueState,
  GenerationProgress,
  Run,
  RunConfig,
  Session,
  SourceAttribution,
  SpeechProfile,
  SystemDesignDocument,
  VoiceId,
  VoicesResponse,
} from '../shared/types.ts';

export class ApiClientError extends Error {
  readonly code: string;
  readonly retryable: boolean;
  readonly status: number;

  constructor(code: string, message: string, retryable: boolean, status: number) {
    super(message);
    this.name = 'ApiClientError';
    this.code = code;
    this.retryable = retryable;
    this.status = status;
  }
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
  });

  if (res.status === 204) {
    return undefined as T;
  }

  const data = (await res.json()) as unknown;
  if (!res.ok) {
    const errPayload = data as Partial<ApiErrorPayload>;
    const err = errPayload.error;
    throw new ApiClientError(
      err?.code ?? 'REQUEST_FAILED',
      err?.message ?? `Request failed (${res.status})`,
      Boolean(err?.retryable),
      res.status,
    );
  }

  return data as T;
}

export async function fetchVoices(): Promise<VoicesResponse> {
  return requestJson<VoicesResponse>('/api/voices');
}

export async function fetchSessions(): Promise<Session[]> {
  const data = await requestJson<{ sessions: Session[] }>('/api/sessions');
  return data.sessions;
}

export async function fetchSession(id: string): Promise<Session> {
  const data = await requestJson<{ session: Session }>(`/api/sessions/${encodeURIComponent(id)}`);
  return data.session;
}

export async function fetchDailyQueue(): Promise<DailyQueueState> {
  const data = await requestJson<{ queue: DailyQueueState }>('/api/sources/daily');
  return data.queue;
}

export async function refreshDailyQueue(useAiScoring: boolean): Promise<DailyQueueState> {
  const data = await requestJson<{ queue: DailyQueueState }>('/api/sources/daily/refresh', {
    method: 'POST',
    body: JSON.stringify({ useAiScoring }),
  });
  return data.queue;
}

export async function createSession(payload: {
  sourceText: string;
  title?: string;
  voiceId: VoiceId;
  profile: SpeechProfile;
  source?: SourceAttribution;
}): Promise<Session> {
  const data = await requestJson<{ session: Session }>('/api/sessions', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  return data.session;
}

export async function startSessionGeneration(
  id: string,
): Promise<{ sessionId: string; progress: GenerationProgress }> {
  return requestJson<{ sessionId: string; progress: GenerationProgress }>(
    `/api/sessions/${encodeURIComponent(id)}/generate`,
    { method: 'POST' },
  );
}

export async function fetchGenerationProgress(
  id: string,
): Promise<{ progress: GenerationProgress; session: Session }> {
  return requestJson<{ progress: GenerationProgress; session: Session }>(
    `/api/sessions/${encodeURIComponent(id)}/progress`,
  );
}

export async function cancelSessionGeneration(
  id: string,
): Promise<{ cancelled: boolean; session: Session }> {
  return requestJson<{ cancelled: boolean; session: Session }>(
    `/api/sessions/${encodeURIComponent(id)}/cancel`,
    { method: 'POST' },
  );
}

export async function deleteSession(id: string): Promise<void> {
  await requestJson<void>(`/api/sessions/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
}

export async function createRun(sessionId: string, config: RunConfig): Promise<Run> {
  const data = await requestJson<{ run: Run }>(
    `/api/sessions/${encodeURIComponent(sessionId)}/runs`,
    {
      method: 'POST',
      body: JSON.stringify({ config }),
    },
  );
  return data.run;
}

export async function fetchRunsForSession(sessionId: string): Promise<Run[]> {
  const data = await requestJson<{ runs: Run[] }>(
    `/api/sessions/${encodeURIComponent(sessionId)}/runs`,
  );
  return data.runs;
}

export async function recordAttempt(runId: string, attempt: Attempt): Promise<Run> {
  const data = await requestJson<{ run: Run }>(
    `/api/runs/${encodeURIComponent(runId)}/attempts`,
    {
      method: 'POST',
      body: JSON.stringify(attempt),
    },
  );
  return data.run;
}

export async function patchRun(
  runId: string,
  patch: {
    skipSegmentId?: string;
    status?: 'abandoned';
    config?: Partial<RunConfig>;
  },
): Promise<Run> {
  const data = await requestJson<{ run: Run }>(
    `/api/runs/${encodeURIComponent(runId)}`,
    {
      method: 'PATCH',
      body: JSON.stringify(patch),
    },
  );
  return data.run;
}

export async function generateSystemDesignDocument(payload: {
  week: number;
  focusNote?: string;
}): Promise<SystemDesignDocument> {
  const data = await requestJson<{ document: SystemDesignDocument }>(
    '/api/system-design/generate',
    {
      method: 'POST',
      body: JSON.stringify(payload),
    },
  );
  return data.document;
}
