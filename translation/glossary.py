"""Menu terminology protected from neural translation substitutions.

The source regex matches Russian noun forms; replacements use conventional food terms.
Order of columns: Uzbek (Latin), English, Tajik, Turkish, Chinese, Spanish.
"""
import re

LANGUAGES = ("uz", "en", "tg", "tr", "zh", "es")
DISH_NAMES = {
    "шакароб": ["Shakarob", "Shakarob salad", "Шакароб", "Şakarob salatası", "沙卡罗布沙拉", "Ensalada Shakarob"],
    "плов": ["Osh", "Plov", "Палов", "Pilav", "抓饭", "Plov"],
    "лагман": ["Lagʻmon", "Lagman", "Лағмон", "Lagman", "拉格曼面", "Lagman"],
    "без добавления сахара и воды": ["Shakar va suv qoʻshilmagan", "No added sugar or water", "Бе иловаи шакар ва об", "Şeker ve su ilavesiz", "不添加糖和水", "Sin azúcar ni agua añadidos"],
    "без добавления сахара и воды.": ["Shakar va suv qoʻshilmagan.", "No added sugar or water.", "Бе иловаи шакар ва об.", "Şeker ve su ilavesiz.", "不添加糖和水。", "Sin azúcar ni agua añadidos."],
    "манты": ["Manti", "Manti", "Манту", "Mantı", "曼特饺子", "Manti"],
}
TERMS = [
    (r"белокочанн(?:ая|ой|ую) капуст(?:а|ы|ой|у|е)", ["oq karam", "white cabbage", "карами сафед", "beyaz lahana", "白卷心菜", "col blanca"]),
    (r"св[её]кл(?:а|ы|ой|у|е|ою)", ["lavlagi", "beetroot", "лаблабу", "pancar", "甜菜根", "remolacha"]),
    (r"томатн(?:ая|ой|ую) паст(?:а|ы|ой|у|е)", ["tomat pastasi", "tomato paste", "хамираи помидор", "domates salçası", "番茄膏", "pasta de tomate"]),
    (r"капуст(?:а|ы|ой|у|е)", ["karam", "cabbage", "карам", "lahana", "卷心菜", "col"]),

    (r"без\s+глютена", ["glyutensiz", "gluten-free", "бе глютен", "glütensiz", "无麸质", "sin gluten"]),
    (r"без\s+молока", ["sutsiz", "without milk", "бе шир", "sütsüz", "不含牛奶", "sin leche"]),
    (r"без\s+яиц", ["tuxumsiz", "without eggs", "бе тухм", "yumurtasız", "不含鸡蛋", "sin huevo"]),
    (r"без\s+орехов", ["yongʻoqsiz", "without nuts", "бе чормағз", "kuruyemişsiz", "不含坚果", "sin frutos secos"]),
    (r"помидор(?:ы|ов|ами|ам|ах|а|ом|у|е)?|томат(?:ы|ов|ами|ам|ах|а|ом|у|е)?", ["pomidor", "tomatoes", "помидор", "domates", "番茄", "tomates"]),
    (r"репчат(?:ый|ого|ым|ом|ому) лук(?:а|ом|у|е)?|лук(?:а|ом|у|е)?", ["piyoz", "onion", "пиёз", "soğan", "洋葱", "cebolla"]),
    (r"зелень|зелени|зеленью", ["koʻkatlar", "herbs", "кабудӣ", "yeşillik", "香草", "hierbas"]),
    (r"огур(?:ец|ца|цы|цов|цами|цам|цах|цом|цу|це)", ["bodring", "cucumber", "бодиринг", "salatalık", "黄瓜", "pepino"]),
    (r"чеснок(?:а|ом|у|е)?", ["sarimsoq", "garlic", "сирпиёз", "sarımsak", "大蒜", "ajo"]),
    (r"баклажан(?:ы|ов|ами|ам|ах|а|ом|у|е)?", ["baqlajon", "eggplant", "боимҷон", "patlıcan", "茄子", "berenjena"]),
    (r"овощ(?:и|ей|ами|ам|ах|а|ем|у|е)?", ["sabzavotlar", "vegetables", "сабзавот", "sebzeler", "蔬菜", "verduras"]),
    (r"морков(?:ь|и|ью|ок|кой)", ["sabzi", "carrot", "сабзӣ", "havuç", "胡萝卜", "zanahoria"]),
    (r"картофел(?:ь|я|ем|ю|е)|картошк(?:а|и|ой|е|у)", ["kartoshka", "potato", "картошка", "patates", "土豆", "patata"]),
    (r"говядин(?:а|ы|ой|е|у)", ["mol goʻshti", "beef", "гӯшти гов", "dana eti", "牛肉", "carne de res"]),
    (r"баранин(?:а|ы|ой|е|у)", ["qoʻy goʻshti", "lamb", "гӯшти гӯсфанд", "kuzu eti", "羊肉", "carne de cordero"]),
    (r"свинин(?:а|ы|ой|е|у)", ["choʻchqa goʻshti", "pork", "гӯшти хук", "domuz eti", "猪肉", "carne de cerdo"]),
    (r"куриц(?:а|ы|ей|е|у)|курин(?:ое|ого|ым|ому|ом) мяс(?:о|а|ом|у|е)", ["tovuq goʻshti", "chicken", "гӯшти мурғ", "tavuk", "鸡肉", "pollo"]),
    (r"мяс(?:о|а|ом|у|е)", ["goʻsht", "meat", "гӯшт", "et", "肉", "carne"]),
    (r"кревет(?:ка|ки|ок|ками|кам|ках|кой|ку)", ["krevetka", "shrimp", "майгу", "karides", "虾", "camarones"]),
    (r"рыб(?:а|ы|ой|е|у)", ["baliq", "fish", "моҳӣ", "balık", "鱼", "pescado"]),
    (r"яйц(?:о|а|ом|у|е|ами|ам|ах)|яиц", ["tuxum", "eggs", "тухм", "yumurta", "鸡蛋", "huevos"]),
    (r"молок(?:о|а|ом|у|е)", ["sut", "milk", "шир", "süt", "牛奶", "leche"]),
    (r"сыр(?:а|ом|у|е|ы|ов|ами|ам|ах)?", ["pishloq", "cheese", "панир", "peynir", "奶酪", "queso"]),
    (r"арахис(?:а|ом|у|е)?", ["yeryongʻoq", "peanuts", "чормағзи заминӣ", "yer fıstığı", "花生", "cacahuetes"]),
    (r"грецк(?:ий|ие|их|ого|им|ими) орех(?:и|ов|ами|ам|ах|а|ом|у|е)?", ["yongʻoq", "walnuts", "чормағз", "ceviz", "核桃", "nueces"]),
    (r"орех(?:и|ов|ами|ам|ах|а|ом|у|е)?", ["yongʻoq", "nuts", "чормағз", "kuruyemiş", "坚果", "frutos secos"]),
    (r"глютен(?:а|ом|у|е)?", ["glyuten", "gluten", "глютен", "glüten", "麸质", "gluten"]),
    (r"со(?:я|и|ей|е|ю)", ["soya", "soy", "лӯбиёи соя", "soya", "大豆", "soja"]),
    (r"кунжут(?:а|ом|у|е)?", ["kunjut", "sesame", "кунҷит", "susam", "芝麻", "sésamo"]),
    (r"рис(?:а|ом|у|е)?", ["guruch", "rice", "биринҷ", "pirinç", "米饭", "arroz"]),
    (r"мук(?:а|и|ой|е|у)", ["un", "flour", "орд", "un", "面粉", "harina"]),
    (r"соль|соли|солью", ["tuz", "salt", "намак", "tuz", "盐", "sal"]),
    (r"перец|перца|перцем|перцу|перце", ["qalampir", "pepper", "қаламфур", "biber", "胡椒", "pimienta"]),
]
PATTERNS = [(re.compile(r"(?<!\w)(?:" + pattern + r")(?!\w)", re.I), terms) for pattern, terms in TERMS]


