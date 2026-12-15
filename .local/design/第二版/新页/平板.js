/* ===== 第二版新页。每个函数上一行写它对应的代码组件，落地时照着找 ===== */
const PNO=[42,41,42,41,42,41];
Object.assign(S,{cs:'找上次',ci:'code',rc:'',lb:0,lr:-1,ls:'选本',ws:'等',dl:38,ds:'下载',rs:'选角',net:'ok',hp:'',bn:'',pdf0:'',pq:0,seat:false,dvo:false,sq:'',sk:0,sv:{},sv2:'',ga:false,gb:'f',st0:'',dk:'中局',ask:'',tip0:'',pks:false});
const LIB=[['请将我深埋','深埋',6,'约 240 分钟','#42504a'],['年轮','年轮',5,'','#6e1a0d'],['孽岛疑云','孽岛',5,'','#40336e'],['血色唐人街','唐人街',6,'','#0d5058'],['瑾园孤花','瑾园',6,'','#64353c'],['加个V呗','加V',4,'','#86265a'],['星火号','',5,'','#2c4258']];
const LR={0:R.map(x=>x[0]),1:['刘伯钊','姚波','王小冉','袁本','陈烁'],2:['唐','护士','杰','海','玉'],3:['周荠如','李秀秀','林阿珍','柳春桃','梅林茂','陈家永'],4:['吴秉国','李千月','琼花','璃烟','耿先生','莲芬'],5:['Annie','Kelvin陌西','双眼一闭，六亲不认','备课汉墓'],6:[]};
const LSY={0:'3 男 3 女的新本格推理还原本。深夜零点半，六位失忆者在一片白雾笼罩的教学楼走廊中醒来，你将扮演其中一员，依次经历序章与上下两部的阅读与搜证挑战。',2:'民国三年（1914年）8月15日，故事发生在上海以东海上的孽岛。岛北海边的海砂馆原是一座西洋疗养院，如今由贺先生所有，平日少有访客。'};
const cvr=x=>x[1]?im('剧-'+x[1]):`<span class="ncv" style="--c:${x[4]}"><b>${x[0]}</b></span>`;
const QR=(()=>{let o='',r=7;const n=25,f=(x,y)=>`<path d="M${x} ${y}h7v7h-7zM${x+1} ${y+1}v5h5v-5zM${x+2} ${y+2}h3v3h-3z" fill-rule="evenodd"/>`;for(let y=0;y<n;y++)for(let x=0;x<n;x++){r=(r*1103515245+12345)%2147483648;if((x<8&&y<8)||(x>16&&y<8)||(x<8&&y>16))continue;if(r>1.05e9)o+=`M${x} ${y}h1v1h-1z`}return `<svg viewBox="0 0 25 25" fill="#14100e" shape-rendering="crispEdges">${f(0,0)}${f(18,0)}${f(0,18)}<path d="${o}"/></svg>`})();
const pie=(q,r=12)=>`<svg class="pie" viewBox="0 0 30 30" style="--q:${q/100}"><circle cx="15" cy="15" r="${r}"/><circle cx="15" cy="15" r="${r}" pathLength="1"/></svg>`;
const dots=(n,c,a='')=>{const V=Math.min(n,9),w=Math.max(0,Math.min(n-V,c-4));return `<div class="pc" ${a}><div style="width:${V*17}px"><div class="ds" style="transform:translateX(${-w*17}px)">${Array.from({length:n},(_,k)=>`<i class="${k===c?'n':''}"></i>`).join('')}</div></div></div>`};

// 连接：screens/ConnectScreen.tsx
const CST={找上次:'正在找上次连过的电脑',局域网:'正在局域网里找主持电脑',没找到:'没找到，扫电脑上的二维码或输入房间码',连上了:'已连上 192.168.1.20',码不对:'',没相机:'没找到，扫电脑上的二维码或输入房间码'};
function connect(){const s=S.cs,busy=s==='找上次'||s==='局域网',err=s==='码不对';
return `<div class="n0"><div class="vf ${s==='连上了'?'lk':''} ${s==='没相机'?'no':''}">${s==='没相机'?`${ii('cam0')}相机不可用${tx('打开系统设置')}`:`<div class="qr">${QR}</div><s></s><u></u><u></u><u></u><u></u>`}</div><p class="vst" role="status">${CST[s]}</p>
<div class="cn0"><h1>连上主持电脑</h1>${S.ci==='code'?`<label class="rm">${[0,1,2,3].map(k=>`<i class="${k===S.rc.length?'c':''}">${S.rc[k]||''}</i>`).join('')}<input id="rc" inputmode="numeric" maxlength="4" aria-label="4 位房间码" value="${S.rc}"></label>`:`<div class="ips">${[['192','地址第一段','.'],['168','地址第二段','.'],['1','地址第三段','.'],['20','地址第四段',':'],['5388','端口','']].map(x=>`<input value="${x[0]}" inputmode="numeric" aria-label="${x[1]}">${x[2]}`).join('')}</div>`}
<p class="er" role="alert">${err?'房间码无效或未连上 Wi-Fi，请改用 IP 地址':''}</p><div class="ft0">${tx(S.ci==='code'?'改用 IP 地址':'改用房间码','data-a="ci"')}<button class="cta" style="width:112px;height:112px;font-size:24px" data-a="cgo" ${busy&&S.rc.length<4&&S.ci==='code'?'disabled aria-label="搜索中"':''}>${busy&&S.rc.length<4&&S.ci==='code'?'搜索中':'连接'}</button></div></div></div>`}

