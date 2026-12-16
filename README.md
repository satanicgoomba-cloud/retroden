# RetroDen

A browser-based retro game room for macOS, inspired by EmuVR: walk around a den full of TVs from different eras, pull cartridges off your shelves, plug them into consoles, watch your Google Drive shows on old CRTs, and press Spotify records for the turntable.

**Play:** https://satanicgoomba-cloud.github.io/retroden/  (use Chrome)

## Setup (once)

1. Install **Google Drive for desktop** and sign in.
2. Install the local helper (it serves your Drive library to the room and launches native RetroArch):
   ```bash
   curl -fsSL https://raw.githubusercontent.com/satanicgoomba-cloud/retroden/main/helper/install.sh | bash
   ```
   It runs at login and pulls updates from this repo every 30 minutes.
3. Fill your Drive folder `My Drive/RetroDen/` (same layout as EmuVR):
   ```
   RetroDen/Games/NES/Some Game (USA).nes
   RetroDen/Games/SNES/…  N64/  Genesis/  PS1/  GBA/  Atari 2600/  Arcade/ …
   RetroDen/TV/<Channel Name>/<videos>          ← every folder is a TV channel
   RetroDen/Custom/Labels/<System>/<rom name>.png  ← custom cartridge labels
   RetroDen/Custom/Posters/*.png
   RetroDen/Custom/Misc/wallpaper.png, floor.png
   ```
   Cartridge labels come from your Custom/Labels first, then libretro box art by ROM name (No-Intro naming), then a generated label.

## Controls
WASD move · mouse look · Shift run · C crouch · **Click** pick up / place / insert / press · **E** use (power, sit at a TV, slide a record out) · **G** grab TVs/consoles/turntable · **R** rotate · **Q** put back · **[ ]** change channel · **Tab** menu · **Esc** stand up.

## Games
- **Browser cores (default):** RetroArch's libretro cores (via EmulatorJS) run inside the page, one per console, so every TV can show a live game at once. Keyboard or gamepad; only the console you're sitting at gets input.
- **Native RetroArch:** Settings → *Run games with* → Native. The helper launches `/Applications/RetroArch.app` with your installed cores and the room captures its window onto the TV.
- Some systems need BIOS files (Sega CD, Saturn, PS1 for best compatibility).

## Records (Spotify)
Needs Spotify Premium. Create an app at developer.spotify.com/dashboard, add the Redirect URI shown in Settings, enable Web API + Web Playback SDK, paste the Client ID in Settings → Spotify, then connect in the Records tab. Press a single, album, playlist or a queue "mixtape" (its cover is a collage of every song). Slide the record out (E), put it on the turntable, drop the needle, start the platter.

## Video formats
mp4/m4v/mov/webm play directly. mkv/avi/wmv/ts etc. are remuxed or transcoded on the fly by the helper (needs `ffmpeg`: `brew install ffmpeg`).
