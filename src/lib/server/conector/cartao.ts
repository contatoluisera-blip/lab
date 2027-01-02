/*
 * Cartão de aprovação que aparece na conversa (padrão MCP Apps). É uma página única, sem nada de fora: o chat a
 * mostra isolada, e ela só fala com a Creator Lab pelas ferramentas `cartao_*`, usando a conexão do próprio chat.
 * O código que permite aprovar chega em `_meta`, parte da resposta que não entra no texto lido pela IA.
 */

/** Mudou o cartão, muda o endereço: os chats guardam a página em cache. */
export const CARD_URI = 'ui://creator-lab/pedido-3.html';
/** Chats que ainda não atualizaram a lista de ferramentas pedem este. Recebem o cartão atual. */
export const PREVIOUS_CARD_URI = 'ui://creator-lab/pedido-2.html';
export const CARD_MIME = 'text/html;profile=mcp-app';
/** Chave de `_meta` com os dados do cartão. */
export const CARD_META = 'creator-lab/cartao';
/** Marca os erros que vieram da Creator Lab. Sem ela, quem recusou foi o próprio chat. */
export const CARD_ERROR = 'creator-lab/erro';

export type CardState = 'esperando' | 'aprovando' | 'gerando' | 'decidir' | 'pronto' | 'recusado' | 'vencido' | 'falhou';

/** O que o cartão mostra. Tudo entra na página como texto, nunca como HTML. */
export interface CardData {
  pedido: string;
  tipo: 'image' | 'video';
  titulo: string;
  detalhes: string;
  creditos: number;
  /** Primeiro uso da ferramenta: o pedido não cobra. Vai junto na aprovação, para nunca cobrar de quem viu "grátis". */
  gratis: boolean;
  saldo: number;
  prompt: string;
  evitar: string | null;
  /** Miniaturas embutidas: nenhum link permanente sai daqui. */
  referencias?: string[];
  estado: CardState;
  mensagem: string | null;
  /** Motivo de não poder aprovar na conversa. `null` = pode. */
  bloqueio: string | null;
  arquivos: { tipo: 'image' | 'video'; imagem?: string; url?: string }[];
  /** Ficou pronto sem o Claude estar acompanhando: o cartão oferece mostrar a ele. */
  avisar: boolean;
  link: string;
  linkRegras: string;
}

/** Vídeos prontos tocam direto do Storage; o resto do cartão não busca nada fora. */
export const CARD_RESOURCE_META = {
  ui: { csp: { resourceDomains: ['https://firebasestorage.googleapis.com'] }, prefersBorder: true },
};

const STYLE = `
:root{color-scheme:light dark;--bg:var(--color-background-primary,light-dark(#fff,#121212));--soft:var(--color-background-secondary,light-dark(#f4f5f4,#1d1e1d));
--text:var(--color-text-primary,light-dark(#151715,#f4f4f5));--muted:var(--color-text-secondary,light-dark(#565b58,#a6aba8));
--line:var(--color-border-primary,light-dark(#dfe3e0,#2e312f));--accent:#10b981;--accent-text:light-dark(#047857,#6ee7b7);--warn:light-dark(#92400e,#fcd34d)}
*{box-sizing:border-box}[hidden]{display:none!important}
body{margin:0;background:var(--bg);color:var(--text);font:15px/1.5 var(--font-sans,system-ui,-apple-system,"Segoe UI",sans-serif)}
#card{padding:18px;display:grid;gap:14px;max-width:640px}
.top{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:baseline;gap:2px 16px}
h1{margin:0;font-size:17px;line-height:1.35;font-weight:650}
.price{font-size:17px;font-weight:650;color:var(--accent-text);white-space:nowrap}
p{margin:0}.muted{color:var(--muted);font-size:14px}
.refs{display:flex;flex-wrap:wrap;gap:8px}.refs img{width:72px;height:72px;object-fit:cover;border-radius:8px;border:1px solid var(--line)}
.prompt{background:var(--soft);border-radius:10px;padding:12px 14px;font-size:14px;white-space:pre-wrap;overflow-wrap:anywhere}
.prompt.short{display:-webkit-box;-webkit-line-clamp:4;-webkit-box-orient:vertical;overflow:hidden;padding-bottom:0;border-bottom:12px solid var(--soft)}
button{font:inherit;cursor:pointer;border-radius:999px;border:1px solid var(--line);background:transparent;color:var(--text);padding:9px 18px}
button:hover{background:var(--soft)}button:focus-visible{outline:2px solid var(--accent);outline-offset:2px}button:disabled{opacity:.55;cursor:default}
button.main{background:var(--accent);border-color:var(--accent);color:#04150e;font-weight:650}button.main:hover{background:#34d399}
button.text{border:0;padding:0;color:var(--accent-text);text-decoration:underline;text-underline-offset:3px;border-radius:4px;justify-self:start;font-size:14px}
button.text:hover{background:none}
.actions{display:flex;flex-wrap:wrap;align-items:center;gap:10px}
.warn{color:var(--warn);font-size:14px}
.files{display:grid;gap:10px}.files img,.files video{display:block;max-width:100%;max-height:520px;border-radius:12px;background:#000}
.status{display:flex;align-items:center;gap:10px;font-size:15px}
.dot{width:10px;height:10px;border-radius:50%;background:var(--accent);flex:none;animation:pulse 1.4s ease-in-out infinite}
@keyframes pulse{50%{opacity:.3}}@media (prefers-reduced-motion:reduce){.dot{animation:none}}
`;

