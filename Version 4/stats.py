"""Statistics for the fair coin / fair die project (standard library only)."""
import math
import random

OUTCOMES = {"coin": ["H", "T"], "die": ["1", "2", "3", "4", "5", "6"]}
# Chi-square critical values for 5 degrees of freedom
CHI2_CRITICAL_DF5 = {0.10: 9.236356899781123, 0.05: 11.070497693516351, 0.01: 15.086272469388987}
Z = {0.10: 1.645, 0.05: 1.960, 0.01: 2.576}
NEAR_FAIR = 1e-5                                   # so 0.5, or 1/6 typed as 0.166667, counts as fair


# ---------- drawing random results ----------
def weights(obj, bias=None):
    """Probability of each outcome. No bias means a fair coin or die.

    bias = {"side": "H", "p": 0.6}: that side gets probability p and
    the other sides share what is left equally.
    """
    sides = OUTCOMES[obj]
    if not bias:
        return [1 / len(sides)] * len(sides)
    side, p = str(bias["side"]), float(bias["p"])
    if side not in sides or not 0 < p < 1:
        raise ValueError("The biased probability must be between 0 and 1.")
    rest = (1 - p) / (len(sides) - 1)
    return [p if s == side else rest for s in sides]


def is_fair(obj, bias=None):
    """True if every side has its fair probability, give or take NEAR_FAIR."""
    return all(abs(w - 1 / len(OUTCOMES[obj])) <= NEAR_FAIR for w in weights(obj, bias))


def draw(obj, n, seed=None, bias=None):
    """n independent results as a string, e.g. 'HTTH' or '3616'.

    seed=None  uses the operating system's random source, which cannot be predicted or repeated.
    seed=301   uses a repeatable generator, so anyone can reproduce the run.
    """
    rng = random.SystemRandom() if seed is None else random.Random(seed)
    return "".join(rng.choices(OUTCOMES[obj], weights=weights(obj, bias), k=n))


# ---------- binomial test for the coin ----------
def binom_pmf(k, n, p):
    log_c = math.lgamma(n + 1) - math.lgamma(k + 1) - math.lgamma(n - k + 1)
    return math.exp(log_c + k * math.log(p) + (n - k) * math.log(1 - p))


def _near(n, p):
    """Counts within 12 standard deviations of the mean. The rest add nothing measurable."""
    mean, reach = n * p, 12 * math.sqrt(n * p * (1 - p)) + 12
    return max(0, int(mean - reach)), min(n, int(mean + reach))


def binom_test(k, n, p=0.5):
    """Exact two-sided p-value for H0: P(success) = p.

    Adds the probability of every count that is no more likely than the one observed.
    At p = 0.5 the distribution is symmetric, so this equals twice the smaller tail.
    """
    low, high = _near(n, p)
    if not low <= k <= high:
        return 0.0
    limit = binom_pmf(k, n, p) * (1 + 1e-7)
    return min(1.0, math.fsum(q for q in (binom_pmf(i, n, p) for i in range(low, high + 1)) if q <= limit))


