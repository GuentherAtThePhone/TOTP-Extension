// ------------------ Element References ------------------
const settingsBtn = document.getElementById("settingsBtn");
const accountsView = document.getElementById("accountsView");
const accountsDiv = document.getElementById("accounts");
const shareView = document.getElementById("shareView");
const shareUrlInput = document.getElementById("shareUrl");
const shareQrCanvas = document.getElementById("shareQrCode");
const closeShareViewBtn = document.getElementById("closeShareView");
const copyShareUrlBtn = document.getElementById("copyShareUrl");
const saveShareQrCodeBtn = document.getElementById("saveShareQrCode");
copyShareUrlBtn.title = browser.i18n.getMessage("copyText");
copyShareUrlBtn.setAttribute("aria-label", browser.i18n.getMessage("copyText"));
const addAccountBtn = document.getElementById("addAccount");
const exportAccountsBtn = document.getElementById("exportAccounts");

const addAccountView = document.getElementById("addAccountView");
const importBtn = document.getElementById("importBtn");
const importManualBtn = document.getElementById("manualEntry");
const importUrlBtn = document.getElementById("urlEntry");
const urlEntryView = document.getElementById("urlEntryView");
const otpAuthUrlInput = document.getElementById("otpAuthUrlInput");
const addUrlAccountBtn = document.getElementById("addUrlAccount");
const cancelUrlAddBtn = document.getElementById("cancelUrlAdd");

const manualEntryView = document.getElementById("manualEntryView");
const issuerInput = document.getElementById("issuerInput");
const accountInput = document.getElementById("accountInput");
const secretInput = document.getElementById("secretInput");
const toggleSecretBtn = document.getElementById("toggleSecret");
const digitsInput = document.getElementById("digitsInput");
const algorithmInput = document.getElementById("algorithmInput");
const periodInput = document.getElementById("periodInput");
const counterInput = document.getElementById("counterInput");
const algorithmView = document.getElementById("algorithmView");
const periodView = document.getElementById("periodView");
const counterView = document.getElementById("counterView");

const saveAccountBtn = document.getElementById("saveAccount");
const cancelAddBtn = document.getElementById("cancelAdd");
const deleteBtn = document.getElementById("deleteAccount");

const passwordEntryView = document.getElementById("passwordEntryView");
const passwordInput = document.getElementById("passwordInput");
const passwordSetBtn = document.getElementById("setPasswordButton");

// ------------------ Global Elements ------------------

let accounts = [];
let accountElements = new Map();
let lastTimeSlot = [];
let editingIndex = null;
var password;
var showNextCode;
var showServiceImages;
var allowRemoteImages;
var showAccountUrlButton;
let draggedElement = null;
const bundledLogoLuminanceCache = new Map();

// ------------------ Button Event Listeners ------------------

settingsBtn.addEventListener("click", () => {
  try{
    browser.tabs.create({ url: browser.runtime.getURL('../Views/settings.html') });
  } catch (e) {
  }
  window.close();
});

addAccountBtn.addEventListener("click", () => showAddOptions());
closeShareViewBtn.addEventListener("click", showAccountsView);
copyShareUrlBtn.addEventListener("click", () => copyAccountUrl(shareUrlInput.value, copyShareUrlBtn));
saveShareQrCodeBtn.addEventListener("click", saveShareQrCode);

exportAccountsBtn.addEventListener("click", () => {
  if (!accounts.length) {
    alert(browser.i18n.getMessage("ExportFailedText"));
    return;
  }

  const dataStr = JSON.stringify(accounts, null, 2);
  const blob = new Blob([dataStr], { type: "application/json" });
  const url = URL.createObjectURL(blob);

  const a = document.createElement("a");
  a.href = url;
  a.download = "totp-backup.json";
  document.body.appendChild(a);
  a.click();

  document.body.removeChild(a);
  URL.revokeObjectURL(url);
});

importBtn.addEventListener("click", () => {
  try {
    browser.tabs.create({ url: browser.runtime.getURL('../Views/import.html') });
  } catch (e) {
  }
  window.close();
});

importManualBtn.addEventListener("click", () => showAddView());

