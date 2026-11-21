import { useEffect, useRef, useState } from "react";
import {
  ArrowLeft, ArrowRight, CalendarDays, Check, ChevronRight, CircleCheck,
  Clock3, Info, ShieldCheck, SlidersHorizontal, Sparkles,
  MessageSquare, WashingMachine, Wind, Wrench,
} from "lucide-react";
import {
  clock, dateLabel, serviceDetails, weekdayLabel, machineSlots, isCurrentBooking,
  type Machine, type Service, type Slot,
} from "./data";

import {useLaundry} from './useLaundry';
import {ProfileFields,MyBookings,ComplaintPage,AdminPage,OccupiedBookingDialog,type Profile} from './LaundryForms';
import {BookingCooldownBanner,BookingCooldownDialog,PaidBookingOffer,useBookingCountdown} from './BookingCooldown';

type Selection = { machineId: number; date: string; start: number; end: number };
type Tab = "schedule" | "complaint" | "admin";
type DryerChoice = "undecided" | "add" | "skip";

function Appliance({ kind, broken = false }: { kind: Service; broken?: boolean }) {
  return <svg viewBox="0 0 64 74" fill="none" aria-hidden="true" className={`appliance ${kind} ${broken ? "broken" : ""}`}>
    <rect x="5" y="3" width="54" height="66" rx="9" fill="currentColor" opacity=".09" />
    <rect x="5" y="3" width="54" height="66" rx="9" stroke="currentColor" strokeWidth="2.5" />
    <path d="M6 19H58" stroke="currentColor" strokeWidth="2" />
    <path d="M14 11H25" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" />
    <circle cx="48" cy="11" r="2.5" fill="currentColor" />
    <circle cx="32" cy="43" r="17" fill="white" stroke="currentColor" strokeWidth="2.5" />
    {kind === "washer" ? <><path d="M18 46C23 40 29 51 35 45S45 43 47 44" stroke="currentColor" strokeWidth="2" strokeLinecap="round" /><path d="M20 51C26 47 33 57 43 50" stroke="currentColor" strokeWidth="2" strokeLinecap="round" opacity=".45" /></> : <><path d="M26 34C20 40 31 42 26 50M33 34C27 40 38 42 33 50M40 34C34 40 45 42 40 50" stroke="currentColor" strokeWidth="2" strokeLinecap="round" /></>}
    <path d="M14 70V72M50 70V72" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
    {broken && <path d="M21 31L43 54M43 31L21 54" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" />}
  </svg>;
}

function StatusBadge({ broken }: { broken: boolean }) {
  return <span className={`status-badge ${broken ? "status-broken" : "status-working"}`}>
    {broken ? <Wrench size={11} /> : <span className="status-dot" />}{broken ? "СЛОМАНА" : "Работает"}
  </span>;
}

export default function LaundryPreview({local=false}:{local?:boolean}) {
  const {data,entryCooldown,error,notice,busy,load,mutate,readDay,readUsers,role,setRole,clearFeedback}=useLaundry(local);
  const [profile,setProfile]=useState<Profile>({surname:'',dorm:'',room:''});
  const initialized=useRef('');
  const [tab, setTab] = useState<Tab>("schedule");
  const [stage, setStage] = useState<Service>("washer");
  const [date, setDate] = useState('');
  const [washerId, setWasherId] = useState(1);
  const [dryerId, setDryerId] = useState(4);
  const [wash, setWash] = useState<Selection | null>(null);
  const [dry, setDry] = useState<Selection | null>(null);
  const [dryerChoice, setDryerChoice] = useState<DryerChoice>("undecided");
  const [showPast, setShowPast] = useState(false);
  const [occupiedSelection,setOccupiedSelection]=useState<Selection|null>(null);
  const [cooldownModal,setCooldownModal]=useState<string|null>(null);
  const availableAt=data?.bookingAvailableAt??null;
  const remaining=useBookingCountdown(availableAt,data?.serverNow??0);
  const cooldownKey=data?.user&&!data.banned&&availableAt&&remaining>0?`${data.user.id}:${availableAt}`:'';
  const machineSection = useRef<HTMLElement>(null);
  const dryerOffer = useRef<HTMLElement>(null);

  useEffect(()=>{
    if(data&&initialized.current!==data.user?.id){initialized.current=data.user?.id||'';setProfile(data.profile||{surname:'',dorm:'',room:''});}
  },[data]);
  const machines=data?.machines||[];
  const today=data?.today||'',tomorrow=data?.tomorrow||'';
  const currentDate=date===today||date===tomorrow?date:today;
  function slotsFor(item:Machine,day:string):Slot[]{return machineSlots(data,item,day);}
  function firstAvailable(item:Machine,day:string){return slotsFor(item,day).find(s=>s.state==='free');}
  function dryingSlotsFor(item:Machine,day:string,end:number){return slotsFor(item,day).filter(s=>s.start>=end);}
  const preferred=machines.find(item=>item.id===(stage==="washer"?washerId:dryerId));
  const machine = (preferred?.status==='working'?preferred:machines.find(item=>item.kind===stage&&item.status==='working'))||preferred||{id:1,kind:'washer' as const,status:'working' as const,revision:1};
  const service = {...serviceDetails[stage],duration:data?.config.duration||50};
  const shownMachines = machines.filter(item => item.kind === stage);
  const allSlots = stage === "dryer" && wash ? dryingSlotsFor(machine, currentDate, wash.end) : slotsFor(machine, currentDate);
  const visibleSlots = allSlots.filter(slot => (showPast || slot.state !== "past")&&slot.state!=="broken");
  const pastCount = allSlots.filter(slot => slot.state === "past").length;
  const freeCount = allSlots.filter(slot => slot.state === "free").length;
  const selected = stage === "washer" ? wash : dry;
  const choiceComplete = Boolean(wash && (dryerChoice === "skip" || dry));
  const dryingAvailable = wash && machines.some(item => item.kind === "dryer" && item.status === "working" && dryingSlotsFor(item, currentDate, wash.end).some(slot => slot.state === "free"));
  const selectedAvailable=wash&&machines.some(m=>m.id===wash.machineId&&slotsFor(m,wash.date).some(s=>s.start===wash.start&&s.state==='free'))&&(!dry||machines.some(m=>m.id===dry.machineId&&slotsFor(m,dry.date).some(s=>s.start===dry.start&&s.state==='free')));

  function resetDryer() {
    setDry(null); setDryerChoice("undecided"); setStage("washer");
  }
  function goToTab(next: Tab) {
    setOccupiedSelection(null);clearFeedback();setTab(next); window.scrollTo({ top: 0, behavior: "auto" });
  }
  function chooseDate(next: string) {
    const viewingDryer=stage==='dryer'&&!wash;setDate(next); setWash(null); resetDryer();if(viewingDryer)setStage('dryer');setShowPast(false);
  }
  function chooseMachine(next: Machine) {
    if (next.status === "broken") return;
    if (stage === "washer") { setWasherId(next.id); setWash(null); resetDryer(); }
    else { setDryerId(next.id); setDry(null); }
  }
  function chooseSlot(slot: Slot) {
    if(slot.occupant){setOccupiedSelection({machineId:machine.id,date:currentDate,start:slot.occupant.start,end:slot.occupant.end});return;}
    if (machine.status === "broken" || slot.state !== "free" || (stage==='dryer'&&!wash)) return;
    if(cooldownKey){setCooldownModal(cooldownKey);return;}
    const value = { machineId: machine.id, date:currentDate, start: slot.start, end: slot.end };
    if (stage === "washer") {
      setWash(value); resetDryer();
      requestAnimationFrame(() => dryerOffer.current?.scrollIntoView({ block: "nearest", behavior: "auto" }));
    }
    else setDry(value);
  }
  function addDryer() {
    if (!wash) return;
    setDryerChoice("add"); setStage("dryer"); setShowPast(false);
    const first = machines.find(item => item.kind === "dryer" && item.status === "working" && dryingSlotsFor(item, currentDate, wash.end).some(slot => slot.state === "free"));
    setDryerId(dry?.machineId ?? first?.id ?? 4);
    requestAnimationFrame(() => machineSection.current?.scrollIntoView({ block: "start", behavior: "auto" }));
  }
  function skipDryer() { setDryerChoice("skip"); setDry(null); setStage("washer"); }

  const occupant=occupiedSelection&&data?.occupied.find(b=>b.machine_id===occupiedSelection.machineId&&b.date===occupiedSelection.date&&b.start===occupiedSelection.start);
  const occupiedMachine=occupiedSelection&&machines.find(m=>m.id===occupiedSelection.machineId);
  const navigation = ([
    ["schedule", "Записаться", CalendarDays],
    ["complaint", "Пожаловаться", MessageSquare],
    ["admin", "Управление", SlidersHorizontal],
  ] as const).filter(([id])=>id!=="admin"||data?.admin).map(([id, label, Icon]) => <button key={id} type="button" className={tab === id ? "active" : ""} aria-current={tab === id ? "page" : undefined} onClick={() => goToTab(id)}><Icon size={19} /><span>{label}</span></button>);

  return <div className="preview-app">
    <header className="site-header">
      <button type="button" onClick={() => goToTab("schedule")} className="brand" aria-label="Прачечная, общежитие СПбПУ 14"><span className="brand-mark">14<span>●</span></span><span className="brand-text"><span>ОБЩЕЖИТИЕ СПбПУ</span><strong>Прачечная</strong></span></button>
      <div className="header-location">Санкт-Петербург<span>МСК · UTC+3</span></div>
    </header>

    <main className="preview-main">
      {error&&<div className="feedback error" role="alert">{error}<button onClick={()=>void load()}>Повторить загрузку</button></div>}
      {notice&&<div className="feedback success" role="status">{notice}</div>}
      {data?.banned&&<div className="feedback error" role="status">Запись и обращения для вас заблокированы администратором. Ваши записи на сегодня и будущие даты отменены.<button onClick={()=>goToTab('complaint')}>Контакты администраторов</button></div>}
      {!data&&!error&&<div className="loading-local">Загружаем расписание…</div>}
      {data&&tab === "schedule" && <>
        <div className="page-heading"><h1>Запись на стирку</h1><span className="heading-icon" aria-hidden="true"><WashingMachine size={24} /></span></div>
        {data.user&&!data.banned&&!data.mine.some(booking=>isCurrentBooking(booking,data.today,data.nowMinutes))&&<PaidBookingOffer/>}
        {cooldownKey&&<BookingCooldownBanner seconds={remaining} onOpen={()=>setCooldownModal(cooldownKey)}/>}
        <section className="important-rule"><ShieldCheck size={25} /><p><strong>Приходите вовремя и забирайте вещи к концу слота.</strong><span>Отменить запись можно до начала стирки.</span></p></section>

        <MyBookings rows={data.mine} busy={busy} mutate={mutate} today={data.today} nowMinutes={data.nowMinutes}/>
        <section className="booking-toolbar" aria-label="Этапы записи и день">
          <div className="booking-steps"><button className={`booking-step ${stage === "washer" ? "current" : "complete"}`} aria-current={stage === "washer" ? "step" : undefined} onClick={() => setStage("washer")}><span className="step-number">{wash && stage === "dryer" ? <Check size={15} /> : "1"}</span><span>Стирка</span></button><ChevronRight size={16} className="step-chevron" /><button className={`booking-step ${stage === "dryer" ? "current" : ""}`} onClick={()=>{if(wash)addDryer();else{setStage('dryer');setShowPast(false);}}} aria-current={stage === "dryer" ? "step" : undefined}><span className="step-number">2</span><span>Сушка<small>по желанию</small></span></button></div>
          <div className="day-picker" aria-label="Выберите день"><CalendarDays size={18} />{[today, tomorrow].map(day => <button key={day} className={currentDate === day ? "active" : ""} disabled={stage === "dryer"&&!!wash} aria-pressed={currentDate === day} onClick={() => chooseDate(day)}>{day === today ? "Сегодня" : "Завтра"}<span>{dateLabel(day)}</span></button>)}</div>
        </section>

        {stage === "dryer" && wash && <div className="wash-chosen-strip"><CircleCheck size={20} /><p><strong>Стирка выбрана: машинка №{wash.machineId}</strong><span>{dateLabel(wash.date)} · {clock(wash.start)}–{clock(wash.end)}. Сушка доступна после {clock(wash.end)}.</span></p><button onClick={() => setStage("washer")}><ArrowLeft size={14} />Изменить</button></div>}

        <div className="booking-layout">
          <section className="machine-section" ref={machineSection} aria-labelledby="machines-title">
            <div className="section-heading"><div><span className="section-eyebrow">{stage === "washer" ? "НАЧНИТЕ С МАШИНКИ" : "ДОБАВЬТЕ СУШКУ"}</span><h2 id="machines-title">{stage === "washer" ? "Выберите машинку" : "Выберите сушку"}</h2></div><span className="section-count">{shownMachines.filter(item => item.status === "working").length} из {shownMachines.length} работают</span></div>
            <div className="machine-grid">{shownMachines.map(item => {
              const broken = item.status === "broken";
              const active = machine.id === item.id;
              const next = stage === "dryer" && wash ? dryingSlotsFor(item, currentDate, wash.end).find(slot => slot.state === "free") : firstAvailable(item, currentDate);
              return <button key={item.id} type="button" disabled={broken} aria-pressed={active} aria-label={`${service.machine} №${item.id}, ${broken ? "СЛОМАНА, запись недоступна" : "работает"}`} className={`machine-card ${active ? "selected" : ""} ${broken ? "machine-broken" : ""}`} onClick={() => chooseMachine(item)}>
                <span className="machine-card-top"><Appliance kind={item.kind} broken={broken} /><span className="machine-radio">{active && <Check size={12} strokeWidth={3} />}</span></span><strong>{service.machine} <span>№{item.id}</span></strong><StatusBadge broken={broken} /><span className="machine-next">{broken ? "Запись недоступна" : next ? <>Ближайший <b>{clock(next.start)}</b></> : "Свободных слотов нет"}</span>
              </button>;
            })}</div>
            <div className="machine-help"><Info size={16} /><p>У каждой {stage === "washer" ? "машинки" : "сушки"} своё расписание.<br />Сломанная техника недоступна для записи.</p></div>
          </section>

          <section className="time-panel" aria-labelledby="time-title">
            <div className="time-panel-heading"><div><span className="section-eyebrow">{service.machine.toUpperCase()} №{machine.id} · {service.duration} МИНУТ</span><h2 id="time-title">Выберите время {stage === "washer" ? "стирки" : "сушки"}</h2><p>{dateLabel(currentDate)}, {weekdayLabel(currentDate)}</p></div><span className="time-panel-icon">{stage === "washer" ? <WashingMachine size={23} /> : <Wind size={23} />}</span></div>
            {stage==='dryer'&&!wash&&<p className="feedback">Можно посмотреть занятые слоты. Для записи на сушку сначала выберите стирку.</p>}{currentDate===tomorrow&&!data.tomorrowOpen&&<p className="feedback">Запись на завтра открывается в 08:00 по Москве.</p>}<div className="slots-toolbar"><div className="slots-legend"><span><i className="legend-free" />Свободно</span><span><i className="legend-occupied" />Занято</span></div><span className="free-count">{freeCount} свободных</span></div>
            <div className="time-grid">{visibleSlots.map(slot => {
              const active = selected?.machineId === machine.id && selected.date === currentDate && selected.start === slot.start;
              return <button key={slot.start} type="button" disabled={(slot.state !== "free"&&!slot.occupant)||(stage==='dryer'&&!wash&&!slot.occupant)} aria-pressed={slot.occupant?undefined:active} aria-haspopup={slot.occupant?"dialog":undefined} className={`time-slot ${active ? "selected" : ""} slot-${slot.state}`} aria-label={`${service.machine} №${machine.id}, ${dateLabel(currentDate)}, ${clock(slot.start)}–${clock(slot.end)}, ${slot.state === "free" ? "свободно" : slot.occupant ? "занято" : slot.state==="locked"?"запись откроется в 08:00":"время прошло"}`} onClick={() => chooseSlot(slot)}><strong>{clock(slot.start)}</strong><span className="time-slot-state">{slot.occupant ? "Занято" : slot.state === "locked" ? "С 08:00" : slot.state === "past" ? "Время прошло" : `до ${clock(slot.end)}`}</span>{active && <Check size={16} aria-hidden="true" />}</button>;
            })}</div>
            {!visibleSlots.length && <div className="no-slots"><Clock3 size={30}/><strong>{machine.status==='broken'?'Техника сломана':stage==='dryer'?'После стирки свободного времени нет':'На сегодня доступного времени больше нет'}</strong><p>{machine.status==='broken'?'Выберите другую работающую машинку или сушку.':stage==='dryer'?'Выберите другую сушку или более раннюю стирку. Можно записаться только на стирку.':'Попробуйте другую машинку или выберите завтра.'}</p>{stage==='dryer'&&<button onClick={()=>setStage('washer')}><ArrowLeft size={15}/>Изменить время стирки</button>}</div>}
            {pastCount > 0 && <button className="past-toggle" aria-expanded={showPast} onClick={() => setShowPast(!showPast)}>{showPast ? "Скрыть прошедшее время" : `Показать прошедшее время (${pastCount})`}</button>}
            {stage === "washer" && <div className="cleaning-note"><Sparkles size={15} /><span>{data.days.find(d=>d.date===currentDate)?.blocks.map(b=>`${b.label} ${clock(b.start)}–${clock(b.end)}`).join(" · ")||"В этот день уборки нет"}</span></div>}

            {wash && stage === "washer" && dryerChoice === "undecided" && <section className="dryer-offer" ref={dryerOffer} aria-labelledby="dryer-offer-title"><span className="dryer-offer-icon"><Wind size={23} /></span><div><span className="offer-eyebrow">ШАГ 2 · ПО ЖЕЛАНИЮ</span><h3 id="dryer-offer-title">Высушим вещи после стирки?</h3><p>{dryingAvailable ? `Подберём сушку на время после ${clock(wash.end)}.` : "После этой стирки свободных сушек уже нет."}</p></div><div className="dryer-offer-actions"><button className="add-dryer" onClick={addDryer}>{dryingAvailable ? "Добавить сушку" : "Посмотреть сушки"}<ArrowRight size={15} /></button><button className="skip-dryer" onClick={skipDryer}>Только стирка</button></div></section>}

            {wash && <section className="booking-summary" aria-label="Ваша запись"><div className="summary-title"><strong>Ваша запись</strong><span>{choiceComplete ? "Всё выбрано" : stage === "dryer" ? "Осталось выбрать сушку" : "Стирка выбрана"}</span></div><div className="summary-item"><span className="summary-item-icon"><WashingMachine size={18} /></span><div><strong>Машинка №{wash.machineId}</strong><span>{dateLabel(wash.date)} · {clock(wash.start)}–{clock(wash.end)}</span></div><CircleCheck size={17} className="summary-check" /></div>{dry && <div className="summary-item"><span className="summary-item-icon dryer"><Wind size={18} /></span><div><strong>Сушка №{dry.machineId}</strong><span>{dateLabel(dry.date)} · {clock(dry.start)}–{clock(dry.end)}</span></div><CircleCheck size={17} className="summary-check" /></div>}{dryerChoice === "skip" && <div className="summary-skip"><span>Без сушки</span><button onClick={addDryer}>Добавить</button></div>}{dryerChoice === "add" && <div className="summary-skip"><span>{dry ? `Перерыв перед сушкой: ${dry.start - wash.end} мин.` : "Выберите свободный слот выше"}</span><button onClick={skipDryer}>Пропустить сушку</button></div>}<ProfileFields profile={profile} setProfile={setProfile}/><button className="confirm-button" disabled={busy||!choiceComplete||!selectedAvailable||!data.user||!!data.banned||!!cooldownKey} onClick={async()=>{if(wash&&await mutate({action:"book",machineId:wash.machineId,date:wash.date,start:wash.start,revision:data.revision,...profile,dryer:dry?{machineId:dry.machineId,start:dry.start}:null},"Запись подтверждена.")){setWash(null);resetDryer();}}}><span>{choiceComplete ? "Подтвердить запись" : "Завершите выбор выше"}</span><ArrowRight size={17} /></button><p className="confirmation-note">Стирка и сушка бронируются вместе.</p></section>}
            {!wash && <div className="selection-hint"><span><Clock3 size={18} /></span><p>Нажмите на свободное время.<br /><strong>Затем предложим добавить сушку.</strong></p></div>}
          </section>
        </div>

        <div className="bottom-rules"><Info size={17} /><p>Бесплатная запись открывается через 7 суток после бронирования. Если не сможете прийти, отмените запись до её начала.</p></div>
      </>}

      {data&&tab === "complaint"&&<ComplaintPage data={data} profile={profile} setProfile={setProfile} busy={busy} mutate={mutate}/>}
      {data&&tab === "admin"&&<AdminPage data={data} busy={busy} mutate={mutate} readDay={readDay} readUsers={readUsers} mutationError={error}/>}
    {occupant&&occupiedMachine&&<OccupiedBookingDialog booking={{...occupant,machineLabel:(occupiedMachine.kind==='washer'?'Машинка':'Сушка')+' №'+occupiedMachine.id}} onClose={()=>setOccupiedSelection(null)}/>}
    {availableAt&&cooldownKey&&(cooldownModal??entryCooldown)===cooldownKey&&<BookingCooldownDialog seconds={remaining} availableAt={availableAt} onClose={()=>setCooldownModal('')}/>}
    </main>

    <footer className="site-footer"><span>Прачечная <strong>СПбПУ 14</strong></span><span>С заботой о вашем времени<span className="footer-dot">·</span>МСК, UTC+3</span></footer>
    {local&&<div className="preview-notice local-controls"><strong>Локальная база · Telegram отключён</strong><label>Режим проверки<select aria-label="Режим проверки" disabled={busy} value={role} onChange={e=>{clearFeedback();setRole(e.target.value as 'resident'|'admin');setTab('schedule');setWash(null);resetDryer();}}><option value="resident">Жилец</option><option value="admin">Администратор</option></select></label></div>}
    <nav className="desktop-nav" aria-label="Основная навигация">{navigation}</nav>
    <nav className="mobile-nav" aria-label="Мобильная навигация">{navigation}</nav>
  </div>;
}
