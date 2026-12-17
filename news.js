'use strict';

// Модуль отримання новин Березнівської міськради.
// Витягує список новин із https://berezne-miskrada.gov.ua/news/ та кешує
// результат у пам'яті, щоб не смикати зовнішній сайт на кожен запит.

const fetch = require('node-fetch');
const { load } = require('cheerio');

const NEWS_SOURCE = 'https://berezne-miskrada.gov.ua';
const NEWS_URL = `${NEWS_SOURCE}/news/`;
const CACHE_TTL_MS = 10 * 60 * 1000; // 10 хвилин
const UA = 'Mozilla/5.0 (compatible; BerezneIdeasNewsBot/1.0; +https://berezne-ideas.onrender.com)';

let cache = { ts: 0, items: [] };

async function fetchHtml(url) {
  const res = await fetch(url, {
    headers: { 'User-Agent': UA, 'Accept-Language': 'uk,en;q=0.9' },
    timeout: 15000,
  });
  if (!res.ok) throw new Error(`Не вдалося завантажити ${url} (HTTP ${res.status})`);
  return res.text();
}

// "25 Листопада, 2026 р., 15:35" -> ISO-подібна дата для сортування
const MONTHS = {
  'січня': 0, 'лютого': 1, 'березня': 2, 'квітня': 3, 'травня': 4, 'червня': 5,
  'липня': 6, 'серпня': 7, 'вересня': 8, 'жовтня': 9, 'листопада': 10, 'грудня': 11,
};

function parseUaDate(str) {
  if (!str) return 0;
  // спробуємо формат "ДД Місяця, РРРР р., ГГ:ХХ"
  const m = str.match(/(\d{1,2})\s+([А-Яа-яІіЇїЄєҐґ]+),?\s*(\d{4})\s*р\.?,?\s*(\d{1,2}):(\d{2})/);
  if (m) {
    const day = parseInt(m[1], 10);
    const month = MONTHS[m[2].toLowerCase()];
    const year = parseInt(m[3], 10);
    const hh = parseInt(m[4], 10);
    const mm = parseInt(m[5], 10);
    if (month !== undefined && year) {
      return new Date(year, month, day, hh, mm).getTime();
    }
  }
  // запасний варіант — просто "РРРР-ММ-ДД"
  const d = new Date(str);
  return Number.isNaN(d.getTime()) ? 0 : d.getTime();
}

function parseNewsList(html) {
  const $ = load(html);
  const items = [];

  // Кожен блок новини містить посилання на /news/<id>/ і дату у .news_date.
  // Посилання на одну новину повторюється декілька разів (картинка, заголовок,
  // кнопка «Читати»), тому grouping по id: якщо id вже бачили — пропустимо.
  const seen = new Set();
  $('a[href*="/news/"]').each((_, el) => {
    const $a = $(el);
    const href = $a.attr('href');
    if (!href) return;
    const m = href.match(/\/news\/(\d+)\/?/);
    if (!m) return;
    const id = m[1];
    if (seen.has(id)) return; // повторюється у кнопці «Читати» та інших посиланнях

    const title = ($a.attr('title') || $a.text() || '').trim().replace(/\s+/g, ' ');
    if (!title || title.length < 5) return;
    seen.add(id);

    // Витягуємо дату з першого батьківського контейнера (.news_date),
    // зупиняючись на першому збізі, щоб не підійти вище до загального
    // контейнера списку, де є дати всіх новин.
    let dateStr = '';
    let img = '';
    let $cur = $a;
    while ($cur && $cur.length && $cur[0].tagName !== 'BODY') {
      const $dateNode = $cur.find('.news_date').first();
      if ($dateNode && $dateNode.length) {
        const t = $dateNode.text().trim();
        if (t) { dateStr = t; }
        // Перший , що не є SVG-іконкою декорації
        $cur.find('img').each((_, imgEl) => {
          const src = $(imgEl).attr('src') || '';
          if (!img && src && !/\.svg(\?|$)/i.test(src)) img = src;
        });
        break;
      }
      $cur = $cur.parent();
    }

    const absUrl = href.startsWith('http') ? href : NEWS_SOURCE + href;
    const absImg = img ? (img.startsWith('http') ? img : NEWS_SOURCE + (img.startsWith('/') ? '' : '/') + img) : '';

    items.push({
      id,
      title,
      url: absUrl,
      image: absImg,
      dateStr,
      ts: parseUaDate(dateStr),
    });
  });

  // сортуємо за датою (новіші спочатку); якщо дати немає — за порядком на сторінці
  items.sort((a, b) => (b.ts || 0) - (a.ts || 0));
  return items;
}

async function getNews(force = false) {
  const now = Date.now();
  if (!force && cache.items.length && now - cache.ts < CACHE_TTL_MS) {
    return { items: cache.items, cached: true, fetchedAt: cache.ts };
  }

  const html = await fetchHtml(NEWS_URL);
  const items = parseNewsList(html);
  if (!items.length) {
    throw new Error('Не вдалося розібрати новини: список порожній');
  }

  cache = { ts: now, items };
  return { items, cached: false, fetchedAt: now };
}

module.exports = { getNews, parseNewsList, parseUaDate, NEWS_SOURCE };
