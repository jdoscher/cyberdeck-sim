# Part format

A part is a folder: `parts/<source>/<slug>/`

```
part.stl      binary or ASCII STL, millimetres (imports are converted to binary mm)
part.json     metadata (below); every field is optional
license.txt   optional, travels with the part in packs and decks
```

`<source>` groups parts in the library (`builtin`, `user`, or anything you like). `builtin` is read-only.
Slugs are lowercase letters, digits, `.`, `_` and `-`.

## part.json

```json
{
  "format": 1,
  "name": "Raspberry Pi 5",
  "category": "compute",
  "description": "85 x 56 mm SBC, ports on the +X edge.",
  "color": "#2f7d4a",
  "mass_g": 46,
  "power":     { "idle_w": 2.7, "typ_w": 5.0, "peak_w": 12.0, "volts": 5.0 },
  "battery":   { "wh": 43.2, "volts": 7.4, "max_w": 60 },
  "regulator": { "efficiency": 0.9, "out_volts": 5.0, "max_w": 25 },
  "screen":    { "center": [0, 0, 12], "normal": [0, 0, 1], "up": [0, 1, 0], "size": [155, 87] },
  "connectors": [
    { "name": "bottom", "point": [0, 0, 0], "normal": [0, 0, -1] }
  ],
  "notes": "Power figures are estimates.",
  "author": "you",
  "license": "CC-BY-4.0"
}
```

| Field | Meaning |
|---|---|
| `category` | `structure`, `compute`, `display`, `input`, `power`, `radio`, or `misc` |
| `mass_g` | Grams. Leave it out to estimate from the mesh volume (PLA at about 35% fill), marked `~` in the app |
| `power` | Draw in watts at idle, typical and peak load. These are summed for the deck |
| `battery` | Makes the part a battery: capacity in Wh, nominal volts, optional max output in W |
| `regulator` | Conversion efficiency (0–1). The deck uses the lowest efficiency present, or 85% when there's none |
| `screen` | A rectangle on the part (centre, outward normal, up direction and size in mm, all in part coordinates) where the live ASCII terminal is drawn |
| `connectors` | Named attach points. In attach mode they show as diamonds; clicking one mates exactly at that point and normal |

Coordinates are the STL's own, in mm, with Z up. A part imported with recentring sits centred on XY with
its bottom at z=0. Imports also record `source_units` and `file_offset` (how far the mesh was moved).

## Sharing

- **Part pack**: a zip of `parts/<slug>/part.stl` + `part.json` (+ license). Download one from the inspector
  and install with **+ Part pack** (or drop the zip on the window).
- **Deck**: a `.deck` zip of `deck.json` + `parts/<source>/<slug>/…` for every non-built-in part used. Opening
  a deck installs any parts you don't already have into `parts/user/`, and identical parts are reused.
