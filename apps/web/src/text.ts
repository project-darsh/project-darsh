// Every label and message of the app in one list, so that it can be offered in Marathi later.
// Map names are data, and can be in any language.
import { languageName } from './languages';
import type { DataImport, Difference, Layer } from './api';

export const LAYERS: Record<Layer, string> = {
  places: 'Places',
  stops: 'Bus stops',
  streets: 'Streets',
  buildings: 'Buildings',
  parks: 'Parks',
  water: 'Water',
  metro: 'Metro line',
};
/** What an uploaded file can hold. */
export const HOLDS: Record<DataImport['layer'], string> = { mixed: 'Several kinds', ...LAYERS };
export const STREET_LEVELS: Record<number, string> = {
  1: 'main road',
  2: 'middle road',
  3: 'small street',
  4: 'footpath',
};
export const ROLES = { editor: 'Editor', approver: 'Approver', admin: 'Admin' };
type Status = NonNullable<DataImport['status']>;
export const STATUS: Record<Status, { text: string; tone: Tone }> = {
  reading: { text: 'Reading the file', tone: 'blue' },
  failed: { text: 'Could not be read', tone: 'red' },
  ready: { text: 'Ready to check', tone: 'blue' },
  sent: { text: 'Waiting for approval', tone: 'amber' },
  applying: { text: 'Updating the register', tone: 'blue' },
  accepted: { text: 'Accepted', tone: 'green' },
  rejected: { text: 'Rejected', tone: 'red' },
  cancelled: { text: 'Cancelled', tone: 'grey' },
};
export type Tone = 'green' | 'amber' | 'red' | 'blue' | 'grey' | 'purple';

/** What each colour is for. Location types that are not here use their own name. */
export const COLOURS: Record<string, string> = {
  paper: 'Paper',
  ground: 'Ground',
  ink: 'Text',
  halo: 'Edge around names',
  here: 'You are here',
  walk: 'Walk range',
  streetnames: 'Street names',
  metroline: 'Metro line',
  mainroad: 'Main roads',
  midroad: 'Middle roads',
  streets: 'Small streets',
  paths: 'Footpaths',
  buildings: 'Buildings',
  parks: 'Parks',
  water: 'Water',
  accent: 'Strong colour',
  streetedge: 'Street edges',
  metro: 'Metro stations',
  stop: 'Bus stops',
  toilet: 'Toilets',
  hospital: 'Hospitals',
  school: 'Schools and libraries',
  garden: 'Gardens',
};

const FIELDS: Record<string, string> = {
  type: 'Type',
  level: 'Street level',
  has_footpath: 'Footpath',
  priority: 'Priority',
  owner: 'Owner',
  sector: 'Sector',
  source_ref: 'ID in the source',
};

/** The rights to Darsh belong to both. */
export const COPYRIGHT =
  '© 2027 Centre for Development Studies and Activities (CDSA) and Sarg Design Studio. All rights reserved.';

export const T = {
  projects: 'Projects',
  places: 'Places',
  data: 'Data',
  library: 'Library',
  lists: 'Accounts and lists',
  signOut: 'Sign out',
  signIn: 'Sign in',
  install: 'Install Darsh',
  email: 'Email',
  password: 'Password',
  show: 'Show',
  hide: 'Hide',
  invited: 'Accounts are by invitation. Ask an admin if you need one, or if you forgot your password.',
  loading: 'Loading…',
  tryAgain: 'Try again',
  noPage: 'There is no page at this address.',
  back: 'Back to Data',
  search: 'Search in any language',
  allTypes: 'All types',
  previous: 'Previous',
  next: 'Next',
  noName: 'No name',
};

const day = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
export const date = (iso: string) => day.format(new Date(iso));
const clock = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
export const moment = (iso: string) => clock.format(new Date(iso));
export const count = (n: number, one: string, many = one + 's') =>
  `${n.toLocaleString('en-IN')} ${n === 1 ? one : many}`;

const show = (v: unknown) =>
  v === null || v === undefined || v === '' ? 'empty' : v === true ? 'yes' : v === false ? 'no' : String(v);

/** One short label for what kind of change this is. */
export function changeLabel(d: Difference): { text: string; tone: Tone } {
  if (d.kind === 'new') return { text: 'New', tone: 'green' };
  if (d.kind === 'missing') return { text: 'Missing in file', tone: 'red' };
  if (d.kind === 'returned') return { text: 'Back in the file', tone: 'green' };
  const fields = d.changes.map((c) => c.field);
  if (fields.length > 1) return { text: `${fields.length} changes`, tone: 'amber' };
  if (fields[0] === 'position') return { text: 'Moved', tone: 'purple' };
  if (fields[0] === 'shape') return { text: 'Shape differs', tone: 'purple' };
  if (fields[0]?.startsWith('name')) return { text: 'Name differs', tone: 'amber' };
  return { text: `${FIELDS[fields[0]] ?? 'Detail'} differs`, tone: 'amber' };
}

export function changeDetails(d: Difference, done: boolean): string[] {
  if (d.kind === 'missing') {
    if (done) return [d.applied ? 'Retired. Its ID is kept.' : 'Kept in the register'];
    return [d.include ? 'Will be retired. Its ID is kept.' : 'Kept until someone confirms it has gone'];
  }
  if (d.kind === 'new') return ['Not in the register'];
  const list = d.changes.map((c) => {
    if (c.field === 'position') return `Moved ${Math.round(c.metres ?? 0)} m ${c.direction}`;
    if (c.field === 'shape') return 'The outline or line is different';
    if (c.field.startsWith('name_'))
      return `${languageName(c.field.slice(5))} name: “${show(c.before)}” becomes “${show(c.after)}”`;
    return `${FIELDS[c.field] ?? c.field}: ${show(c.before)} becomes ${show(c.after)}`;
  });
  if (d.kind === 'returned') list.unshift('Was retired. It gets its old ID back.');
  return list;
}
