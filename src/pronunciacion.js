// Cómo dice un latino los nombres en inglés. La voz es española: si lee «Challenger» letra a letra suena mal,
// así que se le escribe como suena. En pantalla se sigue viendo el nombre original.
const COMUNES = Object.fromEntries(`
challenger=chálenyer|discovery=discóveri|endeavour=endévor|enterprise=énterprais|crew=cru|dragon=drágon|boeing=bóing|starliner=estarláiner|falcon=fálcon
spacex=espéis ex|starship=estárchip|starlink=estárlink|shuttle=chátol|space=espéis|hubble=jábol|houston=jiúston|voyager=vóyayer|pathfinder=pádfainder|rover=róver
apple=ápol|google=gúgol|youtube=yutúb|facebook=féisbuc|iphone=áifon|ipad=áipad|whatsapp=guátsap|microsoft=máicrosoft|windows=uíndous|twitter=tuíter|amazon=ámazon|netflix=nétflix
software=sófuer|hardware=járduer|marketing=márketin|online=onláin|bluetooth=blutúz|wi-fi=guaifái|wifi=guaifái|streaming=estrímin|smartphone=esmárfon|hackers=yákers|hacker=yáker
hollywood=jóligud|broadway=bróduei|washington=uáshinton|wall=uol|street=estrít|beatles=bítols|einstein=áinstain|newton=niúton|darwin=dáruin|smith=esmít|michael=máicol|jackson=yákson
george=yorch|john=yon|james=yeims|william=uíliam|charles=charls|stephen=estíven|hawking=jókin|wright=rait|white=uáit|house=jaus|big=big|bang=bang|yellowstone=yélouston|deep=dip|blue=blu
`.trim().split(/[|\n]/).map((x) => x.split('=')));

const VALIDA = /^[a-záéíóúüñ]+(?:[ -][a-záéíóúüñ]+){0,5}$/i;

// Lo que propone la IA: solo palabras que están en el guion y escritas con letras españolas
function limpiarPronunciacion(raw, texto) {
  const out = {}; if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  const enTexto = new Set(String(texto || '').toLowerCase().split(/[^\p{L}\p{N}-]+/u));
  for (const [k, v] of Object.entries(raw).slice(0, 40)) {
    const ks = String(k).trim().toLowerCase().split(/\s+/); const vs = String(v ?? '').trim().toLowerCase();
    if (!VALIDA.test(vs) || vs.length > 50) continue;
    const partes = ks.length === 1 ? [vs] : vs.split(/\s+/);
    if (partes.length !== ks.length) continue;
    ks.forEach((p, i) => { if (/^[a-z][a-z-]{1,24}$/.test(p) && enTexto.has(p) && partes[i] !== p && partes[i].length <= p.length * 2 + 4) out[p] = partes[i]; });
  }
  return out;
}

function comoSuena(palabra, propias = {}) {
  const k = String(palabra).toLowerCase();
  if (Object.hasOwn(COMUNES, k)) return COMUNES[k];
  return Object.hasOwn(propias, k) ? propias[k] : null;
}

module.exports = { limpiarPronunciacion, comoSuena };
