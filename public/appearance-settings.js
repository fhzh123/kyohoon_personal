(()=>{
 'use strict';const app=document.querySelector('#background-controls');if(!app)return;const $=s=>app.querySelector(s),esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 let saved,draft,editable=false,guest=false,expired=false,dirty=false,busy=false;
 const loginUrl=()=>'/login?next='+encodeURIComponent('/settings'+location.search+'#background');
 async function api(url,method='GET',body){const r=await fetch(url,{method,credentials:'same-origin',headers:body?{'Content-Type':'application/json'}:{},...(body?{body:JSON.stringify(body)}:{})}),v=await r.json().catch(()=>({error:'서버 응답을 확인해 주세요.'}));if(!r.ok)throw Object.assign(Error(v.error||'요청에 실패했습니다.'),{status:r.status});return v;}
 function status(message,error=false){const n=$('[data-bg-status]');if(n){n.textContent=message;n.classList.toggle('error',error);}}
 function speedLabel(speed){return speed===0?'정지':speed<=25?'아주 느리게':speed<=50?'느리게':speed<=75?'조금 빠르게':'빠르게';}
 function preview(){window.AtlasBackground?.set(draft,{draft:true});dirty=true;status('미리보는 중입니다. 저장하면 사이트 전체에 적용됩니다.');}
 // A guest sees the real controls; touching one asks them to log in instead of doing nothing.
 function lock(){return guest?'aria-disabled="true" data-locked':!editable?'disabled':'';}
 function render(){
  app.innerHTML='<div class="settings-section-title"><h2>배경</h2><p>라이트와 다크 모드에 사용할 이미지를 따로 설정합니다.<br>저장한 배경은 사이트 전체에 표시됩니다.</p></div>'+(guest?'<div class="background-access background-guest"><p>'+(expired?'로그인이 만료되었습니다. 지금 설정은 보기만 할 수 있고, 다시 로그인하면 바꿀 수 있습니다.':'로그인하지 않아 지금 설정을 보기만 할 수 있습니다. 바꾸려면 로그인해 주세요.')+'</p><a class="paper-btn" href="'+esc(loginUrl())+'">로그인</a></div>':!editable?'<p class="background-access">읽기 전용 계정은 배경을 변경할 수 없습니다.</p>':'')+
  '<div class="background-grid">'+['light','dark'].map(mode=>'<div class="background-choice"><div class="background-preview bg-preview-'+mode+'">'+(draft.urls[mode]?'<img src="'+esc(draft.urls[mode])+'" alt="'+(mode==='light'?'라이트':'다크')+' 모드 배경" decoding="async">':'<span>기본 배경</span>')+'</div><h3>'+(mode==='light'?'라이트 모드':'다크 모드')+'</h3><div class="paper-actions"><label class="paper-btn" '+(!editable?'aria-disabled="true"':'')+' '+(guest?'data-locked':'')+' for="background-'+mode+'">이미지 선택</label><input id="background-'+mode+'" data-bg-file="'+mode+'" type="file" accept="image/png,image/jpeg,image/webp" hidden '+(!editable?'disabled':'')+'><button type="button" class="paper-btn quiet" data-bg-reset="'+mode+'" '+lock()+'>기본 배경</button></div></div>').join('')+'</div><p class="paper-subtle">PNG, JPG, WebP / 최대 15 MB. 방문자에게도 보이는 배경 이미지입니다.</p>'+
  '<div class="background-speed"><div><label for="background-speed">움직임 속도</label><output id="background-speed-value" for="background-speed">'+speedLabel(draft.config.speed)+' ('+draft.config.speed+')</output></div><input id="background-speed" type="range" min="0" max="100" step="5" value="'+draft.config.speed+'" '+lock()+'><div class="background-speed-labels"><span>정지</span><span>아주 느리게</span><span>빠르게</span></div><p class="paper-subtle">기기의 ‘동작 줄이기’가 켜져 있으면 움직임을 멈춥니다.</p></div><div class="background-save"><p class="paper-subtle" data-bg-status role="status">'+(dirty?'저장하지 않은 변경':'')+'</p><button type="button" class="paper-btn primary" data-bg-save '+lock()+'>배경 저장</button></div>';
 }
 function setBusy(value){busy=value;for(const n of app.querySelectorAll('input,button'))n.disabled=value||(!editable&&!(guest&&n.matches('[data-locked]')));for(const n of app.querySelectorAll('label[for^=background-]'))n.setAttribute('aria-disabled',String(value||!editable));}
 function askLogin(){const dialog=document.querySelector('#settings-login-dialog');if(dialog?.showModal&&!dialog.open){dialog.querySelector('[data-access-login]').href=loginUrl();dialog.showModal();dialog.querySelector('[data-access-login]').focus();}else status(expired?'로그인이 만료되었습니다. 다시 로그인하면 바꿀 수 있습니다.':'로그인하면 배경을 바꿀 수 있습니다.',true);}
 const locked=e=>guest&&e.target.closest?.('[data-locked]');
 // Press events are only stopped; the dialog opens on the click, so the same click cannot land on its backdrop and close it.
 for(const type of ['pointerdown','mousedown','touchstart','click'])app.addEventListener(type,e=>{if(!locked(e))return;e.preventDefault();e.stopPropagation();if(type==='click')askLogin();},{capture:true,passive:false});
 app.addEventListener('keydown',e=>{if(!locked(e)||['Tab','Shift','Escape'].includes(e.key))return;if(e.target.type==='range'||e.key==='Enter'||e.key===' '){e.preventDefault();askLogin();}},true);
 app.addEventListener('input',e=>{if(locked(e)){e.target.value=String(saved.config.speed);askLogin();}},true);
 document.querySelector('#settings-login-dialog')?.addEventListener('click',e=>{const d=e.currentTarget;if(e.target===d||e.target.closest('[data-login-dialog-close]'))d.close();});
 app.addEventListener('input',e=>{if(!editable||busy||e.target.id!=='background-speed')return;draft.config.speed=Number(e.target.value);$('#background-speed-value').textContent=speedLabel(draft.config.speed)+' ('+draft.config.speed+')';preview();});
 app.addEventListener('change',async e=>{const mode=e.target.dataset.bgFile,file=e.target.files?.[0];if(!mode||!file||busy||!editable)return;
  try{if(!['image/png','image/jpeg','image/webp'].includes(file.type)||file.size>15000000||file.size<12)throw Error('PNG, JPG, WebP 이미지를 15 MB까지 올릴 수 있습니다.');setBusy(true);status('이미지를 업로드하고 있습니다.');const ticket=await api('/api/settings/appearance/upload','POST',{type:file.type,size:file.size});let result;
   if(ticket.local){const base64=await new Promise((resolve,reject)=>{const r=new FileReader();r.onload=()=>resolve(String(r.result).split(',')[1]);r.onerror=()=>reject(Error('이미지를 읽지 못했습니다.'));r.readAsDataURL(file);});result=await api('/api/settings/appearance/file','POST',{type:file.type,base64});}
   else{const r=await fetch(ticket.uploadUrl,{method:'PUT',credentials:'omit',headers:{'Content-Type':file.type,'x-upsert':'false'},body:file});if(!r.ok)throw Error('이미지 업로드에 실패했습니다. 다시 선택해 주세요.');result=await api('/api/settings/appearance/complete','POST',{path:ticket.path});}
   draft.config.images[mode]=result.image.path;draft.urls[mode]=result.image.url;preview();render();status('이미지를 미리보고 있습니다. 배경 저장을 누르면 적용됩니다.');
  }catch(error){status(error.message,true);}finally{setBusy(false);e.target.value='';}
 });
 app.addEventListener('click',async e=>{const n=e.target.closest('[data-bg-reset],[data-bg-save]');if(!n||!editable||busy)return;
  if(n.dataset.bgReset){const mode=n.dataset.bgReset;draft.config.images[mode]=null;draft.urls[mode]=null;preview();render();return;}
  try{setBusy(true);status('배경 설정을 저장하고 있습니다.');saved=await api('/api/settings/appearance','PUT',{config:draft.config,expectedRevision:saved.revision});draft=JSON.parse(JSON.stringify(saved));dirty=false;window.AtlasBackground?.set(saved,{persist:true});render();status('배경을 저장했습니다.');}catch(error){status(error.message,true);}finally{setBusy(false);}
 });
 window.addEventListener('beforeunload',e=>{if(dirty||busy){e.preventDefault();e.returnValue='';}});
 async function showAsGuest(){guest=true;editable=false;try{saved={...await api('/api/appearance'),role:'guest'};}catch(error){app.innerHTML='<p class="paper-subtle" role="alert">'+esc(error.message)+'</p>';return;}draft=JSON.parse(JSON.stringify(saved));render();}
 (async()=>{if(app.dataset.authenticated==='false')return showAsGuest();try{saved=await api('/api/settings/appearance');editable=saved.role==='editor';}catch(error){if(error.status!==401){app.innerHTML='<p class="paper-subtle" role="alert">'+esc(error.message)+'</p>';return;}expired=true;window.SettingsAccess?.markExpired?.();return showAsGuest();}draft=JSON.parse(JSON.stringify(saved));render();})();
})();
