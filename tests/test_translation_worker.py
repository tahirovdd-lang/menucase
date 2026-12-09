import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "translation"))
from worker import Translator

class SentenceTranslationTests(unittest.TestCase):
    def test_each_sentence_is_translated(self):
        translator = object.__new__(Translator)
        seen = []
        def translate_part(sentence, target):
            seen.append((sentence, target))
            return {"Свежий сок.": "Fresh juice.", "Без сахара.": "No sugar."}[sentence]
        translator.translate_part = translate_part
        self.assertEqual(translator.translate("Свежий сок. Без сахара.", "en"), "Fresh juice. No sugar.")
        self.assertEqual(len(seen), 2)

    def test_failed_sentence_does_not_hide_part_of_description(self):
        translator = object.__new__(Translator)
        translator.translate_part = lambda sentence, target: "Fresh juice." if sentence == "Свежий сок." else ""
        self.assertEqual(translator.translate("Свежий сок. Без сахара.", "en"), "")

    def test_explicit_ingredient_list_preserves_each_entry_and_decimal_quantity(self):
        translator = object.__new__(Translator)
        terms = {"сыр": "cheese", "молоко 0,5 л": "milk 0.5 l", "орехи": "nuts"}
        translator.translate_part = lambda text, target: terms.get(text, "")
        self.assertEqual(translator.translate("Состав: сыр, молоко 0,5 л, орехи", "en"),
                         "Ingredients: cheese, milk 0.5 l, nuts")
        del terms["орехи"]
        self.assertEqual(translator.translate("Состав: сыр, молоко 0,5 л, орехи", "en"), "")

if __name__ == "__main__":
    unittest.main()
