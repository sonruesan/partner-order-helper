"""Tests for comments.py (rules + Claude validator). No network: the Claude
HTTP call is replaced with a fake."""
import json
import os
import sys
import unittest
from unittest import mock

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import comments  # noqa: E402

FOOD = comments.load_food()


def line(code, cases, desc="X", storage="Dry"):
    return {"item_code": code, "description": desc, "storage": storage,
            "cases_ordered": str(cases), "cases_released": str(cases)}


def run(text, order_lines=None):
    order = {"order_no": "SO1", "partner_id": "P-001", "comment_box": text}
    return comments.classify(order, FOOD, {"SO1": order_lines or []})


def codes(s):
    return {l["item_code"]: l["cases"] for l in s["lines"]}


class TestAdds(unittest.TestCase):
    def test_milk_and_produce(self):
        s = run("Need 8 gallons of milk, 10 boxes produce")
        self.assertEqual(s["kind"], "add")
        self.assertEqual(codes(s), {"D2001": 2, "M3000": 10})
        self.assertEqual(s["confidence"], "high")
        self.assertEqual(s["source"], "rules")

    def test_shorthand_x(self):
        self.assertEqual(codes(run("milk x6 gal + produce x4 boxes")), {"D2001": 2, "M3000": 4})

    def test_all_caps_slash(self):
        self.assertEqual(codes(run("MILK 8 GAL / PRODUCE 10 BOXES")), {"D2001": 2, "M3000": 10})

    def test_spanish_leche(self):
        s = run("Leche 6 galones, gracias")
        self.assertEqual(codes(s), {"D2001": 2})  # 6/4 rounded up
        self.assertIn("rounded up", s["lines"][0]["why"])

    def test_spanish_word_order_and_number_word(self):
        self.assertEqual(codes(run("6 galones de leche por favor")), {"D2001": 2})
        self.assertEqual(codes(run("Seis galones de leche. Gracias")), {"D2001": 2})

    def test_unknown_quantity_bread(self):
        for text in ("Please add bread if you have it", "bread!! any kind"):
            s = run(text)
            self.assertEqual(s["kind"], "add", text)
            self.assertEqual(codes(s), {"B3001": 1})
            self.assertEqual(s["confidence"], "low")
            self.assertEqual(s["lines"][0]["why"], "quantity not given")

    def test_need_eggs(self):
        s = run("Need eggs")
        self.assertEqual((s["kind"], codes(s), s["confidence"]), ("add", {"D2020": 1}, "low"))

    def test_families_is_not_a_quantity(self):
        s = run("produce for 120 fam. whatever you have")
        self.assertEqual(codes(s), {"M3000": 1})
        self.assertEqual(s["confidence"], "low")
        self.assertIn("120 families", s["lines"][0]["why"])

    def test_typo(self):
        self.assertEqual(codes(run("need diapres")), {"N9005": 1})


class TestSwapRemove(unittest.TestCase):
    def test_swap_uses_order_rice_line(self):
        s = run("Can we swap the rice for pasta?", [line("G7002", 3, "TEFAP RICE 2#")])
        self.assertEqual(s["kind"], "swap")
        self.assertEqual(codes(s), {"G7002": -3, "G7011": 3})

    def test_swap_no_rice_line(self):
        s = run("pls swap rice for pasta - we still have rice from last time")
        self.assertEqual(s["kind"], "swap")
        self.assertEqual(s["confidence"], "low")
        self.assertTrue(s["warnings"])

    def test_remove_oats(self):
        for text in ("Cancel the oats line please", "take the oats off pls"):
            s = run(text, [line("G7035", 2, "OATS QUICK 42 OZ")])
            self.assertEqual(s["kind"], "remove", text)
            self.assertEqual(codes(s), {"G7035": -2})

    def test_limit_warning_on_swap(self):
        s = run("swap rice for pasta", [line("G7001", 10, "RICE LONG GRAIN 2#")])
        self.assertIn("over agency limit 6", s["warnings"])


