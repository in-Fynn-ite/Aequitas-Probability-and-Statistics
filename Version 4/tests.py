"""Automatic checks. Run:  python3 tests.py   (uses a temporary library, never your own)"""
import collections
import contextlib
import csv
import http.client
import io
import json
import random
import sqlite3
import tempfile
import threading
import unittest
import xml.etree.ElementTree as ET
import zipfile
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime
from pathlib import Path
from unittest import mock

import app
import library
import stats


class Tests(unittest.TestCase):
    def setUp(self):
        self.folder = tempfile.TemporaryDirectory()
        library.DB = Path(self.folder.name) / "library.db"

    def tearDown(self):
        self.folder.cleanup()

    # ----- statistics, against published or hand-worked values -----
    def test_binomial(self):
        self.assertAlmostEqual(stats.binom_test(9, 10), 22 / 1024)            # (1+10+10+1)/2^10
        self.assertAlmostEqual(stats.binom_test(5, 10), 1.0)
        self.assertEqual(stats.binom_critical(200, 0.05), 85)

    def test_chi_square(self):
        self.assertAlmostEqual(stats.chi_square([10, 20, 30, 20, 20, 20]), 10.0)
        for alpha, critical in stats.CHI2_CRITICAL_DF5.items():
            self.assertAlmostEqual(stats.chi2_p_df5(critical), alpha, places=4)

    def test_runs(self):
        r = stats.runs_test("coin", "HT" * 20)                                # switches every time
        self.assertEqual((r["runs"], r["expected"]), (40, 21))
        self.assertLess(r["p_value"], 0.001)
        self.assertIsNone(stats.runs_test("coin", "HHTT"))

    def test_runs_false_alarm_rate(self):
        hits = sum(stats.runs_test("coin", stats.draw("coin", 200, s))["p_value"] < 0.05 for s in range(2000))
        self.assertTrue(0.03 < hits / 2000 < 0.07, hits / 2000)

    # ----- confidence intervals -----
    def test_interval_published_values(self):
        for k, n, low, high in ((0, 10, 0, .3085), (1, 10, .0025, .4450), (5, 10, .1871, .8129), (10, 10, .6915, 1)):
            for got, want in zip(stats.clopper_pearson(k, n), (low, high)):
                self.assertAlmostEqual(got, want, places=4)

    def test_interval_ends_have_exact_tails(self):
        for k, n in ((3, 20), (86, 200), (170, 1000)):
            low, high = stats.clopper_pearson(k, n)
            self.assertAlmostEqual(sum(stats.binom_pmf(i, n, low) for i in range(k, n + 1)), .025, places=9)
            self.assertAlmostEqual(sum(stats.binom_pmf(i, n, high) for i in range(k + 1)), .025, places=9)

    def test_interval_agrees_with_test(self):
        """0.5 is outside the interval exactly when the test rejects, for every count and n = 1 to 1,000.

        More heads always moves the interval up, so checking the counts on each side of the point where the
        decision changes settles all the others. Up to n = 40 every count is checked, including that ordering.
        """
        def outside(k, n, alpha):
            low, high = stats.clopper_pearson(k, n, alpha)
            return low > .5 or high < .5
        for alpha in stats.Z:
            for n in range(1, 1001):
                c = stats.binom_critical(n, alpha)
                for k in {max(0, c), c + 1, n - c - 1, min(n, n - c)}:
                    rejected = stats.binom_test(k, n) < alpha
                    self.assertEqual((outside(k, n, alpha), k <= c or k >= n - c), (rejected, rejected), (k, n, alpha))
            for n in range(1, 41):
                ends = [stats.clopper_pearson(k, n, alpha) for k in range(n + 1)]
                self.assertEqual(ends, sorted(ends))
                for k in range(n + 1):
                    self.assertEqual(outside(k, n, alpha), stats.binom_test(k, n) < alpha, (k, n, alpha))

    def test_interval_that_used_to_disagree(self):
        a = stats.analyse("coin", "H" * 86 + "T" * 114)
        self.assertFalse(a["reject"])
        self.assertTrue(a["ci"][0] < .5 < a["ci"][1])

    def test_every_face_has_an_interval(self):
        a = stats.analyse("die", "1" * 40 + "6" * 40 + "2345" * 10)           # mean 3.5, yet far from fair
        self.assertAlmostEqual(a["mean"], 3.5)
        self.assertEqual(a["side_ci"], [stats.clopper_pearson(c, 120) for c in a["counts"]])
        self.assertGreater(a["side_ci"][0][0], 1 / 6)
        self.assertEqual(stats.analyse("die", "6" * 9)["side_ci"][0][0], 0)    # a face that never came up

    def test_decimals_follow_the_width(self):
        a = stats.analyse("die", "123456" * 166_667)
        low, high = (f"{v:.{a['ci_decimals']}f}" for v in a["ci"])
        self.assertLess(float(low), float(high))
        a = stats.analyse("coin", "H" * 501_332 + "T" * 498_668)               # rejects, so 0.5 must look outside too
        self.assertTrue(a["reject"])
        self.assertGreater(round(a["ci"][0], a["ci_decimals"]), .5)
        self.assertEqual(stats.decimals([[.4, .6]], .5), 3)
        self.assertEqual(stats.decimals([[6, 6]], 3.5, 2), 2)                  # no width: every throw was a 6

    # ----- close to fair -----
    def test_near_fair_counts_as_fair(self):
        self.assertTrue(stats.is_fair("coin", {"side": "H", "p": .5}))
        self.assertTrue(stats.is_fair("die", {"side": "6", "p": .166667}))
        self.assertFalse(stats.is_fair("coin", {"side": "H", "p": .501}))
        self.assertFalse(stats.is_fair("die", {"side": "6", "p": .167}))
        self.assertTrue(app.errors({"object": "die", "n": 20, "repeats": 100, "seed": 1, "bias": {"side": "1", "p": .166667}})["fair"])
        app.simulate({"object": "coin", "n": 20, "bias": {"side": "H", "p": .5}})
        self.assertIsNone(library.overview()["coin"]["runs"][0]["bias"])

    def test_near_fair_rows_saved_earlier(self):
        library.insert("runs", kind="single", object="coin", n=1, results="H", start="T", bias='{"side": "H", "p": 0.5}')
        library.insert("runs", kind="single", object="coin", n=1, results="H", start="T", bias='{"side": "H", "p": 0.9}')
        coin = library.overview()["coin"]
        self.assertEqual((coin["fair_total"], [s["bias"] is None for s in coin["singles"]]), (1, [False, True]))
        self.assertEqual(library.results_of("singles", "coin"), "H")
        self.assertEqual((len(library.start_pairs("singles", "coin")), library.biased_starts("singles", "coin")), (1, 1))

    # ----- starting side -----
    def test_fisher(self):
        self.assertAlmostEqual(stats.fisher_exact(3, 1, 1, 3), 34 / 70)        # Fisher's tea tasting
        self.assertAlmostEqual(stats.fisher_exact(1, 9, 11, 3), .002759, places=6)
        self.assertEqual(stats.fisher_exact(5, 0, 7, 0), 1)

    def test_unfair_coin_is_not_a_starting_side_effect(self):
        only_heads = stats.same_side("coin", [("H", "H")] * 250 + [("H", "T")] * 150)
        self.assertIsNone(only_heads["p_value"])
        self.assertIn("Every throw started on heads", only_heads["note"])
        both = stats.same_side("coin", [("H", "H")] * 240 + [("H", "T")] * 160 + [("T", "H")] * 60 + [("T", "T")] * 40)
        self.assertAlmostEqual(both["p_value"], 1)                             # 60% heads from either side

    def test_starting_side_effect_is_found(self):
        coin = [("H", "H")] * 140 + [("H", "T")] * 60 + [("T", "T")] * 140 + [("T", "H")] * 60
        self.assertLess(stats.same_side("coin", coin)["p_value"], 1e-6)
        rng = random.Random(1)
        die = [(s, s if rng.random() < .3 else rng.choice("123456")) for s in "123456" * 100]
        self.assertLess(stats.same_side("die", die)["p_value"], 1e-6)

    def test_starting_side_die_false_alarm_rate(self):
        rng, hits = random.Random(5), 0
        for _ in range(1000):                                                  # a loaded die, mostly started on 6
            pairs = list(zip(rng.choices("123456", (1, 1, 1, 1, 1, 5), k=200), rng.choices("123456", (1, 1, 1, 1, 1, 3), k=200)))
            hits += stats.same_side("die", pairs)["p_value"] < .05
        self.assertTrue(.03 < hits / 1000 < .07, hits / 1000)

    def test_starting_side_small_samples(self):
        self.assertIsNone(stats.same_side("coin", []))
        self.assertIsNone(stats.same_side("die", [("1", "1"), ("2", "3")])["p_value"])
        self.assertEqual(stats.same_side("coin", [("H", "H"), ("T", "T")])["p_value"], 1)

    # ----- other statistics -----
    def test_equal_heights_have_no_trend(self):
        for height in (30, 30.1, 30.3, .1):
            self.assertIsNone(stats.height_relation("coin", "HTHHTHT", [height] * 7))
        self.assertAlmostEqual(stats.height_relation("coin", "TTHH", [1, 1, 2, 2])["r"], 1)

    def test_chi_square_limits_match_p_values(self):
        for alpha, critical in stats.CHI2_CRITICAL_DF5.items():
            self.assertAlmostEqual(stats.chi2_p_df5(critical), alpha, places=12)

    # ----- randomness -----
    def test_seed_repeats(self):
        self.assertEqual(stats.draw("die", 500, 301), stats.draw("die", 500, 301))

    def test_system_random_is_fair_and_not_repeatable(self):
        a, b = stats.draw("die", 60_000), stats.draw("die", 60_000)
        self.assertNotEqual(a, b)
        self.assertGreater(stats.analyse("die", a + b)["p_value"], 1e-6)      # fails once in a million runs

    def test_starting_side_does_not_matter(self):
        for start in "HT":
            heads = sum(app.throw({"object": "coin", "start": start})["results"] == "H" for _ in range(1500))
            self.assertGreater(stats.binom_test(heads, 1500), 1e-6, f"starting on {start}")
        self.assertEqual(len(library.start_pairs("singles", "coin")), 3000)

    # ----- input checks -----
    def test_bad_input(self):
        for n in ("", "abc", "-5", "1.5", "1_000", 0, 1_000_001, "9" * 40):
            with self.assertRaises(ValueError, msg=n):
                app.simulate({"object": "coin", "n": n})
        for count in (0, 101):
            with self.assertRaises(ValueError):
                app.throw({"object": "die", "count": count})
        with self.assertRaises(ValueError):
            app.throw({"object": "coin", "bias": {"side": "H", "p": "nan"}})

    # ----- library -----
    def test_hundred_dice(self):
        self.assertEqual(len(app.throw({"object": "die", "count": 100})["results"]), 100)
        self.assertEqual(library.overview()["die"]["single_total"], 100)

    def test_old_library_is_upgraded(self):
        db = sqlite3.connect(library.DB)
        db.executescript(library.SCHEMA)
        db.execute("INSERT INTO runs(kind,object,n,results,seed) VALUES('run','coin',4,'HHHT','301')")
        db.execute("INSERT INTO runs(kind,object,n,results,seed) VALUES('single','coin',1,'T','7')")
        db.commit()
        db.close()
        coin = library.overview()["coin"]
        self.assertEqual((coin["runs"][0]["counts"], coin["single_total"]), ([3, 1], 1))

    def test_archive_starts_empty(self):
        app.throw({"object": "coin"})
        name = app.archive({})["name"]
        self.assertTrue(library.DB.with_name(name).exists())
        self.assertEqual(library.overview()["coin"]["single_total"], 0)

    def test_archives_never_overwrite(self):
        names = []
        with mock.patch.object(library, "datetime") as clock:                  # the same second every time
            clock.now.return_value = datetime(2026, 1, 2, 3, 4, 5)
            for count in (1, 2, 3):
                app.throw({"object": "coin", "count": count})
                names.append(app.archive({})["name"])
        self.assertEqual(names, ["library-2026-01-02-030405.db", "library-2026-01-02-030405-2.db", "library-2026-01-02-030405-3.db"])
        for count, name in zip((1, 2, 3), names):
            with contextlib.closing(sqlite3.connect(library.DB.with_name(name))) as db:
                self.assertEqual(db.execute("SELECT COUNT(*) FROM runs").fetchone()[0], count)

    def together(self, *jobs):
        """Run every job at the same moment and return the errors."""
        gate, wrong = threading.Barrier(len(jobs)), []

        def run(job):
            gate.wait()
            try:
                job()
            except Exception as e:
                wrong.append(repr(e))
        threads = [threading.Thread(target=run, args=(job,)) for job in jobs]
        for t in threads:
            t.start()
        for t in threads:
            t.join()
        return wrong

    def test_new_library_opened_by_many_at_once(self):
        for i in range(10):
            library.DB = Path(self.folder.name) / f"new-{i}.db"
            self.assertEqual(self.together(*[library.overview] * 12), [])

    def test_archiving_during_throws_loses_nothing(self):
        throws = [lambda: app.throw({"object": "coin", "count": 5})] * 30
        self.assertEqual(self.together(*throws, *[lambda: app.archive({})] * 5), [])
        total = 0
        for file in Path(self.folder.name).glob("library*.db"):
            with contextlib.closing(sqlite3.connect(file)) as db:
                if db.execute("SELECT 1 FROM sqlite_master WHERE name='runs'").fetchone():
                    total += db.execute("SELECT COUNT(*) FROM runs").fetchone()[0]
        self.assertEqual(total, 150)

    # ----- answers of the server when the library file has a problem -----
    @contextlib.contextmanager
    def server(self):
        server = app.Server(("127.0.0.1", 0), app.Handler)
        threading.Thread(target=server.serve_forever, daemon=True).start()

        def ask(path, body=None, raw=None, kind="application/json"):
            link = http.client.HTTPConnection("127.0.0.1", server.server_port, timeout=20)
            data = raw if raw is not None else json.dumps(body) if body is not None else None
            link.request("GET" if data is None else "POST", path, data, {"Content-Type": kind})
            answer = link.getresponse()
            out = answer.status, json.loads(answer.read())
            link.close()
            return out
        try:
            with contextlib.redirect_stderr(io.StringIO()):
                yield ask
        finally:
            server.shutdown()
            server.server_close()

    def test_deleted_results_are_reported(self):
        run = app.simulate({"object": "coin", "n": 20})["id"]
        with self.server() as ask:
            self.assertEqual(ask(f"/api/analysis?object=coin&source={run}")[0], 200)
            app.delete({"what": "run", "id": run})
            for source in (run, "singles", "real"):
                status, answer = ask(f"/api/analysis?object=coin&source={source}")
                self.assertEqual((status, "no longer" in answer["error"]), (404, True))

    def test_many_at_once_save_no_starting_side(self):
        app.throw({"object": "die", "count": 5, "start": "3"})
        self.assertEqual({s["start"] for s in library.overview()["die"]["singles"]}, {None})

    def test_library_problems_are_explained(self):
        throw = {"object": "coin"}
        with self.server() as ask, mock.patch.object(library, "WAIT", .1):
            self.assertEqual(ask("/api/throw", throw)[0], 200)
            with contextlib.closing(sqlite3.connect(library.DB)) as other:
                other.execute("BEGIN EXCLUSIVE")
                status, answer = ask("/api/throw", throw)
                self.assertEqual((status, "another program" in answer["error"]), (500, True))
            library.DB.chmod(0o444)
            status, answer = ask("/api/throw", throw)
            self.assertEqual((status, "read-only" in answer["error"]), (500, True))
            library.DB.chmod(0o644)
            self.assertEqual(ask("/api/delete", {"what": "run", "id": 10 ** 30})[0], 400)
            with mock.patch.object(library, "connect", side_effect=OverflowError("int too large")):
                self.assertEqual(ask("/api/library"), (500, {"error": "That number is too large."}))
            library.DB.write_bytes(b"not a library" * 500)
            status, answer = ask("/api/library")
            self.assertEqual((status, "damaged" in answer["error"]), (500, True))
            with mock.patch.object(library, "connect", side_effect=OSError(28, "No space left on device")):
                self.assertIn("full", ask("/api/library")[1]["error"])
            with mock.patch.object(library, "connect", side_effect=OSError("/secret/path")):
                status, answer = ask("/api/library")
                self.assertEqual((status, "secret" in answer["error"]), (500, False))

    def test_strange_requests_get_plain_answers(self):
        post = [("/api/throw", body) for body in (
            [], 5, "x", {}, {"object": ["coin"]}, {"object": "coin", "bias": "abc"}, {"object": "coin", "bias": {"side": "H"}},
            {"object": "coin", "bias": {"p": .5}}, {"object": "coin", "bias": {"side": "H", "p": None}},
            {"object": "coin", "bias": {"side": "H", "p": "x"}}, {"object": "coin", "count": None}, {"object": "coin", "start": "6"})]
        post += [("/api/delete", body) for body in ({}, {"what": "run"}, {"what": ["run"], "id": 1}, {"what": "run", "id": "1; DROP TABLE runs"})]
        post += [("/api/errors", {"object": "coin", "n": 20, "repeats": 100, "seed": 1, "alpha": a}) for a in (None, "x", "nan", .07)]
        post += [("/api/real", {"object": "coin", "result": "H", "height": h}) for h in (None, "x", "inf", [], -1)]
        get = ["/api/analysis", "/api/analysis?object=coin", "/api/analysis?object=coin&source=abc", "/api/analysis?object=coin&source=" + "9" * 40,
               "/api/analysis?object=coin&source=1&alpha=x", "/api/export.csv?object=coin", "/api/export.csv?object=coin&source=-1"]
        with self.server() as ask:
            answers = [(p, b, ask(p, b)) for p, b in post] + [(p, None, ask(p)) for p in get]
            answers += [("raw", raw, ask("/api/throw", raw=raw)) for raw in ("", "{", "null", "[" * 50_000, b"\xff\xfe\x00")]
        for path, body, (status, answer) in answers:
            self.assertEqual(status, 400, (path, body, answer))
            self.assertRegex(answer["error"], r"^[A-Z][^'\"{}_]+\.$")                # a sentence, not Python's own text
            for word in ("Error", "int()", "float", "NoneType", "object has", "Expecting", "codec", "column"):
                self.assertNotIn(word, answer["error"])

    def test_content_type_and_size(self):
        coin = json.dumps({"object": "coin"})
        with self.server() as ask:
            for kind in ("application/json; charset=utf-8", "Application/JSON"):
                self.assertEqual(ask("/api/throw", raw=coin, kind=kind)[0], 200)
            for kind in ("text/plain", "application/x-www-form-urlencoded"):           # what another website could send
                self.assertEqual(ask("/api/throw", raw=coin, kind=kind)[0], 415)
            full = json.dumps({"object": "coin", "x": "a" * (app.MAX_BODY - 40)})
            self.assertEqual(ask("/api/throw", raw=full)[0], 200)
            for size in (app.MAX_BODY, 1_000_000):
                self.assertEqual(ask("/api/throw", raw=full + " " * size), (413, {"error": "That request is too large."}))
            self.assertEqual(ask("/api/nope", {})[0], 404)
        self.assertEqual(library.overview()["coin"]["single_total"], 3)

    def test_forty_requests_at_once(self):
        with self.server() as ask, ThreadPoolExecutor(40) as pool:
            seen = collections.Counter(pool.map(lambda _: ask("/api/library")[0], range(400)))
        self.assertEqual(seen, {200: 400})

    def test_error_rate_seed(self):
        ask = {"object": "coin", "n": 50, "repeats": 500, "alpha": .05}
        first, again, other = (app.errors({**ask, "seed": s})["rejected"] for s in (301, 301, 302))
        self.assertEqual(first, again)
        self.assertNotEqual(first, other)
        self.assertEqual([c["seed"] for c in library.overview()["checks"]], ["302", "301", "301"])
        for seed in (None, "", "abc", -1, 1.5, 10 ** 9 + 1):
            with self.assertRaises(app.Refused, msg=seed):
                app.errors({**ask, "seed": seed})

    # ----- exports -----
    def excel(self):
        """Every sheet of the Excel file as {name: rows of text}. Fails if a part is not valid XML."""
        main = "{http://schemas.openxmlformats.org/spreadsheetml/2006/main}"
        with zipfile.ZipFile(io.BytesIO(library.to_xlsx())) as z:
            names = [s.get("name") for s in ET.fromstring(z.read("xl/workbook.xml")).iter(main + "sheet")]
            out = {}
            for i, name in enumerate(names, 1):
                out[name] = []
                for row in ET.fromstring(z.read(f"xl/worksheets/sheet{i}.xml")).iter(main + "row"):
                    cells = {c.get("r").rstrip("0123456789"): "".join(c.itertext()) for c in row}
                    out[name].append([cells.get(chr(65 + k), "") for k in range(ord(max(cells)) - 64)] if cells else [])
            return out

    def test_excel_p_values(self):
        self.assertEqual([library.p_text(p) for p in (0, 1e-300, 9e-7, 1e-6, .0123456789, 1)], ["<0.000001"] * 3 + [1e-6, .012346, 1])
        app.simulate({"object": "coin", "n": 2000, "seed": 1, "bias": {"side": "H", "p": .9}})
        app.simulate({"object": "coin", "n": 2000, "seed": 1})
        head, sure, fair = self.excel()["Summary"]
        p = head.index("p-value")
        self.assertEqual(sure[p], "<0.000001")
        self.assertAlmostEqual(float(fair[p]), app.analysis({"object": "coin", "source": "2"})["simulated"]["p_value"], places=6)

    def test_excel_says_when_a_run_is_too_long(self):
        with mock.patch.object(library, "MOST_ROWS", 100):
            for n in (100, 101):
                app.simulate({"object": "coin", "n": n, "seed": 1})
            book = self.excel()
        self.assertEqual((len(book["Run 1 coin"]), "Run 2 coin" in book), (101, False))
        note = book["Summary"][0].index("Note")
        self.assertEqual("".join(book["Summary"][1][note:]), "")                # nothing to say about the short one
        self.assertIn("Too long for its own sheet (limit 100 trials)", book["Summary"][2][note])
        self.assertEqual(library.MOST_ROWS, 100_000)

    def test_names_that_used_to_break_exports(self):
        names = ["a\x0bb\x00c", "\x01=1+1", None, "Zoë 🎲 <b>&\"'", "two\nlines", "\ud800x"]
        for name in names[:-1]:                                                # as an older version may have saved them
            library.insert("real_trials", object="coin", result="H", height_cm=30, thrower=name)
        app.real({"object": "coin", "result": "H", "height": 30, "thrower": names[-1]})
        rows = [row[5] for row in self.excel()["Real trials"][1:]]
        self.assertEqual(rows, ["abc", "=1+1", "", "Zoë 🎲 <b>&\"'", "two\nlines", "x"])
        rows = list(csv.reader(io.StringIO(library.to_csv("real", "coin").decode("utf-8-sig"), newline="")))
        self.assertEqual([r[4] for r in rows[1:]], ["abc", "'=1+1", "", "Zoë 🎲 <b>&\"'", "two\nlines", "x"])

    def test_excel_matches_results(self):
        run = app.simulate({"object": "die", "n": 500, "seed": 4, "bias": {"side": "6", "p": .25}})["id"]
        a = app.analysis({"object": "die", "source": str(run)})["simulated"]
        self.assertEqual(a["set_to"], stats.weights("die", {"side": "6", "p": .25}))
        rows = self.excel()["Each side"]
        self.assertEqual(rows[0][5:10], ["Share", "If fair", "Set to", "95% interval from", "95% interval to"])
        for i, row in enumerate(rows[1:]):
            self.assertEqual(int(row[3]), a["counts"][i])
            self.assertEqual([float(v) for v in row[5:10]], [a["proportions"][i], 1 / 6, a["set_to"][i], *a["side_ci"][i]])

    def test_exports(self):
        app.simulate({"object": "die", "n": 50, "seed": 1})
        app.throw({"object": "coin", "count": 3})
        app.real({"object": "coin", "result": "H", "height": 30, "start": "T", "thrower": "=1+1"})
        with zipfile.ZipFile(io.BytesIO(library.to_xlsx())) as z:
            self.assertIsNone(z.testzip())
            self.assertIn("xl/workbook.xml", z.namelist())
        self.assertIn("'=1+1", library.to_csv("real", "coin").decode("utf-8-sig"))


if __name__ == "__main__":
    unittest.main()
