"""The owner's facts (spec C1, C5, C8): the markup's fallback copy is checked against the config block, so the two
cannot drift, and every copy change the spec asks for is asserted here."""
import html
import json
import re
import subprocess
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "src" / "index.html"
RAW = SRC.read_text(encoding="utf-8")


def load_config():
    out = subprocess.run(
        ["node", "-e", "process.stdout.write(JSON.stringify(require('./ez-cabinet/src/js/core.js')))"],
        cwd=ROOT.parent, capture_output=True, text=True, check=True,
    ).stdout
    return json.loads(out)


def to_text(markup):
    markup = re.sub(r"<(script|style)\b.*?</\1>", " ", markup, flags=re.S | re.I)
    markup = re.sub(r"<!--.*?-->", " ", markup, flags=re.S)
    markup = re.sub(r"<[^>]+>", " ", markup)
    markup = html.unescape(markup).replace("’", "'")
    return re.sub(r"\s+", " ", markup).strip()


EZ = load_config()
TEXT = to_text(RAW)
LOWER = TEXT.lower()


def ld():
    m = re.search(r'<script type="application/ld\+json">(.*?)</script>', RAW, re.S)
    return json.loads(m.group(1))


def money(r):
    return f"${r[0]}–${r[1]}"


class ConfigTests(unittest.TestCase):
    def test_keys_are_exactly_the_spec_keys(self):
        self.assertEqual(
            set(EZ),
            {"CONTACT", "HOURS", "PRICES", "GUARANTEE", "CREDENTIALS", "TOWNS", "FRANKLIN_ZIPS", "THUMBTACK",
             "PHOTOS", "SITE", "AS_OF", "ZIP_TOWN", "OUTSIDE"},   # D5 adds the ZIP-to-town table and V6's message
        )

    def test_values_are_the_owners(self):
        self.assertEqual(EZ["CONTACT"], {"tel": "+17078497077", "sms": "+17078497077", "display": "(707) 849-7077", "email": None})
        self.assertEqual(EZ["HOURS"], {"tz": "America/New_York", "open": "08:00", "close": "22:00", "days": [0, 1, 2, 3, 4, 5, 6]})
        p = EZ["PRICES"]
        self.assertEqual((p["piece"], p["wardrobe"], p["cabinet"], p["rta"], p["minimum"]), ([75, 150], [120, 250], [80, 150], [35, 60], 75))
        self.assertEqual(p["label"], "Typical range. Final price after photos.")
        self.assertEqual(EZ["GUARANTEE"], "If anything I built loosens within 30 days, I come back and fix it free.")
        self.assertEqual(EZ["CREDENTIALS"], {"insured": True, "licensedDisconnects": True})
        self.assertEqual(len(EZ["TOWNS"]), 16)
        self.assertEqual(EZ["THUMBTACK"]["furniture"], None)
        self.assertTrue(EZ["THUMBTACK"]["cabinets"].endswith("/service/564187683095027717"))
        self.assertEqual(EZ["PHOTOS"], {"headshot": None, "beforeAfter": []})
        self.assertEqual(EZ["SITE"], {"url": None, "ogImage": None})
        self.assertEqual(EZ["AS_OF"], "December 2026")

    def test_overrides_are_shallow_merged_and_core_loads_without_a_document(self):
        out = subprocess.run(
            ["node", "-e",
             "globalThis.EZ_OVERRIDES={PRICES:null};const e=require('./ez-cabinet/src/js/core.js');"
             "process.stdout.write(JSON.stringify([e.PRICES,e.CONTACT.display,typeof document]))"],
            cwd=ROOT.parent, capture_output=True, text=True, check=True,
        ).stdout
        self.assertEqual(json.loads(out), [None, "(707) 849-7077", "undefined"])

    def test_franklin_zips(self):
        z = EZ["FRANKLIN_ZIPS"]
        for zip_ in ("43068", "43215", "43209", "43054"):
            self.assertIn(zip_, z)
        for zip_ in ("43015", "43130", "45202"):
            self.assertNotIn(zip_, z)
        self.assertTrue(all(isinstance(x, str) and re.fullmatch(r"\d{5}", x) for x in z))
        self.assertGreaterEqual(len(z), 40)
        self.assertEqual(len(z), len(set(z)))

    def test_core_is_the_first_body_script(self):
        body = RAW[RAW.index("<body"):]
        self.assertEqual(re.search(r"<script\b[^>]*>", body).group(0), '<script src="js/core.js">')


