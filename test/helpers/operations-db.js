import { DatabaseSync } from 'node:sqlite';
import { readFileSync, readdirSync } from 'node:fs';
import worker from '../../src/index.js';

// In-memory subset of D1 to exercise the real migration SQL and Worker routes.
export function fixture() {
  const sql = new DatabaseSync(':memory:');
  for (const file of readdirSync('migrations').filter(f=>f.endsWith('.sql')).sort()) {
    sql.exec(readFileSync('migrations/'+file,'utf8'));
  }
  const DB = {
    prepare(query) {
      const s=sql.prepare(query);
      let args=[];
      return {
        bind(...v) {args=v;return this;},
        first() {return s.get(...args) || null;},
        all() {return {results:s.all(...args),meta:{changes:0}};},
        run() {return {meta:s.run(...args)};},
        execute() {return s.columns().length ? this.all() : this.run();}
      };
    },
    batch(list) {
      sql.exec('BEGIN');
      try {
        const results=list.map(s=>s.execute());
        sql.exec('COMMIT');
        return results;
      } catch(e) {sql.exec('ROLLBACK');throw e;}
    }
  };
  const env={ DB, DEV_BYPASS_EMAIL:'teste@example.invalid', ENCRYPTION_KEY:Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64') };
  async function api(path,body,method=body?'POST':'GET') {
    const r=await worker.fetch(new Request('http://localhost/api/'+path,{
      method,body:JSON.stringify(body),headers:{'Content-Type':'application/json'}
    }),env);
    const data = await r.json();
    if (r.status>=400) throw Object.assign(new Error(data.error),{status:r.status});
    return data;
  }
  return { env,sql,api };
}
export const profile = {
  name:'Marca teste',handle:'@teste',platform:'tiktok',region:'US',advertiser:'987654321987654321',
  center:'Organização',objective:'Vendas',owner:'Equipe'
};
