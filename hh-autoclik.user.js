// ==UserScript==
// @name         HH.ru Auto-Apply (v2.5.0 ANTI-CAPTCHA PULSE)
// @namespace    http://tampermonkey.net/
// @version      2.5.0
// @description  Остановка на капче, звуковой сигнал Web Audio API, мигающий терминал и рандомизация действий
// @author       Kirill Myakotin
// @match        https://*.hh.ru/*
// @downloadURL  https://raw.githubusercontent.com/Kirik-hamster/hh-autocliker/main/hh-autoclik.user.js
// @updateURL    https://raw.githubusercontent.com/Kirik-hamster/hh-autocliker/main/hh-autoclik.user.js
// @grant        none
// ==/UserScript==

(async function() {
    'use strict';

    const COVER_LETTER = `Здравствуйте!
Меня зовут Кирилл Мякотин.
Я заинтересован в сотрудничестве и готов внести вклад в ваши проекты. Обладаю практическим опытом в разработке и стремлюсь к решению сложных задач.
GitHub: github.com/kirik-hamster
Личный сайт: myakotin-kirill.ru
Буду рад обсудить возможные варианты взаимодействия.
С уважением,
Кирилл Мякотин`;

    // Рандомизатор задержек (человеческий фактор)
    const randomSleep = (min, max) => new Promise(resolve => setTimeout(resolve, Math.floor(Math.random() * (max - min + 1)) + min));
    const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms));

    // Генерация звукового сигнала через Web Audio API (не требует внешних mp3)
    function playAlarmSound() {
        try {
            const ctx = new (window.AudioContext || window.webkitAudioContext)();
            const osc = ctx.createOscillator();
            const gain = ctx.createGain();
            osc.type = 'sawtooth';
            osc.frequency.setValueAtTime(880, ctx.currentTime); // Нота Ля
            osc.frequency.setValueAtTime(440, ctx.currentTime + 0.15);
            gain.gain.setValueAtTime(0.3, ctx.currentTime);
            gain.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + 0.35);
            osc.connect(gain);
            gain.connect(ctx.destination);
            osc.start();
            osc.stop(ctx.currentTime + 0.35);
        } catch (e) {
            console.warn("AudioContext error:", e);
        }
    }

    // --- ЛОГИРОВАНИЕ ---
    function addLog(message, type = 'info') {
        const logContainer = document.getElementById('hh-log-window');
        const time = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
        const logEntry = { time, message, type };

        let logs = JSON.parse(localStorage.getItem('hh_persistent_logs') || '[]');
        logs.push(logEntry);
        if (logs.length > 60) logs.shift();
        localStorage.setItem('hh_persistent_logs', JSON.stringify(logs));

        if (logContainer) renderSingleLog(logEntry, logContainer);
    }

    function renderSingleLog(log, container) {
        const entry = document.createElement('div');
        entry.style.cssText = 'margin-bottom:6px; line-height:1.2; border-left: 2px solid transparent; padding-left: 8px; user-select: text !important; cursor: text;';

        let color = '#d1d1d1';
        if (log.type === 'success') { color = '#4ade80'; entry.style.borderLeftColor = '#4ade80'; }
        if (log.type === 'error') { color = '#fb7185'; entry.style.borderLeftColor = '#fb7185'; entry.style.fontWeight = 'bold'; }
        if (log.type === 'warning') { color = '#fbbf24'; entry.style.borderLeftColor = '#fbbf24'; }
        if (log.type === 'process') { color = '#60a5fa'; entry.style.borderLeftColor = '#60a5fa'; }

        entry.innerHTML = `<span style="color: #666; font-size: 9px; font-family: monospace; user-select: none;">[${log.time}]</span> <span style="color: ${color}">${log.message}</span>`;
        container.appendChild(entry);
        container.scrollTop = container.scrollHeight;
    }

    function loadSavedLogs() {
        const logContainer = document.getElementById('hh-log-window');
        const logs = JSON.parse(localStorage.getItem('hh_persistent_logs') || '[]');
        if (logContainer) logs.forEach(log => renderSingleLog(log, logContainer));
    }

    // --- УТИЛИТЫ И DOM ---
    function setReactValue(element, value) {
        const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value").set;
        if (setter) {
            setter.call(element, value);
            element.dispatchEvent(new Event('input', { bubbles: true }));
            element.dispatchEvent(new Event('change', { bubbles: true }));
        }
    }

    function getIgnoredIds() { return JSON.parse(localStorage.getItem('hh_ignored_ids') || '[]'); }
    function addToIgnore(id) {
        let ignored = getIgnoredIds();
        if (!ignored.includes(id)) {
            ignored.push(id);
            localStorage.setItem('hh_ignored_ids', JSON.stringify(ignored));
        }
    }

    function getVacancyId(url) {
        const match = url.match(/vacancyId=([0-9]+)/) || url.match(/\/vacancy\/([0-9]+)/);
        return match ? match[1] : null;
    }

    // --- ПАГИНАЦИЯ ---
    function findNextPageLink() {
        const nextBtn = document.querySelector('[data-qa="pager-next"]');
        if (nextBtn && nextBtn.href) return nextBtn.href;

        const pages = document.querySelectorAll('[data-qa="pager-page"]');
        let currentPageNum = -1;

        pages.forEach(p => {
            if (p.getAttribute('aria-current') === 'true' || p.matches('[class*="magritte-number-pages-action-selected___"]')) {
                currentPageNum = parseInt(p.innerText);
            }
        });

        if (currentPageNum !== -1) {
            for (let p of pages) {
                if (parseInt(p.innerText) === currentPageNum + 1) return p.href;
            }
        }
        return null;
    }

    // --- КОНТРОЛЬ СОСТОЯНИЯ КАПЧИ ---
    let captchaInterval = null;

    function isCaptchaPresent() {
        const img = document.querySelector('img[data-qa="account-captcha-picture"]');
        const hasText = document.body.innerText.includes('Пройдите капчу') || document.body.innerText.includes('Подтвердите, что вы не робот');
        return Boolean(img || hasText);
    }

    function triggerCaptchaAlarm(on) {
        const panel = document.getElementById('hh-modern-panel');
        if (!panel) return;

        if (on) {
            panel.classList.add('hh-panel-alarm');
            if (!captchaInterval) {
                playAlarmSound();
                captchaInterval = setInterval(playAlarmSound, 2500);
            }
        } else {
            panel.classList.remove('hh-panel-alarm');
            if (captchaInterval) {
                clearInterval(captchaInterval);
                captchaInterval = null;
            }
        }
    }

    async function waitCaptchaResolved() {
        if (!isCaptchaPresent()) return;

        addLog("🛑 ОБНАРУЖЕНА КАПЧА! Введите текст с картинки...", "error");
        triggerCaptchaAlarm(true);

        while (isCaptchaPresent()) {
            await sleep(1000);
        }

        triggerCaptchaAlarm(false);
        addLog("🟢 Капча пройдена! Возобновляю работу...", "success");
        await randomSleep(2000, 3500);
    }

    // --- WATCHDOG ---
    function startWatchdog() {
        setInterval(async () => {
            if (localStorage.getItem('hh_auto_running') !== 'true') return;

            if (isCaptchaPresent()) {
                await waitCaptchaResolved();
                return;
            }

            const url = window.location.href;
            const bodyText = document.body.innerText.toLowerCase();

            if (bodyText.includes('не более 200 откликов') || bodyText.includes('исчерпали лимит откликов')) {
                addLog("🛑 ЛИМИТ HH ИСЧЕРПАН. Стоп.", "error");
                localStorage.setItem('hh_auto_running', 'false');
                updatePanel();
                return;
            }

            if (url.includes('/search/vacancy')) {
                localStorage.setItem('hh_last_search_url', url);
                return;
            }

            const hasTest = document.querySelectorAll('input[type="radio"], input[type="checkbox"]').length > 0 ||
                            bodyText.includes('ответьте на вопросы') || bodyText.includes('тест') || bodyText.includes('анкет');

            const successText = bodyText.includes('вы откликнулись') || bodyText.includes('отклик отправлен');
            const applyBtn = document.querySelector('[data-qa="vacancy-response-link-top"], [data-qa="vacancy-response-link-bottom"]');
            const modalOpened = document.querySelector('[data-qa="vacancy-response-popup-form-letter-input"]');

            if (successText) {
                addLog("✅ Отклик отправлен. Возвращаюсь...", "success");
                let current = parseInt(localStorage.getItem('hh_counter') || '0');
                localStorage.setItem('hh_counter', current + 1);
                const vId = getVacancyId(url);
                if (vId) addToIgnore(vId);
                window.location.href = localStorage.getItem('hh_last_search_url') || '/search/vacancy';
            }
            else if (hasTest || (!applyBtn && !modalOpened)) {
                addLog("⚠️ Обнаружен тест или тупик. Ухожу...", "error");
                const vId = getVacancyId(url);
                if (vId) addToIgnore(vId);
                window.location.href = localStorage.getItem('hh_last_search_url') || '/search/vacancy';
            }
            else if (applyBtn && !modalOpened) {
                addLog("🔄 Найдена кнопка отклика. Пробую нажать...", "process");
                applyBtn.click();
            }
        }, 1500);
    }

    // --- ИНТЕРФЕЙС ПАНЕЛИ ---
    function createControlPanel() {
        if (document.getElementById('hh-modern-panel')) { updatePanel(); return; }

        const style = document.head.appendChild(document.createElement('style'));
        style.innerHTML = `
            @keyframes pulse-green { 0% { box-shadow: 0 0 0 0 rgba(74, 222, 128, 0.4); } 70% { box-shadow: 0 0 0 10px rgba(74, 222, 128, 0); } 100% { box-shadow: 0 0 0 0 rgba(74, 222, 128, 0); } }
            @keyframes alarm-flash { 0% { background: rgba(220, 38, 38, 0.95); box-shadow: 0 0 30px #ef4444; } 50% { background: rgba(23, 23, 23, 0.96); box-shadow: 0 0 10px transparent; } 100% { background: rgba(220, 38, 38, 0.95); box-shadow: 0 0 30px #ef4444; } }
            .hh-panel-alarm { animation: alarm-flash 1s infinite !important; border: 2px solid #ef4444 !important; }
            #hh-modern-panel { font-family: 'Inter', sans-serif; user-select: none; }
            #hh-log-window { user-select: text !important; cursor: text; }
            .terminal-button { transition: 0.2s; border: none; cursor: pointer; }
            .terminal-button:hover { filter: brightness(1.2); }
            input[type=number]::-webkit-inner-spin-button, input[type=number]::-webkit-outer-spin-button { -webkit-appearance: none; margin: 0; }
            input[type=number] { -moz-appearance: textfield; }
        `;

        const panel = document.body.appendChild(document.createElement('div'));
        panel.id = 'hh-modern-panel';
        Object.assign(panel.style, {
            position: 'fixed', bottom: '20px', right: '20px', zIndex: '999999',
            width: '360px', backgroundColor: 'rgba(23, 23, 23, 0.96)',
            backdropFilter: 'blur(12px)', borderRadius: '24px', padding: '20px',
            boxShadow: '0 20px 50px rgba(0,0,0,0.5)', border: '1px solid rgba(255,255,255,0.1)',
            display: 'flex', flexDirection: 'column', gap: '12px', color: '#fff'
        });

        panel.innerHTML = `
            <div style="display:flex; justify-content:space-between; align-items:center;">
                <div style="display:flex; align-items:center; gap:8px;">
                    <div id="hh-status-indicator" style="width:10px; height:10px; border-radius:50%; background:#666;"></div>
                    <span style="font-weight:700; font-size:14px;">HH TERMINAL <span style="color:#60a5fa">v2.5.0</span></span>
                </div>
                <div style="font-size:11px; color:#888;">by Myakotin</div>
            </div>

            <div style="display:flex; background:rgba(255,255,255,0.05); padding:12px; border-radius:18px; justify-content:space-between; align-items:center;">
                <div style="font-size:12px; color:#aaa; display:flex; align-items:center; gap:10px;">
                    Прогресс: <span id="hh-current-count" style="color:#fff; font-weight:700; font-size:16px;">0</span> /
                    <div style="display:flex; align-items:center; gap:6px; background:rgba(255,255,255,0.08); padding:2px 8px; border-radius:10px; border:1px solid rgba(255,255,255,0.1);">
                        <input type="number" id="hh-limit-input" min="1" max="200"
                            style="background:none; border:none; color:#60a5fa; font-weight:700; font-size:15px; width:40px; outline:none; text-align:center;"
                            placeholder="100">
                        <span style="font-size:10px; color:#555;">max 200</span>
                    </div>
                </div>
                <button id="hh-clear-logs" style="background:none; border:none; color:#666; font-size:10px; cursor:pointer;">Очистить лог</button>
            </div>

            <div id="hh-log-window" style="height:220px; overflow-y:auto; font-size:11px; padding:8px; font-family: monospace; scroll-behavior: smooth; border: 1px solid rgba(255,255,255,0.05); border-radius: 12px; background:rgba(0,0,0,0.2);"></div>

            <button id="hh-start-stop" class="terminal-button" style="width:100%; padding:14px; border-radius:16px; font-weight:700; font-size:14px; color:#fff;"></button>

            <div style="display:flex; gap:10px;">
                <button id="hh-reset-counter" class="terminal-button" style="flex:1; background:rgba(255,255,255,0.05); padding:10px; border-radius:12px; color:#888; font-size:10px;">Обнулить счетчик</button>
                <button id="hh-clear-ignore" class="terminal-button" style="flex:1; background:rgba(255,255,255,0.05); padding:10px; border-radius:12px; color:#888; font-size:10px;">Сбросить игнор</button>
            </div>
        `;

        loadSavedLogs();
        updatePanel();

        document.getElementById('hh-limit-input').onchange = (e) => {
            let val = Math.min(Math.max(parseInt(e.target.value) || 1, 1), 200);
            e.target.value = val;
            localStorage.setItem('hh_target_limit', val);
            addLog(`Новая цель: ${val}`, "process");
        };

        document.getElementById('hh-clear-logs').onclick = () => { localStorage.setItem('hh_persistent_logs', '[]'); document.getElementById('hh-log-window').innerHTML = ''; };
        document.getElementById('hh-reset-counter').onclick = () => { localStorage.setItem('hh_counter', '0'); location.reload(); };
        document.getElementById('hh-clear-ignore').onclick = () => { localStorage.setItem('hh_ignored_ids', '[]'); addLog("Список игнора очищен", "warning"); };
        document.getElementById('hh-start-stop').onclick = () => {
            const isRunning = localStorage.getItem('hh_auto_running') === 'true';
            localStorage.setItem('hh_auto_running', !isRunning);
            if (!isRunning) localStorage.setItem('hh_last_search_url', window.location.href);
            location.reload();
        };
    }

    function updatePanel() {
        const isRunning = localStorage.getItem('hh_auto_running') === 'true';
        const current = localStorage.getItem('hh_counter') || 0;
        const limit = localStorage.getItem('hh_target_limit') || 100;
        const btn = document.getElementById('hh-start-stop');
        if (btn) {
            btn.innerHTML = isRunning ? '🛑 ОСТАНОВИТЬ ПРОЦЕСС' : '🚀 ЗАПУСТИТЬ ОТКЛИКИ';
            btn.style.backgroundColor = isRunning ? '#ef4444' : '#2563eb';
        }
        const ind = document.getElementById('hh-status-indicator');
        if (ind) {
            ind.style.backgroundColor = isRunning ? '#4ade80' : '#ef4444';
            ind.style.animation = isRunning ? 'pulse-green 2s infinite' : 'none';
        }
        document.getElementById('hh-current-count').innerText = current;
        document.getElementById('hh-limit-input').value = limit;
    }

    async function processResponseFlow() {
        await waitCaptchaResolved();

        const confirmBtn = document.querySelector('[data-qa="relocation-warning-confirm"]');
        if (confirmBtn) { confirmBtn.click(); await randomSleep(1000, 1600); }

        const textarea = document.querySelector('[data-qa="vacancy-response-popup-form-letter-input"]');
        if (textarea) {
            setReactValue(textarea, COVER_LETTER);
            await randomSleep(800, 1400);
        }

        await waitCaptchaResolved();

        const submitBtn = document.querySelector('[data-qa="vacancy-response-submit-popup"]');
        if (submitBtn && !submitBtn.disabled) {
            submitBtn.click();
            return true;
        }
        return false;
    }

    async function startLogic() {
        if (localStorage.getItem('hh_auto_running') !== 'true') return;

        let currentTotal = parseInt(localStorage.getItem('hh_counter') || '0');
        let targetLimit = Math.min(parseInt(localStorage.getItem('hh_target_limit') || 100), 200);
        const ignoredIds = getIgnoredIds();

        if (window.location.href.includes('/search/vacancy')) {
            localStorage.setItem('hh_last_search_url', window.location.href);
        }

        addLog("Сканирование вакансий...", "process");
        let cards = document.querySelectorAll('[data-qa="vacancy-serp__vacancy"]');

        for (let card of cards) {
            if (localStorage.getItem('hh_auto_running') !== 'true' || currentTotal >= targetLimit) break;

            await waitCaptchaResolved();

            const button = card.querySelector('[data-qa="vacancy-serp__vacancy_response"]');
            const title = card.querySelector('[data-qa="serp-item__title"]')?.innerText || "Вакансия";
            if (!button || button.innerText.includes('Откликнулся')) continue;

            const vId = getVacancyId(button.getAttribute('href') || '');
            if (vId && ignoredIds.includes(vId)) continue;

            // Человекоподобный скролл до карточки перед кликом
            card.scrollIntoView({ behavior: 'smooth', block: 'center' });
            await randomSleep(800, 1600);

            addLog(`Откликаюсь: ${title.substring(0, 30)}...`, "process");
            button.click();

            let modalWait = 0;
            let success = false;
            while (modalWait < 5000) {
                await waitCaptchaResolved();

                if (!window.location.href.includes('/search/vacancy')) {
                    addLog("↪️ Замечен редирект, ожидаю...", "warning");
                    return;
                }

                success = await processResponseFlow();
                if (success) {
                    currentTotal++;
                    localStorage.setItem('hh_counter', currentTotal);
                    updatePanel();
                    addLog("Успех!", "success");
                    // Человеческая пауза между успешными откликами (3–6 сек)
                    await randomSleep(3000, 6000);
                    break;
                }

                await sleep(500);
                modalWait += 500;
            }
        }

        // Переход на следующую страницу
        if (localStorage.getItem('hh_auto_running') !== 'true') return;

        if (currentTotal < targetLimit) {
            const nextUrl = findNextPageLink();
            if (nextUrl) {
                addLog("Перехожу на следующую страницу...", "success");
                await randomSleep(2000, 4000);
                window.location.href = nextUrl;
            } else {
                addLog("❌ Кнопки 'Далее' и цифр не найдено. Стоп.", "error");
                localStorage.setItem('hh_auto_running', 'false');
                updatePanel();
            }
        } else {
            addLog("Цель достигнута!", "success");
            localStorage.setItem('hh_auto_running', 'false');
            updatePanel();
        }
    }

    createControlPanel();
    startWatchdog();
    if (window.location.href.includes('/search/vacancy') && localStorage.getItem('hh_auto_running') === 'true') {
        setTimeout(startLogic, 2500);
    }
})();