class MarkupMatchesConfig(unittest.TestCase):
    def test_markup_matches_config(self):
        c = EZ["CONTACT"]
        self.assertTrue(c["display"] in RAW)
        self.assertTrue("tel:" + c["tel"] in RAW)
        self.assertTrue("sms:" + c["sms"] in RAW)
        self.assertTrue(EZ["GUARANTEE"] in TEXT)
        self.assertTrue(EZ["PRICES"]["label"] in TEXT)
        self.assertTrue("as of " + EZ["AS_OF"] in TEXT)
        for k in ("piece", "wardrobe", "cabinet", "rta"):
            self.assertTrue(money(EZ["PRICES"][k]) in TEXT, k)

    def test_price_text_carries_the_hide_hook(self):
        # Task 19 hides every [data-ez-prices] element when EZ.PRICES is null; each price must sit inside one.
        for k in ("piece", "wardrobe", "cabinet", "rta"):
            rng = money(EZ["PRICES"][k])
            for m in re.finditer(re.escape(rng), RAW):
                head = RAW[: m.start()]
                tag = re.search(r"<[a-z0-9]+\b[^>]*data-ez-prices[^>]*>(?:(?!</).)*$", head, re.S)
                self.assertTrue(tag, f"{rng} at {m.start()} is not inside a data-ez-prices element")
        self.assertRegex(RAW, r"data-ez-prices[^>]*>[^<]*" + re.escape(EZ["PRICES"]["label"]))

    def test_jsonld_matches_config(self):
        j = ld()
        digits = re.sub(r"\D", "", EZ["CONTACT"]["tel"])
        self.assertEqual(re.sub(r"\D", "", j["telephone"]), digits)
        h = j["openingHoursSpecification"]
        self.assertEqual((h["opens"], h["closes"]), (EZ["HOURS"]["open"], EZ["HOURS"]["close"]))
        names = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"]
        self.assertEqual(set(h["dayOfWeek"]), {names[d] for d in EZ["HOURS"]["days"]})
        self.assertEqual(len(h["dayOfWeek"]), len(EZ["HOURS"]["days"]))

    def test_towns_match(self):
        a = re.search(r"Where do you work\?.*?<div class=\"faq__a\">(.*?)</div>", RAW, re.S)
        self.assertTrue(a, "no 'Where do you work?' FAQ")
        answer = to_text(a.group(1))
        for t in EZ["TOWNS"]:
            self.assertIn(t, answer)
        cities = [x["name"] for x in ld()["areaServed"] if x["@type"] == "City"]
        self.assertEqual(sorted(cities), sorted(EZ["TOWNS"]))

    def test_credentials_are_claimed_only_when_true(self):
        self.assertTrue(EZ["CREDENTIALS"]["insured"] and EZ["CREDENTIALS"]["licensedDisconnects"])
        self.assertTrue("Yes, I'm insured. I'm also licensed for plumbing and electrical disconnects." in TEXT)


class TrustCopy(unittest.TestCase):
    """C6: the static trust markup (guarantee, credentials, as-of) is tied to the config, so it cannot drift."""

    def test_guarantee_sits_in_hero_foot_and_contact(self):
        foot = re.search(r'<div class="hero__foot">(.*?)</div>', RAW, re.S).group(1)
        contact = re.search(r'<section class="cta" id="contact".*?</section>', RAW, re.S).group(0)
        for where, markup in (("hero foot", foot), ("#contact", contact)):
            self.assertEqual(to_text(markup).count(EZ["GUARANTEE"]), 1, where)

    def test_credentials_line_agrees_with_config(self):
        m = re.search(r'<p class="credentials[^"]*">(.*?)</p>', RAW, re.S)
        self.assertTrue(m, "no credentials line")
        line = to_text(m.group(1))
        c = EZ["CREDENTIALS"]
        self.assertIn("Background-checked", line)  # the owner's Thumbtack credential, in Elab's name (V2)
        self.assertEqual("Insured" in line, c["insured"])
        self.assertEqual("Licensed for plumbing and electrical disconnects" in line, c["licensedDisconnects"])
        self.assertEqual(line, "Background-checked · Insured · Licensed for plumbing and electrical disconnects")

    def test_as_of_sits_beside_top_pro_46_and_29(self):
        stamp = "as of " + EZ["AS_OF"]
        foot = to_text(re.search(r'<div class="hero__foot">(.*?)</div>', RAW, re.S).group(1))
        self.assertIn("Top Pro", foot)
        self.assertIn(stamp, foot)
        stats = {to_text(m.group(1)) for m in re.finditer(r'<div class="stat">(.*?)</div>', RAW, re.S)}
        for n in ("46", "29"):
            hit = [t for t in stats if re.search(r"\b%s\b" % n, t)]
            self.assertTrue(hit, n)
            for t in hit:
                self.assertIn(stamp, t, n)
        meta = to_text(re.search(r'<div class="reviews__meta">.*?<p>(.*?)</p>', RAW, re.S).group(1))
        self.assertIn("29 verified reviews", meta)
        self.assertIn(stamp, meta)

    def test_installer_has_no_photo_while_headshot_is_null(self):
        block = re.search(r'<div class="installer grid">(.*?)\n    </div>\n  </section>', RAW, re.S).group(1)
        self.assertIsNone(EZ["PHOTOS"]["headshot"])
        self.assertNotIn("<img", block)
        t = to_text(block)
        self.assertIn("Elab", t)
        # the owner's own Thumbtack Training and Process text
        self.assertIn("I have over 5 years of hands-on experience in furniture assembly and cabinet installation, working with a wide range of brands and designs.", t)
        self.assertIn("I arrive on time with the necessary tools, complete the work efficiently, and make sure everything is clean and properly installed before leaving.", t)

    def test_lockbox_stays_out(self):
        self.assertNotIn("lockbox", LOWER)

    def test_every_review_has_a_job_detail(self):
        figs = re.findall(r'<figure class="review">.*?</figure>', RAW, re.S)
        self.assertEqual(len(figs), 7)
        for f in figs:
            self.assertRegex(f, r'<p class="review__job">Job: [^<]+</p>')


