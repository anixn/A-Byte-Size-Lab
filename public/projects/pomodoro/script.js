const POMODORO_COUNT_KEY = 'pomodoroCompletedCount';

let minutes = 25;
let seconds = 0;
let timerInterval;
let pomodoroCount = loadPomodoroCount();
let isTimerRunning = false;

function loadPomodoroCount() {
    const saved = parseInt(localStorage.getItem(POMODORO_COUNT_KEY), 10);
    return Number.isFinite(saved) && saved > 0 ? saved : 0;
}

const minutesElement = document.getElementById('minutes');
const secondsElement = document.getElementById('seconds');
const toggleTimerButton = document.getElementById('toggle-timer');
const resetButton = document.getElementById('reset');
const clearAllTasksButton = document.getElementById('clear-all-tasks');
const toDoList = document.getElementById('to-do-list');
const newTaskInput = document.getElementById('new-task');
const backgroundAudio = document.getElementById('background-audio');
const toggleMusicButton = document.getElementById('toggle-music');
const currentTaskElement = document.getElementById('current-task');
const currentTaskText = document.getElementById('current-task-text');
const completeCurrentTaskButton = document.getElementById('complete-current-task');
const pomodoroCountElement = document.getElementById('pomodoro-count-value');
const audioSelect = document.getElementById('audio-select');
const decreaseTimeButton = document.getElementById('decrease-time');
const increaseTimeButton = document.getElementById('increase-time');
const backgroundChanger = document.getElementById('background-changer');
const taskForm = document.getElementById('task-form');
const completedList = document.getElementById('completed-list');
const completedSection = document.getElementById('completed-section');
const toggleCompletedButton = document.getElementById('toggle-completed');
const completedCountElement = document.getElementById('completed-count');
const clearCompletedButton = document.getElementById('clear-completed');
const taskEmptyElement = document.getElementById('task-empty');
const taskEmptyText = document.getElementById('task-empty-text');
const taskCountElement = document.getElementById('task-count');
const alertsElement = document.getElementById('alerts');
const containerElement = document.querySelector('.container');
const workspaceElement = document.querySelector('.workspace');
const taskPanelElement = document.getElementById('task-panel');
const hideTasksButton = document.getElementById('hide-tasks');
const showTasksButton = document.getElementById('show-tasks');
const showTasksCountElement = document.getElementById('show-tasks-count');

const TASK_STORAGE_KEY = 'pomodoroTasks';
const TASKS_HIDDEN_KEY = 'pomodoroTasksHidden';
let tasks = [];
let currentTaskId = null;
let completedExpanded = false;
let tasksHidden = false;
let isMusicMuted = localStorage.getItem('pomodoroMusicMuted') === '1';
let playerAlertTimeout;

const backgroundImages = [
    'ThinkingPlace.webp',
    'ThinkingPlace1.webp',
    'ThinkingPlace2.webp',
    'ThinkingPlace3.webp'
];
let currentBackgroundIndex = 0;

function changeBackground() {
    currentBackgroundIndex = (currentBackgroundIndex + 1) % backgroundImages.length;
    document.body.style.backgroundImage = `url('${backgroundImages[currentBackgroundIndex]}')`;
    localStorage.setItem('pomodoroBackground', currentBackgroundIndex);
}

document.addEventListener('DOMContentLoaded', function() {
    loadTasks();
    setTasksHidden(localStorage.getItem(TASKS_HIDDEN_KEY) === '1', false);
    const saved = localStorage.getItem('pomodoroBackground');
    if (saved !== null) {
        currentBackgroundIndex = parseInt(saved);
        document.body.style.backgroundImage = `url('${backgroundImages[currentBackgroundIndex]}')`;
    }
});

window.addEventListener('beforeunload', (e) => {
    if (isTimerRunning) {
        e.preventDefault();
        e.returnValue = 'Your timer is still running! Are you sure you want to leave?';
        return 'Your timer is still running! Are you sure you want to leave?';
    }
});

