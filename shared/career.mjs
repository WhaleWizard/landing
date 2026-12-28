// Стаж специалиста и основание бренда — разные факты. Опыт в отдельных
// направлениях и продолжительность клиентских проектов хранятся отдельно.
export const BRAND_YEAR = '2022';
export const CAREER_STAT = { value: 'с 2020', label: 'в digital-рекламе' };
export const AUTHOR_BYLINE = 'В digital-рекламе с 2020 года';
export const RUSLAN_BIO = 'Руслан работает в digital-рекламе с 2020 года. В 2022 году он создал бренд Whale Wizard.';

// Старый редактор сохранял четыре показателя целиком даже при правке заголовка.
// Меняем только точное совпадение двух полей из бывшего дефолта при чтении.
export function restoreCareerStat(content) {
  const stats = content?.testimonials?.stats;
  const legacy = row => row?.value === '5 лет' && row.label === 'Опыта в маркетинге';
  if (!Array.isArray(stats) || !stats.some(legacy)) return content;
  return {
    ...content,
    testimonials: {
      ...content.testimonials,
      stats: stats.map(row => legacy(row) ? { ...row, ...CAREER_STAT } : row),
    },
  };
}
