const themeSelect = document.getElementById("themeSelect");
const fontSizeSelect = document.getElementById("fontSizeSelect");
const showNextCodeSelect = document.getElementById("showNextCodeSelect");
const showServiceImagesSelect = document.getElementById("showServiceImagesSelect");
const allowRemoteImagesSelect = document.getElementById("allowRemoteImagesSelect");
const showAccountUrlButtonSelect = document.getElementById("showAccountUrlButtonSelect");
const useMasterPasswordSelect = document.getElementById("useMasterPasswordSelect");
const lockModeSelect = document.getElementById("lockModeSelect");
const lockTimeoutInput = document.getElementById("lockTimeoutInput");
const lockTimeoutSetting = document.getElementById("lockTimeoutSetting");
const lockModeSetting = document.getElementById("lockModeSetting");

const saveBtn = document.getElementById("saveBtn");
const changePwBtn = document.getElementById("changePwBtn");
const resetAddonBtn = document.getElementById("resetAddonBtn");
const pendingChangesNotice = document.getElementById("pendingChangesNotice");

var useMasterPasswordChanged = false;
let savedSettingsSnapshot = null;

function getSettingsSnapshot() {
    return JSON.stringify({
        theme: themeSelect.value,
        fontSize: fontSizeSelect.value,
        nextCode: showNextCodeSelect.value,
        showServiceImages: showServiceImagesSelect.value,
        allowRemoteImages: allowRemoteImagesSelect.value,
        showAccountUrlButton: showAccountUrlButtonSelect.value,
        masterPasswordEnabled: useMasterPasswordSelect.value,
        lockMode: lockModeSelect.value,
        lockTimeoutMinutes: lockTimeoutInput.value
    });
}

function updatePendingChangesNotice() {
    if(savedSettingsSnapshot === null) return;
    pendingChangesNotice.hidden = getSettingsSnapshot() === savedSettingsSnapshot;
}

function setSavedSettingsSnapshot() {
    savedSettingsSnapshot = getSettingsSnapshot();
    updatePendingChangesNotice();
}

const settingsControls = [
    themeSelect,
    fontSizeSelect,
    showNextCodeSelect,
    showServiceImagesSelect,
    allowRemoteImagesSelect,
    showAccountUrlButtonSelect,
    useMasterPasswordSelect,
    lockModeSelect,
    lockTimeoutInput
];

settingsControls.forEach(control => {
    control.addEventListener("input", updatePendingChangesNotice);
    control.addEventListener("change", updatePendingChangesNotice);
});

function updateLockTimeoutVisibility() {
    lockTimeoutSetting.hidden =
        lockModeSelect.value === "browser" ||
        lockModeSelect.value === "everyOpen";
}

function updateLockSettingsVisibility() {
    const passwordEnabled = useMasterPasswordSelect.value === "true";
    lockModeSetting.hidden = !passwordEnabled;
    lockTimeoutSetting.hidden =
        !passwordEnabled ||
        lockModeSelect.value === "browser" ||
        lockModeSelect.value === "everyOpen";
}
lockModeSelect.addEventListener("change", updateLockTimeoutVisibility);
lockModeSelect.addEventListener("input", updateLockTimeoutVisibility);

const popup = document.getElementById("popupOverlay");
const openBtn = document.getElementById("openPopup");
const closeBtn = document.getElementById("closePopup");

openBtn.addEventListener("click", (e) => {
  e.preventDefault();
  popup.style.display = "flex";
});

closeBtn.addEventListener("click", () => {
  popup.style.display = "none";
});
popup.addEventListener("click", (e) => {
  if (e.target === popup) {
    popup.style.display = "none";
  }
});

resetAddonBtn.addEventListener("click", async () => {
    const confirmed = confirm(browser.i18n.getMessage("confirmResetAddonText"));
    if (!confirmed) return;

    await saveAccounts([], await getSessionPassword()); // Reset saved Accounts
    await createDefaultSettings();
    window.close();
});

saveBtn.addEventListener('click', saveSettings);

document.querySelectorAll('[data-i18n]').forEach(el => {
  const key = el.getAttribute('data-i18n');
  el.textContent = browser.i18n.getMessage(key);
});

changePwBtn.addEventListener('click', async () => {
    const oldKey = await getSessionPassword();
    var newPW = prompt(browser.i18n.getMessage('enterNewPasswordText'));
    if (!newPW) return;
    await changePassword(oldKey, newPW);
});