/* ---------- TASK MANAGER ---------- */

function createTaskId() {
    return `task-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

function getNowTime() {
    return new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });
}

function loadTasks() {
    let saved = [];
    try {
        saved = JSON.parse(localStorage.getItem(TASK_STORAGE_KEY) || '[]');
    } catch (error) {
        saved = [];
    }
    if (!Array.isArray(saved)) saved = [];

    // Supports both the legacy { text, time } format and the current format.
    tasks = saved
        .filter(task => task && typeof task.text === 'string' && task.text.trim())
        .map(task => ({
            id: typeof task.id === 'string' && task.id ? task.id : createTaskId(),
            text: task.text.trim(),
            time: typeof task.time === 'string' && task.time ? task.time : getNowTime(),
            done: Boolean(task.done),
            current: Boolean(task.current)
        }));

    const seenIds = new Set();
    tasks.forEach(task => {
        while (seenIds.has(task.id)) task.id = createTaskId();
        seenIds.add(task.id);
    });

    const savedCurrent = tasks.find(task => task.current && !task.done);
    currentTaskId = savedCurrent ? savedCurrent.id : null;

    renderTasks();
}

function saveTasks() {
    const payload = tasks.map(task => ({
        id: task.id,
        text: task.text,
        time: task.time,
        done: task.done,
        current: task.id === currentTaskId && !task.done
    }));
    localStorage.setItem(TASK_STORAGE_KEY, JSON.stringify(payload));
}

function renderTasks() {
    toDoList.innerHTML = '';
    completedList.innerHTML = '';

    const activeTasks = tasks.filter(task => !task.done);
    const completedTasks = tasks.filter(task => task.done);

    activeTasks.forEach(task => toDoList.appendChild(createTaskElement(task, false)));
    completedTasks.forEach(task => completedList.appendChild(createTaskElement(task, true)));

    if (activeTasks.length === 0) {
        taskEmptyElement.hidden = false;
        taskEmptyText.textContent = tasks.length === 0
            ? 'No tasks yet. Add your first task above and click it to focus.'
            : 'All done — nice work! Add a new task above.';
    } else {
        taskEmptyElement.hidden = true;
    }

    taskCountElement.textContent = activeTasks.length === 0
        ? 'All clear'
        : `${activeTasks.length} active`;

    updateClearAllAvailability();

    completedSection.hidden = completedTasks.length === 0;
    completedCountElement.textContent = completedTasks.length;
    if (completedTasks.length === 0) completedExpanded = false;
    setCompletedExpanded(completedExpanded);

    updateShowTasksCount();
    renderCurrentTask();
}

function updateShowTasksCount() {
    const activeCount = tasks.filter(task => !task.done).length;
    showTasksCountElement.textContent = activeCount;
    showTasksCountElement.hidden = activeCount === 0;
    showTasksButton.setAttribute(
        'aria-label',
        activeCount > 0 ? `Show task manager (${activeCount} active)` : 'Show task manager'
    );
}

function setTasksHidden(hidden, persist = true) {
    tasksHidden = Boolean(hidden);
    containerElement.classList.toggle('tasks-hidden', tasksHidden);
    workspaceElement.classList.toggle('tasks-hidden', tasksHidden);
    taskPanelElement.hidden = tasksHidden;
    showTasksButton.hidden = !tasksHidden;
    hideTasksButton.setAttribute('aria-expanded', String(!tasksHidden));
    showTasksButton.setAttribute('aria-expanded', String(!tasksHidden));
    if (persist) {
        localStorage.setItem(TASKS_HIDDEN_KEY, tasksHidden ? '1' : '0');
    }
    updateShowTasksCount();
}

function createTaskElement(task, isCompleted) {
    const li = document.createElement('li');
    li.className = 'task-item' +
        (isCompleted ? ' is-done' : '') +
        (!isCompleted && task.id === currentTaskId ? ' is-current' : '');
    li.dataset.id = task.id;

    const checkButton = document.createElement('button');
    checkButton.type = 'button';
    checkButton.className = 'task-check';
    checkButton.setAttribute('role', 'checkbox');
    checkButton.setAttribute('aria-checked', String(isCompleted));
    checkButton.setAttribute(
        'aria-label',
        isCompleted ? `Restore "${task.text}"` : `Mark "${task.text}" as done`
    );
    checkButton.title = isCompleted ? 'Restore task' : 'Mark as done';
    checkButton.innerHTML =
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"></polyline></svg>';
    checkButton.addEventListener('click', (e) => {
        e.stopPropagation();
        toggleTaskDone(task.id);
    });

    const content = document.createElement(isCompleted ? 'div' : 'button');
    content.className = 'task-body';
    if (!isCompleted) {
        content.type = 'button';
    }

    const textSpan = document.createElement('span');
    textSpan.className = 'task-text';
    textSpan.textContent = task.text;

    const meta = document.createElement('span');
    meta.className = 'task-meta';

    const timeSpan = document.createElement('span');
    timeSpan.className = 'task-time';
    timeSpan.textContent = task.time;
    meta.appendChild(timeSpan);

    if (!isCompleted && task.id === currentTaskId) {
        const badge = document.createElement('span');
        badge.className = 'task-focus-badge';
        badge.textContent = 'Focusing';
        meta.appendChild(badge);
    }

    content.appendChild(textSpan);
    content.appendChild(meta);

    const del = document.createElement('button');
    del.type = 'button';
    del.className = 'delete-task';
    del.title = 'Delete task';
    del.setAttribute('aria-label', `Delete "${task.text}"`);
    del.innerHTML =
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>';
    del.addEventListener('click', (e) => {
        e.stopPropagation();
        deleteTask(task.id);
    });

    li.appendChild(checkButton);
    li.appendChild(content);
    li.appendChild(del);

    if (!isCompleted) {
        content.setAttribute(
            'aria-label',
            `Focus on "${task.text}" and start the timer`
        );
        content.title = 'Focus on this task and start the timer';
        content.addEventListener('click', (e) => {
            e.stopPropagation();
            setCurrentTask(task.id);
        });
        li.addEventListener('click', () => setCurrentTask(task.id));
    }

    return li;
}

function renderCurrentTask() {
    const currentTask = tasks.find(task => task.id === currentTaskId && !task.done);
    if (!currentTask) {
        currentTaskId = null;
        currentTaskElement.classList.remove('has-task');
        currentTaskElement.hidden = true;
        currentTaskText.textContent = '';
        completeCurrentTaskButton.hidden = true;
        return;
    }
    currentTaskElement.hidden = false;
    currentTaskElement.classList.add('has-task');
    currentTaskText.textContent = currentTask.text;
    completeCurrentTaskButton.hidden = false;
}

function setCompletedExpanded(expanded) {
    completedExpanded = expanded;
    toggleCompletedButton.setAttribute('aria-expanded', String(expanded));
    completedList.hidden = !expanded;
}

function addTask() {
    const text = newTaskInput.value.trim();
    if (!text) {
        taskForm.classList.remove('is-invalid');
        void taskForm.offsetWidth;
        taskForm.classList.add('is-invalid');
        newTaskInput.focus();
        return;
    }

    tasks.push({
        id: createTaskId(),
        text,
        time: getNowTime(),
        done: false,
        current: false
    });
    newTaskInput.value = '';
    taskForm.classList.remove('is-invalid');
    saveTasks();
    renderTasks();
    newTaskInput.focus();
}

function toggleTaskDone(taskId) {
    const task = tasks.find(t => t.id === taskId);
    if (!task) return;

    task.done = !task.done;
    if (task.done) {
        if (currentTaskId === taskId) currentTaskId = null;
        completedExpanded = true;
    }
    saveTasks();
    renderTasks();
}

function deleteTask(taskId) {
    tasks = tasks.filter(t => t.id !== taskId);
    if (currentTaskId === taskId) currentTaskId = null;
    saveTasks();
    renderTasks();
}

function setCurrentTask(taskId) {
    const task = tasks.find(t => t.id === taskId && !t.done);
    if (!task) return;

    if (currentTaskId !== taskId) {
        currentTaskId = taskId;
        saveTasks();
        renderTasks();
    }

    // Focusing a task always starts (or resumes) the timer automatically.
    startTimer();
}

function completeCurrentTask() {
    if (!currentTaskId) return;
    toggleTaskDone(currentTaskId);
}

function clearCompletedTasks() {
    tasks = tasks.filter(t => !t.done);
    saveTasks();
    renderTasks();
}

function updateClearAllAvailability() {
    clearAllTasksButton.disabled = tasks.length === 0 && pomodoroCount === 0;
}

function clearAllTasks() {
    tasks = [];
    currentTaskId = null;
    completedExpanded = false;
    pomodoroCount = 0;
    localStorage.removeItem(POMODORO_COUNT_KEY);
    pomodoroCountElement.textContent = pomodoroCount;
    saveTasks();
    renderTasks();
}

/* ---------- TIMER ---------- */

function updateDisplay() {
    minutesElement.textContent = String(minutes).padStart(2, '0');
    secondsElement.textContent = String(seconds).padStart(2, '0');
}

function updateTimer() {
    seconds--;
    if (seconds < 0) {
        seconds = 59;
        minutes--;
    }
    if (minutes < 0) {
        clearInterval(timerInterval);
        alert('Pomodoro complete!');
        pomodoroCount++;
        pomodoroCountElement.textContent = pomodoroCount;
        localStorage.setItem(POMODORO_COUNT_KEY, String(pomodoroCount));
        updateClearAllAvailability();
        resetTimer();
        return;
    }
    updateDisplay();
}

function showPlayerAlert(message) {
    if (!alertsElement) return;
    alertsElement.textContent = message;
    clearTimeout(playerAlertTimeout);
    playerAlertTimeout = setTimeout(() => {
        alertsElement.textContent = '';
    }, 4000);
}

function setTimerRunningUI(running) {
    const label = running ? 'Pause timer' : 'Start timer';
    toggleTimerButton.style.backgroundColor = running ? '#c4a83c' : '';
    toggleTimerButton.setAttribute('aria-pressed', String(running));
    toggleTimerButton.setAttribute('aria-label', label);
    toggleTimerButton.title = `${label} (Space)`;
}

function syncMusicButton() {
    const label = isMusicMuted ? 'Unmute background music' : 'Mute background music';
    toggleMusicButton.style.backgroundColor = '';
    toggleMusicButton.setAttribute('aria-pressed', String(isMusicMuted));
    toggleMusicButton.setAttribute('aria-label', label);
    toggleMusicButton.title = `${label} (M)`;
}

function playMusic() {
    if (isMusicMuted) {
        syncMusicButton();
        return;
    }
    const playPromise = backgroundAudio.play();
    if (playPromise && typeof playPromise.catch === 'function') {
        playPromise.catch(() => {
            syncMusicButton();
            if (!isMusicMuted) {
                showPlayerAlert('Background music could not be played. Please try again.');
            }
        });
    }
}

function pauseMusic() {
    if (!backgroundAudio.paused) {
        backgroundAudio.pause();
    }
    syncMusicButton();
}

function startTimer() {
    if (isTimerRunning) return;
    clearInterval(timerInterval);
    timerInterval = setInterval(updateTimer, 1000);
    isTimerRunning = true;
    setTimerRunningUI(true);
    playMusic();
}

function pauseTimer() {
    if (!isTimerRunning) return;
    clearInterval(timerInterval);
    isTimerRunning = false;
    setTimerRunningUI(false);
    pauseMusic();
}

function toggleTimer() {
    if (isTimerRunning) {
        pauseTimer();
    } else {
        startTimer();
    }
}

function resetTimer() {
    clearInterval(timerInterval);
    isTimerRunning = false;
    minutes = 25;
    seconds = 0;
    updateDisplay();
    setTimerRunningUI(false);
    pauseMusic();
}

function toggleMusic() {
    isMusicMuted = !isMusicMuted;
    localStorage.setItem('pomodoroMusicMuted', isMusicMuted ? '1' : '0');
    if (isMusicMuted) {
        pauseMusic();
    } else {
        syncMusicButton();
        playMusic();
    }
}

function changeAudio() {
    const wasPlaying = !backgroundAudio.paused;
    backgroundAudio.src = audioSelect.value;
    backgroundAudio.load();
    if (wasPlaying) {
        playMusic();
    } else {
        syncMusicButton();
    }
}

function decreaseTime() {
    if (minutes >= 5) minutes -= 5;
    else minutes = 0;
    updateDisplay();
}

function increaseTime() {
    minutes += 5;
    updateDisplay();
}

/* ---------- KEYBOARD SHORTCUTS ---------- */

function isTypingTarget(target) {
    return target instanceof Element &&
        Boolean(target.closest('input, textarea, select, [contenteditable=""], [contenteditable="true"]'));
}

function focusNewTaskInput() {
    if (tasksHidden) {
        setTasksHidden(false);
    }
    newTaskInput.focus();
}

document.addEventListener('keydown', (event) => {
    if (event.defaultPrevented || event.repeat) return;
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (isTypingTarget(event.target)) return;

    if (event.code === 'Space' || event.key === ' ') {
        // Inside the task panel, let Space activate focused checkboxes/buttons natively.
        if (event.target instanceof Element &&
            event.target.closest('.task-panel button, .task-panel [role="checkbox"]')) {
            return;
        }
        event.preventDefault();
        toggleTimer();
        return;
    }

    switch (event.key.toLowerCase()) {
        case 'r':
            event.preventDefault();
            resetTimer();
            break;
        case 'q':
            event.preventDefault();
            focusNewTaskInput();
            break;
        case 't':
            event.preventDefault();
            (tasksHidden ? showTasksButton : hideTasksButton).click();
            break;
        case 'm':
            event.preventDefault();
            toggleMusic();
            break;
    }
});

/* ---------- EVENTS ---------- */

taskForm.addEventListener('submit', (e) => {
    e.preventDefault();
    addTask();
});
newTaskInput.addEventListener('input', () => {
    taskForm.classList.remove('is-invalid');
});
toggleCompletedButton.addEventListener('click', () => {
    setCompletedExpanded(!completedExpanded);
});
clearCompletedButton.addEventListener('click', clearCompletedTasks);
completeCurrentTaskButton.addEventListener('click', completeCurrentTask);
clearAllTasksButton.addEventListener('click', clearAllTasks);
hideTasksButton.addEventListener('click', () => {
    setTasksHidden(true);
    showTasksButton.focus();
});
showTasksButton.addEventListener('click', () => {
    setTasksHidden(false);
    hideTasksButton.focus();
});

toggleTimerButton.addEventListener('click', toggleTimer);
resetButton.addEventListener('click', resetTimer);
toggleMusicButton.addEventListener('click', toggleMusic);
backgroundAudio.addEventListener('play', syncMusicButton);
backgroundAudio.addEventListener('pause', syncMusicButton);
backgroundAudio.addEventListener('ended', syncMusicButton);
backgroundAudio.addEventListener('error', () => {
    syncMusicButton();
    showPlayerAlert('Background music could not be loaded. Please check the selected track.');
});
decreaseTimeButton.addEventListener('click', decreaseTime);
increaseTimeButton.addEventListener('click', increaseTime);
audioSelect.addEventListener('change', changeAudio);
backgroundChanger.addEventListener('click', changeBackground);

setTimerRunningUI(false);
syncMusicButton();
pomodoroCountElement.textContent = pomodoroCount;
updateDisplay();
