// 問答火力戰（CSV 版） - 讀取 ./questions.csv（含中文欄位）
// CSV 欄位需包含：題目、正確答案（1~5）、選項一、選項二、選項三、選項四、選項五（可缺）
// 可選欄位：秒數（每題計時秒）

const DEFAULT_ROUND_TIME_MS = 12000;    // 若 CSV 無「秒數」欄位或為空，就用此預設
const QUESTIONS_PER_MINIGAME = 3;       // 幾題後觸發一次火力對決
const FIREPOWER_INC_CORRECT = 18;       // 答對增加火力
const MINIGAME_BONUS = 20;              // 拔河獎勵火力
const FIREPOWER_MAX = 100;
const MINIGAME_SECONDS = 10;            // ✅ 火力對決 10 秒

// 動態題庫（從 CSV 載入）
let QUESTIONS = [];
let perQuestionTime = []; // 毫秒陣列，與 QUESTIONS 同步

// 狀態
let currentIndex = 0;
let roundInProgress = false;
let answered = { p1: null, p2: null };
let firepower = { p1: 0, p2: 0 };
let minigameCountdownTimer = null;
let roundTimer = null;

// DOM 參照
const startScreen = document.getElementById('start-screen');
const gameUI = document.getElementById('game-ui');
const endScreen = document.getElementById('end-screen');

const questionEl = document.getElementById('question');
const statusBarEl = document.getElementById('status-bar');
const timerBar = document.getElementById('timer-bar-inner');

const p1Grid = document.getElementById('p1-options-grid');
const p2Grid = document.getElementById('p2-options-grid');

const p1Text = document.getElementById('p1-firepower-text');
const p2Text = document.getElementById('p2-firepower-text');
const p1Bar = document.getElementById('p1-firepower-bar');
const p2Bar = document.getElementById('p2-firepower-bar');

// 結束畫面元素
const endWinner = document.getElementById('end-winner');
const endP1 = document.getElementById('end-p1-score');
const endP2 = document.getElementById('end-p2-score');

// 迷你遊戲元素
const minigameUI = document.getElementById('minigame-ui');
const tugBar = document.getElementById('tug-of-war-bar-inner');
const miniTimerEl = document.getElementById('minigame-timer');
const p1MiniBtn = document.getElementById('p1-minigame-btn');
const p2MiniBtn = document.getElementById('p2-minigame-btn');

// 事件
document.getElementById('start-btn').addEventListener('click', startGame);
document.getElementById('restart-btn').addEventListener('click', () => window.location.reload());

p1MiniBtn.addEventListener('click', () => { if (!minigameUI.classList.contains('hidden')) nudgeBar(-3.2); });
p2MiniBtn.addEventListener('click', () => { if (!minigameUI.classList.contains('hidden')) nudgeBar(+3.2); });

// 鍵盤控制（迷你遊戲）
document.addEventListener('keydown', (e) => {
  if (minigameUI.classList.contains('hidden')) return;
  if (e.code === 'Space') { e.preventDefault(); nudgeBar(-3.2); }
  if (e.code === 'Enter') { e.preventDefault(); nudgeBar(+3.2); }
});

// 載入 CSV 題庫
async function loadQuestionsFromCSV() {
  const urlCandidates = ["questions.csv", encodeURI("試卷_CSV(僅選擇題).csv")];
  let csvText = null;

  for (const url of urlCandidates) {
    try {
      const res = await fetch(url, { cache: "no-store" });
      if (res.ok) {
        csvText = await res.text();
        break;
      }
    } catch (e) {
      // 忽略，試下一個
    }
  }
  if (!csvText) throw new Error("無法讀取 CSV 題庫。請確認 questions.csv 是否與 index.html 同資料夾。");

  return new Promise((resolve, reject) => {
    Papa.parse(csvText, {
      header: true,
      skipEmptyLines: true,
      complete: (results) => resolve(results.data),
      error: (err) => reject(err)
    });
  });
}

