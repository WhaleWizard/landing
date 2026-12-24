import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import { D1Database } from './d1-memory.js';

// Bridge narrow article fakes to a real security schema instead of bypassing auth.
export function securityStore() {
  const db=new DatabaseSync(':memory:');
  for(const f of ['0036_admin_2fa.sql','0051_admin_security_state.sql']) db.exec(readFileSync('migrations/'+f,'utf8'));
  return new D1Database(db);
}
export const isSecurityQuery = sql => /\b(?:admin_sessions|security_rate_windows)\b/i.test(sql);
