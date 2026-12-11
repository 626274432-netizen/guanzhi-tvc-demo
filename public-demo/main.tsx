import React,{useState,useEffect} from 'react';
import {createRoot} from 'react-dom/client';
import Workspace from '../apps/web/src/features/Workspace';
import AdminWorkspace from '../apps/web/src/features/AdminWorkspace';
import LoginForm from '../apps/web/src/features/LoginForm';
import {installAPI,handle,download} from './api';
import {reset} from './store';
import '../apps/web/src/app/globals.css';
import '../apps/web/src/app/brand.css';
import '../apps/web/src/app/offers.css';
import '../apps/web/src/app/auth.css';
import '../apps/web/src/app/account.css';
import './public.css';
declare global {interface Window {__navigate:(path:string)=>void;__route:()=>string}}
window.__route=()=>location.hash.slice(1).split('?')[0]||'/demo';
window.__navigate=(path)=>{location.hash=path.startsWith('/')?path:'/demo';window.scrollTo(0,0)};
installAPI();
document.addEventListener('click',e=>{const a=(e.target as HTMLElement).closest('a');if(!a)return;const h=a.getAttribute('href')||'';if(h.startsWith('/api/v1/')){e.preventDefault();download(h).catch(x=>alert(x.message));}else if(h.startsWith('/')){e.preventDefault();window.__navigate(h);}else if(h.startsWith('blob:')&&h.includes('?attachment')){e.preventDefault();const el=document.createElement('a');el.href=h.split('?')[0];el.download='guanzhi-demo.png';el.click();}});
async function enter(admin=false){await handle('/api/v1/'+(admin?'junbujian/auth/login':'auth/password/login'),'POST',{username:admin?'demo_admin':'demo_creator',password:'Demo12345',consent:true});window.__navigate(admin?'/junbujian':'/studio')}
function App(){const [route,setRoute]=useState(window.__route()),[mail,setMail]=useState<any[]|null>(null),[error,setError]=useState('');useEffect(()=>{const cb=()=>setRoute(window.__route());window.addEventListener('hashchange',cb);return()=>window.removeEventListener('hashchange',cb)},[]);const login=(admin=false)=>enter(admin).catch(e=>setError(e.message));let body;
if(route==='/demo'||route==='/')body=<main className="public-welcome"><img src="./brand/guanzhi-logo-original.jpg" alt="观止云创"/><p className="eyebrow">GUANZHI · INTERACTIVE DEMO</p><h1>让创意，在这里发生。</h1><p>观止云创 TVC 制作中心 · 完整交互演示</p><div className="public-actions"><button onClick={()=>login()}>进入创作工作台 →</button><button onClick={()=>login(true)}>体验后台管理 →</button></div><p>视频创作 · 提示词整理 · 海报与图片修改 · 作品管理 · 账号与套餐 · 用量与日志</p><div className="public-notice">这是浏览器独立演示，不调用真实 AI，不发送邮件，也不实际收款。生成的是带演示标识的样片，图片修改展示操作流程。作品和账号只保存在当前浏览器；请保持页面打开直至生成结束。清除浏览器数据后无法恢复，请先下载作品。</div><p>演示账号：demo_creator / demo_admin，密码均为 Demo12345。请勿输入真实密码或敏感资料。</p><a href="#/login">体验注册、登录与密码找回</a></main>;
else if(route==='/login'||route==='/junbujian/login'||route==='/admin/login')body=<LoginForm key={route} adminMode={route!=='/login'}/>;
else if(route.startsWith('/junbujian')||route.startsWith('/admin'))body=<AdminWorkspace key={route} section={route.split('/')[2]||'overview'}/>;
else if(['/studio','/library','/posters','/billing','/settings','/account'].includes(route))body=<Workspace key={route} view={route.slice(1) as any}/>;
else body=<main className="public-welcome"><h1>{route==='/legal'?'演示使用说明':'隐私与数据说明'}</h1><p>本网站用于展示观止云创创作与管理流程，不提供真实 AI 生成或支付服务。请仅使用有权使用的素材，勿提交真实密码、身份证件、API Key 或其他敏感资料。</p><p>演示作品、注册信息、验证码与操作日志保存在当前浏览器的 IndexedDB 中。它们不会提交给模型服务，也不会与其他访客共享。GitHub Pages 提供静态网页托管。浏览器数据可能被清理，重要文件请下载保存。</p><p>演示中的登录、管理员权限、套餐、水印设置均为界面流程演示，不构成生产级访问控制、付款或合规审计服务。关闭页面后生成会中断。</p><a href="#/studio">返回创作工作台</a></main>;
return <>{body}<div className="public-toolbar"><strong>公开演示 · 不调用收费模型</strong><a href="#/demo">演示首页</a><button onClick={()=>login()}>创作台</button><button onClick={()=>login(true)}>后台</button><button onClick={async()=>setMail((await handle('/api/v1/demo/mail')).messages)}>演示收件箱</button><button onClick={()=>{if(confirm('仅清除本浏览器的演示账号、作品和日志。请先下载需要的文件，确定清除？'))reset()}}>重置演示</button><a href="https://github.com/626274432-netizen/guanzhi-tvc-demo" target="_blank" rel="noreferrer">源代码 ↗</a></div>{error&&<div role="alert" className="public-message" onClick={()=>setError('')}>{error}</div>}{mail&&<div className="public-modal"><section><button onClick={()=>setMail(null)}>关闭</button><h2>演示收件箱</h2><p>验证码仅用于此浏览器演示，不发送真实邮件。</p>{mail.length?mail.map(m=><p key={m.id}>{m.to} · {m.purpose}<br/><strong>验证码 {m.code}</strong></p>):<p>暂无邮件。请先在注册或找回密码页面获取验证码。</p>}</section></div>}</>}
createRoot(document.getElementById('root')!).render(<App/>);
