"""The library: every throw, simulation run and real trial, kept in library.db."""
import csv
import io
import json
import os
import re
import sqlite3
import threading
import zipfile
from datetime import datetime
from pathlib import Path
from xml.sax.saxutils import escape

import stats

DB = Path(__file__).with_name("library.db")
SCHEMA = """
CREATE TABLE IF NOT EXISTS runs(id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT, object TEXT,
    n INTEGER, results TEXT, seed TEXT, bias TEXT, made TEXT);
CREATE TABLE IF NOT EXISTS real_trials(id INTEGER PRIMARY KEY AUTOINCREMENT, object TEXT,
    result TEXT, height_cm REAL, thrower TEXT, made TEXT);
CREATE TABLE IF NOT EXISTS error_checks(id INTEGER PRIMARY KEY AUTOINCREMENT, object TEXT,
    bias TEXT, seed TEXT, summary TEXT, made TEXT);
"""
# Columns added in version 3. Older libraries are upgraded when they are opened.
NEW_COLUMNS = [("runs", "start"), ("runs", "counts"), ("real_trials", "start")]
_ready = set()
_lock = threading.RLock()                          # one use of the file at a time, so archiving never cuts into a save
WAIT = 10                                          # seconds to wait if another program is using the file


def prepare(db):
    """Create or upgrade the tables, as one transaction so a second copy of the program cannot get in between."""
    db.execute("BEGIN IMMEDIATE")
    for statement in filter(str.strip, SCHEMA.split(";")):
        db.execute(statement)
    for table, column in NEW_COLUMNS:
        if column not in [r["name"] for r in db.execute(f"PRAGMA table_info({table})")]:
            db.execute(f"ALTER TABLE {table} ADD COLUMN {column} TEXT")
    for r in db.execute("SELECT id, object, results FROM runs WHERE kind='run' AND counts IS NULL").fetchall():
        db.execute("UPDATE runs SET counts=? WHERE id=?", (tally(r["object"], r["results"]), r["id"]))
    db.commit()


def tally(obj, results):
    return json.dumps([results.count(s) for s in stats.OUTCOMES[obj]])


def connect():
    """Open the library. Hold _lock while calling this and until the connection is closed."""
    db = sqlite3.connect(DB, timeout=WAIT)
    try:
        db.row_factory = sqlite3.Row
        db.create_function("near_fair", 2, near_fair)
        if DB not in _ready or not DB.stat().st_size:
            prepare(db)
            _ready.add(DB)
        return db
    except BaseException:
        db.close()
        raise


def archive():
    """Put the current library aside under a dated name and start an empty one."""
    with _lock:
        db = connect()
        try:
            db.execute("BEGIN EXCLUSIVE")            # wait for any other copy of the program to finish saving
        finally:
            db.close()
        stem, number = f"library-{datetime.now():%Y-%m-%d-%H%M%S}", 1
        while True:
            target = DB.with_name(f"{stem}.db" if number == 1 else f"{stem}-{number}.db")
            try:
                target.open("x").close()             # claims the name, and fails if it is taken
                break
            except FileExistsError:
                number += 1
        try:
            os.replace(DB, target)
        except OSError:
            target.unlink()
            raise
        _ready.discard(DB)
        return target.name


def query(sql, args=()):
    with _lock:
        db = connect()
        try:
            rows = [dict(r) for r in db.execute(sql, args)]
            db.commit()
            return rows
        finally:
            db.close()


def insert(table, **row):
    return insert_all(table, [row])


def insert_all(table, rows):
    """Save rows together and return the id of the last one."""
    made = datetime.now().isoformat(sep=" ", timespec="seconds")
    with _lock:
        db = connect()
        try:
            for row in rows:
                row["made"] = made
                cur = db.execute(f"INSERT INTO {table}({','.join(row)}) VALUES({','.join('?' * len(row))})",
                                 list(row.values()))
            db.commit()
            return cur.lastrowid
        finally:
            db.close()


def clean_bias(obj, raw):
    """The saved bias, or None if it is so close to fair that it counts as fair."""
    return None if not raw or stats.is_fair(obj, json.loads(raw)) else raw


def bias_text(raw):
    if not raw:
        return "fair"
    b = json.loads(raw)
    return f"biased: P({b['side']}) = {b['p']}"


