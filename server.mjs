const encoder = new TextEncoder();
const gmail = value => {
  const email = String(value ?? '').toLowerCase().trim();
  return /^[a-z0-9]+(?:\.[a-z0-9]+)*@gmail\.com$/.test(email) ? email.split('@')[0].replaceAll('.', '')+'@gmail.com' : '';
};
const slugValid = slug => /^[a-z0-9][a-z0-9-]{0,47}$/.test(slug);
const json = (value, status = 200) => Response.json(value, {status, headers:{'Cache-Control':'no-store'}});
const error = (message, status = 400) => json({error:message}, status);
const cookieValue = (request, name) => request.headers.get('cookie')?.split(';').map(v => v.trim()).find(v => v.startsWith(name+'='))?.slice(name.length+1);
const read = async (bucket, key) => (await bucket.get(key))?.json();
const write = (bucket, key, data) => bucket.put(key, JSON.stringify(data));
const random = () => crypto.randomUUID().replaceAll('-', '') + crypto.randomUUID().replaceAll('-', '');
const hash = async value => [...new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(value)))].map(n => n.toString(16).padStart(2,'0')).join('');
const sessionKey = async token => 'session/' + await hash(token);
const idValid = value => /^[a-f0-9-]{36}$/.test(value);
const menuCategories=['food','drinks','alcohol','business-lunch','combo','other'];
const categoryEnabled=(venue,key)=>venue?.categoryVisibility?.[key]!==false;
const categoryVisibility=venue=>Object.fromEntries(menuCategories.map(key=>[key,categoryEnabled(venue,key)]));
const lunchTimeValid=value=>typeof value==='string'&&/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value);
const validLunchHours=value=>Boolean(value&&['weekdays','daily','weekends'].includes(value.days)&&lunchTimeValid(value.from)&&lunchTimeValid(value.to)&&value.from<value.to);
const lunchHours=venue=>validLunchHours(venue?.businessLunchHours)?venue.businessLunchHours:null;

async function createRestaurant(bucket,baseSlug,details) {
  for (let number=1;number<=100;number++) {
    const suffix=number===1 ? '' : '-'+number;
    const slug=suffix ? baseSlug.slice(0,48-suffix.length).replace(/-+$/,'')+suffix : baseSlug;
    const venue={...details,slug};
    const created=await bucket.put('restaurant/'+slug,JSON.stringify(venue),{onlyIf:{etagDoesNotMatch:'*'}});
    if (created) return venue;
  }
}

async function all(bucket, prefix) {
  const results = [];
  let cursor;
  do {
    const page = await bucket.list({prefix,cursor});
    results.push(...await Promise.all(page.objects.map(({key}) => read(bucket,key))));
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  return results.filter(Boolean);
}

function redirect(url, values = []) {
  const headers = new Headers({Location:url,'Cache-Control':'no-store'});
  for (const value of values) headers.append('Set-Cookie',value);
  return new Response(null,{status:303,headers});
}

function cookie(url, name, value, age) {
  return name+'='+value+'; Path=/; HttpOnly; SameSite=Lax; Max-Age='+age+(url.protocol === 'https:' ? '; Secure' : '');
}

const ownerAddress = env => gmail(env.OWNER_GMAIL);
const googleConfigured = env => Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET);

async function google(request, url, env) {
  const callback = url.origin+'/auth/google/callback';
  if (!googleConfigured(env)) {
    return error('Вход через Google ещё не настроен.',503);
  }
  if (url.pathname === '/auth/google') {
    const state = random();
    const params = new URLSearchParams({client_id:env.GOOGLE_CLIENT_ID,redirect_uri:callback,response_type:'code',scope:'openid email',state,prompt:'select_account'});
    return redirect('https://accounts.google.com/o/oauth2/v2/auth?'+params,[cookie(url,'menu_oauth',state,600)]);
  }
  const state = cookieValue(request,'menu_oauth');
  const clear = cookie(url,'menu_oauth','',0);
  if (!state || url.searchParams.get('state') !== state || !url.searchParams.get('code')) return redirect('/admin?login=failed',[clear]);
  const exchange = await fetch('https://oauth2.googleapis.com/token',{method:'POST',body:new URLSearchParams({
    code:url.searchParams.get('code'),client_id:env.GOOGLE_CLIENT_ID,client_secret:env.GOOGLE_CLIENT_SECRET,redirect_uri:callback,grant_type:'authorization_code'
  })});
  if (!exchange.ok) return redirect('/admin?login=failed',[clear]);
  const {access_token} = await exchange.json();
  const profile = await fetch('https://openidconnect.googleapis.com/v1/userinfo',{headers:{Authorization:'Bearer '+access_token}});
  if (!profile.ok) return redirect('/admin?login=failed',[clear]);
  const user = await profile.json();
  const email = user.email_verified === true && gmail(user.email);
  if (!email) return redirect('/admin?login=gmail',[clear]);
  const token = random();
  await write(env.BUCKET,await sessionKey(token),{email,address:user.email.trim().toLowerCase(),expires:Date.now()+43200000});
  return redirect('/admin?login=ok',[clear,cookie(url,'menu_session',token,43200)]);
}

async function photoInfo(file) {
  const head = new Uint8Array(await file.slice(0,16).arrayBuffer());
  if (head[0] === 255 && head[1] === 216 && head[2] === 255) return 'image/jpeg';
  if ([137,80,78,71,13,10,26,10].every((byte,i)=>head[i]===byte)) return 'image/png';
  if (String.fromCharCode(...head.slice(0,4))==='RIFF' && String.fromCharCode(...head.slice(8,12))==='WEBP') return 'image/webp';
  return '';
}