// 大厅：screens/LobbyScreen.tsx
const topc=(l,r='')=>`<div class="tp0">${cap(ic('pc','换电脑','data-a="chg"'))}<span>${l}</span><span class="g"></span>${cap(tx('6 台平板','data-a="dvo" aria-label="查看已连平板"')+ic('set','设置','data-a="set"')+r)}</div>`;
function lobby(){if(S.ls==='空')return `<div class="n0">${topc('已连 192.168.1.20')}<div class="vg"><h1 style="font-size:44px">电脑上还没有导入剧本</h1>${ic('re','刷新','','b')}</div></div>`;
const b=LIB[S.lb],n=LIB.length,sel=S.ls==='已选定';
return `<div class="n0">${topc('已连 192.168.1.20')}<div class="cf" data-z="lib">${LIB.map((x,k)=>{const d=((k-S.lb+n+(n>>1))%n)-(n>>1),a=Math.abs(d),w=S.v?400:286;return `<button data-lb="${k}" class="${d?'':'on'}" aria-label="${x[0]}，${x[2]} 人" style="transform:translateX(${Math.sign(d)*(w*.86+(a-1)*w*.62)*(a?1:0)}px) scale(${a?.78-.08*(a-1):1});opacity:${sel&&d||a>(S.v?1:3)?0:1};z-index:${9-a};${sel&&d?'pointer-events:none':''}">${cvr(x)}</button>`}).join('')}</div>
<div class="lb0"><h1>${b[0]}</h1><p class="mt0">${cn(b[2])}人${b[3]?'　'+b[3]:''}</p>${sel?`<p class="sy" style="font:500 20px var(--song);margin-bottom:14px">已选定《${b[0]}》，等其他平板</p><div class="dvs">${R.map((x,k)=>`<span class="${k===S.me?'me':''}">${k===S.me?'我的 iPad':'平板 '+(k+1)}</span>`).join('')}</div>`:`<div class="rs">${LR[S.lb].map((x,k)=>`<button data-lr="${k}" class="${S.lr===k?'on':''}">${x}</button>`).join('')}</div><p class="sy">${S.lr>=0?(S.lb===0?R[S.lr][1]:'角色档案尚未公开。'):LSY[S.lb]||'点击角色可查看公开背景介绍。'}</p>`}</div>${sel?'':dots(n,S.lb,'data-z="lib" aria-label="剧本"')}
${sel?'':S.ad?`<div class="pk0">${dial('lib',0,0).replace('按住确认','按住选定，开始选角')}选定</div>`:`<div class="pk0 w" style="text-align:center">等管理员选剧本</div>`}</div>`}

// 等待：screens/WaitingScreen.tsx
function wait0(){const o=S.ws==='打开了',r=S.ws==='重连';
return `<div class="n0">${topc(r?'正在重连 192.168.1.20':'已连 192.168.1.20')}<div class="vg">${o?`<div class="opn">${im('剧-深埋')}<div><p>主持人打开了</p><h1>请将我深埋</h1><p>六人</p><button class="cta" data-c="0" aria-label="去选角色">选角</button></div></div>`:`<div class="lamp"></div><h1 style="font-size:48px">${r?'正在连接主持电脑':'等主持人打开剧本'}</h1><div class="dvs">${['我的 iPad','平板 2','平板 3','平板 4'].map((x,k)=>`<span class="${k?'':'me'}">${x}</span>`).join('')}</div><div class="pre" aria-label="${S.ws==='齐了'?'材料已齐':'正在整理材料'}">${['角色本','线索卡','手册','真相'].map((x,k)=>`<b class="${k<(S.ws==='齐了'?4:2)?'on':''}">${x}</b>`).join('')}</div>`}</div></div>`}

