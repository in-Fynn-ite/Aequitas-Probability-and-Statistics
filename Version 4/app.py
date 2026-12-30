"""Do Fair Coins and Dice Exist? - coin and die simulator.

Run:  python3 app.py      (then use the page that opens in your browser)
Stop: press Ctrl+C in this window.
Needs Python 3.8 or newer. Nothing else to install; works without internet.
"""
import json
import math
import re
import socket
import sqlite3
import sys
import threading
import webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlparse

import library
import stats

WEB = Path(__file__).with_name("web").resolve()
TYPES = {".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8",
         ".css": "text/css; charset=utf-8", ".woff2": "font/woff2", ".jpg": "image/jpeg", ".txt": "text/plain; charset=utf-8"}
MAX_TRIALS = 1_000_000                             # an Excel or CSV sheet holds about this many rows
MAX_AT_ONCE = 100
MAX_BODY = 64 * 1024                               # bytes; the page never sends more than a few hundred
PORT = 8301


class Refused(ValueError):
    """The request cannot be carried out. The text is shown to the user, so it must be plain English."""


class Missing(Refused):
    """Asked for something that is no longer in the library."""


def whole(value, low, high, name):
    text = str(value).strip()
    if not re.fullmatch(r"\d{1,15}", text):
        raise Refused(f"{name} must be a whole number.")
    number = int(text)
    if not low <= number <= high:
        raise Refused(f"{name} must be between {low:,} and {high:,}.")
    return number


def decimal(value, wrong):
    """The value as a number, or Refused with the text `wrong`."""
    try:
        number = float(value)
    except (TypeError, ValueError, OverflowError):
        raise Refused(wrong)
    if not math.isfinite(number):
        raise Refused(wrong)
    return number


def common(data):
    obj, bias = data.get("object"), data.get("bias")
    if not isinstance(obj, str) or obj not in stats.OUTCOMES:
        raise Refused("Choose the coin or the die.")
    if bias:
        if not isinstance(bias, dict) or str(bias.get("side")) not in stats.OUTCOMES[obj]:
            raise Refused(f"Choose which side of the {obj} is biased.")
        wrong = "The biased probability must be a number between 0 and 1."
        bias = {"side": str(bias["side"]), "p": decimal(bias.get("p"), wrong)}
        if not 0 < bias["p"] < 1:
            raise Refused(wrong)
    if not bias or stats.is_fair(obj, bias):
        bias = None
    return obj, bias, json.dumps(bias) if bias else None


def side_of(obj, value, name):
    if value in (None, ""):
        return None
    if str(value) not in stats.OUTCOMES[obj]:
        raise Refused(f"{name} is not a side of the {obj}.")
    return str(value)


# ---------- what each button does ----------
def throw(data):
    """Draw one result per coin or die from the operating system's random source.

    The side that was facing the user is saved next to the result, but it is never passed to
    draw(), so turning the coin or die first cannot change the odds.
    """
    obj, bias, saved = common(data)
    count = whole(data.get("count", 1), 1, MAX_AT_ONCE, "The number at once")
    results = stats.draw(obj, count, None, bias)
    start = side_of(obj, data.get("start"), "The starting side") if count == 1 else None
    library.insert_all("runs", [dict(kind="single", object=obj, n=1, results=r, seed=None, bias=saved, start=start)
                                for r in results])
    return {"results": results}


def simulate(data):
    obj, bias, saved = common(data)
    n = whole(data.get("n"), 1, MAX_TRIALS, "Number of times")
    seed = None if data.get("seed") is None else whole(data["seed"], 0, 10 ** 9, "Seed")
    results = stats.draw(obj, n, seed, bias)
    run = library.insert("runs", kind="run", object=obj, n=n, results=results, bias=saved,
                         seed=None if seed is None else str(seed), counts=library.tally(obj, results))
    return {"id": run}


def real(data):
    obj, _, _ = common({"object": data.get("object")})
    result = str(data.get("result"))
    if result not in stats.OUTCOMES[obj]:
        raise Refused("That is not a possible result.")
    height = decimal(data.get("height"), "Enter the drop height in cm first.")
    if not 0 < height <= 500:
        raise Refused("Drop height must be between 0 and 500 cm.")
    return {"id": library.insert("real_trials", object=obj, result=result, height_cm=height,
                                 start=side_of(obj, data.get("start"), "The side up before"),
                                 thrower=library.clean_text(str(data.get("thrower") or "")).strip()[:60])}


