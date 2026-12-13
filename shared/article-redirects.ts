/**
 * Адреса статей и кейсов, которые сменили слаг.
 *
 * В опубликованных статьях остаются ссылки на прежний адрес (DA-150): две
 * статьи вели на кейс премиум-сегмента по старому слагу и получали 404.
 * Текст статьи живёт в базе, и править его — дело владельца; пока ссылка не
 * исправлена, старый адрес отвечает постоянным переходом на новый — и на
 * сервере (301), и внутри сайта. Список общий для сервера и браузера.
 *
 * Добавлять сюда пару «старый → новый» при каждом переименовании
 * опубликованного материала.
 */
export const RENAMED_ARTICLE_SLUGS: Readonly<Record<string, string>> = {
  'trafik-dlya-premialnyh-nish-i-lyuks-segmenta-kak-poluchat-zayavki-s-chekom-ot-10000':
    'trafik-dlya-premialnyh-nish-i-lyuks-segmenta-2-goda-raboty-i-260k-reklamnogo-byudzheta',

  // Консолидация узких микротем в тематические хабы (Фаза 3A, 59 записей)
  // Хаб: Приложения (Meta Apps)
  'trialy-i-pervye-oplaty-prilozheniya':
    'reklama-mobilnyh-prilozheniy-v-meta-ads-ot-trekinga-do-okupaemyh-podpisok',
  'okupaemost-mobilnoy-igry-d7-d30':
    'reklama-mobilnyh-prilozheniy-v-meta-ads-ot-trekinga-do-okupaemyh-podpisok',
  'kreativ-igry-geympley':
    'reklama-mobilnyh-prilozheniy-v-meta-ads-ot-trekinga-do-okupaemyh-podpisok',
  'vozvraty-podpisok-prilozheniya':
    'reklama-mobilnyh-prilozheniy-v-meta-ads-ot-trekinga-do-okupaemyh-podpisok',
  'organic-paid-ustanovki':
    'reklama-mobilnyh-prilozheniy-v-meta-ads-ot-trekinga-do-okupaemyh-podpisok',
  'vremya-do-pokupki-app':
    'reklama-mobilnyh-prilozheniy-v-meta-ads-ot-trekinga-do-okupaemyh-podpisok',
  'ustanovka-i-pervyy-zapusk':
    'reklama-mobilnyh-prilozheniy-v-meta-ads-ot-trekinga-do-okupaemyh-podpisok',
  'push-uvedomleniya-i-vozvrat':
    'reklama-mobilnyh-prilozheniy-v-meta-ads-ot-trekinga-do-okupaemyh-podpisok',
  'pokupki-v-prilozhenii-tip-dohoda':
    'reklama-mobilnyh-prilozheniy-v-meta-ads-ot-trekinga-do-okupaemyh-podpisok',
  'pervyy-seans-onboarding':
    'reklama-mobilnyh-prilozheniy-v-meta-ads-ot-trekinga-do-okupaemyh-podpisok',
  'komu-dostupna-akciya-v-prilozhenii':
    'reklama-mobilnyh-prilozheniy-v-meta-ads-ot-trekinga-do-okupaemyh-podpisok',
  'vozvrat-posle-neudachnogo-platezha':
    'reklama-mobilnyh-prilozheniy-v-meta-ads-ot-trekinga-do-okupaemyh-podpisok',
  'pervyy-zapusk-offlayn-app':
    'reklama-mobilnyh-prilozheniy-v-meta-ads-ot-trekinga-do-okupaemyh-podpisok',
  'oplatil-na-sayte-poluchil-dostup-v-app':
    'reklama-mobilnyh-prilozheniy-v-meta-ads-ot-trekinga-do-okupaemyh-podpisok',
  'test-ceny-podpiski':
    'reklama-mobilnyh-prilozheniy-v-meta-ads-ot-trekinga-do-okupaemyh-podpisok',
  'migraciya-analitiki-app':
    'reklama-mobilnyh-prilozheniy-v-meta-ads-ot-trekinga-do-okupaemyh-podpisok',

  // Хаб: Онлайн-школы и инфобизнес
  'sendpulse-registraciya-na-urok':
    'targetolog-dlya-onlayn-shkol-i-infobiza-kak-okupat-trafik-v-meta-ads',
  'konsultaciya-ili-oplata-kursa':
    'targetolog-dlya-onlayn-shkol-i-infobiza-kak-okupat-trafik-v-meta-ads',
  'zapis-vebinara-posle-efira':
    'targetolog-dlya-onlayn-shkol-i-infobiza-kak-okupat-trafik-v-meta-ads',
  'platnyy-pervyy-produkt-shkoly':
    'targetolog-dlya-onlayn-shkol-i-infobiza-kak-okupat-trafik-v-meta-ads',
  'spisok-ozhidaniya-kursa':
    'targetolog-dlya-onlayn-shkol-i-infobiza-kak-okupat-trafik-v-meta-ads',
  'avtovebinar-vremya-seansa':
    'targetolog-dlya-onlayn-shkol-i-infobiza-kak-okupat-trafik-v-meta-ads',
  'efir-raznye-istochniki':
    'targetolog-dlya-onlayn-shkol-i-infobiza-kak-okupat-trafik-v-meta-ads',
  'otchyet-prodyuseru-po-potokam':
    'targetolog-dlya-onlayn-shkol-i-infobiza-kak-okupat-trafik-v-meta-ads',
  'otdel-prodazh-vyhodnye':
    'targetolog-dlya-onlayn-shkol-i-infobiza-kak-okupat-trafik-v-meta-ads',
  'urok-nachal-no-ne-zakonchil':
    'targetolog-dlya-onlayn-shkol-i-infobiza-kak-okupat-trafik-v-meta-ads',

  // Хаб: Деньги, маржа и бюджет
  'oplaty-posle-zapuska-kursa': 'byudzhet-po-marzhe-tovara',
  'skidka-ili-rassrochka-kursa': 'byudzhet-po-marzhe-tovara',
  'skidki-i-roas-magazina': 'byudzhet-po-marzhe-tovara',
  'porog-byudzheta-dlya-pauzy': 'byudzhet-po-marzhe-tovara',
  'predzakaz-kursa-minimum-gruppy': 'byudzhet-po-marzhe-tovara',
  'skolko-stoit-proizvodstvo-kreativa': 'byudzhet-po-marzhe-tovara',
  'raznye-valyuty-reklama-vyruchka': 'byudzhet-po-marzhe-tovara',
  'chto-delat-s-nedostupnym-promo': 'byudzhet-po-marzhe-tovara',
  'porog-besplatnoy-dostavki': 'byudzhet-po-marzhe-tovara',

  // Хаб: Google Ads
  'istoriya-izmeneniy-google':
    'google-ads-v-2026-kak-svyazka-search-performance-max-daet-stabilnyy-roi',
  'google-zvonki-v-konversii':
    'google-ads-v-2026-kak-svyazka-search-performance-max-daet-stabilnyy-roi',
  'dlinnyy-cikl-google-ads':
    'google-ads-v-2026-kak-svyazka-search-performance-max-daet-stabilnyy-roi',
  'tovara-net-v-nalichii':
    'google-ads-v-2026-kak-svyazka-search-performance-max-daet-stabilnyy-roi',
  'ai-max-kuda-vedet-reklama':
    'google-ads-v-2026-kak-svyazka-search-performance-max-daet-stabilnyy-roi',
  'google-merchant-cena-s-dostavkoy':
    'google-ads-v-2026-kak-svyazka-search-performance-max-daet-stabilnyy-roi',
  'geo-google-iz-drugogo-goroda':
    'google-ads-v-2026-kak-svyazka-search-performance-max-daet-stabilnyy-roi',
  'google-ads-raspisanie-zvonkov':
    'google-ads-v-2026-kak-svyazka-search-performance-max-daet-stabilnyy-roi',

  // Хаб: Аналитика и атрибуция
  'dubl-zayavki-v-crm':
    'analitika-i-atributsiya-v-2026-kak-perestat-sporit-o-lidah-i-schitat-pribyl',
  'forma-korotkaya-ili-dlinnaya':
    'analitika-i-atributsiya-v-2026-kak-perestat-sporit-o-lidah-i-schitat-pribyl',
  'sozvon-ne-sostoyalsya':
    'analitika-i-atributsiya-v-2026-kak-perestat-sporit-o-lidah-i-schitat-pribyl',
  'brend-trafik-posle-vebinara':
    'analitika-i-atributsiya-v-2026-kak-perestat-sporit-o-lidah-i-schitat-pribyl',
  'sobstvennyy-testovyy-zakaz':
    'analitika-i-atributsiya-v-2026-kak-perestat-sporit-o-lidah-i-schitat-pribyl',
  'dva-produkta-odin-lid':
    'analitika-i-atributsiya-v-2026-kak-perestat-sporit-o-lidah-i-schitat-pribyl',
  'kanaly-kontakta-v-otchete':
    'analitika-i-atributsiya-v-2026-kak-perestat-sporit-o-lidah-i-schitat-pribyl',

  // Хаб: Meta Ads (снижение CPA и креативы)
  'skolko-kreativov-dlya-testa':
    'kak-snizit-cpa-v-meta-ads-v-2026-rabochaya-sistema-a-ne-magiya',
  'obratnaya-svyaz-po-lidam':
    'kak-snizit-cpa-v-meta-ads-v-2026-rabochaya-sistema-a-ne-magiya',
  'karta-kreativnyh-gipotez':
    'kak-snizit-cpa-v-meta-ads-v-2026-rabochaya-sistema-a-ne-magiya',
  'katalog-odin-tovar-raznye-varianty':
    'kak-snizit-cpa-v-meta-ads-v-2026-rabochaya-sistema-a-ne-magiya',
  'otzyvy-kak-material-dlya-reklamy':
    'kak-snizit-cpa-v-meta-ads-v-2026-rabochaya-sistema-a-ne-magiya',
  'otsenka-video-bez-zvuka':
    'kak-snizit-cpa-v-meta-ads-v-2026-rabochaya-sistema-a-ne-magiya',

  // Хаб: Локальный бизнес и гео-реклама
  'servisnaya-zona-po-vremeni-v-puti':
    'lokalnyy-biznes-i-geo-reklama-v-2026-kak-privesti-klientov-v-tochku-prodazh',
  'kalendar-prazdnikov-i-kampaniya':
    'lokalnyy-biznes-i-geo-reklama-v-2026-kak-privesti-klientov-v-tochku-prodazh',

  // Хаб: Выбор подрядчика / таргетолога
  'oplata-po-etapam-podryadchiku': 'kak-sravnit-podryadchikov-po-otchetu',
};

export function renamedArticleSlug(slug: string | undefined | null): string | null {
  if (!slug) return null;
  return Object.prototype.hasOwnProperty.call(RENAMED_ARTICLE_SLUGS, slug) ? RENAMED_ARTICLE_SLUGS[slug] : null;
}
