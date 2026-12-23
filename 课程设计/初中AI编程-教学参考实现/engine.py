"""教学用闭集问答核心：模型只能缩小可回答范围，不能创作事实。"""

from __future__ import annotations

import json
import re
import unicodedata
from pathlib import Path
from typing import Callable


MAX_QUESTION_CHARS = 100
ALLOWED_USAGE_STATUS = {"仅课堂虚构资料", "已获授权课堂使用"}


def normalize(question: str) -> str:
    """仅统一全半角、空白与句末问号；不做模糊匹配。"""
    text = unicodedata.normalize("NFKC", question).strip().casefold()
    text = re.sub(r"\s+", " ", text)
    return text.rstrip("?？").strip()


def load_cards(path: str | Path) -> dict[str, dict]:
    """课前校验资料包；歧义别名或缺少审核字段使整包加载失败。"""
    cards = json.loads(Path(path).read_text(encoding="utf-8"))
    if not isinstance(cards, list) or not cards:
        raise ValueError("资料卡必须是非空列表")
    index: dict[str, dict] = {}
    ids: set[str] = set()
    for card in cards:
        if not isinstance(card, dict):
            raise ValueError("资料卡格式错误")
        required = ("id", "topic", "answer", "aliases", "source", "approved")
        if any(key not in card for key in required):
            raise ValueError("资料卡缺少必要字段")
        if not isinstance(card["id"], str) or not card["id"].strip():
            raise ValueError("资料卡编号无效")
        if card["id"] in ids:
            raise ValueError("资料卡编号重复")
        ids.add(card["id"])
        if card["approved"] is not True:
            raise ValueError("存在未经教师审核的资料卡")
        if not isinstance(card["topic"], str) or not card["topic"].strip():
            raise ValueError("资料卡主题无效")
        if not isinstance(card["answer"], str) or not card["answer"].strip():
            raise ValueError("资料卡回答无效")
        source = card["source"]
        if not isinstance(source, dict) or any(
            not isinstance(source.get(key), str) or not source[key].strip()
            for key in ("title", "reference", "checked_on", "usage_status")
        ):
            raise ValueError("资料卡来源或使用状态不完整")
        if source["usage_status"] not in ALLOWED_USAGE_STATUS:
            raise ValueError("资料卡使用状态未经允许")
        aliases = card["aliases"]
        if not isinstance(aliases, list) or not aliases or any(
            not isinstance(alias, str) for alias in aliases
        ):
            raise ValueError("资料卡问法无效")
        for alias in aliases:
            key = normalize(alias)
            if not key:
                raise ValueError("资料卡问法为空")
            if key in index and index[key]["id"] != card["id"]:
                raise ValueError("两个资料卡共享同一问法，必须人工消歧")
            index[key] = card
    return index


def answer_question(
    question: str,
    index: dict[str, dict],
    predict_topic: Callable[[str], str],
) -> dict[str, str]:
    """未收录即拒答；模型主题不符也拒答；模型永远不能新增事实。"""
    if not isinstance(question, str) or not question.strip() or len(question) > MAX_QUESTION_CHARS:
        return {"status": "refused", "reason": "输入为空或过长"}
    key = normalize(question)
    card = index.get(key)
    if card is None:
        return {"status": "refused", "reason": "资料包未收录这条问法"}
    try:
        topic = predict_topic(key)
    except Exception:
        return {"status": "refused", "reason": "分类模块不可用"}
    if topic != card["topic"]:
        return {"status": "refused", "reason": "分类结果与已审核资料不一致"}
    return {
        "status": "answered",
        "card_id": card["id"],
        "answer": card["answer"],
        "source_title": card["source"]["title"],
        "source_reference": card["source"]["reference"],
        "checked_on": card["source"]["checked_on"],
    }