importUrlBtn.addEventListener("click", () => {
  accountsView.style.display = "none";
  addAccountView.style.display = "none";
  urlEntryView.style.display = "block";
  manualEntryView.style.display = "none";
  passwordEntryView.style.display = "none";
  otpAuthUrlInput.value = "";
  otpAuthUrlInput.focus();
});

addUrlAccountBtn.addEventListener("click", async () => {
  const account = await parseOtpauth(otpAuthUrlInput.value.trim());
  if (!account) {
    alert(browser.i18n.getMessage("invalidOtpAuthUrlText"));
    return;
  }

  accounts.push(account);
  await saveAccounts(accounts, password);
  browser.storage.local.remove("uiState");
  showAccountsView();
  renderAccounts();
});

cancelUrlAddBtn.addEventListener("click", showAccountsView);

toggleSecretBtn.addEventListener("click", () => {
  if (secretInput.type === "password") {
    secretInput.type = "text";
    toggleSecretBtn.textContent = "🙈";
  } else {
    secretInput.type = "password";
    toggleSecretBtn.textContent = "👁";
  }
});

deleteBtn.addEventListener("click", async () => {
  if (editingIndex !== null) {
    const acc = accounts[editingIndex];
    // Bestätigungsdialog
    const accountName = acc.issuer || acc.account || acc.label || "";
    const confirmed = confirm(browser.i18n.getMessage("confirmDeleteAccountText").replace("{accName}", accountName));
    if (!confirmed) return;

    accounts.splice(editingIndex, 1);
    await saveAccounts(accounts, password);
    showAccountsView();
    renderAccounts();
  }
});

saveAccountBtn.addEventListener("click", async () => {
  const issuer = issuerInput.value.trim();
  const account = accountInput.value.trim();
  const secret = secretInput.value.trim();
  const digits = parseInt(digitsInput.value);
  const algorithm = algorithmInput.value;
  const period = parseInt(periodInput.value);
  const counter = Number(counterInput.value);

  if (!issuer && !account) return;
  if (!secret && editingIndex === null) return;

  if (editingIndex !== null) {
    const acc = accounts[editingIndex];
    if (issuer) {
      acc.issuer = issuer;
    } else {
      delete acc.issuer;
    }
    if (account) {
      acc.account = account;
    } else {
      delete acc.account;
    }
    if (Object.prototype.hasOwnProperty.call(acc, "label")) {
      const label = issuer && account
        ? issuer + ":" + account
        : account || issuer;
      if (label) {
        acc.label = label;
      } else {
        delete acc.label;
      }
    }
    if (secret) acc.secret = secret;
    acc.digits = digits;
    acc.algorithm = algorithm;
    if (isHOTP(acc)) {
      delete acc.period;
      if (Number.isSafeInteger(counter) && counter >= 0) {
        acc.counter = counter;
      } else {
        counterInput.reportValidity();
        return;
      }
    } else {
      acc.period = period;
    }
  } else {
    accounts.push(new Account(secret, undefined, account || undefined, issuer || undefined, digits, algorithm, 'TOTP', undefined, period));
  }

  await saveAccounts(accounts, password);
  browser.storage.local.remove("uiState");
  showAccountsView();
  renderAccounts();
});

cancelAddBtn.addEventListener("click", showAccountsView);


// ------------------ Functions -----------------

function waitForButtonClick(buttonElement, inputElement) {
  return new Promise((resolve) => {
    function cleanup(event) {
      buttonElement.removeEventListener("click", onClick);
      inputElement.removeEventListener("keydown", onKeyDown);
      resolve(event);
    }

    function onClick(event) {
      cleanup(event);
    }

    function onKeyDown(event) {
      if (event.key === "Enter") {
        cleanup(event);
      }
    }

    buttonElement.addEventListener("click", onClick);
    inputElement.addEventListener("keydown", onKeyDown);
  });
}

async function setPassword() {
  accountsView.style.display = "none";
  addAccountView.style.display = "none";
  manualEntryView.style.display = "none";
  passwordInput.value = "";
  passwordEntryView.style.display = "block";

  await waitForButtonClick(passwordSetBtn, passwordInput);

  const enteredPassword = passwordInput.value;
  passwordInput.value = "";
  accountsView.style.display = "flex";
  addAccountView.style.display = "none";
  manualEntryView.style.display = "none";
  passwordEntryView.style.display = "none";

  return enteredPassword;
}

