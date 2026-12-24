import React, { useEffect, useState } from 'react';
import { Check, Copy, Download, X } from 'lucide-react';
import { usePWAInstall } from '../pwa/usePWAInstall.ts';

export const PWAInstallButton: React.FC = () => {
  const { isInstallable, isInstalled, isIOS, isInIframe, standaloneUrl, install } =
    usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!showGuide) {
      setCopied(false);
      return;
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setShowGuide(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [showGuide]);

  if (isInstalled) {
    return null;
  }

  const handleClick = () => {
    if (!isInIframe && isInstallable) {
      void install();
    } else {
      setShowGuide(true);
    }
  };

  const handleCopyUrl = async () => {
    if (!standaloneUrl) return;
    try {
      await navigator.clipboard.writeText(standaloneUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // Fallback if clipboard API is restricted inside a sandboxed iframe
      const input = document.getElementById('standalone-app-url') as HTMLInputElement | null;
      input?.select();
    }
  };

  return (
    <>
      <button
        type="button"
        onClick={handleClick}
        className="inline-flex items-center gap-1.5 rounded-lg border border-[#E4E4E7] bg-[#FFFFFF] px-3 py-2 text-xs font-medium text-[#18181B] whitespace-nowrap shrink-0 hover:border-[#1D4ED8] hover:text-[#1D4ED8] transition-colors"
      >
        <Download className="h-3.5 w-3.5 shrink-0" />
        <span>Install App</span>
      </button>

      {showGuide && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="pwa-install-guide-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#18181B]/40 p-4"
          onClick={() => setShowGuide(false)}
        >
          <div
            className="w-full max-w-md rounded-lg border border-[#E4E4E7] bg-[#FFFFFF] p-6"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="text-xs font-medium text-[#52525B]">
                  {isInIframe ? 'Preview Frame Detected' : 'Optional Desktop App'}
                </p>
                <h2
                  id="pwa-install-guide-title"
                  className="mt-1 font-serif text-xl font-semibold text-[#18181B]"
                >
                  {isInIframe
                    ? 'Open Standalone URL to Install'
                    : isIOS
                      ? 'Add to iPhone or iPad'
                      : 'Install on Windows (No Download Needed)'}
                </h2>
              </div>
              <button
                type="button"
                aria-label="Close install guide"
                onClick={() => setShowGuide(false)}
                className="rounded-lg p-1 text-[#52525B] hover:bg-[#F4F4F5] hover:text-[#18181B] transition-colors"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {isInIframe ? (
              <div className="mt-4 space-y-3 text-sm leading-relaxed text-[#52525B]">
                <p>
                  This preview runs inside an embedded frame, so Edge or Chrome&apos;s browser menu
                  would install the parent workspace instead of{' '}
                  <strong className="font-medium text-[#18181B]">Parlons Français</strong>.
                </p>
                <p>
                  Publish the app to its own live URL (or open the standalone link below directly in
                  a new Windows browser tab), then click{' '}
                  <strong className="font-medium text-[#18181B]">Install App</strong> from that
                  tab to install Parlons Français with its cobalt PF icon.
                </p>

                {standaloneUrl && (
                  <div className="flex items-center gap-2 pt-1">
                    <input
                      id="standalone-app-url"
                      type="text"
                      readOnly
                      value={standaloneUrl}
                      aria-label="Standalone app URL"
                      className="min-w-0 flex-1 rounded-lg border border-[#E4E4E7] bg-[#FAF9F6] px-3 py-2 font-mono text-xs text-[#18181B] focus:border-[#1D4ED8] focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => void handleCopyUrl()}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-[#E4E4E7] bg-[#FFFFFF] px-3 py-2 text-xs font-medium text-[#18181B] whitespace-nowrap shrink-0 hover:border-[#1D4ED8] hover:text-[#1D4ED8] transition-colors"
                    >
                      {copied ? (
                        <>
                          <Check className="h-3.5 w-3.5 text-[#047857]" />
                          <span className="text-[#047857]">Copied</span>
                        </>
                      ) : (
                        <>
                          <Copy className="h-3.5 w-3.5" />
                          <span>Copy URL</span>
                        </>
                      )}
                    </button>
                  </div>
                )}

                <p className="border-t border-[#E4E4E7] pt-3 text-xs text-[#52525B]">
                  Note: Dexie.js sessions saved in a browser are stored per URL, so use your
                  published live URL as your permanent practice link.
                </p>
              </div>
            ) : isIOS ? (
              <ol className="mt-4 list-decimal space-y-2 pl-5 text-sm leading-relaxed text-[#52525B]">
                <li>
                  Tap the <strong className="font-medium text-[#18181B]">Share</strong> button in
                  Safari&apos;s toolbar.
                </li>
                <li>
                  Scroll down and choose{' '}
                  <strong className="font-medium text-[#18181B]">Add to Home Screen</strong>.
                </li>
                <li>
                  Open <strong className="font-medium text-[#18181B]">Parlons</strong> from your
                  home screen in full standalone mode.
                </li>
              </ol>
            ) : (
              <div className="mt-4 space-y-3 text-sm leading-relaxed text-[#52525B]">
                <p>
                  Parlons Français runs right inside Microsoft Edge or Google Chrome with zero
                  extra software to install. To pin it as a standalone Windows app:
                </p>
                <ol className="list-decimal space-y-2 pl-5">
                  <li>
                    <strong className="font-medium text-[#18181B]">Microsoft Edge:</strong> click
                    the <strong className="font-medium text-[#18181B]">…</strong> menu →{' '}
                    <strong className="font-medium text-[#18181B]">Apps</strong> →{' '}
                    <strong className="font-medium text-[#18181B]">
                      Install this site as an app
                    </strong>
                    .
                  </li>
                  <li>
                    <strong className="font-medium text-[#18181B]">Google Chrome:</strong> click
                    the install icon on the right side of the address bar (or{' '}
                    <strong className="font-medium text-[#18181B]">
                      ⋮ → Cast, save, and share → Install page as app
                    </strong>
                    ).
                  </li>
                </ol>
                <p className="border-t border-[#E4E4E7] pt-3 text-xs text-[#52525B]">
                  Saved sessions, rounds, and downloaded MP3s work offline from your browser.
                  Generating new Gemini audio or refreshing Wikipedia picks requires an internet
                  connection.
                </p>
              </div>
            )}

            <div className="mt-5 flex justify-end">
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                className="rounded-lg bg-[#1D4ED8] px-4 py-2 text-xs font-medium text-white hover:bg-[#1E40AF] transition-colors"
              >
                Done
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
