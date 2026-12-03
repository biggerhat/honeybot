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
- Stakes are escrowed through `stakes.take` (a row in `stakes`) and paid with `stake.settle(payout, reason)`, which pays and closes the row in one step. Never `economy.adjust` a payout for a staked game directly: after a crash the open row is refunded, so paying separately could pay twice. Any new game must also release its `busy` lock (`${guildId}:${userId}`) in every exit path, including collector timeouts.
- Slots odds live in `lib/slots.js`; after changing weights or the pay table check `returnToPlayer()` (a test enforces a band). The jackpot is fed only through `economy.feedJackpot` and paid through `economy.winJackpot`.
- Daily trivia rounds are stored in `daily_trivia`; answer buttons are `daily:<askedId>:<choice>` and handled globally in `index.js` (never with an in-memory collector, which wouldn't survive a restart).
- Questions with `source` 'biggerhat' are managed by `npm run import:questions` (sync retires stale ones); don't hand-edit them. Which generated kinds are built is set by `DEFAULT_SKIP` in `lib/generator.js` and `DEFAULT_KEEP_PERCENT` keeps only a stable 10% sample of the rest (`--all` / `--skip=` / `--keep=` override both per run). `/triviaadmin disable` sets `blocked`, so a sync never revives it. Community submissions go through `lib/submissions.js`.
- Approved community questions go into one pool shared by every server (`trivia_questions` has no server column); reviewing and `disable`/`enable` are per server unless `TRIVIA_REVIEW_GUILD_ID` is set, in which case only that server reviews (`submissions.next/pending/approve/reject` take a scope: a server id, or `null` for all) and the reward is always paid to `row.guild_id`, the server the question was submitted in.
- Trivia: one answer per person per asked question (DB primary key); correct answers also `adjust` Soulstones. Questions seed idempotently from `data/questions.json` keyed by text.
- Shop items live in the `CATALOG` in `lib/shop.js`; one-time items are rows in `purchases`, consumables are counts in `inventory` (use `lib/inventory.js`, never raw SQL elsewhere). Free text (`/profile`) goes through `lib/profile.js` so links are stripped. Gifts go through `economy.transfer` (daily cap).
- Player-facing help lives in `lib/help.js`; a test fails if a slash command isn't mentioned there, so add a line when you add a command.
- Icons go through `lib/emoji.js` (`emoji.get('rams')`), never a hard-coded unicode suit or currency emoji, so custom application emoji (`hb_*`) are picked up. Never commit the generated art in `assets/emoji/`.
- Schema changes are **append-only** entries in `lib/db.js` `MIGRATIONS`.
- No privileged intents (Guilds only). Slash commands only.
- `.env` holds the bot token and is gitignored; never commit or print it.

## Style

Tabs, single quotes, Stroustrup braces, trailing commas in multiline, no inline comments (see `eslint.config.js`).
