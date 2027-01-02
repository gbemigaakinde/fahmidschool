// A missing photograph shows the pupil's initial instead. "error" does not bubble, so listen on the way down.
document.addEventListener('error', function (e) {
  var img = e.target;
  if (img.tagName === 'IMG' && img.closest('.photo-frame')) img.parentElement.classList.add('img-missing');
}, true);

/* ============================================================
   0. PARTICLES
============================================================ */
(function particles(){
  const box = document.getElementById('particles');
  const count = 30;
  for(let i=0;i<count;i++){
    const p = document.createElement('div');
    p.className = 'particle';
    const size = Math.random()*2.4+1;
    p.style.width = size+'px';
    p.style.height = size+'px';
    p.style.left = Math.random()*100+'vw';
    p.style.bottom = (-10 - Math.random()*20)+'vh';
    p.style.animationDuration = (14 + Math.random()*16)+'s';
    p.style.animationDelay = (Math.random()*16)+'s';
    box.appendChild(p);
  }
})();

/* ============================================================
   1. TICKER + CLOCK
============================================================ */
const newsItems = [
  "Welcome to the 19th End-of-Session and Graduation Ceremony of Fahmid Nursery and Primary School, Lagos State.",
  "Congratulations to our graduating class! We're proud of every one of you",
  "The school has introduced an online School Management System that allows parents to access their children’s academic results and fee payment records online. By the grace of God, the system will become fully operational from next term.",
  "Fahmid School successfully commenced its Computer-Based Testing (CBT) System with a pilot phase involving our Primary 4 and Primary 5 pupils during the just-concluded term. The system will be introduced gradually to other classes after the necessary orientation.",
  "This term, we upgraded our Coding and Robotics Programme with advanced robotics kits to give our pupils more practical, hands-on learning experiences.",
  "Our Summer Coaching Programme will commence on 3rd August, 2026. We look forward to an exciting and rewarding holiday learning experience with our pupils.",
  "Admission into the 2026/2027 Academic Session is now in progress.",
  "For enquiries about our Summer Coaching Programme or admission requirements, please call or send a WhatsApp message to our school administrator on 08061427297.",
  "You can reach us on 08061427297 or 08052833869.",
  "For more information, visit our website: www.fahmidschool.com.ng",
  "Thank you for honouring our invitation. We wish you a memorable and enjoyable experience at today’s event."
];

/* Ticker speed is now distance-based, not time-based.
   TICKER_SPEED is in pixels per second — the ticker will always
   scroll at this pace, no matter how many news items you add
   or remove later. Lower the number to make it slower. */
const TICKER_SPEED = 15;

function buildTicker(){
  const track = document.getElementById('tickerTrack');
  const loopItems = newsItems.concat(newsItems);
  track.innerHTML = loopItems.map(t => `<div class="ticker-item">${t}</div>`).join('');

  requestAnimationFrame(() => {
    const singleSetWidth = track.scrollWidth / 2;
    const duration = singleSetWidth / TICKER_SPEED;
    track.style.animationDuration = duration.toFixed(1) + 's';
  });
}
buildTicker();

function updateClock(){
  const now = new Date();
  let h = now.getHours();
  const m = now.getMinutes().toString().padStart(2,'0');
  const ampm = h >= 12 ? 'PM' : 'AM';
  h = h % 12; if(h === 0) h = 12;
  document.getElementById('clock').textContent = `${h}:${m} ${ampm}`;
}
updateClock();
setInterval(updateClock, 1000);

/* ============================================================
   2. START SCREEN / FULLSCREEN
============================================================ */
const startScreen = document.getElementById('startScreen');
function enterPresentation(){
  const el = document.documentElement;
  const req = el.requestFullscreen || el.webkitRequestFullscreen || el.msRequestFullscreen;
  if(req){ try{ req.call(el); }catch(e){} }
  startScreen.classList.add('hidden');
  startScreen.removeEventListener('click', enterPresentation);
  window.removeEventListener('keydown', keyStart);
  setTimeout(fitStage, 250);
}
function keyStart(){ enterPresentation(); }
startScreen.addEventListener('click', enterPresentation);
window.addEventListener('keydown', keyStart, { once:true });

/* ============================================================
   3. PAGE DATA
   layout options: cover, simple, program, verseQuran, verseBible,
   anthemStanza, guests, medicalIntro, medical, robot, speech,
   debate, graduationEvent, graduand, end
============================================================ */
const pages = [];

pages.push({ layout:'cover', navLabel:'Cover' });

pages.push({
  layout:'simple', tag:'01 · Opening', section:'Opening Prayer', navLabel:'Opening Prayer',
  eyebrow:'We Begin', title:'In God\u2019s Name',
  subtitle:'We start the way we always do — with a prayer, and a hope that the evening goes well for everyone here.'
});

pages.push({
  layout:'verseQuran', navLabel:'Qur\u2019an Recitation',
  tag:'02 · Holy Book', section:'Recitation of the Holy Book',
  arabic: 'يَا بُنَيَّ أَقِمِ الصَّلَاةَ وَأْمُرْ بِالْمَعْرُوفِ وَانْهَ عَنِ الْمُنكَرِ وَاصْبِرْ عَلَىٰ مَا أَصَابَكَ ۖ إِنَّ ذَٰلِكَ مِنْ عَزْمِ الْأُمُورِ',
  translation:'"O my son, establish prayer, enjoin what is right, forbid what is wrong, and be patient over whatever befalls you. Indeed, that is of the matters requiring determination."',
  ref:'Surah Luqman · 31:17 (Sahih International)'
});