def protect(text, target):
    """Replace only recognized whole ingredient terms with unique placeholders."""
    if re.search(r"\bX\d+\b", text, re.I):
        raise ValueError("Reserved placeholder in source")
    replacements = {}
    for pattern, terms in PATTERNS:
        def substitute(match):
            marker = "X" + str(len(replacements) + 1)
            replacements[marker] = terms[LANGUAGES.index(target)]
            return marker
        text = pattern.sub(substitute, text)
    return text, replacements


def restore(text, replacements):
    for marker, term in replacements.items():
        pattern = re.compile(r"(?<![A-Za-z0-9])" + marker + r"(?![0-9])", re.I)
        if len(pattern.findall(text)) != 1:
            return ""  # Do not publish a translation that lost or duplicated a known ingredient.
        text = pattern.sub(lambda _: term, text)
    if re.search(r"(?<![A-Za-z0-9])X\d+", text, re.I):
        return ""
    return text


UZBEK = {
    "а":"a","б":"b","в":"v","г":"g","д":"d","е":"e","ё":"yo","ж":"j","з":"z",
    "и":"i","й":"y","к":"k","л":"l","м":"m","н":"n","о":"o","п":"p","р":"r",
    "с":"s","т":"t","у":"u","ф":"f","х":"x","ц":"ts","ч":"ch","ш":"sh","щ":"sh",
    "ъ":"ʼ","ь":"","э":"e","ю":"yu","я":"ya","ў":"oʻ","қ":"q","ғ":"gʻ","ҳ":"h",
}


def uzbek_latin(text):
    output = []
    for index, char in enumerate(text):
        lower = char.lower()
        part = UZBEK.get(lower, char)
        if lower == "е" and (index == 0 or not text[index-1].isalpha() or text[index-1].lower() in "ауоэяюёиеўъ"):
            part = "ye"
        if char.isupper():
            part = part[:1].upper() + part[1:]
        output.append(part)
    return "".join(output)

