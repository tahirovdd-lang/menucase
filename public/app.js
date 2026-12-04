import {languages,nutritionLabels,sectionTranslations,sectionCategories} from './languages.js';
import {flags} from './flags.js';
import {qrMatrix} from './qr-encoder.js';

const $ = selector => document.querySelector(selector);
const controls = $('#controls');
const status = $('#status');
const [,route,segment,,restaurantDish] = location.pathname.split('/');
const slug = route === 'r' ? segment : '';
const dishId = slug ? restaurantDish : '';
const adminPage=route==='admin';
const menuUrl = slug ? '/r/'+slug : '/';
const categories = {food:true,drinks:true,alcohol:true};
const sectionsFor=group=>sectionCategories[group]??[];
const selector = $('#language');
const languageKey = 'na-stole-language';
let languageCode = 'ru';
try {
  const stored = localStorage.getItem(languageKey);
  if (Object.hasOwn(languages,stored)) languageCode = stored;
} catch {}
const t = key => languages[languageCode].strings[key];
const sectionName=section=>sectionTranslations[languageCode]?.[section] ?? sectionTranslations.ru[section];
const regions={en:'gb',ar:'sa',ja:'jp',ko:'kr',zh:'cn',hi:'in',uk:'ua',kk:'kz',ky:'kg',tg:'tj'};
const regionFor = code => regions[code] ?? code;
for (const [code,language] of Object.entries(languages)) {
  const option = document.createElement('option');
  option.value = code;
  option.lang = code;
  option.dir = language.direction;
  option.textContent = language.name;
  selector.append(option);
}
const menuParams=new URLSearchParams(location.search);
const requestedSection=menuParams.get('section');
let items=[];
const selectedCategory=menuParams.get('category');
const inferredCategory=Object.keys(categories).find(group=>sectionsFor(group).includes(requestedSection));
let category=Object.hasOwn(categories,selectedCategory) ? selectedCategory : (inferredCategory??'food');
let selectedSection=sectionsFor(category).includes(requestedSection) ? requestedSection : null;
let index = 0;
let me;
let restaurant;
let categoryPhotos={};
const dishName=item=>item?.names?.[languageCode]?.trim() || item?.name || '';
const dishDescription=item=>item?.descriptions?.[languageCode]?.trim() || item?.description || '';
const ingredientName=marker=>marker?.names?.[languageCode]?.trim() || marker?.name || '';

function element(tag,text,className) {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  if (className) node.className = className;
  return node;
}
function button(label,run,style) {
  const node = element('button',label,style);
  node.type = 'button';
  node.onclick = () => attempt(run);
  return node;
}
function link(label,url) {
  const node = element('a',label);
  node.href = url;
  return node;
}
async function request(path, options) {
  const response = await fetch(path,options);
  const contentType=response.headers.get('content-type') || '';
  const body=await response.text();
  let data;
  if (contentType.toLowerCase().includes('application/json')) {
    try { data=JSON.parse(body); }
    catch { throw new Error('Сервер вернул повреждённый JSON (HTTP '+response.status+'). Повторите запрос или проверьте консоль BotHost.'); }
  } else {
    const preview=body.replace(/<[^>]*>/g,' ').replace(/\s+/g,' ').trim().slice(0,120);
    throw new Error('Сервер вернул не JSON (HTTP '+response.status+'). '+(preview || 'Проверьте консоль BotHost.'));
  }
  if (!response.ok) throw new Error(data?.error || 'Запрос не выполнен (HTTP '+response.status+').');
  return data;
}
async function attempt(run) {
  status.textContent = '';
  try { await run(); }
  catch (error) { status.textContent = error.message; }
}
const visibleItems = () => items.filter(item=>item.category===category &&
  (!selectedSection || item.section===selectedSection));
function updateSelection() {
  const list = visibleItems();
  [...$('#rail').children].forEach((node,i) => {
    const offset = i-index;
    node.style.setProperty('--offset',offset);
    node.style.setProperty('--distance',Math.abs(offset));
    node.style.setProperty('--opacity',offset===0?1:Math.abs(offset)===1?.62:0);
    node.toggleAttribute('inert',Math.abs(offset)>1);
    node.style.zIndex = String(list.length-Math.abs(offset));
    node.tabIndex = Math.abs(offset)>1 ? -1 : 0;
    if (i===index) node.setAttribute('aria-current','true');
    else node.removeAttribute('aria-current');
  });
  const item = list[index];
  $('#previous').hidden = index===0;
  $('#next').hidden = index>=list.length-1;
  const details = $('#details');
  details.replaceChildren(element('h2',item ? dishName(item) : t('empty')));
  if (item) details.append(element('p',dishDescription(item)),element('span',item.price,'price'));
}
function categoryUrl(group,section) {
  const params=new URLSearchParams();
  if(group!=='food' || !section) params.set('category',group);
  if(section && sectionsFor(group).includes(section)) params.set('section',section);
  return menuUrl+'?'+params;
}

function draw() {
  const filters=$('#filters');
  filters.replaceChildren(...Object.keys(categories).map(key=>{
    const filter=button(t(key),()=>{
      if (key===category) return;
      category=key;
      selectedSection=null;
      index=0;
      history.replaceState(null,'',categoryUrl(key));
      draw();
      filters.querySelector('[aria-pressed=true]').focus({preventScroll:true});
    });
    filter.setAttribute('aria-pressed',String(key===category));
    filter.className='featured-category';
    filter.replaceChildren(element('span',t(key),'featured-category-label'));
    const preview=categoryPhotos[key] || items.find(item=>item.category===key && item.photo)?.photo;
    if (preview) {
      const circle=element('span','','featured-category-circle');
      const photo=element('img');
      photo.src=preview;
      photo.alt='';
      photo.onerror=()=>circle.remove();
      circle.append(photo);
      filter.append(circle);
    }
    return filter;
  }));
  const subcategories=$('#subcategories');
  const sections=sectionsFor(category).filter(section=>items.some(item=>item.category===category && item.section===section));
  subcategories.hidden=!sections.length;
  subcategories.replaceChildren(...sections.map(section=>{
    const filter=button(sectionName(section),()=>{
      selectedSection=section===selectedSection ? null : section;
      index=0;
      history.replaceState(null,'',categoryUrl(category,selectedSection));
      draw();
      subcategories.children[sections.indexOf(section)]?.focus({preventScroll:true});
    });
    filter.setAttribute('aria-pressed',String(selectedSection===section));
    return filter;
  }));
  const visible=visibleItems();
  $('.stage').hidden=!visible.length;
  $('#rail').replaceChildren(...visible.map(item=>{
    const card = link('',menuUrl+'/dish/'+item.id);
    card.className='card';
    card.setAttribute('aria-label',t('open')+' '+dishName(item));
    const visual=element('div','','card-visual');
    visual.append(element('span',dishName(item)));
    if (item.photo) {
      const image = element('img');
      image.alt = '';
      image.onerror = () => image.remove();
      image.src = item.photo;
      visual.prepend(image);
    }
    card.append(visual);
    card.addEventListener('click',event=>{
      if (event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || swiped) return;
      visual.style.viewTransitionName='dish-photo';
    });
    return card;
  }));
  updateSelection();
}
function step(delta) {
  index = Math.max(0,Math.min(visibleItems().length-1,index+delta));
  updateSelection();
}
$('#previous').onclick = ()=>step(-1);
$('#next').onclick = ()=>step(1);
let swipe;
let swiped=false;
$('.stage').addEventListener('pointerdown',event=>{
  if (!event.isPrimary || event.button!==0 || event.target.closest('.step')) return;
  swiped=false;
  swipe={id:event.pointerId,x:event.clientX,y:event.clientY};
});
$('.stage').addEventListener('pointercancel',()=>swipe=null);
window.addEventListener('pointerup',event=>{
  if (!swipe || swipe.id!==event.pointerId) return;
  const dx=event.clientX-swipe.x;
  const dy=event.clientY-swipe.y;
  if (Math.abs(dx)>48 && Math.abs(dx)>Math.abs(dy)*1.3) {
    swiped=true;
    step(dx<0?1:-1);
    setTimeout(()=>swiped=false,160);
  }
  swipe=null;
});
$('.stage').addEventListener('click',event=>{if (swiped && event.target.closest('a')) event.preventDefault();});

