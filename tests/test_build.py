import csv
import json
import os
import shutil
import sys
import tempfile
import unittest
from unittest import mock

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
sys.path.insert(0, ROOT)

import build  # noqa: E402

LINE_HEADER = ["order_no", "item_code", "description", "storage", "cases_ordered",
               "cases_released", "cases_picked", "line_result", "removal_reason",
               "partner_told_before_truck"]


def line(**kw):
    row = {k: "" for k in LINE_HEADER}
    row.update(kw)
    return row


class MappingTests(unittest.TestCase):
    def test_status_keys(self):
        self.assertEqual(build.status_key("Entered"), "received")
        self.assertEqual(build.status_key("Reviewed"), "reviewed")
        self.assertEqual(build.status_key("Released"), "released")
        self.assertEqual(build.status_key("Picked"), "packed")
        self.assertEqual(build.status_key("Confirmed"), "delivered")

    def test_result_keys(self):
        self.assertEqual(build.result_key("ok"), "ok")
        self.assertEqual(build.result_key("reduced"), "reduced")
        self.assertEqual(build.result_key("removed"), "removed")
        self.assertEqual(build.result_key("short at pick"), "short")
        self.assertEqual(build.result_key("added by warehouse from comment"), "added")
        self.assertEqual(build.result_key("placeholder: qty 1, 1 lb (real count in the comment)"),
                         "placeholder")
        self.assertEqual(build.result_key(""), "pending")
        self.assertEqual(build.result_key(None), "pending")

    def test_reason_keys(self):
        self.assertEqual(build.reason_key("Not enough on hand at processing"), "not_enough")
        self.assertEqual(build.reason_key("Not available at processing"), "not_available")
        self.assertEqual(build.reason_key("Pick came up short"), "pick_short")
        self.assertIsNone(build.reason_key(""))


class ChangesTests(unittest.TestCase):
    def test_reduced_and_removed(self):
        lines = [build.build_line(r) for r in [
            line(order_no="X", item_code="A1", description="A", cases_ordered="1",
                 cases_released="1", cases_picked="1", line_result="ok"),
            line(order_no="X", item_code="G7020", description="PB", cases_ordered="6",
                 cases_released="3", cases_picked="3", line_result="reduced",
                 removal_reason="Not enough on hand at processing"),
            line(order_no="X", item_code="G7035", description="OATS", cases_ordered="4",
                 cases_released="0", cases_picked="", line_result="removed",
                 removal_reason="Not available at processing"),
            line(order_no="X", item_code="D2001", description="MILK", cases_ordered="",
                 cases_released="2", cases_picked="", line_result="added by warehouse from comment"),
            line(order_no="X", item_code="Z", description="Z", cases_ordered="2"),
        ]]
        self.assertEqual(lines[4]["result_key"], "pending")
        self.assertIsNone(lines[3]["cases_ordered"])
        ch = build.compute_changes(lines)
        self.assertEqual([c["code"] for c in ch], ["G7020", "G7035", "D2001"])
        self.assertEqual(ch[0], {"code": "G7020", "desc_raw": "PB", "result_key": "reduced",
                                 "from": 6, "to": 3, "reason_key": "not_enough"})
        self.assertEqual(ch[1], {"code": "G7035", "desc_raw": "OATS", "result_key": "removed",
                                 "from": 4, "to": 0, "reason_key": "not_available"})
        self.assertIsNone(ch[2]["from"])
        self.assertEqual(ch[2]["to"], 2)


