# Zen

Zen is a relaxing experience to unwind after a long and stressful day at work.
Put on headphones, tap to begin, and take a slow walk along a path through a
glowing wireframe valley. As you walk, the evening turns to night.

![A walk through Zen: an obelisk, pines and a great tree under the moon, with a torii gate at the end of the path](screenshot.jpg)

Along the way you pass great old trees and stands of pines, stone obelisks,
ponds and rivers, and deer, horses and foxes. Now and then a heron lifts off the
water. Every torii gate you walk under shifts the colours of the world, and on a
timed walk the moon grows until it hangs over the last gate. The ambient music
and sounds are generated as you go, so no two walks sound the same.

## Run it

Zen is plain HTML, CSS and JavaScript with no build step and no dependencies.
Serve the folder with any static file server and open it in a browser. For
example, with Python:

```bash
git clone https://github.com/rezponze/Zen.git
cd Zen
python3 -m http.server 8642
```

Then open <http://localhost:8642> and tap or click to begin. Sound starts on
that first tap, because browsers only allow audio after you interact with the
page.

## How to walk

- **Tap or click** to begin. Tap things along the way (trees, animals, birds,
  gates) to hear them.
- **Move the mouse** or **drag** to look around.
- **Hold** the screen, or hold **Space**, to linger and slow down.
- **5 / 10 / 20** sets the length of the walk; **∞** walks without end.
- **breathe** (or **B**) shows a breathing guide; **sound** (or **M**) mutes;
  **full** (or **F**) goes fullscreen.
