import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';

const bundle = await build({
  entryPoints: ['src/app/components/admin/workspace/projectInsights.ts'],
  bundle: true, platform: 'node', format: 'esm', write: false,
});
const { latestPayment, pendingAccess, totalFigures, monthByCurrency, verifyRegions, emptyGeo, projectCampaigns, usableLink } =
  await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].contents).toString('base64'));

test('Кампании проекта: свои и чужие размещения исключены, разные валюты и пропуски учитываются отдельно', () => {
  const point = {placement_id:'a', currency:'USD', impressions:50, clicks:10, spend_cents:1000};
  const rows = projectCampaigns({entries:[
    {id:'a',scope:'project',work_id:1}, {id:'b',scope:'project',work_id:2},
    {id:'c',scope:'own',work_id:null}, {id:'d',scope:'project',work_id:1},
  ],metrics:[point,{...point,clicks:5}, {...point,currency:'EUR',spend_cents:null},
    {...point,placement_id:'b'}, {...point,placement_id:'c'}]},1);
  assert.deepEqual(rows.map(r=>r.placement.id),['a','d']);
  assert.deepEqual(rows[0].totals[0],{impressions:100, clicks:15, cents:2000, currency:'USD',days:2});
  assert.equal(rows[0].totals[1].cents,null);
  assert.deepEqual(rows[1].totals,[]);
});

test('Материалы: только доступные адреса документов без данных входа', () => {
  for (const url of ['/uploads/file.pdf','https://example.org/report']) assert.ok(usableLink(url));
  for (const url of ['','//example.org','https://u:p@example.org','javascript:void(0)']) assert.ok(!usableLink(url));
});

test('CRM: не показывает отменённый платёж как последний', () => {
  const bill = {id: 1, status: 'issued', amount: 900, payments: [
    {id:1, paid_on:'2026-09-20', amount_cents:10_000},
    {id:2, paid_on:'2026-09-20', amount_cents:2500},
    {id:3, paid_on:'2026-09-21', amount_cents:4000, voided_at:'2026-09-24'},
    {id:4, paid_on:null, amount_cents:500},
  ]};
  const result = latestPayment([bill, {...bill,status:'cancelled'}, {...bill,status:'draft'},
    {id:2,status:'paid',paid_at:'2026-08-31',amount:80}]);
  assert.equal(result.latest.id, 2);
  assert.equal(result.latest.amount, 25);
  assert.equal(result.latest.invoice.id, 1);
  assert.equal(result.undated, 1);
  assert.equal(latestPayment([{status:'paid',paid_at:null,amount:15}]).latest, undefined);
});

test('Ожидания: доступы клиента и отдельного проекта не подменяют друг друга', () => {
  const result = pendingAccess({
    resources:[{kind:'access',state:'waiting',title:'Кабинет',work_id:7},
      {kind:'file',state:'waiting',title:'Файл',work_id:7},
      {kind:'access',state:'revoked',title:'Архив',work_id:8}],
    common:{access:[{status:'waiting',client_id:7,name:'Аналитика'}, {status:'granted',client_id:7,name:'Сайт'}]},
  });
  assert.deepEqual(result.projects.get(7), ['Кабинет']);
  assert.deepEqual(result.clients.get(7), ['Аналитика']);
  assert.equal(result.projects.has(8),false);
});

test('Кампании: месяц, фильтры проектов и валюта ограничивают итог, цена заявки считается по суммам', () => {
  const one = {work_id:1,currency:'USD',month:'2026-09',spend:40,leads:2,sales:1,revenue:100};
  const result = monthByCurrency([one, {...one,work_id:2,spend:60,leads:8}, {...one,work_id:3,currency:'EUR'},
    {...one,work_id:4}, {...one,month:'2026-08'}], '2026-09',new Set([1,2,3]));
  assert.equal(result.length,2);
  assert.equal(result[0].spend,100);
  assert.equal(result[0].cpl,10);
  assert.equal(result[1].currency,'EUR');
  assert.equal(result[1].leads,2);
});

test('Пустые поля отличаются от нуля, неполные столбцы и деление на ноль не дают ложных чисел', () => {
  assert.deepEqual(totalFigures([]), {spend:null,leads:null,cpl:null,sales:null,revenue:null});
  assert.deepEqual(totalFigures([{spend:0.1,leads:0,sales:0,revenue:null},{spend:0.2,leads:0,sales:0,revenue:2}]),
    {spend:0.3,leads:0,cpl:null,sales:0,revenue:null});
});

test('Страны: исключает повторы, строки итогов, неполные строки и недопустимые показатели', () => {
  const a = {...emptyGeo(),geo:'Польша',spend:'80,25',leads:'8',sales:'2',revenue:'4'};
  const b = {...emptyGeo(),geo:'Италия',spend:'19.75',leads:'2',sales:''};
  assert.deepEqual(verifyRegions([a,b]).totals, {spend:100,leads:10,cpl:10,sales:null,revenue:null});
  for (const change of [{geo:' ПОЛЬША '},{geo:'итого'}, {geo:'Total'}, {geo:''}, {leads:'0.5'},
    {revenue:'-1'}, {spend:'2.111'}, {spend:'12x'}, {spend:'1000000000'}]) {
    assert.ok(verifyRegions([a,{...b,...change}]).error);
  }
  assert.ok(verifyRegions([a,{...emptyGeo(),geo:'Италия'}]).error);
});
