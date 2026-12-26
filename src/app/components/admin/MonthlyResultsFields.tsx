import type { ReactNode } from 'react';

/** Both records keep their own input names, validation and save handlers. */
export function MonthlyResultsFields({ metrics, sent, link, note }: {
  metrics: ReactNode;
  sent: ReactNode;
  link: ReactNode;
  note: ReactNode;
}) {
  return (
    <div className="monthly-fields">
      <div className="monthly-fields__metrics" role="group" aria-label="Показатели за месяц">
        {metrics}
      </div>
      <p className="admin-hint">Выручка — сумма продаж клиента за месяц. Оплату ваших услуг указывайте в «Финансах». Если цифра неизвестна, оставьте поле пустым.</p>
      <div className="monthly-fields__report" role="group" aria-label="Отчёт для клиента">
        <div>
          {link}
          <p className="admin-hint">Вставьте ссылку на готовый отчёт, например в Google Таблицах. После сохранения его можно открыть из таблицы.</p>
        </div>
        <div>
          {sent}
          <p className="admin-hint">Укажите дату, когда отправили отчёт клиенту. Система сама его не отправляет.</p>
        </div>
      </div>
      {note}
    </div>
  );
}