def near_fair(obj, raw):
    """clean_bias() for use inside SQL, where SQLite may also try it on rows of the other object."""
    try:
        return clean_bias(obj, raw) is None
    except (ValueError, KeyError, TypeError):
        return False


def overview():
    out = {}
    for obj, sides in stats.OUTCOMES.items():
        singles = query("SELECT id, results AS result, seed, bias, start, made FROM runs "
                        "WHERE kind='single' AND object=? ORDER BY id DESC LIMIT 300", (obj,))
        total = query("SELECT COUNT(*) AS n FROM runs WHERE kind='single' AND object=?", (obj,))[0]["n"]
        fair = {r["results"]: r["n"] for r in query(
            "SELECT results, COUNT(*) AS n FROM runs WHERE kind='single' AND (bias IS NULL OR near_fair(object, bias)) AND object=? "
            "GROUP BY results", (obj,))}
        runs = query("SELECT id, n, counts, seed, bias, made FROM runs "
                     "WHERE kind='run' AND object=? ORDER BY id DESC", (obj,))
        for r in runs:
            r["counts"] = json.loads(r["counts"])
        for r in runs + singles:
            r["bias"] = clean_bias(obj, r["bias"])
        real = query("SELECT * FROM real_trials WHERE object=? ORDER BY id DESC LIMIT 300", (obj,))
        seen = {r["result"]: r["n"] for r in query(
            "SELECT result, COUNT(*) AS n FROM real_trials WHERE object=? GROUP BY result", (obj,))}
        out[obj] = {"singles": singles, "single_total": total, "fair_counts": [fair.get(s, 0) for s in sides],
                    "fair_total": sum(fair.values()), "runs": runs, "real": real,
                    "real_total": sum(seen.values()), "real_counts": [seen.get(s, 0) for s in sides]}
    checks = query("SELECT * FROM error_checks ORDER BY id DESC LIMIT 50")
    for c in checks:
        c["summary"] = json.loads(c["summary"])
    out["checks"] = checks
    return out


def start_pairs(source, obj):
    """(side before, side after) for every throw where the starting side is known."""
    if source == "singles":
        rows = query("SELECT start, results AS result FROM runs WHERE kind='single' AND (bias IS NULL OR near_fair(object, bias)) "
                     "AND start IS NOT NULL AND object=?", (obj,))
    elif source == "real":
        rows = query("SELECT start, result FROM real_trials WHERE start IS NOT NULL AND object=?", (obj,))
    else:
        return []
    return [(r["start"], r["result"]) for r in rows]


def biased_starts(source, obj):
    """How many single throws start_pairs() leaves out because they were biased on purpose."""
    if source != "singles":
        return 0
    return query("SELECT COUNT(*) AS n FROM runs WHERE kind='single' AND bias IS NOT NULL AND NOT near_fair(object, bias) "
                 "AND start IS NOT NULL AND object=?", (obj,))[0]["n"]


def set_to(source, obj):
    """The probability each side was given in a biased run, or None for anything fair or real."""
    if source in ("singles", "real"):
        return None
    rows = query("SELECT bias FROM runs WHERE id=? AND object=?", (int(source), obj))
    raw = clean_bias(obj, rows[0]["bias"]) if rows else None
    return stats.weights(obj, json.loads(raw)) if raw else None


def results_of(source, obj):
    """Results string for 'singles' (fair ones), 'real' or a run id."""
    if source == "singles":
        rows = query("SELECT results AS r FROM runs WHERE kind='single' AND (bias IS NULL OR near_fair(object, bias)) "
                     "AND object=? ORDER BY id", (obj,))
    elif source == "real":
        rows = query("SELECT result AS r FROM real_trials WHERE object=? ORDER BY id", (obj,))
    else:
        rows = query("SELECT results AS r FROM runs WHERE id=? AND object=?", (int(source), obj))
    return "".join(r["r"] for r in rows)


# ---------- exports ----------
MOST_ROWS = 100_000                                # longer runs are left out of Excel; their CSV has every trial


def clean_text(text):
    """Without the characters that a spreadsheet file may not contain, such as a pasted vertical tab."""
    return re.sub("[\x00-\x08\x0b\x0c\x0e-\x1f\ud800-\udfff\ufffe\uffff]", "", str(text))


def p_text(p):
    """A p-value for a cell. It is never really 0, so a tiny one is written as a limit."""
    return "<0.000001" if p < 1e-6 else round(p, 6)


