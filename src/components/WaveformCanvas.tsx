import React, { useEffect, useRef, useState } from 'react';
import { formatTimestamp } from '../shared/segmentIntegrity.ts';
import type { LessonSegment } from '../shared/shadowingTypes.ts';

interface WaveformCanvasProps {
  peaks: number[];
  durationMs: number;
  currentTimeMs: number;
  segments: LessonSegment[];
  selectedSegmentId: string | null;
  invalidSegmentIds: Set<string>;
  zoom: number;
  onSeek: (timeMs: number) => void;
  onSelectSegment: (segmentId: string) => void;
  onUpdateSegmentBounds: (segmentId: string, startMs: number, endMs: number) => void;
}

type DragState =
  | {
      segmentId: string;
      edge: 'start' | 'end';
      minMs: number;
      maxMs: number;
    }
  | null;

const CANVAS_HEIGHT = 132;
const HANDLE_HIT_PX = 8;

interface CanvasPalette {
  surface: string;
  primary: string;
  error: string;
  onSurface: string;
  onSurfaceVariant: string;
  outlineVariant: string;
}

function readToken(element: HTMLElement, token: string, fallback: string): string {
  const value = getComputedStyle(element).getPropertyValue(token).trim();
  return value || fallback;
}

function withAlpha(color: string, alpha: number): string {
  const hex = color.replace('#', '').trim();
  if (/^[0-9a-fA-F]{3}$/.test(hex) || /^[0-9a-fA-F]{6}$/.test(hex)) {
    const full =
      hex.length === 3
        ? hex
            .split('')
            .map((c) => c + c)
            .join('')
        : hex;
    const r = Number.parseInt(full.slice(0, 2), 16);
    const g = Number.parseInt(full.slice(2, 4), 16);
    const b = Number.parseInt(full.slice(4, 6), 16);
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
  }
  return color;
}

function readPalette(element: HTMLElement): CanvasPalette {
  return {
    surface: readToken(element, '--md-sys-color-surface-container-low', '#f1f4f9'),
    primary: readToken(element, '--md-sys-color-primary', '#1b4fd6'),
    error: readToken(element, '--md-sys-color-error', '#ba1a1a'),
    onSurface: readToken(element, '--md-sys-color-on-surface', '#191c20'),
    onSurfaceVariant: readToken(element, '--md-sys-color-on-surface-variant', '#44474e'),
    outlineVariant: readToken(element, '--md-sys-color-outline-variant', '#c4c7cf'),
  };
}