pages.push({
  layout:'verseBible', navLabel:'Bible Reading',
  tag:'02 · Holy Book', section:'Recitation of the Holy Book',
  verses:[
    { text:'Unless the LORD builds the house, the builders labor in vain.', ref:'Psalm 127:1' },
    { text:'The LORD bless you and keep you; the LORD make his face shine on you and be gracious to you; the LORD turn his face toward you and give you peace.', ref:'Numbers 6:24–26' }
  ]
});

pages.push({
  layout:'anthemStanza', navLabel:'Anthem — First Stanza',
  tag:'03 · National Anthem', section:'National Anthem', title:'First Stanza',
  lines:[
    'Nigeria, we hail thee,',
    'Our own dear native land,',
    'Though tribe and tongue may differ,',
    'In brotherhood, we stand,',
    'Nigerians all, and proud to serve',
    'Our sovereign Motherland.'
  ]
});
pages.push({
  layout:'anthemStanza', navLabel:'Anthem — Second Stanza',
  tag:'03 · National Anthem', section:'National Anthem', title:'Second Stanza',
  lines:[
    'Our flag shall be a symbol',
    'That truth and justice reign,',
    'In peace or battle, honour\u2019d,',
    'And this we count as gain,',
    'To hand on to our children',
    'A banner without stain.'
  ]
});

pages.push({ layout:'program', navLabel:'Welcome Dance', tag:'04 · Opening', section:'Welcome Dance', eyebrow:'Rhythm & Colour', title:'Welcome Dance', subtitle:'Our pupils open the show with colour and rhythm.' });

pages.push({ layout:'guests', navLabel:'Introduction of Guests', tag:'05 · Ceremony', section:'Introduction of Guests' });

pages.push({ layout:'program', navLabel:'Knowing Nigeria', tag:'06 · Presentation', section:'Knowing Nigeria', eyebrow:'Nursery Presentation', title:'Knowing Nigeria', subtitle:'Our nursery pupils show what they\u2019ve learned about Nigeria. Shown on the hall\u2019s main projector.' });

pages.push({ layout:'medicalIntro', navLabel:'The Medical Profession', tag:'07 · Medical Profession', section:'The Medical Profession' });

pages.push({ layout:'program', navLabel:'French Presentation', tag:'08 · Language', section:'French Presentation', eyebrow:'Bonjour', title:'French Presentation', subtitle:'A short piece in French — new words, and pronunciation the pupils have been practising for weeks.' });

pages.push({ layout:'program', navLabel:'Suru Lere Presentation', tag:'09 · Culture', section:'Suru Lere Presentation', eyebrow:'Patience & Grace', title:'Suru Lere Presentation', subtitle:'A short cultural piece on patience, performed by our pupils.' });

pages.push({ layout:'robot', navLabel:'Coding Presentation', tag:'10 · Technology', section:'Coding Presentation' });

pages.push({ layout:'speech', navLabel:'Proprietress\u2019 Speech', tag:'11 · Address', section:'Proprietress\u2019 Speech' });

pages.push({ layout:'program', navLabel:'Gbegbe Dance', tag:'12 · Dance', section:'Gbegbe Dance Presentation', eyebrow:'Traditional Rhythm', title:'Gbegbe Dance', subtitle:'Drums, energy, and a traditional dance our pupils have rehearsed for weeks.' });

pages.push({ layout:'program', navLabel:'Bata / Ewi', tag:'13 · Performance', section:'Bata / Ewi', eyebrow:'Voice & Verse', title:'Bata / Ewi', subtitle:'Talking drums and spoken word, rooted in Yoruba tradition.' });

pages.push({ layout:'program', navLabel:'Parents\u2019 Game', tag:'14 · Interaction', section:'Parents\u2019 Game', eyebrow:'Just for Fun', title:'Parents\u2019 Game', subtitle:'A quick game for our parents — today isn\u2019t only for the pupils.' });

pages.push({ layout:'program', navLabel:'Dialogue Segment', tag:'15 · Drama', section:'Dialogue Segment', eyebrow:'A Short Scene', title:'Dialogue Segment', subtitle:'A short scripted scene, a bit of humour and a small lesson.' });

pages.push({ layout:'program', navLabel:'Choreography', tag:'16 · Dance', section:'Choreography', eyebrow:'In Formation', title:'Choreography', subtitle:'A rehearsed routine, timed to the music.' });

pages.push({ layout:'program', navLabel:'African Dance', tag:'17 · Dance', section:'African Dance', eyebrow:'Afrodance', title:'African Dance', subtitle:'Upbeat, modern, and one the whole hall usually moves to.' });

pages.push({ layout:'debate', navLabel:'Debate: Garri vs Rice', tag:'18 · Debate', section:'Debate: Garri vs Rice' });

pages.push({ layout:'program', navLabel:'Nigerian Mothers', tag:'19 · Tribute', section:'Nigerian Mothers', eyebrow:'A Tribute', title:'Nigerian Mothers', subtitle:'A short tribute to Nigerian mothers.' });