const translationCodes=['uz','en','tg','tr','zh','es'];
const translationVersion='madlad400-3b-q2-menu-glossary-v6';
// Reviewed dish names are available immediately, even while local inference is unavailable.
// Exact matches only: do not guess ingredients or replace manually translated names.
const dishNames=new Map(Object.entries({
  'шакароб':['Shakarob','Shakarob salad','Шакароб','Şakarob salatası','沙卡罗布沙拉','Ensalada Shakarob'],
  'ачичук':['Achchiq-chuchuk','Achichuk salad','Ачичук','Açıkçuk salatası','阿奇丘克沙拉','Ensalada Achichuk'],
  'плов':['Osh','Plov','Палов','Pilav','抓饭','Plov'],
  'узбекский плов':['Oʻzbek oshi','Uzbek plov','Палови ӯзбекӣ','Özbek pilavı','乌兹别克抓饭','Plov uzbeko'],
  'самаркандский плов':['Samarqand oshi','Samarkand plov','Палови самарқандӣ','Semerkant pilavı','撒马尔罕抓饭','Plov de Samarcanda'],
  'лагман':['Lagʻmon','Lagman','Лағмон','Lagman','拉格曼面','Lagman'],
  'манты':['Manti','Manti','Манту','Mantı','曼特饺子','Manti'],
  'самса':['Somsa','Samsa','Самбӯса','Samsa','烤包子','Samsa'],
  'шурпа':['Shoʻrva','Shurpa soup','Шӯрбо','Şorpa çorbası','舒尔帕汤','Sopa shurpa'],
  'мастава':['Mastava','Mastava soup','Мастоба','Mastava çorbası','马斯塔瓦汤','Sopa mastava'],
  'чучвара':['Chuchvara','Chuchvara dumplings','Чучвара','Çuçvara mantısı','楚楚瓦拉饺子','Chuchvara'],
  'шашлык':['Shashlik','Shashlik','Шашлик','Şiş kebap','烤肉串','Brocheta de carne'],
  'шашлык из баранины':['Qoʻy goʻshtidan shashlik','Lamb skewers','Шашлики гӯшти гӯсфанд','Kuzu şiş','羊肉串','Brochetas de cordero'],
  'шашлык из говядины':['Mol goʻshtidan shashlik','Beef skewers','Шашлики гӯшти гов','Dana şiş','牛肉串','Brochetas de res'],
  'шашлык из курицы':['Tovuq shashlik','Chicken skewers','Шашлики мурғ','Tavuk şiş','鸡肉串','Brochetas de pollo'],
  'люля-кебаб':['Loʻla kabob','Lula kebab','Лӯлакабоб','Lüle kebabı','绞肉烤串','Kebab lula'],
  'казан-кебаб':['Qozon kabob','Kazan kebab','Қазонкабоб','Kazan kebabı','卡赞烤肉','Kebab kazan'],
  'долма':['Doʻlma','Dolma','Долма','Dolma','多尔玛','Dolma'],
  'салат цезарь':['Sezar salati','Caesar salad','Хӯриши Сезар','Sezar salatası','凯撒沙拉','Ensalada César'],
  'цезарь':['Sezar','Caesar salad','Сезар','Sezar salatası','凯撒沙拉','Ensalada César'],
  'греческий салат':['Grekcha salat','Greek salad','Хӯриши юнонӣ','Yunan salatası','希腊沙拉','Ensalada griega'],
  'оливье':['Olivye salati','Olivier salad','Хӯриши Оливйе','Olivye salatası','奥利维耶沙拉','Ensalada Olivier'],
  'салат из баклажанов':['Baqlajonli salat','Eggplant salad','Хӯриши боимҷон','Patlıcan salatası','茄子沙拉','Ensalada de berenjena'],
  'говядина с овощами':['Sabzavotli mol goʻshti','Beef with vegetables','Гӯшти гов бо сабзавот','Sebzeli dana eti','牛肉配蔬菜','Carne de res con verduras'],
  'салат из свежих овощей':['Yangi sabzavotli salat','Fresh vegetable salad','Хӯриши сабзавоти тару тоза','Taze sebze salatası','新鲜蔬菜沙拉','Ensalada de verduras frescas'],
  'овощной салат':['Sabzavotli salat','Vegetable salad','Хӯриши сабзавотӣ','Sebze salatası','蔬菜沙拉','Ensalada de verduras'],
  'фруктовый салат':['Mevali salat','Fruit salad','Хӯриши мевагӣ','Meyve salatası','水果沙拉','Ensalada de frutas'],
  'куриный суп':['Tovuq shoʻrva','Chicken soup','Шӯрбои мурғ','Tavuk çorbası','鸡汤','Sopa de pollo'],
  'чечевичный суп':['Yasmiq shoʻrva','Lentil soup','Шӯрбои наск','Mercimek çorbası','扁豆汤','Sopa de lentejas'],
  'картофель фри':['Fri kartoshka','French fries','Картошкаи фри','Patates kızartması','薯条','Papas fritas'],
  'лепешка':['Non','Flatbread','Нон','Yassı ekmek','馕','Pan plano'],
  'черный чай':['Qora choy','Black tea','Чойи сиёҳ','Siyah çay','红茶','Té negro'],
  'зеленый чай':['Koʻk choy','Green tea','Чойи сабз','Yeşil çay','绿茶','Té verde'],
  'чай':['Choy','Tea','Чой','Çay','茶','Té'],
  'кофе':['Qahva','Coffee','Қаҳва','Kahve','咖啡','Café'],
  'вода':['Suv','Water','Об','Su','水','Agua'],
  'лимонад':['Limonad','Lemonade','Лимонад','Limonata','柠檬水','Limonada'],
  'апельсиновый фреш':['Yangi siqilgan apelsin sharbati','Fresh orange juice','Афшураи навфишурдаи афлесун','Taze sıkılmış portakal suyu','鲜榨橙汁','Zumo de naranja recién exprimido'],
  'яблочный фреш':['Yangi siqilgan olma sharbati','Fresh apple juice','Афшураи навфишурдаи себ','Taze sıkılmış elma suyu','鲜榨苹果汁','Zumo de manzana recién exprimido'],
  'морковный фреш':['Yangi siqilgan sabzi sharbati','Fresh carrot juice','Афшураи навфишурдаи сабзӣ','Taze sıkılmış havuç suyu','鲜榨胡萝卜汁','Zumo de zanahoria recién exprimido'],
  'гранатовый фреш':['Yangi siqilgan anor sharbati','Fresh pomegranate juice','Афшураи навфишурдаи анор','Taze sıkılmış nar suyu','鲜榨石榴汁','Zumo de granada recién exprimido'],
  'sarbast':['Sarbast','Sarbast','Сарбаст','Sarbast','萨尔巴斯特','Sarbast'],
  'sarbast original':['Sarbast Original','Sarbast Original','Сарбаст Оригинал','Sarbast Original','萨尔巴斯特原味','Sarbast Original'],
  'chivas regal 12 years':['Chivas Regal 12 yil','Chivas Regal 12 years','Чивас Ригал 12 сол','Chivas Regal 12 yıl','芝华士12年','Chivas Regal 12 años'],
  'мороженое':['Muzqaymoq','Ice cream','Яхмос','Dondurma','冰淇淋','Helado'],
  'вино':['Vino','Wine','Шароб','Şarap','葡萄酒','Vino'],
  'борщ':['Borsh','Borscht','Борш','Borş çorbası','罗宋汤','Borsch'],
  'маргарита':['Margarita','Margherita','Маргарита','Margherita','玛格丽塔','Margarita'],
  'запеченная тыква с ростбифом':['Rostbifli pishirilgan qovoq','Roasted pumpkin with roast beef','Кадуи пухта бо ростбиф','Rozbifli fırınlanmış bal kabağı','烤南瓜配烤牛肉','Calabaza asada con roast beef'],
  'жиз-биз из корейки с картофелем фри':['Kartoshka fri bilan koreykadan jiz-biz','Loin jiz-biz with French fries','Ҷиз-биз аз гӯшти корейка бо картошкаи фри','Patates kızartmalı sırt eti cızbız','里脊吉兹比兹配薯条','Jiz-biz de lomo con patatas fritas'],
  'бефстроганов':['Befstroganov','Beef Stroganoff','Бефстроганов','Dana stroganof','俄式酸奶油牛肉','Stroganoff de ternera'],
  'рибай':['Ribay steyki','Ribeye steak','Стейки рибай','Ribeye antrikot','肋眼牛排','Entrecot de ternera'],
  'креветка с рукколой':['Rukkolali krevetka','Shrimp with arugula','Майгу бо руккола','Rokalı karides','虾配芝麻菜','Camarones con rúcula'],
  'соба с курицей':['Tovuqli soba','Chicken soba noodles','Угрои соба бо мурғ','Tavuklu soba eriştesi','鸡肉荞麦面','Fideos soba con pollo'],
  'соба с говядиной':['Mol goʻshtli soba','Beef soba noodles','Угрои соба бо гӯшти гов','Dana etli soba eriştesi','牛肉荞麦面','Fideos soba con ternera'],
  '4 сыра':['4 xil pishloq','4 cheeses','4 навъи панир','4 peynirli','4 种奶酪','4 quesos'],
  'ветчина грибы':['Vetchina va qoʻziqorin','Ham and mushrooms','Ветчина ва занбӯруғ','Jambon ve mantar','火腿蘑菇','Jamón y champiñones'],
  'мясная bbq':['Goʻshtli BBQ','Meat BBQ','Гӯштӣ BBQ','Etli BBQ','BBQ 烤肉','Carne BBQ'],
  'пепперони':['Pepperoni','Pepperoni','Пепперони','Pepperoni','意式辣香肠','Pepperoni'],
  'фирменная пицца «guzar»':['GUZAR maxsus pitsasi','Signature GUZAR pizza','Питсаи махсуси GUZAR','GUZAR özel pizza','GUZAR 招牌披萨','Pizza especial GUZAR'],
  'пицца «фри»':['Kartoshka fri pitsasi','French fries pizza','Питса бо картошкаи фри','Patates kızartmalı pizza','薯条披萨','Pizza con patatas fritas'],
  'цезарь с курицей':['Tovuqli Sezar','Chicken Caesar','Сезар бо мурғ','Tavuklu Sezar','鸡肉凯撒','César con pollo'],
  'цезарь с креветками':['Krevetkali Sezar','Shrimp Caesar','Сезар бо майгу','Karidesli Sezar','虾仁凯撒','César con camarones'],
  'кальцоне':['Kaltsona','Calzone','Калтсоне','Calzone','意式半月披萨','Calzone'],
  'стейк сендвич с курицей':['Tovuq steykli sendvich','Chicken steak sandwich','Сэндвич бо стейки мурғ','Tavuk biftekli sandviç','鸡排三明治','Sándwich de filete de pollo'],
  'стейк сендвич с говяжьей вырезкой':['Mol lahm goʻshtli steyk sendvich','Beef tenderloin steak sandwich','Сэндвич бо гӯшти нарми гов','Dana bonfileli sandviç','牛里脊排三明治','Sándwich de solomillo de ternera'],
  'мини бургер':['Mini burger','Mini burger','Мини-бургер','Mini burger','迷你汉堡','Mini hamburguesa'],
  'чизбургер':['Chizburger','Cheeseburger','Чизбургер','Cheeseburger','芝士汉堡','Hamburguesa con queso'],
  'дабл чизбургер':['Qoʻsh chizburger','Double cheeseburger','Чизбургери дукарата','Duble cheeseburger','双层芝士汉堡','Hamburguesa doble con queso'],
  'картофель по-деревенски':['Qishloqcha kartoshka','Country-style potatoes','Картошкаи деҳқонӣ','Köy usulü patates','乡村风味土豆','Patatas rústicas'],
  'овощи гриль':['Grilda pishirilgan sabzavotlar','Grilled vegetables','Сабзавоти грилшуда','Izgara sebzeler','烤蔬菜','Verduras a la parrilla'],
  'рис отварной':['Qaynatilgan guruch','Boiled rice','Биринҷи обпаз','Haşlanmış pirinç','水煮米饭','Arroz hervido'],
  'картофель с грибами':['Qoʻziqorinli kartoshka','Potatoes with mushrooms','Картошка бо занбӯруғ','Mantarlı patates','土豆配蘑菇','Patatas con champiñones'],
  'кутаб с мясом':['Goʻshtli kutab','Meat qutab','Қутаб бо гӯшт','Etli kutab','肉馅古塔布薄饼','Qutab de carne'],
  'кутаб с сыром':['Pishloqli kutab','Cheese qutab','Қутаб бо панир','Peynirli kutab','奶酪古塔布薄饼','Qutab de queso'],
  'самса с мясом':['Goʻshtli somsa','Meat samsa','Самбӯсаи гӯштӣ','Etli samsa','肉馅烤包子','Samsa de carne'],
  'самса с тыквой':['Qovoqli somsa','Pumpkin samsa','Самбӯсаи кадугӣ','Bal kabaklı samsa','南瓜馅烤包子','Samsa de calabaza'],
  'хачапури по-аджарски':['Ajar usulidagi xachapuri','Adjarian khachapuri','Хачапурии адҷарӣ','Acara usulü haçapuri','阿扎尔式奶酪面包','Jachapuri de Adzharia'],
  'овощной букет':['Sabzavot guldastasi','Vegetable bouquet','Гулдастаи сабзавотӣ','Sebze buketi','蔬菜拼盘','Ramo de verduras'],
  'мясное ассорти':['Goʻsht assortisi','Assorted meats','Гӯштҳои гуногун','Karışık et tabağı','肉类拼盘','Surtido de carnes'],
  'фруктовое ассорти':['Meva assortisi','Assorted fruits','Меваҳои гуногун','Karışık meyve tabağı','水果拼盘','Surtido de frutas'],
  'маринованное ассорти':['Marinadlangan mahsulotlar assortisi','Assorted pickles','Маринадҳои гуногун','Karışık turşu tabağı','腌渍食品拼盘','Surtido de encurtidos'],
  'сельдь по-русски':['Ruscha seld baligʻi','Russian-style herring','Моҳии селд ба тарзи русӣ','Rus usulü ringa balığı','俄式鲱鱼','Arenque al estilo ruso'],
  'биточки куриные с картофельным пюре':['Kartoshka pyuresi bilan tovuq kotletlari','Chicken patties with mashed potatoes','Котлети мурғ бо пюреи картошка','Patates püreli tavuk köftesi','鸡肉饼配土豆泥','Tortitas de pollo con puré de patatas'],
  'куриные наггетсы':['Tovuq naggetslari','Chicken nuggets','Наггетсҳои мурғ','Tavuk nugget','鸡块','Nuggets de pollo'],
  'стрипсы куриные':['Tovuq stripslari','Chicken strips','Тасмаҳои гӯшти мурғ','Tavuk şeritleri','鸡柳','Tiras de pollo'],
  'сырники творожные':['Tvorogli sirniklar','Cottage cheese pancakes','Сирники творогӣ','Lor peynirli pankek','俄式奶酪煎饼','Tortitas de requesón'],
  'блинчики с топпингом (шоколадный, клубничный)':['Toppingli blinchiklar (shokoladli, qulupnayli)','Pancakes with topping (chocolate, strawberry)','Блинчикҳо бо топпинг (шоколадӣ, қулфинайӣ)','Soslu krep (çikolatalı, çilekli)','薄煎饼配浇料（巧克力、草莓）','Crepes con cobertura (chocolate, fresa)'],
  'десерт в ассортименте':['Turli desertlar','Assorted desserts','Десертҳои гуногун','Çeşitli tatlılar','各式甜点','Postres variados'],
  'штрудель':['Shtrudel','Strudel','Штрудел','Strudel','酥皮卷','Strudel'],
  'французские крепы (с вишней, с бананом и орехами)':['Fransuz kreplari (olcha bilan, banan va yongʻoq bilan)','French crêpes (cherry, banana and nuts)','Крепҳои фаронсавӣ (бо олуболу ё бо банан ва чормағз)','Fransız krepleri (vişneli veya muz ve kuruyemişli)','法式可丽饼（樱桃口味或香蕉坚果口味）','Crepes franceses (cereza o plátano y frutos secos)'],
  'чизкейк орео':['Oreo chizkeyki','Oreo cheesecake','Чизкейк бо Oreo','Oreo cheesecake','奥利奥芝士蛋糕','Tarta de queso Oreo'],
  'ореховый пирог':['Yongʻoqli pirog','Nut pie','Пироги чормағзӣ','Kuruyemişli turta','坚果派','Tarta de frutos secos'],
  'шоколадный фондан':['Shokoladli fondan','Chocolate fondant','Фондани шоколадӣ','Çikolatalı fondan','巧克力熔岩蛋糕','Fondant de chocolate'],
  'легкий и средний в ассортименте':['Yengil va oʻrtacha turlari','Assorted light and medium','Навъҳои сабук ва миёна','Hafif ve orta çeşitler','多种淡味及中等浓度','Variedades suaves y medias'],
  'крепкий в ассортименте':['Kuchli turlari','Assorted strong varieties','Навъҳои қавӣ','Sert çeşitler','多种浓味','Variedades fuertes'],
  'пиво':['Pivo','Beer','Пиво','Bira','啤酒','Cerveza']
}));
const normalizeName=text=>String(text??'').normalize('NFC').trim().toLowerCase().replace(/ё/g,'е').replace(/[‐‑–—]/g,'-').replace(/\s+/g,' ');
function knownName(source,target) {
  const normalized=normalizeName(source);
  const index=translationCodes.indexOf(target);
  const exact=dishNames.get(normalized)?.[index]??ingredients.get(normalized)?.[index];
  if(exact) return exact;
  const combo=normalized.match(/^(?:комбо|комбо-набор|бизнес-ланч)\s*(\d+)$/u);
  if(combo) {
    const labels=normalized.startsWith('бизнес')?['Biznes-lanch','Business lunch','Бизнес-ланч','İş yemeği','商务午餐','Menú del día']:['Kombo','Combo','Комбо','Kombo','套餐','Combo'];
    return labels[index]+' '+combo[1];
  }
  const match=normalized.match(/^(.+?)\s+(\(?(?:за\s+)?\d+(?:[.,]\d+)?\s*(?:ml|мл|l|л|g|г|kg|кг|cm|см|шт\.?)\)?)$/u);
  if(!match) return '';
  const base=dishNames.get(match[1])?.[index]??ingredients.get(match[1])?.[index];
  if(!base) return '';
  const portion=match[2].replace(/за\s+/u,['har ','per ','барои ','her ','每','por '][index]);
  return base+' '+localizeUnits(portion,target);

}
function usableName(value,target,source,allowIdentity=false) {
  return validTranslation(value,240,target,source,allowIdentity) &&
    !(target==='zh' && /\p{Script=Cyrillic}/u.test(value));
}
// Full-match culinary dictionary. No partial translation of unrecognized recipes.
// Entries preserve the actual ingredient (including preparation, when specified).
const ingredients=new Map();
for(const [aliases,values] of [
  ['помидор|помидоры|помидоров|томат|томаты|томатов',['Pomidor','Tomatoes','Помидор','Domates','番茄','Tomates']],
  ['лук|лука|репчатый лук|репчатого лука',['Piyoz','Onion','Пиёз','Soğan','洋葱','Cebolla']],
  ['красный лук|красного лука',['Qizil piyoz','Red onion','Пиёзи сурх','Kırmızı soğan','红洋葱','Cebolla roja']],
  ['зелень|зелени',['Koʻkatlar','Herbs','Кабудӣ','Yeşillik','香草','Hierbas']],
  ['огурец|огурцы|огурцов',['Bodring','Cucumber','Бодиринг','Salatalık','黄瓜','Pepino']],
  ['чеснок|чеснока',['Sarimsoq','Garlic','Сирпиёз','Sarımsak','大蒜','Ajo']],
  ['морковь|моркови',['Sabzi','Carrot','Сабзӣ','Havuç','胡萝卜','Zanahoria']],
  ['картофель|картофеля|картошка|картошки',['Kartoshka','Potatoes','Картошка','Patates','土豆','Patatas']],
  ['баклажан|баклажаны|баклажанов',['Baqlajon','Eggplant','Боимҷон','Patlıcan','茄子','Berenjena']],
  ['болгарский перец|болгарского перца',['Bulgʻor qalampiri','Bell pepper','Қаламфури булғорӣ','Dolmalık biber','甜椒','Pimiento']],
  ['сладкий перец|сладкого перца',['Shirin qalampir','Sweet pepper','Қаламфури ширин','Tatlı biber','甜椒','Pimiento dulce']],
  ['острый перец|острого перца',['Achchiq qalampir','Hot pepper','Қаламфури тез','Acı biber','辣椒','Chile picante']],
  ['перец|перца',['Qalampir','Pepper','Қаламфур','Biber','胡椒','Pimienta']],
  ['черный перец|черного перца',['Qora murch','Black pepper','Мурчи сиёҳ','Karabiber','黑胡椒','Pimienta negra']],
  ['соль|соли',['Tuz','Salt','Намак','Tuz','盐','Sal']],
  ['сахар|сахара',['Shakar','Sugar','Шакар','Şeker','糖','Azúcar']],
  ['говядина|говядины',['Mol goʻshti','Beef','Гӯшти гов','Dana eti','牛肉','Carne de res']],
  ['баранина|баранины',['Qoʻy goʻshti','Lamb','Гӯшти гӯсфанд','Kuzu eti','羊肉','Carne de cordero']],
  ['свинина|свинины',['Choʻchqa goʻshti','Pork','Гӯшти хук','Domuz eti','猪肉','Carne de cerdo']],
  ['курица|курицы|куриное мясо|куриного мяса',['Tovuq goʻshti','Chicken','Гӯшти мурғ','Tavuk','鸡肉','Pollo']],
  ['куриное филе|куриного филе',['Tovuq filesi','Chicken fillet','Филеи мурғ','Tavuk fileto','鸡胸肉','Filete de pollo']],
  ['рыба|рыбы',['Baliq','Fish','Моҳӣ','Balık','鱼','Pescado']],
  ['креветки|креветка|креветок',['Krevetka','Shrimp','Майгу','Karides','虾','Camarones']],
  ['рис|риса',['Guruch','Rice','Биринҷ','Pirinç','米饭','Arroz']],
  ['мука|муки',['Un','Flour','Орд','Un','面粉','Harina']],
  ['тесто|теста',['Xamir','Dough','Хамир','Hamur','面团','Masa']],
  ['лапша|лапши',['Lagʻmon xamiri','Noodles','Угро','Erişte','面条','Fideos']],
  ['яйцо|яйца|яиц',['Tuxum','Eggs','Тухм','Yumurta','鸡蛋','Huevos']],
  ['молоко|молока',['Sut','Milk','Шир','Süt','牛奶','Leche']],
  ['сыр|сыра',['Pishloq','Cheese','Панир','Peynir','奶酪','Queso']],
  ['сметана|сметаны',['Smetana','Sour cream','Қаймоқи турш','Ekşi krema','酸奶油','Crema agria']],
  ['сливки|сливок',['Qaymoq','Cream','Қаймоқ','Krema','奶油','Nata']],
  ['сливочное масло|сливочного масла',['Sariyogʻ','Butter','Равғани маска','Tereyağı','黄油','Mantequilla']],
  ['растительное масло|растительного масла',['Oʻsimlik yogʻi','Vegetable oil','Равғани растанӣ','Bitkisel yağ','植物油','Aceite vegetal']],
  ['оливковое масло|оливкового масла',['Zaytun moyi','Olive oil','Равғани зайтун','Zeytinyağı','橄榄油','Aceite de oliva']],
  ['грибы|грибов',['Qoʻziqorin','Mushrooms','Занбӯруғ','Mantar','蘑菇','Champiñones']],
  ['шампиньоны|шампиньонов',['Shampinyon','Button mushrooms','Шампинйон','Kültür mantarı','双孢蘑菇','Champiñones']],
  ['листья салата|листьев салата',['Salat barglari','Lettuce','Барги хӯриш','Marul','生菜','Lechuga']],
  ['руккола|рукколы',['Rukkola','Arugula','Руккола','Roka','芝麻菜','Rúcula']],
  ['петрушка|петрушки',['Petrushka','Parsley','Ҷаъфарӣ','Maydanoz','欧芹','Perejil']],
  ['укроп|укропа',['Shivit','Dill','Шибит','Dereotu','莳萝','Eneldo']],
  ['кинза|кинзы',['Kashnich','Cilantro','Кашнич','Kişniş','香菜','Cilantro']],
  ['базилик|базилика',['Rayhon','Basil','Райҳон','Fesleğen','罗勒','Albahaca']],
  ['лимон|лимона',['Limon','Lemon','Лимӯ','Limon','柠檬','Limón']],
  ['орехи|орехов|орех',['Yongʻoqlar','Nuts','Чормағз','Kuruyemiş','坚果','Frutos secos']],
  ['грецкие орехи|грецких орехов',['Yongʻoq','Walnuts','Чормағз','Ceviz','核桃','Nueces']],
  ['кунжут|кунжута',['Kunjut','Sesame','Кунҷит','Susam','芝麻','Sésamo']],
  ['соус|соуса',['Sous','Sauce','Соус','Sos','酱汁','Salsa']],
  ['соевый соус|соевого соуса',['Soya sousi','Soy sauce','Соуси соя','Soya sosu','酱油','Salsa de soja']],
  ['майонез|майонеза',['Mayonez','Mayonnaise','Майонез','Mayonez','蛋黄酱','Mayonesa']],
  ['специи|специй',['Ziravorlar','Spices','Ҳанут','Baharatlar','香料','Especias']],
  ['зира|зиры',['Zira','Cumin','Зира','Kimyon','孜然','Comino']],
  ['свежие овощи|свежих овощей',['Yangi sabzavotlar','Fresh vegetables','Сабзавоти тару тоза','Taze sebzeler','新鲜蔬菜','Verduras frescas']],
  ['свежие помидоры|свежих помидоров',['Yangi pomidorlar','Fresh tomatoes','Помидори тару тоза','Taze domates','新鲜番茄','Tomates frescos']],
  ['свежие огурцы|свежих огурцов',['Yangi bodring','Fresh cucumber','Бодиринги тару тоза','Taze salatalık','新鲜黄瓜','Pepino fresco']],
  ['свежая зелень|свежей зелени',['Yangi koʻkatlar','Fresh herbs','Кабудии тару тоза','Taze yeşillik','新鲜香草','Hierbas frescas']],
  ['овощи|овощей',['Sabzavotlar','Vegetables','Сабзавот','Sebzeler','蔬菜','Verduras']],
  ['вода|воды',['Suv','Water','Об','Su','水','Agua']],
  ['помидоры черри|томаты черри|помидоров черри',['Cherri pomidorlari','Cherry tomatoes','Помидори черри','Çeri domates','圣女果','Tomates cherry']],
  ['сыр фета|фета|сыра фета',['Feta pishlogʻi','Feta cheese','Панири фета','Feta peyniri','菲达奶酪','Queso feta']],
  ['оливки|оливок',['Zaytun','Olives','Зайтун','Zeytin','橄榄','Aceitunas']],
  ['кукуруза|кукурузы',['Makkajoʻxori','Corn','Ҷуворимакка','Mısır','玉米','Maíz']],
  ['свёкла|свекла|свёклы|свеклы|свёклой|свеклой',['Lavlagi','Beetroot','Лаблабу','Pancar','甜菜根','Remolacha']],
  ['белокочанная капуста|белокочанной капусты|белокочанной капустой',['Oq karam','White cabbage','Карами сафед','Beyaz lahana','白卷心菜','Col blanca']],
  ['мясной бульон|мясного бульона',['Goʻshtli bulyon','Meat stock','Шӯрбои гӯштӣ','Et suyu','肉高汤','Caldo de carne']],
  ['говяжий бульон|говяжьего бульона',['Mol goʻshti bulyoni','Beef stock','Шӯрбои гӯшти гов','Dana eti suyu','牛肉高汤','Caldo de res']],
  ['томатная паста|томатной пасты',['Tomat pastasi','Tomato paste','Хамираи помидор','Domates salçası','番茄膏','Pasta de tomate']],
  ['лавровый лист|лаврового листа',['Dafna yaprogʻi','Bay leaf','Барги ғор','Defne yaprağı','月桂叶','Laurel']],
  ['сельдерей|сельдерея',['Selderey','Celery','Карафс','Kereviz','芹菜','Apio']],
  ['капуста|капусты',['Karam','Cabbage','Карам','Lahana','卷心菜','Repollo']],
  ['пекинская капуста|пекинской капусты',['Pekin karami','Chinese cabbage','Карами пекинӣ','Çin lahanası','大白菜','Col china']],
  ['фасоль|фасоли',['Loviya','Beans','Лӯбиё','Fasulye','豆类','Frijoles']],
  ['нут|нута',['Noʻxat','Chickpeas','Нахӯд','Nohut','鹰嘴豆','Garbanzos']],
  ['апельсин|апельсины|апельсинов',['Apelsin','Orange','Афлесун','Portakal','橙子','Naranja']],
  ['яблоко|яблоки|яблок',['Olma','Apple','Себ','Elma','苹果','Manzana']],
  ['гранат|гранаты|гранатов',['Anor','Pomegranate','Анор','Nar','石榴','Granada']],
  ['мед|меда',['Asal','Honey','Асал','Bal','蜂蜜','Miel']],
  ['куриная лапша|суп с куриной лапшой',['Tovuqli ugra shoʻrva','Chicken noodle soup','Шӯрбои угро бо мурғ','Tavuklu erişte çorbası','鸡肉面汤','Sopa de fideos con pollo']],
  ['котлета по-киевски',['Kiyevcha kotlet','Chicken Kyiv','Котлети киевӣ','Kiev usulü tavuk','基辅鸡排','Pollo a la Kiev']],
  ['пюре|картофельное пюре',['Kartoshka pyuresi','Mashed potatoes','Пюреи картошка','Patates püresi','土豆泥','Puré de patatas']],
  ['чай/компот|чай или компот',['Choy yoki kompot','Tea or compote','Чой ё компот','Çay veya komposto','茶或水果饮','Té o compota']],
  ['хлеб',['Non','Bread','Нон','Ekmek','面包','Pan']],
  ['винегрет',['Vinegret salati','Vinaigrette beet salad','Хӯриши винегрет','Vinegret salatası','甜菜根沙拉','Ensalada de remolacha']],
  ['щи',['Karam shoʻrva','Cabbage soup','Шӯрбои карам','Lahana çorbası','卷心菜汤','Sopa de col']],
  ['котлета говяжья|говяжья котлета',['Mol goʻshtidan kotlet','Beef patty','Котлети гӯшти гов','Dana köftesi','牛肉饼','Hamburguesa de carne de res']],
  ['чечевичный крем-суп',['Yasmiqli krem-shoʻrva','Creamy lentil soup','Крем-шӯрбои наск','Kremalı mercimek çorbası','扁豆浓汤','Crema de lentejas']],
  ['куриное фрикасе',['Tovuq frikasesi','Chicken fricassee','Фрикасе аз мурғ','Tavuk frikase','法式炖鸡','Fricasé de pollo']],
  ['узбечка',['Oʻzbekcha salat','Uzbechka salad','Хӯриши Узбечка','Uzbeçka salatası','乌兹别克风味沙拉','Ensalada Uzbechka']],
  ['чахохбили',['Chaxoxbili','Chakhokhbili','Чахохбилӣ','Çahohbili','格鲁吉亚炖鸡','Chakhokhbili']],
  ['витаминный салат',['Vitaminli salat','Vitamin salad','Хӯриши витаминӣ','Vitamin salatası','维生素沙拉','Ensalada vitamínica']],
  ['жаркое по-домашнему с говядиной',['Uy usulida mol goʻshtli qovurma','Homestyle beef stew','Бирёнкаи хонагӣ бо гӯшти гов','Ev usulü dana yahni','家常炖牛肉','Guiso casero de ternera']],
  ['компот',['Kompot','Compote','Компот','Komposto','水果饮','Compota']],
  ['чай',['Choy','Tea','Чой','Çay','茶','Té']]
]) for(const alias of aliases.split('|')) ingredients.set(normalizeName(alias),values);
// Reviewed full-text translation memory. Exact source matches only; this also
// works when inference rejects a long description. The original remains intact.
const descriptionMemory=new Map([
  ['Традиционный наваристый борщ с нежной говядиной, свёклой и свежими овощами. Обладает насыщенным рубиновым цветом, приятной кислинкой и богатым домашним вкусом',[
    'Mayin mol goʻshti, lavlagi va yangi sabzavotlardan tayyorlangan anʼanaviy quyuq borsh. Toʻq yoqut rangli, yoqimli nordon va uy taomiga xos boy taʼmga ega.',
    'Traditional hearty borscht with tender beef, beetroot and fresh vegetables. Its deep ruby colour, pleasant tang and rich homestyle flavour make it a classic.',
    'Борши анъанавии серғизо бо гӯшти нарми гов, лаблабу ва сабзавоти тару тоза. Ранги ёқутии баланд, туршии форам ва таъми ғании хонагӣ дорад.',
    'Yumuşak dana eti, pancar ve taze sebzelerle hazırlanan geleneksel, doyurucu borş çorbası. Koyu yakut rengi, hoş ekşiliği ve zengin ev yapımı lezzetiyle öne çıkar.',
    '传统浓郁的罗宋汤，选用鲜嫩牛肉、甜菜根和新鲜蔬菜。汤色呈浓郁的宝石红，带有宜人的微酸和醇厚的家常风味。',
    'Borsch tradicional y sustancioso con carne tierna de res, remolacha y verduras frescas. Destaca por su intenso color rubí, su agradable acidez y su rico sabor casero.'
  ]],
  ['Свежевыжатый сок из спелых сочных апельсинов с ярким цитрусовым ароматом и приятным кисло-сладким вкусом. Без добавления сахара и воды',[
    'Pishgan, sersuv apelsinlardan yangi siqilgan, yorqin sitrus iforiga va yoqimli nordon-shirin taʼmga ega sharbat. Shakar va suv qoʻshilmagan.',
    'Freshly squeezed juice from ripe, juicy oranges, with a bright citrus aroma and a pleasant sweet-tart taste. No added sugar or water.',
    'Афшураи навфишурда аз афлесунҳои пухтаву сероб, бо бӯи равшани ситрусӣ ва таъми хуши туршу ширин. Бе иловаи шакар ва об.',
    'Olgun ve sulu portakallardan taze sıkılmış, belirgin narenciye aromalı, hoş tatlı-ekşi lezzetli meyve suyu. Şeker ve su ilavesiz.',
    '用成熟多汁的橙子鲜榨而成，具有明亮的柑橘香气和宜人的酸甜口感。不添加糖和水。',
    'Zumo recién exprimido de naranjas maduras y jugosas, con un intenso aroma cítrico y un agradable sabor agridulce. Sin azúcar ni agua añadidos.'
  ]],
  ['Свежевыжатый сок из спелых сочных яблок с лёгким фруктовым ароматом и освежающим кисло-сладким вкусом. Без добавления сахара и воды',[
    'Pishgan, sersuv olmalardan yangi siqilgan, yengil meva iforiga va tetiklantiruvchi nordon-shirin taʼmga ega sharbat. Shakar va suv qoʻshilmagan.',
    'Freshly squeezed juice from ripe, juicy apples, with a light fruity aroma and a refreshing sweet-tart taste. No added sugar or water.',
    'Афшураи навфишурда аз себҳои пухтаву сероб, бо бӯи сабуки мевагӣ ва таъми тароватбахши туршу ширин. Бе иловаи шакар ва об.',
    'Olgun ve sulu elmalardan taze sıkılmış, hafif meyve aromalı ve ferahlatıcı tatlı-ekşi lezzetli meyve suyu. Şeker ve su ilavesiz.',
    '用成熟多汁的苹果鲜榨而成，带有淡淡的果香和清爽的酸甜口感。不添加糖和水。',
    'Zumo recién exprimido de manzanas maduras y jugosas, con un ligero aroma afrutado y un refrescante sabor agridulce. Sin azúcar ni agua añadidos.'
  ]],
  ['Светлое пиво с мягким солодовым вкусом, лёгкой хмелевой горчинкой и освежающим послевкусием',[
    'Yumshoq solod taʼmi, yengil xmel achchiqligi va tetiklantiruvchi yakuniy taʼmga ega och rangli pivo.',
    'Pale beer with a smooth malty taste, a light hop bitterness and a refreshing finish.',
    'Пивои равшан бо таъми мулоими солод, талхии сабуки хмел ва пасмаззаи тароватбахш.',
    'Yumuşak malt tadına, hafif şerbetçiotu acılığına ve ferahlatıcı bitişe sahip açık renkli bira.',
    '口感柔和的浅色啤酒，带有麦芽风味、轻微的酒花苦味和清爽的余味。',
    'Cerveza clara con un suave sabor a malta, ligero amargor de lúpulo y un final refrescante.'
  ]],
  ['Шотландский купажированный виски 12-летней выдержки с мягким, сбалансированным вкусом, нотами мёда, ванили, спелых яблок и лесных орехов. Обладает насыщенным ароматом и продолжительным бархатистым послевкусием',[
    '12 yil yetiltirilgan, yumshoq va muvozanatli taʼmga ega shotland kupaj viskisi. Asal, vanil, pishgan olma va funduk notalari, boy ifor va uzoq davom etuvchi baxmaldek yakuniy taʼm.',
    'A 12-year-old blended Scotch whisky with a smooth, balanced taste and notes of honey, vanilla, ripe apples and hazelnuts. It has a rich aroma and a long, velvety finish.',
    'Вискии купажии шотландии 12-сола бо таъми мулоиму мутавозин ва нотаҳои асал, ванил, себи пухта ва чормағзи ҷангалӣ. Бӯи ғанӣ ва пасмаззаи дарозу махмалин дорад.',
    '12 yıl dinlendirilmiş, yumuşak ve dengeli tada sahip harmanlanmış İskoç viskisi; bal, vanilya, olgun elma ve fındık notaları taşır. Zengin aroması ve uzun, kadifemsi bitişi vardır.',
    '陈酿12年的苏格兰调和威士忌，口感柔和均衡，带有蜂蜜、香草、成熟苹果和榛子的风味。香气浓郁，余味绵长而丝滑。',
    'Whisky escocés de mezcla envejecido 12 años, de sabor suave y equilibrado, con notas de miel, vainilla, manzanas maduras y avellanas. Tiene un aroma intenso y un final largo y aterciopelado.'
  ]]
].map(([source,values])=>[normalizeName(source).replace(/\.$/,''),values]));