def errors(data):
    obj, bias, saved = common(data)
    n = whole(data.get("n"), 10, 2000, "Trials per experiment")
    repeats = whole(data.get("repeats"), 100, 10_000, "Number of experiments")
    seed = whole(data.get("seed"), 0, 10 ** 9, "Seed")
    if n * repeats > 5_000_000:
        raise Refused("That is too many throws. Use fewer trials or fewer experiments.")
    summary = stats.error_rates(obj, n, repeats, seed, alpha_of(data), bias)
    library.insert("error_checks", object=obj, bias=saved, seed=str(seed), summary=json.dumps(summary))
    return summary


def delete(data):
    table = {"run": "runs", "real": "real_trials", "check": "error_checks"}.get(str(data.get("what")))
    if not table:
        raise Refused("Choose what to delete.")
    library.query(f"DELETE FROM {table} WHERE id=?", (whole(data.get("id"), 1, 10 ** 15, "The number of the item"),))
    return {"ok": True}


def archive(_):
    return {"name": library.archive()}


def alpha_of(data):
    wrong = "Choose a significance level of 0.10, 0.05 or 0.01."
    alpha = decimal(data.get("alpha", 0.05), wrong)
    if alpha not in stats.Z:
        raise Refused(wrong)
    return alpha


def source_of(q):
    """'singles', 'real' or the number of a run, as text."""
    source = q.get("source", "")
    if source in ("singles", "real"):
        return source
    if not re.fullmatch(r"[0-9]{1,15}", source):
        raise Refused("Choose which results to use.")
    return source


def analysis(q):
    obj, _, _ = common(q)
    alpha, chosen = alpha_of(q), source_of(q)
    out = {"simulated": stats.analyse(obj, library.results_of(chosen, obj), alpha),
           "real": stats.analyse(obj, library.results_of("real", obj), alpha)}
    if not out["simulated"]["n"]:
        raise Missing("Those results are no longer in the library. The list has been updated.")
    for key, source in (("simulated", chosen), ("real", "real")):
        out[key]["same_side"] = stats.same_side(obj, library.start_pairs(source, obj), library.biased_starts(source, obj))
    out["simulated"]["set_to"] = library.set_to(chosen, obj)
    rows = library.query("SELECT result, height_cm FROM real_trials WHERE object=? ORDER BY id", (obj,))
    out["height"] = stats.height_relation(obj, [r["result"] for r in rows], [r["height_cm"] for r in rows])
    return out


ACTIONS = {"/api/throw": throw, "/api/simulate": simulate, "/api/real": real,
           "/api/errors": errors, "/api/delete": delete, "/api/archive": archive}


NOT_UNDERSTOOD = "The program did not understand that request. Reload the page and try again."


def trouble(e):
    """What to tell the user when the library file or the disk fails. The details go to the terminal."""
    print(f"{type(e).__name__}: {e}", file=sys.stderr)
    text = str(e).lower()
    if isinstance(e, OverflowError):
        return "That number is too large."
    if "locked" in text:
        return "The library file is being used by another program. Close it, then try again."
    if "readonly" in text or isinstance(e, PermissionError):
        return "The library file cannot be changed. Check that library.db and its folder are not read-only."
    if "not a database" in text or "malformed" in text:
        return "The library file is damaged. Move library.db out of the program folder to start a new one."
    if "full" in text or "no space" in text:
        return "The disk is full, so nothing was saved."
    return "The library file could not be used. The Terminal window shows the details."


class Server(ThreadingHTTPServer):
    request_queue_size = 128                       # connections that may wait their turn; the standard 5 drops some


