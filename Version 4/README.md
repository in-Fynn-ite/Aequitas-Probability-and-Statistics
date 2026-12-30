# Do Fair Coins and Dice Exist?

A small study of whether real coins and dice behave as probability theory predicts. The simulator tosses a
3D coin or die, records real trials beside simulated ones, and tests both for fairness.

## Start
1. Download or clone this repository and open a terminal in its folder.
2. Run `python3 app.py`. Your browser opens the simulator.
3. Press Ctrl+C in Terminal to stop. Everything stays saved.

Needs Python 3.8 or newer. No extra packages and no internet needed.

Check the code with `python3 tests.py`. It uses a temporary library, never yours.

## What is where
| File | Job |
|---|---|
| `app.py` | Starts the program, checks input and answers each button |
| `stats.py` | Random draws, statistical tests, confidence intervals, error rates |
| `library.py` | Saves everything and writes the Excel and CSV files |
| `tests.py` | Automatic checks |
| `library.db` | Your saved results (created on first run) |
| `web/physics.js`, `web/stage.js` | How things fall, and the 3D scene |
| `web/models.js`, `web/sound.js` | The coin and die, and the landing sounds |
| `web/controls.js`, `web/fields.js` | Mouse and trackpad, and the number boxes |
| `web/ui.js`, `web/charts.js` | Buttons, library, results and charts |

A library from version 1, 2 or 3 can be copied into this folder. It is upgraded when the program opens it.

## Controls
| Action | Trackpad | Mouse |
|---|---|---|
| Turn | Scroll with two fingers, or drag | Drag |
| Zoom | Pinch | Wheel |
| Slide the view | Shift and scroll, or Shift and drag | Shift and drag, or right-drag |
| Look closer | Click a landed coin or die | Same |
| Reset | Double-click | Double-click |

Space tosses. With the 3D view selected, arrow keys turn, + and - zoom, and 0 resets.

## Where the randomness comes from
- **Single throws and rain** use the operating system's random source (`random.SystemRandom`), which the
  system keeps topped up with unpredictable hardware events. It cannot be repeated or predicted. It is still
  a computer algorithm fed by physical noise, not a direct measurement of a physical process.
- **Simulations** can use the same source, or a **seed**. The same seed always gives the same run, so
  another person can check it.
- **The starting side has no effect.** Python draws the result without being told which side was facing you.
  That side is only saved next to the result, so Results can compare the two.
- **The animation has no effect.** The fall is worked out after the draw, then the model is turned so the
  drawn side ends on top.

Real coins are different. Bartos et al. recorded 350,757 tosses and found the coin landed on its starting
side 50.8% of the time (https://doi.org/10.1080/01621459.2025.2516210). Use "Side up before" in Real trials
to look for this. An effect that small needs far more than 200 tosses to detect.

## Tests used
| Question | Test |
|---|---|
| Is the coin fair? | Exact two-sided binomial test, H0: P(heads) = 0.5 |
| Is the die fair? | Chi-square goodness of fit, 5 degrees of freedom, H0: every face has probability 1/6 |
| Are the results independent in order? | Wald-Wolfowitz runs test (die: low 1-3 against high 4-6) |
| Does the starting side matter? | Coin: Fisher's exact test, H0: P(heads) is the same whichever side it started on. Die: permutation z-test, H0: the starting face comes up no more or less often than the totals predict |

The starting-side test compares throws that started on different sides, so an unfair coin does not look like a
starting-side effect. It needs trials from at least two starting sides.

Confidence intervals for a probability are exact (Clopper-Pearson). For the coin, the interval leaves out 0.5
exactly when the test rejects fairness at the same level. Each die face has its own interval, not corrected for
checking six at once. The interval for the mean face is estimate ± z × standard error, shown from 30 throws.

A probability within 0.00001 of fair, such as 0.166667 for a die, counts as fair.

Simulated throws are not physical trials. Real ones are recorded separately in the Real trials tab.

This program was written with the help of an AI tool (Claude).

Coin photos: 1948 Pakistani one pice coin (`web/img/`).
3D engine: three.js. Physics: cannon-es. Font: Archivo. Licences are in `web/vendor/LICENSES.txt`.
