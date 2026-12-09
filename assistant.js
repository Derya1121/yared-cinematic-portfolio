/* Public chat client. The Gemini credential exists only in the Supabase Edge Function. */
(function(){
  'use strict';
  var cfg=window.DERYA_CONFIG||{}, base=String(cfg.supabaseUrl||'').replace(/\\/+$/,'');
  var $=function(id){return document.getElementById(id);};
  var panel=$('da-panel'), launcher=$('da-launcher'), close=$('da-close'), form=$('da-form'), input=$('da-input'), send=$('da-send'), messages=$('da-messages'), language=$('da-language');
  if(!panel||!launcher||!form||!input||!messages||!base)return;
  var history=[], busy=false;
  var copy={
    en:{sub:'AI-powered help · Multilingual',welcome:'Hello. I’m the DERYA Capital assistant. Ask me about our services, technology, or how to start a project.',placeholder:'Write your message…',disclaimer:'AI can make mistakes. Do not share passwords or sensitive information.',quick:['Our services','Start a project'],offline:'The assistant is temporarily unavailable. Please try again shortly.',error:'I could not complete that request. Please try again.',thinking:'Thinking…'},
    am:{sub:'በAI የሚደገፍ እገዛ · ብዙ ቋንቋ',welcome:'ሰላም። እኔ የDERYA Capital ረዳት ነኝ። ስለ አገልግሎቶቻችን፣ ቴክኖሎጂ ወይም ፕሮጀክት እንዴት መጀመር እንደሚቻል ይጠይቁኝ።',placeholder:'መልዕክትዎን ይጻፉ…',disclaimer:'AI ስህተት ሊሠራ ይችላል። የይለፍ ቃሎችን ወይም ሚስጥራዊ መረጃ አያጋሩ።',quick:['አገልግሎቶቻችን','ፕሮጀክት ጀምር'],offline:'ረዳቱ ለጊዜው አይገኝም። እባክዎ ቆይተው ይሞክሩ።',error:'ጥያቄዎን ማጠናቀቅ አልቻልኩም። እንደገና ይሞክሩ።',thinking:'በማሰብ ላይ…'},
    ar:{sub:'مساعدة مدعومة بالذكاء الاصطناعي · متعدد اللغات',welcome:'مرحباً. أنا مساعد DERYA Capital. اسألني عن خدماتنا أو التقنية أو كيفية بدء مشروع.',placeholder:'اكتب رسالتك…',disclaimer:'قد يخطئ الذكاء الاصطناعي. لا تشارك كلمات المرور أو المعلومات الحساسة.',quick:['خدماتنا','ابدأ مشروعاً'],offline:'المساعد غير متاح مؤقتاً. يرجى المحاولة لاحقاً.',error:'تعذر إكمال طلبك. حاول مرة أخرى.',thinking:'جارٍ التفكير…'},
    fr:{sub:'Assistance IA · Multilingue',welcome:'Bonjour. Je suis l’assistant DERYA Capital. Posez vos questions sur nos services, la technologie ou le démarrage d’un projet.',placeholder:'Écrivez votre message…',disclaimer:'L’IA peut se tromper. Ne partagez pas de mots de passe ni d’informations sensibles.',quick:['Nos services','Démarrer un projet'],offline:'L’assistant est temporairement indisponible. Réessayez bientôt.',error:'Je n’ai pas pu traiter votre demande. Réessayez.',thinking:'Réflexion…'},
    es:{sub:'Ayuda con IA · Multilingüe',welcome:'Hola. Soy el asistente de DERYA Capital. Pregúntame sobre nuestros servicios, tecnología o cómo iniciar un proyecto.',placeholder:'Escribe tu mensaje…',disclaimer:'La IA puede cometer errores. No compartas contraseñas ni información sensible.',quick:['Servicios','Iniciar un proyecto'],offline:'El asistente no está disponible temporalmente. Inténtalo de nuevo pronto.',error:'No pude completar la solicitud. Inténtalo de nuevo.',thinking:'Pensando…'}
  };
  function ui(){var c=copy[language.value==='auto'?'en':language.value]||copy.en;var sub=document.querySelector('[data-da-subtitle]'),w=document.querySelector('[data-da-welcome]'),d=document.querySelector('[data-da-disclaimer]');if(sub)sub.textContent=c.sub;if(d)d.textContent=c.disclaimer;input.placeholder=c.placeholder;if(w&&history.length===0)w.textContent=c.welcome;var quick=$('da-quick');if(quick){var buttons=quick.querySelectorAll('button');buttons.forEach(function(b,i){if(c.quick[i])b.textContent=c.quick[i];});}messages.dir=language.value==='ar'?'rtl':'auto';}
  function bubble(text,kind){var wrap=document.createElement('div'),p=document.createElement('p');wrap.className='da-message '+(kind==='user'?'da-user-message':'da-assistant-message');p.textContent=text;wrap.appendChild(p);messages.appendChild(wrap);messages.scrollTop=messages.scrollHeight;return wrap;}
  function open(){panel.hidden=false;launcher.setAttribute('aria-expanded','true');setTimeout(function(){input.focus();},30);}
  function shut(){panel.hidden=true;launcher.setAttribute('aria-expanded','false');launcher.focus();}
  launcher.addEventListener('click',function(){panel.hidden?open():shut();});close.addEventListener('click',shut);
  document.addEventListener('keydown',function(e){if(e.key==='Escape'&&!panel.hidden)shut();});
  language.addEventListener('change',ui);
  $('da-quick').addEventListener('click',function(e){var b=e.target.closest('[data-da-prompt]');if(!b||busy)return;input.value=b.getAttribute('data-da-prompt');form.requestSubmit();});
  function submit(message){
    if(busy||!message.trim())return;
    busy=true;send.disabled=true;input.disabled=true;bubble(message,'user');
    var pending=bubble((copy[language.value==='auto'?'en':language.value]||copy.en).thinking,'assistant');pending.classList.add('da-pending');
    var prior=history.slice(-8);
    fetch(base+'/functions/v1/derya-assistant',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({message:message,history:prior,language:language.value})})
      .then(function(r){return r.json().catch(function(){return{};}).then(function(j){if(!r.ok)throw new Error(r.status===503?'offline':'request');return j;});})
      .then(function(j){if(typeof j.reply!=='string'||!j.reply)throw new Error('request');pending.classList.remove('da-pending');pending.querySelector('p').textContent=j.reply;history.push({role:'user',text:message},{role:'model',text:j.reply});if(history.length>10)history=history.slice(-10);messages.scrollTop=messages.scrollHeight;})
      .catch(function(err){pending.remove();var c=copy[language.value==='auto'?'en':language.value]||copy.en;bubble(err.message==='offline'?c.offline:c.error,'assistant');})
      .finally(function(){busy=false;send.disabled=false;input.disabled=false;input.value='';input.focus();});
  }
  form.addEventListener('submit',function(e){e.preventDefault();var message=input.value.trim().slice(0,1200);if(message)submit(message);});
  ui();
  fetch(base+'/functions/v1/derya-assistant?health=1',{method:'GET'}).then(function(r){if(!r.ok)throw new Error('offline');return r.json();}).then(function(j){if(!j.ok||!j.configured){send.disabled=true;input.placeholder=(copy.en.offline);}}).catch(function(){send.disabled=true;input.placeholder=copy.en.offline;});
})();
