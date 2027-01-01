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

  const totalWidth = Math.max(containerWidth, Math.round(containerWidth * zoom));
  const safeDuration = Math.max(100, durationMs);

  const msToX = (ms: number) => (Math.max(0, Math.min(safeDuration, ms)) / safeDuration) * totalWidth;
  const xToMs = (x: number) =>
    Math.round(Math.max(0, Math.min(safeDuration, (x / totalWidth) * safeDuration)));

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(totalWidth * dpr);
    canvas.height = Math.round(CANVAS_HEIGHT * dpr);
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    // Fond neutre papier
    ctx.fillStyle = '#FAF9F6';
    ctx.fillRect(0, 0, totalWidth, CANVAS_HEIGHT);

    // Régions de segments
    for (const seg of segments) {
      const x1 = msToX(seg.startMs);
      const x2 = msToX(seg.endMs);
      const w = Math.max(2, x2 - x1);
      const isSelected = seg.id === selectedSegmentId;
      const isInvalid = invalidSegmentIds.has(seg.id);

      if (isInvalid) {
        ctx.fillStyle = 'rgba(190, 18, 60, 0.14)';
      } else if (isSelected) {
        ctx.fillStyle = 'rgba(29, 78, 216, 0.16)';
      } else {
        ctx.fillStyle = 'rgba(24, 24, 27, 0.05)';
      }
      ctx.fillRect(x1, 18, w, CANVAS_HEIGHT - 18);

      // Bordures gauche/droite (poignées)
      ctx.fillStyle = isInvalid
        ? '#BE123C'
        : isSelected
          ? '#1D4ED8'
          : 'rgba(82, 82, 91, 0.55)';
      ctx.fillRect(x1, 18, 2, CANVAS_HEIGHT - 18);
      ctx.fillRect(x2 - 2, 18, 2, CANVAS_HEIGHT - 18);

      // Étiquette de numéro de segment en haut
      if (w >= 26) {
        ctx.fillStyle = isInvalid ? '#BE123C' : isSelected ? '#1D4ED8' : '#52525B';
        ctx.font = '500 10px "IBM Plex Mono", monospace';
        ctx.fillText(`#${seg.order + 1}`, x1 + 5, 31);
      }
    }

    // Graduations temporelles
    ctx.fillStyle = '#E4E4E7';
    ctx.fillRect(0, 0, totalWidth, 18);
    const stepSec = zoom >= 4 ? 2 : zoom >= 2 ? 5 : safeDuration > 120000 ? 30 : 10;
    ctx.fillStyle = '#52525B';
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
        ctx.fillStyle = inSelected ? 'rgba(29, 78, 216, 0.72)' : 'rgba(24, 24, 27, 0.42)';
        ctx.fillRect(x, centerY - h / 2, barWidth, h);
      }
    } else {
      ctx.fillStyle = 'rgba(24, 24, 27, 0.16)';
      ctx.fillRect(0, centerY - 1, totalWidth, 2);
    }

    // Curseur de lecture (playhead)
    const px = msToX(currentTimeMs);
    ctx.fillStyle = '#18181B';
    ctx.fillRect(px - 1, 0, 2, CANVAS_HEIGHT);
  }, [
    currentTimeMs,
    invalidSegmentIds,
    peaks,
    safeDuration,
    segments,
    selectedSegmentId,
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
      className="w-full overflow-x-auto rounded-lg border border-[#E4E4E7] bg-[#FAF9F6]"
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
