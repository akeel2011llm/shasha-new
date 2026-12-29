import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
test('cleanup scheduler fails closed without a secret and denies client invocation',async()=>{
 const db=new PGlite();
 try{
 await db.exec(`create role anon;create role authenticated;create schema shasha_private;create schema vault;create schema extensions;create schema cron;
 create table vault.decrypted_secrets(name text,decrypted_secret text);
 create type extensions.http_header as (field text,value text);
 create type extensions.http_request as (method text,uri text,headers extensions.http_header[],content_type text,content text);
 create function extensions.http_header(field text,value text) returns extensions.http_header language sql as $$select row(field,value)::extensions.http_header$$;
 create table extensions.calls(uri text);
 create table extensions.curlopt(field text,value text);
 create function extensions.http_set_curlopt(field text,value text) returns void language sql as $$insert into extensions.curlopt values(field,value)$$;
 create function extensions.http(req extensions.http_request) returns table(status integer) language plpgsql as $$begin insert into extensions.calls values(req.uri);return query select 204;end$$;
 create function cron.schedule(text,text,text) returns integer language sql as $$select 1$$;`);
 await db.exec(await readFile(new URL('../supabase/migrations/20261221064605_phase2_screenshot_cleanup_schedule.sql',import.meta.url),'utf8'));
 await db.exec(await readFile(new URL('../supabase/phase2_screenshot_cleanup_modern_key_draft.sql',import.meta.url),'utf8'));
 await db.exec(await readFile(new URL('../supabase/migrations/20261229100000_phase2_screenshot_cleanup_timeout.sql',import.meta.url),'utf8'));
 await db.exec('select shasha_private.run_screenshot_cleanup()');assert.equal((await db.query('select count(*)::int n from extensions.calls')).rows[0].n,0);
 await db.exec("insert into vault.decrypted_secrets values ('shasha_storage_cleanup_service_key','sb_secret_fake'),('shasha_project_url','https://project.supabase.co')");
 await db.exec('select shasha_private.run_screenshot_cleanup()');assert.equal((await db.query('select count(*)::int n from extensions.calls')).rows[0].n,1);
 assert.deepEqual((await db.query('select field,value from extensions.curlopt')).rows,[{field:'CURLOPT_TIMEOUT_MS',value:'20000'}]);
 await db.exec('set role authenticated');await assert.rejects(()=>db.query('select shasha_private.run_screenshot_cleanup()'));
 }finally{await db.close();}
});
