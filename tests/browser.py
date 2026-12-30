#!/usr/bin/env python3
"""Run every example in a real browser, as an app and as a notebook.

    bash netlify-build.sh && python3 tests/browser.py [url]

Without a url it serves dist/ itself. Needs playwright and Chrome.
"""
import base64, functools, http.server, pathlib, sys, threading, time
from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parent.parent


class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass


if len(sys.argv) > 1:
    BASE = sys.argv[1].rstrip("/") + "/"
else:
    srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(Quiet, directory=str(ROOT / "dist")))
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    BASE = f"http://127.0.0.1:{srv.server_port}/"

failed = 0
def check(ok, what):
    global failed
    failed += not ok
    print(("ok    " if ok else "FAIL  ") + what, flush=True)

DONE = "() => /(ran|ready)$/.test(document.getElementById('status2').textContent)"
code = lambda text: "#code=" + base64.b64encode(text.encode()).decode()
cell = lambda src, lang="python": f"```{lang} {{jupyter.code-cell}}\n{src}\n```\n"

with sync_playwright() as p:
    b = p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox", "--disable-gpu"])

    def visit(path, wait=DONE):
        pg = b.new_page(viewport={"width": 1000, "height": 900})
        pg.problems = []
        pg.on("pageerror", lambda e: pg.problems.append(str(e)))
        t0 = time.time()
        pg.goto(BASE + path)
        pg.wait_for_function(wait, timeout=120000)
        pg.took = time.time() - t0
        pg.errors = lambda: pg.problems + pg.locator(".nr-error").all_inner_texts()
        return pg

    pg = visit("")
    check(not pg.errors() and len(pg.workers) == 0, "gallery: opens without starting Python")
    pg.wait_for_load_state("networkidle")
    broken = pg.evaluate("[...document.images].filter(i => !i.naturalWidth).map(i => i.src)")
    check(not broken, f"gallery: pictures load {broken or ''}")
    links = pg.evaluate("[...document.querySelectorAll('#pv-app a')].map(a => a.getAttribute('href')).filter(h => h.startsWith('?doc='))")
    pg.close()

    docs = sorted(set(links)) + [f"?doc=examples/import/damped-wave.{e}" for e in ("ipynb", "py", "qmd")]
    for d in docs:
        for mode in ("", "&edit"):
            pg = visit(d + mode)
            check(not pg.errors(), f"{d}{mode}  {pg.took:.1f} s  {pg.errors() or ''}")
            pg.close()

    pg = visit("?doc=examples/model.nb.md")
    before = pg.locator(".nr-metric .value").all_inner_texts()
    pg.locator("input[type=range]").evaluate("e => { e.value = 0.2; e.dispatchEvent(new Event('change')); }")
    t0 = time.time()
    pg.wait_for_function("v => [...document.querySelectorAll('.nr-metric .value')].map(e => e.textContent).join() !== v", arg=",".join(before))
    check(True, f"model: a slider changes the numbers, {time.time() - t0:.1f} s  {before[3:]} -> {pg.locator('.nr-metric .value').all_inner_texts()[3:]}")
    pg.close()

    pg = visit("?doc=examples/hello.nb.md")
    for n in ("1", "2"):
        pg.get_by_role("button", name="count me").click()
        pg.wait_for_function("n => document.querySelector('.nr-metric .value')?.textContent === n", arg=n, timeout=10000)
    check(True, "hello: the counter keeps its state")
    pg.close()

    src = cell("import pandas as pd\ndf = pd.DataFrame({'g': ['a', 'b'], 'x': [1.5, None]})\ndf.groupby('g').x.sum(min_count=1)") + cell("1/0")
    pg = visit(code(src))
    table = pg.locator(".nr-dataframe").inner_text().split()
    check(table == ["g", "x", "a", "1.5", "b", "nan"], f"pandas: index and missing values show {table}")
    check("line 1" in pg.locator(".nr-error").inner_text(), "errors: the traceback names the line")
    pg.close()

    pg = visit(code(cell("%pip install cowsay\nimport cowsay\nprint(cowsay.get_output_string('cow', 'hi'))")))
    check("(oo)" in pg.locator("#pv-app").inner_text(), "%pip install: a PyPI package")
    pg.close()

    pg = visit(code(cell("x = 1;", "matlab")))
    check("its own branch" in pg.locator("#pv-app").inner_text() and len(pg.workers) == 0, "an old MATLAB link: explained, not run")
    pg.close()

    saved = cell("import time; time.sleep(1); print('fresh')") + "\n```{jupyter.output output_type=stream}\nsaved\n```\n"
    pg = visit(code(saved), "() => /saved/.test(document.getElementById('pv-app').textContent)")
    check(pg.locator("#pill").is_visible(), "saved results show while Python starts")
    pg.wait_for_function("() => /fresh/.test(document.getElementById('pv-app').textContent)", timeout=60000)
    check("saved" not in pg.locator("#pv-app").inner_text(), "then the run replaces them")
    pg.close()

    # Share: what the author sees is what the reader opens, before Python is there
    doc = "# Sharing\n\n" + cell("import matplotlib.pyplot as plt\nk = nr.slider('k', 1, 9, 2)\nnr.metric('double', 2 * k)\nplt.plot([0, k])") + "\n" + cell("print('k is', k)")
    pg = visit(code(doc))
    pg.locator("input[type=range]").evaluate("e => { e.value = 6; e.dispatchEvent(new Event('change')); }")
    pg.wait_for_function("() => document.querySelector('.nr-metric .value')?.textContent === '12'", timeout=20000)
    pg.evaluate("navigator.clipboard.writeText = async (t) => { window.copied = t; }")
    pg.locator("#share-btn").click()
    pg.wait_for_function("() => !document.getElementById('share-copy').disabled")
    print("      " + pg.locator("#share-what").inner_text())
    pg.locator("#share-copy").click()
    link = pg.evaluate("window.copied")
    with pg.expect_download() as dl: pg.locator("#share-save").click()
    saved_file = "/tmp/nr-" + dl.value.suggested_filename
    dl.value.save_as(saved_file)
    check(dl.value.suggested_filename == "sharing.nb.md" and "image/svg+xml" in open(saved_file).read(), "share: the file holds the results")
    pg.locator("#share-results").uncheck()
    pg.wait_for_function("() => !document.getElementById('share-copy').disabled")
    pg.locator("#share-copy").click()
    bare = pg.evaluate("window.copied")
    check(len(bare) < 600 < len(link), f"share: without results the link is short ({len(bare)}, with results {len(link)})")
    pg.close()

    def no_python(pg): pg.route("**/pyodide.mjs", lambda r: r.abort())
    pg = b.new_page(viewport={"width": 390, "height": 800}); no_python(pg)
    pg.goto(link)
    pg.wait_for_function("() => /did not start/.test(document.getElementById('pill').textContent)", timeout=20000)
    txt = pg.locator("#pv-app").inner_text()
    check("12" in txt and "k is 6" in txt and pg.evaluate("document.querySelector('.nr-figure img').naturalWidth > 0") and pg.locator("input[type=range]").input_value() == "6",
          "reader: text, number, input and figure show even without Python")
    check(not pg.locator("#cells").is_visible() and pg.get_by_role("button", name="Edit").count() == 0, "reader: opens on the app, with no Edit button")
    pg.get_by_role("button", name="Code", exact=True).click()
    txt = pg.locator("#cells").inner_text()
    check(pg.locator(".ed").count() == 2 and "view=code" in pg.url and "12" in txt and "k is 6" in txt, "reader: Code shows the code and the saved results")
    check(pg.evaluate("document.documentElement.scrollWidth <= innerWidth && document.querySelector('header').offsetHeight < 60"), "reader: fits a phone")
    pg.close()

    pg = b.new_page(); pg.goto(link)
    pg.wait_for_selector("input[type=range]")
    pg.locator("input[type=range]").evaluate("e => { e.value = 8; e.dispatchEvent(new Event('change')); }")
    early = pg.locator("#pill").is_visible()
    pg.wait_for_function("() => document.querySelector('.nr-metric .value').textContent === '16' && document.querySelector('.nr-figure svg') && /k is 8/.test(document.getElementById('pv-app').textContent)", timeout=60000)
    check(early, "reader: an input moved before Python is ready counts")
    # No edit mode: typing in Code makes the copy
    result = lambda n: pg.locator(".cell-out").nth(n).inner_text()
    pg.get_by_role("button", name="Code", exact=True).click()
    pg.wait_for_function("() => !document.querySelector('.nbc.running')")
    check(pg.locator(".cell-out .nr-metric .value").inner_text() == "16" and pg.locator("#copy").is_hidden(), "code: shows the results of the app")
    pg.locator(".ed textarea").first.click(); pg.keyboard.press("Control+End"); pg.keyboard.type("\nk = k * 10")
    check("Your copy" in pg.locator("#copy").inner_text() and "Changed" in pg.locator(".nbc.stale .nbc-note").inner_text() and "k is 8" in result(1),
          "code: typing makes a copy, and says that the result is from before")
    pg.keyboard.press("Control+Enter")
    pg.wait_for_function("() => /k is 80/.test(document.querySelectorAll('.cell-out')[1].textContent)", timeout=20000)
    check(pg.locator(".nbc.stale").count() == 0, "code: a run updates the cells below too")
    pg.locator(".ed textarea").last.click(); pg.keyboard.press("Control+End"); pg.keyboard.type("\nprint('unrun')")
    pg.get_by_role("button", name="App", exact=True).click()
    pg.wait_for_function("() => /unrun/.test(document.getElementById('pv-app').textContent)", timeout=20000)
    check("k is 80" in pg.locator("#pv-app").inner_text(), "app: runs the changed code by itself")
    pg.get_by_role("button", name="Undo").click()
    pg.wait_for_function("() => /k is 6/.test(document.getElementById('pv-app').textContent) && document.getElementById('pill').hidden", timeout=20000)
    check("unrun" not in pg.locator("#pv-app").inner_text(), "undo: the original is back, with its inputs")
    pg.get_by_role("button", name="Bring back").click()
    pg.wait_for_function("() => /unrun/.test(document.getElementById('pv-app').textContent)", timeout=20000)
    check("Your copy" in pg.locator("#copy").inner_text(), "undo: can be undone")
    pg.get_by_role("button", name="Code", exact=True).click()
    pg.locator(".md-view h1").click()
    pg.keyboard.press("Control+End"); pg.keyboard.type(" is caring")
    pg.locator("#status2").click()
    pg.wait_for_selector(".md-view h1")
    check(pg.locator(".md-view h1").inner_text() == "Sharing is caring", "text: a click opens it, and leaving closes it")
    check(not pg.locator(".nr-error").count(), "code: no errors")
    pg.close()

    pg = visit("?new")
    pg.locator(".ed textarea").first.click(); pg.keyboard.press("Control+A")
    pg.keyboard.type("for i in range(2):\nprint(i)"); pg.keyboard.press("Home"); pg.keyboard.press("Shift+Tab"); pg.keyboard.press("Tab")
    typed = pg.locator(".ed textarea").first.input_value()
    pg.keyboard.press("Escape"); pg.keyboard.press("Tab")
    check(typed == "for i in range(2):\n    print(i)" and pg.evaluate("document.activeElement.tagName") == "BUTTON", f"code: indents, and the keyboard can leave {typed!r}")
    same = pg.evaluate("[...document.querySelectorAll('.ed')].every(e => Math.abs(e.children[0].scrollHeight - e.children[1].scrollHeight) < 2)")
    check(same and pg.locator("#copy").is_hidden(), "code: the colors and the text have the same height")
    pg.close()

    pg = visit(code(doc) + "&edit=1")
    pg.locator(".ed textarea").last.click(); pg.keyboard.press("Control+End"); pg.keyboard.type("\nprint('new')")
    pg.evaluate("navigator.clipboard.writeText = async (t) => { window.copied = t; }")
    pg.locator("#share-btn").click()
    pg.wait_for_function("() => !document.getElementById('share-copy').disabled", timeout=30000)
    check("new\n```" in pg.evaluate("window.__numerical.shared(true)"), "share: edited code is run before its results are saved")
    pg.close()

    pg = visit("")
    pg.locator("#open-file").set_input_files(saved_file)
    pg.wait_for_function("() => document.querySelector('.nr-figure svg')", timeout=60000)
    check(pg.locator("#nav-seg").is_visible() and "sharing" in pg.title().lower(), "gallery: opens a file from the device")
    pg.close()

    pg = visit("#z=broken")
    check("could not be opened" in pg.locator("#pv-app").inner_text(), "a damaged link: explained")
    pg.close()

    pg = visit("?new")
    pg.locator(".nb-ins .plus").last.click()
    pg.get_by_text("＋ Widget").click()
    pg.get_by_role("button", name="Slider").click()
    pg.wait_for_function("() => document.querySelectorAll('.cell-out input[type=range]').length === 2", timeout=20000)
    check(not pg.errors(), "notebook: insert a widget with +")
    pg.close()
    pg = visit("?doc=examples/waves.nb.md&edit")
    pg.evaluate("document.querySelector('#cells').scrollTop = 1e6")
    pg.wait_for_timeout(300)
    top = pg.evaluate("document.querySelector('#cells').scrollTop")   # the hint at the top goes with the first change
    pg.locator(".nb-ins .plus").last.click()
    pg.get_by_text("＋ Text").click()
    pg.wait_for_timeout(500)
    check(top > 300 and pg.evaluate("document.querySelector('#cells').scrollTop") >= top - 30, "notebook: the page stays in place when a cell is added")
    pg.close()
    pg = visit("?new")
    pg.locator(".nb-ins .plus").last.click()
    pg.get_by_text("＋ Widget").click()
    pg.get_by_role("button", name="Slider").click()
    pg.wait_for_function("() => document.querySelectorAll('.cell-out input[type=range]').length === 2", timeout=20000)
    pg.get_by_role("button", name="App", exact=True).click()
    pg.wait_for_function("() => document.querySelectorAll('#pv-app input[type=range]').length === 2 && document.querySelector('#pv-app svg')")
    check(True, "notebook: and it is in the app")
    pg.close()
    b.close()

print("all good" if not failed else f"{failed} failed")
sys.exit(bool(failed))