useMasterPasswordSelect.addEventListener('change', () => {
    if(useMasterPasswordSelect.value === "false"){
        changePwBtn.style.display = "none";
    }
    useMasterPasswordChanged = true;
    updateLockSettingsVisibility();
});

browser.storage.local.get("settings").then(async result => {

    var settings;
    if(!result.settings){
        settings = await createDefaultSettings();
    }else{
        settings = result.settings;
    }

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

    if(!settings.masterPasswordEnabled){
        changePwBtn.style.display = "none";
    }

    themeSelect.value = settings.theme;
    fontSizeSelect.value = settings.fontSize;
    showNextCodeSelect.value = settings.nextCode.toString();
    showServiceImagesSelect.value = (settings.showServiceImages !== false).toString();
    allowRemoteImagesSelect.value = (settings.allowRemoteImages === true).toString();
    showAccountUrlButtonSelect.value = (settings.showAccountUrlButton !== false).toString();
    useMasterPasswordSelect.value = settings.masterPasswordEnabled.toString();
    lockModeSelect.value = ["browser", "everyOpen", "afterTime", "afterInactivity"].includes(settings.lockMode)
        ? settings.lockMode
        : "browser";
    lockTimeoutInput.value = Number(settings.lockTimeoutMinutes) >= 1
        ? settings.lockTimeoutMinutes
        : 15;
    updateLockSettingsVisibility();
    useMasterPasswordChanged = false;
    setSavedSettingsSnapshot();
});

async function saveSettings(){
    var settings = new Settings(
        themeSelect.value,
        fontSizeSelect.value,
        showNextCodeSelect.value === "true",
        useMasterPasswordSelect.value === "true",
        showServiceImagesSelect.value === "true",
        allowRemoteImagesSelect.value === "true",
        showAccountUrlButtonSelect.value === "true",
        lockModeSelect.value,
        Math.max(1, parseInt(lockTimeoutInput.value, 10) || 15)
    );

    if(useMasterPasswordChanged){
        var result = await browser.storage.local.get("masterPasswordEnabled");
        if(settings.masterPasswordEnabled && !result.masterPasswordEnabled){ // Masterpassword got  activated
            const password = prompt(browser.i18n.getMessage('enterNewPasswordText'));
            if(password){
                await changePassword(undefined, password);
                changePwBtn.style.display = "block";
            }else{
                settings.masterPasswordEnabled = false;
                useMasterPasswordSelect.value = "false";
            }
        }else{ // Masterpassword got deactivated
            const session = await browser.storage.session.get(["sessionKey"]);
            let sessionKey = session.sessionKey;

            if(!sessionKey){
                let password;
                let validPassword = false;
                while(!validPassword){
                    password = prompt(browser.i18n.getMessage('enterNewPasswordText'));
                    if(!password) break;
                    validPassword = await isMasterPassword(password);
                }

                if(validPassword){
                    const passwordRecord = await browser.storage.local.get("masterPassword");
                    if(passwordRecord.masterPassword && passwordRecord.masterPassword.vaultSalt){
                        sessionKey = await deriveVaultKey(password, passwordRecord.masterPassword.vaultSalt);
                    }
                }
            }

            if(!sessionKey){
                return;
            }

            const accounts = await loadAccounts(sessionKey);
            await browser.storage.local.set({ accounts, masterPasswordEnabled: false });
            await browser.storage.local.remove("masterPassword");
            await browser.storage.session.remove([
                "isAuthenticated",
                "sessionKey",
                "sessionPassword",
                "unlockedAt",
                "lastActivityAt"
            ]);
        }
    }

    settings = new Settings(
        themeSelect.value,
        fontSizeSelect.value,
        showNextCodeSelect.value === "true",
        useMasterPasswordSelect.value === "true",
        showServiceImagesSelect.value === "true",
        allowRemoteImagesSelect.value === "true",
        showAccountUrlButtonSelect.value === "true",
        lockModeSelect.value,
        Math.max(1, parseInt(lockTimeoutInput.value, 10) || 15)
    );

    await browser.storage.local.set({settings});

    if(await isDarkMode()){
        document.body.classList.add("dark");   // Dark
    } else{
        document.body.classList.remove("dark");
    }

    switch (settings.fontSize){
        case "small":
        document.body.classList.add("small");
        break;
        case "medium":
            document.body.classList.remove("small");
            document.body.classList.remove("large");
        break;
        case "large":
        document.body.classList.add("large");
        break;
        default:
        break;
    }

    useMasterPasswordChanged = false;
    setSavedSettingsSnapshot();
}