// Correct only the specific bad machine outputs encountered, not other
// manually entered or valid translations.
const rejectedMenuValues=new Map([
  ['традиционный наваристый борщ с нежной говядиной, свеклой и свежими овощами. обладает насыщенным рубиновым цветом, приятной кислинкой и богатым домашним вкусом|descriptions|uz','mol goʻshti, rediska va yangi sabzavotlar bilan anʼanaviy qaynatilgan borsh. Uning rangi romdir.'],
  ['традиционный наваристый борщ с нежной говядиной, свеклой и свежими овощами. обладает насыщенным рубиновым цветом, приятной кислинкой и богатым домашним вкусом|descriptions|en','Traditional boiled borscht with tender beef, beetroot and fresh vegetables. Has a rich ruby color, pleasant acidity and rich home flavor'],
  ['апельсиновый фреш 250ml|names|en','Orange fresh 250ml'],
  ['апельсиновый фреш 250ml|names|es','Fresa de naranja 250ml'],
  ['апельсиновый фреш 250ml|names|tr','250 ml.'],
  ['апельсиновый фреш 250ml|names|tg','250 мл.'],
  ['апельсиновый фреш 250ml|names|zh','橙色清新 250ml'],
  ['яблочный фреш|names|uz','Apple'],
  ['яблочный фреш|names|en','Apple fresh'],
  ['яблочный фреш|names|es','Manzana fresca'],
  ['яблочный фреш|names|tg','Сиб'],
  ['яблочный фреш|names|zh','苹果冰淇淋'],
  ['апельсин|marker|uz','mandarin'],
  ['апельсин|marker|tg','норанҷӣcolor'],
  ['апельсин|marker|tr','turuncu'],
  ['яблоко|marker|tg','сиёҳ'],
  ['chivas regal 12 years|marker|tg','12-солагӣ']
]);

function knownText(source,target,kind) {
  const index=translationCodes.indexOf(target);
  if(index<0) return '';
  if(kind==='names') return knownName(source,target);
  const normalized=normalizeName(source);
  if(kind==='marker') return ingredients.get(normalized)?.[index] ?? knownName(source,target);
  const schedule=String(source).match(/^(.*?)(?:\s+)(По будням с 11:00 до 16:00\.?)$/isu);
  if(schedule&&schedule[1].trim()) {
    const prefix=knownText(schedule[1],target,kind);
    const hours=['Ish kunlari 11:00–16:00.','Weekdays 11:00–16:00.','Рӯзҳои корӣ 11:00–16:00.','Hafta içi 11:00–16:00.','工作日11:00–16:00。','De lunes a viernes, 11:00–16:00.'][index];
    if(prefix) return prefix+' '+hours;
  }
  if(/^\d+(?:[.,]\d+)?\s*(?:мл|кг|см|шт\.?|г|л)$/u.test(normalized)) return localizeUnits(source,target);
  const portions=String(source).split(/\s+·\s+/u);
  if(portions.length>1) {
    const translated=portions.map(part=>knownText(part,target,kind));
    if(translated.every(Boolean)) return translated.join(' · ');
  }
  const reviewed=descriptionMemory.get(normalized.replace(/\.$/,''))?.[index];
  if(reviewed) return reviewed;
  let text=normalizeName(String(source).replace(/[,;]?\s*\r?\n\s*/g,'; '));
  let prefix='';
  const label=text.match(/^(состав|ингредиенты)\s*:\s*/u);
  if(label) {
    prefix=['Tarkibi: ','Ingredients: ','Таркиб: ','İçindekiler: ','配料：','Ingredientes: '][index];
    text=text.slice(label[0].length);
  }
  const salad=text.match(/^(свежий салат из|салат из)\s+(.+)$/u);
  if(salad) text=salad[2];
  const period=text.endsWith('.');
  if(period) text=text.slice(0,-1).trim();
  const parts=text.split(/\s*(?:[,;]|\s+и\s+)\s*/u);
  if(!parts.length) return '';
  const translated=parts.map(part=>ingredients.get(part)?.[index]??dishNames.get(part)?.[index]??knownName(part,target));
  if(translated.some(value=>!value)) return '';
  const list=translated.map((value,i)=>index===4||(!i&&!prefix&&!salad)?value:value[0].toLowerCase()+value.slice(1)).join(index===4?'、':', ');
  const saladPrefix=salad ? (salad[1]==='свежий салат из'
    ? ['Yangi salat: ','Fresh salad with ','Хӯриши тару тоза аз ','Taze salata: ','新鲜沙拉：','Ensalada fresca de '][index]
    : ['Salat: ','Salad with ','Хӯриш аз ','Salata: ','沙拉：','Ensalada de '][index]) : '';
  return prefix+saladPrefix+list+(period?(index===4?'。':'.'):'');
}
function translatedFieldUsable(value,limit,target,source,kind) {
  const rejected=rejectedMenuValues.get(normalizeName(source)+'|'+kind+'|'+target)??rejectedMenuValues.get(normalizeName(source).replace(/\.$/,'')+'|'+kind+'|'+target);
  if(rejected && normalizeName(value).replace(/[.!?。]$/u,'')===normalizeName(rejected).replace(/[.!?。]$/u,'')) return false;
  // Tajik shares alphabet and some names with Russian. Accept an identical
  // Cyrillic source only when the reviewed culinary dictionary confirms it.
  const allowIdentity=target==='tg'&&normalizeName(value)===normalizeName(source)&&normalizeName(knownText(source,target,kind))===normalizeName(source);
  if(!(kind==='names'?usableName(value,target,source,allowIdentity):validTranslation(value,limit,target,source,allowIdentity))
    || (target==='zh' && /\p{Script=Cyrillic}/u.test(value))) return false;
  if(target==='tg' && /(?:^|[^\p{L}])(?:приготовлен(?:ный|ная|ное|о)?|свеж(?:ий|ая|ие|их)|котлета говяжья|куриная лапша|жаркое по-домашнему|по будням)(?![\p{L}])/iu.test(value)) return false;
  if(target==='tg' && normalizeName(value)===normalizeName(source)) {
    const known=knownText(source,target,kind);
    if(known && normalizeName(known)!==normalizeName(source)) return false;
  }
  if(kind==='descriptions') {
    const known=knownText(source,target,kind);
    const parts=known.split(/[,、;]\s*/u).filter(Boolean);
    if(parts.length>=2 && normalizeName(value).replace(/[.!?。]$/u,'')!==normalizeName(known).replace(/[.!?。]$/u,'') &&
      parts.some(part=>normalizeName(part).replace(/[.!?。]$/u,'')===normalizeName(value).replace(/[.!?。]$/u,''))) return false;
    if(parts.length>=3 && String(source).split(/[,;]\s*/u).length>=3 &&
      value.split(/[,、;]\s*/u).length<parts.length-1 && value.length<known.length*.7) return false;
  }
  return true;
}
function menuFields(item) {
  const fields={names:{source:item.name,limit:240,kind:'names'},
    descriptions:{source:item.description||'',limit:1500,kind:'descriptions'}};
  const existing={names:item.names,descriptions:item.descriptions};
  for(const [index,marker] of (item.markers??[]).entries()) {
    fields['marker'+index]={source:marker.name,limit:120,kind:'marker'};
    existing['marker'+index]=marker.names;
  }
  return {fields,existing};
}
function mergeFields(item,translated) {
  return {...item,names:{...item.names,...translated.names},descriptions:{...item.descriptions,...translated.descriptions},
    ...(Array.isArray(item.markers)?{markers:item.markers.map((marker,index)=>({...marker,names:{...marker.names,...translated['marker'+index]}}))}:{})};
}
function withKnownContent(item) {
  const {fields,existing}=menuFields(item), translated={};
  for(const [field,{source,limit,kind}] of Object.entries(fields)) {
    if(!source) continue;
    for(const target of translationCodes) {
      if(translatedFieldUsable(existing[field]?.[target],limit,target,source,kind)) continue;
      const value=knownText(source,target,kind);
      if(value && translatedFieldUsable(value,limit,target,source,kind)) (translated[field]??={})[target]=value;
    }
  }
  return mergeFields(item,translated);
}
function localizeUnits(text,target) {
  const units={мл:'ml',л:'l',г:'g',кг:'kg',см:'cm',шт:'pcs'};
  const labels=target==='zh'?{мл:'毫升',л:'升',г:'克',кг:'千克',см:'厘米',шт:'份'}:target==='tg'?{мл:'мл',л:'л',г:'г',кг:'кг',см:'см',шт:'дона'}:target==='uz'?{...units,шт:'dona'}:target==='tr'?{...units,шт:'adet'}:target==='es'?{...units,шт:'ud.'}:units;
  return String(text).replace(/(\d\s*)(мл|кг|см|шт\.?|г|л)(?![\p{L}])/giu,(_,number,unit)=>number+(labels[unit.toLowerCase().replace(/\.$/,'')]??unit));
}
function validTranslation(value,limit,target,source,allowIdentity=false) {
  if(typeof value!=='string' || !value.trim() || value.length>limit ||
    /<\|[^>]*\|>|<\/?think>|MYMEMORY WARNING|QUOTA EXCEEDED/i.test(value)) return false;
  const withoutUnits=text=>String(text).replace(/\d+([.,]\d+)?\s*(?:ml|kg|cm|pcs|ud\.?|dona|adet|мл|кг|см|шт\.?|г|л|g|l|毫升|千克|厘米|克|升|份|дона)(?![\p{L}])/giu,'');
  const sourceWords=/\p{L}/u.test(withoutUnits(source)), valueWords=/\p{L}/u.test(withoutUnits(value));
  if(sourceWords&&!valueWords) return false;
  if(target==='zh' && sourceWords && !/\p{Script=Han}/u.test(value)) return false;
  if(target!=='tg' && target!=='zh' && /\p{Script=Cyrillic}/u.test(value)) return false;
  if(target==='tg' && sourceWords && /\p{Script=Cyrillic}/u.test(source) && !/\p{Script=Cyrillic}/u.test(value)) return false;
  if(normalizeName(value)===normalizeName(source) && sourceWords && /\p{Script=Cyrillic}/u.test(source) && !allowIdentity) return false;
  // Never silently change numbers (portions, weights or counts).
  const numbers=text=>(text.match(/\d+(?:[.,]\d+)?/g) ?? []).map(n=>n.replace(',','.')).sort().join('|');
  return numbers(value)===numbers(source);
}

