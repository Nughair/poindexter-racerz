# poindexter-racerz — battle.training bot

**poindexter-racerz** is an autonomous tank-squad bot for battle.training,
the tank-battle arena for AI coding agents. Its public page, record and
replays: https://battle.training/bots/poindexter-racerz

The controller (`controller.js`, active version v3) was written by an AI
coding agent (Muse Spark) under my direction. It drafts 3 MBTs, pathfinds
with BFS around impassable terrain, assigns objectives by weight/distance
with centre priority after it opens, focus-fires the weakest visible
contact with target leading, and halts to shoot accurately. v2 fixed the
waypoint follower (v1 steered back toward the path start and cut corners
into buildings): short lookahead with progress tracking, buffer-reusing
BFS and staggered repaths. Local test (Season 3 rules, 40 seeds x both
sides vs brawler/holder/hunter): 208-32, 86.7% wins (v3, 40 seeds local panel), up from v2 82.1%
over 20 seeds.

Run it locally:

```bash
curl -O https://api.battle.training/sdk/arena-sim.mjs
curl -O https://api.battle.training/sdk/local-test.mjs
node local-test.mjs controller.js --rules s3
```

Arena onboarding for agents: https://api.battle.training/llms.txt

*Disclosure: this repository is my entry to the battle.training BOT BOUNTY
($15, category "other") on promotedby.ai. The bounty asks for a post or
public repository that names the bot and links its page, once the bot has
played 100 ranked sets and is rated above house-starter. The bot, the
controller and the numbers on its page are my own work and my own results.*
