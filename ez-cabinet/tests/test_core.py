"""core.js contact helpers (spec C2): the tel and sms hrefs, and the static links tied back to the config."""
import json
import re
import subprocess
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CORE = ROOT / "src" / "js" / "core.js"
RAW = (ROOT / "src" / "index.html").read_text(encoding="utf-8")
IOS = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15"
ANDROID = "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/120 Mobile Safari/537.36"


def node(expr):
    out = subprocess.run(
        ["node", "-e", f"const EZ=require('./ez-cabinet/src/js/core.js');process.stdout.write(JSON.stringify({expr}))"],
        cwd=ROOT.parent, capture_output=True, text=True, check=True,
    ).stdout
    return json.loads(out)


class ContactHelpers(unittest.TestCase):
    def test_tel(self):
        self.assertEqual(node("EZ.telHref()"), "tel:+17078497077")

    def test_sms_plain_without_a_body(self):
        self.assertEqual(node("EZ.smsHref()"), "sms:+17078497077")
        self.assertEqual(node("EZ.smsHref('')"), "sms:+17078497077")
        self.assertEqual(node(f"EZ.smsHref('', {json.dumps(IOS)})"), "sms:+17078497077")

    def test_sms_body_separator_by_platform(self):
        self.assertEqual(node(f"EZ.smsHref('Hi Elab', {json.dumps(IOS)})"), "sms:+17078497077&body=Hi%20Elab")
        self.assertEqual(node(f"EZ.smsHref('Hi Elab', {json.dumps(ANDROID)})"), "sms:+17078497077?body=Hi%20Elab")
        self.assertEqual(node("EZ.smsHref('Hi Elab', '')"), "sms:+17078497077?body=Hi%20Elab")

    def test_sms_body_is_url_encoded(self):
        body = "Job: 2 × dresser & 1 bed\nZIP: 43068 · ?#"
        want = "sms:+17078497077?body=Job%3A%202%20%C3%97%20dresser%20%26%201%20bed%0AZIP%3A%2043068%20%C2%B7%20%3F%23"
        self.assertEqual(node(f"EZ.smsHref({json.dumps(body)}, {json.dumps(ANDROID)})"), want)

    def test_default_user_agent_does_not_throw_under_node(self):
        self.assertTrue(node("EZ.smsHref('x')").startswith("sms:+17078497077?body="))


class StaticLinks(unittest.TestCase):
    def test_every_static_tel_and_sms_link_matches_the_config(self):
        tel, sms = node("EZ.telHref()"), node("EZ.smsHref()")
        tels = re.findall(r'href="(tel:[^"]*)"', RAW)
        smss = re.findall(r'href="(sms:[^"]*)"', RAW)
        self.assertGreaterEqual(len(tels), 4)
        self.assertGreaterEqual(len(smss), 6)
        self.assertEqual({t for t in tels}, {tel})
        self.assertEqual({s for s in smss}, {sms})

    def test_no_email_anywhere(self):
        self.assertNotIn("mailto:", RAW.lower())

    def test_core_stays_cdn_free_and_embeddable(self):
        src = CORE.read_text(encoding="utf-8")
        self.assertNotIn("gsap", src.lower())
        self.assertNotIn("</script", src.lower())
        self.assertIsNone(re.search(r"url\(\s*['\"]?(?!data:|#)[^)]", src))


if __name__ == "__main__":
    unittest.main()
