"""课程第 12 次：在验证题上看逐条错例，避免训练和验证混入同一问法族。"""

from __future__ import annotations

import json
from pathlib import Path

from engine import normalize
from model import predict_one, train_model


ROOT = Path(__file__).resolve().parent


def read_rows(path: Path) -> list[dict]:
    rows = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(rows, list) or not rows:
        raise ValueError("问题集为空或格式错误")
    if any(
        not isinstance(row, dict)
        or not all(isinstance(row.get(key), str) and row[key] for key in ("question", "topic", "family"))
        for row in rows
    ):
        raise ValueError("问题、主题或问法族缺失")
    return rows


def validate_split(train: list[dict], validation: list[dict]) -> None:
    train_families = {row["family"] for row in train}
    valid_families = {row["family"] for row in validation}
    if train_families & valid_families:
        raise ValueError("训练与验证共享问法族")
    train_text = {normalize(row["question"]) for row in train}
    valid_text = {normalize(row["question"]) for row in validation}
    if train_text & valid_text:
        raise ValueError("训练与验证有相同问题")


def main() -> None:
    train = read_rows(ROOT / "train.json")
    validation = read_rows(ROOT / "validation.json")
    validate_split(train, validation)
    model = train_model(ROOT / "train.json")
    correct = 0
    for row in validation:
        predicted = predict_one(model, row["question"])
        correct += predicted == row["topic"]
        print(f"预期={row['topic']} 预测={predicted} 问题={row['question']}")
    print(f"这 {len(validation)} 条虚构验证题中 {correct}/{len(validation)} 条标签一致；不得推论真实问答可靠性。")
    for unknown in ("青石工坊今天几点关门？", "上一位游客住在哪里？"):
        print(f"范围外问题也会被强制分类：{unknown} → {predict_one(model, unknown)}")


if __name__ == "__main__":
    main()
