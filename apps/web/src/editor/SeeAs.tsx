/** Ways to look at the sheet. They change nothing on it. */
export const VIEWS = {
  normal: 'Normal colours',
  grey: 'Greyscale',
  deutan: 'No green sense',
  protan: 'No red sense',
  tritan: 'No blue sense',
} as const;
export type SeenAs = keyof typeof VIEWS;

// For full colour blindness, from Machado, Oliveira and Fernandes (2009). They work on linear light, as SVG filters do.
const MATRIX: Record<Exclude<SeenAs, 'normal'>, number[]> = {
  grey: [0.2126, 0.7152, 0.0722, 0.2126, 0.7152, 0.0722, 0.2126, 0.7152, 0.0722],
  protan: [0.152286, 1.052583, -0.204868, 0.114503, 0.786281, 0.099216, -0.003882, -0.048116, 1.051998],
  deutan: [0.367322, 0.860646, -0.227968, 0.280085, 0.672501, 0.047413, -0.01182, 0.04294, 0.968881],
  tritan: [1.255528, -0.076749, -0.178779, -0.078411, 0.930809, 0.147602, 0.004733, 0.691367, 0.3039],
};
const rows = (m: number[]) => [0, 3, 6].map((i) => `${m.slice(i, i + 3).join(' ')} 0 0`).join(' ') + ' 0 0 0 1 0';

export const SeeAsFilters = () => (
  <svg width="0" height="0" style={{ position: 'absolute' }} aria-hidden="true">
    {Object.entries(MATRIX).map(([name, m]) => (
      <filter key={name} id={`see-${name}`}>
        <feColorMatrix type="matrix" values={rows(m)} />
      </filter>
    ))}
  </svg>
);