def source_text(seed):
    return "system random" if seed is None else f"seed {seed}"

def sheets():
    """Every sheet of the Excel file as (name, rows)."""
    summary = [["Data set", "Object", "Setting", "Randomness", "Trials", "H / 1", "T / 2", "3", "4", "5", "6",
                "Test", "Statistic", "p-value", "Decision at 0.05", "Saved", "Note"]]
    each = [["Data set", "Object", "Result", "Count", "Trials", "Share", "If fair", "Set to",
             "95% interval from", "95% interval to", "Note"]]
    long = f"Too long for its own sheet (limit {MOST_ROWS:,} trials). Every trial is in its CSV file, from the Library."
    note = "Exact (Clopper-Pearson). Each interval stands alone: not corrected for several sides."

    def add(name, obj, text, setting, seed, made, given=None):
        if not text:
            return
        a = stats.analyse(obj, text)
        counts = a["counts"] + [""] * (6 - len(a["counts"]))
        summary.append([name, obj, setting, seed, a["n"], *counts, a["test"], round(a["statistic"], 4),
                        p_text(a["p_value"]), "Reject H0" if a["reject"] else "Do not reject H0", made,
                        long if name.startswith("Run ") and a["n"] > MOST_ROWS else ""])
        for i, side in enumerate(a["sides"]):
            each.append([name, obj, cell(side), a["counts"][i], a["n"], a["proportions"][i], 1 / len(a["sides"]),
                         given[i] if given else "", *a["side_ci"][i], note])

    for obj in stats.OUTCOMES:
        add("Real trials", obj, results_of("real", obj), "real object", "", "")
        add("Single throws", obj, results_of("singles", obj), "fair", "see Single throws", "")
    runs = query("SELECT * FROM runs WHERE kind='run' ORDER BY id")
    for r in runs:
        add(f"Run {r['id']}", r["object"], r["results"], bias_text(clean_bias(r["object"], r["bias"])), source_text(r["seed"]),
            r["made"], set_to(r["id"], r["object"]))

    book = [("Summary", summary), ("Each side", each)]
    book.append(("Real trials", [["Object", "Trial", "Side up before", "Result", "Drop height (cm)", "Thrown by", "Saved"]] + [
        [t["object"], i, cell(t["start"]), cell(t["result"]), t["height_cm"], t["thrower"], t["made"]]
        for obj in stats.OUTCOMES
        for i, t in enumerate(query("SELECT * FROM real_trials WHERE object=? ORDER BY id", (obj,)), 1)]))
    book.append(("Single throws", [["Object", "Throw", "Side facing before", "Result", "Setting", "Randomness", "Saved"]] + [
        [t["object"], i, cell(t["start"]), cell(t["results"]), bias_text(clean_bias(obj, t["bias"])), source_text(t["seed"]), t["made"]]
        for obj in stats.OUTCOMES
        for i, t in enumerate(query("SELECT * FROM runs WHERE kind='single' AND object=? ORDER BY id", (obj,)), 1)]))
    checks = [["Object", "Setting", "Trials per experiment", "Experiments", "Alpha", "H0 rejected",
               "Rejection rate", "Meaning", "Seed", "Saved"]]
    for c in query("SELECT * FROM error_checks ORDER BY id"):
        s = json.loads(c["summary"])
        checks.append([c["object"], bias_text(c["bias"]), s["n"], s["repeats"], s["alpha"], s["rejected"], s["rate"],
                       "Type I error rate" if s["fair"] else "Power (Type II rate = 1 - this)", c["seed"], c["made"]])
    book.append(("Error rates", checks))
    for r in runs:
        if r["n"] > MOST_ROWS:
            continue
        book.append((f"Run {r['id']} {r['object']}",
                     [["Trial", "Result"]] + [[i, cell(x)] for i, x in enumerate(r["results"], 1)]))
    return book


def cell(result):
    return int(result) if result and result.isdigit() else result