// Translate independent sentences/list entries and persist each successful segment.
// A timeout or failure in one segment must not discard the rest of the work.
function descriptionParts(source) {
  const label=source.match(/^(?:состав|ингредиенты)\s*:\s*/iu);
  const body=label?source.slice(label[0].length):source;
  const entries=body.split(/(?<!\d),|,(?!\d)|;|\s+·\s+/u).map(x=>x.trim()).filter(Boolean);
  const compact=entries.length>=3&&entries.every(x=>x.split(/\s+/u).length<=6)&&!/[.!?]\s+\p{Lu}/u.test(body);
  if(label||compact) return {parts:entries,list:true,label:Boolean(label)};
  const parts=source.split(/(?<=[.!?])\s+(?=\p{Lu})|[\r\n]+/u).map(x=>x.trim()).filter(Boolean);
  return {parts:parts.length?parts:[source],list:false,label:false};
}
async function translateMenuFields(env,fields,existing={},targets=translationCodes,options={}) {
  const result=Object.fromEntries(Object.keys(fields).map(field=>[field,{}]));
  const bucket=env.BUCKET;
  const cacheKey=async(kind,target,source)=>'translation-shared/'+await hash(JSON.stringify([translationVersion,kind,target,source]));
  async function lookup(source,limit,kind,target,key) {
    const known=knownText(source,target,kind);
    if(known&&translatedFieldUsable(known,limit,target,source,kind)) return known;
    try {
      const cached=await read(bucket,key);
      if(translatedFieldUsable(cached?.value,limit,target,source,kind)) return cached.value;
    } catch {}
    return '';
  }
  for(const target of targets) {
    const groups=[],jobs=[];
    for(const [field,{source,limit,kind=field}] of Object.entries(fields)) {
      if(!source || translatedFieldUsable(existing[field]?.[target],limit,target,source,kind)) continue;
      const key=await cacheKey(kind,target,source);
      const known=await lookup(source,limit,kind,target,key);
      if(known) {result[field][target]=known;continue;}
      const shape=kind==='descriptions'?descriptionParts(source):{parts:[source],list:false,label:false};
      const group={field,source,limit,kind,key,...shape,values:[]};
      groups.push(group);
      for(const [index,part] of shape.parts.entries()) {
        const partKind=shape.list?'marker':kind;
        const partKey=await cacheKey(partKind,target,part);
        const value=await lookup(part,limit,partKind,target,partKey);
        group.values[index]=value;
        if(!value) jobs.push({group,index,source:part,limit,kind:partKind,cacheKey:partKey});
      }
    }
    // One bounded inference batch per queue visit, then yield to the other languages.
    // Completed parts are reused on the next visit, including after a restart.
    // Rotate through the unresolved parts so a persistently failing first
    // sentence cannot starve later sentences or ingredient labels.
    if(options.background&&jobs.length>2) {
      const shift=((options.attempt??0)*2)%jobs.length;
      jobs.push(...jobs.splice(0,shift));
    }
    const maxJobs=options.background?2:jobs.length;
    if(typeof env.LOCAL_TRANSLATE==='function') for(let offset=0;offset<maxJobs;offset+=2) try {
      const batch=jobs.slice(offset,Math.min(maxJobs,offset+2));
      if(!batch.length) break;
      const values=await env.LOCAL_TRANSLATE(batch.map(job=>job.source),target,options);
      if(!Array.isArray(values)) continue;
      for(const [index,job] of batch.entries()) {
        const value=typeof values[index]==='string'?localizeUnits(values[index].trim(),target):'';
        if(!translatedFieldUsable(value,job.limit,target,job.source,job.kind)) {
          if(options.background) console.warn('MenuCase: translation incomplete',target,job.kind,value?'rejected':'empty');
          continue;
        }
        job.group.values[job.index]=value;
        try {await write(bucket,job.cacheKey,{value});} catch {}
      }
    } catch(error) {if(options.background) console.warn('MenuCase: translation batch failed',target,error?.name??'Error');}
    for(const group of groups) {
      if(!group.values.length||!group.values.every(Boolean)) continue;
      const prefix=group.label?['Tarkibi: ','Ingredients: ','Таркиб: ','İçindekiler: ','配料：','Ingredientes: '][translationCodes.indexOf(target)]:'';
      const value=prefix+group.values.join(group.list?(target==='zh'?'、':', '):' ');
      if(!translatedFieldUsable(value,group.limit,target,group.source,group.kind)) continue;
      result[group.field][target]=value;
      try {await write(bucket,group.key,{value});} catch {}
    }
  }
  return result;
}

function translationStatus(item) {
  const {fields,existing}=menuFields(item);
  return Object.fromEntries(translationCodes.map(target=>[target,Object.values(fields).filter((field)=>field.source).length-Object.entries(fields).filter(([key,{source,limit,kind}])=>source&&translatedFieldUsable(existing[key]?.[target],limit,target,source,kind)).length]));
}
function menuItemView(source) {
  const item=withKnownContent(source);
  const {fields,existing}=menuFields(item);
  const clean={};
  for(const [key,{source,limit,kind}] of Object.entries(fields)) {
    clean[key]=Object.fromEntries(translationCodes.filter(code=>source&&translatedFieldUsable(existing[key]?.[code],limit,code,source,kind)).map(code=>[code,existing[key][code]]));
  }
  return {...item,names:clean.names,descriptions:clean.descriptions,markers:(item.markers??[]).map((marker,i)=>({...marker,names:clean['marker'+i]})),translationMissing:translationStatus(item)};
}
async function primeMenuTranslations(env,item) {
  const {fields,existing}=menuFields(item);
  const translated=await translateMenuFields({...env,LOCAL_TRANSLATE:undefined},fields,existing);
  return mergeFields(item,translated);
}

function missingMenuTranslations(item) {
  const {fields,existing}=menuFields(item);
  return Object.entries(fields).reduce((count,[field,{source,limit,kind}])=>count+
    (source?translationCodes.filter(code=>!translatedFieldUsable(existing[field]?.[code],limit,code,source,kind)).length:0),0);
}

async function repairMenuItem(env,slug,id,targets=translationCodes,options={}) {
  const bucket=env.BUCKET;
  const key='item/'+slug+'/'+id;
  const stored=await bucket.get(key);
  if(!stored) return null;
  const item=await stored.json();
  if(options.fingerprint && options.fingerprint!==await translationJobFingerprint(item)) return {stale:true};
  const before=missingMenuTranslations(item);
  const batchCount=1+Math.ceil((item.markers??[]).length/2);
  if(!before) return {item,added:0,remaining:0,batchCount};
  const {fields,existing}=menuFields(item);
  let selected=fields;
  if(Number.isInteger(options.batch)) {
    // Commit names/descriptions for every language before translating photo markers.
    const keys=options.batch===0?['descriptions','names']:
      ['marker'+(options.batch-1)*2,'marker'+((options.batch-1)*2+1)];
    selected=Object.fromEntries(keys.filter(key=>Object.hasOwn(fields,key)).map(key=>[key,fields[key]]));
  }
  const translated=await translateMenuFields(env,selected,existing,targets,options);
  const updated=mergeFields(item,translated);
  const remaining=missingMenuTranslations(updated);
  if(remaining===before) return {item,added:0,remaining,batchCount};
  const saved=await bucket.put(key,JSON.stringify(updated),{onlyIf:{etagMatches:stored.etag}});
  return saved ? {item:updated,added:before-remaining,remaining,batchCount} : {conflict:true};
}

// A durable queue: saving the dish does not wait for CPU inference.
const translationJobVersion=8;
const translationJobFingerprint=item=>hash(JSON.stringify([translationJobVersion,item.name,item.description??'',(item.markers??[]).map(marker=>marker.name)]));
async function queueMenuTranslation(bucket,slug,item,{priority=0}={}) {
  if(!missingMenuTranslations(item)) return false;
  const fingerprint=await translationJobFingerprint(item);
  const key='translation-job/'+slug+'/'+item.id+'/'+fingerprint;
  const job={slug,id:item.id,version:translationJobVersion,fingerprint,attempt:0,next:0,target:0,batch:0,priority,queuedAt:Date.now()};
  const created=await bucket.put(key,JSON.stringify(job),{onlyIf:{etagDoesNotMatch:'*'}});
  if(!created && priority>0) {
    const stored=await bucket.get(key);
    if(stored) {
      const current=await stored.json();
      const updated={...current,priority,queuedAt:Date.now(),next:0,attempt:0};
      await bucket.put(key,JSON.stringify(updated),{onlyIf:{etagMatches:stored.etag}});
    }
  }
  return true;
}

async function repairStoredContent(bucket,slug,item) {
  const key='item/'+slug+'/'+item.id;
  const stored=await bucket.get(key);
  if(!stored) return null;
  const current=await stored.json();
  const updated=withKnownContent(current);
  if(JSON.stringify(current)===JSON.stringify(updated)) return current;
  const saved=await bucket.put(key,JSON.stringify(updated),{onlyIf:{etagMatches:stored.etag}});
  return saved?updated:null;
}
// Revisit old items once on this release, including untranslated descriptions and ingredient markers.
async function reconcileMenuTranslations(env,{repairKnown=false}={}) {
  const bucket=env.BUCKET;
  for(const restaurant of await all(bucket,'restaurant/')) {
    if(!slugValid(restaurant.slug??'')) continue;
    for(const item of await menuItems(bucket,'item/'+restaurant.slug+'/')) {
      const updated=repairKnown?await repairStoredContent(bucket,restaurant.slug,item):item;
      if(updated) await queueMenuTranslation(bucket,restaurant.slug,updated);
    }
  }
}
async function migrateMenuContent(env) {
  const bucket=env.BUCKET;
  const marker='translation-migration/menu-content-v9';
  if(await bucket.get(marker)) return;
  await reconcileMenuTranslations(env,{repairKnown:true});
  await write(bucket,marker,{done:true});
}
async function processTranslationJob(env) {
  if(typeof env.LOCAL_TRANSLATE!=='function' || env.TRANSLATOR_READY?.()===false || env.TRANSLATOR_BUSY?.()===true) return false;
  const bucket=env.BUCKET;
  let cursor;
  const eligible=[];
  do {
    const page=await bucket.list({prefix:'translation-job/',cursor,limit:100});
    for(const {key} of page.objects) {
      const stored=await bucket.get(key);
      if(!stored) continue;
      const job=await stored.json();
      if(job.version!==translationJobVersion) {await bucket.delete(key);continue;}
      if(job.next>Date.now()) continue;
      eligible.push({key,stored,job});
    }
    cursor=page.truncated?page.cursor:undefined;
  } while(cursor);
  // Prioritize freshly saved dishes, then fairly rotate through outstanding jobs.
  eligible.sort((a,b)=>(b.job.priority??0)-(a.job.priority??0) ||
    (b.job.continuing??0)-(a.job.continuing??0) || (a.job.lastRun??0)-(b.job.lastRun??0) || (a.job.queuedAt??0)-(b.job.queuedAt??0));
  for(const {key,stored,job} of eligible) {
    if(!slugValid(job.slug) || !idValid(job.id) || !await read(bucket,'restaurant/'+job.slug)) {
      await bucket.delete(key);return true;
    }
    const target=translationCodes[job.target]??translationCodes[0];
    const result=await repairMenuItem(env,job.slug,job.id,[target],{batch:job.batch??0,attempt:job.attempt??0,background:true,fingerprint:job.fingerprint});
    if(!result || result.stale || result.remaining===0) {await bucket.delete(key);return true;}
    if(result.conflict) return true;
    const nextTarget=((job.target??0)+1)%translationCodes.length;
    let batch=(job.batch??0)+(nextTarget===0?1:0);
    let attempt=job.attempt??0;
    let next=0;
    if(batch>=result.batchCount) {
      batch=0;attempt++;
      next=Date.now()+15000*Math.min(attempt,4);
    }
    // Keep incomplete jobs durable, rather than losing them after three attempts.
    // Long backoff prevents a repeatedly rejected translation from blocking new dishes.
    if(attempt>=6) {attempt=0;next=Date.now()+300000;}
    const priority=next?0:(job.priority??0);
    await bucket.put(key,JSON.stringify({...job,target:nextTarget,batch,attempt,next,priority,continuing:next?0:(result.added>0?1:0),lastRun:Date.now()}),{onlyIf:{etagMatches:stored.etag}});
    return true;
  }
  return false;
}

async function menuItems(bucket,prefix) {
  return (await all(bucket,prefix)).sort((a,b)=>a.created-b.created);
}