// 下载：screens/DownloadScreen.tsx
function down(){const s=S.ds,q=s==='存好了'?100:s==='空间不够'?61:S.dl,f=(a,b)=>Math.max(0,Math.min(100,(q-a)/(b-a)*100)),
T={下载:[`${q}<small>%</small>`,'存好后断网也能翻看全部材料'],空间不够:['还差 37 MB','可用 12 MB　需要 49 MB'],断开:[`${q}<small>%</small>`,'和电脑断开了，连上后接着下'],存好了:['都存好了','断网也能看角色本、手册、真相和线索']}[s];
return `<div class="n0"><div class="dl0"><b class="${/%/.test(T[0])?'':'z'}" ${/%/.test(T[0])?'role="status"':''}>${T[0]}</b><p>${T[1]}</p></div>
<div class="stk">${[['角色本','封-'+S.me,0,30],['流程手册','册-1',30,55],['真相复盘','真-0',55,75],['线索卡','c8-0-f',75,100]].map(x=>{const p=f(x[2],x[3]);return `<div class="${p>=100?'ok':''}" aria-label="${x[0]}已存 ${Math.round(p)}%"><div class="m" style="--q:${p}%;--o:${p>0&&p<100?1:0}">${im(x[1])}${im(x[1])}</div>${x[0]}</div>`}).join('')}</div>
<div class="dlg">${s==='空间不够'?tx('清理后重新检查','data-a="dchk"'):s==='断开'?tx('重试','data-a="drt"'):''}<button class="cta" data-c="1" aria-label="${s==='存好了'?'开始阅读':'先进去玩'}">${s==='存好了'?'开始':'先进去'}</button></div></div>`}

// 选角各状态：screens/RolePickScreen.tsx
const _pick=pick;
function pick1(){const s=S.rs,jn=s!=='选角';let h=_pick().replace(ic('set','设置','data-a="set"'),(jn&&s!=='接管'?ic('seat','我的座位','data-a="seat"'):'')+ic('set','设置','data-a="set"')).replace("background-image:url('"+src('封-'+S.me),"background-image:url('"+src('画-'+S.me));
if(s==='接管')h=h.replace('disabled aria-label="森田木果，已有人选"','aria-label="森田木果，已离线，可接管"').replace('>森田木果</button>','>森田木果<small>可接管</small></button>');
if(s==='接管'&&S.me===1)h=h.replace(/<div class="claim">[^]*?<\/button><\/div>$/,`<div class="claim">${tx('接管座位','data-a="tk" style="font-size:22px;color:var(--acc)"')}</div>`);
if(s==='等人')h=h.replace(/<div class="claim">[^]*?<\/button><\/div>$/,`<div class="claim" style="display:flex;align-items:center;gap:26px;font:600 24px var(--song)"><span>已入座，等其他人 4 / 6</span><button class="cta" data-c="9" aria-label="先往后走" style="width:104px;height:104px;font-size:20px">先往后</button></div>`);
if(s==='没选上')h+=`<button class="tst" data-a="rsx" aria-label="关闭认领提示">「${R[S.me][0]}」没选上，请再点一次</button>`;
if(s==='退回')h+=`<div class="tst">已退回选角界面，${S.me+1} 号座现可重新认领</div>`;
return h}

// 顶栏：screens/Shell.tsx（座位、设备、环节、断线、设置）
hd0=function(t,m=''){const n=S.net,nt=n==='断线'?`<button class="nt" data-a="rec" aria-label="离线阅读中，点击重连">${ii('off')}离线阅读中</button>`:n==='重连'?`<span class="nt sp" role="status">${ii('re')}重连中</span>`:n==='连回'?`<span class="nt" role="status">已重新连上</span>`:'';
return `<header class="top"><div class="who ${S.ad?'ad':''}">${av(S.av.me,'data-a="seat"',`当前角色 ${R[S.me][0]}，点击管理座位`)}<button class="nmb" data-a="seat">${R[S.me][0]}</button>${S.ad?'<button class="adm" data-a="dvo" aria-label="查看平板设备">管理员</button>':''}</div><button class="ph" data-a="dr" aria-label="看全部环节"><b>${cn(S.ph+1)}</b>${PH[S.ph]}</button>${nt}${m}<span class="g"></span>${cap(t+ic('set','设置','data-a="set"'))}</header><nav>${[['角色本',1],['线索',2],['手册',4],['对话',3],['私聊',5]].map(x=>`<button data-c="${x[1]}" class="${S.c===x[1]?'on':''}${x[1]===3&&S.c!==3?' new':''}">${x[0]}</button>`).join('')}</nav>`
+(S.bn?`<button class="flo t" data-a="bn">${S.bn==='断了'?ii('re')+'下载中断，点这里重试':pie(62)+'正在下载剧本 62%'}</button>`:S.hp&&S.c!==3&&S.c!==5?`<div class="flo" role="status"><span class="bars ${S.hp==='停'?'':'run'}">${wav(3,7)}</span>${{说:'主持人正在说',想:'主持人在想',停:'已暂停'}[S.hp]}${S.hp==='想'?'<i></i>':ic('stop','停止播报','data-a="hps"')}</div>`:'')
+(S.net==='授权'&&(S.c===1||S.c===4)?'<div class="auth"><div class="lamp" style="width:160px;height:160px;margin:0"></div>正在重新确认阅读授权</div>':'')};