function addIngredientMarkers(frame,crop,markers) {
  const svg = tag => document.createElementNS('http://www.w3.org/2000/svg',tag);
  const overlay=svg('svg');
  overlay.classList.add('ingredient-guides');
  overlay.setAttribute('aria-hidden','true');

  const left=element('div','','ingredient-edge ingredient-edge-left');
  const right=element('div','','ingredient-edge ingredient-edge-right');
  left.setAttribute('aria-hidden','true');
  right.setAttribute('aria-hidden','true');
  const byX=[...markers].sort((a,b)=>a.x-b.x);
  const split=byX.length===1 ? Number(byX[0].x<=50) : Math.ceil(byX.length/2);
  const guides=[];

  for (const [column,entries] of [[left,byX.slice(0,split)],[right,byX.slice(split)]]) {
    for (const marker of entries.sort((a,b)=>a.y-b.y)) {
      const label=element('span',ingredientName(marker),'ingredient-marker');
      const line=svg('line');
      const dot=svg('circle');
      dot.setAttribute('r',3);
      const guide=svg('g');
      guide.classList.add('ingredient-guide');
      guide.style.setProperty('--marker-delay',guides.length*85+'ms');
      label.style.setProperty('--marker-delay',guides.length*85+'ms');
      guide.append(line,dot);
      overlay.append(guide);
      column.append(label);
      guides.push({marker,label,line,dot,onLeft:column===left});
    }
  }
  frame.classList.add('dish-figure-marked');
  frame.append(left,right,overlay);

  const observer=new ResizeObserver(()=>{
    for (const {marker,label,line,dot,onLeft} of guides) {
      const x=crop.offsetLeft+crop.offsetWidth*marker.x/100;
      const y=crop.offsetTop+crop.offsetHeight*marker.y/100;
      line.setAttribute('x1',label.offsetLeft+(onLeft ? label.offsetWidth : 0));
      line.setAttribute('y1',label.offsetTop+label.offsetHeight/2);
      line.setAttribute('x2',x);
      line.setAttribute('y2',y);
      dot.setAttribute('cx',x);
      dot.setAttribute('cy',y);
    }
  });
  observer.observe(frame);
  observer.observe(crop);
  for (const {label} of guides) observer.observe(label);
  return observer;
}

let ingredientObserver;

function addTilt(figure) {
  const reducedMotion=matchMedia('(prefers-reduced-motion: reduce)');
  figure.addEventListener('pointermove',event=>{
    if (event.pointerType!=='mouse' || reducedMotion.matches) return;
    const rect=figure.getBoundingClientRect();
    figure.style.setProperty('--tilt-y',((event.clientX-rect.left)/rect.width-.5)*10+'deg');
    figure.style.setProperty('--tilt-x',((event.clientY-rect.top)/rect.height-.5)*-8+'deg');
  });
  figure.addEventListener('pointerleave',()=>{
    figure.style.removeProperty('--tilt-x');
    figure.style.removeProperty('--tilt-y');
  });
}

const nutrients=['calories','protein','fat','carbs'];

function dishNutrition(nutrition) {
  const values=nutrients.filter(key=>Number.isFinite(nutrition?.[key]));
  if (!values.length) return null;
  const [title,...labels]=nutritionLabels[languageCode];
  const grams=new Intl.NumberFormat(languageCode,{style:'unit',unit:'gram'});
  const number=new Intl.NumberFormat(languageCode);
  const section=element('section');
  section.append(element('h2',title+' · '+grams.format(100)));
  const list=element('dl','','nutrition-values');
  for (const key of values) {
    const row=element('div');
    const value=nutrition[key];
    row.append(element('dt',labels[nutrients.indexOf(key)]),
      element('dd',key==='calories' ? number.format(value)+' '+labels[4] : grams.format(value)));
    list.append(row);
  }
  section.append(list);
  return section;
}

function nutritionEditor(entry) {
  const group=element('fieldset','','nutrition-editor');
  group.append(element('legend','КБЖУ на 100 г'));
  const labels=nutritionLabels.ru.slice(1,5);
  for (const [index,key] of nutrients.entries()) {
    const unit=key==='calories' ? 'ккал' : 'г';
    const label=field(labels[index]+' ('+unit+')','nutrition-'+key,{
      value:entry?.nutrition?.[key] ?? '',
      required:false,
      maxlength:7
    });
    const input=label.querySelector('input');
    input.inputMode='decimal';
    input.pattern='[0-9]{1,4}([.,][0-9]{1,2})?';
    group.append(label);
  }
  return group;
}

