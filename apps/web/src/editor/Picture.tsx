import { useEffect, useMemo, useRef, useState } from 'react';
import type { Colours, NewCanvas } from '@darsh/engine';
import { useMapData } from './mapdata';
import { draw } from './scene';

/** A small picture of a canvas, drawn by the same engine. It leaves out buildings, which are too small to see. */
export function Picture(p: { city: string; name: string; scene: NewCanvas; colors: Colours; bleed?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState(false);
  useEffect(() => {
    const watch = new IntersectionObserver((seen) => seen.some((s) => s.isIntersecting) && setNear(true), {
      rootMargin: '200px',
    });
    watch.observe(ref.current!);
    return () => watch.disconnect();
  }, []);
  const { data, error } = useMapData(p.city, near ? p.scene : null, false);
  const src = useMemo(
    () => data && 'data:image/svg+xml,' + encodeURIComponent(draw(p.name, p.scene, p.colors, data)),
    [data, p.name, p.scene, p.colors],
  );
  const { w, h } = p.scene;
  return (
    <div ref={ref} className="picture-box">
      {src && <img src={src} alt="" className={p.bleed ? 'bleed' : ''} style={{ aspectRatio: `${w} / ${h}` }} />}
      {error && <small>{error.message}</small>}
    </div>
  );
}
