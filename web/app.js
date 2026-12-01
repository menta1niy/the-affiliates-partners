(() => {
  "use strict";
  const $ = id => document.getElementById(id);
  const tg = window.Telegram?.WebApp;
  const roleLabels = {owner:"Владелец",admin:"Администратор",staff:"Сотрудник",referrer:"Реферер",lead:"Участник",blogger:"Блогер"};
  const statusLabels = {pending:"На рассмотрении",approved:"Подтверждён",active:"Активен",rejected:"Отклонён",blocked:"Заблокирован",invited:"Не зарегистрирован",unregistered:"Не зарегистрирован",new:"Не зарегистрирован"};
  let current = null;
  let bloggerRequestId=0;
  const kopeksMoney = value=>{
    const amount=Number(value);
    if(!Number.isSafeInteger(amount)||amount<0)return "—";
    return new Intl.NumberFormat("ru-RU",{minimumFractionDigits:2,maximumFractionDigits:2}).format(amount/100)+" ₽";
  };
  async function loadBlogger(){
    const request=++bloggerRequestId;
    try{
      const data=await api("/blogger/overview");
      if(request!==bloggerRequestId)return;
      text("blogger-id",data.display_id);
      text("blogger-channel",data.channel);
      text("blogger-invited",data.invited_count);
      text("blogger-earned",kopeksMoney(data.earned_kopeks));
      text("blogger-paid",kopeksMoney(data.paid_kopeks));
      text("blogger-available",kopeksMoney(data.available_kopeks));
      text("blogger-terms","Фиксированное размещение: "+money(data.fixed_rub)+
        " · процент от фактических выплат приглашённым: "+
        new Intl.NumberFormat("ru-RU",{maximumFractionDigits:2}).format(data.percent_bps/100)+"%.");
      $("blogger-link").value=data.active && /^blog_[A-Za-z0-9_-]{8,48}$/.test(data.invite_code)
        ?"https://t.me/affialite_partners_bot?start="+encodeURIComponent(data.invite_code):"";
      const history=$("blogger-history");history.replaceChildren();
      const labels={fixed:"Фиксированное размещение",percent:"Процентное начисление"};
      if(!data.rewards?.length){
        const info=document.createElement("p");info.className="muted";
        info.textContent="Подтверждённых начислений пока нет.";history.append(info);
      }
      for(const reward of data.rewards||[]){
        const item=document.createElement("div");item.className="participant-finance-history-item";
        const name=document.createElement("strong");
        name.textContent=kopeksMoney(reward.amount_kopeks)+" · "+(labels[reward.kind]||"Рекламное начисление");
        const status=document.createElement("small");
        status.textContent=reward.status==="paid"?"Выплачено":"Ожидает фактической выплаты";
        item.append(name,status);history.append(item);
      }
    }catch(e){
      if(request===bloggerRequestId)text("blogger-copy-feedback","Ошибка загрузки: "+e.message);
    }
  }
  let financeRequestId=0;
  let financeAvailableRub=null;
  let statisticsRequestId=0;
  const money = value => Number.isSafeInteger(Number(value))
    ? new Intl.NumberFormat("ru-RU").format(Number(value))+" ₽" : "—";
  async function loadStatistics(){
    const id=++statisticsRequestId;
    const fields=["statistics-not-started","statistics-in-work","statistics-hold",
      "statistics-available","statistics-reserved","statistics-paid","statistics-accrued"];
    for(const field of fields)text(field,"…");
    text("statistics-feedback","Обновляем статистику…");
    try{
      const result=await api("/statistics/overview");
      if(id!==statisticsRequestId)return;
      const potential=result.potential||{};
      const verified=result.verified||{};
      const mapping={
        "statistics-not-started":potential.not_started_rub,
        "statistics-in-work":potential.in_work_rub,
        "statistics-hold":potential.hold_rub,
        "statistics-available":verified.available_rub,
        "statistics-reserved":verified.reserved_rub,
        "statistics-paid":verified.paid_rub,
        "statistics-accrued":verified.accrued_rub
      };
      for(const [field,value] of Object.entries(mapping))text(field,
        Number.isSafeInteger(value)&&value>=0?money(value):"—");
      const counts=$("statistics-counts");counts.replaceChildren();
      const stages=result.stages||{};
      for(const [label,key] of [["Не начато","assigned"],["В работе","in_progress"],
        ["На проверке","submitted"],["Завершено","completed"],["Отклонено","rejected"]]){
        const item=document.createElement("div");
        const caption=document.createElement("span");caption.textContent=label;
        const value=document.createElement("strong");
        value.textContent=Number.isSafeInteger(stages[key])&&stages[key]>=0?String(stages[key]):"—";
        item.append(caption,value);counts.append(item);
      }
      text("statistics-feedback","Потенциал рассчитан по активным опубликованным офферам и личным назначениям; фактические выплаты — только по финансовому реестру.");
    }catch(e){
      if(id!==statisticsRequestId)return;
      for(const field of fields)text(field,"—");
      $("statistics-counts").replaceChildren();
      text("statistics-feedback","Не удалось загрузить статистику: "+e.message);
    }
  }
  async function loadFinance(){
    const id=++financeRequestId;
    const fields=["finance-available","finance-reserved","finance-paid","finance-accrued"];
    for(const field of fields)text(field,"Загрузка…");
    financeAvailableRub=null;
    $("finance-request-submit").disabled=true;
    $("finance-request-open").disabled=true;
    $("finance-request-amount").removeAttribute("max");
    text("finance-load-status","Проверяем подтверждённый баланс…");
    show("finance-load-status",true);
    const renderRows=(target,items,kind)=>{
      const root=$(target);root.replaceChildren();
      if(!items?.length){const p=document.createElement("p");p.className="muted";
        p.textContent="Записей пока нет.";root.append(p);return;}
      for(const entry of items){
        const item=document.createElement("div");item.className="participant-finance-history-item";
        const title=document.createElement("strong");
        title.textContent=money(entry.amount_rub);
        const detail=document.createElement("small");detail.textContent=kind==="withdrawals"
          ?("Заявка № "+entry.id.replace(/^wd_/i,"WD-").toUpperCase()+(entry.review_note?" · "+entry.review_note:""))
          :"Основание: "+entry.source_reference;
        item.append(title,
          kind==="withdrawals"
            ?statusMark("withdrawal",entry.status,withdrawalLabels[entry.status]||"Неизвестный статус")
            :statusMark("ledger","accrued","Подтверждённое начисление"),
          detail);
        if(kind==="withdrawals"&&["pending","confirmed"].includes(entry.status)){
          const link=document.createElement("a");link.className="btn ghost";
          link.href="https://t.me/AffiliatesAdmin";link.target="_blank";link.rel="noopener noreferrer";
          link.textContent="Связаться с администратором";item.append(link);
        }
        root.append(item);
      }
    };
    try{
      const data=await api("/finance/overview");
      if(id!==financeRequestId)return;
      if(!data?.balances || !["available_rub","reserved_rub","paid_rub","accrued_rub"].every(key=>
        Number.isSafeInteger(data.balances[key]) && data.balances[key]>=0))
        throw new Error("Сервер вернул неполные данные о балансе.");
      text("finance-available",money(data.balances.available_rub));
      text("finance-reserved",money(data.balances.reserved_rub));
      text("finance-paid",money(data.balances.paid_rub));
      text("finance-accrued",money(data.balances.accrued_rub));
      financeAvailableRub=data.balances.available_rub;
      $("finance-request-amount").max=String(Math.min(10000000,financeAvailableRub));
      $("finance-request-submit").disabled=financeAvailableRub<1;
      $("finance-request-open").disabled=financeAvailableRub<1;
      show("finance-load-status",false);
      text("finance-request-feedback",financeAvailableRub<1?"Запрос станет доступен после подтверждённого начисления.":"");
      renderRows("finance-withdrawals",data.withdrawals,"withdrawals");
      renderRows("finance-accruals",data.accruals,"accruals");
      const ref=data.referral;
      if(ref){
        show("participant-referral-summary",true);
        text("referral-invited",Number.isSafeInteger(ref.invited_count)&&ref.invited_count>=0
          ?new Intl.NumberFormat("ru-RU").format(ref.invited_count):"—");
        text("referral-earned",kopeksMoney(ref.earned_kopeks));
        const root=$("referral-rewards");root.replaceChildren();
        for(const reward of ref.rewards||[]){
          const item=document.createElement("div");item.className="participant-finance-history-item";
          const heading=document.createElement("strong");
          heading.textContent=kopeksMoney(reward.amount_kopeks)+" · "+reward.referred_display_id;
          const detail=document.createElement("small");
          detail.textContent="15% после фактической выплаты приглашённого";
          item.append(heading,detail);root.append(item);
        }
      }
    }catch(err){
      if(id!==financeRequestId)return;
      financeAvailableRub=null;
      $("finance-request-submit").disabled=true;
      text("finance-available","—");text("finance-reserved","—");text("finance-paid","—");text("finance-accrued","—");
      text("finance-load-status","Баланс временно недоступен. Обновите страницу и повторите попытку.");
      show("finance-load-status",true);
      text("finance-request-feedback","Запрос выплаты недоступен до загрузки подтверждённого баланса.");
    }
  }
  const gateReasons={
    underage:"Оформление недоступно до 18 лет. Реферальные приглашения остаются доступны.",
    registration:"Завершите регистрацию и дождитесь одобрения.",
    mfo_request:"Для оформления МФО сначала запросите оффер и дождитесь решения менеджера."
  };
  function unavailableReason(offer){
    return offer?.can_apply===false ? gateReasons[offer.unavailable_reason]||"Оформление сейчас недоступно." : "";
  }
  let referralRequest = 0;
  let offersRequest = 0;
  let crmStatusRequest = 0;
  let participantTabsEnabled = false;
  let participantView = "home";
  const participantViews = {home:"participant-home",offers:"participant-offers-view",statistics:"participant-statistics-view",profile:"participant-profile-view"};
  function participantNavState(){
    const state=history.state;
    return state && Object.hasOwn(participantViews,state.participantView) ? state : null;
  }
  function setParticipantView(view, addHistory = false) {
    if (!participantTabsEnabled || !Object.hasOwn(participantViews, view)) return;
    if (addHistory && view !== participantView){
      const state=participantNavState();
      const depth=Number.isSafeInteger(state?.participantNavDepth) && state.participantNavDepth>=0
        ?state.participantNavDepth:0;
      history.pushState({...history.state,participantView:view,participantNavDepth:depth+1},"",location.href);
    }
    participantView = view;
    for (const [name,id] of Object.entries(participantViews)) show(id,name===view);
    if(view==="statistics"){loadStatistics();loadParticipantEvents();}
    document.querySelectorAll("#participant-nav [data-view]").forEach(link=>{
      if(link.dataset.view===view)link.setAttribute("aria-current","page");
      else link.removeAttribute("aria-current");
    });
    document.title={
      home:"The Affiliates — Главная",
      offers:"The Affiliates — Офферы",
      statistics:"The Affiliates — Активность",
      profile:"The Affiliates — Профиль"
    }[view];
    try { if(view==="home") tg?.BackButton?.hide(); else tg?.BackButton?.show(); } catch {}
    window.scrollTo({top:0,behavior:"instant"});
  }
  function focusPayoutSection(){
    const panel=$("participant-finance-panel");
    if(!panel || panel.hidden)return;
    requestAnimationFrame(()=>{
      if(participantView!=="profile" || panel.hidden)return;
      panel.scrollIntoView({behavior:"smooth",block:"start"});
      const request=$("finance-request-open");
      (request.disabled?$("participant-finance-heading"):request).focus({preventScroll:true});
    });
  }
  function setParticipantTabsEnabled(enabled) {
    participantTabsEnabled=enabled;
    show("participant-nav",enabled);
    show("participant-next-action",enabled);
    if(enabled){
      const saved=participantNavState();
      if(!saved)history.replaceState({...history.state,participantView:"home",participantNavDepth:0},"",location.href);
      setParticipantView(saved?.participantView||participantView);
    }
    else {
      for(const id of Object.values(participantViews)) show(id,true);
      try {tg?.BackButton?.hide();} catch {}
    }
  }
  document.querySelectorAll("[data-view],[data-go-view]").forEach(link=>link.addEventListener("click",event=>{
    if(!participantTabsEnabled)return;
    event.preventDefault();setParticipantView(link.dataset.view||link.dataset.goView,true);
    if(link.hasAttribute("data-focus-payout"))focusPayoutSection();
    if(link.hasAttribute("data-focus-referral"))requestAnimationFrame(()=>{
      if(participantView!=="profile")return;
      const referral=$("referral-panel");
      if(referral && !referral.hidden){
        referral.scrollIntoView({behavior:"smooth",block:"start"});
        referral.querySelector("h2")?.setAttribute("tabindex","-1");
        referral.querySelector("h2")?.focus({preventScroll:true});
      }
    });
  }));
  document.querySelectorAll("[data-scroll-target]").forEach(link=>link.addEventListener("click",event=>{
    const target=$(link.dataset.scrollTarget);
    if(!target || target.hidden)return;
    event.preventDefault();
    target.scrollIntoView({behavior:"smooth",block:"start"});
    const heading=target.querySelector("[tabindex='-1']");
    heading?.focus({preventScroll:true});
  }));
  // Delegation also covers direction cards created after the API response.
  // Telegram supports ?text= drafts, but some iOS entry points may drop them.
  document.addEventListener("click",event=>{
    const link=event.target?.closest?.("[data-support-link]");
    if(!link)return;
    const draft=link.dataset.requestDraft;
    if(!draft && (!tg?.openTelegramLink || !tg?.initData))return;
    event.preventDefault();
    const url=draft?link.href+(link.href.includes("?")?"&":"?")+"text="+encodeURIComponent(draft):link.href;
    try{
      if(tg?.openTelegramLink && tg?.initData)tg.openTelegramLink(url);
      else window.open(url,"_blank","noopener,noreferrer");
    }catch{window.open(url,"_blank","noopener,noreferrer");}
  });
  addEventListener("popstate",event=>setParticipantView(event.state?.participantView||"home"));
  try {tg?.BackButton?.onClick?.(()=>{
    if(!participantTabsEnabled||participantView==="home")return;
    if((participantNavState()?.participantNavDepth||0)>0)history.back();
    else setParticipantView("home",true);
  });} catch {}
  function homeOverviewReset(){
    show("participant-home-activity",false);
    $("participant-home-activity-list").replaceChildren();
  }
  function updateHomeOverview(){
    // History belongs in Activity. Do not duplicate or populate it on Home.
    homeOverviewReset();
    renderParticipantActivity();
  }
  const actions={opened:"Открыл предложение",started:"Приступил к заданию",submitted:"Отправил заявку"};
  const applicationStageLabels={applied:"Заявка отправлена",meeting_scheduled:"Назначена встреча",picked_up:"Получено",target_done:"Целевое действие выполнено",credited:"Подтверждено CRM",paid:"Выплата отмечена CRM"};
  function initData() {
    if (tg?.initData) return tg.initData;
    for (const part of [location.hash.slice(1),location.search.slice(1)]) {
      const value = new URLSearchParams(part).get("tgWebAppData");
      if (value) return value;
    }
    return "";
  }
  async function api(path, values = {}) {
    const result = await fetch("/partners/api" + path, {method:"POST",cache:"no-store",credentials:"same-origin",headers:{"Content-Type":"application/json"},body:JSON.stringify({initData:initData(),...values})});
    const data = await result.json().catch(() => ({}));
    if (!result.ok) throw new Error(data.error || data.message || "Ошибка запроса (" + result.status + ")");
    return data;
  }
  function show(id, visible) { $(id).hidden = !visible; }
  function error(message) { $("error").textContent = message || "";show("error",Boolean(message)); }
  function text(id,value) { $(id).textContent = value == null || value === "" ? "—" : String(value); }
  function statusInfo(status) {
    const key = String(status || "unregistered").toLowerCase();
    const descriptions = {pending:"Вход обновляется. Повторно откройте кабинет.",approved:"Аккаунт активен. Все опубликованные офферы доступны в каталоге.",active:"Аккаунт активен. Вы можете выбрать любой опубликованный оффер.",rejected:"Доступ отклонён. Для уточнения причины обратитесь к команде.",blocked:"Доступ к аккаунту приостановлен.",invited:"Примите условия для моментального доступа к каталогу.",unregistered:"Примите условия для моментального доступа к каталогу."};
    return {key,label:statusLabels[key] || key,description:descriptions[key] || "Для уточнения статуса обратитесь к администратору."};
  }
  function displayRegistrationId(user){
    if(typeof user?.display_id==="string" && /^L-[0-9]{6,}$/.test(user.display_id))return user.display_id;
    const numeric=Number(user?.internal_id);
    if(!Number.isSafeInteger(numeric)||numeric<=0)return "—";
    return ["lead","referrer"].includes(user?.role)
      ?"L-"+String(numeric).padStart(6,"0")
      :String(numeric);
  }
  function referralUrl(response) {
    // Invite codes come from the authorized server endpoint. Never copy
    // arbitrary remote URLs into a participant's referral invitation.
    const code=response?.code || response?.invite_code;
    if (typeof code === "string" &&
        (/^[A-Z0-9]{6}$/.test(code)||/^ref_[a-zA-Z0-9_-]{8,48}$/.test(code)))
      return "https://t.me/affialite_partners_bot?start=" + encodeURIComponent(code);
    return "";
  }
  async function loadReferral() {
    const request = ++referralRequest;
    const eligible=["lead","referrer"].includes(current?.role||current?.user?.role);
    show("referral-panel",eligible);
    if(!eligible)return;
    $("referral-link").value="";
    $("copy-referral").disabled=true;
    text("referral-message","Получаем вашу реферальную ссылку…");
    try {
      const result = await api("/invitations/referral");
      if(request !== referralRequest) return;
      const link = referralUrl(result);
      if (!link || !/^https:\/\//i.test(link)) throw new Error("Сервис не вернул ссылку");
      $("referral-link").value = link;
      $("copy-referral").disabled=false;
      text("referral-message","Ссылка готова — её можно скопировать и отправить.");
    } catch(e){
      if(request===referralRequest)
        text("referral-message","Не удалось получить реферальную ссылку: "+e.message);
    }
  }
  function offerMessage(message, kind = "empty", retry = null) {
    const el = $("offers");
    el.replaceChildren();
    const panel=document.createElement("div");panel.className="participant-offer-state participant-offer-state-"+kind;
    const mark=document.createElement("span");mark.className="participant-state-mark";mark.setAttribute("aria-hidden","true");
    mark.textContent=kind==="error"?"!":"○";
    const heading=document.createElement("h3");
    heading.textContent=kind==="error"?"Не удалось загрузить офферы":kind==="filtered"?"По этому фильтру пока пусто":"Офферы пока не назначены";
    const paragraph=document.createElement("p");paragraph.className="participant-empty";paragraph.textContent=message;
    panel.append(mark,heading,paragraph);
    if(typeof retry==="function"){
      const button=document.createElement("button");button.type="button";button.className="btn primary";button.textContent=kind==="filtered"?"Показать все":"Повторить попытку";
      button.addEventListener("click",retry);panel.append(button);
    }
    el.append(panel);
  }
  function offerLoading(){
    const el=$("offers");el.replaceChildren();
    const list=document.createElement("div");list.className="participant-offer-skeletons";
    list.setAttribute("role","status");list.setAttribute("aria-label","Загружаем ваши офферы");
    const caption=document.createElement("p");caption.className="muted";caption.textContent="Загружаем ваши офферы…";
    list.append(caption);
    for(let i=0;i<2;i++){
      const card=document.createElement("div");card.className="participant-offer-skeleton";card.setAttribute("aria-hidden","true");
      for(let j=0;j<3;j++){const line=document.createElement("span");line.className="participant-skeleton-line";card.append(line);}
      list.append(card);
    }
    el.append(list);
  }
  function taskNotice(message) {
    const element = $("task-notice");
    element.textContent = message || "";
    element.hidden = !message;
  }
  function safeHttpsUrl(value) {
    if (typeof value !== "string" || value.length > 2048 || /[\\\u0000-\u001f\u007f]/.test(value)) return "";
    try {
      const url = new URL(value);
      if (url.protocol !== "https:" || !url.hostname || url.username || url.password) return "";
      return url.href;
    } catch { return ""; }
  }
  function renderPublishedInstructions(item, offer) {
    // Only consume CRM's explicitly published snapshot; never render draft fields.
    const published = offer.published_instruction;
    if (!published || typeof published !== "object" || Array.isArray(published)) return;
    const text = typeof published.text === "string" ? published.text.slice(0, 12000) : "";
    if (text) {
      const paragraph = document.createElement("p");
      paragraph.className = "published-instruction-text";
      paragraph.textContent = text;
      item.append(paragraph);
    }
    const images = Array.isArray(published.images) ? published.images.slice(0, 12) : [];
    const gallery = document.createElement("div");
    gallery.className = "published-instruction-images";
    images.forEach(entry => {
      const url = safeHttpsUrl(typeof entry === "string" ? entry : entry?.url);
      if (!url) return;
      const img = document.createElement("img");
      img.src = url;
      img.alt = typeof entry?.alt === "string" ? entry.alt.slice(0, 160) : "Иллюстрация к инструкции";
      img.loading = "lazy";
      img.referrerPolicy = "no-referrer";
      gallery.append(img);
    });
    if (gallery.childElementCount) item.append(gallery);
    const links = Array.isArray(published.links) ? published.links.slice(0, 20) : [];
    const list = document.createElement("div");
    list.className = "published-instruction-links";
    links.forEach(entry => {
      const url = safeHttpsUrl(typeof entry === "string" ? entry : entry?.url);
      if (!url) return;
      const link = document.createElement("a");
      link.href = url;
      link.textContent = typeof entry?.label === "string" ? entry.label.slice(0, 160) : "Открыть материал";
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      link.referrerPolicy = "no-referrer";
      list.append(link);
    });
    if (list.childElementCount) item.append(list);
  }
  function renderOffers(offers) {
    const el=$("offers");el.replaceChildren();
    if (!offers.length) {offerMessage("CRM не назначила вам доступных предложений.");return;}
    {
      const list = document.createElement("div");list.className="offer-list";
      offers.forEach(offer => {
        if (!offer || typeof offer !== "object") return;
        const item = document.createElement("article");item.className="offer-item";
        const title = document.createElement("h3");title.textContent=String(offer.name || offer.title || "Предложение без названия");
        const summary = document.createElement("p");summary.textContent=offer.published_instruction ? "Опубликованная инструкция CRM:" : String(offer.instructions || "Инструкция CRM не указана.");
        item.append(title,summary);
        renderPublishedInstructions(item,offer);
        const details=[offer.advertiser ? "Рекламодатель: "+offer.advertiser : "",offer.type ? "Тип: "+offer.type : "",offer.target_action ? "Целевое действие: "+offer.target_action : ""].filter(Boolean);
        if(details.length){const info=document.createElement("p");info.className="muted";info.textContent=details.join(" · ");item.append(info);}
        const offerUrl=safeHttpsUrl(offer.referral_url);
        if (offerUrl) {
          const link=document.createElement("a");link.className="btn ghost";link.textContent="Перейти к предложению ↗";link.href=offerUrl;link.target="_blank";link.rel="noopener noreferrer";link.referrerPolicy="no-referrer";item.append(link);
        }
        if(offer.id !== undefined && offer.id !== null){
          const form=document.createElement("form");form.className="task-report";
          const selection=document.createElement("select");selection.setAttribute("aria-label","Действие по заданию");
          Object.entries(actions).forEach(([value,label])=>{const option=document.createElement("option");option.value=value;option.textContent=label;selection.append(option);});
          const note=document.createElement("input");note.placeholder="Комментарий (необязательно)";note.maxLength=1000;note.setAttribute("aria-label","Комментарий к действию");
          const submit=document.createElement("button");submit.className="btn primary";submit.type="submit";submit.textContent="Сообщить о действии";
          const feedback=document.createElement("p");feedback.className="muted";feedback.setAttribute("role","status");
          form.append(selection,note,submit,feedback);
          let sending=false;
          form.addEventListener("submit",async event=>{
            event.preventDefault();if(sending)return;
            sending=true;submit.disabled=true;submit.setAttribute("aria-busy","true");
            const original=submit.textContent;submit.textContent="Отправляем…";
            taskNotice("");feedback.textContent="Отправляем отчёт…";
            try{
              await api("/tasks/report",{offer_id:String(offer.id),action:selection.value,note:note.value});
              feedback.textContent="Отчёт принят. Ожидайте подтверждения CRM.";
              taskNotice("Отчёт принят. Подтверждение результата ожидается от CRM.");note.value="";
              await loadTasks();
            }catch(e){feedback.textContent="Не удалось отправить отчёт: "+e.message;}
            finally{submit.textContent=original;submit.disabled=false;submit.removeAttribute("aria-busy");sending=false;}
          });
          item.append(form);
        }
        list.append(item);
      });
      el.append(list);return;
    }
  }
  async function loadOffers() {
    const request=++offersRequest;
    offerMessage("Загружаем назначенные предложения из CRM…");
    try {
      const result=await api("/offers");
      if(request!==offersRequest)return;
      if(!result || !Array.isArray(result.offers))throw new Error("Сервер вернул неполный список предложений.");
      renderOffers(result.offers);
    } catch(e) {
      if(request===offersRequest)offerMessage("Не удалось получить предложения из CRM: "+e.message+". Обновите данные для повторной попытки.");
    }
  }
  function renderHistory(history){
    const container=$("task-history");container.replaceChildren();
    if(!history.length){const p=document.createElement("p");p.className="muted";p.textContent="Отправленных отчётов пока нет.";container.append(p);return;}
    history.forEach(record=>{const item=document.createElement("div");item.className="history-entry";
      const heading=document.createElement("strong");heading.textContent=actions[record.action]||"Действие участника";
      const info=document.createElement("p");info.className="muted";info.textContent="Задание: "+record.offer_id+" · "+new Date(record.created_at*1000).toLocaleString("ru-RU")+" · Отчёт отправлен";
      item.append(heading,info);if(record.note){const note=document.createElement("p");note.textContent=record.note;item.append(note);}container.append(item);
    });
  }
  const manualStages={
    available:{label:"Доступен",symbol:"○",next:"Изучите условия и возьмите оффер в работу, чтобы начать выполнение."},
    assigned:{label:"Не начато",symbol:"○",next:"Изучите условия оффера и инструкцию перед выполнением действия."},
    in_progress:{label:"В работе",symbol:"◷",next:"Продолжайте выполнять условия оффера. Если возник вопрос, уточните его у администратора."},
    submitted:{label:"На проверке",symbol:"↻",next:"Ожидайте проверки администратором. Это не подтверждение результата банком."},
    completed:{label:"Завершено",symbol:"✓",next:"Администратор отметил задание завершённым. Это не подтверждение банковского начисления или выплаты."},
    rejected:{label:"Отклонено",symbol:"×",next:"Посмотрите комментарий администратора и уточните причину отклонения."}
  };
  const leadStageLabels={
    application_sent:"Отправил заявку",meeting_scheduled:"Назначена встреча",
    product_received:"Продукт получен",account_opened:"Счёт открыт",loan_issued:"Займ получен"
  };
  let manualEvents=[];
  let participantEventsRequest=0;
  let participantEventsLoadError=false;
  let activeDetailOfferId=null;
  let offerTimelineRequest=0;
  let participantActivityVersion=0;
  function offerLogoUrl(offer){
    const url=offer?.logo_url;
    return typeof url==="string" && /^\/partners\/api\/offer-logo\/[a-f0-9]{64}$/.test(url)?url:"";
  }
  function attachOfferLogo(card,offer){
    const url=offerLogoUrl(offer);
    if(!url)return;
    const img=document.createElement("img");
    img.className="offer-logo-watermark";img.src=url;img.alt="";
    img.loading="lazy";img.decoding="async";img.setAttribute("aria-hidden","true");
    card.prepend(img);card.classList.add("has-offer-logo");
  }
  let offerArtworkSequence=0;
  function offerArtworkCategory(offer){
    const description=String(offer?.category||"")+" "+String(offer?.name||"");
    for(const category of ["rko","mfo","hr","cards"]){
      if(categoryFilters[category].pattern.test(description))return category;
    }
    // Unknown banking categories get a neutral card illustration, not a
    // fabricated bank logo or invented offer conditions.
    return "cards";
  }
  function appendOfferArtwork(card,offer){
    const category=offerArtworkCategory(offer);
    const original=document.querySelector('[data-home-category="'+category+'"] .participant-category-art svg');
    if(!original)return;
    const artwork=document.createElement("span");
    artwork.className="participant-card-art";
    artwork.setAttribute("aria-hidden","true");
    const svg=original.cloneNode(true);
    // Each inline SVG owns its gradient IDs: clones must not reference the
    // first Home SVG's paint server across multiple catalogue cards.
    const renamed=new Map();
    const suffix="-offer-art-"+(++offerArtworkSequence);
    svg.querySelectorAll("[id]").forEach(node=>{
      const previous=node.id;
      renamed.set(previous,previous+suffix);
      node.id=previous+suffix;
    });
    if(renamed.size){
      svg.querySelectorAll("*").forEach(node=>{
        for(const attribute of Array.from(node.attributes)){
          const value=attribute.value.replace(/url\(#([^)]+)\)/g,(match,id)=>
            renamed.has(id)?"url(#"+renamed.get(id)+")":match);
          if(value!==attribute.value)node.setAttribute(attribute.name,value);
        }
      });
    }
    svg.setAttribute("focusable","false");
    artwork.append(svg);
    card.dataset.visualCategory=category;
    card.append(artwork);
  }
  let manualOffers=[];
  let manualFilter="all";
  let manualSort="recent";
  let manualCategory="";
  const categoryFilters={
    rko:{label:"РКО",pattern:/(?:рко|расч[её]тн|бизнес[\s-]*сч[её]т|расч[её]тно[\s-]*кассов)/i},
    mfo:{label:"МФО",pattern:/(?:мфо|микрофинанс|микрозайм|займ)/i},
    hr:{label:"HR",pattern:/(?:\bhr\b|курьер|ваканси|рекрут|персонал|трудоустрой|подбор кадров)/i},
    cards:{label:"КАРТЫ",pattern:/(?:карт|дебетов|кредитн)/i}
  };
  const directionGuides={
    hr:{
      eyebrow:"РАБОТА / HR",title:"Работа курьером",
      description:"Хотите устроиться курьером? Администратор расскажет об актуальных вакансиях, требованиях и условиях в вашем городе.",
      note:"Доступность и размер вознаграждения зависят от города и условий предложения.",
      action:"Узнать о работе курьером",
      draft:"Здравствуйте! Расскажите, пожалуйста, подробнее о работе курьером и условиях в моём городе."
    },
    mfo:{
      eyebrow:"МИКРОФИНАНСЫ / МФО",title:"Актуальные предложения МФО",
      description:"Напишите администратору, чтобы получить актуальные ставки, доступные программы и порядок работы с МФО.",
      note:"Реальные предложения МФО доступны только в соответствии с их условиями и порядком согласования.",
      action:"Запросить актуальные ставки",
      draft:"Здравствуйте! Подскажите, пожалуйста, актуальные ставки и доступные офферы по МФО."
    }
  };
  // The other two tiles must also remain useful when there are no published
  // offers; these are informational routes, not fabricated catalogue entries.
  const emptyBankGuides={
    rko:{
      eyebrow:"БИЗНЕС / РКО",title:"Предложения РКО",
      description:"По этому направлению пока нет опубликованных предложений. Администратор подскажет, когда появятся актуальные офферы для расчётных счетов.",
      note:"Вознаграждения и условия появятся в каталоге только после публикации настоящего предложения.",
      action:"Уточнить наличие офферов",
      draft:"Здравствуйте! Подскажите, пожалуйста, есть ли сейчас доступные офферы РКО и когда появятся новые?"
    },
    cards:{
      eyebrow:"БАНКОВСКИЕ КАРТЫ",title:"Предложения по картам",
      description:"По этому направлению пока нет опубликованных предложений. Уточните у администратора актуальные программы по банковским картам.",
      note:"Ставки и сроки проверки будут показаны в каталоге после публикации реального оффера.",
      action:"Уточнить наличие офферов",
      draft:"Здравствуйте! Подскажите, пожалуйста, какие актуальные офферы по банковским картам доступны сейчас?"
    }
  };
  function offerMatchesHomeCategory(offer,category){
    const filter=categoryFilters[category];
    return Boolean(filter && filter.pattern.test(String(offer?.category||"")+" "+String(offer?.name||"")));
  }
  function updateHomeCategoryCounts(offers){
    for(const category of Object.keys(categoryFilters)){
      const node=document.querySelector('[data-home-category-count="'+category+'"]');
      if(!node)continue;
      if(!Array.isArray(offers)){
        node.textContent="Не загружено";
        continue;
      }
      const count=offers.filter(offer=>offerMatchesHomeCategory(offer,category)).length;
      // The Home must not present an empty category as a dead end.
      // Zero is never replaced with a fictional published offer.
      node.textContent=count?"Доступно "+count
        :category==="hr"?"Узнать о работе"
        :category==="mfo"?"Уточнить ставки"
        :"Уточнить наличие";
    }
  }
  function offerDisplayStage(offer){
    return offer?.is_assigned===false && offer.stage==="assigned" ? "available" : offer?.stage;
  }
  function stageLabel(stage){
    return (manualStages[stage]||manualStages.assigned).label;
  }
  const reviewLabels={pending:"Ожидает решения менеджера",approved:"Подтверждено менеджером",
    rejected:"Отклонено менеджером"};
  function eventTimestamp(value){
    const date=new Date(Number(value)*1000);
    return Number.isSafeInteger(Number(value))&&Number(value)>0&&!Number.isNaN(date.getTime())
      ?date.toLocaleString("ru-RU",{day:"2-digit",month:"2-digit",hour:"2-digit",minute:"2-digit"})
      :"Время не указано";
  }
  function relatedOfferName(event){
    return manualOffers.find(offer=>offer.id===event.offer_id)?.name||event.offer_name||"Оффер";
  }
  function stageEventDescription(event){
    return event.kind==="mfo_request"?"Запрос согласования МФО":
      leadStageLabels[event.lead_stage]||"Отчёт по этапу";
  }
  function offerEventEntries(events){
    const entries=[];
    for(const event of events){
      entries.push({key:event.id+":send",time:event.created_at,offer_id:event.offer_id,
        title:stageEventDescription(event)+" — отправлено на проверку",
        detail:event.file_name?"Файл: "+event.file_name:"Ожидает решения менеджера"});
      if(event.reviewed_at&&event.review_status!=="pending"){
        entries.push({key:event.id+":review",time:event.reviewed_at,offer_id:event.offer_id,
          title:(event.review_status==="approved"?"Подтверждено: ":"Отклонено: ")+stageEventDescription(event),
          detail:event.review_note||"Решение администратора"});
      }
    }
    return entries;
  }
  function participantActivityEntries(){
    const entries=offerEventEntries(manualEvents);
    for(const offer of manualOffers){
      if(!offer.is_assigned||!Number.isSafeInteger(Number(offer.status_updated_at)))continue;
      entries.push({key:"offer:"+offer.id,time:offer.status_updated_at,offer_id:offer.id,
        title:(offer.stage==="assigned"?"Назначен оффер":offer.stage==="in_progress"?"Оффер в работе":
               offer.stage==="submitted"?"Оффер на проверке":offer.stage==="completed"?"Оффер завершён":"Обновлён статус оффера"),
        detail:offer.name||"Предложение"});
    }
    entries.sort((a,b)=>Number(b.time)-Number(a.time)||String(b.key).localeCompare(String(a.key)));
    return entries;
  }
  function makeTimelineEntry(entry,interactive=false){
    const row=document.createElement("article");row.className="participant-timeline-entry";
    const title=document.createElement("strong");title.textContent=entry.title;
    const detail=document.createElement("p");detail.textContent=entry.detail;
    const date=document.createElement("time");date.textContent=eventTimestamp(entry.time);
    if(interactive){
      row.classList.add("participant-activity-card");
      const content=document.createElement("div");content.className="participant-activity-card-content";
      content.append(title,detail,date);
      row.append(content);
      const offer=manualOffers.find(item=>item.id===entry.offer_id);
      if(offer){
        appendOfferArtwork(row,offer);
        const footer=document.createElement("div");footer.className="participant-activity-card-footer";
        const open=document.createElement("button");open.type="button";open.className="btn ghost participant-activity-open";
        open.textContent="Открыть оффер →";
        open.addEventListener("click",()=>{setParticipantView("offers",true);openOfferDetail(offer);});
        footer.append(open);row.append(footer);
      }
    }else{
      row.append(title,detail,date);
    }
    return row;
  }
  function renderParticipantActivity(){
    const root=$("participant-activity-timeline");
    if(root){
      root.replaceChildren();
      const entries=participantActivityEntries().slice(0,35);
      if(entries.length){
        const list=document.createElement("div");list.className="participant-activity-feed";
        entries.forEach(entry=>list.append(makeTimelineEntry(entry,true)));
        root.append(list);
      }else{
        const empty=document.createElement("p");empty.className="muted";
        empty.textContent=participantEventsLoadError
          ?"Не удалось загрузить историю. Обновите раздел или попробуйте позже."
          :"Пока нет изменений по вашим офферам.";
        root.append(empty);
      }
    }
    const home=$("participant-home-activity-list");
    if(home&&!home.closest("section")?.hidden){
      const entries=participantActivityEntries().slice(0,3);
      if(entries.length){
        home.replaceChildren();
        for(const entry of entries){
          const row=document.createElement("div");row.className="participant-home-activity-item";
          const body=document.createElement("div");
          const title=document.createElement("strong");title.textContent=relatedOfferName(entry);
          const description=document.createElement("span");description.textContent=entry.title;
          body.append(title,description);
          const date=document.createElement("time");date.textContent=eventTimestamp(entry.time);
          row.append(body,date);home.append(row);
        }
      }
    }
  }
  async function loadParticipantEvents(){
    const request=++participantEventsRequest;
    try{
      const result=await api("/mvp/my-events");
      if(request!==participantEventsRequest)return;
      manualEvents=Array.isArray(result.events)?result.events:[];
      participantEventsLoadError=false;
    }catch{
      if(request!==participantEventsRequest)return;
      // An unavailable activity service must not prevent access to offers.
      manualEvents=[];
      participantEventsLoadError=true;
    }
    renderParticipantActivity();
  }
  const withdrawalLabels={pending:"На рассмотрении",confirmed:"Подтверждена, ожидает платежа",
    rejected:"Отклонена",paid:"Выплачена"};
  function statusMark(source,code,label){
    const group=document.createElement("span");group.className="status-source";
    group.dataset.source=source;group.dataset.status=code||"unknown";
    const name=document.createElement("span");name.className="status-source-name";
    name.textContent=({offer:"Оффер",review:"Проверка",crm:"CRM",withdrawal:"Вывод средств",
      ledger:"Финансовый реестр"})[source]||"Статус";
    const value=document.createElement("strong");value.className="status-source-value";
    value.textContent=label||"Статус не указан";
    group.append(name,value);return group;
  }
  function offerStatus(offer){
    const stage=offerDisplayStage(offer);
    const info=manualStages[stage]||manualStages.assigned;
    const status=document.createElement("span");status.className="pill participant-offer-status";
    status.dataset.status=stage||"assigned";
    const symbol=document.createElement("span");symbol.className="participant-status-symbol";symbol.setAttribute("aria-hidden","true");symbol.textContent=info.symbol;
    const label=document.createElement("span");label.textContent=info.label;
    status.append(symbol,label);
    if(stage==="completed")status.title="Ручная отметка администратора — не банковское подтверждение";
    return status;
  }
  function nextOfferAction(stage){
    const row=document.createElement("p");row.className="participant-offer-next";
    const descriptions={
      available:"Выбрать предложение",
      assigned:"Прочитать условия",
      in_progress:"Продолжить выполнение",
      submitted:"Ожидает проверки",
      completed:"Отмечено администратором",
      rejected:"Уточнить причину"
    };
    const description=document.createElement("span");
    description.textContent=descriptions[stage]||descriptions.assigned;
    row.append(description);
    row.title=(manualStages[stage]||manualStages.assigned).next;
    return row;
  }
  function offerCardAction(offer){
    // This button only opens the authorized details; no task state is changed.
    if(unavailableReason(offer))return "Посмотреть условия →";
    return ({
      available:"Изучить условия →",
      assigned:"Изучить условия →",
      in_progress:"Продолжить →",
      submitted:"Проверить статус →",
      completed:"Посмотреть результат →",
      rejected:"Уточнить причину →"
    })[offerDisplayStage(offer)]||"Подробнее →";
  }
  function offerPayment(value){
    const amount=Number(value);
    return value!==null&&value!==undefined&&value!==""&&Number.isFinite(amount)&&amount>=0
      ?new Intl.NumberFormat("ru-RU",{maximumFractionDigits:0}).format(amount)+" ₽":"—";
  }
  function offerExternalLink(value){
    const url=safeHttpsUrl(value);
    if(!url)return null;
    const link=document.createElement("a");
    link.className="btn primary participant-offer-link";
    link.textContent="Перейти к предложению ↗";
    link.href=url;link.target="_blank";link.rel="noopener noreferrer";link.referrerPolicy="no-referrer";
    return link;
  }
  const offerDialog=$("participant-offer-dialog");
  const offerDialogContent=$("participant-offer-dialog-content");
  function closeOfferDialog(){activeDetailOfferId=null;++offerTimelineRequest;if(offerDialog.open)offerDialog.close();}
  $("participant-offer-close").addEventListener("click",closeOfferDialog);
  offerDialog.addEventListener("click",event=>{if(event.target===offerDialog)closeOfferDialog();});
  offerDialog.addEventListener("close",()=>{activeDetailOfferId=null;++offerTimelineRequest;});
  async function showParticipantEvidence(event){
    const result=await api("/mvp/evidence",{event_id:event.id});
    if(typeof result.data!=="string")throw new Error("Файл не получен");
    const raw=Uint8Array.from(atob(result.data),ch=>ch.charCodeAt(0));
    const imageMime=/^image\/(?:png|jpeg|webp|gif)$/.test(result.mime)?result.mime:null;
    const blob=new Blob([raw],{type:imageMime||"application/octet-stream"});
    const objectUrl=URL.createObjectURL(blob);
    const dialog=document.createElement("dialog");dialog.className="participant-offer-dialog participant-evidence-dialog";
    dialog.setAttribute("aria-label","Просмотр подтверждающего файла");
    const close=document.createElement("button");close.type="button";close.className="btn ghost";
    close.textContent="Закрыть";close.addEventListener("click",()=>dialog.close());
    const name=document.createElement("h3");name.textContent=result.name||"Подтверждение";
    const download=document.createElement("a");download.className="btn primary";
    download.href=objectUrl;download.download=result.name||"evidence.bin";
    download.textContent="Скачать файл";
    dialog.append(close,name);
    if(imageMime){
      const image=document.createElement("img");image.alt="Ваше подтверждение";
      image.src=objectUrl;image.style.maxWidth="100%";image.style.height="auto";
      dialog.append(image);
    }else{
      const note=document.createElement("p");note.className="muted";
      note.textContent="Этот формат можно скачать и открыть в подходящем приложении.";
      dialog.append(note);
    }
    dialog.append(download);document.body.append(dialog);
    dialog.addEventListener("close",()=>{URL.revokeObjectURL(objectUrl);dialog.remove();},{once:true});
    dialog.showModal();
  }
  function renderOfferTimeline(section,events){
    section.replaceChildren();
    const title=document.createElement("h3");title.textContent="История оформления";
    section.append(title);
    if(!events.length){
      const empty=document.createElement("p");empty.className="muted";
      empty.textContent="Этапы ещё не отправлялись. Они появятся здесь по мере оформления.";
      section.append(empty);return;
    }
    const ordered=[...events].sort((a,b)=>Number(a.created_at)-Number(b.created_at)||String(a.id).localeCompare(String(b.id)));
    for(const event of ordered){
      const entry=document.createElement("article");entry.className="participant-timeline-entry";
      const heading=document.createElement("strong");heading.textContent=stageEventDescription(event);
      const stamp=document.createElement("time");stamp.textContent="Отправлено "+eventTimestamp(event.created_at);
      entry.append(heading,stamp,statusMark("review",event.review_status,
        reviewLabels[event.review_status]||"Ожидает проверки"));
      if(event.has_screenshot){
        const file=document.createElement("button");file.type="button";file.className="btn ghost";
        file.textContent="Открыть файл: "+(event.file_name||"подтверждение");
        const feedback=document.createElement("p");feedback.className="muted";
        file.addEventListener("click",async()=>{
          file.disabled=true;feedback.textContent="Загружаем файл…";
          try{await showParticipantEvidence(event);feedback.textContent="";}
          catch(e){feedback.textContent="Не удалось открыть файл: "+e.message;}
          finally{file.disabled=false;}
        });
        entry.append(file,feedback);
      }
      if(event.reviewed_at){
        const date=document.createElement("time");date.textContent="Решение "+eventTimestamp(event.reviewed_at);
        entry.append(date);
      }
      if(event.review_note){
        const note=document.createElement("p");note.textContent="Комментарий: "+event.review_note;
        entry.append(note);
      }
      section.append(entry);
    }
  }
  async function loadOfferTimeline(offerId,section,token){
    try{
      const response=await api("/mvp/my-events",{offer_id:offerId});
      if(activeDetailOfferId===offerId&&token===offerTimelineRequest&&offerDialog.open)
        renderOfferTimeline(section,Array.isArray(response.events)?response.events:[]);
    }catch(e){
      if(activeDetailOfferId===offerId&&token===offerTimelineRequest&&offerDialog.open){
        const fallback=document.createElement("p");fallback.className="muted";
        fallback.textContent="История временно недоступна. Повторите открытие оффера.";
        section.replaceChildren(fallback);
      }
    }
  }
  function offerWorkflowGuide(offer){
    const section=document.createElement("details");
    section.className="participant-offer-workflow";
    const heading=document.createElement("summary");heading.textContent="Как выполнить предложение";
    const list=document.createElement("ol");
    const restricted=Boolean(unavailableReason(offer));
    const requiresApproval=Boolean(offer.requires_request&&!offer.mfo_approved);
    const steps=[
      ["Изучите условия","Проверьте целевое действие, инструкцию, ставку и срок проверки."],
      requiresApproval
        ?["Запросите доступ","Отправьте запрос на оффер МФО и дождитесь решения менеджера."]
        :["Выполните действие","Перейдите к предложению по ссылке, если доступ разрешён."],
      ["Отметьте этап","Выберите выполненный этап; файл любого формата до 10 МБ можно приложить по желанию."],
      ["Дождитесь решения","Отчёт рассматривает менеджер. Ручной статус не означает банковское начисление."]
    ];
    if(restricted&&!requiresApproval){
      steps[1]=["Устраните ограничение","Проверьте требование доступа перед продолжением."];
    }
    if(offer.stage==="completed"){
      steps[2]=["Результат отмечен","Администратор отметил задание завершённым. Это ещё не финансовое подтверждение."];
      steps[3]=["Проверьте начисления","Подтверждённые средства учитываются отдельно в финансовом разделе."];
    }else if(offer.stage==="rejected"){
      steps[2]=["Изучите отказ","Посмотрите комментарий администратора к заданию."];
      steps[3]=["Уточните дальнейшие действия","Обратитесь к администратору перед новой отправкой."];
    }else if(offer.latest_event?.review_status==="pending"&&offer.latest_event?.kind==="stage"){
      steps[2]=["Отчёт отправлен","Действие ожидает рассмотрения менеджером."];
    }
    steps.forEach(([name,description],index)=>{
      const item=document.createElement("li");
      const label=document.createElement("strong");label.textContent=name;
      const detail=document.createElement("span");detail.textContent=description;
      item.append(label,detail);
      if(index===1&&restricted)item.classList.add("is-blocked");
      list.append(item);
    });
    section.append(heading,list);
    return section;
  }
  function openOfferDetail(offer){
    activeDetailOfferId=offer.id;
    const timelineToken=++offerTimelineRequest;
    offerDialogContent.replaceChildren();
    const title=document.createElement("h2");
    title.id="participant-offer-dialog-title";title.textContent=offer.name||"Предложение";
    const category=document.createElement("p");category.className="participant-offer-category";
    category.textContent=offer.category||"Банковское предложение";
    const status=offerStatus(offer);
    const values=document.createElement("div");values.className="participant-offer-details";
    values.append(offerDetail("СТАВКА ЗА ДЕЙСТВИЕ",offerPayment(offer.payout_rub),"participant-offer-payment"),
      offerDetail("СРОК ПРОВЕРКИ",offer.hold_days==null?"Не указан":String(offer.hold_days)+" дн."));
    const target=offerDetail("ЧТО НУЖНО СДЕЛАТЬ",offer.target_action||"Уточните у администратора","participant-offer-target");
    values.append(target);
    const notice=document.createElement("p");notice.className="participant-offer-warning";
    notice.textContent="Вознаграждение начисляется только после проверки условий. Отметка этапа не означает выплату.";
    const fullNext=document.createElement("p");fullNext.className="participant-offer-full-next";
    const fullNextTitle=document.createElement("strong");fullNextTitle.textContent="Что дальше";
    const fullNextText=document.createElement("span");fullNextText.textContent=(manualStages[offerDisplayStage(offer)]||manualStages.assigned).next;
    fullNext.append(fullNextTitle,fullNextText);
    offerDialogContent.append(category,title,status,fullNext,values,notice);
    if(offer.instructions){
      const section=document.createElement("section");section.className="participant-offer-instruction-section";
      const heading=document.createElement("h3");heading.textContent="Инструкция";
      const content=document.createElement("p");content.className="participant-offer-instructions";content.textContent=offer.instructions;
      section.append(heading,content);offerDialogContent.append(section);
    }
    if(offer.note){
      const section=document.createElement("section");section.className="participant-offer-instruction-section";
      const heading=document.createElement("h3");heading.textContent="Комментарий администратора";
      const content=document.createElement("p");content.className="participant-offer-note";content.textContent=offer.note;
      section.append(heading,content);offerDialogContent.append(section);
    }
    if(Array.isArray(offer.lead_stages)&&offer.lead_stages.length){
      const section=document.createElement("details");section.className="participant-offer-instruction-section participant-offer-stages-details";
      const heading=document.createElement("summary");heading.textContent="Этапы оформления";
      const list=document.createElement("ol");list.className="participant-offer-stage-list";
      for(const code of offer.lead_stages){
        if(!Object.hasOwn(leadStageLabels,code))continue;
        const item=document.createElement("li");item.textContent=leadStageLabels[code];list.append(item);
      }
      section.append(heading,list);
      const hint=document.createElement("p");hint.className="participant-offer-stage-hint";
      hint.textContent="Выберите выполненный этап ниже. Файл подтверждения необязателен.";
      section.append(hint);offerDialogContent.append(section);
    }
    offerDialogContent.append(offerWorkflowGuide(offer));
    if(offer.can_apply===true && !offer.requires_request && !offer.is_assigned &&
       !["completed","rejected"].includes(offer.stage)){
      const start=document.createElement("button");start.type="button";
      start.className="btn primary participant-offer-start";
      start.textContent="Взять оффер в работу";
      start.addEventListener("click",async()=>{
        start.disabled=true;start.textContent="Открываем доступ…";
        try{
          await api("/mvp/start",{offer_id:offer.id});
          closeOfferDialog();await loadManualOverview();
        }catch(e){
          start.disabled=false;start.textContent="Повторить";
          error("Не удалось взять оффер в работу: "+e.message);
        }
      });
      offerDialogContent.append(start);
    }
    const eligible=offer.can_apply===true||
      (offer.unavailable_reason==="mfo_request" && offer.requires_request===true);
    if(eligible&&offer.requires_request&&!offer.mfo_approved&&
       !["completed","rejected"].includes(offer.stage)){
      const request=document.createElement("button");request.type="button";
      request.className="btn primary participant-offer-request";
      request.textContent="Запросить оффер";
      request.disabled=offer.latest_event?.review_status==="pending"&&offer.latest_event?.kind==="mfo_request";
      if(request.disabled)request.textContent="Запрос на рассмотрении";
      request.addEventListener("click",async()=>{
        if(request.disabled)return;
        request.disabled=true;request.setAttribute("aria-busy","true");
        request.textContent="Отправляем запрос…";
        try{
          await api("/mvp/submit",{kind:"mfo_request",offer_id:offer.id});
          closeOfferDialog();await loadManualOverview();
        }catch(e){
          request.disabled=false;request.textContent="Повторить запрос";
          error("Не удалось отправить запрос МФО: "+e.message);
        }finally{request.removeAttribute("aria-busy");}
      });
      offerDialogContent.append(request);
    }
    if(offer.requires_request){
      const support=document.createElement('a');support.className='btn ghost';support.href='https://t.me/AffiliatesAdmin';support.target='_blank';support.rel='noopener noreferrer';support.textContent='По вопросам МФО — @AffiliatesAdmin →';offerDialogContent.append(support);
    }
    if(offer.can_apply===true && offer.is_assigned!==false &&
       (!offer.requires_request||offer.mfo_approved) &&
       !["completed","rejected"].includes(offer.stage)){
      const section=document.createElement("section");section.className="participant-offer-report";
      section.append(document.createElement("hr"));
      const title=document.createElement("h3");title.textContent="Сообщить о результате";
      const hint=document.createElement("p");hint.textContent="Отметьте выполненный этап. Файл можно не прикладывать — если потребуется, его запросит поддержка.";
      section.append(title,hint);
      const form=document.createElement("form");form.className="participant-offer-report-form";
      const stageLabel=document.createElement("label");stageLabel.textContent="Этап выполнения";
      const stages=document.createElement("select");stages.required=true;
      const pendingStage=offer.latest_event?.kind==="stage"&&offer.latest_event?.review_status==="pending";
      for(const code of offer.lead_stages||[]){
        if(!Object.hasOwn(leadStageLabels,code))continue;
        const option=document.createElement("option");option.value=code;option.textContent=leadStageLabels[code];stages.append(option);
      }
      if(offer.next_stage && [...stages.options].some(option=>option.value===offer.next_stage)){
        stages.value=offer.next_stage;
      }
      stageLabel.append(stages);
      const fileLabel=document.createElement("label");fileLabel.textContent="Подтверждение (необязательно, любой формат, до 10 МБ)";
      const file=document.createElement("input");file.type="file";
      fileLabel.append(file);
      const note=document.createElement("p");note.className="participant-offer-report-hint";
      note.textContent="Файл доступен только вам и уполномоченным сотрудникам. Начисление происходит отдельно от отметки этапа.";
      const submit=document.createElement("button");submit.type="submit";submit.className="btn primary";
      submit.textContent="Отправить на проверку";
      const message=document.createElement("p");message.className="participant-form-feedback";message.setAttribute("role","status");
      if(!stages.options.length||pendingStage){
        submit.disabled=true;file.disabled=true;stages.disabled=true;
        message.textContent=pendingStage?"Ваша отметка ожидает проверки менеджера.":"Все этапы уже подтверждены.";
      }
      form.append(stageLabel,fileLabel,note,submit,message);
      let sending=false;
      form.addEventListener("submit",async event=>{
        event.preventDefault();if(sending)return;
        sending=true;submit.disabled=true;submit.setAttribute("aria-busy","true");
        const original=submit.textContent;
        submit.textContent="Проверяем и отправляем…";
        message.textContent="Отправляем отметку этапа менеджеру…";
        try{
          const values={kind:"stage",offer_id:offer.id,lead_stage:stages.value};
          const uploaded=file.files?.[0];
          if(uploaded){
            if(uploaded.size<1||uploaded.size>10_000_000)throw new Error("Размер файла должен быть от 1 байта до 10 МБ.");
            const encoded=await new Promise((resolve,reject)=>{
              const reader=new FileReader();
              reader.onload=()=>resolve(String(reader.result).split(",")[1]||"");
              reader.onerror=()=>reject(new Error("Не удалось прочитать файл"));
              reader.readAsDataURL(uploaded);
            });
            values.file={name:uploaded.name,data:encoded};
          }
          await api("/mvp/submit",values);
          message.textContent="Отчёт отправлен. Ожидайте решения менеджера.";
          closeOfferDialog();await loadManualOverview();
        }catch(e){message.textContent="Не удалось отправить отчёт: "+e.message;}
        finally{
          sending=false;submit.disabled=false;submit.textContent=original;
          submit.removeAttribute("aria-busy");
        }
      });
      section.append(form);offerDialogContent.append(section);
    }
    // An actionable MFO approval request must not be followed by a contradictory
    // disabled 'Недоступно' action. Server-side eligibility is still enforced.
    const denied=offer.requires_request&&offer.unavailable_reason==="mfo_request"
      ?"":unavailableReason(offer);
    if(denied){
      const hint=document.createElement("p");hint.className="participant-offer-blocked-hint";hint.textContent=denied;
      const button=document.createElement("button");button.className="btn participant-offer-unavailable";
      button.type="button";button.disabled=true;button.textContent="Недоступно";
      offerDialogContent.append(hint,button);
      if(offer.unavailable_reason!=="underage"&&participantTabsEnabled){
        const action=document.createElement("button");action.type="button";action.className="btn ghost participant-offer-profile-action";
        action.textContent="Перейти в профиль →";
        action.addEventListener("click",()=>{closeOfferDialog();setParticipantView("profile",true);});
        offerDialogContent.append(action);
      }
    }else{
      const link=offerExternalLink(offer.referral_url);
      if(link)offerDialogContent.append(link);
    }
    if(offer.is_assigned||offer.latest_event){
      const history=document.createElement("details");
      history.className="participant-offer-timeline-disclosure";
      const summary=document.createElement("summary");summary.textContent="История этапов";
      const timeline=document.createElement("section");
      timeline.className="participant-offer-activity participant-offer-timeline";
      const loading=document.createElement("p");loading.className="muted";
      loading.textContent="Загружаем историю этапов…";
      timeline.append(loading);history.append(summary,timeline);
      offerDialogContent.append(history);
      // Fetch each offer's own complete (bounded) history, not the global latest.
      queueMicrotask(()=>loadOfferTimeline(offer.id,timeline,timelineToken));
    }
    if(!offerDialog.open)offerDialog.showModal();
  }
  function renderManualOffers(){
    const root=$("offers");root.replaceChildren();
    let offers=manualOffers.filter(offer=>(manualFilter==="all"||offerDisplayStage(offer)===manualFilter)
      && (!manualCategory || offerMatchesHomeCategory(offer,manualCategory)));
    offers=[...offers];
    if(manualSort==="payout_desc")offers.sort((a,b)=>(Number(b.payout_rub)||0)-(Number(a.payout_rub)||0));
    else if(manualSort==="name")offers.sort((a,b)=>String(a.name||"").localeCompare(String(b.name||""),"ru"));
    // Recent uses the authorized server's original assignment order.
    const direction=manualFilter==="all"
      ?directionGuides[manualCategory]||(!offers.length?emptyBankGuides[manualCategory]:null)
      :null;
    // On a guided HR/MFO landing, the admin action comes before status tools.
    show("offer-controls",manualOffers.length>0 && !direction);
    const offersHeading=$("offers-heading");
    if(offersHeading){
      offersHeading.firstChild.textContent=manualCategory?"Направление ":"Все ";
      offersHeading.querySelector("em").firstChild.textContent=manualCategory
        ?categoryFilters[manualCategory]?.label||"офферы":"офферы";
    }
    text("offer-filter-count",direction&&!offers.length
      ?"В этом направлении пока нет опубликованных офферов — условия можно уточнить ниже."
      :"Показано "+offers.length+" из "+manualOffers.length);
    show("offer-filter-count",!(direction&&!offers.length));
    show("participant-category-active",Boolean(manualCategory));
    if(manualCategory)text("participant-category-active-name",categoryFilters[manualCategory]?.label||"");
    if(direction){
      const guide=document.createElement("article");guide.className="participant-direction-guide";
      const eyebrow=document.createElement("span");eyebrow.className="participant-direction-eyebrow";eyebrow.textContent=direction.eyebrow;
      const title=document.createElement("h2");title.textContent=direction.title;
      const description=document.createElement("p");description.textContent=direction.description;
      const note=document.createElement("p");note.className="participant-direction-note";note.textContent=direction.note;
      const link=document.createElement("a");link.className="btn primary participant-direction-action";
      link.href="https://t.me/AffiliatesAdmin";link.target="_blank";link.rel="noopener noreferrer";
      link.dataset.supportLink="";link.dataset.requestDraft=direction.draft;
      link.textContent=direction.action+" ↗";
      const hint=document.createElement("details");hint.className="participant-direction-draft";
      const hintHeading=document.createElement("summary");hintHeading.textContent="Текст обращения к администратору";
      const hintCopy=document.createElement("p");hintCopy.textContent=direction.draft;
      const copy=document.createElement("button");copy.type="button";
      copy.className="btn ghost participant-direction-copy";copy.textContent="Скопировать текст";
      const feedback=document.createElement("span");feedback.className="participant-direction-copy-feedback";
      feedback.setAttribute("role","status");feedback.setAttribute("aria-live","polite");
      copy.addEventListener("click",async()=>{
        try{
          if(!navigator.clipboard?.writeText)throw new Error("clipboard unavailable");
          await navigator.clipboard.writeText(direction.draft);
          feedback.textContent="Текст скопирован. Откройте чат и вставьте сообщение.";
        }catch{
          const selection=window.getSelection();
          const range=document.createRange();range.selectNodeContents(hintCopy);
          selection?.removeAllRanges();selection?.addRange(range);
          feedback.textContent="Текст выделен — скопируйте его вручную.";
        }
      });
      hint.append(hintHeading,hintCopy,copy,feedback);
      guide.append(eyebrow,title,description,note,link,hint);
      root.append(guide);
    }
    if(!offers.length){
      if(direction)return;
      offerMessage(manualOffers.length?"По выбранному фильтру пока нет предложений. Сбросьте фильтр или выберите другое направление.":"В каталоге пока нет опубликованных офферов.",manualOffers.length?"filtered":"empty",manualOffers.length?()=>{
        manualFilter="all";
        manualCategory="";
        document.querySelectorAll("[data-offer-filter]").forEach(tab=>tab.setAttribute("aria-pressed",String(tab.dataset.offerFilter==="all")));
        renderManualOffers();
      }:null);
      return;
    }
    const list=document.createElement("div");list.className="offer-list";
    for(const offer of offers){
      const item=document.createElement("article");item.className="offer-item offer-editorial-dark";
      attachOfferLogo(item,offer);
      appendOfferArtwork(item,offer);
      const top=document.createElement("div");top.className="participant-offer-top";
      const heading=document.createElement("div");heading.className="participant-offer-heading";
      const category=document.createElement("span");category.className="participant-offer-category";
      category.textContent=offer.category||"Банковский оффер";
      const title=document.createElement("h3");title.textContent=offer.name||"Предложение";
      title.title=offer.name||"Предложение";
      heading.append(category,title);
      const status=offerStatus(offer);
      top.append(heading,status);
      const summary=document.createElement("div");summary.className="participant-offer-summary";
      const payment=offerDetail("СТАВКА ЗА ДЕЙСТВИЕ",offerPayment(offer.payout_rub),"participant-offer-payment");
      const target=offerDetail("ЦЕЛЕВОЕ ДЕЙСТВИЕ",offer.target_action||"Уточните условия","participant-offer-target");
      const main=document.createElement("div");main.className="participant-offer-editorial-main";
      main.append(top,target);
      summary.append(main,payment);
      const button=document.createElement("button");button.type="button";button.className="btn ghost participant-offer-detail-button";
      button.textContent=offerCardAction(offer);
      button.setAttribute("aria-label",button.textContent.replace(" →","")+": "+(offer.name||"Предложение"));
      button.addEventListener("click",()=>openOfferDetail(offer));
      const footer=document.createElement("div");footer.className="participant-offer-editorial-footer";
      // One clear next action per catalogue card; detailed terms are in the dialog.
      item.append(summary);
      if(offer.latest_event){
        const feedback=document.createElement("p");feedback.className="participant-offer-event-feedback";
        feedback.append(statusMark("review",offer.latest_event.review_status,
          reviewLabels[offer.latest_event.review_status]||"Неизвестное решение"));
        item.append(feedback);
      }
      if(unavailableReason(offer)){
        const restriction=document.createElement("div");restriction.className="participant-offer-access-status";
        const pill=document.createElement("span");pill.className="participant-offer-access-pill";pill.textContent="Недоступно";
        const explanation=document.createElement("small");explanation.textContent=unavailableReason(offer);
        restriction.append(pill,explanation);item.append(restriction);
      }
      footer.append(button);item.append(footer);list.append(item);
    }
    root.append(list);
  }
  document.querySelectorAll("[data-offer-filter]").forEach(button=>button.addEventListener("click",()=>{
    manualFilter=button.dataset.offerFilter;
    document.querySelectorAll("[data-offer-filter]").forEach(tab=>tab.setAttribute("aria-pressed",String(tab===button)));
    renderManualOffers();
  }));
  document.querySelectorAll("[data-home-category]").forEach(button=>button.addEventListener("click",()=>{
    const category=button.dataset.homeCategory;
    if(!Object.hasOwn(categoryFilters,category)||!participantTabsEnabled)return;
    manualCategory=category;
    manualFilter="all";
    document.querySelectorAll("[data-offer-filter]").forEach(tab=>
      tab.setAttribute("aria-pressed",String(tab.dataset.offerFilter==="all")));
    setParticipantView("offers",true);
    renderManualOffers();
  }));
  $("participant-category-clear").addEventListener("click",()=>{
    manualCategory="";
    renderManualOffers();
  });
  $("offer-sort").addEventListener("change",event=>{
    manualSort=event.target.value;
    event.target.title="Сортировать: "+event.target.selectedOptions[0].textContent;
    event.target.parentElement.classList.toggle("is-custom-sort",manualSort!=="recent");
    renderManualOffers();
  });
  function updateParticipantKpis(offers,stats){
    const stages={in_progress:0,submitted:0,completed:0};
    const assignedOffers=offers.filter(offer=>offer?.is_assigned!==false);
    for(const offer of assignedOffers){
      if(offer && Object.prototype.hasOwnProperty.call(stages,offer.stage))stages[offer.stage]++;
    }
    // The first card describes the public catalogue, while the remaining
    // cards describe this participant's own progress only.
    text("kpi-total",offers.length);
    text("kpi-in-progress",stages.in_progress);
    text("kpi-submitted",stages.submitted);
    text("kpi-completed",stages.completed);
    updateHomeOverview(offers);
  }
  function resetParticipantKpis(){
    for(const id of ["kpi-total","kpi-in-progress","kpi-submitted","kpi-completed"])text(id,"—");
    homeOverviewReset();
  }
  function offerDetail(label,value,className=""){
    const wrapper=document.createElement("div");
    wrapper.className="participant-offer-detail"+(className?" "+className:"");
    const name=document.createElement("span");name.textContent=label;
    const content=document.createElement("strong");content.textContent=value==null||value===""?"—":String(value);
    wrapper.append(name,content);return wrapper;
  }
  async function loadManualOverview(){
    const request=++offersRequest;
    resetParticipantKpis();
    updateHomeCategoryCounts(null);
    show("offer-controls",false);show("offer-filter-count",false);
    offerLoading();
    try{
      const result=await api("/mvp/overview");
      if(request!==offersRequest)return;
      const root=$("offers");root.replaceChildren();
      const stats=result.statistics||{};
      const offers=Array.isArray(result.offers)?result.offers:[];
      manualOffers=offers.filter(offer=>offer&&typeof offer==="object");
      updateHomeCategoryCounts(manualOffers);
      updateParticipantKpis(manualOffers,stats);
      show("offer-controls",manualOffers.length>0);
      closeOfferDialog();
      renderManualOffers();
      loadParticipantEvents();
    }catch(e){if(request===offersRequest){
      manualOffers=[];updateHomeCategoryCounts(null);resetParticipantKpis();show("offer-controls",false);show("offer-filter-count",false);
      offerMessage("Проверьте интернет-соединение и попробуйте снова. Если ошибка повторится, обратитесь к администратору.","error",loadManualOverview);
    }}
  }
  async function loadTasks(){
    const request=++offersRequest;
    offerMessage("Загружаем задания из CRM…");
    $("task-history").textContent="Загружаем историю…";
    try{const result=await api("/tasks");if(request!==offersRequest)return;
      if(!Array.isArray(result.tasks)||!Array.isArray(result.history))throw new Error("Неполный ответ сервера");
      renderOffers(result.tasks);renderHistory(result.history);
    }catch(e){if(request===offersRequest){offerMessage("Не удалось загрузить задания: "+e.message);$("task-history").textContent="История временно недоступна.";}}
  }
  function renderCrmStatus(result){
    const container=$("crm-state");container.replaceChildren();
    const applications=result.applications,payouts=result.lead_payouts;
    if(!applications.length&&!payouts.length){const p=document.createElement("p");p.className="muted";p.textContent="CRM пока не передала статусы заявок или подтверждённые выплаты.";container.append(p);return;}
    for(const item of applications){
      const row=document.createElement("div");row.className="history-entry";
      const heading=document.createElement("strong");heading.textContent=applicationStageLabels[item.stage]||"Статус CRM";
      const details=document.createElement("p");details.className="muted";details.textContent="Оффер: "+String(item.offer_id||"—");
      row.append(statusMark("crm",item.stage,heading.textContent),details);container.append(row);
    }
    for(const payout of payouts){
      const row=document.createElement("div");row.className="history-entry";
      const heading=document.createElement("strong");
      heading.textContent=payout.reversed?"Начисление отменено CRM":payout.status==="paid"?"Выплата отмечена CRM":"Вознаграждение подтверждено CRM";
      const details=document.createElement("p");details.className="muted";
      details.textContent="Оффер: "+String(payout.offer_id||"—")+" · Сумма: "+String(payout.amount||"0")+" ₽";
      row.append(statusMark("crm",payout.reversed?"reversed":payout.status,heading.textContent),details);container.append(row);
    }
  }
  async function loadCrmStatus(){
    const request=++crmStatusRequest;
    $("crm-state").textContent="Загружаем подтверждения CRM…";
    try{const result=await api("/lead-view");if(request!==crmStatusRequest)return;
      if(!Array.isArray(result.applications)||!Array.isArray(result.lead_payouts))throw new Error("Неполный ответ CRM");
      renderCrmStatus(result);
    }catch(e){if(request===crmStatusRequest)$("crm-state").textContent="Не удалось загрузить статусы CRM: "+e.message;}
  }
  function render(session) {
    current = session;
    for(const id of ["register-legal-version","legacy-legal-version"]){
      const element=$(id);
      if(element)element.textContent=session.legal_version||"Версия не указана";
    }
    window.renderOwnerLeadPreview?.(session);
    taskNotice("");
    const user = session.user || {};
    const role = session.role || user.role || "user";
    const rawStatus = session.status || user.status || (session.registered === false ? "unregistered" : "unregistered");
    const state = statusInfo(rawStatus);
    const active=["approved","active"].includes(state.key);
    if(role==="blogger"){
      ++offersRequest;++crmStatusRequest;++referralRequest;++financeRequestId;++statisticsRequestId;
      setParticipantTabsEnabled(false);
      document.querySelector(".participant-hero").hidden=true;
      show("connect",false);show("account",false);show("register-panel",false);
      show("pending-panel",false);show("rejected-panel",false);
      show("blogger-panel",active);
      if(active)loadBlogger();
      return;
    }
    show("blogger-panel",false);++bloggerRequestId;++statisticsRequestId;
    const standalone = active && session.open_registration===true;
    if(!standalone)participantView="home";
    setParticipantTabsEnabled(standalone);
    document.querySelector(".participant-hero").hidden=standalone || !active;
    // Home is promotional; detailed progress is kept in the Activity tab.
    show("stats-section",false);
    show("participant-access-summary",!standalone);
    show("hero-cta",!standalone && active);
    $("hero-cta").href=active?"#offers-section":"#register-panel";
    $("hero-cta").firstChild.textContent=active?"Мои офферы ":"Подать заявку ";
    show("connect",false);show("account",active);
    const unregistered = ["invited","unregistered","new","not_registered"].includes(state.key);
    show("register-panel",unregistered);
    show("pending-panel",state.key==="pending");
    show("rejected-panel",state.key==="rejected");
    text("pending-internal-id",displayRegistrationId(user));
    text("rejected-internal-id",displayRegistrationId(user));
    const rejectedReason=String(user.decision_reason||"").slice(0,500);
    text("rejected-reason",rejectedReason);show("rejected-reason",state.key==="rejected"&&Boolean(rejectedReason));
    const verifiedInvite = Boolean(session.source_info?.inviter_id);
    show("register-form",unregistered && (verifiedInvite || session.open_registration===true));
    text("registration-instructions","Подтвердите условия участия — доступ ко всем опубликованным офферам откроется сразу, без одобрения администратора.");
    text("welcome",user.first_name ? "Здравствуйте, " + user.first_name : "Личный кабинет");
    text("hero-status",state.label);text("status-pill",state.label);text("status-title",state.label);
    text("status-description",unregistered && session.open_registration===true
      ? "Примите условия, чтобы сразу открыть каталог офферов."
      : state.description);
    $("status-pill").dataset.status=state.key;
    const displayName=[user.first_name,user.last_name].filter(Boolean).join(" ") || user.username || "Участник";
    text("profile-name",displayName);
    text("profile-avatar",displayName.trim().slice(0,1).toUpperCase());
    text("profile-username",user.username?"@"+user.username:"Telegram");
    text("profile-phone",session.phone||"Не предоставлен · /start в боте");
    text("profile-id",user.id);text("profile-internal-id",user.internal_id == null ? "После регистрации" : displayRegistrationId(user));text("profile-role",roleLabels[role] || role);text("profile-status",state.label);
    const canEditProfile=active && ["lead","referrer"].includes(role) && session.open_registration===true;
    show("participant-finance-panel",canEditProfile);
    show("participant-finance-entry",canEditProfile);
    show("participant-home-referral",canEditProfile);
    if(canEditProfile)loadFinance();else ++financeRequestId;
    const source = session.source_info || session.attribution || session.invitation || (user.source==="referral" ? {description:"Реферальное приглашение"} : user.source==="agency" ? {description:"Приглашение от агентства"} : {});
    const sourceLabel = typeof source === "object" ? (source.name || source.label || source.inviter_name || source.description || source.code) : source;
    text("source-title",sourceLabel || session.invited_by_name || "Не указан");
    text("source-details",typeof source === "object" ? source.description || (source.inviter_id || user.introduced_by_id ? "Приглашение подтверждено." : "Дополнительная информация не указана.") : "Информация о приглашении");
    show("admin-link",["owner","admin","staff"].includes(role) && ["approved","active"].includes(state.key));
    if (["approved","active"].includes(state.key) && session.open_registration===true){
      text("offers-description","Все опубликованные офферы и ваши личные статусы.");
      $("task-history").closest("section").hidden=true;
      $("crm-state").closest("section").hidden=true;
      loadManualOverview();
    }else if (["approved","active"].includes(state.key)){resetParticipantKpis();loadTasks();loadCrmStatus();}
    else {++offersRequest;++crmStatusRequest;resetParticipantKpis();show("offer-controls",false);show("offer-filter-count",false);offerMessage("Примите условия участия для доступа к каталогу.");$("task-history").textContent="История доступна после входа.";$("crm-state").textContent="Статусы CRM недоступны до входа.";}
    if (["approved","active"].includes(state.key)) loadReferral(); else {++referralRequest;show("referral-panel",false);}
  }
  function unregisteredStatus(key){return ["invited","unregistered","new","not_registered"].includes(key);}
  async function refresh() {
    const button = $("refresh");
    const pendingButton = $("pending-refresh");
    if(button.disabled)return;
    button.disabled=true;pendingButton.disabled=true;$("rejected-refresh").disabled=true;
    error("");
    try {
      if (!initData()) {
        current=null;
        ++financeRequestId;++statisticsRequestId;++participantEventsRequest;++bloggerRequestId;
        setParticipantTabsEnabled(false);
        closeOfferDialog();
        text("connect-heading","Откройте Mini App через бота");
        text("connect-description","Напишите /start официальному боту, поделитесь контактом, затем откройте приложение кнопкой «Кабинет» слева от поля ввода сообщений в боте.");
        show("hero-cta",false);
        taskNotice("");
        ++offersRequest;++crmStatusRequest;
        ++referralRequest;show("referral-panel",false);
        show("connect",true);show("account",false);show("register-panel",false);show("pending-panel",false);show("rejected-panel",false);
        show("blogger-panel",false);
        text("hero-status","Нужен вход через Telegram");return;
      }
      text("hero-status","Проверяем доступ…");
      const session = await api("/session");
      if (!session.user || session.source !== "telegram") throw new Error("Сессия не подтверждена сервером");
      if(session.contact_required){
        current=null;
        ++offersRequest;++crmStatusRequest;++referralRequest;++financeRequestId;++statisticsRequestId;
        ++participantEventsRequest;++bloggerRequestId;
        setParticipantTabsEnabled(false);
        closeOfferDialog();
        text("connect-heading","Поделитесь контактом");
        text("connect-description","Отправьте /start боту и нажмите «Поделиться контактом». Затем откройте приложение кнопкой «Кабинет» слева от поля ввода сообщений в боте.");
        text("hero-status","Требуется контакт Telegram");
        show("connect",true);show("account",false);show("register-panel",false);
        show("pending-panel",false);show("rejected-panel",false);
        show("blogger-panel",false);show("referral-panel",false);
        return;
      }
      render(session);
    } catch(e) {
      current=null;
      setParticipantTabsEnabled(false);
      closeOfferDialog();
      show("hero-cta",false);
      taskNotice("");
      ++offersRequest;++crmStatusRequest;++referralRequest;++financeRequestId;++statisticsRequestId;
      ++participantEventsRequest;++bloggerRequestId;
      show("account",false);show("register-panel",false);show("pending-panel",false);show("rejected-panel",false);show("referral-panel",false);
      show("blogger-panel",false);
      show("connect",true);
      error(e.message);text("hero-status","Не удалось проверить вход");
    } finally {button.disabled=false;pendingButton.disabled=false;$("rejected-refresh").disabled=false;}
  }
  $("register-form").addEventListener("submit",async event => {
    event.preventDefault();error("");
    const button=$("register-submit");button.disabled=true;
    text("registration-message","Отправляем заявку…");
    try {
      const values={adult_confirmed:$("register-adult-confirmed").checked,consent:$("consent").checked,
        legal_version:current?.legal_version,
        privacy_accepted:$("consent").checked,
        terms_accepted:$("register-terms-consent").checked};
      if(!values.privacy_accepted||!values.terms_accepted||!values.adult_confirmed)
        throw new Error("Подтвердите согласия и совершеннолетие.");
      const result=await api("/register",values);
      text("registration-message","Доступ открыт. Ваш ID: "+displayRegistrationId(result.user)+".");
      await refresh();
    } catch(e) {
      text("registration-message",e.message);
    } finally {button.disabled=false;}
  });
  $("finance-request-open").addEventListener("click",()=>{
    const open=$("participant-finance-request").hidden;
    show("participant-finance-request",open);
    $("finance-request-open").setAttribute("aria-expanded",String(open));
    if(open)$("finance-request-amount").focus();
  });
  $("participant-finance-request").addEventListener("submit",async event=>{
    event.preventDefault();
    const submit=$("finance-request-submit");submit.disabled=true;
    const field=$("finance-request-amount");
    const amount=Number(field.value);
    try{
      if(financeAvailableRub===null)throw new Error("Баланс ещё не подтверждён. Повторите загрузку.");
      if(!field.value.trim()||!Number.isSafeInteger(amount)||amount<1)
        throw new Error("Введите положительную сумму в целых рублях.");
      if(amount>financeAvailableRub)throw new Error("Сумма превышает доступный баланс.");
      if(!window.confirm("Запросить выплату "+money(amount)+"? Сумма будет зарезервирована до решения."))
        return;
      const result=await api("/finance/withdraw",{amount_rub:amount,payout_phone:$("finance-payout-phone").value,payout_bank:$("finance-payout-bank").value.trim()});
      field.value="";
      $("finance-payout-phone").value="";$("finance-payout-bank").value="";
      text("finance-request-number","Заявка № "+result.withdrawal.id.replace(/^wd_/i,"WD-").toUpperCase());
      show("finance-request-success",true);
      show("participant-finance-request",false);
      $("finance-request-open").setAttribute("aria-expanded","false");
      await loadFinance();
    }catch(e){text("finance-request-feedback",e.message);}
    finally{submit.disabled=financeAvailableRub===null || financeAvailableRub<1;}
  });
  $("copy-referral").addEventListener("click",async () => {
    const input=$("referral-link");
    const link=input.value;
    if (!link) return;
    try {
      if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(link);
      else throw new Error("Не удалось скопировать ссылку");
      text("referral-message","Ссылка скопирована.");
    } catch {input.focus();input.select();text("referral-message","Ссылка выделена — скопируйте её вручную.");}
  });
  $("blogger-copy").addEventListener("click",async()=>{
    const link=$("blogger-link").value;
    if(!link){text("blogger-copy-feedback","Рекламная ссылка сейчас недоступна.");return;}
    try{
      if(navigator.clipboard?.writeText)await navigator.clipboard.writeText(link);
      else if(tg?.showPopup){tg.showPopup({message:link,buttons:[{type:"ok"}]});return;}
      else throw new Error("Копирование недоступно");
      text("blogger-copy-feedback","Ссылка скопирована.");
    }catch(e){text("blogger-copy-feedback",e.message);}
  });
  $("refresh").addEventListener("click",refresh);
  $("pending-refresh").addEventListener("click",refresh);
  $("rejected-refresh").addEventListener("click",refresh);
  function refreshVisibleData(){
    if(document.hidden||!participantTabsEnabled||offerDialog.open||!current)return;
    if(participantView==="statistics")loadStatistics();
    loadManualOverview();
  }
  document.addEventListener("visibilitychange",()=>{
    if(!document.hidden)refreshVisibleData();
  });
  window.addEventListener("focus",refreshVisibleData);
  window.setInterval(refreshVisibleData,60_000);
  // Telegram viewport/fullscreen initialization is shared by telegram-layout.js.
  refresh();
})();
