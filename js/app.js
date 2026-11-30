import {api,cloud} from './api.js';
import {config} from '../config.js';
import {roles,demoIdentity} from './auth.js';
import {esc,money,cents,today,month,monthEnd,formatTime,label,sum} from './utils.js';
import {methods} from './domain.js';
import {wages} from './finance.js';
import {btn,badge,field,select,area,panel,table,cover,empty} from './ui.js';
import {renderPage,adminNav,dmNav,playerNav,platformNav,find,uname,bname,sessionTable,recruitmentCard,postCard,applicationTable,ledgerTable} from './pages.js';
let c=null,db=null,page='dashboard',filters={},busy=false,writeCommitted=false,drawerFocus=null;
const identityKey='script-store-identity-v1';
const cities=['青岛市','济南市','烟台市'];
const root=document.querySelector('#app'),modal=document.querySelector('#modal');
const storeId=()=>c.store_id;
const staff=()=>db.store_members.filter(m=>m.store_id===storeId()&&m.role==='dm'&&m.active);
const options=(rows,key='name')=>rows.map(r=>[r.id,r[key]]);
const asyncActions=new Set(['login','switch_to','workspace','logout','status_confirm','application_yes','application_no','dm_permission_yes','like','favorite_post','favorite_script','moderate_yes','reset_yes']);
const unknownRequest=error=>cloud&&(error instanceof TypeError||error.name==='AbortError'||/无效响应|网络|连接|fetch|timeout/i.test(error.message||''));
function setBusy(value){busy=value;document.body.classList.toggle('is-busy',value);root.setAttribute('aria-busy',String(value));modal.setAttribute('aria-busy',String(value));document.querySelector('#pending').hidden=!value;const note=modal.querySelector('.modal-pending');if(note)note.hidden=!value;if(value){clearTimeout(render.timer);document.querySelectorAll('button,input,select,textarea').forEach(el=>{if(!el.disabled){el.dataset.pendingDisabled='true';el.disabled=true;}});}else document.querySelectorAll('[data-pending-disabled]').forEach(el=>{el.disabled=false;delete el.dataset.pendingDisabled;});}
function setDrawer(open,restoreFocus=true){const sidebar=root.querySelector('.sidebar'),small=window.matchMedia('(max-width:850px)').matches,wasOpen=document.body.classList.contains('drawer-open');if(open&&(!sidebar||!small))return;if(open&&!wasOpen)drawerFocus=root.querySelector('.mobile-menu');document.body.classList.toggle('drawer-open',open);document.querySelector('#drawer-overlay').hidden=!open;if(sidebar){sidebar.classList.toggle('open',open);sidebar.inert=small&&!open;if(open){sidebar.setAttribute('role','dialog');sidebar.setAttribute('aria-modal','true');}else{sidebar.removeAttribute('role');sidebar.removeAttribute('aria-modal');}}const workspace=root.querySelector('.workspace');if(workspace)workspace.inert=open;root.querySelector('.mobile-menu')?.setAttribute('aria-expanded',String(open));if(open&&!busy)sidebar.querySelector('button:not(:disabled)')?.focus();else if(wasOpen&&restoreFocus&&!busy){const target=drawerFocus?.isConnected?drawerFocus:root.querySelector('.mobile-menu');target?.focus();}}
function toast(text){const t=document.querySelector('#toast');t.textContent=text;t.classList.add('show');clearTimeout(toast.timer);toast.timer=setTimeout(()=>t.classList.remove('show'),4000);}
function dialog(title,html){setDrawer(false,false);modal.setAttribute('aria-label',title);modal.innerHTML=`<div class="modal-header"><h2>${esc(title)}</h2>${btn('关闭','close')}</div><div class="modal-content"><p class="modal-pending" role="status" ${busy?'':'hidden'}>正在处理，请勿重复操作…</p>${html}</div>`;if(!modal.open)modal.showModal();document.body.classList.add('modal-open');}
function form(title,html,submit,submitClass='primary'){dialog(title,`<form id="edit-form">${html}<div class="error" role="alert" tabindex="-1"></div><div class="form-actions">${btn('取消','close')}<button class="${submitClass}" type="submit">${esc(submit||'保存')}</button></div></form>`);document.querySelector('#edit-form').onsubmit=async e=>{e.preventDefault();const f=e.currentTarget;if(busy||f.dataset.resultUnknown==='true')return;const data=new FormData(f),button=f.querySelector('[type=submit]'),title=button.textContent;let saved=false,unknown=false;writeCommitted=false;try{setBusy(true);button.textContent='正在保存…';await form.save(data,f);saved=true;modal.close();await refresh();toast('操作已保存');}catch(error){if(saved)toast('操作已保存，但列表刷新失败。请刷新页面核对数据。');else{unknown=unknownRequest(error);if(unknown)f.dataset.resultUnknown='true';f.querySelector('.error').textContent=unknown?'请求结果未确认，请先刷新核对记录，避免重复提交。':error.message;f.querySelector('.error').focus();}}finally{setBusy(false);if(f.isConnected){button.textContent=unknown?'请先刷新核对记录':title;button.disabled=unknown;}}};}
function remember(){if(!cloud)try{sessionStorage.setItem(identityKey,JSON.stringify({c,page,filters}));}catch{ /* 身份缓存不可用时仍可继续本次操作。 */ }}
async function command(action,payload){await api.command(c,action,payload);writeCommitted=true;}
function login(){setDrawer(false,false);c=null;document.body.dataset.role='login';root.innerHTML=`<main class="login"><div class="login-brand"><span class="brand-mark">剧</span>剧场账本</div><div class="login-head"><h1>把故事留给玩家，<br>把运营交给账本。</h1><p>剧本杀门店管理 · 概念验证版${cloud?'':' · DEMO ONLY'}</p></div>${cloud?`<section class="panel"><h2>${config.API_URL?'登录门店账号':'登录数据库账号'}</h2><p>使用门店分配的账号登录。多门店账号登录后可切换身份。</p><form id="cloud-login">${field('邮箱','email','email','','required autocomplete="username"')}${field('密码','password','password','','required autocomplete="current-password"')}<div class="error" role="alert" tabindex="-1"></div><button class="primary" type="submit">登录</button></form></section>`:`<div class="login-grid">${Object.entries(roles).map(([role,r])=>`<button class="login-card" data-action="login" data-id="${role}"><strong>${r.name}</strong><p>${{player:'探索门店、报名拼场，查看会员与余额',dm:'查看自己的场次和提成，录入待开场次',admin:'管理玩家、结算场次，追踪门店收款',platform:'查看商家订阅，处理社区举报'}[role]}</p><small>${r.nickname}</small><span>以${r.name}身份进入</span></button>`).join('')}</div>`}<p class="mode-note">${cloud?'共享数据库模式 · 连接同一数据库并登录获授权账号后，手机与电脑可共享对应门店数据。':'DEMO ONLY · 演示身份无密码验证 · 数据仅存于本设备浏览器，手机与电脑不会自动同步。'}</p></main>`;
  if(cloud)document.querySelector('#cloud-login').onsubmit=async e=>{e.preventDefault();if(busy)return;const f=e.currentTarget,data=new FormData(f),button=f.querySelector('[type=submit]');let loggedIn=false;try{setBusy(true);button.textContent='正在登录…';await api.login(data.get('email'),data.get('password'));loggedIn=true;c={role:'player',store_id:null};db=await api.load(c);c.user_id=db.current_user_id;await switchDialog();}catch{f.querySelector('.error').textContent=loggedIn?'登录成功，但资料未读取，请稍后重试或联系管理员。':'登录失败，请检查账号、密码与网络后重试。';f.querySelector('.error').focus();}finally{setBusy(false);if(button.isConnected)button.textContent='登录';}};
}
async function enter(role,store_id=null){c=cloud?{...c,role,store_id}:demoIdentity(role);c.city=c.city||'青岛市';page=role==='player'?'home':'dashboard';filters={};await refresh();}
async function refresh(){if(!c)return login();db=await api.load(c);if(cloud)c.user_id=db.current_user_id;render();}
function render(){setDrawer(false,false);document.body.dataset.role=c.role;const nav=c.role==='player'?playerNav:c.role==='dm'?dmNav:c.role==='platform'?platformNav:adminNav;const links=nav.map(([id,title])=>btn(title,'nav',id,page===id?'active':'')).join('');const mode=`<span class="mode">${cloud?'共享数据库':'本设备数据'}</span>`,storageNote=`<small class="storage-note">${cloud?'需登录获授权账号，共享对应门店数据':'DEMO ONLY · 仅此设备浏览器'}</small>`;
  remember();
  const body=renderPage(db,c,page,filters,cloud);
  if(c.role==='player')root.innerHTML=`<div class="player-shell"><header class="player-top"><div class="brand"><span class="brand-mark">剧</span>剧场账本</div><div class="inline">${select('当前城市','current_city',cities.map(city=>[city,city]),c.city||'青岛市')}${mode}${btn('切换身份','switch')}</div>${storageNote}</header><main class="player-content">${page==='home'||page==='profile'?'':`<div class="page-title"><h1>${nav.find(n=>n[0]===page)?.[1]||(page==='community'?'社区回复':'')}</h1></div>`}${body}</main><nav class="bottom-nav" aria-label="玩家导航">${links}</nav></div>`;
  else root.innerHTML=`<div class="shell"><aside id="app-sidebar" class="sidebar" aria-label="工作台导航菜单"><div class="brand"><span class="brand-mark">剧</span>剧场账本</div><div class="sidebar-caption">${esc(roles[c.role].name)}</div><nav aria-label="工作台导航">${links}</nav><div class="sidebar-bottom">故事有温度，账目有依据。<br>概念验证版 v1.0${btn('关闭菜单','close_menu')}</div></aside><div class="workspace"><header class="topbar"><div class="topbar-left">${btn('☰','menu','','mobile-menu','aria-label="菜单" aria-controls="app-sidebar" aria-expanded="false"')}<strong>${c.role==='platform'?'平台管理':esc(find(db,'stores',storeId())?.name)}</strong></div><div class="topbar-right">${mode}<div class="avatar">${esc(uname(db,c.user_id).slice(0,1))}</div><span class="account">${esc(uname(db,c.user_id))}</span>${btn('切换身份','switch')}</div>${storageNote}</header><main class="content">${page==='dashboard'?'':`<div class="page-title"><h1>${nav.find(n=>n[0]===page)?.[1]||(page==='community'?'社区回复':'')}</h1><p>${c.role==='dm'?'仅展示本人数据':c.role==='platform'?'平台范围资料与举报处理':'管理与查看门店业务记录'}</p></div>`}${body}</main></div></div>`;
  setDrawer(false,false);
}
async function switchDialog(){
  const contexts=cloud?db.available_contexts||[]:Object.keys(roles).map(role=>({role,store_id:'s1'}));
  dialog(cloud?'切换身份':'切换演示身份 · DEMO ONLY',`<p>${cloud?'选择当前账号获授的身份与门店。':'仅用于演示体验，分别使用张三、小王、李店长和平台管理员账号。'}</p><div class="quick-links">${contexts.map(r=>btn(roles[r.role]?.name+(cloud&&r.store_id?' · '+(find(db,'stores',r.store_id)?.name||r.store_id):''),'switch_to',r.role+'|'+(r.store_id||''))).join('')||empty('当前账号没有可用身份，请检查账号绑定。')}</div>${btn(cloud?'退出登录':'返回入口','logout')}`);
}
function memberForm(id){const r=db.store_customers.find(r=>r.user_id===id&&r.store_id===storeId());form('修改会员 · '+uname(db,id),select('会员状态','is_member',[['false','普通玩家'],['true','会员']],String(r?.is_member||false))+field('会员到期日期','expires_on','date',r?.expires_on||''));form.save=d=>command('customer',{store_id:storeId(),user_id:id,is_member:d.get('is_member')==='true',expires_on:d.get('expires_on')});}
function balanceForm(id){const r=db.store_customers.find(r=>r.user_id===id&&r.store_id===storeId());form('余额操作 · '+uname(db,id),`<div class="wide settlement-total">当前余额 ${money(r?.balance||0)}。确认后生成流水，不直接改写余额。</div>`+select('操作类型','type',['recharge','consume','gift','refund','correction'].map(x=>[x,label[x]]))+field('金额（元）','amount','number','','required min="0.01" step="0.01"')+select('支付方式','payment_method',methods.map(x=>[x,label[x]]),'cash')+select('修正方向（仅后台修正使用）','direction',[['plus','增加'],['minus','减少']])+area('备注 / 原因','note','','required'),'确认余额操作','danger');form.save=d=>command('balance',{store_id:storeId(),user_id:id,type:d.get('type'),amount:cents(d.get('amount')),payment_method:d.get('payment_method'),direction:d.get('direction'),note:d.get('note')});}
function sessionForm(recruitment=false,id=null){
  const current=id?find(db,'sessions',id):null;
  const scripts=db.store_scripts.filter(r=>r.store_id===storeId()&&(c.role!=='dm'||r.dm_ids.includes(c.user_id)));
  if(!scripts.length)throw new Error('请先将剧本添加到本店并设置可开DM。');
  const value=current||{script_id:scripts[0].script_id,dm_id:staff()[0]?.user_id,date:today(),time:'17:00',expected:6,price:scripts[0].price,type:recruitment?'recruitment':'normal',note:''};
  form(current?'编辑场次':recruitment?'创建拼场':'创建场次',
    select('剧本','script_id',scripts.map(r=>[r.script_id,bname(db,r.script_id)]),value.script_id)+
    field('日期','date','date',value.date,'required')+field('时间','time','time',value.time,'required')+
    (c.role==='dm'?`<p>DM：${esc(uname(db,c.user_id))}</p>`:select('DM','dm_id',staff().map(m=>[m.user_id,uname(db,m.user_id)]),value.dm_id))+
    field('预计人数','expected','number',value.expected,'required min="1" max="30"')+
    field('参考价格（元）','price','number',value.price/100,'required min="0" step="0.01"')+
    select('场次类型','type',[['normal','普通场次'],['recruitment','拼场']],value.type)+
    (current?'':select('初始状态','status',[['active','发布'],['draft','草稿']]))+
    area('备注','note',value.note)+'<p class="wide">同一DM的待开场次不能使用相同日期与开始时间。已完成场次保留原记录。</p>');
  form.save=d=>command(current?'session_update':'session',{session_id:id,store_id:storeId(),script_id:d.get('script_id'),dm_id:c.role==='dm'?c.user_id:d.get('dm_id'),date:d.get('date'),time:d.get('time'),expected:Number(d.get('expected')),price:cents(d.get('price')),type:d.get('type'),...(!current?{status:d.get('status')}:{}),note:d.get('note')});
}
function playerForm(id=null){
  const u=id?find(db,'users',id):{nickname:'',phone:'',wechat:''};
  form(id?'编辑玩家资料':'新增玩家',field('昵称','nickname','text',u.nickname,'required maxlength="40"')+field('手机号（可选）','phone','tel',u.phone)+field('微信（可选）','wechat','text',u.wechat));
  form.save=d=>command(id?'player_update':'player',{store_id:storeId(),user_id:id,...Object.fromEntries(d)});
}
function participantForm(id){const s=find(db,'sessions',id),players=db.users.filter(u=>!db.session_participants.some(p=>p.session_id===id&&p.user_id===u.id)&&(db.store_customers.some(r=>r.user_id===u.id&&r.store_id===s.store_id)||c.role==='dm'));if(!players.length)throw new Error('没有可添加的玩家，请先新增玩家。');form('添加玩家',select('玩家','user_id',options(players,'nickname'))+field('应收（元）','due','number',s.price/100,'required min="0" step="0.01"')+area('备注','note'));form.save=d=>command('participant',{session_id:id,user_id:d.get('user_id'),due:cents(d.get('due')),note:d.get('note')});}
function sessionDetail(id){const s=find(db,'sessions',id);if(!s)throw new Error('场次不可见');const p=db.session_participants.filter(r=>r.session_id===id),privateRows=c.role==='platform'||s.store_id===storeId()&&(c.role==='admin'||c.role==='dm'&&s.dm_id===c.user_id);let actions='';if(c.role==='admin'&&s.store_id===storeId()||c.role==='dm'&&s.dm_id===c.user_id&&s.store_id===storeId()){
    if(['draft','confirmed','recruiting'].includes(s.status))actions+=btn('编辑场次','edit_session',id)+btn('添加玩家','participant',id)+btn('取消场次','cancel_session',id,'danger-outline');
    if(s.status==='draft')actions+=btn('发布场次','publish_session',id,'primary')+btn('删除草稿','delete_session',id,'danger');
    if(c.role==='admin'&&['confirmed','recruiting'].includes(s.status))actions+=btn('场次结算','settle',id,'primary');
    if(c.role==='admin'&&s.status==='completed')actions+=btn('作废场次','void',id,'danger');
  }else if(c.role==='player'&&s.status==='recruiting'){const a=db.recruitment_applications.find(a=>a.session_id===id&&a.user_id===c.user_id);actions+=a&&a.status!=='rejected'?badge(a.status):p.some(r=>r.user_id===c.user_id)?badge('confirmed'):btn('我要上车','apply',id,'primary');}
  dialog('《'+bname(db,s.script_id)+'》',`<dl class="detail-list"><dt>门店</dt><dd>${esc(find(db,'stores',s.store_id)?.name)}</dd><dt>日期时间</dt><dd>${esc(s.date)} ${esc(s.time)}</dd><dt>DM</dt><dd>${esc(uname(db,s.dm_id))}</dd><dt>人数 / 价格</dt><dd>${db.participant_counts?.[id]??p.length} / ${s.expected}人 · ${money(s.price)}/人</dd><dt>状态</dt><dd>${badge(s.status)}${s.record_only?' <span class="badge">历史记录</span>':''}</dd><dt>备注</dt><dd>${esc(s.note)}</dd>${s.void_reason?`<dt>作废原因</dt><dd>${esc(s.void_reason)}</dd>`:''}</dl>`+(privateRows?table(['玩家','应收','消费','优惠'],p.map(r=>[esc(uname(db,r.user_id)),money(r.due),money(r.actual),money(r.discount)])):'')+`<div class="actions">${actions}</div>`+(s.status==='completed'&&!s.record_only&&c.role!=='player'?panel('提成快照',db.commission_records.filter(r=>r.session_id===id).map(r=>`<p>${money(r.amount)} · ${esc(label[r.snapshot.kind])}</p>`).join('')):''));}
