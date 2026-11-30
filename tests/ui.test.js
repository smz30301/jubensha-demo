import test from 'node:test';
import assert from 'node:assert/strict';
import {demoData} from '../js/demo-data.js';
import {renderPage} from '../js/pages.js';

const db=demoData();
const views=[
  [{user_id:'a1',role:'admin',store_id:'s1'},'settings'],
  [{user_id:'p1',role:'player',store_id:null},'profile'],
];

test('数据库设置和个人页不提供清空演示数据入口',()=>{
  for(const [identity,page] of views){
    const html=renderPage(db,identity,page,{},true);
    assert.ok(!html.includes('data-action="reset"'));
    assert.ok(html.includes('Supabase 数据库模式'));
    assert.ok(html.includes('data-action="export"'));
  }
});

test('本地模式明确设备存储范围并保留演示重置入口',()=>{
  for(const [identity,page] of views){
    const html=renderPage(db,identity,page,{});
    assert.ok(html.includes('数据仅保存在本设备'));
    assert.ok(html.includes('DEMO ONLY'));
    assert.ok(html.includes('data-action="reset"'));
  }
});

test('剧本与场次页只给门店管理员显示批量导入入口',()=>{
  const admin={user_id:'a1',role:'admin',store_id:'s1'};
  const scripts=renderPage(db,admin,'scripts',{});
  const sessions=renderPage(db,admin,'sessions',{});
  assert.ok(scripts.includes('data-action="import_scripts"'));
  assert.ok(scripts.includes('批量导入本单'));
  assert.ok(sessions.includes('data-action="import_sessions_history"'));
  assert.ok(sessions.includes('导入历史记录'));
  assert.ok(sessions.includes('data-action="import_sessions_settle"'));
  assert.ok(sessions.includes('导入本月记录'));
  assert.ok(sessions.includes('不扣余额、不记收款、不算 DM 提成'));

  const dm={user_id:'d1',role:'dm',store_id:'s1'};
  assert.ok(!renderPage(db,dm,'scripts',{}).includes('import_scripts'));
  assert.ok(!renderPage(db,dm,'sessions',{}).includes('import_sessions'));
  assert.ok(!renderPage(db,dm,'sessions',{}).includes('import_sessions_history'));
  assert.ok(!renderPage(db,dm,'sessions',{}).includes('import_sessions_settle'));

  const player={user_id:'p1',role:'player',store_id:null};
  assert.ok(!renderPage(db,player,'scripts',{}).includes('import_scripts'));
});
