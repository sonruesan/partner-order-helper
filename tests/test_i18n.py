"""Every language file has every English key, and every {placeholder} survives translation."""
import json, re, unittest
from pathlib import Path

I18N = Path(__file__).resolve().parent.parent / "site" / "i18n"
PH = re.compile(r"\{\w+\}")


def load(lang):
    return json.loads((I18N / f"{lang}.json").read_text(encoding="utf-8"))


class TestI18n(unittest.TestCase):
    def test_all_keys_and_placeholders(self):
        en = load("en")
        for lang in ("es", "vi"):
            other = load(lang)
            missing = [k for k in en if k not in other]
            self.assertEqual(missing, [], f"{lang} missing keys")
            for k, v in en.items():
                self.assertEqual(set(PH.findall(v)), set(PH.findall(other[k])),
                                 f"{lang}:{k} placeholder mismatch: {other[k]!r}")
                self.assertTrue(other[k].strip(), f"{lang}:{k} empty")


if __name__ == "__main__":
    unittest.main()