// 对话补充：私密提交 SecretSubmissionCard + OverlaySecretPanel，线索画廊 ChatFanGalleryOverlay
const QS={题:{n:3,t:['教授的电脑密码是怎么解开的？','今天整个事件的来龙去脉是什么？','矢泽清风教授死亡的真相是什么？']},暗号:{n:1,t:['电脑里加密文件夹的四位密码是多少？']},抉择:{n:1,t:['要不要请主持人给第一段提示？'],o:['要，多答一道挑战','不要，自己再推一会儿']}};
function secret(){const s=S.sq;if(!s||S.c!==3)return '';const d=s.includes('提交')?null:QS[s.split('-')[0]];if(!s.includes('开')&&s!=='已提交开')return `<button class="flo t" data-a="sqo" style="top:74px">${s==='已提交'?'已私密提交':{题:'有 3 道题，可以不答',暗号:'输入密码',抉择:'秘密抉择'}[s]}</button>`;
const k=S.sk,z=s.startsWith('题'),done=s.startsWith('已提交');
return `<div class="mk d"></div><div class="sqx">${ic('x','收起','data-a="sqo"')}</div><div class="sq">${done?`<h2>已提交</h2><p style="font:500 19px var(--song);color:var(--ink2)">只有主持人可见</p>`:`<h2>${d.t[k]}</h2>${d.o?`<div class="os">${d.o.map((x,n)=>`<button data-so="${n}" class="${S.sv.o===n?'on':''}">${x}</button>`).join('')}</div>`:z?`<textarea id="sa" aria-label="秘密回答" placeholder="写下你的回答" maxlength="60">${S.sv[k]||''}</textarea>`:`<label class="rm">${[0,1,2,3].map(n=>`<i class="${n===S.sv2.length?'c':''}">${S.sv2[n]?'<em></em>':''}</i>`).join('')}<input id="sc" inputmode="numeric" maxlength="4" aria-label="输入密码" value="${S.sv2}"></label>`}
<div class="fo"><span class="${S.net==='断线'?'er':''}">${S.net==='断线'?'网络连接异常，草稿已保留，请稍后重试':'只有主持人看得到'}</span>${z?`<div style="display:flex;align-items:center;gap:8px">${ic('prv','上一题','data-a="qp"',k?'':'" disabled x="')}${dots(3,k)}${ic('nxt','下一题','data-a="qn"',k<2?'':'" disabled x="')}</div>`:'<i></i>'}<button class="cta" data-a="sqs" aria-label="私密提交" style="width:96px;height:96px;font-size:21px">提交</button></div>`}</div>`}
const REL=()=>C.filter(c=>c.g===7);
function gallery(){if(!S.ga)return '';const L=REL(),k=S.seen;S.seen=new Set(S.gb==='f'?[...k,...L.map(c=>c.id)]:[]);const h=`<div class="ga"><div class="hd">公开线索<div class="tabs">${[['f','正面'],['b','反面']].map(x=>`<button data-gb="${x[0]}" class="${S.gb===x[0]?'on':''}">${x[1]}</button>`).join('')}</div>${ic('x','关闭线索画廊','data-a="ga"')}</div><div class="fan" data-z="deck">${fan(L)}</div></div>`;S.seen=k;return h}
const pau=(e,x)=>`<div class="hm"><div class="hb0">${e?'':'单独给你的一段，戴上耳机听。'}<div class="au ${e?'old':''}">${e?ic('play','语音已过期','disabled'):ic(S.pau?'pause':'play',S.pau?'暂停这段音频':'播放这段音频','data-a="pau"','go0')}<span class="bars ${S.pau?'run':''}">${wav(5,46)}</span><em>${e?'语音已过期':'仅你可听'}</em></div>${x}</div></div>`;
const tail=()=>{const s=S.st0;if(s==='只给你听')return pau(0,'');if(s==='语音过期')return pau(1,'');if(s==='回执没发出')return pau(0,`<div style="font:500 17px var(--song);color:var(--ink2)">听完了，但电脑还不知道${tx('再发一次','data-a="rcp"','on')}</div>`);if(s==='等待发送')return `<div class="um me"><div class="av">${avp(S.av.me)}</div><div class="w0"><span>我再看一眼卷宗。</span></div><span class="pn" style="align-self:end">等待发送</span></div>`;if(s==='没发出去')return `<div class="um me"><div class="av">${avp(S.av.me)}</div><div><span>我再看一眼卷宗。</span><button class="pn" data-a="rsd" aria-label="发送失败，点击重发">没发出去，点击重发</button></div></div>`;return ''};
const _chat=chat;
chat=function(){let h=_chat();h=h.replace('</div>'+bar()+(S.txt.endsWith('@')&&S.c!==5?'<div class="at">':'\n<div class="ip'),m=>tail()+m);
if(S.st0==='识别中')h=h.replace(/placeholder="[^"]*"/,'placeholder="正在识别语音" disabled');if(S.net==='断线')h=h.replace(/placeholder="[^"]*"/,'placeholder="离线，草稿已保留，联网后请手动发送"');
return h+`<button class="cap jl" data-a="jl">回到最新</button>`+secret()+gallery()+(S.tip0?`<button class="tst" data-a="tx0" aria-label="关闭提示：${S.tip0}">${S.tip0}</button>`:'')};