function showDish(item) {
  ingredientObserver?.disconnect();
  ingredientObserver=null;
  const main=$('main');
  const page=element('article','','dish-page');
  const backUrl=item ? categoryUrl(item.category,item.section) : menuUrl;
  page.append(link(t('back'),backUrl));
  if (!item) {
    page.append(element('h1',t('notFound')));
    main.replaceChildren(page);
    return;
  }
  document.title=dishName(item)+' · На столе';
  const layout=element('div','','dish-layout');
  const copy=element('div','','dish-copy');
  const categoryName=sectionName(item.section) ?? t(item.category);
  copy.append(element('p',categoryName,'eyebrow'),element('h1',dishName(item)));
  if (dishDescription(item)) copy.append(element('p',dishDescription(item)));
  copy.append(element('span',item.price,'price'));
  const nutrition=dishNutrition(item.nutrition);
  if (nutrition) copy.append(nutrition);
  const markers=item.markers ?? [];
  if (markers.length) {
    copy.append(element('h2',t('ingredients')));
    const list=element('ul','','ingredient-list');
    for (const marker of markers) list.append(element('li',ingredientName(marker)));
    copy.append(list);
  }
  if (item.photo) {
    const frame=element('figure','','dish-figure');
    frame.setAttribute('aria-label',t('photo'));
    const crop=element('div','','dish-photo');
    const photo=element('img');
    photo.src=item.photo;
    photo.alt=dishName(item);
    crop.append(photo);
    frame.append(crop);
    addTilt(frame);
    if (markers.length) ingredientObserver=addIngredientMarkers(frame,crop,markers);
    layout.append(frame);
  }
  layout.append(copy);
  page.append(layout);
  main.replaceChildren(page);
}
$('.stage').addEventListener('keydown',event=>{
  if (event.key==='ArrowLeft' || event.key==='ArrowRight') {
    event.preventDefault();
    step(event.key==='ArrowRight'?1:-1);
    $('#rail').children[index]?.focus();
  }
});

function field(text,name,{type='text',value='',required=true,maxlength,placeholder}={}) {
  const label = element('label',text);
  const control = element(type==='textarea'?'textarea':'input');
  if (type!=='textarea') control.type=type;
  control.name=name;
  if (type!=='file') control.value=value;
  else control.accept='image/jpeg,image/png,image/webp';
  control.required=required;
  if (maxlength) control.maxLength=maxlength;
  if (placeholder) control.placeholder=placeholder;
  label.append(control);
  return label;
}
const cyrillicLetters='абвгдеёжзийклмнопрстуфхцчшщъыьэюяўқғҳҷӣӯєіїґ';
const latinLetters='a b v g d e yo zh z i y k l m n o p r s t u f kh ts ch sh shch  y  e yu ya o q g h j i u ye i yi g'.split(' ');

