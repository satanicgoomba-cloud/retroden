# RetroDen model packages

RetroDen ships with plain box stand-ins for every console, handheld, arcade cabinet and controller. A **package** replaces any of them with your own models and renames anything. Packages are applied on your machine only. They are never uploaded, so you can use models you aren't allowed to redistribute.

## Where a package lives

Use either location; both work at the same time:

- **Packages folder (recommended while you build):** `My Drive/RetroDen/Packages/<Package Name>/`, or `~/RetroDen Library/Packages/` without Drive. The local helper reads it straight from disk. Edit a model, reload the page, and you see the change.
- **Imported into the browser:** Tab → Settings → Model packages → *Import package folder…* or *Import .zip…*. It's copied into that browser's storage. Use this on a machine without the helper, such as a headset browser.

Settings → Model packages lists every package. Each one has an on/off switch and an ↑ button to change the order. Packages lower in the list win when two of them change the same thing. Click *Download template package.json* to get a starting file with every id already filled in.

## Layout

```
My Pack/
  package.json
  models/
    nes.glb
    nes_pad.glb
    wood83.glb
```

Models must be **.glb**, which keeps textures and meshes in one file. A `.gltf` with separate files won't load. Units are metres, +Y is up, and the front faces **+Z**, which is glTF's default and what Blender's glTF exporter produces. The origin should sit at the bottom centre, where the model rests on a table.

## package.json

```jsonc
{
  "name": "My Pack",
  "version": "1",
  "author": "me",

  // Rename anything. Keys are the ids listed below.
  "names": {
    "systems":  { "nes": "Nintendo Entertainment System" },   // label used in menus and on generated cart labels
    "consoles": { "nes": "NES" },                             // name shown when you look at the console
    "tvs":      { "wood83": "Grandpa's Zenith" }
  },

  // Consoles, handhelds and arcade cabinets, by system id
  "hardware": {
    "nes": {
      "model": "models/nes.glb",
      "scale": 1,                 // number or [x, y, z]
      "rotation": [0, 0, 0],      // degrees
      "offset": [0, 0, 0],        // metres
      "size": [0.26, 0.09, 0.21], // used to place controllers, the AV plug and carts around it
      "pads": 2,                  // how many controllers sit with it (0 for none)
      "slot": "case",             // optional: how games go in (see "Slot modes" below)
      "lid": { "axis": [1, 0, 0], "angle": -75 },  // only with "slot": "lid"
      "anchors": {                // optional: use these instead of named nodes in the model
        "slot": [0, 0.05, 0.12]
      }
    }
  },

  // Controllers, by system id
  "controllers": {
    "nes": { "model": "models/nes_pad.glb", "wireless": false, "cordColor": "#9a9a9a", "cordRadius": 0.0025 }
  },

  // TVs, by TV id
  "tvs": {
    "wood83": {
      "model": "models/wood83.glb",
      "crt": true,                                       // CRT screen effects (curve, scanlines)
      "screen": { "position": [0, 0.3, 0.2], "size": [0.4, 0.3] },  // only if the model has no "screen" mesh
      "inputs": [[0.3, 0.1, -0.1], [0.3, 0.14, -0.1]]    // AV jack positions (or name nodes av_in_1, av_in_2…)
    }
  },

  // Cartridges / discs / cases, by system id
  "media": {
    "nes": { "model": "models/nes_cart.glb", "label": "label", "dims": [0.12, 0.13, 0.02] }
  },

  // System behaviour tweaks (optional)
  "systems": {
    "nes": { "cartColor": "0x888888" }
  }
}
```

Every field is optional. Leave something out and RetroDen uses its own box for it.

## Named nodes (empties) in your model

Name objects in Blender so RetroDen knows where things go. An empty works, and so does a mesh: a mesh stays visible and also works as a button.

| Node name | On | What it does |
|---|---|---|
| `slot` | consoles, handhelds, cabinets | Where a cartridge sits, or where a disc lies (for disc systems) |
| `power` | consoles, handhelds, cabinets | Click it to switch power on or off |
| `reset` | consoles, cabinets | Click it to reset the game |
| `led` | consoles, handhelds, cabinets | Glows while the power is on (gets an emissive material) |
| `av_out` | consoles | Where the AV cable leaves the console |
| `pad_port_1` … `pad_port_4` | consoles | Where each controller cord plugs in |
| `screen` | handhelds, cabinets, TVs | A mesh whose UVs cover 0–1. The game or video is drawn on it, so a simple plane is best |
| `av_in_1` … | TVs | AV input jacks, where plugs go in |
| `lid` | consoles with `"slot": "lid"` | The hinged lid. Put its origin on the hinge; it opens by rotating `lid.angle` degrees about `lid.axis` |
| `cord` | controllers | Where the cord leaves the controller |
| `label` | media | A mesh with 0–1 UVs that gets the box art or label. Make it just the picture window (a flat quad in front of the sticker works best). UVs are used as Blender shows them; set `"labelFlip": false` in `media` if your art comes out upside down |

Coordinates in `anchors` override the named nodes.

## Slot modes

Set `"slot"` in a `hardware` entry to choose how games go in:

| Mode | What happens |
|---|---|
| `top` | A cartridge stands in the `slot` (the default for cartridge consoles) |
| `front` | A cartridge or card slides into the front |
| `disc` | A disc appears lying at the `slot` |
| `lid` | The `lid` node swings open, the disc drops into the `slot`, and the lid closes. Taking the disc out opens it again |
| `case` | For consoles that don't open: the game case is laid flat on top, at the `slot`, and the game starts as soon as it's set down. Pick the case up to stop it |

## Ids

**Systems** (`hardware`, `controllers`, `media`, `names.systems`, `names.consoles`):

| Kind | Ids |
|---|---|
| Consoles (plug into TVs) | nes, snes, n64, genesis, sms, sg1000, s32x, segacd, saturn, dreamcast, psx, ps2, gc, wii, 3do, pce, atari2600, atari7800, coleco, jaguar |
| Handhelds (own screen, pick up to play) | gb, gbc, gba, nds, gg, lynx, ngp, ws, vb, psp |
| Arcade cabinet (own screen) | arcade |

**TVs:** console58, portable74, wood83, black94, silver03, panel16

## How the hardware works

- **AV cables:** every console has a cable with a plug. Click the plug to unplug it, then click a TV to plug it into that TV's next free input (AV 1, AV 2…). Flip a TV to that input with `[ ]`. Turning a console on switches its TV to the right input.
- **Controllers:** click one to pick it up. While it's in your hand and the console is on, your keyboard and gamepad play the game while you stand in the room:
  - Arrows: move
  - Z, X, A, S: face buttons
  - Q, W: shoulder buttons
  - Enter: Start
  - Right Shift: Select
  - F2 / F4: save / load state
  - F: put the controller down
- **Handhelds:** click one to pick it up. If it's on, it plays in your hands.
- **Arcade cabinet:** click it to play at its own screen.
- **Saves:** in-game saves are kept automatically and written when you power off. Save states use F2 to save and F4 to load, one slot per game.
- **Moving things:** G grabs a console, TV or cabinet. The AV cable stays plugged in and stretches until it's over 6 m long. Controllers follow their console when it moves far away.
