import React, { useEffect, useId, useRef, useState } from 'react';
import { Html5Qrcode } from 'html5-qrcode';
import { Camera, ClipboardPaste, X } from 'lucide-react';

interface Props {
  open: boolean;
  onClose: () => void;
  onScanSuccess: (decodedText: string) => void;
}

export const QrScannerModal: React.FC<Props> = ({ open, onClose, onScanSuccess }) => {
  const rawId = useId();
  const readerElementId = `ucc-qr-reader-${rawId.replace(/[^a-zA-Z0-9]/g, '')}`;
  const scannerRef = useRef<Html5Qrcode | null>(null);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [manualPayload, setManualPayload] = useState('');

  useEffect(() => {
    if (!open) return;
    let active = true;
    setCameraError(null);

    const startScanner = async () => {
      try {
        const html5Qr = new Html5Qrcode(readerElementId);
        scannerRef.current = html5Qr;
        await html5Qr.start(
          { facingMode: 'environment' },
          { fps: 10, qrbox: { width: 220, height: 220 } },
          (decodedText) => {
            if (!active) return;
            active = false;
            void html5Qr.stop().catch(() => {});
            onScanSuccess(decodedText);
          },
          () => {
            // Frame scan miss is expected while aligning QR code
          }
        );
      } catch (err) {
        if (!active) return;
        const msg =
          err instanceof Error ? err.message : 'Unable to access rear camera in this browser.';
        setCameraError(msg);
      }
    };

    const timer = window.setTimeout(() => {
      void startScanner();
    }, 120);

    return () => {
      active = false;
      window.clearTimeout(timer);
      const instance = scannerRef.current;
      scannerRef.current = null;
      if (instance && instance.isScanning) {
        void instance.stop().catch(() => {});
      }
    };
  }, [open, onScanSuccess, readerElementId]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/65 backdrop-blur-xs p-4">
      <div className="w-full max-w-md rounded-2xl bg-white border border-slate-200 overflow-hidden">
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100">
          <div className="flex items-center gap-2">
            <Camera className="w-4 h-4 text-[#0B2545]" />
            <h3 className="text-base font-semibold text-slate-900">Scan Dynamic TOTP QR</h3>
          </div>
          <button
            onClick={onClose}
            aria-label="Close scanner"
            className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          <div className="rounded-xl overflow-hidden bg-slate-950 min-h-[240px] flex items-center justify-center relative">
            <div id={readerElementId} className="w-full" />
            {cameraError && (
              <div className="p-5 text-center text-xs text-slate-200 space-y-2">
                <p className="font-semibold text-white">Camera preview unavailable</p>
                <p className="text-slate-400">{cameraError}</p>
                <p className="text-slate-300">
                  Use the QR payload field below or enter the lecturer&apos;s rotating alphanumeric code.
                </p>
              </div>
            )}
          </div>

          <div className="border-t border-slate-100 pt-4">
            <label className="block text-xs font-medium text-slate-600 mb-1.5">
              Or paste scanned QR payload URI (for desktop testing)
            </label>
            <div className="flex gap-2">
              <input
                type="text"
                value={manualPayload}
                onChange={(e) => setManualPayload(e.target.value)}
                placeholder="ucc-attend://v1?s=...&c=123456&t=..."
                className="flex-1 rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#0B2545]"
              />
              <button
                type="button"
                onClick={() => {
                  if (manualPayload.trim()) {
                    onScanSuccess(manualPayload.trim());
                    setManualPayload('');
                  }
                }}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#0B2545] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#133866] cursor-pointer whitespace-nowrap shrink-0"
              >
                <ClipboardPaste className="w-3.5 h-3.5" />
                Submit
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
