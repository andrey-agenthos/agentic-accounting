"""Builds deploy/site/public/index.html from the website mockup (docs/website/tabula-sajt.html).

Fonts point at /fonts, sign-up links point at the app, and the page gets its meta tags.
Run from the repository root: python3 deploy/site/build.py
"""
import re
from pathlib import Path

APP = "https://app.tabula.ba"
src = Path("docs/website/tabula-sajt.html").read_text(encoding="utf-8")
out = src.replace(" Mockup: served from node_modules; the real site self-hosts them.", " Self-hosted.")
out = re.sub(r"url\('\.\./\.\./node_modules/[^']*/files/([^']+\.woff2)'\)", r"url('/fonts/\1')", out)
out = out.replace('href="/request-access', f'href="{APP}/request-access')
head = """<meta name="description" content="TABULA je AI asistent za knjigovodstvene agencije koje vode samostalne preduzetnike u Republici Srpskoj. Završava do 95% posla, a vama ostaje pregled i odobrenje." />
<meta property="og:title" content="TABULA · AI asistent za knjigovodstvo SP-ova" />
<meta property="og:description" content="Knjige, obrasci 1002 i 1007, uplatnice i email klijentu. Vi samo pregledate i odobrite." />
<meta property="og:url" content="https://www.tabula.ba/" />
<meta property="og:type" content="website" />
<link rel="icon" href="/favicon.svg" type="image/svg+xml" />
<link rel="preload" href="/fonts/inter-latin-wght-normal.woff2" as="font" type="font/woff2" crossorigin />
"""
out = out.replace("</title>\n", "</title>\n" + head, 1)
assert "node_modules" not in out
assert f"{APP}/request-access" in out and f"{APP}/login" in out
assert not re.search(r'href="/(request-access|login|signup)', out), "app links must point at APP"
Path("deploy/site/public/index.html").write_text(out, encoding="utf-8")
print("ok", len(out))