// 控场：components/PhaseSheet.tsx
const CF={切换剧本:['切换剧本？','选择新剧本后将重开本局，所有平板需要重新认领角色。','选剧本'],重新开始:['重新开始本局？','操作后所有平板需要重新认领角色，管理员权限会保留在当前平板。','重新开始'],结束本局:['结束本局？','本局归档后清除当前进度，所有平板返回大厅。管理员身份保留。','结束本局']};
drawer=()=>{const st=S.dk,ph=S.ph,e=ph===PH.length-1,nx=st==='开局前'?'开始这一局':e?'结束本局':PH[ph+1];
return `<div class="mk" data-blank="dr"><aside class="dw" data-z="dw" aria-label="控场"><ol class="lg0" id="pl0">${PH.map((x,k)=>`<li class="${st==='开局前'?'':k<ph?'p':k===ph?'n':''}"><em>${cn(k+1)}</em><div>${x}${k===ph&&DS[k]&&st!=='开局前'?`<p>${DS[k]}</p>`:''}</div></li>`).join('')}</ol>
${S.ad?`${st==='纠错'?`<div class="cor"><small>待确认 AI 纠错</small><p>主持人想退回「${PH[ph-1]}」。</p><div>${tx('忽略','data-a="dkx" aria-label="忽略 AI 纠错"')}${tx('确认','data-a="dkx" aria-label="确认 AI 纠错"','on')}</div></div>`:''}${st==='卡点'?'<p class="ckp">还有 2 个卡点没过</p>':''}
${S.tools==='设备'?`<div class="mo" style="grid-template-columns:1fr">${devs()}</div>`:S.tools==='更多'?`<div class="mo">${tx('念开场白')}${tx('问进度')}${tx('问规则')}${tx('按住退回上一环','data-hold="back"')}${tx('按住公开真相','data-hold="tru"')}${tx('切换剧本','data-ask="切换剧本"')}${tx('重新开始','data-ask="重新开始"')}${tx('结束本局','data-ask="结束本局"')}</div>`:`<div class="ft"><p>${st==='卡点'?'仍然进入<br>':''}${nx}</p>${dial(st==='开局前'?'start':e?'end':'next',PH.length,st==='开局前'?-1:ph)}</div>`}
<div class="tl">${[[S.held?'play':'pause',S.held?'继续本局':'暂停','data-a="hold0"'],['re','重播','data-a="re"'],['dev','设备',`data-tl="${S.tools==='设备'?'':'设备'}"`],['more','更多',`data-tl="${S.tools==='更多'?'':'更多'}"`]].map(x=>`<button ${x[2]} class="${S.tools===x[1]?'on':''}">${ii(x[0])}${x[1]}</button>`).join('')}</div>`:`<div class="ft">${im('脸-3')}<span>管理员是${R[3][0]}</span></div>`}</aside></div>`};
// 设备：components/DevicesPopover.tsx
const devs=()=>R.map((x,k)=>`<div class="fw1"><div class="av">${im('脸-'+k)}</div><span class="g">${x[0]}</span>${k===S.me?'<em>本机</em>':''}${k===(S.ad?S.me:3)?'<em>管理员</em>':''}${k===4?'<em style="color:var(--ink3)">离线</em>':''}</div>`).join('');