class TestOtherKinds(unittest.TestCase):
    def test_turkey_question(self):
        s = run("Any turkeys left for holiday distribution?")
        self.assertEqual(s["kind"], "question")
        self.assertEqual(s["lines"][0]["item_code"], "F5020")
        self.assertEqual(s["lines"][0]["cases"], 0)
        self.assertIn("122 cases of 4 EA", s["lines"][0]["why"])

    def test_mixed_goods_question(self):
        for text in ("How big is the MIXED GOODS pallet?",
                     "What size is the MIXED GOODS pallet? Our door is narrow"):
            s = run(text)
            self.assertEqual(s["kind"], "question")
            self.assertEqual(s["lines"][0]["item_code"], "N9001")
            self.assertIn("PALLET", s["lines"][0]["why"])

    def test_diapers_question(self):
        self.assertEqual(run("Do you have any diapers?")["kind"], "question")
        self.assertEqual(run("eggs???")["kind"], "question")

    def test_delivery_note(self):
        s = run("Volunteers leave at noon, please come before 11")
        self.assertEqual((s["kind"], s["lines"]), ("delivery_note", []))

    def test_freezer_note_flags_frozen_lines(self):
        s = run("no freezer space this wk", [line("Z6005", 2, "FRZ VEG", "Frozen")])
        self.assertEqual(s["kind"], "delivery_note")
        self.assertIn("Z6005", s["warnings"][0])

    def test_repeat_and_call(self):
        self.assertEqual(run("same order as last wk")["kind"], "repeat_order")
        self.assertEqual(run("call me first please")["kind"], "call_back")


class TestWarnings(unittest.TestCase):
    def test_limit_and_stock(self):
        self.assertEqual(comments.stock_warnings("G7011", 7, FOOD), ["over agency limit 6"])
        self.assertIn("only 2 cases available", comments.stock_warnings("N9001", 3, FOOD))
        self.assertEqual(comments.stock_warnings("M3000", 10, FOOD), [])


class TestBuild(unittest.TestCase):
    def test_skips_empty_and_schema(self):
        orders = [{"order_no": "A", "partner_id": "P-1", "comment_box": ""},
                  {"order_no": "B", "partner_id": "P-2", "comment_box": "Need eggs"}]
        out = comments.build_suggestions(orders, FOOD, {})
        self.assertEqual(len(out), 1)
        self.assertEqual(set(out[0]), {"order_no", "partner_id", "comment", "kind", "lines",
                                       "warnings", "confidence", "source", "reply_key"})


class TestClaude(unittest.TestCase):
    def _sugg(self):
        orders = [{"order_no": "SO9", "partner_id": "P-099", "comment_box": "zzz qqq"},
                  {"order_no": "SO8", "partner_id": "P-098", "comment_box": "Need eggs"}]
        s = comments.build_suggestions(orders, FOOD, {})
        self.assertEqual(s[0]["kind"], "unknown")
        return s

    def test_validator_drops_bad_codes(self):
        kind, lines, warns, conf = comments.validate_claude_item(
            {"kind": "add", "confidence": "medium", "lines": [
                {"item_code": "D2020", "cases": 2, "why": "x"},
                {"item_code": "FAKE1", "cases": 1, "why": "y"},
                {"item_code": "B3001", "cases": "lots", "why": "z"}]}, FOOD)
        self.assertEqual(kind, "add")
        self.assertEqual([l["item_code"] for l in lines], ["D2020"])
        self.assertTrue(any("FAKE1" in w for w in warns))
        self.assertEqual(len(warns), 2)

    def test_apply_claude_only_unknown_and_no_ids(self):
        sent = {}

        def fake_call(system, user):
            sent["user"] = user
            return 'Sure: [{"i": 0, "kind": "add", "confidence": "low", "lines": [' \
                   '{"item_code": "N9005", "cases": 1, "why": "quantity not given"},' \
                   '{"item_code": "ZZ999", "cases": 1, "why": "bad"}]}]'

        s = comments.apply_claude(self._sugg(), FOOD, call=fake_call)
        self.assertNotIn("SO9", sent["user"])
        self.assertNotIn("P-099", sent["user"])
        self.assertNotIn("Need eggs", sent["user"])  # rules handled it, not sent
        self.assertIn("zzz qqq", sent["user"])
        self.assertEqual(s[0]["source"], "claude")
        self.assertEqual(codes(s[0]), {"N9005": 1})
        self.assertTrue(any("ZZ999" in w for w in s[0]["warnings"]))
        self.assertEqual(s[1]["source"], "rules")

    def test_http_call_mocked(self):
        reply = {"stop_reason": "end_turn",
                 "content": [{"type": "text", "text": '[{"i":0,"kind":"call_back","lines":[]}]'}]}

        class Resp:
            def __enter__(self):
                return self

            def __exit__(self, *a):
                return False

            def read(self):
                return json.dumps(reply).encode()

        with mock.patch.dict(os.environ, {"ANTHROPIC_API_KEY": "test-not-a-key"}), \
                mock.patch.dict(sys.modules, {"anthropic": None}), \
                mock.patch("urllib.request.urlopen", return_value=Resp()) as up:
            s = comments.apply_claude(self._sugg(), FOOD)
        req = up.call_args[0][0]
        body = json.loads(req.data)
        self.assertEqual(body["model"], "claude-haiku-5-5")
        self.assertNotIn("P-099", req.data.decode())
        self.assertEqual(s[0]["kind"], "call_back")

    def test_no_key_falls_back(self):
        with mock.patch.dict(os.environ, {}, clear=True), \
                mock.patch.object(comments, "OUT", os.devnull), \
                mock.patch("builtins.print") as pr:
            comments.main(["--claude"])
        self.assertTrue(any("ANTHROPIC_API_KEY" in str(c) for c in pr.call_args_list))


