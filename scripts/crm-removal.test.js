import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { D1Database, freshDatabase } from './test-helpers/d1-memory.js';

const source = await build({ entryPoints: ['functions/_lib/crm-removal.ts'], bundle: true, write: false, platform: 'node', format: 'esm' });
const { removeCrmRecord } = await import('data:text/javascript;base64,' + Buffer.from(source.outputFiles[0].contents).toString('base64'));

function fixture() {
  const sqlite = freshDatabase();
  sqlite.exec(`
    PRAGMA foreign_keys=ON;
    INSERT INTO leads (id,name) VALUES (9,'Заявка');
    INSERT INTO clients (id,name,lead_id) VALUES (1,'Тест',9),(2,'Другой',NULL);
    INSERT INTO client_work (id,client_id,kind,title) VALUES (1,1,'project','А'),(2,1,'project','Б'),(3,2,'service','В');
    INSERT INTO invoices (id,client_id,work_id,amount,currency,status) VALUES
      (1,1,1,1500,'USD','issued'),(2,1,2,20,'EUR','issued'),(3,2,3,1,'USD','issued');
    INSERT INTO invoice_payments (invoice_id,amount_cents,paid_on,request_key) VALUES
      (1,100000,'2026-12-12','a'),(2,500,'2026-12-13','b');
    INSERT INTO client_tasks (work_id,client_id,invoice_id,title) VALUES (1,1,1,'Задача'),(NULL,1,NULL,'Общая');
    INSERT INTO client_work_resources(work_id,kind,title) VALUES (1,'link','Пример');
    INSERT INTO client_work_months(work_id,month) VALUES(1,'2026-12');
    INSERT INTO time_entries(client_id,work_id,day,hours) VALUES (1,1,'2026-12-01',1);
    INSERT INTO client_notes(client_id,body) VALUES(1,'Заметка');
  `);
  const db = new D1Database(sqlite);
  db.batch = async (statements) => {
    sqlite.exec('BEGIN');
    try {
      const results = [];
      for (const s of statements) results.push(await s.run());
      sqlite.exec('COMMIT');
      return results;
    } catch (e) {
      sqlite.exec('ROLLBACK');
      throw e;
    }
  };
  const run = (kind, confirmation) => removeCrmRecord(db, { id: 1, kind, action: confirmation ? 'remove' : 'preview', ...confirmation });
  const n = (table) => sqlite.prepare('SELECT count(*) AS n FROM ' + table).get().n;
  return { db, sqlite, run, n };
}

test('Удаление проекта и клиента независимо сохраняет заявку и чужие проекты', async () => {
  const { run, n, sqlite } = fixture();
  const project = await run('work');
  assert.deepEqual(project.totals, [{ currency: 'USD', cents: 100000 }]);
  assert.equal(project.counts.client_work_months, 1);
  await assert.rejects(run('client', project), { status: 409 });
  await assert.rejects(run('work', { ...project, confirmation: '' }), { status: 409 });
  await run('work', project);
  assert.equal(n('clients'), 2);
  assert.equal(n('invoices'), 2);
  assert.equal(n('invoice_payments'), 1);
  assert.equal(n('client_tasks'), 1);
  assert.equal(n('time_entries'), 0);
  assert.equal(n('client_notes'), 1);
  const client = await run('client');
  assert.deepEqual(client.totals, [{ currency: 'EUR', cents: 500 }]);
  await run('client', client);
  assert.equal(n('clients'), 1);
  assert.equal(n('client_work'), 1);
  assert.equal(n('invoices'), 1);
  assert.equal(n('invoice_payments'), 0);
  assert.equal(n('client_notes'), 0);
  assert.equal(n('client_tasks'), 0);
  assert.equal(n('leads'), 1);
  assert.equal(sqlite.prepare('SELECT id FROM invoices').get().id, 3);
  assert.deepEqual(sqlite.prepare('PRAGMA foreign_key_check').all(), []);
  await assert.rejects(run('client', client), { status: 404 });
  sqlite.close();
});

test('Новая оплата после подтверждения и сбой внутри пакета не оставляют частично удалённые записи', async () => {
  const { run, n, sqlite, db } = fixture();
  const preview = await run('client');
  const batch = db.batch;
  db.batch = (s) => {
    sqlite.exec("INSERT INTO invoice_payments(invoice_id,amount_cents,request_key) VALUES(1,100,'race')");
    return batch(s);
  };
  await assert.rejects(run('client', preview), { status: 409 });
  assert.equal(n('invoice_payments'), 3);
  db.batch = batch;
  await assert.rejects(run('client', preview), { status: 409 });
  sqlite.exec("CREATE TRIGGER failed BEFORE DELETE ON clients BEGIN SELECT RAISE(ABORT,'failed'); END");
  await assert.rejects(run('client', await run('client')), /failed/);
  assert.equal(n('invoice_payments'), 3);
  assert.equal(n('client_work'), 3);
  sqlite.close();
});