// 浮层：RoleSheet、DevicesPopover、PDF 导出（Shell）、确认框与选剧本（PhaseSheet）、座位接管
function over(){let h='';const x=a=>ic('x','关闭',`data-a="${a}"`);
if(S.seat)h+=`<div class="mk" data-blank="seat"></div><div class="dg"><div class="seat0"><button class="av" data-av="me" aria-label="更换我的头像">${avp(S.av.me)}</button><div class="g"><h2>${R[S.me][0]}</h2><p>《请将我深埋》　${S.me+1} 号座</p></div>${x('seat')}</div><div class="ro0"><b>连在 192.168.1.20</b>${tx('换电脑','data-a="chg"')}</div><div class="ro0"><b>退出这个角色</b><span style="font:500 16px var(--song);color:var(--ink2)">别人可以选它</span>${tx('按住退出','data-hold="out"')}</div></div>`;
if(S.dvo)h+=`<div class="mk" data-blank="dvo"></div><div class="dg dvl"><h2>已连 5 台平板${x('dvo')}</h2>${R.map((r,k)=>`<div class="ro0"><div class="av">${im('脸-'+k)}</div><b>${r[0]}</b>${k===S.me?'<em>本机</em>':''}${k===(S.ad?S.me:3)?'<em>管理员</em>':''}${k===4?'<em class="o">离线</em>':''}</div>`).join('')}</div>`;
if(S.pdf0){const p=S.pdf0,n=PNO[S.me],t={选:['导出角色本',`共 ${n} 页`],生成:['正在生成',`第 ${Math.max(1,Math.round(n*S.pq/100))} / ${n} 页`],好了:['PDF 已生成',`共 ${n} 页`],失败:['生成失败，请重试','文件没有留下']}[p];h+=`<div class="mk" data-blank="pdf0"></div><div class="dg" style="width:640px"><div class="pdf"><div class="m" style="--q:${p==='选'?100:p==='好了'?100:p==='失败'?30:S.pq}%">${im('封-'+S.me)}${im('封-'+S.me)}</div><div><h2>${t[0]}</h2><p style="font:500 18px var(--song);color:var(--ink2)">${t[1]}</p>${p==='选'?`<div style="margin-top:14px">${tx('分享已拆的 '+S.op[S.me]+' 页，含手写批注','style="color:var(--acc)"')}</div>`:''}<div class="bt" style="justify-content:flex-end">${tx(p==='好了'?'关闭':'取消','data-a="pdx"')}<button class="cta" data-a="pdg" ${p==='生成'?'disabled':''}>${p==='好了'?'分享':p==='失败'?'重试':'生成'}</button></div></div></div></div>`}
if(S.ask){const a=CF[S.ask];h+=`<div class="mk" data-blank="ask" style="z-index:64"></div><div class="dg m" style="z-index:65"><h2>${a[0]}</h2><p>${a[1]}</p><div class="bt">${tx('取消','data-a="akx"')}<button class="cta" data-a="akg" aria-label="${a[2]}" style="font-size:${a[2].length>3?18:21}px">${a[2]}</button></div></div>`}
if(S.pks)h+=`<div class="mk" data-blank="pks" style="z-index:64"></div><div class="dg" style="width:${S.v?720:900}px;z-index:65"><h2>选剧本${ic('x','关闭剧本列表','data-a="pkx"')}</h2><div class="pks">${LIB.map(b=>`<button data-a="pkx" aria-label="选择剧本 ${b[0]}，${b[2]} 人"><span class="c0">${cvr(b)}</span>${b[0]}<br><span style="color:var(--ink2);font-size:16px">${cn(b[2])}人</span></button>`).join('')}</div></div>`;
if(S.tk)h+=`<div class="mk" data-blank="tk"></div><div class="dg m"><h2>接管「${R[1][0]}」？</h2><p>原平板离线已超过 45 秒。接管后保留阅读进度，原平板将退出该角色。</p><div class="bt">${tx('取消','data-a="tkx"')}<button class="cta" data-a="tkg" aria-label="确认接管">接管</button></div></div>`;
return h}

