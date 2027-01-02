import { useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router';
import { api, useApi, type ApiError, type City, type DataImport, type Source } from '../api';
import { Field, Problem } from '../parts/ui';
import { HOLDS, T } from '../text';
import { SourceFields } from './Data';

const today = () => new Date().toLocaleDateString('en-CA');

export function NewImport() {
  const go = useNavigate();
  const cities = useApi<City[]>('cities');
  const sources = useApi<Source[]>('sources');
  const [chosen, setChosen] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const source = chosen ?? String(sources.data?.[0]?.id ?? 'new');

  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    setBusy(true);
    setError(null);
    try {
      if (source === 'new') {
        const text = (name: string) => String(form.get(name) ?? '');
        const added = await api<Source>('sources', 'POST', {
          name: text('name'),
          publisher: text('publisher'),
          licence: text('licence'),
          credit: text('credit'),
          open_map_data: form.has('open_map_data'),
        });
        // If the upload fails after this, the new source is already there to choose.
        await sources.reload();
        setChosen(String(added.id));
        form.set('source', String(added.id));
      }
      const made = await api<DataImport>('imports', 'POST', form);
      go(`/data/imports/${made.id}`);
    } catch (problem) {
      setError(problem as ApiError);
      setBusy(false);
    }
  };
  if (cities.error || sources.error) return <Problem error={cities.error ?? sources.error} />;
  if (!cities.data || !sources.data) return <p>{T.loading}</p>;
  return (
    <>
      <div className="head">
        <h1>Import a GIS file</h1>
      </div>
      <form className="card pad narrow" onSubmit={submit}>
        <p>
          Nothing in the register changes until an approver accepts the import. One import has one source and one
          licence, so import parts that come from elsewhere as files of their own.
        </p>
        <Problem error={error} />
        <Field
          label="File"
          error={error?.fields.file}
          hint="GeoJSON, GeoPackage, CSV or OpenStreetMap (.osm), or a ZIP with shapefiles or a GTFS bus feed. Up to 50 MB."
        >
          <input name="file" type="file" accept=".geojson,.json,.csv,.zip,.gpkg,.osm,.pbf" required />
        </Field>
        <div className="grid">
          <Field
            label="What the file holds"
            error={error?.fields.layer}
            hint="With “Several kinds”, Darsh sorts the records and you check that before sending."
          >
            <select name="layer">
              {Object.entries(HOLDS).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </Field>
          <Field label="City" error={error?.fields.city} hint="An admin can add cities, on the Data page.">
            <select name="city">
              {cities.data.map((c) => (
                <option key={c.code} value={c.code}>
                  {c.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Date of the data" error={error?.fields.data_date}>
            <input name="data_date" type="date" defaultValue={today()} max={today()} required />
          </Field>
          <Field
            label="Source"
            error={error?.fields.source}
            hint="Use the same source each time, so IDs can be matched."
          >
            <select name="source" value={source} onChange={(e) => setChosen(e.target.value)}>
              {sources.data.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
              <option value="new">Add a new source…</option>
            </select>
          </Field>
        </div>
        {source === 'new' && (
          <fieldset>
            <legend>New source</legend>
            <SourceFields error={error} />
            <label className="tick">
              <input type="checkbox" name="open_map_data" /> This is OpenStreetMap data. It is kept apart from other
              data, and this cannot be changed later.
            </label>
          </fieldset>
        )}
        <div className="row">
          <button className="main" disabled={busy}>
            {busy ? 'Uploading…' : 'Upload and compare'}
          </button>
          <Link className="button" to="/data">
            Cancel
          </Link>
        </div>
      </form>
    </>
  );
}