class HardeningTests(unittest.TestCase):
    """Regression tests for QA findings (MISTAKES.md)."""

    def test_odd_numbers_do_not_crash(self):
        self.assertIsNone(build.to_int("N/A"))
        self.assertEqual(build.to_int("1,200"), 1200)
        self.assertIsNone(build.to_int(None))
        self.assertEqual(build.to_float("$7.25"), 7.25)

    def test_reduced_without_drop_is_unknown(self):
        line = {"code": "G7080", "desc_raw": "FLOUR AP 5#", "cases_ordered": 1, "cases_released": 1,
                "cases_picked": 1, "result_key": "reduced", "reason_key": "not_enough"}
        ch = build.compute_changes([line])
        self.assertEqual(len(ch), 1)
        self.assertIsNone(ch[0]["to"])  # pages say "number of cases changed - ask us", never "1 -> 1"

    def test_call_stats(self):
        rows = ([{"reason": "Where is the truck?"}] * 3 + [{"reason": "Item I ordered disappeared from my order"}] * 2
                + [{"reason": "Want to change an order already sent"}] * 4 + [{"reason": "Portal timed out / lost my cart"}]
                + [{"reason": ""}])
        cs = build.build_call_stats(rows)
        self.assertEqual(cs["total"], 10)  # blank reason not counted
        self.assertEqual(cs["answerable_by_page"], 5)
        self.assertEqual(cs["change_requests"], 4)
        self.assertEqual(cs["other"], 1)
        self.assertEqual(cs["by_reason"][0], ["Want to change an order already sent", 4, "change_request"])
        self.assertEqual(build.build_call_stats([])["total"], 0)

    def test_join_url_single_slash(self):
        self.assertEqual(build.join_url("https://x.github.io/repo/site", "order.html?k=a"),
                         "https://x.github.io/repo/site/order.html?k=a")
        self.assertEqual(build.join_url("https://x.io/", "/order.html?k=a"), "https://x.io/order.html?k=a")
        self.assertEqual(build.join_url("", "order.html?k=a"), "order.html?k=a")

    def test_window_not_shown_to_wrong_partner(self):
        orders = [{"order_no": "SO1", "partner_id": "P-001", "requested_date": "2026-12-10",
                   "delivery_or_pickup": "Delivery", "time_partner_chose": "08:30", "status": "Confirmed",
                   "comment_box": ""}]
        sheets = [{"date": "2026-12-10", "stop_type": "Delivery", "order_no": "SO1", "who": "P-002",
                   "window_given": "07:00-09:00", "handwritten_note": "Agency not ready"}]
        out = build.build_orders(orders, [], sheets, as_of="2026-12-11")
        self.assertIsNone(out["P-001"][0]["window"])
        sheets[0]["who"] = "P-001"
        out = build.build_orders(orders, [], sheets, as_of="2026-12-11")
        self.assertEqual(out["P-001"][0]["window"],
                         {"date": "2026-12-10", "window": "07:00-09:00", "note": "Agency not ready"})


class WindowTests(unittest.TestCase):
    def test_window_lookup_delivery_only(self):
        sheets = [
            {"date": "2026-12-07", "stop_type": "Delivery", "order_no": "SO1",
             "window_given": "07:00-09:00", "handwritten_note": "Agency not ready, came back"},
            {"date": "2026-12-08", "stop_type": "Store pickup", "order_no": "SO2",
             "window_given": "09:00-11:00", "handwritten_note": ""},
            {"date": "2026-12-09", "stop_type": "Delivery", "order_no": "SO3",
             "window_given": "09:00-11:00", "handwritten_note": ""},
        ]
        w = build.index_windows(sheets)
        self.assertEqual({k: w["SO1"][k] for k in ("date", "window", "note")},
                         {"date": "2026-12-07", "window": "07:00-09:00",
                          "note": "Agency not ready, came back"})
        self.assertNotIn("SO2", w)
        self.assertIsNone(w["SO3"]["note"])

    def test_order_window_and_date_filter(self):
        orders = [
            {"order_no": "SO1", "partner_id": "P-1", "requested_date": "2026-12-07",
             "delivery_or_pickup": "Delivery", "time_partner_chose": "08:30",
             "status": "Confirmed", "comment_box": ""},
            {"order_no": "SO2", "partner_id": "P-1", "requested_date": "2026-12-03",
             "delivery_or_pickup": "Pickup", "time_partner_chose": "", "status": "Confirmed",
             "comment_box": ""},
            {"order_no": "SO3", "partner_id": "P-1", "requested_date": "2026-12-14",
             "delivery_or_pickup": "Pickup", "time_partner_chose": "", "status": "Entered",
             "comment_box": "hi"},
        ]
        sheets = [{"date": "2026-12-07", "stop_type": "Delivery", "order_no": "SO1",
                   "window_given": "07:00-09:00", "handwritten_note": ""}]
        by = build.build_orders(orders, [], sheets)
        nos = [o["order_no"] for o in by["P-1"]]
        self.assertEqual(nos, ["SO3", "SO1"])  # newest first, SO2 too old
        self.assertEqual(by["P-1"][1]["window"]["window"], "07:00-09:00")
        self.assertIsNone(by["P-1"][0]["window"])
        self.assertIsNone(by["P-1"][1]["comment"])
        self.assertEqual(by["P-1"][0]["status_key"], "received")


class TokenTests(unittest.TestCase):
    def test_deterministic_and_secret_dependent(self):
        with mock.patch.dict(os.environ, {}, clear=False):
            os.environ.pop("PARTNER_LINK_SECRET", None)
            a = build.make_token("P-035")
            b = build.make_token("P-035")
            self.assertEqual(a, b)
            self.assertEqual(len(a), 16)
            int(a, 16)
            self.assertEqual(a, build.make_token("P-035", "demo-secret-change-me"))
            self.assertNotEqual(a, build.make_token("P-036"))
        with mock.patch.dict(os.environ, {"PARTNER_LINK_SECRET": "other"}):
            c = build.make_token("P-035")
        self.assertNotEqual(a, c)
        self.assertEqual(c, build.make_token("P-035", "other"))


