import React, { useEffect, useMemo, useState } from 'react';
import { AlertCircle, CheckCircle2, ChevronDown, ChevronUp, ExternalLink, Volume2 } from 'lucide-react';
import { normalizeFrenchForSpeech } from '../shared/normalizeFrench.ts';
import { SAMPLE_PASSAGES } from '../shared/samples.ts';
import type {
  SourceAttribution,
  SpeechProfile,
  VoiceId,
  VoicesResponse,
} from '../shared/types.ts';
import {
  MAX_CHARS,
  MAX_TITLE_CHARS,
  MAX_WORDS,
  MIN_WORDS,
  validateSourceText,
} from '../shared/validation.ts';

export interface ComposerPrefill {
  title: string;
  sourceText: string;
  source?: SourceAttribution;
}

interface SessionComposerProps {
  voicesInfo: VoicesResponse | null;
  prefill?: ComposerPrefill | null;
  submitting: boolean;
  serverError: string | null;
  onCancel: () => void;
  onSubmit: (payload: {
    title: string;
    sourceText: string;
    voiceId: VoiceId;
    profile: SpeechProfile;
    generateImmediately: boolean;
    source?: SourceAttribution;
  }) => void;
}

export const SessionComposer: React.FC<SessionComposerProps> = ({
  voicesInfo,
  prefill,
  submitting,
  serverError,
  onCancel,
  onSubmit,
}) => {
  const [title, setTitle] = useState(prefill?.title ?? '');
  const [sourceText, setSourceText] = useState(
    prefill?.sourceText ?? SAMPLE_PASSAGES[0]?.sourceText ?? '',
  );
  const [sourceAttribution, setSourceAttribution] = useState<SourceAttribution | undefined>(
    prefill?.source,
  );
  const [voiceId, setVoiceId] = useState<VoiceId>('Kore');
  const [profile, setProfile] = useState<SpeechProfile>('shadowing-natural');
  const [showNormalizedPreview, setShowNormalizedPreview] = useState(false);

  useEffect(() => {
    if (prefill) {
      setTitle(prefill.title);
      setSourceText(prefill.sourceText);
      setSourceAttribution(prefill.source);
    }
  }, [prefill]);

  const validation = useMemo(() => validateSourceText(sourceText), [sourceText]);
  const normalizedPreview = useMemo(
    () => (showNormalizedPreview ? normalizeFrenchForSpeech(sourceText) : ''),
    [showNormalizedPreview, sourceText],
  );
  const ttsAvailable = voicesInfo?.ttsAvailable ?? false;

  const handleLoadSample = (sampleId: string) => {
    const sample = SAMPLE_PASSAGES.find((s) => s.id === sampleId);
    if (!sample) return;
    setTitle(sample.title);
    setSourceText(sample.sourceText);
    setSourceAttribution(undefined);
  };

  const handleSubmit = (generateImmediately: boolean) => {
    if (!validation.valid || submitting) return;
    onSubmit({
      title: title.trim(),
      sourceText,
      voiceId,
      profile,
      generateImmediately,
      source: sourceAttribution,
    });
  };

  return (
    <section className="mx-auto max-w-[1120px] px-6 py-10">
      <div className="mb-8 border-b border-[#E4E4E7] pb-6">
        <p className="text-xs font-medium tracking-wide text-[#52525B]">
          French Speaking Session · {MIN_WORDS} to {MAX_WORDS.toLocaleString('en-US')} words
        </p>
        <h1 className="mt-2 font-serif text-3xl font-semibold text-[#18181B]">
          Prepare a French passage for aloud repetition
        </h1>
        <p className="mt-2 max-w-2xl text-sm leading-relaxed text-[#52525B]">
          Paste your own French text, pick from today&apos;s Wikipedia tech queue, or load a
          curated sample below. Numbers, dates, and technical acronyms are expanded for French
          speech synthesis.
        </p>
      </div>

      {sourceAttribution && (
        <div className="mb-6 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#E4E4E7] bg-[#FFFFFF] px-4 py-3 text-xs text-[#52525B]">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-medium text-[#18181B]">
              Source: French Wikipedia ({sourceAttribution.title})
            </span>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums">rev #{sourceAttribution.revisionId}</span>
            <span aria-hidden="true">·</span>
            <span>{sourceAttribution.license}</span>
            <a
              href={sourceAttribution.url}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 font-medium text-[#1D4ED8] hover:underline"
            >
              <span>Article</span>
              <ExternalLink className="h-3 w-3" />
            </a>
          </div>

          <button
            type="button"
            onClick={() => setSourceAttribution(undefined)}
            className="text-xs font-medium text-[#52525B] hover:text-[#18181B]"
          >
            Unlink source
          </button>
        </div>
      )}

      {voicesInfo && !voicesInfo.ttsAvailable && (
        <div
          role="status"
          className="mb-6 flex items-start gap-3 rounded-lg border border-[#F59E0B]/40 bg-[#FFFBEB] px-4 py-3 text-sm text-[#92400E]"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-[#B45309]" />
          <div>
            <p className="font-medium">Audio synthesis unavailable</p>
            <p className="mt-0.5 text-xs leading-relaxed">
              The server does not currently have a Gemini API key configured. You can still validate
              and save draft sessions, and generate audio once TTS is enabled on the server.
            </p>
          </div>
        </div>
      )}

      {serverError && (
        <div
          role="alert"
          className="mb-6 flex items-start gap-3 rounded-lg border border-[#BE123C]/30 bg-[#FFF1F2] px-4 py-3 text-sm text-[#9F1239]"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-[#BE123C]" />
          <span>{serverError}</span>
        </div>
      )}

      <div className="grid grid-cols-1 gap-8 lg:grid-cols-12">
        <div className="space-y-5 lg:col-span-8">
          <div>
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-medium text-[#52525B]">Starter French Passages</span>
              <div className="flex flex-wrap items-center gap-2">
                {SAMPLE_PASSAGES.map((sample) => (
                  <button
                    key={sample.id}
                    type="button"
                    onClick={() => handleLoadSample(sample.id)}
                    className="rounded-md border border-[#E4E4E7] bg-[#FFFFFF] px-3 py-1.5 text-xs font-medium text-[#18181B] whitespace-nowrap shrink-0 hover:border-[#1D4ED8] hover:text-[#1D4ED8] transition-colors"
                  >
                    {sample.title}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div>
            <label
              htmlFor="session-title"
              className="block text-sm font-medium text-[#18181B]"
            >
              Session title <span className="font-normal text-[#71717A]">(optional)</span>
            </label>
            <input
              id="session-title"
              type="text"
              maxLength={MAX_TITLE_CHARS}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Auto-generated from the opening words if left blank"
              className="mt-1.5 w-full rounded-lg border border-[#E4E4E7] bg-[#FFFFFF] px-3.5 py-2.5 text-sm text-[#18181B] placeholder:text-[#A1A1AA] focus:border-[#1D4ED8] focus:outline-none"
            />
          </div>

          <div>
            <div className="flex items-baseline justify-between gap-4">
              <label
                htmlFor="source-text"
                className="block text-sm font-medium text-[#18181B]"
              >
                French source text
              </label>
              <div className="font-mono text-xs text-[#52525B] tabular-nums">
                <span>
                  {validation.wordCount} / {MIN_WORDS}–{MAX_WORDS} words
                </span>
                <span aria-hidden="true" className="mx-2 text-[#D4D4D8]">
                  ·
                </span>
                <span>
                  {validation.charCount.toLocaleString('en-US')} /{' '}
                  {MAX_CHARS.toLocaleString('en-US')} chars
                </span>
              </div>
            </div>

            <textarea
              id="source-text"
              rows={11}
              value={sourceText}
              onChange={(e) => setSourceText(e.target.value)}
              placeholder={`Paste or type a French passage between ${MIN_WORDS} and ${MAX_WORDS.toLocaleString('en-US')} words...`}
              className="mt-1.5 w-full rounded-lg border border-[#E4E4E7] bg-[#FFFFFF] px-4 py-3 font-serif text-base leading-relaxed text-[#18181B] placeholder:text-[#A1A1AA] focus:border-[#1D4ED8] focus:outline-none"
            />

            <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex items-start gap-2">
                {validation.valid ? (
                  <>
                    <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[#047857]" />
                    <span className="text-[#047857]">
                      Valid French passage · ready to segment and synthesize
                    </span>
                  </>
                ) : (
                  <>
                    <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-[#BE123C]" />
                    <span className="text-[#BE123C]">
                      {validation.error?.message ?? 'Check text length and French language content.'}
                    </span>
                  </>
                )}
              </div>

              <button
                type="button"
                onClick={() => setShowNormalizedPreview((v) => !v)}
                className="inline-flex items-center gap-1 font-medium text-[#52525B] hover:text-[#18181B]"
              >
                <span>Spoken normalization preview</span>
                {showNormalizedPreview ? (
                  <ChevronUp className="h-3.5 w-3.5" />
                ) : (
                  <ChevronDown className="h-3.5 w-3.5" />
                )}
              </button>
            </div>

            {showNormalizedPreview && (
              <div className="mt-3 rounded-lg border border-[#E4E4E7] bg-[#FFFFFF] p-4">
                <p className="mb-1.5 text-xs font-medium text-[#52525B]">
                  Normalized text sent to French TTS (numbers, dates &amp; acronyms expanded)
                </p>
                <p className="whitespace-pre-line text-sm leading-relaxed text-[#18181B]">
                  {normalizedPreview}
                </p>
              </div>
            )}
          </div>
        </div>

        <aside className="space-y-6 rounded-lg border border-[#E4E4E7] bg-[#FFFFFF] p-6 lg:col-span-4 lg:self-start">
          <div>
            <h2 className="text-sm font-semibold text-[#18181B]">Model Voice &amp; Pace</h2>
            <p className="mt-1 text-xs leading-relaxed text-[#52525B]">
              Choose the French narrator voice and delivery cadence for the model segments.
            </p>
          </div>

          <div className="space-y-2">
            <label
              htmlFor="voice-select"
              className="block text-xs font-medium text-[#52525B]"
            >
              Voice
            </label>
            <select
              id="voice-select"
              value={voiceId}
              onChange={(e) => setVoiceId(e.target.value as VoiceId)}
              className="w-full rounded-lg border border-[#E4E4E7] bg-[#FFFFFF] px-3 py-2 text-sm text-[#18181B] focus:border-[#1D4ED8] focus:outline-none"
            >
              {(voicesInfo?.voices ?? [
                { id: 'Kore', label: 'Kore', description: 'Warm, clear studio articulation' },
                { id: 'Zephyr', label: 'Zephyr', description: 'Light, crisp conversational tone' },
                { id: 'Puck', label: 'Puck', description: 'Energetic, expressive cadence' },
                { id: 'Charon', label: 'Charon', description: 'Measured, deep baritone timbre' },
                { id: 'Fenrir', label: 'Fenrir', description: 'Resonant, steady narrative voice' },
              ]).map((v) => (
                <option key={v.id} value={v.id}>
                  {v.label} — {v.description}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-2">
            <span className="block text-xs font-medium text-[#52525B]">Speech Profile</span>
            <div className="space-y-2">
              {(voicesInfo?.profiles ?? [
                {
                  id: 'comprehension',
                  label: 'Comprehension',
                  paceHint: '120–135 wpm · reinforced pauses',
                },
                {
                  id: 'shadowing-natural',
                  label: 'Shadowing Natural',
                  paceHint: '145–165 wpm · natural liaisons',
                },
                {
                  id: 'challenge',
                  label: 'Challenge',
                  paceHint: '165–185 wpm · brisk native pace',
                },
              ]).map((p) => {
                const selected = profile === p.id;
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => setProfile(p.id)}
                    className={`w-full rounded-lg border px-3.5 py-2.5 text-left transition-colors ${
                      selected
                        ? 'border-[#1D4ED8] bg-[#EFF6FF]'
                        : 'border-[#E4E4E7] bg-[#FFFFFF] hover:border-[#A1A1AA]'
                    }`}
                  >
                    <div className="text-sm font-medium text-[#18181B]">{p.label}</div>
                    <div className="mt-0.5 text-xs text-[#52525B]">{p.paceHint}</div>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="border-t border-[#E4E4E7] pt-5 space-y-2.5">
            <button
              type="button"
              disabled={!validation.valid || submitting || !ttsAvailable}
              onClick={() => handleSubmit(true)}
              className="flex w-full items-center justify-center gap-2 rounded-lg bg-[#1D4ED8] px-4 py-2.5 text-sm font-medium text-white whitespace-nowrap hover:bg-[#1E40AF] disabled:cursor-not-allowed disabled:bg-[#93C5FD] transition-colors"
            >
              <Volume2 className="h-4 w-4 shrink-0" />
              <span>{submitting ? 'Creating…' : 'Create & Generate Audio'}</span>
            </button>

            <button
              type="button"
              disabled={!validation.valid || submitting}
              onClick={() => handleSubmit(false)}
              className="w-full rounded-lg border border-[#E4E4E7] bg-[#FFFFFF] px-4 py-2 text-sm font-medium text-[#18181B] whitespace-nowrap hover:bg-[#F4F4F5] disabled:cursor-not-allowed disabled:text-[#A1A1AA] transition-colors"
            >
              Save as Draft Only
            </button>

            <button
              type="button"
              onClick={onCancel}
              className="w-full py-1.5 text-xs font-medium text-[#52525B] hover:text-[#18181B] transition-colors"
            >
              Back to Sessions
            </button>
          </div>
        </aside>
      </div>
    </section>
  );
};