def to_csv(source, obj):
    out = io.StringIO()
    w = csv.writer(out)
    if source == "real":
        w.writerow(["trial", "side_up_before", "result", "height_cm", "thrown_by", "saved"])
        for i, t in enumerate(query("SELECT * FROM real_trials WHERE object=? ORDER BY id", (obj,)), 1):
            who = clean_text(t["thrower"] or "")
            w.writerow([i, t["start"], t["result"], t["height_cm"], "'" + who if who[:1] in "=+-@" and who else who, t["made"]])
    elif source == "singles":
        w.writerow(["throw", "side_facing_before", "result", "setting", "randomness", "saved"])
        for i, t in enumerate(query("SELECT * FROM runs WHERE kind='single' AND object=? ORDER BY id", (obj,)), 1):
            w.writerow([i, t["start"], t["results"], bias_text(clean_bias(obj, t["bias"])), source_text(t["seed"]), t["made"]])
    else:
        w.writerow(["trial", "result"])
        w.writerows(enumerate(results_of(source, obj), 1))
    return out.getvalue().encode("utf-8-sig")


def to_xlsx():
    """A plain .xlsx file, written directly so nothing extra has to be installed."""
    def col(i):
        return (col(i // 26 - 1) if i >= 26 else "") + chr(65 + i % 26)

    def sheet(rows):
        body = []
        for r, row in enumerate(rows, 1):
            cells = []
            for c, v in enumerate(row):
                ref, style = f"{col(c)}{r}", ' s="1"' if r == 1 else ""
                if v is None or v == "":
                    continue
                if isinstance(v, (int, float)):
                    cells.append(f'<c r="{ref}"{style}><v>{v}</v></c>')
                else:
                    cells.append(f'<c r="{ref}"{style} t="inlineStr"><is><t>{escape(clean_text(v))}</t></is></c>')
            body.append(f'<row r="{r}">{"".join(cells)}</row>')
        widths = "".join(
            f'<col min="{i + 1}" max="{i + 1}" customWidth="1" '
            f'width="{min(34, 3 + max(len(str(row[i])) for row in rows[:200] if i < len(row)))}"/>'
            for i in range(len(rows[0])))
        return ('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
                f'<worksheet xmlns="{MAIN}"><sheetViews><sheetView workbookViewId="0">'
                '<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>'
                f'<cols>{widths}</cols><sheetData>{"".join(body)}</sheetData></worksheet>')

    MAIN = "http://schemas.openxmlformats.org/spreadsheetml/2006/main"
    REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
    PKG = "http://schemas.openxmlformats.org/package/2006"
    CT = "application/vnd.openxmlformats-officedocument.spreadsheetml"
    head = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
    book = sheets()
    k = range(1, len(book) + 1)
    files = {
        "[Content_Types].xml": f'{head}<Types xmlns="{PKG}/content-types">'
            '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
            '<Default Extension="xml" ContentType="application/xml"/>'
            f'<Override PartName="/xl/workbook.xml" ContentType="{CT}.sheet.main+xml"/>'
            f'<Override PartName="/xl/styles.xml" ContentType="{CT}.styles+xml"/>'
            + "".join(f'<Override PartName="/xl/worksheets/sheet{i}.xml" ContentType="{CT}.worksheet+xml"/>' for i in k)
            + "</Types>",
        "_rels/.rels": f'{head}<Relationships xmlns="{PKG}/relationships">'
            f'<Relationship Id="rId1" Type="{REL}/officeDocument" Target="xl/workbook.xml"/></Relationships>',
        "xl/workbook.xml": f'{head}<workbook xmlns="{MAIN}" xmlns:r="{REL}"><sheets>'
            + "".join(f'<sheet name="{escape(book[i - 1][0])}" sheetId="{i}" r:id="rId{i}"/>' for i in k)
            + "</sheets></workbook>",
        "xl/_rels/workbook.xml.rels": f'{head}<Relationships xmlns="{PKG}/relationships">'
            + "".join(f'<Relationship Id="rId{i}" Type="{REL}/worksheet" Target="worksheets/sheet{i}.xml"/>' for i in k)
            + f'<Relationship Id="rId{len(book) + 1}" Type="{REL}/styles" Target="styles.xml"/></Relationships>',
        "xl/styles.xml": f'{head}<styleSheet xmlns="{MAIN}"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font>'
            '<font><b/><sz val="11"/><name val="Calibri"/></font></fonts>'
            '<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>'
            '<borders count="1"><border/></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>'
            '<cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs>'
            '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>',
    }
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as z:
        for name, text in files.items():
            z.writestr(name, text)
        for i in k:
            z.writestr(f"xl/worksheets/sheet{i}.xml", sheet(book[i - 1][1]))
    return out.getvalue()