pages.push({ layout:'program', navLabel:'Primary 6 Presentation', tag:'20 · Graduation', section:'Primary 6 Presentation', eyebrow:'Graduation Programme', title:'Primary 6 Presentation', subtitle:'Our senior pupils, one last time before graduation.' });
pages.push({ layout:'program', navLabel:'KG Presentation & Certificates', tag:'20 · Graduation', section:'KG Presentation & Certificates', eyebrow:'Graduation Programme', title:'KG Presentation &amp; Certificate Programme', subtitle:'Our kindergarten pupils come forward for their certificates.' });

/* ============================================================
   KG GRADUANDS — ONE BLOCK PER PUPIL
   To edit a pupil: find their block below (e.g. "KG Pupil 3"),
   then change the text between quotes after "name:" and "bio:".
   Leave everything else in the block exactly as it is.
   Each pupil's photo comes from party/kg1.png, party/kg2.png,
   and so on, matching the number in the block.
============================================================ */
pages.push({ layout:'graduand', category:'KG', index:1, total:7, img:'kg1.png',
  name:'Akinlade Anuoluwapo Darasimi',
  bio:'Akinlade Anuoluwapo Darasimi, who was born on 18th March, 2020, hails from Osun State. In school, Akinlade enjoys reading and writing, and noodles with egg is a favourite meal. One day, Akinlade hopes to serve the nation as a soldier.' });

pages.push({ layout:'graduand', category:'KG', index:2, total:7, img:'kg2.png',
  name:'Emmanuel Alebiosu Oluwasegun',
  bio:'Hailing from Ogun State, Emmanuel Alebiosu Oluwasegun was born on 16th June, 2020. He enjoys spending his time reading in school and likes eating yam and egg. Emmanuel’s ambition is to become a skilled cabinet maker in the future.' });

pages.push({ layout:'graduand', category:'KG', index:3, total:7, img:'kg3.png',
  name:'Ella Isidola Arikunayomi',
  bio:'A native of Ondo State, Ella Isidola Arikunayomi was born on 3rd March, 2020. She enjoys learning and writing while in school, and plantain with egg is her favourite meal. Ella dreams of becoming a doctor when she grows up.' });

pages.push({ layout:'graduand', category:'KG', index:4, total:7, img:'kg4.png',
  name:'Aishat Olaogun Oladuni',
  bio:'A native of Ogun State, Aishat Olaogun Oladuni was born on 11th August, 2020. Reading is one of the activities she enjoys most in school, while spaghetti and stew remain her favourite meal. She looks forward to becoming a lawyer in the future.' });

pages.push({ layout:'graduand', category:'KG', index:5, total:7, img:'kg5.png',
  name:'Ameerah Opebi Arike',
  bio:'Born on 18th September, 2020, Ameerah Opebi Arike is a native of Ogun State. She enjoys reading during school activities and especially loves eating rice and egg. As she grows older, Ameerah hopes to fulfil her dream of becoming a doctor.' });

pages.push({ layout:'graduand', category:'KG', index:6, total:7, img:'kg6.png',
  name:'Abdullahi Ahmed Akorede',
  bio:'Born on 21st April, 2019, Abdullahi Ahmed Akorede is from Niger State. Reading and writing are the school activities he enjoys most, while rice and stew top the list of his favourite foods. His ambition is to become a soldier and proudly serve his country.' });

pages.push({ layout:'graduand', category:'KG', index:7, total:7, img:'kg7.png',
  name:'Yesirat Adeleye Ayinke',
  bio:'Yesirat Adeleye Ayinke was born on 1st November, 2020, and comes from Ogun State. She enjoys reading at school and loves eating rice and stew. Her greatest aspiration is to become a caring and dedicated nurse.' });

pages.push({ layout:'program', navLabel:'Farewell', tag:'20 · Graduation', section:'Farewell', eyebrow:'Graduation Programme', title:'Farewell', subtitle:'We say goodbye to the pupils leaving Fahmid this year.' });
pages.push({ layout:'graduationEvent', navLabel:'Primary 6 Graduation Event', tag:'20 · Graduation', section:'Primary 6 Graduation Event' });

/* ============================================================
   PRIMARY 6 GRADUANDS — ONE BLOCK PER PUPIL
   Same idea as above. Photos come from party/p1.png, party/p2.png,
   and so on, matching the number in each block.
============================================================ */
pages.push({ layout:'graduand', category:'Primary 6', index:1, total:16, img:'p1.png',
  name:'Bankole Roheemo Anike',
  bio:'Born on 19th March, 2015, Bankole Roheemo Anike looks forward to becoming a doctor in the future. She enjoys reading and says she will miss everyone she met during her time in primary school. She sincerely appreciates her parents and family for their constant love and encouragement.' });

pages.push({ layout:'graduand', category:'Primary 6', index:2, total:16, img:'p2.png',
  name:'Ogunyemi Samuel Basit',
  bio:'Ogunyemi Samuel Basit, who was born on 6th February, 2014, aspires to become an engineer. Reading is one of his favourite activities, and he says he will miss everyone dearly. He is especially grateful to his parents and teachers for helping him achieve this important milestone.' });

