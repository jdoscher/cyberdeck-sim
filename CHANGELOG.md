# Changelog

## [0.1.0] - 2026-11-28

First public release, a proof of concept.

- Browser editor served by a Python standard-library server (`python3 cyberdeck.py`), three.js vendored, no build step.
- 14 low-poly built-in parts, STL import (units, keep file coordinates), part packs, and SolidCraft `.sc` import when SolidCraft is installed.
- Face-to-face attach, named connectors, welds, hinge and spin joints with limits, exploded view, undo/redo.
- Overlap highlighting, power budget and runtime, ASCII dashboard in the side terminal and on display parts.
- Saves as `.deck` zips; exports PNG, BOM CSV, assembled STL and 3MF.
- `--data DIR` keeps the built-in parts available (they're always read from the app folder).
