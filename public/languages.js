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

const otherLabels={ru:'Другое',uz:'Boshqa',en:'Other',es:'Otros',tr:'Diğer',tg:'Дигар',zh:'其他'};
const lunchLabels={ru:'Бизнес-ланч',uz:'Biznes-lanch',en:'Business lunch',es:'Menú del día',tr:'İş yemeği',tg:'Бизнес-ланч',zh:'商务午餐'};
const comboLabels={ru:'Комбо',uz:'Kombo',en:'Combos',es:'Combos',tr:'Kombo menüler',tg:'Комбо',zh:'组合套餐'};
for(const [code,language] of Object.entries(languages)) Object.assign(language.strings,{other:otherLabels[code],'business-lunch':lunchLabels[code],combo:comboLabels[code]});

export const sectionCategories={
  food:'hot grill soups salads cold-starters hot-starters pizza sides toppings dairy desserts bread steaks pasta fast-food pastry banquet kids'.split(' '),
  drinks:'tea coffee water soft-drinks lemonades juices smoothies milkshakes mocktails other-drinks'.split(' '),
  alcohol:'beer wine sparkling-wine vodka cognac-brandy whiskey rum gin tequila liqueurs vermouth cocktails other-alcohol'.split(' '),
  'business-lunch':[],
  combo:[],
  other:['hookah']
};
const newSectionKeys=['bread','steaks','pasta','fast-food','pastry','banquet','kids','hookah'];
const sectionKeys=Object.values(sectionCategories).flat().filter(key=>!newSectionKeys.includes(key));
const sectionLabels={
  ru:'Горячие блюда|Блюда на мангале|Супы|Салаты|Холодные закуски|Горячие закуски|Пицца|Гарниры|Топинги|Молочные продукты|Десерты|Чай|Кофе|Вода|Газированные напитки|Лимонады|Соки и фреши|Смузи|Молочные коктейли|Безалкогольные коктейли|Другие напитки|Пиво|Вино|Игристое вино|Водка|Коньяк и бренди|Виски|Ром|Джин|Текила|Ликёры|Вермут|Алкогольные коктейли|Другой алкоголь',
  uz:'Issiq taomlar|Mangaldagi taomlar|Shoʻrvalar|Salatlar|Sovuq gazaklar|Issiq gazaklar|Pitsa|Garnirlar|Toppinglar|Sut mahsulotlari|Shirinliklar|Choy|Qahva|Suv|Gazlangan ichimliklar|Limonadlar|Sharbatlar va yangi siqilgan sharbatlar|Smuzilar|Sutli kokteyllar|Alkogolsiz kokteyllar|Boshqa ichimliklar|Pivo|Vino|Koʻpiklanadigan vino|Aroq|Konyak va brendi|Viski|Rom|Jin|Tekila|Likyorlar|Vermut|Alkogolli kokteyllar|Boshqa alkogolli ichimliklar',
  en:'Hot dishes|Grilled dishes|Soups|Salads|Cold starters|Hot starters|Pizza|Side dishes|Toppings|Dairy products|Desserts|Tea|Coffee|Water|Soft drinks|Lemonades|Juices and fresh juices|Smoothies|Milkshakes|Mocktails|Other drinks|Beer|Wine|Sparkling wine|Vodka|Cognac and brandy|Whiskey|Rum|Gin|Tequila|Liqueurs|Vermouth|Alcoholic cocktails|Other alcoholic drinks',
  es:'Platos calientes|Platos a la parrilla|Sopas|Ensaladas|Entrantes fríos|Entrantes calientes|Pizza|Guarniciones|Extras|Lácteos|Postres|Té|Café|Agua|Refrescos|Limonadas|Zumos y jugos naturales|Batidos de frutas|Batidos de leche|Cócteles sin alcohol|Otras bebidas|Cerveza|Vino|Vino espumoso|Vodka|Coñac y brandy|Whisky|Ron|Ginebra|Tequila|Licores|Vermut|Cócteles con alcohol|Otras bebidas alcohólicas',
  tr:'Sıcak yemekler|Izgaralar|Çorbalar|Salatalar|Soğuk başlangıçlar|Sıcak başlangıçlar|Pizza|Garnitürler|Ek malzemeler|Süt ürünleri|Tatlılar|Çay|Kahve|Su|Gazlı içecekler|Limonatalar|Meyve suları ve taze sıkılmış meyve suları|Smoothieler|Milkshake çeşitleri|Alkolsüz kokteyller|Diğer içecekler|Bira|Şarap|Köpüklü şarap|Votka|Konyak ve brendi|Viski|Rom|Cin|Tekila|Likörler|Vermut|Alkollü kokteyller|Diğer alkollü içecekler',
  tg:'Таомҳои гарм|Таомҳои мангалӣ|Шӯрбоҳо|Хӯришҳо|Газакҳои хунук|Газакҳои гарм|Питса|Гарнирҳо|Иловаҳо|Маҳсулоти ширӣ|Шириниҳо|Чой|Қаҳва|Об|Нӯшокиҳои газдор|Лимонадҳо|Шарбатҳо ва афшураҳои тару тоза|Смузиҳо|Коктейлҳои ширӣ|Коктейлҳои беалкогол|Дигар нӯшокиҳо|Пиво|Шароб|Шароби газдор|Арақ|Коняк ва бренди|Виски|Ром|Ҷин|Текила|Ликёрҳо|Вермут|Коктейлҳои спиртӣ|Дигар нӯшокиҳои спиртӣ',
  zh:'热菜|烧烤|汤品|沙拉|冷前菜|热前菜|披萨|配菜|加料|乳制品|甜点|茶|咖啡|水|碳酸饮料|柠檬饮料|果汁和鲜榨果汁|果昔|奶昔|无酒精鸡尾酒|其他饮品|啤酒|葡萄酒|起泡酒|伏特加|干邑和白兰地|威士忌|朗姆酒|金酒|龙舌兰酒|利口酒|味美思|含酒精鸡尾酒|其他酒类',
};

const extraSections={
  ru:'Хлеб|Стейки|Паста|Фаст-фуд и сендвичи|Мучное|Банкетное меню|Детское меню|Кальян',
  uz:'Non|Steyklar|Pasta|Fastfud va sendvichlar|Xamirli taomlar|Banket menyusi|Bolalar menyusi|Kalyan',
  en:'Bread|Steaks|Pasta|Fast food and sandwiches|Pastries and dough dishes|Banquet menu|Kids’ menu|Hookah',
  es:'Pan|Filetes|Pasta|Comida rápida y sándwiches|Platos de masa|Menú de banquetes|Menú infantil|Cachimba',
  tr:'Ekmek|Biftekler|Makarna|Fast food ve sandviçler|Hamur işleri|Ziyafet menüsü|Çocuk menüsü|Nargile',
  tg:'Нон|Стейкҳо|Паста|Фастфуд ва сэндвичҳо|Таомҳои хамирӣ|Менюи зиёфат|Менюи кӯдакон|Қалён',
  zh:'面包|牛排|意大利面|快餐和三明治|面点|宴会菜单|儿童菜单|水烟'
};
export const sectionTranslations=Object.fromEntries(Object.entries(sectionLabels).map(([code,labels])=>{
  const names=labels.split('|');
  if (names.length!==sectionKeys.length) throw new Error('Incomplete menu sections: '+code);
  const extras=extraSections[code].split('|');
  if(extras.length!==newSectionKeys.length) throw new Error('Incomplete extra menu sections: '+code);
  return [code,Object.fromEntries([...sectionKeys.map((key,index)=>[key,names[index]]),...newSectionKeys.map((key,index)=>[key,extras[index]])])];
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