const PG=[pick1,read,clue,chat,read,()=>chat(),connect,lobby,wait0,down];PG[3]=()=>chat();
// 「那束光」：原来的导出、头像等入口接到真正的面板
Object.assign(A,{ci(){S.ci=S.ci==='code'?'ip':'code'},cgo(){if(S.ci==='code'&&S.rc.length<4||S.rc==='0000'){S.cs='码不对';S.rc='';return}S.cs='连上了';later(()=>go(S.ad?7:8),900)},chg(){go(6);return 1},dvo(){S.dvo=!S.dvo},seat(){S.seat=!S.seat},tk(){S.tk=true},tkx(){S.tk=false},tkg(){S.tk=false;S.rs='等人'},rsx(){S.rs='选角'},rec(){S.net='重连';later(()=>{S.net='连回';draw();later(()=>{S.net='ok';draw()},1600)},1400)},bn(){S.bn=S.bn==='断了'?'下载':''},hps(){S.hp=''},dchk(){S.ds='下载'},drt(){S.ds='下载'},
pdf(){S.pdf0='选'},pdx(){clr();S.pdf0=''},pdg(){if(S.pdf0==='好了'){S.pdf0='';return}S.pdf0='生成';S.pq=0;(function f(){if(S.pdf0!=='生成')return;S.pq+=6;if(S.pq>=100){S.pdf0='好了'}draw();if(S.pdf0==='生成')later(f,110)})();return 1},
akx(){S.ask=''},akg(){const a=S.ask;S.ask='';S.dr=false;if(a==='切换剧本')S.pks=true;else if(a==='结束本局'){go(7);return 1}else{S.ph=0;S.dk='开局前'}},pkx(){S.pks=false},dkx(){S.dk='中局'},
sqo(){S.sq=S.sq.endsWith('开')?S.sq.replace(/-?开$/,''):S.sq==='已提交'?'已提交开':S.sq+'-开'},qp(){S.sk--},qn(){S.sk++},sqs(){if(S.net!=='断线')S.sq='已提交开'},ga(){S.ga=!S.ga},rsd(){S.st0='等待发送'},pau(){S.pau=!S.pau},rcp(){S.st0='只给你听'},jl(){$('#ch').scrollTo({top:1e6,behavior:'smooth'});return 1},tx0(){S.tip0=''}});
Object.assign(DONE,{lib(){S.ls='已选定';draw();later(()=>go(0),1500)},claim(){S.rs='等人';draw()},out(){S.seat=false;S.rs='退回';go(0)},start(){S.dk='中局';S.ph=0;draw()},end(){S.ask='结束本局';draw()},next(){S.ph=Math.min(PH.length-1,S.ph+1);S.adv=true;S.dk='中局';S.pub.push({f:PH[S.ph]});draw()}});