class RemovedClaims(unittest.TestCase):
    def test_removed_claims(self):
        for s in ("minutes before the owners", "Always on the truck", "usually reply the same day",
                  "back to you the same day", "crew of three based", 'fig__meta">Columbus, OH<',
                  'fig__meta">Reynoldsburg, OH<', "Pickerington", "Pataskala", "Blacklick", "greater Columbus",
                  "We make it look", "What we build", "What we put together"):
            self.assertFalse(s.lower() in LOWER, s)
        for s in ('aria-label="We make', 'aria-label="What we put', "What we <br>"):
            self.assertFalse(s in RAW, s)
        self.assertFalse("Start a project<svg" in RAW)
        self.assertTrue("(08) \u2014 Start a project" in RAW)


class NewCopy(unittest.TestCase):
    def test_new_copy(self):
        for s in (
            "Every photo here is a real EZ job, the same ones on my Thumbtack profile.",
            "Real EZ job",
            "I'm Elab.",
            "Bigger jobs, I bring my crew of three.",
            "Every day, 8 am–10 pm",
            "Cash · Card · Check · PayPal · Venmo · Zelle",
            "Top Pro on Thumbtack, as of December 2026",
            "Price my job",
            "Reynoldsburg, Ohio & all of Franklin County",
            "Tap a service, send a couple of photos, and I'll text back a straight price.",
            "Tell me what you've got: boxes, blueprints, or a drawer that won't close. Send 2–3 photos and your ZIP for a free estimate.",
            "Franklin County, Ohio",
            "Serving all of Franklin County",
            "Text it to (707) 849-7077",
            "I make it look EZ.",
            "What I build",
        ):
            self.assertTrue(s in TEXT, s)

    def test_first_person_labels(self):
        self.assertTrue('id="hero-title" aria-label="I make it look EZ."' in RAW)
        self.assertTrue('aria-label="What I put together"' in RAW)

    def test_faq_aside_links(self):
        m = re.search(r'<div class="faq__aside">(.*?)</div>', RAW, re.S)
        aside = m.group(1)
        self.assertRegex(aside, r'<a[^>]*href="sms:\+17078497077"[^>]*>Text it to \(707\) 849-7077</a>')
        self.assertIn("thumbtack.com", aside)

    def test_no_email_anywhere(self):
        self.assertFalse("mailto:" in RAW)


