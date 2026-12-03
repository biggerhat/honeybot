# HoneyBot

A Malifaux Discord bot: the **Honeypot Casino** (fake-money Fate deck games) and **trivia**, sharing one Soulstone wallet. Correct trivia answers pay out Soulstones you can gamble.

Soulstones are play money only: no purchases, no cash-out. Keep it that way (Discord's policies prohibit real-money gambling).

## Commands

| Command | What it does |
|---|---|
| `/daily` | Collect Soulstones once per UTC day; consecutive days build a streak bonus |
| `/stats [user]` | Casino record per game (rounds, wagered, net), biggest win, jackpots, trivia and streak |
| `/help` | Player help by topic (getting started, casino, trivia, shop, and admin for Manage Server); only the asker sees it |
| `/balance [user]`, `/leaderboard [weekly]` | Wallet and rank; the richest players |
| `/flip bet` | Cheat Fate: beat the House's card. Pay half your bet to flip a second card and keep the better one. Red Joker beats everything, Black Joker loses to everything, ties push |
| `/blackjack bet` | Blackjack on the Fate deck (Hit / Stand / Double, blackjack pays 3:2). Cards are numbered 1-13 like the real deck: a 1 counts 1 or 11, 11-13 count 10. The Red Joker is a wild 1 (not an automatic win); the Black Joker busts whoever draws it, dealer included |
| `/slots bet [ticket]` | Three reels: suits, Soulstones and the Red Joker. Three Red Jokers on a bet of 10+ wins the server jackpot. `ticket:true` spends a Jackpot ticket for a free 10-Soulstone spin |
| `/jackpot` | The current jackpot and the pay table |
| `/duel opponent bet` | PvP: highest card takes the pot; 5% of the pot feeds the jackpot. Ties re-flip, then draw |
| `/shop list`, `buy`, `equip`, `unequip`, `mine` | Titles, embed colors, slot reel themes, blackjack card backs, a Victory-line unlock and consumables. Half of all spending feeds the jackpot |
| `/profile blurb`, `winline` | A line on your `/balance`; a line shouted when you win big (needs the unlock) |
| `/casinoadmin channel`, `anywhere` | Manage Server only: restrict slots, blackjack, flip and duel to one channel (or lift it) |
| `/casinoadmin clear-profile user` | Manage Server only: remove someone's blurb and victory line |
| `/give user amount` | Gift Soulstones (500 per day per sender) |
| `/trivia fifty` | Spend a 50/50 to hide two wrong answers on today's daily question (half points) |
| `/trivia play [category]` | Anyone can answer for 30s; correct answers earn points and Soulstones (more for harder and faster) |
| `/trivia submit` | Suggest a question; earns Soulstones if an admin approves it |
| `/trivia stats [user]`, `/trivia leaderboard` | Trivia records, including the daily streak |
| `/triviaadmin ...` | Manage Server only: `channel` (daily question + UTC hour), `off`, `post-now`, `review` (approve/reject submissions), `disable`/`enable` (by the Q# in the footer), `status` |

**Community trivia review:** by default each server reviews its own submissions, but an approved question joins one pool shared by every server. To review for all servers in one place, set `TRIVIA_REVIEW_GUILD_ID` to that server's ID: `/triviaadmin review`, `disable` and `enable` then work only there (Manage Server), the queue holds every server's submissions (each shows the server it came from), and an approved question pays its author the reward in the wallet of the server it was submitted in. Leave it empty and nothing changes.

**Daily trivia:** with a channel set, the bot posts one question a day. Everyone gets one try with no time limit; the previous question closes and reveals its answer when the next is posted. Answering correctly on consecutive days builds a streak bonus. Rounds are stored in the database, so the buttons survive restarts.

**Consumables:** Streak shield (saves a `/daily` or daily-trivia streak across one missed day, used automatically), Trivia 50/50 and Jackpot ticket. At most 5 of each.

**Weekly season:** `/leaderboard weekly:true` ranks net winnings this UTC week (gifts, shop spending and the welcome grant don't count). Each Monday the top 3 of the previous week are paid 200/100/50 and announced in the casino channel (or the daily trivia channel). Servers with neither channel configured are skipped.

**Crash safety:** every stake in a game is an open row in the `stakes` table until the game pays out. If the bot dies mid-game, the next start refunds them (the log says `Refunded N unfinished game stake(s)`).

**Error alerts:** set `ALERT_CHANNEL_ID` in `.env` and failures and restart notices are posted there (one per topic per minute).

**Jackpot:** one pot per server, seeded at 100. It is fed by 8% of every slot spin, Cheat Fate fees and the duel cut, and is reseeded after a win.

**Question sources:** the hand-written set in `data/questions.json`, questions generated from the BiggerHat character API (`npm run import:questions`, about 2,700 faction, stat, keyword, Master/Totem and upgrade questions, re-runnable: changed ones are retired, not deleted) and community submissions. With no category chosen, a category is picked first so the big generated set doesn't drown out the rest.

## Setup

1. In the [Discord Developer Portal](https://discord.com/developers/applications), open the app, go to **Bot**, and copy the token.
2. Put it in `.env` as `DISCORD_TOKEN` (`DISCORD_CLIENT_ID` is the Application ID from General Information). No privileged intents are needed.
3. Invite the bot: **Installation** (or OAuth2 → URL Generator) with scopes `bot` and `applications.commands`, permissions Send Messages and Embed Links.
4. `npm install`
5. `npm run deploy` registers the slash commands. Set `DISCORD_GUILD_ID` in `.env` first to register to one server instantly while developing; leave it empty for global (up to an hour to appear).
6. `npm start`, or `npm run pm2:start` in production.

## Deploying and backups

All state is one SQLite file (`data/honeybot.sqlite`, or `DATABASE_PATH`) on the machine running the bot. It is gitignored, so a redeploy never touches it; never delete or overwrite `data/`.

1. `git clone` the repo, `npm ci --omit=dev`, create `.env` (token and client ID).
2. `npm run deploy` (slash commands), `npm run import:questions` (generated trivia), `npm run pm2:start`, then `pm2 save` so it survives a reboot.
3. Updates: `git pull && npm ci --omit=dev && npm run deploy && pm2 restart honeybot`.

**Backups:** `npm run backup` writes a consistent copy to `data/backups/honeybot-YYYY-MM-DD.sqlite` (override with `BACKUP_DIR`) and keeps the last 14. `pm2:start` also schedules it nightly at 03:15 server time. Copy that folder off the machine for real safety. To restore, stop the bot, copy a backup over `data/honeybot.sqlite` (delete any `-wal`/`-shm` files next to it), and start it again.

## Deploying on Laravel Forge

The bot only makes outbound connections, so it needs no domain, port or SSL. Use a background process (Forge runs it under Supervisor), not pm2: one process manager per machine.

1. On the server, check `node -v` (22 or newer), then clone the repo to `/home/forge/honeybot` (or create a git site pointed at it with zero-downtime deployments **off**).
2. Put the config in the site's environment (or `/home/forge/honeybot/.env`), keeping the data **outside** the checkout:
   ```
   DISCORD_TOKEN=...
   DISCORD_CLIENT_ID=...
   DATABASE_PATH=/home/forge/honeybot-data/honeybot.sqlite
   BACKUP_DIR=/home/forge/honeybot-data/backups
   ALERT_CHANNEL_ID=            # optional
   TRIVIA_REVIEW_GUILD_ID=      # optional, see below
   ```
3. Run once by hand: `npm ci --omit=dev && npm run deploy && npm run import:questions`.
4. **Processes tab > Add background process** (on the server or the site): name `honeybot`, command `node index.js`, working directory `/home/forge/honeybot`, user `forge`, 1 process. Forge still names the Supervisor program `daemon-<id>`; note the id.
5. **Scheduler tab:** `cd /home/forge/honeybot && npm run backup` daily at 03:15, user `forge`. Copy `/home/forge/honeybot-data/backups` off the server too.
6. **Tell the script which process to restart:** add `SUPERVISOR_PROGRAM=daemon-<id>` to `.env` (Forge's id for the process; `sudo supervisorctl status` lists it).
7. **Updating:** from `/home/forge/honeybot` run `npm run update`. It pulls `main`, installs, takes a backup, re-registers the slash commands, restarts the process and shows the last log lines. For a shortcut, add `alias honeybot-update='cd /home/forge/honeybot && npm run update'` to `~/.bashrc`. To deploy from Forge's **Deploy Now** button instead, paste `deploy/forge.sh` into the site's deploy script.
8. After a PR that changes the trivia generator, run `npm run import:questions` once.

Stop any other copy of the bot (your dev machine) before starting the server one: two instances on the same token answer every command twice.

## Custom emoji

Suits, the Soulstone and the Red and Black Jokers can use custom emoji (colored badges that read on light and dark themes). They are optional: without them the bot uses plain unicode emoji.

1. `npm run emoji:build` makes the badges in `assets/emoji/` from the Malifaux symbol PNGs (default source `../biggerhat-v3/public/images/Symbols`, or pass a path). The joker badges use art from `assets/game-icons/`; `JOKER_ICON=hat` switches them from the joker card to the jester hat, and both designs are always written to `assets/emoji/options/` with preview sheets. It also writes `preview-light.png` and `preview-dark.png` to check the set. The art isn't committed (`assets/emoji/` is gitignored).
2. `npm run emoji:upload` uploads them to the bot as application emoji (shared by every server; existing names are skipped).
3. Restart the bot. It loads every `hb_*` emoji at startup (`Loaded N custom emoji` in the log); the server needs no files, only the same bot application.

### Credits

The joker badges use the `card-joker` icon (and the alternative `jester-hat`) by Delapouite from [game-icons.net](https://game-icons.net), licensed [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/).

## Development

```bash
npm test       # node:test, in-memory SQLite, no Discord needed
npm run lint
```

- `lib/deck.js`, `lib/games.js`, `lib/slots.js`, `lib/blackjack.js`: pure Fate deck and game rules (no Discord, no database). `slots.returnToPlayer()` computes the exact payout rate; a test keeps it in a sane band.
- `lib/daily.js`, `lib/scheduler.js`: daily trivia rounds and the minute-by-minute scheduler. `lib/submissions.js`: the community question queue. `lib/generator.js`: BiggerHat question generator.
- `lib/economy.js`: wallets and ledger. **All balance changes go through `adjust`.**
- `lib/trivia.js`: question selection, scoring, stats.
- `lib/db.js`: SQLite (better-sqlite3) with append-only migrations.
- `commands/*.js`: one slash command each, auto-loaded; run `npm run deploy` after adding one.
- `data/questions.json`: seed questions, inserted on startup (idempotent by question text).

## Known gaps

- **Review the hand-written trivia questions** (they are tagged `M3E`; the BiggerHat data is 4th edition, so check rules answers such as the Joker values against the current edition).
- Daily trivia posts at an hour in **UTC** (set with `/triviaadmin channel hour:`); there are no per-server time zones yet.
- Backups stay on the same machine unless you copy them elsewhere.
- A slots stake that is refunded after a crash has already fed 8% to the jackpot, so a crash adds a few Soulstones to the pot.
- Game tuning (cheat cost, duel cut, jackpot, daily amounts) lives in `lib/constants.js`.
- Ideas: blackjack splits, a multi-player poker table, a bank/loans, shop items to spend Soulstones on, more generated question types (keywords, upgrades).