const backgroundColors=["#800020", "#808080", "#F2C94C", "#A8D94F", "#77784B", "#C4C3A1", "#B9DFF2", "#A02070", "#7041A8", "#65AFE8", "#808000", "#343A40"];
const backgroundColorType="application/x-menucase-color";
function menuBackground(slug,uploaded) {
  return uploaded?.color || (uploaded && !Object.hasOwn(uploaded,'color') ? '/api/restaurants/'+slug+'/background?v='+encodeURIComponent(uploaded.etag ?? '') : '');
}
async function backgroundAsset(bucket,slug) {
  const object=await bucket.get('background/'+slug);
  if(object?.httpMetadata?.contentType===backgroundColorType) {
    const color=await new Response(object.body).text();
    return {color:backgroundColors.includes(color)?color:''};
  }
  return object;
}
const socialPlatforms={
  instagram:['instagram.com'],
  google:['google.com','google.ru','google.uz','goo.gl','g.page'],
  yandex:['yandex.ru','yandex.uz','yandex.com','yandex.kz','ya.ru','yandex.com.tr'],
  gis:['2gis.uz','2gis.ru','2gis.com','2gis.kz','2gis.ae','2gis.kg'],
  tripadvisor:['tripadvisor.com','tripadvisor.ru','tripadvisor.co.uk','tripadvisor.com.tr','tripadvisor.es']
};
function socialUrl(value,key) {
  if(typeof value!=='string'||value.length>2048) return null;
  const text=value.trim();
  if(!text) return '';
  try {
    const url=new URL(text);
    if(url.protocol!=='https:'||url.username||url.password||url.port) return null;
    if(!socialPlatforms[key].some(host=>url.hostname===host||url.hostname.endsWith('.'+host))) return null;
    return url.href.length<=2048?url.href:null;
  } catch {return null;}
}
function socialSettings(venue) {
  const stored=venue.socialLinks??{};
  return {reviewsEnabled:stored.reviewsEnabled===true,...Object.fromEntries(Object.keys(socialPlatforms).map(key=>{
    const entry=stored[key];
    return [key,{enabled:entry?.enabled===true,url:socialUrl(entry?.url??'',key)??''}];
  }))};
}
function publicSocialLinks(venue) {
  const settings=socialSettings(venue);
  return Object.fromEntries(Object.keys(socialPlatforms).flatMap(key=>{
    const {enabled,url}=settings[key];
    return enabled&&url&&(key==='instagram'||settings.reviewsEnabled)?[[key,url]]:[];
  }));
}
function menuLogo(slug,uploaded) {
  return uploaded ? '/api/restaurants/'+slug+'/logo' : '';
}

const monthValid = value => typeof value==='string' && /^[1-9][0-9]{3}-(0[1-9]|1[0-2])$/.test(value);
const noticeKey = slug => 'registration-notice/'+slug;

function registrationMessage(venue) {
  const contact=venue.registrationContact;
  return [
    'Новая регистрация · MenuCase',
    'Ресторан: '+venue.name,
    'Адрес меню: /r/'+venue.slug,
    ...(contact ? ['Фамилия: '+contact.lastName,'Имя: '+contact.firstName,'Телефон: '+contact.phone] : []),
    'Почта: '+(contact?.email ?? venue.registeredBy)
  ].join('\n');
}

const telegramIdValid = value => typeof value==='string' && /^[1-9][0-9]{0,15}$/.test(value);
const telegramLoginConfigured = env => Boolean(env.REGISTRATION_BOT_PUBLIC_KEY &&
  /^[A-Za-z0-9_]{5,32}$/.test(env.MENUCASE_TELEGRAM_BOT_USERNAME ?? ''));
const telegramLoginKey = id => 'telegram-login/'+id;

async function telegramLogin(request,url,env,action) {
  if (!telegramLoginConfigured(env)) return error('Вход через Telegram ещё не подключён.',503);
  if (request.method!=='POST') return error('Действие не поддерживается.',405);
  const bucket=env.BUCKET;
  if (action==='start') {
    const pending=cookieValue(request,'menucase_telegram_login');
    if (/^[a-f0-9]{32}\.[a-f0-9]{64}$/.test(pending ?? '')) {
      await bucket.delete(telegramLoginKey(pending.split('.')[0]));
    }
    const id=crypto.randomUUID().replaceAll('-','');
    const proof=random();
    await write(bucket,telegramLoginKey(id),{proof:await hash(proof),expires:Date.now()+300000});
    return Response.json({url:'https://t.me/'+env.MENUCASE_TELEGRAM_BOT_USERNAME+'?start=mc_'+id},{
      headers:{'Cache-Control':'no-store','Set-Cookie':cookie(url,'menucase_telegram_login',id+'.'+proof,300)}
    });
  }
  if (action!=='complete') return error('Действие не поддерживается.',405);
  const pending=cookieValue(request,'menucase_telegram_login');
  if (!/^[a-f0-9]{32}\.[a-f0-9]{64}$/.test(pending ?? '')) return json({status:'expired'});
  const [id,proof]=pending.split('.');
  const key=telegramLoginKey(id);
  const stored=await bucket.get(key);
  const login=stored && await stored.json();
  if (!login || login.expires<=Date.now() || login.proof!==await hash(proof) || (login.attempts ?? 0)>=5) {
    return json({status:'expired'});
  }
  const {code}=await request.json();
  if (!login.telegramId) return error('Бот ещё не получил запрос. Откройте подсказку «Бот ответил без кода?» и отправьте команду.');
  if (typeof code!=='string' || !/^[0-9]{6}$/.test(code)) return error('Введите шестизначный код из Telegram.');
  if (login.code!==code) {
    const result=await bucket.put(key,JSON.stringify({...login,attempts:(login.attempts ?? 0)+1}),
      {onlyIf:{etagMatches:stored.etag}});
    return result ? error('Неверный код. Проверьте сообщение в Telegram.') : error('Повторите ввод кода.',409);
  }
  const token=await hash('telegram-session:'+proof);
  await write(bucket,await sessionKey(token),{telegramId:login.telegramId,expires:Date.now()+43200000});
  await bucket.delete(key);
  const headers=new Headers({'Cache-Control':'no-store'});
  headers.append('Set-Cookie',cookie(url,'menu_session',token,43200));
  headers.append('Set-Cookie',cookie(url,'menucase_telegram_login','',0));
  return Response.json({status:'ok'},{headers});
}

