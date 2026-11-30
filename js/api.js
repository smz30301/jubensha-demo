import {config,normalizeConfig} from '../config.js';
import {DemoStore} from './store.js';
const moneyActions=new Set(['balance','wage','settle','void']);
function withRequestId(action,payload){
  if(!moneyActions.has(action)||!payload||typeof payload!=='object'||payload.request_id)return payload;
  try{return {...payload,request_id:globalThis.crypto.randomUUID()};}catch{return payload;}
}
export const cloud=Boolean(config.API_URL?.trim()||config.SUPABASE_URL?.trim()||config.SUPABASE_PUBLISHABLE_KEY?.trim()||config.SUPABASE_ANON_KEY?.trim());
export class HttpStore {
  constructor(){
    this.token=sessionStorage.getItem('script-api-token')||'';
    this.user=null;
  }
  configuration(){
    const selected=normalizeConfig(config,{production:import.meta.env?.PROD===true});
    if(!selected.API_URL)throw new Error('服务端地址未配置');
    return selected.API_URL;
  }
  async request(path,body,auth=true,method='POST'){
    if(auth&&!this.token)throw new Error('请先登录门店账号');
    const response=await fetch(this.configuration()+path,{method,headers:{...(body?{'Content-Type':'application/json'}:{}),...(auth?{Authorization:`Bearer ${this.token}`}:{})},body:body?JSON.stringify(body):undefined});
    const raw=await response.text();let data=null;
    if(raw){try{data=JSON.parse(raw);}catch{throw new Error('服务端返回了无效响应，请检查接口地址');}}
    if(!response.ok){
      if(response.status===401)this.logout();
      throw new Error(data?.message||(response.status===401?'登录已过期，请重新登录':'操作失败，请稍后再试'));
    }
    return data;
  }
  async login(email,password){const data=await this.request('/api/auth/password',{email,password},false);this.token=data.token;this.user=data.user;sessionStorage.setItem('script-api-token',data.token);return data.user;}
  async me(){return this.request('/api/auth/me',null,true,'GET');}
  async load(c={role:'player',store_id:null}){return this.request('/api/rpc/demo_read',{p_role:c.role,p_store:c.store_id??null});}
  async command(c,action,payload){return this.request('/api/rpc/demo_command',{p_role:c.role,p_store:c.store_id,p_action:action,p_payload:withRequestId(action,payload)});}
  async importFile(storeId,kind,file,dryRun=true,mode){
    if(!this.token)throw new Error('请先登录门店账号');
    const extra=kind==='sessions'&&mode?`&mode=${encodeURIComponent(mode)}`:'';
    const response=await fetch(`${this.configuration()}/api/stores/${encodeURIComponent(storeId)}/import/${kind}?dry_run=${dryRun?1:0}${extra}`,{
      method:'POST',
      headers:{'Content-Type':'application/octet-stream','X-File-Name':encodeURIComponent(file?.name||'upload.xlsx'),Authorization:`Bearer ${this.token}`},
      body:await file.arrayBuffer(),
    });
    const raw=await response.text();let data=null;
    if(raw){try{data=JSON.parse(raw);}catch{if(response.ok)throw new Error('服务端返回了无效响应，请检查接口地址');}}
    if(!response.ok){
      if(response.status===401)this.logout();
      const fallback=response.status===413?'文件超过服务器大小限制，请拆分后导入':response.status===401?'登录已过期，请重新登录':'导入失败，请稍后再试';
      throw new Error(data?.message||fallback);
    }
    return data;
  }
  async importTemplate(kind){
    if(!this.token)throw new Error('请先登录门店账号');
    const response=await fetch(`${this.configuration()}/api/import/template?kind=${encodeURIComponent(kind)}`,{headers:{Authorization:`Bearer ${this.token}`}});
    if(!response.ok){
      if(response.status===401)this.logout();
      let message='模板下载失败，请稍后再试';
      try{const data=await response.json();if(data?.message)message=data.message;}catch{/* 非 JSON 响应保留默认提示 */}
      throw new Error(message);
    }
    const type=response.headers?.get?.('content-type')||'';
    if(type&&!type.includes('spreadsheetml'))throw new Error('服务端没有返回 Excel 模板，请检查接口地址');
    return response.blob();
  }
  logout(){this.token='';this.user=null;sessionStorage.removeItem('script-api-token');}
}
export class CloudStore {
  constructor(){
    try{this.session=JSON.parse(sessionStorage.getItem('script-auth-session')||'null');}catch{this.session=null;}
    this.token=this.session?.access_token||sessionStorage.getItem('script-auth-token');
    this.refreshing=null;
  }
  configuration(){
    const selected=normalizeConfig(config,{production:import.meta.env?.PROD===true});
    if(!selected.SUPABASE_URL||!selected.SUPABASE_PUBLISHABLE_KEY)throw new Error('数据库配置不完整，请同时填写Supabase URL和Publishable Key');
    return {url:selected.SUPABASE_URL,key:selected.SUPABASE_PUBLISHABLE_KEY};
  }
  saveSession(data){
    if(!data.access_token||!data.refresh_token)throw new Error('登录会话无效，请重新登录');
    this.session={access_token:data.access_token,refresh_token:data.refresh_token,expires_at:data.expires_at||Math.floor(Date.now()/1000)+data.expires_in};
    this.token=this.session.access_token;sessionStorage.setItem('script-auth-session',JSON.stringify(this.session));sessionStorage.removeItem('script-auth-token');
  }
  async refreshSession(){
    if(!this.session?.refresh_token)throw new Error('登录已过期，请重新登录');
    if(!this.refreshing)this.refreshing=(async()=>{
      try{this.saveSession(await this.request('/auth/v1/token?grant_type=refresh_token',{refresh_token:this.session.refresh_token},false));}
      catch(error){this.logout();throw error;}
      finally{this.refreshing=null;}
    })();
    return this.refreshing;
  }
  async request(path,body,auth=true,retry=true){
    const {url,key}=this.configuration();
    if(auth&&this.session?.expires_at<=Date.now()/1000+30)await this.refreshSession();
    if(auth&&!this.token)throw new Error('请先登录数据库账号');
    const sentToken=this.token;
    const response=await fetch(url+path,{method:'POST',headers:{'Content-Type':'application/json',apikey:key,...(auth?{Authorization:`Bearer ${sentToken}`}:{})},body:JSON.stringify(body)});
    // Only an authentication rejection is safe to retry; an uncertain write is never replayed.
    if(auth&&response.status===401&&retry){if(this.token===sentToken)await this.refreshSession();return this.request(path,body,auth,false);}
    const raw=await response.text();let data=null;
    if(raw){try{data=JSON.parse(raw);}catch{throw new Error('数据库返回了无效响应，请检查 Supabase URL');}}
    if(!response.ok){
      const message=response.status===401?'登录已过期，请重新登录':data?.message||data?.msg||'数据库操作失败';
      throw new Error(String(message).replace(/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+|sb_(?:secret|publishable)_[A-Za-z0-9_-]+/g,'[已隐藏凭据]'));
    }
    return data;
  }
  async login(email,password){const r=await this.request('/auth/v1/token?grant_type=password',{email,password},false);this.saveSession(r);return r.user;}
  async load(c={role:'player',store_id:null}){return this.request('/rest/v1/rpc/demo_read',{p_role:c.role,p_store:c.store_id??null});}
  async command(c,action,payload){return this.request('/rest/v1/rpc/demo_command',{p_role:c.role,p_store:c.store_id,p_action:action,p_payload:withRequestId(action,payload)});}
  logout(){this.token=null;this.session=null;sessionStorage.removeItem('script-auth-session');sessionStorage.removeItem('script-auth-token');}
}
export const api=config.API_URL?new HttpStore():cloud?new CloudStore():new DemoStore();
