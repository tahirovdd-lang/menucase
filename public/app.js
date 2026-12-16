function hubRegistrationSource(){
 try{
  if(navigator.doNotTrack==='1'||navigator.globalPrivacyControl===true)return 'Unknown';
  const tag=(new URL(location.href).searchParams.get('utm_source')||'').toLowerCase(),ref=document.referrer?new URL(document.referrer).hostname.toLowerCase():'';
  const stored=sessionStorage.getItem('hub-menu-registration-source');
  if(!tag&&stored)return stored;
  if(location.pathname!=='/'&&!tag)return 'Unknown';
  if(!tag&&ref===location.hostname)return 'Unknown';
  const value=tag||ref;
  const source=/instagram|^ig$/.test(value)?'Instagram':/google/.test(value)?'Google':/telegram|t\.me|^tg$/.test(value)?'Telegram':/yandex|ya\.ru/.test(value)?'Yandex':/qr|referral/.test(value)?'QR / referral':value?'Other':'Direct';
  if(location.pathname==='/'||tag)sessionStorage.setItem('hub-menu-registration-source',source);
  return source;
 }catch{return 'Unknown'}
}
if(location.pathname==='/')hubRegistrationSource();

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
const categories = {food:true,drinks:true,alcohol:true,'business-lunch':true,combo:true,other:true};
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
const priceText=(price,code=languageCode)=>String(price??'').replace(/(^|\s)(?:сум(?:ов)?|so[ʻ’']?m|UZS)$/iu,(_,space)=>space+({ru:'сум',uz:'soʻm',en:'UZS',tg:'сӯм',tr:'UZS',zh:'苏姆',es:'UZS'}[code]??'сум'));
const missingCount=(entry,code)=>code==='ru'?0:code?Number(entry.translationMissing?.[code]??0):Object.values(entry.translationMissing??{}).reduce((total,n)=>total+Number(n||0),0);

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
const visibleItems = () => items.filter(item=>restaurant?.categoryVisibility?.[item.category]!==false && item.category===category &&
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
  if (item) {details.append(element('p',dishDescription(item)),element('span',priceText(item.price),'price'));const action=orderButtons(item);if(action)details.append(action);}
}
function categoryUrl(group,section) {
  const params=new URLSearchParams();
  if(group!=='food' || !section) params.set('category',group);
  if(section && sectionsFor(group).includes(section)) params.set('section',section);
  return menuUrl+'?'+params;
}

function visibleCategories(visibility,entries,photos) {
  return Object.keys(categories).filter(key=>visibility?.[key]!==false &&
    (key!=='other' || photos?.[key] || entries.some(item=>item.category===key)));
}

const lunchDayLabels={
  ru:{weekdays:'По будням',daily:'Ежедневно',weekends:'По выходным'},
  uz:{weekdays:'Ish kunlari',daily:'Har kuni',weekends:'Dam olish kunlari'},
  en:{weekdays:'Weekdays',daily:'Every day',weekends:'Weekends'},
  tg:{weekdays:'Рӯзҳои корӣ',daily:'Ҳар рӯз',weekends:'Рӯзҳои истироҳат'},
  tr:{weekdays:'Hafta içi',daily:'Her gün',weekends:'Hafta sonu'},
  zh:{weekdays:'工作日',daily:'每天',weekends:'周末'},
  es:{weekdays:'De lunes a viernes',daily:'Todos los días',weekends:'Fines de semana'}
};
function lunchHoursText(hours,code) {
  if(!hours) return '';
  const label=lunchDayLabels[code]?.[hours.days];
  return label?label+' · '+hours.from+'–'+hours.to:'';
}

function draw() {
  renderSocialLinks();
  const filters=$('#filters');
  const scrollLeft=filters.scrollLeft;
  const available=visibleCategories(restaurant?.categoryVisibility,items,categoryPhotos);
  if(!available.includes(category)) {
    category=available[0]??null;selectedSection=null;index=0;
    if(category&&slug) history.replaceState(null,'',categoryUrl(category));
  }
  filters.replaceChildren(...available.map(key=>{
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
  // Repainting the row must not jump back to its first category on mobile.
  filters.scrollLeft=scrollLeft;
  const activeFilter=filters.querySelector('[aria-pressed=true]');
  if(activeFilter&&filters.scrollWidth>filters.clientWidth) {
    const rowBounds=filters.getBoundingClientRect(),activeBounds=activeFilter.getBoundingClientRect();
    if(activeBounds.left<rowBounds.left+6) filters.scrollLeft+=activeBounds.left-rowBounds.left-6;
    else if(activeBounds.right>rowBounds.right-6) filters.scrollLeft+=activeBounds.right-rowBounds.right+6;
  }
  const hoursLine=$('#category-hours');
  const hoursText=category==='business-lunch'?lunchHoursText(restaurant?.businessLunchHours,languageCode):'';
  hoursLine.textContent=hoursText;
  hoursLine.hidden=!hoursText;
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
  document.title=dishName(item)+' · MenuCase';
  const layout=element('div','','dish-layout');
  const copy=element('div','','dish-copy');
  const categoryName=sectionName(item.section) ?? t(item.category);
  copy.append(element('p',categoryName,'eyebrow'),element('h1',dishName(item)));
  if (dishDescription(item)) copy.append(element('p',dishDescription(item)));
  copy.append(element('span',priceText(item.price),'price'));
  const action=orderButtons(item);if(action)copy.append(action);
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
const adminSections={menu:'Меню',orders:'Заказы',ordering:'Приём заказов',appearance:'Оформление',access:'Доступ',billing:'Оплаты'};

function cabinetUrl(venue,section='menu') {
  return venue ? '/admin?'+new URLSearchParams({venue:venue.slug,section}) : '/admin';
}

const orderingUnavailableMessage='Эта функция Вам недоступна, для того чтобы включить Приём заказов, обратитесь к администратору.';
function showOrderingUnavailable() {
  if(document.querySelector('.ordering-unavailable-dialog[open]')) return;
  const modal=element('dialog','','order-dialog ordering-unavailable-dialog');
  const message=element('p',orderingUnavailableMessage);
  message.id='ordering-unavailable-message';
  modal.setAttribute('aria-labelledby',message.id);
  const close=button('Понятно',()=>modal.close());
  modal.append(message,close);
  modal.addEventListener('close',()=>modal.remove(),{once:true});
  document.body.append(modal);
  modal.showModal();
}
async function orderingPermitted(venue) {
  if(me.owner) return true;
  const {settings}=await request('/api/manage/'+venue.slug+'/ordering',{cache:'no-store'});
  return settings.allowed===true;
}
function orderingLink(venue) {
  const tab=link('Приём заказов',cabinetUrl(venue,'ordering'));
  tab.addEventListener('click',event=>{
    if(me.owner || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    attempt(async()=>{
      if(await orderingPermitted(venue)) location.assign(tab.href);
      else showOrderingUnavailable();
    });
  });
  return tab;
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
    const orderOverview=element('p','','admin-muted');
    venues.append(orderOverview);
    request('/api/order-stats').then(data=>{orderOverview.textContent='Онлайн-заказы: '+data.total+' · Новые: '+data.new+' · Выполнено: '+data.completed+' · Оборот: '+adminMoney(data.turnover);}).catch(()=>{});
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
        const confirmed=window.prompt('Удаление ресторана «'+entry.name+'» удалит меню, фотографии, заказы и данные оплат без возможности восстановления. Для подтверждения введите точное название ресторана:');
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
      const switches=element('div','','venue-permissions');
      switches.append(toggle,restaurantOrderingToggle(entry));
      actions.append(switches,remove);
    }
    actions.append(link('Заказы',cabinetUrl(entry,'orders')),link('Оплаты',cabinetUrl(entry,'billing')));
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
        details.hubSource=hubRegistrationSource();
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

function markerEditor(item,photoField,photoControls) {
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
  const fileInput=photoField.querySelector('input');
  const removePhoto=element('input');removePhoto.type='hidden';removePhoto.name='remove-photo';removePhoto.value='0';
  const removeButton=button('Удалить фото',()=>{
    if(fileInput.files?.[0]){
      fileInput.value='';
      if(previewUrl)URL.revokeObjectURL(previewUrl);
      previewUrl='';
    }else if(item?.photo)removePhoto.value='1';
    updatePhoto();
  },'quiet');
  const undo=button('Вернуть сохранённое фото',()=>{
    removePhoto.value='0';updatePhoto();
  },'quiet');
  const photoStatus=element('p','','admin-muted');
  photoControls.append(removePhoto,row(removeButton,undo),photoStatus);
  function updatePhoto(){
    const saved=item?.photo&&removePhoto.value!=='1'?item.photo:'';
    const source=previewUrl||saved;
    frame.hidden=!source;
    if(source)photo.src=source;else photo.removeAttribute('src');
    removeButton.hidden=!source;
    undo.hidden=removePhoto.value!=='1'||!item?.photo;
    photoStatus.textContent=previewUrl?'Выбрано новое фото.':saved?'Сохранённое фото.':
      removePhoto.value==='1'?'Фото будет удалено после сохранения блюда.':'Фото не выбрано.';
  }
  fileInput.addEventListener('change',()=>{
    if(previewUrl)URL.revokeObjectURL(previewUrl);
    const file=fileInput.files?.[0];
    previewUrl=file?URL.createObjectURL(file):'';
    updatePhoto();
  });
  updatePhoto();
  // Revoke a temporary browser URL when the editor closes.
  const cleanup=new MutationObserver(()=>{
    if(!editor.isConnected){if(previewUrl)URL.revokeObjectURL(previewUrl);cleanup.disconnect();}
  });
  cleanup.observe(document.body,{childList:true,subtree:true});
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
  const blocked=section==='ordering' && !(await orderingPermitted(venue));
  if(blocked) {
    section='menu';
    history.replaceState(null,'',cabinetUrl(venue,section));
  }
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
    const tab=key==='ordering'?orderingLink(venue):link(label,cabinetUrl(venue,key));
    if (key===section) tab.setAttribute('aria-current','page');
    nav.append(tab);
  }
  const content=element('section','','admin-card');
  controls.replaceChildren(links,nav,content);
  if (section==='billing') await showBilling(venue,content);
  else if (section==='appearance') await editLogo(venue,content);
  else if (section==='access') showAccess(venue,content);
  else if (section==='orders') await showOrders(venue,content);
  else if (section==='ordering') await showOrdering(venue,content);
  else await manageMenu(venue,content);
  if(blocked) showOrderingUnavailable();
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

function parseMenuImport(raw) {
  const value=String(raw).replace(/^\uFEFF/,'').trim();
  if(!value)throw new Error('Вставьте таблицу с заголовками.');
  const delimiter=value.split(/\r?\n/,1)[0].includes('\t')?'\t':value.split(/\r?\n/,1)[0].includes(';')?';':',';
  const table=[];let row=[],cell='',quoted=false;
  for(let i=0;i<value.length;i++){
    const c=value[i];
    if(c==='"'){
      if(quoted&&value[i+1]==='"'){cell+='"';i++;}
      else if(quoted||!cell.length)quoted=!quoted;
      else cell+=c;
    }else if(!quoted&&c===delimiter){row.push(cell);cell='';}
    else if(!quoted&&(c==='\n'||c==='\r')){if(c==='\r'&&value[i+1]==='\n')i++;row.push(cell);if(row.some(v=>v.trim()))table.push(row);row=[];cell='';}
    else cell+=c;
  }
  if(quoted)throw new Error('Незакрытые кавычки в таблице.');
  row.push(cell);if(row.some(v=>v.trim()))table.push(row);
  const norm=v=>String(v??'').normalize('NFKC').replace(/[\u200b-\u200d\u2060\uFEFF]/g,'').replace(/[\u2010-\u2015\u2212]/g,'-').replace(/ё/gi,'е').trim().toLowerCase().replace(/\s+/g,' ').replace(/\s*-\s*/g,'-');
  const header=table.shift()?.map(norm)||[];
  const col=(...names)=>header.findIndex(v=>names.includes(v));
  const catCol=col('категория','подкатегория','category'),nameCol=col('название','название блюда','name'),priceCol=col('цена','цена, сум','цена, сумм','price');
  const descCol=col('описание','description'),qtyCol=col('количество','кол-во'),unitCol=col('единицы измерения','единица измерения');
  if([catCol,nameCol,priceCol].some(i=>i<0))throw new Error('Не найдены заголовки «Категория», «Название», «Цена».');
  const mapping=new Map();
  for(const [key,labels] of Object.entries({
    'business-lunch':['Бизнес-ланч','Бизнес ланч','Бизнесланч','Бизнес-ланчи','Бизнес ланчи','business-lunch','business lunch','business lunches'],
    combo:['Комбо','Комбо-набор','Комбо-наборы','Комбо набор','Комбо наборы','combo','combos']
  })) {
    for(const label of labels)mapping.set(norm(label),[key,'']);
  }
  for(const [category,sections] of Object.entries(sectionCategories)){
    for(const section of sections){mapping.set(norm(sectionTranslations.ru[section]),[category,section]);mapping.set(norm(section),[category,section]);}
  }
  for(const [label,target] of Object.entries({'пицца (30 см)':['food','pizza'],'хлеб':['food','bread'],'выпечка':['food','pastry'],'горячая выпечка':['food','pastry'],'торты и десерты':['food','desserts'],'соки':['drinks','juices']}))mapping.set(norm(label),target);
  if(table.length<1||table.length>300)throw new Error('Поддерживается от 1 до 300 строк.');
  const data=[],seen=new Set();
  for(const [i,r] of table.entries()){
    const label=norm(r[catCol]),mapped=mapping.get(label);
    let name=String(r[nameCol]??'').trim(),description=String(r[descCol]??'').trim();
    const price=orderAmount(r[priceCol]);
    if(!mapped)throw new Error('Строка '+(i+2)+': неизвестная категория «'+(r[catCol]??'')+'». Проверьте название категории.');
    if(!name)throw new Error('Строка '+(i+2)+': отсутствует название позиции.');
    if(price===null)throw new Error('Строка '+(i+2)+': неверная цена «'+(r[priceCol]??'')+'». Укажите целую сумму в сумах.');
    if(label==='пицца (30 см)'&&!/30\s*см/i.test(name))name+=' (30 см)';
    // Preserve explicitly specified portion sizes where not already present in the title.
    const qty=String(r[qtyCol]??'').trim(),unit=norm(r[unitCol]);
    if(qty&&unit==='штука'&&!/\bшт\b|штук/i.test(name))description=[description,qty+' шт.'].filter(Boolean).join(' · ');
    if(qty&&unit==='грамм'&&!/\d+\s*(?:кг|г)(?:\s|\)|$)/i.test(name))description=[description,qty+' г'].filter(Boolean).join(' · ');
    if(name.length>100||description.length>500)throw new Error('Строка '+(i+2)+': слишком длинное название или описание.');
    const [category,section]=mapped,key=JSON.stringify([category,section,norm(name)]);
    if(seen.has(key))throw new Error('Повторяющаяся позиция: '+name);
    seen.add(key);data.push({category,section,name,price,description});
  }
  return data;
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

// Category covers only need to be large enough for the circular menu preview.
async function prepareCategoryPhoto(file) {
  if (!file?.size) throw new Error('Выберите фотографию.');
  if (file.size>25*1024*1024) throw new Error('Выберите фотографию до 25 МБ.');
  const url=URL.createObjectURL(file);
  try {
    const image=new Image();
    image.src=url;
    try {await image.decode();} catch {throw new Error('Не удалось открыть фотографию. Выберите JPG, PNG или WebP.');}
    const size=Math.min(image.naturalWidth,image.naturalHeight);
    if(!size) throw new Error('Не удалось открыть фотографию.');
    const canvas=document.createElement('canvas');
    canvas.width=canvas.height=Math.min(800,size);
    const ctx=canvas.getContext('2d');
    if(!ctx) throw new Error('Не удалось подготовить фотографию.');
    ctx.fillStyle='#262921';
    ctx.fillRect(0,0,canvas.width,canvas.height);
    ctx.drawImage(image,(image.naturalWidth-size)/2,(image.naturalHeight-size)/2,size,size,0,0,canvas.width,canvas.height);
    for(const quality of [.86,.72,.55]) {
      const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/jpeg',quality));
      if(blob?.size && blob.size<=512*1024) return blob;
    }
    throw new Error('Не удалось уменьшить фотографию. Выберите другой файл.');
  } finally {URL.revokeObjectURL(url);}
}

async function manageMenu(venue,content) {
  const endpoint='/api/manage/'+venue.slug;
  let {items:entries,categoryVisibility:visibility={},businessLunchHours:hours}=await request(endpoint);
  function prepareEntry(entry) {
    return entry.photoId ? {...entry,photo:endpoint+'/photo/'+entry.photoId} : entry;
  }
  entries=entries.map(prepareEntry);
  const coverEditor=element('section','','admin-category-photos');
  coverEditor.append(element('h3','Категории меню'),element('p','Включайте и выключайте категории для гостей. Позиции и фотографии сохраняются. Обложки: JPG, PNG или WebP до 25 МБ. Фото автоматически обрезается до квадрата и уменьшается для загрузки.'));
  for (const key of Object.keys(categories)) {
    const row=element('div','','admin-toolbar');
    const label=element('strong',t(key));
    const state=element('span',visibility[key]!==false?'Включена':'Выключена','admin-muted');
    const control=element('input');control.type='checkbox';control.setAttribute('role','switch');
    control.setAttribute('aria-label','Категория '+t(key));
    control.checked=visibility[key]!==false;
    const toggle=element('label','','restaurant-switch category-switch');toggle.append(control,state);
    const heading=element('div','','admin-category-heading');heading.append(label,toggle);
    control.onchange=async()=>{
      control.disabled=true;
      await attempt(async()=>{
        const result=await request(endpoint+'/category-visibility',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({category:key,enabled:control.checked})});
        visibility=result.categoryVisibility;
        status.textContent=t(key)+' · '+(visibility[key]?'категория включена':'категория выключена');
      });
      control.checked=visibility[key]!==false;
      state.textContent=control.checked?'Включена':'Выключена';
      control.disabled=false;
    };
    const preview=element('img');
    preview.style.cssText='width:76px;height:76px;object-fit:cover;border-radius:50%';
    const photoUrl=endpoint+'/category-photo/'+key;
    preview.alt='Фото категории '+t(key);
    preview.hidden=true;
    preview.onload=()=>preview.hidden=false;
    preview.onerror=()=>preview.hidden=true;
    preview.src=photoUrl;
    const file=element('input');
    file.type='file';
    file.accept='image/jpeg,image/png,image/webp';
    file.setAttribute('aria-label','Фото категории '+t(key));
    const save=button('Сохранить фото',async()=>{
      save.disabled=true;
      remove.disabled=true;
      file.disabled=true;
      try {
        status.textContent='Подготовка фото категории «'+t(key)+'»…';
        const photo=await prepareCategoryPhoto(file.files?.[0]);
        const data=new FormData();
        data.append('photo',photo,'category.jpg');
        status.textContent='Загрузка фото категории «'+t(key)+'»…';
        const result=await request(photoUrl,{method:'POST',body:data});
        if(!result.photo) throw new Error('Сервер не подтвердил сохранение фото. Обновите приложение.');
        preview.src=photoUrl+'?v='+Date.now();
        file.value='';
        status.textContent='Фото категории «'+t(key)+'» обновлено.';
      } finally {save.disabled=false;remove.disabled=false;file.disabled=false;}
    });
    const remove=button('Удалить фото',async()=>{
      await request(endpoint+'/category-photo/'+key,{method:'DELETE'});
      preview.hidden=true;
      status.textContent='Фото категории удалено.';
    },'quiet');
    row.classList.add('admin-category-row');
    row.append(heading,preview,file,save,remove);
    if(key==='business-lunch') {
      const schedule=element('div','','admin-lunch-hours');
      schedule.append(element('strong','График бизнес-ланча'));
      const days=element('select');
      days.setAttribute('aria-label','Дни бизнес-ланча');
      for(const [value,label] of [['','Не показывать график'],['weekdays','По будням'],['daily','Ежедневно'],['weekends','По выходным']]) {
        const option=element('option',label);option.value=value;days.append(option);
      }
      days.value=hours?.days??'';
      const start=element('input'),end=element('input');
      start.type=end.type='time';
      start.setAttribute('aria-label','Начало бизнес-ланча');end.setAttribute('aria-label','Окончание бизнес-ланча');
      start.value=hours?.from??'11:00';end.value=hours?.to??'16:00';
      const sync=()=>{start.disabled=end.disabled=!days.value;};
      days.onchange=sync;sync();
      const saveHours=button('Сохранить график',async()=>{
        saveHours.disabled=true;
        try {
          const value=days.value?{days:days.value,from:start.value,to:end.value}:null;
          const result=await request(endpoint+'/business-lunch-hours',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({hours:value})});
          hours=result.businessLunchHours;
          status.textContent=hours?'График бизнес-ланча сохранён.':'График бизнес-ланча скрыт.';
        } finally {saveHours.disabled=false;}
      });
      schedule.append(days,start,end,saveHours);
      row.append(schedule);
    }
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
  const importer=button('Импорт из Excel',()=>openImport(),'quiet');
  toolbar.append(search,add,repair,importer);
  const qr=element('div');
  const progress=element('p','','admin-muted translation-progress');
  progress.setAttribute('aria-live','polite');
  content.append(element('h2','Меню'),coverEditor,toolbar,progress,editor,list,qr);
  let refreshing=false;
  const poll=setInterval(async()=>{
    if(!list.isConnected){clearInterval(poll);return;}
    if(refreshing||!editor.hidden||!entries.some(entry=>missingCount(entry)))return;
    refreshing=true;
    try{
      const latest=await request(endpoint);
      if(!list.isConnected||!editor.hidden)return;
      const next=latest.items.map(prepareEntry);
      if(JSON.stringify(entries)!==JSON.stringify(next)){entries=next;drawEntries();}
    }catch{}finally{refreshing=false;}
  },5000);

  filter.onchange=drawEntries;
  search.oninput=drawEntries;
  drawEntries();

  function closeEditor() {
    editor.hidden=true;
    editor.replaceChildren();
  }

  function openImport() {
    if(!editor.hidden) {status.textContent='Сначала закройте редактирование позиции.';return;}
    const text=element('textarea');text.rows=9;text.placeholder='Вставьте таблицу из Excel, включая заголовки';
    text.setAttribute('aria-label','Таблица Excel');
    const input=element('input');input.type='file';input.accept='.tsv,.txt,.csv,text/tab-separated-values,text/csv';
    input.setAttribute('aria-label','Файл CSV или TSV');
    const preview=element('div'),summary=element('p','','admin-muted');
    preview.className='admin-items';preview.style.maxHeight='320px';preview.style.overflow='auto';
    let prepared=[];
    const save=button('Загрузить позиции',async()=>{
      if(!prepared.length)throw new Error('Сначала проверьте таблицу.');
      save.disabled=true;check.disabled=true;text.disabled=true;input.disabled=true;
      try {
        const result=await request(endpoint+'/import-menu',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({items:prepared})});
        const {items}=await request(endpoint);entries=items.map(prepareEntry);filter.value='';search.value='';drawEntries();
        status.textContent='Добавлено: '+result.created+' · Уже были: '+result.skipped.length+' · Различия цен: '+result.conflicts.length+(result.conflicts.length?' ('+result.conflicts.join(', ')+')':'')+'. Переводы выполняются автоматически.';
        closeEditor();
      }finally{save.disabled=false;check.disabled=false;text.disabled=false;input.disabled=false;}
    });save.disabled=true;
    const check=button('Проверить таблицу',()=>{
      prepared=[];save.disabled=true;preview.replaceChildren();summary.textContent='';
      prepared=parseMenuImport(text.value);
      const counts={};
      for(const item of prepared){
        const title=sectionName(item.section)||t(item.category);
        counts[title]=(counts[title]||0)+1;
        const line=element('div','','admin-item');line.append(element('strong',item.name),element('span',title,'admin-muted'),element('strong',Number(item.price).toLocaleString('ru-RU')+' сум'));
        preview.append(line);
      }
      summary.textContent=prepared.length+' позиций · '+Object.entries(counts).map(([key,n])=>key+': '+n).join(' · ');
      save.disabled=false;
    });
    text.oninput=()=>{prepared=[];save.disabled=true;summary.textContent='Таблица изменена. Проверьте её снова.';preview.replaceChildren();};
    input.onchange=()=>attempt(async()=>{const file=input.files?.[0];if(!file)return;if(file.size>300000)throw new Error('Файл слишком большой.');text.value=await file.text();text.oninput();});
    editor.replaceChildren(element('h3','Импорт меню из Excel'),element('p','Скопируйте таблицу вместе с заголовками «Категория», «Название», «Цена». Можно использовать таблицу Яндекс Карт. Или загрузите CSV/TSV. Уже существующие позиции не перезаписываются.','admin-muted'),input,text,check,summary,preview,save,button('Отмена',closeEditor,'quiet'));
    editor.hidden=false;text.focus();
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
    const photoControls=element('div','','dish-photo-controls');photoControls.append(photoField);
    const markersField=markerEditor(entry,photoField,photoControls);
    const fields=form('Сохранить',[
      field('Название · русский','name',{value:entry?.name,maxlength:100}),
      (()=>{const details=element('details','','translation-fields');details.append(element('summary','Переводы названий · открыть для проверки или редактирования'));for(const [code,lang] of Object.entries(languages)){if(code!=='ru')details.append(field('Название · '+lang.name,'name-'+code,{value:entry?.names?.[code],maxlength:240,required:false}));}return details;})(),
      categoryField,
      sectionField,
      field('Цена','price',{value:entry?.price,maxlength:32,placeholder:'45 000 сум'}),
      field('Описание · основной язык','description',{type:'textarea',value:entry?.description,maxlength:500,required:false}),
      (()=>{const details=element('details','','translation-fields');details.append(element('summary','Переводы описаний · открыть для проверки или редактирования'));for(const [code,lang] of Object.entries(languages)){if(code!=='ru')details.append(field('Описание · '+lang.name,'description-'+code,{type:'textarea',value:entry?.descriptions?.[code],maxlength:1500,required:false}));}return details;})(),
      nutritionEditor(entry),
      photoControls,
      markersField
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
    // An editor opened before a background translation finished must never
    // submit old translations as if they belonged to a changed Russian source.
    for(const [source,prefix] of [['name','name-'],['description','description-']]) {
      const input=fields.elements.namedItem(source);
      let previous=input.value.trim();
      input.addEventListener('input',()=>{
        const value=input.value.trim();
        if(value===previous)return;
        previous=value;
        for(const code of activeCodes)fields.elements.namedItem(prefix+code).value='';
      });
    }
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
    const incomplete=entries.filter(entry=>missingCount(entry)).length;
    const summary=entries.length?'Перевод: '+(entries.length-incomplete)+' из '+entries.length+' позиций готовы на всех 7 языках.':'';
    if(progress.textContent!==summary)progress.textContent=summary;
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
      if(missingCount(entry))copy.append(element('span','Перевод: '+(7-activeCodes.filter(code=>missingCount(entry,code)).length)+'/7 языков','admin-muted'));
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
const backgroundColors=["#800020", "#808080", "#F2C94C", "#A8D94F", "#77784B", "#C4C3A1", "#B9DFF2", "#A02070", "#7041A8", "#65AFE8", "#808000", "#343A40"];
function setBackgroundColor(node,color) {
  node.style.setProperty('--menu-background','linear-gradient('+color+','+color+')');
  // Keep the light menu text readable on bright colors.
  node.classList.add('preset-menu-background');
}
function applyMenuBackground() {
  const value=restaurant?.background;
  document.body.classList.remove('preset-menu-background');
  if(!adminPage && slug && backgroundColors.includes(value)) {
    setBackgroundColor(document.body,value);
    return;
  }
  // Only accept the same restaurant's server-generated asset URL.
  const path='/api/restaurants/'+slug+'/background';
  if(!adminPage && slug && typeof value==='string' && (value===path || value.startsWith(path+'?v='))) {
    const url=new URL(value,location.origin);
    document.body.style.setProperty('--menu-background','url('+JSON.stringify(url.pathname+url.search)+')');
  } else document.body.style.removeProperty('--menu-background');
}
const reviewPlatforms={google:'Google Maps',yandex:'Яндекс Карты',gis:'2ГИС',tripadvisor:'Tripadvisor'};
const socialWords={
  ru:['Оставьте отзыв','Оставьте отзыв о нас','Выберите удобную для вас платформу','Закрыть'],
  uz:['Fikr qoldiring','Biz haqimizda fikr qoldiring','Oʻzingizga qulay platformani tanlang','Yopish'],
  en:['Leave a review','Leave us a review','Choose your preferred platform','Close'],
  tg:['Назари худро нависед','Дар бораи мо назар нависед','Платформаи бароятон мувофиқро интихоб кунед','Пӯшидан'],
  tr:['Yorum bırakın','Bize yorum bırakın','Tercih ettiğiniz platformu seçin','Kapat'],
  zh:['留下评价','欢迎评价我们','请选择您喜欢的平台','关闭'],
  es:['Deja una reseña','Déjanos una reseña','Elige la plataforma que prefieras','Cerrar']
};
const reviewPlatformNames={
  ru:reviewPlatforms,
  uz:{google:'Google Maps',yandex:'Yandex Maps',gis:'2GIS',tripadvisor:'Tripadvisor'},
  en:{google:'Google Maps',yandex:'Yandex Maps',gis:'2GIS',tripadvisor:'Tripadvisor'},
  tg:{google:'Google Maps',yandex:'Яндекс Харитаҳо',gis:'2GIS',tripadvisor:'Tripadvisor'},
  tr:{google:'Google Haritalar',yandex:'Yandex Haritalar',gis:'2GIS',tripadvisor:'Tripadvisor'},
  zh:{google:'谷歌地图',yandex:'Yandex 地图',gis:'2GIS',tripadvisor:'Tripadvisor'},
  es:{google:'Google Maps',yandex:'Yandex Maps',gis:'2GIS',tripadvisor:'Tripadvisor'}
};
function externalSocialLink(label,url) {
  const a=link(label,url);
  a.target='_blank';a.rel='noopener noreferrer';
  return a;
}
function openReviewDialog() {
  const entries=Object.entries(reviewPlatforms).filter(([key])=>restaurant?.socialLinks?.[key]);
  if(!entries.length||$('.review-dialog[open]')) return;
  const words=socialWords[languageCode]??socialWords.ru;
  const modal=element('dialog','','order-dialog review-dialog');
  const heading=element('h2',words[1]);heading.id='review-dialog-title';
  modal.setAttribute('aria-labelledby',heading.id);
  modal.append(heading,element('p',words[2],'admin-muted'));
  const list=element('div','','review-platforms');
  for(const [key,label] of entries) {
    const a=externalSocialLink(reviewPlatformNames[languageCode]?.[key]??label,restaurant.socialLinks[key]);a.className='review-platform';
    const arrow=element('span','›');arrow.setAttribute('aria-hidden','true');a.append(arrow);
    list.append(a);
  }
  modal.append(list,button(words[3],()=>modal.close(),'quiet'));
  modal.addEventListener('close',()=>modal.remove(),{once:true});
  document.body.append(modal);modal.showModal();
}
function renderSocialLinks() {
  if(adminPage||!slug||dishId) return;
  const heading=$('.menu-heading');
  if(!heading) return;
  const links=restaurant?.socialLinks??{};
  const old=heading.querySelector('.menu-social-links');
  const signature=JSON.stringify([languageCode,links]);
  if(old?.dataset.signature===signature) return;
  old?.remove();
  $('.review-dialog[open]')?.close();
  const bar=element('div','','menu-social-links');bar.dataset.signature=signature;
  if(links.instagram) {
    const a=externalSocialLink('Instagram',links.instagram);a.className='quiet menu-social-link';
    const icon=element('span','','instagram-icon');icon.setAttribute('aria-hidden','true');a.prepend(icon);bar.append(a);
  }
  if(Object.keys(reviewPlatforms).some(key=>links[key])) {
    const words=socialWords[languageCode]??socialWords.ru;
    const review=button(words[0],openReviewDialog,'quiet menu-social-link');
    const icon=element('span','☆','review-star');icon.setAttribute('aria-hidden','true');review.prepend(icon);bar.append(review);
  }
  if(bar.childElementCount) heading.append(bar);
}
function socialEditor(manager,initial) {
  const section=element('section','','background-editor social-editor');
  section.append(element('h2','Социальные сети и отзывы'));
  const current=initial??{};
  const reviewToggle=orderCheckbox('Показывать кнопку «Оставьте отзыв»',current.reviewsEnabled===true);
  const rows=Object.entries({instagram:'Instagram',...reviewPlatforms}).map(([key,label])=>{
    const box=element('div','','social-editor-row');
    const toggle=orderCheckbox('Показывать '+label,current[key]?.enabled===true);
    const urlField=field('Ссылка · '+label,key,{type:'url',required:false,maxlength:2048,value:current[key]?.url??'',placeholder:'https://'});
    box.append(toggle,urlField);
    return {key,box,toggle:toggle.querySelector('input'),input:urlField.querySelector('input')};
  });
  const instagram=rows[0],reviews=rows.slice(1);
  section.append(form('Сохранить ссылки',[instagram.box,reviewToggle,...reviews.map(row=>row.box)],async()=>{
    const body={reviewsEnabled:reviewToggle.querySelector('input').checked};
    for(const row of rows) body[row.key]={enabled:row.toggle.checked,url:row.input.value.trim()};
    const result=await request(manager+'/social-links',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
    Object.assign(current,result.socialLinks);
    status.textContent='Ссылки сохранены.';
  }));
  return section;
}
async function editLogo(venue,content) {
  const manager='/api/manage/'+venue.slug;
  const {restaurant:details}=await request(manager+'/appearance');
  const endpoint=manager+'/logo';

  let background=details.background;
  const social=details.socialLinks??{};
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
    const section=element('section','','background-editor');
    section.append(element('h2','Фон меню'),element('p','Выберите фон или загрузите изображение','admin-muted'));
    const preview=element('div','','background-preview');
    if(backgroundColors.includes(background)) setBackgroundColor(preview,background);
    else if(background) preview.style.setProperty('--menu-background','url('+JSON.stringify(manager+'/background?'+background.split('?')[1])+')');
    preview.append(element('strong',venue.name),element('small','Предпросмотр фона'));
    const palette=element('div','','background-palette');
    palette.setAttribute('role','group');
    palette.setAttribute('aria-label','Выберите фон');
    backgroundColors.forEach((color,i)=>{
      const swatch=button('',async()=>{
        const result=await request(manager+'/background',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({color})});
        background=result.background;
        render(logo);
        status.textContent='Фон сохранён.';
      },'background-swatch');
      swatch.style.setProperty('--swatch',color);
      swatch.setAttribute('aria-label','Фон '+(i+1));
      swatch.setAttribute('aria-pressed',String(background===color));
      palette.append(swatch);
    });
    section.append(palette,preview,form('Сохранить фон',[field('Изображение · JPG, PNG или WebP до 4 МБ','background',{type:'file'})],async body=>{
      const result=await request(manager+'/background',{method:'POST',body});
      background=result.background;
      render(logo);
      status.textContent='Фон сохранён.';
    }));
    if(background) section.append(button('Вернуть стандартный фон',async()=>{
      await request(manager+'/background',{method:'DELETE'});
      background='';
      render(logo);
      status.textContent='Стандартный фон восстановлен.';
    },'quiet'));
    content.append(section,socialEditor(manager,social));
  }

  render(details.logo);
}
async function refreshMenu() {
  const data=await request('/api/restaurants/'+slug);
  restaurant=data.restaurant;
  applyMenuBackground();
  items=data.items;
  categoryPhotos=data.categoryPhotos ?? {};
  renderCartBar();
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
  if (restaurant) renderCartBar();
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
    items=data.items;restaurant=data.restaurant;categoryPhotos=data.categoryPhotos??{};applyMenuBackground();renderCartBar();
    if(dishId) showDish(items.find(item=>item.id===dishId));
    else draw();
  }).catch(()=>{});
};
// Online ordering: the original photo menu remains unchanged when ordering is off.
const orderWords={
 ru:['В корзину','Корзина','Заказать','Количество','Удалить','Ваше имя','Телефон','Получение','Доставка','Самовывоз','Предзаказ','Оплата','Наличными','Картой при получении','Адрес доставки','Время (необязательно)','Комментарий','Итого','Доставка','Минимальная сумма','Отправить заказ','Закрыть','Заказ','Отслеживать заказ','Новый','Готовится','Готов','В доставке','Выполнен','Отменён','Сейчас заказы не принимаются','Нет в наличии','Корзина пуста','Обновите меню и проверьте заказ','Сум','Заказ отправлен','Примерное время приготовления','мин','Комментарий к блюду','Открыть в Telegram','Ваши заказы'],
 en:['Add to cart','Cart','Order','Quantity','Remove','Your name','Phone','Fulfilment','Delivery','Pickup','Dine-in preorder','Payment','Cash','Card on receipt','Delivery address','Time (optional)','Comment','Total','Delivery','Minimum order','Place order','Close','Order','Track order','New','Preparing','Ready','Out for delivery','Completed','Cancelled','Orders are currently closed','Unavailable','Cart is empty','Refresh the menu and check your order','UZS','Order submitted','Estimated preparation time','min','Item note','Open in Telegram','Your orders'],
 uz:['Savatga','Savat','Buyurtma','Miqdor','Oʻchirish','Ismingiz','Telefon','Olish usuli','Yetkazib berish','Olib ketish','Oldindan buyurtma','Toʻlov','Naqd','Qabul qilishda karta','Yetkazish manzili','Vaqt (ixtiyoriy)','Izoh','Jami','Yetkazish','Minimal buyurtma','Buyurtma yuborish','Yopish','Buyurtma','Buyurtmani kuzatish','Yangi','Tayyorlanmoqda','Tayyor','Yetkazilmoqda','Bajarildi','Bekor qilindi','Hozir buyurtmalar qabul qilinmaydi','Mavjud emas','Savat boʻsh','Menyuni yangilang va buyurtmani tekshiring','soʻm','Buyurtma yuborildi','Taxminiy tayyorlash vaqti','daq','Taomga izoh','Telegramda ochish','Buyurtmalaringiz'],
 tg:['Ба сабад','Сабад','Фармоиш','Миқдор','Нест кардан','Номи шумо','Телефон','Тарзи қабул','Расондан','Худбарӣ','Фармоиши пешакӣ','Пардохт','Нақд','Бо корт ҳангоми қабул','Суроғаи расондан','Вақт (ихтиёрӣ)','Шарҳ','Ҳамагӣ','Расондан','Ҳадди ақали фармоиш','Фиристодани фармоиш','Пӯшидан','Фармоиш','Пайгирии фармоиш','Нав','Омода мешавад','Омода','Дар роҳ','Иҷро шуд','Бекор шуд','Ҳоло фармоиш қабул намешавад','Дастрас нест','Сабад холӣ аст','Менюро нав кунед ва фармоишро санҷед','сӯм','Фармоиш фиристода шуд','Вақти тахминии тайёркунӣ','дақ','Шарҳи таом','Дар Telegram кушодан','Фармоишҳои шумо'],
 tr:['Sepete ekle','Sepet','Sipariş','Miktar','Kaldır','Adınız','Telefon','Teslim alma','Teslimat','Gel al','Ön sipariş','Ödeme','Nakit','Teslimatta kart','Teslimat adresi','Saat (isteğe bağlı)','Not','Toplam','Teslimat','Asgari sipariş','Sipariş ver','Kapat','Sipariş','Siparişi takip et','Yeni','Hazırlanıyor','Hazır','Yolda','Tamamlandı','İptal edildi','Şu anda sipariş alınmıyor','Mevcut değil','Sepet boş','Menüyü yenileyin ve siparişi kontrol edin','UZS','Sipariş gönderildi','Tahmini hazırlama süresi','dk','Yemek notu','Telegram’da aç','Siparişleriniz'],
 zh:['加入购物车','购物车','下单','数量','删除','姓名','电话','取餐方式','配送','自取','到店预订','支付方式','现金','取餐时刷卡','配送地址','时间（选填）','备注','合计','配送费','最低订单金额','提交订单','关闭','订单','跟踪订单','新订单','制作中','已备好','配送中','已完成','已取消','暂不接受订单','暂时缺货','购物车为空','请刷新菜单并检查订单','苏姆','订单已提交','预计准备时间','分钟','菜品备注','在 Telegram 中打开','您的订单'],
 es:['Añadir al carrito','Carrito','Pedir','Cantidad','Eliminar','Tu nombre','Teléfono','Modalidad','Entrega','Recogida','Pedido anticipado','Pago','Efectivo','Tarjeta al recibir','Dirección de entrega','Hora (opcional)','Comentario','Total','Entrega','Pedido mínimo','Enviar pedido','Cerrar','Pedido','Seguir pedido','Nuevo','En preparación','Listo','En reparto','Completado','Cancelado','No se aceptan pedidos ahora','No disponible','Carrito vacío','Actualiza el menú y revisa el pedido','UZS','Pedido enviado','Tiempo estimado de preparación','min','Nota del plato','Abrir en Telegram','Tus pedidos']
};
const ow=i=>(orderWords[languageCode]||orderWords.ru)[i];
const orderStatusIndex={new:24,preparing:25,ready:26,delivering:27,completed:28,cancelled:29};
const orderTypeIndex={delivery:8,pickup:9,preorder:10};
const orderPaymentIndex={cash:12,card:13};
const orderMoney=n=>Number(n).toLocaleString(languageCode==='zh'?'zh-CN':languageCode==='tg'?'ru-RU':languageCode)+' '+ow(34);
const orderApi=(path,body)=>request(path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
const orderAmount=value=>{
  const raw=String(value??'').trim().replace(/\s*(?:сум(?:ов)?|so[‘’'ʻʼ]?m|uzs|сўм)\s*$/i,'').trim();
  if(!/^(?:\d+|\d{1,3}(?:[ \u00a0\u202f]\d{3})+)$/.test(raw)) return null;
  const n=Number(raw.replace(/\s/g,''));
  return Number.isSafeInteger(n)&&n>0&&n<=1000000000?n:null;
};
const cartKey='menucase-cart:'+slug,trackKey='menucase-orders:'+slug;
function orderStored(key,fallback) {try{return JSON.parse(localStorage.getItem(key))??fallback;}catch{return fallback;}}
function orderStore(key,data) {try{localStorage.setItem(key,JSON.stringify(data));}catch{}}
let cart=orderStored(cartKey,{});
if(!cart||typeof cart!=='object'||Array.isArray(cart)) cart={};
let tracked=orderStored(trackKey,[]);
if(!Array.isArray(tracked)) tracked=[];
let pendingOrder=orderStored(trackKey+':pending',null);
if(!pendingOrder?.id||!pendingOrder?.token)pendingOrder=null;
let orderDialog,orderPoll;
function cartItems() {
 return Object.entries(cart).map(([id,line])=>({item:items.find(x=>x.id===id),id,quantity:line?.quantity,comment:line?.comment||''})).filter(x=>Number.isInteger(x.quantity)&&x.quantity>0&&x.quantity<=99);
}
function orderAvailable(item) {return item&&item.category!=='other'&&restaurant?.categoryVisibility?.[item.category]!==false&&orderAmount(item.price)!==null&&!restaurant?.ordering?.stopList?.includes(item.id);}
function orderButtons(item) {
 if(!restaurant?.ordering?.enabled||item.category==='other'||restaurant?.categoryVisibility?.[item.category]===false) return null;
 const area=element('div','','order-item-actions');
 if(!restaurant.ordering.open) {area.append(element('small',ow(30)));return area;}
 if(!orderAvailable(item)) {area.append(element('small',ow(31)));return area;}
 const count=cart[item.id]?.quantity||0;
 const add=button(ow(0)+(count?' · '+count:''),()=>{
   const current=cart[item.id]||{quantity:0,comment:''};
   cart[item.id]={...current,quantity:Math.min(99,current.quantity+1)};
   persistCart();
   area.replaceWith(orderButtons(item));
 });
 area.append(add);return area;
}
function persistCart(){orderStore(cartKey,cart);renderCartBar();}
function orderDialogClose(){clearInterval(orderPoll);orderDialog?.close();}
function renderCartBar(){
 const old=document.querySelector('.order-cart-bar');
 if(!restaurant?.ordering?.enabled&&!tracked.length&&!pendingOrder){old?.remove();document.body.classList.remove('has-order-bar');return;}
 const bar=element('aside','','order-cart-bar');
 const lines=cartItems(),count=lines.reduce((n,x)=>n+x.quantity,0),total=lines.reduce((n,x)=>n+(orderAmount(x.item?.price)||0)*x.quantity,0);
 if(restaurant?.ordering?.enabled){
   bar.append(button(ow(1)+' · '+count+' · '+orderMoney(total),openCart));
   if(restaurant.ordering.bot) {const botLink=link(ow(39),'https://t.me/'+restaurant.ordering.bot+'?start='+slug);botLink.className='quiet order-bot-link';bar.append(botLink);}
 }
 if(tracked.length||pendingOrder) bar.append(button(ow(23),openTracking,'quiet'));
 if(old) old.replaceWith(bar);else document.body.append(bar);
 document.body.classList.add('has-order-bar');
}
function orderModal(title){
 clearInterval(orderPoll);
 if(!orderDialog){
   orderDialog=element('dialog','','order-dialog');
   orderDialog.addEventListener('close',()=>clearInterval(orderPoll));
   document.body.append(orderDialog);
 }
 const heading=element('div','','order-modal-heading');
 heading.append(element('h2',title),button(ow(21),orderDialogClose,'quiet'));
 orderDialog.replaceChildren(heading);
 if(!orderDialog.open) orderDialog.showModal();
 return orderDialog;
}
function orderChoice(label,name,values,labels){
 const el=element('label',label),select=element('select');select.name=name;select.required=true;
 for(const value of values){const option=element('option',ow(labels[value]));option.value=value;select.append(option);}
 el.append(select);return el;
}
function orderNoticeText(parent,message){const p=element('p',message,'order-feedback');p.setAttribute('role','alert');parent.append(p);return p;}
function openCart(){
 const modal=orderModal(ow(1)),s=restaurant.ordering,lines=cartItems();
 if(!s?.enabled||!s.open){orderNoticeText(modal,ow(30));return;}
 if(!lines.length){modal.append(element('p',ow(32)));return;}
 let valid=true,subtotal=0;
 const list=element('div','','order-cart-lines');
 for(const x of lines){
   const price=orderAmount(x.item?.price),available=orderAvailable(x.item);
   if(!available) valid=false;else subtotal+=price*x.quantity;
   const card=element('div','','order-cart-line'),title=element('strong',x.item?dishName(x.item):ow(31));
   const controls=element('div','','order-qty');
   const qty=element('input');qty.type='number';qty.min=1;qty.max=99;qty.value=x.quantity;qty.setAttribute('aria-label',ow(3));
   const change=n=>{cart[x.id].quantity=Math.max(1,Math.min(99,Math.trunc(n)));persistCart();openCart();};
   qty.onchange=()=>change(Number(qty.value)||1);
   controls.append(button('−',()=>change(x.quantity-1),'quiet'),qty,button('+',()=>change(x.quantity+1),'quiet'),
     button(ow(4),()=>{delete cart[x.id];persistCart();openCart();},'quiet'));
   card.append(title,element('span',available?orderMoney(price*x.quantity):ow(31),'price'),controls);
   const note=field(ow(38),'note',{value:x.comment,required:false,maxlength:200});
   note.querySelector('input').oninput=e=>{cart[x.id].comment=e.target.value;orderStore(cartKey,cart);};
   card.append(note);list.append(card);
 }
 modal.append(list);
 if(!valid){orderNoticeText(modal,ow(33));return;}
 if(subtotal<s.minimum){orderNoticeText(modal,ow(19)+': '+orderMoney(s.minimum));return;}
 const checkout=element('form','','order-checkout');
 const type=orderChoice(ow(7),'type',s.types,orderTypeIndex),payment=orderChoice(ow(11),'payment',s.payments,orderPaymentIndex);
 const name=field(ow(5),'name',{maxlength:80}),phone=field(ow(6),'phone',{type:'tel',maxlength:30,placeholder:'+998 90 123 45 67'});
 name.querySelector('input').autocomplete='name';phone.querySelector('input').autocomplete='tel';
 const address=field(ow(14),'address',{maxlength:250,required:false});
 const time=field(ow(15),'time',{type:'time',required:false}),comment=field(ow(16),'comment',{type:'textarea',maxlength:500,required:false});
 const totals=element('div','','order-totals'),feedback=element('p','','order-feedback');feedback.setAttribute('role','alert');
 const submit=element('button',ow(20));submit.type='submit';
 const selected=type.querySelector('select');
 function updateTotals(){const isDelivery=selected.value==='delivery';address.hidden=!isDelivery;address.querySelector('input').required=isDelivery;
   totals.replaceChildren(element('span',ow(18)+': '+orderMoney(isDelivery?s.deliveryFee:0)),element('strong',ow(17)+': '+orderMoney(subtotal+(isDelivery?s.deliveryFee:0))),
     element('small',ow(36)+': '+s.prepMinutes+' '+ow(37)));}
 selected.onchange=updateTotals;updateTotals();
 checkout.append(name,phone,type,address,time,payment,comment,totals,feedback,submit);
 checkout.onsubmit=async e=>{
   e.preventDefault();submit.disabled=true;feedback.textContent='';
   try{
     const data=Object.fromEntries(new FormData(checkout));
     if(!/^\+[1-9]\d{7,14}$/.test(data.phone.replace(/[\s()-]/g,''))) {feedback.textContent=ow(6)+': +998 90 123 45 67';return;}
     if(!pendingOrder) {
       const hex=()=>crypto.randomUUID().replaceAll('-','');
       pendingOrder={id:hex(),token:hex()+hex()};
       orderStore(trackKey+':pending',pendingOrder);
     }
     const {order}=await orderApi('/api/orders/'+slug,{...data,...pendingOrder,lines:lines.map(x=>({id:x.id,price:orderAmount(x.item.price),quantity:x.quantity,comment:cart[x.id].comment||''})),
       total:subtotal+(data.type==='delivery'?s.deliveryFee:0)});
     tracked=[{id:order.id,token:pendingOrder.token},...tracked.filter(x=>x.id!==order.id)].slice(0,20);
     orderStore(trackKey,tracked);pendingOrder=null;orderStore(trackKey+':pending',null);cart={};persistCart();
     if(dishId) showDish(items.find(x=>x.id===dishId));else updateSelection();
     openTracking(ow(35));
   }catch(e){feedback.textContent=ow(33)+(languageCode==='ru'?' · '+e.message:'');}
   finally{submit.disabled=false;}
 };
 modal.append(checkout);
}
function openTracking(message=''){
 const modal=orderModal(ow(40)),list=element('div','','order-cart-lines');
 if(message) modal.append(element('p',message,'price'));
 modal.append(list);
 let loading=false;
 const refresh=async()=>{
   if(loading||!modal.open) return;loading=true;
   try{
     const records=[...tracked];
     if(pendingOrder&&!records.some(x=>x.id===pendingOrder.id)) records.unshift(pendingOrder);
     const result=await Promise.all(records.map(async record=>{
       try {const {order}=await request('/api/orders/'+slug+'/'+record.id,{headers:{Authorization:'Bearer '+record.token}});
         const card=element('div','','order-cart-line');
         card.append(element('strong',ow(22)+' №'+order.number),element('span',ow(orderStatusIndex[order.status]),'order-state order-state-'+order.status),element('span',orderMoney(order.total)));
         if(pendingOrder?.id===record.id){tracked=[record,...tracked];orderStore(trackKey,tracked);pendingOrder=null;orderStore(trackKey+':pending',null);cart={};persistCart();}
         return card;
       }catch{return null;}
     }));
     if(!modal.open||!list.isConnected)return;
     list.replaceChildren(...result.filter(Boolean));
     if(!list.children.length) list.append(element('p',ow(33)));
   }finally{loading=false;}
 };
 refresh();orderPoll=setInterval(refresh,5000);
}
const adminOrderLabels={new:'Новый',preparing:'Готовится',ready:'Готов',delivering:'В доставке',completed:'Выполнен',cancelled:'Отменён'};
const adminOrderActions={preparing:'Принять заказ',ready:'Заказ готов',delivering:'Передать в доставку',completed:'Выполнен',cancelled:'Отклонить / отменить'};
const adminOrderType={delivery:'Доставка',pickup:'Самовывоз',preorder:'Предзаказ'};
const adminOrderPayment={cash:'Наличными',card:'Картой при получении'};
const adminMoney=n=>Number(n).toLocaleString('ru-RU')+' сум';
function adminOrderNext(o){return o.status==='new'?['preparing','cancelled']:o.status==='preparing'?['ready','cancelled']:o.status==='ready'?(o.type==='delivery'?['delivering','cancelled']:['completed','cancelled']):o.status==='delivering'?['completed','cancelled']:[];}
function orderCheckbox(label,checked=false){const el=element('label',label,'restaurant-switch'),input=element('input');input.type='checkbox';input.checked=checked;input.setAttribute('role','switch');el.prepend(input);return el;}
function restaurantOrderingToggle(entry) {
  const toggle=orderCheckbox('Приём заказов',entry.ordering?.allowed===true);
  const input=toggle.querySelector('input');
  input.setAttribute('aria-label','Приём заказов · '+entry.name);
  input.onchange=async()=>{
    input.disabled=true;
    try {
      await attempt(async()=>{
        const {settings}=await orderApi('/api/manage/'+entry.slug+'/ordering',{action:'permission',allowed:input.checked});
        entry.ordering=settings;
        status.textContent=entry.name+' · '+(settings.allowed?'Приём заказов разрешён.':'Приём заказов отключён.');
      });
    } finally {
      input.checked=entry.ordering?.allowed===true;
      input.disabled=false;
    }
  };
  return toggle;
}
async function showOrdering(venue,content){
 const endpoint='/api/manage/'+venue.slug+'/ordering';
 let {settings:s,botConfigured,bot}=await request(endpoint,{cache:'no-store'});
 if(!me.owner && !s.allowed) {
   await manage(venue,'menu');
   history.replaceState(null,'',cabinetUrl(venue,'menu'));
   showOrderingUnavailable();
   return;
 }
 content.replaceChildren(element('h2','Приём онлайн-заказов'));
 if(me.owner){
   const permission=orderCheckbox('Разрешить онлайн-заказы ресторану',s.allowed);
   const input=permission.querySelector('input');
   input.onchange=async()=>{input.disabled=true;await attempt(async()=>{await orderApi(endpoint,{action:'permission',allowed:input.checked});await showOrdering(venue,content);});input.disabled=false;};
   content.append(permission);
 }
 const active=orderCheckbox('Принимать онлайн-заказы',s.enabled);
 active.querySelector('input').disabled=!s.allowed;
 const activeInput=active.querySelector('input');
 content.append(active,element('p',s.allowed?'При выключении кнопки заказа скрываются у гостей. История сохраняется.':'Онлайн-заказы должен разрешить системный администратор.','admin-muted'));
 const tg=element('section','','order-settings-section');
 tg.append(element('h3','Telegram-уведомления'),element('p',s.chatId?'Подключён чат: '+s.chatTitle:'Чат не подключён. Заказы всё равно будут поступать в кабинет.','admin-muted'));
 if(botConfigured){
   const output=element('div','','order-link-output');
   tg.append(button(s.chatId?'Подключить другой чат':'Подключить Telegram',async()=>{
     const result=await orderApi(endpoint,{action:'link'});
     const command=element('input');command.value='/connect@'+bot+' '+result.code;command.readOnly=true;
     output.replaceChildren(link('Открыть бота',result.url),element('p','Для личных уведомлений откройте ссылку. Для группы добавьте бота в группу и отправьте команду от администратора группы (ссылка действует 10 минут).'),command,
       button('Копировать команду',async()=>{await navigator.clipboard.writeText(command.value);status.textContent='Команда скопирована.';},'quiet'),
       button('Проверить подключение',()=>showOrdering(venue,content),'quiet'));
   }),output);
 }else tg.append(element('p','Для подключения требуется настроенный бот MenuCase.','admin-muted'));
 if(s.chatId)tg.append(button('Отключить чат',async()=>{if(confirm('Отключить Telegram-уведомления?')){await orderApi(endpoint,{action:'disconnect'});await showOrdering(venue,content);}},'quiet'));
 if(bot)tg.append(element('p','Ссылка для клиентов: '),link('Открыть ресторан в боте','https://t.me/'+bot+'?start='+venue.slug));
 const fields=element('form','','order-settings-form');
 const typeChecks=Object.entries(adminOrderType).map(([key,label])=>[key,orderCheckbox(label,s.types.includes(key))]);
 const payChecks=Object.entries(adminOrderPayment).map(([key,label])=>[key,orderCheckbox(label,s.payments.includes(key))]);
 const min=field('Минимальная сумма, сум','minimum',{type:'number',value:String(s.minimum)}),fee=field('Доставка, сум','deliveryFee',{type:'number',value:String(s.deliveryFee)}),
 prep=field('Время приготовления, мин','prepMinutes',{type:'number',value:String(s.prepMinutes)}),opens=field('Открытие (Ташкент)','opens',{type:'time',value:s.opens}),closes=field('Закрытие (Ташкент)','closes',{type:'time',value:s.closes});
 for(const el of [min,fee,prep]){const input=el.querySelector('input');input.min=el===prep?1:0;input.max=el===prep?300:1000000000;input.step='1';}
 const {items:menu}=await request('/api/manage/'+venue.slug);
 const stop=element('details','','order-settings-section');stop.append(element('summary','Стоп-лист · '+s.stopList.length+' поз.'));
 const checks=menu.map(item=>[item.id,orderCheckbox(item.name,s.stopList.includes(item.id))]);
 for(const [id,el] of checks) stop.append(el);
 const save=element('button','Сохранить настройки');save.type='submit';
 fields.append(element('h3','Способы получения'),...typeChecks.map(x=>x[1]),element('h3','Оплата при получении'),...payChecks.map(x=>x[1]),min,fee,prep,opens,closes,element('small','Одинаковое время открытия и закрытия — круглосуточно.'),stop,save);
 const collect=()=>({...Object.fromEntries(new FormData(fields)),enabled:activeInput.checked,types:typeChecks.filter(x=>x[1].querySelector('input').checked).map(x=>x[0]),
   payments:payChecks.filter(x=>x[1].querySelector('input').checked).map(x=>x[0]),minimum:Number(min.querySelector('input').value),deliveryFee:Number(fee.querySelector('input').value),
   prepMinutes:Number(prep.querySelector('input').value),stopList:checks.filter(x=>x[1].querySelector('input').checked).map(x=>x[0])});
 fields.onsubmit=async e=>{e.preventDefault();save.disabled=true;await attempt(async()=>{await orderApi(endpoint,collect());status.textContent='Настройки заказов сохранены.';await showOrdering(venue,content);});save.disabled=false;};
 activeInput.onchange=async()=>{activeInput.disabled=true;await attempt(async()=>{const result=await orderApi(endpoint,{action:'toggle',enabled:activeInput.checked});s=result.settings;status.textContent=s.enabled?'Онлайн-заказы включены.':'Онлайн-заказы выключены.';});activeInput.checked=s.enabled;activeInput.disabled=!s.allowed;};
 content.append(fields,tg);
}
async function showOrders(venue,content){
 const endpoint='/api/manage/'+venue.slug+'/orders',stats=element('div','','order-stats'),list=element('div','','order-admin-list'),toolbar=element('div','','admin-toolbar'),filter=element('select');
 for(const [key,label] of [['active','Активные'],['all','Все заказы'],...Object.entries(adminOrderLabels)]){const opt=element('option',label);opt.value=key;filter.append(opt);}
 filter.setAttribute('aria-label','Статус заказа');
 let audioCtx=null,seen=null,orders=[],busy=false;
 const sound=button('Включить звук',async()=>{const Audio=window.AudioContext||window.webkitAudioContext;if(!Audio)throw Error('Звук не поддерживается.');audioCtx??=new Audio();await audioCtx.resume();beep();sound.textContent='Звук включён';},'quiet');
 function beep(){if(!audioCtx||audioCtx.state!=='running')return;const wave=audioCtx.createOscillator(),gain=audioCtx.createGain();wave.frequency.value=740;gain.gain.setValueAtTime(.12,audioCtx.currentTime);gain.gain.exponentialRampToValueAtTime(.001,audioCtx.currentTime+.4);wave.connect(gain).connect(audioCtx.destination);wave.start();wave.stop(audioCtx.currentTime+.4);}
 function drawOrders(){
   const selected=orders.filter(o=>filter.value==='all'||(filter.value==='active'?!['completed','cancelled'].includes(o.status):o.status===filter.value));
   list.replaceChildren();
   if(!selected.length)list.append(element('p','Заказов нет.','admin-muted'));
   for(const o of selected){
     const card=element('article','','order-admin-card'),heading=element('div','','admin-toolbar');
     heading.append(element('h3','№'+o.number),element('span',adminOrderLabels[o.status],'order-state order-state-'+o.status));card.append(heading);
     card.append(element('p',new Date(o.created).toLocaleString('ru-RU',{timeZone:'Asia/Tashkent'})+' · '+adminOrderType[o.type]+' · '+(o.time||'как можно скорее'),'admin-muted'),
       element('strong',o.name),link(o.phone,'tel:'+o.phone));
     if(o.address)card.append(element('p','Адрес: '+o.address));
     if(o.comment)card.append(element('p','Комментарий: '+o.comment));
     const lines=element('ul');
     for(const l of o.lines)lines.append(element('li',l.name+' × '+l.quantity+' — '+adminMoney(l.total)+(l.comment?' · '+l.comment:'')));
     card.append(lines,element('p','Доставка: '+adminMoney(o.deliveryFee)+' · '+adminOrderPayment[o.payment]),element('strong','Итого: '+adminMoney(o.total),'price'),
       element('small','Telegram: '+({sent:'отправлено',failed:'ошибка, повторится',sending:'отправляется',pending:'ожидает отправки'}[o.notification]||'ожидает')));
     const actions=element('div','','actions');
     for(const next of adminOrderNext(o))actions.append(button(adminOrderActions[next],async()=>{
       if(next==='cancelled'&&!confirm('Отменить заказ №'+o.number+'?'))return;
       await orderApi(endpoint+'/'+o.id,{status:next});await refresh();
     },next==='cancelled'?'quiet':''));
     card.append(actions);list.append(card);
   }
 }
 async function refresh(){
   if(busy||!content.isConnected)return;busy=true;
   try{
     const data=await request(endpoint);orders=data.orders;
     const ids=new Set(orders.filter(x=>x.status==='new').map(x=>x.id));if(seen&&[...ids].some(x=>!seen.has(x)))beep();seen=ids;
     stats.replaceChildren(...[['Новые',data.stats.new],['Активные',data.stats.active],['Выполнено',data.stats.completed],['Оборот',adminMoney(data.stats.turnover)]].map(([name,value])=>{const c=element('div');c.append(element('small',name),element('strong',String(value)));return c;}));
     drawOrders();
   }finally{busy=false;}
 }
 filter.onchange=drawOrders;
 toolbar.append(filter,button('Обновить',refresh,'quiet'),sound,orderingLink(venue));
 content.replaceChildren(element('h2','Заказы'),stats,toolbar,list);
 await refresh();
 const poll=setInterval(()=>{if(!content.isConnected){clearInterval(poll);return;}refresh().catch(()=>{});},5000);
}

if (slug) document.documentElement.classList.add('restaurant-menu');
applyLanguage();
if (adminPage) {
  document.title='Кабинет администратора · MenuCase';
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
  // Fetch completed translations while the guest is reading the menu; retain
  // the selected dish, category and cart instead of reloading the page.
  let menuPolling=false,lastFullRefresh=0;
  setInterval(async()=>{
    if(!restaurant||document.hidden||menuPolling)return;
    menuPolling=true;
    try {
      const pending=languageCode!=='ru'&&items.some(item=>missingCount(item,languageCode));
      if(pending||Date.now()-lastFullRefresh>=15000){
        const data=await request('/api/restaurants/'+slug);
        lastFullRefresh=Date.now();
        const selected=visibleItems()[index]?.id;
        const before=JSON.stringify([restaurant,items,categoryPhotos]);
        restaurant=data.restaurant;items=data.items;categoryPhotos=data.categoryPhotos??{};
        if(before===JSON.stringify([restaurant,items,categoryPhotos]))return;
        applyMenuBackground();
        renderCartBar();
        if(dishId)showDish(items.find(x=>x.id===dishId));
        else {index=Math.max(0,visibleItems().findIndex(item=>item.id===selected));draw();}
      }
    }catch{}finally{menuPolling=false;}
  },5000);
  request('/api/me').then(data=>{me=data;updateHeaderAccess();}).catch(()=>{});
}


