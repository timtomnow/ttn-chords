// A QR code drawn as SVG (qrcode-generator does the encoding). Medium error
// correction, a quiet-zone margin, and currentColor-free black-on-white so it
// scans in dark mode too.

import { useMemo } from 'react';
import qrcode from 'qrcode-generator';

export function QrCode({ value, size = 192, title }: { value: string; size?: number; title?: string }) {
  const { n, path } = useMemo(() => {
    const qr = qrcode(0, 'M');
    qr.addData(value);
    qr.make();
    const count = qr.getModuleCount();
    let d = '';
    for (let r = 0; r < count; r++) {
      for (let c = 0; c < count; c++) if (qr.isDark(r, c)) d += `M${c + 4} ${r + 4}h1v1h-1z`;
    }
    return { n: count + 8, path: d };
  }, [value]);
  return (
    <svg
      viewBox={`0 0 ${n} ${n}`}
      width={size}
      height={size}
      role="img"
      aria-label={title ?? 'QR code'}
      shapeRendering="crispEdges"
      className="rounded-lg"
    >
      <rect width={n} height={n} fill="#fff" />
      <path d={path} fill="#000" />
    </svg>
  );
}
