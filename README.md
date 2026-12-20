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
3. Fill your Drive folder `My Drive/RetroDen/` (same idea as EmuVR):
   ```
   RetroDen/ROMs/NES/Some Game (USA).nes
   RetroDen/ROMs/SNES/…  N64/  Genesis/  PS1/  PS2/  PSP/  GBA/  Wii/  GameCube/  Arcade/ …
   RetroDen/Channels/<Channel Name>/<videos>         ← a Live TV channel from your own videos
   RetroDen/Channels/<Channel Name>.txt              ← a Live TV channel of archive.org links, one per line
   RetroDen/Shows/<Show Name>/<episodes>             ← on-demand shows (resume where you left off)
   RetroDen/Custom/Labels/<System>/<rom name>.png    ← custom cartridge labels
   RetroDen/Custom/Posters/*.png, Custom/Misc/wallpaper.png, floor.png
   ```
   Cartridge labels come from your Custom/Labels first, then libretro box art by ROM name (No-Intro naming), then a generated label.

## Your own models (packages)
Every console, handheld, arcade cabinet, controller, TV and cartridge starts as a simple box stand-in. Put your own `.glb` models and names in `RetroDen/Packages/<name>/package.json` (or import a folder/.zip in Settings → Model packages) and they replace the boxes. Packages stay on your machine and are never uploaded. Full guide: [PACKAGES.md](PACKAGES.md).

## Hardware
Consoles plug into TVs with AV cables (click the plug, then click a TV input). Pick up a controller to play while standing; pick up a handheld to play it in your hands; the arcade cabinet has its own screen. Power and reset buttons work, in-game saves are kept automatically, and F2 / F4 save and load states (in VR, hold the left stick down while you play for Save, Load and Reset). Every game has its own save file.

## Live TV
Every channel is a looping schedule computed from the clock, so it's always "on air" with no server: flip to a channel and you land mid-show, and every TV agrees on what's playing. Six Internet Archive channels come preinstalled (cartoons, classic TV, commercials, movies, silent films, Prelinger). Add your own in Tab → Live TV with archive.org links, item ids, `collection:<id>` or `search:<words>`. Archive video streams through the local helper (archive.org's file servers don't allow it to be drawn onto a 3D screen directly).

## Controls
WASD move · mouse look · Shift run · C crouch · **Click** pick up / place / insert / press · **E** use (power, sit at a TV, slide a record out) · **G** grab TVs/consoles/turntable · **R** rotate · **Q** put back · **[ ]** change channel · **Tab** menu · **Esc** stand up.

## Games
- **Wii / GameCube / PS2 / PSP** always run natively: Wii/GameCube in Dolphin.app if installed (real Wii Remotes over Bluetooth), otherwise RetroArch's Dolphin core; PS2 via PCSX2 core; PSP via PPSSPP core.
- **Offline:** Tab → Games → *Save offline* keeps a ROM in browser storage so it loads instantly; games under 128 MB are kept automatically after the first play.
- **Browser cores (default):** RetroArch's libretro cores (via EmulatorJS) run inside the page, one per console, so every TV can show a live game at once. Keyboard or gamepad; only the console you're sitting at gets input.
- **Native RetroArch:** Settings → *Run games with* → Native. The helper launches `/Applications/RetroArch.app` with your installed cores and the room captures its window onto the TV.
- **Arcade:** put FBNeo zips in `ROMs/Arcade` and keep their short names (`ptblank.zip`); the emulator knows a game only by that name, and RetroDen shows the real title. Some boards need a BIOS zip beside them, for example `neogeo.zip` for Neo Geo, `namcoc75.zip` for Point Blank, `cchip.zip` for Operation Wolf. RetroDen tells you which. Start puts the coins in by itself (right stick click in VR); Select is the coin slot if you want more (left stick click). Light gun games get the gun; the second button (right A in VR) is grenades or bombs.
- Some systems need BIOS files (Sega CD, Saturn, PS1 for best compatibility).

## Records (Spotify)
Needs Spotify Premium. Create an app at developer.spotify.com/dashboard, add the Redirect URI shown in Settings, enable Web API + Web Playback SDK, paste the Client ID in Settings → Spotify, then connect in the Records tab. Press a single, album, playlist or a queue "mixtape" (its cover is a collage of every song). Slide the record out (E), put it on the turntable, drop the needle, start the platter.

## Screens & sound
Pause (Esc) or Settings: TV look (Auto by era, CRT scanlines, arcade, composite/RF, pro monitor, clean CRT, clean LCD; each TV can override in Tab → TVs), TV sound (3D, proximity, whole room), vinyl sound (proximity by default, or whole room) and the sound radius. Spotify audio can only be faded by distance, not panned left/right.

