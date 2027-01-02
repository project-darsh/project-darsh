# Darsh

A web-based map maker for city signs and wayfinding. Designers build maps from layers on a canvas, and the
places, stops and streets come from one shared database.

## What works today

- **One drawing engine** for the screen and for print. The print files still have to be checked in Illustrator and on
  paper.
- **Accounts** for three roles: editor, approver and admin.
- **GIS imports.** Upload a file, see what differs from the register, and send it for approval. One file can hold
  places, stops, streets, buildings, parks, water and metro lines together. Darsh sorts them, leaves out what it does not
  know, and an editor can correct it. Files straight from OpenStreetMap (.osm) work too. Each place, stop
  and street keeps its permanent ID. Nobody can approve an import they worked on,
  except for data that an admin has marked as CDSA's own. Editors can accept that data too.
- **Languages.** A sign can be in any language, in any number of them, also in those that are written from the right. A
  project has a main, a second and a third language and more, each with its own size and font, and a canvas can differ.
  Every word on the signs can be changed for one canvas, for the project or for everyone, one by one or with a
  spreadsheet. A missing word is marked and left out, and never made up.
- **Places.** Search the register in any language. Each name is approved for each language by another person.
- **Projects and canvases.** Set the size, bleed, style, map scale and facing direction of a sheet. Its map fills
  itself from the register.
- **Sign templates.** A new canvas starts from a blank sheet or from one of eleven signs, such as a direction blade or a
  street name plate. Their sample words block publishing until they are replaced. The drawn parts are shapes, number
  badges and direction lists, which take the names of places from the register. A sheet can be cut to another outline.
- **Map editor.** Layers can be reordered, locked, hidden, grouped and recoloured, for one canvas or a whole project.
  Work saves by itself, one person edits a canvas at a time, and earlier versions can be brought back.
- **Names and map tools.** Names are placed by importance. Any of them can be moved, slid along its street, given a
  line or hidden. “You are here”, the walk range, the key, the scale bar, the north arrow and the QR code of a sign
  follow the map.
- **Checks and proofs.** The editor lists what goes against the map design rules. “Proof” makes a CMYK PDF with bleed
  and an SVG for Illustrator, and reads the PDF back to check its size, colours, fonts and layers.
- **Library.** Styles, element packs and fonts that everyone shares. A style is made from another style, a canvas or
  three colours, and is checked before it can be shared. Uploaded drawings are cleaned first. Fonts come from Google
  Fonts or a file, and Darsh keeps its own copy. Canvases keep the version they use until someone updates them.

Approval of finished maps comes next. Until then, every print file is marked as a draft.

## Parts

| Folder            | What it is                                                                      |
| ----------------- | ------------------------------------------------------------------------------- |
| `packages/engine` | Draws a canvas as SVG. Used by both the screen and the print export             |
| `packages/print`  | Turns the engine's drawing into print files, and holds the fonts                |
| `apps/web`        | The web app (React)                                                             |
| `server`          | The server (Django), with `people`, `register`, `imports`, `library` and `maps` |
| `deploy`          | Containers                                                                      |

## Trying it

You need [Docker](https://docs.docker.com/get-started/get-docker/).

```sh
cp .env.example .env        # then fill in the two secrets
docker compose up --build --detach
docker compose exec server python manage.py sampledata
```

The last command adds a made-up town and prints an email and password for each role. Open http://localhost:8080.
For files to import, run `pnpm install && pnpm sample-data`, then choose the city “Test town”.

Do not run `sampledata` on a server that other people can reach. To add the first real admin there, run
`docker compose exec server python manage.py createsuperuser`. Admins add everyone else under “Accounts and lists”.

## Installing it on a computer

Everyone works on one shared Darsh, so nothing but a window is installed. Open the address of Darsh in Edge or Chrome,
on Windows or a Mac, and choose “Install Darsh” on the sign-in page or at the top of any list. Darsh then has its own
icon and window. It needs a connection, and always shows the version that is on the server. Browsers offer this only
over HTTPS, or on `localhost`. In Safari, use File > Add to Dock. Firefox cannot install it.

## Working on it

You need Node 22.18 or later (the server uses it too, for print files), [pnpm](https://pnpm.io), [uv](https://docs.astral.sh/uv/), the GDAL library, and a
PostgreSQL database with PostGIS:

```sh
docker run -d --name darsh-db -p 127.0.0.1:5432:5432 -e POSTGRES_USER=darsh -e POSTGRES_PASSWORD=darsh postgis/postgis:18-3.6
export DARSH_DEBUG=1
cd server
uv run python manage.py migrate && uv run python manage.py createcachetable
uv run python manage.py sampledata
uv run python manage.py runserver            # and in two more terminals:
uv run python manage.py procrastinate worker # reads imports, makes print files
pnpm install && pnpm dev                     # from the top folder, opens http://localhost:5173
```

| Task                                       | Command                             |
| ------------------------------------------ | ----------------------------------- |
| Test the engine and print export           | `pnpm test`                         |
| Test the server                            | `cd server && uv run pytest`        |
| Test the running app in a browser          | `pnpm --filter @darsh/web e2e`      |
| Update the API types after a server change | `pnpm --filter @darsh/web run api`  |
| Write the sample signs as print files      | `pnpm --filter @darsh/print sample` |

## Database

Any PostgreSQL 15 or later with PostGIS 3.3 or later should work. Tests run on PostgreSQL 18 with PostGIS 3.6. Set
`DATABASE_URL` to use another one. Some hosted databases publish the `public` schema as a web API. There, create a
separate schema, leave it unpublished, and name it in `DARSH_DB_SCHEMA`.

## Rules the code keeps

- A permanent ID never changes and is never used twice. Records are retired, not deleted. The database enforces this.
- OpenStreetMap streets, buildings, parks and water stay in their own table, because of their licence.
- A sign is never deleted, because its printed QR code holds its ID.
- A save never overwrites a newer version of a canvas.
- The register holds a name once for each language, and a changed name loses only its own approval.
- The server checks every part of a canvas before storing it, because the engine draws it as SVG.
- No passwords, keys or real map data go into this repository.

## Rights

© 2027 Centre for Development Studies and Activities (CDSA) and Sarg Design Studio. All rights reserved.

## Fonts and language data

The Noto fonts for Latin letters and for the scripts of India, with Noto Sans Arabic and Noto Nastaliq Urdu, are used
under the SIL Open Font License, in `packages/print/fonts/OFL.txt`. The list of languages comes from the Unicode language
data (CLDR), under the licence in `packages/engine/src/languages.LICENSE.txt`.
