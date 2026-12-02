# CLAUDE.md

Guidance for Claude Code in this repository.

## Overview

HoneyBot is a Discord bot (discord.js 14, CommonJS) with a fake-money casino built on the Malifaux Fate deck, plus trivia. Both share one per-server Soulstone wallet in SQLite. Sibling project `../hat_golem` is the BiggerHat lookup bot; follow its conventions.

## Commands

- `npm test` (node:test), `npm run lint`, `npm start`, `npm run deploy` (register slash commands), `npm run pm2:*`

## Rules

- **Soulstones are play money.** Never add real-money purchases, payouts or cash-out prizes.
- **All balance changes go through `economy.adjust`** (atomic, ledgered, refuses to go negative). Never write to `wallets` directly.
- Keep game rules in `lib/games.js` / `lib/deck.js` as pure functions so they stay testable; commands only handle Discord I/O. Use `crypto.randomInt` for anything random, never `Math.random`.
- Stakes are debited up front and paid out on resolution. Any new game must release its `busy` lock (`${guildId}:${userId}`) in every exit path, including collector timeouts.
- Trivia: one answer per person per asked question (DB primary key); correct answers also `adjust` Soulstones. Questions seed idempotently from `data/questions.json` keyed by text.
- Schema changes are **append-only** entries in `lib/db.js` `MIGRATIONS`.
- No privileged intents (Guilds only). Slash commands only.
- `.env` holds the bot token and is gitignored; never commit or print it.

## Style

Tabs, single quotes, Stroustrup braces, trailing commas in multiline, no inline comments (see `eslint.config.js`).