class TestQAFixes(unittest.TestCase):
    """Regression tests for QA findings 4-7 and CSV robustness."""

    # 4. swap direction
    def test_rice_to_pasta_wordings(self):
        rice = [line("G7002", 3, "TEFAP RICE 2#")]
        for text in ("swap the rice for pasta", "pasta instead of rice", "rice for pasta",
                     "cambiar el arroz por pasta", "Swap rice -> pasta",
                     "No rice this time - pasta instead please", "Rice out and pasta in",
                     "pasta not rice please", "Can the rice be swapped for pasta"):
            s = run(text, rice)
            self.assertEqual((s["kind"], codes(s), s["confidence"]),
                             ("swap", {"G7002": -3, "G7011": 3}, "high"), text)

    def test_rice_instead_of_pasta_is_reverse(self):
        s = run("rice instead of pasta", [line("G7011", 4, "PASTA ASST")])
        self.assertEqual(s["kind"], "swap")
        self.assertEqual(codes(s), {"G7011": -4, "G7002": 4})
        self.assertIn(s["confidence"], ("low", "medium"))
        # paid pasta line -> paid rice
        s = run("rice instead of pasta", [line("G7010", 2, "PASTA SPAGHETTI 1#")])
        self.assertEqual(codes(s), {"G7010": -2, "G7001": 2})

    def test_swap_rice_for_beans_never_pasta(self):
        s = run("swap rice for beans", [line("G7002", 2, "TEFAP RICE 2#")])
        self.assertNotIn("G7011", codes(s))
        self.assertNotIn("G7010", codes(s))
        self.assertEqual(s["confidence"], "low")

    def test_ambiguous_direction_not_high(self):
        s = run("swap? rice pasta", [line("G7002", 2)])
        self.assertNotEqual(s["confidence"], "high")

    # 5. bare number, case holds several units
    def test_bare_number_milk_and_turkeys(self):
        s = run("8 milk")
        self.assertEqual((codes(s), s["confidence"]), ({"D2001": 2}, "low"))
        self.assertIn("unit not clear (8 what?)", s["lines"][0]["why"])
        s = run("3 turkeys")
        self.assertEqual((codes(s), s["confidence"]), ({"F5020": 1}, "low"))
        self.assertIn("unit not clear (3 what?)", s["lines"][0]["why"])
        self.assertEqual(run("Need 2 cases of milk")["confidence"], "high")

    def test_claude_confidence_capped_and_takeoff_checked(self):
        kind, lines, warns, conf = comments.validate_claude_item(
            {"kind": "remove", "confidence": "high", "lines": [
                {"item_code": "G7035", "cases": -2, "why": "x"},
                {"item_code": "D2020", "cases": -1, "why": "y"}]},
            FOOD, [line("G7035", 2)])
        self.assertEqual(conf, "medium")
        self.assertEqual([l["item_code"] for l in lines], ["G7035"])
        self.assertTrue(any("D2020" in w for w in warns))
        # apply_claude checks against the right order
        orders = [{"order_no": "SO9", "partner_id": "P-9", "comment_box": "zzz qqq"}]
        sugg = comments.build_suggestions(orders, FOOD, {})
        fake = lambda system, user: ('[{"i":0,"kind":"remove","confidence":"high","lines":'
                                     '[{"item_code":"G7035","cases":-1,"why":"x"}]}]')
        out = comments.apply_claude(sugg, FOOD, call=fake, order_lines={"SO9": []})
        self.assertEqual((out[0]["lines"], out[0]["confidence"]), ([], "medium"))

    # 6. items first, note kinds become warnings
    def test_items_beat_delivery_and_call(self):
        s = run("Need 2 frozen turkeys please")
        self.assertEqual(s["kind"], "add")
        self.assertIn("F5020", codes(s))
        self.assertTrue(any("Transportation" in w for w in s["warnings"]))
        s = run("Milk 8 gallons, call if short")
        self.assertEqual((s["kind"], codes(s)), ("add", {"D2001": 2}))
        self.assertTrue(any("call partner" in w for w in s["warnings"]))
        # notes with no food stay notes
        self.assertEqual(run("freezer is full - nothing frozen please")["kind"], "delivery_note")
        self.assertEqual(run("Call me before delivery")["kind"], "call_back")

    # 7. remove a quantity; fractions/decimals
    def test_remove_quantity(self):
        s = run("take 2 turkeys off", [line("F5020", 5, "TURKEY WHOLE FRZ", "Frozen")])
        self.assertEqual((s["kind"], codes(s), s["confidence"]), ("remove", {"F5020": -2}, "low"))
        s = run("quita 2 cajas de avena", [line("G7035", 4, "OATS QUICK 42 OZ")])
        self.assertEqual((s["kind"], codes(s), s["confidence"]), ("remove", {"G7035": -2}, "high"))
        s = run("cancel the oats", [line("G7035", 4)])
        self.assertEqual(codes(s), {"G7035": -4})

    def test_fractions_and_decimals(self):
        s = run("1/2 gallon milk")
        self.assertEqual((codes(s), s["confidence"]), ({"D2002": 1}, "low"))
        s = run("1.5 gallons milk")
        self.assertEqual((codes(s), s["confidence"]), ({"D2001": 1}, "low"))
        self.assertIn("1.5", s["lines"][0]["why"])

    # CSV robustness
    def test_csv_whitespace_and_blank_cells(self):
        import tempfile
        d = tempfile.mkdtemp()
        def w(name, text):
            with open(os.path.join(d, name), "w", encoding="utf-8", newline="") as f:
                f.write(text)
        w("p3_available_food_list.csv",
          "item_code,description,packing,storage,weight_per_case_lb,cases_available,"
          "limit_per_agency_cases\n D2001 ,MILK 1 GAL ASST,4/1 GAL,Refrigerated,35,204,\n"
          "G7035,OATS,12/42 OZ,Dry,32,,4\n,,,\nG7011,PASTA\n")
        w("p3_order_lines.csv", "order_no,item_code,description,storage,cases_ordered\n"
          "SO1, G7035 ,OATS,Dry,2\nSO1,,,,\nSO1,G7011\n")
        w("p3_orders.csv", "order_no,partner_id,comment_box\nSO1,P-1,cancel the oats\n"
          "SO2,P-2\n,,\n")
        food = comments.load_food(d)
        self.assertIn("D2001", food)
        self.assertEqual(food["G7035"]["cases_available"], 0)
        ol = comments.load_order_lines(d)
        out = comments.build_suggestions(comments.load_orders(d), food, ol)
        self.assertEqual(len(out), 1)
        self.assertEqual(codes(out[0]), {"G7035": -2})


if __name__ == "__main__":
    unittest.main()
