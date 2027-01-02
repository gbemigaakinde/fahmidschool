'use strict';

/* ============================================================
   SAMPLE DATA (stands in for Firestore data in the real system)
============================================================ */
const testData = {
  title: 'Second Term Mathematics Test',
  subject: 'Mathematics',
  type: 'Test',
  term: 'Second Term',
  className: 'Primary 4',
  timerMinutes: 10
};

const questions = [
  { questionText: 'What is 7 + 8?', optionA: '13', optionB: '15', optionC: '16', optionD: '14', correctAnswer: 'B' },
  { questionText: 'Which of these numbers is an even number?', optionA: '7', optionB: '11', optionC: '14', optionD: '9', correctAnswer: 'C' },
  { questionText: 'In the number 4,521 — what is the place value of the digit 5?', optionA: 'Hundreds', optionB: 'Tens', optionC: 'Thousands', optionD: 'Units', correctAnswer: 'A' },
  { questionText: 'Simplify: 24 ÷ 6', optionA: '3', optionB: '4', optionC: '6', optionD: '8', correctAnswer: 'B' },
  { questionText: 'Which shape has exactly 3 sides?', optionA: 'Square', optionB: 'Circle', optionC: 'Triangle', optionD: 'Rectangle', correctAnswer: 'C' }
];

/* ============================================================
   STATE
============================================================ */
let answers = {};
let flagged = new Set();
let currentQ = 0;
let timerInterval = null;
let secondsLeft = 0;
let tabSwitchCount = 0;
let submitted = false;
let attemptStarted = false;

/* ============================================================
   TOAST
============================================================ */
function showToast(msg, type = 'info', duration = 3000) {
  const container = document.getElementById('toast-container');
  const el = document.createElement('div');
  el.className = 'toast' + (type === 'success' ? ' toast-success' : type === 'warning' ? ' toast-warning' : '');
  el.textContent = msg;
  container.appendChild(el);
  requestAnimationFrame(() => el.classList.add('show'));
  setTimeout(() => {
    el.classList.remove('show');
    setTimeout(() => el.remove(), 300);
  }, duration);
}

/* ============================================================
   DEMO LOGIN / LOGOUT
   (Any credentials typed here are accepted — nothing is checked.
    This just swaps which section of the page is visible.)
============================================================ */
function demoLogin(event) {
  event.preventDefault();
  document.getElementById('login-app').style.display = 'none';
  document.getElementById('profile-app').style.display = 'block';
  window.scrollTo(0, 0);
  if (typeof lucide !== 'undefined') lucide.createIcons();
}

function demoLogout() {
  // Reset any in-progress test state so re-entering the demo is fresh
  clearInterval(timerInterval);
  document.removeEventListener('visibilitychange', onVisibilityChange);
  window.removeEventListener('blur', onWindowBlur);
  answers = {};
  flagged = new Set();
  currentQ = 0;
  tabSwitchCount = 0;
  submitted = false;
  attemptStarted = false;

  document.getElementById('cbt-app').style.display = 'none';
  document.getElementById('profile-app').style.display = 'none';
  document.getElementById('login-app').style.display = 'flex';

  const idField = document.getElementById('demo-login-id');
  const passField = document.getElementById('demo-login-pass');
  if (idField) idField.value = '';
  if (passField) passField.value = '';

  window.scrollTo(0, 0);
  if (typeof lucide !== 'undefined') lucide.createIcons();
}

/* ============================================================
   NAVIGATION BETWEEN PROFILE PAGE AND CBT APP
   (In the real system, this is a jump from pupil.html to cbt.html.
    Here we swap the visible section within the same file.)
============================================================ */
function launchCbt() {
  document.getElementById('profile-app').style.display = 'none';
  document.getElementById('cbt-app').style.display = 'block';
  document.getElementById('cbt-start-screen').style.display = 'flex';
  document.getElementById('cbt-test-screen').style.display = 'none';
  document.getElementById('cbt-result-screen').style.display = 'none';
  window.scrollTo(0, 0);
  if (typeof lucide !== 'undefined') lucide.createIcons();
}

function backToProfile() {
  // Clean up any running state so re-entering the demo is fresh
  clearInterval(timerInterval);
  document.removeEventListener('visibilitychange', onVisibilityChange);
  window.removeEventListener('blur', onWindowBlur);
  document.getElementById('cbt-app').style.display = 'none';
  document.getElementById('profile-app').style.display = 'block';
  window.scrollTo(0, 0);
  if (typeof lucide !== 'undefined') lucide.createIcons();
}

function restartDemo() {
  answers = {};
  flagged = new Set();
  currentQ = 0;
  tabSwitchCount = 0;
  submitted = false;
  attemptStarted = false;
  document.getElementById('tab-warn-banner').style.display = 'none';
  document.getElementById('review-container').style.display = 'none';
  launchCbt();
}

