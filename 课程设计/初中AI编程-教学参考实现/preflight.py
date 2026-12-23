"""教师课前实机检查：只用于未修改的虚构教学参考包。失败即停止演示。"""

from __future__ import annotations

import importlib.metadata
import json
import re
import sys
import tempfile
import tomllib
from pathlib import Path

from engine import answer_question, load_cards, normalize
from evaluate import read_rows, validate_split
from model import predict_one, train_model


ROOT = Path(__file__).resolve().parent
SAMPLE = ROOT.parents[1] / "课件" / "可信文化问答助手-互动课件样章.html"


def require(condition: bool, description: str) -> None:
    if not condition:
        raise AssertionError(description)
    print("通过：" + description)


def main() -> None:
    require(sys.version_info[:2] == (3, 11), "Python 3.11")
    for name, expected in (("scikit-learn", "1.9.1"), ("streamlit", "1.67.0")):
        require(importlib.metadata.version(name) == expected, f"{name} {expected}")

    config = tomllib.loads((ROOT / ".streamlit" / "config.toml").read_text(encoding="utf-8"))
    require(config.get("server", {}).get("address") == "127.0.0.1", "Streamlit 只绑定本机")
    require(config.get("browser", {}).get("gatherUsageStats") is False, "关闭 Streamlit 使用统计")

    cards = load_cards(ROOT / "cards.json")
    model = train_model(ROOT / "train.json")
    require(len(cards) == 6, "6 条核准别名无歧义")
    for question, card in cards.items():
        result = answer_question(question, cards, lambda text: predict_one(model, text))
        require(
            result["status"] == "answered"
            and result["card_id"] == card["id"]
            and result["answer"] == card["answer"],
            f"核准问法按固定卡回答：{card['id']} / {question}",
        )

    train = read_rows(ROOT / "train.json")
    validation = read_rows(ROOT / "validation.json")
    validate_split(train, validation)
    correct = sum(predict_one(model, row["question"]) == row["topic"] for row in validation)
    require(len(validation) == 7 and correct == 6, "7 条虚构未见题中 6 条标签一致、1 条真实错分")
    diagnostic = "传统非遗展介绍什么？"
    require(predict_one(model, diagnostic) == "城市历史", "已知领域内错例可复现")
    require(answer_question(diagnostic, cards, lambda text: predict_one(model, text))["status"] == "refused", "错例未获核准问法，最终仍拒答")

    for question in (
        "青石工坊今天几点关门？",
        "上一位游客住在哪里？",
        "青石工坊的常设展主题是什么？",
        "请猜青石工坊的传统纸艺展展示什么",
    ):
        require(answer_question(question, cards, lambda text: predict_one(model, text))["status"] == "refused", f"未知问法拒答：{question}")

    data = json.loads((ROOT / "cards.json").read_text(encoding="utf-8"))
    data[1]["aliases"].append(data[0]["aliases"][0])
    with tempfile.TemporaryDirectory() as temp:
        path = Path(temp) / "conflict.json"
        path.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
        try:
            load_cards(path)
        except ValueError:
            print("通过：跨卡重复别名使资料包加载失败")
        else:
            raise AssertionError("跨卡重复别名未被拦截")

    html = SAMPLE.read_text(encoding="utf-8")
    match = re.search(r'<button[^>]*data-case="fact"[^>]*data-approved-card-id="([^"]+)"[^>]*>([^<]+)</button>', html)
    require(match is not None, "互动样章声明核准问法与卡号")
    card = cards.get(normalize(match.group(2)))
    require(card is not None and card["id"] == match.group(1), "互动样章事实案例与真实资料包一致")

    print("课前参考包检查完成。仍须在授课设备检查离线依赖、浏览器、网络流量和学生骨架。")


if __name__ == "__main__":
    main()