// 開始遊戲（先載題）
async function startGame() {
  try {
    const rows = await loadQuestionsFromCSV();
    buildQuestions(rows); // 以 CSV 順序建立題庫（✅ 題目不要亂出）
    if (QUESTIONS.length === 0) throw new Error("CSV 內沒有有效的選擇題列。");

    startScreen.classList.add('hidden');
    gameUI.classList.remove('hidden');

    resetState();
    // 不洗牌，照 CSV 順序
    nextRound();
  } catch (e) {
    alert("載入題庫發生問題：" + e.message);
    console.error(e);
  }
}

// 將 CSV 轉為題庫
function buildQuestions(rows) {
  QUESTIONS = [];
  perQuestionTime = [];

  rows.forEach((r, idx) => {
    const q = (r["題目"] ?? "").toString().trim();
    const answerRaw = (r["正確答案"] ?? "").toString().trim();
    const opts = ["選項一", "選項二", "選項三", "選項四", "選項五"]
      .map(k => (r[k] ?? "").toString().trim())
      .filter(s => s.length > 0);

    // 只接受至少兩個選項
    if (!q || opts.length < 2) return;

    // 正確答案：以 1~N 的數字表示；若非數字，則略過此列
    const ansNum = parseInt(answerRaw, 10);
    if (isNaN(ansNum) || ansNum < 1 || ansNum > opts.length) return;

    const sec = parseInt((r["秒數"] ?? "").toString().trim(), 10);
    const ms = (!isNaN(sec) && sec > 0) ? sec * 1000 : DEFAULT_ROUND_TIME_MS;

    QUESTIONS.push({ q, options: opts, answer: ansNum - 1 });
    perQuestionTime.push(ms);
  });
}

// 重設狀態
function resetState() {
  currentIndex = 0;
  firepower = { p1: 0, p2: 0 };
  updateFirepower();
}

// 進入下一題或結束
function nextRound() {
  clearTimers();
  if (isGameOver()) { showEnd(); return; }
  if (currentIndex > 0 && currentIndex % QUESTIONS_PER_MINIGAME === 0) { startMinigame(); return; }

  roundInProgress = true;
  answered = { p1: null, p2: null };

  const total = QUESTIONS.length;
  const q = QUESTIONS[currentIndex];
  statusBarEl.textContent = `第 ${currentIndex + 1} / ${total} 題`;
  questionEl.textContent = q.q;
  renderOptions(q);

  // 啟動倒數條（依 CSV 的秒數，或預設值）
  startTimer(perQuestionTime[currentIndex] ?? DEFAULT_ROUND_TIME_MS, () => {
    roundInProgress = false;
    settleRound();
  });
}

// 建立選項按鈕（兩方各自一套）
function renderOptions(q) {
  p1Grid.innerHTML = '';
  p2Grid.innerHTML = '';
  q.options.forEach((opt, i) => {
    const b1 = createOptionButton(opt, () => pickAnswer('p1', i));
    const b2 = createOptionButton(opt, () => pickAnswer('p2', i));
    p1Grid.appendChild(b1);
    p2Grid.appendChild(b2);
  });
}

function createOptionButton(label, onClick) {
  const btn = document.createElement('button');
  btn.className = "option-btn w-full px-4 py-3 rounded-xl border border-white/20 bg-white/5 hover:bg-white/10 backdrop-blur text-left font-semibold";
  btn.innerHTML = `<span class="text-base md:text-lg">${label}</span>`;
  btn.addEventListener('click', () => {
    if (!roundInProgress) return;
    onClick();
  });
  return btn;
}

function pickAnswer(player, index) {
  if (answered[player] !== null) return; // 已作答
  answered[player] = index;

  // 停用該玩家按鈕
  const grid = player === 'p1' ? p1Grid : p2Grid;
  Array.from(grid.querySelectorAll('button')).forEach(b => b.disabled = true);

  // 若雙方都答了，結算
  if (answered.p1 !== null && answered.p2 !== null) {
    roundInProgress = false;
    clearTimeout(roundTimer);
    settleRound();
  }
}