function settleForm(id){const s=find(db,'sessions',id),participants=db.session_participants.filter(r=>r.session_id===id);form('场次结算 · '+bname(db,s.script_id),`<div class="wide settlement-total" id="settlement-summary">请逐个核对玩家付款；金额以元输入。</div>`+participants.map((r,i)=>`<section class="settlement-player" data-participant="${esc(r.id)}"><h3>${esc(uname(db,r.user_id))} · 应收 ${money(r.due)}</h3><p>本店可用余额：${money(db.store_customers.find(a=>a.store_id===s.store_id&&a.user_id===r.user_id)?.balance||0)}</p><div class="settlement-fields">${field('实际消费','actual'+i,'number',r.due/100,'required min="0" step="0.01"')}${field('优惠','discount'+i,'number','0','required min="0" step="0.01"')}${field('优惠原因 / 备注','note'+i)}</div><div class="settlement-payments">${methods.map((m,j)=>field(label[m]+'（元）',m+i,'number',j===0?r.due/100:'0','required min="0" step="0.01"')).join('')}</div></section>`).join(''),'确认结算');
  const summary=()=>{try{const d=new FormData(document.querySelector('#edit-form')),amount=participants.reduce((n,r,i)=>n+cents(d.get('actual'+i)),0),discount=participants.reduce((n,r,i)=>n+cents(d.get('discount'+i)),0),paid=participants.reduce((n,r,i)=>n+methods.reduce((t,m)=>t+cents(d.get(m+i)),0),0);document.querySelector('#settlement-summary').textContent=`应收 ${money(sum(participants,'due'))} · 消费 ${money(amount)} · 优惠 ${money(discount)} · 支付合计 ${money(paid)}。${methods.map(m=>label[m]+' '+money(participants.reduce((n,r,i)=>n+cents(d.get(m+i)),0))).join(' / ')}`;}catch{document.querySelector('#settlement-summary').textContent='请填写有效金额';}};document.querySelector('#edit-form').addEventListener('input',summary);summary();
  form.save=d=>command('settle',{session_id:id,rows:participants.map((r,i)=>({id:r.id,actual:cents(d.get('actual'+i)),discount:cents(d.get('discount'+i)),note:d.get('note'+i),payments:methods.map(method=>({method,amount:cents(d.get(method+i))}))}))});}