pages.push({ layout:'graduand', category:'Primary 6', index:3, total:16, img:'p3.png',
  name:'Saubana Abdullahi Ayomide',
  bio:'Saubana Abdullahi Ayomide was born on 29th March, 2015, and hopes to become a doctor. Reading and playing are among the activities he enjoys most in school. He says he will always love his classmates and teachers and cherish the memories they shared together.' });

pages.push({ layout:'graduand', category:'Primary 6', index:4, total:16, img:'p4.png',
  name:'Shiyanbola Azeenat Abeke',
  bio:'Born on 15th January, 2016, Shiyanbola Azeenat Abeke dreams of becoming a doctor. She enjoys dancing and acting and says she loves everyone. As she celebrates her graduation, she expresses her sincere appreciation to Mrs Jayesimi and Miss Waseelah.' });

pages.push({ layout:'graduand', category:'Primary 6', index:5, total:16, img:'p5.png',
  name:'Adenike Joseph Victoria',
  bio:'Adenike Joseph Victoria was born on 6th October, 2012, and dreams of becoming a soldier. She enjoys reading and coordinating activities. She says she will never forget her teachers and everyone she met in school. She is deeply grateful to Mrs Jayesimi, Mrs Endurance, and all the teachers for their support.' });

pages.push({ layout:'graduand', category:'Primary 6', index:6, total:16, img:'p6.png',
  name:'Ismaheel Faheezah',
  bio:'Ismaheel Faizah, born on 26th November, 2015, dreams of becoming a doctor. She enjoys writing and reading and says she loves all her classmates and teachers. As she graduates, she extends her heartfelt thanks to Mrs Shoroye and Mrs Alausa.' });

pages.push({ layout:'graduand', category:'Primary 6', index:7, total:16, img:'p7.png',
  name:'Ismaheel Fareedah',
  bio:'Born on 26th November, 2015, Ismaheel Fareedah hopes to become a doctor in the future. She enjoys reading and playing and wishes all her classmates and teachers success in life. She expresses her appreciation to Mrs Alausa for her care and support.' });

pages.push({ layout:'graduand', category:'Primary 6', index:8, total:16, img:'p8.png',
  name:'Sobayo Zainab Omolola',
  bio:'A native learner with a passion for learning and reading, Sobayo Zainab Omolola was born on 29th March, 2015. She hopes to become a lawyer when she grows up. She says she loves her classmates and would like to thank Mrs Alausa and Mr Emmanuel for supporting her throughout her primary school journey.' });

pages.push({ layout:'graduand', category:'Primary 6', index:9, total:16, img:'p9.png',
  name:'Saka Nimotallahi Teniola',
  bio:'Saka Nimotallahi Teniola was born on 23rd August, 2015, and dreams of becoming a doctor. Reading and playing are among the activities she enjoys most. As she leaves primary school, she says she will never forget her classmates and teachers and extends her gratitude to Mrs Alausa and all the teachers.' });

pages.push({ layout:'graduand', category:'Primary 6', index:10, total:16, img:'p10.png',
  name:'Hamzat Aisha Ajoke',
  bio:'Hamzat Aisha Ajoke, who was born on 22nd July, 2015, hopes to become an actress in the future. She enjoys sporting activities as well as reading. She says she will never forget her teachers and would like to thank Mrs Alausa and all the teachers for their guidance and encouragement.' });

pages.push({ layout:'graduand', category:'Primary 6', index:11, total:16, img:'p11.png',
  name:'Ganiyah Moninuola Oladipupo',
  bio:'Ganiyah Moninuola Oladipupo, born on 17th April, 2016, aspires to become a doctor. She enjoys playing and learning in school. Her farewell message is a wish for peace and love for everyone, and she sincerely appreciates Mrs Alausa for her support.' });

pages.push({ layout:'graduand', category:'Primary 6', index:12, total:16, img:'p12.png',
  name:'Psalm Endurance Prosper',
  bio:'Born on 9th October, 2015, Psalm Endurance Prosper dreams of becoming a pastor. Reading and learning are favourite school activities, and the wish for everyone is that they enjoy the very best in life. Psalm also extends heartfelt appreciation to Mrs Alausa and all the teachers.' });

pages.push({ layout:'graduand', category:'Primary 6', index:13, total:16, img:'p13.png',
  name:'Shittu Morizuk Temidire',
  bio:'Born on 25th April, 2014, Shittu Morizuk Temidire hopes to become a musician. Reading books is one of the activities enjoyed most during school hours. As graduation approaches, Temidire says the memories of teachers and classmates will always remain special and thanks Mrs Alausa and all the teachers.' });

pages.push({ layout:'graduand', category:'Primary 6', index:14, total:16, img:'p14.png',
  name:'Sekoni Faheemah Moyosore',
  bio:'Born on 31st May, 2016, Sekoni Faheemah Moyosore dreams of becoming a doctor in the future. She enjoys reading and writing and says she will never forget her classmates and teachers. As she graduates, she expresses her heartfelt appreciation to Mrs Alausa and Mrs Shoroye for their love and guidance.' });

