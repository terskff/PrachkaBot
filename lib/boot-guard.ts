// ES5 syntax: this must execute even when a browser cannot parse a React chunk.
// Only fixed error categories and hashed JS basenames leave the device.
export const bootGuard = `(function(){
  var done=false,started=Date.now(),timer,events=[],id='xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g,function(c){var r=Math.random()*16|0;return(c==='x'?r:(r&3|8)).toString(16);});
  function record(event,cause,asset){var item={event:event,elapsedMs:Math.min(3600000,Math.max(0,Date.now()-started))};if(cause)item.cause=cause;if(asset)item.asset=asset;if(events.length<12)events.push(item);}
  function category(error){var name=error&&error.name||'',message=error&&error.message||'';if(/fetch.*module|import.*module|module.*script/i.test(message))return 'module_fetch';if(name==='SyntaxError')return 'syntax';if(name==='ReferenceError')return 'reference';if(name==='TypeError')return 'type';if(/network|load failed/i.test(message))return 'network';return 'unknown';}
  function asset(url){try{var value=new URL(url,location.href).pathname.split('/').pop();return /^[a-zA-Z0-9_-]+\\.js$/.test(value)&&value.length<=100?value:undefined;}catch(e){return undefined;}}
  function report(){try{var xhr=new XMLHttpRequest();xhr.open('POST','/api/diagnostics',true);xhr.timeout=3000;xhr.setRequestHeader('Content-Type','application/json');xhr.send(JSON.stringify({version:1,id:id,events:events}));}catch(e){}}
  function error(event){if(done)return;if(event.target&&event.target.tagName==='SCRIPT')record('boot_resource_error','network',asset(event.target.src));else record('boot_script_error',category(event.error),asset(event.filename));}
  function rejection(event){if(!done)record('boot_rejection',category(event.reason));}
  function finish(){done=true;clearTimeout(timer);record('boot_mounted');if(events.length>1)report();var box=document.getElementById('laundry-boot-error');if(box)box.remove();window.removeEventListener('pageshow',check);window.removeEventListener('error',error,true);window.removeEventListener('unhandledrejection',rejection);}
  function check(){if(done||Date.now()-started<15000)return;if(document.getElementById('laundry-boot-error'))return;record('boot_timeout');report();
    var box=document.createElement('div');box.id='laundry-boot-error';box.setAttribute('role','alert');
    box.style.cssText='position:fixed;inset:0;z-index:99999;background:#f5f7fb;color:#172033;padding:32px;display:flex;flex-direction:column;align-items:center;justify-content:center;font:16px system-ui;text-align:center';
    var text=document.createElement('p');text.textContent='Не удалось запустить приложение. Нажмите «Повторить». Если ошибка сохраняется, передайте код администратору.';
    var code=document.createElement('small');code.textContent='Код запуска: '+id;code.style.cssText='margin:16px 0;overflow-wrap:anywhere';
    var button=document.createElement('button');button.textContent='Повторить';button.style.cssText='padding:12px 24px;border-radius:12px;background:#315af1;color:white;border:0;font:inherit';button.onclick=function(){location.reload();};
    box.appendChild(text);box.appendChild(button);box.appendChild(code);document.body.appendChild(box);
  }
  window.addEventListener('error',error,true);window.addEventListener('unhandledrejection',rejection);window.addEventListener('laundry:mounted',finish,{once:true});window.addEventListener('pageshow',check);timer=setTimeout(check,15000);
})();`;