const orderTypes=['delivery','pickup','preorder'];
const orderPayments=['cash','card'];
const orderStatuses=['new','preparing','ready','delivering','completed','cancelled'];
const orderLabels={new:'Новый',preparing:'Готовится',ready:'Готов',delivering:'В доставке',completed:'Выполнен',cancelled:'Отменён'};
const orderTypeLabels={delivery:'Доставка',pickup:'Самовывоз',preorder:'Предзаказ'};
const orderPrice=value=>{
  const raw=String(value??'').trim().replace(/\s*(?:сум(?:ов)?|so[‘’'ʻʼ]?m|uzs|сўм)\s*$/i,'').trim();
  if(!/^(?:\d+|\d{1,3}(?:[ \u00a0\u202f]\d{3})+)$/.test(raw)) return null;
  const n=Number(raw.replace(/\s/g,''));
  return Number.isSafeInteger(n)&&n>0&&n<=1000000000?n:null;
};
function pizzaSizes(value) {
  if(value===undefined||value===null) return {};
  if(typeof value!=='object'||Array.isArray(value)) return null;
  const out={};
  for(const [size,price] of Object.entries(value)){
    if(!['25','30','35'].includes(size)||!Number.isSafeInteger(price)||price<=0||price>1000000000)return null;
    out[size]=price;
  }
  return out;
}
const orderSettings=venue=>{
  const s=venue?.ordering??{};
  return {allowed:s.allowed===true,enabled:s.enabled===true,types:s.types??['pickup'],payments:s.payments??['cash'],
    minimum:s.minimum??0,deliveryFee:s.deliveryFee??0,opens:s.opens??'00:00',closes:s.closes??'00:00',
    prepMinutes:s.prepMinutes??30,stopList:s.stopList??[],chatId:s.chatId??'',chatTitle:s.chatTitle??''};
};
const orderTimeValid=s=>typeof s==='string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(s);
function orderOpen(settings,time=new Date()) {
  if(settings.opens===settings.closes) return true;
  const now=new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Tashkent',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(time);
  return settings.opens<settings.closes ? now>=settings.opens&&now<settings.closes : now>=settings.opens||now<settings.closes;
}
function publicOrdering(venue,env) {
  const s=orderSettings(venue);
  return {enabled:venue.enabled!==false&&s.allowed&&s.enabled,open:orderOpen(s),types:s.types,payments:s.payments,
    minimum:s.minimum,deliveryFee:s.deliveryFee,opens:s.opens,closes:s.closes,prepMinutes:s.prepMinutes,stopList:s.stopList,
    bot: /^[A-Za-z0-9_]{5,32}$/.test(env.MENUCASE_TELEGRAM_BOT_USERNAME??'')?env.MENUCASE_TELEGRAM_BOT_USERNAME:''};
}
const orderKey=(slug,id)=>'order/'+slug+'/'+id;
const orderIdValid=id=>typeof id==='string'&&/^[a-f0-9]{32}$/.test(id);
const orderTokenValid=token=>typeof token==='string'&&/^[a-f0-9]{64}$/.test(token);
const orderPublic=o=>({id:o.id,number:o.number,status:o.status,type:o.type,total:o.total,subtotal:o.subtotal,deliveryFee:o.deliveryFee,created:o.created,updated:o.updated});
const orderPrivate=o=>{const {proof,notice,...result}=o;return {...result,notification:notice?.status??'pending'};};
const orderNext=o=>o.status==='new'?['preparing','cancelled']:o.status==='preparing'?['ready','cancelled']:o.status==='ready'?(o.type==='delivery'?['delivering','cancelled']:['completed','cancelled']):o.status==='delivering'?['completed','cancelled']:[];
const orderText=(x,max)=>typeof x==='string'&&x.trim().length<=max&&!/[\u0000-\u0008\u000b-\u001f\u007f]/.test(x)?x.trim():null;
async function orderBody(request) {
  const limit=16000;
  if(Number(request.headers.get('Content-Length'))>limit) return null;
  const raw=await request.text();
  if(encoder.encode(raw).length>limit) return null;
  const body=JSON.parse(raw);
  return body&&typeof body==='object'&&!Array.isArray(body)?body:null;
}
async function publicOrder(request,env,slug,id) {
  const bucket=env.BUCKET;
  if(request.method==='GET'&&orderIdValid(id)) {
    const proof=request.headers.get('Authorization')?.replace(/^Bearer /,'');
    if(!orderTokenValid(proof)) return error('Заказ не найден.',404);
    const o=await read(bucket,orderKey(slug,id));
    return o&&o.proof===await hash(proof)?json({order:orderPublic(o)}):error('Заказ не найден.',404);
  }
  if(request.method!=='POST'||id) return error('Действие не поддерживается.',405);
  const body=await orderBody(request);
  if(!body||!orderIdValid(body.id)||!orderTokenValid(body.token)) return error('Некорректный заказ.');
  const key=orderKey(slug,body.id),proof=await hash(body.token);
  const previous=await read(bucket,key);
  if(previous) return previous.proof===proof?json({order:orderPublic(previous)}):error('Заказ уже существует.',409);
  const venue=await read(bucket,'restaurant/'+slug);
  if(!venue) return error('Ресторан не найден.',404);
  const s=publicOrdering(venue,env);
  if(!s.enabled||!s.open) return error('Ресторан сейчас не принимает заказы.',409);
  const name=orderText(body.name,80),phone=orderText(body.phone,30)?.replace(/[\s()-]/g,'');
  const address=orderText(body.address??'',250),comment=orderText(body.comment??'',500),time=orderText(body.time??'',5);
  if(!name||!phone||!/^\+[1-9]\d{7,14}$/.test(phone)||address===null||comment===null||time===null||
      (time&&!orderTimeValid(time))||!s.types.includes(body.type)||!s.payments.includes(body.payment)||
      (body.type==='delivery'&&!address)) return error('Проверьте контакты и способ получения заказа.');
  if(!Array.isArray(body.lines)||!body.lines.length||body.lines.length>40) return error('Корзина пуста или слишком велика.');
  const lines=[],seen=new Set();
  for(const line of body.lines) {
    if(!line||!idValid(line.id??'')||(line.size!==undefined&&!['25','30','35'].includes(line.size))||seen.has(line.id+':'+(line.size??''))||!Number.isInteger(line.quantity)||line.quantity<1||line.quantity>99) return error('Проверьте количество блюд.');
    seen.add(line.id+':'+(line.size??''));
    const item=await read(bucket,'item/'+slug+'/'+line.id);
    const sizes=pizzaSizes(item?.sizes)??{};
    const price=Object.keys(sizes).length?(Object.hasOwn(sizes,line.size)?sizes[line.size]:null):(line.size===undefined?orderPrice(item?.price):null);
    if(!item||item.category==='other'||!categoryEnabled(venue,item.category)||price===null||s.stopList.includes(line.id)) return error('Позиция больше недоступна. Обновите меню.',409);
    if(line.price!==price) return error('Цена изменилась. Обновите меню.',409);
    const note=orderText(line.comment??'',200);
    if(note===null) return error('Слишком длинный комментарий.');
    lines.push({id:item.id,name:item.name+(line.size?' ('+line.size+' см)':''),...(line.size?{size:line.size}:{}),quantity:line.quantity,price,comment:note,total:price*line.quantity});
  }
  const subtotal=lines.reduce((sum,line)=>sum+line.total,0);
  if(subtotal<s.minimum) return error('Минимальная сумма заказа: '+s.minimum+' сум.');
  const deliveryFee=body.type==='delivery'?s.deliveryFee:0;
  if(body.total!==subtotal+deliveryFee) return error('Стоимость заказа изменилась. Обновите меню.',409);
  // Limit repeated uncompleted submissions for a phone, without requiring an account.
  const recent=(await all(bucket,'order/'+slug+'/')).filter(o=>o.phone===phone&&o.created>Date.now()-600000&&!['completed','cancelled'].includes(o.status));
  if(recent.length>=5) return error('Слишком много новых заказов. Свяжитесь с рестораном.',429);
  const now=Date.now(),order={id:body.id,number:body.id.slice(0,8).toUpperCase(),slug,proof,name,phone,address:body.type==='delivery'?address:'',
    comment,time,type:body.type,payment:body.payment,lines,subtotal,deliveryFee,total:subtotal+deliveryFee,
    status:'new',created:now,updated:now,history:[{status:'new',at:now}],notice:{status:'pending'}};
  const created=await bucket.put(key,JSON.stringify(order),{onlyIf:{etagDoesNotMatch:'*'}});
  if(!created) {
    const existing=await read(bucket,key);
    return existing?.proof===proof?json({order:orderPublic(existing)}):error('Заказ уже существует.',409);
  }
  return json({order:orderPublic(order)},201);
}
async function updateOrder(bucket,slug,id,status,actor) {
  if(!orderIdValid(id)||!orderStatuses.includes(status)) return error('Некорректное действие.');
  const key=orderKey(slug,id),stored=await bucket.get(key),o=stored&&await stored.json();
  if(!o) return error('Заказ не найден.',404);
  if(o.status===status) return json({order:orderPrivate(o)});
  if(!orderNext(o).includes(status)) return error('Статус уже изменился. Обновите заказы.',409);
  const at=Date.now(),changed={...o,status,updated:at,history:[...o.history,{status,at,actor}]};
  const saved=await bucket.put(key,JSON.stringify(changed),{onlyIf:{etagMatches:stored.etag}});
  return saved?json({order:orderPrivate(changed)}):error('Заказ изменился. Повторите действие.',409);
}
async function manageOrders(request,env,venue,owner,identity,action,id) {
  const bucket=env.BUCKET,slug=venue.slug,key='restaurant/'+slug,method=request.method;
  if(action==='orders') {
    if(method==='GET') {
      const orders=await all(bucket,'order/'+slug+'/');
      orders.sort((a,b)=>b.created-a.created);
      const active=orders.filter(o=>!['completed','cancelled'].includes(o.status));
      const closed=orders.filter(o=>['completed','cancelled'].includes(o.status));
      return json({orders:[...active,...closed.slice(0,200)].map(orderPrivate),stats:{total:orders.length,new:orders.filter(o=>o.status==='new').length,
        active:active.length,completed:orders.filter(o=>o.status==='completed').length,turnover:orders.filter(o=>o.status==='completed').reduce((n,o)=>n+o.total,0)}});
    }
    if(method==='POST'&&id) {
      const body=await orderBody(request);
      return body?updateOrder(bucket,slug,id,body.status,identity):error('Некорректный запрос.');
    }
  }
  if(action==='ordering') {
    if(method==='GET') {
      const settings=orderSettings(venue);
      if(!owner&&!settings.allowed) return json({settings:{allowed:false,enabled:false}});
      return json({settings,botConfigured:telegramLoginConfigured(env),bot:env.MENUCASE_TELEGRAM_BOT_USERNAME??''});
    }
    if(method==='POST') {
      const body=await orderBody(request);
      if(!body) return error('Некорректный запрос.');
      const stored=await bucket.get(key),current=stored&&await stored.json();
      if(!current||(!owner&&!current.admins?.includes(identity))) return error('Нет доступа.',403);
      const settings=orderSettings(current);
      if(!owner&&!settings.allowed) return error('Системный администратор ещё не разрешил онлайн-заказы.',403);
      if(body.action==='permission') {
        if(!owner||typeof body.allowed!=='boolean') return error('Нет доступа.',403);
        settings.allowed=body.allowed;
        if(!settings.allowed) settings.enabled=false;
      } else if(body.action==='toggle') {
        if(typeof body.enabled!=='boolean') return error('Укажите состояние заказов.');
        if(body.enabled&&!settings.allowed) return error('Системный администратор ещё не разрешил онлайн-заказы.',403);
        settings.enabled=body.enabled;
      } else if(body.action==='disconnect') {
        settings.chatId='';settings.chatTitle='';delete current.orderLink;
      } else if(body.action==='link') {
        if(!telegramLoginConfigured(env)) return error('Telegram-бот не настроен.',503);
        const token=random().slice(0,32);
        current.orderLink={proof:await hash(token),expires:Date.now()+600000,identity};
        const result=await bucket.put(key,JSON.stringify(current),{onlyIf:{etagMatches:stored.etag}});
        return result?json({url:'https://t.me/'+env.MENUCASE_TELEGRAM_BOT_USERNAME+'?start=ordlink_'+token,code:'ordlink_'+token}):error('Настройки изменились.',409);
      } else {
        const validList=(a,choices)=>Array.isArray(a)&&a.length>0&&a.length<=choices.length&&new Set(a).size===a.length&&a.every(x=>choices.includes(x));
        if(typeof body.enabled!=='boolean'||!validList(body.types,orderTypes)||!validList(body.payments,orderPayments)||
           ![body.minimum,body.deliveryFee].every(n=>Number.isInteger(n)&&n>=0&&n<=1000000000)||
           !Number.isInteger(body.prepMinutes)||body.prepMinutes<1||body.prepMinutes>300||
           !orderTimeValid(body.opens)||!orderTimeValid(body.closes)||!Array.isArray(body.stopList)||body.stopList.length>2000||
           body.stopList.some(id=>!idValid(id))) return error('Проверьте настройки заказов.');
        if(body.enabled&&!settings.allowed) return error('Системный администратор ещё не разрешил онлайн-заказы.',403);
        Object.assign(settings,{enabled:body.enabled,types:body.types,payments:body.payments,minimum:body.minimum,deliveryFee:body.deliveryFee,
          prepMinutes:body.prepMinutes,opens:body.opens,closes:body.closes,stopList:[...new Set(body.stopList)]});
      }
      const changed=await bucket.put(key,JSON.stringify({...current,ordering:settings}),{onlyIf:{etagMatches:stored.etag}});
      return changed?json({settings}):error('Настройки изменились. Обновите страницу.',409);
    }
  }
  return error('Действие не поддерживается.',405);
}
const orderBotChatValid=id=>typeof id==='string'&&/^-?[1-9][0-9]{0,15}$/.test(id);
function orderNotice(venue,o) {
  const money=n=>n.toLocaleString('ru-RU')+' сум';
  const lines=o.lines.map(l=>l.name+' × '+l.quantity+' — '+money(l.total)+(l.comment?' ('+l.comment+')':''));
  const heading=['НОВЫЙ ЗАКАЗ №'+o.number,venue.name,'Статус: '+orderLabels[o.status],o.name+' · '+o.phone,
    orderTypeLabels[o.type]+' · '+(o.time||'как можно скорее'),...(o.address?['Адрес: '+o.address]:[]),
    'Оплата: '+(o.payment==='cash'?'наличными':'картой при получении'),...(o.comment?['Комментарий: '+o.comment]:[])].join('\n');
  // Telegram limits messages to 4096 characters; retain total and link to full order.
  const text=heading+'\n\n'+lines.join('\n');
  return text.slice(0,3400)+(text.length>3400?'\n… Остальные позиции в кабинете':'')+'\n\nИтого: '+money(o.total);
}
async function ordersBot(body,env) {
  const bucket=env.BUCKET;
  if(body.action==='order-link') {
    if(!/^ordlink_[a-f0-9]{32}$/.test(body.code??'')||!orderBotChatValid(body.chatId)||!telegramIdValid(body.telegramId)) return error('Некорректный запрос.');
    const proof=await hash(body.code.slice(8));
    for(const venue of await all(bucket,'restaurant/')) {
      if(venue.orderLink?.proof!==proof||venue.orderLink.expires<Date.now()) continue;
      const key='restaurant/'+venue.slug,stored=await bucket.get(key),current=stored&&await stored.json();
      if(current?.orderLink?.proof!==proof||current.orderLink.expires<Date.now()) return error('Ссылка истекла.',410);
      const linkIdentity=current.orderLink.identity;
      if(!current.admins?.includes(linkIdentity)&&linkIdentity!=='telegram:'+env.OWNER_TELEGRAM_ID?.trim()&&linkIdentity!==ownerAddress(env)) return error('Доступ отозван.',403);
      if(linkIdentity.startsWith('telegram:')&&linkIdentity!=='telegram:'+body.telegramId) return error('Используйте свой Telegram-аккаунт.',403);
      current.ordering={...orderSettings(current),chatId:body.chatId,chatTitle:orderText(body.chatTitle,100)||body.chatId};
      delete current.orderLink;
      const saved=await bucket.put(key,JSON.stringify(current),{onlyIf:{etagMatches:stored.etag}});
      return saved?json({name:current.name}):error('Настройки изменились.',409);
    }
    return error('Ссылка истекла.',410);
  }
  if(body.action==='order-menu') {
    if(!slugValid(body.slug??'')) return error('Ресторан не найден.',404);
    const venue=await read(bucket,'restaurant/'+body.slug);
    return venue&&venue.enabled!==false?json({name:venue.name,ordering:publicOrdering(venue,env).enabled}):error('Ресторан не найден.',404);
  }
  if(body.action==='order-poll') {
    // Look only at restaurants with a connected notification chat.
    const venues=(await all(bucket,'restaurant/')).filter(v=>orderSettings(v).chatId);
    for(const venue of venues) {
      const s=orderSettings(venue);
      const orders=await all(bucket,'order/'+venue.slug+'/');
      for(const o of orders.sort((a,b)=>a.created-b.created)) {
        if(o.notice?.status==='sent'||o.notice?.until>Date.now()||['completed','cancelled'].includes(o.status)) continue;
        const key=orderKey(venue.slug,o.id),stored=await bucket.get(key),latest=stored&&await stored.json();
        if(!latest||latest.notice?.status==='sent'||latest.notice?.until>Date.now()||['completed','cancelled'].includes(latest.status)) continue;
        const lease=random();
        const claimed=await bucket.put(key,JSON.stringify({...latest,notice:{status:'sending',lease,until:Date.now()+120000}}),{onlyIf:{etagMatches:stored.etag}});
        if(claimed) return json({notice:{slug:venue.slug,id:o.id,lease,chatId:s.chatId,text:orderNotice(venue,latest),actions:orderNext(latest)}});
      }
    }
    return json({notice:null});
  }
  if(body.action==='order-ack') {
    if(!slugValid(body.slug??'')||!orderIdValid(body.id)||!['sent','failed'].includes(body.status)) return error('Некорректный запрос.');
    const key=orderKey(body.slug,body.id),stored=await bucket.get(key),o=stored&&await stored.json();
    if(!o?.notice?.lease||o.notice.lease!==body.lease) return error('Уведомление уже обработано.',409);
    if(o.notice.status===body.status) return json({ok:true});
    if(o.notice.status!=='sending') return error('Уведомление уже обработано.',409);
    const saved=await bucket.put(key,JSON.stringify({...o,notice:{status:body.status,lease:body.lease,until:Date.now()+60000}}),{onlyIf:{etagMatches:stored.etag}});
    return saved?json({ok:true}):error('Уведомление изменилось.',409);
  }
  if(body.action==='order-status') {
    if(!orderBotChatValid(body.chatId)||!telegramIdValid(body.telegramId)||!orderIdValid(body.id)) return error('Некорректный запрос.');
    for(const venue of await all(bucket,'restaurant/')) {
      if(orderSettings(venue).chatId!==body.chatId) continue;
      if(!await bucket.get(orderKey(venue.slug,body.id))) continue;
      const result=await updateOrder(bucket,venue.slug,body.id,body.status,'telegram:'+body.telegramId);
      if(!result.ok && result.status!==409) return result;
      const order=result.ok?(await result.json()).order:await read(bucket,orderKey(venue.slug,body.id));
      if(!order) return error('Заказ не найден.',404);
      return json({status:order.status,actions:orderNext(order),number:order.number,slug:venue.slug,changed:result.ok});
    }
    return error('Нет доступа к заказу.',403);
  }
  return error('Неизвестное действие.');
}

async function registrationBot(request,env) {
  if (request.method!=='POST') return error('Действие не поддерживается.',405);
  const publicKey=env.REGISTRATION_BOT_PUBLIC_KEY?.trim();
  const chatId=env.TELEGRAM_ADMIN_CHAT_ID?.trim();
  if (!publicKey) return error('Публичный ключ Telegram-бота не настроен.',503);
  const timestamp=request.headers.get('X-MenuCase-Time') ?? '';
  const signature=request.headers.get('X-MenuCase-Signature') ?? '';
  const length=Number(request.headers.get('Content-Length'));
  if (!/^[0-9]{10}$/.test(timestamp) || Math.abs(Date.now()/1000-Number(timestamp))>60 ||
      !/^[A-Za-z0-9+/]{86}==$/.test(signature) || length<2 || length>8192) return error('Доступ запрещён.',403);
  const raw=await request.text();
  if (encoder.encode(raw).length!==length) return error('Некорректный запрос.');
  const decode=value=>Uint8Array.from(atob(value),character=>character.charCodeAt(0));
  const key=await crypto.subtle.importKey('raw',decode(publicKey),'Ed25519',false,['verify']);
  const valid=await crypto.subtle.verify('Ed25519',key,decode(signature),
    encoder.encode('MenuCase registration v1\n'+timestamp+'\n'+raw));
  if (!valid) return error('Доступ запрещён.',403);
  const body=JSON.parse(raw);
  const bucket=env.BUCKET;

  if(typeof body.action==='string' && body.action.startsWith('order-')) return ordersBot(body,env);

  // The owner notification chat is optional for login; it is required only
  // when delivering restaurant-registration notifications.
  if (body.action!=='login' && !chatId) return error('Чат уведомлений ещё не подключён.',503);

  if (body.action==='login') {
    if (typeof body.id!=='string' || !/^[a-f0-9]{32}$/.test(body.id) || !telegramIdValid(body.telegramId)) {
      return error('Некорректный запрос.');
    }
    const id=telegramLoginKey(body.id);
    const stored=await bucket.get(id);
    const login=stored && await stored.json();
    if (!login || login.expires<=Date.now()) return error('Ссылка для входа истекла.',410);
    if ((login.attempts ?? 0)>=5) return error('Запросите новый код.',410);
    if (login.telegramId) return login.telegramId===body.telegramId ? json({code:login.code}) : error('Запрос уже связан с другим аккаунтом.',409);
    const entropy=crypto.getRandomValues(new Uint32Array(1))[0];
    const code=String(Math.floor(entropy*1000000/4294967296)).padStart(6,'0');
    const result=await bucket.put(id,JSON.stringify({...login,telegramId:body.telegramId,code}),{onlyIf:{etagMatches:stored.etag}});
    return result ? json({code}) : error('Повторите команду /start.',409);
  }

  if (body.action==='ack') {
    if (!slugValid(body.slug ?? '') || !['sent','failed'].includes(body.status)) return error('Некорректный запрос.');
    const id=noticeKey(body.slug);
    const stored=await bucket.get(id);
    const state=stored && await stored.json();
    if (!state?.lease || state.lease!==body.lease) return error('Заявка уже обработана.',409);
    if (state.status===body.status) return json({status:state.status});
    if (state.status!=='sending') return error('Заявка уже обработана.',409);
    const result=await bucket.put(id,JSON.stringify({
      status:body.status,lease:body.lease,until:Date.now()+60000
    }),{onlyIf:{etagMatches:stored.etag}});
    return result ? json({status:body.status}) : error('Заявка уже обработана.',409);
  }

  if (body.action!=='poll' || (body.cursor!=null && typeof body.cursor!=='string')) return error('Некорректный запрос.');
  const page=await bucket.list({prefix:'restaurant/',limit:16,cursor:body.cursor ?? undefined});
  for (const {key:recordKey} of page.objects) {
    const venue=await read(bucket,recordKey);
    if (!venue?.registeredBy) continue;
    const id=noticeKey(venue.slug);
    const stored=await bucket.get(id);
    const state=stored && await stored.json();
    if (state?.status==='sent' || state?.until>Date.now()) continue;
    const lease=random();
    const onlyIf=stored ? {etagMatches:stored.etag} : {etagDoesNotMatch:'*'};
    const claimed=await bucket.put(id,JSON.stringify({status:'sending',lease,until:Date.now()+120000}),{onlyIf});
    if (claimed) return json({notice:{slug:venue.slug,lease,chatId,text:registrationMessage(venue)},cursor:body.cursor ?? null});
  }
  return json({notice:null,cursor:page.truncated ? page.cursor : null});
}

async function billing(request,bucket,slug,month) {
  if (!monthValid(month)) return error('Укажите месяц.',400);
  const key='billing/'+slug+'/'+month;
  const stored=await bucket.get(key);
  if (request.method==='GET') return json({days:stored ? await stored.json() : [],revision:stored?.etag ?? null});
  if (request.method!=='PUT') return error('Действие не поддерживается.',405);
  const {days,revision}=await request.json();
  const [year,monthNumber]=month.split('-').map(Number);
  const count=new Date(Date.UTC(year,monthNumber,0)).getUTCDate();
  if (!Array.isArray(days) || days.length>count || days.some(day=>!Number.isInteger(day) || day<1 || day>count)) return error('Проверьте отмеченные дни.');
  if (revision!==(stored?.etag ?? null)) return error('Календарь уже изменился. Откройте его заново.',409);
  const paid=[...new Set(days)].sort((a,b)=>a-b);
  const onlyIf=stored ? {etagMatches:stored.etag} : {etagDoesNotMatch:'*'};
  const result=await bucket.put(key,JSON.stringify(paid),{onlyIf});
  return result ? json({days:paid,revision:result.etag}) : error('Календарь уже изменился. Откройте его заново.',409);
}

// Read-only TG Studio Hub integration. Returns aggregate counts, never identities or restaurant names.
async function hubMetrics(request,url,env) {
  if(request.method!=='GET')return error('Method not allowed',405);
  const secret=String(env.HUB_METRICS_TOKEN||'');
  if(secret.length<32)return error('Integration not configured',503);
  if(await hash(request.headers.get('Authorization')||'')!==await hash('Bearer '+secret))return error('Unauthorized',401);
  const from=url.searchParams.get('from'),to=url.searchParams.get('to');
  const validDate=s=>typeof s==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s))&&new Date(s).toISOString().slice(0,10)===s;
  if(!validDate(from)||!validDate(to)||from>to||(Date.parse(to)-Date.parse(from))>31*86400000)return error('Invalid period',400);
  const day=s=>typeof s==='string'&&Number.isFinite(Date.parse(s))?new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Tashkent',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(s)):null;
  const inRange=s=>{const d=day(s);return d!==null&&d>=from&&d<=to};
  const entries=(await all(env.BUCKET,'restaurant/')).filter(v=>v.registeredBy);
  const registered=entries.filter(v=>inRange(v.hubRegisteredAt));
  const approved=entries.filter(v=>inRange(v.hubApprovedAt));
  const sources={};
  for(const v of registered){const label=['Google','Instagram','Telegram','Yandex','Direct','QR / referral','Other','Unknown'].includes(v.hubSource)?v.hubSource:'Unknown';sources[label]=(sources[label]||0)+1;}
  return json({from,to,registrations:registered.length,approved:approved.length,activeTotal:entries.filter(v=>v.enabled!==false).length,pendingTotal:entries.filter(v=>v.enabled===false).length,unknownRegistrationDate:entries.filter(v=>!day(v.hubRegisteredAt)).length,sources});
}

async function api(request, url, env, sections) {
  const bucket = env.BUCKET;
  const parts = url.pathname.split('/').slice(2);
  const [route, slug, action, id] = parts;
  const method = request.method;
  if (url.pathname==='/api/hub/metrics') return hubMetrics(request,url,env);
  if (url.pathname==='/api/registration-bot') return registrationBot(request,env);
  const validVenue=slugValid(slug ?? '');
  const prefix='item/'+slug+'/';
  if (method !== 'GET' && request.headers.get('Origin') !== url.origin) return error('Запрос отклонён.',403);
  if (route==='telegram-login') return telegramLogin(request,url,env,slug);
  if (route==='orders' && validVenue) return publicOrder(request,env,slug,action);
  if (route === 'restaurants' && method === 'GET') {
    const restaurant = validVenue && await read(bucket,'restaurant/'+slug);
    if (!restaurant || restaurant.enabled===false) return error('Меню ресторана временно недоступно.',404);
    if(action==='ordering') return json({ordering:publicOrdering(restaurant,env)});
    if (action === 'background') {
      const object=await bucket.get('background/'+slug);
      return object && object.httpMetadata.contentType!==backgroundColorType ? new Response(object.body,{headers:{'Content-Type':object.httpMetadata.contentType,'Cache-Control':'no-cache','X-Content-Type-Options':'nosniff'}}) : error('Фон не найден.',404);
    }
    if (action === 'logo') {
      const object = await bucket.get('logo/'+slug);
      return object ? new Response(object.body,{headers:{'Content-Type':object.httpMetadata.contentType,'Cache-Control':'no-cache','X-Content-Type-Options':'nosniff'}}) : error('Логотип не найден.',404);
    }
    if (action === 'category-photo') {
      if(!menuCategories.includes(id ?? '')) return error('Категория не найдена.',404);
      if(!categoryEnabled(restaurant,id)) return error('Фото категории не найдено.',404);
      const object=await bucket.get('category-photo/'+slug+'/'+id);
      return object ? new Response(object.body,{headers:{'Content-Type':object.httpMetadata.contentType,'Cache-Control':'no-cache'}}) : error('Фото категории не найдено.',404);
    }
    if (action === 'photo' && idValid(id ?? '')) {
      const object = await bucket.get('photo/'+slug+'/'+id);
      return object ? new Response(object.body,{headers:{'Content-Type':object.httpMetadata.contentType,'Cache-Control':'no-cache','X-Content-Type-Options':'nosniff'}}) : error('Фото не найдено.',404);
    }
    const items = (await menuItems(bucket,prefix)).filter(item=>categoryEnabled(restaurant,item.category)).map(menuItemView);
    const categoryPhotos={};
    for (const category of menuCategories) {
      if (categoryEnabled(restaurant,category)&&await bucket.get('category-photo/'+slug+'/'+category)) categoryPhotos[category]='/api/restaurants/'+slug+'/category-photo/'+category;
    }
    const logo = await (bucket.head ? bucket.head('logo/'+slug) : bucket.get('logo/'+slug));
    return json({restaurant:{name:restaurant.name,slug,logo:menuLogo(slug,logo),background:menuBackground(slug,await backgroundAsset(bucket,slug)),socialLinks:publicSocialLinks(restaurant),ordering:publicOrdering(restaurant,env),categoryVisibility:categoryVisibility(restaurant),businessLunchHours:categoryEnabled(restaurant,'business-lunch')?lunchHours(restaurant):null},items,categoryPhotos});
  }
  const token = cookieValue(request,'menu_session');
  const session = token && /^[a-f0-9]{64}$/.test(token) && await read(bucket,await sessionKey(token));
  const active=session?.expires>Date.now() ? session : null;
  const email=gmail(active?.email);
  const telegramId=telegramIdValid(active?.telegramId) ? active.telegramId : '';
  const identity=telegramId ? 'telegram:'+telegramId : email;
  const owner=Boolean(
    (email && email===ownerAddress(env) && active.address?.trim().toLowerCase()===String(env.OWNER_GMAIL ?? '').trim().toLowerCase()) ||
    (telegramId && telegramId===env.OWNER_TELEGRAM_ID?.trim())
  );
  const canManageVenue = venue => Boolean(venue && (owner || (Array.isArray(venue.admins) && venue.admins.includes(identity))));
  if (route === 'logout' && method === 'POST') {
    if (session) await bucket.delete(await sessionKey(token));
    return new Response('{}',{headers:{'Set-Cookie':cookie(url,'menu_session','',0),'Content-Type':'application/json'}});
  }
  if (route === 'me' && method === 'GET') {
    const signed = Boolean(identity);
    const restaurants = signed ? (await all(bucket,'restaurant/')).filter(canManageVenue) : [];
    return json({email,verifiedEmail:email ? (active.address || email) : '',telegramId,telegramConfigured:telegramLoginConfigured(env),owner,role:owner?'system_admin':restaurants.length?'restaurant_admin':'guest',configured:googleConfigured(env),restaurants:restaurants.map(r=>owner?{...r,orderLink:undefined,ordering:orderSettings(r)}:{name:r.name,slug:r.slug,enabled:r.enabled!==false})});
  }
  if (!identity) return error('Войдите через Google или Telegram.',401);
  if(route==='order-stats'&&method==='GET') {
    if(!owner) return error('Требуется доступ владельца платформы.',403);
    const orders=await all(bucket,'order/');
    return json({total:orders.length,new:orders.filter(o=>o.status==='new').length,
      completed:orders.filter(o=>o.status==='completed').length,
      turnover:orders.filter(o=>o.status==='completed').reduce((n,o)=>n+o.total,0)});
  }
  if (route==='register' && method==='POST') {
    const body=await request.json();
    const name=String(body.name ?? '').trim();
    const slug=String(body.slug ?? '').trim().toLowerCase();
    if (!name || name.length>100) return error('Укажите название до 100 символов.');
    if (!slugValid(slug)) return error('Адрес должен содержать строчные латинские буквы, цифры и дефисы.');
    const firstName=typeof body.firstName==='string' ? body.firstName.trim() : '';
    const lastName=typeof body.lastName==='string' ? body.lastName.trim() : '';
    const validName=value=>value.length<=60 && /\p{L}/u.test(value) && !/[\p{Cc}\p{Cf}]/u.test(value);
    if (!validName(firstName) || !validName(lastName)) return error('Укажите имя и фамилию до 60 символов.');
    const phone=typeof body.phone==='string' ? body.phone.trim() : '';
    if (!/^\+998[0-9]{9}$/.test(phone)) return error('Укажите 9 цифр номера после +998.');
    const contactEmail=email ? (active.address || email) : gmail(body.email) && body.email.trim().toLowerCase();
    if (!contactEmail) return error('Укажите контактный адрес @gmail.com.');
    const registrationContact={firstName,lastName,phone,email:contactEmail};
    const hubSource=['Google','Instagram','Telegram','Yandex','Direct','QR / referral','Other','Unknown'].includes(body.hubSource)?body.hubSource:'Unknown';
    const venue=await createRestaurant(bucket,slug,{name,admins:[identity],enabled:false,registeredBy:identity,registrationContact,hubRegisteredAt:new Date().toISOString(),hubSource});
    if (!venue) return error('Не удалось подобрать адрес. Уточните название ресторана.',409);
    return json({restaurant:{name,slug:venue.slug,enabled:false}},201);
  }
  if (route==='billing' && validVenue) {
    if (!owner && method!=='GET') return error('Отмечать оплату может только системный администратор.',403);
    const venue=await read(bucket,'restaurant/'+slug);
    if (!canManageVenue(venue)) return error('Нет доступа к этому ресторану.',403);
    if (!venue) return error('Ресторан не найден.',404);
    return billing(request,bucket,slug,action);
  }
  if (route === 'admin' && method === 'POST') {
    if (!owner) return error('Требуется доступ владельца платформы.',403);
    const body = await request.json();
    const key = 'restaurant/'+body.slug;
    if (!slugValid(body.slug ?? '')) return error('Адрес ресторана должен содержать латинские буквы, цифры и дефисы.');
    if (body.action==='delete') {
      const current=await bucket.get(key);
      if (!current) return error('Ресторан не найден.',404);
      const venue=await current.json();
      if (body.confirmName!==venue.name || body.confirmSlug!==venue.slug)
        return error('Для удаления подтвердите точное название и адрес ресторана.',400);
      // Delete associated content first; leave restaurant record if cleanup fails,
      // so an interrupted operation can be retried by the system administrator.
      for (const prefix of ['item/'+body.slug+'/','photo/'+body.slug+'/','category-photo/'+body.slug+'/','billing/'+body.slug+'/','translation/'+body.slug+'/','translation-job/'+body.slug+'/','order/'+body.slug+'/']) {
        let cursor;
        do {
          const page=await bucket.list({prefix,limit:1000,cursor});
          for(const object of page.objects) await bucket.delete(object.key);
          cursor=page.truncated ? page.cursor : undefined;
        } while(cursor);
      }
      for(const objectKey of ['logo/'+body.slug,'background/'+body.slug,noticeKey(body.slug)])
        await bucket.delete(objectKey);
      await bucket.delete(key);
      return json({ok:true});
    }
    if (body.action==='status' || body.action==='notify') {
      const current=await bucket.get(key);
      if (!current) return error('Ресторан не найден.',404);
      const venue=await current.json();
      if (body.action==='notify') {
        if (!venue.registeredBy) return error('Этот ресторан создан вручную.',400);
        const notice=await bucket.get(noticeKey(venue.slug));
        const state=notice && await notice.json();
        if (state?.status==='sent') return json({status:'sent'});
        if (state?.status==='sending' && state.until>Date.now()) return json({status:'sending'});
        if (state) {
          const updated=await bucket.put(noticeKey(venue.slug),JSON.stringify({status:'pending'}),
            {onlyIf:{etagMatches:notice.etag}});
          if (!updated) return error('Статус уведомления изменился. Проверьте его ещё раз.',409);
        }
        return json({status:env.REGISTRATION_BOT_PUBLIC_KEY ? 'queued' : 'pending'});
      }
      if (typeof body.enabled!=='boolean') return error('Укажите состояние ресторана.');
      const updated=await bucket.put(key,JSON.stringify({...venue,enabled:body.enabled,...(venue.registeredBy&&body.enabled&&!venue.hubApprovedAt?{hubApprovedAt:new Date().toISOString()}:{})}),{onlyIf:{etagMatches:current.etag}});
      return updated ? json({enabled:body.enabled}) : error('Состояние изменилось. Обновите страницу.',409);
    }
    const admin=body.action==='revoke' && /^telegram:[1-9][0-9]{0,15}$/.test(body.email ?? '') ? body.email : gmail(body.email);
    if (!admin) return error('Укажите адрес @gmail.com.');
    if (body.action === 'create') {
      const name = String(body.name ?? '').trim();
      if (!name || name.length > 100) return error('Укажите название до 100 символов.');
      const venue=await createRestaurant(bucket,body.slug,{name,admins:[admin]});
      return venue ? json({ok:true,restaurant:{name,slug:venue.slug}},201) : error('Не удалось подобрать адрес. Уточните название ресторана.',409);
    }
    if (!['grant','revoke'].includes(body.action)) return error('Неизвестное действие.');
    const current = await bucket.get(key);
    if (!current) return error('Ресторан не найден.',404);
    const record = await current.json();
    const currentAdmins=Array.isArray(record.admins) ? record.admins : [];
    record.admins = body.action === 'grant' ? [...new Set([...currentAdmins,admin])] : currentAdmins.filter(entry=>entry!==admin);
    const updated = await bucket.put(key,JSON.stringify(record),{onlyIf:{etagMatches:current.etag}});
    return updated ? json({ok:true}) : error('Доступы уже изменились. Повторите действие.',409);
  }
  if (route !== 'manage' || !validVenue) return error('Страница не найдена.',404);
  const venue = await read(bucket,'restaurant/'+slug);
  if (!canManageVenue(venue)) return error('Нет доступа к этому ресторану.',403);
  if (['orders','ordering'].includes(action)) return manageOrders(request,env,venue,owner,identity,action,id);
  if(action==='social-links') {
    if(method==='GET') return json({socialLinks:socialSettings(venue)});
    if(method!=='POST') return error('Действие не поддерживается.',405);
    let body;
    try {body=await orderBody(request);} catch {return error('Некорректный запрос.');}
    if(!body||typeof body.reviewsEnabled!=='boolean') return error('Некорректные настройки ссылок.');
    const next={reviewsEnabled:body.reviewsEnabled};
    for(const key of Object.keys(socialPlatforms)) {
      const entry=body[key],url=socialUrl(entry?.url,key);
      if(typeof entry?.enabled!=='boolean'||url===null) return error('Укажите корректную HTTPS-ссылку соответствующей платформы.');
      next[key]={enabled:entry.enabled,url};
    }
    const key='restaurant/'+slug,stored=await bucket.get(key),current=stored&&await stored.json();
    if(!canManageVenue(current)) return error('Нет доступа к этому ресторану.',403);
    const saved=await bucket.put(key,JSON.stringify({...current,socialLinks:next}),{onlyIf:{etagMatches:stored.etag}});
    return saved?json({socialLinks:next}):error('Настройки изменились. Повторите действие.',409);
  }
  if(action==='category-visibility') {
    if(method==='GET') return json({categoryVisibility:categoryVisibility(venue)});
    if(method!=='POST') return error('Действие не поддерживается.',405);
    let body;
    try {body=await orderBody(request);} catch {return error('Некорректный запрос.');}
    if(!body||!menuCategories.includes(body.category)||typeof body.enabled!=='boolean') return error('Укажите категорию и её состояние.');
    const key='restaurant/'+slug,stored=await bucket.get(key),current=stored&&await stored.json();
    if(!canManageVenue(current)) return error('Нет доступа к этому ресторану.',403);
    const next={...categoryVisibility(current),[body.category]:body.enabled};
    const saved=await bucket.put(key,JSON.stringify({...current,categoryVisibility:next}),{onlyIf:{etagMatches:stored.etag}});
    return saved?json({categoryVisibility:next}):error('Настройки изменились. Повторите действие.',409);
  }
  if(action==='business-lunch-hours') {
    if(method==='GET') return json({businessLunchHours:lunchHours(venue)});
    if(method!=='POST') return error('Действие не поддерживается.',405);
    let body;
    try {body=await orderBody(request);} catch {return error('Некорректный запрос.');}
    if(!body||!Object.hasOwn(body,'hours')||(body.hours!==null&&!validLunchHours(body.hours))) return error('Укажите дни и корректное время начала и окончания.');
    const key='restaurant/'+slug,stored=await bucket.get(key),current=stored&&await stored.json();
    if(!canManageVenue(current)) return error('Нет доступа к этому ресторану.',403);
    const hours=body.hours===null?null:{days:body.hours.days,from:body.hours.from,to:body.hours.to};
    const saved=await bucket.put(key,JSON.stringify({...current,businessLunchHours:hours}),{onlyIf:{etagMatches:stored.etag}});
    return saved?json({businessLunchHours:hours}):error('Настройки изменились. Повторите действие.',409);
  }
  if(action==='import-menu'&&method==='POST') {
    // Validate the complete import before writing anything. Never overwrite existing menu entries.
    const length=Number(request.headers.get('Content-Length'));
    if(length>300000) return error('Файл слишком большой.',413);
    const raw=await request.text();
    if(encoder.encode(raw).length>300000) return error('Файл слишком большой.',413);
    const body=JSON.parse(raw);
    if(!Array.isArray(body.items)||body.items.length<1||body.items.length>300) return error('Загрузите от 1 до 300 позиций.');
    const identity=item=>JSON.stringify([item.category,item.section??'',String(item.name??'').normalize('NFC').trim().toLocaleLowerCase('ru').replace(/ё/g,'е').replace(/\s+/g,' ')]);
    const incoming=[],duplicates=new Set();
    for(const [index,row] of body.items.entries()) {
      const name=typeof row?.name==='string'?row.name.trim():'';
      const description=typeof row?.description==='string'?row.description.trim():'';
      const category=row?.category,section=row?.section??'',amount=row?.price;
      if(!name||name.length>100||description.length>500||!Object.hasOwn(sections,category)||
         typeof section!=='string'||(section&&!sections[category].has(section))||
         !Number.isSafeInteger(amount)||amount<=0||amount>1000000000) return error('Проверьте строку '+(index+1)+': название, подкатегорию и цену.');
      const sizes=pizzaSizes(row.sizes);
      if(!sizes||(Object.keys(sizes).length&&section!=='pizza'))return error('Проверьте размеры пиццы в строке '+(index+1)+'.');
      const nutrition={};
      if(row.nutrition!==undefined){
        if(!row.nutrition||typeof row.nutrition!=='object'||Array.isArray(row.nutrition))return error('Проверьте КБЖУ в строке '+(index+1)+'.');
        for(const [key,value] of Object.entries(row.nutrition)){
          if(!['calories','protein','fat','carbs'].includes(key)||typeof value!=='number'||!Number.isFinite(value)||value<0||value>(key==='calories'?1000:100))return error('Проверьте КБЖУ в строке '+(index+1)+'.');
          nutrition[key]=value;
        }
      }
      const entry={name,category,section,description,price:String(Object.keys(sizes).length?Math.min(...Object.values(sizes)):amount)+' сум',
        ...(Object.keys(sizes).length?{sizes}:{}),...(Object.keys(nutrition).length?{nutrition}: {})};
      const ident=identity(entry);
      if(duplicates.has(ident)) return error('Повторяющееся название в одной подкатегории: '+name);
      duplicates.add(ident);incoming.push(entry);
    }
    const existing=new Map((await menuItems(bucket,prefix)).map(item=>[identity(item),item]));
    const created=[],skipped=[],conflicts=[];
    for(const [index,entry] of incoming.entries()) {
      const ident=identity(entry),old=existing.get(ident);
      if(old) {
        (orderPrice(old.price)===orderPrice(entry.price)&&JSON.stringify(old.sizes??{})===JSON.stringify(entry.sizes??{})?skipped:conflicts).push(entry.name);
        continue;
      }
      const digest=await hash('menu-import:'+slug+':'+ident);
      const id=[digest.slice(0,8),digest.slice(8,12),'4'+digest.slice(13,16),'a'+digest.slice(17,20),digest.slice(20,32)].join('-');
      const item=await primeMenuTranslations(env,withKnownContent({...entry,id,names:{},descriptions:{},markers:[],photoId:'',photo:'',created:Date.now()+index}));
      const saved=await bucket.put(prefix+id,JSON.stringify(item),{onlyIf:{etagDoesNotMatch:'*'}});
      if(!saved) {skipped.push(entry.name);continue;}
      created.push(item);
      try {await queueMenuTranslation(bucket,slug,item,{priority:1});}
      catch(issue) {console.warn('MenuCase: translation enqueue failed',issue.code||issue.name);}
    }
    return json({created:created.length,skipped,conflicts},201);
  }
  if (method==='GET' && (action==='logo' || action==='photo' && idValid(id ?? ''))) {
    const asset=await bucket.get(action==='logo' ? 'logo/'+slug : 'photo/'+slug+'/'+id);
    return asset ? new Response(asset.body,{headers:{'Content-Type':asset.httpMetadata.contentType,'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}}) : error('Изображение не найдено.',404);
  }
  if (action==='background') {
    const key='background/'+slug;
    if(method==='GET') {
      const object=await bucket.get(key);
      return object && object.httpMetadata.contentType!==backgroundColorType ? new Response(object.body,{headers:{'Content-Type':object.httpMetadata.contentType,'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}}) : error('Фон не найден.',404);
    }
    if(method==='POST') {
      if(request.headers.get('Content-Type')?.includes('application/json')) {
        let data;
        try {data=await orderBody(request);} catch {return error('Некорректный запрос.');}
        if(!backgroundColors.includes(data?.color)) return error('Выберите фон из палитры.');
        await bucket.put(key,data.color,{httpMetadata:{contentType:backgroundColorType}});
        return json({background:data.color});
      }
      const maxSize=4*1024*1024;
      if(Number(request.headers.get('Content-Length'))>maxSize+4096) return error('Выберите фон до 4 МБ.',413);
      let file;
      try {file=(await request.formData()).get('background');} catch {return error('Не удалось прочитать изображение.');}
      if(!(file instanceof File)||!file.size) return error('Выберите изображение.');
      if(file.size>maxSize) return error('Выберите фон до 4 МБ.',413);
      const type=await photoInfo(file);
      if(!type) return error('Загрузите JPG, PNG или WebP.');
      const saved=await bucket.put(key,file.stream(),{httpMetadata:{contentType:type}});
      return json({background:menuBackground(slug,saved)});
    }
    if(method==='DELETE') {await bucket.delete(key);return json({ok:true});}
    return error('Действие не поддерживается.',405);
  }
  if (method === 'POST' && action === 'logo') {
    const maxSize = 2097152;
    if (Number(request.headers.get('Content-Length')) > maxSize+4096) return error('Логотип должен весить до 2 МБ.',413);
    const file = (await request.formData()).get('logo');
    if (!(file instanceof File) || !file.size) return error('Выберите файл логотипа.');
    if (file.size > maxSize) return error('Логотип должен весить до 2 МБ.',413);
    const type = await photoInfo(file);
    if (!type) return error('Загрузите логотип в JPG, PNG или WebP.');
    await bucket.put('logo/'+slug,file.stream(),{httpMetadata:{contentType:type}});
    return json({logo:'/api/restaurants/'+slug+'/logo'});
  }
  if (method === 'DELETE' && action === 'logo') {
    await bucket.delete('logo/'+slug);
    return json({ok:true});
  }
  if (action==='category-photo') {
    if(!menuCategories.includes(id ?? '')) return error('Категория не найдена.',404);
    const imageKey='category-photo/'+slug+'/'+id;
    if (method==='GET') {
      const object=await bucket.get(imageKey);
      return object?new Response(object.body,{headers:{'Content-Type':object.httpMetadata.contentType,'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}}):error('Фото категории не найдено.',404);
    }
    if (method==='POST') {
      if(Number(request.headers.get('Content-Length'))>4194304+4096) return error('Выберите фото до 4 МБ.',413);
      let file;
      try {file=(await request.formData()).get('photo');} catch {return error('Не удалось прочитать фотографию. Выберите файл ещё раз.');}
      if (!(file instanceof File) || !file.size) return error('Выберите фотографию.');
      if (file.size>4194304) return error('Выберите фото до 4 МБ.',413);
      const type=await photoInfo(file);
      if (!type) return error('Загрузите JPG, PNG или WebP.');
      await bucket.put(imageKey,file.stream(),{httpMetadata:{contentType:type}});
      return json({photo:'/api/restaurants/'+slug+'/category-photo/'+id});
    }
    if (method==='DELETE') {await bucket.delete(imageKey);return json({ok:true});}
    return error('Действие не поддерживается.',405);
  }
  if (method === 'GET') {
    if (action==='appearance') {
      const logo=await (bucket.head ? bucket.head('logo/'+slug) : bucket.get('logo/'+slug));
      return json({restaurant:{logo:menuLogo(slug,logo),background:menuBackground(slug,await backgroundAsset(bucket,slug)),socialLinks:socialSettings(venue)}});
    }
    return json({items:(await menuItems(bucket,prefix)).map(menuItemView),categoryVisibility:categoryVisibility(venue),businessLunchHours:lunchHours(venue)});
  }
  const existingId=idValid(action ?? '');
  if (method==='POST' && action==='translate') {
    const body=await request.json();
    if(body.target!=null && !translationCodes.includes(body.target)) return error('Выберите язык.');
    const targets=body.target?[body.target]:translationCodes;
    if (typeof body.text==='string') {
      const source=body.text.trim();
      if (!source || source.length>500) return error('Введите текст до 500 символов.');
      const {descriptions}=await translateMenuFields(env,{descriptions:{source,limit:1500}},{},targets);
      return json({descriptions,failed:targets.filter(code=>!descriptions[code])});
    }
    const name=typeof body.name==='string' ? body.name.trim() : '';
    const description=typeof body.description==='string' ? body.description.trim() : '';
    if(!name || name.length>100 || description.length>500) return error('Проверьте название и описание.');
    const translated=await translateMenuFields(env,{
      names:{source:name,limit:240}, descriptions:{source:description,limit:1500}
    },{},targets);
    return json({...translated,preparing:env.TRANSLATOR_READY?.()===false,busy:env.TRANSLATOR_BUSY?.()===true});
  }
  if (method==='POST' && action==='translate-menu') {
    const items=await menuItems(bucket,prefix);
    let queued=0;
    let repaired=0;
    for(const item of items) {
      const updated=await repairStoredContent(bucket,slug,item);
      if(!updated) continue;
      if(JSON.stringify(item)!==JSON.stringify(updated)) repaired++;
      if(await queueMenuTranslation(bucket,slug,updated,{priority:1})) queued++;
    }
    return json({queued,repaired,preparing:env.TRANSLATOR_READY?.()===false});
  }
  if (method==='POST' && action==='translate-missing') {
    const body=await request.json();
    if(!idValid(body.id ?? '')) return error('Позиция не найдена.',404);
    if(body.target!=null && !translationCodes.includes(body.target)) return error('Выберите язык.');
    const result=await repairMenuItem(env,slug,body.id,body.target?[body.target]:translationCodes);
    if(!result) return error('Позиция не найдена.',404);
    if(result.conflict) return error('Позиция изменилась. Повторите перевод.',409);
    return json(result);
  }
  if (method === 'POST' && (action === 'new' || existingId)) {
    if (Number(request.headers.get('Content-Length')) > 4400000) return error('Фото должно весить до 4 МБ.',413);
    const form = await request.formData();
    const name = String(form.get('name') ?? '').trim();
    const description = String(form.get('description') ?? '').trim();
    const names={};
    let parsedNames;
    try {parsedNames=JSON.parse(String(form.get('names') ?? '{}'));} catch {return error('Проверьте переводы названий.');}
    if (!parsedNames || typeof parsedNames!=='object' || Array.isArray(parsedNames)) return error('Проверьте переводы названий.');
    for (const [code,value] of Object.entries(parsedNames)) {
      if (!translationCodes.includes(code) || typeof value!=='string' || value.length>240) return error('Проверьте переводы названий.');
      names[code]=value.trim();
    }
    const descriptions={};
    for (const code of Object.keys(JSON.parse(String(form.get('descriptions') ?? '{}')))) {
      const value=JSON.parse(String(form.get('descriptions') ?? '{}'))[code];
      if (typeof value!=='string' || value.length>1500 || !translationCodes.includes(code)) return error('Проверьте переводы описаний.');
      descriptions[code]=value.trim();
    }
    const category = form.get('category');
    if (!menuCategories.includes(category)) return error('Выберите категорию.');
    const section = form.get('section') ?? '';
    if (section && !sections[category].has(section)) return error('Выберите подкатегорию выбранной категории.');
    let price = String(form.get('price') ?? '').trim();
    const markers = JSON.parse(String(form.get('markers') ?? '[]'));
    if (!Array.isArray(markers) || markers.length > 12 || markers.some(marker =>
      !marker || typeof marker.name !== 'string' || !marker.name.trim() || marker.name.length > 60 ||
      !Number.isFinite(marker.x) || marker.x < 0 || marker.x > 100 ||
      !Number.isFinite(marker.y) || marker.y < 0 || marker.y > 100
    )) return error('Проверьте названия и расположение ингредиентов.');
    if (!name || name.length > 100 || description.length > 500 || !menuCategories.includes(category) || !price || price.length > 32) return error('Проверьте поля меню.');
    const itemId = action === 'new' ? crypto.randomUUID() : action;
    const key=prefix+itemId;
    const stored=action==='new' ? null : await bucket.get(key);
    const previous=stored ? await stored.json() : null;
    if (action !== 'new' && !previous) return error('Позиция не найдена.',404);
    let sizes;
    try {sizes=pizzaSizes(form.has('sizes')?JSON.parse(String(form.get('sizes'))):previous?.sizes);}catch{return error('Проверьте размеры пиццы.');}
    if(!sizes)return error('Проверьте размеры пиццы.');
    if(section!=='pizza')sizes={};
    if(Object.keys(sizes).length)price=String(Math.min(...Object.values(sizes)))+' сум';
    const nutrition={...previous?.nutrition};
    for (const [nutrient,limit] of Object.entries({calories:1000,protein:100,fat:100,carbs:100})) {
      const raw=form.get('nutrition-'+nutrient);
      if (raw===null) continue;
      if (typeof raw!=='string') return error('Проверьте значения КБЖУ на 100 г.');
      const value=raw.trim();
      if (!value) {
        delete nutrition[nutrient];
        continue;
      }
      const amount=Number(value.replace(',','.'));
      if (!/^[0-9]{1,4}([.,][0-9]{1,2})?$/.test(value) || amount>limit) {
        return error('Укажите на 100 г от 0 до 1000 ккал и от 0 до 100 г для белков, жиров и углеводов.');
      }
      nutrition[nutrient]=amount;
    }
    const file = form.get('photo');
    const removePhoto=form.get('remove-photo')==='1';
    let photoId = removePhoto?'':(previous?.photoId ?? '');
    if (file instanceof File && file.size) {
      if (file.size > 4194304) return error('Фото должно весить до 4 МБ.',413);
      const type = await photoInfo(file);
      if (!type) return error('Загрузите фото в JPG, PNG или WebP.');
      photoId = crypto.randomUUID();
      await bucket.put('photo/'+slug+'/'+photoId,file.stream(),{httpMetadata:{contentType:type}});
    }
    // Old translations cease to apply when the Russian source changes.
    // Retain explicitly edited translations and background results for unchanged fields.
    if(previous) {
      for(const [current,old,map,oldMap] of [
        [name,previous.name,names,previous.names],
        [description,previous.description ?? '',descriptions,previous.descriptions]
      ]) {
        for(const code of translationCodes) {
          if(current!==old && map[code]===oldMap?.[code]) delete map[code];
          else if(current===old && !map[code]?.trim() && oldMap?.[code]?.trim()) map[code]=oldMap[code];
        }
      }
    }
    for(const marker of markers) {
      const old=(previous?.markers??[]).find(entry=>entry.name===marker.name);
      const saved={};
      for(const code of translationCodes) {
        const value=old?.names?.[code];
        if(translatedFieldUsable(value,120,code,marker.name,'marker')) saved[code]=value;
      }
      marker.names=saved;
    }
    if(!description) for(const code of translationCodes) delete descriptions[code];
    const item = await primeMenuTranslations(env,withKnownContent({id:itemId,name,names,description,descriptions,category,price,markers,photoId,created:previous?.created ?? Date.now(),photo:photoId ? '/api/restaurants/'+slug+'/photo/'+photoId : (removePhoto?'':(previous?.photo ?? ''))}));
    if (Object.keys(nutrition).length) item.nutrition=nutrition;
    if (Object.keys(sizes).length) item.sizes=sizes;
    if (section) item.section=section;
    try {
      await bucket.put(key,JSON.stringify(item));
    } catch (issue) {
      if (photoId && photoId !== previous?.photoId) await bucket.delete('photo/'+slug+'/'+photoId);
      throw issue;
    }
    if (previous?.photoId && previous.photoId !== photoId) await bucket.delete('photo/'+slug+'/'+previous.photoId);
    let translationQueued=false;
    try {translationQueued=await queueMenuTranslation(bucket,slug,item,{priority:1});}
    catch(issue) {console.warn('MenuCase: translation enqueue failed',issue.code||issue.name);}
    return json({item:menuItemView(item),translationQueued,translationPending:missingMenuTranslations(item)>0},201);
  }
  if (method === 'DELETE' && existingId) {
    const key=prefix+action;
    const stored=await bucket.get(key);
    const item=stored ? await stored.json() : null;
    await bucket.delete(key);
    if (item?.photoId) await bucket.delete('photo/'+slug+'/'+item.photoId);
    return json({ok:true});
  }
  return error('Действие не поддерживается.',405);
}

export function app(assets,sectionIds) {
  const groups=Array.isArray(sectionIds)?{food:sectionIds,drinks:[],alcohol:[]}:sectionIds;
  const sections=Object.fromEntries(menuCategories.map(group=>[group,new Set(groups?.[group]??[])]));
  return {migrateMenuContent:env=>migrateMenuContent(env),reconcileMenuTranslations:env=>reconcileMenuTranslations(env),processTranslationJob:env=>processTranslationJob(env),async fetch(request,env) {
    const url = new URL(request.url);
    try {
      if (url.pathname.startsWith('/api/')) return await api(request,url,env,sections);
      if (request.method === 'GET' && ['/auth/google','/auth/google/callback'].includes(url.pathname)) return await google(request,url,env);
      const menuPage = /^\/r\/[a-z0-9-]+(?:\/dish\/[a-f0-9-]+)?\/?$/;
      const legalPage = /^\/(privacy|terms)\/?$/.exec(url.pathname);
      const key = legalPage ? '/'+legalPage[1]+'.html' : ['/', '/admin', '/admin/'].includes(url.pathname) || menuPage.test(url.pathname) ? '/index.html' : url.pathname;
      if (!Object.hasOwn(assets,key)) return new Response('Страница не найдена.',{status:404});
      const asset = assets[key];
      const body = asset.base64 ? Uint8Array.from(atob(asset.base64), char => char.charCodeAt(0)) : asset.body;
      return new Response(body,{headers:{
        'Content-Type':asset.type,
        'Cache-Control':key === '/index.html' ? 'no-store' : 'no-cache',
        'X-Content-Type-Options':'nosniff',
        'Referrer-Policy':'same-origin'
      }});
    } catch (issue) {
      if (issue instanceof SyntaxError) return error('Некорректный запрос.');
      console.error(issue.name);
      return error('Ошибка сервера. Повторите попытку.',500);
    }
  }};
}


