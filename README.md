# Steam Deals

A Node.js web scraper that collects discounted games from **Steam** and the **PlayStation Store (PSN, pt-BR)** and shows them in a clean web interface, organized in carousels by category.

![Node.js](https://img.shields.io/badge/Node.js-1E1E1E?logo=nodedotjs&logoColor=EFEFEF)
![Express](https://img.shields.io/badge/Express-1E1E1E?logo=express&logoColor=EFEFEF)
![Cheerio](https://img.shields.io/badge/Cheerio-1E1E1E)

**Live demo:** https://steam-promos.onrender.com
*(Hosted on a free plan, so the first visit may take about a minute.)*

## Features

- Deals from Steam (HTML search results) and PSN (GraphQL API)
- Cards with cover, discount, original and sale price, store, platform (PC, PS4, PS5) and a direct link to the game page
- Store tabs in the title: **Canal geral** (both stores), Steam and PSN
- **One carousel per category**
  - Steam: Todos da Steam, Ação e Aventura, RPG e Mundo Aberto, Indie e Estratégia
  - PSN: Todos da PSN, Exclusivos e Narrativa, Ação e Combate, Multiplayer e Cooperativo
- Each carousel shows 10 games and a "Ver mais" card that expands the same carousel with the rest; arrows on desktop, swipe on touch screens
- Search by name, sort by discount, price or name, minimum discount filter (applied inside every carousel)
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

## Categories

- The two "Todos" carousels hold every game of the store. The others use `game.categories`, filled in `src/categories.js`; a game can appear in more than one of them.
- **Steam:** the store tags of each result (`data-ds-tagids`) are matched to the categories (Action and Adventure, RPG and Open World, Indie and Strategy).
- **PSN:** the deals list has no genre data, so games are matched by title with the rules in `src/categories.js`. This is a heuristic, so edit the lists to your taste. A game with no match still appears in "Todos da PSN".
- Empty categories are hidden.
- After updating from a version without categories, the stored snapshot (`data/snapshot-*.json`) has no categories. They appear after the next collection, or delete those files.

## Configuration

| Variable | Default | Description |
|---|---|---|
| `PORT` | `3000` | Server port |
| `STEAM_CC` | `br` | Steam store country (affects prices) |
| `STEAM_LANG` | `brazilian` | Steam store language |
| `MAX_PAGES` | `10` | Steam result pages of 50 games to collect (max 40) |
| `STEAM_SORT` | | Optional Steam sort, e.g. `Price_ASC` or `Released_DESC` (empty = relevance) |
| `CACHE_MINUTES` | `60` | Cache duration |
| `MIN_DISCOUNT` | `0` | Initial minimum discount (%) |
| `PSN_SHA256_HASH` | | PSN persisted query hash (required for PSN) |
| `PSN_CATEGORY_ID` | | PSN deals category ID (required for PSN); several IDs can be separated by commas |
| `PSN_OPERATION` | `categoryGridRetrieve` | PSN GraphQL operation name |
| `PSN_PAGE_SIZE` | `48` | PSN items per request (max 100) |
| `PSN_MAX_PAGES` | `10` | PSN pages to collect per category (max 30) |
| `PSN_VARIABLES_EXTRA` | | Optional JSON merged into the GraphQL variables |
| `CRON_TOKEN` | | Secret used by the scheduled refresh |
| `DISCORD_WEBHOOK_URL` | | Optional webhook for deal alerts |
| `DATA_DIR` | `data` | Folder for the price history and the last-collection snapshots |

## API

- `GET /api/deals` returns all games and the status of each store (gzip + `ETag`)
- `GET /api/deals?refresh=1` requests fresh data (at most once every 30 seconds)
- `POST /api/refresh` forces a collection; requires `Authorization: Bearer <CRON_TOKEN>`

## Project structure

```text
├── server.js              # server, per-store cache, snapshots and API
├── src/
│   ├── scraper.js         # Steam collector
│   ├── psn.js             # PSN GraphQL collector
│   ├── categories.js      # Steam tags and PSN title rules -> categories
│   ├── history.js         # price history, change detection and alerts
│   └── fallback.js        # Steam sample data
├── public/
│   ├── index.html         # page and <template>s (carousel section, game card)
│   ├── style.css
│   ├── app.js             # tabs, filters, carousels, "Ver mais" and inventory
│   └── img/               # store icons and favicon
└── .github/workflows/refresh.yml
```

## Performance

- The API answer is built and gzip-compressed once per collection, carries an `ETag` (the browser gets a tiny `304` when nothing changed) and only includes the fields the page uses.
- The last collection is saved to `data/snapshot-*.json` and loaded on startup, and a collection starts right when the server boots, so the first visit does not wait for the stores.
- Steam pages are fetched two at a time; the PSN keeps its pauses to avoid blocks.
- The page draws 10 cards per carousel and adds the rest only when you click "Ver mais", in small batches. Search, sort and filters still run over every game in memory.
- Card markup is a `<template>` cloned per game, one listener serves all cards, and the first images load with high priority.
- Images and icons are cached for a week; HTML, CSS and JS are revalidated so updates show up immediately.

## Deployment

Deploy it as a Node web service (for example on Render) with `npm install` as the build command and `npm start` as the start command. Add the variables from your `.env` in the host's environment settings.

For scheduled refreshes, create the repository secrets `SITE_URL` and `CRON_TOKEN` (same value as on the host). The workflow in `.github/workflows/refresh.yml` calls `/api/refresh` twice a day, which also wakes up a sleeping free-plan server.

## Notes

- The Steam and PSN endpoints are unofficial and may change without notice.
- PSN may block requests from datacenter IPs. The status line under the filters shows the reason when a store fails.
- Price history and snapshots are stored in local JSON files. Free hosting plans usually have a temporary disk, so they can reset after a restart or deploy.
- This project is not affiliated with Valve, Steam or Sony.