import { useEffect, useId, useMemo, useRef, useState } from 'react';
import type { MapData, NewCanvas } from '@darsh/engine';
import { useFonts } from '../library/fonts';
import { useParts, type Parts } from '../library/parts';
import { useMapData } from './mapdata';
import { drawCanvas, sceneOf, type ProjectLook } from './scene';

/** A drawing that nobody can click. It is part of the page, and not an image, so that it can use the page's fonts. */
export function Drawing(p: {
  name: string;
  scene: NewCanvas;
  look: ProjectLook;
  parts: Parts;
  data: MapData;
  bleed?: boolean;
}) {
  // Drawings on one page must not share the ids of their clips and lines.
  const id = 'd' + useId().replace(/\W/g, '');
  const svg = useMemo(
    () => drawCanvas(sceneOf(p.name, p.scene, p.look, p.parts, id), p.data).svg,
    [p.name, p.scene, p.look, p.parts, p.data, id],
  );
  const { w, h } = p.scene;
  return (
    <div
      className={`print ${p.bleed ? 'bleed' : ''}`}
      style={{ aspectRatio: `${w} / ${h}`, [w / h > 1 ? 'width' : 'height']: '100%' }}
      aria-hidden="true"
      dangerouslySetInnerHTML={{ __html: svg }}
    />
  );
}

/** A small picture of a canvas, drawn by the same engine. It leaves out buildings, which are too small to see. */
export function Picture(p: { city: string; name: string; scene: NewCanvas; look: ProjectLook; bleed?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState(false);
  useEffect(() => {
    const watch = new IntersectionObserver((seen) => seen.some((s) => s.isIntersecting) && setNear(true), {
      rootMargin: '200px',
    });
    watch.observe(ref.current!);
    return () => watch.disconnect();
  }, []);
  useFonts();
  const scene = near ? p.scene : null;
  const map = useMapData(p.city, scene, false);
  const { parts, ready, error } = useParts([scene]);
  const problem = map.error ?? error;
  return (
    <div ref={ref} className="picture-box">
      {map.data && ready && scene && (
        <Drawing name={p.name} scene={scene} look={p.look} parts={parts} data={map.data} bleed={p.bleed} />
      )}
      {problem && <small>{problem.message}</small>}
    </div>
  );
}