function showAddOptions() {
  accountsView.style.display = "none";
  addAccountView.style.display = "block";
  urlEntryView.style.display = "none";
  manualEntryView.style.display = "none";
  passwordEntryView.style.display = "none";
}

function showAddView(editIndex = null) {
  editingIndex = editIndex;
  accountsView.style.display = "none";
  addAccountView.style.display = "none";
  urlEntryView.style.display = "none";
  passwordEntryView.style.display = "none";
  manualEntryView.style.display = "block";
  algorithmView.style.display = "block";
  periodView.style.display = "block";
  counterView.style.display = "none";

  if (editIndex !== null) {
    const acc = accounts[editIndex];

    if(isHOTP(acc)){
      algorithmView.style.display = "none";
      periodView.style.display = "none";
      counterView.style.display = "block";
    }

    issuerInput.value = acc.issuer || "";
    accountInput.value = acc.account || acc.label || "";
    secretInput.value = acc.secret;
    digitsInput.value = acc.digits;
    algorithmInput.value = acc.algorithm || "SHA-1";
    periodInput.value = acc.period || 30;
    counterInput.value = acc.counter == null ? 0 : acc.counter;
    deleteBtn.style.display = "block";
    document.getElementById("newAccountLabel").textContent = browser.i18n.getMessage("editAccountText");
  } else {
    issuerInput.value = "";
    accountInput.value = "";
    secretInput.value = "";
    digitsInput.value = "6";
    algorithmInput.value = "SHA-1";
    periodInput.value = 30;
    counterInput.value = 0;
    deleteBtn.style.display = "none";
    document.getElementById("newAccountLabel").textContent = browser.i18n.getMessage("newAccountText");
  }

  secretInput.type = "password";
  toggleSecretBtn.textContent = "👁";
  saveUIState();
}

function showAccountsView() {
  editingIndex = null;
  addAccountView.style.display = "none";
  shareView.style.display = "none";
  urlEntryView.style.display = "none";
  accountsView.style.display = "flex";
  manualEntryView.style.display = "none";
  passwordEntryView.style.display = "none";
  saveUIState();
}

function openEdit(index) {
  showAddView(index);
}

function isHOTP(account) {
  return String(account.type).toUpperCase() === "HOTP";
}

function showShareView(account) {
  const url = accountToOtpAuthUrl(account);
  if (!url) {
    alert(browser.i18n.getMessage("accountUrlCopyFailedText"));
    return;
  }

  try {
    drawQrCode(shareQrCanvas, generateQrCode(url));
  } catch (error) {
    console.error("Failed to generate the account QR code:", error);
    alert(browser.i18n.getMessage("qrCodeGenerationFailedText"));
    return;
  }

  shareUrlInput.value = url;
  accountsView.style.display = "none";
  shareView.style.display = "flex";
}

function drawQrCode(canvas, matrix) {
  const scale = 6;
  const quietZone = 4;
  const size = (matrix.length + quietZone * 2) * scale;
  canvas.width = size;
  canvas.height = size;
  const context = canvas.getContext("2d");
  const isDarkMode = document.body.classList.contains("dark");
  context.fillStyle = isDarkMode ? "#1e293b" : "#fff";
  context.fillRect(0, 0, size, size);
  context.fillStyle = isDarkMode ? "#e2e8f0" : "#000";

  matrix.forEach((row, y) => row.forEach((isDark, x) => {
    if (isDark) context.fillRect((x + quietZone) * scale, (y + quietZone) * scale, scale, scale);
  }));
}

async function copyAccountUrl(url, button) {
  try {
    await navigator.clipboard.writeText(url);
    button.classList.add("copied");
    setTimeout(() => button.classList.remove("copied"), 600);
  } catch (error) {
    console.error("Failed to copy the account URL:", error);
    alert(browser.i18n.getMessage("accountUrlCopyFailedText"));
  }
}

