const keys = 'language cabinet logoAdd logoEdit demo titleA titleB food drinks alcohol sections display previous next open back photo ingredients empty notFound close signIn signOut allCabinets openCabinet openMenu logo'.split(' ');

function language(name,values,direction='ltr') {
  const entries=values.split('|');
  if (entries.length!==keys.length) throw new Error('Incomplete translation: '+name);
  return {name,direction,strings:Object.fromEntries(keys.map((key,index)=>[key,entries[index]]))};
}

export const languages = {
  ru: language('Русский','Язык|Кабинет|Добавить логотип|Изменить логотип|Демо-меню|Наше|электронное меню|Блюда|Напитки|Алкоголь|Разделы меню|Витрина меню|Предыдущая позиция|Следующая позиция|Открыть|Вернуться в меню|Фото с указателями на ингредиенты|Ингредиенты|В этом разделе пока нет позиций|Позиция не найдена|Закрыть|Войти через Google|Выйти|Все кабинеты|Открыть кабинет|Открыть меню|Логотип'),
  uz: language('Oʻzbekcha','Til|Kabinet|Logotip qoʻshish|Logotipni oʻzgartirish|Namuna menyusi|Bizning|elektron menyumiz|Taomlar|Ichimliklar|Alkogolli ichimliklar|Menyu boʻlimlari|Menyu vitrinası|Oldingi taom yoki ichimlik|Keyingi taom yoki ichimlik|Ochish|Menyuga qaytish|Masalliqlar koʻrsatilgan surat|Masalliqlar|Bu boʻlim hozircha boʻsh|Menyu bandi topilmadi|Yopish|Google orqali kirish|Chiqish|Barcha kabinetlar|Kabinetni ochish|Menyuni ochish|Logotip'),
  en: language('English','Language|Dashboard|Add logo|Change logo|Demo menu|Our|digital menu|Food|Drinks|Alcohol|Menu categories|Menu showcase|Previous item|Next item|Open|Back to menu|Photo with ingredient labels|Ingredients|This category is empty|Item not found|Close|Sign in with Google|Sign out|All dashboards|Open dashboard|Open menu|Logo'),
  es: language('Español','Idioma|Panel|Añadir logotipo|Cambiar logotipo|Menú de demostración|Nuestro|menú digital|Platos|Bebidas|Bebidas alcohólicas|Categorías del menú|Galería del menú|Elemento anterior|Elemento siguiente|Abrir|Volver al menú|Foto con etiquetas de ingredientes|Ingredientes|Esta categoría está vacía|Elemento no encontrado|Cerrar|Iniciar sesión con Google|Cerrar sesión|Todos los paneles|Abrir panel|Abrir menú|Logotipo'),
  tr: language('Türkçe','Dil|Yönetim paneli|Logo ekle|Logoyu değiştir|Örnek menü|Dijital|menümüz|Yemekler|İçecekler|Alkollü içecekler|Menü kategorileri|Menü vitrini|Önceki öğe|Sonraki öğe|Aç|Menüye dön|Malzemelerin işaretlendiği fotoğraf|Malzemeler|Bu kategori boş|Öğe bulunamadı|Kapat|Google ile giriş yap|Çıkış yap|Tüm paneller|Paneli aç|Menüyü aç|Logo'),
  tg: language('Тоҷикӣ','Забон|Ҳуҷраи корӣ|Иловаи тамға|Тағйири тамға|Менюи намунавӣ|Менюи электронии|мо|Хӯрокҳо|Нӯшокиҳо|Нӯшокиҳои спиртӣ|Бахшҳои меню|Намоиши меню|Мавқеи пешина|Мавқеи навбатӣ|Кушодан|Бозгашт ба меню|Акс бо нишонаҳои таркиб|Таркиб|Ин бахш холӣ аст|Мавқеъ ёфт нашуд|Пӯшидан|Воридшавӣ тавассути Google|Баромадан|Ҳамаи ҳуҷраҳо|Кушодани ҳуҷра|Кушодани меню|Тамға'),
  zh: language('简体中文','语言|管理后台|添加标志|更换标志|示例菜单|我们的|电子菜单|菜品|饮品|酒类|菜单分类|菜单展示|上一项|下一项|打开|返回菜单|标注配料的照片|配料|此分类暂无内容|未找到该项目|关闭|使用 Google 登录|退出登录|所有管理面板|打开管理面板|打开菜单|标志'),
};

const sectionKeys='hot grill soups salads cold-starters hot-starters pizza sides toppings dairy desserts'.split(' ');
const sectionLabels={
  ru:'Горячие блюда|Блюда на мангале|Супы|Салаты|Холодные закуски|Горячие закуски|Пицца|Гарниры|Топинги|Молочные продукты|Десерты',
  uz:'Issiq taomlar|Mangaldagi taomlar|Shoʻrvalar|Salatlar|Sovuq gazaklar|Issiq gazaklar|Pitsa|Garnirlar|Toppinglar|Sut mahsulotlari|Shirinliklar',
  en:'Hot dishes|Grilled dishes|Soups|Salads|Cold starters|Hot starters|Pizza|Side dishes|Toppings|Dairy products|Desserts',
  es:'Platos calientes|Platos a la parrilla|Sopas|Ensaladas|Entrantes fríos|Entrantes calientes|Pizza|Guarniciones|Extras|Lácteos|Postres',
  tr:'Sıcak yemekler|Izgaralar|Çorbalar|Salatalar|Soğuk başlangıçlar|Sıcak başlangıçlar|Pizza|Garnitürler|Ek malzemeler|Süt ürünleri|Tatlılar',
  tg:'Таомҳои гарм|Таомҳои мангалӣ|Шӯрбоҳо|Хӯришҳо|Газакҳои хунук|Газакҳои гарм|Питса|Гарнирҳо|Иловаҳо|Маҳсулоти ширӣ|Шириниҳо',
  zh:'热菜|烧烤|汤品|沙拉|冷前菜|热前菜|披萨|配菜|加料|乳制品|甜点',
};

export const sectionTranslations=Object.fromEntries(Object.entries(sectionLabels).map(([code,labels])=>{
  const names=labels.split('|');
  if (names.length!==sectionKeys.length) throw new Error('Incomplete menu sections: '+code);
  return [code,Object.fromEntries(sectionKeys.map((key,index)=>[key,names[index]]))];
}));

export const nutritionLabels={
  ru:['Пищевая ценность','Калории','Белки','Жиры','Углеводы','ккал'],
  uz:['Ozuqaviy qiymati','Kaloriya','Oqsillar','Yogʻlar','Uglevodlar','kkal'],
  en:['Nutrition','Calories','Protein','Fat','Carbohydrates','kcal'],
  es:['Información nutricional','Calorías','Proteínas','Grasas','Carbohidratos','kcal'],
  tr:['Besin değeri','Kalori','Protein','Yağ','Karbonhidrat','kcal'],
  tg:['Арзиши ғизоӣ','Калория','Сафедаҳо','Равғанҳо','Карбогидратҳо','ккал'],
  zh:['营养成分','热量','蛋白质','脂肪','碳水化合物','千卡'],
};
