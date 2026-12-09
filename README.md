### THIS PROJECT IS CURRENTLY FOR PRIVATE USE. THIS IS NOT FOR COMMERCIAL USAGE.
Risk on your own from any further legal consult / cease & official game distributor when hosting a W6P server for "n-0" game under international, and "n-1" for JPN. **DO NOT MESSAGE ME, REPO CONTRIBUTOR OR ANYONE HERE FOR SUPPORT**

> **Note:** Since it's a private project at the moment, you're not allowed to leak, share, publish, making / provide any profit towards any services and usage for commercial purposes. Where implementing this specific repository source code being made into your own build, other than for own personal & private testing use is a discourage & dishonoured act. Any violation of the stated reasons will lead to responsibility from the actions made within our community and banned from any of future projects.

# Bayshore 6RR+ Wangan Midnight Maximum Tune 6RR+ server reimplementation written in TypeScript
This repo is based on the original repo ([ProjectAsakura/Bayshore](https://github.com/ProjectAsakura/Bayshore)).

## What is working
* Same like 6, 6R, 6RR - VSORG [Expedition] (some of them maybe... expedition saving works) from 6R
* Ghost Trophies Saving from 6R
* Custom Frame by Khunmenn
* Story Mode (Update Save Fixed) by valkyrieasyraf
* Bingo Challenge for Ghost Battle (Not fully implemented) by valkyrieasyraf
* Online Championship Match (OCM) from 6R
* Wangan Tournament Ghost Koshien (Pre-Build) by valkyrieasyraf
* Transfer from 6RR

## What is not working
* Transfer from 6, 6R
* Bingo Rewards for Terminal Mode
* Wanted Info for each area (game will crash... idk why)

## Credits
This software is part of [Project Asakura](https://github.com/ProjectAsakura). It was first started by [Astelle Nightshade](https://github.com/ry00001), but most of the game's features were implemented by [Kitsu](https://github.com/shiroikitsu8).

**Special thanks:**
* **[Kitsu](https://github.com/shiroikitsu8):** Code - like a *lot* of code, system administration help.
* **[Emi (PockyWitch)](https://twitter.com/ChocomintPuppy):** Code, technical explanation, help with SSL, a lot more. You are the reason all of this is possible in the first place, Emi.
* **[derole](https://derole.co.uk):** Code, technical help, OpenBanapass.
* **[The Wangan Midnight Emulation Discord server](https://discord.gg/r3nbd4x):** Helping me out on a bunch of stuff.

If you're considering donating to **ME** who made this compatible to 6RR+, contact me on discord `@alternate_2010`. This won't get you anything other than my gratitude, the entire project is and will always remain available to everyone for free. By doing this I'll help you on any technical difficulties for free!

## On TeknoParrot
The TeknoParrot team (TeknoGods) are **not authorised** to use **any part** of this project. **Do not integrate any portion of Bayshore into TeknoParrot.**

# Bayshore-6RRP-main


## First-time setup (secrets are not included)

1. Copy `env.example` to `.env` and fill in your own values.
2. Copy `config.example.json` to `config.json` and edit it.
3. Generate your own TLS key and certificate in the project root:
   `openssl req -x509 -newkey rsa:2048 -nodes -keyout server_wangan.key -out server_wangan.crt -days 3650 -subj "/CN=localhost"`
   (The game client may require a specific CA. Provide your own; never commit it.)
4. Never commit `.env`, `*.key`, `*.crt`, `*.pfx`, `config.json` or database dumps.
"# Bayshore-6RR-PLUS" 