function restaurantSlug(name) {
  const transliterated=name.toLowerCase().replace(/[а-яёўқғҳҷӣӯєіїґ]/g,letter=>latinLetters[cyrillicLetters.indexOf(letter)]);
  return transliterated.normalize('NFKD').replace(/[\p{M}'’ʻʼ`]/gu,'')
    .replace(/[^a-z0-9]+/g,'-').replace(/^-+/,'').slice(0,48).replace(/-+$/,'') || 'menu';
}

function form(label,fields,submit) {
  const node = element('form');
  const save = element('button',label);
  node.append(...fields,save);
  node.onsubmit = async event=>{
    event.preventDefault();
    save.disabled=true;
    await attempt(()=>submit(new FormData(node)));
    save.disabled=false;
  };
  return node;
}
function row(...nodes) {
  const node=element('div','','row');
  node.append(...nodes);
  return node;
}
const adminParams=new URLSearchParams(location.search);
const adminSections={menu:'Меню',appearance:'Оформление',access:'Доступ',billing:'Оплаты'};

function cabinetUrl(venue,section='menu') {
  return venue ? '/admin?'+new URLSearchParams({venue:venue.slug,section}) : '/admin';
}

function signInPanel() {
  const card=element('section','','admin-card sign-in-card');
  const google=link('Продолжить с Google','/auth/google');
  google.className='quiet sign-in-option';
  const telegram=button('Продолжить с Telegram',startTelegram,'quiet sign-in-option');
  const challenge=element('div');
  challenge.hidden=true;
  if (!me.configured) {
    google.removeAttribute('href');
    google.setAttribute('aria-disabled','true');
    google.append(element('small','Подключение Google ещё не настроено'));
  }
  if (!me.telegramConfigured) {
    telegram.disabled=true;
    telegram.append(element('small','Подключение бота ещё не завершено'));
  }
  card.append(google,telegram,challenge);
  return card;

  async function startTelegram() {
    telegram.disabled=true;
    try {
      const {url}=await request('/api/telegram-login/start',{method:'POST'});
      const open=link('Открыть бота MenuCase',url);
      open.target='_blank';
      open.rel='noopener noreferrer';
      open.className='admin-primary';
      const code=field('Шестизначный код из Telegram','code',{maxlength:6,placeholder:'000000'});
      const input=code.querySelector('input');
      input.pattern='[0-9]{6}';
      input.inputMode='numeric';
      input.autocomplete='one-time-code';
      const fallback=element('details');
      const startParameter=new URL(url).searchParams.get('start');
      const command=field('Команда для личного чата с ботом','telegram-command',{value:'/start '+startParameter});
      const commandInput=command.querySelector('input');
      commandInput.readOnly=true;
      commandInput.dir='ltr';
      const copy=button('Скопировать команду',async()=>{
        await navigator.clipboard.writeText(commandInput.value);
        status.textContent='Команда скопирована. Отправьте её боту MenuCase.';
      },'quiet');
      fallback.append(element('summary','Бот ответил без кода?'),
        element('p','Отправьте боту всю команду из поля ниже. Введите полученные шесть цифр в этой же вкладке.'),
        command,copy);
      challenge.replaceChildren(element('p','Откройте бота по кнопке ниже и нажмите Start в Telegram. Он пришлёт код в личный чат.'),open,
        form('Подтвердить вход',[code],async data=>{
          const {status:result}=await request('/api/telegram-login/complete',{
            method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({code:data.get('code')})
          });
          if (result==='expired') throw new Error('Время или попытки истекли. Запросите новый код.');
          location.reload();
        }),fallback);
      challenge.hidden=false;
      open.focus();
    } finally {
      telegram.disabled=false;
    }
  }
}

async function cabinet() {
  me=await request('/api/me');
  const account=$('#admin-account');
  account.replaceChildren();
  controls.replaceChildren();
  if (!me.email && !me.telegramId) {
    $('#admin-title').textContent='Войти или зарегистрироваться';
    controls.append(signInPanel());
    return;
  }
  const accountLabel=me.verifiedEmail || me.email || 'Telegram · '+me.telegramId;
  account.append(element('span',me.owner ? 'Системный администратор · '+accountLabel : 'Администратор ресторана · '+accountLabel,'admin-muted'),button(t('signOut'),async()=>{
    await request('/api/logout',{method:'POST'});
    location.assign(cabinetUrl());
  },'quiet'));

  const venue=me.restaurants.find(entry=>entry.slug===adminParams.get('venue'));
  if (venue) {
    const requested=adminParams.get('section');
    const section=Object.hasOwn(adminSections,requested) ? requested : 'menu';
    await manage(venue,section);
    return;
  }

  document.body.classList.remove('admin-venue-view');
  $('#admin-title').parentElement.classList.remove('admin-restaurant-heading');
  $('#admin-title').parentElement.querySelector('.admin-restaurant-logo')?.remove();
  $('#admin-title').textContent=me.owner ? 'Управление ресторанами' : 'Рестораны';
  const venues=element('section','','admin-card');
  venues.append(element('h2',me.owner ? 'Все рестораны' : 'Ваши рестораны'));
  if (me.owner) {
    const activeCount=me.restaurants.filter(entry=>entry.enabled!==false).length;
    const administrators=new Set(me.restaurants.flatMap(entry=>Array.isArray(entry.admins)?entry.admins:[]));
    const overview=element('div','','admin-toolbar');
    overview.append(element('span','Всего ресторанов: '+me.restaurants.length,'admin-muted'),
      element('span','Активных меню: '+activeCount,'admin-muted'),
      element('span','Администраторов ресторанов: '+administrators.size,'admin-muted'));
    venues.append(overview);
  }
  if (!me.restaurants.length) venues.append(element('p',me.owner?'Создайте первый ресторан.':'Этому адресу пока не выдан доступ к ресторану.','admin-muted'));
  const venueRows=element('div');
  const search=element('input');
  search.type='search';
  search.placeholder='Название или адрес меню';
  search.setAttribute('aria-label','Поиск ресторанов');
  const filter=element('select');
  filter.setAttribute('aria-label','Статус меню');
  for (const [value,label] of [['all','Все статусы'],['active','Меню включено'],['inactive','Меню выключено']]) {
    const option=element('option',label);
    option.value=value;
    filter.append(option);
  }
  const count=element('p','','admin-muted');
  count.setAttribute('aria-live','polite');
  const rows=[];
  function filterVenues() {
    const query=search.value.trim().toLocaleLowerCase();
    let matching=0;
    for (const {entry,line} of rows) {
      const matchesStatus=filter.value==='all' ||
        (filter.value==='active' ? entry.enabled!==false : entry.enabled===false);
      line.hidden=!(matchesStatus && (entry.name+' '+entry.slug).toLocaleLowerCase().includes(query));
      if (!line.hidden) matching++;
    }
    count.textContent=matching ? 'Показано '+matching+' из '+rows.length : 'Рестораны не найдены.';
  }
  if (me.owner && me.restaurants.length) {
    const filters=element('div','','admin-toolbar');
    filters.append(search,filter);
    venues.append(filters,count);
    search.oninput=filterVenues;
    filter.onchange=filterVenues;
  }
  venues.append(venueRows);
  for (const entry of me.restaurants) {
    const summary=element('div','','admin-item-copy');
    summary.append(element('strong',entry.name));
    const state=element('span',entry.enabled===false ? 'Меню выключено' : 'Меню включено','admin-muted');
    if (me.owner) {
      const menuPath='/r/'+entry.slug;
      summary.append(element('span',menuPath,'admin-muted'));
    }
    summary.append(state);
    const actions=element('div','','actions');
    if (me.owner) {
      const control=element('input');
      control.type='checkbox';
      control.setAttribute('role','switch');
      control.checked=entry.enabled!==false;
      const toggle=element('label','Меню активно','restaurant-switch');
      control.setAttribute('aria-label','Меню активно · '+entry.name);
      toggle.prepend(control);
      control.onchange=async()=>{
        control.disabled=true;
        await attempt(async()=>{
          const {enabled}=await admin('status',{slug:entry.slug,enabled:control.checked});
          entry.enabled=enabled;
          state.textContent=enabled ? 'Меню включено' : 'Меню выключено';
          status.textContent=entry.name+' · '+state.textContent;
          filterVenues();
        });
        control.checked=entry.enabled!==false;
        control.disabled=false;
      };
      const remove=button('Удалить ресторан',async()=>{
        const confirmed=window.prompt('Удаление ресторана «'+entry.name+'» удалит меню, фотографии и данные оплат без возможности восстановления. Для подтверждения введите точное название ресторана:');
        if(confirmed===null) return;
        if(confirmed!==entry.name) throw new Error('Название не совпадает. Ресторан не удалён.');
        if(!window.confirm('Окончательно удалить ресторан «'+entry.name+'» и все его данные?')) return;
        remove.disabled=true;
        try {
          await admin('delete',{slug:entry.slug,confirmName:entry.name,confirmSlug:entry.slug});
          location.reload();
        } finally {remove.disabled=false;}
      },'quiet');
      remove.classList.add('restaurant-delete');
      actions.append(toggle,remove);
    }
    actions.append(link('Оплаты',cabinetUrl(entry,'billing')));
    if (me.owner) actions.append(link('Администраторы',cabinetUrl(entry,'access')));
    actions.append(link('Открыть кабинет',cabinetUrl(entry)));
    const line=row(summary,actions);
    line.classList.add('venue-row');
    rows.push({entry,line});
    venueRows.append(line);
  }
  if (me.owner && rows.length) filterVenues();
  controls.append(venues);
  if (!me.owner) {
    const registration=element('section','','admin-card');
    const lastName=field('Фамилия','lastName',{maxlength:60});
    lastName.querySelector('input').autocomplete='family-name';
    const firstName=field('Имя','firstName',{maxlength:60});
    firstName.querySelector('input').autocomplete='given-name';
    const phone=field('Номер телефона','phone',{type:'tel',placeholder:'90 123 45 67'});
    const phoneInput=phone.querySelector('input');
    phoneInput.inputMode='tel';
    phoneInput.autocomplete='tel-national';
    phoneInput.pattern='[0-9]{9}';
    phoneInput.title='Девять цифр после +998';
    const phoneGroup=element('span','','registration-phone');
    phoneGroup.append(element('span','+998'),phoneInput);
    phone.append(phoneGroup);
    phoneInput.oninput=()=>{
      const value=phoneInput.value.trim();
      const digits=value.replace(/[^0-9]/g,'');
      phoneInput.value=value.startsWith('+998') || (digits.length===12 && digits.startsWith('998'))
        ? digits.slice(3) : digits;
    };
    const email=field(me.telegramId ? 'Контактная почта @gmail.com' : 'Подтверждённая почта','email',{
      type:'email',value:me.verifiedEmail || me.email,placeholder:'name@gmail.com'
    });
    email.querySelector('input').readOnly=!me.telegramId;
    registration.append(element('h2','Подключить ресторан'),
      element('p','После регистрации можно заполнить меню. Системный администратор включит его для гостей.','admin-muted'),
      form('Зарегистрировать ресторан',[
        lastName,firstName,phone,email,
        field('Название ресторана','name',{maxlength:100})
      ],async data=>{
        const details=Object.fromEntries(data);
        details.phone='+998'+details.phone;
        details.slug=restaurantSlug(details.name);
        const {restaurant:entry}=await request('/api/register',{
          method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(details)
        });
        location.assign(cabinetUrl(entry));
      }));
    controls.append(registration);
  }
  if (me.owner) {
    const create=element('section','','admin-card');
    create.append(element('h2','Новый ресторан'),form('Создать ресторан',[
      field('Название ресторана','name',{maxlength:100}),
      field('Gmail администратора','email',{type:'email'})
    ],async data=>{
      const details=Object.fromEntries(data);
      details.slug=restaurantSlug(details.name);
      const {restaurant:entry}=await admin('create',details);
      location.assign(cabinetUrl(entry));
    }));
    controls.append(create);
  }
}

function admin(action,data) {
  return request('/api/admin',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action,...data})});
}