function playerDetail(id){const r=db.store_customers.find(r=>r.user_id===id&&r.store_id===storeId()),ids=db.session_participants.filter(p=>p.user_id===id).map(p=>p.session_id);dialog('玩家档案 · '+uname(db,id),`<p>${r?.is_member?'会员':'普通玩家'} · 到期 ${esc(r?.expires_on||'—')} · 当前余额 <strong>${money(r?.balance||0)}</strong></p><p>联系电话：${esc(find(db,'users',id)?.phone||'未填写')} · 微信：${esc(find(db,'users',id)?.wechat||'未填写')}</p><div class="actions">${btn('编辑资料','edit_player',id)}${btn('修改会员','member',id)}${btn('余额操作','balance',id,'danger-outline')}</div>`+panel('历史场次',sessionTable(db,db.sessions.filter(s=>ids.includes(s.id)&&s.store_id===storeId())))+panel('历史消费',table(['场次','消费','优惠'],db.session_participants.filter(p=>p.user_id===id&&db.sessions.some(s=>s.id===p.session_id&&s.store_id===storeId()&&s.status==='completed')).map(p=>[esc(bname(db,find(db,'sessions',p.session_id)?.script_id)),money(p.actual),money(p.discount)])))+panel('余额流水',ledgerTable(db,db.balance_transactions.filter(t=>t.user_id===id&&t.store_id===storeId()))));}
function scriptDetail(id){const b=find(db,'scripts',id);dialog('剧本详情',cover(b)+`<dl class="detail-list"><dt>人数 / 配置</dt><dd>${b.players}人 / ${esc(b.gender)}</dd><dt>时长 / 难度</dt><dd>${b.duration}小时 / ${esc(b.difficulty)}</dd><dt>发行方</dt><dd>${esc(b.publisher)}</dd></dl><p>${esc(b.intro)}</p>`+btn(db.favorites.some(r=>r.user_id===c.user_id&&r.target_id===id&&r.target_type==='script')?'已收藏':'收藏剧本','favorite_script',id)+panel('青岛哪些店有这个本',table(['门店','价格','详情'],db.store_scripts.filter(r=>r.script_id===id&&r.visible).map(r=>[esc(find(db,'stores',r.store_id)?.name),money(r.price)+'/人',btn('查看门店','store_detail',r.store_id)]))));}
function storeDetail(id){const s=find(db,'stores',id);dialog(s.name,`<div class="store-image">门店环境占位</div><p>${esc(s.intro)}</p><dl class="detail-list"><dt>地址</dt><dd>${esc(s.address)}</dd><dt>营业时间</dt><dd>${esc(s.hours)}</dd><dt>联系电话</dt><dd>${esc(s.phone)}</dd><dt>环境介绍</dt><dd>${esc(s.environment)}</dd><dt>房间介绍</dt><dd>${esc(s.rooms)}</dd></dl>`+panel('当前拼场',db.sessions.filter(r=>r.store_id===id&&r.status==='recruiting').map(r=>recruitmentCard(db,r)).join('')||empty('暂无拼场'))+panel('店内DM',`<div class="actions">${db.store_members.filter(r=>r.store_id===id&&r.role==='dm'&&r.active).map(r=>btn(uname(db,r.user_id),'dm_detail',r.user_id)).join('')}</div>`)+panel('本店剧本',table(['剧本','价格','新本','详情'],db.store_scripts.filter(r=>r.store_id===id&&r.visible).map(r=>[esc(bname(db,r.script_id)),money(r.price),r.is_new?'新本':'—',btn('查看','script_detail',r.script_id)])))+panel('新本速递',`<div class="actions">${db.store_scripts.filter(r=>r.store_id===id&&r.visible&&r.is_new).map(r=>btn(bname(db,r.script_id),'script_detail',r.script_id)).join('')||empty('暂无新本')}</div>`)+panel('活动优惠',`<p>${esc(s.activity)}</p>`));}
function dmDetail(id){const u=find(db,'users',id),scripts=db.store_scripts.filter(s=>s.dm_ids.includes(id));dialog('DM · '+u.nickname,`<div class="avatar">${esc(u.nickname.slice(0,1))}</div><p>${esc(u.bio)}</p><p>擅长：${esc(u.specialties)}</p><p>累计主持场次：${db.dm_counts?.[id]??db.sessions.filter(s=>s.dm_id===id&&s.status==='completed').length}</p>`+panel('可开剧本',`<div class="actions">${scripts.map(s=>btn(bname(db,s.script_id),'script_detail',s.script_id)).join('')}</div>`));}
function ruleForm(id){const r=db.commission_rules.find(r=>r.dm_id===id&&r.store_id===storeId())||{kind:'fixed',amount:10000,rate:1000,threshold:6,extra:2000};form('DM提成规则 · '+uname(db,id),select('模板','kind',['fixed','per_player','percent','bonus'].map(x=>[x,label[x]]),r.kind)+field('固定 / 每人 / 基础金额（元）','amount','number',r.amount/100,'required min="0" step="0.01"')+field('比例（%）','rate','number',r.rate/100,'required min="0" max="100" step="0.01"')+field('超员起点（人数）','threshold','number',r.threshold,'required min="0"')+field('每多1人奖励（元）','extra','number',r.extra/100,'required min="0" step="0.01"')+'<p class="wide">仅所选模板对应参数参与计算，历史提成不变。</p>');form.save=d=>command('rule',{store_id:storeId(),dm_id:id,kind:d.get('kind'),amount:cents(d.get('amount')),rate:cents(d.get('rate')),threshold:Number(d.get('threshold')),extra:cents(d.get('extra'))});}
function storeScriptForm(id){const r=db.store_scripts.find(r=>r.script_id===id&&r.store_id===storeId())||{price:12800,dm_ids:[],visible:true,is_new:false};form('本店剧本 · '+bname(db,id),field('门店价格（元）','price','number',r.price/100,'required min="0" step="0.01"')+select('是否展示','visible',[['true','展示'],['false','隐藏']],String(r.visible))+select('是否新本','is_new',[['false','否'],['true','是']],String(r.is_new))+`<div class="wide"><p>可开DM</p>${staff().map(m=>`<label class="check-row"><input type="checkbox" name="dm_ids" value="${esc(m.user_id)}" ${r.dm_ids.includes(m.user_id)?'checked':''}>${esc(uname(db,m.user_id))}</label>`).join('')}</div>`);form.save=d=>command('store_script',{store_id:storeId(),script_id:id,price:cents(d.get('price')),visible:d.get('visible')==='true',is_new:d.get('is_new')==='true',dm_ids:d.getAll('dm_ids')});}
function postDetail(id){const p=find(db,'posts',id);if(!p||p.hidden)throw new Error('帖子已下架或不可见');dialog(p.title,postCard(db,c,p)+panel('评论',db.comments.filter(r=>r.post_id===id).map(r=>`<p><strong>${esc(uname(db,r.user_id))}${r.official?' · 门店官方回复':''}</strong><br>${esc(r.body)}</p>`).join('')||empty('还没有评论'))+btn('写评论','comment',id)+(c.role==='admin'&&p.store_id===storeId()?btn('官方回复','official_comment',id):''));}
const importStyles=`<style>
.import-guide{margin:0 0 16px;padding-left:20px;color:#405967;font-size:14px;line-height:1.7}
.import-drop{display:flex;gap:12px;align-items:center;flex-wrap:wrap;padding:16px;border:1px dashed #bdcdd7;border-radius:8px;background:#f7f9fb;margin:14px 0}
.import-file{display:inline-flex;flex-direction:row;align-items:center;gap:8px;font-size:14px;color:#405967;background:white;border:1px solid #bdcdd7;border-radius:7px;padding:6px 12px;min-height:44px;max-width:100%}
.import-file input{width:auto;max-width:230px;min-height:auto;padding:0;border:0;background:transparent}
.import-file-name{font-size:13px;color:#596c78;margin:8px 0}
.import-summary{display:flex;gap:8px;flex-wrap:wrap;margin:14px 0}
.import-summary span{background:#eef2f5;border-radius:5px;padding:5px 10px;font-size:13px}
.import-summary .ok{background:#e0f3ec;color:#17674d}
.import-summary .bad{background:#f8e7ea;color:#9a3043}
.import-row-error{color:#b52f40}
.import-row-warn{color:#815706}
.import-note{font-size:13px;color:#596c78;margin:10px 0}
</style>`;
function downloadBlob(name,blob){const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=name;a.rel='noopener';document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1200);}
function csvField(value){const text=String(value??'');return /[",\r\n]/.test(text)?`"${text.replace(/"/g,'""')}"`:text;}
function csvTemplate(kind){
  const rows=kind==='scripts'
    ?[['剧本名称','人数','时长（小时）','类型','难度','性别配置','发行方','简介','门店价格（元）','是否展示','是否新本','可开DM']]
    :[['日期','时间','剧本','DM','预计人数','价格（元）','类型','状态','备注']];
  return rows.map(row=>row.map(csvField).join(',')).join('\r\n');
}
function templateName(kind,suffix='xlsx'){return `${kind==='scripts'?'本店剧本':'开本记录'}导入模板.${suffix}`;}
async function downloadImportTemplate(kind){
  if(!config.API_URL){
    downloadBlob(templateName(kind,'csv'),new Blob(['\uFEFF'+csvTemplate(kind)],{type:'text/csv;charset=utf-8'}));
    return;
  }
  try{
    const blob=await api.importTemplate(kind);
    downloadBlob(templateName(kind),blob);
  }catch(error){
    if(/登录/.test(error.message||''))throw error;
    downloadBlob(templateName(kind,'csv'),new Blob(['\uFEFF'+csvTemplate(kind)],{type:'text/csv;charset=utf-8'}));
    toast('Excel 模板下载失败，已改为 CSV 模板：'+error.message);
  }
}
function importDialog(kind,mode){
  const isScripts=kind==='scripts',isHistory=kind==='sessions'&&mode==='history';
  const title=isScripts?'批量导入本店剧本':isHistory?'导入历史开本记录':'导入本月开本记录';
  if(!config.API_URL){
    dialog(title,`<p>批量导入需要连接正式服务端后才能使用。当前是本地演示 / 数据库直连模式，上传的表格不会写入门店正式库。</p><p>可以先下载 CSV 模板查看格式；部署服务器并配置 API 地址后，在「剧本管理」或「场次管理」里上传并预览。</p><div class="form-actions">${btn('下载 CSV 模板','download_template_csv',kind)}${btn('关闭','close')}</div>`);
    return;
  }
  const guide=isScripts
    ?['模板数据表只保留表头，示例在「填写说明」里；从第二行开始填。','同名剧本会更新本店价格和设置；若其他门店也在使用，公共简介等资料不能改动。','已存在的剧本可以只填名称和价格，人数、时长、类型留空表示保留原值。','「可开DM」填写本店 DM 昵称，多个用顿号分隔；留空则保留原设置，新剧本需导入后再指定。','先预览，确认后整批写入；任何一行有错都不会落库。']
    :isHistory
    ?['只补录历史场次和玩家名单：不生成收款记录、不扣玩家余额、不算 DM 提成。','日期必须早于或等于今天；本月正在或即将发生的场次请用「导入本月记录」，避免重复入账。','状态列可以留空或填「已完成」，都会按已完成存档；填「待开场」会被忽略并提示。','「玩家明细」可以整张留空；只填昵称也可以，应收按场次价格、实收按应收补齐，仅作存档参考。','历史记录不要求 DM 当前仍有开本权限或提成规则；离职 DM 只要还在门店成员列表里就能补录。','先预览，确认后整批写入；任何一行有错都不会落库。']
    :['只接受本月日期；以前月份的旧账请用「导入历史记录」，以后月份请到对应月份录入。','待开场场次：状态填「待开场」或「草稿」，「玩家明细」工作表可以留空。','已完成场次：状态填「已完成」，并在「玩家明细」里逐人填写应收、实收和支付方式。','已完成记录按正常结算生成支付、余额流水和 DM 提成；DM 需先有提成规则，没有提成可设为 0。','同一 DM 同一时间已有场次会提示；有财务记录的历史场次不会被覆盖。','先预览，确认后整批写入；任何一行有错都不会落库。'];
  const note=isScripts
    ?'支持 .xlsx / .csv，单次最多 2000 行、8 MB。第一张工作表放剧本清单。'
    :isHistory
    ?'支持 .xlsx / .csv，单次最多 2000 行、8 MB。只需「开本记录」工作表，「玩家明细」可留空。'
    :'支持 .xlsx / .csv，单次最多 2000 行、8 MB。模板含「开本记录」「玩家明细」两张数据表和填写说明。';
  dialog(title,`${importStyles}<p class="import-note">${note}</p><ol class="import-guide">${guide.map(item=>`<li>${esc(item)}</li>`).join('')}</ol><div class="import-drop"><button type="button" class="primary" id="import-template">下载 Excel 模板</button><label class="import-file">选择表格<input id="import-file" type="file" accept=".xlsx,.csv"></label></div><div class="import-file-name" id="import-file-name">尚未选择文件</div><p class="import-note">手机上如果选不到文件，先在微信里把表格保存到「文件」，再回到这里选择。</p><div class="error" id="import-error" role="alert" tabindex="-1"></div><div id="import-result"></div><div class="form-actions">${btn('关闭','close')}<button type="button" class="primary" id="import-submit" disabled>解析并预览</button></div>`);
  let file=null,preview=null,phase='choose';
  const error=modal.querySelector('#import-error'),result=modal.querySelector('#import-result'),name=modal.querySelector('#import-file-name'),submit=modal.querySelector('#import-submit'),picker=modal.querySelector('#import-file');
  const fail=message=>{error.textContent=message;error.focus?.();};
  const reset=()=>{phase='choose';preview=null;result.innerHTML='';error.textContent='';submit.disabled=!file;submit.textContent='解析并预览';};
  picker.onchange=()=>{file=picker.files?.[0]||null;name.textContent=file?`${file.name} · ${Math.max(1,Math.round(file.size/1024))} KB`:'尚未选择文件';reset();};
  modal.querySelector('#import-template').onclick=async()=>{try{await downloadImportTemplate(kind);}catch(e){fail(e.message);}};
  const renderPreview=data=>{
    const s=data.summary||{},manual=[['读取行数',s.total],['新增',s.create],['更新',s.update],...(kind==='sessions'?(isHistory?[['历史场次',s.record]]:[['已完成',s.complete]]):[]),['错误',s.errors],['提醒',s.warnings],...(s.ignored?[['忽略行',s.ignored]]:[])];
    result.innerHTML=`<div class="import-summary">${manual.map(([label,value])=>`<span class="${label==='错误'&&value?'bad':label==='新增'&&value?'ok':''}">${esc(label)} ${esc(value??0)}</span>`).join('')}</div><p class="import-note">读取工作表：${esc(data.sheet_name||'—')}${data.file_name?` · ${esc(data.file_name)}`:''}</p>`+table(['行','内容','结果','说明'],(data.rows||[]).map(row=>[String(row.row),`<strong>${esc(row.title)}</strong>${row.detail?`<small>${esc(row.detail)}</small>`:''}`,row.errors.length?'<span class="badge voided">错误</span>':row.action==='record'?'<span class="badge completed">历史记录</span>':row.action==='complete'?'<span class="badge completed">导入并完成</span>':row.action==='update'?'<span class="badge confirmed">更新</span>':'<span class="badge">新增</span>',[...row.errors.map(item=>`<div class="import-row-error">${esc(item)}</div>`),...row.warnings.map(item=>`<div class="import-row-warn">${esc(item)}</div>`)].join('')||'—']))+(data.truncated?'<p class="import-note">仅显示前 400 行，实际导入以汇总数字为准。</p>':'')+`<p class="import-note">${data.can_commit?`以上只是预览，点击「确认导入」后才会写入数据库${isHistory?'（历史补录不生成财务记录）':''}。`:'存在错误，整批不会写入。请按提示修改表格后重新选择文件。'}</p>`;
  };
  submit.onclick=async()=>{
    if(!file)return;
    if(!file.size){fail('文件是空的，请重新选择');return;}
    if(file.size>8*1024*1024){fail('文件超过 8 MB，请拆分后导入');return;}
    if(phase==='choose'){
      setBusy(true);error.textContent='';
      try{
        const data=await api.importFile(storeId(),kind,file,true,mode);preview=data;renderPreview(data);
        if(data.can_commit){phase='ready';submit.disabled=false;submit.textContent=`确认导入 ${data.summary.total} 行`;}
        else{phase='blocked';submit.disabled=true;submit.textContent='请先修正表格';}
      }catch(e){reset();fail(e.message);}
      finally{setBusy(false);if(phase==='blocked')submit.disabled=true;else if(phase==='ready')submit.disabled=false;}
      return;
    }
    if(phase!=='ready'||!preview?.can_commit)return;
    setBusy(true);error.textContent='';
    try{
      const data=await api.importFile(storeId(),kind,file,false,mode);
      modal.close();await refresh();
      const applied=data.applied||{};
      const message=kind==='sessions'
        ?(isHistory
          ?`历史补录完成：新增 ${applied.recorded??applied.created??0} 场、玩家 ${applied.participants??0} 人；未生成收款、余额或提成记录，财务与提成统计不计入。`
          :`导入完成：新增 ${applied.created??0} 场，更新 ${applied.updated??0} 场${applied.completed?`，其中完成结算 ${applied.completed} 场`:''}${applied.players_created?`，新建玩家 ${applied.players_created} 人`:''}`)
        :`导入完成：新增 ${applied.created??0} 部，更新 ${applied.updated??0} 部`;
      toast(message);
    }catch(e){fail(e.message);}
    finally{setBusy(false);}
  };
}
async function handle(action,id){
  switch(action){
    case 'login':await enter(id);break;
    case 'nav':{clearTimeout(render.timer);setDrawer(false,false);page=id;filters=id==='finance'?{from:month()+'-01',to:monthEnd()}:{};modal.close();render();window.scrollTo(0,0);const main=root.querySelector('main');if(main){main.tabIndex=-1;main.focus({preventScroll:true});}break;}
    case 'switch':await switchDialog();break;
    case 'switch_to':{const [role,store_id]=id.split('|');modal.close();await enter(role,store_id||null);break;}
    case 'workspace':{const [role,store_id]=id.split('|');c={...c,role,store_id};page='dashboard';filters={};modal.close();await refresh();break;}
    case 'logout':clearTimeout(render.timer);modal.close();if(cloud)await api.logout();try{sessionStorage.removeItem(identityKey);}catch{}login();break;
    case 'close':modal.close();break;
    case 'menu':setDrawer(!document.body.classList.contains('drawer-open'));break;case 'close_menu':setDrawer(false);break;
    case 'new_session':sessionForm();break;case 'new_recruitment':sessionForm(true);break;case 'edit_session':sessionForm(false,id);break;case 'edit_player':playerForm(id);break;
    case 'member':memberForm(id);break;case 'balance':balanceForm(id);break;case 'player_detail':playerDetail(id);break;
    case 'session_detail':sessionDetail(id);break;case 'participant':participantForm(id);break;case 'settle':settleForm(id);break;
    case 'void':form('作废场次',`<p class="wide">此操作将冲销营业额与DM提成，退回原余额支付，保留历史记录。微信、支付宝及现金需要线下处理退款。</p>`+area('作废原因','reason','','required'),'确认作废','danger');form.save=d=>command('void',{session_id:id,reason:d.get('reason')});break;
    case 'cancel_session':case 'delete_session':case 'publish_session':{const s=find(db,'sessions',id),status=action==='delete_session'?'delete':action==='cancel_session'?'cancelled':s.type==='recruitment'?'recruiting':'confirmed';dialog('确认操作',`<p>${action==='delete_session'?'永久删除草稿及其玩家记录？':action==='cancel_session'?'确认取消此场次？':'确认发布此场次？'}</p>${btn('确认','status_confirm',id+'|'+status,'danger-outline')}`);break;}
    case 'status_confirm':{const [session_id,status]=id.split('|');await command('session_status',{session_id,status});modal.close();await refresh();toast('场次状态已更新');break;}
    case 'apply':form('我要上车',field('昵称','nickname','text',uname(db,c.user_id),'required')+field('联系电话','phone','tel')+field('微信号','wechat')+area('备注','note')+'<p class="wide">联系电话和微信号至少填写一个，信息仅供门店处理报名。</p>','提交报名');form.save=d=>command('apply',{session_id:id,...Object.fromEntries(d)});break;
    case 'confirm_application':case 'reject_application':{const a=find(db,'recruitment_applications',id);dialog('处理报名',`<p>${esc(a.nickname)} · 联系方式：${esc(a.phone||a.wechat)}</p><p>${esc(a.note)}</p>${btn(action==='confirm_application'?'确认上车':'确认拒绝',action==='confirm_application'?'application_yes':'application_no',id,'primary')}`);break;}
    case 'application_yes':case 'application_no':await command('confirm_application',{id,reject:action==='application_no'});modal.close();await refresh();toast('报名已处理');break;
    case 'new_player':playerForm();break;
    case 'import_scripts':importDialog('scripts');break;
    case 'import_sessions':case 'import_sessions_history':importDialog('sessions','history');break;
    case 'import_sessions_settle':importDialog('sessions','settle');break;
    case 'download_template_csv':downloadBlob(templateName(id,'csv'),new Blob(['\uFEFF'+csvTemplate(id)],{type:'text/csv;charset=utf-8'}));break;
    case 'script_detail':scriptDetail(id);break;case 'store_detail':storeDetail(id);break;case 'dm_detail':dmDetail(id);break;case 'rule':ruleForm(id);break;case 'store_script':storeScriptForm(id);break;
    case 'dm_permission':{const m=find(db,'store_members',id);dialog('修改DM权限',`<p>确认${m.active?'停用':'启用'} ${esc(uname(db,m.user_id))} 的本店开本权限？</p>${btn('确认修改','dm_permission_yes',id,'danger-outline')}`);break;}
    case 'dm_permission_yes':{const m=find(db,'store_members',id);await command('dm_permission',{store_id:storeId(),id,active:!m.active});modal.close();await refresh();toast('权限已更新');break;}
    case 'wage':form('新增补贴 / 扣款',field('月份','month','month',filters.month||month(),'required')+select('类型','type',[['subsidy','补贴'],['deduction','扣款']])+field('金额（元）','amount','number','','required min="0.01" step="0.01"')+area('原因','note','','required'));form.save=d=>command('wage',{store_id:storeId(),dm_id:id,month:d.get('month'),type:d.get('type'),amount:cents(d.get('amount')),note:d.get('note')});break;
    case 'wage_detail':{const w=wages(db,storeId(),filters.month||month(),id);dialog('提成明细 · '+uname(db,id),table(['日期','剧本','规则快照','提成'],w.records.map(r=>{const s=find(db,'sessions',r.session_id);return [esc(s?.date),esc(bname(db,s?.script_id)),esc(label[r.snapshot.kind]),money(r.amount)];}))+panel('补贴与扣款',table(['类型','金额','备注'],w.adjustments.map(r=>[r.type==='subsidy'?'补贴':'扣款',money(r.amount),esc(r.note)]))));break;}
    case 'edit_store':{const s=find(db,'stores',storeId());form('编辑门店',['name','address','hours','phone'].map((k,i)=>field(['门店名称','地址','营业时间','联系电话'][i],k,'text',s[k],'required')).join('')+['intro','environment','rooms','activity'].map((k,i)=>area(['简介','环境介绍','房间介绍','活动优惠'][i],k,s[k])).join(''));form.save=d=>command('store',{id:storeId(),...Object.fromEntries(d)});break;}
    case 'audits':dialog('审计日志',table(['时间','操作人','操作','目标'],db.audit_logs.slice().reverse().map(r=>[esc(formatTime(r.created_at)),esc(uname(db,r.operator_id)),esc(r.action),esc(r.target_type+' / '+r.target_id)])));break;
    case 'new_post':form('发布帖子',select('类型','type',['剧本体验','DM推荐','门店推荐','门店体验','门店吐槽','剧本讨论'].map(x=>[x,x]))+field('标题','title','text','','required maxlength="80"')+select('关联门店','store_id',[['','无'],...options(db.stores)])+area('正文','body','','required maxlength="3000"')+'<p class="wide">禁止公开吐槽具体玩家、人肉或发布真实隐私。图片仅做占位。</p>','发布');form.save=d=>command('post',Object.fromEntries(d));break;
    case 'post_detail':postDetail(id);break;
    case 'comment':case 'official_comment':form(action==='comment'?'写评论':'官方回复',area('评论','body','','required maxlength="1000"'));form.save=d=>command('comment',{post_id:id,body:d.get('body'),official:action==='official_comment'});break;
    case 'like':case 'favorite_post':case 'favorite_script':await command(action==='like'?'like':'favorite',{target_type:action==='favorite_script'?'script':'post',target_id:id});await refresh();if(modal.open){if(action==='favorite_script')scriptDetail(id);else postDetail(id);}toast('已更新');break;
    case 'report':form('举报帖子',area('举报原因','reason','','required'),'提交举报');form.save=d=>command('report',{post_id:id,reason:d.get('reason')});break;
    case 'hide_post':case 'dismiss_report':dialog('处理举报',`<p>确认${action==='hide_post'?'下架帖子':'驳回举报'}？</p>${btn('确认','moderate_yes',id+'|'+(action==='hide_post'),'danger-outline')}`);break;
    case 'moderate_yes':{const [rid,hide]=id.split('|');await command('moderate',{id:rid,hide:hide==='true'});modal.close();await refresh();break;}
    case 'merchant':{const m=find(db,'merchants',id);form('商家订阅 · '+m.name,select('服务状态','status',[['正常','正常'],['暂停','暂停']],m.status)+field('到期日期','expires_on','date',m.expires_on,'required'));form.save=d=>command('merchant',{id,...Object.fromEntries(d)});break;}
    case 'my_ledger':dialog('我的余额流水',ledgerTable(db,db.balance_transactions.filter(t=>t.store_id===id&&t.user_id===c.user_id)));break;
    case 'my_members':case 'my_balance':dialog(action==='my_balance'?'我的余额':'我的会员',table(['门店','会员到期','余额'],db.store_customers.filter(r=>r.user_id===c.user_id).map(r=>[esc(find(db,'stores',r.store_id)?.name),esc(r.is_member?r.expires_on:'普通玩家'),money(r.balance)])));break;
    case 'my_recruitment':dialog('我的拼场',applicationTable(db,db.recruitment_applications.filter(r=>r.user_id===c.user_id),true));break;
    case 'my_favorites':dialog('我的收藏',table(['类型','内容','操作'],db.favorites.filter(r=>r.user_id===c.user_id&&(r.target_type==='script'?find(db,'scripts',r.target_id):find(db,'posts',r.target_id)&&!find(db,'posts',r.target_id).hidden)).map(r=>[r.target_type==='script'?'剧本':'帖子',esc(r.target_type==='script'?bname(db,r.target_id):find(db,'posts',r.target_id)?.title),btn('查看',r.target_type==='script'?'script_detail':'post_detail',r.target_id)])));break;
    case 'my_posts':dialog('我的帖子',db.posts.filter(r=>r.user_id===c.user_id&&!r.hidden).map(r=>postCard(db,c,r)).join('')||empty('暂无帖子'));break;
    case 'export':{const blob=new Blob([JSON.stringify(db,null,2)],{type:'application/json'}),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download='可见业务数据-'+today()+'.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);break;}
    case 'reset':if(cloud)throw new Error('数据库模式不提供重置操作');dialog('重置演示数据',`<p>此浏览器所有新增演示数据将被替换，请先导出需要保留的记录。</p>${btn('确认重置','reset_yes','','danger')}`);break;
    case 'reset_yes':if(cloud)throw new Error('数据库模式不提供重置操作');await api.reset();writeCommitted=true;modal.close();await refresh();toast('已恢复初始测试数据');break;
  }
}
document.addEventListener('click',async e=>{const b=e.target.closest('button[data-action]');if(!b)return;e.preventDefault();if(busy)return;const waiting=asyncActions.has(b.dataset.action);writeCommitted=false;try{b.disabled=true;if(waiting)setBusy(true);await handle(b.dataset.action,b.dataset.id);}catch(error){toast(writeCommitted?'操作已保存，但页面更新失败。请刷新核对数据。':unknownRequest(error)?'请求结果未确认，请先刷新核对记录，避免重复操作。':error.message);}finally{if(waiting)setBusy(false);if(b.isConnected)b.disabled=false;}});
modal.addEventListener('cancel',e=>{if(busy)e.preventDefault();});
modal.addEventListener('close',()=>document.body.classList.remove('modal-open'));
document.addEventListener('keydown',e=>{if(!document.body.classList.contains('drawer-open'))return;if(e.key==='Escape'){e.preventDefault();if(!busy)setDrawer(false);return;}if(e.key==='Tab'){const items=[...root.querySelectorAll('.sidebar button:not(:disabled),.sidebar a[href]')];if(!items.length){e.preventDefault();return;}const first=items[0],last=items.at(-1);if(e.shiftKey&&(document.activeElement===first||!root.querySelector('.sidebar').contains(document.activeElement))){e.preventDefault();last.focus();}else if(!e.shiftKey&&(document.activeElement===last||!root.querySelector('.sidebar').contains(document.activeElement))){e.preventDefault();first.focus();}}});
window.matchMedia('(max-width:850px)').addEventListener('change',()=>setDrawer(false,false));
root.addEventListener('change',e=>{if(busy)return;if(e.target.name==='current_city'){c.city=e.target.value;filters={};render();return;}if(e.target.closest('.toolbar')&&e.target.name){filters[e.target.name]=e.target.value;render();}});
root.addEventListener('input',e=>{if(e.target.name==='q'){const value=e.target.value;filters.q=value;clearTimeout(render.timer);render.timer=setTimeout(()=>{if(!c||!['players','members'].includes(page))return;render();const input=root.querySelector('[name=q]');if(input){input.focus();input.setSelectionRange(value.length,value.length);}},250);}});
window.addEventListener('storage',async e=>{if(e.key==='script-store-demo-v1'&&c&&!busy){try{await refresh();toast('数据已从其他窗口更新');}catch(error){toast(error.message);}}});
async function boot(){
  if(cloud&&config.API_URL)try{
    const me=await api.me();const context=me.contexts.find(item=>item.role!=='player')||me.contexts[0];
    c={role:context?.role||'player',store_id:context?.store_id??null,user_id:me.user.id};
    page=c.role==='player'?'home':'dashboard';filters={};
    await refresh();return;
  }catch{/* 未登录或令牌过期时回到登录页 */}
  if(!cloud)try{
    const saved=JSON.parse(sessionStorage.getItem(identityKey));
    if(saved?.c){c=saved.c;page=saved.page;filters=saved.filters||{};await refresh();return;}
  }catch{try{sessionStorage.removeItem(identityKey);}catch{}}
  login();
}
boot();
