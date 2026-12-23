// Busca el dibujo 3D (Fluent Emoji de Microsoft, licencia MIT) que mejor corresponde a una palabra en inglés.
const path = require('path');
const LISTA = require('./objetos.json'); // [código, nombre, etiquetas, grupo]

const DIR = path.join(path.dirname(require.resolve('@lobehub/fluent-emoji-3d/package.json')), 'assets');
const POR_ID = new Map(LISTA.map((o) => [o[0], o]));
const ALIAS = {
  lightning: 'high voltage', bolt: 'high voltage', thunder: 'high voltage', phone: 'mobile phone', smartphone: 'mobile phone', cellphone: 'mobile phone',
  computer: 'laptop', pc: 'desktop computer', chip: 'computer disk', cpu: 'computer disk', processor: 'computer disk', ssd: 'computer disk', memory: 'floppy disk',
  money: 'money bag', cash: 'dollar banknote', dollar: 'dollar banknote', price: 'money bag', winner: 'trophy', champion: 'trophy', prize: 'trophy', championship: 'trophy',
  medal: 'sports medal', videogame: 'video game', gaming: 'video game', gamer: 'video game', controller: 'video game', game: 'video game',
  king: 'crown', royal: 'crown', idea: 'light bulb', lightbulb: 'light bulb', ai: 'robot', earth: 'globe showing europe-africa', world: 'globe showing europe-africa', planet: 'ringed planet',
  space: 'rocket', galaxy: 'milky way', universe: 'milky way', atom: 'atom symbol', science: 'microscope', virus: 'microbe', bacteria: 'microbe', heart: 'red heart', time: 'alarm clock', clock: 'alarm clock',
  history: 'scroll', book: 'open book', secret: 'locked', security: 'locked', growth: 'chart increasing', chart: 'bar chart', decline: 'chart decreasing',
  ocean: 'water wave', sea: 'water wave', water: 'droplet', shark: 'shark', sun: 'sun', temperature: 'thermometer', heat: 'fire', hot: 'fire', lava: 'volcano', cold: 'snowflake', ice: 'ice',
  car: 'automobile', plane: 'airplane', house: 'house', city: 'cityscape', factory: 'factory', shop: 'shopping cart', store: 'convenience store', sale: 'shopping cart',
  battery: 'battery', energy: 'battery', internet: 'globe with meridians', follow: 'bell', subscribe: 'bell', notification: 'bell', like: 'thumbs up', share: 'megaphone', news: 'newspaper',
  mind: 'brain', sleep: 'zzz', dream: 'crescent moon', night: 'crescent moon', food: 'pizza', coffee: 'hot beverage', medicine: 'pill', doctor: 'health worker', scientist: 'scientist',
  question: 'red question mark', mystery: 'red question mark', warning: 'warning', danger: 'warning', target: 'bullseye', goal: 'bullseye', strategy: 'chess pawn', battle: 'crossed swords', sword: 'dagger', war: 'crossed swords',
  smile: 'grinning face with smiling eyes', happy: 'grinning face with smiling eyes', happiness: 'grinning face with smiling eyes', sad: 'crying face', surprise: 'exploding head', shock: 'exploding head', angry: 'enraged face', fear: 'face screaming in fear', laugh: 'face with tears of joy',
  chess: 'chess pawn', 'chess piece': 'chess pawn', 'data center': 'file cabinet', server: 'file cabinet', data: 'bar chart', database: 'file cabinet', software: 'laptop', code: 'laptop', programming: 'laptop', hacker: 'detective', blockchain: 'link', crypto: 'coin', bitcoin: 'coin', bank: 'bank', pyramid: 'desert', egypt: 'desert', dinosaur: 't-rex', law: 'balance scale', justice: 'balance scale', prison: 'locked', ban: 'prohibited', forbidden: 'prohibited',
  speed: 'high voltage', fast: 'high voltage', strength: 'flexed biceps', muscle: 'flexed biceps', weather: 'sun behind cloud', pollution: 'factory', nature: 'evergreen tree', forest: 'evergreen tree', tree: 'deciduous tree', plant: 'potted plant', insect: 'ant', animal: 'paw prints', whale: 'spouting whale', wine: 'wine glass', beer: 'beer mug', sugar: 'candy',
  tournament: 'stadium', audience: 'busts in silhouette', people: 'busts in silhouette', players: 'busts in silhouette', team: 'busts in silhouette', player: 'video game', trophy: 'trophy', camera: 'camera', movie: 'clapper board', music: 'musical note',
};
const cache = new Map();
const singular = (w) => (w.length > 3 ? w.replace(/ies$/, 'y').replace(/(s|x|ch|sh)es$/, '$1').replace(/([^s])s$/, '$1') : w);

function puntuar(q, qs, [, nombre, tags, grupo]) {
  const nw = nombre.split(/[\s:,\-()]+/).filter(Boolean);
  let p = 0;
  if (nombre === q) p = 1000;
  else {
    const hitN = qs.filter((w) => nw.includes(w)).length;
    const ultimo = qs[qs.length - 1]; // en inglés el sustantivo va al final: 'old television'
    const tw = tags.split(/\s+/);
    const hitT = qs.filter((w) => tw.includes(w)).length;
    if (!hitN && !hitT) return 0;
    p = hitN * 40 - (nw.length - hitN) * 4 + hitT * 14;
    if (hitN + hitT < qs.length) p -= 8;
    if (nw.includes(ultimo) || tw.includes(ultimo)) p += 24;
  }
  if (grupo === 0 || grupo === 8) p -= 6; // caras y símbolos, solo si no hay nada mejor
  if (grupo === 9) p -= 12;
  return p;
}

function buscarObjeto(nombre) {
  const raw = String(nombre || '').trim();
  if (!raw) return null;
  if (POR_ID.has(raw)) return raw;
  const q = raw.toLowerCase().replace(/[_-]+/g, ' ').replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!q) return null;
  if (cache.has(q)) return cache.get(q);
  const mejor = (texto) => {
    const qs = [...new Set(texto.split(' ').filter((w) => w.length > 1 && !['the', 'of', 'and', 'with', 'in', 'on', 'for'].includes(w)).map(singular))];
    if (!qs.length) return null;
    let best = null; let top = 9;
    for (const o of LISTA) { const p = puntuar(texto, qs, o); if (p > top) { top = p; best = o[0]; } }
    return best && { id: best, p: top };
  };
  const ws = q.split(' ');
  let r = ALIAS[q] ? mejor(ALIAS[q]) : ALIAS[singular(q)] ? mejor(ALIAS[singular(q)]) : mejor(q);
  if (!r || r.p < 30) {
    for (const w of [...ws].reverse()) {
      const alias = ALIAS[w] || ALIAS[singular(w)];
      if (alias) { r = mejor(alias); break; }
    }
  }
  const id = r ? r.id : null;
  if (cache.size > 2000) cache.clear();
  cache.set(q, id);
  return id;
}

const archivoObjeto = (id) => path.join(DIR, `${id}.webp`);
const nombreObjeto = (id) => POR_ID.get(id)?.[1] || '';

module.exports = { buscarObjeto, archivoObjeto, nombreObjeto };
