/**
 * FAHMID NURSERY & PRIMARY SCHOOL
 * Financial PDF reports: the term fee statement and the full financial report.
 * All figures come from js/finance.js; this file only adds them up and draws them.
 */
'use strict';

(function () {
const INK=[22,27,58], MUTED=[105,109,135], LINE=[226,228,237], SOFT=[246,247,251], BRAND=[58,61,160],
      GREEN=[22,122,90], AMBER=[176,112,8], RED=[180,35,47], WHITE=[255,255,255];
const W=210, H=297, M=16, CW=W-2*M;
const STATUS={ paid:['Paid in full',GREEN], part:['Part paid',AMBER], arrears:['Owes past fees',RED], none:['Not paid',[196,90,60]] };

const money = n => '₦' + Math.round(n).toLocaleString('en-NG');
const pct = (a,b) => b>0 ? Math.min(100, a/b*100) : 0;
const paidOn = p => window.finance.paidOnBill(p);
// rounded down, so 100% is only printed when nothing is owed
const pctText = v => (v>0 && v<100 ? (Math.floor(v*10)/10).toFixed(1) : Math.round(v)) + '%';
const statusOf = p => p.balance<=0 ? 'paid' : p.totalPaid>0 ? 'part' : p.arrears>0 ? 'arrears' : 'none';
const plural = (n,w) => `${n.toLocaleString()} ${w}${n===1?'':'s'}`;
const today = () => new Date().toLocaleDateString('en-GB',{day:'numeric',month:'long',year:'numeric'});

let assets=null;
async function loadAssets() {
  if (assets) return assets;
  const get = async url => {
    const r = await fetch(url); if (!r.ok) throw new Error('The report design files could not be loaded. Please refresh and try again.');
    const bytes = new Uint8Array(await r.arrayBuffer()); let s='';
    for (let i=0;i<bytes.length;i+=0x8000) s+=String.fromCharCode.apply(null, bytes.subarray(i,i+0x8000));
    return btoa(s);
  };
  const [regular,bold,crest] = await Promise.all([get('vendor/fonts/FiraSans-Regular.ttf'), get('vendor/fonts/FiraSans-SemiBold.ttf'),
    get('icons/crest-receipt.png').catch(()=>null)]);
  return (assets={regular,bold,crest});
}

function newDoc(a) {
  const doc = new window.jspdf.jsPDF({unit:'mm',format:'a4',compress:true});
  for (const [file,data,style] of [['r.ttf',a.regular,'normal'],['b.ttf',a.bold,'bold']]) { doc.addFileToVFS(file,data); doc.addFont(file,'Fira',style); }
  doc.setFont('Fira','normal');
  return doc;
}

/* ── drawing helpers ── */
function text(d,str,x,y,{size=10,color=INK,bold=false,align='left',space=0}={}) {
  d.setFont('Fira',bold?'bold':'normal'); d.setFontSize(size); d.setTextColor(...color);
  // jsPDF does not allow for letter spacing when aligning, so it is only used on left-aligned labels
  d.text(str,x,y,{align,charSpace:space});
}
const box=(d,x,y,w,h,color,r=0)=>{ d.setFillColor(...color); r ? d.roundedRect(x,y,w,h,r,r,'F') : d.rect(x,y,w,h,'F'); };
const rule=(d,y,x=M,w=CW,color=LINE)=>{ d.setDrawColor(...color); d.setLineWidth(0.25); d.line(x,y,x+w,y); };
function fit(d,str,x,y,maxW,opt) {          // large figures shrink rather than spill
  let size=opt.size; d.setFont('Fira',opt.bold?'bold':'normal');
  while (size>7 && d.getStringUnitWidth(str)*size/d.internal.scaleFactor>maxW) size-=0.5;
  text(d,str,x,y,{...opt,size});
}

const SCHOOL = {
  name:'Fahmid Nursery & Primary School',
  motto:'Academic Excellence; Our Duty, Our Right',
  address:'18 Shittu Street, Adura Bus Stop, Alagbado, Lagos State',
  contacts:'+234 806 142 7297      info@fahmidschool.com.ng'
};
// The crest is 282 x 390, so its width follows its height.
function crest(d,a,x,y,h) { if (a.crest) d.addImage('data:image/png;base64,'+a.crest,'PNG',x,y,h*282/390,h,'crest','FAST'); }

/** A centred letterhead, then the report's title with the term it covers. Returns where content starts. */
function masthead(d,a,title,data) {
  crest(d,a,(W-15.9)/2,10,22);
  text(d,SCHOOL.name,W/2,40,{size:19,bold:true,color:BRAND,align:'center'});
  text(d,SCHOOL.motto,W/2,45.6,{size:9,color:MUTED,align:'center'});
  text(d,SCHOOL.address,W/2,52,{size:8.5,align:'center'});
  text(d,SCHOOL.contacts,W/2,56.4,{size:8.5,align:'center'});
  d.setDrawColor(...BRAND); d.setLineWidth(0.7); d.line(M,61,W-M,61);
  rule(d,62.4,M,CW,BRAND);
  text(d,title,M,73,{size:17,bold:true});
  text(d,`${data.term}, ${data.session} session`,W-M,69.5,{size:10.5,bold:true,align:'right'});
  text(d,`Prepared ${today()}`,W-M,74.5,{size:8.5,color:MUTED,align:'right'});
  return 80;
}

/** A section title over a fine rule. Long class names wrap instead of running into the note. */
function heading(d,y,title,note) {
  d.setFont('Fira','normal'); d.setFontSize(8.5);
  const room = note ? CW-d.getTextWidth(note)-8 : CW;
  d.setFont('Fira','bold'); d.setFontSize(12.5);
  const lines = d.splitTextToSize(title,room);
  text(d,lines,M,y,{size:12.5,bold:true});
  if (note) text(d,note,W-M,y,{size:8.5,color:MUTED,align:'right'});
  const last = y+(lines.length-1)*5.1;
  rule(d,last+2.8,M,CW,INK);
  return last+8.5;
}

// The one big picture: what is owed, and how much of the bill has come in.
function hero(d,y,s) {
  box(d,M,y,CW,49,SOFT,3);
  text(d,'STILL TO BE COLLECTED',M+8,y+11,{size:8,bold:true,color:MUTED,space:0.3});
  fit(d,money(s.owed),M+8,y+24,104,{size:30,bold:true,color:s.owed?RED:GREEN});
  text(d,s.owed ? `${plural(s.owing,'pupil')} still ${s.owing===1?'owes':'owe'} money` : 'No pupil owes any money',M+8,y+31,{size:9.5,color:MUTED});
  text(d,pctText(s.rate),W-M-8,y+24,{size:26,bold:true,color:GREEN,align:'right'});
  text(d,'of all fees billed has been paid',W-M-8,y+31,{size:9,color:MUTED,align:'right'});
  box(d,M+8,y+38,CW-16,4,LINE,2);
  if (s.rate>0) box(d,M+8,y+38,Math.max(4,(CW-16)*s.rate/100),4,GREEN,2);
  return y+49;
}

function figures(d,y,items) {
  const w=CW/items.length;
  items.forEach(([label,value,note],i)=>{
    const x=M+i*w;
    if (i) { d.setDrawColor(...LINE); d.line(x,y,x,y+19); }
    const left=i?x+5:x;
    text(d,label,left,y+4,{size:8.5,color:MUTED});
    fit(d,value,left,y+12,w-7,{size:15,bold:true});
    text(d,note,left,y+17.5,{size:7.5,color:MUTED});
  });
  return y+19;
}

function statusBar(d,y,s) {
  let x=M; const total=s.count||1;
  const used=Object.keys(STATUS).filter(k=>s.status[k]);
  used.forEach((k,i)=>{ const w=(CW-(used.length-1))*s.status[k]/total; box(d,x,y,w,7,STATUS[k][1]); x+=w+1; });
  Object.keys(STATUS).forEach((k,i)=>{
    const cx=M+i*CW/4;
    box(d,cx,y+12,2.6,2.6,STATUS[k][1],0.6);
    text(d,STATUS[k][0],cx+4.5,y+14.4,{size:8.5,color:MUTED});
    text(d,String(s.status[k]),cx,y+23,{size:15,bold:true});
    text(d,pctText(pct(s.status[k],s.count))+' of pupils',cx,y+28,{size:7.5,color:MUTED});
  });
  return y+28;
}

const tableStyle = extra => Object.assign({
  theme:'plain', margin:{left:M,right:M,top:24,bottom:20}, rowPageBreak:'avoid', showFoot:'lastPage',
  styles:{font:'Fira',fontSize:8.8,textColor:INK,cellPadding:{top:2.6,bottom:2.6,left:2.5,right:2.5},valign:'middle'},
  headStyles:{fontStyle:'bold',fontSize:7.8,textColor:MUTED,fillColor:SOFT},
  footStyles:{fontStyle:'bold',fillColor:WHITE}
}, extra);

/** A table with money columns on the right and thin lines between rows. */
function table(d,y,head,body,{foot,widths,right=[],status,draw}={}) {
  const columnStyles={}; widths.forEach((w,i)=>columnStyles[i]={cellWidth:w});
  d.autoTable(tableStyle({ startY:y, head:[head], body, foot:foot?[foot]:undefined, columnStyles,
    didParseCell:c=>{
      if (right.includes(c.column.index)) c.cell.styles.halign='right';
      if (status!==undefined && c.section==='body' && c.column.index===status) c.cell.text=[''];
    },
    didDrawCell:c=>{
      const {x,y:cy,width,height}=c.cell;
      if (c.section!=='head') { d.setDrawColor(...(c.section==='foot'?INK:LINE)); d.setLineWidth(0.2);
        const ly=c.section==='foot'?cy:cy+height; d.line(x,ly,x+width,ly); }
      if (c.section==='body' && c.column.index===status) {
        const [label,color]=STATUS[c.cell.raw];
        box(d,x+2.5,cy+height/2-1.1,2.2,2.2,color,1.1);
        text(d,label,x+6.5,cy+height/2+1.1,{size:8.2,color});
      }
      if (draw && c.section==='body') draw(c);
    }
  }));
  return d.lastAutoTable.finalY;
}

function ensure(d,y,need) { if (y+need>H-20) { d.addPage(); return 27; } return y; }

function finish(d,a,title,data) {
  const n=d.getNumberOfPages();
  for (let i=1;i<=n;i++) {
    d.setPage(i);
    if (i>1) { crest(d,a,M,7,10);
      text(d,SCHOOL.name,M+10,13.4,{size:10,bold:true,color:BRAND});
      text(d,`${title}, ${data.term}, ${data.session}`,W-M,13.4,{size:8.5,color:MUTED,align:'right'}); rule(d,19,M,CW,BRAND); }
    rule(d,H-14);
    text(d,'Confidential: for school management only',M,H-9,{size:7.5,color:MUTED});
    text(d,`Page ${i} of ${n}`,W-M,H-9,{size:7.5,color:MUTED,align:'right'});
  }
}

/* ── adding up ── */
function totals(list) {
  const s={count:list.length,billed:0,paid:0,owed:0,owing:0,status:{paid:0,part:0,arrears:0,none:0}};
  for (const p of list) { s.billed+=p.totalDue; s.paid+=paidOn(p); s.owed+=p.balance; if (p.balance>0) s.owing++; s.status[statusOf(p)]++; }
  s.rate=pct(s.paid,s.billed);
  return s;
}
function byClass(pupils) {
  const groups=new Map();
  for (const p of pupils) { const k=p.classId||p.className; if (!groups.has(k)) groups.set(k,{id:k,name:p.className||'No class',list:[]}); groups.get(k).list.push(p); }
  return [...groups.values()].map(g=>({...g,...totals(g.list)}))
    .sort((a,b)=>(a.id==='former')-(b.id==='former') || a.name.localeCompare(b.name,undefined,{numeric:true}));
}

/** Every pupil, class by class, those who owe the most first. */
function pupilLists(d,y,groups) {
  for (const g of groups) {
    y=ensure(d,y,38);
    y=heading(d,y,g.name,g.owed ? `${g.owing} of ${g.count} owing, ${money(g.owed)}` : `${plural(g.count,'pupil')}, nothing owed`)-3.5;
    const rows=[...g.list].sort((a,b)=>b.balance-a.balance||a.name.localeCompare(b.name))
      .map(p=>[p.creditIn ? `${p.name}\nless ${money(p.creditIn)} credit` : p.name, money(p.amountDue), money(p.arrears), money(p.totalPaid), money(p.balance), statusOf(p)]);
    const sum=k=>money(g.list.reduce((t,p)=>t+p[k],0));
    y=table(d,y,['Pupil','This term’s fee','Past fees owed','Paid','Balance','Status'],rows,
      {widths:[50,25,25,23,25,30],right:[1,2,3,4],status:5,foot:['Class total',sum('amountDue'),sum('arrears'),sum('totalPaid'),money(g.owed),'']})+12;
  }
  return y;
}

/* ── the two reports ── */
function buildStatement(d,a,data) {
  const s=totals(data.pupils);
  let y=masthead(d,a,'Fee Collection Statement',data);
  y=hero(d,y,s)+9;
  y=figures(d,y,[['Total fees billed',money(s.billed),'Includes past fees owed'],['Paid so far',money(s.paid),'Against this term’s bills'],['Pupils on this statement',s.count.toLocaleString(),`${s.status.paid} paid in full`]])+16;
  pupilLists(d,y,byClass(data.pupils));
  finish(d,a,'Fee Collection Statement',data);
}

function buildFullReport(d,a,data) {
  const s=totals(data.pupils), groups=byClass(data.pupils);
  const cash=data.transactions.reduce((t,x)=>t+(Number(x.amount)||0),0);
  const pastOwed=data.pupils.reduce((t,p)=>t+p.arrears,0);
  let y=masthead(d,a,'Financial Report',data);
  y=hero(d,y,s)+9;
  y=figures(d,y,[['Total fees billed',money(s.billed),'This term plus past fees'],['Paid so far',money(s.paid),'Against this term’s bills'],['Cash received',money(cash),plural(data.transactions.length,'payment')+' this term'],['Past fees billed',money(pastOwed),'Carried from earlier terms']])+12;
  y=heading(d,y,'Where pupils stand',plural(s.count,'pupil'));
  y=statusBar(d,y,s)+11;

  y=heading(d,y,'The short version');
  const worst=[...groups].sort((x,z)=>z.owed-x.owed)[0];
  const notes=[
    `For every ₦100 billed, about ₦${Math.floor(s.rate)} has been paid.`,
    s.owed ? `${worst.name} has the largest amount still owed: ${money(worst.owed)}, which is ${pctText(pct(worst.owed,s.owed))} of the total.` : 'Every bill on this report has been settled.',
    s.status.none+s.status.arrears ? `${plural(s.status.none+s.status.arrears,'pupil')} with a balance ${s.status.none+s.status.arrears===1?'has':'have'} not made any payment on this term’s bill.` : 'Every pupil with a balance has started paying.'
  ];
  for (const n of notes) { const lines=d.splitTextToSize(n,CW-6); box(d,M,y-2.2,1.4,1.4,INK,0.7); text(d,lines,M+5,y,{size:10}); y+=lines.length*5+2.5; }

  d.addPage(); y=heading(d,29,'Class by class','Share of each class’s bill that has been paid');
  y=table(d,y,['Class','Pupils','Billed','Paid','Still owed','Paid share'],
    groups.map(g=>[g.name,g.count,money(g.billed),money(g.paid),money(g.owed),pctText(g.rate)]),
    {widths:[44,16,29,29,29,31],right:[1,2,3,4],foot:['Whole school',s.count,money(s.billed),money(s.paid),money(s.owed),pctText(s.rate)],
     draw:c=>{ if (c.column.index!==5) return; const g=groups[c.row.index], {x,y:cy,height}=c.cell;
       box(d,x+15,cy+height/2-1,14,2,LINE,1); if (g.rate>0) box(d,x+15,cy+height/2-1,Math.max(2,14*g.rate/100),2,g.rate>=75?GREEN:g.rate>=40?AMBER:RED,1); }})+9;

  const methods={};
  for (const x of data.transactions) { const m=methods[x.method]||(methods[x.method]={n:0,v:0}); m.n++; m.v+=Number(x.amount)||0; }
  y=ensure(d,y,45); y=heading(d,y,'How money was paid this term');
  const list=Object.entries(methods).sort((x,z)=>z[1].v-x[1].v);
  if (!list.length) { text(d,'No payments have been recorded for this term yet.',M,y,{color:MUTED}); y+=14; }
  else y=table(d,y-3,['Payment method','Payments','Amount','Share of cash'],list.map(([k,v])=>[k,v.n,money(v.v),pctText(pct(v.v,cash))]),{widths:[78,30,40,30],right:[1,2,3]})+9;

  const top=data.pupils.filter(p=>p.balance>0).sort((x,z)=>z.balance-x.balance).slice(0,10);
  if (top.length) {
    y=ensure(d,y,25+top.length*8); y=heading(d,y,'Largest balances','Good places to start following up')-3.5;
    y=table(d,y,['Pupil','Class','Paid','Balance','Status'],top.map(p=>[p.name,p.className,money(p.totalPaid),money(p.balance),statusOf(p)]),
      {widths:[48,58,20,22,30],right:[2,3],status:4})+14;
  }

  d.addPage(); y=pupilLists(d,29,groups);
  y=ensure(d,y,48); y=heading(d,y,'What the words mean');
  for (const [term,meaning] of [['Billed','This term’s fees after any discount or extra charge, plus past fees not yet paid.'],
    ['Paid','Money counted against this term’s bills.'],['Still owed (outstanding)','The part of the bills that has not been paid.'],
    ['Past fees (arrears)','Fees left unpaid from earlier terms.'],['Cash received','All money taken in for this term, leaving out cancelled receipts.']]) {
    text(d,term,M,y,{size:9,bold:true}); text(d,meaning,M+46,y,{size:9,color:MUTED}); y+=6.5;
  }
  finish(d,a,'Financial Report',data);
}

async function makeReport(build,prefix) {
  try {
    if (!window.jspdf) throw new Error('The PDF tool did not load. Please refresh the page.');
    window.showToast?.('Preparing your report…','info',2500);
    const [data,a]=await Promise.all([gatherFinancialData(),loadAssets()]);
    if (!data.success) throw new Error(data.error);
    if (!data.pupils.length) { window.showToast?.('There are no fee records to report yet.','warning'); return; }
    const doc=newDoc(a); build(doc,a,data);
    doc.save(`${prefix}_${data.session.replace(/\//g,'-')}_${data.term}_${new Date().toISOString().split('T')[0]}.pdf`);
    window.showToast?.('Your report has been downloaded.','success');
  } catch (error) {
    console.error('Report could not be made:', error);
    window.showToast?.(`Could not make the report. ${error.message}`,'danger',8000);
  }
}
window.generateFeeStatement = () => makeReport(buildStatement,'Fee_Collection_Statement');
window.generateComprehensiveFinancialReport = () => makeReport(buildFullReport,'Financial_Report');

async function gatherFinancialData() {
  try {
    console.log('📋 Gathering financial data...');
    
    // Get current session/term
    const settings = await window.getCurrentSettings();
    const session = settings.session;
    const term = settings.term;
    
    console.log(`Session: ${session}, Term: ${term}`);
    
    // Every pupil's position, from one bulk read
    const rows = await window.finance.calculateAll(session, term);
    
    if (!rows.length) {
      return {
        success: false,
        error: 'No pupils found in system'
      };
    }
    
    const pupils = [];
    const paymentsByPupil = {};
    const transactionsByPupil = {};
    
    let totalExpected = 0;
    let totalCollected = 0;
    let totalOutstanding = 0;
    
    const statusCount = {
      paid: 0,
      partial: 0,
      owing: 0,
      owingWithArrears: 0
    };
    
    const classSummary = {};
    
    // Process each pupil
    // Former pupils are included when they still owe (or paid this term); the rest return a reason.
    for (const { id: pupilId, result, error } of rows) {
      // Never print totals that silently leave somebody out
      if (error) {
        throw new Error('Some pupils could not be read, so no report was made. Please try again.');
      }
      
        if (result.reason) {
          continue; // Skip pupils without fees configured
        }
        
        pupils.push({
          id: pupilId,
          name: result.pupilName,
          className: result.departed ? 'Former pupils' : result.className,
          classId: result.departed ? 'former' : result.classId,
          amountDue: result.amountDue,
          creditIn: result.creditIn || 0,
          arrears: result.arrears,
          totalDue: result.totalDue,
          totalPaid: result.totalPaid,
          balance: result.balance,
          status: result.status
        });
        
        // Aggregate totals
        totalExpected += result.totalDue;
        totalCollected += result.totalPaid;
        totalOutstanding += result.balance;
        
        // Status distribution
        if (result.balance === 0 && result.totalPaid > 0) {
          statusCount.paid++;
        } else if (result.totalPaid > 0 && result.balance > 0) {
          statusCount.partial++;
        } else if (result.arrears > 0) {
          statusCount.owingWithArrears++;
        } else {
          statusCount.owing++;
        }
        
        // Class-level aggregation
        const groupId = result.departed ? 'former' : result.classId;
        if (!classSummary[groupId]) {
          classSummary[groupId] = {
            className: result.departed ? 'Former pupils' : result.className,
            pupils: 0,
            expected: 0,
            collected: 0,
            outstanding: 0
          };
        }
        
        classSummary[groupId].pupils++;
        classSummary[groupId].expected += result.totalDue;
        classSummary[groupId].collected += result.totalPaid;
        classSummary[groupId].outstanding += result.balance;
        
        // Store payment record
        paymentsByPupil[pupilId] = result;
    }
    
    // Get payment transactions for timing analysis
    const encodedSession = session.replace(/\//g, '-');
    
    const transactionsSnap = await window.finance._fromServer(db.collection('payment_transactions')
      .where('session', '==', session)
      .where('term', '==', term));
    
    const cancelled = await window.finance.cancelledReceipts({ session, term });
    const transactions = [];
    const paymentMethods = {};
    const methodNames = { cash: 'Cash', bank: 'Bank Transfer', pos: 'POS / Card', online: 'Online Payment', cheque: 'Cheque' };
    
    transactionsSnap.forEach(doc => {
      const tx = doc.data();
      if (tx.reversed || cancelled.has(tx.receiptNo)) return;
      
      transactions.push({
        receiptNo: tx.receiptNo,
        pupilId: tx.pupilId,
        pupilName: tx.pupilName,
        amount: tx.amountPaid || 0,
        method: methodNames[tx.paymentMethod] || tx.paymentMethod || 'Cash',
        date: tx.paymentDate ? tx.paymentDate.toDate() : null
      });
      
      const method = methodNames[tx.paymentMethod] || tx.paymentMethod || 'Cash';
      paymentMethods[method] = (paymentMethods[method] || 0) + 1;
    });
    
    return {
      success: true,
      session,
      term,
      generatedAt: new Date(),
      pupils,
      transactions,
      summary: {
        totalPupils: pupils.length,
        totalExpected,
        totalCollected,
        totalOutstanding,
        collectionRate: totalExpected > 0 ? (totalCollected / totalExpected) * 100 : 0,
        statusCount,
        classSummary: Object.values(classSummary).sort((a, b) => a.className.localeCompare(b.className))
      },
      paymentMethods
    };
    
  } catch (error) {
    console.error('Data gathering error:', error);
    return {
      success: false,
      error: error.message
    };
  }
}
})();
