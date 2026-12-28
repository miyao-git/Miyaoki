#!/usr/bin/env python3
"""公共工具：路径、见出し规范化、假名转换、词性映射。"""
import hashlib
import json
import os
import re

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SOURCES = os.path.join(ROOT, "sources")
DATA = os.path.join(ROOT, "data")
BUILD = os.path.join(DATA, "build")
AUDIO = os.path.join(DATA, "audio")
TOMOSHI_DB = os.path.join(SOURCES, "tomoshi.db")
TATOEBAS = os.path.join(SOURCES, "tatoeba")
KANJIUM = os.path.join(SOURCES, "kanjium", "accents.txt")
BOOKMARKS = os.path.join(ROOT, "bookmarks.json")
APP_DB = os.path.join(DATA, "app.db")

def _first_path(candidates):
    for p in candidates:
        if p and os.path.exists(p):
            return p
    return next(p for p in candidates if p)


# open_jtalk の居場所は環境で違う（Mac は brew、VPS は apt の open-jtalk）ため、あるものを探す。
# 音色の違いは accent フィールドにしか出ず（仅存库，界面/发音不用），分詞・読みは辞書側で決まるため同じ結果になる。
OJT_BIN = _first_path([os.environ.get("OPEN_JTALK_BIN"), "/opt/homebrew/bin/open_jtalk", "/usr/bin/open_jtalk"])
OJT_DIC = _first_path([os.environ.get("OPEN_JTALK_DIC"), "/opt/homebrew/opt/open-jtalk/dic",
                       "/var/lib/mecab/dic/open-jtalk/naist-jdic"])
OJT_VOICE = _first_path([os.environ.get("OPEN_JTALK_VOICE"),
                         "/opt/homebrew/opt/open-jtalk/voice/mei/mei_normal.htsvoice",
                         "/usr/share/hts-voice/nitech-jp-atr503-m001/nitech_jp_atr503_m001.htsvoice"])

KANJI_RE = re.compile(r"[\u3400-\u4dbf\u4e00-\u9fff\u3005]")
KANA_RE = re.compile(r"[\u3041-\u309f\u30a1-\u30ff\u30fc]")


def manual_example_key(text):
    """手工例句（无 Tatoeba id）的音频键：按文本内容哈希，同句恒定、改句换键。
    音频文件放 examples_edge/<key>.mp3，与 Tatoeba 数字 id 同目录但以 m 开头不撞号。"""
    return "m" + hashlib.sha256(text.encode("utf-8")).hexdigest()[:16]


def jload(s, default):
    """DB 里存的 JSON 文本解析：空/坏数据回 default。"""
    try:
        return json.loads(s) if s else default
    except Exception:
        return default


def jdump(x):
    """写进 DB 的 JSON：None 存 SQL NULL（不是字符串 \"null\"）。"""
    return json.dumps(x, ensure_ascii=False) if x is not None else None


def ensure_column(con, name, decl="text"):
    """老库补列：words 表没有这列就 alter 加上。"""
    cols = {r[1] for r in con.execute("pragma table_info(words)")}
    if name not in cols:
        con.execute(f"alter table words add column {name} {decl}")


def kata2hira(s):
    return "".join(chr(ord(c) - 0x60) if 0x30A1 <= ord(c) <= 0x30F6 else c for c in s)


def hira2kata(s):
    return "".join(chr(ord(c) + 0x60) if 0x3041 <= ord(c) <= 0x3096 else c for c in s)


def norm_headline(headline):
    """'そばかす【蕎麦滓】' -> (forms, reading, has_kanji)

    去掉 〖外来语原语〗 / ［品词］ / 〔别表记〕 标注，
    展开 ・ 异体表记和 （） 送假名。
    """
    raw = re.sub(r"〖[^〗]*〗", "", headline)
    raw = re.sub(r"［[^］]*］", "", raw)
    raw = re.sub(r"〔[^〕]*〕", "", raw)
    if "【" in raw:
        reading, kanji = raw.split("【", 1)
        kanji = kanji.rstrip("】")
    else:
        reading, kanji = raw, ""
    forms = []
    for part in re.split("[・]", kanji):
        part = part.strip()
        if not part:
            continue
        full = re.sub(r"[（）()]", "", part)
        if full and full not in forms:
            forms.append(full)
    reading = reading.strip()
    if not forms and reading:
        forms.append(reading)
    return forms, reading, bool(kanji)


POS_ZH = {
    "noun (common) (futsuumeishi)": "名词",
    "noun or participle which takes the aux. verb suru": "サ变动词",
    "transitive verb": "他动词",
    "intransitive verb": "自动词",
    "adverb (fukushi)": "副词",
    "adjectival nouns or quasi-adjectives (keiyodoshi)": "形容动词",
    "nouns which may take the genitive case particle 'no'": "名词（接の）",
    "adverb taking the 'to' particle": "副词（接と）",
    "expressions (phrases, clauses, etc.)": "连语",
    "Ichidan verb": "一段动词",
    "adjective (keiyoushi)": "形容词",
    "adjective (keiyoushi) - yoi/ii class": "形容词",
    "noun or verb acting prenominally": "连体词",
    "interjection (kandoushi)": "感叹词",
    "noun, used as a suffix": "接尾辞",
    "noun, used as a prefix": "接头辞",
    "pronoun": "代词",
    "conjunction": "接续词",
    "particle": "助词",
    "prefix": "接头辞",
    "suffix": "接尾辞",
    "counter": "量词",
    "auxiliary verb": "助动词",
    "auxiliary": "助动词",
    "pre-noun adjectival (rentaishi)": "连体词",
    "'taru' adjective": "タル形容词",
    "numeric": "数词",
    "unclassified": "未分类",
    "suru verb - included": "サ变动词",
    "suru verb - special class": "サ变动词",
    "Kuru verb - special class": "カ变动词",
    "Godan verb - -aru special class": "五段动词",
}


def pos_zh(pos_list):
    out = []
    for p in pos_list or []:
        label = POS_ZH.get(p)
        if label is None:
            if p.startswith("Godan verb"):
                label = "五段动词"
            elif p.startswith("noun"):
                label = "名词"
            else:
                label = p
        if label not in out:
            out.append(label)
    return out


def pos_class(pos_list):
    """给例句匹配用：verb_godan / verb_ichidan / adj_i / adj_na / noun"""
    for p in pos_list or []:
        if p.startswith("Godan verb"):
            return "verb_godan"
        if p in (
            "Ichidan verb",
            "suru verb - included",
            "suru verb - special class",
            "Kuru verb - special class",
        ):
            return "verb_ichidan"
        if p.startswith("adjective (keiyoushi)"):
            return "adj_i"
        if p in ("adjectival nouns or quasi-adjectives (keiyodoshi)", "'taru' adjective"):
            return "adj_na"
    return "noun"
