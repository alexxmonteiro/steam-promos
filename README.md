# Steam Deals

A Node.js web scraper that collects discounted games from **Steam** and the **PlayStation Store (PSN, pt-BR)** and shows them in a clean web interface, in a filterable, paginated list.

![Node.js](https://img.shields.io/badge/Node.js-1E1E1E?logo=nodedotjs&logoColor=EFEFEF)
![Express](https://img.shields.io/badge/Express-1E1E1E?logo=express&logoColor=EFEFEF)
![Cheerio](https://img.shields.io/badge/Cheerio-1E1E1E)

**Live demo:** https://steam-promos.onrender.com
*(Hosted on a free plan, so the first visit may take about a minute.)*

## Features

- Deals from Steam (HTML search results) and PSN (GraphQL API)
- Games in a structured list: cover, title, store, platform, genres, discount, original and sale price, and a direct link to the store page
- Store tabs in the title: **Canal geral** (both stores), Steam and PSN
- **Genre select** to filter the list (Steam genres come from store tags, PSN genres from title rules)
- Search over every collected game: by name, genre, platform or store (accent-insensitive; all words must match), plus sorting and a minimum discount filter
- **Pagination** with 80 games per page (previous, next and current page indicator)
- **Side panel** with the details of any game: price, platforms, genres and, for Steam, description, release date, developer, publisher, languages, Metacritic and PC requirements
- **Bundles inside the details:** the side panel of a Steam game lists every bundle that includes it, with discount, price and a link to the bundle page
- Personal inventory (wishlist and owned games), saved in your browser
- Price history per store, with "Nova" and "Queda de preço" badges
- Optional Discord alerts for new deals and price drops
- Server-side cache, retries with exponential backoff and response validation
- Sample data for Steam if the store is unavailable
- Scheduled refresh (twice a day) with GitHub Actions
- Responsive layout and favicon

## Getting started

Requires Node.js 20.18 or higher.

```bash
npm install
cp .env.example .env
npm start
```

Open http://localhost:3000. Steam works out of the box. PSN stays disabled until you fill in the two values below.

### PSN setup

The PlayStation Store API requires a `sha256Hash` that Sony rotates from time to time:

1. Open the PlayStation Store deals page (pt-br) with DevTools on the **Network** tab and filter by `graphql`.
2. Click the `categoryGridRetrieve` request and open **Payload**.
3. Copy `extensions.persistedQuery.sha256Hash` to `PSN_SHA256_HASH` and `variables.id` to `PSN_CATEGORY_ID` in your `.env`.
4. Restart the server. If the hash expires, repeat these steps.

## Genres

- Each game has `game.categories`, filled in `src/categories.js`; a game can have more than one. Games with none are listed under "Outros".
- **Steam:** the store tags of each result (`data-ds-tagids`) are matched to the genres (Ação e Aventura, RPG e Mundo Aberto, Indie e Estratégia).
- **PSN:** the deals list has no genre data, so games are matched by title with the rules in `src/categories.js` (Exclusivos e Narrativa, Ação e Combate, Multiplayer e Cooperativo). This is a heuristic, so edit the lists to your taste.
- The server sends the list of genres with their counts, and the page builds the select from it.
- After updating from an older version, the stored snapshot (`data/snapshot-*.json`) may lack genres. They appear after the next collection, or delete those files.

## Configuration

| Variable | Default | Description |
|---|---|---|
| `PORT` | `3000` | Server port |
| `STEAM_CC` | `br` | Steam store country (affects prices) |
| `STEAM_LANG` | `brazilian` | Steam store language |
| `MAX_PAGES` | all | Steam result pages of 50 games. Empty or `0` = every deal (the collection stops at the end of the list; safety limit of 1000 pages) |
| `STEAM_SORT` | | Optional Steam sort, e.g. `Price_ASC` or `Released_DESC` (empty = relevance) |
| `CACHE_MINUTES` | `60` | Cache duration |
| `MIN_DISCOUNT` | `0` | Initial minimum discount (%) |
| `PSN_SHA256_HASH` | | PSN persisted query hash (required for PSN) |
| `PSN_CATEGORY_ID` | | PSN deals category ID (required for PSN); several IDs can be separated by commas |
| `PSN_OPERATION` | `categoryGridRetrieve` | PSN GraphQL operation name |
| `PSN_PAGE_SIZE` | `48` | PSN items per request (max 100) |
| `PSN_MAX_PAGES` | all | PSN pages per category. Empty or `0` = until the last page (safety limit of 500) |
| `PSN_VARIABLES_EXTRA` | | Optional JSON merged into the GraphQL variables |
| `CRON_TOKEN` | | Secret used by the scheduled refresh |
| `DISCORD_WEBHOOK_URL` | | Optional webhook for deal alerts |
| `DATA_DIR` | `data` | Folder for the price history and the last-collection snapshots |

## API

- `GET /api/deals` returns all games and the status of each store (gzip + `ETag`)
- `GET /api/deals?refresh=1` requests fresh data (at most once every 30 seconds)
- `GET /api/details/steam/:id` returns the specs of one Steam game (description, release date, developer, publisher, languages, requirements); fetched on demand and cached for 6 hours
- `GET /api/details/steam/:id/bundles` returns the bundles that include one Steam game (read from its store page); cached for 6 hours
- `POST /api/refresh` forces a collection; requires `Authorization: Bearer <CRON_TOKEN>`

## Project structure

```text
├── server.js              # server, per-store cache, snapshots and API
├── src/
│   ├── scraper.js         # Steam collector
│   ├── psn.js             # PSN GraphQL collector
│   ├── categories.js      # Steam tags and PSN title rules -> genres
│   ├── details.js         # Steam game specs and bundles for the side panel
│   ├── history.js         # price history, change detection and alerts
│   └── fallback.js        # Steam sample data
├── public/
│   ├── index.html         # page and <template> of a list row, side panel
│   ├── style.css
│   ├── app.js             # tabs, filters, pagination, side panel and inventory
│   └── img/               # store icons and favicons
├── scripts/check-bundles.js  # shows how the bundles of a game are read from its page
└── .github/workflows/refresh.yml
```

## Bundles

- Steam no longer lists bundles in its store search, so they are not part of the main list. Instead, when you open a Steam game, the server reads the game's own store page, which shows the bundles it belongs to, and the side panel lists them (name, discount, prices, number of games and a link).
- Nothing to configure: no API key is needed. Results are cached for 6 hours per game.
- `npm run check:bundles -- <appid>` prints what the store page of a game returns and what was understood from it (for example `npm run check:bundles -- 620`). Useful if the panel says "Nenhum bundle encontrado" for a game that has bundles on Steam.

## Performance

- The API answer is built and gzip-compressed once per collection, carries an `ETag` (the browser gets a tiny `304` when nothing changed) and only includes the fields the page uses.
- The last collection is saved to `data/snapshot-*.json` and loaded on startup, and a collection starts right when the server boots, so the first visit does not wait for the stores.
- There is no page limit, so a full collection can take a few minutes. The server never makes a visitor wait for it: it answers within 3 seconds (1 second on a refresh) with the games found so far, and the page keeps checking every 5 seconds and fills the list as the collection advances, without leaving the page you are on.
- Steam pages are fetched two at a time; the PSN keeps its pauses to avoid blocks.
- The page draws one page of 80 rows at a time; search, sort and filters run over every game in memory. Row markup is a `<template>` cloned per game, one listener serves all rows, and the first images load with high priority.
- Game specs are fetched only when you open the side panel, once per game (cached on the server).
- Images and icons are cached for a week; HTML, CSS and JS are revalidated so updates show up immediately.

## Deployment

Deploy it as a Node web service (for example on Render) with `npm install` as the build command and `npm start` as the start command. Add the variables from your `.env` in the host's environment settings.

For scheduled refreshes, create the repository secrets `SITE_URL` and `CRON_TOKEN` (same value as on the host). The workflow in `.github/workflows/refresh.yml` calls `/api/refresh` twice a day, which also wakes up a sleeping free-plan server.

## Notes

- Bundles are read from each game's store page (unofficial markup); if it changes, the panel shows a message and the game keeps working.
- The Steam and PSN endpoints are unofficial and may change without notice.
- PSN may block requests from datacenter IPs. The status line under the filters shows the reason when a store fails.
- Price history and snapshots are stored in local JSON files. Free hosting plans usually have a temporary disk, so they can reset after a restart or deploy.
- This project is not affiliated with Valve, Steam or Sony.