pages.push({ layout:'graduand', category:'Primary 6', index:15, total:16, img:'p15.png',
  name:'Lawal Zainuliabideen Olarenwaju',
  bio:'With the ambition of becoming a lawyer, Lawal Zainuliabideen Olarenwaju was born on 23rd June, 2016. He enjoys reading and learning in school. He says he loves everyone and wishes to say goodbye to all his classmates and teachers. He is especially thankful to Mrs Alausa and Mr Emmanuel.' });

pages.push({ layout:'graduand', category:'Primary 6', index:16, total:16, img:'p16.png',
  name:'Ganiyu Sofiat Arike',
  bio:'Ganiyu Sofiat Arike was born on 1st January, 2016, and hopes to become a doctor in the future. She enjoys reading and says she will miss her teachers very much. As she graduates, she expresses her sincere gratitude to Mrs Shoroye for the encouragement and care she received.' });

pages.push({ layout:'program', navLabel:'Vote of Thanks', tag:'21 · Gratitude', section:'Vote of Thanks', eyebrow:'With Gratitude', title:'Vote of Thanks', subtitle:'Thank you to every parent, teacher, guest and pupil who made today happen.' });

pages.push({ layout:'simple', navLabel:'Closing Prayer', tag:'22 · Closing', section:'Closing Prayer', eyebrow:'We Close', title:'Closing Prayer', subtitle:'One last prayer as the evening winds down, and safe travels home.' });

pages.push({ layout:'end', navLabel:'Thank You' });

/* ---- expand medical professions into individual slides, inserted after the intro ---- */
const medicalData = [
  { name:'Pulmonologist', icon:'ph-wind', desc:'Looks after your lungs and helps you breathe easily.' },
  { name:'Orthopaedic Surgeon', icon:'ph-bone', desc:'Cares for bones, joints and muscles when they\u2019re injured.' },
  { name:'Neurologist', icon:'ph-brain', desc:'Studies the brain and nerves that control the body.' },
  { name:'Endocrinologist', icon:'ph-flask', desc:'Looks after hormones and how the body grows.' },
  { name:'Cardiologist', icon:'ph-heartbeat', desc:'Takes care of the heart and keeps it beating strong.' },
  { name:'Haematologist', icon:'ph-drop', desc:'Studies the blood and keeps it healthy.' },
  { name:'Dermatologist', icon:'ph-hand-heart', desc:'Cares for the skin, hair and nails.' },
  { name:'Psychiatrist', icon:'ph-chat-circle-dots', desc:'Cares for the mind and helps people feel well inside.' },
  { name:'Infectious Disease Specialist', icon:'ph-virus', desc:'Finds and treats illnesses caused by germs.' },
  { name:'Paediatrician', icon:'ph-baby', desc:'Specialises in caring for babies and children.' },
  { name:'Gynaecologist', icon:'ph-person', desc:'Cares for women\u2019s health at every stage of life.' },
  { name:'Gastroenterologist', icon:'ph-cookie', desc:'Cares for the stomach and helps the body digest food.' }
];
const introIndex = pages.findIndex(p => p.layout === 'medicalIntro');
const medicalPages = medicalData.map((m,i) => ({
  layout:'medical', navLabel:m.name,
  tag:'07 · Medical Profession', section:'Medical Profession',
  index:i+1, total:medicalData.length, name:m.name, icon:m.icon, desc:m.desc
}));
pages.splice(introIndex+1, 0, ...medicalPages);

/* ---- fill in navLabel / tag / section for every graduand slide,
   so the sidebar and header always show something sensible even
   though those weren't typed out by hand above ---- */
pages.forEach(p => {
  if(p.layout === 'graduand'){
    p.navLabel = p.name;
    p.tag = '20 · Graduation';
    p.section = p.name;
  }
});

