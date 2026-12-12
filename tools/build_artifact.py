"""Assemble the Claude-artifact demo (sample data only) into an output folder.

Usage:  python tools/build_artifact.py OUT_DIR
Layout: index.html (demo hub), food.html, order.html, assets/, i18n/, config.json, data/, staff/
The staff page is included ONLY because this is invented sample data for judges. Never do this with real exports.
"""
import glob, json, os, shutil, subprocess, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def main(out):
    if os.path.isdir(os.path.join(ROOT, "exports")):
        sys.exit("STOP: exports/ exists (real data). The artifact must be built from sample data only.")
    out = os.path.abspath(out)
    shutil.rmtree(out, ignore_errors=True)
    os.makedirs(os.path.join(out, "staff"))
    site = os.path.join(ROOT, "site")
    shutil.copytree(os.path.join(site, "assets"), os.path.join(out, "assets"))
    shutil.copytree(os.path.join(site, "i18n"), os.path.join(out, "i18n"))
    if os.path.exists(os.path.join(site, "config.json")):
        shutil.copy(os.path.join(site, "config.json"), out)
    # food list becomes food.html; links that pointed at index.html must follow it
    for src, dst in (("index.html", "food.html"), ("order.html", "order.html")):
        shutil.copy(os.path.join(site, src), os.path.join(out, dst))
    for f in glob.glob(os.path.join(out, "*.html")) + glob.glob(os.path.join(out, "assets", "*.js")):
        t = open(f, encoding="utf-8").read()
        t2 = t.replace('href="index.html"', 'href="food.html"').replace('"index.html"', '"food.html"')
        if t2 != t:
            open(f, "w", encoding="utf-8").write(t2)
    for f in ("index.html", "staff.js", "staff.css"):
        shutil.copy(os.path.join(ROOT, "staff", f), os.path.join(out, "staff", f))
    p = os.path.join(out, "staff", "index.html")
    text = open(p, encoding="utf-8").read()  # read BEFORE opening for write (open "w" truncates first)
    open(p, "w", encoding="utf-8").write(text.replace("../site/assets/", "../assets/"))
    shutil.copy(os.path.join(ROOT, "staff", "comment_suggestions.json"), os.path.join(out, "staff"))
    env = dict(os.environ, SITE_BASE_URL="..")
    subprocess.run([sys.executable, os.path.join(ROOT, "build.py"), "--data", os.path.join(ROOT, "data"),
                    "--site", out, "--staff", os.path.join(out, "staff")], check=True, env=env, cwd=ROOT)
    for f in ("comment_suggestions.json", "partner_links.csv"):
        os.remove(os.path.join(out, "staff", f))
    # demo hub with a partner picker (partners with orders; most changes first)
    rows = []
    for f in glob.glob(os.path.join(out, "data", "p", "*.json")):
        d = json.load(open(f, encoding="utf-8"))
        if d["orders"]:
            rows.append([d["partner_id"], os.path.basename(f)[:-5], d["type"], d["town"], len(d["orders"]),
                         sum(len(o["changes"]) for o in d["orders"])])
    rows.sort(key=lambda r: (-r[5], r[0]))
    hub = open(os.path.join(ROOT, "tools", "artifact_hub.html"), encoding="utf-8").read()
    open(os.path.join(out, "index.html"), "w", encoding="utf-8").write(hub.replace("__P__", json.dumps(rows)))
    files = []
    for r, _, fs in os.walk(out):
        for x in fs:
            full = os.path.join(r, x)
            files.append({"as": os.path.relpath(full, out).replace(os.sep, "/"), "path": full.replace(os.sep, "/")})
    empty = [f["as"] for f in files if os.path.getsize(f["path"]) == 0]
    if empty:
        sys.exit("STOP: empty files in artifact: %s" % ", ".join(empty))
    json.dump(files, open(out + "_files.json", "w"))
    print("artifact folder: %s (%d files); file list: %s_files.json" % (out, len(files), out))


if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else "artifact_out")
