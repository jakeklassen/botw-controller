# Footfall

**Play it: https://jakeklassen.github.io/botw-controller/**

A gray-box character controller for keyboard and mouse or gamepad. The movement aims for the
qualities people like in open-world adventure games: instant response, visible weight and
moves that flow into each other. The character and course are original. Footfall timing comes
from motion capture of real people. The poses on top are authored by hand, and everything
between is computed.

    git clone https://github.com/jakeklassen/botw-controller.git
    cd botw-controller
    pnpm install
    pnpm dev        # http://localhost:5180

Keyboard: WASD or arrow keys move, Shift sprint, C walk, Space jump (tap for a low hop), drag to look.
Gamepad: sticks, right trigger to sprint, bottom face button to jump, R3 to centre.
V or the left bumper switches to the previous project's controller in the same spot.
T is quarter speed, F marks planted feet, R resets.

## How it works

- `src/controller.ts` moves the body: acceleration, turning, skids, jumps. No bones.
- `src/animator.ts` animates it. A foot is a contact in the world. It locks where it lands,
  and the pelvis and knees are solved around it. Steady strides follow a cadence. Stops,
  reversals, landings and turning on the spot use timed steps aimed at where the body will be.
- `src/ease.ts` keeps the body's momentum when its goal suddenly changes, so no change of move shows
  as a pop. It notices the jump itself, so new moves are covered too.
- `src/style.ts` is the character: lean, open elbows, shoulder and hip twist, heel kick, bounce.
  Each pace has its own short block of numbers. Change these to change who is running, and use
  the Style slider under Tuning to set how much of it he wears (`usual` in `src/gaits.ts`). Link's
  proportions of lean, arm spread and kick were measured as a reference. No game data is used.
- `src/gaits.ts` puts that style on the captured strides and blends them by speed. Contact
  timing and the path of each foot on the ground come from the capture. `scripts/mocap/bake.ts` makes `gaits.json`.
  Each pace uses one person, close to their real speed: walk 1.15 m/s (CMU subject 35), run 4.4
  (subject 16, recorded at the equivalent of 3.7) and sprint 5.6 (subject 127, recorded at 4.2).
  CMU has no true sprint. Subject 143's files are really 60 frames a second, not 120, so
  they look twice as fast as they were. Do not use them without correcting that.
- Turning is limited to about 1.5 g sideways, so the faster the run, the wider the turn.
- A reversal always turns away from the foot that braces it, so the legs cannot cross.
- `src/terrain.ts` is the course. `src/skin.ts` lets the shoes bend at the ball.
- `src/legacy/` is the earlier controller, copied for comparison. It assumes flat ground.

## Checking motion

`src/takes.ts` holds scripted inputs. `pnpm test` runs them all on the real skeleton and
checks foot slide, leg reach, joint snaps and response times. `src/anatomy.test.ts` starts
turns from 60 to 180 degrees on every part of the stride and checks that the legs never
intersect, the knees never cross, and steady strides stay close to the styled ones.
`src/pivot.test.ts` turns hard at every point of the stride and `src/slope.test.ts` runs down long
ramps, both watching for a flung leg. `src/stairs.test.ts` checks that he stays upright on
stairs, walking down or standing on a tread. `src/keys.test.ts` reverses with a real
moment between two keys, and changes direction again mid-turn. `src/smooth.test.ts` runs circles and
stairs and checks that no swinging foot hitches. `src/air.test.ts` checks
that a jump looks like a leap and not a fall. `src/tap.test.ts` hammers a direction key at every
rhythm and checks that the legs take turns.
`src/rhythm.test.ts` checks that the legs keep the styled stride's timing and that circling stays
physically possible. With `pnpm dev` running,
`node scripts/sheet.mjs "take=reverse&from=1.15&to=1.85&n=18&view=side" reverse` renders a
filmstrip to `review/`, and `node scripts/play.mjs` drives the real page with key presses.
Set `CHROME` if Chrome is somewhere unusual.

## Publishing

Every push to `main` runs the checks and tests, then publishes the build to GitHub Pages.

## Credit

The data used in this project was obtained from mocap.cs.cmu.edu. The database was created with
funding from NSF EIA-0196217. BVH conversion by cgspeed.
