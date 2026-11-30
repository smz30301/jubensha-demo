export const clientEnvNames=Object.freeze(['VITE_API_URL','VITE_SUPABASE_URL','VITE_SUPABASE_PUBLISHABLE_KEY','VITE_SUPABASE_ANON_KEY']);
const vercelPublicEnvNames=Object.freeze([
  'VITE_VERCEL_ENV','VITE_VERCEL_TARGET_ENV','VITE_VERCEL_URL','VITE_VERCEL_BRANCH_URL','VITE_VERCEL_PROJECT_PRODUCTION_URL','VITE_VERCEL_HASH_SALT',
  'VITE_VERCEL_GIT_PROVIDER','VITE_VERCEL_GIT_REPO_SLUG','VITE_VERCEL_GIT_REPO_OWNER','VITE_VERCEL_GIT_REPO_ID','VITE_VERCEL_GIT_COMMIT_REF','VITE_VERCEL_GIT_COMMIT_SHA',
  'VITE_VERCEL_GIT_COMMIT_MESSAGE','VITE_VERCEL_GIT_COMMIT_AUTHOR_LOGIN','VITE_VERCEL_GIT_COMMIT_AUTHOR_NAME','VITE_VERCEL_GIT_PULL_REQUEST_ID',
]);

function value(input){
  if(input===undefined)return '';
  if(typeof input!=='string')throw new Error('服务配置必须为字符串');
  return input.trim();
}

function baseUrl(input,label,{production=false,allowLocalHttp=false}={}){
  if(!input)return '';
  let parsed;
  try{parsed=new URL(input);}catch{throw new Error(label+'格式无效');}
  if(!['https:','http:'].includes(parsed.protocol)||parsed.username||parsed.password||parsed.search||parsed.hash)throw new Error(label+'只能使用HTTP或HTTPS，不能包含账号、查询参数或片段');
  const local=['127.0.0.1','localhost'].includes(parsed.hostname);
  if(production&&parsed.protocol!=='https:'&&!(allowLocalHttp&&local))throw new Error('生产环境'+label+'必须使用HTTPS');
  return input.replace(/\/+$/,'');
}

export function normalizeConfig(input={}, {production=false}={}){
  const api=baseUrl(value(input.API_URL),'服务端地址',{production,allowLocalHttp:true});
  const url=baseUrl(value(input.SUPABASE_URL),'Supabase URL',{production});
  const primary=value(input.SUPABASE_PUBLISHABLE_KEY),alias=value(input.SUPABASE_ANON_KEY);
  if(primary&&alias&&primary!==alias)throw new Error('Publishable Key与旧别名配置冲突，请只保留一项或填写相同值');
  const key=primary||alias;
  if(api&&(url||key))throw new Error('API地址与Supabase配置不能同时填写，请只保留一种数据源');
  if(!url&&!key)return Object.freeze({API_URL:api,SUPABASE_URL:'',SUPABASE_PUBLISHABLE_KEY:'',SUPABASE_ANON_KEY:''});
  if(!url||!key)throw new Error('数据库配置不完整，请同时填写Supabase URL和Publishable Key');
  if(!/^sb_publishable_[A-Za-z0-9_-]+$/.test(key))throw new Error('浏览器只允许Supabase Publishable Key，不接受Anon JWT、Service Role或Secret Key');
  return Object.freeze({API_URL:'',SUPABASE_URL:url,SUPABASE_PUBLISHABLE_KEY:key,SUPABASE_ANON_KEY:key});
}

export function createConfig(environment={},options={}){
  if(Object.keys(environment).some(name=>name.startsWith('VITE_')&&!clientEnvNames.includes(name)&&!vercelPublicEnvNames.includes(name)))throw new Error('发现未知VITE_环境变量，请只配置允许的服务公开变量');
  return normalizeConfig({API_URL:environment.VITE_API_URL,SUPABASE_URL:environment.VITE_SUPABASE_URL,SUPABASE_PUBLISHABLE_KEY:environment.VITE_SUPABASE_PUBLISHABLE_KEY,SUPABASE_ANON_KEY:environment.VITE_SUPABASE_ANON_KEY},options);
}

export const config=createConfig(import.meta.env??{}, {production:import.meta.env?.PROD===true});
