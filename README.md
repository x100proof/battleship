# Battleship

A one-player Battleship web game for a five-year-old, hosted at
https://battleship.example.com.

Two phases:

1. **Setup (grown-ups, PIN-gated)** — a parent picks the grid size
   (2–12 columns × 2–12 rows), paints ships onto the sea by clicking or
   dragging cells (each straight line of painted cells is one ship), and
   presses **OK**.
2. **Play (the kid)** — the child picks a grid reference by tapping a
   **letter** (column, x-axis) and a **number** (row, y-axis), then hits the
   big **FIRE!** button. Misses show a splash (with a harmless "bomb into
   the sea" sploosh), hits show an explosion (with a boom). A ship is only
   revealed — with a sinking animation and glug-glug sound — once every one
   of its cells has been hit. When the whole fleet is sunk: fireworks and a
   fanfare.

Shots are unlimited; the header shows ships-remaining and a shot counter.
All graphics are SVG (no pixel images) and all sounds are synthesized with
the Web Audio API (no audio files).

## Game PIN

When the parent presses **OK**, the painted fleet is shown as the actual
ships and a 4-digit PIN is chosen for that game ("Set a PIN for this game",
entered once, no confirmation). The PIN guards the **New** button for the
duration of the game so the child can't restart into setup and peek at ship
positions. When no game is in progress — before the first game, or after
the fleet is sunk — setup opens without a PIN. (Client-side only:
kid-proofing, not security.)

## Game state

Lives entirely in the browser's `localStorage` (key `battleship-v1`), so a
page refresh resumes the game. Setup and play must happen in the same
browser. "Clear browsing data" wipes the game.

## Architecture

Zero-dependency Node static server ([`server.js`](server.js)) serving
`public/` on `127.0.0.1:3003` (override with `PORT`/`HOST`). All game logic
is client-side in `public/app.js`.

Run locally:

```bash
node server.js       # http://127.0.0.1:3003
```

## Deployment

Follows the usual pattern — see `deploy/`:

- **systemd user service**: `deploy/battleship.service` →
  `~/.config/systemd/user/battleship.service`

  ```bash
  systemctl --user daemon-reload
  systemctl --user enable --now battleship.service
  ```

  Lingering is enabled for this user (`loginctl enable-linger`), so the
  service starts at boot without a login session.

- **nginx vhost**: `deploy/battleship.example.com.nginx` →
  `/etc/nginx/sites-available/battleship.example.com`, symlinked into
  `sites-enabled`. It listens on localhost and the private IP; the public
  front end (`the public proxy`, see `~/code/sysadmin`) terminates
  TLS for `*.example.com` and proxies here over a private network.