function markerEditor(item,photoField) {
  const editor=element('section','','marker-editor');
  const frame=element('div','','marker-preview');
  const photo=element('img');
  photo.alt='Фото для размещения указателей';
  const name=field('Название ингредиента','marker-name',{required:false,maxlength:60});
  const nameInput=name.querySelector('input');
  const hidden=element('input');
  hidden.type='hidden';
  hidden.name='markers';
  const list=element('div');
  const hint=element('p','Введите название и нажмите на нужное место на фото.','marker-hint');
  let markers=[...(item?.markers ?? [])];
  let previewUrl;
  function update() {
    hidden.value=JSON.stringify(markers);
    frame.querySelectorAll('.editor-pin').forEach(pin=>pin.remove());
    list.replaceChildren();
    markers.forEach((marker,index)=>{
      const pin=element('span',String(index+1),'editor-pin');
      pin.style.left=marker.x+'%';
      pin.style.top=marker.y+'%';
      frame.append(pin);
      list.append(row(element('span',(index+1)+'. '+marker.name),button('Убрать',()=>{
        markers.splice(index,1);
        update();
      },'quiet')));
    });
  }
  if (item?.photo) photo.src=item.photo;
  frame.hidden=!item?.photo;
  photoField.querySelector('input').addEventListener('change',event=>{
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    const file=event.target.files[0];
    previewUrl=file ? URL.createObjectURL(file) : '';
    const source=previewUrl || item?.photo;
    frame.hidden=!source;
    if (source) photo.src=source;
    else photo.removeAttribute('src');
  });
  nameInput.addEventListener('keydown',event=>{if (event.key==='Enter') event.preventDefault();});
  frame.onclick=event=>{
    const value=nameInput.value.trim();
    if (!value) {nameInput.focus();return;}
    if (markers.length>=12) {status.textContent='Можно разместить до 12 указателей.';return;}
    const rect=frame.getBoundingClientRect();
    markers.push({name:value,x:Math.round((event.clientX-rect.left)/rect.width*1000)/10,y:Math.round((event.clientY-rect.top)/rect.height*1000)/10});
    nameInput.value='';
    update();
  };
  frame.append(photo);
  editor.append(element('h3','Указатели ингредиентов'),hint,name,frame,list,hidden);
  update();
  return editor;
}
async function manage(venue,section) {
  $('#admin-title').textContent=venue.name;
  const heading=$('#admin-title').parentElement;
  heading.classList.add('admin-restaurant-heading');
  document.body.classList.add('admin-venue-view');
  heading.querySelector('.admin-restaurant-logo')?.remove();
  const logo=element('img','','admin-restaurant-logo');
  logo.alt='Логотип '+venue.name;
  logo.src='/api/restaurants/'+venue.slug+'/logo';
  logo.onerror=()=>logo.hidden=true;
  heading.insertBefore(logo,$('#admin-title'));
  document.title=venue.name+' · Кабинет администратора';
  const links=element('div','','admin-venue-links');
  links.append(link('Все рестораны',cabinetUrl()),link(t('openMenu'),'/r/'+venue.slug));
  const nav=element('nav','','admin-nav');
  nav.setAttribute('aria-label','Разделы кабинета');
  for (const [key,label] of Object.entries(adminSections)) {
    const tab=link(label,cabinetUrl(venue,key));
    if (key===section) tab.setAttribute('aria-current','page');
    nav.append(tab);
  }
  const content=element('section','','admin-card');
  controls.replaceChildren(links,nav,content);
  if (section==='billing') await showBilling(venue,content);
  else if (section==='appearance') await editLogo(venue,content);
  else if (section==='access') showAccess(venue,content);
  else await manageMenu(venue,content);
}

async function showBilling(venue,content) {
  content.append(element('h2','Календарь оплат'),element('p',me.owner ? 'Отметьте оплаченные дни и сохраните изменения.' : 'Здесь отображаются дни, за которые отмечена оплата.','admin-muted'));
  const monthField=field('Месяц','billing-month',{type:'month'});
  const month=monthField.querySelector('input');
  const today=new Intl.DateTimeFormat('ru-RU',{timeZone:'Asia/Tashkent',year:'numeric',month:'2-digit'}).formatToParts();
  month.value=today.find(part=>part.type==='year').value+'-'+today.find(part=>part.type==='month').value;
  const daysGrid=element('div','','billing-days');
  const paidCount=element('p','','admin-muted');
  paidCount.setAttribute('aria-live','polite');
  function updatePaidCount() {
    paidCount.textContent='Дней с отметкой об оплате: '+current.days.size;
  }
  const save=button('Сохранить оплату',async()=>{
    const loaded=current;
    save.disabled=true;
    month.disabled=true;
    daysGrid.inert=true;
    try {
      const result=await request(loaded.path,{
        method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({days:[...loaded.days],revision:loaded.revision})
      });
      loaded.revision=result.revision;
      status.textContent='Оплаченные дни сохранены.';
    } finally {
      save.disabled=false;
      month.disabled=false;
      daysGrid.inert=false;
    }
  });
  let current;
  let loadSequence=0;
  content.append(monthField,daysGrid,paidCount);
  if (me.owner) content.append(save);
  month.onchange=()=>attempt(loadMonth);
  await loadMonth();

  async function loadMonth() {
    const sequence=++loadSequence;
    daysGrid.replaceChildren();
    paidCount.textContent='';
    save.disabled=true;
    if (!month.value || !month.checkValidity()) return;
    const value=month.value;
    const path='/api/billing/'+venue.slug+'/'+value;
    const result=await request(path);
    if (sequence!==loadSequence) return;
    current={path,revision:result.revision,days:new Set(result.days)};
    const [year,monthNumber]=value.split('-').map(Number);
    const first=new Date(Date.UTC(year,monthNumber-1,1));
    const count=new Date(Date.UTC(year,monthNumber,0)).getUTCDate();
    for (const day of ['Пн','Вт','Ср','Чт','Пт','Сб','Вс']) daysGrid.append(element('span',day,'admin-muted'));
    for (let slot=0;slot<(first.getUTCDay()+6)%7;slot++) daysGrid.append(element('span'));
    for (let day=1;day<=count;day++) {
      const date=value+'-'+String(day).padStart(2,'0');
      if (!me.owner) {
        const paid=current.days.has(day);
        const cell=element('span',String(day),'billing-view-day');
        cell.dataset.paid=String(paid);
        cell.append(element('span',' '+date+' · '+(paid ? 'Оплачено' : 'Без отметки'),'billing-status-text'));
        daysGrid.append(cell);
        continue;
      }
      const cell=button(String(day),()=>{
        if (current.days.has(day)) current.days.delete(day);
        else current.days.add(day);
        cell.setAttribute('aria-pressed',String(current.days.has(day)));
        updatePaidCount();
      },'quiet');
      cell.setAttribute('aria-label',date);
      cell.setAttribute('aria-pressed',String(current.days.has(day)));
      daysGrid.append(cell);
    }
    updatePaidCount();
    save.disabled=false;
  }
}

