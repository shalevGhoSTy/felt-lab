# FeltLab online server

- `engine.mjs`: the table engine (dealing, betting rules, side pots, timeouts, player stats). Pure functions; runs in Deno and Node.
- `index.ts`: the Supabase Edge Function that players' apps call. The server deals, so no player ever sees the deck or anyone else's cards.
- `schema.sql`: database tables and functions. Run it once in the Supabase SQL Editor.
- Tests: `node fuzz.mjs` (chip conservation over ~50,000 random hands), `node rules.mjs`, `node rules2.mjs` (betting rules), `node statcheck.mjs` (stat consistency).

All chips are play money.