// 結算本回合
function settleRound() {
  const q = QUESTIONS[currentIndex];
  const correctIndex = q.answer;

  // 將正確選項上色
  highlightAnswers(p1Grid, correctIndex, answered.p1);
  highlightAnswers(p2Grid, correctIndex, answered.p2);

  // 加火力
  if (answered.p1 === correctIndex) firepower.p1 += FIREPOWER_INC_CORRECT;
  if (answered.p2 === correctIndex) firepower.p2 += FIREPOWER_INC_CORRECT;
  updateFirepower();

  // 避免超過
  firepower.p1 = Math.min(firepower.p1, FIREPOWER_MAX);
  firepower.p2 = Math.min(firepower.p2, FIREPOWER_MAX);

  currentIndex++;
  setTimeout(() => {
    if (isGameOver()) { showEnd(); }
    else { nextRound(); }
  }, 900);
}

function highlightAnswers(grid, correctIndex, chosenIndex) {
  const buttons = Array.from(grid.querySelectorAll('button'));
  buttons.forEach((btn, i) => {
    btn.disabled = true;
    if (i === correctIndex) {
      btn.classList.add('ring-2','ring-green-400','bg-green-500/20');
    } else if (i === chosenIndex) {
      btn.classList.add('ring-2','ring-red-400','bg-red-500/10');
    } else {
      btn.classList.add('opacity-60');
    }
  });
}

// 更新火力槽
function updateFirepower() {
  p1Text.textContent = Math.round(firepower.p1);
  p2Text.textContent = Math.round(firepower.p2);
  p1Bar.style.width = `${Math.max(0, Math.min(100, firepower.p1))}%`;
  p2Bar.style.width = `${Math.max(0, Math.min(100, firepower.p2))}%`;
}

// 啟動每題倒數條
function startTimer(ms, onFinish) {
  timerBar.style.transitionDuration = '0ms';
  timerBar.style.width = '100%';
  // 觸發 reflow
  void timerBar.offsetWidth;
  timerBar.style.transitionDuration = `${ms}ms`;
  timerBar.style.width = '0%';
  roundTimer = setTimeout(onFinish, ms);
}

function clearTimers() {
  if (roundTimer) clearTimeout(roundTimer);
  roundTimer = null;
  if (minigameCountdownTimer) clearInterval(minigameCountdownTimer);
  minigameCountdownTimer = null;
}

// 是否結束
function isGameOver() {
  return firepower.p1 >= FIREPOWER_MAX || firepower.p2 >= FIREPOWER_MAX || currentIndex >= QUESTIONS.length;
}

// 結束畫面
function showEnd() {
  gameUI.classList.add('hidden');
  endScreen.classList.remove('hidden');

  let winner = '';
  if (firepower.p1 > firepower.p2) winner = '玩家一獲勝！';
  else if (firepower.p2 > firepower.p1) winner = '玩家二獲勝！';
  else winner = '平手！';

  endWinner.textContent = winner;
  endP1.textContent = Math.round(firepower.p1);
  endP2.textContent = Math.round(firepower.p2);
}

// 迷你遊戲：火力拔河（10 秒）
function startMinigame() {
  minigameUI.classList.remove('hidden');
  tugBar.style.transform = 'translateX(0%)';
  let pos = 0; // -50（P1） ~ +50（P2）
  const clamp = (v) => Math.max(-50, Math.min(50, v));

  // 將 nudgeBar 暴露到外層
  window.nudgeBar = function(delta) {
    pos = clamp(pos + delta);
    tugBar.style.transform = `translateX(${pos}%)`;
  };

  let remain = MINIGAME_SECONDS;
  miniTimerEl.textContent = remain;
  minigameCountdownTimer = setInterval(() => {
    remain -= 1;
    miniTimerEl.textContent = remain;
    if (remain <= 0) {
      clearInterval(minigameCountdownTimer);
      minigameCountdownTimer = null;
      // 判定勝負
      if (pos < 0) firepower.p1 += MINIGAME_BONUS;
      else if (pos > 0) firepower.p2 += MINIGAME_BONUS;
      // 更新與收尾
      updateFirepower();
      minigameUI.classList.add('hidden');
      // 回到下一題
      nextRound();
    }
  }, 1000);
}
