# games.tejpal.in

Static browser games, hosted on GitHub Pages. No build step and no server.

Play them at **[game.tejpal.in](https://game.tejpal.in)**, which loads the files from here.

| Game | Folder | Play |
|---|---|---|
| Tetris | `tetris/` | [game.tejpal.in/tetris](https://game.tejpal.in/tetris/) |

## Add a game

1. Make a lowercase folder with an `index.html`, e.g. `snake/`.
2. Use relative paths (`./game.js`, not `/game.js`).
3. Prefix `localStorage` keys with the folder name, e.g. `snake:highScore`. All games share one origin.
4. Link the game from the root `index.html`. Each game is its own page with its own look; it does not need to match the others or link back.

Pushing to `main` publishes the change.

## Run locally

```sh
bunx serve .
```