class FoodTests(unittest.TestCase):
    def row(self, **kw):
        r = {"item_code": "X1", "description": "THING", "category": "Dairy",
             "storage": "Refrigerated", "packing": "4/1 GAL", "unit": "CS",
             "weight_per_case_lb": "36", "cases_available": "204", "price_per_case": "0.00",
             "no_cost_to_partner": "yes", "limit_per_agency_cases": ""}
        r.update(kw)
        return r

    def test_food_mapping(self):
        f = build.build_food([
            self.row(),
            self.row(item_code="X2", category="Deli / prepared", storage="Frozen",
                     cases_available="10", limit_per_agency_cases="4",
                     no_cost_to_partner="no", price_per_case="6.00"),
            self.row(item_code="X3", category="Non-food / mixed goods", storage="Dry",
                     cases_available="11"),
        ])
        a, b, c = f["items"]
        self.assertEqual(f["as_of"], "2026-12-11")
        self.assertEqual((a["cat_key"], a["storage_key"], a["low_stock"], a["limit"]),
                         ("dairy", "cold", False, None))
        self.assertIs(a["no_cost"], True)
        self.assertIsInstance(a["cases_available"], int)
        self.assertEqual(a["weight_per_case_lb"], 36.0)
        self.assertEqual((b["cat_key"], b["storage_key"], b["low_stock"], b["limit"]),
                         ("deli", "frozen", True, 4))
        self.assertIs(b["no_cost"], False)
        self.assertEqual((c["cat_key"], c["storage_key"], c["low_stock"]),
                         ("nonfood", "dry", False))

    def test_all_categories_mapped(self):
        self.assertEqual(sorted(build.CAT_KEYS.values()),
                         sorted(["produce", "dairy", "bakery", "deli", "protein", "frozen",
                                 "dry", "drinks", "nonfood", "unsorted"]))


class EndToEndTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp()
        self.site = os.path.join(self.tmp, "site")
        self.staff = os.path.join(self.tmp, "staff")
        self._env = mock.patch.dict(os.environ, {"PARTNER_LINK_SECRET": "test-secret"})
        self._env.start()

    def tearDown(self):
        self._env.stop()
        shutil.rmtree(self.tmp, ignore_errors=True)

    def test_every_partner_gets_file_and_stale_removed(self):
        data = os.path.join(ROOT, "data")
        stale = os.path.join(self.site, "data", "p", "deadbeefdeadbeef.json")
        os.makedirs(os.path.dirname(stale))
        open(stale, "w").close()
        build.run(data, self.site, self.staff, quiet=True)
        self.assertFalse(os.path.exists(stale))

        with open(os.path.join(data, "shared_partners.csv"), encoding="utf-8-sig") as f:
            pids = {r["partner_id"] for r in csv.DictReader(f)}
        with open(os.path.join(data, "p3_orders.csv"), encoding="utf-8-sig") as f:
            pids |= {r["partner_id"] for r in csv.DictReader(f)
                     if r["requested_date"] >= build.window_start()}
        files = os.listdir(os.path.join(self.site, "data", "p"))
        self.assertEqual(len(files), len(pids))
        for pid in pids:
            self.assertIn(build.make_token(pid) + ".json", files)

        # SO900143 belongs to P-035, with the delivery window
        with open(os.path.join(self.site, "data", "p", build.make_token("P-035") + ".json"),
                  encoding="utf-8") as f:
            page = json.load(f)
        self.assertEqual(page["partner_id"], "P-035")
        o = [o for o in page["orders"] if o["order_no"] == "SO900143"][0]
        self.assertEqual(o["status_key"], "delivered")
        self.assertEqual(o["window"]["window"], "07:00-09:00")
        dates = [x["requested_date"] for x in page["orders"]]
        self.assertEqual(dates, sorted(dates, reverse=True))

        # staff outputs
        with open(os.path.join(self.staff, "data.js"), encoding="utf-8") as f:
            js = f.read()
        body = js[js.index("window.STAFF_DATA = ") + len("window.STAFF_DATA = "):].rstrip().rstrip(";")
        sd = json.loads(body)
        self.assertEqual(sd["as_of"], "2026-12-11")
        self.assertEqual(sd["comment_suggestions"], [])
        self.assertEqual(len(sd["partners"]), len(pids))
        self.assertTrue(all(p["link"].startswith("order.html?k=") for p in sd["partners"]))
        self.assertIn("D2001", sd["food"])
        self.assertEqual(sd["call_reasons"][0], ["Want to change an order already sent", 29])
        with open(os.path.join(self.staff, "partner_links.csv"), encoding="utf-8") as f:
            rows = list(csv.DictReader(f))
        self.assertEqual(len(rows), len(pids))

    def test_reads_comment_suggestions(self):
        os.makedirs(self.staff)
        with open(os.path.join(self.staff, "comment_suggestions.json"), "w") as f:
            json.dump([{"order_no": "SO900143", "kind": "add"}], f)
        s = build.run(os.path.join(ROOT, "data"), self.site, self.staff, quiet=True)
        self.assertEqual(s["comment_suggestions"], 1)


if __name__ == "__main__":
    unittest.main()
