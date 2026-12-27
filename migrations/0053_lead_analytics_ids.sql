-- Сохранение клиентских идентификаторов GA4 / Яндекс.Метрики и кликовых меток
-- (utm_id, gclid, wbraid, gbraid, yclid, fbclid) в карточке заявки для
-- офлайн-склейки сделок с рекламными системами (F-MP01-018).
--
-- Все колонки добавляются с DEFAULT '', поэтому существующие строки и код до
-- применения миграции продолжают работать без ошибок.

ALTER TABLE leads ADD COLUMN ga_client_id TEXT NOT NULL DEFAULT '';
ALTER TABLE leads ADD COLUMN yandex_client_id TEXT NOT NULL DEFAULT '';
ALTER TABLE leads ADD COLUMN utm_id TEXT NOT NULL DEFAULT '';
ALTER TABLE leads ADD COLUMN gclid TEXT NOT NULL DEFAULT '';
ALTER TABLE leads ADD COLUMN wbraid TEXT NOT NULL DEFAULT '';
ALTER TABLE leads ADD COLUMN gbraid TEXT NOT NULL DEFAULT '';
ALTER TABLE leads ADD COLUMN yclid TEXT NOT NULL DEFAULT '';
ALTER TABLE leads ADD COLUMN fbclid TEXT NOT NULL DEFAULT '';