function showAccess(venue,content) {
  content.replaceChildren(element('h2','Доступ администраторов'));
  content.append(element('p',me.owner ? 'Назначенные администраторы могут менять блюда, цены, фотографии и оформление только этого ресторана. Назначать других администраторов и управлять всеми ресторанами может только системный администратор.' : 'Вы можете редактировать меню и оформление только своего ресторана. Выдача прав доступна системному администратору.','admin-muted'));
  if (!me.owner) {
    content.append(element('p','Доступом управляет владелец платформы.','admin-muted'));
    return;
  }
  if (venue.registrationContact) {
    const {lastName,firstName,phone,email}=venue.registrationContact;
    content.append(element('h3','Контакт при регистрации'),
      element('p',lastName+' '+firstName),
      element('p',phone),
      element('p',email));
  }
  if (venue.registeredBy) content.append(button('Повторить уведомление в Telegram',async()=>{
    const result=await admin('notify',{slug:venue.slug});
    const messages={sent:'Уведомление отправлено.',sending:'Уведомление отправляется.',queued:'Уведомление ожидает отправки ботом.',pending:'Бот уведомлений ещё не подключён.'};
    status.textContent=messages[result.status];
  },'quiet'));
  const assignedAdmins=Array.isArray(venue.admins)?venue.admins:[];
  if (!assignedAdmins.length) content.append(element('p','Администраторы ресторана ещё не назначены.','admin-muted'));
  for (const email of assignedAdmins) content.append(row(element('span',email),button('Отозвать',async()=>{
    if (!confirm('Отозвать доступ у '+email+'?')) return;
    await admin('revoke',{slug:venue.slug,email});
    venue.admins=venue.admins.filter(value=>value!==email);
    showAccess(venue,content);
    status.textContent='Доступ отозван.';
  },'quiet')));
  content.append(form('Выдать доступ',[field('Gmail администратора','email',{type:'email'})],async data=>{
    const address=String(data.get('email'));
    await admin('grant',{slug:venue.slug,email:address});
    const email=address.trim().toLowerCase().split('@')[0].replaceAll('.','')+'@gmail.com';
    venue.admins=[...new Set([...venue.admins,email])];
    showAccess(venue,content);
    status.textContent='Доступ выдан.';
  }));
}

function categorySelect() {
  const select=element('select');
  select.name='category';
  for (const key of Object.keys(categories)) {
    const option=element('option',t(key));
    option.value=key;
    select.append(option);
  }
  return select;
}

function menuQrCard(venue) {
  const url=new URL('/r/'+venue.slug,location.origin).href;
  const matrix=qrMatrix(url);
  const margin=4;
  const scale=12;
  const canvas=element('canvas');
  canvas.width=canvas.height=(matrix.length+2*margin)*scale;
  const context=canvas.getContext('2d');
  context.fillStyle='#fff';
  context.fillRect(0,0,canvas.width,canvas.height);
  context.fillStyle='#000';
  matrix.forEach((line,y)=>line.forEach((dark,x)=>{
    if (dark) context.fillRect((x+margin)*scale,(y+margin)*scale,scale,scale);
  }));
  const image=element('img');
  image.alt='QR-код меню '+venue.name;
  image.src=canvas.toDataURL('image/png');
  const download=link('Скачать QR-код',image.src);
  download.download=venue.slug+'-menu-qr.png';
  download.className='admin-primary';
  const description=element('div','','admin-menu-qr-copy');
  description.append(element('h3','QR-код меню'),link(url,url));
  if (venue.enabled===false) description.append(element('p','Гости смогут открыть меню после его включения.','admin-muted'));
  description.append(download);
  const card=element('section','','admin-menu-qr');
  card.append(image,description);
  return card;
}

