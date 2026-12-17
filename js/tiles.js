/**
 * js/tiles.js
 * Complete 144-tile Hong Kong Taiwanese Mahjong definition + crisp SVG renderer.
 *
 * Tile Codes (34 standard kinds + 8 flowers):
 *  m1..m9 : 萬子 (Characters)
 *  p1..p9 : 筒子 (Dots)
 *  s1..s9 : 索子 (Bamboos)
 *  z1..z4 : 東南西北 (Winds)
 *  z5..z7 : 中發白   (Dragons)
 *  f1..f4 : 春夏秋冬 (Seasons, seat 0..3)
 *  f5..f8 : 梅蘭菊竹 (Plants,  seat 0..3)
 */
(function (global) {
  'use strict';

  const HKMJ = (global.HKMJ = global.HKMJ || {});

  const SUITS = ['m', 'p', 's'];
  const NUM_CHARS = ['', '一', '二', '三', '四', '五', '六', '七', '八', '九'];
  const WIND_NAMES = ['東', '南', '西', '北'];
  const HONOR_NAMES = {
    z1: '東', z2: '南', z3: '西', z4: '北',
    z5: '中', z6: '發', z7: '白'
  };
  const FLOWER_INFO = {
    f1: { name: '春', num: '1', seat: 0, group: 'season', color: '#c41e3a' },
    f2: { name: '夏', num: '2', seat: 1, group: 'season', color: '#c41e3a' },
    f3: { name: '秋', num: '3', seat: 2, group: 'season', color: '#c41e3a' },
    f4: { name: '冬', num: '4', seat: 3, group: 'season', color: '#c41e3a' },
    f5: { name: '梅', num: '1', seat: 0, group: 'plant',  color: '#1b6e44' },
    f6: { name: '蘭', num: '2', seat: 1, group: 'plant',  color: '#1b6e44' },
    f7: { name: '菊', num: '3', seat: 2, group: 'plant',  color: '#1b6e44' },
    f8: { name: '竹', num: '4', seat: 3, group: 'plant',  color: '#1b6e44' }
  };

  // Canonical sort index for all 42 distinct codes
  const ALL_CODES = [];
  for (const s of SUITS) {
    for (let n = 1; n <= 9; n++) ALL_CODES.push(s + n);
  }
  for (let n = 1; n <= 7; n++) ALL_CODES.push('z' + n);
  for (let n = 1; n <= 8; n++) ALL_CODES.push('f' + n);

  const STANDARD_CODES = ALL_CODES.slice(0, 34);
  const CODE_ORDER = {};
  ALL_CODES.forEach((c, i) => { CODE_ORDER[c] = i; });

  function isFlower(code) {
    return code && code[0] === 'f';
  }

  function isHonor(code) {
    return code && code[0] === 'z';
  }

  function isWind(code) {
    return isHonor(code) && Number(code[1]) <= 4;
  }

  function isDragon(code) {
    return isHonor(code) && Number(code[1]) >= 5;
  }

  function isSuit(code) {
    return code && (code[0] === 'm' || code[0] === 'p' || code[0] === 's');
  }

  function isTerminal(code) {
    if (!isSuit(code)) return false;
    const n = Number(code[1]);
    return n === 1 || n === 9;
  }

  function isTerminalOrHonor(code) {
    return isHonor(code) || isTerminal(code);
  }

  function isSimple(code) {
    if (!isSuit(code)) return false;
    const n = Number(code[1]);
    return n >= 2 && n <= 8;
  }

  function is258(code) {
    if (!isSuit(code)) return false;
    const n = Number(code[1]);
    return n === 2 || n === 5 || n === 8;
  }

  function suitOf(code) {
    return code[0];
  }

  function numOf(code) {
    return Number(code[1]);
  }

  function compareCodes(a, b) {
    return (CODE_ORDER[a] ?? 99) - (CODE_ORDER[b] ?? 99);
  }

  function compareTiles(a, b) {
    const diff = compareCodes(a.code, b.code);
    if (diff !== 0) return diff;
    return a.id - b.id;
  }

  function tileName(code) {
    if (!code) return '';
    if (isFlower(code)) return FLOWER_INFO[code].name;
    if (isHonor(code)) return HONOR_NAMES[code];
    const sMap = { m: '萬', p: '筒', s: '索' };
    return NUM_CHARS[numOf(code)] + sMap[suitOf(code)];
  }

  function createFullDeck() {
    const deck = [];
    let id = 1;
    for (const code of STANDARD_CODES) {
      for (let copy = 0; copy < 4; copy++) {
        deck.push({ id: id++, code });
      }
    }
    for (let f = 1; f <= 8; f++) {
      deck.push({ id: id++, code: 'f' + f });
    }
    return deck;
  }

  function shuffleDeck(deck) {
    const arr = deck.slice();
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const tmp = arr[i];
      arr[i] = arr[j];
      arr[j] = tmp;
    }
    return arr;
  }

  // ==================== Crisp Custom SVG Tile Art ====================
  const svgCache = {};

  function drawDot(cx, cy, r, color) {
    const inner = r * 0.56;
    const dot = r * 0.24;
    return (
      `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${color}" stroke="#16222a" stroke-width="0.9"/>` +
      `<circle cx="${cx}" cy="${cy}" r="${inner}" fill="none" stroke="#fdfaf0" stroke-width="1.35" stroke-dasharray="2.4 1.8"/>` +
      `<circle cx="${cx}" cy="${cy}" r="${dot}" fill="#fdfaf0"/>`
    );
  }

  function drawPin1() {
    let petals = '';
    for (let i = 0; i < 8; i++) {
      const ang = (i * 45 * Math.PI) / 180;
      const x = 30 + Math.cos(ang) * 14.5;
      const y = 42 + Math.sin(ang) * 14.5;
      petals += `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="4.3" fill="${i % 2 === 0 ? '#1b6e44' : '#183f7a'}"/>`;
    }
    return (
      `<circle cx="30" cy="42" r="21" fill="#1b6e44" stroke="#133d27" stroke-width="1.4"/>` +
      `<circle cx="30" cy="42" r="18.2" fill="#fdfaf0"/>` +
      petals +
      `<circle cx="30" cy="42" r="10.2" fill="#c41e3a"/>` +
      `<circle cx="30" cy="42" r="6.5" fill="none" stroke="#fdfaf0" stroke-width="1.4" stroke-dasharray="2.4 1.8"/>` +
      `<circle cx="30" cy="42" r="2.6" fill="#fdfaf0"/>`
    );
  }

  function drawPin(n) {
    if (n === 1) return drawPin1();
    const C_BLUE = '#183f7a';
    const C_RED = '#c41e3a';
    const C_GREEN = '#1b6e44';
    const layouts = {
      2: [[30, 24, 9.5, C_GREEN], [30, 60, 9.5, C_BLUE]],
      3: [[17, 20, 8.2, C_BLUE], [30, 42, 8.2, C_RED], [43, 64, 8.2, C_GREEN]],
      4: [[18, 24, 8.4, C_BLUE], [42, 24, 8.4, C_GREEN], [18, 60, 8.4, C_GREEN], [42, 60, 8.4, C_BLUE]],
      5: [[16, 20, 7.6, C_BLUE], [44, 20, 7.6, C_GREEN], [30, 42, 7.8, C_RED], [16, 64, 7.6, C_GREEN], [44, 64, 7.6, C_BLUE]],
      6: [[18, 19, 7.6, C_GREEN], [42, 19, 7.6, C_GREEN], [18, 45, 7.6, C_RED], [42, 45, 7.6, C_RED], [18, 64, 7.6, C_RED], [42, 64, 7.6, C_RED]],
      7: [[15, 16, 6.7, C_GREEN], [30, 22, 6.7, C_GREEN], [45, 28, 6.7, C_GREEN], [18, 48, 7.2, C_RED], [42, 48, 7.2, C_RED], [18, 66, 7.2, C_RED], [42, 66, 7.2, C_RED]],
      8: [[19, 15, 6.7, C_BLUE], [41, 15, 6.7, C_BLUE], [19, 33, 6.7, C_BLUE], [41, 33, 6.7, C_BLUE], [19, 51, 6.7, C_BLUE], [41, 51, 6.7, C_BLUE], [19, 69, 6.7, C_BLUE], [41, 69, 6.7, C_BLUE]],
      9: [
        [15, 19, 6.6, C_BLUE], [30, 19, 6.6, C_BLUE], [45, 19, 6.6, C_BLUE],
        [15, 42, 6.6, C_RED],  [30, 42, 6.6, C_RED],  [45, 42, 6.6, C_RED],
        [15, 65, 6.6, C_GREEN],[30, 65, 6.6, C_GREEN],[45, 65, 6.6, C_GREEN]
      ]
    };
    return layouts[n].map(([x, y, r, c]) => drawDot(x, y, r, c)).join('');
  }

  function drawStalk(x, y, h, color, tilt) {
    const w = 6.2;
    const hw = w / 2;
    const mid = y + h / 2;
    const tr = tilt ? ` transform="rotate(${tilt} ${x} ${mid})"` : '';
    return (
      `<g${tr}>` +
        `<rect x="${x - hw}" y="${y}" width="${w}" height="${h}" rx="3" fill="${color}"/>` +
        `<rect x="${x - hw - 1}" y="${y + 1}" width="${w + 2}" height="3" rx="1.4" fill="${color}"/>` +
        `<rect x="${x - hw - 1}" y="${y + h - 4}" width="${w + 2}" height="3" rx="1.4" fill="${color}"/>` +
        `<line x1="${x}" y1="${y + 3}" x2="${x}" y2="${y + h - 3}" stroke="#fdfaf0" stroke-width="1.3" stroke-linecap="round"/>` +
        `<line x1="${x - hw - 0.5}" y1="${mid}" x2="${x + hw + 0.5}" y2="${mid}" stroke="#fdfaf0" stroke-width="1.4"/>` +
      `</g>`
    );
  }

  function drawSou1() {
    // Classic stylized jade & crimson peacock / sparrow (么雞)
    return `
      <g>
        <ellipse cx="30" cy="48" rx="12" ry="15" fill="#1b6e44"/>
        <ellipse cx="30" cy="49" rx="7.5" ry="10" fill="#2e995f"/>
        <path d="M22 57 L14 72 L24 68 L30 74 L36 68 L46 72 L38 57 Z" fill="#183f7a"/>
        <path d="M24 61 L20 70 L30 66 L40 70 L36 61 Z" fill="#c41e3a"/>
        <circle cx="30" cy="27" r="9" fill="#1b6e44"/>
        <path d="M24 20 Q30 10 36 18" fill="none" stroke="#c41e3a" stroke-width="3" stroke-linecap="round"/>
        <polygon points="37,25 46,28 37,31" fill="#d98218"/>
        <circle cx="32.5" cy="25.5" r="2.1" fill="#fdfaf0"/>
        <circle cx="33.2" cy="25.5" r="1.1" fill="#111"/>
        <path d="M21 44 Q30 37 39 44 Q30 52 21 44 Z" fill="#c41e3a"/>
        <path d="M24 44 Q30 40 36 44" fill="none" stroke="#f7d774" stroke-width="1.5"/>
      </g>
    `;
  }

  function drawSou(n) {
    if (n === 1) return drawSou1();
    const G = '#1b6e44';
    const B = '#183f7a';
    const R = '#c41e3a';
    switch (n) {
      case 2:
        return drawStalk(30, 14, 24, B) + drawStalk(30, 46, 24, G);
      case 3:
        return drawStalk(30, 13, 24, B) + drawStalk(18, 46, 24, G) + drawStalk(42, 46, 24, G);
      case 4:
        return (
          drawStalk(19, 14, 24, B) + drawStalk(41, 14, 24, G) +
          drawStalk(19, 46, 24, G) + drawStalk(41, 46, 24, B)
        );
      case 5:
        return (
          drawStalk(16, 14, 23, G) + drawStalk(44, 14, 23, B) +
          drawStalk(30, 30, 24, R) +
          drawStalk(16, 47, 23, B) + drawStalk(44, 47, 23, G)
        );
      case 6:
        return (
          drawStalk(16, 14, 24, G) + drawStalk(30, 14, 24, G) + drawStalk(44, 14, 24, G) +
          drawStalk(16, 46, 24, B) + drawStalk(30, 46, 24, B) + drawStalk(44, 46, 24, B)
        );
      case 7:
        return (
          drawStalk(30, 10, 19, R) +
          drawStalk(16, 33, 18, G) + drawStalk(30, 33, 18, B) + drawStalk(44, 33, 18, G) +
          drawStalk(16, 55, 18, G) + drawStalk(30, 55, 18, B) + drawStalk(44, 55, 18, G)
        );
      case 8:
        return (
          drawStalk(15, 13, 23, G) + drawStalk(45, 13, 23, G) +
          drawStalk(24, 16, 21, G, 26) + drawStalk(36, 16, 21, G, -26) +
          drawStalk(15, 48, 23, B) + drawStalk(45, 48, 23, B) +
          drawStalk(24, 46, 21, B, -26) + drawStalk(36, 46, 21, B, 26)
        );
      case 9:
        return (
          drawStalk(15, 12, 18, R) + drawStalk(30, 12, 18, B) + drawStalk(45, 12, 18, G) +
          drawStalk(15, 33, 18, R) + drawStalk(30, 33, 18, B) + drawStalk(45, 33, 18, G) +
          drawStalk(15, 54, 18, R) + drawStalk(30, 54, 18, B) + drawStalk(45, 54, 18, G)
        );
      default:
        return '';
    }
  }

  function drawMan(n) {
    return `
      <text x="30" y="34" text-anchor="middle" font-size="27" font-weight="900"
            fill="#14233b" font-family="'Noto Serif TC','PingFang HK','PMingLiU',serif">${NUM_CHARS[n]}</text>
      <text x="30" y="69" text-anchor="middle" font-size="29" font-weight="900"
            fill="#c41e3a" font-family="'Noto Serif TC','PingFang HK','PMingLiU',serif">萬</text>
    `;
  }

  function drawHonor(code) {
    if (code === 'z7') {
      // Classic HK White Dragon (白板) double blue carved frame
      return `
        <rect x="11" y="13" width="38" height="58" rx="4" fill="none" stroke="#183f7a" stroke-width="3.2"/>
        <rect x="15.5" y="17.5" width="29" height="49" rx="2" fill="none" stroke="#183f7a" stroke-width="1.3" stroke-dasharray="4 2"/>
        <circle cx="15.5" cy="17.5" r="2" fill="#183f7a"/>
        <circle cx="44.5" cy="17.5" r="2" fill="#183f7a"/>
        <circle cx="15.5" cy="66.5" r="2" fill="#183f7a"/>
        <circle cx="44.5" cy="66.5" r="2" fill="#183f7a"/>
      `;
    }
    let fill = '#13263d';
    if (code === 'z5') fill = '#c41e3a';
    if (code === 'z6') fill = '#167042';
    return `
      <text x="30" y="55" text-anchor="middle" font-size="40" font-weight="900"
            fill="${fill}" font-family="'Noto Serif TC','PingFang HK','PMingLiU',serif">${HONOR_NAMES[code]}</text>
    `;
  }

  function drawFlower(code) {
    const info = FLOWER_INFO[code];
    const badgeBg = info.group === 'season' ? '#c41e3a' : '#1b6e44';
    const icons = {
      f1: '🌸', f2: '☀️', f3: '🍁', f4: '❄️',
      f5: '🌺', f6: '🪻', f7: '🌼', f8: '🎋'
    };
    return `
      <rect x="7" y="8" width="16" height="16" rx="4" fill="${badgeBg}"/>
      <text x="15" y="20" text-anchor="middle" font-size="12" font-weight="800" fill="#fff">${info.num}</text>
      <text x="48" y="20" text-anchor="middle" font-size="11" font-weight="700" fill="#666">${WIND_NAMES[info.seat]}</text>
      <text x="30" y="52" text-anchor="middle" font-size="28" font-weight="900"
            fill="${info.color}" font-family="'Noto Serif TC','PingFang HK','PMingLiU',serif">${info.name}</text>
      <text x="30" y="73" text-anchor="middle" font-size="16">${icons[code]}</text>
    `;
  }

  function getTileSVG(code) {
    if (svgCache[code]) return svgCache[code];
    let inner = '';
    if (isFlower(code)) inner = drawFlower(code);
    else if (isHonor(code)) inner = drawHonor(code);
    else if (suitOf(code) === 'm') inner = drawMan(numOf(code));
    else if (suitOf(code) === 'p') inner = drawPin(numOf(code));
    else if (suitOf(code) === 's') inner = drawSou(numOf(code));

    const svg = `<svg class="tile-svg" viewBox="0 0 60 84" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">${inner}</svg>`;
    svgCache[code] = svg;
    return svg;
  }

  HKMJ.Tiles = {
    SUITS,
    WIND_NAMES,
    HONOR_NAMES,
    FLOWER_INFO,
    ALL_CODES,
    STANDARD_CODES,
    CODE_ORDER,
    isFlower,
    isHonor,
    isWind,
    isDragon,
    isSuit,
    isTerminal,
    isTerminalOrHonor,
    isSimple,
    is258,
    suitOf,
    numOf,
    compareCodes,
    compareTiles,
    tileName,
    createFullDeck,
    shuffleDeck,
    getTileSVG
  };
})(typeof window !== 'undefined' ? window : global);
