"""小型文本分类器：只供主题判断与错例分析。"""

from __future__ import annotations

import json
from pathlib import Path

from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.naive_bayes import MultinomialNB
from sklearn.pipeline import Pipeline

from engine import normalize


def train_model(path: str | Path) -> Pipeline:
    rows = json.loads(Path(path).read_text(encoding="utf-8"))
    if not isinstance(rows, list) or len(rows) < 6:
        raise ValueError("训练集过小或格式错误")
    if any(not isinstance(row, dict) or not row.get("question") or not row.get("topic") for row in rows):
        raise ValueError("训练样本缺少问题或标签")
    topics = {row["topic"] for row in rows}
    if len(topics) < 2:
        raise ValueError("至少需要两个主题")
    model = Pipeline([
        ("features", TfidfVectorizer(analyzer="char", ngram_range=(2, 3))),
        ("classifier", MultinomialNB()),
    ])
    model.fit([normalize(row["question"]) for row in rows], [row["topic"] for row in rows])
    return model


def predict_one(model: Pipeline, question: str) -> str:
    return str(model.predict([normalize(question)])[0])
