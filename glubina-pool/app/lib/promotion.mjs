// Условия меняются вместе с выпуском статического сайта.
const campaign = {
  name: "Зимняя акция",
  percent: 20,
  active: true,
};

const { name, percent, active } = campaign;
if (typeof active !== "boolean" || !name.trim() || !Number.isInteger(percent) || percent < 1 || percent > 100) {
  throw new Error("Проверьте активность, название и процент скидки на монтаж");
}

export const installationOffer = {
  percent: active ? percent : 0,
  label: active ? `${name}. Скидка ${percent}% на монтажные работы` : "",
  lineSuffix: active ? ` (−${percent}%)` : "",
  leadSuffix: active ? ` (скидка −${percent}% на монтаж учтена)` : "",
};