class QuoteEntryPoints(unittest.TestCase):
    """V24, V26, C4: every quote button reads "Price my job" and goes to #boxcount; #contact's links come from the config."""

    def test_quote_buttons_read_price_my_job(self):
        for sel in ('class="header__cta btn btn--line magnetic"', 'class="btn btn--brass magnetic"', 'class="btn btn--ink btn--xl magnetic"'):
            for m in re.finditer(r'<a ' + re.escape(sel) + r'([^>]*)>(.*?)</a>', RAW, re.S):
                self.assertIn('href="#boxcount"', m.group(1), sel)
                self.assertTrue(to_text(m.group(2)).startswith("Price my job"), sel)
        menu = re.search(r'<div class="menu__foot">\s*<a ([^>]*)>(.*?)</a>', RAW, re.S)
        self.assertIn('href="#boxcount"', menu.group(1))
        self.assertEqual(to_text(menu.group(2)), "Price my job")
        for old in ("Get a quote", "Get a free quote", "Message on Thumbtack"):
            self.assertNotIn(old, TEXT)

    def test_service_rows_carry_their_chip(self):
        rows = re.findall(r'<a class="service__link" href="#boxcount" data-service="(\w+)">', RAW)
        self.assertEqual(rows, ["cabinets", "rta", "furniture", "repair", "custom", "outdoor"])

    def test_contact_block_is_tied_to_the_config(self):
        c, tt = EZ["CONTACT"], EZ["THUMBTACK"]["cabinets"]
        contact = re.search(r'<section class="cta" id="contact".*?</section>', RAW, re.S).group(0)
        actions = re.search(r'<div class="cta__actions">(.*?)\n        </div>', contact, re.S).group(1)
        self.assertEqual(len(re.findall(r'class="btn ', actions)), 1)
        self.assertRegex(actions, r'<a class="btn btn--ink btn--xl magnetic" href="#boxcount" data-box>Price my job')
        self.assertIn('href="sms:%s"' % c["sms"], actions)
        self.assertIn("or text " + c["display"], to_text(actions))
        self.assertIn('href="%s"' % tt, actions)
        self.assertIn("Request on Thumbtack \u2197", to_text(actions))

    def test_sheet_is_a_labelled_dialog_with_a_close_button(self):
        d = re.search(r'<dialog class="sheet" id="boxsheet".*?</dialog>', RAW, re.S).group(0)
        self.assertIn('aria-labelledby="boxsheet-title"', d)
        self.assertIn('data-sheet-close', d)
        self.assertTrue(RAW.index("<dialog") > RAW.index("</main>"), "the dialog sits outside main, so the page behind can go inert")


class FaqEntries(unittest.TestCase):
    QUESTIONS = (
        "How do you price a job?", "How does it work?", "Is there a guarantee?", "What are your hours?",
        "Where do you work?", "How can I pay?", "Do you assemble flat-pack cabinets?",
        "What if a part arrived damaged?", "Are you insured? Can you handle plumbing or electrical disconnects?",
    )

    def test_questions_present(self):
        qs = [to_text(q) for q in re.findall(r'<span class="faq__q">(.*?)</span>', RAW)]
        for q in self.QUESTIONS:
            self.assertIn(q, qs)

    def answer(self, q):
        m = re.search(re.escape(q) + r'</span>.*?<div class="faq__a">(.*?)</div>', RAW, re.S)
        return to_text(m.group(1))

    def test_answers(self):
        p = EZ["PRICES"]
        a = self.answer("How do you price a job?")
        self.assertIn("Additional charges may apply for complex installations, same-day service, or long-distance travel.", a)
        for k in ("piece", "wardrobe", "cabinet", "rta"):
            self.assertIn(money(p[k]), a)
        self.assertIn(p["label"], a)
        self.assertIn("First, I discuss the project details", self.answer("How does it work?"))
        self.assertEqual(self.answer("Is there a guarantee?"), EZ["GUARANTEE"])
        self.assertEqual(self.answer("What are your hours?"), "Every day, 8 am to 10 pm.")
        w = self.answer("Where do you work?")
        self.assertIn("Franklin County", w)
        self.assertIn("Outside Franklin County? Text me; a travel charge may apply.", w)
        self.assertEqual(
            self.answer("How can I pay?"),
            "Cash, card, check, PayPal, Venmo or Zelle. Landlords and property managers can get an invoice.")
        self.assertTrue(self.answer("Do you assemble flat-pack cabinets?").startswith("Yes"))
        self.assertIn("I check parts as I go and tell you if anything arrived damaged, before it goes in.",
                      self.answer("What if a part arrived damaged?"))

    def test_unsourced_questions_are_left_out(self):
        qs = " ".join(to_text(q) for q in re.findall(r'<span class="faq__q">(.*?)</span>', RAW)).lower()
        for w in ("cancel", "be home", "lead time", "haul", "lockbox"):
            self.assertNotIn(w, qs)


class SitePlanTests(unittest.TestCase):
    """D5: the Franklin County plan is a hand-drawn SVG of 6 KB or less."""

    def plan(self):
        m = re.search(r'<svg\b[^>]*\bclass="siteplan".*?</svg>', RAW, re.S)
        self.assertTrue(m, "no inline <svg class=\"siteplan\"> in src/index.html")
        return m.group(0)

    def test_site_plan_size(self):
        self.assertLessEqual(len(self.plan().encode("utf-8")), 6144)

    def test_site_plan_has_no_counts(self):
        text = to_text(self.plan())
        self.assertNotRegex(text, r"\b(projects?|jobs?)\b")


if __name__ == "__main__":
    unittest.main()
