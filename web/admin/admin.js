(() => {
  "use strict";
  const $ = id => document.getElementById(id);
  const tg = window.Telegram?.WebApp;
  const state = {users:[],pending:[],invites:[],tab:"pending",section:"overview",role:"",actorId:null,
    pages:{users:1,pending:1},requests:{users:0,pending:0,assignments:0}};
  let actionCenterRequest=0;
  const actionPriority={pending:null,reviews:null,finance:null,financePending:null,financeConfirmed:null};
  function updateActionPriority(){
    const tasks=[
      {kind:"finance",count:actionPriority.financeConfirmed,
       title:"Проверьте подтверждённые выплаты",
       detail:"Подтверждённые заявки ожидают фактического платежа. Отмечайте выплату только после его совершения."},
      {kind:"finance",count:actionPriority.financePending,
       title:"Рассмотрите заявки на вывод",
       detail:"Проверьте новые заявки, прежде чем подтверждать или отклонять их."},
      {kind:"reviews",count:actionPriority.reviews,
       title:"Проверьте результаты по офферам",
       detail:"Ожидают решения отчёты и запросы участников. Подтверждение вручную не начисляет деньги."},
      {kind:"pending",count:actionPriority.pending,
       title:"Рассмотрите регистрации",
       detail:"Новые участники ожидают решения о доступе."}
    ];
    for(const kind of ["pending","reviews","finance"]){
      const indicator=$("admin-action-"+kind+"-priority");
      const amount=actionPriority[kind];
      indicator.textContent=amount===null?"Нет данных":amount>0?"Требует внимания":"Нет новых задач";
      indicator.dataset.state=amount===null?"unknown":amount>0?"attention":"clear";
    }
    const next=tasks.find(task=>task.count!==null&&task.count>0);
    const unknown=Object.values(actionPriority).some(value=>value===null);
    const heading=$("admin-priority-title"),description=$("admin-priority-description");
    const button=$("admin-priority-action");
    if(next){
      heading.textContent=next.title;
      description.textContent=next.detail;
      button.textContent="Перейти к задаче →";
      button.dataset.targetTab=next.kind==="pending"?"pending":next.kind==="reviews"?"offer_reviews":"finance";
      button.hidden=false;
    }else{
      heading.textContent=unknown?"Не все очереди доступны":"Срочных задач в очередях нет";
      description.textContent=unknown?
        "Часть данных не удалось проверить. Откройте соответствующий список или обновите задачи.":
        "По текущим данным все проверяемые очереди пусты.";
      button.hidden=true;delete button.dataset.targetTab;
    }
  }
  let participantRequestId = 0;
  const roles = {owner:"Владелец",admin:"Администратор",staff:"Сотрудник",referrer:"Реферер",lead:"Участник",blogger:"Блогер",manager:"Менеджер"};
  function canOperate(){return ["owner","admin","staff"].includes(state.role);}
  const statuses = {pending:"Ожидает",active:"Активен",approved:"Подтверждён",rejected:"Отклонён",blocked:"Заблокирован"};
  const manualStages={assigned:"Назначено",in_progress:"В работе",submitted:"На проверке",completed:"Завершено",rejected:"Отклонено"};
  const applicationStageLabels={applied:"Заявка отправлена",meeting_scheduled:"Назначена встреча",picked_up:"Продукт получен",target_done:"Целевое действие выполнено",credited:"Подтверждено CRM",paid:"Выплата отмечена CRM"};
  const leadStageOptions={
    application_sent:"Отправил заявку",meeting_scheduled:"Назначена встреча",
    product_received:"Продукт получен",account_opened:"Счёт открыт",loan_issued:"Займ получен"
  };
  function defaultLeadStages(category){
    const kind=String(category||"").toLowerCase().replaceAll("ё","е");
    if(kind.includes("мфо")||kind.includes("микрозайм")||kind.includes("микрокредит"))return ["application_sent","loan_issued"];
    if(kind.includes("бизнес")||kind.includes("рко")||kind.includes("расчетн"))return ["application_sent","meeting_scheduled","product_received"];
    if(kind.includes("карт"))return ["application_sent","meeting_scheduled","product_received"];
    return ["application_sent","product_received"];
  }
  function offerLogoUrl(offer){
    const url=offer?.logo_url;
    return typeof url==="string" && /^\/partners\/api\/offer-logo\/[a-f0-9]{64}$/.test(url)?url:"";
  }
  function attachOfferLogo(card,offer){
    const url=offerLogoUrl(offer);
    if(!url)return;
    const img=make("img",undefined,"offer-logo-watermark");
    img.alt="";img.loading="lazy";img.decoding="async";img.src=url;
    img.setAttribute("aria-hidden","true");card.prepend(img);card.classList.add("has-offer-logo");
  }
  function initData() {
    if (tg?.initData) return tg.initData;
    for (const part of [location.hash.slice(1),location.search.slice(1)]) {
      const data=new URLSearchParams(part).get("tgWebAppData");
      if(data) return data;
    }
    return "";
  }
  async function api(path, payload={}) {
    const response=await fetch("/partners/api"+path,{method:"POST",cache:"no-store",credentials:"same-origin",headers:{"Content-Type":"application/json"},body:JSON.stringify({initData:initData(),...payload})});
    const result=await response.json().catch(()=>({}));
    if(!response.ok) throw new Error(result.error || result.message || "Сервер вернул код "+response.status);
    return result;
  }
  function show(id,value){$(id).hidden=!value;}
  const toastTimers=new Map();
  function toast(id,message){
    const element=$(id);if(!element)return;
    const modal=[...document.querySelectorAll("dialog[open]")].at(-1);
    (modal||document.body).append(element);
    clearTimeout(toastTimers.get(id));
    element.classList.remove("toast-visible");
    element.textContent=message||"";
    if(!message){element.hidden=true;return;}
    element.hidden=false;
    requestAnimationFrame(()=>requestAnimationFrame(()=>element.classList.add("toast-visible")));
    toastTimers.set(id,setTimeout(()=>{
      element.classList.remove("toast-visible");
      toastTimers.set(id,setTimeout(()=>{element.hidden=true;},380));
    },message?4000:0));
  }
  function error(message){toast("admin-error",message);}
  function notice(message){toast("admin-notice",message);}
  function number(value){return value!==null && value!==undefined && Number.isFinite(Number(value))?new Intl.NumberFormat("ru-RU").format(Number(value)):"—";}
  function personName(user){return [user.first_name,user.last_name].filter(Boolean).join(" ") || user.name || (user.username ? "@"+user.username : "Без имени");}
  function telegramName(username,id){return typeof username==="string" && username.trim()?"@"+username.trim().replace(/^@/,""):(id?"Username не указан":"—");}
  const actionNames={manual_offer_save:"Оффер сохранён",manual_offer_delete:"Оффер удалён из каталога",
    manual_assignment:"Назначение оффера изменено",assign:"Роль или менеджер изменены",
    invite_referral:"Создано реферальное приглашение",invite_agency:"Создано приглашение",
    invite_blogger:"Создано приглашение блогера",invite_revoke:"Приглашение отозвано",
    register:"Участник зарегистрирован",mvp_registration:"Отправлена заявка на регистрацию",
    decision_approve:"Регистрация одобрена",decision_reject:"Заявка отклонена",decision_block:"Участник заблокирован",
    attribution_correction:"Источник участника исправлен",owner_bootstrap:"Владелец зарегистрирован",owner_restore:"Доступ владельца восстановлен"};
  function auditTitle(event){return actionNames[event.action]||({offer:'Оффер',registration:'Регистрация'}[event.action]||"Системное действие");}
  function auditDetails(event){
    const raw=String(event.details||event.reason||"");
    if(event.action==="assign"){
      const role=raw.match(/(?:^|;)role=([^;]+)/)?.[1];
      return role?"Новая роль: "+(roles[role]||role):"Изменены права доступа";
    }
    if(event.action==="manual_offer_save"||event.action==="manual_offer_delete")return "Изменение каталога предложений";
    if(event.action?.startsWith("invite_"))return "Действие с приглашением";
    if(event.action==="manual_assignment")return "Обновлено назначение и его статус";
    if(event.action?.startsWith("decision_"))return raw||"Решение принято администратором";
    if(/(?:telegram_id|offer_id|user_id|blogger_uuid|code_sha256|^manual_|^[0-9]{8,})/i.test(raw))return "Технические реквизиты скрыты; детали доступны в профильных разделах";
    return raw.replace(/\b(?:None|null)\b/g,"не назначен").slice(0,240);
  }
  function auditDate(value){const seconds=Number(value);return Number.isFinite(seconds)&&seconds>0?new Date(seconds*1000).toLocaleString("ru-RU",{dateStyle:"medium",timeStyle:"short"}):"Дата неизвестна";}
  function auditCard(event){
    const item=make("article",undefined,"audit-entry audit-human-entry");
    const top=make("div",undefined,"audit-human-heading");top.append(make("strong",auditTitle(event)),make("time",auditDate(event.created_at||event.timestamp)));
    const people=make("p",undefined,"audit-human-people");people.textContent="Автор: "+(event.actor_name||"Участник без username")+(event.target_name?" · Участник: "+event.target_name:"");
    item.append(top,people);const details=auditDetails(event);if(details)item.append(make("p",details,"audit-human-detail"));return item;
  }
  function roleOf(user){return user.role || "lead";}
  function statusOf(user){return user.status || "pending";}
  function make(tag,content,className) {
    const el=document.createElement(tag);
    if (content!==undefined && content!==null) el.textContent=String(content);
    if (className) el.className=className;
    return el;
  }
  const reviewLabels={pending:"На рассмотрении",reported:"Отчёт получен",approved:"Подтверждено менеджером",rejected:"Отклонено менеджером"};
  const withdrawalLabels={pending:"На рассмотрении",confirmed:"Подтверждена, ожидает платежа",rejected:"Отклонена",paid:"Выплачена"};
  const crmPayoutLabels={confirmed:"Вознаграждение подтверждено CRM",paid:"Оплата отмечена в CRM",rejected:"Отклонено CRM"};
  function statusMark(source,code,label){
    const group=make("span",undefined,"status-source");
    group.dataset.source=source;
    group.dataset.status=code||"unknown";
    const names={offer:"Оффер",review:"Проверка",crm:"CRM",withdrawal:"Вывод средств",
      ledger:"Финансовый реестр",audit:"Журнал системы"};
    group.append(make("span",names[source]||"Статус","status-source-name"),
      make("strong",label||"Статус не указан","status-source-value"));
    return group;
  }
  function action(label,fn,variant="ghost"){
    const button=make("button",label,"btn "+variant);button.type="button";
    let running=false;
    button.addEventListener("click",async()=>{
      if(running||button.disabled)return;
      running=true;error("");notice("");
      const group=button.closest(".admin-offer-event-actions,.admin-assignment-actions");
      const siblings=group?[...group.querySelectorAll("button")]:[button];
      const prior=siblings.map(element=>element.disabled);
      siblings.forEach(element=>element.disabled=true);
      button.setAttribute("aria-busy","true");
      button.textContent="Обрабатываем…";
      try{await fn();}catch(e){error(e.message);}
      finally{
        button.textContent=label;
        button.removeAttribute("aria-busy");
        siblings.forEach((element,index)=>element.disabled=prior[index]);
        running=false;
      }
    });
    return button;
  }
  function detailLine(root,label,value){const p=make("p");p.append(make("strong",label+": "),make("span",value===null || value===undefined || value===""?"—":value));root.append(p);}
  function detailRows(root,title,items,fields){root.append(make("h3",title));if(!items?.length){root.append(make("p","Нет данных","muted"));return;}items.forEach(item=>{const card=make("div",undefined,"participant-detail-item");fields.forEach(([label,key])=>detailLine(card,label,item[key]));root.append(card);});}
  function eventDate(value){
    const seconds=Number(value);
    if(!Number.isSafeInteger(seconds)||seconds<=0)return null;
    const date=new Date(seconds*1000);
    return Number.isNaN(date.getTime())?null:date;
  }
  function datedMilestone(label,value,detail){
    const entry=make("li",undefined,"admin-offer-progress-event");
    entry.append(make("strong",label));
    const date=eventDate(value),stamp=make("time",date?date.toLocaleString("ru-RU",{dateStyle:"medium",timeStyle:"short"}):"Время не указано");
    if(date)stamp.dateTime=date.toISOString();
    entry.append(stamp);
    if(detail)entry.append(make("p",detail));
    return entry;
  }
  async function previewParticipantEvidence(event){
    const file=await api("/admin/mvp/evidence",{event_id:event.id});
    if(typeof file.data!=="string")throw new Error("Файл подтверждения недоступен");
    const bytes=Uint8Array.from(atob(file.data),character=>character.charCodeAt(0));
    const mime=/^(?:image\/(?:png|jpeg|webp|gif)|application\/pdf)$/.test(file.mime)?file.mime:"application/octet-stream";
    const url=URL.createObjectURL(new Blob([bytes],{type:mime}));
    const preview=make("dialog");preview.className="admin-offer-evidence-dialog";
    const toolbar=make("div",undefined,"admin-dialog-toolbar");
    const title=make("strong",file.name||"Подтверждение");
    const close=make("button","Закрыть","btn ghost");close.type="button";
    close.addEventListener("click",()=>preview.close());
    toolbar.append(title,close);preview.append(toolbar);
    if(mime.startsWith("image/")){
      const img=make("img");img.alt="Файл подтверждения участника";img.src=url;preview.append(img);
    }else preview.append(make("p","Для PDF и других форматов доступно безопасное скачивание без исполнения содержимого внутри панели.","muted"));
    const download=make("a","Скачать файл","btn primary");
    download.href=url;download.download=file.name||"evidence.bin";preview.append(download);
    document.body.append(preview);
    preview.addEventListener("close",()=>{URL.revokeObjectURL(url);preview.remove();},{once:true});
    preview.showModal();
  }
  function participantOfferProgress(data,person,refresh){
    const manual=Array.isArray(data.manual?.offers)?data.manual.offers:[];
    const crm=Array.isArray(data.offers)?data.offers:[];
    const events=Array.isArray(data.offer_events)?data.offer_events:[];
    const reports=Array.isArray(data.reports)?data.reports:[];
    const offers=new Map();
    for(const offer of crm){
      const key=String(offer.id||offer.offer_id||"");
      if(key)offers.set(key,{...offer,crm:true});
    }
    for(const offer of manual){
      const key=String(offer.id||offer.offer_id||"");
      if(key)offers.set(key,{...offers.get(key),...offer,manual:true});
    }
    for(const event of events){
      const key=String(event.offer_id||"");
      if(key&&!offers.has(key))offers.set(key,{id:key,name:"Оффер из истории"});
    }
    const section=make("section",undefined,"panel admin-participant-offers");
    section.append(make("span","ИСТОРИЯ ЭТАПОВ","section-kicker"),make("h3","Офферы участника"));
    if(!offers.size){section.append(make("p","Назначенных офферов и событий пока нет.","muted"));return section;}
    const list=make("div",undefined,"admin-participant-offer-list");
    const detail=make("div",undefined,"admin-participant-offer-detail");
    detail.setAttribute("aria-live","polite");
    const controls=new Map();
    const render=key=>{
      const offer=offers.get(key);
      for(const [id,button] of controls)button.setAttribute("aria-pressed",String(id===key));
      detail.replaceChildren();
      detail.append(make("h4",offer.name||"Оффер"));
      if(offer.target_action)detail.append(make("p","Целевое действие: "+offer.target_action,"muted"));
      if(offer.stage)detail.append(statusMark("offer",offer.stage,manualStages[offer.stage]||"Неизвестная стадия"));
      const milestones=[];
      const add=(at,label,description)=>{
        milestones.push({at:eventDate(at)?.getTime()||0,label,description});
      };
      if(offer.manual){
        add(offer.assigned_at||offer.created_at||offer.updated_at,"Оффер назначен","");
        if(offer.status_updated_at)add(offer.status_updated_at,
          "Текущая стадия: "+(manualStages[offer.stage]||offer.stage||"—"),offer.note||"");
      }
      for(const event of events.filter(row=>String(row.offer_id)===key)){
        const step=event.kind==="mfo_request"?"Запрос доступа к МФО":
          (leadStageOptions[event.lead_stage]||event.lead_stage||"Отчёт по этапу");
        add(event.created_at,step+(event.review_status==="reported"?" · зафиксировано":" · отправлено на проверку"),
          "Решение: "+(reviewLabels[event.review_status]||"Статус не указан"));
        if(event.reviewed_at&&event.review_status!=="pending")
          add(event.reviewed_at,"Решение менеджера: "+(reviewLabels[event.review_status]||event.review_status),
            event.review_note||"");
      }
      for(const report of reports.filter(row=>String(row.offer_id)===key))
        add(report.created_at,"Отчёт участника для CRM",report.note||report.action||"");
      for(const row of data.status?.applications||[])
        if(String(row.offer_id)===key)add(data.status_updated_at,
          "Снимок CRM: "+(applicationStageLabels[row.stage]||"Стадия заявки"),"Дата события CRM не предоставлена");
      milestones.sort((a,b)=>a.at-b.at);
      const timeline=make("ol",undefined,"admin-offer-progress-list");
      if(!milestones.length)detail.append(make("p","История этапов пока отсутствует.","muted"));
      for(const point of milestones){
        const item=datedMilestone(point.label,point.at?point.at/1000:null,point.description);
        timeline.append(item);
      }
      detail.append(timeline);
    };
    for(const [key,offer] of offers){
      const button=make("button",undefined,"admin-participant-offer-choice");
      button.type="button";button.setAttribute("aria-pressed","false");
      button.append(make("strong",offer.name||"Оффер"));
      button.append(make("span",manualStages[offer.stage]||"История оффера"));
      button.addEventListener("click",()=>render(key));
      controls.set(key,button);list.append(button);
    }
    section.append(list,detail);
    render(offers.keys().next().value);
    return section;
  }
  function participantTimeline(data){
    const section=make("section",undefined,"panel admin-participant-timeline");
    section.append(make("span","ИСТОРИЯ УЧАСТНИКА","section-kicker"),
      make("h3","Хронология событий"));
    section.append(make("p","Ручные действия, проверки, CRM и финансовый реестр — независимые источники. Дата CRM относится к снимку данных, а не к каждой операции.","muted"));
    const timeline=[];
    const time=value=>{
      const seconds=Number(value);
      return Number.isSafeInteger(seconds)&&seconds>0&&seconds<8640000000000?seconds:null;
    };
    const add=(source,code,label,details,at,kind="event")=>{
      timeline.push({source,code,label,details:String(details||""),at:time(at),kind});
    };
    const offerNames=new Map([...(data.manual?.offers||[]),...(data.offers||[])].map(offer=>[offer.id||offer.offer_id,offer.name]).filter(([id,name])=>id&&name));
    const offerLabel=id=>offerNames.get(id)||"Оффер (название не получено)";
    for(const offer of data.manual?.offers||[]){
      add("offer",offer.stage,manualStages[offer.stage]||"Неизвестная стадия",
        offer.name||"Оффер",offer.status_updated_at);
    }
    for(const event of data.offer_events||[]){
      const offer=offerLabel(event.offer_id);
      const subject=event.kind==="mfo_request"?"Запрос доступа МФО":"Отчёт по этапу";
      const decision=reviewLabels[event.review_status]||"Неизвестное решение";
      add("review",event.review_status,subject+": "+decision,
        offer+(event.lead_stage?" · "+(leadStageOptions[event.lead_stage]||event.lead_stage):""),
        event.created_at);
      if(event.reviewed_at&&event.review_status!=="pending"){
        add("review",event.review_status,"Решение менеджера: "+decision,
          offer+(event.review_note?" · "+event.review_note:""),event.reviewed_at);
      }
    }
    for(const report of data.reports||[]){
      add("crm","report","Отчёт участника для CRM",
        offerLabel(report.offer_id)+" · отправлен отчёт",report.created_at);
    }
    for(const event of data.audit||[]){
      add("audit",event.action,auditTitle(event),
        (event.actor_name?"Автор: "+event.actor_name+" · ":"")+auditDetails(event),event.created_at);
    }
    const crmAt=data.status_updated_at;
    for(const application of data.status?.applications||[]){
      add("crm",application.stage,"Стадия заявки по снимку CRM",
        offerLabel(application.offer_id)+" · "+String(applicationStageLabels[application.stage]||"Статус CRM обновлён"),
        crmAt,"snapshot");
    }
    for(const payout of data.status?.lead_payouts||[]){
      add("crm",payout.reversed?"reversed":payout.status,
        "Вознаграждение по снимку CRM",
        offerLabel(payout.offer_id)+" · "+String(crmPayoutLabels[payout.status]||"Отметка CRM")+
        (payout.reversed?" · отменено":"")+" · сумма CRM: "+String(payout.amount??"—"),
        crmAt,"snapshot");
    }
    for(const accrual of data.finance?.accruals||[]){
      add("ledger","accrued","Подтверждённое начисление",
        number(accrual.amount_rub)+" ₽ · "+offerLabel(accrual.offer_id),
        accrual.created_at);
    }
    for(const withdrawal of data.finance?.withdrawals||[]){
      const label=withdrawalLabels[withdrawal.status]||"Неизвестный статус";
      add("withdrawal",withdrawal.status,"Заявка на вывод: "+label,
        number(withdrawal.amount_rub)+" ₽",withdrawal.updated_at||withdrawal.created_at);
    }
    timeline.sort((a,b)=>(b.at||0)-(a.at||0));
    const entries=make("div",undefined,"admin-participant-timeline-list");
    const limit=100;
    if(!timeline.length)entries.append(make("p","Событий пока нет.","muted"));
    for(const event of timeline.slice(0,limit)){
      const item=make("article",undefined,"admin-participant-timeline-item");
      item.append(statusMark(event.source,event.code,event.label));
      const date=make("time",event.at?
        new Date(event.at*1000).toLocaleString("ru-RU",{dateStyle:"medium",timeStyle:"short"}):
        "Дата не указана","admin-timeline-date");
      if(event.at)date.dateTime=new Date(event.at*1000).toISOString();
      if(event.kind==="snapshot")date.textContent="Снимок CRM: "+date.textContent;
      item.append(date);
      if(event.details)item.append(make("p",event.details));
      entries.append(item);
    }
    section.append(entries);
    if(timeline.length>limit)section.append(make("p",
      "Показаны последние 100 записей из "+timeline.length+" собранных событий. Источники также ограничивают объём истории.","muted"));
    else section.append(make("p","История объединена из доступных записей; отдельные источники ограничены последними 100 событиями.","muted"));
    return section;
  }
  function adminLeadFinance(content,data){
    if(!data.statistics || !data.finance)return;
    const section=make("section",undefined,"panel admin-lead-finance");
    section.append(make("span","ФИНАНСЫ УЧАСТНИКА","section-kicker"),make("h3","Финансовая сводка"));
    const potential=data.statistics.potential||{};
    const verified=data.finance.balances||{};
    function amounts(title,source,items){
      section.append(make("h4",title,"admin-lead-finance-label"));
      const grid=make("div",undefined,"admin-lead-finance-grid");
      for(const [name,key] of items){
        const item=make("div",undefined,"admin-lead-finance-cell");
        item.append(make("span",name),make("strong",source[key]==null?"—":number(source[key])+" ₽"));
        grid.append(item);
      }
      section.append(grid);
    }
    amounts("Предварительные суммы — не баланс",potential,[
      ["Не начато","not_started_rub"],["В работе / на проверке","in_work_rub"],
      ["Холд: завершено вручную","hold_rub"]]);
    amounts("Подтверждённый финансовый учёт",verified,[
      ["Начислено","accrued_rub"],["Доступно к выводу","available_rub"],
      ["Зарезервировано под вывод","reserved_rub"],["Фактически выплачено","paid_rub"]]);
    section.append(make("p","Холд — потенциальная ставка завершённых офферов до финансового подтверждения. Резерв — уже начисленные деньги по заявкам на вывод. Выплачено учитывается только после отметки фактического платежа.","muted"));
    const available=Number(verified.available_rub);
    if(canOperate() && Number.isSafeInteger(available) && available>0){
      const settlement=make("form",undefined,"admin-finance-credit-inline admin-finance-manual-settlement");
      settlement.append(make("h4","Отметить выполненный перевод","admin-lead-finance-label"),
        make("p","После личного согласования и реального перевода внесите сумму и уникальный ID операции. Сумма будет списана из доступного баланса один раз; зарезервированные выплаты учитываются отдельно.","muted"));
      const amountLabel=make("label","Выплачено, ₽");
      const amount=make("input");amount.type="number";amount.required=true;amount.step="1";
      amount.min="1";amount.max=String(available);amount.inputMode="numeric";
      amount.setAttribute("aria-label","Сумма выполненного перевода");amountLabel.append(amount);
      const refLabel=make("label","Уникальный ID банковской операции");
      const reference=make("input");reference.type="text";reference.required=true;reference.maxLength=120;
      reference.placeholder="Номер или ID фактического перевода";
      reference.setAttribute("aria-label","Идентификатор выполненного перевода");refLabel.append(reference);
      const submit=make("button","Зафиксировать выплату","btn primary");submit.type="submit";
      settlement.append(amountLabel,refLabel,submit);
      settlement.addEventListener("submit",async event=>{
        event.preventDefault();if(submit.disabled)return;
        const value=Number(amount.value),paymentReference=reference.value.trim();
        if(!Number.isSafeInteger(value)||value<1||value>available){error("Сумма превышает доступный баланс или указана некорректно.");return;}
        if(!/^[A-Za-z0-9][A-Za-z0-9._:/-]{3,119}$/.test(paymentReference)){
          error("Укажите уникальный ID операции: 4–120 символов, латиница, цифры и . _ : / -.");return;
        }
        if(!window.confirm("Перевод "+number(value)+" ₽ участнику действительно выполнен? Эта отметка уменьшит доступный баланс."))return;
        submit.disabled=true;
        try{
          const result=await api("/admin/finance/pay",{user_id:Number(data.user.id),amount_rub:value,payment_reference:paymentReference});
          notice(result.changed===false?"Операция уже была учтена. Повторного списания нет.":"Фактическая выплата учтена в финансовом реестре.");
          await openParticipant(data.user);
        }catch(e){error(e.message);}finally{submit.disabled=false;}
      });
      section.append(settlement);
    }
    const withdrawals=data.finance.withdrawals||[];
    section.append(make("h4","Заявки на вывод","admin-lead-finance-label"));
    if(!withdrawals.length)section.append(make("p","Заявок на вывод пока нет.","muted"));
    else for(const row of withdrawals){
      const item=make("div",undefined,"admin-lead-finance-withdrawal");
      item.append(make("strong",number(row.amount_rub)+" ₽"),
        statusMark("withdrawal",row.status,withdrawalLabels[row.status]||"Неизвестный статус"));
      section.append(item);
    }
    content.append(section);
  }
  async function openParticipant(user){
    const requestId=++participantRequestId;
    const id=Number(user.id || user.user_id);
    const dialog=$("participant-detail");const content=$("participant-detail-content");
    content.replaceChildren(make("p","Загрузка…"));if(!dialog.open)dialog.showModal();
    try{
      const data=await api("/admin/participant",{user_id:id});
      if(!dialog.open || requestId!==participantRequestId)return;
      content.replaceChildren();const person=data.user || {};
      const profileHeader=make("div",undefined,"admin-profile-header");
      const identity=make("div",undefined,"admin-profile-identity");
      const avatar=make("span",(personName(person).trim().slice(0,1)||"—").toUpperCase(),"admin-profile-avatar");
      const heading=make("div");heading.append(make("span","TELEGRAM PARTICIPANT","admin-profile-eyebrow"),make("h2",personName(person)));
      if(person.username)heading.append(make("span","@"+person.username,"admin-profile-handle"));
      identity.append(avatar,heading);
      const statusBadge=make("span",statuses[person.status]||person.status||"—","pill");
      statusBadge.dataset.status=person.status||"pending";
      profileHeader.append(identity,statusBadge);content.append(profileHeader);
      const meta=make("div",undefined,"admin-profile-meta");
      [["Username",telegramName(person.username,person.id)],["Телефон Telegram",person.phone||"Не предоставлен"],["Внутренний номер",person.internal_id],["Роль",roles[person.role]||person.role],["Статус",statuses[person.status]||person.status],["Источник",person.source==="agency"?"Агентство":person.source==="referral"?"Реферал":"Не указан"],["Агентство",telegramName(person.agency_username,person.agency_id)],["Реферер",telegramName(person.referrer_username,person.referrer_id)],["Пригласил",telegramName(person.introduced_by_username,person.introduced_by_id)],["Менеджер",telegramName(person.manager_username,person.manager_id)]].forEach(([key,value])=>detailLine(meta,key,value));
      content.append(meta);
      if(["lead","referrer"].includes(person.role))
        content.append(participantOfferProgress(data,person,()=>openParticipant(person)));
      if(["lead","referrer"].includes(person.role) && canOperate()){
        adminLeadFinance(content,data);
      }
      if(data.crm_lead_id){
        const crmOfferNames=new Map((data.offers||[]).map(o=>[o.id||o.offer_id,o.name]).filter(([key,value])=>key&&value));
        const crmOfferName=id=>crmOfferNames.get(id)||"Оффер CRM (название не получено)";
        detailRows(content,"Назначенные офферы CRM",data.offers,[["Оффер","name"],["Рекламодатель","advertiser"],["Действие","target_action"],["Вознаграждение участника","lead_reward"],["Условия","instructions"]]);
        detailRows(content,"Отчёты участника",(data.reports||[]).map(r=>({...r,offer_name:crmOfferName(r.offer_id),created_label:auditDate(r.created_at)})),[["Оффер","offer_name"],["Действие","action"],["Комментарий","note"],["Время","created_label"]]);
        detailRows(content,"Стадии заявок CRM",(data.status?.applications||[]).map(r=>({...r,offer_name:crmOfferName(r.offer_id),stage_label:applicationStageLabels[r.stage]||"Статус CRM обновлён"})),[["Оффер","offer_name"],["Стадия","stage_label"]]);
        content.append(make("h3","Отметки о вознаграждениях CRM"));
        if(!data.status?.lead_payouts?.length)content.append(make("p","Отметок CRM пока нет.","muted"));
        for(const payout of data.status?.lead_payouts||[]){
          const row=make("div",undefined,"participant-detail-item");
          row.append(statusMark("crm",payout.reversed?"reversed":payout.status,
            payout.reversed?"Отменено в CRM":crmPayoutLabels[payout.status]||"Неизвестный статус CRM"));
          detailLine(row,"Оффер",crmOfferName(payout.offer_id));
          detailLine(row,"Сумма по CRM",payout.amount);
          content.append(row);
        }
      }
      if(["lead","referrer"].includes(person.role) && canOperate()){
        const section=make("section",undefined,"panel admin-profile-assignments");section.append(make("span","ОФФЕРЫ / РУЧНЫЕ СТАТУСЫ","section-kicker"),make("h3","Управление назначениями"));
        const stats=data.manual?.statistics||{};
        const summary=make("div",undefined,"admin-profile-stats");
        for(const [name,count] of [["Назначено",stats.total],["В работе",stats.in_progress],["Завершено",stats.completed]]){
          const cell=make("div",undefined,"admin-profile-stat");cell.append(make("span",name),make("strong",number(count??0)));summary.append(cell);
        }
        section.append(summary);
        const assignments=Array.isArray(data.manual?.offers)?data.manual.offers:[];
        for(const offer of assignments){
          const item=make("div",undefined,"participant-detail-item admin-assignment");
          item.append(make("span",offer.category||"Банковский оффер","section-kicker"),make("strong",offer.name),make("p",`${offer.payout_rub} ₽ за целевое действие · Холд ${offer.hold_days} дн. · ${offer.target_action}`));
          item.append(statusMark("offer",offer.stage,manualStages[offer.stage]||"Неизвестная стадия"));
          const credited=Number(data.finance?.accrual_by_offer?.[offer.id]||0);
          if(credited>0)item.append(make("p","Подтверждённые начисления: "+number(credited)+" ₽","admin-assignment-credit"));
          const crmPaid=(data.status?.lead_payouts||[]).some(row=>row.offer_id===offer.id && row.status==="paid" && !row.reversed);
          if(crmPaid)item.append(statusMark("crm","paid","Оплата отмечена в CRM — не выплата из реестра"));
          const select=make("select");
          select.setAttribute("aria-label","Статус оффера "+offer.name);
          for(const [key,label] of Object.entries(manualStages)){const option=make("option",label);option.value=key;select.append(option);}select.value=offer.stage;
          const note=make("input");note.placeholder="Комментарий для участника";note.maxLength=300;note.value=offer.note||"";
          note.setAttribute("aria-label","Комментарий к офферу "+offer.name);
          const buttons=make("div",undefined,"admin-assignment-actions");
          buttons.append(action("Сохранить этап",async()=>{
            if(select.value==="completed" && offer.stage!=="completed" &&
               !window.confirm("Финальное выполнение оффера подтверждено после личного обсуждения с участником? Само завершение не начисляет деньги."))return;
            await api("/admin/mvp/assignment",{user_id:id,offer_id:offer.id,stage:select.value,note:note.value});
            notice("Статус обновлён");await openParticipant(person);
          },"primary"),action("Убрать оффер",async()=>{
            if(!window.confirm("Убрать назначение оффера?"))return;
            await api("/admin/mvp/assignment",{user_id:id,offer_id:offer.id,enabled:false,note:""});
            await openParticipant(person);
          },"danger"));
          item.append(select,note,buttons);
          if(canOperate()){
            const credit=make("div",undefined,"admin-finance-credit-inline");
            const amount=make("input");amount.type="number";amount.min="1";amount.max="10000000";
            amount.step="1";amount.inputMode="numeric";amount.placeholder="Сумма начисления, ₽";
            amount.setAttribute("aria-label","Подтверждённое начисление для "+offer.name);
            const reference=make("input");reference.type="text";reference.maxLength=120;
            reference.placeholder="Внешний ID подтверждения";
            reference.setAttribute("aria-label","Уникальный номер подтверждения для "+offer.name);
            const submit=action("Добавить подтверждённое начисление",async()=>{
              const value=Number(amount.value);
              if(!amount.value.trim()||!Number.isSafeInteger(value)||value<1||value>10000000)
                throw new Error("Укажите сумму в целых рублях.");
              const source=reference.value.trim();
              if(!/^[A-Za-z0-9][A-Za-z0-9._:/-]{3,119}$/.test(source))
                throw new Error("Укажите уникальный внешний ID подтверждения (4–120 символов).");
              if(!window.confirm("Добавить вручную подтверждённое начисление "+number(value)+
                " ₽ участнику "+personName(person)+"? Статус оффера не подтверждает банковское начисление."))
                return;
              await api("/admin/finance/accrue",{user_id:id,offer_id:offer.id,amount_rub:value,source_reference:source});
              notice("Начисление подтверждено. Повтор с таким ID невозможен.");
              await openParticipant(person);
            },"primary");
            credit.append(make("p","Финансовое подтверждение только при наличии независимого основания.","muted"),amount,reference,submit);
            item.append(credit);
          }
          section.append(item);
        }
        const available=await api("/admin/mvp/catalog");
        if(requestId!==participantRequestId || !dialog.open)return;
        const picker=make("select");picker.setAttribute("aria-label","Оффер для назначения");
        for(const offer of available.offers||[]){if(!offer.active || assignments.some(a=>a.id===offer.id))continue;const option=make("option",offer.name);option.value=offer.id;picker.append(option);}
        if(picker.options.length){const assignRow=make("div",undefined,"admin-assignment-picker");assignRow.append(picker,action("Назначить оффер",async()=>{
          await api("/admin/mvp/assignment",{user_id:id,offer_id:picker.value,stage:"assigned",note:""});
          notice("Оффер назначен");await openParticipant(person);
        },"primary"));section.append(assignRow);}else section.append(make("p","Нет новых доступных офферов. Добавьте их в каталоге.","muted"));
        if(person.status==="pending")section.append(action("Одобрить участника",async()=>{
          await api("/admin/decision",{user_id:id,decision:"approve"});notice("Участник одобрен");await loadDashboard();await openParticipant(person);
        }));
        content.append(section);
      }
      if(["lead","referrer"].includes(person.role) && canOperate()){
        content.append(participantTimeline(data));
      }
      const history=make("section",undefined,"admin-audit-profile");history.append(make("h3","История действий"));
      if(!data.audit?.length)history.append(make("p","Действий пока нет.","muted"));
      else for(const event of data.audit)history.append(auditCard(event));
      content.append(history);
    }catch(e){if(dialog.open && requestId===participantRequestId)content.replaceChildren(make("p",e.message,"message error"));}
  }
  async function decide(user,decision) {
    const id=Number(user.id || user.user_id);
    let reason;
    if (decision !== "approve") {
      reason=window.prompt(decision==="block"?"Причина блокировки:":"Причина отклонения:");
      if (reason===null) return;
      reason=reason.trim();
      if (!reason || reason.length>500) {error("Укажите причину решения от 1 до 500 символов.");return;}
    }
    if (decision==="block" && !window.confirm("Заблокировать пользователя "+id+"?")) return;
    if (decision==="approve" && statusOf(user)==="blocked" && !window.confirm("Разблокировать пользователя "+id+" и восстановить активный статус?")) return;
    if (decision==="approve" && statusOf(user)==="rejected" && !window.confirm("Повторно одобрить отклонённую заявку пользователя "+id+"?")) return;
    await api("/admin/decision",{user_id:id,decision,...(reason?{reason}:{})});
    notice("Решение сохранено для "+personName(user));
    await loadDashboard();
  }
  async function assign(user) {
    const id=Number(user.id || user.user_id);
    const role=window.prompt("Роль: admin, staff, referrer, lead (пусто — сохранить текущую)", "");
    if (role===null) return;
    const normalized=role.trim().toLowerCase();
    if (normalized && !["admin","staff","referrer","lead"].includes(normalized)){error("Недопустимая роль.");return;}
    const input=window.prompt("Менеджер: пусто — сохранить текущего; ID — назначить; CLEAR — снять назначение", "");
    if(input===null)return;
    const managerId=input.trim();
    if(managerId && managerId!=="CLEAR" && (!/^[1-9][0-9]*$/.test(managerId) || !Number.isSafeInteger(Number(managerId)) || Number(managerId)===id)){error("Введите корректный Telegram ID другого пользователя либо CLEAR.");return;}
    const update={user_id:id,...(normalized?{role:normalized}:{}),...(managerId==="CLEAR"?{clear_manager:true}:managerId?{manager_id:Number(managerId)}:{})};
    if(Object.keys(update).length===1){notice("Назначение оставлено без изменений.");return;}
    await api("/admin/assign",update);
    notice("Назначение обновлено для "+personName(user));await loadDashboard();
  }
  async function correctSource(user) {
    const userId=Number(user.id || user.user_id);
    if (!Number.isSafeInteger(userId) || userId <= 0 || !["agency","referral"].includes(user.source)) {
      error("Исправить источник можно только у зарегистрированного участника.");
      return;
    }
    const source=window.prompt("Источник: agency или referral",user.source || "agency");
    if(source===null)return;
    const normalized=source.trim().toLowerCase();
    if(!["agency","referral"].includes(normalized)){error("Источник должен быть agency или referral.");return;}
    const field=normalized==="agency"?"agency_id":"referrer_id";
    const sourceId=window.prompt("Telegram ID "+(normalized==="agency"?"агентства":"реферера")+" (обязателен)",String(user[field] || ""));
    if(sourceId===null)return;
    if(!/^[1-9][0-9]*$/.test(sourceId.trim()) || !Number.isSafeInteger(Number(sourceId)) || Number(sourceId)===userId){error("Укажите корректный Telegram ID другого участника.");return;}
    let introducedById;
    if(normalized==="agency"){
      const introduced=window.prompt("Фактически пригласивший: Telegram ID (необязательно; пусто — сохранить предложенный ID)",String(user.introduced_by_id || sourceId.trim()));
      if(introduced===null)return;
      const value=introduced.trim() || String(user.introduced_by_id || sourceId.trim());
      if(!/^[1-9][0-9]*$/.test(value) || !Number.isSafeInteger(Number(value)) || Number(value)===userId){error("Укажите корректный Telegram ID фактически пригласившего.");return;}
      introducedById=Number(value);
    }
    const reason=window.prompt("Причина исправления источника (обязательна, фиксируется в журнале):");
    if(reason===null)return;
    if(!reason.trim() || reason.trim().length>500){error("Причина должна содержать от 1 до 500 символов.");return;}
    if(!window.confirm("Исправить источник для Telegram ID "+userId+"?"))return;
    const result=await api("/admin/attribution",{user_id:userId,source:normalized,[field]:Number(sourceId),...(normalized==="agency"?{introduced_by_id:introducedById}:{}),reason:reason.trim()});
    notice(result.changed===false?"Источник уже соответствует указанным данным.":"Источник обновлён для "+personName(user));
    await loadDashboard();
  }
  function renderTable(container,users,mode) {
    container.replaceChildren();
    if (!users.length){container.append(make("p","Записей нет.","empty"));return;}
    const table=make("table");
    const head=make("thead"),headRow=make("tr");
    ["Username","Внутренний №","Источник","Действия"].forEach(v=>headRow.append(make("th",v)));
    head.append(headRow);table.append(head);
    const body=make("tbody");
    users.forEach(user=>{
      const row=make("tr");
      const sourceDescription=user.source==="referral"?"Реферал":user.source==="agency"?"Агентство":"Не указан";
      row.append(make("td",telegramName(user.username,user.id || user.user_id)),make("td",user.internal_id??"—"),make("td",sourceDescription));
      row.className="admin-data-row";
      const actions=make("td");const group=make("div",undefined,"actions");
      const targetRole=roleOf(user);
      if(targetRole!=="owner" || state.role==="owner")
        group.append(action("Карточка",()=>openParticipant(user)));
      else group.append(make("span","Аккаунт владельца защищён","muted"));
      const permitted=targetRole!=="owner" && Number(user.id || user.user_id)!==state.actorId && canOperate();
      if(permitted && statusOf(user)==="pending"){
        group.append(action("Одобрить",()=>decide(user,"approve")),action("Отклонить",()=>decide(user,"reject")));
      }
      if(permitted && statusOf(user)==="rejected")group.append(action("Одобрить",()=>decide(user,"approve")));
      if(permitted && statusOf(user)==="blocked")group.append(action("Разблокировать",()=>decide(user,"approve")));
      if(permitted)group.append(action("Роль / менеджер",()=>assign(user)));
      if(permitted && ["agency","referral"].includes(user.source))group.append(action("Исправить источник",()=>correctSource(user)));
      if(permitted && statusOf(user)!=="blocked")group.append(action("Блокировать",()=>decide(user,"block")));
      actions.append(group);row.append(actions);
      row.querySelectorAll("td").forEach((cell,index)=>cell.dataset.label=["Username","Внутренний №","Источник","Действия"][index]);
      body.append(row);
    });
    table.append(body);container.append(table);
  }
  async function loadUsersPage(kind,page=state.pages[kind]){
    const requestId=++state.requests[kind];
    const container=$(kind==="pending"?"pending-list":"users-list");
    container.replaceChildren(make("p","Загрузка…","muted"));
    const filters=kind==="pending"?{status:"pending"}:{
      query:$("user-query").value.trim(),status:$("user-filter").value,role:$("role-filter").value};
    try{
      const data=await api("/admin/users",{page,...filters});
      if(requestId!==state.requests[kind])return;
      state.pages[kind]=page;
      const users=Array.isArray(data.users)?data.users:[];
      state[kind]=users;
      renderTable(container,users,kind);
      const controls=make("div",undefined,"actions");
      const total=Number(data.total)||0;
      controls.append(make("span",`Страница ${page} · всего ${number(total)}`));
      const previous=action("Назад",()=>loadUsersPage(kind,page-1));previous.disabled=page<=1;
      const next=action("Далее",()=>loadUsersPage(kind,page+1));next.disabled=!data.has_next;
      controls.append(previous,next);container.append(controls);
    }catch(e){if(requestId===state.requests[kind]){container.replaceChildren(make("p",e.message,"message error"));error(e.message);}}
  }
  function renderInvites(){
    const root=$("invites-list");
    root.replaceChildren();
    if(!state.invites.length){root.append(make("p","Предварительных приглашений пока нет.","empty"));return;}
    const table=make("table"),head=make("thead"),headRow=make("tr");
    ["Кандидат","Источник","Код","Ответственный","Состояние","Ссылка"].forEach(value=>headRow.append(make("th",value)));
    head.append(headRow);table.append(head);
    const body=make("tbody");
    state.invites.forEach(invite=>{
      const row=make("tr");
      // Older servers do not expose usable; keep the state visible but do not
      // offer a share action without an explicit server-side eligibility check.
      const usable=invite.active===1 || invite.active===true;
      const canShare=usable && invite.usable===true;
      const stateLabel=!usable?"Неактивно":invite.usable===false?"Недействительно (права/статус)":invite.usable===true?"Действует":"Статус не проверен";
      row.append(
        make("td",invite.candidate_label || "Без имени"),
        make("td",invite.kind==="agency"?"Агентство":"Реферал"),
        make("td",invite.code || "—"),
        make("td",invite.assignee_id?telegramName(invite.assignee_username,invite.assignee_id):telegramName(invite.issuer_username,invite.issuer_id)),
        make("td",stateLabel)
      );
      const cell=make("td");const controls=make("div",undefined,"actions");
      if(canShare && typeof invite.code==="string" && /^(?:[A-Z0-9]{6}|(?:ag|ref)_[a-zA-Z0-9_-]{8,48})$/.test(invite.code)){
        const link="https://t.me/affialite_partners_bot?start="+encodeURIComponent(invite.code);
        controls.append(action("Копировать",async()=>{
          if(!navigator.clipboard?.writeText)throw new Error("Копирование недоступно: выделите код приглашения в таблице.");
          await navigator.clipboard.writeText(link);
          notice("Ссылка приглашения скопирована.");
        }));
        const start=make("a","Открыть /start","btn ghost");start.href=link;start.target="_blank";start.rel="noopener noreferrer";controls.append(start);
      }
      if(usable && canOperate() &&
         typeof invite.code==="string" && /^(?:[A-Z0-9]{6}|(?:ag|ref)_[a-zA-Z0-9_-]{8,48})$/.test(invite.code)){
        controls.append(action("Отозвать",async()=>{
          if(!window.confirm("Отозвать приглашение "+invite.code+"? Ссылка перестанет действовать, отменить отзыв нельзя."))return;
          const result=await api("/invitations/revoke",{code:invite.code});
          notice(result.changed===false?"Приглашение уже отозвано.":"Приглашение отозвано.");
          await loadDashboard();
        }));
      }
      cell.append(controls);row.append(cell);
      row.className="admin-data-row";
      row.querySelectorAll("td").forEach((field,index)=>field.dataset.label=["Кандидат","Источник","Код","Ответственный","Состояние","Ссылка"][index]);
      body.append(row);
    });
    table.append(body);root.append(table);
  }
  function renderDashboard(data){
    const counts=data.counts || data.stats || {};
    const users=Array.isArray(data.users)?data.users:(Array.isArray(data.results)?data.results:[]);
    const pending=Array.isArray(data.pending)?data.pending:users.filter(u=>statusOf(u)==="pending");
    state.users=users;state.pending=pending;
    state.invites=Array.isArray(data.invites)?data.invites:[];
    const totals={total:counts.total ?? counts.users ?? counts.total_users ?? Object.values(counts).reduce((sum,value)=>sum+(Number(value)||0),0),pending:counts.pending,active:counts.active,blocked:counts.blocked};
    for(const key of ["total","pending","active","blocked"])$("count-"+key).textContent=number(totals[key]);
    const pendingNumber=counts.pending;
    actionPriority.pending=Number.isSafeInteger(pendingNumber)&&pendingNumber>=0?pendingNumber:null;
    $("admin-action-pending").textContent=pendingNumber==null?"—":number(pendingNumber);
    $("admin-action-pending-description").textContent=pendingNumber==null?
      "Количество заявок недоступно.":"Участники, ожидающие регистрации";
    renderTable($("pending-list"),pending,"pending");renderTable($("users-list"),users,"users");
    renderInvites();
    updateActionPriority();
  }
  function setActionCenterResult(kind,result){
    const value=$("admin-action-"+kind);
    const description=$("admin-action-"+kind+"-description");
    if(result.status==="rejected"){
      actionPriority[kind]=null;
      value.textContent="—";
      description.textContent="Данные недоступны. Откройте список для повторной проверки.";
      updateActionPriority();
      return;
    }
    const records=result.value;
    if(!Array.isArray(records)){
      actionPriority[kind]=null;
      value.textContent="—";
      description.textContent="Ответ сервера не содержит списка.";
      updateActionPriority();
      return;
    }
    actionPriority[kind]=records.length;
    value.textContent=records.length===100?"100+":number(records.length);
    description.textContent=kind==="reviews"?
      (records.length===100?"Не менее 100 отчётов ожидают проверки":"Отчётов ожидают решения менеджера"):
      (records.length===100?"Не менее 100 заявок ожидают обработки":"На рассмотрении и подтверждены к оплате");
    updateActionPriority();
  }
  async function loadActionCenter(){
    const request=++actionCenterRequest;
    actionPriority.reviews=null;
    actionPriority.finance=null;
    actionPriority.financePending=null;
    actionPriority.financeConfirmed=null;
    updateActionPriority();
    for(const kind of ["reviews","finance"]){
      $("admin-action-"+kind).textContent="—";
      $("admin-action-"+kind+"-description").textContent="Обновляем…";
    }
    const results=await Promise.allSettled([
      api("/admin/mvp/events",{status:"pending"}).then(data=>data.events),
      Promise.all([
        api("/admin/finance/withdrawals",{status:"pending"}),
        api("/admin/finance/withdrawals",{status:"confirmed"})
      ]).then(([pending,confirmed])=>({
        pending:pending.withdrawals,confirmed:confirmed.withdrawals
      }))
    ]);
    if(request!==actionCenterRequest)return;
    setActionCenterResult("reviews",results[0]);
    const payments=results[1];
    if(payments.status==="fulfilled"){
      const groups=payments.value;
      if(Array.isArray(groups.pending)&&Array.isArray(groups.confirmed)){
        const combined=[...groups.pending,...groups.confirmed];
        actionPriority.financePending=groups.pending.length;
        actionPriority.financeConfirmed=groups.confirmed.length;
        setActionCenterResult("finance",{status:"fulfilled",value:combined});
        $("admin-action-finance").textContent=number(combined.length);
        $("admin-action-finance-description").textContent=
          number(groups.pending.length)+" на рассмотрении · "+number(groups.confirmed.length)+" ожидают платежа";
        if(groups.pending.length===100||groups.confirmed.length===100){
          $("admin-action-finance").textContent=number(combined.length)+"+";
          $("admin-action-finance-description").textContent="Не менее "+number(groups.pending.length)+" на рассмотрении · не менее "+number(groups.confirmed.length)+" ожидают платежа";
        }
      }else setActionCenterResult("finance",{status:"fulfilled",value:null});
    }else setActionCenterResult("finance",payments);
  }
  async function loadDashboard(){
    const data=await api("/admin/dashboard");
    renderDashboard(data);
    await Promise.all([loadUsersPage("pending"),loadUsersPage("users")]);
    await loadActionCenter();
  }
  async function loadAudit(){
    const root=$("audit-list");root.replaceChildren();
    try {
      const data=await api("/admin/audit");
      const events=Array.isArray(data.events)?data.events:(Array.isArray(data.audit)?data.audit:[]);
      if(!events.length){root.append(make("p","Записей пока нет.","empty"));return;}
      events.forEach(event=>{
        root.append(auditCard(event));
      });
    }catch(e){root.append(make("p",e.message,"empty"));error(e.message);}
  }
  async function openOfferCatalog(focusOfferId=null){
    let dialog=$("mvp-catalog-dialog");
    if(!dialog){dialog=make("dialog");dialog.id="mvp-catalog-dialog";dialog.className="panel admin-catalog-dialog";document.body.append(dialog);}
    dialog.replaceChildren();
    const top=make("div",undefined,"admin-dialog-toolbar");
    top.append(make("span","КАТАЛОГ / CONTROL","section-kicker"),action("Закрыть",()=>dialog.close()));
    dialog.append(top,make("h2","Каталог офферов"));
    dialog.append(make("p","Параметры и условия банковских предложений. Указанная ставка не является подтверждённым начислением.","muted"));
    const list=make("div",undefined,"admin-catalog-list");dialog.append(list);
    const fields=[["name","Название","text"],["category","Категория","text"],["target_action","Целевое действие","text"],["payout_rub","Оплата, ₽","number"],["hold_days","Холд, дней","number"],["instructions","Инструкция","textarea"],["referral_url","HTTPS-ссылка","url"]];
    const form=make("form");form.className="admin-catalog-form";
    const inputs={};let editingId=null;
    const head=make("div",undefined,"admin-catalog-form-heading");
    const heading=make("h3","Добавить оффер");
    head.append(make("span","НАСТРОЙКА ПРЕДЛОЖЕНИЯ","section-kicker"),heading);
    form.append(head);
    const grid=make("div",undefined,"admin-catalog-field-grid");
    for(const [key,label,type] of fields){
      const wrap=make("label",undefined,"admin-catalog-field admin-catalog-field-"+key);
      const title=make("span",label);
      const input=make(type==="textarea"?"textarea":"input");
      if(type!=="textarea")input.type=type;
      else {input.rows=3;input.placeholder="Условия и порядок выполнения целевого действия";}
      input.name=key;input.maxLength=key==="instructions"?2000:2048;
      if(type==="number"){input.min="0";input.step="1";}
      if(key==="payout_rub"||key==="hold_days")input.value="0";
      if(key==="name"||key==="category"||key==="target_action")input.required=true;
      if(key==="referral_url")input.placeholder="https://";
      inputs[key]=input;wrap.append(title,input);grid.append(wrap);
    }
    form.append(grid);
    const categories=make("datalist");categories.id="admin-offer-category-options";
    for(const name of ["Дебетовые карты","Кредитные карты","Бизнес-счета","МФО","Рассрочка","Другие продукты"]){
      const option=make("option");option.value=name;categories.append(option);
    }
    inputs.category.setAttribute("list",categories.id);form.append(categories);
    const visual=make("section",undefined,"admin-offer-visual");
    visual.append(make("h4","Логотип оффера"),make("p","PNG, JPG или WebP. На карточке изображение будет полупрозрачным (15%)."));
    const uploadRow=make("div",undefined,"admin-logo-upload-row");
    const preview=make("div",undefined,"admin-logo-preview");
    const fileLabel=make("label","Загрузить изображение","btn ghost admin-logo-file-label");
    const fileInput=make("input");fileInput.type="file";fileInput.accept="image/png,image/jpeg,image/webp";
    fileInput.id="admin-offer-logo-file";fileLabel.append(fileInput);
    const removeImage=make("button","Убрать логотип","btn ghost");removeImage.type="button";
    const fileHint=make("small","Файл обрабатывается при сохранении.");
    const uploadActions=make("div",undefined,"admin-logo-upload-actions");uploadActions.append(fileLabel,removeImage,fileHint);
    uploadRow.append(preview,uploadActions);visual.append(uploadRow);form.append(visual);
    let pendingFile=null,removeLogo=false,previewUrl="";
    function setPreview(src){
      if(previewUrl){URL.revokeObjectURL(previewUrl);previewUrl="";}
      preview.replaceChildren();
      if(src){
        const image=make("img");image.alt="Предпросмотр логотипа";image.src=src;preview.append(image);
      }else preview.append(make("span","AP","admin-logo-fallback"));
    }
    setPreview("");
    fileInput.addEventListener("change",()=>{
      const file=fileInput.files?.[0];
      if(!file)return;
      if(!["image/png","image/jpeg","image/webp"].includes(file.type)||file.size>5_000_000){
        fileInput.value="";error("Выберите PNG, JPG или WebP размером до 5 МБ.");return;
      }
      pendingFile=file;removeLogo=false;error("");
      const src=URL.createObjectURL(file);
      setPreview(src);previewUrl=src;
    });
    removeImage.addEventListener("click",()=>{
      pendingFile=null;removeLogo=true;fileInput.value="";setPreview("");
    });
    async function encodeLogo(file){
      let image,cleanup=()=>{};
      if(typeof createImageBitmap==="function"){
        try{image=await createImageBitmap(file);cleanup=()=>image.close();}catch(_){/* Safari WebView fallback below */}
      }
      if(!image){
        const url=URL.createObjectURL(file);
        try{
          image=await new Promise((resolve,reject)=>{
            const element=new Image();element.onload=()=>resolve(element);
            element.onerror=()=>reject(new Error("Не удалось прочитать изображение"));element.src=url;
          });
        }catch(err){URL.revokeObjectURL(url);throw err;}
        cleanup=()=>URL.revokeObjectURL(url);
      }
      try{
        const scale=Math.min(1,640/Math.max(image.width,image.height));
        const canvas=document.createElement("canvas");
        canvas.width=Math.max(1,Math.round(image.width*scale));
        canvas.height=Math.max(1,Math.round(image.height*scale));
        canvas.getContext("2d").drawImage(image,0,0,canvas.width,canvas.height);
        let data="";
        for(const quality of [.75,.55,.4]){
          data=canvas.toDataURL("image/webp",quality);
          if(!data.startsWith("data:image/webp;base64,"))
            throw new Error("Telegram не поддерживает WebP-экспорт. Попробуйте другой браузер или загрузите логотип позже.");
          if(data.length<=220_000)break;
          canvas.width=Math.max(1,Math.round(canvas.width*.8));
          canvas.height=Math.max(1,Math.round(canvas.height*.8));
          canvas.getContext("2d").drawImage(image,0,0,canvas.width,canvas.height);
        }
        if(data.length>220_000)throw new Error("Не удалось достаточно сжать логотип. Выберите изображение меньшего размера.");
        return data;
      }finally{cleanup();}
    }
    const stagesSection=make("fieldset",undefined,"admin-offer-stages");
    stagesSection.append(make("legend","Этапы для лида"));
    stagesSection.append(make("p","Укажите, какие этапы должны отображаться в условиях оффера. Изменение статусов самим лидом — следующий этап."));
    const stageGrid=make("div",undefined,"admin-offer-stage-grid");
    const stageInputs={};let stagesCustomized=false;
    for(const [key,label] of Object.entries(leadStageOptions)){
      const item=make("label",undefined,"admin-offer-stage-option");
      const checkbox=make("input");checkbox.type="checkbox";checkbox.value=key;
      checkbox.addEventListener("change",()=>{stagesCustomized=true;});
      stageInputs[key]=checkbox;item.append(checkbox,make("span",label));stageGrid.append(item);
    }
    function setStages(stages){
      for(const [key,control] of Object.entries(stageInputs))control.checked=stages.includes(key);
    }
    const resetStages=make("button","По категории","btn ghost admin-stage-reset");
    resetStages.type="button";resetStages.addEventListener("click",()=>{
      stagesCustomized=false;setStages(defaultLeadStages(inputs.category.value));
    });
    inputs.category.addEventListener("input",()=>{
      if(!stagesCustomized)setStages(defaultLeadStages(inputs.category.value));
    });
    stagesSection.append(stageGrid,resetStages);form.append(stagesSection);
    setStages(defaultLeadStages(""));
    const active=make("input");active.type="checkbox";active.checked=true;active.id="admin-catalog-active";
    const activeLabel=make("label",undefined,"admin-catalog-availability");
    activeLabel.htmlFor=active.id;
    const activeCopy=make("span",undefined,"admin-catalog-availability-copy");
    activeCopy.append(make("strong","Доступен для назначений"),make("small","Оффер можно назначать участникам"));
    const toggle=make("span",undefined,"admin-catalog-switch");toggle.setAttribute("aria-hidden","true");
    activeLabel.append(activeCopy,active,toggle);form.append(activeLabel);
    const actions=make("div",undefined,"admin-catalog-form-actions");
    const save=make("button","Сохранить оффер","btn primary");save.type="submit";
    const cancel=make("button","Отменить редактирование","btn ghost");cancel.type="button";cancel.hidden=true;
    function loadEditor(offer){
      editingId=offer.id;heading.textContent="Редактировать оффер";
      for(const [key] of fields)inputs[key].value=offer[key]??"";
      active.checked=!!offer.active;
      pendingFile=null;removeLogo=false;fileInput.value="";setPreview(offerLogoUrl(offer));
      stagesCustomized=true;
      setStages(Array.isArray(offer.lead_stages)?offer.lead_stages:defaultLeadStages(offer.category));
      cancel.hidden=false;save.textContent="Сохранить изменения";
    }
    function resetEditor(){
      editingId=null;heading.textContent="Добавить оффер";form.reset();
      inputs.payout_rub.value="0";inputs.hold_days.value="0";active.checked=true;
      pendingFile=null;removeLogo=false;fileInput.value="";setPreview("");
      stagesCustomized=false;setStages(defaultLeadStages(""));
      cancel.hidden=true;save.textContent="Сохранить оффер";
    }
    cancel.addEventListener("click",resetEditor);
    actions.append(save,cancel);form.append(actions);
    form.addEventListener("submit",async e=>{e.preventDefault();save.disabled=true;try{
      const payload={};for(const [key] of fields)payload[key]=inputs[key].value.trim();
      payload.payout_rub=Number(payload.payout_rub);payload.hold_days=Number(payload.hold_days);payload.active=active.checked;
      payload.lead_stages=Object.entries(stageInputs).filter(([,input])=>input.checked).map(([key])=>key);
      if(!payload.lead_stages.length)throw new Error("Выберите хотя бы один этап оформления.");
      if(pendingFile)payload.logo_data=await encodeLogo(pendingFile);
      else if(removeLogo)payload.remove_logo=true;
      if(editingId)payload.offer_id=editingId;
      await api("/admin/mvp/offer",payload);resetEditor();await reload();
      if(state.section==="offers")await renderOffersView();
      notice("Оффер сохранён");
    }catch(err){error(err.message);}finally{save.disabled=false;}});
    const canEdit=canManageOffers();
    if(canEdit)dialog.insertBefore(form,list);
    else dialog.append(make("p","Для вашей роли доступен только просмотр каталога.","message"));
    async function reload(){
      list.replaceChildren(make("p","Загрузка…"));
      const data=await api("/admin/mvp/catalog");list.replaceChildren();
      const offers=Array.isArray(data.offers)?data.offers:[];
      if(!offers.length){list.append(make("p","Офферы пока не добавлены.","empty"));return offers;}
      for(const offer of offers){
        const item=make("article",undefined,"admin-catalog-card");
        const meta=make("div",undefined,"admin-catalog-card-heading");
        const name=make("div");name.append(make("span",offer.category||"Банковский оффер","section-kicker"),make("h3",offer.name));
        const availability=make("span",offer.active?"Доступен":"Отключён","pill");
        availability.dataset.status=offer.active?"active":"blocked";meta.append(name,availability);
        item.append(meta);attachOfferLogo(item,offer);
        const terms=make("div",undefined,"admin-catalog-terms");
        for(const [key,value] of [["СТАВКА",number(offer.payout_rub)+" ₽"],["ХОЛД",(offer.hold_days??"—")+" дн."],["ЦЕЛЕВОЕ ДЕЙСТВИЕ",offer.target_action||"—"]]){
          const row=make("div");row.append(make("span",key),make("strong",value));terms.append(row);
        }
        item.append(terms);
        if(canEdit){
          const controls=make("div",undefined,"admin-catalog-form-actions");
          controls.append(action("Редактировать",()=>{loadEditor(offer);form.scrollIntoView({behavior:"smooth",block:"start"});}));
          controls.append(action("Удалить",async()=>{
            if(!window.confirm(`Удалить оффер «${offer.name}» из каталога? История участников и начислений сохранится.`))return;
            try{
              await api("/admin/mvp/offer/delete",{offer_id:offer.id});
              if(editingId===offer.id)resetEditor();
              await reload();if(state.section==="offers")await renderOffersView();
              notice("Оффер удалён из каталога. История сохранена.");
            }catch(err){error(err.message);}
          }));
          item.append(controls);
        }
        list.append(item);
      }
      return offers;
    }
    dialog.showModal();
    const offers=await reload();
    if(canEdit && focusOfferId){
      const offer=offers.find(item=>String(item.id)===String(focusOfferId));
      if(offer){
        loadEditor(offer);
        form.scrollIntoView({behavior:"instant",block:"start"});
      }
    }
  }
  const sections={
    overview:{name:"Обзор",description:"Главные показатели и быстрые действия.",number:"01"},
    offers:{name:"Офферы",description:"Каталог предложений, условия и ставки.",number:"02"},
    assignments:{name:"Назначения",description:"Ручная выдача и контроль назначенных офферов.",number:"03"},
    people:{name:"Пользователи",description:"Регистрации, профили и права участников.",number:"04"},
    more:{name:"Ещё",description:"Приглашения, история действий и другие инструменты.",number:"05"}
  };
  const subtabSection={pending:"people",users:"people",offer_reviews:"people",finance:"people",invitations:"more",bloggers:"more",audit:"more"};
  const defaultSubtab={people:"pending",more:"invitations"};
  function canManageOffers(){return canOperate();}
  async function renderOffersView(){
    if(!canManageOffers())return;
    const root=$("admin-offers-list");
    root.replaceChildren(make("p","Загружаем офферы…","muted"));
    try{
      const data=await api("/admin/mvp/catalog");
      if(state.section!=="offers")return;
      const offers=Array.isArray(data.offers)?data.offers:[];
      root.replaceChildren();
      if(!offers.length){root.append(make("p","Офферы пока не добавлены. Откройте управление каталогом.","empty"));return;}
      for(const offer of offers){
        const card=make("article",undefined,"admin-catalog-card");
        const head=make("div",undefined,"admin-catalog-card-heading");
        const identity=make("div");
        identity.append(make("span",offer.category||"Банковский оффер","section-kicker"),make("h3",offer.name));
        const status=make("span",offer.active?"Активен":"Отключён","pill");
        status.dataset.status=offer.active?"active":"blocked";
        head.append(identity,status);
        const terms=make("div",undefined,"admin-catalog-terms");
        for(const [label,value] of [["СТАВКА",number(offer.payout_rub)+" ₽"],["ХОЛД",(offer.hold_days??"—")+" дн."],["ЦЕЛЬ",offer.target_action||"—"]]){
          const cell=make("div");cell.append(make("span",label),make("strong",value));terms.append(cell);
        }
        card.append(head,terms);attachOfferLogo(card,offer);
        card.append(action(canManageOffers()?"Редактировать":"Подробнее",
          ()=>openOfferCatalog(canManageOffers()?offer.id:null)));
        root.append(card);
      }
    }catch(e){root.replaceChildren(make("p",e.message,"message error"));}
  }
  const assignmentUI={
    mode:"offer_to_leads",catalog:[],offerId:"",lead:null,
    chosenUsers:new Map(),chosenOffers:new Set(),people:[],page:1,total:0,
    previewPayload:null,previewSignature:null,selectionRevision:0,loading:false
  };
  function assignmentSignature(){
    const payload=assignmentSelectionPayload();
    if(payload.user_ids)payload.user_ids.sort((a,b)=>a-b);
    if(payload.offer_ids)payload.offer_ids.sort();
    return JSON.stringify(payload);
  }
  function invalidateAssignmentPreview(){
    assignmentUI.selectionRevision++;
    assignmentUI.previewPayload=null;
    assignmentUI.previewSignature=null;
    const dialog=$("admin-bulk-confirm");
    if(dialog.open&&!assignmentUI.loading)dialog.close();
  }
  function assignmentMessage(message,isError=false){
    const node=$("admin-assignment-result");node.textContent=message;
    node.hidden=!message;node.classList.toggle("error",isError);
  }
  function filteredAssignmentOffers(){
    const query=$("admin-assignment-offer-search").value.trim().toLocaleLowerCase("ru");
    const category=$("admin-assignment-category-filter").value;
    return assignmentUI.catalog.filter(offer=>offer.active &&
      (!category || offer.category===category) &&
      (!query || (offer.name+" "+offer.category).toLocaleLowerCase("ru").includes(query)));
  }
  function renderAssignmentCatalog(){
    const categories=[...new Set(assignmentUI.catalog.filter(offer=>offer.active).map(offer=>offer.category).filter(Boolean))].sort((a,b)=>a.localeCompare(b,"ru"));
    const categoryFilter=$("admin-assignment-category-filter");
    const selectedCategory=categoryFilter.value;
    categoryFilter.replaceChildren(new Option("Все категории",""));
    for(const category of categories)categoryFilter.add(new Option(category,category));
    categoryFilter.value=categories.includes(selectedCategory)?selectedCategory:"";
    const offers=filteredAssignmentOffers();
    const target=$("admin-assignment-offer");
    target.replaceChildren(new Option("Выберите предложение",""));
    for(const offer of offers)target.add(new Option(offer.name+" · "+number(offer.payout_rub)+" ₽",offer.id));
    if(!offers.some(offer=>offer.id===assignmentUI.offerId)) {
      if(assignmentUI.offerId)invalidateAssignmentPreview();
      assignmentUI.offerId="";
      assignmentUI.chosenUsers.clear();
    }
    target.value=assignmentUI.offerId;
    const list=$("admin-assignment-offers");
    list.replaceChildren();
    if(!offers.length)list.append(make("p","Нет доступных офферов по этим фильтрам.","muted"));
    for(const offer of offers){
      const label=make("label",undefined,"admin-assignment-choice");
      const control=make("input");control.type="checkbox";control.value=offer.id;
      control.disabled=!assignmentUI.lead;
      control.checked=assignmentUI.chosenOffers.has(offer.id);
      control.addEventListener("change",()=>{
        invalidateAssignmentPreview();
        if(control.checked){
          if(assignmentUI.chosenOffers.size>=200){
            control.checked=false;assignmentMessage("За одну операцию можно выбрать не больше 200 офферов.",true);return;
          }
          assignmentUI.chosenOffers.add(offer.id);
        }else assignmentUI.chosenOffers.delete(offer.id);
        assignmentMessage("");updateAssignmentSummary();
      });
      const text=make("span",undefined,"admin-assignment-choice-copy");
      text.append(make("strong",offer.name),make("small",(offer.category||"Оффер")+" · "+number(offer.payout_rub)+" ₽"));
      label.append(control,text);list.append(label);
    }
    updateAssignmentSummary();
  }
  function updateAssignmentSummary(){
    const inOfferMode=assignmentUI.mode==="offer_to_leads";
    const selected=inOfferMode?assignmentUI.chosenUsers.size:assignmentUI.chosenOffers.size;
    const targetReady=inOfferMode?Boolean(assignmentUI.offerId):Boolean(assignmentUI.lead);
    $("admin-assignment-selected-count").textContent=selected
      ?"Выбрано: "+selected+(inOfferMode?" участников":" офферов")
      :"Пока ничего не выбрано";
    $("admin-assignment-review").disabled=!selected||!targetReady||assignmentUI.loading;
    $("admin-assignment-select-all").disabled=!targetReady||assignmentUI.loading;
    $("admin-assignment-clear").disabled=!selected||assignmentUI.loading;
  }
  function renderAssignmentPeople(){
    const root=$("admin-assignment-users");
    const single=assignmentUI.mode==="lead_to_offers";
    root.replaceChildren();
    if(!assignmentUI.people.length)root.append(make("p","Подходящих активных участников не найдено.","muted"));
    for(const person of assignmentUI.people){
      const id=Number(person.id);
      const row=make("label",undefined,"admin-assignment-user admin-assignment-choice");
      const input=make("input");input.type=single?"radio":"checkbox";input.name="assignment-user-choice";
      input.value=String(id);
      input.checked=single?assignmentUI.lead?.id===id:assignmentUI.chosenUsers.has(id);
      input.setAttribute("aria-label",(single?"Выбрать лида ":"Назначить оффер участнику ")+personName(person));
      input.addEventListener("change",()=>{
        invalidateAssignmentPreview();
        if(single){
          if(assignmentUI.lead?.id!==id)assignmentUI.chosenOffers.clear();
          assignmentUI.lead={...person,id};
          $("admin-assignment-selected-lead").textContent="Выбран: "+personName(person)+" · ID "+(person.internal_id??"—");
          $("admin-assignment-selected-lead").hidden=false;
          renderAssignmentCatalog();
          renderAssignmentPeople();
        }else{
          if(input.checked){
            if(assignmentUI.chosenUsers.size>=200){
              input.checked=false;assignmentMessage("За одну операцию можно выбрать не больше 200 участников.",true);return;
            }
            assignmentUI.chosenUsers.set(id,person);
          }else assignmentUI.chosenUsers.delete(id);
        }
        assignmentMessage("");updateAssignmentSummary();
      });
      const copy=make("span",undefined,"admin-assignment-choice-copy");
      copy.append(make("strong",personName(person)),make("small",
        "ID "+(person.internal_id??"—")+" · "+(person.username?"@"+person.username+" · ":"")+(roles[roleOf(person)]||roleOf(person))));
      row.append(input,copy);
      root.append(row);
    }
    const pages=$("admin-assignment-pagination");pages.replaceChildren();
    pages.append(make("span","Страница "+assignmentUI.page+" · всего "+number(assignmentUI.total)));
    $("admin-assignment-visible-count").textContent=single
      ?"На странице: "+assignmentUI.people.length+" · "+(assignmentUI.lead?"выбран 1 лид":"лид не выбран")
      :"На странице: "+assignmentUI.people.length+" · выбрано здесь: "+
        assignmentUI.people.filter(person=>assignmentUI.chosenUsers.has(Number(person.id))).length;
    const previous=action("Назад",()=>loadAssignmentPeople(assignmentUI.page-1));
    previous.disabled=assignmentUI.page<=1;
    const next=action("Далее",()=>loadAssignmentPeople(assignmentUI.page+1));
    next.disabled=assignmentUI.page*50>=assignmentUI.total;
    pages.append(previous,next);
    updateAssignmentSummary();
  }
  async function loadAssignmentPeople(page=1){
    if(!canManageOffers() || state.section!=="assignments")return;
    const requestId=++state.requests.assignments;
    $("admin-assignment-users").replaceChildren(make("p","Загружаем участников…","muted"));
    $("admin-assignment-visible-count").textContent="Загружаем результаты…";
    $("admin-assignment-pagination").replaceChildren();
    try{
      const result=await api("/admin/mvp/assignment-candidates",{
        page,query:$("admin-assignment-search").value.trim(),
        role_filter:$("admin-assignment-role-filter").value
      });
      if(requestId!==state.requests.assignments || state.section!=="assignments")return;
      assignmentUI.page=page;assignmentUI.total=Number(result.total)||0;
      assignmentUI.people=Array.isArray(result.users)?result.users:[];
      renderAssignmentPeople();
    }catch(e){
      if(requestId===state.requests.assignments){
        $("admin-assignment-users").replaceChildren(make("p",e.message,"message error"));
        $("admin-assignment-visible-count").textContent="Результаты недоступны";
        assignmentMessage(e.message,true);
      }
    }
  }
  function changeAssignmentMode(mode){
    if(!["offer_to_leads","lead_to_offers"].includes(mode))return;
    if(assignmentUI.mode!==mode)invalidateAssignmentPreview();
    assignmentUI.mode=mode;assignmentMessage("");
    const single=mode==="lead_to_offers";
    document.querySelectorAll("[data-assign-mode]").forEach(button=>
      button.setAttribute("aria-pressed",String(button.dataset.assignMode===mode)));
    $("admin-assignment-offer-heading").textContent=single?"Фильтры предложений":"Выберите оффер";
    $("admin-assignment-lead-heading").textContent=single?"Выберите одного лида":"Выберите лидов";
    $("admin-assignment-offer-target").hidden=single;
    $("admin-assignment-offers-panel").hidden=!single;
    $("admin-assignment-selected-lead").hidden=!single||!assignmentUI.lead;
    if(single && assignmentUI.lead){
      $("admin-assignment-selected-lead").textContent="Выбран: "+personName(assignmentUI.lead)+" · ID "+(assignmentUI.lead.internal_id??"—");
    }
    renderAssignmentCatalog();
    renderAssignmentPeople();
  }
  async function renderAssignmentsView(){
    if(!canManageOffers())return;
    assignmentMessage("");
    try{
      const data=await api("/admin/mvp/catalog");
      if(state.section!=="assignments")return;
      assignmentUI.catalog=Array.isArray(data.offers)?data.offers:[];
      changeAssignmentMode(assignmentUI.mode);
      await loadAssignmentPeople(1);
    }catch(e){assignmentMessage(e.message,true);}
  }
  function assignmentSelectionPayload(){
    if(assignmentUI.mode==="offer_to_leads"){
      return {mode:"offer_to_leads",offer_id:assignmentUI.offerId,
        user_ids:[...assignmentUI.chosenUsers.keys()]};
    }
    return {mode:"lead_to_offers",user_id:assignmentUI.lead?.id,
      offer_ids:[...assignmentUI.chosenOffers]};
  }
  async function reviewAssignments(){
    if(assignmentUI.loading)return;
    const payload=assignmentSelectionPayload();
    const signature=assignmentSignature();
    const revision=assignmentUI.selectionRevision;
    const selected=payload.user_ids||payload.offer_ids;
    if(!selected?.length || (payload.mode==="offer_to_leads"?!payload.offer_id:!payload.user_id)){
      assignmentMessage("Сначала выберите основной оффер или лида и участников назначения.",true);return;
    }
    assignmentUI.loading=true;updateAssignmentSummary();assignmentMessage("");
    try{
      const result=await api("/admin/mvp/bulk-assignment",{...payload,preview:true});
      if(revision!==assignmentUI.selectionRevision||signature!==assignmentSignature()){
        assignmentMessage("Выбор изменился во время проверки. Повторите предварительный расчёт.",true);
        return;
      }
      assignmentUI.previewPayload=payload;
      assignmentUI.previewSignature=signature;
      const dialog=$("admin-bulk-confirm");
      $("admin-bulk-summary").textContent=payload.mode==="offer_to_leads"
        ?"Один оффер для "+result.requested+" участников."
        :result.requested+" офферов для "+personName(assignmentUI.lead)+".";
      const stats=$("admin-bulk-preview-stats");stats.replaceChildren();
      for(const [name,value] of [["Выбрано",result.requested],["Новых",result.to_create],["Уже назначено",result.already_assigned]]){
        const item=make("div",undefined,"admin-bulk-stat");
        item.append(make("span",name),make("strong",number(value)));stats.append(item);
      }
      $("admin-bulk-commit").disabled=result.to_create===0;
      $("admin-bulk-commit").textContent=result.to_create?"Назначить "+result.to_create:"Новых назначений нет";
      if(!dialog.open)dialog.showModal();
    }catch(e){assignmentMessage(e.message,true);}
    finally{assignmentUI.loading=false;updateAssignmentSummary();}
  }
  async function commitAssignments(){
    if(assignmentUI.loading || !assignmentUI.previewPayload)return;
    if(!$("admin-bulk-confirm").open||
      assignmentUI.previewSignature!==assignmentSignature()){
      invalidateAssignmentPreview();
      assignmentMessage("Выбор изменился. Проверьте назначения заново перед сохранением.",true);
      return;
    }
    assignmentUI.loading=true;$("admin-bulk-commit").disabled=true;
    try{
      const result=await api("/admin/mvp/bulk-assignment",assignmentUI.previewPayload);
      $("admin-bulk-confirm").close();invalidateAssignmentPreview();
      assignmentUI.chosenUsers.clear();assignmentUI.chosenOffers.clear();
      assignmentMessage("Добавлено: "+result.created+". Уже было назначено: "+result.already_assigned+".");
      notice("Ручные назначения сохранены: "+result.created);
      updateAssignmentSummary();
    }catch(e){assignmentMessage(e.message,true);$("admin-bulk-commit").disabled=false;}
    finally{assignmentUI.loading=false;updateAssignmentSummary();}
  }
  function setSubtab(tab){
    if(!Object.hasOwn(subtabSection,tab))return;
    state.tab=tab;
    document.querySelectorAll("[data-subtab]").forEach(button=>{
      button.setAttribute("aria-pressed",String(button.dataset.subtab===tab));
    });
    document.querySelectorAll("[data-panel]").forEach(panel=>{
      panel.hidden=panel.dataset.panel!==tab;
    });
    if(tab==="audit")loadAudit();
    if(tab==="offer_reviews")loadOfferReviewQueue();
    if(tab==="finance")loadFinanceQueue();
    if(tab==="bloggers")loadBloggers();
  }
  const formatKopeks=kopeks=>{
    const amount=Number(kopeks);
    if(!Number.isSafeInteger(amount)||amount<0)return "—";
    return new Intl.NumberFormat("ru-RU",{minimumFractionDigits:2,maximumFractionDigits:2}).format(amount/100)+" ₽";
  };
  async function loadBloggers(){
    const root=$("admin-blogger-list");
    root.replaceChildren(make("p","Загружаем блогеров…","muted"));
    try{
      const result=await api("/admin/bloggers/list");
      if(state.tab!=="bloggers")return;
      root.replaceChildren();
      if(!result.bloggers?.length){root.append(make("p","Блогеры пока не зарегистрированы.","muted"));return;}
      const owner=canOperate();
      for(const blogger of result.bloggers){
        const card=make("article",undefined,"admin-offer-event-card");
        card.append(make("span",blogger.display_id+" · "+(blogger.active?"Активен":"Отключён"),"section-kicker"));
        card.append(make("h3",blogger.channel));
        card.append(make("p","Telegram ID: "+blogger.telegram_id));
        card.append(make("p","Фикс: "+number(blogger.fixed_rub)+" ₽ · Процент: "+
          new Intl.NumberFormat("ru-RU",{maximumFractionDigits:2}).format(blogger.percent_bps/100)+"%"));
        if(blogger.invite_code){
          const input=make("input");input.readOnly=true;
          input.value="https://t.me/affialite_partners_bot?start="+encodeURIComponent(blogger.invite_code);
          input.setAttribute("aria-label","Рекламная ссылка "+blogger.display_id);
          const row=make("div",undefined,"copy-row");
          row.append(input,action("Копировать",async()=>{
            if(navigator.clipboard?.writeText)await navigator.clipboard.writeText(input.value);
            else throw new Error("Копирование недоступно");
            notice("Ссылка скопирована");
          },"primary"));card.append(row);
        }
        if(owner){
          const terms=make("div",undefined,"admin-blogger-editor");
          const fixed=make("input");fixed.type="number";fixed.min="0";fixed.max="10000000";
          fixed.step="1";fixed.value=String(blogger.fixed_rub);
          fixed.setAttribute("aria-label","Фиксированная оплата "+blogger.display_id);
          const percent=make("input");percent.type="number";percent.min="0";percent.max="100";
          percent.step="0.01";percent.value=String(blogger.percent_bps/100);
          percent.setAttribute("aria-label","Процентная ставка "+blogger.display_id);
          const active=make("input");active.type="checkbox";active.checked=blogger.active;
          const activeRow=make("label","Кампания активна");activeRow.prepend(active);
          terms.append(fixed,percent,activeRow,action("Сохранить условия",async()=>{
            const fixedRub=Number(fixed.value);const percentBps=Math.round(Number(percent.value)*100);
            if(!fixed.value.trim()||!Number.isSafeInteger(fixedRub)||fixedRub<0||fixedRub>10000000||
               !percent.value.trim()||!Number.isSafeInteger(percentBps)||percentBps<0||percentBps>10000)
              throw new Error("Проверьте фиксированную сумму и процент.");
            await api("/admin/bloggers/update",{blogger_uuid:blogger.blogger_uuid,
              fixed_rub:fixedRub,percent_bps:percentBps,active:active.checked});
            notice("Условия обновлены");await loadBloggers();
          },"primary"));
          const placement=make("input");placement.type="text";placement.maxLength=120;
          placement.placeholder="Уникальный ID размещения";
          placement.setAttribute("aria-label","Основание фиксированной оплаты "+blogger.display_id);
          terms.append(placement,action("Подтвердить размещение",async()=>{
            if(!placement.value.trim())throw new Error("Введите ID реально выполненного размещения");
            if(!window.confirm("Начислить фиксированную оплату только за подтверждённое размещение?"))return;
            await api("/admin/bloggers/fixed",{blogger_uuid:blogger.blogger_uuid,
              placement_reference:placement.value.trim()});
            notice("Фиксированное начисление добавлено");await loadBloggers();
          }));
          card.append(terms);
        }
        if(blogger.rewards?.length){
          const history=make("div",undefined,"admin-blogger-rewards");
          history.append(make("h4","Рекламные начисления"));
          for(const reward of blogger.rewards){
            const row=make("div",undefined,"participant-finance-history-item");
            const title=make("strong",formatKopeks(reward.amount_kopeks)+" · "+
              (reward.kind==="fixed"?"Фиксированное":"Процентное"));
            const status=make("small",reward.status==="paid"?"Выплачено":"Ожидает фактической выплаты");
            row.append(title,status);
            if(owner&&reward.status==="earned"){
              row.append(action("Отметить выплаченным",async()=>{
                const reference=window.prompt("Уникальный идентификатор фактического платежа:");
                if(reference===null)return;
                if(!/^[A-Za-z0-9][A-Za-z0-9._:/-]{3,119}$/.test(reference.trim()))
                  throw new Error("Некорректный идентификатор платежа");
                if(!window.confirm("Подтверждаете фактическую выплату "+formatKopeks(reward.amount_kopeks)+"?"))return;
                await api("/admin/bloggers/paid",{reward_id:reward.id,payment_reference:reference.trim()});
                notice("Платёж учтён");await loadBloggers();
              },"primary"));
            }
            history.append(row);
          }
          card.append(history);
        }
        root.append(card);
      }
    }catch(e){root.replaceChildren(make("p",e.message,"message error"));error(e.message);}
  }
  $("admin-blogger-form").addEventListener("submit",async event=>{
    event.preventDefault();
    const submit=$("admin-blogger-form").querySelector('button[type="submit"]');submit.disabled=true;
    try{
      const telegram=Number($("admin-blogger-telegram").value);
      const fixed=Number($("admin-blogger-fixed").value);
      const bps=Math.round(Number($("admin-blogger-percent").value)*100);
      if(!Number.isSafeInteger(telegram)||telegram<1||!Number.isSafeInteger(fixed)||
         fixed<0||fixed>10000000||!Number.isSafeInteger(bps)||bps<0||bps>10000)
        throw new Error("Проверьте ID блогера и ставки.");
      const result=await api("/admin/bloggers/create",{telegram_id:telegram,
        channel:$("admin-blogger-channel").value.trim(),fixed_rub:fixed,percent_bps:bps});
      text("admin-blogger-feedback","Создан "+result.display_id+". Ссылка доступна в карточке.");
      $("admin-blogger-form").reset();await loadBloggers();
    }catch(e){text("admin-blogger-feedback",e.message);}
    finally{submit.disabled=false;}
  });
  $("admin-blogger-reload").addEventListener("click",loadBloggers);
  async function loadFinanceQueue(){
    const root=$("admin-finance-list");
    root.replaceChildren(make("p","Загружаем заявки на вывод…","muted"));
    try{
      const response=await api("/admin/finance/withdrawals",{status:$("admin-finance-filter").value});
      if(state.tab!=="finance")return;
      root.replaceChildren();
      if(!response.withdrawals?.length){
        root.append(make("p","Заявок с таким статусом нет.","muted"));return;
      }
      for(const payout of response.withdrawals){
        const card=make("article",undefined,"admin-offer-event-card");
        card.append(make("span",payout.display_id+" · "+payout.id.replace(/^wd_/i,"WD-").toUpperCase(),"section-kicker"));
        card.append(make("h3",number(payout.amount_rub)+" ₽"));
        card.append(statusMark("withdrawal",payout.status,withdrawalLabels[payout.status]||"Неизвестный статус"));
        if(Number.isSafeInteger(Number(payout.user_id)))card.append(action("Открыть баланс участника",()=>openParticipant({id:payout.user_id})));
        if(payout.review_note)card.append(make("p","Комментарий: "+payout.review_note,"muted"));
        if(payout.status==="pending"||payout.status==="confirmed"){
          card.append(make("p","Свяжитесь с участником лично, согласуйте перевод и проверьте его выполнение вне платформы. Реквизиты здесь не запрашиваются.","muted"));
          const note=make("textarea");note.maxLength=300;note.rows=2;
          note.placeholder="Причина отказа или комментарий";
          note.setAttribute("aria-label","Комментарий заявки "+payout.display_id);
          card.append(note);
          const actions=make("div",undefined,"admin-offer-event-actions");
          if(canManageOffers()){
            if(payout.status==="pending")actions.append(action("Подтвердить",async()=>{
              if(!window.confirm("Подтвердить заявку на "+number(payout.amount_rub)+" ₽? Сумма останется в резерве."))return;
              await api("/admin/finance/decision",{withdrawal_id:payout.id,decision:"confirm",note:note.value});
              notice("Заявка подтверждена");await loadFinanceQueue();
            },"primary"));
            if(payout.status==="confirmed")actions.append(action("Отметить фактическую выплату",async()=>{
              const payment=window.prompt("Уникальный ID реально отправленного платежа:");
              if(payment===null)return;
              if(!/^[A-Za-z0-9][A-Za-z0-9._:/-]{3,119}$/.test(payment.trim()))
                throw new Error("Нужен уникальный номер операции (4–120 символов).");
              if(!window.confirm("Платёж "+number(payout.amount_rub)+" ₽ действительно отправлен? Сервер должен учесть его один раз и уменьшить резерв без повторного начисления."))return;
              await api("/admin/finance/decision",{withdrawal_id:payout.id,decision:"paid",
                payment_reference:payment.trim(),note:note.value});
              notice("Фактический платёж учтён");await loadFinanceQueue();
            },"primary"));
            actions.append(action("Отклонить",async()=>{
              if(!note.value.trim())throw new Error("Укажите причину отказа.");
              if(!window.confirm("Отклонить заявку? Зарезервированные средства вернутся в доступный баланс."))return;
              await api("/admin/finance/decision",{withdrawal_id:payout.id,decision:"reject",note:note.value});
              notice("Заявка отклонена, резерв возвращён");await loadFinanceQueue();
            }));
          }
          card.append(actions);
        }
        root.append(card);
      }
    }catch(err){root.replaceChildren(make("p",err.message,"message error"));error(err.message);}
  }
  $("admin-finance-filter").addEventListener("change",loadFinanceQueue);
  $("admin-finance-reload").addEventListener("click",loadFinanceQueue);
  async function loadOfferReviewQueue(){
    const root=$("admin-offer-event-list");
    root.replaceChildren(make("p","Загружаем заявки…","muted"));
    try{
      const response=await api("/admin/mvp/events",{status:$("admin-offer-event-filter").value});
      if(state.tab!=="offer_reviews")return;
      root.replaceChildren();
      if(!response.events?.length){
        root.append(make("p","Заявок по офферам с этим статусом нет.","muted"));return;
      }
      for(const event of response.events){
        const card=make("article",undefined,"admin-offer-event-card");
        card.append(make("span",event.display_id+" · "+(event.kind==="mfo_request"?"Запрос МФО":"Отчёт по этапу"),"section-kicker"));
        card.append(make("h3",event.offer_name||"Оффер"));
        const summary=make("p",event.kind==="mfo_request"?"Запросить оффер":
          leadStageOptions[event.lead_stage]||event.lead_stage);
        card.append(summary);
        if(event.review_status==="reported")card.append(make("p","Промежуточный этап записан автоматически. Финальное подтверждение выполняется в карточке участника после обсуждения.","muted"));
        card.append(statusMark("review",event.review_status,
          reviewLabels[event.review_status]||"Неизвестное решение"));
        if(event.proof_url){
          const link=make("a","Открыть ссылку подтверждения ↗","btn ghost");
          link.href=event.proof_url;link.target="_blank";link.rel="noopener noreferrer";
          link.referrerPolicy="no-referrer";card.append(link);
        }
        if(event.has_screenshot)card.append(action("Открыть файл: "+(event.file_name||"подтверждение"),async()=>{
          const result=await api("/admin/mvp/evidence",{event_id:event.id});
          if(typeof result.data!=="string")throw new Error("Неверный формат файла");
          const bytes=Uint8Array.from(atob(result.data),character=>character.charCodeAt(0));
          const mime=/^image\/(?:png|jpeg|webp|gif)$/.test(result.mime)?result.mime:"application/octet-stream";
          const blob=new Blob([bytes],{type:mime});
          const objectUrl=URL.createObjectURL(blob);
          const preview=make("dialog");preview.className="admin-offer-evidence-dialog";
          const download=make("a","Скачать: "+(result.name||"подтверждение"),"btn primary");
          download.href=objectUrl;download.download=result.name||"evidence.bin";
          preview.append(download);
          if(mime.startsWith("image/")){
            const image=make("img");image.alt="Изображение, присланное участником";image.src=objectUrl;
            preview.append(image);
          }else{
            preview.append(make("p","Просмотр этого формата не предусмотрен. Скачайте файл для проверки.","muted"));
          }
          const close=make("button","Закрыть","btn ghost");close.type="button";
          close.addEventListener("click",()=>preview.close());
          preview.append(close);document.body.append(preview);
          preview.addEventListener("close",()=>{URL.revokeObjectURL(objectUrl);preview.remove();},{once:true});
          preview.showModal();
        }));
        if(event.review_status==="pending"){
          const note=make("textarea");note.rows=2;note.maxLength=300;
          note.placeholder="Комментарий (обязателен при отказе)";
          note.setAttribute("aria-label","Комментарий решения для "+event.display_id);
          const actions=make("div",undefined,"admin-offer-event-actions");
          actions.append(action("Подтвердить",async()=>{
            if(!window.confirm("Подтвердить результат? Это не подтверждение банковского начисления."))return;
            await api("/admin/mvp/review-event",{event_id:event.id,decision:"approve",note:note.value});
            notice("Отчёт подтверждён менеджером");await loadOfferReviewQueue();
          },"primary"),action("Отклонить",async()=>{
            if(!note.value.trim()){error("Укажите причину отклонения.");return;}
            await api("/admin/mvp/review-event",{event_id:event.id,decision:"reject",note:note.value});
            notice("Заявка отклонена");await loadOfferReviewQueue();
          }));
          card.append(note,actions);
        }else if(event.review_note)card.append(make("p","Комментарий: "+event.review_note,"muted"));
        root.append(card);
      }
    }catch(err){root.replaceChildren(make("p",err.message,"message error"));error(err.message);}
  }
  $("admin-offer-event-filter").addEventListener("change",loadOfferReviewQueue);
  $("admin-offer-event-reload").addEventListener("click",loadOfferReviewQueue);
  function navigateSection(section,{subtab,addHistory=false}={}){
    if(!Object.hasOwn(sections,section))return;
    if(!canManageOffers() && ["offers","assignments"].includes(section))return;
    const tab=subtab && subtabSection[subtab]===section?subtab:
      (subtabSection[state.tab]===section?state.tab:defaultSubtab[section]);
    if(addHistory && (section!==state.section || (tab && tab!==state.tab))){
      history.pushState({...history.state,adminSection:section,...(tab?{adminTab:tab}:{})},"",location.href);
    }
    state.section=section;
    document.querySelectorAll("[data-section]").forEach(button=>{
      if(button.dataset.section===section)button.setAttribute("aria-current","page");
      else button.removeAttribute("aria-current");
    });
    document.querySelectorAll("[data-workspace]").forEach(workspace=>{
      workspace.hidden=workspace.dataset.workspace!==section;
    });
    if(tab)setSubtab(tab);
    const overview=section==="overview";
    document.querySelector(".admin-hero").hidden=!overview;
    const intro=$("admin-screen-intro");intro.hidden=overview;
    const screen=sections[section];
    document.querySelector(".admin-topline-index").textContent="— "+screen.number;
    if(!overview){
      $("admin-screen-crumb").textContent="CONTROL CENTER / "+screen.name.toUpperCase();
      $("admin-screen-index").textContent=screen.number+" / 05";
      $("admin-screen-heading").textContent=screen.name+".";
      $("admin-screen-description").textContent=screen.description;
      $("admin-screen-symbol").textContent=screen.number;
    }
    document.title="The Affiliates — "+screen.name;
    window.scrollTo({top:0,behavior:"instant"});
    if(section==="offers")renderOffersView();
    if(section==="assignments")renderAssignmentsView();
  }
  function navigateTab(tab,addHistory=false){
    if(!Object.hasOwn(subtabSection,tab))return;
    navigateSection(subtabSection[tab],{subtab:tab,addHistory});
  }
  $("invite-form").addEventListener("submit",async e=>{
    e.preventDefault();error("");const submit=$("invite-submit");submit.disabled=true;
    try {
      const id=$("assignee").value.trim();
      if(id && (!/^[1-9][0-9]*$/.test(id) || !Number.isSafeInteger(Number(id))))throw new Error("Укажите корректный Telegram ID ответственного.");
      const candidateLabel=$("candidate-label").value.trim();
      const data=await api("/admin/invitations",{...(id?{assignee_id:Number(id)}:{}),candidate_label:candidateLabel});
      const code=data.invite_code || data.code;
      const url=data.link || data.url || (typeof code==="string" && /^ag_[a-zA-Z0-9_-]{8,48}$/.test(code) ? "https://t.me/affialite_partners_bot?start="+encodeURIComponent(code) : "");
      const result=$("invite-result");result.replaceChildren();
      result.append(make("strong",code ? "Код: "+code : "Приглашение создано"));
      if(url && /^https:\/\//.test(url)){const input=make("input");input.value=url;input.readOnly=true;input.setAttribute("aria-label","Ссылка приглашения");result.append(input);}
      show("invite-result",true);notice("Приглашение создано.");await loadDashboard();
    }catch(err){error(err.message);}finally{submit.disabled=false;}
  });
  document.querySelectorAll("[data-section]").forEach(button=>
    button.addEventListener("click",()=>navigateSection(button.dataset.section,{addHistory:true})));
  document.querySelectorAll("[data-subtab]").forEach(button=>
    button.addEventListener("click",()=>navigateTab(button.dataset.subtab,true)));
  document.querySelectorAll("[data-go-section]").forEach(button=>
    button.addEventListener("click",()=>navigateSection(button.dataset.goSection,
      {subtab:button.dataset.goSubtab,addHistory:true})));
  window.addEventListener("popstate",event=>{
    const tab=event.state?.adminTab;
    const section=event.state?.adminSection || subtabSection[tab] || "overview";
    navigateSection(section,{subtab:tab});
  });
  let searchDelay;
  $("user-query").addEventListener("input",()=>{
    clearTimeout(searchDelay);
    ++state.requests.users;
    $("users-list").replaceChildren(make("p","Поиск…","muted"));
    searchDelay=setTimeout(()=>loadUsersPage("users",1),220);
  });
  $("user-filter").addEventListener("change",()=>loadUsersPage("users",1));
  $("role-filter").addEventListener("change",()=>loadUsersPage("users",1));
  document.querySelectorAll("[data-assign-mode]").forEach(button=>
    button.addEventListener("click",()=>changeAssignmentMode(button.dataset.assignMode)));
  $("admin-assignment-offer").addEventListener("change",event=>{
    if(assignmentUI.offerId!==event.target.value){
      invalidateAssignmentPreview();
      assignmentUI.chosenUsers.clear();
    }
    assignmentUI.offerId=event.target.value;assignmentMessage("");updateAssignmentSummary();
    renderAssignmentPeople();
  });
  let assignmentSearchDelay;
  $("admin-assignment-search").addEventListener("input",()=>{
    clearTimeout(assignmentSearchDelay);
    ++state.requests.assignments;
    assignmentSearchDelay=setTimeout(()=>loadAssignmentPeople(1),220);
  });
  $("admin-assignment-role-filter").addEventListener("change",()=>loadAssignmentPeople(1));
  $("admin-assignment-offer-search").addEventListener("input",()=>renderAssignmentCatalog());
  $("admin-assignment-category-filter").addEventListener("change",()=>renderAssignmentCatalog());
  $("admin-assignment-reset-filters").addEventListener("click",()=>{
    clearTimeout(assignmentSearchDelay);
    $("admin-assignment-search").value="";
    $("admin-assignment-role-filter").value="all";
    $("admin-assignment-offer-search").value="";
    $("admin-assignment-category-filter").value="";
    renderAssignmentCatalog();
    loadAssignmentPeople(1);
    assignmentMessage("Фильтры сброшены. Выбранные назначения сохранены.");
  });
  $("admin-assignment-select-all").addEventListener("click",()=>{
    invalidateAssignmentPreview();
    if(assignmentUI.mode==="offer_to_leads"){
      const next=new Map(assignmentUI.chosenUsers);
      for(const person of assignmentUI.people)next.set(Number(person.id),person);
      if(next.size>200){assignmentMessage("За одну операцию можно выбрать не больше 200 участников.",true);return;}
      assignmentUI.chosenUsers=next;renderAssignmentPeople();
    }else{
      const next=new Set(assignmentUI.chosenOffers);
      for(const offer of filteredAssignmentOffers())next.add(offer.id);
      if(next.size>200){assignmentMessage("За одну операцию можно выбрать не больше 200 офферов.",true);return;}
      assignmentUI.chosenOffers=next;renderAssignmentCatalog();
    }
    assignmentMessage("");updateAssignmentSummary();
  });
  $("admin-assignment-clear").addEventListener("click",()=>{
    invalidateAssignmentPreview();
    if(assignmentUI.mode==="offer_to_leads"){
      assignmentUI.chosenUsers.clear();renderAssignmentPeople();
    }else{
      assignmentUI.chosenOffers.clear();renderAssignmentCatalog();
    }
    assignmentMessage("");updateAssignmentSummary();
  });
  $("admin-assignment-review").addEventListener("click",reviewAssignments);
  $("admin-bulk-cancel").addEventListener("click",()=>$("admin-bulk-confirm").close());
  $("admin-bulk-confirm").addEventListener("close",()=>{
    assignmentUI.previewPayload=null;assignmentUI.previewSignature=null;
  });
  $("admin-bulk-commit").addEventListener("click",commitAssignments);
  $("reload").addEventListener("click",async()=>{error("");try{await loadDashboard();if(state.tab==="audit")await loadAudit();notice("Данные обновлены.");}catch(e){error(e.message);}});
  $("admin-action-refresh").addEventListener("click",()=>{
    loadDashboard().catch(e=>error(e.message));
  });
  $("admin-priority-action").addEventListener("click",event=>{
    const tab=event.currentTarget.dataset.targetTab;
    if(["pending","offer_reviews","finance"].includes(tab))navigateTab(tab,true);
  });
  const catalogButton=$("mvp-catalog-anchor");
  catalogButton.id="mvp-catalog-open";
  catalogButton.addEventListener("click",()=>{error("");openOfferCatalog().catch(e=>error(e.message));});
  $("admin-primary-action").addEventListener("click",()=>navigateTab("pending",true));
  async function start(){
    // Telegram viewport/fullscreen initialization is shared by telegram-layout.js.
    if(!initData()){show("no-access",true);$("no-access-message").textContent="Откройте панель через Telegram Mini App.";return;}
    try {
      const session=await api("/session");
      const role=session.role || session.user?.role;
      state.role=role;
      state.actorId=Number(session.user?.id);
      show("admin-blogger-form",canOperate());
      const managerAccess=canManageOffers();
      document.querySelectorAll("[data-owner-admin]").forEach(el=>el.hidden=!managerAccess);
      catalogButton.hidden=!managerAccess;
      const status=session.status || session.user?.status;
      if(!["owner","admin","staff"].includes(role) || (status && !["active","approved"].includes(status))){
        show("no-access",true);return;
      }
      await loadDashboard();show("admin-app",true);document.body.classList.add("admin-authenticated");
      const tab=history.state?.adminTab;
      navigateSection(history.state?.adminSection||subtabSection[tab]||"overview",{subtab:tab});
    }catch(e){show("no-access",true);$("no-access-message").textContent=e.message;}
  }
  start();
})();