/* 各页能看的状态 */
const ST={0:['选角','接管','等人','没选上','退回'].map(x=>[x,()=>{S.rs=x;S.me=x==='接管'?1:S.me===1?0:S.me},()=>S.rs===x]),
6:Object.keys(CST).map(x=>[x,()=>{S.cs=x;S.rc=''},()=>S.cs===x]),7:['选本','已选定','空'].map(x=>[x,()=>S.ls=x,()=>S.ls===x]),8:['等','齐了','重连','打开了'].map(x=>[x,()=>S.ws=x,()=>S.ws===x]),9:['下载','空间不够','断开','存好了'].map(x=>[x,()=>S.ds=x,()=>S.ds===x])};
const NET=[['在线',()=>S.net='ok',()=>S.net==='ok'],['断线',()=>S.net='断线',()=>S.net==='断线'],['确认授权',()=>S.net='授权',()=>S.net==='授权'],['下载横幅',()=>S.bn=S.bn==='下载'?'':'下载',()=>S.bn==='下载'],['下载中断',()=>S.bn=S.bn==='断了'?'':'断了',()=>S.bn==='断了'],['主持在说',()=>S.hp=S.hp==='说'?'':'说',()=>S.hp==='说'],['主持在想',()=>S.hp=S.hp==='想'?'':'想',()=>S.hp==='想']];
const CH=[['断线',()=>S.net=S.net==='断线'?'ok':'断线',()=>S.net==='断线'],...['题','暗号','抉择'].map(x=>['答'+x,()=>{S.sq=S.sq.startsWith(x)?'':x;S.sk=0;S.sv={};S.sv2=''},()=>S.sq.startsWith(x)]),['线索画廊',()=>S.ga=!S.ga,()=>S.ga],...['只给你听','语音过期','回执没发出','等待发送','没发出去','识别中'].map(x=>[x,()=>S.st0=S.st0===x?'':x,()=>S.st0===x]),['一句提示',()=>S.tip0=S.tip0?'':'主持人还在回应，等一下再 @',()=>!!S.tip0]];
const DK=['开局前','中局','卡点','纠错'].map(x=>['控场 '+x,()=>{S.dk=x;S.dr=true;S.ad=true},()=>S.dr&&S.dk===x]).concat([['最后一环',()=>{S.ph=PH.length-1;S.dr=true;S.dk='中局'},()=>S.ph===PH.length-1]]);
ST[1]=ST[2]=ST[4]=[...NET,...DK];ST[3]=[...CH,...DK];ST[5]=CH.filter(x=>!/答|画廊/.test(x[0]));
const PN=[['连接',6],['大厅',7],['等待',8],['选角',0],['下载',9],['角色本',1],['线索',2],['手册',4],['对话',3],['私聊',5]];
$('#pick').innerHTML=PN.map(x=>`<button data-c="${x[1]}">${x[0]}</button>`).join('')+'<span class="sp"></span>'+[['v','横',false],['v','竖',true],['ad','管理员',true],['ad','玩家',false],['day','夜',false],['day','日',true]].map(x=>`<button data-t="${x[0]}" data-x="${x[2]}">${x[1]}</button>`).join('')+'<div class="st2" id="st2"></div>';
// 刚成为管理员的提示：App.tsx RootRouter 的 adminNotice（最外层，每一页都会出现；点不到，3.5 秒后消失）
let ad0=S.ad,an0=0;const AN=['成为管理员',()=>{S.ad=true;ad0=false},()=>!!S.an];new Set(Object.values(ST)).forEach(L=>L.push(AN));
const _draw=draw;draw=function(){if(S.ad!==ad0){ad0=S.ad;clearTimeout(an0);S.an=S.ad?1:0;if(S.ad)an0=setTimeout(()=>{S.an=0;draw()},3500)}_draw();if(S.an){P.insertAdjacentHTML('beforeend',`<div class="anx ${S.an>1?'s':''}" role="status" aria-live="polite">你是管理员，由你带大家进入下一环节</div>`);S.an=2}const L=ST[S.c]||[];$('#st2').innerHTML=L.map((x,k)=>`<button data-st="${k}" aria-pressed="${!!x[2]()}">${x[0]}</button>`).join('');const n=$('#pl0 .n');if(n)n.parentNode.scrollTop=n.offsetTop-n.parentNode.clientHeight/2-n.parentNode.offsetTop+20;if(S.c===3&&S.ph<0)S.ph=0;tick()};
const _go=go;go=function(c){Object.assign(S,{seat:false,dvo:false,pdf0:'',ask:'',pks:false,tk:false,ga:false,tip0:''});_go(c)};
let tk0=0;function tick(){clearInterval(tk0);if(S.c===9&&S.ds==='下载')tk0=setInterval(()=>{S.dl+=3;if(S.dl>=100){S.dl=100;S.ds='存好了';draw();S.dl=38}else{const y=$('.n0');if(y){const sy=document.createElement('div');sy.innerHTML=down();$('.dl0').innerHTML=sy.querySelector('.dl0').innerHTML;$$('.stk .m').forEach((e,k)=>e.style.cssText=sy.querySelectorAll('.stk .m')[k].style.cssText)}}},700)}
document.addEventListener('click',e=>{if(performance.now()<mute)return;const d=e.target.closest('button')?.dataset;if(!d)return;if(d.st){ST[S.c][+d.st][1]();draw()}else if(d.lb){S.lb=+d.lb;S.lr=-1;draw()}else if(d.lr){S.lr=S.lr===+d.lr?-1:+d.lr;draw()}else if(d.gb){S.gb=d.gb;draw()}else if(d.so){S.sv.o=+d.so;draw()}});
document.addEventListener('input',e=>{const i=e.target.id,f=q=>{draw();const x=$(q);x.focus();x.setSelectionRange(9,9)};if(i==='rc'){S.rc=e.target.value.replace(/[^0-9]/g,'');f('#rc')}else if(i==='sc'){S.sv2=e.target.value.replace(/[^0-9]/g,'');f('#sc')}else if(i==='sa')S.sv[S.sk]=e.target.value});
// 往回翻时才出现「回到最新」
document.addEventListener('scroll',e=>{if(e.target.id==='ch')P.classList.toggle('up',e.target.scrollHeight-e.target.scrollTop-e.target.clientHeight>120)},true);
// 大厅左右滑换剧本
document.addEventListener('pointerup',e=>{if(g0?.z!=='lib'||S.ls!=='选本')return;const dx=e.clientX-g0.x;if(Math.abs(dx)<46*k0)return;const n=LIB.length;S.lb=(S.lb+(dx<0?1:-1)+n)%n;S.lr=-1;mute=performance.now()+300;draw()});
