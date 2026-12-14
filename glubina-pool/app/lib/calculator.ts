import { installationOffer } from "./promotion.mjs";
/* Цены — из рабочих прайсов компании (декабрь 2026):
   чаша и стройка — прайс «Стоимость строительных работ»;
   оборудование, закладные и обвязка — розница прайсов поставщиков;
   монтаж — прайс «Услуги». Для каждого размера заранее посчитан комплект:
   фильтрационная установка по объёму, 1 скиммер, 2 форсунки, 1 фонарь
   с трансформатором, трубная обвязка, стартовая химия.
   Расчёт предварительный (±10–15%), не оферта. */

type SizePrice = Readonly<{
  l: number;
  w: number;
  bowl: number;
  build: number;
  equip: number;
  install: number;
  heat: number;
  autoclean: number;
}>;

/* Строки соответствуют заводской линейке чаш (прайс стройбригады),
   сверху вниз: Гибралтар, Ла-Манш, Виктория 11, Венесуэла Элит/Комфорт,
   Майами, Виктория 9, Сальвадор, Борнео, Родос Элит/Комфорт, Венеция,
   Лагуна, Майорка 7, Виктория 7, Корфу, Касабланка, Майорка 6, Атланта,
   Гренада, Виктория 6, Майорка 5, Барселона, Меридиан, Морж 12, Гавана, Морж 2. */
const SIZES: SizePrice[] = [
  { l: 12.0, w: 4.35, bowl: 1618710, build: 750000, equip: 278821, install: 53000, heat: 280520, autoclean: 109900 },
  { l: 11.0, w: 4.1, bowl: 1201850, build: 650000, equip: 251658, install: 53000, heat: 201062, autoclean: 109900 },
  { l: 11.0, w: 3.6, bowl: 1345500, build: 600000, equip: 271576, install: 53000, heat: 201062, autoclean: 109900 },
  { l: 10.3, w: 4.25, bowl: 1556100, build: 550000, equip: 271576, install: 53000, heat: 201062, autoclean: 109900 },
  { l: 10.3, w: 3.95, bowl: 1060800, build: 550000, equip: 233380, install: 53000, heat: 201062, autoclean: 109900 },
  { l: 9.4, w: 4.1, bowl: 1096550, build: 550000, equip: 208714, install: 51000, heat: 182356, autoclean: 109900 },
  { l: 9.4, w: 3.6, bowl: 1214200, build: 500000, equip: 228368, install: 53000, heat: 182356, autoclean: 109900 },
  { l: 9.3, w: 4.25, bowl: 1118650, build: 500000, equip: 228368, install: 53000, heat: 182356, autoclean: 109900 },
  { l: 8.5, w: 3.6, bowl: 978900, build: 450000, equip: 226872, install: 50500, heat: 189566, autoclean: 109900 },
  { l: 8.3, w: 4.25, bowl: 984100, build: 450000, equip: 188309, install: 51000, heat: 182356, autoclean: 109900 },
  { l: 8.3, w: 3.9, bowl: 924300, build: 450000, equip: 188416, install: 50500, heat: 159151, autoclean: 109900 },
  { l: 8.2, w: 4.0, bowl: 956150, build: 450000, equip: 226872, install: 50500, heat: 189566, autoclean: 109900 },
  { l: 8.0, w: 2.8, bowl: 689000, build: 430000, equip: 184197, install: 50500, heat: 189566, autoclean: 109900 },
  { l: 7.8, w: 3.4, bowl: 859950, build: 430000, equip: 188416, install: 50500, heat: 159151, autoclean: 109900 },
  { l: 7.7, w: 3.6, bowl: 904800, build: 430000, equip: 188416, install: 50500, heat: 159151, autoclean: 109900 },
  { l: 7.5, w: 3.6, bowl: 918450, build: 430000, equip: 188416, install: 50500, heat: 159151, autoclean: 109900 },
  { l: 7.3, w: 4.25, bowl: 904150, build: 400000, equip: 184197, install: 50500, heat: 189566, autoclean: 109900 },
  { l: 6.4, w: 3.4, bowl: 696150, build: 400000, equip: 181320, install: 50500, heat: 189566, autoclean: 109900 },
  { l: 6.5, w: 3.5, bowl: 671450, build: 400000, equip: 146454, install: 50500, heat: 124932, autoclean: 109900 },
  { l: 6.4, w: 2.8, bowl: 525850, build: 400000, equip: 146454, install: 50500, heat: 124932, autoclean: 109900 },
  { l: 6.0, w: 3.6, bowl: 803400, build: 400000, equip: 184197, install: 50500, heat: 189566, autoclean: 109900 },
  { l: 5.05, w: 3.4, bowl: 564200, build: 400000, equip: 190684, install: 50500, heat: 124932, autoclean: 109900 },
  { l: 5.1, w: 2.55, bowl: 455000, build: 350000, equip: 145576, install: 50500, heat: 124932, autoclean: 109900 },
  { l: 4.05, w: 2.5, bowl: 374400, build: 320000, equip: 144658, install: 50500, heat: 124932, autoclean: 109900 },
  { l: 3.0, w: 2.4, bowl: 255450, build: 250000, equip: 144658, install: 50500, heat: 124932, autoclean: 109900 },
  { l: 2.9, w: 2.8, bowl: 183950, build: 200000, equip: 140938, install: 50500, heat: 124932, autoclean: 109900 },
  { l: 1.7, w: 1.7, bowl: 167700, build: 200000, equip: 140938, install: 50500, heat: 124932, autoclean: 109900 },
];

const DOZ_STATION = 122500; // станция автоматического обеззараживания (дозирование pH/хлор)
const DOZBOX = 192000; // станция управления промывкой — дозирует химию тоже
const INSTALL_HEAT = 18125; // монтаж подогрева, прайс «Услуги»
const INSTALL_DOZ = 10500; // монтаж станции дозации
const INSTALL_DOZBOX = 26000; // монтаж станции DOZBOX 2

function pickSize(l: number, w: number): SizePrice {
  let best = SIZES[0];
  let bestScore = Infinity;
  for (const s of SIZES) {
    const score = Math.abs(l - s.l) / s.l + Math.abs(w - s.w) / s.w;
    if (score < bestScore) {
      bestScore = score;
      best = s;
    }
  }
  return best;
}

export function round10k(n: number): number {
  return Math.round(n / 10000) * 10000;
}

type PoolOptions = {
  length: number;
  width: number;
  heat: boolean;
  autoCl: boolean;
  autoBw: boolean;
};

export function calculatePoolCost({ length, width, heat, autoCl, autoBw }: PoolOptions) {
  const area = length * width;
  const size = pickSize(length, width);

  // Станция промывки уже дозирует химию — отдельная станция не нужна
  const disinfection = autoCl || autoBw;
  const heatEquip = heat ? size.heat : 0;
  const autoEquip = autoBw ? DOZBOX + size.autoclean : autoCl ? DOZ_STATION : 0;
  const installBase =
    size.install + (heat ? INSTALL_HEAT : 0) + (autoBw ? INSTALL_DOZBOX : autoCl ? INSTALL_DOZ : 0);
  const discount = Math.round(installBase * installationOffer.percent / 100);
  const installTotal = installBase - discount;
  const equipTotal = size.equip + heatEquip + autoEquip;
  const total = size.bowl + size.build + equipTotal + installTotal;
  const totalRounded = round10k(total);

  return { area, size: { ...size }, disinfection, discount, installTotal, equipTotal, total, totalRounded };
}