## Video formats
mp4/m4v/mov/webm play directly. mkv/avi/wmv/ts etc. are remuxed or transcoded on the fly by the helper (needs `ffmpeg`: `brew install ffmpeg`).

## Light guns
Games that used a light gun are found by name (`js/lightgun.js`). Start one from the **Light gun** filter in the Games menu, or in the built-in **Light gun gallery** room: the controller becomes the gun, and you aim at the TV and pull the trigger (mouse and click on a computer).

Wii light gun games run in Dolphin on the Mac (`helper/wii.js`) and are streamed to the TV in the room; nothing has to be allowed in macOS. Needs Dolphin and ffmpeg. Settings and saves are kept in `~/.retroden/wii`, apart from your own Dolphin.

Arcade games the browser's emulator doesn't have yet (Sega Model 2 such as The House of the Dead, some Namco boards) run on the Mac in RetroArch's FBNeo core (`helper/arcade.js`) and are streamed the same way. Needs the FBNeo core in RetroArch (Online Updater → Core Downloader → Arcade (FinalBurn Neo)) and Apple's command line tools; the helper builds a small windowless player from `helper/arcade-host.c` the first time. Zips keep their FBNeo names: the first release of The House of the Dead is `hotdo.zip`, Revision A is `hotd.zip`. Right stick click: coins and Start, point off the screen: reload. Arcade games play on a cabinet or on the arcade box plugged into a TV.


## Two players

A second headset (or computer) opens the same Wi-Fi address, enters the same 6-digit code, and picks **Join …** on the start screen or in the VR menu's Room tab. You see each other, and whatever one of you moves, plugs in or switches on changes for both. Whoever starts a game is player 1; the other sits down at the same TV, or just points a gun at it, and is player 2. Both need helper 1.9 or later.

- Browser games run on player 1's device, which sends the picture and sound through the Mac (`js/share.js`, `helper/party.js`). Arcade light gun games run on the Mac while two of you play, because the browser's emulator has only one pointer.
- Wii light gun games: each player has their own Wii Remote in Dolphin. In The House of the Dead, player 2 joins with Start (right stick click).
- **Swap players 1 and 2** is in the game's Save menu (hold the left stick). Names and colours are on the start screen and in the Room tab.
- **Voice chat:** each player switches on their own microphone (start screen or Room tab). It goes straight from headset to headset; the Mac only connects the two. Allow the microphone once outside VR.
- **Web TVs** show the same page to both, and both can use it. **Records** turn on both sides, but Spotify only plays in one place per account, so you both hear it only if you each log in with your own.
- The room stays the first player's; nothing is saved to the guest's. Both need helper 1.11 or later for web TVs and swapping.

## Handy things

- **Continue** on the start screen goes back to your last game on the same TV, from where you left off if you like.
- **Games tab:** Search (types on the VR keyboard), Recent, a star for favourites, 🎲 for a random game from the list, and how long you've played each one. Your last 5 games come first in All. They're kept on the device you use.
- **Controls card:** when you start playing a game in VR, a card next to the TV shows which Touch button does what on that system. Save tab → Controls shows it again.
- **Screenshots** (Save tab): the TV's picture goes into `Screenshots`, beside your games folder on the Mac. Without the helper it's downloaded instead.
- **Save states** work in browser games, and since helper 1.11 in arcade and Wii games on the Mac. Browser games have three slots, and the spot where you switch one off is kept by itself, with the time before it as a spare. Games on the Mac have one.
- **Fast-forward** (Save tab, browser games): three times the speed.
- **Options tab:** light gun aim correction, aiming dot, vibration strength, and Picture: Fast, Normal or Sharp (used the next time you enter VR).
- **Room tab:** undo the last move (Z on a keyboard), Tidy up (loose games and controllers go back), TV and game volume, lights (L, or click the stick of the hand holding the TV remote), and Status, which shows whether the Mac answers, the helper's version, what's missing, the frame rate and the last problem.
- **Window:** the sky outside follows the real time of day (dawn, day, dusk and night), and so does the light it lets in.
- **Light:** the room's light and shadows are worked out once when it loads (js/bake.js), and again a second or two after you move a TV or console, so they cost next to nothing while you play. TVs light the room with the colours on their screen.

## Sitting down and the TV remote

Point at a sofa, chair or bean bag and pull the trigger (click) to sit there. From the seat you can reach things across the room, play, watch and use the remote; push the left stick (WASD) to stand up. Holding both grips ends the game but leaves you seated.

The remote lies on the coffee table. Point it at a TV: trigger = channel up, A/X = channel down, B/Y = TV on/off. On a monitor: click, E and G; Q puts it back.

## Bluetooth controllers
Pair a controller with the headset (or computer) and press a button. The first one is player 1, the next player 2. In light gun games the stick aims, the right trigger shoots and the left trigger points away (reload). Hold Select + Start to stand up.