/* ============================================================
   START TEST
============================================================ */
async function startTest() {
  if (submitted || attemptStarted) return;
  attemptStarted = true;

  // Mirrors the real system's fullscreen request — optional, non-blocking
  try { await document.documentElement.requestFullscreen(); } catch (e) { /* not required */ }

  document.getElementById('cbt-start-screen').style.display = 'none';
  document.getElementById('cbt-test-screen').style.display = 'block';

  document.getElementById('ts-title').textContent = testData.title;
  document.getElementById('ts-meta').textContent = testData.subject + ' · ' + questions.length + ' questions';

  renderQuestion(0);
  buildPalette();

  if (testData.timerMinutes && testData.timerMinutes > 0) {
    secondsLeft = testData.timerMinutes * 60;
    startTimer();
  } else {
    document.getElementById('cbt-timer-display').style.display = 'none';
  }

  document.addEventListener('visibilitychange', onVisibilityChange);
  window.addEventListener('blur', onWindowBlur);

  if (typeof lucide !== 'undefined') lucide.createIcons();
}

/* ============================================================
   NAV DRAWER (mobile question navigator)
============================================================ */
function toggleNavDrawer(forceState) {
  const sidebar = document.getElementById('cbt-sidebar');
  const backdrop = document.getElementById('nav-backdrop');
  if (!sidebar || !backdrop) return;
  const shouldOpen = typeof forceState === 'boolean' ? forceState : !sidebar.classList.contains('active');
  sidebar.classList.toggle('active', shouldOpen);
  backdrop.classList.toggle('active', shouldOpen);
  document.body.style.overflow = shouldOpen ? 'hidden' : '';
}

/* ============================================================
   TIMER
============================================================ */
function startTimer() {
  updateTimerDisplay();
  timerInterval = setInterval(() => {
    secondsLeft--;
    updateTimerDisplay();
    if (secondsLeft <= 0) {
      clearInterval(timerInterval);
      autoSubmit();
    }
  }, 1000);
}

function updateTimerDisplay() {
  const mins = Math.floor(secondsLeft / 60).toString().padStart(2, '0');
  const secs = (secondsLeft % 60).toString().padStart(2, '0');
  document.getElementById('cbt-timer-text').textContent = mins + ':' + secs;
  const timerEl = document.getElementById('cbt-timer-display');
  timerEl.classList.remove('cbt-timer--warning', 'cbt-timer--danger');
  if (secondsLeft <= 60) timerEl.classList.add('cbt-timer--danger');
  else if (secondsLeft <= 5 * 60) timerEl.classList.add('cbt-timer--warning');
}

/* ============================================================
   RENDER QUESTION
============================================================ */
function renderQuestion(index) {
  currentQ = index;
  const q = questions[index];

  document.getElementById('q-number').textContent = 'Question ' + (index + 1) + ' of ' + questions.length;
  document.getElementById('q-text').textContent = q.questionText;

  const flagBtn = document.getElementById('flag-btn');
  if (flagged.has(index)) {
    flagBtn.classList.add('cbt-flag-btn--flagged');
    flagBtn.innerHTML = '<i data-lucide="flag" style="width:13px;height:13px;"></i> Flagged';
  } else {
    flagBtn.classList.remove('cbt-flag-btn--flagged');
    flagBtn.innerHTML = '<i data-lucide="flag" style="width:13px;height:13px;"></i> Flag for review';
  }

  const optionsEl = document.getElementById('q-options');
  optionsEl.innerHTML = '';
  const letters = ['A', 'B', 'C', 'D'];
  const keys = ['optionA', 'optionB', 'optionC', 'optionD'];

  keys.forEach((key, i) => {
    if (!q[key]) return;
    const letter = letters[i];
    const btn = document.createElement('button');
    btn.className = 'cbt-option' + (answers[index] === letter ? ' cbt-option--selected' : '');
    btn.innerHTML = `<span class="cbt-option-letter">${letter}</span><span>${q[key]}</span>`;
    btn.addEventListener('click', () => selectAnswer(index, letter));
    optionsEl.appendChild(btn);
  });

  document.querySelector('.cbt-nav-btn--prev').disabled = (index === 0);

  const nextBtn = document.getElementById('next-btn');
  if (index === questions.length - 1) {
    nextBtn.innerHTML = 'Submit <i data-lucide="send" style="width:14px;height:14px;"></i>';
    nextBtn.className = 'cbt-nav-btn cbt-nav-btn--submit';
    nextBtn.onclick = confirmSubmit;
  } else {
    nextBtn.innerHTML = 'Next <i data-lucide="arrow-right" style="width:14px;height:14px;"></i>';
    nextBtn.className = 'cbt-nav-btn cbt-nav-btn--next';
    nextBtn.onclick = nextQuestion;
  }

  const answered = Object.keys(answers).length;
  document.getElementById('q-progress').textContent = answered + ' of ' + questions.length + ' answered';

  updatePalette();
  updateProgressStats();
  updateNavToggleCount();
  updateProgressBar();
  if (typeof lucide !== 'undefined') lucide.createIcons();
}

