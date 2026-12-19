# Fantasy Trade Analyzer

A React and Vite fantasy football trade analyzer deployed to Cloudflare Workers.

## Local development

```bash
npm install
npm run dev:web
```

Open the Vite URL shown in the terminal. Sleeper league fetching is proxied through Vite in local development. To test the ESPN proxy and share links locally:

```bash
npm run dev
```

## Cloudflare deployment

```bash
npx wrangler login
npx wrangler kv namespace create LEAGUES
```

Add the returned namespace ID to `wrangler.toml`, then deploy:

```bash
npm run deploy
```

## Private ESPN leagues

Optional cookies can be stored as Worker secrets:

```bash
npx wrangler secret put ESPN_SWID
npx wrangler secret put ESPN_S2
```

Or enter cookies in the private-league section of the app. They are sent only to the Worker and are not stored by the browser.

## Project structure

- `src/App.jsx` contains the React interface
- `src/analyzer.js` prepares ESPN data and calculates trade effects
- `src/index.css` contains the shared visual system and responsive layouts
- `worker.js` proxies ESPN requests and stores shareable analyses in KV
- `wrangler.toml` contains Cloudflare Workers configuration