const SCRIPT = `
(function(){
  var META=${JSON.stringify(CARD_META)},OURS=${JSON.stringify(CARD_ERROR)};
  var calls={},seq=0,data=null,code=null,busy=false,canTell=false,sent='',timer=null,started=Date.now(),expanded=false,refused=false,shownFiles='',told='';
  var $=function(id){return document.getElementById(id)};
  function post(m){m.jsonrpc='2.0';window.parent.postMessage(m,'*')}
  function ask(method,params,wait){return new Promise(function(ok,no){
    var id=++seq,t=setTimeout(function(){delete calls[id];no(new Error('O chat não respondeu. Tente de novo.'))},wait||90000);
    calls[id]={ok:ok,no:no,t:t};post({id:id,method:method,params:params})})}
  function tool(name,args,wait){return ask('tools/call',{name:name,arguments:args},wait).then(function(r){
    if(r&&r.isError){var c=(r.content||[])[0],ours=!!(r._meta&&r._meta[OURS]),err=new Error(ours&&c&&c.text||'O chat não liberou este clique. Tente de novo ou decida na Creator Lab.');err.refused=!ours;throw err}
    return read(r)})}
  function read(r){return r&&r._meta&&r._meta[META]||r&&r.structuredContent&&r.structuredContent[META]||null}
  function show(id,on){$(id).hidden=!on}
  function say(id,text){$(id).textContent=text||'';show(id,!!text)}

  function render(error){
    if(!data)return;
    var waiting=data.estado==='esperando',working=data.estado==='aprovando'||data.estado==='gerando';
    var blocked=data.bloqueio||(code?null:'Este cartão não pode aprovar. Aprove na Creator Lab.');
    var short=!data.gratis&&data.saldo<data.creditos,offer=data.estado==='pronto'&&data.avisar&&canTell;
    $('title').textContent=data.titulo;$('price').textContent=data.gratis?'Grátis':data.creditos+' créditos';say('details',data.detalhes);
    if(data.referencias&&data.referencias.length&&!$('refs').childElementCount)data.referencias.forEach(function(src,i){
      if(src.indexOf('data:image/')!==0)return;var img=document.createElement('img');img.src=src;img.alt='Imagem de referência '+(i+1);$('refs').appendChild(img)});
    show('refs',waiting&&$('refs').childElementCount>0);
    $('prompt').textContent=data.prompt+(data.evitar?'\\n\\nEvitar: '+data.evitar:'');
    show('prompt',waiting);$('prompt').className='prompt'+(expanded?'':' short');
    show('more',waiting&&(expanded||$('prompt').scrollHeight>$('prompt').clientHeight+4));
    $('more').textContent=expanded?'Mostrar menos':'Ler o pedido inteiro';
    show('status',!waiting&&data.estado!=='pronto');show('dot',working);
    $('statusText').textContent=data.mensagem||'';
    show('approve',waiting&&!blocked&&!short);show('deny',waiting&&!!code);
    show('open',(waiting&&(!!blocked||short||refused))||data.estado==='pronto'||data.estado==='decidir');
    $('open').textContent=waiting?(blocked||short?'Aprovar na Creator Lab':'Abrir na Creator Lab'):data.estado==='decidir'?'Decidir na Creator Lab':'Abrir na Creator Lab';
    $('open').className=(waiting&&(blocked||short))||data.estado==='decidir'?'main':'';
    show('tell',offer);show('actions',!$('approve').hidden||!$('deny').hidden||!$('open').hidden||offer);
    say('note',!waiting?sent:busy?'Se o Claude pedir uma confirmação, é só permitir.':short?'Seu saldo é de '+data.saldo+' créditos e não cobre este pedido.':blocked?blocked:data.gratis?'É o primeiro uso desta ferramenta: nada será cobrado. Depois, um pedido como este custa '+data.creditos+' créditos.':'Seu saldo fica em '+(data.saldo-data.creditos)+' créditos.');
    $('note').className=waiting&&(short||blocked)?'warn':'muted';
    show('rules',waiting&&!!data.bloqueio);
    say('error',error||(waiting&&data.mensagem)||'');
    $('approve').disabled=$('deny').disabled=busy;$('approve').textContent=busy==='aprovar'?'Aprovando…':'Aprovar e gerar';
    files();
  }
  function files(){
    var list=data.estado==='pronto'?data.arquivos:[],key=list.map(function(f){return f.url||(f.imagem||'').length}).join();
    show('files',list.length>0);if(key===shownFiles)return;shownFiles=key;$('files').textContent='';
    list.forEach(function(f){var el;
      if(f.tipo==='video'&&/^https:\\/\\/firebasestorage\\.googleapis\\.com\\//.test(f.url||'')){el=document.createElement('video');el.controls=true;el.playsInline=true;el.preload='metadata';el.src=f.url}
      else if(f.imagem&&f.imagem.indexOf('data:image/')===0){el=document.createElement('img');el.src=f.imagem;el.alt=data.titulo}
      if(el)$('files').appendChild(el)});
  }
  /* Se o Claude não está acompanhando, ele fica sabendo na próxima mensagem da pessoa. Nada é enviado em nome dela. */
  function tell(){
    var facts={gerando:'aprovado pela pessoa; a geração começou e o cartão mostra o resultado quando ficar pronto',pronto:'pronto; a pessoa já vê o resultado no cartão',recusado:'recusado pela pessoa; nada foi cobrado',falhou:'não foi gerado'};
    var fact=facts[data.estado];if(!fact||told===data.estado)return;told=data.estado;
    ask('ui/update-model-context',{content:[{type:'text',text:'Pedido '+data.pedido+': '+fact+'. Confira com ver_pedido antes de falar do resultado.'}]}).catch(function(){});
  }
  function take(next){
    if(!next)return;var refs=data&&data.referencias;data=next;if(!data.referencias)data.referencias=refs;if(next.codigo)code=next.codigo;
  }
  function plan(){
    clearTimeout(timer);if(!data)return;
    var wait=data.estado==='esperando'?15000:data.estado==='aprovando'||data.estado==='gerando'?(data.tipo==='video'?15000:6000):data.estado==='decidir'?20000:0;
    if(!wait||Date.now()-started>25*60000)return;
    timer=setTimeout(refresh,wait);
  }
  function refresh(){
    if(document.visibilityState==='hidden'||busy)return plan();
    tool('cartao_situacao',{pedido:data.pedido}).then(function(d){if(busy)return;take(d);render();tell()}).catch(function(){}).then(plan);
  }
  function decide(action){return function(e){
    if(!e.isTrusted||busy||!data||!code)return;busy=action;refused=false;render();
    tool(action==='aprovar'?'cartao_aprovar':'cartao_recusar',{pedido:data.pedido,codigo:code,gratis:data.gratis},300000).then(function(d){busy=false;started=Date.now();take(d);render();tell();plan()})
      .catch(function(err){busy=false;refused=!!err.refused;render(err.message);
        /* A situação real manda: se a aprovação chegou mesmo assim, o erro some. */
        tool('cartao_situacao',{pedido:data.pedido}).then(function(d){take(d);render(data.estado==='esperando'?err.message:'');tell()}).catch(function(){}).then(plan)});
  }}
  /* Só com o clique da pessoa. O chat ainda pode pedir a permissão dela ou deixar o texto pronto para ela enviar. */
  function tellClaude(e){
    if(!e.isTrusted||!data)return;sent='';render();
    ask('ui/message',{role:'user',content:[{type:'text',text:'O pedido '+data.pedido+' da Creator Lab ficou pronto. Veja o resultado e continue.'}]})
      .then(function(r){sent=r&&r.isError?'O Claude não aceitou o aviso. Escreva na conversa que o pedido ficou pronto.':'Se o Claude pedir, permita o aviso ou envie o texto que ele deixou na caixa de mensagem.';render()})
      .catch(function(){sent='Não deu para confirmar o aviso. Se nada acontecer, escreva na conversa que o pedido ficou pronto.';render()});
  }
  function link(field){return function(){ask('ui/open-link',{url:data[field]}).catch(function(){render('Não foi possível abrir daqui. Abra a Creator Lab no navegador.')})}}
  function theme(c){
    if(!c)return;if(c.theme)document.documentElement.style.colorScheme=c.theme;
    var v=c.styles&&c.styles.variables||{};Object.keys(v).forEach(function(k){if(/^--[\\w-]+$/.test(k)&&v[k])document.documentElement.style.setProperty(k,v[k])});
  }
  function size(){var r=$('card').getBoundingClientRect();post({method:'ui/notifications/size-changed',params:{width:Math.ceil(document.documentElement.clientWidth),height:Math.ceil(r.height)}})}

  window.addEventListener('message',function(e){
    if(e.source!==window.parent)return;var m=e.data;if(!m||m.jsonrpc!=='2.0')return;
    if(!m.method){var c=calls[m.id];if(!c)return;delete calls[m.id];clearTimeout(c.t);return m.error?c.no(new Error(m.error.message||'O chat recusou.')):c.ok(m.result)}
    if(m.method==='ui/notifications/tool-result'){
      var r=m.params||{};
      if(r.isError){say('loading',((r.content||[])[0]||{}).text||'O pedido não foi criado.');return}
      take(read(r));
      if(data){show('loading',false);show('body',true);render();plan();return}
      /* Conversa reaberta sem os dados do cartão: mostra a situação, mas aprovar só na Creator Lab. */
      var id=null;(r.content||[]).forEach(function(x){if(!id&&x.type==='text'){try{id=JSON.parse(x.text).pedido}catch(_){}}});
      if(id)tool('cartao_situacao',{pedido:id}).then(function(d){take(d);show('loading',false);show('body',true);render();plan()}).catch(function(err){say('loading',err.message)});
      else say('loading','Não foi possível mostrar o pedido aqui. Abra a Creator Lab para aprovar.');
    }
    else if(m.method==='ui/notifications/tool-cancelled')say('loading','O pedido foi interrompido.');
    else if(m.method==='ui/notifications/host-context-changed')theme(m.params);
    else if(m.method==='ui/resource-teardown'){clearTimeout(timer);post({id:m.id,result:{}})}
    else if(m.id!==undefined)post(m.method==='ping'?{id:m.id,result:{}}:{id:m.id,error:{code:-32601,message:'Method not found'}});
  });
  document.addEventListener('visibilitychange',function(){if(document.visibilityState==='visible'&&data)refresh()});
  $('approve').addEventListener('click',decide('aprovar'));$('deny').addEventListener('click',decide('recusar'));
  $('tell').addEventListener('click',tellClaude);$('open').addEventListener('click',link('link'));$('rules').addEventListener('click',link('linkRegras'));
  $('more').addEventListener('click',function(){expanded=!expanded;render()});
  new ResizeObserver(size).observe($('card'));
  ask('ui/initialize',{protocolVersion:'2026-01-26',appInfo:{name:'creator-lab-pedido',version:'1.0.0'},appCapabilities:{availableDisplayModes:['inline']}})
    .then(function(r){canTell=!!(r&&r.hostCapabilities&&r.hostCapabilities.message);theme(r&&r.hostContext);post({method:'ui/notifications/initialized',params:{}});size()}).catch(function(err){say('loading',err.message)});
})();
`;

export const CARD_HTML = `<!doctype html>
<html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Pedido na Creator Lab</title><style>${STYLE}</style></head>
<body><main id="card">
<p id="loading" class="muted" role="status">Preparando o pedido…</p>
<div id="body" hidden style="display:grid;gap:14px">
<div><div class="top"><h1 id="title"></h1><p id="price" class="price"></p></div><p id="details" class="muted"></p></div>
<div id="refs" class="refs"></div>
<p id="prompt" class="prompt short"></p><button id="more" class="text" type="button"></button>
<div id="files" class="files"></div>
<p id="status" class="status" role="status"><span id="dot" class="dot"></span><span id="statusText"></span></p>
<p id="error" class="warn" role="alert" hidden></p>
<div id="actions" class="actions"><button id="approve" class="main" type="button">Aprovar e gerar</button><button id="tell" type="button" hidden>Mostrar ao Claude</button><button id="open" type="button"></button><button id="deny" type="button">Recusar</button></div>
<p id="note" class="muted"></p>
<button id="rules" class="text" type="button">Mudar a regra de aprovação no chat</button>
</div></main><script>${SCRIPT}</script></body></html>`;