function saveShareQrCode() {
  shareQrCanvas.toBlob(blob => {
    if (!blob) {
      alert(browser.i18n.getMessage("qrCodeDownloadFailedText"));
      return;
    }

    const downloadUrl = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = downloadUrl;
    link.download = "qr-code.png";
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(downloadUrl), 1000);
  }, "image/png");
}

function getDragAfterElement(container, y) {
  const draggableElements = [...container.querySelectorAll(".account:not(.dragging)")];

  return draggableElements.reduce((closest, child) => {
    const box = child.getBoundingClientRect();
    const offset = y - box.top - box.height / 2;

    if (offset < 0 && offset > closest.offset) {
      return { offset: offset, element: child };
    } else {
      return closest;
    }
  }, { offset: Number.NEGATIVE_INFINITY }).element;
}

function getLogoColors(initials) {
  const backgrounds = [
    "#2563eb",
    "#7c3aed",
    "#c2185b",
    "#b91c1c",
    "#ea580c",
    "#9a3412",
    "#facc15",
    "#65a30d",
    "#16a34a",
    "#4ade80",
    "#0d9488",
    "#0891b2",
    "#22d3ee",
    "#0369a1",
    "#4f46e5",
    "#9333ea",
    "#a21caf",
    "#9f1239",
    "#be123c",
    "#475569",
    "#334155",
    "#0f766e",
    "#854d0e",
    "#7c2d12",
    "#1d4ed8",
    "#6d28d9",
    "#be185d",
    "#f9a8d4"
  ];
  const hash = [...initials].reduce((value, character) => (
    (value * 31 + character.charCodeAt(0)) >>> 0
  ), 0);
  const background = backgrounds[hash % backgrounds.length];

  function relativeLuminance(hex) {
    const channels = [1, 3, 5].map(offset => {
      const channel = parseInt(hex.slice(offset, offset + 2), 16) / 255;
      return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
    });
    return channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722;
  }

  const backgroundLuminance = relativeLuminance(background);
  const whiteContrast = 1.05 / (backgroundLuminance + 0.05);
  const darkText = "#111827";
  const darkContrast = (backgroundLuminance + 0.05) / (relativeLuminance(darkText) + 0.05);

  return {
    background,
    foreground: whiteContrast >= darkContrast ? "#ffffff" : darkText
  };
}

function getBundledLogoPath(serviceName) {
  const slug = serviceName
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/&/g, "and")
    .replace(/\./g, "dot")
    .replace(/\+/g, "plus")
    .replace(/[^a-z0-9]/g, "");

  return slug ? `logos/${slug}.svg` : null;
}

