// Shared by the printed sections and the editor. Saving a different section
// must not replace the book copy with defaults from the previous homepage.
export const projects = [
 ['concierge.webp','Meta Ads','Как найти клиентов для консьерж-сервиса','Вместе с командой проверяли, какие обращения приводят к заказу. По этим данным меняли аудитории и объявления.','22–29','заявок в неделю','cases/prodvizhenie-premialnogo-konserzh-servisa-klienty-i-trafik-dlya-konserzh-servisa-cherez-targetirovannuyu-reklamu','Читать кейс'],
 ['ecommerce-photo.webp','Google Ads + Meta Ads','Как вернуть покупателя в магазин','В поиске и Shopping находили тех, кто уже выбирал товар. В Meta напоминали о товарах, оставшихся в корзине.','30 000+','покупок','cases/','Другие кейсы'],
 ['infoproduct-photo.webp','Google Ads + Meta Ads','Как набирали учеников на курс','Сравнивали стоимость заявки с оплатами. Так стало видно, какие объявления приводят учеников на платный курс.','до $5','за заявку','online-schools/','Продвижение онлайн-школ']
 ] as const;

export const defaultCTA = { title: 'Как распределить бюджет между поиском и соцсетями?', button: 'Обсудить проект', description: '' };

export const bookCaseStatIndex = (index: number) => index === 2 ? 2 : 1;
