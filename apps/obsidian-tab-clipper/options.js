import {
  DEFAULT_SETTINGS,
  SETTINGS_STORAGE_KEY,
  getSettingsStatus,
  loadSettings,
  saveSettings,
} from './storage.js';

const overallBadgeEl = document.getElementById('options-overall-badge');
const formEl = document.getElementById('options-form');
const saveStatusEl = document.getElementById('options-save-status');

const inputs = {
  githubPat: document.getElementById('opt-github-pat'),
  githubRepo: document.getElementById('opt-github-repo'),
  githubBranch: document.getElementById('opt-github-branch'),
  geminiApiKey: document.getElementById('opt-gemini-key'),
  geminiModel: document.getElementById('opt-gemini-model'),
};

const fieldBadges = {
  githubPat: document.getElementById('opt-status-github-pat'),
  githubRepo: document.getElementById('opt-status-github-repo'),
  githubBranch: document.getElementById('opt-status-github-branch'),
  geminiApiKey: document.getElementById('opt-status-gemini-key'),
  geminiModel: document.getElementById('opt-status-gemini-model'),
};

function updateBadge(element, text, variant = 'default') {
  element.textContent = text;
  element.className = 'badge';
  if (variant === 'success') {
    element.classList.add('badge-success');
  } else if (variant === 'warning') {
    element.classList.add('badge-warning');
  }
}

function setStatus(message, tone = 'info') {
  saveStatusEl.textContent = message;
  saveStatusEl.dataset.tone = tone;
}

function renderSettings(settings) {
  inputs.githubPat.value = settings.githubPat;
  inputs.githubRepo.value = settings.githubRepo;
  inputs.githubBranch.value = settings.githubBranch || DEFAULT_SETTINGS.githubBranch;
  inputs.geminiApiKey.value = settings.geminiApiKey;
  inputs.geminiModel.value = settings.geminiModel || DEFAULT_SETTINGS.geminiModel;

  const status = getSettingsStatus(settings);
  const overallVariant =
    status.overall === 'configured'
      ? 'success'
      : status.overall === 'partial'
        ? 'warning'
        : 'default';

  updateBadge(overallBadgeEl, status.overallLabel, overallVariant);

  for (const [key, badgeEl] of Object.entries(fieldBadges)) {
    const isSet = Boolean(status.fields[key]);
    updateBadge(badgeEl, isSet ? '保存済み' : '未設定', isSet ? 'success' : 'default');
  }
}

async function refresh() {
  const settings = await loadSettings();
  renderSettings(settings);
}

formEl.addEventListener('submit', async (event) => {
  event.preventDefault();

  const result = await saveSettings({
    githubPat: inputs.githubPat.value,
    githubRepo: inputs.githubRepo.value,
    githubBranch: inputs.githubBranch.value,
    geminiApiKey: inputs.geminiApiKey.value,
    geminiModel: inputs.geminiModel.value,
  });

  if (!result.ok) {
    setStatus(result.errors.join(' '), 'error');
    return;
  }

  renderSettings(result.settings);
  setStatus('設定を保存しました。', 'success');
});

chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName === 'local' && changes[SETTINGS_STORAGE_KEY]) {
    refresh();
  }
});

refresh();