function selectAnswer(qIndex, letter) {
  answers[qIndex] = letter;
  renderQuestion(qIndex);
}

function toggleFlag() {
  if (flagged.has(currentQ)) flagged.delete(currentQ);
  else flagged.add(currentQ);
  renderQuestion(currentQ);
}

function nextQuestion() { if (currentQ < questions.length - 1) renderQuestion(currentQ + 1); }
function prevQuestion() { if (currentQ > 0) renderQuestion(currentQ - 1); }

/* ============================================================
   PALETTE / PROGRESS
============================================================ */
function buildPalette() {
  const grid = document.getElementById('palette-grid');
  grid.innerHTML = '';
  questions.forEach((_, i) => {
    const btn = document.createElement('button');
    btn.className = 'cbt-palette-btn';
    btn.textContent = i + 1;
    btn.addEventListener('click', () => { renderQuestion(i); toggleNavDrawer(false); });
    grid.appendChild(btn);
  });
  updatePalette();
}

function updatePalette() {
  const btns = document.querySelectorAll('.cbt-palette-btn');
  btns.forEach((btn, i) => {
    btn.classList.remove('cbt-palette-btn--answered', 'cbt-palette-btn--flagged', 'cbt-palette-btn--current');
    if (i === currentQ) btn.classList.add('cbt-palette-btn--current');
    else if (flagged.has(i)) btn.classList.add('cbt-palette-btn--flagged');
    else if (answers[i]) btn.classList.add('cbt-palette-btn--answered');
  });
}

function updateProgressStats() {
  const total = questions.length;
  const answeredCount = Object.keys(answers).length;
  const fl = flagged.size;
  const unanswered = total - answeredCount;
  document.getElementById('progress-stats').innerHTML = `
    <span style="color:#1a56db;font-weight:700;">${answeredCount}</span> answered<br>
    <span style="color:#f59e0b;font-weight:700;">${fl}</span> flagged<br>
    <span style="color:#94a3b8;font-weight:700;">${unanswered}</span> not answered
  `;
}

function updateNavToggleCount() {
  const el = document.getElementById('nav-toggle-count');
  if (!el) return;
  el.textContent = Object.keys(answers).length + '/' + questions.length;
}

function updateProgressBar() {
  const fill = document.getElementById('progress-bar-fill');
  if (!fill || !questions.length) return;
  const pct = Math.round((Object.keys(answers).length / questions.length) * 100);
  fill.style.width = pct + '%';
}

/* ============================================================
   ANTI-CHEAT (tab switch detection)
============================================================ */
function onVisibilityChange() { if (document.hidden && !submitted) recordTabSwitch(); }
function onWindowBlur() { if (!submitted) recordTabSwitch(); }

function recordTabSwitch() {
  tabSwitchCount++;
  const banner = document.getElementById('tab-warn-banner');
  const warnTxt = document.getElementById('tab-warn-text');
  banner.style.display = 'flex';
  warnTxt.textContent = 'You left this page (' + tabSwitchCount + ' time' + (tabSwitchCount > 1 ? 's' : '') + '). This has been recorded.';
  if (typeof lucide !== 'undefined') lucide.createIcons();
}

/* ============================================================
   SUBMIT
============================================================ */
function confirmSubmit() {
  const unanswered = questions.length - Object.keys(answers).length;
  let desc = 'Are you sure you want to submit your answers?';
  if (unanswered > 0) desc = `You have ${unanswered} unanswered question${unanswered > 1 ? 's' : ''}. Are you sure you want to submit?`;
  document.getElementById('confirm-desc').textContent = desc;
  document.getElementById('confirm-overlay').style.display = 'flex';
}

function autoSubmit() {
  showToast('Time is up! Submitting automatically.', 'warning', 4000);
  submitTest();
}

function submitTest() {
  if (submitted) return;
  submitted = true;

  document.getElementById('confirm-overlay').style.display = 'none';
  clearInterval(timerInterval);
  document.removeEventListener('visibilitychange', onVisibilityChange);
  window.removeEventListener('blur', onWindowBlur);
  toggleNavDrawer(false);

  try { document.exitFullscreen(); } catch (e) {}

  let correct = 0;
  const reviewData = [];

  questions.forEach((q, i) => {
    const pupilAnswer = answers[i] || null;
    const isCorrect = pupilAnswer === q.correctAnswer;
    if (isCorrect) correct++;
    reviewData.push({
      questionText: q.questionText,
      optionA: q.optionA, optionB: q.optionB, optionC: q.optionC, optionD: q.optionD,
      correctAnswer: q.correctAnswer, pupilAnswer, isCorrect
    });
  });

  const total = questions.length;
  const wrong = Object.keys(answers).filter(i => answers[i] !== questions[i].correctAnswer).length;
  const skipped = total - Object.keys(answers).length;
  const pct = Math.round((correct / total) * 100);
  const grade = getGradeFromPct(pct);

  showResultScreen({ correct, wrong, skipped, total, pct, grade, reviewData });
}

