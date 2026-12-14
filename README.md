# Steam Deals

A Node.js web scraper that collects discounted games from Steam and displays them in a clean web interface.

![Node.js](https://img.shields.io/badge/Node.js-1E1E1E?logo=nodedotjs&logoColor=EFEFEF)
![Express](https://img.shields.io/badge/Express-1E1E1E?logo=express&logoColor=EFEFEF)
![Cheerio](https://img.shields.io/badge/Cheerio-1E1E1E)

**Live demo:** https://steam-promos.onrender.com
*(Hosted on a free plan, so the first visit may take about a minute.)*

## Features

- Game cover, discount, original price, sale price and store link
- Search by name
- Sort by discount, price or name
- Minimum discount filter
- Personal inventory (wishlist and owned games), saved in your browser
- Server-side cache, retries and sample data if Steam is unavailable

## Getting started

Requires Node.js 20.18 or higher. Clone the repository, then run these commands inside the project folder:

```bash
npm install
cp .env.example .env
npm start
```

Open http://localhost:3000.

## Configuration

| Variable | Default | Description |
|---|---|---|
| `PORT` | `3000` | Server port |
| `STEAM_CC` | `br` | Store country (affects prices) |
| `STEAM_LANG` | `brazilian` | Store language |
| `MAX_PAGES` | `2` | Result pages to collect (max 5) |
| `CACHE_MINUTES` | `15` | Cache duration |
| `DESCONTO_MINIMO` | `0` | Initial minimum discount (%) |

## API

- `GET /api/promocoes` returns the games as JSON
- `GET /api/promocoes?atualizar=1` requests fresh data (at most once every 30 seconds)

## Disclaimer

This project is not affiliated with Valve or Steam. It relies on an unofficial store endpoint that may change without notice.