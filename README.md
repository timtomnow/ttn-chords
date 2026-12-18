# TTN Chords

A PWA for **group song-playing**. Author songs with lyrics, chords and rhythms;
show clickable chord charts for your instrument; group songs into setlists; and
generate printable multi-page PDF songbooks. Accounts, your songs and paid song
bundles live in [Supabase](https://supabase.com); bundles are bought through
Square.

Sibling project to [ttn-list](https://github.com/timtomnow/ttn-list); it shares
that app's stack and conventions.

## Status
Beta. Deployed to GitHub Pages from `main`.

## Develop
```bash
npm install
cp .env.example .env.local   # then fill in the Supabase URL + anon key
npm run dev                  # http://localhost:5174
npm run check                # lint + typecheck + test + build
```

## Tech
Vite · React 18 · TypeScript (strict) · Tailwind (light/dark + user accent) ·
react-router v6 · Supabase (Postgres + RLS + Auth + Edge Functions) · Square ·
Dexie (local cache) · @dnd-kit · vite-plugin-pwa.

## Docs
- [docs/architecture.md](docs/architecture.md) — design decisions, data model, backlog
- [docs/supabase-schema.md](docs/supabase-schema.md) — database tables + security (RLS)
- [docs/operations.md](docs/operations.md) — configuring and deploying the backend
- [CLAUDE.md](CLAUDE.md) — conventions & code map for contributors

## License
[MIT](LICENSE).