export const WaveformCanvas: React.FC<WaveformCanvasProps> = ({
  peaks,
  durationMs,
  currentTimeMs,
  segments,
  selectedSegmentId,
  invalidSegmentIds,
  zoom,
  onSeek,
  onSelectSegment,
  onUpdateSegmentBounds,
}) => {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [containerWidth, setContainerWidth] = useState(800);
  const [dragState, setDragState] = useState<DragState>(null);
  const [themeVersion, setThemeVersion] = useState(0);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const updateWidth = () => {
      setContainerWidth(Math.max(320, el.clientWidth));
    };
    updateWidth();
    const ro = new ResizeObserver(updateWidth);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // The canvas paints with CSS design tokens; repaint when the color scheme flips.
  useEffect(() => {
    const observer = new MutationObserver(() => setThemeVersion((v) => v + 1));
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
    return () => observer.disconnect();
  }, []);

  const totalWidth = Math.max(containerWidth, Math.round(containerWidth * zoom));
  const safeDuration = Math.max(100, durationMs);

  const msToX = (ms: number) => (Math.max(0, Math.min(safeDuration, ms)) / safeDuration) * totalWidth;
  const xToMs = (x: number) =>
    Math.round(Math.max(0, Math.min(safeDuration, (x / totalWidth) * safeDuration)));

  useEffect(() => {
    const canvas = canvasRef.current;
    const container = scrollRef.current;
    if (!canvas || !container) return;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(totalWidth * dpr);
    canvas.height = Math.round(CANVAS_HEIGHT * dpr);
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const palette = readPalette(container);

    // Fond de la piste
    ctx.fillStyle = palette.surface;
    ctx.fillRect(0, 0, totalWidth, CANVAS_HEIGHT);

    // Régions de segments
    for (const seg of segments) {
      const x1 = msToX(seg.startMs);
      const x2 = msToX(seg.endMs);
      const w = Math.max(2, x2 - x1);
      const isSelected = seg.id === selectedSegmentId;
      const isInvalid = invalidSegmentIds.has(seg.id);

      if (isInvalid) {
        ctx.fillStyle = withAlpha(palette.error, 0.14);
      } else if (isSelected) {
        ctx.fillStyle = withAlpha(palette.primary, 0.16);
      } else {
        ctx.fillStyle = withAlpha(palette.onSurface, 0.05);
      }
      ctx.fillRect(x1, 18, w, CANVAS_HEIGHT - 18);

      // Bordures gauche/droite (poignées)
      ctx.fillStyle = isInvalid
        ? palette.error
        : isSelected
          ? palette.primary
          : withAlpha(palette.onSurfaceVariant, 0.55);
      ctx.fillRect(x1, 18, 2, CANVAS_HEIGHT - 18);
      ctx.fillRect(x2 - 2, 18, 2, CANVAS_HEIGHT - 18);

      // Étiquette de numéro de segment en haut
      if (w >= 26) {
        ctx.fillStyle = isInvalid
          ? palette.error
          : isSelected
            ? palette.primary
            : palette.onSurfaceVariant;
        ctx.font = '500 10px "IBM Plex Mono", monospace';
        ctx.fillText(`#${seg.order + 1}`, x1 + 5, 31);
      }
    }

    // Graduations temporelles
    ctx.fillStyle = withAlpha(palette.outlineVariant, 0.75);
    ctx.fillRect(0, 0, totalWidth, 18);
    const stepSec = zoom >= 4 ? 2 : zoom >= 2 ? 5 : safeDuration > 120000 ? 30 : 10;
    ctx.fillStyle = palette.onSurfaceVariant;
    ctx.font = '400 10px "IBM Plex Mono", monospace';
    for (let s = 0; s * 1000 <= safeDuration; s += stepSec) {
      const tx = msToX(s * 1000);
      ctx.fillRect(tx, 13, 1, 5);
      if (tx < totalWidth - 36) {
        ctx.fillText(formatTimestamp(s * 1000).replace(/\.\d$/, ''), tx + 3, 12);
      }
    }

    // Forme d'onde (enveloppe symétrique)
    const centerY = 18 + (CANVAS_HEIGHT - 18) / 2;
    const maxAmp = (CANVAS_HEIGHT - 36) / 2;
    const barStep = 3;
    const barWidth = 2;

    if (peaks.length > 0) {
      for (let x = 0; x < totalWidth; x += barStep) {
        const ratio = x / totalWidth;
        const peakIdx = Math.min(peaks.length - 1, Math.floor(ratio * peaks.length));
        const peak = peaks[peakIdx] ?? 0;
        const h = Math.max(2, peak * maxAmp * 2);
        const msAtX = (x / totalWidth) * safeDuration;
        const inSelected = segments.some(
          (s) => s.id === selectedSegmentId && msAtX >= s.startMs && msAtX <= s.endMs,
        );
        ctx.fillStyle = inSelected
          ? withAlpha(palette.primary, 0.8)
          : withAlpha(palette.onSurfaceVariant, 0.5);
        ctx.fillRect(x, centerY - h / 2, barWidth, h);
      }
    } else {
      ctx.fillStyle = withAlpha(palette.onSurface, 0.18);
      ctx.fillRect(0, centerY - 1, totalWidth, 2);
    }

    // Curseur de lecture (playhead)
    const px = msToX(currentTimeMs);
    ctx.fillStyle = palette.onSurface;
    ctx.fillRect(px - 1, 0, 2, CANVAS_HEIGHT);
  }, [
    currentTimeMs,
    invalidSegmentIds,
    peaks,
    safeDuration,
    segments,
    selectedSegmentId,
    themeVersion,
    totalWidth,
    zoom,
  ]);

  const getPointerX = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    return e.clientX - rect.left;
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const x = getPointerX(e);
    const ms = xToMs(x);

    // 1. Tester les poignées des bords de segments
    for (let i = 0; i < segments.length; i += 1) {
      const seg = segments[i];
      if (!seg) continue;
      const x1 = msToX(seg.startMs);
      const x2 = msToX(seg.endMs);
      const prevEnd = i > 0 ? (segments[i - 1]?.endMs ?? 0) : 0;
      const nextStart = i < segments.length - 1 ? (segments[i + 1]?.startMs ?? safeDuration) : safeDuration;

      if (Math.abs(x - x1) <= HANDLE_HIT_PX) {
        onSelectSegment(seg.id);
        setDragState({
          segmentId: seg.id,
          edge: 'start',
          minMs: prevEnd,
          maxMs: Math.max(prevEnd, seg.endMs - 200),
        });
        e.currentTarget.setPointerCapture(e.pointerId);
        return;
      }

      if (Math.abs(x - x2) <= HANDLE_HIT_PX) {
        onSelectSegment(seg.id);
        setDragState({
          segmentId: seg.id,
          edge: 'end',
          minMs: Math.min(nextStart, seg.startMs + 200),
          maxMs: nextStart,
        });
        e.currentTarget.setPointerCapture(e.pointerId);
        return;
      }
    }

    // 2. Sinon sélectionner le segment sous le curseur et déplacer la lecture
    const hitSeg = segments.find((s) => ms >= s.startMs && ms <= s.endMs);
    if (hitSeg) {
      onSelectSegment(hitSeg.id);
    }
    onSeek(ms);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const x = getPointerX(e);
    if (dragState) {
      const rawMs = xToMs(x);
      const clamped = Math.max(dragState.minMs, Math.min(dragState.maxMs, rawMs));
      const target = segments.find((s) => s.id === dragState.segmentId);
      if (!target) return;
      if (dragState.edge === 'start') {
        onUpdateSegmentBounds(target.id, clamped, target.endMs);
      } else {
        onUpdateSegmentBounds(target.id, target.startMs, clamped);
      }
      return;
    }

    // Curseur ew-resize au survol d'une poignée
    const overHandle = segments.some((s) => {
      const x1 = msToX(s.startMs);
      const x2 = msToX(s.endMs);
      return Math.abs(x - x1) <= HANDLE_HIT_PX || Math.abs(x - x2) <= HANDLE_HIT_PX;
    });
    e.currentTarget.style.cursor = overHandle ? 'ew-resize' : 'pointer';
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (dragState) {
      setDragState(null);
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    }
  };

  return (
    <div
      ref={scrollRef}
      className="w-full overflow-x-auto rounded-lg border border-outline-variant bg-surface-container-low"
    >
      <canvas
        ref={canvasRef}
        style={{ width: `${totalWidth}px`, height: `${CANVAS_HEIGHT}px` }}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        className="block touch-none select-none"
        aria-label="Forme d’onde audio interactive des segments"
      />
    </div>
  );
};
