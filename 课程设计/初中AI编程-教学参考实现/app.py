"""本机课堂演示页。启动前由教师安装锁定依赖，禁止公网部署。"""

from pathlib import Path

import streamlit as st

from engine import answer_question, load_cards
from model import predict_one, train_model


ROOT = Path(__file__).resolve().parent


def load_demo():
    cards = load_cards(ROOT / "cards.json")
    model = train_model(ROOT / "train.json")
    return cards, model


st.set_page_config(page_title="可信文化问答助手｜教学原型")
st.title("可信文化问答助手")
st.caption("教学用虚构资料。本机演示；只回答教师核准的问法，其他问题拒答。")
question = st.text_input("输入课堂虚构问题", max_chars=100)
if st.button("检查问题"):
    try:
        # 课堂会修改小型资料包与训练集；每次点击重读，避免旧缓存造成假演示。
        cards, classifier = load_demo()
    except Exception:
        st.error("资料或分类模块未能通过检查，系统停止回答；请教师检查本地文件与环境。")
    else:
        result = answer_question(
            question, cards, lambda text: predict_one(classifier, text)
        )
        if result["status"] == "answered":
            st.success(result["answer"])
            st.write("资料卡：", result["card_id"])
            st.write("来源：", result["source_title"], "｜", result["source_reference"])
            st.write("核对日期：", result["checked_on"])
        else:
            st.info("暂不回答：" + result["reason"])
st.caption("分类器只提出主题判断；它不能生成或证明事实。输入不会写入本程序的日志或文件。")