def binom_critical(n, alpha):
    """Largest c such that heads <= c or heads >= n - c rejects H0: p = 0.5 (-1: never)."""
    low, _ = _near(n, 0.5)
    total, c = 0.0, low - 1
    for i in range(low, n // 2 + 1):
        total += binom_pmf(i, n, 0.5)
        if 2 * total > alpha:
            break
        c = i
    return c


# ---------- exact confidence interval for a probability ----------
def beta_cdf(x, a, b):
    """Regularised incomplete beta function I_x(a, b), by its continued fraction (Lentz's method)."""
    if x <= 0 or x >= 1:
        return float(x >= 1)
    if x > (a + 1) / (a + b + 2):                    # the fraction converges quickly only below this point
        return 1 - beta_cdf(1 - x, b, a)
    front = math.exp(math.lgamma(a + b) - math.lgamma(a) - math.lgamma(b) + a * math.log(x) + b * math.log1p(-x)) / a
    tiny, c, total = 1e-300, 1.0, 1.0
    d = 1 / ((1 - (a + b) * x / (a + 1)) or tiny)
    total = d
    for m in range(1, 100_000):
        for term in (m * (b - m) * x / ((a + 2 * m - 1) * (a + 2 * m)),
                     -(a + m) * (a + b + m) * x / ((a + 2 * m) * (a + 2 * m + 1))):
            d = 1 / ((1 + term * d) or tiny)
            c = (1 + term / c) or tiny
            total *= c * d
        if abs(c * d - 1) < 1e-15:
            break
    return front * total


def clopper_pearson(k, n, alpha=0.05):
    """Exact interval for a probability after k successes in n trials.

    Each tail gets alpha / 2. For p = 0.5 that is the same rule as binom_test, so the interval
    leaves out 0.5 exactly when the test rejects it.
    """
    def lower(k):
        if k == 0:
            return 0.0
        log_c = math.lgamma(n + 1) - math.lgamma(k) - math.lgamma(n - k + 1)
        low, high, p = 0.0, k / n, k / n / 2         # P(X >= k) grows with p: find where it equals alpha / 2
        for _ in range(200):
            gap = beta_cdf(p, k, n - k + 1) - alpha / 2
            if gap < 0:
                low = p
            else:
                high = p
            slope = math.exp(log_c + (k - 1) * math.log(p) + (n - k) * math.log1p(-p))
            new = p - gap / slope if slope > 0 else low
            if not low < new < high:                 # Newton's step left the bracket: halve it instead
                new = (low + high) / 2
            if abs(new - p) <= 1e-15 * p or new in (low, high):
                return new
            p = new
        return p
    return [lower(k), 1 - lower(n - k)]


def decimals(intervals, fair, least=3):
    """Decimal places that keep the two ends of every interval apart, and on the correct side of `fair`."""
    places = least
    for low, high in intervals:
        if high > low:
            places = max(places, math.ceil(-math.log10(high - low)) + 1)
    while places < 10 and any((low > fair) != (round(low, places) > round(fair, places)) or
                              (high < fair) != (round(high, places) < round(fair, places)) for low, high in intervals):
        places += 1
    return places


# ---------- are the results independent of each other? ----------
def runs_test(obj, results):
    """Wald-Wolfowitz runs test: do results switch as often as independent ones should?

    Coin: heads against tails. Die: low (1-3) against high (4-6).
    """
    if obj == "die":
        results = results.translate(str.maketrans("123456", "TTTHHH"))
    a, b = results.count("H"), results.count("T")
    n = a + b
    if a < 10 or b < 10:
        return None                                # the normal approximation needs more data
    runs = 1 + results.count("HT") + results.count("TH")
    mean = 2 * a * b / n + 1
    var = (mean - 1) * (mean - 2) / (n - 1)
    z = (runs - mean) / math.sqrt(var)
    return {"runs": runs, "expected": mean, "z": z, "p_value": math.erfc(abs(z) / math.sqrt(2))}


def fisher_exact(a, b, c, d):
    """Two-sided Fisher test for the table [[a, b], [c, d]]: do both rows have the same probability?"""
    row, other, col = a + b, c + d, a + c
    n = row + other

    def log_choose(n, k):
        return math.lgamma(n + 1) - math.lgamma(k + 1) - math.lgamma(n - k + 1)

    def pmf(x):
        return math.exp(log_choose(row, x) + log_choose(other, col - x) - log_choose(n, col))

    mean = row * col / n
    reach = 12 * math.sqrt(mean * (other / n) * ((n - col) / max(1, n - 1))) + 12
    low, high = max(0, col - other, int(mean - reach)), min(row, col, int(mean + reach))
    if not low <= a <= high:
        return 0.0
    limit = pmf(a) * (1 + 1e-7)
    return min(1.0, math.fsum(q for q in map(pmf, range(low, high + 1)) if q <= limit))


def same_side(obj, pairs, left_out=0):
    """Does the starting side matter? pairs: [(start, result), ...]

    Compares throws that started on different sides, so an unfair coin or die does not look like a
    starting-side effect. left_out: throws not used because they were biased on purpose.
    Coin: Fisher's exact test. Die: does the starting face come up more or less often than the totals
    of each face predict? (normal approximation, with the variance over all ways to pair them)
    """
    n, sides = len(pairs), OUTCOMES[obj]
    if n == 0:
        return None
    table = {s: [0] * len(sides) for s in sides}
    for start, result in pairs:
        table[start][sides.index(result)] += 1
    starts, ends = [sum(table[s]) for s in sides], [sum(col) for col in zip(*table.values())]
    same = sum(table[s][i] for i, s in enumerate(sides))
    out = {"n": n, "same": same, "expected": sum(a * b for a, b in zip(starts, ends)) / n / n, "p_value": None,
           "by_start": [{"start": s, "n": starts[i], "counts": table[s]} for i, s in enumerate(sides) if starts[i]],
           "left_out": left_out, "test": None, "note": ""}
    if len(out["by_start"]) < 2:
        name = {"H": "heads", "T": "tails"}.get(out["by_start"][0]["start"], out["by_start"][0]["start"])
        out["note"] = (f"Every throw started on {name}, so a starting-side effect cannot be told apart from an unfair {obj}. "
                       "Record throws that start on other sides too.")
    elif obj == "coin":
        out.update(test="Fisher's exact test", p_value=fisher_exact(*table["H"], *table["T"]))
    else:
        both = [a * b for a, b in zip(starts, ends)]
        mean = sum(both) / n
        var = (sum(both) ** 2 / n + n * sum(both) - sum(x * (a + b) for x, a, b in zip(both, starts, ends))) / (n * (n - 1))
        if min(mean, n - mean) < 5 or var <= 0:
            out["note"] = "Needs more throws: at least 5 expected matches."
        else:
            out.update(test="Permutation z-test", p_value=math.erfc(abs(same - mean) / math.sqrt(2 * var)))
    return out


# ---------- chi-square test for the die ----------
def chi_square(counts):
    n = sum(counts)
    expected = n / len(counts)
    return sum((o - expected) ** 2 / expected for o in counts)


def chi2_p_df5(x):
    """P(chi-square with 5 degrees of freedom > x), closed form."""
    if x <= 0:
        return 1.0
    return math.erfc(math.sqrt(x / 2)) + \
        math.sqrt(2 * x / math.pi) * math.exp(-x / 2) * (1 + x / 3)


# ---------- summary of one data set ----------
def analyse(obj, results, alpha=0.05):
    sides, n = OUTCOMES[obj], len(results)
    counts = [results.count(s) for s in sides]
    out = {"object": obj, "n": n, "sides": sides, "counts": counts, "alpha": alpha}
    if n == 0:
        return out
    out["proportions"] = [c / n for c in counts]
    # One interval per side, each on its own: not corrected for looking at several sides at once
    out["side_ci"] = [clopper_pearson(c, n, alpha) for c in counts]
    out["side_decimals"] = decimals(out["side_ci"], 1 / len(sides))
    if obj == "coin":
        c = binom_critical(n, alpha)
        out.update(test="Exact binomial test", statistic=counts[0],
                   critical=[c, n - c] if c >= 0 else None,
                   p_value=binom_test(counts[0], n),
                   ci=out["side_ci"][0],
                   ci_of="P(heads)", expected_value=0.5)
    else:
        values = [int(s) for s in sides]
        mean = sum(v * c for v, c in zip(values, counts)) / n
        var = sum(c * (v - mean) ** 2 for v, c in zip(values, counts)) / max(1, n - 1)
        margin = Z[alpha] * math.sqrt(var / n)
        x2 = chi_square(counts)
        out.update(test="Chi-square goodness-of-fit test", statistic=x2, df=5,
                   critical=CHI2_CRITICAL_DF5[alpha], p_value=chi2_p_df5(x2),
                   mean=mean, sd=math.sqrt(var), ci=[mean - margin, mean + margin] if n >= 30 else None,
                   ci_of="mean face", expected_value=3.5)
    out["ci_decimals"] = decimals([out["ci"]], out["expected_value"], 3 if obj == "coin" else 2) if out["ci"] else None
    out["reject"] = out["p_value"] < alpha
    out["runs"] = runs_test(obj, results)
    out["running"] = running(obj, results)
    return out


def running(obj, results, points=160):
    """Running share of heads (coin) or running mean (die), thinned for plotting."""
    n = len(results)
    marks = sorted({max(1, round(n ** (i / (points - 1)))) for i in range(points)} | {n})
    value = {"H": 1, "T": 0} if obj == "coin" else {s: int(s) for s in OUTCOMES["die"]}
    total, line, j = 0, [], 0
    for i, r in enumerate(results, 1):
        total += value[r]
        if i == marks[j]:
            line.append([i, total / i])
            j += 1
    return line


def height_relation(obj, results, heights):
    """Pearson r and least-squares line of result on drop height."""
    y = [int(r) if obj == "die" else int(r == "H") for r in results]
    n = len(y)
    if n < 3 or min(heights) == max(heights):        # one height only: there is no relation to find
        return None
    mx, my = sum(heights) / n, sum(y) / n
    sxx = sum((x - mx) ** 2 for x in heights)
    syy = sum((v - my) ** 2 for v in y)
    if sxx == 0 or syy == 0:
        return None
    sxy = sum((x - mx) * (v - my) for x, v in zip(heights, y))
    slope = sxy / sxx
    r = sxy / math.sqrt(sxx * syy)
    return {"n": n, "r": r, "r2": r * r, "slope": slope, "intercept": my - slope * mx}


# ---------- Type I and Type II errors ----------
def error_rates(obj, n, repeats, seed, alpha, bias=None):
    """Repeat a whole n-trial experiment many times; count how often H0 is rejected."""
    rng = random.Random(seed)
    w, sides = weights(obj, bias), OUTCOMES[obj]
    truly_fair = is_fair(obj, bias)
    c = binom_critical(n, alpha) if obj == "coin" else None
    rejected = 0
    for _ in range(repeats):
        sample = rng.choices(sides, weights=w, k=n)
        if obj == "coin":
            h = sample.count("H")
            rejected += h <= c or h >= n - c
        else:
            rejected += chi_square([sample.count(s) for s in sides]) > CHI2_CRITICAL_DF5[alpha]
    out = {"n": n, "repeats": repeats, "alpha": alpha, "fair": truly_fair,
           "rejected": rejected, "rate": rejected / repeats}
    if obj == "coin":                    # the coin can also be checked by theory
        out["theory"] = math.fsum(binom_pmf(k, n, w[0]) for k in range(n + 1)
                                  if k <= c or k >= n - c)
    return out
