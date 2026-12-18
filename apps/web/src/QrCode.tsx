import { useEffect, useRef, useState } from 'react';

type QrCodeProps = { value: string; label?: string };
type QrCodeConstructor = new (element: HTMLElement, options: { text: string; width: number; height: number }) => unknown;
type QrWindow = Window & { QRCode?: QrCodeConstructor };

const QR_SCRIPT = 'https://cdnjs.cloudflare.com/ajax/libs/qrcodejs/1.0.0/qrcode.min.js';

function loadQrLibrary(): Promise<QrCodeConstructor> {
  return new Promise((resolve, reject) => {
    const current = window as QrWindow;
    if (current.QRCode) { resolve(current.QRCode); return; }
    let script = document.querySelector<HTMLScriptElement>(`script[src="${QR_SCRIPT}"]`);
    if (!script) {
      script = document.createElement('script');
      script.src = QR_SCRIPT;
      script.async = true;
      script.crossOrigin = 'anonymous';
      document.head.appendChild(script);
    }
    script.addEventListener('load', () => {
      const constructor = (window as QrWindow).QRCode;
      if (constructor) resolve(constructor);
      else reject(new Error('QR code library could not be initialized.'));
    }, { once: true });
    script.addEventListener('error', () => reject(new Error('Unable to load the QR code generator. Check your internet connection and try again.')), { once: true });
  });
}

export default function QrCode({ value, label = 'EventPilot QR ticket' }: QrCodeProps) {
  const targetRef = useRef<HTMLDivElement>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    const target = targetRef.current;
    if (!target || !value) return;
    target.replaceChildren();
    setError('');
    loadQrLibrary().then((QRCode) => {
      if (!active || !targetRef.current) return;
      targetRef.current.replaceChildren();
      new QRCode(targetRef.current, { text: value, width: 240, height: 240 });
    }).catch((reason: Error) => {
      if (active) setError(reason.message);
    });
    return () => { active = false; };
  }, [value]);

  return <div className="eventpilot-qr-ticket">
    <div ref={targetRef} role="img" aria-label={label} />
    {error && <p className="alert alert-error">{error}</p>}
  </div>;
}
