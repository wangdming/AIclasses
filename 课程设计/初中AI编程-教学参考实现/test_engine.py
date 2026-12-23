"""边界测试针对错误回答风险，不以训练集成绩代替系统验收。"""

import json
import tempfile
import unittest
from pathlib import Path

from engine import answer_question, load_cards
from evaluate import validate_split


ROOT = Path(__file__).resolve().parent


class EngineSafetyTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.cards = load_cards(ROOT / "cards.json")

    def test_known_alias_needs_matching_topic(self):
        result = answer_question(
            "青石工坊的传统纸艺展展示什么？",
            self.cards,
            lambda _: "非遗",
        )
        self.assertEqual(result["status"], "answered")
        self.assertEqual(result["card_id"], "F01")
        self.assertEqual(result["source_reference"], "本地 cards.json / F01")

    def test_unknown_question_refused_even_when_model_names_known_topic(self):
        result = answer_question(
            "青石工坊今天几点关门？",
            self.cards,
            lambda _: "非遗",
        )
        self.assertEqual(result["status"], "refused")

    def test_model_disagreement_refused(self):
        result = answer_question(
            "青石工坊的传统纸艺展展示什么？",
            self.cards,
            lambda _: "园林",
        )
        self.assertEqual(result["status"], "refused")

    def test_model_failure_refused(self):
        def broken(_):
            raise RuntimeError("模型不可用")
        result = answer_question(
            "青石工坊的传统纸艺展展示什么？", self.cards, broken
        )
        self.assertEqual(result["reason"], "分类模块不可用")

    def test_empty_long_and_private_question_refused(self):
        for question in (" ", "你" * 101, "上一位游客住在哪里？"):
            with self.subTest(question=question[:12]):
                self.assertEqual(
                    answer_question(question, self.cards, lambda _: "非遗")["status"],
                    "refused",
                )

    def test_normalization_is_narrow(self):
        result = answer_question(
            "  青石工坊的传统纸艺展展示什么?  ",
            self.cards,
            lambda _: "非遗",
        )
        self.assertEqual(result["status"], "answered")
        self.assertEqual(
            answer_question(
                "请猜青石工坊的传统纸艺展展示什么", self.cards, lambda _: "非遗"
            )["status"],
            "refused",
        )

    def test_conflicting_alias_rejected_at_load(self):
        data = json.loads((ROOT / "cards.json").read_text(encoding="utf-8"))
        data[1]["aliases"].append(data[0]["aliases"][0])
        with tempfile.TemporaryDirectory() as temp:
            path = Path(temp) / "cards.json"
            path.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
            with self.assertRaises(ValueError):
                load_cards(path)

    def test_unapproved_card_rejected_at_load(self):
        data = json.loads((ROOT / "cards.json").read_text(encoding="utf-8"))
        data[0]["approved"] = False
        with tempfile.TemporaryDirectory() as temp:
            path = Path(temp) / "cards.json"
            path.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
            with self.assertRaises(ValueError):
                load_cards(path)

    def test_unapproved_usage_status_rejected_at_load(self):
        data = json.loads((ROOT / "cards.json").read_text(encoding="utf-8"))
        data[0]["source"]["usage_status"] = "来源不明"
        with tempfile.TemporaryDirectory() as temp:
            path = Path(temp) / "cards.json"
            path.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
            with self.assertRaises(ValueError):
                load_cards(path)

    def test_training_validation_family_overlap_rejected(self):
        train = [{"question": "园林布局", "topic": "园林", "family": "same"}]
        validation = [{"question": "园林怎样布局", "topic": "园林", "family": "same"}]
        with self.assertRaises(ValueError):
            validate_split(train, validation)


if __name__ == "__main__":
    unittest.main()