async function manageMenu(venue,content) {
  const endpoint='/api/manage/'+venue.slug;
  let {items:entries}=await request(endpoint);
  function prepareEntry(entry) {
    return entry.photoId ? {...entry,photo:endpoint+'/photo/'+entry.photoId} : entry;
  }
  entries=entries.map(prepareEntry);
  const coverEditor=element('section','','admin-category-photos');
  coverEditor.append(element('h3','Фотографии категорий'),element('p','Загрузите обложки для кухни, напитков и алкоголя. JPG, PNG или WebP до 4 МБ.'));
  for (const key of Object.keys(categories)) {
    const row=element('div','','admin-toolbar');
    const label=element('strong',t(key));
    const preview=element('img');
    preview.style.cssText='width:76px;height:76px;object-fit:cover;border-radius:50%';
    const photoUrl='/api/restaurants/'+venue.slug+'/category-photo/'+key;
    preview.src=photoUrl;
    preview.onerror=()=>preview.hidden=true;
    const file=element('input');
    file.type='file';
    file.accept='image/jpeg,image/png,image/webp';
    file.setAttribute('aria-label','Фото категории '+t(key));
    const save=button('Сохранить фото',async()=>{
      if (!file.files?.[0]) throw new Error('Выберите фотографию.');
      const data=new FormData();
      data.append('photo',file.files[0]);
      await request(endpoint+'/category-photo/'+key,{method:'POST',body:data});
      preview.src=photoUrl+'?v='+Date.now();
      preview.hidden=false;
      status.textContent='Фото категории обновлено.';
    });
    const remove=button('Удалить фото',async()=>{
      await request(endpoint+'/category-photo/'+key,{method:'DELETE'});
      preview.hidden=true;
      status.textContent='Фото категории удалено.';
    },'quiet');
    row.append(label,preview,file,save,remove);
    coverEditor.append(row);
  }
  const list=element('ul','','admin-items');
  const editor=element('section','','admin-editor');
  editor.hidden=true;
  const toolbar=element('div','','admin-toolbar');
  const filter=categorySelect();
  const all=element('option','Все категории');
  all.value='';
  filter.prepend(all);
  filter.value='';
  filter.setAttribute('aria-label','Фильтр по категориям');
  const add=button('Добавить блюдо',()=>openEditor());
  const search=element('input');
  search.type='search';
  search.placeholder='Найти позицию';
  search.setAttribute('aria-label','Поиск по названиям позиций');
  toolbar.append(filter);
  const activeCodes=Object.keys(languages).filter(code=>code!=='ru');
  const repair=button('Доперевести всё меню',async()=>{
    if(!editor.hidden) {status.textContent='Сначала сохраните или закройте редактирование блюда.';return;}
    repair.disabled=true;
    try {
      const {items}=await request(endpoint);
      entries=items.map(prepareEntry);
      drawEntries();
      const result=await request(endpoint+'/translate-menu',{method:'POST'});
      status.textContent=!result.queued?(result.repaired?'Переводы меню обновлены.':'Все переводы уже заполнены.'):result.preparing
        ? 'Перевод поставлен в очередь. Модель ещё загружается.'
        : 'Перевод меню запущен. Переводы сохраняются автоматически.';
    } finally {repair.disabled=false;}
  });
  toolbar.append(search,add,repair);
  const qr=element('div');
  content.append(element('h2','Меню'),coverEditor,toolbar,editor,list,qr);
  filter.onchange=drawEntries;
  search.oninput=drawEntries;
  drawEntries();

  function closeEditor() {
    editor.hidden=true;
    editor.replaceChildren();
  }

  function openEditor(entry) {
    const categoryField=element('label','Категория');
    const select=categorySelect();
    select.value=entry?.category ?? (filter.value || 'food');
    categoryField.append(select);
    const sectionField=element('label','Подкатегория');
    const sectionSelect=element('select');
    sectionSelect.name='section';
    sectionField.append(sectionSelect);
    function updateSectionField(preferred='') {
      const noSection=element('option','Без подкатегории');
      noSection.value='';
      sectionSelect.replaceChildren(noSection);
      for(const section of sectionsFor(select.value)) {
        const option=element('option',sectionName(section));
        option.value=section;
        sectionSelect.append(option);
      }
      sectionSelect.value=sectionsFor(select.value).includes(preferred)?preferred:'';
    }
    updateSectionField(entry?.section ?? '');
    select.addEventListener('change',()=>updateSectionField());
    const photoField=field('Фото · JPG, PNG или WebP до 4 МБ','photo',{type:'file',required:false});
    const fields=form('Сохранить',[
      field('Название · русский','name',{value:entry?.name,maxlength:100}),
      (()=>{const details=element('details','','translation-fields');details.append(element('summary','Переводы названий · открыть для проверки или редактирования'));for(const [code,lang] of Object.entries(languages)){if(code!=='ru')details.append(field('Название · '+lang.name,'name-'+code,{value:entry?.names?.[code],maxlength:100,required:false}));}return details;})(),
      categoryField,
      sectionField,
      field('Цена','price',{value:entry?.price,maxlength:32,placeholder:'45 000 сум'}),
      field('Описание · основной язык','description',{type:'textarea',value:entry?.description,maxlength:500,required:false}),
      (()=>{const details=element('details','','translation-fields');details.append(element('summary','Переводы описаний · открыть для проверки или редактирования'));for(const [code,lang] of Object.entries(languages)){if(code!=='ru')details.append(field('Описание · '+lang.name,'description-'+code,{type:'textarea',value:entry?.descriptions?.[code],maxlength:500,required:false}));}return details;})(),
      nutritionEditor(entry),
      photoField,
      markerEditor(entry,photoField)
    ],async data=>{
      const descriptions={};
      for (const code of Object.keys(languages)) if (code!=='ru') descriptions[code]=String(data.get('description-'+code) ?? '');
      data.set('descriptions',JSON.stringify(descriptions));
      const names={};
      for (const code of Object.keys(languages)) if (code!=='ru') names[code]=String(data.get('name-'+code) ?? '');
      data.set('names',JSON.stringify(names));
      const result=await request(endpoint+'/'+(entry?.id ?? 'new'),{method:'POST',body:data});
      const item=prepareEntry(result.item);
      entries=entry ? entries.map(current=>current.id===item.id ? item : current) : [...entries,item];
      if (filter.value && filter.value!==item.category) filter.value=item.category;
      if (search.value && !item.name.toLowerCase().includes(search.value.trim().toLowerCase())) search.value='';
      closeEditor();
      drawEntries();
      add.focus();
      status.textContent=(result.translationQueued||result.translationPending)?'Позиция сохранена. Перевод выполняется автоматически.':'Позиция сохранена.';
    });
    const translate=button('Перевести название и описание на все языки',async()=>{
      const name=fields.elements.namedItem('name')?.value?.trim();
      const description=fields.elements.namedItem('description')?.value?.trim();
      if (!name) throw new Error('Сначала заполните название блюда на русском.');
      translate.disabled=true;
      translate.textContent='Переводим…';
      try {
        const result={names:{},descriptions:{}};
        let preparing=false;
        for(const target of activeCodes) {
          if(!fields.isConnected) return;
          let part;
          for(let retry=0;retry<45;retry++) {
            if(!fields.isConnected) return;
            part=await request(endpoint+'/translate',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name,description,target})});
            if(part.preparing || !part.busy || (part.names?.[target] && (!description || part.descriptions?.[target]))) break;
            await new Promise(resolve=>setTimeout(resolve,1000));
          }
          if(part.preparing) preparing=true;
          if(fields.elements.namedItem('name')?.value?.trim()!==name ||
            fields.elements.namedItem('description')?.value?.trim()!==description) {
            status.textContent='Исходный текст изменился. Запустите перевод снова.';return;
          }
          for(const [prefix,values] of [['name-',part.names],['description-',part.descriptions]]) {
            for(const [code,value] of Object.entries(values ?? {})) {
              if(code!==target) continue;
              const input=fields.elements.namedItem(prefix+code);
              if(input) input.value=value;
              result[prefix==='name-'?'names':'descriptions'][code]=value;
            }
          }
        }
        const complete=activeCodes.every(code=>result.names?.[code] &&
          (!description || result.descriptions?.[code]));
        const any=Object.keys(result.names).length || Object.keys(result.descriptions).length;
        status.textContent=complete
          ? 'Переводы готовы. Проверьте и сохраните блюдо.'
          : preparing?'Сохраните блюдо — оставшиеся переводы выполнятся автоматически.'
          : any
            ? 'Часть переводов готова. Проверьте и сохраните блюдо.'
            : 'Автоперевод временно недоступен.';
      } finally {
        translate.disabled=false;
        translate.textContent='Перевести название и описание на все языки';
      }
    });
    editor.replaceChildren(element('h3',entry?'Редактирование позиции':'Новая позиция'),translate,fields,button('Отмена',()=>{
      closeEditor();
      add.focus();
    },'quiet'));
    editor.hidden=false;
    fields.elements.namedItem('name').focus();
  }

  function drawEntries() {
    if (!entries.length) qr.replaceChildren();
    else if (!qr.firstChild) qr.append(menuQrCard(venue));
    list.replaceChildren();
    const query=search.value.trim().toLowerCase();
    const visible=entries.filter(entry=>(!filter.value || entry.category===filter.value) && entry.name.toLowerCase().includes(query));
    if (!visible.length) list.append(element('li',query?'Позиции не найдены.':entries.length?'В этой категории пока нет позиций.':'Добавьте первую позицию в меню.','admin-muted'));
    for (const entry of visible) {
      const item=element('li','','admin-item');
      const thumb=element(entry.photo?'img':'span','','admin-thumb');
      if (entry.photo) {
        thumb.src=entry.photo;
        thumb.alt='';
        thumb.loading='lazy';
      } else thumb.setAttribute('aria-hidden','true');
      const copy=element('div','','admin-item-copy');
      copy.append(element('strong',entry.name),element('span',sectionName(entry.section) ?? t(entry.category),'admin-muted'));
      const actions=element('div','','actions');
      actions.append(button('Изменить',async()=>{const {items}=await request(endpoint);entries=items.map(prepareEntry);const latest=entries.find(item=>item.id===entry.id);if(latest)openEditor(latest);else drawEntries();},'quiet'),button('Удалить',async()=>{
        if (!confirm('Удалить «'+entry.name+'» из меню?')) return;
        await request(endpoint+'/'+entry.id,{method:'DELETE'});
        entries=entries.filter(current=>current.id!==entry.id);
        closeEditor();
        drawEntries();
        add.focus();
        status.textContent='Позиция удалена.';
      },'quiet'));
      item.append(thumb,copy,element('strong',entry.price,'admin-item-price'),actions);
      list.append(item);
    }
  }
}