class Handler(BaseHTTPRequestHandler):
    timeout = 30                                   # seconds before giving up on a connection that goes quiet

    def reply(self, body, kind="application/json", status=200, filename=None):
        if not isinstance(body, bytes):
            body = json.dumps(body).encode()
        self.send_response(status)
        self.send_header("Content-Type", kind)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        if filename:
            self.send_header("Content-Disposition", f'attachment; filename="{filename}"')
        self.end_headers()
        self.wfile.write(body)

    def from_this_computer(self):
        """Only answer pages opened from this app, not other websites."""
        ok = self.headers.get("Host", "").split(":")[0] in ("127.0.0.1", "localhost")
        if not ok:
            self.reply({"error": "Not allowed"}, status=403)
        return ok

    def do_GET(self):
        if not self.from_this_computer():
            return
        url = urlparse(self.path)
        q = {k: v[0] for k, v in parse_qs(url.query).items()}
        try:
            if url.path == "/api/library":
                self.reply(library.overview())
            elif url.path == "/api/analysis":
                self.reply(analysis(q))
            elif url.path == "/api/export.xlsx":
                self.reply(library.to_xlsx(), "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                           filename="coin-die-library.xlsx")
            elif url.path == "/api/export.csv":
                (obj, _, _), source = common(q), source_of(q)
                name = source if source in ("real", "singles") else f"run-{int(source)}"
                self.reply(library.to_csv(source, obj), "text/csv", filename=f"{obj}-{name}.csv")
            else:
                path = (WEB / (url.path.lstrip("/") or "index.html")).resolve()
                if WEB in path.parents and path.is_file():
                    self.reply(path.read_bytes(), TYPES.get(path.suffix, "application/octet-stream"))
                else:
                    self.reply({"error": "Not found"}, status=404)
        except Exception as e:
            self.explain(e)

    def explain(self, e):
        """Answer a request that failed: plain words for the user, never the inner workings."""
        if isinstance(e, (ConnectionError, socket.timeout)):       # the browser went away, so nobody is listening
            return
        if isinstance(e, Refused):
            self.reply({"error": str(e)}, status=404 if isinstance(e, Missing) else 400)
        elif isinstance(e, (sqlite3.Error, OSError, OverflowError)):
            self.reply({"error": trouble(e)}, status=500)
        elif isinstance(e, (ValueError, KeyError, TypeError, AttributeError)):
            print(f"{type(e).__name__}: {e}", file=sys.stderr)
            self.reply({"error": NOT_UNDERSTOOD}, status=400)
        else:
            raise e

    def body(self):
        """The data sent with a POST, or None if it was refused and answered here."""
        size = self.headers.get("Content-Length", "0").strip()
        if not re.fullmatch(r"[0-9]{1,15}", size):
            raise Refused(NOT_UNDERSTOOD)
        size = int(size)
        if size > MAX_BODY:
            left = min(size, 20 * MAX_BODY)        # read some of it, or the browser reports a broken connection
            while left > 0:
                got = len(self.rfile.read(min(left, MAX_BODY)))
                left = left - got if got else 0
            self.reply({"error": "That request is too large."}, status=413)
            return None
        raw = self.rfile.read(size)
        if self.headers.get_content_type() != "application/json":     # also keeps other websites from posting here
            self.reply({"error": "Send the data as JSON."}, status=415)
            return None
        try:
            data = json.loads(raw)
        except (ValueError, RecursionError):
            raise Refused(NOT_UNDERSTOOD)
        if not isinstance(data, dict):
            raise Refused(NOT_UNDERSTOOD)
        return data

    def do_POST(self):
        if not self.from_this_computer():
            return
        try:
            data = self.body()
            if data is None:
                return
            action = ACTIONS.get(urlparse(self.path).path)
            if action:
                self.reply(action(data))
            else:
                self.reply({"error": "Not found"}, status=404)
        except Exception as e:
            self.explain(e)

    def log_message(self, *args):
        pass


def main():
    for port in range(PORT, PORT + 20):
        try:
            server = Server(("127.0.0.1", port), Handler)
            break
        except OSError:
            continue
    else:
        sys.exit("No free port found. Close other copies of this app and try again.")
    address = f"http://127.0.0.1:{port}"
    print(f"Simulator running at {address}\nLibrary file: {library.DB}\nPress Ctrl+C to stop.")
    if "--no-browser" not in sys.argv:
        threading.Timer(0.5, webbrowser.open, [address]).start()
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nStopped. Your library is saved.")


if __name__ == "__main__":
    main()