function getBundledLogoLuminance(imageUrl) {
  if (!bundledLogoLuminanceCache.has(imageUrl)) {
    bundledLogoLuminanceCache.set(imageUrl, (async () => {
      const response = await fetch(imageUrl);
      if (!response.ok) {
        throw new Error(`Failed to load bundled logo for contrast check: ${response.status}`);
      }

      const svg = await response.text();
      const fill = svg.match(/\bfill\s*=\s*["']#([0-9a-f]{6})["']/i);
      if (!fill) {
        return null;
      }

      const channels = [0, 2, 4].map(offset => {
        const channel = parseInt(fill[1].slice(offset, offset + 2), 16) / 255;
        return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
      });

      return channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722;
    })());
  }

  return bundledLogoLuminanceCache.get(imageUrl);
}

async function renderAccounts() {

  accountsDiv.innerHTML = "";

  accountsDiv.addEventListener("dragover", (e) => {
    e.preventDefault();

    const afterElement = getDragAfterElement(accountsDiv, e.clientY);

    const dragging = document.querySelector(".dragging");
    if (!dragging) return;

    if (afterElement == null) {
      accountsDiv.appendChild(dragging);
    } else {
      accountsDiv.insertBefore(dragging, afterElement);
    }
  });

  accountElements.clear();
  lastTimeSlot = [];
  lastTimeSlot = accounts.map(() => ({ current: null, next: null }));

  accounts.forEach((acc, index) => {
    const wrapper = document.createElement("div");
    wrapper.className = "account";
    wrapper.dataset.index = index;
    wrapper.draggable = true;
    wrapper.addEventListener("dragstart", () => {
      draggedElement = wrapper;
      wrapper.classList.add("dragging");
    });

    wrapper.addEventListener("dragend", async () => {
      wrapper.classList.remove("dragging");
      draggedElement = null;

      const newOrder = [...accountsDiv.querySelectorAll(".account")]
        .map(el => accounts[Number(el.dataset.index)]);

      accounts = newOrder;

      await saveAccounts(accounts, password);
      await renderAccounts();
    });

    const left = document.createElement("div");
    left.className = "account-left";

    const logoEl = document.createElement("div");
    logoEl.className = "account-logo";
    const serviceName = String(acc.issuer || acc.label || acc.account || "").trim();
    const initials = serviceName.slice(0, 2).toUpperCase();
    const logoColors = getLogoColors(initials);
    const initialsEl = document.createElement("span");
    initialsEl.textContent = initials;
    logoEl.appendChild(initialsEl);
    logoEl.style.backgroundColor = logoColors.background;
    logoEl.style.color = logoColors.foreground;
    logoEl.setAttribute("role", "img");
    logoEl.setAttribute("aria-label", serviceName);

    const isDataImage = typeof acc.image === "string" &&
      /^data:image\/(?:avif|gif|jpeg|png|webp);base64,/i.test(acc.image);
    const isRemoteImage = allowRemoteImages && typeof acc.image === "string" &&
      /^https?:\/\//i.test(acc.image);
    const accountImageUrl = showServiceImages && (isDataImage || isRemoteImage)
      ? acc.image
      : null;
    const bundledLogoPath = showServiceImages && !accountImageUrl
      ? getBundledLogoPath(serviceName)
      : null;
    const imageUrl = accountImageUrl || (bundledLogoPath
      ? browser.runtime.getURL(bundledLogoPath)
      : null);
    if (imageUrl) {
      const imageEl = document.createElement("img");
      imageEl.alt = "";
      if (bundledLogoPath && !accountImageUrl) {
        imageEl.className = "bundled-service-logo";
        imageEl.addEventListener("load", () => {
          initialsEl.hidden = true;
          logoEl.style.removeProperty("background-color");
          logoEl.classList.add("has-bundled-logo");
          if (document.body.classList.contains("dark")) {
            getBundledLogoLuminance(imageUrl)
              .then(luminance => {
                if (luminance !== null && luminance < 0.16) {
                  logoEl.classList.add("needs-light-backdrop");
                }
              })
              .catch(error => console.error("Failed to check bundled logo contrast:", error));
          }
        });
        imageEl.addEventListener("error", () => imageEl.remove());
      } else {
        if (/^https?:\/\//i.test(imageUrl)) imageEl.referrerPolicy = "no-referrer";
        imageEl.addEventListener("error", () => imageEl.remove());
      }
      logoEl.appendChild(imageEl);
      imageEl.src = imageUrl;
    }

    const right = document.createElement("div");
    right.className = "account-right";

    const actionButtons = document.createElement("div");
    actionButtons.className = "account-actions";

    const content = document.createElement("div");
    content.className = "account-content";

    const issuerEl = document.createElement("div");
    issuerEl.className = "issuer";
    issuerEl.textContent = serviceName;

    const accountEl = document.createElement("div");
    accountEl.className = "label";
    accountEl.textContent = String(acc.account || acc.label || "").trim();

    const codeEl = document.createElement("div");
    codeEl.className = "code";
    
    let copyFeedbackTimeout;
    const copyCode = () => {
      navigator.clipboard.writeText(codeEl.textContent);
      codeEl.classList.add("copied");
      clearTimeout(copyFeedbackTimeout);
      copyFeedbackTimeout = setTimeout(() => codeEl.classList.remove("copied"), 600);
    };
    left.addEventListener("click", copyCode);

    const nextCodeEl = document.createElement("div");
    nextCodeEl.className = "next-code";

    const timerEl = document.createElement("div");
    timerEl.className = "timer";
    timerEl.setAttribute("role", "timer");
    const timerValueEl = document.createElement("span");
    timerValueEl.className = "timer-value";
    timerEl.appendChild(timerValueEl);

    const editBtn = document.createElement("button");
    editBtn.className = "edit-btn";
    editBtn.textContent = "✎";
    editBtn.title = browser.i18n.getMessage("editAccountText");
    editBtn.setAttribute("aria-label", browser.i18n.getMessage("editAccountText"));
    editBtn.addEventListener("click", () => openEdit(index));

    content.appendChild(issuerEl);
    if(accountEl.textContent !== issuerEl.textContent)
      content.appendChild(accountEl);
    content.appendChild(codeEl);
    content.appendChild(nextCodeEl);

    left.appendChild(logoEl);
    left.appendChild(content);

    if(isHOTP(acc)){
      const nextCounterBtn = document.createElement("button");
      nextCounterBtn.className = "edit-btn hotp-next-btn";
      nextCounterBtn.textContent = "⟳";
      nextCounterBtn.title = browser.i18n.getMessage("refreshHOTPText");
      nextCounterBtn.setAttribute("aria-label", browser.i18n.getMessage("refreshHOTPText"));

      nextCounterBtn.addEventListener("click", async () => {
        const counter = Number(acc.counter);
        acc.counter = (Number.isFinite(counter) ? counter : 0) + 1;
        await saveAccounts(accounts, password);
      });

      right.appendChild(nextCounterBtn);
    }

    actionButtons.appendChild(editBtn);
    if (showAccountUrlButton) {
      const shareBtn = document.createElement("button");
      shareBtn.className = "edit-btn share-btn";
      shareBtn.textContent = "🔗";
      shareBtn.title = browser.i18n.getMessage("shareAccountText");
      shareBtn.setAttribute("aria-label", browser.i18n.getMessage("shareAccountText"));
      shareBtn.addEventListener("click", event => {
        event.stopPropagation();
        showShareView(acc);
      });
      actionButtons.appendChild(shareBtn);
    }
    right.appendChild(timerEl);
    right.appendChild(actionButtons);

    wrapper.appendChild(left);
    wrapper.appendChild(right);

    accountsDiv.appendChild(wrapper);

    accountElements.set(index, {
      codeEl,
      nextCodeEl,
      timerEl,
      timerValueEl,
      currentCode: "",
      nextCode: ""
    });

  });

  await updateCodes(true);
}

async function updateCodes() {

  const now = Math.floor(Date.now() / 1000);

  for (let [index, acc] of accounts.entries()) {
    const el = accountElements.get(index);
    if (!el) continue;

    if(isHOTP(acc)){
      const hotpCode = await generateHOTP(acc.secret, acc.counter == null ? 0 : acc.counter, acc.digits);
      if(el.codeEl.textContent !== hotpCode){
        el.codeEl.textContent = hotpCode;
      }
      el.timerEl.style.display = "none";
      continue;
    }
    el.timerEl.style.display = "";

    const period = Number(acc.period) || 30;
    const currentSlot = Math.floor(now / period);
    const nextSlot = currentSlot + 1;
    const remaining = period - (now % period);

    if(!lastTimeSlot[index]){
      lastTimeSlot[index] = {current: null, next: null};
      lastTimeSlot[index].current = currentSlot;
      lastTimeSlot[index].next = nextSlot;
      el.currentCode = await generateTOTP(acc.secret, acc.digits, period, acc.algorithm);
      el.nextCode = await generateTOTP(acc.secret, acc.digits, period, acc.algorithm, 1);
      el.codeEl.textContent = el.currentCode;
      if(remaining <= 10 && showNextCode){
        el.nextCodeEl.textContent = browser.i18n.getMessage("nextCodeText") + el.nextCode;
      }
    }else{
      if(lastTimeSlot[index].current !== currentSlot){
        lastTimeSlot[index].current = currentSlot;
        lastTimeSlot[index].next = nextSlot;
        el.currentCode = await generateTOTP(acc.secret, acc.digits, period, acc.algorithm);
        el.nextCode = await generateTOTP(acc.secret, acc.digits, period, acc.algorithm, 1);
        el.codeEl.textContent = el.currentCode;
        if(showNextCode){
          el.nextCodeEl.textContent = remaining <= 10 ? browser.i18n.getMessage("nextCodeText") + el.nextCode : "";;
        }
      }else{

        const nextText = remaining <= 10 ? browser.i18n.getMessage("nextCodeText") + el.nextCode : "";
        if ((el.nextCodeEl.textContent !== nextText) && showNextCode){
          el.nextCodeEl.textContent = nextText;
        } 
      }
    }
    
    el.timerValueEl.textContent = remaining;
    const progress = (remaining / period) * 360;
    el.timerEl.style.setProperty("--timer-progress", progress + "deg");
    el.timerEl.setAttribute(
      "aria-label",
      remaining + " " + browser.i18n.getMessage("timeTillNextCode")
    );
    
  }
}

function saveUIState() {
  const isAddView = manualEntryView.style.display === "block";

  const state = {
    currentView: isAddView ? "add" : "accounts",
    editingIndex,
    draft: isAddView
      ? {
        issuer: issuerInput.value,
        account: accountInput.value,
        digits: digitsInput.value,
          algorithm: algorithmInput.value,
          period: periodInput.value
        }
      : null
  };

  browser.storage.session.set({ uiState: state });
}

function restoreUIState(state) {
  if(state === undefined) return;
  if (state.currentView === "add") {
    if (state.editingIndex != null && !accounts[state.editingIndex]) {
      showAccountsView();
      return;
    }

    showAddView(state.editingIndex);

    if (state.draft) {
      issuerInput.value = state.draft.issuer || "";
      accountInput.value = state.draft.account || state.draft.name || "";
      if (state.editingIndex == null) {
        secretInput.value = "";
      }
      digitsInput.value = state.draft.digits || 6;
      algorithmInput.value = state.draft.algorithm || "SHA-1";
      periodInput.value = state.draft.period || 30;
    }
  } else {
    showAccountsView();
  }
}

// ------------------ Run At Start ------------------

[issuerInput, accountInput, secretInput, digitsInput, algorithmInput, periodInput]
  .forEach(input => {
    input.addEventListener("input", saveUIState);
    input.addEventListener("change", saveUIState);
});

document.querySelectorAll('[data-i18n]').forEach(el => {
  const key = el.getAttribute('data-i18n');
  el.textContent = browser.i18n.getMessage(key);
});

browser.storage.session.get(["uiState"]).then(async result => {

  if(await isDarkMode()){
    document.body.classList.add("dark");   // Dark
  }

  switch (await getFontSize()){
    case "small":
      document.body.classList.add("small");
      break;
    case "medium":
      break;
    case "large":
      document.body.classList.add("large");
      break;
    default:
      break;
  }

  showNextCode = await isShowNextCode();
  showServiceImages = await isShowServiceImages();
  allowRemoteImages = await isAllowRemoteImages();
  showAccountUrlButton = await isShowAccountUrlButton();

  password = await getSessionPassword();
  accounts = await loadAccounts(password);

  await renderAccounts();
  restoreUIState(result.uiState);

  setInterval(updateCodes, 500);
  let lastActivityWrite = 0;
  const activityEvents = ["click", "keydown", "mousemove", "pointerdown"];
  activityEvents.forEach(eventName => {
    document.addEventListener(eventName, () => {
      const now = Date.now();
      if (now - lastActivityWrite > 10000) {
        lastActivityWrite = now;
        recordSessionActivity();
      }
    });
  });

  setInterval(async () => {
    const { lockMode, lockTimeoutMinutes } = await getLockSettings();
    if (lockMode !== "afterTime" && lockMode !== "afterInactivity") {
      return;
    }

    const session = await browser.storage.session.get([
      "isAuthenticated",
      "sessionKey",
      "unlockedAt",
      "lastActivityAt"
    ]);
    if (!(session.isAuthenticated && session.sessionKey)) {
      return;
    }

    const reference = lockMode === "afterTime"
      ? session.unlockedAt
      : session.lastActivityAt;
    if (reference && Date.now() - reference < lockTimeoutMinutes * 60 * 1000) {
      return;
    }

    await browser.storage.session.remove([
      "isAuthenticated",
      "sessionKey",
      "unlockedAt",
      "lastActivityAt"
    ]);
    accounts = [];
    password = await getSessionPassword();
    accounts = await loadAccounts(password);
    await renderAccounts();
  }, 30000);
});