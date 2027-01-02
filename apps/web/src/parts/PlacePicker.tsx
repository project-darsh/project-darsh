import { useEffect, useState } from 'react';
import { firstName } from '@darsh/engine';
import { useApi, type Page, type Place } from '../api';
import { namesOf } from '../languages';
import { Names, Problem } from './ui';

/** Finds a place by its name in any language, to put it in the middle of a map. */
export function PlacePicker(p: {
  city: string;
  label: string;
  pick: (at: [number, number], name: string, place: Place) => void;
}) {
  const [typed, setTyped] = useState('');
  const [search, setSearch] = useState('');
  useEffect(() => {
    const timer = setTimeout(() => setSearch(typed.trim()), 250);
    return () => clearTimeout(timer);
  }, [typed]);
  const query = new URLSearchParams({ city: p.city, search, size: '8' });
  const found = useApi<Page<Place>>(search ? `places?${query}` : null);
  return (
    <div className="picker">
      <input
        type="search"
        aria-label={p.label}
        placeholder="Search for a place, in any language"
        value={typed}
        onChange={(e) => setTyped(e.target.value)}
        onKeyDown={(e) => e.key === 'Enter' && e.preventDefault()}
      />
      {search && typed && (
        <ul>
          {found.data?.results.map((place) => {
            const names = namesOf(place.names);
            return (
              <li key={place.uid}>
                <button
                  type="button"
                  onClick={() => {
                    p.pick(place.metres as [number, number], firstName(names) || place.uid, place);
                    setTyped('');
                  }}
                >
                  <Names names={names} />
                </button>
              </li>
            );
          })}
          {found.data?.count === 0 && <li className="quiet pad">No place has this name.</li>}
        </ul>
      )}
      <Problem error={found.error} />
    </div>
  );
}