function getGradeFromPct(pct) {
  if (pct >= 75) return 'A1';
  if (pct >= 70) return 'B2';
  if (pct >= 65) return 'B3';
  if (pct >= 60) return 'C4';
  if (pct >= 55) return 'C5';
  if (pct >= 50) return 'C6';
  if (pct >= 45) return 'D7';
  if (pct >= 40) return 'D8';
  return 'F9';
}

/* ============================================================
   RESULT SCREEN
============================================================ */
function showResultScreen({ correct, wrong, skipped, total, pct, grade, reviewData }) {
  document.getElementById('cbt-test-screen').style.display = 'none';
  document.getElementById('cbt-result-screen').style.display = 'block';

  document.getElementById('score-pct').textContent = pct + '%';

  const titleEl = document.getElementById('result-title');
  if (pct >= 50) {
    titleEl.innerHTML = '<i data-lucide="check-circle" style="width:20px;height:20px;vertical-align:-4px;margin-right:6px;color:#16a34a;"></i>Well done';
  } else {
    titleEl.textContent = 'Test Complete';
  }

  document.getElementById('result-subtitle').textContent = `You scored ${correct} out of ${total} (${grade})`;
  document.getElementById('r-correct').textContent = correct;
  document.getElementById('r-wrong').textContent = wrong;
  document.getElementById('r-skipped').textContent = skipped;

  const ring = document.getElementById('score-ring');
  ring.classList.remove('cbt-score-ring--pass', 'cbt-score-ring--fail');
  ring.classList.add(pct >= 50 ? 'cbt-score-ring--pass' : 'cbt-score-ring--fail');

  window._cbtReviewData = reviewData;

  if (typeof lucide !== 'undefined') lucide.createIcons();
  window.scrollTo(0, 0);
}

function showReview() {
  const container = document.getElementById('review-container');
  const list = document.getElementById('review-list');
  const data = window._cbtReviewData || [];

  list.innerHTML = '';
  const letters = ['A', 'B', 'C', 'D'];
  const keys = ['optionA', 'optionB', 'optionC', 'optionD'];

  data.forEach((item, i) => {
    const div = document.createElement('div');
    div.className = 'review-item';

    let optionsHTML = '';
    keys.forEach((key, ki) => {
      if (!item[key]) return;
      const letter = letters[ki];
      const isPupil = item.pupilAnswer === letter;
      const isCorrect = item.correctAnswer === letter;
      let cls = '';
      if (isCorrect) cls = 'cbt-option--correct';
      else if (isPupil && !isCorrect) cls = 'cbt-option--incorrect';
      optionsHTML += `
        <div class="cbt-option ${cls}" style="cursor:default;margin-bottom:8px;">
          <span class="cbt-option-letter">${letter}</span>
          <span>${item[key]}</span>
          ${isCorrect ? '<span style="margin-left:auto;font-size:11px;font-weight:700;color:#16a34a;">Correct</span>' : ''}
          ${isPupil && !isCorrect ? '<span style="margin-left:auto;font-size:11px;font-weight:700;color:#dc2626;">Your answer</span>' : ''}
        </div>`;
    });

    div.innerHTML = `
      <div class="review-item__q-num">Question ${i + 1}
        <span style="margin-left:8px;font-size:11px;padding:2px 8px;border-radius:9999px;font-weight:700;
          background:${item.isCorrect ? '#dcfce7' : '#fee2e2'};
          color:${item.isCorrect ? '#14532d' : '#7f1d1d'}">
          ${item.isCorrect ? 'Correct' : item.pupilAnswer ? 'Incorrect' : 'Skipped'}
        </span>
      </div>
      <div class="review-item__q">${item.questionText}</div>
      <div class="cbt-options">${optionsHTML}</div>
    `;
    list.appendChild(div);
  });

  container.style.display = 'block';
  container.scrollIntoView({ behavior: 'smooth' });
}

/* ============================================================
   INIT
============================================================ */
document.addEventListener('DOMContentLoaded', () => {
  if (typeof lucide !== 'undefined') lucide.createIcons();
  const loginForm = document.getElementById('demo-login-form');
  if (loginForm) loginForm.addEventListener('submit', demoLogin);
});