function updateHeaderAccess() {
  const access=me?.restaurants ?? [];
  const canManage=Boolean(restaurant && access.some(venue=>venue.slug===restaurant.slug));
  const account=$('#account');
  account.href=cabinetUrl(canManage ? restaurant : null);
  account.hidden=!(canManage || (!slug && !adminPage));
}
function updateBrand() {
  const brand=$('.brand');
  brand.href=menuUrl;
  brand.setAttribute('aria-label',restaurant.name+' · '+t('openMenu'));
  brand.querySelector('img')?.remove();
  const heading=$('#restaurant');
  heading.querySelector('.restaurant-title-logo')?.remove();
  heading.classList.toggle('has-restaurant-logo',Boolean(restaurant.logo));
  if(restaurant.logo){
    const image=element('img','','restaurant-title-logo');
    image.alt='Логотип '+restaurant.name;
    image.src=restaurant.logo+'?v='+Date.now();
    image.onerror=()=>{image.remove();heading.classList.remove('has-restaurant-logo');};
    heading.prepend(image);
  }
  updateHeaderAccess();
}
async function editLogo(venue,content) {
  const manager='/api/manage/'+venue.slug;
  const {restaurant:details}=await request(manager+'/appearance');
  const endpoint=manager+'/logo';

  function render(logo) {
    content.replaceChildren(element('h2','Логотип'),element('p','Логотип будет виден гостям в шапке меню.','admin-muted'));
    if (logo) {
      const image=element('img','','logo-preview');
      image.alt=venue.name;
      image.src=(logo.startsWith('/api/restaurants/') ? endpoint : logo)+'?v='+Date.now();
      content.append(image);
    }
    content.append(form('Сохранить логотип',[field('Файл · JPG, PNG или WebP до 2 МБ','logo',{type:'file'})],async body=>{
      const result=await request(endpoint,{method:'POST',body});
      render(result.logo);
      status.textContent='Логотип сохранён.';
    }));
    if (logo) content.append(button('Убрать логотип',async()=>{
      await request(endpoint,{method:'DELETE'});
      render('');
      status.textContent='Логотип убран.';
    },'quiet'));
  }

  render(details.logo);
}
async function refreshMenu() {
  const data=await request('/api/restaurants/'+slug);
  restaurant=data.restaurant;
  items=data.items;
  categoryPhotos=data.categoryPhotos ?? {};
  if (dishId) {updateHeaderAccess();showDish(items.find(item=>item.id===dishId));return;}
  $('#restaurant').textContent=data.restaurant.name;
  updateBrand();
  document.title=data.restaurant.name+' · '+t('titleA')+' '+t('titleB');
  index=0;
  draw();
}
function applyLanguage() {
  const selected=languages[languageCode];
  document.documentElement.lang=languageCode;
  document.documentElement.dir=selected.direction;
  selector.value=languageCode;
  $('#language-flag').src=flags[regionFor(languageCode)];
  selector.setAttribute('aria-label',t('language'));
  $('#account').textContent=t('cabinet');
  if (adminPage) return;
  updateHeaderAccess();
  if (!slug) return;
  if (restaurant) $('.brand').setAttribute('aria-label',restaurant.name+' · '+t('openMenu'));
  if (dishId) {
    if (restaurant) showDish(items.find(item=>item.id===dishId));
    return;
  }
  const headline=$('#menu-title');
  if (!headline) return;
  const space=['zh','ja'].includes(languageCode)?'':' ';
  headline.textContent=t('titleA')+space+t('titleB');
  if (restaurant) document.title=restaurant.name+' · '+headline.textContent;
  $('#filters').setAttribute('aria-label',t('sections'));
  $('.stage').setAttribute('aria-label',t('display'));
  $('#previous').setAttribute('aria-label',t('previous'));
  $('#next').setAttribute('aria-label',t('next'));
  if (restaurant) draw();
}
selector.onchange=()=>{
  if (!Object.hasOwn(languages,selector.value)) return;
  languageCode=selector.value;
  try {localStorage.setItem(languageKey,languageCode);} catch {}
  applyLanguage();
  // Background translation may have finished since this menu was opened.
  if(slug && !adminPage && restaurant) request('/api/restaurants/'+slug).then(data=>{
    items=data.items;
    if(dishId) showDish(items.find(item=>item.id===dishId));
    else draw();
  }).catch(()=>{});
};
if (slug) document.documentElement.classList.add('restaurant-menu');
applyLanguage();
if (adminPage) {
  document.title='Кабинет администратора · На столе';
  const page=$('#admin-page');
  page.hidden=false;
  $('main').replaceChildren(page);
  const login=adminParams.get('login');
  if (login) {
    adminParams.delete('login');
    history.replaceState(null,'','/admin'+(adminParams.size ? '?'+adminParams : ''));
  }
  await attempt(async()=>{
    await cabinet();
    if (login==='gmail') status.textContent='Выберите подтверждённый аккаунт @gmail.com.';
    if (login==='failed') status.textContent='Войти не удалось. Попробуйте ещё раз.';
  });
} else if (slug) {
  refreshMenu().catch(error=>$('main').replaceChildren(element('h2',error.message)));
  request('/api/me').then(data=>{me=data;updateHeaderAccess();}).catch(()=>{});
}

