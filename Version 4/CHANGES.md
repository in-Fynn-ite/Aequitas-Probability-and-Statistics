# Changes

## Version 4
**Dark mode and a steadier page**
- A light and dark mode, with a button beside the tabs. The choice is remembered. Saved charts use the same colours.
- A wrong number no longer makes the bottom bar taller. The message floats beside its box, waits until you leave the
  box or press a button, and goes as soon as the number is right.
- The 3D view no longer flashes black when its size changes.
- Saved charts name the dashed line, "Expected if fair".

**Fixes to version 3**
- The coin's confidence interval could disagree with its test, for example at 86 heads in 200. It is now exact.
- Results show an interval for every side, "If fair" instead of "Expected", and "Set to" for biased runs. Excel
  has the same numbers in a new sheet, "Each side".
- Intervals show enough decimals for their width. A million throws no longer read "3.50 to 3.50".
- A bias set to a fair value, such as 0.5, is no longer called a missed bias.
- The starting-side test no longer mistakes an unfair coin for a starting-side effect.
- Two new libraries in the same second could overwrite the first one. Names are now always unique.
- Several pages opening a new library at once could fail.
- Problems with the library file are now explained, instead of "The Python program is not running".
- Equal drop heights such as 30.1 cm no longer give a meaningless trend line. Chi-square limits are more precise.
- A slow answer could show one run's results under another run's name.
- After throwing two to five dice, one could be cut off at the edge of the view.
- "30,5" was read as 305. Commas now count only between thousands.
- A double-click recorded a real trial twice.
- The 3D view explains itself if the graphics system interrupts it, and keeps its light when it comes back.
- Opening a run deleted in another tab says so. Clicking Coin or Die again keeps your probability.
- A single throw after many at once no longer saves a starting side nobody saw.
- Chart labels and the Cinematic and Sound boxes no longer overlap other text.
- Error rates have a seed box. The same seed always gave the same answer, with no way to try another.
- Excel shows tiny p-values as "<0.000001" instead of 0, and says when a run is too long for its own sheet.
- Names with hidden control characters, or no name at all, no longer break the exports.
- Bad requests get a plain answer. Very large ones are refused, and many at once are no longer dropped.
- Coins and dice no longer dip into the floor. Edges are smooth, and detail comes back after a slow moment.
- The coin looks the same in Safari as in other browsers.
- Tabs work with the arrow keys, and the keyboard focus stays in place after a throw.
- After many at once, going back to one shows the single coin or die again so it can be turned first.

## Version 3
**Fixed**
- Throwing many dice failed with "The throw did not settle". A die that rolled too far was rejected, and with
  many dice at least one almost always did. Every fall now ends in a valid position.
- When an animation failed, its results were saved but never shown. They are now always shown.
- Numbers above the limit were ignored without a message. Boxes now say what is wrong, accept commas, and
  the limit for a simulation is 1,000,000.
- Single throws used one of only a billion seeds. They now use the operating system's random source directly.
- Confidence intervals were shown for tiny samples, where they mean nothing.
- The library read every saved result each time it opened. It now reads only what it shows.

**Added**
- Live tracking of the current throw in the library
- Starting side saved with each throw, with a test of whether it matters
- Trackpad and mouse controls, hover to identify, click to look closer
- Runs test for independence, charts saved as an image, "Start new library"
- Warning on the stage when the coin or die is biased on purpose
- Lower detail on slow computers
- Automatic checks in `tests.py`

## Version 2
One pice coin, coin rain, turning with the mouse.

## Version 1
3D coin and die, library, tests, error rates, export.