/* ============================================================
   4. RENDER TEMPLATES
============================================================ */
function esc(s){
  if(s===undefined||s===null) return '';
  return String(s)
    .replace(/&/g,'&amp;')
    .replace(/</g,'&lt;')
    .replace(/>/g,'&gt;')
    .replace(/"/g,'&quot;')
    .replace(/'/g,'&#39;');
}

function tplCover(){
  return `
  <div class="slide-inner">
    <div class="eyebrow reveal">Fahmid Nursery and Primary School</div>
    <h1 class="title-lg serif zoom-in">End of Session &amp; Graduation Ceremony</h1>
    <div class="accent-line reveal d1"></div>
    <p class="subtitle reveal d2">Please move to the next slide to begin.</p>
  </div>`;
}
function tplSimple(p){
  return `
  <div class="slide-tag">${esc(p.tag)}</div>
  <div class="slide-inner">
    <div class="eyebrow reveal">${esc(p.eyebrow)}</div>
    <h2 class="title-lg serif reveal d1">${esc(p.title)}</h2>
    <div class="accent-line reveal d2"></div>
    <p class="subtitle reveal d3">${esc(p.subtitle)}</p>
  </div>`;
}
function tplProgram(p){
  return `
  <div class="slide-tag">${esc(p.tag)}</div>
  <div class="slide-inner">
    <div class="eyebrow reveal">${esc(p.eyebrow)}</div>
    <h2 class="title-md serif reveal d1">${p.title}</h2>
    <div class="accent-line reveal d2"></div>
    <p class="subtitle reveal d3">${esc(p.subtitle)}</p>
  </div>`;
}
function makeHandwriting(text){
  let out = '';
  let idx = 0;
  for(const ch of text){
    if(ch === ' '){ out += ' '; continue; }
    const delay = (idx*0.028).toFixed(3);
    out += `<span class="hw-char" style="animation-delay:${delay}s">${ch}</span>`;
    idx++;
  }
  return out;
}
function tplVerseQuran(p){
  return `
  <div class="slide-tag">${esc(p.tag)}</div>
  <div class="slide-inner" style="justify-content:flex-start;padding-top:calc(var(--slide-scale)*54px);">
    <div class="eyebrow reveal">${esc(p.section)}</div>
    <p class="arabic hw-line" data-hw="${encodeURIComponent(p.arabic)}"></p>
    <p class="translation" data-tr="${encodeURIComponent(p.translation)}"></p>
    <div class="verse-ref reveal d3">${esc(p.ref)}</div>
  </div>`;
}
function tplVerseBible(p){
  const blocks = p.verses.map((v,i) => `
    <p class="arabic" style="font-family:'Playfair Display',serif;font-style:italic;font-size:clamp(12px,calc(var(--slide-scale)*19px),21px);direction:ltr;line-height:1.6;margin-top:${i? '18px':'0'};" data-hw2="${encodeURIComponent(v.text)}"></p>
    <div class="verse-ref">${esc(v.ref)}</div>
  `).join('');
  return `
  <div class="slide-tag">${esc(p.tag)}</div>
  <div class="slide-inner" style="justify-content:flex-start;padding-top:calc(var(--slide-scale)*54px);">
    <div class="eyebrow reveal">Bible Reading</div>
    <div class="hw-multi">${blocks}</div>
  </div>`;
}
function tplAnthemStanza(p){
  const lines = p.lines.map((l) => `<p class="hw-line" style="font-family:'Playfair Display',serif;font-size:clamp(12px,calc(var(--slide-scale)*18px),21px);line-height:1.6;font-weight:500;" data-hw3="${esc(l)}"></p>`).join('');
  return `
  <div class="slide-tag">${esc(p.tag)}</div>
  <div class="slide-inner" style="justify-content:flex-start;padding-top:calc(var(--slide-scale)*54px);">
    <div class="eyebrow reveal">${esc(p.title)}</div>
    <div class="accent-line reveal d1"></div>
    ${lines}
  </div>`;
}
function tplGuests(){
  return `
  <div class="slide-tag">05 · Ceremony</div>
  <div class="slide-inner">
    <div class="eyebrow reveal">A Warm Welcome</div>
    <h2 class="title-lg serif reveal d1">Introduction of Guests</h2>
    <div class="accent-line reveal d2"></div>
    <p class="subtitle reveal d3">Please join us in welcoming our special guests and dignitaries.</p>
  </div>`;
}
function tplMedicalIntro(){
  return `
  <div class="slide-tag">07 · Medical Profession</div>
  <div class="slide-inner">
    <div class="eyebrow reveal">Primary 1 Presentation</div>
    <h2 class="title-lg serif reveal d1">The Medical Profession</h2>
    <div class="accent-line reveal d2"></div>
    <p class="subtitle reveal d3">Twelve pupils, twelve careers in medicine. Next up, one by one.</p>
  </div>`;
}
function tplMedical(p){
  return `
  <div class="slide-tag">07 · Medical Profession &nbsp;·&nbsp; ${p.index} / ${p.total}</div>
  <div class="slide-inner">
    <div class="med-icon zoom-in"><i class="ph-bold ${esc(p.icon)}"></i></div>
    <h2 class="title-md serif reveal d1">${esc(p.name)}</h2>
    <div class="accent-line reveal d2"></div>
    <p class="subtitle reveal d3">${esc(p.desc)}</p>
  </div>`;
}
function tplRobot(){
  return `
  <div class="slide-tag">10 · Technology</div>
  <div class="slide-inner">
    <div class="eyebrow reveal">Coding Presentation</div>
    <div class="robot-stage reveal d1">
      <div class="robot">
        <div class="r-head">
          <div class="r-antenna"></div>
          <div class="r-eye l"></div>
          <div class="r-eye r"></div>
        </div>
        <div class="r-body">
          <div class="r-arm left"></div>
          <div class="r-arm right"></div>
          <div class="r-screen" id="robotScreen">&lt;/&gt;</div>
          <div class="r-leg left"></div>
          <div class="r-leg right"></div>
        </div>
      </div>
    </div>
    <h2 class="title-md serif reveal d2">Say Hello to Our Robot</h2>
    <p class="subtitle reveal d3">Built by our pupils, brought to life with code. Please welcome our young programmers to the stage.</p>
  </div>`;
}
function tplSpeech(){
  return `
  <div class="slide-tag">11 · Address</div>
  <div class="slide-inner">
    <div class="eyebrow reveal">A Word From the Proprietress</div>
    <h2 class="title-lg serif reveal d1">Proprietress\u2019 Speech</h2>
    <div class="accent-line reveal d2"></div>
    <p class="subtitle reveal d3">A look back at the year, and ahead to the next one.</p>
  </div>`;
}
function tplDebate(){
  return `
  <div class="debate-wrap">
    <div class="debate-side garri">
      <div class="eyebrow reveal">Team One</div>
      <h2 class="title-lg serif reveal d1">Garri</h2>
    </div>
    <div class="debate-divider"></div>
    <div class="debate-side rice">
      <div class="eyebrow reveal">Team Two</div>
      <h2 class="title-lg serif reveal d1">Rice</h2>
    </div>
    <div class="debate-vs zoom-in">VS</div>
  </div>
  <div class="slide-tag">18 · Debate</div>`;
}
function tplGraduationEvent(){
  return `
  <div class="slide-tag">20 · Graduation</div>
  <div class="slide-inner">
    <div class="eyebrow reveal">Graduation Programme</div>
    <h2 class="title-lg serif reveal d1">Primary 6 Graduation Event</h2>
    <div class="accent-line reveal d2"></div>
    <ul class="prog-list reveal d3">
      <li><span class="n">01</span> Calling of graduating names</li>
      <li><span class="n">02</span> Presentation of certificates</li>
      <li><span class="n">03</span> Graduation photographs</li>
      <li><span class="n">04</span> Closing remarks to the graduating class</li>
    </ul>
  </div>`;
}
function tplGraduand(p){
  const initial = esc((p.name || '?').trim().charAt(0));
  return `
  <div class="graduand-wrap">
    <div class="graduand-photo reveal">
      <div class="photo-frame">
        <img src="party/${esc(p.img)}" alt="${esc(p.name)}">
        <div class="img-placeholder">${initial}</div>
      </div>
    </div>
    <div class="graduand-bio">
      <div class="eyebrow reveal">${esc(p.category)} Graduand</div>
      <h2 class="title-md serif reveal d1">${esc(p.name)}</h2>
      <div class="accent-line reveal d2"></div>
      <p class="subtitle reveal d3">${esc(p.bio)}</p>
    </div>
  </div>
  <div class="slide-tag">20 · Graduation &nbsp;·&nbsp; ${esc(p.category)} ${p.index} / ${p.total}</div>`;
}
function tplEnd(){
  return `
  <div class="slide-inner">
    <div class="eyebrow reveal">Thank You</div>
    <h1 class="title-lg serif zoom-in">Fahmid Nursery and Primary School</h1>
    <div class="accent-line reveal d1"></div>
    <p class="subtitle reveal d2">Thanks for being here tonight. See you next session.</p>
  </div>`;
}
function renderPage(p){
  switch(p.layout){
    case 'cover': return tplCover();
    case 'simple': return tplSimple(p);
    case 'program': return tplProgram(p);
    case 'verseQuran': return tplVerseQuran(p);
    case 'verseBible': return tplVerseBible(p);
    case 'anthemStanza': return tplAnthemStanza(p);
    case 'guests': return tplGuests();
    case 'medicalIntro': return tplMedicalIntro();
    case 'medical': return tplMedical(p);
    case 'robot': return tplRobot();
    case 'speech': return tplSpeech();
    case 'debate': return tplDebate();
    case 'graduationEvent': return tplGraduationEvent();
    case 'graduand': return tplGraduand(p);
    case 'end': return tplEnd();
    default: return '';
  }
}

/* ============================================================
   5. DYNAMIC TEXT ANIMATIONS
============================================================ */
function runHandwriting(el){
  const quran = el.querySelector('[data-hw]');
  if(quran){
    const text = decodeURIComponent(quran.dataset.hw);
    quran.innerHTML = makeHandwriting(text);
    const trEl = el.querySelector('[data-tr]');
    if(trEl){
      trEl.textContent = decodeURIComponent(trEl.dataset.tr);
      setTimeout(() => trEl.classList.add('show'), 1300);
    }
  }
  el.querySelectorAll('[data-hw2]').forEach((node) => {
    node.innerHTML = makeHandwriting(decodeURIComponent(node.dataset.hw2));
  });
}
function runAnthemLines(el){
  const lines = el.querySelectorAll('[data-hw3]');
  let cumulative = 0;
  lines.forEach((node) => {
    const text = node.dataset.hw3;
    setTimeout(() => { node.innerHTML = makeHandwriting(text); }, cumulative);
    cumulative += text.length*16 + 200;
  });
}

/* ============================================================
   6. SLIDE ENGINE (single slide at a time, cross-fade transition)
============================================================ */
const stageBoxEl = document.getElementById('stageBox');
const sidebarListEl = document.getElementById('sidebarList');
const sidebarEndEl = document.getElementById('sidebarEnd');
const progressFillEl = document.getElementById('progressFill');
const liveSectionEl = document.getElementById('liveSection');
const prevBtn = document.getElementById('prevBtn');
const nextBtn = document.getElementById('nextBtn');
const navHintEl = document.getElementById('navHint');

let current = 0;
let animating = false;
let robotScreenInterval = null;
const TRANS_MS = 480;

function buildSlideNode(index){
  const p = pages[index];
  const div = document.createElement('div');
  div.className = 'slide';
  div.innerHTML = renderPage(p) + `<div class="slide-num">${index+1} / ${pages.length}</div>`;
  return div;
}

function startRobotScreen(node){
  const screenEl = node.querySelector('#robotScreen');
  if(!screenEl) return;
  const frames = ['</>','01','10','{ }','OK','AI','>_'];
  let i = 0;
  screenEl.textContent = frames[0];
  robotScreenInterval = setInterval(() => {
    i = (i+1) % frames.length;
    screenEl.textContent = frames[i];
  }, 900);
}

function showSlide(newIndex, opts){
  newIndex = Math.max(0, Math.min(pages.length-1, newIndex));
  if(newIndex === current && stageBoxEl.children.length) return;
  if(animating) return;

  const instant = !!(opts && opts.instant);
  const direction = newIndex > current ? 1 : -1;
  const old = stageBoxEl.querySelector('.slide.active') || stageBoxEl.querySelector('.slide');

  if(robotScreenInterval){ clearInterval(robotScreenInterval); robotScreenInterval = null; }

  animating = !instant;

  const newNode = buildSlideNode(newIndex);
  if(!instant){
    newNode.classList.add(direction > 0 ? 'slide-from-right' : 'slide-from-left');
  }
  stageBoxEl.appendChild(newNode);
  void newNode.offsetWidth;

  if(old && !instant){
    old.classList.add(direction > 0 ? 'slide-to-left' : 'slide-to-right');
    setTimeout(() => { if(old.parentNode) old.remove(); animating = false; }, TRANS_MS + 40);
  }else if(old){
    old.remove();
  }else{
    animating = false;
  }

  requestAnimationFrame(() => {
    newNode.classList.remove('slide-from-right','slide-from-left');
    newNode.classList.add('active');
  });

  current = newIndex;
  const p = pages[current];
  runHandwriting(newNode);
  if(p.layout === 'anthemStanza') runAnthemLines(newNode);
  if(p.layout === 'robot') startRobotScreen(newNode);
  if(p.section) liveSectionEl.textContent = p.section;

  progressFillEl.style.width = ((current+1)/pages.length*100).toFixed(2)+'%';
  prevBtn.disabled = current === 0;
  nextBtn.disabled = current === pages.length-1;
  renderSidebar();
  fadeNavHint();
}

function renderSidebar(){
  const upcoming = [];
  for(let i=current+1; i<pages.length && upcoming.length<5; i++){ upcoming.push(i); }
  sidebarListEl.innerHTML = upcoming.map((idx,pos) => `
    <button class="upnext-card ${pos===0?'next-up':''}" data-index="${idx}">
      <span class="un-n">${idx+1}</span>
      <span class="un-text">
        <span class="un-tag">${esc((pages[idx].tag||'').split('·')[0].trim())}</span>
        <span class="un-title">${esc(pages[idx].navLabel)}</span>
      </span>
    </button>
  `).join('');
  sidebarEndEl.textContent = upcoming.length ? '' : 'Final slide';
  sidebarListEl.querySelectorAll('.upnext-card').forEach(btn=>{
    btn.addEventListener('click', () => {
      if(animating) return;
      showSlide(parseInt(btn.dataset.index,10));
    });
  });
}

function fadeNavHint(){
  navHintEl.classList.add('fade');
}

function goNext(){ showSlide(current+1); }
function goPrev(){ showSlide(current-1); }

prevBtn.addEventListener('click', goPrev);
nextBtn.addEventListener('click', goNext);

/* ============================================================
   7. STAGE FIT — keeps every slide at a fixed 16:9 shape,
      scaled to whatever screen/projector it's shown on.
============================================================ */
const stageEl = document.getElementById('stage');
function fitStage(){
  const pad = 0;
  let availW = stageEl.clientWidth - pad;
  let availH = stageEl.clientHeight - pad;
  if(availW < 40) availW = 40;
  if(availH < 40) availH = 40;
  const ratio = 16/9;
  let w = availW, h = w/ratio;
  if(h > availH){ h = availH; w = h*ratio; }
  stageBoxEl.style.width = w+'px';
  stageBoxEl.style.height = h+'px';
  const scale = h/540;
  document.documentElement.style.setProperty('--slide-scale', scale.toFixed(4));
}

if('ResizeObserver' in window){
  new ResizeObserver(fitStage).observe(stageEl);
}
window.addEventListener('resize', fitStage);
window.addEventListener('orientationchange', () => setTimeout(fitStage,150));
document.addEventListener('fullscreenchange', () => setTimeout(fitStage,150));

/* ============================================================
   8. KEYBOARD + SWIPE
============================================================ */
window.addEventListener('keydown', (e) => {
  if(!startScreen.classList.contains('hidden')) return;
  if(e.key === 'ArrowRight' || e.key === ' ') goNext();
  if(e.key === 'ArrowLeft') goPrev();
});

let touchStartX = null, touchStartY = null;
stageEl.addEventListener('touchstart', (e) => {
  touchStartX = e.touches[0].clientX;
  touchStartY = e.touches[0].clientY;
}, {passive:true});
stageEl.addEventListener('touchend', (e) => {
  if(touchStartX === null) return;
  const dx = e.changedTouches[0].clientX - touchStartX;
  const dy = e.changedTouches[0].clientY - touchStartY;
  if(Math.abs(dx) > 55 && Math.abs(dx) > Math.abs(dy)*1.4){
    dx < 0 ? goNext() : goPrev();
  }
  touchStartX = null; touchStartY = null;
}, {passive:true});

/* ============================================================
   9. INIT
============================================================ */
window.addEventListener('load', () => {
  fitStage();
  showSlide(0, {instant:true});
});
