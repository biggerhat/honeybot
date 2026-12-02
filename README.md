# HoneyBot

A Malifaux Discord bot: the **Honeypot Casino** (fake-money Fate deck games) and **trivia**, sharing one Soulstone wallet. Correct trivia answers pay out Soulstones you can gamble.

Soulstones are play money only: no purchases, no cash-out. Keep it that way (Discord's policies prohibit real-money gambling).

## Commands

| Command | What it does |
|---|---|
| `/daily` | Collect Soulstones once per UTC day; consecutive days build a streak bonus |
| `/balance [user]` | Wallet, server rank, streak |
| `/leaderboard` | Richest players |
| `/flip bet` | Cheat Fate: beat the House's card. Pay half your bet to flip a second card and keep the better one. Red Joker beats everything, Black Joker loses to everything, ties push |
| `/duel opponent bet` | PvP: highest card takes the pot (5% is burned). Ties re-flip, then draw |
| `/trivia play [category]` | Anyone can answer; correct answers earn points and Soulstones (more for harder and faster) |
| `/trivia stats [user]`, `/trivia leaderboard` | Trivia records |

## Setup

1. In the [Discord Developer Portal](https://discord.com/developers/applications), open the app, go to **Bot**, and copy the token.
2. Put it in `.env` as `DISCORD_TOKEN` (`DISCORD_CLIENT_ID` is the Application ID from General Information). No privileged intents are needed.
3. Invite the bot: **Installation** (or OAuth2 → URL Generator) with scopes `bot` and `applications.commands`, permissions Send Messages and Embed Links.
4. `npm install`
5. `npm run deploy` registers the slash commands. Set `DISCORD_GUILD_ID` in `.env` first to register to one server instantly while developing; leave it empty for global (up to an hour to appear).
6. `npm start`, or `npm run pm2:start` in production.

## Development

```bash
npm test       # node:test, in-memory SQLite, no Discord needed
npm run lint
```

- `lib/deck.js`, `lib/games.js`: pure Fate deck and game rules (no Discord, no database).
- `lib/economy.js`: wallets and ledger. **All balance changes go through `adjust`.**
- `lib/trivia.js`: question selection, scoring, stats.
- `lib/db.js`: SQLite (better-sqlite3) with append-only migrations.
- `commands/*.js`: one slash command each, auto-loaded; run `npm run deploy` after adding one.
- `data/questions.json`: seed questions, inserted on startup (idempotent by question text).

## Known gaps

- **The starter trivia questions need a review** against the current rules before going public; every question has an `edition` tag so old ones can be retired.
- Stakes are escrowed in the database. If the process dies mid-game, an in-flight stake is lost (the ledger shows it as a `*:bet` / `duel:stake` with no payout).
- Game tuning (cheat cost, duel cut, daily amounts) lives in `lib/constants.js`.
- Ideas: blackjack on the Fate deck, slots, a shared jackpot funded by the duel cut, scheduled daily trivia in a chosen channel, `/submit-question` with admin approval, pulling questions from the BiggerHat API.
