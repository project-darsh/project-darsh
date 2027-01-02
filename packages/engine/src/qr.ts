import qrcode from 'qrcode-generator';

/** Clear space that phones need around a code, in modules. */
const QUIET = 4;

/** A QR code as one path, with its clear space inside the given square. Medium error correction survives some damage. */
export function qrCode(text: string, x: number, y: number, size: number): string {
  const code = qrcode(0, 'M');
  code.addData(text);
  code.make();
  const n = code.getModuleCount();
  const m = size / (n + 2 * QUIET);
  const at = (v: number) => (Math.round(v * 1000) / 1000).toString();
  let d = '';
  for (let row = 0; row < n; row++)
    for (let col = 0; col < n; col++) {
      if (!code.isDark(row, col)) continue;
      const from = col;
      while (col + 1 < n && code.isDark(row, col + 1)) col++;
      const width = at((col + 1 - from) * m);
      d += `M${at(x + (QUIET + from) * m)} ${at(y + (QUIET + row) * m)}h${width}v${at(m)}h-${width}z`;
    }
  return `<path d="${d}"/>`;
}
